import { expect, test } from "bun:test";
import { chmodSync, statSync, existsSync, linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { scratch } from "../helpers.mjs";
import { configureClaude } from "../../src/setup/claude-install.ts";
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
        expect(automatic(undefined, "claude")).toBe(false);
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
        const result = await configureClaude(action, { binary, check: async () => true, version: async () => "2.1.139 (Claude Code)", mcp, ...opts });
        expect(result.text).not.toContain("personal-setting");
        return result.ok;
      };
      await body({ binary, root, settings, registry, calls, mcp, act, proof });
    } finally {
      for (const [k, v] of before) if (v === undefined) delete env[k]; else env[k] = v;
    }
  });
}

scenario("wire twice, preserve neighbors added later, remove twice and remove safely", async ({ act, binary, settings, registry, proof, calls }) => {
  expect(existsSync(STATE_DIR())).toBe(false);
  expect(await act("wire")).toBe(true);
  const first = read(settings);
  expect(first.hooks.SessionStart).toHaveLength(2);
  for (const event of ["SessionStart", "PreToolUse", "SessionEnd"]) {
    const group = first.hooks[event].at(-1);
    expect(group.hooks).toEqual([{ type: "command", command: binary, args: ["team", "claude-hook"], timeout: 5 }]);
    expect(group.matcher).toBe(event === "PreToolUse" ? "^mcp__routr__" : undefined);
  }
  expect(read(registry).mcpServers).toEqual({ ...neighbor, routr: { type: "stdio", command: binary, args: ["team", "claude-mcp"], env: {} } });
  const updated = read(registry);
  updated.mcpServers.routr.env = { MODE: "custom" };
  write(registry, updated);
  expect(readFileSync(proof, "utf8")).not.toContain("personal-setting");
  expect(await act("wire")).toBe(true);
  expect(read(settings)).toEqual(first);
  expect(read(registry)).toEqual(updated);
  expect(automatic(undefined, "claude")).toBe(true);
  first.hooks.SessionEnd.push({ hooks: [{ type: "prompt", prompt: "new" }] });
  write(settings, first);
  // Claude can publish unrelated session state between planning and removal.
  const removing = act("remove");
  queueMicrotask(() => write(registry, { ...updated, session: "private" }));
  expect(await removing).toBe(true);
  expect(read(registry).session).toBe("private");
  expect(await act("remove")).toBe(true);
  expect(read(settings)).toEqual({ ...original, hooks: { ...original.hooks, SessionEnd: [first.hooks.SessionEnd[1]] } });
  expect(read(registry).mcpServers).toEqual(neighbor);
  expect(existsSync(proof)).toBe(false);
  expect(automatic(undefined, "claude")).toBe(false);
  expect(calls).toHaveLength(2);
  expect(read(settings).private).toBe("personal-setting");
});

scenario("foreign, malformed, duplicate, linked and lossy input or no sign-in cause no installation", async ({ act, settings, registry, calls, root }) => {
  expect(await act("wire", { check: async () => false })).toBe(false);
  for (const raw of ['{"x":1,"\\u0078":2}', '{"large":9007199254740993}', '/* comment */{}', '[]', 'null']) {
    writeFileSync(settings, raw);
    expect(await act("wire")).toBe(false);
    expect(readFileSync(settings, "utf8")).toBe(raw);
  }
  write(settings, original);
  const link = join(root, "other");
  linkSync(settings, link);
  expect(await act("wire")).toBe(false);
  unlinkSync(link);
  write(registry, { mcpServers: { routr: neighbor.other } });
  expect(await act("wire")).toBe(false);
  expect(calls).toHaveLength(0);
  expect(automatic(undefined, "claude")).toBe(false);
});

scenario("an edited hook stops removal until repaired, without withdrawing the lead", async ({ act, settings, calls }) => {
  expect(await act("wire")).toBe(true);
  const doc = read(settings);
  const edited = structuredClone(doc);
  edited.hooks.SessionEnd[0].hooks[0].timeout++;
  write(settings, edited);
  expect(await act("wire")).toBe(false);
  expect(await act("remove")).toBe(false);
  expect(read(settings)).toEqual(edited);
  expect(automatic(undefined, "claude")).toBe(true);
  expect(calls).toHaveLength(1);
  write(settings, doc);
  expect(await act("remove")).toBe(true);
  expect(read(settings)).toEqual(original);
});

scenario("a concurrent edit after registration survives interruption and retry", async ({ act, settings, mcp }) => {
  expect(await act("wire", { mcp: async args => {
    expect(await act("remove")).toBe(false);
    write(settings, { ...original, changed: true });
    return mcp(args);
  } })).toBe(false);
  expect(automatic(undefined, "claude")).toBe(false);
  expect(await act("remove", { mcp: async () => false })).toBe(false);
  expect(await act("remove")).toBe(true);
  expect(read(settings)).toEqual({ ...original, changed: true });
});

scenario("an interrupted add checks the command and arguments and preserves server preferences", async ({ act, mcp, registry, settings, calls, proof }) => {
  const interrupt = () => act("wire", { mcp: async args => { await mcp(args); return false; } });
  expect(await interrupt()).toBe(false);
  expect(read(proof).stage).toBe("adding");
  const exact = read(registry);
  exact.mcpServers.routr.env = { OTHER: "personal-setting" };
  const edited = structuredClone(exact);
  edited.mcpServers.routr.args.push("--other");
  write(registry, edited);
  expect(await act("wire")).toBe(false);
  expect(await act("remove")).toBe(false);
  expect(read(registry)).toEqual(edited);
  write(registry, exact);
  expect(await act("wire")).toBe(true);
  expect(read(proof).stage).toBe("ready");
  expect(read(registry)).toEqual(exact);
  expect(read(settings).hooks.SessionStart).toHaveLength(2);
  expect(calls).toHaveLength(1);
  expect(await act("remove")).toBe(true);
  expect(await interrupt()).toBe(false);
  expect(await act("remove")).toBe(true);
  expect(read(settings)).toEqual(original);
  expect(read(registry).mcpServers).toEqual(neighbor);
});

scenario("uninstall after manual removal or sign-out can retire an empty receipt", async ({ act, settings, registry, calls, proof }) => {
  expect(await act("wire")).toBe(true);
  write(settings, original);
  write(registry, { mcpServers: neighbor });
  expect(await act("remove", { check: async () => false })).toBe(true);
  expect(calls).toHaveLength(1);
  expect(existsSync(proof)).toBe(false);
  expect(automatic(undefined, "claude")).toBe(false);
});

scenario("an empty Claude account override cannot direct registration into the wrong folder", async ({ act, calls }) => {
  process.env.CLAUDE_CONFIG_DIR = "";
  expect(await act("wire")).toBe(false);
  expect(calls).toHaveLength(0);
});

scenario("a lost receipt cannot leave a false clean removal or let uninstall strand hooks", async ({ act, proof, settings, registry, root, calls }) => {
  const dry = () => uninstall(["--dry-run", "--json"], { home: root, accounts: [], senderStatus: () => false });
  expect(await act("wire")).toBe(true);
  unlinkSync(proof);
  expect(await act("remove")).toBe(false);
  expect(automatic(undefined, "claude")).toBe(true);
  expect((await dry()).ok).toBe(false);
  write(settings, original);
  expect((await dry()).ok).toBe(false);
  expect(await act("remove")).toBe(false);
  expect(calls).toHaveLength(1);
  write(registry, { mcpServers: neighbor });
  expect(await act("remove")).toBe(true);
  expect((await dry()).ok).toBe(true);
  write(join(dirname(proof), "claude-automatic.json"), { generation: null, unknown: true });
  expect((await dry()).ok).toBe(false);
});

scenario("a Claude removal that stopped after removing hooks can be rewired or finished", async ({ act, mcp, calls, registry, settings, proof }) => {
  const add = async args => {
    await mcp(args);
    const doc = read(registry);
    delete doc.mcpServers.routr.env;
    doc.mcpServers.routr.preference = "keep";
    write(registry, doc);
    return true;
  };
  expect(await act("wire", { mcp: add })).toBe(true);
  const before = read(registry), registered = read(settings);
  const interrupt = () => act("remove", { mcp: async () => false });
  expect(await interrupt()).toBe(false);
  expect(read(proof).stage).toBe("removing");
  expect(read(settings)).toEqual(original);
  expect(await act("wire")).toBe(true);
  expect(read(registry)).toEqual(before);
  expect(read(settings)).toEqual(registered);
  expect(calls).toHaveLength(1);
  expect(await interrupt()).toBe(false);
  expect(await act("remove")).toBe(true);
  expect(read(registry).mcpServers).toEqual(neighbor);
  expect(existsSync(proof)).toBe(false);
});

scenario("quoted team commands remain protected after an edit", async ({ act, calls, settings, binary }) => {
  expect(await act("wire")).toBe(true);
  const edited = read(settings);
  for (const list of Object.values(edited.hooks))
    list.at(-1).hooks = [{ type: "command", command: '"' + binary + '" "team" "claude-hook"' }];
  write(settings, edited);
  expect(await act("remove")).toBe(false);
  expect(read(settings)).toEqual(edited);
  expect(calls).toHaveLength(1);
});

scenario("a renamed Claude server blocks removal even after hooks and receipt disappear", async f => {
  expect(await f.act("wire")).toBe(true);
  const server = read(f.registry).mcpServers.routr;
  const unrelated = { other: { ...server, command: "another" }, different: { ...server, args: ["team", "status"] } };
  const renamed = { mcpServers: { ...unrelated, renamed: server } };
  write(f.registry, renamed);
  write(f.settings, original);
  expect(await f.act("remove")).toBe(false);
  expect(automatic(undefined, "claude")).toBe(true);
  expect(existsSync(f.proof)).toBe(true);
  unlinkSync(f.proof);
  expect(await f.act("remove")).toBe(false);
  expect(f.calls).toHaveLength(1);
  expect(read(f.registry)).toEqual(renamed);
  write(f.registry, { mcpServers: unrelated });
  expect(await f.act("remove")).toBe(true);
  expect(read(f.registry).mcpServers).toEqual(unrelated);
  writeFileSync(f.settings, "broken");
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
    const result = await configureClaude("wire", { binary: f.binary, check: async () => true,
      version: async () => "2.1.139 (Claude Code)", mcp: f.mcp });
    expect(result.ok).toBe(false);
    expect(result.text).toContain("~/" + name);
    expect(f.calls).toHaveLength(0);
    expect(existsSync(f.proof)).toBe(false);
    chmodSync(path, mode(name));
  }
  expect(await f.act("wire")).toBe(true);
  expect(statSync(f.proof).mode & 0o777).toBe(0o600);
  expect(await f.act("remove")).toBe(true);
  for (const name of paths) expect(statSync(join(f.root, name)).mode & 0o777).toBe(mode(name));
});

scenario("only register with a verified Claude version supporting command hook args", async f => {
    for (const output of [null, "", "2.1.138 (Claude Code)", "2.1.139-rc.1", "unexpected 9.9.9", "2.1.139 (Claude Code)\nprivate"]) {
      const result = await configureClaude("wire", { binary: f.binary, check: async () => true,
        version: async () => output, mcp: f.mcp });
      expect(result.ok).toBe(false);
      expect(result.text).toContain(output === null ? "gave no answer" : "2.1.139");
      expect(result.text).not.toContain("private");
      expect(existsSync(f.proof)).toBe(false);
      expect(read(f.settings)).toEqual(original);
      expect(f.calls).toEqual([]);
    }
  expect(await f.act("wire", { version: async () => "2.1.358 (Claude Code)\n" })).toBe(true);
  expect(await f.act("remove", { version: async () => null })).toBe(true);
  expect(await f.act("wire", { version: async () => "2.2.0" })).toBe(true);
});
