// launch.ts, herdr.ts, harnesses.ts: starting a worker in a herdr pane
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { plan, startEnv, terminalPlan } from "../../src/harnesses/start-plan.ts";
import { headlessArgv } from "../../src/workers/backends/headless.ts";
import { composePrompt, launch as rawLaunch, parseLaunchArgs, WORKER_GUIDE } from "../contract.mjs";
import { paneText, promptSettled, quote, runHerdr, shellPrompt } from "../../src/platform/herdr.ts";
import { briefSha, read } from "../../src/ledger/ledger.ts";
import { launchesWithin } from "../../src/ledger/assessment.ts";
import { closeRun, note, rowLink } from "../../src/ledger/observed.ts";
import { recordStore } from "../../src/workers/worker-record.ts";
import { isLaunchId } from "../../src/launch/launch-identity.ts";
import { displayCommand, templateCommand } from "../../src/cli/next.ts";
import { EventEmitter } from "node:events";
import { herdrError, herdrOK, SCRATCH, scratch, SCRIPT, shellInfo } from "../helpers.mjs";
import { warningCode } from "../../src/cli/warnings.ts";
// Every task launch keeps testing its original behavior, with advice on exactly the task it sends.
function matchingAdvice(args) {
  if (args.includes("--advice")) return args;
  const ti = args.indexOf("--task"), fi = args.indexOf("--task-file");
  let task;
  try { task = fi >= 0 ? readFileSync(args[fi + 1], "utf8") : ti >= 0 ? args[ti + 1] : null; } catch { return args; }
  if (task == null) return args;
  const advice = join(scratch("matching-advice"), "advice.json");
  writeFileSync(advice, JSON.stringify({ mode: "dispatch", id: "test-advice", brief_sha: briefSha(task), fallback: true }));
  return [...args, "--advice", advice];
}
// A pane launch writes its worker's record, and the tests here share one home and a few names: each launch starts with
// no pane worker left by an earlier one, so the herdr calls a test counts are that launch's own. What a launch does
// about a name already taken is tested with the pane worker (pane-worker.test.mjs).
const forgetPaneWorkers = () => {
  const dir = join(process.env.HOME, ".local/state/routr/workers");
  let names = []; try { names = readdirSync(dir); } catch {}
  for (const n of names) { try { if (JSON.parse(readFileSync(join(dir, n, "worker.json"), "utf8")).backend === "pane") rmSync(join(dir, n), { recursive: true, force: true }); } catch {} }
};
const launch = (args, deps) => { forgetPaneWorkers(); return rawLaunch(matchingAdvice(args), deps); };
const instructions = (r) => r.next.map((n) => n.kind === "do" ? `${n.why} ${n.template ?? ""}` : n.command ?? JSON.stringify(n.argv)).join(" ");
const cleanupStep = (r) => r.next.find((n) => n.kind === "run" && n.argv[1] === "cleanup");
test("launch plans use each harness's measured permissions and model syntax", () => {
  expect(plan({ kind: "claude", model: "sonnet", effort: "medium" }).argv)
    .toEqual(["--dangerously-skip-permissions", "--model", "sonnet", "--effort", "medium"]);
  expect(plan({ kind: "codex", model: "gpt-5.6-sol", effort: "high" }).argv)
    .toEqual(["--no-daemon", "--yolo", "--dangerously-bypass-hook-trust", "-c", "check_for_update_on_startup=false", "-m", "gpt-5.6-sol", "-c", "model_reasoning_effort=high"]);
  expect(plan({ kind: "grok", model: "composer-2.5" }))
    .toMatchObject({ executable: "grok", argv: ["--yolo", "--trust", "--model", "composer-2.5"], env: {} });
  expect(plan({ kind: "agy", model: "gemini-3.8-flash-low", cwd: "/work" }).argv)
    .toEqual(["--dangerously-skip-permissions", "--add-dir", "/work", "--model", "gemini-3.8-flash-low"]);
  expect(plan({ kind: "kiro", model: "claude-haiku-4.5" })).toMatchObject({ executable: "kiro-cli", argv: ["--v2", "chat", "--trust-tools=*", "--model", "claude-haiku-4.5"], env: {} });
});

test("Kiro's effort: auto passes no flag (the model decides, nothing remembered); a level is passed and its side effect said", () => {
  const auto = plan({ kind: "kiro", model: "auto", effort: "auto" });
  expect(auto.argv).toEqual(["--v2", "chat", "--trust-tools=*", "--model", "auto"]);
  expect(auto.warnings.join(" ")).not.toContain("remembers");
  const high = plan({ kind: "kiro", model: "claude-opus-4.8", effort: "high" });
  expect(high.argv).toEqual(["--v2", "chat", "--trust-tools=*", "--model", "claude-opus-4.8", "--effort", "high"]);
  expect(high.warnings.join(" ")).toContain("remembers --effort as the user's default for claude-opus-4.8");
  expect(plan({ kind: "claude", model: "sonnet", effort: "auto" }).argv).toContain("auto"); // only Kiro reads auto as "no flag"
});

test("agy rejects separate effort, even when it agrees with the model suffix", () => {
  for (const effort of ["low", "high"]) expect(() => plan({ kind: "agy", model: "gemini-3.8-flash-low", effort, cwd: "/work" })).toThrow("omit --effort");
  expect(() => plan({ kind: "agy", model: "gemini-3.8-flash-low" })).toThrow("--add-dir");
});

const GROK_LOW = { GROK_CONFIG: '{"models":{"default_reasoning_effort":"low"}}' };
test("Grok Build gets its effort in its environment and never by its flag, in a pane, a tab and on every headless turn", async () => {
  // Its flag saves the level as the user's default when it has a screen; routr checks no level, since no command lists them.
  const withEffort = plan({ kind: "grok", model: "grok-4.7", effort: "low" });
  expect(withEffort.argv).toEqual(["--yolo", "--trust", "--model", "grok-4.7"]);
  expect(withEffort.env).toEqual(GROK_LOW);
  expect(withEffort.warnings.join(" ")).toContain("routr did not check low for grok-4.7");
  const tab = terminalPlan({ kind: "grok", model: "grok-4.7", effort: "low" }, "first message");
  expect(tab.env).toEqual(GROK_LOW); expect(tab.argv).not.toContain("--effort");
  for (const session of [undefined, "0e0e0e0e-0000-4000-8000-000000000000"]) {
    const argv = headlessArgv({ kind: "grok", model: "grok-4.7", effort: "low", session });
    expect(argv.filter((a) => a === "--effort" || a === "low")).toEqual([]);
    expect(argv.includes("--resume")).toBe(Boolean(session));
  }
  expect(startEnv({ kind: "grok", effort: "low" })).toEqual(GROK_LOW);
  // No effort, no setting: with none given, and with an id that ends in one, beside which an effort is refused.
  for (const model of ["grok-4.7", "grok-4.7-high"]) expect(plan({ kind: "grok", model })).toMatchObject({ argv: ["--yolo", "--trust", "--model", model], env: {}, warnings: [] });
  expect(() => plan({ kind: "grok", model: "grok-4.7-high", effort: "low" })).toThrow("grok-4.7-high already ends in an effort: leave --effort off");
  expect(() => headlessArgv({ kind: "grok", model: "grok-4.7-high", effort: "low" })).toThrow("already ends in an effort");
  // The harnesses that take theirs as an argument are given nothing for it in the environment.
  for (const kind of ["claude", "codex", "kiro"]) expect(startEnv({ kind, effort: "high" })).toEqual({});
  // A pane routr splits gets it with the split; an existing pane gets none, and launch says so. Either way launch
  // says it checked no level, and to read the screen for the effort in force.
  const f = fakeHerdr({ kind: "grok" }), args = ["--subscription", "grok", "--name", "worker", "--model", "grok-4.7", "--effort", "low"];
  const fresh = await launch(args, f.deps);
  expect([fresh.state, fresh.error]).toEqual(["ready", undefined]);
  expect(fresh.start.env).toMatchObject(GROK_LOW); expect(fresh.start.argv).not.toContain("--effort");
  expect(f.calls.find((a) => a[1] === "split").join(" ")).toContain(`GROK_CONFIG=${GROK_LOW.GROK_CONFIG}`);
  expect(fresh.warnings.join(" ")).toContain("routr did not check low");
  expect(fresh.next.map((n) => n.why).join(" ")).toContain("it shows the effort in force");
  const g = fakeHerdr({ kind: "grok" }), existing = await launch([...args, "--pane", "w1:p9"], g.deps);
  expect([existing.state, existing.error]).toEqual(["ready", undefined]);
  expect(existing.start.env).toEqual({}); expect(existing.effort).toBeNull();
  expect(existing.warnings.join(" ")).toContain("passed no effort to the existing pane");
  // No effort went, so nothing is said about an unchecked level or about reading the screen for it, and the row holds none.
  expect(existing.warnings.join(" ")).not.toMatch(/subagent environment fallback|did not check/);
  expect(existing.next.map((n) => n.why).join(" ")).not.toContain("effort in force");
  expect(g.calls.flat().join(" ")).not.toContain("GROK_CONFIG");
  const ledger = join(scratch("launch-grok-pane"), "ledger.jsonl");
  const rowed = await launch([...args, "--pane", "w1:p9", "--task", "Fix the parser. Verify with bun test.", "--ledger", ledger], fakeHerdr({ kind: "grok" }).deps);
  expect([rowed.state, rowed.effort]).toEqual(["prompted", null]);
  expect(read(ledger)[0].chose).toMatchObject({ subscription: "grok", model: "grok-4.7", effort: null });
  // The effort is still checked as given: beside an id that ends in one it is refused, existing pane or not.
  const refused = await launch(["--subscription", "grok", "--name", "worker", "--model", "grok-4.7-high", "--effort", "low", "--pane", "w1:p9", "--dry-run"], fakeHerdr({ kind: "grok" }).deps);
  expect(refused).toMatchObject({ ok: false, error: expect.stringContaining("already ends in an effort") });
});

test("a model is required except when only planning; unknown kinds are rejected", () => {
  expect(() => plan({ kind: "claude" })).toThrow("--model is required");
  expect(plan({ kind: "claude", dryRun: true }).warnings).toHaveLength(1);
  expect(() => plan({ kind: "toString", model: "x" })).toThrow("--subscription must be claude, codex, grok, agy, or kiro");
});

test("launch prompt preserves the required opening, task with verification, and closing verbatim", () => {
  const task = "TASK\nFix the parser. Work only in /work.\n\nHOW TO VERIFY\nbun test";
  const prompt = composePrompt(task);
  const doc = readFileSync(new URL("../../skills/routr/references/task.md", import.meta.url), "utf8");
  const opening = doc.match(/       You are a routr worker\.[\s\S]*?orchestrator parses\./)[0].trim().replace(/\s*\n\s*/g, " ").replace("~/.agents/skills/routr/references/worker.md", WORKER_GUIDE());
  expect(isAbsolute(WORKER_GUIDE())).toBe(true);
  expect(prompt).toBe(`${opening}\n\n${task}\n\nFinish with the report block from the worker guide, starting with the line \`VERDICT: done | partial | blocked\`.`);
});

test("--rules-file goes to the worker after the task, and only the task is compared with the advice", async () => {
  const { briefSha } = await import("../../src/ledger/ledger.ts");
  expect(composePrompt("Do X.", "/g.md", "Do not push.\n")).toBe(composePrompt("Do X.\n\nDo not push.", "/g.md"));
  expect(composePrompt("Do X.", "/g.md", null)).toBe(composePrompt("Do X.", "/g.md"));
  const dir = scratch("rules-file"), task = join(dir, "task.md"), rules = join(dir, "rules.md"), advice = join(dir, "advice.json");
  writeFileSync(task, "Fix the flaky retry test in src/retry.mjs.\n"); writeFileSync(rules, "Do not edit anything outside src/. Commit on your branch; never push.\n");
  writeFileSync(advice, JSON.stringify({ mode: "dispatch", id: "advice-test", brief_sha: briefSha("Fix the flaky retry test in src/retry.mjs.") }));
  const r = await launch([...launchArgs, "--task-file", task, "--rules-file", rules, "--advice", advice, "--dry-run"], { run: () => { throw new Error("Dry run called Herdr"); } });
  expect(r.advice).toEqual({ file: advice, matches: true }); // the rules are not part of what routr judged
  expect(r.prompt_chars).toBe(composePrompt(readFileSync(task, "utf8"), WORKER_GUIDE(), readFileSync(rules, "utf8")).length);
  expect(() => parseLaunchArgs([...launchArgs, "--rules-file", rules])).toThrow("--rules-file goes with a task");
  writeFileSync(rules, "  \n");
  expect((await launch([...launchArgs, "--task-file", task, "--rules-file", rules, "--dry-run"])).steps.at(-1).detail).toContain("The rules file must not be empty");
});

test("shell detection tells a question, a clean prompt, and unfinished startup apart; no plugin is known by name", () => {
  expect(shellPrompt("found '.env' file. Source it? ([y]es/[N]o/[a]lways/n[e]ver) ")).toBe("question");
  for (const text of ["chris@host repo % ", "user@host:~/repo$ ", "❯ ", "\x1b[32m❯\x1b[0m ", "root #", "found '.env' file. Source it? ([y]es/[N]o)\n❯ "])
    expect(shellPrompt(text)).toBe("ready");
  expect(shellPrompt("")).toBe("waiting");
  expect(shellPrompt("Install the plugin? [y/N]")).toBe("question");
  expect(shellPrompt(" dev@workstation  ~/Repos/routr  ↱ routr-skill ")).toBe("ready");
  expect(shellPrompt("> ")).toBe("question");
  for (const text of ["Loading...", "❯ bun test", "100% complete"])
    expect(shellPrompt(text)).toBe("unrecognized");
});

test("shell output that merely ends like a prompt never counts on its own", () => {
  // Found by an audit of this code: these come from the shell itself, so no foreground process gives them away.
  for (const text of ["Downloading plugins 45%", "nvm: installed 100%", "plugin cache rebuilt: 12 files $"])
    expect(promptSettled(text, "something else")).toBe(false);
  expect(promptSettled("Downloading plugins 45%", "Downloading plugins 45%")).toBe(true); // settled: the launcher then also requires an idle shell
});

test("an unrecognized prompt counts only once it has stopped changing", () => {
  const powerline = " dev@workstation  ~/Repos/routr  ↱ routr-skill ";
  expect(promptSettled(powerline, powerline.trim())).toBe(true);   // same line twice: settled
  expect(promptSettled(powerline, "Loading...")).toBe(false);       // still changing
  expect(promptSettled("", "")).toBe(false);                        // nothing on the line is never a prompt
});

// Claude Code 2.1.284's folder trust, read from a herdr pane (2026-09-28): routr no longer parses it, herdr reports it
// blocked. It differs from 2.1.283's (numbered, "Yes" first): screen patterns for it did not last one release.
const claudeTrust = " Accessing workspace:\n /private/tmp/work\n Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source project, or work from your team). If not,\n take a moment to review what's in this folder first.\n Claude Code'll be able to read, edit, and execute files here.\n Security guide\n ❯ No, exit\n   Yes, I trust this folder\n Enter to confirm · Esc to cancel";

test("pane reads extract text from JSON without mistaking envelope fields for pane contents", () => {
  expect(paneText({ id: "cli:pane:read", result: { text: claudeTrust, type: "pane_read" } })).toBe(claudeTrust);
  expect(paneText({ result: { snapshot: { lines: ["hello", "❯"] } } })).toBe("hello\n❯");
  expect(paneText("❯")).toBe("❯");
  expect(() => paneText({ result: { type: "unknown" } })).toThrow("Unrecognized");
});

test("launch --advice refuses when the advice was given on a different text than the task it sends", async () => {
  const { briefSha } = await import("../../src/ledger/ledger.ts");
  const dir = scratch("launch-advice"), task = join(dir, "task.md"), advice = join(dir, "advice.json");
  writeFileSync(task, "Fix the flaky retry test in src/retry.mjs.\n");
  const go = (a) => launch([...launchArgs, "--task-file", task, "--advice", a, "--dry-run"], { run: () => { throw new Error("Dry run called Herdr"); } });
  writeFileSync(advice, JSON.stringify({ mode: "dispatch", id: "advice-test", brief_sha: briefSha("Fix the flaky retry test in src/retry.mjs.") })); // dispatch trims, as launch does
  const same = await go(advice);
  expect(same.advice).toEqual({ file: advice, matches: true });
  expect(same.warnings.join(" ")).not.toContain("different text");
  writeFileSync(advice, JSON.stringify({ mode: "dispatch", id: "advice-test", brief_sha: briefSha("Retry test: see the task file for paths.") })); // a summary, as leads wrote 8 times
  const other = await go(advice);
  expect(other.advice).toEqual({ file: advice, matches: false });
  expect(other.error).toContain("was given on a different text than this task");
  const unread = await go(join(dir, "missing.json"));
  expect(unread.error).toContain("could not read it");
  expect(unread.advice).toBeUndefined();
});

test("launch options are validated before any pane operation", () => {
  const base = ["--subscription", "claude", "--name", "worker"];
  for (const extra of [["--timeout", "0"], ["--timeout", "NaN"], ["--trust", "yes"], ["--direction", "left"], ["--task", "a", "--task-file", "b"], ["--model"], ["--bogus"], ["--name", "duplicate"]])
    expect(() => parseLaunchArgs([...base, ...extra])).toThrow();
  expect(parseLaunchArgs(base)).toMatchObject({ timeout: 120000, dryRun: false });
  expect(quote("a'$(touch /tmp/no);`whoami`\n")).toBe("'a'\\''$(touch /tmp/no);`whoami`\n'");
});

test("subagent flags use the same argument validation as model and effort, with no allow-list", () => {
  const value = `odd model ; & | < > ^ $() \`x\` % ! \u201f`;
  for (const flag of ["--model", "--effort", "--subagent-model", "--subagent-effort"]) {
    const base = ["--subscription", "claude", "--name", "worker"];
    for (const v of ["", " ", "--other", "-x", "a\0b"]) expect(() => parseLaunchArgs([...base, flag, v])).toThrow();
    expect(() => parseLaunchArgs([...base, flag])).toThrow("requires a value");
    expect(() => parseLaunchArgs([...base, flag, "a", flag, "b"])).toThrow("Repeated");
    expect(parseLaunchArgs([...base, flag, value])[flag.slice(2)]).toBe(value);
  }
});

test("all four launch choices refuse PowerShell's complete quote set before any harness, pane or worktree call", async () => {
  // PowerShell CharTraits.cs IsSingleQuote/IsDoubleQuote: U+201F is deliberately absent.
  const quotes = ["'", '\"', ...Array.from({ length: 7 }, (_, i) => String.fromCodePoint(0x2018 + i))];
  for (const kind of ["claude", "codex", "grok", "agy", "kiro"]) for (const flag of ["--model", "--effort", "--subagent-model", "--subagent-effort"]) for (const q of quotes) for (const dry of [[], ["--dry-run"]]) {
    const calls = [], no = async () => { calls.push("called"); throw new Error("must not call"); };
    const args = ["--subscription", kind, "--name", "quote", "--worktree", "unused", ...(flag === "--model" ? [] : ["--model", "worker"]), flag, `child${q}s-model`, ...dry];
    for (const env of [{}, { HERDR_ENV: "1", SHELL: "zsh" }, { HERDR_ENV: "1", SHELL: "powershell.exe" }, { HERDR_ENV: "1", SHELL: "cmd.exe" }]) {
      const r = await launch(args, { env, run: no, ready: no, models: no, spawn: no });
      expect(r.ok).toBe(false); expect(r.error).toBe(`${flag} must not contain quote characters recognized by PowerShell (ASCII quotes or U+2018–U+201E)`);
      expect(r.ran).toEqual([]); expect(calls).toEqual([]);
    }
  }
});

test("registry subagent defaults are optional and independent, identical on pane and headless commands", () => {
  for (const kind of ["claude", "codex", "grok", "agy", "kiro"]) {
    const base = { kind, model: "worker-model", cwd: "/work" };
    const absent = plan(base), absentHeadless = headlessArgv(base);
    expect(JSON.stringify([absent, absentHeadless])).not.toContain("SUBAGENT");
    expect(JSON.stringify([absent, absentHeadless])).not.toContain("default_subagent");
    for (const defaults of [{ subagentModel: "child-model" }, { subagentEffort: "child-effort" }, { subagentModel: "child-model", subagentEffort: "child-effort" }]) {
      if (!["claude", "codex"].includes(kind)) {
        expect(() => plan({ ...base, ...defaults })).toThrow("has no setting for all subagents");
        expect(() => headlessArgv({ ...base, ...defaults })).toThrow("has no setting for all subagents");
        continue;
      }
      const p = plan({ ...base, ...defaults }), h = headlessArgv({ ...base, ...defaults });
      if (kind === "claude") {
        expect(p.argv).toEqual(absent.argv); expect(h).toEqual(absentHeadless);
        expect(p.env).toEqual({ ...(defaults.subagentModel ? { CLAUDE_CODE_SUBAGENT_MODEL: defaults.subagentModel } : {}), ...(defaults.subagentEffort ? { CLAUDE_CODE_SUBAGENT_EFFORT: defaults.subagentEffort } : {}) });
        expect(p.warnings.join(" ").includes("earlier versions were not tested")).toBe(Boolean(defaults.subagentEffort));
      } else {
        const extra = [...(defaults.subagentModel ? ["-c", 'agents.default_subagent_model="child-model"'] : []), ...(defaults.subagentEffort ? ["-c", 'agents.default_subagent_reasoning_effort="child-effort"'] : [])];
        expect(p.argv).toEqual([...absent.argv, ...extra]); expect(h).toEqual([...absentHeadless, ...extra]);
        expect(p.env).toEqual({}); expect(p.warnings).toEqual([]);
      }
    }
  }
});

test("unsupported subagent defaults refuse before any harness, pane or worktree call, even on dry runs", async () => {
  for (const kind of ["grok", "agy", "kiro"]) for (const env of [{ HERDR_ENV: "1" }, {}]) for (const flag of ["--subagent-model", "--subagent-effort"]) for (const dry of [[], ["--dry-run"]]) {
    const calls = [], no = async () => { calls.push("called"); throw new Error("must not call"); };
    const r = await launch(["--subscription", kind, "--name", "defaults", "--model", "worker", "--worktree", "unused", flag, "child", ...dry], { env, run: no, ready: no, models: no, spawn: no });
    expect(r.ok).toBe(false); expect(r.error).toContain(kind); expect(r.error).toContain("has no setting for all subagents");
    expect(calls).toEqual([]); expect(r.ran).toEqual([]); expect(r.worker).toBeUndefined();
  }
});

// A herdr session with one shell pane. `dotenv`: the user's shell asks its plugin's question first (routr answers none).
function fakeHerdr({ kind = "claude", trust = null, notReady = false, foreground = false, stuck = false, dotenv = false, reply = () => undefined } = {}) {
  let stage = "shell", ticks = 0;
  const calls = [];
  const ok = (result) => ({ ok: true, data: { result } });
  const deps = {
    // Tests start no harness: a model list read would run the real CLI (Kiro's opened its sign-in in a browser).
    models: async () => { throw new Error("a test must pass models() itself; the real one starts the harness"); },
    env: { HERDR_ENV: "1" }, now: () => ticks, sleep: async (ms) => { ticks += ms; }, ready: async () => null,
    run: async (a, ms) => {
      calls.push(a);
      const override = await reply(a, ms);
      if (override !== undefined) return override;
      if (a[0] === "pane" && a[1] === "current") return ok({ pane: { pane_id: "w1:p1" } });
      // What launch writes a pane worker's record from: the terminal in its pane. No pane is listed, so a record an
      // earlier test left under the same name is one whose pane is gone, and gives way.
      if (a[0] === "pane" && a[1] === "get") return ok({ pane: { pane_id: a[2], terminal_id: `term_${a[2].replace(/\W/g, "")}` } });
      if (a[0] === "pane" && a[1] === "list") return ok({ panes: [] });
      if (a[1] === "layout") return ok({ layout: { panes: [{ pane_id: "w1:p1", rect: { width: 100, height: 40 } }] } });
      if (a[1] === "split") return ok({ pane: { pane_id: "w1:p2" } });
      if (a[1] === "read") return ok({ text: stage === "shell" ? (dotenv ? "found '.env' file. Source it? ([y]es/[N]o/[a]lways/n[e]ver)" : "chris % ") : stage === "trust" ? trust : "Welcome\n❯" });
      if (a[1] === "process-info") return ok({ process_info: { shell_pid: 1, foreground_processes: [{ pid: foreground ? 2 : 1, cwd: process.cwd() }] } });
      if (a[1] === "send-keys") throw new Error(`launch pressed ${a.slice(3).join(" ")}; it answers no question`);
      if (a[1] === "run") return ok({});
      if (a[1] === "close" || a[1] === "rename") return ok({});
      if (a[1] === "start") {
        stage = trust ? "trust" : "starting";
        return notReady ? { ok: false, data: { error: { code: "agent_not_ready", message: "blocked on startup" } } } : ok({});
      }
      // A question at startup: herdr reports the agent blocked, and explains it with its own rule.
      if (a[1] === "wait") { if (stage === "trust") return { ok: false, data: { error: { code: "agent_not_ready", message: "blocked during startup" } } }; if (!stuck) stage = "ready"; return ok({}); }
      // As herdr: a pane with no agent in it yet has none to get.
      if (a[1] === "get" && stage === "shell") return { ok: false, data: { error: { code: "agent_not_found", message: "no agent" } } };
      if (a[1] === "get") return ok({ agent: { agent: kind, agent_status: stage === "ready" ? "idle" : stage === "trust" ? "blocked" : "unknown", interactive_ready: stage === "ready" } });
      if (a[1] === "explain") return { ok: true, data: { agent: kind, state: "blocked", matched_rule: { id: "live_blocked_form" }, manifest_version: "2026.09.11.1" } };
      if (a[1] === "prompt") { expect(stage).toBe("ready"); expect(a).toContain("--wait"); return ok({}); }
      throw new Error(`Unexpected command ${a.join(" ")}`);
    },
  };
  return { calls, deps };
}

const launchArgs = ["--subscription", "claude", "--name", "worker", "--model", "sonnet"];

test("pane launches apply the registry defaults and dry runs show them", async () => {
  for (const kind of ["claude", "codex", "grok", "agy", "kiro"]) {
    const base = ["--subscription", kind, "--name", "worker", "--model", "worker-model"];
    const cases = [[], ...(["claude", "codex"].includes(kind) ? [["--subagent-model", "child"], ["--subagent-effort", "low"], ["--subagent-model", "child", "--subagent-effort", "low"]] : [])];
    for (const flags of cases) {
      const f = fakeHerdr({ kind });
      const deps = { ...f.deps, models: async () => ["worker-model"] };
      const dry = await launch([...base, ...flags, "--dry-run"], deps);
      expect(dry.state).toBe("planned"); expect(dry.ok).toBe(true); expect(f.calls).toEqual([]);
      const r = await launch([...base, ...flags], deps);
      expect([kind, r.state, r.error]).toEqual([kind, "ready", undefined]);
      const model = flags.includes("--subagent-model"), effort = flags.includes("--subagent-effort");
      if (kind === "claude") {
        // BAGGAGE, which names every worker a launch splits a pane for, is shown by name only (below, carriers).
        expect(r.start.env).toEqual({ ...(model ? { CLAUDE_CODE_SUBAGENT_MODEL: "child" } : {}), ...(effort ? { CLAUDE_CODE_SUBAGENT_EFFORT: "low" } : {}), BAGGAGE: "<forwarded>", ROUTR_WORKER: "1" });
        for (const [k, v] of Object.entries(r.start.env).filter(([k]) => k !== "BAGGAGE")) {
          const split = f.calls.find((a) => a[1] === "split");
          expect(split).toContain(`${k}=${v}`);
          expect(dry.would_run.find((a) => a.includes("pane split"))).toContain(`${k}=${v}`);
          expect(f.calls.filter((a) => a[1] === "run").flat().join(" ")).not.toContain(k);
        }
      } else if (kind === "codex") {
        const start = f.calls.find((a) => a[1] === "start");
        for (const [has, setting, value] of [[model, "model", "child"], [effort, "reasoning_effort", "low"]]) {
          const arg = `agents.default_subagent_${setting}="${value}"`;
          expect(start.includes(arg)).toBe(has); expect(r.start.argv.includes(arg)).toBe(has);
          expect(dry.start.argv.includes(arg)).toBe(has);
        }
      }
      // A harness routr gives a session id (Claude Code, Grok Build) starts under a fresh one each launch, named by its
      // own flag, which a dry run shows only as a placeholder.
      const flag = { claude: "--session-id", grok: "-s" }[kind], given = flag ? r.start.argv[r.start.argv.indexOf(flag) + 1] : null;
      if (flag) { expect(r.start.argv).toContain(flag); expect(given).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/); }
      expect(dry.start.argv).toEqual(r.start.argv.map((a) => (flag && a === given ? "<session id>" : a)));
    }
  }
});

test("subagent environment values cross the split boundary literally on every shell, including expansion characters", async () => {
  const full = `child ; & | < > ^ $() \`literal\` % ! line\nnext\r`;
  for (const name of ["zsh", "pwsh", "cmd.exe"]) {
    const f = fakeHerdr({ reply: (a) => a[1] === "process-info" ? herdrOK({ process_info: { shell_pid: 1, foreground_processes: [{ pid: 1, name, cwd: process.cwd() }] } }) : undefined });
    const r = await launch([...launchArgs, "--subagent-model", full, "--subagent-effort", full], f.deps);
    expect([r.state, r.error]).toEqual(["ready", undefined]);
    const split = f.calls.find((a) => a[1] === "split");
    for (const k of ["CLAUDE_CODE_SUBAGENT_MODEL", "CLAUDE_CODE_SUBAGENT_EFFORT"]) {
      expect(split).toContain(`${k}=${full}`);
      expect(r.start.env[k]).toBe(full);
    }
    expect(f.calls.filter((a) => a[1] === "run")).toEqual([]);
    expect(r.ran.find((a) => a.includes("pane split"))).toContain(displayCommand(["--env", `CLAUDE_CODE_SUBAGENT_MODEL=${full}`]));
  }
  const p = plan({ kind: "codex", model: "worker", subagentModel: full, subagentEffort: full });
  const f = fakeHerdr({ kind: "codex" });
  const c = await launch(["--subscription", "codex", "--name", "worker", "--model", "worker", "--subagent-model", full, "--subagent-effort", full], f.deps);
  expect(c.state).toBe("ready");
  expect(f.calls.find((a) => a[1] === "start").slice(-4)).toEqual(p.argv.slice(-4));
  for (const arg of p.argv.filter((a) => a.startsWith("agents.default_subagent"))) {
    const toml = arg.slice(arg.indexOf("=") + 1);
    expect(JSON.parse(toml)).toBe(full);
    expect(Bun.TOML.parse(`value = ${toml}`).value).toBe(full);
  }
  const controls = 'tabs\tlines\ncarriage\rbackspace\bformfeed\fcontrol\x01del\x7f';
  const encoded = plan({ kind: "codex", model: "worker", subagentModel: controls }).argv.at(-1);
  expect(encoded).not.toContain("\x7f");
  expect(Bun.TOML.parse(encoded).agents.default_subagent_model).toBe(controls);
});

test("existing shells keep their environment fallback, while argv fallbacks apply only to the new process", async () => {
  for (const kind of ["claude", "codex"]) for (const flags of [["--subagent-model", "child"], ["--subagent-effort", "low"], ["--subagent-model", "child", "--subagent-effort", "low"]]) {
    const f = fakeHerdr({ kind }), args = ["--subscription", kind, "--name", "worker", "--model", "worker", "--pane", "w1:p9", ...flags];
    const dry = await launch([...args, "--dry-run"], f.deps);
    expect(dry.ok).toBe(true); expect(f.calls).toEqual([]);
    const r = await launch(args, f.deps);
    expect([r.state, r.error]).toEqual(["ready", undefined]);
    expect(r.start.env).toEqual({}); expect(dry.start.env).toEqual({});
    expect(f.calls.some((a) => a[1] === "split")).toBe(false);
    expect(f.calls.filter((a) => a[1] === "run").flat().join(" ")).not.toContain("SUBAGENT");
    if (kind === "claude") {
      expect(r.warnings.join(" ")).toContain("passed no subagent environment fallback");
      expect(dry.warnings.join(" ")).toContain("passed no subagent environment fallback");
      expect(dry.would_run.join(" ")).not.toContain("SUBAGENT");
    } else {
      const start = f.calls.find((a) => a[1] === "start");
      expect(start.some((a) => a.startsWith("agents.default_subagent_"))).toBe(true);
      expect(r.warnings.join(" ")).not.toContain("passed no subagent");
    }
  }
});

test("cmd's user@host prompt reaches agent start while unrelated lines ending in a drive path do not", async () => {
  const here = process.cwd(), prompt = "user@WINDOWS-HOST C:\\repo>";
  expect(shellPrompt(prompt)).toBe("ready");
  for (const line of ["Build error at C:\\repo>", "user@host C:\\repo>typed input", "user@host >"])
    expect(shellPrompt(line)).toBe("unrecognized");
  const f = fakeHerdr({ kind: "codex", reply: (a) => a[1] === "read" ? herdrOK({ text: prompt })
    : a[1] === "process-info" ? herdrOK({ process_info: { shell_pid: 1, foreground_processes: [{ pid: 1, name: "cmd.exe", cwd: here }] } }) : undefined });
  const r = await launch(["--subscription", "codex", "--name", "fixture", "--model", "gpt-6-luna", "--pane", "w1:p9", "--subagent-model", "child model", "--subagent-effort", "low"], f.deps);
  expect([r.state, r.error]).toEqual(["ready", undefined]);
  expect(f.calls.find((a) => a[1] === "start")).toContain('agents.default_subagent_model="child model"');
});

test("needs_input retries preserve the original fallback without typing into a retained shell or restarting an agent", async () => {
  for (const kind of ["claude", "codex"]) for (const at of ["shell", "agent"]) {
    const task = join(scratch("fallback-retry"), "task.md"); writeFileSync(task, "Check x.js");
    const f = fakeHerdr({ kind, ...(at === "shell" ? { dotenv: true } : { trust: "Continue? [y/N]", notReady: true }) });
    const flags = ["--subagent-model", "child", "--subagent-effort", "low"];
    const first = await launch(["--subscription", kind, "--name", "worker", "--model", "worker", ...flags, "--task-file", task], f.deps);
    expect(first.state).toBe("needs_input");
    if (kind === "claude") expect(f.calls.find((a) => a[1] === "split")).toContain("CLAUDE_CODE_SUBAGENT_MODEL=child");
    const next = first.next.find((n) => n.kind === "run" && n.argv[1] === "launch");
    expect(next.argv).toContain("--subagent-model"); expect(next.argv).toContain("--subagent-effort"); expect(next.argv).toContain("--pane");
    const resumed = fakeHerdr({ kind, reply: at === "agent" ? (a) => a[1] === "get" ? herdrOK({ agent: { agent: kind, agent_status: "idle", interactive_ready: true, cwd: process.cwd() } }) : a[1] === "prompt" ? herdrOK({}) : undefined : () => undefined });
    const r = await launch(next.argv.slice(2), resumed.deps);
    expect([kind, at, r.state, r.error]).toEqual([kind, at, "prompted", undefined]);
    expect(r.start.env).toEqual({});
    expect(resumed.calls.some((a) => a[1] === "split")).toBe(false);
    expect(resumed.calls.filter((a) => a[1] === "run").flat().join(" ")).not.toContain("SUBAGENT");
    if (at === "agent") {
      expect(resumed.calls.some((a) => a[1] === "start")).toBe(false);
      expect(r.start).toEqual({ executable: null, argv: [], env: {} });
      expect(r.warnings.join(" ")).toContain("passed no subagent");
    } else if (kind === "codex") expect(resumed.calls.find((a) => a[1] === "start")).toContain('agents.default_subagent_model="child"');
  }
});

test("worktree fallbacks enter the worker split, with carriers still redacted, and never its shell", async () => {
  const path = scratch("fallback-worktree"), f = worktreeHerdr(path, { kind: "claude" });
  const args = [...launchArgs, "--worktree", "fallback", "--subagent-model", "child % ! \n", "--subagent-effort", "low"];
  const deps = { ...f.deps, env: { HERDR_ENV: "1", ...CARRIED } };
  const dry = await launch([...args, "--dry-run"], deps);
  expect(f.calls).toEqual([]);
  const r = await launch(args, deps);
  expect([r.state, r.error]).toEqual(["ready", undefined]);
  const split = f.calls.find((a) => a[1] === "split");
  expect(split[2]).toBe("w5:p1"); expect(split).toContain("CLAUDE_CODE_SUBAGENT_MODEL=child % ! \n");
  expect(split).toContain("CLAUDE_CODE_SUBAGENT_EFFORT=low");
  for (const out of [r, dry]) {
    expect(out.start.env).toEqual({ CLAUDE_CODE_SUBAGENT_MODEL: "child % ! \n", CLAUDE_CODE_SUBAGENT_EFFORT: "low", TRACEPARENT: "<forwarded>", TRACESTATE: "<forwarded>", BAGGAGE: "<forwarded>", ROUTR_WORKER: "1" });
    noCarrierValue(out);
  }
  expect(dry.would_run.find((a) => a.includes("pane split"))).toContain("CLAUDE_CODE_SUBAGENT_EFFORT=low");
  expect(f.calls.filter((a) => a[1] === "run").flat().join(" ")).not.toContain("SUBAGENT");
});

test("startup waits for the shell, recovers agent_not_ready, then prompts", async () => {
  const f = fakeHerdr({ notReady: true });
  const r = await launch([...launchArgs, "--task", "Fix the parser. Verify with bun test."], f.deps);
  expect(r).toMatchObject({ ok: true, state: "prompted", pane: "w1:p2" });
  expect(r.steps.map((s) => s.step).indexOf("ready")).toBeLessThan(r.steps.map((s) => s.step).indexOf("prompt"));
});

test("a worker that took its task counts once toward the launch share; a dry run and a failed start count nothing", async () => {
  const ledger = join(scratch("launch-share"), "ledger.jsonl");
  const args = [...launchArgs, "--task", "Fix the parser. Verify with bun test.", "--ledger", ledger];
  const r = await launch(args, fakeHerdr().deps);
  expect(r.state).toBe("prompted");
  expect(launchesWithin(read(ledger)).map((e) => e.chose.subscription)).toEqual(["claude"]);
  await launch([...args, "--dry-run"], { run: () => { throw new Error("Dry run called Herdr"); } });
  const failed = await launch(args, { run: () => { throw new Error("herdr is gone"); } });
  expect(failed.state).toBe("failed");
  expect(read(ledger)).toHaveLength(1);
});

test("a launch that takes over earlier work carries its count of fixes in its answer, its row and the worker's folder; an unknown one starts nothing", async () => {
  const ledger = join(scratch("launch-takeover"), "ledger.jsonl"), task = ["--task", "Fix the parser. Verify with bun test.", "--ledger", ledger];
  const first = await launch([...launchArgs, ...task], fakeHerdr().deps);
  note(first.worker.run, "sent", { as: "fix" }); note(first.worker.run, "sent", { as: "fix" });
  rmSync(first.worker.run, { recursive: true, force: true }); // its folder gone with no closing line: the count is not known
  const lost = await launch([...launchArgs, ...task, "--takes-over", first.launch_id, "--dry-run"], fakeHerdr().deps);
  expect([lost.takes_over, lost.warnings.map(warningCode).includes("fixes_unknown")]).toEqual([{ launch_id: first.launch_id, fixes: { count: 0, calls: [], all: false } }, true]);
  const again = await launch([...launchArgs, ...task], fakeHerdr().deps);
  note(again.worker.run, "sent", { as: "fix" }); closeRun(again.worker.run, { end: "stopped" }); rmSync(again.worker.run, { recursive: true, force: true });
  const next = await launch([...launchArgs, ...task, "--takes-over", again.launch_id], fakeHerdr().deps), over = { launch_id: again.launch_id, fixes: { count: 1, calls: [], all: true } };
  expect([next.state, next.takes_over, rowLink(next.worker.run).takes_over, read(ledger).at(-1).observed.takes_over]).toEqual(["prompted", over, over, over]);
  const rows = read(ledger).length, f = fakeHerdr(), wrong = await launch([...launchArgs, ...task, "--takes-over", "2f0e0d0c-0b0a-4a09-8807-060504030201"], f.deps);
  expect([wrong.ok, wrong.state, read(ledger).length]).toEqual([false, "failed", rows]);
  expect(wrong.error).toContain("so its count of fixes cannot be taken over");
});

test("a pane launch writes one linked row to its custom ledger without the task, paths or free text from saved advice", async () => {
  const ledger = join(scratch("launch-row"), "ledger.jsonl");
  const repo = scratch("history-repo"); mkdirSync(join(repo, ".git")); mkdirSync(join(repo, "sub"));
  const brief = "Rename the parser's private helper. Verify with bun test. 7f3a-distinctive-brief";
  const dir = scratch("history-advice"), advice = join(dir, "advice.json");
  writeFileSync(advice, JSON.stringify({ mode: "dispatch", id: "ab12cd34", brief_sha: briefSha(brief), level: "standard", sure: false, between: ["basic", "standard"], work_type: "refactor", high_risk: false, decision_model: "jev-1.14.0",
    ts: { text: brief }, brief_chars: brief, question_set: brief, provider: brief, notes: [brief],
    subscriptions: { ranked: [{ subscription: "claude", usable: { text: brief }, usage: brief }, { subscription: brief, usable: 1 }] } }));
  // The pane's shell opens in the worker's folder, a subfolder of the repository.
  const inRepo = fakeHerdr({ reply: (a) => (a[1] === "process-info" ? herdrOK({ process_info: { shell_pid: 1, foreground_processes: [{ pid: 1, cwd: join(repo, "sub") }] } }) : undefined) });
  const args = [...launchArgs, "--cwd", join(repo, "sub"), "--task", brief, "--advice", advice, "--ledger", relative(process.cwd(), ledger)];
  const r = await launch(args, inRepo.deps);
  expect(r.state).toBe("prompted");
  expect(isLaunchId(r.launch_id)).toBe(true);
  expect(read(ledger)).toEqual([expect.objectContaining({ launch_id: r.launch_id, run_id: r.run_id, id: "ab12cd34", outcome: null,
    asked_at: null, question_set: null, brief_chars: null, provider: null,
    advised: { level: "standard", sure: false, between: ["basic", "standard"], work_type: "refactor", high_risk: false, fallback: false, facts: {} },
    chose: { subscription: "claude", model: "sonnet", effort: null, effort_from: null, level: null },
    headroom: { claude: { usable: null, usage: null } }, project: basename(repo),
    observed: expect.objectContaining({ backend: "pane", name: "worker", launched_at: expect.any(String) }) })]);
  expect(rowLink(r.worker.run)).toEqual({ launch_id: r.launch_id, run_id: r.run_id, ledger });
  for (const file of [ledger, join(r.worker.run, "row.json")]) expect(readFileSync(file, "utf8")).not.toContain("7f3a-distinctive-brief");
  expect(readFileSync(ledger, "utf8")).not.toContain(repo);
  expect(readFileSync(ledger, "utf8")).not.toContain(ledger);
  const template = r.next.find((n) => n.template?.startsWith("routr record"))?.template;
  expect(template).toContain(`--launch ${r.launch_id}`);
  const planned = await launch([...args, "--dry-run"], { run: () => { throw new Error("Dry run called Herdr"); } });
  const failed = await launch(args, { run: () => { throw new Error("herdr is gone"); } });
  expect([planned.launch_id, planned.run_id, failed.launch_id, failed.run_id, read(ledger).length]).toEqual([null, null, null, null, 1]);
  expect(planned.next.find((n) => n.template?.startsWith("routr record"))?.template).not.toContain("--launch");
});

test("an adopted pane's ledger row leaves model and effort unknown", async () => {
  const ledger = join(scratch("launch-adopt"), "ledger.jsonl"), here = process.cwd();
  const f = fakeHerdr({ reply: (a) => (a[1] === "prompt" ? herdrOK({}) : a[1] === "get" && a[2] === "w1:p9" ? herdrOK({ agent: { agent: "claude", agent_status: "idle", interactive_ready: true, cwd: here } }) : undefined) });
  const r = await launch([...launchArgs, "--effort", "high", "--pane", "w1:p9", "--cwd", here, "--task", "Task", "--ledger", ledger], f.deps);
  expect(r.steps.map((st) => st.step)).toContain("adopt");
  expect(read(ledger).map((x) => [x.launch_id, x.chose.model, x.chose.effort])).toEqual([[r.launch_id, null, null]]);
});

test("launch refuses a missing or repeated --ledger before contacting a backend, including a dry run", async () => {
  const ledger = join(scratch("bad-ledger-flag"), "ledger.jsonl");
  for (const env of [{ HERDR_ENV: "1" }, { HC_TERMINAL_ID: "t3" }, {}]) {
    const calls = [], call = () => { calls.push("worker operation"); throw new Error("must refuse first"); };
    const opts = { env, run: call, hc: call, spawn: call, ready: call };
    for (const dry of [[], ["--dry-run"]]) {
      const args = [...launchArgs, "--worktree", "ledger-flag", ...dry];
      expect(await launch([...args, "--ledger"], opts)).toMatchObject({ ok: false, error: "--ledger requires a value", launch_id: null, run_id: null });
      expect(await launch([...args, "--ledger", ledger, "--ledger", ledger], opts)).toMatchObject({ ok: false, error: "Repeated launch option: --ledger", launch_id: null, run_id: null });
    }
    expect(calls).toEqual([]);
    expect(existsSync(ledger)).toBe(false);
  }
});

test("a ledger write failure costs the row and leaves the launch answer intact", async () => {
  const file = join(scratch("unwritable-ledger"), "file");
  writeFileSync(file, "still here");
  const args = [...launchArgs, "--task", "A private task"];
  const ready = await launch([...args, "--ledger", join(file, "ledger.jsonl")], fakeHerdr().deps);
  expect(ready).toMatchObject({ ok: true, state: "prompted", launch_id: expect.any(String), run_id: null });
  expect(rowLink(ready.worker.run)).toBeNull();
  expect(readFileSync(file, "utf8")).toBe("still here");
});

test("startup next uses the guide's trust rule and leaves an unauthorized question waiting", async () => {
  const f = fakeHerdr({ trust: claudeTrust, notReady: true });
  const r = await launch([...launchArgs, "--task", "Task"], f.deps);
  const instruction = r.next.find((n) => n.template?.startsWith("herdr pane send-keys "));
  expect(instruction?.why).toContain("Accept folder trust only for a directory you created or a worktree of the repository the user already has you working in");
  expect(instruction.why).toContain("otherwise ask the user and leave the pane waiting");
  expect(instruction.why).toContain('the default answer can be "No, exit"');
  expect(instruction.why).toContain("Read the pane and its options before sending keys");
  expect(instruction.why).toContain("secret or sign-in");
  const guide = readFileSync(new URL("../../skills/routr/references/launch.md", import.meta.url), "utf8");
  const rule = guide.match(/<!-- startup-input -->\s*([\s\S]*?)\s*<!-- \/startup-input -->/)?.[1].replace(/\s*\n\s*/g, " ");
  expect(instruction.why).toBe(rule);
  expect(r.state).toBe("needs_input");
  expect(f.calls.some((a) => ["send-keys", "prompt", "close"].includes(a[1]))).toBe(false);
});

test("a question at startup is never answered: herdr's reading and the screen go to the orchestrator, with what the registry knows", async () => {
  // The retired routr --trust flag is refused; harness startup still stops at a question.
  for (const extra of [[]]) {
    const f = fakeHerdr({ trust: claudeTrust, notReady: true });
    const r = await launch([...launchArgs, ...extra, "--task", "Task"], f.deps);
    expect(r).toMatchObject({ ok: false, state: "needs_input", screen: claudeTrust, needs_input: { herdr: { state: "blocked", rule: "live_blocked_form", rules: "2026.09.11.1" } } });
    expect(r.needs_input.why).toContain("herdr reads it as live_blocked_form, rules 2026.09.11.1");
    expect(r.needs_input.note).toContain("trusted the repository in Claude"); // Claude's own way to be asked no more
    // How to carry on: the same launch into this pane, which adopts the agent once the question is answered.
    expect(instructions(r)).toContain("--pane w1:p2");
    // An inline brief is never repeated; the do template is clearly marked for the orchestrator to fill.
    expect(instructions(r)).toContain("with your --task given again");
    expect(r.next.find((n) => n.template?.includes("--task <your-task>")).template).toMatch(/--task <your-task>$/);
    expect(instructions(r)).not.toContain("'Task'");
    expect(f.calls.some((a) => a[1] === "prompt")).toBe(false);
    expect(f.calls.filter((a) => a[1] === "send-keys")).toHaveLength(0);
    expect(() => parseLaunchArgs([...launchArgs, "--trust", "auto"])).toThrow("Unknown launch option: --trust");
  }
  // Herdr's explanation is extra; when it errors, throws, or comes back in another shape, the confirmed block is
  // still reported as needs_input, with the screen and the registry's note.
  for (const explain of [() => herdrError("invalid_request"), () => { throw new Error("herdr went away"); }, () => herdrOK({ nothing: true })]) {
    const f = fakeHerdr({ trust: claudeTrust, notReady: true, reply: (a) => (a[1] === "explain" ? explain() : undefined) });
    const r = await launch([...launchArgs, "--task", "Task"], f.deps);
    expect(r).toMatchObject({ ok: false, state: "needs_input", screen: claudeTrust, needs_input: { herdr: { state: "blocked" } } });
    expect(r.needs_input.note).toContain("trusted the repository in Claude");
    expect(r.needs_input.why).not.toContain("herdr reads it as");
  }
});


test("an existing occupied pane receives no input and is never closed", async () => {
  const f = fakeHerdr({ foreground: true });
  const r = await launch([...launchArgs, "--pane", "w1:p9"], f.deps);
  expect(r.state).toBe("needs_input");
  expect(f.calls.every((a) => ["get", "read", "process-info"].includes(a[1]))).toBe(true); // looks, never types
});

test("startup timeout fails without ever prompting or closing the pane", async () => {
  const f = fakeHerdr({ stuck: true });
  const r = await launch([...launchArgs, "--timeout", "1500ms", "--task", "Task"], f.deps);
  expect(r.state).toBe("failed");
  expect(r.steps.at(-1).detail).toContain("timeout");
  expect(f.calls.some((a) => ["prompt", "close"].includes(a[1]))).toBe(false);
});

test("dry runs perform no transport calls, for any pane harness", async () => {
  for (const [kind, model] of [["claude", "sonnet"], ["codex", "gpt-5.6-sol"], ["grok", "composer-2.5"], ["agy", "gemini-3.8-flash-low"]]) {
    const r = await launch(["--subscription", kind, "--name", "t", "--model", model, "--dry-run"], { run: () => { throw new Error("Dry run called Herdr"); } });
    expect(r).toMatchObject({ ok: true, state: "planned", pane: null, ran: [] });
    expect(r.would_run.length).toBeGreaterThan(0);
  }
});

test("task files are read and wrapped before any launch operation", async () => {
  const file = `${import.meta.dir}/../../package.json`;
  const r = await launch([...launchArgs, "--task-file", file, "--dry-run"]);
  expect(r.state).toBe("planned");
  expect(r.prompt_chars).toBe(composePrompt(readFileSync(file, "utf8")).length);
  const missing = await launch([...launchArgs, "--task-file", "/does-not-exist", "--dry-run"]);
  expect(missing).toMatchObject({ ok: false, state: "failed", ran: [] });
});

test("launch CLI emits one JSON object for invalid input and preserves --version", () => {
  const result = Bun.spawnSync(["bun", SCRIPT, "launch", ...launchArgs, "--timeout", "bad"]);
  expect(result.exitCode).toBe(1);
  expect(result.stderr.toString()).toBe("");
  expect(JSON.parse(result.stdout.toString()).state).toBe("failed");
  const version = Bun.spawnSync(["bun", SCRIPT, "--version"]);
  expect(version.exitCode).toBe(0);
  expect(version.stdout.toString().trim()).toBe(JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version);
});

test("launch rejects missing subscriptions, flag values, empty values, NUL, and every repeated option", () => {
  for (const args of [[], ["--name", "worker"], ["--subscription", "toString", "--name", "worker"], ["--subscription", "claude"]])
    expect(() => parseLaunchArgs(args)).toThrow();
  for (const option of ["subscription", "name", "cwd", "model", "effort", "pane", "direction", "task", "task-file", "timeout"]) {
    for (const value of ["-h", "--bogus", "", "  ", "a\0b"])
      expect(() => parseLaunchArgs([`--${option}`, value, ...launchArgs])).toThrow();
    expect(() => parseLaunchArgs([`--${option}`, "value", `--${option}`, "again", ...launchArgs])).toThrow("Repeated");
  }
  expect(() => parseLaunchArgs([...launchArgs, "--dry-run", "--dry-run"])).toThrow("Repeated");
  for (const value of ["-1", "1.5", "Infinity", "9007199254740992"])
    expect(() => parseLaunchArgs([...launchArgs, "--timeout", value])).toThrow();
  expect(parseLaunchArgs([...launchArgs, "--task", "- Fix this\n- Run tests"]).task).toStartWith("- Fix");
});

test("preflight failures never read an adopted pane, even for dry runs or outside Herdr", async () => {
  for (const args of [
    ["--subscription", "claude", "--name", "worker"],
    [...launchArgs, "--cwd", "/does-not-exist", "--dry-run"],
    [...launchArgs, "--task-file", "/does-not-exist", "--dry-run"],
    [...launchArgs],
  ]) {
    const f = fakeHerdr(); f.deps.env = {};
    const r = await launch([...args, "--pane", "w1:p9"], f.deps);
    expect(r).toMatchObject({ ok: false, state: "failed", ran: [] });
    expect(f.calls).toEqual([]);
  }
});

test("launch dispatch cannot be intercepted by a --version option or task value", () => {
  for (const suffix of [["--version"], ["--task", "--version"]]) {
    const r = Bun.spawnSync(["bun", SCRIPT, "launch", ...launchArgs, ...suffix]);
    expect(r.exitCode).toBe(1);
    expect(r.stderr.toString()).toBe("");
    expect(JSON.parse(r.stdout.toString())).toMatchObject({ ok: false, state: "failed", ran: [] });
  }
});

test("terminal normalization handles CRLF, redraws, backspaces, and shell input questions", () => {
  for (const text of ["old output\r\n\x1b[32m❯\x1b[0m ", "Loading...\r❯         ", "❯x\b "])
    expect(shellPrompt(text)).toBe("ready");
  expect(shellPrompt("Loading...\r❯")).toBe("unrecognized"); // CR moves the cursor; it does not erase a line.
  expect(shellPrompt("❯x\b")).toBe("unrecognized");
  expect(promptSettled("Loading...\r❯         ", "❯")).toBe(true);
  for (const text of ["Continue [y/N]", "Continue (yes/no)", "Password:", "quote>", "heredoc>"])
    expect(shellPrompt(text)).toBe("question");
  expect(paneText({ text: "envelope", result: { text: "actual pane" } })).toBe("actual pane");
  expect(paneText(["hello", "❯"])).toBe("hello\n❯");
  expect(() => paneText({ error: { message: "failed" }, text: "stale pane" })).toThrow();
  expect(() => paneText({ text: "envelope", result: {} })).toThrow();
});

test("stable arbitrary shell text and partial input never authorize a launch", async () => {
  for (const text of ["Loading...", "Downloading plugins 45%", "❯ bun test", "Password:", "> "]) {
    const f = fakeHerdr({ reply: (a) => a[1] === "read" ? herdrOK({ text }) : undefined });
    const r = await launch([...launchArgs, "--pane", "w1:p9", "--timeout", "1000ms"], f.deps);
    expect(r.ok).toBe(false);
    expect(f.calls.some((a) => ["send-keys", "run", "start", "close"].includes(a[1]))).toBe(false);
  }
});

test("shell questions receive no keys without evidence that the shell is foreground", async () => {
  const f = fakeHerdr({ reply: (a) => a[1] === "process-info" ? shellInfo([]) : undefined });
  const r = await launch([...launchArgs, "--pane", "w1:p9", "--timeout", "1000ms"], f.deps);
  expect(r.ok).toBe(false);
  expect(f.calls.some((a) => ["send-keys", "start", "run"].includes(a[1]))).toBe(false);
});

test("a long shell startup respects --timeout instead of an unrelated 240-poll cap", async () => {
  let polls = 0;
  const f = fakeHerdr({ reply: (a) => a[1] === "process-info" && ++polls <= 245 ? shellInfo([{ pid: 2 }]) : undefined });
  const r = await launch([...launchArgs, "--timeout", "70000ms"], f.deps);
  expect(r).toMatchObject({ ok: true, state: "ready" });
  expect(f.deps.now()).toBeGreaterThan(60000);
});

test("worktree launch waits through unreadable shell processes, including the second poll", async () => {
  let polls = 0;
  const f = fakeHerdr({ reply: (a) => {
    if (a[0] === "worktree") return herdrOK({ root_pane: { pane_id: "w1:p2" }, worktree: { path: process.cwd() } });
    if (a[1] === "process-info" && [2, 3, 4].includes(++polls)) return herdrOK({ process_info: {} });
    if (a[1] === "start") expect(polls).toBe(6); // a fresh pair of settled, readable prompt observations
  } });
  expect(await launch([...launchArgs, "--worktree", "worker"], f.deps)).toMatchObject({ ok: true, state: "ready" });
  expect(f.calls.some((a) => a[1] === "start")).toBe(true);
});

test("unreadable shell processes wait until the launch deadline, say why, and authorize no typing", async () => {
  const f = fakeHerdr({ reply: (a) => a[1] === "process-info" ? herdrOK({ process_info: {} }) : undefined });
  const r = await launch([...launchArgs, "--timeout", "1000ms"], f.deps);
  expect(r).toMatchObject({ ok: false, state: "failed", error: expect.stringContaining("pane's processes could not be read") });
  expect(f.deps.now()).toBe(1000);
  expect(f.calls.some((a) => ["run", "send-text", "send-keys", "start", "prompt"].includes(a[1]))).toBe(false);
});

test("shell readiness still stops immediately when herdr is unreachable, refuses, or loses the pane", async () => {
  for (const code of ["server_not_running", "boom", "pane_not_found"]) {
    const f = fakeHerdr({ reply: (a) => a[1] === "process-info" ? herdrError(code) : undefined });
    const r = await launch([...launchArgs, "--timeout", "1000ms"], f.deps);
    expect(r).toMatchObject({ ok: false, state: "failed", error: expect.stringContaining(code === "server_not_running" ? "herdr_unreachable" : "herdr_refused") });
    expect(f.deps.now()).toBe(0);
    expect(f.calls.some((a) => ["run", "send-text", "send-keys", "start", "prompt"].includes(a[1]))).toBe(false);
  }
});

test("shell readiness reports its deadline when a herdr call consumes the remaining time", async () => {
  for (const unreadable of [false, true]) for (const op of ["read", "process-info"]) {
    let polls = 0;
    const f = fakeHerdr({ reply: async (a, ms) => {
      if (a[1] === op && polls >= 1 && f.deps.now() < 1000) { await f.deps.sleep(ms); return herdrError("timeout"); }
      if (a[1] === "process-info") { polls++; return unreadable ? herdrOK({ process_info: {} }) : shellInfo([{ pid: 2 }]); }
    } });
    const r = await launch([...launchArgs, "--timeout", "1000ms"], f.deps);
    expect(r.error).toBe(unreadable ? "The pane's processes could not be read before the shell readiness deadline" : "Launch readiness timeout");
    expect(f.deps.now()).toBe(1000);
    expect(f.calls.some((a) => ["run", "send-text", "send-keys", "start", "prompt"].includes(a[1]))).toBe(false);
  }
});

test("shell readiness starts no herdr read with less than 50 ms left, before either call", async () => {
  for (const unreadable of [false, true]) for (const op of ["read", "process-info"]) {
    let polls = 0, shortCalls = 0, advanced = false;
    const f = fakeHerdr({ reply: async (a, ms) => {
      if (["read", "process-info"].includes(a[1]) && ms < 50) shortCalls++;
      if (a[1] === "process-info") { polls++; return unreadable ? herdrOK({ process_info: {} }) : shellInfo([{ pid: 2 }]); }
      if (a[1] === "read" && polls === 1 && op === "process-info" && !advanced) { advanced = true; await f.deps.sleep(20); }
    } });
    const r = await launch([...launchArgs, "--timeout", op === "process-info" ? "310ms" : "280ms"], f.deps);
    expect(r.error).toBe(unreadable ? "The pane's processes could not be read before the shell readiness deadline" : "Launch readiness timeout");
    expect(shortCalls).toBe(0);
    expect(polls).toBe(1);
    expect(f.deps.now()).toBe(op === "process-info" ? 270 : 250);
  }
});

test("shell readiness preserves early herdr timeouts and non-timeout failures even at its deadline", async () => {
  for (const [code, elapsed] of [["timeout", 20], ["server_not_running", 1000], ["boom", 1000]]) {
    const f = fakeHerdr({ reply: async (a) => {
      if (a[1] === "process-info") { await f.deps.sleep(elapsed); return herdrError(code); }
    } });
    const r = await launch([...launchArgs, "--timeout", "1000ms"], f.deps);
    expect(r.error).toContain(code === "boom" ? "herdr_refused" : "herdr_unreachable");
    expect(f.deps.now()).toBe(elapsed);
  }
});

test("a prompt must settle again after an intervening foreground command", async () => {
  let polls = 0;
  const f = fakeHerdr({ reply: (a) => {
    if (a[1] === "read" && !f.calls.some((c) => c[1] === "start")) return herdrOK({ text: "❯" });
    if (a[1] === "process-info") return shellInfo(++polls === 2 ? [{ pid: 2 }] : undefined);
    if (a[1] === "start") { expect(polls).toBe(4); return herdrOK(); }
  } });
  expect((await launch(launchArgs, f.deps)).ok).toBe(true);
});

test("a fixed prompt line does not hide changing startup output above it", async () => {
  expect(promptSettled("Loading 2\n❯", "Loading 1\n❯")).toBe(false);
  let reads = 0, started = false;
  const f = fakeHerdr({ reply: (a) => {
    if (a[1] === "read" && !started) return herdrOK({ text: `Loading ${Math.min(++reads, 3)}\n❯` });
    if (a[1] === "start") { started = true; expect(reads).toBe(4); return herdrOK(); }
  } });
  expect((await launch(launchArgs, f.deps)).ok).toBe(true);
});

test("a question the user's shell asks at startup is not answered: its screen goes to the orchestrator with how to carry on", async () => {
  const f = fakeHerdr({ dotenv: true }), task = join(scratch("shell-question"), "task.md");
  writeFileSync(task, "Task");
  const r = await launch([...launchArgs, "--task-file", task], f.deps);
  expect(r).toMatchObject({ ok: false, state: "needs_input", screen: expect.stringContaining("Source it?") });
  expect(r.needs_input.why).toContain("asked a question");
  expect(instructions(r)).toContain("herdr pane send-keys w1:p2");
  expect(r.next.find((n) => n.kind === "run" && n.argv[1] === "launch").argv).toContain(task);
  expect(f.calls.some((a) => ["send-keys", "start", "prompt"].includes(a[1]))).toBe(false);
});

test("a pane adopted at a shell already in --cwd gets no cd: its directory hooks (a dotenv plugin) would ask again", async () => {
  const here = fakeHerdr();
  const r = await launch([...launchArgs, "--pane", "w1:p9", "--cwd", process.cwd()], here.deps);
  expect(r).toMatchObject({ ok: true, state: "ready" });
  expect(here.calls.some((a) => a[1] === "run")).toBe(false);
  const elsewhere = fakeHerdr();
  await launch([...launchArgs, "--pane", "w1:p9", "--cwd", SCRATCH], elsewhere.deps);
  expect(elsewhere.calls.some((a) => a[1] === "run" && a[3].includes("cd"))).toBe(true); // still moved when it is not there
});

test("an agent of another kind in a pane launch did not make is never offered for closing", async () => {
  let started = false;
  const f = fakeHerdr({ reply: (a) => { if (a[1] === "start") started = true; if (a[1] === "get" && started) return herdrOK({ agent: { agent: "codex", agent_status: "idle" } }); } });
  const passed = await launch([...launchArgs, "--pane", "w1:p9", "--cwd", process.cwd()], f.deps);
  expect(instructions(passed)).toContain("Leave that pane; choose another, or leave --pane off");
  started = false;
  const made = await launch(launchArgs, fakeHerdr({ reply: (a) => { if (a[1] === "start") started = true; if (a[1] === "get" && started) return herdrOK({ agent: { agent: "codex", agent_status: "idle" } }); } }).deps);
  expect(instructions(made)).toContain("Close the pane this launch made (herdr pane close w1:p2)");
});

test("--pane adopts only an idle agent of the kind asked for, in --cwd; anything else goes back with the screen", async () => {
  const here = process.cwd();
  // An adopted agent is not waited on, so the fake's own "ready" stage (set by a wait) never comes: the prompt is taken here.
  const taking = (reply) => (a) => (a[1] === "prompt" ? herdrOK({}) : reply(a));
  const occupying = (agent, extra = {}) => fakeHerdr({ reply: taking((a) => (a[1] === "get" && a[2] === "w1:p9" ? herdrOK({ agent: { agent: "claude", agent_status: "idle", interactive_ready: true, cwd: here, ...agent } }) : undefined)), ...extra });
  const args = [...launchArgs, "--pane", "w1:p9", "--cwd", here, "--task", "Task"];
  // The `next` of a launch that stopped at a startup question: the agent is running, idle, the question answered.
  const adopt = occupying({});
  const r = await launch(args, adopt.deps);
  expect(r).toMatchObject({ ok: true, state: "prompted", pane: "w1:p9" });
  expect(r.steps.map((st) => st.step)).toContain("adopt");
  expect(adopt.calls.some((a) => ["start", "run", "send-keys", "wait"].includes(a[1]))).toBe(false); // no shell, no second agent, no wait
  // Another kind, another folder, a working or a blocked agent are never sent the task.
  for (const [agent, why] of [[{ agent: "codex" }, "The pane runs codex, not claude"], [{ cwd: SCRATCH }, `works in ${SCRATCH}`],
    [{ agent_status: "working" }, "is working, not waiting for a task"], [{ agent_status: "blocked" }, "is waiting at a question"],
    [{ agent_status: "idle", interactive_ready: false }, "is idle but not ready for input, not waiting for a task"]]) {
    const f = occupying(agent);
    const x = await launch(args, f.deps);
    expect([why, x.state]).toEqual([why, "needs_input"]);
    expect(x.needs_input.why).toContain(why);
    expect(f.calls.some((a) => ["start", "prompt", "send-keys", "rename"].includes(a[1]))).toBe(false);
  }
  // A rename that fails is said, with the pane to address instead.
  const unnamed = fakeHerdr({ reply: taking((a) => (a[1] === "get" && a[2] === "w1:p9" ? herdrOK({ agent: { agent: "claude", agent_status: "idle", cwd: here } }) : a[1] === "rename" ? herdrError("name_taken") : undefined)) });
  const u = await launch(args, unnamed.deps);
  expect(u.state).toBe("prompted");
  expect(instructions(u)).toContain("Address this worker by its pane, w1:p9");
  // An existing Grok Build agent can be adopted by the grok subscription.
  const grok = fakeHerdr({ kind: "grok", reply: taking((a) => (a[1] === "get" && a[2] === "w1:p9" ? herdrOK({ agent: { agent: "grok", agent_status: "idle", cwd: here } }) : a[1] === "rename" ? herdrError("name_taken") : undefined)) });
  const c = await launch(["--subscription", "grok", "--name", "worker", "--model", "composer-2.5", "--pane", "w1:p9", "--cwd", here, "--task", "Task"], grok.deps);
  expect(c.state).toBe("prompted");
  expect(grok.calls.filter((a) => a[1] === "rename")).toHaveLength(1);
  expect(grok.calls.some((a) => a[1] === "start")).toBe(false);
});

// Seen 2026-10-05 (Codex, herdr rules 2026.10.01.1): the orchestrator answered Codex's folder trust and followed `next` at
// once. herdr's `agent get` still said blocked while `agent explain` already read idle (osc_title_idle), and launch
// reported a ready agent as "waiting at a question". herdr is replayed here by its lifecycle state alone: `gets` is
// what `agent get` says, in order (the last one repeats), `explains` what `agent explain` reads.
const codexTrust = "> You are in /private/tmp/work\n  Do you trust the contents of this directory?\n› 1. Yes, continue\n  2. No, quit";
const explained = (state, rule) => ({ ok: true, data: { agent: "codex", state, matched_rule: rule ? { id: rule } : null, manifest_version: "2026.10.01.1" } });
// `cost`: what each herdr command takes on the fake clock; `reads`: what a pane read answers, when not the screen.
const codexPane = (gets, explains, { cost = 0, reads } = {}) => {
  let prompted = false;
  const next = (list) => (list.length > 1 ? list.shift() : list[0]);
  const f = fakeHerdr({ kind: "codex", reply: async (a) => {
    if (cost) await f.deps.sleep(cost);
    if (a[1] === "prompt") { prompted = true; return herdrOK({}); }
    if (a[0] === "agent" && a[1] === "get" && a[2] === "w1:p2") { const s = prompted ? "working" : next(gets); return herdrOK({ agent: { agent: "codex", agent_status: s, cwd: process.cwd(), interactive_ready: s === "idle" } }); }
    if (a[1] === "explain") return next(explains);
    if (a[1] === "read" && reads) return reads;
  } });
  return f;
};
const adoptArgs = ["--subscription", "codex", "--name", "review", "--model", "gpt-6.1-sol", "--task", "Task", "--pane", "w1:p2", "--cwd", process.cwd()];

test("the `next` of a startup question adopts the agent at once when herdr's live reading is idle, and never waits on it", async () => {
  const dir = scratch("adopt-ready"), task = join(dir, "task.md");
  writeFileSync(task, "Review the parser for hidden state.\n");
  const codex = ["--subscription", "codex", "--name", "review", "--model", "gpt-6.1-sol", "--effort", "high", "--task-file", task];
  // 1. The first launch stops at the trust question: herdr reads it blocked, by trust_directory.
  const first = fakeHerdr({ kind: "codex", trust: codexTrust, notReady: true, reply: (a) => (a[1] === "explain" ? explained("blocked", "trust_directory") : undefined) });
  const stopped = await launch(codex, first.deps);
  expect(stopped).toMatchObject({ state: "needs_input", needs_input: { herdr: { state: "blocked", rule: "trust_directory" } } });
  expect(stopped.needs_input.note).toContain("trusting the worker's folder for this run only"); // the question it asks is not that one
  // 2. The orchestrator answers it (herdr pane send-keys w1:p2 enter) and follows `next` at once: herdr's state still says
  // blocked, its explain (the live reading) says idle. The block is stale: the agent is adopted as idle.
  // The follow-up carries exact argv, independent of path quoting on each platform.
  const resume = stopped.next.find((n) => n.kind === "run" && n.argv[1] === "launch");
  expect(resume.argv.slice(0, codex.length + 2)).toEqual(["routr", "launch", ...codex]);
  expect(resume.argv.slice(-4)).toEqual(["--pane", "w1:p2", "--cwd", process.cwd()]);
  const again = [...codex, "--pane", "w1:p2", "--cwd", process.cwd()];
  for (const reads of ["idle", "done"]) {
    const stale = codexPane(["blocked"], [explained(reads, `osc_title_${reads}`)]);
    const r = await launch(again, stale.deps);
    expect(r).toMatchObject({ ok: true, state: "prompted", pane: "w1:p2" });
    expect(r.steps.map((s) => s.step)).toEqual(["explain", "adopt", "prompt"]);
    expect(stale.calls.filter((a) => a[0] === "agent" && a[1] === "get")).toHaveLength(2); // the one reading, and the prompt's outcome
    expect(stale.calls.some((a) => ["wait", "start", "run", "send-keys"].includes(a[1]))).toBe(false); // nothing waited on, no key pressed
  }
  // herdr reads it idle outright: no explain, no wait.
  const idle = codexPane(["idle"], [explained("blocked", "trust_directory")]);
  const i = await launch(again, idle.deps);
  expect(i.steps.map((s) => s.step)).toEqual(["adopt", "prompt"]);
  expect(idle.calls.some((a) => ["explain", "wait"].includes(a[1]))).toBe(false);
  // Still blocked by both readings: the question goes back, with herdr's rule, and nothing is sent.
  const blocked = codexPane(["blocked"], [explained("blocked", "trust_directory")]);
  const b = await launch(again, blocked.deps);
  expect(b).toMatchObject({ state: "needs_input", needs_input: { herdr: { state: "blocked", rule: "trust_directory", rules: "2026.10.01.1" } } });
  expect(b.needs_input.why).toContain("herdr reads it as trust_directory");
  expect(blocked.calls.some((a) => ["prompt", "send-keys", "rename", "wait"].includes(a[1]))).toBe(false);
});

// From the verification of d47051e: an adopted agent's rename ran before the task with all of --timeout, and one that
// hung left no time to submit it (failed, nothing sent). The rename now follows the submission, on its own allowance.
test("an adopted agent's rename that hangs costs only the name: the task is sent first", async () => {
  const f = fakeHerdr({ kind: "codex", reply: async (a, ms) => {
    if (a[1] === "rename") { await f.deps.sleep(ms); return herdrError("timeout"); } // uses everything it is given
    if (a[1] === "prompt") return herdrOK({});
    if (a[1] === "get" && a[2] === "w1:p2") return herdrOK({ agent: { agent: "codex", agent_status: "idle", interactive_ready: true, cwd: process.cwd() } });
  } });
  const r = await launch([...adoptArgs, "--timeout", "5000ms"], f.deps);
  expect(r).toMatchObject({ ok: true, state: "prompted" });
  expect(r.warnings.join(" ")).toContain("Could not rename the adopted agent to review");
  expect(instructions(r)).toContain("Address this worker by its pane, w1:p2");
  const order = f.calls.map((a) => a[1]);
  expect(order.filter((c) => c === "prompt")).toHaveLength(1);
  expect(order.indexOf("rename")).toBeGreaterThan(order.indexOf("prompt"));
});

// Waiting on an agent launch did not start (unknown, or working, to idle) could hand a busy worker a second
// task, since one wait can see it work and finish. An adopted agent is decided from one reading.
test("an adopted agent that herdr does not read idle is refused from one reading, never waited on", async () => {
  for (const [gets, explains, state] of [[["unknown", "idle"], [explained("idle")], "unknown"], [["working", "idle"], [explained("idle")], "working"],
    [["blocked", "idle"], [explained("working", "osc_title_working")], "working"], [["blocked", "idle"], [explained("unknown")], "unknown"]]) {
    const f = codexPane(gets, explains);
    const r = await launch(adoptArgs, f.deps);
    expect([gets[0], state, r.state]).toEqual([gets[0], state, "needs_input"]);
    expect(r.needs_input.why).toContain(`is ${state === "unknown" ? "in a state routr does not know" : state}, not waiting for a task`);
    expect(instructions(r)).toContain("herdr agent wait w1:p2 --until idle");
    expect(f.calls.some((a) => ["wait", "prompt", "send-keys", "rename"].includes(a[1]))).toBe(false);
  }
  // The screen is extra: a read that fails or runs out of time leaves it out, and the refusal stands.
  const slow = codexPane(["working"], [explained("idle")], { reads: herdrError("timeout") });
  const s = await launch(adoptArgs, slow.deps);
  expect(s).toMatchObject({ state: "needs_input", screen: null });
  expect(s.needs_input.why).toContain("is working, not waiting for a task");
});

// An agent launch started itself has no task yet, so its start is waited through: a stale block (get blocked,
// explain idle) is not a question, and if the two readings still disagree when the time runs out, wherever it
// runs out (inside a call, with each command taking time), the block is reported, not a timeout.
test("for an agent launch started, a stale block is waited through, and a disagreement at the deadline is needs_input", async () => {
  const codex = ["--subscription", "codex", "--name", "review", "--model", "gpt-6.1-sol", "--task", "Task"];
  for (const gets of [["blocked", "idle"], ["working", "working", "idle"]]) {
    const f = codexPane(gets, [explained("idle", "osc_title_idle")]);
    const r = await launch(codex, f.deps);
    expect(r).toMatchObject({ state: "prompted" });
    expect(r.steps.map((s) => s.step)).toEqual(["split", "shell_ready", "start", "ready", "prompt"]);
  }
  // Long enough for the start (about ten commands) to finish at the highest cost; the loop's end then falls anywhere.
  for (const cost of [0, 100, 170, 333]) for (const timeout of [6000, 6200, 6333, 7111]) {
    const f = codexPane(["blocked"], [explained("idle", "osc_title_idle")], { cost });
    const r = await launch([...codex, "--timeout", `${timeout}ms`], f.deps);
    expect([cost, timeout, r.state]).toEqual([cost, timeout, "needs_input"]);
    expect(r.needs_input.herdr).toEqual({ state: "blocked", explained: "idle", rules: "2026.10.01.1" });
    expect(r.needs_input.why).toContain("its rules read the screen as idle by osc_title_idle");
    expect(f.calls.some((a) => a[1] === "prompt")).toBe(false);
  }
  // A timeout with no disagreement as the last reading is still a timeout.
  const slow = codexPane(["blocked", "unknown"], [explained("idle", "osc_title_idle")], { cost: 100 });
  const late = await launch([...codex, "--timeout", "6200ms"], slow.deps);
  expect(late).toMatchObject({ state: "failed" });
  expect(slow.calls.some((a) => a[1] === "explain")).toBe(true); // it did see the disagreement, then herdr moved on
  expect(late.steps.at(-1).detail).toContain("Launch readiness timeout");
});

// The saved disagreement (get blocked, explain idle) was cleared only when an agent was read, so an agent that
// then vanished left it standing, and the deadline reported a block nobody saw any more as needs_input.
test("an agent that vanishes after a stale block lets the readiness timeout fail, not report the old block", async () => {
  const codex = ["--subscription", "codex", "--name", "review", "--model", "gpt-6.1-sol", "--task", "Task", "--timeout", "6000ms"];
  let gets = 0;
  const f = fakeHerdr({ kind: "codex", reply: async (a) => {
    if (a[0] === "agent" && a[1] === "get" && a[2] === "w1:p2") return ++gets === 1 ? herdrOK({ agent: { agent: "codex", agent_status: "blocked", cwd: process.cwd() } }) : herdrError("agent_not_found");
    if (a[1] === "explain") return explained("idle", "osc_title_idle");
  } });
  const r = await launch(codex, f.deps);
  expect(f.calls.some((a) => a[1] === "explain")).toBe(true); // the disagreement was seen
  expect(r).toMatchObject({ state: "failed" });
  expect(r.steps.at(-1).detail).toContain("Launch readiness timeout");
});

// An adopted agent was renamed after its task even when the outcome read found another agent in the pane (or
// none), so the name could go to someone else's agent. The rename now needs the identity confirmed.
test("an adopted agent is not renamed when the outcome read cannot confirm it is the agent prompted", async () => {
  for (const after of [herdrOK({ agent: { agent: "claude", agent_status: "working", cwd: process.cwd() } }), herdrOK({})]) {
    let prompted = false;
    const f = fakeHerdr({ kind: "codex", reply: async (a) => {
      if (a[1] === "prompt") { prompted = true; return herdrOK({}); }
      if (a[1] === "get" && a[2] === "w1:p2") return prompted ? after : herdrOK({ agent: { agent: "codex", agent_status: "idle", interactive_ready: true, cwd: process.cwd() } });
    } });
    const r = await launch(adoptArgs, f.deps);
    expect(r).toMatchObject({ state: "needs_input" });
    expect(r.needs_input.why).toContain("Cannot confirm the prompted agent's identity");
    expect(f.calls.filter((a) => a[1] === "prompt")).toHaveLength(1);
    expect(f.calls.some((a) => a[1] === "rename")).toBe(false);
  }
});

test("a settled shell in the wrong directory is reported rather than started", async () => {
  const f = fakeHerdr({ reply: (a) => a[1] === "process-info" ? shellInfo([{ pid: 1, cwd: "/" }]) : undefined });
  const r = await launch(launchArgs, f.deps);
  expect(r).toMatchObject({ ok: false, state: "needs_input" });
  expect(r.needs_input.why).toContain("wrong directory");
  expect(f.calls.some((a) => a[1] === "start")).toBe(false);
});

// Kiro at its prompt, once the person has answered its questions at startup (docs/harnesses.md).
const kiroReady = (model) => `────────\nkiro_default · ${model ? `${model} · ` : ""}◔ 1%        /private/tmp/work\n›  ask a question or describe a task ↵`;

function fakeKiro({ model = "glm-5", shown = model } = {}) {
  const f = fakeHerdr({ kind: "kiro", reply: (a) => {
    if (a[1] === "read" && f.calls.some((c) => c[1] === "start")) return herdrOK({ text: kiroReady(shown) });
  } });
  return f;
}

test("Kiro in a pane starts on V2, whose questions herdr's rules read: V3 read as ready, and launch's Enter answered its folder trust", async () => {
  const f = fakeKiro(), r = await launch(["--subscription", "kiro", "--name", "worker", "--model", "glm-5", "--task", "Task"], { ...f.deps, models: async () => ["glm-5"] });
  const start = f.calls.find((c) => c[1] === "start"), argv = start.slice(start.indexOf("--") + 1);
  expect(argv).toEqual(["--v2", "chat", "--trust-tools=*", "--model", "glm-5"]);
  expect(r.start.argv).toEqual(argv);
  for (const flag of ["--v3", "--trust-all-tools", "--trust-workspace"]) expect(argv).not.toContain(flag);
});

test("Kiro: a model id it does not list is refused before any pane, from its own list, not its screen", async () => {
  const f = fakeKiro();
  const listed = { ...f.deps, models: async () => ["auto", "glm-5"] };
  const r = await launch(["--subscription", "kiro", "--name", "worker", "--model", "not-a-model", "--task", "Task"], listed);
  expect(r).toMatchObject({ ok: false, state: "failed" });
  expect(r.steps.at(-1).detail).toContain("does not list --model not-a-model");
  expect(r.steps.at(-1).detail).toContain("kiro-cli chat --list-models");
  expect(f.calls).toHaveLength(0); // no pane, no worktree
  const ok = await launch(["--subscription", "kiro", "--name", "worker", "--model", "glm-5", "--task", "Task"], { ...fakeKiro().deps, models: async () => ["auto", "glm-5"] });
  expect(ok).toMatchObject({ ok: true, state: "prompted" });
  // A list that cannot be read is said, never passed over in silence.
  const unread = await launch(["--subscription", "kiro", "--name", "worker", "--model", "glm-5", "--task", "Task"], { ...fakeKiro().deps, models: async () => null });
  expect(unread.unavailable).toContainEqual(expect.objectContaining({ part: "model list", subscription: "kiro" }));
});

test("fatal start, wait, and inspection errors cannot be masked by UI or polled forever", async () => {
  for (const op of ["start", "wait", "get"]) {
    const f = fakeHerdr({ reply: (a) => {
      if (a[1] === op) return herdrError("invalid_request");
      if (op === "start" && a[1] === "read" && f.calls.some((c) => c[1] === "start")) return herdrOK({ text: claudeTrust });
    } });
    const r = await launch(launchArgs, f.deps);
    expect(r).toMatchObject({ ok: false, state: "failed" });
    expect(f.calls.filter((a) => a[0] === "agent" && a[1] === op)).toHaveLength(1);
    expect(f.calls.some((a) => a[1] === "prompt" || (a[1] === "send-keys" && a[3] !== "n"))).toBe(false);
    expect(r.ran.length).toBe(f.calls.length); // Includes the diagnostic read.
  }
});

test("explicitly false interactive readiness cannot authorize prompt submission", async () => {
  const f = fakeHerdr({ reply: (a) => a[1] === "get" ? herdrOK({ agent: { agent: "claude", agent_status: "idle", interactive_ready: false } }) : undefined });
  const r = await launch([...launchArgs, "--timeout", "1000ms", "--task", "Task"], f.deps);
  expect(r.ok).toBe(false);
  expect(f.calls.some((a) => a[1] === "prompt")).toBe(false);
});

test("prompt results distinguish blocked, unknown, wrong-agent, refusal, and observed work", async () => {
  for (const { status, response, kind = "claude", expected } of [
    { status: "blocked", response: herdrOK(), expected: "needs_input" },
    { status: "blocked", response: herdrError("agent_blocked"), expected: "needs_input" },
    { status: "unknown", response: herdrOK(), expected: "needs_input" },
    { status: "working", response: herdrError("agent_prompt_stalled"), expected: "prompted" }, // it started after all
    { status: "working", response: herdrError("timeout"), expected: "prompted" },
    { status: "idle", response: herdrError("timeout"), expected: "needs_input" },
    { status: "done", response: herdrOK(), expected: "prompted" },
    { status: "working", response: herdrOK(), kind: "codex", expected: "needs_input" },
  ]) {
    let submitted = false;
    const f = fakeHerdr({ reply: (a) => {
      if (a[1] === "prompt") { submitted = true; return response; }
      // As herdr: a wait for working or blocked answers OK only once the agent reaches one of them.
      if (a[1] === "wait" && submitted) return ["working", "blocked"].includes(status) ? herdrOK({}) : herdrError("timeout");
      if (a[1] === "get" && submitted) return herdrOK({ agent: { agent: kind, agent_status: status } });
    } });
    const r = await launch([...launchArgs, "--task", "Task"], f.deps);
    expect(r.state).toBe(expected);
    expect(r.ok).toBe(expected === "prompted");
    expect(f.calls.filter((a) => a[1] === "prompt")).toHaveLength(1);
    // herdr refusing to type into an agent at a question is certain: nothing was sent, and launch says so, with the
    // step that carries the launch on, never that a task may be there.
    if (response.data.error?.code === "agent_blocked") {
      expect(r.needs_input.why).toBe("Claude Code was waiting at a question, so herdr typed nothing: the task was not sent.");
      expect(JSON.stringify(r.warnings)).not.toContain("may have been submitted");
      expect(instructions(r)).toContain("routr launch");
      expect(r.steps.some((s) => s.step === "prompt")).toBe(false);
    } else if (expected !== "prompted") expect(instructions(r)).toContain("before retrying");
  }
});

test("prompt waits request activity and reserve deadline budget for the status read", async () => {
  let submitted = false;
  const f = fakeHerdr({ reply: async (a, ms) => {
    if (a[1] === "prompt") {
      submitted = true;
      expect(a.slice(4, -2)).toEqual(["--wait", "--until", "working", "--until", "idle", "--until", "done", "--until", "blocked"]);
      expect(ms).toBeLessThanOrEqual(4000 - f.deps.now());
      expect(Number(a.at(-1))).toBeLessThan(ms);
      await f.deps.sleep(ms);
      return herdrError("timeout");
    }
    if (a[1] === "get" && submitted) return herdrOK({ agent: { agent: "claude", agent_status: "working" } });
    expect(ms).toBeGreaterThan(0);
  } });
  const r = await launch([...launchArgs, "--timeout", "4000ms", "--task", "Task"], f.deps);
  expect(r).toMatchObject({ ok: true, state: "prompted" });
  expect(f.deps.now()).toBeLessThan(4000);
});

test("transport failures after prompt submission return JSON and warn against retrying", async () => {
  for (const failed of ["prompt", "get"]) {
    let submitted = false;
    const f = fakeHerdr({ reply: (a) => {
      if (a[1] === "prompt") submitted = true;
      if (submitted && a[1] === failed) throw new Error("connection lost");
    } });
    const r = await launch([...launchArgs, "--task", "Task"], f.deps);
    expect(r).toMatchObject({ ok: false, state: "failed" });
    expect(r.warnings.join(" ")).toContain("Prompt may have been submitted");
    expect(f.calls.filter((a) => a[1] === "prompt")).toHaveLength(1);
  }
});

test("deadline boundaries and large safe timeouts never pass zero or negative durations", async () => {
  for (const timeout of ["1ms", "9007199254740991ms"]) {
    const f = fakeHerdr({ reply: (_a, ms) => { expect(Number.isSafeInteger(ms) && ms > 0).toBe(true); } });
    const clock = f.deps.now;
    f.deps.now = () => Number.MAX_SAFE_INTEGER - 100 + clock();
    const r = await launch([...launchArgs, "--timeout", timeout], f.deps);
    expect(r.state).toBe(timeout === "1ms" ? "failed" : "ready");
    if (timeout === "1ms") expect(r.error).toBe("Launch readiness timeout"); // it reached the deadline, not the flag's own refusal
  }
  const refused = await launch([...launchArgs, "--timeout", "110"], fakeHerdr().deps);
  expect(refused).toMatchObject({ state: "failed", error: "--timeout needs its unit: write 110s for 110 seconds, or 110ms for milliseconds" });
  expect((await launch([...launchArgs, "--timeout", "120000"], fakeHerdr().deps)).error).toBe("--timeout needs its unit: write 120000s for 120000 seconds, or 120000ms for milliseconds");
  expect((await launch([...launchArgs, "--timeout", "0"], fakeHerdr().deps)).error).toBe("--timeout must be more than 0");
});

test("failure before start closes only newly created panes and reports cleanup failure", async () => {
  for (const adopted of [false, true]) for (const closeOK of [false, true]) {
    const f = fakeHerdr({ reply: (a) => {
      if (a[1] === "process-info") throw new Error("inspection failed");
      if (a[1] === "close") return closeOK ? herdrOK() : herdrError("close_failed");
    } });
    const r = await launch([...launchArgs, ...(adopted ? ["--pane", "w1:p9"] : [])], f.deps);
    expect(r.ok).toBe(false);
    expect(f.calls.filter((a) => a[1] === "close")).toHaveLength(adopted ? 0 : 1);
    if (!adopted) {
      expect(r.steps.find((s) => s.step === "cleanup_pane").ok).toBe(closeOK);
      expect(r.warnings.join(" ").includes("left alive")).toBe(!closeOK);
    }
  }
});

test("a grok pane launch asks herdr to start Grok Build and accepts the grok agent it reports", async () => {
  const f = fakeHerdr({ kind: "grok" });
  const args = ["--subscription", "grok", "--name", "worker", "--model", "fixture-model", "--task", "Task"];
  const dry = await launch([...args, "--dry-run"], f.deps);
  expect(dry.would_run.find((line) => line.includes("agent start"))).toContain("--kind grok");
  const r = await launch(args, f.deps);
  expect(r).toMatchObject({ ok: true, state: "prompted", start: { executable: "grok", env: {} } });
  const start = f.calls.find((a) => a[1] === "start");
  expect(start).toEqual(["agent", "start", "worker", "--kind", "grok", "--pane", r.pane, "--timeout", expect.any(String), "--", ...r.start.argv]);
  expect(f.calls.filter((a) => a[1] === "prompt")).toHaveLength(1);
  expect(f.calls.some((a) => ["run", "rename"].includes(a[1]))).toBe(false);
});

const unixOnly = test.skipIf(process.platform === "win32");

test("dry-run plans include geometry and shell checks, and skip geometry for explicit direction", async () => {
  const r = await launch([...launchArgs, "--dry-run"]);
  expect(r.would_run.some((s) => s.includes("pane current --current"))).toBe(true);
  expect(r.would_run.some((s) => s.includes("pane process-info --pane"))).toBe(true);
  const explicit = await launch([...launchArgs, "--direction", "down", "--dry-run"]);
  expect(explicit.would_run.some((s) => /pane (current|layout)/.test(s))).toBe(false);
});

unixOnly("transport timeouts return a timeout code, even if the subprocess printed JSON", async () => {
  const root = scratch("herdr-stub");
  try {
    const executable = join(root, "herdr");
    writeFileSync(executable, '#!/bin/sh\nprintf \'{"result":{}}\'\nexec sleep 30\n'); chmodSync(executable, 0o755);
    const modulePath = new URL("../../src/platform/herdr.ts", import.meta.url).href;
    const result = Bun.spawnSync(["bun", "-e", `import { runHerdr } from ${JSON.stringify(modulePath)}; console.log(JSON.stringify(await runHerdr([], 50)));`],
      { env: { ...process.env, PATH: `${root}:${process.env.PATH}` } });
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout.toString())).toMatchObject({ ok: false, data: { error: { code: "timeout" } } });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// RunHerdr answered only on `close`, so a client that held its pipes after the kill (on Windows herdr behind
// cmd.exe, where the kill reaches cmd.exe alone) kept the call pending past its timeout. The timeout now
// answers by itself; only the child is killed (never its tree: it may have started the user's herdr server).
test("a herdr call answers at its timeout even when the killed client never closes its pipes", async () => {
  const child = new EventEmitter(), pipe = () => Object.assign(new EventEmitter(), { destroyed: false, destroy() { this.destroyed = true; } });
  Object.assign(child, { stdout: pipe(), stderr: pipe(), signals: [], unrefd: false, kill(sig) { child.signals.push(sig); }, unref() { child.unrefd = true; } });
  const seen = [];
  const call = runHerdr(["agent", "get", "w1:p2"], 50, { via: (...a) => { seen.push(a); child.stdout.emit("data", '{"result":{}}'); return child; } });
  const r = await Promise.race([call, Bun.sleep(1000).then(() => "still pending")]);
  expect(r).toMatchObject({ ok: false, code: "herdr_unreachable", data: { error: { code: "timeout" } } });
  expect(seen.map(([cmd]) => cmd)).toEqual(["herdr"]);
  expect([child.signals, child.stdout.destroyed, child.stderr.destroyed, child.unrefd]).toEqual([["SIGKILL"], true, true, true]);
  child.emit("close", 0); // a late close changes nothing
  expect(await call).toMatchObject({ ok: false, data: { error: { code: "timeout" } } });
});

// herdr 0.9.5 types into a pane and answers nothing (exit 0, empty stdout): through the transport as the CLI gives it.
test("through the transport, typing into a pane succeeds on exit 0 with no output; a failed exit, older JSON and other commands are as before", async () => {
  const child = (out, err, code) => (...a) => {
    const c = new EventEmitter(), pipe = () => Object.assign(new EventEmitter(), { destroy() {} });
    Object.assign(c, { stdout: pipe(), stderr: pipe(), kill() {}, unref() {} });
    setTimeout(() => { if (out) c.stdout.emit("data", out); if (err) c.stderr.emit("data", err); c.emit("close", code); }, 5);
    return c;
  };
  const call = (args, out, err, code) => runHerdr(args, 1000, { via: child(out, err, code) });
  {
    const a = ["pane", "run", "w1:p1", "echo hi"];
    expect([a.join(" "), await call(a, "", "", 0)]).toEqual([a.join(" "), { ok: true, data: { result: {} } }]);
    expect([a.join(" "), await call(a, '{"id":"cli:pane:run","result":{}}', "", 0)]).toEqual([a.join(" "), { ok: true, data: { result: {} } }]);
    expect([a.join(" "), (await call(a, "", "error: no such pane", 1)).ok]).toEqual([a.join(" "), false]);
  }
  expect((await call(["pane", "split", "w1:p1"], "", "", 0)).code).toBe("herdr_unreachable");
});

test("launch --copy is repeatable, needs --worktree, and refuses paths outside the repository", async () => {
  const { parseLaunchArgs } = await import("../contract.mjs");
  const base = ["--subscription", "codex", "--name", "w", "--model", "m"];
  expect(parseLaunchArgs([...base, "--worktree", "b", "--copy", ".env.test", "--copy", "fixtures"]).copy).toEqual([".env.test", "fixtures"]);
  expect(() => parseLaunchArgs([...base, "--copy", "x"])).toThrow("--worktree");
  expect(() => parseLaunchArgs([...base, "--worktree", "b", "--copy", "../secrets"])).toThrow("inside the repository");
  expect(() => parseLaunchArgs([...base, "--worktree", "b", "--copy", "/etc/passwd"])).toThrow("inside the repository");
});

test("launch --base starts the worktree's branch at that commit, and every launch says how to clean it up", async () => {
  const base = ["--subscription", "codex", "--name", "w", "--model", "m"];
  expect(parseLaunchArgs([...base, "--worktree", "review-x", "--base", "main~2"]).base).toBe("main~2");
  expect(() => parseLaunchArgs([...base, "--base", "main"])).toThrow("goes with --worktree");
  for (const bad of ["--upload-pack=x", "-x", "a..b", "a b", "main:x", "HEAD^@", "HEAD^-1", "HEAD^!"]) expect(() => parseLaunchArgs([...base, "--worktree", "b", "--base", bad])).toThrow();
  const plan = await launch([...base, "--cwd", process.cwd(), "--worktree", "stacked", "--base", "feat/one", "--dry-run"], { run: () => { throw new Error("Dry run called Herdr"); } });
  expect(plan.would_run[0]).toBe(displayCommand(["herdr", "worktree", "create", "--cwd", process.cwd(), "--branch", "stacked", "--base", "feat/one", "--no-focus"]));
  // A worktree launch: herdr gets --base as given, and the result names the one command that finishes the worker, by
  // its name, as for every worker: its record says where its worktree and its pane are.
  const f = fakeHerdr({ reply: (a) => a[0] === "worktree" ? herdrOK({ root_pane: { pane_id: "w5:p1" }, worktree: { path: process.cwd() }, workspace: { workspace_id: "w5" } }) : undefined });
  const r = await launch([...launchArgs, "--cwd", "/", "--worktree", "stacked", "--base", "feat/one"], f.deps);
  expect(f.calls[0]).toEqual(["worktree", "create", "--cwd", resolve("/"), "--branch", "stacked", "--base", "feat/one", "--no-focus"]);
  expect(cleanupStep(r)?.argv).toEqual(["routr", "cleanup", "--worker", "worker"]);
  expect(r).toMatchObject({ ok: true, pane: "w1:p2", worktree: { branch: "stacked", base: "feat/one", path: process.cwd(), workspace: "w5" }, worker: { name: "worker", backend: "pane", pane: "w1:p2" } });
  // A split pane's worker is finished the same way.
  expect(cleanupStep(await launch(launchArgs, fakeHerdr().deps))?.command).toBe("routr cleanup --worker worker");
  const kept = await launch([...launchArgs, "--task", "Task"], fakeHerdr({ reply: (a) => a[1] === "start" ? herdrError("boom") : undefined }).deps);
  expect(kept).toMatchObject({ state: "failed" });
  expect(kept.next.some((n) => n.template?.startsWith("routr record "))).toBe(true);
  expect(cleanupStep(kept)?.command).toBe("routr cleanup --worker worker"); // a start was tried: the pane stays, and is the worker's
  const closed = await launch(launchArgs, fakeHerdr({ reply: (a) => a[1] === "process-info" ? herdrError("boom") : undefined }).deps);
  expect(closed.steps.map((s) => s.step)).toContain("cleanup_pane"); expect(cleanupStep(closed)).toBeUndefined(); // closed by launch
});

test("Windows shell prompts count as ready; a bare continuation prompt still does not", () => {
  for (const text of ["PS C:\\Users\\chris>", "PS C:\\Users\\chris\\AppData\\Local\\Temp\\routr-wintest> ", "C:\\Users\\chris>", "Windows PowerShell\nCopyright (C) Microsoft\n\nPS D:\\work\\my repo>"])
    expect(shellPrompt(text)).toBe("ready");
  expect(shellPrompt("> ")).toBe("question");
  expect(shellPrompt(">> ")).not.toBe("ready");
  expect(shellPrompt("Do you want to continue? C:\\temp>no")).not.toBe("ready");
});

test("launch never puts the brief in its result: not in the command log, not in a dry run", async () => {
  const { launch } = await import("../contract.mjs");
  const secret = "REFACTOR-THE-PAYMENTS-LEDGER-7731";
  const r = await launch(["--subscription", "codex", "--name", "w", "--cwd", process.cwd(), "--worktree", "b", "--model", "m", "--task", `Do this: ${secret}`, "--dry-run"]);
  expect(r.prompt_chars).toBeGreaterThan(secret.length);
  expect(JSON.stringify(r)).not.toContain(secret);
  expect(r.would_run.join("\n")).toContain("<prompt: ");
});

test("launch uses the pane shell's syntax for changing folders", async () => {
  const { SHELLS, shellFamily } = await import("../../src/platform/herdr.ts");
  expect(["zsh", "bash", "fish", undefined].map(shellFamily)).toEqual(["posix", "posix", "posix", "posix"]);
  expect(["powershell.exe", "pwsh", "cmd.exe", "CMD"].map(shellFamily)).toEqual(["powershell", "powershell", "cmd", "cmd"]);
  expect(SHELLS.cmd.cd("C:\\a b")).toBe('cd /d "C:\\a b"');
  expect(SHELLS.posix.cd("/a b")).toBe("cd -- '/a b'");
});

const QUOTED_PATHS = ["C:\\it's here", ...[..."\u2018\u2019\u201A\u201B"].map((q) => `C:\\Users\\Chris${q}s`),
  "C:\\it's Chris\u2019s", "C:\\''\u2018\u2019 end'", "C:\\plain"];

test("a folder path typed into PowerShell reaches it exactly: ' and the four smart quotes are doubled", async () => {
  const { SHELLS } = await import("../../src/platform/herdr.ts");
  const ps = SHELLS.powershell;
  expect(ps.cd("C:\\it's here")).toBe("Set-Location -LiteralPath 'C:\\it''s here'");
  for (const q of "\u2018\u2019\u201A\u201B") expect(ps.cd(`C:\\Chris${q}s`)).toBe(`Set-Location -LiteralPath 'C:\\Chris${q}${q}s'`);
  expect(ps.cd("C:\\it's Chris\u2019s")).toBe("Set-Location -LiteralPath 'C:\\it''s Chris\u2019\u2019s'");

});

// PowerShell's own parser, where installed, parses the pane's folder and account commands without running them.
const PWSH = Bun.which("pwsh");
const PARSE_TYPED = `$ErrorActionPreference = 'Stop'
function Parse($text) { $e = $null; $ast = [System.Management.Automation.Language.Parser]::ParseInput($text, [ref]$null, [ref]$e); if ($e.Count) { throw $e[0].Message }; $ast }
function PathOf($ast, $name) {
  $c = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq $name }, $true)
  $el = $c.CommandElements
  for ($i = 0; $i -lt $el.Count; $i++) { if ($el[$i] -is [System.Management.Automation.Language.CommandParameterAst] -and $el[$i].ParameterName -eq 'LiteralPath') { return $el[$i + 1].Value } }
}
$variable = (Parse $env:ROUTR_TYPED_ENV).Find({ param($n) $n -is [System.Management.Automation.Language.AssignmentStatementAst] }, $true)
[pscustomobject]@{ cd = (PathOf (Parse $env:ROUTR_TYPED_CD) 'Set-Location'); env = $variable.Right.Expression.Value } | ConvertTo-Json -Compress -EscapeHandling EscapeNonAscii`;

test.skipIf(!PWSH)("PowerShell itself parses each typed line back to the exact folder path", async () => {
  const { SHELLS } = await import("../../src/platform/herdr.ts");
  for (const path of QUOTED_PATHS) {
    const r = Bun.spawnSync([PWSH, "-NoProfile", "-NonInteractive", "-Command", PARSE_TYPED],
      { env: { ...process.env, ROUTR_TYPED_CD: SHELLS.powershell.cd(path), ROUTR_TYPED_ENV: SHELLS.powershell.set("CLAUDE_CONFIG_DIR", path) } });
    expect(r.stderr.toString()).toBe("");
    expect(JSON.parse(r.stdout.toString())).toEqual({ cd: path, env: path });
  }
}, 60000);

test("a folder path with % or ! is never typed into cmd: it would expand even inside quotes", async () => {
  const { CMD_PATH, SHELLS } = await import("../../src/platform/herdr.ts");
  expect(CMD_PATH).toBe("A cmd shell expands % and ! in a folder path even inside quotes, so routr will not type this one into it. Use a folder whose path has neither, or a pane running PowerShell.");
  for (const path of ["C:\\100%", "C:\\%PATH%", "C:\\hi!", "C:\\!x!"]) {
    expect(() => SHELLS.cmd.cd(path)).toThrow(CMD_PATH);
  }
  expect(SHELLS.cmd.cd("C:\\it's ^&")).toBe('cd /d "C:\\it\'s ^&"');
});

test("launch refuses a cmd pane before typing anything when a folder it would type there holds % or !", async () => {
  const { CMD_PATH } = await import("../../src/platform/herdr.ts");
  const cmdShell = (cwd) => (a) => a[1] === "process-info" ? herdrOK({ process_info: { shell_pid: 1, foreground_processes: [{ pid: 1, name: "cmd.exe", cwd }] } }) : undefined;
  // --pane: the shell is elsewhere, so launch would `cd` to the work folder.
  const work = scratch("cmd-100%");
  const f = fakeHerdr({ reply: cmdShell(process.cwd()) });
  const r = await launch([...launchArgs, "--pane", "w1:p1", "--cwd", work, "--task", "Task"], f.deps);
  expect(r).toMatchObject({ ok: false, state: "failed", error: CMD_PATH });
  expect(f.calls.some((a) => ["run", "send-text", "send-keys", "start", "prompt"].includes(a[1]))).toBe(false);

});

test("launch refuses a PowerShell or cmd pane before typing anything when herdr would type a typographic quote in the worker's command", async () => {
  const { HERDR_PS_QUOTE, herdrTypable } = await import("../../src/platform/herdr.ts");
  expect([herdrTypable("posix", ["C:\\Chris’s"]), herdrTypable("powershell", ["C:\\Chris's"]), herdrTypable("powershell", ["C:\\Chris’s"]), herdrTypable("cmd", ["‘x‛"])]).toEqual([true, true, false, false]);
  // Codex's trust names its folder, and Antigravity's --add-dir does: either breaks herdr's line in that pane.
  for (const [kind, model, shellName] of [["codex", "gpt-6.1-sol", "pwsh.exe"], ["agy", "gemini-3.8-flash-low", "cmd.exe"]]) {
    const work = scratch("Chris’s"), reply = (a) => a[1] === "process-info" ? herdrOK({ process_info: { shell_pid: 1, foreground_processes: [{ pid: 1, name: shellName, cwd: work }] } }) : undefined;
    const f = fakeHerdr({ kind, reply }), r = await launch(["--subscription", kind, "--name", "worker", "--model", model, "--pane", "w1:p1", "--cwd", work, "--task", "Task"], f.deps);
    expect(r).toMatchObject({ ok: false, state: "failed", error: HERDR_PS_QUOTE });
    expect(f.calls.some((a) => ["run", "send-text", "send-keys", "start", "prompt"].includes(a[1]))).toBe(false);
  }
});

test("launch refuses a fish pane before typing anything when a word would reach fish changed: \\\\, \\' or a trailing \\", async () => {
  const { FISH_PATH, fishTypable } = await import("../../src/platform/herdr.ts");
  expect(["/tmp/a\\b", "C:\\Users\\x", "/tmp/it's"].map((w) => fishTypable(w))).toEqual([true, true, true]);
  expect(["/tmp/a\\\\b", "/tmp/x\\", "/tmp/a\\'b", '"/it\'s\\\\q"'].map((w) => fishTypable(w))).toEqual([false, false, false, false]);
  if (process.platform === "win32") return; // a backslash is a separator there, not a folder name's
  const reply = (cwd) => (a) => a[1] === "process-info" ? herdrOK({ process_info: { shell_pid: 1, foreground_processes: [{ pid: 1, name: "fish", cwd }] } }) : undefined;
  // Codex's trusted folder with a ' and a backslash goes as a basic string, its backslash doubled: refused in fish.
  const bad = scratch("it's\\q"), f = fakeHerdr({ kind: "codex", reply: reply(bad) });
  const r = await launch(["--subscription", "codex", "--name", "worker", "--model", "gpt-6.1-sol", "--pane", "w1:p1", "--cwd", bad, "--task", "Task"], f.deps);
  expect(r).toMatchObject({ ok: false, state: "failed", error: FISH_PATH });
  expect(f.calls.some((a) => ["run", "send-text", "send-keys", "start", "prompt"].includes(a[1]))).toBe(false);
  // One backslash alone goes as a literal string, unchanged by fish: not refused.
  const fine = scratch("a\\b"), g = fakeHerdr({ kind: "codex", reply: reply(fine) });
  const ok = await launch(["--subscription", "codex", "--name", "worker", "--model", "gpt-6.1-sol", "--pane", "w1:p1", "--cwd", fine, "--task", "Task"], g.deps);
  expect(ok.error ?? null).not.toBe(FISH_PATH);
});

test("waitForShell: ready at a settled prompt; stops at any question, a busy adopted pane, or the wrong folder", async () => {
  const { waitForShell } = await import("../../src/platform/herdr.ts");
  const here = process.cwd();
  const pane = (screens, { busy = false } = {}) => {
    const pressed = [];
    return { pressed, read: async () => screens.length > 1 ? screens.shift() : screens[0], unwrapped: async () => screens[0], keys: async (...k) => { pressed.push(k); },
      info: async () => ({ shell_pid: 1, foreground_processes: busy ? [{ pid: 1, name: "zsh", cwd: here }, { pid: 2 }] : [{ pid: 1, name: "zsh", cwd: here }] }) };
  };
  let t = 0;
  const time = { sleep: async (ms) => { t += ms; }, now: () => t, remaining: () => 60000 };
  expect(await waitForShell(pane(["chris % "]), time)).toEqual({ ok: true, name: "zsh", cwd: here }); // settles on the second read
  // Any question, a plugin's or anything else: returned with the screen, never answered.
  for (const q of ["found '.env' file. Source it? ([y]es/[N]o/[a]lways/n[e]ver)", "Overwrite? [y/N]"]) {
    const p = pane([q]);
    expect(await waitForShell(p, time)).toMatchObject({ ok: false, why: "The shell asked a question before its prompt", text: q });
    expect(p.pressed).toEqual([]);
  }
  expect(await waitForShell(pane(["chris % "], { busy: true }), { ...time, refuseBusy: true })).toMatchObject({ ok: false, why: expect.stringContaining("foreground process") });
  expect(await waitForShell(pane(["chris % "]), { ...time, cwd: SCRATCH })).toMatchObject({ ok: false, why: "Shell is at a prompt in the wrong directory" });
});

test("launch refuses a harness that is not signed in, before any herdr call", async () => {
  const f = fakeHerdr({ kind: "kiro" });
  const r = await launch(["--subscription", "kiro", "--name", "worker", "--model", "auto", "--task", "Task"], { ...f.deps, ready: async () => "not signed in: kiro-cli login" });
  expect(r).toMatchObject({ ok: false, state: "failed" });
  expect(r.steps.at(-1).detail).toBe("Kiro cannot take work: not signed in: kiro-cli login");
  expect(f.calls).toEqual([]);
  expect(r.next.some((n) => n.template?.startsWith("routr record "))).toBe(false);
});

test("the row holds the effort launch passed: none when it passed none, whatever the user's everyday default is", async () => {
  const ledger = join(scratch("launch-effort"), "ledger.jsonl");
  const settings = () => ({ subscriptions: { claude: { default_effort: "high" } } });
  const r = await launch([...launchArgs, "--task", "Fix the parser. Verify with bun test.", "--ledger", ledger], { ...fakeHerdr().deps, settings });
  expect(r.state).toBe("prompted");
  expect(r.start.argv).not.toContain("--effort");
  expect(read(ledger)[0].chose).toEqual({ subscription: "claude", model: "sonnet", effort: null, effort_from: null, level: null });
});

test("launch refuses a subscription the user turned off, before any herdr call", async () => {
  const f = fakeHerdr({ kind: "codex" });
  const r = await launch(["--subscription", "codex", "--name", "worker", "--model", "m", "--task", "Task"], { ...f.deps, settings: () => ({ subscriptions: { codex: { enabled: false } } }) });
  expect(r.steps.at(-1).detail).toBe("Codex is turned off in your settings: turn it on with routr setup --enable codex");
  expect(f.calls).toEqual([]);
  expect(r.next.some((n) => n.template?.startsWith("routr record "))).toBe(false);
});

// Measured 2026-10-26, herdr 0.9.5 on Windows 11 (PowerShell 5.1): a worktree pane split to 57 columns showed its
// prompt over two rows, the last not a drive path, and the shell wait ran out. The visible screen stays the authority:
// the unwrapped lines finish a prompt only when their last line ends with the visible last row.
test("waitForShell finishes a prompt wider than its pane from its unwrapped line, tied to the visible screen", async () => {
  const { deadline, paneView, shellPrompt, waitForShell } = await import("../../src/platform/herdr.ts");
  const here = process.cwd(), prompt = `PS C:\\Users\\chris\\.herdr\\worktrees\\repo\\routr-smoke-008e1983>`;
  const wrapped = `${prompt.slice(0, 57)}\n${prompt.slice(57)}`;
  expect(shellPrompt(wrapped)).toBe("unrecognized"); // the visible screen alone: no drive path on its last row
  const world = (visible, lines) => {
    const asked = [];
    const call = async (a) => {
      asked.push(a);
      if (a[1] === "read") return { ok: true, data: { result: { read: { text: a.includes("recent-unwrapped") ? lines : visible } } } };
      return { ok: true, data: { result: { process_info: { shell_pid: 1, foreground_processes: [{ pid: 1, name: "powershell.exe", cwd: here }] } } } };
    };
    let t = 0;
    const time = { sleep: async (ms) => { t += ms; }, now: () => t, remaining: deadline(30000, () => t, "did not come to a prompt in 30 s") };
    const unwrappedReads = () => asked.filter((a) => a.includes("recent-unwrapped")).length;
    return { wait: () => waitForShell(paneView(call, "w3:p2"), time), unwrappedReads };
  };
  const wide = world(wrapped, `older output\n${prompt}`);
  expect(await wide.wait()).toEqual({ ok: true, name: "powershell.exe", cwd: here });
  expect(wide.unwrappedReads()).toBeGreaterThan(0);
  // A blank screen is still waiting, whatever an old prompt in scrollback says; the unwrapped lines are not read.
  const blank = world("\n\n\n", "PS C:\\old>");
  await expect(blank.wait()).rejects.toThrow("did not come to a prompt in 30 s");
  expect(blank.unwrappedReads()).toBe(0);
  // A prompt the visible screen shows (at the top of a tall alternate screen) needs no unwrapped read, which can miss it.
  const tall = world(`PS C:\\Users\\chris>${"\n".repeat(59)}`, "");
  expect(await tall.wait()).toEqual({ ok: true, name: "powershell.exe", cwd: here });
  expect(tall.unwrappedReads()).toBe(0);
  // Unwrapped lines that are not the visible rows joined are not this screen's: still waiting, even when they end alike.
  const other = world(`some output\n${prompt.slice(57)}x`, prompt);
  await expect(other.wait()).rejects.toThrow("did not come to a prompt in 30 s");
  const alike = world("not the same line\nx>", "PS C:\\old\\x>");
  await expect(alike.wait()).rejects.toThrow("did not come to a prompt in 30 s");
  // A prompt wrapped just before its `>`: the lone `>` row reads as a continuation question until the line is joined.
  const edge = `PS C:\\${"x".repeat(51)}>`;
  expect(shellPrompt(`${edge.slice(0, 57)}\n${edge.slice(57)}`)).toBe("question");
  expect(await world(`${edge.slice(0, 57)}\n${edge.slice(57)}`, edge).wait()).toEqual({ ok: true, name: "powershell.exe", cwd: here });
  // Spaces inside a row are compared: a row that differs only by them is another line.
  expect(await world("PS C:\\my project\n>", "PS C:\\myproject>").wait()).toMatchObject({ ok: false, why: "The shell asked a question before its prompt" });
  // A row wrapped where the line had a space still joins.
  const spaced = `PS C:\\Users\\chris\\My Projects\\${"y".repeat(24)} with space>`;
  const cut = spaced.lastIndexOf(" ");
  expect(await world(`${spaced.slice(0, cut)}\n${spaced.slice(cut + 1)}`, spaced).wait()).toEqual({ ok: true, name: "powershell.exe", cwd: here });
  // A visible question gives way only to a ready prompt: an input prompt wrapped before its `>` stays a question.
  expect(await world("Enter value\n>", "Enter value >").wait()).toMatchObject({ ok: false, why: "The shell asked a question before its prompt", text: "Enter value\n>" });
  // A continuation `>` on a line of its own stays a question: the unwrapped lines show it apart, not joined.
  expect(await world("PS C:\\Users\\chris> echo 'a\n>", "PS C:\\Users\\chris> echo 'a\n>").wait()).toMatchObject({ ok: false, why: "The shell asked a question before its prompt" });
  // A question is returned as the visible screen, as the contract says.
  const question = "Remove the folder C:\\Users\\chris\\.herdr\\worktrees\\repo\\routr-smoke-008e1983 and everything in it?";
  const asking = world(`${question.slice(0, 57)}\n${question.slice(57)} `, question);
  expect(await asking.wait()).toEqual({ ok: false, why: "The shell asked a question before its prompt", text: `${question.slice(0, 57)}\n${question.slice(57)} ` });
});

test("a pane whose folder is gone is a person's call, not a crash; no process information is waited out", async () => {
  const { waitForShell } = await import("../../src/platform/herdr.ts");
  let t = 0, infos = 0;
  const time = { sleep: async (ms) => { t += ms; }, now: () => t, remaining: () => 60000 };
  const pane = { read: async () => "chris % ", keys: async () => {}, info: async () => (++infos < 3 ? undefined : { shell_pid: 1, foreground_processes: [{ pid: 1, name: "zsh", cwd: "/no/such/folder-routr" }] }) };
  expect(await waitForShell(pane, { ...time, cwd: SCRATCH })).toMatchObject({ ok: false, why: expect.stringContaining("folder is gone") });
  expect(infos).toBeGreaterThan(2); // the empty answers were waited out, not a TypeError
  const noCwd = { read: async () => "chris % ", keys: async () => {}, info: async () => ({ shell_pid: 1, foreground_processes: [{ pid: 1, name: "zsh" }] }) };
  expect(await waitForShell(noCwd, { ...time, cwd: SCRATCH })).toMatchObject({ ok: false, why: "The pane's shell did not say which folder it is in" });
});
// The task is sent once, and herdr's lifecycle state says whether the worker took it: never a second send, never a key
// pressed on what the screen seems to show. 2026-09-28: Codex held a task behind "Waiting for startup" and herdr said the
// prompt stalled; the old screen-reading path sent it again into the same box. Codex then started it on its own.
test("a prompt herdr says stalled is never sent again: launch waits on the agent's state, and a person decides the rest", async () => {
  const drive = async (after, kind = "codex") => {
    let prompts = 0, keys = 0, waited = null;
    const f = fakeHerdr({ kind, reply: (a) => {
      if (a[1] === "prompt") { prompts++; return herdrError("agent_prompt_stalled"); }
      if (a[1] === "send-keys" && prompts) { keys++; return herdrOK({}); }
      if (a[1] === "wait" && prompts) { waited = a; return after === "never" ? herdrError("timeout") : herdrOK({ agent: { agent_status: after } }); }
      if (a[1] === "get" && prompts) return herdrOK({ agent: { agent: kind, agent_status: after === "never" ? "idle" : after, interactive_ready: true } });
    } });
    const r = await launch(["--subscription", kind, "--name", "worker", "--model", kind === "codex" ? "gpt-6-sol" : "sonnet", "--task", "Task"], f.deps);
    return { r, prompts, keys, waited };
  };
  const late = await drive("working"); // queued behind its startup, then started on its own
  expect(late).toMatchObject({ prompts: 1, keys: 0, r: { ok: true, state: "prompted" } });
  expect(late.r.steps.some((st) => st.step === "prompt_wait")).toBe(true);
  expect(late.waited.slice(3, 7)).toEqual(["--until", "working", "--until", "blocked"]);
  const never = await drive("never"); // sent once, never started: a person looks, launch sends nothing more
  expect(never).toMatchObject({ prompts: 1, keys: 0, r: { ok: false, state: "needs_input" } });
  expect(never.r.needs_input.why).toContain("never sends it twice");
  expect(never.r.screen).not.toContain("Task"); // the brief is never printed
  const asks = await drive("blocked", "claude"); // it took the task and now asks something
  expect(asks).toMatchObject({ prompts: 1, keys: 0, r: { state: "needs_input" } });
});

test("a worker seen starting counts even if it is done by the status read; the wait leaves time for the reads after it; the brief stays off the output", async () => {
  // Seen working by the wait, finished by the time launch reads its state: it took the task.
  let prompts = 0;
  const quick = fakeHerdr({ kind: "codex", reply: (a) => {
    if (a[1] === "prompt") { prompts++; return herdrError("agent_prompt_stalled"); }
    if (a[1] === "wait" && prompts) return herdrOK({ agent: { agent_status: "working" } });
    if (a[1] === "get" && prompts) return herdrOK({ agent: { agent: "codex", agent_status: "done", interactive_ready: true } });
  } });
  expect(await launch(["--subscription", "codex", "--name", "w", "--model", "gpt-6-sol", "--task", "Task"], quick.deps)).toMatchObject({ ok: true, state: "prompted" });
  // A wait that uses all the time it is given: launch still reads the state and the pane, and ends as needs_input.
  const brief = "Rotate the production signing key in vault/prod";
  let sent = false, given = null, left = null, paneRead = false;
  const slow = fakeHerdr({ kind: "codex", reply: async (a, ms) => {
    if (a[1] === "prompt") { sent = true; return herdrError("agent_prompt_stalled"); }
    if (a[1] === "wait" && sent) { given = ms; left = 30000 - slow.deps.now(); await slow.deps.sleep(ms); return herdrError("timeout"); }
    // The status read takes time too, after the wait used all of its own: still needs_input, never failed.
    if (a[1] === "get" && sent) { await slow.deps.sleep(Math.min(ms, 1500)); return herdrOK({ agent: { agent: "codex", agent_status: "idle", interactive_ready: true } }); }
    if (a[1] === "read" && sent) { paneRead = true; return herdrOK({ text: `› ${brief}\n  Waiting for startup` }); }
  } });
  const r = await launch(["--subscription", "codex", "--name", "w", "--model", "gpt-6-sol", "--timeout", "30000ms", "--task", brief], slow.deps);
  expect(given).toBeLessThanOrEqual(left); // the wait never gets more than is left
  expect(r).toMatchObject({ ok: false, state: "needs_input" });
  expect(JSON.stringify(r)).not.toContain(brief); // the pane showed the brief; the output does not
  expect(paneRead).toBe(false); // and after the task is sent, launch does not read the pane at all
  // Not on the failure path either (from the second verification of #46): a status read that errors ends as failed,
  // with the pane text withheld and the pane never read.
  let posted = false, readAfter = false;
  const broken = fakeHerdr({ kind: "codex", reply: (a) => {
    if (a[1] === "prompt") { posted = true; return herdrOK({}); }
    if (a[1] === "get" && posted) return herdrError("server_error");
    if (a[1] === "read" && posted) { readAfter = true; return herdrOK({ text: brief }); }
  } });
  const b = await launch(["--subscription", "codex", "--name", "w", "--model", "gpt-6-sol", "--task", brief], broken.deps);
  expect(b.state).toBe("failed");
  expect(readAfter).toBe(false);
  expect(JSON.stringify(b)).not.toContain(brief);
});

test("from 2026-10-11: a harness is ready only on two readings 1.5 s apart, and a moment of no agent is waited through", async () => {
  // One ready reading is not enough: the task goes only once the agent has stayed ready for SETTLE_MS. The fake reads
  // ready from its first wait on, so the first agent reading is ready, and the prompt must come 1.5 s after it.
  let firstGet = null, promptAt = null;
  const f = fakeHerdr({ reply: (a) => { if (a[1] === "get" && firstGet == null) firstGet = f.deps.now(); if (a[1] === "prompt") promptAt = f.deps.now(); } });
  const r = await launch([...launchArgs, "--task", "Fix the parser. Verify with bun test."], f.deps);
  expect(r.state).toBe("prompted");
  expect(promptAt - firstGet).toBeGreaterThanOrEqual(1500);
  // herdr briefly sees no agent (a wrapper handing over to the harness's own process): the launch carries on.
  let gone = 3;
  const g = fakeHerdr({ reply: (a) => (a[1] === "wait" && gone > 0 && f.calls.length >= 0 && g.calls.some((c) => c[1] === "start") ? (gone--, herdrError("agent_not_running")) : undefined) });
  expect(await launch([...launchArgs, "--task", "Task"], g.deps)).toMatchObject({ ok: true, state: "prompted" });
  // One that stays gone fails, with herdr's own words, and nothing is sent.
  const h = fakeHerdr({ reply: (a) => (a[1] === "wait" && h.calls.some((c) => c[1] === "start") ? herdrError("agent_not_running") : undefined) });
  const dead = await launch([...launchArgs, "--task", "Task"], h.deps);
  expect(dead).toMatchObject({ ok: false, state: "failed" });
  expect(dead.steps.at(-1).detail).toContain("no longer running (herdr_refused)"); // herdr's own error, passed on
  expect(h.calls.some((a) => a[1] === "prompt")).toBe(false);
  // Gone after a startup question that herdr's explain disagreed with: the exit is reported, not the old question.
  let waits = 0;
  const q = fakeHerdr({ reply: (a) => {
    if (a[1] === "wait" && q.calls.some((c) => c[1] === "start")) return ++waits === 1 ? herdrOK({}) : herdrError("agent_not_running");
    if (a[1] === "get" && waits === 1) return herdrOK({ agent: { agent: "claude", agent_status: "blocked" } });
    if (a[1] === "explain") return { ok: true, data: { agent: "claude", state: "idle" } };
  } });
  const exited = await launch([...launchArgs, "--timeout", "3000ms", "--task", "Task"], q.deps);
  expect(exited).toMatchObject({ ok: false, state: "failed" });
  expect(exited.needs_input).toBeFalsy();
});

test("from 2026-10-11: a task that never arrived is sent again by launch, adopting the pane, never by a bare herdr prompt", async () => {
  let submitted = false;
  const f = fakeHerdr({ reply: (a) => {
    if (a[1] === "prompt") { submitted = true; return herdrError("agent_prompt_stalled"); }
    if (a[1] === "wait" && submitted) return herdrError("timeout");
    if (a[1] === "get" && submitted) return herdrOK({ agent: { agent: "claude", agent_status: "idle" } });
  } });
  const dir = scratch("never-arrived"), task = join(dir, "task.md");
  writeFileSync(task, "Fix the parser. Verify with bun test.");
  const r = await launch([...launchArgs, "--task-file", task], f.deps);
  expect(r.state).toBe("needs_input");
  expect(instructions(r)).toContain("send it with the same launch template");
  expect(instructions(r)).toContain("--pane w1:p2");
  expect(instructions(r)).toContain(templateCommand(["--task-file", task]));
  expect(instructions(r)).toContain(templateCommand(["--cwd", process.cwd()]));
  expect(instructions(r)).not.toContain("herdr agent prompt");
});

// Trace-context carriers in a pane: every pane launch makes (a split beside the caller, or a worktree's) gets them, as
// `--env` on its split (herdr 0.9.5 measured: values reach the pane's shell byte for byte), and each one routr does not
// have as an empty `--env`, so the herdr server's own never reaches the worker; an existing pane and an adopted agent
// get none, and the launch says it passed none. A value is never shown, and never typed into a shell.
const CARRIED = { TRACEPARENT: "00-0af7651916cd43dd8448eb211c80319c-CARRIER_MARK_TP-01", TRACESTATE: "k=CARRIER_MARK_TS,\tx=\"%y%\"", BAGGAGE: "a=CARRIER_MARK_BG;p=1,b=c d!&'" };
const noCarrierValue = (r) => { const text = JSON.stringify(r); for (const m of ["CARRIER_MARK_TP", "CARRIER_MARK_TS", "CARRIER_MARK_BG"]) expect([m, text.includes(m)]).toEqual([m, false]); };
const typed = (calls) => calls.filter((a) => a[0] === "pane" && ["run", "send-text", "send-keys"].includes(a[1]) || a[1] === "prompt").map((a) => a.join(" ")).join("\n");
// The BAGGAGE a launch splits a pane with: the worker named first, then what it inherited (worker-env's launchFound).
const baggageOf = (inherited) => `gen_ai.agent.name=worker${inherited ? `,${inherited}` : ""}`;

test("split arguments name all three carriers: a forwarded value, or empty for one routr does not have; shown, only names", async () => {
  const { splitArgs } = await import("../../src/platform/herdr.ts");
  const base = ["pane", "split", "--current", "--direction", "right", "--cwd", "/w", "--no-focus"];
  expect(splitArgs("right", "/w", CARRIED)).toEqual([...base, "--env", `TRACEPARENT=${CARRIED.TRACEPARENT}`, "--env", `TRACESTATE=${CARRIED.TRACESTATE}`, "--env", `BAGGAGE=${CARRIED.BAGGAGE}`]);
  // Absent or withheld (the caller passes only what it forwards): an empty value, which OpenTelemetry reads as absent.
  expect(splitArgs("right", "/w", { BAGGAGE: CARRIED.BAGGAGE })).toEqual([...base, "--env", "TRACEPARENT=", "--env", "TRACESTATE=", "--env", `BAGGAGE=${CARRIED.BAGGAGE}`]);
  expect(splitArgs("right", "/w")).toEqual([...base, "--env", "TRACEPARENT=", "--env", "TRACESTATE=", "--env", "BAGGAGE="]);
  // Shown: a forwarded value is FORWARDED; an empty one has nothing to hide.
  expect(splitArgs("right", "/w", { TRACEPARENT: CARRIED.TRACEPARENT }, { shown: true })).toEqual([...base, "--env", "TRACEPARENT=<forwarded>", "--env", "TRACESTATE=", "--env", "BAGGAGE="]);
  // A split of a named pane (a worktree's root) names it in place of --current.
  expect(splitArgs("right", "/w", {}, { pane: "w5:p1" }).slice(0, 4)).toEqual(["pane", "split", "w5:p1", "--direction"]);
  // Only the three names, whatever else the object holds.
  expect(splitArgs("right", "/w", { LD_PRELOAD: "/evil.so", TRACEPARENT: "x" }).join(" ")).not.toContain("LD_PRELOAD");
});

test("a pane launch splits passes each present carrier with --env on that split, shows none of their values, and types none", async () => {
  const f = fakeHerdr();
  const r = await launch([...launchArgs, "--task", "Task"], { ...f.deps, env: { HERDR_ENV: "1", ...CARRIED } });
  expect(r).toMatchObject({ ok: true, state: "prompted", pane: "w1:p2" });
  const split = f.calls.find((a) => a[1] === "split");
  // The real argv carries the values, as it must; one --env per carrier, after herdr's own options.
  expect(split.slice(split.indexOf("--no-focus") + 1)).toEqual(["--env", `TRACEPARENT=${CARRIED.TRACEPARENT}`, "--env", `TRACESTATE=${CARRIED.TRACESTATE}`, "--env", `BAGGAGE=${baggageOf(CARRIED.BAGGAGE)}`, "--env", "ROUTR_WORKER=1"]);
  expect(r.ran.find((c) => c.includes("pane split"))).toBe(displayCommand(["herdr", ...split.slice(0, split.indexOf("--no-focus") + 1),
    "--env", "TRACEPARENT=<forwarded>", "--env", "TRACESTATE=<forwarded>", "--env", "BAGGAGE=<forwarded>", "--env", "ROUTR_WORKER=1"]));
  expect(r.start.env).toEqual({ TRACEPARENT: "<forwarded>", TRACESTATE: "<forwarded>", BAGGAGE: "<forwarded>", ROUTR_WORKER: "1" });
  expect(r.warnings.filter((w) => /TRACE|BAGGAGE|carrier/.test(w))).toEqual([]);
  noCarrierValue(r);
  for (const m of ["CARRIER_MARK", "TRACEPARENT", "BAGGAGE"]) expect(typed(f.calls)).not.toContain(m);
  // Absent and empty carriers are passed empty, and one outside the limits is withheld with its warning and passed empty
  // too; the others go. BAGGAGE outside them is replaced by one naming the worker alone, and said so. start.env lists
  // only the forwarded.
  const g = fakeHerdr();
  const s = await launch(launchArgs, { ...g.deps, env: { HERDR_ENV: "1", TRACEPARENT: CARRIED.TRACEPARENT, TRACESTATE: "a=\x1b[2J", BAGGAGE: "a=\x1b[2J" } });
  const gs = g.calls.find((a) => a[1] === "split");
  expect(gs.slice(gs.indexOf("--no-focus") + 1)).toEqual(["--env", `TRACEPARENT=${CARRIED.TRACEPARENT}`, "--env", "TRACESTATE=", "--env", `BAGGAGE=${baggageOf()}`, "--env", "ROUTR_WORKER=1"]);
  expect(s.ran.find((c) => c.includes("pane split"))).toContain(displayCommand(["--env", "TRACEPARENT=<forwarded>", "--env", "TRACESTATE=", "--env", "BAGGAGE=<forwarded>", "--env", "ROUTR_WORKER=1"]));
  expect(s.start.env).toEqual({ TRACEPARENT: "<forwarded>", BAGGAGE: "<forwarded>", ROUTR_WORKER: "1" });
  expect(s.warnings.filter((w) => /TRACE|BAGGAGE/.test(w)).map(warningCode)).toEqual(["carrier_withheld", "baggage_replaced"]);
  expect(s.warnings[0]).toBe("TRACESTATE was not passed to the worker: routr passes it only when it is at most 512 bytes of printable ASCII or tabs");
  expect(JSON.stringify(s)).not.toContain("\x1b[2J");
  // None inherited: TRACEPARENT and TRACESTATE are passed empty, so the pane does not inherit the herdr server's, and
  // BAGGAGE names the worker; nothing is said.
  const h = fakeHerdr();
  const none = await launch(launchArgs, { ...h.deps, env: { HERDR_ENV: "1" } });
  const hs = h.calls.find((a) => a[1] === "split");
  expect(hs.slice(hs.indexOf("--no-focus") + 1)).toEqual(["--env", "TRACEPARENT=", "--env", "TRACESTATE=", "--env", `BAGGAGE=${baggageOf()}`, "--env", "ROUTR_WORKER=1"]);
  expect([none.start.env, none.warnings.filter((w) => /TRACE|BAGGAGE|carrier/.test(w))]).toEqual([{ BAGGAGE: "<forwarded>", ROUTR_WORKER: "1" }, []]);
});

test("a dry run shows the fixed worker marker and hides the split's carrier values", async () => {
  const r = await launch([...launchArgs, "--direction", "down", "--dry-run"], { run: () => { throw new Error("Dry run called Herdr"); }, env: { ...CARRIED } });
  expect(r.would_run.find((c) => c.includes("pane split"))).toBe(displayCommand(["herdr", "pane", "split", "--current", "--direction", "down", "--cwd", process.cwd(), "--no-focus",
    "--env", "TRACEPARENT=<forwarded>", "--env", "TRACESTATE=<forwarded>", "--env", "BAGGAGE=<forwarded>", "--env", "ROUTR_WORKER=1"]));
  expect(r.start.env).toEqual({ TRACEPARENT: "<forwarded>", TRACESTATE: "<forwarded>", BAGGAGE: "<forwarded>", ROUTR_WORKER: "1" });
  noCarrierValue(r);
  // A worktree's pane is split from its root pane, with the same carriers; an existing pane gets none, and is told so.
  const w = await launch([...launchArgs, "--worktree", "b", "--dry-run"], { run: () => { throw new Error("Dry run called Herdr"); }, env: { TRACEPARENT: CARRIED.TRACEPARENT } });
  expect(w.would_run.find((c) => c.includes("pane split"))).toBe(displayCommand(["herdr", "pane", "split", "<root-pane>", "--direction", "right", "--cwd", "<worktree-path>", "--no-focus",
    "--env", "TRACEPARENT=<forwarded>", "--env", "TRACESTATE=", "--env", "BAGGAGE=<forwarded>", "--env", "ROUTR_WORKER=1"]));
  expect([w.start.env, w.warnings.some((x) => x.includes("passed none"))]).toEqual([{ TRACEPARENT: "<forwarded>", BAGGAGE: "<forwarded>", ROUTR_WORKER: "1" }, false]);
  noCarrierValue(w);
  const p = await launch([...launchArgs, "--pane", "w1:p9", "--dry-run"], { run: () => { throw new Error("Dry run called Herdr"); }, env: { ...CARRIED } });
  expect(p.would_run.join("\n")).not.toContain("--env");
  expect(p.start.env).toEqual({});
  expect(p.warnings.some((x) => x.includes("passed none"))).toBe(true);
  noCarrierValue(p);
});

test("an existing pane and an adopted agent get no carriers, and launch says it passed none, never that the worker has none", async () => {
  const here = process.cwd(), env = { HERDR_ENV: "1", ...CARRIED };
  const pane = fakeHerdr();
  const adopt = fakeHerdr({ reply: (a) => (a[1] === "prompt" ? herdrOK({}) : a[1] === "get" && a[2] === "w1:p9" ? herdrOK({ agent: { agent: "claude", agent_status: "idle", interactive_ready: true, cwd: here } }) : undefined) });
  const runs = [
    [pane, [...launchArgs, "--pane", "w1:p9", "--cwd", here], "an existing pane"],
    [adopt, [...launchArgs, "--pane", "w1:p9", "--cwd", here, "--task", "Task"], "an existing pane"],
  ];
  for (const [f, args, why] of runs) {
    const r = await launch(args, { ...f.deps, env });
    expect([why, r.ok]).toEqual([why, true]);
    const said = r.warnings.filter((w) => w.includes("passed none"));
    expect(said).toHaveLength(1);
    expect(said[0]).toContain(why);
    expect(said[0]).not.toMatch(/has none|have none/);
    expect(r.start.env).toEqual({});
    expect(f.calls.flat().join(" ")).not.toContain("--env");
    expect(typed(f.calls)).not.toMatch(/CARRIER_MARK|TRACEPARENT|TRACESTATE|BAGGAGE/);
    noCarrierValue(r);
  }
  expect(adopt.calls.some((a) => a[1] === "start")).toBe(false);
  // No carrier present: nothing to say.
  const quiet = fakeHerdr();
  expect((await launch([...launchArgs, "--pane", "w1:p9", "--cwd", here], quiet.deps)).warnings.filter((w) => w.includes("passed none"))).toEqual([]);
});

test("a pane a launch splits names its lead and the worker in BAGGAGE, keeps the rest it inherited, and never shows a member", async () => {
  const LEAD = "8d997247-4335-4a7b-8a2e-d883ab27799f", OTHER = "0198c2d1-7f3e-7a10-9b2c-3d4e5f607182";
  const split = async (env, args = launchArgs) => {
    const f = fakeHerdr(), r = await launch(args, { ...f.deps, env: { HERDR_ENV: "1", ...env } }), a = f.calls.find((c) => c[1] === "split");
    expect(JSON.stringify(r)).not.toMatch(/gen_ai\.(?:conversation\.id|agent\.name)=|a=1;p=2/);
    expect(r.start.env.BAGGAGE).toBe("<forwarded>");
    return { r, baggage: a.find((v) => v.startsWith("BAGGAGE=")).slice("BAGGAGE=".length) };
  };
  // The lead's session from its harness's environment, else --lead-session; neither known: the worker alone.
  expect((await split({ CLAUDE_CODE_SESSION_ID: LEAD })).baggage).toBe(`gen_ai.conversation.id=${LEAD},gen_ai.agent.name=worker`);
  expect((await split({}, [...launchArgs, "--lead-session", OTHER])).baggage).toBe(`gen_ai.conversation.id=${OTHER},gen_ai.agent.name=worker`);
  expect((await split({})).baggage).toBe("gen_ai.agent.name=worker");
  // Inherited: the rest kept as it came; the conversation and agent members replaced, routr's knowledge of the lead winning.
  const kept = await split({ CLAUDE_CODE_SESSION_ID: LEAD, BAGGAGE: "gen_ai.conversation.id=set-by-hand,a=1;p=2,gen_ai.agent.name=lead" });
  expect(kept.baggage).toBe(`gen_ai.conversation.id=${LEAD},gen_ai.agent.name=worker,a=1;p=2`);
  // No lead session known: a conversation member a lead set by hand passes through.
  expect((await split({ BAGGAGE: "gen_ai.conversation.id=set-by-hand,a=1;p=2" })).baggage).toBe("gen_ai.agent.name=worker,gen_ai.conversation.id=set-by-hand,a=1;p=2");
  // That worker, a Codex, launching its own: it names itself and its own session, not its lead.
  const child = await split({ CODEX_THREAD_ID: OTHER, BAGGAGE: kept.baggage }, ["--subscription", "claude", "--name", "grandchild", "--model", "sonnet"]);
  expect(child.baggage).toBe(`gen_ai.conversation.id=${OTHER},gen_ai.agent.name=grandchild,a=1;p=2`);
  // One the two members would take past routr's limit goes as it was, and launch says so, with no value.
  const full = `a=1;p=2,k=${"v".repeat(8180)}`, over = await split({ CLAUDE_CODE_SESSION_ID: LEAD, BAGGAGE: full });
  expect(over.baggage).toBe(full);
  expect(over.r.warnings.map(warningCode)).toContain("baggage_unnamed");
  // An existing pane gets none, as before: launch names only the carriers it inherited when it says it passed none.
  const f = fakeHerdr(), existing = await launch([...launchArgs, "--pane", "w1:p9", "--cwd", process.cwd()], { ...f.deps, env: { HERDR_ENV: "1", CLAUDE_CODE_SESSION_ID: LEAD } });
  expect([existing.ok, existing.start.env, existing.warnings.filter((w) => /passed none|BAGGAGE/.test(w))]).toEqual([true, {}, []]);
  expect(f.calls.flat().join(" ")).not.toContain("--env");
});

// A worktree's own fake: herdr opens workspace w5 with root pane w5:p1 in `path`; a split of w5:p1 makes w5:p2.
const worktreeHerdr = (path, { kind, split, close, also = () => undefined } = {}) => fakeHerdr({ kind, reply: (a) => {
  if (a[0] === "worktree") return herdrOK({ root_pane: { pane_id: "w5:p1" }, worktree: { path }, workspace: { workspace_id: "w5" } });
  if (a[1] === "split") return split?.(a) ?? (a[2] === "w5:p1" ? herdrOK({ pane: { pane_id: "w5:p2" } }) : herdrError("not_the_root"));
  if (a[1] === "close") return close?.(a);
  if (a[1] === "process-info") return shellInfo([{ pid: 1, cwd: path }]);
  return also(a);
} });

test("a worktree launch opens the worker's pane itself: split of the root pane in the worktree, with the carriers, then the root closed", async () => {
  const repo = scratch("wt-carriers-repo"), path = scratch("wt-carriers-tree");
  writeFileSync(join(repo, ".env.test"), "x=1");
  let copiedBeforeSplit = null;
  const f = worktreeHerdr(path, { split: (a) => { copiedBeforeSplit = existsSync(join(path, ".env.test")); return undefined; } });
  const r = await launch([...launchArgs, "--cwd", repo, "--worktree", "b", "--copy", ".env.test", "--task", "Task"], { ...f.deps, env: { HERDR_ENV: "1", TRACEPARENT: CARRIED.TRACEPARENT, BAGGAGE: CARRIED.BAGGAGE } });
  expect(r).toMatchObject({ ok: true, state: "prompted", pane: "w5:p2", cwd: path, worktree: { branch: "b", path, workspace: "w5" } });
  // The order: worktree create, the copy, a split of the root pane in the worktree, the root's close, then the agent.
  const at = (pred) => f.calls.findIndex(pred);
  const split = f.calls[at((a) => a[1] === "split")];
  expect(split).toEqual(["pane", "split", "w5:p1", "--direction", "right", "--cwd", path, "--no-focus",
    "--env", `TRACEPARENT=${CARRIED.TRACEPARENT}`, "--env", "TRACESTATE=", "--env", `BAGGAGE=${baggageOf(CARRIED.BAGGAGE)}`, "--env", "ROUTR_WORKER=1"]);
  expect(copiedBeforeSplit).toBe(true);
  expect(at((a) => a[0] === "worktree")).toBe(0);
  expect(at((a) => a[1] === "split")).toBe(1);
  expect(f.calls[2]).toEqual(["pane", "close", "w5:p1"]);
  const start = f.calls.find((a) => a[1] === "start");
  expect(start.slice(start.indexOf("--pane"), start.indexOf("--pane") + 2)).toEqual(["--pane", "w5:p2"]);
  // Nothing after the close goes to the root pane: the agent never starts there.
  expect(f.calls.slice(3).filter((a) => a.includes("w5:p1"))).toEqual([]);
  expect(r.ran.slice(0, 3)).toEqual([displayCommand(["herdr", "worktree", "create", "--cwd", repo, "--branch", "b", "--no-focus"]),
    displayCommand(["herdr", "pane", "split", "w5:p1", "--direction", "right", "--cwd", path, "--no-focus", "--env", "TRACEPARENT=<forwarded>", "--env", "TRACESTATE=", "--env", "BAGGAGE=<forwarded>", "--env", "ROUTR_WORKER=1"]),
    displayCommand(["herdr", "pane", "close", "w5:p1"])]);
  expect(r.start.env).toEqual({ TRACEPARENT: "<forwarded>", BAGGAGE: "<forwarded>", ROUTR_WORKER: "1" });
  expect(r.warnings.filter((w) => /passed none|TRACE|BAGGAGE/.test(w))).toEqual([]);
  expect(cleanupStep(r)?.argv).toEqual(["routr", "cleanup", "--worker", "worker"]);
  noCarrierValue(r);
  expect(typed(f.calls)).not.toMatch(/CARRIER_MARK|TRACEPARENT|TRACESTATE|BAGGAGE/);
  const c = worktreeHerdr(path, { kind: "grok" });
  const cr = await launch(["--subscription", "grok", "--name", "worker", "--model", "fixture-model", "--cwd", repo, "--worktree", "c"], c.deps);
  expect(cr).toMatchObject({ ok: true, pane: "w5:p2" });
  expect(c.calls.find((a) => a[1] === "start").slice(0, 7)).toEqual(["agent", "start", "worker", "--kind", "grok", "--pane", "w5:p2"]);
  expect(c.calls.slice(3).filter((a) => a.includes("w5:p1"))).toEqual([]);
});

test("a worktree launch whose split, or close of the root pane, fails fails before any agent starts, saying the worktree was made and how to remove it", async () => {
  const path = process.cwd(), env = { HERDR_ENV: "1", ...CARRIED };
  const failed = worktreeHerdr(path, { split: () => herdrError("split_failed") });
  const r = await launch([...launchArgs, "--cwd", "/", "--worktree", "b"], { ...failed.deps, env });
  noCarrierValue(r);
  expect(r).toMatchObject({ ok: false, state: "failed" });
  expect(r.error).toContain(`created the worktree ${path}`);
  expect(r.error).toContain(displayCommand(["routr", "cleanup", "--cwd", resolve("/"), "--worktree", "b"]));
  expect(cleanupStep(r)?.argv).toEqual(["routr", "cleanup", "--cwd", resolve("/"), "--worktree", "b"]);
  // Neither the root pane (it is the workspace's only pane: closing it would leave the worktree) nor any agent.
  expect(failed.calls.filter((a) => a[1] === "close" || a[1] === "start")).toEqual([]);
  // A root pane left open would make the worker's pane one of two, which cleanup --pane would close, leaving the
  // worktree: nothing runs yet, so the launch ends there, and only the worktree's cleanup is given.
  const kept = worktreeHerdr(path, { close: () => herdrError("boom") });
  const k = await launch([...launchArgs, "--cwd", "/", "--worktree", "b", "--task", "Task"], { ...kept.deps, env });
  expect(k).toMatchObject({ ok: false, state: "failed" });
  expect(k.error).toContain(`created the worktree ${path}`);
  expect(k.error).toContain("extra shell pane");
  expect(k.error).toContain("w5:p1");
  expect(k.error).toContain(displayCommand(["routr", "cleanup", "--cwd", resolve("/"), "--worktree", "b"]));
  expect(k.next.filter((n) => n.kind === "run" && n.argv[1] === "cleanup").map((n) => n.argv)).toEqual([["routr", "cleanup", "--cwd", resolve("/"), "--worktree", "b"]]);
  expect(instructions(k)).not.toContain("--pane");
  expect(kept.calls.filter((a) => ["start", "run", "prompt", "send-keys"].includes(a[1]))).toEqual([]);
  expect(kept.calls.filter((a) => a[1] === "close")).toEqual([["pane", "close", "w5:p1"]]); // the new pane is not closed: that would close the workspace
  noCarrierValue(k);
});

test("a --pane launch into a pane of a worktree's workspace is finished by its worker's name too, and reads no workspace", async () => {
  const f = fakeHerdr();
  const r = await launch([...launchArgs, "--pane", "w5:p2", "--cwd", process.cwd()], f.deps);
  expect(r).toMatchObject({ ok: true, state: "ready", pane: "w5:p2" });
  expect(cleanupStep(r)?.argv).toEqual(["routr", "cleanup", "--worker", "worker"]); // which leaves a pane the lead named as it is
  expect(f.calls.some((a) => a[1] === "list")).toBe(false);
});

test("a worktree launch whose agent never becomes ready fails without a carrier value, its pane's last lines redacted", async () => {
  const path = process.cwd(), tail = `$ claude\nTRACEPARENT=${CARRIED.TRACEPARENT} BAGGAGE=${CARRIED.BAGGAGE}\nError: gone`;
  const f = worktreeHerdr(path, { also: (a) => (a[1] === "wait" && f.calls.some((c) => c[1] === "start") ? herdrError("agent_not_running")
    : a[1] === "read" && a.includes("recent-unwrapped") ? herdrOK({ text: tail }) : undefined) });
  const r = await launch([...launchArgs, "--worktree", "b", "--task", "Task"], { ...f.deps, env: { HERDR_ENV: "1", ...CARRIED } });
  expect(r).toMatchObject({ ok: false, state: "failed", pane: "w5:p2" });
  expect(r.screen).toContain("TRACEPARENT=<carrier> BAGGAGE=<carrier>");
  noCarrierValue(r);
});

test("a worktree dry run plans the same steps, with no values and no pane ids", async () => {
  const r = await launch([...launchArgs, "--worktree", "b", "--dry-run"], { run: () => { throw new Error("Dry run called Herdr"); }, env: { ...CARRIED } });
  expect(r.would_run.slice(0, 3)).toEqual([displayCommand(["herdr", "worktree", "create", "--cwd", process.cwd(), "--branch", "b", "--no-focus"]),
    displayCommand(["herdr", "pane", "split", "<root-pane>", "--direction", "right", "--cwd", "<worktree-path>", "--no-focus", "--env", "TRACEPARENT=<forwarded>", "--env", "TRACESTATE=<forwarded>", "--env", "BAGGAGE=<forwarded>", "--env", "ROUTR_WORKER=1"]),
    displayCommand(["herdr", "pane", "close", "<root-pane>"])]);
  expect(r.would_run.find((c) => c.includes("agent start"))).toContain(displayCommand(["--pane", "<new-pane>"]));
  expect(r.would_run.join("\n")).not.toContain("pane current");
  noCarrierValue(r);
});

test("a screen launch returns never carries a carrier value routr holds: the needs_input screen and the failure tail are redacted", async () => {
  const env = { HERDR_ENV: "1", ...CARRIED, TRACESTATE: "k=CARRIER_MARK_TS\x1b" }; // withheld, and still redacted
  const shown = `TRACEPARENT=${CARRIED.TRACEPARENT}\nTRACESTATE=k=CARRIER_MARK_TS\x1b\nBAGGAGE=${CARRIED.BAGGAGE.slice(0, 10)}\n${CARRIED.BAGGAGE.slice(10)}\nfound '.env' file. Source it? ([y]es/[N]o/[a]lways/n[e]ver)`;
  const asks = fakeHerdr({ reply: (a) => (a[1] === "read" ? herdrOK({ text: shown }) : undefined) });
  const r = await launch([...launchArgs, "--task", "Task"], { ...asks.deps, env });
  expect(r.state).toBe("needs_input");
  expect(r.screen).toContain("<carrier>");
  expect(r.screen).toContain("Source it?");
  noCarrierValue(r);
  // A start herdr refuses: launch reads the pane's recent lines for the harness's own complaint, and returns them.
  const tail = `$ claude\nTRACEPARENT=${CARRIED.TRACEPARENT} BAGGAGE=${CARRIED.BAGGAGE}\nError: bad flag`;
  const fails = fakeHerdr({ reply: (a) => (a[1] === "start" ? herdrError("refused") : a[1] === "read" && a.includes("recent-unwrapped") ? herdrOK({ text: tail }) : undefined) });
  const f = await launch(launchArgs, { ...fails.deps, env });
  expect(f.state).toBe("failed");
  expect(f.screen).toContain("Error: bad flag");
  expect(f.screen).toContain("TRACEPARENT=<carrier> BAGGAGE=<carrier>");
  noCarrierValue(f);
});

test("a pane worktree's --copy never overwrites a file the commit has and never copies through a link, as a headless one", async () => {
  const repo = scratch("wt-copy-repo"), path = scratch("wt-copy-tree"), outside = scratch("wt-copy-outside");
  writeFileSync(join(repo, "package.json"), "edited"); writeFileSync(join(path, "package.json"), "committed");
  const over = await launch([...launchArgs, "--cwd", repo, "--worktree", "b", "--copy", "package.json", "--task", "Task"], { ...worktreeHerdr(path).deps, env: { HERDR_ENV: "1" } });
  expect(over.ok).toBe(false); expect(over.error).toContain("the worktree already has it"); expect(over.error).toContain("routr cleanup");
  expect(readFileSync(join(path, "package.json"), "utf8")).toBe("committed");
  mkdirSync(join(repo, "config")); writeFileSync(join(repo, "config", "local.json"), "{}");
  const linked = scratch("wt-copy-linked"); symlinkSync(outside, join(linked, "config"));
  const through = await launch([...launchArgs, "--cwd", repo, "--worktree", "c", "--copy", "config/local.json", "--task", "Task"], { ...worktreeHerdr(linked).deps, env: { HERDR_ENV: "1" } });
  expect(through.ok).toBe(false); expect(through.error).toContain("a link or not a folder");
  expect(existsSync(join(outside, "local.json"))).toBe(false);
});

test.skipIf(process.platform === "win32")("--copy of a POSIX file name holding a backslash copies that file, not a folder of that name", async () => {
  const repo = scratch("wt-bs-repo"), path = scratch("wt-bs-tree");
  writeFileSync(join(repo, "part\\name.json"), "{}");
  const r = await launch([...launchArgs, "--cwd", repo, "--worktree", "b", "--copy", "part\\name.json", "--task", "Task"], { ...worktreeHerdr(path).deps, env: { HERDR_ENV: "1" } });
  expect(r.steps.find((s) => s.step === "copy")?.ok).toBe(true);
  expect(existsSync(join(path, "part\\name.json"))).toBe(true); expect(existsSync(join(path, "part"))).toBe(false);
});

test("Antigravity launched into a worktree is given the worktree, never the main checkout (issue #22)", async () => {
  const repo = scratch("wt-agy-repo"), path = scratch("wt-agy-tree");
  const f = worktreeHerdr(path, { kind: "agy" });
  const args = ["--subscription", "agy", "--name", "worker", "--model", "gemini-3.8-flash-low", "--cwd", repo, "--worktree", "b"];
  const r = await launch(args, f.deps);
  expect(r).toMatchObject({ ok: true, cwd: path });
  const start = f.calls.find((a) => a[1] === "start"), argv = start.slice(start.indexOf("--") + 1);
  expect(argv.slice(argv.indexOf("--add-dir"), argv.indexOf("--add-dir") + 2)).toEqual(["--add-dir", path]);
  expect(r.start.argv).toEqual(argv);
  expect([...argv, ...r.start.argv]).not.toContain(repo);
  // A dry run shows where it will be, not the main checkout: the worktree does not exist yet.
  const plan = await launch([...args, "--dry-run"], fakeHerdr({ kind: "agy" }).deps);
  expect(plan.start.argv).toContain("<worktree-path>"); expect(plan.start.argv).not.toContain(repo);
  expect(plan.would_run.find((l) => l.includes("agent start"))).toContain('--add-dir "<worktree-path>"');
});

// ---- a pane launch's worker record ---------------------------------------------------------------------------------
// These keep what an earlier launch left: what a launch does about a name is what they test.
const relaunch = (args, deps) => rawLaunch(matchingAdvice(args), deps);
const workerFile = (name, file = "worker.json") => JSON.parse(readFileSync(join(process.env.HOME, ".local/state/routr/workers", name, file), "utf8"));
const named = (name) => ["--subscription", "claude", "--name", name, "--model", "sonnet"];
const inSession = (f, socket = "/tmp/herdr-a.sock") => ({ ...f.deps, env: { HERDR_ENV: "1", HERDR_SOCKET_PATH: socket } });

test("a pane launch writes its worker down, and says how to follow and finish it by its name", async () => {
  const r = await launch([...named("piece-a"), "--task", "ZEBRA the task"], inSession(fakeHerdr()));
  expect(r).toMatchObject({ ok: true, state: "prompted", pane: "w1:p2", worker: { name: "piece-a", backend: "pane", pane: "w1:p2" }, where: { execution: "pane" } });
  const record = workerFile("piece-a");
  expect(record).toMatchObject({ name: "piece-a", backend: "pane", kind: "claude", model: "sonnet", pane: "w1:p2", pane_terminal: "term_w1p2", pane_opened: true, herdr_socket: "/tmp/herdr-a.sock" });
  expect(JSON.stringify(record)).not.toContain("ZEBRA");
  // This environment names no pane the launch was run from, so the record says none.
  expect(record).not.toHaveProperty("lead");
  // The id the harness was started under is kept for cleanup's check of whose conversation the pane holds: the one in
  // the command launch started, for a harness that takes one from routr.
  expect(record.pane_session).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(r.start.argv.slice(r.start.argv.indexOf("--session-id"), r.start.argv.indexOf("--session-id") + 2)).toEqual(["--session-id", record.pane_session]);
  expect(workerFile("piece-a", "pane.json")).toEqual({ turns: 0, owed: true, sent: true, seq: null }); // herdr saw it take its task: a turn is owed
  const said = r.next.map((n) => n.command ?? n.template);
  expect(said).toEqual(expect.arrayContaining(["routr wait --name piece-a", "herdr agent read w1:p2", "routr send --name piece-a --kind <fix|other> --task-file <file>", "routr cleanup --worker piece-a"]));
  expect(r.ran).toContain("herdr pane get w1:p2");
  // The pane the launch was run from is kept when the environment names it, with which session by a hash of its
  // socket's path: what an unnamed wait from that pane goes by.
  const session = createHash("sha256").update("/tmp/herdr-a.sock").digest("hex").slice(0, 12), ledHerdr = fakeHerdr(), from = (pane) => ({ ...ledHerdr.deps, env: { HERDR_ENV: "1", HERDR_SOCKET_PATH: "/tmp/herdr-a.sock", HERDR_PANE_ID: pane } });
  const led = await launch([...named("piece-a-led"), "--task", "x"], from("w1:p1"));
  expect([led.ok, workerFile("piece-a-led").lead]).toEqual([true, { in: "pane", id: "w1:p1", session }]);
  // No task sent: no turn is owed. A pane the lead named is not routr's to close.
  await launch([...named("piece-b"), "--pane", "w1:p9", "--cwd", process.cwd()], inSession(fakeHerdr()));
  expect(workerFile("piece-b")).toMatchObject({ pane: "w1:p9", pane_terminal: "term_w1p9", pane_opened: false });
  expect(workerFile("piece-b", "pane.json")).toMatchObject({ owed: false, sent: false });
  // A harness that takes no id from routr has none kept; neither has an agent a launch adopted in a pane.
  await launch(["--subscription", "codex", "--name", "piece-b2", "--model", "gpt-6-luna", "--task", "Fix the parser. Verify with bun test."], inSession(fakeHerdr({ kind: "codex" })));
  expect(workerFile("piece-b2")).not.toHaveProperty("pane_session");
  const adopting = fakeHerdr({ reply: (a) => (a[0] === "agent" && a[1] === "get" && a[2] === "w1:p8" ? herdrOK({ agent: { agent: "claude", agent_status: "idle", interactive_ready: true, cwd: process.cwd(), terminal_id: "term_w1p8" } }) : a[1] === "prompt" ? herdrOK({}) : undefined) });
  await launch([...named("piece-b3"), "--pane", "w1:p8", "--cwd", process.cwd(), "--task", "Fix the parser. Verify with bun test."], inSession(adopting));
  expect(workerFile("piece-b3")).toMatchObject({ pane: "w1:p8", pane_opened: false });
  expect(workerFile("piece-b3")).not.toHaveProperty("pane_session");
});

test("a pane launch with no terminal id from herdr writes no record, and says to follow the worker by its pane", async () => {
  const f = fakeHerdr({ reply: (a) => (a[0] === "pane" && a[1] === "get" ? herdrOK({ pane: { pane_id: a[2] } }) : undefined) });
  const r = await launch([...named("piece-c"), "--task", "Task"], f.deps);
  expect(r).toMatchObject({ ok: true, state: "prompted" });
  expect(r.worker).toBeUndefined();
  expect(existsSync(join(process.env.HOME, ".local/state/routr/workers", "piece-c"))).toBe(false);
  expect(instructions(r)).toContain("herdr did not say which terminal is in that pane, so routr's wait and send do not reach piece-c: follow it by its pane, w1:p2, with herdr.");
  expect(cleanupStep(r)?.argv).toEqual(["routr", "cleanup", "--pane", "w1:p2"]);
});

test("a name is one worker: a pane launch is refused, before any pane is opened, while that name is another worker's", async () => {
  await launch([...named("piece-d"), "--task", "Task"], inSession(fakeHerdr()));
  const first = workerFile("piece-d");
  const opens = (f) => f.calls.filter((a) => ["split", "start", "prompt", "run", "create"].includes(a[1]));
  // It still runs in its pane.
  const live = fakeHerdr({ reply: (a) => (a[0] === "agent" && a[1] === "get" && a[2] === "w1:p2" ? herdrOK({ agent: { agent: "claude", agent_status: "working", terminal_id: "term_w1p2" } }) : undefined) });
  const taken = await relaunch([...named("piece-d"), "--task", "Task"], inSession(live));
  expect(taken).toMatchObject({ ok: false, state: "failed" });
  expect(taken.error).toBe("a worker named piece-d runs in pane w1:p2; wait for it (routr wait --name piece-d), then finish it with routr cleanup --worker piece-d, or choose another --name");
  expect([opens(live), workerFile("piece-d").id]).toEqual([[], first.id]);
  // It runs in another herdr session: not seen from here, and not replaced.
  const elsewhere = fakeHerdr(), unseen = await relaunch([...named("piece-d"), "--task", "Task"], inSession(elsewhere, "/tmp/herdr-b.sock"));
  expect(unseen.error).toContain("a worker named piece-d exists and cannot be seen from here (piece-d runs in a pane of another herdr session");
  expect([opens(elsewhere), workerFile("piece-d").id]).toEqual([[], first.id]);
  // Its pane is gone (the lead closed it with herdr, which routr is not told of): the name is free, and the record replaced.
  const again = await relaunch([...named("piece-d"), "--task", "Task"], inSession(fakeHerdr()));
  expect(again).toMatchObject({ ok: true, state: "prompted", worker: { name: "piece-d" } });
  expect(workerFile("piece-d").id).not.toBe(first.id);
  // A worker of another kind holds the name: refused as a headless or terminal launch refuses it.
  const dir = join(process.env.HOME, ".local/state/routr/workers", "piece-e");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "worker.json"), JSON.stringify({ format: 1, id: "a".repeat(32), name: "piece-e", backend: "headless", kind: "claude", model: "m", effort: null, cwd: "/w", created_at: new Date().toISOString(), carriers: {} }));
  const held = fakeHerdr(), refused = await relaunch([...named("piece-e"), "--task", "Task"], inSession(held));
  expect(refused.error).toBe("a worker named piece-e exists; finish it with routr cleanup --worker piece-e, or choose another --name");
  expect(held.calls).toEqual([]);
});

test("a launch that finishes an earlier one in its own pane keeps what that launch recorded: that routr opened the pane, and its worktree; the place it was launched from becomes this launch's", async () => {
  const here = process.cwd(), dir = join(process.env.HOME, ".local/state/routr/workers", "piece-f");
  mkdirSync(dir, { recursive: true });
  const worktree = { branch: "piece-f", path: here, source: "/repo", folder: "1:2:3" };
  const prior = { format: 1, id: "b".repeat(32), name: "piece-f", backend: "pane", kind: "claude", model: "sonnet", effort: null, cwd: here, created_at: new Date().toISOString(), carriers: {},
    worktree, pane: "w5:p2", pane_terminal: "term_w5p2", pane_opened: true, herdr_socket: "/tmp/herdr-a.sock", pane_session: "3f0c2c5e-8a0b-4c1d-9e2f-1a2b3c4d5e6f",
    lead: { in: "pane", id: "w9:p9", session: "0".repeat(12) } }; // another lead's launch
  writeFileSync(join(dir, "worker.json"), JSON.stringify(prior));
  writeFileSync(join(dir, "pane.json"), JSON.stringify({ turns: 0, owed: false, sent: false, seq: null, startup: true })); // that launch stopped at a question: no task handed over
  const f = fakeHerdr({ reply: (a) => (a[0] === "agent" && a[1] === "get" && a[2] === "w5:p2" ? herdrOK({ agent: { agent: "claude", agent_status: "idle", interactive_ready: true, cwd: here, terminal_id: "term_w5p2" } }) : a[1] === "prompt" ? herdrOK({}) : undefined) });
  const mine = { ...inSession(f), env: { ...inSession(f).env, HERDR_PANE_ID: "w5:p1" } };
  const r = await relaunch([...named("piece-f"), "--pane", "w5:p2", "--cwd", here, "--task", "Task"], mine);
  expect(r).toMatchObject({ ok: true, state: "prompted", pane: "w5:p2", worker: { name: "piece-f", backend: "pane" } });
  const now = workerFile("piece-f");
  expect(now.id).not.toBe(prior.id);
  // The worker is this launch's now: the wait with no names run from where this launch was run covers it.
  expect(now.lead).toEqual({ in: "pane", id: "w5:p1", session: createHash("sha256").update("/tmp/herdr-a.sock").digest("hex").slice(0, 12) });
  // and the session id that launch started the harness under, which is still the agent's unless herdr says otherwise at cleanup.
  expect(now).toMatchObject({ pane: "w5:p2", pane_terminal: "term_w5p2", pane_opened: true, worktree, pane_session: prior.pane_session });
  expect(workerFile("piece-f", "pane.json").owed).toBe(true);
  expect(cleanupStep(r)?.argv).toEqual(["routr", "cleanup", "--worker", "piece-f"]);
});

test("a session that held an earlier run's turns is no worker's to ask about: a launch that adopts an agent takes the kept id from every record naming its terminal", async () => {
  const here = process.cwd(), S1 = "3f0c2c5e-8a0b-4c1d-9e2f-1a2b3c4d5e6f", root = join(process.env.HOME, ".local/state/routr/workers");
  const earlier = (name, pane, turns, over = {}) => {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    mkdirSync(join(root, name), { mode: 0o700 });
    const w = { format: 1, id: "c".repeat(32), name, backend: "pane", kind: "claude", model: "sonnet", effort: null, cwd: here, created_at: new Date().toISOString(), carriers: {},
      pane, pane_terminal: `term_${pane.replace(":", "")}`, pane_opened: true, herdr_socket: "/tmp/herdr-a.sock", pane_session: S1, ...over };
    writeFileSync(join(root, name, "worker.json"), JSON.stringify(w));
    writeFileSync(join(root, name, "pane.json"), JSON.stringify(turns));
    return w;
  };
  const idleIn = (pane, seen = {}) => fakeHerdr({ reply: (a) => {
    if (a[0] === "agent" && a[1] === "get" && a[2] === pane) return herdrOK({ agent: { agent: "claude", agent_status: "idle", interactive_ready: true, cwd: here, terminal_id: `term_${pane.replace(":", "")}` } });
    if (seen.silent && a[0] === "pane" && a[1] === "get") return herdrError("timeout");
    if (a[1] === "prompt") { if (seen.name) seen.atPrompt = workerFile(seen.name).pane_session ?? null; return herdrOK({}); }
    return undefined;
  } });
  // The same name, into its own pane, after turns: a new run in the old session. The new record keeps no id.
  earlier("piece-s1", "w6:p2", { turns: 3, owed: false, sent: true, seq: 9 });
  const again = await relaunch([...named("piece-s1"), "--pane", "w6:p2", "--cwd", here, "--task", "Task"], inSession(idleIn("w6:p2")));
  expect(again).toMatchObject({ ok: true, state: "prompted", worker: { name: "piece-s1" } });
  expect(workerFile("piece-s1")).toMatchObject({ pane: "w6:p2", pane_opened: true });
  expect(workerFile("piece-s1")).not.toHaveProperty("pane_session");
  // Another name, into a worker's pane: that worker's record loses the id before the task is sent, and keeps the rest.
  const a = earlier("piece-s2", "w6:p3", { turns: 1, owed: false, sent: true, seq: 4 }), seen = { name: "piece-s2" };
  const other = await relaunch([...named("piece-s3"), "--pane", "w6:p3", "--cwd", here, "--task", "Fix the parser. Verify with bun test."], inSession(idleIn("w6:p3", seen)));
  expect(other).toMatchObject({ ok: true, state: "prompted", worker: { name: "piece-s3" } });
  expect(seen.atPrompt).toBeNull();
  const rest = { ...a }; delete rest.pane_session;
  expect(workerFile("piece-s2")).toEqual(rest);
  expect(workerFile("piece-s3")).not.toHaveProperty("pane_session");
  // herdr does not say which terminal the pane holds: the id still goes, by the terminal it named for the agent.
  earlier("piece-s6", "w6:p6", { turns: 1, owed: false, sent: true, seq: 4 });
  const blind = { name: "piece-s6", silent: true };
  expect(await relaunch([...named("piece-s7"), "--pane", "w6:p6", "--cwd", here, "--task", "Task"], inSession(idleIn("w6:p6", blind)))).toMatchObject({ ok: true, state: "prompted" });
  expect([blind.atPrompt, "pane_session" in workerFile("piece-s6")]).toEqual([null, false]);
  // A record that cannot be read, or whose lock another command holds, may be that agent's worker: nothing is sent.
  const sent = (f) => f.calls.some((a) => a[1] === "prompt");
  earlier("piece-s8", "w6:p8", { turns: 1, owed: false, sent: true, seq: 4 });
  mkdirSync(join(root, "piece-bad"), { recursive: true }); writeFileSync(join(root, "piece-bad", "worker.json"), "{ not json");
  const unread = idleIn("w6:p8"), refused = await relaunch([...named("piece-s9"), "--pane", "w6:p8", "--cwd", here, "--task", "Task"], inSession(unread));
  expect([refused.ok, refused.state, sent(unread)]).toEqual([false, "failed", false]);
  expect(refused.error).toContain("the record of worker piece-bad could not be read");
  expect(refused.error).toContain("nothing was sent");
  rmSync(join(root, "piece-bad"), { recursive: true, force: true });
  const held = idleIn("w6:p8");
  const locked = await recordStore().lock("piece-s8", () => relaunch([...named("piece-s9"), "--pane", "w6:p8", "--cwd", here, "--task", "Task"], inSession(held)));
  expect([locked.ok, locked.state, sent(held), workerFile("piece-s8").pane_session]).toEqual([false, "failed", false, S1]);
  expect(locked.error).toContain("the worker lock for piece-s8 is held by another routr command");
  // A harness started anew in the shell an earlier launch's harness left: this launch's own id, never the earlier
  // one; and none where the harness takes none from routr.
  earlier("piece-s4", "w6:p4", { turns: 0, owed: false, sent: false, seq: null, startup: true });
  const fresh = await relaunch([...named("piece-s4"), "--pane", "w6:p4", "--cwd", here, "--task", "Task"], inSession(fakeHerdr()));
  expect(fresh).toMatchObject({ ok: true, state: "prompted" });
  expect(workerFile("piece-s4").pane_session).toBe(fresh.start.argv[fresh.start.argv.indexOf("--session-id") + 1]);
  expect(workerFile("piece-s4").pane_session).not.toBe(S1);
  earlier("piece-s10", "w6:p10", { turns: 0, owed: false, sent: false, seq: null, startup: true });
  expect(await relaunch(["--subscription", "codex", "--name", "piece-s10", "--model", "gpt-6-luna", "--pane", "w6:p10", "--cwd", here, "--task", "Task"], inSession(fakeHerdr({ kind: "codex" })))).toMatchObject({ ok: true, state: "prompted" });
  expect(workerFile("piece-s10")).toMatchObject({ kind: "codex", pane: "w6:p10" });
  expect(workerFile("piece-s10")).not.toHaveProperty("pane_session");
  // A kept id that is not a session id is not carried on.
  earlier("piece-s5", "w6:p5", { turns: 0, owed: false, sent: false, seq: null, startup: true }, { pane_session: "not an id" });
  await relaunch([...named("piece-s5"), "--pane", "w6:p5", "--cwd", here, "--task", "Task"], inSession(idleIn("w6:p5")));
  expect(workerFile("piece-s5")).not.toHaveProperty("pane_session");
}, 30000); // the held lock is waited on for 5 s before the launch gives up


test("what a pane launch notes of its task: taken (a turn is owed), submitted and not seen taken, or not submitted at all", async () => {
  // It asks a question right after taking its task: herdr saw it take it.
  let prompted = false;
  const asks = fakeHerdr({ reply: (a) => { if (a[1] === "prompt") { prompted = true; return herdrOK({}); } if (prompted && a[0] === "agent" && a[1] === "get") return herdrOK({ agent: { agent: "claude", agent_status: "blocked", interactive_ready: false } }); } });
  const asked = await launch([...named("piece-g"), "--task", "Task"], inSession(asks));
  expect(asked).toMatchObject({ state: "needs_input", needs_input: { herdr: { state: "blocked" } }, worker: { name: "piece-g" } });
  expect(workerFile("piece-g", "pane.json")).toEqual({ turns: 0, owed: true, sent: true, seq: null });
  // The task was sent once and herdr never saw the agent start: submitted, with no turn owed.
  let sent = false;
  const quiet = fakeHerdr({ reply: (a) => { if (a[1] === "prompt") { sent = true; return herdrError("agent_prompt_stalled"); } if (sent && a[1] === "wait") return herdrError("timeout"); } });
  const unconfirmed = await launch([...named("piece-h"), "--task", "Task", "--timeout", "4000ms"], inSession(quiet));
  expect(unconfirmed).toMatchObject({ state: "needs_input", worker: { name: "piece-h" } });
  expect(unconfirmed.needs_input.why).toContain("has not started within the timeout");
  expect(workerFile("piece-h", "pane.json")).toEqual({ turns: 0, owed: false, sent: true, seq: null, uncertain: true });
  // It stopped at a startup question before any task: nothing submitted.
  const trust = fakeHerdr({ trust: "Do you trust the files in this folder?\n❯ 1. Yes, proceed", notReady: true });
  const stopped = await launch([...named("piece-i"), "--task", "Task"], inSession(trust));
  expect(stopped).toMatchObject({ state: "needs_input", worker: { name: "piece-i" } });
  expect(workerFile("piece-i", "pane.json")).toEqual({ turns: 0, owed: false, sent: false, seq: null, startup: true }); // which a fresh launch into its folder may take over
});

// ---- what a review of the pane worker found (pull request 211) -------------------------------------------------------

test("two pane launches under one name cannot both go on: the name is taken before a pane is opened", async () => {
  let second = null;
  // While the first launch is splitting its pane, a second launch under the same name runs to its end.
  const racing = fakeHerdr(), first = fakeHerdr({ reply: async (a) => { if (a[1] === "split" && !second) second = await relaunch([...named("piece-j"), "--task", "Task"], inSession(racing)); } });
  const won = await launch([...named("piece-j"), "--task", "Task"], inSession(first));
  expect(won).toMatchObject({ ok: true, state: "prompted", worker: { name: "piece-j" } });
  expect(second).toMatchObject({ ok: false, state: "failed", error: "a worker named piece-j exists; finish it with routr cleanup --worker piece-j, or choose another --name" });
  expect(racing.calls.filter((a) => ["split", "start", "prompt"].includes(a[1]))).toEqual([]);
  expect(workerFile("piece-j").pane_terminal).toBe("term_w1p2");
});

test("a launch that leaves nothing behind gives its name back", async () => {
  const dir = join(process.env.HOME, ".local/state/routr/workers", "piece-k");
  const refused = await launch([...named("piece-k"), "--task", "Task"], inSession(fakeHerdr({ reply: (a) => (a[1] === "split" ? herdrError("split_failed") : undefined) })));
  expect([refused.state, existsSync(dir)]).toEqual(["failed", false]);
  expect((await relaunch([...named("piece-k"), "--task", "Task"], inSession(fakeHerdr()))).state).toBe("prompted");
});

test("a pane whose terminal changed between the launch's start and its record is not written down as the worker", async () => {
  let asked = 0;
  const f = fakeHerdr({ reply: (a) => (a[0] === "pane" && a[1] === "get" ? herdrOK({ pane: { pane_id: a[2], terminal_id: ++asked === 1 ? "term_first" : "term_later" } }) : undefined) });
  const r = await launch([...named("piece-l"), "--task", "Task"], inSession(f));
  expect(r).toMatchObject({ ok: true, state: "prompted" });
  expect(r.worker).toBeUndefined();
  expect(instructions(r)).toContain("that pane holds another terminal than the one this launch started in, so routr's wait and send do not reach piece-l");
  expect(existsSync(join(process.env.HOME, ".local/state/routr/workers", "piece-l"))).toBe(false);
});

test("a worktree launch stopped at its shell's own question, before any harness, still records its pane and worktree, and the launch that carries on keeps them", async () => {
  const path = process.cwd(), asks = { text: "found '.env' file. Source it? ([y]es/[N]o/[a]lways/n[e]ver)" };
  const first = worktreeHerdr(path, { also: (a) => (a[1] === "read" ? herdrOK(asks) : undefined) });
  const stopped = await launch([...named("piece-m"), "--cwd", "/", "--worktree", "piece-m", "--task-file", SCRIPT], inSession(first));
  expect(stopped).toMatchObject({ state: "needs_input", pane: "w5:p2", worker: { name: "piece-m", backend: "pane" } });
  expect(first.calls.some((a) => a[1] === "start")).toBe(false);
  const recorded = workerFile("piece-m");
  expect(recorded).toMatchObject({ pane: "w5:p2", pane_terminal: "term_w5p2", pane_opened: true, worktree: { branch: "piece-m", path, source: resolve("/") } });
  expect(workerFile("piece-m", "pane.json")).toMatchObject({ owed: false, sent: false });
  expect(cleanupStep(stopped)?.argv).toEqual(["routr", "cleanup", "--worker", "piece-m"]);
  // The question answered, launch's own next step carries on in that pane, with no --worktree: the record keeps both.
  const rerun = stopped.next.find((n) => n.kind === "run" && n.argv[1] === "launch");
  expect(rerun.argv).toEqual(expect.arrayContaining(["--pane", "w5:p2"]));
  expect(rerun.argv).not.toContain("--worktree");
  const on = fakeHerdr({ reply: (a) => (a[0] === "pane" && a[1] === "list" ? herdrOK({ panes: [{ pane_id: "w5:p2", terminal_id: "term_w5p2" }] }) : a[1] === "process-info" ? shellInfo([{ pid: 1, cwd: path }]) : undefined) });
  const done = await rawLaunch(rerun.argv.slice(2), inSession(on));
  expect(done).toMatchObject({ ok: true, state: "prompted", pane: "w5:p2", worker: { name: "piece-m" } });
  expect(workerFile("piece-m")).toMatchObject({ pane_opened: true, worktree: { branch: "piece-m", path } });
  expect(workerFile("piece-m").id).not.toBe(recorded.id);
});

test("a taskless worker's count starts from herdr's number at launch, so a turn it takes before any wait is seen", async () => {
  const f = fakeHerdr({ reply: (a) => (a[0] === "agent" && a[1] === "get" && f.calls.some((c) => c[1] === "start") ? herdrOK({ agent: { agent: "claude", agent_status: "idle", interactive_ready: true, terminal_id: "term_w1p2", state_change_seq: 41 } }) : undefined) });
  const r = await launch(named("piece-n"), inSession(f));
  expect(r).toMatchObject({ ok: true, state: "ready", worker: { name: "piece-n" } });
  expect(workerFile("piece-n", "pane.json")).toEqual({ turns: 0, owed: false, sent: false, seq: 41 });
});

test("a pane worker that has ended keeps its name while the worktree launch made for it is still there", async () => {
  const dir = join(process.env.HOME, ".local/state/routr/workers", "piece-o"), tree = scratch("left-tree");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "worker.json"), JSON.stringify({ format: 1, id: "c".repeat(32), name: "piece-o", backend: "pane", kind: "claude", model: "sonnet", effort: null, cwd: tree, created_at: new Date().toISOString(), carriers: {},
    worktree: { branch: "piece-o", path: tree, source: "/repo", folder: "1:2:3" }, pane: "w5:p2", pane_terminal: "term_w5p2", pane_opened: true, herdr_socket: "/tmp/herdr-a.sock" }));
  const f = fakeHerdr(), r = await relaunch([...named("piece-o"), "--task", "Task"], inSession(f));
  expect(r.error).toBe("a worker named piece-o has ended and its worktree is still there; finish it with routr cleanup --worker piece-o, or choose another --name");
  expect([f.calls.some((a) => a[1] === "split"), existsSync(join(dir, "worker.json"))]).toEqual([false, true]);
  // Its worktree gone, the record gives way as any ended pane worker's does.
  rmSync(tree, { recursive: true, force: true });
  expect((await relaunch([...named("piece-o"), "--task", "Task"], inSession(fakeHerdr()))).state).toBe("prompted");
});

// ---- the second pass of that review ------------------------------------------------------------------------------

test("a prompt herdr refused to type, into an agent already at a question, is no task submitted", async () => {
  let tried = false;
  const f = fakeHerdr({ reply: (a) => { if (a[1] === "prompt") { tried = true; return herdrError("agent_blocked"); } if (tried && a[0] === "agent" && a[1] === "get") return herdrOK({ agent: { agent: "claude", agent_status: "blocked", interactive_ready: false } }); } });
  const r = await launch([...named("piece-p"), "--task", "Task"], inSession(f));
  expect(r).toMatchObject({ state: "needs_input", worker: { name: "piece-p" } });
  expect(workerFile("piece-p", "pane.json")).toEqual({ turns: 0, owed: false, sent: false, seq: null, startup: true });
  expect(r.needs_input.why).toContain("herdr typed nothing: the task was not sent");
});

test("an adopted agent gets the task only while its pane still holds the terminal launch judged", async () => {
  const here = process.cwd();
  const f = fakeHerdr({ reply: (a) => (a[0] === "agent" && a[1] === "get" && a[2] === "w1:p9" ? herdrOK({ agent: { agent: "claude", agent_status: "idle", interactive_ready: true, cwd: here, terminal_id: "term_judged" } }) : undefined) });
  const r = await launch([...named("piece-q"), "--pane", "w1:p9", "--cwd", here, "--task", "Task"], inSession(f));
  expect(r).toMatchObject({ ok: false, state: "failed", error: "pane w1:p9 changed hands while launch was looking at it; nothing was sent" });
  expect(f.calls.some((a) => a[1] === "prompt")).toBe(false);
  expect(existsSync(join(process.env.HOME, ".local/state/routr/workers", "piece-q"))).toBe(false);
});

test("a launch stopped at a startup question gives its name to a fresh launch into the same folder, which keeps its worktree and says its pane is left", async () => {
  const here = process.cwd(), dir = join(process.env.HOME, ".local/state/routr/workers", "piece-r");
  const stoppedAt = (turns) => {
    rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "worker.json"), JSON.stringify({ format: 1, id: "d".repeat(32), name: "piece-r", backend: "pane", kind: "claude", model: "sonnet", effort: null, cwd: here, created_at: new Date().toISOString(), carriers: {},
      worktree: { branch: "piece-r", path: here, source: "/repo", folder: "1:2:3" }, pane: "w1:p7", pane_terminal: "term_w1p7", pane_opened: true, herdr_socket: "/tmp/herdr-a.sock" }));
    if (turns) writeFileSync(join(dir, "pane.json"), JSON.stringify(turns));
  };
  const at = (status) => fakeHerdr({ reply: (a) => (a[0] === "agent" && a[1] === "get" && a[2] === "w1:p7" ? (status ? herdrOK({ agent: { agent: "claude", agent_status: status, terminal_id: "term_w1p7" } }) : herdrError("agent_not_found"))
    : a[0] === "pane" && a[1] === "list" ? herdrOK({ panes: [{ pane_id: "w1:p7", terminal_id: "term_w1p7" }] }) : undefined) });
  const go = (f, cwd = here) => relaunch([...named("piece-r"), "--cwd", cwd, "--task", "Task"], inSession(f));
  const stopped = { turns: 0, owed: false, sent: false, seq: null, startup: true };
  // Not handed over without that launch's own word for it: a worker that has its task, one launched with none (it may
  // be at work on what the lead typed), a turn file that cannot be read, one at work, one in another folder.
  for (const [turns, status, cwd] of [[{ ...stopped, owed: true, sent: true }, "idle"], [{ turns: 0, owed: false, sent: false, seq: null }, "idle"], [null, "idle"], [stopped, "working"], [stopped, "blocked"], [stopped, "idle", "/"]]) {
    stoppedAt(turns);
    const f = at(status), r = await go(f, cwd);
    expect([JSON.stringify(turns), status, r.state, r.error]).toEqual([JSON.stringify(turns), status, "failed", "a worker named piece-r runs in pane w1:p7; wait for it (routr wait --name piece-r), then finish it with routr cleanup --worker piece-r, or choose another --name"]);
    expect(f.calls.some((a) => a[1] === "split")).toBe(false);
  }
  // Stopped at its question and idle since: the fresh launch takes over, keeps the worktree, and says the pane is left.
  stoppedAt(stopped);
  const r = await go(at("idle"));
  expect(r).toMatchObject({ ok: true, state: "prompted", pane: "w1:p2", worker: { name: "piece-r" } });
  expect(workerFile("piece-r")).toMatchObject({ pane: "w1:p2", pane_opened: true, worktree: { branch: "piece-r", path: here } });
  expect(instructions(r)).toContain("Pane w1:p7, where the earlier launch of piece-r stopped, is left as it is: close it once nothing in it is needed. herdr pane close w1:p7");
  // The question just answered: herdr's state still says blocked, and its reading of the screen says idle.
  for (const [reads, state] of [["idle", "prompted"], ["blocked", "failed"]]) {
    stoppedAt(stopped);
    const f = fakeHerdr({ reply: (a) => (a[0] === "agent" && a[1] === "get" && a[2] === "w1:p7" ? herdrOK({ agent: { agent: "claude", agent_status: "blocked", terminal_id: "term_w1p7" } }) : a[1] === "explain" && a[2] === "w1:p7" ? { ok: true, data: { state: reads } } : undefined) });
    expect([reads, (await go(f)).state]).toEqual([reads, state]);
  }
  // While that screen was read, the pane changed hands or the worker got a task: it is not given away.
  for (const meanwhile of ["moved", "tasked"]) {
    stoppedAt(stopped);
    let read = false;
    const f = fakeHerdr({ reply: (a) => {
      if (a[1] === "explain" && a[2] === "w1:p7") { read = true; if (meanwhile === "tasked") writeFileSync(join(dir, "pane.json"), JSON.stringify({ ...stopped, owed: true, sent: true })); return { ok: true, data: { state: "idle" } }; }
      const moved = read && meanwhile === "moved", agent = (terminal_id, agent_status) => herdrOK({ agent: { agent: "claude", agent_status, terminal_id } });
      if (a[0] === "agent" && a[1] === "get" && a[2] === "w1:p7") return moved ? agent("term_other", "idle") : agent("term_w1p7", "blocked");
      if (a[0] === "agent" && a[1] === "get" && a[2] === "w1:p8") return agent("term_w1p7", "blocked");
      return a[0] === "pane" && a[1] === "list" ? herdrOK({ panes: [{ pane_id: moved ? "w1:p8" : "w1:p7", terminal_id: "term_w1p7" }] }) : undefined;
    } });
    expect([meanwhile, (await go(f)).error]).toEqual([meanwhile, expect.stringContaining("a worker named piece-r runs in pane w1:p7")]);
  }
  // Its harness ended at the question (the answer was "No, exit"): the same, with its worktree still there.
  stoppedAt(stopped);
  const again = await go(at(null));
  expect(again).toMatchObject({ ok: true, state: "prompted", worker: { name: "piece-r" } });
  expect(workerFile("piece-r")).toMatchObject({ worktree: { branch: "piece-r", path: here } });
  // Its pane closed by the lead since: the same, and there is no pane left to say anything of.
  stoppedAt(stopped);
  const closed = await go(fakeHerdr({ reply: (a) => (a[0] === "agent" && a[1] === "get" && a[2] === "w1:p7" ? herdrError("pane_not_found") : undefined) }));
  expect(closed).toMatchObject({ ok: true, state: "prompted", worker: { name: "piece-r" } });
  expect(workerFile("piece-r")).toMatchObject({ worktree: { branch: "piece-r", path: here } });
  expect(instructions(closed)).not.toContain("is left as it is");
  // A wait noted herdr's number once the question was answered, and the number has grown since: it has worked at
  // something routr did not send, so it is a worker running, not a launch to carry on.
  stoppedAt({ ...stopped, seq: 20 });
  const worked = fakeHerdr({ reply: (a) => (a[0] === "agent" && a[1] === "get" && a[2] === "w1:p7" ? herdrOK({ agent: { agent: "claude", agent_status: "idle", terminal_id: "term_w1p7", state_change_seq: 22 } }) : a[0] === "pane" && a[1] === "list" ? herdrOK({ panes: [{ pane_id: "w1:p7", terminal_id: "term_w1p7" }] }) : undefined) });
  expect((await go(worked)).error).toContain("a worker named piece-r runs in pane w1:p7");
});
