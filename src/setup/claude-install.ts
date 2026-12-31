// Claude owns its user server registry. Only its CLI modifies that file.
// Keep a small receipt outside both files and enable participation last.
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { HARNESSES } from "../harnesses/harnesses.ts";
import { type Action, authenticated, Problem, register } from "./registration.ts";
import { fields } from "../platform/fields.ts";
import { run, standalone } from "../platform/processes.ts";
import { compareVersions, isVersion } from "../platform/version.ts";
import { home } from "../platform/state-files.ts";
import { checkTeamAccess } from "../teams/store.ts";
import { checkSettingsSize, matchesServer, requireSafe, snapshot, stat, teamServer, writeSettings } from "./team-files.ts";
import { referencesTeam, teamSettings } from "./claude-settings.ts";

function files(root: string, allowAbsent: boolean, binary: string, original?: unknown) {
  const dir = join(root, ".claude"), s = stat(dir);
  requireSafe(!s && allowAbsent || s?.isDirectory());
  if (s) checkTeamAccess(s, "~/.claude");
  requireSafe(!stat(join(dir, ".claude.json")));
  const settings = join(dir, "settings.json"), doc = snapshot(settings, "~/.claude/settings.json");
  const registry = snapshot(join(root, ".claude.json"), "~/.claude.json");
  const servers = registry.data.mcpServers;
  return { path: settings, raw: doc.raw, registry: registry.raw, settings: doc.data, server: teamServer(servers, "claude-mcp", binary, original) };
}

const claudeVersion = () => run(HARNESSES.claude.executable, ["--version"], { cwd: home(), exitZero: true, maxBytes: 1024, lost: "again" });
const minimumClaude = "2.1.139"; // Earlier releases do not support the command hook args field.
const change = async (args: string[]) => await run(HARNESSES.claude.executable, ["mcp", ...args],
  { cwd: home(), status: true, timeoutMs: 15000 }) === 0;

export async function configureClaude(action: Action, { binary = standalone() ? process.execPath : "", check = () => authenticated("claude"), version = claudeVersion, mcp = change } = {}) {
  return register("claude", action, async ({ saved, guard, save }) => {
    if (process.env.CLAUDE_CONFIG_DIR !== undefined) throw new Problem("Unset CLAUDE_CONFIG_DIR and retry with the default Claude account.");
    const wire = action === "wire", root = home();
    const read = () => files(root, !wire, binary, fields(saved?.plan).binary);
    if (wire) {
      requireSafe(await check());
      const reported = (await version())?.trim().replace(/ \(Claude Code\)$/, "");
      if (!isVersion(reported) || compareVersions(reported, minimumClaude) < 0)
        throw new Problem(`Check claude --version. Install Claude Code ${minimumClaude} or newer and retry.`);
    }
    const before = read();
    if (!wire && !referencesTeam(before.settings, before.server) && before.server === undefined) return;
    requireSafe(binary);
    if (saved) {
      requireSafe(saved.plan && Object.keys(saved).length === 2 &&
        typeof saved.stage === "string" && ["adding", "repairing", "server", "writing", "ready", "removing"].includes(saved.stage));
      // Neither a lost add nor a lost remove proves who owns a server now present.
      if (saved.stage === "adding" || saved.stage === "repairing" || saved.stage === "removing") requireSafe(before.server === undefined);
      if (saved.stage === "server" || saved.stage === "adding") requireSafe(!referencesTeam(before.settings, undefined));
    }
    const next = teamSettings({ binary, ...before, receipt: saved?.plan, enabled: wire });
    const hooks = !isDeepStrictEqual(next.settings, before.settings);
    const server = before.server !== undefined;
    if (wire && server && !hooks && saved?.stage === "ready" && isDeepStrictEqual(saved.plan, next.receipt)) return;
    if (!wire && server) requireSafe(await check());
    checkSettingsSize(next.settings);
    return async () => {
      guard();
      requireSafe(isDeepStrictEqual(before, read()));
      let current = before;
      if (wire && !server) {
        save({ stage: saved ? "repairing" : "adding", plan: next.writing });
        requireSafe(await mcp(["add", "--scope", "user", "--transport", "stdio", "routr", "--", binary, "team", "claude-mcp"]));
        guard();
        current = read();
        requireSafe(next.server && matchesServer(current.server, next.server));
        save({ stage: saved ? "writing" : "server", plan: next.writing });
        requireSafe(current.raw === before.raw);
      }
      if (hooks) {
        save({ stage: "writing", plan: wire ? next.writing : saved?.plan });
        requireSafe(isDeepStrictEqual(current, read()));
        writeSettings(current.path, current.raw, next.settings);
      }
      guard();
      const last = read();
      requireSafe(isDeepStrictEqual(last.settings, next.settings) && current.registry === last.registry);
      if (wire) save({ stage: "ready", plan: next.receipt });
      else if (server) {
        save({ stage: "removing", plan: saved?.plan });
        requireSafe(isDeepStrictEqual(last, read()) && await mcp(["remove", "--scope", "user", "routr"]));
        const end = read();
        requireSafe(end.server === undefined && !referencesTeam(end.settings, end.server));
      }
    };
  });
}
export const installer = { configure: configureClaude };
