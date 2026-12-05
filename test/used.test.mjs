// What a harness says a finished session used (used.mjs), and the row that keeps it. No harness is started: `exec`
// stands in for the processes module's run and answers what each harness was measured to answer (p72, 2026-12-04).
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { appendRow, judgeEntry, latestRuns, observedOf, read, USED_MISSING, usedOf } from "../src/lib/ledger.mjs";
import { closeRun, openRun } from "../src/lib/observed.mjs";
import { telemetryRows } from "../src/lib/telemetry.mjs";
import { usedBy } from "../src/lib/used.mjs";
import { cfg, scratch } from "./helpers.mjs";

const SESSION = "e2c9a304-de4c-4384-983c-bde9067a68e2", THREAD = "01a24401-eea9-7772-8533-abdadf81b6b1";
const signedIn = async () => null, on = { env: {}, ready: signedIn };
const claude = { kind: "claude", name: "w1" }, codex = { kind: "codex", name: "w2" };
const result = (over = {}) => JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 0, result: "words routr never keeps", ...over });
const modelUsage = { "claude-sonnet-5-5": { inputTokens: 8, outputTokens: 154, cacheReadInputTokens: 148868, cacheCreationInputTokens: 50440, costUSD: 0.2, thinkingTokens: 12 },
  "claude-haiku-5-5": { inputTokens: 2, outputTokens: 5, cacheReadInputTokens: 0, cacheCreationInputTokens: 37413 } };
const answering = (out, calls = []) => async (cmd, args, opts) => { calls.push({ cmd, args, opts, cwdThere: opts?.cwd ? existsSync(opts.cwd) : null }); return typeof out === "function" ? out(cmd, args, opts) : out; };

test("Claude Code is asked its own /usage on the session resumed as an unsaved fork, in a private folder, and its total by model is kept as whole numbers", async () => {
  const calls = [], tmp = scratch("used-claude");
  const used = await usedBy(claude, { session: SESSION }, { ...on, tmp, exec: answering(result({ modelUsage }), calls) });
  expect(used).toEqual({ covers: "session", counts: [
    { model: "claude-sonnet-5-5", input: 8 + 148868 + 50440, cache_read: 148868, cache_write: 50440, output: 154, reasoning: 12 },
    { model: "claude-haiku-5-5", input: 2 + 0 + 37413, cache_read: 0, cache_write: 37413, output: 5 }] });
  expect(calls).toHaveLength(1);
  const { cmd, args, opts, cwdThere } = calls[0];
  expect(cmd).toBe("claude");
  expect(args.slice(0, 2)).toEqual(["-p", "/usage"]);
  for (const a of ["--no-session-persistence", "--fork-session", "--strict-mcp-config"]) expect(args).toContain(a);
  expect(args[args.indexOf("--resume") + 1]).toBe(SESSION);
  expect(args.join(" ")).toContain("disableAllHooks");
  // Its own folder under the temp folder, there while Claude ran and gone after.
  expect(opts.cwd.startsWith(tmp)).toBe(true);
  expect(cwdThere).toBe(true);
  expect(readdirSync(tmp)).toEqual([]);
});

test("a Claude Code answer with no count, a turn run, a failure or anything that is not its result is a fixed reason, never zero", async () => {
  const ask = (out) => usedBy(claude, { session: SESSION }, { ...on, tmp: scratch("used-claude-no"), exec: answering(out) });
  expect(await ask(result({ modelUsage: {} }))).toEqual({ missing: "no_count" });           // its harness still runs: nothing restored
  expect(await ask(result({ modelUsage, num_turns: 1 }))).toEqual({ missing: "shadowed" }); // something ran a turn in /usage's place
  expect(await ask(result({ modelUsage, is_error: true }))).toEqual({ missing: "refused" });
  expect(await ask("No conversation found with session ID: " + SESSION)).toEqual({ missing: "refused" });
  expect(await ask(null)).toEqual({ missing: "no_answer" });
  expect(await ask(result({}))).toEqual({ missing: "invalid" });
  expect(await ask(result({ modelUsage: { m: { inputTokens: 1.5, outputTokens: 1, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } } }))).toEqual({ missing: "invalid" });
  expect(await ask(result({ modelUsage: { m: { inputTokens: -1, outputTokens: 1, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } } }))).toEqual({ missing: "invalid" });
  // A model named as anything but a plain word is not kept; its count is.
  expect(await ask(result({ modelUsage: { "a model/with a path": { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4 } } })))
    .toEqual({ covers: "session", counts: [{ model: null, input: 8, cache_read: 3, cache_write: 4, output: 2 }] });
});

test("a command of the person's own in /usage's place is never run: Claude Code is not asked", async () => {
  const calls = [], config = scratch("used-claude-config"), before = process.env.CLAUDE_CONFIG_DIR;
  mkdirSync(join(config, "skills", "usage"), { recursive: true });
  process.env.CLAUDE_CONFIG_DIR = config;
  try { expect(await usedBy(claude, { session: SESSION }, { ...on, tmp: scratch("used-claude-shadow"), exec: answering(result({ modelUsage }), calls) })).toEqual({ missing: "shadowed" }); }
  finally { if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = before; }
  expect(calls).toEqual([]);
});

const line = (o) => JSON.stringify(o) + "\n";
const total = { totalTokens: 98742, inputTokens: 98692, cachedInputTokens: 69760, cacheWriteInputTokens: 0, outputTokens: 50, reasoningOutputTokens: 0 };
const count = (threadId, t = total) => line({ method: "thread/tokenUsage/updated", params: { threadId, turnId: "t1", tokenUsage: { total: t, last: t, modelContextWindow: 1 } } });
const reply = (id, ok = true) => line(ok ? { id, result: { thread: { id: THREAD } } } : { id, error: { code: -32600, message: "no rollout found for thread id" } });

test("Codex's app-server is asked to resume the thread with no turns in its reply, and the total it sends again is kept", async () => {
  const calls = [];
  // As measured: the resume's reply, the count, then the reply to the read that follows it. Another thread's count is not this one's.
  const out = line({ id: 1, result: {} }) + line({ method: "thread/status/changed", params: {} }) + count("01a24402-72be-7003-a2a7-1f442d57e5b2", { ...total, inputTokens: 1 }) + reply(2) + count(THREAD) + reply(3) + line({ method: "account/updated" });
  const used = await usedBy(codex, { session: THREAD }, { ...on, exec: answering((cmd, args, opts) => { expect(opts.until(out)).toBe(true); return out; }, calls) });
  expect(used).toEqual({ covers: "thread", counts: [{ model: null, input: 98692, cache_read: 69760, cache_write: 0, output: 50, reasoning: 0 }].map(({ model, ...c }) => c) });
  expect(calls[0].cmd).toBe("codex");
  expect(calls[0].args[0]).toBe("app-server");
  const sent = calls[0].opts.input.trim().split("\n").map((l) => JSON.parse(l));
  expect(sent.map((m) => m.method)).toEqual(["initialize", "initialized", "thread/resume", "thread/read"]);
  expect(sent[2].params).toEqual({ threadId: THREAD, excludeTurns: true });
});

test("Codex is done waiting at a refused resume or at the read's reply, and each way of having no count has its reason", async () => {
  const ask = (out, check = () => {}) => usedBy(codex, { session: THREAD }, { ...on, exec: answering((cmd, args, opts) => { check(opts.until); return out; }) });
  expect(await ask(line({ id: 1, result: {} }) + reply(2, false), (until) => expect(until(line({ id: 1, result: {} }) + reply(2, false))).toBe(true))).toEqual({ missing: "refused" });
  expect(await ask(line({ id: 1, result: {} }) + reply(2) + reply(3))).toEqual({ missing: "no_count" });
  expect(await ask(null)).toEqual({ missing: "no_answer" });
  expect(await ask(line({ id: 1, result: {} }))).toEqual({ missing: "no_answer" });                 // it ended, or the wait did, before the resume was answered
  expect(await ask(reply(2) + count(THREAD, { ...total, inputTokens: "many" }) + reply(3))).toEqual({ missing: "invalid" });
  // Not done on half a line, or before the read's reply: the count comes between the two replies.
  await ask(reply(2) + count(THREAD) + reply(3), (until) => { expect(until(reply(2))).toBe(false); expect(until(reply(2) + count(THREAD).slice(0, 40))).toBe(false); });
});

test("nothing is asked without a read for the harness, a session routr can prove, a sign-in, or with the switch set", async () => {
  const calls = [], exec = answering(result({ modelUsage }), calls);
  expect(await usedBy({ kind: "cursor", name: "w" }, { session: SESSION }, { ...on, exec })).toEqual({ missing: "no_reader" });
  expect(await usedBy({ kind: "nothing", name: "w" }, { session: SESSION }, { ...on, exec })).toEqual({ missing: "no_reader" });
  expect(await usedBy(claude, { missing: "not_found" }, { ...on, exec })).toEqual({ missing: "no_session" });
  expect(await usedBy(claude, null, { ...on, exec })).toEqual({ missing: "no_session" });           // a pane worker
  expect(await usedBy(claude, { session: "not an id; rm -rf" }, { ...on, exec })).toEqual({ missing: "no_session" });
  expect(await usedBy(claude, { session: SESSION }, { env: {}, ready: async () => "claude is not signed in", exec })).toEqual({ missing: "signed_out" });
  expect(await usedBy(claude, { session: SESSION }, { env: { ROUTR_NO_USED_READ: "1" }, ready: signedIn, exec })).toBe(undefined);
  expect(await usedBy(claude, { session: SESSION }, { ...on, tmp: scratch("used-throws"), exec: async () => { throw new Error("spawn failed"); } })).toEqual({ missing: "no_answer" });
  expect(calls).toEqual([]);
  // Every reason a read gives is one the row keeps.
  for (const why of ["no_reader", "no_session", "signed_out", "shadowed", "no_answer", "refused", "no_count", "invalid"]) expect(USED_MISSING).toContain(why);
});

const advice = { id: "ab12cd34", ts: "2026-12-04T10:00:00.000Z", mode: "dispatch", question_set: "r5", provider: "typesafe", decision_model: "jev-1.14.0", brief_sha: "0123456789ab", brief_chars: 900,
  level: "standard", sure: true, between: null, work_type: "implement", high_risk: false, facts: {} };
const T0 = Date.parse("2026-12-04T10:01:00.000Z");
const fields = () => ({ launch_id: randomUUID(), project: "acme", subscription: "claude", model: "worker-model", effort: "medium", backend: "headless", name: "w1", at: T0 });

test("the closing line keeps what the harness said the run used, the run read back has it, and telemetry sends none of it", () => {
  const home = scratch("used-row"), dir = join(home, "w1"), ledger = join(home, "ledger.jsonl");
  mkdirSync(dir);
  const opened = openRun(advice, fields(), { ledger, dir });
  appendRow(judgeEntry(opened, { verdict: "done", check: "pass", rounds: 1 }), ledger);
  const before = JSON.stringify(telemetryRows(read(ledger), cfg()));
  const used = { covers: "session", counts: [{ model: "claude-sonnet-5-5", input: 199316, cache_read: 148868, cache_write: 50440, output: 154 }] };
  const closed = closeRun(dir, { end: "cleaned_up", at: T0 + 9000, used });
  expect(closed.observed.used).toEqual(used);
  expect(latestRuns(read(ledger))[0].observed.used).toEqual(used);
  expect(JSON.stringify(telemetryRows(read(ledger), cfg()))).toBe(before);
  // A run closed with no entry (an older routr, the switch) simply has none.
  const dir2 = join(home, "w2"); mkdirSync(dir2);
  openRun(advice, { ...fields(), name: "w2" }, { ledger, dir: dir2 });
  expect("used" in closeRun(dir2, { end: "cleaned_up", at: T0 + 9000 }).observed).toBe(false);
});

test("a row keeps a count only as whole numbers by kind with a plain model word, or a reason it knows: nothing else of a harness's answer", () => {
  expect(usedOf({ covers: "thread", counts: [{ input: 5, output: 1, cache_read: 2, note: "text from outside", cwd: "/somewhere" }], result: "words" })).toEqual({ covers: "thread", counts: [{ model: null, input: 5, cache_read: 2, output: 1 }] });
  expect(usedOf({ covers: "session", counts: [{ model: "C:\\models\\x", input: 5, output: 1 }] }).counts[0].model).toBe(null);
  expect(usedOf({ missing: "no_count", counts: [{ input: 1, output: 1 }] })).toEqual({ missing: "no_count" });
  for (const bad of [null, "text", { missing: "because I said so" }, { covers: "everything", counts: [{ input: 1, output: 1 }] }, { covers: "thread", counts: [] }, { covers: "thread", counts: [{ input: 1 }] },
    { covers: "thread", counts: [{ input: 1, output: 1.5 }] }, { covers: "thread", counts: [{ input: 1, output: 1, reasoning: "lots" }] }, { covers: "thread", counts: Array.from({ length: 65 }, () => ({ input: 1, output: 1 })) }])
    expect(usedOf(bad)).toBe(null);
  expect("used" in observedOf({ backend: "headless", used: { missing: "made up" } })).toBe(false);
});
