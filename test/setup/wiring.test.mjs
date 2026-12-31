import { expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakeExecutable, scratch } from "../helpers.mjs";
import { wire } from "../../src/setup/wiring.ts";
import { uninstall } from "../../src/setup/uninstall.ts";

const read = path => readFileSync(path, "utf8");
const json = path => JSON.parse(read(path));
const write = (file, data) => writeFileSync(file, JSON.stringify(data), { mode: 0o600 });
const events = ["SessionStart", "UserPromptSubmit", "PreToolUse", "SessionEnd"];
function fixture(title, body) {
  test(title, async () => {
    const root = scratch("wiring"), binary = join(root, "bin space", process.platform === "win32" ? "routr.exe" : "routr");
    const env = { HOME: root, USERPROFILE: root, PATH: root, ROUTR_FIXTURE_HOME: root };
    const saved = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
    try {
      Object.assign(process.env, env);
      const teams = join(root, ".local/state/routr/teams");
      for (const dir of [teams, join(root, ".claude"), join(root, ".codex")]) mkdirSync(dir, { recursive: true, mode: 0o700 });
      const claude = join(root, ".claude/settings.json"), registry = join(root, ".claude.json"), codex = join(root, ".codex/config.toml");
      const personal = String.raw`{ "label": "private\u0020setting", "hooks" : {"SessionStart": [ { "hooks": [] } ]} }`;
      writeFileSync(claude, personal);
      write(registry, { mcpServers: { other: { command: "private" } } });
      write(codex, { mcp_servers: { other: { command: "private" } }, hooks: { SessionEnd: [] } });
      fakeExecutable(root, "claude", read(join(import.meta.dir, "../../scripts/fixtures/install-claude.mjs")));
      fakeExecutable(root, "codex", `
        import { readFileSync, writeFileSync } from "node:fs";
        const file = ${JSON.stringify(codex)}, config = JSON.parse(readFileSync(file, "utf8"));
        if (process.argv[2] === "login") { console.log("Logged in"); process.exit(0); }
        let input = "";
        for await (const chunk of process.stdin) {
          input += chunk;
          if (input.split("\\n").length >= 4) break;
        }
        const { method, params } = JSON.parse(input.trim().split("\\n").at(-1));
        let result = {};
        if (method === "config/read") result = { layers: [{ name: { type: "user", file }, config, version: "1" }] };
        if (method === "config/batchWrite") {
          for (const {keyPath, value} of params.edits) {
            const [table, key] = keyPath.split(".");
            if (value === null) delete config[table][key]; else config[table][key] = value;
          }
          writeFileSync(file, JSON.stringify(config));
          result = { status: "ok", filePath: file };
        }
        console.log(JSON.stringify({ id: 2, result }));
      `);
      const run = () => wire({ subscriptions: {} }, { args: [], binary });
      const remove = dry => uninstall(["--json", dry ? "--dry-run" : "--yes"], { binary, accounts: [], senderStatus: () => false });
      await body({ root, teams, run, remove, binary, claude, registry, codex, personal });
    } finally {
      for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }, 20000);
}

fixture("install both, leave main's receipts, hooks, generations and skills byte-identical on repeat, then uninstall by receipt", async f => {
  const { root, teams, run, remove, binary, claude, registry, codex, personal } = f;
  const marker = join(teams, "claude-manual");
  writeFileSync(marker, "", { mode: 0o600 });
  const first = await run();
  expect(first.installed.length).toBeGreaterThan(0);
  expect(first.wiring.slice(0, 2).map(r => r.state)).toEqual(["wired", "wired"]);
  expect(existsSync(marker)).toBe(false);
  expect(read(claude)).toContain(String.raw`"label": "private\u0020setting"`);
  expect(json(join(teams, "claude-install.json"))).toEqual({ stage: "ready", plan: { version: 2, binary, root: false, events: events.slice(1) } });
  expect(json(join(teams, "codex-install.json"))).toEqual({ stage: "ready", version: 1, binary, empty: ["SessionEnd"], hooks: "toml" });
  // Freeze the full groups from main, including positions and shell spelling.
  const win = process.platform === "win32";
  const command = (win ? "& '" + binary.replaceAll("'", "''") : "'" + binary.replaceAll("'", "'\\''")) + "' team codex-hook";
  expect(json(registry).mcpServers.routr).toEqual({ type: "stdio", command: binary, args: ["team", "claude-mcp"], env: {} });
  expect(json(codex).mcp_servers.routr).toEqual({ command: binary, args: ["team", "codex-mcp"], env_vars: ["ROUTR_WORKER"] });
  expect(Object.keys(json(claude).hooks)).toEqual(events);
  for (const name of events) {
    const matcher = name === "PreToolUse" ? { matcher: "^mcp__routr__" } : {};
    expect(json(claude).hooks[name]).toEqual([...(name === "SessionStart" ? [{ hooks: [] }] : []),
      { ...matcher, hooks: [{ type: "command", command: binary, args: ["team", "claude-hook"], timeout: 5 }] }]);
    expect(json(codex).hooks[name]).toEqual([{ ...matcher, hooks: [{ type: "command", command, timeout: name === "SessionEnd" ? 3 : 5 }] }]);
  }
  const snapshot = () => readdirSync(root, { recursive: true }).sort().map(name => {
    const path = join(root, name), st = lstatSync(path);
    return [name, st.mtimeMs, st.ino, st.isFile() && !name.endsWith(".exe") ? read(path) : null];
  });
  const before = snapshot();
  const again = await run();
  expect(again.wiring.every(row => row.state === "unchanged")).toBe(true);
  expect(snapshot()).toEqual(before);
  const dry = await remove(true);
  expect(dry.would_remove).toContain("codex hooks and user MCP entry");
  expect(snapshot()).toEqual(before);
  expect((await remove(false)).ok).toBe(true);
  expect(read(claude)).toBe(personal);
  expect(json(registry).mcpServers).toEqual({ other: { command: "private" } });
  expect(json(codex)).toEqual({ mcp_servers: { other: { command: "private" } }, hooks: { SessionEnd: [] } });
  expect(existsSync(teams)).toBe(false);
});

fixture("resume verified writes, grow and shrink the recorded groups in place", async ({ run, teams, claude, codex }) => {
  await run();
  for (const [name, file] of [["claude", claude], ["codex", codex]]) {
    const proof = join(teams, name + "-install.json");
    for (const grow of [false, true]) {
      const record = json(proof), plan = record.plan ?? record, doc = json(file);
      plan.managed = grow ? events.filter(e => e !== "PreToolUse") : [...events, "Stop"];
      if (record.plan) plan.events = plan.managed.slice(1);
      if (grow) delete doc.hooks.PreToolUse;
      else doc.hooks.Stop = [doc.hooks.UserPromptSubmit[0]];
      write(file, doc);
      write(proof, record);
      expect((await run()).wiring.find(r => r.harness === name).state).toBe("wired");
      const after = json(proof);
      expect((after.plan ?? after).managed).toEqual(events);
      expect(json(file).hooks.Stop).toBeUndefined();
      expect(json(file).hooks.PreToolUse[0].matcher).toBe("^mcp__routr__");
    }
    write(proof, { ...json(proof), stage: "writing" });
    const interrupted = json(file);
    delete interrupted.hooks.UserPromptSubmit;
    write(file, interrupted);
    await run();
    expect(json(file).hooks.UserPromptSubmit).toHaveLength(1);
    expect(json(proof).stage).toBe("ready");
  }
});

fixture("a signed-out or hung harness gets no hooks and cannot hold up another or fail the skill command", async ({ root, run, claude, personal, codex }) => {
  fakeExecutable(root, "claude", 'console.log(JSON.stringify({ loggedIn: false, email: "private" }))');
  const first = await run();
  expect(first.wiring[0]).toMatchObject({ state: "needs_you", next: expect.stringContaining("skill install") });
  expect(JSON.stringify(first)).not.toContain('"private"');
  expect(first.wiring[1].state).toBe("wired");
  expect(json(codex).mcp_servers.routr).toBeDefined();
  fakeExecutable(root, "claude", "setInterval(() => {}, 1000)");
  const start = performance.now(), result = await run();
  expect(performance.now() - start).toBeLessThan(15000);
  expect(result.ok && result.installed.length > 0).toBe(true);
  expect(result.wiring[0].why).toContain("did not answer");
  expect(read(claude)).toBe(personal);
});
