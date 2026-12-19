// Everything routr knows about each harness, in one place: adding a harness is one entry here (and its row in
// docs/harnesses.md). Launch flags are measured; see docs/harnesses.md. Every field below that the rest of
// routr reads is checked on every entry by a test (FIELDS in test/harnesses.test.mjs), so a new harness missing one fails.
//   label, executable: how it is named to a person, and the command that starts it. installAs: how the install hint
//     names it ("Grok Build (grok)": the command, where the name does not already say it). shortLabel: its name in a
//     sentence that names several, or names it again ("Claude", where the label is "Claude Code").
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
//   auth: how to tell it is signed in (signin.mjs): `check` is its own status command, which never starts a sign-in,
//     `signedIn(out, code)` reads the answer (stdout and stderr together), `signIn` says how the user signs in.
//     `login`, where it has `folder`: its own sign-in command, which guided setup runs in the person's terminal for an
//     extra account they are adding or have listed, when they choose it, and routr runs nowhere else.
//     Signed-in and signed-out answers were measured for each harness. The parser reads the answer, even when both cases exit 0.
//     `billing(out, code)`, optional: what that same answer says about billing: `{ billing: "metered", why }` when
//     it states per-token billing, else null (the usage windows decide, as before). The parser makes no call of its
//     own: it reads the answer routr already asks for (when that is asked again: usage-readings.mjs), kept with the sign-in answer (signin.mjs), and it settles a reading that
//     brought no windows, never one a live read brought, nor the user's own `billing` (withBilling below, pick.mjs).
//     Claude and Codex have one (Codex's for a key sign-in, measured 2026-11-29; its metered seat still shows in its
//     usage shape, usage.mjs); the other status answers say nothing about billing (measured 2026-09-26).
//   quiet: the harness's own arguments that keep the user's lifecycle hooks (and MCP servers) out of routr's own read
//     of it. Only Claude Code has them. None found for agy or kiro; Codex's `-c features.hooks=false` is unverified, so
//     it is left out. Where there is none the user's hooks run as configured, which is intended: a tool that records
//     each session (Myco, say) recording routr's read is not a fault.
//   interactive: the words before its permissive flags when it runs with a screen, and only then: Kiro's `--v2 chat`, where
//     its headless start is `acp` (Kiro 3.0: `chat` alone stops at a choice between V3 and V2 on a machine with saved V2
//     sessions, measured 2026-11-03; its docs say a version flag skips that for one launch and saves no default).
//   core: what differs in a herdr-core terminal, over the same fields (`interactive`, `permissions`, `startup`). Core takes
//     status only from the program, and herdr reads the screen, so the two can need different starts. Codex's `--no-daemon`:
//     without it its commands run outside hc (core's manual). Kiro's V3 start: above its entry.
//   promptFlag: the flag before a first message given as an argument, where it is not a plain
//     positional (Antigravity's `-i`; measured 2026-11-03 for all five).
//   session: how routr knows a pane or terminal worker's own conversation (worker-session.mjs). `assign`: routr gives it
//     its session id before it starts, and `flag` names that id to it: a fresh UUID, for Claude Code (`--session-id`) and
//     Grok Build (`-s`). `find`: the harness's own record of the worker's first message,
//     which names that worker's run folder and no other, holds its id (Codex's rollout, Antigravity's conversation transcript). None:
//     no id routr can prove (Kiro). Measured 2026-11-20, docs/harnesses.md. `used`: the read that asks it what a
//     finished session used, for the run's row (used.mjs); none: routr has no such read for it yet.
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
//     fast (it returns a row, usage.mjs). A source too slow for that has `check` instead: it takes a fresh reading now
//     and answers it raw (`routr usage <name>`, and the background refresh), and `reading(raw, at)` turns that raw
//     answer into the reading routr keeps (usage-readings.mjs keeps it and refreshes it in the background). `byHand(name)`: how a person reads its
//     usage when routr cannot (said with a failed read, and as a next step). `windows`: the names of the windows its
//     reader produces, the only ones OpenTelemetry export sends. `readHelp`, `checkHelp`: what help says of how it is
//     read, and of what `check` does.
//     `unexplainedNoWindows`: its reader can answer with no windows for a reason routr cannot tell (a seat with no quota,
//     or a plan routr has not seen send them), so doctor asks the person to say how it bills. Kiro's slow reader loads on its first read.
import { warning } from "../cli/warnings.mjs";
import { createHash } from "node:crypto";
import { join, relative } from "node:path";
import { GROK } from "./grok-command.mjs";
import { configDirOf, folderSha, home, realOr } from "../platform/state-files.mjs";
import { envOn } from "../platform/worker-env.mjs";
import { probe, run } from "../platform/processes.mjs";
import { signInHint, signInState } from "./signin.mjs";
import { GROK_USAGE_SOURCE, NO_WINDOWS_AFTER_ANSWER, readAgy, readClaude, readCodexLive, readGrok, summarize } from "../usage/usage.mjs";
// JSON's string escapes are TOML basic-string escapes too, except JSON permits a literal DEL and TOML does not.
const tomlString = (s) => JSON.stringify(s).replaceAll("\x7f", "\\u007f");
// A TOML literal string where the text allows one ('…': no escapes, so no backslash for a shell to collapse: fish reads
// \\ inside single quotes as one), else a basic string. Literal strings hold no ' and no control character.
const tomlText = (s) => (/['\x00-\x08\x0a-\x1f\x7f]/.test(s) ? tomlString(s) : `'${s}'`);

// The levels a help text lists after its --effort flag: "(low, medium, high, xhigh, max)", as Claude Code and Kiro print them.
export const effortsInHelp = (help) => { const m = String(help ?? "").match(/--effort\b[^(]*\((?:e\.g\.\s*)?([a-z]+(?:,\s*[a-z]+)+)\)/i); return m ? m[1].split(/,\s*/) : null; };
// The aliases a help text names for --model: "an alias for the latest model (e.g. 'fable', 'opus', or 'sonnet')", as
// Claude Code prints it (2.1.283, 2026-09-26). The flag's description runs until the next flag.
// Grok Build's model list: a line is `  - <id>`, or `  * <id> (default)` for the one it starts on, and nothing else on a
// line is an id (its heading, a line of the older `<id> - <name>` list, a sentence that begins with a dash).
const GROK_MODEL_LINE = /^\s*(?:-\s+([a-z0-9][\w.-]{0,127})|\*\s+([a-z0-9][\w.-]{0,127})\s+\(default\))\s*$/i;
export const modelsInGrokList = (text) => String(text ?? "").split("\n").map((l) => l.match(GROK_MODEL_LINE)).filter(Boolean).map((m) => m[1] ?? m[2]);
export const modelsInHelp = (help) => {
  const at = String(help ?? "").indexOf("--model <");
  if (at < 0) return null;
  const desc = String(help).slice(at).split(/\n\s*--?[a-z]/i)[0].replace(/\s+/g, " ");
  const aliases = desc.match(/alias[^(]*\(([^)]*)\)/i)?.[1].match(/'([a-z0-9.-]+)'/gi)?.map((q) => q.slice(1, -1));
  return aliases?.length ? aliases : null;
};
// A harness answer several lists come from, read once per run and per sign-in. A read that names a sign-in (`o`, as
// the inspection gives it) other than the one remembered reads again: a second inspection in one run, after an account
// was removed, must not show that account's list as the next one's. A read that names none takes the one there is.
const bySignIn = (read) => {
  let key = "null", value = null;
  return (o) => {
    const k = o ? JSON.stringify(o.account?.env ?? null) : key;
    if (value === null || k !== key) { key = k; value = read(o?.account?.env); }
    return value;
  };
};
// `claude --help`: its model aliases and its effort levels come from the same text.
const readClaudeHelp = bySignIn((account) => run("claude", ["--help"], { timeoutMs: 10000, account }));
// `codex debug models`: the model list and each model's own effort levels come from the same answer.
const readCodexModels = bySignIn((account) => run("codex", ["debug", "models"], { timeoutMs: 15000, account }).then((out) => { try { const o = JSON.parse(out); return o.models ?? o; } catch { return null; } }));
const lines = async (cmd, args, pattern) => ((await run(cmd, args, { timeoutMs: 20000 })) ?? "").split("\n").map((l) => l.match(pattern)?.[1]).filter(Boolean);

// What `claude auth status` says about billing (Claude's `auth.billing`). Measured 2026-10-07 (Claude Code,
// macOS): an API key login prints `"authMethod": "api_key"`, `"apiProvider": "firstParty"` and no
// subscriptionType, and its `/usage` then shows only a session cost summary, no windows: the same as a
// subscription login whose credentials were not available (`--bare`, 2026-10-05). So `/usage` alone cannot tell
// per-token billing from missing credentials, and authMethod can. A subscription login prints `"authMethod":
// "claude.ai"` and a subscriptionType: windows decide. Read from Claude Code's own code (2.1.293), not
// measured: `api_key_helper` is an API key from the user's apiKeyHelper; the apiProvider values its code sets
// for a cloud provider (below) are that provider's account, billed per token by it (its docs); `gateway` is a
// Claude apps gateway, whose spend limit arrives as a window, so it is left to the windows.
// Both are allow-lists: any other value, or one that is not a string, is null (an unknown provider once counted
// as metered, its raw text in the reason). Every reason is a fixed string from these tables, never text from
// the answer, which also carries the email, organisation and ids. Its code always sets authMethod, to one of
// CLAUDE_AUTH (initialised to "none"), and with a cloud provider always to `third_party`; so authMethod is
// checked first, and a cloud provider counts only beside `third_party`. Only an ABSENT apiProvider is
// first-party (an older answer); an explicit null or any non-string is no reading (`null` once read as
// first-party, and a cloud provider once counted whatever authMethod said).
// A usage-based Enterprise seat, measured 2026-10-27 (Claude Code 2.1.311, macOS): `"authMethod": "claude.ai"`,
// `"apiProvider": "firstParty"` and `"subscriptionType": "enterprise"`, with `/usage` showing no windows and only
// credits spent. An Enterprise seat with a quota keeps the same subscriptionType (Anthropic's Team/Enterprise
// article: older Enterprise seats carry limits), so the plan name alone does not decide: this reading applies only
// to a `/usage` that answered with no windows (`when`, withBilling). A failed read stays a failed read.
const CLAUDE_AUTH = new Set(["none", "third_party", "claude.ai", "api_key_helper", "oauth_token", "api_key"]);
const CLAUDE_CLOUD = new Set(["bedrock", "vertex", "foundry", "anthropicAws", "anthropicGoogleCloud", "mantle"]);
const CLAUDE_CLOUD_WHY = "Claude Code runs through a cloud provider's account, billed per token by that provider (from its docs, not measured)";
const CLAUDE_ENTERPRISE_WHY = "signed in to a Claude Enterprise seat whose /usage shows no usage windows, billed by usage";
const KEY_WHY = "signed in with an API key, billed per token";
const CLAUDE_KEY_WHY = { api_key: KEY_WHY, api_key_helper: "signed in with an API key from apiKeyHelper, billed per token (not measured)" };
function authJson(text) {
  try {
    const o = JSON.parse(text);
    return o && typeof o === "object" && !Array.isArray(o) ? o : null;
  } catch { return null; }
}
export function claudeBilling(out) {
  const text = String(out ?? "");
  const o = authJson(text) ?? authJson(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  if (o?.loggedIn !== true) return null;
  const auth = o.authMethod;
  if (typeof auth !== "string" || !CLAUDE_AUTH.has(auth)) return null;
  const provider = Object.hasOwn(o, "apiProvider") ? o.apiProvider : "firstParty";
  if (typeof provider !== "string") return null;
  if (CLAUDE_CLOUD.has(provider)) return auth === "third_party" ? { billing: "metered", why: CLAUDE_CLOUD_WHY } : null;
  if (provider !== "firstParty") return null;
  if (auth === "claude.ai") return o.subscriptionType === "enterprise" ? { billing: "metered", why: CLAUDE_ENTERPRISE_WHY, when: "no_windows" } : null;
  if (!Object.hasOwn(CLAUDE_KEY_WHY, auth)) return null;
  return { billing: "metered", why: CLAUDE_KEY_WHY[auth] };
}

// The probe combines stdout and stderr, so the answer can have diagnostics on lines of their own around it. The answer
// is the block from the first line that opens an object to the last line that closes one, read as one JSON object. It
// counts only when it is not a member of a larger JSON value: in one, the character before the object is `[`, `,` or
// `:`, and the one after it `,`, `]` or `}`, however the lines fall. Anything else is not a signed-in answer.
function grokSignedIn(out) {
  const text = String(out ?? "");
  if (/"isAuthenticated"\s*:\s*false\b/.test(text)) return false;
  const found = text.match(/^[ \t]*(\{[\s\S]*\})[ \t\r]*$/m);
  if (!found) return false;
  const before = text.slice(0, found.index).trimEnd().slice(-1), after = text.slice(found.index + found[0].length).trimStart()[0];
  return !"[,:".includes(before || " ") && !",]}".includes(after ?? " ") && authJson(found[1])?.isAuthenticated === true;
}

export const HARNESSES = {
  claude: { label: "Claude Code", executable: "claude", app: "claude-code", installAs: "Claude Code", shortLabel: "Claude", skills: ".claude/skills", otelProvider: "anthropic",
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
      // Its /usage lines and its statusline's rate_limits (usage.mjs); `spend_limit` behind a Claude apps gateway.
      windows: ["five_hour", "seven_day", "spend_limit"], byHand: (n = "claude") => `open Claude Code and read /usage, then pass --headroom ${n}=<share left>`,
      readHelp: "Claude Code's is read from its own /usage (hooks and MCP servers off), or from `routr statusline`'s snapshot when one is under 5 minutes old.",
      // Its /usage, or its statusline after a prompt, showed no windows: routr does not guess which plan that is.
      unexplainedNoWindows: true } },
  codex: { label: "Codex", executable: "codex", app: "codex", installAs: "Codex", shortLabel: "Codex", otelProvider: "openai", core: { interactive: ["--no-daemon"] },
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
    trust: (dir) => ["-c", `projects={${tomlText(dir)}={trust_level="trusted"}}`],
    startup: "routr starts Codex trusting the worker's folder for this run only, saving nothing, so it asks no folder-trust question; a question it asks at start is another one, for you or the user to answer.",
    permissions: ["--yolo", "--dangerously-bypass-hook-trust", "-c", "check_for_update_on_startup=false"], model: "-m", effort: "-c", effortValue: (level) => `model_reasoning_effort=${level}`, list: "codex debug models",
    // Measured 0.166.0, 2026-11-02: these must be TOML strings, including for ids with punctuation (docs/harnesses.md).
    subagents: ({ model, effort }) => ({ argv: [...(model ? ["-c", `agents.default_subagent_model=${tomlString(model)}`] : []),
      ...(effort ? ["-c", `agents.default_subagent_reasoning_effort=${tomlString(effort)}`] : [])] }),
    // "Logged in using ChatGPT" / "Not logged in" (exit 1), both on stderr. Signed in with an API key
    // (`codex login --with-api-key`) it says "API key configured - sk-***" instead (exit 0, measured 0.172.0, 2026-11-29).
    auth: { check: ["login", "status"], login: ["login"], signedIn: (out, code) => code === 0 && /^\s*(Logged in|API key configured)\b/m.test(out), billing: (out) => codexBilling(out), signIn: "run `codex login`" },
    // Only the models Codex lists (visibility "list"); each carries its own levels (gpt-5.5 stops at xhigh, measured).
    models: async (o) => (await readCodexModels(o))?.filter((m) => m.visibility !== "hide").map((m) => m.slug ?? m.id).filter(Boolean) ?? null,
    efforts: async (model) => (await readCodexModels())?.find((m) => (m.slug ?? m.id) === model)?.supported_reasoning_levels?.map((e) => e.effort ?? e) ?? null,
    suggested: { hardest_work: "strong", reserve: 0.2 },
    // Its rate limits' primary and secondary, a member's monthly cap, and a spend control's stop (codexSnapshot).
    usage: { source: "app-server", read: readCodexLive, windows: ["primary", "secondary", "monthly_cap", "spend_limit"],
      byHand: (n = "codex") => `open Codex and read /status, then pass --headroom ${n}=<share left>` } },
  grok: { label: "Grok Build", executable: GROK, app: "grok", herdrAlso: ["cursor"], installAs: `Grok Build (${GROK})`, shortLabel: "Grok Build", otelProvider: "x_ai",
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
    models: async () => modelsInGrokList(await run(GROK, ["models"], { timeoutMs: 20000, exitZero: true })), openList: "takes a listed id with an effort ending such as -high, which it does not list",
    suggested: { hardest_work: "standard", reserve: 0.1 },
    usage: { source: GROK_USAGE_SOURCE, read: readGrok, windows: ["weekly"],
      byHand: (n = "grok") => `run \`${GROK} usage --json\`, read usedPercent, and pass --headroom ${n}=<1 - usedPercent/100>`,
      readHelp: `Grok Build's is read from its own \`${GROK} usage --json\`.` } },
  // Skills: measured 2026-10-05 on agy 1.2.17: asked to list its skills, it named one placed in ~/.gemini/config/skills
  // and none of those in ~/.gemini/antigravity-cli/skills (the folder its web docs name) or ~/.agents/skills (it reads
  // only a workspace's .agents/skills). Its bundled guide and its binary name ~/.gemini/config/skills too.
  agy: { label: "Antigravity", executable: "agy", app: "antigravity", installAs: "Antigravity (agy)", shortLabel: "Antigravity", skills: ".gemini/config/skills", promptFlag: "-i", otelProvider: "gcp.gen_ai", session: { find: "agy", used: "stream" },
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
    efforts: async () => { const l = effortsInHelp(await run("kiro-cli", ["chat", "--help"], { timeoutMs: 10000 })); return l ? ["auto", ...l] : null; },
    models: async () => { try { return JSON.parse(await run("kiro-cli", ["chat", "--list-models", "--format", "json"], { timeoutMs: 20000 })).models.map((m) => m.model_id).filter(Boolean); } catch { return null; } },
    // Kiro's own router, which its docs recommend and which picks the model per task, and effort left to the model:
    // `auto` passes no --effort, which Kiro would otherwise remember as the user's default for that model.
    suggested: { hardest_work: "standard", reserve: 0.1, default_model: "auto", default_effort: "auto" },
    // A read that leaves its usage session behind says so in `note`: `left` is the warning and the step for it.
    usage: { source: "kiro /usage", check: gated("kiro", async (o) => (await import("../usage/kiro-usage.mjs")).kiroUsage(o)), reading: async (raw, at) => (await import("../usage/kiro-usage.mjs")).kiroReading(raw, at),
      fields: ["plan", "credits_used", "credits_limit", "used_pct", "resets_at", "unrecognized_lines", "headroom"], used: (r) => `${r.used_pct}% used`, windows: ["monthly_credits"],
      byHand: (n = "kiro") => `run \`kiro-cli chat --no-interactive /usage\`, read "Credits (X of Y covered in plan)", and pass --headroom ${n}=<1 - X/Y>`,
      checkHelp: "runs Kiro's /usage now and deletes the empty session it leaves",
      left: { warning: () => warning("kiro_session_left", "Kiro kept an empty usage session"), next: "Inspect Kiro's saved sessions to remove the empty usage session" } } },
};
export const KINDS = Object.keys(HARNESSES);
// A harness whose command is not on this machine, in one sentence. doctor's report holds it as that harness's
// `sign_in` (adding what to do where the entry names a tool it replaces, `before`), and `reportWhy` is how any
// command reads why a harness of that report gets no work.
export const absent = (harness) => `\`${harness.executable}\` was not found on this machine`;
export const reportWhy = (r, n) => r.harnesses[n]?.sign_in ?? absent(HARNESSES[n]);
export const modelOffList = (harness, list, model) => Boolean(list?.length && !HARNESSES[harness]?.openList && !list.includes(model));
// An extra account of a harness: the subscription `name`, on `kind`, signed in from `dir`. `{ name, kind, dir, env }`:
// `dir` is the folder as a full path. `env` is what every process routr starts for it gets over its own environment
// (the worker-environment module's accountEnv): the harness's folder variable naming `dir`, or null, which removes
// it, where the harness must find its default folder unnamed (`unnamed`). A folder that is not a full path (a
// record changed since launch) throws: started without it, the worker would run on another account. `saved`: that
// choice as launch made it (a worker's record); removed, where this home folder's default is another, it throws too.
const atDefault = (kind, dir) => realOr(dir) === realOr(join(home(), HARNESSES[kind].folder.default));
export function accountAt(name, kind, dir, saved) {
  const f = HARNESSES[kind].folder; dir = configDirOf(dir);
  if (!dir) throw new Error(`${name}'s folder is not a full path`);
  const atHome = Boolean(f.unnamed) && atDefault(kind, dir);
  if (saved && !atHome) throw new Error(`${name}'s folder ${dir} was its harness's default when it was launched, and here the default, ${join(home(), f.default)}, is another folder: this worker runs only where the default is still ${dir}`);
  return { name, kind, dir, env: { [f.variable]: (saved ?? atHome) ? null : dir } };
}
// An extra account's name read as one (`claude-work`): its harness and its short name, or null. The shape alone, for
// where no config says (a flag before the config is read, a ledger line sent later): launch takes only a harness or an
// extra account, so a subscription named this way in the ledger is one.
export const accountName = (name) => { const h = KINDS.find((k) => HARNESSES[k].folder && String(name ?? "").startsWith(`${k}-`) && /^[a-z][a-z0-9_-]{0,31}$/.test(String(name))); return h ? { harness: h, short: String(name).slice(h.length + 1) } : null; };
// The same for an account being added: its own part starts with a letter or a digit. Narrower than what is read, so
// an account an older routr wrote under an empty name (setup's flag took `claude-=<folder>`) is still read, used and
// removed by that name; no new one is written.
export const newAccountName = (name) => { const a = accountName(name); return a && /^[a-z0-9]/.test(a.short) ? a : null; };
// The extra account a subscription's name is (config.mjs accounts), or null for a harness's own entry: that one runs on
// whatever the environment names. Launch alone holds it to a folder, beside an extra account (launchAccount).
export const accountOf = (name, config) => { const s = config?.subscriptions?.[name]; return s?.harness ? accountAt(name, s.harness, s.config_dir) : null; };
// What a worker's record keeps of its account, and the account again from a record: every later turn runs on it,
// whoever sends it. A record without `subscription` is of a harness's own entry.
export const savedAccount = (a) => (a ? { subscription: a.name, config_dir: a.dir, default_folder: a.env[HARNESSES[a.kind].folder.variable] === null } : {});
export const workerAccount = (w) => (typeof w?.subscription === "string" ? accountAt(w.subscription, w.kind, w.config_dir, w.default_folder) : null);
// The source key of a login: what its sign-in answer and its usage reading are kept under. The harness's name for its
// default folder, as before there were accounts, and the harness with a fingerprint of the folder for any other, so
// two logins never share an answer, and a name pointed at another folder starts with none. `named`: the variable names
// the folder; where the default must go unnamed, the default named is another login (it reads as signed out).
const keyAt = (kind, dir, named) => (atDefault(kind, dir) && !(HARNESSES[kind].folder.unnamed && named) ? kind : `${kind}~${folderSha(dir)}`);
const accountKey = (a) => keyAt(a.kind, a.dir, a.env[HARNESSES[a.kind].folder.variable] !== null);
// The source key of a subscription's name: an extra account's folder is its config's; a harness's own entry is on the
// folder the environment names, or its default, so in an environment that names an extra account's folder the two are
// one login, with one key (sameLogin, below). Anything else (a harness with one account, a name routr does not
// know) is its own key.
export const sourceKey = (name, config, env = process.env) => {
  const a = accountOf(name, config), own = a ? null : ownFolder(name, env);
  return a ? accountKey(a) : own ? keyAt(name, own.dir, own.named) : name;
};
// The folder a harness's own entry is on, here, and whether the environment names it; null for a harness with one login.
const ownFolder = (kind, env) => {
  const f = Object.hasOwn(HARNESSES, kind) ? HARNESSES[kind].folder : null, named = f ? configDirOf(envOn(env, f.variable)) : null;
  return f ? { dir: named ?? join(home(), f.default), named: Boolean(named) } : null;
};
// What launch starts a worker on, as accountAt: an extra account, and a harness's own entry too (`own`) once the
// settings list an extra account of that harness. The entry was ranked as the login it is for the lead, and a pane's
// shell or a herdr-core terminal can name another folder, or none: the worker would run on an account nobody chose.
// Null without extra accounts: such an entry runs on whatever the worker's environment names.
export const launchAccount = (name, config, env = process.env) => {
  const a = accountOf(name, config), own = a ? null : ownFolder(name, env);
  if (a || !own || !Object.values(config?.subscriptions ?? {}).some((s) => s?.harness === name)) return a;
  return { ...accountAt(name, name, own.dir, HARNESSES[name].folder.unnamed ? !own.named : undefined), own: true, named: own.named };
};
// What decides which of one harness's accounts comes first, as a fingerprint: each account's name, whether it is on, what
// it is for, its reserve, hardest work, billing and share, and the login and real folder its name is here, in the
// settings' order (which decides between equals). Dispatch saves it and launch compares it, so any change between the two
// is seen, whichever it is. Null when the settings hold none.
export const accountsPrint = (kind, config, env = process.env) => {
  const login = (n) => { try { const dir = accountOf(n, config)?.dir ?? ownFolder(n, env)?.dir; return [sourceKey(n, config, env), dir ? folderSha(dir) : null]; } catch { return null; } };
  const rows = Object.entries(config?.subscriptions ?? {}).filter(([n, s]) => (s?.harness ?? n) === kind)
    .map(([n, s]) => [n, s.enabled !== false, s.use ?? "normal", s.reserve ?? null, s.hardest_work ?? null, s.billing ?? null, s.share ?? null, login(n)]);
  return rows.length ? createHash("sha256").update(JSON.stringify(rows)).digest("hex").slice(0, 12) : null;
};
// The extra account a harness's own entry is the same login as, here: the environment names that account's folder, or
// names none and the account lists the default. Its name, or null. `sameLoginWhy` says so where the harness's own entry
// is left out of a ranking: the login is ranked once, as the account, whose settings are written for it. An account
// turned off stands in for nothing: the harness's own entry is then the login's one name, and is ranked.
export const sameLogin = (name, config, env = process.env) => (Object.hasOwn(HARNESSES, name) && HARNESSES[name].folder
  ? Object.keys(config?.subscriptions ?? {}).find((n) => config.subscriptions[n].harness === name && config.subscriptions[n].enabled !== false && sourceKey(n, config, env) === sourceKey(name, config, env)) ?? null : null);
export const sameLoginWhy = (name, config, env = process.env) => {
  const other = sameLogin(name, config, env), v = other && HARNESSES[name].folder.variable;
  return other ? `the same account as ${other} here: ${configDirOf(envOn(env, v)) ? `${v} names its folder` : `${v} is unset, and its folder is ${HARNESSES[name].label}'s default`}` : null;
};
// Its sign-in check runs with its folder, and its answer is kept under its source key. The step names the folder to
// sign in with.
const signInAs = (a, o) => signInState(accountKey(a), HARNESSES[a.kind], { ...o, ask: (cmd, args) => (o?.ask ?? probe)(cmd, args, { account: a.env }) });
const hintAs = (a, state) => `${signInHint(HARNESSES[a.kind], state)}${state === "no" ? ` ${withFolder(a)}` : ""}`;
// How a step names an extra account's folder: its variable set to it, or unset.
export const withFolder = (a) => { const v = HARNESSES[a.kind].folder.variable; return `with ${v} ${a.env[v] === null ? "unset" : `set to ${a.dir}`}`; };
// Is this harness signed in: `{ state, billing }`, the state "yes", "no", or "no answer", and what the same answer said
// about billing. Kept in the cache between calls (signin.mjs); `fresh` checks again now. `notReady` says why a harness
// gets no work, or null when it is signed in.
// Each takes a harness's name, or an extra account (accountOf); `signInWhy` says why one in `state` gets no work.
export const signIn = (name, o) => (typeof name === "string" ? signInState(sourceKey(name), HARNESSES[name], o) : signInAs(name, o));
export const signInWhy = (name, state) => (typeof name === "string" ? signInHint(HARNESSES[name], state) : hintAs(name, state));
export const notReady = async (name, o) => { const { state } = await signIn(name, o); return state === "yes" ? null : signInWhy(name, state); };
// A slow source's `check` (a person's read now, or the background refresh): a harness's own reading must never start
// its sign-in, so one that is not signed in is not read, and says why. (A function declaration: the entries above use it.)
function gated(name, read) { return async (o) => { const why = await notReady(name); return why ? { ok: false, excluded: true, why } : read(o); }; }
const KIND_ERROR = `--subscription must be ${KINDS.slice(0, -1).join(", ")}, or ${KINDS.at(-1)}, or an extra account of one in your config (<harness>-<name>)`;
export const kindError = () => new Error(KIND_ERROR);
// The harnesses that take a reasoning effort of their own. Antigravity's model ids carry it, and Grok Build's may.
export const TAKES_EFFORT = KINDS.filter((n) => HARNESSES[n].effort);
// The effort a model id ends in, where the harness's ids carry one: a harness with no effort flag (Antigravity), or
// one whose ids may end in a level beside its flag (`effortInId`: Grok Build). One qualifier may follow the level
// (`…-high-fast`). Such a model is its effort: setup keeps no everyday effort beside it, and record reads it from the id.
const EFFORT_IN_ID = /-(minimal|low|medium|high|xhigh|max)(?:-[a-z0-9]+)?$/;
export const effortInModel = (kind, model) => { const h = Object.hasOwn(HARNESSES, kind) ? HARNESSES[kind] : null; return h && (!h.effort || h.effortInId) ? String(model ?? "").match(EFFORT_IN_ID)?.[1] ?? null : null; };
// Where routr's skills are installed: the shared folder, then each harness's own.
export const SKILL_FOLDERS = [".agents/skills", ...KINDS.map((n) => HARNESSES[n].skills).filter(Boolean)];
// The skills folder of each extra account whose harness reads skills from its own folder: the same place inside the
// account's folder as inside the harness's default one, so routr's skills are linked there as they are for the harness.
// An account on the default folder has the harness's place already. A folder that is not a full path is left out.
export const accountSkillFolder = (name, harness, folder) => {
  const h = HARNESSES[harness], dir = h?.skills && h.folder && configDirOf(folder);
  return dir && !atDefault(harness, dir) ? [{ label: name, path: join(dir, relative(h.folder.default, h.skills)) }] : [];
};
export const accountSkillFolders = (config) => Object.entries(config?.subscriptions ?? {}).flatMap(([name, s]) => (s?.harness ? accountSkillFolder(name, s.harness, s.config_dir) : []));
// The skills routr installs, each a folder under skills/ in this repository: the routr skill, and routr-orchestrate,
// which only the user starts (`/routr-orchestrate <plan>`).
export const SKILLS = ["routr", "routr-orchestrate"];


export const MODEL_REQUIRED = "--model is required; a worker must not use the harness default";
export function subagentDefaults({ kind, subagentModel, subagentEffort }) {
  const h = Object.hasOwn(HARNESSES, kind) && HARNESSES[kind];
  if (!h) throw kindError();
  if ((subagentModel || subagentEffort) && !h.subagents) throw new Error(`${h.label} (${kind}) has no setting for all subagents; --subagent-model and --subagent-effort are unsupported`);
  return { argv: [], env: {}, warnings: [], ...(h.subagents?.({ model: subagentModel, effort: subagentEffort }) ?? {}) };
}
// What a harness's start is given in its environment beside its arguments: its subagent fallbacks, and its effort where
// the harness takes that from the environment (`effortEnv`). The same for a pane, a tab and every headless turn.
export const startEnv = ({ kind, effort, subagentModel, subagentEffort }) => { const h = HARNESSES[kind];
  return { ...subagentDefaults({ kind, subagentModel, subagentEffort }).env, ...(effort && effort !== h.autoEffort && h.effortEnv ? h.effortEnv(effort) : {}) }; };
// `interactive: false`: the flags for a headless start, which has words of its own in place of `interactive`. `core`: as it
// starts in a herdr-core terminal.
// `session`: the id an `assign` harness starts its conversation under (worker-session.mjs); ignored by any other.
export function plan({ kind, model, effort, cwd, dryRun = false, subagentModel, subagentEffort, interactive = true, core = false, session }) {
  const h = Object.hasOwn(HARNESSES, kind) && HARNESSES[kind];
  if (!h) throw kindError();
  const subagents = subagentDefaults({ kind, subagentModel, subagentEffort });
  if (!model && !dryRun) throw new Error(MODEL_REQUIRED);
  if (effort && !h.effort) throw new Error(h.noEffort);
  if (effort && effortInModel(kind, model)) throw new Error(`${model} already ends in an effort: leave --effort off, or use the id without the ending`);
  if (h.dirFlag && !cwd) throw new Error(`${kind} requires a directory for ${h.dirFlag}`);
  if (effort === h.autoEffort) effort = undefined;
  const start = core ? { ...h, ...h.core } : h;
  const argv = [...(interactive ? start.interactive ?? [] : []), ...start.permissions, ...(interactive && start.trust && cwd ? start.trust(cwd) : []), ...(h.dirFlag ? [h.dirFlag, cwd] : []), ...(model ? [h.model, model] : []),
    ...(effort && !h.effortEnv ? [h.effort, h.effortValue?.(effort) ?? effort] : []), ...(session && h.session?.flag ? [h.session.flag, session] : []), ...subagents.argv];
  return {
    executable: h.executable, argv, env: startEnv({ kind, effort, subagentModel, subagentEffort }),
    warnings: [...(!model ? [warning("model_required", "Plan only: choose --model before launching.")] : []), ...(h.notes?.(model, effort) ?? []), ...subagents.warnings],
  };
}

// What a harness runs with in a herdr-core terminal: its plan there, and its first message as an argument. That message is never the brief: `hc` keeps a terminal's argv, and `ps` shows it (p50).
export const terminalPlan = (o, firstMessage) => {
  const h = HARNESSES[o.kind], p = plan({ ...o, core: true });
  return { ...p, argv: [...p.argv, ...(h.promptFlag ? [h.promptFlag] : []), firstMessage] };
};

// What `codex login status` says about billing (Codex's `auth.billing`). Measured 2026-11-29 (codex-cli 0.172.0,
// macOS): signed in with `codex login --with-api-key` it prints "API key configured - <the key, masked>", and its
// app server then answers the rate-limit read with an error ("chatgpt authentication required to read rate
// limits", usage.mjs): a key has no plan window, so this line is what says how the account is paid for. A fixed
// reason, never text from the answer, which carries the masked key.
export const codexBilling = (out) => (/^\s*API key configured\b/m.test(String(out ?? "")) ? { billing: "metered", why: KEY_WHY } : null);

// Each harness's usage reader, by name, so doctor, dispatch, and `routr usage` read the same way.
export const SOURCES = Object.fromEntries(KINDS.map((n) => [n, HARNESSES[n].usage]));

// A reading, settled by what the harness's own status said about billing (`auth.billing`). With no windows it is that
// class, the status command its source, and the reason its note: an API-key Claude is `metered` instead of "no
// windows, set billing yourself" (measured 2026-10-07: its /usage cannot tell). Windows the read of this call returned
// are kept, and the disagreement is noted, not resolved by a guess. Windows from any earlier reading (behind a failed
// read, or routr's own kept copy) are not ranked: they may be another sign-in's. The user's own `billing` still wins
// over this (pick.mjs).
export function withBilling(name, u, b, { kept = false } = {}) {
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
  return { ...rest, source: from, class: "metered", billing, note: `metered: ${b.why}` };
}
