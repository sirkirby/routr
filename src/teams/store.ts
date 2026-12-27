// One bounded project snapshot. Publishing a delivery, a receipt or a membership change is
// one rename. A crash leaves either version usable. Never wait for a harness under this guard.
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fields } from "../platform/fields.ts";
import { localProject, stillInProject } from "../platform/git-checkout.ts";
import { folderId, ownRoot, realPath, STATE_DIR, underGuard, writeJsonAtomic } from "../platform/state-files.ts";
import { followInstallation, validParticipation, validStart, withdraw, type Participation } from "./participation.ts";
import { activePermits, permitReserve, validPermits, type Permit } from "./permits.ts";
import { validPairs, type Pair } from "./peers.ts";
import { expire, mailReserve, validMail, type Message } from "./mail.ts";
import { digest, exact, identifier, newId, memberReserve, takeRetired, timestamp, validMembers, type Archived, type Member } from "./participants.ts";

export type State = { format: 1; excluded?: true; codex?: string; participation?: Participation; archive?: string; prunedThrough?: number; project: string; members: Member[]; messages: Message[]; pairs: Pair[]; permits?: Permit[] };
const limit = 8 * 1024 * 1024;
const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false });
export class TeamError extends Error {}
export class TeamFolderError extends TeamError {
  constructor() {
    super("Team state unavailable. Check ownership of the parent state folders under ~/.local and remove group or other write access before retrying.");
  }
}
function check(path: string, folder: boolean, privateOnly = true) {
  const s = stat(path);
  if (!privateOnly && process.platform !== "win32" && s?.isDirectory() && s.uid === process.getuid?.() && (s.mode & 0o022))
    throw new TeamFolderError();
  if (!s || (folder ? !s.isDirectory() : !s.isFile() || s.nlink !== 1 || s.size > limit) ||
    process.platform !== "win32" && (s.uid !== process.getuid?.() || privateOnly && s.mode & 0o077))
    throw new Error("unsafe team state");
}
function directory(home: string, root: string) {
  let dir = realPath(home);
  for (const part of [".local", "state", "routr", "teams"]) {
    dir = join(dir, part);
    if (!stat(dir)) try { mkdirSync(dir, { mode: 0o700 }); } catch { /* verify the winner */ }
    check(dir, true, part === "teams");
  }
  if (realPath(root) !== dirname(dir)) throw new Error("state moved");
  return dir;
}
// A pre-reservation snapshot can have no room even for one transient
// approval. Pack only while it is outstanding. Retry keys cannot
// contain commas, and a single answer can have many thousands of them.
// Restore them before validation and accounting so durable edits never
// spend the savings. The next spend or expiry writes ordinary JSON again.
function packed(s: State) {
  return { ...s, format: "approval",
    members: s.members.map(({ description: d, ...rest }) => ({ ...rest, d })),
    messages: s.messages.map(m => ({ ...m, keys: m.keys.join(",") })) };
}
function unpack(value: unknown) {
  const s = fields(value);
  if (s.format !== "approval") return value;
  if (!Array.isArray(s.permits) || !s.permits.length || !Array.isArray(s.members) || !Array.isArray(s.messages))
    throw new Error("invalid team state");
  for (const item of s.members) {
    const m = fields(item);
    if (!Object.hasOwn(m, "d") || Object.hasOwn(m, "description")) throw new Error("invalid team state");
    m.description = m.d;
    delete m.d;
  }
  for (const item of s.messages) {
    const m = fields(item);
    if (typeof m.keys !== "string") throw new Error("invalid team state");
    // Bound allocation even for malformed input consisting only of commas.
    const keys = m.keys.split(",", Math.floor(m.keys.length / 43) + 1);
    if (keys.join(",") !== m.keys) throw new Error("invalid team state");
    m.keys = keys;
  }
  s.format = 1;
  return s;
}
function valid(value: unknown, project: string, loading = false): value is State {
  const s = fields(value);
  const keys = ["format", "project", "members", "messages", "pairs"];
  if (Object.hasOwn(s, "archive")) {
    if (!digest(s.archive)) return false;
    keys.push("archive");
  }
  if (Object.hasOwn(s, "prunedThrough")) {
    if (!timestamp(s.prunedThrough)) return false;
    keys.push("prunedThrough");
  }
  if (Object.hasOwn(s, "excluded")) {
    if (s.excluded !== true || Object.hasOwn(s, "participation")) return false;
    keys.push("excluded");
  }
  if (Object.hasOwn(s, "codex")) {
    if (!identifier(s.codex) || s.excluded) return false;
    keys.push("codex");
  }
  if (Object.hasOwn(s, "participation")) {
    if (!validParticipation(s.participation)) return false;
    keys.push("participation");
  }
  if (Object.hasOwn(s, "permits")) {
    if (!validPermits(s.permits)) return false;
    keys.push("permits");
  }
  return exact(s, keys) && s.format === 1 && s.project === project && validMembers(s.members) &&
    !s.members.some(m => m.route && !(m.announcements ? s.codex || loading && s.participation : s.participation)) &&
    validPairs(s.pairs, s.members) && validMail(s.messages, s.members, s.pairs);
}
// The snapshot points at immutable batches of replay digests. Write the
// batch first so a crash leaves the old snapshot authoritative. Only a new
// identity needs to consult history. Missing or damaged history denies entry.
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
function retired(dir: string, project: string, head: string | undefined): Archived {
  return (...keys) => {
    let id = head;
    while (id) {
      const path = join(dir, id + ".retired");
      check(path, false);
      const text = readFileSync(path, "utf8");
      if (hash(text) !== id) throw new Error("retired identities unavailable");
      const batch = fields(JSON.parse(text));
      if (!exact(batch, ["project", "previous", "keys"]) || batch.project !== project ||
        !(batch.previous === null || digest(batch.previous)) || !Array.isArray(batch.keys) || !batch.keys.every(digest))
        throw new Error("invalid retired identities");
      if (batch.keys.some(key => keys.includes(key))) return true;
      id = batch.previous ?? undefined;
    }
    return false;
  };
}
function compact(s: State, minimum = 256) {
  const referenced = new Set<string>(), links = new Set<string>();
  for (const m of s.messages) {
    referenced.add(m.sender);
    for (const r of m.recipients) referenced.add(r.participant);
    links.add(m.sender + m.to);
  }
  const live = new Set(s.members.filter(m => m.status !== "ended").map(m => m.id));
  // Even before the first note, a revocation fences an allow call
  // already in flight. Keep that generation until either worker ends.
  s.pairs = s.pairs.filter(p => live.has(p.left) && live.has(p.right) ||
    links.has(p.left + p.right) || links.has(p.right + p.left));
  const keys = takeRetired(s, referenced, minimum);
  if (!keys) return;
  const batch = { project: s.project, previous: s.archive ?? null, keys };
  s.archive = hash(JSON.stringify(batch) + "\n");
  return batch;
}

function installation(file: string) {
  if (!stat(file)) return null;
  check(file, false);
  const data = fields(JSON.parse(readFileSync(file, "utf8")));
  if (!exact(data, ["generation"]) || data.generation !== null && !identifier(data.generation)) throw new Error();
  return data.generation;
}

// Global installation changes never enumerate projects. The only shared
// critical section with mail is the final check and atomic publication.
export const teamDirectory = () => directory(ownRoot(), STATE_DIR());
// A read-only installation check, including for uninstall before it
// creates a state folder. Use the same validation as delivery.
type Harness = "claude" | "codex";
const setting = (dir: string, harness: Harness) => join(dir, harness === "codex" ? "codex-automatic.json" : "automatic.json");
export function installationStatus(root = ownRoot(), harness: Harness = "claude") {
  const dir = join(STATE_DIR(root), "teams"), file = setting(dir, harness);
  if (!stat(dir)) return { dir, recorded: false, enabled: false };
  const checked = directory(root, STATE_DIR(root));
  return { dir: checked, recorded: !!stat(file), enabled: !!installation(file) };
}
export function automatic(enable?: boolean, harness: Harness = "claude") {
  try {
    if (enable === undefined) return installationStatus(ownRoot(), harness).enabled;
    const dir = teamDirectory(), file = setting(dir, harness);
    let generation: string | null = null;
    if (typeof enable !== "boolean") throw new Error();
    if (!underGuard(setting(dir, "claude"), () => {
      generation = installation(file);
      if (!!generation === enable) return true;
      generation = enable ? newId() : null;
      if (stat(file + ".tmp." + process.pid)) throw new Error();
      writeJsonAtomic(file, { generation }, { mkdir: false, preserveOnError: true, mode: 0o600 });
      return true;
    })) throw new TeamError("busy");
    return !!generation;
  } catch (error) {
    if (error instanceof TeamError) throw error;
    throw new TeamError("unavailable");
  }
}

// Keep a disabled switch as evidence of an unfinished removal until the
// installer has confirmed that the harness no longer refers to this binary.
export function finishTeamRemoval(harness: Harness) {
  const dir = teamDirectory(), file = setting(dir, harness);
  if (!underGuard(setting(dir, "claude"), () => {
    if (installation(file)) throw new TeamError("unavailable");
    if (stat(file)) unlinkSync(file);
    return true;
  })) throw new TeamError("busy");
}

export function excludeProject(cwd: string, exclude: boolean, clock = Date.now) {
  return projectStore(cwd, clock, "project").edit(s => {
    if (exclude === true) {
      withdraw(s);
      s.excluded = true;
    } else if (exclude === false) delete s.excluded;
    else throw new Error();
    return !!s.excluded;
  });
}

export type Project = ReturnType<typeof projectStore>;
export function projectStore(cwd: string, clock = Date.now, harness: Harness | "project") {
  try { return openProject(cwd, clock, harness); } catch (error) {
    if (error instanceof TeamError) throw error;
    throw new TeamError("unavailable");
  }
}
function openProject(cwd: string, clock: () => number, harness: Harness | "project") {
  const home = ownRoot(), root = STATE_DIR(), path = realPath(cwd), found = localProject(path);
  if (!found) throw new Error("project unavailable");
  const project = found, dir = directory(home, root), identity = folderId(dir, { link: true }), file = join(dir, project + ".json");
  // Both choices serialize with project publication under the original guard.
  const control = setting(dir, "claude");
  // A damaged switch blocks its own harness. Other participants treat it as
  // off and retire that route. Excluding the whole project remains possible.
  function permission(key: Harness) {
    try { return installation(setting(dir, key)); }
    catch (error) {
      if (key === harness) throw error;
      return null;
    }
  }
  function verify() {
    if (!identity || root !== STATE_DIR() || directory(home, root) !== dir || identity !== folderId(dir, { link: true }) ||
      !stillInProject(path, project)) throw new Error("project changed");
  }
  function edit<T>(fn: (state: State, now: number, archived: Archived) => T): T {
    let result!: T;
    try {
      verify();
      if (!underGuard(file, () => {
        const present = stat(file);
        if (present) check(file, false);
        const state: unknown = present ? unpack(JSON.parse(readFileSync(file, "utf8"))) : { format: 1, project, members: [], messages: [], pairs: [] };
        const now = clock();
        if (!valid(state, project, true) || !timestamp(now)) throw new Error("invalid team state");
        const before = JSON.stringify(state), generation = permission("claude"), codex = permission("codex");
        // Older snapshots may already occupy the approval slot. Let them
        // drain, but never let a durable edit increase that deficit.
        const occupied = (json: string) => Buffer.byteLength(json) + 1 + memberReserve(state.members, state.archive) + mailReserve(state.messages);
        const ceiling = Math.max(limit, Math.min(limit + permitReserve(), occupied(before) + permitReserve(state.permits)));
        followInstallation(state, generation, codex);
        expire(state, now);
        if (state.participation) state.participation.starts = state.participation.starts.filter(s => validStart(s, now));
        if (state.permits) state.permits = activePermits(state.permits, now);
        result = fn(state, now, retired(dir, project, state.archive));
        if (result instanceof Promise || !valid(state, project)) throw new Error("invalid team change");
        if (!state.permits?.length) delete state.permits;
        let publication: State | ReturnType<typeof packed> = state;
        let batch = compact(state), after = JSON.stringify(state);
        const fits = () => {
          const bytes = occupied(after);
          if (bytes + permitReserve(state.permits) > ceiling) return false;
          if (bytes <= limit) return true;
          if (!state.permits?.length) return false;
          const candidate = packed(state);
          if (occupied(JSON.stringify(candidate)) > limit) return false;
          publication = candidate;
          return true;
        };
        // At capacity even one predecessor may need to move out of line.
        // Keep a single batch per edit so its predecessor is always durable.
        if (before !== after && !fits()) {
          if (batch) throw new Error("cannot publish");
          batch = compact(state, 1);
          if (!batch) throw new Error("cannot publish");
          after = JSON.stringify(state);
          if (!fits()) throw new Error("cannot publish");
        }
        verify();
        if (before !== after) {
          if (stat(file + ".tmp." + process.pid)) throw new Error("cannot publish");
          if (batch) {
            const path = join(dir, state.archive + ".retired");
            if (stat(path)) {
              check(path, false);
              if (hash(readFileSync(path, "utf8")) !== state.archive) throw new Error("archive changed");
            } else {
              if (stat(path + ".tmp." + process.pid)) throw new Error("cannot archive");
              writeJsonAtomic(path, batch, { mkdir: false, preserveOnError: true, mode: 0o600 });
            }
          }
        }
        const publish = () => {
          if (permission("claude") !== generation || permission("codex") !== codex) throw new Error("installation changed");
          if (before !== after) writeJsonAtomic(file, publication, { mkdir: false, preserveOnError: true, mode: 0o600 });
          return true;
        };
        return (generation || codex) && before !== after ? underGuard(control, publish) : publish();
      })) throw new TeamError("busy");
    } catch (error) {
      // Never include a path, JSON fragment or a caller-supplied value in a failure.
      if (error instanceof TeamError) throw error;
      throw new TeamError("unavailable");
    }
    return result;
  }
  return { edit, root, project, path };
}

// A worker can open its inbox while its holder records the write. Retry only a
// synchronous transaction refused before publication, never a channel operation.
// No lock survives the delay. Repeat all caller and address checks on each attempt.
export async function retryBusy<T>(transaction: () => T, retries: 4 | 8 | "mail" | { until: number; signal: AbortSignal } = 4,
  verify?: () => Promise<boolean>, signal?: AbortSignal) {
  // Frequent worker polls can occupy the guard on each of eight sparse
  // attempts. Keep the same 1,275 ms backoff, with a 60 ms ceiling for mail.
  const attempts = retries === "mail" ? 24 : retries;
  for (let i = 0; ; i++) {
    if (signal?.aborted || typeof retries === "object" && (retries.signal.aborted || performance.now() >= retries.until))
      throw new TeamError("unavailable");
    if (verify && !await verify()) throw new TeamError("unavailable");
    try { return transaction(); }
    catch (error) {
      if (!(error instanceof TeamError) || error.message !== "busy" || i === attempts) throw error;
      const delay = 5 * (2 ** i);
      if (typeof retries !== "object") await sleep(retries === "mail" ? Math.min(60, delay) : delay, undefined, { signal });
      else await sleep(Math.min(200, delay, retries.until - performance.now()), undefined, { signal: retries.signal });
    }
  }
}
