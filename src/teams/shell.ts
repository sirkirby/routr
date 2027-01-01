// A lead's shell names a single session. Hook integrations can normalize
// alternate spellings, but a command needs neither hooks nor a server.
import { HARNESSES } from "../harnesses/harnesses.ts";
import { leadPlace, samePlace } from "../launch/backends.ts";
import { entryLocation, location, remember, sameOccupant, type Clients } from "./wake.ts";
import { processClaim, type Starter } from "../platform/process-claim.ts";
import { envOn, shellHarnesses, shellSession } from "../platform/worker-env.ts";
import { shellRun, type Stored } from "../workers/worker-record.ts";
import { hookReviewPending } from "./codex-trust.ts";
import { codexReviewWarning, leadHarness } from "./leads.ts";
import { inbox } from "./mail.ts";
import { end, enrol, findOrMake, forgetListener, leadActivity, newId, reachable, registerListener, renewalDue, sessionKey, sessionMember, workerOf, type Member, type Origin, type Place, type Run } from "./participants.ts";
import { recorded, retireGone } from "./run.ts";
import { projectIfAny, mailboxHere, retryBusy, TeamError, TeamFolderError, workerProject, type Mailbox, type State } from "./store.ts";

export const workerShell = (env: NodeJS.ProcessEnv) => envOn(env, "ROUTR_WORKER") === "1";

export function leadShell(env: NodeJS.ProcessEnv): Origin | string {
  if (workerShell(env)) return "this is a worker shell. Use routr ask, routr inbox or routr message";
  const named = shellHarnesses(env);
  if (!named.length) return "no harness session named. Run this in your lead session's shell";
  if (named.length > 1) return "multiple harnesses named. Run this in a shell started by just one harness";
  const harness = named[0]!, spell = leadHarness(harness)?.spell;
  const ids = new Set(shellSession(env, harness).flatMap(id => id ? [spell?.(id) ?? id] : []));
  if (ids.size !== 1) return "conflicting session names. Run this in the lead's own shell";
  return { harness, session: [...ids][0]! };
}

// Launch ownership is independent of team membership, isolation and trace settings.
export function launchOwner(env: NodeJS.ProcessEnv) {
  const origin = leadShell(env);
  if (typeof origin !== "string") try { return sessionKey(origin); } catch { /* invalid session */ }
  return null;
}

// A clear can give the original session name to a different lead. Match the run to
// its owner's address first. No membership (including --isolated) leaves the launch
// session as the evidence. Share one snapshot per project within a synchronous look.
export function teamOwnership(origin: Origin | string, clock: () => number) {
  const projects = new Map<string, { members: Member[]; lead?: string } | null>();
  return (record: Stored) => {
    const project = record.team_project, run = shellRun(record);
    if (typeof project !== "string" || !run || typeof origin === "string") return;
    if (!projects.has(project)) {
      try {
        projects.set(project, workerProject(record, clock)?.read(({ members }) =>
          ({ members, lead: sessionMember(members, origin)?.id })) ?? null);
      } catch { projects.set(project, null); }
    }
    const team = projects.get(project);
    const member = team && workerOf(team.members, { name: record.name, run });
    if (member?.worker) return member.worker.owner === team?.lead;
  };
}

// Other commands can also be the first one after a move or a notice. Check
// on entry: a command that was already running when a notice arrived (in
// particular a background wait) must not rearm the notice on its way out.
export async function refreshHere(refresh: "entry" | "activity") {
  const origin = leadShell(process.env);
  if (typeof origin === "string") return;
  const project = mailboxHere(process.cwd());
  if (!project) return;
  const current = (s: State) => {
    const me = sessionMember(s.members, origin);
    if (me && !me.pause && me.status !== "ended") return me;
  };
  const me = project.read(current), here = leadPlace(process.env);
  if (!me) return;
  const moved = refresh === "entry" && (here ? here.in === "pane" || !samePlace(me.place, here) : !!me.place);
  const place = moved ? await entryLocation(origin) : me.place;
  const changed = moved && !sameOccupant(me.place, place);
  if (!changed && !me.queue) return;
  project.edit((s, now) => {
    const live = current(s);
    if (live?.id !== me.id || live.seen !== me.seen) return;
    // A queue claimed during the terminal lookup must still cover this command.
    if (me.queue && live.queue?.seen === me.queue.seen && live.queue.sending === me.queue.sending) leadActivity(live, now);
    if (changed) remember(s.members, live, place);
  });
}

export function teamWarning() {
  const origin = leadShell(process.env);
  if (typeof origin !== "string" && origin.harness === "codex" && hookReviewPending())
    return codexReviewWarning;
}

// The count is a look at this shell's existing address, even on a command that failed.
// It never joins, refreshes presence, or marks a message as presented.
export function unreadHere() {
  const origin = leadShell(process.env);
  if (typeof origin === "string") return;
  return mailboxHere(process.cwd())?.read(s => {
    const me = sessionMember(s.members, origin);
    if (me && !me.pause && me.status !== "ended") return inbox(s, me, "unread").length;
  });
}

// Resolve the project once before launch prepares any worker environment.
// The store rechecks that checkout inside each guarded edit, even after a slow start.
export function launchTeam(cwd: string, { env = process.env, clock = Date.now, ...clients }: Clients & { env?: NodeJS.ProcessEnv; clock?: () => number } = {}) {
  const origin = leadShell(env);
  if (typeof origin === "string") return;
  const project = projectIfAny(cwd, clock);
  if (!project) return;
  return {
    project: project.project,
    // Membership starts once launch has left a record.
    joinTeam: async (worker: Run) => {
      const place = await location(env, origin, clients);
      return retryBusy(() => project.edit((s, now, archived) => {
        const me = findOrMake(s, origin, now);
        if (!me) return;
        remember(s.members, me, place);
        retireGone(project, s.members);
        const state = recorded(project, worker);
        if (state === "busy") throw new TeamError("busy");
        if (state !== "here") return;
        const participant = enrol(s.members, me, worker, now, archived);
        return participant ? { participant } : undefined;
      }), "mail");
    },
    leaveTeam: (worker: Run) => leaveTeam(project, worker),
  };
}

// A pane keeps its original shell and mailbox even when the caller has no team.
function leaveTeam(project: Mailbox, worker: Run) {
  return retryBusy(() => project.edit(s => {
    const member = workerOf(s.members, worker);
    if (member) end(s.members, member);
  }), "mail");
}
export function leaveRecorded(record: Stored, run: string) {
  const project = workerProject(record, Date.now);
  if (project) return leaveTeam(project, { name: record.name, run });
}

// Record just what this wait returns. A later arrival, even during close, still needs its own signal.
function closeWait(s: State, origin: Origin, id: string, shown: Set<string>) {
  const me = sessionMember(s.members, origin);
  if (!me?.listeners?.some(l => l.id === id)) return;
  // Unlike the foreground wait tool, a shell wait can finish in the background. Where that starts a turn
  // the lead is told, as by listing its inbox: no continuation, and the prompt note stays for unread mail.
  if (shown.size && HARNESSES[origin.harness].wake.background === "yes") inbox(s, me, "list", shown);
  forgetListener(me, id);
}

// Only the listener joins, and only in the caller's checkout. Every poll requires the
// original registration: a session end or /clear must not let an old shell follow the address.
export async function listen(env: NodeJS.ProcessEnv, clock: () => number, starter: Starter, place?: Place) {
  const origin = leadShell(env);
  if (typeof origin === "string") throw new TeamError(origin);
  const project = projectIfAny(process.cwd(), clock);
  if (!project) throw new TeamError("no Git project here. Run this in your project's checkout");
  const claim = processClaim(), id = newId();
  const first = await retryBusy(() => project.edit((s, now) => {
    const me = findOrMake(s, origin, now);
    if (!me) throw new TeamError("could not find this lead. Check routr team");
    retireGone(project, s.members);
    remember(s.members, me, place);
    registerListener(me, { ...claim, id, at: now });
    return inbox(s, me, "unread");
  }), "mail");
  const look = (s: State, now: number, renew: boolean) => {
    if (!s.members.length) throw new TeamError("unavailable");
    const me = sessionMember(s.members, origin), listener = me?.listeners?.find(l => l.id === id);
    if (!me || !listener) throw new TeamError("this session is no longer listening. Check routr team");
    const due = renewalDue(me, listener, now, starter());
    if (!renew && (due || !reachable(me))) return;
    if (renew) {
      // Keep roster presence without treating a heartbeat as a new lead command. Only a wait that sees its
      // session still there speaks for the lead.
      if (!reachable(me) && !findOrMake(s, origin, now)) throw new TeamError("lead unavailable");
      if (starter() === "there") me.seen = Math.max(me.seen, now);
      if (due) listener.at = now;
    }
    return inbox(s, me, "unread");
  };
  let missingSince: number | undefined;
  return {
    first, project: project.project,
    async poll(deadline: number) {
      try {
        const messages = project.read((s, now) => look(s, now, false)) ?? await retryBusy(() => project.edit((s, now) => look(s, now, true)!), "mail");
        missingSince = undefined;
        return messages;
      } catch (error) {
        // Keep looking at workers during a short outage. A revoked registration is final.
        if (!(error instanceof TeamFolderError || error instanceof TeamError && ["busy", "unavailable"].includes(error.message))) throw error;
        const now = clock();
        missingSince ??= now;
        if (now >= deadline || now - missingSince >= 2_000) throw new TeamError("your team's mail could not be read. Check routr team, then listen again");
        return [];
      }
    },
    close: (shown: Set<string>) => retryBusy(() => project.edit(s => closeWait(s, origin, id, shown)), "mail"),
  };
}

// One wait can cover several launch projects. Checking workers makes no lead: a session that is no member of a
// project owns no worker there. Where it is one, the wait refreshes it once and renews only a live wait, so an end
// or a clear during the wait gives this shell no lead.
type Watch = { starter: Starter; place?: Place; close: ((shown: Set<string>) => void)[]; listening?: string };
export function workerQuestions(watched: { record: Record<string, unknown> | null }[], { env = process.env, clock = Date.now } = {}, watch?: Watch) {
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
  const unjoined = new Set<Mailbox>(), id = newId();
  const runs = new Set(watched.flatMap(w => w.record ? [shellRun(w.record)] : []));
  for (const store of projects.values()) {
    try {
      store.edit((s, now) => {
        if (!sessionMember(s.members, origin)) return;
        const me = findOrMake(s, origin, now);
        if (!me) return;
        retireGone(store, s.members);
        if (!watch || watch.listening === store.project) return;
        remember(s.members, me, watch.place);
        const mine = s.members.flatMap(m => m.status === "open" && m.worker?.owner === me.id && runs.has(m.worker.run) ? [m.worker.run] : []);
        if (mine.length) {
          registerListener(me, { ...processClaim(now), id, runs: mine });
          watch.close.push(shown => store.edit(s => closeWait(s, origin, id, shown)));
        }
      });
    } catch { unjoined.add(store); }
  }
  // A lead whose tool server dropped while it waits is still this shell's: one edit takes its mail back.
  const dropped = (me: Member) => me.status === "detached" && !me.pause && !reachable(me);
  const due = (me: Member, now: number) => {
    const mine = watch && me.listeners?.find(l => l.id === id);
    return !!mine && renewalDue(me, mine, now, watch.starter());
  };
  const repair = (store: Mailbox) => store.edit((s, now) => {
    const me = sessionMember(s.members, origin);
    if (me && dropped(me)) findOrMake(s, origin, now);
    const waiting = me?.listeners?.find(l => l.id === id);
    if (me && waiting && due(me, now)) waiting.at = now;
  });
  return () => {
    const questions: { name: string; message_id: string }[] = [];
    let unread = failed;
    const names = new Set(watched.map(w => w.record?.name));
    for (const store of projects.values()) {
      try {
        if (store.read((s, now) => {
          const me = sessionMember(s.members, origin);
          return !!me && (dropped(me) || due(me, now));
        })) repair(store);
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
          return inbox(s, me, "open").flatMap(m => m.request && workers.has(m.sender) ? [{ name: workers.get(m.sender)!, message_id: m.message_id }] : []);
        });
        questions.push(...found);
      } catch { unread = true; }
    }
    return { questions, unread };
  };
}
