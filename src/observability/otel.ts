// The OTLP boundary: consent, encoding, queue and detached delivery. Separate from anonymous outcome telemetry.
import { SCHEMA_URL, SUBSCRIPTIONS, USAGE_WINDOWS, signalAttributes } from "./otel-schema.ts";
export { USAGE_WINDOWS } from "./otel-schema.ts";
import { LaunchIndex } from "../launch/launch-index.ts";
import { otelSwitch } from "./otel-settings.ts";
export { otelEndpoint, otelSwitch } from "./otel-settings.ts";
import { request as httpRequest, validateHeaderName } from "node:http";
import { request as httpsRequest } from "node:https";
import { readSecretsFile } from "../advice/systemone.ts";
import { SECRETS_FILE } from "../advice/providers.ts";
import { CONFIG_PATH } from "../setup/config.ts";
import { currentHarnessId } from "../harnesses/harness-ids.ts";
import { existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { CACHE_DIR, home as userHome, lockActive, lockIsStale, lockOwned, olderThan, releaseFileLock, STATE_DIR, takeLock, UNINSTALL_LOCK, writeJsonAtomic } from "../platform/state-files.ts";
import { spawnSelf } from "../platform/processes.ts";
import { ROUTR_VERSION } from "../platform/version.ts";

const RESERVED_HEADERS = new Set(["content-type", "content-length", "host", "transfer-encoding", "connection", "accept-encoding", "content-encoding", "te", "upgrade", "expect", "trailer", "keep-alive"]);
// Only RFC3986's unreserved bytes survive storage, including in names. Quote stripping cannot alter a secret.
import { fields } from "../platform/fields.ts";
type Data = Record<string, unknown>;
type Strings = Record<string, string>;
type Time = bigint | number | string;
type Point = { time: number; value: number; subscription: string; window: string };
type Identity = { traceId: string; spanId: string; flags?: number; traceState?: string; attributes?: Data };
export type Span = Identity & { name: string; kind?: number; parentSpanId?: string; startTimeUnixNano: Time; endTimeUnixNano: Time;
  events?: { name: string; timeUnixNano: Time; attributes?: Data }[]; links?: Identity[]; status?: { code: number; message?: string } };
export type Log = Identity & { timeUnixNano: Time; observedTimeUnixNano?: Time; eventName: string; severityNumber: number; severityText: string };
type Encoding = { resource?: object; scope?: { name?: string; version?: string; attributes?: Data }; schemaUrl?: string; attributeTypes?: Strings };
type Signal = "metrics" | "traces" | "logs";
type Queue = { home?: string; configPath?: string; spawn?: typeof spawnSelf; write?: typeof writeJsonAtomic; capBytes?: number; now?: () => number };
type Sender = Queue & { env?: NodeJS.ProcessEnv; timeoutMs?: number; release?: (path: string) => void; stat?: typeof lstatSync;
  random?: () => number; monotonic?: () => number; began?: number; beganWall?: number; sweepOnly?: boolean };
type State = { gauge_sent: Record<string, number>; attempt: number; next_attempt_at: number | null; consent?: string | null;
  last_export: { at: string; ok: boolean; sent: number; refused: number; error: string | null } | null; dropped_total: number; dropped_by_code: Record<string, number> };
type Reply = { status?: number; error?: string; retryAfter?: string; body?: string; unreadable?: boolean };
const escaped = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const trimHeader = (s: string) => s.replace(/^[ \t]+|[ \t]+$/g, ""); // trim() would silently admit edge VT/FF or Unicode spaces
export function parseOtelHeaders(text: string) {
  try {
    if (typeof text !== "string" || !trimHeader(text) || /[\r\n]/.test(text)) throw 0;
    const headers: Strings = Object.create(null), seen = new Set();
    for (const pair of text.split(",")) {
      const at = pair.indexOf("=");
      if (at < 1) throw 0;
      const name = decodeURIComponent(trimHeader(pair.slice(0, at))), value = decodeURIComponent(trimHeader(pair.slice(at + 1))), lower = name.toLowerCase();
      validateHeaderName(name);
      if (seen.has(lower) || RESERVED_HEADERS.has(lower) || /[^\x09\x20-\x7e]/.test(value)) throw 0;
      seen.add(lower); headers[name] = value;
    }
    return { headers, stored: Object.entries(headers).map(([k, v]) => `${escaped(k)}=${escaped(v)}`).join(",") };
  } catch { throw new Error("invalid OpenTelemetry headers; nothing was written"); }
}
export function otelHeaders(file = SECRETS_FILE()) {
  const text = readSecretsFile(file).ROUTR_OTEL_HEADERS;
  return text === undefined ? {} : parseOtelHeaders(text).headers; // Never read the environment for this secret
}

// Core semconv 1.44.0: an application process is an instance. No identity file for traces/logs.
const PROCESS_INSTANCE_ID = randomUUID();
export const OTEL_RESOURCE_ATTRIBUTES = Object.freeze({ "service.name": "string", "service.version": "string", "os.type": "string", "service.instance.id": "string", "routr.otel.schema": "string" });
export const otelResource = ({ platform = process.platform } = {}) => resource(PROCESS_INSTANCE_ID, platform);

// The headroom gauge has one stream per install, independent of whichever sender process holds the lock. Its
// UUIDv5 uses the convention's namespace and the persisted UUID's UTF-8 text as the name.
export function otelGaugeInstanceId({ home = userHome() } = {}) {
  const id = installInstanceId(home);
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)) throw new Error("invalid installation id");
  const bytes = createHash("sha1").update(Buffer.from("4d63009a8d0f11eeaad74c796ed8e320", "hex")).update(id, "utf8").digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50; bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return bytes.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}
function installInstanceId(home: string) {
  const dir = STATE_DIR(home), file = join(dir, "service-instance-id");
  const permitted = () => { if (lockActive(UNINSTALL_LOCK(home)) || !lstatSync(dir).isDirectory()) throw new Error("gauge identity unavailable during uninstall or without its state folder"); };
  permitted();
  try { return readFileSync(file, "utf8").trim(); } catch (e) { if (fields(e).code !== "ENOENT") throw e; }
  // Exclusive publication of a complete id: opening the final file with wx exposes an empty file to the other
  // first run. A hard link creates exclusively too, but no reader can see the id before its bytes are written.
  const tmp = `${file}.tmp.${process.pid}.${randomUUID()}`;
  permitted();
  writeFileSync(tmp, randomUUID(), { flag: "wx", mode: 0o600 });
  try { permitted(); try { linkSync(tmp, file); } catch (e) { if (fields(e).code !== "EEXIST") throw e; } }
  finally { try { unlinkSync(tmp); } catch (e) { if (fields(e).code !== "ENOENT") throw e; } }
  return readFileSync(file, "utf8").trim();
}
const resource = (id: string, platform: string) => {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("invalid service instance id");
  return { "service.name": "routr", "service.version": ROUTR_VERSION,
    "os.type": ({ win32: "windows", sunos: "solaris", aix: "aix", darwin: "darwin", linux: "linux", freebsd: "freebsd", openbsd: "openbsd" } as Strings)[platform] ?? "unknown",
    "service.instance.id": id, "routr.otel.schema": "genai@9ffc7e00;semconv@1.44.0;routr@1" };
};

export function otlpValue(v: unknown): Data {
  if (typeof v === "string") return { stringValue: v };
  if (typeof v === "boolean") return { boolValue: v };
  if (typeof v === "bigint" || Number.isSafeInteger(v)) return { intValue: String(v) };
  if (typeof v === "number" && Number.isFinite(v)) return { doubleValue: v };
  if (v instanceof Uint8Array) return { bytesValue: Buffer.from(v).toString("base64") };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(otlpValue) } };
  if (v && typeof v === "object") return { kvlistValue: { values: otlpAttributes(v) } };
  throw new Error("invalid OTLP attribute");
}
export const otlpAttributes = (values: object = {}, types: Strings = {}) => Object.entries(values).map(([key, value]) => ({ key, value: types[key] === "double" && typeof value === "number" && Number.isFinite(value) ? { doubleValue: value } : otlpValue(value) }));
export const otlpScope = ({ name = "routr", version = ROUTR_VERSION, attributes = {} } = {}) => ({ name, version, attributes: otlpAttributes(attributes) });
const hex = (v: unknown, n: number) => { if (typeof v !== "string" || !new RegExp(`^[a-f0-9]{${n}}$`, "i").test(v) || /^0+$/.test(v)) throw new Error("invalid OTLP id"); return v.toLowerCase(); };
const nanos = (v: unknown) => { if (!/^[0-9]+$/.test(String(v)) || (typeof v === "number" && !Number.isSafeInteger(v))) throw new Error("invalid OTLP time"); return String(v); };
const integer = (v: unknown) => { if (typeof v !== "number" || !Number.isInteger(v) || v < 0) throw new Error("invalid OTLP enum or count"); return v; };
const counts = (v: Data, fields: string[]) => Object.fromEntries(fields.filter((k) => v[k] !== undefined).map((k) => [k, integer(v[k])]));
function spanJson(s: Span, attributeTypes?: Strings) {
  const out: Data = { traceId: hex(s.traceId, 32), spanId: hex(s.spanId, 16), name: s.name, kind: integer(s.kind ?? 1),
    startTimeUnixNano: nanos(s.startTimeUnixNano), endTimeUnixNano: nanos(s.endTimeUnixNano), attributes: otlpAttributes(s.attributes, attributeTypes),
    ...counts(s, ["flags", "droppedAttributesCount", "droppedEventsCount", "droppedLinksCount"]) };
  if (s.parentSpanId) out.parentSpanId = hex(s.parentSpanId, 16);
  if (s.traceState) out.traceState = s.traceState;
  if (s.events) out.events = s.events.map((e) => ({ timeUnixNano: nanos(e.timeUnixNano), name: e.name, attributes: otlpAttributes(e.attributes), ...counts(e, ["droppedAttributesCount"]) }));
  if (s.links) out.links = s.links.map((l) => ({ traceId: hex(l.traceId, 32), spanId: hex(l.spanId, 16), ...(l.traceState ? { traceState: l.traceState } : {}), attributes: otlpAttributes(l.attributes), ...counts(l, ["flags", "droppedAttributesCount"]) }));
  if (s.status) out.status = { code: integer(s.status.code), ...(s.status.message ? { message: s.status.message } : {}) };
  return out;
}
// Resource, scope and AnyValue are signal-independent: logs and metrics reuse these parts.
export function encodeTraces(spans: Span[], { resource: r, scope, schemaUrl, attributeTypes }: Encoding = {}) {
  return { resourceSpans: [{ resource: { attributes: otlpAttributes(r ?? otelResource()) },
    ...(schemaUrl ? { schemaUrl } : {}), scopeSpans: [{ scope: otlpScope(scope), spans: spans.map((s) => spanJson(s, attributeTypes)) }] }] };
}

export function encodeLogs(records: Log[], { resource: r, scope, schemaUrl, attributeTypes }: Encoding = {}) {
  return { resourceLogs: [{ resource: { attributes: otlpAttributes(r ?? otelResource()) }, ...(schemaUrl ? { schemaUrl } : {}),
    scopeLogs: [{ scope: otlpScope(scope), logRecords: records.map((v) => ({ timeUnixNano: nanos(v.timeUnixNano), observedTimeUnixNano: nanos(v.observedTimeUnixNano ?? v.timeUnixNano), flags: integer(v.flags ?? 0), eventName: v.eventName,
      severityNumber: integer(v.severityNumber), severityText: v.severityText, traceId: hex(v.traceId, 32), spanId: hex(v.spanId, 16), attributes: otlpAttributes(v.attributes, attributeTypes) })) }] }] };
}

// Exact projection for observations on disk as well as freshly read values; never trust a queue file's extra fields.
export function headroomObservation(input: unknown) {
  const v = fields(input);
  const subscription = currentHarnessId(v?.subscription);
  return typeof subscription === "string" && typeof v.window === "string" && SUBSCRIPTIONS.includes(subscription) && USAGE_WINDOWS.includes(v.window)
    && typeof v.value === "number" && Number.isFinite(v.value) && v.value >= 0 && v.value <= 1 && typeof v.time === "number" && Number.isSafeInteger(v.time) && v.time > 0
    ? { subscription, window: v.window, value: v.value, time: v.time } : null;
}

export function encodeHeadroom(observations: Point[], { resource: r, scope, schemaUrl }: Encoding = {}) {
  return { resourceMetrics: [{ resource: { attributes: otlpAttributes(r ?? otelResource()) }, ...(schemaUrl ? { schemaUrl } : {}),
    scopeMetrics: [{ scope: otlpScope(scope), metrics: [{ name: "routr.subscription.headroom", unit: "1", gauge: { dataPoints: observations.map((v) => ({
      timeUnixNano: nanos(BigInt(v.time) * 1000000n), asDouble: v.value, attributes: otlpAttributes(signalAttributes({ "routr.subscription": v.subscription, "routr.usage.window": v.window }, ["routr.subscription", "routr.usage.window"])) })) } }] }] }] };
}

export const newOtelConsent = () => randomBytes(16).toString("hex");

const SIGNALS: Signal[] = ["traces", "logs", "metrics"], CAP = 10 * 1024 * 1024, WEEK = 7 * 86400_000, RETRY_CAP = 3600_000;
const UUID = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}";
const BATCH = new RegExp(`^(\\d+)-([a-f0-9]{8})-(${UUID})\\.json$`), DROP = new RegExp(`^${UUID}\\.json$`);
const paths = (home = userHome()) => {
  const root = join(CACHE_DIR(home), "otel");
  return { root, lock: join(root, "sender.lock"), state: join(root, "sender.json"), secrets: SECRETS_FILE(home), config: CONFIG_PATH(home), uninstall: UNINSTALL_LOCK(home) };
};
const names = (dir: string) => { try { return readdirSync(dir); } catch (e) { if (fields(e).code === "ENOENT") return []; throw e; } };
// An absent config revokes export; a failed read or parse gives no evidence about consent and stops a sweep.
const readConfig = <T = Data>(file: string, missing?: T): Data | T | null => { try { const v = JSON.parse(readFileSync(file, "utf8")); return v && typeof v === "object" && !Array.isArray(v) ? v : null; } catch (e) { return fields(e).code === "ENOENT" ? missing ?? {} : null; } };
const statPresent = (file: string, stat = lstatSync) => { try { return stat(file); } catch (e) { if (fields(e).code === "ENOENT") return null; throw e; } };
function queued(p: ReturnType<typeof paths>, signal: Signal) {
  const dir = join(p.root, signal);
  return names(dir).filter((n) => BATCH.test(n)).flatMap((name) => {
    const file = join(dir, name);
    try {
      const st = lstatSync(file);
      return st.isFile() ? [{ file, name, signal, size: st.size, mtime: st.mtimeMs, nonce: name.match(BATCH)![2] }] : [];
    } catch (e) { if (fields(e).code === "ENOENT") return []; throw e; } // A sender can claim/remove between list and stat
  }).sort((a, b) => a.mtime - b.mtime || a.name.localeCompare(b.name));
}
export function prepareOtel({ home = userHome(), sender = false } = {}) {
  const p = paths(home);
  try {
    if (lockActive(p.uninstall)) return false;
    if (!sender) {
      mkdirSync(p.root, { recursive: true, mode: 0o700 });
      if (lockActive(p.uninstall)) return false;
      mkdirSync(STATE_DIR(home), { recursive: true, mode: 0o700 });
    }
    if (!lstatSync(p.root).isDirectory()) return false;
    for (const name of [...SIGNALS, "drops"]) {
      if (lockActive(p.uninstall)) return false;
      const dir = join(p.root, name);
      try { mkdirSync(dir, { mode: 0o700 }); } catch (e) { if (fields(e).code !== "EEXIST" || !lstatSync(dir).isDirectory()) throw e; }
    }
    return !lockActive(p.uninstall);
  } catch { return false; }
}
export const otelSenderRunning = (home = userHome()) => {
  try { const p = paths(home); return existsSync(p.lock) && !olderThan(5 * 60_000)(p.lock) && !lockIsStale(p.lock); } catch { return false; }
};
export function startOtelSender({ home = userHome(), configPath, spawn = spawnSelf }: Queue = {}) {
  try {
    const p = paths(home);
    if (lockActive(p.uninstall) || !existsSync(p.root) || otelSenderRunning(home)) return false;
    // Taking the lock belongs to the child. Bursting starts can race here; only the exclusive lock winner sends.
    return spawn(["--otel-sender", "--config", configPath ?? p.config]);
  } catch { return false; }
}
// The command seam: start captures consent without any I/O. End re-reads it, writes once, starts detached, returns.
export function otelSession(config: unknown, env = process.env, opts: Queue = {}) {
  const initial = otelSwitch(config, env);
  if (!initial.on) return { on: false, queue(_signal: Signal, _requestBody: object) { return undefined; } };
  return { on: true, queue(signal: Signal, requestBody: object) {
    try {
      const { home = userHome(), configPath, write = writeJsonAtomic, capBytes = CAP, now = Date.now } = opts, p = paths(home);
      const current = otelSwitch(readConfig(configPath ?? p.config), env);
      if (!SIGNALS.includes(signal) || !current.on || current.consent !== initial.consent || current.endpoint !== initial.endpoint || lockActive(p.uninstall)) return;
      const marker = (code: string) => { try { write(join(p.root, "drops", `${randomUUID()}.json`), { code }, { mkdir: false, mode: 0o600 }); } catch {} };
      try {
        const size = Buffer.byteLength(JSON.stringify(requestBody) + "\n");
        if (queued(p, signal).reduce((n, f) => n + f.size, 0) + size > 2 * capBytes) marker("ceiling");
        else {
          write(join(p.root, signal, `${now()}-${initial.consent.slice(0, 8)}-${randomUUID()}.json`), requestBody, { mkdir: false, mode: 0o600 });
          startOtelSender(opts); return true;
        }
      } catch { marker("write_failed"); }
      startOtelSender(opts);
    } catch {} // Even a full disk must not change the command's result or duration by waiting on delivery
  } };
}

export function otelStatus(config: unknown, env = process.env, { home = userHome(), now = Date.now } = {}) {
  const p = paths(home), sw = otelSwitch(config, env), st = readConfig(p.state) ?? {};
  let files: ReturnType<typeof queued> = [], headers = "not set";
  try { files = SIGNALS.flatMap((s) => queued(p, s)); } catch {}
  try { if (Object.keys(otelHeaders(p.secrets)).length) headers = "set"; } catch { headers = "invalid"; }
  let queueError = null;
  if (sw.on) {
    if (lockActive(p.uninstall)) queueError = "OpenTelemetry queue is unavailable during uninstall; run routr setup after it finishes";
    else try { if (![p.root, ...[...SIGNALS, "drops"].map((s) => join(p.root, s))].every((dir) => lstatSync(dir).isDirectory())) throw 0; }
    catch { queueError = "OpenTelemetry queue folders are missing or unreadable: run routr setup to repair them"; }
  }
  return { on: sw.on, why_off: sw.why_off, endpoint_origin: sw.endpoint ? new URL(sw.endpoint).origin : null, headers, can_queue: sw.on && !queueError, queue_error: queueError,
    last_export: st.last_export ?? null, queued_files: files.length, oldest_age_sec: files.length ? Math.max(0, Math.floor((now() - files.reduce((oldest, f) => Math.min(oldest, f.mtime), Infinity)) / 1000)) : null,
    dropped_total: st.dropped_total ?? 0, dropped_by_code: st.dropped_by_code ?? {} };
}

const freshState = (): State => ({ gauge_sent: {}, attempt: 0, next_attempt_at: null, last_export: null, dropped_total: 0, dropped_by_code: {} });
function postOtel(url: URL, body: Buffer, headers: Strings, timeoutMs: number): Promise<Reply> {
  return new Promise((resolve) => {
    let done = false, req: import('node:http').ClientRequest | undefined, timer: ReturnType<typeof setTimeout>;
    const finish = (value: Reply) => { if (done) return; done = true; clearTimeout(timer); resolve(value); };
    try {
      req = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, { method: "POST", headers: { ...headers, "Content-Type": "application/json", "Accept-Encoding": "identity", "Content-Length": Buffer.byteLength(body) } }, (res) => {
        if (res.statusCode == null || res.statusCode < 200 || res.statusCode >= 300) { finish({ status: res.statusCode, retryAfter: res.headers["retry-after"] }); res.destroy(); return; }
        const chunks: Buffer[] = []; let size = 0;
        res.on("data", (c) => {
          size += c.length;
          if (size > 65536) { finish({ status: res.statusCode, unreadable: true, retryAfter: res.headers["retry-after"] }); res.destroy(); }
          else chunks.push(c);
        });
        const received = () => finish({ status: res.statusCode, body: Buffer.concat(chunks).toString(), retryAfter: res.headers["retry-after"] });
        res.on("end", received);
        res.on("error", () => finish({ status: res.statusCode, unreadable: true, retryAfter: res.headers["retry-after"] }));
      });
      // A wall deadline, including DNS, connection and a trickling body; socket inactivity alone is not a deadline.
      timer = setTimeout(() => { finish({ error: "timeout" }); req?.destroy(); }, timeoutMs);
      req.on("upgrade", (res, socket) => { finish({ status: res.statusCode }); socket.destroy(); });
      req.on("error", () => finish({ error: "network" }));
      req.end(body);
    } catch { finish({ error: "network" }); req?.destroy(); }
  });
}

function countDrop(st: State, code: string, n = 1) {
  st.dropped_by_code[code] = (st.dropped_by_code[code] ?? 0) + n;
  if (code !== "partial_warning" && code !== "response_unreadable") st.dropped_total += n;
}
function accepted(reply: Reply, signal: Signal): { code?: string; count?: number } {
  if (reply.unreadable) return { code: "response_unreadable", count: 1 };
  try {
    const body = JSON.parse(reply.body ?? "");
    if (!body || typeof body !== "object" || Array.isArray(body)) throw 0;
    const partial = body.partialSuccess;
    if (!partial) return {};
    const raw = partial[{ traces: "rejectedSpans", logs: "rejectedLogRecords", metrics: "rejectedDataPoints" }[signal]] ?? 0;
    if (!/^\d+$/.test(String(raw)) || !Number.isSafeInteger(Number(raw))) throw 0;
    const count = Number(raw);
    return count > 0 ? { code: "rejected", count } : partial.errorMessage ? { code: "partial_warning", count: 1 } : {};
  } catch { return { code: "response_unreadable", count: 1 }; }
}
const retryAfterMs = (value: unknown, now: number) => {
  if (typeof value !== "string") return 0;
  if (/^\d+$/.test(value)) return Math.min(RETRY_CAP, Number(value) * 1000);
  const t = Date.parse(value); return Number.isFinite(t) ? Math.min(RETRY_CAP, Math.max(0, t - now)) : 0;
};
export async function sendOtel({ home = userHome(), configPath, env = process.env, write = writeJsonAtomic, timeoutMs = 10_000, now = Date.now, random = Math.random, capBytes = CAP, release, stat = lstatSync, monotonic = () => performance.now(), began = monotonic(), beganWall = now(), sweepOnly = false }: Sender = {}): Promise<void> {
  const p = paths(home), configFile = configPath ?? p.config;
  if (!readConfig(configFile)) return; // Unknown config is not a revocation; leave every queued file alone
  if (lockActive(p.uninstall)) return;
  if (!existsSync(p.root)) return; // A delayed detached start after uninstall must not recreate the cache
  if (otelSwitch(readConfig(configFile), env).on && !prepareOtel({ home, sender: true })) return;
  const token = randomUUID();
  if (!takeLock(p.lock, (f) => olderThan(5 * 60_000)(f) || lockIsStale(f), { token })) return;
  let healthy = true;
  const within = (limit: number) => monotonic() - began < limit && now() - beganWall < limit;
  const held = () => lockOwned(p.lock, token) && within(70_000) && !lockActive(p.uninstall);
  const st = { ...freshState(), ...readConfig(p.state) };
  st.gauge_sent = st.gauge_sent && typeof st.gauge_sent === "object" && !Array.isArray(st.gauge_sent) ? st.gauge_sent : {};
  if (st.next_attempt_at != null && (!Number.isFinite(st.next_attempt_at) || st.next_attempt_at - now() > RETRY_CAP)) st.next_attempt_at = null;
  const save = () => { if (!held()) throw new Error("sender stopped"); write(p.state, st, { mkdir: false, mode: 0o600, preserveOnError: true }); };
  const remove = (file: string, code: string) => { if (!held()) throw 0; countDrop(st, code); save(); if (!held()) throw 0; unlinkSync(file); };
  const discard = (file: string) => { if (!held()) throw 0; unlinkSync(file); };
  const metricBatch = (nonce: string) => {
    const latest = new Map<string, { file: ReturnType<typeof queued>[number]; observation: Point }>();
    for (const f of queued(p, "metrics")) {
      if (f.nonce !== nonce) continue;
      const observation = headroomObservation(readConfig(f.file));
      if (!observation) { remove(f.file, "invalid_observation"); continue; }
      const key = `${observation.subscription}/${observation.window}`, previous = latest.get(key);
      if (observation.time <= (st.gauge_sent[key] ?? 0) || previous && observation.time <= previous.observation.time) { discard(f.file); continue; }
      if (previous) discard(previous.file.file);
      latest.set(key, { file: f, observation });
    }
    return [...latest.values()];
  };
  const sweep = async () => {
    if (held()) new LaunchIndex({ home, now }).sweep();
    if (!held()) return;
    // Sweep against configured consent even with a process-local off switch: that switch revokes no other process's
    // batches. Removing/changing the setting does. Backoff belongs to that generation too. editors and the
    // legacy Windows replacement can briefly hide the config. Confirm ENOENT before revoking a generation; this
    // delay belongs only to the detached sender, never to a command's queue write.
    const missing = Symbol(); let config = readConfig(configFile, missing);
    if (config === missing) { await new Promise((resolve) => setTimeout(resolve, 250)); config = readConfig(configFile); }
    if (!config) throw new Error("config unreadable");
    if (!held()) return;
    const configured = otelSwitch(config, {}), nonce = configured.consent?.slice(0, 8);
    if (st.consent !== configured.consent) { st.consent = configured.consent; st.attempt = 0; st.next_attempt_at = null; save(); }
    for (const name of names(join(p.root, "drops")).filter((n) => DROP.test(n))) {
      const file = join(p.root, "drops", name);
      if (!statPresent(file, stat)?.isFile()) continue;
      const code = readConfig(file)?.code;
      if (code === "ceiling" || code === "write_failed") remove(file, code);
    }
    for (const signal of SIGNALS) {
      let files = queued(p, signal);
      for (const f of files) if (f.nonce !== nonce) remove(f.file, "consent");
      files = files.filter((f) => f.nonce === nonce);
      let bytes = files.reduce((n, f) => n + f.size, 0);
      for (const f of files) if (now() - f.mtime > WEEK || bytes > capBytes) { remove(f.file, "cap"); bytes -= f.size; }
    }
    for (const dir of [p.root, ...[...SIGNALS, "drops"].map((s) => join(p.root, s))]) {
      for (const name of names(dir)) {
        const m = name.match(/^(.*)\.tmp\.\d+$/);
        if (!m || !(BATCH.test(m[1]) || DROP.test(m[1]) || (dir === p.root && m[1] === "sender.json"))) continue;
        const file = join(dir, name), st = statPresent(file, stat);
        if (st?.isFile() && now() - st.mtimeMs > 3600_000 && held()) unlinkSync(file);
      }
    }
  };
  try {
    // Lock ownership, not a file's age, proves there is no other sender's in-flight claim to disturb.
    for (const signal of SIGNALS) for (const name of names(join(p.root, signal))) {
      if (!name.endsWith(".sending") || !BATCH.test(name.slice(0, -8))) continue;
      const file = join(p.root, signal, name);
      if (statPresent(file, stat)?.isFile() && held()) renameSync(file, file.slice(0, -8));
    }
    save(); // prove backoff can be recorded before making the first request
    await sweep();
    while (!sweepOnly && held() && within(60_000)) {
      const config = readConfig(configFile); if (!config) throw new Error("config unreadable");
      const sw = otelSwitch(config, env);
      if (!sw.on || (st.next_attempt_at ?? 0) > now()) break;
      const file = SIGNALS.flatMap((s) => queued(p, s))[0];
      if (!file) break;
      // A batch of an earlier consent, met here when consent changed after the sweep: never sent, and the closing sweep
      // removes it. Stop now, for every signal: a metrics one is skipped by metricBatch, so `continue` met it again
      // with nothing awaited, and spun until the 60 s limit.
      if (file.nonce !== sw.consent?.slice(0, 8)) break;
      let headers;
      try { headers = otelHeaders(p.secrets); }
      catch {
        st.last_export = { at: new Date(now()).toISOString(), ok: false, sent: 0, refused: 0, error: "headers_invalid" };
        save(); healthy = false; break; // no claim, no retry loop, and never store the rejected value
      }
      let gaugeResource;
      if (file.signal === "metrics") try { gaugeResource = resource(otelGaugeInstanceId({ home }), process.platform); }
      catch {
        st.last_export = { at: new Date(now()).toISOString(), ok: false, sent: 0, refused: 0, error: "gauge_identity_unavailable" };
        save(); healthy = false; break; // No folding or claims until the stream's identity is known.
      }
      // Only this lock owner folds observations and writes each install/window stream.
      const metrics = file.signal === "metrics" ? metricBatch(sw.consent.slice(0, 8)) : null;
      if (metrics && !metrics.length) continue;
      const files = metrics ? metrics.map((m) => m.file) : [file];
      for (const f of files) { if (!held()) throw 0; renameSync(f.file, `${f.file}.sending`); }
      const restore = () => { for (const f of files) { if (!held()) throw 0; renameSync(`${f.file}.sending`, f.file); } };
      const latest = readConfig(configFile); if (!latest) throw new Error("config unreadable");
      const current = otelSwitch(latest, env);
      if (!held() || current.consent !== sw.consent || current.endpoint !== sw.endpoint || file.nonce !== current.consent?.slice(0, 8)) {
        if (held()) restore();
        break;
      }
      const body = metrics ? Buffer.from(JSON.stringify(encodeHeadroom(metrics.map((m) => m.observation), {
        resource: gaugeResource, schemaUrl: SCHEMA_URL }))) : readFileSync(`${file.file}.sending`);
      if (!held()) break;
      const reply = await postOtel(new URL(`${sw.endpoint}/v1/${file.signal}`), body, headers, timeoutMs);
      // Acknowledge the response under this lock before reading consent again. A broken config must stop the next
      // claim, not turn an accepted batch into an unnecessary resend.
      const ok = reply.status != null && reply.status >= 200 && reply.status < 300, retry = Boolean(reply.error) || [429, 502, 503, 504].includes(reply.status ?? 0);
      const code = reply.error ?? `http_${reply.status}`, partial: ReturnType<typeof accepted> = ok ? accepted(reply, file.signal) : {};
      st.last_export = { at: new Date(now()).toISOString(), ok, sent: ok ? 1 : 0, refused: !ok && !retry ? 1 : 0, error: ok ? null : code };
      if (partial.code) countDrop(st, partial.code, partial.count);
      if (retry) {
        st.attempt = Math.min(st.attempt + 1, 32);
        const delay = Math.min(60_000, 1000 * 2 ** (st.attempt - 1)) * (0.8 + random() * 0.4);
        st.next_attempt_at = now() + Math.max(Math.round(delay), retryAfterMs(reply.retryAfter, now()));
      } else {
        st.attempt = 0; st.next_attempt_at = null;
        if (!ok) countDrop(st, code);
      }
      if (ok && metrics) for (const { observation: o } of metrics) st.gauge_sent[`${o.subscription}/${o.window}`] = o.time;
      save(); // Persist watermarks before removing claims: a crash after this save skips their replay.
      if (!held()) break;
      if (retry) { restore(); break; }
      for (const f of files) discard(`${f.file}.sending`);
    }
    await sweep(); // even an off exit removes every old-consent batch; only this process ever deletes queue files
  } catch { healthy = false; } // detached: no outside prose or response body is ever logged
  finally {
    if (!lockOwned(p.lock, token)) healthy = false;
    else try { if (release) release(p.lock); else releaseFileLock(p.lock, token); } catch { healthy = false; }
  }
  // A command may have observed the held lock just after the empty read. Release, then rescan; preserve the
  // original monotonic lifetime and the persisted backoff, so neither a busy writer nor a clock jump extends
  // it.
  try {
    if (!healthy || sweepOnly || lockActive(p.uninstall) || !within(60_000)) return;
    const config = readConfig(configFile); if (!config) return;
    const on = otelSwitch(config, env).on;
    if (!on || (!((st.next_attempt_at ?? 0) > now()) && SIGNALS.some((s) => queued(p, s).length)))
      return sendOtel({ home, configPath, env, write, timeoutMs, now, random, capBytes, release, stat, monotonic, began, beganWall, sweepOnly: !on });
  } catch {}
}
