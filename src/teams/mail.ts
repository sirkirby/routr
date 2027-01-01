// One operation owns the original audience. A request has one resolution per recipient,
// independent of retry keys. Nothing here starts, resumes or writes to a harness: a
// worker reads its mail with a command it runs, and a lead by command or tool.
import { createHash } from "node:crypto";
import { pair, peers, type Pair } from "./peers.ts";
import { fields } from "../platform/fields.ts";
import { bind, hookRoute, digest, exact, findOrMake, identifier, listed, newId, projectLeads, reachable, timestamp, type Member, type Origin } from "./participants.ts";
import { readMail } from "./session-event.ts";

const day = 86_400_000;
const keyDay = (key: string) => Date.parse(key.slice(0, 10) + "T00:00:00Z");
export const validKey = (key: unknown): key is string => typeof key === "string" && /^\d{4}-\d\d-\d\d\.[0-9a-f]{32}$/.test(key) &&
  Number.isFinite(keyDay(key)) && new Date(keyDay(key)).toISOString().slice(0, 10) === key.slice(0, 10);
export const messageKey = (now = Date.now()) => new Date(now).toISOString().slice(0, 10) + "." + newId();
// Only true consumes the prompt note (a prompt or the foreground wait tool).
// "stop" consumes the continuation and turn-end watcher, including when the lead listed the mail.
// "notice" does the same, but can be released if the terminal or queue refuses the handoff.
type Receipt = { participant: string; presented: boolean | "notice" | "stop"; read: boolean; acknowledged: boolean; withdrawn: boolean; answer: string | null };
export type Message = { id: string; sender: string; keys: string[]; to: string; request: boolean; reply_to: string | null;
  created: number; expires: number; text: string | null; retryDigest?: string; recipients: Receipt[] };
type Outgoing = { key: string; text: string } & ({ to: string; request: boolean } | { reply_to: string });
// The sends a caller is told apart from every other failure. Their words name no mail and no participant.
export class NotSent extends Error {
  constructor(why: "inbox full" | "nobody" | "key used" | "key stale") { super(why); }
}
type State = { prunedThrough?: number; members: Member[]; messages: Message[]; pairs: Pair[] };
export const validBody = (v: unknown): v is string => typeof v === "string" && !!v.trim() && !v.includes("\0") && Buffer.byteLength(v) <= 4096;
export const audience = (v: unknown): v is string => identifier(v) || v === "project" || v === "team";
const validReceipt = (value: unknown): value is Receipt => {
  const r = fields(value);
  return exact(r, ["participant", "presented", "read", "acknowledged", "withdrawn", "answer"]) && identifier(r.participant) &&
    (typeof r.presented === "boolean" || r.presented === "notice" || r.presented === "stop") && typeof r.read === "boolean" && typeof r.acknowledged === "boolean" &&
    typeof r.withdrawn === "boolean" && (r.answer === null || identifier(r.answer) && r.read && !r.withdrawn);
};
function validMessage(value: unknown): value is Message {
  const m = fields(value);
  const keys = ["id", "sender", "keys", "to", "request", "reply_to", "created", "expires", "text", "recipients"];
  if (Object.hasOwn(m, "retryDigest")) {
    if (m.text !== null || !digest(m.retryDigest)) return false;
    keys.push("retryDigest");
  }
  return exact(m, keys) &&
    identifier(m.id) && identifier(m.sender) && Array.isArray(m.keys) && m.keys.length > 0 && m.keys.every(validKey) && audience(m.to) &&
    typeof m.request === "boolean" && (m.reply_to === null || identifier(m.reply_to) && !m.request && identifier(m.to)) &&
    timestamp(m.created) && timestamp(m.expires) && m.expires > m.created && m.expires - m.created <= (m.request ? 30 : 7) * day &&
    (m.text === null || validBody(m.text)) && Array.isArray(m.recipients) && m.recipients.length > 0 && m.recipients.every(validReceipt);
}
function canAddress(me: Member, other: Member, to: string) {
  if (me.id === other.id) return false;
  if (to === "project") return !me.worker && !other.worker;
  if (to === "team") return !me.worker && other.worker?.owner === me.id;
  return to === other.id && (me.worker ? me.worker.owner === other.id : !other.worker || other.worker.owner === me.id);
}
const receipt = (m: Message, id: string) => m.recipients.find((r) => r.participant === id);
export function validMail(value: unknown, members: Member[], pairs: Pair[]): value is Message[] {
  if (!Array.isArray(value) || !value.every(validMessage)) return false;
  const byId = new Map(value.map((m) => [m.id, m])), people = new Map(members.map((p) => [p.id, p]));
  const keys = new Set<string>();
  return byId.size === value.length && value.every((m) => {
    const from = people.get(m.sender);
    if (!from || new Set(m.recipients.map((r) => r.participant)).size !== m.recipients.length) return false;
    for (const key of m.keys) {
      const scoped = m.sender + key;
      if (keys.has(scoped)) return false;
      keys.add(scoped);
    }
    if (m.reply_to) {
      const parent = byId.get(m.reply_to);
      if (!parent?.request || parent.sender !== m.to || receipt(parent, from.id)?.answer !== m.id) return false;
    }
    return m.recipients.every((r) => {
      const to = people.get(r.participant), answer = r.answer && byId.get(r.answer);
      return !!to && (canAddress(from, to, m.to) || !m.request && !m.reply_to && m.to === to.id && !!pair(pairs, from.id, to.id)) && (r.answer === null ||
        m.request && !!answer && answer.reply_to === m.id && answer.sender === r.participant);
    });
  });
}

// A UTC-dated retry key can outlast the body. Compare only that message's
// original text during the remaining window, without keeping it readable.
const retryDigest = (id: string, text: string) => createHash("sha256").update(JSON.stringify([id, text])).digest("hex");

// Expiration must be publishable even when the inbox is full. For a short
// body the retained retry proof can be larger than the original JSON.
const proofSize = Buffer.byteLength(JSON.stringify({ text: null, retryDigest: "0".repeat(64) }));
export function mailReserve(messages: Message[]) {
  let bytes = 0;
  for (const m of messages) {
    // Resolving a request can shorten its lifetime from thirty days to seven.
    if (m.text !== null && m.text.length < proofSize && (m.request || m.keys.some((k) => keyDay(k) + 8 * day > m.expires)))
      bytes += Math.max(0, proofSize - Buffer.byteLength(JSON.stringify({ text: m.text })));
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
      // Keep the original key and fence later retries against a clock rollback.
      if (m.text === null && m.keys.length > 1)
        for (const key of m.keys.splice(1)) s.prunedThrough = Math.max(s.prunedThrough ?? 0, keyDay(key));
    }
    if (m.text !== null || retryable) keep.add(m.reply_to ?? m.id);
  }
  // The next sender may have an older clock than the participant pruning the
  // snapshot. Never reopen a UTC key day whose operations we can no longer identify.
  s.messages = s.messages.filter((m) => {
    if (keep.has(m.reply_to ?? m.id)) return true;
    for (const k of m.keys) s.prunedThrough = Math.max(s.prunedThrough ?? 0, keyDay(k));
    return false;
  });
}
// A departure closes the obligation, without withdrawing the text from the recipient, and frees the
// recipient's inbox. A lead's own workers are the exception: its session can come back for their answers, so
// what it asked them stays open. Stale presence alone says nothing about a future reply.
const departed = (s: State, m: Message, r: Receipt) => {
  const sender = s.members.find((p) => p.id === m.sender);
  return sender?.status === "ended" && !s.members.some((w) => w.id === r.participant && w.worker?.owner === sender.id);
};
// A question a participant holds that its asker's end has closed: still there to read, with nobody to answer.
export function askerEnded(s: State, me: Member, id: string) {
  const m = s.messages.find((m) => m.id === id && m.request), r = m && receipt(m, me.id);
  return !!m && !!r && !r.answer && !r.withdrawn && departed(s, m, r);
}
const open = (s: State, m: Message, r: Receipt) => !r.withdrawn && (m.request
  ? !r.answer && !departed(s, m, r)
  : !r.read && !r.acknowledged);
const summary = (m: Message, r: Receipt) => ({
  message_id: m.id, sender: m.sender, request: m.request, reply_to: m.reply_to, created: m.created, expires: m.expires,
  read: r.read, acknowledged: r.acknowledged, answered: !!r.answer, withdrawn: r.withdrawn, expired: m.text === null,
});
type Available = (member: Member) => boolean;
export function status(s: State, m: Message, available: Available = () => true) {
  const live = new Map(s.members.filter(reachable).map(p => [p.id, p]));
  const delivers = (id: string) => {
    const recipient = live.get(id);
    return recipient && available(recipient);
  };
  return { message_id: m.id, recipients: m.recipients.map((r) => ({
    participant: r.participant, read: r.read, acknowledged: r.acknowledged, answer: r.answer, withdrawn: r.withdrawn,
    expired: m.text === null, delivery: delivers(r.participant) ? "inbox" as const : "unavailable" as const,
  })) };
}
function resolved(m: Message, now: number) {
  if (m.recipients.every((r) => r.withdrawn || r.answer)) m.expires = Math.min(m.expires, now + 7 * day);
}
// A participant's own question, while it is kept.
export const askedBy = (s: State, me: Member, question: string) => s.messages.some((m) => m.id === question && m.request && m.sender === me.id);
// The answer a participant's own question got, while its text is kept.
export function answerTo(s: State, me: Member, question: string) {
  if (!askedBy(s, me, question)) throw new Error("unknown question");
  return s.messages.find((m) => m.reply_to === question && m.to === me.id && m.text);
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
      prior.reply_to !== (reply ? action.reply_to : null)) throw new NotSent("key used");
    return status(s, prior, recheck);
  }
  // The age and pruning fences prevent new deliveries. An unanswered
  // question can still prove the original operation for up to 30 days.
  if (keyDay(key) <= (s.prunedThrough ?? -1) || keyDay(key) > now || now >= keyDay(key) + 8 * day) throw new NotSent("key stale");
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
  let full = false;
  const recipients = s.members.filter((p) => {
    if (target === "project" && !listed(p, now)) return false;
    // A worker's own lead takes its mail while its session is away: it can come back as the same lead.
    const own = me.worker?.owner === p.id;
    if (!(canAddress(me, p, target) || peer && p.id === target) || !(reachable(p) || own) || !eligible(p)) return false;
    const outstanding = s.messages.filter((m) => {
      const prior = receipt(m, p.id);
      return m.text && prior && open(s, m, prior);
    });
    // One full inbox must not block a notice to the rest of the project.
    if (target === "project" && outstanding.length >= 256) { full = true; return false; }
    if (peer && outstanding.filter(m => m.sender !== me.worker?.owner).length >= 32 || outstanding.length >= 256)
      throw new NotSent("inbox full");
    return true;
  }).map(p => ({
    participant: p.id, presented: false, read: false, acknowledged: false, withdrawn: false, answer: null,
  }));
  if (!recipients.length) throw new NotSent(full ? "inbox full" : "nobody");
  const m: Message = { id: newId(), keys: [key], sender: me.id, to: target, request, text, reply_to: parent?.id ?? null,
    created: now, expires: now + (request ? 30 : 7) * day, recipients };
  if (responding && parent) { responding.answer = m.id; resolved(parent, now); }
  s.messages.push(m);
  return status(s, m);
}
export function sent(s: State, me: Member, now: number, id: string, cancel: boolean, available: Available) {
  const m = s.messages.find((m) => m.sender === me.id && m.id === id);
  if (!m) throw new Error("unknown message");
  if (cancel && m.reply_to) throw new Error("already answered");
  if (cancel && m.text) {
    for (const r of m.recipients) if (!r.answer) r.withdrawn = true;
    resolved(m, now);
  }
  return status(s, m, available);
}
function delivery(s: State, m: Message, me: Member, includeRead = false) {
  const r = receipt(m, me.id);
  if (r && m.text && (includeRead || !r.read) && open(s, m, r)) return r;
}

// Only new mail can continue a turn. An unread question can still need a typed retry.
const unannounced = (r: Receipt) => !r.presented && !r.acknowledged;
export const newMail = (s: State, me: Member) => s.messages.some(m => {
  const r = delivery(s, m, me);
  return r && unannounced(r);
});
export function wakeable(s: State, me: Member, id: string) {
  const m = s.messages.find(m => m.id === id), r = m && delivery(s, m, me);
  if (r) return unannounced(r) ? "new" : "retry";
}

// Claim just the mail this signal covers. A refused terminal handoff must not
// take back a prompt or wait that presented the same mail in the meantime.
export function announce(s: State, me: Member, route: "notice" | "stop") {
  const ids = [];
  for (const m of s.messages) {
    const r = delivery(s, m, me);
    if (!r || !unannounced(r)) continue;
    r.presented = route;
    ids.push(m.id);
  }
  return ids;
}
export function releaseNotice(s: State, me: Member, ids: Set<string>) {
  for (const m of s.messages) if (ids.has(m.id)) {
    const r = receipt(m, me.id);
    if (r?.presented === "notice") r.presented = false;
  }
}
export function inbox(s: State, me: Member, mode: "unread" | "open" | "present" | "pending" | "list" | "requests", selected?: Set<string>) {
  return s.messages.flatMap((m) => {
    if (selected && !selected.has(m.id) || mode === "requests" && !m.request) return [];
    const r = delivery(s, m, me, mode === "open" || mode === "requests");
    if (!r || (mode === "present" || mode === "pending") && r.presented === true) return [];
    if (mode === "present") r.presented = true;
    if ((mode === "list" || mode === "requests") && !r.read && r.presented !== true) r.presented = "stop";
    return [summary(m, r)];
  });
}
// What a lead is told at a prompt, on every harness: that the leads listed changed or that mail is waiting, never a
// description or a message's text. `noticed` records it once the harness has taken the line, so a short write or a
// closed hook stream leaves the signal for the next prompt, and mail arriving meanwhile keeps its own.
export function promptNotice(s: State, origin: Origin, now: number, hook?: { env: NodeJS.ProcessEnv; route: string }) {
  const me = findOrMake(s, origin, now, hook && { env: hook.env, source: "UserPromptSubmit" });
  if (!me || !reachable(me) || me.seen > now) return;
  // A prompt can be the first hook. Record that even if the roster changes
  // during delivery and noticed() cannot mark it as shown.
  if (hook && !me.route) bind(me, hook.route);
  const { roster_key } = projectLeads(s.members, me, now);
  const changed = me.roster !== roster_key, mail = inbox(s, me, "pending").map(item => item.message_id);
  if (!changed && !mail.length) return;
  return { participant: me.id, instance: me.instance, route: hookRoute(me), roster_key, mail, text: [
    ...(changed ? [`Local leads changed. Check routr team.`] : []),
    ...(mail.length ? [`Team mail is waiting. Check routr inbox. ` + readMail] : []),
  ].join(" ") };
}
export function noticed(s: State, now: number, notice: Omit<NonNullable<ReturnType<typeof promptNotice>>, "text">) {
  const me = s.members.find(m => m.id === notice.participant);
  if (!me || !reachable(me) || me.seen > now || me.instance !== notice.instance || hookRoute(me) !== notice.route) return;
  if (projectLeads(s.members, me, now).roster_key === notice.roster_key) me.roster = notice.roster_key;
  if (notice.mail.length) inbox(s, me, "present", new Set(notice.mail));
}
// A message this participant was sent and can still read or dismiss.
export function held(s: State, me: Member, id: string) {
  const m = s.messages.find((m) => m.id === id), r = m && receipt(m, me.id);
  return m?.text && r && !r.withdrawn ? { m, r } : undefined;
}
export function receive(s: State, me: Member, id: string, action: "read" | "ack") {
  const found = held(s, me, id);
  if (!found) throw new Error("unavailable");
  const { m, r } = found;
  // A lead that reads mail, or dismisses a note or an answer, has taken the notice: the next mail may type one
  // again. A dismissed question stays unread, and a worker waiting on it would type at once.
  if (action === "read" || !m.request) delete me.notified;
  if (action === "read") { r.read = true; return { ...summary(m, r), text: m.text! }; }
  r.acknowledged = true;
  return summary(m, r);
}


// Revocation closes outstanding deliveries in the same edit.
export function setPeers(s: State, me: Member, left: string, right: string, allow: boolean, check: (m: Member) => void) {
  peers(s, me, left, right, allow, check);
  if (allow) return;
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
