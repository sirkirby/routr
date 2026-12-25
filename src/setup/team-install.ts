// Claude owns its user server registry. Only its CLI modifies that file.
// Keep a small receipt outside both files and enable participation last.
import { lstatSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { HARNESSES } from "../harnesses/harnesses.ts";
import { signedIn } from "../harnesses/signin.ts";
import { fields } from "../platform/fields.ts";
import { run, standalone } from "../platform/processes.ts";
import { home, lockIsStale, lockOwned, lockToken, releaseFileLock, routrHomeSet, STATE_DIR, takeLock, UNINSTALL_LOCK, writeJsonAtomic } from "../platform/state-files.ts";
import { automatic, excludeProject, teamDirectory } from "../teams/store.ts";
import { serverPlan, teamSettings } from "./team-settings.ts";

const stat = (file: string) => lstatSync(file, { throwIfNoEntry: false });
const receipt = "claude-install.json", changing = "claude-install.lock";
const stopped = "Team settings unavailable. Check the default Claude account, sign-in, hooks and user MCP entry named routr. Run routr team disable before retrying setup.";
const object = (x: unknown) => !!x && typeof x === "object" && !Array.isArray(x);
function requireSafe(ok: unknown): asserts ok { if (!ok) throw new Error(); }

export function teamUninstallBlock(root: string) {
  try {
    const dir = join(STATE_DIR(root), "teams");
    if (!stat(join(dir, receipt)) && !stat(join(dir, changing))) {
      const control = snapshot(join(dir, "automatic.json"), true);
      if (!control.raw || fields(control.data).generation === null) return;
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

function files(root: string) {
  const dir = join(root, ".claude"), s = stat(dir);
  requireSafe(s?.isDirectory() && (process.platform === "win32" || s.uid === process.getuid?.() && !(s.mode & 0o022)));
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
  try {
    if (routrHomeSet() || process.env.CLAUDE_CONFIG_DIR)
      return { ok: false, text: "Team setup needs the default home. Unset ROUTR_HOME and CLAUDE_CONFIG_DIR." };
    if (action === "status") {
      const on = automatic(), proof = snapshot(join(STATE_DIR(), "teams", receipt), true);
      if (!on && !proof.raw) return { ok: true, text: "Automatic team participation is off." };
      const record = fields(proof.data);
      requireSafe(on && record.stage === "ready" && record.plan && Object.keys(record).length === 2);
      teamSettings({ binary, ...files(root), receipt: record.plan, enabled: true });
      return { ok: true, text: "Automatic team participation is on for eligible Claude Code sessions outside excluded projects." };
    }
    if (action === "exclude" || action === "include") {
      const excluded = excludeProject(process.cwd(), action === "exclude");
      return { ok: true, text: excluded ? "Excluded this Git project and its worktrees." : "Cleared the project exclusion. The global setting still applies." };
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
      if (!enable) automatic(false);
      const saved = snapshot(proof, true), prior = fields(saved.data);
      if (!enable && !saved.raw) return { ok: true, text: "Participation off. No recorded registration to remove." };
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
      requireSafe(await check());
      owned();
      const before = files(root);
      if (enable) {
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
        automatic(true);
        return { ok: true, text: "Registered team hooks and the user MCP server. Start a new Claude Code session in herdr-core." };
      }
      requireSafe(prior.plan && Object.keys(prior).length === 2);
      if (prior.stage === "adding") {
        // An ambiguous add (including a death before recording success)
        // never proves ownership, even for an identical registration.
        if (before.server !== undefined) return { ok: false, text: "Participation off. Could not verify who added the user MCP server routr. Inspect it before removing it yourself, then retry routr team disable." };
        return remove();
      }
      requireSafe(prior.stage === "ready" || prior.stage === "server" || prior.stage === "writing" || prior.stage === "removing");
      if (prior.stage === "ready") {
        const next = teamSettings({ binary, ...before, receipt: prior.plan, enabled: false });
        save("removing", prior.plan);
        writeHooks(before, next.settings);
      }
      const remaining = files(root);
      // A crash can leave either side of the atomic hook edit. Only an
      // exact owned group may be removed. Any partial edit stops removal.
      if ((prior.stage === "writing" || prior.stage === "removing") && remaining.server !== undefined) {
        let cleaned;
        try { cleaned = teamSettings({ binary, ...remaining, receipt: prior.plan, enabled: false }); }
        catch { teamSettings({ binary, settings: remaining.settings, enabled: false }); }
        if (cleaned) writeHooks(remaining, cleaned.settings);
      }
      const last = files(root);
      teamSettings({ binary, settings: last.settings, enabled: false });
      if (last.server !== undefined) {
        // Validate the receipt and the named server independently of hooks.
        serverPlan({ binary, server: last.server, receipt: prior.plan });
        owned();
        save("removing", prior.plan);
        requireSafe(await mcp(["remove", "--scope", "user", "routr"]));
        requireSafe(files(root).server === undefined);
      }
      return remove();
    } finally { releaseFileLock(lock, token); }
  } catch { return { ok: false, text: stopped }; }
}
