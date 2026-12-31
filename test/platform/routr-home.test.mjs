// ROUTR_HOME: routr's own folders under a folder the person names, and nothing else of the home folder's.
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { COMMANDS } from "../../src/cli/command-table.ts";
import { CACHE_DIR, CONFIG_DIR, DATA_DIR, ownRoot, ROUTR_HOME_PROBLEM, routrHomeDir, routrHomeProblem, routrHomeSet, STATE_DIR, BINARY_LOCK, UPDATE_LOCK, UPDATE_STAMP, WORKTREES_DIR } from "../../src/platform/state-files.ts";
import { newRecord, recordStore } from "../../src/workers/worker-record.ts";
import { savedOwnFoldersUnusable, configLocations, FORWARDED, harnessEnv, paneEnv, savedConfigLocations, terminalEnv, workerEnv } from "../../src/platform/worker-env.ts";
import { splitArgs } from "../../src/platform/herdr.ts";
import { warningCode } from "../../src/cli/warnings.ts";
import { uninstall } from "../../src/setup/uninstall.ts";
import { cliEnv, mark, markArgs, row, scratch, SCRIPT } from "../helpers.mjs";

const run = (args, env, cwd) => { const r = Bun.spawnSync([process.execPath, SCRIPT, ...args], { env, cwd }); return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() }; };
// Every file under a folder, as paths from it.
// Bun keeps a cache of its own under the home folder it is run with: not routr's, and not counted.
const files = (dir, at = "") => (existsSync(join(dir, at)) ? readdirSync(join(dir, at), { withFileTypes: true }).filter((e) => at || !["Library", ".bun", ".cache"].includes(e.name) || e.name === ".cache" && existsSync(join(dir, ".cache/routr")))
  .flatMap((e) => (e.isDirectory() ? files(dir, join(at, e.name)) : [join(at, e.name)])) : []).sort();
// The same, each with what it holds: a file changed in place is seen.
const contents = (dir) => Object.fromEntries(files(dir).map((f) => [f, readFileSync(join(dir, f), "utf8")]));
const withEnv = (value, fn) => {
  const before = process.env.ROUTR_HOME;
  if (value === undefined) delete process.env.ROUTR_HOME; else process.env.ROUTR_HOME = value;
  try { return fn(); } finally { if (before === undefined) delete process.env.ROUTR_HOME; else process.env.ROUTR_HOME = before; }
};

test("ROUTR_HOME stands in for the home folder for routr's four folders, unset or empty it is the home folder, and anything but a full path is no folder", () => {
  const own = resolve(scratch("own")), h = resolve(scratch("h"));
  withEnv(own, () => {
    expect([CONFIG_DIR(), DATA_DIR(), STATE_DIR(), CACHE_DIR(), WORKTREES_DIR()]).toEqual([join(own, ".config/routr"), join(own, ".local/share/routr"), join(own, ".local/state/routr"), join(own, ".cache/routr"), join(own, ".local/share/routr", "worktrees")]);
    // A caller that names the home folder still gets routr's own under ROUTR_HOME.
    expect([CONFIG_DIR(h), STATE_DIR(h), ownRoot(h)]).toEqual([join(own, ".config/routr"), join(own, ".local/state/routr"), own]);
    // The daily job's stamp and lock are each setup's own; the binary's lock is the home folder's, as the binary is every setup's.
    expect([UPDATE_STAMP(), UPDATE_LOCK(), BINARY_LOCK()]).toEqual([join(own, ".cache/routr", "update-check"), join(own, ".cache/routr", "update.lock"), join(process.env.HOME, ".cache/routr", "binary.lock")]);
  });
  for (const unset of [undefined, ""]) withEnv(unset, () => {
    expect([CONFIG_DIR(h), DATA_DIR(h), STATE_DIR(h), CACHE_DIR(h)]).toEqual([join(h, ".config/routr"), join(h, ".local/share/routr"), join(h, ".local/state/routr"), join(h, ".cache/routr")]);
    expect(routrHomeProblem()).toBeNull();
  });
  for (const bad of ["scratch", "./x", "~/routr-test", " ", "/x\ny", "/".padEnd(4098, "a"), "/a/../b", `${own}${sep}x${sep}..`]) {
    expect(routrHomeProblem({ ROUTR_HOME: bad })).toBe(ROUTR_HOME_PROBLEM);
    withEnv(bad, () => { for (const dir of [CONFIG_DIR, DATA_DIR, STATE_DIR, CACHE_DIR]) expect(() => dir(h)).toThrow(ROUTR_HOME_PROBLEM); });
  }
  expect(routrHomeProblem({ ROUTR_HOME: own })).toBeNull();
  // A name that only looks like `..`, and a `.`, change nothing.
  expect([routrHomeDir("/a/..b/c", { platform: "linux" }), routrHomeDir("/a/./b/", { platform: "linux" })]).toEqual(["/a/..b/c", "/a/b"]);
  // On Windows a full path names its drive or its whole share: one without is a folder on whichever drive the process
  // is on, which a worker started elsewhere would read as another.
  const win = (v) => routrHomeDir(v, { platform: "win32" });
  expect([win("C:\\routr\\test"), win("d:/routr"), win("\\\\server\\share\\routr")]).toEqual(["C:\\routr\\test", "d:\\routr", "\\\\server\\share\\routr"]);
  for (const bad of ["\\routr", "/routr", "D:routr", "\\\\server", "C:\\a\\..\\b", "C:/a/../b", "routr", "\\\\?\\UNC\\server", "\\\\?\\C:\\routr", "\\\\.\\pipe\\fixture", "//./pipe/x"]) expect([bad, win(bad)]).toEqual([bad, null]);
  // The variable is found by its name in any case there, as Windows' environment is; elsewhere only as written.
  expect([routrHomeProblem({ Routr_Home: "x" }, "win32"), routrHomeSet({ routr_home: "C:\\r" }, "win32"), routrHomeProblem({ Routr_Home: "x" }, "linux"), routrHomeSet({ routr_home: "/r" }, "linux")]).toEqual([ROUTR_HOME_PROBLEM, true, null, false]);
});

test("with ROUTR_HOME set, commands read and write routr's folders there and leave the home folder's alone", () => {
  const home = scratch("home"), own = scratch("routr-home"), bin = join(home, "bin"), work = scratch("work");
  mkdirSync(bin, { recursive: true });
  // The home folder has settings of its own, which a command under ROUTR_HOME must not read or change.
  mkdirSync(join(home, ".config/routr"), { recursive: true });
  writeFileSync(join(home, ".config/routr/config.json"), JSON.stringify({ subscriptions: { claude: { hardest_work: "basic", reserve: 0.5 } } }));
  // Each has a ledger with one judged run, on a project of its own name.
  for (const [dir, project] of [[home, "home-project"], [own, "own-project"]]) { mkdirSync(join(dir, ".local/share/routr"), { recursive: true }); writeFileSync(join(dir, ".local/share/routr/ledger.jsonl"), JSON.stringify(row({ project })) + "\n" + JSON.stringify(row({ id: "abc12346", project: "other" })) + "\n"); }
  const before = contents(home), env = cliEnv(home, { PATH: bin, ROUTR_HOME: own, HERDR_ENV: "", HC_TERMINAL_ID: "" });
  const doctor = JSON.parse(run(["doctor", "--json"], env, work).out);
  expect(doctor.config).toMatchObject({ path: join(resolve(own), ".config/routr/config.json"), exists: false });
  // assess reads the ledger under ROUTR_HOME, and a command that writes settings writes them there.
  const assessed = run(["assess"], env, work);
  expect([assessed.code, assessed.out.includes("own-project"), assessed.out.includes("home-project")]).toEqual([0, true, false]);
  expect(JSON.parse(run(["dispatch", "Fix the parser's handling of an empty line"], env, work).out).warnings.join(" ")).toContain(`no config at ${join(resolve(own), ".config/routr/config.json")}`);
  expect(JSON.parse(run(["workers"], env, work).out)).toMatchObject({ ok: true, workers: [] });
  expect(JSON.parse(run(["telemetry", "off"], env, work).out)).toMatchObject({ ok: true, config: join(resolve(own), ".config/routr/config.json") });
  expect(files(own)).toEqual([join(".config/routr", "config.json"), join(".local/share/routr", "ledger.jsonl"), join(".local/share/routr", "telemetry.json")].sort());
  // Nothing of the home folder's changed, and nothing was written beside the command.
  expect(contents(home)).toEqual(before);
  // A worker recorded under one set of folders is no worker under another, or under the home folder.
  const store = recordStore(join(resolve(own), ".local/state/routr")), dir = store.runDir("w1");
  mkdirSync(dir, { recursive: true }); store.write(dir, newRecord({ name: "w1", kind: "claude", model: "m", cwd: work }, { backend: "headless" }));
  expect(JSON.parse(run(["workers"], env, work).out).workers.map((w) => w.name)).toEqual(["w1"]);
  for (const other of [{ ROUTR_HOME: scratch("other-root") }, { ROUTR_HOME: "" }]) {
    const elsewhere = { ...env, ...other };
    expect(JSON.parse(run(["workers"], elsewhere, work).out).workers).toEqual([]);
    for (const args of [["wait", "--name", "w1", "--timeout", "0"], ["send", "--name", "w1", "--kind", "other", "--task", "x"], ["stop", "--name", "w1"]]) expect([args[0], JSON.parse(run(args, elsewhere, work).out).error]).toEqual([args[0], "no worker named w1; routr workers lists them"]);
    expect(JSON.parse(run(["cleanup", "--worker", "w1"], elsewhere, work).out).state).toBe("absent");
  }
  expect(existsSync(join(dir, "worker.json"))).toBe(true);
  rmSync(dir, { recursive: true });
  expect(files(work)).toEqual([]);
  // The same commands without it use the home folder, where the settings are found.
  const plain = JSON.parse(run(["doctor", "--json"], cliEnv(home, { PATH: bin, ROUTR_HOME: "", HERDR_ENV: "", HC_TERMINAL_ID: "" }), work).out);
  expect(plain.config).toMatchObject({ path: join(home, ".config/routr/config.json"), exists: true });
  const plainAssess = run(["assess"], cliEnv(home, { PATH: bin, ROUTR_HOME: "" }), work).out;
  expect([plainAssess.includes("own-project"), plainAssess.includes("home-project")]).toEqual([false, true]);
}, 120_000);

test("a ROUTR_HOME that is not a full path stops every command before it reads or writes anything; help still prints, and the statusline and a harness's team endpoints say nothing", () => {
  const home = scratch("home-bad"), work = scratch("work-bad"), env = cliEnv(home, { PATH: join(home, "bin"), ROUTR_HOME: "routr-test", HERDR_ENV: "", HC_TERMINAL_ID: "" });
  for (const name of Object.keys(COMMANDS).filter((n) => n !== "statusline")) {
    const r = run([name], env, work);
    expect([name, r.code, r.out, r.err.trim()]).toEqual([name, 2, "", `routr: ${ROUTR_HOME_PROBLEM}`]);
  }
  expect(run(["--version"], env, work)).toMatchObject({ code: 2, out: "" });
  // With global flags first, and for a full path the file system would read as another folder: a link, then `..`.
  for (const args of [["--config", join(home, "c.json"), "doctor"], ["--headroom", "claude=0.5", "dispatch", "x"]]) expect([args[0], run(args, env, work)]).toEqual([args[0], { code: 2, out: "", err: `routr: ${ROUTR_HOME_PROBLEM}\n` }]);
  const alt = scratch("alt-root"); mkdirSync(join(alt, "nested"));
  if (process.platform !== "win32") {
    symlinkSync(join(alt, "nested"), join(home, "jump"));
    expect(run(["dash", "--no-open"], { ...env, ROUTR_HOME: join(home, "jump") + "/.." }, work)).toEqual({ code: 2, out: "", err: `routr: ${ROUTR_HOME_PROBLEM}\n` });
    expect([files(alt), files(home).filter((f) => !f.startsWith("jump"))]).toEqual([[], []]);
    rmSync(join(home, "jump"));
  }
  // A terminal worker's runner is the one form that runs: its environment is the core's, not its lead's, and it finds
  // its record by the path it is given. Here there is none, and it says so itself.
  const runner = run(["workers", "--run", join(alt, "nested"), "--id", "0".repeat(32)], env, work);
  expect([runner.code, runner.out, runner.err]).toEqual([2, "", expect.stringContaining("does not hold the terminal worker launch started")]);
  // Only that whole form: any other line with its words in it is refused as every command is.
  for (const args of [["workers", "--run"], ["workers", "--version", "--run"], ["workers", "--hold", "probe", "--run"], ["workers", "--run", "x"], ["workers", "--run", "x", "--id"], ["workers", "--name", "w", "--run", "x", "--id", "y"], ["wait", "--run", "x", "--id", "y"],
    ["workers", "--run", "x", "--id", "--version"], ["workers", "--run", "--version", "--id", "0".repeat(32)], ["workers", "--run", "x", "--id", "0".repeat(32), "--version"], ["workers", "--run", "x", "--id", "0".repeat(32), "--json"]])
    expect([args.join(" "), run(args, env, work)]).toEqual([args.join(" "), { code: 2, out: "", err: `routr: ${ROUTR_HOME_PROBLEM}\n` }]);
  // What a harness runs itself: an exit of 2 from a hook would block the person's prompt there.
  for (const args of [["team", "claude-hook"], ["team", "codex-hook"], ["team", "claude-mcp"], ["team", "newer-hook"]]) expect([args[1], run(args, env, work)]).toEqual([args[1], { code: 0, out: "", err: "" }]);
  // Also with a usable home: a hook this routr does not know, left in a harness's settings by a newer routr, blocks nothing.
  expect(run(["team", "newer-hook"], { ...env, ROUTR_HOME: join(work, "home") }, work)).toEqual({ code: 0, out: "", err: "" });
  expect(run(["--help"], env, work)).toMatchObject({ code: 0, out: expect.stringContaining("routr") });
  expect(run(["dispatch", "--help"], env, work)).toMatchObject({ code: 0, out: expect.stringContaining("dispatch") });
  // Given a Claude Code turn's usage, which it would otherwise print as a line and write as a snapshot.
  const turn = Buffer.from(JSON.stringify({ model: { display_name: "Claude" }, rate_limits: { five_hour: { used_percentage: 10 } } }));
  const line = (over) => { const r = Bun.spawnSync([process.execPath, SCRIPT, "statusline"], { env: { ...env, ...over }, cwd: work, stdin: turn }); return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() }; };
  expect(line({})).toEqual({ code: 0, out: "", err: "" });
  // Nor does it read its input: a turn it cannot make a line of would otherwise print an empty one.
  const empty = Bun.spawnSync([process.execPath, SCRIPT, "statusline"], { env, cwd: work, stdin: Buffer.from("null") });
  expect([empty.exitCode, empty.stdout.toString()]).toEqual([0, ""]);
  expect(files(home)).toEqual([]);
  // With a usable folder the same turn prints its line and writes its snapshot there.
  const own = scratch("own-line"), written = line({ ROUTR_HOME: own });
  expect([written.code, written.out.length > 0, files(own), files(home)]).toEqual([0, true, [join(".cache/routr", "claude-usage.json")], []]);
  expect(run(["--otel-sender"], env, work)).toEqual({ code: 0, out: "", err: "" });
  expect([files(home), files(work)]).toEqual([[], []]);
}, 120_000);

test("uninstall removes nothing while ROUTR_HOME is set, and says to run it without", async () => {
  const home = scratch("home-un"), own = scratch("own-un");
  mkdirSync(join(own, ".config/routr"), { recursive: true }); writeFileSync(join(own, ".config/routr/config.json"), "{}");
  mkdirSync(join(home, ".config/routr"), { recursive: true }); writeFileSync(join(home, ".config/routr/config.json"), "{}");
  for (const args of [["--yes"], ["--yes", "--purge"], ["--dry-run"], ["--yes", "--json"]]) {
    const r = await uninstall(args, { home, env: { ROUTR_HOME: own }, binary: null, print: () => {} });
    expect(r).toEqual({ ok: false, error: "routr uninstall removed nothing: ROUTR_HOME is set, and uninstall checks and removes routr's folders under your home folder. Run it without ROUTR_HOME, once no worker launched under ROUTR_HOME is left: uninstall does not look there. What routr made under that folder (.config/routr, .cache/routr, .local/share/routr, .local/state/routr) is yours to remove" });
  }
  // Empty is unset: uninstall plans as it always has, for the home folder.
  const plain = await uninstall(["--dry-run"], { home, env: { ROUTR_HOME: "" }, binary: null, print: () => {} });
  expect([plain.ok, plain.error]).toEqual([true, undefined]);
  expect([files(own), files(home)]).toEqual([[join(".config/routr", "config.json")], [join(".config/routr", "config.json")]]);
  // Through the command, it exits 1 with the same answer.
  const r = run(["uninstall", "--yes", "--purge"], cliEnv(home, { PATH: join(home, "bin"), ROUTR_HOME: own }), home);
  expect([r.code, r.out + r.err]).toEqual([1, expect.stringContaining("routr uninstall removed nothing: ROUTR_HOME is set")]);
  expect([files(own), files(home)]).toEqual([[join(".config/routr", "config.json")], [join(".config/routr", "config.json")]]);
}, 60_000);

// A worker as its shell is told it is one: the marker, its name and its record's id.
const W = { name: "w1", id: "1".repeat(32) }, MARK = mark(W.name, W.id);
test("a worker routr starts gets its lead's ROUTR_HOME: a headless worker inherits it, a terminal worker's record holds it, and a pane this launch splits is given it", () => {
  const own = resolve(scratch("routr own")), lead = { PATH: "/bin", ROUTR_HOME: own, HERDR_ENV: "1", HC_TERMINAL_ID: "t1" };
  // Headless: the harness environment keeps it.
  expect(harnessEnv(lead).ROUTR_HOME).toBe(own);
  expect(workerEnv(W, {}, {}, lead).ROUTR_HOME).toBe(own);
  // Terminal: saved with the worker's config locations, checked again on load, and over the core's own.
  expect(configLocations(lead)).toEqual({ ROUTR_HOME: own });
  expect(configLocations({ PATH: "/bin", ROUTR_HOME: "" })).toEqual({});
  expect(savedConfigLocations({ ROUTR_HOME: own, HOME: "/x" })).toEqual({ ROUTR_HOME: own });
  expect(savedConfigLocations({ ROUTR_HOME: "/a\nb" })).toEqual({});
  // A record changed since launch to a value routr itself would refuse hands the worker none.
  for (const bad of ["relative", "~/x", "/a/../b"]) expect([savedConfigLocations({ ROUTR_HOME: bad, CODEX_HOME: "relative" }), terminalEnv({ worker: W, carriers: {}, config: { ROUTR_HOME: bad } }, { PATH: "/bin" }).ROUTR_HOME, savedOwnFoldersUnusable({ ROUTR_HOME: bad })]).toEqual([{ CODEX_HOME: "relative" }, undefined, true]);
  expect([savedOwnFoldersUnusable({ ROUTR_HOME: own }), savedOwnFoldersUnusable({ CODEX_HOME: "x" }), savedOwnFoldersUnusable(undefined)]).toEqual([false, false, false]);
  // The platform asked about decides both how the name is found and what a full path is.
  expect([configLocations({ Routr_Home: "C:\\routr" }, { platform: "win32" }), configLocations({ ROUTR_HOME: "\\routr" }, { platform: "win32" }), savedConfigLocations({ ROUTR_HOME: "C:\\routr" }, { platform: "win32" }), savedOwnFoldersUnusable({ ROUTR_HOME: "/routr" }, { platform: "win32" }), terminalEnv({ worker: W, carriers: {}, config: { ROUTR_HOME: "C:\\routr" } }, { PATH: "x" }, { platform: "win32" }).ROUTR_HOME])
    .toEqual([{ ROUTR_HOME: "C:\\routr" }, {}, { ROUTR_HOME: "C:\\routr" }, true, "C:\\routr"]);
  expect(terminalEnv({ worker: W, carriers: {}, config: { ROUTR_HOME: own } }, { PATH: "/bin", ROUTR_HOME: "/core" }).ROUTR_HOME).toBe(own);
  // One the lead did not set is not the core's either: the worker's routr looks where its lead's does.
  expect(terminalEnv({ worker: W, carriers: {}, config: {} }, { PATH: "/bin", ROUTR_HOME: "/core" }).ROUTR_HOME).toBeUndefined();

  // Pane: the split that makes the pane carries it, shown as forwarded, never as its path.
  const answer = () => ({ warnings: [], start: { env: {} } }), found = { carriers: {}, withheld: [] };
  const split = answer(), got = paneEnv({ worker: W, pane: undefined, found, plan: { A: "1" }, env: lead }, split);
  expect(got.extraEnv).toEqual({ A: "1", ROUTR_HOME: own, ...MARK });
  expect([split.start.env, split.warnings]).toEqual([{ ROUTR_HOME: FORWARDED, ...MARK }, []]);
  expect(splitArgs("right", "/w", {}, { env: got.extraEnv }).slice(-10)).toEqual(["--env", "A=1", "--env", `ROUTR_HOME=${own}`, ...markArgs(W.name, W.id)]);
  expect(splitArgs("right", "/w", {}, { env: got.extraEnv, shown: true }).slice(-10)).toEqual(["--env", "A=1", "--env", `ROUTR_HOME=${FORWARDED}`, ...markArgs(W.name, W.id)]);
  // An existing pane keeps its shell's: nothing is passed, and the launch says so once.
  const kept = answer(), existing = paneEnv({ worker: W, pane: "w1:p2", found, plan: {}, env: lead }, kept);
  expect([existing.extraEnv, kept.start.env, kept.warnings.map(warningCode)]).toEqual([{}, {}, ["routr_home_not_passed"]]);
  expect(JSON.stringify(kept)).not.toContain(own);
  // No ROUTR_HOME to pass or warn about. Only a fresh split gets the marker.
  for (const pane of [undefined, "w1:p2"]) {
    const none = answer(), marker = pane ? {} : MARK;
    expect(paneEnv({ worker: W, pane, found, plan: {}, env: { PATH: "/bin" } }, none).extraEnv).toEqual(marker);
    expect(none).toEqual({ warnings: [], start: { env: marker } });
  }
});

test("an update under ROUTR_HOME: the daily job's stamp, lock and result are that folder's and need nothing made first, and the swap waits on the home folder's lock, which every setup shares", async () => {
  const { backgroundUpdate, lockedUpdate, UPDATE_LOG } = await import("../../src/setup/update.ts");
  const own = resolve(scratch("own-update")), was = { home: process.env.ROUTR_HOME, off: process.env.ROUTR_NO_UPDATE };
  process.env.ROUTR_HOME = own; delete process.env.ROUTR_NO_UPDATE;
  try {
    // A folder with nothing in it yet: the job stamps, runs holding both locks, records, and lets both go.
    let during;
    await backgroundUpdate({ current: "0.5.0", run: async (o, { owned }) => { during = [existsSync(UPDATE_LOCK()), existsSync(BINARY_LOCK()), owned()]; return { ok: true, updated: false, latest: "0.7.0", note: "0.7.0 is available" }; } });
    expect(during).toEqual([true, true, true]);
    expect([existsSync(UPDATE_STAMP()), JSON.parse(readFileSync(UPDATE_LOG(), "utf8")).latest, existsSync(UPDATE_LOCK()), existsSync(BINARY_LOCK())]).toEqual([true, "0.7.0", false, false]);
    expect(UPDATE_LOG()).toBe(join(own, ".cache/routr", "update.log"));
    // Another setup's updater has the binary: this one's job still stamps, swaps nothing, records that it looked for
    // no release (the release it saw before is not offered on the strength of today's stamp), and its own lock is
    // free again, so "is my job running" stays this setup's question.
    rmSync(UPDATE_STAMP());
    writeFileSync(BINARY_LOCK(), String(process.pid));
    let ran = 0; const run = async () => { ran++; return { ok: true }; };
    await backgroundUpdate({ run, current: "0.5.0" });
    expect([ran, existsSync(UPDATE_STAMP()), existsSync(UPDATE_LOCK())]).toEqual([0, true, false]);
    expect(JSON.parse(readFileSync(UPDATE_LOG(), "utf8"))).toMatchObject({ ok: true, updated: false, latest: null, error: null, note: "another routr setup was updating the binary, so this one looked for no release" });
    expect(await lockedUpdate({}, { run })).toEqual({ ok: false, updated: false, error: `another routr update is running (${BINARY_LOCK()}): nothing was changed. Try again once it finishes` });
    expect([ran, existsSync(UPDATE_LOCK()), readFileSync(BINARY_LOCK(), "utf8")]).toEqual([0, false, String(process.pid)]);
    rmSync(BINARY_LOCK());
    // This setup's job is running: a second one does nothing at all, the binary's lock untouched.
    rmSync(UPDATE_STAMP()); writeFileSync(UPDATE_LOCK(), String(process.pid));
    await backgroundUpdate({ run, current: "0.5.0" });
    expect([ran, existsSync(UPDATE_STAMP()), existsSync(BINARY_LOCK())]).toEqual([0, false, false]);
    rmSync(UPDATE_LOCK());
  } finally {
    for (const f of [BINARY_LOCK(), UPDATE_LOCK(), UPDATE_STAMP(), UPDATE_LOG()]) rmSync(f, { force: true });
    if (was.home === undefined) delete process.env.ROUTR_HOME; else process.env.ROUTR_HOME = was.home;
    if (was.off !== undefined) process.env.ROUTR_NO_UPDATE = was.off;
  }
});

test("a terminal worker whose record holds a ROUTR_HOME that is not a full path is not started", async () => {
  const { runWorker } = await import("../../src/workers/backends/backend-terminal.ts");
  const work = scratch("runner-work"), said = [], started = [];
  const record = (name, config) => {
    const store = recordStore(join(resolve(scratch("runner-state")), name)), dir = store.runDir(name);
    mkdirSync(dir, { recursive: true });
    const w = newRecord({ name, kind: "claude", model: "m", cwd: work, carriers: {} }, { backend: "terminal", terminal_name: name, config });
    store.write(dir, w); return [dir, w.id];
  };
  const go = (at) => runWorker(...at, { env: { PATH: "/bin" }, say: (s) => said.push(s), on: () => {}, begin: (...a) => { started.push(a); throw Object.assign(new Error("no harness here"), { code: "ENOENT" }); } });
  for (const bad of ["relative", "~/x", "/a/../b"]) expect([bad, await go(record("wbad", { ROUTR_HOME: bad }))]).toEqual([bad, 2]);
  expect([started.length, [...new Set(said)]]).toEqual([0, ["routr: wbad's record names a ROUTR_HOME that is not a full path; nothing was started"]]);
  const damaged = record("damaged", {}), file = join(damaged[0], "worker.json");
  const saved = JSON.parse(readFileSync(file, "utf8"));
  for (const config of [{ claude_config_dir: work }, { codex_home: work }, [], null, { CLAUDE_CONFIG_DIR: ["bad"] }, { CODEX_HOME: "bad\npath" }]) {
    writeFileSync(file, JSON.stringify({ ...saved, config }));
    expect(await go(damaged)).toBe(2);
    expect(said.at(-1)).toContain("worker.json is malformed");
    expect(started).toHaveLength(0);
  }
  // One that is, or none, goes on to start the harness (none is here to start).
  said.length = 0;
  const own = resolve(scratch("runner-own"));
  expect([await go(record("wgood", { ROUTR_HOME: own })), await go(record("wnone", {}))]).toEqual([127, 127]);
  expect([started.length, started[0][2].env.ROUTR_HOME, started[1][2].env.ROUTR_HOME]).toEqual([2, own, undefined]);
});
