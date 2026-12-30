// Only Codex writes its config. Routr writes hooks.json when the person's hooks are there, and owns a separate
// receipt and switch.
// Withdraw first on disable. An interrupted add never proves ownership.
import { registrationDue, rememberDisable } from "./team-choice.ts";
import { readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { HARNESSES } from "../harnesses/harnesses.ts";
import { signedIn } from "../harnesses/signin.ts";
import { standalone } from "../platform/processes.ts";
import { home, lockIsStale, lockOwned, lockToken, realOr, releaseFileLock, routrHomeSet, takeLock, UNINSTALL_LOCK, writeJsonAtomic } from "../platform/state-files.ts";
import { automatic, checkTeamAccess, finishTeamRemoval, installationStatus, retryBusy, teamDirectory, TeamFolderError } from "../teams/store.ts";
import { codexCall, codexEvents, codexPlan, hasCodexHook } from "./codex-settings.ts";
import { requireSafe, snapshot, stat } from "./team-files.ts";

const receipt = "codex-install.json", changing = "codex-install.lock";
const enabled = "Local teams are on. Review the four routr hooks in Codex with /hooks and start a fresh session. Routr does not check or grant trust.";
const repair = "Verify the default Codex sign-in, user MCP server routr (including renamed copies) and four team hooks. Keep unrelated entries. Restore changed entries or remove only your verified routr entries, then retry routr team disable codex.";
const authenticated = () => signedIn("codex", HARNESSES.codex, { fresh: true });

function userFile(root: string, allowAbsent = false) {
  const folder = join(root, ".codex"), directory = stat(folder);
  const file = join(folder, "config.toml"), config = stat(file);
  requireSafe(directory && directory.isDirectory());
  checkTeamAccess(directory, "~/.codex");
  if (!config && allowAbsent) return file;
  requireSafe(config && config.isFile() && config.nlink === 1 && config.size <= 8 * 1024 * 1024);
  checkTeamAccess(config, "~/.codex/config.toml");
  return file;
}

function registered(root: string) {
  const { dir, enabled, recorded } = installationStatus(root, "codex");
  return enabled || recorded || !!stat(join(dir, receipt)) || !!stat(join(dir, changing));
}

// A file containing only whitespace or comments has no executable entries.
// All other TOML, including escaped names, must be interpreted by Codex.
function emptyConfig(root: string) {
  const folder = join(root, ".codex"), directory = stat(folder);
  if (!directory) return true;
  requireSafe(directory.isDirectory());
  if (!stat(join(folder, "config.toml"))) return true;
  const text = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(userFile(root)));
  return text.split("\n").every(line => /^[ \t]*(?:#.*)?\r?$/.test(line));
}

export async function configureCodex(action: string, { fromSetup = false, binary = standalone() ? process.execPath : "", check = authenticated, call = codexCall } = {}) {
  let withdrawn = false;
  try {
    const root = home(), config = join(root, ".codex");
    if (routrHomeSet() || process.env.CODEX_HOME && realOr(process.env.CODEX_HOME) !== realOr(config))
      return { ok: false, text: "Team setup needs the default home. Unset ROUTR_HOME and CODEX_HOME." };
    const control = installationStatus(root, "codex");
    if (action === "status" && !control.enabled && !stat(join(control.dir, receipt)) && !registered(root))
      return { ok: true, text: "Local teams are off." };
    requireSafe(binary && ["enable", "disable", "status"].includes(action));
    const dir = teamDirectory(), lock = join(dir, changing), proof = join(dir, receipt);
    requireSafe(takeLock(lock, lockIsStale));
    const token = lockToken(lock);
    try {
      const owned = () => requireSafe(teamDirectory() === dir && lockOwned(lock, token) && !stat(UNINSTALL_LOCK(root)));
      owned();
      if (fromSetup && !registrationDue("codex")) return { ok: false, text: "Kept your existing codex team choice." };
      if (action === "disable") {
        await retryBusy(() => { owned(); automatic(false, "codex"); });
        withdrawn = true;
        rememberDisable(dir, "codex");
      }
      const before = snapshot(proof);
      const saved = before.data.empty;
      const empty = Array.isArray(saved) ? codexEvents.filter(name => saved.includes(name)) : [];
      // Where the receipt says routr's hooks went. A new registration takes the plan's answer.
      const place = before.data.hooks === "json" || before.data.hooks === "toml" ? before.data.hooks : undefined;
      const ready = { version: 1, binary, stage: "ready", empty, hooks: place };
      const original = before.data.binary;
      if (before.raw) requireSafe(place && typeof original === "string" && original && ["adding", "ready", "removing"]
        .some(stage => isDeepStrictEqual(before.data, { ...ready, binary: original, stage })));
      const removed = async () => {
        await retryBusy(() => {
          owned();
          requireSafe(!hasCodexHook(snapshot(join(config, "hooks.json"), "~/.codex/hooks.json").data.hooks));
          const last = snapshot(proof);
          requireSafe(last.raw === before.raw || isDeepStrictEqual(last.data, { ...ready, stage: "removing" }));
          finishTeamRemoval("codex");
          if (last.raw) unlinkSync(proof);
        });
        return { ok: true, text: "Participation off. No registered team entries remain." };
      };
      if (withdrawn && !before.raw && !control.recorded)
        return { ok: true, text: "Participation off. Routr has no recorded registration." };
      if (withdrawn && emptyConfig(root)) return await removed();
      const adding = action === "enable" && !before.raw;
      const file = userFile(root, adding);
      requireSafe(await check());
      const plan = await codexPlan(call, file, binary, empty, original, place);
      if (!before.raw) { ready.empty = plan.empty; ready.hooks = plan.place; }
      const record = (stage: string) => {
        owned();
        requireSafe(!stat(proof + ".tmp." + process.pid));
        writeJsonAtomic(proof, { ...ready, stage }, { mode: 0o600, mkdir: false, preserveOnError: true });
      };
      const verify = (allowAbsent = false) => {
        owned();
        requireSafe(file === userFile(root, allowAbsent));
      };
      verify(adding);
      requireSafe(before.raw === snapshot(proof).raw);
      if (before.raw && !withdrawn) {
        requireSafe(isDeepStrictEqual(before.data, ready) && plan.installed && automatic(undefined, "codex"));
        return { ok: true, text: enabled };
      }
      if (!withdrawn) {
        requireSafe(action === "enable" && !plan.installed && !automatic(undefined, "codex"));
        record("adding");
        await plan.apply();
        requireSafe((await codexPlan(call, file, binary, [], undefined, plan.place)).installed);
        verify();
        record("ready");
        await retryBusy(() => { owned(); automatic(true, "codex"); });
        return { ok: true, text: enabled };
      }
      if (plan.installed) {
        // A lost remove response could be followed by another owner adding
        // identical entries. Never run a second delete on that evidence.
        requireSafe(isDeepStrictEqual(before.data, ready));
        record("removing");
        await plan.apply();
        requireSafe(!(await codexPlan(call, file, binary, [], undefined, plan.place)).installed);
        verify();
      }
      return await removed();
    } finally { releaseFileLock(lock, token); }
  } catch (error) {
    if (action === "disable" && !withdrawn) return { ok: false, text: "Withdrawal unconfirmed. Participation may still be on. " +
      (error instanceof TeamFolderError ? error.message : "Wait for other settings changes to finish and retry routr team disable codex.") };
    if (error instanceof TeamFolderError) return { ok: false, text: (withdrawn ? "Participation off. " : "") + error.message };
    return { ok: false, text: (withdrawn ? "Participation off. " : "Settings unconfirmed. ") + repair };
  }
}
export const installer = { configure: configureCodex, registered };
