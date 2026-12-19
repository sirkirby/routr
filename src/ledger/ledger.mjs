// The run ledger: one JSON line per piece of work handed out: what routr advised, what the agent chose, how it turned
// out. It is how routr's questions get judged against real work instead of dedicated experiments.
// A run's row is written three times at most, each by the command that knows the fact: the launch that starts the
// worker (what was advised and chosen, and when), the command that finishes it (what routr saw of it: `observed`), and
// `routr record` (the lead's judgement: `outcome`). Each is one appended line under the run's `run_id`, and a reader
// takes the run as its lines joined (latestRuns). The advice commands stay side-effect free.
import { fallbackAdvice } from "../cli/output.mjs";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, closeSync, existsSync, fstatSync, openSync, readFileSync, readSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { effortInModel, HARNESSES } from "../harnesses/harnesses.mjs";
import { currentHarnessId } from "../harnesses/harness-ids.mjs";
import { LEVELS, questions } from "../advice/questions.mjs";
import { isProvider } from "../advice/providers.mjs";
import { DATA_DIR, ensureParent } from "../platform/state-files.mjs";
import { CHECK_RESULTS, EFFORTS, VERDICTS } from "../observability/shaped.mjs";
import { isLaunchId } from "../launch/launch-identity.mjs";
import { WORKER_NAME } from "../workers/worker-record.mjs";

// The ledger is one file per user, shared by every project on the machine. Each row is labelled with its project so
// `assess` can tell them apart: the folder name of the git repository the work happened in. A worktree counts as its
// repository (its `.git` is a file pointing back at it). Local only: `routr share` never includes it.
export const projectName = (cwd = process.cwd()) => repositoryName(cwd) ?? basename(resolve(cwd));
// The git repository a folder is in, by name (a worktree counts as its repository); null outside any repository.
export function repositoryName(cwd = process.cwd()) {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    const git = join(dir, ".git");
    if (existsSync(git)) {
      try {
        const m = readFileSync(git, "utf8").match(/^gitdir:\s*(.+?)[\\/]\.git[\\/]worktrees[\\/]/m);
        if (m) return basename(m[1]);
      } catch {} // a directory, not a file: this is the repository itself
      return basename(dir);
    }
    if (dirname(dir) === dir) return null;
  }
}

export const LEDGER_PATH = () => join(DATA_DIR(), "ledger.jsonl");

// advice = the JSON that `routr dispatch|subagent` printed. chose/outcome = what the agent did and what it verified.
const SUBAGENT_EFFORT = new RegExp(`^(.*)\\s*(?:→|->)\\s*(${EFFORTS.join("|")})\\s*$`, "i");
export function parseSubagent(s) {
  if (!s) return null;
  if (typeof s === "object") {
    const rawAdvised = s.advised ? String(s.advised).trim().toLowerCase() : null;
    const advised = LEVELS.includes(rawAdvised) ? rawAdvised : null;
    if (advised) {
      return {
        subtask: String(s.subtask ?? "").trim(),
        advised,
        model: s.model ? String(s.model).trim() : null,
        ...(s.effort ? { effort: String(s.effort).trim().toLowerCase() } : {}),
      };
    }
    return {
      subtask: String(s.raw ?? s.subtask ?? "").trim(),
      advised: null,
      model: null,
    };
  }
  const raw = String(s).trim();
  const text = raw.replace(/^SUBAGENTS:\s*/i, "").trim();
  if (!text || text.toLowerCase() === "none" || /^none\s*\(.*\)$/i.test(text)) return null;
  const m = text.match(/^(.*?)\s*(?:→|->)\s*(basic|standard|strong)\s*(?:→|->)\s*(.*)$/i);
  if (m && m[1].trim()) {
    // The fourth part is optional, so a line without it still has its model. Only a known level after the last arrow is
    // an effort: a model name can hold an arrow (`local->small`), and everything before that arrow stays the model.
    const e = m[3].match(SUBAGENT_EFFORT);
    return {
      subtask: m[1].trim(),
      advised: m[2].trim().toLowerCase(),
      model: (e ? e[1] : m[3]).trim() || null,
      ...(e ? { effort: e[2].toLowerCase() } : {}),
    };
  }
  return {
    subtask: text,
    advised: null,
    model: null,
  };
}

export function parseReportSubagents(reportText) {
  if (!reportText) return [];
  const lines = reportText.split("\n");
  const result = [];
  for (const line of lines) {
    const m = line.match(/^\s*SUBAGENTS:\s*(.*)$/i);
    if (m) {
      const parsed = parseSubagent(m[1]);
      if (parsed) result.push(parsed);
    }
  }
  return result;
}

// The ledger's key for a brief (never the brief itself). `dispatch` hashes the brief it read; `launch --advice` hashes
// the task it sends the same way, so the two can be compared.
export const briefSha = (text) => createHash("sha256").update(String(text).trim()).digest("hex").slice(0, 12);

// The effort a run actually had, when the lead wrote none, "none" or "default". Antigravity carries it in the model id,
// and a Grok Build id may (grok-4.7-high: with no flag that is the run's effort, measured 2026-12-10); otherwise, for
// a harness that takes it separately, "default" is the user's configured default_effort.
// In the maintainer's ledger (2026-09-26), 13 of 44 rows said "default", "none" or nothing, all on Cursor and
// Antigravity, and the model id gave the effort every time. `effort_from` says where it came from (local ledger and
// opted-in OpenTelemetry; not anonymous telemetry).
export function resolveEffort({ subscription, model, effort }, config = null) {
  // "none" is no effort where the harness takes none, and a level where it takes one (Codex's, Grok Build's).
  const kind = config?.subscriptions?.[subscription]?.harness ?? subscription, h = HARNESSES[kind], blank = effort == null || effort === "" || /^default$/i.test(effort);
  // Where a harness takes an effort and its ids may end in one (Grok Build), the ending is the effort it runs at.
  if (h && (h.effortInId || blank || (!h.effort && /^none$/i.test(effort)))) { const carried = effortInModel(kind, model); if (carried) return { effort: carried, effort_from: "model id" }; }
  const configured = config?.subscriptions?.[subscription]?.default_effort;
  if (h?.effort && blank && configured) return { effort: configured, effort_from: "config default" };
  return { effort: effort ?? null, effort_from: "given" };
}

// What board, top and dash may show of a row. A level is one of the three. A string is shown only up to a short
// length (a work type is shorter than a model id). A boolean or a finite number stays; anything else, including an
// object or a list where a scalar belongs, is null. Facts keep a short name and a finite number. Record does not use
// this for the choice: a model is stored as it was given, and a revision compares that.
const TEXT = 128, SHORT = 32;
const FACT_NAME = /^[a-z][a-z_]{0,31}$/;
const asText = (v, max) => (typeof v === "string" ? v.slice(0, max) : null);
const asLevel = (v) => (LEVELS.includes(v) ? v : null);
const asBool = (v) => (typeof v === "boolean" ? v : null);
function asBetween(v) {
  return Array.isArray(v) && v.length > 0 && v.length <= 2 && v.every((l) => LEVELS.includes(l)) ? [...v] : null;
}
function asFacts(f) {
  if (!f || typeof f !== "object" || Array.isArray(f)) return {};
  return Object.fromEntries(Object.entries(f).filter(([k, p]) => FACT_NAME.test(k) && typeof p === "number" && Number.isFinite(p)));
}
// The ledger's `advised` and `chose`, field by field. Null when the row has none. A good row keeps its names and values.
export function projectAdvised(a) {
  if (!a || typeof a !== "object" || Array.isArray(a)) return null;
  return { level: asLevel(a.level), sure: asBool(a.sure), between: asBetween(a.between), work_type: asText(a.work_type, SHORT),
    high_risk: asBool(a.high_risk), fallback: asBool(a.fallback), facts: asFacts(a.facts) };
}
export function projectChose(c) {
  if (!c || typeof c !== "object" || Array.isArray(c)) return null;
  return { subscription: asText(c.subscription, TEXT), model: asText(c.model, TEXT), effort: asText(c.effort, TEXT),
    effort_from: asText(c.effort_from, TEXT), level: asLevel(c.level) };
}

export const OUTCOME_CAUSES = ["execution", "brief", "scope", "review", "launch", "unknown"];
// A cause detail is the lead's own short tag for what kind of extra work it was (copied-existing-code): routr keeps no
// taxonomy of them, it only counts them. A slug, so the same words group together. Local only, like a note.
export const CAUSE_DETAIL = /^[a-z0-9]+(?:-[a-z0-9]+)*$/, CAUSE_DETAIL_MAX = 40;
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export class RunIdError extends Error {}
// The advice's reading as a row keeps it, from saved advice.
const advisedFrom = (advice) => projectAdvised({ level: advice.level, sure: advice.sure, between: advice.between ?? null,
  work_type: typeof advice.work_type === "string" && advice.work_type.length <= SHORT ? advice.work_type : null,
  high_risk: advice.high_risk, fallback: fallbackAdvice(advice),
  facts: Object.fromEntries(Object.entries(advice.facts ?? {}).flatMap(([k, f]) => (Number.isFinite(f?.p) ? [[k, f.p]] : []))) });
export function toEntry(advice, { subscription, model, effort, level, verdict, check, seconds, attempts, causes, cause_details, run_id, note, subagents, project, launch_id }, config = null) {
  if (launch_id != null && !isLaunchId(launch_id)) throw new Error("--launch takes the launch_id field from launch's answer (its record template carries it)");
  if (level != null && !LEVELS.includes(level)) throw new Error(`--level takes ${LEVELS.join("|")}`);
  if (run_id != null && !RUN_ID.test(run_id)) throw new RunIdError("--run-id takes the run_id field from record's earlier output, not id; it must name an existing run in this ledger");
  if (attempts != null && (!/^[1-9]\d*$/.test(String(attempts)) || !Number.isSafeInteger(+attempts))) throw new Error("--attempts must be a positive whole number; omit it when unknown");
  if (seconds != null && (String(seconds).trim() === "" || !Number.isFinite(+seconds) || +seconds < 0)) throw new Error("--seconds must be a nonnegative duration; omit it when unknown");
  if (causes != null && (!Array.isArray(causes) || causes.some((c) => ![...OUTCOME_CAUSES, "none"].includes(c)) || (causes.includes("none") && causes.length !== 1))) throw new Error(`--cause takes ${OUTCOME_CAUSES.join("|")}|none; none must be used alone`);
  if (cause_details?.length) {
    if (!Array.isArray(cause_details) || cause_details.some((d) => typeof d !== "string" || d.length > CAUSE_DETAIL_MAX || !CAUSE_DETAIL.test(d)))
      throw new Error(`--cause-detail takes a short tag in your own words: lowercase letters, digits and hyphens, at most ${CAUSE_DETAIL_MAX} characters (copied-existing-code)`);
    if (!causes?.length || causes.includes("none")) throw new Error("--cause-detail describes extra work: give it with a --cause other than none");
  }
  return {
    ts: new Date().toISOString(), run_id: run_id ?? randomUUID(), launch_id: launch_id ?? null, project: project ?? projectName(), id: advice.id, asked_at: advice.ts, mode: advice.mode, question_set: advice.question_set,
    // The decision model that answered and its provider: a new model is compared on real work. A row written before
    // providers existed has `jev_model` instead, read as TypeSafe's (decisionOf).
    ...decisionOf(advice), // Advice saved by an older routr carries jev_model: read as TypeSafe's
    brief_sha: advice.brief_sha, brief_chars: advice.brief_chars, // never the brief itself: briefs can be private
    // A value that is not its field's shape is null, never the object an advice file put there.
    advised: advisedFrom(advice),
    headroom: Object.fromEntries((advice.subscriptions?.ranked ?? []).map((r) => [r.subscription, { usable: r.usable, usage: r.usage }])),
    // The choice is stored as record validated it. The display cap is projectChose, on the way out only.
    chose: { subscription: subscription ?? null, model: model ?? null, ...resolveEffort({ subscription, model, effort }, config), level: LEVELS.includes(level) ? level : asLevel(advice.level) },
    outcome: { verdict: verdict ?? "unknown", check: check ?? "none", seconds: seconds == null ? null : +seconds, attempts: attempts == null ? null : +attempts, causes: causes?.length ? [...new Set(causes)].filter((c) => c !== "none") : null,
      cause_details: cause_details?.length ? [...new Set(cause_details)] : null,
      ...(run_id && note === undefined ? {} : { note: note ?? null }) },
    ...(run_id && subagents === undefined ? {} : { subagents: (subagents ?? []).map(parseSubagent).filter(Boolean) }),
  };
}

export function append(entry, path = LEDGER_PATH(), { revision = false } = {}) {
  if (revision) {
    const prior = latestRuns(read(path)).find((e) => e.run_id === entry.run_id);
    if (!prior) throw new RunIdError("--run-id was not found in this ledger; use the run_id field from record's earlier output, not id; omit it for a new worker run");
    const adviceChanged = ["id", "brief_sha"].filter((k) => prior[k] !== entry[k]);
    if (adviceChanged.length) throw new Error(`--run-id requires the original advice (different ${adviceChanged.join(", ")}); omit it for a new run`);
    if (prior.project !== entry.project) throw new Error("--run-id has a different project; use the original project or omit it for a new run");
    // A run's launch never changes: kept when not given, refused when given as another.
    if (entry.launch_id && (prior.launch_id ?? null) !== entry.launch_id) throw new Error(prior.launch_id ? "--run-id has a different --launch; use the original launch or omit --launch" : "--run-id names a run recorded without --launch: a revision keeps that; omit --launch");
    entry = { ...entry, launch_id: entry.launch_id ?? prior.launch_id ?? null };
    const changed = ["subscription", "model", "effort", "level"].filter((k) => prior.chose?.[k] !== entry.chose?.[k]);
    if (changed.length) throw new Error(`--run-id has a different ${changed.join(", ")}; use the original worker choice or omit it for a new run`);
    // Outcome revisions keep stable choice evidence unless the caller explicitly replaces it.
    entry = { ...entry, subagents: entry.subagents ?? prior.subagents ?? [],
      outcome: { ...entry.outcome, note: entry.outcome.note === undefined ? prior.outcome?.note ?? null : entry.outcome.note } };
  }
  ensureParent(path); appendFileSync(path, lineStart(path) + JSON.stringify(entry) + "\n");
  return entry; // as written: a revision's kept note, subagents and launch included
}

export function read(path = LEDGER_PATH()) {
  let text;
  try { text = readFileSync(path, "utf8"); } catch (e) { if (e.code === "ENOENT") return []; throw e; }
  // A line that is not a JSON object (`null`, a number, a list: a hand edit) is skipped like one that does not parse:
  // every reader takes a row's fields, and one such line stopped `board` with a TypeError.
  return text.split("\n").filter(Boolean).flatMap((l) => { try { const v = JSON.parse(l); return isObject(v) ? [readRow(v)] : []; } catch { return []; } });
}

// Launch and judgement rows name the subscription in the choice and key their headroom by subscription.
// Closing lines carry neither. Keep a current key's reading if an older key is present too.
function readRow(row) {
  if (isObject(row.chose) && Object.hasOwn(row.chose, "subscription")) row.chose.subscription = currentHarnessId(row.chose.subscription);
  if (isObject(row.headroom)) row.headroom = Object.fromEntries(Object.entries(row.headroom).flatMap(([name, value]) => {
    const id = currentHarnessId(name);
    return id !== name && Object.hasOwn(row.headroom, id) ? [] : [[id, value]];
  }));
  return row;
}

const MIN = 5; // below this many runs a rate is an anecdote, and the report says so
const good = (e) => e.outcome?.verdict === "done" && e.outcome.check === "pass";
// A row's causes as a list, whatever a hand edit left there.
const causesOf = (e) => (Array.isArray(e?.outcome?.causes) ? e.outcome.causes : []);
export const firstTime = (e) => good(e) && e.outcome.attempts === 1 && Array.isArray(e.outcome.causes) && !e.outcome.causes.length;
const idx = (l) => LEVELS.indexOf(l);
const few = (n) => (n < MIN ? "   (too few to read)" : "");

// Only explicit run identities join revisions. Advice ids and brief hashes can be shared by different workers.
// A run is its lines joined, and each kind of line owns its own part, so no line can undo another's by having been
// written from an older reading of the run:
//   the launch's line: a whole row (what was advised and chosen), `observed` with the launch time, no judgement;
//   the closing line: `observed` alone (isClosing): what routr saw of the run, written once, when its folder went;
//   a judgement: a whole row with `outcome` and never `observed`: the lead's parts.
// What routr saw is the launch's line until a closing line says how the run went; the judgement, the level settled on,
// the subagents and the run's `ts` are the latest judgement's. A row from before launches wrote rows is a judgement, and
// a revision of it replaces it whole, as it always did. A closing line is used only for a run that is there before it
// in the file and only when it says how the run ended: a damaged one changes nothing.
export function latestRuns(entries) { return joined(entries).runs; }
// The lines of `entries` the join used, in file order: what a reader that takes a run's lines one by one (what was sent
// under each judgement's key, when a run was first judged) reads, so it never takes a line the join left out.
export function ownLines(entries) { return joined(entries).lines; }
function joined(entries) {
  const runs = [], lines = [], positions = new Map();
  for (const e of entries) {
    if (!isObject(e)) continue; // not a row (the ledger's reader drops such a line; a caller's own list may hold one)
    const known = RUN_ID.test(e.run_id ?? "") && positions.has(e.run_id), run = known ? runs[positions.get(e.run_id)] : null;
    if (isClosing(e)) { if (known && closes(e, run)) { runs[positions.get(e.run_id)] = joinRun(run, e); lines.push(e); } continue; }
    // A run belongs to one launch (or to none, when recorded without one): a whole row under its id that names another
    // is not that run's line (no command writes one) and is left out.
    if (known && (e.launch_id ?? null) !== (run.launch_id ?? null)) continue;
    if (known) runs[positions.get(e.run_id)] = joinRun(run, e);
    else { if (RUN_ID.test(e.run_id ?? "")) positions.set(e.run_id, runs.length); runs.push(e); }
    lines.push(e);
  }
  return { runs, lines };
}
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isClosing = (e) => isObject(e.observed) && !Object.hasOwn(e, "chose") && !Object.hasOwn(e, "outcome");
// A closing line that can close this run: its launch's, saying how and when it ended, for a run not yet closed. A run
// is closed once: a second closing line (none is written) changes nothing.
const closes = (line, run) => line.launch_id === run.launch_id && RUN_ENDS.includes(line.observed.end) && Number.isFinite(Date.parse(line.observed.ended_at)) && !run.observed?.ended_at;
function joinRun(earlier, later) {
  const closing = isClosing(later);
  const lead = closing ? earlier : isJudged(later) || !isJudged(earlier) ? later : earlier;
  const chose = closing ? earlier.chose : later.chose ?? earlier.chose;
  // What routr saw is the later launch or closing line's, but when and where the run was launched is its launch's to
  // say: a closing line cannot lose it.
  // Only a closing line adds to it: the launch's line repeated (no command writes it twice) cannot reopen a closed run.
  const seen = (closing || !isObject(earlier.observed)) && !isJudged(later) && isObject(later.observed) ? later.observed : null, was = isObject(earlier.observed) ? earlier.observed : {};
  const observed = seen ? { ...seen, backend: was.backend ?? seen.backend ?? null, name: was.name ?? seen.name ?? null, launched_at: was.launched_at ?? seen.launched_at ?? null, ...(was.takes_over ?? seen.takes_over ? { takes_over: was.takes_over ?? seen.takes_over } : {}), ...(was.account ?? seen.account ? { account: was.account ?? seen.account } : {}), ...(was.followed === true || seen.followed === true ? { followed: true } : {}) } : earlier.observed;
  const run = { ...earlier, ...(closing ? {} : later), ts: lead.ts, outcome: lead.outcome ?? null,
    ...(isObject(chose) ? { chose: { ...chose, level: lead.chose?.level ?? null } } : {}),
    ...(lead.subagents !== undefined ? { subagents: lead.subagents } : {}) };
  if (isObject(observed)) run.observed = observed; else delete run.observed;
  return run;
}

// ---- a run's row, from launch to judgement --------------------------------------------------------------------------
// Judged: the lead has recorded how it went. A row from before launches wrote rows is always judged.
export const isJudged = (e) => isObject(e?.outcome);
// The runs reports count rates over (assess, dash, top, telemetry): each run once, judged. `unjudged` is how many runs
// in `entries` have no judgement yet, which a report says beside its rates.
export const judgedRuns = (entries) => latestRuns(entries).filter(isJudged);
// A run a launch opened: its launch's whole row is there (a closing line alone, or a damaged object, is no run).
// Awaiting judgement (awaitsJudgement): such a run, with a task (hadTask), that has no judgement. A worker left ready
// with no task has nothing to judge.
export const isLaunchRun = (e) => RUN_ID.test(e?.run_id ?? "") && isLaunchId(e.launch_id) && isObject(e.chose) && isObject(e.observed) && Number.isFinite(Date.parse(e.observed.launched_at));
export const awaitsJudgement = (e) => !isJudged(e) && isLaunchRun(e) && hadTask(e);
export const unjudgedRuns = (entries) => latestRuns(entries).filter(awaitsJudgement);
// A row's project as a report may show it: a repository's folder name, never a path.
export const projectLabel = (v) => shaped(v, PROJECT);
// The run a launch started: its lines joined, or null. A launch has one run.
// A run its launch opened, or a whole judgement recorded with `--launch` when there was no such row (the full form);
// never a line that is neither.
export const runOfLaunch = (entries, launchId) => (isLaunchId(launchId)
  ? latestRuns(entries).find((e) => e.launch_id === launchId && (isLaunchRun(e) || (isJudged(e) && isObject(e.chose)))) ?? null : null);

// What a launch's row may hold of the launch, checked field by field: a field that
// is not its shape is null, never passed on. No task, no path, no note.
export const SUBSCRIPTION = /^[a-z][a-z0-9_-]{0,31}$/;
const WORD = /^[A-Za-z0-9][A-Za-z0-9._:@\/+-]{0,127}$/; // a model id or effort word as a harness takes it
const PROJECT = /^[^\\/\x00-\x1f\x7f]{1,128}$/;         // a repository's folder name: one path segment, printable
const ADVICE_ID = /^[a-f0-9]{8}$/, BRIEF_SHA = /^[a-f0-9]{12}$/, QUESTION_SET = /^[a-z]\d{1,8}$/;
const USAGE = ["given", "live", "metered", "unknown"];
// A model id or effort word, and never a path or an address: WORD cannot start with a slash, a tilde or a dot, and a
// colon followed by a slash (a drive letter's path, a file or web address) or a step up a folder (`..`) is refused
// here. A model id's own colon (`clef-flash:9b-q8_0`) is followed by neither. What is left that a path could still
// look like is a plain id with slashes, which some harnesses' model ids are: that cannot be told apart by its shape.
const word = (v) => (typeof v === "string" && WORD.test(v) && !/:[\\/]|\.\./.test(v) ? v : null);
export const RUN_BACKENDS = Object.freeze(["pane", "terminal", "headless"]);
export const RUN_ENDS = Object.freeze(["cleaned_up", "stopped", "lost"]);
// A work type the questions name, and where an effort came from, as a launch's row may hold them.
const knownWorkType = (v) => (typeof v === "string" && Object.hasOwn(questions.work_type.criteria, v) ? v : null);
const EFFORT_FROM = ["given", "model id"];
const effortOf = (r) => (r.effort == null || r.effort_from === "config default" ? { effort: null, effort_from: null } : { effort: r.effort, effort_from: r.effort_from });
// The room each account showed, as a row keeps it: an account's name, a number or null, and how it was read.
const headroomOf = (pairs) => Object.fromEntries(pairs.flatMap(([n, r]) => {
  const name = shaped(n, SUBSCRIPTION);
  return name && isObject(r) ? [[name, { usable: Number.isFinite(r.usable) ? r.usable : null, usage: USAGE.includes(r.usage) ? r.usage : null }]] : [];
}));
const shaped = (v, re) => (typeof v === "string" && re.test(v) ? v : null);
const isoTime = (v) => { const t = typeof v === "string" ? Date.parse(v) : typeof v === "number" ? v : NaN; return Number.isFinite(t) ? new Date(t).toISOString() : null; };
const OBSERVED_MAX = 200; // sends and turns kept for one run; a longer list is cut and says so

// What a message to a worker is, which its lead says (`routr send --kind`): `fix`, work that came back short going back
// to be put right, or `other` (an answer, a question, a check asked for). Only the lead can tell them apart: on one
// ledger 7 of the 19 runs that took three or more messages were reviewers asked to look again (2026-12-17).
export const SEND_KINDS = Object.freeze(["fix", "other"]);
// What the lead takes a repeated fix to be, at the checkpoint (`routr send --call`): a flaw in the design underneath, an
// edge case hardly anyone will meet, or a real new defect. The lead's word, never routr's.
export const FIX_CALLS = Object.freeze(["design", "edge-case", "defect"]);
export const FIX_CHECKPOINT = 3; // the fix from which `routr send` asks for a call and a reason first
export const WHY_MAX = 500; // characters of the reason beside it, which is one line
export const whyOf = (v) => { const s = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : ""; return s && s.length <= WHY_MAX ? s : null; };
// One fix as a note or a row keeps it: its time, and the lead's call and reason when it gave them.
const fixOf = (f) => { const at = isoTime(f?.at), why = whyOf(f?.why); return at ? [{ at, ...(FIX_CALLS.includes(f.call) ? { call: f.call } : {}), ...(why ? { why } : {}) }] : []; };
// How many fixes a piece of work was sent, as every command and row says it: those routr knows of, the lead's calls on
// them in order, and whether that is `all` of them. What routr could not count never hides what it did count.
const fixCount = (v) => (isObject(v) && whole(v.count) ? { count: v.count, calls: (Array.isArray(v.calls) ? v.calls : []).filter((c) => FIX_CALLS.includes(c)), all: v.all === true } : { count: 0, calls: [], all: false });
// The account a launch ran on when the advice gave another of the same harness: both names, and the lead's reason when it
// gave one (`launch --account-why`), its own text: local, like a note.
export const accountChange = (v) => {
  const advised = shaped(v?.advised, SUBSCRIPTION), chosen = shaped(v?.chosen, SUBSCRIPTION);
  return advised && chosen && advised !== chosen ? { advised, chosen, why: whyOf(v.why) } : null;
};
export const takesOver = (v) => (isObject(v) && isLaunchId(v.launch_id) ? { launch_id: v.launch_id, fixes: fixCount(v.fixes) } : null);
// `fixes`: this run's own, as notes or a row list them (an entry that cannot be read is one routr could not count).
// `over`: the work it took over. `all`: whether the list is whole.
export function countFixes(fixes, over, all = true) {
  const known = fixes.flatMap(fixOf), before = over ? takesOver(over)?.fixes ?? fixCount(null) : { count: 0, calls: [], all: true };
  return { count: before.count + known.length, calls: [...before.calls, ...known.flatMap((f) => (f.call ? [f.call] : []))], all: all && before.all && known.length === fixes.length };
}

// What routr saw of a run, as the row keeps it. Times are ISO strings; a value routr did not see is null or absent,
// never zero and never estimated.
//   backend, name: where the worker ran, and its name.
//   launched_at: when its launch handed over the task (or left it ready).
//   sends: when each later message was delivered through routr (`routr send`), oldest first. Rounds are 1 + its length.
//   fixes: the sends that were fixes, oldest first: `at`, and the lead's `call` and `why` when it gave them (its own
//     text: local, like a note). Absent in a row an earlier routr closed.
//   unsaid: true when a send does not say what it was (an earlier routr noted it), so there may be more fixes.
//   takes_over: the launch whose work this run took over, as its lead said (`launch --takes-over`), and the fixes that
//     work had been sent by then (countFixes).
//   account: the account the advice gave and the one the run was launched on, when they differ (accountChange).
//   turns: each turn's end, oldest first: `at`, and `by`: "holder" when the worker's own holder wrote the time (a
//     headless worker: exact), "seen" when it is the moment a routr command first found the worker idle (a tab or a
//     pane: an upper bound). `outside: true` for a turn routr did not start (something typed into a pane).
//   ended_at, end: when and how the run finished (RUN_ENDS); null while it has not, or when routr did not see it.
//   truncated: true when sends or turns were cut at OBSERVED_MAX.
//   unread: true when the run folder's notes were there and could not be read, or held a damaged line, as the run was closed.
//   followed: true when the worker has a run folder routr notes in (every worker with a record). Without one, routr
//     delivers it no later message, so the launch's line is all there is to see.
// Rounds as the lead judged are `outcome.attempts`; rounds of the whole run are roundsOf, from a closed row.
// What the harness said the run used (used.mjs), as a row keeps it: `{ covers, counts }`, each count whole numbers by
// kind with the model the harness named (or null), or `{ missing }` with why there is none. Anything else is no entry.
// What a count covers. `session`: the harness's total for the session (Claude Code: every model call, its subagents'
// and the harness's own included; Grok Build: its total by model, which held the one subagent call measured). `thread`:
// the worker's own thread; a subagent's thread is not in it (Codex; Antigravity, whose word is conversation).
export const USED_COVERS = Object.freeze(["session", "thread"]);
// Why a run has no count:
//   no_reader: routr has no read for its harness. no_session: routr holds no session id it can prove is this worker's
//   (a pane worker's is proved against herdr's report at cleanup, backend-pane-worker.mjs).
//   signed_out: its harness is not signed in now, so it is not asked. shadowed: a command of the person's own stands
//   in for Claude Code's `/usage`, so it is not asked (it would run a turn). no_answer: the harness did not answer in
//   time, or could not be started. refused: it answered, and not with this session (one it does not know, one another
//   process still writes, an error). no_count: it answered for the session and gave no count (Claude Code restores a
//   total only once the session's harness has ended; an Antigravity worker had a turn that ended with no usage).
//   invalid: what it gave is not whole numbers in the shape measured.
export const USED_MISSING = Object.freeze(["no_reader", "no_session", "signed_out", "shadowed", "no_answer", "refused", "no_count", "invalid"]);
// The kinds, as routr's OpenTelemetry attributes already name them: `input` is all input, `cache_read` and
// `cache_write` the parts of it a cache served or stored; `output` is all output, `reasoning` the part of it spent
// reasoning. A kind the harness did not give is absent.
export const USED_KINDS = Object.freeze(["input", "cache_read", "cache_write", "output", "reasoning"]);
const USED_MAX = 64; // counts a row keeps: one a model
const whole = (v) => Number.isSafeInteger(v) && v >= 0;
// A model's name as a count keeps it: letters, digits, dots, hyphens, underscores and `@`, nothing a path or a drive
// could be written with, or null. The one rule for the read, the row and anything that prints a count.
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,127}$/;
export const modelName = (v) => (typeof v === "string" && MODEL_NAME.test(v) && !v.includes("..") ? v : null);
export function usedOf(u) {
  if (!isObject(u)) return null;
  if (USED_MISSING.includes(u.missing)) return { missing: u.missing };
  if (!USED_COVERS.includes(u.covers) || !Array.isArray(u.counts) || !u.counts.length || u.counts.length > USED_MAX) return null;
  const counts = [];
  for (const c of u.counts) {
    if (!isObject(c) || !whole(c.input) || !whole(c.output)) return null;
    if (USED_KINDS.some((k) => c[k] !== undefined && !whole(c[k]))) return null;
    // The parts are parts: a cache's share is within the input, reasoning within the output.
    if ((c.cache_read ?? 0) + (c.cache_write ?? 0) > c.input || (c.reasoning ?? 0) > c.output) return null;
    counts.push({ model: modelName(c.model), ...Object.fromEntries(USED_KINDS.filter((k) => c[k] !== undefined).map((k) => [k, c[k]])) });
  }
  return { covers: u.covers, counts };
}
export function observedOf(o) {
  if (!isObject(o)) return null;
  const sends = (Array.isArray(o.sends) ? o.sends : []).map(isoTime).filter(Boolean);
  const turns = (Array.isArray(o.turns) ? o.turns : []).flatMap((t) => { const at = isoTime(t?.at); return at ? [{ at, by: t.by === "holder" ? "holder" : "seen", ...(t.outside === true ? { outside: true } : {}) }] : []; });
  const end = RUN_ENDS.includes(o.end) ? o.end : null, fixes = Array.isArray(o.fixes) ? o.fixes.flatMap(fixOf) : null, over = takesOver(o.takes_over), account = accountChange(o.account);
  return { backend: RUN_BACKENDS.includes(o.backend) ? o.backend : null, name: shaped(o.name, WORKER_NAME), launched_at: isoTime(o.launched_at),
    sends: sends.slice(0, OBSERVED_MAX), ...(fixes ? { fixes: fixes.slice(0, OBSERVED_MAX) } : {}), ...(over ? { takes_over: over } : {}), ...(account ? { account } : {}), turns: turns.slice(0, OBSERVED_MAX), ended_at: end ? isoTime(o.ended_at) : null, end,
    ...(sends.length > OBSERVED_MAX || turns.length > OBSERVED_MAX || o.truncated === true ? { truncated: true } : {}),
    ...(o.unread === true ? { unread: true } : {}), ...(o.unsaid === true ? { unsaid: true } : {}), ...(o.followed === true ? { followed: true } : {}),
    ...(usedOf(o.used) ? { used: usedOf(o.used) } : {}) };
}
// Read from a run's row: how many rounds routr saw (the task, then each message it delivered). Null when the row holds
// no observation, or when its lists were cut at their bound or its notes could not be read: the count is then not known.
export const roundsOf = (e) => (isObject(e?.observed) && e.observed.launched_at && e.observed.truncated !== true && e.observed.unread !== true ? taskRounds(e) + (e.observed.sends?.length ?? 0) : null);
// The fixes a run's work was sent, with those of the work it took over (countFixes), from its row. Not `all` when the row
// cannot say: before the run is closed (observed.mjs reads its folder then), a send that does not say what it was,
// notes that could not be read, or a list cut at its bound.
export function fixesOf(e) {
  const o = isObject(e?.observed) ? e.observed : {}, listed = Array.isArray(o.fixes), sends = Array.isArray(o.sends) ? o.sends.length : null;
  const all = Boolean(o.launched_at) && (Boolean(o.ended_at) || o.followed !== true) && o.unread !== true && o.unsaid !== true && (listed ? o.truncated !== true || o.fixes.length < OBSERVED_MAX : sends === 0);
  return countFixes(listed ? o.fixes : [], o.takes_over, all);
}
// The task is the first round, for a launch that had one: its row holds the advice's reading (`advised`), which a
// launch has exactly when it was given a task. A worker left ready was handed none.
export const hadTask = (e) => isObject(e?.advised);
export const taskRounds = (e) => (hadTask(e) ? 1 : 0);

// The row a launch writes: what was advised (null for a launch with no task, which has no advice) and what was chosen,
// with no judgement yet. The level chosen is the lead's to say when it records; until then it is null.
export function launchEntry(advice, { launch_id, project, subscription, model, effort, backend, name, takes_over, account, followed = false, at = Date.now() }, config = null) {
  if (!isLaunchId(launch_id)) throw new Error("a launch's row needs its launch_id");
  const a = isObject(advice) ? advice : null, sub = shaped(subscription, SUBSCRIPTION), m = word(model), e = word(effort);
  const { provider, decision_model } = decisionOf(a ?? {});
  const headroom = headroomOf(Array.isArray(a?.subscriptions?.ranked) ? a.subscriptions.ranked.map((r) => [r?.subscription, r]) : []);
  return {
    ts: new Date().toISOString(), run_id: randomUUID(), launch_id, project: shaped(project, PROJECT),
    id: shaped(a?.id, ADVICE_ID), asked_at: isoTime(typeof a?.ts === "string" ? a.ts : null),
    mode: a?.mode === "dispatch" ? a.mode : null, question_set: shaped(a?.question_set, QUESTION_SET),
    provider: isProvider(provider) ? provider : null, decision_model: word(decision_model),
    brief_sha: shaped(a?.brief_sha, BRIEF_SHA), brief_chars: Number.isSafeInteger(a?.brief_chars) && a.brief_chars >= 0 ? a.brief_chars : null,
    advised: a ? advisedFrom({ ...a, work_type: knownWorkType(a.work_type) }) : null,
    headroom,
    // An adopted pane's agent kept its own model and effort, which launch cannot know: both null then.
    // The effort is the one launch passed, or the one its model id carries. With neither, what the harness ran at is
    // its own to know: null, never the user's everyday default, which launch did not pass.
    chose: { subscription: sub, model: m, ...effortOf(resolveEffort({ subscription: sub, model: m, effort: e }, config)), level: null },
    outcome: null,
    observed: observedOf({ backend, name, launched_at: at, takes_over, account, followed }),
  };
}

// The closing line: what routr saw, and nothing else of the run (isClosing). It copies no field of the row it closes
// but when and where the run was launched, so it can neither repeat what a hand edit put there nor stand in for a
// judgement.
export function closeEntry(prior, observed) {
  const was = isObject(prior.observed) ? prior.observed : {};
  return { ts: new Date().toISOString(), run_id: prior.run_id, launch_id: prior.launch_id,
    observed: observedOf({ ...observed, backend: was.backend, name: was.name, launched_at: was.launched_at, takes_over: was.takes_over, account: was.account, followed: was.followed }) };
}

// The line `routr record` writes for a run its launch started: the lead's judgement, as a whole row a reader can take
// by itself (what was advised and chosen, from the launch's line, field by field), and never `observed`: what routr saw
// is the closing line's to say. What routr counted stands in for what the lead does not give: attempts are the rounds
// routr saw (`rounds`: as counted now, from the worker's run folder while it is still there, since the row has them
// only once the run is finished; null when they could not be read), and seconds run from the launch to this record (the
// handoff through the lead's own check). The count is the judgement's: the rounds when the lead judged. A message sent
// afterwards is in the closed row's `observed`, and in the judgement only when the lead revises it. A level not given
// is the advised one, as before.
const scalar = (v) => (typeof v === "string" || (typeof v === "number" && Number.isFinite(v)) ? v : null);
export function judgeEntry(prior, { level, verdict, check, seconds, attempts, causes, cause_details, note, subagents, rounds }) {
  if (verdict != null && !VERDICTS.includes(verdict)) throw new Error(`--verdict takes ${VERDICTS.join("|")}`);
  if (check != null && !CHECK_RESULTS.includes(check)) throw new Error(`--check takes ${CHECK_RESULTS.join("|")}`);
  if (level != null && !LEVELS.includes(level)) throw new Error(`--level takes ${LEVELS.join("|")}`);
  const full = toEntry({ id: prior.id, ts: prior.asked_at }, { verdict, check, seconds, attempts, causes, cause_details, note, subagents, run_id: prior.run_id, launch_id: prior.launch_id, project: prior.project });
  const elapsed = Date.parse(full.ts) - Date.parse(prior.observed?.launched_at);
  // A count of none is not a count of attempts: a worker handed no task has made none, and that is unknown, not 0.
  const seen = rounds === undefined ? roundsOf(prior) : rounds, counted = Number.isSafeInteger(seen) && seen > 0 ? seen : null;
  // A revision that gives no count keeps one the lead gave before (it is the lead's until the lead changes it), and
  // the count of a judgement routr has nothing to count for (a whole row recorded with the full form). Otherwise it
  // counts again, as of now.
  const was = isObject(prior.outcome) ? prior.outcome : null;
  const kept = was && was.attempts != null && (was.attempts_from === "given" || !isObject(prior.observed)) ? { attempts: was.attempts, from: was.attempts_from ?? null } : null;
  const c = isObject(prior.chose) ? prior.chose : {};
  // A launch's row is copied through the checks its launch wrote it with, so nothing a hand edit put there (a path, an
  // address) reaches a new line. A whole judgement recorded with the full form keeps its fields as that form stored them.
  const own = isLaunchRun(prior), idText = (v, re) => (own ? shaped(v, re) : scalar(v)), idWord = (v) => (own ? word(v) : scalar(v));
  return {
    ts: full.ts, run_id: prior.run_id, launch_id: prior.launch_id, project: idText(prior.project, PROJECT), id: idText(prior.id, ADVICE_ID), asked_at: own ? isoTime(typeof prior.asked_at === "string" ? prior.asked_at : null) : scalar(prior.asked_at),
    mode: own ? (prior.mode === "dispatch" ? prior.mode : null) : scalar(prior.mode), question_set: idText(prior.question_set, QUESTION_SET),
    provider: own ? (isProvider(prior.provider) ? prior.provider : null) : scalar(prior.provider), decision_model: idWord(prior.decision_model),
    brief_sha: idText(prior.brief_sha, BRIEF_SHA), brief_chars: Number.isSafeInteger(prior.brief_chars) && prior.brief_chars >= 0 ? prior.brief_chars : null,
    advised: own && isObject(prior.advised) ? projectAdvised({ ...prior.advised, work_type: knownWorkType(prior.advised.work_type) }) : projectAdvised(prior.advised),
    headroom: headroomOf(Object.entries(isObject(prior.headroom) ? prior.headroom : {})),
    chose: { subscription: idText(c.subscription, SUBSCRIPTION), model: idWord(c.model), effort: idWord(c.effort), effort_from: own ? (EFFORT_FROM.includes(c.effort_from) ? c.effort_from : null) : scalar(c.effort_from),
      level: level ?? asLevel(c.level) ?? asLevel(prior.advised?.level) },
    outcome: { ...full.outcome,
      seconds: full.outcome.seconds ?? (elapsed >= 0 ? Math.round(elapsed / 1000) : was?.seconds ?? null),
      attempts: full.outcome.attempts ?? kept?.attempts ?? counted,
      attempts_from: full.outcome.attempts != null ? "given" : kept ? kept.from : counted != null ? "counted" : null,
      note: note === undefined ? prior.outcome?.note ?? null : note ?? null },
    subagents: subagents === undefined ? prior.subagents ?? [] : full.subagents ?? [] };
}

// What starts a line appended to `path`: nothing, or a newline when the file's last line has none (a hand edit, a
// write cut short), since two rows on one line are read as neither. A file that is there and cannot be read gets the
// newline too: a blank line costs nothing, and a joined one costs two rows.
export function lineStart(path) {
  let fd;
  try {
    fd = openSync(path, "r");
    const size = fstatSync(fd).size, last = Buffer.alloc(1);
    if (!size) return "";
    readSync(fd, last, 0, 1, size - 1);
    return last[0] === 10 ? "" : "\n";
  } catch (e) { return e?.code === "ENOENT" ? "" : "\n"; } finally { if (fd !== undefined) try { closeSync(fd); } catch {} }
}
// One line appended, with no check against earlier ones: the launch's and the finishing command's. Never throws, and
// says whether it was written: routr's own writing of a row never changes what the command it rides on answers.
export function appendRow(entry, path = LEDGER_PATH()) {
  try { ensureParent(path); appendFileSync(path, lineStart(path) + JSON.stringify(entry) + "\n"); return true; } catch { return false; }
}

// How long a run's worker took to its first report: the minutes from the launch to the first turn end routr noted.
// Null when the row cannot say that a report came then:
//   no task; lists cut at their bound or notes unread; no noted turn, or one at or before the launch;
//   a first turn routr did not hand the worker (`outside`), or one a message reached first (it covers both);
//   a run not cleaned up (the notes reach the row then), or ended by a stop or a lost holder: its turn may be the stop;
//   a run the lead did not judge done or partial: a turn can end by failing, and the row does not keep how it ended.
// A turn a wait saw (`seen`) is noted when the wait looked, so the time is the latest the report can have come and
// holds the lead's gap before looking; a holder's is the turn's own end. Not told apart: a first turn that was stopped
// in a run a later message resumed, and a terminal launch's wait at a start-up question (its row is written before).
const REPORTED = ["done", "partial"];
export function firstReportMinutes(e) {
  const o = isObject(e?.observed) ? e.observed : null;
  if (!o || !hadTask(e) || !isJudged(e) || !REPORTED.includes(e.outcome.verdict) || o.end !== "cleaned_up" || o.truncated === true || o.unread === true) return null;
  const first = Array.isArray(o.turns) ? o.turns[0] : null;
  if (!isObject(first) || first.outside === true) return null;
  const from = Date.parse(o.launched_at), to = Date.parse(first.at), sent = Date.parse(Array.isArray(o.sends) ? o.sends[0] : null);
  return Number.isFinite(from) && Number.isFinite(to) && to > from && !(sent <= to) ? (to - from) / 60000 : null;
}
// The kind of work routr read for a run, when it is one of the question's kinds: what a time is stated under.
export const workTypeOf = (e) => knownWorkType(e?.advised?.work_type);
// The shortest whole number of minutes that at least `share` of the runs came back within (rounded up, so the
// statement holds of every run counted). The dash page draws its own with the same rule.
export function within(minutes, share = 0.5) {
  const v = minutes.filter(Number.isFinite).sort((a, b) => a - b);
  return v.length ? Math.max(1, Math.ceil(v[Math.ceil(share * v.length) - 1])) : null;
}
// What dispatch states of a kind of work: the first reports of this machine's launches in the last FIRST_REPORT_DAYS,
// every project, whoever the work went to, each launch once. A kind with fewer than FIRST_REPORT_RUNS of them is not
// stated: one long run would be the answer. Both are bounds on a measurement, not weights: the window keeps a
// statement from resting on runs of harnesses as they were months ago.
export const FIRST_REPORT_DAYS = 30, FIRST_REPORT_RUNS = 5;
export function firstReports(entries, { now = Date.now(), days = FIRST_REPORT_DAYS } = {}) {
  const by = new Map(), counted = new Set();
  for (const e of launchesWithin(entries, { now, days })) {
    const minutes = firstReportMinutes(e), kind = workTypeOf(e);
    if (minutes == null || !kind || counted.has(e.launch_id)) continue;
    counted.add(e.launch_id);
    if (by.has(kind)) by.get(kind).push(minutes); else by.set(kind, [minutes]);
  }
  return new Map([...by].filter(([, v]) => v.length >= FIRST_REPORT_RUNS).map(([kind, v]) => [kind, { work_type: kind, runs: v.length, days, minutes: within(v) }]));
}

// The launches of the last `days`, each once, oldest first: what the launch share counts and the board lists. A run
// counts by the time its launch wrote, never by a later line's.
export function launchesWithin(entries, { now = Date.now(), days = 7 } = {}) {
  const ms = days * 86400000;
  return latestRuns(entries).filter((e) => isLaunchId(e.launch_id) && isObject(e.observed)).map((e) => ({ e, at: Date.parse(e.observed.launched_at) }))
    .filter(({ at }) => Number.isFinite(at) && at <= now + 60000 && at >= now - ms).sort((x, y) => x.at - y.at).map(({ e }) => e);
}

// How many days back a cause detail counts as a repeat (config `cause_repeat_days`); 0 turns the reminder off.
export const REPEAT_DAYS = 7;
// A row's cause details as record would have kept them: a hand-edited row's non-list, overlong, malformed or repeated
// tags are dropped, so every reader counts the same thing.
export const causeDetailsOf = (e) => Array.isArray(e?.outcome?.cause_details)
  ? [...new Set(e.outcome.cause_details.filter((d) => typeof d === "string" && d.length <= CAUSE_DETAIL_MAX && CAUSE_DETAIL.test(d)))] : [];
const projectOf = (e) => e.project ?? "(unlabelled)";
const awaitingJudgement = (n) => `${n} ${n === 1 ? "run" : "runs"} awaiting judgement.`;

// The other runs in this entry's project, within the window, that carry one of its cause details: a second time is a
// missing rule, and record says so before the next launch. Counts runs (latest revision once), never this run.
export function causeRepeats(entries, entry, { days = REPEAT_DAYS, now = Date.now() } = {}) {
  const tags = causeDetailsOf(entry);
  if (!tags.length || !(days > 0)) return [];
  const since = now - days * 86400000, recent = judgedRuns(entries).filter((e) => e.run_id !== entry.run_id && projectOf(e) === projectOf(entry) && Date.parse(e.ts) >= since);
  return tags.map((tag) => ({ tag, runs: recent.filter((e) => causeDetailsOf(e).includes(tag)).length })).filter((r) => r.runs > 0);
}

// assess: the lead's own tags, grouped by project, with how many fell in the repeat window.
function causeDetails(entries, config) {
  const days = config?.cause_repeat_days ?? REPEAT_DAYS, since = Date.now() - days * 86400000, byProject = new Map();
  for (const e of entries) for (const tag of causeDetailsOf(e)) {
    const tags = byProject.get(projectOf(e)) ?? new Map(), c = tags.get(tag) ?? { runs: 0, recent: 0 };
    c.runs++; if (Date.parse(e.ts) >= since) c.recent++;
    tags.set(tag, c); byProject.set(projectOf(e), tags);
  }
  if (!byProject.size) return [];
  const out = ["cause details (your own tags), by project:"];
  const width = Math.max(...[...byProject.values()].flatMap((tags) => [...tags.keys()].map((t) => t.length)));
  for (const [project, tags] of [...byProject].sort((a, b) => a[0].localeCompare(b[0]))) {
    out.push(`  ${project}`);
    for (const [tag, c] of [...tags].sort((a, b) => b[1].runs - a[1].runs || a[0].localeCompare(b[0])))
      out.push(`    ${tag.padEnd(width)}  ${c.runs === 1 ? "1 run" : `${c.runs} runs`}${days > 0 ? `, ${c.recent} in the last ${days} days` : ""}`);
  }
  return out;
}

// Attempts describe activity, not the cause of trouble or comparative model quality. Keep causes explicit.
// Pure: entries (+ the user's config, when there is one) → report text.
export function assess(entries, config = null, { now = Date.now(), fixes = fixesOf } = {}) {
  const rowCount = entries.length, unjudged = unjudgedRuns(entries).length;
  // A judgement a report can read: a row with its choice (a hand-made object with an outcome alone is not one).
  entries = judgedRuns(entries).filter((e) => isObject(e.chose));
  const unjudgedLine = awaitingJudgement(unjudged);
  if (!entries.length) return `${rowCount ? "No judged runs yet." : "The ledger is empty."} Record work with \`routr record\` (see the routr skill's references/recording.md).\n${unjudgedLine}`;
  const out = [], suggestions = [];
  const delivered = entries.filter(good), corrected = (e) => causesOf(e).includes("execution");
  out.push(`${entries.length} recorded runs (${rowCount} rows) · ${delivered.length} verified accepted · ${entries.filter(firstTime).length} accepted first pass · ${entries.filter(corrected).length} execution corrections · ${entries.length - delivered.length} not verified accepted`);
  out.push(unjudgedLine);
  out.push("First pass requires done, check pass, attempts 1 and cause none. Missing attempts or causes stay unknown, and a run with no --cause counts as not recorded. Execution corrections include fixes made by the lead; review follow-ups and launch trouble are separate.");

  // One row of a table of runs: how many, how they went, and how long ago the latest started. The tables hold every
  // judged run of any age, most runs first, so without the last column a model or project the user left months ago
  // reads as today's habit (a lead chose a Codex model from its count alone, 2026-11-30). A run's time is its launch,
  // which a later judgement of it does not move; one recorded without a launch has only the time it was recorded. A
  // time ahead of now is no time, as for the launch window (launchesWithin): one such row would read as today.
  const COLUMNS = "runs  accepted  execution corrections  not verified accepted       last run";
  const startedAt = (e) => [e.observed?.launched_at, e.ts].map((t) => Date.parse(t)).find((at) => at <= now + 60000) ?? NaN;
  const ago = (g) => {
    const latest = Math.max(...g.map(startedAt).filter(Number.isFinite)), days = Math.floor((now - latest) / 86400000);
    return !Number.isFinite(latest) ? "unknown" : days <= 0 ? "today" : days === 1 ? "1 day ago" : `${days} days ago`;
  };
  const tableRow = (k, g) => `  ${k.padEnd(30)} ${String(g.length).padStart(3)}  ${String(g.filter(good).length).padStart(8)}  ${String(g.filter(corrected).length).padStart(21)}  ${String(g.filter((e) => !good(e)).length).padStart(21)}  ${ago(g).padStart(13)}${few(g.length)}`;
  // What is listed under each name, most first and equal counts in the ledger's order. A Map: a name is the user's
  // text (a project or a model can be called `constructor`, or `7`), which a plain object would meet with its own
  // properties and order. A hand edit can leave a name that is not text: it is listed as it reads.
  const grouped = (list, name) => {
    const by = new Map();
    for (const e of list) { const k = String(name(e)); if (by.has(k)) by.get(k).push(e); else by.set(k, [e]); }
    return [...by].sort((x, y) => y[1].length - x[1].length);
  };
  // Where the work went, and how it did there: this is what `hardest_work` and `default_model` are about.
  out.push(`\nwhere your work went            ${COLUMNS}`);
  for (const [k, g] of grouped(entries, (e) => `${e.chose.subscription ?? "?"} · ${e.chose.model ?? "?"}`)) out.push(tableRow(k, g));

  const projects = grouped(entries, (e) => e.project ?? "(unlabelled)");
  if (projects.length > 1) {
    out.push(`\nby project                      ${COLUMNS}`);
    for (const [pr, g] of projects) out.push(tableRow(pr, g));
  }
  out.push("\nlevel chosen   runs   verified accepted (done, check pass)");
  for (const L of LEVELS) {
    const g = entries.filter((e) => e.chose.level === L);
    if (g.length) out.push(`  ${L.padEnd(11)} ${String(g.length).padStart(4)}   ${g.filter(good).length}/${g.length}${few(g.length)}`);
  }
  out.push(`\nattempts: ${entries.filter((e) => e.outcome.attempts > 1).length} runs with multiple attempts; ${entries.filter((e) => e.outcome.attempts == null).length} unknown. Multiple attempts alone do not establish execution corrections.`);
  const sentBack = entries.map((e) => fixes(e)), calls = sentBack.flatMap((f, i) => f.calls.slice(takesOver(entries[i].observed?.takes_over)?.fixes.calls.length ?? 0)); // a call is its own run's once, not again for each that took its work over
  out.push(`fixes sent back (routr send --kind fix, with those of the work a worker took over): ${sentBack.filter((f) => f.count).length} runs with any, ${sentBack.filter((f) => f.count >= FIX_CHECKPOINT).length} with ${FIX_CHECKPOINT} or more; ${sentBack.filter((f) => !f.all).length} may have more than routr could count.`
    + (calls.length ? ` Your calls, each under the run it was made on: ${FIX_CALLS.map((c) => `${c} ${calls.filter((x) => x === c).length}`).join(", ")}.` : ""));
  // "not recorded" is apart from unknown: a lead that gave no --cause said nothing, which is not "not established".
  out.push("causes (a run may have several): " + OUTCOME_CAUSES.map((c) => `${c} ${entries.filter((e) => causesOf(e).includes(c)).length}`).join(", ")
    + `, not recorded ${entries.filter((e) => !Array.isArray(e.outcome.causes)).length}`);
  out.push(...causeDetails(entries, config));
  const advised = entries.filter((e) => isObject(e.advised));
  if (advised.length) out.push(`\nroutr was torn between two levels on ${advised.filter((e) => !e.advised.sure).length}/${advised.length}; your agents settled on a different level than advised on ${advised.filter((e) => e.chose.level !== e.advised.level).length}.`);

  out.push("\nThese outcomes are observations of different tasks, not a model comparison. Review the task and correction evidence before changing model, effort or work-level preferences.");

  const allSubagents = entries.flatMap((e) => e.subagents ?? []);
  if (allSubagents.length) {
    out.push(`\nsubagents: ${allSubagents.length} recorded (which models and efforts your workers gave their subagents, by the level routr advised)`);
    for (const L of LEVELS) {
      const at = allSubagents.filter((x) => x.advised === L);
      if (!at.length) continue;
      const counts = grouped(at, (x) => [x.model ?? "unknown", x.effort].filter(Boolean).join(" ")).map(([m, g]) => [m, g.length]);
      out.push(`  ${L}: ${counts.sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).map(([m, c]) => `${m} ${c}`).join(", ")}`);
    }
  }

  // Usage over time comes free: every dispatch recorded each subscription's usable headroom. This bears on `reserve`.
  const subs = [...new Set(entries.flatMap((e) => Object.keys(e.headroom ?? {})))];
  if (subs.length) {
    out.push("\nusable headroom, first → last recorded dispatch · lowest seen (work sent there)");
    for (const name of subs) {
      // Without a recorded number, there is no evidence for lowering a reserve.
      const seen = entries.filter((e) => e.headroom?.[name]?.usable != null), us = seen.map((e) => e.headroom[name].usable);
      if (!seen.length) { out.push(`  ${name.padEnd(8)} room unknown: no headroom number   (${entries.filter((e) => e.chose.subscription === name).length} pieces)`); continue; }
      out.push(`  ${name.padEnd(8)} ${us[0]} → ${us.at(-1)} · ${Math.min(...us)}   (${entries.filter((e) => e.chose.subscription === name).length} pieces)`);
      const atReserve = us.filter((u) => u <= 0.02).length;
      if (seen.length >= MIN && atReserve / seen.length >= 0.3)
        suggestions.push(`subscriptions.${config?.subscriptions?.[name]?.harness ?? name}.reserve: it was at its reserve in ${atReserve} of ${seen.length} dispatches, so routr kept work away from it. If you want it used more, lower the reserve.`);
    }
  }

  out.push(suggestions.length ? "\nworth a look in ~/.config/routr/config.json:\n" + suggestions.map((x) => "  - " + x).join("\n")
    : `\nNothing here argues for changing your settings yet (a suggestion needs at least ${MIN} runs behind it).`);
  out.push("\nroutr's questions are tuned on real outcomes like these. To contribute yours: `routr share` writes a file you can\nread first (no briefs, no notes, nothing identifying) and tells you where to post it. Nothing is ever sent for you.");
  return out.join("\n");
}

// For the people tuning routr's questions (the lab), not for a user's report: where does the ADVISED level look wrong?
// Nothing in this repository calls it: the private workbench imports it, so the review reads rows exactly as routr writes them.
export function levelReview(entries) {
  const unjudged = unjudgedRuns(entries).length;
  entries = judgedRuns(entries);
  const flags = [];
  // The stricter verified-acceptance rule must not turn an unchecked result into a known failure.
  const failed = (e) => e.outcome.check === "fail" || ["partial", "blocked"].includes(e.outcome.verdict);
  const evaluated = entries.filter((e) => good(e) || failed(e));
  for (const L of LEVELS) {
    const at = evaluated.filter((e) => e.chose?.level === L && e.advised?.level === L);
    const failures = at.filter(failed);
    if (at.length >= MIN && failures.length / at.length >= 0.3) flags.push(`TOO LOW?  ${L}: ${failures.length}/${at.length} pieces advised and run at ${L} explicitly failed verification or remained unfinished. Common facts: ${topFacts(failures)}`);
    const lower = evaluated.filter((e) => e.advised?.level === L && idx(e.chose?.level) >= 0 && idx(e.chose.level) < idx(L));
    if (lower.length >= MIN && lower.filter(good).length / lower.length >= 0.8) flags.push(`TOO HIGH? ${L}: agents went lower ${lower.length} times and ${lower.filter(good).length} delivered anyway.`);
    const higher = entries.filter((e) => e.advised?.level === L && idx(e.chose?.level) > idx(L));
    if (higher.length >= MIN) flags.push(`DISAGREED UP ${L}: agents went higher ${higher.length} times. Common facts: ${topFacts(higher)}`);
  }
  return [...flags, awaitingJudgement(unjudged)];
}

// `routr share`: the rows a user may choose to publish. Everything that could identify them or their work is
// left out: no ids, no brief hashes, no notes, no timestamps finer than the day, no usage numbers, and no model names
// unless they ask for them. What remains is what tuning needs: what routr read (and which decision model read it), what
// was chosen, how it turned out. The decision model is routr's instrument, not the user's work, so it identifies nothing.
export function shareRows(entries, { withModels = false } = {}) {
  return judgedRuns(entries).filter((e) => e.advised && e.chose).map((e) => ({
    v: 2, day: String(e.ts ?? "").slice(0, 10), mode: e.mode, question_set: e.question_set, ...decisionOf(e), brief_chars: e.brief_chars,
    advised: { level: e.advised.level, sure: e.advised.sure, between: e.advised.between ?? null, work_type: e.advised.work_type, high_risk: e.advised.high_risk, fallback: e.advised.fallback, facts: e.advised.facts },
    chose: { subscription: e.chose.subscription, level: e.chose.level, effort: e.chose.effort, ...(withModels ? { model: e.chose.model } : {}) },
    outcome: { verdict: e.outcome.verdict, check: e.outcome.check, attempts: e.outcome.attempts ?? 1 },
    subagents: (e.subagents ?? []).map((x) => ({ advised: x.advised, ...(withModels ? { model: x.model } : {}) })),
  }));
}

// Which decision model answered a ledger row. Rows from before providers existed carry only `jev_model`: TypeSafe's.
export const decisionOf = (e) => ({ provider: e.provider ?? (e.jev_model ? "typesafe" : null), decision_model: e.decision_model ?? e.jev_model ?? null });

function topFacts(es) {
  const n = {};
  for (const e of es) for (const [k, p] of Object.entries(e.advised.facts ?? {})) if (p >= 0.8) n[k] = (n[k] ?? 0) + 1;
  return Object.entries(n).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, c]) => `${k} (${c})`).join(", ") || "none stand out";
}
