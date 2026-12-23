// Internal entry for verified integrations. No automatic registration or environment-based role inference.
import { projectStore } from "./store.ts";
import { current, describe, end, join, reserve, reportLaunch, roster, type Caller, type Reservation } from "./participants.ts";

export function team(cwd: string, { clock = Date.now, lease = 120_000 } = {}) {
  if (!Number.isSafeInteger(lease) || lease < 1) throw new Error("invalid lease");
  const project = projectStore(cwd, clock);
  return {
    join: (who: Caller, previous?: string) => project.edit((s, now) => join(s.members, who, now, previous)),
    roster: (who: Caller) => project.edit((s, now) => roster(s.members, current(s.members, who, now), now, lease)),
    describe: (who: Caller, text: string) => project.edit((s, now) => describe(current(s.members, who, now), text)),
    leave: (who: Caller) => project.edit((s, now) => end(s.members, current(s.members, who, now))),
    reserve: (who: Caller, worker: Reservation) => project.edit((s, now) => reserve(s.members, current(s.members, who, now), worker)),
    launch: (who: Caller, run: string, result: Parameters<typeof reportLaunch>[3], reconciled = false) =>
      project.edit((s, now) => reportLaunch(s.members, current(s.members, who, now), run, result, reconciled)),
  };
}
