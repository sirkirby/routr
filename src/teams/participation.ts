// A start is a short-lived rendezvous between the harness's startup hook
// and a newly connected server. A racing end takes precedence over either.
import { fields } from "../platform/fields.ts";
import { digest, exact, identifier, timestamp } from "./participants.ts";

type Start = { route: string; issued: number };
export type Participation = { generation: string; starts: Start[] };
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
  return exact(p, ["generation", "starts"]) && identifier(p.generation) && starts(p.starts) &&
    new Set(p.starts.map(e => e.route)).size === p.starts.length;
}
