import { lstatSync, readFileSync, readlinkSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { realOr, realPath } from "./state-files.mjs";

// The same file, or the same link, at both paths.
export function sameFile(a: string, b: string) {
  try {
    const x = lstatSync(a), y = lstatSync(b);
    if (x.isSymbolicLink() || y.isSymbolicLink()) return x.isSymbolicLink() && y.isSymbolicLink() && readlinkSync(a) === readlinkSync(b);
    return x.isFile() && y.isFile() && x.size === y.size && readFileSync(a).equals(readFileSync(b));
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
