import { afterAll, expect } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { COMMANDS } from "../../src/cli/command-table.ts";
import { CARRIERS } from "../../src/platform/worker-env.ts";
import { cliEnv, CONFIG_ENV, fakeExecutable, LEAD_ENV, SCRIPT } from "../helpers.mjs";

// A worker's socket lives under its home, and macOS caps a socket path at 103 bytes: the test scratch folder under
// macOS's long tmpdir would be refused (path_too_long, tested below). So these homes sit in /tmp there, removed after.
const homes = [];
const shortHome = () => { const h = mkdtempSync(join(process.platform === "darwin" ? "/tmp" : tmpdir(), "rw-")); homes.push(h); return h; };
// Removing every home took over bun's 5 s hook limit on Windows CI (#194's first run), so the hook gets a minute.
afterAll(() => { for (const h of homes) rmSync(h, { recursive: true, force: true }); }, 60000);
const POSIX = process.platform !== "win32";
// What the check saw when it held, not a second look: a state file being replaced can read empty for a moment on Windows,
// and asking again then failed a test whose condition had held (seen in CI on e123e50).
const until = async (ok, ms = 10000) => { for (let t = 0; t < ms; t += 50) { if (ok()) return true; await Bun.sleep(50); } return Boolean(ok()); };

// Claude Code's stream-json, as measured: init (with the session), tool_use, background_tasks_changed, result; a
// message on stdin mid-turn joins the running turn; with stdin closed it exits once no background task runs, and a
// background task's end starts a turn of its own. Words in the brief pick a behaviour: HOLD keeps the turn open until
// the test writes the gate file, FAIL ends it with an error, CRASH exits before any event, BACKGROUND leaves a task
// running, MCP uses an MCP tool, LINGER leaves a process in Claude's group that ignores SIGTERM.
const FAKE_CLAUDE = `
const fs = require("node:fs");
const a = process.argv.slice(2);
if (a[0] === "auth") { console.log('{"loggedIn": true, "authMethod": "claude.ai"}'); process.exit(0); }
if (!a.includes("--input-format")) process.exit(0); // any other read (usage) finds nothing
if (process.env.FAKE_ARGV) fs.appendFileSync(process.env.FAKE_ARGV, JSON.stringify(a) + "\\n");
const sid = a.includes("--resume") ? a[a.indexOf("--resume") + 1] :
  a.includes("--session-id") && !process.env.FAKE_WRONG_SESSION ? a[a.indexOf("--session-id") + 1] : "11111111-2222-3333-4444-555555555555";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
let buf = "", busy = false, tasks = 0, ended = false, mcp = false; const mid = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function turn(text) {
  if (text.includes("CRASH")) process.exit(3);
  busy = true; mcp ||= text.includes("MCP"); out({ type: "system", subtype: "init", session_id: sid });
  out({ type: "assistant", message: { content: [{ type: "tool_use", name: mcp ? "mcp__srv__tool" : "Bash", input: { command: "an argument" } }] } });
  if (text.includes("LINGER")) { const { spawn } = require("node:child_process"); spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); require('fs').writeFileSync(process.env.FAKE_LINGER, String(process.pid)); setInterval(() => {}, 1000)"], { stdio: "ignore" }).unref(); }
  if (text.includes("HOLD")) for (let i = 0; i < 400 && !fs.existsSync(process.env.FAKE_GATE); i++) await sleep(50);
  if (text.includes("BACKGROUND")) { tasks = 1; out({ type: "system", subtype: "background_tasks_changed", tasks: [{ task_id: "t" }] }); }
  out({ type: "result", subtype: "success", is_error: text.includes("FAIL"), result: "VERDICT: done\\nSUMMARY: turn with " + mid.length + " mid-turn messages" });
  busy = false;
  if (text.includes("BACKGROUND")) { await sleep(500); tasks = 0; out({ type: "system", subtype: "background_tasks_changed", tasks: [] }); await turn("the background task ended"); }
  if (ended && !tasks) leave();
}
process.stdin.on("data", async (d) => { buf += d; let i; while ((i = buf.indexOf("\\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); const t = JSON.parse(l).message.content; if (busy) mid.push(t); else await turn(t); } });
// FAKE_HOLD_EXIT: once its input closes, it stays until the test writes the gate file (a Claude slow to exit).
const leave = async () => { if (process.env.FAKE_HOLD_EXIT) for (let i = 0; i < 400 && !fs.existsSync(process.env.FAKE_EXIT_GATE ?? process.env.FAKE_GATE); i++) await sleep(50); process.exit(0); };
process.stdin.on("end", () => { ended = true; if (!busy && !tasks) leave(); });
`;
// Codex's app-server, as measured (p38): initialize, thread/start or thread/resume, turn/start answered at once and then
// turn/started, items, agentMessage phases, turn/completed; turn/steer joins the running turn and is refused once it has
// ended; closing its input ends it. It writes each request's method and settings, never its text, to FAKE_RPC, and a
// client's answer to a request of its own to FAKE_ANSWERS. Words in the text: HOLD, FAIL, CRASH, MCP as above; ASK sends
// a question request first; CHILD sends another thread's turn/completed mid-turn; the model "nosuch" is refused.
const FAKE_CODEX = `
const fs = require("node:fs");
const a = process.argv.slice(2);
if (a[0] === "login") { console.error("Logged in using ChatGPT"); process.exit(0); }
if (a[0] !== "app-server") process.exit(0);
if (process.env.FAKE_ARGV) fs.appendFileSync(process.env.FAKE_ARGV, JSON.stringify(["codex", ...a]) + "\\n");
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\\n");
const log = (m, p) => process.env.FAKE_RPC && fs.appendFileSync(process.env.FAKE_RPC, JSON.stringify({ method: m, ...Object.fromEntries(Object.entries(p ?? {}).filter(([k]) => k !== "input")) }) + "\\n");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let thread = null, turn = null, n = 0, steered = 0, buf = "", busy = false, ended = false, nextSteer = null;
async function run(id, text) {
  if (text.includes("CRASH")) process.exit(3);
  busy = true; turn = "turn-" + (++n); steered = 0;
  const reply = { id, result: { turn: { id: turn, items: [], status: "inProgress" } } };
  out(reply);
  out({ method: "turn/started", params: { threadId: thread, turn: { id: turn, items: [], status: "inProgress" } } });
  out({ method: "item/started", params: { threadId: thread, turnId: turn, startedAtMs: 0, item: { type: text.includes("MCP") ? "mcpToolCall" : "commandExecution", id: "c", command: "an argument" } } });
  if (text.includes("CHILD")) out({ method: "turn/completed", params: { threadId: "child", turn: { id: "child-turn", status: "completed" } } });
  if (text.includes("ASK")) out({ id: 900, method: "item/tool/requestUserInput", params: { threadId: thread, turnId: turn, questions: [] } });
  if (text.includes("HOLD")) for (let i = 0; i < 400 && !nextSteer && !fs.existsSync(process.env.FAKE_GATE); i++) await sleep(50);
  out({ method: "item/completed", params: { threadId: thread, turnId: turn, completedAtMs: 0, item: { type: "agentMessage", id: "m1", phase: "commentary", text: "COMMENTARY-not-the-report" } } });
  out({ method: "item/completed", params: { threadId: thread, turnId: turn, completedAtMs: 0, item: { type: "agentMessage", id: "m2", phase: "final_answer", text: "VERDICT: done\\nSUMMARY: turn with " + steered + " steered messages" } } });
  const t = turn; turn = null; busy = false;
  out({ method: "turn/completed", params: { threadId: thread, turn: { id: t, items: [], status: text.includes("FAIL") ? "failed" : "completed" } } });
  if (nextSteer) { out({ id: nextSteer, error: { code: -32600, message: "no active turn to steer" } }); nextSteer = null; }
  if (ended) process.exit(0);
}
process.stdin.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\\n")) >= 0) { const e = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
  if (e.id != null && !e.method) { if (process.env.FAKE_ANSWERS) fs.appendFileSync(process.env.FAKE_ANSWERS, JSON.stringify(e) + "\\n"); continue; }
  log(e.method, { ...e.params, ...(process.env.FAKE_TRACE_RPC ? { trace: e.trace, worker: a.includes("check_for_update_on_startup=false"), request: e.id != null } : {}) });
  const p = e.params ?? {};
  if (e.method === "initialize") out({ id: e.id, result: { userAgent: "fake" } });
  else if (e.method === "thread/start") { if (p.model === "nosuch") out({ id: e.id, error: { code: -32600, message: "model not found" } }); else { thread = "0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b"; out({ id: e.id, result: { thread: { id: thread } } }); } }
  else if (e.method === "thread/resume") { thread = p.threadId; out({ id: e.id, result: { thread: { id: thread } } }); }
  else if (e.method === "turn/start") run(e.id, p.input[0].text);
  else if (e.method === "turn/steer") { if (process.env.FAKE_STEER_NEXT && turn) { nextSteer = e.id; continue; } if (turn && p.expectedTurnId === turn) { steered++; out({ id: e.id, result: { turnId: turn } }); } else out({ id: e.id, error: { code: -32600, message: "no active turn to steer" } }); }
} });
process.stdin.on("end", () => { ended = true; if (!busy) process.exit(0); });
`;
// Antigravity's stream-json, as measured (p39): init with the conversation, step_update steps (a tool's name), result
// with the response; a line written while a turn runs waits and runs as the next turn in the same process; closing
// stdin ends it once no turn runs. HOLD, FAIL, CRASH, MCP as above. FAKE_AGY_USAGE names a file that holds the
// conversation's running total: a finished turn adds one model call to it and says the total on its result, across
// processes, as measured (p75); a failed turn's result holds zeros. NOUSAGE: that turn's result has none.
const FAKE_AGY = `
const fs = require("node:fs");
const a = process.argv.slice(2);
if (a[0] === "models") { console.log("gemini-3.8-flash-low"); process.exit(0); }
if (!a.includes("--input-format")) process.exit(0);
if (process.env.FAKE_ARGV) fs.appendFileSync(process.env.FAKE_ARGV, JSON.stringify(["agy", ...a]) + "\\n");
const conv = a.includes("--conversation") ? a[a.indexOf("--conversation") + 1] : "a67fd46b-3c80-4ed3-bf70-dc822b03ba83";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let buf = "", busy = false, ended = false, n = 0, inited = false; const waiting = [];
async function turn(text) {
  if (text.includes("CRASH")) process.exit(3);
  busy = true; n++;
  if (!inited) { inited = true; out({ event: "init", conversation_id: conv, init: { model: "m", cwd: process.cwd(), tools: [] } }); }
  out({ event: "step_update", step_update: { conversation_id: conv, step_index: 0, state: "DONE", step_type: "user_input" } });
  out({ event: "step_update", step_update: { conversation_id: conv, step_index: 1, state: "ACTIVE", step_type: "tool", tool_name: text.includes("MCP") ? "call_mcp_tool" : "run_command", tool_info: { command: "an argument" } } });
  if (text.includes("HOLD")) for (let i = 0; i < 400 && !fs.existsSync(process.env.FAKE_GATE); i++) await sleep(50);
  let usage;
  if (process.env.FAKE_AGY_USAGE && !text.includes("NOUSAGE")) {
    const zero = { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 0 };
    let t = zero; try { t = JSON.parse(fs.readFileSync(process.env.FAKE_AGY_USAGE, "utf8")); } catch {}
    if (text.includes("FAIL")) usage = zero;
    else { usage = { input_tokens: t.input_tokens + 100, output_tokens: t.output_tokens + 10, thinking_tokens: t.thinking_tokens + 4, cache_read_tokens: t.cache_read_tokens + 1000, total_tokens: t.total_tokens + 110 }; fs.writeFileSync(process.env.FAKE_AGY_USAGE, JSON.stringify(usage)); }
  }
  out({ event: "result", result: { conversation_id: conv, status: text.includes("FAIL") ? "ERROR" : "SUCCESS", response: "VERDICT: done\\nSUMMARY: turn " + n + " of this process", num_turns: n, ...(usage ? { usage } : {}) } });
  busy = false;
  if (waiting.length) return turn(waiting.shift());
  if (ended) process.exit(0);
}
process.stdin.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\\n")) >= 0) { const e = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); const t = e.message.content; if (busy) waiting.push(t); else turn(t); } });
process.stdin.on("end", () => { if (process.env.FAKE_EOF) fs.appendFileSync(process.env.FAKE_EOF, JSON.stringify({ turns: n, busy, waiting: waiting.length }) + "\\n"); ended = true; if (!busy) process.exit(0); });
`;
// Kiro's ACP mode, as measured (p40): initialize, session/new or session/load (which replays the session's history as
// updates first), session/prompt answered at the turn's end with a stopReason, text in agent_message_chunk updates, a
// second prompt while one runs refused ("Prompt already in progress"); closing stdin ends it. It writes each prompt's
// arrival (never its text) to FAKE_RPC. HOLD, FAIL, CRASH, ASK as above.
const FAKE_KIRO = `
const fs = require("node:fs");
const a = process.argv.slice(2);
if (a[0] === "whoami") { console.log(JSON.stringify({ email: "user@example.com" })); process.exit(0); }
if (a[0] === "chat" && a.includes("--list-models")) { console.log(JSON.stringify({ models: [{ model_id: "auto" }, { model_id: "claude-sonnet-5" }] })); process.exit(0); }
if (a[0] !== "acp") process.exit(0);
if (process.env.FAKE_ARGV) fs.appendFileSync(process.env.FAKE_ARGV, JSON.stringify(["kiro-cli", ...a]) + "\\n");
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\\n");
const log = (o) => process.env.FAKE_RPC && fs.appendFileSync(process.env.FAKE_RPC, JSON.stringify(o) + "\\n");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SID = "b7cad7ce-3a91-46bd-8a45-3af4a23b39b5";
let buf = "", busy = false, ended = false, n = 0;
const up = (update) => out({ method: "session/update", params: { sessionId: SID, update } });
async function prompt(id, text) {
  if (text.includes("CRASH")) process.exit(3);
  busy = true; n++;
  up({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Let me look first." } });
  up({ sessionUpdate: "tool_call", toolCallId: "t" + n, title: "Running: an argument", kind: "execute", rawInput: { command: "an argument" } });
  out({ method: "_kiro.dev/metadata", params: { sessionId: SID, contextUsagePercentage: 1 } });
  if (text.includes("ASK")) out({ id: 900, method: "session/request_permission", params: { sessionId: SID } });
  if (text.includes("HOLD")) for (let i = 0; i < 400 && !fs.existsSync(process.env.FAKE_GATE); i++) await sleep(50);
  if (text.includes("DIE")) process.exit(0);
  up({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "THOUGHT-not-the-report" } });
  for (const part of ["VERDICT: done\\nSUMMARY: kiro ", "turn " + n]) up({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: part } });
  busy = false;
  out({ id, result: { stopReason: text.includes("FAIL") ? "refusal" : "end_turn" } });
  if (ended) process.exit(0);
}
process.stdin.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\\n")) >= 0) { const e = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
  if (e.id != null && !e.method) { if (process.env.FAKE_ANSWERS) fs.appendFileSync(process.env.FAKE_ANSWERS, JSON.stringify(e) + "\\n"); continue; }
  const p = e.params ?? {};
  if (e.method === "initialize") out({ id: e.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
  else if (e.method === "session/new") { log({ method: e.method, cwd: p.cwd, _meta: p._meta }); out({ id: e.id, result: { sessionId: SID, models: { currentModelId: a[a.indexOf("--model") + 1] } } }); }
  else if (e.method === "session/load") { log({ method: e.method, sessionId: p.sessionId, cwd: p.cwd, _meta: p._meta }); up({ sessionUpdate: "user_message_chunk", content: { type: "text", text: "an old prompt" } }); up({ sessionUpdate: "tool_call", toolCallId: "old", kind: "edit" }); up({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "REPLAYED-not-the-report" } }); out({ id: e.id, result: {} }); }
  else if (e.method === "session/prompt") { log({ method: e.method, _meta: p._meta, busy, tag: (p.prompt[0].text.match(/TAG-\\w+/) ?? [null])[0] }); if (busy) out({ id: e.id, error: { code: -32603, message: "Internal error", data: "Prompt already in progress" } }); else prompt(e.id, p.prompt[0].text); }
} });
process.stdin.on("end", () => { ended = true; if (!busy) process.exit(0); });
`;
// Grok's -p stream-json, as measured (p41): it reads its prompt to EOF, then system/init (the session), user,
// assistant messages, tool_call started/completed, and a result whose `result` joins every assistant message; it exits
// after. --resume continues a session.
// HOLD, FAIL as above.
const FAKE_GROK = `
const fs = require("node:fs");
const a = process.argv.slice(2);
if (a.join(" ") === "whoami --format json") { console.log('{"isAuthenticated":true}'); process.exit(0); }
if (a[0] === "models") { console.log("Available models:\\n  * default (default)\\n  - grok-4.7-medium-fast"); process.exit(0); }
if (!a.includes("-p")) process.exit(0);
if (process.env.FAKE_ARGV) fs.appendFileSync(process.env.FAKE_ARGV, JSON.stringify(["grok", ...a]) + "\\n");
const sid = a.includes("--resume") ? a[a.indexOf("--resume") + 1] : "680aee64-2595-41b4-8d06-f7bfd483dab9";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let text = "";
process.stdin.on("data", (d) => (text += d));
process.stdin.on("end", async () => {
  const { spawn } = require("node:child_process");
  if (text.includes("LINGER")) spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); require('fs').writeFileSync(process.env.FAKE_LINGER, String(process.pid)); setInterval(() => {}, 1000)"], { stdio: "ignore" }).unref();
  out({ type: "system", subtype: "init", session_id: sid, apiKeySource: "login", model: "m" });
  out({ type: "user", message: { role: "user", content: [{ type: "text", text: "echo" }] }, session_id: sid });
  out({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Let me look first." }] }, session_id: sid });
  out({ type: "tool_call", subtype: "started", call_id: "c", tool_call: { shellToolCall: { args: { command: "an argument" } } }, session_id: sid });
  if (text.includes("HOLD")) for (let i = 0; i < 400 && !fs.existsSync(process.env.FAKE_GATE); i++) await sleep(50);
  out({ type: "tool_call", subtype: "completed", call_id: "c", tool_call: { shellToolCall: {} }, session_id: sid });
  const tag = (text.match(/TAG-\\w+/) ?? ["none"])[0], final = "VERDICT: done\\nSUMMARY: grok " + tag;
  out({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: final }] }, session_id: sid });
  out({ type: "result", subtype: "success", is_error: text.includes("FAIL"), result: "Let me look first." + final, session_id: sid });
  // Something in its group may still be exiting just after it closes (TRAIL: a child that outlives it by 300 ms).
  if (text.includes("TRAIL")) require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 300)"], { stdio: "ignore" }).unref();
  process.exit(0);
});
`;
const BRIEF = "PRIVATE-BRIEF-7f3a: rename foo to bar in x.js. Check: grep bar x.js.";
const SENT = "PRIVATE-SEND-91c2: also rename baz.";

// A fixture's answer file once a whole line is in it: it may be read mid-write (macOS CI, 2026-11-04: half a line).
const written = (file) => { try { return readFileSync(file, "utf8").endsWith("\n"); } catch { return false; } };
function world(over = {}) {
  const home = shortHome(), bin = join(home, "bin"), work = join(home, "work"), inputs = join(home, "inputs");
  for (const d of [bin, work, inputs]) mkdirSync(d, { recursive: true });
  // The child's own entries, by the names it has them under: on Windows process.env[k] finds a variable under any case,
  // so looking each name up would record one variable under both its spellings.
  const recordEnv = `if (process.env.FAKE_ENV) { const names = new Set(${JSON.stringify([...Object.keys(LEAD_ENV), ...Object.keys(LEAD_ENV).map((k) => k.toLowerCase()), ...Object.keys(CONFIG_ENV), ...CARRIERS, ...CARRIERS.map((k) => k.toLowerCase()), "GIT_DIR", "GIT_WORK_TREE", ...(over.FAKE_SUBAGENT_ENV ? ["CLAUDE_CODE_SUBAGENT_MODEL", "CLAUDE_CODE_SUBAGENT_EFFORT"] : []), "ROUTR_WORKER", "ROUTR_WORKER_NAME", "ROUTR_WORKER_RUN", "ROUTR_TEAM_PROJECT", "GROK_CONFIG"])}); require("node:fs").appendFileSync(process.env.FAKE_ENV, JSON.stringify({ argv: process.argv.slice(2), env: Object.fromEntries(Object.entries(process.env).filter(([k]) => names.has(k))) }) + "\\n"); }\n`;
  fakeExecutable(bin, "claude", recordEnv + FAKE_CLAUDE);
  fakeExecutable(bin, "codex", recordEnv + FAKE_CODEX);
  fakeExecutable(bin, "agy", recordEnv + FAKE_AGY);
  fakeExecutable(bin, "kiro-cli", recordEnv + FAKE_KIRO);
  fakeExecutable(bin, "grok", recordEnv + FAKE_GROK);
  const gate = join(home, "gate"), linger = join(home, "linger");
  // git's own folder too: launch --worktree and cleanup run it, as they would for a person.
  const env = cliEnv(home, { PATH: [bin, dirname(process.execPath), dirname(Bun.which("git") ?? "git")].join(delimiter), FAKE_ARGV: join(home, "argv.jsonl"), FAKE_RPC: join(home, "rpc.jsonl"), FAKE_ANSWERS: join(home, "answers.jsonl"), FAKE_EOF: join(home, "eof.jsonl"), FAKE_GATE: gate, FAKE_LINGER: linger, ...over });
  for (const k of Object.keys(env)) if (/^(HERDR_|CLAUDECODE$|CLAUDE_CODE_SESSION|SANDBOX_RUNTIME$|CODEX_SANDBOX)/.test(k)) delete env[k];
  // The machine's own trace context never reaches a test's routr: only what a test gives.
  for (const k of Object.keys(env)) if (/^(TRACEPARENT|TRACESTATE|BAGGAGE)$/i.test(k) && !Object.hasOwn(over, k)) delete env[k];
  // Inject sandbox markers only in the holder: the public launch correctly refuses a genuinely sandboxed lead.
  const entry = over.FAKE_HOLDER_ENV || over.FAKE_TEAM_HOLDER ? join(home, "routr.ts") : SCRIPT;
  if (over.FAKE_HOLDER_ENV) writeFileSync(entry, `if (process.argv.includes("--hold")) Object.assign(process.env, JSON.parse(process.env.FAKE_HOLDER_ENV)); await import(${JSON.stringify(SCRIPT)});\n`);
  if (over.FAKE_TEAM_HOLDER) writeFileSync(entry, `
    import { appendFileSync, writeFileSync } from "node:fs";
    import { join } from "node:path";
    import { start } from ${JSON.stringify(new URL("../../src/platform/processes.ts", import.meta.url).href)};
    import { harnessEnv } from ${JSON.stringify(new URL("../../src/platform/worker-env.ts", import.meta.url).href)};
    import { fileURLToPath } from "node:url";
    if (process.argv.includes("--hold")) {
      const { hold } = await import(${JSON.stringify(new URL("../../src/workers/backends/headless.ts", import.meta.url).href)});
      const { ADAPTERS } = await import(${JSON.stringify(new URL("../../src/workers/backends/headless-adapters.ts", import.meta.url).href)});
      if (process.env.FAKE_NO_WRITE) {
        const connect = ADAPTERS.claude.connect;
        ADAPTERS.claude.connect = (c, o) => ({ ...connect(c, o), begin: async () => false });
      }
      if (process.env.FAKE_BUSY_SETTLEMENT) {
        // A known outcome must survive more than the ordinary five project
        // attempts without issuing the channel write or observation again.
        const { mock } = await import("bun:test");
        const { TeamError } = await import(${JSON.stringify(new URL("../../src/teams/store.ts", import.meta.url).href)});
        const url = ${JSON.stringify(new URL("../../src/teams/continuation.ts", import.meta.url).href)};
        const { accept, finish } = await import(url);
        const connect = ADAPTERS.claude.connect;
        ADAPTERS.claude.connect = (c, o) => {
          const h = connect(c, o);
          let refused = false;
          return { ...h, send: async text => {
            appendFileSync(join(process.env.HOME, "attempts"), "1");
            if (!refused) { refused = true; return null; }
            appendFileSync(join(process.env.HOME, "reminders"), JSON.stringify(text));
            return h.send(text);
          } };
        };
        const counts = new Map();
        mock.module(url, () => ({ accept, finish(...args) {
          const calls = (counts.get(args[1]) ?? 0) + 1;
          counts.set(args[1], calls);
          if (calls <= 5) throw new TeamError("busy");
          return finish(...args);
        } }));
      }
      const name = process.argv[process.argv.indexOf("--hold") + 1];
      await hold(name);
    } else if (["launch", "send"].includes(process.argv[2])) {
      const spawn = (args) => { const c = start(process.execPath, [fileURLToPath(import.meta.url), ...args], { detached: true, stdio: "ignore", env: harnessEnv() }); c.on("error", () => {}); c.unref(); return true; };
      const result = process.argv[2] === "launch"
        ? await (await import(${JSON.stringify(new URL("../../src/launch/launch.ts", import.meta.url).href)})).launch(process.argv.slice(3), { spawn })
        : await (await import(${JSON.stringify(new URL("../../src/workers/workers.ts", import.meta.url).href)})).sendCommand(process.argv.slice(3), { spawn });
      console.log(JSON.stringify(result));
    } else await import(${JSON.stringify(new URL("../../src/routr.ts", import.meta.url).href)});
  `);
  const outputs = [];
  const run = (args, extra = {}, cwd = work) => {
    const r = Bun.spawnSync([process.execPath, entry, ...args], { cwd, env: { ...env, ...extra }, stdin: "ignore" });
    const text = r.stdout.toString(); outputs.push(text, r.stderr.toString());
    let out; try { out = JSON.parse(text); } catch { return { raw: text }; }
    // Every answer a covered command gives here, a real worker's included, keeps to its contract's fields.
    const fields = COMMANDS[args[0]]?.contract?.fields;
    if (fields && out && typeof out === "object" && "ok" in out) {
      const allowed = new Set(["ok", "headline", "unavailable", "warnings", "next", "error", "unread", ...fields]);
      expect([args[0], Object.keys(out).filter((k) => !allowed.has(k))]).toEqual([args[0], []]);
    }
    return out;
  };
  const task = (text, name = "task.md") => { const f = join(inputs, name); writeFileSync(f, text); return f; };
  const advise = (file) => { const a = join(home, `${file.split(/[\\/]/).pop()}.advice.json`); writeFileSync(a, JSON.stringify(run(["dispatch", "--task-file", file]))); return a; };
  const launchW = (name, file, more = [], extra, kind = "claude", model) => run(["launch", "--subscription", kind, "--name", name, "--model", model ?? { codex: "gpt-6-luna", agy: "gemini-3.8-flash-low", kiro: "auto", grok: "grok-4.7-medium-fast" }[kind] ?? "haiku", "--task-file", file, "--advice", advise(file), ...more], extra);
  const runDir = (name) => join(home, ".local", "state", "routr", "workers", name);
  const state = (n) => { try { return JSON.parse(readFileSync(join(runDir(n), "state.json"), "utf8")); } catch { return {}; } };
  const settled = (n) => until(() => !["working", "waiting", "starting"].includes(state(n).state));
  return { home, bin, work, gate, linger, inputs, env, run, outputs, task, advise, launch: launchW, runDir, state, settled, release: () => writeFileSync(gate, "") };
}
const filesUnder = (dir) => readdirSync(dir, { recursive: true }).map(String).filter((f) => { try { return statSync(join(dir, f)).isFile(); } catch { return false; } });
const rpcs = (w) => { try { return readFileSync(join(w.home, "rpc.jsonl"), "utf8").trim().split("\n").map((x) => JSON.parse(x)); } catch { return []; } };

// A repository for a worker's worktree: one commit, and an untracked file a launch may --copy.
function repo(w) {
  const g = (...a) => { const r = Bun.spawnSync([Bun.which("git"), "-C", w.work, ...a], { env: { ...w.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }); return r.stdout.toString().trim(); };
  g("init", "-q", "-b", "main"); writeFileSync(join(w.work, "x.js"), "let foo = 1;\n"); g("add", "x.js"); g("commit", "-q", "-m", "init");
  writeFileSync(join(w.work, ".env.local"), "LOCAL=1\n");
  return g;
}

const turnsOf = (kind, rows) => rows.filter(({ argv }) => kind === "codex" ? argv[0] === "app-server" && argv.includes("check_for_update_on_startup=false") : kind === "kiro" ? argv[0] === "acp" : kind === "agy" ? argv.includes("--print=") : kind === "claude" ? argv.includes("--input-format") : argv.includes("-p") && argv.includes("--trust"));
const carriersIn = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => /^(traceparent|tracestate|baggage)$/i.test(k)));
// The BAGGAGE a launch saves for a worker: its name first, then what it inherited (worker-env's launchFound).
const nameIn = (name, inherited) => `gen_ai.agent.name=${name}${inherited ? `,${inherited}` : ""}`;

// cleanup --worker until it removes the worker, never once more after (until asks its check again at the end).
const removedOnce = async (w, name) => { let done = false; return until(() => done || (done = w.run(["cleanup", "--worker", name]).state === "removed")); };

// No brief or message text in any file under the home but the test's own inputs and the reports.
const noBriefInFiles = (w) => {
  for (const f of filesUnder(w.home).filter((x) => !x.startsWith("inputs") && !x.split(/[\\/]/).includes("reports") && !x.startsWith("bin"))) {
    const text = readFileSync(join(w.home, f), "utf8");
    for (const m of ["PRIVATE-BRIEF", "PRIVATE-SEND"]) expect([f, m, text.includes(m)]).toEqual([f, m, false]);
  }
};

export { noBriefInFiles, removedOnce, shortHome, POSIX, until, BRIEF, SENT, written, world, filesUnder, rpcs, repo, turnsOf, carriersIn, nameIn };
