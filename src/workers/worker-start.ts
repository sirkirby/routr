// What starting a worker of routr's own (headless, or in a core terminal) takes before it runs: what refuses it, nothing
// written yet, and then its run folder and worktree, taken back whole if the start stops before anything ran. Each backend
// adds what it runs and how; `where` says, in its refusals, where this lead is.
import { fields } from "../platform/fields.ts";
import type { LaunchArgs } from "../launch/launch.ts";
import type { LaunchResult } from "../launch/launch-answer.ts";
import type { notReady } from "../harnesses/harnesses.ts";
import type { Config, loadConfig } from "../setup/config.ts";
import { warning } from "../cli/warnings.ts";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canConnect, privateDir } from "./channel.ts";
import { recordStore, runDir } from "./worker-record.ts";
import { lockIsStale, UNINSTALL_LOCK } from "../platform/state-files.ts";
import { copyInto, makeWorktree, newWorktree, unmakeWorktree } from "../platform/worktree.ts";
import { HARNESSES } from "../harnesses/harnesses.ts";
import { configOf, workerDisabled } from "../setup/config.ts";
import { OFF } from "../cli/wording.ts";

// A lead's sandbox carries over to what it starts (prototype p36, 2026-10-22): inside Claude Code's Bash sandbox a
// worker could not write routr's state folder or reach api.anthropic.com, and inside Codex's (workspace-write) it could
// not write that folder and `claude` said "Not logged in", its Keychain hidden. Each says it is there.
const SANDBOXES = [["SANDBOX_RUNTIME", "Claude Code's Bash sandbox"], ["CODEX_SANDBOX", "Codex's sandbox"]];
// One that names itself, or one seen by what it does: a command that may not open a connection reaches no worker's
// channel and no terminal, whatever its harness calls the sandbox (Codex's on Linux names none).
export const sandboxOf = async (env: NodeJS.ProcessEnv) => SANDBOXES.find(([k]) => env[k])?.[1] ?? (await canConnect() ? null : "a sandbox that keeps it from opening connections");
const SANDBOXED = (which: string) => `this command runs inside ${which}, and a worker started from there cannot write routr's state or reach its provider; run it outside the sandbox (in Claude Code, as a command the sandbox does not wrap; in Codex, with sandbox_mode danger-full-access or an approved escalation)`;
export const refuseSandbox = async (env: NodeJS.ProcessEnv) => { const sandbox = await sandboxOf(env); if (sandbox) throw new Error(SANDBOXED(sandbox)); };
const TAKEN = (name: string) => `a worker named ${name} exists; finish it with routr cleanup --worker ${name}, or choose another --name`;
export const refuseTaken = (name: string) => { if (existsSync(runDir(name))) throw new Error(TAKEN(name)); };

// The flags and the task a worker of routr's own needs, or refuses. `where`: "outside herdr", and how it runs there.
export function refuseInputs(o: LaunchArgs, prompt: string | null, { where, runs }: { where: string; runs: string }): asserts prompt is string {
  for (const f of ["pane", "direction"] as const) if (o[f] != null) throw new Error(`--${f} needs herdr; ${where} a worker ${runs}, with no pane`);
  if (prompt == null) throw new Error(`${where} a worker starts with its task: pass --task-file (or --task) and --advice`);
}
// The user's setting for this subscription, its sign-in, and (Kiro) its model id: asked last, as asking a signed-out
// harness anything can open its sign-in.
export async function refuseSettings(o: LaunchArgs, out: LaunchResult, { settings, ready, checkListed = async () => {} }: { settings(): Config | ReturnType<typeof loadConfig>; ready: typeof notReady; checkListed?(): Promise<void> }) {
  const loaded = settings(), config = configOf(loaded);
  out.warnings.push(...("notes" in loaded ? loaded.notes : []));
  if (workerDisabled(config, o)) throw new Error(OFF.launch(o.account ? o.subscription : HARNESSES[o.kind].label, o.subscription ?? o.kind));
  const signedOut = await ready(o.account ?? o.kind);
  if (signedOut) throw new Error(`${HARNESSES[o.kind].label} cannot take work: ${signedOut}`);
  await checkListed();
  return config;
}

// The run folder of a new worker, reserved by its name: made whole, owner-only, or refused when one exists.
// Made first, then the uninstall lock looked at: uninstall takes its lock first, then looks for run folders, so
// one of the two always sees the other. Each reservation writes its own random token into its folder,
// exclusively, before anything else, and only the launch whose token is there removes that folder (takeRun's
// unreserve, below). An uninstall releases its lock only once everything else in its state folder is gone, so
// when this call finds no lock, any earlier uninstall has finished removing: the token still being there then
// means the folder is this call's for good (a later uninstall takes its lock first and sees it). Found held, it
// backs out by removing nothing: the uninstall running removes the folder, or, if it came after that
// uninstall's sweep, keeps its own state folder and says so. (an identity by device, inode and birth time, and
// a token checked and then acted on by path, each left a moment where another launch's folder could be taken
// for this one's.)
export const OWNER = ".reserved-by";
export const ownedBy = (dir: string, token: string) => { try { return readFileSync(join(dir, OWNER), "utf8") === token; } catch { return false; } };
export function reserve(name: string, { beforeOwn = () => {}, afterOwn = () => {}, beforeBackout = () => {} } = {}) {
  const store = recordStore();
  privateDir(store.dir);
  const dir = store.runDir(name), token = randomUUID().replace(/-/g, "");
  mkdirSync(dir, { mode: 0o700 }); // not recursive: EEXIST when that name is taken
  beforeOwn(); // a test acts here: as if this call paused while uninstall and another launch ran
  try { writeFileSync(join(dir, OWNER), token, { flag: "wx", mode: 0o600 }); } // EEXIST: another reservation's folder
  catch (e) { if (fields(e).code === "ENOENT") throw new Error(`${name}'s run folder was removed while launch was making it; run launch again`); throw e; }
  afterOwn(); // and here
  let held = false;
  try { held = existsSync(UNINSTALL_LOCK()) && !lockIsStale(UNINSTALL_LOCK()); } catch { held = existsSync(UNINSTALL_LOCK()); }
  if (held) {
    beforeBackout(); // and here
    throw new Error("routr is being uninstalled on this machine: no worker can start now");
  }
  if (!ownedBy(dir, token)) throw Object.assign(new Error(`a worker named ${name} exists`), { code: "EEXIST" });
  return { dir, token };
}

// The name reserved and the worktree made, its copies in: `{ dir, wt, unreserve }`. `unreserve` takes back what this
// launch wrote, and nothing started. Only while it is still this reservation's (its token): never a folder another
// launch of that name made since. A failure anywhere here leaves nothing.
export async function takeRun(o: LaunchArgs, out: LaunchResult, plannedTree: Parameters<typeof newWorktree>[1] | null) {
  let dir, token;
  try { ({ dir, token } = reserve(o.name)); }
  catch (e) {
    if (fields(e).code === "EEXIST") throw new Error(TAKEN(o.name));
    if (fields(e).code === "EPERM" || fields(e).code === "EACCES") throw new Error(SANDBOXED("a sandbox, or a folder routr cannot write"));
    throw e;
  }
  let wt: ReturnType<typeof newWorktree> | null = null;
  const unreserve = async () => { if (wt) await unmakeWorktree(wt, out); try { if (ownedBy(dir, token)) rmSync(dir, { recursive: true, force: true }); } catch {} out.worker = null; };
  try {
    if (plannedTree) {
      wt = newWorktree({ worktree: o.worktree!, base: o.base }, plannedTree, out.cwd);
      await makeWorktree(wt, out);
      // A worktree holds tracked files only: --copy brings named untracked files across, at the same relative path.
      for (const rel of o.copy ?? []) {
        const from = join(out.cwd, rel);
        if (!existsSync(from)) { out.warnings.push(warning("copy_missing", `--copy ${rel}: not found in ${out.cwd}; skipped`)); continue; }
        copyInto(from, wt.path, rel, wt);
        out.steps.push({ step: "copy", ok: true, detail: `Copied ${rel} into the worktree` });
      }
      out.cwd = wt.path;
      out.worktree = { branch: wt.branch, ...(o.base ? { base: o.base } : {}), path: wt.path, workspace: null };
      out.steps.push({ step: "worktree", ok: true, detail: `Created ${wt.path} on branch ${o.worktree}${o.base ? ` from ${o.base}` : ""}` });
    }
  } catch (e) { await unreserve(); throw e; }
  return { dir, wt, unreserve };
}
// How a record names the worktree a launch made.
export const worktreeRecord = (wt: ReturnType<typeof newWorktree> | null) => (wt ? { worktree: { branch: wt.branch, base: wt.base, path: wt.path, source: wt.source, start: wt.start, folder: wt.folder } } : {});
