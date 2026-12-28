import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { COMMANDS } from "../../src/cli/command-table.ts";
import { folderSha } from "../../src/platform/state-files.ts";
import { cliEnv, fakeExecutable, SCRIPT } from "../helpers.mjs";

const B = resolve("/acct/b"), WORK = resolve("/acct/claude-work");
const sub = (over = {}) => ({ hardest_work: "strong", reserve: 0.1, ...over });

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
// Claude exercises both a named folder and a default that must be unset on every turn.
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
