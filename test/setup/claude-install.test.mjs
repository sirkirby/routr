import { expect, test } from "bun:test";
import { chmodSync, statSync, existsSync, linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scratch } from "../helpers.mjs";
import { configureClaude } from "../../src/setup/claude-install.ts";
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
      mkdirSync(join(root, "bin here"));
      writeFileSync(binary, "", { mode: 0o700 });
      const settings = join(root, ".claude", "settings.json"), registry = join(root, ".claude.json");
      const proof = join(STATE_DIR(), "teams", "claude-install.json");
      expect(STATE_DIR().startsWith(root)).toBe(true);
      mkdirSync(join(root, ".claude"), { mode: 0o700 });
      write(settings, original);
      write(registry, { mcpServers: neighbor });
      const calls = [], mcp = async args => {
        calls.push(args);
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

// What a person is told when routr will not register. routr 1.0.0 answered every one of these with the same
// sentence, "Routr could not verify the registration.", and doctor passed it on.
scenario("a refusal names the file and what is wrong with it", async ({ binary, root, settings, registry, proof }) => {
  const clean = readFileSync(settings, "utf8"), servers = readFileSync(registry, "utf8");
  const told = async () => {
    const result = await configureClaude("diagnose", { binary, check: async () => true, version: async () => "2.1.139 (Claude Code)" });
    expect(result.ok).toBe(false);
    expect(result.text).not.toContain("personal-setting");
    return result.text + " " + result.next;
  };
  for (const [text, says] of [
    ["\ufeff" + clean, "~/.claude/settings.json starts with a byte-order mark"],
    ["", "~/.claude/settings.json is empty"],
    ['{ // note\n"private": "personal-setting" }', "~/.claude/settings.json is not strict JSON"],
    ['{"private":"personal-setting","days":30.0}', "~/.claude/settings.json repeats a key, or writes a number"],
    ['{"private":"personal-setting","hooks":{"Stop":{"hooks":[]}}}', "The hooks section of ~/.claude/settings.json is not in the shape"],
  ]) {
    writeFileSync(settings, text);
    expect(await told()).toContain(says);
  }
  writeFileSync(settings, clean);
  writeFileSync(registry, "\ufeff" + servers);
  expect(await told()).toContain("~/.claude.json starts with a byte-order mark");
  // The registry is only read, so its size and how it writes numbers are Claude Code's business.
  writeFileSync(registry, JSON.stringify({ used: "30.0", mcpServers: neighbor, pad: "x".repeat(9 * 1024 * 1024) }).replace('"30.0"', "30.0"));
  expect((await configureClaude("diagnose", { binary, check: async () => true, version: async () => "2.1.139 (Claude Code)" })).ok).toBe(true);
  writeFileSync(registry, servers);
  writeFileSync(join(root, ".claude", ".claude.json"), "{}");
  expect(await told()).toContain("~/.claude/.claude.json");
  unlinkSync(join(root, ".claude", ".claude.json"));
  // Routr's own record: nobody can correct it, so the step names the file to remove.
  mkdirSync(join(STATE_DIR(), "teams"), { recursive: true, mode: 0o700 });
  writeFileSync(proof, '{"stage":"ready","plan":{"version":1}}\n', { mode: 0o600 });
  const record = await told();
  expect(record).toContain("Routr's record of what it registered for Claude Code is not one this version wrote.");
  expect(record).toContain(proof);
});

scenario("wire twice, preserve neighbors added later, remove twice and remove safely", async ({ act, binary, settings, registry, proof, calls, mcp }) => {
  expect(existsSync(STATE_DIR())).toBe(false);
  expect(await act("wire")).toBe(true);
  const first = read(settings);
  expect(first.hooks.SessionStart).toHaveLength(2);
  for (const event of ["SessionStart", "UserPromptSubmit", "SessionEnd", "Stop"]) {
    const group = first.hooks[event].at(-1);
    expect(group.hooks).toEqual([{ type: "command", command: binary, args: ["team", "claude-hook"], timeout: 5 }]);
    expect(group.matcher).toBeUndefined();
  }
  expect(read(registry).mcpServers).toEqual({ ...neighbor, routr: { type: "stdio", command: binary, args: ["team", "claude-mcp"], env: {} } });
  const updated = read(registry);
  updated.mcpServers.routr.env = { MODE: "custom" };
  write(registry, updated);
  expect(readFileSync(proof, "utf8")).not.toContain("personal-setting");
  expect(await act("wire")).toBe(true);
  expect(read(settings)).toEqual(first);
  expect(read(registry)).toEqual(updated);
  first.hooks.SessionEnd.push({ hooks: [{ type: "prompt", prompt: "new" }] });
  write(settings, first);
  // Claude can publish unrelated session state between planning and removal.
  expect(await act("remove", { mcp: args => {
    write(registry, { ...read(registry), session: "private" });
    return mcp(args);
  } })).toBe(true);
  expect(read(registry).session).toBe("private");
  expect(await act("remove")).toBe(true);
  expect(read(settings)).toEqual({ ...original, hooks: { ...original.hooks, SessionEnd: [first.hooks.SessionEnd[1]] } });
  expect(read(registry).mcpServers).toEqual(neighbor);
  expect(existsSync(proof)).toBe(false);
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
});

scenario("an edited hook stops removal until repaired", async ({ act, settings, calls }) => {
  expect(await act("wire")).toBe(true);
  const doc = read(settings);
  const edited = structuredClone(doc);
  edited.hooks.SessionEnd[0].hooks[0].timeout++;
  write(settings, edited);
  expect(await act("wire")).toBe(false);
  expect(await act("remove")).toBe(false);
  expect(read(settings)).toEqual(edited);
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
});

scenario("an empty Claude account override cannot direct registration into the wrong folder", async ({ act, calls }) => {
  process.env.CLAUDE_CONFIG_DIR = "";
  expect(await act("wire")).toBe(false);
  expect(calls).toHaveLength(0);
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

scenario("a renamed Claude server blocks removal even after hooks disappear", async f => {
  expect(await f.act("wire")).toBe(true);
  const server = read(f.registry).mcpServers.routr;
  const unrelated = { other: { ...server, command: "another" }, different: { ...server, args: ["team", "status"] } };
  const renamed = { mcpServers: { ...unrelated, renamed: server } };
  write(f.registry, renamed);
  write(f.settings, original);
  expect(await f.act("remove")).toBe(false);
  expect(existsSync(f.proof)).toBe(true);
  unlinkSync(f.proof);
  expect(await f.act("wire")).toBe(false);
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
