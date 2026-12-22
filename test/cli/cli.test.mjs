import { staticReach } from "../source-imports.mjs";
// the CLI: help, dispatch, versions, skill install, key set
import { expect, test } from "bun:test";
import { dirname, join } from "node:path";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";


import { COMMANDS } from "../../src/cli/command-table.ts";
import { DESCRIPTION, formatCommandHelp, formatTopLevelHelp, formatUnknownUsage } from "../../src/cli/help.ts";
import { guardRefusal, milliseconds, route } from "../../src/cli/command-line.ts";
import { cliEnv, legacySkill, LEGACY_SKILL_FILES, scratch, SCRIPT } from "../helpers.mjs";
test("a source launcher follows the checkout entry from another project without loading its .env", async () => {
  const { selfCommand } = await import("../../src/platform/processes.ts");
  const root = join(import.meta.dir, "../.."), cwd = scratch("caller project");
  const env = cliEnv(scratch("source-home"), { ROUTR_NO_REFRESH: "1", ROUTR_NO_UPDATE: "1" });
  delete env.ROUTR_HOME;
  // An invalid root would make every command except help refuse if Bun read this file.
  writeFileSync(join(cwd, ".env"), "ROUTR_HOME=relative\n");
  const file = "snapshot with spaces.html";
  const run = Bun.spawnSync([process.execPath, "--no-env-file", root, "dash", "--no-open", "--out", file], { cwd, env });
  expect(run.exitCode, run.stderr.toString()).toBe(0);
  expect(JSON.parse(run.stdout.toString()).ok).toBe(true);
  expect(statSync(join(cwd, file)).size).toBeGreaterThan(0);
  const entry = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).main;
  expect(join(root, entry)).toBe(SCRIPT);
  expect(selfCommand([])).toEqual([process.execPath, SCRIPT]);
});

// Every entry writes out each dispatch rule, false or null being a decision: a new command cannot skip one by leaving it out.
const RULES = { reach: ["first", "globals", "brief", "early"], exit: ["zero", "natural", "ok", "own"], autoUpdate: [true, false], decisionModel: [null, "assessment", "check", "probe"], advice: [true, false] };
test("the command table gives every command its help and writes out every dispatch rule", () => {
  const names = Object.keys(COMMANDS);
  expect(names.length).toBeGreaterThan(20);
  for (const name of names) {
    const cmd = COMMANDS[name];
    expect(cmd.name).toBe(name);
    expect(typeof cmd.description).toBe("string");
    expect(cmd.description.length).toBeGreaterThan(10);
    const help = formatCommandHelp(cmd);
    expect(help).toContain(`routr ${name}: ${cmd.description}`);
    expect(help).toContain("--help, -h");
    if (cmd.flags) {
      for (const flag of cmd.flags) {
        expect(flag.name.startsWith("--")).toBe(true);
        expect(typeof flag.description).toBe("string");
        expect(help).toContain(flag.name);
        expect([undefined, true, "joined"]).toContain(flag.guard);
      }
    }
    for (const [rule, values] of Object.entries(RULES)) { expect([name, rule, Object.hasOwn(cmd, rule)]).toEqual([name, rule, true]); expect(values).toContain(cmd[rule]); }
    expect(Object.hasOwn(cmd, "trace") && Object.hasOwn(cmd, "run")).toBe(true);
    if (cmd.trace !== false) for (const part of ["state", "lead", "links"]) expect([name, part, typeof cmd.trace[part]]).toEqual([name, part, "boolean"]);
    expect([name, typeof cmd.run]).toEqual([name, cmd.reach === "early" ? "object" : "function"]); // early: run is null
    if (cmd.reach === "early") expect(cmd.run).toBeNull();
    // A word a command acts only with is its first argument in help; a command is reached first to take one.
    if (cmd.word !== undefined) expect([cmd.reach, cmd.args[0].name]).toEqual(["first", cmd.word]);
    // A guarded flag needs the refusal it gives; a command reached first gets its words as typed, so has no guard.
    const guarded = (cmd.flags ?? []).some((f) => f.guard);
    expect([name, guarded]).toEqual([name, Object.hasOwn(cmd, "refusal")]);
    if (guarded) expect(cmd.reach).not.toBe("first");
    // An advice command changes nothing and fails open: it exits 0 whatever it says.
    if (cmd.advice) expect([name, ["zero", "natural"].includes(cmd.exit)]).toEqual([name, true]);
  }
  // Only statusline is early, and it is what routr.ts answers before the table loads.
  expect(names.filter((n) => COMMANDS[n].reach === "early")).toEqual(["statusline"]);
  expect(readFileSync(join(import.meta.dir, "../../src/routr.ts"), "utf8")).toContain('if (argv[0] === "statusline" && !asksHelp(argv))');

  // launch flags match parseLaunchArgs options
  const launchFlags = COMMANDS.launch.flags.map((f) => f.name.replace(/^--/, ""));
  for (const opt of ["subscription", "name", "cwd", "model", "effort", "pane", "direction", "task", "task-file", "timeout", "dry-run"]) {
    expect(launchFlags).toContain(opt);
  }
  expect(COMMANDS.launch.flags.find((f) => f.name === "--model").required).toBe(true);

  // Unknown usage string contains every command
  const unknownUsage = formatUnknownUsage();
  for (const name of names) {
    expect(unknownUsage).toContain(`routr ${name}`);
  }

  // Top-level help contains routr description, --version, and all commands
  const topHelp = formatTopLevelHelp();
  expect(topHelp).toContain(DESCRIPTION);
  expect(topHelp).toContain("--version");
  for (const name of names) {
    expect(topHelp).toContain(name);
  }
});

test("top-level help flags and help command print usage and exit 0", () => {
  for (const flag of ["--help", "-h", "help"]) {
    const res = Bun.spawnSync(["bun", SCRIPT, flag]);
    expect(res.exitCode).toBe(0);
    expect(res.stderr.toString()).toBe("");
    const stdout = res.stdout.toString();
    expect(stdout).toContain(DESCRIPTION);
    expect(stdout).toContain("--version");
    for (const cmd of ["subagent", "dispatch", "launch", "doctor", "check", "record", "assess"]) {
      expect(stdout).toContain(cmd);
    }
  }
});

test("the commands docs/contracts.md covers are the table's commands with a contract", () => {
  const page = readFileSync(join(import.meta.dir, "../../docs/contracts.md"), "utf8");
  // The list is the first sentence after "Commands covered:", its parenthesised notes aside.
  const after = page.slice(page.indexOf("Commands covered:") + "Commands covered:".length).replace(/\([^)]*\)/g, "");
  const covered = after.slice(0, after.indexOf(".")).match(/`([a-z]+)`/g).map((w) => w.slice(1, -1));
  expect([...new Set(covered)].sort()).toEqual(Object.keys(COMMANDS).filter((n) => COMMANDS[n].contract).sort());
  for (const [name, { contract }] of Object.entries(COMMANDS)) if (contract) expect([name, Boolean(contract.text) !== Boolean(contract.fields?.length)]).toEqual([name, true]);
});

test("the advice commands docs/guarantees.md names are the table's advice commands", () => {
  const page = readFileSync(join(import.meta.dir, "../../docs/guarantees.md"), "utf8");
  // The list is the parenthesis after "The advice commands", each a command name with any words after it.
  const named = page.slice(page.indexOf("The advice commands (") + "The advice commands (".length).split(")")[0].match(/`[a-z]+[^`]*`/g).map((w) => w.slice(1, -1).split(" ")[0]);
  expect([...new Set(named)].sort()).toEqual(Object.keys(COMMANDS).filter((n) => COMMANDS[n].advice).sort());
});

test("which commands start the daily updater is pinned", () => {
  expect(Object.keys(COMMANDS).filter((n) => COMMANDS[n].autoUpdate).sort()).toEqual(["assess", "check", "dispatch", "doctor", "record", "share", "subagent", "usage"]);
});

test("a command line reaches the entry its reach says, by own names only, and nothing else", () => {
  const ran = (argv) => { const w = route(argv, COMMANDS); return w.to === "run" ? w.entry.name : w.to; };
  for (const [name, cmd] of Object.entries(COMMANDS)) {
    const own = cmd.word ? [name, cmd.word] : [name];
    if (cmd.reach === "early") { expect(ran(own)).toBe("unknown"); continue; } // routr.ts answers it before the table
    expect([own, ran(own)]).toEqual([own, name]);
    // After a global flag: only a command reached after the globals; one reached first is unknown usage there.
    expect([name, ran(["--config", "c.json", "--headroom", "claude=0.5", ...own])]).toEqual([name, cmd.reach === "first" ? "unknown" : name]);
    if (cmd.word) expect(ran([name])).toBe("unknown");
    expect(route([name, "--help"], COMMANDS)).toEqual({ to: "help", entry: cmd });
    expect(ran([...own, "--version"])).toBe(name === "launch" ? "launch" : "version");
  }
  expect(route(["dispatch", "fix it", "--help"], COMMANDS).to).toBe("run"); // a brief may say --help
  expect(route(["doctor", "--yes", "--fix"], COMMANDS)).toEqual({ to: "run", entry: COMMANDS.setup, args: ["--yes", "--fix"] });
  expect(ran(["--config", "c.json", "doctor", "--fix"])).toBe("doctor");
  expect(ran(["--config", "a", "--config", "b", "dispatch", "x"])).toBe("unknown"); // the second --config is the first word left
  for (const inherited of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    expect(ran([inherited])).toBe("unknown"); expect(ran([inherited, "--help"])).toBe("unknown"); expect(route(["help", inherited], COMMANDS)).toEqual({ to: "help", entry: null });
  }
});

test("a guarded flag a global flag took as its value is refused with the entry's refusal, from the table", () => {
  const home = scratch("guards"), env = cliEnv(home, { PATH: home, ROUTR_NO_UPDATE: "1" });
  let checked = 0;
  for (const [name, cmd] of Object.entries(COMMANDS)) for (const flag of (cmd.flags ?? []).filter((f) => f.guard)) {
    const argv = [name, "--config", flag.name, "x"], message = guardRefusal(cmd, argv, ["x"]); // --config took the flag: "x" is left
    expect(message).toStartWith(`${name}: `);
    const r = Bun.spawnSync([process.execPath, SCRIPT, ...argv], { env, cwd: home, stdin: "ignore" });
    if (cmd.refusal === "screen") {
      expect([argv, r.exitCode, r.stdout.toString(), r.stderr.toString()]).toEqual([argv, 2, "", `routr: ${message}\n`]);
    } else {
      expect([argv, r.exitCode]).toEqual([argv, 0]);
      const out = JSON.parse(r.stdout.toString());
      expect(out).toMatchObject({ ok: false, headline: `routr: ${cmd.refusal.headline}: ${message}`, error: message, ...cmd.refusal.extra });
      expect(r.stdout.toString()).toBe(`${JSON.stringify(out, null, cmd.refusal.indent)}\n`);
    }
    checked++;
  }
  expect(checked).toBe(Object.values(COMMANDS).flatMap((c) => (c.flags ?? []).filter((f) => f.guard)).length);
  expect(checked).toBeGreaterThan(0);
  // A joined guard counts `--flag=<value>` too; a plain one does not.
  expect(guardRefusal(COMMANDS.usage, ["usage", "--config", "--level=basic"], [])).toBe("usage: --level cannot be a value for --config or --headroom; eligibility was not refreshed");
  expect(guardRefusal(COMMANDS.board, ["board", "--config", "--cwd=x"], [])).toBeNull();
});

test("command help prints usage for each command and exits 0", () => {
  for (const cmd of Object.keys(COMMANDS)) {
    for (const flag of ["--help", "-h"]) {
      const res = Bun.spawnSync(["bun", SCRIPT, cmd, flag]);
      expect(res.exitCode).toBe(0);
      expect(res.stderr.toString()).toBe("");
      const stdout = res.stdout.toString();
      expect(stdout).toContain(`routr ${cmd}: ${COMMANDS[cmd].description}`);
      expect(stdout).toContain(`usage: routr ${cmd}`);
      expect(stdout).toContain("--help, -h");
    }
  }

  // routr launch --help works without HERDR_ENV, does not touch herdr, and exits 0
  const cleanEnv = { ...process.env };
  delete cleanEnv.HERDR_ENV;
  const launchRes = Bun.spawnSync(["bun", SCRIPT, "launch", "--help"], { env: cleanEnv });
  expect(launchRes.exitCode).toBe(0);
  expect(launchRes.stderr.toString()).toBe("");
  expect(launchRes.stdout.toString()).toContain("routr launch: start a worker");
  expect(launchRes.stdout.toString()).toContain("--subscription <name>");
  expect(launchRes.stdout.toString()).toContain("--model <id>");
  expect(launchRes.stdout.toString()).not.toContain("required unless --dry-run");

  // routr record --help exits 0 without reading stdin
  const recordRes = Bun.spawnSync(["bun", SCRIPT, "record", "--help"], { stdin: "ignore" });
  expect(recordRes.exitCode).toBe(0);
  expect(recordRes.stderr.toString()).toBe("");
  expect(recordRes.stdout.toString()).toContain("routr record: record your judgement");
  expect(recordRes.stdout.toString()).toContain("--subscription <name>");
});

test("a command whose exit rule is natural ends by itself once it has advised; its refusal and every other advice command exit 0", () => {
  const home = scratch("exit-seam"), env = cliEnv(home, { PATH: home, ROUTR_NO_UPDATE: "1" });
  const run = (...a) => Bun.spawnSync([process.execPath, "--preload", join(import.meta.dir, "../fixtures/exit-seam.mjs"), SCRIPT, ...a], { env, cwd: home, stdin: "ignore" });
  const natural = Object.keys(COMMANDS).filter((n) => COMMANDS[n].exit === "natural");
  expect(natural.sort()).toEqual(["dispatch", "subagent"]);
  for (const name of natural) {
    const advised = run(name, "Fix the typo in README.md");
    expect([name, advised.exitCode, JSON.parse(advised.stdout.toString()).ok]).toEqual([name, 0, true]);
    expect(advised.stderr.toString()).not.toContain("[process.exit");
    const refused = run(name); // no brief: a refusal, which exits 0 at once
    expect([name, refused.exitCode, JSON.parse(refused.stdout.toString()).ok]).toEqual([name, 0, false]);
    expect(refused.stderr.toString()).toContain("[process.exit 0]");
  }
  // The seam sees a forced exit: check, an advice command whose rule is zero, exits 0 through it.
  const checked = run("check", "--brief", "none", "--report", "none");
  expect([checked.exitCode, checked.stderr.toString()]).toEqual([0, "[process.exit 0]\n"]);
});

test("a brief containing --help as a separate word is routed as a brief, not as help", () => {
  for (const cmd of ["subagent", "dispatch"]) {
    // A throwaway HOME with no key and no config: the command falls back at once instead of calling the network,
    // so this test is about argument handling only and cannot time out on a slow connection.
    const home = scratch("nokey");
    const res = Bun.spawnSync(["bun", SCRIPT, cmd, "add", "--help", "to", "the", "CLI"], { env: cliEnv(home) });
    expect(res.exitCode).toBe(0);
    expect(res.stderr.toString()).toBe("");
    const data = JSON.parse(res.stdout.toString());
    expect(data.mode).toBe(cmd);
    expect(data.brief_chars).toBe("add --help to the CLI".length);
  }
});

test("unrecognized mode prints usage from table to stderr and exits 2", () => {
  // An inherited name ("constructor") is no command, asked for help or not: it once reached Object and exited 0 silently.
  for (const args of [["unknown-mode"], [], ["constructor"], ["toString"], ["__proto__"], ["constructor", "--help"], ["hasOwnProperty", "-h"], ["--config", "x", "constructor"]]) {
    const res = Bun.spawnSync(["bun", SCRIPT, ...args]);
    expect([args, res.exitCode]).toEqual([args, 2]);
    expect(res.stdout.toString()).toBe("");
    const stderr = res.stderr.toString();
    expect(stderr).toBe(`${formatUnknownUsage()}\n`);
    expect(stderr).toContain("usage: routr subagent");
    for (const cmd of ["dispatch", "launch", "doctor", "check", "record", "assess"]) {
      expect(stderr).toContain(`routr ${cmd}`);
    }
  }
});

test("the repository carries no version: the four version fields read 0.0.0-dev, and only the tag sets one", async () => {
  const { ROUTR_VERSION } = await import("../../src/platform/version.ts");
  const root = `${import.meta.dir}/../..`;
  expect(ROUTR_VERSION).toBe("0.0.0-dev");
  expect(JSON.parse(readFileSync(`${root}/package.json`, "utf8")).version).toBe("0.0.0-dev");
  expect(readFileSync(`${root}/skills/routr/SKILL.md`, "utf8")).toContain('version: "0.0.0-dev"');
  expect(readFileSync(`${root}/skills/routr-orchestrate/SKILL.md`, "utf8")).toContain('version: "0.0.0-dev"');
});

test("a release build stamps the tag's version into all four files, and refuses anything that is not a release version", () => {
  const root = scratch("stamp");
  try {
    for (const f of ["src/platform/version.ts", "package.json", "skills/routr/SKILL.md", "skills/routr-orchestrate/SKILL.md"]) {
      mkdirSync(join(root, f, ".."), { recursive: true });
      writeFileSync(join(root, f), readFileSync(join(import.meta.dir, "../..", f), "utf8"));
    }
    const stamp = (v) => Bun.spawnSync(["bun", join(import.meta.dir, "../../scripts/stamp-version.mjs"), v, root]);
    expect(stamp("0.3.0-rc.2").exitCode).toBe(0);
    expect(readFileSync(join(root, "src/platform/version.ts"), "utf8")).toContain('const BASE = "0.3.0-rc.2";');
    expect(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version).toBe("0.3.0");   // the base version
    expect(readFileSync(join(root, "skills/routr/SKILL.md"), "utf8")).toContain('  version: "0.3.0"'); // what doctor compares
    expect(readFileSync(join(root, "skills/routr-orchestrate/SKILL.md"), "utf8")).toContain('  version: "0.3.0"');
    expect(stamp("v0.3.0").exitCode).not.toBe(0);                                                  // the tag name, not the version
    expect(stamp("0.3").exitCode).not.toBe(0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a pre-release or source build and its skill count as the same release", async () => {
  const { baseVersion } = await import("../../src/platform/version.ts");
  expect(baseVersion("0.3.0-rc.2")).toBe("0.3.0");
  expect(baseVersion("0.0.0-dev")).toBe(baseVersion("0.0.0-dev"));
  expect(baseVersion(undefined)).toBe("");
});

test("routr skill install writes both skills and links each into every harness folder that is set up, Kiro and Antigravity included", async () => {
  const { FILES, installSkill } = await import("../../src/setup/skill-install.ts");
  const { SKILLS, SKILL_FOLDERS } = await import("../../src/harnesses/harnesses.ts");
  const { existsSync, readdirSync } = await import("node:fs");
  expect(Object.keys(FILES)).toEqual(SKILLS);              // every skill in the registry's list has its files embedded
  expect(SKILLS).toEqual(["routr", "routr-orchestrate"]);
  // Every file under skills/ is installed: the folder holds exactly what ships.
  const tree = (d, pre = "") => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tree(join(d, e.name), `${pre}${e.name}/`) : [`${pre}${e.name}`]));
  for (const s of SKILLS) expect(tree(join(import.meta.dir, "../../skills", s)).sort()).toEqual(Object.keys(FILES[s]).sort());
  expect(SKILL_FOLDERS).toEqual([".agents/skills", ".claude/skills", ".gemini/config/skills", ".kiro/skills"]);

  const home = scratch("skill"); mkdirSync(`${home}/.claude`);
  const r = installSkill({ home });
  expect(r.installed.map((x) => [x.skill, x.how.replace("copied", "linked")])).toEqual([["routr", "written"], ["routr", "linked for Claude Code"], ["routr-orchestrate", "written"], ["routr-orchestrate", "linked for Claude Code"]]);
  expect(existsSync(`${home}/.agents/skills/routr/references/worker.md`)).toBe(true);
  for (const s of SKILLS) for (const f of SKILL_FOLDERS.slice(0, 2)) expect(readFileSync(`${home}/${f}/${s}/SKILL.md`, "utf8")).toContain(`name: ${s}`);
  expect(existsSync(`${home}/.kiro`) || existsSync(`${home}/.gemini`)).toBe(false); // neither is set up here: nothing made for them
  // Kiro (reads only ~/.kiro/skills, measured) and Antigravity (~/.gemini/config/skills, measured) once they are set up.
  mkdirSync(`${home}/.kiro`); mkdirSync(`${home}/.gemini/config`, { recursive: true });
  const all = installSkill({ home });
  expect(all.installed.filter((x) => x.skill === "routr-orchestrate").map((x) => x.how.replace("copied", "linked"))).toEqual(["written", "linked for Claude Code", "linked for Antigravity", "linked for Kiro"]);
  for (const s of SKILLS) for (const f of SKILL_FOLDERS) expect(readFileSync(`${home}/${f}/${s}/SKILL.md`, "utf8")).toContain(`name: ${s}`);
  // routr-orchestrate is only for the user to start: the documented fields, the same frontmatter everywhere, no setting.
  const md = readFileSync(`${home}/.kiro/skills/routr-orchestrate/SKILL.md`, "utf8");
  expect(md).toBe(readFileSync(join(import.meta.dir, "../../skills/routr-orchestrate/SKILL.md"), "utf8"));
  expect(md).toMatch(/^---\r?\nname: routr-orchestrate\r?\ndescription: [^\n]*Use ONLY when the user explicitly invokes \/routr-orchestrate[^\n]*\n(?:[^\n]*\n)*?disable-model-invocation: true\r?\n[\s\S]*?\n---\r?\n/);
  expect(md).toContain("The work: $ARGUMENTS");
  expect(readFileSync(`${home}/.agents/skills/routr-orchestrate/agents/openai.yaml`, "utf8").replace(/\r\n/g, "\n")).toBe(
    'interface:\n  display_name: "routr orchestrate"\n  short_description: "Run this session as the routr orchestrator"\npolicy:\n  allow_implicit_invocation: false\n');
  expect(existsSync(`${home}/.kiro/prompts`)).toBe(false); // one mechanism: no prompt file
  expect(installSkill({ home, dryRun: true }).installed.length).toBe(8); // the plan names every place, and writes nothing new
  expect(installSkill({ home }).ok).toBe(true);            // installing again replaces routr's own, never fails
  expect(readdirSync(`${home}/.agents/skills`).sort()).toEqual(SKILLS); // no staging folder left behind
});

test("routr touches only its own skills: a same-named skill, a folder behind someone else's link, and a developer's link are kept", async () => {
  const { extraFiles, FILES, installSkill, ownedFiles, owner, removeOwned } = await import("../../src/setup/skill-install.ts");
  const { uninstallPlan } = await import("../../src/setup/uninstall.ts");
  const { cpSync, existsSync, lstatSync, readlinkSync, symlinkSync } = await import("node:fs");
  const links = process.platform !== "win32";
  const home = scratch("own"); for (const d of [".claude", ".kiro", ".agents/skills/routr-orchestrate"]) mkdirSync(`${home}/${d}`, { recursive: true });
  // The user's own skill of the same name in the shared folder: not written over, nothing linked to it, and said.
  writeFileSync(`${home}/.agents/skills/routr-orchestrate/SKILL.md`, "---\nname: routr-orchestrate\ndescription: mine\n---\nmine\n");
  // In a harness folder: the user's own folder of that name.
  mkdirSync(`${home}/.kiro/skills/routr`, { recursive: true }); writeFileSync(`${home}/.kiro/skills/routr/SKILL.md`, "---\nname: routr\n---\nmine\n");
  const r = installSkill({ home });
  expect(r.kept.map((k) => k.where)).toEqual([join(home, ".kiro/skills/routr"), join(home, ".agents/skills/routr-orchestrate")]);
  expect(r.kept.every((k) => k.why === "not routr's: left as it is")).toBe(true);
  expect(readFileSync(`${home}/.agents/skills/routr-orchestrate/SKILL.md`, "utf8")).toContain("mine");
  expect(existsSync(`${home}/.claude/skills/routr-orchestrate`)).toBe(false);
  expect(readFileSync(`${home}/.kiro/skills/routr/SKILL.md`, "utf8")).toContain("mine");
  // The rest is installed, each folder with routr's manifest: the skill, this routr's version, every file it wrote.
  expect(JSON.parse(readFileSync(`${home}/.claude/skills/routr/.routr-install.json`, "utf8"))).toEqual({ skill: "routr", version: "0.0.0-dev", files: Object.keys(FILES.routr) });
  // Uninstall removes routr's and keeps the user's, and says so.
  const plan = uninstallPlan({ home });
  expect(plan.not_ours.map((x) => x.path)).toEqual([join(home, ".kiro/skills/routr"), join(home, ".agents/skills/routr-orchestrate")]);
  expect(plan.remove.map((x) => x.path)).toContain(join(home, ".agents/skills/routr"));
  expect(plan.remove.map((x) => x.path)).not.toContain(join(home, ".kiro/skills/routr"));
  // A copy routr made (the Windows branch) carries the manifest and is routr's. Holding a file the user added, it is
  // left exactly as it is and said; cleared, it is replaced, stays a copy, and a file an older routr listed goes.
  // `join`: the path as routr reports it, with this OS's separators.
  const copy = scratch("own-copy"), c = join(copy, ".claude", "skills", "routr"); mkdirSync(`${copy}/.claude/skills`, { recursive: true });
  installSkill({ home: copy });
  rmSync(c, { recursive: true, force: true }); cpSync(`${copy}/.agents/skills/routr`, c, { recursive: true });
  writeFileSync(`${c}/stale.md`, "a file an older routr shipped");
  writeFileSync(`${c}/.routr-install.json`, JSON.stringify({ skill: "routr", version: "0.4.9", files: [...Object.keys(FILES.routr), "stale.md"] }));
  writeFileSync(`${c}/mine.md`, "the user's");
  expect(owner(copy, "routr", c)).toBe("ours");
  const refused = installSkill({ home: copy });
  expect(refused.kept).toEqual([{ skill: "routr", where: c, why: `${c} has files routr didn't write (mine.md): remove them or the folder, then run \`routr skill install\`` }]);
  expect(readFileSync(`${c}/stale.md`, "utf8")).toBe("a file an older routr shipped"); // not touched at all
  rmSync(`${c}/mine.md`);
  installSkill({ home: copy });
  expect(lstatSync(c).isSymbolicLink()).toBe(false);
  expect(existsSync(`${c}/stale.md`)).toBe(false);
  expect(JSON.parse(readFileSync(`${c}/.routr-install.json`, "utf8")).files).toEqual(Object.keys(FILES.routr));
  const copied = scratch("own-copy-foreign"); mkdirSync(`${copied}/.claude/skills/routr`, { recursive: true });
  cpSync(join(import.meta.dir, "../../skills/routr"), `${copied}/.claude/skills/routr`, { recursive: true }); // today's text, copied by hand: no manifest
  expect(owner(copied, "routr", `${copied}/.claude/skills/routr`)).toBe("theirs"); // only a manifest makes today's files routr's
  legacySkill(`${copied}/.claude/skills/routr`); // an old routr's files, copied by hand: no manifest
  expect(owner(copied, "routr", `${copied}/.claude/skills/routr`)).toBe("ours"); // a routr skill with its guides of then: the legacy rule
  rmSync(`${copied}/.claude/skills/routr/references`, { recursive: true });
  expect(owner(copied, "routr", `${copied}/.claude/skills/routr`)).toBe("theirs"); // without its guides, not provably routr's
  // A routr folder from before manifests (0.4.x: SKILL.md and its guides) is routr's once, and gets its manifest.
  const old = `${copy}/.agents/skills/routr`;
  legacySkill(old);
  expect(owner(copy, "routr", old)).toBe("ours");
  expect(ownedFiles(old, "routr")).toEqual(LEGACY_SKILL_FILES); // what routr wrote then, and nothing it started shipping since
  // A file of the person's in it is never routr's, whatever its name: one carrying a name routr ships today
  // (`references/advice.md`) is not overwritten, and the folder is left as it is, as with any other extra file.
  writeFileSync(`${old}/references/advice.md`, "my own notes\n");
  expect(extraFiles(old, "routr")).toEqual(["references/advice.md"]);
  expect(installSkill({ home: copy }).kept.map((k) => k.where)).toContain(join(copy, ".agents/skills/routr")); // the installer's own path form, on Windows too
  expect(readFileSync(`${old}/references/advice.md`, "utf8")).toBe("my own notes\n");
  expect(existsSync(`${old}/.routr-install.json`)).toBe(false);
  expect(removeOwned(old, "routr").left).toEqual(["references/advice.md"]); // uninstall leaves it too
  expect(readFileSync(`${old}/references/advice.md`, "utf8")).toBe("my own notes\n");
  // Without it, the folder is adopted: today's files and a manifest, its old guide gone with the folder it replaced.
  legacySkill(old);
  installSkill({ home: copy });
  expect(JSON.parse(readFileSync(`${old}/.routr-install.json`, "utf8")).skill).toBe("routr");
  expect(existsSync(`${old}/references/orchestrator.md`)).toBe(false);
  expect(existsSync(`${old}/references/launch.md`)).toBe(true);
  if (!links) return;
  // The shared folder is itself a link (a maintainer's, into a checkout): never written through, and nothing linked to it.
  const dev = scratch("own-dev"), checkout = join(dev, "checkout"); mkdirSync(checkout); writeFileSync(join(checkout, "SKILL.md"), "---\nname: routr\n---\nthe checkout\n");
  mkdirSync(`${dev}/.agents/skills`, { recursive: true }); mkdirSync(`${dev}/.claude`); symlinkSync(checkout, `${dev}/.agents/skills/routr`, "dir");
  const d = installSkill({ home: dev });
  expect(d.kept.map((k) => k.where)).toContain(join(dev, ".agents/skills/routr"));
  expect(readdirSync(checkout)).toEqual(["SKILL.md"]);
  expect(readFileSync(join(checkout, "SKILL.md"), "utf8")).toContain("the checkout");
  expect(existsSync(`${dev}/.claude/skills/routr`)).toBe(false);
  // A harness link to anything but routr's copy is someone's own: kept by install and uninstall; one to routr's copy is routr's.
  rmSync(`${dev}/.claude/skills/routr-orchestrate`); symlinkSync(checkout, `${dev}/.claude/skills/routr-orchestrate`, "dir"); // in place of routr's link
  rmSync(`${dev}/.agents/skills/routr`); installSkill({ home: dev });
  expect(readlinkSync(`${dev}/.claude/skills/routr-orchestrate`)).toBe(checkout);
  expect(lstatSync(`${dev}/.claude/skills/routr`).isSymbolicLink() && readlinkSync(`${dev}/.claude/skills/routr`)).toBe(join(dev, ".agents/skills/routr"));
  expect(uninstallPlan({ home: dev }).not_ours.map((x) => x.path)).toEqual([join(dev, ".claude/skills/routr-orchestrate")]);
});

test("ownership is structural: no text in a skill grants it, only routr's manifest; a link through someone else's shared link is not routr's", async () => {
  const { installSkill, manifest, MANIFEST, owner } = await import("../../src/setup/skill-install.ts");
  const { uninstallPlan } = await import("../../src/setup/uninstall.ts");
  const { existsSync, symlinkSync } = await import("node:fs");
  const home = scratch("mark"), dir = `${home}/.agents/skills/routr-orchestrate`; mkdirSync(`${dir}/notes`, { recursive: true });
  // routr's old marker in every YAML shape a parser could be fooled by (a block scalar, a nested mapping, the body): none counts.
  for (const md of [
    "---\nname: routr-orchestrate\nmetadata:\n  note: |\n    installed-by: routr\n---\nmine\n",
    "---\nname: routr-orchestrate\nmetadata:\n  example:\n    installed-by: routr\n---\nmine\n",
    "---\nname: routr-orchestrate\nmetadata:\n  installed-by: routr\n---\nmine\n",
    "---\nname: routr-orchestrate\ndescription: mine\n---\nAn example:\n\n    metadata:\n      installed-by: routr\n",
  ]) { writeFileSync(`${dir}/SKILL.md`, md); expect(owner(home, "routr-orchestrate", dir)).toBe("theirs"); }
  // Nor does a manifest that is not routr's: another skill's, a folder, unparseable, or one reaching outside the folder.
  for (const m of [JSON.stringify({ skill: "routr", files: [] }), "not json", JSON.stringify({ skill: "routr-orchestrate", files: ["../../../.ssh/id_ed25519"] }), JSON.stringify({ skill: "routr-orchestrate", files: ["/etc/hosts"] })]) {
    writeFileSync(`${dir}/${MANIFEST}`, m); expect(manifest(dir, "routr-orchestrate")).toBeNull(); expect(owner(home, "routr-orchestrate", dir)).toBe("theirs");
  }
  rmSync(`${dir}/${MANIFEST}`); mkdirSync(`${dir}/${MANIFEST}`); expect(owner(home, "routr-orchestrate", dir)).toBe("theirs"); rmSync(`${dir}/${MANIFEST}`, { recursive: true });
  writeFileSync(`${dir}/notes/personal.md`, "my notes");
  const mine = readFileSync(`${dir}/SKILL.md`, "utf8");
  installSkill({ home });
  expect(readFileSync(`${dir}/SKILL.md`, "utf8")).toBe(mine);
  expect(readFileSync(`${dir}/notes/personal.md`, "utf8")).toBe("my notes");
  expect(uninstallPlan({ home }).remove.map((x) => x.path)).not.toContain(join(home, ".agents/skills/routr-orchestrate"));
  if (process.platform === "win32") return;
  // A developer links the shared folder to a checkout (even one carrying routr's mark), and Claude's to the shared one:
  // neither is routr's, so install and uninstall leave both, and the checkout.
  const dev = scratch("mark-dev"), checkout = join(dev, "checkout"); mkdirSync(`${dev}/.agents/skills`, { recursive: true }); mkdirSync(`${dev}/.claude/skills`, { recursive: true });
  mkdirSync(checkout); writeFileSync(join(checkout, "SKILL.md"), readFileSync(join(import.meta.dir, "../../skills/routr/SKILL.md"), "utf8"));
  symlinkSync(checkout, `${dev}/.agents/skills/routr`, "dir"); symlinkSync(join(dev, ".agents/skills/routr"), `${dev}/.claude/skills/routr`, "dir");
  expect(owner(dev, "routr", `${dev}/.claude/skills/routr`)).toBe("theirs");
  const r = installSkill({ home: dev });
  expect(r.kept.map((k) => k.where)).toEqual([join(dev, ".agents/skills/routr")]); // nothing linked or written for routr
  const plan = uninstallPlan({ home: dev });
  expect(plan.not_ours.map((x) => x.path)).toEqual([join(dev, ".claude/skills/routr"), join(dev, ".agents/skills/routr")]);
  expect(plan.remove.map((x) => x.path).filter((p) => p.includes("skills/routr") && !p.includes("orchestrate"))).toEqual([]);
  expect(existsSync(join(checkout, "SKILL.md"))).toBe(true);
});

test("legacy ownership fails closed: a routr folder with any manifest that is not routr's valid one is not routr's", async () => {
  const { MANIFEST, owner } = await import("../../src/setup/skill-install.ts");
  const { symlinkSync } = await import("node:fs");
  const home = scratch("legacy"), dir = `${home}/.agents/skills/routr`; mkdirSync(dirname(dir), { recursive: true });
  legacySkill(dir); // a routr skill with its guides, as 0.4.x wrote it
  expect(owner(home, "routr", dir)).toBe("ours");                             // no manifest at all: grandfathered
  for (const bad of ["not json", JSON.stringify({ skill: "routr-orchestrate", files: [] }), JSON.stringify({ skill: "routr", files: ["../x"] })]) {
    writeFileSync(`${dir}/${MANIFEST}`, bad); expect(owner(home, "routr", dir)).toBe("theirs");
  }
  rmSync(`${dir}/${MANIFEST}`); mkdirSync(`${dir}/${MANIFEST}`); expect(owner(home, "routr", dir)).toBe("theirs"); rmSync(`${dir}/${MANIFEST}`, { recursive: true });
  if (process.platform === "win32") return;
  writeFileSync(join(home, "real.json"), JSON.stringify({ skill: "routr", files: ["SKILL.md"] })); symlinkSync(join(home, "real.json"), `${dir}/${MANIFEST}`);
  expect(owner(home, "routr", dir)).toBe("theirs");                           // a manifest that is a link
});

test("nothing is written or removed through a link inside routr's folder, and uninstall reports what it could not remove", async () => {
  if (process.platform === "win32") return; // links need admin rights there
  const { installSkill } = await import("../../src/setup/skill-install.ts");
  const { existsSync, symlinkSync } = await import("node:fs");
  const home = scratch("through"), ext = join(home, "elsewhere"); mkdirSync(ext); mkdirSync(`${home}/.claude`);
  writeFileSync(join(ext, "openai.yaml"), "someone's real file");
  installSkill({ home });
  // routr's folder, its manifest authentic, with `agents` replaced by a link to a folder outside it.
  const dir = `${home}/.agents/skills/routr-orchestrate`;
  rmSync(`${dir}/agents`, { recursive: true }); symlinkSync(ext, `${dir}/agents`, "dir");
  const again = installSkill({ home });                                        // not replaced: it holds what routr did not write
  expect(again.kept.find((k) => k.where === dir).why).toContain("has files routr didn't write (agents)");
  expect(readFileSync(join(ext, "openai.yaml"), "utf8")).toBe("someone's real file");
  const env = cliEnv(home, { PATH: home });
  const doc = JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, "doctor", "--json"], { env }).stdout.toString());
  expect(doc.next_steps).toContain(`~/.agents/skills/routr-orchestrate has files routr didn't write (agents): remove them or the folder, then run \`routr skill install\``);
  const un = Bun.spawnSync([process.execPath, SCRIPT, "uninstall", "--yes", "--json"], { env });
  expect(un.exitCode).toBe(1);                                                // a failure is a failure
  const r = JSON.parse(un.stdout.toString());
  expect(r.ok).toBe(false);
  expect(r.failed).toEqual([`${join(dir, "agents/openai.yaml")}: a folder above it is a link, not followed`]);
  expect(readFileSync(join(ext, "openai.yaml"), "utf8")).toBe("someone's real file"); // the link's target is untouched
  expect(existsSync(`${dir}/.routr-install.json`)).toBe(true);                 // kept until every listed file is gone
  expect(existsSync(`${dir}/SKILL.md`)).toBe(false);
  expect(r.kept_files).toEqual([join(dir, "agents")]);
  expect(existsSync(`${home}/.agents/skills/routr`)).toBe(false);              // the other skill went in full
});

test("below a linked folder a routr folder with no manifest is never adopted: a checkout linked in as ~/.agents/skills keeps its routr skill", async () => {
  if (process.platform === "win32") return; // links need admin rights there
  const { installSkill, MANIFEST, notOursWhy, owner } = await import("../../src/setup/skill-install.ts");
  const { uninstallPlan } = await import("../../src/setup/uninstall.ts");
  const { cpSync, existsSync, readlinkSync, symlinkSync } = await import("node:fs");
  // Legacy skill ownership: ~/.agents/skills is a developer's link into a checkout holding the legacy routr
  // skill (no manifest), with an uncommitted edit to a guide.
  const dev = scratch("linked-above"), checkout = join(dev, "checkout", "skills"), guide = join(checkout, "routr/references/worker.md");
  mkdirSync(checkout, { recursive: true }); cpSync(join(import.meta.dir, "../../skills/routr"), join(checkout, "routr"), { recursive: true });
  writeFileSync(join(checkout, "routr/references/orchestrator.md"), "# routr orchestrator\n"); // the guide file a folder from before manifests holds: what the legacy rule knows it by
  writeFileSync(guide, "an uncommitted edit");
  mkdirSync(`${dev}/.agents`); symlinkSync(checkout, `${dev}/.agents/skills`, "dir"); mkdirSync(`${dev}/.claude`);
  const place = join(dev, ".agents/skills/routr"), why = notOursWhy(dev, "routr", place);
  expect(owner(dev, "routr", place)).toBe("theirs");
  expect(why).toBe(`not routr's: left as it is: it has no routr manifest and ${join(dev, ".agents/skills")} is a link, so routr never adopts it (a checkout's copy, say)`);
  const r = installSkill({ home: dev });
  expect(r.kept).toEqual([{ skill: "routr", where: place, why }]);
  expect(readFileSync(guide, "utf8")).toBe("an uncommitted edit");
  expect(existsSync(join(checkout, "routr", MANIFEST))).toBe(false);
  expect(existsSync(`${dev}/.claude/skills/routr`)).toBe(false);                // nothing linked to it either
  // Where nothing was, routr may create its own folder through the link (the maintainer's rule), with its manifest.
  expect(JSON.parse(readFileSync(join(checkout, "routr-orchestrate", MANIFEST), "utf8")).skill).toBe("routr-orchestrate");
  expect(readlinkSync(`${dev}/.claude/skills/routr-orchestrate`)).toBe(join(dev, ".agents/skills/routr-orchestrate"));
  const plan = uninstallPlan({ home: dev });
  expect(plan.remove.map((x) => x.path)).not.toContain(place);
  expect(plan.not_ours).toEqual([{ path: place, what: why }]);
  // doctor says why, where the link is what blocks it.
  const doc = JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, "doctor", "--json"], { env: cliEnv(dev, { PATH: dev }) }).stdout.toString());
  expect(doc.skill.find((k) => k.where === "~/.agents/skills/routr")).toMatchObject({ ours: false, why: why.replace(dev, "~") });
  expect(doc.skill.filter((k) => k.why).length).toBe(1);
});

test("skill links survive a different spelling of the same home, but not a redirect or a different home", async () => {
  if (process.platform === "win32") return;
  const { installSkill, owner } = await import("../../src/setup/skill-install.ts");
  const { uninstallPlan, carryOut } = await import("../../src/setup/uninstall.ts");
  const { existsSync, symlinkSync, unlinkSync } = await import("node:fs");
  const home = scratch("alias-home"), alias = join(scratch("aliases"), "home"), other = scratch("other-home");
  const link = join(home, ".kiro/skills/routr"), shared = join(home, ".agents/skills/routr");
  mkdirSync(join(home, ".kiro")); symlinkSync(home, alias, "dir");
  installSkill({ home: alias });
  expect(owner(home, "routr", link)).toBe("ours");
  expect(installSkill({ home }).kept).toBeUndefined();
  expect(uninstallPlan({ home: alias }).not_ours).toEqual([]);

  const redirect = join(home, "redirect");
  symlinkSync(shared, redirect, "dir");
  unlinkSync(link); symlinkSync(redirect, link, "dir");
  expect(owner(home, "routr", link)).toBe("theirs");
  installSkill({ home: other });
  unlinkSync(link); symlinkSync(join(other, ".agents/skills/routr"), link, "dir");
  expect(owner(home, "routr", link)).toBe("theirs");
  const out = carryOut(uninstallPlan({ home: alias }), { home: alias });
  expect(out.removed).toContain(join(alias, ".kiro/skills/routr-orchestrate"));
  expect(existsSync(link)).toBe(true);
});

test("a dotfiles setup works: through a linked ~/.claude routr links both skills, and uninstall removes only its own links", async () => {
  if (process.platform === "win32") return;
  const { installSkill } = await import("../../src/setup/skill-install.ts");
  const { carryOut, uninstallPlan } = await import("../../src/setup/uninstall.ts");
  const { existsSync, lstatSync, readlinkSync, symlinkSync } = await import("node:fs");
  const home = scratch("dotfiles"), real = join(home, "dotfiles", "claude");
  mkdirSync(join(real, "skills/mine"), { recursive: true }); writeFileSync(join(real, "skills/mine/SKILL.md"), "the user's own skill");
  symlinkSync(real, join(home, ".claude"), "dir");                             // ~/.agents/skills stays a real folder
  const r = installSkill({ home });
  expect(r.kept).toBeUndefined();
  expect(r.installed.map((x) => x.how)).toEqual(["written", "linked for Claude Code", "written", "linked for Claude Code"]);
  for (const s of ["routr", "routr-orchestrate"]) expect(readlinkSync(join(real, "skills", s))).toBe(join(home, ".agents/skills", s));
  const plan = uninstallPlan({ home });
  expect(plan.not_ours).toEqual([]);
  const out = carryOut(plan, { home });
  expect(out.failed).toEqual([]);
  expect(out.removed).toEqual(expect.arrayContaining([join(home, ".claude/skills/routr"), join(home, ".claude/skills/routr-orchestrate")]));
  expect(readdirSync(join(real, "skills"))).toEqual(["mine"]);                   // the user's skill, and the dotfiles link, stay
  expect(readFileSync(join(real, "skills/mine/SKILL.md"), "utf8")).toBe("the user's own skill");
  expect(lstatSync(join(home, ".claude")).isSymbolicLink()).toBe(true);
  expect(existsSync(join(home, ".agents/skills/routr"))).toBe(false);
});

test("a folder carrying routr's manifest is routr's wherever it lives: below a linked ~/.kiro it is updated in place", async () => {
  if (process.platform === "win32") return;
  const { FILES, installSkill, MANIFEST, owner } = await import("../../src/setup/skill-install.ts");
  const { cpSync, lstatSync, symlinkSync } = await import("node:fs");
  const home = scratch("linked-manifest"), kiro = join(home, "dotfiles", "kiro"), copy = join(kiro, "skills/routr");
  mkdirSync(join(home, ".agents"), { recursive: true }); installSkill({ home });
  mkdirSync(join(kiro, "skills"), { recursive: true }); cpSync(join(home, ".agents/skills/routr"), copy, { recursive: true });
  writeFileSync(join(copy, "SKILL.md"), "---\nname: routr\n---\nan older routr's text\n");
  writeFileSync(join(copy, MANIFEST), JSON.stringify({ skill: "routr", version: "0.4.9", files: Object.keys(FILES.routr) }));
  symlinkSync(kiro, join(home, ".kiro"), "dir");
  expect(owner(home, "routr", join(home, ".kiro/skills/routr"))).toBe("ours");
  const r = installSkill({ home });
  expect(r.kept).toBeUndefined();
  expect(r.installed.filter((x) => x.where.includes(".kiro")).map((x) => x.how)).toEqual(["copied for Kiro", "linked for Kiro"]);
  expect(readFileSync(join(copy, "SKILL.md"), "utf8")).toBe(FILES.routr["SKILL.md"]);
  expect(JSON.parse(readFileSync(join(copy, MANIFEST), "utf8")).version).toBe("0.0.0-dev");
  expect(lstatSync(copy).isSymbolicLink()).toBe(false);                          // a copy routr made stays a copy
});

test("uninstall checks each skill place again right before it removes it: a folder swapped in after the plan was made is kept", async () => {
  const { installSkill, ownedFiles } = await import("../../src/setup/skill-install.ts");
  const { carryOut, uninstallPlan } = await import("../../src/setup/uninstall.ts");
  const { existsSync } = await import("node:fs");
  const home = scratch("swap-un"); installSkill({ home });
  const plan = uninstallPlan({ home });                                        // shown to the person, who is asked…
  // …and meanwhile routr's folder is replaced by the user's own skill of that name, with no manifest.
  const dir = join(home, ".agents/skills/routr-orchestrate");
  rmSync(dir, { recursive: true }); mkdirSync(join(dir, "agents"), { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), "mine"); writeFileSync(join(dir, "agents/openai.yaml"), "mine too");
  const out = carryOut(plan, { home });
  expect(readFileSync(join(dir, "SKILL.md"), "utf8")).toBe("mine");
  expect(readFileSync(join(dir, "agents/openai.yaml"), "utf8")).toBe("mine too");
  expect(out.notOurs.map((x) => x.path)).toEqual([dir]);
  expect(out.failed).toEqual([]);
  expect(out.removed).toContain(join(home, ".agents/skills/routr"));           // the one still routr's went
  expect(existsSync(join(home, ".agents/skills/routr"))).toBe(false);
  // Today's file names stand in for a manifest only for the grandfathered legacy routr folder, never for any other.
  expect(ownedFiles(dir, "routr-orchestrate")).toEqual([]);
});

test("routr skill install and setup report a failed step as a failure, and claim only what was installed", () => {
  const home = scratch("skill-fail"); writeFileSync(join(home, ".agents"), "a file where the folder goes");
  const env = cliEnv(home, { PATH: home });
  const install = Bun.spawnSync([process.execPath, SCRIPT, "skill", "install"], { env });
  expect(install.exitCode).toBe(1);
  const out = JSON.parse(install.stdout.toString());
  expect(out.ok).toBe(false);
  expect(out.installed).toEqual([]);
  expect(out.failed.map((f) => f.skill)).toEqual(["routr", "routr-orchestrate"]);
  const setup = Bun.spawnSync([process.execPath, SCRIPT, "setup", "--yes", "--json"], { env });
  expect(setup.exitCode).toBe(1);
  const s = JSON.parse(setup.stdout.toString());
  expect(s.ok).toBe(false);
  expect(s.error).toContain("routr's skills were not fully installed");
  expect(s.did.join(" ")).not.toContain("installed the routr skills");
});

test("routr key set stores a piped key owner-only, never prints it, and refuses junk", () => {
  const home = scratch("key");
  const env = cliEnv(home);
  const good = Bun.spawnSync(["bun", SCRIPT, "key", "set", "--no-verify"], { env, stdin: Buffer.from("ts_test_0123456789abcdef\n") });
  expect(good.exitCode).toBe(0);
  expect(good.stdout.toString()).not.toContain("0123456789abcdef");
  const file = join(home, ".config/routr/env");
  expect(readFileSync(file, "utf8")).toBe("TYPESAFE_API_KEY=ts_test_0123456789abcdef\n");
  if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
  const bad = Bun.spawnSync(["bun", SCRIPT, "key", "set", "--no-verify"], { env, stdin: Buffer.from("nope\n") });
  expect(bad.exitCode).toBe(1);
  expect(readFileSync(file, "utf8")).toContain("0123456789abcdef");    // the earlier key is untouched
  // Cloudflare's two values, piped one per line, are merged in beside TypeSafe's key; a bad account ID writes nothing.
  const cf = Bun.spawnSync(["bun", SCRIPT, "key", "set", "cloudflare", "--no-verify"], { env, stdin: Buffer.from("cf_test_0123456789abcdef\n0123456789abcdef0123456789abcdef\n") });
  expect(cf.exitCode).toBe(0);
  expect(cf.stdout.toString()).not.toContain("cf_test_");
  expect(readFileSync(file, "utf8")).toBe("TYPESAFE_API_KEY=ts_test_0123456789abcdef\nCLOUDFLARE_API_TOKEN=cf_test_0123456789abcdef\nCLOUDFLARE_ACCOUNT_ID=0123456789abcdef0123456789abcdef\n");
  const named = Bun.spawnSync(["bun", SCRIPT, "key", "set", "cloudflare", "--no-verify"], { env, stdin: Buffer.from("CLOUDFLARE_ACCOUNT_ID=fedcba9876543210fedcba9876543210\nCLOUDFLARE_API_TOKEN=cf_next_0123456789abcdef\n") });
  expect(named.exitCode).toBe(0);                                         // NAME=value lines, in any order, replace in place
  expect(readFileSync(file, "utf8")).toBe("TYPESAFE_API_KEY=ts_test_0123456789abcdef\nCLOUDFLARE_API_TOKEN=cf_next_0123456789abcdef\nCLOUDFLARE_ACCOUNT_ID=fedcba9876543210fedcba9876543210\n");
  const badId = Bun.spawnSync(["bun", SCRIPT, "key", "set", "cloudflare", "--no-verify"], { env, stdin: Buffer.from("cf_test_0123456789abcdef\nmy-account\n") });
  expect(badId.exitCode).toBe(1);
  expect(JSON.parse(badId.stdout.toString()).error).toContain("Cloudflare account ID");
  expect(readFileSync(file, "utf8")).toContain("cf_next_");               // unchanged
  const local = JSON.parse(Bun.spawnSync(["bun", SCRIPT, "key", "set", "ollama"], { env, stdin: Buffer.from("") }).stdout.toString());
  expect(local).toMatchObject({ ok: true, provider: "ollama" });
  expect(local.note).toContain("needs no key");
  // With no provider named, the one the settings use.
  writeFileSync(join(home, ".config/routr/config.json"), JSON.stringify({ decision: { provider: "cloudflare" } }));
  const fromConfig = Bun.spawnSync(["bun", SCRIPT, "key", "set", "--no-verify"], { env, stdin: Buffer.from("cf_conf_0123456789abcdef\nfedcba9876543210fedcba9876543210\n") });
  expect(JSON.parse(fromConfig.stdout.toString()).provider).toBe("cloudflare");
});

test("the file-and-ledger commands answer instead of failing", async () => {
  const { checkCommand, recordCommand } = await import("../contract.mjs");
  const missing = await checkCommand({ brief: "/nonexistent/brief", report: "/nonexistent/report" });
  expect(missing.ok).toBe(false);
  expect(recordCommand({ advice: "/nonexistent/advice.json" }).id).toBeUndefined();
  const dir = scratch("check");
  writeFileSync(join(dir, "b"), "Fix the typo in README.md and run bun test."); writeFileSync(join(dir, "r"), "VERDICT: done");
  const seen = [];
  const out = await checkCommand({ brief: join(dir, "b"), report: join(dir, "r") }, { askFn: async (input) => { seen.push(input); return { answers: {}, latencyMs: 12 }; } });
  expect(out.warnings.join(" ")).toContain("very short");
  expect(seen[0].report.text).toBe("VERDICT: done");
  expect(out.ms).toBe(12);
});

test("check sends the decoded UTF-16LE brief and report to the reader", async () => {
  const { checkCommand } = await import("../contract.mjs");
  const dir = scratch("check-utf16"), brief = join(dir, "brief.txt"), report = join(dir, "report.txt");
  const task = "Read the résumé.", result = "VERDICT: done\nSUMMARY: Read the résumé.";
  writeFileSync(brief, Buffer.from("\uFEFF" + task, "utf16le"));
  writeFileSync(report, Buffer.from(result, "utf16le"));
  const seen = [];
  const out = await checkCommand({ brief, report }, { askFn: async (input) => {
    seen.push(input);
    return { answers: {}, latencyMs: 12 };
  } });
  expect(out.ok).toBe(true);
  expect(seen).toEqual([{ task: { brief: task }, report: { text: result } }]);
});

test("help, --version, the command table and statusline load none of the harness drivers: those load only when a command reads usage", () => {
  // Static imports only: `await import()` is how the drivers are reached on demand, and is exactly what stays out.
  const root = join(import.meta.dir, "../../src");
  const reach = (file) => staticReach(file).files;
  const heavy = ["commands.ts", "kiro-usage.ts", "herdr.ts", "launch.ts", "usage-readings.ts"];
  for (const start of ["cli/headroom.ts", "cli/help.ts", "cli/command-table.ts", "cli/command-line.ts", "views/statusline.ts", "harnesses/harnesses.ts"]) {
    const loaded = [...reach(join(root, start))].map((f) => f.split(/[\\/]/).at(-1));
    expect(loaded.filter((f) => heavy.includes(f))).toEqual([]);
  }
  expect(readFileSync(join(root, "routr.ts"), "utf8")).not.toMatch(/^import /m); // the entry point imports nothing up front
  // statusline reaches only the state files, and the line reader only wording: neither loads the table.
  expect([...reach(join(root, "views/statusline.ts"))].map((f) => f.split(/[\\/]/).at(-1)).sort()).toEqual(["state-files.ts", "statusline.ts"]);
  expect([...reach(join(root, "cli/command-line.ts"))].map((f) => f.split(/[\\/]/).at(-1)).sort()).toEqual(["command-line.ts", "wording.ts"]);
});

test("routr's own code in the test process sees the scratch home, not the maintainer's (Bun's os.homedir ignores a changed HOME)", async () => {
  const { home, CACHE_DIR } = await import("../../src/platform/state-files.ts");
  const { CONFIG_PATH } = await import("../../src/setup/config.ts");
  expect(home()).toBe(process.env.HOME);
  expect(CONFIG_PATH().startsWith(process.env.HOME)).toBe(true);
  expect(CACHE_DIR().startsWith(process.env.HOME)).toBe(true);
});

test("small CLI fixes: help for a command however it is asked, --headroom never leaks into the brief, and share writes beside its ledger", () => {
  const home = scratch("cli-fixes"), env = cliEnv(home, { PATH: home }); // no harness on PATH: none is asked anything
  const run = (...a) => Bun.spawnSync([process.execPath, SCRIPT, ...a], { env, stdin: "ignore" });
  // `routr --help launch` and `-h dispatch` show that command's help, as `routr help launch` does.
  for (const [how, cmd] of [["--help", "launch"], ["-h", "dispatch"], ["help", "usage"]]) expect(run(how, cmd).stdout.toString()).toStartWith(`routr ${cmd}: `);
  expect(run("--help").stdout.toString()).toContain("commands:"); // alone: the list of commands
  for (const inherited of ["constructor", "toString", "__proto__"]) expect(run("--help", inherited).stdout.toString()).toContain("commands:"); // not a command
  // An empty --headroom is taken off the line with the rest; a percent is read; what cannot be read is said.
  const d = JSON.parse(run("dispatch", "--headroom", "grok=", "--headroom", "claude=40%", "--headroom", "codex=lots", "Fix the parser").stdout.toString());
  expect(d.brief_chars).toBe("Fix the parser".length);
  expect(d.warnings).toEqual(expect.arrayContaining([
    "--headroom grok= is not <subscription>=<a share from 0 to 1, or a percent>: ignored",
    "--headroom codex=lots is not <subscription>=<a share from 0 to 1, or a percent>: ignored"]));
  // share writes its file beside the ledger it read, the one --ledger names.
  const dir = join(home, "elsewhere"); mkdirSync(dir);
  const ledger = join(dir, "l.jsonl");
  writeFileSync(ledger, JSON.stringify({ ts: "2026-09-26T10:00:00.000Z", id: "a1", mode: "dispatch", question_set: "r4", level: "basic", chose: { subscription: "codex", model: "m", effort: "low", level: "basic" }, outcome: { verdict: "done", check: "pass", attempts: 1 } }) + "\n");
  expect(run("share", "--ledger", ledger).stdout.toString()).toContain(dir);
  expect(readdirSync(dir).some((f) => /^routr-ledger-.*\.jsonl$/.test(f))).toBe(true);
});

test("--headroom: a share or a percent is read; empty, % alone, out of range, or no name is a note, never a 0", async () => {
  const { parseHeadroom } = await import("../../src/cli/headroom.ts");
  const { takeGlobals } = await import("../../src/cli/command-line.ts");
  const trailing = takeGlobals(["usage", "--headroom"]);
  expect(trailing.headroom).toEqual([undefined]);
  expect(parseHeadroom(trailing.headroom)).toMatchObject({ given: {}, notes: [expect.stringContaining("--headroom")] });
  const r = parseHeadroom(["claude=40%", "codex=0.9", "grok=%", "agy=% ", "kiro=150%", "x=1.5", "claude-work =0.5", "=0.5", "lots", "y="]);
  expect(r.given).toEqual({ claude: 0.4, codex: 0.9, "claude-work": 0.5 });
  expect(r.notes.map((n) => n.split(" is not")[0])).toEqual(["--headroom grok=%", "--headroom agy=% ", "--headroom kiro=150%", "--headroom x=1.5", "--headroom =0.5", "--headroom lots", "--headroom y="]);
});

test("a flag subagent and dispatch do not take is never advised on as the brief", () => {
  const home = scratch("flag-brief"), file = join(home, "brief.txt"), text = "Rename the helper foo to bar in src/a.js and update its two callers.";
  writeFileSync(file, text);
  const run = (args, input) => { const r = Bun.spawnSync([process.execPath, SCRIPT, ...args], { env: cliEnv(home), stdin: input ? Bun.file(input) : "ignore" }); return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() }; };
  // Found 2026-09-26: `routr subagent --json < brief.txt` gave advice about the text "--json".
  const alone = run(["subagent", "--json"], file), a = JSON.parse(alone.out);
  expect(alone.code).toBe(0);
  expect(a.brief_chars).toBe(text.length); // the brief came from stdin
  expect(a.warnings).toContain("--json: not a flag routr subagent takes, so ignored; the brief was read from stdin");
  const inside = JSON.parse(run(["dispatch", "Add", "a", "--verbose", "flag", "to", "the", "CLI"]).out);
  expect(inside.brief_chars).toBe("Add a --verbose flag to the CLI".length);
  expect(inside.warnings).toContain("--verbose looks like a flag routr dispatch does not take; read as part of the brief");
  // Without a real brief on stdin, a flag-led invocation is refused instead of being assessed.
  const alone2 = JSON.parse(run(["subagent", "-Werror"]).out);
  expect(alone2.ok).toBe(false);
  expect(alone2.error).toContain("-Werror");
  expect(alone2).not.toHaveProperty("brief_chars");
  for (const cmd of ["dispatch", "subagent"]) {
    for (const args of [["--task-fil", "/tmp/x.md"], ["--json"], ["--unknown", "--also-unknown"], ["--task-fil=private-value"]]) {
      const result = run([cmd, ...args]), refused = JSON.parse(result.out);
      expect(result.code).toBe(0);
      expect(refused.ok).toBe(false);
      expect(refused.error).toContain(args[0].split("=")[0]);
      expect(refused.next).toEqual([{ kind: "do", why: expect.any(String), template: `routr ${cmd} --task-file <path>` }]);
      for (const field of ["level", "facts", "answers", "brief_sha", "brief_chars"]) expect(refused).not.toHaveProperty(field);
      expect(result.out).not.toContain("private-value");
    }
    const words = ["Explain", "--task-file", "handling"];
    const unquoted = JSON.parse(run([cmd, ...words]).out);
    expect(unquoted.ok).toBe(false);
    expect(unquoted.error).toContain("quote the whole inline brief");
    expect(unquoted.error).toContain("--task-file <path>");
    expect(JSON.parse(run([cmd, words.join(" ")]).out).brief_chars).toBe(words.join(" ").length);
  }
});

test("a folder inside routr's copy that cannot be read counts as the user's: the copy is left as it is", async () => {
  // An unreadable folder read as empty, and a reinstall moved the user's files aside.
  if (process.platform === "win32" || process.getuid?.() === 0) return; // no POSIX modes there; root reads anything
  const { installSkill, extraFiles } = await import("../../src/setup/skill-install.ts");
  const { chmodSync } = await import("node:fs");
  const home = scratch("unreadable"); mkdirSync(`${home}/.claude`);
  installSkill({ home });
  const dir = `${home}/.agents/skills/routr-orchestrate`, notes = `${dir}/private-notes`;
  mkdirSync(notes); writeFileSync(`${notes}/mine.txt`, "the user's"); chmodSync(notes, 0o300);
  try {
    expect(extraFiles(dir, "routr-orchestrate")).toEqual(["private-notes/(unreadable)"]);
    const again = installSkill({ home });
    expect(again.kept.find((k) => k.where === dir).why).toContain("has files routr didn't write (private-notes/(unreadable))");
  } finally { chmodSync(notes, 0o700); }
  expect(readFileSync(`${notes}/mine.txt`, "utf8")).toBe("the user's");    // still where the user put it
  expect(readdirSync(`${home}/.agents/skills`).filter((n) => n.includes("routr-old"))).toEqual([]);
});

test("a Cloudflare account ID in capitals is taken, and saved in lower case", () => {
  const home = scratch("key-upper"), env = cliEnv(home);
  const r = Bun.spawnSync(["bun", SCRIPT, "key", "set", "cloudflare", "--no-verify"], { env, stdin: Buffer.from("cf_test_0123456789abcdef\n0123456789ABCDEF0123456789ABCDEF\n") });
  expect(r.exitCode).toBe(0);
  expect(readFileSync(join(home, ".config/routr/env"), "utf8")).toContain("CLOUDFLARE_ACCOUNT_ID=0123456789abcdef0123456789abcdef\n");
});

test("a config file holding JSON null still answers the advice commands on the defaults (fail open)", () => {
  const home = scratch("nullcfg"); mkdirSync(join(home, ".config/routr"), { recursive: true });
  writeFileSync(join(home, ".config/routr/config.json"), "null");
  for (const args of [["dispatch", "fix the typo"], ["usage"]]) {
    const res = Bun.spawnSync([process.execPath, SCRIPT, ...args], { env: cliEnv(home, { PATH: home }) });
    expect(res.exitCode).toBe(0);
    expect(res.stderr.toString()).toBe("");
    expect(JSON.stringify(JSON.parse(res.stdout.toString()).warnings)).toContain("config unreadable");
  }
});

// Seen 2026-11-30: seven of eight fresh leads passed seconds where routr took milliseconds (60, 90, 110, 600, 1500,
// 1800, 3000, 3600), and one called `routr wait` 3,115 times in ten minutes. A timeout says its unit; a bare number says nothing
// about which was meant, so it is refused with both readings.
test("a timeout says its unit, and a number without one is refused with both ways to write it", () => {
  expect([milliseconds("90s"), milliseconds("2m"), milliseconds("250ms"), milliseconds("2h"), milliseconds("000110s"), milliseconds(" 50m ")]).toEqual([90000, 120000, 250, 7200000, 110000, 3000000]);
  expect([milliseconds("0", { zero: true }), milliseconds("0s", { zero: true }), milliseconds(0, { zero: true })]).toEqual([0, 0, 0]); // wait: look once and return
  for (const none of ["0", "0s", "0ms"]) expect(() => milliseconds(none)).toThrow("--timeout must be more than 0");
  for (const bare of ["110", "999", "1", "1000", "3000", "3600", "90000", "590000", "000110"]) expect(() => milliseconds(bare)).toThrow(`--timeout needs its unit: write ${Number(bare)}s for ${Number(bare)} seconds, or ${Number(bare)}ms for milliseconds`);
  expect(() => milliseconds(120000)).toThrow("--timeout needs its unit: write 120000s for 120000 seconds, or 120000ms for milliseconds");
  for (const bad of ["", "soon", "1.5", "1.5s", "-5", "-5s", "5 s", "5S", "5sec", "10d", "1e3", "+1000", "0x10", "s"]) expect(() => milliseconds(bad)).toThrow("--timeout takes a whole number with its unit: 250ms, 90s, 50m or 2h");
  // Every way a refusal says to write it is itself taken: a reading that would not fit is not offered, and a time too long says so.
  expect(() => milliseconds("9007199254740991")).toThrow("--timeout needs its unit: write 9007199254740991ms for milliseconds");
  expect(milliseconds("9007199254740991ms")).toBe(9007199254740991);
  for (const long of ["9007199254740992", "9007199254740992ms", "9007199254740991s", "9007199254740991m", "2501999793h"]) expect(() => milliseconds(long)).toThrow("--timeout is too long: write a shorter time");
  for (const bare of ["110", "3000", "9007199254740"]) { const said = (() => { try { milliseconds(bare); } catch (e) { return e.message; } })(); for (const form of said.match(/\d+m?s\b/g)) expect(milliseconds(form)).toBeGreaterThan(0); }
});
