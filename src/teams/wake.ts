// Delivery is the store edit. Only after it commits can a sender try a queue or terminal,
// and the only text it can give any client is this line.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { HARNESSES, signIn } from "../harnesses/harnesses.ts";
import { leadPlace, samePlace } from "../launch/backends.ts";
import { fields } from "../platform/fields.ts";
import { client, foregroundHarness, sendToTerminal, waitTerminal } from "../platform/hc.ts";
import { runHerdr, waitPaneAgent } from "../platform/herdr.ts";
import { agentOf, callHerdr, processInfo, resultOf } from "../platform/process-boundary.ts";
import { processClaim } from "../platform/process-claim.ts";
import { run, spawnSelf } from "../platform/processes.ts";
import { envOn } from "../platform/worker-env.ts";
import { home, ownRoot } from "../platform/state-files.ts";
import { announce, newMail, releaseNotice, savedReply, sent, submit, wakeable } from "./mail.ts";
import { identifier, leadActivity, listed, listenerHeartbeat, listening, newId, reachable, rosterWindow, watching, sessionKey, sessionMember, validPlace, type Member, type Origin, type Place } from "./participants.ts";
import { mailboxHere, retryBusy, watcherMailbox, type Mailbox, type State } from "./store.ts";

const notice = "You have routr mail. Run routr inbox.";
const budget = 1000, slice = 10_000;
// A queue command has more time: on a loaded machine Codex took the line and returned just after a second
// (docs/harnesses.md, 2026-12-31). `queueMs` is a test's own limit.
const queueBudget = 3000;
export type Clients = { queueMs?: number; hc?: typeof client; herdr?: typeof runHerdr; startWatcher?: typeof startWatcher };
export type Wake = { wake: "listener" | "queued" | "notice" | "turn_end" | "next"; wake_error?: true };
const next: Wake = { wake: "next" };
const failed: Wake = { ...next, wake_error: true };

// Stop gets one local edit, without starting Git, waiting for the guard or joining a lead.
// Claim the pending receipts before writing stdout: even simultaneous hooks may continue only once.
export function turnEnd(cwd: string, origin: Origin, active: unknown, clock = Date.now, env?: NodeJS.ProcessEnv) {
  if (typeof active !== "boolean" || !HARNESSES[origin.harness].wake.turnEnd) return;
  return mailboxHere(cwd, clock)?.edit((s, now) => {
    const me = sessionMember(s.members, origin);
    if (!me || !reachable(me) || me.seen > now) return;
    if (env) leadActivity(me, now, origin, { env, source: "Stop" });
    me.turnEnd = true;
    // A previous continuation doesn't cover new arrivals. The claim is the loop guard.
    return announce(s, me, "stop").length > 0;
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
  if (!pane.ok && pane.data.error?.code === "pane_not_found" || !info.ok && info.data.error?.code === "pane_not_found") return;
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
type Location = Place & { unavailable?: true };
let entry: { session: string; place: Location } | undefined;
export async function entryLocation(origin: Origin) {
  const place = await location(process.env, origin);
  if (place?.in === "pane") entry = { session: sessionKey(origin), place };
  return place;
}

// The address alone is useful on the roster. Without matching evidence at send
// time it never allows input. No screen, argv, socket path or title is kept.
export async function location(env: NodeJS.ProcessEnv, origin: Origin, { hc = client, herdr = runHerdr }: Clients = {}): Promise<Location | undefined> {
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
  } catch { return { ...place, unavailable: true }; }
  return place;
}
export const sameOccupant = (a?: Place, b?: Place) => samePlace(a, b) && a?.pid === b?.pid &&
  a?.created === b?.created && a?.terminal === b?.terminal;

export function remember(members: Member[], me: Member, place?: Location) {
  // A failed lookup says nothing about a previously verified occupant at this address.
  // A successful lookup without a match still replaces the old evidence.
  if (place?.unavailable) {
    if (samePlace(me.place, place)) return;
    place = { ...place };
    delete place.unavailable;
  }
  if (!sameOccupant(me.place, place)) { delete me.notified; delete me.watcher; }
  if (!place) { delete me.place; return; }
  // A second session taking over this terminal displaces its old occupant.
  for (const other of members) if (other !== me && samePlace(other.place, place)) {
    delete other.place;
    delete other.watcher;
  }
  me.place = place;
}

// Sender and turn-end watcher require the same evidence, including after a blocking wait.
function current(s: State, lead: Member, queue = false) {
  return s.members.find(m => m.id === lead.id && (m.cleared ?? m.session) === (lead.cleared ?? lead.session) &&
    reachable(m) && (queue ? !!m.queue && m.queue.home === lead.queue?.home : sameOccupant(m.place, lead.place)));
}
async function inspect(lead: Member, { hc = client, herdr = runHerdr }: Clients) {
  const place = lead.place, harness = lead.harness;
  if (!place?.pid || !harness) return;
  if (place.in === "terminal") {
    const seen = await foregroundHarness(place.id, HARNESSES[harness], hc, budget);
    if (seen?.pid !== place.pid || seen.created !== place.created) return;
    if (seen.word === "working" || seen.idle) return seen.word;
  } else {
    const seen = await paneIdentity(place.id, harness, lead.cleared ?? lead.session, herdr);
    if (seen?.pid !== place.pid || seen.terminal !== place.terminal) return;
    const got = await callHerdr(herdr, ["agent", "get", place.id], budget);
    if (!got.ok && ["pane_not_found", "agent_not_running", "agent_not_found"].includes(got.data.error?.code ?? "")) return;
    if (!got.ok) throw new Error("agent unavailable");
    const agent = agentOf(got.data);
    if (!agent || agent.terminal_id !== place.terminal || agent.agent !== harness) return;
    if (agent.agent_status === "working" ||
      agent.interactive_ready !== false && ["idle", "done"].includes(agent.agent_status)) return agent.agent_status;
  }
  return "unready";
}

function startWatcher(args: string[], cwd: string) {
  let child: number | undefined;
  spawnSelf(args, { cwd, terminalClient: true, onStart: pid => { child = pid; } });
  return child;
}

const ownsWatcher = (me: Member, id: string) => me.watcher?.id === id && me.watcher.pid === process.pid;
// A turn-end hook that has run in this session tells the lead itself. The watcher is for a lead
// without one: it can only go by the host's status, and herdr read Claude Code's question to the
// person as idle in a narrow pane (herdr 0.9.5, its claude rules 2026.10.11.1, seen 2026-12-31).
const hooked = (me: Member) => !!me.harness && HARNESSES[me.harness].wake.turnEnd && !!me.turnEnd;
const canWatch = (me: Member, at: number) => listed(me, at) && me.seen <= at && reachable(me) &&
  !!me.harness && HARNESSES[me.harness].wake.notice && !hooked(me);
const turn: Wake = { wake: "turn_end" };
const covered = { ...next, covered: true } as const;
async function working(project: Mailbox, lead: Member, id: string, start = startWatcher): Promise<Attempt> {
  const claim = processClaim();
  try {
    return await retryBusy(() => project.edit((s, at) => {
      const me = current(s, lead);
      if (!me) return next;
      if (wakeable(s, me, id) !== "new") return covered;
      if (hooked(me)) return turn;
      if (!canWatch(me, at)) return next;
      if (watching(me, at)) return turn;
      // Publish the child's pid under this guard. Its first edit takes the same guard,
      // so it cannot race publication or follow an address after its claim was replaced.
      // The home folder: a working folder cannot be removed on Windows, and a sender's worktree
      // and routr's own folders both have to be removable while a watcher lives.
      const key = newId(), pid = start(["team", "--watch-mail", project.project, lead.id, key], ownRoot());
      if (!pid) return failed;
      me.watcher = { ...claim, pid, at, id: key };
      return turn;
    }));
  } catch {
    // A busy or full store can refuse a watcher even though the hook can still run.
    return project.read(s => {
      const me = current(s, lead);
      if (me && wakeable(s, me, id) !== "new") return covered;
      return me && hooked(me) ? turn : failed;
    });
  }
}

export async function wake(project: Mailbox, id: string, lead: Member, run: string | undefined, now: number,
  clients: Clients, env: NodeJS.ProcessEnv, retry = false): Promise<Wake> {
  try {
    if (!reachable(lead) || !lead.harness) return next;
    const h = HARNESSES[lead.harness], place = lead.place;
    if (h.wake.background === "yes" && listening(lead, now, { run })) return { wake: "listener" };
    const source = { id, run, retry };
    // Codex accepts a line even after Esc, when it may wait for a later normal turn.
    // Keep a terminal route that can reach that lead now (docs/harnesses.md).
    const { uncertainUntil, covered, ...route }: Attempt = await terminal().catch(() => failed);
    if (covered || route.wake !== "next" || !h.wake.queue || !lead.queue) return route;
    // Starts nothing for a reminder that would be skipped. The claim below checks all of this again.
    if (!queueable(lead, now) || recent(lead, now) || !await queueSignedIn(lead, env, clients)) return route;
    return await notify(project, lead, { env, route, uncertainUntil }, clients, source);

    async function terminal(): Promise<Attempt> {
      if (!place?.pid || !h.wake.notice && !(h.wake.turnEnd && lead.turnEnd)) return next;
      // A command inside a different server of the same kind must not
      // interpret this address there. A headless caller has no socket hint.
      const caller = leadPlace(env);
      if (caller?.in === place.in && caller.session && place.session && caller.session !== place.session) return next;
      const word = await inspect(lead, clients);
      if (word === "working") return await working(project, lead, id, clients.startWatcher);
      if (!word || word === "unready" || !h.wake.notice) return next;
      return notify(project, lead, word, clients, source);
    }
  } catch { return failed; }
}

const queueable = (me: Member, at: number) =>
  typeof me.queue?.seen === "number" && at >= me.seen && at - me.queue.seen < rosterWindow;
// The account a queue command runs on: the lead's own, whatever the sender's environment names.
const queueAccount = (kind: string, folder: NonNullable<(typeof HARNESSES)[string]["folder"]>, at: string | null) =>
  ({ name: kind, kind, dir: at ?? join(home(), folder.default), env: { [folder.variable]: at } });
// Any other command of a signed-out harness can open its sign-in (signin.ts), so the line is queued only once the
// lead's account reads as signed in. Without an answer in time nothing is claimed and the mail stays new.
async function queueSignedIn(lead: Member, env: NodeJS.ProcessEnv, { queueMs = queueBudget }: Clients) {
  const h = HARNESSES[lead.harness!];
  if (!envOn(env, "PATH") || !h.folder || !lead.queue) return false;
  return (await signIn(queueAccount(lead.harness!, h.folder, lead.queue.home), { env, timeoutMs: queueMs })).state === "yes";
}

// An uncertain terminal handoff keeps its quiet period. Only this sender's
// queue fallback may use that claim, and only while it is still the same one.
type Attempt = Wake & { uncertainUntil?: number; covered?: true };
type Fallback = { env: NodeJS.ProcessEnv; route: Wake; uncertainUntil?: number };

// Recheck and claim under the guard. Only a waiting worker can retry a question
// the lead has already heard about. The watcher covers all still-new arrivals.
async function notify(project: Mailbox, lead: Member, target: string | Fallback, { hc = client, herdr = runHerdr, queueMs = queueBudget }: Clients,
  source: { id: string; run?: string; retry: boolean } | { watcher: string }): Promise<Attempt> {
  const h = HARNESSES[lead.harness!], queue = typeof target !== "string";
  const skipped = queue ? target.route : next;
  const claim = await retryBusy(() => project.edit((s, at) => {
    const me = current(s, lead, queue);
    if (!me) return skipped;
    let run;
    if ("watcher" in source) {
      if (!ownsWatcher(me, source.watcher)) return next;
      if (!canWatch(me, at) || !newMail(s, me)) { delete me.watcher; return next; }
    } else {
      const pending = wakeable(s, me, source.id);
      if (!pending || pending !== "new" && !source.retry) return skipped;
      run = source.run;
    }
    const continuing = queue && target.uncertainUntil !== undefined && me.notified === target.uncertainUntil;
    if (recent(me, at) && !continuing) return skipped;
    if (h.wake.background === "yes" && listening(me, at, { run })) return { wake: "listener" } as const;
    const address = queue && me.queue ? { ...me.queue } : undefined;
    if (queue) {
      if (!me.queue || !queueable(me, at)) return skipped;
      me.queue.seen = null;
      me.queue.sending = at + queueMs;
    }
    me.notified = at + quiet;
    return { until: me.notified, prior: continuing ? target.uncertainUntil : undefined, sending: me.queue?.sending, address, mail: announce(s, me, "notice") };
  }));
  if (claim.wake) return claim;
  const handoff = async () => {
    if (queue) {
      const { env } = target, { address } = claim;
      if (!address || !h.wake.queue || !h.folder) return "refused";
      const code = await run(h.executable, h.wake.queue(address.session, notice), {
        env, account: queueAccount(lead.harness!, h.folder, address.home).env, timeoutMs: queueMs, status: "timed", direct: true,
      });
      return code === 0 ? "queued" : code === "timeout" ? "timeout" : "refused";
    }
    const word = target, place = lead.place!;
    if (place.in === "terminal") {
      // hc's `--if` takes idle and working only, so a terminal that reports done is sent without it. Look once more
      // just before: a harness that quit to its shell or took a turn since the first look is not typed at. hc still
      // refuses a blocked program.
      const again = word === "done" ? await foregroundHarness(place.id, h, hc, budget).catch(() => "unavailable" as const) : undefined;
      if (again === "unavailable") return "unavailable";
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
  if (outcome === "notice") return { wake: outcome };
  if (outcome === "queued" || outcome === "timeout") {
    // Codex may have taken the line before timing out. Keep the waiting mark
    // but leave unconfirmed mail eligible for a turn-end reminder.
    try {
      await retryBusy(() => project.edit(s => {
        const me = current(s, lead, true);
        if (!me?.queue || me.queue.sending !== claim.sending) return;
        me.queue.sending = null;
        if (outcome === "timeout" && claim.mail.length) releaseNotice(s, me, new Set(claim.mail));
      }));
    } catch { /* The deadline expires on its own. */ }
    return outcome === "queued" ? { wake: outcome } : failed;
  }
  const failedLook = outcome === "unavailable" && "watcher" in source;
  // An uncertain handoff still suppresses typing, but cannot count as a successful reminder.
  await retryBusy(() => project.edit(s => {
    const me = current(s, lead, queue);
    if (!me || me.notified !== undefined && me.notified !== claim.until) return;
    if (claim.address && me.queue?.sending === claim.sending) me.queue = claim.address;
    if (claim.prior !== undefined && me.notified === claim.until) me.notified = claim.prior;
    else if (queue || outcome === "refused" || failedLook) delete me.notified;
    if (claim.mail.length) releaseNotice(s, me, new Set(claim.mail));
  }));
  // A failed second look never attempted input. Count it with the watcher's other failed looks.
  if (failedLook) throw new Error("terminal unavailable");
  if (queue) return failed;
  return outcome === "refused" ? next : { ...failed, uncertainUntil: claim.until };
}

// Neither waiting nor renewing the claim is activity by the lead. Its own roster
// clock keeps running. The guard also closes the gap between seeing no new mail
// and giving up the claim: a later sender must find no watcher there.
export async function watchMail(args: string[], clients: Clients = {}, clock = Date.now, pause: (ms: number) => Promise<unknown> = sleep) {
  const [projectId, participant, id] = args;
  if (args.length !== 3 || !identifier(participant) || !identifier(id)) return;
  try {
    const project = watcherMailbox(projectId, clock);
    const mine = (s: State) => s.members.find(m => m.id === participant && ownsWatcher(m, id));
    let original: Member | undefined;
    const look = () => retryBusy(() => project.edit((s, at) => {
      const me = mine(s);
      if (!me?.watcher) return;
      original ??= me;
      if (!sameOccupant(original.place, me.place) || !canWatch(me, at) || !newMail(s, me)) {
        delete me.watcher;
        return;
      }
      if (at - me.watcher.at >= listenerHeartbeat) me.watcher.at = at;
      return me;
    }), "mail");
    let failingSince: number | undefined;
    try {
      for (;;) {
        let delay = 1000;
        try {
          const lead = await look();
          if (!lead?.place) return;
          const word = await inspect(lead, clients);
          if (!word) return;
          if (word === "working") {
            const began = performance.now();
            const waited = lead.place.in === "terminal" ? await waitTerminal(lead.place.id, slice, clients.hc)
              : await waitPaneAgent(lead.place.id, slice, clients.herdr);
            if (!waited) throw new Error("wait failed");
            if (performance.now() - began >= delay) delay = 0;
          } else if (word === "unready") delay = slice;
          else {
            const now = clock();
            if (recent(lead, now)) delay = Math.max(delay, Math.min(slice, lead.notified! - now));
            else {
              const result = await notify(project, lead, word, clients, { watcher: id });
              // Another sender may have found this watcher during the handoff.
              // Give up the registration only if the notice covered all new mail.
              if (result.wake === "notice") { if (!await look()) return; }
              // An uncertain handoff may have typed the line: never type it again.
              else if (result.wake_error) return;
              // A question to the person or a refused notice can stand for hours:
              // look as rarely as while the lead works.
              else delay = slice;
            }
          }
          failingSince = undefined;
        } catch {
          const now = clock();
          failingSince ??= now;
          if (now - failingSince >= 60_000 || !existsSync(project.root)) return; // uninstalled: gone at once
        }
        // Both hosts can answer immediately at a question or before status catches up.
        if (delay) await pause(delay);
      }
    } finally {
      await retryBusy(() => project.edit(s => { const me = mine(s); if (me) delete me.watcher; }), "mail");
    }
  } catch { /* Delivery stands. A dead process never covers a later send. */ }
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
