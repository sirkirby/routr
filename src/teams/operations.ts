// What a lead can do in its team, as one implementation: the request is checked, the member's right to it is
// checked, and the operation runs over the store. Every entry point comes through here, so a rule about mail or
// the roster is written once. How a caller proves who it is belongs to the entry point, not to this module.
import { setTimeout as sleep } from "node:timers/promises";
import { fields } from "../platform/fields.ts";
import { waitForMember } from "./wait.ts";
import { peerHistory, setPeers, audience, inbox, messageKey, receive, savedReply, sent, validBody, validKey } from "./mail.ts";
import { defaultLease, describe, description, digest, exact, identifier, roster, type Member } from "./participants.ts";
import { available, retireGone } from "./run.ts";
import { sendMail } from "./wake.ts";
import { retryBusy, TeamError, type Project, type State } from "./store.ts";

// A shared server answers one call at a time, so it cannot hold a wait open.
export function operation(name: unknown, args: Record<string, unknown>, held = 5000) {
  if (name === "wait") {
    const { roster_key, timeout_ms: timeout = 0 } = args;
    if (Object.keys(args).some(k => !["roster_key", "timeout_ms"].includes(k)) ||
      typeof timeout !== "number" || !Number.isSafeInteger(timeout) || timeout < 0 || timeout > held ||
      roster_key != null && !digest(roster_key)) return;
    const options = { roster_key, timeout };
    return { name, options } as const;
  }
  if (name === "peers" && exact(args, ["left", "right", "allow"]) &&
    identifier(args.left) && identifier(args.right) && typeof args.allow === "boolean")
    return { name, key: args.left, to: args.right, request: args.allow } as const;
  if (name === "peer_history" && (exact(args, []) || exact(args, ["message_id"]) && identifier(args.message_id)))
    return { name, key: identifier(args.message_id) ? args.message_id : undefined } as const;
  if ((name === "requests" || name === "roster" || name === "inbox") && exact(args, []))
    return { name } as const;
  if (name === "describe" && exact(args, ["description"]) && description(args.description))
    return { name, text: args.description } as const;
  if (name === "message" && exact(args, ["key", "to", "text", "request"]) && validKey(args.key) &&
    audience(args.to) && validBody(args.text) && typeof args.request === "boolean")
    return { name, key: args.key, to: args.to, text: args.text, request: args.request } as const;
  if ((name === "read" || name === "ack" || name === "status" || name === "cancel") &&
    exact(args, ["message_id"]) && identifier(args.message_id))
    return { name, key: args.message_id } as const;
  if (name === "reply" && exact(args, ["reply_to", "text"]) && identifier(args.reply_to) && validBody(args.text))
    return { name, key: args.reply_to, text: args.text } as const;
}
export type Operation = NonNullable<ReturnType<typeof operation>>;
const questions = (s: State, me: Member) => inbox(s, me, "open").filter(m => m.request);
// Every operation here is a lead's. A worker has commands of its own (worker-mail).
export function eligible(s: State, me: Member, call: Operation) {
  if (me.worker) return false;
  if (call.name === "message" || !("key" in call) || !call.key) return true;
  if (call.name === "peers" || call.name === "peer_history") return true;
  if (call.name === "status" || call.name === "cancel") return s.messages.some(m => m.id === call.key && m.sender === me.id);
  if (call.name === "reply") return !!savedReply(s, me, call.key, call.text) ||
    questions(s, me).some(m => m.message_id === call.key && m.read);
  return s.messages.some(m => m.id === call.key && m.text && m.recipients.some(r => r.participant === me.id && !r.withdrawn));
}

// One operation inside the caller's edit of the store. A wait is not one: it holds no edit open.
export function perform(project: Project, s: State, me: Member, now: number, call: Exclude<Operation, { name: "wait" }>) {
  me.seen = now;
  retireGone(project, s.members);
  const delivery = (m: Member) => available(project, m);
  const recipient = (m: Member) => available(project, m, { strict: true });
  switch (call.name) {
    case "peers":
      setPeers(s, me, call.key, call.to, call.request, m => {
        if (!recipient(m)) throw new TeamError("unavailable");
      });
      return { allowed: call.request };
    case "peer_history": {
      const item = peerHistory(s, me, call.key);
      if (Array.isArray(item)) return item;
      const { text, ...metadata } = item;
      return { ...metadata, correspondence: text };
    }
    case "roster":
      return { participant: me.id, key: messageKey(now), members: roster(s.members, me, now, defaultLease, delivery) };
    case "describe":
      describe(me, call.text);
      return { described: true };
    case "message": {
      const { key, text, to, request } = call;
      return sendMail(project, s, me, now, { key, text, to, request }, recipient, delivery);
    }
    case "status": case "cancel":
      return sent(s, me, now, call.key, call.name === "cancel", delivery);
    case "requests":
      return inbox(s, me, "requests").map(({ message_id, sender, created, expires, read }) =>
        ({ message_id, sender, created, expires, read }));
    case "inbox":
      return inbox(s, me, "list");
    case "ack":
      return receive(s, me, call.key, "ack");
    case "read": {
      const letter = receive(s, me, call.key, "read");
      if ("text" in letter) return { message_id: call.key, sender: letter.sender, correspondence: letter.text };
      return;
    }
    case "reply": {
      return sendMail(project, s, me, now, { key: messageKey(now), reply_to: call.key, text: call.text }, recipient, delivery);
    }
  }
}

// Resolve the caller and perform the operation in the same guarded edit.
// A wait releases the guard between polls and checks the connection again each time.
export async function invokeTool(project: Project, member: (s: State, now: number) => Member | undefined,
  live: () => Promise<boolean>, name: unknown, input: unknown, signal: AbortSignal | undefined, { shared = false, env = process.env } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return;
  const call = operation(name, fields(input), shared ? 0 : undefined);
  if (!call) return;
  if (call.name === "wait")
    return waitForMember(project, member, { ...call.options, pause: ms => sleep(ms, undefined, { signal }) }, defaultLease, live);
  const result = await retryBusy(() => project.edit((s, now) => {
    const me = member(s, now);
    if (me && eligible(s, me, call)) return perform(project, s, me, now, call);
  }), "mail", live, signal);
  return typeof result === "function" ? result({}, env) : result;
}
