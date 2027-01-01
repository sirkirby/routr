// The herdr process transport and the pane and shell helpers used by the worker commands.
import { stripVTControlCharacters } from "node:util";
import { fields } from "./fields.ts";
import { linkedFrom } from "./git-checkout.ts";
import { callHerdr, processInfo } from "./process-boundary.ts";
import { CARRIERS, FORWARDED, OWN_FOLDERS } from "./worker-env.ts";
import { realPath } from "./state-files.ts";
import { outputBudget, start } from "./processes.ts";

// A branch name launch gives `herdr worktree create`, and cleanup finds a worktree by.
export const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._\/-]{0,80}$/;
// The folder name herdr gives a branch's worktree (herdr 0.9.5, branch_to_path_slug): lowercase letters and digits,
// each run of anything else one "-", trimmed of "-"; "worktree" when nothing is left.
export const herdrWorktreeFolder = (branch: string) => branch.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "worktree";

// A POSIX shell word: plain when it is safe, single-quoted otherwise.
export const quote = (s: string) => /^[a-zA-Z0-9_./:=@+-]+$/.test(s) ? s : `'${String(s).replaceAll("'", "'\\''")}'`;

export const clean = (text: string) => stripVTControlCharacters(text).replaceAll("\r\n", "\n").split("\n")
  .map((line) => {
    const chars = []; let cursor = 0;
    for (const char of line) {
      if (char === "\r") cursor = 0;
      else if (char === "\b") cursor = Math.max(0, cursor - 1);
      else chars[cursor++] = char;
    }
    return chars.join("");
  }).join("\n").trimEnd();

// Reads are JSON in the API; some CLI releases print the text directly.
export function paneText(input: unknown): string {
  if (typeof input === "string") return input;
  if (!input || typeof input !== "object") throw new Error("Herdr returned no pane text");
  const value = fields(input);
  if (value.error || value.ok === false) throw new Error("Herdr pane read failed");
  if (Array.isArray(value) && value.every((v) => typeof v === "string")) return value.join("\n");
  if (Object.hasOwn(value, "result")) return paneText(value.result);
  for (const key of ["text", "content", "output", "lines", "screen", "snapshot", "read", "pane"]) {
    if (value[key] == null) continue;
    if (Array.isArray(value[key]) && value[key].every((v) => typeof v === "string")) return value[key].join("\n");
    try { return paneText(value[key]); } catch {}
  }
  throw new Error("Unrecognized Herdr pane-read response");
}

// The shell at the pane's prompt, from the process name herdr reports: what gets typed into it depends on this.
export function shellFamily(name: unknown) {
  const n = String(name ?? "").toLowerCase();
  if (/^(pwsh|powershell)(\.exe)?$/.test(n)) return "powershell";
  if (/^cmd(\.exe)?$/.test(n)) return "cmd";
  return "posix";
}

// A pane's own shell receives paths and environment changes in its own syntax.
// Every folder path typed into a shell goes through these, so it reaches the shell exactly or is refused.
// PowerShell ends a single-quoted string at ' and also at the smart quotes U+2018 to U+201B, and reads any two in a row
// as one: each is doubled (its tokenizer; a folder named "Chris’s" broke the line before). Checked by PowerShell's own
// parser in the tests where pwsh is installed.
const psEscape = (s: string) => String(s).replace(/['\u2018\u2019\u201A\u201B]/g, "$&$&");
export const powerShellQuote = (s: string) => `'${psEscape(s)}'`;
// cmd expands %NAME% inside quotes, and !NAME! too when delayed expansion is on, and its prompt has no way to quote
// either literally: a path holding one is refused before anything is typed, never typed changed.
export const CMD_PATH = "A cmd shell expands % and ! in a folder path even inside quotes, so routr will not type this one into it. Use a folder whose path has neither, or a pane running PowerShell.";
export const cmdTypable = (...paths: string[]) => !paths.some((p) => /[%!]/.test(String(p)));
// herdr itself types `agent start`'s arguments into a PowerShell or cmd pane (cmd through PowerShell), escaping only the
// ASCII ' (herdr 0.9.5, src/platform/mod.rs): a typographic quote ends its quoted argument. An argument holding one, a
// folder path in a harness's command, is refused before anything is typed (review of #153; PowerShell's parser refused
// both forms). routr's own lines double them.
export const HERDR_PS_QUOTE = "herdr types this worker's command into a PowerShell or cmd pane in a way that breaks at a typographic quote (‘ ’ ‚ ‛), and it would hold one in a folder path. Use a folder whose path has none, or a pane running a POSIX shell.";
export const herdrTypable = (shell: string, argv: string[]) => !["powershell", "cmd"].includes(shell) || !argv.some((a) => /[\u2018-\u201B]/.test(String(a)));
// fish reads \\ and \' as escapes even inside single quotes (its docs; fish 4.9.3, run in review of #153), and routr's
// quote and herdr's own both single-quote: a word with a backslash before another or before a quote, or ending in one,
// reaches fish changed or does not parse. Refused before anything is typed.
export const FISH_PATH = "fish reads a backslash before another backslash or a quote as an escape even inside quotes, so a folder path holding one, or ending in a backslash, would reach it changed. Use a folder whose path has none, or a pane running another shell.";
export const fishTypable = (...words: string[]) => !words.some((w) => /\\\\|\\'|\\$/.test(String(w)));
const cmdq = (s: string) => { if (!cmdTypable(s)) throw new Error(CMD_PATH); return `"${String(s).replaceAll('"', '""')}"`; };
// `unset(name)`: the shell drops a variable the worker must not have (an extra account's). The name is a registry's,
// typed as it is. Set empty is not removed: Claude Code 2.1.322 on macOS, measured 2026-11-11, then keeps its files
// under the working folder (`claude auth status` said "configDirectory": "" and "projectsDirectory": "projects").
// `set(name, dir)`: the shell takes an extra account's folder.
// They are typed only into a shell process-boundary's list names: one it calls "shell" may be csh, tcsh or xonsh,
// which take neither line, and nushell takes neither either, so an extra account is refused in any other, before
// anything is typed. So is one whose variable is removed in fish: removing the global the pane inherited leaves an
// exported universal of that name, which reaches the harness (fish 4.9.3, measured).
export const ACCOUNT_SHELL = "routr gives an extra account its folder only in a pane running sh, bash, zsh, PowerShell or cmd, or fish for an account whose folder is set. Use a pane running one of those, or launch it headless or in the Herdr app, which work from any shell.";
export const accountTypable = (name: unknown) => /^(?:bash|zsh|fish|sh|pwsh|powershell|cmd)(?:\.exe)?$/i.test(String(name ?? ""));
type Shell = { cd(dir: string): string; unset(name: string): string; set(name: string, dir: string, fish?: boolean): string };
export const SHELLS: Record<ReturnType<typeof shellFamily>, Shell> = {
  posix: {
    cd: (dir) => `cd -- ${quote(dir)}`,
    unset: (name) => `unset ${name}`,
    set: (name, dir, fish) => (fish ? `set -gx ${name} ${quote(dir)}` : `export ${name}=${quote(dir)}`),
  },
  powershell: {
    cd: (dir) => `Set-Location -LiteralPath ${powerShellQuote(dir)}`,
    unset: (name) => `Remove-Item -LiteralPath Env:${name} -ErrorAction SilentlyContinue`,
    set: (name, dir) => `$env:${name}=${powerShellQuote(dir)}`,
  },
  cmd: {
    cd: (dir) => `cd /d ${cmdq(dir)}`,
    unset: (name) => `set ${name}=`,
    set: (name, dir) => `set ${cmdq(`${name}=${dir}`)}`,
  },
};

export function shellPrompt(text: string) {
  const lines = clean(text).split("\n");
  const last = lines.at(-1)?.trim() ?? "";
  // Only the current line counts: answered questions remain in scrollback.
  if (/[?？]\s*(?:\([^\n]*\)|\[[^\n]*\])?\s*$/.test(last)
    || /(?:\[[yn](?:es)?\/[yn](?:o)?\]|\([yn](?:es)?\/[yn](?:o)?\)|:)\s*$/i.test(last)
    || /^(?:>|quote>|dquote>|heredoc>)$/.test(last)) return "question";
  // Windows: PowerShell's `PS C:\path>`, cmd's `C:\path>`, and herdr's `user@host C:\path>` (Windows 11,
  // 2026-11-02). Match the whole prompt: treating its user/host prefix as arbitrary output timed out before start.
  if (/^(?:PS |[^\s<>|?@]+@[^\s<>|?@]+\s+)?[A-Za-z]:\\[^<>|?*\n]*>$/.test(last)) return "ready";
  if (/\d(?:\.\d+)?%$/.test(last)) return "unrecognized"; // A stalled progress meter is not a zsh prompt.
  if (/^(?:.*\s)?[❯❱➜λ\uE0B0\uE0B1]$/.test(last) || /(?:^|\S.*)[\s]*[$%#]$/.test(last)) return "ready";
  return last ? "unrecognized" : "waiting";
}

// Settling is additional evidence, not permission to type into arbitrary stable output.
export const promptSettled = (text: string, previous: string | null) => {
  const screen = clean(text).trim();
  return !!screen && typeof previous === "string" && screen === clean(previous).trim();
};

// One herdr command. The timeout answers by itself, then kills: waiting for `close` after the kill (as before)
// kept the call pending past its timeout whenever something else still held the pipes, e.g. on Windows a herdr
// started through cmd.exe, where the kill reaches cmd.exe and not the hung client below it. Only the child is
// killed, never its tree: a herdr client may have started the herdr server, the user's whole session. Our ends
// of the pipes are closed and the child unref'd, so a client that lingers holds neither this call nor routr's
// exit. `via` is a test seam (the processes module's start).
type Reply = { ok: boolean; data: unknown };
type ProcessInfo = NonNullable<ReturnType<typeof processInfo>>;
type Call = (args: string[], shown?: string[], soft?: boolean) => Promise<Reply>;
type Split = { shown?: boolean; pane?: string | null; env?: NodeJS.ProcessEnv };
function transport(args: string[], timeout: number, { via = start, timeoutCode = "timeout" } = {}): Promise<Reply | null> {
  return new Promise((done, reject) => {
    const child = via("herdr", args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "", settled = false;
    const settle = <T>(f: (value: T) => void, v: T) => { if (settled) return; settled = true; clearTimeout(timer); f(v); };
    const abort = (code?: string) => {
      settle(done, code ? { ok: false, data: { error: { code } } } : null);
      try { child.kill("SIGKILL"); } catch {}
      try { child.stdout!.destroy(); child.stderr!.destroy(); child.unref?.(); } catch {}
    };
    const timer = setTimeout(() => abort(timeoutCode), Math.max(1, Math.min(timeout, 2147483647)));
    const fits = outputBudget(() => abort());
    child.stdout!.on("data", s => { if (!settled && fits(s)) stdout += s; });
    child.stderr!.on("data", s => { if (!settled && fits(s)) stderr += s; });
    child.on("error", (e) => settle(reject, e));
    child.on("close", (code) => {
      if (settled) return;
      let data: unknown;
      try { data = JSON.parse(code === 0 ? stdout : stderr || stdout); }
      catch { data = code === 0 ? stdout : { error: { code: "herdr_failed", message: (stderr || stdout || "Herdr timed out").trim() } }; }
      settle(done, { ok: code === 0 && !fields(data).error, data });
    });
  });
}

// A pane's recent lines with the terminal's wrapping undone (herdr's recent-unwrapped): a line wider than the pane is
// one line again. The shell wait reads them only to finish a prompt the visible screen shows wrapped (shellLine).
export const promptReadArgs = (pane: string) => ["pane", "read", pane, "--source", "recent-unwrapped", "--lines", "40"];

// A pane as routr reads and types into it, through `call` (one herdr command, which throws on failure): its screen,
// its recent lines unwrapped (promptReadArgs), and its processes. Launch drives the user's panes with it.
export const paneView = (call: Call, pane: string) => ({
  read: async () => paneText((await call(["pane", "read", pane, "--source", "visible"])).data),
  unwrapped: async () => paneText((await call(promptReadArgs(pane))).data),
  info: async () => {
    const data = (await call(["pane", "process-info", "--pane", pane])).data;
    return processInfo(fields(fields(data).result).process_info);
  },
});

// A new pane, in `cwd`: beside the caller's (`--current`), or beside `pane` (a worktree's root pane, which launch then
// closes). Its shell gets each trace-context carrier as `--env NAME=VALUE`, from `carriers` (worker-env's, checked): the
// only herdr start with an environment option (0.9.5: `worktree create` and `agent start` have none). Measured
// 2026-10-24, herdr 0.9.5 on macOS zsh: values holding `,` `=` TAB `"` `'` `&` `!` `%` and spaces reached the pane's
// shell byte for byte. A pane starts from the herdr server's environment, and herdr's pane filter keeps the three names
// (herdr 0.9.5's source, read 2026-10-25): so each of the three routr does not forward, absent or withheld, is passed
// empty, and the worker never gets a context the server inherited when it started, from another trace. OpenTelemetry's
// environment-carrier rules read an empty value as absent. herdr is started directly, never through a shell, so nothing
// here is quoted. `shown: true` is the same command as output may carry it: each forwarded value replaced by FORWARDED
// (an empty one has nothing to hide). smoke:carriers splits with this too.
// Other launch environment (subagent fallbacks) uses the same split boundary, with its values shown normally, but for
// the lead's ROUTR_HOME, a path, shown as FORWARDED like a config location.
export const splitArgs = (direction: string, cwd: string, carriers: NodeJS.ProcessEnv = {}, { shown = false, pane = null, env = {} }: Split = {}) => ["pane", "split", ...(pane ? [pane] : ["--current"]),
  "--direction", direction, "--cwd", cwd, "--no-focus",
  ...CARRIERS.flatMap((name) => ["--env", `${name}=${!Object.hasOwn(carriers, name) ? "" : shown ? FORWARDED : carriers[name]}`]),
  ...Object.entries(env).flatMap(([name, value]) => ["--env", `${name}=${shown && name === OWN_FOLDERS ? FORWARDED : value}`])];

// One split through `call(args, shown, tolerate)` (one herdr command, which throws on failure unless `tolerate`; `shown`
// is the command as output may carry it): the new pane's id.
export async function splitPane(call: Call, direction: string, cwd: string, carriers: NodeJS.ProcessEnv, { pane = null, env = {} }: Split = {}) {
  const r = await call(splitArgs(direction, cwd, carriers, { pane, env }), splitArgs(direction, cwd, carriers, { pane, env, shown: true }));
  const id = fields(fields(fields(r.data).result).pane).pane_id;
  if (typeof id !== "string" || !id) throw new Error("Herdr split returned no pane id");
  return id;
}

// `herdr worktree create`, as launch gives it: a new worktree on `branch` (from `base`, as herdr takes it), opened as a
// workspace with one shell pane, its root pane.
// herdr makes a worktree only from a repository's main checkout (0.9.5 refuses a linked one, `linked_worktree_source`)
// and resolves `--base` there. From a linked worktree launch names the main checkout and gives the base as the commit
// it names in the launch's folder (HEAD with no base), which is where a headless launch from that folder starts.
export function worktreeArgs(cwd: string, branch: string, base: string | null = null) {
  const linked = linkedFrom(cwd, base), from = linked?.start ?? base;
  return ["worktree", "create", "--cwd", linked?.main ?? cwd, "--branch", branch, ...(from ? ["--base", from] : []), "--no-focus"];
}
// The worker's pane in a worktree herdr just opened. herdr opens the root pane from its server's environment (worktree
// create takes none), which can hold a trace context the server inherited from another trace; so the worker's pane is
// a split of the root pane, in the worktree, with routr's carriers (splitArgs), and the root pane is closed after it:
// closing a workspace's only pane closes the workspace. Measured 2026-10-25, herdr 0.9.5 on macOS: the split's shell
// had the values byte for byte, and the close left the workspace open with only the new pane. Throws when the split
// fails; a close that fails leaves an extra shell pane and is returned, not thrown, for the caller to decide (launch
// ends there; smoke:carriers fails its check): { pane, closed }.
// `call` as splitPane's. smoke:carriers runs this too.
export async function worktreePane(call: Call, root: string, cwd: string, carriers: NodeJS.ProcessEnv, { env = {} }: Split = {}) {
  const pane = await splitPane(call, "right", cwd, carriers, { pane: root, env });
  const close = ["pane", "close", root];
  let closed = null; try { closed = await call(close, close, true); } catch {}
  return { pane, closed: closed?.ok === true };
}

// Measured 2026-10-24, herdr 0.9.5 on macOS: 3 of 4 worktree launches got an unreadable process-info answer
// during zsh startup; the same pane answered later. An unreadable look proves neither readiness
// nor exit. Only waits use this; cleanup must still refuse when it cannot tell what runs in a pane.
async function processesWhileWaiting(pane: ReturnType<typeof paneView>) {
  try { return await pane.info(); }
  catch (e) { if (fields(e).code !== "herdr_invalid_response") throw e; return null; }
}

// The state of the shell's current line (shellPrompt), from the visible screen; when its last row is not a state routr
// can act on (unrecognized), or reads as a question, from the pane's last line unwrapped, but only when that line is
// the screen's own wrapped: two or more of the visible screen's last rows, in order, are exactly it, apart from spaces
// where a row ends (a row can end where the line had one). A visible question gives way only to a ready prompt.
// Measured 2026-10-26, herdr 0.9.5 on Windows 11 (PowerShell 5.1): a worktree pane split to 57 columns showed
// `PS C:\Users\…\routr-smoke-…>` over two rows, its last row no drive path, and the wait ran out at 30 s;
// recent-unwrapped gave it on one line. A prompt wrapped just before its `>` leaves a row that reads as a continuation
// question. The visible screen stays the authority: herdr's recent range reaches into scrollback under a blank screen
// and can miss the top of an alternate screen taller than the rows read (its 0.9.5 source), and a line that only ends
// like the last row may be another one. `unwrapped()` is read only when needed.
export async function shellLine(text: string, unwrapped: () => Promise<string>) {
  const state = shellPrompt(text);
  if (state !== "unrecognized" && state !== "question") return state;
  const rows = clean(text).split("\n"), line = clean(await unwrapped()).split("\n").at(-1)!.trim();
  if (!wrappedOnScreen(rows, line)) return state;
  const joined = shellPrompt(line);
  return state === "unrecognized" || joined === "ready" ? joined : state;
}
const wrappedOnScreen = (rows: string[], line: string) => {
  for (let k = 2; line && k <= rows.length; k++) {
    let at = 0, same = true;
    for (const row of rows.slice(-k).map((r) => r.trim())) {
      if (!row || !line.startsWith(row, at)) { same = false; break; }
      at += row.length;
      while (/\s/.test(line[at] ?? "")) at++;
    }
    if (same && at === line.length) return true;
  }
  return false;
};

// A time budget for a sequence of herdr calls: `remaining(minimum)` is what is left, and throws `message` when less
// than minimum (default 1 ms) remains. A wait can stop before giving herdr a timeout too short to answer.
export function deadline(timeout: number, now: () => number, message: string) {
  const began = now();
  return (minimum = 1) => {
    const ms = Math.floor(timeout - (now() - began));
    if (!Number.isFinite(ms) || ms < minimum) throw new Error(message);
    return ms;
  };
}

// Wait until a pane's shell sits at a settled prompt. Anything the shell asks first (its plugins, its startup files)
// stops the wait and is returned with the screen: routr answers no question, the orchestrator reads it and decides.
// (A dotenv plugin's "Source it?" was once answered here; the next plugin would have needed its own rule. The standard
// signal would be the shell's own prompt marks, OSC 133, which herdr parses but does not expose yet.)
// `pane` is { read(): screen text, unwrapped(): its lines unwrapped, info(): herdr's process_info }.
// Something else running in the pane is
// waited out (new shells and directory hooks run short commands), unless `refuseBusy` (a pane adopted from the caller).
// `cwd`, when given, must be where the shell is. Returns { ok: true, name, cwd } or { ok: false, why, text }.
export async function waitForShell(pane: ReturnType<typeof paneView>, { sleep, remaining, cwd, refuseBusy = false, onShell }: {
  sleep(ms: number): Promise<unknown>; now?: () => number; remaining: ReturnType<typeof deadline>; cwd?: string; refuseBusy?: boolean; onShell?: (name: string) => void }) {
  let previous = null, unreadable = false;
  const left = (minimum = 1) => {
    try { return remaining(minimum); }
    catch (e) { if (unreadable) throw new Error("The pane's processes could not be read before the shell readiness deadline"); throw e; }
  };
  // Near the deadline, a poll's pause can leave herdr only a few ms to answer. Do not start a
  // read with less than 50 ms; if a read spends the deadline, report that deadline, not an unreachable herdr.
  const look = async <T>(read: () => Promise<T>) => {
    left(50);
    try { return await read(); }
    catch (e) { if (fields(e).timedOut) left(); throw e; }
  };
  const pause = () => sleep(Math.min(250, left()));
  for (;;) {
    const text = await look(() => pane.read());
    const read = await look(() => processesWhileWaiting(pane));
    unreadable = read == null;
    const info: Partial<ProcessInfo> = read ?? {}; // no process information: the shell is waited for, like a busy one
    const fail = (why: string) => ({ ok: false as const, why, text });
    const processes = info.foreground_processes ?? [];
    const shell = processes.find((p) => p.pid === info.shell_pid);
    if (shell) onShell?.(shell.name);
    if (processes.some((p) => p.pid !== info.shell_pid)) {
      if (refuseBusy) return fail("Pane has a foreground process; refusing to type shell input");
      previous = null; await pause(); continue;
    }
    if (!shell) { previous = null; await pause(); continue; }
    const state = await shellLine(text, () => look(() => pane.unwrapped()));
    if (state === "question") return fail("The shell asked a question before its prompt");
    // Even a recognized prompt must settle while the shell remains in the foreground.
    if (state === "ready" && promptSettled(text, previous)) {
      // A folder that is gone (removed while the launch waited) is a person's call, not a crash.
      let here, there;
      if (cwd && typeof shell.cwd !== "string") return fail("The pane's shell did not say which folder it is in");
      try { here = cwd && realPath(shell.cwd!); there = cwd && realPath(cwd); }
      catch (e) { return fail(fields(e).code === "ENOENT" ? `The pane's folder is gone (${shell.cwd}), or the one asked for (${cwd})` : `The pane's folder cannot be read (${fields(e).code ?? e})`); }
      if (cwd && here !== there) return fail("Shell is at a prompt in the wrong directory");
      return { ok: true as const, name: shell.name, cwd: shell.cwd };
    }
    previous = text;
    await pause();
  }
}

export const runHerdr = (args: string[], timeout: number, options?: { via?: typeof start }) => callHerdr((a) => transport(a, timeout, options), args, timeout);

// The server timing out a slice is normal. A client that never answers even
// after that deadline is a failed wait, not a reason to start another one.
export async function waitPaneAgent(pane: string, ms: number, run: Parameters<typeof callHerdr>[0] =
  (args, timeout) => transport(args, timeout, { timeoutCode: "client_timeout" })) {
  const waited = await callHerdr(run, ["agent", "wait", pane, "--timeout", String(ms)], ms + 1000);
  return waited.ok || waited.data.error?.code === "timeout";
}
