// A direct participant chooses a question explicitly. Never infer a destination
// from the last read, the last signal or the number of remaining questions.
import { setTimeout as sleep } from "node:timers/promises";
import { fields } from "../platform/fields.ts";
import { pair } from "./peers.ts";
import { awaitingReminder, pairSubject, peerHistory, setPeers, audience, inbox, messageKey, receive, savedReply, sent, submit, validBody, validKey } from "./mail.ts";
import { defaultLease, describe, description, digest, end, exact, identifier, roster, type Member } from "./participants.ts";
import { consume, issue, permitLifetime, validAt, type Call } from "./permits.ts";
import { progress, waitForMember } from "./wait.ts";
import { workerLaunch } from "./worker-launch.ts";
import { answerAndContinue, available, removedRun } from "./run.ts";
import { retryBusy, TeamError, type Project, type State } from "./store.ts";

function operation(name: unknown, args: Record<string, unknown>, server = "routr") {
  if (name === "progress" && Object.keys(args).length) {
    const { runs, roster_key, timeout_ms: timeout = 0 } = args;
    if (Object.keys(args).some(k => !["runs", "roster_key", "timeout_ms"].includes(k)) ||
      typeof timeout !== "number" || !Number.isSafeInteger(timeout) || timeout < 0 || timeout > 5000 ||
      roster_key != null && !digest(roster_key) ||
      runs !== undefined && (!Array.isArray(runs) || runs.length > 256 || !runs.every(identifier) || new Set(runs).size !== runs.length)) return;
    const options = { runs: runs?.slice(), roster_key, timeout };
    return { server, name, text: JSON.stringify(options), options } as const;
  }
  if (name === "reply_and_notify" && exact(args, ["key", "reply_to", "text", "run",
    ...(Object.hasOwn(args, "retry") ? ["retry"] : [])]) && identifier(args.reply_to) && validBody(args.text) &&
    validKey(args.key) && identifier(args.run) && (args.retry === undefined || typeof args.retry === "boolean")) {
    const action = { key: args.key, run: args.run, reply_to: args.reply_to, text: args.text,
      kind: "other" as const, ...(args.retry !== undefined && { retry: args.retry }) };
    return { server, name, key: args.reply_to, text: JSON.stringify(action), action } as const;
  }
  if (name === "peers" && exact(args, ["left", "right", "allow"]) &&
    identifier(args.left) && identifier(args.right) && typeof args.allow === "boolean")
    return { server, name, key: args.left, to: args.right, request: args.allow, text: null } as const;
  if (name === "peer_history" && (exact(args, []) || exact(args, ["message_id"]) && identifier(args.message_id)))
    return { server, name, key: identifier(args.message_id) ? args.message_id : undefined, text: null } as const;
  if (name === "peer_note" && exact(args, ["key", "to", "text"]) && validKey(args.key) &&
    identifier(args.to) && validBody(args.text))
    return { server, name, key: args.key, to: args.to, text: args.text } as const;
  if (name === "retire_worker" && exact(args, ["run"]) && identifier(args.run))
    return { server, name, key: args.run, text: null } as const;
  if (name === "launch_worker" && server === "routr") return workerLaunch(args);
  if ((name === "requests" || name === "roster" || name === "progress" || name === "inbox") && exact(args, []))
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
const subject = (s: State, me: Member, call: Operation) =>
  call.name === "peer_note" ? pair(s.pairs, me.id, call.to)?.grant ?? pairSubject(me.id, call.to) :
  call.name === "peers" ? pair(s.pairs, call.key, call.to)?.grant ?? pairSubject(call.key, call.to) :
  call.name === "message" || call.name === "launch_worker" ? me.id : call.key ?? me.id;
const questions = (s: State, me: Member) => inbox(s, me, "open").filter(m => m.request);
export const announcementNames = ["roster", "describe", "status", "cancel", "inbox", "read", "ack", "message", "requests", "reply"];
function eligible(s: State, me: Member, call: Operation) {
  // A Codex lead has no workers. Mail to its empty team finds no recipient.
  if (me.announcements && !announcementNames.includes(call.name)) return false;
  if (call.name === "peers" || call.name === "peer_history") return !me.worker;
  if (call.name === "peer_note") return !!me.worker && !!pair(s.pairs, me.id, call.to)?.active &&
    s.members.some(owner => owner.id === me.worker?.owner && owner.status === "open");
  if (me.worker && !["roster", "requests", "inbox", "read", "ack", "reply"].includes(call.name)) return false;
  if (call.name === "reply_and_notify") {
    const target = s.members.find(m => m.worker?.run === call.action.run);
    if (!me.route || !target?.worker || target.worker.isolated || target.worker.owner !== me.id) return false;
    if (!s.messages.some(m => m.id === call.key && m.sender === target.id)) return false;
    const saved = savedReply(s, me, call.key, call.action.text);
    if (!saved) return !call.action.retry && questions(s, me).some(m => m.message_id === call.key && m.read);
    const answer = s.messages.find(m => m.id === saved.message_id)!;
    // Replaying a lost receipt never repeats the send. A different key may
    // replace an unclaimed attempt or retry a confirmed refusal.
    return answer.keys.includes(call.action.key) || !call.action.retry ||
      (answer.continuation?.phase === "refused" || answer.continuation?.phase === "pending") &&
        awaitingReminder(answer);
  }
  if (call.name === "retire_worker") return !me.worker && !!me.route &&
    s.members.some(m => m.worker?.run === call.key && m.worker.owner === me.id && !m.worker.isolated &&
      m.status !== "ended" && ["reserved", "uncertain"].includes(m.worker.launch));
  if (call.name === "launch_worker") return !me.worker && !!me.route;
  if (call.name === "message" || !call.key) return true;
  if (call.name === "status" || call.name === "cancel") return s.messages.some(m => m.id === call.key && m.sender === me.id);
  if (call.name === "reply") return !!savedReply(s, me, call.key, call.text) ||
    questions(s, me).some(m => m.message_id === call.key && m.read);
  return s.messages.some(m => m.id === call.key && m.text && m.recipients.some(r => r.participant === me.id && !r.withdrawn));
}

export function approveRequest(s: State, me: Member, now: number, name: unknown, input: unknown, server = "routr", correlation?: string) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return;
  const call = operation(name, fields(input), server);
  if (call && eligible(s, me, call)) return issue(s.permits ??= [], me, subject(s, me, call), call, now, correlation);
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
  name: unknown, input: unknown, { signal, server, start, shared }: { signal?: AbortSignal; server?: string; shared?: boolean;
    start?: (args: string[], current: () => Promise<boolean>) => Promise<unknown> } = {}) {
  const { callId, ...args } = fields(input), call = operation(name, args, server);
  if (!identifier(callId) || !call || Array.isArray(input)) return;
  // Closing a shared stream cannot retire the session. Finish spending
  // its approval even after cancellation so another stream cannot reuse it.
  const permit = await spend(project, member, callId, call, shared ? undefined : signal);
  // The approval is spent before the session is checked again: a call
  // refused from here on is gone. One refused earlier, with the session not
  // qualifying when it was made, leaves its approval usable until it expires.
  if (!permit) return;
  if (call.name === "reply_and_notify") {
    const { recipients, ...result } = await answerAndContinue(project, (s, now) => {
      const me = member(s, now);
      if (me && !me.worker && permit.request === call.key && validAt(permit, now) && eligible(s, me, call)) return me;
    }, call.action, live);
    // Delivery can change during the handoff. Only status checks the current run.
    return result;
  }
  if (call.name === "progress" && "options" in call) {
    return waitForMember(project, (s, now) => {
      const me = member(s, now);
      if (me && !me.worker && permit.request === me.id && validAt(permit, now) && eligible(s, me, call)) return me;
    }, { ...call.options, pause: ms => sleep(ms, undefined, { signal }) }, defaultLease, live);
  }
  if (call.name === "launch_worker") {
    if (!start) return;
    const current = async (starting: boolean) => !!await retryBusy(() => project.edit((s, now) => {
      const me = member(s, now);
      return me && permit.request === me.id && (!starting || validAt(permit, now)) && eligible(s, me, call);
    }), "mail", live, signal);
    if (!await current(true)) return;
    return start(call.args, () => current(false));
  }
  // Concurrent inbox polls can occupy the guard across several session
  // checks. Retry this transaction only, with the original spent grant.
  return retryBusy(() => project.edit((s, now) => {
    const me = member(s, now);
    if (signal?.aborted || !me || !validAt(permit, now) || permit.request !== subject(s, me, call) || !eligible(s, me, call)) return;
    me.seen = now;
    const direct = s.participation?.generation ?? null;
    const delivery = (m: Member) => available(project, m, { direct });
    const recipient = (m: Member) => !m.worker?.isolated && available(project, m, { strict: true, direct });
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
      case "peer_note":
        return submit(s, me, now, { key: call.key, to: call.to, text: call.text, request: false }, recipient, delivery);
      case "retire_worker": {
        const target = s.members.find(m => m.worker?.run === call.key);
        if (!target || !removedRun(project, target)) throw new TeamError("unavailable");
        end(s.members, target);
        return { retired: true };
      }
      case "progress":
        return progress(project, s, me);
      case "roster":
        return { participant: me.id, key: messageKey(now),
          members: roster(s.members.filter(m => !m.worker?.isolated), me, now, defaultLease, delivery,
            m => !!pair(s.pairs, me.id, m.id)?.active) };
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
