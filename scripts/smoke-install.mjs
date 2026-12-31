// Run with a trusted prior release asset and SHA256SUMS. Only the local
// download server sees the candidate. Both installations use temporary homes.
import { removeWhenFree } from "./remove-when-free.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";

const win = process.platform === "win32", ext = win ? ".exe" : "";
const target = (win ? "windows" : process.platform) + "-" + process.arch;
const asset = "routr-" + target + ext;
const [folder, expected] = process.argv.slice(2);
assert(folder, "Pass a directory containing the prior release binary and SHA256SUMS");
if (expected) assert.equal(target, expected);
const previous = resolve(folder, asset);
const read = file => readFileSync(file, "utf8");
const digest = file => createHash("sha256").update(readFileSync(file)).digest("hex");
assert(read(join(folder, "SHA256SUMS")).split(/\r?\n/).includes(digest(previous) + "  " + asset));
const root = mkdtempSync(join(tmpdir(), "routr-install-"));
const source = join(root, "src"), candidate = join(root, asset);
const bin = join(root, "fixture"), system = win ? process.env.SystemRoot : "";
const path = win ? [join(system, "System32"), system, join(system, "System32", "WindowsPowerShell", "v1.0")] : ["/usr/bin", "/bin"];

async function run(cmd, options = {}, reject = false) {
  const child = Bun.spawn(cmd, { stdin: "ignore", stdout: "pipe", stderr: "pipe", ...options });
  const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  assert.equal(code !== 0, reject, cmd.join(" ") + " exited " + code + "\n" + out + err);
  return out + err;
}

async function build(entry, output) {
  await run([process.execPath, "build", "--compile", "--minify", "--target=bun-" + target,
    "--no-compile-autoload-dotenv", "--no-compile-autoload-bunfig", entry, "--outfile", output], { cwd: source });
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
  const env = {
    HOME: home, USERPROFILE: home, ROUTR_FIXTURE_HOME: home, PATH: [dir, bin, ...path].join(delimiter),
    TMP: home, TEMP: home, TMPDIR: home, ROUTR_NO_UPDATE: "1", ROUTR_NO_SETUP: "1",
    ROUTR_NO_REFRESH: "1", HYPHA_MODE: "off", DO_NOT_TRACK: "1",
    ...(win && { SystemRoot: system, WINDIR: system, ComSpec: join(system, "System32", "cmd.exe"),
      PATHEXT: ".COM;.EXE;.BAT;.CMD", APPDATA: join(home, "Roaming"), LOCALAPPDATA: join(home, "Local") }),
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
  assert.match(await cli(["--version"]), /0\.0\.0-dev/);
  for (const file of (await run(["git", "ls-files", "skills/routr", "skills/routr-orchestrate"], { cwd: source })).trim().split(/\r?\n/)) {
    assert.equal(read(join(home, ".agents", file)), read(join(source, file)), file);
  }
  const wired = read(settings);
  assert.equal(JSON.parse(wired).hooks.SessionStart.length, 2);
  // routr registers the path it runs from with links and short names resolved (macOS /var, Windows 8.3 names).
  assert.equal(JSON.parse(read(registry)).mcpServers.routr.command, realpathSync.native(binary));
  await install(candidate);
  assert.equal(read(settings), wired);
  for (const cmd of [["skill", "install"], ["setup", "--yes", "--json"], ["doctor", "--fix", "--yes", "--json"]]) {
    const result = JSON.parse(await cli(cmd));
    assert.equal(result.wiring.find(row => row.harness === "claude").state, "unchanged");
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
  assert.deepEqual(JSON.parse(read(registry)), neighbor);
  console.log(target, upgrade ? "upgrade" : "fresh install", "passed");
}

try {
  await run(["git", "-c", "core.autocrlf=false", "clone", "--no-local", "--depth", "1", "--single-branch", ".", source]);
  assert.equal(await run(["git", "rev-parse", "HEAD"], { cwd: source }), await run(["git", "rev-parse", "HEAD"]));
  await build("src/routr.ts", candidate);
  mkdirSync(bin);
  await build("scripts/fixtures/install-claude.mjs", join(bin, "claude" + ext));
  await walk(false);
  await walk(true);
} finally {
  const waited = await removeWhenFree(root);
  console.log(target, "temporary folder removed after", waited.toFixed(1), "seconds");
}
