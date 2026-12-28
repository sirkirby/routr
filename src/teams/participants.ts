// A harness adapter must verify a direct caller at each operation. Neither a roster id nor
// inherited environment variables are evidence. Only the adapter can attest to a resume.
import { createHash, randomUUID } from "node:crypto";
import { fields } from "../platform/fields.ts";
import { sessionId } from "./session-event.ts";
import { WORKER_NAME } from "../workers/worker-record.ts";

type Origin = { harness: string; session: string };
export type Caller = Origin & { instance: string } & ({ role: "lead" } | { role: "worker"; run: string });
export type Reservation = Origin & { run: string; name: string; isolated: boolean };
type Launch = "reserved" | "blocked" | "uncertain" | "accepted" | "refused";
type Worker = { run: string; name: string; owner: string; isolated: boolean; launch: Launch; turn: number; stale?: true; drained?: true; notice: string | null };
// harness marks a lead whose calls are proven one by one (Codex). A Claude
// Code session, bound by its process, has none.
export type Member = { id: string; route?: string; hook?: string; pause?: string; harness?: "codex"; roster?: string; session: string; instance: string | null; retired: string[]; seen: number;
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
const session = (who: Origin) => {
  if (!validOrigin(who)) throw new Error("invalid caller");
  const id = who.harness === "codex" && sessionId(who.session) ? who.session.toLowerCase() : who.session;
  return fingerprint(who.harness, id);
};
export const sameSession = (member: Member, origin: Origin) => validOrigin(origin) && member.session === session(origin);
const instance = (value: string) => {
  if (!text(value)) throw new Error("invalid instance");
  return fingerprint(value);
};
// A holder can replace a harness between turns without changing its own
// generation. The startup hook and both delivery checks use the same proof.
export function workerInstance(project: string, generation: string, run: string, session: string, pid: number) {
  return createHash("sha256").update(JSON.stringify([project, generation, run, session, pid])).digest("hex");
}
export function matchesWorker(m: Member, project: string, generation: string | undefined, session: string, pid: number | null | undefined) {
  return !!m.route && !!m.worker && !!generation && pid != null && Number.isSafeInteger(pid) && pid > 1 &&
    m.instance === instance(workerInstance(project, generation, m.worker.run, session, pid));
}
const unique = (values: string[]) => new Set(values).size === values.length;
function validMember(value: unknown): value is Member {
  const m = fields(value), w = fields(m.worker);
  if (Object.hasOwn(m, "route") && (!digest(m.route) || m.status === "ended" || m.worker !== null && !m.instance)) return false;
  // A Claude lead keeps its server route. After /clear only the current
  // hook route can approve a call. A paused address never accepts calls.
  const lead = m.worker === null && !m.harness && digest(m.route) && (m.status === "open" || m.status === "detached");
  if (Object.hasOwn(m, "hook") && (!lead || !digest(m.hook) || m.hook === m.route)) return false;
  if (Object.hasOwn(m, "pause") && (!lead || m.status !== "detached" || m.pause !== "exit" && !digest(m.pause))) return false;
  if (Object.hasOwn(m, "roster") && (!m.harness || !digest(m.roster))) return false;
  // Keep the restriction after retirement so stored deliveries can still be checked.
  if (Object.hasOwn(m, "harness") && (m.harness !== "codex" || m.worker !== null || !m.route && m.status !== "ended")) return false;
  return exact(m, ["id", ...(m.hook ? ["hook"] : []), ...(m.pause ? ["pause"] : []), ...(m.route ? ["route"] : []), ...(m.harness ? ["harness"] : []), ...(m.roster ? ["roster"] : []), "session", "instance", "retired", "seen", "description", "status", "worker"]) &&
    identifier(m.id) && digest(m.session) && (digest(m.instance) || m.instance === null && m.worker !== null) &&
    Array.isArray(m.retired) && m.retired.every(digest) && unique(m.retired) && (m.instance === null || !m.retired.includes(m.instance)) &&
    timestamp(m.seen) && description(m.description) && (m.status === "open" || m.status === "detached" && digest(m.route) || m.status === "conflict" || m.status === "ended") &&
    (m.worker === null || exact(w, ["run", "name", "owner", "isolated", "launch", "turn", "notice",
      ...(w.stale === true ? ["stale"] : []), ...(w.drained === true && m.status === "ended" ? ["drained"] : [])]) && identifier(w.run) && name(w.name) &&
      identifier(w.owner) && timestamp(w.turn) && (w.notice === null || typeof w.notice === "string" && /^\d+:(failed|stopped|no_task|lost)$/.test(w.notice)) &&
      typeof w.isolated === "boolean" && typeof w.launch === "string" &&
      ["reserved", "blocked", "uncertain", "accepted", "refused"].includes(w.launch) && (w.launch !== "refused" || m.status === "ended"));
}
export function validMembers(value: unknown): value is Member[] {
  if (!Array.isArray(value) || !value.every(validMember)) return false;
  const leads = new Set(value.filter((m) => !m.worker && !m.harness).map((m) => m.id));
  return unique(value.flatMap(m => m.route ? m.hook ? [m.route, m.hook] : [m.route] : [])) && unique(value.map((m) => m.session)) && unique(value.map((m) => m.id)) &&
    unique(value.flatMap((m) => m.worker ? [m.worker.run] : [])) &&
    unique(value.flatMap((m) => m.worker && m.status !== "ended" ? [m.worker.name] : [])) &&
    value.every((m) => !m.worker || leads.has(m.worker.owner));
}

// Once admitted, a reservation can still join, change launch state and
// report its final turn. Account for growth relative to the current values
// so publishing those changes spends the reserved bytes only once.
const digits = String(Number.MAX_SAFE_INTEGER).length;
const noticeSize = JSON.stringify(Number.MAX_SAFE_INTEGER + ":stopped").length;
// Even the first verified replacement may need to archive its predecessor
// immediately. Later batches replace that fixed-size pointer in place.
const archiveSize = Buffer.byteLength(',"archive":"' + "0".repeat(64) + '"');
export function memberReserve(members: Member[], archive?: string, { clear = true } = {}) {
  let bytes = archive ? 0 : archiveSize;
  for (const m of members) {
    if (m.status !== "ended") {
      bytes += "conflict".length - m.status.length + digits - String(m.seen).length;
      if (clear && m.route && !m.worker && !m.harness) {
        if (!m.hook) bytes += ',"hook":""'.length + 64;
        bytes += m.pause ? 64 - m.pause.length : ',"pause":""'.length + 64;
      }
      if (m.worker && !m.route) bytes += ',"route":""'.length + 64;
      if (m.instance === null) bytes += JSON.stringify("0".repeat(64)).length - "null".length;
    }
    const w = m.worker;
    if (!w || w.drained || m.status === "ended" && w.launch !== "accepted") continue;
    bytes += "uncertain".length - w.launch.length + digits - String(w.turn).length;
    bytes += Math.max(0, noticeSize - JSON.stringify(w.notice).length);
    if (!w.stale) bytes += ',"stale":true'.length;
    bytes += ',"drained":true'.length;
  }
  return bytes;
}

function find(members: Member[], who: Caller) {
  if (!exact(fields(who), ["session", "instance", "role", "harness", ...(who.role === "worker" ? ["run"] : [])])) throw new Error("invalid caller");
  const key = session(who), m = members.find((p) => p.session === key);
  if (who.role === "lead" ? m?.worker : who.role !== "worker" || !identifier(who.run) || m?.worker?.run !== who.run)
    throw new Error("unverified role");
  return m;
}
const fresh = (key: string, worker: Worker | null): Member => ({
  id: newId(), session: key, instance: null, retired: [], seen: 0, description: "", status: "open", worker,
});
export type Archived = (...keys: string[]) => boolean;
export const retiredSession = (origin: Origin, archived: Archived) => archived(session(origin));
const retiredInstance = (m: Member, value: string) => fingerprint("instance", m.session, value);
const retiredRun = (run: string) => fingerprint("run", run);

// Batch old identities. Never remove an owner still needed by a retained
// worker, a participant referenced by mail or progress that can still drain.
export function takeRetired(s: { members: Member[] }, referenced: Set<string>, minimum: number) {
  const ended = new Set(s.members.filter(m => m.status === "ended").map(m => m.id));
  const remove = new Set<string>();
  for (const m of s.members) {
    const w = m.worker;
    if (!w) continue;
    if (ended.has(m.id) && !referenced.has(m.id) && (ended.has(w.owner) || w.launch === "refused" || w.drained)) remove.add(m.id);
    else referenced.add(w.owner);
  }
  for (const m of s.members) if (!m.worker && ended.has(m.id) && !referenced.has(m.id)) remove.add(m.id);
  if (remove.size + s.members.reduce((n, m) => n + m.retired.length, 0) < minimum) return;
  const keys: string[] = [];
  s.members = s.members.filter(m => {
    if (remove.has(m.id)) {
      keys.push(m.session);
      if (m.worker) keys.push(retiredRun(m.worker.run));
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
  const key = session(origin), prior = members.find(m => m.session === key);
  if (prior) {
    if (prior.route === route) end(members, prior);
  } else if (!archived(key)) {
    members.push({ ...fresh(key, null), status: "ended", instance: instance(newId()) });
  }
}

// Only a verified replacement on the original route may reopen the inbox.
// Retire the old instance so its in-flight calls and grants cannot follow.
export function reconnect(m: Member, route: string, who: Caller, now: number, archived: Archived) {
  if (m.harness || m.pause || m.status !== "detached" || m.route !== route || !sameSession(m, who) || who.role !== "lead" ||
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
  // A Codex route admits fresh sessions only. A generic join has no
  // proof of succession and must leave the current recipient reachable.
  if (m?.harness) throw new Error("codex session");
  if (!m) {
    if (previous !== undefined || retiredSession(who, archived)) throw new Error("unknown session");
    m = fresh(session(who), null);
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
  return { state: m.worker && m.worker.launch !== "accepted" ? "pending" as const : "joined" as const, participant: m.id };
}

// Claude's server keeps its original route when /clear replaces the hook.
export const approvalRoute = (m: Member) => m.hook ?? m.route;

function matchingInstance(members: Member[], who: Caller, now: number) {
  const m = find(members, who);
  if (!m || m.instance !== instance(who.instance)) throw new Error("inactive");
  if (now < m.seen) throw new Error("clock changed");
  return m;
}
export function boundInstance(members: Member[], who: Caller, now: number) {
  const m = matchingInstance(members, who, now);
  if (m.status !== "open") throw new Error("inactive");
  return m;
}
// Reporting a launch already reserved by this server grants no new work.
// Never refresh the deadline of a paused address.
export function settlementOwner(members: Member[], who: Caller, now: number) {
  const m = matchingInstance(members, who, now);
  if (who.role !== "lead") throw new Error("inactive");
  if (m.status === "open") m.seen = now;
  else if (m.status !== "detached" || !m.pause) throw new Error("inactive");
  return m;
}
export function active(members: Member[], who: Caller, now: number) {
  const m = boundInstance(members, who, now);
  if (m.worker && m.worker.launch !== "accepted") throw new Error("inactive");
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
// Keep an existing worker’s inbox usable briefly after a lead exits.
// Only the original MCP connection may bridge a clear in the same process.
export const exitGrace = 10 * 60_000;
export function expirePaused(members: Member[], now: number) {
  for (const m of members) if (m.pause && (now < m.seen || now - m.seen >= exitGrace)) end(members, m);
}
export function end(members: Member[], me: Member) {
  for (const m of members) if (m === me || m.worker?.owner === me.id) {
    delete m.route;
    delete m.hook;
    delete m.pause;
    delete m.roster;
    m.status = "ended";
    m.description = "";
  }
}
export function reserve(members: Member[], me: Member, spec: Reservation, archived: Archived) {
  if (me.worker || me.harness || !identifier(spec.run) || !name(spec.name) || typeof spec.isolated !== "boolean") throw new Error("invalid reservation");
  const key = session(spec), prior = members.find((m) => m.worker?.run === spec.run);
  if (prior?.worker && prior.worker.owner === me.id && prior.session === key && prior.worker.name === spec.name &&
    prior.worker.isolated === spec.isolated && prior.status === "open" && prior.worker.launch === "reserved") return prior.id;
  if (archived(key, retiredRun(spec.run))) throw new Error("retired");
  // The caller has verified this new record under the name lock. Only an
  // accepted predecessor can be superseded without launch reconciliation.
  const previous = members.find((m) => m.status !== "ended" && m.worker?.name === spec.name);
  if (previous?.worker?.launch === "accepted" && previous.worker.run !== spec.run) end(members, previous);
  if (members.some((m) => m.session === key || m.worker?.run === spec.run || m.status !== "ended" && m.worker?.name === spec.name))
    throw new Error("already reserved");
  const m = fresh(key, { owner: me.id, run: spec.run, name: spec.name, isolated: spec.isolated, launch: "reserved", turn: 0, notice: null });
  members.push(m);
  return m.id;
}
export function reportLaunch(members: Member[], me: Member, run: string, result: Exclude<Launch, "reserved">, reconciled = false) {
  const m = members.find((p) => p.worker?.run === run);
  if (!m?.worker || m.worker.owner !== me.id || me.worker) throw new Error("unknown run");
  const prior = m.worker.launch;
  if (!["accepted", "refused", "blocked", "uncertain"].includes(result)) throw new Error("invalid outcome");
  if (prior === result) return;
  if (m.status === "ended" || prior === "accepted" || prior === "uncertain" && reconciled !== true || result === "blocked" && prior !== "reserved")
    throw new Error("launch unresolved");
  m.worker.launch = result;
  if (result === "refused") end(members, m);
}
export const reachable = (m: Member) => m.status === "open" && !!m.instance && (!m.worker || m.worker.launch === "accepted");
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

export function roster(members: Member[], me: Member, now: number, lease: number, available: (m: Member) => boolean, peer: (m: Member) => boolean) {
  return members.filter((m) => m.status !== "ended" && (m === me || (me.worker ? me.worker.owner === m.id || peer(m) :
    !m.worker || m.worker.owner === me.id))).map((m) => {
    const live = reachable(m) && available(m);
    return {
      participant: m.id, role: m.worker ? "worker" : "lead", description: m.description,
      ...(m.worker ? { run: m.worker.run, name: m.worker.name } : {}),
      last_seen: m.instance ? m.seen : null,
      ...contact(m, now, lease, live),
    };
  });
}
