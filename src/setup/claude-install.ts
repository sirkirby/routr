// Claude owns its user server registry. Only its CLI modifies that file.
// Keep a small receipt outside both files and enable participation last.
import { registrationDue, rememberDisable } from "./team-choice.ts";
import { unlinkSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { HARNESSES } from "../harnesses/harnesses.ts";
import { signedIn } from "../harnesses/signin.ts";
import { fields } from "../platform/fields.ts";
import { run, standalone } from "../platform/processes.ts";
import { compareVersions, isVersion } from "../platform/version.ts";
import { home, lockIsStale, lockOwned, lockToken, ownRoot, releaseFileLock, routrHomeSet, takeLock, UNINSTALL_LOCK, writeJsonAtomic } from "../platform/state-files.ts";
import { automatic, checkTeamAccess, excludeProject, finishTeamRemoval, installationStatus, retryBusy, teamDirectory, TeamFolderError } from "../teams/store.ts";
import { checkSettingsSize, requireSafe, snapshot, stat, teamServer } from "./team-files.ts";
import { codexUninstallBlock } from "./codex-install.ts";
import { referencesTeam, serverPlan, teamSettings } from "./claude-settings.ts";

const receipt = "claude-install.json", changing = "claude-install.lock";
const stopped = "Check default Claude sign-in, user MCP entry routr (including renamed copies) and the four team hooks. Use regular JSON files owned by you, without world write access on files or the Claude folder.";
const repair = "Restore the original entries or remove just your verified routr team hooks and user server manually. Then retry routr team disable.";
export function teamUninstallBlock(root: string) {
  try {
    if (codexUninstallBlock(root)) return "routr uninstall removed nothing. Run routr team disable codex before removing the binary.";
  } catch (error) {
    if (error instanceof TeamFolderError) return "routr uninstall removed nothing. " + error.message;
    return "routr uninstall removed nothing. Check Codex team settings with routr team status codex. Repair the local registration before removing the binary.";
  }
  try {
    const { dir, enabled, recorded } = installationStatus(root, "claude");
    if (!enabled && !stat(join(dir, receipt)) && !stat(join(dir, changing))) {
      if (!recorded) return;
      const current = files(root, true, standalone() ? process.execPath : "");
      if (!referencesTeam(current.settings, current.server)) return;
    }
  } catch { /* cannot establish absence */ }
  return "routr uninstall removed nothing. Finish team setup and run routr team disable before removing the binary.";
}

function files(root: string, allowAbsent: boolean, binary: string, original?: unknown) {
  const dir = join(root, ".claude"), s = stat(dir);
  requireSafe(!s && allowAbsent || s?.isDirectory());
  if (s) checkTeamAccess(s, "~/.claude");
  requireSafe(!stat(join(dir, ".claude.json")));
  const settings = join(dir, "settings.json"), doc = snapshot(settings);
  const registry = snapshot(join(root, ".claude.json")).data;
  const servers = fields(registry).mcpServers;
  return { path: settings, raw: doc.raw, settings: doc.data, server: teamServer(servers, "claude-mcp", binary, original) };
}

const authenticated = () => signedIn("claude", HARNESSES.claude, { fresh: true });
const claudeVersion = () => run(HARNESSES.claude.executable, ["--version"], { cwd: home(), exitZero: true, maxBytes: 1024, lost: "again" });
const minimumClaude = "2.1.139"; // Earlier releases do not support the command hook args field.
const change = async (args: string[]) => await run(HARNESSES.claude.executable, ["mcp", ...args],
  { cwd: home(), status: true, timeoutMs: 15000 }) === 0;

export async function configureClaude(action: string, { fromSetup = false, binary = standalone() ? process.execPath : "", check = authenticated, version = claudeVersion, mcp = change } = {}) {
  const root = home();
  const read = (allowAbsent = false) => files(root, allowAbsent, binary);
  let withdrawn = false;
  try {
    const project = action === "exclude" || action === "include";
    if (routrHomeSet() || !project && process.env.CLAUDE_CONFIG_DIR !== undefined)
      return { ok: false, text: "Team setup needs the default home. Unset ROUTR_HOME and CLAUDE_CONFIG_DIR." };
    if (action === "status") {
      const { enabled: on, recorded, dir } = installationStatus(ownRoot(), "claude"), proof = snapshot(join(dir, receipt), true);
      if (!on && !proof.raw && recorded) {
        const current = read(true);
        requireSafe(!referencesTeam(current.settings, current.server));
      }
      if (!on && !proof.raw) return { ok: true, text: "Automatic team participation is off." };
      const record = fields(proof.data);
      requireSafe(on && record.stage === "ready" && record.plan && Object.keys(record).length === 2);
      teamSettings({ binary, ...read(), receipt: record.plan, enabled: true });
      return { ok: true, text: "Automatic team participation is on for eligible Claude Code sessions outside excluded projects." };
    }
    if (project) {
      const excluded = await retryBusy(() => excludeProject(process.cwd(), action === "exclude"));
      return { ok: true, text: excluded ? "Excluded this Git project and its worktrees. Exclude again after moving or recloning it." : "Cleared the project exclusion. The global setting still applies." };
    }
    requireSafe(binary && (action === "enable" || action === "disable"));
    const dir = teamDirectory(), lock = join(dir, changing), proof = join(dir, receipt);
    requireSafe(takeLock(lock, lockIsStale));
    const token = lockToken(lock);
    try {
      function owned() {
        requireSafe(teamDirectory() === dir && lockOwned(lock, token) && !stat(UNINSTALL_LOCK(root)));
      }
      owned();
      if (fromSetup && !registrationDue("claude")) return { ok: false, text: "Kept your existing claude team choice." };
      const enable = action === "enable";
      if (!enable) {
        await retryBusy(() => { owned(); automatic(false, "claude"); });
        withdrawn = true;
        rememberDisable(dir, "claude");
      }
      const saved = snapshot(proof, true), prior = fields(saved.data);
      const original = fields(prior.plan).binary;
      const remove = async () => {
        await retryBusy(() => {
          owned();
          const current = files(root, true, binary, original);
          if (saved.raw) teamSettings({ binary, ...current, enabled: false });
          else requireSafe(!referencesTeam(current.settings, current.server));
          finishTeamRemoval("claude");
          if (saved.raw) unlinkSync(proof);
        });
        return { ok: true, text: saved.raw ? "Participation off. Team registration removed." : "Participation off. No recorded registration to remove." };
      };
      if (!enable && !saved.raw) return await remove();
      const save = (stage: string, plan: unknown) => {
        owned();
        requireSafe(!stat(proof + ".tmp." + process.pid));
        writeJsonAtomic(proof, { stage, plan }, { mode: 0o600, preserveOnError: true, mkdir: false });
      };
      const writeHooks = (before: ReturnType<typeof files>, settings: unknown) => {
        owned();
        requireSafe(isDeepStrictEqual(before, read()) && !stat(before.path + ".tmp." + process.pid));
        checkSettingsSize(settings);
        writeJsonAtomic(before.path, settings, { userFile: true, preserveOnError: true, mkdir: false, indent: 2,
          ...(before.raw === undefined && { mode: 0o600 }) });
      };

      if (saved.raw && prior.stage === "ready" && enable) {
        requireSafe(prior.plan && Object.keys(prior).length === 2);
        teamSettings({ binary, ...read(), receipt: prior.plan, enabled: true });
        requireSafe(automatic(undefined, "claude"));
        return { ok: true, text: "Team participation already enabled." };
      }
      if (enable) {
        requireSafe(await check());
        const reported = (await version())?.trim().replace(/ \(Claude Code\)$/, "");
        if (!isVersion(reported) || compareVersions(reported, minimumClaude) < 0)
          return { ok: false, text: `Team hooks require Claude Code ${minimumClaude} or newer. Check claude --version, update if needed and retry routr team enable.` };
        owned();
        const before = read();
        requireSafe(!saved.raw && !automatic(undefined, "claude"));
        const next = teamSettings({ binary, ...before, enabled: true });
        checkSettingsSize(next.settings);
        save("adding", next.receipt);
        requireSafe(await mcp(["add", "--scope", "user", "--transport", "stdio", "routr", "--", binary, "team", "claude-mcp"]));
        owned();
        const after = read();
        requireSafe(isDeepStrictEqual(after.server, next.server));
        save("server", next.receipt);
        requireSafe(before.raw === after.raw);
        save("writing", next.receipt);
        writeHooks(after, next.settings);
        teamSettings({ binary, ...read(), receipt: next.receipt, enabled: true });
        save("ready", next.receipt);
        await retryBusy(() => { owned(); automatic(true, "claude"); });
        return { ok: true, text: "Registered team hooks and the user MCP server. Start a new Claude Code session to join." };
      }
      const before = files(root, true, binary, original);
      if (before.server === undefined) {
        // Absence is enough to forget a registration, even if Claude has
        // been removed. No harness invocation or settings edit in this path.
        return await remove();
      }
      requireSafe(prior.plan && Object.keys(prior).length === 2);
      if (prior.stage === "adding") {
        return { ok: false, text: "Participation off. Could not verify who added the user MCP server routr. Inspect it before removing it yourself, then retry routr team disable." };
      }
      requireSafe(prior.stage === "ready" || prior.stage === "server" || prior.stage === "writing");
      serverPlan({ binary, server: before.server, receipt: prior.plan });
      requireSafe(await check());
      owned();
      requireSafe(isDeepStrictEqual(before, read(true)));
      // The person may have removed all our hooks already. Partial edits
      // fail both checks. Never adopt a group seen before our write began.
      let cleaned;
      try { teamSettings({ binary, settings: before.settings, enabled: false }); }
      catch {
        requireSafe(prior.stage !== "server");
        cleaned = teamSettings({ binary, ...before, receipt: prior.plan, enabled: false });
      }
      save("removing", prior.plan);
      if (cleaned) writeHooks(before, cleaned.settings);
      const last = read(true);
      teamSettings({ binary, settings: last.settings, enabled: false });
      serverPlan({ binary, server: last.server, receipt: prior.plan });
      owned();
      requireSafe(await mcp(["remove", "--scope", "user", "routr"]));
      return await remove();
    } finally { releaseFileLock(lock, token); }
  } catch (error) {
    if (error instanceof TeamFolderError) return { ok: false, text: (withdrawn ? "Participation off. " : "") + error.message };
    if (action === "exclude" || action === "include")
      return { ok: false, text: "Project choice unconfirmed. Retry inside the Git project and check access to private Routr state. A session may still participate." };
    if (action === "disable") return { ok: false, text: withdrawn
      ? "Participation off. " + stopped + " " + repair
      : "Withdrawal unconfirmed. Participation may still be on. Wait for other settings changes to finish and retry routr team disable." };
    return { ok: false, text: "Team settings unconfirmed. " + stopped + " " + repair };
  }
}
