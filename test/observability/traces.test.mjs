import { expect, spyOn, test } from "bun:test";
import { parseTraceparent, leadSession, takeLeadSession } from "../../src/observability/trace-context.ts";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { cfg, scratch, ans, fact, cliEnv, SCRIPT } from "../helpers.mjs";
import { COMMANDS } from "../../src/cli/command-table.ts";
import { prepareOtel, OTEL_RESOURCE_ATTRIBUTES } from "../../src/observability/otel.ts";
import { usageCommand, adviseCommand, recordCommand, checkCommand } from "../../src/cli/commands.ts";
import { parseHeadroom } from "../../src/cli/headroom.ts";
import { launch } from "../../src/launch/launch.ts";
import { ask } from "../../src/advice/systemone.ts";
import { replyFetch } from "../fixtures/provider-fetch.mjs";
import { cleanup } from "../../src/workers/cleanup.ts";
import { sendCommand, waitCommand, workersCommand, stopCommand } from "../../src/workers/workers.ts";
import * as channel from "../../src/workers/channel.ts";
import { LaunchIndex } from "../../src/launch/launch-index.ts";
import { traceIdentity } from "../../src/observability/trace-identity.ts";
import { briefSha } from "../../src/ledger/ledger.ts";
import { OTEL_ATTRIBUTES, ERROR_CODES, workerTurn, commandTrace, traceOutput, linkWorker, usageSpans, decisionSpan, handingOver, delivered } from "../../src/observability/traces.ts";
import { summarize } from "../../src/usage/usage.ts";
import { warningCode } from "../../src/cli/warnings.ts";
import { memoryStore, usageReadings } from "../../src/usage/usage-readings.ts";

function exporting(env = {}) {
  const home = scratch("traces"), configPath = join(home, "config.json"), config = cfg({ subscriptions: {}, otel: { endpoint: "http://127.0.0.1:4318", consent: "1234567890abcdef1234567890abcdef" } });
  writeFileSync(configPath, JSON.stringify(config)); prepareOtel({ home });
  let tick = 1800000000000;
  const spawned = [], otel = { home, configPath, now: () => tick++, spawn: (args) => { spawned.push(args); return true; } };
  const batches = () => readdirSync(join(home, ".cache/routr/otel/traces")).filter((n) => n.endsWith(".json")).sort().map((n) => JSON.parse(readFileSync(join(home, ".cache/routr/otel/traces", n), "utf8")));
  return { home, config, otel, env, spawned, batches, spans: () => batches().flatMap((b) => b.resourceSpans[0].scopeSpans[0].spans) };
}

test("usage queues an inherited span with the pinned resource and no success status", async () => {
  const x = exporting({ TRACEPARENT: parent, BAGGAGE: "BAGGAGE_MARKER" });
  const r = await usageCommand([], x.config, {}, { env: x.env, otel: x.otel, read: async () => [] });
  expect(r.ok).toBe(true);
  expect(x.spans()).toHaveLength(1);
  expect(x.spans()[0]).toMatchObject({ name: "routr usage", kind: 1, traceId: "4bf92f3577b34da6a3ce929d0e0e4736", parentSpanId: "00f067aa0ba902b7" });
  expect(x.spans()[0].status).toBeUndefined();
  const resource = x.batches()[0].resourceSpans[0];
  expect(resource.schemaUrl).toBe("https://opentelemetry.io/schemas/1.44.0");
  expect(resource.scopeSpans[0].schemaUrl).toBeUndefined();
  expect(resource.resource.attributes).toContainEqual({ key: "routr.otel.schema", value: { stringValue: "genai@9ffc7e00;semconv@1.44.0;routr@1" } });
  expect(JSON.stringify(x.batches())).not.toContain("BAGGAGE_MARKER");
  expect(x.spawned).toHaveLength(1);
});

// Export off: no endpoint (off), or either process switch with one configured. BAGGAGE names the worker either way.
const SWITCHED_OFF = { routr_otel: { ROUTR_OTEL: "0" }, sdk_disabled: { OTEL_SDK_DISABLED: "true" } };
test("launch hands its sampled span to panes, drops orphan tracestate, and leaves off/unsampled forwarding alone", async () => {
  for (const target of ["split", "worktree"]) for (const mode of ["inherited", "invalid", "none", "unsampled", "off", ...Object.keys(SWITCHED_OFF)]) {
    const env = { HERDR_ENV: "1", ...(mode === "none" ? {} : { TRACEPARENT: mode === "invalid" ? "invalid" : mode === "unsampled" ? parent.slice(0, -2) + "00" : parent }), TRACESTATE: "vendor=STATE_MARKER", BAGGAGE: "BAGGAGE_MARKER", ...SWITCHED_OFF[mode] };
    const x = exporting(env);
    if (mode === "off") { delete x.config.otel; writeFileSync(x.otel.configPath, JSON.stringify(x.config)); }
    let split;
    const r = await launch(["--subscription", "claude", "--name", "fixture", "--model", "sonnet", "--lead-session", "0123456789abcdef0123456789abcdef", ...(target === "worktree" ? ["--worktree", "branch"] : ["--direction", "right"])], {
      env, settings: () => ({ config: x.config }), ready: async () => null, models: async () => null, otel: x.otel,
      run: async (args) => {
        if (args[0] === "worktree" && args[1] === "create") return { ok: true, data: { result: { root_pane: { pane_id: "w1:p1" }, worktree: { path: x.home }, workspace: { workspace_id: "w1" } } } };
        if (args[0] === "pane" && args[1] === "split") { split = args; return { ok: false }; }
        return { ok: false };
      },
    });
    expect(r.state).toBe("failed"); // the fixture refuses after observing the actual pane environment
    expect(split).toBeDefined();
    if (["off", "unsampled", ...Object.keys(SWITCHED_OFF)].includes(mode)) {
      expect(x.spans()).toHaveLength(0);
      expect(split).toContain(`TRACEPARENT=${env.TRACEPARENT}`);
      expect(split).toContain("TRACESTATE=vendor=STATE_MARKER");
      expect(x.spawned).toHaveLength(0);
    } else {
      const s = x.spans()[0];
      expect(split).toContain(`TRACEPARENT=00-${s.traceId}-${s.spanId}-01`);
      expect(split).toContain(mode === "inherited" ? "TRACESTATE=vendor=STATE_MARKER" : "TRACESTATE=");
      expect(s.parentSpanId).toBe(mode === "inherited" ? "00f067aa0ba902b7" : undefined);
    }
    expect(split).toContain("BAGGAGE=gen_ai.conversation.id=0123456789abcdef0123456789abcdef,gen_ai.agent.name=fixture,BAGGAGE_MARKER"); // the lead and the name in every mode
    expect(JSON.stringify(x.batches())).not.toMatch(/BAGGAGE_MARKER|STATE_MARKER|gen_ai\.agent\.name=|gen_ai\.conversation\.id=/);
  }
});

test("launch warnings distinguish its own span from inherited context", async () => {
  const x = exporting({ HERDR_ENV: "1" }), opts = { env: x.env, otel: x.otel, settings: () => ({ config: x.config }), models: async () => null };
  const base = ["--subscription", "claude", "--name", "fixture", "--model", "fixture", "--dry-run"];
  const existing = await launch([...base, "--pane", "w1:p2"], opts);
  expect(existing.warnings.join(" ")).toContain("routr launch span");
  expect(existing.warnings.join(" ")).not.toContain("passed none of TRACEPARENT");
  const inherited = await launch([...base, "--direction", "right"], { ...opts, env: { ...x.env, TRACEPARENT: "x".repeat(513) } });
  expect(inherited.warnings.join(" ")).toContain("routr launch span");
  expect(inherited.warnings.join(" ")).not.toContain("TRACEPARENT was not passed to the worker");
  // BAGGAGE under a launch span is named as without one: replaced when out of limits, kept when too full, each said.
  for (const [baggage, code] of [["x".repeat(8193), "baggage_replaced"], [`k=${"v".repeat(8190)}`, "baggage_unnamed"]]) {
    const r = await launch([...base, "--direction", "right"], { ...opts, env: { ...x.env, BAGGAGE: baggage } });
    expect([code, r.warnings.map(warningCode).filter((c) => c?.startsWith("baggage_"))]).toEqual([code, [code]]);
  }
});

test("a pane screen redacts the generated launch carrier as well as inherited carrier values", async () => {
  // The pane prints what it started with: the generated parent, the BAGGAGE routr composed whole, its members each on
  // a line of their own, and, as a pane split by an earlier launch would, routr's members beside other inherited ones.
  const lead = "0123456789abcdef0123456789abcdef", x = exporting({ HERDR_ENV: "1", TRACEPARENT: parent, BAGGAGE: "team=blue" }); let generated, baggage, ticks = 0;
  const r = await launch(["--subscription", "claude", "--name", "fixture", "--model", "fixture", "--direction", "right", "--lead-session", lead], { env: x.env, otel: x.otel, settings: () => ({ config: x.config }), ready: async () => null, models: async () => null, now: () => ticks, sleep: async (ms) => { ticks += ms; }, run: async (a) => {
    const ok = (result) => ({ ok: true, data: { result } });
    if (a[1] === "split") { generated = a.find((v) => v.startsWith("TRACEPARENT=")).slice(12); baggage = a.find((v) => v.startsWith("BAGGAGE=")).slice(8); return ok({ pane: { pane_id: "w1:p2" } }); }
    if (a[1] === "read") return ok({ text: [generated, baggage, ...baggage.split(","), `gen_ai.conversation.id=${lead},gen_ai.agent.name=fixture,other=1`, `session ${lead}`, "Source it? [y/N]"].join("\n") });
    if (a[1] === "process-info") return ok({ process_info: { shell_pid: 1, foreground_processes: [{ pid: 1 }] } });
    return ok({});
  } });
  expect(r.state).toBe("needs_input"); expect(generated).toBeDefined();
  expect(baggage).toBe(`gen_ai.conversation.id=${lead},gen_ai.agent.name=fixture,team=blue`);
  expect(JSON.stringify(r)).not.toContain(generated);
  expect(JSON.stringify({ ...r, next: [] })).not.toMatch(new RegExp(`gen_ai\\.conversation\\.id=|gen_ai\\.agent\\.name=|${lead}`)); // `next` repeats the launch as typed, its --lead-session too
  expect(r.screen).toContain("other=1"); // only routr's members go, not the line they stood on
});

test("a rerun into an existing pane redacts the members this launch would set, and not an earlier launch's it does not hold", async () => {
  const lead = "0123456789abcdef0123456789abcdef", x = exporting({ HERDR_ENV: "1", BAGGAGE: "team=green" }); let ticks = 0;
  const r = await launch(["--subscription", "claude", "--name", "fixture", "--model", "fixture", "--pane", "w1:p2", "--lead-session", lead], { env: x.env, otel: x.otel, settings: () => ({ config: x.config }), ready: async () => null, models: async () => null, now: () => ticks, sleep: async (ms) => { ticks += ms; }, run: async (a) => {
    const ok = (result) => ({ ok: true, data: { result } });
    if (a[1] === "read") return ok({ text: [`gen_ai.conversation.id=${lead},gen_ai.agent.name=fixture,team=blue`, `session ${lead}`, "Source it? [y/N]"].join("\n") });
    if (a[1] === "process-info") return ok({ process_info: { shell_pid: 1, foreground_processes: [{ pid: 1 }] } });
    return ok({});
  } });
  // The pane was split by an earlier launch and prints what that one gave it. With the same lead, this launch holds
  // the same two members and replaces them, beside another inherited member than its own.
  expect([r.state, r.screen]).toEqual(["needs_input", "<carrier>,<carrier>,team=blue\nsession <carrier>\nSource it? [y/N]"]);
  // Another lead's id is not one this launch holds: it stays, as the contract says.
  const other = await launch(["--subscription", "claude", "--name", "fixture", "--model", "fixture", "--pane", "w1:p2"], { env: x.env, otel: x.otel, settings: () => ({ config: x.config }), ready: async () => null, models: async () => null, now: () => ticks, sleep: async (ms) => { ticks += ms; }, run: async (a) => {
    const ok = (result) => ({ ok: true, data: { result } });
    if (a[1] === "read") return ok({ text: `gen_ai.conversation.id=${lead},gen_ai.agent.name=fixture\nSource it? [y/N]` });
    if (a[1] === "process-info") return ok({ process_info: { shell_pid: 1, foreground_processes: [{ pid: 1 }] } });
    return ok({});
  } });
  expect(other.screen).toBe(`gen_ai.conversation.id=${lead},<carrier>\nSource it? [y/N]`);
});

const attrs = (s) => Object.fromEntries(s.attributes.map(({ key, value }) => [key, value.stringValue ?? value.boolValue ?? (value.intValue == null ? value.doubleValue ?? value.arrayValue?.values.map((v) => v.stringValue) : Number(value.intValue))]));
test("dispatch's classify child exports observed usage, requested and named response model, never reply text", async () => {
  const x = exporting({ TRACEPARENT: parent });
  await adviseCommand("dispatch", "BRIEF_MARKER", { config: x.config }, {}, { env: x.env, otel: x.otel, read: async () => [], askFn: async () => ({
    answers: fact(ans(1, 0.9), { names_location: 0.8 }), provider: "typesafe", model: "jev-1.13.0", request_model: "jev-1.13.0", response_model: "jev-1.13.0", latencyMs: 3,
    usage: { input_tokens: 21, output_tokens: 7, total_tokens: 28, "cache_read.input_tokens": 10 }, reply: "REPLY_MARKER",
  }) });
  const spans = x.spans(), root = spans.find((s) => s.name === "routr dispatch"), child = spans.find((s) => s.name === "classify jev-1.13.0");
  expect(child).toMatchObject({ kind: 3, traceId: root.traceId, parentSpanId: root.spanId });
  expect(attrs(child)).toMatchObject({ "gen_ai.operation.name": "classify", "gen_ai.provider.name": "typesafe", "gen_ai.request.model": "jev-1.13.0", "gen_ai.response.model": "jev-1.13.0", "gen_ai.usage.input_tokens": 21, "gen_ai.usage.output_tokens": 7, "gen_ai.usage.cache_read.input_tokens": 10 });
  expect(attrs(child)).not.toHaveProperty("gen_ai.usage.total_tokens");
  expect(attrs(root)).toMatchObject({ "routr.assessment.names_location": 0.8, "routr.question_set.version": "r5" });
  expect(root.attributes.find((a) => a.key === "routr.assessment.level").value).toEqual({ doubleValue: 1 });
  expect(JSON.stringify(x.batches())).not.toMatch(/BRIEF_MARKER|REPLY_MARKER/);
});

test("record projects only its exact resolved outcome fields, using telemetry's checks", () => {
  const x = exporting(), advice = join(x.home, "advice.json");
  writeFileSync(advice, JSON.stringify({ id: "abc12345", brief_sha: "123456789abc", mode: "dispatch", level: "standard" }));
  const r = recordCommand({ advice, ledger: join(x.home, "ledger.jsonl"), subscription: "codex", model: "MODEL_MARKER", effort: "low", verdict: "NOTE_MARKER", check: "pass", attempts: "2", seconds: "4.5", causes: ["execution"], cause_details: ["tag-marker-5e2a"], note: "NOTE_MARKER" }, [], x.config, { env: {}, otel: x.otel });
  expect(r.ok).toBe(true);
  expect(attrs(x.spans()[0])).toMatchObject({ "routr.verdict": "other", "routr.check": "pass", "routr.level": "standard", "routr.attempts": 2, "routr.seconds": 4.5, "routr.causes": ["execution"], "routr.subscription": "codex", "routr.effort": "low", "routr.effort_from": "given", "routr.advice.id": "abc12345" });
  expect(JSON.stringify(x.batches())).not.toMatch(/MODEL_MARKER|NOTE_MARKER|tag-marker-5e2a/);
});

test("the provider boundary preserves requested identity separately and never echoes it as a response identity", async () => {
  const x = exporting(), valid = replyFetch("typesafe", "valid");
  for (const named of [false, true]) {
    const before = x.spans().length;
    await adviseCommand("subagent", "BRIEF_MARKER", { config: x.config }, {}, { env: {}, otel: x.otel,
      askFn: (state, questions, opts) => ask(state, questions, { ...opts, env: { TYPESAFE_API_KEY: "KEY_MARKER" }, fetchFn: async (url, init) => {
        const j = await (await valid(url, init)).json();
        if (named) j.model = "jev-1.15.0";
        j.usage["reasoning.output_tokens"] = 3;
        return Response.json(j);
      } }),
    });
    const span = x.spans().slice(before).find((s) => s.kind === 3);
    expect(attrs(span)["gen_ai.request.model"]).toBe("jev-1.14.0");
    expect(attrs(span)["gen_ai.response.model"]).toBe(named ? "jev-1.15.0" : undefined);
    expect(attrs(span)["gen_ai.usage.reasoning.output_tokens"]).toBe(3);
  }
});

test("registered decision model names survive exactly, and check flag text is projected to fixed codes", async () => {
  const x = exporting(), model = "clef-flash:9b-q8_0";
  x.config.decision = { provider: "ollama" };
  await adviseCommand("subagent", "BRIEF_MARKER", { config: x.config }, {}, { env: {}, otel: x.otel, askFn: async () => ({ provider: "ollama", model, request_model: model, response_model: model, answers: ans(1, 0.9), latencyMs: 1 }) });
  const child = x.spans().find((s) => s.kind === 3);
  expect(child.name).toBe(`classify ${model}`); expect(attrs(child)["gen_ai.response.model"]).toBe(model);
  const brief = join(x.home, "brief"), report = join(x.home, "report"); writeFileSync(brief, "BRIEF_MARKER"); writeFileSync(report, "REPORT_MARKER");
  await checkCommand({ brief, report }, { config: x.config, env: {}, otel: x.otel, askFn: async () => ({ provider: "ollama", model, request_model: model, answers: { verdict: { choice: "partial" }, work_type: { choice: "implement" } }, latencyMs: 1 }) });
  expect(attrs(x.spans().find((s) => s.name === "routr check"))["routr.check.flags"]).toContain("verdict_partial");
});

test("usage has per-subscription children and orchestration commands emit only classified outcomes", async () => {
  const x = exporting();
  await usageCommand(["--level", "standard"], x.config, {}, { otel: x.otel, env: {}, read: async () => [{ pool: "codex", source: "app-server", headroom: 0.7, windows: [], ageSec: 0 }] });
  const root = x.spans().find((s) => s.name === "routr usage"), child = x.spans().find((s) => s.name === "routr usage codex");
  expect(attrs(root)["routr.level"]).toBe("standard");
  expect(child.parentSpanId).toBe(root.spanId);
  expect(attrs(child)).toMatchObject({ "routr.subscription": "codex", "routr.usage.state": "live", "routr.usage.source": "app-server" });
  const opts = { otel: x.otel, env: {}, settings: () => ({ config: x.config }) };
  for (const [cmd, fn, args] of [["send", sendCommand, []], ["wait", waitCommand, ["--timeout", "0"]], ["workers", workersCommand, []], ["stop", stopCommand, []], ["cleanup", cleanup, ["--unknown"]]]) {
    const before = x.spans().length;
    await fn(args, opts);
    expect(x.spans().slice(before)).toHaveLength(1);
    expect(x.spans().slice(before)[0].name).toBe(`routr ${cmd}`);
    if (["send", "stop", "cleanup"].includes(cmd)) expect(attrs(x.spans().at(-1))["error.type"]).toBeDefined();
  }
});

test("dispatch emits Grok Build candidates under the current subscription id", async () => {
  const x = exporting();
  x.config.subscriptions = { grok: { hardest_work: "strong", reserve: 0 }, agy: { hardest_work: "strong", reserve: 0, use: "first" } };
  const r = await adviseCommand("dispatch", "fixture task", { config: x.config }, {}, {
    env: {}, otel: x.otel, askFn: async () => { throw new Error("fixture offline"); },
    read: async () => ["grok", "agy"].map((pool) => ({ pool, source: `${pool} usage`, headroom: 0.8, windows: [], ageSec: 0 })),
  });
  expect(r.subscriptions.candidates.normal).toEqual(["grok"]);
  expect(attrs(x.spans().find((s) => s.name === "routr dispatch"))["routr.candidates"]).toEqual(["agy", "grok"]);
});

test("parallel usage child durations measure their own reading rather than the slowest subscription", async () => {
  const x = exporting(); x.config.subscriptions = { claude: {}, codex: {} };
  // Far apart: Windows timers tick about every 15 ms, and a busy CI runner adds more (a 40 ms gap failed there twice).
  const readers = Object.fromEntries([["claude", 150], ["codex", 1]].map(([name, delay]) => [name, { source: "app-server", speed: "inline", read: async () => { await Bun.sleep(delay); return { pool: name, windows: [], headroom: 0.7 }; } }]));
  const readings = usageReadings({ configPath: null, store: memoryStore(), readers, signIn: { state: async () => ({ state: "yes", billing: null }), kept: () => null, why: () => "" } });
  await usageCommand([], x.config, {}, { env: {}, otel: x.otel, readings });
  const duration = (name) => { const s = x.spans().find((s) => s.name === `routr usage ${name}`); return Number(BigInt(s.endTimeUnixNano) - BigInt(s.startTimeUnixNano)); };
  expect(duration("codex")).toBeLessThan(duration("claude") * 0.7);
});

test("named usage includes its fresh read and admits recorded statusline source names", async () => {
  const x = exporting(); x.config.subscriptions = { kiro: {} };
  await usageCommand(["kiro"], x.config, {}, { env: {}, otel: x.otel, sources: { kiro: { source: "kiro /usage", check: async () => { await Bun.sleep(35); return { ok: true }; } } }, read: async () => [{ pool: "kiro", source: "statusline", ageSec: 0, headroom: 0.8, windows: [] }] });
  const child = x.spans().find((s) => s.name === "routr usage kiro");
  expect(Number(BigInt(child.endTimeUnixNano) - BigInt(child.startTimeUnixNano))).toBeGreaterThanOrEqual(30000000);
  expect(attrs(child)["routr.usage.source"]).toBe("statusline");
});

test("a terminal launch reports its backend, keeps its index entry, and cleanup --worker links to it", async () => {
  const x = exporting({ HC_TERMINAL_ID: "t3", CODEX_THREAD_ID: "01a1f952-b5ab-7fe0-89e1-f7887d45923e" }), advice = join(x.home, "advice.json"), task = "BRIEF_MARKER";
  writeFileSync(advice, JSON.stringify({ id: "abc12345", brief_sha: briefSha(task), mode: "dispatch", level: "standard" }));
  const answer = (o) => ({ code: 0, out: JSON.stringify(o) });
  let label = null;
  // Its runner, as it starts Claude Code: the id it gave it, recorded beside the record.
  const given = "8d997247-4335-4a7b-8a2e-d883ab27799f";
  const hc = async (cmd, a) => { if (a[0] === "run") { label = a.find((v) => v.startsWith("routr.worker="))?.slice("routr.worker=".length);
    const run = a[a.indexOf("--run") + 1];
    writeFileSync(join(run, "run.json"), JSON.stringify({ pid: 1, started_at: new Date().toISOString(), id: a[a.indexOf("--id") + 1], harness_pid: 2, session: given })); }
    return cmd === "herdr-app" ? answer({}) : a[0] === "get" && a[1] === "t3" ? answer({ address: "t3", state: "live", foreground: { name: "zsh" }, labels: { "herdr.space": "sp0123456789abcdef" } })
      : a[0] === "get" ? answer({ address: "t9", parent: "t3", name: "traced", state: "live", labels: { "routr.worker": label }, status: { state: "done" }, turn: 1 }) : a[0] === "run" ? answer({ address: "t9" })
      : a[0] === "send" ? answer({ turn: 2, started: true }) : answer({}); };
  const opts = { env: x.env, otel: x.otel, settings: () => ({ config: x.config }), hc, self: (a) => ["/bin/routr", ...a], models: async () => null, ready: async () => null, sleep: async () => {} };
  const r = await launch(["--subscription", "claude", "--name", "traced", "--model", "sonnet", "--task", task, "--advice", advice], opts);
  expect([r.state, r.worker.backend]).toEqual(["prompted", "terminal"]);
  // The app space is missing on the worker. The warnings travel as codes alone.
  const logs = join(x.home, ".cache/routr/otel/logs");
  const queued = readdirSync(logs).map((file) => readFileSync(join(logs, file), "utf8")).join("");
  expect(queued).toContain("lead_terminal_suspect");
  expect(queued).toContain("worker_placement");
  expect(queued + JSON.stringify(x.batches())).not.toContain(r.lead_terminal.space);
  const s = x.spans().find((v) => v.name === "routr launch"), a = attrs(s);
  expect(a).toMatchObject({ "routr.kind": "claude", "routr.backend": "terminal", "routr.launch.state": "prompted", "gen_ai.agent.name": "traced" });
  // The task the worker took: a CLIENT child of the launch, naming the session its runner started Claude Code under.
  const handed = x.spans().filter((v) => v.name === "invoke_agent traced");
  expect(handed).toHaveLength(1);
  expect(handed[0]).toMatchObject({ kind: 3, traceId: s.traceId, parentSpanId: s.spanId });
  expect(attrs(handed[0])).toMatchObject({ "gen_ai.operation.name": "invoke_agent", "gen_ai.provider.name": "anthropic", "gen_ai.agent.name": "traced", "routr.backend": "terminal", "routr.launch.id": a["routr.launch.id"], "routr.model": "sonnet" });
  expect(attrs(handed[0])["gen_ai.conversation.id"]).toBe(given);
  expect(attrs(handed[0])).not.toHaveProperty("routr.conversation.missing");
  expect(BigInt(handed[0].startTimeUnixNano) >= BigInt(s.startTimeUnixNano) && BigInt(handed[0].endTimeUnixNano) <= BigInt(s.endTimeUnixNano)).toBe(true);
  // A message it took: the send span carries the lead's conversation, and its child the delivery, linked to the launch.
  const lead = "12345678-1234-4123-8123-123456789abd";
  expect((await sendCommand(["--name", "traced", "--kind", "other", "--task", "MESSAGE_MARKER"], { ...opts, env: { ...x.env, CLAUDE_CODE_SESSION_ID: lead } })).state).toBe("delivered");
  const sent = x.spans().find((v) => v.name === "routr send"), child = x.spans().filter((v) => v.name === "invoke_agent traced").at(-1);
  expect(attrs(sent)).toMatchObject({ "gen_ai.conversation.id": lead, "routr.send.state": "delivered" });
  expect(sent.links).toEqual([{ traceId: s.traceId, spanId: s.spanId, attributes: [] }]);
  expect(child).toMatchObject({ kind: 3, traceId: sent.traceId, parentSpanId: sent.spanId });
  expect(attrs(child)).toMatchObject({ "gen_ai.agent.name": "traced", "routr.backend": "terminal", "routr.launch.id": a["routr.launch.id"], "gen_ai.conversation.id": given });
  expect(JSON.stringify(x.spans())).not.toContain("BRIEF_MARKER");
  expect(JSON.stringify(x.spans())).not.toContain("MESSAGE_MARKER");
  const index = new LaunchIndex({ home: x.home }), entry = index.match({ advice_id: "abc12345" });
  expect(entry).toMatchObject({ backend: "terminal", traceId: s.traceId, spanId: s.spanId, pane_id: null, launch_id: a["routr.launch.id"] });
  expect((await cleanup(["--worker", "traced"], { env: x.env, otel: x.otel, settings: () => ({ config: x.config }), hc })).state).toBe("removed");
  expect(index.entries()[0].finished_at).toEqual(expect.any(String));
});

// Advice for a task, as dispatch saves it: launch requires it.
const adviceFor = (home, task) => { const f = join(home, `advice-${briefSha(task).slice(0, 8)}.json`); writeFileSync(f, JSON.stringify({ id: "abc12345", brief_sha: briefSha(task), mode: "dispatch", level: "standard" })); return f; };
test("a traced terminal Codex launch waits for the session its own record files under the worker's first message; send names it; Kiro says why it has none", async () => {
  const codexHome = scratch("codex-home"), x = exporting({ HC_TERMINAL_ID: "t3", CODEX_HOME: codexHome }), V7 = "01a1f952-b5ab-7fe0-89e1-f7887d45923e";
  let label = null, looks = 0, ticks = 0, dir = null, id = null;
  const answer = (o) => ({ code: 0, out: JSON.stringify(o) });
  // Codex writes its rollout only once it has taken its first message: here, after launch's third look for it.
  const rollout = () => {
    const d = new Date(), day = join(codexHome, "sessions", String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0"));
    mkdirSync(day, { recursive: true });
    const text = `Your task is in ${join(dir, `prompt-${id}.md`)}. Read that whole file now and do what it says.`;
    writeFileSync(join(day, "rollout-x.jsonl"), [{ type: "session_meta", payload: { id: V7, timestamp: d.toISOString() } },
      { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } }].map((l) => JSON.stringify(l)).join("\n"));
  };
  const hc = async (cmd, a) => {
    if (a[0] === "run") { label = a.find((v) => v.startsWith("routr.worker="))?.slice("routr.worker=".length); dir = a[a.indexOf("--run") + 1]; id = a[a.indexOf("--id") + 1];
      writeFileSync(join(dir, "run.json"), JSON.stringify({ pid: 1, started_at: new Date(Date.now() - 1000).toISOString(), id, harness_pid: 2 })); }
    return cmd === "herdr-app" ? answer({}) : a[0] === "get" && a[1] === "t3" ? answer({ address: "t3", state: "live", labels: {} })
      : a[0] === "get" ? answer({ address: "t9", parent: "t3", name: "codexw", state: "live", labels: { "routr.worker": label }, status: { state: "working" }, turn: 1 }) : a[0] === "run" ? answer({ address: "t9" })
      : a[0] === "send" ? answer({ turn: 2, started: true }) : answer({}); };
  const opts = { env: x.env, otel: x.otel, settings: () => ({ config: x.config }), hc, self: (a) => ["/bin/routr", ...a], models: async () => null, ready: async () => null,
    now: () => ticks, sleep: async (ms) => { ticks += ms; if (++looks === 3) rollout(); } };
  const r = await launch(["--subscription", "codex", "--name", "codexw", "--model", "m", "--task", "BRIEF_MARKER", "--advice", adviceFor(x.home, "BRIEF_MARKER")], opts);
  expect([r.state, r.worker.session]).toEqual(["prompted", V7]);
  const s = x.spans().find((v) => v.name === "routr launch"), handed = x.spans().find((v) => v.name === "invoke_agent codexw");
  expect(handed.parentSpanId).toBe(s.spanId);
  expect(attrs(handed)["gen_ai.conversation.id"]).toBe(V7);
  expect((await sendCommand(["--name", "codexw", "--kind", "other", "--task", "MESSAGE_MARKER"], opts)).state).toBe("delivered");
  expect(attrs(x.spans().filter((v) => v.name === "invoke_agent codexw").at(-1))["gen_ai.conversation.id"]).toBe(V7);
  expect((await workersCommand(["--name", "codexw"], { ...opts, hc })).workers[0]).toMatchObject({ session: V7 });
  expect((await cleanup(["--worker", "codexw"], { env: x.env, otel: x.otel, settings: () => ({ config: x.config }), hc: async (cmd, a) => (a[0] === "get" && a[1] !== "t3" ? answer({ address: "t9", parent: "t3", name: "codexw", state: "live", labels: { "routr.worker": label }, status: { state: "done" }, turn: 1 }) : hc(cmd, a)) })).state).toBe("removed");
  // Kiro keeps no id routr can prove is its worker's: none is guessed, and launch does not wait for one.
  looks = 0;
  const k = await launch(["--subscription", "kiro", "--name", "kirow", "--model", "m", "--task", "BRIEF_MARKER", "--advice", adviceFor(x.home, "BRIEF_MARKER")], { ...opts, hc: async (cmd, a) => { const v = await hc(cmd, a); return a[0] === "get" && a[1] !== "t3" ? answer({ ...JSON.parse(v.out), name: "kirow" }) : v; } });
  expect([k.state, k.worker.session, k.worker.session_missing]).toEqual(["prompted", null, "no_source"]);
  expect(looks).toBe(0);
  const kh = attrs(x.spans().find((v) => v.name === "invoke_agent kirow"));
  expect(kh).not.toHaveProperty("gen_ai.conversation.id");
  expect(kh["routr.conversation.missing"]).toBe("no_source");
});

test("a pane worker's id: herdr's report waited for when its hook lags, a bounded wait that says not_found, none for Kiro", async () => {
  const run = (kind, reports) => {
    let started = false, gets = 0;
    return async (a) => {
      const ok = (result) => ({ ok: true, data: { result } });
      if (a[0] === "pane" && a[1] === "get") { const v = reports[Math.min(gets++, reports.length - 1)]; return ok({ pane: { pane_id: "w1:p2", terminal_id: "term-1", ...(v ? { agent_session: { kind: "id", value: v } } : {}) } }); }
      if (a[1] === "split") return ok({ pane: { pane_id: "w1:p2" } });
      if (a[1] === "read") return ok({ text: started ? "Welcome\n❯" : "user % " });
      if (a[1] === "process-info") return ok({ process_info: { shell_pid: 1, foreground_processes: [{ pid: 1, cwd: process.cwd() }] } });
      if (a[1] === "start") { started = true; return ok({}); }
      if (a[0] === "agent" && a[1] === "get") return started ? ok({ agent: { agent: kind, agent_status: "idle", interactive_ready: true, cwd: process.cwd(), terminal_id: "term-1" } }) : { ok: false, data: { error: { code: "agent_not_found" } } };
      if (a[0] === "pane" && a[1] === "list") return ok({ panes: [{ pane_id: "w1:p2", workspace_id: "w1", terminal_id: "term-1", agent_status: "idle" }] });
      if (a[0] === "workspace") return ok({ workspaces: [{ workspace_id: "w1" }] });
      return ok({});
    };
  };
  const V7 = "01a1f952-b5ab-7fe0-89e1-f7887d45923e";
  for (const [kind, reports, want] of [["codex", [null, null, null, V7], { "gen_ai.conversation.id": V7 }], ["codex", [null], { "routr.conversation.missing": "not_found" }], ["kiro", [V7], { "routr.conversation.missing": "no_source" }]]) {
    const x = exporting({ HERDR_ENV: "1" });
    let ticks = 0;
    const r = await launch(["--subscription", kind, "--name", "panew", "--model", "m", "--direction", "right", "--task", "BRIEF_MARKER", "--advice", adviceFor(x.home, "BRIEF_MARKER")],
      { env: x.env, otel: x.otel, settings: () => ({ config: x.config }), run: run(kind, reports), models: async () => ["m"], ready: async () => null, now: () => ticks, sleep: async (ms) => { ticks += ms; } });
    expect([kind, r.state]).toEqual([kind, "prompted"]);
    const h = attrs(x.spans().find((v) => v.name === "invoke_agent panew"));
    expect([kind, h]).toMatchObject([kind, want]);
    if (want["routr.conversation.missing"]) expect(h).not.toHaveProperty("gen_ai.conversation.id");
  }
});

test("a pane launch records identity, session and immutable index; cleanup and later record link to it", async () => {
  const x = exporting({ HERDR_ENV: "1", CODEX_THREAD_ID: "019a1aaa-1234-7123-8123-123456789abc" }), advice = join(x.home, "advice.json"), task = "BRIEF_MARKER";
  writeFileSync(advice, JSON.stringify({ id: "abc12345", brief_sha: briefSha(task), mode: "dispatch", level: "standard" }));
  let ticks = 0, started = false, busy = false, startedWith = null;
  const session = "12345678-1234-4123-8123-123456789abc", run = async (a) => {
    const ok = (result) => ({ ok: true, data: { result } });
    if (a[0] === "pane" && a[1] === "get") return ok({ pane: { pane_id: "w1:p2", terminal_id: "term-1", agent_session: { kind: "id", value: session } } });
    if (a[1] === "split") return ok({ pane: { pane_id: "w1:p2" } });
    if (a[1] === "read") return ok({ text: started ? "Welcome\n❯" : "user % " });
    if (a[1] === "process-info") return ok({ process_info: { shell_pid: 1, foreground_processes: [{ pid: 1, cwd: process.cwd() }] } });
    if (a[1] === "start") { started = true; startedWith = a; return ok({}); }
    if (a[0] === "agent" && a[1] === "get") return started ? ok({ agent: { agent: "claude", agent_status: busy ? "working" : "idle", interactive_ready: true, cwd: process.cwd(), terminal_id: "term-1" } }) : { ok: false, data: { error: { code: "agent_not_found" } } };
    if (a[0] === "pane" && a[1] === "list") return ok({ panes: [{ pane_id: "w1:p2", workspace_id: "w1", terminal_id: "term-1", agent_status: "idle" }] });
    if (a[0] === "workspace") return ok({ workspaces: [{ workspace_id: "w1" }] });
    return ok({});
  };
  const opts = { env: x.env, otel: x.otel, settings: () => ({ config: x.config }), run, models: async () => null, ready: async () => null, now: () => ticks, sleep: async (ms) => { ticks += ms; } };
  const index = new LaunchIndex({ home: x.home }), args = ["--subscription", "claude", "--name", "fixture", "--model", "sonnet", "--direction", "right", "--task", task, "--advice", advice];
  expect((await launch([...args, "--dry-run"], opts)).state).toBe("planned");
  expect(index.entries()).toEqual([]);
  expect((await launch(args, { ...opts, run: async () => ({ ok: false }) })).state).toBe("failed");
  expect(index.entries()).toEqual([]);
  const r = await launch(args, opts);
  expect(r.state).toBe("prompted");
  const s = x.spans().find((s) => s.name === "routr launch" && attrs(s)["routr.launch.state"] === "prompted"), a = attrs(s);
  expect(a).toMatchObject({ "routr.kind": "claude", "routr.backend": "pane", "routr.launch.state": "prompted", "gen_ai.agent.name": "fixture", "routr.model": "sonnet", "routr.advice.matched": true, "gen_ai.conversation.id": x.env.CODEX_THREAD_ID, "routr.cwd": "." });
  expect(a).not.toHaveProperty("gen_ai.request.model");
  // The launch runs in the lead's conversation; the worker's is on the task it took: the id launch started Claude Code
  // under, whatever herdr's hook says.
  const handed = x.spans().find((v) => v.name === "invoke_agent fixture" && v.parentSpanId === s.spanId);
  expect(handed).toMatchObject({ kind: 3, traceId: s.traceId });
  const given = startedWith[startedWith.indexOf("--session-id") + 1];
  expect(given).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(attrs(handed)).toMatchObject({ "gen_ai.operation.name": "invoke_agent", "gen_ai.provider.name": "anthropic", "gen_ai.agent.name": "fixture", "gen_ai.conversation.id": given,
    "routr.backend": "pane", "routr.launch.id": a["routr.launch.id"], "routr.cwd": "." });
  // A dry run and a failed launch handed nothing over.
  expect(x.spans().filter((v) => v.name === "invoke_agent fixture")).toHaveLength(1);
  const entry = index.match({ advice_id: "abc12345" });
  expect(entry).not.toHaveProperty("worker_id");
  expect(entry).toMatchObject({ traceId: s.traceId, spanId: s.spanId, pane_id: "w1:p2", terminal_id: "term-1", launch_id: a["routr.launch.id"] });
  // A rerun turned away (the worker busy) delivered nothing: no launch, and the original's entry stays as it was.
  busy = true;
  const turned = await launch(["--subscription", "claude", "--name", "fixture", "--model", "sonnet", "--pane", "w1:p2", "--task", task, "--advice", advice], opts);
  busy = false;
  expect([turned.state, turned.launch_id]).toEqual(["needs_input", null]);
  expect(index.entries().map((e) => [e.launch_id, Boolean(e.finished_at)])).toEqual([[r.launch_id, false]]);
  const rerun = await launch(["--subscription", "claude", "--name", "fixture", "--model", "sonnet", "--pane", "w1:p2", "--task", task, "--advice", advice], opts);
  expect(rerun.state).toBe("prompted");
  // A recovery rerun is its own launch: its own id in its answer and span, whatever is exported, linked to the original.
  expect([r.launch_id, rerun.launch_id]).toEqual([a["routr.launch.id"], expect.any(String)]);
  expect(rerun.launch_id).not.toBe(r.launch_id);
  const rs = x.spans().filter((sp) => sp.name === "routr launch" && attrs(sp)["routr.launch.id"] === rerun.launch_id)[0];
  // The rerun adopted the agent already in the pane, which kept its own session, model and effort: its task's span names
  // herdr's report of its session, and neither model nor effort.
  const adopted = attrs(x.spans().find((v) => v.name === "invoke_agent fixture" && v.parentSpanId === rs.spanId));
  expect(adopted).toMatchObject({ "routr.backend": "pane", "routr.launch.id": rerun.launch_id, "gen_ai.conversation.id": session });
  expect(Object.keys(adopted).filter((k) => ["routr.model", "routr.effort"].includes(k))).toEqual([]);
  expect([attrs(rs)["routr.launch.id"], rs.links]).toEqual([rerun.launch_id, [{ traceId: s.traceId, spanId: s.spanId, attributes: [] }]]);
  // The rerun takes over the pane: the original entry ends, and the rerun's own is the active one.
  expect(index.entries().map((e) => [e.launch_id, Boolean(e.finished_at)])).toEqual(expect.arrayContaining([[r.launch_id, true], [rerun.launch_id, false]]));
  expect(index.entries()).toHaveLength(2);
  expect((await cleanup(["--pane", "w1:p2"], opts)).state).toBe("closed");
  const c = x.spans().find((s) => s.name === "routr cleanup");
  expect(c.links).toContainEqual({ traceId: rs.traceId, spanId: rs.spanId, attributes: [] });
  // Cleanup carries neither conversation: no lead id is read there, and the worker's is on the launch's child.
  expect(attrs(c)).not.toHaveProperty("gen_ai.conversation.id");
  expect(index.entries().every((e) => e.finished_at)).toBe(true);
  // Its record names the rerun's launch, and links to its span; by advice alone, two launches used it: no link.
  recordCommand({ advice, ledger: join(x.home, "ledger.jsonl"), subscription: "claude", model: "sonnet", effort: "low", verdict: "done", check: "pass", launch: rerun.launch_id }, [], x.config, { env: {}, otel: x.otel });
  expect(x.spans().filter((s) => s.name === "routr record").at(-1).links).toEqual([{ traceId: rs.traceId, spanId: rs.spanId, attributes: [] }]);
  recordCommand({ advice, ledger: join(x.home, "ledger.jsonl"), subscription: "claude", model: "sonnet", effort: "low", verdict: "done", check: "pass" }, [], x.config, { env: {}, otel: x.otel });
  expect(x.spans().filter((s) => s.name === "routr record").at(-1).links ?? []).toEqual([]);
});

function traceRepository(x) {
  const repo = join(x.home, "repo"), tree = join(x.home, "tree"); mkdirSync(repo);
  const git = (...args) => {
    const r = Bun.spawnSync(["git", "-C", repo, ...args]); expect(r.exitCode, r.stderr.toString()).toBe(0);
  };
  git("init", "-b", "main"); git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "--allow-empty", "-m", "fixture");
  return { repo, tree, git };
}

test.each(["--worktree", "--path"])("cleanup %s links the relaunched worktree rather than its finished predecessor", async (flag) => {
  const x = exporting(), { repo, tree, git } = traceRepository(x), index = new LaunchIndex({ home: x.home });
  git("worktree", "add", "-b", "worker", tree);
  const identity = traceIdentity(tree), first = { launch_id: "12345678-1234-4123-8123-123456789abc", backend: "headless", repository: null,
    project_hash: identity.project_hash, path_hash: identity.path_hash, branch: "worker", traceId: "1".repeat(32), spanId: "2".repeat(16), created_at: new Date().toISOString() };
  const opts = { env: {}, otel: x.otel, settings: () => ({ config: x.config }) }, args = ["--cwd", repo, flag, flag === "--path" ? tree : "worker"];
  expect(index.add(first)).toBe(true);
  expect((await cleanup(args, opts)).state).toBe("removed");
  expect(index.entries().find((e) => e.launch_id === first.launch_id).finished_at).toBeDefined();
  git("worktree", "add", tree, "worker");
  const second = { ...first, launch_id: "22345678-1234-4123-8123-123456789abc", spanId: "3".repeat(16) };
  expect(index.add(second)).toBe(true);
  expect((await cleanup(args, opts)).state).toBe("removed");
  expect(x.spans().at(-1).links).toEqual([{ traceId: second.traceId, spanId: second.spanId, attributes: [] }]);
  expect(index.entries().every((e) => e.finished_at)).toBe(true);
});

test("the real CLI consumes --lead-session independently of the brief and queues under --config", () => {
  const x = exporting(), id = "019a1aaa-1234-7123-8123-123456789abc";
  writeFileSync(join(x.home, ".cache/routr/otel/sender.lock"), JSON.stringify({ pid: process.pid, token: "fixture" }));
  const env = cliEnv(x.home, { PATH: x.home, CODEX_THREAD_ID: "", CLAUDE_CODE_SESSION_ID: "", CURSOR_CONVERSATION_ID: "", ANTIGRAVITY_CONVERSATION_ID: "", OTEL_SDK_DISABLED: "false", ROUTR_OTEL: "1" });
  const r = Bun.spawnSync([process.execPath, SCRIPT, "dispatch", "--config", x.otel.configPath, "--lead-session", id, "BRIEF_MARKER"], { env });
  const result = JSON.parse(r.stdout.toString());
  expect(result.ok).toBe(true); expect(result.brief_chars).toBe(12);
  expect(x.spans().find((s) => s.name === "routr dispatch")).toBeDefined();
  expect(attrs(x.spans().find((s) => s.name === "routr dispatch"))["gen_ai.conversation.id"]).toBe(id);
  const refused = Bun.spawnSync([process.execPath, SCRIPT, "dispatch", "--config", x.otel.configPath, "--task-file", join(x.home, "missing")], { env });
  expect(JSON.parse(refused.stdout.toString()).ok).toBe(false);
  expect(x.spans().filter((s) => s.name === "routr dispatch")).toHaveLength(2);
  for (const args of [["BRIEF_MARKER", "--lead-session"], ["BRIEF_MARKER", "--lead-session", id, "--lead-session", id]]) {
    const bad = Bun.spawnSync([process.execPath, SCRIPT, "dispatch", "--config", x.otel.configPath, ...args], { env });
    expect(JSON.parse(bad.stdout.toString()).ok).toBe(true);
    expect(JSON.parse(bad.stdout.toString()).warnings).toContain(args.length === 2
      ? "--lead-session looks like a flag routr dispatch does not take; read as part of the brief"
      : "--lead-session was ignored: no valid session id was supplied");
  }
});

test("inline advice preserves a flag-like lead-session phrase verbatim", () => {
  const brief = "fix the --lead-session parsing bug";
  for (const on of [true, false]) {
    const x = exporting(); if (!on) { delete x.config.otel; writeFileSync(x.otel.configPath, JSON.stringify(x.config)); }
    writeFileSync(join(x.home, ".cache/routr/otel/sender.lock"), JSON.stringify({ pid: process.pid, token: "fixture" }));
    const env = cliEnv(x.home, { PATH: x.home, OTEL_SDK_DISABLED: "false", ROUTR_OTEL: "1" });
    for (const mode of ["dispatch", "subagent"]) {
      const child = Bun.spawnSync([process.execPath, SCRIPT, mode, ...brief.split(" "), "--config", x.otel.configPath], { env });
      expect(child.exitCode).toBe(0); const r = JSON.parse(child.stdout.toString());
      expect(r.ok).toBe(true); expect(r.brief_sha).toBe(briefSha(brief)); expect(r.brief_chars).toBe(brief.length);
      expect(r.warnings).toContain(`--lead-session looks like a flag routr ${mode} does not take; read as part of the brief`);
    }
  }
});

test("malformed lead ids remain in inline advice while launch drops them with a fixed warning, on or off", async () => {
  for (const on of [true, false]) {
    const x = exporting(); if (!on) { delete x.config.otel; writeFileSync(x.otel.configPath, JSON.stringify(x.config)); }
    writeFileSync(join(x.home, ".cache/routr/otel/sender.lock"), JSON.stringify({ pid: process.pid, token: "fixture" }));
    const env = cliEnv(x.home, { PATH: x.home, CODEX_THREAD_ID: "", CLAUDE_CODE_SESSION_ID: "", CURSOR_CONVERSATION_ID: "", ANTIGRAVITY_CONVERSATION_ID: "", OTEL_SDK_DISABLED: "false", ROUTR_OTEL: "1" });
    for (const mode of ["dispatch", "subagent"]) {
      const child = Bun.spawnSync([process.execPath, SCRIPT, mode, "BRIEF_MARKER", "--lead-session", "PRIVATE_INVALID_ID", "--config", x.otel.configPath], { env });
      expect(child.exitCode).toBe(0); const r = JSON.parse(child.stdout.toString());
      expect(r.ok).toBe(true); expect(r.brief_chars).toBe("BRIEF_MARKER --lead-session PRIVATE_INVALID_ID".length);
      expect(r.warnings).toContain(`--lead-session looks like a flag routr ${mode} does not take; read as part of the brief`);
      expect(child.stdout.toString()).not.toContain("PRIVATE_INVALID_ID");
    }
    const r = await launch(["--subscription", "claude", "--name", "fixture", "--model", "fixture", "--lead-session", "PRIVATE_INVALID_ID", "--dry-run"], { env: {}, otel: x.otel, settings: () => ({ config: x.config }) });
    expect(r.ok).toBe(true); expect(r.state).toBe("planned");
    expect(r.warnings).toContain("--lead-session was ignored: no valid session id was supplied");
    expect(JSON.stringify(r)).not.toContain("PRIVATE_INVALID_ID");
  }
});

test("housekeeping emits nothing even when an argument names an emitting command", () => {
  const x = exporting();
  writeFileSync(join(x.home, ".cache/routr/otel/sender.lock"), JSON.stringify({ pid: process.pid, token: "fixture" }));
  const env = cliEnv(x.home, { PATH: x.home, OTEL_SDK_DISABLED: "false", ROUTR_OTEL: "1" });
  for (const args of [["share", "--out", "usage"], ["assess", "--ledger", "launch"], ["setup", "--show"], ["dispatch", "--version"]]) {
    const r = Bun.spawnSync([process.execPath, SCRIPT, ...args, "--config", x.otel.configPath], { env, cwd: x.home });
    expect(r.exitCode).toBe(0);
  }
  expect(x.batches()).toEqual([]);
});

test("a line dispatch refuses records no span: tracing reads the line as dispatch does", () => {
  const x = exporting();
  writeFileSync(join(x.home, ".cache/routr/otel/sender.lock"), JSON.stringify({ pid: process.pid, token: "fixture" }));
  const env = cliEnv(x.home, { PATH: x.home, OTEL_SDK_DISABLED: "false", ROUTR_OTEL: "1", ROUTR_NO_UPDATE: "1" });
  const run = (args) => Bun.spawnSync([process.execPath, SCRIPT, ...args], { env, cwd: x.home, stdin: "ignore" });
  // A traced command reached first, after a global flag, is unknown usage, and so is a second --config before a command.
  const refused = [...Object.keys(COMMANDS).filter((n) => COMMANDS[n].trace && COMMANDS[n].reach === "first").map((n) => ["--config", x.otel.configPath, n]),
    ["--config", x.otel.configPath, "--config", x.otel.configPath, "dispatch", "safe task"], ["--config", x.otel.configPath, "constructor"]];
  expect(refused.length).toBeGreaterThan(3);
  for (const args of refused) { const r = run(args); expect([args, r.exitCode]).toEqual([args, 2]); }
  expect(x.batches()).toEqual([]);
  // The same export records the span of a line that runs.
  expect(run(["--config", x.otel.configPath, "check", "--brief", "none", "--report", "none"]).exitCode).toBe(0);
  expect(x.spans().map((s) => s.name)).toEqual(["routr check"]);
});

test("detached background usage emits no spans through the CLI or module command", async () => {
  const x = exporting({ TRACEPARENT: parent });
  writeFileSync(join(x.home, ".cache/routr/otel/sender.lock"), JSON.stringify({ pid: process.pid, token: "fixture" }));
  const env = cliEnv(x.home, { PATH: x.home, TRACEPARENT: parent, OTEL_SDK_DISABLED: "false", ROUTR_OTEL: "1" });
  for (const words of [["--background"], ["grok", "--background", "--level", "basic"]]) {
    const r = Bun.spawnSync([process.execPath, SCRIPT, "usage", ...words, "--config", x.otel.configPath], { env });
    expect(r.exitCode).toBe(0); expect(x.batches()).toEqual([]);
  }
  await usageCommand(["--background"], x.config, {}, { env: x.env, otel: x.otel, read: async () => [] });
  expect(x.batches()).toEqual([]); expect(x.spawned).toEqual([]);
});

test("a throwing record trace hook cannot fail an already written ledger row", () => {
  const x = exporting(), advice = join(x.home, "advice.json"), ledger = join(x.home, "ledger.jsonl");
  writeFileSync(advice, JSON.stringify({ id: "abc12345", brief_sha: "123456789abc", mode: "dispatch", level: "standard" }));
  const match = spyOn(LaunchIndex.prototype, "match").mockImplementation(() => { throw new Error("private trace bug"); });
  try {
    const r = recordCommand({ advice, ledger, subscription: "claude", model: "fixture", effort: "low", verdict: "done", check: "pass" }, [], x.config, { env: {}, otel: x.otel });
    expect(match).toHaveBeenCalledTimes(1); expect(r.ok).toBe(true);
    const rows = readFileSync(ledger, "utf8").trim().split("\n").map((s) => JSON.parse(s));
    expect(rows).toHaveLength(1); expect(rows[0].run_id).toBe(r.run_id);
    expect(JSON.stringify(r)).not.toContain("private trace bug");
  } finally { match.mockRestore(); }
});

test("a throwing cleanup trace hook cannot stop worktree cleanup", async () => {
  const x = exporting(), { repo, tree, git } = traceRepository(x); git("worktree", "add", "-b", "worker", tree);
  const match = spyOn(LaunchIndex.prototype, "match").mockImplementation(() => { throw new Error("private trace bug"); });
  try {
    const r = await cleanup(["--cwd", repo, "--path", tree], { env: {}, otel: x.otel, settings: () => ({ config: x.config }) });
    expect(match).toHaveBeenCalledTimes(1); expect(r.state).toBe("removed"); expect(r.ok).toBe(true);
    expect(existsSync(tree)).toBe(false); expect(JSON.stringify(r)).not.toContain("private trace bug");
  } finally { match.mockRestore(); }
});

test("a throwing worker trace hook cannot fail its command", () => {
  const x = exporting(), expected = { ok: true, state: "listed" }; let observed = 0;
  const r = commandTrace("workers", { config: x.config, env: {}, otel: x.otel }, () => {
    linkWorker({ get launch() { observed++; throw new Error("private trace bug"); } }); return expected;
  });
  expect(observed).toBe(1); expect(r).toBe(expected); expect(x.spans()).toHaveLength(1);
  expect(x.spans()[0].status).toBeUndefined();
});

test("a throwing usage trace hook preserves the observed reading", async () => {
  const x = exporting(); let observed = 0;
  const rows = [{ pool: "codex", get source() { observed++; throw new Error("private trace bug"); } }];
  const r = await commandTrace("usage", { config: x.config, env: {}, otel: x.otel }, () => usageSpans(async (observe) => {
    await observe(async () => rows[0]); return rows;
  }));
  expect(observed).toBeGreaterThan(0); expect(r).toBe(rows); expect(x.spans()).toHaveLength(1);
  expect(x.spans()[0].status).toBeUndefined();
});

test("throwing decision trace setup runs the provider once and preserves its result or error", async () => {
  const x = exporting(), opts = { config: x.config, env: {}, otel: x.otel }; let calls = 0, observed = 0;
  const broken = { get decision() { observed++; throw new Error("private trace bug"); } }, expected = { ok: true };
  expect(await commandTrace("dispatch", opts, () => decisionSpan(broken, () => { calls++; return expected; }))).toBe(expected);
  expect(calls).toBe(1); expect(observed).toBe(1);
  const failure = new Error("original provider error");
  await expect(commandTrace("dispatch", opts, () => decisionSpan(broken, () => { calls++; throw failure; }))).rejects.toBe(failure);
  expect(calls).toBe(2); expect(observed).toBe(2);
  expect(x.spans().filter((s) => s.name.startsWith("classify"))).toEqual([]);
});

test("throwing decision trace completion preserves the provider's original reply and error", async () => {
  const x = exporting(), opts = { config: x.config, env: {}, otel: x.otel }; let calls = 0, observed = 0;
  const expected = { get provider() { observed++; throw new Error("private trace bug"); } };
  expect(await commandTrace("dispatch", opts, () => decisionSpan(x.config, () => { calls++; return expected; }))).toBe(expected);
  const failure = Object.defineProperty(new Error("original provider error"), "provider", { get() { observed++; throw new Error("private trace bug"); } });
  await expect(commandTrace("dispatch", opts, () => decisionSpan(x.config, () => { calls++; throw failure; }))).rejects.toBe(failure);
  expect(calls).toBe(2); expect(observed).toBe(2);
  expect(JSON.stringify(x.batches())).not.toContain("private trace bug");
});

test("tracing setup failures run the command once, untraced, without swallowing command errors", async () => {
  let ran = 0, setUp = 0;
  expect(commandTrace("usage", { get config() { throw new Error("private setup failure"); } }, () => ++ran)).toBe(1);
  expect(ran).toBe(1);
  expect(commandTrace("usage", () => { setUp++; throw new Error("private config failure"); }, () => ++ran)).toBe(2);
  expect(setUp).toBe(1); expect(ran).toBe(2);
  const x = exporting();
  expect(commandTrace("usage", { config: x.config, env: {}, otel: { get home() { throw new Error("private identity failure"); } } }, () => ++ran)).toBe(3);
  expect(x.batches()).toEqual([]);
  let business = 0;
  expect(() => commandTrace("usage", { config: x.config, env: {}, otel: x.otel }, () => { business++; throw new Error("command failed"); })).toThrow("command failed");
  expect(business).toBe(1);
  const opts = { env: {}, settings: () => { throw new Error("private settings failure"); } };
  for (const [fn, args] of [[workersCommand, []], [waitCommand, ["--timeout", "0"]], [sendCommand, []], [stopCommand, []], [cleanup, ["--unknown"]], [launch, ["--subscription", "claude", "--name", "fixture", "--model", "fixture", "--dry-run"]]])
    expect(await fn(args, opts)).toHaveProperty("ok");
});

test("a null config cannot crash commands which only read it for tracing", () => {
  const home = scratch("trace-null-config"), dir = join(home, ".config/routr"); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "config.json"), "null");
  const env = cliEnv(home, { PATH: home });
  for (const args of [["workers"], ["wait", "--timeout", "0"], ["send"], ["stop"], ["cleanup", "--unknown"], ["launch", "--subscription", "claude", "--name", "fixture", "--model", "fixture", "--dry-run"]]) {
    const child = Bun.spawnSync([process.execPath, SCRIPT, ...args], { env });
    expect(JSON.parse(child.stdout.toString())).toHaveProperty("ok");
    expect(child.stderr.toString()).not.toContain("TypeError");
  }
});

test("every command's queue, launch index and worker metadata exclude content and secret markers", async () => {
  const markers = ["PRIVATE_BRIEF_MARKER", "PRIVATE_KEY_MARKER", "PRIVATE_HEADER_MARKER", "PRIVATE_BAGGAGE_MARKER", "PRIVATE_NOTE_MARKER", "PRIVATE_SCREEN_MARKER", "PRIVATE_REPLY_MARKER"];
  const x = exporting({ TRACEPARENT: parent, BAGGAGE: markers[3], TRACESTATE: "vendor=" + markers[2] }), brief = join(x.home, "brief"), report = join(x.home, "report"), advice = join(x.home, "advice.json");
  writeFileSync(brief, markers[0]); writeFileSync(report, markers[4]);
  writeFileSync(advice, JSON.stringify({ id: "abc12345", brief_sha: briefSha(markers[0]), mode: "dispatch", level: "standard" }));
  mkdirSync(join(x.home, ".config/routr"), { recursive: true });
  writeFileSync(join(x.home, ".config/routr/env"), `ROUTR_OTEL_HEADERS=Authorization=${markers[2]}`);
  const checked = async (run) => {
    const dir = join(x.home, ".cache/routr/otel/logs"), before = new Set(readdirSync(dir)), r = await run();
    const events = readdirSync(dir).filter((name) => !before.has(name)).flatMap((name) => JSON.parse(readFileSync(join(dir, name))).resourceLogs[0].scopeLogs[0].logRecords).filter((l) => l.eventName === "routr.warning");
    const codes = r.warnings.map((text) => { const code = warningCode(text); expect(code).toBeDefined(); return code; });
    expect(events.map((l) => attrs(l)["routr.warning.code"]).sort()).toEqual(codes.sort());
    for (const event of events) expect(x.spans().some((span) => span.traceId === event.traceId && span.spanId === event.spanId)).toBe(true);
    return r;
  };
  const opts = { warnings: [...parseHeadroom(["invalid"]).notes, ...takeLeadSession(["--lead-session", "invalid"]).warnings], env: x.env, otel: x.otel, settings: () => ({ config: x.config }), models: async () => null, read: async () => [summarize({ pool: "claude", source: "statusline", ts: Date.now() / 1000, windows: [{ name: "five_hour", usedPct: 25 }], note: markers[4] })], askFn: (state, questions, o) => ask(state, questions, { ...o, env: { TYPESAFE_API_KEY: markers[1] }, fetchFn: replyFetch("typesafe", "valid") }) };
  await checked(() => adviseCommand("dispatch", markers[0], { config: x.config }, {}, opts));
  await checked(() => adviseCommand("subagent", markers[0], { config: x.config }, {}, opts));
  await checked(() => checkCommand({ brief, report }, { ...opts, config: x.config }));
  await checked(() => usageCommand([], x.config, {}, opts));
  await checked(() => recordCommand({ advice, ledger: join(x.home, "ledger"), subscription: markers[1], model: markers[6], effort: markers[2], verdict: markers[4], check: markers[4], note: markers[4] }, [], x.config, opts));
  let tick = 0;
  await checked(() => launch(["--subscription", "claude", "--name", "fixture", "--model", markers[6], "--direction", "right"], { ...opts, env: { ...x.env, HERDR_ENV: "1" }, ready: async () => null, models: async () => null, now: () => tick, sleep: async (ms) => { tick += ms; }, run: async (a) => ({ ok: true, data: { result: a[1] === "split" ? { pane: { pane_id: "w1:p2" } } : a[1] === "read" ? { text: markers[5] + "\nSource it? [y/N]" } : a[1] === "process-info" ? { process_info: { shell_pid: 1, foreground_processes: [{ pid: 1 }] } } : a[1] === "get" ? { pane: { pane_id: "w1:p2", terminal_id: "term-1" } } : {} } }) }));
  await checked(() => sendCommand(["--task", markers[0]], opts)); await checked(() => waitCommand(["--timeout", "0"], opts));
  await checked(() => workersCommand([], opts)); await checked(() => stopCommand([], opts)); await checked(() => cleanup(["--unknown"], opts));
  for (const signal of ["logs", "metrics"]) expect(readdirSync(join(x.home, ".cache/routr/otel", signal)).length).toBeGreaterThan(0);
  const names = x.spans().map((s) => s.name);
  // Every command the table traces made its span above: a new traced command with no call here fails.
  const traced = Object.keys(COMMANDS).filter((n) => COMMANDS[n].trace);
  expect(traced.length).toBeGreaterThan(5);
  for (const command of traced) expect(names).toContain(`routr ${command}`);
  expect([...new Set(names.filter((n) => /^routr [a-z]+$/.test(n)))].sort()).toEqual(traced.map((n) => `routr ${n}`).sort());
  const index = new LaunchIndex({ home: x.home }); expect(index.entries()).toHaveLength(1);
  // worker.json holds native cwd, checked carriers and explicit subagent fallbacks; only those values may be kept.
  const prior = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }, fits = spyOn(channel, "socketPathFits").mockReturnValue(true); let saved;
  try {
    // Windows CI, PR #115: home() reads USERPROFILE; HOME alone reserved metadata in the wrong home.
    process.env.HOME = process.env.USERPROFILE = x.home;
    const r = await checked(() => launch(["--subscription", "claude", "--name", "metadata", "--model", "fixture", "--cwd", x.home, "--subagent-model", "PRIVATE_SUBAGENT_MODEL", "--subagent-effort", "PRIVATE_SUBAGENT_EFFORT", "--task-file", brief, "--advice", advice], { ...opts, ready: async () => null, spawn: () => {
      saved = JSON.parse(readFileSync(join(x.home, ".local/state/routr/workers/metadata/worker.json"), "utf8")); return false;
    } }));
    expect(r.ok).toBe(false); expect(saved).toBeDefined();
    expect(Object.keys(saved).sort()).toEqual(["format", "id", "name", "backend", "kind", "model", "effort", "cwd", "created_at", "carriers", "launch", "subagent_model", "subagent_effort"].sort());
    const { cwd, carriers, subagent_model, subagent_effort, ...metadata } = saved;
    expect([subagent_model, subagent_effort]).toEqual(["PRIVATE_SUBAGENT_MODEL", "PRIVATE_SUBAGENT_EFFORT"]);
    expect(cwd).toBe(x.home); expect(carriers.BAGGAGE).toBe(`gen_ai.agent.name=metadata,${markers[3]}`); expect(carriers.TRACESTATE).toBe(x.env.TRACESTATE);
    expect(carriers.TRACEPARENT).toBe(`00-${metadata.launch.traceId}-${metadata.launch.spanId}-01`);
    for (const marker of [...markers, x.home]) expect(JSON.stringify(metadata)).not.toContain(marker);
    for (const marker of markers.filter((_, i) => ![2, 3].includes(i))) expect(JSON.stringify(saved)).not.toContain(marker);
  } finally { fits.mockRestore(); for (const [key, value] of Object.entries(prior)) if (value == null) delete process.env[key]; else process.env[key] = value; }

  for (const dir of [join(x.home, ".cache/routr/otel"), index.dir])
    for (const file of readdirSync(dir, { recursive: true }).map(String).filter((n) => n.endsWith(".json")))
      for (const marker of [...markers, x.home, "PRIVATE_SUBAGENT_MODEL", "PRIVATE_SUBAGENT_EFFORT"]) expect(readFileSync(join(dir, file), "utf8")).not.toContain(marker);

});

test("the published attribute names and types and error codes equal the shipped allow-lists in both directions", () => {
  const doc = readFileSync(new URL("../../docs/opentelemetry.md", import.meta.url), "utf8");
  const fields = Object.fromEntries([...doc.matchAll(/^\| `([^`]+)` \| `(string\[\]|string|boolean|int|double)` \|/gm)].map((m) => [m[1], m[2]]));
  expect(fields).toEqual({ ...OTEL_RESOURCE_ATTRIBUTES, ...OTEL_ATTRIBUTES });
  const errors = doc.match(/<!-- span-errors -->\s*([^]*?)\s*<!-- \/span-errors -->/)?.[1].match(/`[^`]+`/g)?.map((s) => s.slice(1, -1));
  expect(errors?.sort()).toEqual([...ERROR_CODES].sort());
});

test("headless commands link validated worker.json context and ignore malformed ids", async () => {
  const x = exporting(), name = "trace-fixture", dir = join(process.env.HOME, ".local/state/routr/workers", name);
  mkdirSync(dir, { recursive: true });
  const launch = { launch_id: "12345678-1234-4123-8123-123456789abc", traceId: "4bf92f3577b34da6a3ce929d0e0e4736", spanId: "00f067aa0ba902b7" };
  try {
    const worker = { format: 1, name, id: "a".repeat(32), kind: "claude", cwd: x.home, model: "fixture", launch };
    writeFileSync(join(dir, "worker.json"), JSON.stringify(worker)); writeFileSync(join(dir, "state.json"), JSON.stringify({ state: "idle", turns: [] }));
    const opts = { env: {}, otel: x.otel, settings: () => ({ config: x.config }) };
    await workersCommand(["--name", name], opts); await waitCommand(["--name", name, "--timeout", "0"], opts); await sendCommand(["--name", name, "--kind", "other", "--task", "BRIEF_MARKER"], opts);
    for (const s of x.spans()) expect(s.links).toContainEqual({ traceId: launch.traceId, spanId: launch.spanId, attributes: [] });
    // A headless worker's turns are its holder's spans: a send adds no invocation of its own.
    expect(x.spans().filter((s) => s.name.startsWith("invoke_agent"))).toEqual([]);
    writeFileSync(join(dir, "worker.json"), JSON.stringify({ ...worker, launch: { ...launch, traceId: "PRIVATE_MARKER" } }));
    await workersCommand(["--name", name], opts);
    expect(x.spans().at(-1).links).toBeUndefined();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("off commands stay inert; unsampled commands without usage readings create no index or sender", async () => {
  for (const mode of ["off", "unsampled"]) {
    const x = exporting(mode === "off" ? { ROUTR_OTEL: "0" } : { TRACEPARENT: parent.slice(0, -2) + "00" });
    const opts = { env: x.env, otel: x.otel, settings: () => ({ config: x.config }), models: async () => null, read: async () => [], askFn: async () => { throw new Error("PRIVATE_MARKER"); } };
    await adviseCommand("dispatch", "PRIVATE_MARKER", { config: x.config }, {}, opts); await adviseCommand("subagent", "PRIVATE_MARKER", { config: x.config }, {}, opts);
    await checkCommand({}, { ...opts, config: x.config }); await usageCommand([], x.config, {}, opts);
    recordCommand({}, [], x.config, opts);
    await launch(["--subscription", "claude", "--name", "fixture", "--model", "fixture", "--dry-run"], opts);
    for (const f of [sendCommand, stopCommand, workersCommand]) await f([], opts);
    await waitCommand(["--timeout", "0"], opts); await cleanup(["--unknown"], opts);
    expect(x.batches()).toEqual([]); expect(x.spawned).toEqual([]);
    expect(existsSync(join(x.home, ".local/state/routr/launches"))).toBe(false);
  }
});

test("a real command finishes while its detached sender waits on a loopback endpoint that never answers", async () => {
  let received;
  const request = new Promise((r) => { received = r; }), server = createServer((req) => { req.resume(); received(); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const x = exporting(); x.config.otel.endpoint = `http://127.0.0.1:${server.address().port}`; writeFileSync(x.otel.configPath, JSON.stringify(x.config));
  const env = cliEnv(x.home, { PATH: x.home, OTEL_SDK_DISABLED: "false", ROUTR_OTEL: "1", TRACEPARENT: parent });
  try {
    const at = performance.now(), child = Bun.spawn([process.execPath, SCRIPT, "usage", "--config", x.otel.configPath], { env, stdout: "pipe", stderr: "pipe" });
    expect(await child.exited).toBe(0); expect(performance.now() - at).toBeLessThan(2000);
    expect(JSON.parse(await new Response(child.stdout).text()).ok).toBe(true);
    let timer; try { await Promise.race([request, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("sender made no loopback request")), 3000); })]); } finally { clearTimeout(timer); }
  } finally {
    try { const { pid } = JSON.parse(readFileSync(join(x.home, ".cache/routr/otel/sender.lock"), "utf8")); if (pid > 1 && pid !== process.pid) process.kill(pid, "SIGKILL"); } catch {}
    server.closeAllConnections(); await new Promise((r) => server.close(r));
  }
});

const parent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
test("W3C parents are version-aware, lowercase, nonzero and sampled by the low flag bit", () => {
  expect(parseTraceparent(parent)).toEqual({ traceId: "4bf92f3577b34da6a3ce929d0e0e4736", spanId: "00f067aa0ba902b7", sampled: true });
  expect(parseTraceparent(parent.replace(/^00/, "01") + "-future")).toEqual(parseTraceparent(parent));
  expect(parseTraceparent(parent.replace(/01$/, "02"))?.sampled).toBe(false);
  for (const value of [undefined, "", parent.toUpperCase(), parent + "-extra", parent.replace(/^00/, "ff"), parent.replace(/4bf9.*-00f0/, "00000000000000000000000000000000-00f0"), parent.replace("00f067aa0ba902b7", "0000000000000000"), parent.slice(0, -1), " " + parent, parent.replace(/^00/, "01") + "x"])
    expect(parseTraceparent(value)).toBeNull();
});

test("lead ids use the measured harness formats before a strict explicit fallback, never an invented id", () => {
  const v7 = "019a1aaa-1234-7123-8123-123456789abc", v4 = "12345678-1234-4123-8123-123456789abc";
  expect(leadSession({ CODEX_THREAD_ID: v7 }, "a123456789abcdef")).toBe(v7);
  expect(leadSession({ CODEX_THREAD_ID: v4 }, "a123456789abcdef")).toBe("a123456789abcdef");
  for (const key of ["CLAUDE_CODE_SESSION_ID", "CURSOR_CONVERSATION_ID", "ANTIGRAVITY_CONVERSATION_ID"]) expect(leadSession({ [key]: v4 })).toBe(v4);
  for (const value of [undefined, "a note with spaces", "/a/path", "sk-secret", "https://host", "x".repeat(129)]) expect(leadSession({}, value)).toBeNull();
  expect(leadSession({ KIRO_SESSION_ID: v4 })).toBeNull();
});

test("the shipped trace contract defines values and ignores malformed optional lead ids", () => {
  const doc = readFileSync(new URL("../../docs/opentelemetry.md", import.meta.url), "utf8");
  expect(doc).not.toContain("As defined above"); expect(doc).toContain("no `traceState`"); expect(doc).not.toContain("or worker id");
  const contract = readFileSync(new URL("../../docs/contracts.md", import.meta.url), "utf8");
  expect(contract).not.toContain("refuses malformed explicit values");
  expect(contract).toContain("--lead-session was ignored: no valid session id was supplied");
  const guide = readFileSync(new URL("../../skills/routr/references/handoff.md", import.meta.url), "utf8");
  expect(guide).toContain("https://github.com/sirkirby/routr/blob/main/docs/opentelemetry.md");
  expect(guide).not.toContain("planned span and index");
});

const tracedWorker = (x, over = {}) => ({ kind: "codex", name: "fixture", model: "gpt-6-luna", cwd: x.home,
  launch: { launch_id: "12345678-1234-4123-8123-123456789abc", traceId: "4bf92f3577b34da6a3ce929d0e0e4736", spanId: "00f067aa0ba902b7" },
  carriers: { TRACEPARENT: parent, TRACESTATE: "vendor=PRIVATE_STATE", BAGGAGE: "a=PRIVATE_BAGGAGE" }, ...over });

test("turn queueing checks live consent; off holders can emit after opt-in, without using ambient lead carriers", () => {
  const x = exporting(), w = tracedWorker(x), opts = { env: { TRACEPARENT: "00-" + "a".repeat(32) + "-" + "b".repeat(16) + "-01" }, otel: x.otel };
  // A turn begun under one consent never queues under the replacement, nor when switched off.
  for (const change of [undefined, { ...x.config.otel, consent: "a".repeat(32) }]) {
    writeFileSync(x.otel.configPath, JSON.stringify(x.config));
    const t = workerTurn(w, 1, opts);
    writeFileSync(x.otel.configPath, JSON.stringify({ ...x.config, otel: change }));
    t.end("finished", 1, "0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b");
    expect(x.spans()).toHaveLength(0);
  }
  // Same holder, later turn: reads fresh export state, not the setting at holder start.
  writeFileSync(x.otel.configPath, JSON.stringify({ ...x.config, otel: undefined }));
  workerTurn(w, 2, opts).end("finished", 1);
  expect(x.spans()).toHaveLength(0);
  writeFileSync(x.otel.configPath, JSON.stringify(x.config));
  const t = workerTurn(w, 3, opts); t.end("finished", 1); t.end("failed", 2);
  expect(x.spans()).toHaveLength(1);
  expect(x.spans()[0]).toMatchObject({ traceId: w.launch.traceId, parentSpanId: w.launch.spanId });
  expect(attrs(x.spans()[0])).toMatchObject({ "routr.turn": 3, "routr.turn.messages": 1 });
});

test("turns preserve saved carriers and omit traces/logs off, unsampled, with malformed launch context or under process off switches", () => {
  for (const mode of ["off", "unsampled", "malformed", "disabled", "sdk"]) {
    const x = exporting(), w = tracedWorker(x), env = {};
    if (mode === "off") writeFileSync(x.otel.configPath, JSON.stringify({ ...x.config, otel: undefined }));
    if (mode === "unsampled") { w.launch = { sampled: false }; w.carriers.TRACEPARENT = parent.slice(0, -2) + "00"; }
    if (mode === "malformed") w.launch.traceId = "0".repeat(32);
    if (mode === "disabled") env.ROUTR_OTEL = "0";
    if (mode === "sdk") env.OTEL_SDK_DISABLED = "TRUE";
    const t = workerTurn(w, 1, { env, otel: x.otel });
    expect(t.carriers).toEqual(w.carriers);
    t.end("finished", 1);
    expect(x.spans()).toHaveLength(0); expect(x.spawned).toHaveLength(0);
    if (mode === "unsampled") {
      // The persisted decision remains authoritative even if carriers are later removed or changed.
      w.carriers = { TRACEPARENT: parent };
      workerTurn(w, 2, { env: {}, otel: x.otel }).end("finished", 1);
      expect(x.spans()).toHaveLength(0);
    }
  }
});

test("turn projection uses shared shape checks, known error codes and only classified usage, even on queue failure", () => {
  const x = exporting(), w = tracedWorker(x, { model: "private model text", effort: "secret effort" });
  const t = workerTurn(w, 1, { env: {}, otel: x.otel });
  t.end("exception PRIVATE_ERROR", 1, "PRIVATE_SESSION", { input_tokens: 20, output_tokens: 5, "cache_read.input_tokens": 4, "cache_write.input_tokens": 0, "reasoning.output_tokens": 3, total_tokens: 25, text: "PRIVATE_REPLY" });
  const s = x.spans()[0];
  expect(s.status).toEqual({ code: 2 });
  expect(attrs(s)).toMatchObject({ "routr.model": "other", "routr.effort": "other", "routr.turn.outcome": "other", "error.type": "_OTHER", "gen_ai.usage.input_tokens": 20, "gen_ai.usage.output_tokens": 5, "gen_ai.usage.cache_read.input_tokens": 4, "gen_ai.usage.reasoning.output_tokens": 3 });
  // Not a session id: none is named, and the span says the harness never named one.
  expect(attrs(s)).not.toHaveProperty("gen_ai.conversation.id");
  expect(attrs(s)["routr.conversation.missing"]).toBe("not_found");
  expect(attrs(s)).not.toHaveProperty("gen_ai.usage.total_tokens");
  expect(attrs(s)).not.toHaveProperty("gen_ai.usage.cache_write.input_tokens");
  expect(JSON.stringify(x.batches())).not.toMatch(/PRIVATE|private model|secret effort/);
  const broken = workerTurn(w, 2, { env: {}, otel: { ...x.otel, write: () => { throw new Error("PRIVATE_DISK_ERROR"); } } });
  expect(() => broken.end("failed", 1)).not.toThrow();
  expect(x.spans()).toHaveLength(1);
});

test("a generated turn context drops orphan tracestate when its saved parent is invalid", () => {
  const x = exporting(), w = tracedWorker(x);
  w.carriers.TRACEPARENT = "invalid";
  const t = workerTurn(w, 1, { env: {}, otel: x.otel });
  expect(t.carriers.TRACEPARENT).toMatch(/^00-4bf92f3577b34da6a3ce929d0e0e4736-[a-f0-9]{16}-01$/);
  expect(t.carriers).not.toHaveProperty("TRACESTATE");
  expect(t.carriers.BAGGAGE).toBe("a=PRIVATE_BAGGAGE");
});

test("an off launch's valid inherited parent keeps its sampling decision when turns opt in", () => {
  for (const sampled of [false, true]) {
    const x = exporting(), w = tracedWorker(x); delete w.launch;
    w.carriers.TRACEPARENT = parent.slice(0, -2) + (sampled ? "01" : "00");
    const t = workerTurn(w, 2, { env: { TRACEPARENT: "different-lead" }, otel: x.otel });
    t.end("finished", 1);
    if (!sampled) { expect(x.spans()).toHaveLength(0); expect(t.carriers).toEqual(w.carriers); }
    else {
      expect(x.spans()).toHaveLength(1);
      expect(x.spans()[0]).toMatchObject({ traceId: "4bf92f3577b34da6a3ce929d0e0e4736", parentSpanId: "00f067aa0ba902b7", flags: 1 });
      expect(attrs(x.spans()[0])).not.toHaveProperty("routr.launch.id");
    }
  }
});

test("turn projection rejects inherited object keys as worker harness kinds", () => {
  for (const kind of ["constructor", "toString", "__proto__", "hasOwnProperty", "PRIVATE_KIND"]) {
    const x = exporting(), w = tracedWorker(x, { kind });
    workerTurn(w, 1, { env: {}, otel: x.otel }).end("finished", 1);
    expect([kind, x.spans()]).toEqual([kind, []]);
  }
});

test("span durations and their log times follow a monotonic clock when the wall clock jumps forward or back", async () => {
  const realNow = Date.now.bind(Date), clock = spyOn(Date, "now");
  const hour = 3600_000, ns = (v) => Number(BigInt(v)) / 1e6;
  const { warning } = await import("../../src/cli/warnings.ts");
  try {
    for (const jump of [hour, -hour]) {
      let shift = 0; clock.mockImplementation(() => realNow() + shift);
      const x = exporting(), began = realNow(), at = () => { shift = jump; };
      // Command (with a log taken from it), decision, usage per reading, a named fresh read, and a worker turn.
      await commandTrace("record", { config: x.config, env: {}, otel: x.otel }, () => { at(); return { ok: true, warnings: [warning("prompt_uncertain", "local only")] }; }); shift = 0;
      await commandTrace("dispatch", { config: x.config, env: {}, otel: x.otel }, () => decisionSpan(x.config, async () => { at(); return { provider: "jev", usage: {} }; })); shift = 0;
      await commandTrace("usage", { config: x.config, env: {}, otel: x.otel }, () => usageSpans(async (observe) => [await observe(async () => { at(); return { pool: "codex", source: "app-server", ageSec: 0, windows: [], headroom: 0.5 }; })])); shift = 0;
      x.config.subscriptions = { kiro: {} };
      await usageCommand(["kiro"], x.config, {}, { env: {}, otel: x.otel, sources: { kiro: { source: "kiro /usage", check: async () => { at(); return { ok: true }; } } }, read: async () => [{ pool: "kiro", source: "statusline", ageSec: 0, headroom: 0.8, windows: [] }] }); shift = 0;
      const turn = workerTurn(tracedWorker(x), 1, { env: {}, otel: x.otel });
      turn.state("idle", "working"); at(); turn.state("working", "waiting"); turn.end("finished", 1); shift = 0;
      // A message handed to a terminal worker after the clock jumped: its child stays inside the send span.
      await commandTrace("send", { config: x.config, env: {}, otel: x.otel }, () => { at(); handingOver(); delivered({ ...tracedWorker(x), backend: "terminal" }); return { ok: true, state: "delivered" }; }); shift = 0;
      const ended = realNow(), spans = x.spans();
      const send = spans.find((v) => v.name === "routr send"), handed = spans.find((v) => v.parentSpanId === send.spanId);
      expect([jump, BigInt(handed.startTimeUnixNano) >= BigInt(send.startTimeUnixNano) && BigInt(handed.endTimeUnixNano) <= BigInt(send.endTimeUnixNano)]).toEqual([jump, true]);
      for (const name of ["routr record", "classify jev", "routr usage codex", "routr usage kiro", "invoke_agent fixture"]) {
        const s = spans.find((v) => v.name.startsWith(name.split(" jev")[0]) && (name !== "classify jev" || v.name.startsWith("classify")));
        expect([jump, name, Boolean(s)]).toEqual([jump, name, true]);
        const start = ns(s.startTimeUnixNano), end = ns(s.endTimeUnixNano);
        expect([jump, name, start >= began - 5 && start <= ended + 5]).toEqual([jump, name, true]);
        expect([jump, name, end >= start && end - start < 5000]).toEqual([jump, name, true]);
      }
      const logs = readdirSync(join(x.home, ".cache/routr/otel/logs")).filter((n) => n.endsWith(".json")).flatMap((n) => JSON.parse(readFileSync(join(x.home, ".cache/routr/otel/logs", n), "utf8")).resourceLogs[0].scopeLogs[0].logRecords);
      expect(logs.length).toBeGreaterThanOrEqual(3);
      for (const log of logs) { const t = ns(log.timeUnixNano); expect([jump, log.eventName, t >= began - 5 && t <= ended + 5]).toEqual([jump, log.eventName, true]); }
    }
  } finally { clock.mockRestore(); }
});

test("malformed command fields cannot suppress the span or pass through private text", () => {
  const x = exporting(), marker = "PRIVATE_INVALID_FIELD";
  const result = { ok: true, warnings: { marker }, unavailable: [null], answers: { level: { score: marker } },
    subscriptions: { candidates: { normal: { marker } } } };
  expect(commandTrace("dispatch", { config: x.config, env: {}, otel: x.otel }, () => result)).toBe(result);
  expect(x.spans()).toHaveLength(1);
  expect(JSON.stringify(x.spans())).not.toContain(marker);
});

test("command tracing waits for a thenable before closing the span", async () => {
  const x = exporting(), result = { ok: true };
  const pending = Promise.withResolvers();
  const answer = commandTrace("usage", x, () => ({ then(resolve, reject) { pending.promise.then(resolve, reject); } }));
  expect(x.spans()).toHaveLength(0);
  pending.resolve(result);
  expect(await answer).toBe(result);
  expect(x.spans()).toHaveLength(1);
});

test("an absent command result never invents a state or assessment", async () => {
  const failure = new Error("fixture");
  for (const run of [() => { throw failure; }, async () => { throw failure; }, () => undefined, () => 0]) {
    for (const command of ["cleanup", "dispatch"]) {
      const x = exporting();
      try { await commandTrace(command, x, run); } catch (error) { expect(error).toBe(failure); }
      expect(x.spans()).toHaveLength(1);
      const values = attrs(x.spans()[0]);
      expect(values["routr.cleanup.state"]).toBeUndefined();
      expect(values["routr.candidates"]).toBeUndefined();
    }
  }
});

test("a saved output only describes a command that returned successfully", async () => {
  const failure = new Error("failed after output");
  for (const mode of ["return", "throw", "reject"]) {
    const x = exporting();
    try {
      await commandTrace("cleanup", x, () => {
        traceOutput({ ok: true, state: "removed" });
        if (mode === "throw") throw failure;
        if (mode === "reject") return Promise.reject(failure);
      });
      expect(mode).toBe("return");
    } catch (e) { expect(e).toBe(failure); }
    expect(attrs(x.spans()[0])["routr.cleanup.state"]).toBe(mode === "return" ? "removed" : undefined);
    if (mode !== "return") {
      expect(x.spans()[0].status.code).toBe(2);
      expect(attrs(x.spans()[0])["error.type"]).toBe("failed");
      expect(JSON.stringify(x.spans())).not.toContain(failure.message);
    }
  }
});

test("only assessment scores within the documented range are exported", () => {
  for (const score of [-1, 0, 1.5, 2, 99]) {
    const x = exporting();
    commandTrace("dispatch", x, () => ({ answers: { level: { score } } }));
    expect(attrs(x.spans()[0])["routr.assessment.level"]).toBe(score < 0 || score > 2 ? undefined : score);
  }
});
