// One project choice. A start is a short-lived rendezvous between the harness's
// startup hook and a newly connected server. Neither endpoint can join alone.
import { fields } from "../platform/fields.ts";
import { digest, exact, identifier, timestamp } from "./participants.ts";

type Start = { route: string; id: string; issued: number; ready: boolean };
export type Participation = { generation: string; starts: Start[] };
export const startLimit = 256;
export const validStart = (start: Start, now: number) => now >= start.issued && now - start.issued < 10_000;

export function validParticipation(value: unknown): value is Participation {
  const p = fields(value);
  return exact(p, ["generation", "starts"]) && identifier(p.generation) && Array.isArray(p.starts) &&
    p.starts.length <= startLimit && p.starts.every((value) => {
      const s = fields(value);
      return exact(s, ["route", "id", "issued", "ready"]) && digest(s.route) && identifier(s.id) &&
        timestamp(s.issued) && typeof s.ready === "boolean";
    }) && new Set(p.starts.map(s => s.route)).size === p.starts.length;
}
