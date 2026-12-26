// Only Codex writes its config. Routr owns a separate receipt and switch.
// Withdraw first on disable. An interrupted add never proves ownership.
import { readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { HARNESSES } from "../harnesses/harnesses.ts";
import { signedIn } from "../harnesses/signin.ts";
import { standalone } from "../platform/processes.ts";
import { home, lockIsStale, lockOwned, lockToken, realPath, releaseFileLock, routrHomeSet, takeLock, UNINSTALL_LOCK, writeJsonAtomic } from "../platform/state-files.ts";
import { automatic, installationStatus, retryBusy, teamDirectory } from "../teams/store.ts";
import { codexCall, codexPlan, hasCodexHook } from "./codex-settings.ts";
import { requireSafe, snapshot, stat } from "./team-files.ts";

const receipt = "codex-install.json", changing = "codex-install.lock";
const enabled = "Codex project announcements enabled. Review the four routr hooks in Codex with /hooks and start a fresh session. Routr does not check or grant trust.";
const repair = "Verify the default Codex sign-in, user MCP server routr and four team hooks. Keep unrelated entries. Restore changed entries or remove only your verified routr entries, then retry routr team disable codex.";
const authenticated = () => signedIn("codex", HARNESSES.codex, { fresh: true });

function userFile(root: string) {
  const folder = join(root, ".codex"), directory = stat(folder);
  const file = join(folder, "config.toml"), config = stat(file);
  requireSafe(directory?.isDirectory() && config?.isFile() && config.nlink === 1 && config.size <= 8 * 1024 * 1024 &&
    (process.platform === "win32" || directory.uid === process.getuid?.() && config.uid === directory.uid &&
      !((directory.mode | config.mode) & 0o022)));
  return file;
}

export function codexUninstallBlock(root: string) {
  const { dir, enabled, recorded } = installationStatus(root, "codex");
  if (enabled || stat(join(dir, receipt)) || stat(join(dir, changing))) return true;
  return recorded && hasRegistration(root);
}

function hasRegistration(root: string) {
  if (!stat(join(root, ".codex"))) return false;
  // A lost receipt never lets us remove anything. Look for the command
  // arguments only. Trust hashes retained by Codex do not run a command.
  if (!stat(join(root, ".codex", "config.toml"))) return false;
  return /codex-(?:hook|mcp)\b/.test(readFileSync(userFile(root), "utf8"));
}

export async function configureCodex(action: string, { binary = standalone() ? process.execPath : "", check = authenticated, call = codexCall } = {}) {
  let withdrawn = false;
  try {
    const root = home(), config = join(root, ".codex");
    requireSafe(!routrHomeSet() && (!process.env.CODEX_HOME || realPath(process.env.CODEX_HOME) === realPath(config)));
    const control = installationStatus(root, "codex");
    if (action === "status" && !control.enabled && !stat(join(control.dir, receipt)) && !codexUninstallBlock(root))
      return { ok: true, text: "Codex project announcements are off." };
    requireSafe(binary && ["enable", "disable", "status"].includes(action));
    const dir = teamDirectory(), lock = join(dir, changing), proof = join(dir, receipt);
    requireSafe(takeLock(lock, lockIsStale));
    const token = lockToken(lock);
    try {
      const owned = () => requireSafe(teamDirectory() === dir && lockOwned(lock, token) && !stat(UNINSTALL_LOCK(root)));
      owned();
      if (action === "disable") {
        await retryBusy(() => { owned(); automatic(false, "codex"); });
        withdrawn = true;
      }
      const before = snapshot(proof, true);
      if (withdrawn && !before.raw && !hasRegistration(root))
        return { ok: true, text: "Codex participation off. No recorded registration to remove." };
      const file = userFile(root);
      requireSafe(await check());
      const plan = await codexPlan(call, file, binary);
      const ready = { version: 1, binary, stage: "ready" };
      const record = (stage: string) => {
        owned();
        requireSafe(!stat(proof + ".tmp." + process.pid));
        writeJsonAtomic(proof, { ...ready, stage }, { mode: 0o600, mkdir: false, preserveOnError: true });
      };
      const verify = () => {
        owned();
        requireSafe(file === userFile(root) && !hasCodexHook(snapshot(join(config, "hooks.json")).data.hooks));
      };
      verify();
      requireSafe(before.raw === snapshot(proof, true).raw);
      if (before.raw && !withdrawn) {
        requireSafe(isDeepStrictEqual(before.data, ready) && plan.installed && automatic(undefined, "codex"));
        return { ok: true, text: enabled };
      }
      if (!withdrawn) {
        requireSafe(action === "enable" && !plan.installed && !automatic(undefined, "codex"));
        record("adding");
        await plan.apply();
        requireSafe((await codexPlan(call, file, binary)).installed);
        verify();
        record("ready");
        await retryBusy(() => { owned(); automatic(true, "codex"); });
        return { ok: true, text: enabled };
      }
      requireSafe(["adding", "ready", "removing"].some(stage => isDeepStrictEqual(before.data, { ...ready, stage })));
      if (plan.installed) {
        requireSafe(before.data.stage !== "adding");
        record("removing");
        await plan.apply();
        requireSafe(!(await codexPlan(call, file, binary)).installed);
        verify();
      }
      unlinkSync(proof);
      return { ok: true, text: "Codex participation off. Team registration removed." };
    } finally { releaseFileLock(lock, token); }
  } catch {
    return { ok: false, text: (withdrawn ? "Codex participation off. " : "Codex settings unconfirmed. ") + repair };
  }
}
