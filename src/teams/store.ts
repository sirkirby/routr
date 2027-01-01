// One bounded project snapshot. Publishing a delivery, a receipt or a membership change is
// one rename. A crash leaves either version usable. Never wait for a harness under this guard.
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fields } from "../platform/fields.ts";
import { localProject, outsideGit, projectOnDisk, stillInProject } from "../platform/git-checkout.ts";
import { folderId, home as userHome, ownRoot, readJsonFile, realPath, STATE_DIR, underGuard, writeJsonAtomic } from "../platform/state-files.ts";
import { validPairs, type Pair } from "./peers.ts";
import { expire, mailReserve, validMail, type Message } from "./mail.ts";
import { digest, exact, expirePaused, memberReserve, takeRetired, timestamp, validMembers, type Archived, type Member } from "./participants.ts";

export type State = { format: 1; archive?: string; prunedThrough?: number; project: string; members: Member[]; messages: Message[]; pairs: Pair[] };
const limit = 8 * 1024 * 1024;
const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false });
export class TeamError extends Error {}
export class TeamFolderError extends TeamError {
  constructor(message: string, readonly next?: string) { super(message); }
}
// A user-private group and umask 002 are common on Linux. Only the
// mailbox, its receipts and its contents require owner-only permissions.
export function checkTeamAccess(s: { uid: number; mode: number }, label: string, privateOnly = false) {
  if (process.platform === "win32") return;
  if (s.uid !== process.getuid?.()) throw new TeamFolderError("Team setup requires you to own " + label + ".");
  if (s.mode & (privateOnly ? 0o077 : 0o002))
    throw new TeamFolderError("Team setup requires " + label + (privateOnly
      ? " to be private to you." : " to have no write access for others (o+w)."));
}
function checkFile(path: string) {
  const s = stat(path);
  if (!s?.isFile() || s.nlink !== 1 || s.size > limit) throw new Error("unsafe team state");
  checkTeamAccess(s, "the private team file", true);
}
function directory(home: string, root: string, create: boolean | "inspect" = true) {
  let dir = realPath(home), label = home === userHome() ? "~" : "$ROUTR_HOME";
  for (const part of [".local", "state", "routr", "teams"]) {
    dir = join(dir, part);
    label += "/" + part;
    try {
      if (create === true && !stat(dir)) try { mkdirSync(dir, { mode: 0o700 }); } catch { /* verify the winner */ }
      const s = stat(dir);
      if (!s && create === "inspect") return join(root, "teams");
      if (s?.isSymbolicLink()) {
        const next = "Preserve its contents and replace the link at " + label + " with a real directory to keep team mail private.";
        throw new TeamFolderError(label + " is a link. " + next, next);
      }
      if (!s?.isDirectory()) throw new TeamFolderError("Team setup needs a folder at " + label + ". Check that you can create and open it.");
      checkTeamAccess(s, label, part === "teams");
    } catch (error) {
      if (error instanceof TeamFolderError) throw error;
      throw new TeamFolderError("Cannot open " + label + ". Check your access to that folder.");
    }
  }
  if (realPath(root) !== dirname(dir)) throw new Error("state moved");
  return dir;
}
function valid(value: unknown, project: string): value is State {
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
  return exact(s, keys) && s.format === 1 && s.project === project && validMembers(s.members) &&
    validPairs(s.pairs, s.members) && validMail(s.messages, s.members, s.pairs);
}
// The snapshot points at immutable batches of replay digests. Write the
// batch first so a crash leaves the old snapshot authoritative. New worker runs and
// clear aliases still consult history. A resumed lead needs only the live snapshot.
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
function retired(dir: string, project: string, head: string | undefined): Archived {
  return (...keys) => {
    let id = head;
    while (id) {
      const path = join(dir, id + ".retired");
      checkFile(path);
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
  // A pair outlives a revocation while its workers or its notes remain.
  s.pairs = s.pairs.filter(p => live.has(p.left) && live.has(p.right) ||
    links.has(p.left + p.right) || links.has(p.right + p.left));
  const keys = takeRetired(s, referenced, minimum);
  if (!keys) return;
  const batch = { project: s.project, previous: s.archive ?? null, keys };
  s.archive = hash(JSON.stringify(batch) + "\n");
  return batch;
}

export const teamDirectory = (create = true) => directory(ownRoot(), STATE_DIR(), create);
// Inspect receipts without creating routr's folders during doctor or uninstall preview.
export function registrationDirectory(root: string) {
  const dir = join(STATE_DIR(root), "teams");
  return stat(dir) ? directory(root, STATE_DIR(root), false) : dir;
}

export type Project = ReturnType<typeof projectStore>;
class NoProject extends Error {}
export function projectStore(cwd: string, clock = Date.now, deadline?: number) {
  try { return openProject(cwd, clock, deadline); } catch (error) {
    if (error instanceof TeamError) throw error;
    throw new TeamError("unavailable", error instanceof NoProject ? { cause: error } : undefined);
  }
}
// The same, for a caller to whom a folder in no local Git project is no failure: there is no team there.
export function projectIfAny(cwd: string, clock = Date.now) {
  try { return projectStore(cwd, clock); } catch (error) { if (error instanceof TeamError && error.cause instanceof NoProject) return null; throw error; }
}
function openProject(cwd: string, clock: () => number, deadline?: number) {
  const path = realPath(cwd), project = localProject(path, deadline);
  // No project where the folder is in no checkout at all. A checkout Git could not describe just now is a failure.
  if (!project) throw outsideGit(path) ? new NoProject("no project") : new Error("project unavailable");
  return { ...mailbox(project, clock, path), path };
}

// Doctor checks the same snapshot as a lead command without creating a
// mailbox, taking a guard or publishing maintenance on an existing one.
export function teamStoreStatus(cwd: string): { status: "outside_git" | "empty" | "readable" | "unavailable"; issue?: string } {
  try {
    const project = projectOnDisk(cwd);
    if (project === null) return { status: "outside_git" };
    if (project) {
      if (!stat(directory(ownRoot(), STATE_DIR(), "inspect"))) return { status: "empty" };
      const store = mailbox(project, Date.now, cwd, false);
      store.read(() => undefined);
      return { status: stat(join(store.root, "teams", project + ".json")) ? "readable" : "empty" };
    }
  } catch (error) {
    if (error instanceof TeamFolderError) return { status: "unavailable", issue: error.message };
  }
  return { status: "unavailable" };
}

// A worker can run outside its lead's checkout. The launch record and shell
// agree on the project's digest. Only a member of this exact run may use it.
export function workerProject(record: Record<string, unknown>, clock: () => number) {
  const project = record.team_project;
  if (project === undefined && typeof record.cwd === "string") return projectIfAny(record.cwd, clock);
  if (!digest(project)) throw new TeamError("unavailable");
  return mailbox(project, clock);
}
// No Git process or directory creation on the answer path.
export function mailboxHere(cwd: string, clock = Date.now) {
  const project = projectOnDisk(cwd);
  if (project) return mailbox(project, clock, cwd, false);
}
// A turn-end watcher has only the project digest. Never create a missing team folder.
export function watcherMailbox(project: string, clock = Date.now) {
  if (!digest(project)) throw new TeamError("unavailable");
  return mailbox(project, clock, undefined, false);
}
export type Mailbox = ReturnType<typeof mailbox>;
// A call's mark: the session and the route its hook saw, as digests, and when, in milliseconds. A server's
// line: a digest of its own random id.
const notes = {
  call: { name: /^call-[a-f0-9]{64}$/, text: /^[a-f0-9]{128}[0-9]{16}$/, size: 144, age: 60 * 60_000 },
  server: { name: /^server-[a-f0-9]{64}$/, text: /^[a-f0-9]{64}$/, size: 64, age: 7 * 24 * 60 * 60_000 },
};
function mailbox(project: string, clock: () => number, path?: string, create = true) {
  const home = ownRoot(), root = STATE_DIR(), dir = directory(home, root, create), identity = folderId(dir, { link: true }), file = join(dir, project + ".json");
  function verify() {
    if (!identity || root !== STATE_DIR() || directory(home, root, false) !== dir || identity !== folderId(dir, { link: true }) ||
      path !== undefined && !stillInProject(path, project)) throw new Error("project changed");
  }
  function edit<T>(fn: (state: State, now: number, archived: Archived) => T, onFull?: (state: State) => T, readOnly = false): T {
    let result!: T;
    try {
      verify();
      // A reader needs just one atomically published snapshot. Even taking the guard writes a file.
      const transaction = () => {
        const present = stat(file);
        if (present) checkFile(file);
        const state: unknown = present ? readJsonFile(file).value : { format: 1, project, members: [], messages: [], pairs: [] };
        const now = clock();
        // Drop obsolete top-level fields from development snapshots before checking the current shape.
        const record = fields(state);
        let migrated = false;
        for (const key of ["excluded", "leads", "permits"]) if (Object.hasOwn(record, key)) {
          delete record[key];
          migrated = true;
        }
        if (!valid(state, project) || !timestamp(now)) throw new Error("invalid team state");
        const before = readOnly ? "" : JSON.stringify(state);
        // An older full mailbox can lack room for /clear. Never increase that shortfall.
        const usage = (json: string) => {
          const bytes = Buffer.byteLength(json) + 1 + mailReserve(state.messages);
          const base = bytes + memberReserve(state.members, state.archive, { clear: false });
          return { base, total: bytes + memberReserve(state.members, state.archive) };
        };
        const prior = readOnly ? null : usage(before);
        expirePaused(state.members, now);
        expire(state, now);
        result = fn(state, now, retired(dir, project, state.archive));
        if (result instanceof Promise || !readOnly && !valid(state, project)) throw new Error("invalid team change");
        // Polls see expiry but never publish maintenance or presence.
        if (!prior) { verify(); return true; }
        let batch = compact(state), after = JSON.stringify(state);
        const fits = () => {
          const next = usage(after);
          return next.base <= limit && next.total <= Math.max(limit, prior.total);
        };
        // At capacity even one predecessor may need to move out of line.
        // Keep a single batch per edit so its predecessor is always durable.
        if (before !== after && !fits()) {
          if (!batch) {
            batch = compact(state, 1);
            after = JSON.stringify(state);
          }
          // Learning a queue address must not cost an older, full mailbox its reads.
          // Drop only a new or changed address. Never discard another lead's waiting line.
          if (!fits() && state.members.some(m => m.queue)) {
            const old: State = JSON.parse(before);
            const homes = new Map(old.members.map(m => [m.id, m.queue?.home]));
            for (const m of state.members) if (m.queue && homes.get(m.id) !== m.queue.home) delete m.queue;
            after = JSON.stringify(state);
          }
          // Apply the smaller fallback under the same guard so another edit
          // cannot change the member between the two attempts.
          if (onFull && !fits()) {
            result = onFull(state);
            if (result instanceof Promise || !valid(state, project)) throw new Error("invalid team change");
            after = JSON.stringify(state);
          }
          if (!fits()) throw new Error("cannot publish");
        }
        verify();
        if (migrated || before !== after) {
          if (stat(file + ".tmp." + process.pid)) throw new Error("cannot publish");
          if (batch) {
            const path = join(dir, state.archive + ".retired");
            if (stat(path)) {
              checkFile(path);
              if (hash(readFileSync(path, "utf8")) !== state.archive) throw new Error("archive changed");
            } else {
              if (stat(path + ".tmp." + process.pid)) throw new Error("cannot archive");
              writeJsonAtomic(path, batch, { mkdir: false, preserveOnError: true, mode: 0o600 });
            }
          }
          writeJsonAtomic(file, state, { mkdir: false, preserveOnError: true, mode: 0o600 });
        }
        return true;
      };
      if (readOnly) transaction();
      else if (!underGuard(file, transaction)) throw new TeamError("busy");
    } catch (error) {
      // Never include a path, JSON fragment or a caller-supplied value in a failure.
      if (error instanceof TeamError) throw error;
      throw new TeamError("unavailable");
    }
    return result;
  }
  const read = <T>(fn: (state: State, now: number) => T) => edit((s, now) => fn(s, now), undefined, true);
  // Two kinds of small file beside the snapshots, so that no snapshot's shape changes for them and a server
  // started by an earlier routr reads the same snapshot as before:
  //   call-<digest>    what a hook saw of one tool call, for the server that gets the call; taken once
  //   server-<digest>  which server of one harness process connected last
  // Only a file routr itself could have written is read or removed: its exact name, a regular private file of
  // the exact size, never through a link. Anything else in the folder is left alone.
  const note = (kind: keyof typeof notes, key: string) => {
    if (!digest(key)) throw new TeamError("unavailable");
    verify();
    return join(dir, kind + "-" + key);
  };
  // The note's text; nothing where there is none; false where something is there that routr did not write.
  function readNote(kind: keyof typeof notes, file: string) {
    const { size, text } = notes[kind];
    let fd: number | undefined;
    try {
      // A link is turned away by the look before the open, and where the system can, by the open itself.
      // The other checks are of the entry that is read.
      const seen = stat(file);
      if (!seen) return;
      if (!seen.isFile()) return false;
      fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      const s = fstatSync(fd);
      if (!s.isFile() || s.nlink !== 1 || s.size !== size) return false;
      checkTeamAccess(s, "the private team file", true);
      const bytes = Buffer.alloc(size);
      if (readSync(fd, bytes, 0, size, 0) !== size) return false;
      const value = bytes.toString("latin1");
      return text.test(value) && value;
    } catch { return false; } finally { if (fd !== undefined) closeSync(fd); }
  }
  function writeNote(kind: keyof typeof notes, key: string, value: string) {
    if (!notes[kind].text.test(value)) throw new TeamError("unavailable");
    const file = note(kind, key), now = Date.now();
    // A call the person refused never reaches a server, and a harness process that ended left its line: each
    // goes, once old, when a later one is written.
    for (const name of readdirSync(dir)) {
      const of = (Object.keys(notes) as (keyof typeof notes)[]).find(k => notes[k].name.test(name));
      if (!of) continue;
      try { const s = stat(join(dir, name)); if (s?.isFile() && s.mtimeMs < now - notes[of].age) unlinkSync(join(dir, name)); } catch { /* another process removed it */ }
    }
    // Written again, the later word stands.
    if (stat(file)) unlinkSync(file);
    writeFileSync(file, value, { mode: 0o600, flag: "wx" });
  }
  const mark = (key: string, value: string) => writeNote("call", key, value);
  function take(key: string) {
    const file = note("call", key), value = readNote("call", file);
    if (value) try { unlinkSync(file); } catch { return false as const; }
    return value;
  }
  const claim = (key: string, value: string) => writeNote("server", key, value);
  const claimed = (key: string) => readNote("server", note("server", key));
  return { edit, read, mark, take, claim, claimed, root, project };
}

// A worker's command and its lead's tool can meet at the guard. Retry only a
// synchronous transaction refused before publication.
// No lock survives the delay. Repeat all caller and address checks on each attempt.
export async function retryBusy<T>(transaction: () => T, retries: 4 | 8 | "mail" = 4,
  verify?: () => Promise<boolean>, signal?: AbortSignal, deadline = Infinity) {
  // Frequent worker polls can occupy the guard on each of eight sparse
  // attempts. Keep the same 1,275 ms backoff, with a 60 ms ceiling for mail.
  const attempts = retries === "mail" ? 24 : retries;
  for (let i = 0; ; i++) {
    if (signal?.aborted || performance.now() >= deadline) throw new TeamError("unavailable");
    if (verify && !await verify()) throw new TeamError("unavailable");
    try { return transaction(); }
    catch (error) {
      if (!(error instanceof TeamError) || error.message !== "busy" || i === attempts) throw error;
      const remaining = Math.floor(deadline - performance.now());
      if (remaining < 1) throw new TeamError("unavailable");
      const delay = 5 * (2 ** i);
      await sleep(Math.min(remaining, retries === "mail" ? 60 : Infinity, delay), undefined, { signal });
    }
  }
}
