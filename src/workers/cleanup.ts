// Cleanup: finish a worker in one call, so its worktree and pane do not outlive it. The guide used to give this
// as two herdr steps, close the pane and then `herdr worktree remove`, and that order cannot work: a launch's
// worktree pane is its workspace's only pane, closing it closes the workspace, and herdr's remove finds a
// worktree only by an open workspace (measured on herdr 0.9.3, 2026-10-07: `workspace_not_found`, worktree left
// on disk). One lead's repository held 25 such worktrees, none with an open workspace. routr checks, removes,
// and says what it kept. What a removal keeps: a worktree is removed only when it has no change git sees, no
// file git is told not to check, every untracked file in it is an exact copy of the same file in the main
// checkout (what `launch --copy` put there), and the commit it is on is held by a branch or tag (a branch is
// kept unless --delete-branch is given and git agrees it is merged). Files git ignores go with the folder, as
// `git worktree remove` does: checking them would refuse nearly every worktree (node_modules, build output), so
// the guide tells the lead. Nothing runs in it either: herdr's remove closes the workspace and stops whatever
// is running there without asking (measured: a `sleep` in the pane was killed). Neither herdr nor git has a
// remove-if-unchanged, so right before the removal the commit is compared with the one checked and then the
// panes are read again, last: a commit made after that comparison, or a worker started after that read, is the
// limit this narrows and does not close.
import { isDeepStrictEqual } from "node:util";
import { dropCopy, sameFile } from "../platform/worktree-copy.ts";
import { warning } from "../cli/warnings.ts";
import { commandTrace, cleanupLink } from "../observability/traces.ts";
import { configOf, oneReading } from "../setup/config.ts";
import { lstatSync, readdirSync, readFileSync, rmdirSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { displayCommand, doNext, optionSaid, runNext, templateCommand } from "../cli/next.ts";
import { BRANCH, herdrWorktreeFolder, runHerdr } from "../platform/herdr.ts";
import { count } from "../cli/wording.ts";
import { answer } from "../cli/output.ts";
import { callHerdr, callGit, gitLost, processError, processSteps } from "../platform/process-boundary.ts";
import { probe } from "../platform/processes.ts";
import { folderId, realOr, WORKTREES_DIR, worktreeFolder } from "../platform/state-files.ts";
import { callHc, client, getTerminal, isAddress } from "../platform/hc.ts";
import { WORKER_LABEL } from "../platform/herdr-ids.ts";
import { recordStore, validSocket, WORKER_NAME } from "./worker-record.ts";
import { inCore } from "../launch/backends.ts";
import { retirePane } from "./backends/backend-pane-worker.ts";
// A pane worker's record goes with its pane or its worktree when cleanup is named either: the name is free again, and
// no wait reports the worker lost. Only records of the herdr session cleanup runs in, each removed under its lock while
// it is still the record matched. `own`: the worker `cleanup --worker` is finishing, whose record that command removes.
import type { Stored } from "./worker-record.ts";
import type { Step } from "../cli/next.ts";
import type { Options } from "../launch/launch.ts";
import { terminalId } from "../platform/herdr-ids.ts";
import { fields } from "../platform/fields.ts";
import { resultOf } from "../platform/process-boundary.ts";

type Pane = { pane_id: string; terminal_id?: string; workspace_id?: string; agent_status: string };
type Space = { workspace_id: string; worktree?: { checkout_path: string; repo_root?: string; is_linked_worktree: boolean } };
type Tree = { path: string; branch: string | null; is_linked_worktree?: boolean; is_prunable?: boolean; is_detached?: boolean; open_workspace_id?: string | null };
type Listed = { source?: { source_checkout_path?: string; repo_root?: string }; worktrees?: Tree[] };
type Brief = Pick<Tree, "path" | "branch"> & { workspace?: string | null; detached?: boolean };
type Next = Step | Step[];
export type Cleanup = { ok: boolean; state: "failed" | "refused" | "listed" | "removed" | "planned" | "closed" | "absent"; ran: string[];
  next: Step[]; warnings: string[]; steps: { step: string; ok: boolean; detail: string }[];
  unavailable: { part: string; pane?: string; path?: string; why: string; code: string }[];
  name?: string; pane?: string; cwd?: string; error?: string; headline?: string; worktree?: Brief; branch?: {name: string; deleted: boolean};
  worktrees?: (Brief & { removable: boolean; why?: string })[] };
type Settings = Pick<Options, "settings" | "hc" | "env" | "run"> & { git?: typeof gitIn; linked?: typeof linkedWorktree; assertOwned?(): void;
  ownWorker?: unknown; ownWorkerName?: string; ownFolder?: string | null; ownBranch?: string; ownTerminal?: string; settleMs?: number };
type Remnant = { gone?: boolean; done?: boolean; final?: boolean; closing?: string | null; why?: string; next?: Next; remainder?: boolean };
type Folder = { path: string; folder?: string | null; terminal?: string; workspace?: string | null; rootReal?: string | null };
function panesOf(data: unknown): Pane[] | null {
  const rows = resultOf(data).panes;
  return Array.isArray(rows) && rows.every((p) => typeof p?.pane_id === "string" && typeof p.agent_status === "string") ? rows : null;
}
function spacesOf(data: unknown, target?: string): Space[] | null {
  const all = resultOf(data).workspaces;
  if (!Array.isArray(all)) return null;
  // Worktree removal needs a complete inventory. A single pane needs only its own unambiguous workspace.
  const rows = target === undefined ? all : all.filter((w) => w?.workspace_id === target);
  return rows.every((w) => typeof w?.workspace_id === "string" && (w.worktree == null || typeof w.worktree.is_linked_worktree === "boolean" && typeof w.worktree.checkout_path === "string")) ? rows : null;
}
function paneSession(w: Stored, env?: NodeJS.ProcessEnv) {
  if (w.herdr_socket == null) return "local"; // legacy, no saved socket
  const here = env?.HERDR_SOCKET_PATH;
  if (!validSocket(w.herdr_socket) || !here?.trim()) return "unknown";
  return w.herdr_socket === here ? "local" : "other";
}
const paneRecords = () => {
  const store = recordStore();
  return store.names().map((n) => store.read(n).worker).filter((w): w is Stored => w?.backend === "pane");
};
const forgetPaneWorkers = async (records: Stored[], env: NodeJS.ProcessEnv, own: unknown) => {
  try {
    const store = recordStore();
    for (const w of records) if (w.id !== own && paneSession(w, env) === "local") await retirePane(store, w);
  } catch {}
};

// The pane workers of this herdr session that a record gives this worktree, or this folder to work in.
const paneWorkersIn = (path: string, env: NodeJS.ProcessEnv) => {
  try {
    return paneRecords().filter((x) => ((typeof fields(x.worktree).path === "string" && realOr(String(fields(x.worktree).path)) === realOr(path)) || typeof x.cwd === "string" && realOr(x.cwd) === realOr(path))
      // Only a known different session rules a tenant out. A damaged one must reach strayFrom.
      && paneSession(x, env) !== "other");
  } catch { return []; }
};
const herdrLine = (args: string[]) => displayCommand(["herdr", ...args]);
const gitIn = (dir: string, args: string[]) => probe("git", ["-C", dir, ...args], { timeoutMs: 15000, separate: true, lost: gitLost(args) });
const real = realOr;
const few = (list: string[]) => list.slice(0, 5).join(", ") + (list.length > 5 ? ` and ${list.length - 5} more` : "");

export function parseCleanupArgs(args: string[]) {
  type Flag = "cwd" | "path" | "pane" | "worker" | "worktree";
  const o: Partial<Record<Flag, string>> & { dryRun: boolean; deleteBranch: boolean } = { dryRun: false, deleteBranch: false };
  const seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const key = args[i].replace(/^--/, "");
    if (args[i] === "--dry-run") { o.dryRun = true; continue; }
    if (args[i] === "--delete-branch") { o.deleteBranch = true; continue; }
    if (!args[i].startsWith("--") || !["cwd", "worktree", "path", "pane", "worker"].includes(key)) throw new Error(`Unknown cleanup option: ${optionSaid(args[i])}`);
    if (seen.has(key)) throw new Error(`Repeated cleanup option: --${key}`);
    seen.add(key);
    if (!args[i + 1]?.trim() || /^-\S/.test(args[i + 1])) throw new Error(`--${key} requires a value`);
    if (args[i + 1].includes("\0")) throw new Error(`--${key} must not contain NUL`);
    o[key as Flag] = args[++i];
  }
  if ([o.worktree, o.path, o.pane, o.worker].filter((v) => v != null).length > 1) throw new Error("Name one worker: --worktree, --path, --pane, or --worker");
  if (o.worker != null && !WORKER_NAME.test(o.worker)) throw new Error("--worker must be a worker's name");
  if (o.worker != null && o.cwd != null) throw new Error("--worker takes no --cwd: the worker's run folder says where its worktree is");
  if (o.worktree != null && !BRANCH.test(o.worktree)) throw new Error("--worktree must be a plain branch name");
  if (o.deleteBranch && o.worktree == null && o.path == null && o.worker == null) throw new Error("--delete-branch goes with --worktree, --path or --worker");
  if (o.pane != null && o.cwd != null) throw new Error("--pane needs no --cwd");
  return o;
}

// `git status` with -z: "XY path", and a rename or copy carries its old path as one more entry.
export function parseStatus(text: string) {
  const parts = String(text ?? "").split("\0").filter(Boolean), changed = [], untracked = [];
  for (let i = 0; i < parts.length; i++) {
    const xy = parts[i].slice(0, 2), path = parts[i].slice(3);
    if (xy === "??") untracked.push(path); else changed.push(path);
    if (/[RC]/.test(xy)) i++;
  }
  return { changed, untracked };
}

// A linked worktree's folder holds a `.git` file pointing into the repository's worktrees; the main checkout holds the
// `.git` folder itself.
export function linkedWorktree(rootReal: string, source: string) {
  try {
    if (rootReal === real(source)) return false;
    const git = join(rootReal, ".git");
    return lstatSync(git).isFile() && /^gitdir:.*[\\/]worktrees[\\/][^\\/]+\s*$/m.test(readFileSync(git, "utf8"));
  } catch { return false; }
}

// `git worktree list --porcelain` as herdr's `worktree list` gives it, for cleanup outside herdr: the first block is the
// main checkout; each other one a linked worktree, with its branch (or detached), and prunable when its folder is gone.
// No workspace is open for any of them.
export function worktreesFromGit(text: string) {
  const blocks = String(text ?? "").trim().split(/\r?\n\r?\n/).filter(Boolean);
  const all = blocks.map((b, i) => ({ path: b.match(/^worktree (.+)$/m)?.[1], branch: b.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? null,
    is_detached: /^detached$/m.test(b), is_prunable: /^prunable\b/m.test(b), is_linked_worktree: i > 0, open_workspace_id: null })).filter((w): w is typeof w & {path: string} => !!w.path);
  return { source: { source_checkout_path: all[0]?.path }, worktrees: all };
}

// `git worktree list --porcelain`: each worktree's path and the commit git recorded for it.
export function parseWorktreeHeads(text: string) {
  const heads = new Map<string, string>();
  for (const block of String(text ?? "").split(/\r?\n\r?\n/)) {
    const path = block.match(/^worktree (.+)$/m)?.[1], head = block.match(/^HEAD ([0-9a-f]+)$/m)?.[1];
    if (path && head) heads.set(path, head);
  }
  return heads;
}

// `run` is one herdr command, `git(dir, args)` one git command ({ out, err, code }, or null), and `linked` the
// linked-worktree test: seams for tests.
// For `cleanup --worker`, what the worker module checked is carried in, and checked again here at each last look, so the
// two never act on different things. `ownFolder`: the identity of the folder launch made its worktree in (one made
// again at that path is another, and is kept). `ownTerminal`: herdr's id for a pane worker's terminal: a pane named
// here is closed only while it holds that terminal, and a worktree is removed only while that terminal is in the
// worktree's own workspace, or in no pane at all. `ownBranch`: the branch launch made that worktree on, for one whose
// removal an earlier cleanup left part-way. `settleMs`: how long a folder something is still ending in is tried for.
async function cleanupBody(args: string[], { run = runHerdr, git = gitIn, env = process.env, linked = linkedWorktree, assertOwned = () => {}, hc, ownWorker, ownWorkerName, ownFolder, ownBranch, ownTerminal, settleMs = 10_000 }: Settings = {}): Promise<Cleanup> {
  // Outside herdr, worktrees are listed and removed through git alone (headless and terminal workers make theirs that
  // way). In herdr-core (the Herdr app) core's terminals show what runs in one, as herdr's panes do; anywhere else what
  // runs in a folder is not seen. The warning says which.
  const viaGit = env.HERDR_ENV !== "1", core = inCore(env), hcRun = hc ?? client;
  let target = null;
  const out: Cleanup = { ok: false, state: "failed", ran: [], next: [], steps: [], warnings: [], unavailable: [] };
  const step = (step: string, ok: boolean, detail: string) => out.steps.push({ step, ok, detail });
  const herdr = async (a: string[], tolerate = false) => {
    out.ran.push(herdrLine(a));
    const r = processSteps(out, await callHerdr(run, a, 10000));
    if (!r.ok && !tolerate) throw processError(r);
    return r;
  };
  const gitRun = async (dir: string, a: string[]) => { out.ran.push(displayCommand(["git", "-C", dir, ...a])); return callGit(git, dir, a); };
  const refuse = (why: string, next: Next) => { out.ok = false; out.state = "refused"; out.headline = `routr: kept ${out.name ?? out.worktree?.path ?? out.pane ?? out.cwd}: ${why}`; out.next.push(...(Array.isArray(next) ? next : [next])); step("refused", false, why); return out; };
  const inspect = (why: string, argv: string[]) => [runNext(why, argv), doNext("Inspect the result, resolve what kept this worker, then run cleanup again.")];
  const own = env.HERDR_PANE_ID;
  const missing = (part: string, value: string) => {
    if (!out.unavailable.some((u) => u.part === part && u[part === "pane" ? "pane" : "path"] === value)) out.unavailable.push({ part, [part === "pane" ? "pane" : "path"]: value, code: "unreadable", why: `The ${part} state could not be read. Inspect it before removing the worker.` });
  };

  // Whether anything still runs in these panes: an agent that is working or waiting at a question, or (no agent) a
  // command in the shell. Returns why not, or null.
  const busy = async (panes: Pane[]) => {
    for (const p of panes) {
      if (own && p.pane_id === own) return { why: `${p.pane_id} is your own pane`, next: doNext("Run cleanup for a worker's pane or worktree, never your own") };
      if (["working", "blocked"].includes(p.agent_status)) {
        return { why: `The agent in ${p.pane_id} is ${p.agent_status === "blocked" ? "waiting at a question" : "working"}`,
          next: [doNext("Answer the worker’s question if within scope, or let it finish before cleanup."), runNext("Wait until this worker is idle, then run cleanup again.", ["herdr", "agent", "wait", p.pane_id, "--until", "idle"])] };
      }
      if (["idle", "done"].includes(p.agent_status)) continue;
      // Not knowing what runs there is not knowing it is safe.
      const r = await herdr(["pane", "process-info", "--pane", p.pane_id], true);
      const info = fields(r.ok && resultOf(r.data).process_info);
      if (!Array.isArray(info?.foreground_processes)) { missing("pane", p.pane_id); return { why: `Could not read what runs in ${p.pane_id}`, next: inspect("Look at the pane before deciding whether cleanup is safe.", ["herdr", "pane", "read", p.pane_id]) }; }
      const others = info.foreground_processes.filter((f) => f.pid !== info.shell_pid);
      if (others.length) return { why: `${p.pane_id} is running ${count(others.length, "command")} besides its shell`, next: [runNext("Read the pane before deciding whether to let it finish or stop it.", ["herdr", "pane", "read", p.pane_id]), doNext("Let the command finish, or decide whether it is within scope to stop it, then run cleanup again.")] };
    }
    return null;
  };

  // A pane list herdr did not give whole is not an empty one.
  const paneList = async (args: string[]) => {
    const panes = panesOf((await herdr(["pane", "list", ...args])).data);
    if (!Array.isArray(panes) || panes.some((p) => typeof p?.pane_id !== "string")) throw new Error("herdr pane list: no pane list in its answer");
    return panes;
  };
  const busyIn = async (workspace: string) => busy(await paneList(["--workspace", workspace]));
  // In herdr-core: a live terminal of this machine that started in the folder, or whose program is in it now. hc's list
  // gives where each started; `get` gives where its program is and its labels. Not knowing is not knowing it is safe:
  // a `get` that fails, or that does not say where a live terminal's program is (including during startup),
  // keeps the worktree. `ownWorker`: the id of the worker `cleanup --worker` is finishing, whose
  // terminal it has ended (or, in a dry run, would end) itself.
  const terminalIn = async (path: string) => {
    const ls = await callHc(["ls", "--json"], hcRun);
    const terminals = ls.ok && fields(ls.data).terminals;
    if (!ls.ok || !Array.isArray(terminals)) { missing("terminal", path); return { why: `hc could not list its terminals (${ls.ok ? "unreadable" : ls.code}), so whether one runs in ${path} is not known`, next: inspect("Look at the core's terminals.", ["hc", "ls"]) }; }
    // Each side as given and resolved: a folder that is gone (or not made yet) keeps its link in the path (macOS /var).
    const roots = [...new Set([path, real(path)])];
    const inside = (p: unknown) => typeof p === "string" && p !== "" && [p, real(p)].some((x) => roots.some((r) => x === r || x.startsWith(r.endsWith(sep) ? r : r + sep)));
    for (const t of terminals.map(fields)) {
      if (!isAddress(t?.address) || t.address.includes("/") || t.state === "finished") continue;
      const got = await getTerminal(t.address, hcRun, 5000), d = fields(got.ok && (fields(got.data).terminal ?? got.data));
      if (!got.ok && got.code === "not_found") continue;
      if (d?.state === "finished") continue;
      if (ownWorker && fields(d.labels)[WORKER_LABEL] === ownWorker) continue;
      // A folder is a whole path: an empty or relative one says nothing about where the program is.
      const at = fields(d.foreground).cwd, unknown = !got.ok ? got.code : d?.state !== "live" || typeof at !== "string" || !at || !isAbsolute(at) ? "no_folder" : null;
      if (unknown && !inside(t.cwd)) { missing("terminal", path); return { why: `hc ${got.ok ? "did not say where terminal " + t.address + "'s program is" : `could not read terminal ${t.address} (${unknown})`}, so whether it runs in ${path} is not known`, next: inspect("Look at that terminal.", ["hc", "get", t.address]) }; }
      if (![t.cwd, d?.cwd, fields(d.foreground).cwd].some(inside)) continue;
      if (t.address === env.HC_TERMINAL_ID) return { why: `your own terminal ${t.address} is in ${path}`, next: doNext("Run cleanup from outside the worktree you are removing") };
      const id = fields(d.labels)[WORKER_LABEL], store = recordStore(), name = id ? store.names().find((n) => store.read(n).worker?.id === id) : null;
      const label = `terminal ${t.address}${typeof d?.name === "string" && WORKER_NAME.test(d.name) ? ` (${d.name})` : ""}`;
      if (id) return { why: `${label}, a routr worker's, runs in ${path}`, next: name ? runNext("Finish that worker with cleanup --worker, which ends its terminal first and then removes its worktree.", ["routr", "cleanup", "--worker", name]) : doNext(`Finish that worker with routr cleanup --worker <name> from the core that started it (routr workers lists its workers), or look at it with hc read ${t.address}.`) };
      return { why: `${label} runs in ${path}`, next: [runNext("Read the terminal before deciding whether to let it finish or end it.", ["hc", "read", t.address, "--lines", "200"]), doNext("Let it finish, or decide whether it is within scope to end it with hc kill, then run cleanup again.")] };
    }
    return null;
  };
  const headOf = async (dir: string) => { const r = await gitRun(dir, ["rev-parse", "--verify", "HEAD"]); if (r?.code !== 0) missing("worktree", dir); return r.ok ? r.out.trim() : null; };
  // Whether a branch, remote branch or tag holds `rev`. Always asked, of the commit the worktree is on now: one
  // on a branch when herdr listed it can have been detached since.
  const refArgs = (rev: string) => ["for-each-ref", "--contains", rev, "--count=1", "--format=%(refname)", "refs/heads", "refs/remotes", "refs/tags"];
  const held = async (dir: string, rev: string, path = dir) => {
    const on = await gitRun(dir, refArgs(rev));
    if (on?.code !== 0) missing("worktree", path);
    return on.ok ? Boolean(on.out.trim()) : null;
  };
  const unreadableRefs = (w: Tree, dir: string, sha: string) => ({ why: `git could not read the refs for ${w.path}`, next: inspect("Read the repository refs before deciding whether this commit is held.", ["git", "-C", dir, ...refArgs(sha)]) });
  let heads: ReturnType<typeof parseWorktreeHeads> | null = null;
  const unheld = (w: Tree, source: string, sha: string) => ({ why: `${w.path} is on a commit no branch or tag holds${sha ? ` (${sha.slice(0, 12)})` : ""}`,
    next: doNext("Keep the commit on a branch first, then run cleanup again.", templateCommand(["git", "-C", w.is_prunable ? source : w.path, "branch", "<name>", ...(sha ? [sha] : [])])) });

  // Two paths to one folder: as the file system names them, and on Windows, where a path that is gone keeps the case it
  // was written in, regardless of case, as NTFS compares them.
  const samePath = (a: string, b: string) => { const x = real(a), y = real(b); return process.platform === "win32" ? x.toLowerCase() === y.toLowerCase() : x === y; };
  // A pane worker of this folder whose terminal sits in a pane outside `workspace` (null: in any pane) would outlive
  // the folder's removal, with its record gone: the worker `--worker` names, and each worker in `tenants`.
  const strayFrom = async (path: string, workspace: string | null | undefined, tenants: Stored[], panes?: Pane[]) => {
    if (viaGit || !(ownTerminal || tenants.length)) return null;
    const damaged = tenants.filter((t) => !terminalId(t.pane_terminal) || !validSocket(t.herdr_socket));
    if (damaged.length) {
      missing("worktree", path);
      return { why: `missing or invalid terminal or session identity for ${few(damaged.map((w) => w.name))} in ${path}, so whether work is still running is unknown`,
        next: damaged.map((w) => runNext("Inspect the worker record.", ["routr", "workers", "--name", w.name])) };
    }
    const unseen = tenants.filter((t) => paneSession(t, env) === "unknown");
    if (unseen.length) {
      missing("worktree", path);
      return { why: `the current herdr session is unknown, so whether ${few(unseen.map((w) => w.name))} still uses ${path} is unknown`,
        next: [doNext("Run cleanup again from the worker's herdr session so routr can check its terminal.")] };
    }
    const panesNow = panes ?? await paneList([]);
    for (const terminal of new Set([...(ownTerminal ? [ownTerminal] : []), ...tenants.map((x) => x.pane_terminal)])) {
      const at = panesNow.find((x) => x.terminal_id === terminal);
      if (!at && panesNow.some((x) => !x.terminal_id)) return { why: `herdr did not name every terminal, so a worker of ${path} may still be running`, next: [runNext("Inspect the panes.", ["herdr", "pane", "list"])] };
      if (at && at.workspace_id !== workspace) return { why: `a worker's pane, ${at.pane_id}, is not in the workspace of ${path}, so removing the worktree would leave it running`,
        next: [doNext("Close that pane once nothing in it is needed.", templateCommand(["herdr", "pane", "close", at.pane_id])), runNext("Then run cleanup again.", ["routr", "cleanup", ...(ownWorkerName ? ["--worker", ownWorkerName] : args)])] };
    }
    return null;
  };

  // `git worktree remove`, which herdr runs too, empties a worktree's folder and drops git's entry for it even when it
  // then cannot take the folder itself: on Windows, while something still holds it (seen 2026-12-16 and 17, herdr 0.9.5,
  // with Claude Code open in the worktree: herdr answered with an error and the empty folder stayed, at times with a
  // new shell in it; docs/harnesses.md). What is left is the rest of a removal whose checks passed, finished here only on
  // what can be shown: git lists no worktree at the path, and the folder there is the one checked (`it.folder`, its
  // identity, and `it.rootReal`, where it was) and empty. A herdr workspace on it is closed only when it is the one
  // herdr's own removal was for (`it.workspace`), or, on a later run, the one holding the worker's own terminal, and
  // only while its panes hold a shell and nothing else: no agent, no command, not your own. Workers whose record gives
  // them the folder must have their terminal there or nowhere; in herdr-core, no terminal may be in it. Every try makes
  // every check anew, and a dry run makes them all and acts on none. As for any removal, what
  // changes between the last look and the act is not seen. Answers { remainder: false } when what is there is not such a
  // remainder; otherwise { remainder: true } with { done, gone, closing } or { why, next }.
  // What a refused one leaves to do: `cleanup --worker` finishes it later, and nothing else does, as git no longer lists
  // the worktree for a branch or a path to find.
  const leftNext = (path: string, next?: Next) => (ownWorkerName ? [...[next ?? []].flat(), runNext(`Once nothing uses ${path} and nothing in it is needed, finish the worker again.`, ["routr", "cleanup", "--worker", ownWorkerName])]
    : [...[next ?? []].flat().filter((n) => "argv" in n && n.argv[0] !== "routr"), doNext(`Once nothing uses ${path} and nothing in it is needed, remove that folder yourself: git no longer lists the worktree, so cleanup cannot find it again.`)]);
  const sameTenants = (path: string, tenants: Stored[]) => viaGit || isDeepStrictEqual(tenants, paneWorkersIn(path, env));
  const changedTenants = (path: string) => ({ final: true, why: `the workers of ${path} changed during cleanup`,
    next: runNext("Check the workers before retrying.", ["routr", "workers"]) });
  const takeEmptied = async (source: string, it: Folder & { tenants: Stored[] }, { dry = false, observed = false } = {}): Promise<Remnant> => {
    const { path } = it;
    // What is at the path now: nothing, the folder checked with how much is in it, or null for anything else.
    const sameFolder = () => it.folder && folderId(path, { link: true }) === it.folder && (!it.rootReal || realOr(path) === it.rootReal);
    const at = () => {
      try { lstatSync(path); } catch (e) { return !observed && fields(e).code === "ENOENT" ? { gone: true } : null; }
      observed = true;
      if (!sameFolder()) return null;
      try { const entries = readdirSync(path).length; return sameFolder() ? { entries } : null; } catch { return null; }
    };
    const until = performance.now() + settleMs, unread = out.unavailable.length;
    // One look and, unless something stands in the way, the act; again for a while, as a folder something is ending in
    // is let go of within seconds.
    const pass = async (): Promise<Remnant> => {
      let open: string | null = null;
      const ls = await gitRun(source, ["worktree", "list", "--porcelain"]), first = at();
      if (!ls.ok || worktreesFromGit(ls.out).worktrees.some((x) => samePath(x.path, path))) return { final: true, remainder: false };
      if (!first) return { final: true, why: `${path} changed while cleanup was finishing its removal or could not be verified` };
      if (first.entries) return { final: true, why: `git no longer lists the worktree at ${path}, but could not remove everything in its folder (${first.entries} left)` };
      if (!viaGit) {
        const spaces = spacesOf((await herdr(["workspace", "list"], true)).data);
        if (!Array.isArray(spaces)) { missing("worktree", path); return { why: `herdr did not list its workspaces, so whether one is open on ${path} is not known`, next: [runNext("Look at herdr's workspaces.", ["herdr", "workspace", "list"])] }; }
        // A pane whose workspace herdr does not say may be in this one: that is not a list to act on.
        const readPanes = async () => { const x = panesOf((await herdr(["pane", "list"], true)).data); return Array.isArray(x) && x.every((p) => typeof p?.pane_id === "string" && typeof p.workspace_id === "string") ? x : null; };
        const unreadPanes = () => { missing("worktree", path); return { why: `herdr did not list its panes, so what runs in ${path} is not known`, next: [runNext("Look at herdr's panes.", ["herdr", "pane", "list"])] }; };
        let panes = await readPanes();
        if (!panes) return unreadPanes();
        const on = spaces.filter((x) => typeof x?.worktree?.checkout_path === "string" && samePath(x.worktree.checkout_path, path));
        for (const ws of on) {
          const listed = panes.filter((p) => p.workspace_id === ws.workspace_id);
          const ours = (it.workspace ? ws.workspace_id === it.workspace : Boolean(it.terminal) && listed.some((p) => p.terminal_id === it.terminal))
            && (!ws.worktree?.repo_root || samePath(ws.worktree?.repo_root, source));
          if (!ours) return { final: true, why: `workspace ${ws.workspace_id} is open on ${path}, and routr cannot tell it is the one this worktree's removal left`,
            next: doNext(`Look at workspace ${ws.workspace_id}; close it once nothing in it is needed, then remove ${path} yourself if it is still there.`) };
          for (const p of listed) {
            if (own && p.pane_id === own) return { final: true, why: `${p.pane_id}, open on ${path}, is your own pane`, next: doNext("Run cleanup from outside the worktree you are removing") };
            // Right after its own removal, herdr goes on listing the agent it ended until its process is gone (4.2 s,
            // measured 2026-12-17 on a busy Windows VM): looked at again, and refused if it is still there at the end.
            if (p.agent_status && p.agent_status !== "unknown") return { final: !it.workspace, why: `herdr reads an agent as ${p.agent_status} in ${p.pane_id}, open on ${path}`,
              next: [runNext("Read the pane before deciding what to do with it.", ["herdr", "pane", "read", p.pane_id]), doNext("Once nothing in it is needed, close it and run cleanup again.", templateCommand(["herdr", "pane", "close", p.pane_id]))] };
          }
          const b = await busy(listed);
          if (b) return b;
          open = ws.workspace_id;
        }
        // Asking herdr what runs in each pane takes a while: the panes are read once more, and have to be the same ones.
        if (open) {
          const ones = (list: Pane[]) => JSON.stringify(list.filter((p) => p.workspace_id === open).map((p) => [p.pane_id, p.terminal_id, p.agent_status]).sort());
          const before = ones(panes);
          panes = await readPanes();
          if (!panes) return unreadPanes();
          if (ones(panes) !== before) return { why: `the panes of workspace ${open}, open on ${path}, changed while cleanup looked at them`, next: [runNext("Look at them.", ["herdr", "pane", "list", "--workspace", open])] };
        }
        const stray = await strayFrom(path, open, it.tenants, panes);
        if (stray) return { final: true, ...stray };
      }
      if (core) { const b = await terminalIn(path); if (b) return b; }
      // The last look, right before each act: still the folder checked, still empty.
      const still = () => { const now = at(); return now && !now.entries; };
      if (!still()) return { final: true, why: `${path} changed while cleanup was finishing its removal` };
      if (!sameTenants(path, it.tenants)) return changedTenants(path);
      if (dry) return { done: true, closing: open };
      if (open) {
        assertOwned();
        if (!(await herdr(["workspace", "close", open], true)).ok) return { why: `herdr did not close workspace ${open}, open on ${path}`, next: [runNext("Look at it.", ["herdr", "pane", "list", "--workspace", open])] };
        step("workspace", true, `Closed workspace ${open}, which herdr had left open on ${path}`);
        if (!still()) return { final: true, why: `${path} changed while cleanup was finishing its removal` };
      }
      const last = at();
      if (!last || last.entries) return { final: true, why: `${path} changed while cleanup was finishing its removal` };
      if (!sameTenants(path, it.tenants)) return changedTenants(path);
      if (last.gone) return { done: true, gone: true };
      assertOwned();
      if (!sameFolder()) return { final: true, why: `${path} changed while cleanup was finishing its removal` };
      try { rmdirSync(path); return { done: true }; }
      catch (e) { return { why: `git no longer lists the worktree at ${path}, but its empty folder could not be removed (${fields(e).code ?? "unknown"}): something may still be in it`, next: [doNext(`Close what still uses ${path}, then run cleanup again.`)] }; }
    };
    for (;;) {
      out.unavailable.length = unread;
      const r = await pass();
      // Another try only with time left for the pause before it, and still time left after it.
      if (!r.done && !r.final && performance.now() + 100 < until) { await new Promise((res) => setTimeout(res, 100)); if (performance.now() < until) continue; }
      return { remainder: true, ...r, ...(r.done ? {} : { next: leftNext(path, r.next) }) };
    }
  };

  // What stands between a worktree and its removal. Returns { why, next } or { copies } (untracked exact copies).
  const check = async (w: Tree, source: string): Promise<{ why: string; next: Next } |
    { why?: never; copies: string[]; head?: string; rootReal?: string | null; folder?: string | null }> => {
    // Where the worktree is, fixed before anything else is awaited, and shown to be a linked worktree and not the
    // main checkout: a folder swapped for a link to the main checkout would otherwise be checked, and its
    // copies removed, as the worker's.
    const rootReal = w.is_prunable ? null : real(w.path), folder = w.is_prunable ? null : folderId(w.path, { link: true });
    if (rootReal && !linked(rootReal, source)) return { why: `${w.path} is not a linked worktree of ${source}`, next: inspect("Check the repository’s actual worktrees.", ["git", "-C", source, "worktree", "list"]) };
    if (w.open_workspace_id) { const b = await busyIn(w.open_workspace_id); if (b) return b; }
    if (core) { const b = await terminalIn(w.path); if (b) return b; }
    if (w.is_prunable) {
      // Its folder is gone. git still records the commit it was on, and removing the record loses that commit unless
      // a branch or tag holds it.
      if (!heads) {
        const listed = await gitRun(source, ["worktree", "list", "--porcelain"]);
        heads = parseWorktreeHeads(listed.ok ? listed.out : "");
      }
      const sha = heads.get(w.path) ?? [...heads].find(([p]) => real(p) === real(w.path))?.[1];
      if (!sha) { missing("worktree", w.path); return { why: `git could not read the recorded commit for ${w.path}`, next: inspect("Read git’s recorded worktree commits.", ["git", "-C", source, "worktree", "list", "--porcelain"]) }; }
      const refs = await held(source, sha, w.path);
      if (refs == null) return unreadableRefs(w, source, sha);
      if (!refs) return unheld(w, source, sha);
      return { copies: [] };
    }
    const head = await headOf(w.path);
    if (!head) { missing("worktree", w.path); return { why: `git could not read the commit ${w.path} is on`, next: inspect("Read the worktree’s state.", ["git", "-C", w.path, "status"]) }; }
    const st = await gitRun(w.path, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
    if (!st.ok) { missing("worktree", w.path); return { why: `git could not read the state of ${w.path}`, next: inspect("Read the worktree’s state.", ["git", "-C", w.path, "status"]) }; }
    // A file marked skip-worktree or assume-unchanged can hold an edit that status does not show.
    const ls = await gitRun(w.path, ["ls-files", "-v", "-z"]);
    if (!ls.ok) { missing("worktree", w.path); return { why: `git could not list the files of ${w.path}`, next: inspect("Read the worktree’s file flags.", ["git", "-C", w.path, "ls-files", "-v"]) }; }
    const unchecked = ls.out.split("\0").filter((l) => /^(?:[a-z]|S) /.test(l)).map((l) => l.slice(2));
    if (unchecked.length) return { why: `${unchecked.length} file${unchecked.length > 1 ? "s" : ""} in ${w.path} git is told not to check (skip-worktree or assume-unchanged), so a change to ${unchecked.length > 1 ? "them" : "it"} would not show`,
      next: [runNext("Read the files git is told not to check.", ["git", "-C", w.path, "ls-files", "-v"]), doNext("Ask the user how to handle these unchecked files.")] };
    const { changed, untracked } = parseStatus(st.out);
    if (changed.length) return { why: `${changed.length} uncommitted change${changed.length > 1 ? "s" : ""} in ${w.path}`,
      next: [runNext("Inspect the uncommitted files.", ["git", "-C", w.path, "status"]), doNext("Have the worker commit what should be kept on its branch, or ask the user; never discard a worker's changes yourself")] };
    const made = untracked.filter((rel) => !sameFile(join(w.path, rel), join(source, rel)));
    if (made.length) return { why: `${made.length} untracked file${made.length > 1 ? "s" : ""} in ${w.path} that the main checkout does not hold as they are`,
      next: [runNext("Inspect the untracked files.", ["git", "-C", w.path, "status"]), doNext("Have the worker commit them if they are part of the work, or ask the user; files copied in with launch --copy and left unchanged are removed by cleanup itself")] };
    const refs = await held(w.path, head);
    if (refs == null) return unreadableRefs(w, w.path, head);
    if (!refs) return unheld(w, source, head);
    return { copies: untracked, head, rootReal, folder };
  };

  try {
    const o = parseCleanupArgs(args);
    await cleanupLink(o, run);
    target = o.worktree ?? o.path;
    if (o.worker != null) return await (await import("./worker.ts")).workers({ env, ...(hc ? { hc } : {}), ...(run !== runHerdr ? { herdr: run } : {}) }).finish(o.worker, { ...o, settleMs }, out);
    if (o.pane != null) {
      out.pane = o.pane;
      const panes = await paneList([]);
      const p = panes.find((x) => x.pane_id === o.pane);
      const changedHands = () => refuse(`${o.pane} no longer holds the worker's terminal: it changed hands since it was looked at`, runNext("Look at the worker again.", ["routr", "workers"]));
      if (!p && ownTerminal && panes.some((x) => !x.terminal_id || x.terminal_id === ownTerminal)) return changedHands();
      if (!p) { out.ok = true; out.state = "absent"; step("pane", true, `No pane ${o.pane}: nothing to close`); return out; }
      if (ownTerminal && p.terminal_id !== ownTerminal) return changedHands();
      const spaces = spacesOf((await herdr(["workspace", "list"], true)).data, p.workspace_id);
      const ws = p.workspace_id && spaces?.length === 1 ? spaces[0] : null;
      if (!ws) {
        missing("pane", o.pane);
        return refuse("herdr did not identify the workspace of this pane, so the pane was kept", runNext("Inspect the workspaces.", ["herdr", "workspace", "list"]));
      }
      if (ws.worktree?.is_linked_worktree && panes.filter((x) => x.workspace_id === p.workspace_id).length === 1) {
        return refuse(`${o.pane} is the only pane of worktree ${ws.worktree.checkout_path}: closing it would leave the worktree behind`,
          runNext("Remove the worktree instead of closing its only pane.", ["routr", "cleanup", "--cwd", ws.worktree?.repo_root ?? ws.worktree.checkout_path, "--path", ws.worktree.checkout_path]));
      }
      const b = await busy([p]); if (b) return refuse(b.why, b.next);
      if (o.dryRun) { out.ok = true; out.state = "planned"; step("plan", true, `Would close ${o.pane}`); return out; }
      // Again, right before closing: a worker may have started since.
      const current = await paneList([]), now = current.find((x) => x.pane_id === o.pane);
      if (!now && p.terminal_id && current.some((x) => !x.terminal_id || x.terminal_id === p.terminal_id)) return changedHands();
      if (!now) { out.ok = true; out.state = "absent"; step("pane", true, `No pane ${o.pane}: nothing to close`); return out; }
      if (ownTerminal && now.terminal_id !== ownTerminal) return changedHands();
      if (now.workspace_id !== p.workspace_id || (ws.worktree?.is_linked_worktree && !current.some((x) => x.workspace_id === p.workspace_id && x.pane_id !== o.pane)))
        return refuse(`the workspace of ${o.pane} changed while cleanup was checking it`, runNext("Check the panes again.", ["herdr", "pane", "list"]));
      // What is forgotten afterwards is the terminal this last look saw there, when herdr named one both times.
      const closing = now.terminal_id && now.terminal_id === p.terminal_id ? now.terminal_id : null;
      const again = await busy([now]); if (again) return refuse(again.why, again.next);
      // A shell requires an asynchronous process inspection. Its pane or its
      // companions can change while that runs.
      if (!["idle", "done"].includes(now.agent_status)) {
        const last = await paneList([]), target = last.find((x) => x.pane_id === o.pane);
        if (!target || target.terminal_id !== now.terminal_id || target.agent_status !== now.agent_status ||
          target.workspace_id !== p.workspace_id || (ws.worktree?.is_linked_worktree && !last.some((x) => x.workspace_id === p.workspace_id && x.pane_id !== o.pane)))
          return refuse(`the pane or workspace of ${o.pane} changed during process inspection`, runNext("Check the panes again.", ["herdr", "pane", "list"]));
      }
      assertOwned();
      const retiring = closing ? paneRecords().filter((w) => w.pane_terminal === closing) : [];
      await herdr(["pane", "close", o.pane]);
      step("close", true, `Closed ${o.pane}`);
      // The worker whose terminal was in the pane closed, by herdr's id for it: a pane id alone may by now name another
      // terminal than the one a record was written for.
      await forgetPaneWorkers(retiring, env, ownWorker);
      out.ok = true; out.state = "closed"; return out;
    }

    out.cwd = resolve(o.cwd ?? ".");
    let list: Listed;
    if (viaGit) {
      const r = await gitRun(out.cwd, ["worktree", "list", "--porcelain"]);
      if (!r?.ok) throw new Error(`git found no repository at ${out.cwd} it could list the worktrees of (${r?.code ?? "git_unreachable"})`);
      list = worktreesFromGit(r.out);
      out.warnings.push(core ? warning("cleanup_terminals_only", "In herdr-core, cleanup sees the core's terminals in a worktree's folder, not other processes there: it checks git's state and hc's terminals")
        : warning("cleanup_unseen", "Outside herdr and herdr-core, cleanup cannot see whether anything runs in a worktree's folder: it checks git's state only"));
    } else list = resultOf((await herdr(["worktree", "list", "--cwd", out.cwd])).data);
    const source = list.source?.source_checkout_path ?? list.source?.repo_root;
    if (!source) throw new Error(`herdr found no git repository at ${out.cwd}`);
    const linked = (list.worktrees ?? []).filter((w) => w.is_linked_worktree);
    const brief = (w: Tree) => ({ branch: w.branch ?? null, path: w.path, workspace: w.open_workspace_id ?? null, detached: Boolean(w.is_detached) });

    // No worker named: every worktree of the repository, and what cleanup would do with each. Changes nothing.
    if (o.worktree == null && o.path == null) {
      out.worktrees = [];
      for (const w of linked) {
        const c = await check(w, source);
        out.worktrees.push({ ...brief(w), removable: !c.why, ...(c.why ? { why: c.why } : {}) });
      }
      out.ok = true; out.state = "listed";
      step("list", true, `${linked.length} worktree${linked.length === 1 ? "" : "s"} besides the main checkout; ${out.worktrees!.filter((w) => w.removable).length} can be removed now`);
      out.next.push(doNext("Choose a worktree to remove; add --delete-branch once its work has landed.", templateCommand(["routr", "cleanup", "--cwd", out.cwd, "--path", "<path>"])));
      return out;
    }

    // The repository's folder in routr's own worktrees folder, once its last worktree is gone: rmdir takes only an empty
    // one, and git makes it again for the next launch's worktree.
    const emptyRepoFolder = (path: string) => {
      const repo = dirname(path);
      if (real(dirname(repo)) === real(WORKTREES_DIR())) { try { rmdirSync(repo); step("folder", true, `Removed ${repo}, now empty`); } catch {} }
    };
    // What follows a worktree's removal: the records of the workers it was for, and its branch when asked.
    const removed = async (branch: string | null, tenants: Stored[]) => {
      out.ok = true; out.state = "removed";
      await forgetPaneWorkers(tenants, env, ownWorker);
      if (!branch) return;
      if (!o.deleteBranch) { out.branch = { name: branch, deleted: false }; return; }
      // -d, never -D: git deletes only a branch merged into the checkout's current branch (or its upstream).
      assertOwned();
      const d = await gitRun(source, ["branch", "-d", branch]);
      out.branch = { name: branch, deleted: d?.code === 0 };
      if (d?.code === 0) step("branch", true, `Deleted branch ${branch}`);
      else { step("branch", false, `Kept branch ${branch}`); out.warnings.push(warning("branch_unmerged", `Branch ${branch} was kept: git deletes only a merged branch`)); }
    };

    const w = o.worktree != null ? linked.find((x) => x.branch === o.worktree) : linked.find((x) => real(x.path) === real(resolve(o.path!)));
    if (!w) {
      const main = (list.worktrees ?? []).find((x) => !x.is_linked_worktree);
      if (main && (main.branch === o.worktree || (o.path != null && real(main.path) === real(resolve(o.path!))))) return refuse("That is the main checkout, not a worker's worktree", doNext("Name a worker's worktree"));
      // A worker that checked out a commit leaves its worktree on no branch, but the folder made for the branch is
      // still there: not absent. Found by the folder name herdr or a headless launch gives the branch, and never
      // removed on that guess.
      const names = o.worktree != null ? [worktreeFolder(o.worktree), herdrWorktreeFolder(o.worktree)] : [];
      const detached = linked.filter((x) => x.is_detached && names.includes(basename(x.path)));
      if (detached.length) {
        if (detached.length === 1) out.worktree = brief(detached[0]);
        const which = detached.length === 1 ? "this detached one" : `${count(detached.length, "detached worktree")} (${few(detached.map((x) => x.path))})`;
        return refuse(`no worktree is on branch ${o.worktree}, but ${which} may be its worker's`,
          detached.map((x) => runNext(`Check ${x.path} is this worker's, then remove it by its folder.`, ["routr", "cleanup", "--cwd", out.cwd!, "--path", x.path])));
      }
      // This worker's own folder, emptied by a removal that could not take it: the rest of that removal, finished when
      // what is there can be shown to be. Its branch is kept: nothing says a branch of that name now is launch's.
      const path = resolve(o.path ?? "");
      if (ownFolder && o.path != null && folderId(path, { link: true }) === ownFolder) {
        const tenants = viaGit ? [] : paneWorkersIn(path, env);
        const t = await takeEmptied(source, { tenants, path, folder: ownFolder, terminal: ownTerminal }, { dry: o.dryRun, observed: true });
        if (!t.remainder) return refuse(`could not verify that ${path} is left over from the earlier removal`,
          runNext("Check the repository's worktrees.", ["git", "-C", source, "worktree", "list"]));
        out.worktree = brief({ path, branch: ownBranch ?? null });
        if (!t.done) return refuse(t.why ?? "Could not verify removal", t.next ?? doNext("Inspect the worktree before trying again."));
        if (o.dryRun) { out.ok = true; out.state = "planned"; step("plan", true, `Would ${t.closing ? `close workspace ${t.closing} and ` : ""}remove ${path}, the empty folder an earlier removal left`); return out; }
        step("remove", true, t.gone ? `${path} is gone: an earlier removal had left it` : `Removed ${path}, the empty folder an earlier removal left`);
        emptyRepoFolder(path);
        await removed(null, tenants);
        if (ownBranch) {
          out.branch = { name: ownBranch, deleted: false };
          if (o.deleteBranch) { step("branch", false, `Kept branch ${ownBranch}: cleanup cannot tell it is still the branch launch made`); out.next.push(doNext(`Delete branch ${ownBranch} yourself with git branch -d once it is the worker's and merged.`)); }
        }
        return out;
      }
      out.ok = true; out.state = "absent";
      step("worktree", true, `No worktree of ${source} ${o.worktree != null ? `is on branch ${o.worktree}` : `at ${o.path}`}: nothing to remove`);
      if (linked.length) {
        out.warnings.push(warning("other_worktrees", `Its other worktrees: ${few(linked.map((x) => x.branch ?? x.path))}`));
        out.next.push(runNext("List the repository’s remaining worktrees.", ["routr", "cleanup", "--cwd", out.cwd]));
      }
      return out;
    }
    out.worktree = brief(w);
    const c = await check(w, source);
    if (c.why !== undefined) return refuse(c.why, c.next);
    // A pane worker of this worktree whose terminal sits in another workspace would outlive this removal, with its
    // record gone: the worker `--worker` names, and every worker a record of this herdr session gives this worktree or
    // folder. Looked for before anything is planned or removed, and again at the last look. Those found here are the
    // ones forgotten afterwards.
    const tenants = viaGit ? [] : paneWorkersIn(w.path, env);
    const strayPane = () => strayFrom(w.path, w.open_workspace_id, tenants);
    const recheck = (stray: Awaited<ReturnType<typeof strayPane>>) => sameTenants(w.path, tenants) ? stray : changedTenants(w.path);
    { const stray = recheck(await strayPane()); if (stray) return refuse(stray.why, stray.next); }
    if (o.dryRun) {
      out.ok = true; out.state = "planned";
      step("plan", true, `Would ${c.copies.length ? `remove ${c.copies.length} file${c.copies.length > 1 ? "s" : ""} copied in at launch, then ` : ""}remove ${w.path}${w.open_workspace_id ? ` and close workspace ${w.open_workspace_id}` : ""}${o.deleteBranch && w.branch ? `, then delete branch ${w.branch} if it is merged` : ""}`);
      return out;
    }
    const madeAgain = () => refuse(`the worktree at ${w.path} was made again since launch: it is not the one launch made`, doNext(`Look at ${w.path}; finish it with routr cleanup --cwd ${source} --path ${w.path} if it should go.`));
    const notOwnFolder = () => Boolean(ownFolder && !w.is_prunable && folderId(w.path) !== ownFolder);
    if (notOwnFolder()) return madeAgain();
    for (const rel of c.copies) {
      assertOwned(); // Headless worker cleanup keeps its lock through asynchronous checks, up to each action.
      if (!dropCopy(w.path, source, rel, c.rootReal ?? undefined)) return refuse(`A copy in ${w.path} changed, or is reached through a link, since cleanup checked it`, doNext("Look at the changed copy, then run cleanup again."));
    }
    if (c.copies.length) step("copies", true, `Removed ${c.copies.length} unchanged file${c.copies.length > 1 ? "s" : ""} copied in at launch`);
    // The last looks before the removal: the commit it is on, then what runs there, read last of all.
    if (c.head && (await headOf(w.path)) !== c.head) return refuse(`${w.path} moved to another commit since cleanup checked it`, runNext("Recheck the worktree at its current commit.", ["routr", "cleanup", ...args]));
    if (w.open_workspace_id) { const b = await busyIn(w.open_workspace_id); if (b) return refuse(b.why, b.next); }
    if (core) { const b = await terminalIn(w.path); if (b) return refuse(b.why, b.next); }
    { const stray = recheck(await strayPane()); if (stray) return refuse(stray.why, stray.next); }
    // After the last awaited look: the folder is still the one launch made.
    if (notOwnFolder()) return madeAgain();
    // Never --force: if anything changed since the check, herdr and git refuse and the worktree stays.
    assertOwned();
    // One that failed may still have removed all but the folder: finished, or said for what it is.
    const failed = async (by: string, code: unknown) => {
      const t = c.folder ? await takeEmptied(source, { tenants, path: w.path, folder: c.folder, rootReal: c.rootReal, workspace: w.open_workspace_id }) : {};
      if (t.done) { step("remove", true, t.gone ? `${w.path} is gone, though ${by} answered its removal with an error (${code})` : `Removed ${w.path}: ${by} had left its empty folder (${code})`); return null; }
      if (t.remainder) { step("remove", false, `${by} answered the removal with an error (${code}), yet git no longer lists ${w.path}`); return refuse(t.why ?? "Could not verify removal", t.next ?? doNext("Inspect the worktree before trying again.")); }
      return refuse(`${by} refused worktree remove for ${w.path} (${code})`, inspect("Read the worktree after removal was refused.", ["git", "-C", w.path, "status"]));
    };
    if (w.open_workspace_id) {
      const r = await herdr(["worktree", "remove", "--workspace", w.open_workspace_id], true);
      if (!r.ok) { const kept = await failed("herdr", r.code); if (kept) return kept; }
      else step("remove", true, `Removed ${w.path} and closed workspace ${w.open_workspace_id}`);
    } else {
      const r = await gitRun(source, ["worktree", "remove", w.path]);
      if (r?.code !== 0) { const kept = await failed("git", r?.code); if (kept) return kept; }
      else step("remove", true, `Removed ${w.path} (no workspace was open for it)`);
      emptyRepoFolder(w.path);
    }
    await removed(w.branch, tenants);
  } catch (e) {
    if (e instanceof Error && e.name === "Refused" && e instanceof (await import("./worker.ts")).Refused) return refuse(e.message, e.next);
    out.ok = false; out.state = "failed"; out.error = String(fields(e).message ?? e); step("failed", false, out.error);
  } finally {
    out.headline ??= out.state === "failed" ? `routr: cleanup failed: ${out.error}`
      : out.state === "listed" ? `routr: ${count(out.worktrees!.length, "worktree")}, ${out.worktrees!.filter((w) => w.removable).length} can be removed now`
      : out.state === "absent" ? `routr: nothing to remove: no ${out.pane ? `pane ${out.pane}` : `worktree ${out.worktree?.path ?? target}`}`
      : `routr: ${out.state === "planned" ? "would " + (out.pane ? "close" : "remove") : out.state} ${out.pane ?? out.worktree?.path}`;
    const { error, ...result } = out;
    const ordered = error === undefined ? answer(result) : answer({ ...result, ok: false, error }); for (const key of Object.keys(out)) Reflect.deleteProperty(out, key); Object.assign(out, ordered);
  }
  return out;
}

export const cleanup = (args: string[], opts: Settings = {}): Promise<Cleanup> => {
  const settings = oneReading(opts.settings);
  return commandTrace("cleanup", () => ({ config: configOf(settings()), ...opts, cwd: args.includes("--cwd") ? args[args.indexOf("--cwd") + 1] : undefined }), () => cleanupBody(args, { ...opts, settings }));
};
