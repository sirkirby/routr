// What a lead can do in its team, as one implementation: the request is checked, the member's right to it is
// checked, and the operation runs over the store. Every entry point comes through here, so a rule about mail or
// the roster is written once. How a caller proves who it is belongs to the entry point, not to this module.
import { setTimeout as sleep } from "node:timers/promises";
import { fields } from "../platform/fields.ts";
import { waitForMember } from "./wait.ts";
import { askerEnded, held, peerHistory, setPeers, audience, inbox, messageKey, receive, savedReply, sent, validBody, validKey } from "./mail.ts";
import { descriptionRule, idMistake, Refused, textRule } from "./mail-input.ts";
import { ClockBehind, defaultLease, describe, description, digest, exact, identifier, reachable, roster, type Member } from "./participants.ts";
import { available, retireGone } from "./run.ts";
import { sendMail } from "./wake.ts";
import { retryBusy, TeamError, TeamFolderError, type Project, type State } from "./store.ts";

// What a lead is told when a call is not done, by tool or by command, so each sentence is true of both. No mail
// and no other participant's words, and of a message only whether this lead has one by that id.
const askerGone = "the session that asked has ended, so there is nothing to answer. The question opens again if that session returns";
const noQuestion = "no open question you have read has that id. requests, or routr inbox --open, lists the open ones: read one before you reply";
const noneReceived = "no message you can read has that id. inbox (routr inbox) lists unread mail and requests (routr inbox --open) open questions, each with its id";
const noneSent = "no message this session sent has that id. Sending a message answers with its id";
const answerStands = "that message is an answer, which cannot be withdrawn";
const notPair = "nothing changed: give two different workers of yours that can be reached, by their addresses as the roster, or routr team, gives them";
const noNote = "no note between your workers has that id. peer_history without one, or routr inbox --peer, lists them";
// A key that cannot be used says only what this attempt did: an earlier one under it may have arrived, and a
// new key is a new message, to whoever is in the team by then.
const newKey = ". A new key, from roster, sends a new message to whoever is in the team now. If you are repeating a send whose result you did not see, look first (status, or the inbox) rather than send it again";
const keyStale = "this attempt sent nothing: that key is too old, or is not one roster gave" + newKey;
const unsent: Record<string, string> = {
  "inbox full": "nothing was sent: an inbox it is for is full. Send it again once its owner has read or answered what waits there",
  nobody: "nothing was sent: no one it is addressed to can be reached. The roster, or routr team, lists who can be and their addresses",
  "key used": "this attempt sent nothing: that key was already used for another message" + newKey,
  "key stale": keyStale,
};
export const notSent = (error: unknown) => error instanceof TeamError && Object.hasOwn(unsent, error.message) ? unsent[error.message] : undefined;
// A team store that is busy or cannot be read, and a clock that has stepped back, the same by tool and by command.
// The session and its connection are as they were, so neither sends anyone to reconnect.
const clockBehind = "this computer's clock reads earlier than when this session was last seen. Try again in a moment";
export const unreadStore = "the team's mail could not be read, or did not take it. Repeat it once, unchanged, and if it says this again run routr doctor, whose team store line says whether this project's team can be read";
export const storeFailure = (error: unknown) => !(error instanceof TeamError) ? undefined :
  error instanceof TeamFolderError ? error.message :
  error.message === "busy" ? "team busy. Try again" : error.message === "unavailable" ? unreadStore :
    error.message === ClockBehind.said ? clockBehind : undefined;
// The input of each tool that takes a message id, and where a lead gets it. peer_history takes one only where given.
const toolIds = { read: ["message_id", "received"], ack: ["message_id", "received"], status: ["message_id", "sent"],
  cancel: ["message_id", "sent"], peer_history: ["message_id", "peer"], reply: ["reply_to", "question"] } as const;
// What is wrong with input no operation takes. It is about what the caller gave, so it says nothing of any
// message. The command line has its own words for what it cannot parse.
function inputMistake(name: unknown, args: Record<string, unknown>, held: number) {
  const taken = typeof name === "string" && Object.hasOwn(toolIds, name) ? toolIds[name as keyof typeof toolIds] : undefined;
  const badId = taken && (name !== "peer_history" || taken[0] in args) ? idMistake(args[taken[0]], taken[0], taken[1]) : undefined;
  if (badId) return badId;
  if ((name === "message" || name === "reply") && !validBody(args.text)) return textRule("text");
  if (name === "describe" && !description(args.description)) return descriptionRule;
  if (name === "message") {
    if (!validKey(args.key)) return keyStale;
    if (!audience(args.to)) return "to takes a participant address from routr team, or project or team";
    if (typeof args.request !== "boolean") return "request takes true or false";
  }
  if (name === "peers" && !(identifier(args.left) && identifier(args.right) && typeof args.allow === "boolean")) return "peers takes two worker addresses from the roster as left and right, and allow as true or false";
  if (name === "wait") return "wait takes only roster_key, as wait returned it or null, and " +
    (held ? `timeout_ms as a whole number from 0 to ${held}` : "no timeout_ms: here it returns at once");
  return "this tool takes only the inputs its description lists";
}

// A shared server answers one call at a time, so it cannot hold a wait open.
const longestWait = 5000;
export function operation(name: unknown, args: Record<string, unknown>, held = longestWait) {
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
export const questions = (s: State, me: Member) => inbox(s, me, "open").filter(m => m.request);
// Why this lead cannot do this, in the words it is told; nothing where it can.
function barred(s: State, me: Member, call: Operation) {
  if (call.name === "message") return;
  if (call.name === "peers") {
    const mine = [call.key, call.to].map(id => s.members.find(m => m.id === id && m.worker?.owner === me.id));
    return call.key !== call.to && mine.every(m => m && (!call.request || reachable(m))) ? undefined : notPair;
  }
  if (!("key" in call) || !call.key) return;
  const id = call.key;
  if (call.name === "peer_history") {
    const history = peerHistory(s, me);
    return Array.isArray(history) && history.some(m => m.message_id === id) ? undefined : noNote;
  }
  if (call.name === "status" || call.name === "cancel") {
    const m = s.messages.find(m => m.id === id && m.sender === me.id);
    return !m ? noneSent : call.name === "cancel" && m.reply_to ? answerStands : undefined;
  }
  if (call.name === "reply") return savedReply(s, me, id, call.text) || questions(s, me).some(m => m.message_id === id && m.read) ? undefined
    : askerEnded(s, me, id) ? askerGone : noQuestion;
  return held(s, me, id) ? undefined : noneReceived;
}

// A lead's call inside the caller's edit of the store: done, or refused with its reason. Every operation here is
// a lead's; a worker has commands of its own (worker-mail).
export function attempt(project: Project, s: State, me: Member, now: number, call: Exclude<Operation, { name: "wait" }>) {
  if (me.worker) return;
  // A worker cleaned up has ended, whether or not anything has noticed yet.
  retireGone(project, s.members);
  const why = barred(s, me, call);
  return why ? new Refused(why) : perform(project, s, me, now, call);
}

// One operation inside the caller's edit of the store. A wait is not one: it holds no edit open.
function perform(project: Project, s: State, me: Member, now: number, call: Exclude<Operation, { name: "wait" }>) {
  me.seen = now;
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
      if ("text" in letter) return { message_id: call.key, sender: letter.sender, request: letter.request,
        ...(askerEnded(s, me, call.key) && { note: askerGone }), correspondence: letter.text };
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
  const held = shared ? 0 : longestWait, call = operation(name, fields(input), held);
  if (!call) return new Refused(inputMistake(name, fields(input), held));
  try {
    if (call.name === "wait")
      return await waitForMember(project, member, { ...call.options, pause: ms => sleep(ms, undefined, { signal }) }, defaultLease, live);
    const result = await retryBusy(() => project.edit((s, now) => {
      const me = member(s, now);
      if (me) return attempt(project, s, me, now, call);
    }), "mail", live, signal);
    return typeof result === "function" ? await result({}, env) : result;
  } catch (error) {
    // A lost connection raises the store's own error too: that session is told how to get it back, not of the store.
    const why = notSent(error) ?? (await live() ? storeFailure(error) : undefined);
    if (why) return new Refused(why);
    throw error;
  }
}
