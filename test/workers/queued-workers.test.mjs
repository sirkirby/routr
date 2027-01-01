import { expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agyReader, grokReader, kiroReader, readEvent } from "../../src/workers/backends/headless-adapters.ts";
import { until, BRIEF, SENT, written, world, removedOnce, noBriefInFiles, rpcs, repo } from "./headless-fixture.mjs";

test("a headless Antigravity worker: its stream-json mode, a message queued as its next turn, a follow-up that continues its conversation", async () => {
  const w = world(), file = w.task(`${BRIEF} HOLD`);
  const l = w.launch("a1", file, [], undefined, "agy");
  expect([l.ok, l.state, l.headline]).toEqual([true, "prompted", "routr: a1 (agy) took its task, running headless; advised standard → chose standard"]);
  expect(l.worker.session).toBe("a67fd46b-3c80-4ed3-bf70-dc822b03ba83");
  // As in a pane: its permissions, the worker's folder, the model id; the brief only on stdin.
  expect(l.start.argv).toEqual(["--print=", "--input-format", "stream-json", "--output-format", "stream-json", "--dangerously-skip-permissions", "--add-dir", l.cwd, "--model", "gemini-3.8-flash-low"]);
  expect(await until(() => w.state("a1").last_tool === "run_command")).toBe(true);
  // Mid-turn, the holder keeps the message: it runs as turn 2 of the same process, and is counted there.
  const s = w.run(["send", "--name", "a1", "--kind", "other", "--task", SENT]);
  expect([s.ok, s.state, s.message]).toEqual([true, "queued", { code: "queued", why: "next_turn" }]);
  w.release();
  expect(await until(() => w.state("a1").turns?.length === 2 && w.state("a1").turns[1].outcome === "finished")).toBe(true);
  const done = w.run(["wait", "--name", "a1", "--timeout", "20000ms"]);
  expect(done.workers[0].turns.map((t) => [t.turn, t.outcome, t.delivered])).toEqual([[1, "finished", 0], [2, "finished", 1]]);
  expect(readFileSync(done.workers[0].turns[1].report, "utf8")).toBe("VERDICT: done\nSUMMARY: turn 2 of this process");
  await w.settled("a1");
  // Idle: a new process continues the conversation.
  expect(w.run(["send", "--name", "a1", "--kind", "other", "--task", SENT]).state).toBe("resumed");
  const argv = readFileSync(join(w.home, "argv.jsonl"), "utf8").trim().split("\n").map((x) => JSON.parse(x)).filter((x) => x[0] === "agy");
  expect(argv.at(-1).slice(-2)).toEqual(["--conversation", "a67fd46b-3c80-4ed3-bf70-dc822b03ba83"]);
  expect(w.run(["wait", "--name", "a1", "--timeout", "20000ms"]).workers[0].turns).toMatchObject([{ turn: 3, outcome: "finished" }]);
  await w.settled("a1");
  for (const o of w.outputs) for (const m of ["PRIVATE-BRIEF", "PRIVATE-SEND"]) expect([m, o.includes(m)]).toEqual([m, false]);
  noBriefInFiles(w);
  // Two corrections in one turn: two turns of their own, one message each, and its input open until the last has run.
  rmSync(w.gate, { force: true }); rmSync(join(w.home, "eof.jsonl"), { force: true });
  expect(w.launch("a3", w.task(`${BRIEF} HOLD`, "q.md"), [], undefined, "agy").state).toBe("prompted");
  for (const t of [SENT, `${SENT} again`]) expect(w.run(["send", "--name", "a3", "--kind", "other", "--task", t]).state).toBe("queued");
  w.release();
  expect(await until(() => w.state("a3").turns?.length === 3 && w.state("a3").turns.every((t) => t.outcome === "finished"))).toBe(true);
  expect(w.state("a3").turns.map((t) => t.delivered)).toEqual([0, 1, 1]);
  await w.settled("a3");
  expect(readFileSync(join(w.home, "eof.jsonl"), "utf8").trim().split("\n").map((x) => JSON.parse(x))).toEqual([{ turns: 3, busy: false, waiting: 0 }]);
  // A failed turn, and an MCP tool by its fixed name.
  const f = w.launch("a2", w.task(`${BRIEF} FAIL MCP`, "f.md"), [], undefined, "agy");
  expect(f.state).toBe("prompted");
  await w.settled("a2");
  expect(w.state("a2")).toMatchObject({ state: "failed", last_tool: "mcp", turns: [expect.objectContaining({ outcome: "failed" })] });
  // In its own worktree: the folder it is given is the worktree's, as shown. An --effort it would refuse writes nothing.
  repo(w);
  expect(w.launch("a4", w.task(BRIEF, "e.md"), ["--worktree", "work/a4", "--effort", "high"], undefined, "agy").error).toBe("agy encodes effort in --model; omit --effort (agy 1.2.11 refuses one that disagrees with the id)");
  expect(existsSync(w.runDir("a4"))).toBe(false);
  const t = w.launch("a4", w.task(BRIEF, "e.md"), ["--worktree", "work/a4"], undefined, "agy");
  expect(t.state).toBe("prompted");
  const ran = readFileSync(join(w.home, "argv.jsonl"), "utf8").trim().split("\n").map((x) => JSON.parse(x)).filter((x) => x[0] === "agy").at(-1);
  expect([t.start.argv[t.start.argv.indexOf("--add-dir") + 1], ran[ran.indexOf("--add-dir") + 1], t.cwd]).toEqual([t.worktree.path, t.worktree.path, t.worktree.path]);
  await w.settled("a4");
  for (const n of ["a1", "a2", "a3", "a4"]) expect(w.run(["cleanup", "--worker", n]).state).toBe("removed");
}, 60000);

test("Antigravity's stream as routr reads it: the conversation, turns it starts for queued messages, fixed tool names, the response", () => {
  const read = agyReader(), j = (o) => read(JSON.stringify(o));
  expect(j({ event: "init", conversation_id: "a67fd46b-3c80-4ed3-bf70-dc822b03ba83", init: {} })).toEqual({ turn: true, session: "a67fd46b-3c80-4ed3-bf70-dc822b03ba83" });
  expect(j({ event: "step_update", step_update: { step_type: "user_input", state: "DONE" } })).toEqual({ activity: true });
  for (const [name, tool] of [["run_command", "run_command"], ["call_mcp_tool", "mcp"], ["something_new", "other"]]) expect(j({ event: "step_update", step_update: { step_type: "tool", state: "ACTIVE", tool_name: name } })).toEqual({ tool });
  expect(j({ event: "result", result: { status: "SUCCESS", response: "the answer" } })).toEqual({ result: { failed: false, text: "the answer" } });
  // The first step after a result is the next turn: a message it had queued.
  expect(j({ event: "step_update", step_update: { step_type: "user_input", state: "DONE" } })).toEqual({ turn: true, activity: true });
  expect(j({ event: "result", result: { status: "ERROR" } })).toEqual({ result: { failed: true, text: null } });
  expect([read("not json"), j({ event: "something" })]).toEqual([null, null]);
  // A finished turn's usage is kept as a count: its input with what a cache served added. One that is not a count is
  // null, and a turn that did not finish has none, whatever its result holds.
  const usage = { input_tokens: 2442, output_tokens: 26, thinking_tokens: 24, cache_read_tokens: 12115, total_tokens: 2468 };
  expect(j({ event: "result", result: { status: "SUCCESS", response: "ok", usage } }).result).toEqual({ failed: false, text: "ok", used: { input: 14557, cache_read: 12115, output: 26, reasoning: 24 } });
  expect(j({ event: "result", result: { status: "SUCCESS", response: "ok", usage: { ...usage, total_tokens: 1 } } }).result).toEqual({ failed: false, text: "ok", used: null });
  expect(j({ event: "result", result: { status: "ERROR", usage } }).result).toEqual({ failed: true, text: null });
});

test("a headless Kiro worker: its ACP mode, a message held for its next turn, a follow-up that loads its session", async () => {
  const w = world(), file = w.task(`${BRIEF} HOLD ASK`);
  const l = w.launch("k1", file, [], undefined, "kiro");
  expect([l.ok, l.state, l.headline]).toEqual([true, "prompted", "routr: k1 (kiro) took its task, running headless; advised standard → chose standard"]);
  expect([l.worker.session, l.start.argv]).toEqual(["b7cad7ce-3a91-46bd-8a45-3af4a23b39b5", ["acp", "--trust-tools=*", "--model", "auto"]]);
  expect(l.steps.find((s) => s.step === "model")).toMatchObject({ ok: true });
  expect(await until(() => w.state("k1").last_tool === "execute")).toBe(true);
  // Its permission request was declined, and the turn went on.
  expect(await until(() => written(join(w.home, "answers.jsonl")))).toBe(true);
  // Mid-turn, Kiro takes no prompt: the holder keeps the message, and it runs as turn 2, in the same process.
  const s = w.run(["send", "--name", "k1", "--kind", "other", "--task", SENT]);
  expect([s.ok, s.state, s.message, s.headline]).toEqual([true, "queued", { code: "queued", why: "next_turn" }, "routr: k1: queued: it runs as the worker's next turn, once the running one ends"]);
  w.release();
  expect(await until(() => w.state("k1").turns?.length === 2 && w.state("k1").turns[1].outcome === "finished")).toBe(true);
  expect(w.state("k1").turns.map((t) => [t.turn, t.outcome, t.delivered])).toEqual([[1, "finished", 0], [2, "finished", 1]]);
  // Never a second prompt while one ran; the report is the text after its last tool call, not its thoughts.
  expect(rpcs(w).filter((r) => r.method === "session/prompt").map((r) => r.busy)).toEqual([false, false]);
  expect(readFileSync(w.state("k1").turns[1].report, "utf8")).toBe("VERDICT: done\nSUMMARY: kiro turn 2");
  await w.settled("k1");
  // Idle: a new process loads the session; what it replays is not this run's.
  expect(w.run(["send", "--name", "k1", "--kind", "other", "--task", SENT]).state).toBe("resumed");
  expect(w.run(["wait", "--name", "k1", "--timeout", "20000ms"]).workers[0].turns.at(-1)).toMatchObject({ turn: 3, outcome: "finished" });
  expect(rpcs(w).filter((r) => r.method === "session/load")).toEqual([{ method: "session/load", sessionId: "b7cad7ce-3a91-46bd-8a45-3af4a23b39b5", cwd: l.cwd }]);
  expect(readFileSync(w.state("k1").turns[2].report, "utf8")).toBe("VERDICT: done\nSUMMARY: kiro turn 1");
  await w.settled("k1");
  for (const o of w.outputs) for (const m of ["PRIVATE-BRIEF", "PRIVATE-SEND"]) expect([m, o.includes(m)]).toEqual([m, false]);
  noBriefInFiles(w);
  // A model Kiro does not list is refused before anything is written; a failed turn is failed.
  expect(w.launch("k2", w.task(BRIEF, "m.md"), [], undefined, "kiro", "nosuch").error).toStartWith("kiro-cli does not list --model nosuch");
  expect(existsSync(w.runDir("k2"))).toBe(false);
  expect(w.launch("k3", w.task(`${BRIEF} FAIL`, "f.md"), [], undefined, "kiro").state).toBe("prompted");
  await w.settled("k3");
  expect(w.state("k3")).toMatchObject({ state: "failed", turns: [expect.objectContaining({ outcome: "failed", report: expect.any(String) })] });
  for (const n of ["k1", "k3"]) expect(w.run(["cleanup", "--worker", n]).state).toBe("removed");
}, 60000);

test("Kiro: a stop drops the messages it holds and says so; held messages outlive an exit, each its own turn, in order", async () => {
  const w = world(), gate = () => w.release();
  // Stop with two held: nothing more goes in, and stop says how many were dropped.
  expect(w.launch("k4", w.task(`${BRIEF} HOLD`), [], undefined, "kiro").state).toBe("prompted");
  for (const t of ["one", "two"]) expect(w.run(["send", "--name", "k4", "--kind", "other", "--task", `${SENT} TAG-${t}`]).state).toBe("queued");
  const stopped = w.run(["stop", "--name", "k4"]);
  expect([stopped.state, stopped.warnings]).toEqual(["stopped", ["2 queued messages were dropped by the stop and never reached k4: send them again with routr send if they still apply"]]);
  gate(); await w.settled("k4");
  expect(rpcs(w).filter((r) => r.method === "session/prompt").length).toBe(1);
  // Kiro exits mid-turn with two held: a new process loads the session and runs each, in the order sent, counted.
  rmSync(w.gate, { force: true }); rmSync(join(w.home, "rpc.jsonl"), { force: true });
  expect(w.launch("k5", w.task(`${BRIEF} HOLD DIE`, "d.md"), [], undefined, "kiro").state).toBe("prompted");
  for (const t of ["first", "second"]) expect(w.run(["send", "--name", "k5", "--kind", "other", "--task", `${SENT} TAG-${t}`]).state).toBe("queued");
  gate();
  expect(await until(() => w.state("k5").turns?.length === 3 && w.state("k5").turns.every((t) => t.outcome && t.outcome !== "running"), 20000)).toBe(true);
  await w.settled("k5");
  expect(w.state("k5").turns.map((t) => [t.outcome, t.delivered])).toEqual([["no_finish", 0], ["finished", 1], ["finished", 1]]);
  expect(rpcs(w).filter((r) => r.method === "session/prompt").map((r) => r.tag)).toEqual([null, "TAG-first", "TAG-second"]);
  expect(rpcs(w).filter((r) => r.method === "session/load").length).toBe(1);
  for (const n of ["k4", "k5"]) expect(w.run(["cleanup", "--worker", n]).state).toBe("removed");
}, 60000);

test("Kiro's ACP output as routr reads it: replies, its own requests, fixed tool kinds, the text after its last tool call, nothing while a session loads", () => {
  const r = kiroReader(), up = (update) => r.read(JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { update } }));
  expect(r.read(JSON.stringify({ jsonrpc: "2.0", id: 2, result: { stopReason: "end_turn" } }))).toEqual({ reply: { id: 2, result: { stopReason: "end_turn" }, error: null } });
  expect(r.read(JSON.stringify({ jsonrpc: "2.0", id: 9, method: "session/request_permission", params: {} }))).toEqual({ request: 9 });
  expect(up({ sessionUpdate: "agent_message_chunk", content: { text: "I will look." } })).toEqual({ activity: true });
  for (const [kind, tool] of [["execute", "execute"], ["edit", "edit"], ["something_new", "other"]]) expect(up({ sessionUpdate: "tool_call", kind })).toEqual({ tool });
  up({ sessionUpdate: "agent_thought_chunk", content: { text: "thinking" } });
  up({ sessionUpdate: "agent_message_chunk", content: { text: "the " } }); up({ sessionUpdate: "agent_message_chunk", content: { text: "answer" } });
  expect(r.take()).toBe("the answer");
  r.loading(true);
  expect(up({ sessionUpdate: "agent_message_chunk", content: { text: "old" } })).toBe(null);
  r.loading(false);
  expect([r.take(), r.read(JSON.stringify({ jsonrpc: "2.0", method: "_kiro.dev/metadata", params: {} })), r.read("not json")]).toEqual(["", null, null]);
});

test("a headless Grok Build worker resumes queued corrections in order", async () => {
  const w = world();
  const l = w.launch("u1", w.task(`${BRIEF} HOLD TRAIL`), [], undefined, "grok");
  expect([l.ok, l.state, l.headline, l.worker.session]).toEqual([true, "prompted", "routr: u1 (grok) took its task, running headless; advised standard → chose standard", "680aee64-2595-41b4-8d06-f7bfd483dab9"]);
  expect(l.start.argv).toEqual(["-p", "--output-format", "stream-json", "--yolo", "--trust", "--model", "grok-4.7-medium-fast"]);
  expect(await until(() => w.state("u1").last_tool === "shell")).toBe(true);
  // Mid-turn: the holder keeps both messages; each runs as a turn of its own, resuming the session, in order.
  for (const t of ["first", "second"]) {
    const s = w.run(["send", "--name", "u1", "--kind", "other", "--task", `${SENT} TAG-${t}`]);
    expect([s.state, s.headline]).toEqual(["queued", "routr: u1: queued: it runs as the worker's next turn, in a new Grok Build process on the same session"]);
  }
  w.release();
  expect(await until(() => w.state("u1").turns?.length === 3 && w.state("u1").turns.every((t) => t.outcome === "finished"), 20000)).toBe(true);
  await w.settled("u1");
  expect(w.state("u1").turns.map((t) => t.delivered)).toEqual([0, 1, 1]);
  expect(w.state("u1").turns.map((t) => readFileSync(t.report, "utf8"))).toEqual(["VERDICT: done\nSUMMARY: grok none", "VERDICT: done\nSUMMARY: grok TAG-first", "VERDICT: done\nSUMMARY: grok TAG-second"]);
  const runs = readFileSync(join(w.home, "argv.jsonl"), "utf8").trim().split("\n").map((x) => JSON.parse(x)).filter((x) => x[0] === "grok");
  expect(runs.map((x) => x.includes("--resume") ? x[x.indexOf("--resume") + 1] : null)).toEqual([null, "680aee64-2595-41b4-8d06-f7bfd483dab9", "680aee64-2595-41b4-8d06-f7bfd483dab9"]);
  for (const o of w.outputs) for (const m of ["PRIVATE-BRIEF", "PRIVATE-SEND"]) expect([m, o.includes(m)]).toEqual([m, false]);
  noBriefInFiles(w);
  expect(w.run(["workers", "--name", "u1"]).workers[0].harness_group).toBeUndefined();
  expect(w.run(["cleanup", "--worker", "u1"]).state).toBe("removed");
}, 60000);

test("a saved Cursor worker can be listed, waited on, stopped, resumed and cleaned up as Grok Build", async () => {
  const w = world(), name = "old-id";
  const l = w.launch(name, w.task(`${BRIEF} HOLD`), [], undefined, "grok");
  expect(l).toMatchObject({ ok: true, state: "prompted", kind: "grok" });
  const path = join(w.runDir(name), "worker.json");
  // As an older routr wrote it: the harness under its former id, and no subscription (it never had an extra account).
  const saved = JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), kind: "cursor" });
  writeFileSync(path, saved);
  expect(w.run(["workers", "--name", name]).workers).toMatchObject([{ name, kind: "grok" }]);
  expect(w.run(["wait", "--name", name, "--timeout", "0"]).workers).toMatchObject([{ name, kind: "grok" }]);
  expect(w.run(["stop", "--name", name]).state).toBe("stopped");
  expect(await w.settled(name)).toBe(true);
  expect(w.run(["send", "--name", name, "--kind", "other", "--task", `${SENT} TAG-resumed`])).toMatchObject({ ok: true, state: "resumed" });
  const waited = w.run(["wait", "--name", name, "--timeout", "10s"]);
  expect(waited.workers).toMatchObject([{ name, kind: "grok", session: l.worker.session }]);
  expect(w.state(name).turns.at(-1).outcome).toBe("finished");
  expect(readFileSync(w.state(name).turns.at(-1).report, "utf8")).toContain("TAG-resumed");
  expect(readFileSync(path, "utf8")).toBe(saved);
  expect(await removedOnce(w, name)).toBe(true);
}, 60000);

test("Grok's stream as routr reads it: the session, fixed tool names, the last assistant message as the report", () => {
  const read = grokReader(), j = (o) => read(JSON.stringify(o));
  expect(j({ type: "system", subtype: "init", session_id: "680aee64-2595-41b4-8d06-f7bfd483dab9" })).toEqual({ turn: true, session: "680aee64-2595-41b4-8d06-f7bfd483dab9" });
  expect(j({ type: "assistant", message: { content: [{ type: "text", text: "Looking." }] } })).toEqual({ activity: true });
  for (const [k, tool] of [["shellToolCall", "shell"], ["readToolCall", "read"], ["mcpToolCall", "mcp"], ["somethingNewToolCall", "other"]]) expect(j({ type: "tool_call", subtype: "started", tool_call: { [k]: { args: {} }, startedAtMs: "1" } })).toEqual({ tool });
  // Six others were seen under one key, told apart by name; a name routr does not list is not passed on.
  for (const [name, tool] of [["grep", "grep"], ["glob", "glob"], ["search_tool", "search_tool"], ["search_replace", "search_replace"], ["write", "write"], ["Delete", "Delete"], ["acme_private", "other"], [null, "other"]])
    expect(j({ type: "tool_call", subtype: "started", tool_call: { function: { name, arguments: "{}" }, startedAtMs: "1" } })).toEqual({ tool });
  expect(j({ type: "tool_call", subtype: "started" })).toEqual({ tool: "other" });
  j({ type: "assistant", message: { content: [{ type: "text", text: "the answer" }] } });
  expect(j({ type: "result", is_error: false, result: "Looking.the answer" })).toEqual({ result: { failed: false, text: "the answer" } });
  expect(j({ type: "result", is_error: true, result: "only this" })).toEqual({ result: { failed: true, text: "only this" } });
  expect([read("not json"), j({ type: "thinking", subtype: "delta" })]).toEqual([null, null]);
});

test("headless readers ignore malformed content and never coerce a list to a session identifier", () => {
  const id = "12345678-1234-1234-1234-123456789abc";
  for (const read of [readEvent, grokReader()]) {
    expect(read(JSON.stringify({ type: "system", subtype: "init", session_id: [id] }))).toEqual({ turn: true });
    expect(read(JSON.stringify({ type: "assistant", message: { content: { text: "PRIVATE" } } }))).toEqual({ activity: true });
  }
  expect(agyReader()(JSON.stringify({ event: "init", conversation_id: [id] }))).toEqual({ turn: true });
});
