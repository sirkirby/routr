// Check the stored address against the actual run, including the harness session. No
// control-channel I/O while checking. Only a new, linked continuation contacts a holder.
import { stillInProject } from "../platform/git-checkout.ts";
import { holderRecord, retainedProgress } from "../workers/backends/headless-state.ts";
import { recordStore } from "../workers/worker-record.ts";
import { identifier, matchesWorker, sameSession, type Member, type Reservation } from "./participants.ts";
import { finish, publish, type Sender } from "./continuation.ts";
import { retryBusy, TeamError, type Project } from "./store.ts";

export function checkReservation(project: Project, spec: Reservation) {
  const record = recordStore(project.root).reserved(spec.name);
  if (!holderRecord(record) || record.id !== spec.run || record.kind !== spec.harness || !stillInProject(record.cwd, project.project))
    throw new Error("wrong reservation");
}

type Result<T> = { ok: true; value: T } | { ok: false; reason: "unsupported" | "replaced" | "unavailable" | "busy" } | { ok: false; reason: "stale"; unusable?: boolean };
type History = NonNullable<ReturnType<typeof retainedProgress>>;
export function withRun<T>(project: Project, m: Member, fn: (view: History) => T): Result<T> {
  const w = m.worker;
  if (!w) return { ok: false, reason: "stale" };
  return recordStore(project.root).tryRead<Result<T>>(w.name, (dir, record, removed) => {
    if (removed) return { ok: false, reason: "replaced" };
    if (!record || !identifier(record.id)) return { ok: false, reason: "unavailable" };
    if (record.id !== w.run) return { ok: false, reason: "replaced" };
    if (record.backend !== "headless") return { ok: false, reason: "unsupported" };
    if (!holderRecord(record)) return { ok: false, reason: "unavailable" };
    const view = retainedProgress(dir);
    if (!view || view.turns.length < w.turn) return { ok: false, reason: "unavailable" };
    if (!sameSession(m, { session: view.session, harness: record.kind })) return { ok: false, reason: "stale" };
    // A matching unusable session cannot receive mail, even if its checkout
    // has gone. Never expose progress from an unverified project.
    if (!stillInProject(record.cwd, project.project)) return { ok: false, reason: "stale", unusable: !view.usable };
    return { ok: true, value: fn(view) };
  }) ?? { ok: false, reason: "busy" };
}
// Observe each worker once per publication attempt, even if many notices
// belong to it. A busy lock, stale session or unreadable history proves nothing.
function lostGeneration(project: Project) {
  const views = new Map<string, Result<History>>();
  return (member: Member, gen: number, expired: boolean) => {
    const result = views.get(member.id) ?? withRun(project, member, view => view);
    views.set(member.id, result);
    if (!result.ok) return result.reason === "replaced";
    // A final state can precede the holder's last settlement. Keep that
    // window open until body expiry unless the generation is provably lost.
    const view = result.value;
    return view.gen > gen || view.gen === gen && (view.state === "lost" || expired && !view.running);
  };
}
export async function answerAndContinue(project: Project, who: Sender, action: Parameters<typeof publish>[2],
  live?: () => Promise<boolean>) {
  // A concurrent reader can hold the project guard. Only retry publication
  // before it commits. The holder handoff below is attempted once.
  const { result, notice } = await retryBusy(() => publish(project, who, action, (target, generation) => {
    const run = withRun(project, target, view => {
      const ready = typeof who === "function" ? matchesWorker(target, project.project, generation, view.session, view.directPid) : usable(view);
      return ready ? view.gen : null;
    });
    if (!run.ok && run.reason === "busy") throw new TeamError("busy");
    if (!run.ok || !run.value) throw new Error("unavailable worker");
    return run.value;
  }, lostGeneration(project)), "mail", live);
  if (!notice) return result;
  try {
    const { notifyRunning } = await import("../workers/backends/backend-headless.ts");
    if (!live || await live()) await notifyRunning(recordStore(project.root), notice);
  } catch { /* only the durable claim can distinguish a refusal from a lost response */ }
  return retryBusy(() => finish(project, notice.attempt, "unclaimed", { message: result.message_id }), "mail");
}
const usable = (view: History) => view.usable;
// A failed run can still prove its identity and have a result for its owner.
export function confirmedRun(project: Project, m: Member) {
  const result = withRun(project, m, () => true);
  if (!result.ok && result.reason === "busy") throw new TeamError("busy");
  return result.ok;
}
export function available(project: Project, m: Member, { strict = false, direct }: { strict?: boolean; direct?: string | null } = {}) {
  if (!m.worker) return true;
  if (direct !== undefined && (!direct || !m.route)) return false;
  const result = withRun(project, m, view => direct ? matchesWorker(m, project.project, direct, view.session, view.directPid) : usable(view));
  if (result.ok) return result.value;
  if (!strict || result.reason === "replaced" || result.reason === "stale" && result.unusable) return false;
  throw new TeamError(result.reason);
}
export function removedRun(project: Project, m: Member) {
  if (!m.worker) return false;
  const removed = recordStore(project.root).tryRead(m.worker.name, (_dir, _record, absent) => absent);
  if (removed === null) throw new TeamError("busy");
  return removed;
}
export function checkAddress(project: Project, m: Member) {
  if (!available(project, m, { strict: true })) throw new Error("unavailable worker");
  return true;
}
