// The pane worker: a worker in a herdr pane answers the worker commands as a headless or a terminal one does, routr
// acts only on the terminal launch saw, and every answer a lead reads first says where the lead is. A simulated herdr
// only: no herdr, no hc and no harness runs here.
import * as fs from "node:fs";
import { afterAll, beforeEach, expect, spyOn, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { whereOf } from "../../src/launch/backends.ts";
import { herdrResult } from "../../src/platform/process-boundary.ts";
import { sendCommand, stopCommand, waitCommand, workersCommand } from "../../src/workers/workers.ts";
import { watchCommand } from "../../src/workers/watch.ts";
import { workers as workersOf } from "../../src/workers/worker.ts";
import { amend, newRecord, recordStore } from "../../src/workers/worker-record.ts";
import { folderId } from "../../src/platform/state-files.ts";
import { appendRow, judgeEntry, read, runOfLaunch } from "../../src/ledger/ledger.ts";
import { newLaunchId } from "../../src/launch/launch-identity.ts";
import { OBSERVED_FILE, openRun } from "../../src/ledger/observed.ts";
import { cleanup } from "../contract.mjs";
import { cfg, herdrError, herdrOK, scratch } from "../helpers.mjs";

const HOME_BEFORE = process.env.HOME;
beforeEach(() => { process.env.HOME = process.env.USERPROFILE = scratch("pane-home"); });
afterAll(() => { process.env.HOME = process.env.USERPROFILE = HOME_BEFORE; });

const SOCKET = "/tmp/herdr-a.sock", ENV = { HERDR_ENV: "1", HERDR_SOCKET_PATH: SOCKET, HERDR_PANE_ID: "w1:p1" };
// herdr as routr calls it: panes, each with the terminal in it and the agent herdr sees there (null: a shell), which a
// test changes as it goes. A prompt starts the agent working and moves its state number, as herdr's does.
function herdrSim(panes = [{ pane_id: "w1:p2", terminal_id: "term_a", agent: { agent: "claude", agent_status: "working", state_change_seq: 10 } }]) {
  const sim = { panes, calls: [], down: false, onPrompt: null, onRemove: null };
  const at = (id) => sim.panes.find((p) => p.pane_id === id);
  sim.agent = (id = "w1:p2") => at(id).agent;
  sim.set = (status, id = "w1:p2") => { const a = at(id).agent; if (a.agent_status !== status) { a.agent_status = status; a.state_change_seq += 1; } };
  sim.words = () => sim.calls.map((a) => a.slice(0, 2).join(" "));
  sim.run = async (a) => {
    sim.calls.push(a);
    if (sim.down) return null;
    const key = a.slice(0, 2).join(" "), p = at(a[2]);
    if (key === "agent get") return !p ? herdrError("pane_not_found") : !p.agent ? herdrError("agent_not_found") : herdrOK({ agent: { ...p.agent, pane_id: p.pane_id, terminal_id: p.terminal_id, terminal_title: "the task's own words" } });
    // `session`: what herdr reports of the agent's own session, from its harness's hook (absent: it reports none).
    if (key === "pane get") return p ? herdrOK({ pane: { pane_id: p.pane_id, terminal_id: p.terminal_id, ...(p.session ? { agent_session: { kind: "id", value: p.session } } : {}) } }) : herdrError("pane_not_found");
    if (key === "pane list") return herdrOK({ panes: sim.panes.filter((x) => a[2] !== "--workspace" || x.workspace_id === a[3]).map((x) => ({ pane_id: x.pane_id, terminal_id: x.terminal_id, workspace_id: x.workspace_id ?? "w1", agent_status: x.agent?.agent_status ?? "unknown" })) });
    if (key === "agent prompt") { const r = sim.onPrompt?.(a); if (r) return r; sim.set("working", a[2]); return herdrOK({ state: "working" }); }
    if (key === "pane close") { sim.panes = sim.panes.filter((x) => x.pane_id !== a[2]); return herdrOK({}); }
    if (key === "workspace list") return herdrOK({ workspaces: sim.workspaces ?? [{ workspace_id: "w1" }] });
    if (key === "pane process-info") return herdrOK({ process_info: { shell_pid: 1, foreground_processes: sim.commands?.[a[3]] ?? [{ pid: 1 }] } });
    if (key === "worktree list") return herdrOK(sim.worktrees);
    if (key === "worktree remove") { sim.onRemove(a); sim.panes = sim.panes.filter((x) => x.workspace_id !== a[3]); return herdrOK({}); }
    throw new Error(`unexpected herdr call: ${a.join(" ")}`);
  };
  return sim;
}
// A pane worker as launch records it: a task handed over (a turn owed) unless `owed` says otherwise.
const paneWorker = ({ name = "w1", kind = "claude", owed = true, sent, seq = null, opened = true, pane = "w1:p2", terminal = "term_a", socket = SOCKET, cwd = process.env.HOME, worktree, session } = {}) => {
  const store = recordStore(), dir = store.runDir(name);
  mkdirSync(dir, { recursive: true });
  const record = newRecord({ name, kind, model: "m", cwd, ...(worktree ? { worktree } : {}) }, { backend: "pane", pane, pane_terminal: terminal, pane_opened: opened, ...(socket ? { herdr_socket: socket } : {}), ...(session ? { pane_session: session } : {}) });
  store.write(dir, record);
  writeFileSync(join(dir, "pane.json"), JSON.stringify({ turns: 0, owed, sent: sent ?? owed, seq }));
  return { dir, record };
};
const linkedRow = ({ dir, record }) => {
  const ledger = join(process.env.HOME, "trial.jsonl"), id = newLaunchId();
  const row = openRun(null, { launch_id: id, name: record.name, backend: "pane", model: record.model, subscription: record.kind }, { dir, ledger });
  return { row, ledger, run: () => runOfLaunch(read(ledger), id) };
};
const turnsAt = (dir) => JSON.parse(readFileSync(join(dir, "pane.json"), "utf8"));
const opts = (herdr, env = ENV) => ({ workers: workersOf({ herdr: herdr.run, env }), env, settings: () => cfg() });
const commands = (r) => r.next.map((n) => n.command ?? n.template);
// A wait whose clock moves only when it pauses, with what herdr reads next at each pause.
const waiting = (herdr, steps = [], env = ENV) => { let now = 0; return { ...opts(herdr, env), now: () => now, pause: async () => { now += 500; steps.shift()?.(); } }; };

test("a pane worker's row holds what its session used only when herdr names, at cleanup's last look, the session launch started, and cleanup closes the pane", async () => {
  const GIVEN = "e2c9a304-de4c-4384-983c-bde9067a68e2", OTHER = "5a39c503-ca3b-4ea9-9850-eb11c703d5a3";
  const answer = JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 0, modelUsage: { m: { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4 } } });
  // One worker, finished: what herdr was asked, in order, with the harness's read among it; the row's entry; the step.
  // `look`: what herdr's answer to the look at the pane's session becomes (given herdr's own answer and the simulator).
  // `meanwhile`: done to the worker while cleanup waits for its lock, which the test holds until then.
  const finish = async ({ worker = {}, pane = {}, gone = false, dryRun = false, env = ENV, look = null, meanwhile = null } = {}) => {
    const idle = { agent: "claude", agent_status: "idle", state_change_seq: 11 };
    const herdr = herdrSim(gone ? [] : [{ pane_id: "w1:p2", terminal_id: "term_a", agent: idle, ...pane }]), order = herdr.calls;
    const w = paneWorker({ owed: false, session: GIVEN, ...worker }), { run } = linkedRow(w);
    const exec = async (cmd, args) => { order.push([cmd, args[args.indexOf("--resume") + 1]]); return answer; };
    const out = { ok: false, headline: "", unavailable: [], warnings: [], next: [], steps: [], ran: [] };
    const asked = async (a) => { const got = await herdr.run(a); return look && a[0] === "pane" && a[1] === "get" ? look(got, herdr) : got; };
    const go = () => workersOf({ herdr: asked, env, ready: async () => null, usedRead: { exec, tmp: scratch("pane-used-tmp") } }).finish("w1", { dryRun }, out);
    let waiting;
    if (meanwhile) await recordStore().lock("w1", async () => { waiting = go(); await new Promise((done) => setTimeout(done, 300)); meanwhile(w); });
    const r = await (waiting ?? go());
    return { r, words: order.map((a) => a.slice(0, 2).join(" ")), used: run().observed?.used, step: r.steps.find((s) => s.step === "used")?.detail, asked: order.filter((a) => a[0] === "claude").map((a) => a[1]) };
  };
  // Proved: herdr named the id launch gave for the agent in the worker's terminal, then routr closed the pane, then asked.
  const proved = await finish({ pane: { session: GIVEN } });
  expect(proved.r).toMatchObject({ ok: true, state: "removed" });
  expect(proved.words.slice(proved.words.lastIndexOf("pane get"))).toEqual(expect.arrayContaining(["pane get", "pane close", `claude ${GIVEN}`]));
  expect(proved.words.lastIndexOf("pane get")).toBeLessThan(proved.words.indexOf("pane close"));
  expect(proved.words.indexOf("pane close")).toBeLessThan(proved.words.indexOf(`claude ${GIVEN}`));
  expect(proved.used).toEqual({ covers: "session", counts: [{ model: "m", input: 8, cache_read: 3, cache_write: 4, output: 2 }] });
  expect(proved.step).toBe("Asked Claude Code what its session used");
  // Not proved, and so not asked, whatever the record holds: the conversation was cleared in the pane (herdr names
  // another session), herdr reports none, the harness has ended there, the pane is gone, or the launch gave no id
  // (an adopted agent, a harness that takes none).
  for (const [why, given] of [["another session", { pane: { session: OTHER } }], ["no report", {}], ["no agent", { pane: { agent: null, session: GIVEN } }], ["pane gone", { gone: true }],
    ["no id kept", { worker: { session: undefined }, pane: { session: GIVEN } }]]) {
    const not = await finish(given);
    expect([why, not.r.state, not.asked, not.used, not.step]).toEqual([why, "removed", [], { missing: "no_session" }, "No count of what its session used (no_session)"]);
  }
  // A launch that adopted its agent took the id from its record while cleanup waited for the worker's lock: cleanup
  // acts on the record as it is under the lock, never on the one it read before.
  const taken = await finish({ pane: { session: GIVEN }, meanwhile: ({ dir, record }) => { const rest = { ...record }; delete rest.pane_session; recordStore().write(dir, amend(rest, {})); } });
  expect([taken.r.state, taken.asked, taken.used]).toEqual(["removed", [], { missing: "no_session" }]);
  // The look itself: herdr does not answer it, or names another terminal in the pane than the worker's.
  const silent = await finish({ pane: { session: GIVEN }, look: () => null });
  expect([silent.r.state, silent.asked, silent.used]).toEqual(["removed", [], { missing: "no_session" }]);
  const changed = await finish({ pane: { session: GIVEN }, look: () => herdrOK({ pane: { pane_id: "w1:p2", terminal_id: "term_b", agent_session: { kind: "id", value: GIVEN } } }) });
  expect([changed.r.state, changed.asked, changed.used]).toEqual(["removed", [], { missing: "no_session" }]);
  // The pane goes between the look and the close (moved, or closed by someone): this cleanup closed nothing, so the
  // harness may still run elsewhere. Not asked.
  const went = await finish({ pane: { session: GIVEN }, look: (got, sim) => { sim.panes = []; return got; } });
  expect([went.r.state, went.words.includes("pane close"), went.asked, went.used]).toEqual(["removed", false, [], { missing: "no_session" }]);
  // A pane routr did not open is left open, with its harness running: not asked, though herdr names the session.
  const left = await finish({ worker: { opened: false }, pane: { session: GIVEN } });
  expect([left.r.state, left.words.includes("pane close"), left.asked, left.used]).toEqual(["removed", false, [], { missing: "no_session" }]);
  // A dry run looks at nothing more and asks nothing; the switch leaves no entry and no step.
  const dry = await finish({ pane: { session: GIVEN }, dryRun: true });
  expect([dry.r.state, dry.asked, dry.words.includes("pane close")]).toEqual(["planned", [], false]);
  const off = await finish({ pane: { session: GIVEN }, env: { ...ENV, ROUTR_NO_USED_READ: "1" } });
  expect([off.r.state, off.asked, off.used, off.step]).toEqual(["removed", [], undefined, undefined]);
});

test("a worktree worker's pane goes with its worktree: its session is asked about only once that removal closed the pane", async () => {
  const GIVEN = "e2c9a304-de4c-4384-983c-bde9067a68e2";
  const answer = JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 0, modelUsage: { m: { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4 } } });
  const git = (cwd, ...a) => { const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...a], { cwd }); if (r.exitCode) throw new Error(r.stderr.toString()); return r.stdout.toString().trim(); };
  const finish = async ({ before = () => {}, dryRun = false } = {}) => {
    const repo = realpathSync(scratch("used-repo")), path = join(realpathSync(scratch("used-trees")), "piece-u");
    git(repo, "init", "-q", "-b", "main"); git(repo, "commit", "-q", "--allow-empty", "-m", "one"); git(repo, "worktree", "add", "-q", "-b", "piece-u", path);
    const w = paneWorker({ owed: false, session: GIVEN, pane: "w5:p2", cwd: path, worktree: { branch: "piece-u", path, source: repo, folder: folderId(path) } }), { run } = linkedRow(w);
    const herdr = herdrSim([{ pane_id: "w5:p2", terminal_id: "term_a", workspace_id: "w5", session: GIVEN, agent: { agent: "claude", agent_status: "idle", state_change_seq: 2 } }]), order = herdr.calls;
    herdr.worktrees = { source: { source_checkout_path: repo }, worktrees: [{ branch: "main", path: repo, is_linked_worktree: false }, { branch: "piece-u", path, is_linked_worktree: true, open_workspace_id: "w5" }] };
    herdr.workspaces = [{ workspace_id: "w5", worktree: { is_linked_worktree: true, checkout_path: path, repo_root: repo } }];
    herdr.onRemove = () => git(repo, "worktree", "remove", path);
    before({ repo, path, herdr });
    const exec = async (cmd, args) => { order.push([cmd, args[args.indexOf("--resume") + 1]]); return answer; };
    const out = { ok: false, headline: "", unavailable: [], warnings: [], next: [], steps: [], ran: [] };
    const r = await workersOf({ herdr: herdr.run, env: ENV, ready: async () => null, usedRead: { exec, tmp: scratch("pane-used-tmp") } }).finish("w1", { dryRun }, out);
    return { r, words: order.map((a) => a.slice(0, 2).join(" ")), used: run().observed?.used, path };
  };
  // Removed through herdr, which closed its pane with it: looked at before, asked after.
  const done = await finish();
  expect([done.r.state, existsSync(done.path)]).toEqual(["removed", false]);
  expect(done.words.indexOf("pane get")).toBeLessThan(done.words.indexOf("worktree remove"));
  expect(done.words.indexOf("worktree remove")).toBeLessThan(done.words.indexOf(`claude ${GIVEN}`));
  expect(done.used).toEqual({ covers: "session", counts: [{ model: "m", input: 8, cache_read: 3, cache_write: 4, output: 2 }] });
  // The worktree was already gone (git and herdr list none), so this cleanup removed none and closed no pane: the
  // harness may still run. Not asked.
  const absent = await finish({ before: ({ repo, path, herdr }) => { git(repo, "worktree", "remove", path); herdr.worktrees = { ...herdr.worktrees, worktrees: herdr.worktrees.worktrees.slice(0, 1) }; } });
  expect([absent.r.state, absent.words.includes("worktree remove"), absent.words.some((x) => x.startsWith("claude")), absent.used]).toEqual(["removed", false, false, { missing: "no_session" }]);
  // A dry run looks at no session and asks nothing.
  const dry = await finish({ dryRun: true });
  expect([dry.r.state, dry.words.includes("pane get"), dry.words.some((x) => x.startsWith("claude"))]).toEqual(["planned", false, false]);
});

test("where the lead is, from the one rule, with the same two commands everywhere", () => {
  const pane = whereOf({ HERDR_ENV: "1", HC_TERMINAL_ID: "t3" }), tab = whereOf({ HC_TERMINAL_ID: "t3" }), none = whereOf({});
  expect([pane.execution, tab.execution, none.execution]).toEqual(["pane", "terminal", "headless"]);
  for (const w of [pane, tab, none]) {
    expect(Object.keys(w)).toEqual(["execution", "lead", "workers", "wait", "send"]);
    expect([w.wait, w.send]).toEqual(["routr wait --name <worker>", "routr send --name <worker> --kind <fix|other> --task-file <file>"]);
  }
  expect(new Set([pane.lead, tab.lead, none.lead]).size).toBe(3);
});

test("what routr takes from herdr about an agent: its kind, state, terminal and state number, and nothing herdr only repeats", () => {
  const raw = { ok: true, data: { result: { agent: { agent: "claude", agent_status: "idle", terminal_id: "term_660a22", state_change_seq: 7, terminal_title: "Fix the secret thing", agent_session: { value: "x" } } } } };
  expect(herdrResult(["agent", "get", "w1:p2"], raw).data.result.agent).toEqual({ agent: "claude", agent_status: "idle", terminal_id: "term_660a22", state_change_seq: 7 });
  const odd = { ok: true, data: { result: { agent: { agent: "claude", agent_status: "idle", terminal_id: "term a; rm", state_change_seq: "7" } } } };
  expect(herdrResult(["agent", "get", "w1:p2"], odd).data.result.agent).toEqual({ agent: "claude", agent_status: "idle" });
  expect(herdrResult(["pane", "list"], herdrOK({ panes: [{ pane_id: "w1:p2", terminal_id: "term_a", terminal_title: "words" }] })).data.result.panes).toEqual([{ pane_id: "w1:p2", terminal_id: "term_a", agent_status: "unknown" }]);
  // A pane id from the list is used as an identifier: a list holding one that is not of that shape is not taken at all.
  expect(herdrResult(["pane", "list"], herdrOK({ panes: [{ pane_id: "w1:p2; then some words", terminal_id: "term_a" }] })).ok).toBe(false);
});

test("wait on a pane worker returns when herdr reads its turn ended, and reports that turn once", async () => {
  const { dir } = paneWorker(), herdr = herdrSim();
  const waited = await waitCommand(["--name", "w1", "--timeout", "60s"], waiting(herdr, [null, () => herdr.set("idle")]));
  expect([waited.ok, waited.state, waited.headline]).toEqual([true, "finished", "routr: w1 finished a turn"]);
  expect(waited.workers[0]).toMatchObject({ name: "w1", backend: "pane", pane: "w1:p2", state: "idle", status: "idle", turn: 1, turns: [{ turn: 1, outcome: "finished", report: null, delivered: 0 }] });
  expect(waited.where.execution).toBe("pane");
  expect(commands(waited)).toContain("herdr agent read w1:p2");
  expect(turnsAt(dir)).toEqual({ turns: 1, owed: false, sent: true, seq: 11 });
  // The same turn is not news a second time, whether herdr reads the agent idle or done.
  herdr.agent().agent_status = "done";
  const again = await waitCommand(["--name", "w1", "--timeout", "0s"], opts(herdr));
  expect([again.state, again.headline]).toEqual(["idle", "routr: nothing running: w1 idle"]);
});

test("a look still waiting on herdr when another worker is launched into the pane counts no turn for the new one", async () => {
  const { dir } = paneWorker(), sim = herdrSim(); sim.set("idle");
  // The launch lands while herdr is answering the look: a new record under the name, its own task just handed over.
  let landed = false;
  const herdr = { run: async (a) => { if (!landed && a[0] === "agent" && a[1] === "get") { landed = true; paneWorker(); } return sim.run(a); } };
  await waitCommand(["--name", "w1", "--timeout", "0s"], opts(herdr));
  expect([landed, turnsAt(dir), existsSync(join(dir, "seen.json"))]).toEqual([true, { turns: 0, owed: true, sent: true, seq: null }, false]);
  // The new worker's turn is counted, and reported, by the next look, which is of it.
  const next = await waitCommand(["--name", "w1", "--timeout", "0s"], opts(sim));
  expect([next.state, turnsAt(dir).turns]).toEqual(["finished", 1]);
});

test("a pane worker still working when the wait ends is said to be running, with no turn reported", async () => {
  paneWorker();
  const waited = await waitCommand(["--name", "w1", "--timeout", "1s"], waiting(herdrSim()));
  expect([waited.state, waited.headline]).toEqual(["running", "routr: still running: w1"]);
  expect(waited.workers[0]).toMatchObject({ state: "working", turn: 0, turns: [] });
  expect(commands(waited)).toContain("routr wait --name w1");
});

test("a pane worker at a question returns the wait at once, with how to read and answer it, each time it is waited on", async () => {
  paneWorker();
  const herdr = herdrSim(); herdr.set("blocked");
  for (let again = 0; again < 2; again++) {
    const waited = await waitCommand(["--name", "w1", "--timeout", "60s"], waiting(herdr));
    expect(waited.headline).toBe("routr: w1 needs input");
    expect(waited.workers[0]).toMatchObject({ state: "needs_input", why: "Claude Code is waiting at a question.", turns: [] });
    expect(commands(waited)).toEqual(expect.arrayContaining(["herdr agent read w1:p2", "herdr agent send-keys w1:p2 <keys>", "routr wait --name w1"]));
  }
});

test("a pane worker stopped at a startup question, before it has its task, gets launch's own rule for answering it and then its launch finished", async () => {
  paneWorker({ owed: false });
  const herdr = herdrSim(); herdr.set("blocked");
  const waited = await waitCommand(["--name", "w1", "--timeout", "60s"], waiting(herdr));
  expect([waited.headline, waited.workers[0].why]).toEqual(["routr: w1 needs input", "Claude Code is waiting at a question before it has its task."]);
  expect(commands(waited)).toEqual(["herdr agent read w1:p2", "herdr agent send-keys w1:p2 <keys>", "routr launch <the same flags> --pane w1:p2"]);
  expect(waited.next[1].why).toContain('the default answer can be "No, exit"');
  expect(waited.next[2].why).toBe("w1 has not been sent its task: continue its launch with the routr launch step its launch gave you, which sends it.");
});

test("a turn routr did not start is reported once: the lead prompted the pane with herdr, or a person typed into it", async () => {
  const { dir } = paneWorker({ owed: false }), herdr = herdrSim(); herdr.set("idle");
  // Launched ready with no task: idle is no turn, said once as a worker with no task, with how it gets one; its state
  // number is noted.
  const first = await waitCommand(["--name", "w1", "--timeout", "0s"], opts(herdr));
  expect([first.headline, first.workers[0].state, first.workers[0].turn, first.workers[0].why]).toEqual(["routr: w1 no_task", "no_task", 0, "w1 has not been sent its task."]);
  expect(commands(first)).toEqual(["herdr agent read w1:p2", "routr launch <the same flags> --pane w1:p2"]);
  expect(turnsAt(dir)).toEqual({ turns: 0, owed: false, sent: false, seq: 11 });
  expect(commands(await workersCommand(["--name", "w1"], opts(herdr)))).toEqual(["herdr agent read w1:p2", "routr launch <the same flags> --pane w1:p2"]);
  // herdr saw it work and settle since, twice over: one turn, said once.
  herdr.set("working"); herdr.set("idle"); herdr.set("working"); herdr.set("idle");
  const told = await waitCommand(["--name", "w1", "--timeout", "0s"], opts(herdr));
  expect([told.state, told.headline, told.workers[0].turn]).toEqual(["finished", "routr: w1 finished a turn", 1]);
  expect((await waitCommand(["--name", "w1", "--timeout", "0s"], opts(herdr))).state).toBe("idle");
  // Looking at it (`workers`) counts nothing: only a wait reports a turn.
  herdr.set("working"); herdr.set("idle");
  await workersCommand(["--name", "w1"], opts(herdr));
  expect(turnsAt(dir).turns).toBe(1);
  expect((await waitCommand(["--name", "w1", "--timeout", "0s"], opts(herdr))).headline).toBe("routr: w1 finished a turn");
});

test("send hands the message to herdr once and the wait after it reports the next turn", async () => {
  const { dir } = paneWorker({ owed: false }), herdr = herdrSim(); herdr.set("idle");
  const sent = await sendCommand(["--name", "w1", "--kind", "other", "--task", "Also do the second thing."], opts(herdr));
  expect([sent.ok, sent.state]).toEqual([true, "delivered"]);
  const prompts = herdr.calls.filter((a) => a[1] === "prompt");
  expect(prompts).toHaveLength(1);
  expect(prompts[0].slice(0, 3)).toEqual(["agent", "prompt", "w1:p2"]);
  expect(prompts[0][3]).toContain("Also do the second thing.");
  expect(prompts[0].slice(4)).toEqual(["--wait", "--until", "working", "--until", "blocked", "--timeout", "15000"]);
  expect(turnsAt(dir)).toMatchObject({ owed: true, sent: true });
  expect(commands(sent)).toContain("routr wait --name w1");
  const waited = await waitCommand(["--name", "w1", "--timeout", "60s"], waiting(herdr, [() => herdr.set("idle")]));
  expect([waited.headline, waited.workers[0].turn]).toEqual(["routr: w1 finished a turn", 1]);
});

test("pane wait notes an outside turn, known sends and the first loss without writing the ledger", async () => {
  const worker = paneWorker(), { ledger, run } = linkedRow(worker), herdr = herdrSim(), args = ["--name", "w1"];
  const file = join(worker.dir, OBSERVED_FILE), wait = () => waitCommand([...args, "--timeout", "0"], opts(herdr));
  const send = () => sendCommand([...args, "--kind", "other", "--task", "Private pane message"], opts(herdr));
  herdr.set("idle");
  await wait(); // launch's turn
  herdr.set("working"); herdr.set("idle");
  await wait(); // an outside turn
  expect((await send()).state).toBe("delivered");
  herdr.set("idle"); await wait(); // the delivered send's turn
  herdr.set("blocked");
  expect((await send()).state).toBe("refused");
  herdr.set("idle");
  herdr.onPrompt = () => herdrError("agent_prompt_stalled");
  expect((await send()).state).toBe("unknown");
  herdr.set("working"); herdr.set("idle");
  await wait(); // whether this was the stalled send is unknown
  herdr.panes = [];
  expect((await wait()).workers[0].state).toBe("lost");
  herdr.down = true; await wait();
  herdr.down = false; await wait(); // still lost after an unavailable read
  expect(read(ledger)).toHaveLength(1);
  const notes = readFileSync(file, "utf8");
  const lines = notes.trim().split("\n").map((line) => JSON.parse(line)), at = expect.any(String);
  expect(lines).toEqual([
    { kind: "turn", turn: 1, by: "seen", at },
    { kind: "turn", turn: 2, by: "seen", outside: true, at },
    { kind: "sent", as: "other", at },
    { kind: "turn", turn: 3, by: "seen", at },
    { kind: "turn", turn: 4, by: "seen", at },
    { kind: "ended", end: "lost", at },
  ]);
  expect((await cleanup(["--worker", "w1"], { run: herdr.run, env: ENV })).state).toBe("removed");
  expect(run().observed).toMatchObject({ end: "lost", ended_at: lines.at(-1).at,
    sends: [lines[2].at], turns: [{ by: "seen" }, { by: "seen", outside: true }, { by: "seen" }, { by: "seen" }] });
  expect(notes + readFileSync(ledger, "utf8")).not.toContain("Private pane message");
});

test("failed observation writes leave worker commands' answers intact", async () => {
  const worker = paneWorker(), { ledger } = linkedRow(worker), herdr = herdrSim(), args = ["--name", "w1"];
  mkdirSync(join(worker.dir, OBSERVED_FILE));
  herdr.set("idle");
  expect((await sendCommand([...args, "--kind", "other", "--task", "More"], opts(herdr))).state).toBe("delivered");
  herdr.set("idle");
  expect((await waitCommand([...args, "--timeout", "0"], opts(herdr))).headline).toBe("routr: w1 finished a turn");
  renameSync(ledger, ledger + ".bak");
  mkdirSync(ledger);
  expect((await stopCommand(args, opts(herdr))).state).toBe("stopped");
  const done = await cleanup(["--worker", "w1"], { run: herdr.run, env: ENV });
  expect(done).toMatchObject({ ok: true, state: "removed" });
  expect(done.warnings).not.toContain("this run has no verdict yet");
  expect(read(ledger + ".bak")).toHaveLength(1);
});

test("a message for a pane worker is bounded: it is one argument of the herdr command that types it", async () => {
  paneWorker();
  const herdr = herdrSim(); herdr.set("idle");
  const refused = await sendCommand(["--name", "w1", "--kind", "other", "--task", "x".repeat(30001)], opts(herdr));
  expect([refused.ok, refused.state]).toEqual([false, "failed"]);
  expect(refused.error).toContain("at most 30000 bytes");
  expect(herdr.words()).not.toContain("agent prompt");
});

test("send types nothing into a pane worker at a question, and never sends twice what herdr did not confirm", async () => {
  paneWorker();
  const asking = herdrSim(); asking.set("blocked");
  const refused = await sendCommand(["--name", "w1", "--kind", "other", "--task", "x"], opts(asking));
  expect([refused.ok, refused.state, refused.headline]).toEqual([false, "refused", "routr: w1 is at a question; nothing was sent"]);
  expect(asking.words()).not.toContain("agent prompt");
  expect(commands(refused)).toEqual(expect.arrayContaining(["herdr agent read w1:p2", "herdr agent send-keys w1:p2 <keys>"]));
  // A question that came up between routr's look and herdr's prompt: herdr's own refusal, said the same way.
  const raced = herdrSim(); raced.onPrompt = () => herdrError("agent_blocked");
  expect((await sendCommand(["--name", "w1", "--kind", "other", "--task", "x"], opts(raced))).headline).toBe("routr: w1 is at a question; nothing was sent");
  // herdr typed it and did not see the agent start: not known, the pane to be read, nothing sent again, no turn owed.
  const { dir } = paneWorker({ name: "w2", owed: false }), stalled = herdrSim(); stalled.set("idle"); stalled.onPrompt = () => herdrError("agent_prompt_stalled");
  const unknown = await sendCommand(["--name", "w2", "--kind", "other", "--task", "x"], opts(stalled));
  expect([unknown.ok, unknown.state]).toEqual([false, "unknown"]);
  expect(stalled.calls.filter((a) => a[1] === "prompt")).toHaveLength(1);
  expect(commands(unknown)).toContain("herdr agent read w1:p2");
  expect(turnsAt(dir)).toMatchObject({ owed: false, sent: true });
  // Should the agent have taken it after all, the wait that reads it idle says so plainly: idle, not a worker without a task.
  expect((await waitCommand(["--name", "w2", "--timeout", "0s"], opts(stalled))).headline).toBe("routr: nothing running: w2 idle");
});

test("the worker is the terminal launch saw: followed to the pane it is in now, and never mistaken for what took its pane's id", async () => {
  paneWorker({ owed: false });
  // herdr moved its terminal to another pane id, and gave the old id to someone else's agent.
  const moved = herdrSim([{ pane_id: "w1:p2", terminal_id: "term_other", agent: { agent: "claude", agent_status: "idle", state_change_seq: 3 } },
    { pane_id: "w2:p5", terminal_id: "term_a", agent: { agent: "claude", agent_status: "idle", state_change_seq: 4 } }]);
  const listed = await workersCommand(["--name", "w1"], opts(moved));
  expect(listed.workers[0]).toMatchObject({ state: "in_pane", pane: "w2:p5", status: "idle" });
  await sendCommand(["--name", "w1", "--kind", "other", "--task", "x"], opts(moved));
  expect(moved.calls.find((a) => a[1] === "prompt")[2]).toBe("w2:p5");
  // Its terminal is in no pane: lost, with its cleanup, and the pane that has its old id is not touched.
  const gone = herdrSim([{ pane_id: "w1:p2", terminal_id: "term_other", agent: { agent: "claude", agent_status: "working", state_change_seq: 3 } }]);
  const waited = await waitCommand(["--name", "w1", "--timeout", "60s"], waiting(gone));
  expect([waited.headline, waited.workers[0].state]).toEqual(["routr: w1 lost", "lost"]);
  expect(commands(waited)).toContain("routr cleanup --worker w1");
  const stopped = await stopCommand(["--name", "w1"], opts(gone));
  expect([stopped.state, stopped.headline]).toEqual(["absent", "routr: w1 is not running"]);
  expect((await sendCommand(["--name", "w1", "--kind", "other", "--task", "x"], opts(gone))).headline).toBe("routr: w1 is not running; nothing was sent");
  expect(gone.words().some((w) => ["pane close", "agent prompt"].includes(w))).toBe(false);
  // Another harness started in its pane after its own ended: routr does not speak for that pane.
  const other = herdrSim([{ pane_id: "w1:p2", terminal_id: "term_a", agent: { agent: "codex", agent_status: "working", state_change_seq: 9 } }]);
  const seen = await workersCommand(["--name", "w1"], opts(other));
  expect(seen.workers[0]).toMatchObject({ state: "unknown", why: "pane w1:p2 now runs codex, not w1's Claude Code" });
  expect((await stopCommand(["--name", "w1"], opts(other))).state).toBe("unknown");
  expect(other.words()).not.toContain("pane close");
});

test("from another herdr session, or outside herdr, a pane worker is not seen, and nothing is done to a pane of the same id there", async () => {
  const { dir } = paneWorker();
  for (const env of [{ HERDR_ENV: "1", HERDR_SOCKET_PATH: "/tmp/herdr-b.sock" }, { HC_TERMINAL_ID: "t3" }, {}]) {
    const herdr = herdrSim(), o = opts(herdr, env);
    const said = env.HERDR_ENV ? "another herdr session" : "a herdr session, and this command runs outside herdr";
    const listed = await workersCommand(["--name", "w1"], o);
    expect(listed.workers[0]).toMatchObject({ state: "unknown", why: `w1 runs in a pane of ${said}: follow it from the session that launched it` });
    expect((await sendCommand(["--name", "w1", "--kind", "other", "--task", "x"], o)).state).toBe("refused");
    expect((await stopCommand(["--name", "w1"], o)).state).toBe("unknown");
    const kept = await cleanup(["--worker", "w1"], { run: herdr.run, env });
    expect([kept.state, existsSync(dir)]).toEqual(["refused", true]);
    // A wait with no names there does not watch it, and leaves the notice its own lead is waiting for.
    const unnamed = await waitCommand(["--timeout", "0s"], o);
    expect([unnamed.state, unnamed.workers]).toEqual(["none", []]);
    expect(existsSync(join(dir, "seen.json"))).toBe(false);
    expect(herdr.calls).toEqual([]);
  }
  // herdr not answering is not the worker being gone.
  const down = herdrSim(); down.down = true;
  const waited = await waitCommand(["--name", "w1", "--timeout", "60s"], waiting(down));
  expect([waited.headline, waited.workers[0].state]).toEqual(["routr: w1 unreachable", "unreachable"]);
  expect((await cleanup(["--worker", "w1"], { run: down.run, env: ENV })).state).toBe("refused");
  expect(existsSync(dir)).toBe(true);
});

test("stop closes a pane routr opened, and leaves one the lead named to the lead", async () => {
  paneWorker();
  const herdr = herdrSim();
  const stopped = await stopCommand(["--name", "w1"], opts(herdr));
  expect([stopped.ok, stopped.state, stopped.headline]).toEqual([true, "stopped", "routr: stopped w1 (closed pane w1:p2)"]);
  expect(herdr.calls.at(-1)).toEqual(["pane", "close", "w1:p2"]);
  expect(commands(stopped)).toContain("routr cleanup --worker w1");
  paneWorker({ name: "w2", opened: false });
  const named = herdrSim(), kept = await stopCommand(["--name", "w2"], opts(named));
  expect([kept.ok, kept.state, kept.headline]).toEqual([false, "unknown", "routr: w2 runs in pane w1:p2, which routr did not open; nothing was stopped"]);
  expect(named.words()).not.toContain("pane close");
  expect(commands(kept)).toContain("herdr pane close w1:p2");
});

test("cleanup --worker finishes a pane worker: never while it works or asks, then its pane and its record", async () => {
  const worker = paneWorker(), { dir } = worker, { row, ledger, run } = linkedRow(worker), herdr = herdrSim();
  const busy = await cleanup(["--worker", "w1"], { run: herdr.run, env: ENV });
  expect([busy.state, busy.headline]).toEqual(["refused", "routr: kept w1: w1 is working in pane w1:p2"]);
  expect(commands(busy)).toContain("routr wait --name w1");
  herdr.set("blocked");
  expect((await cleanup(["--worker", "w1"], { run: herdr.run, env: ENV })).headline).toBe("routr: kept w1: w1 is waiting at a question in pane w1:p2");
  herdr.set("idle");
  const plan = await cleanup(["--worker", "w1", "--dry-run"], { run: herdr.run, env: ENV });
  expect([plan.state, existsSync(dir), herdr.words().includes("pane close")]).toEqual(["planned", true, false]);
  expect(plan.steps.map((s) => s.detail)).toContain("Would close pane w1:p2");
  expect(read(ledger)).toEqual([row]); // neither the refusals nor the dry run closed it
  appendRow(judgeEntry(row, { verdict: "done", check: "pass", note: "A private judgment note" }), ledger);
  const done = await cleanup(["--worker", "w1"], { run: herdr.run, env: ENV });
  expect([done.ok, done.state, existsSync(dir)]).toEqual([true, "removed", false]);
  expect(herdr.calls.at(-1)).toEqual(["pane", "close", "w1:p2"]);
  expect(done.warnings).not.toContain("this run has no verdict yet");
  expect(commands(done).filter((c) => c?.startsWith("routr record"))).toEqual([]);
  expect(read(ledger)).toHaveLength(3);
  expect(JSON.stringify(read(ledger).at(-1))).not.toContain("A private judgment note");
  expect(run()).toMatchObject({ outcome: { verdict: "done" }, observed: { end: "cleaned_up" } });
  // A pane the lead named is left as it is, said, and the record goes.
  const named = paneWorker({ name: "w2", opened: false }), h2 = herdrSim(); h2.set("idle");
  const left = await cleanup(["--worker", "w2"], { run: h2.run, env: ENV });
  expect([left.state, existsSync(named.dir), h2.words().includes("pane close")]).toEqual(["removed", false, false]);
  expect(left.steps.map((s) => s.detail)).toContain("Left pane w1:p2, which routr did not open");
  expect(commands(left)).toContain("herdr pane close w1:p2");
  // A pane already gone: only the record is left to remove.
  const lost = paneWorker({ name: "w3" });
  expect((await cleanup(["--worker", "w3"], { run: herdrSim([]).run, env: ENV })).state).toBe("removed");
  expect(existsSync(lost.dir)).toBe(false);
});

test("cleanup --worker removes a pane worker's worktree through herdr, which closes its pane, and keeps both when the worktree holds work", async () => {
  const git = (cwd, ...a) => { const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...a], { cwd }); if (r.exitCode) throw new Error(r.stderr.toString()); return r.stdout.toString().trim(); };
  const repo = realpathSync(scratch("pane-repo")), path = join(realpathSync(scratch("pane-trees")), "piece-a");
  git(repo, "init", "-q", "-b", "main"); writeFileSync(join(repo, "a.txt"), "a"); git(repo, "add", "-A"); git(repo, "commit", "-qm", "one");
  git(repo, "worktree", "add", "-q", "-b", "piece-a", path);
  const { dir } = paneWorker({ cwd: path, worktree: { branch: "piece-a", path, source: repo, folder: folderId(path) } });
  const herdr = herdrSim([{ pane_id: "w5:p2", terminal_id: "term_a", workspace_id: "w5", agent: { agent: "claude", agent_status: "idle", state_change_seq: 2 } }]);
  herdr.worktrees = { source: { source_checkout_path: repo }, worktrees: [{ branch: "main", path: repo, is_linked_worktree: false }, { branch: "piece-a", path, is_linked_worktree: true, open_workspace_id: "w5" }] };
  herdr.workspaces = [{ workspace_id: "w5", worktree: { is_linked_worktree: true, checkout_path: path, repo_root: repo } }];
  herdr.onRemove = () => git(repo, "worktree", "remove", path);
  // Work not committed: the worktree, its pane and the worker all stay.
  writeFileSync(join(path, "new.txt"), "work");
  const kept = await cleanup(["--worker", "w1"], { run: herdr.run, env: ENV });
  expect([kept.state, existsSync(path), existsSync(dir)]).toEqual(["refused", true, true]);
  expect(kept.headline).toContain("untracked file");
  expect(herdr.words().some((w) => ["pane close", "worktree remove"].includes(w))).toBe(false);
  git(path, "add", "-A"); git(path, "commit", "-qm", "two");
  const done = await cleanup(["--worker", "w1"], { run: herdr.run, env: ENV });
  expect([done.ok, done.state, existsSync(path), existsSync(dir)]).toEqual([true, "removed", false, false]);
  expect(herdr.calls.filter((a) => a[0] === "worktree" && a[1] === "remove")).toEqual([["worktree", "remove", "--workspace", "w5"]]);
  expect(herdr.words()).not.toContain("pane close"); // closing its only pane first would leave the worktree with no workspace to remove it by
  expect(git(repo, "branch", "--list", "piece-a")).toContain("piece-a");
});

test("cleanup by pane closes the pane and forgets the worker in it, in this herdr session only", async () => {
  const mine = paneWorker(), theirs = paneWorker({ name: "w2", socket: "/tmp/herdr-b.sock" }), herdr = herdrSim();
  const ours = linkedRow(mine), other = linkedRow(theirs);
  herdr.set("idle");
  expect((await cleanup(["--pane", "w1:p2", "--dry-run"], { run: herdr.run, env: ENV })).state).toBe("planned");
  expect(read(ours.ledger)).toHaveLength(2);
  const closed = await cleanup(["--pane", "w1:p2"], { run: herdr.run, env: ENV });
  expect([closed.ok, closed.state]).toEqual([true, "closed"]);
  expect([existsSync(mine.dir), existsSync(theirs.dir)]).toEqual([false, true]);
  expect(read(ours.ledger)).toHaveLength(3);
  expect([ours.run().observed.end, other.run().observed.end]).toEqual(["cleaned_up", null]);
});

test("workers shows a pane worker with what follows it, and watch sends the lead to its pane", async () => {
  paneWorker();
  const herdr = herdrSim(), listed = await workersCommand([], opts(herdr));
  expect(listed.headline).toBe("routr: w1 in_pane");
  expect(listed.workers[0]).toEqual({ name: "w1", kind: "claude", model: "m", effort: null, cwd: process.env.HOME, backend: "pane", pane: "w1:p2", state: "in_pane", status: "working", session: null });
  expect(commands(listed)).toEqual(["routr wait --name w1", "herdr agent read w1:p2", "routr send --name w1 --kind <fix|other> --task-file <file>"]);
  expect(listed.where.execution).toBe("pane");
  // Its harness ended and left a shell: finished, with its cleanup.
  herdr.panes[0].agent = null;
  const ended = await workersCommand(["--name", "w1"], opts(herdr));
  expect([ended.workers[0].state, commands(ended)]).toEqual(["finished", ["routr cleanup --worker w1"]]);
  await expect(watchCommand(["--name", "w1"], opts(herdr))).rejects.toThrow("w1 runs in pane w1:p2; its pane shows it");
});

// ---- what a review of this adapter found (pull request 211) ----------------------------------------------------------

test("the last answer routr acts on names the worker's own terminal: a pane that changed hands between two looks is not acted on", async () => {
  paneWorker({ owed: false, sent: true });
  // The list says its terminal moved to w2:p5; by the time routr asks about w2:p5, another terminal's agent is there.
  const herdr = herdrSim([{ pane_id: "w1:p2", terminal_id: "term_other", agent: { agent: "claude", agent_status: "idle", state_change_seq: 3 } },
    { pane_id: "w2:p5", terminal_id: "term_a", agent: { agent: "claude", agent_status: "idle", state_change_seq: 4 } }]);
  const run = herdr.run;
  herdr.run = async (a) => (a[0] === "agent" && a[1] === "get" && a[2] === "w2:p5" ? (herdr.calls.push(a), herdrOK({ agent: { agent: "claude", agent_status: "idle", terminal_id: "term_b", state_change_seq: 9 } })) : run(a));
  const listed = await workersCommand(["--name", "w1"], opts(herdr));
  expect(listed.workers[0]).toMatchObject({ state: "unknown", why: "pane w2:p5 changed hands while routr looked for w1: look again" });
  expect((await sendCommand(["--name", "w1", "--kind", "other", "--task", "x"], opts(herdr))).state).toBe("refused");
  expect((await stopCommand(["--name", "w1"], opts(herdr))).state).toBe("unknown");
  expect(herdr.words().some((w) => ["pane close", "agent prompt"].includes(w))).toBe(false);
});

test("cleanup by pane forgets the worker whose terminal it closed, not one a record still names at that pane id", async () => {
  // w1's terminal moved to w2:p5, and another terminal took w1:p2. Closing w1:p2 closes that other one.
  const moved = paneWorker(), herdr = herdrSim([{ pane_id: "w1:p2", terminal_id: "term_other", agent: { agent: "claude", agent_status: "idle", state_change_seq: 3 } },
    { pane_id: "w2:p5", terminal_id: "term_a", agent: { agent: "claude", agent_status: "working", state_change_seq: 4 } }]);
  const closed = await cleanup(["--pane", "w1:p2"], { run: herdr.run, env: ENV });
  expect([closed.state, existsSync(moved.dir)]).toEqual(["closed", true]);
  expect((await workersCommand(["--name", "w1"], opts(herdr))).workers[0]).toMatchObject({ state: "in_pane", pane: "w2:p5" });
});

test("cleanup --worker does not close a pane whose shell runs a command, after the worker's harness ended there", async () => {
  const { dir } = paneWorker(), herdr = herdrSim([{ pane_id: "w1:p2", terminal_id: "term_a", agent: null }]);
  herdr.commands = { "w1:p2": [{ pid: 1 }, { pid: 2 }] };
  const kept = await cleanup(["--worker", "w1"], { run: herdr.run, env: ENV });
  expect([kept.state, kept.headline, existsSync(dir)]).toEqual(["refused", "routr: kept w1: w1:p2 is running 1 command besides its shell", true]);
  expect(herdr.words()).not.toContain("pane close");
  herdr.commands = {};
  expect((await cleanup(["--worker", "w1"], { run: herdr.run, env: ENV })).state).toBe("removed");
  expect(herdr.calls.at(-1)).toEqual(["pane", "close", "w1:p2"]);
});

test("a worktree worker whose terminal left its worktree's workspace has that pane closed too: the worker does not outlive its record", async () => {
  const git = (cwd, ...a) => { const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...a], { cwd }); if (r.exitCode) throw new Error(r.stderr.toString()); return r.stdout.toString().trim(); };
  const repo = realpathSync(scratch("pane-repo")), path = join(realpathSync(scratch("pane-trees")), "piece-b");
  git(repo, "init", "-q", "-b", "main"); git(repo, "commit", "-q", "--allow-empty", "-m", "one"); git(repo, "worktree", "add", "-q", "-b", "piece-b", path);
  const { dir } = paneWorker({ pane: "w5:p2", cwd: path, worktree: { branch: "piece-b", path, source: repo, folder: folderId(path) } });
  // Its terminal now sits in the lead's own workspace, w1; the worktree's workspace, w5, holds only a shell.
  const herdr = herdrSim([{ pane_id: "w1:p7", terminal_id: "term_a", workspace_id: "w1", agent: { agent: "claude", agent_status: "idle", state_change_seq: 2 } }, { pane_id: "w5:p9", terminal_id: "term_shell", workspace_id: "w5", agent: null }]);
  herdr.workspaces = [{ workspace_id: "w1" }, { workspace_id: "w5", worktree: { is_linked_worktree: true, checkout_path: path, repo_root: repo } }];
  herdr.worktrees = { source: { source_checkout_path: repo }, worktrees: [{ branch: "main", path: repo, is_linked_worktree: false }, { branch: "piece-b", path, is_linked_worktree: true, open_workspace_id: "w5" }] };
  herdr.onRemove = () => git(repo, "worktree", "remove", path);
  const done = await cleanup(["--worker", "w1"], { run: herdr.run, env: ENV });
  expect([done.state, existsSync(path), existsSync(dir)]).toEqual(["removed", false, false]);
  expect(herdr.calls.filter((a) => a[1] === "close" || (a[0] === "worktree" && a[1] === "remove"))).toEqual([["pane", "close", "w1:p7"], ["worktree", "remove", "--workspace", "w5"]]);
  expect(herdr.panes).toEqual([]);
});

test("a turn count that could not be written is not reported, and is reported once it can be", async () => {
  if (process.platform === "win32" || process.getuid?.() === 0) return; // a folder's mode keeps no file out there
  const { dir } = paneWorker(), herdr = herdrSim(); herdr.set("idle");
  chmodSync(dir, 0o500);
  try {
    const first = await waitCommand(["--name", "w1", "--timeout", "0s"], opts(herdr));
    expect([first.state, first.workers[0].turn]).toEqual(["idle", 0]);
  } finally { chmodSync(dir, 0o700); }
  const then = await waitCommand(["--name", "w1", "--timeout", "0s"], opts(herdr));
  expect([then.headline, then.workers[0].turn]).toEqual(["routr: w1 finished a turn", 1]);
});

test("a turn that ended, and was reported, before herdr answered the send is not owed a second time", async () => {
  const { dir } = paneWorker({ owed: false, sent: true, seq: 11 }), herdr = herdrSim(); herdr.set("idle");
  let during = null;
  // The agent takes the message and finishes at once; a wait running beside the send reports that turn by herdr's number.
  herdr.onPrompt = async () => { herdr.set("working"); herdr.set("idle"); during = await waitCommand(["--name", "w1", "--timeout", "0s"], opts(herdr)); return herdrOK({ state: "idle" }); };
  const sent = await sendCommand(["--name", "w1", "--kind", "other", "--task", "x"], opts(herdr));
  expect([sent.state, during.headline]).toEqual(["delivered", "routr: w1 finished a turn"]);
  expect(turnsAt(dir)).toMatchObject({ turns: 1, owed: false });
  expect((await waitCommand(["--name", "w1", "--timeout", "0s"], opts(herdr))).headline).toBe("routr: nothing running: w1 idle");
});

// ---- the second pass of that review: one look right before each action, and identity carried into shared paths ------

test("cleanup --worker closes nothing when the pane changed hands after its own look: the shared close checks the terminal again", async () => {
  const { dir } = paneWorker(), herdr = herdrSim(); herdr.set("idle");
  const run = herdr.run; let looked = false;
  // Right after routr's look finds the worker's terminal in w1:p2, another terminal takes that pane id.
  herdr.run = async (a) => { const r = await run(a); if (!looked && a[0] === "agent" && a[1] === "get") { looked = true; herdr.panes[0].terminal_id = "term_b"; } return r; };
  const kept = await cleanup(["--worker", "w1"], { run: herdr.run, env: ENV });
  expect([kept.state, kept.headline, existsSync(dir)]).toEqual(["refused", "routr: kept w1: w1:p2 no longer holds the worker's terminal: it changed hands since it was looked at", true]);
  expect(herdr.words()).not.toContain("pane close");
});

test("an agent herdr names no terminal for is not taken for the worker", async () => {
  paneWorker();
  const herdr = herdrSim(), run = herdr.run;
  herdr.run = async (a) => (a[0] === "agent" && a[1] === "get" ? (herdr.calls.push(a), herdrOK({ agent: { agent: "claude", agent_status: "idle", state_change_seq: 3 } })) : run(a));
  expect((await workersCommand(["--name", "w1"], opts(herdr))).workers[0].state).toBe("unknown");
  expect((await stopCommand(["--name", "w1"], opts(herdr))).state).toBe("unknown");
  expect(herdr.words()).not.toContain("pane close");
});

test("a reading older than the one last noted is not a turn", async () => {
  paneWorker({ owed: false, sent: true, seq: 20 });
  const herdr = herdrSim(); herdr.set("idle"); herdr.agent().state_change_seq = 15;
  const waited = await waitCommand(["--name", "w1", "--timeout", "0s"], opts(herdr));
  expect([waited.headline, waited.workers[0].turn]).toEqual(["routr: nothing running: w1 idle", 0]);
});

test("a worktree is not removed from under a worker whose pane left its workspace while cleanup was checking", async () => {
  const git = (cwd, ...a) => { const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...a], { cwd }); if (r.exitCode) throw new Error(r.stderr.toString()); return r.stdout.toString().trim(); };
  const repo = realpathSync(scratch("pane-repo")), path = join(realpathSync(scratch("pane-trees")), "piece-c");
  git(repo, "init", "-q", "-b", "main"); git(repo, "commit", "-q", "--allow-empty", "-m", "one"); git(repo, "worktree", "add", "-q", "-b", "piece-c", path);
  const { dir } = paneWorker({ pane: "w5:p2", cwd: path, worktree: { branch: "piece-c", path, source: repo, folder: folderId(path) } });
  const herdr = herdrSim([{ pane_id: "w5:p2", terminal_id: "term_a", workspace_id: "w5", agent: { agent: "claude", agent_status: "idle", state_change_seq: 2 } }]);
  herdr.workspaces = [{ workspace_id: "w1" }, { workspace_id: "w5", worktree: { is_linked_worktree: true, checkout_path: path, repo_root: repo } }];
  herdr.worktrees = { source: { source_checkout_path: repo }, worktrees: [{ branch: "main", path: repo, is_linked_worktree: false }, { branch: "piece-c", path, is_linked_worktree: true, open_workspace_id: "w5" }] };
  herdr.onRemove = () => git(repo, "worktree", "remove", path);
  // The adapter saw it in its worktree's workspace; as cleanup starts on the worktree, herdr moves it to w1.
  const run = herdr.run;
  herdr.run = async (a) => { if (a[0] === "worktree" && a[1] === "list") Object.assign(herdr.panes[0], { pane_id: "w1:p7", workspace_id: "w1" }); return run(a); };
  const kept = await cleanup(["--worker", "w1"], { run: herdr.run, env: ENV });
  expect([kept.state, existsSync(path), existsSync(dir)]).toEqual(["refused", true, true]);
  expect(kept.headline).toContain("a worker's pane, w1:p7, is not in the workspace of");
  expect(herdr.calls.some((a) => a[0] === "worktree" && a[1] === "remove")).toBe(false);
  // Run again, the pane is closed first, then the worktree goes.
  herdr.run = run;
  const done = await cleanup(["--worker", "w1"], { run: herdr.run, env: ENV });
  expect([done.state, existsSync(path), existsSync(dir)]).toEqual(["removed", false, false]);
});

// Windows keeps a folder a program is in: git empties the worktree, drops its entry, and fails on the folder itself;
// herdr answers with an error and opens a new shell there. `left`: what stays in the folder.
const halfRemoved = (branch, { left = null } = {}) => {
  const git = (cwd, ...a) => { const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...a], { cwd }); if (r.exitCode) throw new Error(r.stderr.toString()); return r.stdout.toString().trim(); };
  const repo = realpathSync(scratch("pane-repo")), path = join(realpathSync(scratch("pane-trees")), branch);
  git(repo, "init", "-q", "-b", "main"); git(repo, "commit", "-q", "--allow-empty", "-m", "one"); git(repo, "worktree", "add", "-q", "-b", branch, path);
  const { dir } = paneWorker({ pane: "w5:p2", cwd: path, worktree: { branch, path, source: repo, folder: folderId(path) } });
  const herdr = herdrSim([{ pane_id: "w5:p2", terminal_id: "term_a", workspace_id: "w5", agent: { agent: "claude", agent_status: "idle", state_change_seq: 2 } }]);
  herdr.workspaces = [{ workspace_id: "w5", worktree: { is_linked_worktree: true, checkout_path: path, repo_root: repo } }];
  const main = { branch: "main", path: repo, is_linked_worktree: false };
  herdr.worktrees = { source: { source_checkout_path: repo }, worktrees: [main, { branch, path, is_linked_worktree: true, open_workspace_id: "w5" }] };
  const sim = herdr.run, at = { shell: [{ pid: 1 }], closed: [] };
  herdr.run = async (a) => {
    if (a[0] === "worktree" && a[1] === "remove") {
      herdr.calls.push(a); for (const f of readdirSync(path)) rmSync(join(path, f), { recursive: true });
      if (left) writeFileSync(join(path, left), "x");
      git(repo, "worktree", "prune"); herdr.worktrees = { ...herdr.worktrees, worktrees: [main] };
      delete herdr.panes[0].agent; return herdrError("worktree_remove_failed");
    }
    if (a[0] === "pane" && a[1] === "process-info") { herdr.calls.push(a); return herdrOK({ process_info: { shell_pid: 1, foreground_processes: at.shell } }); }
    if (a[0] === "workspace" && a[1] === "close") { herdr.calls.push(a); at.closed.push(a[2]); herdr.panes.length = 0; herdr.workspaces = []; return herdrOK({}); }
    return sim(a);
  };
  return { git, repo, path, dir, herdr, at, finish: (...more) => cleanup(["--worker", "w1", ...more], { run: herdr.run, env: ENV, settleMs: 200 }) };
};

test("a removal herdr left part-way is finished: its workspace closed, the empty folder, the branch and the worker's record removed", async () => {
  const f = halfRemoved("piece-h");
  const r = await f.finish("--delete-branch");
  expect([r.state, existsSync(f.path), existsSync(f.dir), f.at.closed, r.branch]).toEqual(["removed", false, false, ["w5"], { name: "piece-h", deleted: true }]);
  expect(r.steps.map((s) => s.detail)).toEqual(expect.arrayContaining([`Closed workspace w5, which herdr had left open on ${f.path}`, `Removed ${f.path}: herdr had left its empty folder (herdr_refused)`]));
});

test("a removal left part-way is kept while a command runs in the shell herdr opened there, and a later cleanup finishes it", async () => {
  const f = halfRemoved("piece-i"); f.at.shell = [{ pid: 1 }, { pid: 2 }];
  const kept = await f.finish();
  expect([kept.state, existsSync(f.path), existsSync(f.dir), f.at.closed]).toEqual(["refused", true, true, []]);
  expect(kept.headline).toContain("w5:p2 is running 1 command besides its shell");
  // A dry run makes the same checks and acts on none of them.
  const held = await f.finish("--dry-run");
  expect([held.state, held.headline, f.at.closed]).toEqual(["refused", kept.headline, []]);
  f.at.shell = [{ pid: 1 }];
  expect((await f.finish("--dry-run")).state).toBe("planned"); expect([existsSync(f.path), existsSync(f.dir), f.at.closed]).toEqual([true, true, []]);
  // Its branch stays, asked or not: nothing says a branch of that name now is the one launch made.
  const r = await f.finish("--delete-branch");
  expect([r.state, existsSync(f.path), existsSync(f.dir), f.at.closed, r.branch, f.git(f.repo, "branch", "--list", "piece-i").trim()]).toEqual(["removed", false, false, ["w5"], { name: "piece-i", deleted: false }, "piece-i"]);
  expect(r.next.map((n) => n.why).join(" ")).toContain("Delete branch piece-i yourself");
});

test("the workspace left on an emptied worktree is closed only when it is shown to be the one left, holding a shell and nothing else", async () => {
  // `change` turns what the removal left into something else; nothing of it is closed, and folder and worker stay.
  const refusal = async (branch, change, later = false) => {
    const f = halfRemoved(branch);
    const apply = () => change(f, f.herdr.panes[0]);
    if (later) { f.at.shell = [{ pid: 1 }, { pid: 2 }]; await f.finish(); f.at.shell = [{ pid: 1 }]; apply(); }
    else { const run = f.herdr.run; f.herdr.run = async (a) => { const r = await run(a); if (a[0] === "worktree" && a[1] === "remove") apply(); return r; }; }
    const { finish } = f;
    const r = await finish();
    expect([r.state, existsSync(f.path), existsSync(f.dir), f.at.closed]).toEqual(["refused", true, true, []]);
    return r.headline;
  };
  const elsewhere = (f) => { f.herdr.workspaces = [{ workspace_id: "w8", worktree: { is_linked_worktree: true, checkout_path: f.path, repo_root: "/another/repo" } }]; f.herdr.panes[0].workspace_id = "w8"; };
  expect(await refusal("piece-k", elsewhere)).toContain("workspace w8 is open on");
  expect(await refusal("piece-l", (f, p) => { p.terminal_id = "term_b"; }, true)).toContain("workspace w5 is open on");
  expect(await refusal("piece-m", (f, p) => { p.agent = { agent: "claude", agent_status: "idle", state_change_seq: 9 }; p.terminal_id = "term_a"; })).toContain("herdr reads an agent as idle in w5:p2");
  // Another worker launched into that folder, whose terminal is elsewhere, would be left running with its record gone.
  expect(await refusal("piece-n", (f) => { paneWorker({ name: "w2", pane: "w7:p1", terminal: "term_c", cwd: f.path }); f.herdr.panes.push({ pane_id: "w7:p1", terminal_id: "term_c", workspace_id: "w7", agent: { agent: "claude", agent_status: "working", state_change_seq: 3 } }); }, true)).toContain("a worker's pane, w7:p1, is not in the workspace of");
});

// Windows, 2026-12-17: herdr ends the agent as it removes the worktree, and lists it as idle until its process is gone.
test("an agent herdr still lists right after its own removal is looked at again; one still there at the end keeps the folder, and the output says what went", async () => {
  const lingering = (branch, looks) => {
    const f = halfRemoved(branch), run = f.herdr.run; let left = -1;
    f.herdr.run = async (a) => {
      if (a[0] === "pane" && a[1] === "list" && left > 0 && --left === 0) delete f.herdr.panes[0].agent;
      const agent = f.herdr.panes[0]?.agent, r = await run(a);
      if (a[0] === "worktree" && a[1] === "remove") { f.herdr.panes[0].agent = agent; left = looks; }
      return r;
    };
    return { ...f, finish: () => cleanup(["--worker", "w1"], { run: f.herdr.run, env: ENV, settleMs: looks === Infinity ? 200 : 5000 }) };
  };
  const f = lingering("piece-r", 3), r = await f.finish();
  expect([r.state, existsSync(f.path), existsSync(f.dir), f.at.closed]).toEqual(["removed", false, false, ["w5"]]);
  const g = lingering("piece-s", Infinity), kept = await g.finish();
  expect([kept.state, existsSync(g.path), existsSync(g.dir), g.at.closed]).toEqual(["refused", true, true, []]);
  expect(kept.headline).toContain("herdr reads an agent as idle in w5:p2");
  expect(kept.steps).toContainEqual(expect.objectContaining({ step: "remove", ok: false, detail: `herdr answered the removal with an error (herdr_refused), yet git no longer lists ${g.path}` }));
});

test("an agent that comes into the leftover workspace while cleanup asks what runs in its panes keeps the workspace and the folder", async () => {
  const f = halfRemoved("piece-u"), run = f.herdr.run; let asked = 0;
  f.herdr.run = async (a) => {
    const r = await run(a);
    if (a[0] === "pane" && a[1] === "process-info" && !readdirSync(f.path).length && !asked++) f.herdr.panes.push({ pane_id: "w5:p9", terminal_id: "term_new", workspace_id: "w5", agent: { agent: "claude", agent_status: "working", state_change_seq: 1 } });
    return r;
  };
  const r = await cleanup(["--worker", "w1"], { run: f.herdr.run, env: ENV, settleMs: 200 });
  expect([asked > 0, r.state, f.at.closed, existsSync(f.path), existsSync(f.dir)]).toEqual([true, "refused", [], true, true]);
  // The deadline holds: with no time left there is no second look.
  const g = halfRemoved("piece-v"), runG = g.herdr.run; let looks = 0;
  g.at.shell = [{ pid: 1 }, { pid: 2 }];
  g.herdr.run = async (a) => { if (a[0] === "workspace" && a[1] === "list" && !readdirSync(g.path).length) { looks++; g.at.shell = looks > 1 ? [{ pid: 1 }] : g.at.shell; } return runG(a); };
  const late = await cleanup(["--worker", "w1"], { run: g.herdr.run, env: ENV, settleMs: 40 });
  expect([late.state, looks, existsSync(g.path)]).toEqual(["refused", 1, true]);
});

test("a cleanup that closes the leftover workspace and is then refused says it closed it, and how to finish", async () => {
  const f = halfRemoved("piece-o"), run = f.herdr.run;
  f.herdr.run = async (a) => { const r = await run(a); if (a[0] === "workspace" && a[1] === "close") writeFileSync(join(f.path, "new.txt"), "x"); return r; };
  const r = await cleanup(["--worker", "w1"], { run: f.herdr.run, env: ENV, settleMs: 200 });
  expect([r.state, existsSync(join(f.path, "new.txt")), existsSync(f.dir)]).toEqual(["refused", true, true]);
  expect(r.steps.find((s) => s.step === "workspace")?.detail).toBe(`Closed workspace w5, which herdr had left open on ${f.path}`);
  expect(commands(r)).toContain("routr cleanup --worker w1");
  // So does one that fails there: its lock taken over while herdr closed the workspace.
  const g = halfRemoved("piece-p"), runG = g.herdr.run;
  let lost = false;
  g.herdr.run = async (a) => { const x = await runG(a); if (a[0] === "workspace" && a[1] === "close") { rmSync(`${g.dir}.lock`); lost = true; } return x; };
  const failed = await cleanup(["--worker", "w1"], { run: g.herdr.run, env: ENV, settleMs: 200 });
  expect([lost, failed.ok, existsSync(g.path), failed.steps.some((s) => s.step === "workspace")]).toEqual([true, false, true, true]);
});

test("a pane list that does not say which workspace a pane is in closes nothing", async () => {
  const f = halfRemoved("piece-q"), run = f.herdr.run;
  f.herdr.run = async (a) => { const r = await run(a); return a[0] === "pane" && a[1] === "list" && existsSync(f.path) && !readdirSync(f.path).length ? herdrOK({ panes: [{ pane_id: "w5:p4", terminal_id: "term_z", agent_status: "working" }] }) : r; };
  const r = await cleanup(["--worker", "w1"], { run: f.herdr.run, env: ENV, settleMs: 200 });
  expect([r.state, f.at.closed, existsSync(f.path), existsSync(f.dir)]).toEqual(["refused", [], true, true]);
  expect(r.headline).toContain("herdr did not list its panes");
});

test("a removal left part-way with something still in the folder keeps the folder, its workspace and the worker, and says what is there", async () => {
  const f = halfRemoved("piece-j", { left: "locked.db" });
  const r = await f.finish();
  expect([r.state, existsSync(join(f.path, "locked.db")), existsSync(f.dir), f.at.closed]).toEqual(["refused", true, true, []]);
  expect(r.headline).toBe(`routr: kept w1: git no longer lists the worktree at ${f.path}, but could not remove everything in its folder (1 left)`);
  // Another folder at that path, empty or not, is not the one launch made.
  rmSync(f.path, { recursive: true }); mkdirSync(join(f.path, "..", "spacer")); mkdirSync(f.path);
  expect([(await f.finish()).state, existsSync(f.path)]).toEqual(["refused", true]);
});

test("a worktree worker in a pane routr did not open, outside its worktree's workspace, keeps its worktree: nothing is removed from under it", async () => {
  const tree = realpathSync(scratch("named-tree"));
  const { dir } = paneWorker({ opened: false, pane: "w1:p7", cwd: tree, worktree: { branch: "piece-d", path: tree, source: "/repo", folder: folderId(tree) } });
  const herdr = herdrSim([{ pane_id: "w1:p7", terminal_id: "term_a", workspace_id: "w1", agent: { agent: "claude", agent_status: "idle", state_change_seq: 2 } }]);
  herdr.workspaces = [{ workspace_id: "w5", worktree: { is_linked_worktree: true, checkout_path: tree, repo_root: "/repo" } }];
  const kept = await cleanup(["--worker", "w1"], { run: herdr.run, env: ENV });
  expect([kept.state, existsSync(tree), existsSync(dir)]).toEqual(["refused", true, true]);
  expect(kept.headline).toBe("routr: kept w1: w1's pane, w1:p7, is outside its worktree's workspace and routr did not open it, so removing the worktree would leave it running");
  expect(commands(kept)).toContain("herdr pane close w1:p7");
  expect(herdr.words().some((w) => ["pane close", "worktree remove", "worktree list"].includes(w))).toBe(false);
  // herdr not saying which workspace a pane is in is not knowing it goes with the worktree.
  const quiet = herdrSim([{ pane_id: "w1:p7", terminal_id: "term_a", workspace_id: "w1", agent: { agent: "claude", agent_status: "idle", state_change_seq: 2 } }]), run = quiet.run;
  quiet.run = async (a) => (a[0] === "workspace" ? null : run(a));
  expect((await cleanup(["--worker", "w1"], { run: quiet.run, env: ENV })).headline).toBe("routr: kept w1: herdr did not say which workspace pane w1:p7 is in, so whether it goes with w1's worktree is not known");
});

test("cleanup of a worktree by its branch checks where its pane worker's terminal is too, and forgets only a worker that went with it", async () => {
  const git = (cwd, ...a) => { const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...a], { cwd }); if (r.exitCode) throw new Error(r.stderr.toString()); return r.stdout.toString().trim(); };
  const repo = realpathSync(scratch("pane-repo")), path = join(realpathSync(scratch("pane-trees")), "piece-e");
  git(repo, "init", "-q", "-b", "main"); git(repo, "commit", "-q", "--allow-empty", "-m", "one"); git(repo, "worktree", "add", "-q", "-b", "piece-e", path);
  const worker = paneWorker({ pane: "w5:p2", cwd: path, worktree: { branch: "piece-e", path, source: repo, folder: folderId(path) } });
  const { dir } = worker, { row, ledger, run } = linkedRow(worker);
  // The worker's terminal was moved to the lead's workspace, and the worktree's own workspace is closed.
  const herdr = herdrSim([{ pane_id: "w1:p7", terminal_id: "term_a", workspace_id: "w1", agent: { agent: "claude", agent_status: "idle", state_change_seq: 2 } }]);
  herdr.worktrees = { source: { source_checkout_path: repo }, worktrees: [{ branch: "main", path: repo, is_linked_worktree: false }, { branch: "piece-e", path, is_linked_worktree: true }] };
  // A file `launch --copy` would have brought in, unchanged: a refusal for the worker's pane comes before it is touched,
  // and before a dry run says the worktree would go.
  writeFileSync(join(repo, "copied.env"), "A=1"); writeFileSync(join(path, "copied.env"), "A=1");
  expect((await cleanup(["--cwd", repo, "--worktree", "piece-e", "--dry-run"], { run: herdr.run, env: ENV })).state).toBe("refused");
  const kept = await cleanup(["--cwd", repo, "--worktree", "piece-e"], { run: herdr.run, env: ENV });
  expect([kept.state, existsSync(path), existsSync(dir), existsSync(join(path, "copied.env"))]).toEqual(["refused", true, true, true]);
  expect(kept.headline).toContain("a worker's pane, w1:p7, is not in the workspace of");
  expect(commands(kept)).toContain("herdr pane close w1:p7");
  expect(read(ledger)).toEqual([row]);
  const unknown = await cleanup(["--cwd", repo, "--worktree", "piece-e"], { run: herdr.run, env: { HERDR_ENV: "1" } });
  expect([unknown.state, existsSync(dir), existsSync(path)]).toEqual(["refused", true, true]);
  expect(unknown.headline).toContain("session");
  expect(unknown.next[0].why).toContain("worker's herdr session");
  const recordFile = join(dir, "worker.json");
  for (const patch of [{ herdr_socket: "/invalid\0socket" }, { herdr_socket: [] }, { herdr_socket: " " }, ...[undefined, [], " ", "bad id"].map((pane_terminal) => ({ pane_terminal }))]) {
    writeFileSync(recordFile, JSON.stringify({ ...worker.record, ...patch }));
    const invalid = await cleanup(["--cwd", repo, "--worktree", "piece-e"], { run: herdr.run, env: ENV });
    expect([invalid.state, existsSync(dir), existsSync(path)]).toEqual(["refused", true, true]);
    expect(invalid.headline).toContain("terminal");
    expect(commands(invalid)).toContain("routr workers --name w1");
  }
  writeFileSync(recordFile, JSON.stringify(worker.record));
  // A terminal can change while cleanup is awaiting the pane lookup, even under the same worker id.
  herdr.panes = [];
  let changed = false;
  const moved = await cleanup(["--cwd", repo, "--worktree", "piece-e"], { env: ENV, run: async (args) => {
    const response = await herdr.run(args);
    if (args[0] === "pane" && args[1] === "list" && !changed) {
      changed = true;
      writeFileSync(recordFile, JSON.stringify({ ...worker.record, pane_terminal: "term_b" }));
    }
    return response;
  } });
  expect([changed, moved.state, existsSync(dir), existsSync(path)]).toEqual([true, "refused", true, true]);
  writeFileSync(recordFile, JSON.stringify(worker.record));
  // Its pane closed by the lead: the worktree goes, and the worker's record with it.
  herdr.panes = [];
  const done = await cleanup(["--cwd", repo, "--worktree", "piece-e"], { run: herdr.run, env: ENV });
  expect([done.state, existsSync(path), existsSync(dir)]).toEqual(["removed", false, false]);
  expect(read(ledger)).toHaveLength(2);
  expect(run().observed.end).toBe("cleaned_up");
});

test("herdr reports both names of the Grok Build agent under the grok subscription", () => {
  for (const [agent, kind] of [["grok", "grok"], ["cursor", "grok"], ["unknown-app", "another agent"], [null, "another agent"]]) {
    const raw = herdrOK({ agent: { agent, agent_status: "idle" } });
    expect(herdrResult(["agent", "get", "w1:p2"], raw).data.result.agent).toEqual({ agent: kind, agent_status: "idle" });
  }
});

test("a missing harness kind cannot strand the record of a pane cleanup closed", async () => {
  const mine = paneWorker(), herdr = herdrSim(), path = join(mine.dir, "worker.json"), observed = linkedRow(mine);
  const record = JSON.parse(readFileSync(path, "utf8"));
  delete record.kind;
  writeFileSync(path, JSON.stringify(record));
  herdr.set("idle");
  const off = process.env.ROUTR_NO_USED_READ;
  try {
    delete process.env.ROUTR_NO_USED_READ;
    const closed = await cleanup(["--pane", "w1:p2"], { run: herdr.run, env: ENV });
    expect([closed.state, existsSync(mine.dir)]).toEqual(["closed", false]);
    expect(observed.run().observed.used).toEqual({ missing: "no_reader" });
  } finally { if (off === undefined) delete process.env.ROUTR_NO_USED_READ; else process.env.ROUTR_NO_USED_READ = off; }
});

for (const swapAt of [2, 3, 4]) test(`ownership read ${swapAt} protects replacements before and after workspace closure`, async () => {
  const f = halfRemoved("piece-last"), read = fs.readdirSync;
  let swapped = false, reads = 0;
  const spy = spyOn(fs, "readdirSync").mockImplementation((path, ...args) => {
    const entries = read(path, ...args);
    if (path === f.path && f.herdr.worktrees.worktrees.length === 1 && ++reads === swapAt) {
      swapped = true;
      renameSync(path, path + "-old");
      mkdirSync(path);
    }
    return entries;
  });
  try {
    const r = await f.finish();
    expect(swapped).toBe(true);
    expect(f.at.closed).toEqual(swapAt === 2 ? [] : ["w5"]);
    expect([r.state, existsSync(f.path), existsSync(f.dir)]).toEqual(["refused", true, true]);
    expect(r.headline).toContain("changed while cleanup");
  } finally { spy.mockRestore(); }
});

test("a wrong-typed opened flag never authorizes a pane close", async () => {
  const { dir, record } = paneWorker(), herdr = herdrSim();
  herdr.set("idle");
  writeFileSync(join(dir, "worker.json"), JSON.stringify({ ...record, pane_opened: "false" }));
  const kept = await cleanup(["--worker", "w1"], { run: herdr.run, env: ENV });
  expect([kept.state, herdr.panes.length, existsSync(dir)]).toEqual(["refused", 1, true]);
});

test("no unreadable workspace list hides the only pane of a worktree", async () => {
  const herdr = herdrSim();
  herdr.set("idle");
  herdr.workspaces = [{ workspace_id: "w1", worktree: { is_linked_worktree: true, checkout_path: "/work" } }, null];
  const kept = await cleanup(["--pane", "w1:p2"], { run: herdr.run, env: ENV });
  expect([kept.state, herdr.panes.length]).toEqual(["refused", 1]);
  expect(kept.unavailable).toMatchObject([{ part: "pane", pane: "w1:p2", code: "unreadable" }]);
});

test("pane ownership needs a pane and a terminal before cleanup acts", async () => {
  const { dir, record } = paneWorker(), herdr = herdrSim();
  herdr.set("idle");
  for (const field of ["pane", "pane_terminal", "herdr_socket"]) for (const value of field === "herdr_socket" ? ["", " "] : [undefined, "", " "]) {
    writeFileSync(join(dir, "worker.json"), JSON.stringify({ ...record, [field]: value }));
    const kept = await cleanup(["--worker", "w1"], { run: herdr.run, env: ENV });
    expect([kept.state, herdr.panes.length, existsSync(dir)]).toEqual(["refused", 1, true]);
  }
});

test("nullable legacy pane fields remain readable without permission to close a reused pane", async () => {
  const { dir, record } = paneWorker(), herdr = herdrSim();
  herdr.set("idle");
  writeFileSync(join(dir, "worker.json"), JSON.stringify({ ...record, pane_opened: null, pane_session: null, herdr_socket: null }));
  const result = await cleanup(["--worker", "w1"], { run: herdr.run, env: ENV });
  expect([result.state, herdr.panes.length, existsSync(dir)]).toEqual(["removed", 1, false]);
});

test("a pane needs a matching workspace before cleanup may close it", async () => {
  for (const listed of [[], [{ workspace_id: "w2" }], [{ workspace_id: "w1", worktree: { checkout_path: process.cwd() } }]]) {
    const herdr = herdrSim();
    herdr.set("idle");
    herdr.workspaces = listed;
    const result = await cleanup(["--pane", "w1:p2"], { run: herdr.run, env: ENV });
    expect([result.state, herdr.panes.length]).toEqual(["refused", 1]);
    expect(result.unavailable).toMatchObject([{ part: "pane", pane: "w1:p2", code: "unreadable" }]);
  }
});

test("a stop rechecks ownership fields after looking at the live pane", async () => {
  const { dir, record } = paneWorker(), herdr = herdrSim(), run = herdr.run;
  herdr.set("working");
  herdr.run = async (args) => {
    const result = await run(args);
    writeFileSync(join(dir, "worker.json"), JSON.stringify({ ...record, pane_opened: "false" }));
    return result;
  };
  const stopped = await stopCommand(["--name", "w1"], opts(herdr));
  expect([stopped.ok, herdr.panes.length]).toEqual([false, 1]);
  expect(stopped.headline).toContain("malformed");
  writeFileSync(join(dir, "worker.json"), JSON.stringify(record));
  const changed = await stopCommand(["--name", "w1"], opts({ ...herdr, run: async (args) => {
    const result = await run(args);
    writeFileSync(join(dir, "worker.json"), JSON.stringify({ ...record, pane_opened: false }));
    return result;
  } }));
  expect([changed.ok, herdr.panes.length]).toEqual([false, 1]);
  expect(stopped.next[0].why).toContain("Inspect");
  writeFileSync(join(dir, "worker.json"), JSON.stringify(record));
  const sent = await sendCommand(["--name", "w1", "--kind", "other", "--task", "test"], opts(herdr));
  expect(sent.ok).toBe(false);
  expect(sent.next[0].why).toContain("Inspect");
  expect(herdr.words()).not.toContain("agent prompt");
});

test("a pane that moves or becomes the worktree's only pane during cleanup stays open", async () => {
  for (const move of [true, false]) {
    const herdr = herdrSim(), run = herdr.run;
    herdr.set("idle");
    herdr.workspaces = [{ workspace_id: "w1", worktree: { is_linked_worktree: true, checkout_path: process.env.HOME } }];
    herdr.panes.push({ pane_id: "w1:p3", terminal_id: "term_b" });
    herdr.run = async (a) => {
      const result = await run(a);
      if (a[0] === "workspace") {
        if (move) herdr.panes[0].workspace_id = "w2";
        else herdr.panes.pop();
      }
      return result;
    };
    const result = await cleanup(["--pane", "w1:p2"], { run: herdr.run, env: ENV });
    expect(result.state).toBe("refused");
    expect(herdr.words()).not.toContain("pane close");
  }
});

test("a disappearing pane with its terminal elsewhere keeps the worker and its reports", async () => {
  const { dir } = paneWorker(), herdr = herdrSim(), run = herdr.run;
  herdr.set("idle");
  const report = join(dir, "report.md");
  writeFileSync(report, "work");
  herdr.run = async (args) => {
    const result = await run(args);
    if (args[0] === "workspace" && args[1] === "list") herdr.panes[0].pane_id = "w1:p9";
    return result;
  };
  const kept = await cleanup(["--worker", "w1"], { run: herdr.run, env: ENV });
  expect([kept.state, existsSync(report), herdr.panes.length]).toEqual(["refused", true, 1]);
  expect(herdr.words()).not.toContain("pane close");
});

test("cleanup checks the worker record again after the final pane list", async () => {
  for (const pane_opened of ["false", false]) {
    const { dir, record } = paneWorker(), herdr = herdrSim(), run = herdr.run;
    herdr.set("idle");
    herdr.run = async (args) => {
      const result = await run(args);
      if (args[0] === "workspace") writeFileSync(join(dir, "worker.json"), JSON.stringify({ ...record, pane_opened }));
      return result;
    };
    const result = await cleanup(["--worker", "w1"], { run: herdr.run, env: ENV });
    expect([result.state, existsSync(dir), herdr.panes.length]).toEqual(["refused", true, 1]);
    expect(herdr.words()).not.toContain("pane close");
    if (pane_opened === "false") {
      expect(result.headline).toContain("malformed");
      expect(result.next[0].why).toContain("Inspect");
    }
    if (pane_opened === "false") expect((await cleanup(["--worker", "w1"], { run: herdr.run, env: ENV })).next[0].why).toContain("worktree");
  }
});

test("an unnamed terminal cannot prove a worker disappeared", async () => {
  for (const when of ["initial", "workspace"]) {
    const { dir } = paneWorker(), herdr = herdrSim(), run = herdr.run;
    herdr.set("idle");
    const moved = () => { herdr.panes = [{ pane_id: "w1:p9" }]; };
    if (when === "initial") moved();
    herdr.run = async (args) => {
      const result = await run(args);
      if (args[0] === "workspace") moved();
      return result;
    };
    const kept = await cleanup(["--worker", "w1"], { run: herdr.run, env: ENV });
    expect([kept.state, existsSync(dir)]).toEqual(["refused", true]);
  }
});

test("the last shell pane stays when its companion disappears during process inspection", async () => {
  const herdr = herdrSim([{ pane_id: "w1:p2", terminal_id: "term_a" }, { pane_id: "w1:p3", terminal_id: "term_b" }]), run = herdr.run;
  herdr.workspaces = [{ workspace_id: "w1", worktree: { is_linked_worktree: true, checkout_path: process.cwd() } }];
  let checks = 0;
  herdr.run = async (args) => {
    const result = await run(args);
    if (args[1] === "process-info" && ++checks === 2) herdr.panes.pop();
    return result;
  };
  const kept = await cleanup(["--pane", "w1:p2"], { run: herdr.run, env: ENV });
  expect([kept.state, herdr.panes.length]).toEqual(["refused", 1]);
  expect(herdr.words()).not.toContain("pane close");
});

test("an unknown pane harness cannot release a worker name when the pane is gone", async () => {
  const { claimPaneName } = await import("../../src/workers/backends/backend-pane-worker.ts");
  const { dir, record } = paneWorker();
  const file = join(dir, "worker.json"), saved = JSON.stringify({ ...record, kind: "constructor" });
  writeFileSync(file, saved);
  await expect(claimPaneName({ name: "w1" }, { run: herdrSim([]).run, env: ENV, cwd: record.cwd, ran: [] })).rejects.toThrow("exists");
  expect(readFileSync(file, "utf8")).toBe(saved);
});

test("a nonboolean workspace linkage flag cannot rule out a worktree", () => {
  for (const flag of ["true", 0, null]) {
    const worktree = { is_linked_worktree: flag, checkout_path: "relative" };
    expect(herdrResult(["workspace", "list"], herdrOK({ workspaces: [{ workspace_id: "w1", worktree }] })).ok).toBe(false);
  }
});

test("an object identity cannot authorize pane name reuse across reads", async () => {
  const { claimPaneName } = await import("../../src/workers/backends/backend-pane-worker.ts");
  const { dir, record } = paneWorker();
  const file = join(dir, "worker.json"), saved = JSON.stringify({ ...record, id: {} });
  writeFileSync(file, saved);
  await expect(claimPaneName({ name: "w1" }, { run: herdrSim([]).run, env: ENV, cwd: record.cwd, ran: [] })).rejects.toThrow("exists");
  expect(readFileSync(file, "utf8")).toBe(saved);
});

test("a pane record replaced during usage lookup keeps the run folder", async () => {
  const usage = await import("../../src/ledger/used.ts");
  const { dir, record } = paneWorker(), herdr = herdrSim(), file = join(dir, "worker.json");
  herdr.set("idle");
  const changed = JSON.stringify({ ...record, pane_terminal: "term_b" });
  const read = spyOn(usage, "usedBy").mockImplementation(async () => { writeFileSync(file, changed); });
  try {
    expect((await cleanup(["--pane", "w1:p2"], { run: herdr.run, env: ENV })).state).toBe("closed");
    expect(read).toHaveBeenCalledTimes(1);
    expect(readFileSync(file, "utf8")).toBe(changed);
  } finally { read.mockRestore(); }
});

test("pane cleanup needs one identified target workspace even if another lacks worktree details", async () => {
  for (const other of ["w2", "w1"]) {
    const herdr = herdrSim();
    herdr.set("idle");
    herdr.workspaces = [{ workspace_id: "w1" }, { workspace_id: other, worktree: { checkout_path: process.cwd() } }];
    const result = await cleanup(["--pane", "w1:p2"], { run: herdr.run, env: ENV });
    expect([result.state, herdr.panes.length]).toEqual(other === "w2" ? ["closed", 0] : ["refused", 1]);
  }
});

test("a leftover folder moved during the first read on retry keeps the worker and reports", async () => {
  const f = halfRemoved("piece-retry"), read = fs.readdirSync;
  f.at.shell = [{ pid: 1 }, { pid: 2 }];
  expect((await f.finish()).state).toBe("refused");
  f.at.shell = [{ pid: 1 }];
  const spy = spyOn(fs, "readdirSync").mockImplementation((path, ...args) => {
    const entries = read(path, ...args);
    if (path === f.path) renameSync(path, path + "-moved");
    return entries;
  });
  try {
    const result = await f.finish();
    expect([result.state, existsSync(f.path + "-moved"), existsSync(f.dir), f.at.closed]).toEqual(["refused", true, true, []]);
    expect(result.headline).toContain("changed while cleanup");
  } finally { spy.mockRestore(); }
});
