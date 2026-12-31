// The worker commands through the worker module, against fake adapters: a record the real constructor built under a
// temporary root, and no holder, no hc and no HOME of its own. What a backend's own files and processes say is its
// adapter's (the headless adapter's classification uses a stubbed channel); what the commands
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
import { newRecord, recordStore } from "../../src/workers/worker-record.ts";
import { launchOwner } from "../../src/teams/shell.ts";
import { launchFound } from "../../src/platform/worker-env.ts";
import { leadPlace } from "../../src/launch/backends.ts";
import { takeLock, releaseFileLock, lockIsStale } from "../../src/platform/state-files.ts";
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
    pending: (me, reported) => { calls.push(["pending", me.name, reported]); return true; },
    beforeSend: () => { calls.push(["beforeSend"]); return []; },
    limit: () => null,
    send: async (me, message) => { calls.push(["send", message]); return script.sent; },
    stop: async () => { calls.push(["stop"]); throw new Error("unexpected stop"); },
    end: async (me, opts) => { calls.push(["end", opts.dryRun]); return null; },
    release: (me) => { calls.push(["release", me.record.id]); },
  } };
};
const opts = (ws, more = {}) => ({ workers: ws, env: {}, settings: () => cfg(), pause: async () => {}, ...more });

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

test("two headless leads each hear only their own worker, including a record from before session digests", async () => {
  const root = scratch("worker-sessions"), a = { KIRO_SESSION_ID: "one" }, b = { CLAUDE_CODE_SESSION_ID: crypto.randomUUID() };
  for (const [name, fields] of [["a", { lead_session: launchOwner(a) }], ["b", { carriers: launchFound(b, { name: "b" }).carriers }]]) {
    const { store, record, dir } = worker(root, name);
    store.write(dir, { ...record, ...fields });
  }
  const f = fake({ looks: [{ state: "idle", turns: [{ turn: 1, outcome: "finished" }] }] });
  const ws = workers({ root, adapters: { headless: f.adapter } });
  for (const [env, mine, theirs] of [[a, "a", "b"], [b, "b", "a"]]) {
    const result = await waitCommand(["--timeout", "0"], opts(ws, { env }));
    expect([result.state, result.workers.map(w => w.name), result.elsewhere]).toEqual(["finished", [mine], [theirs]]);
    expect(f.calls.splice(0).map(c => c[1])).toEqual([mine, mine]);
  }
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
  const blank = join(root, "blank.md");
  writeFileSync(blank, "  \n");
  for (const file of [blank, join(root, "missing.md")]) {
    const r = await send("--kind", "other", "--task-file", file);
    expect([r.ok, r.state]).toEqual([false, "failed"]);
  }
  const ws = workers({ root, adapters: { headless: f.adapter } });
  const off = await sendCommand(["--name", "w1", "--kind", "other", "--task", "fine"],
    opts(ws, { settings: () => cfg({ subscriptions: { claude: { enabled: false } } }) }));
  expect([off.ok, off.error.includes("off")]).toEqual([false, true]);
  expect(f.calls.some(([op]) => op === "send")).toBe(false);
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
