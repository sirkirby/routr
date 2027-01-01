// The pane worker: what launch started in a herdr pane, as a worker by its name. Its adapter for the worker module
// (beside the headless and terminal ones) follows it through herdr's own agent commands, by its lifecycle state and
// never the words on a screen, so `wait`, `send`, `workers`, `stop` and `cleanup --worker` do for it what they do for
// any worker. Reading its screen and answering its questions stay herdr's, as a terminal worker's stay hc's.
// Whose pane it is: the worker is the terminal launch saw in its pane (herdr's `terminal_id`), in the herdr session
// launch ran in. A pane id is only where that terminal was: herdr can give the id to another pane, and another session
// has the same ids. So every command finds the terminal first, and acts on nothing it cannot find.
// Turns: herdr does not count them, so routr does, in the worker's run folder. One is owed once routr handed over a
// task or a message and herdr saw the agent take it up, and has ended when herdr next reads the agent idle. A turn
// routr did not start (the lead prompted the pane with herdr, a person typed into it) is counted too: herdr numbers an
// agent's state changes (`state_change_seq`, the number its own prompt wait compares), and an idle agent whose number
// has grown since the last turn counted has been at work again. Several such turns between two looks count as one.
// One look, then one herdr command: herdr's commands take a pane and not a terminal, so every action here looks for
// the terminal right before the single command it sends, and the moment between the two is the limit that is left.
import { existsSync, rmSync } from "node:fs";
import { leadPlace } from "../../launch/backends.ts";
import { realOr } from "../../platform/state-files.ts";
import { join, resolve } from "node:path";
import { runHerdr } from "../../platform/herdr.ts";
import { isDeepStrictEqual } from "node:util";
import type { Worker, Context, Start, Stop } from "../adapters.ts";
import type { BuiltRecord, Stored } from "../worker-record.ts";
import type { LaunchArgs } from "../../launch/launch.ts";
import type { LaunchResult, Outcome } from "../../launch/launch-answer.ts";
import { fields } from "../../platform/fields.ts";
import { agentOf, textOf, resultOf, callHerdr } from "../../platform/process-boundary.ts";
import { nothingSent, sentAs } from "../replies.ts";
import { HARNESSES, savedAccount } from "../../harnesses/harnesses.ts";
import { sessionId } from "../../observability/trace-context.ts";
import { displayCommand, doNext, runNext, sendTemplate, templateCommand } from "../../cli/next.ts";
import { folderId, readJsonFile, writeJsonAtomic } from "../../platform/state-files.ts";
import { amend, newRecord, recordStore, shellRun, unreadableWhy, usableRecord } from "../worker-record.ts";
import { ownedBy, reserve } from "../worker-start.ts";
import { launchFailed, STARTUP_INPUT } from "../../launch/launch-answer.ts";
import { launchPane } from "./backend-pane.ts";
import { removeRunFolder } from "../../ledger/observed.ts";
import { usedBy } from "../../ledger/used.ts";

// `ran`: launch's log of the herdr commands it ran, which every call of a launch goes into.
function priorPane(w: Stored): w is Stored & Prior {
  return w.backend === "pane" && usableRecord(w, HARNESSES) && typeof w.pane === "string"
    && typeof w.pane_terminal === "string";
}
type PaneRecord = Extract<BuiltRecord, { backend: "pane" }>;
type Here = Worker & { record: PaneRecord; session?: string | null; withWorktree?: boolean };
type Options = Partial<Context>;
type Read = { run?: typeof runHerdr; ran?: string[]; env?: NodeJS.ProcessEnv; ms?: number };
type Seen = ({ state: "unknown"; why: string; pane?: string; elsewhere?: boolean } | { state: "gone" } | { state: "finished"; pane: string }
  | { state: "in_pane"; pane: string; status: string; seq: number | null; named: string | null }) & { pane?: string; seq?: number | null; status?: string; named?: string | null; elsewhere?: boolean; why?: string };
type Turns = { turns: number; owed: boolean; sent: boolean; seq: number | null; startup?: boolean; uncertain?: boolean; outsideTurns?: number[] };
type Prior = Pick<PaneRecord, 'name' | 'kind' | 'cwd' | 'pane' | 'pane_terminal' | 'worktree' | 'pane_session' | 'herdr_socket'> & { pane_opened?: boolean };
type Claim = { prior: (Stored & Prior) | null; left?: string; unnamed?: boolean; unstarted?: boolean } & ({ dir: string; token: string } | { dir: null; token: null });
type Reply = Awaited<ReturnType<typeof callHerdr>>;
const list = (value: unknown) => Array.isArray(value) ? value.map(fields) : [];
const MESSAGE_MAX = 30000;
const call = (run: Read['run'], args: string[], ms: number, ran?: string[]) => { ran?.push(displayCommand(["herdr", ...args])); return callHerdr(run ?? runHerdr, args, ms); };
const label = (w: Prior) => HARNESSES[w.kind]?.label ?? w.kind;

// ---- turns ---------------------------------------------------------------------------------------------------------
// `turns`: the turns counted as ended. `owed`: routr handed something over, and herdr saw the agent take it up, since
// the last one counted. `sent`: launch or send submitted something at all, taken up or not. `seq`: herdr's number for
// the agent's state at that count (null until herdr gave one). `startup`: its launch stopped at a question before any
// task was submitted, which is what lets a fresh launch into its folder take over its name.
const TURNS_FILE = "pane.json";
const whole = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const turnsOf = (dir: string): Turns => {
  const v = fields(readJsonFile(join(dir, TURNS_FILE)).value);
  return { turns: whole(v?.turns) ? v.turns : 0, owed: v?.owed === true, sent: v?.sent === true, seq: whole(v?.seq) ? v.seq : null,
    ...(v?.startup === true ? { startup: true } : {}), ...(v?.uncertain === true ? { uncertain: true } : {}),
    ...(Array.isArray(v?.outsideTurns) ? { outsideTurns: v.outsideTurns.filter(whole) } : {}) };
};
// The count once something has happened to the worker: no longer a launch stopped before its task.
const settled = ({ turns, owed, sent, seq, outsideTurns }: Turns): Turns => ({ turns, owed, sent, seq, ...(outsideTurns ? { outsideTurns } : {}) });
// Bookkeeping: a write that fails never fails the command. Answers whether it was written.
const noteTurns = (dir: string, t: Turns) => { try { writeJsonAtomic(join(dir, TURNS_FILE), t, { mkdir: false, mode: 0o600 }); return true; } catch { return false; } };
// Counted where a wait looks, and only at an idle reading: an agent that is working, asking or gone has ended nothing.
// `same`: the worker looked at is still the one under its name. A reading of one launched over meanwhile (a launch
// into its pane, while herdr was answering) counts nothing: the file is the new worker's by then.
function countTurns(dir: string, seen: Seen, same: boolean) {
  const t = turnsOf(dir);
  if (!same || seen.state !== "in_pane" || !["idle", "done"].includes(seen.status)) return t;
  // herdr's number only grows while its server runs, and a terminal does not outlive the server that made it: a
  // reading older than the one noted (two waits at once, the slower one last) is not a turn.
  const moved = t.seq != null && seen.seq != null && seen.seq > t.seq;
  // A count that could not be written is not reported: the wait would mark the turn seen, and the next turn to end
  // would take the same number and never be said. It is counted again, from what is on disk, at the next look.
  if (t.owed || moved) {
    const now = { ...settled(t), turns: t.turns + 1, owed: false, seq: seen.seq ?? t.seq };
    // A second wait can report this number first. Keep the evidence with the count, separately from the public view.
    if (!t.owed && !t.uncertain) now.outsideTurns = [...(t.outsideTurns ?? []), now.turns];
    return noteTurns(dir, now) ? now : t;
  }
  if (t.seq == null && seen.seq != null) noteTurns(dir, { ...t, seq: seen.seq });
  return t;
}

// ---- what a lead is told to do -------------------------------------------------------------------------------------
// Each takes the pane the worker's terminal is in now, which is the record's unless herdr moved it.
const readStep = (pane: string) => runNext("Read what its pane shows.", ["herdr", "agent", "read", pane]);
const messageStep = (w: { name: string }) => doNext("Send it a message with routr; end a correction by asking again for the report block.", sendTemplate(w.name));
const waitStep = (w: { name: string }) => runNext("Wait until its turn ends, it needs input or its pane ends (run it again after a timeout).", ["routr", "wait", "--name", w.name]);
const answerStep = (pane: string) => doNext("Answer it within the task's scope, or ask the user and leave it waiting; ask the user for a secret or sign-in.", templateCommand(["herdr", "agent", "send-keys", pane, "<keys>"]));
const cleanupStep = (w: PaneRecord, said: string) => runNext(`${w.name}'s pane ${said}: finish the worker, which removes its worktree through its checks and then its record.`, ["routr", "cleanup", "--worker", w.name]);
const lookAgain = (w: { name: string }) => [runNext("Look again in a moment.", ["routr", "workers", "--name", w.name])];
export const paneFollowSteps = (w: { name: string; pane: string }) => [waitStep(w), readStep(w.pane), messageStep(w)];
// A worker launch started and has not handed its task (it stopped at a startup question, or was launched with none):
// nothing submitted and no turn counted. Its task goes in through launch, which wraps it: never a bare message. One
// whose task was submitted and not seen taken is not this: launch said what to look at, and a wait reads it as it is.
const untasked = (t: Turns) => t.turns === 0 && !t.owed && !t.sent;
const taskStep = (w: PaneRecord, pane: string) => doNext(`${w.name} has not been sent its task: continue its launch with the routr launch step its launch gave you, which sends it.`, templateCommand(["routr", "launch", "<the same flags>", "--pane", pane]));
const startupAnswerStep = (pane: string) => doNext(STARTUP_INPUT, templateCommand(["herdr", "agent", "send-keys", pane, "<keys>"]));

// ---- where it is ---------------------------------------------------------------------------------------------------
// As herdr says now. `in_pane`: its terminal is in a pane (`pane`, its id now) and its harness runs there, with herdr's
// `status` for it and `seq`, herdr's number for that state. `finished`: the pane is there and no agent runs in it (the
// harness ended; a shell is left). `gone`: this session has no pane holding its terminal. `unknown`, with `why`: this
// command does not run in the herdr session that launched it, herdr did not answer, or another harness runs in its pane.
async function observePane(w: Prior, { run, env = process.env, ms = 5000, ran }: Read = {}): Promise<Seen> {
  if (env.HERDR_ENV !== "1" || (w.herdr_socket && env.HERDR_SOCKET_PATH !== w.herdr_socket)) {
    return { state: "unknown", elsewhere: true, why: `${w.name} runs in a pane of ${env.HERDR_ENV === "1" ? "another herdr session" : "a herdr session, and this command runs outside herdr"}: follow it from the session that launched it` };
  }
  const unanswered = (r: Extract<Reply, {ok:false}>): Seen => ({ state: "unknown", why: `herdr did not answer about ${w.name}'s pane (${r.code ?? "herdr_unreachable"}), so whether it runs is not known` });
  const absent = (r: Reply) => !r.ok && ["pane_not_found", "agent_not_found"].includes(r.data?.error?.code ?? "");
  let got = await call(run, ["agent", "get", w.pane], ms, ran), pane = w.pane;
  if (!got.ok && !absent(got)) return unanswered(got);
  if (!(got.ok && agentOf(got.data)?.terminal_id === w.pane_terminal)) {
    // Not an agent in this worker's terminal at that id: the pane list says where the terminal is, or that it is nowhere.
    const panes = await call(run, ["pane", "list"], ms, ran);
    if (!panes.ok) return unanswered(panes);
    const all = list(resultOf(panes.data).panes), at = all.find((p) => p.terminal_id === w.pane_terminal);
    if (!at && all.some((p) => !p.terminal_id)) return { state: "unknown", why: `herdr did not name every terminal, so whether ${w.name} is still running is unknown` };
    if (!at) return { state: "gone" };
    if (at.pane_id !== w.pane) { pane = textOf(at.pane_id) ?? pane; got = await call(run, ["agent", "get", pane], ms, ran); if (!got.ok && !absent(got)) return unanswered(got); }
  }
  const agent = got.ok ? agentOf(got.data) : null;
  // The answer acted on names its own terminal: one that is another's by now (the pane changed hands between the two
  // looks) is not this worker's. herdr's commands take a pane, not a terminal, so a pane that changes hands between
  // this look and the action after it is the limit this narrows and does not close.
  if (agent && !agent.terminal_id) return { state: "unknown", pane, why: `herdr did not name the terminal in pane ${pane}, so whether it is ${w.name}'s is not known` };
  if (agent && agent.terminal_id !== w.pane_terminal) return { state: "unknown", why: `pane ${pane} changed hands while routr looked for ${w.name}: look again` };
  if (!agent) return { state: "finished", pane };
  if (agent.agent !== w.kind) return { state: "unknown", pane, why: `pane ${pane} now runs ${agent.agent}, not ${w.name}'s ${label(w)}` };
  return { state: "in_pane", pane, status: agent.agent_status ?? "unknown", seq: agent.state_change_seq ?? null, named: agent.name ?? null };
}
const seeing = (me: Here, ctx: Options, more: Read = {}) => observePane(me.record, { run: ctx.herdr, env: ctx.env, ...more });

// Whether the pane is still in the conversation its launch started: herdr's own report of the session of the agent in
// the worker's terminal (its harness's hook), set against the id launch gave. Measured (p76, 2026-12-10, herdr 0.9.5,
// Claude Code): the report is that id from the start, and another one once the conversation was cleared in the pane,
// when the id launch gave names a finished conversation whose count leaves out everything after. No report (Grok
// Build gives herdr none), another id, or another terminal in the pane by now: not proved, and the id is not used.
async function provedSession(w: PaneRecord, pane: string, ctx: Options) {
  if (!w.pane_session) return null;
  const got = await call(ctx.herdr, ["pane", "get", pane], 5000), p = fields(got.ok && resultOf(got.data).pane);
  return p?.terminal_id === w.pane_terminal && fields(p.agent_session).kind === "id" && fields(p.agent_session).value === w.pane_session ? w.pane_session : null;
}

const base = (w: PaneRecord, pane: string) => ({ name: w.name, kind: w.kind, model: w.model, effort: w.effort ?? null, cwd: w.cwd, backend: "pane", pane });
// What to do about a pane routr cannot speak for.
const unknownNext = (w: PaneRecord, seen: Seen) => (seen.elsewhere ? [] : seen.pane ? [readStep(seen.pane), doNext(`If ${w.name}'s harness has ended there, close that pane yourself (herdr pane close ${seen.pane}); cleanup --worker then removes the worker's record.`)] : lookAgain(w));

// What of the caller's herdr session a nested cleanup needs: that it is in herdr, its own pane, and which session.
const herdrEnv = (env = process.env) => ({ HERDR_ENV: "1", ...(env.HERDR_PANE_ID ? { HERDR_PANE_ID: env.HERDR_PANE_ID } : {}), ...(env.HERDR_SOCKET_PATH ? { HERDR_SOCKET_PATH: env.HERDR_SOCKET_PATH } : {}) });
// Whether a pane is in the workspace herdr has open on the worker's worktree: true, false, or null when herdr did not say.
async function inWorktreeWorkspace(w: PaneRecord, pane: string, ctx: Options) {
  const panes = await call(ctx.herdr, ["pane", "list"], 5000), spaces = await call(ctx.herdr, ["workspace", "list"], 5000);
  if (!panes.ok || !spaces.ok) return null;
  const tree = list(resultOf(spaces.data).workspaces).find((x) => fields(x.worktree).is_linked_worktree && realOr(textOf(fields(x.worktree).checkout_path) ?? '') === realOr(w.worktree!.path));
  const at = list(resultOf(panes.data).panes).find((p) => p.pane_id === pane);
  return Boolean(tree && at?.workspace_id === tree.workspace_id);
}

// Starting a worker in a pane (the adapter's `start`, below). What launch starts in a pane is a worker by its name,
// as a headless or terminal one is, so wait, send, workers, stop and cleanup --worker find it: the name is taken before
// anything is opened or sent, the terminal in its pane read before anything is started there, and the record written
// once the launch left a pane, a harness or a task behind. With its record, finishing it is the same one command
// everywhere. A launch that leaves none gives the name back.
async function startPane(o: LaunchArgs, out: LaunchResult, { id, args, ledger, assigned, run, sleep, now, env, ready, settings, prompt, p, planFor, checkListed, recorded }: Start): Promise<Outcome> {
  let outcome: Outcome = { attempted: false, submitted: false, adopted: false, cleanup: null };
  let claimed: Awaited<ReturnType<typeof claimPaneName>> | null = null, terminal: string | null = null;
  // A failure is reported here, as launch reported it, so what the start had done until then still reaches the answer.
  try {
    try {
      const retryArgs = ledger ? args.map((arg, i) => (args[i - 1] === "--ledger" ? ledger! : arg)) : args;
      outcome = await launchPane(retryArgs, o, out, { id, run, sleep, now, env, ready, settings, prompt, p, planFor, checkListed,
        claim: async () => {
          claimed = await claimPaneName(o, { run, env, ran: out.ran, cwd: out.cwd, sleep, now });
          if (claimed.unnamed) out.steps.push({ step: "earlier_pane", ok: true, detail: `Took the name ${o.name} off the agent in pane ${claimed.left}, where the earlier launch stopped before it had a task: herdr gives a name to one agent` });
        },
        paned: async (pane: string, adoptedTerminal: string | null, adopted: boolean) => {
          terminal = await paneTerminal(pane, { run, ran: out.ran });
          // The agent launch judged fit to adopt is the one in that pane now, or nothing is sent.
          if (adoptedTerminal && terminal && adoptedTerminal !== terminal) throw new Error(`pane ${pane} changed hands while launch was looking at it; nothing was sent`);
          // Its session is about to hold this run's turns too: no record keeps it as one worker's alone, but for
          // this worker's own earlier launch that handed over no task. By the terminal herdr named for the agent
          // when launch judged it, so a `pane get` that does not answer leaves no record its id.
          if (adopted) await sharePaneSession(adoptedTerminal ?? terminal, { keep: claimed && "unstarted" in claimed && claimed.unstarted ? o.name : null });
        } });
      // Written for a pane this launch opened and left, sent a task to, or started a harness in: not for a pane the
      // lead named where the start failed, which is as the lead had it.
      if (out.pane && (outcome.created || outcome.submitted || (outcome.attempted && out.state !== "failed"))) {
        await recordPaneWorker(o, out, outcome, { id, run, env, claimed, terminal, recorded, repo: out.worktree ? resolve(o.cwd ?? ".") : null, session: outcome.started ? assigned : null });
        if (out.worker) outcome = { ...outcome, cleanup: ["routr", "cleanup", "--worker", o.name] };
      }
    } finally { if (!out.worker) releasePaneName(claimed); }
  } catch (e) { launchFailed(out, e, false); }
  return outcome;
}

export const pane = {
  start: startPane,
  // A folder with no record is never a pane worker's: its record is the first thing written there.
  owns: () => false,
  // Watching is looking at the pane itself.
  follows: (me: Here, op: string) => (me.record && op === "watch" ? { why: `${me.record.name} runs in pane ${me.record.pane}`, shown: "its pane", next: [readStep(me.record.pane)] } : null),

  async look(me: Here, { ms, wait = false }: Partial<import('../adapters.ts').Look> = {}, ctx: Options = {}) {
    const w = me.record, seen = await seeing(me, ctx, ms ? { ms } : {}), at = seen.pane ?? w.pane;
    if (!wait) {
      const view = { ...base(w, at), state: seen.state, ...(seen.state === "in_pane" ? { status: seen.status } : {}), ...(seen.why ? { why: seen.why } : {}), session: null };
      const next = seen.state === "in_pane" ? (untasked(turnsOf(me.dir)) ? [readStep(at), taskStep(w, at)] : paneFollowSteps({ name: w.name, pane: at })) : seen.state === "unknown" ? unknownNext(w, seen)
        : [...(seen.state === "finished" && untasked(turnsOf(me.dir)) ? [taskStep(w, at)] : []), cleanupStep(w, seen.state === "gone" ? "is gone" : "has no agent running")];
      return { view, next };
    }
    // The headless-shaped view a wait reads: one report-less turn for each turn counted, as a terminal worker's has.
    // An idle agent that was never sent its task is `no_task`, as a headless worker no task came for: a notice, once.
    const counted = countTurns(me.dir, seen, me.still() === "same"), { turns } = counted, status = seen.status, fresh = untasked(counted);
    const state = seen.state === "unknown" ? "unreachable" : seen.state === "gone" ? "lost" : seen.state === "finished" ? "stopped"
      : status === "blocked" ? "needs_input" : status === "idle" || status === "done" ? (fresh ? "no_task" : "idle") : "working";
    const next = state === "unreachable" ? unknownNext(w, seen) : state === "lost" ? [cleanupStep(w, "is gone")] : state === "stopped" ? [readStep(at), cleanupStep(w, "has no agent running")]
      : state === "needs_input" ? (fresh ? [readStep(at), startupAnswerStep(at), taskStep(w, at)] : [readStep(at), answerStep(at), runNext("Once it is answered, wait again.", ["routr", "wait", "--name", w.name])])
      : state === "no_task" ? [readStep(at), taskStep(w, at)] : [readStep(at)];
    return { view: { ...base(w, at), state, gen: 0, turn: turns, seconds_since_event: null, last_tool: null, tasks: 0, queued: 0, session: null, report: null,
      ...(seen.state === "in_pane" ? { status } : {}), ...(seen.why ? { why: seen.why } : state === "needs_input" ? { why: `${label(w)} is waiting at a question${fresh ? " before it has its task" : ""}.` } : state === "no_task" ? { why: `${w.name} has not been sent its task.` } : {}),
      turns: Array.from({ length: turns }, (_, i) => ({ turn: i + 1, outcome: "finished", report: null, delivered: 0 })) }, next, outsideTurns: counted.outsideTurns };
  },

  // A wait with no names watches it only from the herdr session it runs in: from anywhere else it cannot be seen, and
  // saying so there would use up the notice its own lead is waiting for.
  // A message is one argument of the herdr command that types it, and Windows takes a command line of under 32,768
  // characters: the same bound everywhere, so a send does not work on one system and fail on another.
  limit: (message: string) => (Buffer.byteLength(message) > MESSAGE_MAX ? `A message for a pane worker goes to herdr as one command argument: at most ${MESSAGE_MAX} bytes. Put a longer one in a file the worker can read, and send where it is` : null),
  pending: (me: Here, _reported: number, ctx: Options = {}) => { const w = me.record, env = ctx.env ?? process.env; return Boolean(w && env.HERDR_ENV === "1" && (!w.herdr_socket || env.HERDR_SOCKET_PATH === w.herdr_socket)); },

  async send(me: Here, message: string, ctx: Options = {}) {
    const w = me.record, seen = await seeing(me, ctx);
    if (seen.state !== "in_pane") return (seen.state === "finished" || seen.state === "gone")
      ? nothingSent(`${w.name} is not running`, [cleanupStep(w, seen.state === "gone" ? "is gone" : "has no agent running")], { code: "refused", why: "ended" })
      : nothingSent(seen.why, unknownNext(w, seen));
    const identity = me.still();
    if (typeof identity === "object" && identity.unreadable) return nothingSent(unreadableWhy(w.name, "worker.json", identity.unreadable), me.damaged(identity.unreadable));
    if (identity !== "same") return nothingSent(`${w.name} was cleaned up and launched again meanwhile`, lookAgain(w));
    // herdr refuses a prompt for an agent at a question (`agent_blocked`); said here first, with how to read and answer it.
    const asking = () => nothingSent(`${w.name} is at a question`, [readStep(seen.pane), answerStep(seen.pane)]);
    if (seen.status === "blocked") return asking();
    // Sent once, and answered once herdr has seen the agent working (or at a question) after it: that is its next turn.
    // One already working takes it into the turn it is in, or as the turn after.
    const before = turnsOf(me.dir);
    // A wait may see the turn end while the send is still awaiting its reply, or after an uncertain reply.
    noteTurns(me.dir, { ...before, uncertain: true });
    const r = await call(ctx.herdr, ["agent", "prompt", seen.pane, message, "--wait", "--until", "working", "--until", "blocked", "--timeout", "15000"], 20000);
    const same = me.still() === "same";
    // A wait running meanwhile may already have counted this turn by herdr's number (a turn that ended before herdr
    // answered here): then nothing more is owed for it.
    if (r.ok) {
      if (same) { const now = settled(turnsOf(me.dir)); noteTurns(me.dir, { ...now, owed: now.turns === before.turns, sent: true }); }
      return sentAs(w.name, w.kind, { code: "handed_to_harness" });
    }
    if (r.data?.error?.code === "agent_blocked") {
      if (same) {
        const now = turnsOf(me.dir);
        if (now.turns === before.turns && !before.uncertain) { delete now.uncertain; noteTurns(me.dir, now); }
      }
      return asking();
    }
    // Stalled, timed out, or the herdr call failed: whether anything was typed, or taken, is not known, and routr
    // never sends it again; a turn herdr sees later is counted by its state number.
    if (same) noteTurns(me.dir, { ...turnsOf(me.dir), sent: true });
    const unknown = sentAs(w.name, w.kind, { code: "unknown" });
    unknown.next.push(readStep(seen.pane));
    return unknown;
  },

  // Stopping closes the pane, and its screen with it: herdr has no other way to end what runs there. Only a pane routr
  // opened: one the lead named with --pane may hold more than this worker.
  async stop(me: Here, ctx: Options = {}): Promise<Stop> {
    const w = me.record, seen = await seeing(me, ctx), none = { warnings: [], next: [] };
    if ((seen.state === "finished" || seen.state === "gone")) return ({ state: "absent", ok: true, said: `${w.name} is not running`, ...none });
    if (seen.state === "unknown") return ({ state: "unknown", ok: false, said: `${seen.why}; nothing was stopped`, warnings: [], next: unknownNext(w, seen) });
    const identity = me.still();
    if (typeof identity === "object" && identity.unreadable) return { state: "unknown", ok: false, said: unreadableWhy(w.name, "worker.json", identity.unreadable), warnings: [], next: me.damaged(identity.unreadable) };
    if (identity !== "same") return ({ state: "unknown", ok: false, said: `${w.name} was cleaned up and launched again meanwhile; nothing was stopped`, warnings: [], next: lookAgain(w) });
    if (!w.pane_opened) return ({ state: "unknown", ok: false, said: `${w.name} runs in pane ${seen.pane}, which routr did not open; nothing was stopped`, warnings: [],
      next: [readStep(seen.pane), doNext("Stop it there yourself: interrupt the harness, or close the pane if nothing else is in it.", templateCommand(["herdr", "pane", "close", seen.pane]))] });
    const closed = await call(ctx.herdr, ["pane", "close", seen.pane], 10000);
    return closed.ok ? ({ state: "stopped", ok: true, said: `stopped ${w.name} (closed pane ${seen.pane})`, ...none })
      : ({ state: "unknown", ok: false, said: `herdr did not close pane ${seen.pane}; whether ${w.name} still runs is not known`, warnings: [], next: [readStep(seen.pane)] });
  },

  // cleanup --worker: never while it works or asks. A worker with a worktree keeps its pane here: removing the worktree
  // (next, through cleanup's checks, by herdr) closes the workspace herdr opened for it, and closing its only pane first
  // would leave the worktree with no workspace to remove it by. Without one, a pane routr opened is closed, and one it
  // did not open is left as it is, said.
  async end(me: Here, { dryRun = false, out, assertOwned = () => {} }:
    { dryRun: boolean; out: Pick<LaunchResult, "steps" | "ran" | "next" | "unavailable">; assertOwned(): void }, ctx: Options = {}) {
    const w = me.record, seen = await seeing(me, ctx);
    const step = (s: string, ok: boolean, detail: string) => out.steps.push({ step: s, ok, detail });
    if (seen.state === "unknown") return { why: seen.why, next: unknownNext(w, seen) };
    if (seen.state === "gone") { step("pane", true, `${w.name}'s pane is gone`); return null; }
    if (seen.state === "in_pane" && !["idle", "done"].includes(seen.status)) {
      return seen.status === "blocked" ? { why: `${w.name} is waiting at a question in pane ${seen.pane}`, next: [readStep(seen.pane), answerStep(seen.pane)] }
        : { why: `${w.name} is ${seen.status === "working" ? "working" : "in a state herdr does not name"} in pane ${seen.pane}`, next: [waitStep(w)] };
    }
    // With a worktree, its pane goes with the worktree only while it is in the workspace herdr opened for that
    // worktree: moved elsewhere, removing the worktree would leave the worker running and its record gone.
    if (w.worktree) {
      const home = await inWorktreeWorkspace(w, seen.pane, ctx);
      if (home == null) return { why: `herdr did not say which workspace pane ${seen.pane} is in, so whether it goes with ${w.name}'s worktree is not known`, next: lookAgain(w) };
      // Its conversation is looked at now, while there is an agent to report one; it counts only once the worktree's
      // removal has closed the pane (`session`, below).
      if (home) { if (!dryRun && seen.state === "in_pane") { me.session = await provedSession(w, seen.pane, ctx); me.withWorktree = true; } step("pane", true, `Pane ${seen.pane} goes with its worktree`); return null; }
      // Outside it, in a pane routr may not close: removing the worktree would leave the harness running in a folder
      // that is gone, with no record of it.
      if (!w.pane_opened) return { why: `${w.name}'s pane, ${seen.pane}, is outside its worktree's workspace and routr did not open it, so removing the worktree would leave it running`,
        next: [readStep(seen.pane), doNext("Close that pane once nothing in it is needed, then finish the worker again.", templateCommand(["herdr", "pane", "close", seen.pane]))] };
    }
    if (!w.pane_opened) { step("pane", true, `Left pane ${seen.pane}, which routr did not open`); out.next.push(doNext(`Pane ${seen.pane} is as it was: close it yourself if nothing else is in it.`, templateCommand(["herdr", "pane", "close", seen.pane]))); return null; }
    // Closed as `cleanup --pane` closes any pane: never while a command runs in its shell (a harness that ended leaves
    // one, and someone may have used it since), with its last look right before the close.
    // The last look at whose conversation it is comes before the close: after it there is no agent to report one.
    const proved = !dryRun && seen.state === "in_pane" ? await provedSession(w, seen.pane, ctx) : null;
    const { cleanup } = await import("../cleanup.ts");
    const r = await cleanup(["--pane", seen.pane, ...(dryRun ? ["--dry-run"] : [])], { ...(ctx.herdr ? { run: ctx.herdr } : {}), env: herdrEnv(ctx.env), assertOwned, ownWorker: w.id, ownTerminal: w.pane_terminal });
    out.ran.push(...r.ran); out.unavailable.push(...r.unavailable);
    if (!["closed", "absent", "planned"].includes(r.state)) return { why: r.steps.find((x: {step: string}) => x.step === "refused")?.detail ?? r.error ?? `herdr did not close pane ${seen.pane}, so ${w.name} may still be running`, next: r.next.length ? r.next : [readStep(seen.pane)] };
    step(r.state === "planned" ? "plan" : "pane", true, r.state === "planned" ? `Would close pane ${seen.pane}` : r.state === "absent" ? `${w.name}'s pane is gone` : `Closed pane ${seen.pane}`);
    // Only a pane this cleanup closed: one that went between the look and the close may have been moved, its harness
    // still running.
    if (r.state === "closed") me.session = proved;
    return null;
  },
  release: () => {},
  // The worker's own session, for the read of what it used: only one this cleanup proved a moment ago (provedSession)
  // and whose pane it then closed, itself or with the worktree it removed (`worktree`: what that removal answered).
  // A pane left open, one already gone, an adopted agent, a cleared conversation: none, and the row says so.
  session: (me: Here, { worktree }: {worktree?: string} = {}) => (me.session && (!me.withWorktree || worktree === "removed") ? { session: me.session } : null),
};

// ---- launch --------------------------------------------------------------------------------------------------------
// A lookup or a usage read can take time. Only retire the exact record we observed.
export async function retirePane(store: ReturnType<typeof recordStore>, prior: Stored, adopted = false) {
  await store.lock(prior.name, async (assertOwned) => {
    const current = store.read(prior.name).worker;
    if (!current || current.id !== prior.id) return;
    if (!isDeepStrictEqual(current, prior)) {
      // Adopting the same terminal deliberately clears its prior session before the prompt.
      if (!adopted) return;
      const shared = { ...prior };
      delete shared.pane_session;
      if (!isDeepStrictEqual(current, shared)) return;
    }
    const used = await usedBy({ ...current, kind: typeof current.kind === "string" ? current.kind : "" }, null);
    assertOwned();
    if (isDeepStrictEqual(store.read(prior.name).worker, current)) removeRunFolder(store.runDir(prior.name), { used });
  });
}

// A name is one worker, wherever it runs. Before a pane launch opens or sends anything, the name is taken as every
// launch takes one: its run folder made, exclusively (worker-start's reserve), so two launches cannot both hold it.
// Refused while it is another worker's. A pane worker's own record gives way in two cases only, each seen now: its
// terminal is gone or its harness has ended (the lead closed the pane with herdr, which routr is not told of), and
// then it is removed here, under its lock; or this launch is for the very pane it runs in (`--pane`, finishing a
// launch that stopped at a question), and then it stays until this launch's record replaces it. Answers
// `{ prior, dir, token }`: the record that gave way, and the folder taken when one was.
export async function claimPaneName(o: LaunchArgs, { run, env = process.env, ran, cwd, sleep, now }: Read & { cwd: string; sleep?: (ms: number) => Promise<unknown>; now?: () => number }): Promise<Claim> {
  const store = recordStore(), found = store.read(o.name), taken = (why: string) => new Error(`a worker named ${o.name} ${why}, or choose another --name`);
  const exists = taken(`exists; finish it with routr cleanup --worker ${o.name}`);
  const take = (prior: Claim['prior']) => { try { return { prior, ...reserve(o.name) }; } catch (e) { if (fields(e).code === "EEXIST") throw exists; throw e; } };
  if (found.absent && !existsSync(store.runDir(o.name))) return take(null);
  if (!found.worker || !priorPane(found.worker)) throw exists;
  const w = found.worker, seen = await observePane(w, { run, env, ran });
  // `unstarted`: that launch handed over no task (it stopped at a question), so this one finishes it and is the
  // same run of the same session. Read now: the earlier run folder is gone by the time the new record is written.
  if (["in_pane", "finished"].includes(seen.state) && o.pane === seen.pane) { const t = turnsOf(store.runDir(o.name)); return { prior: w, dir: null, token: null, unstarted: Boolean(t.startup && untasked(t)) }; }
  // A launch that stopped at a startup question before any task was submitted (its turn file says so, written by that
  // launch: an unreadable or older file says nothing), carried on by a fresh launch into the same folder: launch's own
  // next step where the pane cannot be reused (an extra account). Only while nothing has happened since: its harness
  // sits idle, or has ended, or its pane is gone. The earlier record stays until this launch's replaces it, and its pane is left to the
  // lead, said.
  // herdr's number having grown past the one a wait noted means it has worked since, at something routr did not send.
  const t = turnsOf(store.runDir(o.name)), since = t.seq != null && seen.seq != null && seen.seq > t.seq;
  // Right after the question is answered herdr's state can still say blocked: its live reading of the screen decides, as
  // it does for a rerun into that pane. That reading names a pane and takes time, so the worker is looked at again after
  // it: the same record, still with no task, in the same pane, its state not moved on.
  const stopped = t.startup && untasked(t) && !since, still = (s: unknown) => typeof s === 'string' && ["idle", "done"].includes(s);
  // `latest`: the last look at the pane, which is the one acted on.
  let latest = seen;
  const answered = async () => {
    const x = await call(run, ["agent", "explain", seen.pane!, "--json"], 2000, ran);
    if (!x.ok || !still(fields(x.data).state)) return false;
    const after = await observePane(w, { run, env, ran }), turns = turnsOf(store.runDir(o.name));
    latest = after;
    return store.read(o.name).worker?.id === w.id && turns.startup && untasked(turns) && !turns.uncertain && after.state === "in_pane" && after.pane === seen.pane && after.seq === seen.seq && (after.status === "blocked" || still(after.status));
  };
  const quiet = seen.state === "finished" || seen.state === "gone" || (seen.state === "in_pane" && !since && (still(seen.status) || (stopped && seen.status === "blocked" && await answered())));
  // Not with a `--pane` of the lead's (the worker's own was answered above), nor while a message to it may be on its way.
  if (!o.pane && t.startup && untasked(t) && !t.uncertain && quiet && realOr(w.cwd) === realOr(cwd)) {
    // herdr gives a name to one agent at a time: while the earlier harness sits in its pane under this name, the
    // start of this launch's is refused (herdr 0.9.5, `agent_name_taken`, 2026-12-30). The name is taken off that
    // agent, which changes nothing else of it: routr follows a worker by its terminal, and the pane stays for the
    // lead to close. An agent that has another name by now keeps it. Where herdr refuses, the start answers for it.
    // For a second or so after a startup question is answered herdr still calls the start pending and changes no
    // name (`agent_launch_pending`, measured the same day): asked again half a second apart while six seconds have
    // not passed, each time after another look at the pane.
    let unnamed = false;
    const until = now && sleep ? now() + 6000 : 0, mine = (s: Seen) => s.state === "in_pane" && s.pane === latest.pane && s.named === o.name;
    for (let look = latest, first = true; mine(look) && (first || (now && now() < until)); look = await observePane(w, { run, env, ms: 2000 }), first = false) {
      const r = await call(run, ["agent", "rename", look.pane!, "--clear"], 2000, first ? ran : undefined);
      unnamed = r.ok;
      if (r.ok || r.data?.error?.code !== "agent_launch_pending" || !now || !sleep) break;
      await sleep(500);
    }
    return { prior: w, dir: null, token: null, left: seen.pane, ...(unnamed ? { unnamed } : {}) };
  }
  if (seen.state === "in_pane") throw taken(`runs in pane ${seen.pane}; wait for it (routr wait --name ${o.name}), then finish it with routr cleanup --worker ${o.name}`);
  if (seen.state !== "gone" && seen.state !== "finished") throw taken(`exists and cannot be seen from here (${seen.why}); finish it from where it runs`);
  // Ended, with the worktree launch made for it still there: its record is what names that worktree, so it is
  // finished through its checks first, never dropped.
  if (w.worktree && existsSync(w.worktree.path)) throw taken(`has ended and its worktree is still there; finish it with routr cleanup --worker ${o.name}`);
  await retirePane(store, w);
  return take(w);
}
// A name taken for a launch that wrote no record is given back: only the folder this launch made, by its token.
export function releasePaneName(claimed: Claim | null) {
  try { if (claimed?.dir && ownedBy(claimed.dir, claimed.token) && !existsSync(join(claimed.dir, "worker.json"))) rmSync(claimed.dir, { recursive: true, force: true }); } catch {}
}
// The terminal in a pane, as herdr names it: asked once the launch knows its pane and before it starts or sends
// anything there, so what is recorded later is the terminal the launch acted on and not a later occupant of that id.
export async function paneTerminal(pane: string, { run, ran }: Read = {}) {
  const got = await call(run, ["pane", "get", pane], 2000, ran);
  return got.ok ? textOf(fields(resultOf(got.data).pane).terminal_id) ?? null : null;
}

// An agent a launch adopts goes on in the session it has, which from then on holds that launch's turns too. So no
// worker's record keeps that session as its own to ask about: every record that names the agent's terminal loses the
// id (its row then says no_session), but `keep`'s. Called before anything is sent, and it answers only once every
// record has been looked at: one that cannot be read, or rewritten (its lock is held), stops the launch there, since
// a record left with its id would let cleanup count this run as that worker's. Each way it errs loses a count and
// never adds to one: with no terminal named (herdr gave none), every pane worker's record loses its id; a record of
// another herdr session that happens to name the same terminal loses its own; records rewritten before a later one
// stopped the launch stay rewritten.
export async function sharePaneSession(terminal: string | null, { keep = null }: {keep?: string | null} = {}) {
  const store = recordStore();
  const unread = (n: string) => new Error(`the record of worker ${n} could not be read, so launch cannot tell whether the agent in this pane is that worker's; nothing was sent. Look at it with routr workers --name ${n}`);
  for (const n of store.names()) {
    if (n === keep) continue;
    const found = store.read(n), w = found.worker;
    if (found.unreadable) throw unread(n);
    if (w?.backend !== "pane" || !w.pane_session || (terminal && w.pane_terminal !== terminal)) continue;
    await store.lock(n, async (assertOwned) => {
      const again = store.read(n), now = again.worker;
      if (again.unreadable) throw unread(n);
      if (!now || now.id !== w.id || !now.pane_session) return;
      const rest = { ...now }; delete rest.pane_session;
      assertOwned(); store.write(store.runDir(n), amend(rest, {}));
    });
  }
}

// What launch put in a pane, written down as a worker: once it opened the pane, started a harness there or handed a
// task over. `claimed`: what claimPaneName answered. `terminal`: what paneTerminal answered before the launch acted.
// Never fails the launch: a worker with no record is followed by its pane, with herdr, and launch says so.
// `session`: the id this launch started the harness under (an `assign` harness it started itself, never an agent it
// adopted). A launch that adopts the agent its own earlier launch started, where that one handed over no task
// (`claimed.unstarted`), keeps the id that one started it under: one run, one session. No other launch keeps an
// earlier id: a session that held an earlier run's turns is not this run's alone.
export async function recordPaneWorker(o: LaunchArgs, out: LaunchResult, outcome: Outcome, { id, run, env = process.env, claimed = null, terminal = null, repo = null, session = null, recorded }: Read & { recorded?: Start["recorded"]; id?: string; claimed?: Claim | null; terminal?: string | null; repo?: string | null; session?: string | null }) {
  if (!out.pane || !o.model) throw new Error('Missing pane launch details');
  const prior = claimed?.prior ?? null;
  const earlier = o.pane && prior?.pane_terminal === terminal ? prior : null;
  const shell = o.pane ? (earlier?.pane_opened ? shellRun(earlier) : null) : id ?? null;
  const byPane = (why: string) => { releasePaneName(claimed); out.next.push(doNext(`${why}, so routr's wait and send do not reach ${o.name}: follow it by its pane, ${out.pane}, with herdr.`)); };
  try {
    const now = await paneTerminal(out.pane, { run, ran: out.ran });
    if (!terminal || !now) return byPane("herdr did not say which terminal is in that pane");
    if (now !== terminal) return byPane("that pane holds another terminal than the one this launch started in");
    const store = recordStore();
    let dir = claimed?.dir ?? null;
    if (!dir) {
      // The launch finished an earlier one in its own pane: that record gives way now, while it is still that record.
      if (prior) await retirePane(store, prior, true);
      try { ({ dir } = reserve(o.name)); } catch (e) { return byPane(fields(e).code === "EEXIST" ? `another worker took the name ${o.name} meanwhile` : "routr could not make its run folder"); }
    }
    try {
      // The pane was opened by routr unless the lead named it. One named to finish an earlier launch of this worker
      // (the same terminal) keeps what that launch recorded: that routr opened it, and the worktree made for it. A
      // fresh launch into an earlier one's folder keeps the worktree that folder is.
      const opened = o.pane ? Boolean(earlier?.pane_opened) : true;
      const worktree = out.worktree && repo ? { branch: out.worktree.branch, path: out.worktree.path, source: repo, folder: folderId(out.worktree.path) }
        : earlier?.worktree ?? (prior?.worktree && realOr(prior.worktree.path) === realOr(out.cwd) ? prior.worktree : undefined);
      // A task herdr saw the agent take up is a turn owed: it started on it, or stopped at a question right after it.
      // One submitted that herdr did not see taken owes none; nothing submitted (none given, or herdr refused to type
      // it into an agent at a question) is a worker still without its task.
      const submitted = Boolean(outcome.submitted && !outcome.refused);
      const took = out.state === "prompted" || (out.state === "needs_input" && out.needs_input?.herdr?.state === "blocked");
      const owed = submitted && took;
      // With no turn owed, the count starts from herdr's number for an agent sitting idle there now, so a turn it takes
      // before the first wait is seen. An agent at a question gives none: answering a question is no turn.
      let seq = null;
      if (!owed && out.state !== "failed") {
        const got = await call(run, ["agent", "get", out.pane], 2000, out.ran), agent = got.ok ? agentOf(got.data) : null;
        if (agent?.agent === o.kind && ["idle", "done"].includes(agent.agent_status) && agent.terminal_id === terminal) seq = agent.state_change_seq ?? null;
      }
      // The count first, then the record: nothing can act on the worker before its record is there, so nothing a send
      // notes is overwritten here.
      const startup = out.state === "needs_input" && !submitted;
      if (!noteTurns(dir, { turns: 0, owed, sent: submitted, seq, ...(startup ? { startup: true } : {}), ...(submitted && !took ? { uncertain: true } : {}) })) throw new Error("turn count not written");
      const started = sessionId(session) ?? (outcome.adopted && claimed?.unstarted ? sessionId(earlier?.pane_session) : null) ?? null;
      // Its account as every backend keeps one, so that what cleanup asks its harness is asked where the worker ran.
      // Under the id its shell was given at the split, where this launch made one. One that finishes an earlier
      // launch of this worker in the pane routr opened for it has a record of its own, and keeps the id that
      // pane's shell was given: the worker's team commands go by it. A pane of the lead's own was given none.
      const team_project = o.pane ? (typeof earlier?.team_project === "string" ? earlier.team_project : undefined) : o.teamProject;
      store.write(dir, newRecord({ lead_session: o.owner, id: o.pane ? undefined : id, team_project, name: o.name, kind: o.kind, model: o.model, effort: o.effort, cwd: out.cwd, ...savedAccount(o.account), ...(worktree ? { worktree } : {}), lead: leadPlace(env) },
        { backend: "pane", pane: out.pane, pane_terminal: terminal, pane_opened: opened, ...(env.HERDR_SOCKET_PATH ? { herdr_socket: env.HERDR_SOCKET_PATH } : {}), ...(started ? { pane_session: started } : {}), ...(o.pane && shell ? { shell_run: shell } : {}) }));
    } catch { try { rmSync(dir, { recursive: true, force: true }); } catch {} return byPane("routr could not write its worker record"); }
    if (claimed?.left && claimed.left !== out.pane) out.next.push(doNext(`Pane ${claimed.left}, where the earlier launch of ${o.name} stopped, is left as it is: close it once nothing in it is needed.`, templateCommand(["herdr", "pane", "close", claimed.left])));
    out.worker = { name: o.name, backend: "pane", run: dir, pane: out.pane };
    await recorded?.(shell, earlier ?? undefined);
    if (out.state === "prompted") out.next.push(...paneFollowSteps({ name: o.name, pane: out.pane }));
  } catch { byPane("routr could not write its worker record"); }
  finally {
    // The task can have reached the old shell even when its replacement record did not stick.
    if (!out.worker && earlier && outcome.submitted && !outcome.refused) await recorded?.(shell, earlier);
  }
}
