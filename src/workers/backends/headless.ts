// Headless workers: a worker that runs its harness's own headless mode on the user's sign-in, outside herdr, with one
// routr process (the holder) owning it. The holder starts as a numbered generation of its worker (channel.ts), binds
// the channel before it starts the harness and closes it only after the harness has exited, and is the only writer of
// the worker's state. It lives while a turn runs or one is waiting, and exits once the harness has. All five harnesses:
// Claude Code, Codex, Antigravity, Kiro and Grok Build; each harness's part is an adapter below. Claude, measured as prototypes p34 (2026-10-21) and p36 (2026-10-22,
// Claude Code 2.1.307), routr-lab:
//   - `claude -p --input-format stream-json --output-format stream-json` takes the brief on stdin and a message the
//     lead sends mid-turn into the running turn. The brief never touches routr's disk or a process's arguments.
//   - Claude has no question box there (AskUserQuestion is absent under -p): told to ask, it asks in text and ends the
//     turn. So a headless Claude never waits for input; its report carries the question.
//   - A command it ran with run_in_background keeps it alive after `result`, even with stdin closed, and when that
//     command ends Claude starts a turn by itself (a second init and result). So stdin stays open while
//     `background_tasks_changed` lists a task, and every turn, the harness's own included, gets an outcome.
//   - Its tool commands run in process groups of their own: SIGTERM to Claude ends them, SIGKILL leaves them running.
//     The harness leads its own group, which stop signals with SIGTERM first.
//   - With its holder gone, Claude keeps working until its next write fails. That is what a dead generation may leave
//     running; the next holder refuses to resume while its group still has members.
// Codex, measured as p38 (2026-10-22, codex-cli 0.163.0): its app-server (JSON-RPC on stdio) is the documented way to
// steer a running turn. The brief goes in `turn/start`; `turn/steer` joins the running turn, and after the turn has
// ended it is refused (-32600 "no active turn to steer"), so the message starts the next turn instead; a later turn
// in the same process is another `turn/start`; closing its input ends it at once (exit 0, 16 ms); a new app-server
// resumes the thread (`thread/resume`) with its context. With approvalPolicy never it asked the client nothing.
// Antigravity, measured as p39 (2026-10-22, agy 1.4.5): `agy --print= --input-format stream-json --output-format
// stream-json` runs a turn for each `{"event":"user",...}` line on stdin; one written while a turn runs waits and runs as
// the next turn in the same process (it does not join the running one). `init` names the conversation, `step_update`
// steps name their tool, `result` holds the turn's response and status. Closing stdin ends it (exit 0, 128 ms), and
// `--conversation <id>` continues the conversation in a new process with its context.
// Kiro, measured as p40 (2026-10-22, kiro-cli 2.33.1): `kiro-cli acp` speaks the Agent Client Protocol (JSON-RPC on
// stdio): `session/new`, then `session/prompt`, answered when the turn ends (`stopReason`), its text streamed as
// `agent_message_chunk` updates. A second prompt while one runs is refused ("Prompt already in progress"), so a message
// sent mid-turn waits in the holder and goes in as the next turn, in the same process. Closing stdin ends it (exit 0,
// 154 ms); `session/load` continues the session in a new process, after replaying its history as updates.
// Grok Build, first measured on the Cursor CLI it is replacing as p41 (2026-10-22) and again on its agent host 2.0.9 as
// p74 (2026-12-09: the same flags and event types): `-p --output-format stream-json` reads its prompt from stdin to
// the end, so a turn is a process: the task is written and the input closed. Its stream is Claude-like (`system/init`
// with the session, `assistant` messages, `tool_call` started/completed, `result`), but `result.result` joins every
// assistant message of the turn, so the report is the last one. `--resume <session>` continues it in a new process
// with its context.
// Worker text reaches one place, the report file of each turn (owner-only, removed by cleanup); only its path leaves
// routr. Nothing else of the harness's output is kept: its stderr is not read, and a tool is shown by a fixed name.
type ChildProcess = ReturnType<typeof start>;
import { fields } from "../../platform/fields.ts";
import { textOf } from "../../platform/process-boundary.ts";
import { afterExit } from "./held-messages.ts";
import { workerTracing } from "../../observability/traces.ts";
import { createHash } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { channelId, claim, endpointFor, markReady, markReleased, probe, removeEndpoint, serve } from "../channel.ts";
import type { ManagedRecord, Stored } from "../worker-record.ts";
import { FORMAT, recordStore, readWorker, runDir, usableRecord } from "../worker-record.ts";
import { plan, startEnv, subagentDefaults } from "../../harnesses/start-plan.ts";
import { HARNESSES, workerAccount } from "../../harnesses/harnesses.ts";
import { CARRIERS, savedCarriers, workerEnv } from "../../platform/worker-env.ts";
import { start, stop } from "../../platform/processes.ts";
import { readJsonFile, writeJsonAtomic } from "../../platform/state-files.ts";
import { agyCount } from "../../ledger/used.ts";

// What the holder wrote last (this module is its only writer and reader), as readJsonFile reads it: { value }, { absent: true }
// before a holder has written one, or { unreadable }.
type Piped = ChildProcess & { stdin: NonNullable<ChildProcess["stdin"]>; stdout: NonNullable<ChildProcess["stdout"]> };
function piped(c: ChildProcess): c is Piped { return !!c.stdin && !!c.stdout; }
type Data = Record<string, unknown>;
type Rpc = { result?: unknown; error?: unknown };
type Event = { turn?: boolean; session?: string; tasks?: number; activity?: boolean; tool?: string; id?: string | null;
  result?: { failed: boolean; text: string | null; used?: ReturnType<typeof agyCount> }; reply?: Rpc & { id: unknown }; request?: unknown };
type Read = (line: string) => Event | null;
type Started = boolean | "refused";
type Send = { code: "handed_to_harness" | "accepted" | "unknown" | "refused"; next?: boolean | null; why?: string };
type Connection = { queues?: boolean; begin(text: string): Promise<Started>; send(text: string): Promise<Send | null>; line: Read; open(): boolean; done(): void };
type Args = { initialSession?: string; kind?: string; cwd?: string; model?: string; effort?: string | null; session?: string | null; subagentModel?: string; subagentEffort?: string };
type Carriers = Record<string, string>;
type Adapter = { argv(args: Args): string[]; processPerTurn?: boolean;
  connect(child: Piped, options: Args & { emit(e: Event): void; turnCarriers?(): Carriers; processCarriers?: Carriers }): Connection };
function eventFields(line: string) {
  try { return fields(JSON.parse(line)); } catch { return null; }
}
const contents = (message: unknown) => {
  const content = fields(message).content;
  return Array.isArray(content) ? content.map(fields) : [];
};
export const stateOf = (name: string) => readJsonFile(join(runDir(name), "state.json"));
export const reportPath = (name: string, turn: number) => join(runDir(name), "reports", `turn-${turn}.md`);
const STREAM = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"];
const message = (text: string) => JSON.stringify({ type: "user", message: { role: "user", content: text } }) + "\n";

// Claude's tool names as it sends them; any other tool is `other`, an MCP server's is `mcp`. Never a title or argument.
const TOOLS = new Set(["Bash", "Read", "Edit", "MultiEdit", "Write", "Glob", "Grep", "LS", "Task", "Agent", "WebFetch", "WebSearch", "TodoWrite",
  "NotebookEdit", "NotebookRead", "ToolSearch", "Monitor", "Skill", "BashOutput", "KillShell", "ExitPlanMode"]);
const toolName = (n: unknown) => (typeof n !== "string" ? "other" : TOOLS.has(n) ? n : n.startsWith("mcp__") ? "mcp" : "other");
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REPORT_MAX = 1024 * 1024; // bytes of UTF-8
// A report over REPORT_MAX is cut there, back to the start of the character the cut fell in; one under it is kept whole.
const cut = (text: string) => {
  const b = Buffer.from(text);
  if (b.length <= REPORT_MAX) return text;
  let end = REPORT_MAX;
  while (end > 0 && (b[end] & 0xc0) === 0x80) end--; // b[end] continues a character: start it after the cut instead
  return b.subarray(0, end).toString();
};
// One line of Claude's stream, as what routr knows how to say: the session, a turn starting, a tool, how many
// background tasks are running, a turn's end. Anything else is ignored.
export function readEvent(line: string): Event | null {
  const e = eventFields(line); if (!e) return null;
  if (e.type === "system" && e.subtype === "init") return { turn: true, ...(typeof e.session_id === "string" && SESSION_ID.test(e.session_id) ? { session: e.session_id } : {}) };
  if (e.type === "system" && e.subtype === "background_tasks_changed") return { tasks: Array.isArray(e.tasks) ? e.tasks.length : 0 };
  if (e.type === "assistant") { const t = contents(e.message).filter((c) => c?.type === "tool_use").at(-1); return t ? { tool: toolName(t.name) } : { activity: true }; }
  if (e.type === "result") return { result: { failed: e.is_error === true, text: typeof e.result === "string" ? cut(e.result) : null } };
  return null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Antigravity's tool names as its `init` listed them (agy 1.4.5); its MCP tool is `mcp`, any other `other`.
const AGY_TOOLS = new Set(["ask_custom_permission", "ask_permission", "ask_question", "browser_subagent", "command_status", "define_subagent", "find_by_name",
  "generate_image", "grep_search", "invoke_subagent", "list_dir", "manage_subagents", "manage_task", "multi_replace_file_content", "notebook_edit",
  "notebook_execution", "read_url_content", "replace_file_content", "run_command", "search_web", "sed_file", "send_command_input", "view_file", "wait",
  "write_to_file"]);
// One line of Antigravity's stream: the conversation and a turn starting (init, or the first step after a turn's
// result: a message it queued), a tool, a turn's end with its response.
export function agyReader(): Read {
  let between = true;
  return (line) => {
    const e = eventFields(line); if (!e) return null;
    if (e.event === "init") { between = false; return { turn: true, ...(typeof e.conversation_id === "string" && UUID.test(e.conversation_id) ? { session: e.conversation_id } : {}) }; }
    if (e.event === "step_update") {
      const s = fields(e.step_update), start = between; between = false;
      const tool = s.step_type === "tool" && s.state === "ACTIVE" ? (s.tool_name === "call_mcp_tool" ? "mcp" : typeof s.tool_name === "string" && AGY_TOOLS.has(s.tool_name) ? s.tool_name : "other") : null;
      return { ...(start ? { turn: true } : {}), ...(tool ? { tool } : { activity: true }) };
    }
    // A finished turn's `usage` is the conversation's running total (used.ts): kept as a count, or null where it is
    // not one. A turn that did not finish held zeros there (a print time limit, measured), so its usage is not read.
    if (e.event === "result") { between = true; const r = fields(e.result), failed = r.status !== "SUCCESS";
      return { result: { failed, text: typeof r.response === "string" ? cut(r.response) : null, ...(!failed && r.usage !== undefined && r.usage !== null ? { used: agyCount(r.usage) } : {}) } }; }
    return null;
  };
}

// Kiro's tool kinds (the Agent Client Protocol's); any other is `other`.
const KIRO_KINDS = new Set(["read", "edit", "delete", "move", "search", "execute", "think", "fetch"]);
// One line of Kiro's ACP output: a reply or a request of its own, or a session update read as what routr knows how to
// say. The turn's report is the text it wrote after its last tool call; its thoughts are not kept. Updates while a
// session loads (its history, replayed) are not this run's: `loading` says so. Kiro's own notifications are ignored.
export function kiroReader() {
  let text = "", loading = false;
  return {
    loading: (on: boolean) => { loading = on; },
    take: () => { const t = text; text = ""; return t; },
    read: (line: string): Event | null => {
      const e = eventFields(line); if (!e) return null;
      const rp = rpcLine(e);
      if (rp) return rp;
      if (e.method !== "session/update" || loading) return null;
      const u = fields(fields(e.params).update), content = fields(u.content);
      if (u.sessionUpdate === "agent_message_chunk" && typeof content.text === "string") { text += content.text; return { activity: true }; }
      if (u.sessionUpdate === "tool_call") { text = ""; return { tool: typeof u.kind === "string" && KIRO_KINDS.has(u.kind) ? u.kind : "other" }; }
      return { activity: true };
    },
  };
}

// Grok Build's tools as its `tool_call` names them. A few have a key of their own (`shellToolCall`, `readToolCall`); six
// others came under the key `function`, told apart by its `name` (both measured on 2.0.9, 2026-12-18: docs/harnesses.md).
// `mcpToolCall` is `mcp`; how 2.0.9 sends an MCP tool is not measured. Anything else is `other`: a name not listed here is
// never passed on, since an MCP server chooses its own.
const GROK_TOOLS = new Map([["shellToolCall", "shell"], ["readToolCall", "read"], ["mcpToolCall", "mcp"]]);
const GROK_FUNCTIONS = new Set(["grep", "glob", "search_tool", "search_replace", "write", "Delete"]);
const grokTool = (call: unknown) => {
  const name = fields(fields(call).function).name;
  if (typeof name === "string" && GROK_FUNCTIONS.has(name)) return name;
  return GROK_TOOLS.get(Object.keys(call ?? {}).find((k) => k.endsWith("ToolCall")) ?? "") ?? "other";
};
// One line of Grok Build's stream: the session and a turn starting, a tool, a turn's end. The report is the turn's last
// assistant message (its `result` joins them all), else that result.
export function grokReader(): Read {
  let last: string | null = null;
  return (line) => {
    const e = eventFields(line); if (!e) return null;
    if (e.type === "system" && e.subtype === "init") { last = null; return { turn: true, ...(typeof e.session_id === "string" && UUID.test(e.session_id) ? { session: e.session_id } : {}) }; }
    if (e.type === "assistant") {
      const text = contents(e.message).filter((c) => c?.type === "text" && typeof c.text === "string").map((c) => c.text).join("");
      if (text) last = text;
      return { activity: true };
    }
    if (e.type === "tool_call" && e.subtype === "started") return { tool: grokTool(e.tool_call) };
    if (e.type === "result") { const text = last ?? (typeof e.result === "string" ? e.result : null); last = null; return { result: { failed: e.is_error === true, text: text ? cut(text) : null } }; }
    return null;
  };
}

// Codex's item types as it sends them; an MCP server's tool is `mcp`, anything else `other`.
const CODEX_ITEMS = new Set(["commandExecution", "fileChange", "webSearch", "imageView", "dynamicToolCall", "collabAgentToolCall", "subAgentActivity", "sleep", "imageGeneration", "contextCompaction"]);
const READY_MS = 30000;
// One line of the Codex app-server's output, for one connection: a reply to one of its requests, a request of
// its own, or a notification read as what routr knows how to say. The turn's report is its final answer
// (agentMessage phase final_answer), else its last agentMessage that marks no phase (a model that marks none).
// Commentary and partial answers are never a report: a turn interrupted after them has none.
// Another thread's notifications (a subagent the worker started) are activity only, never the turn or its report.
export function codexReader(thread: () => string | null = () => null): Read {
  let final: string | null = null, last: string | null = null;
  return (line) => {
    const e = eventFields(line); if (!e) return null;
    const rp = rpcLine(e);
    if (rp) return rp;
    const p = fields(e.params), item = fields(p.item), turn = fields(p.turn), own = thread();
    if (own && p.threadId && p.threadId !== own) return { activity: true };
    if (e.method === "turn/started") { final = last = null; return { turn: true, id: typeof turn.id === "string" ? turn.id : null }; }
    if (e.method === "item/started" && typeof item.type === "string") {
      const t = item.type;
      if (t === "agentMessage" || t === "reasoning" || t === "userMessage") return { activity: true };
      return { tool: t === "mcpToolCall" ? "mcp" : CODEX_ITEMS.has(t) ? t : "other" };
    }
    if (e.method === "item/completed" && item.type === "agentMessage" && typeof item.text === "string") {
      if (item.phase === "final_answer") final = item.text; else if (item.phase == null) last = item.text;
      return { activity: true };
    }
    if (e.method === "turn/completed") { const text = final ?? last; final = last = null; return { result: { failed: turn.status !== "completed", text: text ? cut(text) : null }, id: typeof turn.id === "string" ? turn.id : null }; }
    return null;
  };
}

// Write one line to a process's input: true once it has gone through, false when the input is closed or the write
// failed (the harness never got it).
const writeLine = (c: Piped, line: string) => new Promise<boolean>((resolve) => {
  if (!c || c.stdin.destroyed || c.stdin.writableEnded) return resolve(false);
  try { c.stdin.write(line, (err) => resolve(!err)); } catch { resolve(false); }
});

// One JSON-RPC peer on a harness's stdio (Codex's app-server, Kiro's ACP): requests matched to their replies by id,
// and what is known without a reply: `not_written` (it never got it: its input had closed, or the write failed) or
// `no_reply` (handed to it, and it ended before answering: whether it acted on it is not known). A request of the
// harness's own (an approval, a question, a tool call) is answered with a JSON-RPC error, which declines it.
const rpcLine = (e: Data): Event | null => (e.id != null && !e.method ? { reply: { id: e.id, result: e.result ?? null, error: e.error ?? null } } : e.id != null && typeof e.method === "string" ? { request: e.id } : null);
function rpcPipe(c: Piped, trace: () => Data | null = () => null) {
  let id = 0, closed = false;
  const waiting = new Map<unknown, (reply: Rpc) => void>();
  const open = () => !closed && !c.stdin.writableEnded && !c.stdin.destroyed;
  const out = (o: Data) => writeLine(c, JSON.stringify({ jsonrpc: "2.0", ...o }) + "\n");
  // `written`: told once whether the request went in.
  const rpc = (method: string, params: Data, { written }: { written?(ok: boolean): void } = {}) => new Promise<Rpc>((resolve) => {
    if (!open()) { written?.(false); return resolve({ error: { code: "not_written" } }); }
    const i = ++id; waiting.set(i, resolve);
    out({ id: i, method, params, ...trace() }).then((ok) => { written?.(ok); if (!ok && waiting.delete(i)) resolve({ error: { code: "not_written" } }); });
  });
  c.on("close", () => { closed = true; for (const r of waiting.values()) r({ error: { code: "no_reply" } }); waiting.clear(); });
  const outcome = (r: Rpc) => {
    const code = fields(r.error).code;
    return r.result ? "ok" : code === "not_written" || code === "no_reply" ? code : "refused";
  };
  // A reply or a request of its own, taken here: true. Anything else is the reader's.
  const take = (ev: Event | null) => {
    if (ev?.reply) { const r = waiting.get(ev.reply.id); if (r) { waiting.delete(ev.reply.id); r(ev.reply); } return true; }
    if (ev?.request != null) { out({ id: ev.request, error: { code: -32601, message: "routr does not answer this for a headless worker" } }); return true; }
    return false;
  };
  return { out, rpc, outcome, open, take };
}
const readyWithin = (ready: Promise<Started> | null) => Promise.race([ready, new Promise((r) => setTimeout(() => r("late"), READY_MS).unref?.())]);

// What each harness needs to run headless. `argv` starts it; `connect(c, o)` binds one process of it:
//   begin(text): the task (or a resumed session's next message) in; true once it is in, false when it never got it,
//     "refused" when the harness answered no (a model it does not have, a session it cannot resume)
//   send(text, inTurn): a message while it runs: { code, next } once it took it (next: it starts the next turn rather
//     than joining this one); { code: "refused" | "unknown", why } when it said no, or ended before saying (whether it
//     took it is then not known, so it is never sent again on its own); null when it never got it (its input closed)
//   line(l): one line of its output as an event (session, turn, tool, tasks, activity, result), or null
//   open(): whether it can take more input; done(): nothing more to say to it, so it ends
// `processPerTurn`: each turn is a process of its own that resumes the session (Grok Build's `-p`), so every process starts
// with its own turn's trace context, never the launch's saved one.
export const ADAPTERS: Record<string, Adapter> = {
  claude: {
    argv: ({ model, effort, session, initialSession }) => [...STREAM, ...plan({ kind: "claude", model, effort, session: initialSession }).argv, ...(session ? ["--resume", session] : [])],
    connect: (c) => {
      const put = (text: string) => writeLine(c, message(text));
      // Claude decides whether a message joins the running turn or starts the next: the holder counts it either way.
      return { begin: put, send: async (text) => ((await put(text)) ? { code: "handed_to_harness", next: null } : null), line: readEvent,
        open: () => !c.stdin.writableEnded && !c.stdin.destroyed, done: () => c.stdin.end() };
    },
  },
  codex: {
    // Its permissions are the protocol's (approvalPolicy never, sandbox danger-full-access: what --yolo is in a pane).
    // No --dangerously-bypass-hook-trust: the app-server takes no such flag, and skips a hook the user has not trusted,
    // silently (p37 item 9). The model and effort go in the protocol too.
    argv: () => ["app-server", "-c", "check_for_update_on_startup=false"],
    connect: (c, { cwd, model, effort, session, emit, turnCarriers = () => ({}) }) => {
      let thread = session ?? null, turn: string | null = null, ready: Promise<Started> | null = null;
      // Codex 0.164 source research: request trace wins over the process environment.
      const ended = new Set(), { out, rpc, outcome, open, take } = rpcPipe(c, () => {
        const v: Carriers = turnCarriers(), trace = { ...(v.TRACEPARENT ? { traceparent: v.TRACEPARENT } : {}), ...(v.TRACESTATE ? { tracestate: v.TRACESTATE } : {}) };
        return Object.keys(trace).length ? { trace } : {};
      });
      const read = codexReader(() => thread);
      const opts = { cwd, model, approvalPolicy: "never", sandbox: "danger-full-access" };
      // The running turn, as the app-server says it (turn/started, turn/completed) and as turn/start answered it, never
      // one it has said has ended.
      const startTurn = async (text: string) => {
        const r = await rpc("turn/start", { threadId: thread, input: [{ type: "text", text }], ...(effort ? { effort } : {}) });
        const k = outcome(r);
        if (k !== "ok") return k;
        const id = fields(fields(r.result).turn).id;
        if (typeof id !== "string") return "refused";
        if (!ended.has(id)) turn = id;
        return "ok";
      };
      const answerFor = (k: string): Send | null => (k === "not_written" ? null : k === "no_reply" ? { code: "unknown", why: "no_reply" } : { code: "refused", why: "harness_refused" });
      return {
        begin: (text) => (ready = (async () => {
          const go = (k: string): Started => (k === "refused" ? "refused" : false); // not written, or ended before answering: not started
          const init = await rpc("initialize", { clientInfo: { name: "routr", version: "0" } });
          if (outcome(init) !== "ok") return go(outcome(init));
          if (!(await out({ method: "initialized", params: {} }))) return false;
          const th = thread ? await rpc("thread/resume", { threadId: thread, ...opts }) : await rpc("thread/start", opts);
          if (outcome(th) !== "ok") return go(outcome(th));
          const tid = fields(fields(th.result).thread).id;
          if (typeof tid !== "string" || !UUID.test(tid)) return "refused";
          thread = tid;
          const k = await startTurn(text);
          if (k !== "ok") return go(k);
          emit({ session: thread }); return true;
        })()),
        // Once the task's turn has started: into the running turn; when there is none, or Codex says the turn has just
        // ended ("no active turn"), the next turn in this process. Any other no is a refusal. The wait for that turn is
        // bounded under send's own (45 s), so a sender is never told "not known" about a message that then goes in.
        send: async (text) => {
          if ((await readyWithin(ready)) !== true) return { code: "refused", why: "not_started" };
          if (turn) {
            const r = await rpc("turn/steer", { threadId: thread, expectedTurnId: turn, input: [{ type: "text", text }] });
            const k = outcome(r);
            if (k === "ok") return { code: "accepted", next: false };
            if (k !== "refused" || !/no active turn/i.test(textOf(fields(r.error).message) ?? "")) return answerFor(k);
          }
          const k = await startTurn(text);
          return k === "ok" ? { code: "accepted", next: true } : answerFor(k);
        },
        // Its own requests (approvals, questions, tool calls): none came with approvalPolicy never (p37, p38).
        line: (l) => {
          const ev = read(l);
          if (take(ev)) return ev?.request != null ? { activity: true } : null;
          if (ev?.turn && ev.id) turn = ev.id;
          if (ev?.result) { if (ev.id) ended.add(ev.id); if (!ev.id || ev.id === turn) turn = null; }
          return ev;
        },
        open, done: () => c.stdin.end(),
      };
    },
  },
  agy: {
    // As in a pane: --dangerously-skip-permissions, --add-dir the worker's folder, the model id (its effort in it).
    // `--print=`: bare -p takes the next word as its prompt (p37).
    argv: ({ model, effort, session, cwd }) => ["--print=", "--input-format", "stream-json", "--output-format", "stream-json",
      ...plan({ kind: "agy", model, effort, cwd }).argv, ...(session ? ["--conversation", session] : [])],
    connect: (c) => {
      const put = (text: string) => writeLine(c, JSON.stringify({ event: "user", message: { content: text } }) + "\n");
      // A message sent while a turn runs waits in the holder for that turn to end, and runs as a turn of its own (one
      // per line, its help says, and measured: two corrections were two turns).
      return { queues: true, begin: put, send: async (text) => ((await put(text)) ? { code: "handed_to_harness", next: true } : null), line: agyReader(),
        open: () => !c.stdin.writableEnded && !c.stdin.destroyed, done: () => c.stdin.end() };
    },
  },
  kiro: {
    // --trust-tools=*, the model, the effort; `acp` in place of `chat`.
    argv: ({ model, effort }) => ["acp", ...plan({ kind: "kiro", model, effort, interactive: false }).argv],
    connect: (c, { cwd, session, emit, turnCarriers = () => ({}), processCarriers = {} }) => {
      const { rpc, outcome, open, take } = rpcPipe(c), r = kiroReader();
      // ACP reserves these keys; Kiro 2.34.0 reads none (2026-10-24 research). Consumption is unmeasured.
      const meta = (v: Carriers) => {
        const m = Object.fromEntries(CARRIERS.filter((k) => v[k]).map((k) => [k.toLowerCase(), v[k]]));
        return Object.keys(m).length ? { _meta: m } : {};
      };
      let sid = session ?? null, ready: Promise<Started> | null = null, running = false;
      // One prompt: in once written (a turn of its own starts then), answered when that turn ends.
      const prompt = (text: string) => new Promise<boolean>((went) => {
        running = true; r.take();
        rpc("session/prompt", { sessionId: sid, prompt: [{ type: "text", text }], ...meta(turnCarriers()) }, { written: (ok) => { if (ok) emit({ turn: true }); went(ok); } }).then((a) => {
          running = false;
          const k = outcome(a);
          // It ended mid-turn (the holder's finish says so), or never got the prompt (no turn started for it).
          if (k === "no_reply" || k === "not_written") return;
          const said = r.take();
          emit({ result: { failed: k !== "ok" || fields(a.result).stopReason !== "end_turn", text: k === "ok" && said ? cut(said) : null } });
        });
      });
      const go = (k: string): Started => (k === "refused" ? "refused" : false);
      return {
        // A message sent while a turn runs waits in the holder for that turn to end, and runs as a turn of its own.
        queues: true,
        begin: (text) => (ready = (async () => {
          const init = await rpc("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
          if (outcome(init) !== "ok") return go(outcome(init));
          let s;
          if (sid) { r.loading(true); s = await rpc("session/load", { sessionId: sid, cwd, mcpServers: [], ...meta(processCarriers) }); r.loading(false); }
          else s = await rpc("session/new", { cwd, mcpServers: [], ...meta(processCarriers) });
          if (outcome(s) !== "ok") return go(outcome(s));
          if (!sid) { const id = fields(s.result).sessionId; if (typeof id !== "string" || !UUID.test(id)) return "refused"; sid = id; }
          if (!(await prompt(text))) return false;
          emit({ session: sid }); return true;
        })()),
        // Between turns only: Kiro takes no prompt while one runs ("Prompt already in progress"), so the holder keeps
        // a message until the running turn ends.
        send: async (text) => {
          if ((await readyWithin(ready)) !== true) return { code: "refused", why: "not_started" };
          if (running) return null; // never asked while a turn runs: the holder keeps the message (as when its input closed)
          return (await prompt(text)) ? { code: "handed_to_harness", next: true } : null;
        },
        line: (l) => { const ev = r.read(l); return take(ev) ? (ev?.request != null ? { activity: true } : null) : ev; },
        open, done: () => c.stdin.end(),
      };
    },
  },
  grok: {
    // As in a pane: --yolo --trust and the model id. Its effort is in its environment (startEnv), on every turn.
    argv: ({ model, effort, session }) => ["-p", "--output-format", "stream-json", ...plan({ kind: "grok", model, effort }).argv, ...(session ? ["--resume", session] : [])],
    processPerTurn: true,
    connect: (c) => {
      // The task in, and the input closed: Grok Build starts once it has read to the end. A message while it runs waits in
      // the holder, and runs as the next turn, in a new process resuming the session (one turn each).
      const begin = async (text: string) => { const ok = await writeLine(c, text); if (ok) try { c.stdin.end(); } catch {} return ok; };
      return { queues: true, begin, send: async () => null, line: grokReader(), open: () => false, done: () => {} };
    },
  },
};
// The harnesses that can run headless.
export const HEADLESS_KINDS = Object.keys(ADAPTERS);
export const headlessArgv = ({ kind = "claude", model, effort, session, initialSession, cwd, subagentModel, subagentEffort }: Args) => {
  const defaults = subagentDefaults({ kind, subagentModel, subagentEffort });
  return [...ADAPTERS[kind].argv({ model, effort, session, initialSession, cwd }), ...defaults.argv];
};

// Whether a process group still has members, every one counted (POSIX). Windows: never known here (the holder's job
// took the tree with it).
export const groupAlive = (pgid: unknown) => {
  if (typeof pgid !== "number" || !Number.isInteger(pgid) || pgid <= 1 || process.platform === "win32") return false;
  try { process.kill(-pgid, 0); return true; } catch (e) { return fields(e).code === "EPERM"; }
};
// Wait briefly for the process group to empty before starting or reporting a replacement. A Grok Build headless
// worker exited 0.45 to 0.75 s after its result line (agent host 2.0.9 on macOS, 3 runs, 2026-12-09).
export const groupGone = async (pgid: unknown, { ms = 2000, every = 100 } = {}) => {
  const end = Date.now() + ms;
  while (groupAlive(pgid)) {
    const left = end - Date.now();
    if (left <= 0) return false;
    await new Promise((r) => setTimeout(r, Math.min(every, left)));
  }
  return true;
};

// The holder: `routr workers --hold <name>`, started detached by launch or send. Exits on its own; never prints.
// `run` starts the harness (the processes module's start); a test passes a fake.
type Turn = { turn: number; started_at?: string; ended_at?: string; outcome?: string; delivered?: number; report?: string | null;
  used?: { session: string | null; count: NonNullable<ReturnType<typeof agyCount>> } | null };
export type State = { format: number; turn: number; turns: Turn[]; gen: number; holder_pid: number | null; harness_pid: number | null;
  harness_pgid: number | null; tasks: number; queued: number; carriers_withheld?: string[]; state?: string; updated_at?: string;
  last_tool?: string; last_event_at?: string; session_id?: string | null };
type Trace = ReturnType<ReturnType<typeof workerTracing>>;
type Hold = { run?: typeof start; noTaskMs?: number; startMs?: number; otel?: NonNullable<Parameters<typeof workerTracing>[1]>["otel"] };
const savedTurn = (t: unknown): t is Turn => {
  const row = fields(t);
  return typeof row.turn === "number" && (row.outcome == null || typeof row.outcome === "string")
    && (row.delivered == null || typeof row.delivered === "number") && (row.report == null || typeof row.report === "string");
};

// Readers and the holder must agree on whether this session can be resumed.
export function savedHistory(data: Record<string, unknown>): Turn[] | undefined {
  if ((data.turn != null && typeof data.turn !== "number") || (data.session_id != null && typeof data.session_id !== "string")) return;
  const turns: unknown = data.turns ?? [];
  if (Array.isArray(turns) && turns.every(savedTurn)) return turns;
}

// The launcher must know which record the holder loaded, even if the file changed and changed back.
// Only a digest travels over the local worker channel.
export function holderRecordHash(record: object) {
  const ordered = JSON.stringify(record, (_, value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, fields(value)[key]]));
  });
  return createHash("sha256").update(ordered).digest("hex");
}

export async function recordNotice(store: ReturnType<typeof recordStore>, name: string, recordHash: string) {
  const at = Date.now();
  const { note } = await import("../../ledger/observed.ts");
  const { retryBusy, TeamError } = await import("../../teams/store.ts");
  try {
    return await retryBusy(() => {
      const recorded = store.tryRead(name, (folder, record) =>
        !!record && holderRecordHash(record) === recordHash && note(folder, "sent", { as: "other", at }));
      // Only a missed lock can be retried. An append may already have
      // happened on any other failure, and the stream write is final.
      if (recorded === null) throw new TeamError("busy");
      return recorded;
    });
  } catch { return false; }
}

export function holderRecord(w: Stored | null | undefined): w is ManagedRecord & { id: string; backend: "headless" } {
  return w?.backend === "headless" && channelId(w.id) && usableRecord(w, HARNESSES) && Object.hasOwn(ADAPTERS, w.kind);
}

export async function hold(name: string, { run = start, noTaskMs = 30000, startMs = 30000, otel = {} }: Hold = {}) {
  const dir = runDir(name), raw = readWorker(name);
  if (!holderRecord(raw)) return;
  const recordHash = holderRecordHash(raw);
  const w = { ...raw, backend: raw.backend, id: raw.id, kind: raw.kind, model: raw.model, cwd: raw.cwd, effort: textOf(raw.effort),
    ...("launch" in raw ? { launch: raw.launch } : {}), carriers: raw.carriers, subscription: textOf(raw.subscription), config_dir: textOf(raw.config_dir),
    default_folder: raw.default_folder,
    subagent_model: textOf(raw.subagent_model), subagent_effort: textOf(raw.subagent_effort) };
  const p = await probe(dir);
  if (["alive", "starting", "unreachable"].includes(p.state)) return; // another holder has it, or may
  // A state it cannot read is never started over: a new one would drop the session and turns it holds.
  const read = stateOf(name);
  if (read.unreadable) return;
  const prior = fields(read.value), history = savedHistory(prior);
  if (!history) return;
  // A harness an earlier generation started may still be working (its holder was killed, or a tool command outlived
  // it): never start a second Claude on its session while that group has members.
  if (groupAlive(prior.harness_pgid)) return;
  const n = p.gen + 1;
  if (!claim(dir, n)) return;
  if (p.state === "dead") removeEndpoint(w.id, "ready" in p ? fields(p.ready).endpoint : undefined);
  const turns = history.map((t) => (t.outcome ? t : { ...t, outcome: "no_finish", ended_at: new Date().toISOString() })); // a lost turn ends here
  // A carrier worker.json holds outside routr's limits (it changed since launch) is withheld from every turn. This
  // process has no output: the names go in its state, which workers and wait show.
  const { withheld } = savedCarriers(w.carriers), newTurnTrace = workerTracing(w, { otel });
  let st: State = { format: FORMAT, turn: 0, ...prior, turns, gen: n, holder_pid: process.pid, harness_pid: null, harness_pgid: null, tasks: 0, queued: 0,
    carriers_withheld: withheld.length ? withheld : undefined };
  let lastWrite = 0, later: ReturnType<typeof setTimeout> | null = null;
  // Every write of the state says whether it reached the disk: the ones that record what this holder started must.
  // Activity alone is written at most once a second: one that comes sooner is written when that second is up, so a
  // long turn's last tool is not held back until the turn ends.
  const save = (patch: Partial<State> = {}, { quiet = false } = {}) => {
    const previousState = st.state;
    st = { ...st, ...patch };
    const now = Date.now();
    if (quiet && now - lastWrite < 1000) { later ??= setTimeout(() => { later = null; save(); }, 1000 - (now - lastWrite)); return true; }
    if (later) { clearTimeout(later); later = null; }
    lastWrite = now; st.updated_at = new Date(now).toISOString();
    try {
      writeJsonAtomic(join(dir, "state.json"), st);
      // Observe persisted transitions; optional queue I/O must follow the holder's own state write.
      if (patch.state && previousState && previousState !== patch.state) (trace ?? lastTrace)?.state(previousState, patch.state);
      return true;
    } catch { return false; }
  };
  const queue: string[] = [];
  let child: Piped | null = null, conn: Connection | null = null, inTurn = false, stopping: Promise<Data> | null = null, stopAsked = false, settled = false, server: Awaited<ReturnType<typeof serve>> | null = null, endpoint: string | null = null, started: Promise<Data> | null = null, answering = 0;
  // Messages written to the harness between turns: counted on the turn they start, once it starts it. `sending`: messages
  // on their way in, which keep its input open until their answer is back.
  let pending = 0, sending = 0, refusing: string | null = null, trace: Trace | null = null, lastTrace: Trace | null = null, promptMessages = 0;
  const turnRow = () => st.turns.at(-1);
  // A context prepared between turns goes out with every send in flight, any of which may start that turn with it: a
  // send that failed discards it only once no other send is still on its way in and none that got in carried it, or
  // the turn a pending send starts would get a span other than the context Codex was given. What a send carried is
  // what its own requests took (`carrying`, through every await of the send), never what is prepared when its answer
  // comes: an answer that arrives after its turn has ended keeps nothing of the next. The check runs after every answer,
  // a success too: a failed send's context, kept while an earlier send was still out, goes once that one has answered.
  const carrying = new AsyncLocalStorage<Set<Trace>>(), kept = new WeakSet<Trace>();
  const turnTrace = () => { const t = (trace ??= newTurnTrace(st.turn + (inTurn ? 0 : 1))); carrying.getStore()?.add(t); return t; };
  const turnCarriers = () => turnTrace().carriers;
  const requestCarriers = () => { const t = turnTrace(); return t.generated ? t.carriers : {}; };
  const carryingSend = (send: () => Promise<Send | null>) => { const carried = new Set<Trace>(); return [carried, carrying.run(carried, async () => send())] as const; };
  const sent = (carried: Set<Trace>, ok: boolean) => { if (ok) for (const t of carried) kept.add(t); if (!inTurn && trace && !sending && !kept.has(trace)) trace = null; };
  const setRow = (patch: Partial<Turn>) => ({ turns: [...st.turns.slice(0, -1), { ...turnRow()!, ...patch }] });
  // One more message written into turn `n`, whether or not that turn is still running.
  const addDelivered = (n: number) => save({ turns: st.turns.map((t) => (t.turn === n ? { ...t, delivered: (t.delivered ?? 0) + 1 } : t)) });
  // A harness that runs each message as a turn of its own (`queues`: Antigravity) starts one turn per waiting message;
  // the others take every message written between turns into the one turn they start.
  // `carried`: messages the turn's own prompt carries (a resume that runs them), counted on it too.
  const beginTurn = (carried = 0, prompted = 0) => { trace ??= newTurnTrace(st.turn + 1); promptMessages = prompted; inTurn = true; const taken = conn?.queues ? Math.min(1, pending) : pending; pending -= taken; const delivered = taken + carried; save({ turn: st.turn + 1, turns: [...st.turns, { turn: st.turn + 1, started_at: new Date().toISOString(), delivered }], state: "working" }); };
  // `used`: what the harness's stream said its session had used when this turn finished (a count, or null for a
  // usage that was not one), kept on the turn's row with the session it was said of, for cleanup's read (used.ts:
  // streamUsed). It stays in the state file: no output, row of a turn or export holds it.
  const endTurn = (outcome: string, text?: string | null, used?: ReturnType<typeof agyCount>) => {
    if (!inTurn) return;
    inTurn = false;
    const completed = trace, number = st.turn, prompted = promptMessages, conversation = st.session_id; lastTrace = trace; trace = null;
    let report = null;
    if (text) { try { mkdirSync(join(dir, "reports"), { recursive: true, mode: 0o700 }); writeFileSync(reportPath(name, st.turn), text, { mode: 0o600 }); report = reportPath(name, st.turn); } catch {} }
    save({ ...setRow({ outcome, report, ended_at: new Date().toISOString(), ...(used !== undefined ? { used: used && { session: conversation ?? null, count: used } } : {}) }), state: child ? "waiting" : st.state });
    // Persist the turn before optional queue I/O; emission runs after this turn callback, never at holder exit.
    if (completed) setImmediate(() => completed.end(outcome, (st.turns.find((t) => t.turn === number)?.delivered ?? 0) + prompted, conversation));
  };
  // Nothing more to say to it: close its input, so it ends once its background commands have. Not while a message it
  // was given has yet to start its turn, or one is on its way in.
  const maybeClose = () => { if (conn && child && !inTurn && !pending && !sending && !queue.length && !st.tasks && conn.open()) conn.done(); };
  // Leave once the harness has gone and nothing waits: the outcome stays in state.json, the generation says it ended.
  // A process group that still has members (a tool command that outlived Claude) stays recorded, and blocks a resume
  // and cleanup until it is empty.
  const settle = () => {
    if (settled) return; settled = true;
    const last = turnRow();
    const pg = groupAlive(st.harness_pgid) ? st.harness_pgid : null;
    save({ state: stopAsked ? "stopped" : last?.outcome === "finished" ? "idle" : st.turn ? "failed" : "no_task", harness_pid: null, harness_pgid: pg, holder_pid: null, queued: 0 });
    markReleased(dir, n, { harness_exited: true, ...(pg ? { group_left: pg } : {}) });
    try { server?.close(); } catch {}
    removeEndpoint(w.id, endpoint);
    // Exit once every request being answered has had its reply written (a stop's answer above all), at most 3 s on.
    const leave = (t = 0) => (answering && t < 3000 ? setTimeout(() => leave(t + 25), 25) : setTimeout(() => process.exit(0), 50));
    leave();
  };

  // One harness process: the turn is counted before it starts, so a start that fails still gives that message an
  // outcome. Everything it reports is bound to that process, and it is finished on `close`, once its output is read.
  // `carried`: how many lead messages `text` holds (a resume of queued ones), counted on its turn.
  const runHarness = (text: string, session?: string | null, { carried = 0, initialSession }: { carried?: number; initialSession?: string } = {}) => {
    started = new Promise<Data>((resolve) => {
      let answered = false, finished = false, taskIn = false;
      const answer = (r: Data) => { if (!answered) { answered = true; resolve(r); } };
      beginTurn(carried, carried ? 0 : 1);
      // Environment records the cause of this process, never a later message into an existing process.
      const processCarriers = ADAPTERS[w.kind].processPerTurn || st.turn > 1 || w.launch == null ? turnCarriers() : savedCarriers(w.carriers).carriers;
      let c: Piped, h: Connection;
      try {
        const defaults = { kind: w.kind, subagentModel: w.subagent_model, subagentEffort: w.subagent_effort };
        // Its extra account, as launch saved it: the same on every turn, whoever sends it.
        const spawned = run(HARNESSES[w.kind].executable, headlessArgv({ ...defaults, model: w.model, effort: w.effort, session, initialSession, cwd: w.cwd }),
          { cwd: w.cwd, env: workerEnv(processCarriers, startEnv({ ...defaults, effort: w.effort }), process.env, workerAccount(w)?.env), stdio: ["pipe", "pipe", "ignore"], detached: process.platform !== "win32" });
        if (!piped(spawned)) { stop(spawned, { group: true }); throw new Error("Harness pipes unavailable"); }
        c = spawned;
      } catch { endTurn("not_started", null); answer({ code: "failed", why: "harness_not_started" }); return settle(); }
      child = c;
      // What it says, as events: bound to this process, and ignored once it has finished.
      const onEvent = (ev: Event | null) => {
        if (!ev || finished) return;
        if (ev.turn && !inTurn) beginTurn(); // a turn the harness started itself
        if (ev.session) {
          save({ session_id: ev.session });
          // A reserved session can exist before the task write completes.
          // Whichever arrives second acknowledges the bound start.
          if (!initialSession || taskIn) answer({ code: "prompted", session: ev.session });
        }
        if (ev.tasks != null) save({ tasks: ev.tasks });
        if (ev.tool) save({ last_tool: ev.tool, last_event_at: new Date().toISOString() }, { quiet: true });
        if (ev.activity) save({ last_event_at: new Date().toISOString() }, { quiet: true });
        // A turn the harness started without saying so (no init seen) still gets its outcome.
        if (ev.result && !inTurn) beginTurn();
        // A turn it ended as failed once stop was asked (Codex: interrupted) was stopped.
        if (ev.result) endTurn(ev.result.failed ? (stopAsked ? "stopped" : "failed") : "finished", ev.result.text, ev.result.failed ? undefined : ev.result.used);
        if (ev.result) nextHeld(); // a harness that queues: the next message the holder keeps, as a turn of its own
        if (ev.result || ev.tasks === 0) maybeClose();
      };
      conn = h = ADAPTERS[w.kind].connect(c, { cwd: w.cwd, model: w.model, effort: w.effort, session, emit: onEvent, turnCarriers: requestCarriers, processCarriers: trace?.generated ? processCarriers : {} });
      const finish = (why: string) => {
        if (finished) return; finished = true;
        // Messages it took between turns, and no turn started for them: they get one (one each, for a harness that
        // queues), ended with this process.
        if (pending && !inTurn) beginTurn();
        endTurn(stopAsked ? "stopped" : why, null);
        while (pending) { beginTurn(); endTurn(stopAsked ? "stopped" : why, null); }
        answer({ code: "failed", why: "harness_ended" });
        if (child === c) { child = null; conn = null; }
        // A message that arrived after its input closed: the next turn, on the same session, unless something of the
        // last Claude is still running in its group (never two on one session); then the message's turn is not started.
        // A harness that queues runs them one turn each, in the order they came (the first now, the rest as each turn
        // ends, from the same queue); the others take them as one. Not when this process ended before it took its
        // task (a resume would end the same way) or something of it still runs: then each gets a turn, not started.
        // Without a session (it ended during its first start) there is nothing to resume: they get their turns too.
        // Messages that come meanwhile join the queue; a stop meanwhile settles the holder itself.
        const decide = (resumable: boolean) => {
          if (settled) return;
          if (queue.length && !stopAsked) {
            const next = afterExit(queue, !!h.queues, resumable);
            queue.splice(0, next.resume ? next.carried : queue.length);
            save({ queued: queue.length });
            if (next.resume) { runHarness(next.text, st.session_id, { carried: next.carried }); return; }
            for (let i = 0; i < next.turns; i++) { beginTurn(next.carried); endTurn("not_started", null); }
          }
          settle();
        };
        if (queue.length && !stopAsked && taskIn && st.session_id) groupGone(st.harness_pgid).then(decide);
        else decide(false);
      };
      c.on("error", () => { if (c.pid == null) finish("not_started"); });
      c.on("close", () => finish("no_finish"));
      c.stdin.on("error", () => {});
      if (!c.pid) return finish("not_started");
      // What this holder started is on disk before the task goes in, or the task does not go in: it is stopped, and
      // the holder stays until it has closed.
      if (!save({ harness_pid: c.pid, harness_pgid: process.platform === "win32" ? null : c.pid, state: "working", ...(session ? {} : { session_id: null }) })) {
        refusing = "state_not_written"; stop(c, { group: true }); answer({ code: "failed", why: "state_not_written" }); return;
      }
      let buf = "";
      c.stdout.setEncoding("utf8");
      c.stdout.on("data", (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (!finished) onEvent(h.line(l)); }
      });
      // A harness that answered no (a model or session it does not have) ends that turn failed, and is let go.
      h.begin(text).then((r) => {
        if (finished) return; // it ended first: finish has answered
        if (r === true) {
          taskIn = true;
          if (initialSession && st.session_id) answer({ code: "prompted", session: st.session_id });
        } else if (r === "refused") { endTurn("failed", null); answer({ code: "failed", why: "harness_refused" }); if (h.open()) h.done(); }
        else { stop(c, { group: true }); answer({ code: "failed", why: "task_not_written" }); }
      });
      // Not named its session in time: "prompted" only once the task is in (Claude: written; Codex: its turn
      // started), else not known (Codex may still be starting, the brief not yet sent).
      setTimeout(() => answer(taskIn ? { code: "prompted", session: null } : { code: "unknown", why: "not_started_in_time" }), startMs).unref?.();
    });
    return started;
  };

  // stop: SIGTERM to the harness's group, then SIGKILL to it after the grace while Claude is still there (the
  // processes module's stop; signalled only while Claude is unreaped, so the group id is still its own). Anything of
  // the group left once Claude has gone is not signalled again (its id may be someone else's by then): it is reported,
  // and recorded.
  // Messages the holder still keeps are dropped, and counted in the answer.
  let dropped = 0;
  const stopAll = () => {
    if (!stopAsked) dropped = queue.length;
    stopAsked = true; queue.length = 0; save({ queued: 0 });
    return (stopping ??= (async () => {
      const c = child;
      // No harness running: between its exit and what the holder does next, its group may still have members
      // (reported stopped without a look).
      if (!c) { const gone = await groupGone(st.harness_pgid); settle(); return { code: gone ? "stopped" : "still_exiting", dropped }; }
      const closed = new Promise((r) => c.once("close", r));
      stop(c, { group: true });
      const gone = await Promise.race([closed.then(() => true), new Promise((r) => setTimeout(() => r(false), 6000))]);
      return { code: gone && await groupGone(process.platform === "win32" ? null : c.pid) ? "stopped" : "still_exiting", dropped };
    })());
  };

  // One message into a harness that queues, between its turns: counted as waiting before it goes in, so the turn it
  // starts takes it even when that turn begins before the write is acknowledged; taken back if it never got it.
  const handOver = async (text: string) => {
    const c = conn;
    if (!c?.open()) return null;
    pending++; sending++;
    const [carried, reply] = carryingSend(() => { turnCarriers(); return c.send(text); });
    let r; try { r = await reply; } finally { sending--; sent(carried, r?.code === "handed_to_harness"); }
    if (r?.code !== "handed_to_harness") pending = Math.max(0, pending - 1);
    return r;
  };
  // The turn after a turn: the oldest message the holder keeps. One it never got goes back to the front (it resumes
  // with the rest once the harness exits); one it refused, or ended before answering, gets a turn of its own, not run.
  const nextHeld = async () => {
    if (!conn?.queues || inTurn || pending || sending || stopAsked || !queue.length || !conn.open()) return;
    const t = queue.shift()!; save({ queued: queue.length });
    const r = await handOver(t);
    if (r?.code === "handed_to_harness") return;
    if (!r) { if (!stopAsked) { queue.unshift(t); save({ queued: queue.length }); } return; }
    beginTurn(1); endTurn(r.code === "unknown" ? "no_finish" : "not_started", null);
    nextHeld();
  };

  const handle = async (op: string, m: Data): Promise<Data> => { answering++; try { return await answerOp(op, m); } finally { answering--; } };
  // Pin the claim to this live stream. Stop sets stopAsked synchronously. Once the
  // claim is durable, start the write in this same tick, releasing the name lock before
  // awaiting it. Never put a failed notice on the queue that can resume a session.
  const notice = async (attempt: unknown): Promise<Data> => {
    const refused = { code: "refused" };
    if (w.kind !== "claude" || !channelId(attempt)) return refused;
    const { accept, finish } = await import("../../teams/continuation.ts");
    const { projectStore, retryBusy } = await import("../../teams/store.ts");
    const { loadConfig, workerDisabled } = await import("../../setup/config.ts");
    const project = projectStore(w.cwd), store = recordStore();
    const started = store.tryRead(name, (_, record) => {
      if (!record || holderRecordHash(record) !== recordHash || stopAsked || refusing || settled || !child ||
        !conn?.open() || conn.queues || !st.session_id || !inTurn || st.state !== "working" || sending || queue.length) return null;
      // The user may have turned this worker off since the lead saved the answer.
      if (workerDisabled(loadConfig().config, w)) return null;
      if (!accept(project, attempt, { name, run: w.id, gen: n, session: st.session_id, harness: w.kind })) return null;
      return { reply: answerOp("send", { text: "Your lead answered a question. Check your routr inbox." }, true) };
    });
    if (!started) return refused;
    const reply = await started.reply;
    // The holder alone knows this result. Spend up to 1,275 ms in backoff
    // on the final state write, never repeating delivery or its observation.
    if (reply.code === "handed_to_harness") {
      const recorded = await recordNotice(store, name, recordHash);
      await retryBusy(() => finish(project, attempt, "written", { recorded }), 8);
    } else if (reply.code === "refused" && reply.why === "not_written") {
      // Only the holder saw the input refusal. A channel timeout cannot prove it.
      await retryBusy(() => finish(project, attempt, "not_written"), 8);
    }
    return reply;
  };
  const answerOp = async (op: string, m: Data, linked = false): Promise<Data> => {
    if (op === "notice") return notice(m.attempt);
    if (op === "ping") return { code: "ok", recordHash, gen: n, state: st.state ?? null, queued: queue.length };
    if (op === "stop") return stopAll();
    if (op !== "start" && op !== "start_bound" && op !== "send") return { code: "refused", why: "unknown_op" };
    if (typeof m.text !== "string" || !m.text.trim()) return { code: "refused", why: "empty" };
    if (stopAsked || refusing) return { code: "refused", why: refusing ?? "stopping" };
    if (settled) return { code: "refused", why: "ended" }; // the sender starts the next generation
    if (op === "start_bound") {
      // This operation can only start a fresh process. A delayed or repeated start
      // must never be interpreted as an ordinary follow-up.
      if (child || started || st.turn || n !== 1 || w.kind !== "claude" || typeof m.session !== "string" || !UUID.test(m.session))
        return { code: "refused", why: "unknown_op" };
      return runHarness(m.text, null, { initialSession: m.session });
    }
    if (!child && !started) {
      if (op === "send" && !st.session_id) return { code: "refused", why: "no_session" }; // a follow-up is not a task
      return runHarness(m.text, op === "send" ? st.session_id : null);
    }
    // A harness that queues (each message a turn of its own): while a turn runs, or messages already wait, the
    // holder keeps it, in order, and hands it over when its turn comes (nextHeld); between turns it goes in
    // now. One queue, the holder's, for every message not yet handed over: a stop drops them all and counts
    // them, an exit resumes them in order (two lists reordered and lost messages).
    if (child && conn?.open() && conn.queues) {
      if (inTurn || pending || sending || queue.length) {
        if (queue.length >= 8) return { code: "refused", why: "queue_full" };
        queue.push(m.text); save({ queued: queue.length });
        return { code: "queued", why: "next_turn" };
      }
      const r = await handOver(m.text);
      if (r) { maybeClose(); return { code: r.code, ...(r.why ? { why: r.why } : {}) }; }
    }
    // Into the running harness while its input is open: counted on the running turn, or, between turns (or when the
    // harness says it starts the next one), on the turn it starts. A message it did not take changes no turn.
    else if (child && conn?.open()) {
      // The turn it goes into: the running one, or the next. Decided now, counted once it is in, which may be after the
      // harness has started that next turn.
      const text = m.text, into = inTurn ? st.turn : null, before = st.turn, c = conn;
      sending++;
      const [carried, reply] = carryingSend(() => c.send(text));
      let r; try { r = await reply; } finally { sending--; sent(carried, !!r && !["refused", "unknown"].includes(r.code)); }
      // It said no, or ended before saying: no turn counts it, and it is not queued (it may have taken it).
      if (r && (r.code === "refused" || r.code === "unknown")) { maybeClose(); return { code: r.code, why: r.why }; }
      if (r) {
        if (r.next !== true && into != null) addDelivered(into);
        else if (st.turn > before) addDelivered(before + 1);
        else pending++;
        maybeClose();
        return { code: r.code };
      }
      maybeClose();
      // Never got it, yet its input is open: nothing would drain a queue before it exits, so it is refused.
      if (linked || conn === c && c.open()) return { code: "refused", why: "not_written" };
    }
    // Its input has closed (it is finishing): the next turn, on the same session, once it has exited. Asked again
    // after the write: the holder may have ended or been told to stop meanwhile.
    if (settled) return { code: "refused", why: "ended" };
    if (stopAsked) return { code: "refused", why: "stopping" };
    if (queue.length >= 8) return { code: "refused", why: "queue_full" };
    queue.push(m.text); save({ queued: queue.length });
    return { code: "queued" };
  };

  for (const sig of ["SIGTERM", "SIGHUP", "SIGINT"]) process.on(sig, () => { stopAll(); });
  try {
    endpoint = endpointFor(w.id, n);
    server = await serve(dir, n, endpoint, handle);
  } catch (e) { save({ state: st.turn ? st.state : "no_task" }); markReleased(dir, n, { harness_exited: true, why: fields(e).code === "path_too_long" ? "path_too_long" : "channel_not_bound" }); return; }
  save({ state: st.turn ? "waiting" : "starting" });
  markReady(dir, n, { endpoint, pid: process.pid, at: Date.now() });
  // Started for a task that never came (the launch or send that started it failed first): say so and go.
  setTimeout(() => { if (!started && !stopping) settle(); }, noTaskMs).unref?.();
}
