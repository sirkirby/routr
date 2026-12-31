// A worker's record: its name rule, the one constructor both launches build it with, the one check every reader reads
// it through, and where records are kept under a state root (recordStore). Nothing here knows how a worker runs; a
// backend's own state stays with that backend. Imports only node:, the state files, field checks and the former harness ids (which
// import nothing): help reads NAME_RULE while it loads, and nothing else may come with it.
import { randomUUID } from "node:crypto";
import { lstatSync, readdirSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { validLocations } from "../platform/config-locations.ts";
import { isAddress, terminalId } from "../platform/herdr-ids.ts";
import { readAccountFields, type AccountRegistry } from "../harnesses/account-fields.ts";
import { currentHarnessId } from "../harnesses/harness-ids.ts";
import { lockIsStale, lockOwned, lockToken, readJsonFile, releaseFileLock, STATE_DIR, takeLock, tryWithFileLock, writeJsonAtomic } from "../platform/state-files.ts";

// A worker's name (launch --name), which cleanup --worker, the worker commands and a span's agent name take.
export const NAME_RULE = "[a-z][a-z0-9_-]{0,31}", WORKER_NAME = new RegExp(`^${NAME_RULE}$`);
// Only a literal name component may be used in a socket path, pipe name or ownership pattern.
export const channelId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9_-]+$/.test(id);
export const FORMAT = 1;
// Set at hc run with the record's id, and read back before routr ends a terminal: an address lasts on one core only, and
// another core can have the same address under the same name. An id made for this worker cannot be another's.
export const WORKER_LABEL = "routr.worker";
// The backends a record is built for: every worker has a run folder, whatever runs it.
export const RECORD_BACKENDS = ["headless", "terminal", "pane"];

// ---- building one -------------------------------------------------------------------------------------------------
// The record's shape, as code: each field and what it must be. Never the brief, and of the environment only the
// trace-context carriers within routr's limits, which every load checks again (savedCarriers). A terminal worker's also
// has `terminal` (its address, once hc gave one), `terminal_name` and `config` (where-is-my-config paths, checked again
// by savedConfigLocations); its prompt is a file beside the record, never in it. A pane worker's has `pane` (the pane's
// id at launch), `pane_terminal` (herdr's id for the terminal in it, which is the worker), `pane_opened` (whether routr
// opened that pane, and so may close it), `herdr_socket` (the herdr session it runs in, where its launch's
// environment named one) and `pane_session` (the session id its launch started the harness under, for a harness that
// takes one from routr: what cleanup compares herdr's report with before it asks what the session used; the writer and the read each
// check that it is a session id).
// One launched from a herdr pane or a core terminal (a pane or a terminal worker: a headless launch is run from
// neither) has `lead`, that place (backends' leadPlace): the pane or terminal its launch was run from, which is not
// where the worker runs. An unnamed wait checks lead_session (the harness and session digest) first.
// One launched on an extra account, or on a harness's own entry beside one, also has `subscription`, its name, `config_dir`, its folder, and `default_folder`,
// whether its variable was removed: the account is made again from them at every start (harnesses' workerAccount).
type Data = Record<string, unknown>;
type Base = { lead_session?: string | null; team_project?: string; name: string; kind: string; model: string; cwd: string; id?: string; effort?: string | null; carriers?: Record<string, string>;
  subscription?: string; config_dir?: string; default_folder?: boolean; subagent_model?: string; subagent_effort?: string;
  launch?: Data | null; worktree?: { branch: string; path: string; source: string; start?: string; base?: string | null; folder?: string | null };
  lead?: { in: string; id: string; session?: string } | null };
type Location = { backend: "headless" } | { backend: "terminal"; terminal_name: string; config: Record<string, string>; terminal?: string }
  | { backend: "pane"; pane: string; pane_terminal: string; pane_opened: boolean; herdr_socket?: string; pane_session?: string; shell_run?: string };
export type BuiltRecord = Base & Location & { id: string; format: typeof FORMAT; created_at: string; effort: string | null; carriers: Record<string, string> };
export type Stored = Data & { format: typeof FORMAT; name: string; backend: unknown };
const str = (v: unknown): v is string => typeof v === "string" && v !== "";
const plain = (v: unknown): v is Data => v != null && typeof v === "object" && !Array.isArray(v);
const SHAPE: Record<string, (value: unknown) => boolean> = {
  lead_session: (v) => v === null || typeof v === "string" && /^[a-f0-9]{64}$/.test(v),
  team_project: (v) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v),
  format: (v) => v === FORMAT, id: (v) => typeof v === "string" && /^[0-9a-f]{32}$/.test(v), name: (v) => typeof v === "string" && WORKER_NAME.test(v),
  backend: (v) => str(v) && RECORD_BACKENDS.includes(v), kind: str, model: str, effort: (v) => v === null || str(v), cwd: str,
  created_at: (v) => typeof v === "string" && Number.isFinite(Date.parse(v)),
  carriers: (v) => plain(v) && Object.values(v).every((x) => typeof x === "string"),
  subagent_model: str, subagent_effort: str, launch: plain, subscription: str, config_dir: str, default_folder: (v) => typeof v === "boolean",
  worktree: (v) => plain(v) && ["branch", "path", "source"].every((k) => str(v[k])),
  pane: str, pane_terminal: str, pane_opened: (v) => typeof v === "boolean", herdr_socket: str, pane_session: str,
  shell_run: (v) => typeof v === "string" && /^[0-9a-f]{32}$/.test(v),
  terminal: str, terminal_name: str, config: (v) => plain(v) && Object.values(v).every((x) => typeof x === "string"),
  lead: (v) => plain(v) && (v.in === "pane" || v.in === "terminal") && str(v.id) && (!Object.hasOwn(v, "session") || str(v.session) && /^[0-9a-f]{12}$/.test(v.session)) && Object.keys(v).every((k) => ["in", "id", "session"].includes(k)),
};
const REQUIRED: Record<string, string[]> = { headless: ["format", "id", "name", "backend", "kind", "model", "effort", "cwd", "created_at", "carriers"] };
REQUIRED.terminal = [...REQUIRED.headless, "terminal_name", "config"];
const ONLY: Record<string, Set<string>> = { headless: new Set([...REQUIRED.headless, "lead_session", "team_project", "subagent_model", "subagent_effort", "launch", "worktree", "subscription", "config_dir", "default_folder"]) };
ONLY.terminal = new Set([...ONLY.headless, "terminal_name", "config", "terminal", "lead"]);
REQUIRED.pane = [...REQUIRED.headless, "pane", "pane_terminal", "pane_opened"];
ONLY.pane = new Set([...ONLY.headless, "pane", "pane_terminal", "pane_opened", "herdr_socket", "pane_session", "shell_run", "lead"]);
// The id a worker's shell was given when routr started it, which its team commands go by. Its record's own, but for
// a pane worker whose record a later launch into the same pane wrote (one that finished a launch stopped at a
// question, or gave the worker its next task): that pane's shell still has the id of its split, kept as `shell_run`.
export const shellRun = (w: Data): string | null => { const run = Object.hasOwn(w, "shell_run") ? w.shell_run : w.id; return SHAPE.id(run) ? String(run) : null; };
// Strict: a field missing, of the wrong kind, or not of this backend is a mistake in routr, never the user's input.
const built = (r: Data): BuiltRecord => {
  const backend = typeof r.backend === "string" && RECORD_BACKENDS.includes(r.backend) ? r.backend : null;
  const bad = !backend ? ["backend"] : [...REQUIRED[backend].filter((k) => !Object.hasOwn(r, k)), ...Object.keys(r).filter((k) => !ONLY[backend].has(k) || !SHAPE[k](r[k]))];
  if (bad.length) throw new Error(`routr built a worker record it would not read back (${[...new Set(bad)].join(", ")})`);
  // Every required and optional field passed its backend-specific check above.
  return r as BuiltRecord;
};
// Optional fields are left out when not given, so a record says only what launch decided.
const given = (o: Data) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null));
// `common`: what every launch decides. `where`: { backend: "headless" }, { backend: "terminal", terminal_name, config }
// or { backend: "pane", pane, pane_terminal, pane_opened, herdr_socket, pane_session }.
// `id` is made here unless launch needed it first (a terminal's program carries it).
export function newRecord({ id, lead_session, team_project, name, kind, model, effort = null, cwd, carriers = {}, subscription, config_dir, default_folder, subagent_model, subagent_effort, launch, worktree, lead }: Base, { backend, ...where }: Location) {
  return built({ format: FORMAT, id: id ?? randomUUID().replace(/-/g, ""), name, backend, kind, model, effort: effort ?? null, cwd, created_at: new Date().toISOString(), carriers,
    ...(lead_session !== undefined && { lead_session }), ...given({ subscription, config_dir, default_folder, subagent_model, subagent_effort }), ...given(where), ...given({ team_project, launch, worktree, lead }) });
}
// A record launch built, with what it learned since (a terminal's address and name), checked again as a whole.
export const amend = (record: Data, patch: Partial<BuiltRecord>) => built({ ...record, ...patch });

// ---- reading one --------------------------------------------------------------------------------------------------
// What every reader takes for a record of routr's: this format, and the name of its own folder. Lenient on the rest, as
// it has always been: a record that names no backend is headless, as every record written before terminal workers is.
// Anything else is null: another shape, not routr's.
export const checkRecord = (value: unknown, name: string): Stored | null => (plain(value) && value.format === FORMAT && typeof value.name === "string" && value.name === name && WORKER_NAME.test(name)
  ? { ...value, format: FORMAT, name, backend: value.backend ?? "headless",
    ...(value.pane_opened === null ? { pane_opened: undefined } : {}),
    ...(Object.hasOwn(value, "kind") ? { kind: currentHarnessId(value.kind) } : {}),
    ...(Object.hasOwn(value, "subscription") ? { subscription: currentHarnessId(value.subscription) } : {}) } : null);
// Recognition keeps even a damaged record visible for identity and occupancy checks.
// Validate the shared fields before managing a worker or starting its detached runner.
export type ManagedRecord = Stored & { launch?: unknown; id?: unknown; subscription?: string; worktree?: {source: string; path: string; branch: string; folder?: string | null}; name: string; kind: string; model: string; effort?: string | null;
  cwd: string; terminal?: string | null; terminal_name?: string; pane_terminal?: string; pane_opened?: boolean };
const present = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0 && !v.includes("\0");
const directory = (v: unknown) => present(v) && isAbsolute(v);
const optional = (v: unknown) => v === undefined || typeof v === "string";
export const validSocket = (v: unknown) => v == null || present(v);
// A missing backend is legacy headless only if the record does not describe a terminal or pane.
const locationKeys = Object.keys(SHAPE).filter((key) => !ONLY.headless.has(key) && key !== "lead");
export function usableRecord(w: Stored, registry: AccountRegistry): w is ManagedRecord {
  const allowed = w.backend === "terminal" || w.backend === "pane" ? ONLY[w.backend] : ONLY.headless;
  if (locationKeys.some((key) => Object.hasOwn(w, key) && !allowed.has(key))) return false;
  const tree = plain(w.worktree) ? w.worktree : {};
  return present(w.kind) && Object.hasOwn(registry, w.kind) && present(w.model) && directory(w.cwd)
    && (w.pane_opened === undefined || typeof w.pane_opened === "boolean")
    && (w.backend !== "terminal" || present(w.id) && isAddress(w.terminal ?? w.terminal_name) && validLocations(w.config))
    && (w.backend !== "pane" || present(w.id) && terminalId(w.pane) && terminalId(w.pane_terminal))
    && validSocket(w.herdr_socket) && (w.pane_session == null || optional(w.pane_session)) && optional(w.pane)
    && !readAccountFields(w, registry).issue && optional(w.terminal_name) && optional(w.pane_terminal)
    && (w.terminal == null || optional(w.terminal)) && (w.effort == null || optional(w.effort))
    && (w.worktree == null || directory(tree.source) && directory(tree.path) && present(tree.branch) && (tree.folder == null || optional(tree.folder)));
}

// The same, from a run folder named by its path, for a process whose HOME may not be the one launch ran under.
export const readRecordAt = (dir: string) => checkRecord(readJsonFile(join(dir, "worker.json")).value, basename(dir));
// A worker file that is there and cannot be read, said to a person: distinguish a malformed record from a read that may succeed later.
export const unreadableWhy = (name: string, file: string, code: string) => code === "invalid"
  ? `${name}'s ${file} is malformed, so what it is doing is not known: inspect the record and worker before cleanup`
  : `${name}'s ${file} could not be read just now (${code}), so what it is doing is not known: try again in a moment`;

export const skippedStop = (name: string, file: string, code: string) =>
  `No stop was attempted. ${unreadableWhy(name, file, code)}`;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
// Where records are kept: `<root>/workers/<name>/worker.json`, root defaulting to this home's state folder.
export function recordStore(root = STATE_DIR()) {
  const dir = join(root, "workers"), runDir = (name: string) => join(dir, name);
  // As readJsonFile reads it: { worker } for one routr's launch wrote, { absent: true }, { foreign: true } (another
  // shape: not routr's), or { unreadable } (there, and not read: what it is is not known, so nothing acts on it).
  // Never throws, and changes nothing.
  const read = (name: string): { absent?: boolean; foreign?: boolean; unreadable?: string; worker?: Stored } => {
    const r = readJsonFile(join(runDir(name), "worker.json"));
    if (r.absent || r.unreadable) return r;
    const worker = checkRecord(r.value, name);
    return worker ? { worker } : { foreign: true };
  };
  return {
    root, dir, runDir,
    // Every name a worker can be given, the folders that exist: the holder writes state, launch the worker file.
    names: () => { try { return readdirSync(dir).filter((n) => WORKER_NAME.test(n)).sort(); } catch { return []; } },
    read,
    readAt: readRecordAt,
    // Whole, owner-only, into a folder that exists: a reader never sees it half written. Only what newRecord or amend built.
    write: (folder: string, record: BuiltRecord) => writeJsonAtomic(join(folder, "worker.json"), built(record), { mkdir: false, mode: 0o600 }),
    // A short synchronous observation. Never wait behind a launch while holding a project
    // guard. Use the same name lock as cleanup and replacement, and never look up another name.
    tryRead: <T>(name: string, fn: (dir: string, record: Stored | null, removed: boolean) => T): T | null => {
      if (!WORKER_NAME.test(name)) return null;
      const file = join(dir, name + ".lock");
      return tryWithFileLock(file, token => {
        if (!lockOwned(file, token)) return null;
        const saved = read(name), folder = runDir(name);
        // A missing worker.json in an existing folder is not proof of cleanup.
        const removed = !!saved.absent && !lstatSync(folder, { throwIfNoEntry: false });
        const value = fn(folder, saved.worker ?? null, removed);
        if (!lockOwned(file, token)) throw new Error("worker lock lost");
        return value;
      });
    },
    // Starting a holder and removing a run folder go through one lock per worker, so cleanup can never delete a folder
    // a send is starting a new holder in. Taken over only when its taker has gone (the state files' lock). `fn` gets
    // `assertOwned`, which throws once the lock is no longer this call's: checks await channels and git, so a lock at
    // entry is not enough, and every action is fenced with its token.
    lock: async <T>(name: string, fn: (assertOwned: () => void) => T | Promise<T>) => {
      const file = join(dir, `${name}.lock`);
      let took = false;
      for (let i = 0; i < 50 && !(took = takeLock(file, lockIsStale)); i++) await sleep(100);
      // No lock there and still none to be had: this command cannot write the folder (inside Codex's sandbox on Linux
      // routr's state is read-only). Said as that, not as another command holding the lock.
      if (!took && !lstatSync(file, { throwIfNoEntry: false }) && !(took = takeLock(file, lockIsStale)) && !lstatSync(file, { throwIfNoEntry: false }))
        throw new Error("routr could not take the worker lock, and no other command holds it: it may not be able to write its state folder, as inside a sandbox; run this outside the sandbox");
      const token = lockToken(file);
      const assertOwned = () => { if (!took || !lockOwned(file, token)) throw new Error(`the worker lock for ${name} is held by another routr command; run it again in a moment`); };
      try { assertOwned(); return await fn(assertOwned); } finally { if (took) releaseFileLock(file, token); }
    },
  };
}
// This home's, for the holder and launch, which find a worker by its name under HOME.
export const runDir = (name: string) => recordStore().runDir(name);
export const readWorker = (name: string) => { const r = recordStore().read(name); return "worker" in r ? r.worker ?? null : null; };
