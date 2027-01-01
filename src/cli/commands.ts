import { CONFIG_PATH } from "../setup/config.ts";
// The advice commands (`subagent`, `dispatch`), the file-and-ledger commands, and `usage`: `check`, `record`, `assess`, `share`. Each takes its parsed flags and returns what to
// print, so a test can drive it without a process. These commands handle I/O around the report check, ledger entries
// and historical assessment. None of them may fail an agent: an error becomes output, and the caller exits 0.
import { whereOf } from "../launch/backends.ts";
import { warning } from "./warnings.ts";
import { commandTrace, decisionSpan, recordSpan, spanClock, usageSpans } from "../observability/traces.ts";
import { matchAdvice, readAdvice, readTask, readTextFile } from "../advice/advice-file.ts";
import { answer, refusal } from "./output.ts";
import { doNext, recordRevisionNext, takeOverNext, templateCommand } from "./next.ts";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { advise, forSubagent, headline } from "../advice/advise.ts";
import { readReport } from "../advice/check.ts";
import { ask } from "../advice/systemone.ts";
import { DecisionError, decisionTarget, failedReading, readingModel } from "../advice/providers.ts";
import { append, appendRow, briefSha, judgeEntry, LEDGER_PATH, latestRuns, read, read as readLedger, resolveEffort, runOfLaunch, RunIdError, toEntry, unjudgedRuns } from "../ledger/ledger.ts";
import { assess, causeDetailsOf, causeRepeats, firstReports, REPEAT_DAYS } from "../ledger/assessment.ts";
import { parseReportSubagents } from "../ledger/subagents.ts";
import { installId, pendingCount, telemetryRows, telemetryState, telemetryStatus } from "../observability/telemetry.ts";
import { ensureParent, folderSha } from "../platform/state-files.ts";
import { fixesSoFar, ledgerOfLaunch, roundsSoFar } from "../ledger/observed.ts";
import { standalone } from "../platform/processes.ts";
import { CHECK_VERSION, checkQuestions, LEVELS, MEANING, questions, VERSION } from "../advice/questions.ts";
import { ADVICE_STEPS, count } from "./wording.ts";
import { pastLaunches } from "../advice/shares.ts";
import { isLaunchId } from "../launch/launch-identity.ts";
import { enabledSubscriptions } from "../setup/config.ts";
import { accountName, accountsPrint, effortInModel, HARNESSES, kindError, KINDS, SOURCES } from "../harnesses/harnesses.ts";
import { formerName } from "../harnesses/harness-ids.ts";
import { failedUsage, servedRow } from "../usage/usage.ts";
import { usageReaders, usageReadings } from "../usage/usage-readings.ts";
import { usageFailure } from "../usage/usage-failure.ts";
import { capacityFailure, capacityView, emptyRanking, hasCandidates, idleHeadline } from "../advice/capacity.ts";

import type { Served } from "../usage/usage.ts";
import type { Config } from "../setup/config.ts";
import type { Step } from "./next.ts";
import type { Row } from "../ledger/ledger.ts";
import type { Provider } from "../advice/providers.ts";

type Mode = "dispatch" | "subagent";
export function briefRefusal(mode: Mode, error: string, warnings: string[] = []) {
  const next = [doNext("Supply the exact task: quote an inline brief, pipe it on stdin, or use this file form.", `routr ${mode} --task-file <path>`)];
  return { ...refusal("no advice", error, warnings, next), ...(mode === "dispatch" ? { where: whereOf(process.env) } : {}) };
}
type Loaded = { config: Config; notes?: string[] };
type Given = Record<string, number>;
type Usage = ReturnType<typeof usageReadings>;
type ReadUsage = (names: string[], given: Given, options: Parameters<Usage["live"]>[1]) => ReturnType<Usage["live"]>;
type Options = { config?: Config | null; warnings?: string[]; lead?: string | null; otel?: { configPath?: string };
  ledger?: string; askFn?: typeof ask; read?: ReadUsage; readings?: Usage; sources?: typeof SOURCES };
type Files = { brief?: string; report?: string };
export type RecordFlags = Partial<Record<"advice" | "subscription" | "model" | "effort" | "level" | "verdict" | "check" | "seconds" | "attempts" | "note" | "ledger" | "report" | "project" | "run_id" | "task_file" | "launch", string>> & {
  launch_repeated?: boolean; repeated_flag?: string | null; dangling_flag?: string | null; causes?: (string | undefined)[]; cause_details?: (string | undefined)[];
};
type Capacity = ReturnType<typeof capacityView>;
type Ranking = Capacity["subscriptions"];
type Problem = { part: string; why: string; code: string; provider?: Provider | null; model?: string | null };
type Output = { ok: boolean; warnings: string[]; next: Step[]; unavailable: Problem[]; headline?: string;
  decision_model?: string; provider?: Provider; subscriptions?: Ranking };
type Advice = ReturnType<typeof advise>;
type Dispatch = Output & { id: string; ts: string; mode: Mode; question_set: typeof VERSION; brief_sha: string; brief_chars: number;
  notes?: string[]; worker?: Partial<Advice["worker"]> & { first_report?: ReturnType<typeof firstReports> extends Map<string, infer Report> ? Report : never };
  accounts?: Record<string, string>; account_prints?: Record<string, string> };

const meanings: Readonly<Record<string, string>> = MEANING;
const short = (e: unknown, n = 160) => e instanceof DecisionError ? e.message : String(e && typeof e === "object" && "message" in e ? e.message ?? e : e).slice(0, n);

// `routr subagent|dispatch "<brief>"`: the decision model's reading of the brief with the user's preferences, and for
// dispatch the subscriptions ranked by usage, read while it answers. An unreachable model still gets an answer: the
// user's fallback.
// `read(names, given, { observe })`: each subscription's usage, Served or rows (a test's); by default the usage-readings
// module's live read, whose background refresh carries the caller's --config, and which reads the caller's extra
// accounts (`config`).
const liveRead = (otel: Options["otel"], config: Config): ReadUsage => (names, given, o) => usageReadings({ configPath: otel?.configPath ?? null, config }).live(names, { given, ...o });
// Rows to rank; anything but a list is left for ranking to refuse (internal_error), as a malformed answer always was.
const rowsOf = (xs: Parameters<typeof servedRow>[0][]) => (Array.isArray(xs) ? xs.map((x) => servedRow(x).row) : xs);
async function adviseCommandBody(mode: Mode, brief: string, { config, notes: configNotes = [] }: Loaded, given: Given = {}, { askFn = ask, read, warnings = [], otel, ledger = LEDGER_PATH() }: Options = {}) {
  read ??= liveRead(otel, config);
  const callWarnings = [...configNotes, ...warnings];
  if (typeof brief !== "string" || !brief.trim()) return { ...refusal("no advice", "empty brief", callWarnings, [doNext("Supply the exact task", `routr ${mode} --task-file <path>`)]), ...(mode === "dispatch" ? { where: whereOf(process.env) } : {}) };
  const out: Dispatch = { ok: true, warnings: callWarnings, next: [], id: randomUUID().slice(0, 8), ts: new Date().toISOString(), mode, question_set: VERSION, brief_sha: briefSha(brief), brief_chars: brief.length, unavailable: [], ...(mode === "dispatch" ? { where: whereOf(process.env) } : {}) };
  const target = decisionTarget(config);
  let summary: string;
  let advice: Advice | { level: string; sure: false; facts: object; notes: string[]; next: Step[]; work_type?: undefined };
  // Each source's newest reading, read while the decision model answers; a slow source (Kiro) is served from
  // what routr keeps and refreshed in the background.
  const names = enabledSubscriptions(config);
  const usageP = mode === "dispatch" ? Promise.resolve().then(() => usageSpans<Served>((observe) => read(names, given, { observe }))).then(rowsOf)
    .catch(() => names.map((name) => failedUsage(name, SOURCES[name]?.source ?? name))) : null;
  try {
    const r = await decisionSpan(config, () => askFn({ task: { brief } }, questions, { config }));
    advice = advise(r.answers, config, r.profile ?? undefined);
    if (mode === "subagent") advice = forSubagent(advice);
    out.unavailable.push(...(r.unavailable ?? []));
    // Raw judgments travel with the advice, so preferences can be re-evaluated later without asking again. Which model
    // answered, and where, goes with them: answers from two models are not comparable.
    const a = r.answers;
    Object.assign(out, { provider: r.provider, decision_model: r.model, ...(r.measured === false ? { unmeasured: true } : {}), ms: Math.round(r.latencyMs), answers: { level: { score: a.level.score, confidence: a.level.confidence, probabilities: a.level.probabilities }, work_type: { choice: a.work_type.choice, confidence: a.work_type.confidence }, high_blast_radius: a.high_blast_radius.noul } }); // fact probabilities are in `facts`
    summary = `${headline(advice)}; reading by ${readingModel(r)}`;
  } catch (e) {
    advice = { level: config.fallback_level, sure: false, facts: {}, notes: [], next: [doNext("Judge the level yourself; the user's fallback level is not a reading")] };
    const failure = failedReading(e, target);
    Object.assign(out, failure);
    summary = `${failure.headline}; fallback level ${advice.level}`;
  }
  Object.assign(out, { headline: summary, ...advice, meaning: meanings[advice.level] });
  if (usageP) {
    const usage = await usageP;
    let capacity;
    try { capacity = capacityView(advice.level, usage, config, pastLaunches); }
    catch { const { failure, next } = capacityFailure(); capacity = { subscriptions: emptyRanking(failure.why), unavailable: [failure], next: [next], stale: [], idle: [] }; }
    out.subscriptions = capacity.subscriptions;
    // Each extra account's folder as this config named it, as a fingerprint: launch reads the default config, and
    // refuses a name that is another folder there (advice-file.ts matchAccount). Absent without extra accounts.
    const accounts = Object.entries(config.subscriptions).flatMap(([name, s]) => s?.harness && s.config_dir ? [[name, folderSha(s.config_dir)]] : []);
    if (accounts.length) out.accounts = Object.fromEntries(accounts);
    // What launch compares, per harness, before it takes an account from this ranking.
    const prints = KINDS.map((kind) => [kind, accountsPrint(kind, config)]).filter(([, print]) => print);
    if (prints.length) out.account_prints = Object.fromEntries(prints);
    out.unavailable.push(...capacity.unavailable);
    out.warnings.push(...capacity.idle.map((i) => i.warning), ...capacity.stale.map((s) => s.warning));
    out.headline += idleHeadline(capacity.idle);
    // An account that dropped out first, for the person; then capacity steps, the advice's own, and a stopped reader's retry.
    out.next = [...capacity.idle.map((i) => i.tell), ...capacity.next, ...out.next, ...capacity.stale.map((s) => s.retry)];
    // How long a worker's first report has taken on this machine, for the kind of work read: a measured fact beside
    // the suggestion and never part of it (routr has no time for a piece the lead keeps to weigh it against). A
    // ledger that cannot be read, too few runs of the kind, or no kind read (fallback advice) says nothing.
    try {
      const seen = advice.work_type && firstReports(readLedger(ledger)).get(advice.work_type);
      if (seen) {
        out.worker = { ...out.worker, first_report: seen };
        out.notes = [...advice.notes, `Measured on this machine: on at least half of ${seen.runs} ${seen.work_type} runs in the last ${seen.days} days, routr saw the worker's first report within ${seen.minutes} minute${seen.minutes === 1 ? "" : "s"} of launch. A time is when routr looked, so the report can have come sooner.`];
      }
    } catch { /* the advice stands without it */ }
  }
  out.next = [...out.next, ...ADVICE_STEPS[mode].map((s) => doNext(s)),
    ...(mode === "dispatch" ? readingNext(out) : []),
    ...(mode === "dispatch" && hasCandidates(out.subscriptions) ? accountNext(out.subscriptions, advice.level, config) : [])];
  if (mode === "dispatch" && out.subscriptions?.advised) out.headline = `${out.headline}; account: ${out.subscriptions.advised}`;
  return answer(out);
}

// The account the user's settings put first, as a command ready to run but for its name and files: following the settings
// is then less work than going around them. The model and effort are the user's own for this level, where they set one.
// Another account is the lead's call: the reason it gives is shown and kept, and stops nothing.
function accountNext({ advised, ranked }: Ranking, level: string, config: Config) {
  const s = config.subscriptions[advised ?? ""], harness = s?.harness ?? advised ?? "<harness>", choice = s?.by_level?.[level];
  const row = ranked.find((r) => r.subscription === advised), after = ranked.filter((r) => r !== row && (r.usable == null || r.usable > 0));
  const pick = choice ? `, on ${row?.your_choice}, the user's own choice for ${level} work there` : ", on a model and effort you judge suitable";
  // Antigravity's effort is in the model's name, and so is that of a Grok Build id with an effort ending: launch refuses one beside it.
  const effort = !Object.hasOwn(HARNESSES, harness) || HARNESSES[harness as keyof typeof HARNESSES].effort && !effortInModel(harness, choice?.model) ? ["--effort", choice?.effort ?? "<effort>"] : [];
  const carried = !choice && Object.hasOwn(HARNESSES, harness) && HARNESSES[harness as keyof typeof HARNESSES].effortInId ? " Leave --effort off when the model id ends in an effort." : "";
  const sibling = after.some((r) => (config.subscriptions[r.subscription]?.harness ?? r.subscription) === harness) ? `, or give another ${harness} account in --subscription in place of --harness,` : "";
  return [
    doNext(`Start from ${advised}${pick}. \`subscriptions.note\` says why the user's settings put it first. They are the user's word as of now: a note of yours or a repository guide that says otherwise about an account may be older, so go by the settings. Tell the user the advised and chosen level, model, effort and account. Pass the chosen level in --level and explain the level, model and effort in --why, with separate reasons for model and effort.`),
    doNext(`Launch with this saved advice on the exact task; record from launch's template. In a git repository add --cwd <repository> and --worktree <branch>.${carried}${after.length ? ` When this work has a reason to go to another account, name its harness${sibling} and say the reason in --account-why: it is kept with the run. Which harness suits the work is your call.` : ""}`,
      templateCommand(["routr", "launch", "--harness", harness, "--name", "<name>", "--model", choice?.model ?? "<model>", ...effort, "--task-file", "<task-file>", "--advice", "<advice-file>", "--level", "<basic|standard|strong>"]) + ' --why "<reason>"'),
  ];
}

// A backup restores the decision reading. Only missing usage or a true fallback needs the lead's own judgment.
function readingNext(out: Output) {
  const steps = [], first = out.unavailable.find((u) => u.part === "decision model");
  if (out.decision_model && out.provider && first?.provider) steps.push(doNext(`Tell the user a backup decision model answered (${readingModel({ provider: out.provider, decision_model: out.decision_model })}); the first choice ${readingModel({ provider: first.provider, model: first.model ?? undefined })} could not answer: ${first.why}`));
  if ((!out.decision_model && first) || out.unavailable.some((u) => u.part === "usage")) steps.push(doNext("Tell the user what was unavailable when stating the launch choice; judge those parts yourself"));
  return steps;
}

// A quick first read of a worker's report; the orchestrator remains the judge.
async function checkCommandBody({ brief: briefFile, report: reportFile }: Files, { askFn = ask, config = null, warnings = [] }: Options = {}) {
  const out: Output & { mode: "check"; question_set: typeof CHECK_VERSION } = { ok: false, warnings: [...warnings], next: [], mode: "check", question_set: CHECK_VERSION, unavailable: [] };
  for (const [flag, value] of [["brief", briefFile], ["report", reportFile]]) if (typeof value !== "string" || !value.trim() || value.startsWith("--")) return { ...refusal("no reading", `check requires --${flag} <file>`, warnings), mode: "check", question_set: CHECK_VERSION };
  const failedFile = (part: string) => out.unavailable.push({ part, code: "unreadable", why: `The ${part} file could not be read. Provide a file that exists and is readable.` });
  let brief = "", report = "";
  try { brief = readTextFile(briefFile, "--brief", "brief").trim(); }
  catch { failedFile("brief"); }
  try { report = readTextFile(reportFile, "--report", "report").trim(); }
  catch { failedFile("report"); }
  if (out.unavailable.length) return answer(Object.assign(out, { headline: `routr: no reading (${out.unavailable.map((u) => `${u.part} unavailable: ${u.code}`).join("; ")}); judge the report yourself`, next: [doNext("Judge the report yourself against the brief")] }));
  try {
    if (report.length < 200) out.warnings.push(warning("report_short", "this report is very short: make sure it is the worker's full report, not just its last message"));
    const r = await decisionSpan(config, () => askFn({ task: { brief }, report: { text: report } }, checkQuestions, { config }));
    out.unavailable.push(...(r.unavailable ?? []));
    Object.assign(out, readReport(r.answers), { ok: true, provider: r.provider, decision_model: r.model, ...(r.measured === false ? { unmeasured: true } : {}), ms: Math.round(r.latencyMs) });
    out.headline += `; reading by ${readingModel(r)}`;
  } catch (e) {
    const failure = failedReading(e, decisionTarget(config));
    return answer(Object.assign(out, failure, { headline: `${failure.headline}; judge the report yourself`, next: [doNext("Judge the report yourself against the brief")] }));
  }
  return answer(out);
}

// An advice command: an unreadable ledger still gets an answer.
export function assessCommand({ ledger = LEDGER_PATH() }: { ledger?: string }, config: Config) {
  let entries;
  try { entries = read(ledger); } catch (e) { return `routr: could not read the ledger (${short(e, 120)}). Recorded and unjudged run counts are unknown.`; }
  return assess(entries, config, { fixes: (e) => fixesSoFar(e) });
}

// When given again, the launch's advice and worker choice must agree with the ledger. The lead can change its judgement.
function checkLaunchRecord(run: Row, o: RecordFlags, advice: ReturnType<typeof readAdvice> | undefined, config: Config | null) {
  if (o.run_id != null && o.run_id !== run.run_id) throw new Error(`--run-id differs from the run for launch ${run.launch_id}; use ${run.run_id} or omit --run-id`);
  const differentAdvice = advice ? ["id", "brief_sha"].filter((k) => run[k] !== advice[k]) : [];
  if (differentAdvice.length) throw new Error(`--launch requires the original advice (different ${differentAdvice.join(", ")})`);
  if (o.project != null && o.project !== run.project) throw new Error("--launch has a different project; use the original project or omit --project");
  const effort = o.effort == null ? null : resolveEffort({ ...run.chose, effort: o.effort }, config).effort;
  // What the row does not hold cannot be contradicted: an effort launch passed none of is not known (the harness used
  // its own), so one given here is not compared.
  const changed = (["subscription", "model", "effort"] as const).filter((k) => o[k] != null && run.chose?.[k] != null && run.chose[k] !== (k === "effort" ? effort : o[k]));
  if (changed.length) throw new Error(`--launch has a different ${changed.join(", ")}; use the original worker choice or omit ${changed.map((k) => `--${k}`).join(", ")}`);
}

// `o` holds record's flags by name; the advice JSON comes from `--advice <file>` or stdin.
function recordCommandBody(o: RecordFlags, subagentFlags: (string | undefined)[] = [], config: Config | null = null, { warnings = [] }: Options = {}) {
  const ledger = o.ledger ?? LEDGER_PATH();
  let advice;
  try {
    if (o.launch_repeated) throw new Error("--launch was given more than once; give the one launch this run was");
    const launch_id = o.launch ?? null;
    if (launch_id != null && !isLaunchId(launch_id)) throw new Error("--launch takes the launch_id field from launch's answer (its record template carries it)");
    if (o.repeated_flag) throw new Error(`${o.repeated_flag} was given more than once`);
    if (o.dangling_flag) throw new Error(`${o.dangling_flag} requires a value`);
    for (const flag of ["project", "level", "seconds", "attempts", "report"] as const) if (o[flag] === "") throw new Error(`--${flag} requires a value`);
    if (launch_id && o.ledger != null && (!o.ledger.trim() || o.ledger.startsWith("--"))) throw new Error("--ledger requires a path");
    const rows = launch_id != null || o.run_id != null ? read(ledger) : [];
    const run = runOfLaunch(rows, launch_id);
    const required = ["subscription", "model", "effort"] as const, valid = (flag: typeof required[number] | "verdict" | "check") => typeof o[flag] === "string" && o[flag].trim() && !o[flag].startsWith("--");
    // Before the upgrade launch wrote only to the old history folder, which record no longer reads. The explicit
    // inputs (or advice piped on stdin) also cover a launch whose ledger row could not be written.
    const fallback = `no row for launch ${launch_id} in ${ledger}, so record needs --advice, --subscription, --model and --effort`;
    // The launch's row is in another ledger (a trial's, named at launch): its judgement belongs there, never here,
    // whatever this ledger holds (a copy of that one has the row too).
    if (launch_id) {
      const known = ledgerOfLaunch(launch_id), theirs = known ? resolve(known.ledger ?? LEDGER_PATH()) : null;
      if (theirs && theirs !== resolve(ledger)) return refusal("nothing recorded", `launch ${launch_id} wrote its row to ${theirs}, not ${resolve(ledger)}: record it there with --ledger ${theirs}`, warnings);
    }
    if (!run) for (const flag of required) if (!valid(flag)) return refusal("nothing recorded", launch_id ? fallback : `record requires --${flag}`, warnings);
    for (const flag of ["verdict", "check"] as const) if (!valid(flag)) throw new Error(`record requires --${flag}`);
    if (run) for (const flag of required) if (o[flag] != null && !valid(flag)) throw new Error(`--${flag} requires a value`);
    // A new row names a harness or an extra account. A revision, of a launch's run or by run id, names its row's own
    // subscription, whatever an older routr took, and is held to it where the row is found.
    if (formerName(o.subscription ?? "") || (!run && o.run_id == null && o.subscription != null && !Object.hasOwn(HARNESSES, o.subscription) && !accountName(o.subscription))) throw kindError();
    if (!run || o.advice != null) {
      try { advice = readAdvice(o.advice ?? 0); }
      catch (e) {
        if (!run && launch_id && o.advice == null) return refusal("nothing recorded", `${fallback}. ${short(e)}`, warnings);
        throw e;
      }
    }
    if (run) checkLaunchRecord(run, o, advice, config);
    let task = null;
    try { if (o.task_file != null) task = readTask(o.task_file); }
    catch (e) {
      if ((run || o.run_id != null) && e instanceof Error && e.message === "--task-file: could not read the task file")
        throw new Error(`${e.message}. If the original task file is gone, revise without --task-file and say so in --note`);
      throw e;
    }
    if (task != null) {
      if (run && !run.brief_sha) throw new Error("--task-file cannot be checked: this launch's row has no task hash");
      const original = run ?? advice;
      if (!original) throw new Error("record requires advice");
      matchAdvice(original, task);
    }
    const subagents = o.report != null || subagentFlags.length
      ? [...(o.report != null ? parseReportSubagents(readTextFile(o.report, "--report", "report")) : []), ...subagentFlags] : undefined;
    const before = run ?? latestRuns(rows).find((e) => e.run_id === o.run_id);
    // The same guard for a revision by run id: its row's launch may live in another ledger than the one named here.
    if (!launch_id && isLaunchId(before?.launch_id)) {
      const known = ledgerOfLaunch(before.launch_id), theirs = known ? resolve(known.ledger ?? LEDGER_PATH()) : null;
      if (theirs && theirs !== resolve(ledger)) return refusal("nothing recorded", `launch ${before.launch_id} wrote its row to ${theirs}, not ${resolve(ledger)}: record it there with --ledger ${theirs}`, warnings);
    }
    const project = o.project ?? before?.project;
    // Always said: without the launch's row this is a new row of its own, which a lead that named the wrong ledger must see.
    if (launch_id && !run) warnings = [...warnings, warning("launch_not_found", `No row for launch ${launch_id} in ${ledger}: this is recorded as a new row from the inputs given${project == null ? ", and its project is the folder record ran in" : ""}`)];
    const { causes, cause_details } = o;
    if (causes && !causes.every((v) => typeof v === "string")) throw new Error("--cause requires a value");
    if (cause_details && !cause_details.every((v) => typeof v === "string")) throw new Error("--cause-detail requires a value");
    const flags = { ...o, causes, cause_details, subagents };
    let entry;
    if (run) entry = judgeEntry(run, { ...flags, rounds: roundsSoFar(run) });
    else {
      if (!advice) throw new Error("record requires advice");
      entry = append(toEntry(advice, { ...flags, project, launch_id }, config), ledger, { revision: o.run_id != null });
    }
    if (run && !appendRow(entry, ledger)) throw new Error(`could not append the judgement to ${ledger}`);
    // Said, not silent: a count routr could not make is the lead's to give when it knows it.
    if (run && entry.outcome.attempts == null) warnings = [...warnings, warning("attempts_unknown", "routr could not count this run's rounds: its attempts are not recorded; give --attempts if you know them")];
    const fixes = fixesSoFar(run ?? {});
    recordSpan(entry);
    // A cause detail seen again in this project: the second time is a missing rule, cheapest to add before the next
    // launch. Advice only, after the row is written: a ledger that cannot be read again costs the reminder, not the row.
    const days = config?.cause_repeat_days ?? REPEAT_DAYS;
    let repeats: ReturnType<typeof causeRepeats> = [], unjudged = null;
    // A revision is reminded only of a tag it adds: the lead revising to say what it added has had this reminder.
    try {
      const current = read(ledger);
      unjudged = unjudgedRuns(current).length;
      repeats = causeRepeats(current, entry, { days }).filter(({ tag }) => !causeDetailsOf(before ?? {}).includes(tag));
    } catch {}
    const revisionFlag = launch_id ? "--launch" : "--run-id", unchecked = !run && o.task_file == null;
    return answer({ ok: true, headline: `routr: recorded run ${entry.run_id}${entry.id == null ? "" : ` (advice ${entry.id})`} in ${ledger}`, id: entry.id, run_id: entry.run_id, ledger, unjudged, fixes,
      warnings: [...warnings, ...(unchecked ? [warning("advice_unchecked", "The advice was not checked against a task.")] : [])],
      next: [...repeats.map(({ tag, runs }) => doNext(`--cause-detail ${tag} is now on ${runs + 1} runs in ${entry.project} in the last ${days} days. A repeat is usually a rule the briefs are missing: before the next launch, add what would have caught it (a line in your brief template, or a check in the repository), then revise this row with ${revisionFlag} and say which in --note.`)),
        doNext(entry.outcome.verdict === "done" && entry.outcome.check === "pass"
        ? "Integrate the verified result, then follow launch’s cleanup step when this worker is finished."
        : "Send the work back or escalate, then verify and revise this row; no cleanup yet."),
      ...(unchecked ? [doNext(`If this task came from a file, revise this row with ${revisionFlag} and --task-file; otherwise say why in --note`)] : []), recordRevisionNext(o, entry, ledger),
      ...(entry.launch_id && !(entry.outcome.verdict === "done" && entry.outcome.check === "pass") ? [takeOverNext(entry.launch_id, ledger)] : [])] });
  } catch (e) { return refusal("nothing recorded", short(e), warnings, e instanceof RunIdError ? [doNext(`Read the run_id field from record's earlier output, or from this worker's row for advice ${advice?.id} in ${ledger}; retry with that run_id. Omit --run-id only for a new worker run.`)] : []); }
}

// `routr share`: write exactly what telemetry sends to a file the user can read. Sends nothing itself.
export function shareCommand({ ledger = LEDGER_PATH(), out, configPath }: { ledger?: string; out?: string; configPath?: string }, config: Config | null = null, { env = process.env, isStandalone = standalone } = {}) {
  const entries = read(ledger);
  if (!entries.length) return "The ledger is empty: there is nothing to share yet.";
  const rows = telemetryRows(entries, installId(ledger, { create: false }) ?? "not-yet-created"); // looking must not create an id
  const hasLaunchedRuns = entries.some((e) => e.observed?.launched_at);
  if (!rows.length && hasLaunchedRuns) return "The ledger has no judged runs with advice: there is nothing to share yet.";
  // Beside the ledger read by default (the one --ledger names), never in the current folder: that is usually a
  // repository, and the file could be committed.
  const file = out ?? join(dirname(ledger), `routr-ledger-${new Date().toISOString().slice(0, 10)}.jsonl`);
  ensureParent(file);
  writeFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  const st = telemetryStatus(config, env, telemetryState(ledger), configPath), pending = st.on ? pendingCount(ledger) : 0;
  return [
    `Wrote ${rows.length} rows to ${file}: ${hasLaunchedRuns ? "judged runs with advice" : "every row in your ledger"}, in exactly the form telemetry sends. Writing it sent nothing.`,
    "",
    "In each row: what routr read from the brief (yes/no probabilities, level, the decision model and its provider), the subscription, model,",
    "effort and level chosen, the outcome, attempts and seconds, and a key per row. Day-level dates only. Anything typed by",
    "hand (a model name, a verdict) is cut to a known value or a short name, or sent as \"other\". Each send also carries",
    "routr's version, your OS, and a random install id made on this machine. Never sent: the briefs (routr never stores",
    "them) or any other free text, notes, project names, paths, usage numbers.",
    "",
    !st.on ? `Telemetry is off (${st.why_off}), so none of these is shared. To share rows recorded from now on: routr telemetry on (docs/telemetry.md)`
      : `Telemetry is on. ${pending ? `${pending} of these ${pending === 1 ? "is" : "are"} waiting to be sent` : "None of these is waiting to be sent"}: only rows recorded after you turned it on are shared${rows.length > pending ? " (the rest stay on this machine)" : ""}.`,
    ...(st.on ? [configPath && resolve(configPath) !== resolve(CONFIG_PATH()) ? "With custom settings, send manually using routr telemetry send --config <path> with the same file. To stop, use routr telemetry off --config <path>."
      : isStandalone() ? "They are sent once a day by routr's background job. To stop: routr telemetry off"
      : "This routr runs from a source checkout, where the daily job does not run: send with routr telemetry send. To stop: routr telemetry off"] : []),
  ].join("\n");
}

// `routr usage [<subscription>]`: what routr sees of each subscription's usage and how dispatch would rank it, with no
// brief. Named, a harness with a `check` (Kiro) prints its raw reading instead, for a person to verify. Fails open.
// `readings`: the usage-readings module (its named read and background job), reading `sources`; `read` as for
// dispatch, with `mayRefresh`.
async function usageCommandBody(words: string[], config: Config, given: Given = {}, { sources = SOURCES, readings, read, warnings = [], otel }: Options = {}) {
  readings ??= usageReadings({ configPath: otel?.configPath ?? null, readers: usageReaders(sources), config });
  read ??= (names, g, o) => readings.live(names, { given: g, ...o });
  words = [...words];
  const at = words.indexOf("--level"), explicit = at !== -1;
  let level = "basic";
  const refuse = (error: string) => ({ ...refusal("no usage view", error, warnings), level });
  if (explicit) {
    if (words.lastIndexOf("--level") !== at || !LEVELS.includes(words[at + 1]))
      return refuse(`usage: --level takes one of ${LEVELS.join(", ")}, given once; eligibility was not refreshed`);
    level = words[at + 1]; words.splice(at, 2);
  }
  // The background refresh's claim, handed over by the call that claimed the keys it reads (usage-readings.ts).
  const claimAt = words.indexOf("--claim"), token = claimAt === -1 ? undefined : words[claimAt + 1];
  if (claimAt !== -1) {
    if (!words.includes("--background") || words.lastIndexOf("--claim") !== claimAt || !token || token.startsWith("-")) return refuse("usage: --claim is routr's own, for its background refresh only");
    words.splice(claimAt, 2);
  }
  const flags = words.filter((w) => w.startsWith("-")), configured = Object.keys(config.subscriptions);
  const [name, ...extra] = words.filter((w) => !w.startsWith("-"));
  const unknown = flags.filter((f) => f !== "--json" && f !== "--background");
  if (extra.length || unknown.length) return refuse(`usage: routr usage [--config <path>] [--headroom <subscription>=<share, 0.9 or 90%>]... [<subscription> | --level <${LEVELS.join("|")}>]${unknown.length ? ` (unknown: ${unknown.join(" ")})` : ""}`);
  if (explicit && (name || flags.includes("--background"))) return refuse("usage: --level is for unnamed usage only; omit the subscription and --background. Eligibility was not refreshed");
  // routr's own refresh job: reads what its claim holds and keeps it. No one reads its answer.
  if (flags.includes("--background")) {
    if (name) return refuse("usage: --background is routr's own refresh job and takes no subscription");
    try { await readings.refreshClaimed(token); } catch {}
    return answer({ ok: true, headline: "routr: background usage refresh done", warnings: [...warnings], next: [], unavailable: [], level });
  }
  const fresh = name && Object.hasOwn(sources, name) && sources[name]?.check;
  // What the answer keeps and says of a fresh reading is the harness's own (its registry entry), whoever reads it.
  const source = fresh && HARNESSES[name].usage;
  const reader = source && "fields" in source ? { label: HARNESSES[name].label, ...source } : null;
  if (name && !configured.includes(name) && !fresh) return { ...refuse(`${name} is not a configured subscription (configured: ${configured.join(", ") || "none, run routr setup"})`), subscription: name };
  const out: Output & { level: string; reading?: Record<string, unknown> } = { ok: true, warnings: [...warnings], next: [], unavailable: [], level, ...(name ? { subscription: name } : {}) };
  try {
    let reading: Record<string, unknown> | undefined; const readingStart = spanClock();
    if (reader) {
      try { reading = await readings.readNow(name); } catch { reading = { ok: false, ...usageFailure("read_failed") }; }
      out.ok = reading?.ok === true;
      if (reading?.note && reader.left) { out.warnings.push(reader.left.warning()); out.next.push(doNext(reader.left.next)); }
      const raw = reading;
      if (raw?.ok === true) out.reading = Object.fromEntries(reader.fields.filter((k) => Object.hasOwn(raw, k)).map((k) => [k, raw[k]]));
      if (!configured.includes(name)) out.warnings.push(warning("subscription_unconfigured", `${name} is not configured, so it is not ranked`));
    }
    const names = name ? configured.filter((n) => n === name) : configured;
    const subs = Object.fromEntries(names.map((n) => [n, config.subscriptions[n]]));
    const viewConfig = { ...config, subscriptions: subs };
    const readingNames = fresh && !configured.includes(name) ? [name] : names.filter((n) => subs[n]?.enabled !== false);
    const excludedWhy = typeof reading?.why === "string" ? reading.why : "";
    const rows = rowsOf(reading?.excluded ? [{ pool: name, signedIn: false, note: excludedWhy }] : await usageSpans<Served>((observe) => read(readingNames, given, { mayRefresh: fresh ? [] : names, observe }), fresh ? { since: readingStart } : {}));
    const additionalUnavailable = [];
    if (fresh && !reading?.ok && !reading?.excluded) {
      const kept = rows.find((r) => r.pool === name && r.headroom != null);
      additionalUnavailable.push({ part: "usage", subscription: name, source: sources[name].source ?? name, ...usageFailure(reading?.code), reading: kept ? "kept" : "unknown", ...(kept ? { reading_source: "source" in kept ? kept.source : undefined, age_sec: kept.ageSec } : {}) });
    }
    const capacity = capacityView(level, rows, viewConfig, name ? null : pastLaunches, { named: name, configured: Object.keys(config.subscriptions).length > 0, unavailable: additionalUnavailable });
    out.subscriptions = capacity.subscriptions;
    out.unavailable.push(...capacity.unavailable);
    // A fresh read that just worked clears its own warning; one that failed again keeps it (the retry is this call).
    const own = (s: { pool: string }) => fresh && s.pool === name;
    out.warnings.push(...capacity.idle.map((i) => i.warning), ...capacity.stale.filter((s) => !(own(s) && reading?.ok)).map((s) => s.warning));
    if (reading?.excluded && !out.subscriptions.excluded.some((r) => r.subscription === name)) out.subscriptions.excluded.push({ subscription: name, why: excludedWhy });
    if (name && !configured.includes(name)) {
      const excluded = out.subscriptions.excluded.find((e) => e.subscription === name);
      const why = ["not configured: routr setup configures this subscription", excluded?.why].filter(Boolean).join("; ");
      if (excluded) excluded.why = why; else out.subscriptions.excluded.push({ subscription: name, why });
      out.subscriptions.note = `${name} is ${why}`;
    }
    out.next = [...capacity.idle.map((i) => i.tell), ...capacity.next, ...out.next, ...capacity.stale.filter((s) => !own(s)).map((s) => s.retry)];
    if (explicit && hasCandidates(out.subscriptions)) out.next.push(doNext("Start from subscriptions.advised, the account the user's settings put first for this level. When you changed the level after a dispatch, give this account in launch's --subscription, its row's your_choice (<model> @ <effort>) in --model and --effort when it has one, and the changed level in --account-why when it is another account than the dispatch advised, and keep the original dispatch advice for launch and record"));
    out.headline = reader ? reading?.ok ? `routr: ${reader.label}, ${reader.used(reading)}, read now${!out.subscriptions.ranked.length ? `; ${out.subscriptions.note}` : ""}` : `routr: no fresh ${reader.label} reading (${reading?.excluded ? "not signed in" : usageFailure(reading?.code).code})`
      : `routr: ${out.subscriptions.note.replace(/\.$/, "")}${out.unavailable.length ? `; ${count(out.unavailable.length, "reading")} unavailable` : ""}${name ? "" : idleHeadline(capacity.idle)}`;
  } catch {
    out.ok = false;
    const { failure, next } = capacityFailure();
    out.unavailable.push(failure); out.subscriptions = emptyRanking(failure.why);
    out.headline = "routr: no usage ranking (internal_error)";
    out.next.push(next);
  }
  return answer(out);
}

export const usageCommand = (words: string[], config: Config, given: Given = {}, opts: Options = {}) => words.includes("--background") ? usageCommandBody(words, config, given, opts) : commandTrace("usage", () => ({ config, ...opts, explicitLevel: words.includes("--level") }), () => usageCommandBody(words, config, given, opts));

export const adviseCommand = (mode: Mode, brief: string, loaded: Loaded, given: Given = {}, opts: Options = {}) => commandTrace(mode, () => ({ config: loaded.config, ...opts }), () => adviseCommandBody(mode, brief, loaded, given, opts));
export const checkCommand = (files: Files, opts: Options = {}) => commandTrace("check", () => opts, () => checkCommandBody(files, opts));
export const recordCommand = (o: RecordFlags, subagents: (string | undefined)[] = [], config: Config | null = null, opts: Options = {}) => commandTrace("record", () => ({ config, ...opts }), () => recordCommandBody(o, subagents, config, opts));
