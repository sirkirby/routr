import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { cleanup, contract, launch, adviseCommand, checkCommand, usageCommand } from "./contract.mjs";
import { cfg, cliEnv, fakeExecutable, SCRIPT, scratch, herdrOK, herdrError, shellInfo, live } from "./helpers.mjs";
import { briefSha } from "../src/ledger/ledger.ts";
const MARK = "OUTSIDE_TEXT_MARKER_9c61";
const base = ["--subscription", "claude", "--name", "worker", "--model", "model"];
const text = (r) => r.next.map((n) => n.why).join(" ");
const fixture = () => {
  const dir = scratch("review-contracts"), advice = join(dir, "advice.json"), task = join(dir, "task.txt");
  writeFileSync(task, "Fix the test and verify it."); writeFileSync(advice, JSON.stringify({ mode: "dispatch", id: "review", brief_sha: briefSha(readFileSync(task, "utf8")) }));
  return { dir, advice, task };
};
const deps = (run) => ({ run, env: { HERDR_ENV: "1" }, settings: () => cfg(), ready: async () => null });

test("adopted busy, unknown, not-ready and explained states have truthful headlines", async () => {
  for (const [state, ready, explanation] of [["working", true], ["unknown", true], ["idle", false], ["blocked", true, "working"], ["blocked", true, undefined]]) {
    const r = await launch([...base, "--pane", "w1:p9"], deps(async (a) => a[1] === "get" ? herdrOK({ agent: { agent: "claude", cwd: process.cwd(), agent_status: state, interactive_ready: ready } }) : a[1] === "explain" ? herdrOK(explanation ? { state: explanation } : {}) : herdrOK({ text: "question?" })));
    expect(r.state).toBe("needs_input"); expect(r.headline).toContain(r.needs_input.why);
    if (state === "blocked" && explanation === undefined) expect(r.needs_input.herdr).toEqual({ state: "blocked" });
  }
});

test("unranked views explain actual exclusions and never lower basic", async () => {
  const c = cfg({ subscriptions: { claude: { ...cfg().subscriptions.claude, enabled: false } } });
  for (const words of [[], ["claude"], ["--level", "basic"]]) {
    const r = await usageCommand(words, c, {}, { read: async () => [] });
    expect(r.subscriptions.note).toContain("turned off"); expect(r.headline).toContain("turned off"); expect(text(r)).not.toContain("lower level"); expect(text(r)).toContain("eligible subscription");
  }
  const signedOut = await usageCommand(["grok"], cfg(), {}, { read: async () => [{ pool: "grok", signedIn: false, note: "not signed in: run grok login" }] });
  expect(signedOut.subscriptions.note).toContain("not signed in"); expect(text(signedOut)).not.toContain("lower level");
  const unconfigured = await usageCommand(["kiro"], c, {}, { sources: { kiro: { check: async () => ({ ok: true, used_pct: 40 }) } }, read: async () => [] });
  expect(unconfigured.subscriptions.note).toContain("kiro is not configured"); expect(text(unconfigured)).not.toContain("lower level");
});

test("model-less dry runs refuse with a plan and model next step", async () => {
  const r = await launch(["--subscription", "claude", "--name", "worker", "--dry-run"]);
  expect(r.ok).toBe(false); expect(r.error).toContain("--model is required"); expect(r.would_run.length).toBeGreaterThan(0); expect(text(r)).toContain("Choose --model");
});

test("failed refs are unreadable, dirty and untracked refusals offer git status", async () => {
  const f = fixture(), path = join(f.dir, "worker"), sha = "a".repeat(40);
  for (const mode of ["refs-fail", "refs-malformed", "dirty", "untracked", "prunable-refs", "prunable-heads"]) {
    const r = await cleanup(["--cwd", f.dir, "--worktree", "worker"], { env: { HERDR_ENV: "1" }, linked: () => true,
      run: async () => herdrOK({ source: { source_checkout_path: f.dir }, worktrees: [{ path, branch: "worker", is_linked_worktree: true, is_prunable: mode.startsWith("prunable") }] }),
      git: async (_d, a) => ({ code: mode.endsWith("fail") && a[0] === "for-each-ref" ? 1 : 0, out: a[0] === "rev-parse" ? sha : a[0] === "for-each-ref" ? mode === "refs-malformed" ? "BAD" : mode === "prunable-refs" ? null : "refs/heads/worker\n" : a[0] === "worktree" ? mode === "prunable-heads" ? "BAD" : `worktree ${path}\nHEAD ${sha}\ndetached\n` : a[0] === "status" ? mode === "dirty" ? " M a.txt\0" : mode === "untracked" ? "?? new.txt\0" : "" : "" }),
    });
    expect(r.ok).toBe(false);
    if (mode.includes("refs")) { expect(r.headline).toContain("could not read the refs"); expect(r.headline).not.toContain("no branch or tag holds"); expect(text(r)).toContain("refs"); }
    if (mode === "prunable-heads") expect(r.headline).toContain("could not read the recorded commit");
    if (["dirty", "untracked"].includes(mode)) expect(r.next).toContainEqual(expect.objectContaining({ kind: "run", argv: ["git", "-C", path, "status"] }));
  }
});

test("dispatch reports unavailable parts, subagent stays local, check names failed provider", async () => {
  const f = fixture(), askFn = async () => { throw new Error("unavailable"); };
  const dispatch = await adviseCommand("dispatch", "task", { config: cfg() }, {}, { askFn, read: async () => [live("claude", 0.9)] });
  expect(text(dispatch)).toContain("Tell the user what was unavailable");
  const subagent = await adviseCommand("subagent", "task", { config: cfg() }, {}, { askFn });
  expect(subagent.next.filter((n) => /unavailable|fallback|judge the level/i.test(n.why)).map((n) => n.why).join(" ")).not.toMatch(/launch|tell the user/i);
  const checked = await checkCommand({ brief: f.task, report: f.task }, { askFn });
  expect(checked.provider).toBe(checked.unavailable[0].provider);
});

test("startup questions continue directly; failed starts say no task was delivered", async () => {
  const f = fixture(); let ticks = 0;
  for (const refused of [false, true]) {
    let started = false;
    const r = await launch([...base, "--cwd", f.dir, "--task-file", f.task, "--advice", f.advice, "--direction", "right"], { ...deps(async (a) => {
      if (a[1] === "split") return herdrOK({ pane: { pane_id: "w1:p2" } });
      if (a[1] === "read") return herdrOK({ text: started ? "question?" : "user % " });
      if (a[1] === "process-info") return shellInfo([{ pid: 1, name: "zsh", cwd: f.dir }]);
      if (a[1] === "start") { started = true; return refused ? herdrError("invalid_request") : herdrOK(); }
      if (a[1] === "get") return herdrOK({ agent: { agent: "claude", agent_status: "blocked" } });
      if (a[1] === "explain") return herdrOK({ state: "blocked" });
      return herdrOK();
    }), now: () => ticks, sleep: async (ms) => { ticks += ms; } });
    const record = r.next.find((n) => n.template?.startsWith("routr record"));
    if (refused) { expect(record.why).toContain("No task was delivered"); expect(record.template).toContain("--verdict blocked"); }
    else { expect(r.state).toBe("needs_input"); expect(r.next.some((n) => /before closing it or retrying/i.test(n.why))).toBe(false); }
  }
});

test("known herdr error codes stay out of whole launch and cleanup outputs", () => {
  // Unknown markers are discarded immediately; these real codes survive internally for lifecycle decisions.
  const codes = ["agent_not_found", "agent_not_running", "agent_not_ready", "agent_prompt_stalled", "server_not_running", "timeout"];
  const home = scratch("known-herdr-errors"), bin = join(home, "bin"), calls = join(home, "calls.jsonl");
  for (const dir of [bin, join(home, ".config/routr")]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(home, ".config/routr/config.json"), JSON.stringify({ ...cfg(), auto_update: false }));
  fakeExecutable(bin, "herdr", `import { appendFileSync } from 'node:fs';
appendFileSync(process.env.FAKE_CALLS, JSON.stringify(process.argv.slice(2)) + '\\n');
console.error(JSON.stringify({ error: { code: process.env.FAKE_CODE, message: ${JSON.stringify(MARK)} } })); process.exit(1);`);
  fakeExecutable(bin, "claude", `console.log('{"loggedIn":true}');`);
  const env = cliEnv(home, { PATH: bin + delimiter + dirname(process.execPath), HERDR_ENV: "1", FAKE_CALLS: calls });
  const outputs = [];
  for (const code of codes) {
    for (const [command, args, op, exitCode] of [
      ["launch", [...base, "--cwd", home, "--direction", "right"], ["pane", "split"], 1],
      ["cleanup", ["--pane", "w1:p9"], ["pane", "list"], 1],
    ]) {
      writeFileSync(calls, "");
      const result = Bun.spawnSync([process.execPath, SCRIPT, command, ...args], { env: { ...env, FAKE_CODE: code }, stdin: "ignore" });
      expect(result.exitCode).toBe(exitCode); expect(result.stderr.toString()).toBe("");
      const r = contract(JSON.parse(result.stdout.toString()));
      expect(r.ok).toBe(false);
      expect(readFileSync(calls, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line).slice(0, 2))).toContainEqual(op);
      outputs.push({ command, code, output: result.stdout.toString() });
    }
  }
  // Check every field, including error, headline, next, why and warnings; do not exempt diagnostic subtrees.
  const leaks = outputs.filter(({ output }) => [MARK, ...codes].some((text) => output.includes(text)));
  expect(leaks).toEqual([]);
}, 60000); // many CLI runs: Windows CI starts processes slowly, past bun's default 5 s

test("missing herdr gives installation guidance", async () => {
  for (const command of [launch, cleanup]) {
    const args = command === launch ? [...base, "--direction", "right"] : ["--pane", "w1:p9"];
    const r = await command(args, deps(async () => { throw Object.assign(new Error("missing"), { code: "ENOENT" }); }));
    expect(r.headline).toContain("herdr is not installed"); expect(text(r)).toContain("Install herdr");
  }
});
