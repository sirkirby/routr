// A lead's shell names a single session. Hook integrations can normalize
// alternate spellings, but a command needs neither hooks nor a server.
import { envOn, shellHarnesses, shellSession } from "../platform/worker-env.ts";
import { leadHarness } from "./leads.ts";
import { inbox } from "./mail.ts";
import { end, enrol, findOrMake, reachable, sessionMember, workerOf, type Member, type Origin, type Run } from "./participants.ts";
import { recorded, retireGone } from "./run.ts";
import { projectIfAny, retryBusy, TeamError, workerProject, type Mailbox } from "./store.ts";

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
      retireGone(project, s.members);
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

// One wait can cover several launch projects. A wait makes no lead: a session that is no member of a
// project owns no worker there. Where it is one, the wait refreshes it once and then only reads, so an end
// or a clear during the wait gives this shell no lead.
export function workerQuestions(watched: { record: Record<string, unknown> | null }[], { env = process.env, clock = Date.now } = {}) {
  const origin = leadShell(env), projects = new Map<string, Mailbox>();
  let failed = false;
  if (typeof origin === "string") return () => ({ questions: [], unread: false });
  for (const { record } of watched) {
    if (!record) { failed = true; continue; }
    try {
      if (typeof record.team_project === "string" && projects.has(record.team_project)) continue;
      const store = workerProject(record, clock);
      if (store) projects.set(store.project, store);
    } catch { failed = true; }
  }
  const unjoined = new Set<Mailbox>();
  for (const store of projects.values()) {
    try {
      store.edit((s, now) => {
        if (!sessionMember(s.members, origin)) return;
        if (findOrMake(s, origin, now)) retireGone(store, s.members);
      });
    } catch { unjoined.add(store); }
  }
  // A lead whose tool server dropped while it waits is still this shell's: one edit takes its mail back.
  const dropped = (me: Member) => me.status === "detached" && !me.pause && !reachable(me);
  const repair = (store: Mailbox) => store.edit((s, now) => {
    const me = sessionMember(s.members, origin);
    if (me && dropped(me)) findOrMake(s, origin, now);
  });
  return () => {
    const questions: { name: string; question: string }[] = [];
    let unread = failed;
    const names = new Set(watched.map(w => w.record?.name));
    for (const store of projects.values()) {
      try {
        if (store.read(s => { const me = sessionMember(s.members, origin); return !!me && dropped(me); })) repair(store);
        const found = store.read(s => {
          const me = sessionMember(s.members, origin);
          // A busy first edit can recover on a read if this session already
          // has a lead. Never retry the join after the wait has started.
          if (!me || !reachable(me)) {
            // Dropped again since the repair above: say this look could not read, the next one repairs.
            if (unjoined.has(store) || me && dropped(me)) unread = true;
            return [];
          }
          unjoined.delete(store);
          const workers = new Map<string, string>();
          for (const m of s.members) {
            if (m.status !== "open" || m.worker?.owner !== me.id || !names.has(m.worker.name)) continue;
            const state = recorded(store, m.worker);
            if (state === "busy" || state === "unknown") unread = true;
            if (state === "here") workers.set(m.id, m.worker.name);
          }
          return inbox(s, me, "open").flatMap(m => m.request && workers.has(m.sender) ? [{ name: workers.get(m.sender)!, question: m.message_id }] : []);
        });
        questions.push(...found);
      } catch { unread = true; }
    }
    return { questions, unread };
  };
}
