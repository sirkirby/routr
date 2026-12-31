// Delivery is the store edit. Only after it commits can a sender try a terminal,
// and the only text it can give either client is this line.
import { HARNESSES } from "../harnesses/harnesses.ts";
import { leadPlace, samePlace } from "../launch/backends.ts";
import { fields } from "../platform/fields.ts";
import { client, foregroundHarness, sendToTerminal } from "../platform/hc.ts";
import { runHerdr } from "../platform/herdr.ts";
import { agentOf, callHerdr, resultOf } from "../platform/process-boundary.ts";
import { inbox, savedReply, sent, submit } from "./mail.ts";
import { listening, reachable, sessionKey, validPlace, type Member, type Place } from "./participants.ts";
import type { Mailbox, State } from "./store.ts";

const notice = "You have routr mail. Run routr inbox.";
const budget = 1000;
export type Clients = { hc?: typeof client; herdr?: typeof runHerdr };
export type Wake = { wake: "listener" | "notice" | "next"; wake_error?: true };
const next: Wake = { wake: "next" };
const failed: Wake = { ...next, wake_error: true };

// The address alone is useful on the roster. Without matching evidence at send
// time it never permits input. No screen, argv, socket path or title is kept.
export async function location(env: NodeJS.ProcessEnv, harness: string, hc = client): Promise<Place | undefined> {
  const place = leadPlace(env);
  if (!validPlace(place)) return;
  if (place.in === "terminal") {
    try {
      const seen = await foregroundHarness(place.id, HARNESSES[harness], hc, budget);
      if (seen) return { ...place, pid: seen.pid, created: seen.created };
    } catch { /* The lead can still receive mail. */ }
  }
  return place;
}
export function remember(members: Member[], me: Member, place?: Place) {
  delete me.notified;
  if (!place) { delete me.place; return; }
  // A second session taking over this terminal displaces its old occupant.
  for (const other of members) if (other !== me && samePlace(other.place, place)) delete other.place;
  me.place = place;
}

// Keep the final claim and the one input adjacent. Concurrent senders may both
// see idle, but only one can claim it. A lost send receipt must not cause a retry.
async function wake(project: Mailbox, id: string, lead: Member, run: string | undefined, now: number,
  fresh: boolean, { hc = client, herdr = runHerdr }: Clients, env: NodeJS.ProcessEnv): Promise<Wake> {
  try {
    if (!fresh || !reachable(lead) || !lead.harness) return next;
    const h = HARNESSES[lead.harness], place = lead.place;
    const covered = (m: Member, at: number) => h.wake.background === "yes" && listening(m, at, { run });
    if (covered(lead, now)) return { wake: "listener" };
    if (!h.wake.notice || !place || lead.notified) return next;
    // A command inside a different server of the same kind must not
    // interpret this address there. A headless caller has no socket hint.
    const caller = leadPlace(env);
    if (caller?.in === place.in && caller.session && place.session && caller.session !== place.session) return next;
    const session = lead.cleared ?? lead.session;
    const claim = () => project.edit((s, at) => {
      const me = s.members.find(m => m.id === lead.id);
      if (!me || !reachable(me) || (me.cleared ?? me.session) !== session || me.notified ||
        !samePlace(me.place, place) || me.place?.pid !== place.pid || me.place?.created !== place.created ||
        !inbox(s, me, "unread", new Set([id])).length) return next;
      if (covered(me, at)) return { wake: "listener" } as const;
      me.notified = true;
    });
    if (place.in === "terminal") {
      if (!place.pid) return next;
      const seen = await foregroundHarness(place.id, h, hc, budget);
      if (!seen?.idle || seen.pid !== place.pid || seen.created !== place.created) return next;
      const stop = claim();
      if (stop) return stop;
      const sent = await sendToTerminal(place.id, notice, hc, "idle", budget);
      return sent.code === "handed_to_harness" ? { wake: "notice" } : failed;
    }
    const call = (args: string[]) => callHerdr(herdr, args, budget);
    const pane = await call(["pane", "get", place.id]);
    if (!pane.ok) return failed;
    const p = fields(resultOf(pane.data).pane), conversation = fields(p.agent_session);
    if (p.pane_id !== place.id || !p.terminal_id || conversation.kind !== "id" || typeof conversation.value !== "string" ||
      sessionKey({ harness: lead.harness, session: conversation.value }) !== session) return next;
    const got = await call(["agent", "get", place.id]);
    if (!got.ok) return failed;
    const agent = agentOf(got.data);
    if (!agent || agent.terminal_id !== p.terminal_id || agent.agent !== lead.harness || agent.interactive_ready === false ||
      !["idle", "done"].includes(agent.agent_status)) return next;
    const stop = claim();
    if (stop) return stop;
    return (await call(["agent", "prompt", place.id, notice])).ok ? { wake: "notice" } : failed;
  } catch { return failed; }
}

// Capture the live waits in the publication snapshot: a listener can have
// returned and removed itself by the time the sender sees the receipt.
export function sendMail(project: Mailbox, s: State, me: Member, now: number, action: Parameters<typeof submit>[3],
  eligible: Parameters<typeof submit>[4], recheck: Parameters<typeof submit>[4] = () => true) {
  const before = s.messages.length;
  const prior = !me.worker && "reply_to" in action && savedReply(s, me, action.reply_to, action.text);
  const saved = prior ? sent(s, me, now, prior.message_id, false, recheck)
    : submit(s, me, now, action, eligible, recheck);
  const fresh = s.messages.length > before;
  const run = "request" in action && action.request ? me.worker?.run : undefined;
  return async (clients: Clients = {}, env = process.env) => {
    const recipients = await Promise.all(saved.recipients.map(async receipt => {
      const lead = s.members.find(m => m.id === receipt.participant && !m.worker);
      if (!lead) return receipt;
      return { ...receipt, ...await wake(project, saved.message_id, lead, run, now, fresh, clients, env) };
    }));
    return { message_id: saved.message_id, recipients, ...("reply_to" in action && { reply_to: action.reply_to }) };
  };
}
