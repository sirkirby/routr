// Everything routr knows about each harness, in one place: adding a harness is one entry here (and its row in
// docs/harnesses.md). Launch flags are measured; see docs/harnesses.md. Every field below that the rest of
// routr reads is checked on every entry by a test (FIELDS in test/harnesses/harnesses.test.mjs), so a new harness missing one fails.
// A harness whose sessions can lead a local team has an entry in the lead table too (teams/leads.ts), under the same key.
//   label, executable: how it is named to a person, and the command that starts it. installAs: how the install hint
//     names it ("Grok Build (grok)": the command, where the name does not already say it). shortLabel: its name in a
//     sentence that names several, or names it again ("Claude", where the label is "Claude Code").
//   wake: does a background command ending start a turn? May routr prompt an idle terminal? Can a hook continue a turn for mail?
//     queue: where the harness can take the notice itself, its arguments for that session.
//   app: the name it gives itself in program status, which herdr-core shows.
//   herdrAlso: other kinds herdr's agent get gives it besides routr's id, which is the kind routr starts it as (herdr
//     0.9.5 calls Grok Build started by its `cursor-agent` link `cursor`).
//   before: a tool the harness is replacing, which routr does not run: its command, and what doctor and setup go on to
//     say when that command is on the machine and the harness's own is not.
//   skills: the skills folder it reads, when not the shared ~/.agents/skills (routr's skills are linked there on
//     install, when the folder above it exists: that harness is set up on this machine).
//   permissions, model, effort: its permissive flags and model/effort syntax. effortValue(level): the value passed
//     after `effort`, when not the level itself. autoEffort: the effort that means "the model's own default", passed
//     as no flag at all, and autoEffortMeans what choosing it means, as setup says. noEffort: why a separate effort is
//     refused. effortInId: beside `effort`, a model id may end in the effort, which the run has when no flag is passed.
//     dirFlag: the flag naming the working directory, for a harness that ignores its current one. notes(model, effort): what launch tells the orchestrator about this start.
//   remembersEffort: it keeps an explicit effort as the user's default for that model, so launch asks the lead to check
//     the effort in force in this panel of its screen (Kiro's /effort: above its entry).
//   otelProvider: its OpenTelemetry `gen_ai.provider.name` on a headless worker's turn (docs/opentelemetry.md): routr's
//     best knowledge of the platform it runs on, not the model's author.
//   subagents({ model, effort }): optional defaults for unnamed subagent choices, as argv/env/warnings. Absent means
//     no setting for all subagents was found; launch refuses either default rather than silently ignoring it.
//   trust(dir): its own flags that trust the worker's folder for this run only and save nothing, where it has them:
//     added to a start with a screen (its headless start asks no folder question), so a worker's tab or pane does not
//     stop at the folder-trust question a headless worker never gets. A harness without them may still ask: its
//     `startup` says how the user avoids that. Measured 2026-11-04, routr-lab p53: without it Codex and Kiro V3 waited
//     at that question reporting no status to herdr-core, so a launch in the Herdr app waited out its timeout.
//   startup: what to tell the orchestrator when the harness stops at a question before it can start (routr answers
//     none; herdr reports it blocked). unknownModelRunsDefault: it runs its default model on an id it does not know,
//     without a word, so launch checks the id against its own list (models()) first.
//   list: its own command that lists model ids; models(): that list, read now (routr keeps no model list of its own).
//     openList: the list is a sample, not every id it takes, so an id not on it is not refused; it says what else it
//     takes (Claude Code names its aliases; its help says it also takes a model's full name).
//     efforts(model): the effort levels it accepts for that model, read from the harness too, or null when it does
//     not say (a harness without `effort` has none: its model ids carry it).
//   auth: how to tell it is signed in (signin.ts): `check` is its own status command, which never starts a sign-in,
//     `signedIn(out, code)` reads the answer (stdout and stderr together), `signIn` says how the user signs in.
//     `login`, where it has `folder`: its own sign-in command, which guided setup runs in the person's terminal for an
//     extra account they are adding or have listed, when they choose it, and routr runs nowhere else.
//     Signed-in and signed-out answers were measured for each harness. The parser reads the answer, even when both cases exit 0.
//     `billing(out, code)`, optional: what that same answer says about billing: `{ billing: "metered", why }` when
//     it states per-token billing, else null (the usage windows decide, as before). The parser makes no call of its
//     own: it reads the answer routr already asks for (when that is asked again: usage-readings.ts), kept with the sign-in answer (signin.ts), and it settles a reading that
//     brought no windows, never one a live read brought, nor the user's own `billing` (withBilling below, pick.ts).
//     Claude and Codex have one (Codex's for a key sign-in, measured 2026-11-29; its metered seat still shows in its
//     usage shape, usage.ts); the other status answers say nothing about billing (measured 2026-09-26).
//   quiet: the harness's own arguments that keep the user's lifecycle hooks (and MCP servers) out of routr's own read
//     of it. Only Claude Code has them. None found for agy or kiro; Codex's `-c features.hooks=false` is unverified, so
//     it is left out. Where there is none the user's hooks run as configured, which is intended: a tool that records
//     each session (Myco, say) recording routr's read is not a fault.
//   interactive: the words before its permissive flags when it runs with a screen, and only then: Kiro's `--v2 chat`, where
//     its headless start is `acp` (Kiro 3.0: `chat` alone stops at a choice between V3 and V2 on a machine with saved V2
//     sessions, measured 2026-11-03; its docs say a version flag skips that for one launch and saves no default).
//   core: what differs in a herdr-core terminal, over the same fields (`interactive`, `permissions`, `startup`). Core takes
//     status only from the program, and herdr reads the screen, so the two can need different starts. Kiro's V3 start: above its entry.
//   promptFlag: the flag before a first message given as an argument, where it is not a plain
//     positional (Antigravity's `-i`; measured 2026-11-03 for all five).
//   session: how routr knows a pane or terminal worker's own conversation (worker-session.ts). `assign`: routr gives it
//     its session id before it starts, and `flag` names that id to it: a fresh UUID, for Claude Code (`--session-id`) and
//     Grok Build (`-s`). `find`: the harness's own record of the worker's first message,
//     which names that worker's run folder and no other, holds its id (Codex's rollout, Antigravity's conversation transcript). None:
//     no id routr can prove (Kiro). Measured 2026-11-20, docs/harnesses.md. `used`: the read that asks it what a
//     finished session used, for the run's row (used.ts); none: routr has no such read for it yet.
//   folder: where it keeps its sign-in, for a harness that takes another folder for it, and so more than one account:
//     `variable`, the documented variable that names the folder (Claude Code's CLAUDE_CONFIG_DIR, Codex's CODEX_HOME:
//     docs/harnesses.md has each source), and `default`, the folder under the home folder it uses with the
//     variable unset. `firstRun: true`: opened in a folder it has not seen, it asks first-run questions a worker
//     stops at (measured 2026-11-12, Claude Code 2.1.322: the theme, folder trust, the bypass-permissions notice),
//     so guided setup offers to open it there once. `unnamed: true`: the default folder must not be named in the variable. Claude Code 2.1.322 on
//     macOS, measured 2026-11-10: `claude auth status` said "loggedIn": true with CLAUDE_CONFIG_DIR unset and false with
//     it set to ~/.claude. A login is a harness and a folder: its source key (sourceKey, below) is what its sign-in
//     answer and usage reading are kept under. A harness with no `folder` has one account. `usage.read` is handed
//     `{ account }` for an extra account, and passes its `env` to what it starts. So is
//     `models`, for a harness signed out on its own (doctor).
//   suggested: the settings setup offers for it. usage: `source` names its reader. `read` runs on every call and must be
//     fast (it returns a row, usage.ts). A source too slow for that has `check` instead: it takes a fresh reading now
//     and answers it raw (`routr usage <name>`, and the background refresh), and `reading(raw, at)` turns that raw
//     answer into the reading routr keeps (usage-readings.ts keeps it and refreshes it in the background). `byHand(name)`: how a person reads its
//     usage when routr cannot (said with a failed read, and as a next step). `windows`: the names of the windows its
//     reader produces, the only ones OpenTelemetry export sends. `readHelp`, `checkHelp`: what help says of how it is
//     read, and of what `check` does.
//     `unexplainedNoWindows`: its reader can answer with no windows for a reason routr cannot tell (a seat with no quota,
//     or a plan routr has not seen send them), so doctor asks the person to say how it bills. Kiro's slow reader loads on its first read.
import { claudeBilling, codexBilling, grokSignedIn } from "./auth-status.ts";
import { warning } from "../cli/warnings.ts";
import { accountsFor } from "./accounts.ts";
import { join, relative } from "node:path";
import { GROK } from "./grok-command.ts";
import { configDirOf } from "../platform/state-files.ts";
import { probe, run } from "../platform/processes.ts";
import { signInHint, signInState } from "./signin.ts";
import { GROK_USAGE_SOURCE, NO_WINDOWS_AFTER_ANSWER, readAgy, readClaude, readCodexLive, readGrok, summarize } from "../usage/usage.ts";
// JSON's string escapes are TOML basic-string escapes too, except JSON permits a literal DEL and TOML does not.
import type { Account } from "./accounts.ts";
import type { Harness } from "./start-plan.ts";
import type { Auth, Billing, Options, State } from "./signin.ts";
import type { Reading } from "../usage/reading.ts";
import { fields } from "../platform/fields.ts";
type Lookup = { account?: Account | null };
type ReadContext = Lookup & { key?: string; harness?: string; configPath?: string | null; nowSec?: number };
type Source = { source: string; windows: string[]; byHand(name?: string): string; readHelp?: string; checkHelp?: string;
  unexplainedNoWindows?: boolean } & (
    { read(o?: ReadContext): Promise<Reading>; check?: never } |
    { read?: never; check(o?: ReadContext & { cwd?: string }): Promise<unknown>; reading(raw: unknown, at: number): Promise<unknown>;
      fields: string[]; used(r: Record<string, unknown>): string; left: { warning(): string; next: string } });
type Entry = Harness & Auth & {
  wake: { background: "yes" | "no" | "unknown"; notice: boolean; turnEnd: boolean; queue?(session: string, notice: string): string[] };
  shortLabel: string; app: string; installAs: string; otelProvider: string; suggested: { hardest_work: string; reserve: number; default_model?: string; default_effort?: string };
  skills?: string; folder?: { variable: string; default: string; unnamed?: boolean; firstRun?: boolean };
  session?: { assign?: string; find?: string }; core?: { startup?: string; interactive?: string[] };
  quiet?: string[]; herdrAlso?: string[]; startup?: string; list?: string; before?: { executable: string; then: string };
  effortInId?: boolean; autoEffortMeans?: string; remembersEffort?: string; unknownModelRunsDefault?: boolean; openList?: string;
  models(o?: Lookup): Promise<string[] | null>; efforts?: (model?: string) => Promise<string[] | null>;
  usage: Source;

};
const tomlString = (s: string) => JSON.stringify(s).replaceAll("\x7f", "\\u007f");
// A TOML literal string where the text allows one ('…': no escapes, so no backslash for a shell to collapse: fish reads
// \\ inside single quotes as one), else a basic string. Literal strings hold no ' and no control character.
const tomlText = (s: string) => (/['\x00-\x08\x0a-\x1f\x7f]/.test(s) ? tomlString(s) : `'${s}'`);

// The levels a help text lists after its --effort flag: "(low, medium, high, xhigh, max)", as Claude Code and Kiro print them.
export const effortsInHelp = (help: unknown) => { const m = String(help ?? "").match(/--effort\b[^(]*\((?:e\.g\.\s*)?([a-z]+(?:,\s*[a-z]+)+)\)/i); return m ? m[1].split(/,\s*/) : null; };
// The aliases a help text names for --model: "an alias for the latest model (e.g. 'fable', 'opus', or 'sonnet')", as
// Claude Code prints it (2.1.283, 2026-09-26). The flag's description runs until the next flag.
// Grok Build's model list: a line is `  - <id>`, or `  * <id> (default)` for the one it starts on, and nothing else on a
// line is an id (its heading, a line of the older `<id> - <name>` list, a sentence that begins with a dash).
const GROK_MODEL_LINE = /^\s*(?:-\s+([a-z0-9][\w.-]{0,127})|\*\s+([a-z0-9][\w.-]{0,127})\s+\(default\))\s*$/i;
export const modelsInGrokList = (text: unknown) => String(text ?? "").split("\n").map((l) => l.match(GROK_MODEL_LINE)).filter((m) => m !== null).map((m) => m[1] ?? m[2]);
export const modelsInHelp = (help: unknown) => {
  const at = String(help ?? "").indexOf("--model <");
  if (at < 0) return null;
  const desc = String(help).slice(at).split(/\n\s*--?[a-z]/i)[0].replace(/\s+/g, " ");
  const aliases = desc.match(/alias[^(]*\(([^)]*)\)/i)?.[1].match(/'([a-z0-9.-]+)'/gi)?.map((q) => q.slice(1, -1));
  return aliases?.length ? aliases : null;
};
// A harness answer several lists come from, read once per run and per sign-in. A read that names a sign-in (`o`, as
// the inspection gives it) other than the one remembered reads again: a second inspection in one run, after an account
// was removed, must not show that account's list as the next one's. A read that names none takes the one there is.
const bySignIn = <T>(read: (env?: Account["env"]) => Promise<T>) => {
  let key = "null", value: Promise<T> | null = null;
  return (o?: Lookup) => {
    const k = o ? JSON.stringify(o.account?.env ?? null) : key;
    if (value === null || k !== key) { key = k; value = read(o?.account?.env); }
    return value;
  };
};
// `claude --help`: its model aliases and its effort levels come from the same text.
const readClaudeHelp = bySignIn((account) => run("claude", ["--help"], { timeoutMs: 10000, account, lost: "again" }));
// `codex debug models`: the model list and each model's own effort levels come from the same answer.
const nonempty = (v: unknown): v is string => typeof v === "string" && !!v;
const modelJson = (text: string | null): unknown => { try { return JSON.parse(text ?? "null"); } catch { return null; } };
export function codexList(text: string | null) {
  const reply = modelJson(text), rows = fields(reply).models ?? reply;
  if (!Array.isArray(rows)) return null;
  const entries = rows.map(fields);
  return {
    models: entries.filter((m) => m.visibility !== "hide").map((m) => m.slug ?? m.id).filter(nonempty),
    efforts(model?: string) {
      const levels = entries.find((m) => (m.slug ?? m.id) === model)?.supported_reasoning_levels;
      return Array.isArray(levels) ? levels.map((e: unknown) => fields(e).effort ?? e).filter(nonempty) : null;
    },
  };
}
export function kiroList(text: string | null) {
  const rows = fields(modelJson(text)).models;
  return Array.isArray(rows) ? rows.map((m: unknown) => fields(m).model_id).filter(nonempty) : null;
}
const readCodexModels = bySignIn((account) => run("codex", ["debug", "models"], { timeoutMs: 15000, account, lost: "again" }).then(codexList));
const lines = async (cmd: string, args: string[], pattern: RegExp) => ((await run(cmd, args, { timeoutMs: 20000, lost: "again" })) ?? "").split("\n").map((l) => l.match(pattern)?.[1]).filter((s): s is string => !!s);

export const HARNESSES: Record<string, Entry> = {
  claude: { label: "Claude Code", executable: "claude", app: "claude-code", installAs: "Claude Code", shortLabel: "Claude", skills: ".claude/skills", otelProvider: "anthropic",
    wake: { background: "yes", notice: true, turnEnd: true },
    folder: { variable: "CLAUDE_CONFIG_DIR", default: ".claude", unnamed: true, firstRun: true }, session: { assign: "uuid", flag: "--session-id", used: "claude" },
    permissions: ["--dangerously-skip-permissions"], model: "--model", effort: "--effort",
    // Measured 2.1.316, 2026-11-02: plain Agent and /code-review; both explicit spawn settings beat a differing pair.
    subagents: ({ model, effort }) => ({ env: { ...(model ? { CLAUDE_CODE_SUBAGENT_MODEL: model } : {}), ...(effort ? { CLAUDE_CODE_SUBAGENT_EFFORT: effort } : {}) },
      warnings: effort ? [warning("subagent_effort_version", "Anthropic's 2.1.316 changelog says CLAUDE_CODE_SUBAGENT_EFFORT was added there; earlier versions were not tested.")] : [] }),
    // `"loggedIn": false` and exit 1 when signed out.
    auth: { check: ["auth", "status"], login: ["auth", "login"], signedIn: (out) => /"loggedIn"\s*:\s*true/.test(out), signIn: "run `claude auth login`", billing: (out) => claudeBilling(out) },
    // Its help names the latest aliases (fable, opus, sonnet on 2.1.283); its help says `--model` also takes a model's full name.
    models: async (o) => modelsInHelp(await readClaudeHelp(o)), openList: "takes a model's full name, which it does not list",
    efforts: async () => effortsInHelp(await readClaudeHelp()),
    // Measured 2.1.284, 2026-09-28: it asks whether to trust a folder not under one already trusted (herdr: blocked at
    // startup), and a git worktree counts as its main repository: a worktree in ~/.herdr/worktrees of a repository under
    // a trusted folder went straight to its prompt.
    startup: "Claude Code asks to trust a folder it has not been told to trust; a worktree counts as its repository. Once the user has trusted the repository in Claude (run `claude` in it and choose Yes), no worker in its worktrees is asked.",
    suggested: { hardest_work: "strong", reserve: 0.25 },
    // routr's own read starts Claude with the user's settings, so a gateway or env set there still applies, but with
    // their hooks and MCP servers off. Measured 2.1.289, 2026-10-05: without the setting the user's SessionStart and
    // SessionEnd hooks ran (seen in --debug-file), with it none did; `--setting-sources=project` also stops them but
    // drops the user's settings. `--strict-mcp-config` with no --mcp-config starts none of their MCP servers, which
    // took the read from 7.1-8.8 s to 4.4-5.2 s wall. `--bare` is no use: it skips the keychain and shows no numbers.
    quiet: ["--settings", '{"disableAllHooks":true}', "--strict-mcp-config"],
    usage: { source: "claude /usage", read: (o) => readClaude({ ...o, quiet: HARNESSES.claude.quiet }),
      // Its /usage lines and its statusline's rate_limits (usage.ts); `spend_limit` behind a Claude apps gateway.
      windows: ["five_hour", "seven_day", "spend_limit"], byHand: (n = "claude") => `open Claude Code and read /usage, then pass --headroom ${n}=<share left>`,
      readHelp: "Claude Code's is read from its own /usage (hooks and MCP servers off), or from `routr statusline`'s snapshot when one is under 5 minutes old.",
      // Its /usage, or its statusline after a prompt, showed no windows: routr does not guess which plan that is.
      unexplainedNoWindows: true } },
  codex: { label: "Codex", executable: "codex", app: "codex", installAs: "Codex", shortLabel: "Codex", otelProvider: "openai",
    wake: { background: "no", notice: true, turnEnd: true, queue: (session, notice) => ["queue", "--thread", session, "--message", notice] },
    // A shared server can run hooks with another terminal's environment (docs/harnesses.md).
    // Both screen backends need the worker's own environment. Headless starts its own app-server.
    interactive: ["--no-daemon"],
    folder: { variable: "CODEX_HOME", default: ".codex" }, session: { find: "codex", used: "codex" },
    // `-c check_for_update_on_startup=false` (its own config key, for this run only): 2026-09-28 a worker's Codex showed
    // "Update available" just after herdr reported it ready, and the Enter that submitted the task chose "Update now".
    // `--dangerously-bypass-hook-trust`: a hook the user has not trusted in Codex (new, or changed since) opens "Hooks need
    // review" at startup, which herdr reads as idle, so the task's Enter chose "Review hooks" and launch reported a
    // worker that never got it (0.160.0 and 0.161.0, herdr rules 2026.10.01.1, 2026-10-08). With the flag Codex starts
    // at its input box. Cost: every enabled hook, a repository's own .codex/hooks.json included, runs unreviewed in a
    // worker; turning hooks off instead would also stop the user's own (session recorders). In `codex --help` of every
    // npm release checked, 0.135.0 to 0.161.0; older ones not checked.
    // Measured 0.160.0, 2026-10-08: even with --yolo it asks to trust a folder not under a trusted one (herdr: blocked,
    // trust_directory), and the trust given in one worktree applied to its repository: later worktrees were not asked.
    // It has no trust flag. `trust`: its `projects` setting given whole for this run (`-c`, its own override; TOML inline
    // table), naming only the worker's folder. Measured 0.166.0, 2026-11-04: a new repository, and a worktree of one,
    // started at its input box, and ~/.codex/config.toml was unchanged; the dotted form (`projects."<dir>".trust_level`)
    // still asked. For that run its other `projects` entries (other folders' trust) are not read.
    // The folder key and the trust value are TOML literal strings where the text allows: in a PowerShell pane on
    // Windows the double quotes of "trusted" did not reach Codex, which then refused the whole table and never
    // started (0.177.4 from npm, herdr 0.9.1, 2027-01-01). The subagent defaults below follow the same rule.
    trust: (dir) => ["-c", `projects={${tomlText(dir)}={trust_level='trusted'}}`],
    startup: "routr starts Codex trusting the worker's folder for this run only, saving nothing, so it asks no folder-trust question; a question it asks at start is another one, for you or the user to answer.",
    permissions: ["--yolo", "--dangerously-bypass-hook-trust", "-c", "check_for_update_on_startup=false"], model: "-m", effort: "-c", effortValue: (level) => `model_reasoning_effort=${level}`, list: "codex debug models",
    // Measured 0.166.0, 2026-11-02: these must be TOML strings, including for ids with punctuation (docs/harnesses.md).
    subagents: ({ model, effort }) => ({ argv: [...(model ? ["-c", `agents.default_subagent_model=${tomlText(model)}`] : []),
      ...(effort ? ["-c", `agents.default_subagent_reasoning_effort=${tomlText(effort)}`] : [])] }),
    // "Logged in using ChatGPT" / "Not logged in" (exit 1), both on stderr. Signed in with an API key
    // (`codex login --with-api-key`) it says "API key configured - sk-***" instead (exit 0, measured 0.172.0, 2026-11-29).
    auth: { check: ["login", "status"], login: ["login"], signedIn: (out, code) => code === 0 && /^\s*(Logged in|API key configured)\b/m.test(out), billing: (out) => codexBilling(out), signIn: "run `codex login`" },
    // Only the models Codex lists (visibility "list"); each carries its own levels (gpt-5.5 stops at xhigh, measured).
    models: async (o) => (await readCodexModels(o))?.models ?? null,
    efforts: async (model) => (await readCodexModels())?.efforts(model) ?? null,
    suggested: { hardest_work: "strong", reserve: 0.2 },
    // Its rate limits' primary and secondary, a member's monthly cap, and a spend control's stop (codexSnapshot).
    usage: { source: "app-server", read: readCodexLive, windows: ["primary", "secondary", "monthly_cap", "spend_limit"],
      byHand: (n = "codex") => `open Codex and read /status, then pass --headroom ${n}=<share left>` } },
  grok: { label: "Grok Build", executable: GROK, app: "grok", herdrAlso: ["cursor"], installAs: `Grok Build (${GROK})`, shortLabel: "Grok Build", otelProvider: "x_ai",
    wake: { background: "unknown", notice: true, turnEnd: false },
    // The Cursor CLI, which Grok Build is replacing and routr does not run. Its vendor's way across is a command the
    // person runs, so a machine can have it and no `grok` (2026-12-11, the vendor's pages: docs/harnesses.md). What
    // doctor and setup then say, after naming the command: the vendor's command and none of its conditions (a
    // team's admin first), which can change without a release of routr.
    before: { executable: "cursor-agent", then: `routr does not run the Cursor CLI, which Grok Build is replacing. \`cursor-agent update --channel grok\` switches it, or install Grok Build` },
    // `-s <uuid>` starts a new conversation under an id the caller chooses, with a screen and headless, and
    // `usage <id>` says what it used (measured 2026-12-09, agent host 2.0.9: docs/harnesses.md).
    permissions: ["--yolo", "--trust"], model: "--model", list: `${GROK} models`, session: { assign: "uuid", flag: "-s", used: "grok" },
    // Effort, and not by its `--effort` flag: with a screen that flag saved the level, and the session's model, as the
    // user's defaults in ~/.grok/config.toml. Its guide gives a harness GROK_CONFIG, a JSON overlay on that file for one
    // process, which wrote nothing, with a screen and headless, on a first turn and a resumed one. No command lists a
    // model's levels, so there is no `efforts` here and routr checks none: a level the model does not take is passed
    // over without a word, and the model runs at its own. An id with an effort ending is the model at that effort, and
    // the ending wins over the overlay, so a start refuses an effort beside one (measured 2026-12-10, agent host 2.0.9:
    // docs/harnesses.md).
    effort: "GROK_CONFIG", effortEnv: (level) => ({ GROK_CONFIG: JSON.stringify({ models: { default_reasoning_effort: level } }) }), effortInId: true,
    notes: (model, effort) => (effort ? [warning("effort_unchecked", `Grok Build lists no effort levels, so routr did not check ${effort} for ${model ?? "this model"}. Where the model does not take it, the worker runs at the model's own effort and nothing says so.`)] : []),
    // Grok Build 2.0.9 on macOS (2026-12-10): exits 0 on both sides and reports isAuthenticated as a JSON boolean.
    auth: { check: ["whoami", "--format", "json"], signedIn: grokSignedIn,
      signIn: `run \`${GROK} login\`` },
    // Its list as Grok Build's agent host (2.0.9, 2026-12-09): one `  - <id>` a line, the default as
    // `  * <id> (default)`. It names model families; an id with an effort ending (`<id>-high`, one tried) is taken too and is
    // not listed, and an id it does not know is refused by name.
    models: async () => modelsInGrokList(await run(GROK, ["models"], { timeoutMs: 20000, exitZero: true, lost: "again" })), openList: "takes a listed id with an effort ending such as -high, which it does not list",
    suggested: { hardest_work: "standard", reserve: 0.1 },
    usage: { source: GROK_USAGE_SOURCE, read: readGrok, windows: ["weekly"],
      byHand: (n = "grok") => `run \`${GROK} usage --json\`, read usedPercent, and pass --headroom ${n}=<1 - usedPercent/100>`,
      readHelp: `Grok Build's is read from its own \`${GROK} usage --json\`.` } },
  // Skills: measured 2026-10-05 on agy 1.2.17: asked to list its skills, it named one placed in ~/.gemini/config/skills
  // and none of those in ~/.gemini/antigravity-cli/skills (the folder its web docs name) or ~/.agents/skills (it reads
  // only a workspace's .agents/skills). Its bundled guide and its binary name ~/.gemini/config/skills too.
  agy: { label: "Antigravity", executable: "agy", app: "antigravity", installAs: "Antigravity (agy)", shortLabel: "Antigravity", skills: ".gemini/config/skills", promptFlag: "-i", otelProvider: "gcp.gen_ai", session: { find: "agy", used: "stream" },
    wake: { background: "yes", notice: true, turnEnd: false },
    // Measured 2026-11-03 in a core terminal: it reports blocked at this question.
    startup: "Antigravity asks whether to trust a folder it has not been told to trust, and waits at that question.",
    permissions: ["--dangerously-skip-permissions"], model: "--model", list: "agy models", dirFlag: "--add-dir",
    noEffort: "agy encodes effort in --model; omit --effort (agy 1.2.11 refuses one that disagrees with the id)",
    // No status command. `agy models` says "Please sign in to view available models" (exit 1) when signed out, and never
    // starts a sign-in; its `-p /usage` DOES (Google's sign-in, waiting for a code), so it is only read once signed in.
    auth: { check: ["models"], signedIn: (out, code) => code === 0 && !/\bsign in\b/i.test(out), signIn: "run `agy` and sign in" },
    models: () => lines("agy", ["models"], /^([a-z0-9][\w.-]+)\t/i),
    suggested: { hardest_work: "standard", reserve: 0.1 },
    // Its Gemini pool's buckets (readAgy); a bucket it names otherwise is `unknown`, never sent.
    usage: { source: "agy /usage", read: readAgy, windows: ["5h", "weekly"], byHand: (n = "agy") => `run \`agy\` and read /usage, then pass --headroom ${n}=<share left>` } },
  // A pane stays on V2, `--v2 chat --trust-tools=*`: `--trust-tools=*` allows every built-in tool (its /tools list: all 14
  // "allowed") and asks nothing (Kiro CLI 2.24.1, measured 2026-09-28; MCP tools not measured; `--v2` from its docs, not yet
  // measured). herdr's rules do not read V3's questions: measured 2026-11-04 (kiro-cli 3.0.0, herdr 0.9.5), herdr read V3's
  // folder trust as idle and ready, so launch's paste and Enter chose "Trust, continue" for the person, and the task never
  // arrived. Kiro's notice says V2 "will be removed in January": before then a pane needs herdr to recognise V3, or another way.
  // A core terminal runs V3, as core takes status only from the program, and Kiro reports none at that question, so launch
  // returns needs_input. Its V3 screen ignores `--trust-tools` (its docs: honored only with --no-interactive; measured
  // 2026-11-04: a worker asked approval to read its own prompt file), so it takes `--trust-all-tools`, which reads freely
  // after a warning at start with "No, exit" selected, reported as blocked. "Yes, and don't ask again" saves
  // `chat.disableTrustAllConfirmation` in ~/.kiro/settings/cli.json, and the next start in a trusted folder asked nothing.
  // Its folder trust is `--trust-workspace` there (`trust`): "for this launch only (V3 only)... the decision is not
  // saved" (its help). Measured 2026-11-04 in a core terminal: with it Kiro reported idle within 2 s; without it, at the
  // folder question, it reported nothing for 46 s, and an unanswered question wrote nothing under ~/.kiro. routr answers
  // no question: the trust-all-tools warning stays the person's.
  // `--effort` is per model (kiro.dev/docs/models/effort: the newer Claude and GPT models); a model without it, `auto`
  // included, shows effort "n/a" and ignores the flag silently (measured). Kiro remembers an explicit level as the
  // user's default for that model (its docs), so `auto`, the default, passes none and the model decides.
  kiro: { label: "Kiro", executable: "kiro-cli", app: "kiro-cli", installAs: "Kiro (kiro-cli)", shortLabel: "Kiro", skills: ".kiro/skills", otelProvider: "kiro", // Kiro reads only ~/.kiro/skills (measured)
    // No typed notice: herdr read a Kiro V3 question as idle and ready, and Kiro reports nothing to herdr-core at it
    // (docs/harnesses.md, 2026-11-04), so a line submitted there could answer one. A running listener starts a turn.
    wake: { background: "yes", notice: false, turnEnd: false },
    interactive: ["--v2", "chat"], permissions: ["--trust-tools=*"], model: "--model", effort: "--effort", autoEffort: "auto", autoEffortMeans: "the model decides; nothing is saved in Kiro", list: "kiro-cli chat --list-models",
    // 2026-09-26: an unknown id ran its default model without a word (its footer then showed no model). Checked
    // against `kiro-cli chat --list-models` before launch, not read from its screen; drop once Kiro refuses one.
    unknownModelRunsDefault: true,
    // The trust-all-tools warning is reported as blocked (Kiro 3.0, measured 2026-11-03/04).
    core: { interactive: ["--v3", "chat"], permissions: ["--trust-all-tools"], trust: () => ["--trust-workspace"],
      startup: "routr starts Kiro V3 trusting the worker's folder for this launch only (--trust-workspace, not saved), so it asks no folder-trust question. It may ask whether to run in trust-all-tools mode, for the user to answer: No, exit is selected; Yes, and don't ask again saves the answer, and later starts ask nothing." },
    // Its docs: "start with --effort, and Kiro remembers it for future sessions". Not measured: no model on the
    // measured account took effort.
    remembersEffort: "/effort",
    notes: (model, effort) => [...(effort ? [warning("kiro_effort_default", `Kiro remembers --effort as the user's default for ${model ?? "this model"} in ~/.kiro/settings/cli.json (its docs say so), and a model without effort ignores it silently.`)] : [])],
    // `{"accountType":"SocialGitHub","email":…}` / `{"account":null}` (exit 1). Any `chat` command opens a sign-in.
    auth: { check: ["whoami", "--format", "json"], signedIn: (out, code) => code === 0 && /"email"\s*:\s*"[^"]/.test(out), signIn: "run `kiro-cli login`" },
    // Its help lists the levels; `auto` (no flag) leaves effort to the model, and is the only choice a model without levels has.
    efforts: async () => { const l = effortsInHelp(await run("kiro-cli", ["chat", "--help"], { timeoutMs: 10000, lost: "again" })); return l ? ["auto", ...l] : null; },
    models: async () => kiroList(await run("kiro-cli", ["chat", "--list-models", "--format", "json"], { timeoutMs: 20000, lost: "again" })),
    // Kiro's own router, which its docs recommend and which picks the model per task, and effort left to the model:
    // `auto` passes no --effort, which Kiro would otherwise remember as the user's default for that model.
    suggested: { hardest_work: "standard", reserve: 0.1, default_model: "auto", default_effort: "auto" },
    // A read that leaves its usage session behind says so in `note`: `left` is the warning and the step for it.
    usage: { source: "kiro /usage", check: gated("kiro", async (o) => (await import("../usage/kiro-usage.ts")).kiroUsage(o)), reading: async (raw, at) => (await import("../usage/kiro-usage.ts")).kiroReading(raw, at),
      fields: ["plan", "credits_used", "credits_limit", "used_pct", "resets_at", "unrecognized_lines", "headroom"], used: (r) => `${r.used_pct}% used`, windows: ["monthly_credits"],
      byHand: (n = "kiro") => `run \`kiro-cli chat --no-interactive /usage\`, read "Credits (X of Y covered in plan)", and pass --headroom ${n}=<1 - X/Y>`,
      checkHelp: "runs Kiro's /usage now and deletes the empty session it leaves",
      left: { warning: () => warning("kiro_session_left", "Kiro kept an empty usage session"), next: "Inspect Kiro's saved sessions to remove the empty usage session" } } },
};
export const KINDS = Object.keys(HARNESSES);
// A harness whose command is not on this machine, in one sentence. doctor's report holds it as that harness's
// `sign_in` (adding what to do where the entry names a tool it replaces, `before`), and `reportWhy` is how any
// command reads why a harness of that report gets no work.
export const absent = (harness: { executable: string }) => `\`${harness.executable}\` was not found on this machine`;
export const reportWhy = (r: { harnesses: Record<string, { sign_in?: string }> }, n: string) => r.harnesses[n]?.sign_in ?? absent(HARNESSES[n]);
export const modelOffList = (harness: string, list: string[] | null, model: string) => Boolean(list?.length && !HARNESSES[harness]?.openList && !list.includes(model));
const { atDefault, accountKey, ...accounts } = accountsFor(HARNESSES, KINDS);
export const { accountAt, accountName, newAccountName, accountOf, savedAccount, workerAccount, sourceKey, launchAccount, accountsPrint, sameLogin, sameLoginWhy } = accounts;
// Its sign-in check runs with its folder, and its answer is kept under its source key. The step names the folder to
// sign in with.
const signInAs = (a: Account, o?: Options) => signInState(accountKey(a), HARNESSES[a.kind], { ...o, ask: (cmd, args, opts) => (o?.ask ?? probe)(cmd, args, { ...opts, account: a.env }) });
const hintAs = (a: Account, state: State) => `${signInHint(HARNESSES[a.kind], state)}${state === "no" ? ` ${withFolder(a)}` : ""}`;
// How a step names an extra account's folder: its variable set to it, or unset.
export const withFolder = (a: Account) => { const v = HARNESSES[a.kind].folder!.variable; return `with ${v} ${a.env[v] === null ? "unset" : `set to ${a.dir}`}`; };
// Is this harness signed in: `{ state, billing }`, the state "yes", "no", or "no answer", and what the same answer said
// about billing. Kept in the cache between calls (signin.ts); `fresh` checks again now. `notReady` says why a harness
// gets no work, or null when it is signed in.
// Each takes a harness's name, or an extra account (accountOf); `signInWhy` says why one in `state` gets no work.
export const signIn = (name: string | Account, o?: Options) => (typeof name === "string" ? signInState(sourceKey(name), HARNESSES[name], o) : signInAs(name, o));
export const signInWhy = (name: string | Account, state: State) => (typeof name === "string" ? signInHint(HARNESSES[name], state) : hintAs(name, state));
export const notReady = async (name: string | Account, o?: Options) => { const { state } = await signIn(name, o); return state === "yes" ? null : signInWhy(name, state); };
// A slow source's `check` (a person's read now, or the background refresh): a harness's own reading must never start
// its sign-in, so one that is not signed in is not read, and says why. (A function declaration: the entries above use it.)
function gated<T>(name: string, read: (o?: { cwd?: string }) => Promise<T>) { return async (o?: { cwd?: string }) => { const why = await notReady(name); return why ? { ok: false, excluded: true, why } : read(o); }; }
const KIND_ERROR = `--subscription must be ${KINDS.slice(0, -1).join(", ")}, or ${KINDS.at(-1)}, or an extra account of one in your config (<harness>-<name>)`;
export const kindError = () => new Error(KIND_ERROR);
// The harnesses that take a reasoning effort of their own. Antigravity's model ids carry it, and Grok Build's may.
export const TAKES_EFFORT = KINDS.filter((n) => HARNESSES[n].effort);
// The effort a model id ends in, where the harness's ids carry one: a harness with no effort flag (Antigravity), or
// one whose ids may end in a level beside its flag (`effortInId`: Grok Build). One qualifier may follow the level
// (`…-high-fast`). Such a model is its effort: setup keeps no everyday effort beside it, and record reads it from the id.
const EFFORT_IN_ID = /-(minimal|low|medium|high|xhigh|max)(?:-[a-z0-9]+)?$/;
export const effortInModel = (kind: string | null, model: unknown) => { const h = kind && Object.hasOwn(HARNESSES, kind) ? HARNESSES[kind] : null; return h && (!h.effort || h.effortInId) ? String(model ?? "").match(EFFORT_IN_ID)?.[1] ?? null : null; };
// Where routr's skills are installed: the shared folder, then each harness's own.
export const SKILL_FOLDERS = [".agents/skills", ...KINDS.map((n) => HARNESSES[n].skills).filter(Boolean)];
// The skills folder of each extra account whose harness reads skills from its own folder: the same place inside the
// account's folder as inside the harness's default one, so routr's skills are linked there as they are for the harness.
// An account on the default folder has the harness's place already. A folder that is not a full path is left out.
export const accountSkillFolder = (name: string, harness: string, folder: unknown) => {
  const h = HARNESSES[harness], dir = h?.skills && h.folder && configDirOf(folder);
  return dir && h.folder && h.skills && !atDefault(harness, dir) ? [{ label: name, path: join(dir, relative(h.folder.default, h.skills)) }] : [];
};
export const accountSkillFolders = (config: { subscriptions?: Partial<Record<string, { harness?: string; config_dir?: string }>> }) => Object.entries(config?.subscriptions ?? {}).flatMap(([name, s]) => (s?.harness ? accountSkillFolder(name, s.harness, s.config_dir) : []));
// The skills routr installs, each a folder under skills/ in this repository: the routr skill, and routr-orchestrate,
// which makes a session the orchestrator (`/routr-orchestrate <plan>`, or picked by name in Codex).
export const SKILLS = ["routr", "routr-orchestrate"] as const;

// Each harness's usage reader, by name, so doctor, dispatch, and `routr usage` read the same way.
export const SOURCES = Object.fromEntries(KINDS.map((n) => [n, HARNESSES[n].usage]));

// A reading, settled by what the harness's own status said about billing (`auth.billing`). With no windows it is that
// class, the status command its source, and the reason its note: an API-key Claude is `metered` instead of "no
// windows, set billing yourself" (measured 2026-10-07: its /usage cannot tell). Windows the read of this call returned
// are kept, and the disagreement is noted, not resolved by a guess. Windows from any earlier reading (behind a failed
// read, or routr's own kept copy) are not ranked: they may be another sign-in's. The user's own `billing` still wins
// over this (pick.ts).
export function withBilling(name: string, u: Reading, b: Billing | null | undefined, { kept = false } = {}) {
  if (b?.billing !== "metered" || !u) return u;
  // A reading that holds only when the seat answered with no windows (an Enterprise login) leaves windows, and a
  // read that failed, as they are: a failed read can carry the reason from an old snapshot, and is still a failure.
  if (b.when === "no_windows" && (u.reason !== NO_WINDOWS_AFTER_ANSWER || u.failure)) return u;
  const from = HARNESSES[name] ? `${HARNESSES[name].executable} ${HARNESSES[name].auth.check.join(" ")}` : "sign-in check";
  if (u.headroom != null && !u.failure && !kept) return { ...u, note: [u.note, `\`${from}\` says ${b.why}, yet usage windows arrived: ranked on the windows`].filter(Boolean).join("; ") };
  const billing = { billing: "metered", why: b.why, source: from };
  // A read that failed stays that source's failure (the status command answered; the usage source did not), beside
  // what the status said. Windows it kept from an earlier reading (Codex's session log, Claude's statusline) are
  // dropped: they may be those of a sign-in the folder had before this one, and this sign-in has none.
  if (u.failure) return { ...summarize({ pool: u.pool, source: u.source, cls: "metered", failure: u.failure, note: `metered: ${b.why}. ${u.failure.why}` }), billing };
  // The same for a reading routr kept and serves without reading again (`kept`: board and top): its windows are
  // ranked only for the sign-in they were read under, and a sign-in paid per token has none. Only the read of this
  // call can say otherwise (above).
  if (kept && u.headroom != null) return { ...summarize({ pool: u.pool, source: u.source, cls: "metered", note: `metered: ${b.why}. Usage windows kept from an earlier reading are not ranked for this sign-in` }), billing };
  const rest = { ...u };
  delete rest.reason; // the "no windows" reason asks the user to set billing, which is now known
  return { ...rest, source: from, class: "metered" as const, billing, note: `metered: ${b.why}` };
}
