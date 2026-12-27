// A shared MCP server can serve multiple callers on the same connection. The direct
// hook approves a single invocation. Keep only a digest of the random call id and
// its exact arguments. Consume under the same guard as cancellation and retirement.
import { createHash } from "node:crypto";
import { fields } from "../platform/fields.ts";
import { approvalRoute, digest, exact, identifier, newId, timestamp, type Member } from "./participants.ts";

export type Permit = { key: string; proof: string; request: string; issued: number };
const limit = 256;
const fingerprint = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
export function validPermits(value: unknown): value is Permit[] {
  return Array.isArray(value) && value.length <= limit && value.every((item) => {
    const p = fields(item);
    return exact(p, ["key", "proof", "request", "issued"]) && digest(p.key) && digest(p.proof) && identifier(p.request) && timestamp(p.issued);
  }) && new Set(value.map((p) => p.key)).size === value.length;
}
// Include the optional property and its leading comma. The first live
// approval spends this space, including when the array was already present.
const permitBytes = (permits: Permit[]) => JSON.stringify({ permits }).length - 1;
const slot = permitBytes([{ key: "0".repeat(64), proof: "0".repeat(64), request: "0".repeat(32), issued: Number.MAX_SAFE_INTEGER }]);
export const permitReserve = (permits?: Permit[]) => permits ? Math.max(0, slot - permitBytes(permits)) : slot;

export const permitLifetime = 10_000;
export const validAt = (p: Permit, now: number) => now >= p.issued && now - p.issued < permitLifetime;
export const activePermits = (list: Permit[], now: number) => list.filter(p => validAt(p, now));

export type Call = { server: string; name: string; key?: string; to?: string; request?: boolean; text: string | null };
const proof = (id: string, me: Member, request: string, call: Call) =>
  fingerprint(id, me.id, me.instance, approvalRoute(me) ?? null, request, call.server, call.name, call.text, call.key ?? null, call.to ?? null, call.request ?? null);
export function issue(list: Permit[], me: Member, request: string, call: Call, now: number, id = newId()) {
  const key = fingerprint(id);
  if (list.length >= limit || !identifier(id) || list.some(p => p.key === key)) return;
  list.push({ key, request, proof: proof(id, me, request, call), issued: now });
  return id;
}
export function consume(list: Permit[], me: Member, id: string, call: Call) {
  const key = fingerprint(id), index = list.findIndex((p) => p.key === key);
  if (index < 0) return;
  const [p] = list.splice(index, 1);
  if (p && p.proof === proof(id, me, p.request, call)) return p;
}
