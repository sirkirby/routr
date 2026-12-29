// A project takes part for each lead harness whose teams are on: one choice a harness, kept under its key in
// the lead table. A start is a short-lived rendezvous between a harness's startup hook and a newly connected
// server of its own. A racing end takes precedence over either.
import { fields } from "../platform/fields.ts";
import { leadHarness } from "./leads.ts";
import { digest, end, exact, identifier, newId, timestamp, join, current, retiredSession, sameSession, type Archived, type Caller, type Member } from "./participants.ts";

type Start = { route: string; issued: number };
// installation: the harness's switch when the project began to take part. generation: this project's own,
// new each time it begins again, so no route of an earlier time is one of a later.
export type Participation = { installation: string; generation: string; starts: Start[] };
export const startLimit = 256;
export const validStart = (event: Start, now: number) => now >= event.issued && now - event.issued < 10_000;

function starts(value: unknown): value is Start[] {
  return Array.isArray(value) && value.length <= startLimit && value.every(item => {
    const e = fields(item);
    return exact(e, ["route", "issued"]) && digest(e.route) && timestamp(e.issued);
  });
}
function validParticipation(value: unknown): value is Participation {
  const p = fields(value);
  return exact(p, ["installation", "generation", "starts"]) && identifier(p.installation) && identifier(p.generation) && starts(p.starts) &&
    new Set(p.starts.map(e => e.route)).size === p.starts.length;
}
// Never an empty table: a project that takes part for no harness has none.
export function validLeads(value: unknown): value is Record<string, Participation> {
  const all = fields(value), keys = Object.keys(all);
  return !!value && typeof value === "object" && !Array.isArray(value) && keys.length > 0 &&
    keys.every(harness => leadHarness(harness) && validParticipation(all[harness]));
}

type Choice = { members: Member[]; leads?: Record<string, Participation>; excluded?: true };
export const chosen = (s: Pick<Choice, "leads">, harness: string | undefined) =>
  harness !== undefined && s.leads && Object.hasOwn(s.leads, harness) ? s.leads[harness] : undefined;

// A fresh session of a harness whose calls are proven one by one may announce itself without proving
// ownership of any worker or acquiring an existing participant's address.
export function joinCall(s: Choice, who: Caller, route: string, now: number, archived: Archived) {
  if (!chosen(s, who.harness) || s.excluded || who.role !== "lead" || !digest(route) || retiredSession(who, archived) ||
    s.members.some(m => m.route === route || sameSession(m, who))) return;
  const result = join(s.members, who, now, undefined, archived);
  if (result.state !== "joined") return;
  const me = current(s.members, who, now);
  me.route = route;
  return me.id;
}

// Every harness's, or one's: its leads leave with their workers, and the project's choice for it goes.
export function withdraw(s: Choice, harness?: string) {
  for (const m of s.members)
    if (m.route && (!harness || harness === m.harness)) end(s.members, m);
  if (harness && s.leads) delete s.leads[harness];
  if (!harness || s.leads && !Object.keys(s.leads).length) delete s.leads;
}
// Rotate a project's permission on the first access after a global change, for each harness by its own
// switch. Exclusion is local to the common Git directory and survives upgrades. Any caller's operation
// takes a choice away, which only frees room. Only an operation of the harness's own session (`caller`)
// writes one: another harness's switch never costs a lead the room it reads its mail or quits in.
export function followInstallation(s: Choice, switches: Record<string, string | null>, caller: string) {
  for (const [harness, installation] of Object.entries(switches)) {
    const prior = chosen(s, harness);
    if (prior && prior.installation !== installation) withdraw(s, harness);
    if (harness === caller && installation && !s.excluded && !chosen(s, harness))
      (s.leads ??= {})[harness] = { installation, generation: newId(), starts: [] };
  }
}
