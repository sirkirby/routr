import { setTimeout as delay } from "node:timers/promises";
import { fields } from "../platform/fields.ts";
import type { Config } from "../setup/config.ts";
import type { LaunchResult, Outcome } from "./launch-answer.ts";
import { adviceForLaunch, commandTrace, completeLaunch, openLaunchId } from "../observability/traces.ts";
import { takeLeadSession } from "../observability/trace-context.ts";
import { milliseconds } from "../cli/command-line.ts";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ACCOUNT_USE, configOf, loadConfig, oneReading } from "../setup/config.ts";
import { plan, MODEL_REQUIRED } from "../harnesses/start-plan.ts";
import { accountName, accountsPrint, effortInModel, HARNESSES, launchAccount, KINDS, kindError, notReady, sameLogin } from "../harnesses/harnesses.ts";
import { dispatchAdvice, matchAccount, matchAdvice, readAdvice, readTask, savedDecisionFailures } from "../advice/advice-file.ts";
import { doNext, launchNext, optionSaid, runNext, templateCommand } from "../cli/next.ts";
import { CLOSING } from "../cli/wording.ts";
import { BRANCH, runHerdr } from "../platform/herdr.ts";
import { answer } from "../cli/output.ts";
import { openRun, takenOver } from "../ledger/observed.ts";
import { countsTowardShare, newLaunchId } from "./launch-identity.ts";
import { LEVELS } from "../advice/questions.ts";
import { launchLevel, projectName, WHY_MAX, whyOf } from "../ledger/ledger.ts";
import { accountFor, rankSubscriptions } from "../advice/pick.ts";
import { executionFor, whereOf } from "./backends.ts";
import { launchFailed, levelClause } from "./launch-answer.ts";
import { paneDryRunPlan } from "../workers/backends/backend-pane.ts";
import { client } from "../platform/hc.ts";
import { home } from "../platform/state-files.ts";
import { NAME_RULE, WORKER_NAME } from "../workers/worker-record.ts";
import { selfCommand, spawnSelf } from "../platform/processes.ts";
import { accountShownEnv } from "../platform/worker-env.ts";
import { warning } from "../cli/warnings.ts";

// The worker guide a launch prompt points at. From source it sits beside this file; a compiled binary has no files
// around it, so it points at the installed skill (written by the installer or `routr skill install`).
const besideSource = fileURLToPath(new URL("../../skills/routr/references/worker.md", import.meta.url));
export const WORKER_GUIDE = () => existsSync(besideSource) ? besideSource : join(home(), ".agents/skills/routr/references/worker.md");
// The first words of every launch prompt.
export const PROMPT_OPENING = "You are a routr worker.";
// `rules` is the lead's process text (what the worker may and may not do, how to report, git steps): the worker reads it
// after the task, and routr never does. Only the task is the work that `dispatch` and `--advice` judge. (Measured
// 2026-09-26: 18 of 36 real tasks carried such text, 5 to 38% of each, and it moved Jev's readings.)
export function composePrompt(task: string, guide = WORKER_GUIDE(), rules: string | null = null) {
  return `${PROMPT_OPENING} Your first action, before any other tool call, is to read the routr worker guide at ${guide}. It is mandatory for this task: it says how to size each subagent before you spawn it and the exact report format the orchestrator parses.\n\n${task}${rules ? `\n\n${rules.trim()}` : ""}\n\n${CLOSING}`;
}

// `--subscription` names where the work goes, as dispatch ranks it and record takes it: a harness, or an extra account
// of one. `account(name)`: the extra account it names, when it names one (harnesses' accountOf). `o.kind` is the
// harness it runs on, and `o.account` what an extra account's processes carry. `--harness` names the harness alone, and
// `pick(o)` answers the account: the one the task's advice gives for it.
const values = ["subscription", "harness", "account-why", "level", "why", "name", "cwd", "model", "effort", "subagent-model", "subagent-effort", "pane", "worktree", "base", "direction", "task", "task-file", "rules-file", "timeout", "advice", "ledger", "takes-over"] as const;
type Account = NonNullable<ReturnType<typeof launchAccount>> & { own?: boolean; named?: boolean };
type Flags = Partial<Record<typeof values[number], string>> & { timeout: string; dryRun: boolean; isolated?: boolean; copy?: string[]; continue?: boolean;
  "lead-session"?: string; leadWarnings?: string[] };
export type LaunchArgs = Omit<Flags, "timeout"> & { timeout: number; subscription: string; kind: string; name: string; account?: Account; teamProject?: string; owner?: string | null };
export function parseLaunchArgs(args: string[], account: (name: string) => Account | null = () => null,
  pick: (flags: Flags & { harness: string }) => string | null = () => null): LaunchArgs {
  const lead = takeLeadSession(args); args = lead.args;
  const o: Flags = { timeout: "120s", dryRun: false, ...(lead.lead ? { "lead-session": lead.lead } : {}), ...(lead.warnings.length ? { leadWarnings: lead.warnings } : {}) };

  // PowerShell's IsSingleQuote/IsDoubleQuote (CharTraits.cs): ASCII quotes and U+2018–U+201E, but not U+201F.
  // Herdr encodes the command for the pane's shell; refuse these on all paths so the same launch stays portable.
  const choices = ["model", "effort", "subagent-model", "subagent-effort"];
  // A harness's own name too, whatever the settings list by now: the last extra account may have gone since launch gave the rerun.
  const continues = (name: string) => account(name) || Object.hasOwn(HARNESSES, name ?? "");
  const seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const key = args[i].replace(/^--/, "");
    if (args[i] === "--continue" && args.includes("--pane") && continues(args[args.indexOf("--subscription") + 1])) { o.continue = true; continue; } // routr's own, on the --pane rerun of an account held to its folder
    if (!args[i].startsWith("--") || (!values.some((v) => v === key) && key !== "dry-run" && key !== "isolated" && key !== "copy")) throw new Error(`Unknown launch option: ${optionSaid(args[i])}`);
    if (key === "copy") {
      if (!args[i + 1]?.trim() || /^-\S/.test(args[i + 1])) throw new Error("--copy requires a path");
      (o.copy ??= []).push(args[++i]); continue;
    }
    if (seen.has(key)) throw new Error(`Repeated launch option: --${key}`);
    seen.add(key);
    if (key === "dry-run") { o.dryRun = true; continue; }
    if (key === "isolated") { o.isolated = true; continue; }
    if (!args[i + 1]?.trim() || /^-\S/.test(args[i + 1])) throw new Error(`--${key} requires a value`);
    if (args[i + 1].includes("\0")) throw new Error(`--${key} must not contain NUL`);
    if (choices.includes(key) && /['"\u2018-\u201e]/.test(args[i + 1])) throw new Error(`--${key} must not contain quote characters recognized by PowerShell (ASCII quotes or U+2018–U+201E)`);
    o[key as typeof values[number]] = args[++i];
  }
  const hasTask = o.task != null || o["task-file"] != null;
  if (o.harness != null) {
    if (o.subscription != null) throw new Error("Use only one of --harness (the advice gives its account) and --subscription (you name the account)");
    if (!Object.hasOwn(HARNESSES, o.harness)) throw new Error(`--harness must be one of ${KINDS.join(", ")}; an extra account goes in --subscription`);
    if (!hasTask) throw new Error("--harness takes its account from the task's advice: pass --task-file (or --task) and --advice too, or name the account with --subscription");
  }
  if (o.level != null) {
    if (!hasTask) throw new Error("--level goes with a task and its advice");
    if (!LEVELS.includes(o.level)) throw new Error(`--level takes ${LEVELS.join("|")}`);
  }
  if (o.why != null) {
    if (!hasTask) throw new Error("--why goes with a task and its advice");
    if (!whyOf(o.why)) throw new Error(`--why takes a short reason, at most ${WHY_MAX} characters`);
  }
  if (o["account-why"] != null) {
    if (!hasTask) throw new Error("--account-why goes with a task and its advice: it says why the work goes to another account than the advised one");
    if (!whyOf(o["account-why"])) throw new Error(`--account-why takes a short reason, at most ${WHY_MAX} characters`);
  }
  if (o.task != null && o["task-file"] != null) throw new Error("Use only one of --task and --task-file");
  if (o.harness != null) o.subscription = pick({ ...o, harness: o.harness }) ?? undefined;
  if (o.subscription == null) throw new Error("Give --harness <name>, and launch takes the account the advice gives, or --subscription <name> to name the account yourself");
  // A pane the lead named keeps its own shell's environment: a harness's own entry goes there as it always did.
  const named = account(o.subscription), a = named?.own && o.pane && !o.continue ? null : named;
  const kind = a ? a.kind : o.subscription;
  if (!Object.hasOwn(HARNESSES, kind)) throw kindError();
  if (o.worktree && o.pane) throw new Error("--worktree creates its own pane; do not pass --pane with it");
  // A worker in an existing pane would run on another account than the one checked, read and recorded: refused.
  if (o.pane && a && !o.continue) throw new Error(`--pane cannot be used with ${o.subscription}: an existing pane keeps its own shell's environment. Leave --pane off, and routr splits a pane with it`);
  if (o.copy && !o.worktree) throw new Error("--copy only makes sense with --worktree");
  if (o.base && !o.worktree) throw new Error("--base goes with --worktree: it is the commit the worktree's branch starts from");
  for (const c of o.copy ?? []) if (isAbsolute(c) || c.split(/[\\/]/).includes("..")) throw new Error("--copy takes paths inside the repository, relative to --cwd");
  if (o.worktree && !BRANCH.test(o.worktree)) throw new Error("--worktree must be a plain branch name");
  // A branch, tag, commit, or one relative to them (main~2, HEAD^): never an option or a range (a..b, HEAD^@, HEAD^-1).
  if (o.base && (!/^[A-Za-z0-9][A-Za-z0-9._\/@^~-]{0,200}$/.test(o.base) || o.base.includes("..") || /\^[-@!]/.test(o.base))) throw new Error("--base must name one commit: a branch, tag, or commit id");
  if (!WORKER_NAME.test(o.name ?? "")) throw new Error(`--name must match ${NAME_RULE}`);
  if (o.direction && !["right", "down"].includes(o.direction)) throw new Error("--direction must be right or down");
  if (o["rules-file"] != null && o.task == null && o["task-file"] == null) throw new Error("--rules-file goes with a task: pass --task-file (or --task) too");
  return { ...o, kind, name: o.name!, subscription: o.subscription, ...(a ? { account: a } : {}), timeout: milliseconds(o.timeout) };
}

// Whether the work goes where the user's settings send it. Which harness and model suit the work is the lead's call;
// which of that harness's accounts pays for it is the user's, made with `use` and `reserve`. So a fallback account is
// taken over another of its harness with room only with the lead's reason. Answers why the launch is refused, or null.
// Fit does not come into it there: one harness's accounts run the same models, and an account the user keeps from work
// this hard is not in `rows`. Between harnesses fit does, so nothing is refused: `named`, the account the advice puts
// first of all, is shown beside the one chosen, with the lead's reason when it gave one. A harness's own name can be the login of an extra account here
// (its environment names that folder): it is judged as that account, as dispatch ranks it.
type Advice = ReturnType<typeof readAdvice>;
type Given = { task?: string; advice: Advice | null; problem: string | null };
type Ranked = { subscription: string; usable: number | null; use: string; metered?: boolean; room_at?: string; due?: boolean; invalid?: boolean };
// `team`: joins the worker a launch left a record of to the team of the lead that ran it (teams' shell entry), or
// answers nothing where no team lead did. A test passes its own.
type Team = ReturnType<typeof import("../teams/shell.ts").launchTeam>;
export type Options = { team?: Team; run?: typeof runHerdr; sleep?: (ms: number) => Promise<void>; now?: () => number; env?: NodeJS.ProcessEnv;
  ready?: typeof notReady; settings?: () => Config | ReturnType<typeof loadConfig>; models?(kind: string): Promise<string[] | null>;
  spawn?: typeof spawnSelf; hc?: typeof client; self?: typeof selfCommand };
function checkAccount(o: LaunchArgs, rows: Ranked[], { named, config, env, out, stale, again }:
  { named: Ranked | null; config: Config; env: NodeJS.ProcessEnv; out: LaunchResult; stale: string | null; again(): void }) {
  const why = whyOf(o["account-why"]), as = sameLogin(o.subscription, config, env) ?? o.subscription;
  const now = config?.subscriptions?.[as], fallback = (now ? now.use : rows.find((r) => r.subscription === as)?.use) === "fallback";
  // A normal account named by hand needs no comparison to be allowed; a fallback one does, with advice that still holds:
  // no reason stands in for a dispatch.
  if (stale && fallback) { again(); return stale; }
  if (rows.some((r) => r.invalid)) return null;
  const other = (r: Ranked | null) => (r && ![as, o.subscription].includes(r.subscription) ? r : null);
  const first = other(accountFor(rows)), advised = other(named) ?? first;
  if (!advised) {
    if (why) out.warnings.push(warning("account_why_unused", `--account-why was not used: the advice puts no other account before ${o.subscription}`));
    return null;
  }
  out.account = { advised: advised.subscription, chosen: o.subscription, why };
  if (!first || !fallback || first.use === "fallback" || why) {
    // A reason answers the warning: the lead saw the order and says why, for one that it raised the work to a level the
    // advised account does not take, which launch cannot see.
    if (fallback && advised.use !== "fallback" && !why) out.warnings.push(warning("fallback_early", `${o.subscription} is a fallback account in the user's settings, to be used only when no other account has room, and the advice offers ${advised.subscription} at the level it read`));
    out.next.push(doNext(`Tell the user that this work goes to ${o.subscription} and not ${advised.subscription}, and why${why ? "" : ". --account-why \"<reason>\" on a launch keeps the reason with its run; for this one, say it in the record's --note"}`));
    return null;
  }
  out.next.push(doNext(`Launch it on ${first.subscription}: give \`--harness ${o.kind}\` in place of --subscription, and the advice's account is taken${o.pane && config?.subscriptions?.[first.subscription]?.harness ? " (leave --pane off: an extra account starts in a pane of its own)" : ""}. Only when something the advice cannot know rules that account out, keep --subscription and say what.`,
    templateCommand(["routr", "launch", "<its flags>", "--harness", o.kind])));
  return `${as === o.subscription ? as : `${o.subscription} is the same login as ${as} here, which`} is a fallback account, and ${first.subscription} comes first: it ${Number.isFinite(first.usable) ? `has ${Math.round(first.usable! * 100)}% to use` : "is offered, its room unknown"}. How far an account runs down is the user's reserve to say, so little room left is no reason to skip it. Nothing was started; --account-why "<reason>" launches on ${o.subscription} all the same`;
}

// Inject transport and time for tests; no test needs a live pane.
// `ready(kind)`: null when the harness is signed in, or why not (harnesses.ts). `settings()`: the user's config.
async function launchBody(args: string[], { team, run = runHerdr, sleep = delay, now = () => performance.now(), env = process.env, ready = notReady, settings = () => loadConfig(),
  models = (kind) => HARNESSES[kind].models?.(), spawn = spawnSelf, hc = client, self = selfCommand }: Options = {}) {
  const out: LaunchResult = { ok: false, state: "failed", kind: null, subscription: null, name: null, pane: null, cwd: resolve("."), model: null, effort: null,
    ran: [], next: [], start: { executable: null, argv: [], env: {} }, steps: [], warnings: [], prompt_chars: null, unavailable: [], team: null };
  const step = (step: string, ok: boolean, detail: string) => out.steps.push({ step, ok, detail });
  // Where this launch runs (backends.ts): what the trace says, whatever becomes of the launch, a refusal of its arguments too.
  const backend = executionFor(env);
  let outcome: Outcome = { attempted: false, submitted: false, adopted: false, cleanup: null }, recordOptions: Parameters<typeof launchNext>[1]["record"] = null, planned = false, advised: Advice | null = null, subscription: string | null = null;
  // `next` is built once the launch has its identity (launch, below): its record template carries it.
  // `row`: whether the launch's ledger row was written. Without one, record needs the full form (next.ts).
  const finish = (launchId: string | null, row = false) => {
    out.next = launchNext(out.next, { record: recordOptions, cleanup: outcome.cleanup, adopted: outcome.adopted, launchId, row,
      attempted: outcome.attempted, planned, submitted: outcome.submitted, failed: out.state === "failed" });
  };
  let assigned: string | null = null, ledger: string | null = null;
  let choice: Pick<LaunchArgs, "level" | "why"> = {};
  const done = () => ({ out, backend, finish, adopted: outcome.adopted, advised, subscription, assigned, ledger, choice });
  try {
    // The task and the advice on it, read once. `problem`: why the advice is not one this launch can act on.
    let given: Given | null = null;
    const givenOf = (o: Pick<Flags, "task" | "task-file" | "advice">): Given => {
      if (given) return given;
      const task = o["task-file"] != null ? readTask(resolve(o["task-file"])) : o.task;
      if (task != null && !task.trim()) throw new Error("The task must not be empty");
      given = { task, advice: null, problem: null };
      if (task != null) try {
        if (!o.advice) throw new Error("No advice file was supplied for this task. Run routr dispatch on the exact task and save what it prints, then launch with --advice <advice file>. Dispatch answers even when its decision model is unavailable.");
        const advice = dispatchAdvice(readAdvice(resolve(o.advice)));
        out.advice = { file: o.advice, matches: false };
        matchAdvice(advice, task);
        given.advice = advice;
      } catch (e) { given.problem = e instanceof Error ? e.message : String(e); }
      return given;
    };
    const dispatchAgain = (o: Pick<Flags, "task-file">) => out.next.push(o["task-file"]
      ? runNext("Dispatch the exact task and save stdout as the advice file.", ["routr", "dispatch", "--task-file", resolve(o["task-file"])], resolve(`${o["task-file"]}.advice.json`))
      : doNext("Save your exact inline task to a file, fill this dispatch template and save its stdout as advice, then launch with --advice; never borrow another worker's advice.", "routr dispatch --task-file <task-file>"));
    const config = () => configOf(settings());
    // The advice's rows for one harness's accounts, best first.
    // Advice that ranked none and left none out (its ranking failed) says nothing about room: then they are the settings'
    // accounts, each with its room unknown, so a fallback one is still not taken over a normal one unseen.
    const rankedIn = (advice: Advice): Ranked[] => {
      const ranked = fields(advice.subscriptions).ranked;
      const rows = Array.isArray(ranked) ? ranked.map(fields).flatMap((r): Ranked[] => typeof r.subscription === "string" ? [{
        subscription: r.subscription, invalid: r.usable != null &&
          (typeof r.usable !== "number" || !Number.isFinite(r.usable) || r.usable < 0 || r.usable > 1),
        usable: typeof r.usable === "number" ? r.usable : null, use: ACCOUNT_USE.find((use) => use === r.use) ?? "normal", metered: r.class === "metered",
        room_at: typeof r.room_at === "string" ? r.room_at : undefined }] : []) : [];
      // Without a saved level no account was excluded by level. Today's fallback says nothing about that task.
      return rows.length || fields(fields(advice.subscriptions).excluded).length ? rows
        : rankSubscriptions(typeof advice.level === "string" ? advice.level : "", [], config()).ranked.filter((r) => !sameLogin(r.subscription, config(), env));
    };
    const kindOf = (r: Ranked) => config()?.subscriptions?.[r.subscription]?.harness ?? accountName(r.subscription)?.harness ?? r.subscription;
    const accountsOf = (kind: string, advice: Advice) => rankedIn(advice).filter((r) => kindOf(r) === kind);
    // The account the advice names first of all, when its name is one: a saved file's own text is never repeated.
    const namedIn = (advice: Advice) => rankedIn(advice).find((r) => r.subscription === fields(advice.subscriptions).advised && Object.hasOwn(HARNESSES, kindOf(r))) ?? null;
    // Why the advice no longer says which account comes first, or null: the accounts themselves changed, or the one that
    // would come first had no room then and is due to have it by now (`room_at`).
    const staleFor = (kind: string, advice: Advice) => {
      if ((fields(advice.account_prints)[kind] ?? null) !== accountsPrint(kind, config(), env)) return `the ${HARNESSES[kind].label} accounts in your settings, or the account its name stands for here, changed after this advice was given, so which comes first now is not known. Dispatch the exact task again; nothing was started`;
      if (accountsOf(kind, advice).some((r) => r.invalid)) return "The advice has an invalid account reading. Dispatch the exact task again; nothing was started";
      const due = (r: Ranked) => r.usable === 0 && typeof r.room_at === "string" && Date.now() >= Date.parse(r.room_at);
      // The saved order has an account without room last. With room again, a subscription goes before a metered account of
      // its harness with the same use (shares.ts), so it is looked at first here.
      const first = accountFor(accountsOf(kind, advice).map((r) => (due(r) ? { ...r, usable: null, due: true } : r)).sort((a, b) => Number(!!a.metered) - Number(!!b.metered)));
      return first?.due ? `${first.subscription} had no room when the advice was given, and was due to have some again before now. Dispatch the exact task again; nothing was started` : null;
    };
    const o = parseLaunchArgs(args, (name) => launchAccount(name, config(), env), (o) => {
      const { advice, problem } = givenOf(o);
      if (problem || !advice) { dispatchAgain(o); throw new Error(problem ?? "No advice was supplied"); }
      const row = accountFor(accountsOf(o.harness, advice)), stale = staleFor(o.harness, advice);
      if (stale) { dispatchAgain(o); throw new Error(stale); }
      if (!rankedIn(advice).length && !fields(fields(advice.subscriptions).excluded).length) {
        out.next.push(doNext("Name the account with --subscription; `routr setup` lists the user's accounts in their settings, and the next dispatch ranks them."));
        throw new Error("the advice lists no accounts, so launch cannot tell which one comes first; nothing was started");
      }
      if (!row) {
        out.next.push(doNext("Read the advice's `subscriptions`: `excluded` and each row's `usable` say why. Choose a model of another harness, hold the work, or ask the user."));
        throw new Error(`the advice offers no ${o.harness} account for this work, so nothing was started`);
      }
      return row.subscription;
    });
    // Every command made from these arguments (a pane's rerun) names the account that was chosen.
    if (o.harness != null) args = args.map((arg, i) => (arg === "--harness" ? "--subscription" : args[i - 1] === "--harness" ? o.subscription : arg));
    // An effort that repeats the one the model id ends in says nothing new: launch goes on as if it were left off, in
    // its answer, the start, the worker's record, a pane's rerun and the run's row (leads passed it from habit and had
    // to launch again). One that differs is still refused where the start is planned.
    if (o.effort != null && o.effort === effortInModel(o.kind ?? null, o.model)) {
      o.effort = undefined;
      args = args.filter((arg, i) => arg !== "--effort" && args[i - 1] !== "--effort");
    }
    ledger = o.ledger ? resolve(o.ledger) : null;
    out.warnings.push(...(o.leadWarnings ?? []));
    subscription = o.subscription;
    Object.assign(out, { kind: o.kind ?? null, subscription: o.subscription, name: o.name, pane: o.pane ?? null, cwd: resolve(o.cwd ?? "."), model: o.model ?? null, effort: o.effort ?? null });
    if (o["takes-over"] != null) {
      out.takes_over = takenOver(o["takes-over"], { ledger });
      if (!out.takes_over.fixes.all) out.warnings.push(warning("fixes_unknown", `routr could not count every fix sent to the work this worker takes over: there may be more than ${out.takes_over.fixes.count}`));
    }
    if (!statSync(out.cwd).isDirectory()) throw new Error("--cwd must be a directory");
    // A harness that names its folder in its command (Antigravity's --add-dir) is planned for the worktree: a
    // placeholder until herdr has made it, then planned again for its path (issue #22: it was given the main checkout,
    // where a worker launched into its own worktree would have written).
    // A pane harness that takes its session id from routr (Claude Code's --session-id) starts under a fresh one, which its
    // `invoke_agent` span names (worker-session.ts). A terminal worker's runner gives it its own, as it starts.
    // A dry run shows where it goes.
    if (backend === "pane" && HARNESSES[o.kind]?.session?.assign === "uuid" && !o.dryRun) assigned = randomUUID();
    const shownSession = assigned ?? (backend === "pane" && HARNESSES[o.kind]?.session?.assign === "uuid" ? "<session id>" : undefined);
    const planFor = (cwd: string) => plan({ ...o, cwd, subagentModel: o["subagent-model"], subagentEffort: o["subagent-effort"], session: shownSession });
    let p = planFor(o.worktree ? "<worktree-path>" : out.cwd);
    // A harness that takes its effort from its environment (Grok Build) cannot be given one in a pane that already
    // exists: that pane keeps the environment it started with. The effort is checked as given (the plan above), then
    // dropped: the plan, the worker's record, the row and the answer hold none, and a warning says why.
    if (o.pane && Object.keys(p.env).some((k) => Object.hasOwn(HARNESSES[o.kind].effortEnv?.(o.effort ?? "") ?? {}, k))) {
      out.warnings.push(warning("effort_not_passed", `This launch passed no effort to the existing pane: ${HARNESSES[o.kind].label} takes its effort from its environment, and an existing pane keeps the one its shell, or the agent already running there, started with (a pane routr split keeps what that split gave it). This launch records no effort.`));
      o.effort = undefined; out.effort = null; p = planFor(out.cwd);
    }
    Object.assign(out, { start: { executable: p.executable, argv: p.argv, env: { ...p.env, ...accountShownEnv(o.account?.env) } }, warnings: [...out.warnings, ...p.warnings.filter((w) => !w.startsWith("Plan only:"))] });
    if (!o.model) out.next.push(doNext("Choose --model before launching"));
    // A harness that keeps an explicit effort as the user's default (Kiro): the lead checks the effort in force.
    const h = HARNESSES[o.kind];
    if (h.remembersEffort && o.effort && o.effort !== h.autoEffort) out.next.push(doNext(`Check the model’s ${h.remembersEffort} panel in the pane`));
    // A harness that takes an effort and lists no levels (Grok Build): routr checked none, and only a worker's screen
    // shows the effort in force.
    if (h.effort && !h.efforts && o.effort && backend !== "headless") out.next.push(doNext("Read the worker’s screen once it has started: it shows the effort in force, and nothing else says when the model did not take yours"));
    const { task, advice: saved, problem: unfit } = givenOf(o);
    const rules = o["rules-file"] != null ? readFileSync(resolve(o["rules-file"]), "utf8") : null;
    if (rules != null && !rules.trim()) throw new Error("The rules file must not be empty");
    const prompt = task == null ? null : composePrompt(task, WORKER_GUIDE(), rules);
    out.prompt_chars = prompt?.length ?? null;
    // Observed 2026-10-18: reviewers launched on a standing model choice without dispatch were later recorded with
    // another worker's advice. No escape flag: fallback dispatch still answers, while model and effort stay the lead's.
    let adviceProblem = null;
    if (task != null) {
      const advice = saved!;
      let problem = unfit;
      if (!problem && o.account) try { matchAccount(advice, o.account); } catch (e) { problem = e instanceof Error ? e.message : String(e); }
      if (problem) dispatchAgain(o);
      else {
        out.advice!.matches = true; adviceForLaunch(advice.id); advised = advice;
        // Older advice can lack a level. Keep an explicit choice even when there is no comparison to show.
        choice = { level: o.level, why: o.why };
        const level = launchLevel(advice.level, o.level ?? advice.level, o.why);
        if (level) out.level = level;
        out.unavailable.push(...savedDecisionFailures(advice));
        recordOptions = { ...o, level: o.level ?? level?.chosen, advice: resolve(o.advice!), ...(o["task-file"] ? { "task-file": resolve(o["task-file"]) } : {}) };
        problem = checkAccount(o, accountsOf(o.kind, advice), { named: namedIn(advice), config: config(), env, out, stale: staleFor(o.kind, advice), again: () => dispatchAgain(o) });
      }
      if (problem) {
        if (!o.dryRun) throw new Error(problem);
        adviceProblem = problem;
      }
    }
    if (o.dryRun) {
      out.would_run = paneDryRunPlan(o, out, { env, p, prompt });
      step("plan", true, "No worker commands executed or worker files written. Pane ids, geometry, polling, timeouts and shell questions are resolved at launch. The environment, sign-in and whether the named subscription is on are not checked.");
      const problems = [!o.model && MODEL_REQUIRED, adviceProblem].filter(Boolean);
      planned = true; out.ok = !problems.length; out.state = "planned";
      if (problems.length) out.error = problems.join("; ");
      return done();
    }
    // A harness that runs its default model on an id it does not know, without a word (Kiro), is checked against its
    // own list of ids before any pane or headless worker. Kept until the harness refuses an unknown id itself.
    const checkListed = async () => {
      if (!HARNESSES[o.kind].unknownModelRunsDefault) return;
      let ids; try { ids = await models(o.kind); } catch { ids = null; }
      if (ids?.length && !ids.includes(o.model!)) throw new Error(`${HARNESSES[o.kind].executable} does not list --model ${o.model}, and ${o.kind} runs its default model on an id it does not know. Its ids: \`${HARNESSES[o.kind].list}\``);
      if (ids?.length) step("model", true, `${o.model} is in ${o.kind}'s own list`);
      else if (backend !== "headless") { out.unavailable.push({ part: "model list", subscription: o.kind, code: "unreadable", why: `The ${o.kind} model list could not be read. Its model footer confirms which model started.` }); out.next.push(doNext(`Look at the model footer in ${backend === "pane" ? "the pane" : "its terminal"} before trusting the model choice`)); }
      else { out.unavailable.push({ part: "model list", subscription: o.kind, code: "unreadable", why: `The ${o.kind} model list could not be read, so whether ${o.kind} runs this --model is not known: a headless worker shows no model footer.` }); out.next.push(doNext(`If the model choice matters, launch again once \`${HARNESSES[o.kind].list}\` answers, or use --model auto.`)); }
    };
    // Outside herdr the worker runs headless: its own process holds the harness, and the lead waits on it with routr wait
    // instead of reading a pane. Kiro's ACP mode takes an id it does not list too (session/new reports it as its model;
    // p40): checked once the subscription is on and signed in (asking a signed-out harness anything can open its sign-in),
    // before anything is written.
    // One start for every backend (adapters.ts): where the worker runs was decided once, above, and nothing here
    // knows what starting one takes there. `id`: the id of the record that start writes, which the worker's own
    // shell is given beside its name.
    const id = randomUUID().replace(/-/g, "");
    // One launch, whoever runs it: a worker a team lead launched is in that lead's team, wherever it runs and on
    // any harness, from the moment its record stands, which is before a terminal's or a headless worker's harness
    // can run a command. By the id its shell has: a pane of the lead's own was given none, and is in no team. Not
    // one the lead keeps apart (--isolated: a review that must not see the team's mail). Never a reason for the
    // launch to fail: the worker runs either way, and the answer says which.
    // A second launch into the worker's own pane decides as a first one does: with --isolated the worker is out of
    // the team from here on, if its first launch put it in.
    let joined: { participant: string } | null = null, unreached = false, kept = false, mine: { name: string; run: string } | null = null;
    const shell = await import("../teams/shell.ts");
    o.owner = shell.launchOwner(env);
    // A new pane keeps its shell on a second launch, even if the first was isolated.
    if (!o.isolated || backend === "pane") try {
      team ??= shell.launchTeam(process.cwd(), { env, hc, herdr: run });
      o.teamProject = team?.project;
    } catch { unreached = !o.isolated; }
    const recorded: import("../workers/adapters.ts").Start["recorded"] = async (run, prior) => {
      if (!run) { if (prior?.pane_opened) kept = true; return; }
      mine = { name: prior?.name ?? o.name, run };
      // A reused shell cannot change projects. Only the same project's lead can enrol it.
      // A legacy record without a project is checked against its folder by joinTeam.
      const same = prior?.team_project === team?.project;
      const failedRerun = prior && (!out.worker || out.state === "failed");
      if (team && !o.isolated && !failedRerun && (same || prior?.team_project === undefined)) {
        try { joined = await team.joinTeam(mine) ?? null; }
        catch { unreached = true; }
      }
      if (prior && !joined) try {
        if (same && team) await team.leaveTeam(mine);
        else await shell.leaveRecorded(prior, run);
      } catch { kept = true; }
    };
    outcome = await (await import("../workers/adapters.ts")).ADAPTERS[backend].start(o, out,
      { id, args, ledger, assigned, prompt, env, settings, ready, spawn, checkListed, recorded, hc, self, sleep, now, run, p, planFor });
    // A start that failed has no worker to write to, though its record may stay for cleanup: it is in no team.
    if (team && joined && mine && (!out.worker || out.state === "failed")) {
      try { await team.leaveTeam(mine); } catch { kept = true; }
      joined = null;
    }
    // Taking a worker out can fail as adding one can, and is said the same way: never silently.
    if (kept) out.unavailable.push({ part: "team", code: "unreachable", why: `${o.name} may still be in its original team: routr could not read the team's mail to take it out. Check with routr team in the original project; cleaning the worker up takes it out.` });
    // Said once the start is over, and only of a worker it left.
    if (out.worker && out.state !== "failed") {
      out.team = joined;
      if (joined) out.next.push(doNext(`${o.name} is in your team: it can ask you a question with a command and wait for your answer inside its turn. A wait on it returns when it asks; read it with routr inbox read <id> and answer with routr message --reply <id> --task-file <path>.`));
      else if (unreached && !kept) out.unavailable.push({ part: "team", code: "unreachable", why: `${o.name} was started outside your team: routr could not read the team's mail or your project. It works as any worker does, and cannot ask you a question through routr.` });
    }
  } catch (e) {
    launchFailed(out, e, false);
  } finally {
    const inTerminal = out.worker?.backend === "terminal" ? `in terminal ${out.worker.terminal}` : null;
    out.headline = out.state === "planned" ? `routr: planned ${out.subscription ?? out.kind} launch, nothing ran${out.error ? `; a real launch would refuse: ${out.error}` : ""}`
      : out.state === "prompted" ? `routr: ${out.name} (${out.subscription}) took its task${inTerminal ? ` ${inTerminal}` : out.worker && out.worker.backend !== "pane" ? ", running headless" : ` in pane ${out.pane}`}`
      : out.state === "ready" ? `routr: ${out.name} is ready in pane ${out.pane}; no task sent`
      : out.state === "needs_input" ? `routr: ${out.name} needs input ${inTerminal ?? `in pane ${out.pane}`}: ${out.needs_input!.why}`
      : `routr: launch failed: ${out.error}`;
    // A state's own sentence can end in a period (a startup question's reason does): a clause joins without it.
    const clause = (text: string) => { out.headline = `${out.headline!.replace(/\.$/, "")}; ${text}`; };
    if (out.level && !out.error) clause(levelClause(out.level) + (out.level.why ? ` because ${out.level.why}` : ""));
    if (out.account && !out.error) clause(`on ${out.account.chosen}, where the advice gives ${out.account.advised}`);
    // Return paths share this finally block: put the envelope first even for early refusals and planned launches.
    out.where = whereOf(env);
    const { error, ...rest } = out;
    const ordered = error === undefined ? answer(rest) : answer({ ...rest, ok: false, error }); for (const key of Object.keys(out)) Reflect.deleteProperty(out, key); Object.assign(out, ordered);
  }
  return done();
}

// One identity per launch (launch-identity.ts), made here, whether or not anything is exported: its ledger row, its
// answer's `launch_id`, its record template's `--launch`, and its trace's `routr.launch.id` when launch starts its own
// trace (a `--pane` recovery rerun links to the launch it finishes, with its own id). From the CLI the trace is opened
// before launch runs (routr.ts): launch takes that trace's id (openLaunchId), so its answer, ledger row, worker record,
// span and launch index all carry one id.
export function launch(args: string[], opts: Options = {}) {
  const lead = takeLeadSession(args); args = [...lead.args, ...(lead.lead ? ["--lead-session", lead.lead] : [])];
  const settings = oneReading(opts.settings), made = openLaunchId() ?? newLaunchId();
  return commandTrace("launch", () => ({ config: configOf(settings()), ...opts, cwd: args.includes("--cwd") ? args[args.indexOf("--cwd") + 1] : undefined, lead: lead.lead, launchId: made }), async () => { const { out: r, backend, finish, adopted, advised, subscription, assigned, ledger, choice } = await launchBody(args, { ...opts, settings }); r.warnings.push(...lead.warnings);
    // Whether it counts toward the user's launch share, and so gets its launch_id and row (launch-identity.ts).
    const took = countsTowardShare({ state: r.state, backend });
    // Its ledger row: the decision as checked fields, never the task. An adopted pane's agent kept its own model and
    // effort, which launch cannot know. The project is the repository the worker's folder is in (its worktree's).
    // Link the row before trace lookups can wait for the session to become visible.
    r.launch_id = null;
    r.run_id = null;
    if (took && r.name && subscription) {
      r.launch_id = made;
      const row = openRun(advised, { launch_id: made, subscription, model: adopted ? null : r.model, effort: adopted ? null : r.effort,
        project: projectName(r.worktree?.path ?? r.cwd), backend, name: r.name, takes_over: r.takes_over, ...choice, account: r.account }, { ledger, dir: r.worker?.run });
      r.run_id = row?.run_id ?? null;
    }
    try { await completeLaunch(r, opts.run ?? runHerdr, { rerun: args.includes("--pane"), backend, adopted, assigned, sleep: opts.sleep, now: opts.now }); } catch {}
    finish(r.launch_id, r.run_id != null); return r; });
}
