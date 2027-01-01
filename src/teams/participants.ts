// A lead has one address per harness session in a project. A server can hold it across /clear.
// A worker is the run launch recorded for its lead: its name and that record's id, which launch
// puts in the worker's environment and every worker command checks against the record.
import { createHash, randomUUID } from "node:crypto";
import { HARNESSES } from "../harnesses/harnesses.ts";
import { routrHomeDir } from "../platform/state-files.ts";
import { sessionId } from "./session-event.ts";
import { isAddress, terminalId } from "../platform/herdr-ids.ts";
import { fields } from "../platform/fields.ts";
import { claimant, type processClaim, type Starter } from "../platform/process-claim.ts";
import { envOn, shellHarness } from "../platform/worker-env.ts";
import { held, leadHarness } from "./leads.ts";
import { WORKER_NAME } from "../workers/worker-record.ts";

export type Origin = { harness: string; session: string };
export type Caller = Origin & { instance: string; role: "lead" };
export type Run = { run: string; name: string };
type Worker = Run & { owner: string };
type Watcher = ReturnType<typeof processClaim> & { id: string };
type Listener = Watcher & { runs?: string[]; tool?: true };
// A heartbeat bounds a reused pid. A dead claimant stops counting immediately.
export const listenerHeartbeat = 30_000;
const recent = (l: Watcher, now: number) => now >= l.at && now - l.at < 3 * listenerHeartbeat;
export const watching = (m: Member, now: number) => m.watcher && recent(m.watcher, now) && claimant(m.watcher) === "there";
export const listening = (m: Member, now: number, mail?: { run?: string }) => m.listeners?.some(l =>
  (l.runs ? !!mail?.run && l.runs.includes(mail.run) : !l.tool || !!mail) && recent(l, now) && claimant(l) === "there") ?? false;
export function forgetListener(me: Member | undefined, id: string) {
  if (!me?.listeners) return;
  me.listeners = me.listeners.filter(l => l.id !== id);
  if (!me.listeners.length) delete me.listeners;
}
export function registerListener(me: Member, listener: Listener) {
  // One that runs and has stopped renewing (renewalDue) renews again now that its lead is back.
  me.listeners = (me.listeners ?? []).filter(l => { const who = claimant(l); return who === "there" || recent(l, listener.at) && who !== "gone"; });
  me.listeners.push(listener);
}
// A wait that cannot see whether its session still runs says nothing of it: it renews only while the lead's own
// activity counts as presence, and after that senders are no longer told that it reaches the lead.
export const renewalDue = (me: Member, l: Listener, now: number, starter: ReturnType<Starter>) =>
  starter !== "gone" && (now < l.at || now - l.at >= listenerHeartbeat) && (starter === "there" || now - me.seen < defaultLease);
function validListener(value: unknown): value is Listener {
  const l = fields(value);
  if (Object.hasOwn(l, "runs") && (!Array.isArray(l.runs) || !l.runs.length || !l.runs.every(identifier))) return false;
  if (Object.hasOwn(l, "tool") && (l.tool !== true || l.runs)) return false;
  return exact(l, ["id", "pid", "at", "boot", "ns", ...(l.runs ? ["runs"] : l.tool ? ["tool"] : [])]) && identifier(l.id) && timestamp(l.at) &&
    timestamp(l.pid) && l.pid > 0 && l.pid <= 0x7fffffff &&
    (l.boot === null || typeof l.boot === "string" && /^[0-9a-f-]{36}$/.test(l.boot)) &&
    (l.ns === null || typeof l.ns === "string" && /^pid:\[\d+\]$/.test(l.ns));
}
export type Place = { in: "pane" | "terminal"; id: string; session?: string; pid?: number; created?: number; terminal?: string };
export function validPlace(value: unknown): value is Place {
  const p = fields(value);
  if (p.in === "pane" ? !terminalId(p.id) : p.in !== "terminal" || !isAddress(p.id)) return false;
  if (Object.hasOwn(p, "session") && (typeof p.session !== "string" || !/^[a-f0-9]{12}$/.test(p.session))) return false;
  if (Object.hasOwn(p, "pid") && (!timestamp(p.pid) || p.pid <= 1 ||
    (p.in === "pane" ? !terminalId(p.terminal) : !timestamp(p.created) || !p.created))) return false;
  return exact(p, ["in", "id", ...(p.session ? ["session"] : []), ...(p.pid ? ["pid", p.in === "pane" ? "terminal" : "created"] : [])]);
}
// A lead holding its own tool server can keep its address through a /clear.
// Until the names are settled, cleared names the successor and hook is its current route.
// A worker has no session of its own here, and no harness: its key is its run.
// Only the lead's own hook or tool server supplies a queue address. No address on older
// snapshots until one runs. A null home explicitly removes the sender's account override.
// seen is the last direct contact, independent of listener heartbeats. Null while a
// line may be waiting, even after the terminal notice quiet period expires.
// sending bounds the handoff if the sender dies before recording its result.
type Queue = { session: string; home: string | null; seen: number | null; sending: number | null };
export type Member = { queue?: Queue; watcher?: Watcher; place?: Place; notified?: number; turnEnd?: true; listeners?: Listener[]; id: string; route?: string; hook?: string; pause?: string; harness?: string; roster?: string; cleared?: string; session: string; instance: string | null; retired: string[]; seen: number;
  description: string; status: "open" | "detached" | "ended"; worker: Worker | null };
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
  if (!shellHarness(m.harness) || Object.hasOwn(m, "route") && (!leadHarness(m.harness) || !digest(m.route) || m.status === "ended")) return false;
  // The server route survives /clear. A paused address never accepts calls.
  const lead = held(m) && digest(m.route) && (m.status === "open" || m.status === "detached");
  if (Object.hasOwn(m, "hook") && (!lead || !digest(m.hook) || m.hook === m.route)) return false;
  if (Object.hasOwn(m, "cleared") && (!m.hook || !digest(m.cleared) || m.cleared === m.session)) return false;
  if (Object.hasOwn(m, "pause") && (!lead || m.status !== "detached" || !digest(m.pause))) return false;
  if (Object.hasOwn(m, "roster") && !digest(m.roster)) return false;
  if (Object.hasOwn(m, "queue")) {
    const q = fields(m.queue);
    if (!HARNESSES[m.harness].wake.queue || m.status !== "open" || !exact(q, ["session", "home", "seen", "sending"]) ||
      !sessionId(q.session) || sessionKey({ harness: m.harness, session: q.session }) !== m.session ||
      q.home !== null && !routrHomeDir(q.home) || q.sending !== null && (!timestamp(q.sending) || q.seen !== null) ||
      q.seen !== null && (!timestamp(q.seen) || !timestamp(m.seen) || q.seen > m.seen)) return false;
  }
  if (Object.hasOwn(m, "place") && (!validPlace(m.place) || m.status === "ended" || m.pause)) return false;
  if (Object.hasOwn(m, "watcher") && (!fields(m.place).pid || !validListener(m.watcher) || m.watcher.runs || m.watcher.tool)) return false;
  if (Object.hasOwn(m, "turnEnd") && (m.turnEnd !== true || !leadHarness(m.harness) || m.status === "ended" || m.pause)) return false;
  if (Object.hasOwn(m, "notified") && (!timestamp(m.notified) || m.status === "ended" || m.pause)) return false;
  if (Object.hasOwn(m, "listeners") && (!Array.isArray(m.listeners) || !m.listeners.length ||
    !m.listeners.every(validListener) || !unique(m.listeners.map(l => l.id)) || m.status === "ended" || m.pause)) return false;
  // Commands and start hooks can arrive before any tool server.
  const unbound = m.instance === null && (m.status === "open" || m.status === "ended" || lead);
  if (!leadHarness(m.harness) && !unbound) return false;
  return exact(m, ["id", "harness", ...(m.queue ? ["queue"] : []), ...(m.place ? ["place"] : []), ...(m.watcher ? ["watcher"] : []), ...(m.turnEnd ? ["turnEnd"] : []), ...(m.notified !== undefined ? ["notified"] : []), ...(m.listeners ? ["listeners"] : []), ...(m.hook ? ["hook"] : []), ...(m.cleared ? ["cleared"] : []), ...(m.pause ? ["pause"] : []), ...(m.route ? ["route"] : []), ...(m.roster ? ["roster"] : []), "session", "instance", "retired", "seen", "description", "status", "worker"]) &&
    identifier(m.id) && digest(m.session) && (unbound || digest(m.instance)) &&
    Array.isArray(m.retired) && m.retired.every(digest) && unique(m.retired) && (!digest(m.instance) || !m.retired.includes(m.instance)) &&
    timestamp(m.seen) && description(m.description) && (m.status === "open" || m.status === "detached" && digest(m.route) || m.status === "ended");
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
    bytes += "detached".length - m.status.length + digits - String(m.seen).length;
    if (m.queue) bytes += digits + "null".length - String(m.queue.sending).length - String(m.queue.seen).length;
    if (m.place || m.queue) bytes += digits + (m.notified === undefined ? ',"notified":'.length : -String(m.notified).length);
    if (m.watcher) bytes += digits - String(m.watcher.at).length;
    for (const l of m.listeners ?? []) bytes += digits - String(l.at).length;
    if (clear && m.route && !m.worker && held(m)) {
      if (!m.hook) bytes += ',"hook":""'.length + 64;
      if (!m.cleared) bytes += ',"cleared":""'.length + 64;
      bytes += m.pause ? 64 - m.pause.length : ',"pause":""'.length + 64;
    }
  }
  return bytes;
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
    if (!prior.route || prior.route === route) end(members, prior);
  } else if (!archived(key)) {
    members.push({ ...fresh(key, null, origin.harness), status: "ended", instance: instance(newId()) });
  }
}

// The name a shell can use, including the successor of a matched clear.
export function sessionMember(members: Member[], origin: Origin) {
  const key = sessionKey(origin);
  return members.find(m => m.cleared === key && m.harness === origin.harness) ??
    members.find(m => m.session === key && m.harness === origin.harness && !m.cleared);
}

type Contact = { env: NodeJS.ProcessEnv; source: "SessionStart" | "UserPromptSubmit" | "Stop" | "tool" };
// A listener can renew presence after the terminal has gone. Only the lead's
// direct activity renews its queue address.
export function leadActivity(me: Member, now: number, origin?: Origin, contact?: Contact) {
  if (now < me.seen) return;
  me.seen = now;
  // A Codex start binds the route, a prompt records the roster and Stop marks turnEnd.
  const hadHook = me.route || me.roster || me.turnEnd;
  if (origin && contact) {
    const h = HARNESSES[origin.harness];
    if (!h.wake.queue || !h.folder || !sessionId(origin.session)) return;
    // Codex can omit the account variable from the tool server's environment.
    const supplied = envOn(contact.env, h.folder.variable);
    const home = contact.source === "tool" && me.queue && (hadHook || supplied === undefined) ? me.queue.home : supplied ?? null;
    if (home !== null && !routrHomeDir(home)) { delete me.queue; return; }
    if (me.queue) me.queue.home = home;
    else me.queue = { session: origin.session, home, seen: now, sending: null };
  }
  if (!me.queue) return;
  if (me.queue.seen === null && contact?.source !== "UserPromptSubmit") {
    // Once any hook runs, only a prompt signals a new turn.
    if (hadHook || contact && contact.source !== "tool") return;
    // A tool-only lead's read can race the child before it accepts the line.
    if (me.queue.sending !== null && now < me.queue.sending) return;
  }
  me.queue.seen = now;
  me.queue.sending = null;
}

// All entry points resolve the same address inside their guarded edit. Compaction
// retains only replay digests, never an address with mail or a worker still referring to it.
// A /clear alias wins over the ended placeholder kept for that name by older versions.
export function findOrMake(s: { members: Member[] }, origin: Origin, now: number, contact?: Contact) {
  if (!shellHarness(origin.harness)) return;
  const key = sessionKey(origin);
  const original = s.members.find(m => m.session === key && m.harness === origin.harness);
  // The session before /clear can resume independently. Give the successor
  // its current hook route and name, leaving its address and live instance intact.
  if (original?.cleared && original.hook) {
    original.route = original.hook;
    keepClearedName(s.members, original);
  }
  let me = sessionMember(s.members, origin);
  if (!me) {
    me = fresh(key, null, origin.harness);
    s.members.push(me);
  }
  if (me.worker || me.harness !== origin.harness || me.pause) return;
  if (me.status !== "open") {
    me.instance = null;
    // Keep the detached route for a reconnect. A null instance means the
    // shell is back and mail can reach it, but the old connection is gone.
    if (me.status !== "detached") me.status = "open";
  }
  leadActivity(me, now, origin, contact);
  return me;
}

// A new connection gets a fresh instance, even on the same route after a resume.
// The hook can bind a route before its server arrives.
export function bind(me: Member, route: string, connection?: string) {
  if (me.route !== route) {
    delete me.hook;
    me.route = route;
    me.instance = null;
  }
  me.status = "open";
  if (connection) me.instance = instance(connection);
}

// After a matched clear the successor owns the hook route.
export const hookRoute = (m: Member) => m.hook ?? m.route;

// Why a connection's lead cannot act: it is no longer this connection's, or it was last seen later than the clock
// now reads. Only the second passes by itself, and only its words cross the store's guard.
export class Inactive extends Error {}
export class ClockBehind extends Error {
  static said = "clock behind";
  constructor() { super(ClockBehind.said); }
}
// A connected server holds an address and a unique instance across /clear.
// Its original session name can now belong to a different lead.
export function connectionMember(members: Member[], participant: string, who: Caller, now: number) {
  const m = members.find(m => m.id === participant && m.harness === who.harness);
  if (!m || m.instance !== instance(who.instance) || m.status !== "open" && !m.pause) throw new Inactive("inactive");
  if (now < m.seen) throw new ClockBehind();
  return m;
}
// A harness whose server is held by one session keeps that server through a resume, under the name it started
// with, and its calls name no session. A hook of the same process marked this call with the session that makes
// it and the route that session has in this process. The answer is whose call it is, for this server:
//   held     the lead this server holds
//   a lead   another lead, by its id, which the server holds from now on: one this process started last, or
//            one no process has (made by a command or a prompt, with no route yet), which gets this route.
//            The one the server held, if still open and its own, ends as its session's end would have
//   refused  not this server's to serve: no such lead, one another process took, one another server joined,
//            or a mark older than this server's last move (`fresh` false), which proves no current session
export function callerLead(members: Member[], from: string, session: string, route: string, who: Caller, connection: string, fresh: boolean) {
  const held = members.find(m => m.id === from), own = instance(who.instance);
  const lead = (m: Member) => !m.worker && m.harness === who.harness;
  const next = members.find(m => lead(m) && m.cleared === session) ?? members.find(m => lead(m) && m.session === session && !m.cleared);
  const theirs = next && hookRoute(next);
  if (!next || next.status !== "open" || next.pause || theirs !== undefined && theirs !== route) return "refused" as const;
  if (next.instance) return next === held && next.instance === own ? "held" as const : "refused" as const;
  if (!fresh) return "refused" as const;
  if (held && held !== next && held.status === "open" && held.instance === own) end(members, held);
  if (theirs === undefined) next.route = route;
  next.instance = instance(connection);
  return { moved: next.id };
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
// Settle a clear under the latest name, even after a missed SessionEnd.
export function keepClearedName(members: Member[], me: Member) {
  delete me.hook;
  if (!me.cleared) return;
  const placeholder = members.find(other => other.session === me.cleared);
  if (placeholder) placeholder.session = me.session;
  me.session = me.cleared;
  delete me.cleared;
}
// A session end clears the route and retires the lead. Its workers still own their runs
// and open questions, so a resume needs no guess about which runs to enrol.
export function end(members: Member[], me: Member) {
  delete me.route;
  keepClearedName(members, me);
  delete me.pause;
  delete me.roster;
  delete me.listeners;
  delete me.place;
  delete me.watcher;
  delete me.notified;
  delete me.turnEnd;
  delete me.queue;
  me.status = "ended";
}
// The worker a lead's launch left a record of. A name is free again only once the
// worker that had it is cleaned up, so an open member with this name is of a run that has gone.
export function enrol(members: Member[], me: Member, spec: Run, now: number, archived: Archived) {
  if (me.worker || !reachable(me) || !identifier(spec.run) || !name(spec.name)) throw new Error("invalid worker");
  const key = runKey(spec.run), prior = members.find((m) => m.session === key);
  if (prior) {
    if (prior.worker?.name !== spec.name) throw new Error("retired");
    // When another lead launches into the same pane, the worker leaves the first team.
    // Its mail and peer pairs stay there. The new lead's waits follow the launch record.
    if (prior.worker.owner !== me.id) { if (prior.status !== "ended") end(members, prior); return; }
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
export const reachable = (m: Member) => m.status === "open" || m.status === "detached" && !m.pause && m.instance === null;
export const defaultLease = 30 * 60_000;
// Presence affects the roster and project broadcasts, never retained mail.
export const rosterWindow = 24 * 60 * 60_000;
export const listed = (m: Member, now: number) => !m.worker && m.status !== "ended" && now - m.seen < rosterWindow;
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
  const leads = members.filter((m) => m !== me && listed(m, now)).map((m) => ({
    participant: m.id, description: m.description, ...contact(m, now, lease, reachable(m)),
  }));
  return { leads, roster_key: fingerprint(me.id, JSON.stringify(leads)) };
}

// What a worker is doing is the worker commands' to say: here only whether its mail can reach it.
export function roster(members: Member[], me: Member, now: number, lease: number, available: (m: Member) => boolean) {
  if (me.worker) throw new Error("lead required");
  return members.filter((m) => listed(m, now) || m.status !== "ended" && m.worker?.owner === me.id).map((m) => {
    const live = reachable(m) && available(m);
    return {
      participant: m.id, role: m.worker ? "worker" : "lead", description: m.description,
      ...(m.worker ? { name: m.worker.name } : {}),
      ...(!m.worker && { place: m.place?.in ?? null }),
      ...(!m.worker && live && listening(m, now) && { listening: true }),
      last_seen: m.worker ? null : m.seen,
      ...(m.worker ? { presence: "unknown", delivery: live ? "inbox" : "unavailable" } : contact(m, now, lease, live)),
    };
  });
}
