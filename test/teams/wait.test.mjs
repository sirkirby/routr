import { expect } from "bun:test";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { recordStore, newRecord } from "../../src/workers/worker-record.ts";
import { underGuard } from "../../src/platform/state-files.ts";
import { waitCommand } from "../../src/workers/workers.ts";
import { note, OBSERVED_FILE } from "../../src/ledger/observed.ts";
import { wait, waitForMember } from "../../src/teams/wait.ts";
import { projectStore, TeamError } from "../../src/teams/store.ts";
import { messageKey } from "../../src/teams/mail.ts";
import { test, alpha, beta, fixture, spec, worker } from "./fixture.mjs";

function setup() {
  const f = fixture(), { api, peer, clock } = f, store = recordStore();
  const a = api.join(alpha).participant;
  api.join(beta);
  const s = { ...spec("writer", "a"), harness: "claude" };
  const dir = store.runDir(s.name);
  mkdirSync(dir, { recursive: true });
  const record = (id = s.run, cwd = peer) => store.write(dir, newRecord({ id, name: s.name, cwd, kind: s.harness, model: "fixture" }, { backend: "headless" }));
  const save = (over = {}) => writeFileSync(join(dir, "state.json"), JSON.stringify({
    format: 1, gen: 1, session_id: s.session, state: "idle", turn: 1, turns: [{ turn: 1, outcome: "finished", report: "private-path" }], ...over,
  }));
  f.start(alpha, s);
  save();
  const ask = () => api.message(beta, { key: messageKey(clock()), text: "Private request body", to: a, request: true });
  return { ...f, store, dir, record, save, s, ask };
}

for (const first of ["legacy", "scoped"]) test(first + " reader first still leaves exactly one turn for the other reader", async () => {
  const { api, s, dir, save, ask } = setup();
  note(dir, "turn", { by: "holder", turn: 1 });
  const events = join(dir, OBSERVED_FILE), before = readFileSync(events, "utf8");
  const legacy = async () => {
    const out = await waitCommand(["--name", s.name, "--timeout", "0"], { env: {} });
    expect(out.ok).toBe(true);
    return out.workers[0].turns.map((t) => t.turn);
  };
  const scoped = async () => {
    const out = await api.wait(alpha);
    expect(JSON.stringify(out)).not.toContain("private-path");
    return out.workers[0].turns.map((t) => t.turn);
  };
  expect((await api.wait(beta)).workers).toEqual([]);
  expect((await api.wait(beta, { runs: [s.run] })).workers[0].state).toBe("stale");
  if (first === "legacy") {
    expect(await legacy()).toEqual([1]);
    expect(await scoped()).toEqual([1]);
  } else {
    expect(await scoped()).toEqual([1]);
    expect(existsSync(join(dir, "seen.json"))).toBe(false);
    expect(await legacy()).toEqual([1]);
  }
  expect(await scoped()).toEqual([]);
  expect(await legacy()).toEqual([]);
  const mail = ask();
  save({ turn: 2, state: "working", turns: [{ turn: 1, outcome: "finished" }, { turn: 2 }] });
  const response = await api.wait(alpha);
  expect(response.messages[0].message_id).toBe(mail.message_id);
  expect(response.workers[0].turns).toEqual([]);
  expect(JSON.stringify(response)).not.toContain("Private request body");
  expect(api.inbox(alpha)).toHaveLength(1);
  save({ gen: 2, turn: 2, turns: [{ turn: 1, outcome: "finished" }, { turn: 2, outcome: "finished" }] });
  expect(await scoped()).toEqual([2]);
  expect(await legacy()).toEqual([2]);
  expect(readFileSync(events, "utf8")).toBe(before);
});

test("waiting with no workers still returns new mail, presented once and left readable", async () => {
  const { api, clock } = fixture(), id = api.join(alpha).participant;
  api.join(beta);
  const result = await api.wait(alpha, { timeout: 2000, pause: async () => {
    api.message(beta, { key: messageKey(clock()), to: id, text: "hello", request: false });
  } });
  expect(result.selection).toEqual({});
  expect(result.workers).toEqual([]);
  expect(result.messages).toHaveLength(1);
  expect((await api.wait(alpha)).messages).toHaveLength(0);
  expect(api.read(alpha, result.messages[0].message_id).text).toBe("hello");
});

test("a name resolves once across a pause and retry, even as an identically named replacement appears", async () => {
  const { api, s, save, record, ask } = setup(), next = { ...s, session: "new", run: "b".repeat(32) };
  save({ state: "working", turns: [{ turn: 1 }] });
  const response = await api.wait(alpha, { names: [s.name], timeout: 2000, pause: async () => {
    record(next.run);
    save({ session_id: next.session });
    ask();
  } });
  expect(response.messages).toHaveLength(1);
  expect(response.selection).toEqual({ runs: [s.run] });
  expect(response.workers[0]).toMatchObject({ run: s.run, state: "stale", turns: [] });
  expect((await api.wait(alpha, response.selection)).workers[0].state).toBe("stale");
  expect((await api.wait(alpha, { names: ["missing"] })).missing).toEqual(["missing"]);
  await expect(api.wait(worker(s))).rejects.toThrow();
});

test("a busy lock, unverified session, unsupported backend or incomplete history never consumes progress", async () => {
  const { api, store, dir, s, record, save } = setup();
  const view = async () => (await api.wait(alpha)).workers[0];
  await store.lock(s.name, async () => expect((await view()).state).toBe("busy"));
  save({ format: 2 });
  expect((await view()).state).toBe("unavailable");
  save({ session_id: "somebody-else" });
  expect((await view()).state).toBe("stale");
  save({ turns: [{ turn: 2, outcome: "finished" }] });
  expect((await view()).state).toBe("unavailable");
  save({ turns: [{ turn: 1, outcome: "future-outcome" }] });
  expect((await view()).state).toBe("unavailable");
  writeFileSync(join(dir, "worker.json"), JSON.stringify({ format: 1, name: s.name, id: s.run, backend: "terminal" }));
  expect((await view()).state).toBe("unsupported");
  record();
  save({ state: "failed" });
  expect(await view()).toMatchObject({ turns: [{ turn: 1, outcome: "finished" }], notice: true });
  expect(await view()).toMatchObject({ turns: [], notice: false });
  save({ gen: 2, state: "failed" });
  expect(await view()).toMatchObject({ turns: [], notice: true });
});

test("a busy worker keeps the wait open and leaves the next persistent failure reportable", async () => {
  const { api, store, s, save, ask } = setup();
  await store.lock(s.name, async () => {
    const result = await api.wait(alpha, { timeout: 2000, pause: async () => { ask(); } });
    expect(result.workers[0]).toMatchObject({ state: "busy", notice: false, turns: [] });
    expect(result.messages).toHaveLength(1);
  });
  save({ format: 2 });
  expect((await api.wait(alpha)).workers[0].notice).toBe(true);
});

for (const state of ["unavailable", "unsupported"]) test("an open " + state + " run wakes once until verified again", async () => {
  const { api, dir, s, record, save, ask } = setup();
  const breakRun = () => state === "unavailable" ? save({ format: 2 })
    : writeFileSync(join(dir, "worker.json"), JSON.stringify({ format: 1, name: s.name, id: s.run, backend: "terminal" }));
  breakRun();
  expect((await api.wait(alpha)).workers[0]).toMatchObject({ state, notice: true, turns: [] });
  const again = await api.wait(alpha, { timeout: 2000, pause: async () => { ask(); } });
  expect(again.workers[0]).toMatchObject({ state, notice: false, turns: [] });
  expect(again.messages).toHaveLength(1);
  record();
  save();
  expect((await api.wait(alpha)).workers[0].turns).toHaveLength(1);
  breakRun();
  expect((await api.wait(alpha)).workers[0].notice).toBe(true);
});

test("an idle wait validates every poll without renewing presence before half the lease", async () => {
  const { api, file, advance, clock } = fixture();
  const id = api.join(alpha).participant;
  api.join(beta);
  const before = readFileSync(file, "utf8");
  advance(499);
  await api.wait(alpha);
  expect(readFileSync(file, "utf8")).toBe(before);
  advance(1);
  await api.wait(alpha);
  const renewed = clock();
  advance(501);
  expect(api.roster(beta).find(m => m.participant === id)).toMatchObject({ presence: "active", last_seen: renewed });
  api.leave(alpha);
  await expect(api.wait(alpha)).rejects.toThrow();
});

test("a wait can outlast busy project retries but never retries other errors or waits past a busy deadline", async () => {
  const { cwd, clock, ask, s } = setup(), project = projectStore(cwd, clock);
  const id = ask().message_id;
  let failure = new TeamError("busy"), pauses = 0, attempts = 0;
  const guarded = { ...project, edit(fn) {
    attempts++;
    if (failure) throw failure;
    return project.edit(fn);
  } };
  const pause = async () => { pauses++; failure = null; };
  await expect(wait(guarded, alpha, { timeout: 0, pause })).rejects.toThrow("busy");
  expect(attempts).toBe(1);
  await expect(wait(guarded, alpha, { timeout: 10, pause: async () => {
    failure = null;
    await Bun.sleep(20);
  } })).rejects.toThrow("busy");
  expect(attempts).toBe(2);
  failure = new TeamError("unavailable");
  await expect(wait(guarded, alpha, { timeout: 2000, pause })).rejects.toThrow("unavailable");
  expect(pauses).toBe(0);
  failure = new TeamError("busy");
  const result = await wait(guarded, alpha, { names: [s.name], timeout: 2000, pause });
  expect(pauses).toBe(1);
  expect(result.selection).toEqual({ runs: [s.run] });
  expect(result.messages.map(m => m.message_id)).toEqual([id]);
  expect(result.workers[0].turns.map(t => t.turn)).toEqual([1]);
});

test("a replaced run cannot use its prior address to read, acknowledge or send mail", () => {
  const { api, record, s, clock } = setup(), who = worker(s);
  const owner = api.roster(who).find((m) => m.role === "lead").participant;
  const recipient = api.roster(alpha).find((m) => m.run === s.run).participant;
  const post = (from, to) => api.message(from, { to, key: messageKey(clock()), text: "private", request: true });
  const id = post(alpha, recipient).message_id;
  record("f".repeat(32));
  expect(api.roster(alpha).find((m) => m.run === s.run).delivery).toBe("unavailable");
  expect(() => api.read(who, id)).toThrow();
  expect(() => api.ack(who, id)).toThrow();
  expect(() => post(who, owner)).toThrow();
  expect(() => post(alpha, recipient)).toThrow();
  expect(api.status(alpha, id).recipients[0]).toMatchObject({ read: false, acknowledged: false });
  expect(() => api.retire(beta, s.run)).toThrow();
  api.retire(alpha, s.run);
  expect(api.roster(alpha).some((m) => m.run === s.run)).toBe(false);
});

test("concurrent scoped observers present a completion and question once without marking either read", async () => {
  const { cwd, home, clock, ask, api, dir } = setup(), id = ask().message_id;
  const script = `import { team } from ${JSON.stringify(new URL("../../src/teams/team.ts", import.meta.url).href)};
    const api = team(process.cwd(), { clock: () => ${clock()} });
    const r = await api.wait(${JSON.stringify(alpha)}, { timeout: 500 });
    console.log(JSON.stringify([r.workers[0].turns.length, r.messages.length]));`;
  const observed = await Promise.all([1, 2].map(async () => {
    const child = Bun.spawn([process.execPath, "--no-env-file", "-e", script], {
      cwd, env: { HOME: home, PATH: process.env.PATH, USERPROFILE: home, ROUTR_HOME: home }, stdout: "pipe", stderr: "inherit",
    });
    const output = await new Response(child.stdout).text();
    expect(await child.exited).toBe(0);
    return JSON.parse(output);
  }));
  expect(observed.sort()).toEqual([[0, 0], [1, 1]]);
  expect(api.inbox(alpha)[0]).toMatchObject({ message_id: id, read: false, acknowledged: false });
  expect(existsSync(join(dir, "seen.json"))).toBe(false);
});

test("a scoped wait contending with mail publication returns the question and turn once", async () => {
  const { api, file, ask, s } = setup(), id = ask().message_id;
  let waiting;
  expect(underGuard(file, () => {
    waiting = api.wait(alpha, { names: [s.name], timeout: 1000 });
    return true;
  })).toBe(true);
  const first = await waiting;
  expect(first.selection).toEqual({ runs: [s.run] });
  expect(first.messages.map((m) => m.message_id)).toEqual([id]);
  expect(first.workers[0].turns.map((t) => t.turn)).toEqual([1]);
  const second = await api.wait(alpha, first.selection);
  expect(second.messages).toEqual([]);
  expect(second.workers[0].turns).toEqual([]);
  expect(api.inbox(alpha)[0].read).toBe(false);
});

test("watching project leads notices late arrivals and departures without consuming other teams' work", async () => {
  const { api, advance, start, s } = setup();
  const initial = await api.wait(alpha, { roster_key: null, names: [s.name] });
  expect(initial.leads.map((m) => m.description)).toEqual([""]);
  expect(initial.selection.runs).toEqual([s.run]);
  const watch = initial.selection;
  expect(watch.roster_key).toMatch(/^[a-f0-9]{64}$/);
  advance(10);
  api.roster(beta);
  api.describe(alpha, "My own change");
  start(beta, spec("unrelated", "c"));
  const stable = await api.wait(alpha, watch);
  expect(stable.leads).toBeUndefined();
  expect(stable.selection).toEqual(watch);
  expect(JSON.stringify(stable)).not.toContain("unrelated");
  const late = { ...beta, session: "third", instance: "elsewhere" };
  let pauses = 0;
  const arrived = await api.wait(alpha, { ...watch, timeout: 2000, pause: async () => {
    expect(++pauses).toBe(1);
    api.join(late);
    api.describe(late, "Release checks");
  } });
  expect(arrived.leads.map((m) => m.description)).toEqual(["", "Release checks"]);
  expect(arrived.workers[0].turns).toEqual([]);
  expect(arrived.selection.runs).toEqual(watch.runs);
  expect(arrived.selection.roster_key).not.toBe(watch.roster_key);
  api.describe(late, "Release ready");
  const changed = await api.wait(alpha, arrived.selection);
  expect(changed.leads[1].description).toBe("Release ready");
  advance(1001);
  const stale = await api.wait(alpha, changed.selection);
  expect(stale.leads.map((m) => m.presence)).toEqual(["stale", "stale"]);
  api.roster(late);
  expect((await api.wait(alpha, stale.selection)).leads[1].presence).toBe("active");
  api.leave(late);
  api.leave(beta);
  expect((await api.wait(alpha, stale.selection)).leads).toEqual([]);
  expect((await api.wait(alpha)).leads).toBeUndefined();
  await expect(api.wait(alpha, { roster_key: "invalid" })).rejects.toThrow("invalid selection");
  await expect(api.wait(worker(s), { roster_key: null })).rejects.toThrow();
});

test("a wait with no matching names keeps listening for mail without taking a later worker's turn", async () => {
  const { api, ask, start, s } = setup();
  const none = await api.wait(alpha, { names: ["later"], roster_key: null });
  expect(none.missing).toEqual(["later"]);
  expect(none.selection.runs).toEqual([]);
  start(alpha, spec("later", "e"));
  const id = ask().message_id;
  const next = await api.wait(alpha, JSON.parse(JSON.stringify(none.selection)));
  expect(next.workers).toEqual([]);
  expect(next.leads).toBeUndefined();
  expect(next.messages.map((m) => m.message_id)).toEqual([id]);
  expect(next.selection).toEqual(none.selection);
  expect((await api.wait(alpha, { names: [s.name] })).workers[0].turns.map((t) => t.turn)).toEqual([1]);
});

test("invalid selection values cannot widen a wait or consume a pending question", async () => {
  const { api, s, ask } = setup(), id = ask().message_id;
  for (const selection of [{ runs: null }, { runs: false }, { names: null }, { names: "" }, { names: [] },
    { names: s.name }, { runs: s.run }, { names: [s.name], runs: [] }])
    await expect(api.wait(alpha, selection)).rejects.toThrow("invalid selection");
  const next = await api.wait(alpha);
  expect(next.messages.map((m) => m.message_id)).toEqual([id]);
  expect(next.workers[0].turns.map((t) => t.turn)).toEqual([1]);
});

test("one malformed worker session cannot hide mail or advance its own progress", async () => {
  for (const session_id of [" ", "x".repeat(513)]) {
    const { api, save, ask, start, store } = setup();
    const second = spec("reader", "b");
    start(alpha, second);
    writeFileSync(join(store.runDir(second.name), "state.json"), JSON.stringify({
      format: 1, gen: 1, session_id: second.session, state: "idle", turn: 1, turns: [{ turn: 1, outcome: "finished" }],
    }));
    const mail = ask();
    save({ session_id });
    const first = await api.wait(alpha);
    expect(first.messages.map(m => m.message_id)).toEqual([mail.message_id]);
    expect(first.workers[0]).toMatchObject({ state: "stale", turns: [] });
    expect(first.workers[1].turns.map(t => t.turn)).toEqual([1]);
    save();
    const next = await api.wait(alpha);
    expect(next.messages).toEqual([]);
    expect(next.workers.map(w => w.turns.map(t => t.turn))).toEqual([[1], []]);
  }
});

test("team broadcast excludes stopped workers but a busy run cannot silently shrink the audience", async () => {
  const { api, s, save, start, store, clock } = setup(), other = spec("reader", "b");
  const id = start(alpha, other);
  const action = { key: messageKey(clock()), to: "team", text: "note", request: false };
  await store.lock(s.name, () => expect(() => api.message(alpha, action)).toThrow("busy"));
  expect(api.inbox(worker(other))).toEqual([]);
  save({ state: "stopped" });
  expect(api.message(alpha, action).recipients.map(r => r.participant)).toEqual([id]);
  save();
  expect(api.message(alpha, action).recipients.map(r => r.participant)).toEqual([id]);
  expect(api.inbox(worker(s))).toEqual([]);
});

test("a reserved launch or a previously reported stale run does not interrupt other work", async () => {
  const { api, reserve, record, ask, s } = setup();
  await api.wait(alpha);
  reserve(alpha, spec("reader", "b"));
  const during = await api.wait(alpha, { timeout: 2000, pause: async () => { ask(); } });
  expect(during.workers.map(w => w.state)).toEqual(["idle", "pending"]);
  expect(during.messages).toHaveLength(1);
  record("c".repeat(32));
  const first = await api.wait(alpha, { runs: [s.run] });
  expect(first.workers[0]).toMatchObject({ state: "stale", notice: true });
  const again = await api.wait(alpha, { ...first.selection, timeout: 2000, pause: async () => { ask(); } });
  expect(again.workers[0]).toMatchObject({ state: "stale", notice: false });
  expect(again.messages).toHaveLength(1);
});

test("only the owner can drain a departed worker's last retained turn once", async () => {
  const { api, s } = setup();
  api.leave(worker(s));
  expect((await api.wait(beta, { runs: [s.run] })).workers[0].turns).toEqual([]);
  expect((await api.wait(alpha)).workers[0].turns).toEqual([{ turn: 1, outcome: "finished" }]);
  expect((await api.wait(alpha)).workers).toEqual([]);
  expect((await api.wait(alpha, { runs: [s.run] })).workers[0].turns).toEqual([]);
  expect(() => api.join(worker(s))).toThrow();
});

test("a dead holder cannot advertise an open turn as deliverable or completed", async () => {
  const { api, save, s } = setup();
  const holder = Bun.spawn([process.execPath, "--no-env-file", "-e", "process.exit(0)"]);
  await holder.exited;
  const lost = { state: "working", holder_pid: holder.pid, turns: [{ turn: 1 }] };
  save(lost);
  expect(api.roster(alpha).find(m => m.run === s.run).delivery).toBe("unavailable");
  expect((await api.wait(alpha)).workers[0]).toMatchObject({ state: "lost", turns: [], notice: true });
  expect((await api.wait(alpha)).workers[0].notice).toBe(false);
  save({ ...lost, gen: 2 });
  expect((await api.wait(alpha)).workers[0].notice).toBe(true);
  save({ gen: 3 });
  expect((await api.wait(alpha)).workers[0].turns).toHaveLength(1);
});

test("a holder can finish between the retained read and the liveness check", async () => {
  const { retainedProgress } = await import("../../src/workers/backends/headless-state.ts");
  const { dir, save } = setup();
  save({ holder_pid: process.pid, state: "working", turns: [{ turn: 1 }] });
  const view = retainedProgress(dir, () => { save(); return false; });
  expect(view).toMatchObject({ state: "idle", turns: [{ turn: 1, outcome: "finished" }] });
});

test("unreadable records cannot narrow a broadcast or permanently consume an ended run", async () => {
  const { api, dir, s, start, clock } = setup(), other = spec("reader", "b");
  const path = join(dir, "worker.json"), original = readFileSync(path);
  start(alpha, other);
  writeFileSync(path, "{");
  expect(() => api.message(alpha, { key: messageKey(clock()), to: "team", text: "status", request: false })).toThrow();
  expect(api.inbox(worker(other))).toEqual([]);
  api.leave(worker(s));
  expect((await api.wait(alpha)).workers[0].state).toBe("unavailable");
  for (const id of [undefined, null, "short", 12]) {
    writeFileSync(path, JSON.stringify({ ...JSON.parse(original), id }));
    expect((await api.wait(alpha)).workers[0].state).toBe("unavailable");
  }
  unlinkSync(path);
  expect((await api.wait(alpha)).workers[0].state).toBe("unavailable");
  writeFileSync(path, original);
  expect((await api.wait(alpha)).workers[0].turns).toEqual([{ turn: 1, outcome: "finished" }]);
});

test("a confirmed session that failed before enrollment settled still reports its turn", async () => {
  const { api, reserve, confirm } = fixture(), s = spec("writer", "a");
  api.join(alpha);
  reserve(alpha, s);
  const store = recordStore();
  const settle = await store.lock(s.name, () => api.enrollment(alpha, false)(s));
  confirm(alpha, s);
  api.join(worker(s));
  const path = join(store.runDir(s.name), "state.json"), st = JSON.parse(readFileSync(path));
  st.state = "failed";
  st.turns[0].outcome = "failed";
  writeFileSync(path, JSON.stringify(st));
  expect(await settle("accepted")).toBe("accepted");
  expect(api.roster(alpha).find(m => m.run === s.run).delivery).toBe("unavailable");
  expect((await api.wait(alpha)).workers[0].turns).toEqual([{ turn: 1, outcome: "failed" }]);
});

test("an unreadable launch needs reconciliation, and an unreadable departure wakes only once", async () => {
  const { api, s, dir, save, ask, reserve, store } = setup();
  api.leave(worker(s));
  writeFileSync(join(dir, "state.json"), "{");
  expect((await api.wait(alpha)).workers[0]).toMatchObject({ state: "unavailable", notice: true });
  const again = await api.wait(alpha, { timeout: 2000, pause: async () => { ask(); } });
  expect(again.workers[0].notice).toBe(false);
  expect(again.messages).toHaveLength(1);
  save();
  expect((await api.wait(alpha)).workers[0].turns).toHaveLength(1);

  const next = spec("other", "c");
  reserve(alpha, next);
  const settle = await store.lock(next.name, () => api.enrollment(alpha, false)(next));
  writeFileSync(join(store.runDir(next.name), "state.json"), "{");
  expect(await settle("accepted")).toBe("uncertain");
  expect(() => api.launch(alpha, next.run, "accepted")).toThrow();
});

test("a busy departure does not consume a later cleanup notice", async () => {
  const { api, store, s, dir } = setup();
  api.leave(worker(s));
  await store.lock(s.name, async () => {
    expect((await api.wait(alpha)).workers[0]).toMatchObject({ state: "busy", notice: false });
  });
  const { renameSync } = await import("node:fs");
  renameSync(dir, dir + "-removed");
  expect((await api.wait(alpha)).workers[0]).toMatchObject({ state: "stale", notice: true });
  expect((await api.wait(alpha)).workers).toEqual([]);
});

test("an unusable worker with a removed checkout cannot veto a healthy sibling's mail", async () => {
  const { api, start, store, save, dir, s, clock } = setup();
  const other = spec("reader", "b"), id = start(alpha, other);
  const record = newRecord({ id: s.run, name: s.name, cwd: join(dir, "removed"), kind: s.harness, model: "fixture" }, { backend: "headless" });
  store.write(dir, record);
  const action = { key: messageKey(clock()), to: "team", text: "status", request: false };
  expect(() => api.message(alpha, action)).toThrow();
  const holder = Bun.spawn([process.execPath, "--no-env-file", "-e", "process.exit(0)"]);
  await holder.exited;
  for (const state of ["stopped", "failed", "no_task", "working"]) {
    save(state === "working" ? { state, holder_pid: holder.pid, turns: [{ turn: 1 }] } : { state });
    const sent = api.message(alpha, { ...action, key: messageKey(clock()) });
    expect(sent.recipients.map(r => r.participant)).toEqual([id]);
  }
});

test("a scoped check retries brief contention and verifies the route again even without a wait budget", async () => {
  const { cwd, api, clock } = fixture(), owner = api.join(alpha).participant;
  const project = projectStore(cwd, clock);
  let edits = 0, checks = 0;
  const guarded = { ...project, edit(fn) {
    if (++edits === 1) throw new TeamError("busy");
    return project.edit(fn);
  } };
  const result = await waitForMember(guarded, s => s.members.find(m => m.id === owner),
    { runs: [] }, undefined, async () => ++checks > 0);
  expect(checks).toBe(2);
  expect(result.selection).toEqual({ runs: [] });
});

test("observed worker replacement closes its questions and preserves the text", async () => {
  const { api, s, clock, record } = setup(), who = worker(s);
  const to = api.roster(who).find(m => m.role === "lead").participant;
  const q = api.message(who, { to, key: messageKey(clock()), text: "Which key?", request: true });
  expect(api.inbox(alpha, true)).toHaveLength(1);
  record("f".repeat(32));
  expect((await api.wait(alpha)).workers[0]).toMatchObject({ state: "stale", notice: true });
  expect(api.inbox(alpha, true)).toHaveLength(0);
  expect(api.read(alpha, q.message_id).text).toBe("Which key?");
  expect((await api.wait(alpha)).workers).toEqual([]);
});
