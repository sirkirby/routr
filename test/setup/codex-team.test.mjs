import { expect, test } from "bun:test";
import { statSync, chmodSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scratch } from "../helpers.mjs";
import { codexHookCommand } from "../../src/setup/codex-settings.ts";
import { configureCodex } from "../../src/setup/codex-install.ts";
import { configureClaude } from "../../src/setup/claude-install.ts";
import { automatic, teamDirectory } from "../../src/teams/store.ts";

function scenario(title, body) {
  test(title, async () => {
    const env = process.env, keys = ["HOME", "USERPROFILE", "ROUTR_HOME", "CODEX_HOME"];
    const prior = new Map(keys.map(k => [k, env[k]]));
    try {
      const root = scratch("codex team"), folder = join(root, ".codex"), file = join(folder, "config.toml");
      const binary = join(root, "bin space", process.platform === "win32" ? "routr.exe" : "routr");
      env.HOME = env.USERPROFILE = root;
      delete env.ROUTR_HOME;
      delete env.CODEX_HOME;
      mkdirSync(folder, { mode: 0o700 });
      writeFileSync(file, "model='fixture'\n", { mode: 0o600 });
      const neighbor = { hooks: [{ type: "command", command: "~/.codex-hooks/notify.sh" }] };
      const config = { mcp_servers: { neighbor: { command: "untouched" } },
        hooks: { SessionStart: [neighbor], state: { private: { trusted_hash: "personal" } } } };
      const original = structuredClone(config);
      let version = 0;
      const updates = [], layer = { name: { type: "user", file, profile: null }, config };
      // What Codex says it loads: each handler of the user's two hook files, or none from a hooks.json it rejects.
      const loads = { json: true };
      const listed = (hooks, sourcePath) => Object.values(hooks ?? {}).flatMap(list => Array.isArray(list)
        ? list.flatMap(group => (group.hooks ?? []).map(() => ({ source: "user", sourcePath }))) : []);
      const call = async (method, params) => {
        if (method === "config/read") return { layers: [structuredClone({ ...layer, version: String(version) })] };
        if (method === "hooks/list") {
          const separate = join(folder, "hooks.json");
          const theirs = loads.json && statSync(separate, { throwIfNoEntry: false }) ? JSON.parse(readFileSync(separate, "utf8")).hooks : {};
          return { data: [{ cwd: params.cwds[0], hooks: [...listed(theirs, separate), ...listed(config.hooks, file)] }] };
        }
        expect(method).toBe("config/batchWrite");
        expect(params).toMatchObject({ expectedVersion: String(version), reloadUserConfig: false });
        updates.push(params);
        for (const { keyPath, value, mergeStrategy } of params.edits) {
          expect(mergeStrategy).toBe("replace");
          const [table, name] = keyPath.split(".");
          if (value === null) delete config[table][name];
          else config[table][name] = structuredClone(value);
        }
        version++;
        return { status: "ok", filePath: file };
      };
      const run = (action, opts = {}) => configureCodex(action, { binary, check: async () => true, call, ...opts });
      await body({ run, config, original, updates, call, root, folder, layer, binary, loads,
        proof: join(teamDirectory(), "codex-install.json"), on: () => automatic(undefined, "codex") });
    } finally {
      for (const [k, v] of prior) { if (v === undefined) delete env[k]; else env[k] = v; }
    }
  });
}

scenario("one versioned batch adds the Codex entries and leaves trust and the other harness alone", async f => {
  f.config.hooks.SessionEnd = [];
  f.original.hooks.SessionEnd = [];
  const unrelated = async (method, params) => {
    const result = await f.call(method, params);
    if (method === "config/read") writeFileSync(f.layer.name.file, "model='fixture'\n# unrelated change " + f.updates.length);
    return result;
  };
  expect((await f.run("wire", { call: unrelated })).ok).toBe(true);
  expect(f.on()).toBe(true);
  expect(automatic(undefined, "claude")).toBe(false);
  expect(f.config.mcp_servers.routr).toEqual({ command: f.binary, args: ["team", "codex-mcp"], env_vars: ["ROUTR_WORKER"] });
  expect(f.config.hooks.SessionStart[0]).toEqual(f.original.hooks.SessionStart[0]);
  expect(f.config.hooks.PreToolUse[0].matcher).toBe("^mcp__routr__");
  expect(f.config.hooks.SessionEnd[0].hooks[0].timeout).toBe(3);
  expect(f.config.hooks.UserPromptSubmit[0].hooks[0].command).toContain("team codex-hook");
  const preferences = { tools: { wait: { approval_mode: "approve" } }, startup_timeout_sec: 30, enabled: false };
  Object.assign(f.config.mcp_servers.routr, preferences);
  expect((await f.run("wire")).ok).toBe(true);
  expect(f.config.mcp_servers.routr).toMatchObject(preferences);
  expect(f.updates).toHaveLength(1);
  expect(JSON.stringify(f.updates)).not.toContain("personal");
  expect(readFileSync(f.proof, "utf8")).not.toContain("personal");
  expect((await f.run("remove")).ok).toBe(true);
  expect(f.on()).toBe(false);
  expect(f.config).toEqual(f.original);
  expect(f.updates).toHaveLength(2);
});

scenario("hooks join the person's own in hooks.json, so Codex reads one hook file", async f => {
  const separate = join(f.folder, "hooks.json");
  const theirs = { description: "kept", hooks: { SessionStart: [...f.config.hooks.SessionStart, { matcher: "x" },
    { hooks: [{ type: "mcp_tool", server: "theirs", tool: "note", input: { ratio: 0.5 } }] }] } };
  delete f.config.hooks.SessionStart;
  delete f.original.hooks.SessionStart;
  writeFileSync(separate, JSON.stringify(theirs), { mode: 0o640 });
  const read = () => JSON.parse(readFileSync(separate, "utf8"));
  // A hooks.json Codex loads nothing from is no place for routr's hooks: they go to config.toml, as with no such file.
  f.loads.json = false;
  expect((await f.run("wire")).ok).toBe(true);
  expect(read()).toEqual(theirs);
  expect(f.config.hooks.SessionStart).toHaveLength(1);
  expect(f.config.hooks.SessionStart[0].hooks[0].command).toContain("team codex-hook");
  expect((await f.run("remove")).ok).toBe(true);
  expect(f.config).toEqual(f.original);
  f.updates.length = 0;
  f.loads.json = true;
  expect((await f.run("wire")).ok).toBe(true);
  expect(f.updates[0].edits.map(e => e.keyPath)).toEqual(["mcp_servers.routr"]);
  expect(f.config.hooks).toEqual(f.original.hooks);
  expect(read().hooks.SessionStart).toEqual([...theirs.hooks.SessionStart, { hooks: [{ type: "command", command: codexHookCommand(f.binary, process.platform === "win32"), timeout: 5 }] }]);
  expect(Object.keys(read().hooks)).toEqual(["SessionStart", "UserPromptSubmit", "PreToolUse", "SessionEnd", "Stop"]);
  if (process.platform !== "win32") expect(statSync(separate).mode & 0o777).toBe(0o640);
  // A hook the person adds to config.toml later moves nothing: the receipt says where routr's are.
  f.config.hooks.Stop = [theirs.hooks.SessionStart[0]];
  expect((await f.run("remove")).ok).toBe(true);
  expect(read()).toEqual(theirs);
  delete f.config.hooks.Stop;
  expect(f.config).toEqual(f.original);
  expect((await f.run("wire")).ok).toBe(true);
  const missing = { missing: true, call: () => { throw new Error("no CLI"); } };
  const dry = await f.run("inspect", missing);
  expect(dry.manual).toEqual([expect.stringContaining("[mcp_servers.routr]")]);
  expect(read().hooks.SessionStart).toHaveLength(4);
  expect((await f.run("remove", missing)).manual).toEqual(dry.manual);
  expect(read()).toEqual(theirs);
  expect(f.config.mcp_servers.routr).toBeDefined();
});

scenario("a hooks.json edit during the Codex server write survives and the next run keeps it", async f => {
  const file = join(f.folder, "hooks.json");
  const theirs = { hooks: { SessionStart: f.config.hooks.SessionStart } };
  f.config.hooks = {};
  f.config.mcp_servers = {};
  writeFileSync(file, JSON.stringify(theirs));
  const changed = JSON.stringify({ ...theirs, description: "personal edit" }, null, 2);
  const call = async (method, params) => {
    const reply = await f.call(method, params);
    if (method === "config/batchWrite") writeFileSync(file, changed);
    return reply;
  };
  expect((await f.run("wire", { call })).ok).toBe(false);
  expect(readFileSync(file, "utf8")).toBe(changed);
  expect((await f.run("wire")).ok).toBe(true);
  expect(f.updates).toHaveLength(1);
  expect(JSON.parse(readFileSync(file, "utf8")).description).toBe("personal edit");
  // A kill after the last TOML entry was removed leaves only the JSON edit.
  const cutOff = await f.run("remove", { call: async (method, params) => {
    const result = await f.call(method, params);
    if (method === "config/batchWrite") {
      writeFileSync(f.layer.name.file, "");
      throw new Error("lost reply");
    }
    return result;
  } });
  expect(cutOff.ok).toBe(false);
  expect((await f.run("remove")).ok).toBe(true);
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(JSON.parse(changed));
});

scenario("an existing entry, conflicting hook or different config layer prevents registration", async f => {
  const check = async () => {
    expect((await f.run("wire")).ok).toBe(false);
    expect(f.on()).toBe(false);
    expect(f.updates).toEqual([]);
  };
  expect((await f.run("wire", { check: async () => false })).ok).toBe(false);
  expect(f.updates).toEqual([]);
  f.config.mcp_servers.routr = { command: "private", enabled: false };
  await check();
  delete f.config.mcp_servers.routr;
  f.layer.name.file += "-elsewhere";
  await check();
  f.layer.name.file = join(f.folder, "config.toml");
  const hook = { hooks: [{ type: "command", command: "routr team codex-hook" }] };
  f.config.hooks.SessionEnd = [hook];
  await check();
  delete f.config.hooks.SessionEnd;
  writeFileSync(join(f.folder, "hooks.json"), JSON.stringify({ hooks: { SessionStart: [hook] } }));
  await check();
});

scenario("a lost batch reply resumes with the recorded Codex command and arguments", async f => {
  const attempt = await f.run("wire", { call: async (method, params) => {
    const result = await f.call(method, params);
    if (method === "config/batchWrite") throw new Error("private-value");
    return result;
  } });
  expect(attempt.ok).toBe(false);
  expect(JSON.stringify(attempt)).not.toContain("private-value");
  expect(f.on()).toBe(false);
  const server = f.config.mcp_servers.routr;
  server.enabled = false;
  server.args.push("--other");
  expect((await f.run("wire")).ok).toBe(false);
  expect((await f.run("remove")).ok).toBe(false);
  server.args.pop();
  expect((await f.run("wire")).ok).toBe(true);
  expect(f.config.mcp_servers.routr.enabled).toBe(false);
  expect(f.on()).toBe(true);
  expect(f.updates).toHaveLength(1);
  expect((await f.run("remove")).ok).toBe(true);
  expect(f.config).toEqual(f.original);
});

scenario("a stale version prevents publication and removal clears the empty attempt", async f => {
  const answer = await f.run("wire", { call: (method, params) => method === "config/batchWrite"
    ? { error: "personal" } : f.call(method, params) });
  expect(answer.ok).toBe(false);
  expect(f.on()).toBe(false);
  expect(f.config).toEqual(f.original);
  expect((await f.run("remove")).ok).toBe(true);
  expect(f.updates).toHaveLength(0);
});

scenario("uninstall refuses edited entries and preserves neighboring hooks", async f => {
  expect((await f.run("wire")).ok).toBe(true);
  const group = f.config.hooks.SessionEnd[0];
  group.hooks[0].timeout = 1;
  expect((await f.run("remove")).ok).toBe(false);
  expect(f.on()).toBe(true);
  expect(f.updates).toHaveLength(1);
  group.hooks[0].timeout = 3;
  const command = group.hooks[0].command;
  group.hooks[0].command = command.replace(f.binary, f.binary + ".old");
  expect((await f.run("wire")).ok).toBe(false);
  expect((await f.run("remove")).ok).toBe(false);
  group.hooks[0].command = command;
  const server = f.config.mcp_servers.routr;
  for (const change of [{ command: "another" }, { args: [...server.args, "extra"] }]) {
    f.config.mcp_servers.routr = { ...server, ...change };
    expect((await f.run("remove")).ok).toBe(false);
  }
  f.config.mcp_servers.routr = server;
  const extra = { hooks: [{ type: "command", command: "keep" }] };
  f.config.hooks.SessionEnd.push(extra);
  expect((await f.run("remove")).ok).toBe(true);
  expect(f.config.hooks.SessionEnd).toEqual([extra]);
});

scenario("losing a receipt cannot authorize removal or leave a registered binary unprotected", async f => {
  expect((await f.run("wire")).ok).toBe(true);
  unlinkSync(f.proof);
  writeFileSync(join(f.folder, "config.toml"), '[mcp_servers.routr]\nargs = ["team", "codex-mcp"]\n');
  expect((await f.run("remove")).ok).toBe(false);
  expect(f.on()).toBe(true);
  expect(f.updates).toHaveLength(1);
});

scenario("quoted or malformed hook handlers never enter a replacement batch", async f => {
  for (const handler of [null, {}, { type: "command", command: 'routr team codex-"hook"' },
    { type: "command", command: "routr team codex\\-hook" }, { type: "command", command: "unrelated", timeout: 2 ** 60 }, { type: "command", command: 'routr "team" "codex-hook"' },
    { type: "command", command: "routr", args: ["team", "codex-hook"] }]) {
    f.config.hooks.SessionEnd = [{ hooks: [handler] }];
    expect((await f.run("wire")).ok).toBe(false);
    expect(f.updates).toEqual([]);
  }
});

scenario("offline removal of the whole registration does not require signing back in", async f => {
  for (const missing of [false, true]) {
    expect((await f.run("wire")).ok).toBe(true);
    const path = join(f.folder, "config.toml");
    if (missing) unlinkSync(path);
    else writeFileSync(path, "# removed codex-hook and codex-mcp\n");
    Object.assign(f.config, structuredClone(f.original));
    expect((await f.run("remove", { check: async () => false })).ok).toBe(true);
    writeFileSync(path, "model='fixture'\n");
  }
});

scenario("a Codex removal with no reply can resume in either direction and still refuses changed commands", async f => {
  expect((await f.run("wire")).ok).toBe(true);
  f.config.mcp_servers.routr.enabled = false;
  const before = structuredClone(f.config);
  const interrupt = () => f.run("remove", { call: (method, params) => {
    if (method === "config/batchWrite") throw new Error("lost reply");
    return f.call(method, params);
  } });
  expect((await interrupt()).ok).toBe(false);
  f.config.mcp_servers.routr.command += ".other";
  expect((await f.run("wire")).ok).toBe(false);
  expect((await f.run("remove")).ok).toBe(false);
  Object.assign(f.config, structuredClone(before));
  expect((await f.run("wire")).ok).toBe(true);
  expect(f.config).toEqual(before);
  expect(f.on()).toBe(true);
  expect((await interrupt()).ok).toBe(false);
  expect((await f.run("remove")).ok).toBe(true);
  expect(f.config).toEqual(f.original);
  expect(f.updates).toHaveLength(2);
});

scenario("offline cleanup also checks the separate hook file", async f => {
  expect((await f.run("wire")).ok).toBe(true);
  const fixture = JSON.stringify({ hooks: f.config.hooks });
  writeFileSync(join(f.folder, "hooks.json"), fixture);
  unlinkSync(join(f.folder, "config.toml"));
  expect((await f.run("remove")).ok).toBe(false);
  expect(f.on()).toBe(true);
  unlinkSync(join(f.folder, "hooks.json"));
  expect((await f.run("remove")).ok).toBe(true);
});

scenario("Ubuntu group-writable defaults work, world-writable paths are named and left alone", async f => {
  if (process.platform === "win32") return;
  const hooks = join(f.folder, "hooks.json");
  writeFileSync(hooks, "{}");
  const paths = [".local", ".local/state", ".local/state/routr", ".codex", ".codex/config.toml", ".codex/hooks.json"];
  const mode = name => name.endsWith(".toml") || name.endsWith(".json") ? 0o664 : 0o775;
  for (const name of paths) chmodSync(join(f.root, name), mode(name));
  for (const name of paths) {
    const path = join(f.root, name);
    chmodSync(path, mode(name) | 2);
    const result = await f.run("wire");
    expect(result.ok).toBe(false);
    expect(result.text).toContain("~/" + name);
    expect(f.updates).toHaveLength(0);
    if (name.startsWith(".local")) {
      expect((await configureClaude("wire", { binary: f.binary })).text).toContain("~/" + name);
    }
    expect(statSync(path).mode & 0o777).toBe(mode(name) | 2);
    chmodSync(path, mode(name));
  }
  expect((await f.run("wire")).ok).toBe(true);
  expect(statSync(teamDirectory()).mode & 0o777).toBe(0o700);
  expect(statSync(f.proof).mode & 0o777).toBe(0o600);
  expect((await f.run("remove")).ok).toBe(true);
  for (const name of paths) expect(statSync(join(f.root, name)).mode & 0o777).toBe(mode(name));
});

const pwsh = Bun.which("pwsh");
(pwsh ? test : test.skip)("PowerShell parses the Codex hook as one command with literal arguments", () => {
  const binary = "C:\\Chris’s\\a b'c\\routr.exe";
  const result = Bun.spawnSync([pwsh, "-NoProfile", "-NonInteractive", "-Command", `
    $errors = $null
    $ast = [System.Management.Automation.Language.Parser]::ParseInput($env:ROUTR_HOOK, [ref]$null, [ref]$errors)
    if ($errors.Count -or $ast.EndBlock.Statements.Count -ne 1) { exit 1 }
    $command = $ast.EndBlock.Statements[0].PipelineElements[0]
    if ($command.InvocationOperator -ne 'Ampersand' -or $command.GetCommandName() -cne $env:ROUTR_EXE) { exit 2 }
    if ($command.CommandElements.Count -ne 3 -or $command.CommandElements[1].Value -cne 'team' -or
      $command.CommandElements[2].Value -cne 'codex-hook') { exit 3 }
  `], { stdin: "ignore", env: { ...process.env, ROUTR_HOOK: codexHookCommand(binary, true), ROUTR_EXE: binary } });
  expect(result.exitCode).toBe(0);
}, 30000);

scenario("Codex can create absent user settings in its versioned batch", async f => {
  const path = join(f.folder, "config.toml");
  unlinkSync(path);
  f.config.hooks = {};
  f.config.mcp_servers = {};
  const call = async (method, params) => {
    const result = await f.call(method, params);
    if (method === "config/batchWrite") writeFileSync(path, "# created by fixture\n", { flag: "wx", mode: 0o600 });
    return result;
  };
  expect((await f.run("wire", { call })).ok).toBe(true);
  expect(f.updates).toHaveLength(1);
});

scenario("moving Routr cannot authorize deletion but still allows verified retirement", async f => {
  expect((await f.run("wire")).ok).toBe(true);
  const binary = join(f.binary, "..", "moved", process.platform === "win32" ? "routr.exe" : "routr");
  expect((await f.run("remove", { binary })).ok).toBe(false);
  expect(f.updates).toHaveLength(1);
  Object.assign(f.config, structuredClone(f.original));
  expect((await f.run("remove", { binary })).ok).toBe(true);
});


scenario("a renamed Codex server blocks removal after the hooks disappear", async f => {
  expect((await f.run("wire")).ok).toBe(true);
  const server = f.config.mcp_servers.routr;
  const unrelated = { other: { ...server, command: "another" }, different: { ...server, args: ["team", "status"] } };
  f.config.mcp_servers = { ...unrelated, renamed: server };
  f.config.hooks = structuredClone(f.original.hooks);
  expect((await f.run("remove")).ok).toBe(false);
  expect(f.on()).toBe(true);
  unlinkSync(f.proof);
  expect((await f.run("remove")).ok).toBe(false);
  expect(f.updates).toHaveLength(1);
  expect(f.config.mcp_servers).toEqual({ ...unrelated, renamed: server });
  delete f.config.mcp_servers.renamed;
  expect((await f.run("remove")).ok).toBe(true);
  expect(f.config.mcp_servers).toEqual(unrelated);
  writeFileSync(join(f.folder, "hooks.json"), "broken");
});

scenario("a renamed server in another Codex layer keeps the uninstall guard", async f => {
  expect((await f.run("wire")).ok).toBe(true);
  const server = f.config.mcp_servers.routr;
  const other = { name: { type: "project" }, config: { mcp_servers: { renamed: server } } };
  const call = async (method, params) => {
    const result = await f.call(method, params);
    if (method === "config/read") result.layers.push(structuredClone(other));
    return result;
  };
  expect((await f.run("remove", { call })).ok).toBe(false);
  expect(f.on()).toBe(true);
  expect(f.updates).toHaveLength(1);
  expect(f.config.mcp_servers.routr).toEqual(server);
  other.config.mcp_servers.renamed = { ...server, command: "unrelated" };
  expect((await f.run("remove", { call })).ok).toBe(true);
});
