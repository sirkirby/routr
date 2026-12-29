// A lead's harness adapter must verify a direct caller at each operation: neither a roster id nor an
// inherited environment variable is evidence of a lead. Only the adapter can attest to a resume.
// A worker is the run launch recorded for its lead: its name and that record's id, which launch
// puts in the worker's environment and every worker command checks against the record.
import { createHash, randomUUID } from "node:crypto";
import { fields } from "../platform/fields.ts";
import { callProven, held, leadHarness } from "./leads.ts";
import { WORKER_NAME } from "../workers/worker-record.ts";

type Origin = { harness: string; session: string };
export type Caller = Origin & { instance: string; role: "lead" };
export type Run = { run: string; name: string };
type Worker = Run & { owner: string };
// harness is a lead's, by its key in the lead table, which says how its calls are proven: a lead whose
// session holds its own tool server (held) can keep its address through a /clear, by a second hook route
// and a pause, and cleared is the session its shell names after one, which its member does not take.
// A worker has no session of its own here, and no harness: its key is its run.
export type Member = { id: string; route?: string; hook?: string; pause?: string; harness?: string; roster?: string; cleared?: string; session: string; instance: string | null; retired: string[]; seen: number;
  description: string; status: "open" | "detached" | "conflict" | "ended"; worker: Worker | null };
export const identifier = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{32}$/.test(v);
export const newId = () => randomUUID().replaceAll("-", "");
export const timestamp = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
export const exact = (o: Record<string, unknown>, keys: string[]) => Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k));
export const digest = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
export const description = (v: unknown): v is string => typeof v === "string" && !/[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(v) && Buffer.byteLength(v) <= 200;
const name = (v: unknown): v is string => typeof v === "string" && WORKER_NAME.test(v);
const text = (v: unknown): v is string => typeof v === "string" && !!v.trim() && !/[\x00-\x1f\x7f]/.test(v) && Buffer.byteLength(v) <= 512;
const fingerprint = (...parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const validOrigin = (who: Origin) => text(who.harness) && text(who.session);
export const sessionKey = (who: Origin) => {
  if (!validOrigin(who)) throw new Error("invalid caller");
  return fingerprint(who.harness, leadHarness(who.harness)?.spell?.(who.session) ?? who.session);
};
export const sameSession = (member: Member, origin: Origin) => validOrigin(origin) && member.session === sessionKey(origin);
const instance = (value: string) => {
  if (!text(value)) throw new Error("invalid instance");
  return fingerprint(value);
};
const unique = (values: string[]) => new Set(values).size === values.length;
const runKey = (run: string) => fingerprint("run", run);
function validMember(value: unknown): value is Member {
  const m = fields(value), w = fields(m.worker);
  if (m.worker !== null) return exact(m, ["id", "session", "instance", "retired", "seen", "description", "status", "worker"]) &&
    exact(w, ["run", "name", "owner"]) && identifier(m.id) && identifier(w.run) && name(w.name) && identifier(w.owner) &&
    m.session === runKey(w.run) && m.instance === null && Array.isArray(m.retired) && !m.retired.length &&
    timestamp(m.seen) && m.description === "" && (m.status === "open" || m.status === "ended");
  if (!leadHarness(m.harness) || Object.hasOwn(m, "route") && (!digest(m.route) || m.status === "ended")) return false;
  // A lead that holds its server keeps its server route. After /clear only the
  // current hook route can approve a call. A paused address never accepts calls.
  const lead = held(m) && digest(m.route) && (m.status === "open" || m.status === "detached");
  if (Object.hasOwn(m, "hook") && (!lead || !digest(m.hook) || m.hook === m.route)) return false;
  if (Object.hasOwn(m, "cleared") && (!m.hook || !digest(m.cleared) || m.cleared === m.session)) return false;
  if (Object.hasOwn(m, "pause") && (!lead || m.status !== "detached" || !digest(m.pause))) return false;
  if (Object.hasOwn(m, "roster") && !digest(m.roster)) return false;
  // A lead whose calls are proven one by one is in the team only by its route.
  if (callProven(m) && !m.route && m.status !== "ended") return false;
  return exact(m, ["id", "harness", ...(m.hook ? ["hook"] : []), ...(m.cleared ? ["cleared"] : []), ...(m.pause ? ["pause"] : []), ...(m.route ? ["route"] : []), ...(m.roster ? ["roster"] : []), "session", "instance", "retired", "seen", "description", "status", "worker"]) &&
    identifier(m.id) && digest(m.session) && digest(m.instance) &&
    Array.isArray(m.retired) && m.retired.every(digest) && unique(m.retired) && !m.retired.includes(m.instance) &&
    timestamp(m.seen) && description(m.description) && (m.status === "open" || m.status === "detached" && digest(m.route) || m.status === "conflict" || m.status === "ended");
}
export function validMembers(value: unknown): value is Member[] {
  if (!Array.isArray(value) || !value.every(validMember)) return false;
  const leads = new Set(value.filter((m) => !m.worker).map((m) => m.id));
  return unique(value.flatMap(m => m.route ? m.hook ? [m.route, m.hook] : [m.route] : [])) && unique(value.map((m) => m.session)) && unique(value.map((m) => m.id)) &&
    unique(value.flatMap((m) => m.worker && m.status !== "ended" ? [m.worker.name] : [])) &&
    value.every((m) => !m.worker || leads.has(m.worker.owner));
}

// A member's later changes have to be publishable into a full snapshot: a
// longer status, a later time, and for a lead that holds its server the routes a /clear adds.
const digits = String(Number.MAX_SAFE_INTEGER).length;
// Even the first verified replacement may need to archive its predecessor
// immediately. Later batches replace that fixed-size pointer in place.
const archiveSize = Buffer.byteLength(',"archive":"' + "0".repeat(64) + '"');
export function memberReserve(members: Member[], archive?: string, { clear = true } = {}) {
  let bytes = archive ? 0 : archiveSize;
  for (const m of members) {
    if (m.status === "ended") continue;
    bytes += "conflict".length - m.status.length + digits - String(m.seen).length;
    if (clear && m.route && !m.worker && held(m)) {
      if (!m.hook) bytes += ',"hook":""'.length + 64;
      if (!m.cleared) bytes += ',"cleared":""'.length + 64;
      bytes += m.pause ? 64 - m.pause.length : ',"pause":""'.length + 64;
    }
  }
  return bytes;
}

function find(members: Member[], who: Caller) {
  if (!exact(fields(who), ["session", "instance", "role", "harness"]) || who.role !== "lead") throw new Error("invalid caller");
  const key = sessionKey(who), m = members.find((p) => p.session === key);
  if (m?.worker) throw new Error("unverified role");
  return m;
}
const fresh = (key: string, worker: Worker | null, harness?: string): Member => ({
  id: newId(), ...(harness !== undefined && { harness }), session: key, instance: null, retired: [], seen: 0, description: "", status: "open", worker,
});
export type Archived = (...keys: string[]) => boolean;
export const retiredSession = (origin: Origin, archived: Archived) => archived(sessionKey(origin));
const retiredInstance = (m: Member, value: string) => fingerprint("instance", m.session, value);

// Batch old identities. Never remove an owner still needed by a retained
// worker, or a participant referenced by mail that can still drain.
export function takeRetired(s: { members: Member[] }, referenced: Set<string>, minimum: number) {
  const ended = new Set(s.members.filter(m => m.status === "ended").map(m => m.id));
  const remove = new Set<string>();
  for (const m of s.members) {
    const w = m.worker;
    if (!w) continue;
    if (ended.has(m.id) && !referenced.has(m.id)) remove.add(m.id);
    else referenced.add(w.owner);
  }
  for (const m of s.members) if (!m.worker && ended.has(m.id) && !referenced.has(m.id)) remove.add(m.id);
  if (remove.size + s.members.reduce((n, m) => n + m.retired.length, 0) < minimum) return;
  const keys: string[] = [];
  s.members = s.members.filter(m => {
    if (remove.has(m.id)) {
      keys.push(m.session);
      return false;
    }
    for (const id of m.retired) keys.push(retiredInstance(m, id));
    m.retired = [];
    return true;
  });
  return keys;
}

// An end may precede both children. Retain that session in the same
// retirement history as a joined lead, without disturbing another binding.
export function endRoute(members: Member[], origin: Origin, route: string, archived: Archived) {
  const key = sessionKey(origin), prior = members.find(m => m.session === key);
  if (prior) {
    if (prior.route === route) end(members, prior);
  } else if (!archived(key)) {
    members.push({ ...fresh(key, null, origin.harness), status: "ended", instance: instance(newId()) });
  }
}

// Only a verified replacement on the original route may reopen the inbox.
// Retire the old instance so its in-flight calls and grants cannot follow.
export function reconnect(m: Member, route: string, who: Caller, now: number, archived: Archived) {
  if (!held(m) || m.pause || m.status !== "detached" || m.route !== route || !sameSession(m, who) || who.role !== "lead" ||
    !m.instance || now < m.seen) return false;
  const next = instance(who.instance);
  if (m.instance === next || m.retired.includes(next) || archived(retiredInstance(m, next))) return false;
  m.retired.push(m.instance);
  m.instance = next;
  m.seen = now;
  m.status = "open";
  return true;
}

export function join(members: Member[], who: Caller, now: number, previous: string | undefined, archived: Archived) {
  const next = instance(who.instance);
  let m = find(members, who);
  // A route whose calls are proven one by one admits fresh sessions only. A generic
  // join has no proof of succession and must leave the current recipient reachable.
  if (m && callProven(m)) throw new Error("shared session");
  if (!m) {
    if (previous !== undefined || retiredSession(who, archived)) throw new Error("unknown session");
    m = fresh(sessionKey(who), null, who.harness);
    members.push(m);
  }
  if (m.status === "ended" || m.retired.includes(next) || m.instance !== null && next !== m.instance && archived(retiredInstance(m, next))) throw new Error("retired");
  if (now < m.seen) throw new Error("clock changed");
  if (previous !== undefined) {
    // A duplicate start can refresh presence, but resolving competing
    // claims requires a different instance and retires the old one.
    if (next === m.instance || m.instance !== instance(previous)) throw new Error("stale resume");
    delete m.route;
    m.retired.push(m.instance);
    m.status = "open";
  } else if (m.status === "conflict" || m.instance !== null && m.instance !== next) {
    // Commit the ambiguity even though neither claimant may receive mail.
    m.status = "conflict";
    return { state: "conflict" as const };
  }
  m.instance = next;
  m.seen = now;
  return { state: "joined" as const, participant: m.id };
}

// A held server keeps its original route when /clear replaces the hook.
export const approvalRoute = (m: Member) => m.hook ?? m.route;

export function active(members: Member[], who: Caller, now: number) {
  const m = find(members, who);
  if (!m || m.instance !== instance(who.instance) || m.status !== "open") throw new Error("inactive");
  if (now < m.seen) throw new Error("clock changed");
  return m;
}
export function current(members: Member[], who: Caller, now: number) {
  const m = active(members, who, now);
  m.seen = now;
  return m;
}
export function describe(me: Member, value: string) {
  if (!description(value)) throw new Error("invalid description");
  me.description = value;
}
// A /clear pauses a held lead's address until its next session starts in
// the same process. One that has not come within this time never will.
export const clearGrace = 10_000;
export function expirePaused(members: Member[], now: number) {
  for (const m of members) if (m.pause && (now < m.seen || now - m.seen >= clearGrace)) end(members, m);
}
// A lead that ends takes its workers out of the team with it.
export function end(members: Member[], me: Member) {
  for (const m of members) if (m === me || m.worker?.owner === me.id) {
    delete m.route;
    delete m.hook;
    delete m.cleared;
    delete m.pause;
    delete m.roster;
    m.status = "ended";
    m.description = "";
  }
}
// The worker a lead's launch left a record of. A name is free again only once the
// worker that had it is cleaned up, so an open member with this name is of a run that has gone.
export function enrol(members: Member[], me: Member, spec: Run, now: number, archived: Archived) {
  if (me.worker || me.status !== "open" || !identifier(spec.run) || !name(spec.name)) throw new Error("invalid worker");
  const key = runKey(spec.run), prior = members.find((m) => m.session === key);
  if (prior) {
    if (prior.worker?.owner !== me.id || prior.worker.name !== spec.name) throw new Error("retired");
    // Ended while its record was away (a second launch into its pane replaces it, and a lead operation in
    // between sees none): launch enrols only a worker whose record stands, so it is back, under its address.
    if (prior.status === "ended") {
      for (const m of members) if (m !== prior && m.status !== "ended" && m.worker?.name === spec.name) end(members, m);
      prior.status = "open"; prior.seen = now;
    }
    return prior.id;
  }
  if (archived(key)) throw new Error("retired");
  for (const m of members) if (m.status !== "ended" && m.worker?.name === spec.name) end(members, m);
  const m = { ...fresh(key, { owner: me.id, ...spec }), seen: now };
  members.push(m);
  return m.id;
}
export const workerOf = (members: Member[], spec: Run) =>
  members.find((m) => m.status === "open" && m.worker?.run === spec.run && m.worker.name === spec.name);
export const reachable = (m: Member) => m.status === "open" && (!!m.worker || !!m.instance);
export const defaultLease = 120_000;
function contact(m: Member, now: number, lease: number, live: boolean) {
  return {
    presence: !live || now < m.seen ? "unknown" : now - m.seen < lease ? "active" : "stale",
    delivery: !live ? "unavailable" : "inbox",
  };
}

// A waiting lead cares about other leads coming and going, changes of purpose
// and reachability. Heartbeats, private worker progress and its own status stay quiet.
export function projectLeads(members: Member[], me: Member, now: number, lease = defaultLease) {
  if (me.worker) throw new Error("lead required");
  const leads = members.filter((m) => !m.worker && m !== me && m.status !== "ended").map((m) => ({
    participant: m.id, description: m.description, ...contact(m, now, lease, reachable(m)),
  }));
  return { leads, roster_key: fingerprint(me.id, JSON.stringify(leads)) };
}

// What a worker is doing is the worker commands' to say: here only whether its mail can reach it.
export function roster(members: Member[], me: Member, now: number, lease: number, available: (m: Member) => boolean) {
  if (me.worker) throw new Error("lead required");
  return members.filter((m) => m.status !== "ended" && (m === me || !m.worker || m.worker.owner === me.id)).map((m) => {
    const live = reachable(m) && available(m);
    return {
      participant: m.id, role: m.worker ? "worker" : "lead", description: m.description,
      ...(m.worker ? { name: m.worker.name } : {}),
      last_seen: m.worker ? null : m.seen,
      ...(m.worker ? { presence: "unknown", delivery: live ? "inbox" : "unavailable" } : contact(m, now, lease, live)),
    };
  });
}
