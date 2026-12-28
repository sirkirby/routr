// Internal entry for verified integrations. No automatic registration or environment-based role inference.
import { answerAndContinue, available, checkAddress, checkReservation, confirmedRun } from "./run.ts";
import { wait } from "./wait.ts";
import type { Enrollment } from "../launch/launch.ts";
import { projectStore, retryBusy } from "./store.ts";
import { pair } from "./peers.ts";
import { setPeers, peerHistory, inbox, receive, sent, submit } from "./mail.ts";
import { approvalRoute, current, defaultLease, describe, end, join, reserve, reportLaunch, roster, settlementOwner, type Caller, type Member, type Reservation } from "./participants.ts";

export function team(cwd: string, { clock = Date.now, lease = defaultLease } = {}) {
  if (!Number.isSafeInteger(lease) || lease < 1) throw new Error("invalid lease");
  const project = projectStore(cwd, clock, "claude");
  const actor = (members: Member[], who: Caller, now: number) => {
    const me = current(members, who, now);
    checkAddress(project, me);
    return me;
  };
  const bind = (who: Caller, worker: Reservation, hook?: string) => project.edit((s, now, archived) => {
    const owner = actor(s.members, who, now);
    if (approvalRoute(owner) !== hook) throw new Error("lead changed");
    checkReservation(project, worker);
    return reserve(s.members, owner, worker, archived);
  });
  const enrollment = (who: Caller, isolated: boolean, approval?: { current?: () => Promise<boolean>; hook: string }): Enrollment => async (worker) => {
    // Check that the session still qualifies before every attempt and the
    // approving hook inside the guard. A clear can leave both session and server intact.
    const participant = await retryBusy(() => bind(who, { ...worker, isolated }, approval?.hook), 4, approval?.current);
    // Once reserved, record the outcome even if the lead has since cleared.
    return (result) => retryBusy(() => project.edit((s, now) => {
      const owner = settlementOwner(s.members, who, now), member = s.members.find((m) => m.id === participant);
      if (member?.worker?.owner !== owner.id || member.worker.run !== worker.run) throw new Error("unknown reservation");
      // A prompt receipt alone cannot bind the wrong or unreadable retained session.
      const confirmed = result === "accepted" && !confirmedRun(project, member) ? "uncertain" : result;
      reportLaunch(s.members, owner, worker.run, confirmed);
      return confirmed;
    }));
  };
  return {
    enrollment,
    wait: (who: Caller, options?: Parameters<typeof wait>[2]) => wait(project, who, options, lease),
    join: (who: Caller, previous?: string) => project.edit((s, now, archived) => join(s.members, who, now, previous, archived)),
    roster: (who: Caller) => project.edit((s, now) => {
      const me = actor(s.members, who, now);
      return roster(s.members, me, now, lease, (m) => available(project, m), (m) => !!pair(s.pairs, me.id, m.id)?.active);
    }),
    peers: (who: Caller, left: string, right: string, allow: boolean) => project.edit((s, now) => {
      const me = actor(s.members, who, now);
      setPeers(s, me, left, right, allow, m => checkAddress(project, m));
    }),
    peerHistory: (who: Caller, id?: string) => project.edit((s, now) => peerHistory(s, actor(s.members, who, now), id)),
    describe: (who: Caller, text: string) => project.edit((s, now) => describe(actor(s.members, who, now), text)),
    leave: (who: Caller) => project.edit((s, now) => end(s.members, current(s.members, who, now))),
    retire: (who: Caller, run: string) => project.edit((s, now) => {
      const owner = actor(s.members, who, now);
      const m = s.members.find((p) => p.worker?.run === run);
      if (!m?.worker || m.worker.owner !== owner.id || m.worker.launch !== "accepted") throw new Error("unknown run");
      end(s.members, m);
    }),
    answerAndContinue: (who: Caller, action: Parameters<typeof answerAndContinue>[2]) => answerAndContinue(project, who, action),
    message: (who: Caller, action: Parameters<typeof submit>[3]) => project.edit((s, now) => submit(s, actor(s.members, who, now), now, action, (m) => available(project, m, { strict: true }), m => available(project, m))),
    status: (who: Caller, id: string) => project.edit((s, now) => sent(s, actor(s.members, who, now), now, id, false, m => available(project, m))),
    cancel: (who: Caller, id: string) => project.edit((s, now) => sent(s, actor(s.members, who, now), now, id, true, m => available(project, m))),
    inbox: (who: Caller, open = false) => project.edit((s, now) => inbox(s, actor(s.members, who, now), open ? "open" : "unread")),
    read: (who: Caller, id: string) => project.edit((s, now) => receive(s, actor(s.members, who, now), id, "read")),
    ack: (who: Caller, id: string) => project.edit((s, now) => receive(s, actor(s.members, who, now), id, "ack")),
    reserve: bind,
    launch: (who: Caller, run: string, result: Parameters<typeof reportLaunch>[3], reconciled = false) =>
      project.edit((s, now) => reportLaunch(s.members, actor(s.members, who, now), run, result, reconciled)),
  };
}
