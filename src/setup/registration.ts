// A read-only pass needs no lock file. Take the installer lock before the
// first change and check the snapshot again, including the receipt itself.
import { unlinkSync } from "node:fs";
import { join } from "node:path";
import { HARNESSES } from "../harnesses/harnesses.ts";
import { signInState } from "../harnesses/signin.ts";
import { probe } from "../platform/processes.ts";
import { home, realOr, lockIsStale, lockOwned, lockToken, releaseFileLock, routrHomeSet, takeLock, UNINSTALL_LOCK, writeJsonAtomic } from "../platform/state-files.ts";
import { automatic, checkTeamAccess, finishTeamRemoval, installationStatus, retryBusy, teamDirectory, TeamFolderError } from "../teams/store.ts";
import { requireSafe, snapshot, stat } from "./team-files.ts";

export type Action = "wire" | "inspect" | "remove";
type Registration = {
  saved?: Record<string, unknown>;
  guard(): void;
  save(record: object): void;
};
export async function authenticated(name: string) {
  const entry = HARNESSES[name]!;
  const { state } = await signInState(name, entry, { file: null,
    ask: (cmd, args, opts) => probe(cmd, args, { ...opts, timeoutMs: 5000, maxBytes: 65536 }) });
  if (state !== "yes") throw new Problem(state === "no" ? "Signed out. Sign in to the default account and retry."
    : "The sign-in check did not answer. Check the harness installation and retry.");
  return true;
}
export class Problem extends Error {}
export async function register(name: string, action: Action, plan: (r: Registration) => Promise<(() => Promise<void>) | undefined>) {
  const wire = action === "wire", dry = action === "inspect", root = home();
  const repair = "Check the default account, routr hooks and user MCP server, including renamed copies. Restore changed entries or remove only verified routr entries manually, then retry.";
  try {
    requireSafe(!routrHomeSet());
    const { dir, recorded, enabled } = installationStatus(root, name);
    const proof = join(dir, name + "-install.json"), lock = join(dir, name + "-install.lock");
    const marker = join(dir, name + "-manual");
    requireSafe(!stat(lock) || lockIsStale(lock));
    const before = snapshot(proof);
    if (!wire && !recorded && !before.raw) return { ok: true, text: "No registration." };
    let raw = before.raw, token: ReturnType<typeof lockToken> | undefined;
    const guard = () => {
      requireSafe(!dry && teamDirectory() === realOr(dir));
      if (!token) {
        requireSafe(takeLock(lock, lockIsStale));
        token = lockToken(lock);
      }
      requireSafe(lockOwned(lock, token) && snapshot(proof).raw === raw && (!wire || !stat(UNINSTALL_LOCK(root))));
    };
    const save = (record: object) => {
      guard();
      requireSafe(!stat(proof + ".tmp." + process.pid));
      writeJsonAtomic(proof, record, { mode: 0o600, preserveOnError: true, mkdir: false });
      raw = JSON.stringify(record) + "\n";
    };
    try {
      const change = await plan({ saved: before.raw ? before.data : undefined, guard, save });
      requireSafe(snapshot(proof).raw === raw);
      if (dry) return { ok: true, changed: true, text: "Remove recorded hooks and user MCP entry." };
      if (wire && !change && enabled && !stat(marker)) return { ok: true, changed: false, text: "Unchanged." };
      guard();
      if (!wire) await retryBusy(() => { guard(); automatic(false, name); });
      await change?.();
      await retryBusy(() => {
        guard();
        if (wire) {
          if (!enabled) automatic(true, name);
          const old = stat(marker);
          if (old) {
            requireSafe(old.isFile() && old.nlink === 1 && old.size === 0);
            checkTeamAccess(old, "the former team setting", true);
            unlinkSync(marker);
          }
        } else {
          finishTeamRemoval(name);
          if (raw) unlinkSync(proof);
        }
      });
      return { ok: true, changed: true, text: wire ? "Wired." : "Registration removed." };
    } finally { if (token) releaseFileLock(lock, token); }
  } catch (error) {
    return { ok: false, text: error instanceof Problem || error instanceof TeamFolderError ? error.message : repair };
  }
}
