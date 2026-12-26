// One operation owns the original audience. A request has one resolution per recipient,
// independent of retry keys. No operation in this module starts or resumes a harness.
import { createHash } from "node:crypto";
import { pair, peers, type Pair } from "./peers.ts";
import { fields } from "../platform/fields.ts";
import { digest, exact, identifier, newId, reachable, timestamp, type Member } from "./participants.ts";

const day = 86_400_000;
const keyDay = (key: string) => Date.parse(key.slice(0, 10) + "T00:00:00Z");
export const validKey = (key: unknown): key is string => typeof key === "string" && /^\d{4}-\d\d-\d\d\.[0-9a-f]{32}$/.test(key) &&
  Number.isFinite(keyDay(key)) && new Date(keyDay(key)).toISOString().slice(0, 10) === key.slice(0, 10);
export const messageKey = (now = Date.now()) => new Date(now).toISOString().slice(0, 10) + "." + newId();
// False is available, true is a wait or a legacy presentation. A wake
// attempt has a private id and may already have reached the listener.
type Receipt = { participant: string; presented: boolean | string; read: boolean; acknowledged: boolean; withdrawn: boolean; answer: string | null };
const phases = ["pending", "cancelled", "refused", "uncertain", "orphaned", "written"] as const;
type Continuation = { send_recorded?: false; attempt: string; owner: string; worker: string; gen: number; phase: typeof phases[number] };
function validContinuation(v: unknown) {
  const c = fields(v);
  const keys = ["attempt", "owner", "worker", "gen", "phase"];
  if (Object.hasOwn(c, "send_recorded")) {
    if (c.send_recorded !== false || c.phase !== "written") return false;
    keys.push("send_recorded");
  }
  return exact(c, keys) && identifier(c.attempt) && digest(c.owner) && digest(c.worker) &&
    timestamp(c.gen) && c.gen > 0 && phases.some((phase) => phase === c.phase);
}
export type Message = { id: string; sender: string; keys: string[]; to: string; request: boolean; reply_to: string | null;
  created: number; expires: number; text: string | null; retryDigest?: string; continuation: Continuation | null; recipients: Receipt[] };
type Outgoing = { key: string; text: string } & ({ to: string; request: boolean } | { reply_to: string });
type State = { prunedThrough?: number; members: Member[]; messages: Message[]; pairs: Pair[] };
export const validBody = (v: unknown): v is string => typeof v === "string" && !!v.trim() && !v.includes("\0") && Buffer.byteLength(v) <= 4096;
export const audience = (v: unknown): v is string => identifier(v) || v === "project" || v === "team";
const validReceipt = (value: unknown): value is Receipt => {
  const r = fields(value);
  return exact(r, ["participant", "presented", "read", "acknowledged", "withdrawn", "answer"]) && identifier(r.participant) &&
    (typeof r.presented === "boolean" || identifier(r.presented)) && typeof r.read === "boolean" && typeof r.acknowledged === "boolean" &&
    typeof r.withdrawn === "boolean" && (r.answer === null || identifier(r.answer) && r.read && !r.withdrawn);
};
function validMessage(value: unknown): value is Message {
  const m = fields(value);
  const keys = ["id", "sender", "keys", "to", "request", "reply_to", "created", "expires", "text", "recipients", "continuation"];
  if (Object.hasOwn(m, "retryDigest")) {
    if (m.text !== null || !digest(m.retryDigest)) return false;
    keys.push("retryDigest");
  }
  return exact(m, keys) &&
    (m.continuation === null || identifier(m.reply_to) && validContinuation(m.continuation)) &&
    identifier(m.id) && identifier(m.sender) && Array.isArray(m.keys) && m.keys.length > 0 && m.keys.every(validKey) && audience(m.to) &&
    typeof m.request === "boolean" && (m.reply_to === null || identifier(m.reply_to) && !m.request && identifier(m.to)) &&
    timestamp(m.created) && timestamp(m.expires) && m.expires > m.created && m.expires - m.created <= (m.request ? 30 : 7) * day &&
    (m.text === null || validBody(m.text)) && Array.isArray(m.recipients) && m.recipients.length > 0 && m.recipients.every(validReceipt);
}
function permitted(me: Member, other: Member, to: string, request: boolean) {
  if (me.id === other.id) return false;
  if ((me.announcements || other.announcements) && (to !== "project" || request)) return false;
  if (to === "project") return !me.worker && !other.worker;
  if (to === "team") return !me.worker && other.worker?.owner === me.id && !other.worker.isolated;
  return to === other.id && (me.worker ? me.worker.owner === other.id : !other.worker || other.worker.owner === me.id);
}
const receipt = (m: Message, id: string) => m.recipients.find((r) => r.participant === id);
export function validMail(value: unknown, members: Member[], pairs: Pair[]): value is Message[] {
  if (!Array.isArray(value) || !value.every(validMessage)) return false;
  const byId = new Map(value.map((m) => [m.id, m])), people = new Map(members.map((p) => [p.id, p]));
  const keys = new Set<string>(), attempts = new Set<string>();
  return byId.size === value.length && value.every((m) => {
    const from = people.get(m.sender);
    if (!from || new Set(m.recipients.map((r) => r.participant)).size !== m.recipients.length) return false;
    for (const key of m.keys) {
      const scoped = m.sender + key;
      if (keys.has(scoped)) return false;
      keys.add(scoped);
    }
    if (m.continuation) {
      if (people.get(m.to)?.worker?.owner !== from.id || attempts.has(m.continuation.attempt)) return false;
      attempts.add(m.continuation.attempt);
    }
    if (m.reply_to) {
      const parent = byId.get(m.reply_to);
      if (!parent?.request || parent.sender !== m.to || receipt(parent, from.id)?.answer !== m.id) return false;
    }
    return m.recipients.every((r) => {
      const to = people.get(r.participant), answer = r.answer && byId.get(r.answer);
      return !!to && (typeof r.presented === "boolean" || m.request && !to.worker) && (permitted(from, to, m.to, m.request) || !m.request && !m.reply_to && m.to === to.id && !!pair(pairs, from.id, to.id)) && (r.answer === null ||
        m.request && !!answer && answer.reply_to === m.id && answer.sender === r.participant);
    });
  });
}

// A UTC-dated retry key can outlast the body. Compare only that message's
// original text during the remaining window, without keeping it readable.
const retryDigest = (id: string, text: string) => createHash("sha256").update(JSON.stringify([id, text])).digest("hex");

// Expiration must be publishable even when the inbox is full. For a short
// body the retained retry proof can be larger than the original JSON. Also
// reserve each possible wake claim and the largest remaining notice outcome.
const proofSize = Buffer.byteLength(JSON.stringify({ text: null, retryDigest: "0".repeat(64) }));
const unpresented = (r: Receipt) => !r.presented && !r.read && !r.acknowledged && !r.withdrawn;
const wakeGrowth = JSON.stringify("0".repeat(32)).length - "false".length;
export function mailReserve(messages: Message[]) {
  let bytes = 0;
  for (const m of messages) {
    // Resolving a request can shorten its lifetime from thirty days to seven.
    if (m.text !== null && m.text.length < proofSize && (m.request || m.keys.some((k) => keyDay(k) + 8 * day > m.expires)))
      bytes += Math.max(0, proofSize - Buffer.byteLength(JSON.stringify({ text: m.text })));
    if (m.request && m.text) for (const r of m.recipients)
      if (unpresented(r)) bytes += wakeGrowth;
    const phase = m.continuation?.phase;
    if (phase === "refused") bytes += "cancelled".length - phase.length;
    if (phase === "pending" || phase === "uncertain") bytes += Buffer.byteLength(',"send_recorded":false') + "uncertain".length - phase.length;
  }
  return bytes;
}

const sameText = (m: Message, text: string) => m.text === null ? m.retryDigest === retryDigest(m.id, text) : m.text === text;

// Bodies expire separately from references. Keep a linked request and its replies until
// all have expired. An old operation key cannot create a new delivery after pruning.
export function expire(s: State, now: number) {
  const keep = new Set<string>();
  for (const m of s.messages) {
    const retryable = m.keys.some((k) => keyDay(k) + 8 * day > now);
    if (m.expires <= now && m.text !== null) {
      if (retryable) m.retryDigest = retryDigest(m.id, m.text);
      m.text = null;
    }
    if (!retryable) {
      delete m.retryDigest;
      // An unsettled handoff can keep expired references alive. Keep the
      // original key and fence later retries against a clock rollback.
      if (m.text === null && m.keys.length > 1)
        for (const key of m.keys.splice(1)) s.prunedThrough = Math.max(s.prunedThrough ?? 0, keyDay(key));
    }
    // Expired content cannot cause a late dispatch. Keep the resolution
    // until the holder or sender settles a potentially lost handoff.
    const phase = m.continuation?.phase;
    if (phase === "pending" || phase === "uncertain" || m.text !== null || retryable)
      keep.add(m.reply_to ?? m.id);
  }
  // The next sender may have an older clock than the participant pruning the
  // snapshot. Never reopen a UTC key day whose operations we can no longer identify.
  s.messages = s.messages.filter((m) => {
    if (keep.has(m.reply_to ?? m.id)) return true;
    for (const k of m.keys) s.prunedThrough = Math.max(s.prunedThrough ?? 0, keyDay(k));
    return false;
  });
}
// A permanent departure closes the obligation, without withdrawing the text
// from the recipient. Stale presence alone says nothing about a future reply.
// A reminder can only point at an answer the worker still sees in its inbox.
export function awaitingReminder(answer: Message) {
  const r = answer.recipients[0];
  return !!answer.text && !!r && !r.withdrawn && !r.read && !r.acknowledged;
}
const open = (s: State, m: Message, r: Receipt) => !r.withdrawn && (m.request
  ? !r.answer && !s.members.some((p) => p.id === m.sender && p.status === "ended")
  : !r.read && !r.acknowledged);
// A claim can survive a crash on either side of the external notification.
// Neither the claim nor a subsequent read establishes that a turn started.
const wake = (r: Receipt) => typeof r.presented === "string" ? { wake: "uncertain" as const } : {};
const summary = (m: Message, r: Receipt) => ({
  ...wake(r),
  message_id: m.id, sender: m.sender, request: m.request, reply_to: m.reply_to, created: m.created, expires: m.expires,
  read: r.read, acknowledged: r.acknowledged, answered: !!r.answer, withdrawn: r.withdrawn, expired: m.text === null,
});
// A retired claim frees a slot, but still cannot prove whether input arrived.
const visiblePhase = (c: Continuation) => c.phase === "orphaned" ? "uncertain" : c.phase;
type Available = (member: Member) => boolean;
export function status(s: State, m: Message, available: Available = () => true) {
  const live = new Map(s.members.filter(reachable).map(p => [p.id, p]));
  const delivers = (id: string) => {
    const recipient = live.get(id);
    return recipient && available(recipient);
  };
  return { message_id: m.id, ...(m.continuation && { continuation: visiblePhase(m.continuation) }),
    ...(m.continuation?.send_recorded === false && { send_recorded: false }), recipients: m.recipients.map((r) => ({
    ...wake(r), participant: r.participant, read: r.read, acknowledged: r.acknowledged, answer: r.answer, withdrawn: r.withdrawn,
    expired: m.text === null, delivery: delivers(r.participant) ? "inbox" as const : "unavailable" as const,
  })) };
}
function resolved(m: Message, now: number) {
  if (m.recipients.every((r) => r.withdrawn || r.answer)) m.expires = Math.min(m.expires, now + 7 * day);
}
// A lost reply receipt may be requested again with identical text. This
// lookup never adds a retry key or exposes another recipient's answer.
export function savedReply(s: State, me: Member, request: string, text: string) {
  const parent = s.messages.find(m => m.id === request && m.request);
  const r = parent && receipt(parent, me.id);
  if (!r?.read || r.withdrawn || !r.answer) return;
  const answer = s.messages.find(m => m.id === r.answer);
  if (answer && sameText(answer, text)) return { message_id: answer.id, reply_to: request };
}
export function submit(s: State, me: Member, now: number, action: Outgoing, eligible: Available, recheck?: Available) {
  const { key, text } = action, reply = "reply_to" in action;
  if (!exact(fields(action), reply ? ["key", "text", "reply_to"] : ["key", "text", "to", "request"]) ||
    !validKey(key) || !validBody(text) ||
    (reply ? !identifier(action.reply_to) : !audience(action.to) || typeof action.request !== "boolean")) throw new Error("invalid message");
  const parent = reply ? s.messages.find((m) => m.id === action.reply_to && m.request) : undefined;
  const target = reply ? parent?.sender : action.to, request = !reply && action.request;
  const prior = s.messages.find((m) => m.sender === me.id && m.keys.includes(key));
  if (prior) {
    if (!sameText(prior, text) || prior.request !== request || prior.to !== target ||
      prior.reply_to !== (reply ? action.reply_to : null)) throw new Error("different operation");
    return status(s, prior, recheck);
  }
  // The age and pruning fences prevent new deliveries. An unanswered
  // question can still prove the original operation for up to 30 days.
  if (keyDay(key) <= (s.prunedThrough ?? -1) || keyDay(key) > now || now >= keyDay(key) + 8 * day) throw new Error("invalid key");
  const responding = parent && receipt(parent, me.id);
  if (reply) {
    if (!responding?.read || responding.withdrawn) throw new Error("cannot answer");
    if (responding.answer) {
      const answer = s.messages.find((m) => m.id === responding.answer);
      if (!answer || !sameText(answer, text)) throw new Error("already answered");
      answer.keys.push(key);
      return status(s, answer, recheck);
    }
    if (!parent?.text) throw new Error("expired question");
  }
  if (!target) throw new Error("unknown recipient");
  const peer = !request && !reply && pair(s.pairs, me.id, target)?.active;
  const recipients = s.members.filter((p) => {
    if (!(permitted(me, p, target, request) || peer && p.id === target) || !reachable(p) || !eligible(p)) return false;
    const outstanding = s.messages.filter((m) => {
      const prior = receipt(m, p.id);
      return m.text && prior && open(s, m, prior);
    });
    // A shared client can go away before a session ends. A full announcement
    // address must not prevent delivery to every other project lead.
    if (p.announcements && outstanding.length >= 256) return false;
    if (peer && outstanding.filter(m => m.sender !== me.worker?.owner).length >= 32) throw new Error("peer inbox full");
    if (outstanding.length >= 256) throw new Error("inbox full");
    return true;
  }).map(p => ({
    participant: p.id, presented: false, read: false, acknowledged: false, withdrawn: false, answer: null,
  }));
  if (!recipients.length) throw new Error("no recipients");
  const m: Message = { id: newId(), keys: [key], sender: me.id, to: target, request, text, reply_to: parent?.id ?? null,
    continuation: null, created: now, expires: now + (request ? 30 : 7) * day, recipients };
  if (responding && parent) { responding.answer = m.id; resolved(parent, now); }
  s.messages.push(m);
  return status(s, m);
}
function cancelNotice(m: Message) {
  const c = m.continuation;
  if (c && (c.phase === "pending" || c.phase === "refused")) c.phase = "cancelled";
  return { continuation: c && visiblePhase(c), recall: c?.phase === "cancelled" ? "cancelled" : "too_late" };
}
export function sent(s: State, me: Member, now: number, id: string, cancel: boolean, available: Available) {
  const m = s.messages.find((m) => m.sender === me.id && m.id === id);
  if (!m) throw new Error("unknown message");
  if (cancel && m.reply_to && !m.continuation) throw new Error("already answered");
  // Either party can withdraw a pending notice. The answer itself stays published.
  if (cancel && m.continuation) return { ...status(s, m, available), ...cancelNotice(m) };
  if (cancel && m.request && m.recipients.length === 1) {
    const answer = s.messages.find((a) => a.id === m.recipients[0]?.answer);
    if (answer?.continuation) return { ...status(s, m, available), ...cancelNotice(answer) };
  }
  if (cancel && m.text) {
    for (const r of m.recipients) if (!r.answer) r.withdrawn = true;
    resolved(m, now);
  }
  return status(s, m, available);
}
// A hook and a wait share the presentation mark. A signal never reads mail
// and another question stays available for its own notification.
type WakeClaim = { id: string; attempt: string };
export function wakeRequest(s: State, me: Member, claim?: WakeClaim) {
  for (const m of s.messages) {
    if (!m.request || !m.text || claim !== undefined && claim.id !== m.id) continue;
    const r = receipt(m, me.id);
    if (r && unpresented(r) && open(s, m, r)) {
      if (claim) r.presented = claim.attempt;
      return m.id;
    }
  }
}
// Only the adapter that definitely withheld this attempt may undo it.
export function releaseWake(s: State, me: Member, claim: WakeClaim) {
  const message = s.messages.find(m => m.id === claim.id);
  const r = message && receipt(message, me.id);
  if (r?.presented === claim.attempt) r.presented = false;
}
export function inbox(s: State, me: Member, mode: "unread" | "open" | "present" | "pending", selected?: Set<string>) {
  return s.messages.flatMap((m) => {
    const r = receipt(m, me.id);
    if (!r || !m.text || !open(s, m, r) || (mode !== "open" && r.read) ||
      (mode === "present" || mode === "pending") && r.presented || selected && !selected.has(m.id)) return [];
    if (mode === "present") r.presented = true;
    return [summary(m, r)];
  });
}
export function receive(s: State, me: Member, id: string, action: "read" | "ack") {
  const m = s.messages.find((m) => m.id === id), r = m && receipt(m, me.id);
  if (!m?.text || !r || r.withdrawn) throw new Error("unavailable");
  if (action === "read") { r.read = true; return { ...summary(m, r), text: m.text }; }
  r.acknowledged = true;
  return summary(m, r);
}


// Revocation closes outstanding deliveries and unspent grants in the same
// edit. Reallowing the pair cannot revive previously approved notes.
export const pairSubject = (a: string, b: string) =>
  createHash("sha256").update(JSON.stringify(["peers", ...[a, b].sort()])).digest("hex").slice(0, 32);

export function setPeers(s: State & { permits?: { request: string }[] }, me: Member, left: string, right: string,
  allow: boolean, check: (m: Member) => void) {
  const prior = pair(s.pairs, left, right)?.grant;
  peers(s, me, left, right, allow, check);
  if (allow) return;
  const subject = pairSubject(left, right);
  if (s.permits) s.permits = s.permits.filter(p => p.request !== subject && p.request !== prior);
  for (const m of s.messages) {
    if (m.sender === left && m.to === right || m.sender === right && m.to === left)
      for (const r of m.recipients) r.withdrawn = true;
  }
}

// An owner's view is never a delivery. Inspection changes no recipient state.
export function peerHistory(s: State, me: Member, id?: string) {
  if (me.worker) throw new Error("owner required");
  const owned = new Set(s.members.filter((m) => m.worker?.owner === me.id).map((m) => m.id));
  const history = s.messages.filter((m) => m.text && owned.has(m.sender) && owned.has(m.to));
  if (id === undefined) return history.map((m) => ({ message_id: m.id, sender: m.sender, to: m.to, created: m.created }));
  const message = history.find((m) => m.id === id);
  if (!message) throw new Error("unknown exchange");
  return { message_id: id, sender: message.sender, to: message.to, text: message.text };
}
