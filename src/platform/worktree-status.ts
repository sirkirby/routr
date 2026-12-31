import { stat } from "node:fs/promises";
import { join } from "node:path";
import { localGitEnv } from "./git-checkout.ts";
import { callGit, gitLost } from "./process-boundary.ts";
import { probe } from "./processes.ts";
import { folderId, realOr } from "./state-files.ts";
import { sameFile } from "./worktree-copy.ts";

// The first Git worktree is the main checkout. The others are linked and can be detached or prunable.
export function worktreesFromGit(text: string) {
  const blocks = String(text ?? "").trim().split(/\r?\n\r?\n/).filter(Boolean);
  const all = blocks.map((b, i) => ({ path: b.match(/^worktree (.+)$/m)?.[1], branch: b.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? null,
    is_detached: /^detached$/m.test(b), is_prunable: /^prunable\b/m.test(b), is_linked_worktree: i > 0, open_workspace_id: null })).filter((w): w is typeof w & {path: string} => !!w.path);
  return { source: { source_checkout_path: all[0]?.path }, worktrees: all };
}

type GitRead = (dir: string, args: string[]) => Promise<Awaited<ReturnType<typeof callGit>>>;

export async function readWorktreeStatus(git: GitRead, path: string) {
  const result = await git(path, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  if (!result.ok) return null;
  const parts = result.out.split("\0").filter(Boolean), changed = [], untracked = [];
  for (let i = 0; i < parts.length; i++) {
    const xy = parts[i].slice(0, 2), path = parts[i].slice(3);
    if (xy === "??") untracked.push(path); else changed.push(path);
    if (/[RC]/.test(xy)) i++; // A rename or copy carries its old path as one more entry.
  }
  return { changed, untracked };
}

export async function newUntrackedFiles(path: string, source: string, untracked: string[], signal?: AbortSignal) {
  const made = [];
  for (const rel of untracked) {
    const here = join(path, rel), there = join(source, rel);
    const same = signal ? await sameFile(here, there, signal) : sameFile(here, there);
    signal?.throwIfAborted();
    if (!same) made.push(rel);
  }
  return made;
}

// A wait adds at most one short read per worker. The launch's source can itself be a linked worktree.
const WAIT_READ_MS = 1000;
export async function uncommittedFiles(path: string, folder?: string | null) {
  const stop = new AbortController(), deadline = performance.now() + WAIT_READ_MS, env = localGitEnv();
  const git: GitRead = (dir, args) => callGit((d, a) => {
    const timeoutMs = deadline - performance.now();
    return timeoutMs <= 0 ? Promise.resolve(null) : probe("git", ["-C", d, "--no-optional-locks", ...a],
      { timeoutMs, env, maxBytes: 16 * 1024 * 1024, separate: true, lost: gitLost(a) });
  }, dir, args);
  const read = async () => {
    if (!(await stat(path)).isDirectory() || folder && folderId(path) !== folder) return;
    const listed = await git(path, ["worktree", "list", "--porcelain"]);
    if (!listed.ok) return;
    const { worktrees, source } = worktreesFromGit(listed.out), root = realOr(path);
    if (!source.source_checkout_path || !worktrees.some((w) => w.is_linked_worktree && !w.is_prunable && realOr(w.path) === root)) return;
    const status = await readWorktreeStatus(git, path);
    if (!status) return;
    const made = await newUntrackedFiles(path, source.source_checkout_path, status.untracked, stop.signal);
    if (!folder || folderId(path) === folder) return status.changed.length + made.length;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([read(), new Promise<undefined>((resolve) => { timer = setTimeout(() => { stop.abort(); resolve(undefined); }, WAIT_READ_MS); })]);
  } catch { return undefined; }
  finally { clearTimeout(timer); }
}
