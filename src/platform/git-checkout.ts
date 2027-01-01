// Bounded reads of the checkout at cwd. The common directory is shared by linked worktrees.
// Keep remote and branch reads separate so callers needing only folders never read either.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { folderId, realPath } from "./state-files.ts";
import { startSync } from "./processes.ts";
import { harnessEnv } from "./worker-env.ts";

function read(cwd: string, args: string[], timeout = 1000) {
  try {
    const r = startSync("git", ["-C", cwd, ...args], { env: harnessEnv(), encoding: "utf8", timeout, killSignal: "SIGKILL", maxBuffer: 16384, stdio: ["ignore", "pipe", "ignore"] });
    return r.status === 0 ? String(r.stdout).replace(/\r?\n$/, "") : null;
  } catch { return null; }
}

export function gitDirectories(cwd: string, timeout?: number) {
  const dirs = read(cwd, ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"], timeout)?.split(/\r?\n/);
  return dirs?.length === 2 ? { root: dirs[0], common: dirs[1] } : null;
}
// For a folder in a linked worktree: the repository's main checkout, and the commit `ref` (default HEAD) names in
// that folder, where a ref such as HEAD means the linked worktree's own. Null in the main checkout, outside Git, where
// Git does not call the folder beside the shared Git directory a checkout of this repository (a bare repository, a
// submodule, a Git directory kept elsewhere), and where the ref names no commit: the caller then changes nothing.
export function linkedFrom(cwd: string, ref: string | null = null): { main: string; start: string } | null {
  const dirs = read(cwd, ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"])?.split(/\r?\n/);
  if (dirs?.length !== 2 || dirs[0] === dirs[1] || !/[\\/]\.git$/.test(dirs[1])) return null;
  const main = gitDirectories(dirname(dirs[1]));
  // A folder that cannot be read now is not a checkout Git named: nothing changes.
  try { if (!main || realPath(main.root) !== realPath(dirname(dirs[1])) || realPath(main.common) !== realPath(dirs[1])) return null; } catch { return null; }
  const start = read(cwd, ["rev-parse", "--verify", "--quiet", `${ref ?? "HEAD"}^{commit}`]);
  return start ? { main: main.root, start } : null;
}
export const gitOrigin = (cwd: string) => read(cwd, ["config", "--get", "remote.origin.url"]);
export const gitBranch = (cwd: string) => read(cwd, ["symbolic-ref", "--quiet", "--short", "HEAD"]);

// Trace metadata may go missing, so its reads stop at one second. A local address may not: a team server gets
// one attempt at its first project lookup, and a read stopped then leaves it without team tools while it runs. With
// the one-second limit, two of these reads were stopped on a 4-core Windows 11 VM running two test suites side
// by side, where they took up to 1.1 s (2026-12-28). Two seconds fits twice inside the five seconds a harness
// gives a hook and once inside the three-second ones.
const PROJECT_READ_MS = 2000;

// Neither the remote nor the path alone identifies a local project.
export function localProject(cwd: string, deadline = Infinity): string | null {
  try {
    const here = realPath(cwd);
    const remaining = Math.floor(deadline - performance.now());
    if (remaining < 1) return null; // A zero subprocess timeout means unlimited.
    const dirs = gitDirectories(here, Math.min(PROJECT_READ_MS, remaining));
    if (!dirs || ![dirs.root, dirs.common].every((s) => isAbsolute(s) && !/[\x00-\x1f\x7f\ufffd]/.test(s))) return null;
    const root = realPath(dirs.root), common = realPath(dirs.common), rel = relative(root, here);
    if (isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`) || lstatSync(join(root, ".git")).isSymbolicLink()) return null;
    if (resolve(dirs.common) !== common || !lstatSync(common).isDirectory()) return null;
    const id = projectId(common);
    return id && stillInProject(here, id) ? id : null;
  } catch { return null; }
}

function projectId(common: string) {
  const id = folderId(common, { link: true });
  return id && createHash("sha256").update(JSON.stringify([common, id])).digest("hex");
}

// Git establishes the project before a transaction. Inside the guard check
// just the checkout links and the common directory's identity, without a
// subprocess. A nearer checkout or an unrecognized layout fails closed.
function pointer(file: string, prefix: string) {
  const st = lstatSync(file);
  if (!st.isFile() || st.size > 16384) throw new Error("invalid checkout link");
  const line = readFileSync(file, "utf8").replace(/\r?\n$/, "");
  if (!line.startsWith(prefix) || line.length === prefix.length || /[\x00-\x1f\x7f\ufffd]/.test(line))
    throw new Error("invalid checkout link");
  const path = resolve(dirname(file), line.slice(prefix.length));
  if (realPath(path) !== path) throw new Error("redirected checkout link");
  return path;
}
export const stillInProject = (cwd: string, project: string) => placeOf(cwd, project) === "in";
// Whether a folder is certainly in no Git checkout: nothing above it is one, read from the folders alone. A
// folder that cannot be read, or that has a checkout above it Git could not describe just now, is not that.
export function outsideGit(cwd: string) {
  try {
    for (let root = realPath(cwd); ; root = dirname(root)) {
      if (lstatSync(join(root, ".git"), { throwIfNoEntry: false })) return false;
      if (dirname(root) === root) return true;
    }
  } catch { return false; }
}
// in: the folder is in that project's checkout. out: it is in another project's, or in none. unknown: it could
// not be read just now (a folder gone, a checkout half written), which proves neither.
export function placeOf(cwd: string, project: string): "in" | "out" | "unknown" {
  const id = projectOnDisk(cwd, project);
  return id === undefined ? "unknown" : id === project ? "in" : "out";
}
// For optional information on every answer, use the same checkout checks without starting Git.
// Null means outside a checkout. An unreadable checkout is unknown.
export function projectOnDisk(cwd: string, expected?: string): string | null | undefined {
  try {
    let root = realPath(cwd);
    if (!lstatSync(root).isDirectory()) return;
    while (true) {
      const marker = join(root, ".git");
      const st = lstatSync(marker, { throwIfNoEntry: false });
      if (st) {
        const dir = st.isDirectory() ? marker : pointer(marker, "gitdir: ");
        const link = join(dir, "commondir");
        const common = lstatSync(link, { throwIfNoEntry: false }) ? pointer(link, "") : dir;
        const id = projectId(common);
        if (!id) return;
        if (expected && id !== expected) return id;
        return lstatSync(join(dir, "HEAD")).isFile() && lstatSync(join(common, "objects")).isDirectory() && lstatSync(join(common, "refs")).isDirectory() ? id : undefined;
      }
      const parent = dirname(root);
      if (parent === root) return null;
      root = parent;
    }
  } catch { return; }
}
