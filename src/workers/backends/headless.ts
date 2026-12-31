// Headless workers: a worker that runs its harness's own headless mode on the user's sign-in, outside herdr, with one
// routr process (the holder) owning it. The holder starts as a numbered generation of its worker (channel.ts), binds
// the channel before it starts the harness and closes it only after the harness has exited, and is the only writer of
// the worker's state. It lives while a turn runs or one is waiting, and exits once the harness has. All five harnesses:
// Claude Code, Codex, Antigravity, Kiro and Grok Build; each harness's part is an adapter in headless-adapters.ts.
// Worker text reaches one place, the report file of each turn (owner-only, removed by cleanup); only its path leaves
// routr. Nothing else of the harness's output is kept: its stderr is not read, and a tool is shown by a fixed name.
import { fields } from "../../platform/fields.ts";
import { textOf } from "../../platform/process-boundary.ts";
import { afterExit } from "./held-messages.ts";
import { workerTracing } from "../../observability/traces.ts";
import { createHash } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claim, endpointFor, markReady, markReleased, probe, removeEndpoint, serve } from "../channel.ts";
import { holderRecord, savedHistory, type State, type Turn } from "./headless-state.ts";
import { FORMAT, readWorker, runDir } from "../worker-record.ts";
import { ADAPTERS, headlessArgv, piped } from "./headless-adapters.ts";
import type { Connection, Data, Event, Piped, Send } from "./headless-adapters.ts";
import { startEnv } from "../../harnesses/start-plan.ts";
import { HARNESSES, workerAccount } from "../../harnesses/harnesses.ts";
import { savedCarriers, workerEnv } from "../../platform/worker-env.ts";
import { start, stop } from "../../platform/processes.ts";
import { readJsonFile, writeJsonAtomic } from "../../platform/state-files.ts";
import type { agyCount } from "../../ledger/used.ts";

// What the holder wrote last (this module is its only writer), as readJsonFile reads it: { value }, { absent: true }
// before a holder has written one, or { unreadable }.
export const stateOf = (name: string) => readJsonFile(join(runDir(name), "state.json"));
export const reportPath = (name: string, turn: number) => join(runDir(name), "reports", `turn-${turn}.md`);

// Whether a process group still has members, every one counted (POSIX). Windows: never known here (the holder's job
// took the tree with it).
export const groupAlive = (pgid: unknown) => {
  if (typeof pgid !== "number" || !Number.isInteger(pgid) || pgid <= 1 || process.platform === "win32") return false;
  try { process.kill(-pgid, 0); return true; } catch (e) { return fields(e).code === "EPERM"; }
};
// Wait briefly for the process group to empty before starting or reporting a replacement. A Grok Build headless
// worker exited 0.45 to 0.75 s after its result line (agent host 2.0.9 on macOS, 3 runs, 2026-12-09).
export const groupGone = async (pgid: unknown, { ms = 2000, every = 100 } = {}) => {
  const end = Date.now() + ms;
  while (groupAlive(pgid)) {
    const left = end - Date.now();
    if (left <= 0) return false;
    await new Promise((r) => setTimeout(r, Math.min(every, left)));
  }
  return true;
};

// The holder: `routr workers --hold <name>`, started detached by launch or send. Exits on its own; never prints.
// `run` starts the harness (the processes module's start); a test passes a fake.
type Trace = ReturnType<ReturnType<typeof workerTracing>>;
type Hold = { run?: typeof start; noTaskMs?: number; startMs?: number; otel?: NonNullable<Parameters<typeof workerTracing>[1]>["otel"] };
// The launcher must know which record the holder loaded, even if the file changed and changed back.
// Only a digest travels over the local worker channel.
export function holderRecordHash(record: object) {
  const ordered = JSON.stringify(record, (_, value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, fields(value)[key]]));
  });
  return createHash("sha256").update(ordered).digest("hex");
}

export async function hold(name: string, { run = start, noTaskMs = 30000, startMs = 30000, otel = {} }: Hold = {}) {
  const dir = runDir(name), raw = readWorker(name);
  if (!holderRecord(raw)) return;
  const recordHash = holderRecordHash(raw);
  const w = { ...raw, backend: raw.backend, id: raw.id, kind: raw.kind, model: raw.model, cwd: raw.cwd, effort: textOf(raw.effort),
    ...("launch" in raw ? { launch: raw.launch } : {}), carriers: raw.carriers, team_project: raw.team_project, subscription: textOf(raw.subscription), config_dir: textOf(raw.config_dir),
    default_folder: raw.default_folder,
    subagent_model: textOf(raw.subagent_model), subagent_effort: textOf(raw.subagent_effort) };
  const p = await probe(dir);
  if (["alive", "starting", "unreachable"].includes(p.state)) return; // another holder has it, or may
  // A state it cannot read is never started over: a new one would drop the session and turns it holds.
  const read = stateOf(name);
  if (read.unreadable) return;
  const prior = fields(read.value), history = savedHistory(prior);
  if (!history) return;
  // A harness an earlier generation started may still be working (its holder was killed, or a tool command outlived
  // it): never start a second Claude on its session while that group has members.
  if (groupAlive(prior.harness_pgid)) return;
  const n = p.gen + 1;
  if (!claim(dir, n)) return;
  if (p.state === "dead") removeEndpoint(w.id, "ready" in p ? fields(p.ready).endpoint : undefined);
  const turns = history.map((t) => (t.outcome ? t : { ...t, outcome: "no_finish", ended_at: new Date().toISOString() })); // a lost turn ends here
  // A carrier worker.json holds outside routr's limits (it changed since launch) is withheld from every turn. This
  // process has no output: the names go in its state, which workers and wait show.
  const { withheld } = savedCarriers(w.carriers), newTurnTrace = workerTracing(w, { otel });
  let st: State = { format: FORMAT, turn: 0, ...prior, turns, gen: n, holder_pid: process.pid, harness_pid: null, harness_pgid: null, tasks: 0, queued: 0,
    carriers_withheld: withheld.length ? withheld : undefined };
  let lastWrite = 0, later: ReturnType<typeof setTimeout> | null = null;
  // Every write of the state says whether it reached the disk: the ones that record what this holder started must.
  // Activity alone is written at most once a second: one that comes sooner is written when that second is up, so a
  // long turn's last tool is not held back until the turn ends.
  const save = (patch: Partial<State> = {}, { quiet = false } = {}) => {
    const previousState = st.state;
    st = { ...st, ...patch };
    const now = Date.now();
    if (quiet && now - lastWrite < 1000) { later ??= setTimeout(() => { later = null; save(); }, 1000 - (now - lastWrite)); return true; }
    if (later) { clearTimeout(later); later = null; }
    lastWrite = now; st.updated_at = new Date(now).toISOString();
    try {
      writeJsonAtomic(join(dir, "state.json"), st);
      // Observe persisted transitions; optional queue I/O must follow the holder's own state write.
      if (patch.state && previousState && previousState !== patch.state) (trace ?? lastTrace)?.state(previousState, patch.state);
      return true;
    } catch { return false; }
  };
  const queue: string[] = [];
  let child: Piped | null = null, conn: Connection | null = null, inTurn = false, stopping: Promise<Data> | null = null, stopAsked = false, settled = false, server: Awaited<ReturnType<typeof serve>> | null = null, endpoint: string | null = null, started: Promise<Data> | null = null, answering = 0;
  // Messages written to the harness between turns: counted on the turn they start, once it starts it. `sending`: messages
  // on their way in, which keep its input open until their answer is back.
  let pending = 0, sending = 0, refusing: string | null = null, trace: Trace | null = null, lastTrace: Trace | null = null, promptMessages = 0;
  const turnRow = () => st.turns.at(-1);
  // A context prepared between turns goes out with every send in flight, any of which may start that turn with it: a
  // send that failed discards it only once no other send is still on its way in and none that got in carried it, or
  // the turn a pending send starts would get a span other than the context Codex was given. What a send carried is
  // what its own requests took (`carrying`, through every await of the send), never what is prepared when its answer
  // comes: an answer that arrives after its turn has ended keeps nothing of the next. The check runs after every answer,
  // a success too: a failed send's context, kept while an earlier send was still out, goes once that one has answered.
  const carrying = new AsyncLocalStorage<Set<Trace>>(), kept = new WeakSet<Trace>();
  const turnTrace = () => { const t = (trace ??= newTurnTrace(st.turn + (inTurn ? 0 : 1))); carrying.getStore()?.add(t); return t; };
  const turnCarriers = () => turnTrace().carriers;
  const requestCarriers = () => { const t = turnTrace(); return t.generated ? t.carriers : {}; };
  const carryingSend = (send: () => Promise<Send | null>) => { const carried = new Set<Trace>(); return [carried, carrying.run(carried, async () => send())] as const; };
  const sent = (carried: Set<Trace>, ok: boolean) => { if (ok) for (const t of carried) kept.add(t); if (!inTurn && trace && !sending && !kept.has(trace)) trace = null; };
  const setRow = (patch: Partial<Turn>) => ({ turns: [...st.turns.slice(0, -1), { ...turnRow()!, ...patch }] });
  // One more message written into turn `n`, whether or not that turn is still running.
  const addDelivered = (n: number) => save({ turns: st.turns.map((t) => (t.turn === n ? { ...t, delivered: (t.delivered ?? 0) + 1 } : t)) });
  // A harness that runs each message as a turn of its own (`queues`: Antigravity) starts one turn per waiting message;
  // the others take every message written between turns into the one turn they start.
  // `carried`: messages the turn's own prompt carries (a resume that runs them), counted on it too.
  const beginTurn = (carried = 0, prompted = 0) => { trace ??= newTurnTrace(st.turn + 1); promptMessages = prompted; inTurn = true; const taken = conn?.queues ? Math.min(1, pending) : pending; pending -= taken; const delivered = taken + carried; save({ turn: st.turn + 1, turns: [...st.turns, { turn: st.turn + 1, started_at: new Date().toISOString(), delivered }], state: "working" }); };
  // `used`: what the harness's stream said its session had used when this turn finished (a count, or null for a
  // usage that was not one), kept on the turn's row with the session it was said of, for cleanup's read (used.ts:
  // streamUsed). It stays in the state file: no output, row of a turn or export holds it.
  const endTurn = (outcome: string, text?: string | null, used?: ReturnType<typeof agyCount>) => {
    if (!inTurn) return;
    inTurn = false;
    const completed = trace, number = st.turn, prompted = promptMessages, conversation = st.session_id; lastTrace = trace; trace = null;
    let report = null;
    if (text) { try { mkdirSync(join(dir, "reports"), { recursive: true, mode: 0o700 }); writeFileSync(reportPath(name, st.turn), text, { mode: 0o600 }); report = reportPath(name, st.turn); } catch {} }
    save({ ...setRow({ outcome, report, ended_at: new Date().toISOString(), ...(used !== undefined ? { used: used && { session: conversation ?? null, count: used } } : {}) }), state: child ? "waiting" : st.state });
    // Persist the turn before optional queue I/O; emission runs after this turn callback, never at holder exit.
    if (completed) setImmediate(() => completed.end(outcome, (st.turns.find((t) => t.turn === number)?.delivered ?? 0) + prompted, conversation));
  };
  // Nothing more to say to it: close its input, so it ends once its background commands have. Not while a message it
  // was given has yet to start its turn, or one is on its way in.
  const maybeClose = () => { if (conn && child && !inTurn && !pending && !sending && !queue.length && !st.tasks && conn.open()) conn.done(); };
  // Leave once the harness has gone and nothing waits: the outcome stays in state.json, the generation says it ended.
  // A process group that still has members (a tool command that outlived Claude) stays recorded, and blocks a resume
  // and cleanup until it is empty.
  const settle = () => {
    if (settled) return; settled = true;
    const last = turnRow();
    const pg = groupAlive(st.harness_pgid) ? st.harness_pgid : null;
    save({ state: stopAsked ? "stopped" : last?.outcome === "finished" ? "idle" : st.turn ? "failed" : "no_task", harness_pid: null, harness_pgid: pg, holder_pid: null, queued: 0 });
    markReleased(dir, n, { harness_exited: true, ...(pg ? { group_left: pg } : {}) });
    try { server?.close(); } catch {}
    removeEndpoint(w.id, endpoint);
    // Exit once every request being answered has had its reply written (a stop's answer above all), at most 3 s on.
    const leave = (t = 0) => (answering && t < 3000 ? setTimeout(() => leave(t + 25), 25) : setTimeout(() => process.exit(0), 50));
    leave();
  };

  // One harness process: the turn is counted before it starts, so a start that fails still gives that message an
  // outcome. Everything it reports is bound to that process, and it is finished on `close`, once its output is read.
  // `carried`: how many lead messages `text` holds (a resume of queued ones), counted on its turn.
  const runHarness = (text: string, session?: string | null, { carried = 0 } = {}) => {
    started = new Promise<Data>((resolve) => {
      let answered = false, finished = false, taskIn = false;
      const answer = (r: Data) => { if (!answered) { answered = true; resolve(r); } };
      beginTurn(carried, carried ? 0 : 1);
      // Environment records the cause of this process, never a later message into an existing process.
      const processCarriers = ADAPTERS[w.kind].processPerTurn || st.turn > 1 || w.launch == null ? turnCarriers() : savedCarriers(w.carriers).carriers;
      let c: Piped, h: Connection;
      try {
        const defaults = { kind: w.kind, subagentModel: w.subagent_model, subagentEffort: w.subagent_effort };
        // Its extra account, as launch saved it: the same on every turn, whoever sends it.
        const spawned = run(HARNESSES[w.kind].executable, headlessArgv({ ...defaults, model: w.model, effort: w.effort, session, cwd: w.cwd }),
          { cwd: w.cwd, env: workerEnv({ name, id: w.id, team_project: w.team_project }, processCarriers, startEnv({ ...defaults, effort: w.effort }), process.env, workerAccount(w)?.env), stdio: ["pipe", "pipe", "ignore"], detached: process.platform !== "win32" });
        if (!piped(spawned)) { stop(spawned, { group: true }); throw new Error("Harness pipes unavailable"); }
        c = spawned;
      } catch { endTurn("not_started", null); answer({ code: "failed", why: "harness_not_started" }); return settle(); }
      child = c;
      // What it says, as events: bound to this process, and ignored once it has finished.
      const onEvent = (ev: Event | null) => {
        if (!ev || finished) return;
        if (ev.turn && !inTurn) beginTurn(); // a turn the harness started itself
        if (ev.session) { save({ session_id: ev.session }); answer({ code: "prompted", session: ev.session }); }
        if (ev.tasks != null) save({ tasks: ev.tasks });
        if (ev.tool) save({ last_tool: ev.tool, last_event_at: new Date().toISOString() }, { quiet: true });
        if (ev.activity) save({ last_event_at: new Date().toISOString() }, { quiet: true });
        // A turn the harness started without saying so (no init seen) still gets its outcome.
        if (ev.result && !inTurn) beginTurn();
        // A turn it ended as failed once stop was asked (Codex: interrupted) was stopped.
        if (ev.result) endTurn(ev.result.failed ? (stopAsked ? "stopped" : "failed") : "finished", ev.result.text, ev.result.failed ? undefined : ev.result.used);
        if (ev.result) nextHeld(); // a harness that queues: the next message the holder keeps, as a turn of its own
        if (ev.result || ev.tasks === 0) maybeClose();
      };
      conn = h = ADAPTERS[w.kind].connect(c, { cwd: w.cwd, model: w.model, effort: w.effort, session, emit: onEvent, turnCarriers: requestCarriers, processCarriers: trace?.generated ? processCarriers : {} });
      const finish = (why: string) => {
        if (finished) return; finished = true;
        // Messages it took between turns, and no turn started for them: they get one (one each, for a harness that
        // queues), ended with this process.
        if (pending && !inTurn) beginTurn();
        endTurn(stopAsked ? "stopped" : why, null);
        while (pending) { beginTurn(); endTurn(stopAsked ? "stopped" : why, null); }
        answer({ code: "failed", why: "harness_ended" });
        if (child === c) { child = null; conn = null; }
        // A message that arrived after its input closed: the next turn, on the same session, unless something of the
        // last Claude is still running in its group (never two on one session); then the message's turn is not started.
        // A harness that queues runs them one turn each, in the order they came (the first now, the rest as each turn
        // ends, from the same queue); the others take them as one. Not when this process ended before it took its
        // task (a resume would end the same way) or something of it still runs: then each gets a turn, not started.
        // Without a session (it ended during its first start) there is nothing to resume: they get their turns too.
        // Messages that come meanwhile join the queue; a stop meanwhile settles the holder itself.
        const decide = (resumable: boolean) => {
          if (settled) return;
          if (queue.length && !stopAsked) {
            const next = afterExit(queue, !!h.queues, resumable);
            queue.splice(0, next.resume ? next.carried : queue.length);
            save({ queued: queue.length });
            if (next.resume) { runHarness(next.text, st.session_id, { carried: next.carried }); return; }
            for (let i = 0; i < next.turns; i++) { beginTurn(next.carried); endTurn("not_started", null); }
          }
          settle();
        };
        if (queue.length && !stopAsked && taskIn && st.session_id) groupGone(st.harness_pgid).then(decide);
        else decide(false);
      };
      c.on("error", () => { if (c.pid == null) finish("not_started"); });
      c.on("close", () => finish("no_finish"));
      c.stdin.on("error", () => {});
      if (!c.pid) return finish("not_started");
      // What this holder started is on disk before the task goes in, or the task does not go in: it is stopped, and
      // the holder stays until it has closed.
      if (!save({ harness_pid: c.pid, harness_pgid: process.platform === "win32" ? null : c.pid, state: "working", ...(session ? {} : { session_id: null }) })) {
        refusing = "state_not_written"; stop(c, { group: true }); answer({ code: "failed", why: "state_not_written" }); return;
      }
      let buf = "";
      c.stdout.setEncoding("utf8");
      c.stdout.on("data", (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (!finished) onEvent(h.line(l)); }
      });
      // A harness that answered no (a model or session it does not have) ends that turn failed, and is let go.
      h.begin(text).then((r) => {
        if (finished) return; // it ended first: finish has answered
        if (r === true) taskIn = true;
        else if (r === "refused") { endTurn("failed", null); answer({ code: "failed", why: "harness_refused" }); if (h.open()) h.done(); }
        else { stop(c, { group: true }); answer({ code: "failed", why: "task_not_written" }); }
      });
      // Not named its session in time: "prompted" only once the task is in (Claude: written; Codex: its turn
      // started), else not known (Codex may still be starting, the brief not yet sent).
      setTimeout(() => answer(taskIn ? { code: "prompted", session: null } : { code: "unknown", why: "not_started_in_time" }), startMs).unref?.();
    });
    return started;
  };

  // stop: SIGTERM to the harness's group, then SIGKILL to it after the grace while Claude is still there (the
  // processes module's stop; signalled only while Claude is unreaped, so the group id is still its own). Anything of
  // the group left once Claude has gone is not signalled again (its id may be someone else's by then): it is reported,
  // and recorded.
  // Messages the holder still keeps are dropped, and counted in the answer.
  let dropped = 0;
  const stopAll = () => {
    if (!stopAsked) dropped = queue.length;
    stopAsked = true; queue.length = 0; save({ queued: 0 });
    return (stopping ??= (async () => {
      const c = child;
      // No harness running: between its exit and what the holder does next, its group may still have members
      // (reported stopped without a look).
      if (!c) { const gone = await groupGone(st.harness_pgid); settle(); return { code: gone ? "stopped" : "still_exiting", dropped }; }
      const closed = new Promise((r) => c.once("close", r));
      stop(c, { group: true });
      const gone = await Promise.race([closed.then(() => true), new Promise((r) => setTimeout(() => r(false), 6000))]);
      return { code: gone && await groupGone(process.platform === "win32" ? null : c.pid) ? "stopped" : "still_exiting", dropped };
    })());
  };

  // One message into a harness that queues, between its turns: counted as waiting before it goes in, so the turn it
  // starts takes it even when that turn begins before the write is acknowledged; taken back if it never got it.
  const handOver = async (text: string) => {
    const c = conn;
    if (!c?.open()) return null;
    pending++; sending++;
    const [carried, reply] = carryingSend(() => { turnCarriers(); return c.send(text); });
    let r; try { r = await reply; } finally { sending--; sent(carried, r?.code === "handed_to_harness"); }
    if (r?.code !== "handed_to_harness") pending = Math.max(0, pending - 1);
    return r;
  };
  // The turn after a turn: the oldest message the holder keeps. One it never got goes back to the front (it resumes
  // with the rest once the harness exits); one it refused, or ended before answering, gets a turn of its own, not run.
  const nextHeld = async () => {
    if (!conn?.queues || inTurn || pending || sending || stopAsked || !queue.length || !conn.open()) return;
    const t = queue.shift()!; save({ queued: queue.length });
    const r = await handOver(t);
    if (r?.code === "handed_to_harness") return;
    if (!r) { if (!stopAsked) { queue.unshift(t); save({ queued: queue.length }); } return; }
    beginTurn(1); endTurn(r.code === "unknown" ? "no_finish" : "not_started", null);
    nextHeld();
  };

  const handle = async (op: string, m: Data): Promise<Data> => { answering++; try { return await answerOp(op, m); } finally { answering--; } };
  const answerOp = async (op: string, m: Data): Promise<Data> => {
    if (op === "ping") return { code: "ok", recordHash, gen: n, state: st.state ?? null, queued: queue.length };
    if (op === "stop") return stopAll();
    if (op !== "start" && op !== "send") return { code: "refused", why: "unknown_op" };
    if (typeof m.text !== "string" || !m.text.trim()) return { code: "refused", why: "empty" };
    if (stopAsked || refusing) return { code: "refused", why: refusing ?? "stopping" };
    if (settled) return { code: "refused", why: "ended" }; // the sender starts the next generation
    if (!child && !started) {
      if (op === "send" && !st.session_id) return { code: "refused", why: "no_session" }; // a follow-up is not a task
      return runHarness(m.text, op === "send" ? st.session_id : null);
    }
    // A harness that queues (each message a turn of its own): while a turn runs, or messages already wait, the
    // holder keeps it, in order, and hands it over when its turn comes (nextHeld); between turns it goes in
    // now. One queue, the holder's, for every message not yet handed over: a stop drops them all and counts
    // them, an exit resumes them in order (two lists reordered and lost messages).
    if (child && conn?.open() && conn.queues) {
      if (inTurn || pending || sending || queue.length) {
        if (queue.length >= 8) return { code: "refused", why: "queue_full" };
        queue.push(m.text); save({ queued: queue.length });
        return { code: "queued", why: "next_turn" };
      }
      const r = await handOver(m.text);
      if (r) { maybeClose(); return { code: r.code, ...(r.why ? { why: r.why } : {}) }; }
    }
    // Into the running harness while its input is open: counted on the running turn, or, between turns (or when the
    // harness says it starts the next one), on the turn it starts. A message it did not take changes no turn.
    else if (child && conn?.open()) {
      // The turn it goes into: the running one, or the next. Decided now, counted once it is in, which may be after the
      // harness has started that next turn.
      const text = m.text, into = inTurn ? st.turn : null, before = st.turn, c = conn;
      sending++;
      const [carried, reply] = carryingSend(() => c.send(text));
      let r; try { r = await reply; } finally { sending--; sent(carried, !!r && !["refused", "unknown"].includes(r.code)); }
      // It said no, or ended before saying: no turn counts it, and it is not queued (it may have taken it).
      if (r && (r.code === "refused" || r.code === "unknown")) { maybeClose(); return { code: r.code, why: r.why }; }
      if (r) {
        if (r.next !== true && into != null) addDelivered(into);
        else if (st.turn > before) addDelivered(before + 1);
        else pending++;
        maybeClose();
        return { code: r.code };
      }
      maybeClose();
      // Never got it, yet its input is open: nothing would drain a queue before it exits, so it is refused.
      if (conn === c && c.open()) return { code: "refused", why: "not_written" };
    }
    // Its input has closed (it is finishing): the next turn, on the same session, once it has exited. Asked again
    // after the write: the holder may have ended or been told to stop meanwhile.
    if (settled) return { code: "refused", why: "ended" };
    if (stopAsked) return { code: "refused", why: "stopping" };
    if (queue.length >= 8) return { code: "refused", why: "queue_full" };
    queue.push(m.text); save({ queued: queue.length });
    return { code: "queued" };
  };

  for (const sig of ["SIGTERM", "SIGHUP", "SIGINT"]) process.on(sig, () => { stopAll(); });
  try {
    endpoint = endpointFor(w.id, n);
    server = await serve(dir, n, endpoint, handle);
  } catch (e) { save({ state: st.turn ? st.state : "no_task" }); markReleased(dir, n, { harness_exited: true, why: fields(e).code === "path_too_long" ? "path_too_long" : "channel_not_bound" }); return; }
  save({ state: st.turn ? "waiting" : "starting" });
  markReady(dir, n, { endpoint, pid: process.pid, at: Date.now() });
  // Started for a task that never came (the launch or send that started it failed first): say so and go.
  setTimeout(() => { if (!started && !stopping) settle(); }, noTaskMs).unref?.();
}
