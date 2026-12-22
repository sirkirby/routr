// ledger.ts: record, assess, subagent rows, projects
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { appendRow, briefSha, closeEntry, judgeEntry, launchEntry, read, runOfLaunch, toEntry } from "../../src/ledger/ledger.ts";
import { cliEnv, row, scratch, SCRIPT } from "../helpers.mjs";

test("record --launch judges and revises the selected run, checking optional inputs against the launch", () => {
  const home = scratch("record-launch"), ledger = join(home, "chosen.jsonl"), task = join(home, "task.txt"), adviceFile = join(home, "advice.json"), report = join(home, "report.txt");
  const text = "Private task text from launch", advice = { id: "aa112233", brief_sha: briefSha(text), mode: "dispatch", level: "standard" };
  writeFileSync(task, text); writeFileSync(adviceFile, JSON.stringify(advice));
  writeFileSync(report, "Private report text from the worker\nSUBAGENTS: verify fixture → basic → small → low\n");
  const at = Date.now() - 60000;
  const start = launchEntry(advice, { launch_id: randomUUID(), project: "launch-project", subscription: "codex", model: "worker", effort: "high", at });
  const closed = closeEntry(start, { end: "cleaned_up", ended_at: at + 45000, sends: [at + 10000] });
  const open = launchEntry({ id: "ab12cd34" }, { launch_id: randomUUID(), project: "launch-project", subscription: "codex", at });
  for (const r of [start, closed, open]) expect(appendRow(r, ledger)).toBe(true);
  const base = ["record", "--launch", start.launch_id, "--ledger", ledger];
  const cli = (args) => {
    const r = Bun.spawnSync([process.execPath, SCRIPT, ...args], { stdin: "ignore", cwd: home, env: cliEnv(home) });
    expect(r.exitCode).toBe(0);
    return JSON.parse(r.stdout.toString());
  };
  expect(cli([...base, "--verdict", "done"]).error).toContain("record requires --check");
  expect(cli([...base, "--check", "pass"]).error).toContain("record requires --verdict");
  expect(cli([...base, "--verdict", "private free text", "--check", "pass"]).error).toContain("--verdict takes");
  const first = cli([...base, "--verdict", "partial", "--check", "none"]);
  expect(first).toMatchObject({ ok: true, id: advice.id, run_id: start.run_id, ledger, unjudged: 1 });
  expect(first.next.find((n) => n.template)?.template).toContain(`routr record --launch ${start.launch_id} --verdict <done|partial|blocked> --check <pass|fail|none> --note <note> --ledger`);
  expect(runOfLaunch(read(ledger), start.launch_id)).toMatchObject({ project: "launch-project", outcome: { attempts: 2, seconds: expect.any(Number) } });
  const successful = [...base, "--verdict", "done", "--check", "pass"];
  for (const [flag, value, reason] of [
    ["--subscription", "claude", "different subscription"], ["--model", "other", "different model"],
    ["--effort", "low", "different effort"], ["--project", "other-project", "different project"], ["--run-id", open.run_id, "differs from the run"],
  ]) expect(cli([...successful, flag, value]).error).toContain(reason);
  expect(cli([...successful, "--model"]).error).toContain("--model requires a value");
  expect(cli([...successful, "--run-id", start.run_id, "--run-id", open.run_id]).error).toContain("--run-id was given more than once");
  expect(cli(["record", "--launch", start.launch_id, "--verdict", "done", "--check", "pass", "--config", "--ledger", ledger]).error).toContain("--ledger cannot be a value");
  writeFileSync(task, "different task");
  expect(cli([...successful, "--task-file", task]).error).toContain("different text");
  writeFileSync(task, text);
  writeFileSync(adviceFile, JSON.stringify({ ...advice, id: "abcd1234" }));
  expect(cli([...successful, "--advice", adviceFile]).error).toContain("different id");
  expect(read(ledger)).toHaveLength(4);
  writeFileSync(adviceFile, JSON.stringify(advice));
  expect(cli([...successful, "--advice", adviceFile, "--task-file", task, "--subscription", "codex", "--model", "worker", "--effort", "high", "--run-id", start.run_id,
    "--level", "strong", "--cause", "execution", "--cause-detail", "copied-existing-code", "--note", "checked", "--attempts", "3", "--seconds", "37", "--report", report,
    "--subagent", "check outcomes -> basic -> small"]).run_id).toBe(start.run_id);
  const judged = runOfLaunch(read(ledger), start.launch_id);
  expect(judged).toMatchObject({ chose: { level: "strong", subscription: "codex", model: "worker", effort: "high" }, observed: { end: "cleaned_up" },
    outcome: { verdict: "done", check: "pass", attempts: 3, seconds: 37, causes: ["execution"], cause_details: ["copied-existing-code"], note: "checked" },
    subagents: [{ subtask: "verify fixture", advised: "basic", model: "small", effort: "low" }, { subtask: "check outcomes", advised: "basic", model: "small" }] });
  expect(read(ledger)).toHaveLength(5);
  const all = readFileSync(ledger, "utf8");
  for (const secret of [text, "Private report text", home]) expect(all).not.toContain(secret);
});

test("record explains the legacy fallback and can use advice on stdin for a launch without a ledger row", () => {
  const home = scratch("record-old-launch"), launch = randomUUID(), ledger = join(home, "nested", "custom-ledger.jsonl");
  const oldHistory = join(home, ".local/state/routr/launch-counts");
  mkdirSync(oldHistory, { recursive: true });
  writeFileSync(join(oldHistory, launch + ".json"), JSON.stringify({ project: "old-project", id: "aabbccdd", subscription: "codex", at: new Date().toISOString() }));
  const base = [process.execPath, SCRIPT, "record", "--launch", launch, "--ledger", ledger, "--verdict", "done", "--check", "pass"];
  const opts = { env: cliEnv(home), cwd: home }, advice = JSON.stringify({ id: "aa112233", brief_sha: briefSha("different work"), level: "standard" });
  const refused = JSON.parse(Bun.spawnSync(base, { ...opts, stdin: "ignore" }).stdout.toString());
  expect(refused.error).toBe(`no row for launch ${launch} in ${ledger}, so record needs --advice, --subscription, --model and --effort`);
  const recorded = JSON.parse(Bun.spawnSync([...base, "--subscription", "codex", "--model", "worker", "--effort", "high", "--project", "lead-project"], { ...opts, stdin: Buffer.from(advice) }).stdout.toString());
  expect(recorded).toMatchObject({ ok: true, id: "aa112233", ledger, unjudged: 0 });
  expect(read(ledger)).toMatchObject([{ launch_id: launch, project: "lead-project", outcome: { verdict: "done" } }]);
  expect(JSON.parse(Bun.spawnSync(base, { ...opts, stdin: "ignore" }).stdout.toString()).run_id).toBe(recorded.run_id);
});

test("assess counts joined judgements, including a no-advice judgement, separately from open and closed unjudged runs", () => {
  const home = scratch("assess-launch"), ledger = join(home, "ledger.jsonl"), at = Date.now() - 20000;
  const start = () => launchEntry({ id: "ab12cd34" }, { launch_id: randomUUID(), subscription: "codex", at });
  const open = start(), closed = start(), done = start();
  const judge = judgeEntry(done, { verdict: "partial", check: "fail", attempts: 2, causes: ["execution"] });
  const legacy = toEntry({ id: "ab123456", level: "standard" }, { subscription: "codex", verdict: "done", check: "pass", attempts: 1, causes: ["none"] });
  const finish = (r) => closeEntry(r, { end: "stopped", ended_at: at + 1000 });
  for (const r of [open, closed, finish(closed), done, judge, finish(judge), legacy]) expect(appendRow(r, ledger)).toBe(true);
  const report = Bun.spawnSync([process.execPath, SCRIPT, "assess", "--ledger", ledger], { env: cliEnv(home) }).stdout.toString();
  expect(report).toContain("2 recorded runs (7 rows) · 1 verified accepted · 1 accepted first pass · 1 execution corrections · 1 not verified accepted");
  expect(report).toContain("2 runs awaiting judgement.");
  expect(report).toContain("1 runs with multiple attempts; 0 unknown");
});
test("parsing of →, ->, none, and malformed lines for subagents", async () => {
  const { parseSubagent, parseReportSubagents } = await import("../../src/ledger/subagents.ts");

  // unicode arrow →
  expect(parseSubagent("Count Python files → basic → haiku")).toEqual({
    subtask: "Count Python files",
    advised: "basic",
    model: "haiku",
  });

  // ascii arrow ->
  expect(parseSubagent("Review runtime.py error handling -> standard -> sonnet")).toEqual({
    subtask: "Review runtime.py error handling",
    advised: "standard",
    model: "sonnet",
  });

  // extra spaces and mixed arrows
  expect(parseSubagent("   Count Python files   →   basic   ->   haiku   ")).toEqual({
    subtask: "Count Python files",
    advised: "basic",
    model: "haiku",
  });

  // a fourth part is the effort; the row keeps its model whether or not it is there
  expect(parseSubagent("Count Python files → basic → haiku → LOW")).toEqual({
    subtask: "Count Python files",
    advised: "basic",
    model: "haiku",
    effort: "low",
  });
  expect(parseSubagent("Review diff -> standard -> sonnet -> default")).toEqual({
    subtask: "Review diff",
    advised: "standard",
    model: "sonnet",
    effort: "default",
  });
  expect(parseSubagent({ subtask: "Count", advised: "basic", model: "haiku", effort: "low" })).toEqual({
    subtask: "Count",
    advised: "basic",
    model: "haiku",
    effort: "low",
  });

  // only a known level after the last arrow is an effort: a model's own arrow and any extra part stay in the model
  expect(parseSubagent("Audit → basic → local->small")).toEqual({ subtask: "Audit", advised: "basic", model: "local->small" });
  expect(parseSubagent("Audit → basic → local->small → low")).toEqual({ subtask: "Audit", advised: "basic", model: "local->small", effort: "low" });
  expect(parseSubagent("Audit → basic → haiku → low → high")).toEqual({ subtask: "Audit", advised: "basic", model: "haiku → low", effort: "high" });

  // none and SUBAGENTS: none
  expect(parseSubagent("none")).toBeNull();
  expect(parseSubagent("SUBAGENTS: none")).toBeNull();
  expect(parseSubagent("  none  ")).toBeNull();
  expect(parseSubagent("SUBAGENTS: none (one line per subagent, or \"none\")")).toBeNull();

  // malformed lines
  expect(parseSubagent("Count Python files")).toEqual({
    subtask: "Count Python files",
    advised: null,
    model: null,
  });
  expect(parseSubagent("Count Python files → medium → haiku")).toEqual({
    subtask: "Count Python files → medium → haiku",
    advised: null,
    model: null,
  });
  expect(parseSubagent("Count Python files -> basic")).toEqual({
    subtask: "Count Python files -> basic",
    advised: null,
    model: null,
  });

  // parsing from report file
  const reportText = [
    "VERDICT: done",
    "SUMMARY: fixed the bugs",
    "CHECKED: bun test",
    "FILES: file.ts",
    "SUBAGENTS: Count Python files → basic → haiku",
    "SUBAGENTS: none",
    "SUBAGENTS: Review runtime.py error handling -> standard -> sonnet",
    "SUBAGENTS: Malformed text without level",
  ].join("\n");

  expect(parseReportSubagents(reportText)).toEqual([
    { subtask: "Count Python files", advised: "basic", model: "haiku" },
    { subtask: "Review runtime.py error handling", advised: "standard", model: "sonnet" },
    { subtask: "Malformed text without level", advised: null, model: null },
  ]);
});

test("record stores only scalar advice fields from a hostile advice file", async () => {
  const { read } = await import("../../src/ledger/ledger.ts");
  const { recordCommand } = await import("../../src/cli/commands.ts");
  const dir = scratch("hostile-advice"), path = join(dir, "advice.json"), ledger = join(dir, "ledger.jsonl");
  const mark = "HOSTILE-ADVICE-MARKER-9f3a", bad = { note: mark };
  writeFileSync(path, JSON.stringify({
    id: "hostile1", brief_sha: "abc", mode: "dispatch", decision_model: "kept",
    level: bad, sure: bad, between: [bad, "basic"], work_type: bad, high_risk: bad, fallback: bad,
    facts: { names_location: { p: bad }, cause_unknown: { p: 0.5 }, [mark]: { p: 1 } },
  }));
  const result = recordCommand({ advice: path, ledger, subscription: "codex", model: "m", effort: "low", verdict: "done", check: "pass" });
  expect(result.ok).toBe(true);
  const row = read(ledger).at(-1);
  expect(row.advised).toEqual({ level: null, sure: null, between: null, work_type: null, high_risk: null, fallback: false, facts: { cause_unknown: 0.5 } });
  expect(row.chose.level).toBeNull();
  expect(JSON.stringify(row)).not.toContain(mark);
});

test("record stores a long model whole, and a revision with the same choice succeeds", async () => {
  const { read } = await import("../../src/ledger/ledger.ts");
  const { recordCommand } = await import("../../src/cli/commands.ts");
  const dir = scratch("long-model"), path = join(dir, "advice.json"), ledger = join(dir, "ledger.jsonl");
  const model = `fixture-${"x".repeat(130)}`;
  expect(model).toHaveLength(138);
  writeFileSync(path, JSON.stringify({ id: "longmodel", brief_sha: "abc", mode: "dispatch", level: "standard", decision_model: "kept", facts: {} }));
  const args = { advice: path, ledger, subscription: "codex", model, effort: "low", project: "fixture" };
  const first = recordCommand({ ...args, verdict: "partial", check: "fail" });
  expect(first.ok).toBe(true);
  expect(read(ledger).at(-1).chose.model).toBe(model);
  const revised = recordCommand({ ...args, verdict: "done", check: "pass", run_id: first.run_id });
  expect(revised.ok).toBe(true);
  expect(read(ledger).map((e) => e.chose.model)).toEqual([model, model]);
});

test("toEntry stores subagents correctly and never stores brief or report text", async () => {
  const { toEntry } = await import("../../src/ledger/ledger.ts");
  const advice = {
    id: "a1b2c3d4",
    ts: "2026-09-21T12:00:00.000Z",
    mode: "dispatch",
    question_set: "r3",
    brief_sha: "123456789abc",
    brief_chars: 42,
    level: "standard",
    sure: true,
    work_type: "feature",
    high_risk: false,
    facts: { tiny: { p: 0.1 } },
    subscriptions: { ranked: [{ subscription: "codex", usable: 0.8, usage: "live" }] },
  };

  // With subagents
  const entryWithSubagents = toEntry(advice, {
    subscription: "codex",
    model: "gpt-5",
    effort: "medium",
    verdict: "done",
    check: "pass",
    subagents: [
      "Count Python files → basic → haiku",
      "Review runtime.py error handling -> standard -> sonnet",
      "Count Python files → unknownlevel → haiku",
    ],
    report: "/tmp/report.txt",
    brief: "secret brief text",
  });

  expect(entryWithSubagents.subagents).toEqual([
    { subtask: "Count Python files", advised: "basic", model: "haiku" },
    { subtask: "Review runtime.py error handling", advised: "standard", model: "sonnet" },
    { subtask: "Count Python files → unknownlevel → haiku", advised: null, model: null },
  ]);
  expect(entryWithSubagents.brief).toBeUndefined();
  expect(entryWithSubagents.report).toBeUndefined();
  expect(JSON.stringify(entryWithSubagents)).not.toContain("secret brief text");
  expect(JSON.stringify(entryWithSubagents)).not.toContain("/tmp/report.txt");

  // Without subagents
  const entryEmpty = toEntry(advice, {
    subscription: "codex",
    model: "gpt-5",
    effort: "medium",
    verdict: "done",
    check: "pass",
  });
  expect(entryEmpty.subagents).toEqual([]);

  // Subagents with "none"
  const entryNone = toEntry(advice, {
    subscription: "codex",
    model: "gpt-5",
    effort: "medium",
    verdict: "done",
    check: "pass",
    subagents: ["none"],
  });
  expect(entryNone.subagents).toEqual([]);
});

test("assess includes subagent section with counts and models by advised level", async () => {
  const { toEntry } = await import("../../src/ledger/ledger.ts"); const { assess } = await import("../../src/ledger/assessment.ts");
  const advice = {
    id: "a1",
    ts: "2026-09-21T12:00:00.000Z",
    mode: "dispatch",
    question_set: "r3",
    brief_sha: "sha1",
    brief_chars: 20,
    level: "standard",
    sure: true,
    work_type: "refactor",
    high_risk: false,
    facts: {},
    subscriptions: { ranked: [] },
  };

  const entry = toEntry(advice, {
    subscription: "codex",
    model: "m",
    effort: "low",
    verdict: "done",
    check: "pass",
    subagents: [
      "Task 1 → basic → haiku",
      "Task 2 → basic → haiku",
      "Task 3 → basic → haiku",
      "Task 4 → basic → sonnet",
      "Task 5 → standard → sonnet",
      "Task 6 → standard → sonnet → low",
    ],
  });

  const report = assess([entry]);
  expect(report).toContain("subagents: 6 recorded");
  expect(report).toContain("basic: haiku 3, sonnet 1");
  expect(report).toContain("standard: sonnet 1, sonnet low 1");
});

test("old ledger rows without a subagents field assess without error", async () => {
  const { assess } = await import("../../src/ledger/assessment.ts");
  const oldRow = {
    ts: "2026-09-20T10:00:00.000Z",
    id: "old12345",
    asked_at: "2026-09-20T10:00:00.000Z",
    mode: "dispatch",
    question_set: "r3",
    brief_sha: "abc123456789",
    brief_chars: 30,
    advised: { level: "basic", sure: true, work_type: "fix", high_risk: false, fallback: false, facts: {} },
    headroom: {},
    chose: { subscription: "claude", model: "sonnet", effort: "medium", level: "basic" },
    outcome: { verdict: "done", check: "pass", seconds: 12, attempts: 1, note: null },
    // Notice: NO subagents field
  };

  expect(() => assess([oldRow])).not.toThrow();
  const report = assess([oldRow]);
  expect(report).toContain("1 recorded runs");
  expect(report).not.toContain("subagents:");
});

test.each(["utf8", "utf16le"])("CLI round trip for record with repeatable --subagent and a %s report", (encoding) => {
  const tempDir = scratch("record-test");
  const adviceFile = join(tempDir, "advice.json");
  const reportFile = join(tempDir, "report.txt");
  const ledgerFile = join(tempDir, "ledger.jsonl");

  writeFileSync(
    adviceFile,
    JSON.stringify({
      id: "test1234",
      ts: "2026-09-21T12:00:00.000Z",
      mode: "dispatch",
      question_set: "r3",
      brief_sha: "abc",
      brief_chars: 10,
      level: "basic",
      sure: true,
      work_type: "fix",
      high_risk: false,
      facts: {},
      subscriptions: { ranked: [] },
    })
  );

  writeFileSync(
    reportFile,
    [
      "VERDICT: done",
      "SUMMARY: fixed the bug",
      "CHECKED: bun test",
      "FILES: test.js",
      "SUBAGENTS: Count files → basic → haiku",
      "SUBAGENTS: Review diff -> standard -> sonnet",
    ].join("\n"),
    encoding
  );

  // Run record with both --report and repeatable --subagent
  const rec = Bun.spawnSync([
    "bun",
    SCRIPT,
    "record",
    "--advice", adviceFile,
    "--report", reportFile,
    "--subagent", "Extra task → strong → opus",
    "--subagent", "Another extra -> basic -> haiku",
    "--subscription", "codex",
    "--model", "m",
    "--effort", "low",
    "--verdict", "done",
    "--check", "pass",
    "--ledger", ledgerFile,
  ]);
  expect(rec.exitCode).toBe(0);
  const recOut = JSON.parse(rec.stdout.toString().trim());
  expect(recOut.id).toBe("test1234");

  // Read ledger entry
  const entry = JSON.parse(readFileSync(ledgerFile, "utf8").trim());
  expect(entry.subagents).toEqual([
    { subtask: "Count files", advised: "basic", model: "haiku" },
    { subtask: "Review diff", advised: "standard", model: "sonnet" },
    { subtask: "Extra task", advised: "strong", model: "opus" },
    { subtask: "Another extra", advised: "basic", model: "haiku" },
  ]);

  // Run assess
  const ass = Bun.spawnSync(["bun", SCRIPT, "assess", "--ledger", ledgerFile]);
  expect(ass.exitCode).toBe(0);
  const assOut = ass.stdout.toString();
  expect(assOut).toContain("subagents: 4 recorded");
  expect(assOut).toContain("basic: haiku 2");
  expect(assOut).toContain("standard: sonnet 1");
  expect(assOut).toContain("strong: opus 1");

}, 20000); // several CLI spawns: over 5 s when the machine is busy (seen with four test runs at once)

test("assess reports outcomes without treating different tasks and attempts as a model comparison", async () => {
  const { assess } = await import("../../src/ledger/assessment.ts");
  const c = { prefer: { research: "strong" }, subscriptions: { codex: { hardest_work: "standard", reserve: 0.2 } } };
  expect(assess([row(), row()], c)).toContain("Nothing here argues for changing your settings yet");
  const six = Array.from({ length: 6 }, () => row());                       // six research pieces run BELOW the preference, all delivered
  const report = assess(six, c);
  expect(report).toContain("6 verified accepted");
  expect(report).not.toContain("raise hardest_work");
  const struggling = Array.from({ length: 5 }, () => row({ outcome: { verdict: "done", check: "pass", attempts: 2 } }));
  expect(assess(struggling, c)).toContain("5 runs with multiple attempts");
  expect(assess(struggling, c)).not.toContain("stronger default_model");
  expect(assess(struggling, c)).toContain("unknown 0, not recorded 5");
  expect(report).not.toContain("TOO LOW");                                    // the level review is for the lab, not the user
});

test("ledger rows are labelled with their project, a worktree counts as its repository, and the label is never shared", async () => {
  const { projectName, toEntry, shareRows } = await import("../../src/ledger/ledger.ts"); const { assess } = await import("../../src/ledger/assessment.ts");
  const root = scratch("proj");
  mkdirSync(join(root, "acme-api", ".git"), { recursive: true }); mkdirSync(join(root, "acme-api", "src", "deep"), { recursive: true });
  expect(projectName(join(root, "acme-api", "src", "deep"))).toBe("acme-api");
  mkdirSync(join(root, "wt", "fix-branch"), { recursive: true });
  writeFileSync(join(root, "wt", "fix-branch", ".git"), `gitdir: ${join(root, "acme-api", ".git", "worktrees", "fix-branch")}\n`);
  expect(projectName(join(root, "wt", "fix-branch"))).toBe("acme-api");
  const e = toEntry({ id: "x", level: "basic", sure: true, facts: {} }, { project: "acme-api", verdict: "done", check: "pass" });
  expect(e.project).toBe("acme-api");
  expect(JSON.stringify(shareRows([e]))).not.toContain("acme-api");
  const other = toEntry({ id: "x", level: "basic", sure: true, facts: {} }, { project: "site", verdict: "done", check: "pass" });
  expect(assess([e, other])).toContain("by project");
  expect(assess([e])).not.toContain("by project");                        // one project: no breakdown to show
});

test("assess says how long ago each row's latest run started, so an old count is not read as today's habit", async () => {
  const { toEntry } = await import("../../src/ledger/ledger.ts"); const { assess } = await import("../../src/ledger/assessment.ts");
  const now = Date.parse("2026-12-12T12:00:00Z"), day = (days) => new Date(now - days * 86400000).toISOString();
  const run = (model, days, project = "site", over = {}) => ({ ...toEntry({ id: "x", level: "basic", sure: true, facts: {} }, { subscription: "codex", model, project, verdict: "done", check: "pass" }), ts: day(days), ...over });
  const report = assess([run("m-new", 0.5, "api"), run("m-old", 40), run("m-old", 20.2), run("m-mid", 1.5, "api"), { ...run("m-undated", 3, "api"), ts: "never" },
    // A run's time is its launch: a judgement made today of a run launched 200 days ago leaves it 200 days ago.
    run("m-judged-late", 0, "late", { observed: { launched_at: day(200) } }),
    // A time ahead of now is no time: beside it, the row's other run still says how old the row is.
    run("m-ahead", -365, "late"), run("m-ahead", 300, "late"), run("m-ahead", 310, "late"), run("m-ahead", 320, "late")], null, { now });
  const lines = report.split("\n"), line = (name) => lines.find((l) => l.startsWith(`  ${name} `)).replace(/\s+/g, " ").trim();
  const COLUMNS = "runs  accepted  execution corrections  not verified accepted       last run";
  expect(report).toContain(`where your work went            ${COLUMNS}`);
  expect(report).toContain(`by project                      ${COLUMNS}`);
  // The latest of a row's runs, in whole days; a row with no readable time says so.
  expect(["codex · m-old", "codex · m-new", "codex · m-mid", "codex · m-undated", "codex · m-judged-late", "codex · m-ahead", "site", "api", "late"].map(line)).toEqual([
    "codex · m-old 2 2 0 0 20 days ago (too few to read)", "codex · m-new 1 1 0 0 today (too few to read)", "codex · m-mid 1 1 0 0 1 day ago (too few to read)",
    "codex · m-undated 1 1 0 0 unknown (too few to read)", "codex · m-judged-late 1 1 0 0 200 days ago (too few to read)", "codex · m-ahead 4 4 0 0 300 days ago (too few to read)",
    "site 2 2 0 0 20 days ago (too few to read)", "api 3 3 0 0 today (too few to read)", "late 5 5 0 0 200 days ago",
  ]);
  // Both tables list the most runs first, and equal counts in the order the ledger first has them.
  const order = (from, to) => lines.slice(lines.findIndex((l) => l.startsWith(from)) + 1, lines.findIndex((l) => l.startsWith(to)) - 1).map((l) => l.trim().split(/\s{2,}/)[0]);
  expect(order("where your work went", "by project")).toEqual(["codex · m-ahead", "codex · m-old", "codex · m-new", "codex · m-mid", "codex · m-undated", "codex · m-judged-late"]);
  expect(order("by project", "level chosen")).toEqual(["late", "api", "site"]);
  // A project's name is the user's text: one named as an object's own property, or as a number, is a row like any
  // other, and equal counts stay in the ledger's order. A launch time that cannot be the run's (ahead of now, as a
  // bare number reads too) leaves the time it was recorded.
  const odd = assess([run("m", 9, "zeta"), run("m", 8, "constructor"), run("m", 7, "2048"), run("m", 6, "__proto__", { observed: { launched_at: day(-30) } }), run("m", 5, "7", { observed: { launched_at: 12345 } })], null, { now });
  const oddLines = odd.split("\n"), from = oddLines.findIndex((l) => l.startsWith("by project"));
  expect(oddLines.slice(from + 1, from + 6).map((l) => l.replace(/\s+/g, " ").trim())).toEqual(["zeta", "constructor", "2048", "__proto__", "7"].map((name, i) => `${name} 1 1 0 0 ${9 - i} days ago (too few to read)`));
  // A hand edit can leave a project that is not text, and a subagent's model can be any word: both are listed as
  // they read, and the report is still printed.
  const sub = (model) => ({ what: "x", advised: "basic", model });
  const edited = assess([{ ...run("m", 2, "site"), project: 7, subagents: ["constructor", "__proto__", "plain", "plain"].map(sub) }, { ...run("m", 3, "site"), project: { a: 1 } }], null, { now });
  expect(edited.split("\n").filter((l) => /^ {2}(7|\[object Object\]) /.test(l)).map((l) => l.replace(/\s+/g, " ").trim())).toEqual(["7 1 1 0 0 2 days ago (too few to read)", "[object Object] 1 1 0 0 3 days ago (too few to read)"]);
  expect(edited).toContain("  basic: plain 2, __proto__ 1, constructor 1");
});

test("record --project labels the row, assess answers on an unreadable ledger, and share never writes into the current folder", () => {
  const home = scratch("cli"), work = join(home, "work"); mkdirSync(work);
  const env = cliEnv(home);
  const advice = JSON.stringify({ id: "a1", brief_sha: "abc", mode: "dispatch", level: "basic", sure: true, facts: {} });
  const rec = Bun.spawnSync([process.execPath, SCRIPT, "record", "--subscription", "codex", "--model", "m", "--effort", "low", "--verdict", "done", "--check", "pass", "--project", "other"], { env, cwd: work, stdin: Buffer.from(advice) });
  expect(rec.exitCode).toBe(0);
  expect(JSON.parse(readFileSync(join(home, ".local/share/routr/ledger.jsonl"), "utf8").trim()).project).toBe("other");
  expect(Bun.spawnSync([process.execPath, SCRIPT, "share"], { env, cwd: work }).exitCode).toBe(0);
  expect(readdirSync(work)).toEqual([]);
  expect(readdirSync(join(home, ".local/share/routr")).some((f) => f.startsWith("routr-ledger-"))).toBe(true);
  const bad = Bun.spawnSync([process.execPath, SCRIPT, "assess", "--ledger", home], { env, cwd: work }); // a folder, not a file
  expect(bad.exitCode).toBe(0);
  expect(bad.stdout.toString()).toContain("could not read the ledger");
}, 20000); // several CLI spawns: over 5 s when the machine is busy (seen with four test runs at once)

test("record keeps the effort a run actually had: from the model id on Antigravity and a Grok Build id that ends in one, from the config for \"default\"", async () => {
  const { resolveEffort, toEntry } = await import("../../src/ledger/ledger.ts");
  const config = { subscriptions: { codex: { default_effort: "medium" }, claude: { default_effort: "high" } } }, withGrok = { subscriptions: { grok: { default_effort: "medium" } } };
  // As the ledger held them (2026-09-26): the lead wrote none or "default" on the harnesses whose ids carry the effort.
  expect(resolveEffort({ subscription: "grok", model: "grok-4.7-high", effort: "default" }, config)).toEqual({ effort: "high", effort_from: "model id" });
  expect(resolveEffort({ subscription: "agy", model: "gemini-3.8-flash-medium", effort: "none" }, config)).toEqual({ effort: "medium", effort_from: "model id" });
  expect(resolveEffort({ subscription: "agy", model: "gemini-3.8-flash-low" }, config)).toEqual({ effort: "low", effort_from: "model id" });
  expect(resolveEffort({ subscription: "grok", model: "cursor-grok-4.6-high-fast", effort: "default" }, config)).toEqual({ effort: "high", effort_from: "model id" }); // A qualifier after it
  // Grok Build takes an effort beside an id that may end in one: a level given is the run's (the flag wins over the
  // ending, "none" included, which is one of its levels); with none given, the ending, then the configured default.
  // A Grok Build id's ending is the effort it runs at, whatever was given beside it.
  expect(resolveEffort({ subscription: "grok", model: "grok-4.7-high", effort: "low" }, withGrok)).toEqual({ effort: "high", effort_from: "model id" });
  expect(resolveEffort({ subscription: "grok", model: "grok-4.7", effort: "none" }, withGrok)).toEqual({ effort: "none", effort_from: "given" });
  expect(resolveEffort({ subscription: "grok", model: "grok-4.7-high" }, withGrok)).toEqual({ effort: "high", effort_from: "model id" });
  expect(resolveEffort({ subscription: "grok", model: "grok-4.7", effort: "default" }, withGrok)).toEqual({ effort: "medium", effort_from: "config default" });
  expect(resolveEffort({ subscription: "grok", model: "composer-2.5", effort: "default" }, config)).toEqual({ effort: "default", effort_from: "given" }); // no effort in the id: kept as written
  expect(resolveEffort({ subscription: "codex", model: "gpt-6-sol", effort: "default" }, config)).toEqual({ effort: "medium", effort_from: "config default" });
  expect(resolveEffort({ subscription: "codex", model: "gpt-6-sol", effort: "none" }, config)).toEqual({ effort: "none", effort_from: "given" }); // a level Codex takes
  expect(resolveEffort({ subscription: "codex", model: "gpt-6-sol", effort: "high" }, config)).toEqual({ effort: "high", effort_from: "given" });
  expect(resolveEffort({ subscription: "kiro", model: "auto", effort: "default" }, {})).toEqual({ effort: "default", effort_from: "given" }); // nothing configured: kept
  const e = toEntry({ id: "a", level: "basic", facts: {} }, { subscription: "grok", model: "grok-4.7-high", effort: "default", verdict: "done", check: "pass" }, config);
  expect(e.chose).toMatchObject({ effort: "high", effort_from: "model id" });
});

test("a malformed subagent does not prevent assessment or sharing of the other entries", async () => {
  const { shareRows } = await import("../../src/ledger/ledger.ts");
  const { assess } = await import("../../src/ledger/assessment.ts");
  const file = join(scratch("partial-subagents"), "ledger.jsonl");
  writeFileSync(file, JSON.stringify(row({ subagents: [null, { advised: "basic", model: "m" }] })));
  const entries = read(file);
  expect(shareRows(entries)[0].subagents).toEqual([{ advised: "basic" }]);
  expect(assess(entries)).toContain("subagents: 1 recorded");
});

test("record refuses a broken ranking without appending a phantom subscription", async () => {
  const { recordCommand } = await import("../../src/cli/commands.ts");
  const dir = scratch("ranking"), path = join(dir, "advice.json"), ledger = join(dir, "ledger.jsonl");
  for (const ranked of ["bad", [null], [{ subscription: {} }]]) {
    writeFileSync(path, JSON.stringify({ id: "ab123456", brief_sha: "abc", mode: "dispatch", level: "standard", subscriptions: { ranked } }));
    const result = recordCommand({ advice: path, ledger, subscription: "codex", model: "m", effort: "low", verdict: "done", check: "pass" });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/subscriptions\.ranked.*dispatch/);
    expect(read(ledger)).toEqual([]);
  }
});

test("unknown sends stay unknown on revision while older observations without sends count the task", () => {
  const start = launchEntry({ id: "aa112233", level: "standard" }, { launch_id: randomUUID(), subscription: "codex", at: Date.now() });
  for (const sends of ["bad", {}, null, undefined, []]) {
    const prior = { ...start, observed: { ...start.observed, sends } };
    const first = judgeEntry(prior, { verdict: "done", check: "pass" });
    const count = sends == null || Array.isArray(sends) ? 1 : null;
    expect(first.outcome.attempts).toBe(count);
    expect(judgeEntry(first, { verdict: "done" }).outcome.attempts).toBe(count);
  }
});
