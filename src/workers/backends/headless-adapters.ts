// How each harness runs headless, under the holder (headless.ts): its arguments, its protocol on standard input and
// output, and the reader of its stream. One adapter each, in ADAPTERS below; what was measured of each:
// Claude, measured as prototypes p34 (2026-10-21) and p36 (2026-10-22,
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
type ChildProcess = ReturnType<typeof start>;
import { fields } from "../../platform/fields.ts";
import { textOf } from "../../platform/process-boundary.ts";
import { plan, subagentDefaults } from "../../harnesses/start-plan.ts";
import { CARRIERS } from "../../platform/worker-env.ts";
import type { start } from "../../platform/processes.ts";
import { agyCount } from "../../ledger/used.ts";

export type Piped = ChildProcess & { stdin: NonNullable<ChildProcess["stdin"]>; stdout: NonNullable<ChildProcess["stdout"]> };
export function piped(c: ChildProcess): c is Piped { return !!c.stdin && !!c.stdout; }
export type Data = Record<string, unknown>;
type Rpc = { result?: unknown; error?: unknown };
export type Event = { turn?: boolean; session?: string; tasks?: number; activity?: boolean; tool?: string; id?: string | null;
  result?: { failed: boolean; text: string | null; used?: ReturnType<typeof agyCount> }; reply?: Rpc & { id: unknown }; request?: unknown };
type Read = (line: string) => Event | null;
type Started = boolean | "refused";
export type Send = { code: "handed_to_harness" | "accepted" | "unknown" | "refused"; next?: boolean | null; why?: string };
export type Connection = { queues?: boolean; begin(text: string): Promise<Started>; send(text: string): Promise<Send | null>; line: Read; open(): boolean; done(): void };
type Args = { kind?: string; cwd?: string; model?: string; effort?: string | null; session?: string | null; subagentModel?: string; subagentEffort?: string };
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
    argv: ({ model, effort, session }) => [...STREAM, ...plan({ kind: "claude", model, effort }).argv, ...(session ? ["--resume", session] : [])],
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
export const headlessArgv = ({ kind = "claude", model, effort, session, cwd, subagentModel, subagentEffort }: Args) => {
  const defaults = subagentDefaults({ kind, subagentModel, subagentEffort });
  return [...ADAPTERS[kind].argv({ model, effort, session, cwd }), ...defaults.argv];
};
