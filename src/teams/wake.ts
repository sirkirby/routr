// Delivery is the store edit. Only after it commits can a sender try a terminal,
// and the only text it can give either client is this line.
import { HARNESSES } from "../harnesses/harnesses.ts";
import { leadPlace, samePlace } from "../launch/backends.ts";
import { fields } from "../platform/fields.ts";
import { client, foregroundHarness, sendToTerminal } from "../platform/hc.ts";
import { runHerdr } from "../platform/herdr.ts";
import { agentOf, callHerdr, processInfo, resultOf } from "../platform/process-boundary.ts";
import { announce, releaseNotice, savedReply, sent, submit, wakeable } from "./mail.ts";
import { listening, reachable, sessionKey, sessionMember, validPlace, type Member, type Origin, type Place } from "./participants.ts";
import { chosen } from "./participation.ts";
import { mailboxHere, retryBusy, type Mailbox, type State } from "./store.ts";

const notice = "You have routr mail. Run routr inbox.";
const budget = 1000;
export type Clients = { hc?: typeof client; herdr?: typeof runHerdr };
export type Wake = { wake: "listener" | "notice" | "turn_end" | "next"; wake_error?: true };
const next: Wake = { wake: "next" };
const failed: Wake = { ...next, wake_error: true };

// Stop gets one local edit, without starting Git, waiting for the guard or joining a lead.
// Claim the pending receipts before writing stdout: even simultaneous hooks may continue only once.
export function turnEnd(cwd: string, origin: Origin, active: unknown, clock = Date.now) {
  if (typeof active !== "boolean" || !HARNESSES[origin.harness].wake.turnEnd) return;
  return mailboxHere(cwd, clock, origin.harness)?.edit((s, now) => {
    const me = sessionMember(s.members, origin);
    if (!chosen(s, origin.harness) || !me || !reachable(me) || me.seen > now) return;
    me.turnEnd = true;
    // A previous continuation doesn't cover new arrivals. The claim is the loop guard.
    if (!announce(s, me, "stop").length) return false;
    if (me.place) me.notified = now + quiet;
    return true;
  });
}

// Both harnesses take the same JSON on stdout. Never include the incoming event or any mail.
export const continuation = { decision: "block", reason: "You have routr mail — run routr inbox and use routr inbox read <id> for each message." };

// `notified` is the time until which no further notice is typed. hc holds a draft for up to 60 s after the last
// key: 90 s allows for that and for the harness to show working, even if the receipt was lost. A send still
// running when routr stops waiting may be held for a person who types on, or only be waiting to see the harness
// start: the two are not told apart, so it gets no longer. Reading or dismissing mail ends the mark (mail.ts
// receive), and so does another process taking the lead's place (remember).
const quiet = 90_000;
const recent = (m: Member, now: number) => m.notified !== undefined && now < m.notified && m.notified - now <= quiet;

// Both lookups share the command's one-second budget. Require the group
// leader itself in the foreground list, never an arbitrary child or shell.
async function paneIdentity(id: string, harness: string, session: string, herdr: typeof runHerdr) {
  const [pane, info] = await Promise.all([
    callHerdr(herdr, ["pane", "get", id], budget),
    callHerdr(herdr, ["pane", "process-info", "--pane", id], budget),
  ]);
  if (!pane.ok || !info.ok) throw new Error("pane unavailable");
  const p = fields(resultOf(pane.data).pane), conversation = fields(p.agent_session);
  if (p.pane_id !== id || typeof p.terminal_id !== "string") return;
  if (p.agent_session != null && (conversation.kind !== "id" || typeof conversation.value !== "string" ||
    sessionKey({ harness, session: conversation.value }) !== session)) return;
  const processes = processInfo(resultOf(info.data).process_info), pid = processes?.foreground_process_group_id;
  if (pid && processes && processes.shell_pid > 0 && pid !== processes.shell_pid && processes.foreground_processes.some(row => row.pid === pid))
    return { pid, terminal: p.terminal_id };
}

// The CLI's entry check and the command it runs share one pane lookup, even
// when herdr times out. Never reuse that lookup for a sender's identity check.
let entry: { session: string; place: Place } | undefined;
export async function entryLocation(origin: Origin) {
  const place = await location(process.env, origin);
  if (place?.in === "pane") entry = { session: sessionKey(origin), place };
  return place;
}

// The address alone is useful on the roster. Without matching evidence at send
// time it never permits input. No screen, argv, socket path or title is kept.
export async function location(env: NodeJS.ProcessEnv, origin: Origin, { hc = client, herdr = runHerdr }: Clients = {}): Promise<Place | undefined> {
  const place = leadPlace(env);
  if (!validPlace(place)) return;
  try {
    if (place.in === "pane") {
      const session = sessionKey(origin);
      if (env === process.env && entry?.session === session && samePlace(entry.place, place)) {
        const saved = entry.place;
        entry = undefined;
        return saved;
      }
      return { ...place, ...await paneIdentity(place.id, origin.harness, session, herdr) };
    }
    const seen = await foregroundHarness(place.id, HARNESSES[origin.harness], hc, budget);
    if (seen) return { ...place, pid: seen.pid, created: seen.created };
  } catch { /* The lead can still receive mail. */ }
  return place;
}
export const sameOccupant = (a?: Place, b?: Place) => samePlace(a, b) && a?.pid === b?.pid &&
  a?.created === b?.created && a?.terminal === b?.terminal;

export function remember(members: Member[], me: Member, place?: Place) {
  if (!sameOccupant(me.place, place)) delete me.notified;
  if (!place) { delete me.place; return; }
  // A second session taking over this terminal displaces its old occupant.
  for (const other of members) if (other !== me && samePlace(other.place, place)) delete other.place;
  me.place = place;
}

// Recheck unread mail and claim the notice under the guard. Do all terminal
// I/O outside it. Only a definite refusal can release this claim early.
export async function wake(project: Mailbox, id: string, lead: Member, run: string | undefined, now: number,
  { hc = client, herdr = runHerdr }: Clients, env: NodeJS.ProcessEnv): Promise<Wake> {
  try {
    if (!reachable(lead) || !lead.harness) return next;
    const h = HARNESSES[lead.harness], place = lead.place;
    const covered = (m: Member, at: number) => h.wake.background === "yes" && listening(m, at, { run });
    if (covered(lead, now)) return { wake: "listener" };
    const canContinue = h.wake.turnEnd && lead.turnEnd;
    if (!place?.pid || !canContinue && (!h.wake.notice || recent(lead, now))) return next;
    // A command inside a different server of the same kind must not
    // interpret this address there. A headless caller has no socket hint.
    const caller = leadPlace(env);
    if (caller?.in === place.in && caller.session && place.session && caller.session !== place.session) return next;
    const session = lead.cleared ?? lead.session;
    const current = (s: State) => s.members.find(m => m.id === lead.id && (m.cleared ?? m.session) === session &&
      sameOccupant(m.place, place));
    // A retry may be for mail already covered by a terminal notice, or a hook may have
    // run during the lookup. Only predict a reminder for mail still eligible for one.
    const working = (): Wake => canContinue && project.read(s => {
      const me = current(s);
      return me?.turnEnd && reachable(me) && wakeable(s, me, id) === "new";
    }) ? { wake: "turn_end" } : next;
    let word: string | null = null;
    if (place.in === "terminal") {
      const seen = await foregroundHarness(place.id, h, hc, budget);
      if (seen?.pid !== place.pid || seen.created !== place.created) return next;
      if (seen.word === "working") return working();
      if (!seen.idle) return next;
      word = seen.word;
    } else {
      const seen = await paneIdentity(place.id, lead.harness, session, herdr);
      if (seen?.pid !== place.pid || seen.terminal !== place.terminal) return next;
      const got = await callHerdr(herdr, ["agent", "get", place.id], budget);
      if (!got.ok) return failed;
      const agent = agentOf(got.data);
      if (!agent || agent.terminal_id !== place.terminal || agent.agent !== lead.harness) return next;
      if (agent.agent_status === "working") return working();
      if (agent.interactive_ready === false || !["idle", "done"].includes(agent.agent_status)) return next;
    }
    if (!h.wake.notice) return next;
    const claim = await retryBusy(() => project.edit((s, at) => {
      const me = current(s);
      if (!me || !reachable(me) || recent(me, at) || !wakeable(s, me, id)) return next;
      if (covered(me, at)) return { wake: "listener" } as const;
      me.notified = at + quiet;
      const mail = h.wake.turnEnd ? announce(s, me, "notice") : [];
      return { until: me.notified, mail };
    }));
    if (claim.wake) return claim;
    const handoff = async () => {
      if (place.in === "terminal") {
        // hc's `--if` takes idle and working only, so a terminal that reports done is sent without it. Look once more
        // just before: a harness that quit to its shell or took a turn since the first look is not typed at. hc still
        // refuses a blocked program.
        const again = word === "done" ? await foregroundHarness(place.id, h, hc, budget) : undefined;
        if (word !== "done" || again?.idle && again.pid === place.pid && again.created === place.created) {
          const sent = await sendToTerminal(place.id, notice, hc, again?.word ?? word, budget);
          if (sent.code === "handed_to_harness" || sent.code === "held") return "notice";
          if (sent.code !== "refused") return "unknown";
        }
      } else {
        const sent = await callHerdr(herdr, ["agent", "prompt", place.id, notice], budget);
        if (sent.ok) return "notice";
        if (sent.data.error?.code !== "agent_blocked") return "unknown";
      }
      return "refused";
    };
    const outcome = await handoff().catch(() => "unknown");
    if (outcome === "notice") return { wake: "notice" };
    // An uncertain handoff still suppresses typing, but cannot count as a successful reminder.
    await retryBusy(() => project.edit(s => {
      const me = current(s);
      if (!me || me.notified !== undefined && me.notified !== claim.until) return;
      if (outcome === "refused") delete me.notified;
      if (claim.mail.length) releaseNotice(s, me, new Set(claim.mail));
    }));
    return outcome === "refused" ? next : failed;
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
      const route = fresh ? await wake(project, saved.message_id, lead, run, now, clients, env) : next;
      return { ...receipt, ...route };
    }));
    return { message_id: saved.message_id, recipients, ...("reply_to" in action && { reply_to: action.reply_to }) };
  };
}
