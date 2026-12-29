// Only this boundary builds shipped spans, events and usage observations. Raw output never enters an OTLP encoder.
import { IDENTITY_ATTRIBUTES, LOG_EVENTS, NEEDS_INPUT_CODES, OTEL_ATTRIBUTES, SCHEMA_URL, TOKEN_USAGE, TRACE_ATTRIBUTES, signalAttributes, typed } from "./otel-schema.ts";
export { LOG_EVENTS, NEEDS_INPUT_CODES, OTEL_ATTRIBUTES, TRACE_ATTRIBUTES } from "./otel-schema.ts";
import { warningCode } from "../cli/warnings.ts";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { encodeTraces, encodeLogs, headroomObservation, otelSession, otelSwitch } from "./otel.ts";
import { loadConfig } from "../setup/config.ts";
import { CARRIERS, carriersFrom, launchFound, savedCarriers } from "../platform/worker-env.ts";
import { WORKER_NAME } from "../workers/worker-record.ts";
import { parseTraceparent, leadSession, sessionId } from "./trace-context.ts";
import { pick, modelName, EFFORTS, questionSet, VERDICTS, CHECK_RESULTS } from "./shaped.ts";
import { HARNESSES, SOURCES } from "../harnesses/harnesses.ts";
import { CHECKS, FACTS, LEVELS, questions } from "../advice/questions.ts";
import { DECISION_CODES, decisionTarget, PROVIDER_NAMES, KNOWN_MODELS } from "../advice/providers.ts";
import { OUTCOME_CAUSES } from "../ledger/ledger.ts";
import { servedRow } from "../usage/usage.ts";
import { usageFailure, USAGE_FAILURES } from "../usage/usage-failure.ts";
import { traceIdentity, pathHash } from "./trace-identity.ts";
import { LaunchIndex, launchContext } from "../launch/launch-index.ts";
import { findableByRerun, newLaunchId, takesOver } from "../launch/launch-identity.ts";
import { callHerdr, herdrId } from "../platform/process-boundary.ts";
import { COMMANDS } from "../cli/command-table.ts";
import { MISSING, sessionSource } from "../workers/worker-session.ts";

import type { Span, Log } from "./otel.ts";
import type { Served } from "../usage/usage.ts";
import { fields } from "../platform/fields.ts";
type Data = Record<string, unknown>;
type Clock = ReturnType<typeof spanClock>;
type Active = Omit<Span, "endTimeUnixNano"> & { attributes: Data; endTimeUnixNano?: bigint };
type Point = NonNullable<ReturnType<typeof headroomObservation>>;
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
type Queue = NonNullable<Parameters<typeof otelSession>[2]>;
type Setup = { config?: unknown; env?: NodeJS.ProcessEnv; otel?: Queue; lead?: string | null; explicitLevel?: boolean; cwd?: string; launchId?: string };
type Worker = { name: string; kind: string; backend?: string; model?: string | null; effort?: string | null; cwd?: string; launch?: unknown; carriers?: unknown };
type Launch = Omit<Worker, "name" | "kind"> & { name: string | null; kind: string | null; pane?: string | null; state: string; worker?: null | { session?: string | null; session_missing?: string }; advice?: { matches?: boolean }; start?: { env?: Data } };
type Run = Parameters<typeof callHerdr>[0];
type Session = { session?: string | null; missing?: string };
type Wait = { assigned?: string | null; sleep?: (ms: number) => Promise<void>; now?: () => number; facts?: Data | null };
type Trace = ReturnType<typeof parseTraceparent>;
type Batch = { observations: Point[]; observed: Set<unknown>; env: NodeJS.ProcessEnv; command: string; output?: Data;
  span?: Active; spans: Active[]; logs: Log[]; inherited?: Trace; explicitLevel?: boolean; identity?: ReturnType<typeof traceIdentity>;
  index?: LaunchIndex; matched: Set<string>; launchId?: string | null; inputCode?: string; adviceId?: string; handover?: Clock | null;
  replaces?: string; entry?: Data };
const context = new AsyncLocalStorage<Batch>(), nanos = () => BigInt(Date.now()) * 1000000n;
// What the command table says a command's trace carries, and which decision-model reading its answer holds.
const traceOf = (command: string): { state?: boolean; lead?: boolean; links?: boolean } => (Object.hasOwn(COMMANDS, command) ? COMMANDS[command as keyof typeof COMMANDS].trace || {} : {});
const readingOf = (command: string) => (Object.hasOwn(COMMANDS, command) ? COMMANDS[command as keyof typeof COMMANDS].decisionModel : null);
// A span's times: its start read from the wall clock once, every later time (its end, the logs taken from it) as that
// start plus monotonic time since, so a clock change during a command or a long turn cannot make a duration negative
// or inflate it.
export const spanClock = () => { const start = nanos(), mono = process.hrtime.bigint(); return { start, now: () => start + (process.hrtime.bigint() - mono) }; };
const clocks = new WeakMap<Active, Clock>();
const started = (base: Omit<Active, "startTimeUnixNano">, clock = spanClock()): Active => {
  const span = { ...base, startTimeUnixNano: clock.start };
  clocks.set(span, clock);
  return span;
};
const finished = (span: Active): span is Active & Span => span.endTimeUnixNano != null;
const spanNow = (span: Active) => clocks.get(span)?.now() ?? nanos();
export function traceOutput(result: unknown) { const c = context.getStore(); if (c && result) c.output = fields(result); }
const subscriptions = Object.keys(HARNESSES);
export const ERROR_CODES = [...new Set([...DECISION_CODES, ...Object.keys(USAGE_FAILURES), "unreadable", "refused", "failed", "not_started", "no_finish", "stopped", "_OTHER"])];
const put = (span: Active, values: Data) => Object.assign(span.attributes, signalAttributes(values, Object.keys(TRACE_ATTRIBUTES)));
// A provider's or a harness's token counts: whole and not negative, and a dotted part only when there is one.
const putUsage = (span: Active, usage: unknown) => { for (const key of TOKEN_USAGE) { const v = fields(usage)[key]; if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && (!key.includes(".") || v > 0)) put(span, { [`gen_ai.usage.${key}`]: v }); } };
export function inputNeeded(code: string) {
  const c = context.getStore(); if (c?.span && NEEDS_INPUT_CODES.includes(code)) c.inputCode = code;
}
const logRecord = (span: Active, eventName: keyof typeof LOG_EVENTS, values: Data, timeUnixNano = spanNow(span)) => {
  const spec: { attributes: Record<string, string>; severityNumber: number; severityText: string } = LOG_EVENTS[eventName], attributes: Data = {};
  for (const key of IDENTITY_ATTRIBUTES) {
    if (span.attributes[key] != null) attributes[key] = span.attributes[key];
  }
  for (const [key, value] of Object.entries(values)) if (spec.attributes[key] && typed(value, spec.attributes[key])) attributes[key] = value;
  return { eventName, timeUnixNano, observedTimeUnixNano: timeUnixNano, flags: span.flags, severityNumber: spec.severityNumber, severityText: spec.severityText, traceId: span.traceId, spanId: span.spanId, attributes: signalAttributes(attributes, [...IDENTITY_ATTRIBUTES, ...Object.keys(spec.attributes)]) };
};
const decisionName = (v: unknown) => typeof v === "string" && KNOWN_MODELS.includes(v) ? v : modelName(v);
const probability = (v: unknown) => typeof v === "number" && v >= 0 && v <= 1 ? v : null;
const error = (span: Active, code: unknown) => { put(span, { "error.type": pick(code, ERROR_CODES) === "other" ? "_OTHER" : code ?? "_OTHER" }); span.status = { code: 2 }; };
export function recordSpan(entry: Data) {
  try {
    const c = context.getStore(); if (!c?.span) return;
    const o = fields(entry.outcome), choice = fields(entry.chose);
    put(c.span, { "routr.verdict": pick(o.verdict, VERDICTS), "routr.check": pick(o.check, CHECK_RESULTS), "routr.level": pick(choice.level, LEVELS),
      "routr.attempts": o.attempts, "routr.seconds": o.seconds, "routr.causes": Array.isArray(o.causes) ? o.causes.map((v) => pick(v, OUTCOME_CAUSES)) : undefined, "routr.subscription": pick(choice.subscription, subscriptions),
      "routr.effort": pick(choice.effort, EFFORTS), "routr.effort_from": pick(choice.effort_from, ["given", "model id", "config default"]), "routr.advice.id": typeof entry.id === "string" && /^[a-f0-9]{8}$/.test(entry.id) ? entry.id : null });
    // By the launch the row names, exactly; a row without one by its advice, which only one launch may have used.
    if (typeof entry.launch_id === "string" && entry.launch_id) link(c.index!.match({ launch_id: entry.launch_id }));
    else if (typeof entry.id === "string" && /^[a-f0-9]{8}$/.test(entry.id)) link(c.index!.match({ advice_id: entry.id }));
  } catch {} // A trace projection cannot undo a written ledger row.
}
function link(entry: unknown) {
  const c = context.getStore(), v = launchContext(entry); if (!c?.span || !v) return;
  c.span.links ??= [];
  if (!c.span.links.some((l) => l.traceId === v.traceId && l.spanId === v.spanId)) c.span.links.push({ traceId: v.traceId, spanId: v.spanId });
  c.matched.add(v.launch_id);
}
// The id of the launch trace already open in this process, if any: the CLI opens its command's trace before launch()
// runs (routr.ts), so launch takes that id instead of making a second one. Null outside a launch trace.
export const openLaunchId = () => { const c = context.getStore(); return c?.command === "launch" ? c.launchId ?? null : null; };
export function currentLaunch(config: unknown, env = process.env) {
  const c = context.getStore();
  if (c?.span && c.command === "launch") return { launch_id: c.launchId, traceId: c.span.traceId, spanId: c.span.spanId };
  // Off is no sampling decision. Retain an enabled launch's unsampled parent even when a later holder opts in.
  return otelSwitch(config, env).on && parseTraceparent(carriersFrom(env).carriers.TRACEPARENT)?.sampled === false ? { sampled: false } : null;
}
export function linkWorker(worker: { launch?: unknown }) { try { const c = context.getStore(); if (c && traceOf(c.command).links) link(worker.launch); } catch {} }
export function adviceForLaunch(id: unknown) { const c = context.getStore(); if (c?.command === "launch" && typeof id === "string" && /^[a-f0-9]{8}$/.test(id)) c.adviceId = id; }
async function paneFacts(pane: string, run: Run) {
  try { const r = await callHerdr(run, ["pane", "get", pane], 1000); return r.ok ? fields(fields(fields(r.data).result).pane) : null; } catch { return null; }
}
// A pane's conversation, as herdr's agent_session hook last reported it: it can lag or be null.
const paneConversation = (facts?: Data | null) => { const agent = fields(facts?.agent_session); return agent.kind === "id" ? sessionId(agent.value) : null; };
// How long a traced launch waits for a worker's conversation id that its harness has not written yet: herdr's hook in a
// pane, the harness's own record in a terminal (Codex wrote its first message 3 s after a launch's end, 2026-11-20).
// Only a span needs it then, so an untraced launch never waits.
export const SESSION_WAIT_MS = 20000;
export const tracing = () => { try { return Boolean(context.getStore()?.span); } catch { return false; } };
// A pane worker's id: the one launch gave it (Claude Code), or herdr's report of its harness's hook, looked for until it
// comes. An agent a `--pane` rerun adopted kept its own session: only herdr can name it. Kiro has no hook.
async function paneSession(r: Launch & { kind: string }, run: Run, { assigned, facts, sleep = (ms) => new Promise<void>((ok) => setTimeout(ok, ms)), now = () => Date.now() }: Wait) {
  if (assigned) return { session: assigned };
  if (!sessionSource(r.kind)) return { missing: "no_source" };
  for (const until = now() + SESSION_WAIT_MS; ;) {
    const id = paneConversation(facts);
    if (id) return { session: id };
    if (now() >= until) return { missing: "not_found" };
    await sleep(250); facts = await paneFacts(r.pane ?? "", run);
  }
}
// What a worker invocation says of its worker: a headless turn (workerTurn) and an instruction handed to a pane or
// terminal worker (invocation) alike.
const invoked = (w: Worker, backend?: string, launchId?: string | null) => ({ "gen_ai.operation.name": "invoke_agent", "gen_ai.provider.name": HARNESSES[w.kind].otelProvider, "gen_ai.agent.name": w.name,
  "routr.kind": pick(w.kind, subscriptions), "routr.backend": backend, "routr.launch.id": launchId, "routr.model": modelName(w.model), "routr.effort": pick(w.effort, EFFORTS) });
const invocable = (w: Worker) => Object.hasOwn(HARNESSES, w?.kind) && WORKER_NAME.test(w?.name ?? "");
// An instruction routr hands a pane or terminal worker (its task at launch, a message at send) is the command's child
// `invoke_agent {name}`, CLIENT as a headless turn is: it starts when routr hands the instruction over (handingOver) and
// ends with the command's own work, recorded only when the worker took it. A headless worker's holder records its own
// turns instead. The command span carries the lead's conversation; this child carries the worker's (worker-session.ts),
// or `routr.conversation.missing` saying why it cannot, and always the worker's repository and branch.
// Timed on the command's own clock (spanNow), so a wall-clock change mid-command cannot put the child outside it.
export function handingOver() { try { const c = context.getStore(); if (c?.span) c.handover ??= { start: spanNow(c.span), now: () => spanNow(c.span!) }; } catch {} }
function invocation(c: Batch, w: Worker, { backend, launchId, identity, known }: { backend?: string; launchId?: string | null; identity: Data; known?: Session | null }) {
  if (!c?.span || !c.handover || !invocable(w)) return;
  const span = started({ name: `invoke_agent ${w.name}`, kind: 3, traceId: c.span.traceId, spanId: randomBytes(8).toString("hex"), parentSpanId: c.span.spanId, flags: 1, attributes: {} }, c.handover);
  const conversation = sessionId(known?.session);
  put(span, identity); put(span, { ...invoked(w, backend, launchId), "gen_ai.conversation.id": conversation, "routr.conversation.missing": conversation ? null : pick(known?.missing ?? "not_found", MISSING) });
  span.endTimeUnixNano = spanNow(span); c.spans.push(span); c.handover = null;
}
// A message a terminal worker took (send): its worker record names its launch, folder, harness and model; `known` is
// its conversation as send found it.
export function delivered(w: Worker, known?: Session | null) {
  try { const c = context.getStore(); if (c?.span && c.handover) invocation(c, w, { backend: w.backend, launchId: launchContext(w.launch)?.launch_id, identity: traceIdentity(w.cwd).attributes, known }); } catch {}
}
export async function cleanupLink(o: { pane?: string; path?: string; worktree?: string; cwd?: string }, run: Run) {
  try {
    const c = context.getStore(); if (!c?.span || c.command !== "cleanup") return;
    if (o.pane && c.env.HERDR_ENV === "1") {
      const facts = await paneFacts(o.pane, run);
      if (typeof facts?.terminal_id === "string") link(c.index!.match({ pane_id: o.pane, terminal_id: facts.terminal_id }, { activeOnly: true }));
    } else if (o.path) { const path_hash = pathHash(o.path); if (path_hash) link(c.index!.match({ path_hash }, { activeOnly: true })); }
    else if (o.worktree) {
      const identity = traceIdentity(o.cwd);
      if (identity.project_hash) link(c.index!.match({ project_hash: identity.project_hash, repository: identity.attributes["vcs.repository.url.full"] ?? null, branch: o.worktree }, { activeOnly: true }));
    }
  } catch {} // Index or pane observation failure never changes cleanup.
}
// `assigned`: the id a pane launch gave its harness (paneSession); `sleep` and `now` are test seams for its wait.
export async function completeLaunch(r: Launch, run: Run, { rerun = false, backend, adopted = false, assigned = null, sleep, now }: Wait & { rerun?: boolean; backend?: string; adopted?: boolean } = {}) {
  const c = context.getStore(); if (!c?.span || c.command !== "launch") return;
  const identity = traceIdentity(r.cwd), facts = r.pane && r.state !== "planned" ? await paneFacts(r.pane ?? "", run) : null;
  put(c.span, identity.attributes);
  // The task, as the worker took it. The worker's id goes on that child, never on the launch span: the launch runs in the
  // lead's conversation. A terminal launch has already looked for it (its worker's `session`). An adopted pane's agent
  // kept its own model and effort, which launch cannot know (as its history record has it): the child names neither.
  if (r.name && r.kind && r.state === "prompted" && ["pane", "terminal"].includes(backend ?? "")) {
    const worker = { ...r, name: r.name, kind: r.kind };
    const known = backend === "terminal" ? { session: r.worker?.session ?? null, missing: r.worker?.session_missing }
      : await paneSession(worker, run, { assigned: adopted ? null : assigned, facts, sleep, now });
    invocation(c, adopted ? { ...worker, model: null, effort: null } : worker, { backend, launchId: c.launchId, identity: identity.attributes, known });
  }
  const reused = rerun && c.adviceId && facts?.terminal_id ? c.index!.recovery({ advice_id: c.adviceId, pane_id: r.pane, terminal_id: facts.terminal_id }) : null;
  // A recovery rerun is its own launch, with its own id (launch's, as its history record has it whether or not anything is
  // exported), linked to the launch it finishes. Whether it takes the pane over, and whether this launch is indexed,
  // are a launch's identity's rules (launch-identity.ts).
  const finishes = Boolean(reused), tookOver = takesOver({ state: r.state, finishes });
  if (reused) link(reused);
  if (tookOver && reused) c.replaces = reused.launch_id;
  put(c.span, { "routr.kind": pick(r.kind, subscriptions), "routr.backend": backend, "routr.launch.id": c.launchId,
    "gen_ai.agent.name": r.name && WORKER_NAME.test(r.name) ? r.name : null, "routr.model": modelName(r.model), "routr.effort": pick(r.effort, EFFORTS),
    "routr.advice.matched": typeof r.advice?.matches === "boolean" ? r.advice.matches : null, "routr.carriers.forwarded": CARRIERS.filter((n) => r.start?.env?.[n] === "<forwarded>") });
  if (findableByRerun({ state: r.state, started: Boolean(herdrId(r.pane) || r.worker), finishes })) c.entry = { launch_id: c.launchId, advice_id: c.adviceId ?? null, backend, repository: identity.attributes["vcs.repository.url.full"] ?? null,
    project_hash: identity.project_hash ?? null, path_hash: identity.path_hash ?? null, branch: identity.attributes["vcs.ref.head.name"] ?? null,
    pane_id: herdrId(r.pane) ? r.pane : null, terminal_id: typeof facts?.terminal_id === "string" ? facts.terminal_id : null,
    traceId: c.span.traceId, spanId: c.span.spanId, created_at: new Date().toISOString() };
}
export async function decisionSpan<T extends { provider?: string; request_model?: string; response_model?: string; usage?: unknown }>(config: Parameters<typeof decisionTarget>[0], run: () => Promise<T>) {
  let c: Batch | undefined, t: ReturnType<typeof decisionTarget> | undefined, span: Active | null = null;
  const identity = (provider: unknown, model: unknown) => {
    if (!span) return;
    const name = decisionName(model) ?? "other";
    span.name = `classify ${name}`;
    put(span, { "gen_ai.operation.name": "classify", "gen_ai.provider.name": pick(provider, PROVIDER_NAMES), "gen_ai.request.model": name });
  };
  try {
    c = context.getStore();
    if (c?.span) {
      t = decisionTarget(config);
      span = started({ name: "classify", kind: 3, traceId: c.span.traceId, spanId: randomBytes(8).toString("hex"), parentSpanId: c.span.spanId, flags: 1, attributes: { ...c.identity?.attributes } });
      identity(t.provider, t.model);
    }
  } catch { span = null; } // Optional setup cannot skip or repeat the provider call.
  if (!span) return run();
  try {
    const r = await run();
    try {
      identity(r.provider, r.request_model ?? t?.model);
      put(span, { "gen_ai.response.model": r.response_model == null ? null : decisionName(r.response_model) });
      putUsage(span, r.usage);
    } catch {} // Observation cannot replace the provider's reply or its original failure.
    return r;
  } catch (e) { try { identity(fields(e).provider ?? t?.provider, fields(e).model ?? t?.model); error(span, fields(e).code); } catch {} throw e; }
  finally { try { span.endTimeUnixNano = spanNow(span); c?.spans.push(span); } catch {} }
}
const usageState = (row: Served["row"]) => row.signedIn === false || row.sameAs ? "excluded" : "kept" in row && row.kept ? "kept" : row.given ? "given" : row.ageSec != null ? "live" : "unknown";
// Each observation is stamped with its source's time (Served: when the reading was taken, or a window's reset since),
// never with now: a kept reading is not a new one.
function usageObservations({ row, takenAt, windowSince }: Served, observations: Point[]) {
  if (!subscriptions.includes(row?.pool) || usageState(row) !== "live" || !Number.isFinite(row.headroom)) return;
  // Metrics have their own consent, independent of trace sampling.
  for (const w of "windows" in row ? row.windows ?? [] : []) {
    if (!Number.isFinite(w.usedPct)) continue;
    const observation = headroomObservation({ subscription: row.pool, window: w.name, value: Math.min(1, Math.max(0, 1 - w.usedPct / 100)), time: windowSince?.[w.name] ?? takenAt });
    if (observation) observations.push(observation);
  }
}
// `x`: one Served (usage-readings.ts), or a reader's row (a test's bulk reader).
function usageRow(x: Parameters<typeof servedRow>[0], startTimeUnixNano: bigint, endTimeUnixNano: bigint) {
  try {
    const c = context.getStore(), served = servedRow(x), row = served.row; if (!c || !subscriptions.includes(row?.pool)) return;
    c.observed.add(x);
    const state = usageState(row);
    usageObservations(served, c.observations);
    if (!c.span) return;
    const span = { name: `routr usage ${row.pool}`, kind: 1, traceId: c.span.traceId, spanId: randomBytes(8).toString("hex"), parentSpanId: c.span.spanId, flags: 1, startTimeUnixNano, endTimeUnixNano, attributes: { ...c.identity?.attributes } };
    put(span, { "routr.subscription": row.pool, "routr.usage.state": state,
      "routr.usage.source": pick("source" in row ? row.source : null, [...Object.values(SOURCES).map((s) => s.source), "sign-in check", "given by caller", "none", "statusline", "session log"]) });
    // A kept reading recovers a failed refresh; the read operation still produced usable data.
    if (row.failure && row.headroom == null) error(span, row.failure.code);
    if (row.failure) c.logs.push(logRecord(span, "routr.usage.failed", { "error.type": usageFailure(row.failure.code).code, "routr.subscription": row.pool }, endTimeUnixNano));
    c.spans.push(span);
  } catch {} // A failed observation must leave its usage reading usable.
}
// `since`: a spanClock the caller started before a reading of its own (a named fresh read), which then times them all.
export async function usageSpans<T extends Parameters<typeof servedRow>[0]>(run: (observe: (read: () => Promise<T>) => Promise<T>) => Promise<T[]>, { since }: { since?: Clock } = {}) {
  const c = context.getStore();
  if (!c) return run((read) => read());
  const clock = since ?? spanClock();
  const observe: (read: () => Promise<T>) => Promise<T> = since == null ? async (read) => { const at = spanClock(), row = await read(); usageRow(row, at.start, at.now()); return row; } : (read) => read();
  const rows = await run(observe), end = clock.now();
  // Injected bulk readers still cross the projection, while the real reader measures each parallel source itself.
  for (const row of rows) if (!c.observed.has(row)) usageRow(row, clock.start, end);
  return rows;
}
function resultAttributes(command: string, span: Active, r?: Data) {
  if (!r) return;
  const unavailable = Array.isArray(r.unavailable) ? r.unavailable.map(fields) : undefined;
  if (["assessment", "check"].includes(readingOf(command) ?? "")) {
    put(span, { "routr.question_set.version": questionSet(r.question_set), "routr.unavailable": unavailable?.map((u) => pick(u.code, ERROR_CODES)) });
    if (readingOf(command) === "check") {
      for (const key of Object.keys(CHECKS)) put(span, { [`routr.check.${key}`]: probability(fields(fields(r.checks)[key]).p) });
      put(span, { "routr.check.flags": [...Object.entries(CHECKS).filter(([k, v]) => fields(fields(r.checks)[k]).reading === v.flag).map(([k]) => k), ...(typeof r.claimed === "string" && ["partial", "blocked", "unstated"].includes(r.claimed) ? [`verdict_${r.claimed}`] : [])] });
    } else {
      for (const key of Object.keys(FACTS)) put(span, { [`routr.assessment.${key}`]: probability(fields(fields(r.facts)[key]).p) });
      const answers = fields(r.answers), score = fields(answers.level).score, candidates = fields(fields(r.subscriptions).candidates);
      put(span, { "routr.assessment.level": typeof score === "number" && score >= 0 && score <= 2 ? score : null, "routr.assessment.high_blast_radius": probability(answers.high_blast_radius),
        "routr.assessment.work_type": pick(fields(answers.work_type).choice, Object.keys(questions.work_type.criteria)), "routr.candidates": [...list(candidates.first), ...list(candidates.normal), ...list(candidates.fallback)].map((v) => pick(v, subscriptions)) });
    }
  }
  if (command === "usage" && context.getStore()?.explicitLevel) put(span, { "routr.level": pick(r.level, LEVELS) });
  if (traceOf(command).state) put(span, { [`routr.${command}.state`]: pick(r.state ?? (r.ok ? "done" : "failed"), ["planned", "ready", "prompted", "needs_input", "failed", "refused", "none", "finished", "running", "idle", "resumed", "queued", "delivered", "unknown", "stopped", "absent", "listed", "closed", "removed", "done"]) });
  // What a launch could not reach of its team is never why it stopped.
  if (r.ok === false) error(span, r.state === "refused" || r.state === "failed" ? r.state : unavailable?.filter((u) => u.part !== "team").at(-1)?.code);
}
const spanCarriers = (saved: Record<string, string>, span: Active, inherited?: Trace) => {
  const carriers: Record<string, string> = { ...saved, TRACEPARENT: `00-${span.traceId}-${span.spanId}-01` };
  if (!inherited || inherited.traceId !== span.traceId) delete carriers.TRACESTATE;
  return carriers;
};
// The carriers a launch hands the worker `o` names (its launch options): BAGGAGE naming it and its lead (worker-env's
// launchFound), and under a routr launch span, that span as its TRACEPARENT. Without `o` (an existing pane, which gets
// none), the inherited ones as they are.
export function launchCarriers(env: NodeJS.ProcessEnv, o?: { "lead-session"?: string; name?: string }) {
  const found = o ? launchFound(env, { lead: o["lead-session"], name: o.name }) : carriersFrom(env), c = context.getStore();
  if (!c?.span || c.span.name !== "routr launch") return found;
  return { ...found, carriers: spanCarriers(found.carriers, c.span, c.inherited), launchSpan: true };
}
// Headless turn consent: fresh consent per turn; missing launch uses saved-parent sampling, or a root
// without one.
export const WORKER_STATES = Object.freeze(["starting", "working", "waiting", "idle", "failed", "stopped", "no_task"]);
// Read identity only for a generated turn, once per holder: export-off startup performs no git reads.
type WorkerOptions = { env?: NodeJS.ProcessEnv; otel?: Queue; identity?: () => Data };
type Transition = [string, string, bigint];
export function workerTracing(worker: Worker, options: WorkerOptions = {}) {
  let identity: Data | undefined;
  const getIdentity = () => (identity ??= traceIdentity(worker.cwd).attributes);
  return (number: number) => workerTurn(worker, number, { ...options, identity: getIdentity });
}
export function workerTurn(worker: Worker, number: number, { env = process.env, otel = {}, identity }: WorkerOptions = {}) {
  const saved = savedCarriers(worker.carriers).carriers;
  let span: Active | undefined, session: ReturnType<typeof otelSession> | undefined, inherited: Trace = null;
  try {
    const launch = launchContext(worker.launch); inherited = parseTraceparent(saved.TRACEPARENT);
    session = otelSession(loadConfig(otel.configPath).config, env, otel);
    if (session.on && (launch || !Object.hasOwn(worker, "launch")) && inherited?.sampled !== false && invocable(worker)) {
      const parent = launch ?? inherited;
      span = started({ name: `invoke_agent ${worker.name}`, kind: 3, traceId: parent?.traceId ?? randomBytes(16).toString("hex"), spanId: randomBytes(8).toString("hex"), ...(parent ? { parentSpanId: parent.spanId } : {}),
        flags: 1, attributes: {} });
      put(span, identity ? identity() : traceIdentity(worker.cwd).attributes);
      put(span, { ...invoked(worker, "headless", launch?.launch_id), "routr.turn": number });
    }
  } catch {} // Missing context, malformed state or optional observation cannot change a turn.
  let ended = false;
  const transitions: Transition[] = [], queueLogs = (events: Transition[]) => { if (events.length && span) session?.queue("logs", encodeLogs(events.map(([from, to, timeUnixNano]) => logRecord(span!, "routr.worker.state", {
    "routr.worker.state.from": from, "routr.worker.state.to": to }, timeUnixNano)), { schemaUrl: SCHEMA_URL, attributeTypes: OTEL_ATTRIBUTES })); };
  return {
    generated: Boolean(span),
    carriers: span ? spanCarriers(saved, span, inherited) : saved,
    state(from: string, to: string) {
      try {
        if (!span || from === to || !WORKER_STATES.includes(from) || !WORKER_STATES.includes(to)) return;
        const event: Transition = [from, to, spanNow(span)];
        if (ended) queueLogs([event]); else transitions.push(event);
      } catch {} // A lifecycle observation cannot interrupt the holder's state write.
    },
    end(outcome: string, messages: number, conversation?: unknown, usage?: unknown) {
      if (ended) return; ended = true;
      try {
        if (!span) return;
        // Its harness names its session in its own stream; a turn that ended before it did says so.
        const id = typeof conversation === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(conversation) ? conversation : null;
        put(span, { "routr.turn.outcome": pick(outcome, ["finished", "failed", "not_started", "no_finish", "stopped"]), "routr.turn.messages": messages,
          "gen_ai.conversation.id": id, "routr.conversation.missing": id ? null : "not_found" });
        putUsage(span, usage);
        if (outcome !== "finished") error(span, outcome);
        span.endTimeUnixNano = spanNow(span);
        if (finished(span)) session?.queue("traces", encodeTraces([span], { schemaUrl: SCHEMA_URL, attributeTypes: TRACE_ATTRIBUTES }));
        queueLogs(transitions);
      } catch {} // Disk, consent or encoder failure never fails, delays or retries a worker turn.
    },
  };
}
function thenable(value: unknown): value is PromiseLike<unknown> {
  return value != null && (typeof value === "object" || typeof value === "function") && "then" in value && typeof value.then === "function";
}

// With tracing off the callback result passes through. With tracing on, a thenable
// becomes a native promise, so callers cannot rely on a subclass or custom methods.
type Traced<T> = T extends PromiseLike<unknown> ? T | Promise<Awaited<T>> : T;
export function commandTrace<T>(command: string, setup: Setup | (() => Setup) | undefined, run: () => T): Traced<T>;
export function commandTrace<T>(command: string, setup: Setup | (() => Setup) = {}, run: () => T): T | Promise<unknown> {
  if (context.getStore()) return run(); // Internal cleanup of an unstarted launch belongs to that launch.
  let session: ReturnType<typeof otelSession> | undefined, span: Active | undefined, pending: Batch | undefined;
  try {
    const { config, env = process.env, otel = {}, lead, explicitLevel, cwd, launchId } = typeof setup === "function" ? setup() : setup;
    session = otelSession(config, env, otel);
    const inherited = parseTraceparent(carriersFrom(env).carriers.TRACEPARENT);
    if (session.on) pending = { observations: [], observed: new Set(), matched: new Set(), spans: [], logs: [], env, command };
    if (pending && inherited?.sampled !== false) {
      span = started({ name: `routr ${command}`, kind: 1, traceId: inherited?.traceId ?? randomBytes(16).toString("hex"), spanId: randomBytes(8).toString("hex"),
        ...(inherited ? { parentSpanId: inherited.spanId } : {}), flags: 1, attributes: {} });
      // The command runs in the lead's conversation; a worker's is on the invocation it starts (invocation).
      const id = leadSession(env, lead); if (id && traceOf(command).lead) put(span, { "gen_ai.conversation.id": id });
      const identity = traceIdentity(cwd); put(span, identity.attributes);
      // A launch's id (launch-identity.ts). The CLI opens a launch's trace before launch runs (routr.ts), so the id is
      // made here, and launch takes it (openLaunchId): one id in its answer, history, worker record, span and index.
      pending = { ...pending, span, spans: [span], logs: [], inherited, env, explicitLevel, identity, command, index: new LaunchIndex({ home: otel.home }), launchId: launchId ?? (command === "launch" ? newLaunchId() : null), matched: new Set(), observed: new Set() };
    }
  } catch {} // Setup is optional too: a bad config or identity lookup cannot refuse a command.
  if (!pending || !session) return run();
  const batch = pending, exporter = session;
  const finish = <R>(result: R, failed = false) => {
    try {
      const output = failed ? undefined : batch.output ?? (result ? fields(result) : undefined);
      if (span) {
        if (failed) error(span, "failed");
        else resultAttributes(command, span, output);
        span.endTimeUnixNano = spanNow(span);
        if (batch.inputCode) batch.logs.push(logRecord(span, "routr.needs_input", { "routr.needs_input.why": batch.inputCode }));
        for (const text of list(output?.warnings)) {
          if (typeof text !== "string") continue;
          const code = warningCode(text); if (code) batch.logs.push(logRecord(span, "routr.warning", { "routr.warning.code": code }));
        }
        const queued = exporter.queue("traces", encodeTraces(batch.spans.filter(finished), { schemaUrl: SCHEMA_URL, attributeTypes: TRACE_ATTRIBUTES }));
        if (batch.logs.length) exporter.queue("logs", encodeLogs(batch.logs, { schemaUrl: SCHEMA_URL, attributeTypes: OTEL_ATTRIBUTES }));
        // A recovery rerun takes over its pane from the launch it finishes: that entry ends, and the rerun's own is the
        // one cleanup and its record find.
        if (queued && batch.entry) { batch.index!.sweep(); if (batch.replaces) batch.index!.finish(batch.replaces); batch.index!.add(batch.entry); }
        if (queued && command === "cleanup" && typeof output?.state === "string" && ["removed", "closed", "absent"].includes(output.state)) for (const id of batch.matched) batch.index!.finish(id);
      }
    } catch {} // A malformed record, full disk or revoked consent never changes a command result.
    for (const observation of batch.observations) exporter.queue("metrics", observation);
    return result;
  };
  return context.run(batch, () => {
    try {
      const result = run();
      if (thenable(result)) return Promise.resolve(result).then(finish, (e: unknown) => { finish(undefined, true); throw e; });
      finish(result);
      return result;
    } catch (e) { finish(undefined, true); throw e; }
  });
}
