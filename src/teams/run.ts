// Check the stored address against the actual run, including the harness session. No
// control-channel I/O while checking. Only a new, linked continuation contacts a holder.
import { localProject } from "../platform/git-checkout.ts";
import { notifyRunning, retainedProgress } from "../workers/backends/backend-headless.ts";
import { holderRecord } from "../workers/backends/headless.ts";
import { recordStore } from "../workers/worker-record.ts";
import { sameSession, type Caller, type Member, type Reservation } from "./participants.ts";
import { finish, publish } from "./continuation.ts";
import { retryBusy, TeamError, type Project } from "./store.ts";

export function checkReservation(project: Project, spec: Reservation) {
  const record = recordStore(project.root).reserved(spec.name);
  if (!holderRecord(record) || record.id !== spec.run || record.kind !== spec.harness || localProject(record.cwd) !== project.project)
    throw new Error("wrong reservation");
}

type Result<T> = { ok: true; value: T } | { ok: false; reason: "unsupported" | "stale" | "unavailable" | "busy" };
type History = NonNullable<ReturnType<typeof retainedProgress>>;
export function withRun<T>(project: Project, m: Member, fn: (view: History) => T): Result<T> {
  const w = m.worker;
  if (!w) return { ok: false, reason: "stale" };
  return recordStore(project.root).tryRead<Result<T>>(w.name, (dir, record) => {
    if (record?.id !== w.run) return { ok: false, reason: "stale" };
    if (record.backend !== "headless") return { ok: false, reason: "unsupported" };
    if (!holderRecord(record) || localProject(record.cwd) !== project.project) return { ok: false, reason: "stale" };
    const view = retainedProgress(dir);
    if (!view || view.turns.length < w.turn) return { ok: false, reason: "unavailable" };
    if (!sameSession(m, { session: view.session, harness: record.kind })) return { ok: false, reason: "stale" };
    return { ok: true, value: fn(view) };
  }) ?? { ok: false, reason: "busy" };
}
export async function answerAndContinue(project: Project, who: Caller, action: Parameters<typeof publish>[2]) {
  // A concurrent reader can hold the project guard. Only retry publication
  // before it commits. The holder handoff below is attempted once.
  const { result, notice } = await retryBusy(() => publish(project, who, action, (target) => {
    const run = withRun(project, target, (view) => usable(view) ? view.gen : null);
    if (!run.ok && run.reason === "busy") throw new TeamError("busy");
    if (!run.ok || !run.value) throw new Error("unavailable worker");
    return run.value;
  }));
  if (!notice) return result;
  try { await notifyRunning(recordStore(project.root), notice); }
  catch { /* only the durable claim can distinguish a refusal from a lost response */ }
  return retryBusy(() => finish(project, notice.attempt, "unclaimed", { message: result.message_id }));
}
const usable = (view: History) => !["failed", "stopped", "no_task"].includes(view.state);
export function available(project: Project, m: Member, reportBusy = false) {
  if (!m.worker) return true;
  const result = withRun(project, m, usable);
  // Only known dead or stale addresses can be left out of a broadcast.
  if (reportBusy && !result.ok && result.reason !== "stale") throw new TeamError(result.reason);
  return result.ok && result.value;
}
export function checkAddress(project: Project, m: Member) {
  if (!available(project, m, true)) throw new Error("unavailable worker");
  return true;
}
