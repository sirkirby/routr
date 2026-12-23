// Bounded reads of the checkout at cwd. The common directory is shared by linked worktrees.
// Keep remote and branch reads separate so callers needing only folders never read either.
import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { folderId, realPath } from "./state-files.ts";
import { startSync } from "./processes.ts";
import { harnessEnv } from "./worker-env.ts";

function read(cwd: string, args: string[], env = process.env) {
  try {
    const r = startSync("git", ["-C", cwd, ...args], { env: harnessEnv(env), encoding: "utf8", timeout: 1000, maxBuffer: 16384, stdio: ["ignore", "pipe", "ignore"] });
    return r.status === 0 ? String(r.stdout).replace(/\r?\n$/, "") : null;
  } catch { return null; }
}

export function gitDirectories(cwd: string, env = process.env) {
  const dirs = read(cwd, ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"], env)?.split(/\r?\n/);
  return dirs?.length === 2 ? { root: dirs[0], common: dirs[1] } : null;
}
export const gitOrigin = (cwd: string) => read(cwd, ["config", "--get", "remote.origin.url"]);
export const gitBranch = (cwd: string) => read(cwd, ["symbolic-ref", "--quiet", "--short", "HEAD"]);

// A local address must follow the checkout on disk even inside a Git hook. Trace metadata still
// describes Git as invoked by the user. Neither the remote nor the path alone identifies a local project.
export function localProject(cwd: string): string | null {
  try {
    const here = realPath(cwd), env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
    const dirs = gitDirectories(here, env);
    if (!dirs || ![dirs.root, dirs.common].every((s) => isAbsolute(s) && !/[\x00-\x1f\x7f\ufffd]/.test(s))) return null;
    const root = realPath(dirs.root), common = realPath(dirs.common), rel = relative(root, here);
    if (isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`) || lstatSync(join(root, ".git")).isSymbolicLink()) return null;
    if (resolve(dirs.common) !== common || !lstatSync(common).isDirectory()) return null;
    const id = folderId(common, { link: true });
    return id && createHash("sha256").update(JSON.stringify([common, id])).digest("hex");
  } catch { return null; }
}
