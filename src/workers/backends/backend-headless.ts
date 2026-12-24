// The headless backend: a worker run by its harness's own headless mode, under routr's holder (headless.ts). Starting
// one, and its adapter for the worker module: what looking at one, sending to one, stopping one and finishing one do.
// Each talks to a worker's holder only through its channel (channel.ts) and reads what the holder wrote; none stops a
// process by a saved id. Shared worker replies classify send results and channel codes.
// Answers carry report paths, never worker text.
import { assignSession } from "../worker-session.ts";
import { note } from "../../ledger/observed.ts";
import { warning } from "../../cli/warnings.ts";
import { launchCarriers, currentLaunch } from "../../observability/traces.ts";
import { isDeepStrictEqual } from "node:util";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { connect, generations, MESSAGE_MAX, probe, removeEndpoint, socketPathFits, writeSecret } from "../channel.ts";
import { groupAlive, HEADLESS_KINDS, headlessArgv } from "./headless.ts";
import { FORMAT, newRecord, recordStore, skippedStop, unreadableWhy } from "../worker-record.ts";
import { planWorktree } from "../../platform/worktree.ts";
import { refuseInputs, refuseSandbox, refuseSettings, refuseTaken, takeRun, worktreeRecord } from "../worker-start.ts";
import { startEnv } from "../../harnesses/start-plan.ts";
import { HARNESSES, savedAccount, workerAccount } from "../../harnesses/harnesses.ts";
import { displayCommand, doNext, runNext } from "../../cli/next.ts";
import { launchFailed } from "../../launch/launch-answer.ts";
import { accountShownEnv, CARRIERS, carrierWithheld, FORWARDED, launchCarrierWarnings, savedCarriers } from "../../platform/worker-env.ts";
import { processAlive, readJsonFile } from "../../platform/state-files.ts";
import { count } from "../../cli/wording.ts";
import { spawnSelf } from "../../platform/processes.ts";
import { lookAt, RUNNING, sentAs } from "../replies.ts";
import type { Worker, Context, Stop, Look } from "../adapters.ts";
import type { Enrollment, LaunchArgs, Options } from "../../launch/launch.ts";
import type { LaunchResult, Outcome } from "../../launch/launch-answer.ts";
import type { Step } from "../../cli/next.ts";
import { fields } from "../../platform/fields.ts";
import { textOf } from "../../platform/process-boundary.ts";
import { holderRecord, holderRecordHash, savedHistory, type State } from "./headless.ts";

type Here = Worker & { record: NonNullable<Worker["record"]> & { carriers?: unknown } };
type Launch = Required<Pick<Options, "env" | "ready" | "settings" | "spawn">> & { enroll?: Enrollment; prompt: string | null; checkListed(): Promise<void> };
type Probe = { state: string; ping?: unknown; snapshot?: object; gen?: number; unreadable?: {file: string; code: string}; why?: string; ready?: unknown; released?: unknown };
type Reply = Record<string, unknown>;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const TOO_BIG = `the message is over ${MESSAGE_MAX / 1024 / 1024} MB, more than a worker's channel takes; shorten it or point the worker at a file`;

const ago = (iso?: string) => { const t = Date.parse(iso ?? ""); return Number.isFinite(t) ? Math.max(0, Math.round((Date.now() - t) / 1000)) : null; };
const size = (text: string) => Buffer.byteLength(JSON.stringify(text));
// What the holder wrote last (headless.ts is its only writer), as readJsonFile reads it, from the run folder it was given.
const stateAt = (dir: string): { unreadable?: string; value?: Partial<State> } => {
  const r = readJsonFile(join(dir, "state.json"));
  if (r.unreadable || r.absent) return { unreadable: r.unreadable };
  const data = fields(r.value);
  // A partial history can turn an earlier usage reading into a false final total.
  const turns = savedHistory(data);
  if (!turns) return { unreadable: "invalid" };
  const number = (key: string) => typeof data[key] === "number" ? data[key] : undefined;
  return { value: { format: number("format"), state: textOf(data.state), gen: number("gen"), turn: number("turn"), session_id: textOf(data.session_id),
    holder_pid: number("holder_pid"), harness_pgid: number("harness_pgid"), tasks: number("tasks"), queued: number("queued"),
    updated_at: textOf(data.updated_at), last_event_at: textOf(data.last_event_at), last_tool: textOf(data.last_tool),
    turns: data.turns == null ? undefined : turns,
    carriers_withheld: Array.isArray(data.carriers_withheld) ? data.carriers_withheld.filter((v): v is string => typeof v === "string") : undefined } };
};
// A refusal: its words, and what a person does next. The worker module carries both to the command's answer.
const refusal = (message: string, next: Step[] = []) => Object.assign(new Error(message), { next });

// Why a holder did not come up, in routr's words (the holder records a fixed code when it cannot open its channel).
const NOT_STARTED = (p: Probe) => p.state === "unreadable" ? p.why : fields(p.released).why === "path_too_long" ? "the worker's socket path would be longer than this system allows (your home folder's path is too long); headless workers cannot run from this home"
  : fields(p.released).why === "channel_not_bound" ? "the worker's process could not open its channel"
  : p.state === "enrollment_failed" ? "The local team reservation failed before worker startup."
  : p.state === "starting" ? "the worker's process is still starting and has not answered on its channel yet"
  : p.state === "unreachable" ? "the worker's process does not answer on its channel"
  : `the worker's process did not start (${p.state})`;
const PATH_TOO_LONG = NOT_STARTED({ state: "released", released: { why: "path_too_long" } });

// The same, for a probe that could not read one of its holder's markers (channel.ts's `unreadable`).
const inspectCurrent = (name: string) => runNext("Inspect the current worker before retrying.", ["routr", "workers", "--name", name]);
const changedBeforeStartup = (name: string) => `${name}'s worker record changed before startup; nothing was sent`;
const changedDuringStartup = (name: string) => `${name}'s worker record changed during startup; nothing was sent`;
const markerWhy = (name: string, p: Probe) => unreadableWhy(name, p.unreadable!.file, p.unreadable!.code);
// Start the next holder of a worker (launch, or send to an idle one) and wait until its channel answers. Under the lock.
async function becomeHolder(store: Context['store'], name: string, expected: object, { spawn = spawnSelf, timeoutMs = 15000, assertOwned = () => {} }: { spawn?: typeof spawnSelf; timeoutMs?: number; assertOwned?(): void } = {}): Promise<Probe> {
  const dir = store.runDir(name), before = generations(dir).at(-1) ?? 0;
  assertOwned();
  const beforeRecord = store.read(name);
  if (beforeRecord.unreadable || !holderRecord(beforeRecord.worker)) {
    const code = beforeRecord.unreadable ?? "invalid";
    return { state: "unreadable", why: unreadableWhy(name, "worker.json", code), unreadable: { file: "worker.json", code } };
  }
  if (!isDeepStrictEqual(beforeRecord.worker, expected)) return { state: "replaced_before_start" };
  const spawned = spawn(["workers", "--hold", name]);
  const until = Date.now() + timeoutMs;
  let p;
  // Alive, or a new generation that has already ended (it could not open its channel): either is the answer.
  while (spawned && Date.now() < until) {
    p = await probe(dir);
    if (p.gen > before && ["alive", "released"].includes(p.state)) break;
    await sleep(150);
  }
  // The handshake may outlast the record we started with. Check again before either sending or rolling back.
  assertOwned();
  return snapshotProblem(store, name, beforeRecord.worker, true) ?? { ...(p ?? { state: "not_started" }), snapshot: beforeRecord.worker };
}

function snapshotProblem(store: Context["store"], name: string, snapshot: object, starting: boolean): Probe | undefined {
  // An already running holder owns its state in memory. It needs the file only to start or resume.
  const rec = store.read(name), st = starting ? stateAt(store.runDir(name)) : {};
  const issue = rec.unreadable ?? (holderRecord(rec.worker) ? undefined : "invalid");
  if (issue || st.unreadable) {
    const file = issue ? "worker.json" : "state.json", code = issue ?? st.unreadable!;
    return { state: "unreadable", why: unreadableWhy(name, file, code), unreadable: { file, code } };
  }
  if (!isDeepStrictEqual(snapshot, rec.worker)) return { state: "replaced" };
}

class HandoffRefused extends Error {}
type Request = { op: "stop" } |
  { op: "start_bound"; session: string; text: string; store: Context["store"]; name: string } |
  { op: "notice"; attempt: string; store: Context["store"]; name: string; snapshot: object } |
  { op: "start" | "send"; text: string; store: Context["store"]; name: string; snapshot?: object };
const ask = async (dir: string, p: Probe, request: Request, ms: number) => {
  const endpoint = fields(p.ready).endpoint;
  if (p.gen == null || typeof endpoint !== "string") throw new Error("Worker channel unavailable");
  const c = await connect(dir, p.gen, endpoint);
  try {
    if (request.op === "stop") return await c.request("stop", {}, ms);
    // The task uses a separate connection from the ping. No await between this check and writing the request.
    const { name, store, op } = request;
    const snapshot = request.op === "start_bound" ? p.snapshot : request.snapshot ?? p.snapshot;
    const problem = snapshot && snapshotProblem(store, name, snapshot, p.snapshot !== undefined);
    // A holder started before an upgrade may omit the digest. Every new holder must supply it.
    const digest = fields(p.ping).recordHash;
    if (!snapshot || problem || ((op === "notice" || p.snapshot !== undefined || digest !== undefined) && digest !== holderRecordHash(snapshot))) throw new HandoffRefused(problem?.why ?? (op === "start" || op === "start_bound" ? changedDuringStartup(name) : `${name}'s worker record changed; nothing was sent`));
    if (request.op === "start_bound") return await c.request(op, { text: request.text, session: request.session }, ms);
    return await c.request(op, request.op === "notice" ? { attempt: request.attempt } : { text: request.text }, ms);
  } finally { c.close(); }
};

// No launch, restart or ordinary send fallback. A legacy holder refuses this operation.
export async function notifyRunning(store: Context["store"], notice: { name: string; run: string; gen: number; attempt: string }) {
  const { name, run, gen, attempt } = notice, snapshot = store.read(name).worker;
  if (!holderRecord(snapshot) || snapshot.id !== run || snapshot.kind !== "claude") return;
  const dir = store.runDir(name), p = await probe(dir);
  if (p.state !== "alive" || p.gen !== gen) return;
  await ask(dir, p, { op: "notice", attempt, store, name, snapshot }, 5000);
}

const andList = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : xs[0]);

// ---- launch, outside herdr -----------------------------------------------------------------------------------------
// Called by launch once the arguments, task and advice are checked. Every refusal comes before anything is written or
// started; then it reserves the name, starts the holder and hands it the prompt over the channel, all within --timeout.
// `out` is launch's answer, filled in place. Its failures end here, as a pane's do, and it answers what the launch did.
type Binding = { session: string; settle?: Awaited<ReturnType<Enrollment>>; result: "refused" | "uncertain" | "accepted" };
export async function launchHeadless(o: LaunchArgs, out: LaunchResult, ctx: Launch): Promise<Outcome> {
  const submitted = () => out.steps.some((s) => s.step === "prompt");
  let binding: Binding | undefined;
  try {
    if (ctx.enroll) {
      const assigned = o.kind === "claude" && await assignSession(o.kind);
      if (!assigned) throw new Error("This headless worker cannot reserve its session.");
      binding = { ...assigned, result: "refused" };
    }
    await startWorker(o, out, ctx, binding);
  }
  catch (e) { launchFailed(out, e, submitted()); }
  if (binding?.settle) {
    // Never turn a submitted launch into a retry merely because enrollment failed.
    let uncertain = true;
    try { uncertain = await binding.settle(binding.result) === "uncertain"; } catch { /* remains pending */ }
    if (uncertain) out.unavailable.push({ part: "worker enrollment", code: "unconfirmed", why: "Local worker identity is unconfirmed. Inspect the original run before retrying." });
  }
  if (submitted() && out.state !== "prompted") { out.warnings.push(warning("prompt_uncertain", "Prompt may have been submitted")); out.next.push(runNext("Look at the worker before retrying.", ["routr", "workers", "--name", o.name])); }
  return { attempted: out.steps.some((s) => s.step === "holder") || submitted(), submitted: submitted(), adopted: false, cleanup: out.worker ? ["routr", "cleanup", "--worker", o.name] : null };
}
async function startWorker(o: LaunchArgs, out: LaunchResult, { prompt, env, settings, ready, spawn, enroll, checkListed = async () => {} }: Launch, binding?: Binding) {
  const step = (s: string, ok: boolean, detail: string) => out.steps.push({ step: s, ok, detail });
  const defaults = { kind: o.kind, initialSession: binding?.session, subagentModel: o["subagent-model"], subagentEffort: o["subagent-effort"] };
  if (!HEADLESS_KINDS.includes(o.kind)) throw new Error(`outside herdr, routr launch starts ${andList(HEADLESS_KINDS.map((k) => HARNESSES[k].label))} workers only; run the lead inside herdr for a ${HARNESSES[o.kind].label} worker`);
  refuseInputs(o, prompt, { where: "outside herdr", runs: "runs headless" });
  if (!prompt || !o.model) throw new Error("Missing headless launch details");
  if (size(prompt) > MESSAGE_MAX) throw new Error(TOO_BIG);
  refuseSandbox(env);
  refuseTaken(o.name);
  if (!socketPathFits()) throw new Error(PATH_TOO_LONG);
  const plannedTree = o.worktree ? await planWorktree({ ...o, worktree: o.worktree }, out.cwd) : null;
  const config = await refuseSettings(o, out, { settings, ready, checkListed });
  const until = Date.now() + o.timeout, left = () => Math.max(1000, until - Date.now());
  // Checked now, so a flag the harness would refuse is refused before anything is written; shown once the worker's
  // folder is known (Antigravity's --add-dir names it).
  headlessArgv({ ...defaults, model: o.model, effort: o.effort, cwd: plannedTree?.path ?? out.cwd });
  // What this launch wrote, and nothing started: removed again if launch stops before a holder answers.
  const { dir, wt, unreserve } = await takeRun(o, out, plannedTree);
  let expected: object;
  try {
    const argv = headlessArgv({ ...defaults, model: o.model, effort: o.effort, cwd: out.cwd });
    // The trace-context carriers in launch's environment, within routr's limits, are saved with the worker: every turn
    // gets these, whoever starts its holder later (a `send` from another environment). Shown by name only.
    // An extra account is saved with the worker too (savedAccount), and its variable shown: every turn runs on it.
    const found = launchCarriers(env, o), launchTrace = currentLaunch(config, env);
    out.warnings.push(...launchCarrierWarnings(found));
    out.start = { executable: HARNESSES[o.kind].executable, argv, env: { ...accountShownEnv(o.account?.env), ...startEnv({ ...defaults, effort: o.effort }), ...Object.fromEntries(Object.keys(found.carriers).map((k) => [k, FORWARDED])) } };
    out.ran.push(displayCommand([HARNESSES[o.kind].executable, ...argv]));
    const record = newRecord({ name: o.name, kind: o.kind, model: o.model, effort: o.effort, cwd: out.cwd, carriers: found.carriers, ...savedAccount(o.account),
      subagent_model: o["subagent-model"] || undefined, subagent_effort: o["subagent-effort"] || undefined, launch: launchTrace, worktree: worktreeRecord(wt).worktree }, { backend: "headless" });
    // Compare the persisted shape after waiting for the lock, including any nested fields JSON omits.
    expected = JSON.parse(JSON.stringify(record));
    recordStore().write(dir, record);
    writeSecret(dir);
  } catch (e) { await unreserve(); throw e; }
  out.worker = { name: o.name, backend: "headless", run: dir, session: null };
  step("reserve", true, `Made ${dir} for ${o.name}`);
  const store = recordStore(), p: Probe = await store.lock(o.name, async (assertOwned) => {
    if (enroll && binding) {
      const record = store.reserved(o.name);
      if (!holderRecord(record) || !isDeepStrictEqual(record, expected)) return { state: "replaced_before_start" };
      try { binding.settle = await enroll({ name: o.name, run: record.id, session: binding.session, harness: o.kind }); }
      catch { return { state: "enrollment_failed" }; }
    }
    return becomeHolder(store, o.name, expected, { spawn, timeoutMs: Math.min(15000, left()), assertOwned });
  });
  if (p.state !== "alive") {
    if (p.state === "replaced" || p.state === "replaced_before_start") {
      out.worker = null;
      out.next.push(inspectCurrent(o.name));
      throw new Error(p.state === "replaced" ? changedDuringStartup(o.name) : changedBeforeStartup(o.name));
    }
    if (p.state === "unreadable") out.next.push(doNext(`Inspect ${dir} and the worker before cleanup or another launch.`));
    else if (!["starting", "unreachable"].includes(p.state)) await unreserve();
    else out.next.push(runNext("Look at the worker before launching it again.", ["routr", "workers", "--name", o.name]));
    throw new Error(NOT_STARTED(p));
  }
  step("holder", true, `The worker's process answers on its channel (generation ${p.gen})`);
  let r;
  // Never less than the holder's own 30 seconds for Claude to name its session, whatever --timeout leaves.
  if (binding) binding.result = "uncertain";
  try {
    const request: Request = binding
      ? { op: "start_bound", session: binding.session, text: prompt, name: o.name, store }
      : { op: "start", text: prompt, name: o.name, store };
    r = await ask(dir, p, request, Math.max(35000, Math.min(45000, left())));
  }
  catch (e) {
    if (e instanceof HandoffRefused) {
      if (binding) binding.result = "refused";
      out.worker = null;
      out.next.push(inspectCurrent(o.name));
      throw e;
    }
    r = { code: "unknown", why: textOf(fields(e).code) ?? "no_answer" };
  }
  if (binding) {
    if (r.code === "prompted" && r.session === binding.session) binding.result = "accepted";
    else if (r.code === "refused" || r.code === "failed" && r.why === "harness_not_started") binding.result = "refused";
  }
  out.prompt_chars = prompt.length;
  if (r.code === "prompted") {
    out.worker.session = textOf(r.session) ?? null;
    step("prompt", true, r.session ? `${HARNESSES[o.kind].label} started the task's turn (session ${r.session})` : `The task was written to ${HARNESSES[o.kind].label}'s input; it has not named its session yet`);
    out.ok = true; out.state = "prompted";
    out.next.push(runNext("Wait for this worker's turn to end (it returns earlier when any worker you wait on finishes); then read its report.", ["routr", "wait", "--name", o.name]));
    return;
  }
  step("prompt", false, `The worker did not start its task (${r.why ?? r.code})`);
  throw new Error(r.code === "unknown" && r.why === "not_started_in_time" ? `${HARNESSES[o.kind].label} had not started the task's turn after 30 seconds, and whether it will is not known; run routr workers before launching it again`
    : r.code === "unknown" ? "the task was handed to the worker's process, which did not answer; run routr workers before launching it again"
    : r.why === "harness_refused" ? `${HARNESSES[o.kind].label} refused the task (${r.why})` : `${HARNESSES[o.kind].label} ended before it started the task (${r.why ?? r.code})`);
}

// ---- the adapter: what the worker commands do to a headless worker --------------------------------------------------
// Each operation takes `me`, the worker as the worker module found it: { name, dir, record, unreadable, still, damaged },
// and `ctx`, what the commands gave the module: { env, ready, spawn, store }. `record` is null only where `unreadable` is set.

const HOLDER_ENDS = new Set(["finished", "failed", "stopped"]);
// Complete retained history only. A scoped reader never probes the harness, reports raw
// output or charges a turn. The holder remains the sole source of observed headless usage.
export function retainedProgress(dir: string, alive = processAlive) {
  let st = stateAt(dir).value;
  const pid = st?.holder_pid;
  const dead = st?.state && RUNNING.has(st.state) && pid != null && Number.isSafeInteger(pid) && pid > 0 && !alive(pid);
  if (dead) {
    // The holder can publish its final turn between the read and the PID check.
    // Revalidate its last snapshot before recording progress for the owner.
    const latest = stateAt(dir).value;
    if (!latest || latest.gen !== st?.gen || latest.session_id !== st?.session_id ||
      latest.state && RUNNING.has(latest.state) && latest.holder_pid !== pid) return null;
    st = latest;
  }
  if (st?.format !== FORMAT || !st.turns || !st.session_id || !st.gen || !Number.isSafeInteger(st.gen) || st.gen < 1 ||
    st.turn !== st.turns.length || !st.state || !["idle", "failed", "stopped", "no_task"].includes(st.state) && !RUNNING.has(st.state)) return null;
  const turns: { turn: number; outcome: string }[] = [];
  for (const t of st.turns) {
    if (t.turn !== turns.length + 1) return null;
    if (t.outcome == null && t.turn === st.turn && RUNNING.has(st.state)) break;
    if (!t.outcome || !(HOLDER_ENDS.has(t.outcome) || t.outcome === "no_finish" || t.outcome === "not_started")) return null;
    turns.push({ turn: t.turn, outcome: t.outcome });
  }
  // A dead PID disproves a running holder. A live one never authorizes a
  // send (it may have been reused). Only the channel can do that.
  const running = RUNNING.has(st.state);
  const lost = running && !!dead;
  const state = lost ? "lost" : st.state;
  return { gen: st.gen, state, session: st.session_id, turns, running: running && !lost,
    usable: !lost && (running || state === "idle") };
}
// What a stop found, said: { state, ok, said, warnings, next }. `p` is the probe; `read`, what its state file says (an
// unreadable record is read as unreadable too); `left`, whether the harness's recorded group still has members; `reply`,
// what a holder that answered said to being asked to stop.
export function stoppedAs(me: Worker, { p, read, pgid, left, reply }: {p: Probe; read: {unreadable?: string}; pgid?: number | null; left: boolean; reply?: Reply}): Stop {
  const { name } = me, warnings: string[] = [], next: Step[] = [];
  if (read.unreadable) return ({ state: "unknown", ok: false, said: skippedStop(name, me.unreadable ? "worker.json" : "state.json", read.unreadable), warnings, next: me.damaged(read.unreadable) });
  if (p.state === "alive") {
    const code = reply?.code, ok = code === "stopped";
    if (!ok) next.push(runNext("Look again in a moment.", ["routr", "workers", "--name", name]));
    // Messages it had queued and never sent: dropped by the stop. The lead sends them again if they still apply.
    const dropped = reply?.dropped;
    if (typeof dropped === "number" && Number.isInteger(dropped) && dropped > 0) warnings.push(warning("messages_dropped", `${count(dropped, "queued message")} ${dropped === 1 ? "was" : "were"} dropped by the stop and never reached ${name}: send ${dropped === 1 ? "it" : "them"} again with routr send if ${dropped === 1 ? "it still applies" : "they still apply"}`));
    return ({ state: ok ? "stopped" : code === "still_exiting" ? "still_exiting" : "unknown", ok, said: ok ? `stopped ${name}` : `${name} was told to stop and has not finished exiting`, warnings, next });
  }
  if (["released", "none", "abandoned"].includes(p.state) && !left) return ({ state: "absent", ok: true, said: `${name} is not running`, warnings, next });
  if (p.unreadable) next.push(...me.damaged(p.unreadable?.code));
  const said = p.unreadable ? skippedStop(name, p.unreadable.file, p.unreadable.code) : p.state === "unreachable" ? `${name}'s process does not answer`
    : `${name}'s process is gone${left ? `, and its harness may still be running (process group ${pgid})` : ""}`;
  warnings.push(warning("process_unseen", "routr stops a worker only through its own process, never by a saved process id: it cannot see whether the harness is still running"));
  next.push(doNext(left ? `Look at process group ${pgid} (${lookAt(pgid!)}) and stop it yourself if it is this worker's, then clean the worker up.` : "Clean the worker up once you are sure nothing of it runs."));
  return ({ state: p.state === "unreachable" ? "unreachable" : "lost", ok: false, said, warnings, next });
}
export const headless = {
  // A run folder a holder has claimed a generation in: what decides where a worker whose record cannot be read runs.
  owns: (dir: string) => generations(dir).length > 0,
  follows: () => null,
  // The worker's own session, as its harness's stream named it to the holder: `{ session }`, or `{ missing }`.
  session(me: Worker) {
    const id = stateAt(me.dir).value?.session_id;
    return typeof id === "string" && id ? { session: id } : { missing: "not_found" };
  },
  // The turn rows the holder kept, for a harness whose stream gives its count (used.ts: streamUsed). A state that
  // cannot be read has no rows: no count.
  keptTurns(me: Worker) { const turns = stateAt(me.dir).value?.turns; return Array.isArray(turns) ? turns : []; },
  // Only the holder knows when its turns ended. A missing time contributes no turn observation.
  observedTurns(dir: string) {
    const turns = stateAt(dir).value?.turns;
    // A turn the holder saw end. One lost with its holder (`no_finish`) is stamped by the next holder when it starts,
    // which is not when it ended, and a message that never started a turn (`not_started`) had none: neither is a time.
    return Array.isArray(turns) ? turns.flatMap((t) => (typeof t?.ended_at === "string" && HOLDER_ENDS.has(t.outcome ?? "") ? [{ at: t.ended_at, by: "holder" }] : [])) : undefined;
  },

  // What one worker looks like to a lead: its state from the holder, checked against whether the holder still answers.
  // `lost`: the holder said a turn was running and no longer answers. `harness_group`: a process group it recorded that
  // still has members (a killed holder's Claude, or a tool command that outlived it).
  async look(me: Here, { check = true }: Partial<Look> = {}) {
    const { name, dir, record: w } = me;
    // The channel first, then the state: a holder that ends between the two has written its last state by the time
    // its generation reads released.
    // The channel says something about the state only when both are of one generation: read again when they are not (a
    // holder ended and the next began in between), and when they never agree, take neither as lost or unreachable.
    // A state it could not read is shown as `unreadable`, never as one not written yet (`starting`).
    let channel = null, unread: string | undefined;
    const load = () => { const r = stateAt(dir); unread = r.unreadable; return r.value ?? {}; };
    let st = load();
    for (let i = 0; i < 3 && check; i++) {
      const p: Probe = await probe(dir);
      st = load();
      if (p.gen === (st.gen ?? 0)) { channel = p.state; break; }
    }
    let state = unread ? "unreadable" : st.state ?? "starting";
    if (RUNNING.has(state) && ["dead", "abandoned"].includes(channel ?? "")) state = "lost";
    if (channel === "unreachable") state = "unreachable";
    const reported = (st.turns ?? []).filter((t) => t.report).at(-1);
    // The carriers the holder withheld from its harness (its worker.json changed since launch), by name only.
    const withheld = Array.isArray(st.carriers_withheld) ? CARRIERS.filter((n) => st.carriers_withheld!.includes(n)) : [];
    return { malformed: unread === "invalid", next: unread === "invalid" ? me.damaged(unread) : [], view: { name, kind: w.kind, model: w.model, effort: w.effort ?? null, cwd: w.cwd, state, gen: st.gen ?? 0, turn: st.turn ?? 0,
      seconds_since_event: ago(st.last_event_at ?? st.updated_at), last_tool: st.last_tool ?? null, tasks: st.tasks ?? 0, queued: st.queued ?? 0,
      session: st.session_id ?? null, report: reported?.report ?? null, ...(withheld.length ? { carriers_withheld: withheld } : {}), ...(!RUNNING.has(state) && groupAlive(st.harness_pgid) ? { harness_group: st.harness_pgid } : {}),
      turns: (st.turns ?? []).map((t) => ({ turn: t.turn, outcome: t.outcome ?? "running", report: t.report ?? null, delivered: t.delivered ?? 0 })) } };
  },
  // Whether a wait with no names watches it: running, or with a finished turn past `reported`. One whose state cannot be
  // read just now is watched: it may be running.
  pending(me: Worker, reported: number) { const r = stateAt(me.dir), s = r.value; return Boolean(r.unreadable || (s && (RUNNING.has(s.state ?? "") || (s.turns ?? []).some((t) => t.turn > reported && t.outcome)))); },

  // A holder this send starts gives its harness the carriers saved with the worker, checked again: any withheld is said.
  beforeSend: (me: Here) => savedCarriers(me.record.carriers).withheld.map(carrierWithheld),
  limit: (message: string) => (size(message) > MESSAGE_MAX ? TOO_BIG : null),
  // A correction or follow-up into a worker: into the running turn where the harness takes it, or as the next turn of the
  // same session (a new holder resumes it). What stops it is thrown, with what to do next.
  async send(me: Here, message: string, { env, ready, spawn, store }: Context) {
    const { name, dir, record: w } = me;
    // The worker it was asked for, by its run id: one cleaned up and launched again under that name meanwhile is not it.
    // Still the worker it was asked for: "replaced" only when its record says so; one it cannot read is said as that.
    const same = () => { const r = me.still(); if (typeof r === "object" && r.unreadable) throw refusal(unreadableWhy(name, "worker.json", r.unreadable), me.damaged(r.unreadable)); return r === "same"; };
    let p: Probe = await probe(dir), r: Reply | undefined;
    const hand = async () => {
      if (!same()) throw refusal(`${name} was cleaned up and launched again meanwhile; nothing was sent`);
      try { return await ask(dir, p, { op: "send", text: message, name, store, snapshot: w }, 45000); }
      catch (e) {
        if (e instanceof HandoffRefused) throw refusal(e.message, [inspectCurrent(name)]);
        return { code: "unknown", why: textOf(fields(e).code) ?? "no_answer" };
      }
    };
    // A running worker answers at once, or within the 30 s its harness may take to start the task's turn (Codex).
    if (p.state === "alive") r = await hand();
    if (p.state !== "alive" || (r?.code === "refused" && r.why === "ended")) {
      // A new holder: everything a launch checks before it starts one.
      if (p.unreadable) throw refusal(markerWhy(name, p), me.damaged(p.unreadable?.code));
      if (["unreachable", "starting"].includes(p.state)) throw refusal(`${name}'s process does not answer; run routr workers, and wait or stop it before sending`);
      // Its session and process group come from its state: one that cannot be read is neither "no session" nor "no group".
      const read = stateAt(dir);
      if (read.unreadable) throw refusal(unreadableWhy(name, "state.json", read.unreadable), me.damaged(read.unreadable));
      const st = read.value ?? {};
      if (groupAlive(st.harness_pgid)) throw refusal(`${name}'s harness may still be running (process group ${st.harness_pgid}); stop what runs of it before sending`);
      refuseSandbox(env);
      if (!st.session_id) throw refusal(`${name} has no session to resume; launch the work again`);
      const signedOut = await ready(workerAccount(w) ?? w.kind);
      if (signedOut) throw refusal(`${HARNESSES[w.kind].label} cannot take work: ${signedOut}`);
      // A holder that has just ended still answers for a moment: let it go first.
      for (let i = 0; i < 20 && p.state === "alive"; i++) { await sleep(150); p = await probe(dir); }
      p = await store.lock(name, async (assertOwned) => {
        const r = me.still();
        if (typeof r === "object" && r.unreadable) return { state: "unreadable", unreadable: { file: "worker.json", code: r.unreadable } };
        if (r !== "same") return { state: "replaced_before_start" };
        return becomeHolder(store, name, w, { spawn, assertOwned });
      });
      if (p.state === "replaced_before_start") throw refusal(changedBeforeStartup(name), [inspectCurrent(name)]);
      if (p.state === "replaced") throw refusal(changedDuringStartup(name), [inspectCurrent(name)]);
      if (p.state === "unreadable" || p.unreadable) throw refusal(p.unreadable ? markerWhy(name, p) : p.why ?? "Worker record unreadable", me.damaged(p.unreadable?.code));
      if (p.state !== "alive") throw refusal(`${name}: ${NOT_STARTED(p)}`);
      r = await hand();
    }
    return sentAs(name, w.kind, r);
  },

  // What a stop finds, and, for a holder that answers, what it said to being asked. A running holder is asked to stop
  // whatever its files say. Otherwise, its state names the process group. If the record or state is unreadable,
  // whether that group still runs is unknown.
  async stop(me: Worker) {
    const p = await probe(me.dir);
    const read: ReturnType<typeof stateAt> = p.state === "alive" ? { value: {} } : me.unreadable ? { unreadable: me.unreadable } : stateAt(me.dir), pgid = read.value?.harness_pgid;
    const left = p.state === "alive" || read.unreadable ? false : groupAlive(pgid);
    let reply: Reply | undefined;
    const generation = stateAt(me.dir).value?.gen, asked = Date.now();
    if (!read.unreadable && p.state === "alive") try { reply = await ask(me.dir, p, { op: "stop" }, 15000); } catch { reply = { code: "unknown" }; }
    // Messages the holder still held never reached the worker: taken back from the rounds routr noted, once for this
    // holder (its generation), however many commands asked it to stop and were given the same answer; at the time the
    // stop was asked for, so a message a later holder took while this answer was on its way is not taken back.
    if (typeof reply?.dropped === "number" && Number.isSafeInteger(reply.dropped) && reply.dropped > 0) note(me.dir, "dropped", { at: asked, n: reply.dropped, of: generation });
    return stoppedAs(me, { p, read, pgid, left, reply });
  },

  // Why it cannot be finished yet: its holder, its state or a process group it recorded. Null when nothing of it runs.
  async end(me: Worker) {
    const { name, dir } = me, held = (why: string, next: Step | Step[]) => ({ why, next });
    const p: Probe = await probe(dir);
    if (["alive", "starting"].includes(p.state)) return held(`${name} is still running`, [runNext("Wait for it to finish.", ["routr", "wait", "--name", name]), runNext("Or stop it first.", ["routr", "stop", "--name", name])]);
    if (p.unreadable) return held(markerWhy(name, p), me.damaged(p.unreadable?.code));
    if (p.state === "unreachable") return held(`${name}'s process does not answer, so whether it runs is not known`, runNext("Look at it.", ["routr", "workers", "--name", name]));
    const read = stateAt(dir);
    if (read.unreadable) return held(unreadableWhy(name, "state.json", read.unreadable), me.damaged(read.unreadable));
    const pg = read.value?.harness_pgid;
    if (groupAlive(pg)) return held(`${name}'s harness may still be running (process group ${pg})`, doNext(`Look at process group ${pg} and stop it if it is this worker's, then run cleanup again.`));
    return null;
  },
  // Its channel's endpoints, each one this run made, before its folder goes.
  release(me: Here, assertOwned: () => void) {
    if (typeof me.record.id !== "string" || !me.record.id) return;
    for (const n of generations(me.dir)) { assertOwned(); try { removeEndpoint(me.record.id, JSON.parse(readFileSync(join(me.dir, `gen-${n}.ready`), "utf8")).endpoint); } catch {} }
  },
};
