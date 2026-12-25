// A start is a short-lived rendezvous between the harness's startup hook
// and a newly connected server. A racing end takes precedence over either.
import { fields } from "../platform/fields.ts";
import { digest, exact, identifier, timestamp } from "./participants.ts";

type Event = { route: string; issued: number };
export type Participation = { generation: string; starts: Event[]; ends: Event[] };
export const startLimit = 256;
export const validStart = (event: Event, now: number) => now >= event.issued && now - event.issued < 10_000;

function events(value: unknown): value is Event[] {
  return Array.isArray(value) && value.length <= startLimit && value.every(item => {
    const e = fields(item);
    return exact(e, ["route", "issued"]) && digest(e.route) && timestamp(e.issued);
  });
}
export function validParticipation(value: unknown): value is Participation {
  const p = fields(value);
  if (!exact(p, ["generation", "starts", "ends"]) || !identifier(p.generation) || !events(p.starts) || !events(p.ends)) return false;
  const all = [...p.starts, ...p.ends];
  return new Set(all.map(e => e.route)).size === all.length;
}
