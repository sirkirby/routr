import { expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ADAPTERS, codexReader, readEvent } from "../../src/workers/backends/headless-adapters.ts";
import { EventEmitter } from "node:events";
import { Writable } from "node:stream";
import { isLaunchId } from "../../src/launch/launch-identity.ts";
import { read as ledgerRows, runOfLaunch } from "../../src/ledger/ledger.ts";
import { OBSERVED_FILE, rowLink } from "../../src/ledger/observed.ts";
import { until, BRIEF, SENT, written, world, noBriefInFiles, rpcs } from "./headless-fixture.mjs";

test("a headless Claude worker: launch, a message mid-turn, wait, a follow-up that resumes its session, stop and cleanup", async () => {
  const w = world(), file = w.task(`${BRIEF} HOLD`), ledger = join(w.home, "trial.jsonl");
  const l = w.launch("w1", file, ["--ledger", ledger]);
  expect([l.ok, l.state, l.headline]).toEqual([true, "prompted", "routr: w1 (claude) took its task, running headless; advised standard → chose standard"]);
  expect(l.worker).toEqual({ name: "w1", backend: "headless", run: w.runDir("w1"), session: "11111111-2222-3333-4444-555555555555" });
  // Its answer, record template and ledger row share the launch id.
  expect(isLaunchId(l.launch_id)).toBe(true);
  expect(l.next.find((n) => n.template?.startsWith("routr record")).template).toContain(`--launch ${l.launch_id}`);
  expect(ledgerRows(ledger).map((h) => [h.launch_id, h.run_id, h.observed.backend, h.observed.name])).toEqual([[l.launch_id, l.run_id, "headless", "w1"]]);
  expect(rowLink(l.worker.run)).toEqual({ launch_id: l.launch_id, run_id: l.run_id, ledger });
  expect(l.start.argv.slice(0, 6)).toEqual(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"]);
  expect(l.next.map((n) => n.argv ?? n.template)).toEqual([["routr", "wait", "--name", "w1"], expect.stringContaining("routr record --launch"), ["routr", "cleanup", "--worker", "w1"]]);
  // The turn is held open: the message goes into it, and a short wait times out with it still running.
  const s = w.run(["send", "--name", "w1", "--kind", "other", "--task", SENT]);
  expect([s.ok, s.state, s.message.code]).toEqual([true, "delivered", "handed_to_harness"]);
  expect(w.run(["workers"]).workers[0]).toMatchObject({ name: "w1", state: "working", turn: 1, last_tool: "Bash", report: null });
  expect(w.run(["wait", "--timeout", "300ms"])).toMatchObject({ ok: true, state: "running", headline: "routr: still running: w1", next: [{ kind: "run", argv: ["routr", "wait", "--name", "w1"] }] });
  w.release();
  const done = w.run(["wait", "--name", "w1", "--timeout", "20000ms"]);
  expect([done.ok, done.state, done.headline]).toEqual([true, "finished", "routr: w1 finished a turn"]);
  expect(done.workers[0].turns).toEqual([{ turn: 1, outcome: "finished", report: join(w.runDir("w1"), "reports", "turn-1.md"), delivered: 1 }]);
  expect(done.next[0]).toMatchObject({ kind: "do", template: expect.stringContaining("routr check --brief <task-file> --report") });
  expect(readFileSync(done.workers[0].turns[0].report, "utf8")).toContain("turn with 1 mid-turn messages");
  // A wait after that reports nothing twice; an idle worker is not running, and stop says so.
  await w.settled("w1");
  expect(w.run(["wait", "--name", "w1", "--timeout", "2000ms"])).toMatchObject({ ok: true, state: "idle", headline: "routr: nothing running: w1 idle" });
  // A watcher in the background may wait as long as the work: four hours is not refused. It returns at once here, with nothing running.
  expect(w.run(["wait", "--name", "w1", "--timeout", "14400000ms"])).toMatchObject({ ok: true, state: "idle" });
  for (const bad of ["1.5", "soon"]) expect(w.run(["wait", "--name", "w1", "--timeout", bad])).toMatchObject({ ok: false, error: "--timeout takes a whole number with its unit: 250ms, 90s, 50m or 2h" });
  expect(w.run(["wait", "--name", "w1", "--timeout", "-1"])).toMatchObject({ ok: false, error: "--timeout requires a value" });
  expect(w.run(["stop", "--name", "w1"])).toMatchObject({ ok: true, state: "absent" });
  // Idle: a follow-up starts the next holder, which resumes the same session.
  const again = w.run(["send", "--name", "w1", "--kind", "other", "--task-file", w.task(SENT, "more.md")]);
  expect([again.state, again.message?.code, again.error]).toEqual(["resumed", "prompted", undefined]);
  const resumed = readFileSync(join(w.home, "argv.jsonl"), "utf8").trim().split("\n").map((x) => JSON.parse(x)).at(-1);
  expect(resumed.slice(resumed.indexOf("--resume"), resumed.indexOf("--resume") + 2)).toEqual(["--resume", "11111111-2222-3333-4444-555555555555"]);
  expect(w.run(["wait", "--name", "w1", "--timeout", "20000ms"]).workers[0].turns.map((t) => t.turn)).toEqual([2]);
  expect(w.state("w1")).toMatchObject({ gen: 2, turn: 2 });
  // cleanup keeps a running worker; stop ends it through its own process.
  rmSync(w.gate, { force: true });
  const second = w.launch("w2", w.task(`${BRIEF} HOLD`, "slow.md"), ["--ledger", ledger]);
  expect(second.state).toBe("prompted");
  expect(w.run(["cleanup", "--worker", "w2"])).toMatchObject({ ok: false, state: "refused", headline: "routr: kept w2: w2 is still running",
    next: [{ kind: "run", argv: ["routr", "wait", "--name", "w2"] }, { kind: "run", argv: ["routr", "stop", "--name", "w2"] }] });
  expect(ledgerRows(ledger)).toHaveLength(2); // refused cleanup writes nothing
  expect(w.run(["stop", "--name", "w2"])).toMatchObject({ ok: true, state: "stopped", headline: "routr: stopped w2" });
  // A stop notes that it stopped the worker; the row is closed once, when the run folder goes.
  expect(ledgerRows(ledger)).toHaveLength(2);
  const stoppedAt = JSON.parse(readFileSync(join(second.worker.run, OBSERVED_FILE), "utf8").trim().split("\n").at(-1));
  expect(stoppedAt).toMatchObject({ kind: "ended", end: "stopped" });
  const stopped = { end: "stopped", ended_at: stoppedAt.at, turns: [{ at: w.state("w2").turns[0].ended_at, by: "holder" }] };
  expect(w.state("w2")).toMatchObject({ state: "stopped", turns: [expect.objectContaining({ outcome: "stopped" })] });
  expect(w.run(["wait", "--name", "w2", "--timeout", "2000ms"])).toMatchObject({ state: "finished", headline: "routr: w2 stopped" });
  await w.settled("w1");
  expect(w.run(["cleanup", "--worker", "w1", "--dry-run"])).toMatchObject({ ok: true, state: "planned", name: "w1" });
  expect(ledgerRows(ledger)).toHaveLength(2); // dry run writes nothing
  const notes = readFileSync(join(l.worker.run, OBSERVED_FILE), "utf8");
  // One message taken into the running turn, one that resumed the idle session: both are rounds. Headless waits only read turns.
  expect(notes.trim().split("\n").map((line) => JSON.parse(line).kind)).toEqual(["sent", "sent"]);
  expect(notes).not.toContain(SENT);
  const turns = w.state("w1").turns.map((t) => ({ at: t.ended_at, by: "holder" }));
  for (const n of ["w1", "w2"]) expect(w.run(["cleanup", "--worker", n])).toMatchObject({ ok: true, state: "removed", name: n });
  const rows = ledgerRows(ledger);
  expect(rows).toHaveLength(4);
  expect(runOfLaunch(rows, second.launch_id).observed).toMatchObject(stopped);
  expect(runOfLaunch(rows, l.launch_id).observed).toMatchObject({ end: "cleaned_up", sends: [expect.any(String), expect.any(String)], turns });
  for (const text of [BRIEF, SENT, ledger]) expect(readFileSync(ledger, "utf8")).not.toContain(text);
  expect(existsSync(w.runDir("w1"))).toBe(false);
  expect(w.run(["cleanup", "--worker", "w1"])).toMatchObject({ ok: true, state: "absent" });
  expect(w.run(["cleanup", "--worker", "w1", "--cwd", w.work]).error).toBe("--worker takes no --cwd: the worker's run folder says where its worktree is");
}, 90000);

test("a headless Codex worker: its app-server, a message steered into the running turn, wait, a follow-up that resumes its thread", async () => {
  const w = world(), file = w.task(`${BRIEF} HOLD CHILD`);
  const l = w.launch("c1", file, ["--effort", "low"], undefined, "codex");
  expect([l.ok, l.state, l.headline]).toEqual([true, "prompted", "routr: c1 (codex) took its task, running headless; advised standard → chose standard"]);
  expect(l.worker).toEqual({ name: "c1", backend: "headless", run: w.runDir("c1"), session: "0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b" });
  expect(l.start.argv).toEqual(["app-server", "-c", "check_for_update_on_startup=false"]);
  // Its settings go in the protocol: the worker's folder, what --yolo is in a pane, the model, the effort; the brief
  // only as turn input.
  expect(rpcs(w).map((r) => r.method)).toEqual(["initialize", "initialized", "thread/start", "turn/start"]);
  expect(rpcs(w)[2]).toEqual({ method: "thread/start", cwd: l.cwd, model: "gpt-6-luna", approvalPolicy: "never", sandbox: "danger-full-access" });
  expect(rpcs(w)[3]).toEqual({ method: "turn/start", threadId: "0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b", effort: "low" });
  const s = w.run(["send", "--name", "c1", "--kind", "other", "--task", SENT]);
  expect([s.ok, s.state, s.message.code, s.headline]).toEqual([true, "delivered", "accepted", "routr: c1: taken by the running worker (into its running turn, or as its next)"]);
  expect(rpcs(w).at(-1)).toEqual({ method: "turn/steer", threadId: "0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b", expectedTurnId: "turn-1" });
  expect(w.run(["workers"]).workers[0]).toMatchObject({ name: "c1", kind: "codex", state: "working", turn: 1, last_tool: "commandExecution" });
  w.release();
  const done = w.run(["wait", "--name", "c1", "--timeout", "20000ms"]);
  expect(done.workers[0].turns).toEqual([{ turn: 1, outcome: "finished", report: join(w.runDir("c1"), "reports", "turn-1.md"), delivered: 1 }]);
  // The report is the turn's final answer, not its commentary.
  expect(readFileSync(done.workers[0].turns[0].report, "utf8")).toBe("VERDICT: done\nSUMMARY: turn with 1 steered messages");
  await w.settled("c1");
  expect(w.state("c1")).toMatchObject({ state: "idle", harness_pid: null });
  // Idle: a new app-server resumes the thread with the follow-up as its next turn.
  const again = w.run(["send", "--name", "c1", "--kind", "other", "--task", SENT]);
  expect([again.state, again.message?.code]).toEqual(["resumed", "prompted"]);
  expect(rpcs(w).filter((r) => r.method === "thread/resume")).toEqual([{ method: "thread/resume", threadId: "0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b", cwd: l.cwd, model: "gpt-6-luna", approvalPolicy: "never", sandbox: "danger-full-access" }]);
  expect(w.run(["wait", "--name", "c1", "--timeout", "20000ms"]).workers[0].turns).toMatchObject([{ turn: 2, outcome: "finished", delivered: 0 }]);
  await w.settled("c1");
  for (const o of w.outputs) for (const m of ["PRIVATE-BRIEF", "PRIVATE-SEND"]) expect([m, o.includes(m)]).toEqual([m, false]);
  noBriefInFiles(w);
  expect(w.run(["cleanup", "--worker", "c1"])).toMatchObject({ ok: true, state: "removed" });
}, 60000);

test("Codex: a question it asks is declined and the turn goes on; a model it lacks fails the launch", async () => {
  const w = world();
  expect(w.launch("c2", w.task(`${BRIEF} HOLD ASK MCP`), [], undefined, "codex").state).toBe("prompted");
  expect(await until(() => w.state("c2").last_tool === "mcp")).toBe(true);
  // Its question was answered with an error: declined, and the turn went on.
  const answers = join(w.home, "answers.jsonl");
  expect(await until(() => written(answers))).toBe(true);
  expect(readFileSync(answers, "utf8").trim().split("\n").map((x) => JSON.parse(x))).toEqual([{ jsonrpc: "2.0", id: 900, error: { code: -32601, message: "routr does not answer this for a headless worker" } }]);
  w.release();
  w.run(["wait", "--name", "c2", "--timeout", "20000ms"]);
  await w.settled("c2");
  expect(w.state("c2").turns.map((t) => t.outcome)).toEqual(["finished"]);
  const bad = w.run(["launch", "--subscription", "codex", "--name", "c3", "--model", "nosuch", "--task-file", w.task(BRIEF, "b.md"), "--advice", w.advise(w.task(BRIEF, "b.md"))]);
  expect([bad.ok, bad.state, bad.error]).toEqual([false, "failed", "Launch failed after prompt submission: Codex refused the task (harness_refused)"]);
  await w.settled("c3");
  expect(w.state("c3")).toMatchObject({ state: "failed", turns: [expect.objectContaining({ outcome: "failed" })] });
  for (const n of ["c2", "c3"]) w.run(["cleanup", "--worker", n]);
}, 60000);

// One Codex process, driven line by line: what routr writes, and what it makes of the answers.
function codexPipe() {
  const c = new EventEmitter(), sent = [];
  c.stdin = new Writable({ write(chunk, _e, cb) { sent.push(...chunk.toString().trim().split("\n").map((x) => JSON.parse(x))); cb(); } });
  const events = [];
  const h = ADAPTERS.codex.connect(c, { cwd: "/w", model: "m", effort: null, session: null, emit: (e) => events.push(e) });
  const answer = async (result, error) => { await Bun.sleep(5); const q = sent.filter((x) => x.id != null && x.method).at(-1); h.line(JSON.stringify({ jsonrpc: "2.0", id: q.id, ...(error ? { error } : { result }) })); };
  return { c, h, sent, events, answer };
}

test("Codex: steering follows the turn Codex names; a steer once the turn has ended goes in as the next turn; a lost answer is not known, never resent", async () => {
  const { c, h, sent, events, answer } = codexPipe();
  const methods = () => sent.filter((x) => x.method).map((x) => x.method);
  const note = (method, params) => h.line(JSON.stringify({ jsonrpc: "2.0", method, params }));
  const began = h.begin("the task");
  // A message during startup waits for the task's turn, then joins it.
  const early = h.send("early");
  await answer({ userAgent: "x" }); await answer({ thread: { id: "0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b" } }); await answer({ turn: { id: "t1", status: "inProgress" } });
  expect([await began, events]).toEqual([true, [{ session: "0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b" }]]);
  await answer({ turnId: "t1" });
  expect([await early, sent.at(-1).params.expectedTurnId]).toEqual([{ code: "accepted", next: false }, "t1"]);
  // The turn has just ended, and routr has not read that yet: the steer is refused, and the message starts the next turn.
  const late = h.send("late");
  await answer(null, { code: -32600, message: "no active turn to steer" }); await answer({ turn: { id: "t2", status: "inProgress" } });
  expect(await late).toEqual({ code: "accepted", next: true });
  expect(methods()).toEqual(["initialize", "initialized", "thread/start", "turn/start", "turn/steer", "turn/steer", "turn/start"]);
  // Between turns, straight to turn/start; a turn Codex announces before its start is answered is the one steered.
  expect(note("turn/completed", { turn: { id: "t2", status: "completed" } })).toEqual({ result: { failed: false, text: null }, id: "t2" });
  const next = h.send("next");
  await Bun.sleep(5); note("turn/started", { turn: { id: "t3" } }); await answer({ turn: { id: "t3", status: "inProgress" } });
  expect([await next, methods().at(-1)]).toEqual([{ code: "accepted", next: true }, "turn/start"]);
  const steer = h.send("steer"); await answer(null, { code: -32600, message: "expected turn t9, found t3" });
  expect([sent.at(-1).params.expectedTurnId, await steer]).toEqual(["t3", { code: "refused", why: "harness_refused" }]);
  // Handed to it, and it ended before answering: not known whether it took it.
  const lost = h.send("lost"); await Bun.sleep(5); c.emit("close");
  expect(await lost).toEqual({ code: "unknown", why: "no_reply" });
  expect(await h.send("after")).toBe(null); // never written: its input is gone
  // A thread it would not start: refused, and nothing said about a session; a send then is refused too.
  const r = codexPipe(), b = r.h.begin("x");
  await r.answer({ userAgent: "x" }); await r.answer(null, { code: -32600, message: "model not found" });
  expect([await b, r.events, await r.h.send("y")]).toEqual(["refused", [], { code: "refused", why: "not_started" }]);
});

test("a turn the harness starts itself, after a background command ends, is waited on like any other", async () => {
  const w = world();
  expect(w.launch("bg", w.task(`${BRIEF} BACKGROUND MCP`)).state).toBe("prompted");
  const seen = [];
  for (let i = 0; i < 3 && seen.length < 2; i++) seen.push(...w.run(["wait", "--name", "bg", "--timeout", "20000ms"]).workers[0].turns.map((t) => [t.turn, t.outcome]));
  expect(seen).toEqual([[1, "finished"], [2, "finished"]]);
  expect(w.state("bg").last_tool).toBe("mcp");
  await w.settled("bg");
  expect(w.state("bg").state).toBe("idle");
  w.run(["cleanup", "--worker", "bg"]);
}, 60000);

test("a message sent while Claude is exiting is queued, and runs as the next turn on the same session", async () => {
  const w = world({ FAKE_HOLD_EXIT: "1" });
  expect(w.launch("q1", w.task(BRIEF)).state).toBe("prompted");
  expect(w.run(["wait", "--name", "q1", "--timeout", "20000ms"]).workers[0].turns.map((t) => t.turn)).toEqual([1]);
  // Its input is closed and it has not exited yet: the holder keeps the message for the next Claude.
  await until(() => w.state("q1").state === "waiting", 3000);
  expect(w.run(["send", "--name", "q1", "--kind", "other", "--task", `${SENT}\n\nSecond paragraph.\n\nThird.`])).toMatchObject({ ok: true, state: "queued", message: { code: "queued" } });
  w.release(); // the first Claude exits; the holder starts the next on the same session
  const next = w.run(["wait", "--name", "q1", "--timeout", "20000ms"]);
  expect(next.workers[0].turns).toMatchObject([{ turn: 2, outcome: "finished" }]);
  expect(w.state("q1").turns.map((t) => t.outcome)).toEqual(["finished", "finished"]);
  expect(w.state("q1").turns.map((t) => t.delivered)).toEqual([0, 1]);
  await w.settled("q1");
  w.run(["cleanup", "--worker", "q1"]);
}, 60000);

test("Codex's app-server as routr reads it: replies, its own requests, turns, fixed item names, the final answer as the report, another thread's as activity", () => {
  const read = codexReader(), n = (method, params) => read(JSON.stringify({ jsonrpc: "2.0", method, params }));
  expect(read(JSON.stringify({ jsonrpc: "2.0", id: 3, result: { turnId: "t" } }))).toEqual({ reply: { id: 3, result: { turnId: "t" }, error: null } });
  expect(read(JSON.stringify({ jsonrpc: "2.0", id: 7, method: "item/commandExecution/requestApproval", params: {} }))).toEqual({ request: 7 });
  expect(n("turn/started", { turn: { id: "t" } })).toEqual({ turn: true, id: "t" });
  for (const [type, tool] of [["commandExecution", "commandExecution"], ["fileChange", "fileChange"], ["mcpToolCall", "mcp"], ["somethingNew", "other"]]) expect(n("item/started", { item: { type, command: "an argument" } })).toEqual({ tool });
  expect(n("item/started", { item: { type: "agentMessage" } })).toEqual({ activity: true });
  n("item/completed", { item: { type: "agentMessage", phase: "final_answer", text: "the answer" } });
  n("item/completed", { item: { type: "agentMessage", phase: "commentary", text: "more narration" } });
  expect(n("turn/completed", { turn: { id: "t", status: "completed" } })).toEqual({ result: { failed: false, text: "the answer" }, id: "t" });
  // No phase (a model that marks none): its last message. Interrupted or failed: a failed turn.
  n("turn/started", {}); n("item/completed", { item: { type: "agentMessage", text: "one" } }); n("item/completed", { item: { type: "agentMessage", text: "two" } });
  expect(n("turn/completed", { turn: { status: "interrupted" } })).toEqual({ result: { failed: true, text: "two" }, id: null });
  // Commentary and partial answers are never the report: interrupted after them, the turn has none.
  n("turn/started", { turn: { id: "u" } }); n("item/completed", { item: { type: "agentMessage", phase: "commentary", text: "I am looking at the brief" } });
  n("item/completed", { item: { type: "agentMessage", phase: "partial_answer", text: "so far" } });
  expect(n("turn/completed", { turn: { id: "u", status: "interrupted" } })).toEqual({ result: { failed: true, text: null }, id: "u" });
  expect([read("not json"), n("thread/tokenUsage/updated", {})]).toEqual([null, null]);
  // Given no thread, it reads a thread-scoped turn as it reads one without.
  expect(n("turn/started", { threadId: "t", turn: { id: "s" } })).toEqual({ turn: true, id: "s" });
  // Another thread is activity; its requests are still declined and a notification without a thread is read as before.
  const own = codexReader(() => "parent"), o = (method, params) => own(JSON.stringify({ jsonrpc: "2.0", method, params }));
  const message = (threadId, text) => o("item/completed", { threadId, item: { type: "agentMessage", phase: "final_answer", text } });
  message("parent", "parent answer");
  expect(o("turn/started", { threadId: "child", turn: { id: "c" } })).toEqual({ activity: true });
  message("child", "child answer");
  expect(o("turn/completed", { threadId: "child", turn: { id: "c", status: "completed" } })).toEqual({ activity: true });
  expect(own(JSON.stringify({ id: 7, method: "item/tool/requestUserInput", params: { threadId: "child" } }))).toEqual({ request: 7 });
  expect(o("turn/completed", { turn: { id: "p", status: "completed" } })).toEqual({ result: { failed: false, text: "parent answer" }, id: "p" });
});

test("Claude's stream as routr reads it: the session, turns, fixed tool names, background tasks, the turn's end", () => {
  const sid = "a85913d2-fe70-4450-8c5b-4ae162e7a5df";
  expect(readEvent(JSON.stringify({ type: "system", subtype: "init", session_id: sid, cwd: "/x", tools: [] }))).toEqual({ turn: true, session: sid });
  expect(readEvent(JSON.stringify({ type: "system", subtype: "init", session_id: "not an id" }))).toEqual({ turn: true });
  expect(readEvent(JSON.stringify({ type: "system", subtype: "background_tasks_changed", tasks: [{ task_id: "b", description: "a private title" }] }))).toEqual({ tasks: 1 });
  expect(readEvent(JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "rm secret" } }] } }))).toEqual({ tool: "Bash" });
  expect(readEvent(JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "mcp__myco__search" }] } }))).toEqual({ tool: "mcp" });
  expect(readEvent(JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "SomethingNew" }] } }))).toEqual({ tool: "other" });
  expect(readEvent(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "thinking out loud" }] } }))).toEqual({ activity: true });
  expect(readEvent(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "VERDICT: done" }))).toEqual({ result: { failed: false, text: "VERDICT: done" } });
  expect(readEvent(JSON.stringify({ type: "result", is_error: true }))).toEqual({ result: { failed: true, text: null } });
  // A report over 1 MB of UTF-8 is cut there, back to a whole character (here the cut falls inside an é); one under it
  // is kept exactly as written, a replacement character at its end included.
  const long = readEvent(JSON.stringify({ type: "result", result: "x" + "é".repeat(700000) })).result.text;
  expect([Buffer.byteLength(long), long.endsWith("é"), long.includes("\uFFFD")]).toEqual([1024 * 1024 - 1, true, false]);
  expect(readEvent(JSON.stringify({ type: "result", result: "ok\uFFFD" })).result.text).toBe("ok\uFFFD");
  for (const l of ["not json", "null", JSON.stringify({ type: "rate_limit_event" }), JSON.stringify({ type: "system", subtype: "hook_started" })]) expect(readEvent(l)).toBeNull();
});
