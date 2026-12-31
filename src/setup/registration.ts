// A read-only pass needs no lock file. Take the installer lock before the
// first change and check the snapshot again, including the receipt itself.
import { readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { HARNESSES } from "../harnesses/harnesses.ts";
import { signInState } from "../harnesses/signin.ts";
import { probe } from "../platform/processes.ts";
import { home, realOr, lockActive, lockIsStale, lockOwned, lockToken, releaseFileLock, routrHomeSet, takeLock, UNINSTALL_LOCK, writeJsonAtomic } from "../platform/state-files.ts";
import { checkTeamAccess, registrationDirectory, teamDirectory, TeamFolderError } from "../teams/store.ts";
import type { RegistrationCheck } from "../teams/leads.ts";
import { Problem, requireSafe, signInIssue, snapshot, stat } from "./team-files.ts";

export type Action = "wire" | "diagnose" | "inspect" | "remove";
type Registration = {
  parts: RegistrationCheck;
  saved?: Record<string, unknown>;
  leave(step: string): void;
  guard(): void;
  save(record: object): void;
};
// A source doctor can compare a registration against its recorded executable.
// Without a receipt there is no command it can claim. Use the ordinary install
// location to plan missing entries only, never to authorize a write.
export function inspectionBinary(saved: unknown) {
  requireSafe(saved === undefined || typeof saved === "string");
  return saved ?? join(home(), ".local", "bin", process.platform === "win32" ? "routr.exe" : "routr");
}
export async function authenticated(name: string) {
  const entry = HARNESSES[name]!;
  const { state } = await signInState(name, entry, { file: null,
    ask: (cmd, args, opts) => probe(cmd, args, { ...opts, timeoutMs: 5000, maxBytes: 65536 }) });
  if (state !== "yes") throw signInIssue(state);
  return true;
}
function busy(): never {
  throw new Problem("Another routr run is managing this registration.", "Let it finish.", true, "Let it finish, then run routr uninstall again.");
}
// Only a writing run looks for files left by earlier builds. Match the private file and
// the exact contents routr wrote. A guard still held by another process stays in place.
function cleanUp(dir: string, name: string, guard: () => void) {
  let changed = false;
  function remove(file: string, matches: (text: string) => boolean) {
    const path = join(dir, file);
    if (!stat(path)) return;
    guard();
    const old = stat(path);
    if (!old || !old.isFile() || old.nlink !== 1 || old.size > 128) return;
    checkTeamAccess(old, "the former team setting", true);
    if (!matches(readFileSync(path, "utf8"))) return;
    unlinkSync(path);
    changed = true;
  }
  remove(name + "-manual", text => text === "");
  remove(name + "-automatic.json", text => /^\{"generation":(null|"[a-f0-9]{32}")\}\n?$/.test(text));
  remove("automatic.takeover", text => /^\{"pid":[1-9]\d{0,9},"token":"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}"\}$/.test(text) &&
    lockIsStale(join(dir, "automatic.takeover")));
  return changed;
}
export async function register(name: string, action: Action, plan: (r: Registration) => Promise<(() => Promise<void>) | undefined>,
  offline?: string[]) {
  const wire = action === "wire" || action === "diagnose", dry = action === "inspect" || action === "diagnose", root = home();
  const parts: RegistrationCheck = {};
  const repair = "Check access to the default settings and the registration receipt, then retry.";
  try {
    requireSafe(!routrHomeSet());
    const dir = registrationDirectory(root);
    const proof = join(dir, name + "-install.json"), lock = join(dir, name + "-install.lock");
    const uninstalling = () => wire && lockActive(UNINSTALL_LOCK(root));
    if (uninstalling() || lockActive(lock)) busy();
    const before = snapshot(proof);
    if (!wire && !before.raw) return { ok: true, text: "No registration." };
    let raw = before.raw, token: ReturnType<typeof lockToken> | undefined;
    const guard = () => {
      requireSafe(!dry && teamDirectory() === realOr(dir));
      if (!token) {
        if (!takeLock(lock, lockIsStale)) {
          if (lockActive(lock)) busy();
          throw new Problem("Routr could not take its registration lock.", "Check write access to the private team folder and retry.");
        }
        token = lockToken(lock);
      }
      if (uninstalling()) busy();
      if (!lockOwned(lock, token)) {
        if (lockActive(lock)) busy();
        throw new Problem("Routr lost the registration lock.", "Check access to the private team folder and retry.");
      }
      requireSafe(snapshot(proof).raw === raw);
    };
    const save = (record: object) => {
      guard();
      requireSafe(!stat(proof + ".tmp." + process.pid));
      writeJsonAtomic(proof, record, { mode: 0o600, preserveOnError: true, mkdir: false });
      raw = JSON.stringify(record) + "\n";
    };
    const manual: string[] = [];
    try {
      const change = await plan({ parts, saved: before.raw ? before.data : undefined, guard, save, leave: step => manual.push(step) });
      const removal = { changed: !!change, ...(manual.length && { manual }) };
      requireSafe(snapshot(proof).raw === raw);
      if (dry && wire) return { ok: true, ...parts, changed: !!change, text: "Checked." };
      if (dry) return { ok: true, ...removal, text: "Remove recorded hooks and user MCP entry." };
      if (change) {
        guard();
        await change();
      }
      if (wire) {
        const changed = cleanUp(dir, name, guard) || !!change;
        return { ok: true, ...parts, changed, text: changed ? "Wired." : "Unchanged." };
      }
      guard();
      unlinkSync(proof);
      return { ok: true, ...removal, text: "Registration removed." };
    } finally { if (token) releaseFileLock(lock, token); }
  } catch (error) {
    // Without a CLI, leave anything unverified for manual cleanup. A live
    // installer still owns its lock and must finish before state can go.
    if (offline && !(error instanceof Problem && error.skipped))
      return { ok: true, changed: false, manual: offline, text: "Check the remaining entries manually." };
    if (error instanceof Problem) return { ok: false, ...parts, text: error.message, next: wire ? error.next : error.uninstallNext, skipped: error.skipped };
    return { ok: false, ...parts, text: error instanceof TeamFolderError ? error.message : "Routr could not verify the registration.", next: repair };
  }
}
