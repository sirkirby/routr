import { expect, test } from "bun:test";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { adviseCommand, checkCommand, cleanup, contract, launch, recordCommand, usageCommand } from "./contract.mjs";
import { ans, cfg, cliEnv, fakeExecutable, fixtureGit, herdrOK, live, mark, markArgs, scratch, SCRIPT, shellInfo } from "./helpers.mjs";
import { DASH_PAGE } from "../src/views/dash.ts";
import { briefSha, read, shareRows } from "../src/ledger/ledger.ts";
import { telemetryRows } from "../src/observability/telemetry.ts";
import { callGit, callHerdr } from "../src/platform/process-boundary.ts";
import { usageFailure } from "../src/usage/usage-failure.ts";
import { COMMANDS } from "../src/cli/command-table.ts";
import { sendCommand, stopCommand, waitCommand, workersCommand } from "../src/workers/workers.ts";
import { workers as workersOf } from "../src/workers/worker.ts";
import { newRecord, recordStore } from "../src/workers/worker-record.ts";
import { launchTeam } from "../src/teams/shell.ts";

const MARK = "OUTSIDE_TEXT_MARKER_9c61";
const TAG_MARK = "lead-tag-marker-9c61"; // a cause detail is a slug, so it cannot carry MARK
// Trace-context carriers in routr's environment: handed on, never shown, logged or stored (docs/guarantees.md).
const CARRIER_MARK = "CARRIER_MARKER_3b7e";
const CARRIED = { TRACEPARENT: `00-${CARRIER_MARK}-tp-01`, TRACESTATE: `k=${CARRIER_MARK},\tz="%x%"`, BAGGAGE: `b=${CARRIER_MARK};p=1,c=d e!&'` };
// The lead's session, as its harness names it: a launch names it and the worker in the worker's BAGGAGE. A baggage
// member routr writes is never printed: only the names of the carriers.
const LEAD = "3b7e0000-1111-4222-8333-444455556666", MEMBER = /gen_ai\.(?:conversation\.id|agent\.name)=/;
const failure = () => ({ ok: false, data: { error: { code: MARK, message: MARK }, other: MARK } });
const base = ["--subscription", "claude", "--name", "worker", "--model", "model"];
const adviceFixture = () => {
  const dir = scratch("contracts"), advice = join(dir, "advice.json"), task = join(dir, "task.txt"), ledger = join(dir, "ledger.jsonl");
  const body = { mode: "dispatch", id: "contract-advice", brief_sha: briefSha(MARK), level: "standard", facts: {} };
  writeFileSync(task, MARK); writeFileSync(advice, JSON.stringify(body));
  return { dir, advice, task, ledger, body, args: [...base, "--cwd", dir, "--advice", advice, "--task-file", task] };
};
const recordOptions = (f) => ({ advice: f.advice, ledger: f.ledger, task_file: f.task, subscription: "claude", model: "model", effort: "default", verdict: "done", check: "pass" });
const withoutScreen = ({ screen, ...rest }) => JSON.stringify(rest);
const judgment = async () => ({ answers: ans(1, 1), provider: "typesafe", model: "jev-test", latencyMs: 1 });
const doText = (r) => r.next.map((n) => n.why).join(" ");

// Both seams and real transports must use the same classifier, including a transport throwing arbitrary text.
test("process failures and malformed answers have fixed codes, never outside prose", async () => {
  for (const run of [async () => failure(), async () => { throw new Error(MARK); }, async () => ({ ok: true, data: MARK })]) {
    for (const args of [["agent", "get", "p"], ["agent", "start", "w"], ["worktree", "create"], ["pane", "split"]]) {
      const r = await callHerdr(run, args, 10); expect(r.ok).toBe(false); expect(r.code).toMatch(/^herdr_(unreachable|refused|invalid_response)$/); expect(JSON.stringify(r)).not.toContain(MARK);
    }
  }
  for (const result of [null, { code: 1, out: MARK, err: MARK }, { code: 0, out: MARK, err: MARK }]) {
    for (const args of [["rev-parse", "--verify", "HEAD"], ["status"], ["ls-files"], ["for-each-ref"], ["worktree", "list"]]) {
      const r = await callGit(async () => result, "/repo", args); expect(r.ok).toBe(false); expect(r.code).toMatch(/^git_(unreachable|refused|invalid_response)$/); expect(JSON.stringify(r)).not.toContain(MARK);
    }
  }
});

test("whole worker-command outputs discard terminal text and hc prose", async () => {
  const root = scratch("terminal-output-contract"), store = recordStore(root), dir = store.runDir("worker"), id = "a".repeat(32);
  mkdirSync(dir, { recursive: true });
  store.write(dir, newRecord({ id, name: "worker", kind: "claude", model: "model", cwd: root }, { backend: "terminal", terminal: "t9", terminal_name: "worker", config: {} }));
  const hc = async (_cmd, args) => {
    if (args[0] === "get") return { code: 0, out: JSON.stringify({ address: "t9", name: "worker", state: "live", labels: { "routr.worker": id, outside: MARK }, status: { state: "idle", outside: MARK }, turn: 0, outside: MARK }) };
    if (args[0] === "send") return { code: 0, out: JSON.stringify({ turn: 0, outside: MARK }), err: MARK };
    if (args[0] === "kill") return { code: 0, out: MARK, err: MARK };
    throw new Error(MARK);
  };
  const workers = workersOf({ root, hc }), opts = { workers, env: {}, settings: () => cfg() };
  const outputs = [
    await workersCommand(["--name", "worker"], opts),
    await waitCommand(["--name", "worker", "--timeout", "0"], opts),
    await sendCommand(["--name", "worker", "--kind", "other", "--task", MARK], opts),
    await stopCommand(["--name", "worker"], opts),
  ];
  for (const output of outputs) expect(JSON.stringify(output)).not.toContain(MARK);
});

test("typing into a pane is a success when herdr answers exit 0 with nothing, as 0.9.5 does; other commands still need an answer", async () => {
  const quiet = async () => ({ ok: true, data: "" }); // what transport makes of exit 0 and empty stdout
  {
    const args = ["pane", "run", "w1:p1", "echo hi"];
    expect([args.join(" "), await callHerdr(quiet, args, 10)]).toEqual([args.join(" "), { ok: true, data: { result: {} } }]);
  }
  for (const args of [["pane", "split", "w1:p1"], ["agent", "start", "w", "--kind", "claude"], ["pane", "close", "w1:p1"]]) {
    expect([args.join(" "), (await callHerdr(quiet, args, 10)).code]).toEqual([args.join(" "), "herdr_unreachable"]);
  }
  // A failure is still a failure, and an empty answer to a failed exit is not taken as success.
  expect((await callHerdr(async () => ({ ok: false, data: { error: { code: "herdr_failed", message: MARK } } }), ["pane", "run", "w1:p1", "x"], 10)).ok).toBe(false);
});

test("workspace list keeps each workspace's checkout path, a source checkout's too, and nothing else of it", async () => {
  const r = await callHerdr(async () => ({ ok: true, data: { result: { workspaces: [
    { workspace_id: "wEW", label: MARK, worktree: { checkout_path: "/tmp/smoke/repo", is_linked_worktree: false, label: MARK } },
    { workspace_id: "w5", worktree: { checkout_path: "/wt/b", is_linked_worktree: true, repo_root: "/tmp/smoke/repo" } },
    { workspace_id: "w1" }, { workspace_id: "w2", worktree: { checkout_path: `relative/${MARK}` } }] } } }), ["workspace", "list"], 10);
  expect(r).toEqual({ ok: true, data: { result: { workspaces: [
    { workspace_id: "wEW", worktree: { is_linked_worktree: false, checkout_path: "/tmp/smoke/repo" } },
    { workspace_id: "w5", worktree: { is_linked_worktree: true, checkout_path: "/wt/b", repo_root: "/tmp/smoke/repo" } },
    { workspace_id: "w1" }, { workspace_id: "w2", worktree: {} }] } } });
});

test("pane process-info keeps only shell vocabulary and drops private process names at callHerdr", async () => {
  const cwd = scratch("process-info"), privateName = `${MARK}_process`, privateArgv = `${MARK}_argv0`;
  const r = await callHerdr(async () => shellInfo([
    { pid: 1, name: "zsh", cwd },
    { pid: 2, name: privateName, argv0: privateArgv, cwd },
    { pid: 3, name: "claude", argv0: privateArgv },
  ]), ["pane", "process-info", "w1:p9"], 10);
  expect(JSON.stringify(r)).not.toContain(MARK);
  expect(r).toEqual(herdrOK({ process_info: { shell_pid: 1, foreground_processes: [
    { pid: 1, name: "zsh", cwd }, { pid: 2, name: "shell", cwd }, { pid: 3, name: "shell" },
  ] } }));
});

test("launch never prints herdr failures at any stage, and only screen may contain pre-submission text", async () => {
  const f = adviceFixture();
  for (const op of ["current", "layout", "split", "read", "process-info", "start", "wait", "get", "explain", "prompt", "rename"]) {
    for (const throws of [false, true]) {
      let started = false, sent = false, ticks = 0;
      const run = async (a) => {
        if (a[1] === op) { if (throws) throw new Error(MARK); return failure(); }
        if (a[1] === "current") return herdrOK({ pane: { pane_id: "w1:p1" } });
        if (a[1] === "layout") return herdrOK({ layout: { panes: [{ pane_id: "w1:p1", rect: { width: 100, height: 40 } }] } });
        if (a[1] === "split") return herdrOK({ pane: { pane_id: "w1:p2" } });
        if (a[1] === "process-info") return shellInfo([{ pid: 1, name: "zsh", cwd: f.dir }]);
        if (a[1] === "read") return herdrOK({ text: started ? MARK : "user % " });
        if (a[1] === "start") { started = true; return herdrOK(); }
        if (a[1] === "prompt") { sent = true; return herdrOK({ state: "working" }); }
        if (a[1] === "get") return herdrOK({ agent: { agent: "claude", cwd: f.dir, agent_status: sent ? "working" : op === "explain" ? "blocked" : "idle" } });
        return herdrOK();
      };
      const r = await launch(f.args, { run, ready: async () => null, settings: () => cfg(), env: { HERDR_ENV: "1" }, now: () => ticks, sleep: async (ms) => { ticks += ms; } });
      expect(withoutScreen(r)).not.toContain(MARK);
      if (sent) expect(JSON.stringify(r)).not.toContain(MARK);
      if (op === "start") expect(r.steps.find((s) => s.step === "start").detail).toMatch(/herdr_(refused|unreachable)/);
    }
  }
  for (const op of ["get", "prompt", "rename"]) {
    let sent = false;
    const r = await launch([...f.args, "--pane", "w1:p9"], { env: { HERDR_ENV: "1" }, ready: async () => null, settings: () => cfg(), run: async (a) => {
      if (a[1] === op && (op !== "get" || sent)) return failure();
      if (a[1] === "prompt") sent = true;
      if (a[1] === "get") return herdrOK({ agent: { agent: "claude", cwd: f.dir, agent_status: sent ? "working" : "idle" } });
      return herdrOK({ text: MARK });
    } });
    expect(JSON.stringify(r)).not.toContain(MARK);
  }
});

test("cleanup counts processes and classifies herdr and git across read, remove and branch failures", async () => {
  const f = adviceFixture(), path = join(f.dir, "worker"), sha = "a".repeat(40);
  const worktree = { branch: "worker", path, is_linked_worktree: true };
  for (const op of ["pane-list", "worktree-list", "workspace-list", "process-info", "remove", "branch", "rev-parse", "status", "ls-files", "for-each-ref", "process-name", "pane-close"]) {
    const r = await cleanup(op.startsWith("pane") || ["workspace-list", "process-info", "process-name"].includes(op) ? ["--pane", "w2:p1"] : ["--cwd", f.dir, "--worktree", "worker", "--delete-branch"], {
      env: { HERDR_ENV: "1" }, linked: () => true,
      run: async (a) => {
        if (`${a[0]}-${a[1]}` === op || a[1] === op) return failure();
        if (a[0] === "pane" && a[1] === "list") return herdrOK({ panes: [{ pane_id: "w2:p1", workspace_id: "w2", agent_status: "unknown" }] });
        if (a[0] === "workspace") return herdrOK({ workspaces: [{ workspace_id: "w2" }] });
        if (a[1] === "process-info") return shellInfo([{ pid: 1 }, ...(op === "process-name" ? [{ pid: 2, name: MARK, argv0: MARK }] : [])]);
        return herdrOK({ source: { source_checkout_path: f.dir }, worktrees: [worktree] });
      },
      git: async (_dir, a) => {
        if (a[0] === op || (a[1] === "remove" && op === "remove")) return { code: 1, out: MARK, err: MARK };
        return { code: 0, err: MARK, out: a[0] === "rev-parse" ? sha : a[0] === "for-each-ref" ? "refs/heads/worker\n" : "" };
      },
    });
    expect(JSON.stringify(r)).not.toContain(MARK);
    if (op === "process-name") { expect(r.headline).toContain("1 command besides its shell"); expect(r.next[0].argv).toEqual(["herdr", "pane", "read", "w2:p1"]); }
    if (["rev-parse", "status", "ls-files", "for-each-ref"].includes(op)) expect(r.unavailable).toContainEqual(expect.objectContaining({ part: "worktree", path, code: "unreadable" }));
  }
  const recorded = recordCommand(recordOptions(f)); expect(recorded.ok).toBe(true);
  const rows = read(f.ledger);
  for (const value of [readFileSync(f.ledger, "utf8"), JSON.stringify(shareRows(rows)), JSON.stringify(telemetryRows(rows, "local-test"))]) expect(value).not.toContain(MARK);
});

test("herdr structured values are allow-listed before prose or diagnostics are built", async () => {
  const f = adviceFixture();
  const inspect = async (agent, explanation = {}) => launch([...f.args, "--pane", "w1:p2"], { env: { HERDR_ENV: "1" }, settings: () => cfg(), ready: async () => null,
    run: async (a) => a[1] === "get" ? herdrOK({ agent }) : a[1] === "explain" ? herdrOK(explanation) : herdrOK({ text: "question?" }) });
  const occupant = { agent: "claude", cwd: f.dir, agent_status: "idle", interactive_ready: true };
  for (const bad of [MARK, "IDLE", 42, null, {}]) {
    const r = await inspect({ ...occupant, agent_status: bad }); expect(JSON.stringify(r)).not.toContain(MARK); expect(r.needs_input.why).toContain("a state routr does not know");
  }
  for (const bad of [MARK, "CLAUDE", {}]) {
    const r = await inspect({ ...occupant, agent: bad }); expect(JSON.stringify(r)).not.toContain(MARK); expect(r.needs_input.why).toContain("another agent");
  }
  for (const bad of [MARK, "relative/folder", "/control\n" + MARK, "/" + MARK.repeat(40)]) {
    const r = await inspect({ ...occupant, cwd: bad }); expect(JSON.stringify(r)).not.toContain(MARK); expect(r.needs_input.why).toContain("a folder herdr does not report");
  }
  for (const bad of [MARK, "Uppercase", "a".repeat(65), 4]) {
    const r = await inspect({ ...occupant, agent_status: "blocked" }, { state: "blocked", matched_rule: { id: bad }, manifest_version: bad });
    expect(JSON.stringify(r)).not.toContain(MARK); expect(r.needs_input.herdr).toEqual({ state: "blocked" });
  }
  const unknown = await inspect({ ...occupant, agent_status: "blocked" }, { state: MARK, matched_rule: { id: MARK }, manifest_version: MARK });
  expect(JSON.stringify(unknown)).not.toContain(MARK); expect(unknown.needs_input.why).toContain("a state routr does not know");
  const valid = await inspect({ ...occupant, agent_status: "blocked" }, { state: "blocked", matched_rule: { id: "trust_directory" }, manifest_version: "2026.10.01.1" });
  expect(valid.needs_input.herdr).toEqual({ state: "blocked", rule: "trust_directory", rules: "2026.10.01.1" });
  for (const interactive_ready of [MARK, {}, 1]) {
    const r = await callHerdr(async () => herdrOK({ agent: { ...occupant, interactive_ready } }), ["agent", "get", "w1:p2"], 10);
    expect(r.data.result.agent).not.toHaveProperty("interactive_ready"); expect(JSON.stringify(r)).not.toContain(MARK);
  }
});

test("usable advice table applies to record with and without a task and to real and dry launch", async () => {
  const f = adviceFixture();
  for (const [body, accepted, message] of [
    [{ ...f.body, ok: true }, true], [{ ...f.body, ok: true, unavailable: [{ part: "decision model" }] }, true],
    [{ ...f.body, ok: true, provider: "cloudflare", decision_model: "clef", unavailable: [
      { part: "decision model", provider: "typesafe", model: "jev-1.13.0", code: "timeout", why: MARK },
      { part: "decision model", provider: "cloudflare", model: "clef-flash", code: "provider_error", status: 500, why: MARK },
    ] }, true],
    [f.body, true], [{ ...f.body, unavailable: {} }, true], [{ ...f.body, fallback: true }, true], [{ ...f.body, fallback: true, unavailable: [{ part: "decision model" }] }, true],
    [{ ...f.body, ok: false }, false, "refused dispatch"], [{ ...f.body, error: null }, false, "refused dispatch"],
    [{ brief_sha: f.body.brief_sha }, false, "missing id"], [{ ...f.body, id: "" }, false, "missing id"], [{ ...f.body, id: "  " }, false, "missing id"],
    [{ mode: "dispatch", id: "test" }, false, "missing brief_sha"], [{ ...f.body, brief_sha: " " }, false, "missing brief_sha"],
    [[], false, "missing id"], [null, false, "missing id"], ["not JSON", false, "not JSON"],
  ]) {
    writeFileSync(f.advice, typeof body === "string" ? body : JSON.stringify(body));
    for (const task_file of [undefined, f.task]) {
      const r = recordCommand({ ...recordOptions(f), task_file }); expect(r.ok).toBe(accepted); if (!accepted) expect(r.error).toContain(message);
      if (accepted && (body.fallback || body.unavailable?.length)) expect(read(f.ledger).at(-1).advised.fallback).toBe(body.decision_model ? false : true);
      if (accepted && body.decision_model) expect(read(f.ledger).at(-1)).toMatchObject({ provider: "cloudflare", decision_model: "clef", advised: { fallback: false } });
    }
    for (const dry of [false, true]) {
      let calls = 0, sent = false;
      const r = await launch([...f.args, "--pane", "w1:p9", ...(dry ? ["--dry-run"] : [])], { env: { HERDR_ENV: "1" }, settings: () => cfg(), ready: async () => null,
        run: async (a) => { calls++; if (a[1] === "prompt") sent = true; return a[1] === "get" ? herdrOK({ agent: { agent: "claude", cwd: f.dir, agent_status: sent ? "working" : "idle" } }) : herdrOK(); } });
      if (!accepted) { expect(r.ok).toBe(false); expect(r.error).toContain(message); expect(calls).toBe(0); if (dry) expect(r.would_run.length).toBeGreaterThan(0); }
      else {
        expect(r.advice.matches).toBe(true); expect(r.state).toBe(dry ? "planned" : "prompted");
        if (body.decision_model) { expect(r.unavailable).toHaveLength(2); expect(r.unavailable.map((u) => u.code)).toEqual(["timeout", "provider_error"]); expect(JSON.stringify(r)).not.toContain(MARK); }
      }
    }
  }
  for (const task_file of [undefined, f.task]) expect(recordCommand({ ...recordOptions(f), advice: join(f.dir, "missing"), task_file }).error).toContain("could not read it");
  for (const dry of [false, true]) expect((await launch([...base, "--advice", join(f.dir, "missing"), "--task-file", f.task, ...(dry ? ["--dry-run"] : [])])).error).toContain("could not read it");
  for (const flag of ["subscription", "model", "effort", "verdict", "check"]) {
    const r = recordCommand({ ...recordOptions(f), [flag]: undefined }); expect(r.error).toContain(`--${flag}`);
  }
  for (const options of [{}, { brief: f.task }, { report: f.task }]) expect((await checkCommand(options)).error).toContain("check requires");
});

test("every launch record template can be followed, with explicit, default and adopted efforts", async () => {
  const f = adviceFixture();
  for (const [kind, model] of [["claude", "sonnet"], ["codex", "model"], ["grok", "grok-4.7-high"], ["agy", "gemini-3.8-flash-low"], ["kiro", "auto"]]) {
    for (const effort of [undefined, ...(["claude", "codex", "kiro"].includes(kind) ? ["high"] : [])]) for (const adopted of [false, true]) {
      const r = await launch(["--subscription", kind, "--name", "worker", "--model", model, "--advice", f.advice, "--task-file", f.task, "--dry-run", ...(effort ? ["--effort", effort] : []), ...(adopted ? ["--pane", "w1:p9"] : [])]);
      const template = r.next.find((n) => n.template?.startsWith("routr record ")).template;
      expect(template).toContain(`--effort ${adopted ? "<effort>" : effort ?? "default"}`);
      const filled = template.replace("<model>", model).replace("<effort>", "default").replace("<level>", "standard").replace("<done|partial|blocked>", "done").replace("<pass|fail|none>", "pass");
      const words = filled.match(/"[^"]*"|\S+/g).map((w) => w.replace(/^"|"$/g, ""));
      const flags = Object.fromEntries(Array.from({ length: (words.length - 2) / 2 }, (_, i) => [words[2 + i * 2].slice(2).replaceAll("-", "_"), words[3 + i * 2]]));
      const recorded = recordCommand({ ...flags, ledger: f.ledger }); expect(recorded.ok).toBe(true);
    }
  }
});

test("instructions live in next for every capacity view and advice situation", async () => {
  const c = cfg({ subscriptions: { grok: { hardest_work: "strong", reserve: 0.2 } } });
  for (const situation of ["reserve", "level", "unconfigured", "failed", "internal", "ordinary"]) {
    const config = structuredClone(c);
    if (situation === "level") config.subscriptions.grok.hardest_work = "basic";
    if (situation === "unconfigured") config.subscriptions = {};
    const read = async () => situation === "internal" ? null : [{ ...live("grok", situation === "reserve" ? 0.1 : 0.8), ...(situation === "failed" ? { headroom: null, failure: usageFailure("read_failed") } : {}) }];
    for (const words of [[], ["--level", "strong"], ["grok"]]) {
      const r = await usageCommand(words, config, {}, { read });
      const explanations = JSON.stringify({ note: r.subscriptions?.note, rows: r.subscriptions?.ranked, warnings: r.warnings });
      expect(explanations).not.toMatch(/Hold the work|Tell the user|Read capacity yourself|By hand:|Choose a suitable/);
      if (situation === "reserve") expect(r.next[0].why).toContain("Hold the work");
      if (situation === "unconfigured") {
        if (words[0] === "grok") expect(r.error).toContain("not a configured subscription");
        else expect(doText(r)).toContain("Tell the user");
      }
      if (situation === "failed") expect(r.next.some((n) => n.template === "--headroom grok=<share left>")).toBe(true);
      if (situation === "internal") expect(doText(r)).toContain("Read capacity yourself");
      if (situation === "ordinary" && !words.length) expect(r.next).toEqual([]);
    }
    const d = await adviseCommand("dispatch", MARK, { config }, {}, { read, askFn: judgment });
    if (situation === "reserve") { expect(d.next[0].why).toContain("Hold the work"); expect(d.next.some((n) => n.template?.startsWith("routr launch"))).toBe(false); }
    if (situation === "failed") expect(doText(d)).toContain("usage by hand");
  }
  const a = { ...ans(1, 0.3, "debug", 0.95), states_check: { noul: 0.1 }, cause_unknown: { noul: 0.5 } };
  const r = await adviseCommand("dispatch", MARK, { config: cfg({ prefer: { debug: "strong" } }) }, {}, { askFn: async () => ({ answers: a, latencyMs: 1 }), read: async () => [] });
  expect(r.notes.join(" ")).not.toMatch(/Fix the brief|Start at|Go higher|Go with|review the result|You can:/);
  for (const step of ["Fix the brief", "Start at", "Settle these", "Go with strong", "Do not go below standard"]) expect(doText(r)).toContain(step);
});

test("dispatch and usage show per-level choices without changing everyday defaults or eligibility", async () => {
  const config = cfg({ subscriptions: {
    claude: { hardest_work: "strong", reserve: 0.2, default_model: "daily", default_effort: "medium", by_level: { basic: { model: "quick" }, standard: { model: "usual", effort: "high" }, strong: { model: "deep" } } },
    codex: { hardest_work: "strong", reserve: 0.1, by_level: { basic: { model: "other" } } },
    grok: { hardest_work: "strong", reserve: 0.5, by_level: { standard: { model: "at-reserve" } } },
  } });
  const read = async () => [live("claude", 0.8), live("codex", 0.7), live("grok", 0.4)];
  const plain = structuredClone(config);
  for (const sub of Object.values(plain.subscriptions)) delete sub.by_level;
  for (const [level, expected] of [["basic", ["quick", "other", undefined]], ["standard", ["usual @ high", undefined, "at-reserve"]], ["strong", ["deep", undefined, undefined]]]) {
    const { subscriptions } = await usageCommand(["--level", level], config, {}, { read });
    const ranking = (await usageCommand(["--level", level], plain, {}, { read })).subscriptions;
    expect(subscriptions.ranked.map((r) => r.your_choice)).toEqual(expected);
    expect(subscriptions.ranked.map((r) => r.your_default)).toEqual(["daily @ medium", undefined, undefined]);
    expect({ ...subscriptions, ranked: subscriptions.ranked.map(({ your_choice, ...r }) => r) }).toEqual(ranking);
  }
  const dispatch = (config) => adviseCommand("dispatch", MARK, { config }, {}, { read, askFn: judgment });
  const d = await dispatch(config);
  expect(d.subscriptions.ranked.map((r) => r.your_choice)).toEqual(["usual @ high", undefined, "at-reserve"]);
  expect(d.next.find((n) => n.why.startsWith("Start from ")).why).toContain(`on ${d.subscriptions.ranked[0].your_choice}, the user's own choice for ${d.level} work there`);
  delete config.subscriptions.claude.by_level;
  expect((await dispatch(config)).next).toEqual((await dispatch(plain)).next); // the sole row with a choice is at its reserve
});

// Run the entry point itself: isolated home and PATH, real source parsing/printing, only fake external processes.
test("source CLI outputs match the field maps in a throwaway home with fake herdr and git", async () => {
  const f = adviceFixture(), bin = join(f.dir, "bin"), repo = join(f.dir, "repo"), worker = join(f.dir, "worker"), sent = join(f.dir, "sent");
  for (const dir of [bin, join(repo, ".git"), worker, join(f.dir, ".config/routr")]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(worker, ".git"), `gitdir: ${join(repo, ".git/worktrees/worker")}\n`);
  const config = join(f.dir, ".config/routr/config.json");
  writeFileSync(config, JSON.stringify({ ...cfg({ subscriptions: Object.fromEntries(["claude", "codex", "agy", "grok", "kiro"].map((n) => [n, { hardest_work: "strong", reserve: 0 }])) }), auto_update: false }));
  const executable = (name, code) => fakeExecutable(bin, name, code);
  executable("herdr", `import { existsSync, writeFileSync } from 'node:fs';
const a = process.argv.slice(2), mode = process.env.FAKE_MODE, mark = ${JSON.stringify(MARK)};
const yes = result => console.log(JSON.stringify({ result }));
if (mode === 'failed' || a[0] === 'session') { console.error(JSON.stringify({ error: { code: mark, message: mark }, marker: mark })); process.exit(1); }
if (a[0] === 'agent' && a[1] === 'get') yes({ agent: { agent: 'claude', agent_status: mode === 'needs_input' ? 'blocked' : existsSync(process.env.FAKE_SENT) ? 'working' : 'idle', cwd: process.env.FAKE_CWD, interactive_ready: true } });
else if (a[1] === 'explain') yes({ state: 'blocked', matched_rule: { id: 'trust_directory' }, manifest_version: '2026.10.01.1' });
else if (a[1] === 'prompt') { writeFileSync(process.env.FAKE_SENT, 'sent'); yes({ state: 'working' }); }
else if (mode === 'split' && a[1] === 'process-info') yes({ process_info: { shell_pid: 1, foreground_processes: [{ pid: 1, name: 'zsh', cwd: process.env.FAKE_CWD }] } });
else if (a[0] === 'pane' && a[1] === 'read') yes({ text: mode === 'split' ? mark + ' [y/N]' : mark });
else if (a[0] === 'pane' && a[1] === 'list') yes({ panes: mode === 'absent' ? [] : [{ pane_id: 'w2:p1', workspace_id: 'w2', agent_status: mode === 'refused' ? 'working' : 'done' }] });
else if (a[0] === 'workspace') yes({ workspaces: [{ workspace_id: "w2" }] });
else if (a[0] === 'pane' && a[1] === 'current') yes({ pane: { pane_id: 'w1:p1' } });
else if (a[0] === 'pane' && a[1] === 'layout') yes({ layout: { panes: [{ pane_id: 'w1:p1', rect: { width: 100, height: 40 } }] } });
else if (a[0] === 'pane' && a[1] === 'split') { writeFileSync(process.env.FAKE_SPLIT, JSON.stringify(a)); yes({ pane: { pane_id: 'w1:p9' } }); }
else if (a[0] === 'worktree' && a[1] === 'list') yes({ source: { source_checkout_path: process.env.FAKE_REPO }, worktrees: mode === 'absent' ? [] : [{ branch: 'worker', path: process.env.FAKE_WORKER, is_linked_worktree: true }] });
else yes({});`);
  executable("git", `const a = process.argv.slice(4), mode = process.env.FAKE_MODE;
if (mode === 'git-failed') { console.log(${JSON.stringify(MARK)}); console.error(${JSON.stringify(MARK)}); process.exit(1); }
if (a[0] === 'rev-parse') console.log('a'.repeat(40));
else if (a[0] === 'for-each-ref') console.log('refs/heads/worker');
else if (mode === 'refused' && a[0] === 'status') process.stdout.write(' M ${MARK}\\0');
else if (mode === 'branch-kept' && a[0] === 'branch') { console.error(${JSON.stringify(MARK)}); process.exit(1); }`);
  executable("claude", `console.log('{"loggedIn":true}');`);
  executable("codex", `console.log('Not logged in'); process.exit(1);`);
  executable("agy", `console.log('Please sign in'); process.exit(1);`);
  executable("grok", `const a = process.argv.slice(2);
if (a.join(' ') === 'whoami --format json') console.log(JSON.stringify({ isAuthenticated: true, userInfo: { marker: ${JSON.stringify(MARK)} } }));
else if (a.join(' ') === 'usage --json') {
  console.error(${JSON.stringify(MARK)});
  console.log(process.env.FAKE_MODE === 'grok-invalid' ? ${JSON.stringify(MARK)} : JSON.stringify({ status: 'ok', period: 'weekly', usedPercent: 42, plan: ${JSON.stringify(MARK)}, payAsYouGo: { mode: ${JSON.stringify(MARK)} } }));
} else process.exit(1);`);
  executable("kiro-cli", `const a = process.argv.slice(2); console.log(a[0] === 'whoami' ? '{"email":"local@example.invalid"}' : JSON.stringify({ type: 'runFinished', data: { finalText: 'Estimated Usage | resets on 2026-11-01 | KIRO FREE\\nCredits (20 of 50 covered in plan), 40.0%' } }));`);
  // Each covered command's own fields, from the command table: a command the contract covers is invoked here, every one.
  const fields = Object.fromEntries(Object.entries(COMMANDS).filter(([, c]) => c.contract?.fields).map(([n, c]) => [n, c.contract.fields]));
  const invoked = new Set();
  const split = join(f.dir, "split.json");
  const env = cliEnv(f.dir, { PATH: bin + delimiter + dirname(process.execPath), HERDR_ENV: "1", FAKE_CWD: f.dir, FAKE_SENT: sent, FAKE_REPO: repo, FAKE_WORKER: worker, FAKE_SPLIT: split, ...CARRIED, CLAUDE_CODE_SESSION_ID: LEAD });
  fixtureGit(f.dir, "init", "-q");
  const runAs = (session, ...args) => Bun.spawnSync([process.execPath, SCRIPT, ...args], {
    cwd: f.dir, env: cliEnv(f.dir, { CLAUDE_CODE_SESSION_ID: session, ROUTR_WORKER: "" }),
  });
  const seed = (session, ...args) => JSON.parse(runAs(session, ...args).stdout);
  const lead = seed(LEAD, "team");
  expect(lead).not.toHaveProperty("unread");
  const sentMail = seed(crypto.randomUUID(), "message", "--to", lead.participant, "--task-file", f.task);
  expect(sentMail.ok).toBe(true);
  expect(seed(LEAD, "inbox").next.map(step => step.command)).toEqual(["routr inbox read " + sentMail.message_id]);
  const invoke = (command, args = [], mode = "ordinary", input) => {
    const result = Bun.spawnSync([process.execPath, SCRIPT, command, ...args], { cwd: f.dir, env: { ...env, ROUTR_WORKER: "", FAKE_MODE: mode }, stdin: input == null ? "ignore" : Buffer.from(input) });
    expect(result.stderr.toString()).toBe("");
    if (COMMANDS[command].advice) expect(result.exitCode).toBe(0);
    const r = contract(JSON.parse(result.stdout.toString()), command);
    invoked.add(command);
    expect(r.unread).toBe(1);
    expect(r.next.some(step => step.command === "routr inbox")).toBe(command !== "inbox");
    const allowed = new Set(['unread', 'ok', 'headline', 'unavailable', 'warnings', 'next', 'error', ...fields[command]]);
    for (const key of Object.keys(r)) expect(allowed.has(key)).toBe(true);
    expect(withoutScreen(r)).not.toContain(MARK);
    expect(result.stdout.toString() + result.stderr.toString()).not.toContain(CARRIER_MARK);
    expect(result.stdout.toString() + result.stderr.toString()).not.toMatch(MEMBER);
    return { r, code: result.exitCode };
  };
  for (const command of ["subagent", "dispatch"]) {
    expect(invoke(command, ["--task-file", f.task]).r.ok).toBe(true);
    expect(invoke(command).r).toMatchObject({ ok: false, error: "empty brief" });
  }
  expect(invoke("check").r.error).toContain("--brief");
  expect(invoke("check", ["--brief", f.task, "--report", f.task]).r.ok).toBe(false);
  for (const args of [[], ["--level", "strong"], ...["claude", "codex", "agy", "grok", "kiro"].map((n) => [n])]) {
    const { r } = invoke("usage", args);
    expect(r.level).toBe(args[0] === "--level" ? "strong" : "basic");
    if (args[0] === "grok") {
      expect(r).toMatchObject({ ok: true, unavailable: [], subscriptions: { ranked: [{ subscription: "grok", usage: "live", windows: [{ window: "weekly", used_pct: 42 }] }] } });
      expect(r).not.toHaveProperty("reading");
    }
    if (args[0] === "kiro") expect(r.reading).toMatchObject({ credits_used: 20, credits_limit: 50, used_pct: 40 });
  }
  const grokInvalid = invoke("usage", ["grok"], "grok-invalid").r;
  expect(grokInvalid).toMatchObject({ ok: true, unavailable: [{ part: "usage", subscription: "grok", source: "grok usage", code: "invalid_response" }] });
  // board: a run recorded to the default ledger with the private marker as its note and a cause detail; neither the
  // note nor the lead's tag reaches board, top or dash.
  invoke("record", ["--advice", f.advice, "--subscription", "claude", "--model", "model", "--effort", "default", "--task-file", f.task, "--verdict", "done", "--check", "pass", "--note", MARK, "--cause", "review", "--cause-detail", TAG_MARK]);
  const board = invoke("board").r; // every project: the row is labelled with the folder record ran in
  expect([board.ok, board.decisions.length, board.decisions[0].outcome]).toEqual([true, 1, { verdict: "done", check: "pass", attempts: null, causes: ["review"], seconds: null }]);
  expect(JSON.stringify(board)).not.toContain(TAG_MARK);
  expect(invoke("board", ["--cwd", join(f.dir, "no-such-folder")]).r).toMatchObject({ ok: false, error: expect.stringContaining("is not a folder") });
  const dash = invoke("dash", ["--no-open"]).r;
  expect([dash.ok, dash.opened, dash.runs > 0, dash.file.endsWith("dash.html")]).toEqual([true, false, true, true]);
  // A hand-edited row: an object or a list in every advised and chose field. None of it reaches board, top or dash.
  const nest = { note: MARK }, listed = [MARK];
  const ledgerFile = join(f.dir, ".local/share/routr/ledger.jsonl");
  appendFileSync(ledgerFile, JSON.stringify({ ts: new Date().toISOString(), run_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", project: "p",
    advised: { level: nest, sure: listed, between: nest, work_type: nest, high_risk: nest, fallback: listed, facts: { names_location: nest } },
    chose: { subscription: nest, model: listed, effort: nest, effort_from: nest, level: listed },
    outcome: { verdict: "done", check: "pass", attempts: 1, causes: [], note: MARK } }) + "\n");
  for (const [command, args] of [["board", []], ["top", []], ["dash", ["--no-open"]]]) {
    const result = Bun.spawnSync([process.execPath, SCRIPT, command, ...args], { env });
    if (COMMANDS[command].contract?.text) invoked.add(command);
    const text = result.stdout.toString() + result.stderr.toString();
    expect([command, result.exitCode, text.includes(MARK), text.includes(TAG_MARK)]).toEqual([command, 0, false, false]);
    if (command === "dash") expect(JSON.parse(result.stdout.toString()).runs).toBe(2);
  }
  const page = readFileSync(dash.file, "utf8");
  expect(page).toContain(DASH_PAGE);
  expect(page).not.toContain(MARK); expect(page).not.toContain(TAG_MARK);
  const recordArgs = ["--advice", f.advice, "--ledger", f.ledger, "--subscription", "claude", "--model", "model", "--effort", "default", "--task-file", f.task];
  const recorded = invoke("record", [...recordArgs, "--verdict", "done", "--check", "pass"]).r;
  expect(recorded.id).toBe(f.body.id);
  // Handoff exercises every verdict/check on both new rows and revisions. Follow one
  // revision here through argument parsing, printing and the whole-output privacy checks.
  const revision = invoke("record", [...recordArgs, "--verdict", "partial", "--check", "fail", "--run-id", recorded.run_id]).r;
  expect(revision).toMatchObject({ ok: true, run_id: recorded.run_id });
  expect(doText(revision)).toContain("no cleanup yet");
  expect(revision.next.find((n) => n.template?.startsWith("routr record ")).template).toContain(`--run-id ${recorded.run_id}`);
  expect(invoke("record").r.error).toContain("--subscription");
  const launchArgs = [...base, "--cwd", f.dir, "--pane", "w1:p9"];
  const missingModel = invoke("launch", ["--subscription", "claude", "--name", "worker", "--dry-run"]);
  expect(missingModel.code).toBe(1); expect(missingModel.r.error).toContain("--model is required");
  expect(missingModel.r.would_run.length).toBeGreaterThan(0);
  expect(invoke("launch", [...launchArgs, "--dry-run"]).r.state).toBe("planned");
  expect(invoke("launch", [...launchArgs, "--task-file", f.task, "--dry-run"]).code).toBe(1);
  expect(invoke("launch", launchArgs).r.state).toBe("ready");
  const needsInput = invoke("launch", launchArgs, "needs_input").r;
  expect(needsInput.state).toBe("needs_input");
  const startup = needsInput.next.find((n) => n.template?.startsWith("herdr pane send-keys ")).why;
  expect(startup).toContain("otherwise ask the user and leave the pane waiting");
  expect(startup).toContain('the default answer can be "No, exit"');
  expect(invoke("launch", launchArgs, "failed").r.state).toBe("failed");
  const prompted = invoke("launch", [...launchArgs, "--task-file", f.task, "--advice", f.advice]).r;
  expect(prompted.error).toBeUndefined(); expect(prompted.state).toBe("prompted");
  // The cleanup table above drives each failing operation. Here exercise each form of
  // the command and each kind of result through the printer, including a kept branch.
  for (const [args, modes] of [
    [["--pane", "w2:p1"], ["ordinary", "refused", "failed"]],
    [["--cwd", repo], ["ordinary", "absent"]],
    [["--cwd", repo, "--worktree", "worker"], ["ordinary", "absent", "git-failed", "branch-kept"]],
  ]) {
    for (const mode of modes) invoke("cleanup", mode === "branch-kept" ? [...args, "--delete-branch"] : args, mode);
    invoke("cleanup", [...args, "--dry-run"]);
  }
  // A pane launch splits: the real split argv carries the carriers, exactly; the output shows only their names.
  // Stop at a shell question immediately after the split.
  const splitLaunch = invoke("launch", [...base, "--cwd", f.dir, "--direction", "right"], "split").r;
  expect(splitLaunch.start.env).toEqual({ TRACEPARENT: "<forwarded>", TRACESTATE: "<forwarded>", BAGGAGE: "<forwarded>", ...mark("worker") });
  const named = { ...CARRIED, BAGGAGE: `gen_ai.conversation.id=${LEAD},gen_ai.agent.name=worker,${CARRIED.BAGGAGE}` };
  expect(JSON.parse(readFileSync(split, "utf8")).slice(-12)).toEqual([...Object.entries(named).flatMap(([k, v]) => ["--env", `${k}=${v}`]), ...markArgs("worker")]);
  const rows = read(f.ledger);
  for (const value of [readFileSync(f.ledger, "utf8"), JSON.stringify(telemetryRows(rows, "local-test"))]) { expect(value).not.toContain(MARK); expect(value).not.toContain(CARRIER_MARK); expect(value).not.toMatch(MEMBER); }
  // The worker commands, with no worker of that name: what they say about one that is not there.
  invoke("workers"); invoke("wait", ["--name", "nobody", "--timeout", "0"]); invoke("send", ["--name", "nobody", "--kind", "other", "--task", MARK]); invoke("stop", ["--name", "nobody"]);
  invoke("team"); invoke("inbox"); invoke("message", ["--project", "--task-file", f.task]);
  // Outside a worker shell, ask refuses without revealing the question.
  expect(invoke("ask", ["--question-file", f.task]).r).toMatchObject({ ok: false, state: "failed", error: expect.stringContaining("no team lead") });
  // A description and a team worker's own question are another participant's words: no answer here repeats them.
  // Both need the team's store, which the fake git above keeps `invoke` from finding.
  const described = runAs(LEAD, "team", "describe", MARK);
  expect(JSON.parse(described.stdout)).toMatchObject({ ok: true, described: true });
  expect(described.stdout.toString() + described.stderr.toString()).not.toContain(MARK);
  const mate = { name: "mate", run: "a".repeat(32) }, outer = process.env.ROUTR_HOME;
  try {
    process.env.ROUTR_HOME = f.dir;
    const store = recordStore(), folder = store.runDir(mate.name);
    mkdirSync(folder, { recursive: true });
    store.write(folder, newRecord({ id: mate.run, name: mate.name, kind: "codex", cwd: f.dir, model: "fixture" }, { backend: "headless" }));
    expect(await launchTeam(f.dir, { env: { CLAUDE_CODE_SESSION_ID: LEAD } }).joinTeam(mate)).toBeDefined();
  } finally { if (outer === undefined) delete process.env.ROUTR_HOME; else process.env.ROUTR_HOME = outer; }
  const shell = cliEnv(f.dir, { ROUTR_WORKER: "1", ROUTR_WORKER_NAME: mate.name, ROUTR_WORKER_RUN: mate.run });
  delete shell.ROUTR_TEAM_PROJECT; // a test run inside a worker's shell has its lead's
  const asked = Bun.spawnSync([process.execPath, SCRIPT, "ask", "--question-file", f.task, "--timeout", "0"], { cwd: f.dir, env: shell });
  const question = JSON.parse(asked.stdout.toString());
  expect(question).toMatchObject({ ok: true, state: "waiting", message_id: expect.any(String) });
  expect(Object.keys(question).filter((k) => !["ok", "headline", "unavailable", "warnings", "next", ...fields.ask].includes(k))).toEqual([]);
  expect(asked.stdout.toString() + asked.stderr.toString()).not.toContain(MARK);
  expect([...invoked].sort()).toEqual(Object.keys(COMMANDS).filter((n) => COMMANDS[n].contract).sort());
}, 60000); // dozens of CLI runs: the Windows CI job takes about 5 s, past bun's default limit

test("classification preserves plain pane reads and discards successful action prose", async () => {
  const r = await callHerdr(async () => ({ ok: true, data: MARK }), ["pane", "read", "w1:p1"], 10);
  expect(r).toEqual({ ok: true, data: MARK });
  for (const a of [["agent", "start"], ["agent", "rename"], ["worktree", "remove"], ["pane", "close"]]) {
    const r = await callHerdr(async () => herdrOK({ message: MARK, stderr: MARK }), a, 10);
    expect(JSON.stringify(r)).not.toContain(MARK);
  }
  const d = await adviseCommand("dispatch", MARK, { config: cfg() }, {}, { askFn: async () => { throw new Error(MARK); }, read: async () => [live("claude", 0.9)] });
  expect(JSON.stringify(d)).not.toContain(MARK);
  expect(doText(d)).not.toContain("Read capacity yourself");
});

test("worktree creation and removal failures keep markers out, including list and prunable reads", async () => {
  const f = adviceFixture();
  const r = await launch([...f.args, "--worktree", "worker"], { env: { HERDR_ENV: "1" }, settings: () => cfg(), ready: async () => null, run: async () => failure() });
  expect(r.state).toBe("failed"); expect(r.error).toContain("herdr_refused"); expect(JSON.stringify(r)).not.toContain(MARK);
  for (const failed of ["list", "remove", "heads"]) {
    const path = join(f.dir, "worker");
    const r = await cleanup(["--cwd", f.dir, "--worktree", "worker"], { env: { HERDR_ENV: "1" }, linked: () => true,
      run: async (a) => {
        if (a[0] === "pane" && a[1] === "list") return failed === "list" ? failure() : herdrOK({ panes: [] });
        if (a[1] === "remove") return failure();
        return herdrOK({ source: { source_checkout_path: f.dir }, worktrees: [{ path, branch: "worker", is_linked_worktree: true, open_workspace_id: "w3", is_prunable: failed === "heads" }] });
      }, git: async (_d, a) => ({ code: a[0] === "worktree" ? 1 : 0, err: MARK, out: a[0] === "rev-parse" ? "a".repeat(40) : a[0] === "for-each-ref" ? "refs/heads/worker\n" : a[0] === "worktree" ? MARK : "" }),
    });
    expect(r.ok).toBe(false); expect(JSON.stringify(r)).not.toContain(MARK);
    if (failed === "heads") expect(r.unavailable).toContainEqual(expect.objectContaining({ part: "worktree", path }));
  }
});

test("named fresh failures retain cached readings and Kiro cleanup facts, signed-out readers start nothing", async () => {
  const config = cfg({ subscriptions: { kiro: { hardest_work: "strong" } } }), read = async () => [{ ...live("kiro", 0.7), source: "kiro snapshot", ageSec: 100 }];
  const r = await usageCommand(["kiro"], config, {}, { read, sources: { kiro: { source: "kiro /usage", check: async () => ({ ok: false, ...usageFailure("read_failed") }) } } });
  expect(r.ok).toBe(false); expect(r.unavailable).toEqual([{ part: "usage", subscription: "kiro", source: "kiro /usage", ...usageFailure("read_failed"), reading: "kept", reading_source: "kiro snapshot", age_sec: 100 }]);
  for (const ok of [true, false]) {
    const r = await usageCommand(["kiro"], cfg({ subscriptions: {} }), {}, { read: async () => [], sources: { kiro: { check: async () => ({ ok, used_pct: 40, note: "Kiro kept an empty usage session; inspect its saved sessions to remove it." }) } } });
    expect(r.warnings).toContain("Kiro kept an empty usage session"); expect(doText(r)).toContain("Inspect Kiro's saved sessions"); expect(r.warnings.join(" ")).not.toContain("inspect");
  }
  const signedOut = await usageCommand(["kiro"], config, {}, { read: async () => { throw new Error("should not read"); }, sources: { kiro: { check: async () => ({ ok: false, excluded: true, why: "not signed in: run kiro-cli login" }) } } });
  expect(signedOut.unavailable).toEqual([]); expect(signedOut.subscriptions.excluded).toEqual([{ subscription: "kiro", why: "not signed in: run kiro-cli login" }]);
  expect(signedOut.warnings).toContain("kiro is set up in routr but gets no work: not signed in: run kiro-cli login"); expect(signedOut.next[0].why).toStartWith("Tell the user, once in this session: kiro ");
});

test("commands that load config carry its warnings on success and refusal", async () => {
  const warnings = ["config warning"], f = adviceFixture();
  for (const o of [recordOptions(f), {}]) expect(recordCommand(o, [], cfg(), { warnings }).warnings).toContain(warnings[0]);
  for (const o of [{}, { brief: f.task, report: f.task }]) expect((await checkCommand(o, { warnings, askFn: judgment })).warnings).toContain(warnings[0]);
  expect((await usageCommand([], cfg(), {}, { warnings, read: async () => [] })).warnings).toContain(warnings[0]);
  const launched = await launch([...base, "--pane", "w1:p9"], { env: { HERDR_ENV: "1" }, ready: async () => null, settings: () => ({ config: cfg(), notes: warnings }),
    run: async () => herdrOK({ agent: { agent: "claude", cwd: process.cwd(), agent_status: "idle" } }) });
  expect(launched.ok).toBe(true); expect(launched.warnings).toContain(warnings[0]);
});
