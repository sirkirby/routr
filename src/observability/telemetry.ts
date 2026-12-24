// Telemetry: OFF unless the person turns it on (docs/telemetry.md). When on, once a day routr sends its maintainers the
// ledger rows written since the last send, so its questions are tuned on real work instead of the maintainers' own.
// A row is what `routr share` writes to a file you can read: what routr read from each brief (probabilities, level),
// the decision model and its provider, what was chosen (subscription, model, effort, level), and how it turned out. Never the brief or any
// other text, notes, project names, paths, ids of the ledger, hashes of briefs, or usage numbers. Every field is built
// below from an exact list or a narrow shape; the endpoint refuses long strings as a backstop (routr-lab/service).
// On with `routr telemetry on` (setup asks a person once, default no). Kept off by ROUTR_TELEMETRY=0, DO_NOT_TRACK=1, CI,
// for every send, `routr telemetry send` included.
// Sending happens only in the detached daily job (update.ts) or on an explicit command: never inside advice.
import { pick, shaped, modelName as model, EFFORTS, questionSet, VERDICTS, CHECK_RESULTS } from "./shaped.ts";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { CONFIG_PATH, isSettings } from "../setup/config.ts";
import { accountName, HARNESSES } from "../harnesses/harnesses.ts";
import { decisionOf, isJudged, LEDGER_PATH, ownLines, read } from "../ledger/ledger.ts";
import { KNOWN_MODELS, PROVIDER_NAMES } from "../advice/providers.ts";
import { FACTS, questions } from "../advice/questions.ts";
import { guardActive, ensureParent, underGuard, tryHoldFileLock, lockIsStale, TELEMETRY_LOG, UPDATE_LOCK, UPDATE_STAMP, writeJsonAtomic } from "../platform/state-files.ts";
import { standalone } from "../platform/processes.ts";
import { ROUTR_VERSION } from "../platform/version.ts";

export const ENDPOINT = process.env.ROUTR_TELEMETRY_URL || "https://telemetry.routr.build";
const STATE = (ledger = LEDGER_PATH()) => join(dirname(ledger), "telemetry.json"); // beside the ledger: { install_id, sent_through }
const OS = `${process.platform}-${process.arch}`;
import type { Row } from "../ledger/ledger.ts";
import { fields } from "../platform/fields.ts";
type Settings = { telemetry?: boolean } | null | undefined;
type State = { settings_id?: string; consent_id?: string; install_id?: string; opted_in_at?: string | null; sent_through?: string; started?: string };
type Data = Record<string, unknown>;
type Shareable = Row & { chose: Data; advised: Data; outcome: Data };
const settingsId = (path: string) => createHash("sha256").update(resolve(path)).digest("hex");
const applies = (s: State, path: string) => s.settings_id === undefined || s.settings_id === settingsId(path);
const off = (v: unknown) => /^(0|false|off|no)$/i.test(String(v ?? "").trim());

// What keeps telemetry off whatever the config says.
export const envOff = (env = process.env) => (env.CI ? "running in CI" : env.DO_NOT_TRACK && !off(env.DO_NOT_TRACK) ? "DO_NOT_TRACK is set"
  : off(env.ROUTR_TELEMETRY ?? "1") ? "ROUTR_TELEMETRY is off" : null);

// On only when the config says true AND `routr telemetry on` recorded the person's yes (opted_in_at). A `true` left by
// 0.1.21, whose setup prompt defaulted to yes, is not a yes.
export function telemetryStatus(config: Settings, env = process.env, st: State & { withdrawalPending?: boolean } = telemetryState(), path = CONFIG_PATH()) {
  const why = envOff(env) ?? (config?.telemetry !== true ? "not turned on (the default): routr telemetry on"
    : !applies(st, path) ? "sharing was enabled with another settings file"
    : !st.opted_in_at ? "turned on before sharing became opt-in: run routr telemetry on to confirm" : null);
  // A timed-out withdrawal blocks future batches, but the sender already
  // inside the guard may still start its request. The job log can be unwritable.
  if (why && st.withdrawalPending) {
    return { on: false, why_off: "Telemetry withdrawal pending. An earlier request may still start. Check routr telemetry status again." };
  }
  return { on: !why, why_off: why };
}

const DAY = 24 * 60 * 60 * 1000;
export function lastTelemetrySend() {
  try {
    const s = JSON.parse(readFileSync(TELEMETRY_LOG(), "utf8"));
    if (!s || !Number.isFinite(Date.parse(s.at)) || typeof s.ok !== "boolean" || !Number.isInteger(s.sent) || s.sent < 0) return null;
    return { at: s.at, ok: s.ok, sent: s.sent, refused: s.refused ?? null, error: s.error ?? null };
  } catch { return null; }
}

// The commands that may start the daily job, in the order `telemetry status` has always named them: the command table's
// `autoUpdate` entries (a test holds them equal). `telemetry status` is not one of them.
export const DAILY_STARTERS = ["subagent", "dispatch", "check", "record", "assess", "share", "doctor", "usage"];
// Whether the daily send can run here, and whether its last run left a result: one judgement, which `telemetry status`
// and doctor both show. The job stamps first and logs its send after it, so a stamp newer than the last logged send,
// with no live owner of the lock, is a run that stopped before it could say how the send went.
export function dailyTelemetrySend(config: Settings, env = process.env, isStandalone = standalone(), nowMs = Date.now()) {
  const st = telemetryStatus(config, env);
  const why = !isStandalone ? "running from source: the daily job never runs here; use routr telemetry send" : !st.on ? `telemetry off: ${st.why_off}` : null;
  if (why) return { can_run: false, why_not: why };
  let stamp = NaN, running = false;
  try { stamp = statSync(UPDATE_STAMP()).mtimeMs; } catch {}
  try { running = !lockIsStale(UPDATE_LOCK()); } catch {}
  const last = lastTelemetrySend(), consented = Date.parse(state().opted_in_at ?? "");
  const lost = Number.isFinite(stamp) && !running && !(stamp < consented) && !(Date.parse(last?.at ?? "") >= stamp);
  return { can_run: true, why_not: null, running,
    last_run: Number.isFinite(stamp) ? new Date(stamp).toISOString() : null,
    problem: lost ? "the last daily run recorded no send: it stopped before sending, or could not start the send" : null,
    next_run: Number.isFinite(stamp) && stamp + DAY > nowMs ? new Date(stamp + DAY).toISOString() : "now",
    started_by: `the first of these commands after next_run: ${DAILY_STARTERS.join(", ")}` };
}
// Hours between an ISO time and now, for a person to read at a glance.
export const hoursAgo = (iso: string | null | undefined, nowMs = Date.now()) => { const t = Date.parse(iso ?? ""); return Number.isFinite(t) ? Math.max(0, Math.round((nowMs - t) / 3600000)) : null; };

// Normalize UTC instants for ordering only. A row key always uses the original ledger text.
function timestamp(value: unknown) {
  if (typeof value !== "string") return;
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d+))?(?:Z|\+00:00)$/.exec(value);
  if (!match) return;
  const fraction = (match[2] ?? "").padEnd(3, "0");
  const iso = `${match[1]}.${fraction.slice(0, 3)}Z`;
  return Number.isFinite(Date.parse(iso)) && new Date(iso).toISOString() === iso ? iso.slice(0, -1) + fraction.slice(3).replace(/0+$/, "") + "Z" : undefined;
}

// Compare fractions without the final Z, which would sort a shorter fraction last.
const later = (a: string, b: string) => a.slice(0, -1) > b.slice(0, -1);

function afterMark(ledger: string, mark: string) {
  return telemetryEntries(read(ledger)).flatMap((entry) => {
    const ts = timestamp(entry.ts);
    return ts && later(ts, mark) ? [{ entry, ts }] : [];
  });
}

// How many ledger rows the next send would carry: only rows after the mark (`telemetry on` sets it to that moment).
export function pendingCount(ledger = LEDGER_PATH()) {
  const mark = state(ledger).sent_through;
  if (!mark) return 0; // not turned on yet: turning it on starts from that moment
  return afterMark(ledger, mark).length;
}

// A hand edit and a missing setting mean off. A transient read failure blocks
// this request without changing what the person chose.
function settingAt(path: string) {
  try { return fields(JSON.parse(readFileSync(path, "utf8"))).telemetry === true; }
  catch (e) { return e instanceof SyntaxError || fields(e).code === "ENOENT" ? false : undefined; }
}

// A busy state writer can still save its snapshot. A withdrawal for precisely the
// observed opt-in survives that write and cannot revoke a later opt-in.
const withdrawal = (ledger: string | undefined, consent: string) =>
  STATE(ledger) + ".off-" + createHash("sha256").update(consent).digest("hex").slice(0, 32);

function withdrawn(ledger: string | undefined, consent: string) {
  try { statSync(withdrawal(ledger, consent)); return true; }
  catch (e) { return fields(e).code !== "ENOENT"; }
}

// The daily job calls this when the config does not say true: a yes given before a hand edit to false is withdrawn, so
// a later hand edit back to true cannot send the rows recorded in between.
export function forgetConsentUnlessOn(config: Settings, ledger?: string, seen = state(ledger), path = CONFIG_PATH()) {
  if (config?.telemetry === true) return;
  if (ledger === undefined && !applies(seen, path)) return;
  return retire(seen, ledger);
}

function retire(seen: State, ledger?: string) {
  const id = seen.consent_id ?? seen.opted_in_at;
  if (!id || !seen.opted_in_at) return;
  try {
    withStateLock(ledger, (s) => {
      if (seen.opted_in_at === s.opted_in_at && seen.consent_id === s.consent_id) withdraw(s, ledger);
    });
  } catch {
    try {
      // A sender can hold the state lock here. Serialize this independent marker
      // with its last consent read and POST initiation, never with network I/O.
      const publish = () => {
        writeJsonAtomic(withdrawal(ledger, id), true, { preserveOnError: true });
        return true;
      };
      // If a paused request outlasts the guard wait, leave the withdrawal for
      // the sender's final check and every subsequent request of this opt-in.
      if (!underGuard(STATE(ledger) + ".send", publish, { wait: true })) { publish(); return "pending"; }
    }
    catch { return "pending"; } // Unwritable state must not also suppress the detached update check.
  }
}

// Derive the warning from this ledger at read time. Never write it to the state file.
export function telemetryState(ledger?: string) {
  const s = state(ledger);
  return { ...s, withdrawalPending: s.opted_in_at === null && !!s.sent_through && guardActive(STATE(ledger) + ".send") };
}

function state(ledger?: string): State {
  try {
    const raw = fields(JSON.parse(readFileSync(STATE(ledger), "utf8")));
    const text = (k: string) => typeof raw[k] === "string" ? raw[k] : undefined;
    // The writer uses UTC ISO strings. A broken timestamp must never mean "send all", and
    // even a valid one (including one left by --all) cannot predate the latest consent.
    const parsed = timestamp(raw.opted_in_at), mark = timestamp(raw.sent_through);
    // Consent always includes milliseconds. Padding a truncated value could move it earlier.
    const consent = parsed?.length === 24 && parsed === raw.opted_in_at ? parsed : undefined;
    return { ...raw, settings_id: text("settings_id"), consent_id: text("consent_id"), install_id: text("install_id"), started: timestamp(raw.started),
      sent_through: consent && (!mark || later(consent, mark)) ? consent : mark,
      opted_in_at: raw.opted_in_at === null || (consent && withdrawn(ledger, text("consent_id") ?? consent)) ? null : consent };
  } catch { return {}; }
}
// Written whole: a reader (the daily send, telemetry status) never sees it half written.
function saveState(s: State, ledger?: string) { writeJsonAtomic(STATE(ledger), s, { preserveOnError: true }); } // never missing for a moment: consent and install id live here
// A random id made on this machine, so rows from one install can be grouped. It is not derived from anything about you.
export function installId(ledger?: string, { create = true } = {}) {
  const existing = state(ledger).install_id;
  if (existing || !create) return existing ?? null;
  return withStateLock(ledger, (s) => {
    if (s.install_id) return s.install_id;
    const id = randomUUID();
    saveState({ ...s, install_id: id }, ledger);
    return id;
  });
}

// Hold this only for synchronous reads and writes. An in-flight request never blocks opting out.
function withStateLock<T>(ledger: string | undefined, act: (current: State) => T): T {
  const file = STATE(ledger) + ".lock";
  ensureParent(file);
  const lock = tryHoldFileLock(file, lockIsStale);
  if (!lock) throw new Error(`telemetry state is busy or unwritable at ${file}. Check folder permissions or retry after the other command finishes.`);
  try { return act(state(ledger)); } finally { lock.release(); }
}

function withdraw(s: State, ledger?: string) {
  saveState({ ...s, opted_in_at: null, consent_id: undefined, settings_id: undefined }, ledger);
}

// Every string a lead can type into the ledger (`record --model/--effort/...`, a report's SUBAGENTS line) is cut down
// here, before it can leave the machine, to an exact list or a narrow shape; anything else becomes "other". No shape
// admits a path, URL, email, or token: no "/", "~", "@", "_" or spaces, and no long unbroken run of letters and digits.
const LEVELS3 = ["basic", "standard", "strong"];
const WORK_TYPES = Object.keys(questions.work_type.criteria);
const SUBSCRIPTIONS = Object.keys(HARNESSES);                            // a harness's name; an extra account is sent as its harness's
const jevVersion = shaped(/^jev-\d+(\.\d+){0,3}$/);
// A decision model is one routr offers (providers.ts), or a Jev version the maintainers tried; anything else is "other".
const decisionModel = (v: unknown) => (v == null || v === "" ? null : typeof v === "string" && KNOWN_MODELS.includes(v) ? v : jevVersion(v));
export { EFFORTS } from "./shaped.ts";
// A model name is the one field no list can check (routr holds no model knowledge, and reading the harnesses' lists
// would mean running them in the background). It must LOOK like one; a slug an agent passes as a model is sent as
// written, and docs/telemetry.md says so.
// Older reports put effort, counts or display labels in the subagent model slot. Map only
// reviewed labels to constants. Never take an arbitrary word from a sentence or path.
const historicalLabels = new Map<string, string | null>([
  ["gpt-6-sol high", "gpt-6-sol"], ["gpt-6-sol medium", "gpt-6-sol"],
  ["gpt-6-sol/high", "gpt-6-sol"], ["gpt-6-sol, high", "gpt-6-sol"],
  ["gpt-6.1-sol high", "gpt-6.1-sol"], ["gpt-6.1-sol, high reasoning", "gpt-6.1-sol"],
  ["GPT-6.2 Astra", "gpt-6.2-astra"], ["Claude Haiku 4.5, low effort.", "claude-haiku-4-5"],
  ["sonnet/high", "sonnet"], ["sonnet/low", "sonnet"], ["sonnet (6 subagents)", "sonnet"],
  ["inherited Codex", null], // no model identified
]);
function subagentModel(value: unknown) {
  if (value == null) return null;
  if (typeof value !== "string") return "other";
  if (historicalLabels.has(value)) return historicalLabels.get(value) ?? null;
  // Two older formats ran the next subtask onto the same line. Only the first label belongs here.
  if (/^(?:GPT-6 Sol\/high|gpt-6-sol → high); [^;→]+ → (?:basic|standard|strong) → (?:GPT-6 Sol\/high|gpt-6-sol)$/.test(value)) return "gpt-6-sol";
  return model(value);
}
// A historical verdict, distinct from both the check result and a current "done" judgement.
const telemetryVerdicts = [...VERDICTS, "pass"];
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

// Pure: ledger entries → the rows sent, field by field. A line that is not a ledger row is skipped, never sent.
function telemetryEntries(rows: Row[]) {
  const entries = ownLines(rows); // never a line the join left out (a row under a run's id that is another launch's)
  // Older versions already shared each recorded line, including revisions. Keep their keys and order. For runs
  // opened by launch only the latest judgement is shareable, as record wrote that line: a closing line written
  // afterwards (which can change the count a joined reader sees) changes nothing sent under that row's key.
  const launched = new Set(entries.filter((e) => e?.observed?.launched_at && typeof e.run_id === "string").map((e) => e.run_id));
  const observed = (e: Row) => launched.has(e?.run_id);
  const shareable = (row?: Row): row is Shareable => !!row?.advised && !!row.chose && isJudged(row);
  const runs = new Map<string | undefined, Row>();
  for (const e of entries) if (observed(e) && isJudged(e)) runs.set(e.run_id, e);
  return entries.flatMap((e) => {
    if (!observed(e)) return shareable(e) ? [e] : [];
    const run = runs.get(e.run_id);
    runs.delete(e.run_id);
    return shareable(run) ? [run] : [];
  });
}

export function telemetryRows(entries: Row[], install: string) { return telemetryEntries(entries).map((e) => telemetryRow(e, install)); }

function telemetryRow(e: Shareable, install: string) {
  const a = e.advised;
  return {
    row_key: createHash("sha256").update(`${install}|${e.ts}|${e.id}`).digest("hex").slice(0, 32),
    v: 3, day: /^\d{4}-\d{2}-\d{2}/.test(String(e.ts)) ? String(e.ts).slice(0, 10) : null,
    mode: pick(e.mode, ["subagent", "dispatch"]), question_set: questionSet(e.question_set),
    provider: pick(decisionOf(e).provider, PROVIDER_NAMES), decision_model: decisionModel(decisionOf(e).decision_model), brief_chars: num(e.brief_chars),
    advised: { level: pick(a.level, LEVELS3), sure: !!a.sure, between: Array.isArray(a.between) ? a.between.map((l) => pick(l, LEVELS3)) : null,
      work_type: pick(a.work_type, WORK_TYPES), high_risk: !!a.high_risk, fallback: !!a.fallback,
      facts: Object.fromEntries(Object.entries(a.facts ?? {}).filter(([k, p]) => k in FACTS && Number.isFinite(p))) },
    chose: { subscription: pick(accountName(e.chose.subscription)?.harness ?? e.chose.subscription, SUBSCRIPTIONS), model: model(e.chose.model), effort: pick(e.chose.effort, EFFORTS), level: pick(e.chose.level, LEVELS3) },
    outcome: { verdict: pick(e.outcome.verdict, telemetryVerdicts), check: pick(e.outcome.check, CHECK_RESULTS),
      attempts: num(e.outcome.attempts) ?? 1, seconds: num(e.outcome.seconds) },
    subagents: (e.subagents ?? []).slice(0, 20).map((x) => ({ advised: pick(x?.advised, LEVELS3), model: subagentModel(x?.model) })),
  };
}

// Sends the rows written since the last successful send; the caller checks telemetryStatus first. `telemetry on` sets
// the mark to that moment, so only rows recorded after the person's yes go; `--all` (a person's explicit choice) adds
// the rows before it. A missing mark starts at consent. Batches are cut by size, far below the endpoint's limit, and the mark moves only on success.
const BATCH_BYTES = 200 * 1024;
export async function sendRows({ ledger = LEDGER_PATH(), configPath = CONFIG_PATH(), fetchFn = fetch, timeoutMs = 15000, all = false, now = new Date().toISOString() } = {}) {
  const s = state(ledger), consent = s.opted_in_at;
  const stopped = (sent: number) => ({ ok: false, sent, error: "could not confirm telemetry consent. Check routr telemetry status and retry if sharing is on." });
  // Older opt-ins have only a timestamp. Every new opt-in also has a local id, even at the same time.
  // Called under the state lock. Only an explicit true keeps this opt-in, even
  // if a later settings edit changes the switch back without a new opt-in.
  const current = (cur: State) => {
    if (!applies(cur, configPath)) return false;
    const setting = settingAt(configPath);
    if (setting === false) withdraw(cur, ledger);
    return setting === true && cur.opted_in_at === consent && cur.consent_id === s.consent_id;
  };
  if (!consent || !withStateLock(ledger, current)) return stopped(0);
  const install = installId(ledger)!;
  const from = all ? "" : s.sent_through ?? now;
  // Oldest first, so a failed batch never holds a row older than the mark an earlier batch moved.
  const fresh = afterMark(ledger, from).sort((x, y) => x.ts === y.ts ? 0 : later(x.ts, y.ts) ? 1 : -1);
  const rows = fresh.map(({ entry, ts }) => ({ r: telemetryRow(entry, install), ts }));
  if (!rows.length) return { ok: true, sent: 0 };
  let sent = 0, refused = 0;
  for (let i = 0; i < rows.length; ) {
    const batch = [];
    for (let size = 0; i < rows.length && batch.length < 500 && size + JSON.stringify(rows[i].r).length < BATCH_BYTES; i++) { batch.push(rows[i]); size += JSON.stringify(rows[i].r).length + 1; }
    if (!batch.length) { i++; refused++; continue; } // one row larger than a whole batch: cannot happen after telemetryRows, never blocks the rest
    // Start the POST before an opt-out can complete, but release the lock before waiting.
    const body = JSON.stringify({ install_id: install, version: ROUTR_VERSION, os: OS, rows: batch.map((b) => b.r) });
    let checkedExit = false;
    try {
      const request = withStateLock(ledger, () => {
        let started: Promise<Response> | undefined;
        const checked = underGuard(STATE(ledger) + ".send", () => {
          if (!current(state(ledger)) || withdrawn(ledger, s.consent_id ?? consent)) return false;
          started = fetchFn(`${ENDPOINT}/v1/rows`, {
            method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(timeoutMs),
          });
          return true;
        });
        return checked ? started : undefined;
      });
      if (!request) return stopped(sent);
      const res = await request;
      if (!res.ok) return { ok: false, sent, refused, error: `endpoint answered ${res.status}` };
      try { refused += (await res.json()).refused ?? 0; } catch {}
      sent += batch.length;
      // A timestamp split across batches stays pending until its final batch succeeds.
      // Replaying the earlier part is harmless because the endpoint deduplicates by row_key.
      const through = batch.findLast((b) => b.ts !== rows[i]?.ts)?.ts;
      const accepted = withStateLock(ledger, (cur) => {
        if (!current(cur)) return false;
        if (through && later(through, cur.sent_through ?? "")) saveState({ ...cur, sent_through: through }, ledger);
        return true;
      });
      checkedExit = true;
      if (!accepted) return stopped(sent);
    } finally {
      if (!checkedExit) {
        const observed = state(ledger);
        if (applies(observed, configPath) && settingAt(configPath) === false) retire(observed, ledger);
      }
    }
  }
  return { ok: true, sent, ...(refused ? { refused } : {}) };
}

// `routr feedback "<text>"`: the one thing sent that is free text, because the person wrote it to send it.
export async function sendFeedback(text: string, { fetchFn = fetch, ledger }: { fetchFn?: typeof fetch; ledger?: string } = {}) {
  const t = String(text ?? "").trim();
  if (!t) return { ok: false, error: 'nothing to send: routr feedback "what worked, what did not"' };
  if (t.length > 4000) return { ok: false, error: `too long (${t.length} characters; 4000 at most)` };
  try {
    const res = await fetchFn(`${ENDPOINT}/v1/feedback`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ install_id: installId(ledger), version: ROUTR_VERSION, os: OS, text: t }), signal: AbortSignal.timeout(15000) });
    return res.ok ? { ok: true, note: "sent. Thank you." } : { ok: false, error: `endpoint answered ${res.status}` };
  } catch (e) { return { ok: false, error: String(fields(e).message ?? e).slice(0, 160) }; }
}

// `routr telemetry on|off`: the one config key this writes (everything else in the file is kept as it is), plus the
// person's yes in the state file. Turning it on starts the send mark NOW: nothing recorded while it was off, or before,
// is ever sent by the daily job.
export function setTelemetry(on: boolean, path = CONFIG_PATH(), { ledger, now = new Date().toISOString() }: { ledger?: string; now?: string } = {}) {
  try {
    return withStateLock(ledger, (s) => {
      let config: unknown = {};
      if (existsSync(path)) { try { config = JSON.parse(readFileSync(path, "utf8")); } catch { return { ok: false, error: `${path} is not valid JSON; fix it first` }; } }
      // As setup refuses one: a list took the key and kept nothing, with the switch said to be on.
      if (!isSettings(config)) return { ok: false, error: `${path} holds no settings object; fix it first` };
      // Retire any old opt-in before enabling the setting. If either later write fails,
      // a previous date cannot authorize a send on the newly enabled config.
      if (!on || s.opted_in_at) withdraw(s, ledger);
      config.telemetry = on;
      // As setup writes it: whole, so another command never reads it half written, and never missing for a moment.
      writeJsonAtomic(path, config, { indent: 2, preserveOnError: true, userFile: true });
      if (on) saveState({ ...s, settings_id: settingsId(path), consent_id: randomUUID(), opted_in_at: now, started: now, sent_through: now }, ledger);
      return { ok: true, telemetry: on ? "on" : "off", config: path };
    });
  } catch (e) { return { ok: false, error: String(fields(e).message ?? e).slice(0, 160) }; }
}

export const NOTICE = "routr can share anonymous outcomes with its maintainers once a day to help tune its questions: what it read from each brief, what was chosen, how it went. Never your briefs or any text. It is off unless you turn it on. Details: https://github.com/sirkirby/routr/blob/main/docs/telemetry.md";

export function telemetryCommand(args: string[], config: Settings, configPath?: string) {
  const sub = args[0] ?? "status";
  if (sub === "on" || sub === "off") {
    const r = setTelemetry(sub === "on", configPath);
    const blocked = envOff();
    return r.ok && sub === "on" && blocked ? { ...r, telemetry: "off", why_off: blocked, note: `set to on, but it stays off while ${blocked}` } : r;
  }
  const s = telemetryState(), st = telemetryStatus(config, process.env, s, configPath);
  return { ok: true, telemetry: st.on ? "on" : "off", ...(st.why_off ? { why_off: st.why_off } : {}), endpoint: ENDPOINT, install_id: s.install_id ?? null, last_sent_through: s.sent_through ?? null,
    last_send: lastTelemetrySend(), daily_send: dailyTelemetrySend(config), what: NOTICE };
}
