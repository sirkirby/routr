// Check the stored address against the actual run, including the harness session. No
// control-channel I/O. A launch holding the name lock never waits for an inbox reader.
import { localProject } from "../platform/git-checkout.ts";
import { retainedProgress } from "../workers/backends/backend-headless.ts";
import { holderRecord } from "../workers/backends/headless.ts";
import { recordStore } from "../workers/worker-record.ts";
import { sameSession, type Member, type Reservation } from "./participants.ts";
import type { Project } from "./store.ts";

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
export function available(project: Project, m: Member) {
  if (!m.worker) return true;
  const result = withRun(project, m, (view) => !["failed", "stopped", "no_task"].includes(view.state));
  return result.ok && result.value;
}
export function checkAddress(project: Project, m: Member) {
  if (!available(project, m)) throw new Error("unavailable worker");
}
