// The terminal backend: a worker run interactively by its harness in a herdr-core terminal, a tab in the Herdr app, so the
// person sees the real harness and the lead reads it with hc, as it reads a pane with herdr. routr starts it (`launch`),
// follows it through hc (`wait`, `send`, `stop`) and ends it (`cleanup --worker`); its report stays on the terminal. Its
// adapter for the worker module owns those operations; `follows(op)` keeps watch on the terminal.
// hc runs routr's own runner in the terminal, never the harness: core gives a terminal its server's environment, not
// its caller's (measured 2026-11-03), so the runner is what gives the harness the environment launch decided on.
import { readAccountFields } from "../../harnesses/account-fields.ts";
import { warning } from "../../cli/warnings.ts";
import { leadPlace } from "../../launch/backends.ts";
import { handingOver, launchCarriers, currentLaunch, inputNeeded, SESSION_WAIT_MS, tracing } from "../../observability/traces.ts";
import { assignSession, sessionSource, workerSession } from "../worker-session.ts";
import { leadSession, sessionId } from "../../observability/trace-context.ts";
import { constants } from "node:os";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { amend, newRecord, readRecordAt, usableRecord, recordStore, runDir, WORKER_LABEL } from "../worker-record.ts";
import { planWorktree } from "../../platform/worktree.ts";
import { refuseInputs, refuseSandbox, refuseSettings, refuseTaken, takeRun, worktreeRecord } from "../worker-start.ts";
import { terminalPlan } from "../../harnesses/start-plan.ts";
import { HARNESSES, savedAccount, workerAccount } from "../../harnesses/harnesses.ts";
import { displayCommand, doNext, runNext, sendTemplate, templateCommand } from "../../cli/next.ts";
import { launchFailed, STARTUP_INPUT } from "../../launch/launch-answer.ts";
import { actHc, client, getTerminal, isAddress, isFinished, statusKind, statusWord, turnOf } from "../../platform/hc.ts";
import { leadTerminal, openTerminal, placedWith } from "../../platform/core-tab.ts";
import { workerMarker, accountShownEnv, configLocations, FORWARDED, launchCarrierWarnings, savedOwnFoldersUnusable, terminalEnv } from "../../platform/worker-env.ts";
import { processAlive, readJsonFile, writeJsonAtomic } from "../../platform/state-files.ts";
import { start } from "../../platform/processes.ts";

import type { LaunchArgs, Options } from "../../launch/launch.ts";
import type { LaunchResult, Outcome } from "../../launch/launch-answer.ts";
import type { Worker } from "../adapters.ts";
import type { BuiltRecord } from "../worker-record.ts";
import { fields } from "../../platform/fields.ts";
import { textOf } from "../../platform/process-boundary.ts";

type Here = NonNullable<Worker["record"]>;
type Clock = Pick<Options, "sleep" | "now">;
type Launch = Clock & Required<Pick<Options, "ready" | "settings" | "self" | "env">> & { id: string; prompt: string | null; hc?: typeof client; checkListed(): Promise<void>; recorded(shell: string | null): Promise<void> };
type Runner = { env?: NodeJS.ProcessEnv; begin?: typeof start; say?(s: string): void; on?(sig: NodeJS.Signals, fn: () => void): void; now?(): string };
export const RUN_FILE = "run.json", SESSION_FILE = "session.json";
// The prompt file is named for the launch's record id, so the first message that points at it is this launch's alone,
// even in a run folder a later worker of the same name reuses: a harness's record of that message is this worker's
// session and no other's (worker-session.ts).
export const promptFile = (dir: string, id: string) => join(dir, `prompt-${id}.md`);
const pausing = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const POLL_MS = 250;
// A harness that has run this long and sent core no report at all is taken to be at a question it reports nothing for,
// not still starting. Measured 2026-11-04 in core terminals, two starts each: Claude Code, Codex and Antigravity first
// reported within 1 s, Kiro V3 with its folder trusted within 2 s; Kiro at its folder question sent nothing for 46 s.
export const SILENT_MS = 20000;
// That rule, for launch and wait alike: the harness reports status, its runner has started it and it has not ended, and
// core says it has reported nothing (`reported` is core's own, hc 0.1.17 schema; a core without it never says so).
export const unreported = (t: unknown, ran: unknown) => fields(t).reported === false && Number.isInteger(fields(ran).harness_pid) && fields(ran).ended_at == null;
export const silentWhy = (h: {label: string}) => `${h.label} has run for ${SILENT_MS / 1000} seconds without reporting any status: it is most likely waiting at a question it reports no status for.`;
const WHERE = { where: "in a herdr-core terminal", runs: "runs in a terminal of its own" };
// The first message: where the task is, never the task. hc keeps a terminal's argv and `ps` shows a harness's (p50).
export const firstMessage = (file: string) => `Your task is in ${file}. Read that whole file now and do what it says.`;
export const addressOf = (w: Here) => w.terminal ?? w.terminal_name!;
const HC_WHY: Record<string, string> = { not_available: "hc did not answer", refused: "hc refused", not_found: "hc does not know this terminal", unreadable: "hc gave an answer routr cannot read" };
// What launch, and every worker command, tells a lead to do with hc.
const hcFor = (word: string, w: Here) => ["hc", word, addressOf(w)];
const messageStep = (w: Here) => doNext("Send it a message with routr; end a correction by asking again for the report block.", sendTemplate(w.name));
export const readStep = (w: Here) => runNext("Read what its terminal shows.", [...hcFor("read", w), "--lines", "200"]);
export const followSteps = (w: Here) => [runNext("Wait until its turn ends, it needs input or its terminal ends (run it again after a timeout).", ["routr", "wait", "--name", w.name]), readStep(w), messageStep(w)];
// Where a terminal worker's terminal is, as hc and its runner say: the one reading `workers` shows and `cleanup --worker`
// acts on. `in_terminal`: live, this worker's (its label carries the record's id), `terminal` its answer. `finished`:
// its program ended and the terminal is still listed. `gone`: hc does not know it and its runner recorded an end or is
// no longer running (a closed tab, a core that lost it). `unknown`, with `why` and `next`: hc did not answer or answered
// what routr cannot read, the address now names another terminal or one on another core, or the runner is still there
// though hc does not know its terminal. Only hc's own "no such terminal" can make one gone: a refusal for any other
// reason, or an answer that is not a terminal, is unknown. Looked at, never signalled. `ms` bounds the hc call. `dir` is
// its run folder.
export async function observeTerminal(w: Here, dir: string, { hc = client, ms }: { hc?: typeof client; ms?: number } = {}) {
  const ref = addressOf(w), look = doNext(`Look at it with hc from the terminal that launched it (hc ls --all), then run cleanup again.`);
  const got = await getTerminal(ref, hc, ms);
  const code = got.ok && (!got.data || typeof got.data !== "object" || Array.isArray(got.data)) ? "unreadable" : got.ok ? null : got.code;
  if (code && code !== "not_found") return { state: "unknown" as const, why: `${HC_WHY[code]}, so whether ${w.name}'s terminal runs is not known`, next: look };
  if (!got.ok) {
    // Gone, or in a core this hc does not reach. Only the runner can tell those apart: it wrote how the harness ended,
    // and while nothing says so and its process is there, the worker may be running.
    const read = runRecord(w.name, dir), ran = fields(read.value);
    if (read.unreadable) return { state: "unknown" as const, why: `${w.name}'s ${RUN_FILE} could not be read just now (${read.unreadable}), so whether it runs is not known: try again in a moment`, next: look };
    if (ran && !ran.ended_at && typeof ran.pid === "number" && Number.isInteger(ran.pid) && processAlive(ran.pid)) return { state: "unknown" as const, why: `hc does not find ${w.name}'s terminal, yet its process ${ran.pid} is there: it may be in another core`, next: look };
    return ({ state: "gone" as const });
  }
  const t = fields(got.data);
  if (!isAddress(t.address)) return { state: "unknown" as const, why: `hc did not give a checked address for ${w.name}'s terminal, so whether it runs is not known`, next: look };
  // Addresses last on one core only, and a name can be used again: the id launch labelled it with is what makes it this worker's.
  if (fields(t.labels)[WORKER_LABEL] !== w.id) return { state: "unknown" as const, foreign: true, why: `terminal ${ref} does not carry ${w.name}'s id, so it is not this worker's, or not on this core`, next: doNext(`Look at ${ref} with hc. Run cleanup from the core that started ${w.name}; if that core has gone, make sure nothing of it runs, then remove ${dir} and its worktree yourself.`) };
  return ({ state: isFinished(t) ? "finished" as const : "in_terminal" as const, terminal: { ...t, address: t.address } });
}

// hc's JSON error kind is an outside boundary. Only `blocked` is meaningful here: hc deliberately refuses to paste
// into a program at a question. Every other failure is the same unknown result, and none of hc's text leaves this file.
// hc answers a send on stdout, and a refusal as `{ error: { kind, message, hint } }` on stderr with a nonzero exit (hc
// 0.1.19, seen 2026-11-10: a terminal still starting is `unavailable`, "nothing was typed"). A refusal it names typed
// nothing: refused, never unknown. Only its kind is read; its message and hint are never passed on.
const REFUSED_KINDS = new Set(["blocked", "unavailable"]);
// `seen`: the status routr just read. hc's `--if` takes only idle or working, and types nothing when the status has
// moved on since (a question that came up between the look and the send).
export async function sendToTerminal(target: string, pointer: string, hc: typeof client, seen: unknown) {
  const r = await hc("hc", ["send", target, pointer, ...(seen === "idle" || seen === "working" ? ["--if", seen] : []), "--json"], 15000);
  if (r == null) return { code: "unknown" };
  const parsed = (text: string) => { try { const v: unknown = JSON.parse(text); return v && typeof v === "object" ? fields(v) : null; } catch { return null; } };
  const body = parsed(r.out) ?? (r.code !== 0 ? parsed(r.err ?? "") : null);
  // `started`: whether it went working within a few seconds (hc's own answer). One that did not may have been pasted and
  // not submitted: its turn is not kept, so a wait does not hold out for a turn that may never come.
  if (r.code === 0 && typeof body?.turn === "number" && Number.isSafeInteger(body.turn) && body.turn >= 0) return { code: "handed_to_harness", turn: body.started === false ? null : body.turn };
  if (r.code !== 0 && REFUSED_KINDS.has(textOf(fields(body?.error).kind) ?? "")) return { code: "refused", why: "refused" };
  return { code: "unknown" };
}

// The harness has the pointer to its task from the moment it starts, so as in a pane once a task is sent, launch reads no
// screen and returns none: it may show the brief. The lead reads the terminal itself.
const WITHHELD = "withheld: the worker has its task from the start, so its terminal may show it. Read the terminal yourself.";

// ---- launch --------------------------------------------------------------------------------------------------------
// Fills `out`, launch's answer, in place; its failures end here. Answers what launch needs to say next.
export async function launchTerminal(o: LaunchArgs, out: LaunchResult, ctx: Launch): Promise<Outcome> {
  const seen = { opened: false };
  try { await startTerminal(o, out, ctx, seen); if (out.state === "prompted") await learnSession(out, ctx); }
  catch (e) { launchFailed(out, e, seen.opened); }
  return { attempted: seen.opened, submitted: seen.opened, adopted: false, cleanup: out.worker ? ["routr", "cleanup", "--worker", o.name] : null };
}
// The worker's own conversation (worker-session.ts), as its runner assigned it or its harness's record holds it, on
// its answer's `worker`. A traced launch waits for one its harness has not written yet: its span is to carry it. Never
// fails the launch.
async function learnSession(out: LaunchResult, { sleep = pausing, now = () => Date.now() }: Clock) {
  try {
    if (!out.worker) return;
    const dir = out.worker.run, w = readRecordAt(dir);
    if (!w || typeof w.id !== "string" || typeof w.kind !== "string") return;
    const got = await sessionNow({ ...w, id: w.id, kind: w.kind }, dir, { wait: tracing() ? SESSION_WAIT_MS : 0, sleep, now });
    out.worker.session = got.session ?? null;
    if (got.missing) out.worker.session_missing = got.missing;
  } catch {}
}
// A worker's id as it stands: what its runner assigned, else one found before (`session.json`, kept under the record's
// id: a lookup that ends after its worker was replaced is never taken for the new one's), else its harness's record of
// its first message. Found once, kept: a look does not read the harness's files again. `wait`: as workerSession takes it.
export async function sessionNow(w: Pick<Here, 'name' | 'kind' | 'id'>, dir: string, { wait = 0, sleep, now }: Clock & {wait?: number} = {}) {
  if (typeof w.id !== "string" || !w.id) return { missing: "not_found" };
  const kept = fields(readJsonFile(join(dir, SESSION_FILE)).value);
  if (kept?.id === w.id && sessionId(kept.session)) return { session: sessionId(kept.session)! };
  const read = fields(runRecord(w.name, dir).value), ran = read?.id === w.id ? read : null;
  const got = await workerSession(w, { assigned: ran && { session: textOf(ran.session), missing: textOf(ran.missing) }, message: firstMessage(promptFile(dir, w.id)), since: Date.parse(textOf(ran?.started_at) ?? ""), wait, sleep, now });
  // Its folder is never made again here: one cleanup removed stays removed. Kept only while the folder is still this
  // worker's: a lookup that ended after a cleanup and a new launch of the name writes nothing into the new one's.
  if (got.session && !sessionSource(w.kind)?.assign && readRecordAt(dir)?.id === w.id) try { writeJsonAtomic(join(dir, SESSION_FILE), { id: w.id, session: got.session }, { mkdir: false, mode: 0o600 }); } catch {}
  return got;
}
async function startTerminal(o: LaunchArgs, out: LaunchResult, { id, prompt, env, settings, ready, checkListed, recorded, hc = client, self, sleep = pausing, now = () => Date.now() }: Launch, seen: {opened: boolean}) {
  const step = (s: string, ok: boolean, detail: string) => out.steps.push({ step: s, ok, detail });
  const h = HARNESSES[o.kind];
  // Every refusal comes before anything is written, hc's too: without the lead's terminal there is nowhere to open a tab.
  refuseInputs(o, prompt, WHERE);
  if (!prompt || !o.model) throw new Error("Missing terminal launch details");
  refuseSandbox(env);
  refuseTaken(o.name);
  const plannedTree = o.worktree ? await planWorktree({ ...o, worktree: o.worktree }, out.cwd) : null;
  const config = await refuseSettings(o, out, { settings, ready, checkListed });
  const until = now() + o.timeout;
  const place = leadPlace(env);
  if (place?.in !== "terminal") throw new Error("The lead terminal has no address");
  const resolved = await leadTerminal(place.id, hc);
  if (!resolved.lead) {
    out.next.push(doNext("Check the live lead address with hc ls and hc get, then set HC_TERMINAL_ID to that address for this launch."));
    throw new Error(`${HC_WHY[resolved.code]} when asked about this terminal, so no worker was started (${resolved.code})`);
  }
  const { lead } = resolved;
  out.lead_terminal = lead;
  // An agent's tool shell can inherit another terminal. Neither the worker's folder nor a session id chooses a parent.
  if (resolved.shell && leadSession(env, o["lead-session"])) {
    out.warnings.push(warning("lead_terminal_suspect", "A lead session was supplied but the lead terminal has a shell in the foreground. HC_TERMINAL_ID may belong to another terminal."));
    out.next.push(runNext("Check that this is your lead before launching more workers. Use its verified HC_TERMINAL_ID for launch and unnamed wait.", ["hc", "get", lead.address]));
  }
  // The run folder by its path, and the record's id to check there: the terminal's HOME is the core's, which may not be this one.
  const program = self(["workers", "--run", runDir(o.name), "--id", id]);
  if (!program) throw new Error("routr cannot find its own program to run in the worker's terminal");
  const { dir, wt, unreserve } = await takeRun(o, out, plannedTree);
  let w: BuiltRecord;
  const store = recordStore(), save = (patch: Partial<BuiltRecord>) => { w = amend(w, patch); store.write(dir, w); };
  const file = promptFile(dir, id);
  const found = launchCarriers(env, o), locations = configLocations(env);
  let shown;
  try {
    const launchTrace = currentLaunch(config, env);
    out.warnings.push(...launchCarrierWarnings(found));
    // An id its runner assigns as the harness starts (worker-session.ts) shows as a placeholder.
    shown = terminalPlan({ ...planOf({ kind: o.kind, model: o.model, effort: o.effort ?? null, cwd: out.cwd, subagent_model: o["subagent-model"], subagent_effort: o["subagent-effort"] }),
      session: sessionSource(o.kind)?.assign ? "<session id>" : undefined }, firstMessage(file));
    out.start = { executable: h.executable, argv: shown.argv, env: { ...workerMarker({ name: o.name, id, team_project: o.teamProject }), ...shown.env, ...Object.fromEntries([...Object.keys(found.carriers), ...Object.keys(locations)].map((k) => [k, FORWARDED])), ...accountShownEnv(o.account?.env) } };
    out.ran.push(displayCommand([h.executable, ...shown.argv]));
    out.prompt_chars = prompt.length;
    writeFileSync(file, prompt, { flag: "wx", mode: 0o600 });
    w = newRecord({ lead_session: o.owner, id, team_project: o.teamProject, name: o.name, kind: o.kind, model: o.model, effort: o.effort, cwd: out.cwd, carriers: found.carriers, ...savedAccount(o.account),
      subagent_model: o["subagent-model"] || undefined, subagent_effort: o["subagent-effort"] || undefined, launch: launchTrace, worktree: worktreeRecord(wt).worktree, lead: place },
    { backend: "terminal", terminal_name: o.name, config: locations });
    save({});
  } catch (e) { await unreserve(); throw e; }
  out.worker = { name: o.name, backend: "terminal", run: dir, terminal: null };
  // Before the terminal opens: its harness has its task from its first moment, and may ask its lead at once.
  await recorded(id);
  step("reserve", true, `Made ${dir} for ${o.name}`);
  // The space label is core's and the program routr's own: the log says what they are.
  out.ran.push(displayCommand(["hc", "run", "--bg", "--json", "--name", o.name, "--cwd", out.cwd, "--parent", lead.address, "--outlive-parent", "--no-notify", ...(lead.space ? ["--label", "herdr.space=<lead's space>", "--label", `herdr.tab=routr-${id}`] : []), "--label", `${WORKER_LABEL}=${id}`, "--", "routr", "workers", "--run", dir, "--id", id]));
  // The task goes with the terminal's program: handing it over is opening the terminal.
  handingOver();
  const opened = await openTerminal({ name: o.name, id, cwd: out.cwd, lead, argv: program, labels: [`${WORKER_LABEL}=${id}`], trying: (name: string) => save({ terminal_name: name }), run: hc, pause: sleep });
  if (opened.code === "refused" || opened.code === "not_found") { await unreserve(); throw new Error(`hc refused to start the worker's terminal (${opened.code}); nothing was started, and what launch made is gone`); }
  // No answer, or one it cannot read: a terminal may be there, so what launch made stays for cleanup to finish.
  if (opened.code !== undefined) { out.next.push(runNext("Look for its terminal before launching it again.", ["hc", "ls"])); throw new Error(`${HC_WHY[opened.code]} when asked to start the worker's terminal, so whether it runs is not known (${opened.code})`); }
  seen.opened = true;
  out.worker.terminal = opened.terminal;
  save({ terminal: opened.terminal, terminal_name: opened.name });
  step("terminal", true, opened.tab ? `${o.name} runs in a tab of its own (${opened.terminal})` : `${o.name} runs in terminal ${opened.terminal}`);

  // Ready means its status says working, or its turn has gone by.
  const follow = followSteps(w);
  const needsInput = async (code: string, why: string, more = {}) => {
    inputNeeded(code);
    out.ok = false; out.state = "needs_input";
    const startup = h.core?.startup ?? h.startup;
    out.needs_input = { why, ...more, ...(startup ? { note: startup } : {}) };
    out.screen = WITHHELD;
    out.next.push(readStep(w), doNext(`${STARTUP_INPUT} Once it is answered the worker goes on by itself: do not launch it again.`, templateCommand(["hc", "keys", opened.terminal, "<keys>"])), ...follow);
    step("needs_input", false, why);
  };
  const started = (detail: string) => { out.ok = true; out.state = "prompted"; step("prompt", true, detail); out.next.push(...follow); };
  const ended = (detail: string) => { out.screen = WITHHELD; out.next.push(readStep(w)); throw new Error(`${h.label} ended before it started the task (${detail})`); };
  let checkedPlacement = false;
  let quietSince = null; // when this launch first saw the harness running with nothing reported
  for (;;) {
    const left = until - now(), got = await getTerminal(opened.terminal, hc, Math.max(1000, Math.min(10000, left)));
    const ran = fields(runRecord(o.name, dir).value);
    if (got.ok) {
      const t = fields(got.data), word = statusWord(t), turn = turnOf(t);
      if (!checkedPlacement) {
        checkedPlacement = true;
        if (!placedWith(t, lead)) {
          out.warnings.push(warning("worker_placement", "hc did not confirm the expected worker parent and space. The worker may already be running."));
          out.next.push(runNext("Check this worker's parent and space against lead_terminal. Follow it by name without relaunching it. If placement is wrong, pause further launches on this core and recheck the lead. If the lead was correct, report the mismatch to the user and wait for direction.", ["hc", "get", opened.terminal]));
        }
      }
      if (word === "working" || word === "done" || turn > 0) return started(`${h.label} started the task's turn (status ${word ?? "none"}, turn ${turn})`);
      if (isFinished(t)) return ended(Number.isInteger(t.exit_code) ? `exit code ${t.exit_code}` : "its terminal finished");
      if (word === "blocked") { const kind = statusKind(t); return needsInput("startup_question", `${h.label} is waiting at a question before it can start.`, { hc: { state: "blocked", ...(kind ? { kind } : {}) } }); }
      if (word === "error") return ended("it reported an error");
      if (unreported(t, ran)) {
        quietSince ??= now();
        if (now() - quietSince >= SILENT_MS) return needsInput("start_unconfirmed", silentWhy(h), { hc: { state: null, reported: false } });
      }
    } else if (got.code === "not_found") return ended("its terminal is gone");
    if (ran?.ended_at) return ended(ran.not_started ? `it could not start: ${ran.not_started}` : `exit code ${ran.exit_code}`);
    if (left <= 0) return needsInput("start_unconfirmed", `${h.label} has not reported working within the timeout: it may be waiting at a question it reports no status for, or still starting.`, { hc: { state: got.ok ? statusWord(got.data) : null } });
    await sleep(Math.min(POLL_MS, Math.max(1, left)));
  }
}

// ---- the runner: `routr workers --run <name>`, the program in the worker's terminal -----------------------------------
const planOf = (w: Pick<BuiltRecord, 'kind' | 'model' | 'effort' | 'cwd' | 'subagent_model' | 'subagent_effort'>) => ({ kind: w.kind, model: w.model, effort: w.effort ?? undefined, cwd: w.cwd, subagentModel: w.subagent_model, subagentEffort: w.subagent_effort });
// What the runner wrote: when it started the harness, and how that ended. Launch and cleanup read it.
export const runRecord = (name: string, dir = runDir(name)) => readJsonFile(join(dir, RUN_FILE));
// `dir`: the run folder launch made, by its path, and `id`: the id launch gave its record, checked there. The terminal's
// HOME is the core's, so this process cannot find that folder from a name. Reads the record, builds the environment, starts the harness on this terminal, waits, records its exit, exits with its
// code. Says only fixed lines of its own, on stderr: the screen is the person's. `begin` starts the process (the
// processes module's start); a test passes a fake.
export async function runWorker(dir: string, id: string, { env = process.env, begin = start, say = (s) => process.stderr.write(`${s}\n`), on = (sig, fn) => process.on(sig, fn), now = () => new Date().toISOString() }: Runner = {}): Promise<number> {
  const w = readRecordAt(dir);
  if (w?.backend !== "terminal" || w.id !== id) {
    say(`routr: ${dir} does not hold the terminal worker launch started; nothing was started`); return 2;
  }
  if (savedOwnFoldersUnusable(w.config)) { say(`routr: ${w.name}'s record names a ROUTR_HOME that is not a full path; nothing was started`); return 2; }
  if (!usableRecord(w, HARNESSES)) {
    const issue = readAccountFields(w, HARNESSES).issue ?? `${w.name}'s worker.json is malformed`;
    say(`routr: ${issue}; nothing was started`); return 2;
  }
  const kind = w.kind;
  let account; try { account = workerAccount({ kind, subscription: textOf(w.subscription), config_dir: textOf(w.config_dir),
    default_folder: w.default_folder })?.env; } catch (e) { say(`routr: ${fields(e).message}; nothing was started`); return 2; }
  // `id`: the record it ran for, so what it records is never read as a later worker's of the same name.
  const name = w.name, file = join(dir, RUN_FILE), began: {pid: number; started_at: string; id: string; harness_pid?: number} = { pid: process.pid, started_at: now(), id };
  // One runner per worker: a second start of it would be a second harness on the same work.
  try { writeFileSync(file, JSON.stringify(began) + "\n", { flag: "wx", mode: 0o600 }); }
  catch (e) { say(fields(e).code === "EEXIST" ? `routr: ${name} was started before; nothing was started now` : `routr: ${name}'s run folder could not be written (${typeof fields(e).code === "string" ? fields(e).code : "write_failed"}); nothing was started`); return 2; }
  const record = (patch: Record<string, unknown>) => { try { writeJsonAtomic(file, { ...began, ...patch }, { mkdir: false, mode: 0o600 }); } catch {} };
  const notStarted = (code: unknown) => { record({ ended_at: now(), not_started: code }); say(`routr: ${HARNESSES[kind]?.label ?? kind} did not start (${code})`); return 127; };
  let child;
  try {
    const planned = planOf({ kind: w.kind, model: w.model, cwd: w.cwd, effort: textOf(w.effort) ?? null, subagent_model: textOf(w.subagent_model), subagent_effort: textOf(w.subagent_effort) }), first = firstMessage(promptFile(dir, w.id));
    // The id it starts under, where routr gives it one: recorded before it starts, for launch, workers and send to
    // name (worker-session.ts).
    const given = await assignSession(w.kind);
    if (given) { Object.assign(began, given); record({}); }
    const p = terminalPlan({ ...planned, session: given?.session }, first);
    // The terminal is the harness's: on Windows a hidden start would take its console from it.
    // Its extra account, as launch saved it: its folder, whatever the caller's or the core's is.
    child = begin(p.executable, p.argv, { stdio: "inherit", cwd: w.cwd, env: terminalEnv({ worker: { name, id, team_project: w.team_project }, carriers: w.carriers, config: w.config, fallbacks: p.env, account }, env), visible: true });
  } catch (e) { return notStarted(typeof fields(e).code === "string" ? fields(e).code : "start_failed"); }
  if (Number.isInteger(child.pid)) { began.harness_pid = child.pid; record({}); }
  // `hc kill` is hangup, then terminate, then kill: this process stays until the harness has had each. An interrupt
  // typed at the terminal is the harness's own.
  for (const sig of ["SIGHUP", "SIGTERM"] as const) on(sig, () => { try { child.kill(sig); } catch {} });
  on("SIGINT", () => {});
  return new Promise((done) => {
    let over = false;
    child.on("error", (e) => { if (!over) { over = true; done(notStarted(typeof fields(e).code === "string" ? fields(e).code : "start_failed")); } });
    child.on("exit", (code, signal) => {
      if (over) return; over = true;
      record({ ended_at: now(), exit_code: code ?? null, signal: signal ?? null });
      done(code ?? 128 + (signal ? constants.signals[signal] ?? 0 : 0));
    });
  });
}

// Ends the worker's terminal, checked first to be its own and not at work, so its worktree and run folder can go through
// cleanup's checks with nothing writing to them. Answers why it cannot, or null. A dry run looks and ends nothing.
export async function endTerminal(w: Here, dir: string, { dryRun = false, out, assertOwned = () => {}, hc = client, pause = pausing }:
  { dryRun: boolean; out: Pick<LaunchResult, "steps" | "warnings" | "ran">; assertOwned(): void; hc?: typeof client; pause?: typeof pausing }) {
  const step = (s: string, ok: boolean, detail: string) => out.steps.push({ step: s, ok, detail }), ref = addressOf(w);
  const look = doNext(`Look at it with hc from the terminal that launched it (hc ls --all), then run cleanup again.`);
  const seen = await observeTerminal(w, dir, { hc });
  if (seen.state === "unknown") return { why: seen.foreign ? `${seen.why}: routr ended nothing and kept everything` : seen.why, next: seen.next };
  if (seen.state === "gone") { step("terminal", true, `${w.name}'s terminal is gone`); return null; }
  const t = seen.terminal;
  // What was checked is what is acted on: its address, not a name that could resolve again.
  const target = t.address;
  if (!isFinished(t)) {
    const word = statusWord(t);
    if (["working", "blocked"].includes(word ?? "")) return { why: `${w.name} is ${word === "blocked" ? "waiting at a question" : "working"} in terminal ${ref}`, next: [runNext("Wait for it to finish.", ["routr", "wait", "--name", w.name]), doNext(`Answer it or let it finish before cleanup; to give up on its work, run routr stop --name ${w.name}.`)] };
    if (dryRun) { step("plan", true, `Would end terminal ${target}`); return null; }
    assertOwned();
    out.ran.push(displayCommand(["hc", "kill", target]));
    const killed = await actHc(["kill", target], hc, 15000);
    if (!killed.ok && killed.code !== "not_found") return { why: `${HC_WHY[killed.code]} when asked to end terminal ${target} (${killed.code}), so it may still be running`, next: look };
    step("terminal", true, `Ended terminal ${target}`);
  } else if (dryRun) { step("plan", true, `Would remove finished terminal ${target}`); return null; }
  // `rm` takes a finished terminal only: it refuses one still finishing for a moment. One that stays costs only a line in hc ls.
  assertOwned();
  out.ran.push(displayCommand(["hc", "rm", target]));
  for (let i = 0; ; i++) {
    const rm = await actHc(["rm", target], hc);
    if (rm.ok || rm.code === "not_found") { step("terminal_removed", true, `Removed terminal ${target}`); return null; }
    if (i >= 8) { out.warnings.push(warning("terminal_left", `Terminal ${target} has ended, but hc did not remove it (${rm.code}): hc rm ${target} removes it`)); return null; }
    await pause(250);
  }
}
