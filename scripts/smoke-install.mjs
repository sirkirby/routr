// Run with a trusted prior release asset and SHA256SUMS. Only the local
// download server sees the candidate. Both installations use temporary homes.
// The candidate is built the way a release is: stamped with a version and compiled with it. 1.0.0 and 1.0.1 took
// themselves for development builds only once stamped, which no run of an unstamped candidate could show.
// With `--update` as a third argument the walk also asks GitHub: the prior release must say it can update, and a
// candidate stamped as an old version must replace itself with the latest release.
import { removeWhenFree } from "./remove-when-free.mjs";
import { newer } from "../src/platform/version.ts";
import { RELEASE_LIST } from "../src/setup/update.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";

const win = process.platform === "win32", ext = win ? ".exe" : "";
const target = (win ? "windows" : process.platform) + "-" + process.arch;
const asset = "routr-" + target + ext;
const [folder, expected, flag] = process.argv.slice(2);
assert(!flag || flag === "--update", "The third argument can only be --update");
const STAMP = "99.0.0", OLD = "0.0.1"; // no release carries either
// Installed harness CLIs to register with, in place of the stand-in's own answers and of no Codex at all. The
// stand-ins answer the sign-in question and pass on only what registration uses, so no account is asked anything.
const installed = name => {
  const file = process.env[name] && resolve(process.env[name]);
  if (!file) return null;
  assert(existsSync(file), name + " names no file: " + file);
  const script = realpathSync.native(file), node = Bun.which("node");
  if (!script.endsWith(".js")) return [script];
  assert(node, name + " names a script, and no node is on PATH to run it");
  return [node, script];
};
const claude = installed("ROUTR_SMOKE_CLAUDE"), codex = installed("ROUTR_SMOKE_CODEX");
let harnesses = "the stand-in Claude CLI";
assert(folder, "Pass a directory containing the prior release binary and SHA256SUMS");
if (expected) assert.equal(target, expected);
const previous = resolve(folder, asset);
const read = file => readFileSync(file, "utf8");
const digest = file => createHash("sha256").update(readFileSync(file)).digest("hex");
assert(read(join(folder, "SHA256SUMS")).split(/\r?\n/).includes(digest(previous) + "  " + asset));
// With the stand-in the temporary folder keeps its unresolved name (macOS /var, Windows 8.3 names), which routr has
// to resolve itself. A real harness names its files by their resolved paths, so that run starts from one.
const made = mkdtempSync(join(tmpdir(), "routr-install-"));
const root = claude || codex ? realpathSync.native(made) : made;
const source = join(root, "src"), candidate = join(root, asset), older = join(root, "old-" + asset);
const bin = join(root, "fixture"), system = win ? process.env.SystemRoot : "";
// Windows PowerShell keeps a cache of its analysis of the machine's modules, under the person's LOCALAPPDATA or
// where PSModuleAnalysisCachePath says, and without one it analyses modules again while it looks up commands. In
// this walk's empty homes it found none, at every start of the installer. The walk gives it a copy, in its own
// folder, so PowerShell's own cache is read and never written.
const hostCache = win && (process.env.PSModuleAnalysisCachePath
  || (process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Microsoft", "Windows", "PowerShell", "ModuleAnalysisCache")));
let moduleCache = "";
// A cache that is missing or cannot be read costs only the time.
if (hostCache) try { copyFileSync(hostCache, join(root, "powershell-module-cache")); moduleCache = join(root, "powershell-module-cache"); } catch {}
const path = win ? [join(system, "System32"), system, join(system, "System32", "WindowsPowerShell", "v1.0")] : ["/usr/bin", "/bin"];

async function run(cmd, options = {}, reject = false) {
  const child = Bun.spawn(cmd, { stdin: "ignore", stdout: "pipe", stderr: "pipe", ...options });
  const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  assert.equal(code !== 0, reject, cmd.join(" ") + " exited " + code + (child.signalCode ? " (" + child.signalCode + (options.timeout ? ", its time limit" : "") + ")" : "") + "\n" + out + err);
  return out + err;
}

// `version` as the release workflow gives it: stamped into the source, then defined for the compiler.
async function build(entry, output, version) {
  if (version) await run([process.execPath, "scripts/stamp-version.mjs", version], { cwd: source });
  await run([process.execPath, "build", "--compile", "--minify", "--target=bun-" + target,
    "--no-compile-autoload-dotenv", "--no-compile-autoload-bunfig",
    ...(version ? ["--define", "ROUTR_BUILD_VERSION=" + JSON.stringify(version)] : []), entry, "--outfile", output], { cwd: source });
}

async function walk(upgrade) {
  const home = join(root, upgrade ? "upgrade home" : "new home");
  const dir = join(home, ".local", "bin"), binary = join(dir, "routr" + ext);
  const skills = join(home, ".agents", "skills"), guide = join(skills, "routr", "SKILL.md");
  const settings = join(home, ".claude", "settings.json"), registry = join(home, ".claude.json");
  mkdirSync(join(home, ".claude"), { recursive: true, mode: 0o700 });
  const original = { hooks: { SessionStart: [{ hooks: [{ type: "command", command: "neighbor" }] }] } };
  const neighbor = { mcpServers: { neighbor: { command: "other" } } };
  const write = (file, data) => writeFileSync(file, JSON.stringify(data), { mode: 0o600 });
  write(registry, neighbor);
  write(settings, original);
  // Codex's own settings with an entry of the person's: Codex writes this file itself, so it is read for what it
  // holds, not compared byte for byte.
  const config = join(home, ".codex", "config.toml");
  const holds = (...parts) => parts.every(part => read(config).includes(part));
  if (codex) {
    mkdirSync(join(home, ".codex"), { mode: 0o700 });
    writeFileSync(config, '[mcp_servers.neighbor]\ncommand = "other"\n', { mode: 0o600 });
  }
  const env = {
    HOME: home, USERPROFILE: home, ROUTR_FIXTURE_HOME: home, PATH: [dir, bin, ...path].join(delimiter),
    TMP: home, TEMP: home, TMPDIR: home, ROUTR_NO_UPDATE: "1", ROUTR_NO_SETUP: "1",
    ROUTR_NO_REFRESH: "1", HYPHA_MODE: "off", DO_NOT_TRACK: "1",
    // The real Claude Code, when the walk is given one: it stays signed out, updates nothing and sends nothing extra.
    ...(claude && { ROUTR_FIXTURE_REAL_CLAUDE: JSON.stringify(claude), DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" }),
    // Codex on Windows takes its home from the person's profile, whatever HOME and USERPROFILE say: only CODEX_HOME
    // keeps it in this walk's home.
    ...(codex && { ROUTR_FIXTURE_REAL_CODEX: JSON.stringify(codex), CODEX_HOME: join(home, ".codex") }),
    ...(win && { SystemRoot: system, WINDIR: system, ComSpec: join(system, "System32", "cmd.exe"),
      PATHEXT: ".COM;.EXE;.BAT;.CMD", APPDATA: join(home, "Roaming"), LOCALAPPDATA: join(home, "Local"),
      ...(moduleCache && { PSModuleAnalysisCachePath: moduleCache }) }),
  };
  const options = { cwd: home, env };
  const cli = (args, reject) => run([binary, ...args], options, reject);
  const installer = win ? ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", join(source, "install.ps1")]
    : ["/bin/sh", join(source, "install.sh")];
  async function install(file, corrupt = false) {
    const hash = digest(file);
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
      const name = new URL(request.url).pathname;
      if (name === "/" + asset) return new Response(Bun.file(file));
      if (name === "/SHA256SUMS") return new Response((corrupt ? "0".repeat(64) : hash) + "  " + asset + "\n");
      return new Response(null, { status: 404 });
    } });
    try {
      const result = await run(installer, { cwd: home, env: { ...env, ROUTR_DOWNLOAD_BASE: server.url.origin } }, corrupt);
      if (corrupt) return assert.match(result, /checksum mismatch/i);
      assert.equal(digest(binary), hash);
      assert.equal(Bun.which("routr", { PATH: env.PATH, cwd: home }), binary);
    } finally {
      server.stop(true);
    }
  }
  const extra = join(skills, "routr", "personal.md");
  if (upgrade) {
    await install(previous);
    const version = (await cli(["--version"])).trim();
    assert.match(version, /\d+\.\d+\.\d+/);
    assert(!version.includes("0.0.0-dev"));
    console.log(target, "previous", version);
    const old = read(guide);
    await install(candidate, true);
    assert.equal(digest(binary), digest(previous));
    assert.equal(read(guide), old);
    // An unknown file protects the whole skill folder during a refresh.
    writeFileSync(extra, "keep");
    writeFileSync(guide, old + "\nlocal edit\n");
    await install(candidate);
    assert.equal(read(extra), "keep");
    assert.equal(read(guide), old + "\nlocal edit\n");
    rmSync(extra);
  }
  await install(candidate);
  assert.equal((await cli(["--version"])).trim(), STAMP);
  // A release does not take itself for a development build, which no release replaces: here only the variable
  // this walk sets keeps automatic updates off.
  assert.deepEqual(JSON.parse(await cli(["doctor", "--json"])).auto_update.why_off, "ROUTR_NO_UPDATE is set");
  for (const file of (await run(["git", "ls-files", "skills/routr", "skills/routr-orchestrate"], { cwd: source })).trim().split(/\r?\n/)) {
    assert.equal(read(join(home, ".agents", file)), read(join(source, file)), file);
  }
  const wired = read(settings);
  assert.equal(JSON.parse(wired).hooks.SessionStart.length, 2);
  // routr registers the path it runs from with links and short names resolved (macOS /var, Windows 8.3 names).
  assert.equal(JSON.parse(read(registry)).mcpServers.routr.command, realpathSync.native(binary));
  // The settings files Codex says it loads, asked the way routr asks: what routr's check compares with.
  const layers = async () => {
    const child = Bun.spawn([join(bin, "codex" + ext), "app-server", "--stdio"], { ...options, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
    child.stdin.write([{ id: 1, method: "initialize", params: { clientInfo: { name: "walk", version: "0" } } }, { method: "initialized", params: {} },
      { id: 2, method: "config/read", params: { includeLayers: true } }].map(o => JSON.stringify(o)).join("\n") + "\n");
    child.stdin.flush();
    const stop = setTimeout(() => { child.stdin.end(); child.kill(); }, 10000);
    let out = "";
    for await (const chunk of child.stdout) { out += new TextDecoder().decode(chunk); if (/"id":\s*2[,}][^\n]*\n/.test(out)) break; }
    clearTimeout(stop);
    // Its input ended, the app server leaves by itself: killing the stand-in would leave the real one behind on Windows.
    child.stdin.end();
    const late = setTimeout(() => child.kill(), 5000);
    await child.exited;
    clearTimeout(late);
    const answer = out.split("\n").map(line => { try { return JSON.parse(line); } catch { return null; } }).find(item => item?.id === 2);
    return JSON.stringify(answer?.result?.layers?.map(layer => layer.name) ?? out.slice(0, 2000));
  };
  // When Codex's registration is missing, routr's own answer says which of its checks stopped it.
  if (codex && !holds("mcp_servers.routr", "codex-mcp", "codex-hook", "mcp_servers.neighbor")) {
    const row = JSON.parse(await cli(["skill", "install"])).wiring.find(row => row.harness === "codex");
    assert.fail("Codex's settings after install:\n" + read(config) + "\nroutr says: " + JSON.stringify(row)
      + "\nthe walk's home: " + home + " (resolved: " + realpathSync.native(home) + ")\nCodex names its settings files: " + await layers());
  }
  const wiredCodex = codex && read(config);
  // The entry names the binary that runs, however Codex quotes it (TOML doubles a backslash in a basic string).
  if (codex) assert(wiredCodex.replaceAll("\\\\", "\\").includes(realpathSync.native(binary)), "Codex's settings do not name " + binary + ":\n" + wiredCodex);
  await install(candidate);
  assert.equal(read(settings), wired);
  for (const cmd of [["skill", "install"], ["setup", "--yes", "--json"], ["doctor", "--fix", "--yes", "--json"]]) {
    const result = JSON.parse(await cli(cmd));
    assert.equal(result.wiring.find(row => row.harness === "claude").state, "unchanged");
    // Codex asks its person to review new hooks, which nobody does here. The row has to say exactly that, which it
    // can only after Codex listed the hooks and their review state: a Codex that stopped answering reads otherwise.
    if (codex) {
      const row = result.wiring.find(row => row.harness === "codex");
      assert.equal(read(config), wiredCodex, cmd.join(" ") + " changed Codex's settings: " + JSON.stringify(row));
      assert.deepEqual([row.state, row.hook_trust, row.hooks_waiting?.length > 0], ["needs_you", "not_allowed", true], cmd.join(" ") + ": " + JSON.stringify(row));
    }
  }
  assert.equal(JSON.parse(await cli(["dispatch", "Check the fixture README for a typo"])).mode, "dispatch");
  writeFileSync(settings, "{");
  assert.equal(JSON.parse(await cli(["skill", "install"])).wiring.find(row => row.harness === "claude").state, "needs_you");
  await cli(["uninstall", "--yes"], true);
  assert(existsSync(binary));
  assert.equal(read(settings), "{");
  writeFileSync(settings, wired);
  const preview = JSON.parse(await cli(["uninstall", "--dry-run", "--json"]));
  assert(preview.would_remove.some(entry => entry.includes("claude hooks")));
  if (codex) assert(preview.would_remove.some(entry => entry.includes("codex")), JSON.stringify(preview.would_remove));
  assert.equal(read(settings), wired);
  writeFileSync(extra, "keep");
  await cli(["uninstall", "--yes"]);
  // Windows moves the running binary aside and removes it after exit.
  // The temporary home cleanup must not do the uninstaller's work for it.
  const executables = win ? [binary, binary + ".old"] : [binary];
  for (let i = 0; i < 100 && executables.some(existsSync); i++) await Bun.sleep(100);
  for (const file of executables) assert(!existsSync(file), "uninstall left " + file);
  assert(!existsSync(guide) && !existsSync(join(skills, "routr-orchestrate", "SKILL.md")));
  assert.equal(read(extra), "keep");
  assert.deepEqual(JSON.parse(read(settings)), original);
  // The real Claude Code keeps values of its own in this file: only the servers are compared then.
  if (claude) assert.deepEqual(JSON.parse(read(registry)).mcpServers, neighbor.mcpServers);
  else assert.deepEqual(JSON.parse(read(registry)), neighbor);
  if (codex) assert(holds("mcp_servers.neighbor", '"other"') && !/mcp_servers\.routr|codex-mcp|codex-hook/.test(read(config)), "Codex's settings after removal:\n" + read(config));
  console.log(target, upgrade ? "upgrade" : "fresh install", "passed with", harnesses);
}

// Updates as a person's routr does, over the network. The prior release, which the workflow takes as the latest
// one, must count itself as a release and answer that it can update. A candidate stamped as an old version must
// become the latest release by its own `routr update`: it reads the list of releases the site publishes and
// downloads from GitHub, on the stable channel and on the beta channel. The workflow names GitHub's latest stable
// release (ROUTR_SMOKE_LATEST) and, after a release, the release just published (ROUTR_SMOKE_RELEASE): a list that
// does not show it, or that is behind GitHub's latest release or ahead of it, fails here.
async function updates() {
  const home = join(root, "update home"), dir = join(home, ".local", "bin"), binary = join(dir, "routr" + ext);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // ROUTR_NO_UPDATE keeps the daily job from starting beside the commands below; `routr update` itself still runs.
  const env = { HOME: home, USERPROFILE: home, PATH: [dir, ...path].join(delimiter), TMP: home, TEMP: home, TMPDIR: home,
    ROUTR_NO_UPDATE: "1", ROUTR_NO_SETUP: "1", ROUTR_NO_REFRESH: "1", HYPHA_MODE: "off", DO_NOT_TRACK: "1",
    ...(win && { SystemRoot: system, WINDIR: system, ComSpec: join(system, "System32", "cmd.exe"),
      PATHEXT: ".COM;.EXE;.BAT;.CMD", APPDATA: join(home, "Roaming"), LOCALAPPDATA: join(home, "Local") }) };
  const version = async () => (await run([binary, "--version"], { cwd: home, env })).trim();
  const json = async (args) => JSON.parse(await run([binary, ...args], { cwd: home, env }));
  // Releases up to 1.0.2 ask GitHub's API which release is newest, and GitHub allows one address sixty such
  // requests an hour without an account; runners share addresses. What an address has left is free to ask. With too
  // few left, such a release would be refused whatever routr does, so its own check is left out here, with a
  // warning. Decided only before asking: once it has asked, a refusal is a failure. The candidate asks no API.
  const unasked = async () => {
    let core;
    try {
      const answer = await fetch("https://api.github.com/rate_limit", { headers: { "user-agent": "routr-install-walk" }, signal: AbortSignal.timeout(15000) });
      if (!answer.ok) return false;
      core = (await answer.json())?.resources?.core;
    } catch { return false; }
    // One request is the prior release's own; the rest of the five is room for what others at the address ask.
    if (!Number.isInteger(core?.remaining) || core.remaining < 0 || core.remaining >= 5) return false;
    const back = typeof core.reset === "number" ? new Date(core.reset * 1000) : null;
    const line = target + ": this address has " + core.remaining + " of GitHub's unsigned requests left"
      + (back && Number.isFinite(back.getTime()) ? " until " + back.toISOString().slice(11, 16) + " UTC" : "") + ", too few to ask: the prior release's own check was left out here";
    console.log(process.env.GITHUB_ACTIONS ? "::warning title=GitHub's API was not asked::" + line : line);
    return true;
  };
  // One answer from `routr update`, with its exit status. Asked again only while nothing was replaced and the
  // failure is the network's: a refused or timed-out request, or a download that failed or stalled.
  const ask = async (args) => {
    for (let i = 0; ; i++) {
      const child = Bun.spawn([binary, ...args], { cwd: home, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
      const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
      const result = { ...JSON.parse(out), code };
      const busy = /GitHub answered|routr\.build answered|timed out|timeout|download of .* failed|stalled/i.test(String(result.error));
      if (result.ok || result.updated || !busy || i === 5) return result;
      console.log(target, "no answer (" + result.error + "), asking again in 30 seconds");
      await Bun.sleep(30000);
    }
  };
  const place = (file) => writeFileSync(binary, readFileSync(file), { mode: 0o755 });
  place(previous);
  const released = await version();
  // After a release the workflow names the tag it fetched: the binary must be that release.
  if (process.env.ROUTR_SMOKE_RELEASE) assert.equal("v" + released, process.env.ROUTR_SMOKE_RELEASE);
  // A release that takes itself for a source checkout or a development build says so here, as the candidate would.
  assert.equal((await json(["doctor", "--json"])).auto_update.why_off, "ROUTR_NO_UPDATE is set", "the release " + released + " does not count itself as one");
  // Only a release up to 1.0.2 asks the API, so only for one is the allowance a reason to leave its check out.
  if (newer(released, "1.0.2") || !(await unasked())) {
    const look = await ask(["update", "--check"]);
    assert.deepEqual([look.ok, look.code, look.current], [true, 0, released], JSON.stringify(look));
    // It compared itself with the latest stable release: a newer one has to be offered. One that is not newer needs
    // nothing (the release itself, or a pre-release ahead of it, which stays where it is), whatever the note says.
    if (newer(look.latest, released)) assert.equal(look.available, true, "the release " + released + " is not offered " + look.latest + ": " + look.note);
    console.log(target, "release", released, "answers:", look.note);
  }
  // The candidate, stamped as an old version, on a channel: it must update itself, and be what it says it became.
  const arrive = async (channel) => {
    const settings = join(home, ".config", "routr");
    mkdirSync(settings, { recursive: true });
    writeFileSync(join(settings, "config.json"), JSON.stringify({ update_channel: channel }));
    place(older);
    assert.equal(await version(), OLD);
    const moved = await ask(["update"]);
    assert.deepEqual([moved.ok, moved.code, moved.updated, moved.channel], [true, 0, true, channel === "beta" ? "beta" : undefined], JSON.stringify(moved));
    assert.equal(await version(), moved.latest);
    if (moved.latest === released) assert.equal(digest(binary), digest(previous));
    console.log(target, "a candidate stamped", OLD, "updated itself to", moved.latest, "on the", channel, "channel");
    return moved.latest;
  };
  // After a release the site is rebuilt with that release on its list while this runs, and this machine can be
  // served a copy from before. Waited for here, where the candidate asks from, until the list names the release:
  // eleven minutes at most, for a deploy and for the ten minutes a copy may be kept (on 2027-01-02 a deploy
  // replaced a kept copy at once, twice). One that is not on the list by then fails.
  const tag = process.env.ROUTR_SMOKE_RELEASE, until = Date.now() + 11 * 60000;
  for (let seen = false; tag && !seen;) {
    try {
      const answer = await fetch(RELEASE_LIST, { signal: AbortSignal.timeout(15000) });
      if (answer.ok) seen = (await answer.json()).releases.some(entry => entry.tag_name === tag);
    } catch {}
    if (seen) break;
    assert(Date.now() < until, "routr.build does not list " + tag + " after eleven minutes: the site was not rebuilt after the release, or the release is incomplete");
    await Bun.sleep(10000);
  }
  // On stable the candidate arrives at a stable release, and at exactly the one GitHub calls latest where the
  // workflow names it: the list is neither behind GitHub nor ahead of it. A run by hand names none, so a prior
  // release that is not the latest is no failure there.
  const latest = process.env.ROUTR_SMOKE_LATEST?.replace(/^v/, "");
  const stable = await arrive("stable");
  assert(!stable.includes("-"), "the stable channel gave the pre-release " + stable);
  if (latest) assert.equal(stable, latest, "the candidate arrived at " + stable + " and GitHub's latest stable release is " + latest + ": the published list and GitHub differ");
  // A stable release just published is what stable gives: one GitHub holds as a pre-release would pass the line above.
  if (tag && !released.includes("-")) assert.equal(stable, released, "the candidate arrived at " + stable + " on the stable channel and the release just published is " + released);
  // On beta it arrives at a beta or release candidate when one is newer, never at an alpha and never at less than
  // stable gives; after a beta or release candidate was published, at exactly that one.
  const beta = await arrive("beta");
  assert(!beta.includes("-alpha."), "the beta channel gave the alpha " + beta);
  assert(!newer(stable, beta), "the beta channel gave " + beta + ", older than the stable channel's " + stable);
  if (tag && /-(beta|rc)\./.test(released)) assert.equal(beta, released, "the candidate arrived at " + beta + " on the beta channel and the release just published is " + released);
}

try {
  await run(["git", "-c", "core.autocrlf=false", "clone", "--no-local", "--depth", "1", "--single-branch", ".", source]);
  assert.equal(await run(["git", "rev-parse", "HEAD"], { cwd: source }), await run(["git", "rev-parse", "HEAD"]));
  mkdirSync(bin);
  await build("scripts/fixtures/install-claude.mjs", join(bin, "claude" + ext));
  if (codex) await build("scripts/fixtures/install-codex.mjs", join(bin, "codex" + ext));
  // A version, asked in a folder of this walk's with the same switches as the walk, and not waited on for long.
  const asked = join(root, "version home");
  mkdirSync(asked);
  const says = async cmd => {
    const out = await run([...cmd, "--version"], { cwd: asked, timeout: 60000, env: { HOME: asked, USERPROFILE: asked, CODEX_HOME: asked, TMP: asked, TEMP: asked, TMPDIR: asked,
      PATH: path.join(delimiter), DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DO_NOT_TRACK: "1",
      ...(win && { SystemRoot: system, APPDATA: join(asked, "Roaming"), LOCALAPPDATA: join(asked, "Local") }) } });
    const line = out.split(/\r?\n/).find(line => /\d+\.\d+\.\d+/.test(line) && !/warning/i.test(line));
    assert(line, cmd.join(" ") + " --version named no version:\n" + out);
    return line;
  };
  if (claude) harnesses = await says(claude);
  if (codex) harnesses += " and " + await says(codex);
  if (flag) await build("src/routr.ts", older, OLD);
  // Last, so the skills in the clone carry the candidate's version for the comparison in the walk.
  await build("src/routr.ts", candidate, STAMP);
  await walk(false);
  await walk(true);
  if (flag) await updates();
} catch (error) {
  // A folder still held open must not replace the failure that matters: say the failure first.
  console.error(error);
  process.exitCode = 1;
} finally {
  const waited = await removeWhenFree(root);
  console.log(target, "temporary folder removed after", waited.toFixed(1), "seconds");
}
