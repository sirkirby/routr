// A start is a short-lived rendezvous between the harness's startup hook
// and a newly connected server. A racing end takes precedence over either.
import { fields } from "../platform/fields.ts";
import { digest, end, exact, identifier, newId, timestamp, join, current, retiredSession, sameSession, type Archived, type Caller, type Member } from "./participants.ts";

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
type Choice = { members: Member[]; codex?: string; participation?: Participation; excluded?: true };
// A fresh session may announce itself without proving ownership of any
// worker or acquiring an existing participant's address.
export function joinAnnouncements(s: Choice, who: Caller, route: string, now: number, archived: Archived) {
  if (!s.codex || s.excluded || who.role !== "lead" || !digest(route) || retiredSession(who, archived) ||
    s.members.some(m => m.route === route || sameSession(m, who))) return;
  const result = join(s.members, who, now, undefined, archived);
  if (result.state !== "joined") return;
  const me = current(s.members, who, now);
  me.announcements = true;
  me.route = route;
  return me.id;
}

export function withdraw(s: Choice, harness?: "claude" | "codex") {
  for (const m of s.members)
    if (m.route && (!harness || harness === (m.announcements ? "codex" : "claude"))) end(s.members, m);
  if (harness !== "codex") delete s.participation;
  if (harness !== "claude") delete s.codex;
}
export function followInstallation(s: Choice, installation: string | null, codex: string | null) {
  if (s.participation?.installation && s.participation.installation !== installation) withdraw(s, "claude");
  // Earlier snapshots allowed announcements under the Claude choice alone.
  // Read them to preserve the other addresses and mail, never as Codex opt-in.
  if (!s.codex || s.codex !== codex) withdraw(s, "codex");
  if (installation && !s.excluded && !s.participation)
    s.participation = { generation: newId(), installation, starts: [] };
  if (codex && !s.excluded) s.codex = codex;
}
