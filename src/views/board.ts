// `routr board`: what only routr knows, for a folder's project, in one answer `routr top` draws for a person (and any
// agent can read). The room each account has (as `usage` ranks it, from kept readings: no harness is called), each
// launch's decision and its judgement from the ledger, and a 7-day count. Reads only:
// it changes nothing of the user's and writes nothing but a usage refresh's mark (usage-readings.ts). Fails open:
// a part it cannot read is said in `unavailable` and its numbers are null, never zero. Every field is projected here,
// field by field: a ledger note (the recorder's text) never reaches its output.
import { resolve } from "node:path";
import { readFlags } from "../cli/command-line.ts";
import { answer, refusal } from "../cli/output.ts";
import { fixesSoFar } from "../ledger/observed.ts";
import { awaitsJudgement, isJudged, joined, launchTime, LEDGER_PATH, observedOf, projectAdvised, projectChose, projectName, read } from "../ledger/ledger.ts";
import { firstTime, launchesInRuns } from "../ledger/assessment.ts";
import { usageReadings } from "../usage/usage-readings.ts";
import { capacityFailure, capacityView } from "../advice/capacity.ts";
import { launchNames } from "../advice/shares.ts";

export const DECISIONS_MAX = 50;
const WINDOW_DAYS = 7, WINDOW_MS = WINDOW_DAYS * 86400000;
import type { Row } from "../ledger/ledger.ts";
import type { Config } from "../setup/config.ts";
import type { Step } from "../cli/next.ts";
type Options = { usage?: typeof keptUsage; ledger?: string; now?: number; warnings?: string[]; configPath?: string };
type Capacity = ReturnType<typeof capacityView>;
export type Board = { ok: true; headline: string; unavailable: { part: string; code: string; why: string }[]; warnings: string[]; next: Step[];
  project: string | null; level: string; subscriptions: Capacity["subscriptions"] | null; decisions: ReturnType<typeof decision>[]; outcomes: ReturnType<typeof outcomesOf> };
const iso = (ms: number | null) => (ms != null && Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const ms = (t: unknown) => { const v = Date.parse(String(t)); return Number.isFinite(v) ? v : null; };

// The ledger's own shapes, kept as they are: `advised` and `chose`. An outcome without its note.
const outcomeOf = (o: Record<string, unknown>) => (o ? { verdict: o.verdict ?? null, check: o.check ?? null, attempts: o.attempts ?? null, causes: o.causes ?? null, seconds: o.seconds ?? null } : null);

// `--cwd <folder>`, once, an existing folder. Anything else is refused; `--json` is passed over.
const parse = (words: string[]) => readFlags("board", words, { "--cwd": "folder" }, { ignored: ["--json"] });

function decision(r: Row) {
  const observed = observedOf(r.observed), launched = ms(observed?.launched_at), recorded = isJudged(r) ? ms(r.ts) : null;
  return { launch_id: r.launch_id ?? null, run_id: r.run_id ?? null, id: r.id ?? null,
    name: observed?.name ?? null, backend: observed?.backend ?? null, project: r.project ?? null,
    launched_at: iso(launched), recorded_at: iso(recorded),
    advised: projectAdvised(r.advised), chose: projectChose(r.chose), fixes: fixesSoFar(r), outcome: isJudged(r) ? outcomeOf(r.outcome) : null };
}

// The 7-day counts, before the display limit: launches by launch time, and judged runs by first judgement time.
function outcomesOf(launches: Row[] | null, rows: Row[] | undefined, judged: Row[], now: number) {
  const first = new Map<string | undefined, number | null>();
  for (const r of rows ?? []) if (isJudged(r) && r.run_id && !first.has(r.run_id)) first.set(r.run_id, ms(r.ts));
  const runs = rows ? judged.filter((r) => { const t = first.get(r.run_id) ?? ms(r.ts); return t != null && now - t < WINDOW_MS; }) : null;
  return {
    launches: launches?.length ?? null,
    unjudged: launches ? launches.filter(awaitsJudgement).length : null,
    recorded: runs?.length ?? null,
    done_first_time: runs?.filter(firstTime).length ?? null,
    level_changed: runs?.filter((r) => r.chose?.level && r.advised?.level && r.chose.level !== r.advised.level).length ?? null,
    check_failed: runs?.filter((r) => r.outcome?.check === "fail").length ?? null,
  };
}

// What is kept for `names` (usage-readings.ts), as rows: no harness is called. `configPath`, the `--config` given, goes
// to the background refresh, so it reads the subscriptions this config names. `config`: the caller's, for its extra
// accounts (usage-readings.ts).
const keptUsage = (names: string[], { config, configPath }: { config: Config; configPath: string | null }) => {
  const { served, refreshing } = usageReadings({ configPath, config }).kept(names);
  return { rows: served.map((s) => s.row), refreshing };
};
// `usage` is keptUsage's seam; `ledger` and `now` are tests'.
export async function boardCommand(words: string[], config: Config, { usage = keptUsage, ledger = LEDGER_PATH(), now = Date.now(), warnings = [], configPath }: Options = {}) {
  let o;
  try { o = parse(words); } catch (e) { return refusal("no board", e instanceof Error ? e.message : "invalid arguments", warnings); }
  const project = o.cwd ? projectName(o.cwd) : null, inScope = (x: Row) => project == null || x.project === project;
  // `level`: the work the room is ranked for, as in usage: plain work, so no account is left out for its hardest_work.
  const out: Omit<Board, "decisions" | "outcomes" | "subscriptions"> & Partial<Board> = { ok: true, headline: "", unavailable: [], warnings: [...warnings], next: [], project, level: "basic" };
  let entries = null;
  try { entries = read(ledger); } catch { out.unavailable.push({ part: "ledger", code: "unreadable", why: "The ledger could not be read: launches and recorded outcomes are unknown" }); }
  // One snapshot per read. Launch shares cover all projects even for a project-scoped board.
  const snapshot = entries && joined(entries);
  const window = snapshot && launchesInRuns(snapshot.runs, { now, days: WINDOW_DAYS });
  // Room: every configured account that is on, as `usage` ranks it for plain work, from kept readings.
  // Kept readings keep no failed read (usage-readings), so no reader reads as stopped here: `stale` is usage's to say.
  // When ranking fails, board says so in `unavailable` and leaves `next` alone.
  try {
    const names = Object.keys(config.subscriptions ?? {}).filter((n) => config.subscriptions[n]?.enabled !== false);
    const { rows } = usage(names, { config, configPath: configPath ? resolve(configPath) : null });
    const capacity = capacityView(out.level, rows, config, () => launchNames(snapshot && launchesInRuns(snapshot.runs, { now, days: Infinity })));
    out.subscriptions = capacity.subscriptions;
    out.unavailable.push(...capacity.unavailable);
    out.warnings.push(...capacity.idle.map((i) => i.warning));
    out.next.push(...capacity.idle.map((i) => i.tell), ...capacity.next);
  } catch {
    out.subscriptions = null;
    out.unavailable.push(capacityFailure("routr could not rank its kept usage readings").failure);
  }
  const launches = window && window.filter(inScope);
  const judged = (snapshot?.runs ?? []).filter((r) => isJudged(r) && inScope(r));
  // Every launch of the window that has no judgement yet is shown, also one with no task, which awaits none.
  const decisions = [...(launches ?? []).filter((e) => !isJudged(e)), ...judged];
  // Keep the existing order at equal timestamps. Project observations and fixes only for displayed runs.
  out.decisions = decisions.map((r) => ({ r, at: Math.max(ms(launchTime(r.observed)) ?? 0, isJudged(r) ? ms(r.ts) ?? 0 : 0) }))
    .sort((a, b) => b.at - a.at).slice(0, DECISIONS_MAX).map(({ r }) => decision(r));
  out.outcomes = outcomesOf(launches, snapshot?.lines, judged, now);
  const room = out.subscriptions?.advised;
  out.headline = `routr: ${decisions.length} decision${decisions.length === 1 ? "" : "s"} in ${project ?? "all projects"}${room ? `; ${room} is first for ${out.level} work` : ""}`;
  return answer({ ...out, decisions: out.decisions, outcomes: out.outcomes, subscriptions: out.subscriptions });
}
