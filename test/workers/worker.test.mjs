// The worker commands through the worker module, against fake adapters: a record the real constructor built under a
// temporary root, and no holder, no hc and no HOME of its own. What a backend's own files and processes say is its
// adapter's (the headless adapter's classification is tested at the end, against a stubbed channel); what the commands
// answer from what an adapter says is tested here.
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { takeOverNext } from "../../src/cli/next.ts";
import { sendCommand, stopCommand, waitCommand, workersCommand } from "../../src/workers/workers.ts";
import { watchCommand } from "../../src/workers/watch.ts";
import { workers } from "../../src/workers/worker.ts";
import { closeRun, fixesSent, note, openRun, takenOver } from "../../src/ledger/observed.ts";
import { appendRow, closeEntry, fixesOf, LEDGER_PATH, read, runOfLaunch } from "../../src/ledger/ledger.ts";
import { warningCode } from "../../src/cli/warnings.ts";
import { amend, newRecord, recordStore } from "../../src/workers/worker-record.ts";
import { leadPlace, samePlace } from "../../src/launch/backends.ts";
import { CLOSING } from "../../src/cli/wording.ts";
import { takeLock, releaseFileLock, lockIsStale, underGuard } from "../../src/platform/state-files.ts";
import { cfg, cliEnv, scratch, SCRIPT } from "../helpers.mjs";

const MARK = "PRIVATE-FAKE-TEXT-5e1d";
// A run folder with a record built as launch builds it.
const worker = (root, name = "w1", where = { backend: "headless" }) => {
  const store = recordStore(root), dir = store.runDir(name), record = newRecord({ name, kind: "claude", model: "m", cwd: "/work" }, where);
  mkdirSync(dir, { recursive: true }); store.write(dir, record); return { dir, record, store };
};
const viewOf = (me, over = {}) => ({ name: me.name, kind: me.record.kind, model: me.record.model, effort: null, cwd: me.record.cwd, state: "working", gen: 1, turn: 1,
  seconds_since_event: 0, last_tool: null, tasks: 0, queued: 0, session: null, report: null, turns: [{ turn: 1, outcome: "running", report: null, delivered: 0 }], ...over });
// A fake adapter: `script` says what each look sees, in order (the last repeating), and what send and stop answer.
const fake = (script = {}) => {
  const calls = [], looks = [...(script.looks ?? [{}])];
  return { calls, adapter: {
    owns: () => false, follows: () => null,
    look: async (me) => { calls.push(["look", me.name]); return { view: viewOf(me, looks.length > 1 ? looks.shift() : looks[0]), next: [] }; },
    pending: (me, reported) => { calls.push(["pending", me.name, reported]); return script.pending ?? true; },
    beforeSend: () => { calls.push(["beforeSend"]); return script.beforeSend ?? []; },
    limit: (m) => (m.length > (script.limit ?? Infinity) ? "too long" : null),
    send: async (me, message) => { calls.push(["send", message]); if (script.sendThrows) throw Object.assign(new Error(script.sendThrows), { next: [{ why: "refusal step" }] }); return script.sent; },
    stop: async () => { calls.push(["stop"]); return script.stopped; },
    end: async (me, opts) => { calls.push(["end", opts.dryRun]); return script.held ?? null; },
    release: (me) => { calls.push(["release", me.record.id]); },
  } };
};
// A backend that follows send, stop and watch elsewhere.
const elsewhere = { owns: () => false, follows: (me, op) => ["send", "stop", "watch"].includes(op) ? { why: `${me.record.name} runs elsewhere`, next: [{ why: `follow ${op} there` }] } : null, pending: () => false, end: async () => null, release: () => {} };
const opts = (ws, more = {}) => ({ workers: ws, env: {}, settings: () => cfg(), pause: async () => {}, ...more });

test("wait answers from what an adapter sees: a turn ended once, said once, and what a wait has reported is kept in the run folder", async () => {
  const root = scratch("worker-wait"), { dir } = worker(root), f = fake({ looks: [{}, { state: "idle", turns: [{ turn: 1, outcome: "finished", report: "/r/turn-1.md", delivered: 0 }] }] });
  const ws = workers({ root, adapters: { headless: f.adapter } });
  const r = await waitCommand(["--name", "w1", "--timeout", "1000ms"], opts(ws));
  expect([r.ok, r.state, r.headline]).toEqual([true, "finished", "routr: w1 finished a turn"]);
  expect(r.workers.map((w) => [w.name, w.state, w.gen, w.turns.map((t) => t.turn)])).toEqual([["w1", "idle", 1, [1]]]);
  expect(r.next[0].template).toContain("routr check --brief <task-file> --report /r/turn-1.md");
  expect(JSON.parse(readFileSync(join(dir, "seen.json"), "utf8"))).toEqual({ turn: 1, notice: null });
  // Reported once: the same turn is not news again.
  const again = await waitCommand(["--name", "w1", "--timeout", "0"], opts(workers({ root, adapters: { headless: f.adapter } })));
  expect([again.state, again.headline]).toEqual(["idle", "routr: nothing running: w1 idle"]);
  // Unnamed, the adapter says which it watches, from what was reported.
  const unnamed = await waitCommand(["--timeout", "0"], opts(workers({ root, adapters: { headless: { ...f.adapter, pending: (me, reported) => (f.calls.push(["pending", me.name, reported]), false) } } })));
  expect([unnamed.state, unnamed.headline]).toEqual(["none", "routr: no worker to wait on"]);
  expect(f.calls.filter((c) => c[0] === "pending")).toEqual([["pending", "w1", 1]]);
  const missing = await waitCommand(["--name", "nobody", "--timeout", "0"], opts(ws));
  expect([missing.ok, missing.error]).toEqual([false, "no worker named nobody; routr workers lists them"]);
});

test("wait says a turn that did not finish by how it ended, never as finished, while its worker has not settled", async () => {
  // Measured live 2026-11-11: Claude turns that failed to sign in were headlined "finished a turn" before the holder
  // settled as failed. The state here is the holder's between turns, so no notice says it.
  const turn = (n, outcome) => ({ turn: n, outcome, report: `/r/turn-${n}.md`, delivered: 0 });
  for (const [turns, said] of [[[turn(1, "failed")], "routr: w1's turn 1 failed"], [[turn(1, "no_finish")], "routr: w1's turn 1 ended without finishing"],
    [[turn(1, "finished"), turn(2, "failed")], "routr: w1 finished a turn, turn 2 failed"], [[turn(1, "finished"), turn(2, "finished")], "routr: w1 finished 2 turns"],
    [[turn(1, "stopped"), turn(2, "not_started")], "routr: w1's turn 1 was stopped, turn 2 did not start"]]) {
    const root = scratch("worker-wait-outcome"); worker(root);
    const f = fake({ looks: [{ state: "waiting", turns }] });
    const r = await waitCommand(["--name", "w1", "--timeout", "0"], opts(workers({ root, adapters: { headless: f.adapter } })));
    expect([r.state, r.headline]).toEqual(["finished", said]);
  }
});

test("a worker another backend follows is said, with that backend's steps, by send, stop and watch, and none acts on it", async () => {
  const root = scratch("worker-elsewhere"), f = fake();
  worker(root, "w1", { backend: "terminal", terminal_name: "w1", config: {} });
  const ws = workers({ root, adapters: { headless: f.adapter, terminal: elsewhere } });
  const sent = await sendCommand(["--name", "w1", "--kind", "other", "--task", MARK], opts(ws));
  expect([sent.ok, sent.state, sent.headline, sent.next]).toEqual([false, "refused", "routr: w1 runs elsewhere; nothing was sent", [{ why: "follow send there" }]]);
  const stopped = await stopCommand(["--name", "w1"], opts(ws));
  expect([stopped.ok, stopped.state, stopped.headline, stopped.next]).toEqual([false, "refused", "routr: w1 runs elsewhere; nothing was stopped", [{ why: "follow stop there" }]]);
  await expect(watchCommand(["--name", "w1"], { workers: ws, write: () => {} })).rejects.toThrow("w1 runs elsewhere; its terminal shows it");
  expect(f.calls).toEqual([]);
  expect(JSON.stringify([sent, stopped])).not.toContain(MARK);
});

test("send reads the message only after the warnings that come before it, and every refusal keeps them", async () => {
  const root = scratch("worker-send"), withheld = ["TRACEPARENT withheld"];
  worker(root);
  const delivered = { state: "delivered", ok: true, message: { code: "accepted" }, said: "w1: taken", next: [{ why: "wait" }] };
  let f = fake({ beforeSend: withheld, sent: delivered });
  const ok = await sendCommand(["--name", "w1", "--kind", "other", "--task", `  ${MARK}  `], opts(workers({ root, adapters: { headless: f.adapter } })));
  expect([ok.ok, ok.state, ok.headline, ok.message, ok.warnings, ok.next]).toEqual([true, "delivered", "routr: w1: taken", { code: "accepted" }, withheld, [{ why: "wait" }]]);
  expect(f.calls).toEqual([["beforeSend"], ["send", `${MARK}\n\n${CLOSING}`]]);
  // A task file that cannot be read, an empty message, one over the adapter's limit, and the adapter's own refusal.
  f = fake({ beforeSend: withheld, limit: CLOSING.length + 10, sendThrows: "w1's process does not answer", sent: delivered });
  const ws = workers({ root, adapters: { headless: f.adapter } });
  for (const [args, error, next] of [
    [["--task-file", join(root, "missing.md")], "could not read", []],
    [["--task-file", (writeFileSync(join(root, "blank.md"), "  \n"), join(root, "blank.md"))], "The message must not be empty", []],
    [["--task", "x".repeat(20)], "too long", []],
    [["--task", "fine"], "w1's process does not answer", [{ why: "refusal step" }]],
  ]) {
    const r = await sendCommand(["--name", "w1", "--kind", "other", ...args], opts(ws, { settings: () => ({ config: cfg(), notes: ["a settings note"] }) }));
    expect([r.ok, r.state, r.warnings, r.next]).toEqual([false, "failed", [...withheld, ...(args[1] === "fine" ? ["a settings note"] : [])], next]);
    expect(r.error).toContain(error);
  }
  // A harness turned off is refused after the settings notes are said.
  const off = await sendCommand(["--name", "w1", "--kind", "other", "--task", "fine"], opts(ws, { settings: () => cfg({ subscriptions: { claude: { enabled: false } } }) }));
  expect([off.ok, off.error.includes("off")]).toEqual([false, true]);
});

test("stop answers what the adapter found, and always says how to remove the run folder after", async () => {
  const root = scratch("worker-stop");
  worker(root);
  const f = fake({ stopped: { state: "lost", ok: false, said: "w1's process is gone", warnings: ["unseen"], next: [{ why: "clean up" }] } });
  const r = await stopCommand(["--name", "w1"], opts(workers({ root, adapters: { headless: f.adapter } })));
  expect([r.ok, r.state, r.headline, r.warnings]).toEqual([false, "lost", "routr: w1's process is gone", ["unseen"]]);
  expect(r.next.map((n) => n.why)).toEqual(["clean up", "Remove its run folder and reports once you have what you need from them."]);
  expect(r.next.at(-1).argv).toEqual(["routr", "cleanup", "--worker", "w1"]);
});

test("workers lists every worker of routr's, without what only a wait follows, and a named one that is not there fails", async () => {
  const root = scratch("worker-list");
  worker(root, "a1"); worker(root, "b2");
  const store = recordStore(root);
  mkdirSync(store.runDir("c3")); writeFileSync(join(store.runDir("c3"), "worker.json"), JSON.stringify({ format: 2, name: "c3" })); // not routr's
  const f = fake(), ws = workers({ root, adapters: { headless: f.adapter } });
  const r = await workersCommand([], opts(ws));
  expect([r.ok, r.headline, r.workers.map((w) => w.name)]).toEqual([true, "routr: a1 working, b2 working", ["a1", "b2"]]);
  for (const w of r.workers) { expect(w).not.toHaveProperty("gen"); expect(w).not.toHaveProperty("turns"); }
  const missing = await workersCommand(["--name", "c3"], opts(ws));
  expect([missing.ok, missing.error]).toEqual([false, "no worker named c3"]);
});

test("a record that cannot be read is shown by every command, never acted on, and stopped only where its run folder says what runs it", async () => {
  const root = scratch("worker-unreadable"), { dir } = worker(root);
  writeFileSync(join(dir, "worker.json"), "{");
  const f = fake(), ws = workers({ root, adapters: { headless: f.adapter } });
  const listed = await workersCommand([], opts(ws));
  expect(listed.workers).toEqual([{ name: "w1", kind: null, model: null, effort: null, cwd: null, state: "unreadable", turn: 0, seconds_since_event: null, last_tool: null, tasks: 0, queued: 0, session: null, report: null }]);
  const waited = await waitCommand(["--timeout", "0"], opts(ws));
  expect([waited.state, waited.headline]).toEqual(["running", "routr: still running: w1 (its state could not be read)"]);
  const why = "w1's worker.json could not be read just now (not_json), so what it is doing is not known: try again in a moment";
  const sent = await sendCommand(["--name", "w1", "--kind", "other", "--task", MARK], opts(ws));
  expect([sent.state, sent.error, sent.next.length]).toEqual(["failed", why, 2]);
  expect(sent.next[1].why).toContain(`keep what you need from ${dir}`);
  const stopped = await stopCommand(["--name", "w1"], opts(ws));
  expect([stopped.state, stopped.headline, stopped.next.length]).toEqual(["unknown", `routr: No stop was attempted. ${why}`, 3]);
  // Its run folder says a backend runs it: that backend is asked to stop it, with no record.
  const owner = fake({ stopped: { state: "stopped", ok: true, said: "stopped w1", warnings: [], next: [] } });
  const owned = await stopCommand(["--name", "w1"], opts(workers({ root, adapters: { headless: { ...owner.adapter, owns: () => true } } })));
  expect([owned.ok, owned.state]).toEqual([true, "stopped"]);
  await expect(watchCommand(["--name", "w1"], { workers: ws, write: () => {} })).rejects.toThrow("no worker named w1");
  expect(f.calls).toEqual([]);
});

test("watch follows one worker until its record is gone or another worker has its name", async () => {
  const root = scratch("worker-watch"), { dir, store } = worker(root), lines = [];
  let n = 0;
  const f = fake({ looks: [{}, { state: "idle", turns: [{ turn: 1, outcome: "finished", report: "/r/turn-1.md", delivered: 0 }] }] });
  const ws = workers({ root, adapters: { headless: f.adapter } });
  const code = await watchCommand(["--name", "w1"], { workers: ws, env: {}, write: (s) => lines.push(s), now: () => 0,
    // After two looks, the same name launched again: not this worker.
    pause: async () => { if (++n === 2) store.write(dir, newRecord({ name: "w1", kind: "claude", model: "m", cwd: "/work" }, { backend: "headless" })); } });
  expect(code).toBe(0);
  const text = lines.join("");
  expect(text).toContain("turn 1 ended (finished): report at /r/turn-1.md");
  expect(text.trim().split("\n").at(-1)).toEndWith("cleaned up");
  expect(f.calls.filter((c) => c[0] === "look")).toHaveLength(2);
});

const cleanupOut = () => ({ ok: false, headline: "", unavailable: [], warnings: [], next: [], steps: [], ran: [] });
test("finish asks the worker's harness what its session used once the backend has ended it, says so as a step, and the run's closing line keeps the answer", async () => {
  const root = scratch("worker-used"), { dir } = worker(root), ledger = join(root, "ledger.jsonl"), session = "e2c9a304-de4c-4384-983c-bde9067a68e2";
  const advice = { id: "ab12cd34", ts: "2026-12-04T10:00:00.000Z", mode: "dispatch", question_set: "r5", provider: "typesafe", decision_model: "jev-1.14.0", brief_sha: "0123456789ab", brief_chars: 900, level: "standard", sure: true, between: null, work_type: "implement", high_risk: false, facts: {} };
  openRun(advice, { launch_id: "5a39c503-ca3b-4ea9-9850-eb11c703d5a3", project: "acme", subscription: "claude", model: "m", effort: null, backend: "headless", name: "w1", at: Date.parse("2026-12-04T10:01:00.000Z") }, { ledger, dir });
  const order = [], f = fake(), adapter = { ...f.adapter, end: async (me, o) => { order.push(`end ${o.dryRun}`); return null; }, session: async () => { order.push("session"); return { session }; } };
  const exec = async (cmd, args) => { order.push(`${cmd} ${args[args.indexOf("--resume") + 1]}`); return JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 0, modelUsage: { m: { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4 } } }); };
  const on = { root, adapters: { headless: adapter }, ready: async () => null, usedRead: { exec, tmp: scratch("worker-used-tmp") } };
  const closing = () => readFileSync(ledger, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((e) => !e.chose);
  // A dry run asks nothing; neither does a cleanup under the switch, whose row then has no entry at all.
  await workers({ ...on, env: {} }).finish("w1", { dryRun: true }, cleanupOut());
  expect(order).toEqual(["end true"]);
  const removed = await workers({ ...on, env: {} }).finish("w1", {}, cleanupOut());
  expect(order).toEqual(["end true", "end false", "session", `claude ${session}`]);   // ended first, asked before the folder goes
  expect([removed.ok, removed.state, existsSync(dir)]).toEqual([true, "removed", false]);
  expect(removed.steps.find((x) => x.step === "used")).toEqual({ step: "used", ok: true, detail: "Asked Claude Code what its session used" });
  expect(closing()).toHaveLength(1);
  expect(closing()[0].observed.used).toEqual({ covers: "session", counts: [{ model: "m", input: 8, cache_read: 3, cache_write: 4, output: 2 }] });
  // A reason in place of a count is said the same way; with the switch set there is no step, no call and no entry.
  const { dir: dir2 } = worker(root, "w2");
  openRun(advice, { launch_id: "55f4ce08-f8b9-4541-bace-c2e7d10baac7", project: "acme", subscription: "claude", model: "m", effort: null, backend: "headless", name: "w2", at: Date.now() }, { ledger, dir: dir2 });
  const none = await workers({ ...on, env: {}, adapters: { headless: { ...f.adapter, session: async () => ({ missing: "not_found" }) } } }).finish("w2", {}, cleanupOut());
  expect(none.steps.find((x) => x.step === "used").detail).toBe("No count of what its session used (no_session)");
  expect(closing()[1].observed.used).toEqual({ missing: "no_session" });
  const { dir: dir3 } = worker(root, "w3"), before = order.length;
  openRun(advice, { launch_id: "ef4594ad-a026-4bdf-8fca-002ad5617cc4", project: "acme", subscription: "claude", model: "m", effort: null, backend: "headless", name: "w3", at: Date.now() }, { ledger, dir: dir3 });
  const off = await workers({ ...on, env: { ROUTR_NO_USED_READ: "1" } }).finish("w3", {}, cleanupOut());
  expect([off.state, off.steps.some((x) => x.step === "used"), order.length - before, "used" in closing()[2].observed]).toEqual(["removed", false, 2, false]);
});

test("finish removes a worker's run folder only after its backend says nothing of it runs, and a dry run removes nothing", async () => {
  const root = scratch("worker-finish"), { dir, record } = worker(root);
  const held = fake({ held: { why: "w1 is still running", next: [{ why: "wait" }] } });
  const kept = await workers({ root, adapters: { headless: held.adapter } }).finish("w1", {}, cleanupOut());
  expect([kept.state, kept.headline, kept.next]).toEqual(["refused", "routr: kept w1: w1 is still running", [{ why: "wait" }]]);
  const f = fake(), ws = workers({ root, adapters: { headless: f.adapter } });
  const planned = await ws.finish("w1", { dryRun: true }, cleanupOut());
  expect([planned.state, existsSync(dir)]).toEqual(["planned", true]);
  const removed = await ws.finish("w1", {}, cleanupOut());
  expect([removed.ok, removed.state, existsSync(dir)]).toEqual([true, "removed", false]);
  expect(f.calls).toEqual([["end", true], ["end", false], ["release", record.id]]);
  expect(removed.warnings).toEqual(["w1 worked in /work: its changes there are yours to check and keep"]);
  const absent = await ws.finish("w1", {}, cleanupOut());
  expect([absent.ok, absent.state]).toEqual([true, "absent"]);
});

test("a worker read during the previous release cannot strand a live lock", async () => {
  const { store } = worker(scratch("worker-release")), file = join(store.dir, "w1.lock");
  // Old owner has unlinked its lock but has not yet dropped the guard.
  let observed = false;
  expect(underGuard(file, () => {
    store.tryRead("w1", () => { observed = true; });
    return true;
  })).toBe(true);
  expect(existsSync(file)).toBe(false);
  expect(observed).toBe(false);
  expect(store.tryRead("w1", (_, record) => record.name)).toBe("w1");
  await store.lock("w1", assertOwned => assertOwned());
  expect(existsSync(file)).toBe(false);
});

test("a short worker read keeps its guard until release, even on an exception", () => {
  const { store } = worker(scratch("worker-read-release")), file = join(store.dir, "w1.lock");
  writeFileSync(file, "999999999");
  expect(() => store.tryRead("w1", () => {
    expect(underGuard(file, () => true)).toBe(false);
    expect(store.tryRead("w1", () => true)).toBeNull();
    throw new Error("reader stopped");
  })).toThrow("reader stopped");
  expect(existsSync(file)).toBe(false);
  expect(existsSync(file + ".takeover")).toBe(false);
});

test("finish binds the worker it looked at: one launched again under its name while cleanup waited for the lock is kept", async () => {
  const root = scratch("worker-relaunched"), { dir, store } = worker(root), lock = join(store.dir, "w1.lock");
  expect(takeLock(lock, lockIsStale)).toBe(true);
  const f = fake(), finishing = workers({ root, adapters: { headless: f.adapter } }).finish("w1", {}, cleanupOut());
  // While cleanup waits for the lock: w1 finished by hand, and another w1 launched.
  await Bun.sleep(150);
  const next = newRecord({ name: "w1", kind: "claude", model: "m", cwd: "/work" }, { backend: "headless" });
  store.write(dir, next);
  releaseFileLock(lock);
  const r = await finishing;
  expect([r.ok, r.state, r.headline]).toEqual([false, "refused", "routr: kept w1: its record changed while cleanup waited"]);
  expect(f.calls).toEqual([]);
  expect(store.read("w1").worker.id).toBe(next.id);
});

test("a finish for a worker shown to someone binds its id and what it was seen doing, checked under the lock", async () => {
  const root = scratch("worker-expect"), { dir, record } = worker(root), f = fake({ looks: [{ state: "idle" }] });
  const ws = workers({ root, adapters: { headless: f.adapter } });
  const other = await ws.finish("w1", { expect: { id: "f".repeat(32), states: ["idle"] } }, cleanupOut());
  expect([other.state, other.headline]).toEqual(["refused", "routr: kept w1: its record changed while cleanup waited"]);
  const busy = await ws.finish("w1", { expect: { id: record.id, states: ["finished", "gone"] } }, cleanupOut());
  expect([busy.state, busy.headline]).toEqual(["refused", "routr: kept w1: w1 is idle now, not finished or gone"]);
  expect(existsSync(dir)).toBe(true);
  const done = await ws.finish("w1", { expect: { id: record.id, states: ["idle"] } }, cleanupOut());
  expect([done.state, existsSync(dir)]).toEqual(["removed", false]);
  expect(f.calls.filter((c) => c[0] === "end")).toEqual([["end", false]]);
});

test("a record changed after launch is checked again as a whole, and the module's identity check follows the record there", () => {
  const root = scratch("worker-still"), { dir, record, store } = worker(root, "w1", { backend: "terminal", terminal_name: "w1", config: {} });
  const w = workers({ root, adapters: { headless: fake().adapter, terminal: elsewhere } }).one("w1");
  expect([w.backend, w.still()]).toEqual(["terminal", "same"]);
  store.write(dir, amend(record, { terminal: "t9" }));
  expect(w.still()).toBe("same");
  writeFileSync(join(dir, "worker.json"), "{");
  expect(w.still()).toEqual({ unreadable: "not_json" });
  store.write(dir, newRecord({ name: "w1", kind: "claude", model: "m", cwd: "/work" }, { backend: "headless" }));
  expect(w.still()).toBe("replaced");
});

test("a finish for a worker someone was shown needs an id to bind: none named, or a record with none, finishes nothing", async () => {
  const root = scratch("worker-expect-id"), { dir } = worker(root), f = fake({ looks: [{ state: "idle" }] });
  const ws = workers({ root, adapters: { headless: f.adapter } });
  for (const shown of [{ states: ["idle"] }, { id: undefined, states: ["idle"] }, { id: "", states: ["idle"] }]) {
    const r = await ws.finish("w1", { expect: shown }, cleanupOut());
    expect([r.state, r.headline]).toEqual(["refused", "routr: kept w1: its record changed while cleanup waited"]);
  }
  // A record written before records had ids: the commands take two with none as one worker, as they always have, but
  // nothing it was shown finishes it.
  const legacy = { format: 1, name: "w1", kind: "claude", model: "m", cwd: "/work" };
  writeFileSync(join(dir, "worker.json"), JSON.stringify(legacy));
  const w = ws.one("w1");
  expect(w.still()).toBe("same");
  const shown = await ws.finish("w1", { expect: { id: undefined, states: ["idle"] } }, cleanupOut());
  expect([shown.state, existsSync(dir)]).toEqual(["refused", true]);
  expect(f.calls.filter((c) => c[0] === "end")).toEqual([]);
  // cleanup --worker itself finishes it, as it always has.
  const cli = await ws.finish("w1", {}, cleanupOut());
  expect([cli.state, existsSync(dir)]).toEqual(["removed", false]);
});

test("a record's backend picks only the table's own adapters: any other name, an inherited one included, reads as headless", async () => {
  const root = scratch("worker-dispatch"), store = recordStore(root), f = fake();
  for (const [name, backend] of [["a1", "constructor"], ["b2", "toString"], ["c3", "__proto__"], ["d4", "pane"]]) {
    mkdirSync(store.runDir(name), { recursive: true });
    writeFileSync(join(store.runDir(name), "worker.json"), JSON.stringify({ format: 1, id: name.repeat(16), name, kind: "claude", model: "m", cwd: "/work", backend,
      ...(backend === "pane" ? { pane: "w1:p2", pane_terminal: "term_a" } : {}) }));
  }
  const r = await workersCommand([], opts(workers({ root, adapters: { headless: f.adapter, terminal: elsewhere } })));
  expect([r.ok, r.workers.map((w) => [w.name, w.state])]).toEqual([true, [["a1", "working"], ["b2", "working"], ["c3", "working"], ["d4", "working"]]]);
  expect(f.calls.filter((c) => c[0] === "look").map((c) => c[1])).toEqual(["a1", "b2", "c3", "d4"]);
});

test("wait points at what a backend's look says for a turn that ended without a report, and at the worker's folder otherwise", async () => {
  const root = scratch("worker-wait-next");
  worker(root, "a1"); worker(root, "b2");
  const ended = { state: "idle", turns: [{ turn: 1, outcome: "finished", report: null, delivered: 0 }] }, f = fake({ looks: [ended] });
  const adapter = { ...f.adapter, look: async (me, o) => { const l = await f.adapter.look(me, o); return me.name === "a1" ? { ...l, next: [{ why: "read its terminal" }] } : l; } };
  const r = await waitCommand(["--name", "a1", "--name", "b2", "--timeout", "0"], opts(workers({ root, adapters: { headless: adapter } })));
  expect(r.state).toBe("finished");
  expect(r.next.map((n) => n.why)).toEqual(["read its terminal", "b2's turn 1 ended (finished) without a report: look at the worker's folder and its changes yourself."]);
});

test("workers --name refuses a worker cleaned up or replaced by another's folder before it was looked at; unnamed, it is left out", async () => {
  const root = scratch("worker-vanished"), f = fake();
  for (const replace of [(dir) => rmSync(dir, { recursive: true }), (dir) => writeFileSync(join(dir, "worker.json"), JSON.stringify({ format: 2, name: "w1" }))]) {
    const { dir } = worker(root), real = workers({ root, adapters: { headless: f.adapter } });
    const ws = { ...real, find: (n) => { const h = real.find(n); replace(dir); return h; }, all: () => { const hs = real.all(); replace(dir); return hs; } };
    const named = await workersCommand(["--name", "w1"], opts(ws));
    expect([named.ok, named.error]).toEqual([false, "no worker named w1"]);
    rmSync(dir, { recursive: true, force: true }); worker(root);
    const unnamed = await workersCommand([], opts(ws));
    expect([unnamed.ok, unnamed.workers]).toEqual([true, []]);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an unnamed wait that finds a running folder whose record is not routr's fails as for a name, and passes over one at rest", async () => {
  const root = scratch("worker-wait-foreign"), store = recordStore(root), dir = store.runDir("w1");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "worker.json"), JSON.stringify({ format: 2, name: "w1" }));
  writeFileSync(join(dir, "state.json"), JSON.stringify({ state: "working", turn: 1, turns: [{ turn: 1 }] }));
  // The real adapters: whether a folder runs is read from its holder's state, as a headless worker's is.
  const r = await waitCommand(["--timeout", "0"], opts(workers({ root })));
  expect([r.ok, r.state, r.error]).toEqual([false, "failed", "no worker named w1; routr workers lists them"]);
  writeFileSync(join(dir, "state.json"), JSON.stringify({ state: "idle", turn: 1, turns: [{ turn: 1, outcome: "finished" }] }));
  writeFileSync(join(dir, "seen.json"), JSON.stringify({ turn: 1, notice: null }));
  const atRest = await waitCommand(["--timeout", "0"], opts(workers({ root })));
  expect([atRest.ok, atRest.state, atRest.headline]).toEqual([true, "none", "routr: no worker to wait on"]);
});

test("an action's identity is the record's id as written: different ids are different workers, whatever their kind", async () => {
  const root = scratch("worker-raw-ids"), store = recordStore(root), dir = store.runDir("w1"), f = fake();
  mkdirSync(dir, { recursive: true });
  const as = (id) => writeFileSync(join(dir, "worker.json"), JSON.stringify({ format: 1, name: "w1", kind: "claude", model: "m", cwd: "/work", ...(id === undefined ? {} : { id }) }));
  const ws = workers({ root, adapters: { headless: f.adapter } });
  for (const [first, then, want] of [[0, 1, "replaced"], [undefined, null, "replaced"], [null, undefined, "replaced"], [0, "0", "replaced"], [undefined, undefined, "same"], [0, 0, "same"]]) {
    as(first); const w = ws.one("w1"); as(then);
    expect([first, then, w.still()]).toEqual([first, then, want]);
  }
  // A finish for a worker someone was shown never binds an id that is not a string, even one that matches.
  as(0);
  const shown = await ws.finish("w1", { expect: { id: 0, states: ["working"] } }, cleanupOut());
  expect([shown.state, existsSync(dir)]).toEqual(["refused", true]);
});

test("what a command sees follows the name: a worker launched again under it while wait sleeps is shown as it is now", async () => {
  const root = scratch("worker-relaunched-seen"), { dir, store } = worker(root), f = fake({ looks: [{ state: "working" }] });
  const ws = workers({ root, adapters: { headless: f.adapter } });
  let t = 0;
  const r = await waitCommand(["--name", "w1", "--timeout", "1000ms"], opts(ws, { now: () => t,
    pause: async () => { store.write(dir, newRecord({ name: "w1", kind: "claude", model: "m2", cwd: "/work" }, { backend: "headless" })); t += 2000; } }));
  expect([r.state, r.workers.map((w) => [w.name, w.model])]).toEqual(["running", [["w1", "m2"]]]);
  // A handle looks at what is under its name now; only an action asks whether it is still the worker it began with.
  const w = ws.one("w1");
  store.write(dir, newRecord({ name: "w1", kind: "claude", model: "m3", cwd: "/work" }, { backend: "headless" }));
  expect([(await w.look()).view.model, w.still()]).toEqual(["m3", "replaced"]);
  const listed = await workersCommand(["--name", "w1"], opts({ ...ws, find: () => w }));
  expect(listed.workers.map((x) => x.model)).toEqual(["m3"]);
});

test("a wait keeps looking through the adapter it began with: a record unreadable at first and a terminal worker's later reads as main read it", async () => {
  const root = scratch("worker-recovered"), store = recordStore(root), dir = store.runDir("w1");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "worker.json"), "{");
  const record = newRecord({ id: "c".repeat(32), name: "w1", kind: "claude", model: "m", cwd: "/work" }, { backend: "terminal", terminal_name: "w1", config: {} });
  let t = 0;
  // The real adapters, and no hc: a terminal adapter asked here would fail.
  const r = await waitCommand(["--name", "w1", "--timeout", "1000ms"], opts(workers({ root, hc: async () => { throw new Error("hc asked"); } }), { now: () => t,
    pause: async () => { store.write(dir, amend(record, { terminal: "t9" })); t += 2000; } }));
  // What main answers for the same files (checked against main with this home's layout).
  expect(r).toEqual({ ok: true, headline: "routr: still running: w1", unavailable: [], warnings: [], state: "running", elsewhere: [], where: expect.any(Object), // where the lead is, as every wait says
    next: [{ kind: "run", why: "Wait for the workers still running.", argv: ["routr", "wait", "--name", "w1"], command: "routr wait --name w1" }],
    workers: [{ name: "w1", kind: "claude", model: "m", effort: null, cwd: "/work", state: "starting", gen: 0, turn: 0, seconds_since_event: null, last_tool: null, tasks: 0, queued: 0, session: null, report: null, turns: [] }] });
});

test("an action reads its worker again where it starts: one whose record could not be read when its handle was made is acted on once it can", async () => {
  const root = scratch("worker-action-fresh"), { dir, record, store } = worker(root);
  const sent = { state: "delivered", ok: true, message: { code: "accepted" }, said: "w1: taken", next: [] };
  const f = fake({ sent, pending: false, stopped: { state: "stopped", ok: true, said: "stopped w1", warnings: [], next: [] } });
  const ws = workers({ root, adapters: { headless: f.adapter } });
  writeFileSync(join(dir, "worker.json"), "{");
  const w = ws.one("w1");
  expect([w.record, w.unreadable, w.pending(0)]).toEqual([null, "not_json", true]);
  store.write(dir, record);
  expect(w.pending(0)).toBe(false);
  expect((await w.send(() => "fix it", { settings: () => cfg() })).state).toBe("delivered");
  expect((await w.stop()).state).toBe("stopped");
  // And the other way: readable when the handle was made, unreadable when it acts, is refused as unreadable.
  const v = ws.one("w1");
  writeFileSync(join(dir, "worker.json"), "{");
  await expect(v.send(() => "fix it", { settings: () => cfg() })).rejects.toThrow("w1's worker.json could not be read just now (not_json)");
  expect((await v.stop()).state).toBe("unknown");
  expect(f.calls.filter((c) => ["send", "stop", "pending"].includes(c[0])).map((c) => c[0])).toEqual(["pending", "send", "stop"]);
});

// ---- the headless adapter's classification, against a stubbed channel ------------------------------------------------
const classify = (cases) => {
  const p = Bun.spawnSync([process.execPath, join(import.meta.dir, "../fixtures/headless-classify.mjs"), JSON.stringify(cases)], { stdout: "pipe", stderr: "pipe" });
  if (p.exitCode !== 0) throw new Error(p.stderr.toString());
  return JSON.parse(p.stdout.toString());
};
const ALIVE = { state: "alive", gen: 1, ready: { endpoint: "x" } };

test("the headless adapter says what a send's reply was in routr's words, and any code it does not know as one fixed code", () => {
  const replies = [
    [{ reply: { code: "handed_to_harness" } }, "delivered", true, { code: "handed_to_harness" }, "w1: written to the running worker's input (not yet proven read)"],
    [{ reply: { code: "accepted" } }, "delivered", true, { code: "accepted" }, "w1: taken by the running worker (into its running turn, or as its next)"],
    [{ reply: { code: "queued", why: "next_turn" } }, "queued", true, { code: "queued", why: "next_turn" }, "w1: queued: it runs as the worker's next turn, once the running one ends"],
    [{ reply: { code: "queued" } }, "queued", true, { code: "queued" }, "w1: queued: it runs as the worker's next turn, in a new Claude Code process on the same session"],
    [{ reply: { code: "prompted", session: MARK } }, "resumed", true, { code: "prompted" }, "w1: the worker resumed its session with it as the next turn"],
    [{ reply: { code: "refused", why: "queue_full" } }, "refused", false, { code: "refused", why: "queue_full" }, "w1 did not take the message (queue_full)"],
    [{ reply: { code: "failed" } }, "refused", false, { code: "failed" }, "w1 did not take the message (failed)"],
    [{ reply: { code: "unknown", why: "no_reply" } }, "unknown", false, { code: "unknown", why: "no_reply" }, "whether w1 took the message is not known (no_reply)"],
    [{ requestError: "ETIMEDOUT" }, "unknown", false, { code: "unknown", why: "ETIMEDOUT" }, "whether w1 took the message is not known (ETIMEDOUT)"],
    [{ requestError: null }, "unknown", false, { code: "unknown", why: "no_answer" }, "whether w1 took the message is not known (no_answer)"],
    // From outside routr's lists: a code or reason it does not know is said as one fixed code, never as it came.
    [{ reply: { code: MARK, why: MARK } }, "refused", false, { code: "unrecognised", why: "unrecognised" }, "w1 did not take the message (unrecognised)"],
    [{ reply: { code: "refused", why: MARK } }, "refused", false, { code: "refused", why: "unrecognised" }, "w1 did not take the message (unrecognised)"],
    [{ connectError: MARK.toLowerCase() }, "unknown", false, { code: "unknown", why: "unrecognised" }, "whether w1 took the message is not known (unrecognised)"],
  ];
  const got = classify(replies.map(([c]) => ({ op: "send", probe: ALIVE, ...c })));
  expect(got.map((r) => [r.state, r.ok, r.message, r.said])).toEqual(replies.map(([, ...want]) => want));
  expect(JSON.stringify(got)).not.toContain(MARK);
  expect(JSON.stringify(got)).not.toContain(MARK.toLowerCase());
});

test("the headless adapter says what a stop found from the probe and the holder's reply", () => {
  const cases = [
    [{ probe: ALIVE, reply: { code: "stopped" } }, "stopped", true, "stopped w1", [], 0],
    [{ probe: ALIVE, reply: { code: "stopped", dropped: 2 } }, "stopped", true, "stopped w1", ["messages_dropped"], 0],
    [{ probe: ALIVE, reply: { code: "still_exiting" } }, "still_exiting", false, "w1 was told to stop and has not finished exiting", [], 1],
    [{ probe: ALIVE, reply: { code: MARK } }, "unknown", false, "w1 was told to stop and has not finished exiting", [], 1],
    [{ probe: ALIVE, requestError: "ECLOSED" }, "unknown", false, "w1 was told to stop and has not finished exiting", [], 1],
    ...["released", "none", "abandoned"].map((state) => [{ probe: { state, gen: 1 } }, "absent", true, "w1 is not running", [], 0]),
    [{ probe: { state: "dead", gen: 1 } }, "lost", false, "w1's process is gone", ["process_unseen"], 1],
    [{ probe: { state: "unreachable", gen: 1 } }, "unreachable", false, "w1's process does not answer", ["process_unseen"], 1],
    [{ probe: { state: "unreachable", gen: 1, unreadable: { file: "gen-1.ready", code: "EACCES" } } }, "unreachable", false, "No stop was attempted. w1's gen-1.ready could not be read just now (EACCES), so what it is doing is not known: try again in a moment", ["process_unseen"], 2],
    [{ probe: { state: "none", gen: 0 }, unreadable: "not_json" }, "unknown", false, "No stop was attempted. w1's worker.json could not be read just now (not_json), so what it is doing is not known: try again in a moment", [], 1],
  ];
  const got = classify(cases.map(([c]) => ({ op: "stop", ...c })));
  const kind = (w) => (/dropped by the stop/.test(w) ? "messages_dropped" : /never by a saved process id/.test(w) ? "process_unseen" : w);
  expect(got.map((r) => [r.state, r.ok, r.said, r.warnings.map(kind), r.next.length])).toEqual(cases.map(([, ...want]) => want));
  expect(JSON.stringify(got)).not.toContain(MARK);
});

test("the place a command is run from is the pane or terminal its environment names, in that herdr session or core, and nothing anywhere else", () => {
  const pane = leadPlace({ HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_SOCKET_PATH: "/tmp/a.sock" }), tab = leadPlace({ HC_TERMINAL_ID: "t6", HC_TERMINAL_SOCKET: "/core/default.sock" });
  expect([pane, tab]).toEqual([{ in: "pane", id: "w1:p1", session: expect.stringMatching(/^[0-9a-f]{12}$/) }, { in: "terminal", id: "t6", session: expect.stringMatching(/^[0-9a-f]{12}$/) }]);
  // Never the socket's path.
  expect(JSON.stringify([pane, tab])).not.toContain("sock");
  // herdr's own session wins where both are set, as for where a worker runs.
  expect(leadPlace({ HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_SOCKET_PATH: "/tmp/a.sock", HC_TERMINAL_ID: "t6" })).toEqual(pane);
  // No socket named: the id alone. No id, or one that is not plain text: no place.
  expect(leadPlace({ HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1" })).toEqual({ in: "pane", id: "w1:p1" });
  for (const env of [{}, { HERDR_ENV: "1" }, { HERDR_ENV: "1", HERDR_PANE_ID: "" }, { HERDR_ENV: "1", HERDR_PANE_ID: "w1\np1" }, { HERDR_PANE_ID: "w1:p1" }, { HC_TERMINAL_ID: "" }, { HC_TERMINAL_SOCKET: "/core/default.sock" }]) expect(leadPlace(env)).toBeNull();
  // The same place: the same kind, id and session. A pane id repeats from one herdr session to the next.
  expect(samePlace(pane, { ...pane })).toBe(true);
  for (const other of [leadPlace({ HERDR_ENV: "1", HERDR_PANE_ID: "w1:p2", HERDR_SOCKET_PATH: "/tmp/a.sock" }), leadPlace({ HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_SOCKET_PATH: "/tmp/b.sock" }),
    leadPlace({ HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1" }), { ...pane, in: "terminal" }, tab, null, undefined]) expect([samePlace(pane, other), samePlace(other, pane)]).toEqual([false, false]);
  expect(samePlace(null, null)).toBe(false);
});

test("a wait with no names, run from a herdr pane or a core terminal, covers the workers launched from that place and asks nothing of another lead's", async () => {
  const root = scratch("worker-own"), store = recordStore(root);
  const A = { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_SOCKET_PATH: "/tmp/a.sock" }, B = { ...A, HERDR_SOCKET_PATH: "/tmp/b.sock" }, C = { HC_TERMINAL_ID: "t6", HC_TERMINAL_SOCKET: "/core.sock" };
  const PANE = { backend: "pane", pane: "w1:p9", pane_terminal: "term_9", pane_opened: true }, TERMINAL = { backend: "terminal", terminal_name: "c", config: {} };
  const add = (name, env, where = PANE) => {
    const dir = store.runDir(name); mkdirSync(dir, { recursive: true });
    store.write(dir, newRecord({ name, kind: "claude", model: "m", cwd: "/work", ...(env ? { lead: leadPlace(env) } : {}) }, where)); return dir;
  };
  // One worker of each lead, and one launched outside both, which is headless and says no place.
  const dirs = { a: add("a", A), b: add("b", B), c: add("c", C, TERMINAL), d: add("d", null, { backend: "headless" }) };
  // Each has finished a turn, and is watched until a wait has reported it. `asked`: every worker anything was asked of.
  const done = { state: "idle", turns: [{ turn: 1, outcome: "finished", report: "/r/turn-1.md", delivered: 0 }] }, f = fake({ looks: [done] }), asked = [];
  const adapter = { ...f.adapter, pending: (me, reported) => { asked.push(me.record.name); return reported < 1; }, look: async (me, ...rest) => { asked.push(me.record.name); return f.adapter.look(me, ...rest); } };
  const ws = () => workers({ root, adapters: { headless: adapter, pane: adapter, terminal: adapter } });
  const seen = () => Object.keys(dirs).filter((n) => existsSync(join(dirs[n], "seen.json")));
  // Everything in a worker's run folder, with what each file holds.
  const folder = (n) => Object.fromEntries(readdirSync(dirs[n], { recursive: true }).map(String).sort().filter((x) => statSync(join(dirs[n], x)).isFile()).map((x) => [x, readFileSync(join(dirs[n], x), "utf8")]));
  const others = () => Object.fromEntries(["b", "c", "d"].map((n) => [n, folder(n)])), before = others();
  const wait = (env, args = []) => waitCommand([...args, "--timeout", "0"], opts(ws(), { env }));
  const ELSEWHERE = (n, names, place = "pane") => `routr: no worker launched from this ${place} to wait on; ${n} ${n > 1 ? "were" : "was"} launched elsewhere (${names}). Wait by name only on one you launched: its news is reported once, to whoever asks first`;

  const first = await wait(A);
  expect([first.state, first.headline, first.workers.map((w) => w.name), first.elsewhere, seen()]).toEqual(["finished", "routr: a finished a turn", ["a"], ["b", "c", "d"], ["a"]]);
  // Its own reported, lead A has nothing to wait on. It is told which workers were launched elsewhere, with no word on
  // what they are doing and no invitation to wait on them: nothing was asked of them, and nothing of theirs changed.
  const none = await wait(A);
  expect([none.ok, none.state, none.workers, none.elsewhere, none.headline, none.next]).toEqual([true, "none", [], ["b", "c", "d"], ELSEWHERE(3, "b, c, d"), []]);
  expect([[...new Set(asked)], others(), seen()]).toEqual([["a"], before, ["a"]]);
  // The pane of the same id in another herdr session is another place: lead B still hears of its own worker.
  const second = await wait(B);
  expect([second.headline, second.workers.map((w) => w.name), second.elsewhere, seen()]).toEqual(["routr: b finished a turn", ["b"], ["a", "c", "d"], ["a", "b"]]);
  // A name is waited on from anywhere: the place plays no part, nothing is said of the others, and the news is used up.
  const namedWait = await wait(A, ["--name", "c"]);
  expect([namedWait.headline, namedWait.workers.map((w) => w.name), namedWait.elsewhere, seen()]).toEqual(["routr: c finished a turn", ["c"], [], ["a", "b", "c"]]);
  // From a core terminal: its own worker has been reported, by that named wait, and the words are for a terminal.
  expect((await wait(C)).headline).toBe(ELSEWHERE(3, "a, b, d", "terminal"));
  // Outside both, nothing names a place: every worker is watched, as before.
  const outside = await wait({});
  expect([outside.headline, outside.workers.map((w) => w.name), outside.elsewhere, seen()]).toEqual(["routr: d finished a turn", ["d"], [], ["a", "b", "c", "d"]]);
  for (const n of ["b", "c"]) rmSync(dirs[n], { recursive: true });
  expect((await wait(A)).headline).toBe(ELSEWHERE(1, "d"));

  // A pane or terminal worker whose record names no place was launched by a routr from before places were saved:
  // every wait covered it then, and every place's wait still does, beside that place's own.
  rmSync(dirs.a, { recursive: true }); add("mine", A); add("old-pane", null); add("old-tab", null, TERMINAL);
  const fromTab = await wait(C);
  expect([fromTab.workers.map((w) => w.name).sort(), fromTab.elsewhere]).toEqual([["old-pane", "old-tab"], ["d", "mine"]]);
  add("old-2", null);
  const fromPane = await wait(A);
  expect([fromPane.workers.map((w) => w.name).sort(), fromPane.elsewhere]).toEqual([["mine", "old-2"], ["d"]]);
  // Another lead launches over a watched name while the wait runs (a launch into that worker's pane): the worker is
  // that lead's from then on. Seen before a look, nothing is asked of it; seen after one, it is not reported or marked.
  for (const when of ["before", "after"]) {
    const name = `swap-${when}`, dir = add(name, A); let looks = 0;
    const taken = () => store.write(dir, newRecord({ name, kind: "claude", model: "m", cwd: "/work", lead: leadPlace(B) }, PANE));
    const swapping = { ...adapter, look: async (me, ...rest) => { if (me.record.name === name) { looks++; if (when === "after") taken(); } return adapter.look(me, ...rest); },
      pending: (me, reported) => { const p = adapter.pending(me, reported); if (me.record.name === name && when === "before") taken(); return p; } };
    const r = await waitCommand(["--timeout", "0"], opts(workers({ root, adapters: { headless: swapping, pane: swapping, terminal: swapping } }), { env: A }));
    expect([when, r.workers.map((w) => w.name).includes(name), r.elsewhere.includes(name), existsSync(join(dir, "seen.json")), looks]).toEqual([when, false, true, false, when === "before" ? 0 : 1]);
    // To its new lead it is a worker like any other, its turn still to report.
    const theirs = await wait(B);
    expect([theirs.workers.map((w) => w.name).includes(name), existsSync(join(dir, "seen.json"))]).toEqual([true, true]);
    rmSync(dir, { recursive: true });
  }
  // Not so for the same lead launching again under its own worker's name, nor for a wait by name: each goes on
  // following the name, as a wait did before, and reports the worker that is there now.
  for (const [what, to, args] of [["relaunched by its own lead", A, []], ["waited on by name", B, ["--name", "kept"]]]) {
    const root3 = scratch("worker-own-kept"), s3 = recordStore(root3), dir = s3.runDir("kept"); mkdirSync(dir, { recursive: true });
    const write = (model, env) => s3.write(dir, newRecord({ name: "kept", kind: "claude", model, cwd: "/work", lead: leadPlace(env) }, PANE));
    write("m", A);
    // Its first look finds it running, and the launch lands during it; the second look is of the worker there then.
    const f3 = fake({ looks: [{}, done] }); let looks = 0;
    const again = { ...f3.adapter, pending: (me, reported) => reported < 1, look: async (me, ...rest) => { const model = me.record.model; if (++looks === 1) write("m2", to); return { ...(await f3.adapter.look(me, ...rest)), model }; } };
    const seenModels = [], spying = { ...again, look: async (...a) => { const l = await again.look(...a); seenModels.push(l.model); return l; } };
    const r = await waitCommand([...args, "--timeout", "5s"], opts(workers({ root: root3, adapters: { pane: spying } }), { env: A }));
    expect([what, r.state, r.workers.map((w) => [w.name, w.turns.length]), r.elsewhere, seenModels, existsSync(join(dir, "seen.json"))]).toEqual([what, "finished", [["kept", 1]], [], ["m", "m2"], true]);
    rmSync(root3, { recursive: true });
  }
  // Launched over twice within one round: another lead's when its look read it, this lead's again by the time the
  // looks are back. It was not looked at that round, so the wait looks again and does not answer that nothing runs.
  for (const timeout of ["5s", "0"]) {
    const root5 = scratch(`worker-own-twice-${timeout}`), s5 = recordStore(root5), dirOf = (n) => s5.runDir(n);
    const write = (n, env) => { mkdirSync(dirOf(n), { recursive: true }); s5.write(dirOf(n), newRecord({ name: n, kind: "claude", model: "m", cwd: "/work", lead: leadPlace(env) }, PANE)); };
    write("flip", A); write("quiet", A);
    const f5 = fake({ looks: [done] }), looked = [];
    const twice = { ...f5.adapter,
      // Chosen as this lead's, then another lead's before the first look; this lead's again while `quiet` is looked at.
      pending: (me) => { if (me.record.name === "flip" && !looked.length) write("flip", B); return true; },
      look: async (me) => { looked.push(me.record.name); if (me.record.name === "quiet") { if (looked.length === 1) write("flip", A); return { view: viewOf(me, { state: "idle", turns: [] }), next: [] }; } return f5.adapter.look(me); } };
    let pauses = 0;
    const r = await waitCommand(["--timeout", timeout], opts(workers({ root: root5, adapters: { pane: twice } }), { env: A, pause: async () => { pauses++; } }));
    expect([timeout, r.state, r.headline, r.elsewhere, looked, pauses]).toEqual([timeout, "finished", "routr: flip finished a turn", [], ["quiet", "flip", "quiet"], 0]);
  }
  // A worker whose record could not be read when the wait began, and that turns out to be another lead's.
  {
    const root4 = scratch("worker-own-torn"), s4 = recordStore(root4), dir = s4.runDir("torn2"); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "worker.json"), "{");
    // Unreadable at its first look; the record is whole, and another lead's, by the time the wait looks again.
    const f4 = fake({ looks: [done] });
    const mend = async () => { s4.write(dir, newRecord({ name: "torn2", kind: "claude", model: "m", cwd: "/work", lead: leadPlace(B) }, PANE)); };
    const r = await waitCommand(["--timeout", "5s"], opts(workers({ root: root4, adapters: { headless: f4.adapter, pane: f4.adapter } }), { env: A, pause: mend }));
    expect([r.state, r.workers, r.elsewhere, existsSync(join(dir, "seen.json")), f4.calls.filter(([c]) => c === "look").length]).toEqual(["none", [], ["torn2"], false, 0]);
  }
  // The only worker it watched, taken over: the wait has none of its own left, and says so.
  {
    const lone = scratch("worker-own-lone"), s2 = recordStore(lone), dir = s2.runDir("solo"); mkdirSync(dir, { recursive: true });
    const write = (env) => s2.write(dir, newRecord({ name: "solo", kind: "claude", model: "m", cwd: "/work", lead: leadPlace(env) }, PANE));
    write(A);
    const swapping = { ...adapter, look: async (me, ...rest) => { write(B); return adapter.look(me, ...rest); } };
    const r = await waitCommand(["--timeout", "0"], opts(workers({ root: lone, adapters: { pane: swapping } }), { env: A }));
    expect([r.ok, r.state, r.workers, r.elsewhere, r.headline, existsSync(join(dir, "seen.json"))]).toEqual([true, "none", [], ["solo"], ELSEWHERE(1, "solo"), false]);
  }
  // A place of another shape (a record changed by hand) is another place, and breaks nothing.
  const odd = store.runDir("odd"); mkdirSync(odd, { recursive: true });
  writeFileSync(join(odd, "worker.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(store.runDir("mine"), "worker.json"), "utf8")), name: "odd", lead: "w1:p1" }));
  expect((await wait(A)).elsewhere).toEqual(["d", "odd"]);
  rmSync(odd, { recursive: true });
  // One whose record cannot be read is watched from any place: whose it is cannot be told.
  const torn = store.runDir("torn"); mkdirSync(torn, { recursive: true }); writeFileSync(join(torn, "worker.json"), "{");
  const unread = await wait(A);
  expect([unread.workers.map((w) => [w.name, w.state]).filter(([n]) => n === "torn"), unread.elsewhere]).toEqual([[["torn", "unreadable"]], ["d"]]);
});


// ---- fixes, and the lead's checkpoint on them -------------------------------------------------------------------------
const took = { state: "delivered", ok: true, message: { code: "accepted" }, said: "w1: taken", next: [] };
const LAUNCHED = "0f0e0d0c-0b0a-4a09-8807-060504030201";
const fixes = (root, f) => {
  const ws = () => workers({ root, adapters: { headless: f.adapter } });
  return (...args) => sendCommand(["--name", "w1", ...args], opts(ws()));
};

test("send needs to be told what the message is, and takes a call only whole and only with a fix", async () => {
  const root = scratch("send-kind"); worker(root);
  const f = fake({ sent: took }), send = fixes(root, f);
  for (const [args, error] of [
    [["--task", "x"], "--kind says what the message is, and send needs it"],
    [["--kind", "rework", "--task", "x"], "--kind says what the message is, and send needs it"],
    [["--kind", "other", "--call", "defect", "--why", "y", "--task", "x"], "--call and --why go with --kind fix"],
    [["--kind", "fix", "--call", "defect", "--task", "x"], "--call and --why go together"],
    [["--kind", "fix", "--why", "y", "--task", "x"], "--call and --why go together"],
    [["--kind", "fix", "--call", "because", "--why", "y", "--task", "x"], "--call takes design|edge-case|defect"],
    [["--kind", "fix", "--call", "defect", "--why", "y".repeat(501), "--task", "x"], "--why takes a short reason"],
  ]) {
    const r = await send(...args);
    expect([r.ok, r.state, r.fixes]).toEqual([false, "failed", null]);
    expect(r.error).toContain(error);
  }
  expect(f.calls).toEqual([]);
});

test("the third fix is sent only with the lead's call and reason, the fourth asks the lead to look itself, and nothing is refused once it has answered", async () => {
  const root = scratch("send-checkpoint"), { dir } = worker(root), ledger = join(root, "ledger.jsonl");
  openRun(null, { launch_id: LAUNCHED, subscription: "claude", backend: "headless", name: "w1" }, { ledger, dir });
  const f = fake({ sent: took }), send = fixes(root, f), count = () => f.calls.filter((c) => c[0] === "send").length;
  expect((await send("--kind", "fix", "--task", "one")).fixes).toEqual({ count: 1, calls: [], all: true });
  // Anything but a fix goes however many fixes there were, and adds none.
  for (const t of ["a", "b", "c"]) expect((await send("--kind", "other", "--task", t)).fixes).toEqual({ count: 1, calls: [], all: true });
  expect((await send("--kind", "fix", "--task", "two")).fixes.count).toBe(2);
  const before = count();
  // Asked before the message is read: a file that is not there is not what is wrong yet.
  const third = await send("--kind", "fix", "--task-file", join(root, "missing.md"));
  expect([third.ok, third.state, third.message, third.fixes, third.error]).toEqual([false, "refused", { code: "refused", why: "call_needed" }, { count: 2, calls: [], all: true }, undefined]);
  expect(third.headline).toBe("routr: 2 fixes have gone to w1's work already; nothing was sent: say what this one is first");
  expect(third.next[0].template).toBe("routr send --name w1 --kind fix --call <design|edge-case|defect> --why <reason> --task-file <file>");
  for (const word of ["design", "edge-case", "defect"]) expect(third.next[0].why).toContain(word);
  expect(third.next[0].why).not.toContain("read the code yourself");
  expect(third.next[1]).toEqual(takeOverNext(LAUNCHED, ledger)); // the run's ledger is its own, so the step names it
  // The default ledger is not named, also when the launch was given its path.
  for (const own of [null, LEDGER_PATH()]) expect(takeOverNext(LAUNCHED, own).template).toBe(`routr launch <its flags> --takes-over ${LAUNCHED}`);
  expect((await send("--kind", "other", "--task", "still fine")).ok).toBe(true);
  expect(count()).toBe(before + 1);
  expect((await send("--kind", "fix", "--call", "defect", "--why", "  a new\n leak ", "--task", "three")).fixes).toEqual({ count: 3, calls: ["defect"], all: true });
  const fourth = await send("--kind", "fix", "--task", "four");
  expect([fourth.state, fourth.fixes.count]).toEqual(["refused", 3]);
  expect(fourth.next[0].why).toContain("read the code yourself and check the design");
  // No limit: each later one goes with an answer, whatever the answer is.
  for (let n = 4; n < 9; n++) expect((await send("--kind", "fix", "--call", "edge-case", "--why", "still", "--task", "more")).fixes.count).toBe(n);
  // Kept with the run: the call and the reason, never the message.
  closeRun(dir, { end: "cleaned_up" });
  const run = runOfLaunch(read(ledger), LAUNCHED);
  expect(run.observed.fixes.slice(0, 3)).toEqual([{ at: expect.any(String) }, { at: expect.any(String) }, { at: expect.any(String), call: "defect", why: "a new leak" }]);
  expect([run.observed.sends.length, run.observed.fixes.length, fixesOf(run).count]).toEqual([12, 8, 8]);
  expect(JSON.stringify(run)).not.toContain("three");
});

test("a fix the worker did not take is not counted, and one a stop dropped is taken back", async () => {
  const root = scratch("send-uncounted"), { dir } = worker(root), f = fake({ sent: { ...took, ok: false, state: "unknown" } });
  expect((await fixes(root, f)("--kind", "fix", "--task", "x")).fixes).toEqual({ count: 0, calls: [], all: true });
  const g = fake({ sent: { ...took, state: "queued" } }), send = fixes(root, g);
  await send("--kind", "fix", "--task", "x");
  expect((await send("--kind", "fix", "--task", "y")).fixes.count).toBe(2);
  note(dir, "dropped", { at: Date.now() + 5, n: 1, of: 1 });
  expect(fixesSent(dir).fixes).toEqual({ count: 1, calls: [], all: true });
});

test("a fix goes with a warning when routr cannot tell how many there were, counting those it knows", async () => {
  const root = scratch("send-unsaid"), { dir } = worker(root), f = fake({ sent: took }), send = fixes(root, f);
  note(dir, "sent", {}); // as an earlier routr noted it
  const r = await send("--kind", "fix", "--task", "x");
  expect([r.ok, r.fixes, r.warnings.map(warningCode)]).toEqual([true, { count: 1, calls: [], all: false }, ["fixes_unknown"]]);
  expect((await send("--kind", "other", "--task", "x")).warnings).toEqual([]);
  await send("--kind", "fix", "--task", "x");
  expect((await send("--kind", "fix", "--task", "x")).message.why).toBe("call_needed");
});

test("the count goes with the work: a worker that takes it over starts from it, and an unknown launch is refused", async () => {
  const root = scratch("send-takeover"), { dir } = worker(root), ledger = join(root, "ledger.jsonl");
  const open = (launch_id, where, takes_over) => openRun(null, { launch_id, subscription: "claude", backend: "headless", name: "w1", takes_over }, { ledger, dir: where });
  open(LAUNCHED, dir);
  note(dir, "sent", { as: "fix" }); note(dir, "sent", { as: "other" }); note(dir, "sent", { as: "fix" });
  closeRun(dir, { end: "stopped" }); rmSync(dir, { recursive: true, force: true });
  const over = takenOver(LAUNCHED, { ledger });
  expect(over).toEqual({ launch_id: LAUNCHED, fixes: { count: 2, calls: [], all: true } });
  const next = worker(root), second = "1f0e0d0c-0b0a-4a09-8807-060504030201";
  open(second, next.dir, over);
  const f = fake({ sent: took }), send = fixes(root, f);
  expect((await send("--kind", "fix", "--task", "x")).message.why).toBe("call_needed");
  expect((await send("--kind", "fix", "--call", "design", "--why", "y", "--task", "x")).fixes).toEqual({ count: 3, calls: ["design"], all: true });
  closeRun(next.dir, { end: "cleaned_up" });
  const run = runOfLaunch(read(ledger), second);
  expect([run.observed.takes_over, fixesOf(run)]).toEqual([over, { count: 3, calls: ["design"], all: true }]);
  // A third worker carries both, with the calls; a row that cannot say is taken over as that, with the fixes it does know.
  expect(takenOver(second, { ledger }).fixes).toEqual({ count: 3, calls: ["design"], all: true });
  const old = { ...read(ledger)[0], run_id: "5f0e0d0c-0b0a-4a09-8807-060504030201", launch_id: "4f0e0d0c-0b0a-4a09-8807-060504030201" };
  appendRow(old, ledger); appendRow(closeEntry(old, { end: "cleaned_up", ended_at: Date.now(), sends: [Date.now()] }), ledger);
  expect(takenOver(old.launch_id, { ledger }).fixes).toEqual({ count: 0, calls: [], all: false });
  const part = { ...old, run_id: "6f0e0d0c-0b0a-4a09-8807-060504030201", launch_id: "7f0e0d0c-0b0a-4a09-8807-060504030201" }, third = worker(root, "w1");
  rmSync(join(third.dir, "observed.jsonl")); // the same name and folder, launched again
  appendRow(part, ledger); appendRow(closeEntry(part, { end: "cleaned_up", ended_at: Date.now(), sends: [1, 2, 3], fixes: [{ at: Date.now() }, { at: Date.now() }], unsaid: true, turns: Array.from({ length: 300 }, () => ({ at: Date.now(), by: "seen" })) }), ledger);
  open("3f0e0d0c-0b0a-4a09-8807-060504030201", third.dir, takenOver(part.launch_id, { ledger }));
  const asked = await send("--kind", "fix", "--task", "x");
  expect([asked.message.why, asked.fixes]).toEqual(["call_needed", { count: 2, calls: [], all: false }]);
  expect(() => takenOver("2f0e0d0c-0b0a-4a09-8807-060504030201", { ledger })).toThrow("so its count of fixes cannot be taken over");
  expect(() => takenOver("w1", { ledger })).toThrow("--takes-over takes the launch_id field");
});

test("the count is read again once a fix is delivered, and a fix that could not be noted is said", async () => {
  const root = scratch("send-recount"), { dir } = worker(root), f = fake({ sent: took }), send = fixes(root, f);
  const real = f.adapter.send;
  f.adapter.send = async (...a) => { note(dir, "sent", { as: "fix" }); return real(...a); }; // another command's, meanwhile
  expect((await send("--kind", "fix", "--task", "x")).fixes.count).toBe(2);
  f.adapter.send = async (...a) => { rmSync(join(dir, "observed.jsonl")); mkdirSync(join(dir, "observed.jsonl")); return real(...a); };
  const r = await send("--kind", "fix", "--call", "defect", "--why", "y", "--task", "x");
  expect([r.ok, r.fixes, r.warnings.map(warningCode)]).toEqual([true, { count: 3, calls: ["defect"], all: false }, ["fixes_unknown"]]);
});

test("a refused argument is named by its option alone: a value given with it or in its place is never printed back", async () => {
  const root = scratch("send-argument"); worker(root);
  const send = fixes(root, fake({ sent: took })), SECRET = "PRIVATE-REASON";
  for (const args of [["--kind", "fix", "--call", "defect", `--why=${SECRET} two`], ["--kind", "other", `--task=${SECRET}`], [SECRET]]) {
    const r = await send(...args);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(SECRET);
  }
  expect((await send("--why=x")).error).toBe("Unknown send option: --why");
  for (const argv of [["launch", `--task=${SECRET}`], ["cleanup", `--worker=${SECRET}`], ["setup", `--key=${SECRET}`]]) {
    const p = Bun.spawnSync([process.execPath, SCRIPT, ...argv], { env: cliEnv(root) });
    expect(p.stdout.toString() + p.stderr.toString()).not.toContain(SECRET);
  }
});

test("legacy identities stay readable and are compared without coercion", async () => {
  for (const backend of ["headless", "legacy"]) for (const id of [42, null]) {
    const root = scratch("worker-legacy"), { dir, record } = worker(root), f = fake();
    const file = join(dir, "worker.json");
    writeFileSync(file, JSON.stringify({ ...record, backend, id }));
    const ws = workers({ root, adapters: { headless: f.adapter } }), w = ws.one("w1");
    expect(w.record?.id).toBe(id);
    expect(w.still()).toBe("same");
    expect((await workersCommand([], opts(ws))).workers[0].state).toBe("working");
    writeFileSync(file, JSON.stringify({ ...record, backend, id: String(id) }));
    expect(w.still()).toBe("replaced");
  }
});

test("invalid worker fields keep the run unreadable and untouched", async () => {
  const tree = { source: "/source", path: "/path", branch: "branch" };
  for (const patch of [
    { backend: undefined, pane: "w1:p2", pane_terminal: "term_a" }, { backend: "headless", terminal_name: "w1" },
    { backend: "terminal", terminal_name: "w1", pane: "w1:p2" }, { backend: "pane", pane: "w1:p2", pane_terminal: "term_a", terminal: "t1" },
    { backend: "terminal", terminal_name: "w1", config: { CLAUDE_CONFIG_DIR: [] } },
    { backend: "terminal", terminal_name: "bad id" }, { backend: "terminal", terminal_name: "ok", terminal: "bad id" },
    { backend: "terminal" }, { backend: "terminal", terminal_name: " " }, { backend: "terminal", terminal_name: "w1", terminal: " " },
    ...[undefined, "", "  ", []].map((id) => ({ backend: "terminal", id, terminal_name: "w1" })),
    { backend: "pane", pane: "w1:p2", pane_terminal: "bad id" },
    { subscription: "claude-extra", config_dir: "relative" }, { subscription: "claude-extra", config_dir: process.cwd(), default_folder: "true" },
    { cwd: "src" }, { cwd: "/bad\0path" }, { herdr_socket: "/bad\0socket" },
    { worktree: { ...tree, path: "src" } }, { worktree: { ...tree, source: "repo" } },
    { subscription: "codex-b", config_dir: process.cwd() }, { subscription: "claude- x", config_dir: process.cwd() },
    { kind: "kiro", subscription: "kiro-b", config_dir: process.cwd() },
    { kind: "codex", subscription: "codex-b", config_dir: process.cwd(), default_folder: true },
    { config_dir: "/folder" }, { default_folder: false }, { subscription: "claude-extra" },
    { subscription: "" }, { subscription: "   " }, { cwd: [] }, { model: 42 }, { kind: "" }, { kind: "unknown" }, { kind: "constructor" }, { cwd: "" }, { model: "" }, ...["source", "path", "branch", "folder"].map((key) => ({ worktree: { ...tree, [key]: [] } }))]) {
    const root = scratch("worker-invalid"), { dir, record } = worker(root), f = fake();
    writeFileSync(join(dir, "worker.json"), JSON.stringify({ ...record, ...patch }));
    const ws = workers({ root, adapters: { headless: f.adapter, terminal: f.adapter, pane: f.adapter } });
    expect((await workersCommand([], opts(ws))).workers[0].state).toBe("unreadable");
    expect((await waitCommand(["--timeout", "0"], opts(ws))).headline).toContain("its state could not be read");
    const sent = await sendCommand(["--name", "w1", "--kind", "other", "--task", MARK], opts(ws));
    expect(sent.ok).toBe(false);
    expect(sent.error).toContain("malformed");
    const stopped = await stopCommand(["--name", "w1"], opts(ws));
    expect(stopped).toMatchObject({ ok: false, state: "unknown", headline: expect.stringContaining("No stop was attempted. w1's worker.json is malformed") });
    expect(stopped.next[0].why).toContain("Inspect");
    expect(sent.next[0].why).toContain("Inspect");
    expect((await workersCommand([], opts(ws))).next[0].why).toContain("Inspect");
    const wait = await waitCommand(["--name", "w1"], opts(ws, { pause: async () => { throw new Error("unexpected retry"); } }));
    expect(wait.next.map((step) => step.kind)).toEqual(["do"]);
    await expect(watchCommand(["--name", "w1"], { workers: ws })).rejects.toThrow("malformed");
    const kept = await ws.finish("w1", {}, cleanupOut());
    expect(kept.state).toBe("refused");
    expect(kept.headline).toContain("malformed");
    expect(existsSync(dir)).toBe(true);
    expect(f.calls).toEqual([]);
  }
});

test("malformed turn state gives an inspection step without another wait", async () => {
  const root = scratch("worker-state-invalid"), { dir } = worker(root), ws = workers({ root });
  writeFileSync(join(dir, "state.json"), JSON.stringify({ turns: [null] }));
  const r = await waitCommand(["--name", "w1"], opts(ws, { pause: async () => { throw new Error("unexpected retry"); } }));
  expect(r.workers[0].state).toBe("unreadable");
  expect(r.next.map((step) => step.kind)).toEqual(["do"]);
  expect(r.next[0].why).toContain("Inspect");
  await expect(watchCommand(["--name", "w1"], { workers: ws, write: () => {} })).rejects.toThrow("malformed");
});

test("malformed records retain the lead's place at discovery and during a wait", async () => {
  const env = { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_SOCKET_PATH: "/tmp/a.sock" };
  const other = leadPlace({ ...env, HERDR_SOCKET_PATH: "/tmp/b.sock" });
  const root = scratch("worker-malformed-lead"), { dir, record } = worker(root, "w1", { backend: "pane", pane: "w1:p2", pane_terminal: "term_a", pane_opened: true });
  const write = (lead, model) => writeFileSync(join(dir, "worker.json"), JSON.stringify({ ...record, lead, model }));
  const f = fake(), ws = workers({ root, adapters: { pane: f.adapter, headless: f.adapter } });
  write(other, 42);
  const elsewhere = await waitCommand([], opts(ws, { env }));
  expect([elsewhere.state, elsewhere.elsewhere, elsewhere.workers]).toEqual(["none", ["w1"], []]);
  expect(JSON.stringify(elsewhere)).not.toContain(dir);
  write(leadPlace(env), "m");
  const moved = await waitCommand([], opts(ws, { env, pause: async () => write(other, 42) }));
  expect([moved.state, moved.elsewhere, moved.workers]).toEqual(["none", ["w1"], []]);
  expect(JSON.stringify(moved)).not.toContain(dir);
  const named = await waitCommand(["--name", "w1"], opts(ws, { env }));
  expect(named.workers[0].state).toBe("unreadable");
});
