import { expect } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { recordStore } from "../../src/workers/worker-record.ts";
import { projectStore } from "../../src/teams/store.ts";
import { messageKey } from "../../src/teams/mail.ts";
import { accept, finish, publish } from "../../src/teams/continuation.ts";
import { test, alpha, beta, fixture, spec, worker } from "./fixture.mjs";

function setup() {
  const f = fixture(), { api, start, clock, cwd } = f, project = projectStore(cwd, clock);
  const id = api.join(alpha).participant, w = spec("writer", "a"), agent = worker(w);
  start(alpha, w);
  const key = () => messageKey(clock());
  const ask = () => api.message(agent, { key: key(), to: id, text: "Question", request: true }).message_id;
  const reply_to = ask();
  api.read(alpha, reply_to);
  const reply = { key: key(), reply_to, text: "Private answer" }, action = { ...reply, run: w.run, kind: "other" };
  const holder = { ...w, gen: 1 };
  const prepare = (a = action) => publish(project, alpha, a, () => 1);
  return { ...f, project, w, agent, key, ask, reply, action, holder, prepare };
}

test("an informational answer wins across keys and cannot become an instruction", async () => {
  const { api, agent, key, action, reply, prepare } = setup();
  const first = api.message(alpha, reply);
  expect(prepare()).toEqual({ result: first });
  expect(await api.answerAndContinue(alpha, { ...action, key: key(), retry: true })).toEqual(first);
  await expect(api.answerAndContinue(alpha, { ...action, key: key(), text: "Changed" })).rejects.toThrow();
  expect(api.inbox(agent)).toHaveLength(1);
  expect(api.read(agent, first.message_id).text).toBe(reply.text);
});

test("linked answers require the owner, an exact live run, an open read question and kind other", async () => {
  const { api, agent, action, ask, w } = setup();
  api.join(beta);
  for (const who of [beta, agent]) await expect(api.answerAndContinue(who, action)).rejects.toThrow();
  for (const change of [{ kind: "fix" }, { kind: undefined }, { run: "b".repeat(32) }, { reply_to: ask() }, { retry: true }, { extra: true }])
    await expect(api.answerAndContinue(alpha, { ...action, ...change })).rejects.toThrow();
  const state = join(recordStore().runDir(w.name), "state.json");
  const previous = JSON.parse(readFileSync(state, "utf8"));
  for (const change of [{ state: "stopped" }, { session_id: "replaced" }, { state: "failed" }]) {
    writeFileSync(state, JSON.stringify({ ...previous, ...change }));
    await expect(api.answerAndContinue(alpha, action)).rejects.toThrow();
  }
  writeFileSync(state, JSON.stringify(previous));
  expect(api.status(agent, action.reply_to).recipients[0].answer).toBeNull();
});

test("either party may suppress a pending notice while the original answer remains readable", () => {
  for (const sender of [true, false]) {
    const { api, agent, project, prepare, holder, action } = setup();
    const { notice, result } = prepare();
    expect(result.continuation).toBe("pending");
    const cancel = sender ? api.cancel(alpha, result.message_id) : api.cancel(agent, action.reply_to);
    expect(cancel).toMatchObject({ continuation: "cancelled", recall: "cancelled" });
    expect(accept(project, notice.attempt, holder)).toBe(false);
    expect(finish(project, notice.attempt, "unclaimed").continuation).toBe("cancelled");
    expect(api.read(agent, result.message_id).text).toBe(action.text);
    expect(api.status(agent, action.reply_to).recipients[0].answer).toBe(result.message_id);
  }
});

test("lost responses, delayed cancellation and competing keys cannot dispatch twice", async () => {
  const { api, project, holder, prepare, agent, reply, action, key } = setup();
  const { notice, result } = prepare(), { attempt } = notice;
  expect(prepare({ ...action, key: key() }).notice).toBeUndefined();
  expect(api.message(alpha, { ...reply, key: key() })).toEqual(result);
  for (const bad of [{ run: "b".repeat(32) }, { session: "wrong" }, { gen: 2 }, { name: "other" }])
    expect(accept(project, attempt, { ...holder, ...bad })).toBe(false);
  expect(accept(project, attempt, holder)).toBe(true);
  expect(accept(project, attempt, holder)).toBe(false);
  expect(finish(project, attempt, "unclaimed").continuation).toBe("uncertain");
  expect(api.cancel(agent, action.reply_to)).toMatchObject({ continuation: "uncertain", recall: "too_late" });
  expect((await api.answerAndContinue(alpha, { ...action, retry: true, key: key() })).continuation).toBe("uncertain");
  expect(finish(project, attempt, "written").continuation).toBe("written");
  expect(api.cancel(alpha, result.message_id)).toMatchObject({ continuation: "written", recall: "too_late" });
  expect(api.status(alpha, result.message_id).recipients[0].read).toBe(false);
  expect(api.inbox(agent)).toHaveLength(1);
  expect(JSON.stringify(result)).not.toContain(action.text);
});

test("no holder leaves mail available, only an explicit retry may replace an unclaimed attempt", async () => {
  const { api, project, holder, prepare, action, key, agent } = setup();
  const first = await api.answerAndContinue(alpha, action);
  expect(first.continuation).toBe("refused");
  expect(prepare({ ...action, retry: true }).notice).toBeUndefined();
  expect(prepare({ ...action, key: key() }).notice).toBeUndefined();
  const retry = prepare({ ...action, retry: true, key: key() });
  expect(retry.result.message_id).toBe(first.message_id);
  expect(finish(project, retry.notice.attempt, "unclaimed").continuation).toBe("refused");
  expect(accept(project, retry.notice.attempt, holder)).toBe(false);
  expect(api.inbox(agent)).toHaveLength(1);
});

test("a changed caller instance, retirement, reading the answer or expiry prevents a delayed handoff", () => {
  for (const event of ["resume", "retire", "read", "expire"]) {
    const { api, agent, prepare, project, holder, advance } = setup();
    const { notice, result } = prepare();
    if (event === "resume") api.join({ ...alpha, instance: "another" }, alpha.instance);
    if (event === "retire") api.retire(alpha, agent.run);
    if (event === "read") api.read(agent, result.message_id);
    if (event === "expire") advance(7 * 86400000);
    expect(accept(project, notice.attempt, holder)).toBe(false);
  }
});

test("expiry drops private text but preserves unresolved handoffs until the outcome is known", () => {
  for (const accepted of [false, true]) {
    const { api, file, open, agent, action, prepare, project, holder, advance } = setup();
    const { notice, result } = prepare();
    if (accepted) expect(accept(project, notice.attempt, holder)).toBe(true);
    advance(31 * 86400000);
    expect(api.inbox(agent)).toEqual([]);
    const snapshot = readFileSync(file, "utf8");
    expect(snapshot).not.toContain(action.text);
    expect(snapshot).not.toContain("Question");
    expect(open().status(alpha, result.message_id)).toMatchObject({
      continuation: accepted ? "uncertain" : "pending", recipients: [{ expired: true }],
    });
    expect(api.status(agent, action.reply_to).recipients[0].answer).toBe(result.message_id);
    expect(accept(project, notice.attempt, holder)).toBe(false);
    expect(finish(project, notice.attempt, accepted ? "written" : "unclaimed").continuation).toBe(accepted ? "written" : "refused");
    expect(api.inbox(agent)).toEqual([]);
    expect(readFileSync(file, "utf8")).not.toContain(result.message_id);
  }
});

test("a busy worker record delays only the send observation and never credits another run", async () => {
  const { holderRecordHash, recordNotice } = await import("../../src/workers/backends/headless.ts");
  const { observedIn } = await import("../../src/ledger/observed.ts");
  const { w, api, project, prepare, holder } = setup();
  const store = recordStore(), folder = store.runDir(w.name), hash = holderRecordHash(store.read(w.name).worker);
  const { result, notice } = prepare();
  expect(accept(project, notice.attempt, holder)).toBe(true);
  let pending;
  await store.lock(w.name, async () => {
    pending = recordNotice(store, w.name, hash);
    await Bun.sleep(20);
    expect(observedIn(folder).sends).toEqual([]);
  });
  expect(await pending).toBe(true);
  expect(observedIn(folder).sends).toHaveLength(1);
  expect(await recordNotice(store, w.name, holderRecordHash({}))).toBe(false);
  await store.lock(w.name, async () => {
    const recorded = await recordNotice(store, w.name, hash);
    expect(recorded).toBe(false);
    finish(project, notice.attempt, "written", { recorded });
  });
  expect(api.status(alpha, result.message_id)).toMatchObject({ continuation: "written", send_recorded: false });
  expect(observedIn(folder).sends).toHaveLength(1);
  expect(accept(project, notice.attempt, holder)).toBe(false);
});

test("a new retry key cannot revive an expired answer even after a refused notice", () => {
  const { api, agent, action, reply, prepare, project, key, advance, file } = setup();
  const { result, notice } = prepare();
  finish(project, notice.attempt, "unclaimed");
  advance(7 * 86400000 + 1);
  const retry = { ...action, retry: true, key: key() };
  const saved = prepare(retry);
  expect(saved.notice).toBeUndefined();
  expect(saved.result).toMatchObject({ message_id: result.message_id, continuation: "refused", recipients: [{ expired: true }] });
  expect(prepare(retry)).toEqual(saved);
  expect(api.message(alpha, { ...reply, key: key() })).toEqual(saved.result);
  expect(() => prepare({ ...retry, key: key(), text: "different" })).toThrow();
  expect(api.inbox(agent)).toEqual([]);
  expect(readFileSync(file, "utf8")).not.toContain(reply.text);
});

test("a worker reconnect after publication cannot inherit an outstanding notice", () => {
  const { project, prepare, holder, w } = setup();
  project.edit(s => { s.participation = { generation: "a".repeat(32), starts: [] }; });
  const route = value => project.edit(s => { s.members.find(m => m.worker?.run === w.run).route = value; });
  route("a".repeat(64));
  const { notice } = prepare();
  route("b".repeat(64));
  expect(accept(project, notice.attempt, holder)).toBe(false);
});

test("acknowledging an unread answer dismisses both pending delivery and further attempts", async () => {
  const { project, api, agent, prepare, holder, action, key } = setup();
  const { result, notice } = prepare();
  api.ack(agent, result.message_id);
  expect(accept(project, notice.attempt, holder)).toBe(false);
  finish(project, notice.attempt, "unclaimed");
  await expect(api.answerAndContinue(alpha, { ...action, key: key(), retry: true })).rejects.toThrow();
});

test("a clear invalidates an unclaimed reminder even on the same server, without recalling the answer", () => {
  const { project, action, api, agent, holder, prepare, key } = setup();
  const { notice, result } = prepare();
  const changeHook = digit => project.edit(s => {
    s.participation ??= { generation: "a".repeat(32), starts: [] };
    const lead = s.members.find(m => !m.worker);
    lead.route = "a".repeat(64);
    lead.hook = digit.repeat(64);
  });
  changeHook("b");
  expect(accept(project, notice.attempt, holder)).toBe(false);
  const retry = () => prepare({ ...action, key: key(), retry: true }).notice.attempt;
  const pending = retry();
  changeHook("c");
  expect(accept(project, pending, holder)).toBe(false);
  expect(accept(project, retry(), holder)).toBe(true);
  expect(api.read(agent, result.message_id).text).toBe(action.text);
});
