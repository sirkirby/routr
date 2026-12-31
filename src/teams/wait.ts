// A lead's short wait for mail and for a change among the project's leads. What a worker is
// doing is the worker commands' to say (routr wait), on every backend alike.
import { processClaim } from "../platform/process-claim.ts";
import { inbox } from "./mail.ts";
import { defaultLease, digest, forgetListener, newId, projectLeads, registerListener, type Member } from "./participants.ts";
import { retireGone } from "./run.ts";
import { retryBusy, TeamError, type Project, type State } from "./store.ts";

type Options = { roster_key?: string | null; timeout?: number; pause?: (ms: number) => Promise<void> };
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function waitForMember(project: Project, member: (s: State, now: number) => Member | undefined,
  { roster_key, timeout = 0, pause = sleep }: Options, lease = defaultLease, live?: () => Promise<boolean>) {
  if (roster_key != null && !digest(roster_key) || !Number.isSafeInteger(timeout) || timeout < 0) throw new TeamError("invalid selection");
  const deadline = performance.now() + timeout, renew = Math.ceil(lease / 2);
  const id = newId();
  let waiting: string | undefined;
  const poll = () => project.edit((s, now) => {
    const me = member(s, now);
    if (!me || me.worker) throw new TeamError("lead required");
    // An idle poll should not rewrite the project snapshot just for presence.
    if (now - me.seen >= renew) me.seen = now;
    retireGone(project, s.members);
    const messages = inbox(s, me, "present");
    // Omitted leaves the leads out. Null asks for an initial roster, including an empty one.
    const view = roster_key === undefined ? undefined : projectLeads(s.members, me, now, lease);
    if (!waiting && timeout && !messages.length && (!view || view.roster_key === roster_key)) {
      registerListener(me, { ...processClaim(now), id, tool: true });
      waiting = me.id;
    }
    return { messages, ...(view && { selection: { roster_key: view.roster_key } }), ...(view && view.roster_key !== roster_key && { leads: view.leads }) };
  });
  try {
    for (;;) {
      let result;
      // The check between polls runs outside the mailbox guard.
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
      if (left <= 0 || result.leads !== undefined || result.messages.length) return result;
      await pause(Math.min(500, renew, left));
    }
  } finally {
    if (waiting) try { project.edit(s => forgetListener(s.members.find(m => m.id === waiting), id)); } catch { /* expires */ }
  }
}
