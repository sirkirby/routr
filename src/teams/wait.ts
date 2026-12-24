// Owner progress lives with the binding to a run, never in the legacy wait's seen file.
// Read only retained headless turns. An unsupported backend keeps its ordinary wait.
import { withRun } from "./run.ts";
import { WORKER_NAME } from "../workers/worker-record.ts";
import { inbox } from "./mail.ts";
import { active, defaultLease, digest, identifier, projectLeads, type Caller, type Member } from "./participants.ts";
import { retryBusy, TeamError, type Project } from "./store.ts";

type Selection = { names?: string[]; runs?: string[]; roster_key?: string | null };
type Options = Selection & { timeout?: number; pause?: (ms: number) => Promise<void> };
type Progress = { run: string; state: string; notice: boolean; turns: { turn: number; outcome: string }[] };
const unavailable = (run: string, state: string): Progress => ({ run, state, notice: false, turns: [] });
function observe(project: Project, m: Member, run: string): Progress {
  const w = m.worker;
  if (!w || w.run !== run || w.drained) return unavailable(run, "stale");
  const stale = (state = "stale") => {
    const notice = !w.stale;
    w.stale = true;
    return { ...unavailable(run, state), notice };
  };
  if (m.status === "open" && w.launch === "reserved") return unavailable(run, "pending");
  if (m.status === "conflict" || w.launch !== "accepted") return stale();
  const result = withRun(project, m, (view) => {
    const turns = view.turns.slice(w.turn);
    delete w.stale;
    // Membership can end before the owner observes the final turn. Drain
    // only this run's retained progress, never restore the worker address.
    if (m.status === "ended" && !view.running) w.drained = true;
    const issue = view.usable ? null : view.gen + ":" + view.state;
    const notice = issue !== null && issue !== w.notice;
    w.turn = view.turns.length;
    if (notice) w.notice = issue;
    return { run, state: view.state, notice, turns };
  });
  if (result.ok) return result.value;
  if (result.reason === "replaced") {
    if (m.status !== "ended") return stale();
    // Cleanup is conclusive even if the last observation was inconclusive.
    w.drained = true;
    return { ...unavailable(run, "stale"), notice: true };
  }
  // Contention says nothing about the run. Report an inconclusive read
  // only once until a verified observation clears the stale marker.
  return result.reason === "busy" ? unavailable(run, result.reason) : stale(result.reason);
}
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export async function wait(project: Project, who: Caller, { names, runs, roster_key, timeout = 0, pause = sleep }: Options = {}, lease = defaultLease) {
  // A saved selection with zero matches is mail-only. Only an omitted
  // selection follows all direct workers, including those launched later.
  if (roster_key != null && !digest(roster_key) || !Number.isSafeInteger(timeout) || timeout < 0 ||
    names !== undefined && (runs !== undefined || !Array.isArray(names) || !names.length ||
      !names.every((n) => typeof n === "string" && WORKER_NAME.test(n))) ||
    runs !== undefined && (!Array.isArray(runs) || !runs.every(identifier))) throw new TeamError("invalid selection");
  // Resolve names only on the first successful observation. A missing name is stale even
  // if it becomes available later. An unselected wait follows all direct workers.
  let selected = runs ? [...new Set(runs)] : undefined;
  const deadline = performance.now() + timeout, renew = Math.ceil(lease / 2);
  for (;;) {
    const result = await retryBusy(() => project.edit((s, now) => {
      const me = active(s.members, who, now);
      if (me.worker) throw new TeamError("lead required");
      // An idle poll should not rewrite the project snapshot just for presence.
      if (now - me.seen >= renew) me.seen = now;
      const owned = s.members.filter((m) => m.worker?.owner === me.id && (m.status !== "ended" || m.worker.launch === "accepted" && !m.worker.drained));
      const byRun = new Map(owned.map((m) => [m.worker!.run, m]));
      const missing: string[] = [];
      if (names && !selected) {
        selected = [];
        for (const name of new Set(names)) {
          const binding = owned.find((m) => m.status !== "ended" && m.worker?.name === name)?.worker;
          if (binding) selected.push(binding.run);
          else missing.push(name);
        }
      }
      const workers = (selected ?? [...byRun.keys()]).map((run) => {
        const m = byRun.get(run);
        return m ? observe(project, m, run) : unavailable(run, "stale");
      });
      const messages = inbox(s, me, "present");
      // Omitted leaves ordinary waits unchanged. Null asks for an initial roster,
      // including an empty one. Keep the new roster key with the selected runs.
      const view = roster_key === undefined ? undefined : projectLeads(s.members, me, now, lease);
      const selection = { ...(selected && { runs: selected }), ...(view && { roster_key: view.roster_key }) };
      return { workers, messages, missing, selection, ...(view && view.roster_key !== roster_key && { leads: view.leads }) };
    })).catch(async (error: unknown) => {
      // A long wait can outlast the short retries used by one transaction.
      const left = deadline - performance.now();
      if (!(error instanceof TeamError) || error.message !== "busy" || left <= 0) throw error;
      // Even a short wait should have time for another observation.
      await pause(Math.min(40, renew, left / 2));
      if (performance.now() >= deadline) throw error;
    });
    if (!result) continue;
    const left = deadline - performance.now();
    if (left <= 0 || result.leads !== undefined || result.messages.length || result.missing.length || result.workers.some((w) => w.notice || w.turns.length)) return result;
    await pause(Math.min(500, renew, left));
  }
}
