import { usageFailure, type Failure } from "./usage-failure.ts";

type InputWindow = { name: string; label?: string; usedPct: number | null; resetsAt?: number | null; windowMin?: number | null };
type Window = InputWindow & { usedPct: number };
export type Reading = {
  sameAs?: string;
  windows: Window[];
  note?: string;
  reason?: string;
  takenAt?: number | null;
  trustedUntil?: number | null;
  windowSince?: Record<string, number>;
  pool: string;
  source: string;
  signedIn?: boolean;
  billing?: { billing: string; why: string; source: string };
  ageSec: number | null;
  headroom: number | null;
  class: "included" | "capped" | "metered" | "unknown";
  failure?: Failure;
  kept?: { source: string; ageSec: number | null };
};
// Explicit headroom bypasses the reader. A fresh sign-in refusal can exclude a pool before any read.
type Given = Pick<Reading, "source" | "pool" | "ageSec" | "windows"> & { given: true; headroom: number; failure?: never; signedIn?: never };
type Excluded = { pool: string; signedIn: false; note: string; failure?: never };
export type RankingRow =
  | (Reading & { given?: never })
  | (Given & { sameAs?: never; note?: never; class?: never })
  | (Excluded & { sameAs?: never; given?: never; class?: never; headroom?: never; ageSec?: never });

type Input = Pick<Reading, "source" | "pool" | "note" | "reason" | "kept"> & {
  windows?: InputWindow[]; ts?: number | null; nowSec?: number; cls?: Reading["class"];
  failure?: { code: unknown }; until?: number | null;
};
const finite = (value: unknown): value is number => Number.isFinite(value);

// One subscription's usage as every reader returns it. `ts` is when the harness reported it (null: nothing read);
// `cls` the class, from the windows when not given; `reason` a stable key for a note doctor acts on. `nowSec` is
// injectable so the recorded shapes are tests that do not age. `until`: past it, or before `ts`, the windows are not used
// and the class is unknown, as the live source would answer then.
export function summarize({ pool, source, ts = null, windows = [], note, cls, nowSec = Date.now() / 1000, reason, failure, kept, until }: Input): Reading {
  if (finite(until) && (nowSec >= until || !(finite(ts) && nowSec >= ts))) return summarize({ pool, source, ts, nowSec, failure, kept, note: "the reading is too old to use: remaining capacity is unknown" });
  return summarizeNow({ pool, source, ts, windows, note, cls, nowSec, reason, failure, kept, until });
}
// A window that has reset since the reading: rolled over to empty from its reset. Caps roll only after the observation;
// plan windows roll as before (synthetic probes, 2026-11-03, not seen live).
const rolledOver = (w: Window, ts: number | null, nowSec: number): w is Window & { resetsAt: number } => finite(w.resetsAt) && w.resetsAt > 0 && w.resetsAt < nowSec
  && !(["monthly_cap", "spend_limit"].includes(w.name) && (!finite(ts) || ts <= 0 || w.resetsAt <= ts));
function summarizeNow({ pool, source, ts, windows: supplied, note, cls, nowSec, reason, failure, kept, until }: Input & { windows: InputWindow[]; nowSec: number; ts: number | null }): Reading {
  const windows = supplied.filter((w): w is Window => finite(w.usedPct)); // a window without a number must not turn headroom into NaN
  cls ??= windows.length ? "included" : "unknown";
  const ageSec = ts ? Math.round(nowSec - ts) : null;
  const missing: Pick<Reading, "failure" | "kept"> = failure ? { failure: usageFailure(failure.code), ...(kept ? { kept } : {}) } : {};
  const from = { takenAt: finite(ts) && ts > 0 ? ts : null, ...(finite(until) ? { trustedUntil: until } : {}) };
  if (!windows.length) return { pool, source, ageSec, windows, headroom: null, class: cls, note: note ?? missing.failure?.why ?? "no usage data", ...(reason ? { reason } : {}), ...missing, ...from };
  const since: Record<string, number> = {};
  const live = windows.map((w) => { if (!rolledOver(w, ts, nowSec)) return w; since[w.name] = w.resetsAt; return { ...w, usedPct: 0 }; });
  const headroom = Math.min(...live.map((w) => Math.max(0, 1 - w.usedPct / 100)));
  return { pool, source, ageSec, windows: live, headroom, class: cls, note, ...missing, ...from, ...(Object.keys(since).length ? { windowSince: since } : {}) };
}
