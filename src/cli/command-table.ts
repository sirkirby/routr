// The command table: every routr command, one entry each, and the one place that knows a command. Help
// and the contract tests read its help fields (name, description, args, flags) and `contract`, which marks a command
// whose output docs/contracts.md covers: `fields`, its own top-level fields beside the five every answer starts with,
// or `text` for a screen. The dispatcher (routr.ts) and tracing read the rest. Every entry writes out each rule below,
// false or null being a decision, so a new command cannot skip one by leaving it out (a test holds them all):
//   reach: "first": only as the line's first word, given its words as typed (with `word`: only with that word right
//          after it, given the words after the word). "globals": the first word left once --config and --headroom are
//          taken off the line, wherever they stand. "brief": as globals, and it reads a brief: --lead-session is taken
//          off too, and help is only the word right after it. "early": dispatched before this table loads (statusline,
//          which runs on every Claude Code turn); its entry is its help.
//   exit:  "zero": prints run's answer, if it returns one, and exits 0 whatever it says (an advice command fails open).
//          "natural": as zero, but an answer that is ok ends without forcing an exit, so work the command started
//          finishes first (a usage read it is stopping: on Windows its taskkill must end, or the reader's tree is left
//          running); a refusal exits 0. "ok": prints run's answer and exits 0 when it is ok, else 1. "own": run prints,
//          and returns its exit code (null: keep running, as the holder does).
//   trace: false, or { state, lead, links }: a span `routr <name>`, with `routr.<name>.state`, the lead's session id as
//          its gen_ai.conversation.id (from a `--lead-session` flag only where the entry has one),
//          links to a worker's launch. `untraced(line)`: routr's own forms of the command, as typed, never traced.
//   refresh: check an existing lead's terminal on entry, only acknowledge activity, or leave it to the command.
//   teamWarning: include the Codex hook review reminder on JSON answers with warnings.
//   autoUpdate: start the detached daily updater (at most once a day) before the command runs.
//   decisionModel: "assessment" or "check": its answer carries that decision-model reading, or an `unavailable` naming
//          the model; "probe": it calls a decision model to test it; null: neither.
//   advice: an advice command (docs/guarantees.md): it changes nothing of the user's and fails open.
//   run(ctx): the command; its module is imported inside, so loading the table loads no command code. null: early.
//          ctx, reached first: { args, settings, print, failed, loadConfig }. Reached after the globals: { mode, args,
//          take, takeAll (each takes from args), configPath, loaded, given, notes (the input notes), warnings(why) (the
//          input notes, and headroom_unused, "<why>; --headroom is for ...", when --headroom was given), lead, print }.
// A flag's `guard`: the line is refused when a global flag took it as its value ("joined": `--flag=<value>` counts
// too), with the entry's `refusal`: { headline, tail, extra, indent, beforeUpdate } for a JSON answer, or "screen" for
// text on stderr and exit 2. `indent` is how the entry's JSON answer is printed.
import { HARDEST, list, RESERVE } from "./wording.ts";
import { HARNESSES, KINDS, TAKES_EFFORT } from "../harnesses/harnesses.ts";
import { leadHarness, leadHarnesses, loadLead } from "../teams/leads.ts";
import { NAME_RULE } from "../workers/worker-record.ts";
import { CHECK_VERSION, LEVELS } from "../advice/questions.ts";
// What help says of the harnesses comes from the registry: which ones have a property, and what it says of itself.
import type { First, Global } from "./contexts.ts";
type Help = { label: string; shortLabel: string; skills?: unknown; openList?: unknown; subagents?: unknown; folder?: unknown;
  effort?: unknown; effortInId?: unknown; efforts?: unknown; autoEffort?: unknown;
  usage: { source: string; check?: unknown; checkHelp?: string; readHelp?: string } };
const registry: Record<string, Help> = HARNESSES;
const having = (test: (h: Help) => unknown) => KINDS.filter((n) => test(registry[n]));
const labels = (kinds: string[], key: "label" | "shortLabel" = "label") => kinds.map((n) => registry[n][key]);
const teamUsage = `describe <text>|peers <a> <b>|${leadHarnesses().flatMap((h) => [h + "-hook", h + "-mcp"]).join("|")}`;
const FRESH = having((h) => h.usage.check);
// The harnesses with a skills folder of their own, in the order help has always named them (a test holds it to the registry).
export const OWN_SKILL_FOLDERS = "Claude Code, Kiro, Antigravity";
const SUBAGENT_DEFAULTS = list(labels(having((h) => h.subagents)), "or");
const USAGE_HELP = [...having((h) => h.usage.readHelp).map((n) => registry[n].usage.readHelp),
  `${FRESH.map((n) => `\`routr usage ${n}\` ${registry[n].usage.checkHelp}`).join(", and ")} (routr otherwise does ${FRESH.length === 1 ? "it" : FRESH.length === 2 ? "both" : "each"} in the background about once per working session, and at once after an update when the last try got no reading)`].join(" ");
const CONFIG = { name: "--config", arg: "<path>", description: "path to config file. Use ./ before a filename starting with a dash", required: false, default: "~/.config/routr/config.json" };
const UNUSED_HEADROOM = { name: "--headroom", arg: "<subscription>=<share>", description: "accepted as a global flag, the reading is ignored", repeatable: true, ignored: true };
const JSON_COMPAT = { name: "--json", description: "accepted for compatibility, output is always JSON", required: false, ignored: true };
const NOT_TRACED = false;
const commands = () => import("./commands.ts");
const okCode = (r: {ok: boolean}) => (r.ok ? 0 : 1);

// The value flag that is the last word with no value after it, reading `args` in order with each of `valueFlags`
// taking the word that follows; undefined when every one has its value.
export function danglingFlag(args: string[], valueFlags: string[]) {
  for (let i = 0; i < args.length; i++) if (valueFlags.includes(args[i])) { if (i === args.length - 1) return args[i]; i++; }
  return undefined;
}
// A harness's own settings name these two forms and the harness runs them itself, a hook at every prompt:
// `team <harness>-hook`, one hook event, and `team <harness>-mcp`, its tool server. The command and the entry's
// refusals know them by this one test.
const ENDPOINT = /^(.+)-(hook|mcp)$/;
export const watcherLine = (line: string[]) => line[0] === "team" && line[1] === "--watch-mail";
export const endpointLine = (line: string[]) => line.length === 2 && line[0] === "team" && !!leadHarness(ENDPOINT.exec(line[1]!)?.[1]);
// A hook call by its shape alone, also for a harness this routr does not know: hooks a newer routr wrote can outlast it.
export const hookLine = (line: string[]) => line.length === 2 && line[0] === "team" && ENDPOINT.exec(line[1]!)?.[2] === "hook";
// A terminal worker's own program, by its whole form as launch writes it and nothing more: `workers --run <run folder>
// --id <id>`, neither of them a flag. The command and the entry's refusals know it by this one test.
export const runnerLine = (line: string[]) => line.length === 5 && line[0] === "workers" && line[1] === "--run" && Boolean(line[2]) && !line[2].startsWith("-") && line[3] === "--id" && Boolean(line[4]) && !line[4].startsWith("-");

export const COMMANDS = {
  subagent: {
    name: "subagent", refresh: "activity", teamWarning: false,
    contract: { fields: ["id", "ts", "mode", "question_set", "brief_sha", "brief_chars", "provider", "decision_model", "unmeasured", "ms", "answers", "level", "sure", "between", "work_type", "high_risk", "worker", "facts", "notes", "meaning"] },
    description: "a worker, a lead or any agent is about to spawn a subagent of its own harness → what the work demands (work handed to another account goes through dispatch); unavailable names missing readings, with a no-reading headline on fallback",
    args: [
      { name: '"<brief>"', description: "task brief, word for word what the subagent will get (or pipe it on stdin or pass --task-file); unknown flag-led input without a stdin brief is refused; quote a multi-word inline brief containing flags", required: true },
    ],
    flags: [
      UNUSED_HEADROOM,
      { name: "--lead-session", arg: "<id>", description: "your known session id when routr cannot read it from the harness environment; UUIDv4, UUIDv7 or 16–64 lowercase hex characters; only a valid id is consumed from inline advice; other words stay in the brief with a flag-like note; invalid file-based values are ignored with a fixed warning; never invent one", required: false },
      { name: "--task-file", arg: "<path>", description: "read the exact task from a file instead of inline text or stdin", required: false },
      CONFIG,
    ],
    reach: "brief", exit: "natural", trace: { state: false, lead: true, links: false }, autoUpdate: true, decisionModel: "assessment", advice: true,
    run: async (ctx: Global) => (await import("./command-line.ts")).adviseOnBrief(ctx),
  },
  dispatch: {
    name: "dispatch", refresh: "activity", teamWarning: false,
    contract: { fields: ["id", "ts", "mode", "question_set", "brief_sha", "brief_chars", "provider", "decision_model", "unmeasured", "ms", "answers", "level", "sure", "between", "work_type", "high_risk", "worker", "facts", "notes", "meaning", "subscriptions", "accounts", "account_prints", "where"] },
    description: "an orchestrator is about to launch a worker → work assessment plus eligible subscriptions and headroom; start from the account your settings put first, and choose model and effort for quality; unavailable names failed decision-model and usage readings, with recovery actions; warnings names an account that is set up and gets no work; fresh usable readings stay available",
    args: [
      { name: '"<brief>"', description: "task brief, word for word what the worker will get (or pipe it on stdin or pass --task-file); unknown flag-led input without a stdin brief is refused; quote a multi-word inline brief containing flags", required: true },
    ],
    flags: [
      { name: "--lead-session", arg: "<id>", description: "your known session id when routr cannot read it from the harness environment; UUIDv4, UUIDv7 or 16–64 lowercase hex characters; only a valid id is consumed from inline advice; other words stay in the brief with a flag-like note; invalid file-based values are ignored with a fixed warning; never invent one", required: false },
      { name: "--task-file", arg: "<path>", description: "read the exact task from a file instead of inline text or stdin", required: false },
      CONFIG,
      { name: "--headroom", arg: "<subscription>=<share>", description: "override a reading with usage you read yourself: the share left, 0.9 or 90% (not for a harness that is not signed in)", required: false, repeatable: true },
    ],
    reach: "brief", exit: "natural", trace: { state: false, lead: true, links: false }, autoUpdate: true, decisionModel: "assessment", advice: true,
    run: async (ctx: Global) => (await import("./command-line.ts")).adviseOnBrief(ctx),
  },
  usage: {
    name: "usage", refresh: "activity", teamWarning: false,
    contract: { fields: ["level", "subscriptions", "subscription", "reading"] },
    description: `what routr sees of each subscription's usage and the order your settings put the accounts in (advised is the first); changes nothing of yours. ${USAGE_HELP}`,
    args: [{ name: "[<subscription>]", description: `only this one; for ${list(FRESH, "or")}, read its /usage now`, required: false }],
    flags: [
      CONFIG,
      JSON_COMPAT,
      { name: "--headroom", arg: "<subscription>=<share>", description: "usage you read yourself, as for dispatch (0.9 or 90%)", required: false, repeatable: true },
      { name: "--level", arg: "<basic|standard|strong>", description: "refresh eligible accounts for your chosen work level without reassessing the brief; unnamed usage only, once, without --background. Plain usage uses basic", required: false, guard: "joined" },
    ],
    // A refused line refreshes nothing, not even the updater: usage's refusal has always come before it (record's after).
    refusal: { headline: "no usage view", tail: "eligibility was not refreshed", extra: { level: "basic" }, beforeUpdate: true },
    reach: "globals", exit: "zero", indent: 1, autoUpdate: true, decisionModel: null, advice: true,
    // `usage --background` is the detached refresh routr starts itself.
    trace: { state: false, lead: false, links: false, untraced: (line: string[]) => line.includes("--background") },
    // Never blocks an agent.
    run: async ({ args, loaded, given, notes, configPath }: Global) => (await commands()).usageCommand(args, loaded().config, given, { warnings: [...loaded().notes, ...notes], otel: { configPath } }),
  },
  launch: {
    name: "launch", refresh: "activity", teamWarning: true,
    contract: { fields: ["state", "kind", "subscription", "name", "pane", "cwd", "model", "effort", "start", "steps", "ran", "would_run", "prompt_chars", "advice", "worktree", "needs_input", "screen", "launch_id", "run_id", "takes_over", "level", "account", "worker", "where", "lead_terminal", "team"] },
    description: `start a worker with matching task advice: in a herdr pane; in a herdr-core terminal (the Herdr app), the harness in its own terminal under HC_TERMINAL_ID (lead_terminal names the expected parent and space, and a placement warning gives a check before more launches), followed with hc; or anywhere else a headless ${list(labels(KINDS), "or")} worker; new pane shells, terminal workers and headless workers get ROUTR_WORKER=1, their name (ROUTR_WORKER_NAME) and their record's id (ROUTR_WORKER_RUN); run by the lead of a local team, the worker gets the lead's project (ROUTR_TEAM_PROJECT, omitted on dry runs) and joins that team (the answer's team) unless --isolated is given or --pane names a pane of your own; \`routr wait\` follows a worker wherever it runs; unavailable carries the saved decision-model entries and recovery action (older advice names no attempted model); follow next for recovery, recording and cleanup`,
    flags: [
      { name: "--lead-session", arg: "<id>", description: "your known session id when routr cannot read it from the harness environment; UUIDv4, UUIDv7 or 16–64 lowercase hex characters; malformed values are ignored with a fixed warning; never invent one", required: false },
      { name: "--harness", arg: "<name>", description: `the harness the model runs on (${KINDS.join(", ")}); launch takes its account from the advice: that harness's first with room, by use (first, then normal, then fallback). Needs a task`, required: "required unless --subscription is given" },
      { name: "--subscription", arg: "<name>", description: `name the account yourself, as dispatch ranks it and record takes it (${KINDS.join(", ")}, or an extra account's name, <harness>-<name>); a harness's own name is the login its environment or its default folder names, not the advised one. A fallback account is refused while a first or normal one of that harness has room, unless --account-why is given`, required: "required unless --harness is given" },
      { name: "--level", arg: "<basic|standard|strong>", description: "with a task and its advice, the work level you chose", required: false, default: "advised level" },
      { name: "--why", arg: "<reason>", description: "with a task and its advice, why you chose this level, model and effort, in one line (at most 500 characters). Shown in the headline and kept locally", required: false },
      { name: "--account-why", arg: "<reason>", description: "with a task: why the work goes to another account than the advised one, of this harness or another, in a line (at most 500 characters). Little room left on the advised account is not one. Kept in the ledger, local only", required: false },
      { name: "--name", arg: "<name>", description: `worker agent name (${NAME_RULE})`, required: true },
      { name: "--model", arg: "<id>", description: "model id; model, effort and fallback values refuse PowerShell quote characters (ASCII quotes or U+2018–U+201E) on every path", required: true },
      { name: "--cwd", arg: "<path>", description: "working directory", required: false, default: "." },
      { name: "--effort", arg: "<level>", description: "reasoning effort", required: false },
      { name: "--subagent-model", arg: "<id>", description: `opt-in fallback for a spawn that names no model (${SUBAGENT_DEFAULTS}); leave off unless this worker needs it; independent of --subagent-effort; existing panes get no environment fallback, existing agents keep their settings, with a warning`, required: false },
      { name: "--subagent-effort", arg: "<level>", description: `opt-in fallback for a spawn that names no effort (${SUBAGENT_DEFAULTS}); leave off unless this worker needs it; independent of --subagent-model; Anthropic's changelog dates it to 2.1.316, earlier versions untested; existing panes get no environment fallback, existing agents keep their settings, with a warning`, required: false },
      { name: "--rules-file", arg: "<path>", description: "your process rules for the worker (what it may do, how to report, git steps): added after the task, and never read by routr, which judges only the task", required: false },
      { name: "--advice", arg: "<file>", description: "the advice file from `routr dispatch`: launch refuses unreadable, malformed, nonmatching or `routr subagent` advice; a dry run refuses with ok:false, and still plans when --subscription named the account", required: "required with a task" },
      { name: "--ledger", arg: "<file>", description: "write this run's row to the given ledger; later worker commands follow it through the run folder", required: false, default: "~/.local/share/routr/ledger.jsonl" },
      { name: "--takes-over", arg: "<launch_id>", description: "the launch whose work this worker takes over: the count of fixes sent to that work goes on from there (routr send). Refused when routr has no such launch", required: false },
      { name: "--pane", arg: "<id>", description: "existing herdr pane to run in: at a shell prompt, or with an idle agent of the subscription's harness already running in --cwd (it is adopted, keeps its model and effort, and is sent the task; one not idle yet is never waited on: run the launch again once it is)", required: false },
      { name: "--isolated", arg: null, description: "keep this worker out of team mail. A rerun in the same worker's pane ends its original membership even from another project. Check unavailable for a failed departure. For a review that must not see the team's correspondence: start a new worker for one, since an agent reused with --pane keeps what it has read", required: false, default: false },
      { name: "--continue", arg: null, description: "routr's own, in the rerun `next` gives for a pane this launch split on an account it holds to its folder; refused without --pane", required: false },
      { name: "--worktree", arg: "<branch>", description: "give the worker its own git worktree on a new branch (the rule for workers): in herdr, opened as a workspace nested under the repo; outside herdr, in the Herdr app too, made by routr under ~/.local/share/routr/worktrees", required: false },
      { name: "--base", arg: "<ref>", description: "the commit the worktree's new branch starts from: a branch, tag, or commit id (stacked work, a reviewer of one commit; with --worktree)", required: false, default: "the checkout's HEAD" },
      { name: "--copy", arg: "<path>", description: "copy an untracked file or folder into the worktree. Give a path relative to --cwd (repeatable, with --worktree)", required: false, repeatable: true },
      { name: "--direction", arg: "<right|down>", description: "split direction", required: false, default: "right if wide else down" },
      { name: "--task", arg: "<text>", description: "task prompt string (mutually exclusive with --task-file)", required: false },
      { name: "--task-file", arg: "<path>", description: "file containing task prompt (mutually exclusive with --task; outside herdr, in the Herdr app too, a task is required)", required: false },
      { name: "--timeout", arg: "<duration>", description: "readiness timeout, more than 0: a whole number with its unit, ms, s, m or h (120s, 2m); a number without a unit is refused (outside herdr: for the worker's process to start and the harness to take the task; in a herdr-core terminal: for it to report working)", required: false, default: "120s" },
      { name: "--dry-run", arg: null, description: "plan a pane launch without executing it. Check ok and error before using would_run: a named subscription can still yield a plan after a refusal. Enabled OpenTelemetry export may queue the plan span (no launch index entry)", required: false, default: false },
    ],
    reach: "first", exit: "ok", trace: { state: true, lead: true, links: false }, autoUpdate: false, decisionModel: null, advice: false,
    run: async ({ args, settings }: First) => (await import("../launch/launch.ts")).launch(args, settings),
  },
  cleanup: {
    name: "cleanup", refresh: "entry", teamWarning: false,
    contract: { fields: ["state", "steps", "ran", "cwd", "pane", "worktrees", "worktree", "branch", "name"] },
    description: "finish a worker: remove the worktree `launch --worktree` made (closing its workspace), or close the pane launch split, or (`--worker`) any worker by its name: its worktree, through the same checks, and then its run folder and reports, after asking the harness of a Claude Code, Codex or Grok Build worker in a tab or headless, or of a Claude Code worker in a pane it closes, what its session used, for the run's row (a headless Antigravity worker's count is the one its own output gave; a step says so; ROUTR_NO_USED_READ=1 turns it off); a terminal worker's terminal is ended first, and a pane worker's pane is closed when routr opened it. The way to end every worker: closing a worktree's pane leaves the worktree behind. Refuses while anything it can see runs there (outside herdr it cannot see what runs in a worktree's folder), and never removes uncommitted changes, files the worker made, or a commit no branch or tag holds; files copied in with --copy and left unchanged go with it, and so do files git ignores. Keeps the branch unless --delete-branch. With no worker named, lists the repo's worktrees and what it would do with each",
    flags: [
      { name: "--cwd", arg: "<repo>", description: "the repository (the main checkout or any of its worktrees)", required: false, default: "." },
      { name: "--worktree", arg: "<branch>", description: "the worker's worktree, by the branch given to launch --worktree (name one worker: --worktree, --path, --pane, or --worker)", required: false },
      { name: "--path", arg: "<path>", description: "the worker's worktree, by its folder (one on no branch, or made by hand)", required: false },
      { name: "--pane", arg: "<id>", description: "a worker launched without --worktree: close its pane (a worktree's only pane is refused, with the command that removes the worktree). Takes no --cwd", required: false },
      { name: "--worker", arg: "<name>", description: "a worker by its name, wherever it runs: remove its worktree (with the same checks) and then its run folder and reports, once a headless worker's process and its harness's process group have ended (it cannot see a command that left them), once a terminal worker that is not working has had its terminal ended with hc, or once a pane worker that is not working or asking has had its pane closed (a pane routr opened, with nothing else running in it) or gone with its worktree. Takes no --cwd", required: false },
      { name: "--delete-branch", arg: null, description: "also delete the worktree's branch, once its work has landed: git deletes it only when it is merged (with --worktree, --path or --worker)", required: false, default: false },
      { name: "--dry-run", arg: null, description: "check and say what it would do; with export off, change nothing; when export is on, may queue records and start the detached sender", required: false, default: false },
    ],
    reach: "first", exit: "ok", trace: { state: true, lead: false, links: true }, autoUpdate: false, decisionModel: null, advice: false,
    run: async ({ args, settings }: First) => (await import("../workers/cleanup.ts")).cleanup(args, settings),
  },
  wait: {
    name: "wait", refresh: (line: string[]) => line.includes("--mail") ? "none" : "entry", teamWarning: true,
    contract: { fields: ["state", "workers", "questions", "messages", "elsewhere", "where"] },
    description: "wait for workers, wherever they run: headless ones, pane workers in herdr, and terminal workers; returns when one finishes a turn, fails, stops or is lost, when a pane or terminal worker waits at a question (needs input), when a watched worker asks you a question in its launch project (once for each, by its message id, never its text), or at the timeout with the ones still running; a headless turn has its report's path, while a pane turn says to read its pane with herdr and a terminal turn its tab with hc; when a turn ends with uncommitted files in its worktree, the worker's row gives the count and a step shows how to look",
    flags: [
      { name: "--name", arg: "<name>", description: "a worker to wait on (repeatable)", required: false, default: "this session's workers still running or with news, by launch place for records without a session", repeatable: true },
      { name: "--mail", description: "listen in this lead's Git project for unread mail as well as worker news, even with no workers. Lists messages without their text. Keep it running in the background where completion starts a turn. Otherwise see where.listener", required: false },
      { name: "--timeout", arg: "<duration>", description: "how long to wait: a whole number with its unit, ms, s, m or h (90s, 50m); a number without a unit is refused, except 0, which looks once and returns; in a foreground call, keep it under your own shell tool's command limit (Claude Code's default is 2 minutes)", required: false, default: "90s, unlimited with --mail" },
    ],
    reach: "first", exit: "zero", trace: { state: true, lead: false, links: true }, autoUpdate: false, decisionModel: null, advice: false,
    run: async ({ args, settings }: First) => (await import("../workers/workers.ts")).waitCommand(args, settings),
  },
  send: {
    name: "send", refresh: "entry", teamWarning: false,
    contract: { fields: ["state", "name", "message", "fixes"] },
    description: "a correction or follow-up for a worker: through a headless worker's holder, through herdr to a pane worker (once, never typed into one at a question), or through hc to a terminal worker using a message file in its run folder (owner-only on macOS and Linux); new work is a new launch with its own advice. It counts the fixes sent to a worker's work; from the third, it sends nothing until you give your call and a short reason, and then sends it",
    flags: [
      { name: "--name", arg: "<name>", description: "the worker", required: true },
      { name: "--kind", arg: "<fix|other>", description: "what the message is: fix, work that came back short going back to be put right; other, anything else (an answer, a question, a check you ask for, more of the same message)", required: true },
      { name: "--call", arg: "<design|edge-case|defect>", description: "with a fix: what you take it to be, a flaw in the design underneath, an edge case hardly anyone will meet, or a real new defect. Kept in the ledger, local only", required: "required from the third fix on" },
      { name: "--why", arg: "<reason>", description: "with --call: your reason, in a line (at most 500 characters). Kept in the ledger, local only", required: "required with --call" },
      { name: "--task", arg: "<text>", description: "the message (mutually exclusive with --task-file)", required: false },
      { name: "--task-file", arg: "<path>", description: "file containing the message (mutually exclusive with --task)", required: false },
    ],
    reach: "first", exit: "ok", trace: { state: true, lead: true, links: true }, autoUpdate: false, decisionModel: null, advice: false,
    run: async ({ args, settings }: First) => (await import("../workers/workers.ts")).sendCommand(args, settings),
  },
  inbox: {
    name: "inbox", refresh: "none", teamWarning: true,
    contract: { fields: ["state", "peers", "message", "messages", "message_id", "sender", "correspondence", "to", "request", "note", "reply_to", "created", "expires", "read", "acknowledged", "answered", "withdrawn", "expired"] },
    description: "list unread mail for this lead. The unread count on command answers points here. For a worker, list waiting mail and the workers you may write to. Only read prints the text",
    args: [{ name: "read|ack <id>", description: "read a message or acknowledge a note", required: false }],
    flags: [
      { name: "--open", description: "lead only: list open questions, including ones already read", required: false },
      { name: "--peer", description: "lead only: list your workers' notes to one another or inspect one with read <id>", required: false },
    ],
    reach: "first", exit: "ok", trace: NOT_TRACED, autoUpdate: false, decisionModel: null, advice: false,
    run: async ({ args }: First) => (await import("../teams/lead-command.ts")).leadCommand("inbox", args),
  },
  message: {
    name: "message", refresh: "none", teamWarning: true,
    contract: { fields: ["message_id", "recipients", "reply_to", "state", "message", "wake", "wake_error"] },
    description: "send team mail as this lead. Each send is new. Each recipient lead has wake (listener, notice, turn_end, queued or next). Check delivery with routr message status <id>. As a worker, answer your lead or send a note your lead can read to an allowed teammate",
    args: [{ name: "status|cancel <id>", description: "lead only: check delivery and answer ids or withdraw unanswered deliveries", required: false }],
    flags: [
      { name: "--task-file", arg: "<file>", description: "message or answer text, at most 4096 bytes", required: "required to send or reply" },
      { name: "--to", arg: "<address|worker>", description: "as a lead, a participant address from routr team. As a worker, a name from routr inbox", required: false },
      { name: "--project", description: "lead only: other reachable leads seen in this Git project within 24 hours, skipping full inboxes", required: false },
      { name: "--team", description: "lead only: your workers", required: false },
      { name: "--request", description: "lead only: ask for an answer from each recipient", required: false },
      { name: "--reply", arg: "<id>", description: "answer a question you read, in place of an audience", required: false },
    ],
    reach: "first", exit: "ok", trace: NOT_TRACED, autoUpdate: false, decisionModel: null, advice: false,
    run: async ({ args }: First) => (await import("../teams/lead-command.ts")).leadCommand("message", args),
  },
  ask: {
    name: "ask", refresh: "none", teamWarning: false,
    contract: { fields: ["state", "message_id", "correspondence", "wake", "wake_error"] },
    description: "for a worker a team lead launched: ask your lead a question and wait for its answer inside your turn. While the question is unread, routr retries every ten seconds even after a turn-end reminder and reports wake (listener, notice, turn_end, queued or next). The answer is your lead's own text (correspondence), printed to you alone. With no answer in time it says so and gives the command that waits again. A worker with no team lead is told so and goes on",
    flags: [
      { name: "--question-file", arg: "<path>", description: "file with your question: text of at most 4096 bytes. The same question asked again the same day is the same question, never a second one", required: "required unless --question is given" },
      { name: "--question", arg: "<id>", description: "wait again for the answer to a question you asked, by the id ask gave it", required: false },
      { name: "--timeout", arg: "<duration>", description: "how long to wait for the answer: a whole number with its unit, ms, s, m or h; 0 looks once and returns; keep it under your own shell tool's command limit", required: false, default: "90s" },
    ],
    reach: "first", exit: "ok", trace: NOT_TRACED, autoUpdate: false, decisionModel: null, advice: false,
    run: async ({ args }: First) => (await import("../teams/worker-mail.ts")).askCommand(args),
  },
  workers: {
    name: "workers", refresh: (line: string[]) => runnerLine(line) ? "none" : "entry", teamWarning: false,
    contract: { fields: ["workers", "where"] },
    description: "each worker, where it is and the advised and chosen work levels when known: a headless worker's state, turn, seconds since its last event, last tool, session and the path of its latest report; never its text; a pane worker's row says which pane its terminal is in now, and a terminal worker's which terminal, each with the commands that follow it; with export off, changes nothing but a terminal worker's session id, kept once found; when export is on, may queue records and start the detached sender",
    flags: [{ name: "--name", arg: "<name>", description: "only this worker (repeatable)", required: false, repeatable: true }],
    reach: "first", exit: "own", autoUpdate: false, decisionModel: null, advice: false,
    // `workers --hold <run folder>` is the holder itself, which launch and send start detached; it prints nothing and keeps
    // running. `workers --run <run folder> --id <id>` is a terminal worker's own program, the one hc runs in its terminal:
    // the harness has that terminal to itself, and its exit code is this one's. Neither is traced.
    trace: { state: true, lead: false, links: true, untraced: (line: string[]) => ["--hold", "--run"].includes(line[1]) && Boolean(line[2]) },
    run: async ({ args, settings, print }: First) => {
      if (args[0] === "--hold" && args[1]) { await (await import("../workers/backends/headless.ts")).hold(args[1]); return null; }
      if (runnerLine(["workers", ...args])) return await (await import("../workers/backends/backend-terminal.ts")).runWorker(args[1], args[3]);
      await print(await (await import("../workers/workers.ts")).workersCommand(args, settings)); return 0;
    },
  },
  stop: {
    name: "stop", refresh: "entry", teamWarning: false,
    contract: { fields: ["state", "name"] },
    description: "stop a headless worker through its own process (macOS and Linux: SIGTERM to the harness's process group, then SIGKILL if the harness has not gone; Windows: taskkill /T), never by a saved process id; stop a terminal worker through hc after checking its id; stop a pane worker by closing its pane, and its screen with it, only when routr opened that pane and it still holds the worker's terminal",
    flags: [{ name: "--name", arg: "<name>", description: "the worker", required: true }],
    reach: "first", exit: "ok", trace: { state: true, lead: false, links: true }, autoUpdate: false, decisionModel: null, advice: false,
    run: async ({ args, settings }: First) => (await import("../workers/workers.ts")).stopCommand(args, settings),
  },
  watch: {
    name: "watch", refresh: "entry", teamWarning: false,
    description: "a person's view of one headless worker: its state, tools and report paths as they change, never its text, until it is cleaned up; changes nothing, and closing it stops nothing. A terminal worker's own tab shows it instead, and a pane worker's own pane",
    flags: [{ name: "--name", arg: "<name>", description: "the worker", required: true }],
    reach: "first", exit: "own", trace: NOT_TRACED, autoUpdate: false, decisionModel: null, advice: false,
    // Text for a person, not an answer for an agent: it runs until the worker is cleaned up.
    run: async ({ args }: First) => { try { return await (await import("../workers/watch.ts")).watchCommand(args); } catch (e) { console.error(`routr: ${e && typeof e === "object" && "message" in e ? e.message ?? e : e}`); return 1; } },
  },
  share: {
    name: "share", refresh: "entry", teamWarning: false,
    description: "write judged work in exactly the form telemetry sends (no briefs or any text, nothing identifying) to a file you can read; sends nothing",
    flags: [
      UNUSED_HEADROOM,
      CONFIG,
      { name: "--out", arg: "<file>", description: "where to write it", required: false, default: "routr-ledger-<date>.jsonl beside the ledger it reads" },
      { name: "--ledger", arg: "<path>", description: "ledger to read", required: false, default: "~/.local/share/routr/ledger.jsonl" },
    ],
    reach: "globals", exit: "zero", trace: NOT_TRACED, autoUpdate: true, decisionModel: null, advice: false,
    run: async ({ take, loaded, configPath }: Global) => { console.log((await commands()).shareCommand({ configPath, ledger: take("--ledger"), out: take("--out") }, loaded().config)); },
  },
  telemetry: {
    name: "telemetry", refresh: "entry", teamWarning: false,
    description: "share anonymous outcomes (never text) once a day to help tune routr's questions: off unless you turn it on; `routr share` shows exactly what",
    args: [{ name: "status|on|off|send", description: "show the setting, turn it on or off, or send the new rows now (send --all: also rows from before telemetry started here)", required: false }],
    flags: [
      { name: "--all", description: "with send, include rows from before telemetry started here", required: false },
      { name: "--config", arg: "<path>", description: "config file that on/off writes", required: false, default: "~/.config/routr/config.json" },
    ],
    reach: "first", exit: "ok", indent: 1, trace: NOT_TRACED, autoUpdate: false, decisionModel: null, advice: false,
    run: async ({ args, loadConfig, failed }: First) => {
      const { sendRows, telemetryCommand, telemetryStatus, telemetryState, forgetConsentUnlessOn } = await import("../observability/telemetry.ts");
      const ci = args.indexOf("--config"), cfg = ci >= 0 ? args[ci + 1] : undefined;
      const words = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--config"); // flags in any order
      const seen = telemetryState();
      const { config } = loadConfig(cfg, words[0] === "send" ? () => forgetConsentUnlessOn({ telemetry: false }, undefined, seen, cfg) : undefined);
      const st = telemetryStatus(config, process.env, undefined, cfg);
      return words[0] !== "send" ? telemetryCommand(words, config, cfg)
        : !st.on ? { ok: false, error: `telemetry is off (${st.why_off}): nothing was sent` }
        : await sendRows({ configPath: cfg, all: args.includes("--all") }).catch(failed);
    },
  },
  feedback: {
    name: "feedback", refresh: "entry", teamWarning: false,
    description: 'send the maintainers a note, in your words: routr feedback "what worked, what did not"',
    args: [{ name: '"<text>"', description: "what you want to tell them; sent with routr's version and your OS", required: true }],
    flags: [],
    reach: "first", exit: "ok", trace: NOT_TRACED, autoUpdate: false, decisionModel: null, advice: false,
    // The text is an argument, never read from stdin: a pipe left open would hang.
    run: async ({ args }: First) => (await import("../observability/telemetry.ts")).sendFeedback(args.join(" ")),
  },
  update: {
    name: "update", refresh: "entry", teamWarning: false,
    description: "replace this routr with the newest release on your update channel now (checksum verified) and refresh skills, hooks and local MCP entries. routr also does this by itself in the background at most once a day; \"auto_update\": false in the config turns that off. A build compiled from a checkout is never replaced. The channel is a setting, stable unless you choose beta: routr setup --channel beta|stable",
    flags: [
      CONFIG,
      { name: "--check", description: "only say whether a newer release exists", required: false },
      { name: "--force", description: "install the channel's newest release even if this one is current or newer (back to stable from a beta)", required: false },
    ],
    reach: "first", exit: "own", trace: NOT_TRACED, autoUpdate: false, decisionModel: null, advice: false,
    run: async ({ args, print }: First) => {
      const u = await import("../setup/update.ts");
      if (args.includes("--background")) { await u.backgroundUpdate(); return 0; } // the daily job routr starts itself
      // By hand under the daily job's lock too (lockedUpdate): never two swaps at once.
      const config = args.indexOf("--config");
      const r = await u.lockedUpdate({ checkOnly: args.includes("--check"), force: args.includes("--force"),
        ...(config >= 0 && { configPath: args[config + 1] ?? "" }) });
      await print(r); return okCode(r);
    },
  },
  team: {
    name: "team", refresh: "none", teamWarning: true,
    description: `list this lead, other project leads and your workers. Each lead has place (pane, terminal or null) and listening when a listener is live. Leads show as stale after 30 minutes away and leave the list after 24 hours. Local MCP tools use the same address without hooks. If Codex hasn't joined this project yet, run this command once in the session's shell. A Codex lead can see a /hooks review reminder in warnings.`,
    contract: { fields: ["participant", "members", "described", "allowed"] },
    args: [{ name: teamUsage, description: "publish one line (200 bytes), pair two worker addresses or serve a harness", required: false }],
    flags: [
      { name: "--allow", description: "allow notes between these workers with peers", required: false },
      { name: "--revoke", description: "stop notes between these workers with peers", required: false },
    ],
    reach: "first", exit: "own", trace: NOT_TRACED, autoUpdate: false, decisionModel: null, advice: false,
    run: async ({ args, print }: First) => {
      if (watcherLine(["team", ...args])) {
        await (await import("../teams/wake.ts")).watchMail(args.slice(1));
        return 0;
      }
      if (!args.length || ["describe", "peers", "--allow", "--revoke"].includes(args[0])) {
        const result = await (await import("../teams/lead-command.ts")).leadCommand("team", args);
        await print(result);
        return okCode(result);
      }
      // An endpoint a harness's own settings name: `<harness>-hook`, one hook event, or `<harness>-mcp`, its tool server.
      const [, harness, endpoint] = endpointLine(["team", ...args]) ? ENDPOINT.exec(args[0]!)! : [];
      // Loaded before standard input is touched.
      const lead = harness ? await loadLead(harness) : undefined;
      if (!lead) {
        if (hookLine(["team", ...args])) return 0;
        console.error("usage: routr team [" + teamUsage + "] (peers requires --allow or --revoke)");
        return 2;
      }
      const { teamHook, teamServer } = await import("../teams/stdio.ts");
      const serve = endpoint === "hook" ? teamHook : teamServer;
      const stop = () => { process.stdin.destroy(); };
      process.stdout.once("error", stop);
      await serve(lead, process.cwd(), process.stdin, (line, signal) => new Promise<void>((resolve, reject) => {
        const close = () => { process.stdout.destroy(); };
        signal?.addEventListener("abort", close, { once: true });
        process.stdout.write(line, error => {
          signal?.removeEventListener("abort", close);
          if (error) reject(error);
          else resolve();
        });
      }));
      return 0;
    },
  },
  statusline: {
    name: "statusline", refresh: "none", teamWarning: false,
    description: "a statusline command for Claude Code, optional: prints model and usage, and saves a usage snapshot routr uses while it is under 5 minutes old (routr reads Claude's own /usage otherwise). Setup no longer sets it",
    flags: [],
    reach: "early", exit: "own", trace: NOT_TRACED, autoUpdate: false, decisionModel: null, advice: false, run: null,
  },
  skill: {
    name: "skill", refresh: "entry", teamWarning: false,
    description: `\`routr skill install\` writes routr's two skills into ~/.agents/skills (read by ${list(labels(having((h) => !h.skills)), "and")}) and links them into the skills folder of each other harness set up here (${OWN_SKILL_FOLDERS}), and of each extra account of one: the routr skill, and routr-orchestrate, which you type to start a session as the orchestrator (\`/routr-orchestrate <plan>\`; \`$routr-orchestrate\` in Codex). It replaces only routr's own copies: a skill or link of the same name that routr did not write is kept, and listed. Also refreshes hooks and the user MCP server for signed-in ${list(labels(leadHarnesses()), "and")}. Check wiring for Codex hook trust and steps only you can take`,
    args: [{ name: "install", description: "refresh skills, hooks and local MCP entries", required: true }],
    flags: [{ name: "--dry-run", description: "show where it would be written", required: false }],
    reach: "first", word: "install", exit: "ok", indent: 1, trace: NOT_TRACED, autoUpdate: false, decisionModel: null, advice: false,
    run: async ({ args, loadConfig }: First) => (await import("../setup/wiring.ts")).wire(loadConfig().config, { args }),
  },
  key: {
    name: "key", refresh: "entry", teamWarning: false,
    description: "`routr key set [typesafe|cloudflare|openai|otel-headers]` stores provider keys or OpenTelemetry headers. Provider keys (TypeSafe: an API key; Cloudflare: an API token with Workers AI Read, and your account ID; OpenAI: an API key) are typed with no echo (the account ID is shown), or piped one per line; saved owner-only beside any other provider's, then tested. With no provider, the first entry that needs a key (a local-only list needs none). A provider outside your decision list is named with a setup command to add it; the list stays as it is. Ollama needs no key. otel-headers takes one hidden or piped OTLP header list and makes no test call (docs/opentelemetry.md)",
    args: [{ name: "set", description: "store it in ~/.config/routr/env", required: true }, { name: "typesafe|cloudflare|openai|otel-headers", description: "the provider (default: the first entry that needs a key), or OTLP authentication headers: comma-separated name=value pairs, percent-decoded once; saved without a test call, never printed", required: false }],
    flags: [
      CONFIG,
      { name: "--no-verify", description: "skip the test call", required: false },
    ],
    reach: "first", word: "set", exit: "ok", trace: NOT_TRACED, autoUpdate: false, decisionModel: "probe", advice: false,
    // `routr key set [typesafe|cloudflare|openai]`: the provider named, or the one the config asks.
    run: async ({ args, loadConfig }: First) => {
      const ci = args.indexOf("--config"), named = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--config" && a !== "set")[0];
      const config = loadConfig(ci >= 0 ? args[ci + 1] : undefined).config;
      return (await import("../setup/key.ts")).setKey({ provider: named, config, verify: !args.includes("--no-verify") });
    },
  },
  setup: {
    name: "setup", refresh: "entry", teamWarning: false,
    description: "do what doctor says is missing: write your settings for the harnesses found, and choose a first decision model and optional backup, and ask for their keys. First and full setup refresh skills, hooks and local MCP entries for supported signed-in harnesses and report Codex hook trust. At a terminal it is a guided screen (run again: a menu to change one thing; nothing is written until you review it); an agent passes --yes. Run it again with a flag to change one setting. Unknown flags are refused before any changes; saving removes obsolete account settings",
    flags: [
      { name: "--yes", description: "ask nothing: take the defaults and the flags given (the way an agent runs it)", required: false },
      { name: "--model", arg: "<subscription>=<model id>", description: `your everyday model on a subscription, from the harness's live list (${having((h) => h.openList).map((n) => `${registry[n].label} also ${registry[n].openList}`).join("; ")}); repeatable. Also changes it on an existing config`, required: false, repeatable: true },
      { name: "--account", arg: "<harness>-<name>=<folder>", description: `another account of a harness, signed in from that folder (claude-work=~/.claude-work): a subscription of its own with its harness's settings, until you give it its own with the flags here (--reserve claude-work=10%, --use claude-work=fallback, --disable claude-work). ${KINDS.filter((k) => registry[k].folder).map((k) => registry[k].label).join(" and ")} only. Refused until that folder is signed in, with the command to run; repeatable`, required: false, repeatable: true },
      { name: "--remove-account", arg: "<harness>-<name>", description: "take an extra account out of routr: its entry goes from your config, and its folder and sign-in stay as they are; repeatable", required: false, repeatable: true },
      { name: "--use", arg: "<subscription>=first|normal|fallback", description: "the order accounts get work in, across harnesses: first, then normal, then fallback, each once no account before it that can do the work has room. Accounts with the same use share the work. Independent of billing; repeatable", required: false, repeatable: true },
      { name: "--share", arg: "<subscription>=<1-99>|off", description: "a metered account's weight in the launches on accounts with the same use, one without a share and each subscription counting as 1 (claude=3 and codex=1, both metered: about three workers on claude for every one on codex); one waits, whatever its share, while a subscription of its own harness with the same use has room; advice, never enforced; off removes it; repeatable", required: false, repeatable: true },
      { name: "--hardest", arg: "<subscription>=basic|standard|strong", description: `${HARDEST.flag}: basic, standard, or strong; repeatable. Also changes it on an existing config`, required: false, repeatable: true },
      { name: "--reserve", arg: "<subscription>=<share>", description: `${RESERVE.flag}; repeatable. Also changes it on an existing config`, required: false, repeatable: true },
      { name: "--effort", arg: "<subscription>=<level>", description: `your everyday effort there, one of the levels the harness takes for that model (${[...having((h) => h.autoEffort).map((n) => `${registry[n].label}: ${registry[n].autoEffort} leaves it to the model`), ...having((h) => h.effort && !h.efforts).map((n) => `${registry[n].label} lists no levels, so its level is saved unchecked`)].join("; ")}). Refused beside a model id that ends in an effort; repeatable`, required: false, repeatable: true },
      ...LEVELS.map((level) => ({ name: `--${level}`, arg: "<subscription>=<model>[=<effort>]|off", description: `your model and optional effort for ${level} work, checked like --model and --effort; off removes the entry; repeatable`, required: false, repeatable: true })),
      { name: "--enable", arg: "<subscription>", description: "let routr hand work to this subscription again (it kept its settings while off); repeatable", required: false, repeatable: true },
      { name: "--disable", arg: "<subscription>", description: "turn a subscription off: routr gives it no work, and it keeps its settings; repeatable", required: false, repeatable: true },
      { name: "--channel", arg: "stable|beta", description: "which releases updates install: stable (the default), or beta for beta and release-candidate builds too (a newer stable release still wins). Read by `routr update` and the daily update; nothing moves you back to an older stable by itself", required: false },
      { name: "--otel-endpoint", arg: "<url>", description: "turn on OpenTelemetry export to your endpoint (https, or http on loopback; no userinfo, query or fragment). Fresh consent every time. Only when the person asks; --yes alone never enables it. Sends traces, logs and a subscription headroom gauge; repository names, relative paths and ids; never briefs, reports or secrets. Schema: https://github.com/sirkirby/routr/blob/main/docs/opentelemetry.md", required: false },
      { name: "--otel-off", description: "turn OpenTelemetry export off; the detached sender removes old batches. Cannot be combined with --otel-endpoint", required: false },
      { name: "--decision", arg: "<provider>[:<model>],...", description: "ordered decision models (for example typesafe,cloudflare:clef-flash); first answer wins. Local Ollama models run after all hosted entries because they may need to load. Hosted attempts have an 8 s cut within one overall deadline (10 s hosted-only, 30 s with local). Choices: typesafe (Jev, the default), cloudflare (Clef on your Cloudflare account; cloudflare:clef-flash is its smaller model), openai (GPT-6 Luna on your OpenAI account), or ollama (Clef Flash on this machine, free). Only models routr has measured (docs/evidence.md); the key is set apart, by the person, with routr key set", required: false },
      { name: "--show", arg: null, description: "print your settings and OpenTelemetry delivery status as routr reads them, and change nothing (asks no harness)", required: false },
      { name: "--no-statusline", ignored: true, description: "does nothing: setup no longer sets Claude's statusline (accepted for older scripts)", required: false },
      { name: "--force", description: "rewrite an existing config (the old one is kept as config.json.bak)", required: false },
      CONFIG,
      { name: "--json", arg: null, description: "output JSON instead of text", required: false, default: false },
    ],
    reach: "first", exit: "own", trace: NOT_TRACED, autoUpdate: false, decisionModel: "probe", advice: false,
    // A person who stops the guided setup (Ctrl+C) has already been told nothing was written; 130 is the usual exit for it.
    // `--show` is JSON whatever else is passed: it is what an agent reads before it changes a setting.
    run: async ({ args, print }: First) => {
      const r: { ok: boolean; cancelled?: boolean; error?: string } | null = await (await import("../setup/setup.ts")).setup(args);
      if (!r) throw new Error("setup returned no result");
      if (args.includes("--json") || args.includes("--show")) await print(r, 1); else if (!r.ok && !r.cancelled) console.error(r.error);
      return r.ok ? 0 : r.cancelled ? 130 : 1;
    },
  },
  uninstall: {
    name: "uninstall", refresh: "entry", teamWarning: false,
    description: "remove routr from this machine: the binary, both skills (routr and routr-orchestrate) and their links, the cache, and a `routr statusline` entry in Claude Code's settings (an older routr's setup set one), and routr's own state including local team messages. Keeps your config, key, and ledger unless you say otherwise. Checks and removes registered hooks and user MCP entries by receipt first, even when signed out. Lists manual steps for missing harness commands. Removes nothing while a worker is still here (finish each with `routr cleanup --worker`), nor with --purge while a worktree a headless launch made is. Shows the plan and asks first",
    flags: [
      { name: "--purge", description: "also remove your config, your decision provider's key, and ledger (everything in ~/.local/share/routr)", required: false },
      { name: "--yes", description: "ask nothing (needed when there is no terminal)", required: false },
      { name: "--dry-run", description: "show what would be removed and kept", required: false },
      { name: "--json", arg: null, description: "output JSON instead of text", required: false, default: false },
    ],
    reach: "first", exit: "own", trace: NOT_TRACED, autoUpdate: false, decisionModel: null, advice: false,
    run: async ({ args, print }: First) => {
      const r: { ok: boolean; error?: string; dry_run?: boolean; note?: string; otel_sender_running?: boolean } = await (await import("../setup/uninstall.ts")).uninstall(args);
      if (args.includes("--json")) await print(r, 1); else if (r.error) console.error(r.error); else if (r.dry_run) await print(r, 1); else if (r.note && !r.otel_sender_running) console.log(r.note);
      return okCode(r);
    },
  },
  doctor: {
    name: "doctor", refresh: "none", teamWarning: false,
    description: "test every decision-list entry in order, showing which answer and each failure; check sign-in, skills, hooks, Codex hook trust, local MCP entries and this Git project’s team store. Prints what is ready, what needs you and the steps to take, without changing settings; --verbose lists every check",
    flags: [
      UNUSED_HEADROOM,
      CONFIG,
      { name: "--json", arg: null, description: "output JSON instead of text", required: false, default: false },
      { name: "--verbose", arg: null, description: "list every check, not only what needs you; with --fix, every line of the repair too", required: false, default: false },
      { name: "--fix", arg: null, description: "repair skills and local team registrations, leaving hook trust to you. Runs `routr setup` without its questions (takes its flags): like it, writes a missing config and adds a signed-in harness your settings do not list, with suggested settings", required: false, default: false },
    ],
    reach: "globals", exit: "zero", trace: NOT_TRACED, autoUpdate: true, decisionModel: "probe", advice: true,
    // It prints its own text. `doctor --fix` is setup (command-line.ts).
    run: async ({ args, configPath, print }: Global) => { await (await import("../setup/doctor.ts")).doctor({ json: args.includes("--json"), verbose: args.includes("--verbose"), configPath }, print); },
  },
  check: {
    refusal: { headline: "no reading", extra: { mode: "check", question_set: CHECK_VERSION } },
    name: "check", refresh: "activity", teamWarning: false,
    contract: { fields: ["mode", "question_set", "provider", "decision_model", "unmeasured", "ms", "claimed", "flags", "unclear", "checks"] },
    description: "a quick first read of a worker's report (writes nothing). Verify flagged points yourself before sending work back or changing the assignment. unavailable names an unreadable brief or report, or the attempted decision model and its failure",
    flags: [
      UNUSED_HEADROOM,
      CONFIG,
      { name: "--brief", arg: "<file>", description: "path to task brief file (UTF-8, or UTF-16LE as PowerShell writes it)", required: true },
      { name: "--report", arg: "<file>", description: "path to worker report file (UTF-8, or UTF-16LE as PowerShell writes it)", required: true },
    ],
    reach: "globals", exit: "zero", trace: { state: false, lead: false, links: false }, autoUpdate: true, decisionModel: "check", advice: true,
    run: async ({ take, loaded, notes, configPath }: Global) => (await commands()).checkCommand({ brief: take("--brief"), report: take("--report") }, { config: loaded().config, warnings: [...loaded().notes, ...notes], otel: { configPath } }),
  },
  record: {
    name: "record", refresh: "entry", teamWarning: false,
    contract: { fields: ["id", "run_id", "ledger", "unjudged", "fixes"] },
    description: "record your judgement of a worker's run. A launch already in the ledger needs only --launch, --verdict and --check; otherwise give advice and the worker choice. Next includes a revision template and says when to integrate or send work back",
    flags: [
      UNUSED_HEADROOM,
      CONFIG,
      { name: "--task-file", arg: "<path>", description: "compare this worker’s task with the advice before appending; omit only for inline tasks, or revisions when the original file is gone (say so in --note)", required: false },
      { name: "--subscription", arg: "<name>", description: `subscription used (${KINDS.join(", ")}, or an extra account's name, <harness>-<name>). Required without an existing launch row`, required: false },
      { name: "--model", arg: "<name>", description: "model chosen. Required without an existing launch row", required: false },
      { name: "--effort", arg: "<level>", description: `reasoning effort chosen. Required without an existing launch row. On ${list(labels(TAKES_EFFORT, "shortLabel"), "and")}, "default" uses configured default_effort; on ${list(labels(having((h) => !h.effort || h.effortInId), "shortLabel"), "and")}, an effort the model id ends in comes first. chose.effort_from records the source`, required: false },
      { name: "--verdict", arg: "<done|partial|blocked>", description: "worker outcome verdict", required: true },
      { name: "--check", arg: "<pass|fail|none>", description: "verification outcome", required: true },
      { name: "--advice", arg: "<file>", description: "path to advice JSON file (or pipe on stdin). For an existing launch row, any advice supplied must match the row", required: false, default: "stdin without an existing launch row" },
      { name: "--report", arg: "<file>", description: "path to worker report file (UTF-8, or UTF-16LE as PowerShell writes it)", required: false },
      { name: "--subagent", arg: '"<subtask> → <level advised> → <model chosen> → <effort chosen>"', description: "subagent sizing decision", required: false, repeatable: true },
      { name: "--level", arg: "<level>", description: "override the work level (basic, standard, strong). A larger model alone does not change the work level", required: false, default: "last recorded level, then the launch choice, then the advised level" },
      { name: "--seconds", arg: "<n>", description: "elapsed seconds from handoff through verification (or stopping); omit when unknown", required: false },
      { name: "--attempts", arg: "<n>", description: "positive count of worker attempts; activity, not a quality score. Omit when unknown", required: false },
      { name: "--cause", arg: "<execution|brief|scope|review|launch|unknown|none>", description: "why extra work occurred, including lead corrections; repeatable, local only. none means no extra work and must be used alone. review means a review found it: give the cause it found beside it", required: false, repeatable: true },
      { name: "--cause-detail", arg: "<tag>", description: "what kind of extra work it was (copied-existing-code, unchecked-claim). Use up to 40 characters of lowercase letters or digits, with single hyphens between words. Needs a --cause other than none; repeatable, local only, never sent. assess counts tags by project, and record's next points out a tag seen again in the same project within cause_repeat_days (7)", required: false, repeatable: true },
      { name: "--run-id", arg: "<run_id>", description: "revise an existing run using the run_id field from record's earlier output, not id (the advice id); the row's run_id is also in the ledger. Use next's revision template with the original advice and updated outcome. Omitted note and subagent data are preserved. Otherwise records a new worker run. Local only", required: false },
      { name: "--launch", arg: "<launch_id>", description: "use launch_id from launch's answer to judge its run or revise it. Use the same ledger as launch. Any --run-id supplied must match the run. Without a launch row, give the usual advice and choices. Local only", required: false, guard: true },
      { name: "--project", arg: "<name>", description: "label for a new row (defaults to the repository's folder name). An existing launch row keeps its project. Local only", required: false },
      { name: "--note", arg: "<text>", description: "note explaining choice or outcome", required: false },
      { name: "--ledger", arg: "<path>", description: "path to ledger file", required: false, default: "~/.local/share/routr/ledger.jsonl", guard: true },
    ],
    refusal: { headline: "nothing recorded", tail: "nothing was recorded" },
    reach: "globals", exit: "zero", trace: { state: true, lead: false, links: false }, autoUpdate: true, decisionModel: null, advice: false,
    // usage: routr dispatch "<brief>" > advice.json ... then: routr record --advice advice.json --subscription codex --model <m> --effort low [--level basic] --verdict done --check pass [--seconds 24] [--note "..."]
    // `--launch` first, before any other flag can take it as its value (`--note --launch <id>`): with no value, or twice,
    // record refuses it, never reads it as absent (its guard covers a global flag that took it).
    run: async ({ args, take, takeAll, loaded, notes, configPath }: Global) => {
      const launchFlags = args.filter((w) => w === "--launch").length, launch = launchFlags ? take("--launch") ?? "" : undefined;
      const repeated = launchFlags > 0 && ["--ledger", "--run-id", "--advice", "--task-file", "--subscription", "--model", "--effort", "--project", "--level", "--verdict", "--check", "--note", "--report", "--seconds", "--attempts"]
        .find((flag) => args.indexOf(flag) !== args.lastIndexOf(flag));
      // A value flag as the last word has no value: refused, never read as "left out" (`--subagent` would clear the list).
      // Read in order, each value flag taking the word after it, so a value that looks like a flag (`--note '--subagent'`)
      // is a value.
      const dangling = danglingFlag(args, ["--advice", "--task-file", "--subscription", "--model", "--effort", "--level", "--verdict", "--check", "--seconds", "--attempts", "--cause", "--cause-detail",
        "--run-id", "--launch", "--project", "--note", "--ledger", "--report", "--subagent"]);
      const supplied = new Set(args), revising = supplied.has("--run-id"), comparing = supplied.has("--task-file");
      const taskFile = take("--task-file");
      const o: import("./commands.ts").RecordFlags = Object.fromEntries(["advice", "subscription", "model", "effort", "level", "verdict", "check", "seconds", "attempts", "note", "ledger", "report", "project"].map((f) => [f, take(`--${f}`)]));
      if (launchFlags) for (const f of ["advice", "subscription", "model", "effort", "ledger", "project", "level", "seconds", "attempts", "report"] as const) if (supplied.has(`--${f}`) && o[f] == null) o[f] = "";
      o.task_file = taskFile ?? (comparing ? "" : undefined);
      o.run_id = take("--run-id") ?? (revising ? "" : undefined); o.causes = takeAll("--cause"); o.cause_details = takeAll("--cause-detail");
      o.launch = launch; o.launch_repeated = launchFlags > 1; o.repeated_flag = repeated || undefined; o.dangling_flag = dangling;
      // Never blocks the agent; the config resolves a "default" effort.
      return (await commands()).recordCommand(o, takeAll("--subagent"), loaded().config, { warnings: [...loaded().notes, ...notes], otel: { configPath } });
    },
  },
  board: {
    name: "board", refresh: "entry", teamWarning: false,
    contract: { fields: ["project", "level", "subscriptions", "decisions", "outcomes"] },
    description: "what only routr knows, for a folder's project: each account's room as usage ranks it (from routr's kept readings: no harness is called, and a detached usage read is started for those that are due: over 10 minutes old, 4 hours for Kiro), launch decisions and judgements from the ledger, and the last 7 days' counts. Never the ledger's notes; changes nothing of yours. `routr top` draws it for a person",
    flags: [
      JSON_COMPAT,
      UNUSED_HEADROOM,
      { name: "--cwd", arg: "<folder>", description: "the project to show, by the git repository that folder is in (a worktree counts as its repository); omitted, every project on this machine", required: false, guard: true },
      CONFIG,
    ],
    refusal: { headline: "no board", indent: 1 },
    reach: "globals", exit: "zero", indent: 1, trace: NOT_TRACED, autoUpdate: false, decisionModel: null, advice: false,
    // Kept readings only, no harness called: `routr top` asks it every few seconds. Given --headroom is not used, and said.
    run: async ({ args, loaded, warnings, configPath }: Global) => (await import("../views/board.ts")).boardCommand(args, loaded().config, { configPath, warnings: [...loaded().notes, ...warnings("board ranks routr's kept readings")] }),
  },
  top: {
    name: "top", refresh: "entry", teamWarning: false,
    contract: { text: true },
    description: "a person's view of routr board, kept current in a terminal (a pane or split beside the lead): each account's room, each launch's decision and outcome, and the last 7 days' counts, every 5 seconds. Keys: up/down pick a decision, Enter its detail, a this project or all, u read usage now (runs the harnesses' usage commands), q quit. Shows only what board does; changes nothing of yours. Piped: one plain snapshot; ACCESSIBLE=1: a plain snapshot per Enter",
    flags: [
      UNUSED_HEADROOM,
      { name: "--cwd", arg: "<folder>", description: "the project to show, by the git repository that folder is in (a worktree counts as its repository), else by the folder's own name; at a filesystem root, every project", required: false, default: "the current folder", guard: true },
      CONFIG,
    ],
    refusal: "screen",
    reach: "globals", exit: "own", trace: NOT_TRACED, autoUpdate: false, decisionModel: null, advice: false,
    // A person's screen, not an answer for an agent: text, kept current until they quit. Board's folder rule.
    run: async ({ args, warnings, configPath }: Global) => (await import("../views/top.ts")).topCommand(args, { configPath, warnings: warnings("top draws routr's kept readings") }),
  },
  dash: {
    name: "dash", refresh: "entry", teamWarning: false,
    contract: { fields: ["file", "opened", "runs", "unjudged", "project"] },
    description: "one page of this machine's ledger: what you asked routr, what you chose, and how it turned out, written to an HTML file and opened in your browser. It counts; it does not judge. No harness is called. Piped, or with --no-open, it only writes the file and prints its path",
    flags: [
      UNUSED_HEADROOM,
      { ...CONFIG, description: "accepted as a global flag and ignored", ignored: true },
      { name: "--cwd", arg: "<folder>", description: "the project to preselect, by the git repository that folder is in (a worktree counts as its repository), else by the folder's own name; at a filesystem root, every project", required: false, default: "the current folder", guard: true },
      { name: "--out", arg: "<file>", description: "where to write the page", required: false, default: "dash.html in routr's cache folder", guard: true },
      { name: "--no-open", description: "write the file and do not open it", required: false, guard: true },
    ],
    refusal: { headline: "no dash", indent: 1 },
    reach: "globals", exit: "zero", indent: 1, trace: NOT_TRACED, autoUpdate: false, decisionModel: null, advice: false,
    // The ledger only: no config, no harness, no network.
    run: async ({ args, warnings }: Global) => (await import("../views/dash.ts")).dashCommand(args, { warnings: warnings("dash reads this machine's ledger only") }),
  },
  assess: {
    name: "assess", refresh: "activity", teamWarning: false,
    description: "verified outcomes, correction causes, and capacity observations from judged runs in your ledger. Counts each run once and shows how many are awaiting judgement",
    flags: [
      UNUSED_HEADROOM,
      CONFIG,
      { name: "--ledger", arg: "<path>", description: "path to ledger file", required: false, default: "~/.local/share/routr/ledger.jsonl" },
    ],
    reach: "globals", exit: "zero", trace: NOT_TRACED, autoUpdate: true, decisionModel: null, advice: true,
    run: async ({ take, loaded }: Global) => { console.log((await commands()).assessCommand({ ledger: take("--ledger") }, loaded().config)); },
  },
} as const;
