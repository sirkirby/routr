// The usage boundary's vocabulary, shared by live readers and the snapshot writer/reader. Outside exception and
// screen text never supplies a sentence. Unknown failures are read_failed; no caller parses a note to classify one.
import { warning } from "../cli/warnings.mjs";
export const USAGE_FAILURES = Object.freeze({
  internal_error: "An internal error stopped routr from ranking usage.",
  read_failed: "routr could not read this usage source.",
  no_response: "The usage source did not answer.",
  invalid_response: "The usage source returned a reply routr cannot read.",
  command_shadowed: "A user command named usage replaces the harness's own, so routr will not run it because that would spend.",
  private_folder: "routr could not make a private folder for the usage read.",
  source_missing: "No usage reader is available for this subscription.",
  not_read_yet: "routr has kept no usage reading for this subscription yet; routr usage reads one, and routr board starts that in the background.",
});
type FailureCode = keyof typeof USAGE_FAILURES;
type Failure = { code: FailureCode; why: string };
const known = (v: unknown): v is FailureCode => typeof v === "string" && Object.hasOwn(USAGE_FAILURES, v);
export const usageFailure = (input: unknown): Failure => {
  const code = known(input) ? input : "read_failed";
  return { code, why: USAGE_FAILURES[code] };
};

// Only normalized fields used when reporting a failed reading. A retained reading may still have headroom.
type Reading = {
  pool: string;
  source: string;
  signedIn?: boolean;
  ageSec: number | null;
  headroom: number | null;
  class: "included" | "metered" | "unknown";
  failure?: Failure;
  kept?: { source: string; ageSec: number | null };
};
type FailedReading = Reading & { failure: Failure };
type Settings = { subscriptions?: Record<string, { billing?: string | null; harness?: string }> };

export const usageUnavailable = (rows: readonly Reading[]) => rows.filter((r): r is FailedReading => !!r.failure && r.signedIn !== false && (r.headroom == null || !!r.kept))
  .map((r) => ({ part: "usage", subscription: r.pool, source: r.source, ...usageFailure(r.failure.code),
    reading: r.kept ? "kept" : "unknown", ...(r.kept ? { reading_source: r.kept.source, age_sec: r.kept.ageSec } : {}) }));

// A reader that has not produced a reading for over a day and failed its last try: said in `warnings`, not only in a
// row's note. From the herdr 0.9.5 change of 2026-10-22: Cursor's reader failed on every try, ranking ran on the
// assumed headroom, and the only trace was a note inside a ranked row for 89 hours.
export const READER_STOPPED_SEC = 24 * 3600;
// One that never read anything is already `unknown` in `unavailable`; this is for one that worked and stopped. A
// metered seat (said by its harness, or the user's `billing`) is ranked as unknown capacity, never given a made-up number: it is not
// said here. Each is `{ pool, warning }`: the warning states what happened; trying again is a step in `next`.
export const staleReaders = (rows: readonly Reading[], config: Settings = {}) => rows
  .filter((r): r is FailedReading & { ageSec: number } => !!r.failure && r.signedIn !== false && r.headroom == null && r.class !== "metered" && config.subscriptions?.[r.pool]?.billing !== "metered"
    && r.ageSec != null && r.ageSec >= READER_STOPPED_SEC)
  .map((r) => ({ pool: r.pool, warning: warning("usage_stale", `${r.pool}'s usage has not been read for ${Math.round(r.ageSec / 3600)} h, and its last try failed (${r.failure.code}), so remaining capacity is unknown: an update of ${config.subscriptions?.[r.pool]?.harness ?? r.pool} may have changed what routr reads`) }));
