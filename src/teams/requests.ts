// A direct participant chooses a question explicitly. Never infer a destination
// from the last read, the last signal or the number of remaining questions.
import { setTimeout as sleep } from "node:timers/promises";
import { fields } from "../platform/fields.ts";
import { peerHistory, setPeers, audience, inbox, messageKey, receive, savedReply, sent, submit, validBody, validKey } from "./mail.ts";
import { defaultLease, describe, description, digest, exact, identifier, roster, type Member } from "./participants.ts";
import { consume, issue, permitLifetime, validAt, type Call } from "./permits.ts";
import { waitForMember } from "./wait.ts";
import { available, retireGone } from "./run.ts";
import { retryBusy, TeamError, type Project, type State } from "./store.ts";

// A server several sessions share answers one call at a time, and an approval lasts ten seconds: a wait held
// there would spend the other sessions' approvals. `held` is the longest a wait may stay open: none there.
function operation(name: unknown, args: Record<string, unknown>, server = "routr", held = 5000) {
  if (name === "wait") {
    const { roster_key, timeout_ms: timeout = 0 } = args;
    if (Object.keys(args).some(k => !["roster_key", "timeout_ms"].includes(k)) ||
      typeof timeout !== "number" || !Number.isSafeInteger(timeout) || timeout < 0 || timeout > held ||
      roster_key != null && !digest(roster_key)) return;
    const options = { roster_key, timeout };
    return { server, name, text: JSON.stringify(options), options } as const;
  }
  if (name === "peers" && exact(args, ["left", "right", "allow"]) &&
    identifier(args.left) && identifier(args.right) && typeof args.allow === "boolean")
    return { server, name, key: args.left, to: args.right, request: args.allow, text: null } as const;
  if (name === "peer_history" && (exact(args, []) || exact(args, ["message_id"]) && identifier(args.message_id)))
    return { server, name, key: identifier(args.message_id) ? args.message_id : undefined, text: null } as const;
  if ((name === "requests" || name === "roster" || name === "inbox") && exact(args, []))
    return { server, name, text: null } as const;
  if (name === "describe" && exact(args, ["description"]) && description(args.description))
    return { server, name, text: args.description } as const;
  if (name === "message" && exact(args, ["key", "to", "text", "request"]) && validKey(args.key) &&
    audience(args.to) && validBody(args.text) && typeof args.request === "boolean")
    return { server, name, key: args.key, to: args.to, text: args.text, request: args.request } as const;
  if ((name === "read" || name === "ack" || name === "status" || name === "cancel") &&
    exact(args, ["message_id"]) && identifier(args.message_id))
    return { server, name, key: args.message_id, text: null } as const;
  if (name === "reply" && exact(args, ["reply_to", "text"]) && identifier(args.reply_to) && validBody(args.text))
    return { server, name, key: args.reply_to, text: args.text } as const;
}
type Operation = NonNullable<ReturnType<typeof operation>>;
const subject = (me: Member, call: Operation) => call.name === "message" || !("key" in call) || !call.key ? me.id : call.key;
const questions = (s: State, me: Member) => inbox(s, me, "open").filter(m => m.request);
// Every tool here is a lead's. A worker has commands of its own (worker-mail).
function eligible(s: State, me: Member, call: Operation) {
  if (me.worker) return false;
  if (call.name === "message" || !("key" in call) || !call.key) return true;
  if (call.name === "peers" || call.name === "peer_history") return true;
  if (call.name === "status" || call.name === "cancel") return s.messages.some(m => m.id === call.key && m.sender === me.id);
  if (call.name === "reply") return !!savedReply(s, me, call.key, call.text) ||
    questions(s, me).some(m => m.message_id === call.key && m.read);
  return s.messages.some(m => m.id === call.key && m.text && m.recipients.some(r => r.participant === me.id && !r.withdrawn));
}

export function approveRequest(s: State, me: Member, now: number, name: unknown, input: unknown, server = "routr", correlation?: string) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return;
  const call = operation(name, fields(input), server, correlation ? 0 : undefined);
  if (call && eligible(s, me, call)) return issue(s.permits ??= [], me, subject(me, call), call, now, correlation);
}

type Verify = (s: State, now: number) => Member | undefined;

// Commit consumption before attempting publication. A rejected write
// (for example a full inbox) must never restore a single-use approval.
export async function spend(project: Project, member: Verify, callId: string, call: Call, signal?: AbortSignal) {
  const until = performance.now() + permitLifetime;
  let spending = false;
  const take = () => project.edit((s, now) => {
    const me = member(s, now);
    if (!me) return;
    const list = s.permits ?? [], before = list.length;
    const grant = consume(list, me, callId, call);
    // A mismatched invocation spends the approval too. If publication
    // fails afterward the original snapshot can still contain its proof.
    spending = list.length !== before;
    return grant;
  });
  const retry = (error: unknown) => error instanceof TeamError && (error.message === "busy" || spending);
  try { return await retryBusy(take, "mail", undefined, signal); }
  catch (error) { if (!retry(error)) throw error; }
  // The call has failed. Only discard the proof while it can still be
  // replayed. Never publish the requested action on a recovery attempt.
  while (!signal?.aborted && performance.now() < until) {
    await sleep(50, undefined, { signal });
    try { take(); return; }
    catch (error) { if (!retry(error)) throw error; }
  }
}

export async function invokeRequest(project: Project, member: Verify, live: () => Promise<boolean>,
  name: unknown, input: unknown, { signal, server, shared }: { signal?: AbortSignal; server?: string; shared?: boolean } = {}) {
  const { callId, ...args } = fields(input), call = operation(name, args, server, shared ? 0 : undefined);
  if (!identifier(callId) || !call || Array.isArray(input)) return;
  // Closing a shared stream cannot retire the session. Finish spending
  // its approval even after cancellation so another stream cannot reuse it.
  const permit = await spend(project, member, callId, call, shared ? undefined : signal);
  // The approval is spent before the session is checked again: a call
  // refused from here on is gone. One refused earlier, with the session not
  // qualifying when it was made, leaves its approval usable until it expires.
  if (!permit) return;
  if (call.name === "wait") {
    return waitForMember(project, (s, now) => {
      const me = member(s, now);
      if (me && permit.request === me.id && validAt(permit, now) && eligible(s, me, call)) return me;
    }, { ...call.options, pause: ms => sleep(ms, undefined, { signal }) }, defaultLease, live);
  }
  // Concurrent inbox polls can occupy the guard across several session
  // checks. Retry this transaction only, with the original spent grant.
  return retryBusy(() => project.edit((s, now) => {
    const me = member(s, now);
    if (signal?.aborted || !me || !validAt(permit, now) || permit.request !== subject(me, call) || !eligible(s, me, call)) return;
    me.seen = now;
    retireGone(project, s.members, me);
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
        return submit(s, me, now, { key, text, to, request }, recipient, delivery);
      }
      case "status": case "cancel":
        return sent(s, me, now, call.key, call.name === "cancel", delivery);
      case "requests":
        return questions(s, me).map(({ message_id, sender, created, expires, read }) =>
          ({ message_id, sender, created, expires, read }));
      case "inbox":
        return inbox(s, me, "unread");
      case "ack":
        return receive(s, me, call.key, "ack");
      case "read": {
        const letter = receive(s, me, call.key, "read");
        if ("text" in letter) return { message_id: call.key, sender: letter.sender, correspondence: letter.text };
        return;
      }
      case "reply": {
        const prior = savedReply(s, me, call.key, call.text);
        if (prior) return prior;
        const saved = submit(s, me, now, { key: messageKey(now), reply_to: call.key, text: call.text }, recipient, delivery);
        return { message_id: saved.message_id, reply_to: call.key };
      }
    }
  }), "mail", live, signal);
}
