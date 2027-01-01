// One vocabulary for herdr and git failures. Callers (including injected transports) cross this boundary before
// inspecting results; process messages and unrecognised structured values never become routr's prose.
import { isAbsolute, win32 } from "node:path";
import { doNext } from "../cli/next.ts";
import { HARNESSES, KINDS } from "../harnesses/harnesses.ts";
import { sessionId } from "../observability/trace-context.ts";
import type { Step } from "../cli/next.ts";
import { agentName, terminalId } from "./herdr-ids.ts";
import { probe } from "./processes.ts";
import { fields } from "./fields.ts";
const registry: Record<string, { label: string; herdrAlso?: string[] }> = HARNESSES;
const kindOf = (name: unknown) => typeof name === "string"
  ? KINDS.find((kind) => name === kind || registry[kind].herdrAlso?.includes(name)) ?? "another agent"
  : "another agent";
const states = new Set(["idle", "working", "blocked", "done"]);
export const agentState = (s: unknown) => typeof s === "string" && states.has(s) ? s : "unknown";
export const stateWords = (s: string) => s === "unknown" ? "in a state routr does not know" : s;
const absolutePath = (s: unknown): s is string => typeof s === "string" && s.length > 0 && !/[\x00-\x1f\x7f]/.test(s) && (isAbsolute(s) || win32.isAbsolute(s));
const folder = (s: unknown): s is string => absolutePath(s) && s.length <= 512;
export const herdrId = (s: unknown): s is string => typeof s === "string" && s.length > 0;
const id = herdrId;
const knownErrors = new Set(["timeout", "agent_not_running", "agent_not_found", "agent_not_ready", "agent_prompt_stalled", "server_not_running", "agent_blocked", "pane_not_found", "agent_launch_pending"]);
export function processFailure(tool: "git" | "herdr", args: string[], code: string, missing = false) {
  const command = args.slice(0, 2).join(" ");
  const call = `${tool} ${command}`;
  const why = missing ? "herdr is not installed or not on PATH (herdr_unreachable)." : code.endsWith("unreachable") ? `${call} did not answer (${code}).`
    : code.endsWith("invalid_response") ? `${call} returned an answer routr cannot read (${code}).`
    : `${tool} refused ${command} (${code}).`;
  return { ok: false as const, code, why, ...(missing ? { missing: true, next: [doNext("Install herdr or put its executable on PATH, then retry this command")] } : {}) };
}
export const processError = (r: { why: string; code: string; data?: unknown }) => Object.assign(new Error(r.why), { code: r.code, timedOut: fields(fields(r.data).error).code === "timeout" });
// A pane's raw process list is also read through injected clients. Check both at this boundary.
export function processInfo(value: unknown) {
  const { shell_pid, foreground_process_group_id: group, foreground_processes: rows } = fields(value);
  if (typeof shell_pid !== "number" || !Number.isInteger(shell_pid) || !Array.isArray(rows)) return null;
  const foreground_processes = [];
  for (const row of rows) {
    const { pid, name, cwd } = fields(row);
    if (typeof pid !== "number" || !Number.isInteger(pid)) return null;
    // Only a known shell name is needed; arbitrary process names never leave the boundary.
    const shell = typeof name === "string" && /^(?:bash|zsh|fish|sh|nu|pwsh|powershell|cmd)(?:\.exe)?$/i.test(name);
    foreground_processes.push({ pid, name: shell ? name : "shell", ...(folder(cwd) ? { cwd } : {}) });
  }
  return { shell_pid, foreground_processes,
    ...(typeof group === "number" && Number.isSafeInteger(group) && group > 1 ? { foreground_process_group_id: group } : {}) };
}

type HerdrResponse = { ok?: boolean; data?: unknown; code?: string; missing?: boolean };
type HerdrResult = { ok: true; data: unknown } | (ReturnType<typeof processFailure> & { data: { error?: { code?: string } } });
export function herdrResult(args: string[], r: HerdrResponse | null): HerdrResult {
  if (r?.ok !== true) {
    const value = fields(fields(r?.data).error).code, raw = typeof value === "string" ? value : "";
    if (r?.code && ["herdr_unreachable", "herdr_refused", "herdr_invalid_response"].includes(r?.code)) return { ...processFailure("herdr", args, r.code, r.missing === true), data: { error: { ...(knownErrors.has(raw) ? { code: raw } : {}) } } };
    const code = !r || ["timeout", "connect_failed", "server_not_running"].includes(raw) ? "herdr_unreachable" : "herdr_refused";
    return { ...processFailure("herdr", args, code), data: { error: { ...(knownErrors.has(raw) ? { code: raw } : {}) } } };
  }
  const invalid = () => ({ ...processFailure("herdr", args, "herdr_invalid_response"), data: {} });
  let data = r.data;
  if (fields(data).error || fields(data).ok === false) return herdrResult(args, { ok: false, data });
  const key = args.slice(0, 2).join(" "), result = fields(data).result, v = fields(result);
  // `pane run` answers with empty stdout on success in herdr 0.9.5. Older herdr printed a JSON result.
  if ((data == null || data === "") && key === "pane run") return { ok: true, data: { result: {} } };
  if ((data == null || data === "") && key !== "pane read") return { ...processFailure("herdr", args, "herdr_unreachable"), data: {} };
  if ((!data || typeof data !== "object" || Array.isArray(data)) && key !== "pane read") return invalid();
  if (key === "pane get") {
    const p = fields(v.pane);
    if (!id(p?.pane_id)) return invalid();
    const session = fields(p.agent_session), sid = session.kind === "id" ? sessionId(session.value) : null;
    data = { result: { pane: { pane_id: p.pane_id,
      ...(terminalId(p.terminal_id) ? { terminal_id: p.terminal_id } : {}),
      ...(sid ? { agent_session: { kind: "id", value: sid } } : p.agent_session == null ? {} : { agent_session: { kind: "unknown" } }) } } };
  } else if (key === "agent get") {
    if (!result || typeof result !== "object") return invalid();
    const g = v.agent == null ? null : fields(v.agent);
    if (g != null && (typeof v.agent !== "object" || Array.isArray(g))) return invalid();
    data = { result: { agent: g == null ? null : { agent: kindOf(g.agent),
      agent_status: agentState(g.agent_status), ...(typeof g.interactive_ready === "boolean" ? { interactive_ready: g.interactive_ready } : {}),
      // What a pane worker is followed by: the terminal in that pane, and herdr's count of its state changes.
      ...(terminalId(g.terminal_id) ? { terminal_id: g.terminal_id } : {}), ...(agentName(g.name) ? { name: g.name } : {}), ...(typeof g.state_change_seq === "number" && Number.isSafeInteger(g.state_change_seq) && g.state_change_seq >= 0 ? { state_change_seq: g.state_change_seq } : {}),
      ...(folder(g.foreground_cwd ?? g.cwd) ? { cwd: g.foreground_cwd ?? g.cwd, foreground_cwd: g.foreground_cwd ?? g.cwd } : {}) } } };
  } else if (key === "agent explain") {
    const x = result ?? data;
    if (!x || typeof x !== "object") return invalid();
    if (!Object.hasOwn(x, "state")) return { ok: true, data: {} };
    const rule = fields(fields(x).matched_rule).id, rules = fields(x).manifest_version;
    data = { state: agentState(fields(x).state), ...(typeof rule === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(rule) ? { matched_rule: { id: rule } } : {}),
      ...(typeof rules === "string" && /^\d{4}\.\d{2}\.\d{2}\.\d+$/.test(rules) ? { manifest_version: rules } : {}) };
  } else if (key === "pane process-info") {
    const process_info = processInfo(v.process_info);
    if (!process_info) return invalid();
    data = { result: { process_info } };
  } else if (key === "pane list") {
    // A pane's id from the list is used as an identifier (a worker is followed to the pane its terminal is in): only
    // one of an identifier's shape is taken.
    if (!Array.isArray(v?.panes) || v.panes.some((p) => !id(p?.pane_id) || !terminalId(p.pane_id))) return invalid();
    data = { result: { panes: v.panes.map((p) => ({ pane_id: p.pane_id, ...(id(p.workspace_id) ? { workspace_id: p.workspace_id } : {}), ...(terminalId(p.terminal_id) ? { terminal_id: p.terminal_id } : {}), agent_status: agentState(p.agent_status) })) } };
  } else if (key === "pane split" || key === "pane current") {
    if (!id(fields(v.pane).pane_id)) return invalid();
    data = { result: { pane: { pane_id: fields(v.pane).pane_id } } };
  } else if (key === "pane layout") {
    const panes = fields(v.layout).panes;
    if (!Array.isArray(panes) || panes.some((p) => !id(p?.pane_id) || !Number.isFinite(p.rect?.width) || !Number.isFinite(p.rect?.height))) return invalid();
    data = { result: { layout: { panes: panes.map((p) => ({ pane_id: p.pane_id, rect: { width: p.rect.width, height: p.rect.height } })) } } };
  } else if (key === "worktree create") {
    if (!id(fields(v.root_pane).pane_id) || !absolutePath(fields(v.worktree).path)) return invalid();
    data = { result: { root_pane: { pane_id: fields(v.root_pane).pane_id }, worktree: { path: fields(v.worktree).path },
      ...(id(fields(v.workspace).workspace_id) ? { workspace: { workspace_id: fields(v.workspace).workspace_id } } : {}) } };
  } else if (key === "worktree list") {
    const source = fields(v.source).source_checkout_path ?? fields(v.source).repo_root;
    if (!absolutePath(source) || !Array.isArray(v?.worktrees) || v.worktrees.some((w) => !absolutePath(w?.path) || (w.branch != null && !id(w.branch)))) return invalid();
    data = { result: { source: { source_checkout_path: source }, worktrees: v.worktrees.map((w) => ({ path: w.path, branch: w.branch ?? null,
      is_linked_worktree: w.is_linked_worktree === true, is_prunable: w.is_prunable === true, is_detached: w.is_detached === true,
      ...(id(w.open_workspace_id) ? { open_workspace_id: w.open_workspace_id } : {}) })) } };
  } else if (key === "workspace list") {
    if (!Array.isArray(v?.workspaces)) return invalid();
    if (v.workspaces.some((w) => !id(w?.workspace_id)
      || (w.worktree?.is_linked_worktree !== undefined && typeof w.worktree.is_linked_worktree !== "boolean")
      || (w.worktree?.is_linked_worktree === true && !absolutePath(w.worktree.checkout_path)))) return invalid();
    // A checkout path is kept for every workspace that has one, a source checkout's too (smoke:carriers finds its own by it).
    data = { result: { workspaces: v.workspaces.map((w) => ({ workspace_id: w.workspace_id, ...(absolutePath(w.worktree?.checkout_path) ? { worktree: {
      ...(typeof w.worktree.is_linked_worktree === "boolean" ? { is_linked_worktree: w.worktree.is_linked_worktree } : {}), checkout_path: w.worktree.checkout_path, ...(absolutePath(w.worktree.repo_root) ? { repo_root: w.worktree.repo_root } : {}) } } : w.worktree != null && w.worktree.is_linked_worktree !== false ? { worktree: {} } : {}) })) } };
  } else if (key === "agent prompt" || key === "agent wait") {
    // Only lifecycle values are permitted to escape a prompt/wait answer.
    data = { result: { ...(v?.state != null ? { state: agentState(v.state) } : {}) } };
  } else if (key !== "pane read") data = { result: {} }; // successful actions carry no free text
  return { ok: true, data };
}
export async function callHerdr(run: (args: string[], ms: number) => Promise<HerdrResponse | null>, args: string[], timeout: number) {
  try { return herdrResult(args, await run(args, timeout)); }
  catch (e) { return { ...processFailure("herdr", args, "herdr_unreachable", fields(e).code === "ENOENT"), data: {} }; }
}
const gitReads = (args: string[]) => ["rev-parse", "status", "ls-files", "for-each-ref"].includes(args[0]) || args[0] === "worktree" && args[1] === "list";
// For a git child lost inside its start (the process runner's `lost`): a read is started once more; an action ran,
// and its exit code is all its caller uses.
// Cleanup and launch need complete Git listings of any size. A wait's optional
// status summary has its own smaller budget and takes no optional Git locks.
export function probeGit(dir: string, args: string[], timeoutMs: number, { optionalStatus = false } = {}) {
  return probe("git", ["-C", dir, ...(optionalStatus ? ["--no-optional-locks"] : []), ...args],
    { timeoutMs, maxBytes: optionalStatus ? 16 * 1024 * 1024 : Infinity, separate: true, lost: gitReads(args) ? "again" : "code" });
}
export async function callGit(run: (dir: string, args: string[]) => Promise<{ code: number | null; out: string } | null>, dir: string, args: string[]) {
  let r;
  try { r = await run(dir, args); } catch {}
  if (!r) return processFailure("git", args, "git_unreachable");
  if (r.code !== 0) return processFailure("git", args, "git_refused");
  const reads = gitReads(args);
  const invalid = () => processFailure("git", args, "git_invalid_response");
  if (reads && typeof r.out !== "string") return invalid();
  if (!reads) return { ok: true as const, code: 0, out: "" };
  const out = r.out;
  const relative = (p: string) => p.length > 0 && !isAbsolute(p) && !win32.isAbsolute(p) && !p.split(/[\\/]/).some((s) => s === ".." || s === ".");
  const records = out.split("\0").filter(Boolean);
  const status = () => {
    for (let i = 0; i < records.length; i++) {
      const row = records[i];
      if (!/^[ MADRCU?!T][ MADRCU?!T] /.test(row) || !relative(row.slice(3))) return false;
      if (/[RC]/.test(row.slice(0, 2)) && !relative(records[++i] ?? "")) return false;
    }
    return true;
  };
  const top = () => { const p = out.replace(/\r?\n$/, ""); return p.length > 0 && !/[\r\n\0]/.test(p) && (isAbsolute(p) || win32.isAbsolute(p)); };
  const valid = args[0] === "rev-parse" && args.includes("--show-toplevel") ? top()
    : args[0] === "rev-parse" ? /^[0-9a-f]{40,64}\s*$/.test(out)
    : args[0] === "status" ? !out || out.endsWith("\0") && status()
    : args[0] === "ls-files" ? !out || out.endsWith("\0") && records.every((s) => /^[A-Za-z?] /.test(s) && relative(s.slice(2)))
    : args[0] === "for-each-ref" ? !out.trim() || out.trim().split("\n").every((s) => /^refs\/(?:heads|remotes|tags)\/\S+$/.test(s))
    : out.trim().split(/\r?\n\r?\n/).every((block) => /^worktree .+\r?\n(?:HEAD [0-9a-f]{40,64}|bare)(?:\r?\n|$)/.test(block)); // a bare repository's own record has no HEAD
  if (!valid) return invalid();
  return { ok: true as const, code: 0, out };
}

// Recovery from a missing executable is the same in every command, even when the failed read was tolerated.
export function processSteps<T extends { ok: boolean; next?: Step[] }>(out: { next: Step[] }, result: T) {
  for (const step of result.next ?? []) if (!out.next.some((s) => s.why === step.why)) out.next.push(step);
  return result;
}

// Read the normalized fields of an agent get result.
export const resultOf = (data: unknown) => fields(fields(data).result);
export const textOf = (s: unknown) => typeof s === "string" ? s : undefined;
export const agentOf = (data: unknown) => {
  const value = resultOf(data).agent;
  if (value == null) return null;
  const a = fields(value);
  return { agent: textOf(a.agent), agent_status: textOf(a.agent_status) ?? "unknown", interactive_ready: a.interactive_ready,
    state_change_seq: typeof a.state_change_seq === "number" ? a.state_change_seq : null, cwd: textOf(a.foreground_cwd ?? a.cwd), terminal_id: textOf(a.terminal_id), name: textOf(a.name) };
};
