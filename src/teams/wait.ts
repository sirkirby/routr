// Owner progress lives with the binding to a run, never in the legacy wait's seen file.
// Read only retained headless turns. An unsupported backend keeps its ordinary wait.
import { withRun } from "./run.ts";
import { WORKER_NAME } from "../workers/worker-record.ts";
import { inbox } from "./mail.ts";
import { active, defaultLease, digest, end, identifier, projectLeads, type Caller, type Member } from "./participants.ts";
import { retryBusy, TeamError, type Project, type State } from "./store.ts";

type Selection = { names?: string[]; runs?: string[]; roster_key?: string | null };
type Options = Selection & { timeout?: number; pause?: (ms: number) => Promise<void> };
type Progress = { run: string; state: string; notice: boolean; turns: { turn: number; outcome: string }[] };
const unavailable = (run: string, state: string): Progress => ({ run, state, notice: false, turns: [] });
function observe(project: Project, members: Member[], m: Member, run: string): Progress {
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
    end(members, m);
    // Cleanup is conclusive even if the last observation was inconclusive.
    w.drained = true;
    return { ...unavailable(run, "stale"), notice: true };
  }
  // Contention says nothing about the run. Report an inconclusive read
  // only once until a verified observation clears the stale marker.
  return result.reason === "busy" ? unavailable(run, result.reason) : stale(result.reason);
}
function directWorkers(s: State, me: Member) {
  if (me.worker) throw new TeamError("lead required");
  return s.members.filter(m => m.worker?.owner === me.id &&
    (m.status !== "ended" || m.worker.launch === "accepted" && !m.worker.drained));
}

export function progress(project: Project, s: State, me: Member, selected?: string[]) {
  const owned = directWorkers(s, me);
  const byRun = new Map(owned.map(m => [m.worker!.run, m]));
  const workers = (selected ?? [...byRun.keys()]).map(run => {
    const m = byRun.get(run);
    return m ? observe(project, s.members, m, run) : unavailable(run, "stale");
  });
  return { workers, messages: inbox(s, me, "present") };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export async function wait(project: Project, who: Caller, options: Options = {}, lease = defaultLease) {
  return waitForMember(project, (s, now) => active(s.members, who, now), options, lease);
}

export async function waitForMember(project: Project, member: (s: State, now: number) => Member | undefined,
  { names, runs, roster_key, timeout = 0, pause = sleep }: Options, lease = defaultLease, live?: () => Promise<boolean>) {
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
  const poll = () => project.edit((s, now) => {
    const me = member(s, now);
    if (!me || me.worker) throw new TeamError("lead required");
    // An idle poll should not rewrite the project snapshot just for presence.
    if (now - me.seen >= renew) me.seen = now;
    const missing: string[] = [];
    if (names && !selected) {
      const owned = directWorkers(s, me);
      selected = [];
      for (const name of new Set(names)) {
        const binding = owned.find((m) => m.status !== "ended" && m.worker?.name === name)?.worker;
        if (binding) selected.push(binding.run);
        else missing.push(name);
      }
    }
    const { workers, messages } = progress(project, s, me, selected);
    // Omitted leaves ordinary waits unchanged. Null asks for an initial roster,
    // including an empty one. Keep the new roster key with the selected runs.
    const view = roster_key === undefined ? undefined : projectLeads(s.members, me, now, lease);
    const selection = { ...(selected && { runs: selected }), ...(view && { roster_key: view.roster_key }) };
    return { workers, messages, missing, selection, ...(view && view.roster_key !== roster_key && { leads: view.leads }) };
  });
  for (;;) {
    let result;
    // Never hold the mailbox guard while checking that the session still qualifies.
    try { result = live ? await retryBusy(poll, "mail", live) : poll(); }
    catch (error) {
      // The wait owns its deadline. Zero skips the next poll after contention retries.
      const left = deadline - performance.now();
      if (!(error instanceof TeamError) || error.message !== "busy" || left <= 0) throw error;
      await pause(Math.min(40, renew, left / 2));
      if (performance.now() >= deadline) throw error;
      continue;
    }
    const left = deadline - performance.now();
    if (left <= 0 || result.leads !== undefined || result.messages.length || result.missing.length || result.workers.some((w) => w.notice || w.turns.length)) return result;
    await pause(Math.min(500, renew, left));
  }
}
