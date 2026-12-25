// Claude owns its user server registry. Only its CLI modifies that file.
// Keep a small receipt outside both files and enable participation last.
import { lstatSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { HARNESSES } from "../harnesses/harnesses.ts";
import { signedIn } from "../harnesses/signin.ts";
import { fields } from "../platform/fields.ts";
import { run, standalone } from "../platform/processes.ts";
import { home, lockIsStale, lockOwned, lockToken, releaseFileLock, routrHomeSet, takeLock, UNINSTALL_LOCK, writeJsonAtomic } from "../platform/state-files.ts";
import { automatic, excludeProject, installationStatus, retryBusy, teamDirectory } from "../teams/store.ts";
import { referencesTeam, serverPlan, teamSettings } from "./team-settings.ts";

const stat = (file: string) => lstatSync(file, { throwIfNoEntry: false });
const receipt = "claude-install.json", changing = "claude-install.lock";
const stopped = "Check default Claude sign-in, user MCP entry routr and the three team hooks. Use regular JSON files owned by you, without group or other write access on files or the Claude folder.";
const repair = "Restore the original entries or remove just your verified routr team hooks and user server manually. Then retry routr team disable.";
const object = (x: unknown) => !!x && typeof x === "object" && !Array.isArray(x);
function requireSafe(ok: unknown): asserts ok { if (!ok) throw new Error(); }

export function teamUninstallBlock(root: string) {
  try {
    const { dir, enabled, recorded } = installationStatus(root);
    if (!enabled && !stat(join(dir, receipt)) && !stat(join(dir, changing))) {
      if (!recorded) return;
      const current = files(root, true);
      if (!referencesTeam(current.settings, current.server)) return;
    }
  } catch { /* cannot establish absence */ }
  return "routr uninstall removed nothing. Finish team setup and run routr team disable before removing the binary.";
}

// Reject duplicate keys (including escaped spellings), comments, lossy
// numbers and invalid UTF-8 before serializing someone else's settings.
function snapshot(path: string, privateOnly = false) {
  const s = stat(path);
  if (!s) return { raw: undefined, data: {} };
  requireSafe(s.isFile() && s.nlink === 1 && s.size <= 8 * 1024 * 1024 &&
    (process.platform === "win32" || s.uid === process.getuid?.() && !(s.mode & (privateOnly ? 0o077 : 0o022))));
  const raw = new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
  const data: unknown = JSON.parse(raw);
  requireSafe(object(data));
  const tokens = (text: string) => text.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/\s/g, "");
  requireSafe(tokens(raw) === tokens(JSON.stringify(data)));
  return { raw, data: fields(data) };
}

function files(root: string, allowAbsent = false) {
  const dir = join(root, ".claude"), s = stat(dir);
  requireSafe(!s && allowAbsent || s?.isDirectory() && (process.platform === "win32" || s.uid === process.getuid?.() && !(s.mode & 0o022)));
  requireSafe(!stat(join(dir, ".claude.json")));
  const settings = join(dir, "settings.json"), doc = snapshot(settings);
  const registry = snapshot(join(root, ".claude.json")).data;
  const servers = fields(registry).mcpServers;
  requireSafe(servers === undefined || object(servers));
  return { path: settings, raw: doc.raw, settings: doc.data, server: fields(servers).routr };
}

const authenticated = () => signedIn("claude", HARNESSES.claude, { fresh: true });
const change = async (args: string[]) => await run(HARNESSES.claude.executable, ["mcp", ...args],
  { cwd: home(), status: true, timeoutMs: 15000 }) === 0;

export async function configureTeam(action: string, { binary = standalone() ? process.execPath : "", check = authenticated, mcp = change } = {}) {
  const root = home();
  let withdrawn = false;
  try {
    if (routrHomeSet() || process.env.CLAUDE_CONFIG_DIR !== undefined)
      return { ok: false, text: "Team setup needs the default home. Unset ROUTR_HOME and CLAUDE_CONFIG_DIR." };
    if (action === "status") {
      const { enabled: on, recorded, dir } = installationStatus(), proof = snapshot(join(dir, receipt), true);
      if (!on && !proof.raw && recorded) {
        const current = files(root, true);
        requireSafe(!referencesTeam(current.settings, current.server));
      }
      if (!on && !proof.raw) return { ok: true, text: "Automatic team participation is off." };
      const record = fields(proof.data);
      requireSafe(on && record.stage === "ready" && record.plan && Object.keys(record).length === 2);
      teamSettings({ binary, ...files(root), receipt: record.plan, enabled: true });
      return { ok: true, text: "Automatic team participation is on for eligible Claude Code sessions outside excluded projects." };
    }
    if (action === "exclude" || action === "include") {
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
      const enable = action === "enable";
      if (!enable) {
        await retryBusy(() => { owned(); automatic(false); });
        withdrawn = true;
      }
      const saved = snapshot(proof, true), prior = fields(saved.data);
      if (!enable && !saved.raw) {
        const current = files(root, true);
        requireSafe(!referencesTeam(current.settings, current.server));
        return { ok: true, text: "Participation off. No recorded registration to remove." };
      }
      const save = (stage: string, plan: unknown) => {
        owned();
        requireSafe(!stat(proof + ".tmp." + process.pid));
        writeJsonAtomic(proof, { stage, plan }, { mode: 0o600, preserveOnError: true, mkdir: false });
      };
      const remove = () => {
        owned();
        unlinkSync(proof);
        return { ok: true, text: "Participation off. Team registration removed." };
      };
      const writeHooks = (before: ReturnType<typeof files>, settings: unknown) => {
        owned();
        requireSafe(isDeepStrictEqual(before, files(root)) && !stat(before.path + ".tmp." + process.pid));
        writeJsonAtomic(before.path, settings, { userFile: true, preserveOnError: true, mkdir: false, indent: 2,
          ...(before.raw === undefined && { mode: 0o600 }) });
      };

      if (saved.raw && prior.stage === "ready" && enable) {
        requireSafe(prior.plan && Object.keys(prior).length === 2);
        teamSettings({ binary, ...files(root), receipt: prior.plan, enabled: true });
        requireSafe(automatic());
        return { ok: true, text: "Team participation already enabled." };
      }
      if (enable) {
        requireSafe(await check());
        owned();
        const before = files(root);
        requireSafe(!saved.raw && !automatic());
        const next = teamSettings({ binary, ...before, enabled: true });
        save("adding", next.receipt);
        requireSafe(await mcp(["add", "--scope", "user", "--transport", "stdio", "routr", "--", binary, "team", "claude-mcp"]));
        owned();
        const after = files(root);
        requireSafe(isDeepStrictEqual(after.server, next.server));
        save("server", next.receipt);
        requireSafe(before.raw === after.raw);
        save("writing", next.receipt);
        writeHooks(after, next.settings);
        teamSettings({ binary, ...files(root), receipt: next.receipt, enabled: true });
        save("ready", next.receipt);
        await retryBusy(() => { owned(); automatic(true); });
        return { ok: true, text: "Registered team hooks and the user MCP server. Start a new Claude Code session in herdr-core." };
      }
      const before = files(root, true);
      if (before.server === undefined) {
        // Absence is enough to forget a registration, even if Claude has
        // been removed. No harness invocation or settings edit in this path.
        teamSettings({ binary, settings: before.settings, enabled: false });
        return remove();
      }
      requireSafe(prior.plan && Object.keys(prior).length === 2);
      if (prior.stage === "adding") {
        return { ok: false, text: "Participation off. Could not verify who added the user MCP server routr. Inspect it before removing it yourself, then retry routr team disable." };
      }
      requireSafe(prior.stage === "ready" || prior.stage === "server" || prior.stage === "writing" || prior.stage === "removing");
      serverPlan({ binary, server: before.server, receipt: prior.plan });
      requireSafe(await check());
      owned();
      requireSafe(isDeepStrictEqual(before, files(root, true)));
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
      const last = files(root, true);
      teamSettings({ binary, settings: last.settings, enabled: false });
      serverPlan({ binary, server: last.server, receipt: prior.plan });
      owned();
      requireSafe(await mcp(["remove", "--scope", "user", "routr"]));
      const after = files(root, true);
      teamSettings({ binary, settings: after.settings, server: after.server, enabled: false });
      return remove();
    } finally { releaseFileLock(lock, token); }
  } catch {
    if (action === "exclude" || action === "include")
      return { ok: false, text: "Project choice unconfirmed. Retry inside the Git project and check access to private Routr state. A session may still participate." };
    if (action === "disable") return { ok: false, text: withdrawn
      ? "Participation off. " + stopped + " " + repair
      : "Withdrawal unconfirmed. Participation may still be on. Wait for other settings changes to finish and retry routr team disable." };
    return { ok: false, text: "Team settings unconfirmed. " + stopped + " " + repair };
  }
}
