// A direct lead chooses a question explicitly. Never infer a destination
// from the last read, the last signal or the number of remaining questions.
import { setTimeout as sleep } from "node:timers/promises";
import { fields } from "../platform/fields.ts";
import { inbox, messageKey, receive, savedReply, submit, validBody } from "./mail.ts";
import { exact, identifier, type Member } from "./participants.ts";
import { consume, issue, permitLifetime, validAt, type Call } from "./permits.ts";
import { checkAddress } from "./run.ts";
import { retryBusy, TeamError, type Project, type State } from "./store.ts";

function operation(name: unknown, args: Record<string, unknown>) {
  const server = "routr";
  if (name === "requests" && exact(args, [])) return { server, name, text: null };
  if (name === "read" && exact(args, ["message_id"]) && identifier(args.message_id))
    return { server, name, key: args.message_id, text: null };
  if (name === "reply" && exact(args, ["reply_to", "text"]) && identifier(args.reply_to) && validBody(args.text))
    return { server, name, key: args.reply_to, text: args.text };
}
const questions = (s: State, me: Member) => inbox(s, me, "open").filter(m => m.request);
function eligible(s: State, me: Member, call: NonNullable<ReturnType<typeof operation>>) {
  if (call.key && call.text !== null && savedReply(s, me, call.key, call.text)) return true;
  return !call.key || questions(s, me).some(m => m.message_id === call.key && (call.name !== "reply" || m.read));
}

export function approveRequest(s: State, me: Member, now: number, name: unknown, input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return;
  const call = operation(name, fields(input));
  if (call && eligible(s, me, call)) return issue(s.permits ??= [], me, call.key ?? me.id, call, now);
}

type Verify = (s: State, now: number) => Member | undefined;

// Commit consumption before attempting publication. A rejected write
// (for example a full inbox) must never restore a single-use approval.
export async function spend(project: Project, member: Verify, callId: string, call: Call, signal?: AbortSignal) {
  const until = performance.now() + permitLifetime;
  const take = () => project.edit((s, now) => {
    const me = member(s, now);
    if (me) return consume(s.permits ?? [], me, callId, call);
  });
  try { return await retryBusy(take); }
  catch (error) {
    if (!(error instanceof TeamError) || error.message !== "busy") throw error;
  }
  // The ordinary retry budget expired. The call has failed. Discard only,
  // so a later retry cannot use the same approval after seeing a refusal.
  // A closed server has retired its instance. A replacement cannot use
  // that proof, even if contention prevented removing it from the snapshot.
  while (!signal?.aborted && performance.now() < until) {
    await sleep(50, undefined, { signal });
    try { take(); return; }
    catch (error) { if (!(error instanceof TeamError) || error.message !== "busy") throw error; }
  }
}

export async function invokeRequest(project: Project, member: Verify, live: () => Promise<boolean>,
  name: unknown, input: unknown, signal?: AbortSignal) {
  const { callId, ...args } = fields(input), call = operation(name, args);
  if (!identifier(callId) || !call || Array.isArray(input)) return;
  const permit = await spend(project, member, callId, call, signal);
  // A foreground refusal spends the call as well. Do not wait on Core
  // under the mailbox guard or extend the grant while waiting.
  if (!permit) return;
  return retryBusy(() => project.edit((s, now) => {
    const me = member(s, now);
    if (!me || !validAt(permit, now) || permit.request !== (call.key ?? me.id) || !eligible(s, me, call)) return;
    me.seen = now;
    if (!call.key) return questions(s, me).map(({ message_id, sender, created, expires, read }) =>
      ({ message_id, sender, created, expires, read }));
    if (call.text === null) {
      const letter = receive(s, me, call.key, "read");
      if ("text" in letter) return { message_id: call.key, sender: letter.sender, correspondence: letter.text };
      return;
    }
    const prior = savedReply(s, me, call.key, call.text);
    if (prior) return prior;
    const saved = submit(s, me, now, { key: messageKey(now), reply_to: call.key, text: call.text }, m => checkAddress(project, m));
    return { message_id: saved.message_id, reply_to: call.key };
  }), 4, live);
}
