// Bounded reads of the checkout at cwd. The common directory is shared by linked worktrees.
// Keep remote and branch reads separate so callers needing only folders never read either.
import { startSync } from "./processes.ts";
import { harnessEnv } from "./worker-env.ts";

function read(cwd: string, args: string[]) {
  try {
    const r = startSync("git", ["-C", cwd, ...args], { env: harnessEnv(), encoding: "utf8", timeout: 1000, maxBuffer: 16384, stdio: ["ignore", "pipe", "ignore"] });
    return r.status === 0 ? String(r.stdout).replace(/\r?\n$/, "") : null;
  } catch { return null; }
}

export function gitDirectories(cwd: string) {
  const dirs = read(cwd, ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"])?.split(/\r?\n/);
  return dirs?.length === 2 ? { root: dirs[0], common: dirs[1] } : null;
}
export const gitOrigin = (cwd: string) => read(cwd, ["config", "--get", "remote.origin.url"]);
export const gitBranch = (cwd: string) => read(cwd, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
