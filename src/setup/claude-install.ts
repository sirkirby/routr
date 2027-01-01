// Claude owns its user server registry. Only its CLI modifies that file.
// Keep a small receipt outside both files.
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { HARNESSES } from "../harnesses/harnesses.ts";
import { type Action, authenticated, inspectionBinary, register } from "./registration.ts";
import { fields } from "../platform/fields.ts";
import { run, standalone } from "../platform/processes.ts";
import { compareVersions, isVersion } from "../platform/version.ts";
import { home } from "../platform/state-files.ts";
import { checkTeamAccess } from "../teams/store.ts";
import { changedMeanwhile, sameReceipt, checkSettingsSize, matchesServer, noAnswer, Problem, requireRecord, requireSafe, retryStep, settingsFolder, snapshot, stat, teamServer, writeSettings } from "./team-files.ts";
import { referencesTeam, teamSettings } from "./claude-settings.ts";

function files(root: string, allowAbsent: boolean, binary: string, original: unknown, missing: boolean) {
  const dir = join(root, ".claude"), s = stat(dir);
  if ((s || !allowAbsent) && !s?.isDirectory()) settingsFolder("~/.claude");
  if (s) checkTeamAccess(s, "~/.claude");
  // Claude Code reads its MCP servers from one registry file. With a second one inside ~/.claude routr cannot tell
  // which this machine's sessions read, so it registers in neither and says so.
  if (!missing) requireSafe(!stat(join(dir, ".claude.json")), "There is a second Claude Code settings file at ~/.claude/.claude.json beside ~/.claude.json, and routr cannot tell which one Claude Code reads.",
    "If Claude Code no longer uses ~/.claude/.claude.json, move it away");
  const settings = join(dir, "settings.json"), doc = snapshot(settings, "~/.claude/settings.json");
  // Claude updates unrelated keys throughout a session. Check only our
  // launch command and possible renamed copies on each read.
  const servers = missing ? undefined : snapshot(join(root, ".claude.json"), "~/.claude.json", true).data.mcpServers;
  const server = teamServer(servers, "claude-mcp", binary, original);
  const { command, args } = fields(server);
  return { path: settings, raw: doc.raw, settings: doc.data, server: server === undefined ? undefined : { command, args } };
}

const claudeVersion = () => run(HARNESSES.claude.executable, ["--version"], { cwd: home(), exitZero: true, maxBytes: 1024, lost: "again" });
const minimumClaude = "2.1.139"; // Earlier releases do not support the command hook args field.
const change = async (args: string[]) => {
  const status = await run(HARNESSES.claude.executable, ["mcp", ...args], { cwd: home(), status: true, timeoutMs: 15000 });
  if (status === null) throw noAnswer("The Claude MCP command");
  if (status !== 0) throw new Problem("Claude Code did not confirm its MCP change.", "Check the user MCP server named routr before retrying.");
  return true;
};
const mcpUnconfirmed = "Claude Code did not confirm its MCP change.", mcpStep = "Check the user MCP server named routr before retrying.";
const serverStep = "Claude Code is missing. In ~/.claude.json, remove mcpServers.routr only if it runs routr team claude-mcp.";
const hookStep = "In ~/.claude/settings.json, remove only hook groups that run routr team claude-hook.";

export async function configureClaude(action: Action, { binary = standalone() ? process.execPath : "", check = () => authenticated("claude"), version = claudeVersion, mcp = change, missing = false } = {}) {
  return register("claude", action, binary, async ({ parts, removal, saved, guard, save, leave }) => {
    if (!missing && process.env.CLAUDE_CONFIG_DIR !== undefined)
      throw new Problem("Claude Code is using an account override.", "Unset CLAUDE_CONFIG_DIR and retry with the default Claude account.");
    const wire = action === "wire" || action === "diagnose", root = home();
    if (action === "diagnose" && !binary) binary = inspectionBinary(fields(saved?.plan).binary);
    const read = () => files(root, !wire, binary, fields(saved?.plan).binary, missing);
    if (wire) {
      requireSafe(await check(), "Signed out.", "Sign in to the default account and retry routr skill install.", true);
      const response = await version();
      if (response === null) throw noAnswer("The Claude version check");
      const reported = response.trim().replace(/ \(Claude Code\)$/, "");
      if (!isVersion(reported) || compareVersions(reported, minimumClaude) < 0)
        throw new Problem(`Routr needs Claude Code ${minimumClaude} or newer.`, "Check claude --version, update Claude Code and retry.");
    }
    if (missing) {
      // A missing CLI never prevents removal of our verified JSON groups.
      try {
        const registry = snapshot(join(root, ".claude.json"), "~/.claude.json", true);
        if (teamServer(registry.data.mcpServers, "claude-mcp", binary, fields(saved?.plan).binary) !== undefined) leave(serverStep);
      } catch { leave(serverStep); }
    }
    const before = read();
    if (!wire && !referencesTeam(before.settings, before.server) && before.server === undefined) return;
    requireSafe(binary, "Only an installed routr can register: a source checkout has no executable to name.", "Run the installed routr.", true);
    if (saved) {
      requireRecord(saved.plan && Object.keys(saved).length === 2 &&
        typeof saved.stage === "string" && ["adding", "repairing", "server", "writing", "ready", "removing"].includes(saved.stage), "Claude Code");
      if (saved.stage === "server" || saved.stage === "adding" && before.server === undefined)
        requireSafe(!referencesTeam(before.settings, undefined), "An earlier registration for Claude Code stopped part-way, and ~/.claude/settings.json holds routr hooks it did not record.", "In ~/.claude/settings.json, remove only hook groups that run routr team claude-hook");
    }
    const next = teamSettings({ binary, ...before, receipt: saved?.plan, enabled: wire });
    const hooks = !isDeepStrictEqual(next.settings, before.settings);
    const server = before.server !== undefined;
    if (action === "diagnose") {
      parts.hooks = hooks ? referencesTeam(before.settings, undefined) ? "outdated" : "missing" : "current";
      parts.mcp = server ? "present" : "missing";
    }
    if (wire && server && !hooks && saved?.stage === "ready" && sameReceipt(saved.plan, next.receipt)) return;
    if (!wire && hooks) removal.plan("hooks");
    if (!wire && server) removal.plan("user MCP entry");
    checkSettingsSize(next.settings);
    return async () => {
      guard();
      requireSafe(isDeepStrictEqual(before, read()), changedMeanwhile("~/.claude/settings.json or ~/.claude.json"), retryStep);
      let current = before;
      if (wire && !server) {
        save({ stage: saved ? "repairing" : "adding", plan: next.writing });
        requireSafe(await mcp(["add", "--scope", "user", "--transport", "stdio", "routr", "--", binary, "team", "claude-mcp"]), mcpUnconfirmed, mcpStep, true);
        guard();
        current = read();
        requireSafe(next.server && matchesServer(current.server, next.server), "After Claude Code added routr's MCP server, ~/.claude.json does not hold the entry routr asked for.", mcpStep, true);
        save({ stage: saved ? "writing" : "server", plan: next.writing });
        requireSafe(current.raw === before.raw, "Claude Code rewrote ~/.claude/settings.json while it added routr's MCP server.", "Run routr doctor --fix again.", true);
      }
      if (hooks) {
        save({ stage: "writing", plan: wire ? next.writing : saved?.plan });
        requireSafe(isDeepStrictEqual(current, read()), changedMeanwhile("~/.claude/settings.json or ~/.claude.json"), retryStep);
        if (!wire) removal.start("hooks");
        writeSettings(current.path, current.raw, next.settings);
        if (!wire && isDeepStrictEqual(snapshot(current.path, "~/.claude/settings.json").data, next.settings)) removal.confirm("hooks");
      }
      guard();
      const last = read();
      requireSafe(isDeepStrictEqual(last.settings, next.settings) && isDeepStrictEqual(current.server, last.server), changedMeanwhile("~/.claude/settings.json or ~/.claude.json"), retryStep);
      if (wire) save({ stage: "ready", plan: next.receipt });
      else if (server) {
        save({ stage: "removing", plan: saved?.plan });
        requireSafe(isDeepStrictEqual(last, read()), changedMeanwhile("~/.claude/settings.json or ~/.claude.json"), retryStep);
        removal.start("user MCP entry");
        requireSafe(await mcp(["remove", "--scope", "user", "routr"]), mcpUnconfirmed, mcpStep, true);
        const end = read();
        requireSafe(end.server === undefined, "Claude Code still lists the routr MCP server after removing it.", mcpStep, true);
        removal.confirm("user MCP entry");
        requireSafe(!referencesTeam(end.settings, end.server), "~/.claude/settings.json still holds a routr hook after removal.", hookStep, true);
      }
    };
  }, missing ? [serverStep, hookStep] : undefined);
}
export const installer = { configure: configureClaude };
