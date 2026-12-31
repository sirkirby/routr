// A direct participant chooses a question explicitly. Never infer a destination
// from the last read, the last signal or the number of remaining questions.
import { setTimeout as sleep } from "node:timers/promises";
import { fields } from "../platform/fields.ts";
import { eligible, operation, perform, subject } from "./operations.ts";
import { defaultLease, identifier, type Member } from "./participants.ts";
import { consume, issue, permitLifetime, validAt, type Call } from "./permits.ts";
import { waitForMember } from "./wait.ts";
import { retryBusy, TeamError, type Project, type State } from "./store.ts";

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
  const result = await retryBusy(() => project.edit((s, now) => {
    const me = member(s, now);
    if (signal?.aborted || !me || !validAt(permit, now) || permit.request !== subject(me, call) || !eligible(s, me, call)) return;
    return perform(project, s, me, now, call);
  }), "mail", live, signal);
  return typeof result === "function" ? result() : result;
}
