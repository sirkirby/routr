// Historical comparisons use joined runs, so a revision never counts as another attempt.
import { LEVELS } from "../advice/questions.ts";
import { isLaunchId } from "../launch/launch-identity.mjs";
import { CAUSE_DETAIL, CAUSE_DETAIL_MAX, FIX_CALLS, FIX_CHECKPOINT, fixesOf, hadTask, isJudged, isObject, judgedRuns, knownWorkType, latestRuns, OUTCOME_CAUSES, takesOver, unjudgedRuns } from "./ledger.ts";

import type { Row } from "./ledger.ts";
import { fields } from "../platform/fields.ts";
type Settings = { subscriptions?: Partial<Record<string, { harness?: string }>>; cause_repeat_days?: number } | null;
type Window = { days?: number; now?: number };
type Judged = Row & { outcome: Record<string, unknown> };
type Chosen = Judged & { chose: Record<string, unknown> };
const MIN = 5; // below this many runs a rate is an anecdote, and the report says so
const good = (e: Row) => e.outcome?.verdict === "done" && e.outcome.check === "pass";
// A row's causes as a list, whatever a hand edit left there.
const causesOf = (e: Row) => (Array.isArray(e?.outcome?.causes) ? e.outcome.causes : []);
export const firstTime = (e: Row) => good(e) && e.outcome?.attempts === 1 && Array.isArray(e.outcome.causes) && !e.outcome.causes.length;
const idx = (l: unknown) => typeof l === "string" ? LEVELS.indexOf(l) : -1;
const few = (n: number) => (n < MIN ? "   (too few to read)" : "");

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
export function firstReportMinutes(e: Row) {
  const o = isObject(e?.observed) ? e.observed : null;
  if (!o || !hadTask(e) || !isJudged(e) || typeof e.outcome.verdict !== "string" || !REPORTED.includes(e.outcome.verdict) || o.end !== "cleaned_up" || o.truncated === true || o.unread === true) return null;
  const first = Array.isArray(o.turns) ? o.turns[0] : null;
  if (!isObject(first) || first.outside === true) return null;
  const from = Date.parse(String(o.launched_at)), to = Date.parse(String(first.at)), sent = Date.parse(Array.isArray(o.sends) ? o.sends[0] : null);
  return Number.isFinite(from) && Number.isFinite(to) && to > from && !(sent <= to) ? (to - from) / 60000 : null;
}
// The kind of work routr read for a run, when it is one of the question's kinds: what a time is stated under.
export const workTypeOf = (e: Row) => knownWorkType(e?.advised?.work_type);
// The shortest whole number of minutes that at least `share` of the runs came back within (rounded up, so the
// statement holds of every run counted). The dash page draws its own with the same rule.
export function within(minutes: number[], share = 0.5) {
  const v = minutes.filter(Number.isFinite).sort((a, b) => a - b);
  return v.length ? Math.max(1, Math.ceil(v[Math.ceil(share * v.length) - 1])) : null;
}
// What dispatch states of a kind of work: the first reports of this machine's launches in the last FIRST_REPORT_DAYS,
// every project, whoever the work went to, each launch once. A kind with fewer than FIRST_REPORT_RUNS of them is not
// stated: one long run would be the answer. Both are bounds on a measurement, not weights: the window keeps a
// statement from resting on runs of harnesses as they were months ago.
export const FIRST_REPORT_DAYS = 30, FIRST_REPORT_RUNS = 5;
export function firstReports(entries: Row[], { now = Date.now(), days = FIRST_REPORT_DAYS } = {}) {
  const by = new Map<string, number[]>(), counted = new Set();
  for (const e of launchesWithin(entries, { now, days })) {
    const minutes = firstReportMinutes(e), kind = workTypeOf(e);
    if (minutes == null || !kind || counted.has(e.launch_id)) continue;
    counted.add(e.launch_id);
    if (by.has(kind)) by.get(kind)!.push(minutes); else by.set(kind, [minutes]);
  }
  return new Map([...by].filter(([, v]) => v.length >= FIRST_REPORT_RUNS).map(([kind, v]) => [kind, { work_type: kind, runs: v.length, days, minutes: within(v) }]));
}

// The launches of the last `days`, each once, oldest first: what the launch share counts and the board lists. A run
// counts by the time its launch wrote, never by a later line's.
export function launchesWithin(entries: readonly unknown[], options?: Window) { return launchesInRuns(latestRuns(entries), options); }
export function launchesInRuns(runs: Row[], { now = Date.now(), days = 7 } = {}) {
  const ms = days * 86400000;
  return runs.filter((e) => isLaunchId(e.launch_id) && isObject(e.observed)).map((e) => ({ e, at: Date.parse(String(e.observed?.launched_at)) }))
    .filter(({ at }) => Number.isFinite(at) && at <= now + 60000 && at >= now - ms).sort((x, y) => x.at - y.at).map(({ e }) => e);
}

// How many days back a cause detail counts as a repeat (config `cause_repeat_days`); 0 turns the reminder off.
export const REPEAT_DAYS = 7;
// A row's cause details as record would have kept them: a hand-edited row's non-list, overlong, malformed or repeated
// tags are dropped, so every reader counts the same thing.
export const causeDetailsOf = (e: Row) => Array.isArray(e?.outcome?.cause_details)
  ? [...new Set(e.outcome.cause_details.filter((d) => typeof d === "string" && d.length <= CAUSE_DETAIL_MAX && CAUSE_DETAIL.test(d)))] : [];
const projectOf = (e: Row) => String(e.project ?? "(unlabelled)");
const awaitingJudgement = (n: number) => `${n} ${n === 1 ? "run" : "runs"} awaiting judgement.`;

// The other runs in this entry's project, within the window, that carry one of its cause details: a second time is a
// missing rule, and record says so before the next launch. Counts runs (latest revision once), never this run.
export function causeRepeats(entries: Row[], entry: Row, { days = REPEAT_DAYS, now = Date.now() } = {}) {
  const tags = causeDetailsOf(entry);
  if (!tags.length || !(days > 0)) return [];
  const since = now - days * 86400000, recent = judgedRuns(entries).filter((e) => e.run_id !== entry.run_id && projectOf(e) === projectOf(entry) && Date.parse(String(e.ts)) >= since);
  return tags.map((tag) => ({ tag, runs: recent.filter((e) => causeDetailsOf(e).includes(tag)).length })).filter((r) => r.runs > 0);
}

// assess: the lead's own tags, grouped by project, with how many fell in the repeat window.
function causeDetails(entries: Row[], config: Settings) {
  const days = config?.cause_repeat_days ?? REPEAT_DAYS, since = Date.now() - days * 86400000, byProject = new Map<string, Map<string, { runs: number; recent: number }>>();
  for (const e of entries) for (const tag of causeDetailsOf(e)) {
    const tags = byProject.get(projectOf(e)) ?? new Map(), c = tags.get(tag) ?? { runs: 0, recent: 0 };
    c.runs++; if (Date.parse(String(e.ts)) >= since) c.recent++;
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
export function assess(rows: Row[], config: Settings = null, { now = Date.now(), fixes = fixesOf } = {}) {
  const rowCount = rows.length, unjudged = unjudgedRuns(rows).length;
  // A judgement a report can read: a row with its choice (a hand-made object with an outcome alone is not one).
  const entries = judgedRuns(rows).filter((e): e is Chosen => isObject(e.chose));
  const unjudgedLine = awaitingJudgement(unjudged);
  if (!entries.length) return `${rowCount ? "No judged runs yet." : "The ledger is empty."} Record work with \`routr record\` (see the routr skill's references/recording.md).\n${unjudgedLine}`;
  const out = [], suggestions = [];
  const delivered = entries.filter(good), corrected = (e: Row) => causesOf(e).includes("execution");
  out.push(`${entries.length} recorded runs (${rowCount} rows) · ${delivered.length} verified accepted · ${entries.filter(firstTime).length} accepted first pass · ${entries.filter(corrected).length} execution corrections · ${entries.length - delivered.length} not verified accepted`);
  out.push(unjudgedLine);
  out.push("First pass requires done, check pass, attempts 1 and cause none. Missing attempts or causes stay unknown, and a run with no --cause counts as not recorded. Execution corrections include fixes made by the lead; review follow-ups and launch trouble are separate.");

  // One row of a table of runs: how many, how they went, and how long ago the latest started. The tables hold every
  // judged run of any age, most runs first, so without the last column a model or project the user left months ago
  // reads as today's habit (a lead chose a Codex model from its count alone, 2026-11-30). A run's time is its launch,
  // which a later judgement of it does not move; one recorded without a launch has only the time it was recorded. A
  // time ahead of now is no time, as for the launch window (launchesWithin): one such row would read as today.
  const COLUMNS = "runs  accepted  execution corrections  not verified accepted       last run";
  const startedAt = (e: Row) => [e.observed?.launched_at, e.ts].map((t) => Date.parse(String(t))).find((at) => at <= now + 60000) ?? NaN;
  const ago = (g: Row[]) => {
    const latest = Math.max(...g.map(startedAt).filter(Number.isFinite)), days = Math.floor((now - latest) / 86400000);
    return !Number.isFinite(latest) ? "unknown" : days <= 0 ? "today" : days === 1 ? "1 day ago" : `${days} days ago`;
  };
  const tableRow = (k: string, g: Row[]) => `  ${k.padEnd(30)} ${String(g.length).padStart(3)}  ${String(g.filter(good).length).padStart(8)}  ${String(g.filter(corrected).length).padStart(21)}  ${String(g.filter((e) => !good(e)).length).padStart(21)}  ${ago(g).padStart(13)}${few(g.length)}`;
  // What is listed under each name, most first and equal counts in the ledger's order. A Map: a name is the user's
  // text (a project or a model can be called `constructor`, or `7`), which a plain object would meet with its own
  // properties and order. A hand edit can leave a name that is not text: it is listed as it reads.
  const grouped = <T>(list: T[], name: (item: T) => unknown) => {
    const by = new Map<string, T[]>();
    for (const e of list) { const k = String(name(e)); if (by.has(k)) by.get(k)!.push(e); else by.set(k, [e]); }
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
  out.push(`\nattempts: ${entries.filter((e) => Number(e.outcome.attempts) > 1).length} runs with multiple attempts; ${entries.filter((e) => e.outcome.attempts == null).length} unknown. Multiple attempts alone do not establish execution corrections.`);
  const sentBack = entries.map((e) => fixes(e)), calls = sentBack.flatMap((f, i) => f.calls.slice(takesOver(entries[i].observed?.takes_over)?.fixes.calls.length ?? 0)); // a call is its own run's once, not again for each that took its work over
  out.push(`fixes sent back (routr send --kind fix, with those of the work a worker took over): ${sentBack.filter((f) => f.count).length} runs with any, ${sentBack.filter((f) => f.count >= FIX_CHECKPOINT).length} with ${FIX_CHECKPOINT} or more; ${sentBack.filter((f) => !f.all).length} may have more than routr could count.`
    + (calls.length ? ` Your calls, each under the run it was made on: ${FIX_CALLS.map((c) => `${c} ${calls.filter((x) => x === c).length}`).join(", ")}.` : ""));
  // "not recorded" is apart from unknown: a lead that gave no --cause said nothing, which is not "not established".
  out.push("causes (a run may have several): " + OUTCOME_CAUSES.map((c) => `${c} ${entries.filter((e) => causesOf(e).includes(c)).length}`).join(", ")
    + `, not recorded ${entries.filter((e) => !Array.isArray(e.outcome.causes)).length}`);
  out.push(...causeDetails(entries, config));
  const advised = entries.filter((e): e is Chosen & { advised: Record<string, unknown> } => isObject(e.advised));
  if (advised.length) out.push(`\nroutr was torn between two levels on ${advised.filter((e) => !e.advised.sure).length}/${advised.length}; your agents settled on a different level than advised on ${advised.filter((e) => e.chose.level !== e.advised.level).length}.`);

  out.push("\nThese outcomes are observations of different tasks, not a model comparison. Review the task and correction evidence before changing model, effort or work-level preferences.");

  const allSubagents = entries.flatMap((e) => e.subagents ?? []);
  if (allSubagents.length) {
    out.push(`\nsubagents: ${allSubagents.length} recorded (which models and efforts your workers gave their subagents, by the level routr advised)`);
    for (const L of LEVELS) {
      const at = allSubagents.filter((x) => x.advised === L);
      if (!at.length) continue;
      const counts = grouped(at, (x) => [x.model ?? "unknown", x.effort].filter(Boolean).join(" ")).map(([m, g]) => [m, g.length] as const);
      out.push(`  ${L}: ${counts.sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).map(([m, c]) => `${m} ${c}`).join(", ")}`);
    }
  }

  // Usage over time comes free: every dispatch recorded each subscription's usable headroom. This bears on `reserve`.
  const subs = [...new Set(entries.flatMap((e) => Object.keys(e.headroom ?? {})))];
  if (subs.length) {
    out.push("\nusable headroom, first → last recorded dispatch · lowest seen (work sent there)");
    for (const name of subs) {
      // Without a recorded number, there is no evidence for lowering a reserve.
      const us = entries.map((e) => fields(fields(e.headroom)[name]).usable).filter((u): u is number => typeof u === "number");
      if (!us.length) { out.push(`  ${name.padEnd(8)} room unknown: no headroom number   (${entries.filter((e) => e.chose.subscription === name).length} pieces)`); continue; }
      out.push(`  ${name.padEnd(8)} ${us[0]} → ${us.at(-1)} · ${Math.min(...us)}   (${entries.filter((e) => e.chose.subscription === name).length} pieces)`);
      const atReserve = us.filter((u) => u <= 0.02).length;
      if (us.length >= MIN && atReserve / us.length >= 0.3)
        suggestions.push(`subscriptions.${config?.subscriptions?.[name]?.harness ?? name}.reserve: it was at its reserve in ${atReserve} of ${us.length} dispatches, so routr kept work away from it. If you want it used more, lower the reserve.`);
    }
  }

  out.push(suggestions.length ? "\nworth a look in ~/.config/routr/config.json:\n" + suggestions.map((x) => "  - " + x).join("\n")
    : `\nNothing here argues for changing your settings yet (a suggestion needs at least ${MIN} runs behind it).`);
  out.push("\nroutr's questions are tuned on real outcomes like these. To contribute yours: `routr share` writes a file you can\nread first (no briefs, no notes, nothing identifying) and tells you where to post it. Nothing is ever sent for you.");
  return out.join("\n");
}

// For the people tuning routr's questions (the lab), not for a user's report: where does the ADVISED level look wrong?
// Nothing in this repository calls it: the private workbench imports it, so the review reads rows exactly as routr writes them.
export function levelReview(rows: Row[]) {
  const unjudged = unjudgedRuns(rows).length;
  const entries = judgedRuns(rows);
  const flags = [];
  // The stricter verified-acceptance rule must not turn an unchecked result into a known failure.
  const failed = (e: Judged) => e.outcome.check === "fail" || (typeof e.outcome.verdict === "string" && ["partial", "blocked"].includes(e.outcome.verdict));
  const evaluated = entries.filter((e) => good(e) || failed(e));
  for (const L of LEVELS) {
    const at = evaluated.filter((e) => e.chose?.level === L && e.advised?.level === L);
    const failures = at.filter(failed);
    if (at.length >= MIN && failures.length / at.length >= 0.3) flags.push(`TOO LOW?  ${L}: ${failures.length}/${at.length} pieces advised and run at ${L} explicitly failed verification or remained unfinished. Common facts: ${topFacts(failures)}`);
    const lower = evaluated.filter((e) => e.advised?.level === L && idx(e.chose?.level) >= 0 && idx(e.chose?.level) < idx(L));
    if (lower.length >= MIN && lower.filter(good).length / lower.length >= 0.8) flags.push(`TOO HIGH? ${L}: agents went lower ${lower.length} times and ${lower.filter(good).length} delivered anyway.`);
    const higher = entries.filter((e) => e.advised?.level === L && idx(e.chose?.level) > idx(L));
    if (higher.length >= MIN) flags.push(`DISAGREED UP ${L}: agents went higher ${higher.length} times. Common facts: ${topFacts(higher)}`);
  }
  return [...flags, awaitingJudgement(unjudged)];
}

function topFacts(es: Row[]) {
  const n: Record<string, number> = {};
  for (const e of es) for (const [k, p] of Object.entries(fields(e.advised?.facts))) if (typeof p === "number" && p >= 0.8) n[k] = (n[k] ?? 0) + 1;
  return Object.entries(n).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, c]) => `${k} (${c})`).join(", ") || "none stand out";
}
