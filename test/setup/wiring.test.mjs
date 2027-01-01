import { expect, test } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cliEnv, fakeExecutable, fixtureGit, scratch, SCRIPT } from "../helpers.mjs";
import { releaseFileLock, takeLock, UNINSTALL_LOCK } from "../../src/platform/state-files.ts";
import { wire } from "../../src/setup/wiring.ts";
import { uninstall } from "../../src/setup/uninstall.ts";

const read = path => readFileSync(path, "utf8");
const json = path => JSON.parse(read(path));
const write = (file, data) => writeFileSync(file, JSON.stringify(data), { mode: 0o600 });
const snapshot = (root, writing = false) => readdirSync(root, { recursive: true }).sort().map(name => {
  const path = join(root, name), st = lstatSync(path);
  return [name, writing === true && st.isDirectory() ? null : st.mtimeMs, st.ino, st.isFile() && !name.endsWith(".exe") ? read(path) : null];
});
const events = ["SessionStart", "UserPromptSubmit", "SessionEnd", "Stop"];
// Claude Code also has a group on routr's own tool calls.
const claudeEvents = [...events, "PreToolUse"], managed = file => file.includes(".claude") ? claudeEvents : events;
function fixture(title, body) {
  test(title, async () => {
    const root = scratch("wiring"), binary = join(root, "bin space", process.platform === "win32" ? "routr.exe" : "routr");
    const env = { HOME: root, USERPROFILE: root, PATH: root, ROUTR_FIXTURE_HOME: root };
    const saved = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
    try {
      Object.assign(process.env, env);
      mkdirSync(join(root, "bin space"));
      writeFileSync(binary, "", { mode: 0o700 });
      const teams = join(root, ".local/state/routr/teams");
      for (const dir of [teams, join(root, ".claude"), join(root, ".codex")]) mkdirSync(dir, { recursive: true, mode: 0o700 });
      const claude = join(root, ".claude/settings.json"), registry = join(root, ".claude.json"), codex = join(root, ".codex/config.toml");
      const personal = String.raw`{ "label": "private\u0020setting", "hooks" : {"SessionStart": [ { "hooks": [] } ]} }`;
      writeFileSync(claude, personal);
      write(registry, { mcpServers: { other: { command: "private" } } });
      write(codex, { mcp_servers: { other: { command: "private" } }, hooks: { SessionEnd: [] } });
      const claudeCommand = read(join(import.meta.dir, "../../scripts/fixtures/install-claude.mjs"));
      fakeExecutable(root, "claude", claudeCommand);
      const codexCommand = `
        import { readFileSync, writeFileSync } from "node:fs";
        const file = ${JSON.stringify(codex)}, config = JSON.parse(readFileSync(file, "utf8"));
        if (process.argv[2] === "login") { console.log("Logged in"); process.exit(0); }
        if (process.argv[2] !== "app-server") process.exit(1);
        let input = "";
        for await (const chunk of process.stdin) {
          input += chunk;
          if (input.split("\\n").length >= 4) break;
        }
        const { method, params } = JSON.parse(input.trim().split("\\n").at(-1));
        let result = {};
        if (method === "config/read") result = { layers: [{ name: { type: "user", file }, config, version: "1" }] };
        if (method === "hooks/list") {
          const hooks = Object.entries(config.hooks).flatMap(([name, groups]) => groups.map(group => ({
            sourcePath: file, source: "user", handlerType: "command", enabled: name !== config.disabled, isManaged: false,
            eventName: name[0].toLowerCase() + name.slice(1), command: group.hooks[0].command, matcher: group.matcher,
            trustStatus: name === "Stop" ? config.trust : name === config.extra ? "modified" : "trusted", currentHash: "private hash",
          })));
          const neighbor = { ...hooks[0], command: "private command", enabled: false, trustStatus: "untrusted" };
          const foreign = { ...neighbor, eventName: "preToolUse", source: "user", sourcePath: file, handlerType: "command", enabled: true, isManaged: false };
          result = { data: [{ hooks: [...hooks, neighbor, foreign, { ...hooks[0], sourcePath: "private file", trustStatus: "modified" }] }] };
        }
        if (method === "config/batchWrite") {
          for (const {keyPath, value} of params.edits) {
            const [table, key] = keyPath.split(".");
            if (value === null) delete config[table][key]; else config[table][key] = value;
          }
          writeFileSync(file, JSON.stringify(config));
          result = { status: "ok", filePath: file };
        }
        console.log(JSON.stringify({ id: 2, result }));
      `;
      fakeExecutable(root, "codex", codexCommand);
      const signedOut = () => {
        fakeExecutable(root, "claude", claudeCommand.replace("loggedIn: true", "loggedIn: false"));
        fakeExecutable(root, "codex", codexCommand.replace('console.log("Logged in"); process.exit(0)', 'process.exit(1)'));
      };
      const run = () => wire({ subscriptions: {} }, { args: [], binary });
      const remove = dry => uninstall(["--json", dry ? "--dry-run" : "--yes"], { binary, accounts: [], senderStatus: () => false });
      await body({ path: saved.PATH, root, teams, run, remove, binary, claude, registry, codex, personal, signedOut });
    } finally {
      for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  // These flows start a routr process per step. Windows CI starts each about ten times slower than macOS: the
  // doctor flows took 11 s and 16 s there on one run and over 20 s on the next (pull request 381).
  }, process.platform === "win32" ? 60000 : 20000);
}

fixture("install both, leave receipts, hooks and skills byte-identical on repeat, then uninstall by receipt", async f => {
  const { root, teams, run, remove, binary, claude, registry, codex, personal } = f;
  const marker = join(teams, "claude-manual");
  writeFileSync(marker, "", { mode: 0o600 });
  const first = await run();
  expect(first.installed.filter(s => s.where === join(root, ".agents/skills/routr"))).toHaveLength(1);
  for (const row of first.wiring.slice(2)) expect(row).toMatchObject({ state: "skipped", why: expect.stringContaining("not found") });
  expect(first.wiring.slice(0, 2).map(r => r.state)).toEqual(["wired", "wired"]);
  expect(first.wiring[1].hook_trust).toBe("unknown");
  expect(existsSync(marker)).toBe(false);
  expect(read(claude)).toContain(String.raw`"label": "private\u0020setting"`);
  expect(json(join(teams, "claude-install.json"))).toEqual({ stage: "ready", plan: { version: 2, binary, root: false, events: claudeEvents.slice(1), managed: claudeEvents } });
  expect(json(join(teams, "codex-install.json"))).toEqual({ stage: "ready", version: 1, binary, empty: ["SessionEnd"], hooks: "toml", managed: events });
  // Freeze the full groups, including positions and shell spelling.
  const win = process.platform === "win32";
  const command = (win ? "& '" + binary.replaceAll("'", "''") : "'" + binary.replaceAll("'", "'\\''")) + "' team codex-hook";
  expect(json(registry).mcpServers.routr).toEqual({ type: "stdio", command: binary, args: ["team", "claude-mcp"], env: {} });
  expect(json(codex).mcp_servers.routr).toEqual({ command: binary, args: ["team", "codex-mcp"], env_vars: ["ROUTR_WORKER"] });
  expect(Object.keys(json(claude).hooks)).toEqual(claudeEvents);
  expect(Object.keys(json(codex).hooks)).toEqual(expect.arrayContaining(events));
  expect(json(codex).hooks.PreToolUse).toBeUndefined();
  for (const name of claudeEvents) {
    expect(json(claude).hooks[name]).toEqual([...(name === "SessionStart" ? [{ hooks: [] }] : []),
      { ...(name === "PreToolUse" ? { matcher: "^mcp__routr__" } : {}), hooks: [{ type: "command", command: binary, args: ["team", "claude-hook"], timeout: 5 }] }]);
    if (name !== "PreToolUse") expect(json(codex).hooks[name]).toEqual([{ hooks: [{ type: "command", command, timeout: name === "SessionEnd" ? 3 : 5 }] }]);
  }
  for (const name of ["claude", "codex"]) {
    const file = join(teams, name + "-install.json"), receipt = json(file), plan = receipt.plan ?? receipt;
    plan.managed.reverse();
    plan.events?.reverse();
    write(file, receipt);
  }
  const before = snapshot(root, true);
  const again = await run();
  expect(again.wiring.slice(0, 2).every(row => row.state === "unchanged")).toBe(true);
  expect(snapshot(root, true)).toEqual(before);
  const unchanged = snapshot(root);
  const dry = await remove(true);
  expect(dry.would_remove).toEqual(expect.arrayContaining(["codex hooks", "codex user MCP entry"]));
  expect(snapshot(root)).toEqual(unchanged);
  expect((await remove(false)).ok).toBe(true);
  expect(read(claude)).toBe(personal);
  expect(json(registry).mcpServers).toEqual({ other: { command: "private" } });
  expect(json(codex)).toEqual({ mcp_servers: { other: { command: "private" } }, hooks: { SessionEnd: [] } });
  expect(existsSync(teams)).toBe(false);
});

fixture("wiring retires only routr's old group, resumes an interrupted write and removes by an older receipt", async ({ run, teams, claude, codex, binary, remove, personal }) => {
  await run();
  const files = [[join(teams, "claude-install.json"), claude], [join(teams, "codex-install.json"), codex]];
  const other = { hooks: [{ type: "command", command: "personal" }] };
  // The first receipts implied the groups through SessionEnd. Later receipts listed all five.
  function earlier(implicit) {
    for (const [proof, file] of files) {
      const record = json(proof), plan = record.plan ?? record, doc = json(file);
      const names = ["SessionStart", "UserPromptSubmit", "PreToolUse", "SessionEnd"];
      if (implicit) {
        delete plan.managed;
        delete doc.hooks.Stop;
      } else plan.managed = [...names, "Stop"];
      if (record.plan) plan.events = (plan.managed ?? names).slice(1);
      doc.hooks.PreToolUse = [{ matcher: "^mcp__routr__", hooks: doc.hooks.UserPromptSubmit[0].hooks }, other];
      write(file, doc);
      write(proof, record);
    }
  }
  earlier(false);
  const found = { installed: true, signed_in: true };
  const report = await wire({ subscriptions: {} }, { args: [], binary, diagnose: true, found: { claude: found, codex: found } });
  // Those five are Claude Code's groups again; for Codex the one on tool calls is retired.
  expect(report.wiring[0].hooks).toBe("current");
  expect(report.wiring[1]).toMatchObject({ hooks: "outdated", next: expect.stringContaining("routr doctor --fix") });
  for (const step of ["upgrade", "resume"]) {
    if (step === "resume") for (const [proof, file] of files) {
      const record = json(proof), doc = json(file);
      record.stage = "writing";
      delete doc.hooks.UserPromptSubmit;
      write(file, doc);
      write(proof, record);
    }
    expect((await run()).wiring.slice(0, 2).map(row => row.state)).toEqual([step === "resume" ? "wired" : "unchanged", "wired"]);
    for (const [proof, file] of files) {
      const after = json(proof), hooks = json(file).hooks;
      expect(after.stage).toBe("ready");
      expect(new Set((after.plan ?? after).managed)).toEqual(new Set(managed(file)));
      for (const name of events) expect(hooks[name]).toHaveLength(file === claude && name === "SessionStart" ? 2 : 1);
      // Codex's old group on tool calls is retired; Claude Code's is in use again and kept as it stands.
      expect(hooks.PreToolUse).toEqual(file === claude ? [{ matcher: "^mcp__routr__", hooks: hooks.UserPromptSubmit[0].hooks }, other] : [other]);
    }
  }
  earlier(true);
  expect((await remove(false)).ok).toBe(true);
  const original = JSON.parse(personal);
  expect(json(claude)).toEqual({ ...original, hooks: { ...original.hooks, PreToolUse: [other] } });
  expect(json(codex).hooks).toEqual({ SessionEnd: [], PreToolUse: [other] });
});

fixture("a signed-out or hung harness gets no hooks and cannot hold up another or fail the skill command", async ({ root, run, remove, claude, personal, codex }) => {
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
  const noAnswer = { state: "needs_you", why: expect.stringContaining("gave no answer"), next: expect.stringContaining("routr doctor --fix") };
  expect(result.wiring[0]).toMatchObject(noAnswer);
  fakeExecutable(root, "claude", 'if (process.argv[2] === "auth") console.log(JSON.stringify({ loggedIn: true })); else process.exit(1);');
  fakeExecutable(root, "codex", 'if (process.argv[2] === "login") console.log("Logged in"); else process.exit(1);');
  const failed = await run();
  for (const row of failed.wiring.slice(0, 2)) expect(row).toMatchObject(noAnswer);
  const stopped = await remove(false);
  expect(stopped.error).toContain("routr uninstall again");
  expect(stopped.error).not.toContain("update");
  expect(read(claude)).toBe(personal);
});

fixture("first registration excludes uninstall during sign-in and refuses a missing executable", async f => {
  const { configureClaude } = await import("../../src/setup/claude-install.ts");
  let removed;
  const first = await configureClaude("wire", { binary: f.binary, check: async () => {
    removed = await f.remove(false);
    return true;
  } });
  expect(removed.ok).toBe(false);
  expect(first.ok).toBe(true);
  expect((await f.remove(false)).ok).toBe(true);
  expect((await configureClaude("wire", { binary: f.binary, check: async () => true })).ok).toBe(false);
  expect(json(f.registry).mcpServers.routr).toBeUndefined();
});

fixture("skill install refuses a live lock but still attempts registration with read-only skills", async ({ root, binary }) => {
  if (process.platform === "win32" || process.getuid?.() === 0) return;
  // Only an installed binary can register hooks and MCP entries.
  const built = Bun.spawnSync([process.execPath, "build", "--compile", "--no-compile-autoload-dotenv", "--no-compile-autoload-bunfig", SCRIPT, "--outfile", binary], { cwd: root });
  expect(built.exitCode).toBe(0);
  const install = () => {
    const p = Bun.spawnSync([binary, "skill", "install"], { cwd: root, env: cliEnv(root, { PATH: root }) });
    expect(p.exitCode).toBe(1);
    return JSON.parse(p.stdout);
  };
  const lock = join(root, ".local/state/routr/installing");
  expect(takeLock(lock, () => false)).toBe(true);
  try { expect(install().next).toContainEqual(expect.objectContaining({ template: "routr skill install" })); }
  finally { releaseFileLock(lock); }
  const skills = join(root, ".agents/skills");
  mkdirSync(skills, { recursive: true });
  chmodSync(skills, 0o500);
  try {
    const { wiring } = install();
    for (const harness of ["claude", "codex"]) {
      const row = wiring.find(r => r.harness === harness);
      expect(row.state).not.toBe("skipped");
      expect(row.checked).toEqual(expect.arrayContaining(["hooks", "mcp"]));
    }
  } finally { chmodSync(skills, 0o700); }
});

fixture("live installer and uninstall locks leave a pending repair untouched and say who is doing it", async ({ run, remove, root, teams, claude, personal }) => {
  await run();
  writeFileSync(claude, personal);
  for (const lock of [join(teams, "claude-install.lock"), UNINSTALL_LOCK(root)]) {
    expect(takeLock(lock, () => false)).toBe(true);
    try {
      if (lock === UNINSTALL_LOCK(root)) unlinkSync(join(root, ".agents/skills/routr/SKILL.md"));
      const before = snapshot(root, true);
      const row = (await run()).wiring[0];
      expect(row).toMatchObject({ state: "skipped", why: expect.stringContaining("Another routr run") });
      if (lock !== UNINSTALL_LOCK(root)) expect((await remove(true)).error).toContain("routr uninstall again");
      expect(snapshot(root, true)).toEqual(before);
    } finally { releaseFileLock(lock); }
  }
  write(claude, { disableAllHooks: true });
  expect((await run()).wiring[0]).toMatchObject({ state: "skipped", why: expect.stringContaining("turned off") });
  expect(json(claude)).toEqual({ disableAllHooks: true });
  writeFileSync(claude, personal);
  for (const lock of [UNINSTALL_LOCK(root), join(teams, "claude-install.lock")]) write(lock, { pid: 999999999, token: "gone" });
  expect((await run()).wiring[0].state).toBe("wired");
  expect(json(claude).hooks.SessionStart).toHaveLength(2);
  expect((await remove(false)).ok).toBe(true);
  expect(existsSync(UNINSTALL_LOCK(root))).toBe(false);
});

fixture("uninstall names only present parts and keeps verified progress on failure", async f => {
  await f.run();
  const codex = json(f.codex);
  write(f.codex, { ...codex, hooks: {} });
  fakeExecutable(f.root, "claude", "process.exit(1)");
  const failed = await f.remove(false);
  expect(failed).toMatchObject({ ok: false, removed: ["claude hooks"], uncertain: ["claude user MCP entry"] });
  expect(read(f.claude)).toBe(f.personal);
  const dry = await f.remove(true);
  expect(dry.would_remove.filter(p => !p.includes(f.root))).toEqual(["claude user MCP entry", "codex user MCP entry"]);
  write(f.registry, { mcpServers: {} });
  expect((await f.remove(false)).removed.filter(p => !p.includes(f.root))).toEqual(["codex user MCP entry"]);
});

fixture("uninstall works signed out and lists only the manual steps left by absent commands", async f => {
  const { run, root, remove, teams, claude, registry, codex, personal, signedOut } = f;
  await run();
  signedOut();
  const signed = await remove(true);
  expect(signed.ok).toBe(true);
  expect(signed.manual).toBeUndefined();
  const gone = name => unlinkSync(join(root, name + (process.platform === "win32" ? ".cmd" : "")));
  const codexScript = join(root, process.platform === "win32" ? "codex.cmd" : "codex");
  const original = readFileSync(codexScript);
  gone("codex");
  const withoutCodex = await remove(true);
  expect(withoutCodex.manual).toEqual([expect.stringContaining("[mcp_servers.routr]"), expect.stringContaining("team codex-hook")]);
  expect(withoutCodex.would_remove.some(x => x.startsWith("codex "))).toBe(false);
  writeFileSync(codexScript, original, { mode: 0o700 });
  gone("claude");
  const dry = await remove(true);
  expect(dry.would_remove).toContain("claude hooks");
  expect(dry.manual).toEqual([expect.stringContaining("mcpServers.routr")]);
  const result = await remove(false);
  expect(result.ok).toBe(true);
  expect(result.manual).toEqual(dry.manual);
  expect(read(claude)).toBe(personal);
  expect(json(registry).mcpServers.routr).toBeDefined();
  expect(json(codex).mcp_servers.routr).toBeUndefined();
  expect(existsSync(teams)).toBe(false);
});

// Doctor as a person runs it, in a Git project, with the check that it wrote nothing.
function doctorTools({ root, teams, codex, registry, path }) {
  const cwd = scratch("doctor-project");
  const env = cliEnv(root, { PATH: root, ROUTR_WORKER: "" });
  const doctor = (...args) => {
    const out = Bun.spawnSync([process.execPath, SCRIPT, "doctor", ...args], { cwd, env });
    expect(out.exitCode).toBe(0);
    expect(out.stdout.toString()).not.toMatch(/private (command|file|hash|status)/);
    return out.stdout.toString();
  };
  const check = (verbose = true) => {
    const before = [teams, join(root, ".claude"), join(root, ".codex")].map(snapshot), server = read(registry);
    const result = JSON.parse(doctor("--json")), text = doctor(...(verbose ? ["--verbose"] : []));
    expect([teams, join(root, ".claude"), join(root, ".codex")].map(snapshot)).toEqual(before);
    expect(read(registry)).toBe(server);
    return { ...result, text };
  };
  const trust = (value, options = {}) => write(codex, { ...json(codex), trust: value, disabled: undefined, features: undefined, extra: undefined, ...options });
  process.env.PATH = path;
  try { fixtureGit(cwd, "init", "-q"); } finally { process.env.PATH = root; }
  return { cwd, env, check, trust };
}

// The repair's own text, through the real looks and the real wiring: what it put in place, what it could not,
// and the review it leaves to the person.
fixture("doctor --fix says what it put in place, what it could not, and what still needs the person", async f => {
  const { codex, registry, binary } = f, { setup } = await import("../../src/setup/setup.ts");
  const { leadHarness } = await import("../../src/teams/leads.ts");
  // The fixture's own routr path, where setup would register the test runner's.
  const installer = async name => {
    const real = await leadHarness(name).installer();
    return { configure: (action, options) => real.configure(action, { ...options, binary }) };
  };
  const fix = async () => {
    const said = [];
    await setup(["--fix"], { isStandalone: () => true, installer, print: s => said.push(String(s)) });
    return said.join("\n").replace(/\x1b\[[0-9;]*m/g, "");
  };
  write(codex, { ...json(codex), trust: "untrusted" });
  const first = await fix();
  expect(first).toMatch(/\nFixed\n(  done .*\n)*  done Claude Code: hooks added, local MCP entry added\n  done Codex: hooks added, local MCP entry added\n/);
  expect(first).toMatch(/Next steps\n(  \d+\. .*\n)*  \d+\. [^\n]*\bStop\b[^\n]*\bcodex\b[^\n]*\/hooks\b/);
  expect(first).not.toMatch(/Everything routr needs is in place|needs_you|Could not fix/);
  expect(await fix()).not.toMatch(/\nFixed\n(  done .*\n)*  done (Claude Code|Codex):/);
  // A registration routr may not write: said under its own heading, with the reason the write gave.
  const servers = json(registry);
  servers.mcpServers.routr = { ...servers.mcpServers.routr, command: "someone else's" };
  write(registry, servers);
  expect(await fix()).toMatch(/\nCould not fix\n  !! Claude Code · /);
});

// Two tests, so that each stays inside the fixture's time limit on Windows, where every doctor run is slow.
fixture("doctor checks both registrations without repair", async f => {
  const { run, root, teams, codex, registry } = f, { check, trust } = doctorTools(f);
  trust("trusted");
  const allowed = (await run()).wiring[1];
  expect(allowed).toMatchObject({ hook_trust: "allowed", state: "wired" });
  expect(allowed.next).toBeUndefined();
  writeFileSync(join(teams, "codex-manual"), "", { mode: 0o600 }); // the former setting's marker is no fault
  const ready = check();
  expect(ready.team_store).toBe("empty");
  for (const row of ready.wiring.slice(0, 2)) expect(row).toMatchObject({ state: "unchanged", skill: "current", hooks: "current", mcp: "present" });
  expect(ready.text).toContain("codex hook trust · allowed");
  expect(ready.text).not.toMatch(/\/hooks|kiro hooks|grok local MCP/);
  expect(ready.wiring[1].hooks_waiting).toBeUndefined();
  const shared = join(root, ".agents/skills/routr"), guide = join(shared, "SKILL.md");
  const original = read(guide);
  writeFileSync(guide, original.replace("0.0.0-dev", "0.5.0"));
  const release = check();
  expect(release.skill.some(k => k.version === "0.5.0")).toBe(true);
  expect(release.text).not.toContain("outdated");
  expect(release.next_steps.join(" ")).not.toContain("routr doctor --fix");
  writeFileSync(guide, original);
  const personal = join(root, ".claude/skills/routr");
  rmSync(personal, { recursive: true });
  mkdirSync(personal);
  writeFileSync(join(personal, "SKILL.md"), "my own skill");
  const kept = check();
  expect(kept.wiring[0]).toMatchObject({ state: "unchanged", skill: "kept" });
  expect(kept.text.split("\n").filter(s => s.includes("~/.claude/skills/routr "))).toEqual([expect.stringMatching(/^-- /)]);
  expect(kept.next_steps.join(" ")).not.toMatch(/routr (skill install|doctor --fix)|skill folders/);
  rmSync(personal, { recursive: true });
  rmSync(shared, { recursive: true });
  const missing = check();
  expect(missing.wiring.slice(0, 2).map(row => row.skill)).toEqual(["missing", "missing"]);
  expect(missing.next_steps.filter(s => s.includes("routr doctor --fix"))).toHaveLength(1);
  const servers = json(registry);
  delete servers.mcpServers.routr;
  write(registry, servers);
  const config = json(codex);
  delete config.mcp_servers.routr;
  write(codex, config);
  trust("untrusted", { extra: "SessionStart" });
  const both = check(false);
  expect(both.text.match(/routr doctor --fix/g)).toHaveLength(1);
  const step = both.text.split("\n").find(line => line.includes("/hooks"));
  expect(step).toMatch(/\bSessionStart\b.*\bStop\b.*\bcodex\b.*\/hooks\b/);
  expect(step).not.toMatch(/PreToolUse/i);
  expect(both.wiring[1]).toMatchObject({ mcp: "missing", hook_trust: "changed", hooks_waiting: ["SessionStart", "Stop"] });
  expect(both.next_steps.find(step => step.includes("routr doctor --fix"))).not.toMatch(/SessionStart|Stop|\/hooks/);
  await run();
  write(registry, servers);
  const broken = check();
  expect(broken.wiring[1].next).not.toContain("--fix");
  expect(broken.wiring[0]).toMatchObject({ state: "needs_you", hooks: "current", mcp: "missing", next: expect.stringContaining("routr doctor --fix") });
  expect(broken.wiring[1]).toMatchObject({ state: "needs_you", hook_trust: "changed", next: expect.stringContaining("/hooks") });
  expect(broken.text).toContain("claude local MCP entry · missing");
  expect(broken.text).toMatch(/\bSessionStart\b[^\n]*\bStop\b[^\n]*\/hooks/);
  expect((await run()).wiring[1].hook_trust).toBe("changed");
  expect(json(registry).mcpServers.routr).toBeDefined();
  expect(existsSync(join(teams, "codex-hook-review"))).toBe(true);
});

fixture("Codex leads see a reminder until a waiting hook runs or wiring clears it", async f => {
  const { run, teams, path } = f, { cwd, env, check, trust } = doctorTools(f);
  trust("modified");
  expect((await run()).wiring[1]).toMatchObject({ hook_trust: "changed", state: "needs_you" });
  const reminder = join(teams, "codex-hook-review");
  const pending = snapshot(teams, true);
  expect(existsSync(reminder)).toBe(true);
  trust("private status");
  const unknown = (await run()).wiring[1];
  expect(unknown).toMatchObject({ hook_trust: "unknown", state: "unchanged" });
  expect(JSON.stringify(unknown)).not.toContain("private");
  expect(snapshot(teams, true)).toEqual(pending);
  // The person's own choices end the reminder and ask for no review: all hooks off (either of Codex's keys) skips
  // the harness; one routr hook turned off is a trust value of its own and leaves the row's state to the rest.
  for (const options of [{ disabled: "SessionEnd" }, { features: { hooks: false } }, { features: { codex_hooks: false } }]) {
    trust("trusted", options);
    const report = check();
    expect(report.text).not.toContain("/hooks");
    expect(existsSync(reminder)).toBe(true);
    for (const row of [report.wiring[1], (await run()).wiring[1]]) {
      if (options.disabled) expect(row).toMatchObject({ state: "unchanged", hook_trust: "turned_off" });
      else {
        expect(row).toMatchObject({ state: "skipped", why: expect.stringContaining("turned off") });
        expect(row.hook_trust).toBeUndefined();
      }
      expect(row.next ?? "").not.toContain("/hooks");
    }
    expect(existsSync(reminder)).toBe(false);
    trust("untrusted");
    await run();
    expect(existsSync(reminder)).toBe(true);
  }
  // A hook turned off never hides one that still needs allowing.
  trust("untrusted", { disabled: "SessionStart" }); // the fixture gives Stop the trust state
  const firstReview = check(false);
  expect(firstReview.wiring[1]).toMatchObject({ state: "needs_you", hook_trust: "not_allowed", hooks_waiting: ["Stop"] });
  const step = firstReview.text.split("\n").find(line => line.includes("/hooks"));
  expect(step).toMatch(/\bStop\b.*\bcodex\b.*\/hooks\b/);
  expect(step).not.toMatch(/SessionStart|UserPromptSubmit|SessionEnd|PreToolUse/i);
  trust("trusted", { features: { hooks: true, codex_hooks: false } }); // Codex lets its newer key win
  expect((await run()).wiring[1]).toMatchObject({ state: "unchanged", hook_trust: "allowed" });
  trust("trusted");
  await run();
  expect(existsSync(reminder)).toBe(false);
  trust("untrusted");
  expect((await run()).wiring[1]).toMatchObject({ hook_trust: "not_allowed", state: "needs_you", next: expect.stringContaining("/hooks") });
  const session = crypto.randomUUID(), lead = { CODEX_THREAD_ID: session };
  const team = (who, command = "team", ...args) => JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, command, ...args],
    { cwd, env: { ...env, PATH: path, ...who } }).stdout.toString());
  const warning = team(lead).warnings;
  expect(warning).toEqual([expect.stringContaining("/hooks")]);
  for (const args of [["inbox"], ["message"], ["launch"], ["wait", "--timeout", "0"]])
    expect(team(lead, ...args).warnings).toContain(warning[0]);
  expect(team({ CLAUDE_CODE_SESSION_ID: session }).warnings).toEqual([]);
  const event = { cwd, session_id: session, hook_event_name: "SessionStart", source: "startup" };
  const hook = (name, worker = "") => Bun.spawnSync([process.execPath, SCRIPT, "team", "codex-hook"], {
    cwd, env: { ...env, PATH: path, ...lead, ROUTR_WORKER: worker },
    stdin: Buffer.from(JSON.stringify({ ...event, hook_event_name: name, stop_hook_active: false })) });
  expect(hook("SessionStart").stdout.toString()).toContain("hookSpecificOutput");
  expect(hook("UserPromptSubmit").exitCode).toBe(0);
  expect(hook("Stop", "1").exitCode).toBe(0);
  expect(team(lead).warnings).toEqual(warning);
  expect(read(reminder)).not.toMatch(/private|routr|codex-hook/i);
  expect(hook("Stop").exitCode).toBe(0);
  expect(team(lead).warnings).toEqual([]);
  trust("untrusted", { extra: "UserPromptSubmit" });
  await run();
  expect(hook("SessionStart").exitCode).toBe(0); // already allowed: says nothing of the two that wait
  expect(team(lead).warnings).toEqual(warning);
  expect(hook("UserPromptSubmit").exitCode).toBe(0); // one that waited ran: the person has reviewed
  expect(team(lead).warnings).toEqual([]);
  expect(check().team_store).toBe("readable");
  const file = readdirSync(teams).find(name => /^[a-f0-9]{64}\.json$/.test(name));
  write(join(teams, file), { private: "private status" });
  expect(check().team_store).toBe("unavailable");
});
