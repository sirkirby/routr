// A start is a short-lived rendezvous between the harness's startup hook
// and a newly connected server. A racing end takes precedence over either.
import { fields } from "../platform/fields.ts";
import { digest, end, exact, identifier, newId, timestamp, type Member } from "./participants.ts";

type Start = { route: string; issued: number };
export type Participation = { installation?: string; generation: string; starts: Start[] };
export const startLimit = 256;
export const validStart = (event: Start, now: number) => now >= event.issued && now - event.issued < 10_000;

function starts(value: unknown): value is Start[] {
  return Array.isArray(value) && value.length <= startLimit && value.every(item => {
    const e = fields(item);
    return exact(e, ["route", "issued"]) && digest(e.route) && timestamp(e.issued);
  });
}
export function validParticipation(value: unknown): value is Participation {
  const p = fields(value);
  if (Object.hasOwn(p, "installation") && !identifier(p.installation)) return false;
  return exact(p, ["generation", "starts", ...(p.installation ? ["installation"] : [])]) && identifier(p.generation) && starts(p.starts) &&
    new Set(p.starts.map(e => e.route)).size === p.starts.length;
}

// Rotate a project's permission on the first access after a global change.
// Exclusion is local to the common Git directory and survives upgrades.
type Choice = { members: Member[]; participation?: Participation; excluded?: true };
export function withdraw(s: Choice) {
  for (const m of s.members) if (m.route) end(s.members, m);
  delete s.participation;
}
export function followInstallation(s: Choice, installation: string | null) {
  if (s.participation?.installation && s.participation.installation !== installation) withdraw(s);
  if (installation && !s.excluded && !s.participation)
    s.participation = { generation: newId(), installation, starts: [] };
}
