// What a harness says a finished session used (used.ts), and the row that keeps it. No harness is started: `exec`
// stands in for the processes module's run, and `ask` for its probe, and each answers what its harness was measured
// to answer (p72, 2026-12-04; Grok: p74, 2026-12-09).
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { appendRow, judgeEntry, latestRuns, modelName, observedOf, read, USED_MISSING, usedOf } from "../../src/ledger/ledger.ts";
import { closeRun, openRun } from "../../src/ledger/observed.ts";
import { telemetryRows } from "../../src/observability/telemetry.ts";
import { claudeProjectFolders } from "../../src/usage/usage.ts";
import { agyCount, codexQuiet, streamUsed, usedBy, usedStep } from "../../src/ledger/used.ts";
import { cfg, scratch } from "../helpers.mjs";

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

test("what Claude Code leaves for the private folder is removed from the config folder it ran with, not from the default one", async () => {
  const config = scratch("used-claude-env"), tmp = scratch("used-claude-env-tmp"), before = process.env.CLAUDE_CONFIG_DIR, left = [];
  process.env.CLAUDE_CONFIG_DIR = config;
  // As Claude Code does: an empty `memory` folder under its projects folder, named after the folder it ran in.
  const exec = async (cmd, args, opts) => { for (const f of claudeProjectFolders(opts.cwd, join(config, "projects"))) { mkdirSync(join(f, "memory"), { recursive: true }); left.push(f); } return result({ modelUsage }); };
  try { expect((await usedBy(claude, { session: SESSION }, { ...on, tmp, exec })).covers).toBe("session"); }
  finally { if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = before; }
  expect(left.length).toBeGreaterThan(0);
  expect(left.filter((f) => existsSync(f))).toEqual([]);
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

// What `exec` was handed, kept so a test can ask its `until` afterwards: an assertion inside `exec` would be caught by
// the read, which never throws.
const codexRun = (out) => { const calls = []; return { calls, exec: async (cmd, args, opts) => { calls.push({ cmd, args, opts }); return typeof out === "function" ? out(opts) : out; } }; };
const askCodex = async (out, w = codex) => { const r = codexRun(out); return { used: await usedBy(w, { session: THREAD }, { ...on, exec: r.exec }), calls: r.calls }; };

test("Codex's app-server is asked to resume the thread with no turns in its reply, and the total it sends again is kept", async () => {
  // As measured: the resume's reply, the count, then the reply to the read that follows it. Another thread's count is not this one's.
  const out = line({ id: 1, result: {} }) + line({ method: "thread/status/changed", params: {} }) + count("01a24402-72be-7003-a2a7-1f442d57e5b2", { ...total, inputTokens: 1 }) + reply(2) + count(THREAD) + reply(3) + line({ method: "account/updated" });
  const { used, calls } = await askCodex(out);
  expect(used).toEqual({ covers: "thread", counts: [{ model: null, input: 98692, cache_read: 69760, cache_write: 0, output: 50, reasoning: 0 }] });
  expect([calls[0].cmd, calls[0].args[0]]).toEqual(["codex", "app-server"]);
  // The person's apps, plugins and hooks are off for the read, as Claude Code's hooks and MCP servers are.
  expect(calls[0].args.join(" ")).toContain("--disable apps --disable plugins --disable hooks");
  const sent = calls[0].opts.input.trim().split("\n").map((l) => JSON.parse(l));
  expect(sent.map((m) => m.method)).toEqual(["initialize", "initialized", "thread/resume", "thread/read"]);
  expect(sent[2].params).toEqual({ threadId: THREAD, excludeTurns: true });
  // Its wait is over once both replies are in, and at once at a refused resume; never on half a line or one reply.
  const done = async (text) => { let seen; await usedBy(codex, { session: THREAD }, { ...on, exec: async (c, a, o) => { seen = o.until(text); return null; } }); return seen; };
  expect(await done(out)).toBe(true);
  expect(await done(reply(2))).toBe(false);
  expect(await done(reply(2) + count(THREAD).slice(0, 40))).toBe(false);
  expect(await done(reply(3))).toBe(false);
  expect(await done(line({ id: 1, result: {} }) + reply(2, false))).toBe(true);
});

test("Codex's answer is the same however its output is cut, and a count is kept only with both replies in for this thread", async () => {
  const whole = reply(2) + count(THREAD) + reply(3), want = { covers: "thread", counts: [{ model: null, input: 98692, cache_read: 69760, cache_write: 0, output: 50, reasoning: 0 }] };
  // Fed in pieces of every size, as a pipe may deliver it: `until` sees the output grow, and the answer does not change.
  for (const size of [1, 7, 64, whole.length]) {
    const fed = async (opts) => { for (let n = size; n < whole.length; n += size) opts.until(whole.slice(0, n)); opts.until(whole); return whole; };
    expect((await askCodex(fed)).used).toEqual(want);
  }
  // The count is the one sent before both replies are in: one after them is not this exchange's, in one piece or many.
  expect((await askCodex(reply(3) + reply(2) + count(THREAD))).used).toEqual({ missing: "no_count" });
  expect((await askCodex(reply(2) + count(THREAD) + line({ id: 3, error: { code: -32600, message: "thread not loaded" } }))).used).toEqual({ missing: "refused" }); // the read after it failed
  expect((await askCodex(reply(2) + count(THREAD))).used).toEqual({ missing: "no_answer" });          // it ended before the read was answered
  expect((await askCodex(reply(2) + count(THREAD) + reply(3).trimEnd())).used).toEqual({ missing: "no_answer" }); // a last line never finished
  expect((await askCodex(line({ id: 1, result: {} }))).used).toEqual({ missing: "no_answer" });
  expect((await askCodex(null)).used).toEqual({ missing: "no_answer" });
  expect((await askCodex(reply(2) + count("01a24402-72be-7003-a2a7-1f442d57e5b2") + reply(3))).used).toEqual({ missing: "no_count" });
  // A resume answered for another thread, or refused, is not this session's.
  expect((await askCodex(line({ id: 2, result: { thread: { id: "01a24402-72be-7003-a2a7-1f442d57e5b2" } } }) + count(THREAD) + reply(3))).used).toEqual({ missing: "refused" });
  expect((await askCodex(line({ id: 1, result: {} }) + reply(2, false))).used).toEqual({ missing: "refused" });
  expect((await askCodex(reply(2) + reply(3))).used).toEqual({ missing: "no_count" });
});

test("a total that is not whole numbers that add up is no count: a part above its whole, a kind that is there and wrong", async () => {
  const bad = async (t) => (await askCodex(reply(2) + count(THREAD, t) + reply(3))).used;
  expect(await bad({ ...total, inputTokens: "many" })).toEqual({ missing: "invalid" });
  expect(await bad({ ...total, reasoningOutputTokens: -1 })).toEqual({ missing: "invalid" });      // there, and not a count: never dropped quietly
  expect(await bad({ totalTokens: 15, inputTokens: 0, cachedInputTokens: 5, outputTokens: 0 })).toEqual({ missing: "invalid" });
  expect(await bad({ ...total, totalTokens: total.totalTokens + 1 })).toEqual({ missing: "invalid" });
  expect(await bad({ ...total, reasoningOutputTokens: total.outputTokens + 1 })).toEqual({ missing: "invalid" });
  // A kind Codex leaves out is absent, not wrong.
  expect(await bad({ inputTokens: 10, cachedInputTokens: 4, outputTokens: 2 })).toEqual({ covers: "thread", counts: [{ model: null, input: 10, cache_read: 4, output: 2 }] });
  expect(await bad({ inputTokens: 10, cachedInputTokens: 4, outputTokens: 2, reasoningOutputTokens: null })).toEqual({ covers: "thread", counts: [{ model: null, input: 10, cache_read: 4, output: 2 }] });
  // What a row would not keep is never called a count: a sum past a whole number a program holds exactly, or more models than a row keeps.
  const big = Number.MAX_SAFE_INTEGER - 1;
  const claudeSays = (modelUsage) => usedBy(claude, { session: SESSION }, { ...on, tmp: scratch("used-claude-row"), exec: answering(result({ modelUsage })) });
  expect(await claudeSays({ m: { inputTokens: big, outputTokens: 1, cacheReadInputTokens: big, cacheCreationInputTokens: 0 } })).toEqual({ missing: "invalid" });
  expect(await claudeSays(Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`m${i}`, { inputTokens: 1, outputTokens: 1, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 }])))).toEqual({ missing: "invalid" });
  const claudeBad = (v) => usedBy(claude, { session: SESSION }, { ...on, tmp: scratch("used-claude-bad"), exec: answering(result({ modelUsage: { m: { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, ...v } } })) });
  expect(await claudeBad({ thinkingTokens: "some" })).toEqual({ missing: "invalid" });
  expect(await claudeBad({ thinkingTokens: 3 })).toEqual({ missing: "invalid" });                    // above the output it is part of
  expect(await claudeBad({ thinkingTokens: 2 })).toEqual({ covers: "session", counts: [{ model: "m", input: 1, cache_read: 0, cache_write: 0, output: 2, reasoning: 2 }] });
});

test("Codex's read turns off each MCP server the person's config names in a table of its own, in the folder the worker's Codex used", async () => {
  const folder = join(scratch("used-quiet"), "codex-home");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "config.toml"), 'model = "x"\n[mcp_servers.docs]\ncommand = "a"\n  [mcp_servers.my_tool-2.env]\nK = "v"\n[mcp_servers.docs.env]\n[mcp_servers."quoted name"]\n[other.mcp_servers.no]\n');
  expect(codexQuiet(folder)).toEqual(["--disable", "apps", "--disable", "plugins", "--disable", "hooks", "-c", "mcp_servers.docs.enabled=false", "-c", "mcp_servers.my_tool-2.enabled=false"]);
  expect(codexQuiet(join(folder, "none"))).toEqual(["--disable", "apps", "--disable", "plugins", "--disable", "hooks"]); // no config to read: the features still go off
  const r = codexRun(reply(2) + count(THREAD) + reply(3));
  await usedBy({ kind: "codex", name: "w4", config: { CODEX_HOME: folder } }, { session: THREAD }, { ...on, exec: r.exec });
  expect(r.calls[0].args.slice(-4)).toEqual(["-c", "mcp_servers.docs.enabled=false", "-c", "mcp_servers.my_tool-2.enabled=false"]);
  // With no folder of the worker's own, it is the one this command's environment names.
  const mine = codexRun(reply(2) + count(THREAD) + reply(3));
  await usedBy(codex, { session: THREAD }, { env: { CODEX_HOME: folder }, ready: signedIn, exec: mine.exec });
  expect(mine.calls[0].args).toContain("mcp_servers.docs.enabled=false");
});

test("the harness is asked where the worker's own ran: its extra account, or the folder its launch saved, for the sign-in check and the read alike", async () => {
  const folder = join(scratch("used-place"), "codex-home"), asked = [];
  const w = { kind: "codex", name: "w3", config: { CODEX_HOME: folder, HOME: "/not/a/config/location" } };
  const r = codexRun(reply(2) + count(THREAD) + reply(3));
  const used = await usedBy(w, { session: THREAD }, { env: {}, ready: async (place) => { asked.push(place); return null; }, exec: r.exec });
  expect(used.covers).toBe("thread");
  expect(asked[0]).toMatchObject({ kind: "codex", dir: folder, env: { CODEX_HOME: folder } });
  expect(r.calls[0].opts.account).toEqual({ CODEX_HOME: folder });
  // With neither, it is this command's own environment: the gate is asked by the harness's name, and nothing is laid over.
  const plain = codexRun(reply(2) + count(THREAD) + reply(3)), gate = [];
  await usedBy(codex, { session: THREAD }, { env: {}, ready: async (place) => { gate.push(place); return null; }, exec: plain.exec });
  expect(gate).toEqual(["codex"]);
  expect("account" in plain.calls[0].opts).toBe(false);
});

// Grok's `usage <session id>`, as measured: a session's total by model. The first is one turn on each of two models;
// its input includes what a cache served and stored.
const grok = { kind: "grok", name: "w3" };
const grokModels = { "model-a": { inputTokens: 35689, outputTokens: 963, cachedReadTokens: 7680, cacheCreationTokens: 0, reasoningTokens: 960, totalTokens: 36652, modelCalls: 1 },
  "model-b": { inputTokens: 50554, outputTokens: 6, cachedReadTokens: 0, cacheCreationTokens: 50550, reasoningTokens: 0, totalTokens: 50560, modelCalls: 1 } };
// Its session total: its models' added, as it was in each session measured.
const grokTotal = (m) => Object.fromEntries(["inputTokens", "outputTokens", "cachedReadTokens", "cacheCreationTokens", "reasoningTokens", "totalTokens"]
  .map((k) => [k, Object.values(m && typeof m === "object" ? m : {}).reduce((n, v) => n + (Number(v?.[k]) || 0), 0)]));
const grokAnswer = (modelUsage = grokModels, { session: _session, ...top } = {}, over = { session: _session }) => ({ code: 0, err: "", out: JSON.stringify({ sessionId: SESSION, updatedAt: "2026-12-09T22:07:30.442579+00:00",
  session: { ...grokTotal(modelUsage), modelCalls: 2, turnCount: 2, primaryModelId: "model-b", modelUsage, ...over.session }, turns: [{ turnNumber: 1, text: "words routr never keeps" }], ...top }) });

test("Grok is asked its own usage command for the session, and its total by model is kept as whole numbers", async () => {
  const calls = [];
  const used = await usedBy(grok, { session: SESSION }, { ...on, ask: answering(grokAnswer(), calls), exec: () => { throw new Error("run"); } });
  expect(used).toEqual({ covers: "session", counts: [
    { model: "model-a", input: 35689, cache_read: 7680, cache_write: 0, output: 963, reasoning: 960 },
    { model: "model-b", input: 50554, cache_read: 0, cache_write: 50550, output: 6, reasoning: 0 }] });
  expect(calls.map((c) => [c.cmd, c.args, c.opts.separate, c.opts.maxBytes > 0])).toEqual([["grok", ["usage", SESSION], true, true]]);
  expect(JSON.stringify(used)).not.toContain("never keeps");
});

test("a Grok answer that is not this session's count is a fixed reason, never zero: its words are told apart, not kept", async () => {
  const asked = (answer) => usedBy(grok, { session: SESSION }, { ...on, ask: async () => answer });
  // In words on its error output, exit 1, nothing on its output: a session it does not know; one with no usage recorded.
  expect(await asked({ code: 1, out: "", err: `Error: Session '${SESSION}' not found.\n` })).toEqual({ missing: "refused" });
  expect(await asked({ code: 1, out: "", err: `Error: No usage recorded for session '${SESSION}'.\n` })).toEqual({ missing: "no_count" });
  // The sentence about another session is not this one's answer, nor is the sentence quoted inside another error or
  // beside another exit code; and neither is a count for another session.
  expect(await asked({ code: 1, out: "", err: `Error: No usage recorded for session '${THREAD}'.\n` })).toEqual({ missing: "refused" });
  expect(await asked({ code: 1, out: "", err: `Error: store unreadable while reporting "Error: No usage recorded for session '${SESSION}'."\n` })).toEqual({ missing: "refused" });
  expect(await asked({ code: 2, out: "", err: `Error: No usage recorded for session '${SESSION}'.\n` })).toEqual({ missing: "refused" });
  expect(await asked(grokAnswer(grokModels, { sessionId: THREAD }))).toEqual({ missing: "refused" });
  // It did not answer in time, could not start, was ended by a signal, or ended well having said nothing.
  expect(await asked(null)).toEqual({ missing: "no_answer" });
  expect(await asked({ code: null, out: "", err: "" })).toEqual({ missing: "no_answer" });
  expect(await asked({ code: null, out: grokAnswer().out, err: "" })).toEqual({ missing: "no_answer" });
  expect(await asked({ code: 0, out: "  \n", err: "" })).toEqual({ missing: "no_answer" });
  expect(await usedBy(grok, { session: SESSION }, { ...on, ask: async () => { throw new Error("spawn failed"); } })).toEqual({ missing: "no_answer" });
  // Not its JSON, no session named, no total by model.
  expect(await asked({ code: 0, out: "Usage limits are managed by your team.\n", err: "" })).toEqual({ missing: "invalid" });
  for (const sessionId of [undefined, "", "not an id", 7]) expect(await asked(grokAnswer(grokModels, { sessionId }))).toEqual({ missing: "invalid" });
  expect(await asked(grokAnswer(null))).toEqual({ missing: "invalid" });
  // Nothing counted: no model, or a model with no tokens. Never a row of zeros.
  expect(await asked(grokAnswer({}))).toEqual({ missing: "no_count" });
  expect(await asked(grokAnswer({ "model-a": { inputTokens: 0, outputTokens: 0, cachedReadTokens: 0, cacheCreationTokens: 0, reasoningTokens: 0, totalTokens: 0, modelCalls: 0 } }))).toEqual({ missing: "no_count" });
  // Part of an answer: models that do not add up to the session's own total, or a session total with no model under it.
  for (const session of [{ inputTokens: 86244 }, { outputTokens: 1000 }, { totalTokens: 87213 }, { cachedReadTokens: 0 }, { reasoningTokens: 961 }, { inputTokens: undefined }, { totalTokens: null }])
    expect(await asked(grokAnswer(grokModels, { session }))).toEqual({ missing: "invalid" });
  expect(await asked(grokAnswer({}, { session: { inputTokens: 10, totalTokens: 10 } }))).toEqual({ missing: "invalid" });
  expect(await asked(grokAnswer({ "model-a": grokModels["model-a"] }, { session: grokTotal(grokModels) }))).toEqual({ missing: "invalid" });
  // Two models whose sum is past what a number holds exactly: a total one short of it would compare equal.
  const big = (n) => ({ inputTokens: n, outputTokens: 0, cachedReadTokens: 0, cacheCreationTokens: 0, reasoningTokens: 0, totalTokens: n });
  expect(await asked(grokAnswer({ "model-a": big(Number.MAX_SAFE_INTEGER), "model-b": big(2) }, { session: { inputTokens: Number.MAX_SAFE_INTEGER + 1, totalTokens: Number.MAX_SAFE_INTEGER + 1 } }))).toEqual({ missing: "invalid" });
  // Numbers that do not add up, a part above its whole, a kind that is there and wrong.
  const one = grokModels["model-a"];
  for (const bad of [{ totalTokens: 1 }, { totalTokens: undefined }, { totalTokens: null }, { cachedReadTokens: 40000 }, { reasoningTokens: 964 }, { inputTokens: 1.5 }, { outputTokens: "963" }, { cacheCreationTokens: undefined }, { reasoningTokens: -1 }])
    expect(await asked(grokAnswer({ "model-a": { ...one, ...bad } }))).toEqual({ missing: "invalid" });
  expect(await asked(grokAnswer({ "model-a": "963" }))).toEqual({ missing: "invalid" });
  // A kind it may leave out is absent, and a model name that is not a plain word is not kept.
  const bare = { ...one }; delete bare.reasoningTokens;
  expect(await asked(grokAnswer({ "../x": bare }, { session: { reasoningTokens: undefined } }))).toEqual({ covers: "session", counts: [{ model: null, input: 35689, cache_read: 7680, cache_write: 0, output: 963 }] });
});

test("Antigravity's count is the total its stream gave on the worker's last turn: nothing is asked and no sign-in is checked", async () => {
  // Its usage as measured (p75): input beside what a cache served, thinking inside output, a total of input and output.
  const said = { input_tokens: 16759, output_tokens: 52, thinking_tokens: 48, cache_read_tokens: 12115, total_tokens: 16811 };
  expect(agyCount(said)).toEqual({ input: 28874, cache_read: 12115, output: 52, reasoning: 48 });
  expect(agyCount({ input_tokens: 5, output_tokens: 1, cache_read_tokens: 0 })).toEqual({ input: 5, cache_read: 0, output: 1 });
  for (const bad of [{ total_tokens: 1 }, { thinking_tokens: 53 }, { input_tokens: 1.5 }, { output_tokens: "52" }, { cache_read_tokens: undefined }, { thinking_tokens: -1 }, { input_tokens: Number.MAX_SAFE_INTEGER }])
    expect(agyCount({ ...said, ...bad })).toBe(null);
  for (const bad of [null, "16811", [], 5]) expect(agyCount(bad)).toBe(null);

  const agy = { kind: "agy", name: "w" }, calls = [], exec = answering(result({ modelUsage }), calls);
  const one = { input: 14317, cache_read: 0, output: 26, reasoning: 24 }, two = agyCount(said);
  // A turn's row as the holder keeps it: finished, with the count and the conversation it was said of.
  const row = (count, more = {}) => ({ outcome: "finished", used: count && { session: SESSION, count }, ...more });
  const by = (turns, session = { session: SESSION }, env = {}) => usedBy(agy, session, { env, ready: async () => "agy is not signed in", exec, turns });
  expect(await by([row(one), row(two)])).toEqual({ covers: "thread", counts: [{ model: null, ...two }] });
  expect(await by([row(one)])).toEqual({ covers: "thread", counts: [{ model: null, ...one }] });
  // A message that never started a turn was never given to the harness: it takes nothing from the count, wherever it is.
  for (const turns of [[row(one), { outcome: "not_started" }, row(two)], [{ outcome: "not_started" }, row(one), row(two)], [row(one), row(two), { outcome: "not_started" }]])
    expect(await by(turns)).toEqual({ covers: "thread", counts: [{ model: null, ...two }] });
  // No turn; or any turn that did not finish with a usage (stopped, failed, lost, none sent, kept by an earlier
  // routr), the last one or one before it: a total may leave that turn out, so there is no count, never a lower one.
  for (const turns of [[], "not rows", [null], [{ outcome: "not_started" }], [{ outcome: "finished" }], [row(one), { outcome: "stopped" }], [row(one), { outcome: "failed" }], [row(one), { outcome: "no_finish" }],
    [{ outcome: "stopped" }, row(two)], [{ outcome: "finished" }, row(two)], [row(one), { outcome: "failed" }, row(two)], [row(one, { outcome: "running" })], [row(one, { outcome: undefined })]])
    expect(await by(turns)).toEqual({ missing: "no_count" });
  // A usage that was not a count, on any turn; a total said of another conversation, on any turn (a later
  // conversation's total holds none of the earlier one's turns, even when it is higher); a total below an earlier
  // turn's; a count the row would not keep.
  const other = (count) => ({ outcome: "finished", used: { session: THREAD, count } });
  for (const turns of [[row(one), row(null)], [row(null), row(two)], [other(one), row(two)], [row(one), other(two)], [other(one)], [row(two), row(one)],
    [row(one), row({ input: 20000, cache_read: 0, output: 30 })], [row({ input: 5, cache_read: 9, output: 1 })], [{ outcome: "finished", used: { session: SESSION } }], [{ outcome: "finished", used: one }]])
    expect(await by(turns)).toEqual({ missing: "invalid" });
  expect(await by([row({ input: 0, cache_read: 0, output: 0 })])).toEqual({ missing: "no_count" });
  // Without a session the holder named, a count is not this worker's; the switch leaves no entry; a worker with no
  // stream routr reads (a pane, a tab) has no reader.
  expect(await by([row(one)], { missing: "not_found" })).toEqual({ missing: "no_session" });
  expect(await by([row(one)], { session: SESSION }, { ROUTR_NO_USED_READ: "1" })).toBe(undefined);
  expect(await by(undefined)).toEqual({ missing: "no_reader" });
  // Turns kept are not the count of a harness that is asked.
  expect(await usedBy(claude, { session: SESSION }, { env: {}, ready: async () => "claude is not signed in", exec, turns: [row(one)] })).toEqual({ missing: "signed_out" });
  expect(calls).toEqual([]);
  expect(streamUsed([row(one)], SESSION)).toEqual({ covers: "thread", counts: [one] });
  expect([usedStep(agy), usedStep(claude)]).toEqual(["Kept what Antigravity said its session had used when its last turn finished", "Asked Claude Code what its session used"]);
});

test("nothing is asked without a read for the harness, a session routr can prove, a sign-in, or with the switch set", async () => {
  const calls = [], exec = answering(result({ modelUsage }), calls);
  expect(await usedBy({ kind: "agy", name: "w" }, { session: SESSION }, { ...on, exec })).toEqual({ missing: "no_reader" }); // a pane or a tab: no stream routr reads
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
  // A part is within its whole, and a model's name holds no path, in a row as in a read.
  expect(usedOf({ covers: "thread", counts: [{ input: 5, cache_read: 4, cache_write: 2, output: 1 }] })).toBe(null);
  expect(usedOf({ covers: "thread", counts: [{ input: 5, output: 1, reasoning: 2 }] })).toBe(null);
  for (const name of ["private/project", "C:private.txt", "a..b", "us.model-v1:0", "with space"]) expect(usedOf({ covers: "session", counts: [{ model: name, input: 5, output: 1 }] }).counts[0].model).toBe(null);
  expect(modelName("gpt-6.2-sol")).toBe("gpt-6.2-sol");
  expect(modelName("claude-sonnet-5-5")).toBe("claude-sonnet-5-5");

});
