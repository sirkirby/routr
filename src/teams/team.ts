// Internal entry for verified integrations. No automatic registration or environment-based role inference.
import { projectStore } from "./store.ts";
import { inbox, receive, sent, submit } from "./mail.ts";
import { current, describe, end, join, reserve, reportLaunch, roster, type Caller, type Reservation } from "./participants.ts";

export function team(cwd: string, { clock = Date.now, lease = 120_000 } = {}) {
  if (!Number.isSafeInteger(lease) || lease < 1) throw new Error("invalid lease");
  const project = projectStore(cwd, clock);
  return {
    join: (who: Caller, previous?: string) => project.edit((s, now) => join(s.members, who, now, previous)),
    roster: (who: Caller) => project.edit((s, now) => roster(s.members, current(s.members, who, now), now, lease)),
    describe: (who: Caller, text: string) => project.edit((s, now) => describe(current(s.members, who, now), text)),
    leave: (who: Caller) => project.edit((s, now) => end(s.members, current(s.members, who, now))),
    message: (who: Caller, action: Parameters<typeof submit>[3]) => project.edit((s, now) => submit(s, current(s.members, who, now), now, action)),
    status: (who: Caller, id: string) => project.edit((s, now) => sent(s, current(s.members, who, now), now, id, false)),
    cancel: (who: Caller, id: string) => project.edit((s, now) => sent(s, current(s.members, who, now), now, id, true)),
    inbox: (who: Caller, open = false) => project.edit((s, now) => inbox(s, current(s.members, who, now), open ? "open" : "unread")),
    read: (who: Caller, id: string) => project.edit((s, now) => receive(s, current(s.members, who, now), id, "read")),
    ack: (who: Caller, id: string) => project.edit((s, now) => receive(s, current(s.members, who, now), id, "ack")),
    reserve: (who: Caller, worker: Reservation) => project.edit((s, now) => reserve(s.members, current(s.members, who, now), worker)),
    launch: (who: Caller, run: string, result: Parameters<typeof reportLaunch>[3], reconciled = false) =>
      project.edit((s, now) => reportLaunch(s.members, current(s.members, who, now), run, result, reconciled)),
  };
}
