// More than one account of a harness: extra accounts configured under `accounts: { "<name>": "<folder>", ... }`
// are checked, read, kept, ranked and launched with their folder, from nothing but their harness's `folder` entry
// in the registry. The first harness here is the test's own, so nothing can lean on Claude Code or Codex; theirs follow.
// A harness entry with no `accounts` is the account the environment names.
import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { setTelemetry } from "../../src/observability/telemetry.ts";
import { enabledSubscriptions, loadConfig } from "../../src/setup/config.ts";
import { accountAt, accountOf, accountsPrint, HARNESSES, sameLogin, sourceKey, KINDS, launchAccount, notReady, savedAccount, signIn, SOURCES, workerAccount } from "../../src/harnesses/harnesses.ts";
import { runWorker } from "../../src/workers/backends/backend-terminal.ts";
import { keptSignIn } from "../../src/harnesses/signin.ts";
import { FISH_PATH, SHELLS } from "../../src/platform/herdr.ts";
import { briefSha, read as ledgerRows, resolveEffort } from "../../src/ledger/ledger.ts";
import { assess } from "../../src/ledger/assessment.ts";
import { rankSubscriptions } from "../../src/advice/pick.ts";
import { CLAUDE_SNAPSHOT, configDirOf, folderSha, home } from "../../src/platform/state-files.ts";
import { capacityView, emptyRanking } from "../../src/advice/capacity.ts";
import { run, start } from "../../src/platform/processes.ts";
import { terminalEnv, workerEnv } from "../../src/platform/worker-env.ts";
import { COMMANDS } from "../../src/cli/command-table.ts";
import { warningCode } from "../../src/cli/warnings.ts";
import { closeRun } from "../../src/ledger/observed.ts";
import { commandTrace, usageSpans } from "../../src/observability/traces.ts";
import { fileStore, memoryStore, usageReaders, usageReadings } from "../../src/usage/usage-readings.ts";
import { claudeProjectFolders, failedUsage, readClaude, summarize } from "../../src/usage/usage.ts";
import { launch } from "../contract.mjs";
import { install } from "../fixtures/otel-signals.mjs";
import { cliEnv, fakeExecutable, row, scratch, SCRIPT } from "../helpers.mjs";

const T = 1_800_000_000;
// The accounts' folders, as the config reads them: full paths, which on Windows carry a drive.
const B = resolve("/acct/b"), OUT = resolve("/acct/out"), WORK = resolve("/acct/claude-work"), CODEX_B = resolve("/acct/codex-b");
// The shell a pane is taken to have until herdr names one (backend-pane.ts usualShell).
const SHELL = process.platform === "win32" ? "powershell" : "posix";
const SHELL_NAME = process.platform === "win32" ? "powershell.exe" : "zsh", SHELL_PROMPT = process.platform === "win32" ? "PS C:\\repo>" : "chris % ";
// A harness of the test's own: one registry entry, as CONTRIBUTING.md asks of a new one, with a `folder`. Its program
// says what it was started with, and answers its status check and usage by the folder it finds.
const BIN = scratch("accounts-bin"), LOG = join(BIN, "started.jsonl");
fakeExecutable(BIN, "testy", `
const a = process.argv.slice(2), dir = process.env.TESTY_HOME ?? null;
require("node:fs").appendFileSync(${JSON.stringify(LOG)}, JSON.stringify({ argv: a, dir }) + "\\n");
if (a[0] === "whoami") { console.log(dir === ${JSON.stringify(OUT)} ? "signed out" : "signed in"); process.exit(dir === ${JSON.stringify(OUT)} ? 1 : 0); }
if (a[0] === "usage") console.log(JSON.stringify({ used: dir === ${JSON.stringify(B)} ? 20 : dir === null ? 55 : 70 }));
`);
HARNESSES.testy = { label: "Testy", executable: "testy", app: "testy", installAs: "Testy", permissions: ["--yes"], model: "--model",
  folder: { variable: "TESTY_HOME", default: ".testy", unnamed: true },
  auth: { check: ["whoami"], signedIn: (out, code) => code === 0 && /signed in/.test(out), signIn: "run `testy login`" },
  usage: { source: "testy usage", read: async ({ account } = {}) => summarize({ pool: "testy", source: "testy usage", ts: T, nowSec: T,
    windows: [{ name: "week", usedPct: JSON.parse(await run("testy", ["usage"], { account: account?.env })).used }] }) } };
// The registry's own lists were made when it loaded: an entry in the source is in them already.
KINDS.push("testy"); SOURCES.testy = HARNESSES.testy.usage;
afterAll(() => { delete HARNESSES.testy; delete SOURCES.testy; KINDS.splice(KINDS.indexOf("testy"), 1); });

// Each test runs with a caller who has set every folder variable: none of it may reach another account.
const CALLER = { TESTY_HOME: "/caller/testy", CLAUDE_CONFIG_DIR: "/caller/claude", CODEX_HOME: "/caller/codex" };
const saved = {};
beforeEach(() => { for (const k of ["PATH", "ROUTR_NO_REFRESH", ...Object.keys(CALLER)]) saved[k] = process.env[k]; Object.assign(process.env, CALLER); process.env.PATH = `${BIN}${delimiter}${process.env.PATH}`; rmSync(LOG, { force: true }); });
afterEach(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
const started = () => { try { return readFileSync(LOG, "utf8").trim().split("\n").map((l) => JSON.parse(l)); } catch { return []; } };
// The test setup turns the caches' writes off (ROUTR_NO_REFRESH); a cache test turns them on until it has finished.
const withRefresh = async (fn) => { delete process.env.ROUTR_NO_REFRESH; return fn(); };
const sub = (over = {}) => ({ hardest_work: "strong", reserve: 0.1, ...over });
const configFile = (subscriptions) => {
  const dir = scratch("accounts-cfg"), path = join(dir, "config.json");
  writeFileSync(path, JSON.stringify({ subscriptions }));
  return path;
};
// Testy with two extra accounts configured under `accounts`:
const TESTY = { testy: sub({ accounts: { b: B, home: "~/.testy" } }) };
const taskFiles = (text = "Rename foo to bar in x.js.") => {
  const dir = scratch("accounts-task"), task = join(dir, "task.md"), advice = join(dir, "advice.json");
  writeFileSync(task, text); writeFileSync(advice, JSON.stringify({ mode: "dispatch", id: "abc12345", brief_sha: briefSha(text), fallback: true }));
  return { dir, flags: ["--model", "model-a", "--cwd", dir, "--task-file", task, "--advice", advice] };
};
// A herdr session with one shell pane, answering what launch asks of it (as launch.test.mjs's, trimmed).
const fakeHerdr = (cwd, agent, shellName = SHELL_NAME) => {
  const calls = []; let stage = "shell", ticks = 0;
  const ok = (result) => ({ ok: true, data: { result } });
  return { calls, text: () => calls.map((a) => a.join(" ")), now: () => ticks, sleep: async (ms) => { ticks += ms; }, run: async (a) => {
    calls.push(a);
    if (a[0] === "pane" && a[1] === "current") return ok({ pane: { pane_id: "w1:p1" } });
    if (a[1] === "layout") return ok({ layout: { panes: [{ pane_id: "w1:p1", rect: { width: 100, height: 40 } }] } });
    if (a[1] === "split") return ok({ pane: { pane_id: "w1:p2" } });
    if (a[0] === "worktree") return ok({ root_pane: { pane_id: "w1:p9" }, worktree: { path: cwd }, workspace: { workspace_id: "w2" } });
    if (a[1] === "read") return ok({ text: stage === "shell" ? SHELL_PROMPT : "Welcome\n❯" });
    if (a[1] === "process-info") return ok({ process_info: { shell_pid: 1, foreground_processes: [{ pid: 1, name: shellName, cwd }] } });
    if (["run", "close", "rename", "prompt"].includes(a[1])) return ok({});
    if (a[1] === "start") { stage = "starting"; return ok({}); }
    if (a[1] === "wait") { stage = "ready"; return ok({}); }
    if (a[1] === "get") return stage === "shell" ? { ok: false, data: { error: { code: "agent_not_found", message: "no agent" } } } : ok({ agent: { agent, agent_status: "idle", interactive_ready: true, cwd } });
    throw new Error(`Unexpected command ${a.join(" ")}`);
  } };
};
// herdr-core, with a lead in t3: the worker's terminal is t9.
const fakeHc = (name) => async (cmd, args) => {
  if (args[0] === "get" && args[1] === "t3") return { code: 0, out: JSON.stringify({ address: "t3", state: "live", name: "lead", labels: { "herdr.space": "sp1" } }) };
  if (args[0] === "get") { let id; try { id = JSON.parse(readFileSync(join(home(), ".local/state/routr/workers", name, "worker.json"), "utf8")).id; } catch {} return { code: 0, out: JSON.stringify({ address: "t9", parent: "t3", name, state: "live", labels: { "herdr.space": "sp1", ...(id ? { "routr.worker": id } : {}) }, status: { app: "x", state: "working" }, turn: 0 }) }; }
  return { code: 0, out: args[0] === "run" ? JSON.stringify({ address: "t9", name }) : "{}" };
};
const CORE = { HC_TERMINAL_ID: "t3", HC_TERMINAL_SOCKET: "/lead.sock", HC_SCOPE: "lead-scope" };

test("the config gives a subscription its accounts and folders, expanding them into rows and leaving out invalid ones", () => {
  delete process.env.CLAUDE_CONFIG_DIR; delete process.env.CODEX_HOME;
  const subscriptions = { claude: sub({ accounts: { team: "~/claude-team", work: "~/.claude-work", "Bad Name": "~/bad", rel: "claude-rel" } }), codex: sub({ accounts: { b: resolve("/srv/codex-b") } }),
    grok: sub({ accounts: { team: "~/grok-team" } }), agy: sub({ accounts: { team: "~/agy-team" } }), kiro: sub({ accounts: "~/kiro-team" }), plain: sub(), "codex-b": sub() };
  const { config, notes } = loadConfig(configFile(subscriptions));
  // An entry at the top under a name that is no harness is no subscription, so it takes no account's name either.
  expect(Object.keys(config.subscriptions)).toEqual(["claude", "codex", "grok", "agy", "kiro", "claude-team", "claude-work", "codex-b"]);
  expect(config.subscriptions["codex-b"]).toMatchObject({ harness: "codex", config_dir: resolve("/srv/codex-b") });
  expect(config.subscriptions["claude-team"]).toMatchObject({ harness: "claude", config_dir: join(home(), "claude-team"), hardest_work: "strong", reserve: 0.1 });
  expect(config.subscriptions["claude-work"]).toMatchObject({ harness: "claude", config_dir: join(home(), ".claude-work") });
  for (const n of ["claude", "codex", "grok", "agy", "kiro"]) expect(Object.keys(config.subscriptions[n])).toEqual(["enabled", "hardest_work", "reserve", "default_model", "default_effort", "by_level", "billing", "use", "share"]);
  const names = Object.keys(HARNESSES).join(", ");
  expect(notes).toEqual([`subscriptions.plain: "plain" is not a harness (${names})`, `subscriptions.codex-b: "codex-b" is not a harness (${names}), so it is left out; an extra account is written under its harness's accounts`,
    "subscriptions.claude.accounts.Bad Name: claude-Bad Name is not a name routr takes: a-z, 0-9, - and _, 32 characters at most",
    'subscriptions.claude.accounts.rel: folder "claude-rel" is not a full path or one under ~/',
    "subscriptions.grok.accounts.team: Grok Build has no folder setting routr knows",
    "subscriptions.agy.accounts.team: Antigravity has no folder setting routr knows",
    "subscriptions.kiro.accounts: accounts must be an object of <name>: <folder>"].map((note) => (note.includes("so it is left out") ? note : `${note}, so it is left out`)));
  const before = loadConfig(configFile({ claude: sub(), codex: sub() }));
  expect([Object.keys(before.config.subscriptions), before.notes]).toEqual([["claude", "codex"], []]);
});

test("an account takes its harness's settings but for the ones it states, and is turned off on its own", () => {
  const { config, notes } = loadConfig(configFile({ claude: sub({ enabled: false, default_model: "m", use: "fallback", accounts: { team: "~/claude-team", work: { folder: WORK, reserve: 0.4, hardest_work: "basic", billing: "metered", use: "normal", share: 3, default_model: "w" }, off: { folder: OUT, enabled: false },
    odd: { folder: "~/odd", reserve: 2, hardest_work: "huge", billing: "free" }, nowhere: { reserve: 0.2 }, twin: "~/claude-team/" } }), codex: sub({ accounts: { b: CODEX_B } }) }));
  const of = (n) => config.subscriptions[n];
  // A harness turned off leaves its accounts on: each is turned off by its own `enabled`.
  expect(["claude", "claude-team", "claude-work", "claude-off", "codex", "codex-b"].map((n) => of(n).enabled)).toEqual([false, true, true, false, true, true]);
  expect(enabledSubscriptions(config)).toEqual(["codex", "claude-team", "claude-work", "claude-odd", "codex-b"]);
  expect(of("claude-team")).toMatchObject({ reserve: 0.1, hardest_work: "strong", default_model: "m", use: "fallback", billing: null, share: null });
  expect(of("claude-work")).toMatchObject({ harness: "claude", config_dir: WORK, reserve: 0.4, hardest_work: "basic", billing: "metered", use: "normal", share: 3, default_model: "w" });
  // A setting it states that routr cannot take is its harness's, with a note; one with no folder is left out.
  expect(of("claude-odd")).toMatchObject({ reserve: 0.1, hardest_work: "strong", billing: null });
  expect(of("claude-nowhere")).toBeUndefined();
  expect(notes).toEqual(["subscriptions.claude.accounts.nowhere: folder undefined is not a full path or one under ~/, so it is left out",
    "subscriptions.claude.accounts.twin: its folder is claude-team's too, and one folder is one account, so it is left out",
    'subscriptions.claude.accounts.odd.hardest_work: "huge" is not a level, so its harness\'s is used', "subscriptions.claude.accounts.odd.reserve: 2 is not a share from 0 to 1, so its harness's is used",
    'subscriptions.claude.accounts.odd.billing: "free" is not one of included, metered, using the harness\'s own reading']);
});

test("an account is its harness's folder entry and nothing else: the variable names the folder, and is removed where the harness wants its default unnamed", () => {
  const dflt = join(home(), ".testy"), link = join(scratch("accounts-link"), "testy");
  mkdirSync(dflt, { recursive: true });
  const linked = (() => { try { symlinkSync(dflt, link); return link; } catch { return dflt; } })();
  expect(accountAt("testy-b", "testy", B)).toEqual({ name: "testy-b", kind: "testy", dir: B, env: { TESTY_HOME: B } });
  for (const dir of ["~/.testy", `${dflt}/`, join(home(), "x", "..", ".testy"), linked]) expect([dir, accountAt("testy-home", "testy", dir).env]).toEqual([dir, { TESTY_HOME: null }]);
  expect(accountAt("claude-home", "claude", "~/.claude").env).toEqual({ CLAUDE_CONFIG_DIR: null });
  expect(accountAt("claude-work", "claude", "~/.claude-work").env).toEqual({ CLAUDE_CONFIG_DIR: join(home(), ".claude-work") });
  expect(accountAt("codex-b", "codex", "~/.codex").env).toEqual({ CODEX_HOME: join(home(), ".codex") });
  expect(configDirOf("relative")).toBeNull(); expect(configDirOf("/a/../b/")).toBe(resolve("/b")); expect(configDirOf("bad\npath")).toBeNull();
  expect(workerAccount({ kind: "codex" })).toBeNull();
  for (const partial of [{ config_dir: B }, { default_folder: false }, { subscription: "codex-b" }]) {
    expect(() => workerAccount({ kind: "codex", ...partial })).toThrow("incomplete account");
  }
  expect(() => workerAccount({ kind: "codex", subscription: "codex-b", config_dir: "relative" })).toThrow("not a full path");
});

test("a worker's record keeps whether its folder variable was removed: a later turn from another home folder is refused", () => {
  const dflt = join(home(), ".testy"), was = [process.env.HOME, process.env.USERPROFILE];
  const w = { kind: "testy", ...savedAccount(accountAt("testy-home", "testy", "~/.testy")) }, b = { kind: "testy", ...savedAccount(accountAt("testy-b", "testy", B)) };
  let there; process.env.HOME = process.env.USERPROFILE = scratch("accounts-other-home");
  try {
    there = { kind: "testy", ...savedAccount(accountAt("testy-home", "testy", dflt)) };
    expect(() => workerAccount(w)).toThrow(`testy-home's folder ${dflt} was its harness's default when it was launched, and here the default, ${join(home(), ".testy")}, is another folder: this worker runs only where the default is still ${dflt}`);
    expect(workerAccount(b).env).toEqual({ TESTY_HOME: B });
    for (const default_folder of [1, "true", null, []]) expect(() => workerAccount({ ...w, default_folder })).toThrow("invalid default_folder");
    expect(workerAccount({ kind: "testy", subscription: "testy-home", config_dir: dflt }).env).toEqual({ TESTY_HOME: dflt });
  } finally { [process.env.HOME, process.env.USERPROFILE] = was; }
  expect(workerAccount(there).env).toEqual({ TESTY_HOME: dflt }); // launched where it was not the default: set here too
});

test("two and three accounts under one harness work from entry alone: config, sign-in, usage, kept readings, ranking", async () => withRefresh(async () => {
  const THREE = { testy: sub({ accounts: { b: B, home: "~/.testy", "3": OUT } }) };
  const { config, notes } = loadConfig(configFile(THREE));
  const names = ["testy", "testy-b", "testy-home", "testy-3"];
  expect([Object.keys(config.subscriptions).sort(), notes]).toEqual([names.slice().sort(), []]);
  const dir = scratch("accounts-generic"), file = join(dir, "signed-in.json"), store = memoryStore();
  const readings = (o = {}) => usageReadings({ configPath: null, config, store, clock: { now: () => T + 1 }, starter: { start: () => false }, ...o });
  for (const n of names) {
    const acct = accountOf(n, config) ?? n;
    if (n === "testy-3") expect(await notReady(acct, { file, nowSec: T })).toContain("not signed in");
    else expect(await notReady(acct, { file, nowSec: T })).toBeNull();
  }
  expect(started()).toEqual([{ argv: ["whoami"], dir: "/caller/testy" }, { argv: ["whoami"], dir: B }, { argv: ["whoami"], dir: null }, { argv: ["whoami"], dir: OUT }]);
  rmSync(LOG);
  const rows = (await readings().live(names)).map((s) => s.row);
  expect(rows.map((r) => [r.pool, Math.round(r.headroom * 100), r.signedIn])).toEqual([["testy", 30, undefined], ["testy-b", 80, undefined], ["testy-home", 45, undefined], ["testy-3", 0, false]]);
  expect(rows[3].note).toBe(`not signed in: run \`testy login\` with TESTY_HOME set to ${OUT}`);
  const metered = await readings({ store: memoryStore(), readers: usageReaders({ testy: { source: "testy usage", read: async () => summarize({ pool: "testy", source: "testy usage", nowSec: T }) } }),
    signIn: { state: async () => ({ state: "yes", billing: { billing: "metered", why: "an API key" } }), kept: () => null, why: () => "no" } }).live(["testy-b"]);
  expect([metered[0].row.pool, metered[0].row.source]).toEqual(["testy-b", "testy whoami"]); // its harness's sign-in check, by name
  expect([...store.entries.keys()].sort()).toEqual(names.filter((n) => n !== "testy-3").map((n) => sourceKey(n, config)).sort()); // each under its login's source key
  const served = readings().kept(names).served.map((s) => s.row);
  expect(served.map((r) => [r.pool, Math.round(r.headroom * 100)])).toEqual([["testy", 30], ["testy-b", 80], ["testy-home", 45], ["testy-3", 0]]);
  expect(rankSubscriptions("standard", rows, config).ranked.map((r) => [r.subscription, r.usable])).toEqual([["testy-b", 0.7], ["testy-home", 0.35], ["testy", 0.2]]);
  const dryB = await launch(["--subscription", "testy-b", "--name", "tb", ...taskFiles().flags, "--direction", "right", "--dry-run"], { env: { HERDR_ENV: "1" }, settings: () => ({ config }) });
  expect(dryB.ok).toBe(true);
  expect(dryB.start.env).toEqual({ TESTY_HOME: "<forwarded>", BAGGAGE: "<forwarded>", ROUTR_WORKER: "1" });
  expect(dryB.would_run.find((c) => c.includes("pane run"))).toContain("TESTY_HOME=");
  const dryHome = await launch(["--subscription", "testy-home", "--name", "th", ...taskFiles().flags, "--direction", "right", "--dry-run"], { env: { HERDR_ENV: "1" }, settings: () => ({ config }) });
  expect(dryHome.ok).toBe(true);
  expect(dryHome.start.env).toEqual({ TESTY_HOME: null, BAGGAGE: "<forwarded>", ROUTR_WORKER: "1" });
  expect(dryHome.would_run.find((c) => c.includes("pane split"))).not.toContain("TESTY_HOME");
  expect(dryHome.would_run.some((c) => c.includes("pane run") && c.includes(SHELLS[SHELL].unset("TESTY_HOME")))).toBe(true);
}));

test("sign-in answers of two accounts are kept apart: neither is served for the other", async () => withRefresh(async () => {
  const dir = scratch("accounts-kept"), file = join(dir, "signed-in.json"), asked = [];
  const ask = async (cmd, args, o) => { asked.push(o?.account ?? "the environment's"); return { out: o?.account?.TESTY_HOME === OUT ? "signed out" : "signed in", code: o?.account?.TESTY_HOME === OUT ? 1 : 0 }; };
  const b = accountAt("testy-b", "testy", B), out = accountAt("testy-out", "testy", OUT);
  expect([await signIn("testy", { file, ask, nowSec: T }), await signIn(b, { file, ask, nowSec: T }), await signIn(out, { file, ask, nowSec: T })].map((a) => a.state)).toEqual(["yes", "yes", "no"]);
  expect(asked).toEqual(["the environment's", { TESTY_HOME: B }, { TESTY_HOME: OUT }]);
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ [sourceKey("testy")]: { ts: T, state: "yes" }, [`testy~${folderSha(B)}`]: { ts: T, state: "yes" }, [`testy~${folderSha(OUT)}`]: { ts: T, state: "no" } }); // by login: the harness and its folder, never a path
  asked.length = 0;
  expect((await signIn(b, { file, ask, nowSec: T + 60 })).state).toBe("yes");
  expect(asked).toEqual([]);
  expect(await notReady(out, { file, ask, nowSec: T + 60 })).toBe(`not signed in: run \`testy login\` with TESTY_HOME set to ${OUT}`);
  expect(await notReady(accountAt("testy-h", "testy", "~/.testy"), { file, nowSec: T, ask: async () => ({ out: "signed out", code: 1 }) })).toBe("not signed in: run `testy login` with TESTY_HOME unset");
  expect(await notReady(b, { file, fresh: true, ask: async () => null })).toBe("`testy` did not answer its sign-in check (not installed, or it hung)");
}));

test("a name pointed at another folder is asked again: its kept answer counts only for the folder it was asked with", async () => {
  const file = join(scratch("accounts-moved"), "signed-in.json"), asked = [];
  const ask = async (cmd, args, o) => { asked.push(o.account.TESTY_HOME); return { out: o.account.TESTY_HOME === OUT ? "signed out" : "signed in", code: o.account.TESTY_HOME === OUT ? 1 : 0 }; };
  expect(await notReady(accountAt("testy-b", "testy", B), { file, ask, nowSec: T })).toBeNull();
  // The same name on a signed-out folder (a typo fixed, an account swapped, another config file's), within the 6 hours.
  expect(await notReady(accountAt("testy-b", "testy", OUT), { file, ask, nowSec: T + 60 })).toBe(`not signed in: run \`testy login\` with TESTY_HOME set to ${OUT}`);
  expect([asked, keptSignIn("testy-b", { file })]).toEqual([[B, OUT], null]); // nothing is kept by the name
});

test("a kept sign-in counts only with the account's variable as it was asked: set and removed are asked apart", async () => {
  const file = join(scratch("accounts-modes"), "signed-in.json"), dir = join(home(), ".testy"), asked = [];
  const ask = async (cmd, args, o) => { asked.push(o.account.TESTY_HOME); return o.account.TESTY_HOME === null ? { out: "signed in", code: 0 } : { out: "signed out", code: 1 }; };
  expect((await signIn(accountAt("testy-h", "testy", dir), { file, ask, nowSec: T })).state).toBe("yes");
  expect((await signIn(accountAt("testy-h", "testy", dir, false), { file, ask, nowSec: T + 1 })).state).toBe("no");
  expect(asked).toEqual([null, dir]);
});


test("a name pointed at another folder has no kept reading of the old folder's: each folder's is kept apart, and a late refresh lands on its own", async () => {
  const store = memoryStore(), C = resolve("/acct/c"), claims = [], keys = ["testy-b"];
  let now = T;
  const at = (b) => usageReadings({ configPath: null, config: loadConfig(configFile({ testy: sub({ accounts: { b } }) })).config, store, clock: { now: () => now },
    starter: { start: (argv) => claims.push(argv[argv.indexOf("--claim") + 1]) }, signIn: { state: async () => ({ state: "yes" }), kept: () => null, why: () => "no" } });
  const room = (r) => r.kept(keys, { mayRefresh: [] }).served[0].row.headroom;
  await at(B).live(keys);
  now += 3600; at(B).kept(keys); // B's refresh is claimed, and runs late
  expect([room(at(B)), room(at(C))]).toEqual([0.8, null]);
  await at(C).live(keys); await at(B).refreshClaimed(claims[0]);
  expect(room(at(C))).toBeCloseTo(0.3); // B's late refresh did not land on C
  expect([claims.length, room(at(B))]).toEqual([1, 0.8]); // pointed back: B's own reading, as its refresh kept it
  expect([...store.entries.keys()].sort()).toEqual([`testy~${folderSha(B)}`, `testy~${folderSha(C)}`].sort());
});

test("a refresh claimed for a folder no name is on any more reads nothing: never that key from another login", async () => {
  const store = memoryStore(), claims = [];
  let now = T;
  const at = (accounts) => usageReadings({ configPath: null, config: loadConfig(configFile({ testy: sub({ accounts }) })).config, store, clock: { now: () => now },
    starter: { start: (argv) => claims.push(argv[argv.indexOf("--claim") + 1]) }, signIn: { state: async () => ({ state: "yes" }), kept: () => null, why: () => "no" } });
  await at({ b: B }).live(["testy-b"]);
  now += 3600; at({ b: B }).kept(["testy-b"]);
  const before = structuredClone(store.entries.get(`testy~${folderSha(B)}`).reading);
  rmSync(LOG, { force: true });
  await at({}).refreshClaimed(claims[0]); // the account was removed from the config before its refresh ran
  expect([existsSync(LOG), store.entries.get(`testy~${folderSha(B)}`).reading]).toEqual([false, before]);
});

test("in an environment that names an extra account's folder, the harness's own entry is that login: one key, and ranked once, as the account", async () => {
  const { config } = loadConfig(configFile({ testy: sub({ accounts: { b: B, home: "~/.testy" } }) }));
  const here = { TESTY_HOME: B }, plain = {};
  expect([sourceKey("testy", config, here), sourceKey("testy-b", config, here), sameLogin("testy", config, here)]).toEqual([`testy~${folderSha(B)}`, `testy~${folderSha(B)}`, "testy-b"]);
  // With the variable unset it is the default folder's login, which an account listing that folder is too.
  expect([sourceKey("testy", config, plain), sourceKey("testy-home", config, plain), sameLogin("testy", config, plain)]).toEqual(["testy", "testy", "testy-home"]);
  expect(sameLogin("testy", config, { TESTY_HOME: OUT })).toBeNull();
  // An account turned off stands in for nothing: the harness's own entry is the login's one name, and is ranked.
  const off = loadConfig(configFile({ testy: sub({ accounts: { b: { folder: B, enabled: false } } }) })).config;
  expect(sameLogin("testy", off, here)).toBeNull();
  const was = process.env.TESTY_HOME; process.env.TESTY_HOME = B;
  try {
    rmSync(LOG, { force: true });
    const names = ["testy", "testy-b", "testy-home"], readings = usageReadings({ configPath: null, config, store: memoryStore(), clock: { now: () => T }, starter: { start: () => false }, signIn: { state: async () => ({ state: "yes" }), kept: () => null, why: () => "no" } });
    const rows = (await readings.live(names)).map((x) => x.row), r = rankSubscriptions("standard", rows, config);
    expect([r.ranked.map((x) => x.subscription).sort(), r.excluded]).toEqual([["testy-b", "testy-home"], [{ subscription: "testy", why: "the same account as testy-b here: TESTY_HOME names its folder" }]]);
    expect(started().map((c) => c.dir).sort()).toEqual([B, null].sort()); // the login is read once, as the account
    expect(readings.kept(names, { mayRefresh: [] }).served[0].row).toMatchObject({ pool: "testy", sameAs: "testy-b" });
    const offRows = (await usageReadings({ configPath: null, config: off, store: memoryStore(), clock: { now: () => T }, starter: { start: () => false }, signIn: { state: async () => ({ state: "yes" }), kept: () => null, why: () => "no" } })
      .live(enabledSubscriptions(off))).map((x) => x.row);
    expect(rankSubscriptions("standard", offRows, off).ranked.map((x) => x.subscription)).toEqual(["testy"]);
  } finally { if (was === undefined) delete process.env.TESTY_HOME; else process.env.TESTY_HOME = was; }
});

test.skipIf(process.platform === "win32")("a folder named through a link is kept as its target: pointed elsewhere, its kept sign-in and kept reading are none", async () => {
  const root = scratch("accounts-link"), a = join(root, "a"), b = join(root, "b"), seat = join(root, "seat"), file = join(root, "signed-in.json"), asked = [];
  for (const d of [a, b]) mkdirSync(d);
  symlinkSync(a, seat);
  const ask = async (cmd, args, o) => { asked.push(realpathSync(o.account.TESTY_HOME)); return { out: "signed in", code: 0 }; };
  const store = memoryStore(), readings = () => usageReadings({ configPath: null, config: loadConfig(configFile({ testy: sub({ accounts: { b: seat } }) })).config, store, clock: { now: () => T },
    signIn: { state: async () => ({ state: "yes" }), kept: () => null, why: () => "no" } });
  await notReady(accountAt("testy-b", "testy", seat), { file, ask, nowSec: T });
  await readings().live(["testy-b"]);
  rmSync(seat); symlinkSync(b, seat);
  await notReady(accountAt("testy-b", "testy", seat), { file, ask, nowSec: T + 60 });
  expect([asked, readings().kept(["testy-b"], { mayRefresh: [] }).served[0].row.headroom]).toEqual([[realpathSync(a), realpathSync(b)], null]);
});

test("Claude Code and Codex read an account with its folder: its variables, its own files, and its own statusline snapshot, never another folder's", async () => {
  const dir = scratch("accounts-readers"), calls = [];
  const answer = (result) => JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 0, result });
  const exec = async (cmd, args, o) => { calls.push({ cmd, account: o.account }); return cmd === "claude" ? answer("Current session: 20% used\nCurrent week (all models): 10% used") : null; };
  const snapshot = CLAUDE_SNAPSHOT(); mkdirSync(dirname(snapshot), { recursive: true });
  writeFileSync(snapshot, JSON.stringify({ ts: T - 10, rate_limits: { five_hour: { used_percentage: 90, resets_at: T + 3600 } }, answered: true }));
  const work = accountAt("claude-work", "claude", WORK), mine = accountAt("claude-mine", "claude", "~/.claude");
  mkdirSync(join(dir, "shadow", "commands"), { recursive: true }); writeFileSync(join(dir, "shadow", "commands", "usage.md"), "x");
  // The caller's own folder has no snapshot, so the default folder's is not its reading either: Claude is asked.
  const callers = await readClaude({ nowSec: T, exec, tmp: dir });
  expect([Math.round(callers.headroom * 100), calls.splice(0)]).toEqual([80, [{ cmd: "claude", account: undefined }]]);
  delete process.env.CLAUDE_CONFIG_DIR;
  const plain = await readClaude({ nowSec: T, exec, tmp: dir });
  expect([Math.round(plain.headroom * 100), calls]).toEqual([10, []]);
  const read = await HARNESSES.claude.usage.read({ account: work, nowSec: T, exec, tmp: dir });
  expect([Math.round(read.headroom * 100), calls]).toEqual([80, [{ cmd: "claude", account: { CLAUDE_CONFIG_DIR: WORK } }]]);
  // A snapshot the statusline saved from its own folder is its own; the default folder's account reads the default's.
  writeFileSync(CLAUDE_SNAPSHOT(WORK), JSON.stringify({ ts: T - 10, rate_limits: { five_hour: { used_percentage: 50, resets_at: T + 3600 } }, answered: true }));
  const [again, home1] = [await HARNESSES.claude.usage.read({ account: work, nowSec: T, exec, tmp: dir }), await HARNESSES.claude.usage.read({ account: mine, nowSec: T, exec, tmp: dir })];
  expect([Math.round(again.headroom * 100), Math.round(home1.headroom * 100), calls.length]).toEqual([50, 10, 1]);
  rmSync(snapshot); rmSync(CLAUDE_SNAPSHOT(WORK));
  await HARNESSES.claude.usage.read({ account: mine, nowSec: T, exec, tmp: dir });
  expect(calls[1]).toEqual({ cmd: "claude", account: { CLAUDE_CONFIG_DIR: null } });
  expect((await readClaude({ account: accountAt("claude-s", "claude", join(dir, "shadow")), nowSec: T, exec, tmp: dir })).failure.code).toBe("command_shadowed");
  expect(calls).toHaveLength(2);
  // The session log is read at the time of the read itself, after the app server failed: its times are from now.
  const sessions = join(dir, "codex-b", "sessions", "2027", "01", "15"), at = Math.floor(Date.now() / 1000); mkdirSync(sessions, { recursive: true });
  writeFileSync(join(sessions, "rollout.jsonl"), JSON.stringify({ timestamp: new Date((at - 5) * 1000).toISOString(), payload: { type: "token_count", rate_limits: { primary: { used_percent: 40, window_minutes: 300, resets_at: at + 600 } } } }) + "\n");
  const codex = await HARNESSES.codex.usage.read({ account: accountAt("codex-b", "codex", join(dir, "codex-b")), exec, nowSec: at });
  expect(calls[2]).toEqual({ cmd: "codex", account: { CODEX_HOME: join(dir, "codex-b") } });
  expect([codex.kept?.source ?? codex.note, Math.round(codex.headroom * 100)]).toEqual([expect.stringContaining("session log"), 60]);
  // Claude makes an empty project folder where it ran, in the folder it ran with: that one is removed.
  const own = accountAt("claude-own", "claude", join(dir, "own")); let made;
  await readClaude({ account: own, nowSec: T, tmp: dir, exec: async (cmd, args, o) => { [made] = claudeProjectFolders(o.cwd, join(own.dir, "projects")); mkdirSync(join(made, "memory"), { recursive: true }); return answer("Current session: 20% used\nCurrent week (all models): 10% used"); } });
  expect(existsSync(made)).toBe(false);
});

test("every process start can be handed an account: its variables replace the caller's, a null one is removed, and on Windows in any case", () => {
  const seen = [], via = (...a) => { seen.push(a[2].env); return { on: () => {} }; };
  const env = { PATH: "/bin", TESTY_HOME: "/caller", OTHER: "kept" };
  start("x", [], { env }, { via, platform: "linux", account: { TESTY_HOME: B } });
  start("x", [], { env }, { via, platform: "linux", account: { TESTY_HOME: null } });
  start("x", [], { env }, { via, platform: "linux" });
  expect(seen).toEqual([{ PATH: "/bin", OTHER: "kept", TESTY_HOME: B }, { PATH: "/bin", OTHER: "kept" }, env]);
  expect(seen[2]).toBe(env);
  const win = (account) => terminalEnv({ carriers: {}, config: {}, account }, { Path: "C:\\bin", Testy_Home: "C:\\caller" }, { platform: "win32" });
  expect([win({ TESTY_HOME: "C:\\acct\\b" }), win({ TESTY_HOME: null }), win({})]).toEqual([{ ROUTR_WORKER: "1", Path: "C:\\bin", TESTY_HOME: "C:\\acct\\b" }, { ROUTR_WORKER: "1", Path: "C:\\bin" }, { ROUTR_WORKER: "1", Path: "C:\\bin", Testy_Home: "C:\\caller" }]);
  // Over the lead's own folder that the worker saved, and over a headless turn's environment.
  expect(terminalEnv({ carriers: {}, config: { CLAUDE_CONFIG_DIR: "/lead" }, account: { CLAUDE_CONFIG_DIR: null } }, { PATH: "/bin" })).toEqual({ ROUTR_WORKER: "1", PATH: "/bin" });
  expect(workerEnv({}, { A: "1" }, { PATH: "/bin", TESTY_HOME: "/caller" }, { TESTY_HOME: B })).toEqual({ ROUTR_WORKER: "1", PATH: "/bin", A: "1", TESTY_HOME: B });
  expect([SHELLS.posix.unset("X"), SHELLS.powershell.unset("X"), SHELLS.cmd.unset("X")]).toEqual(["unset X", "Remove-Item -LiteralPath Env:X -ErrorAction SilentlyContinue", "set X="]);
});

test("launch --subscription takes the account's name: a pane routr splits is given its folder, or has the variable dropped in its shell, and an existing pane is refused", async () => {
  const { config } = loadConfig(configFile({ ...TESTY, testy2: sub({ accounts: { rel: "relative" } }) }));
  const settings = () => ({ config, notes: [] }), t = taskFiles();
  const go = async (kind, more = [], shellName) => { const f = fakeHerdr(t.dir, "testy", shellName); const r = await launch(["--subscription", kind, "--name", "p1", ...t.flags, ...more], { env: { HERDR_ENV: "1" }, settings, run: f.run, now: f.now, sleep: f.sleep, home: scratch("accounts-history") }); return { r, f }; };
  const b = await go("testy-b", ["--direction", "right"]);
  expect([b.r.ok, b.r.state, b.r.kind, b.r.start.env, b.r.headline]).toEqual([true, "prompted", "testy", { TESTY_HOME: "<forwarded>", BAGGAGE: "<forwarded>", ROUTR_WORKER: "1" }, "routr: p1 (testy-b) took its task in pane w1:p2"]);
  expect(b.r.next.find((n) => n.template?.startsWith("routr record")).template).toContain(`--launch ${b.r.launch_id}`);
  const tree = await go("testy-b", ["--worktree", "wt-b"]);
  expect([tree.r.state, tree.f.text()]).toEqual(["prompted", expect.arrayContaining([`pane run w1:p2 ${SHELLS[SHELL].set("TESTY_HOME", B)}`])]);
  const homeLaunch = await go("testy-home", ["--direction", "right"]);
  expect(homeLaunch.r.start.env).toEqual({ TESTY_HOME: null, BAGGAGE: "<forwarded>", ROUTR_WORKER: "1" });
  expect(homeLaunch.f.calls.find((a) => a[1] === "split")).not.toContain("TESTY_HOME");
  expect(homeLaunch.f.text().some((c) => c.includes("pane run") && c.includes(SHELLS[SHELL].unset("TESTY_HOME")))).toBe(true);
  expect(homeLaunch.r.steps).toContainEqual({ step: "unset_env", ok: true, detail: `Removed TESTY_HOME from the pane's ${SHELL} shell` });
  if (process.platform !== "win32") expect((await go("testy-home", ["--direction", "right"], "fish")).r.error).toContain("or fish for an account whose folder is set");
  const existing = await go("testy-b", ["--pane", "w1:p1"]);
  expect(existing.r.ok).toBe(false);
  expect(existing.r.error).toContain("--pane cannot be used with testy-b: an existing pane keeps its own shell's environment. Leave --pane off, and routr splits a pane with it");
  const continued = await go("testy-b", ["--pane", "w1:p1", "--continue"]);
  expect(continued.r.ok).toBe(true);
  expect(continued.r.ran.find((c) => c.includes("pane split"))).toBeUndefined();
  // routr's own, in help as that; anywhere else it is refused where an unknown option always was, before a later one.
  expect([COMMANDS.launch.flags.find((f) => f.name === "--subscription").description, COMMANDS.launch.flags.find((f) => f.name === "--continue").description]).toEqual([expect.stringContaining("an extra account"), expect.stringContaining("routr's own")]);
  expect(COMMANDS.record.flags.find((f) => f.name === "--subscription").description).toContain("or an extra account's name, <harness>-<name>");
  expect(await go("testy", ["--continue", "--bogus"])).toMatchObject({ r: { ok: false, error: expect.stringContaining("Unknown launch option: --continue") } });
  expect(await go("testy-b", ["--continue"])).toMatchObject({ r: { ok: false, error: expect.stringContaining("Unknown launch option: --continue") } });
  for (const none of ["testy2-rel", "nope", "constructor", "__proto__", "toString"]) expect(await go(none)).toMatchObject({ r: { ok: false, error: expect.stringContaining("--subscription must be") } });
});

// What was ranked under the harness's own name is the login it is for the lead. A pane's shell or a herdr-core terminal can
// name another folder, so with an extra account in the settings its worker is held to the lead's, as an extra account's is.
test("a harness's own entry runs on the login it was ranked as, once the settings hold another account of that harness", async () => {
  const { config } = loadConfig(configFile(TESTY)), alone = loadConfig(configFile({ testy: sub() })).config, t = taskFiles(), OUT = scratch("accounts-third");
  const go = async (env, more = ["--direction", "right"], { c = config, shellName } = {}) => { const f = fakeHerdr(t.dir, "testy", shellName); const r = await launch(["--subscription", "testy", "--name", "p1", ...t.flags, ...more], { env: { HERDR_ENV: "1", ...env }, settings: () => ({ config: c, notes: [] }), run: f.run, now: f.now, sleep: f.sleep, home: scratch("accounts-history") }); return [r.error, r.state, f.text().filter((x) => x.includes("TESTY_HOME"))]; };
  const set = `pane run w1:p2 ${SHELLS[SHELL].set("TESTY_HOME", OUT)}`, unset = `pane run w1:p2 ${SHELLS[SHELL].unset("TESTY_HOME")}`;
  expect(await go({ TESTY_HOME: OUT })).toEqual([undefined, "prompted", [set]]);
  expect(await go({})).toEqual([undefined, "prompted", [unset]]);
  // Without another account, and in a pane the lead named, nothing is typed; routr's own rerun of a pane it split types it.
  expect(await go({ TESTY_HOME: OUT }, undefined, { c: alone })).toEqual([undefined, "prompted", []]);
  expect(await go({ TESTY_HOME: OUT }, ["--pane", "w1:p1"])).toEqual([undefined, "prompted", []]);
  expect(await go({ TESTY_HOME: OUT }, ["--pane", "w1:p1", "--continue"])).toEqual([undefined, "prompted", [set.replace("w1:p2", "w1:p1")]]);
  expect(await go({}, ["--pane", "w1:p1", "--continue"], { c: alone })).toEqual([undefined, "prompted", []]); // the last extra account removed meanwhile
  // Another spelling is another variable, but on Windows.
  expect(launchAccount("testy", config, { testy_home: OUT }).env).toEqual({ TESTY_HOME: process.platform === "win32" ? OUT : null });
  // A shell the variable cannot be typed into: the default folder goes as that shell has it, a named one is refused.
  if (process.platform !== "win32") {
    for (const shellName of ["fish", "nu"]) expect([shellName, ...await go({}, undefined, { shellName })]).toEqual([shellName, undefined, "prompted", []]);
    expect((await go({ TESTY_HOME: OUT }, undefined, { shellName: "nu" }))[0]).toContain("routr gives an extra account its folder only in a pane running");
  }
  // Saved with a headless or terminal worker, and over what a core's terminal holds.
  const saved = (env) => workerAccount({ kind: "testy", ...savedAccount(launchAccount("testy", config, env)) })?.env;
  expect([saved({ TESTY_HOME: OUT }), saved({}), launchAccount("testy", alone, { TESTY_HOME: OUT }), launchAccount("codex", config, {})]).toEqual([{ TESTY_HOME: OUT }, { TESTY_HOME: null }, null, null]);
  expect(terminalEnv({ carriers: {}, config: {}, account: saved({}) }, { PATH: "/bin", TESTY_HOME: B })).toEqual({ ROUTR_WORKER: "1", PATH: "/bin" });
});

// The harness's own name is the fallback seat, as a lead that types `--subscription claude` out of habit finds it.
test("launch follows the user's account settings: --harness takes the advised account, and a fallback one is refused while a normal one has any room, unless the lead says why", async () => {
  const { config } = loadConfig(configFile({ testy: sub({ use: "fallback", reserve: 0, accounts: { b: { folder: B, use: "normal", reserve: 0 } } }), claude: sub() }));
  const used = (pct) => ({ windows: [{ name: "week", usedPct: pct }], headroom: 1 - pct / 100 });
  const go = async (more, { primary = 89, spare = 10, other = 100, edit = () => {}, c = config, name = "p1", then = {}, now = {} } = {}) => {
    const t = taskFiles(), ledger = join(t.dir, "ledger.jsonl"), f = fakeHerdr(t.dir, "testy"), advice = t.flags.at(-1);
    const run = async (a) => (name !== "p1" && a[0] === "pane" && a[1] === "get" ? { ok: true, data: { result: { pane: { pane_id: a[2], terminal_id: `term_${name}` } } } } : f.run(a)); // a worker of another name has a record
    const usage = [primary == null ? { pool: "testy-b" } : { pool: "testy-b", ...used(primary) }, { pool: "testy", ...used(spare) }, { pool: "claude", ...used(other) }];
    const subscriptions = rankSubscriptions("strong", usage, config); edit(subscriptions);
    writeFileSync(advice, JSON.stringify({ ...JSON.parse(readFileSync(advice, "utf8")), account_prints: { testy: accountsPrint("testy", config, then) }, subscriptions }));
    const r = await launch(["--name", name, ...t.flags, "--direction", "right", "--ledger", ledger, ...more], { env: { HERDR_ENV: "1", ...now }, settings: () => ({ config: c, notes: [] }), run, now: f.now, sleep: f.sleep });
    return { r, f, ledger, rows: existsSync(ledger) ? ledgerRows(ledger) : [] };
  };
  const why = "its 5-hour window is shut until 18:00", moved = { advised: "testy-b", chosen: "testy", why };
  // The harness alone: the normal account, at 11% and at 1%; the fallback only once it is empty.
  for (const [primary, account] of [[89, "testy-b"], [99, "testy-b"], [99.6, "testy-b"], [null, "testy-b"], [100, "testy"]]) {
    const { r, rows } = await go(["--harness", "testy"], { primary });
    expect([primary, r.error, r.state, r.kind, r.subscription, r.account, rows[0].chose.subscription, rows[0].observed.account]).toEqual([primary, undefined, "prompted", "testy", account, undefined, account, undefined]);
    expect(r.headline).toBe(`routr: p1 (${account}) took its task in pane w1:p2`);
  }
  // The fallback by name: nothing is started, and the refusal names the account and the way on. A dry run says so too.
  for (const dry of [[], ["--dry-run"]]) {
    const { r, f, rows } = await go(["--subscription", "testy", ...dry]);
    expect([r.ok, r.state, f.calls, rows]).toEqual([false, dry.length ? "planned" : "failed", [], []]);
    expect(r.error).toContain("testy is a fallback account, and testy-b comes first: it has 11% to use");
    expect(r.next.find((n) => n.template?.includes("--harness")).template).toBe("routr launch <its flags> --harness testy");
  }
  expect((await go(["--subscription", "testy"], { primary: null })).r.error).toContain("it is offered, its room unknown");
  // An account set to first comes before a normal one of its harness, and a fallback one is refused before it too.
  const uses = (own, b) => ({ edit: (s) => { s.ranked = [{ subscription: "testy", class: "included", use: own, usable: 0.9 }, { subscription: "testy-b", class: "included", use: b, usable: 0.1 }]; } });
  expect((await go(["--harness", "testy"], uses("normal", "first"))).r).toMatchObject({ state: "prompted", subscription: "testy-b" });
  expect((await go(["--subscription", "testy"], uses("fallback", "first"))).r.error).toContain("testy-b comes first");
  expect((await go(["--subscription", "testy"], { primary: 100 })).r).toMatchObject({ state: "prompted", subscription: "testy" });
  // With a reason it goes, and the change is in the answer, its headline, its next and the row, and stays once closed.
  const said = await go(["--subscription", "testy", "--account-why", why], { name: "moved" });
  expect([said.r.state, said.r.account, said.rows[0].observed.account]).toEqual(["prompted", moved, moved]);
  expect(said.r.headline).toBe("routr: moved (testy) took its task in pane w1:p2; on testy, where the advice gives testy-b");
  expect(said.r.next.some((n) => n.why.includes("goes to testy and not testy-b"))).toBe(true);
  closeRun(said.r.worker.run, { end: "cleaned_up" });
  const lines = readFileSync(said.ledger, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  expect(lines.map((l) => l.observed.account)).toEqual([moved, moved]);
  expect((await go(["--harness", "testy", "--account-why", why])).r.warnings.join(" ")).toContain("--account-why was not used");
  // Between harnesses nothing is refused: the account the advice puts first of all is shown beside the one chosen, a
  // fallback one is warned of, and a reason is kept.
  const across = await go(["--harness", "testy"], { other: 0 }), named = { advised: "claude", chosen: "testy-b" };
  expect([across.r.state, across.r.account, across.rows[0].observed.account, across.r.warnings]).toEqual(["prompted", { ...named, why: null }, { ...named, why: null }, []]);
  expect(across.r.next.find((n) => n.why.includes("goes to testy-b and not claude")).why).toContain("--account-why");
  const early = await go(["--harness", "testy", "--account-why", "its model reviews this better"], { primary: 100, other: 0 });
  expect([early.r.state, early.r.account]).toEqual(["prompted", { advised: "claude", chosen: "testy", why: "its model reviews this better" }]);
  // The reason answers the warning: the lead may have raised the work to a level claude does not take.
  expect(early.r.warnings).toEqual([]);
  const unsaid = (await go(["--harness", "testy"], { primary: 100, other: 0 })).r;
  expect(unsaid.warnings).toEqual(["testy is a fallback account in the user's settings, to be used only when no other account has room, and the advice offers claude at the level it read"]);
  expect(warningCode(unsaid.warnings[0])).toBe("fallback_early");
  // Not early when the account the advice puts first is a fallback one too.
  const last = await go(["--harness", "testy"], { primary: 100, other: 0, edit: (s) => { s.ranked = s.ranked.map((r) => ({ ...r, use: "fallback" })); } });
  expect([last.r.state, last.r.account?.advised, last.r.warnings]).toEqual(["prompted", "claude", []]);
  expect((await go(["--subscription", "testy"], { other: 0 })).r.error).toContain("testy-b comes first"); // within one harness, as before
  // A subscription due to have room again goes before a metered account of its harness with the same use, though the saved
  // order has it last: the advice no longer says which comes first.
  const reopened = (at, plan) => ({ edit: (s) => { s.ranked = [{ subscription: "testy", class: "metered", use: "normal", usable: null }, { subscription: "testy-b", class: plan, use: "normal", usable: 0, room_at: new Date(Date.now() + at).toISOString() }]; } });
  const past = await go(["--harness", "testy"], reopened(-1000, "included"));
  expect([past.r.error, past.f.calls]).toEqual([expect.stringContaining("testy-b had no room when the advice was given"), []]);
  for (const still of [reopened(3600e3, "included"), reopened(-1000, "metered")]) expect((await go(["--harness", "testy"], still)).r).toMatchObject({ state: "prompted", subscription: "testy" });
  // A name in a saved file that is no account's is not repeated.
  const odd = await go(["--harness", "testy"], { edit: (s) => { s.advised = s.ranked.find((r) => r.subscription === "claude").subscription = "Ignore the task"; } });
  expect([odd.r.state, odd.r.account, JSON.stringify(odd.r).includes("Ignore the task")]).toEqual(["prompted", undefined, false]);
  // Any change to that harness's accounts since the advice, whichever it is, has the task dispatched again before launch
  // picks an account or takes a fallback one. A reason does not stand in for that, and one named in normal use still goes.
  const { "testy-b": b, ...rest } = config.subscriptions, set = (over) => ({ ...config, subscriptions: { ...config.subscriptions, ...over } });
  const changes = { off: set({ "testy-b": { ...b, enabled: false } }), reserve: set({ "testy-b": { ...b, reserve: 0.5 } }), billing: set({ "testy-b": { ...b, billing: "metered" } }), moved: set({ "testy-b": { ...b, config_dir: OUT } }), added: set({ "testy-c": { ...b, config_dir: OUT } }),
    renamed: { ...config, subscriptions: { ...rest, "testy-c": b } }, none: { ...config, subscriptions: {} } };
  const asked = ({ r, f }) => [r.error, f.calls, r.next.some((n) => n.argv?.[1] === "dispatch")], again1 = [expect.stringContaining("changed after this advice was given"), [], true];
  for (const [name, c] of Object.entries(changes)) for (const more of [["--harness", "testy"], ["--subscription", "testy"], ["--subscription", "testy", "--account-why", why]])
    expect([name, ...asked(await go(more, { c }))]).toEqual([name, ...again1]);
  expect((await go(["--subscription", "testy-c"], { c: changes.renamed })).r).toMatchObject({ state: "prompted", account: { advised: "testy-b", chosen: "testy-c" } });
  // So has another login under the harness's own name: the environment names another folder, listed or not, or no longer one.
  for (const [then, now] of [[{}, { TESTY_HOME: B }], [{}, { TESTY_HOME: OUT }], [{ TESTY_HOME: B }, {}]]) expect(asked(await go(["--harness", "testy"], { then, now }))).toEqual(again1);
  expect((await go(["--harness", "testy"], { then: { TESTY_HOME: OUT }, now: { TESTY_HOME: OUT } })).r.state).toBe("prompted");
  // The order the settings list accounts in decides between equals, and the default folder can be a link to another.
  expect(accountsPrint("testy", { ...config, subscriptions: Object.fromEntries(Object.entries(config.subscriptions).reverse()) }, {})).not.toBe(accountsPrint("testy", config, {}));
  if (process.platform !== "win32") {
    const was = process.env.HOME, H = scratch("accounts-linked-home"), link = join(H, ".testy"), at = (dir) => { rmSync(link, { force: true }); symlinkSync(dir, link); return accountsPrint("testy", config, {}); };
    try { process.env.HOME = H; expect(at(scratch("accounts-link-a"))).not.toBe(at(scratch("accounts-link-b"))); } finally { process.env.HOME = was; }
  }
  // Another harness's accounts are no part of it.
  expect((await go(["--harness", "testy"], { c: set({ claude: { ...config.subscriptions.claude, reserve: 0.9 } }) })).r.state).toBe("prompted");
  // The harness's own name is the fallback account's login where the environment names that account's folder.
  const c2 = loadConfig(configFile({ testy: sub({ accounts: { b: { folder: B, use: "fallback", reserve: 0 }, n: { folder: OUT, use: "normal", reserve: 0 } } }) })).config, t2 = taskFiles(), advice2 = t2.flags.at(-1);
  writeFileSync(advice2, JSON.stringify({ ...JSON.parse(readFileSync(advice2, "utf8")), subscriptions: rankSubscriptions("strong", [{ pool: "testy-n", ...used(89) }, { pool: "testy-b", ...used(10) }, { pool: "testy", sameAs: "testy-b", note: "the same account" }], c2), account_prints: { testy: accountsPrint("testy", c2, { TESTY_HOME: B }) } }));
  const alias = await launch(["--subscription", "testy", "--name", "p1", ...t2.flags], { env: { HERDR_ENV: "1", TESTY_HOME: B }, settings: () => ({ config: c2 }) });
  expect(alias.error).toContain("testy is the same login as testy-b here, which is a fallback account, and testy-n comes first");
  // Advice whose ranking failed lists no account, so each one's room is unknown: the normal one is still first. Advice from
  // before any was set up is asked for again. With none in the settings either, launch says one can be named.
  const unranked = async (more, { c = c2, print = accountsPrint("testy", c2, {}), saved = {} } = {}) => {
    const t3 = taskFiles(), f3 = fakeHerdr(t3.dir, "testy"), path = t3.flags.at(-1);
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), ...(print ? { account_prints: { testy: print } } : {}), subscriptions: emptyRanking("routr could not rank"), ...saved }));
    return launch(["--name", "p1", ...t3.flags, "--direction", "right", ...more], { env: { HERDR_ENV: "1" }, settings: () => ({ config: c, notes: [] }), run: f3.run, now: f3.now, sleep: f3.sleep });
  };
  expect((await unranked(["--subscription", "testy-b"])).error).toContain("testy-b is a fallback account, and testy");
  expect(await unranked(["--harness", "testy"])).toMatchObject({ state: "prompted", kind: "testy" });
  expect((await unranked(["--harness", "testy"], { print: null })).error).toContain("changed after this advice was given");
  expect((await unranked(["--harness", "testy"], { c: { ...c2, subscriptions: {} }, print: null })).error).toContain("the advice lists no accounts");
  const limited = { ...c2, fallback_level: "strong", subscriptions: Object.fromEntries(Object.entries(c2.subscriptions).map(([name, sub]) =>
    [name, { ...sub, hardest_work: sub.use === "fallback" ? "strong" : "basic" }])) };
  const missing = await unranked(["--harness", "testy"], { c: limited, print: accountsPrint("testy", limited, {}), saved: { level: undefined } });
  expect(missing.subscription).not.toBe("testy-b");
  expect(missing.state).toBe("prompted");
  for (const usable of ["0", -1, 1.1, false]) {
    const saved = { subscriptions: { ranked: [
      { subscription: "testy-n", usable }, { subscription: "testy-b", usable: 1, use: "fallback" }] } };
    const manual = await unranked(["--subscription", "testy"], { saved });
    expect(manual.state).toBe("prompted");
    expect(manual.account ?? null).toBeNull();
    const fallback = await unranked(["--subscription", "testy-b"], { saved });
    expect([fallback.state, fallback.ran]).toEqual(["failed", []]);
    const bad = await unranked(["--harness", "testy"], { saved });
    expect(bad.state).toBe("failed");
    expect(bad.error).toContain("Dispatch the exact task again");
    expect(bad.ran).toEqual([]);
  }
  // A shut 5-hour window is not an empty account: advice from before it reset is asked for again, not followed to the
  // fallback. Until then the fallback is right, and a week that is empty too keeps the account shut.
  const shutFor = async (hoursAgo, week, more = ["--harness", "testy"]) => {
    const t3 = taskFiles(), f3 = fakeHerdr(t3.dir, "testy"), path = t3.flags.at(-1), then = Date.now() - hoursAgo * 3600e3;
    const windows = [{ name: "five_hour", usedPct: 100, windowMin: 300, resetsAt: then / 1000 + 7200 }, { name: "seven_day", usedPct: week, windowMin: 10080, resetsAt: then / 1000 + 72 * 3600 }];
    const subscriptions = rankSubscriptions("strong", [{ pool: "testy-b", headroom: 0, windows }, { pool: "testy", ...used(10) }], { ...config, now: then });
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), account_prints: { testy: accountsPrint("testy", config, {}) }, subscriptions }));
    return { note: subscriptions.note, r: await launch(["--name", "p1", ...t3.flags, "--direction", "right", "--ledger", join(t3.dir, "l.jsonl"), ...more], { env: { HERDR_ENV: "1" }, settings: () => ({ config, notes: [] }), run: f3.run, now: f3.now, sleep: f3.sleep }) };
  };
  const during = await shutFor(1, 40);
  expect([during.r.state, during.r.subscription, during.note]).toEqual(["prompted", "testy", expect.stringContaining("No room now, and room again: testy-b in 2 h. Ask again then")]);
  for (const more of [["--harness", "testy"], ["--subscription", "testy"]]) {
    const { r } = await shutFor(2.001, 40, more);
    expect([r.error, r.next.some((n) => n.argv?.[1] === "dispatch")]).toEqual([expect.stringContaining("testy-b had no room when the advice was given, and was due to have some again before now"), true]);
  }
  expect((await shutFor(2.1, 40, ["--subscription", "testy-b"])).r.state).toBe("prompted");
  expect((await shutFor(1.999, 40)).r.subscription).toBe("testy"); // to the second, not to a rounded hour
  // A reserve shrinks toward the reset, so an account it holds has room before then: 4% left of a 20% reserve, at 1 h to go.
  const at = Date.now(), held = rankSubscriptions("strong", [{ pool: "testy-b", headroom: 0.04, windows: [{ name: "five_hour", usedPct: 96, windowMin: 300, resetsAt: at / 1000 + 7200 }] }], { now: at, subscriptions: { "testy-b": { ...config.subscriptions["testy-b"], reserve: 0.2 } } });
  expect([held.ranked[0].usable, Math.round((Date.parse(held.ranked[0].room_at) - at) / 60000), held.note]).toEqual([0, 60, expect.stringContaining("testy-b in 1 h")]);
  // Ranked at that time it has room; a reset between the reading and the ranking is said, so launch asks again; and a reset
  // no date can hold is as none, and costs no other account its row.
  const shut5 = (resetsAt, usedPct = 100) => [{ pool: "testy-b", headroom: 1 - usedPct / 100, windows: [{ name: "five_hour", usedPct, windowMin: 300, resetsAt }] }, { pool: "testy", ...used(10) }];
  const rank5 = (usage, now, reserve = 0) => rankSubscriptions("strong", usage, { now, subscriptions: { ...config.subscriptions, "testy-b": { ...config.subscriptions["testy-b"], reserve } } }).ranked;
  const rowB = (rows) => rows.find((r) => r.subscription === "testy-b");
  for (const [pct, reserve] of [[96, 0.2], [80.5, 0.2], [99.99995, 0.000001]]) {
    const row = rowB(rank5(shut5(at / 1000 + 17990, pct), at, reserve));
    expect([pct, row.usable, rowB(rank5(shut5(at / 1000 + 17990, pct), Date.parse(row.room_at) + 1, reserve)).usable > 0]).toEqual([pct, 0, true]);
  }
  expect(Date.parse(rowB(rank5(shut5(at / 1000 - 1), at)).room_at) <= at).toBe(true);
  expect(rowB(rank5(shut5(at / 1000 - 3600), at)).room_at).toBeUndefined();
  expect([rank5(shut5(1e16), at).map((r) => r.subscription).sort(), rowB(rank5(shut5(1e16), at)).room_at]).toEqual([["claude", "testy", "testy-b"], undefined]);
  // Nothing is promised where a window does not say when it resets.
  const silent = rankSubscriptions("strong", [{ pool: "testy-b", headroom: 0, windows: [{ name: "five_hour", usedPct: 100, windowMin: 300, resetsAt: null }] }], config);
  expect([silent.ranked[0].room_at, silent.note.includes("room again")]).toEqual([undefined, false]);
  const week = await shutFor(2.001, 100);
  expect([week.r.subscription, week.note]).toEqual(["testy", expect.stringContaining("testy-b in 72 h")]);
  // A launch that stops for an answer hands back a rerun naming the account it chose, not the harness to choose again for.
  const t0 = taskFiles(), f0 = fakeHerdr(t0.dir, "testy"), advice0 = t0.flags.at(-1);
  writeFileSync(advice0, JSON.stringify({ ...JSON.parse(readFileSync(advice0, "utf8")), subscriptions: rankSubscriptions("strong", [{ pool: "testy-b", ...used(100) }, { pool: "testy", ...used(10) }], config), account_prints: { testy: accountsPrint("testy", config, {}) } }));
  const busy = async (a) => (a[0] === "pane" && a[1] === "process-info" ? { ok: true, data: { result: { process_info: { shell_pid: 1, foreground_process_group_id: 2, foreground_processes: [{ name: "vim", pid: 2 }] } } } } : f0.run(a));
  const asks = await launch(["--harness", "testy", "--name", "p1", ...t0.flags, "--pane", "w1:p1"], { env: { HERDR_ENV: "1" }, settings: () => ({ config }), run: busy, now: f0.now, sleep: f0.sleep });
  expect([asks.state, asks.subscription]).toEqual(["needs_input", "testy"]);
  const again = asks.next.find((n) => n.argv?.[1] === "launch").argv;
  expect([again[again.indexOf("--subscription") + 1], again.includes("--harness")]).toEqual(["testy", false]);
  // What launch cannot act on starts nothing.
  for (const [more, error] of [[[], "Give --harness <name>"], [["--harness", "testy", "--subscription", "testy"], "Use only one of --harness"], [["--harness", "testy-b"], "--harness must be one of"],
    [["--harness", "codex"], "the advice offers no codex account"], [["--subscription", "testy", "--account-why", "x".repeat(501)], "at most 500 characters"]]) {
    const { r, f } = await go(more);
    expect([r.ok, r.error, f.calls]).toEqual([false, expect.stringContaining(error), []]);
  }
  const bare = await launch(["--harness", "testy", "--name", "p1", "--model", "m"], { env: { HERDR_ENV: "1" }, settings: () => ({ config }) });
  expect(bare.error).toContain("--harness takes its account from the task's advice");
  const t = taskFiles("Another task."), other = await launch(["--harness", "testy", "--name", "p1", ...taskFiles().flags.slice(0, -1), t.flags.at(-1)], { env: { HERDR_ENV: "1" }, settings: () => ({ config }) });
  expect([other.error, other.next[0].argv?.[1]]).toEqual([expect.stringContaining("given on a different text"), "dispatch"]);
});

test("a launch counts toward its own subscription, and a turned-off or signed-out account is refused by its name", async () => {
  const ledger = join(scratch("accounts-counts"), "ledger.jsonl"), t = taskFiles();
  const cOff = loadConfig(configFile({ testy: sub({ accounts: { off: { folder: B, enabled: false } } }) })).config;
  const goOff = (kind) => launch(["--subscription", kind, "--name", "p1", ...t.flags, "--direction", "right", "--ledger", ledger], { env: { HERDR_ENV: "1" }, settings: () => ({ config: cOff }), run: fakeHerdr(t.dir, "testy").run });
  expect((await goOff("testy-off")).error).toContain("testy-off is turned off in your settings: turn it on with routr setup --enable testy-off");
  const c = loadConfig(configFile({ testy: sub({ accounts: { b: B, out: OUT } }) })).config;
  const go = (kind) => launch(["--subscription", kind, "--name", "p1", ...t.flags, "--direction", "right", "--ledger", ledger], { env: { HERDR_ENV: "1" }, settings: () => ({ config: c }), run: fakeHerdr(t.dir, "testy").run });
  expect((await go("testy-out")).error).toContain(`not signed in: run \`testy login\` with TESTY_HOME set to ${OUT}`);
  expect((await go("testy-b")).state).toBe("prompted");
  expect(ledgerRows(ledger).map((r) => [r.chose.subscription, r.chose.model, r.chose.effort, r.project, r.observed.backend, r.observed.name])).toEqual([["testy-b", "model-a", null, basename(t.dir), "pane", "p1"]]);
  // A pane worker's record keeps its account as every backend's does: what cleanup asks its harness is asked there.
  const herdr = fakeHerdr(t.dir, "testy"), run = async (a) => (a[0] === "pane" && a[1] === "get" ? { ok: true, data: { result: { pane: { pane_id: a[2], terminal_id: "term_p" } } } } : herdr.run(a));
  const kept = await launch(["--subscription", "testy-b", "--name", "p2", ...t.flags, "--direction", "right", "--ledger", join(scratch("accounts-kept"), "ledger.jsonl")], { env: { HERDR_ENV: "1" }, settings: () => ({ config: c }), run });
  expect(kept.state).toBe("prompted");
  expect(JSON.parse(readFileSync(join(kept.worker.run, "worker.json"), "utf8"))).toMatchObject({ backend: "pane", subscription: "testy-b", config_dir: B, default_folder: false });
});

test("in the Herdr app, the worker's record keeps its account, and its runner starts the harness with it over the caller's and the core's, or refuses where the home folder's default is another folder", async () => {
  const { config } = loadConfig(configFile(TESTY)), t = taskFiles(), seen = {}, at = {};
  let clock = 0;
  for (const [kind, name] of [["testy-b", "tb"], ["testy-home", "th"], ["testy", "tp"]]) {
    const r = await launch(["--subscription", kind, "--name", name, ...t.flags], { env: { ...CORE, TESTY_HOME: "/caller/testy" }, settings: () => ({ config }), hc: fakeHc(name), self: (a) => ["/bin/routr", ...a], now: () => (clock += 100), home: scratch("accounts-history") });
    expect([name, r.ok, r.error]).toEqual([name, true, undefined]);
    const dir = r.worker.run, w = JSON.parse(readFileSync(join(dir, "worker.json"), "utf8"));
    seen[name] = { start: r.start.env, subscription: w.subscription, config_dir: w.config_dir, default_folder: w.default_folder }; at[name] = [dir, w.id];
    rmSync(LOG, { force: true });
    const code = await runWorker(dir, w.id, { env: { ...process.env, TESTY_HOME: "/core/testy" }, say: () => {}, on: () => {}, begin: (cmd, args, opts, seams) => start(cmd, ["whoami"], { ...opts, stdio: "ignore" }, seams) });
    seen[name].ran = [code, started().map((s) => s.dir)];
  }
  expect(seen.tb).toEqual({ start: { TESTY_HOME: "<forwarded>", BAGGAGE: "<forwarded>", ROUTR_WORKER: "1" }, subscription: "testy-b", config_dir: B, default_folder: false, ran: [0, [B]] });
  expect(seen.th).toEqual({ start: { TESTY_HOME: null, BAGGAGE: "<forwarded>", ROUTR_WORKER: "1" }, subscription: "testy-home", config_dir: join(home(), ".testy"), default_folder: true, ran: [0, [null]] });
  // A harness's own entry beside extra accounts: the folder the caller's environment named, not the core's.
  expect(seen.tp).toEqual({ start: { TESTY_HOME: "<forwarded>", BAGGAGE: "<forwarded>", ROUTR_WORKER: "1" }, subscription: "testy", config_dir: resolve("/caller/testy"), default_folder: false, ran: [0, [resolve("/caller/testy")]] }); // on Windows, with its drive
  const file = join(at.th[0], "worker.json"), data = readFileSync(file, "utf8");
  writeFileSync(file, JSON.stringify({ ...JSON.parse(data), default_folder: "true" }));
  const failures = [];
  try {
    expect(await runWorker(...at.th, { say: (s) => failures.push(s), on: () => {}, begin: () => { throw new Error("started"); } })).toBe(2);
    expect(failures[0]).toContain("invalid default_folder");
  } finally { writeFileSync(file, data); }
  // Its runner in a core whose home folder is another: the refusal, said, and nothing started.
  const was = [process.env.HOME, process.env.USERPROFILE], said = [];
  process.env.HOME = process.env.USERPROFILE = scratch("accounts-other-home");
  try { expect(await runWorker(...at.th, { say: (s) => said.push(s), on: () => {}, begin: () => { throw new Error("started"); } })).toBe(2); } finally { [process.env.HOME, process.env.USERPROFILE] = was; }
  expect(said).toEqual([expect.stringMatching(/^routr: testy-home's folder .+ was its harness's default when it was launched, .+; nothing was started$/)]);
});

const FAKE_CLAUDE = `
const fs = require("node:fs"), a = process.argv.slice(2);
if (a[0] === "auth") { console.log(JSON.stringify({ loggedIn: process.env.CLAUDE_CONFIG_DIR !== "/signed-out", authMethod: "claude.ai" })); process.exit(0); }
if (a.includes("/usage")) { console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 0, result: "Current session: " + (process.env.CLAUDE_CONFIG_DIR ? 20 : 60) + "% used\\nCurrent week (all models): 10% used" })); process.exit(0); }
if (!a.includes("--input-format")) process.exit(0);
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(process.env.CLAUDE_CONFIG_DIR ?? null) + "\\n");
const sid = a.includes("--resume") ? a[a.indexOf("--resume") + 1] : "11111111-2222-3333-4444-555555555555";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
let buf = "";
process.stdin.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\\n")) >= 0) { buf = buf.slice(i + 1); out({ type: "system", subtype: "init", session_id: sid }); out({ type: "result", subtype: "success", is_error: false, result: "VERDICT: done" }); } });
process.stdin.on("end", () => process.exit(0));
`;
test("outside herdr, every turn of a worker runs on its account, whoever sends the next message and from whatever environment", async () => {
  const root = mkdtempSync(join(process.platform === "darwin" ? "/tmp" : tmpdir(), "rs-")), bin = join(root, "bin"), work = join(root, "work");
  for (const d of [bin, work, join(root, ".config", "routr")]) mkdirSync(d, { recursive: true });
  fakeExecutable(bin, "claude", FAKE_CLAUDE);
  writeFileSync(join(root, ".config", "routr", "config.json"), JSON.stringify({ subscriptions: { claude: sub({ accounts: { team: WORK, mine: "~/.claude" } }) } }));
  const task = join(root, "task.md"), more = join(root, "more.md"); writeFileSync(task, "Rename foo to bar in x.js."); writeFileSync(more, "Also rename baz.");
  const env = cliEnv(root, { PATH: [bin, dirname(process.execPath)].join(delimiter), ROUTR_NO_UPDATE: "1" });
  for (const k of Object.keys(env)) if (/^(HERDR_|HC_|CLAUDECODE$|CLAUDE_CODE_|CLAUDE_CONFIG_DIR$|SANDBOX_RUNTIME$|CODEX_|TRACEPARENT$|TRACESTATE$|BAGGAGE$)/i.test(k)) delete env[k];
  const cli = (args, over = {}) => { const r = Bun.spawnSync([process.execPath, SCRIPT, ...args], { cwd: work, env: { ...env, ...over }, stdin: "ignore" }); try { return JSON.parse(r.stdout.toString()); } catch { return { raw: r.stdout.toString() + r.stderr.toString() }; } };
  const advice = join(root, "advice.json"), dispatched = cli(["dispatch", "--task-file", task]); writeFileSync(advice, JSON.stringify(dispatched));
  const room = (r) => Object.fromEntries(r.subscriptions.ranked.map((s) => [s.subscription, s.headroom]));
  expect([room(dispatched), room(cli(["usage"]))]).toEqual(Array(2).fill({ "claude-team": 0.8, "claude-mine": 0.4 })); // claude itself is claude-mine's login here: ranked once
  const one = cli(["usage", "claude-team"]);
  expect([one.ok, one.subscription, room(one)]).toEqual([true, "claude-team", { "claude-team": 0.8 }]);
  const state = (n) => { try { return JSON.parse(readFileSync(join(root, ".local", "state", "routr", "workers", n, "state.json"), "utf8")).state; } catch { return null; } };
  const settled = async (n) => { for (let i = 0; i < 300; i++) { if (state(n) && !["working", "waiting", "starting"].includes(state(n))) return true; await Bun.sleep(50); } return false; };
  const turns = {};
  rmSync(join(root, ".cache", "routr", "signed-in.json"), { force: true }); // every launch and send below asks again
  try {
    for (const kind of ["claude-team", "claude-mine", "claude"]) {
      const log = join(root, `${kind}.jsonl`), at = { FAKE_LOG: log }, from = (dir) => ({ ...at, CLAUDE_CONFIG_DIR: kind === "claude" ? dir : "/signed-out" });
      const l = cli(["launch", "--subscription", kind, "--name", `w-${kind}`, "--model", "haiku", "--task-file", task, "--advice", advice], from("/launcher/claude"));
      expect([kind, l.state, l.error, l.start.env.CLAUDE_CONFIG_DIR]).toEqual([kind, "prompted", undefined, { "claude-team": "<forwarded>", "claude-mine": null, claude: "<forwarded>" }[kind]]);
      expect(cli(["wait", "--name", `w-${kind}`, "--timeout", "20000ms"], at).state).toBe("finished");
      expect(await settled(`w-${kind}`)).toBe(true);
      expect(cli(["send", "--name", `w-${kind}`, "--kind", "other", "--task-file", more], from("/sender/claude")).state).toBe("resumed");
      expect(cli(["wait", "--name", `w-${kind}`, "--timeout", "20000ms"], at).state).toBe("finished");
      expect(await settled(`w-${kind}`)).toBe(true);
      turns[kind] = readFileSync(log, "utf8").trim().split("\n").map((x) => JSON.parse(x));
    }
    expect(turns["claude-team"]).toEqual([WORK, WORK]);
    expect(turns["claude-mine"]).toEqual([null, null]);
    expect(turns.claude).toEqual(Array(2).fill(resolve(work, "/launcher/claude"))); // its session is in the folder it was launched on
  } finally { for (const kind of ["claude-team", "claude-mine", "claude"]) { cli(["stop", "--name", `w-${kind}`]); cli(["cleanup", "--worker", `w-${kind}`]); } rmSync(root, { recursive: true, force: true }); }
}, 120000);

test("launch refuses an account's name that its advice ranked from another folder: dispatch --config another file, or accounts changed since", () => {
  const root = mkdtempSync(join(process.platform === "darwin" ? "/tmp" : tmpdir(), "rs-")), bin = join(root, "bin"), work = join(root, "work"), started = join(root, "started.jsonl");
  for (const d of [bin, work, join(root, ".config", "routr")]) mkdirSync(d, { recursive: true });
  fakeExecutable(bin, "claude", FAKE_CLAUDE);
  const file = (name, folder, over = {}) => { const path = join(root, name); writeFileSync(path, JSON.stringify({ subscriptions: { claude: sub({ accounts: { work: folder }, ...over }) } })); return path; };
  const DEFAULT = join(".config", "routr", "config.json"), other = file("other.json", B), tuned = file("tuned.json", WORK, { reserve: 0.3 });
  writeFileSync(join(root, "none.json"), JSON.stringify({ subscriptions: { claude: sub() } }));
  file(DEFAULT, WORK);
  const task = join(root, "task.md"); writeFileSync(task, "Rename foo to bar in x.js.");
  const env = cliEnv(root, { PATH: [bin, dirname(process.execPath)].join(delimiter), ROUTR_NO_UPDATE: "1", FAKE_LOG: started });
  for (const k of Object.keys(env)) if (/^(HERDR_|HC_|CLAUDECODE$|CLAUDE_CODE_|CLAUDE_CONFIG_DIR$|SANDBOX_RUNTIME$|CODEX_|TRACEPARENT$|TRACESTATE$|BAGGAGE$)/i.test(k)) delete env[k];
  const cli = (args) => { const r = Bun.spawnSync([process.execPath, SCRIPT, ...args], { cwd: work, env, stdin: "ignore" }); return { r: JSON.parse(r.stdout.toString()), code: r.exitCode }; };
  const save = (name, advice) => { const path = join(root, `${name}.advice.json`); writeFileSync(path, JSON.stringify(advice)); return path; };
  const advised = (name, ...config) => { const { r } = cli(["dispatch", ...config, "--task-file", task]); return { r, path: save(name, r) }; };
  const go = (kind, advice, ...more) => cli(["launch", "--subscription", kind, "--name", "w1", "--model", "haiku", "--task-file", task, "--advice", advice, ...more]);
  const REFUSED = "--advice ranked claude-work from a different folder than this launch would start; dispatch the exact task again, without --config";
  try {
    const mine = advised("mine"), others = advised("others", "--config", other), same = advised("same", "--config", tuned);
    // Advice names each extra account's folder as a fingerprint, never its path.
    expect([mine.r.accounts, same.r.accounts, others.r.accounts]).toEqual([{ "claude-work": folderSha(WORK) }, { "claude-work": folderSha(WORK) }, { "claude-work": folderSha(B) }]);
    const real = join(root, "acct"), link = join(root, "acct-link"); mkdirSync(real); symlinkSync(real, link, "junction");
    expect(folderSha(link)).toBe(folderSha(real));
    expect([folderSha(B), Object.hasOwn(advised("none", "--config", join(root, "none.json")).r, "accounts"), COMMANDS.dispatch.contract.fields.includes("accounts")]).toEqual([expect.stringMatching(/^[a-f0-9]{12}$/), false, true]);
    const refused = go("claude-work", others.path);
    expect([refused.code, refused.r.ok, refused.r.state, refused.r.error, refused.r.advice]).toEqual([1, false, "failed", REFUSED, { file: others.path, matches: false }]);
    expect(refused.r.next.map((n) => n.argv)).toEqual([["routr", "dispatch", "--task-file", task]]); // the step every advice refusal gives: dispatch again, on the default config
    expect([existsSync(started), existsSync(join(root, ".local", "state", "routr", "workers", "w1"))]).toEqual([false, false]);
    expect(go("claude-work", others.path, "--dry-run").r).toMatchObject({ ok: false, state: "planned", error: REFUSED });
    // Taken as before: the same folder from another file, the harness's own entry, and advice that names no folder for it (an older routr's).
    const older = save("older", { ...others.r, accounts: undefined });
    for (const [kind, advice] of [["claude-work", mine.path], ["claude-work", same.path], ["claude", others.path], ["claude-work", older]]) expect([kind, advice, go(kind, advice, "--dry-run").r.error]).toEqual([kind, advice, undefined]);
    // The default file's own accounts changed since dispatch: the name is another folder now.
    file(DEFAULT, B);
    expect([go("claude-work", mine.path, "--dry-run").r.error, go("claude-work", others.path, "--dry-run").r.error]).toEqual([REFUSED, undefined]);
    // record takes the same advice and keeps none of it.
    expect(cli(["record", "--advice", others.path, "--task-file", task, "--subscription", "claude-work", "--model", "haiku", "--effort", "default", "--verdict", "blocked", "--check", "none"]).r.ok).toBe(true);
    expect(readFileSync(join(root, ".local", "share", "routr", "ledger.jsonl"), "utf8")).not.toContain(folderSha(B));
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 60000);

test("a subscription name of the user's own never leaves the machine: telemetry sends an extra account as its harness, OpenTelemetry a harness's name or other, and no reading of it; its effort is read from its harness's settings", async () => {
  const { telemetryRows } = await import("../../src/observability/telemetry.ts");
  const [sent] = telemetryRows([row({ chose: { subscription: "claude-team", model: "m", effort: "high", level: "standard" }, headroom: { "claude-team": { usable: 0.3, usage: "live" } } })], "install-a");
  expect(sent.chose.subscription).toBe("claude");
  expect(JSON.stringify(sent)).not.toContain("claude-team");
  expect(telemetryRows([row({ chose: { subscription: "mine-team", model: "m", effort: "high", level: "standard" } })], "install-a")[0].chose.subscription).toBe("other");
  const f = install("http://127.0.0.1:4318"), reading = summarize({ pool: "claude-team", source: "claude /usage", ts: T, nowSec: T + 1, windows: [{ name: "five_hour", usedPct: 25 }] });
  await commandTrace("usage", { config: f.config, env: {}, otel: f.opts }, () => usageSpans(async () => [reading]));
  const queued = existsSync(f.root) ? (await Array.fromAsync(new Bun.Glob("**/*").scan({ cwd: f.root, onlyFiles: true }))).map((p) => readFileSync(join(f.root, p), "utf8")).join("\n") : "";
  expect(queued).not.toContain("claude-team");
  const config = { subscriptions: { claude: sub({ default_effort: "high", accounts: { team: "~/claude-team" } }), grok: sub() } };
  const loaded = loadConfig(configFile(config.subscriptions)).config;
  expect(resolveEffort({ subscription: "claude-team", model: "m", effort: "default" }, loaded)).toEqual({ effort: "high", effort_from: "config default" });
  expect(resolveEffort({ subscription: "grok", model: "grok-4.7-medium-fast", effort: null }, loaded)).toEqual({ effort: "medium", effort_from: "model id" });
});

test("setup --force rebuilds the settings and keeps accounts", async () => {
  const { setup } = await import("../../src/setup/setup.ts");
  const path = join(scratch("accounts-setup"), "config.json");
  const before = { subscriptions: { claude: sub({ accounts: { team: "~/claude-team", work: "~/.claude-work" } }), codex: sub({ default_model: "m", accounts: { b: "~/codex-b" } }), grok: sub() } };
  writeFileSync(path, JSON.stringify(before));
  const inspect = async () => ({ harnesses: Object.fromEntries(["claude", "codex", "grok", "agy", "kiro"].map((n) => [n, { installed: n === "claude", signed_in: n === "claude", models: [], usage_class: "included" }])),
    config: { path, exists: true, subscriptions: Object.keys(before.subscriptions), off: [], notes: [], problems: [] }, decision: [{ works: true }], herdr: { path: "/bin/herdr", inside_session: true, skill: true }, core: { path: null },
    skill: [{ where: "~/.agents/skills/routr", version: "0.0.0-dev" }, { name: "routr-orchestrate", where: "~/.agents/skills/routr-orchestrate", version: "0.0.0-dev" }],
    auto_update: { on: false, why_off: "running from source", channel: "stable" }, next_steps: [] });
  const r = await setup(["--config", path, "--yes", "--force"], { inspect, install: () => {}, share: () => {}, key: async () => ({ ok: true }), hasKey: () => true, print: () => {} });
  expect(r.ok).toBe(true);
  const saved = JSON.parse(readFileSync(path, "utf8"));
  expect([saved.subscriptions.claude.accounts, saved.subscriptions.codex?.accounts]).toEqual([{ team: "~/claude-team", work: "~/.claude-work" }, { b: "~/codex-b" }]);
});

test("doctor's text lists a harness's models under the sign-in they were read through", async () => {
  const { render } = await import("../../src/setup/doctor.ts");
  const out = "not signed in: run `claude auth login`";
  const report = (harnesses, accounts) => ({ runtime: "routr 0.0.0-dev (from source)", from_source: true, core: { path: null, inside_terminal: false }, herdr: { path: "/bin/herdr", skill: true }, skill: [], harnesses, accounts, decision: [],
    config: { path: "/c.json", exists: true, subscriptions: [...Object.keys(harnesses), ...Object.keys(accounts)], off: ["codex-off"], problems: [], notes: [] }, auto_update: { on: false, why_off: "running from source" }, next_steps: [] });
  const text = (r) => render(r).replace(/\x1b\[[0-9;]*m/g, "").split("\n");
  const under = (lines, start) => { const i = lines.findIndex((l) => l.includes(start)); return i < 0 ? "absent" : (lines[i + 1] ?? "").trim(); };
  const lines = text(report({
    claude: { command: "claude", installed: true, signed_in: false, sign_in: `\`claude\` ${out}`, models: ["haiku", "sonnet"] },
    codex: { command: "codex", installed: true, signed_in: false, sign_in: "`codex` not signed in: run `codex login`", models: ["c-1"] },
    grok: { command: "grok", installed: true, signed_in: true, usage: "live: 80% left", models: ["g-1"] },
    kiro: { command: "kiro-cli", installed: true, signed_in: false, sign_in: "`kiro-cli` not signed in", models: null },
  }, {
    "claude-out": { harness: "claude", signed_in: false, sign_in: out }, "claude-work": { harness: "claude", signed_in: true, usage: "69% left" }, "claude-max": { harness: "claude", signed_in: true, usage: "50% left" },
    "codex-off": { harness: "codex", signed_in: true, usage: "10% left" }, "grok-b": { harness: "grok", signed_in: true, usage: "20% left" },
  }));
  // Signed out on its own: not under its own line, but under its first account signed in, and under no other.
  expect(under(lines, "claude  `claude` found, but")).not.toStartWith("models:");
  expect(under(lines, "claude-work claude account")).toBe("models: haiku, sonnet");
  expect([under(lines, "claude-out claude account"), under(lines, "claude-max claude account")].some((l) => l.startsWith("models:"))).toBe(false);
  // That account may be one turned off: the list was read through it all the same.
  expect(under(lines, "codex-off codex account")).toBe("models: c-1");
  // Signed in on its own: under its own line, and not under its account.
  expect([under(lines, "grok    `grok` found"), under(lines, "grok-b grok account").startsWith("models:")]).toEqual(["models: g-1", false]);
  expect(lines.filter((l) => l.trim().startsWith("models:")).length).toBe(3); // each list once; none where none was read
  // A list too long to show names where the rest is: the harness's own command under its own sign-in; under an
  // account, this answer's JSON, since that command would ask the default login, the one signed out.
  const many = Array.from({ length: 15 }, (_, i) => `m-${i}`);
  const long = text(report({ codex: { command: "codex", installed: true, signed_in: false, sign_in: "`codex` not signed in: run `codex login`", models: many }, grok: { command: "grok", installed: true, signed_in: true, usage: "live: 80% left", models: many } },
    { "codex-b": { harness: "codex", signed_in: true, usage: "10% left" } }));
  expect(under(long, "codex-b codex account")).toBe(`models: ${many.slice(0, 12).join(", ")}, … (15 in all; this command with \`--json\` has the rest)`);
  expect(under(long, "grok    `grok` found")).toBe(`models: ${many.slice(0, 12).join(", ")}, … (15 in all; run \`grok models\` for the rest)`);
});

test("routr statusline saves one snapshot per folder Claude Code runs with: the default folder's where it always was", () => {
  const dir = scratch("accounts-statusline"), cache = join(dir, ".cache/routr");
  const runWith = (env) => {
    rmSync(cache, { recursive: true, force: true });
    Bun.spawnSync([process.execPath, SCRIPT, "statusline"], { env: cliEnv(dir, { CLAUDE_CONFIG_DIR: env }), stdin: Buffer.from(JSON.stringify({ model: { display_name: "Claude" }, rate_limits: { five_hour: { used_percentage: 10 } } })) });
    return readdirSync(cache).filter((f) => f.startsWith("claude-usage"));
  };
  expect([runWith(WORK), runWith(undefined), runWith(join(dir, ".claude"))]).toEqual([[`claude-usage-${folderSha(WORK)}.json`], ["claude-usage.json"], ["claude-usage.json"]]);
});

test("a pane launch for an account that stops at a startup question offers a fresh launch, and hands no task to the agent in the pane", async () => {
  const { config } = loadConfig(configFile(TESTY)), t = taskFiles(), f = fakeHerdr(t.dir, "testy"), ledger = join(scratch("accounts-row"), "ledger.jsonl"), o = { env: { HERDR_ENV: "1" }, settings: () => ({ config }), now: f.now, sleep: f.sleep };
  let gets = 0;
  o.run = async (a) => (a[0] === "agent" && a[1] === "get" ? { ok: true, data: { result: { agent: { agent: "testy", agent_status: gets++ ? "idle" : "blocked", cwd: t.dir } } } }
    : a[0] === "agent" && a[1] === "explain" ? { ok: true, data: { result: { state: "blocked", matched_rule: { id: "trust_folder" } } } } : f.run(a));
  const stop = async (kind) => { gets = 0; const r = await launch(["--subscription", kind, "--name", "p1", ...t.flags, "--direction", "right", "--ledger", ledger], o); return { r, again: r.next.find((n) => n.kind === "run" && n.argv[1] === "launch").argv }; };
  const own = await stop("testy"), first = await stop("testy-home");
  for (const s of [own, first]) expect([s.r.state, s.again.filter((a) => ["--pane", "--continue"].includes(a)), s.again.slice(-2)]).toEqual(["needs_input", [], ["--cwd", t.dir]]);
  expect(await launch([...first.again.slice(2), "--pane", first.r.pane, "--continue"], o)).toMatchObject({ ok: false, state: "needs_input", needs_input: { why: expect.stringContaining("not one launch can tell is testy-home") } });
  // Nor does the rerun of a harness's own entry once the settings hold no other account.
  gets = 1;
  const alone = await launch(["--subscription", "testy", "--name", "p9", ...t.flags, "--pane", first.r.pane, "--continue"], { ...o, settings: () => ({ config: loadConfig(configFile({ testy: sub() })).config }) });
  expect([alone.state, alone.needs_input?.why]).toEqual(["needs_input", expect.stringContaining("not one launch can tell is testy")]);
  expect([f.text().filter((c) => c.includes("agent prompt")), ledgerRows(ledger)]).toEqual([[], []]);
});

test("routr board ranks an account from its kept reading, and leaves a signed-out one out by its harness's step", async () => {
  const { boardCommand } = await import("../../src/views/board.ts");
  const { config } = loadConfig(configFile({ testy: sub({ accounts: { b: B, out: OUT } }) })), dir = scratch("accounts-board");
  // Kept as a live read keeps them: each sign-in answer and reading under its own source key, in routr's own cache.
  for (const n of ["testy", "testy-b", "testy-out"]) { const a = accountOf(n, config); await signIn(a ?? n, { fresh: true }); fileStore().put(sourceKey(n, config), { source: "testy usage", takenAt: Date.now() / 1000, windows: [{ name: "week", usedPct: 20 }] }, undefined); }
  const b = await boardCommand([], config, { ledger: join(dir, "ledger.jsonl") });
  expect([b.subscriptions.ranked.map((r) => r.subscription), b.subscriptions.excluded]).toEqual([["testy", "testy-b"], [{ subscription: "testy-out", why: `not signed in: run \`testy login\` with TESTY_HOME set to ${OUT}` }]]);
});

test("smoke:usage reads each extra account after the harnesses, as its harness is, with its folder", async () => {
  const { smokeUsage } = await import("../../scripts/smoke-usage.mjs");
  const { config } = loadConfig(configFile(TESTY)), asked = [], lines = [];
  const live = { testy: async (a) => summarize({ pool: "testy", source: "testy usage", ts: T, nowSec: T, windows: [{ name: "week", usedPct: a?.dir === B ? 20 : 50 }] }) };
  await smokeUsage({ config, live, ready: async (n) => { asked.push(n.env ?? n); return null; }, billing: async () => ({ billing: null, not: null }), log: (l) => lines.push(l.replace(/ \([^)]*, [\d.]+ s\)$/, "")) });
  expect([asked, lines]).toEqual([["testy", { TESTY_HOME: B }, { TESTY_HOME: null }], ["testy: ok: 50% left", "testy-b: ok: 80% left", "testy-home: ok: 50% left"]]);
  // Its billing is what its own sign-in answer says, and the step for one signed out names its folder.
  lines.length = 0; await smokeUsage({ config: loadConfig(configFile({ testy: sub({ accounts: { out: OUT } }) })).config, live, ready: async () => null, log: (l) => lines.push(l.replace(/ \([^)]*, [\d.]+ s\)$/, "")) });
  expect(lines).toEqual(["testy: ok: 50% left", `testy-out: not signed in: run \`testy login\` with TESTY_HOME set to ${OUT}, not read`]);
});

test("models by work level are loaded as a whole table with bad entries left out", () => {
  const basic = { model: "custom" }, strong = { model: "family-high", effort: "as-Typed" };
  const { config, notes } = loadConfig(configFile({
    claude: sub({ by_level: { basic, standard: { model: 1 }, strong, wrong: { model: "unused" } }, accounts: {
      work: WORK, none: { folder: OUT, by_level: null }, own: { folder: B, by_level: { standard: { model: "custom", effort: 4 } } },
      invalid: { folder: resolve("/acct/invalid"), by_level: [] }, empty: { folder: resolve("/acct/empty"), by_level: {} },
    } }),
    codex: sub({ by_level: "wrong" }), grok: sub({ by_level: { basic: null, standard: {}, strong: { model: "g-high", effort: "low" } } }),
    // An effort a launch would refuse beside its model is left out, and a model of no characters is no entry.
    agy: sub({ by_level: { basic: { model: " " }, standard: { model: "m", effort: "high" }, strong: [] } }),
    // Launch would read one that starts with a dash as a flag, so advice must not fill it into a launch command.
    kiro: sub({ by_level: { basic: { model: "-m", effort: "high" }, strong: { model: "m", effort: "-e" } } }),
  }));
  const table = { basic, strong };
  expect(Object.fromEntries(Object.entries(config.subscriptions).map(([n, s]) => [n, s.by_level]))).toEqual({
    claude: table, "claude-work": table, "claude-none": null, "claude-own": { standard: { model: "custom" } }, "claude-invalid": table, "claude-empty": {}, codex: null, grok: { strong: { model: "g-high" } }, agy: { standard: { model: "m" } }, kiro: { strong: { model: "m" } },
  });
  expect(notes).toEqual([
    "subscriptions.claude.by_level.standard: must be an object with a string model, so it is left out",
    "subscriptions.claude.by_level.wrong: is not a work level, so it is left out",
    "subscriptions.codex.by_level: must be an object, so it is left out",
    ...["basic", "standard"].map((l) => `subscriptions.grok.by_level.${l}: must be an object with a string model, so it is left out`),
    "subscriptions.grok.by_level.strong.effort: g-high already ends in an effort, so it is left out",
    "subscriptions.agy.by_level.basic: must be an object with a string model, so it is left out",
    "subscriptions.agy.by_level.standard.effort: Antigravity takes no separate effort, so it is left out",
    "subscriptions.agy.by_level.strong: must be an object with a string model, so it is left out",
    "subscriptions.kiro.by_level.basic: has a model that starts with a dash, so it is left out",
    "subscriptions.kiro.by_level.strong.effort: starts with a dash, so it is left out",
    "subscriptions.claude.accounts.own.by_level.standard.effort: must be a string, so it is left out",
    "subscriptions.claude.accounts.invalid.by_level: must be an object, so it is left out",
  ]);
});

test("doctor's default_model line is the harness's alone: an extra account takes its harness's settings", () => {
  const dir = scratch("accounts-doctor"), doc = JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, "doctor", "--json", "--config", configFile({ claude: sub({ accounts: { work: WORK } }) })], { env: cliEnv(dir, { PATH: dir, ROUTR_NO_UPDATE: "1" }) }).stdout.toString());
  expect(doc.config.notes.filter((n) => n.includes("default_model"))).toEqual(["subscriptions.claude: no default_model set; the orchestrator will pick from the harness's live list"]);
}, 60_000); // starts doctor, a process with harness probes: slow on Windows

test("doctor warns for unavailable everyday and per-level models through the same list check", async () => {
  const { inspect } = await import("../../src/setup/doctor.ts");
  HARNESSES.testy.models = async () => ["available"];
  try {
    const doc = await inspect({ quiet: true, configPath: configFile({ testy: sub({ default_model: "old", by_level: { basic: { model: "old" }, strong: { model: "available" } }, accounts: {
      b: B, home: { folder: WORK, by_level: { standard: { model: "other-old" } } },
    } }) }) });
    expect(doc.config.problems).toEqual([
      'subscriptions.testy.default_model "old" is not in the harness\'s current model list: routr setup --model testy=<id>',
      'subscriptions.testy.by_level.basic.model "old" is not in the harness\'s current model list: routr setup --basic testy=<id>',
      'subscriptions.testy.accounts.home.by_level.standard.model "other-old" is not in the harness\'s current model list: routr setup --standard testy-home=<id>',
    ]);
  } finally { delete HARNESSES.testy.models; }
});

test("doctor asks each extra account afresh with its folder: a signed-in harness does not hide a signed-out account, which gets its own step", () => {
  const dir = scratch("accounts-doctor");
  fakeExecutable(dir, "claude", `console.log(JSON.stringify({ loggedIn: process.env.CLAUDE_CONFIG_DIR !== ${JSON.stringify(WORK)} }));`);
  // Kept as signed in a moment ago: doctor asks again.
  mkdirSync(join(dir, ".cache/routr"), { recursive: true }); writeFileSync(join(dir, ".cache/routr/signed-in.json"), JSON.stringify({ "claude-work": { ts: Date.now() / 1000, state: "yes" } }));
  const doc = JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, "doctor", "--json", "--config", configFile({ claude: sub({ accounts: { work: WORK } }) })], { env: cliEnv(dir, { PATH: dir, ROUTR_NO_UPDATE: "1" }) }).stdout.toString());
  expect([doc.harnesses.claude.signed_in, doc.accounts["claude-work"].signed_in]).toEqual([true, false]);
  expect(doc.next_steps).toContain(`claude-work is set up in routr but gets no work: not signed in: run \`claude auth login\` with CLAUDE_CONFIG_DIR set to ${WORK}`);
}, 60_000); // starts doctor, a process with harness probes: slow on Windows

test("a second inspection in one run reads a harness's models again when the sign-in it reads through changed: a removed account's list is not shown as the next one's", () => {
  const dir = scratch("accounts-removed"), path = configFile({ codex: sub({ accounts: { b: CODEX_B, c: OUT } }) });
  fakeExecutable(dir, "codex", `const a = process.argv.slice(2), b = process.env.CODEX_HOME === ${JSON.stringify(CODEX_B)}, c = process.env.CODEX_HOME === ${JSON.stringify(OUT)};
if (a[0] === "login") { console.log(b || c ? "Logged in using ChatGPT" : "Not logged in"); process.exit(b || c ? 0 : 1); }
a[0] === "debug" ? console.log(JSON.stringify({ models: [{ slug: b ? "m-b" : c ? "m-c" : "m-own" }] })) : process.exit(1);`);
  const x = Bun.spawnSync([process.execPath, SCRIPT, "setup", "--yes", "--remove-account", "codex-b", "--config", path], { env: cliEnv(dir, { PATH: dir, ROUTR_NO_UPDATE: "1" }) });
  const lines = x.stdout.toString().split("\n"), at = lines.findIndex((l) => l.includes("codex-c codex account"));
  expect([x.exitCode, at > -1, lines[at + 1]?.trim()]).toEqual([0, true, "models: m-c"]); // not m-b, read before codex-b was removed
}, 60_000);

test("a harness signed out on its own lists its models through its first signed-in account, so doctor shows them and setup takes its settings, turned off too", async () => {
  const dir = scratch("accounts-doctor"), path = configFile({ claude: sub({ enabled: false, accounts: { work: WORK, out: { folder: OUT, enabled: false } } }), codex: sub({ accounts: { b: CODEX_B, c: OUT } }) });
  fakeExecutable(dir, "codex", `const a = process.argv.slice(2), b = process.env.CODEX_HOME === ${JSON.stringify(CODEX_B)}, c = process.env.CODEX_HOME === ${JSON.stringify(OUT)};
if (a[0] === "login") { console.log(b || c ? "Logged in using ChatGPT" : "Not logged in"); process.exit(b || c ? 0 : 1); }
a[0] === "debug" ? console.log(JSON.stringify({ models: [{ slug: b ? "m-b" : c ? "m-c" : "m-own" }] })) : process.exit(1);`);
  fakeExecutable(dir, "claude", `const a = process.argv.slice(2), w = process.env.CLAUDE_CONFIG_DIR === ${JSON.stringify(WORK)};
a[0] === "auth" ? console.log(JSON.stringify({ loggedIn: w })) : a[0] === "--help" ? console.log("  --model <model>  an alias for the latest model (e.g. '" + (w ? "m-work" : "m-own") + "')") : process.exit(1);`);
  const doc = JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, "doctor", "--json", "--config", path], { env: cliEnv(dir, { PATH: dir, ROUTR_NO_UPDATE: "1" }) }).stdout.toString());
  expect(["claude", "codex"].map((n) => [doc.harnesses[n].signed_in, doc.harnesses[n].models])).toEqual([[false, ["m-work"]], [false, ["m-b"]]]);
  expect([doc.accounts["claude-out"].signed_in, doc.next_steps.filter((s) => s.startsWith("claude-out"))]).toEqual([false, []]); // turned off: no step of its own
  const text = Bun.spawnSync([process.execPath, SCRIPT, "doctor", "--config", path], { env: cliEnv(dir, { PATH: dir, ROUTR_NO_UPDATE: "1" }) }).stdout.toString();
  expect(text.split("\n").filter((l) => /claude-(work|out) /.test(l)).map((l) => l.trim().split(" · ")[0].slice(0, 2) + " " + l.includes("turned off in your settings"))).toEqual(["ok false", "-- true"]); // its harness is off; each account is on or off on its own
  expect(text).toContain("routr setup --enable claude-out");
  const { guided } = await import("../../src/setup/setup-guided.ts"), offered = [];
  await guided({ ui: { style: { dim: (s) => s }, glyphs: { arrow: "→" }, line() {}, note() {}, multiselect: async (q) => { offered.push(...q.options); return ["codex"]; }, search: async () => "", select: async (q) => q.initial,
    confirm: async () => false, text: async () => "" }, r: doc, config: null, efforts: async () => null });
  expect(offered.filter((o) => !o.disabled).map((o) => o.value)).toContain("codex");
  const { setup } = await import("../../src/setup/setup.ts");
  const r = await setup(["--config", path, "--yes", "--force", "--model", "codex=m-b", "--enable", "claude"], { inspect: async () => doc, install: () => {}, share: () => {}, key: async () => ({ ok: true }), hasKey: () => true, print: () => {} });
  const saved = JSON.parse(readFileSync(path, "utf8")).subscriptions;
  expect([r.ok, r.error, r.skipped.filter((x) => x.includes("left out")), saved.codex, saved.claude.enabled]).toEqual([true, undefined, [], expect.objectContaining({ default_model: "m-b", accounts: { b: CODEX_B, c: OUT } }), true]);
}, 60_000); // starts doctor, a process with harness probes: slow on Windows

test("routr setup adds an account once its folder is signed in, and its flags give it settings of its own, written under its harness", async () => {
  const dir = scratch("accounts-setup"), path = configFile({ claude: sub({ default_model: "m-own" }) });
  fakeExecutable(dir, "claude", `const a = process.argv.slice(2), d = process.env.CLAUDE_CONFIG_DIR, w = d === ${JSON.stringify(dir)} || d === ${JSON.stringify(WORK)};
a[0] === "auth" ? console.log(JSON.stringify({ loggedIn: w })) : a[0] === "--help" ? console.log("  --model <model>  an alias for the latest model (e.g. 'm-own')\\n  --effort <level>  (low, medium, high)") : process.exit(1);`);
  const env = cliEnv(dir, { PATH: dir, CLAUDE_CONFIG_DIR: dir, ROUTR_NO_UPDATE: "1" });
  const doctor = () => JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, "doctor", "--json", "--config", path], { env }).stdout.toString());
  const asked = [], { setup } = await import("../../src/setup/setup.ts");
  const run = async (flags) => setup(["--config", path, "--yes", ...flags], { inspect: async () => doctor(), install: () => {}, share: () => {}, key: async () => ({ ok: true }), hasKey: () => true, print: () => {}, efforts: async () => ["low", "medium", "high"],
    accountSignIn: async (a) => { asked.push(a.env); return { state: a.dir === WORK ? "yes" : "no" }; } });
  const saved = () => JSON.parse(readFileSync(path, "utf8")).subscriptions.claude;
  // Not signed in from that folder: refused with the command to run, and nothing written. routr never signs in.
  expect((await run(["--account", `claude-out=${OUT}`])).error).toBe(`--account claude-out=…: not signed in: run \`claude auth login\` with CLAUDE_CONFIG_DIR set to ${OUT}, then routr setup --account claude-out=${OUT} again`);
  expect([asked, saved().accounts]).toEqual([[{ CLAUDE_CONFIG_DIR: OUT }], undefined]);
  // A new account's own name starts with a letter or a digit: one with no name, or one that starts with a sign, was
  // written under "" or "-x", and read as claude- and claude--x. Refused before its sign-in is looked at: a folder
  // that is signed out draws the name's refusal, not a command to sign in and run the same flag again.
  for (const [flags, why] of [[["--account", "grok-b=~/x"], "--account takes <harness>-<name>=<folder>"], [["--account", `claude-=${WORK}`], "--account takes <harness>-<name>=<folder>"], [["--account", `claude--x=${WORK}`], "--account takes <harness>-<name>=<folder>"], [["--account", `claude-=${OUT}`], "a-z, 0-9, - and _, 32 characters at most, and <name> starts with a letter or a digit"], [["--account", "claude-work=relative"], "the folder must be a full path or one under ~/"],
    [["--reserve", "claude-work=0.1"], "claude-work is not an account in your config; add it first: routr setup --account claude-work=<folder>"], [["--disable", "claude-nope"], "claude-nope is not an account in your config"]])
    expect((await run(flags)).error).toContain(why);
  // Added as its folder alone: its harness's settings. A setting given with it, or later, is its own.
  const added = await run(["--account", `claude-work=${WORK}`]);
  expect([added.ok, saved().accounts, loadConfig(path).config.subscriptions["claude-work"]]).toEqual([true, { work: WORK }, expect.objectContaining({ harness: "claude", config_dir: WORK, reserve: 0.1, default_model: "m-own", enabled: true })]);
  expect((await run(["--reserve", "claude-work=40%", "--use", "claude-work=fallback", "--hardest", "claude-work=basic", "--effort", "claude-work=high", "--disable", "claude-work"])).ok).toBe(true);
  expect(saved()).toEqual({ ...sub({ default_model: "m-own" }), accounts: { work: { folder: WORK, hardest_work: "basic", reserve: 0.4, default_effort: "high", enabled: false, use: "fallback" } } });
  expect(loadConfig(path).config.subscriptions).toMatchObject({ claude: { enabled: true, reserve: 0.1, use: null }, "claude-work": { enabled: false, reserve: 0.4, use: "fallback", hardest_work: "basic", default_effort: "high", default_model: "m-own" } });
  expect((await run(["--effort", "claude-work=huge"])).error).toBe("--effort claude-work=huge: Claude Code takes low, medium, high for m-own");
  expect((await run(["--enable", "claude-work"])).ok).toBe(true);
  expect(saved().accounts.work.enabled).toBe(true);
  const show = async () => (await run(["--show"])).subscriptions;
  expect((await run(["--basic", "claude=m-own", "--standard", "claude=m-standard=high"])).ok).toBe(true);
  // An entry the account already reads from its harness changes nothing: its table is its own once it differs.
  expect((await run(["--basic", "claude-work=m-own"])).ok).toBe(true);
  expect(saved().accounts.work.by_level).toBeUndefined();
  expect((await run(["--standard", "claude-work=off"])).ok).toBe(true);
  expect((await show())["claude-work"].by_level).toEqual({ basic: { model: "m-own" } });
  expect((await run(["--basic", "claude-work=off"])).ok).toBe(true);
  expect(saved().accounts.work.by_level).toBeNull();
  expect((await show()).claude.by_level).toEqual({ basic: { model: "m-own" }, standard: { model: "m-standard", effort: "high" } });
  expect((await run(["--strong", "claude-work=m-own=high"])).ok).toBe(true);
  expect((await show())["claude-work"].by_level).toEqual({ strong: { model: "m-own", effort: "high" } });
  // One folder is one account: a second name on it is refused, where the config loader would leave it out.
  expect((await run(["--account", `claude-again=${WORK}`])).error).toBe("--account claude-again=…: its folder is claude-work's too, and one folder is one account");
  // Taken out by name: its entry goes and nothing else; a name that is not an account is refused.
  expect((await run(["--remove-account", "claude-nope"])).error).toBe("--remove-account claude-nope: claude-nope is not an account in your config");
  expect((await run(["--remove-account", "claude"])).error).toContain("--remove-account takes an extra account's name");
  expect((await run(["--remove-account", "claude-work", "--reserve", "claude-work=0.2"])).error).toBe("--remove-account claude-work: --reserve claude-work is given in the same run, and a removed account has no settings");
  expect((await run(["--remove-account", "claude-work", "--strong", "claude-work=off"])).error).toBe("--remove-account claude-work: --strong claude-work is given in the same run, and a removed account has no settings");
  expect((await run(["--remove-account", "claude-work"])).ok).toBe(true);
  expect([saved().accounts, Object.keys(loadConfig(path).config.subscriptions)]).toEqual([undefined, ["claude"]]);
}, 60_000); // it starts doctor a dozen times, each a process: slow on Windows

test("doctor gives each extra account a line of its own, and its own step when its reader has failed for over a day, naming its harness as what an update may have changed", () => {
  const dir = scratch("accounts-doctor"), stopped = join(dir, "stopped"), log = join(stopped, "sessions", "2026", "11", "10");
  // Codex is signed in and its app server does not answer; one account's session log last held limits 30 hours ago, with no number.
  fakeExecutable(dir, "codex", `process.argv[2] === "login" ? console.error("Logged in using ChatGPT") : process.exit(1);`);
  mkdirSync(log, { recursive: true });
  writeFileSync(join(log, "rollout.jsonl"), JSON.stringify({ timestamp: new Date(Date.now() - 30 * 3600000).toISOString(), payload: { rate_limits: { primary: {} } } }) + "\n");
  const config = configFile({ codex: sub({ accounts: { b: CODEX_B, stopped } }) });
  const doctor = (...more) => Bun.spawnSync([process.execPath, SCRIPT, "doctor", "--config", config, ...more], { env: cliEnv(dir, { PATH: dir, ROUTR_NO_UPDATE: "1" }) }).stdout.toString();
  const doc = JSON.parse(doctor("--json")), stale = "codex-stopped's usage has not been read for 30 h, and its last try failed (no_response), so remaining capacity is unknown: an update of codex may have changed what routr reads. Try reading codex-stopped's usage again: routr usage codex-stopped";
  expect([doc.accounts["codex-b"].usage_stale, doc.accounts["codex-stopped"].usage_stale]).toEqual([undefined, stale]);
  expect(doc.next_steps).toContain(stale);
  expect(doctor()).toContain("ok codex-b codex account · usage none: ");
}, 60_000); // starts doctor, a process with harness probes: slow on Windows

test("a failed read of an extra account's usage gives its harness's step by hand, with its folder and its own name", () => {
  const { config } = loadConfig(configFile({ codex: sub({ accounts: { b: CODEX_B } }) }));
  expect(capacityView("basic", [failedUsage("codex-b", "codex app-server")], config).next).toContainEqual({ kind: "do", why: `Read codex-b's usage by hand with CODEX_HOME set to ${CODEX_B}: open Codex and read /status, then pass --headroom codex-b=<share left>`, template: "--headroom codex-b=<share left>" });
});

test("assess points an extra account's reserve suggestion at its harness's reserve, the setting it takes", () => {
  const { config } = loadConfig(configFile({ claude: sub({ accounts: { work: WORK } }) }));
  expect(assess(Array.from({ length: 5 }, () => row({ headroom: { "claude-work": { usable: 0 } } })), config)).toContain("subscriptions.claude.reserve: it was at its reserve in 5 of 5 dispatches");
});

// A pane launch for an account, from a fake herdr whose shell is `shellName` (`run` over its own for an agent there).
const teamLaunch = async (folder, more, shellName = SHELL_NAME, run = null) => {
  const { config } = loadConfig(configFile({ testy: sub({ accounts: { team: folder } }) })), t = taskFiles(), f = fakeHerdr(t.dir, "testy", shellName);
  const r = await launch(["--subscription", folder ? "testy-team" : "testy", "--name", "p1", ...t.flags, ...more], { env: { HERDR_ENV: "1" }, settings: () => ({ config }), run: run?.(f, t) ?? f.run, now: f.now, sleep: f.sleep, home: scratch("accounts-history") });
  return { r, f };
};

test("a pane routr splits for an account sets its folder in the shell once it is ready", async () => {
  expect([SHELLS.posix.set("X", "/a b"), SHELLS.posix.set("X", "/a", true), SHELLS.powershell.set("X", "C:\\a'b"), SHELLS.cmd.set("X", "C:\\a b")]).toEqual(["export X='/a b'", "set -gx X /a", "$env:X='C:\\a''b'", 'set "X=C:\\a b"']);
  const { r, f } = await teamLaunch(B, ["--direction", "right"]);
  expect([r.state, f.text().filter((c) => c.startsWith("pane run") && c.includes("TESTY_HOME")), r.ran.filter((c) => c.includes("pane run") && c.includes("TESTY_HOME") && !c.includes(B))])
    .toEqual(["prompted", [`pane run w1:p2 ${SHELLS[SHELL].set("TESTY_HOME", B)}`], [expect.stringContaining("<forwarded>")]]);
  expect(r.steps).toContainEqual({ step: "set_env", ok: true, detail: `Set TESTY_HOME in the pane's ${SHELL} shell` });
  const typed = f.text(); expect(typed.findIndex((c) => c.startsWith("pane run") && c.includes("TESTY_HOME"))).toBeLessThan(typed.findIndex((c) => c.startsWith("agent start")));
  if (process.platform !== "win32") expect((await teamLaunch(B, ["--direction", "right"], "fish")).f.text()).toContain(`pane run w1:p2 set -gx TESTY_HOME ${B}`);
});

test("an account launch is refused before anything is typed in a shell routr does not know", async () => {
  // Any name herdr gives that process-boundary does not list reaches launch as "shell": tcsh, dash, a login shell.
  for (const shellName of ["nu", "tcsh", "-zsh", "dash", null]) {
    const { r, f } = await teamLaunch("~/.testy", ["--direction", "right"], shellName);
    expect([shellName, r.ok, r.error, f.calls.filter((a) => a[1] === "run")]).toEqual([shellName, false, expect.stringContaining("routr gives an extra account its folder only in a pane running sh, bash, zsh, PowerShell or cmd"), []]);
  }
  for (const shellName of ["bash", "zsh"]) expect([shellName, (await teamLaunch("~/.testy", ["--direction", "right"], shellName)).r.state]).toEqual([shellName, "prompted"]);
  if (process.platform !== "win32") expect((await teamLaunch(B + "\\", ["--direction", "right"], "fish")).r.error).toBe(FISH_PATH);
  expect((await teamLaunch(null, ["--direction", "right"], "tcsh")).r.state).toBe("prompted"); // no account: as before
});

// Skills: a harness that reads skills from its own folder reads them from an account's folder too, so routr's skills
// are linked there as they are for the harness, reported missing by the same check, and removed by uninstall.
test("routr's skills are linked into an extra account's skills folder, and removed from it", async () => {
  const { installSkill, skillPlaces } = await import("../../src/setup/skill-install.ts");
  const { uninstallPlan } = await import("../../src/setup/uninstall.ts");
  const { accountSkillFolders } = await import("../../src/harnesses/harnesses.ts");
  const h = realpathSync(mkdtempSync(join(tmpdir(), "routr-acct-skills-"))), was = process.env.HOME, wasProfile = process.env.USERPROFILE;
  process.env.HOME = h; process.env.USERPROFILE = h; // the home routr reads, on every platform
  try {
    mkdirSync(join(h, ".claude")); mkdirSync(join(h, ".claude-work")); mkdirSync(join(h, ".codex-work"));
    const config = { subscriptions: { claude: {}, "claude-work": { harness: "claude", config_dir: join(h, ".claude-work") }, "claude-same": { harness: "claude", config_dir: join(h, ".claude") },
      "codex-work": { harness: "codex", config_dir: join(h, ".codex-work") } } };
    const accounts = accountSkillFolders(config);
    // Codex reads the shared folder, and an account on the default folder has the harness's place already.
    expect(accounts).toEqual([{ label: "claude-work", path: join(h, ".claude-work", "skills") }]);
    const r = installSkill({ home: h, accounts });
    expect(r.ok).toBe(true);
    for (const s of ["routr", "routr-orchestrate"]) {
      expect(readFileSync(join(h, ".claude-work/skills", s, "SKILL.md"), "utf8")).toBe(readFileSync(join(h, ".agents/skills", s, "SKILL.md"), "utf8"));
      expect(r.installed.some((i) => i.where === join(h, ".claude-work/skills", s) && i.how.endsWith("for claude-work"))).toBe(true);
    }
    expect(skillPlaces(h, accounts).filter((p) => p.label === "claude-work").map((p) => p.state)).toEqual(["ours", "ours"]);
    expect(uninstallPlan({ home: h, accounts }).remove.map((x) => x.path)).toContain(join(h, ".claude-work/skills/routr"));
    // Without the account, its folder is no place of routr's: nothing is planned there.
    expect(uninstallPlan({ home: h }).remove.map((x) => x.path)).not.toContain(join(h, ".claude-work/skills/routr"));
  } finally { process.env.HOME = was; if (wasProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = wasProfile; rmSync(h, { recursive: true, force: true }); }
});

test("`routr skill install` reads the accounts from the config and links into their folders", async () => {
  const h = realpathSync(mkdtempSync(join(tmpdir(), "routr-acct-skill-cli-")));
  try {
    mkdirSync(join(h, ".claude-work")); mkdirSync(join(h, ".config/routr"), { recursive: true });
    writeFileSync(join(h, ".config/routr/config.json"), JSON.stringify({ subscriptions: { claude: { accounts: { work: "~/.claude-work" } } } }));
    const r = Bun.spawnSync([process.execPath, resolve(import.meta.dir, "../../src/routr.ts"), "skill", "install"], { env: { ...process.env, HOME: h, USERPROFILE: h, XDG_CONFIG_HOME: "" } });
    const out = JSON.parse(r.stdout.toString());
    expect(out.ok).toBe(true);
    expect(out.installed.map((i) => i.where)).toContain(join(h, ".claude-work/skills/routr"));
    expect(existsSync(join(h, ".claude-work/skills/routr/SKILL.md"))).toBe(true);
  } finally { rmSync(h, { recursive: true, force: true }); }
});

// Guided setup with accounts, each scenario driven as a person would: scripted answers on a fake machine.
async function guidedRun({ config = null, answers, skipLevelModels = true, signedIn = true, classes = {}, loginWorks = true, signedOut = [], skill = [], installed = true, args = [], leftOut = [] }) {
  const dir = scratch("accounts-guided-run"), path = join(dir, "config.json"), { setup } = await import("../../src/setup/setup.ts");
  if (config) writeFileSync(path, JSON.stringify(config));
  const said = [], asked = [], shown = [], installs = [], queue = [...answers], logins = [], opens = [], signedNow = new Set();
  const inspect = async () => { const subs = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")).subscriptions : {}, accounts = Object.fromEntries(Object.keys(subs.claude?.accounts ?? {}).filter((k) => !leftOut.includes(`claude-${k}`)).map((k) => [`claude-${k}`, !installed ? { harness: "claude", signed_in: false, sign_in: "`claude` was not found on this machine" } : { harness: "claude", signed_in: !signedOut.includes(`claude-${k}`), ...(signedOut.includes(`claude-${k}`) ? { sign_in: "not signed in" } : {}), usage_class: classes[`claude-${k}`] ?? "included" }]));
    return { harnesses: { claude: { installed, signed_in: installed && signedIn, ...(signedIn ? {} : { sign_in: "not signed in: run `claude auth login`" }), models: ["m-own", "m2"], usage_class: classes.claude ?? "included" } }, accounts,
      config: { path, exists: existsSync(path), subscriptions: [...Object.keys(subs), ...Object.keys(accounts)], off: [] }, skill, decision: [{ works: true }], next_steps: [] }; };
  const r = await setup(["--config", path, "--json", ...args], { inspect, interactive: true, env: {}, install: (o) => { installs.push(o); return {}; }, share: () => {}, key: async () => ({ ok: true }), hasKey: () => true, print: (t) => said.push(t), efforts: async () => ["low", "medium"],
    question: async (q) => { asked.push(q.trim().split("\n")[0]); shown.push(q.trim()); if (skipLevelModels && q.includes(": set a model per work level?")) return ""; if (!queue.length) throw new Error(`unexpected question: ${q.trim()}`); return queue.shift(); }, accountSignIn: async (a) => ({ state: resolve(a.dir) === OUT && !signedNow.has(resolve(a.dir)) ? "no" : "yes" }),
    // The harness's own sign-in and first run, as setup would start them in the terminal: recorded, never started.
    accountLogin: async (a) => { logins.push(a.env); if (loginWorks) signedNow.add(resolve(a.dir)); return 0; }, accountOpen: async (a) => { opens.push(a.dir); return 0; } });
  return { r, asked, shown, installs, logins, opens, left: queue.length, said: said.join("\n").replace(/\n[│|]\s+/g, " "), saved: existsSync(path) ? JSON.parse(readFileSync(path, "utf8")).subscriptions : null };
}
const BASE = { hardest_work: "strong", reserve: 0.1, default_model: "m-own" };

test("guided setup, first run: with the harness signed out on its default folder, an account signed in from another folder is still offered and added", async () => {
  const g = await guidedRun({ signedIn: false, answers: ["2", "work", WORK, "", "", "", "", "", "", "n", "", ""] }); // + Add, its name and folder, three settings kept, no more, then the rest of a first run
  expect([g.r.ok, g.left]).toEqual([true, 0]);
  expect(g.asked.filter((q) => q.startsWith("Claude Code · work")).length).toBe(4); // asked once, when added: not walked again
  expect(g.asked.filter((q) => q.startsWith("Claude Code: set a model per work level?"))).toEqual([]);
  expect(g.saved.claude.accounts).toEqual({ work: WORK }); // nothing answered differs from its harness's
  // The harness's entry made for it, which the account reads its model and effort from, is on the review as written.
  expect(g.said).toContain(`Claude Code: added for its account · model left to the lead agent @ ${g.saved.claude.default_effort}`);
  expect(g.installs.at(-1).accounts.map((a) => a.label)).toEqual(["claude-work"]); // its skills folder is linked in the same run
});

test("guided setup: an account can have no model where its harness has one, and keeps an answer that matched its harness's old value", async () => {
  const none = await guidedRun({ config: { subscriptions: { claude: { ...BASE, accounts: { work: WORK } } } }, answers: ["1", "2", "1", "1", "b", "b", "8"] });
  expect([none.r.ok, none.left, none.saved.claude.accounts.work]).toEqual([true, 0, { folder: WORK, default_model: null }]);
  const kept = await guidedRun({ config: { subscriptions: { claude: { ...BASE, accounts: { work: WORK } } } }, answers: ["1", "1", "1", "m2", "b", "2", "1", "m-own", "b", "b", "8"] });
  expect([kept.r.ok, kept.left, kept.saved.claude.default_model, kept.saved.claude.accounts.work]).toEqual([true, 0, "m2", { folder: WORK, default_model: "m-own" }]);
  // Read back, each is what the person chose.
  const path = configFile({ claude: { ...BASE, share: 3, accounts: { a: { folder: WORK, default_model: null, share: null }, b: OUT } } }), subs = loadConfig(path).config.subscriptions;
  expect([subs["claude-a"].default_model, subs["claude-a"].share, subs["claude-b"].default_model, subs["claude-b"].share]).toEqual([null, null, "m-own", 3]);
});

test("guided setup can remove an inherited per-level model from just one account and shows the change", async () => {
  const by_level = { basic: { model: "m-own", effort: "low" } };
  const config = { subscriptions: { claude: { ...BASE, hardest_work: "basic", by_level, accounts: { work: WORK } } } };
  // Subscriptions, extra account, Models by work level, yes, no entry, back twice, save.
  const g = await guidedRun({ config, skipLevelModels: false, answers: ["1", "2", "6", "y", "1", "b", "b", "8"] });
  expect([g.r.ok, g.left, g.saved.claude.by_level, g.saved.claude.accounts.work]).toEqual([true, 0, by_level, { folder: WORK, by_level: null }]);
  expect(g.said).toMatch(/Claude Code · work: basic model m-own @ low (→|->) no entry/); // the arrow is plain where the terminal draws no symbols
  expect(g.asked.filter((q) => q.includes("effort for basic work"))).toEqual([]);
});

test("guided setup: an account that takes its harness's models by work level follows a change to them made in the same run", async () => {
  const config = { subscriptions: { claude: { ...BASE, hardest_work: "basic", by_level: { basic: { model: "m-own" } }, accounts: { work: WORK } } } };
  const g = await guidedRun({ config, skipLevelModels: false, answers: ["1", "1", "6", "y", "3", "", "b", "b", "8"] });
  // Subscriptions, Claude Code, Models by work level, yes, the other model for basic, no effort, back twice, save.
  expect([g.r.ok, g.left, g.saved.claude]).toEqual([true, 0, { ...config.subscriptions.claude, by_level: { basic: { model: "m2" } } }]); // the account is still its folder alone
});

test("guided setup offers per-level models when adding an extra account that inherits its everyday model", async () => {
  const config = { subscriptions: { claude: { ...BASE } } };
  const g = await guidedRun({ config, skipLevelModels: false, answers: ["1", "2", "work", WORK, "1", "y", "3", "2", "", "", "b", "8"] });
  expect([g.r.ok, g.left, g.saved.claude]).toEqual([true, 0, { ...BASE, accounts: { work: { folder: WORK, hardest_work: "basic", by_level: { basic: { model: "m2", effort: "low" } } } } }]);
});

// A guided --force run is given the rebuild baseline, which keeps the extra accounts: the screen knows their names,
// folders and tables, so a new account is told apart from one the rebuild keeps.
test("guided setup --force refuses an added account the name of one the rebuild keeps, and leaves that one as it was", async () => {
  const work = { folder: WORK, enabled: false, by_level: { basic: { model: "m2" } } };
  const config = { telemetry: false, subscriptions: { claude: { ...BASE, accounts: { work } } } };
  // Which subscriptions; Claude Code's model, effort, hardest work, reserve, use; + Add another, the name work (refused),
  // back, No; export No; Save.
  const g = await guidedRun({ config, args: ["--force"], answers: ["", "", "", "", "", "", "2", "work", "b", "1", "n", "1"] });
  expect([g.r.ok, g.left, g.saved.claude.accounts]).toEqual([true, 0, { work }]);
  expect(g.said).toContain("claude-work is already a subscription");
});

test("guided setup --force: a new account under a kept harness entry is shown the models by work level it will take", async () => {
  // Claude Code and its account are signed out, so the rebuild keeps the entry as it was, table and all.
  const config = { telemetry: false, subscriptions: { claude: { ...BASE, by_level: { basic: { model: "m2" } }, accounts: { old: B } } } };
  // Which subscriptions; + Add another, its name and folder, hardest work, the table (No keeps it), reserve, use; No more;
  // export No; Save.
  const g = await guidedRun({ config, args: ["--force"], signedIn: false, signedOut: ["claude-old"], skipLevelModels: false, answers: ["", "2", "new", "/acct/new", "", "", "", "", "1", "n", "1"] });
  expect([g.r.ok, g.left]).toEqual([true, 0]);
  expect(g.asked).toContainEqual(expect.stringMatching(/^Claude Code · new: change its models per work level\? \(now basic m2; No keeps them\)/));
  expect(g.saved.claude).toEqual({ ...config.subscriptions.claude, accounts: { old: B, new: "/acct/new" } });
});

test("guided setup --force: a new account under a kept entry that holds no reserve is compared with the 0% it will read", async () => {
  // Claude Code and its account are signed out, so the rebuild keeps the entry as it was: no hardest work, no reserve,
  // which routr reads as strong and 0%. The new account takes its harness's, so Enter on its questions saves nothing
  // of its own, and Claude Code's suggested 25% (the 4th) is a change from that 0%, saved as its own.
  // A reserve written as null is one not held, the same.
  for (const held of [{}, { reserve: null, hardest_work: null }]) {
    const config = { telemetry: false, subscriptions: { claude: { default_model: "m-own", ...held, accounts: { old: B } } } };
    const run = (reserve) => guidedRun({ config, args: ["--force"], signedIn: false, signedOut: ["claude-old"], answers: ["", "2", "new", "/acct/new", "", reserve, "", "1", "n", "1"] });
    const kept = await run(""), own = await run("4");
    expect([kept.r.ok, kept.left, kept.saved.claude]).toEqual([true, 0, { ...config.subscriptions.claude, accounts: { old: B, new: "/acct/new" } }]);
    expect(kept.said).not.toContain("Claude Code · new: reserve");
    expect([own.r.ok, own.left, own.saved.claude.accounts.new]).toEqual([true, 0, { folder: "/acct/new", reserve: 0.25 }]);
    expect(own.said).toMatch(/Claude Code · new: reserve 0% (→|->) 25%/); // the arrow is plain where the terminal draws no symbols
  }
});

test("guided setup --force: a harness and its account, both off and signed out, cannot be ticked, so the first question is not asked and the rebuild can be saved", async () => {
  const config = { telemetry: false, sure_at: 0.8, subscriptions: { claude: { ...BASE, enabled: false, accounts: { old: { folder: B, enabled: false } } } } };
  // No more accounts; export No; Save.
  const g = await guidedRun({ config, args: ["--force"], signedIn: false, signedOut: ["claude-old"], answers: ["1", "n", "1"] });
  expect([g.r.ok, g.left, g.asked.some((q) => q.startsWith("Which subscriptions")), g.saved.claude]).toEqual([true, 0, false, config.subscriptions.claude]);
});

test("guided setup: a new account beside a metered one is asked its launch share, a folder another account lists is refused, and leaving without saving writes nothing", async () => {
  const config = { subscriptions: { claude: { hardest_work: "strong", reserve: 0.1, share: 3, accounts: { work: WORK } } } };
  // Subscriptions, + Add (after Claude Code and its account), name, folder, three settings, its share, back, Exit without saving.
  const quit = await guidedRun({ config, classes: { claude: "metered", "claude-work": "metered" }, answers: ["1", "3", "w2", "/acct/w2", "", "", "", "", "b", "9"] });
  expect([quit.r.ok, quit.r.cancelled, quit.left, quit.saved]).toEqual([false, true, 0, config.subscriptions]);
  expect(quit.asked).toContainEqual(expect.stringContaining("Claude Code · w2: launch share"));
  const same = await guidedRun({ config, answers: ["1", "3", "w2", WORK, "b", "8"] });
  expect([same.r.ok, same.left, same.saved]).toEqual([true, 0, config.subscriptions]);
  expect(same.said).toContain("Claude Code · w2: its folder is claude-work's too, and one folder is one account");
  // Two added in one run may not share a folder either: the second is refused, and only the first is written.
  const twice = await guidedRun({ config, answers: ["1", "3", "one", "/acct/same", "", "", "", "4", "two", "/acct/same", "b", "8"] });
  expect([twice.r.ok, twice.left, twice.saved.claude.accounts]).toEqual([true, 0, { work: WORK, one: "/acct/same" }]);
  expect(twice.said).toContain("Claude Code · two: its folder is claude-one's too, and one folder is one account");
});

test("guided setup's Subscriptions list is where an account is added, changed and removed, with its folder beside it", async () => {
  const config = { subscriptions: { claude: { ...BASE } } };
  // Subscriptions, + Add another Claude Code account, name, folder (signed in already: no sign-in is offered), hardest
  // kept, reserve 25%, fallback, back, save.
  const add = await guidedRun({ config, answers: ["1", "2", "work", WORK, "", "4", "3", "b", "8"] });
  expect([add.r.ok, add.left, add.logins, add.opens]).toEqual([true, 0, [], []]);
  expect(add.asked).toContainEqual(expect.stringContaining("Claude Code: a name for this account"));
  expect(add.asked.filter((q) => q.startsWith("Claude Code · work"))).toEqual(["Claude Code · work: the hardest work routr may send there", expect.stringContaining("Claude Code · work: set a model per work level?"), expect.stringContaining("Claude Code · work: reserve"), "Claude Code · work: how may routr use this account?"]);
  expect(add.saved.claude).toEqual({ ...BASE, accounts: { work: { folder: WORK, reserve: 0.25, use: "fallback" } } }); // only what was made to differ is its own
  // Run again: it is a line of the list with its folder, a setting changed there is written under it, and it can be removed.
  const withWork = { subscriptions: add.saved };
  const change = await guidedRun({ config: withWork, answers: ["1", "2", "3", "1", "b", "b", "8"] });
  expect([change.r.ok, change.left, change.saved.claude.accounts.work]).toEqual([true, 0, { folder: WORK, reserve: 0.25, use: "fallback", hardest_work: "basic" }]);
  const list = await guidedRun({ config: withWork, answers: ["1"] }).catch((e) => String(e.message));
  expect(list).toContain(`2. Claude Code · work (${WORK}) (`);
  expect(list).toContain("3. + Add another Claude Code account");
  const gone = await guidedRun({ config: withWork, answers: ["1", "2", "7", "y", "b", "8"] }); // its settings, Remove this account, yes
  expect([gone.r.ok, gone.left, gone.saved.claude]).toEqual([true, 0, BASE]);
  expect(gone.said).toContain(`Claude Code · work: removed from routr (its folder ${WORK} is left as it is)`);
});

test("guided setup's review says an account's use only where the file will hold it: kept as normal use it is no change", async () => {
  const use = (g) => (g.said.match(/Claude Code · work: account use \S+ (→|->) \S+/g) ?? []).map((l) => l.replace(" -> ", " → "));
  // + Add, name, folder, then hardest work, reserve and account use as offered: nothing of its own is written, or said.
  const kept = await guidedRun({ config: { subscriptions: { claude: { ...BASE } } }, answers: ["1", "2", "work", WORK, "", "", "", "b", "8"] });
  expect([kept.r.ok, kept.left, kept.saved.claude.accounts, use(kept)]).toEqual([true, 0, { work: WORK }, []]);
  // Fallback is written, and said from the normal use it had.
  const fallback = await guidedRun({ config: { subscriptions: { claude: { ...BASE } } }, answers: ["1", "2", "work", WORK, "", "", "3", "b", "8"] });
  expect([fallback.saved.claude.accounts.work, use(fallback)]).toEqual([{ folder: WORK, use: "fallback" }, ["Claude Code · work: account use normal → fallback"]]);
  // An account already listed, its use opened and left as it is.
  const listed = { subscriptions: { claude: { ...BASE, accounts: { work: WORK } } } };
  const opened = await guidedRun({ config: listed, answers: ["1", "2", "5", "", "b", "b", "8"] });
  expect([opened.left, opened.saved, use(opened)]).toEqual([0, listed.subscriptions, []]);
  // Under a harness kept for fallback, normal is the account's own, written and said.
  const under = { subscriptions: { claude: { ...BASE, use: "fallback", accounts: { work: WORK } } } };
  const normal = await guidedRun({ config: under, answers: ["1", "2", "5", "2", "b", "b", "8"] });
  expect([normal.left, normal.saved.claude.accounts.work, use(normal)]).toEqual([0, { folder: WORK, use: "normal" }, ["Claude Code · work: account use fallback → normal"]]);
});

test("guided setup reads a use, hardest work or reserve an account does not hold as its harness's: an answer that differs is said and saved", async () => {
  const line = (g, what) => (g.said.match(new RegExp(`Claude Code · work: ${what} \\S+ (→|->) \\S+`, "g")) ?? []).map((l) => l.replace(" -> ", " → "));
  // Its use opened and kept at normal, then its harness moved to fallback: normal is now the account's own.
  const nulls = (o) => ({ subscriptions: { claude: { ...BASE, accounts: { work: { folder: WORK, ...o } } } } });
  const moved = await guidedRun({ config: nulls({ use: null }), answers: ["1", "2", "5", "", "b", "1", "5", "3", "b", "b", "8"] });
  expect([moved.r.ok, moved.left, moved.saved.claude.use, moved.saved.claude.accounts.work, line(moved, "account use")]).toEqual([true, 0, "fallback", { folder: WORK, use: "normal" }, ["Claude Code · work: account use fallback → normal"]]);
  // Left alone, the null stays in the file and nothing is said of it.
  const alone = await guidedRun({ config: nulls({ use: null, reserve: null, hardest_work: null }), answers: ["1", "1", "4", "4", "b", "b", "8"] }); // Claude Code's reserve to 25%
  expect([alone.r.ok, alone.left, alone.saved.claude.reserve, alone.saved.claude.accounts.work]).toEqual([true, 0, 0.25, { folder: WORK, use: null, reserve: null, hardest_work: null }]);
  expect(alone.said).not.toContain("Claude Code · work:");
  // Its harness holds null too, which routr reads as strong work and 0% and a save leaves: the account is asked and
  // compared with those, so nothing is said of it, and 0% chosen for it (the 1st) is what it read already.
  const both = { subscriptions: { claude: { default_model: "m-own", hardest_work: null, reserve: null, accounts: { work: { folder: WORK, hardest_work: null, reserve: null } } } } };
  for (const answers of [["1", "1", "5", "3", "b", "b", "8"], ["1", "2", "4", "1", "b", "1", "5", "3", "b", "b", "8"]]) { // Claude Code to fallback use; before it, the account's reserve
    const g = await guidedRun({ config: both, answers });
    expect([g.r.ok, g.left, g.saved.claude]).toEqual([true, 0, { ...both.subscriptions.claude, use: "fallback" }]);
    expect(g.said).not.toContain("Claude Code · work:");
  }
  // A reserve in quotes is not held either: under a harness read at 0%, 25% for the account (the 4th) is a change from 0%.
  const quoted = await guidedRun({ config: { subscriptions: { claude: { default_model: "m-own", hardest_work: "strong", reserve: null, accounts: { work: { folder: WORK, reserve: "0.25" } } } } }, answers: ["1", "2", "4", "4", "b", "b", "8"] });
  expect([quoted.r.ok, quoted.left, quoted.saved.claude.reserve, quoted.saved.claude.accounts.work, line(quoted, "reserve")]).toEqual([true, 0, null, { folder: WORK, reserve: 0.25 }, ["Claude Code · work: reserve 0% → 25%"]]);
  // A key of the account's that is no setting is carried as it is, whatever its name.
  const odd = { subscriptions: { claude: { ...BASE, accounts: { work: { folder: WORK, ["__proto__"]: null } } } } }; // computed: a key of its own, as JSON reads it
  const kept = await guidedRun({ config: odd, answers: ["1", "1", "5", "3", "b", "b", "8"] });
  expect([kept.r.ok, kept.left, JSON.stringify(kept.saved.claude.accounts)]).toEqual([true, 0, JSON.stringify(odd.subscriptions.claude.accounts)]);
  // An account added under a harness whose hardest work is no level starts its first question from the strong routr
  // reads there: Enter takes it, and nothing of its own is written.
  const level = { subscriptions: { claude: { ...BASE, hardest_work: "advanced" } } };
  const added = await guidedRun({ config: level, answers: ["1", "2", "work", WORK, "", "", "", "b", "8"] });
  expect([added.r.ok, added.left, added.saved.claude]).toEqual([true, 0, { ...level.subscriptions.claude, accounts: { work: WORK } }]);
  expect(added.said).not.toContain("Claude Code · work: hardest work");
  // A rebuild: Claude Code's reserve goes back to the suggested 25%, which the account read until it is given 0% (the 1st).
  // Which subscriptions; Claude Code's model, effort, hardest work, reserve, use; the account's five; No more; export No; Save.
  const forced = await guidedRun({ config: { telemetry: false, ...nulls({ reserve: null }) }, args: ["--force"], answers: ["", "", "", "", "", "", "", "", "", "1", "", "1", "n", "1"] });
  expect([forced.r.ok, forced.left, forced.saved.claude.reserve, forced.saved.claude.accounts.work, line(forced, "reserve")]).toEqual([true, 0, 0.25, { folder: WORK, reserve: 0 }, ["Claude Code · work: reserve 25% → 0%"]]);
});

test("guided setup signs a new account in and opens its harness once, in the terminal, only on the person's yes", async () => {
  const config = { subscriptions: { claude: { ...BASE } } };
  // The folder is not signed in: yes to signing in, yes to opening Claude Code once, then its settings.
  const yes = await guidedRun({ config, answers: ["1", "2", "max2", OUT, "y", "y", "", "", "", "b", "8"] });
  expect([yes.r.ok, yes.left, yes.logins, yes.opens]).toEqual([true, 0, [{ CLAUDE_CONFIG_DIR: OUT }], [OUT]]);
  expect(yes.saved.claude.accounts).toEqual({ max2: OUT });
  // No to signing in: nothing is started, the command is said, and nothing is added.
  const no = await guidedRun({ config, answers: ["1", "2", "max2", OUT, "n", "b", "8"] });
  expect([no.r.ok, no.left, no.logins, no.opens, no.saved]).toEqual([true, 0, [], [], config.subscriptions]);
  expect(no.said).toContain(`Claude Code · max2: not signed in: run \`claude auth login\` with CLAUDE_CONFIG_DIR set to ${OUT}, then add it again`);
  // A sign-in that did not take (closed, or another account's): checked again, refused the same way, never opened.
  const failed = await guidedRun({ config, loginWorks: false, answers: ["1", "2", "max2", OUT, "y", "b", "8"] });
  expect([failed.r.ok, failed.left, failed.logins.length, failed.opens, failed.saved]).toEqual([true, 0, 1, [], config.subscriptions]);
  expect(failed.said).toContain(`Claude Code · max2: ${OUT} is still not signed in, so it was not added. Choose "+ Add another Claude Code account" again to try once more.`);
  // A flag run never signs in: it refuses with the command.
  const { setup } = await import("../../src/setup/setup.ts");
  const started = [], dir = scratch("accounts-nosignin"), path = join(dir, "config.json");
  writeFileSync(path, JSON.stringify(config));
  const r = await setup(["--config", path, "--yes", "--json", "--account", `claude-max2=${OUT}`], { inspect: async () => ({ harnesses: { claude: { installed: true, signed_in: true, models: [] } }, accounts: {}, config: { path, exists: true, subscriptions: ["claude"], off: [] }, skill: [], decision: [{ works: true }], next_steps: [] }),
    install: () => ({}), share: () => {}, key: async () => ({ ok: true }), hasKey: () => true, print: () => {}, accountSignIn: async () => ({ state: "no" }), accountLogin: async () => { started.push("login"); }, accountOpen: async () => { started.push("open"); } });
  expect([r.ok, started]).toEqual([false, []]);
});
test("setup --force calls no harness left out when an account flag gives it an entry in the file", async () => {
  const dir = scratch("accounts-leftout"), path = join(dir, "config.json"), { setup } = await import("../../src/setup/setup.ts");
  writeFileSync(path, JSON.stringify({ telemetry: false, subscriptions: { claude: BASE } }));
  const inspect = async () => ({ harnesses: { claude: { installed: true, signed_in: true, models: [] }, codex: { installed: true, signed_in: false, sign_in: "not signed in: run `codex login`", models: [] } }, accounts: {},
    config: { path, exists: true, subscriptions: ["claude"], off: [] }, skill: [], decision: [{ works: true }], next_steps: [] });
  const deps = { inspect, install: () => ({}), share: () => {}, key: async () => ({ ok: true }), hasKey: () => true, print: () => {}, accountSignIn: async () => ({ state: "yes" }) };
  const r = await setup(["--config", path, "--yes", "--json", "--force", "--account", `codex-new=${WORK}`], deps);
  expect([r.ok, r.error, Object.keys(JSON.parse(readFileSync(path, "utf8")).subscriptions.codex.accounts), r.skipped.filter((x) => x.includes("left out"))]).toEqual([true, undefined, ["new"], []]);
  // Without the flag the file gets no Codex entry, and it is said as left out.
  writeFileSync(path, JSON.stringify({ telemetry: false, subscriptions: { claude: BASE } }));
  const plain = await setup(["--config", path, "--yes", "--json", "--force"], deps);
  expect(plain.skipped.filter((x) => x.includes("left out"))).toEqual(["Codex left out: not signed in: run `codex login`, then routr setup again"]);
});
test("an account an older routr wrote under an empty name is still read, pointed at another folder and removed by that name", async () => {
  // No new one is written (the flag's refusals, above); one in the file stays an account, so nothing that ran on it
  // or recorded it changes, and routr can move it and take it out.
  const dir = scratch("accounts-empty-name"), path = join(dir, "config.json"), { setup } = await import("../../src/setup/setup.ts");
  writeFileSync(path, JSON.stringify({ telemetry: false, subscriptions: { claude: { ...BASE, accounts: { "": WORK } } } }));
  expect([loadConfig(path).config.subscriptions["claude-"]?.config_dir, loadConfig(path).notes]).toEqual([WORK, []]);
  const run = (flags) => setup(["--config", path, "--yes", "--json", ...flags], { inspect: async () => ({ harnesses: { claude: { installed: true, signed_in: true, models: [] } }, accounts: { "claude-": { harness: "claude", signed_in: true } },
    config: { path, exists: true, subscriptions: ["claude", "claude-"], off: [] }, skill: [], decision: [{ works: true }], next_steps: [] }), install: () => ({}), share: () => {}, key: async () => ({ ok: true }), hasKey: () => true, print: () => {}, accountSignIn: async () => ({ state: "yes" }) });
  const accounts = () => JSON.parse(readFileSync(path, "utf8")).subscriptions.claude.accounts;
  const moved = await run(["--account", `claude-=${OUT}`]), other = await run(["--account", `claude--x=${WORK}`]);
  expect([moved.ok, moved.error, accounts(), other.ok, other.error.startsWith("--account takes <harness>-<name>=<folder>")]).toEqual([true, undefined, { "": OUT }, false, true]);
  const r = await run(["--remove-account", "claude-"]);
  expect([r.ok, r.error, accounts()]).toEqual([true, undefined, undefined]);
  // Whether the account is new is asked of the file as written: one the settings reader leaves out (a folder it
  // cannot take) is repaired by its flag, and one taken out of the file while the sign-in was checked is new.
  const write = (list) => writeFileSync(path, JSON.stringify({ telemetry: false, subscriptions: { claude: { ...BASE, accounts: list } } }));
  write({ "": "relative" });
  expect([loadConfig(path).config.subscriptions["claude-"], (await run(["--account", `claude-=${WORK}`])).ok, accounts()]).toEqual([undefined, true, { "": WORK }]);
  const gone = await setup(["--config", path, "--yes", "--json", "--account", `claude-=${OUT}`], { inspect: async () => ({ harnesses: { claude: { installed: true, signed_in: true, models: [] } }, accounts: { "claude-": { harness: "claude", signed_in: true } },
    config: { path, exists: true, subscriptions: ["claude", "claude-"], off: [] }, skill: [], decision: [{ works: true }], next_steps: [] }), install: () => { throw new Error("installed"); }, share: () => {}, key: async () => ({ ok: true }), hasKey: () => true, print: () => {},
  accountSignIn: async () => { write(undefined); return { state: "yes" }; } });
  expect([gone.ok, gone.error.startsWith("--account takes <harness>-<name>=<folder>"), accounts()]).toEqual([false, true, undefined]);
});
test("setup --force with an account flag says the harness entry it writes for the account", async () => {
  // The rebuild writes no entry for a harness that is signed out, and says so; the account flag then writes one for
  // the account to stand under, with the suggested settings, which went unsaid beside "no longer in the file".
  const dir = scratch("accounts-forced-parent"), path = join(dir, "config.json"), { setup } = await import("../../src/setup/setup.ts");
  writeFileSync(path, JSON.stringify({ telemetry: false, subscriptions: { claude: BASE, codex: { hardest_work: "basic", reserve: 0.77 } } }));
  const inspect = async () => ({ harnesses: { claude: { installed: true, signed_in: true, models: [] }, codex: { installed: true, signed_in: false, sign_in: "not signed in: run `codex login`", models: [] } }, accounts: {},
    config: { path, exists: true, subscriptions: ["claude", "codex"], off: [] }, skill: [], decision: [{ works: true }], next_steps: [] });
  const r = await setup(["--config", path, "--yes", "--json", "--force", "--account", `codex-new=${WORK}`], { inspect, install: () => ({}), share: () => {}, key: async () => ({ ok: true }), hasKey: () => true, print: () => {}, accountSignIn: async () => ({ state: "yes" }) });
  const codex = JSON.parse(readFileSync(path, "utf8")).subscriptions.codex;
  expect([r.ok, codex.reserve === 0.77, codex.accounts]).toEqual([true, false, { new: WORK }]);
  expect(r.did.filter((d) => d.includes("Codex") || d.includes("codex"))).toEqual(["--force: Codex: no longer in the file, with its settings (not signed in: run `codex login`)",
    `changed codex written with the suggested settings, for codex-new, added codex-new, signed in from ${WORK}, with Codex's settings`]);
});
test("an effort for an account with no model of its own is checked against no model, not its harness's", async () => {
  const dir = scratch("accounts-effort"), path = join(dir, "config.json"), { setup } = await import("../../src/setup/setup.ts");
  writeFileSync(path, JSON.stringify({ subscriptions: { claude: { ...BASE, accounts: { work: { folder: WORK, default_model: null }, same: OUT } } } }));
  const inspect = async () => ({ harnesses: { claude: { installed: true, signed_in: true, models: ["m-own"] } }, accounts: { "claude-work": { harness: "claude", signed_in: true }, "claude-same": { harness: "claude", signed_in: true } },
    config: { path, exists: true, subscriptions: ["claude", "claude-work", "claude-same"], off: [] }, skill: [], decision: [{ works: true }], next_steps: [] });
  const run = (flags) => setup(["--config", path, "--yes", "--json", ...flags], { inspect, install: () => ({}), share: () => {}, key: async () => ({ ok: true }), hasKey: () => true, print: () => {},
    efforts: async (n, model) => (model === "m-own" ? ["medium", "high"] : ["low", "medium"]) });
  expect((await run(["--effort", "claude-work=low"])).ok).toBe(true); // no model: the levels for none
  expect((await run(["--effort", "claude-same=low"])).error).toBe("--effort claude-same=low: Claude Code takes medium, high for m-own"); // its harness's model
});

test("guided setup shows a hardest work, reserve, use or launch share the file does not hold as routr reads it; one answered is saved over it", async () => {
  const sub = (o) => ({ subscriptions: { claude: { default_model: "m-own", ...o } } });
  const current = (g, q) => g.shown.filter((x) => x.startsWith(q)).map((x) => x.split("\n").find((l) => l.includes("[current]"))?.trim());
  const review = (g) => (g.said.match(/Claude Code(?: · work)?: (hardest work|reserve|account use|launch share) \S+ (→|->) \S+/g) ?? []).map((l) => l.replace(" -> ", " → "));
  // Written as null, which routr reads as strong work and 0%: listed and offered as those, and left in the file when
  // nothing is answered (Subscriptions, Claude Code, its hardest work and reserve looked at and left with b, Exit).
  const nulls = sub({ hardest_work: null, reserve: null });
  const looked = await guidedRun({ config: nulls, answers: ["1", "1", "3", "b", "4", "b", "b", "b", "8"] });
  expect([looked.r.ok, looked.left, looked.saved, review(looked)]).toEqual([true, 0, nulls.subscriptions, []]);
  expect(current(looked, "Subscriptions")[0]).toBe("1. Claude Code (m-own · strong work · reserve 0%) [current]");
  expect(looked.shown.find((x) => x.startsWith("Claude Code: which setting?"))).toContain("Hardest work (strong)");
  expect(current(looked, "Claude Code: the hardest work")).toEqual(["3. strong (a wrong or shallow result would be expensive and hard to notice) [current]"]);
  expect(current(looked, "Claude Code: reserve")).toEqual(["1. 0% (hold nothing back) [current]"]);
  expect(looked.shown.join("\n") + looked.said).not.toContain("null");
  // Each answered with Enter: what routr read is now what the file holds, and the review says the file held none.
  const kept = await guidedRun({ config: nulls, answers: ["1", "1", "3", "", "4", "", "b", "b", "8"] });
  expect([kept.r.ok, kept.left, kept.saved.claude, review(kept)]).toEqual([true, 0, { default_model: "m-own", hardest_work: "strong", reserve: 0 }, ["Claude Code: hardest work none → strong", "Claude Code: reserve none → 0%"]]);
  // Misspelt, in quotes, above 1, a use and a share that are none: read as the defaults too, and shown as them.
  const odd = sub({ hardest_work: "extreme", reserve: "0.25", use: "sometimes", share: 0 });
  const seen = await guidedRun({ config: odd, answers: ["1", "1", "b", "b", "8"] });
  expect([seen.r.ok, seen.left, seen.saved]).toEqual([true, 0, odd.subscriptions]);
  expect(current(seen, "Subscriptions")[0]).toBe("1. Claude Code (m-own · strong work · reserve 0%) [current]");
  expect(seen.shown.find((x) => x.startsWith("Claude Code: which setting?"))).toContain("Account use (normal)");
  expect((await guidedRun({ config: sub({ hardest_work: "basic", reserve: 7 }), answers: ["1", "b", "8"] })).shown.join("\n")).toContain("Claude Code (m-own · basic work · reserve 0%)");
  // The quoted reserve answered as the share it spells: the review says it as it was written, not 25% to 25%.
  const spelt = await guidedRun({ config: odd, answers: ["1", "1", "4", "4", "b", "b", "8"] });
  expect([spelt.r.ok, spelt.left, spelt.saved.claude.reserve, review(spelt)]).toEqual([true, 0, 0.25, ['Claude Code: reserve "0.25" → 25%']]);
  // A reserve the file holds is said as before, however close to the answer it prints.
  const close = await guidedRun({ config: sub({ hardest_work: "strong", reserve: 0.250000000000001 }), answers: ["1", "1", "4", "4", "b", "b", "8"] });
  expect([close.r.ok, close.left, close.saved.claude.reserve, review(close)]).toEqual([true, 0, 0.25, ["Claude Code: reserve 25% → 25%"]]);
  // Two metered logins. The harness's use is none routr reads, so it is in normal use and the pair is asked its
  // launch shares; its share of 0 is none, for it and for the account that takes it. No share kept for the account
  // (its 6th setting, Enter) writes nothing; kept for the harness, the 0 goes, and the review says it as written.
  const pair = { subscriptions: { claude: { ...BASE, use: "sometimes", share: 0, accounts: { work: WORK } } } }, metered = { claude: "metered", "claude-work": "metered" };
  for (const [which, saved, lines] of [["2", pair.subscriptions.claude, []], ["1", { ...BASE, use: "sometimes", accounts: { work: WORK } }, ["Claude Code: launch share 0 → none"]]]) {
    const g = await guidedRun({ config: pair, classes: metered, answers: ["1", which, "6", "", "b", "b", "8"] });
    expect([g.r.ok, g.left, g.saved.claude, review(g)]).toEqual([true, 0, saved, lines]);
    expect(current(g, "Claude Code")).toContain("1. no share (counts as 1) [current]");
  }
  // The harness's own login is a subscription: its account waits for it, except on work the user keeps from that login,
  // where it takes turns with the other metered one.
  for (const [hardest, offered] of [["strong", false], ["standard", true]]) {
    const g = await guidedRun({ config: { subscriptions: { claude: { ...BASE, hardest_work: hardest, accounts: { work: { folder: WORK, hardest_work: "strong", share: 3 }, two: { folder: B, hardest_work: "strong" } } } } },
      classes: { claude: "included", "claude-work": "metered", "claude-two": "metered" }, answers: ["1", "2", "b", "b", "8"] });
    expect([g.r.ok, g.left, hardest, g.shown.join("\n").includes("Launch share (3)")]).toEqual([true, 0, hardest, offered]);
  }
  // A hardest work that is no level reads as strong here too, so the pair is still asked its shares.
  const misspelt = await guidedRun({ config: { subscriptions: { claude: { ...BASE, hardest_work: "stong", accounts: { work: WORK } } } }, classes: { claude: "metered", "claude-work": "metered" }, answers: ["1", "1", "b", "b", "8"] });
  expect(misspelt.shown.join("\n")).toContain("Launch share (none)");
  // A share written as a word that is no share: Enter on no share takes it out, and the review does not say none to none.
  const word = await guidedRun({ config: { subscriptions: { claude: { ...BASE, share: "none", accounts: { work: WORK } } } }, classes: metered, answers: ["1", "1", "6", "", "b", "b", "8"] });
  expect([word.r.ok, word.left, word.saved.claude, review(word)]).toEqual([true, 0, { ...BASE, accounts: { work: WORK } }, ['Claude Code: launch share "none" → none']]);
  // A reserve typed as another share is kept as typed, so Enter on a saved 10.4% (the 8th: another share, then Enter) changes nothing.
  const fine = sub({ hardest_work: "strong", reserve: 0.104 });
  const same = await guidedRun({ config: fine, answers: ["1", "1", "4", "8", "", "b", "b", "8"] });
  expect([same.r.ok, same.left, same.saved, review(same)]).toEqual([true, 0, fine.subscriptions, []]);
  const exact = sub({ hardest_work: "strong", reserve: 0.250000000000001 }), shown = await guidedRun({ config: exact, answers: ["1", "1", "4", "8", "", "b", "b", "8"] }); // it stands beside the 25% preset, so another share is the 8th here too
  expect([shown.r.ok, shown.left, shown.saved, review(shown)]).toEqual([true, 0, exact.subscriptions, []]);
  const typed = await guidedRun({ config: fine, answers: ["1", "1", "4", "8", "12.3456%", "b", "b", "8"] });
  expect([typed.r.ok, typed.left, typed.saved.claude.reserve, review(typed)]).toEqual([true, 0, 0.123456, ["Claude Code: reserve 10.4% → 12.3456%"]]);
  // Its models by work level are asked up to the hardest work routr reads, strong: three levels, not none.
  const levels = await guidedRun({ config: nulls, skipLevelModels: false, answers: ["1", "1", "6", "y", "", "", "", "b", "b", "8"] });
  expect([levels.r.ok, levels.left, levels.asked.filter((q) => q.startsWith("Claude Code: model for"))]).toEqual([true, 0, ["Claude Code: model for basic work", "Claude Code: model for standard work", "Claude Code: model for strong work"]]);
});

test("guided setup adds no account for a harness while its saved accounts hold one routr cannot use, and says so", async () => {
  // Its folder is no full path, so the config loader leaves it out and the screen does not list it: an account added
  // beside it could take its name, and write this run's answers over what it saved.
  const work = { folder: "not/a/full/path", hardest_work: "basic", reserve: 0.4, use: "fallback" }, config = { subscriptions: { claude: { ...BASE, accounts: { work, home: WORK } } } };
  expect(loadConfig(configFile(config.subscriptions)).config.subscriptions["claude-work"]).toBeUndefined();
  const told = "Claude Code: your settings file holds an account of it that routr cannot use, so no account is added here until that entry is corrected or deleted in the file (routr doctor says why)";
  // Subscriptions (Claude Code, its account home, Back: no line to add one), Claude Code's use to fallback, Back, Back, Save.
  const listed = await guidedRun({ config, leftOut: ["claude-work"], answers: ["1", "1", "5", "3", "b", "b", "8"] });
  expect([listed.r.ok, listed.left, listed.saved.claude]).toEqual([true, 0, { ...config.subscriptions.claude, use: "fallback" }]);
  expect(listed.shown.find((q) => q.startsWith("Subscriptions")).split("\n").map((l) => l.trim().replace(/ \(.*/, ""))).toEqual(["Subscriptions", "1. Claude Code", "2. Claude Code · home", "3. Back", "Number [Enter = 1]"]);
  expect(listed.shown[0]).toContain("1. Subscriptions (change a subscription's settings)");
  expect(listed.said.split(told).length).toBe(2); // said once, however often the list is drawn
  // A walk of every question (--force: which subscriptions, Claude Code's five settings, the export, Save) asks for no
  // added account either, and says so where it would have asked.
  const walked = await guidedRun({ config: { telemetry: false, subscriptions: { claude: { ...BASE, accounts: { work } } } }, leftOut: ["claude-work"], args: ["--force"], answers: ["", "", "", "", "", "", "n", "1"] });
  expect([walked.r.ok, walked.left, walked.saved.claude.accounts, walked.asked.filter((q) => q.startsWith("Do you have another")), walked.said.split(told).length]).toEqual([true, 0, { work }, [], 2]);
  // `accounts` that is no object at all: the same, where a name taken as one of its keys reached a save that threw.
  for (const accounts of ["x", [], ""]) {
    const text = { subscriptions: { claude: { ...BASE, accounts } } };
    const t = await guidedRun({ config: text, leftOut: ["claude-0"], answers: ["1", "2", "8"] }); // Subscriptions, Back (the 2nd: no line to add one), Exit
    expect([t.r.ok, t.left, t.saved, t.said.includes(told)]).toEqual([true, 0, text.subscriptions, true]);
  }
  // With every saved account read, one is added as before, under any name the file does not hold.
  const g = await guidedRun({ config: { subscriptions: { claude: { ...BASE, accounts: { home: OUT } } } }, signedOut: ["claude-home"], answers: ["1", "3", "constructor", WORK, "", "", "", "b", "8"] });
  expect([g.r.ok, g.left, g.saved.claude.accounts, g.said.includes(told)]).toEqual([true, 0, { home: OUT, constructor: WORK }, false]);
});

test("guided setup draws no row for a settings entry under a name that is no harness, and a save leaves it as written", async () => {
  // `claude-work` beside Claude Code's own entry was drawn as an account row, with the folder of the entry under
  // `accounts` and settings of both, and a name that reads as no account (`foo`) stopped the screen with an error.
  const top = { hardest_work: "basic", reserve: 0.5, default_model: "m-top" }, work = { folder: WORK, default_model: "m2" };
  for (const others of [{ "claude-work": top }, { foo: top }, { "claude-work": top, foo: { accounts: { a: WORK } } }]) {
    const config = { subscriptions: { claude: { ...BASE, accounts: { work } }, ...others } };
    // The config loader leaves the entry at the top out, and reads the account under `accounts` whatever its name.
    expect(loadConfig(configFile(config.subscriptions)).config.subscriptions["claude-work"]).toMatchObject({ harness: "claude", default_model: "m2" });
    // Subscriptions, Claude Code, its use to fallback, Back, Back, Save.
    const g = await guidedRun({ config, answers: ["1", "1", "5", "3", "b", "b", "8"] });
    expect([g.r.ok, g.left, g.saved]).toEqual([true, 0, { ...config.subscriptions, claude: { ...config.subscriptions.claude, use: "fallback" } }]);
    expect(g.shown.find((q) => q.startsWith("Subscriptions")).split("\n").map((l) => l.trim().replace(/ \(.*/, "")))
      .toEqual(["Subscriptions", "1. Claude Code", "2. Claude Code · work", "3. + Add another Claude Code account", "4. Back", "Number [Enter = 1]"]);
    expect([g.said.includes("m-top"), g.said.includes("Claude Code · work")]).toEqual([false, true]);
  }
  // A name the file holds at the top is free, as the entry there is no subscription: + Add another, the name work,
  // then back at its folder, Back, Exit.
  const named = await guidedRun({ config: { subscriptions: { claude: BASE, "claude-work": top } }, answers: ["1", "2", "work", "b", "3", "8"] });
  expect([named.r.ok, named.said.includes("claude-work is already a subscription"), named.asked.filter((q) => q.startsWith("Its folder")).length]).toEqual([true, false, 1]);
});

test("a routr setup save leaves a settings entry under a name that is no harness as written", async () => {
  // One that lacked a hardest work or reserve stopped any save with an error, and under an account's name the
  // suggestion for it was written into that account's entry.
  const { setup } = await import("../../src/setup/setup.ts"), dir = scratch("accounts-no-harness-save"), path = join(dir, "config.json");
  const subscriptions = { claude: { ...BASE, accounts: { work: WORK } }, foo: { default_model: "x" }, "claude-work": {} };
  writeFileSync(path, JSON.stringify({ telemetry: false, subscriptions: { ...subscriptions, foo: { ...subscriptions.foo, metered_rank: "first" } } }));
  const said = [], r = await setup(["--config", path, "--yes", "--reserve", "claude=20%"], { inspect: async () => ({ runtime: "routr 0.0.0-dev (from source)", from_source: true, herdr: { path: "/bin/herdr", skill: true }, harnesses: { claude: { command: "claude", installed: true, signed_in: true, models: [] } }, accounts: {},
    config: { path, exists: true, subscriptions: Object.keys(subscriptions), off: [], problems: [], notes: [] }, skill: [], decision: [{ works: true, model: "jev", ms: 300 }], auto_update: { on: false, why_off: "running from source" }, telemetry: { on: false, why_off: "not turned on" }, next_steps: [] }),
    install: () => ({}), share: () => {}, key: async () => ({ ok: true }), hasKey: () => true, print: (t) => said.push(t) });
  expect([r.ok, r.error, JSON.parse(readFileSync(path, "utf8")).subscriptions]).toEqual([true, undefined, { ...subscriptions, claude: { ...subscriptions.claude, reserve: 0.2 } }]);
  // The key that does nothing goes from any entry, and no flag is suggested for a name setup's flags refuse.
  expect(r.did.join("\n").match(/foo\.metered_rank removed[^,\n]*/)?.[0]).toBe("foo.metered_rank removed (no longer used)");
  // The closing line names the settings of the entries setup writes, where it read "foo takes undefined work, reserve NaN%".
  expect(said.join("\n")).toMatch(/Your settings are plain JSON at .+: claude takes strong work, reserve 20%\. Change one/);
});

test("settings written as anything but an object are never saved over: setup is refused with the file as written, and --force says it wrote them anew", async () => {
  // A save over text as `subscriptions` wrote it back a letter to a key, and one over a list as the whole file said it
  // wrote settings the file did not keep. The settings reader said nothing of the first, and nor did --force.
  const { setup } = await import("../../src/setup/setup.ts"), dir = scratch("not-settings"), path = join(dir, "config.json");
  let inspected = 0;
  const run = (written, flags) => {
    writeFileSync(path, JSON.stringify(written));
    return setup(["--config", path, "--yes", "--json", ...flags], { inspect: async () => (inspected++, { harnesses: { claude: { installed: true, signed_in: true, models: [] } }, accounts: {}, config: { path, exists: true, subscriptions: [], off: [] }, skill: [], decision: [{ works: true }], next_steps: [] }),
      install: () => ({}), share: () => {}, key: async () => ({ ok: true }), hasKey: () => true, print: () => {} });
  };
  const saved = () => JSON.parse(readFileSync(path, "utf8")), anew = (r) => r.did.filter((d) => d.endsWith("the rebuild writes it anew"));
  for (const bad of ["text", [], [{ claude: BASE }], 0, false, null]) {
    const section = { telemetry: false, subscriptions: bad };
    inspected = 0;
    for (const flags of [[], ["--reserve", "claude=20%"], ["--account", `claude-work=${WORK}`]]) {
      const r = await run(section, flags), file = await run(bad, flags);
      expect(inspected).toBe(0); // refused first, so no harness or account is said to be what is wrong
      expect([r.ok, r.error]).toEqual([false, `subscriptions in ${path} is not written as settings ({ … }), so routr setup changes nothing: correct or delete it in the file first, or rebuild the file with --force`]);
      expect([file.ok, file.error, saved()]).toEqual([false, `${path} holds no settings object. Fix it in the file: --force keeps nothing from a file like this. To rewrite it anyway: routr setup --force`, bad]);
    }
    await run(section, []);
    expect(saved()).toEqual(section);
    // The other command that writes the file, refused before its own state is written.
    writeFileSync(path, JSON.stringify(bad));
    for (const on of [true, false]) expect([setTelemetry(on, path, { ledger: join(dir, "ledger.jsonl") }), saved(), readdirSync(dir)]).toEqual([{ ok: false, error: `${path} holds no settings object; fix it first` }, bad, readdirSync(dir).filter((f) => f.startsWith("config.json"))]);
    writeFileSync(path, JSON.stringify(section));
    const read = loadConfig(path);
    expect([Object.keys(read.config.subscriptions), read.notes]).toEqual([[], ["subscriptions: it is not written as settings ({ … }), so every entry is left out: correct or delete it in the file first, as routr setup changes nothing until then but with --force, which rebuilds the file"]]);
    const forced = await run(section, ["--force"]);
    expect([forced.ok, anew(forced), Object.keys(saved().subscriptions)]).toEqual([true, ["--force: subscriptions was not written as settings ({ … }): the rebuild writes it anew"], ["claude"]]);
    const whole = await run(bad, ["--force"]);
    expect([whole.ok, anew(whole), Object.keys(saved().subscriptions)]).toEqual([true, [`--force: ${path} holds no settings object: the rebuild writes it anew`], ["claude"]]);
  }
  // A key no setting has is said as gone, also one every object answers to.
  expect((await run({ telemetry: false, subscriptions: {}, constructor: 1 }, ["--force"])).did).toContain("--force: constructor 1: not kept");
  // A file with no subscriptions, or none in it yet, takes settings as before, and nothing is said to be wrong.
  for (const fine of [{ telemetry: false }, { telemetry: false, subscriptions: {} }]) for (const flags of [[], ["--force"]]) {
    const r = await run(fine, flags);
    expect([r.ok, anew(r), Object.keys(saved().subscriptions)]).toEqual([true, [], ["claude"]]);
  }
});

test("a settings file written after setup looked for one is never replaced, whatever it holds", async () => {
  // A first run took the inspection's word that there was no file, and wrote over the new one with no backup.
  const { setup } = await import("../../src/setup/setup.ts"), dir = scratch("late-file"), path = join(dir, "config.json");
  for (const late of ["[]", "not json", JSON.stringify({ telemetry: false, subscriptions: { claude: BASE } })]) for (const flags of [[], ["--force"], ["--reserve", "claude=20%"]]) {
    rmSync(path, { force: true });
    const r = await setup(["--config", path, "--yes", "--json", ...flags], { inspect: async () => { writeFileSync(path, late); return { harnesses: { claude: { installed: true, signed_in: true, models: [] } }, accounts: {}, config: { path, exists: false, subscriptions: [], off: [] }, skill: [], decision: [{ works: true }], next_steps: [] }; },
      install: () => { throw new Error("nothing is installed in a refused run"); }, share: () => {}, key: async () => ({ ok: true }), hasKey: () => true, print: () => {} });
    expect([r.ok, r.error, readFileSync(path, "utf8"), readdirSync(dir)]).toEqual([false, `${path} was written while routr setup was looking at this machine, so it changes nothing: run it again`, late, ["config.json"]]);
  }
  // One that appears later, while the questions are answered or the skill is installed, is kept as the backup, and said.
  rmSync(path, { force: true });
  const mine = JSON.stringify({ telemetry: false, subscriptions: { claude: BASE } }), r = await setup(["--config", path, "--yes", "--json"], { inspect: async () => ({ harnesses: { claude: { installed: true, signed_in: true, models: [] } }, accounts: {}, config: { path, exists: false, subscriptions: [], off: [] }, skill: [], decision: [{ works: true }], next_steps: [] }),
    install: () => { writeFileSync(path, mine); return {}; }, share: () => {}, key: async () => ({ ok: true }), hasKey: () => true, print: () => {} });
  expect([r.ok, readFileSync(`${path}.bak`, "utf8"), r.did.filter((d) => d.startsWith("kept "))]).toEqual([true, mine, [`kept the ${path} that was written while setup ran, as ${path}.bak`]]);
});

test("a harness entry written as anything but settings is left out with a note, and routr setup is refused over it with the file as written", async () => {
  // The settings reader read one as a subscription with nothing set, and named setup flags for it. A save over text
  // or a number stopped with an error, and one over a list or null said it set what the file did not keep.
  const { setup } = await import("../../src/setup/setup.ts"), dir = scratch("harness-entry-not-settings"), path = join(dir, "config.json");
  let inspected = 0;
  const run = (written, flags) => {
    writeFileSync(path, JSON.stringify({ telemetry: false, subscriptions: { ...written, codex: BASE } }));
    return setup(["--config", path, "--yes", "--json", ...flags], { inspect: async () => { inspected++; return { harnesses: { claude: { installed: true, signed_in: true, models: [] }, codex: { installed: true, signed_in: true, models: [] } }, accounts: {}, config: { path, exists: true, subscriptions: ["codex"], off: [] }, skill: [], decision: [{ works: true }], next_steps: [] }; },
      install: () => ({}), share: () => {}, key: async () => ({ ok: true }), hasKey: () => true, print: () => {} });
  };
  const file = () => JSON.parse(readFileSync(path, "utf8")).subscriptions;
  for (const written of [{ claude: "legacy" }, { claude: [1] }, { claude: 0 }, { claude: null }, { cursor: 5 }]) for (const flags of [["--reserve", "codex=20%"], ["--hardest", "claude=basic"], ["--account", `claude-work=${WORK}`], []]) {
    const r = await run(written, flags), [key] = Object.keys(written);
    expect([r.ok, r.error]).toEqual([false, `subscriptions.${key} in ${path} is not written as settings ({ … }), so routr setup changes nothing: correct or delete it in the file first, or rebuild the file with --force`]);
    expect([file(), inspected]).toEqual([{ ...written, codex: BASE }, 0]); // refused before anything is inspected
    // Named as the file has it, and nothing says setup renames a key it will not touch.
    const read = loadConfig(path);
    expect([Object.keys(read.config.subscriptions), read.notes]).toEqual([["codex"], [`subscriptions.${key}: its entry is not written as settings ({ … }), so it is left out: correct or delete it in the file first, as routr setup changes nothing until then but with --force, which rebuilds the file`]]);
  }
  // Beside a former name's entry, the current name's is the one read, so neither is used, and neither is said to be.
  writeFileSync(path, JSON.stringify({ telemetry: false, subscriptions: { cursor: BASE, grok: null, codex: BASE } }));
  const unheld = "subscriptions.grok: its entry is not written as settings ({ … }), so it is left out: correct or delete it in the file first, as routr setup changes nothing until then but with --force, which rebuilds the file";
  expect(loadConfig(path).notes).toEqual([unheld, "subscriptions.cursor is left out, as subscriptions.grok is in the file: delete one of the two by hand"]);
  // It comes before every note that names a setup command, as that command is refused until the entry is corrected.
  writeFileSync(path, JSON.stringify({ update_channel: "nightly", subscriptions: { codex: { reserve: 0.1 }, grok: null } }));
  const ordered = loadConfig(path).notes;
  expect([ordered[0], ordered.slice(1).filter((n) => n.includes("routr setup --")).length]).toEqual([unheld, 2]);
  // Two of them are in the order setup refuses over them, so correcting the first note's entry moves its refusal on.
  writeFileSync(path, JSON.stringify({ subscriptions: { codex: null, cursor: [] } }));
  expect(loadConfig(path).notes.map((n) => n.split(":")[0])).toEqual(["subscriptions.codex", "subscriptions.cursor"]);
  // The file is read again for the write, after the harnesses are asked: one changed meanwhile is refused there.
  writeFileSync(path, JSON.stringify({ telemetry: false, subscriptions: { claude: BASE, codex: BASE } }));
  const changed = JSON.stringify({ telemetry: false, subscriptions: { claude: [1], codex: BASE } });
  const late = await setup(["--config", path, "--yes", "--json", "--reserve", "claude=20%"], { inspect: async () => { writeFileSync(path, changed); return { harnesses: { claude: { installed: true, signed_in: true, models: [] }, codex: { installed: true, signed_in: true, models: [] } }, accounts: {}, config: { path, exists: true, subscriptions: ["claude", "codex"], off: [] }, skill: [], decision: [{ works: true }], next_steps: [] }; },
    install: () => { throw new Error("nothing is installed in a refused run"); }, share: () => {}, key: async () => ({ ok: true }), hasKey: () => true, print: () => {} });
  expect([late.ok, late.error.startsWith(`subscriptions.claude in ${path} is not written as settings`), readFileSync(path, "utf8")]).toEqual([false, true, changed]);
  // A former name's entry that is left out for the current one is not what stops a save: the save removes it.
  const both = await run({ cursor: 5, grok: BASE }, ["--reserve", "codex=20%"]);
  expect([both.ok, Object.hasOwn(file(), "cursor"), file().grok, file().codex]).toEqual([true, false, BASE, { ...BASE, reserve: 0.2 }]);
  // --show only reads, and a rebuild writes every entry anew.
  writeFileSync(path, JSON.stringify({ telemetry: false, subscriptions: { claude: "legacy", codex: BASE } }));
  expect((await setup(["--config", path, "--show", "--json"], { print: () => {} })).ok).toBe(true);
  const rebuilt = await run({ claude: "legacy" }, ["--force"]);
  expect([rebuilt.ok, typeof file().claude, file().claude.hardest_work]).toEqual([true, "object", "strong"]);
});

test("routr setup --account over an account written as a list replaces it with the folder", async () => {
  // The folder was set on the list, which the file does not keep: the run said the folder changed, and the entry stayed.
  const { setup } = await import("../../src/setup/setup.ts"), dir = scratch("accounts-list-entry"), path = join(dir, "config.json");
  writeFileSync(path, JSON.stringify({ telemetry: false, subscriptions: { claude: { ...BASE, accounts: { work: ["x"], home: { folder: OUT, reserve: 0.4 } } } } }));
  const r = await setup(["--config", path, "--yes", "--json", "--account", `claude-work=${WORK}`], { inspect: async () => ({ harnesses: { claude: { installed: true, signed_in: true, models: [] } }, accounts: { "claude-home": { harness: "claude", signed_in: true } }, config: { path, exists: true, subscriptions: ["claude", "claude-home"], off: [] }, skill: [], decision: [{ works: true }], next_steps: [] }),
    install: () => ({}), share: () => {}, key: async () => ({ ok: true }), hasKey: () => true, print: () => {}, accountSignIn: async () => ({ state: "yes" }) });
  expect([r.ok, r.did.filter((d) => d.includes("claude-work"))]).toEqual([true, [`changed claude-work's folder ["x"] → ${JSON.stringify(WORK)}`]]);
  expect(JSON.parse(readFileSync(path, "utf8")).subscriptions.claude.accounts).toEqual({ work: WORK, home: { folder: OUT, reserve: 0.4 } });
  expect(loadConfig(path).config.subscriptions["claude-work"]).toMatchObject({ harness: "claude", config_dir: WORK });
  // `accounts` itself written as a list or as text holds no account and takes none: refused, and the file is as it was
  // (the run said the account was added and the list stayed, or stopped with an error).
  for (const accounts of [["old"], "old"]) {
    const text = JSON.stringify({ telemetry: false, subscriptions: { claude: { ...BASE, accounts } } }); writeFileSync(path, text);
    const no = await setup(["--config", path, "--yes", "--json", "--account", `claude-work=${WORK}`], { inspect: async () => ({ harnesses: { claude: { installed: true, signed_in: true, models: [] } }, accounts: {}, config: { path, exists: true, subscriptions: ["claude"], off: [] }, skill: [], decision: [{ works: true }], next_steps: [] }),
      install: () => ({}), share: () => {}, key: async () => ({ ok: true }), hasKey: () => true, print: () => {}, accountSignIn: async () => ({ state: "yes" }) });
    expect([no.ok, no.error, readFileSync(path, "utf8")]).toEqual([false, `--account claude-work=…: subscriptions.claude.accounts in ${path} is not written as <name>: <folder> entries, so no account can be added under it: correct or delete it in the file first`, text]);
  }
});

test("a harness command run in the person's terminal gets the account's folder, and routr waits for it and takes its exit code", async () => {
  const { attended } = await import("../../src/platform/processes.ts");
  const dir = scratch("accounts-attended"), out = join(dir, "seen");
  // The child writes what it was given to a file: its output is the terminal's, so nothing of it is captured here.
  const code = await attended(process.execPath, ["-e", `require("node:fs").writeFileSync(${JSON.stringify(out)}, String(process.env.TESTY_HOME)); process.exit(3);`], { account: { TESTY_HOME: WORK } });
  expect([code, readFileSync(out, "utf8")]).toEqual([3, WORK]);
  expect(await attended(join(dir, "no-such-command"), [])).toBeNull();
  // One ended by a signal did start: a number, never the null that means it could not (128 + SIGTERM's 15 off Windows).
  const killed = await attended(process.execPath, ["-e", `process.kill(process.pid, "SIGTERM"); setTimeout(() => {}, 30000);`]);
  expect(typeof killed).toBe("number");
  if (process.platform !== "win32") expect(killed).toBe(143);
});

test("guided setup: a removed account frees its name and folder in the same run, and nothing is written in its folder", async () => {
  const config = { subscriptions: { claude: { ...BASE, accounts: { work: WORK } } } };
  // Remove work, then add another account on its folder: accepted, and the skills step leaves work's folder alone.
  const reuse = await guidedRun({ config, answers: ["1", "2", "7", "y", "2", "next", WORK, "", "", "", "b", "8"] });
  expect([reuse.r.ok, reuse.left, reuse.saved.claude.accounts]).toEqual([true, 0, { next: WORK }]);
  expect(reuse.installs.at(-1).accounts.map((a) => a.label)).toEqual(["claude-next"]);
  // Its own name again waits for the save, and says so.
  const again = await guidedRun({ config, answers: ["1", "2", "7", "y", "2", "work", "b", "b", "8"] });
  expect([again.r.ok, again.left, again.saved.claude.accounts]).toEqual([true, 0, undefined]);
  expect(again.said).toContain("claude-work is being removed in this run: save, then add it again");
  // One added and removed in the same run leaves nothing, and its name and folder are free at once.
  const undo = await guidedRun({ config: { subscriptions: { claude: { ...BASE } } }, answers: ["1", "2", "tmp", WORK, "", "", "", "2", "7", "y", "2", "tmp", WORK, "", "", "", "b", "8"] });
  expect([undo.r.ok, undo.left, undo.saved.claude.accounts]).toEqual([true, 0, { tmp: WORK }]);
});

test("guided setup: an account that is not signed in can be signed in from the list, or removed", async () => {
  const config = { subscriptions: { claude: { ...BASE, accounts: { out: OUT } } } };
  const fix = await guidedRun({ config, signedOut: ["claude-out"], answers: ["1", "2", "1", "y", "2", "3", "1", "b", "b", "8"] }); // Sign in now, open it once, then its settings open: hardest work, basic
  // Signed in from the list, it is offered its first run as one being added is.
  expect([fix.r.ok, fix.left, fix.logins, fix.opens, fix.saved.claude.accounts.out]).toEqual([true, 0, [{ CLAUDE_CONFIG_DIR: OUT }], [OUT], { folder: OUT, hardest_work: "basic" }]);
  const shut = await guidedRun({ config, signedOut: ["claude-out"], answers: ["1", "2", "1", "n", "b", "8"] });
  expect([shut.left, shut.opens]).toEqual([0, []]);
  expect(shut.said).toContain("Claude Code · out: not opened. A worker there stops at Claude Code's first-run questions until someone answers them once.");
  const drop = await guidedRun({ config, signedOut: ["claude-out"], answers: ["1", "2", "2", "y", "b", "8"] }); // Remove this account, yes
  expect([drop.r.ok, drop.left, drop.logins, drop.saved.claude]).toEqual([true, 0, [], BASE]);
});

test("after a sign-in run from guided setup, leaving without saving says the sign-in happened", async () => {
  const config = { subscriptions: { claude: { ...BASE } } };
  const quit = await guidedRun({ config, answers: ["1", "2", "max2", OUT, "y", "n", "", "", "", "b", "9"] }); // signed in, not opened, then Exit without saving
  expect([quit.r.ok, quit.r.cancelled, quit.left, quit.saved]).toEqual([false, true, 0, config.subscriptions]);
  expect(quit.r.error).toBe(`setup stopped: your settings were not changed (ran Claude Code's sign-in for ${OUT}: that folder and what it signed in stay)`);
});

test("the terminal UI hands the keyboard to another program: raw mode off and input paused while it runs", async () => {
  const { createUI } = await import("../../src/cli/tui.ts"), { EventEmitter } = await import("node:events");
  const input = Object.assign(new EventEmitter(), { isRaw: false, paused: false, setRawMode(on) { this.isRaw = on; }, pause() { this.paused = true; }, resume() { this.paused = false; }, read() {} });
  const ui = createUI({ input, output: { write() {}, columns: 80, rows: 24, on() {}, removeListener() {} }, env: {} });
  const asked = ui.confirm({ message: "go?", initial: true });
  expect([input.isRaw, input.paused, input.listenerCount("keypress")]).toEqual([true, false, 1]);
  input.emit("keypress", "y", { name: "y" });
  expect(await asked).toBe(true);
  const during = await ui.handOff(async () => [input.isRaw, input.paused, input.listenerCount("keypress")]);
  expect(during).toEqual([false, true, 0]);
  // The next question takes the terminal back.
  const next = ui.confirm({ message: "again?", initial: true });
  expect([input.isRaw, input.paused]).toEqual([true, false]);
  input.emit("keypress", "n", { name: "n" });
  expect(await next).toBe(false);
  ui.close();
});

test("guided setup: a name removed and added again keeps its folder to itself, a sign-in is said on a plain Exit, and Esc at the first-run question still adds the account", async () => {
  const config = { subscriptions: { claude: { ...BASE } } };
  // Add tmp, remove it, add tmp again on the same folder, then another name on that folder: refused.
  const guard = await guidedRun({ config, answers: ["1", "2", "tmp", WORK, "", "", "", "2", "7", "y", "2", "tmp", WORK, "", "", "", "3", "other", WORK, "b", "8"] });
  expect([guard.r.ok, guard.left, guard.saved.claude.accounts]).toEqual([true, 0, { tmp: WORK }]);
  expect(guard.said).toContain("Claude Code · other: its folder is claude-tmp's too, and one folder is one account");
  // A sign-in that did not take, then Exit with routr's skills already complete: the screen still says a sign-in ran, once.
  const complete = ["routr", "routr-orchestrate"].map((name) => ({ name, where: `~/.agents/skills/${name}`, version: "0.0.0-dev", ours: true, missing: [], extra: [] }));
  const exit = await guidedRun({ config, loginWorks: false, skill: complete, answers: ["1", "2", "max2", OUT, "y", "2", "max2", OUT, "y", "b", "8"] });
  expect([exit.r.ok, exit.left, exit.saved]).toEqual([true, 0, config.subscriptions]);
  expect(exit.said.split(`ran Claude Code's sign-in for ${OUT}`).length - 1).toBe(1);
  // Signed in, then Esc at "Open Claude Code in it once now?": added, not opened, and what that leaves is said.
  const esc = await guidedRun({ config, answers: ["1", "2", "max2", OUT, "y", "b", "", "", "", "b", "8"] });
  expect([esc.r.ok, esc.left, esc.opens, esc.saved.claude.accounts]).toEqual([true, 0, [], { max2: OUT }]);
  expect(esc.said).toContain("Claude Code · max2: not opened. A worker there stops at Claude Code's first-run questions until someone answers them once.");
});

test("from a source checkout beside a release's skills, an added account's note names what is missing: the skills in its folder", async () => {
  const release = ["routr", "routr-orchestrate"].map((name) => ({ name, where: `~/.agents/skills/${name}`, version: "0.5.0", ours: true, missing: [], extra: [] }));
  const g = await guidedRun({ config: { subscriptions: { claude: { ...BASE } } }, skill: release, answers: ["1", "2", "work", WORK, "", "", "", "b", "8"] });
  expect([g.r.ok, g.left, g.installs, g.saved.claude.accounts]).toEqual([true, 0, [], { work: WORK }]);
  expect(g.r.skipped.join(" ")).toContain("routr's skills need repair (claude-work's folder has no routr skills yet), but this routr runs from a source checkout");
});

test("a sign-in run twice for one folder, spelled two ways, is said once", async () => {
  const config = { subscriptions: { claude: { ...BASE } } };
  const twice = await guidedRun({ config, loginWorks: false, answers: ["1", "2", "max2", OUT, "y", "2", "max2", `${OUT}/.`, "y", "b", "8"] });
  expect([twice.left, twice.logins.length]).toEqual([0, 2]);
  expect(twice.said.split("ran Claude Code's sign-in for ").length - 1).toBe(1);
});

test("Ctrl+C at an accessible-mode question cancels the run as it does at a drawn prompt", async () => {
  const { createUI, CANCEL } = await import("../../src/cli/tui.ts"), { PassThrough } = await import("node:stream");
  const before = process.listenerCount("SIGINT"), input = new PassThrough();
  const ui = createUI({ input, output: { write() {}, columns: 80, rows: 24, on() {}, removeListener() {} }, env: {}, accessible: true });
  const asked = ui.confirm({ message: "go?", initial: true });
  await new Promise((r) => setTimeout(r, 10));
  expect(process.listenerCount("SIGINT")).toBe(before + 1);
  process.emit("SIGINT");
  expect(await asked).toBe(CANCEL);
  // An answered question leaves nothing listening.
  const next = ui.confirm({ message: "again?", initial: true });
  await new Promise((r) => setTimeout(r, 10)); input.write("n\n");
  expect([await next, process.listenerCount("SIGINT")]).toEqual([false, before]);
  ui.close();
});

test("an account whose harness is no longer on this machine is still in doctor's answer, and can be taken out", async () => {
  const dir = scratch("accounts-gone"), path = configFile({ claude: sub({ accounts: { work: WORK } }) }), env = cliEnv(dir, { PATH: dir, ROUTR_NO_UPDATE: "1" });
  const doc = JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, "doctor", "--json", "--config", path], { env }).stdout.toString());
  expect(doc.accounts["claude-work"]).toEqual({ harness: "claude", signed_in: false, sign_in: "`claude` was not found on this machine" });
  const out = JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, "setup", "--yes", "--json", "--config", path, "--remove-account", "claude-work"], { env }).stdout.toString());
  expect([out.ok, JSON.parse(readFileSync(path, "utf8")).subscriptions.claude.accounts]).toEqual([true, undefined]);
  // In the guided list it is shown with why, and offered removal, never a sign-in.
  const g = await guidedRun({ config: { subscriptions: { claude: { ...BASE, accounts: { work: WORK } } } }, installed: false, answers: ["1", "2", "1", "y", "b", "8"] });
  expect([g.r.ok, g.left, g.logins, g.saved.claude.accounts]).toEqual([true, 0, [], undefined]);
  expect(g.asked).toContain("Claude Code · work: `claude` was not found on this machine");
}, 60_000); // starts doctor and setup, each a process with harness probes: slow on Windows

test("guided setup: an account that walks its harness's table and changes nothing goes on following it", async () => {
  const config = { subscriptions: { claude: { ...BASE, by_level: { basic: { model: "m-own" } }, accounts: { work: { folder: WORK, hardest_work: "basic" } } } } };
  // The account (2nd) → Models by work level (6th) → Yes → its basic model and effort left as they are → Back. Then the
  // harness → the same setting → Yes → basic and standard left, strong set to the second model → Back twice → Save.
  const g = await guidedRun({ config, skipLevelModels: false, answers: ["", "2", "6", "y", "", "", "b", "1", "6", "y", "", "", "", "3", "", "b", "b", "8"] });
  expect([g.r.ok, g.left]).toEqual([true, 0]);
  expect(g.saved.claude.by_level).toEqual({ basic: { model: "m-own" }, strong: { model: "m2" } });
  // Nothing of its own was answered: no table is written for it, so it reads the harness's, the new level included.
  expect(g.saved.claude.accounts.work).toEqual({ folder: WORK, hardest_work: "basic" });
  // One that does change a level keeps the table it then has as its own.
  const own = await guidedRun({ config, skipLevelModels: false, answers: ["", "2", "6", "y", "3", "", "b", "b", "8"] });
  expect([own.r.ok, own.left, own.saved.claude.accounts.work.by_level]).toEqual([true, 0, { basic: { model: "m2" } }]);
});

test("flag and guided saves keep unrecognized values alongside a real model change", async () => {
  const other = { empty: null, text: "other", count: 42, list: ["future", { option: true }] };
  const config = { subscriptions: { claude: BASE, ...other } };
  for (const flow of [{ args: ["--yes", "--model", "claude=m2"], answers: [] }, { answers: ["1", "1", "1", "m2", "b", "b", "8"] }]) {
    const g = await guidedRun({ config, ...flow });
    expect([g.r.ok, g.left, g.saved]).toEqual([true, 0, { claude: { ...BASE, default_model: "m2" }, ...other }]);
  }
});
