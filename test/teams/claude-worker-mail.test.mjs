import { expect } from "bun:test";
import { projectStore, TeamError } from "../../src/teams/store.ts";
import { approveRequest, invokeRequest } from "../../src/teams/requests.ts";
import { messageKey } from "../../src/teams/mail.ts";
import { accept, finish, publish } from "../../src/teams/continuation.ts";
import { alpha, test } from "./fixture.mjs";
import { leadCalls, setup } from "./worker-fixture.mjs";

test("direct workers can share a notice only while their lead grants that exact pair", async () => {
  const a = setup(), b = setup(false, a, "reader", "b"), use = leadCalls(a);
  const connect = async f => {
    await f.start();
    f.api.launch(alpha, f.worker.run, "accepted");
    const channel = await (await f.open()).connect();
    expect(await channel.available()).toBe(true);
    const invoke = async (name, args = {}) => channel.invoke(name, await f.grant(name, args));
    return { channel, invoke };
  };
  const { channel, invoke } = await connect(a), other = await connect(b);
  const grant = { left: a.target, right: b.target, allow: true };
  const note = { key: messageKey(a.clock()), to: b.target, text: "Use both columns" };
  const project = projectStore(a.cwd, a.clock);
  const owner = s => s.members.find(m => m.id === a.owner);
  const revokeBeforePublication = async () => {
    const callId = project.edit((s, now) => approveRequest(s, owner(s), now, "peers", grant));
    expect(callId).toBeString();
    expect(await invokeRequest(project, owner, async () => {
      await use("peers", { ...grant, allow: false });
      return true;
    }, "peers", { ...grant, callId })).toBeUndefined();
    expect(await a.grant("peer_note", note)).toBeUndefined();
  };
  await revokeBeforePublication();
  expect(await a.grant("peer_note", note)).toBeUndefined();
  expect(await a.grant("peers", grant)).toBeUndefined();
  expect(await a.grant("peer_history", {})).toBeUndefined();
  expect(await use("peers", grant)).toEqual({ allowed: true });
  expect((await invoke("roster")).members.map(m => m.participant)).toEqual([a.owner, a.target, b.target]);
  for (const to of ["project", "team", a.owner, a.target])
    expect(await a.grant("peer_note", { ...note, to })).toBeUndefined();
  expect(await a.grant("peer_note", { ...note, request: true })).toBeUndefined();
  const held = await a.grant("peer_note", note);
  expect(held.callId).toBeString();
  project.edit(s => { owner(s).status = "detached"; });
  expect(await channel.invoke("peer_note", held)).toBeUndefined();
  project.edit(s => { owner(s).status = "open"; });
  expect(await channel.invoke("peer_note", held)).toBeUndefined();
  const altered = await a.grant("peer_note", note);
  expect(await channel.invoke("peer_note", { ...altered, text: "other" })).toBeUndefined();
  expect(await channel.invoke("peer_note", altered)).toBeUndefined();
  const posted = await invoke("peer_note", note), id = { message_id: posted.message_id };
  expect(await invoke("peer_note", note)).toEqual(posted);
  const listing = await use("peer_history");
  expect(listing).toHaveLength(1);
  expect(JSON.stringify(listing)).not.toContain(note.text);
  expect(await use("peer_history", id)).toMatchObject({ ...id, correspondence: note.text });
  // The two workers can be polling while the lead inspects their exchange.
  // Only the transaction after the single approval spend may be retried.
  const callId = project.edit((s, now) => approveRequest(s, owner(s), now, "peer_history", id));
  let checks = 0;
  const busy = { ...project, edit(fn) {
    if (checks > 0 && checks <= 10) throw new TeamError("busy");
    return project.edit(fn);
  } };
  const inspect = () => invokeRequest(busy, owner, async () => { checks++; return true; }, "peer_history", { ...id, callId });
  expect(await inspect()).toMatchObject({ ...id, correspondence: note.text });
  expect(await inspect()).toBeUndefined();
  expect(await use("inbox")).toEqual([]);
  expect(await use("ack", id)).toBeUndefined();
  expect((await other.invoke("inbox")).messages[0]).toMatchObject({ ...id, request: false, acknowledged: false });
  const pending = await a.grant("peer_note", { ...note, key: messageKey(a.clock()) });
  expect(pending.callId).toBeString();
  expect(await use("peers", { ...grant, allow: false })).toEqual({ allowed: false });
  expect((await invoke("roster")).members).toHaveLength(2);
  expect(await b.grant("read", id)).toBeUndefined();
  await use("peers", grant);
  expect(await channel.invoke("peer_note", pending)).toBeUndefined();
  expect(await use("peer_history")).toEqual(listing);
  // The live check happens between consumption and publication.
  const delayed = await a.grant("peer_note", { ...note, key: messageKey(a.clock()) });
  const reset = async () => {
    await use("peers", { ...grant, allow: false });
    await use("peers", grant);
    return true;
  };
  expect(await invokeRequest(project, s => s.members.find(m => m.id === a.target),
    reset, "peer_note", delayed)).toBeUndefined();
  await revokeBeforePublication();
  expect(await use("peer_history")).toEqual(listing);
});

test("a linked answer is private and a refused notice needs an explicit new approval to retry", async () => {
  const f = setup(), use = leadCalls(f), project = projectStore(f.cwd, f.clock);
  await f.start();
  f.api.launch(alpha, f.worker.run, "accepted");
  const channel = await (await f.open()).connect();
  expect(await channel.available()).toBe(true);
  const invoke = async (name, args) => channel.invoke(name, await f.grant(name, args));
  const { question } = await invoke("question", { key: messageKey(f.clock()), text: "Which values?" });
  const args = { run: f.worker.run, reply_to: question, key: messageKey(f.clock()), text: "Both" };
  const me = s => s.members.find(m => m.id === f.owner);
  const grant = () => project.edit((s, now) => approveRequest(s, me(s), now, "reply_and_notify", args));
  expect(grant()).toBeUndefined();
  await use("read", { message_id: question });
  expect(await use("reply_and_notify", { ...args, run: "b".repeat(32) })).toBeUndefined();
  expect(await use("reply_and_notify", { ...args, kind: "fix" })).toBeUndefined();
  const callId = grant();
  expect(callId).toBeString();
  const attempt = input => invokeRequest(project, me, async () => true, "reply_and_notify", { ...input, callId });
  expect(await attempt({ ...args, retry: true })).toBeUndefined();
  expect(await attempt(args)).toBeUndefined();
  const result = await use("reply_and_notify", args);
  expect(result).toEqual({ message_id: expect.any(String), continuation: "refused" });
  expect(await use("reply_and_notify", { ...args, text: "One" })).toBeUndefined();
  expect(JSON.stringify(result)).not.toContain("Both");
  expect(await use("reply_and_notify", args)).toEqual(result);
  const fresh = { ...args, key: messageKey(f.clock()), retry: true };
  expect(await use("reply_and_notify", fresh)).toEqual(result);
  expect((await invoke("reply", { question })).text).toBe("Both");
  expect(await use("reply_and_notify", fresh)).toEqual(result);
  expect(await use("reply_and_notify", { ...fresh, key: messageKey(f.clock()) })).toBeUndefined();
  expect(await f.grant("reply_and_notify", args)).toBeUndefined();
  await channel.disconnect();
});

test("a new approval can fence a stranded reminder but cannot repeat a claimed one", async () => {
  const f = setup(), use = leadCalls(f), project = projectStore(f.cwd, f.clock);
  await f.start();
  f.api.launch(alpha, f.worker.run, "accepted");
  const channel = await (await f.open()).connect();
  expect(await channel.available()).toBe(true);
  const key = () => messageKey(f.clock());
  const { question } = await channel.invoke("question", await f.grant("question", { key: key(), text: "Path?" }));
  await use("read", { message_id: question });
  const args = { run: f.worker.run, reply_to: question, key: key(), text: "Both" };
  const me = s => s.members.find(m => m.id === f.owner);
  // The sender exited immediately after publication.
  const { notice } = publish(project, me, { ...args, kind: "other" }, () => 1);
  expect((await use("reply_and_notify", args)).continuation).toBe("pending");
  const retry = { ...args, retry: true, key: key() };
  const grant = input => project.edit((s, now) => approveRequest(s, me(s), now, "reply_and_notify", input));
  const callId = grant(retry);
  expect(callId).toBeString();
  const holder = { ...f.worker, gen: 1, pid: process.ppid };
  expect(accept(project, notice.attempt, { ...holder, pid: process.pid })).toBe(false);
  let checks = 0, claimed;
  const live = async () => {
    if (++checks === 1) return true;
    claimed = project.edit(s => s.messages.find(m => m.reply_to === question).continuation.attempt);
    // The holder has claimed before the sender disconnects.
    accept(project, claimed, holder);
    return false;
  };
  const result = await invokeRequest(project, me, live, "reply_and_notify", { ...retry, callId });
  expect(result.continuation).toBe("uncertain");
  expect(claimed).not.toBe(notice.attempt);
  expect(accept(project, notice.attempt, holder)).toBe(false);
  expect(grant({ ...retry, key: key() })).toBeUndefined();
  finish(project, claimed, "written");
  expect(await use("reply_and_notify", retry)).toEqual({ ...result, continuation: "written" });
  expect((await use("cancel", { message_id: result.message_id })).recall).toBe("too_late");
  await channel.disconnect();
});

test("a reminder never publishes to an idle, resumed or disconnected worker", async () => {
  const f = setup(), use = leadCalls(f);
  await f.start();
  f.api.launch(alpha, f.worker.run, "accepted");
  const channel = await (await f.open()).connect();
  expect(await channel.available()).toBe(true);
  const { question } = await channel.invoke("question", await f.grant("question", { key: messageKey(f.clock()), text: "Which?" }));
  await use("read", { message_id: question });
  const args = { key: messageKey(f.clock()), run: f.worker.run, reply_to: question, text: "Both" };
  for (const state of [{ state: "idle" }, { gen: 2 }, {}]) {
    f.state(state);
    if (!Object.keys(state).length) await channel.disconnect();
    await expect(use("reply_and_notify", args)).rejects.toThrow("unavailable");
    expect(await use("requests")).toMatchObject([{ message_id: question, read: true }]);
    expect(projectStore(f.cwd, f.clock).edit(s => s.messages.length)).toBe(1);
  }
});

test("a session lost at use spends approval and fences handoff on both sides of publication", async () => {
  const f = setup(), use = leadCalls(f), project = projectStore(f.cwd, f.clock);
  await f.start();
  f.api.launch(alpha, f.worker.run, "accepted");
  const channel = await (await f.open()).connect();
  expect(await channel.available()).toBe(true);
  const { question } = await channel.invoke("question", await f.grant("question", { key: messageKey(f.clock()), text: "Which?" }));
  await use("read", { message_id: question });
  const args = { key: messageKey(f.clock()), run: f.worker.run, reply_to: question, text: "Both" };
  const me = s => s.members.find(m => m.id === f.owner);
  const grant = input => project.edit((s, now) => approveRequest(s, me(s), now, "reply_and_notify", input));
  const first = grant(args);
  const attempt = (callId, live = async () => true) => invokeRequest(project, me, live, "reply_and_notify", { ...args, callId });
  await expect(attempt(first, async () => false)).rejects.toThrow("unavailable");
  expect(await attempt(first)).toBeUndefined();
  expect(project.edit(s => s.messages.length)).toBe(1);
  const second = grant(args);
  let checks = 0;
  const result = await attempt(second, async () => ++checks === 1);
  expect(result.continuation).toBe("refused");
  expect(checks).toBe(2);
  expect(await attempt(second)).toBeUndefined();
  expect((await channel.invoke("inbox", await f.grant("inbox", {}))).messages[0].message_id).toBe(result.message_id);
  await channel.invoke("ack", await f.grant("ack", { message_id: result.message_id }));
  expect(grant({ ...args, retry: true, key: messageKey(f.clock()) })).toBeUndefined();
  expect(await use("reply_and_notify", args)).toEqual(result);
  await channel.disconnect();
});
