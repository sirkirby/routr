// One bounded project snapshot. Publishing a delivery, a receipt or a membership change is
// one rename. A crash leaves either version usable. Never wait for a harness under this guard.
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fields } from "../platform/fields.ts";
import { localCheckout, outsideGit, projectOnDisk, stillInProject } from "../platform/git-checkout.ts";
import { folderId, ownRoot, readJsonFile, realPath, STATE_DIR, underGuard, writeJsonAtomic } from "../platform/state-files.ts";
import { leadHarness, leadHarnesses } from "./leads.ts";
import { chosen, followInstallation, validLeads, validStart, type Participation } from "./participation.ts";
import { activePermits, permitReserve, validPermits, type Permit } from "./permits.ts";
import { validPairs, type Pair } from "./peers.ts";
import { expire, mailReserve, validMail, type Message } from "./mail.ts";
import { digest, exact, expirePaused, identifier, newId, memberReserve, takeRetired, timestamp, validMembers, type Archived, type Member } from "./participants.ts";

// Leads track the installation generation per harness. An old exclusion is readable but has no effect.
export type State = { format: 1; excluded?: true; leads?: Record<string, Participation>; archive?: string; prunedThrough?: number; project: string; members: Member[]; messages: Message[]; pairs: Pair[]; permits?: Permit[] };
const limit = 8 * 1024 * 1024;
const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false });
export class TeamError extends Error {}
export class TeamFolderError extends TeamError {}
// A user-private group and umask 002 are common on Linux. Only the
// mailbox, its receipts and its contents require owner-only permissions.
export function checkTeamAccess(s: { uid: number; mode: number }, label: string, privateOnly = false) {
  if (process.platform === "win32") return;
  if (s.uid !== process.getuid?.()) throw new TeamFolderError("Team setup requires you to own " + label + ".");
  if (s.mode & (privateOnly ? 0o077 : 0o002))
    throw new TeamFolderError("Team setup requires " + label + (privateOnly
      ? " to be private to you." : " to have no write access for others (o+w)."));
}
function check(path: string, folder: boolean, privateOnly = true, label = "the private team file") {
  const s = stat(path);
  if (!s || (folder ? !s.isDirectory() : !s.isFile() || s.nlink !== 1 || s.size > limit))
    throw new Error("unsafe team state");
  checkTeamAccess(s, label, privateOnly);
}
function directory(home: string, root: string, create = true) {
  let dir = realPath(home), label = "~";
  for (const part of [".local", "state", "routr", "teams"]) {
    dir = join(dir, part);
    label += "/" + part;
    if (create && !stat(dir)) try { mkdirSync(dir, { mode: 0o700 }); } catch { /* verify the winner */ }
    check(dir, true, part === "teams", label);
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
  if (Object.hasOwn(s, "excluded")) {
    if (s.excluded !== true) return false;
    keys.push("excluded");
  }
  let leads: State["leads"];
  if (Object.hasOwn(s, "leads")) {
    if (!validLeads(s.leads)) return false;
    leads = s.leads;
    keys.push("leads");
  }
  if (Object.hasOwn(s, "permits")) {
    if (!validPermits(s.permits)) return false;
    keys.push("permits");
  }
  return exact(s, keys) && s.format === 1 && s.project === project && validMembers(s.members) &&
    !s.members.some(m => m.route && !chosen({ leads }, m.harness)) &&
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
  // A pair outlives a revocation while its workers or its notes remain.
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
  const data = fields(readJsonFile(file).value);
  if (!exact(data, ["generation"]) || data.generation !== null && !identifier(data.generation)) throw new Error();
  return data.generation;
}

// Global installation changes never enumerate projects. The only shared
// critical section with mail is the final check and atomic publication.
export const teamDirectory = (create = true) => directory(ownRoot(), STATE_DIR(), create);
// Changes to a harness installation and every publication that depends on it take the same guard.
function setting(dir: string, harness: string) {
  if (!leadHarness(harness)) throw new Error("no lead harness");
  return join(dir, harness + "-automatic.json");
}
const switches = (dir: string) => join(dir, "automatic");
// A read-only installation check, including for uninstall before it
// creates a state folder. Use the same validation as delivery.
export function installationStatus(root: string, harness: string) {
  const dir = join(STATE_DIR(root), "teams"), file = setting(dir, harness);
  if (!stat(dir)) return { dir, recorded: false, enabled: false };
  const checked = directory(root, STATE_DIR(root));
  return { dir: checked, recorded: !!stat(file), enabled: !!installation(file) };
}
export function automatic(enable: boolean | undefined, harness: string) {
  try {
    if (enable === undefined) return installationStatus(ownRoot(), harness).enabled;
    const dir = teamDirectory(), file = setting(dir, harness);
    let generation: string | null = null;
    if (typeof enable !== "boolean") throw new Error();
    if (!underGuard(switches(dir), () => {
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
export function finishTeamRemoval(harness: string) {
  const dir = teamDirectory(), file = setting(dir, harness);
  if (!underGuard(switches(dir), () => {
    if (installation(file)) throw new TeamError("unavailable");
    if (stat(file)) unlinkSync(file);
    return true;
  })) throw new TeamError("busy");
}

export type Project = ReturnType<typeof projectStore>;
class NoProject extends Error {}
// `harness`: the lead harness the caller is, whose damaged switch stops it; "project" for a caller that is none.
export function projectStore(cwd: string, clock = Date.now, harness: string) {
  try { return openProject(cwd, clock, harness); } catch (error) {
    if (error instanceof TeamError) throw error;
    throw new TeamError("unavailable", error instanceof NoProject ? { cause: error } : undefined);
  }
}
// The same, for a caller to whom a folder in no local Git project is no failure: there is no team there.
export function projectIfAny(cwd: string, clock = Date.now, harness: string) {
  try { return projectStore(cwd, clock, harness); } catch (error) { if (error instanceof TeamError && error.cause instanceof NoProject) return null; throw error; }
}
function openProject(cwd: string, clock: () => number, harness: string) {
  const path = realPath(cwd), found = localCheckout(path);
  // No project where the folder is in no checkout at all. A checkout Git could not describe just now is a failure.
  if (!found) throw outsideGit(path) ? new NoProject("no project") : new Error("project unavailable");
  const { project, root: checkout } = found;
  return { ...mailbox(project, clock, harness, path), path, checkout };
}

// Doctor checks the same snapshot as a lead command without creating a
// mailbox, taking a guard or publishing maintenance on an existing one.
export function teamStoreStatus(cwd: string) {
  try {
    const project = projectOnDisk(cwd);
    if (project === null) return "outside_git";
    if (project) {
      if (!stat(join(STATE_DIR(), "teams"))) return "empty";
      const store = mailbox(project, Date.now, "project", cwd, false);
      store.read(() => undefined);
      return stat(join(store.root, "teams", project + ".json")) ? "readable" : "empty";
    }
  } catch { /* Don't echo a path or mailbox data. */ }
  return "unavailable";
}

// A worker can run outside its lead's checkout. The launch record and shell
// agree on the project's digest. Only a member of this exact run may use it.
export function workerProject(record: Record<string, unknown>, clock: () => number) {
  const project = record.team_project;
  if (project === undefined && typeof record.cwd === "string") return projectIfAny(record.cwd, clock, "project");
  if (!digest(project)) throw new TeamError("unavailable");
  return mailbox(project, clock, "project");
}
// No Git process or directory creation on the answer path.
export function mailboxHere(cwd: string, clock = Date.now, harness = "project") {
  const project = projectOnDisk(cwd);
  if (project) return mailbox(project, clock, harness, cwd, false);
}
// A turn-end watcher has only the project digest. Never create a missing team folder.
export function watcherMailbox(project: string, clock = Date.now) {
  if (!digest(project)) throw new TeamError("unavailable");
  return mailbox(project, clock, "project", undefined, false);
}
export type Mailbox = ReturnType<typeof mailbox>;
function mailbox(project: string, clock: () => number, harness: string, path?: string, create = true) {
  const home = ownRoot(), root = STATE_DIR(), dir = directory(home, root, create), identity = folderId(dir, { link: true }), file = join(dir, project + ".json");
  // Both choices serialize with project publication under the original guard.
  const control = switches(dir);
  // A damaged switch blocks its own harness. Other participants treat it as
  // off and retire that route. Excluding the whole project remains possible.
  function permission(key: string) {
    try { return installation(setting(dir, key)); }
    catch (error) {
      if (key === harness) throw error;
      return null;
    }
  }
  const permissions = () => Object.fromEntries(leadHarnesses().map(key => [key, permission(key)]));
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
        if (present) check(file, false);
        const state: unknown = present ? readJsonFile(file).value : { format: 1, project, members: [], messages: [], pairs: [] };
        const now = clock();
        if (!valid(state, project) || !timestamp(now)) throw new Error("invalid team state");
        const before = readOnly ? "" : JSON.stringify(state), allowed = permissions();
        const verifyPermissions = () => {
          if (JSON.stringify(permissions()) !== JSON.stringify(allowed)) throw new Error("installation changed");
        };
        // The first approval and /clear added reservations at different
        // times. An older full mailbox can use the slots it already had.
        // Any shortfall in a newer reservation may shrink but never grow.
        const usage = (json: string) => {
          const bytes = Buffer.byteLength(json) + 1 + mailReserve(state.messages);
          const base = bytes + memberReserve(state.members, state.archive, { clear: false });
          const slot = permitReserve(state.permits);
          return { base, approval: base + slot, total: bytes + slot + memberReserve(state.members, state.archive) };
        };
        const prior = readOnly ? null : usage(before);
        followInstallation(state, allowed, harness);
        expirePaused(state.members, now);
        expire(state, now);
        for (const choice of Object.values(state.leads ?? {})) choice.starts = choice.starts.filter(s => validStart(s, now));
        if (state.permits) state.permits = activePermits(state.permits, now);
        result = fn(state, now, retired(dir, project, state.archive));
        if (result instanceof Promise || !readOnly && !valid(state, project)) throw new Error("invalid team change");
        // Polls see expiry and withdrawals but never publish maintenance or presence.
        if (!prior) { verify(); verifyPermissions(); return true; }
        if (!state.permits?.length) delete state.permits;
        let batch = compact(state), after = JSON.stringify(state);
        const fits = () => {
          const next = usage(after);
          return next.base <= limit && next.approval <= Math.max(limit, prior.approval) && next.total <= Math.max(limit, prior.total);
        };
        // At capacity even one predecessor may need to move out of line.
        // Keep a single batch per edit so its predecessor is always durable.
        if (before !== after && !fits()) {
          if (!batch) {
            batch = compact(state, 1);
            after = JSON.stringify(state);
          }
          // Reduce the pending change under the same guard. A second edit
          // would leave a window for a call the first edit meant to revoke.
          if (onFull && !fits()) {
            result = onFull(state);
            if (result instanceof Promise || !valid(state, project)) throw new Error("invalid team change");
            after = JSON.stringify(state);
          }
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
          verifyPermissions();
          if (before !== after) writeJsonAtomic(file, state, { mkdir: false, preserveOnError: true, mode: 0o600 });
          return true;
        };
        return Object.values(allowed).some(Boolean) && before !== after ? underGuard(control, publish) : publish();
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
  return { edit, read, root, project };
}

// A worker's command and its lead's tool can meet at the guard. Retry only a
// synchronous transaction refused before publication.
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
