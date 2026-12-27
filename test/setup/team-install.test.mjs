import { registrationDue } from "../../src/setup/team-choice.ts";
import { expect, test } from "bun:test";
import { chmodSync, statSync, rmdirSync, existsSync, linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { scratch, SCRIPT } from "../helpers.mjs";
import { configureTeam, teamUninstallBlock } from "../../src/setup/team-install.ts";
import { uninstall } from "../../src/setup/uninstall.ts";
import { automatic } from "../../src/teams/store.ts";
import { STATE_DIR } from "../../src/platform/state-files.ts";

const original = { private: "personal-setting", hooks: { SessionStart: [{ hooks: [{ type: "command", command: "another" }] }] } };
const neighbor = { other: { type: "stdio", command: "existing" } };
const write = (file, data) => writeFileSync(file, JSON.stringify(data), { mode: 0o600 });
const read = file => JSON.parse(readFileSync(file, "utf8"));

function scenario(title, body) {
  test(title, async () => {
    const root = scratch("team-setup"), env = process.env;
    const before = new Map(["HOME", "USERPROFILE", "ROUTR_HOME", "CLAUDE_CONFIG_DIR"].map(k => [k, env[k]]));
    try {
      env.HOME = env.USERPROFILE = root;
      delete env.ROUTR_HOME;
      delete env.CLAUDE_CONFIG_DIR;
      const binary = join(root, "bin here", process.platform === "win32" ? "routr.exe" : "routr");
      const settings = join(root, ".claude", "settings.json"), registry = join(root, ".claude.json");
      const proof = join(STATE_DIR(), "teams", "claude-install.json");
      expect(STATE_DIR().startsWith(root)).toBe(true);
      mkdirSync(join(root, ".claude"), { mode: 0o700 });
      write(settings, original);
      write(registry, { mcpServers: neighbor });
      const calls = [], mcp = async args => {
        calls.push(args);
        expect(automatic()).toBe(false);
        const doc = read(registry);
        if (args[0] === "add") {
          expect(args).toEqual(["add", "--scope", "user", "--transport", "stdio", "routr", "--", binary, "team", "claude-mcp"]);
          doc.mcpServers.routr = { type: "stdio", command: binary, args: ["team", "claude-mcp"], env: {} };
        } else {
          expect(args).toEqual(["remove", "--scope", "user", "routr"]);
          delete doc.mcpServers.routr;
        }
        write(registry, doc);
        return true;
      };
      const act = async (action, opts) => {
        const result = await configureTeam(action, { binary, check: async () => true, version: async () => "2.1.139 (Claude Code)", mcp, ...opts });
        expect(result.text).not.toContain("personal-setting");
        return result.ok;
      };
      await body({ binary, root, settings, registry, calls, mcp, act, proof });
    } finally {
      for (const [k, v] of before) if (v === undefined) delete env[k]; else env[k] = v;
    }
  });
}

scenario("enable twice, preserve neighbors added later, disable twice and remove safely", async ({ act, settings, registry, proof, calls, root }) => {
  expect(await act("status")).toBe(true);
  expect(existsSync(STATE_DIR())).toBe(false);
  expect(await act("enable")).toBe(true);
  const first = read(settings);
  expect(first.hooks.SessionStart).toHaveLength(2);
  expect(readFileSync(proof, "utf8")).not.toContain("personal-setting");
  expect(await act("status")).toBe(true);
  expect(await act("enable")).toBe(true);
  expect(read(settings)).toEqual(first);
  expect(automatic()).toBe(true);
  const remove = () => uninstall(["--yes", "--json"], { home: root, binary: null, accounts: [], senderStatus: () => false });
  expect((await remove()).error).toContain("team disable");
  first.hooks.SessionEnd.push({ hooks: [{ type: "prompt", prompt: "new" }] });
  write(settings, first);
  expect(await act("disable")).toBe(true);
  expect(await act("disable")).toBe(true);
  expect(read(settings)).toEqual({ ...original, hooks: { ...original.hooks, SessionEnd: [first.hooks.SessionEnd[1]] } });
  expect(read(registry).mcpServers).toEqual(neighbor);
  expect(existsSync(proof)).toBe(false);
  expect(automatic()).toBe(false);
  expect(calls).toHaveLength(2);
  expect((await remove()).ok).toBe(true);
  expect(read(settings).private).toBe("personal-setting");
});

scenario("foreign, malformed, duplicate, linked and lossy input or no sign-in cause no installation", async ({ act, settings, registry, calls, root }) => {
  expect(await act("enable", { check: async () => false })).toBe(false);
  for (const raw of ['{"x":1,"\\u0078":2}', '{"large":9007199254740993}', '/* comment */{}', '[]', 'null']) {
    writeFileSync(settings, raw);
    expect(await act("enable")).toBe(false);
    expect(readFileSync(settings, "utf8")).toBe(raw);
  }
  write(settings, original);
  const link = join(root, "other");
  linkSync(settings, link);
  expect(await act("enable")).toBe(false);
  unlinkSync(link);
  write(registry, { mcpServers: { routr: neighbor.other } });
  expect(await act("enable")).toBe(false);
  expect(calls).toHaveLength(0);
  expect(automatic()).toBe(false);
});

scenario("an edited registration stops removal after revocation, then can be repaired", async ({ act, settings, calls }) => {
  expect(await act("enable")).toBe(true);
  const doc = read(settings);
  write(settings, { ...doc, hooks: { ...doc.hooks, SessionEnd: [] } });
  expect(await act("status")).toBe(false);
  expect(await act("disable")).toBe(false);
  expect(read(settings).hooks.SessionEnd).toEqual([]);
  expect(automatic()).toBe(false);
  expect(calls).toHaveLength(1);
  write(settings, doc);
  expect(await act("disable")).toBe(true);
  expect(read(settings)).toEqual(original);
});

scenario("a concurrent edit after registration survives interruption and manual reconciliation", async ({ act, settings, mcp, proof, registry }) => {
  expect(await act("enable", { mcp: async args => {
    expect(await act("disable")).toBe(false);
    write(settings, { ...original, changed: true });
    return mcp(args);
  } })).toBe(false);
  expect(read(proof).stage).toBe("server");
  expect(automatic()).toBe(false);
  expect(await act("disable", { mcp: async () => false })).toBe(false);
  expect(await act("disable")).toBe(false);
  write(registry, { mcpServers: neighbor });
  expect(await act("disable")).toBe(true);
  expect(read(settings)).toEqual({ ...original, changed: true });
});

scenario("a lost registration result cannot authorize removal of an identical server", async ({ act, mcp, registry, settings, calls }) => {
  expect(await act("enable", { mcp: async args => { await mcp(args); return false; } })).toBe(false);
  expect(await act("disable")).toBe(false);
  expect(read(settings)).toEqual(original);
  expect(calls).toHaveLength(1);
  expect(read(registry).mcpServers.routr).toBeDefined();
  write(registry, { mcpServers: neighbor });
  expect(await act("disable")).toBe(true);
  expect(automatic()).toBe(false);
});

scenario("disabling after manual removal or sign-out can retire an empty receipt", async ({ act, settings, registry, calls, proof }) => {
  expect(await act("enable")).toBe(true);
  write(settings, original);
  write(registry, { mcpServers: neighbor });
  expect(await act("disable", { check: async () => false })).toBe(true);
  expect(calls).toHaveLength(1);
  expect(existsSync(proof)).toBe(false);
  expect(automatic()).toBe(false);
});

scenario("when Claude has been removed, disable needs no CLI and preserves any remaining files", async ({ act, settings, registry, calls, proof }) => {
  expect(await act("enable")).toBe(true);
  unlinkSync(registry);
  unlinkSync(settings);
  rmdirSync(dirname(settings));
  expect(await act("disable", { check: async () => false })).toBe(true);
  expect(existsSync(proof)).toBe(false);
  expect(calls).toHaveLength(1);
});

scenario("disable retries short publication contention and explains a failed withdrawal", async ({ act, proof, binary }) => {
  expect(await act("enable")).toBe(true);
  const guard = join(dirname(proof), "automatic.json.takeover");
  writeFileSync(guard, String(process.pid));
  const answer = await configureTeam("disable", { binary, check: async () => false });
  expect(answer.ok).toBe(false);
  expect(automatic()).toBe(true);
  expect(answer.text).toContain("may still be on");
  const pending = act("disable");
  unlinkSync(guard);
  expect(await pending).toBe(true);
  expect(automatic()).toBe(false);
});

scenario("an empty Claude account override cannot direct registration into the wrong folder", async ({ act, calls }) => {
  process.env.CLAUDE_CONFIG_DIR = "";
  expect(await act("enable")).toBe(false);
  expect(calls).toHaveLength(0);
});

scenario("a lost receipt cannot leave a false clean disable or let uninstall strand hooks", async ({ act, proof, settings, registry, root, calls }) => {
  const dry = () => uninstall(["--dry-run", "--json"], { home: root, accounts: [], senderStatus: () => false });
  expect(await act("enable")).toBe(true);
  unlinkSync(proof);
  expect(await act("disable")).toBe(false);
  expect(automatic()).toBe(false);
  expect(await act("status")).toBe(false);
  expect((await dry()).ok).toBe(false);
  write(settings, original);
  expect((await dry()).ok).toBe(false);
  expect(await act("disable")).toBe(false);
  expect(calls).toHaveLength(1);
  write(registry, { mcpServers: neighbor });
  expect(await act("disable")).toBe(true);
  expect((await dry()).ok).toBe(true);
  write(join(dirname(proof), "automatic.json"), { generation: null, unknown: true });
  expect((await dry()).ok).toBe(false);
});

scenario("interruption before add can be cleared offline", async ({ act, proof }) => {
  expect(await act("enable", { mcp: async () => false })).toBe(false);
  expect(read(proof).stage).toBe("adding");
  expect(await act("disable", { check: async () => false })).toBe(true);
  expect(existsSync(proof)).toBe(false);
});

scenario("project errors do not advise disabling unrelated projects", ({ root }) => {
  for (const action of ["include", "exclude"]) {
    const p = Bun.spawnSync([process.execPath, "--no-env-file", SCRIPT, "team", action], {
      cwd: root, env: { HOME: root, USERPROFILE: root, PATH: process.env.PATH }, stdin: "ignore",
    });
    expect(p.exitCode).toBe(1);
    expect(p.stderr.toString()).toContain("Git project");
    expect(p.stderr.toString()).not.toContain("team disable");
  }
});

scenario("an uncertain Claude removal cannot authorize deletion of a restored server", async ({ act, mcp, calls, registry }) => {
  expect(await act("enable")).toBe(true);
  const before = read(registry);
  expect(await act("disable", { mcp: async args => { await mcp(args); return false; } })).toBe(false);
  write(registry, before);
  expect(await act("disable")).toBe(false);
  expect(read(registry)).toEqual(before);
  expect(calls).toHaveLength(2);
});

scenario("quoted team commands remain protected after an edit", async ({ act, calls, settings, binary }) => {
  expect(await act("enable")).toBe(true);
  const edited = read(settings);
  for (const list of Object.values(edited.hooks))
    list.at(-1).hooks = [{ type: "command", command: '"' + binary + '" "team" "claude-hook"' }];
  write(settings, edited);
  expect(await act("disable")).toBe(false);
  expect(read(settings)).toEqual(edited);
  expect(calls).toHaveLength(1);
});

scenario("an edit exceeding the read limit stops before Claude registration", async ({ act, calls, settings }) => {
  write(settings, { other: "é".repeat(4 * 1024 * 1024 - 60) });
  expect(await act("enable")).toBe(false);
  expect(calls).toHaveLength(0);
});

scenario("shared project controls work with a Claude account override", ({ root }) => {
  const env = { HOME: root, USERPROFILE: root, PATH: process.env.PATH, CLAUDE_CONFIG_DIR: join(root, "alternate") };
  const run = args => Bun.spawnSync(args, { cwd: root, env, stdin: "ignore" }).exitCode;
  expect(run(["git", "init", "-q"])).toBe(0);
  for (const action of ["exclude", "include"]) expect(run([process.execPath, "--no-env-file", SCRIPT, "team", action])).toBe(0);
});

scenario("setup respects a prior or concurrent disable, manual enable remains available", async f => {
  const enabled = async (action, opts) => await f.act(action, opts);
  expect(registrationDue("claude")).toBe(true);
  expect(await enabled("disable")).toBe(true);
  expect(registrationDue("claude")).toBe(false);
  expect(await enabled("enable", { fromSetup: true })).toBe(false);
  expect(await enabled("enable")).toBe(true);
  expect(await enabled("disable")).toBe(true);
  expect(registrationDue("claude")).toBe(false);
  expect(teamUninstallBlock(f.root)).toBeUndefined();
});

scenario("full setup registers once and skips a second request under the lock", async f => {
  const register = async (action = "enable", opts = { fromSetup: true }) => await f.act(action, opts);
  expect(await register()).toBe(true);
  expect(registrationDue("claude")).toBe(false);
  expect(await register()).toBe(false);
  expect(automatic(undefined, "claude")).toBe(true);
});

scenario("a renamed Claude server blocks removal even after hooks and receipt disappear", async f => {
  expect(await f.act("enable")).toBe(true);
  const server = read(f.registry).mcpServers.routr;
  const unrelated = { other: { ...server, command: "another" }, different: { ...server, args: ["team", "status"] } };
  const renamed = { mcpServers: { ...unrelated, renamed: server } };
  write(f.registry, renamed);
  write(f.settings, original);
  expect(await f.act("disable")).toBe(false);
  expect(automatic()).toBe(false);
  expect(existsSync(f.proof)).toBe(true);
  unlinkSync(f.proof);
  expect(await f.act("disable")).toBe(false);
  expect(await f.act("status")).toBe(false);
  expect(teamUninstallBlock(f.root)).toBeDefined();
  expect(f.calls).toHaveLength(1);
  expect(read(f.registry)).toEqual(renamed);
  write(f.registry, { mcpServers: unrelated });
  expect(await f.act("disable")).toBe(true);
  expect(read(f.registry).mcpServers).toEqual(unrelated);
  writeFileSync(f.settings, "broken");
  expect(teamUninstallBlock(f.root)).toBeUndefined();
});

scenario("completed Claude disable survives later unreadable settings and keeps manual opt-out", async f => {
  expect(await f.act("enable")).toBe(true);
  expect(await f.act("disable")).toBe(true);
  writeFileSync(f.settings, "broken");
  expect(teamUninstallBlock(f.root)).toBeUndefined();
  expect(registrationDue("claude")).toBe(false);
  expect(await f.act("status")).toBe(true);
});

scenario("Claude retries interrupted cleanup without repeating the server deletion", async f => {
  expect(await f.act("enable")).toBe(true);
  const setting = join(dirname(f.proof), "automatic.json"), guard = setting + ".takeover";
  expect(await f.act("disable", { mcp: async args => {
    await f.mcp(args);
    writeFileSync(guard, String(process.pid));
    return true;
  } })).toBe(false);
  expect(read(f.proof).stage).toBe("removing");
  expect(read(setting)).toEqual({ generation: null });
  expect(teamUninstallBlock(f.root)).toBeDefined();
  unlinkSync(guard);
  expect(await f.act("disable")).toBe(true);
  expect(f.calls).toHaveLength(2);
  expect(existsSync(setting)).toBe(false);
  expect(existsSync(f.proof)).toBe(false);
  expect(teamUninstallBlock(f.root)).toBeUndefined();
});

scenario("Claude registration preserves user-owned group-writable paths and refuses world writes", async f => {
  if (process.platform === "win32") return;
  const paths = [".local", ".claude", ".claude/settings.json", ".claude.json"];
  mkdirSync(join(f.root, ".local"), { recursive: true });
  const mode = name => name.endsWith(".json") ? 0o664 : 0o775;
  for (const name of paths) chmodSync(join(f.root, name), mode(name));
  for (const name of paths) {
    const path = join(f.root, name);
    chmodSync(path, mode(name) | 2);
    const result = await configureTeam("enable", { binary: f.binary, check: async () => true,
      version: async () => "2.1.139 (Claude Code)", mcp: f.mcp });
    expect(result.ok).toBe(false);
    expect(result.text).toContain("~/" + name);
    expect(f.calls).toHaveLength(0);
    expect(existsSync(f.proof)).toBe(false);
    chmodSync(path, mode(name));
  }
  expect(await f.act("enable")).toBe(true);
  expect(statSync(f.proof).mode & 0o777).toBe(0o600);
  expect(await f.act("disable")).toBe(true);
  for (const name of paths) expect(statSync(join(f.root, name)).mode & 0o777).toBe(mode(name));
});

scenario("only register with a verified Claude version supporting command hook args", async f => {
  for (const fromSetup of [false, true]) {
    for (const output of [null, "", "2.1.138 (Claude Code)", "2.1.139-rc.1", "unexpected 9.9.9", "2.1.139 (Claude Code)\nprivate"]) {
      const result = await configureTeam("enable", { binary: f.binary, fromSetup, check: async () => true,
        version: async () => output, mcp: f.mcp });
      expect(result.ok).toBe(false);
      expect(result.text).toContain("2.1.139");
      expect(result.text).not.toContain("private");
      expect(existsSync(f.proof)).toBe(false);
      expect(read(f.settings)).toEqual(original);
      expect(f.calls).toEqual([]);
    }
  }
  expect(await f.act("enable", { version: async () => "2.1.358 (Claude Code)\n" })).toBe(true);
  expect(await f.act("disable", { version: async () => null })).toBe(true);
  expect(await f.act("enable", { version: async () => "2.2.0" })).toBe(true);
});
