import { lstatSync, readFileSync, readlinkSync, rmSync } from "node:fs";
import type { Stats } from "node:fs";
import { lstat, open, readlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { realOr, realPath } from "./state-files.ts";

function copyKind(x: Stats, y: Stats) {
  if (x.isSymbolicLink() || y.isSymbolicLink()) return x.isSymbolicLink() && y.isSymbolicLink() ? "link" : null;
  return x.isFile() && y.isFile() && x.size === y.size ? "file" : null;
}

// The same file, or the same link, at both paths. A bounded reader yields between chunks.
export function sameFile(a: string, b: string): boolean;
export function sameFile(a: string, b: string, signal: AbortSignal): Promise<boolean>;
export function sameFile(a: string, b: string, signal?: AbortSignal) {
  if (signal) return sameFileWithin(a, b, signal);
  try {
    const kind = copyKind(lstatSync(a), lstatSync(b));
    return kind === "link" ? readlinkSync(a) === readlinkSync(b) : kind === "file" && readFileSync(a).equals(readFileSync(b));
  } catch { return false; }
}

async function sameFileWithin(a: string, b: string, signal: AbortSignal) {
  try {
    signal.throwIfAborted();
    const kind = copyKind(await lstat(a), await lstat(b));
    if (kind === "link") return await readlink(a) === await readlink(b);
    if (!kind || signal.aborted) return false;
    const x = await open(a, "r");
    try {
      const y = await open(b, "r");
      try {
        const left = Buffer.alloc(65536), right = Buffer.alloc(65536);
        while (!signal.aborted) {
          const { bytesRead: n } = await x.read(left);
          const { bytesRead: m } = await y.read(right);
          if (n !== m || !left.subarray(0, n).equals(right.subarray(0, m))) return false;
          if (!n) return true;
        }
        return false;
      } finally { await y.close(); }
    } finally { await x.close(); }
  } catch { return false; }
}

// Remove one file copied in at launch, only if it is still that copy and is reached through no link: a folder
// swapped for a link, the worktree's own included, would aim the removal at the main checkout. `rootReal` is
// the worktree's real path when it was checked. Compared again here, right before the removal.
export function dropCopy(root: string, source: string, rel: string, rootReal = realOr(root)) {
  const target = join(root, rel);
  try { if (realPath(root) !== rootReal || realPath(dirname(target)) !== join(rootReal, dirname(rel))) return false; } catch { return false; }
  if (!sameFile(target, join(source, rel))) return false;
  rmSync(target, { force: true }); return true;
}
