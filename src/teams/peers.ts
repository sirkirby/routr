// A pair is two immutable participant addresses, each bound to one run for its
// entire lifetime. Keep the grant after revocation to identify prior correspondence.
import { fields } from "../platform/fields.ts";
import { exact, identifier, newId, reachable, type Member } from "./participants.ts";

export type Pair = { left: string; right: string; active: boolean; grant?: string };
type State = { members: Member[]; pairs: Pair[] };
function related(a: Member, b: Member) {
  return a !== b && !!a.worker && !!b.worker && !a.worker.isolated && !b.worker.isolated &&
    a.worker.owner === b.worker.owner && a.worker.launch === "accepted" && b.worker.launch === "accepted";
}
export function validPairs(value: unknown, members: Member[]): value is Pair[] {
  if (!Array.isArray(value)) return false;
  const byId = new Map(members.map((m) => [m.id, m])), seen = new Set<string>();
  return value.every((v) => {
    const p = fields(v);
    const granted = Object.hasOwn(p, "grant");
    if (granted && !identifier(p.grant)) return false;
    if (!exact(p, ["left", "right", "active", ...(granted ? ["grant"] : [])]) || typeof p.active !== "boolean" || !identifier(p.left) || !identifier(p.right) ||
      p.left >= p.right || seen.has(p.left + p.right)) return false;
    seen.add(p.left + p.right);
    const a = byId.get(p.left), b = byId.get(p.right);
    return !!a && !!b && related(a, b);
  });
}
export function pair(pairs: Pair[], a: string, b: string) {
  const [left, right] = [a, b].sort();
  return pairs.find((p) => p.left === left && p.right === right);
}
export function peers(s: State, me: Member, first: string, second: string, allow: boolean, check: (m: Member) => void) {
  const a = s.members.find((m) => m.id === first), b = s.members.find((m) => m.id === second);
  if (typeof allow !== "boolean" || me.worker || !a || !b || !related(a, b) || a.worker?.owner !== me.id) throw new Error("invalid pair");
  if (allow) {
    if (!reachable(a) || !reachable(b)) throw new Error("inactive pair");
    check(a);
    check(b);
  }
  const existing = pair(s.pairs, first, second);
  if (existing) {
    if (allow && !existing.active) existing.grant = newId();
    existing.active = allow;
  } else if (allow) {
    const [left, right] = [first, second].sort();
    s.pairs.push({ left, right, active: true, grant: newId() });
  }
}
