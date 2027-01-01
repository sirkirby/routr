import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { unmakeWorktree } from "../../src/platform/worktree.ts";
import { worktreesFromGit } from "../../src/platform/worktree-status.ts";
import { callGit } from "../../src/platform/process-boundary.ts";
import { read as ledgerRows, runOfLaunch } from "../../src/ledger/ledger.ts";
import { launch } from "../../src/launch/launch.ts";
import { cfg, fakeExecutable, fixtureGit, scratch, SCRIPT } from "../helpers.mjs";
import { POSIX, BRIEF, SENT, world, filesUnder, repo, turnsOf } from "./headless-fixture.mjs";

test("the brief and messages reach the harness on stdin only: never an answer, an argument, or a file but the reports", async () => {
  const w = world(), ledger = join(w.home, "trial.jsonl");
  const l = w.launch("p1", w.task(`${BRIEF} HOLD`), ["--ledger", ledger]);
  expect(l.state).toBe("prompted");
  const dir = w.runDir("p1"), secret = readFileSync(join(dir, "secret"), "utf8");
  expect(w.run(["send", "--name", "p1", "--kind", "other", "--task", SENT]).state).toBe("delivered");
  w.release();
  w.run(["wait", "--name", "p1", "--timeout", "20000ms"]);
  w.run(["workers"]);
  await w.settled("p1");
  w.run(["send", "--name", "p1", "--kind", "other", "--task", SENT]);
  w.run(["wait", "--name", "p1", "--timeout", "20000ms"]);
  await w.settled("p1");
  w.run(["stop", "--name", "p1"]);
  // Record before cleanup while both sends can still be counted from the run folder.
  const judged = w.run(["record", "--launch", l.launch_id, "--ledger", ledger, "--verdict", "done", "--check", "pass"]);
  expect(judged).toMatchObject({ ok: true, run_id: l.run_id });
  expect(runOfLaunch(ledgerRows(ledger), l.launch_id).outcome).toMatchObject({ verdict: "done", check: "pass", attempts: 3 });
  // Every answer and every stderr, and every file under the home but the test's own inputs and the reports.
  for (const o of w.outputs) for (const m of ["PRIVATE-BRIEF", "PRIVATE-SEND", secret]) expect([m.slice(0, 13), o.includes(m)]).toEqual([m.slice(0, 13), false]);
  const files = filesUnder(w.home).filter((f) => !f.startsWith("inputs") && !f.split(/[\\/]/).includes("reports") && !f.startsWith("bin"));
  expect(files).toEqual(expect.arrayContaining([join(".local", "state", "routr", "workers", "p1", "state.json"), "argv.jsonl"]));
  for (const f of files) {
    const text = readFileSync(join(w.home, f), "utf8");
    for (const m of ["PRIVATE-BRIEF", "PRIVATE-SEND"]) expect([f, m, text.includes(m)]).toEqual([f, m, false]);
    if (!f.endsWith("secret")) expect([f, text.includes(secret)]).toEqual([f, false]);
  }
  if (POSIX) {
    expect(statSync(dir).mode & 0o077).toBe(0);
    for (const f of ["secret", "worker.json", join("reports", "turn-1.md")]) expect([f, statSync(join(dir, f)).mode & 0o077]).toEqual([f, 0]);
  }
  w.run(["cleanup", "--worker", "p1"]);
}, 60000);

test("outside herdr, a worker gets its own worktree, and cleanup --worker removes it only once nothing of the work would be lost", async () => {
  const w = world({ FAKE_HOLD_EXIT: "1" }), g = repo(w); // its harness is slow to exit: the turn is reported between turns
  const other = scratch("hook"), log = join(w.home, "env.jsonl");
  fixtureGit(other, "init", "-q");
  const l = w.launch("t1", w.task(BRIEF), ["--worktree", "work/t1", "--copy", ".env.local"],
    { GIT_DIR: join(other, ".git"), GIT_WORK_TREE: other, FAKE_ENV: log });
  expect([l.ok, l.state]).toEqual([true, "prompted"]);
  const [turn] = turnsOf("claude", readFileSync(log, "utf8").trim().split("\n").map(JSON.parse));
  expect(turn.env).not.toHaveProperty("GIT_DIR");
  expect(turn.env).not.toHaveProperty("GIT_WORK_TREE");
  const path = l.worktree.path;
  expect(l.worktree).toEqual({ branch: "work/t1", path, workspace: null });
  expect(path.startsWith(join(realpathSync.native(w.home), ".local", "share", "routr", "worktrees"))).toBe(true);
  expect([l.cwd, existsSync(join(path, "x.js")), readFileSync(join(path, ".env.local"), "utf8")]).toEqual([path, true, "LOCAL=1\n"]);
  expect(g("branch", "--list", "work/t1")).toContain("work/t1");
  expect(w.run(["workers", "--name", "t1"]).workers[0].cwd).toBe(path);
  // A file left uncommitted when the turn ends is said with the turn, after its report, and once: the copy it was
  // given does not count.
  writeFileSync(join(path, "new.txt"), "work\n");
  const gitStep = (r) => r.next.findIndex((s) => s.argv?.join(" ") === `git -C ${path} status --short --untracked-files=all`);
  const first = w.run(["wait", "--name", "t1", "--timeout", "20000ms"]);
  expect([first.workers[0].state, first.workers[0].uncommitted, gitStep(first) > first.next.findIndex((s) => s.template?.startsWith("routr check "))]).toEqual(["waiting", 1, true]);
  w.release();
  await w.settled("t1");
  const again = w.run(["wait", "--name", "t1", "--timeout", "0"]);
  expect([again.workers[0]?.uncommitted, gitStep(again)]).toEqual([undefined, -1]);
  // A file the worker made keeps the worktree, and the worker's run folder with it.
  const kept = w.run(["cleanup", "--worker", "t1"]);
  expect([kept.ok, kept.state]).toEqual([false, "refused"]);
  expect(kept.headline).toMatch(/^routr: kept t1: 1 untracked file in .+ that the main checkout does not hold as they are$/); // git's form of the path
  expect([existsSync(path), existsSync(w.runDir("t1"))]).toEqual([true, true]);
  rmSync(join(path, "new.txt"));
  // A Git hook can point even git -C at the main index. Git itself will remove this unchecked edit.
  const hook = { GIT_DIR: join(w.work, ".git"), GIT_WORK_TREE: w.work };
  g("-C", path, "update-index", "--skip-worktree", "x.js");
  writeFileSync(join(path, "x.js"), "edit");
  const unchecked = w.run(["cleanup", "--worker", "t1"], hook);
  expect(unchecked.state).toBe("refused");
  if (POSIX) {
    const step = unchecked.next.find(s => s.argv?.includes("ls-files"));
    const flags = Bun.spawnSync(step.argv, { cwd: w.work, env: { ...w.env, ...hook, PATH: process.env.PATH } });
    expect(flags.stdout.toString()).toContain("S x.js");
  }
  expect(readFileSync(join(path, "x.js"), "utf8")).toBe("edit");
  g("-C", path, "update-index", "--no-skip-worktree", "x.js");
  g("-C", path, "restore", "x.js");
  // The copy it was given, unchanged, goes with it; the branch is kept unless --delete-branch.
  expect(w.run(["cleanup", "--worker", "t1", "--dry-run"])).toMatchObject({ ok: true, state: "planned", headline: `routr: would remove ${w.runDir("t1")} and ${path}` });
  const done = w.run(["cleanup", "--worker", "t1", "--delete-branch"]);
  expect([done.ok, done.state, done.branch]).toEqual([true, "removed", { name: "work/t1", deleted: true }]);
  expect(done.warnings.filter((x) => x.startsWith("cleanup cannot see a command t1 started that left Claude Code's process group or detached itself"))).toHaveLength(1);
  expect([existsSync(path), existsSync(w.runDir("t1")), g("branch", "--list", "work/t1")]).toEqual([false, false, ""]);
  // A branch that exists is refused before anything is written.
  g("branch", "taken");
  expect(w.launch("t2", w.task(BRIEF), ["--worktree", "taken"]).error).toBe(`branch taken exists in ${realpathSync.native(w.work)}; choose a new branch for the worker`);
  expect(existsSync(w.runDir("t2"))).toBe(false);
}, 60000);

test("a launch that stops before its worker starts removes the worktree and branch it made", async () => {
  const w = world(), g = repo(w), file = w.task(BRIEF), advice = w.advise(file);
  const saved = [process.env.HOME, process.env.USERPROFILE];
  process.env.HOME = process.env.USERPROFILE = w.home;
  try {
    const r = await launch(["--subscription", "claude", "--name", "t3", "--model", "m", "--task-file", file, "--advice", advice, "--cwd", w.work, "--worktree", "work/t3", "--copy", ".env.local"],
      { env: {}, settings: () => cfg(), ready: async () => null, spawn: () => false });
    expect([r.state, r.error, r.worker, r.warnings]).toEqual(["failed", "the worker's process did not start (not_started)", null, []]);
  } finally { [process.env.HOME, process.env.USERPROFILE] = saved; }
  expect([g("branch", "--list", "work/t3"), g("worktree", "list").split("\n").length, existsSync(w.runDir("t3"))]).toEqual(["", 1, false]);
}, 60000);

test("a launch that stops early takes back a copied folder too, and never copies through a link in the worktree", async () => {
  const w = world(), g = repo(w), file = w.task(BRIEF), advice = w.advise(file);
  mkdirSync(join(w.work, "fixtures", "deep"), { recursive: true });
  writeFileSync(join(w.work, "fixtures", "deep", "a.json"), "{}\n");
  mkdirSync(join(w.work, "fixtures", "empty", "deeper"), { recursive: true });
  const saved = [process.env.HOME, process.env.USERPROFILE], here = process.cwd();
  process.env.HOME = process.env.USERPROFILE = w.home;
  const go = (branch, more) => launch(["--subscription", "claude", "--name", "c1", "--model", "m", "--task-file", file, "--advice", advice, "--cwd", w.work, "--worktree", branch, ...more],
    { env: {}, settings: () => cfg(), ready: async () => null, spawn: () => false });
  try {
    // Run from the source checkout: the folders it took back are the worktree's, never the same names here.
    process.chdir(w.work);
    const r = await go("work/c1", ["--copy", "fixtures"]);
    expect([r.state, r.warnings]).toEqual(["failed", []]);
    expect([g("branch", "--list", "work/c1"), g("worktree", "list").split("\n").length]).toEqual(["", 1]);
    expect([existsSync(join(w.work, "fixtures", "empty", "deeper")), existsSync(join(w.work, "fixtures", "deep", "a.json"))]).toEqual([true, true]);
    if (POSIX) {
      // A folder that is a link in the commit the worktree starts from: nothing is copied through it, and the launch
      // leaves nothing.
      const outside = join(w.home, "outside"); mkdirSync(outside);
      symlinkSync(outside, join(w.work, "cfg")); g("add", "cfg"); g("commit", "-q", "-m", "link");
      unlinkSync(join(w.work, "cfg")); mkdirSync(join(w.work, "cfg")); writeFileSync(join(w.work, "cfg", "local.json"), "{}\n");
      const l = await go("work/c2", ["--copy", "cfg/local.json"]);
      expect([l.state, l.error]).toEqual(["failed", expect.stringContaining("is a link or not a folder; nothing is copied through it")]);
      expect([existsSync(join(outside, "local.json")), g("branch", "--list", "work/c2")]).toEqual([false, ""]);
      // A copied folder that is a link: taken back as a link, and nothing behind it is walked or removed.
      const behind = join(w.home, "behind"); mkdirSync(join(behind, "empty", "deeper"), { recursive: true });
      symlinkSync(behind, join(w.work, "linked"));
      const k = await go("work/c3", ["--copy", "linked"]);
      expect([k.state, k.warnings, g("branch", "--list", "work/c3")]).toEqual(["failed", [], ""]);
      expect(existsSync(join(behind, "empty", "deeper"))).toBe(true);
    }
  } finally { [process.env.HOME, process.env.USERPROFILE] = saved; process.chdir(here); }
}, 60000);

test("cleanup --worker keeps a worktree that took the place of the one launch made, or a folder git does not list", async () => {
  const w = world(), g = repo(w);
  const l = w.launch("r1", w.task(BRIEF), ["--worktree", "work/r1"]);
  expect(l.state).toBe("prompted");
  w.run(["wait", "--name", "r1", "--timeout", "20000ms"]);
  await w.settled("r1");
  // The worker's own folder, detached from its branch: still the worker's, but what it holds is not checked.
  g("-C", l.worktree.path, "checkout", "-q", "--detach");
  const detached = w.run(["cleanup", "--worker", "r1"]);
  expect([detached.state, detached.headline]).toEqual(["refused", `routr: kept r1: the worktree at ${l.worktree.path} is detached, no longer on work/r1: what it holds is not checked`]);
  expect(detached.next[0].why).toContain(`--path ${l.worktree.path}`);
  g("worktree", "remove", l.worktree.path); g("worktree", "add", "-q", "-b", "other", l.worktree.path);
  const kept = w.run(["cleanup", "--worker", "r1"]);
  expect([kept.state, kept.headline]).toEqual(["refused", `routr: kept r1: the worktree at ${l.worktree.path} is on branch other, not on work/r1: it is not the one launch made`]);
  expect(existsSync(l.worktree.path)).toBe(true);
  // Made again at the same path on the worker's own branch: another folder, so not the one launch made either.
  g("worktree", "remove", l.worktree.path); g("worktree", "add", "-q", l.worktree.path, "work/r1");
  const again = w.run(["cleanup", "--worker", "r1"]);
  expect([again.state, again.headline]).toEqual(["refused", `routr: kept r1: the worktree at ${l.worktree.path} was made again since launch: it is not the one launch made`]);
  // A plain folder at that path, not a worktree git lists, is not known to be the worker's either.
  g("worktree", "remove", l.worktree.path); mkdirSync(l.worktree.path); writeFileSync(join(l.worktree.path, "notes.txt"), "mine\n");
  const plain = w.run(["cleanup", "--worker", "r1"]);
  expect([plain.state, plain.headline]).toEqual(["refused", `routr: kept r1: git lists no worktree at ${l.worktree.path}, yet a folder is there: routr cannot tell it is the one launch made`]);
  expect([existsSync(join(l.worktree.path, "notes.txt")), existsSync(w.runDir("r1"))]).toEqual([true, true]);
  rmSync(l.worktree.path, { recursive: true });
  expect(w.run(["cleanup", "--worker", "r1"]).state).toBe("removed");
}, 60000);

test("a launch taken back leaves a branch git did not make for it, which may be another command's, and its own once that holds a commit", async () => {
  const w = world(), g = repo(w), start = g("rev-parse", "HEAD");
  g("branch", "raced");
  const out = { warnings: [] };
  await unmakeWorktree({ added: false, branch: "raced", source: w.work, start, path: join(w.home, "wt"), files: [], dirs: [] }, out);
  expect([g("rev-parse", "raced"), out.warnings]).toEqual([start, [`Branch raced exists in ${w.work}, but git did not make this launch's worktree, so whose branch it is cannot be told; it was left`]]);
  const none = { warnings: [] };
  await unmakeWorktree({ added: false, branch: "never", source: w.work, start, path: join(w.home, "wt"), files: [], dirs: [] }, none);
  expect(none.warnings).toEqual([]);
  const path = join(w.home, "moved");
  g("worktree", "add", "-q", "-b", "moved", path); g("-C", path, "commit", "-q", "--allow-empty", "-m", "work");
  const work = g("rev-parse", "moved");
  await unmakeWorktree({ added: true, branch: "moved", source: w.work, start, path, files: [], dirs: [] }, { warnings: [] });
  expect([existsSync(path), g("rev-parse", "moved")]).toEqual([false, work]);
});

test("outside herdr, cleanup lists and removes worktrees through git, and says what it cannot see", () => {
  const w = world(), g = repo(w);
  const wt = join(w.home, "wt one"); g("worktree", "add", "-q", "-b", "side", wt);
  const list = w.run(["cleanup", "--cwd", w.work]);
  expect([list.ok, list.state, list.worktrees.map((x) => [x.branch, x.removable])]).toEqual([true, "listed", [["side", true]]]);
  expect(list.warnings).toContain("Outside herdr and herdr-core, cleanup cannot see whether anything runs in a worktree's folder: it checks git's state only");
  expect(w.run(["cleanup", "--cwd", w.work, "--path", wt, "--delete-branch"])).toMatchObject({ ok: true, state: "removed", branch: { name: "side", deleted: true } });
  expect(existsSync(wt)).toBe(false);
});

test("git's worktree list, read as herdr's: the main checkout, branches, detached, prunable, bare, a path with spaces", async () => {
  const sha = "a".repeat(40);
  const text = [`worktree /repo`, `HEAD ${sha}`, `branch refs/heads/main`, ``, `worktree /wt/a b`, `HEAD ${sha}`, `branch refs/heads/work/x`, ``,
    `worktree /wt/det`, `HEAD ${sha}`, `detached`, ``, `worktree /wt/gone`, `HEAD ${sha}`, `branch refs/heads/old`, `prunable gitdir file points to non-existent location`, ``].join("\n");
  expect(worktreesFromGit(text)).toEqual({ source: { source_checkout_path: "/repo" }, worktrees: [
    { path: "/repo", branch: "main", is_detached: false, is_prunable: false, is_linked_worktree: false, open_workspace_id: null },
    { path: "/wt/a b", branch: "work/x", is_detached: false, is_prunable: false, is_linked_worktree: true, open_workspace_id: null },
    { path: "/wt/det", branch: null, is_detached: true, is_prunable: false, is_linked_worktree: true, open_workspace_id: null },
    { path: "/wt/gone", branch: "old", is_detached: false, is_prunable: true, is_linked_worktree: true, open_workspace_id: null }] });
  const bare = `worktree /repo.git\nbare\n\nworktree /wt/x\nHEAD ${sha}\nbranch refs/heads/x\n`;
  expect(worktreesFromGit(bare).worktrees.map((x) => [x.path, x.is_linked_worktree])).toEqual([["/repo.git", false], ["/wt/x", true]]);
  // The boundary takes a bare repository's record, and a top folder whose name ends in a space, as they are.
  expect((await callGit(async () => ({ out: bare, code: 0 }), "/repo.git", ["worktree", "list", "--porcelain"])).ok).toBe(true);
  expect((await callGit(async () => ({ out: "/repos/project \n", code: 0 }), "/x", ["rev-parse", "--show-toplevel"])).out).toBe("/repos/project \n");
});

test("outside herdr, launch refuses what a headless worker cannot do, before it writes or starts anything", async () => {
  const w = world(), file = w.task(BRIEF), advice = w.advise(file);
  const go = (args, extra) => w.run(["launch", "--name", "r1", "--model", "m", "--task-file", file, "--advice", advice, ...args], extra);
  expect(go(["--subscription", "claude", "--pane", "w1:p1"]).error).toBe("--pane needs herdr; outside herdr a worker runs headless, with no pane");
  expect(go(["--subscription", "claude", "--worktree", "b"]).error).toStartWith("--worktree needs a git repository: git found none at");
  expect(w.run(["launch", "--subscription", "claude", "--name", "r1", "--model", "m"]).error).toBe("outside herdr a worker starts with its task: pass --task-file (or --task) and --advice");
  for (const [k, which] of [["SANDBOX_RUNTIME", "Claude Code's Bash sandbox"], ["CODEX_SANDBOX", "Codex's sandbox"]]) expect(go(["--subscription", "claude"], { [k]: "1" }).error).toStartWith(`this command runs inside ${which}`);
  expect(w.run(["workers"], { SANDBOX_RUNTIME: "1" }).warnings[0]).toStartWith("this command runs inside Claude Code's Bash sandbox, which may keep it from reaching");
  // Called in-process for the seams: signed out, the subscription off, and a holder that never starts.
  const saved = [process.env.HOME, process.env.USERPROFILE];
  process.env.HOME = process.env.USERPROFILE = w.home;
  try {
    const args = ["--subscription", "claude", "--name", "r2", "--model", "m", "--task-file", file, "--advice", advice, "--cwd", w.work];
    const deps = { env: {}, settings: () => cfg(), ready: async () => null, spawn: () => false };
    expect((await launch(args, { ...deps, ready: async () => "not signed in: run `claude auth login`" })).error).toBe("Claude Code cannot take work: not signed in: run `claude auth login`");
    expect((await launch(args, { ...deps, settings: () => cfg({ subscriptions: { claude: { enabled: false } } }) })).error).toContain("turned off");
    // One reading of the config for the whole launch: its trace and its body share it.
    let reads = 0;
    await launch(args, { ...deps, ready: async () => "not signed in", settings: () => { reads++; return cfg(); } });
    expect(reads).toBe(1);
    const never = await launch(args, deps);
    expect([never.state, never.error, never.worker]).toEqual(["failed", "the worker's process did not start (not_started)", null]);
    // Kiro's model list is read only once it is on and signed in: asking a signed-out harness can open its sign-in.
    const kiro = ["--subscription", "kiro", "--name", "r3", "--model", "auto", "--task-file", file, "--advice", advice, "--cwd", w.work];
    let asked = 0; const models = async () => { asked++; return ["auto"]; };
    await launch(kiro, { ...deps, models, ready: async () => "not signed in: run `kiro-cli login`" });
    await launch(kiro, { ...deps, models, settings: () => cfg({ subscriptions: { kiro: { enabled: false } } }) });
    expect(asked).toBe(0);
    expect((await launch([...kiro.slice(0, 5), "nosuch", ...kiro.slice(6)], { ...deps, models })).error).toStartWith("kiro-cli does not list --model nosuch");
    expect([asked, existsSync(w.runDir("r3"))]).toEqual([1, false]);
  } finally { [process.env.HOME, process.env.USERPROFILE] = saved; }
  expect(existsSync(w.runDir("r1"))).toBe(false);
  expect(existsSync(w.runDir("r2"))).toBe(false);
  expect(w.run(["wait"])).toMatchObject({ ok: true, state: "none" });
});

test.skipIf(!POSIX)("a home whose socket path would be too long is refused before anything is written", () => {
  const w = world({ HOME: join(scratch("long"), "h".repeat(80)) });
  const r = w.launch("w1", w.task(BRIEF));
  expect([r.ok, r.state]).toEqual([false, "failed"]);
  expect(r.error).toContain("the worker's socket path would be longer than this system allows");
  expect(existsSync(join(w.env.HOME, ".local", "state", "routr", "workers", "w1"))).toBe(false);
}, 30000);

// In a herdr-core terminal: a real holder and a fake harness, `hc` and `herdr-app` that write down what they are asked.
const FAKE_HC = `
const fs = require("node:fs"), a = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_HC_LOG, JSON.stringify(a) + "\\n");
if (process.env.FAKE_HC_REFUSE) process.exit(3);
const asked = fs.readFileSync(process.env.FAKE_HC_LOG, "utf8").trim().split("\\n").map((l) => JSON.parse(l)).filter((c) => c[0] === "run").at(-1) ?? [];
const labels = { "herdr.space": "sp1", "routr.worker": asked.find((v) => v.startsWith("routr.worker="))?.slice("routr.worker=".length) };
console.log(JSON.stringify(a[0] === "get" && a[1] === "t3" ? { address: "t3", state: "live", labels: { "herdr.space": "sp1" } } : a[0] === "get" ? { address: "t9", parent: asked[asked.indexOf("--parent") + 1], name: "c1", state: "live", labels, status: { state: process.env.FAKE_HC_STATUS ?? "working" }, turn: 0 } : { address: "t9" }));
`;
test("in a core terminal the command line starts the worker through hc, with the brief nowhere near it, and cleanup --worker ends it", () => {
  const w = world({ HC_TERMINAL_ID: "t3", HC_TERMINAL_SOCKET: "/s", HC_SCOPE: "x" }), log = join(w.home, "hc.jsonl");
  w.env.FAKE_HC_LOG = log;
  fakeExecutable(w.bin, "hc", FAKE_HC); fakeExecutable(w.bin, "herdr-app", FAKE_HC);
  const l = w.launch("c1", w.task(`${BRIEF} a brief only the worker may see`));
  expect([l.ok, l.state, l.worker.backend, l.worker.terminal]).toEqual([true, "prompted", "terminal", "t9"]);
  const asked = readFileSync(log, "utf8");
  expect(JSON.parse(asked.split("\n")[1]).slice(0, 2)).toEqual(["run", "--bg"]);
  expect(l.lead_terminal).toEqual({ address: "t3", space: "sp1" });
  expect(asked).toContain('"--parent","t3"');
  expect(asked).toContain("herdr.space=sp1");
  expect(asked).toContain(`"--run",${JSON.stringify(w.runDir("c1"))},"--id"`);
  expect(asked).not.toContain("only the worker may see");
  expect(JSON.stringify(l)).not.toContain("only the worker may see");
  expect(w.run(["workers"]).workers).toEqual([expect.objectContaining({ name: "c1", backend: "terminal", terminal: "t9" })]);
  expect(w.run(["cleanup", "--worker", "c1"]).state).toBe("refused"); // still working
  w.env.FAKE_HC_STATUS = "done";
  const done = w.run(["cleanup", "--worker", "c1"]);
  expect([done.state, done.ok]).toEqual(["removed", true]);
  const words = readFileSync(log, "utf8").trim().split("\n").map((x) => JSON.parse(x)[0]);
  expect(words.indexOf("kill")).toBeLessThan(words.indexOf("rm"));
  w.env.FAKE_HC_REFUSE = "1";
  const r = w.launch("c2", w.task(BRIEF));
  expect([r.ok, r.state]).toEqual([false, "failed"]);
  expect(existsSync(w.runDir("c2"))).toBe(false);
}, 60000);

test("watch follows a worker until it is cleaned up, with status only in a core terminal, and never its brief or its report's text", async () => {
  const w = world();
  const l = w.launch("c3", w.task(`${BRIEF} a brief only the worker may see`));
  expect(l.ok).toBe(true);
  expect(w.run(["wait", "--name", "c3"]).state).toBe("finished");
  const follow = (extra) => Bun.spawn([process.execPath, SCRIPT, "watch", "--name", "c3"], { env: { ...w.env, ...extra }, stdout: "pipe", stderr: "pipe" });
  // A herdr pane whose session was started from a core terminal has both names: herdr's session wins, so no status.
  const plain = follow({}), core = follow({ HC_TERMINAL_ID: "t3" }), pane = follow({ HC_TERMINAL_ID: "t3", HERDR_ENV: "1" });
  await Bun.sleep(1500);
  expect(w.run(["cleanup", "--worker", "c3"]).state).toBe("removed");
  const [a, b, c] = await Promise.all([new Response(plain.stdout).text(), new Response(core.stdout).text(), new Response(pane.stdout).text()]);
  for (const p of [plain, core, pane]) expect(await p.exited).toBe(0);
  expect(c).not.toContain("\x1b]");
  for (const out of [a, b, c]) {
    expect(out).toContain("routr worker c3: Claude Code");
    expect(out).toContain("report at ");
    expect(out).toContain("cleaned up");
    expect(out).not.toContain("only the worker may see");
    expect(out).not.toContain("VERDICT");
  }
  expect(a).not.toContain("\x1b]");
  expect(b).toContain("\x1b]7501;state=done:app=claude-code:");
  const none = Bun.spawnSync([process.execPath, SCRIPT, "watch", "--name", "nobody"], { env: w.env });
  expect(none.exitCode).toBe(1);
  expect(none.stderr.toString()).toContain("no worker named nobody");
}, 60000);
