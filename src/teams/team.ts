// Internal entry for verified integrations. No automatic registration or environment-based role inference.
import { available, checkAddress, checkReservation } from "./run.ts";
import { wait } from "./wait.ts";
import { projectStore } from "./store.ts";
import { inbox, receive, sent, submit } from "./mail.ts";
import { current, describe, end, join, reserve, reportLaunch, roster, type Caller, type Member, type Reservation } from "./participants.ts";

export function team(cwd: string, { clock = Date.now, lease = 120_000 } = {}) {
  if (!Number.isSafeInteger(lease) || lease < 1) throw new Error("invalid lease");
  const project = projectStore(cwd, clock);
  const actor = (members: Member[], who: Caller, now: number) => {
    const me = current(members, who, now);
    checkAddress(project, me);
    return me;
  };
  return {
    wait: (who: Caller, options?: Parameters<typeof wait>[2]) => wait(project, who, options),
    join: (who: Caller, previous?: string) => project.edit((s, now) => join(s.members, who, now, previous)),
    roster: (who: Caller) => project.edit((s, now) => roster(s.members, actor(s.members, who, now), now, lease, (m) => available(project, m))),
    describe: (who: Caller, text: string) => project.edit((s, now) => describe(actor(s.members, who, now), text)),
    leave: (who: Caller) => project.edit((s, now) => end(s.members, current(s.members, who, now))),
    retire: (who: Caller, run: string) => project.edit((s, now) => {
      const owner = actor(s.members, who, now);
      const m = s.members.find((p) => p.worker?.run === run);
      if (!m?.worker || m.worker.owner !== owner.id || m.worker.launch !== "accepted") throw new Error("unknown run");
      end(s.members, m);
    }),
    message: (who: Caller, action: Parameters<typeof submit>[3]) => project.edit((s, now) => submit(s, actor(s.members, who, now), now, action, (m) => checkAddress(project, m))),
    status: (who: Caller, id: string) => project.edit((s, now) => sent(s, actor(s.members, who, now), now, id, false)),
    cancel: (who: Caller, id: string) => project.edit((s, now) => sent(s, actor(s.members, who, now), now, id, true)),
    inbox: (who: Caller, open = false) => project.edit((s, now) => inbox(s, actor(s.members, who, now), open ? "open" : "unread")),
    read: (who: Caller, id: string) => project.edit((s, now) => receive(s, actor(s.members, who, now), id, "read")),
    ack: (who: Caller, id: string) => project.edit((s, now) => receive(s, actor(s.members, who, now), id, "ack")),
    reserve: (who: Caller, worker: Reservation) => project.edit((s, now) => {
      checkReservation(project, worker);
      return reserve(s.members, actor(s.members, who, now), worker);
    }),
    launch: (who: Caller, run: string, result: Parameters<typeof reportLaunch>[3], reconciled = false) =>
      project.edit((s, now) => reportLaunch(s.members, actor(s.members, who, now), run, result, reconciled)),
  };
}
