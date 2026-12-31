// A lead's shell names a single session. Hook integrations can normalize
// alternate spellings, but a command needs neither hooks nor a server.
import { envOn, shellHarnesses, shellSession } from "../platform/worker-env.ts";
import { leadHarness } from "./leads.ts";
import { inbox } from "./mail.ts";
import { defaultLease, end, enrol, findOrMake, workerOf, type Origin, type Run } from "./participants.ts";
import { recorded, retireGone } from "./run.ts";
import { projectIfAny, retryBusy, TeamError, type Project } from "./store.ts";

export function leadShell(env: NodeJS.ProcessEnv): Origin | string {
  if (envOn(env, "ROUTR_WORKER") === "1") return "this is a worker shell. Use routr ask or routr mail";
  const named = shellHarnesses(env);
  if (!named.length) return "no harness session named. Run this in your lead session's shell";
  if (named.length > 1) return "multiple harnesses named. Run this in a shell started by just one harness";
  const harness = named[0]!, spell = leadHarness(harness)?.spell;
  const ids = new Set(shellSession(env, harness).flatMap(id => id ? [spell?.(id) ?? id] : []));
  if (ids.size !== 1) return "conflicting session names. Run this in the lead's own shell";
  return { harness, session: [...ids][0]! };
}

// Resolve the project once before launch prepares any worker environment.
// The store rechecks that checkout inside each guarded edit, even after a slow start.
export function launchTeam(cwd: string, { env = process.env, clock = Date.now } = {}) {
  const origin = leadShell(env);
  if (typeof origin === "string") return;
  const project = projectIfAny(cwd, clock, "project");
  if (!project) return;
  return {
    project: project.project,
    // Membership starts once launch has left a record.
    joinTeam: (worker: Run) => retryBusy(() => project.edit((s, now, archived) => {
      const me = findOrMake(s, origin, now);
      if (!me) return;
      retireGone(project, s.members, me);
      const state = recorded(project, worker);
      if (state === "busy") throw new TeamError("busy");
      if (state !== "here") return;
      return { participant: enrol(s.members, me, worker, now, archived) };
    }), "mail"),
    // A failed start or a second launch into the worker's pane with --isolated.
    leaveTeam: (worker: Run) => retryBusy(() => project.edit((s, now) => {
      const me = findOrMake(s, origin, now), m = me && workerOf(s.members, worker);
      if (me && m?.worker?.owner === me.id) end(s.members, m);
    }), "mail"),
  };
}

// Poll only the launching session's project, even when a watched worker runs
// elsewhere. The wait itself still decides which workers' news to report.
export function workerQuestions({ env = process.env, clock = Date.now, cwd = process.cwd() } = {}) {
  const origin = leadShell(env);
  let project: Project | null | undefined, retry = 0;
  return () => {
    const empty = { questions: [], unread: false };
    if (typeof origin === "string") return empty;
    try {
      if (project === undefined && clock() >= retry) {
        retry = clock() + 5000;
        project = projectIfAny(cwd, clock, "project");
      }
      if (!project) return { questions: [], unread: project === undefined };
      const store = project;
      return store.edit((s, now) => {
        const me = findOrMake(s, origin, now, { renew: defaultLease / 2 });
        if (!me) return empty;
        retireGone(store, s.members, me);
        const names = new Map(s.members.flatMap(m => m.status === "open" && m.worker?.owner === me.id ? [[m.id, m.worker.name] as const] : []));
        const questions = inbox(s, me, "open").flatMap(m => m.request && names.has(m.sender) ? [{ name: names.get(m.sender)!, question: m.message_id }] : []);
        return { questions, unread: false };
      });
    } catch { return { questions: [], unread: true }; }
  };
}
