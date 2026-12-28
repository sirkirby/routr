import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { prepareOtel } from "../../src/observability/otel.ts";
import { TRACE_ATTRIBUTES } from "../../src/observability/traces.ts";
import { cfg } from "../helpers.mjs";
import { until, BRIEF, SENT, world, rpcs, turnsOf, carriersIn, nameIn } from "./headless-fixture.mjs";

// Hold the sender lock ourselves: queue assertions never start a sender or contact an endpoint.
const wireAttrs = (s) => Object.fromEntries(s.attributes.map(({ key, value }) => [key, value.stringValue ?? value.boolValue ?? (value.intValue == null ? value.doubleValue : Number(value.intValue))]));
// The holder saves the outcome before scheduling export. Idle can be visible while the last
// turn is still being queued. Wait for the queue itself and keep the exact count checks below.
const queuedTurns = (w, name, count) => until(() => w.spans().filter((s) => s.name === `invoke_agent ${name}`).length >= count, 3000);

function traceWorld(over = {}) {
  const w = world({ ROUTR_OTEL: "1", OTEL_SDK_DISABLED: "false", FAKE_TRACE_RPC: "1", ...over });
  const configPath = join(w.home, ".config/routr/config.json"), config = cfg({ auto_update: false, subscriptions: {}, otel: { endpoint: "http://127.0.0.1:4318", consent: "1234567890abcdef1234567890abcdef" } });
  mkdirSync(dirname(configPath), { recursive: true }); writeFileSync(configPath, JSON.stringify(config));
  prepareOtel({ home: w.home });
  const dir = join(w.home, ".cache/routr/otel/traces");
  writeFileSync(join(w.home, ".cache/routr/otel/sender.lock"), JSON.stringify({ pid: process.pid, token: "fixture" }));
  const batches = () => readdirSync(dir).filter((n) => n.endsWith(".json")).map((n) => JSON.parse(readFileSync(join(dir, n), "utf8")));
  const logs = () => readdirSync(join(w.home, ".cache/routr/otel/logs")).filter((n) => n.endsWith(".json")).flatMap((n) => JSON.parse(readFileSync(join(w.home, ".cache/routr/otel/logs", n))).resourceLogs[0].scopeLogs[0].logRecords);
  return { ...w, config, configPath, batches, logs, spans: () => batches().flatMap((b) => b.resourceSpans[0].scopeSpans[0].spans) };
}

test("the holder queues one safe invoke_agent span when a turn ends, before its process exits", async () => {
  const w = traceWorld({ TRACEPARENT: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01", BAGGAGE: "BAGGAGE_PRIVATE_MARKER", FAKE_HOLD_EXIT: "1" });
  w.env.FAKE_EXIT_GATE = join(w.home, "exit-gate");
  try {
    expect(w.launch("traced", w.task(`${BRIEF} HOLD`)).state).toBe("prompted");
    expect(w.run(["send", "--name", "traced", "--kind", "other", "--task", SENT]).ok).toBe(true);
    w.release();
    expect(await until(() => w.spans().some((s) => s.name === "invoke_agent traced"))).toBe(true);
    // Logs are their own export and can land in a later batch than the span (seen on Windows CI, PR #179).
    expect(await until(() => w.logs().some((l) => l.eventName === "routr.worker.state" && wireAttrs(l)["routr.worker.state.to"] === "waiting"))).toBe(true);
    expect(w.state("traced").harness_pid).toBeGreaterThan(0);
    const spans = w.spans(), launch = spans.find((s) => s.name === "routr launch"), turn = spans.find((s) => s.name === "invoke_agent traced");
    expect(turn).toMatchObject({ kind: 3, traceId: launch.traceId, parentSpanId: launch.spanId });
    expect(wireAttrs(turn)).toMatchObject({ "gen_ai.operation.name": "invoke_agent", "gen_ai.provider.name": "anthropic", "gen_ai.agent.name": "traced", "gen_ai.conversation.id": "11111111-2222-3333-4444-555555555555", "routr.model": "haiku", "routr.turn": 1, "routr.turn.outcome": "finished", "routr.turn.messages": 2 });
    expect(turn.status).toBeUndefined();
    expect(wireAttrs(turn)).not.toHaveProperty("gen_ai.request.model");
    for (const a of turn.attributes) expect(TRACE_ATTRIBUTES[a.key]).toBeDefined();
    expect(JSON.stringify(w.batches())).not.toMatch(/PRIVATE-BRIEF|PRIVATE-SEND|BAGGAGE_PRIVATE_MARKER/);
    expect(w.spans().filter((s) => s.name === "invoke_agent traced")).toHaveLength(1);
    const logs = w.logs().filter((l) => l.eventName === "routr.worker.state");
    expect(logs.length).toBeGreaterThan(0);
    expect(logs.some((l) => wireAttrs(l)["routr.worker.state.from"] === "working" && wireAttrs(l)["routr.worker.state.to"] === "waiting")).toBe(true);
    for (const l of logs) {
      expect(l).toMatchObject({ severityNumber: 9, severityText: "INFO", traceId: turn.traceId, spanId: turn.spanId });
      expect(l.body).toBeUndefined(); expect(wireAttrs(l)["routr.turn"]).toBe(1);
    }
    expect(JSON.stringify(w.logs())).not.toMatch(/PRIVATE-BRIEF|PRIVATE-SEND|BAGGAGE_PRIVATE_MARKER/);

  } finally { w.release(); writeFileSync(w.env.FAKE_EXIT_GATE, ""); w.run(["stop", "--name", "traced"]); await w.settled("traced"); w.run(["cleanup", "--worker", "traced"]); }
}, 30000);

const spanCarrier = (s) => `00-${s.traceId}-${s.spanId}-01`;
test("each trace protocol gets the causing process span and the current turn through its protocol channel", async () => {
  // Distinct carriers on the wire: Codex RPC, Kiro metadata and a fresh Grok process per turn.
  for (const kind of ["codex", "kiro", "grok"]) {
    const inherited = { TRACEPARENT: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01", TRACESTATE: "vendor=STATE_PRIVATE", BAGGAGE: "k=BAGGAGE_PRIVATE" };
    const w = traceWorld(inherited); w.env.FAKE_ENV = join(w.home, "env.jsonl");
    try {
      const l = w.launch("channels", w.task(`${BRIEF} HOLD`), [], undefined, kind);
      expect([kind, l.state, l.error]).toEqual([kind, "prompted", undefined]);
      expect(w.run(["send", "--name", "channels", "--kind", "other", "--task", SENT]).ok).toBe(true);
      w.release(); expect(await w.settled("channels")).toBe(true);
      const beforeResume = kind === "codex" ? 1 : 2;
      expect(await queuedTurns(w, "channels", beforeResume)).toBe(true);
      expect(w.spans().filter((s) => s.name === "invoke_agent channels")).toHaveLength(beforeResume);
      expect(w.run(["send", "--name", "channels", "--kind", "other", "--task", SENT], { TRACEPARENT: "bad-sender", BAGGAGE: "sender=PRIVATE" }).ok).toBe(true);
      expect(await w.settled("channels")).toBe(true);
      expect(await queuedTurns(w, "channels", beforeResume + 1)).toBe(true);
      const spans = w.spans(), launched = spans.find((s) => s.name === "routr launch"), turns = spans.filter((s) => s.name === "invoke_agent channels").sort((a, b) => wireAttrs(a)["routr.turn"] - wireAttrs(b)["routr.turn"]);
      // Once on a macOS runner a resumed turn's span was missing, cause not found: which harness, and what its worker says
      // of its turns, are in the failure.
      expect([kind, turns.length, w.state("channels").turns?.map((t) => t.outcome)]).toEqual([kind, beforeResume + 1, Array(beforeResume + 1).fill("finished")]);
      for (const [i, t] of turns.entries()) {
        expect(t).toMatchObject({ traceId: launched.traceId, parentSpanId: launched.spanId, kind: 3 });
        expect(wireAttrs(t)).toMatchObject({ "routr.kind": kind, "routr.turn": i + 1, "routr.turn.outcome": "finished", "routr.turn.messages": i === 0 && beforeResume === 1 ? 2 : 1, "gen_ai.provider.name": { codex: "openai", grok: "x_ai", kiro: "kiro" }[kind] });
        expect(t.status).toBeUndefined(); expect(wireAttrs(t)).not.toHaveProperty("gen_ai.request.model");
      }
      const processes = turnsOf(kind, readFileSync(w.env.FAKE_ENV, "utf8").trim().split("\n").map(JSON.parse));
      expect([kind, processes.map((p) => p.argv)]).toEqual([kind, Array.from({ length: kind === "grok" ? 3 : 2 }, () => expect.any(Array))]);
      const baggage = nameIn("channels", inherited.BAGGAGE);
      expect(carriersIn(processes[0].env)).toEqual({ ...inherited, BAGGAGE: baggage, TRACEPARENT: spanCarrier(kind === "grok" ? turns[0] : launched) });
      expect(carriersIn(processes.at(-1).env)).toEqual({ ...inherited, BAGGAGE: baggage, TRACEPARENT: spanCarrier(turns.at(-1)) });
      if (kind === "grok") expect(processes.map((p) => p.env.TRACEPARENT)).toEqual(turns.map(spanCarrier));
      const rpc = existsSync(join(w.home, "rpc.jsonl")) ? readFileSync(join(w.home, "rpc.jsonl"), "utf8").trim().split("\n").map(JSON.parse) : [];
      if (kind === "codex") {
        const starts = rpc.filter((r) => r.method === "turn/start");
        expect(starts.map((r) => r.trace)).toEqual(turns.map((t) => ({ traceparent: spanCarrier(t), tracestate: inherited.TRACESTATE })));
        expect(rpc.find((r) => r.method === "turn/steer").trace).toEqual(starts[0].trace);
        let process = -1;
        for (const r of rpc.filter((r) => r.worker && r.request)) {
          if (r.method === "initialize") process++;
          const turn = process === 0 ? turns[0] : turns.at(-1);
          expect([r.method, r.trace]).toEqual([r.method, { traceparent: spanCarrier(turn), tracestate: inherited.TRACESTATE }]);
        }
        expect(process).toBe(1);
        for (const r of rpc) if (!r.worker) expect(r.trace).toBeUndefined();
      }
      if (kind === "kiro") {
        expect(rpc.filter((r) => r.method === "session/prompt").map((r) => r._meta)).toEqual(turns.map((t) => ({ traceparent: spanCarrier(t), tracestate: inherited.TRACESTATE, baggage })));
        expect(rpc.find((r) => r.method === "session/new")._meta).toEqual({ traceparent: spanCarrier(launched), tracestate: inherited.TRACESTATE, baggage });
        expect(rpc.find((r) => r.method === "session/load")._meta).toEqual({ traceparent: spanCarrier(turns.at(-1)), tracestate: inherited.TRACESTATE, baggage });
      }
      const resources = w.batches().filter((b) => b.resourceSpans[0].scopeSpans[0].spans[0].name === "invoke_agent channels").map((b) => wireAttrs({ attributes: b.resourceSpans[0].resource.attributes })["service.instance.id"]);
      expect(new Set(resources).size).toBe(2); // first holder's turns share an id; a resumed holder is a different process
      const launchResource = w.batches().find((b) => b.resourceSpans[0].scopeSpans[0].spans[0].name === "routr launch");
      expect(resources).not.toContain(wireAttrs({ attributes: launchResource.resourceSpans[0].resource.attributes })["service.instance.id"]);
      expect(JSON.stringify(w.batches())).not.toMatch(/PRIVATE-BRIEF|PRIVATE-SEND|STATE_PRIVATE|BAGGAGE_PRIVATE|sender=PRIVATE/);
      expect(JSON.stringify(w.batches())).not.toContain(w.home);
      expect(JSON.stringify(w.batches())).not.toContain(JSON.stringify(w.home).slice(1, -1));
    } finally { w.release(); w.run(["stop", "--name", "channels"]); await w.settled("channels"); w.run(["cleanup", "--worker", "channels"]); }
  }
}, 120000);

test("failed adapter turns have a fixed error code, with no report or reply text in holder batches", async () => {
  // The holder classifies all failed turns. Claude supplies report text to check for leaks.
  const kind = "claude";
  const w = traceWorld();
  try {
    expect(w.launch("failure", w.task(`${BRIEF} FAIL`), [], undefined, kind).ok).toBe(true);
    expect(await w.settled("failure")).toBe(true);
    expect(await queuedTurns(w, "failure", 1)).toBe(true);
    const turns = w.spans().filter((s) => s.name === "invoke_agent failure");
    expect(turns).toHaveLength(1);
    expect(turns[0].status).toEqual({ code: 2 });
    expect(wireAttrs(turns[0])).toMatchObject({ "routr.turn.outcome": "failed", "error.type": "failed", "routr.turn.messages": 1 });
    expect(turns[0].events).toBeUndefined();
    expect(Object.keys(wireAttrs(turns[0])).filter((k) => k.startsWith("gen_ai.usage."))).toEqual([]);
    for (const t of w.state("failure").turns) if (t.report) expect(JSON.stringify(w.batches())).not.toContain(readFileSync(t.report, "utf8"));
  } finally { w.run(["stop", "--name", "failure"]); await w.settled("failure"); w.run(["cleanup", "--worker", "failure"]); }
}, 120000);

test("Codex starting a fast next turn in the same process uses its own request context and counts the taken message", async () => {
  const w = traceWorld({ FAKE_STEER_NEXT: "1" }); w.env.FAKE_ENV = join(w.home, "env.jsonl");
  try {
    expect(w.launch("fast", w.task(`${BRIEF} HOLD`), [], undefined, "codex").ok).toBe(true);
    expect(w.run(["send", "--name", "fast", "--kind", "other", "--task", SENT]).ok).toBe(true);
    expect(await w.settled("fast")).toBe(true);
    expect(await queuedTurns(w, "fast", 2)).toBe(true);
    const turns = w.spans().filter((s) => s.name === "invoke_agent fast").sort((a, b) => wireAttrs(a)["routr.turn"] - wireAttrs(b)["routr.turn"]);
    expect(turns.map((t) => wireAttrs(t)["routr.turn.messages"])).toEqual([1, 1]);
    const rpc = readFileSync(join(w.home, "rpc.jsonl"), "utf8").trim().split("\n").map(JSON.parse).filter((r) => r.worker && r.request);
    expect(rpc.map((r) => [r.method, r.trace])).toEqual([
      ["initialize", { traceparent: spanCarrier(turns[0]) }], ["thread/start", { traceparent: spanCarrier(turns[0]) }],
      ["turn/start", { traceparent: spanCarrier(turns[0]) }], ["turn/steer", { traceparent: spanCarrier(turns[0]) }],
      ["turn/start", { traceparent: spanCarrier(turns[1]) }],
    ]);
    expect(turnsOf("codex", readFileSync(w.env.FAKE_ENV, "utf8").trim().split("\n").map(JSON.parse))).toHaveLength(1);
  } finally { w.release(); w.run(["stop", "--name", "fast"]); await w.settled("fast"); w.run(["cleanup", "--worker", "fast"]); }
}, 30000);

test("a holder started with export off reads fresh consent for its later automatic turn", async () => {
  const w = traceWorld(); w.env.FAKE_ENV = join(w.home, "env.jsonl");
  try {
    expect(w.launch("toggle", w.task(BRIEF)).ok).toBe(true); expect(await w.settled("toggle")).toBe(true);
    writeFileSync(w.configPath, JSON.stringify({ ...w.config, otel: undefined }));
    expect(w.run(["send", "--name", "toggle", "--kind", "other", "--task", `${SENT} HOLD BACKGROUND`]).ok).toBe(true);
    writeFileSync(w.configPath, JSON.stringify(w.config)); w.release();
    expect(await w.settled("toggle")).toBe(true);
    expect(await queuedTurns(w, "toggle", 2)).toBe(true);
    const turns = w.spans().filter((s) => s.name === "invoke_agent toggle").sort((a, b) => wireAttrs(a)["routr.turn"] - wireAttrs(b)["routr.turn"]);
    expect(turns.map((s) => wireAttrs(s)["routr.turn"])).toEqual([1, 3]);
    expect(wireAttrs(turns[1])["routr.turn.messages"]).toBe(0);
    const launched = w.spans().find((s) => s.name === "routr launch");
    for (const t of turns) expect(t).toMatchObject({ traceId: launched.traceId, parentSpanId: launched.spanId });
    const processes = turnsOf("claude", readFileSync(w.env.FAKE_ENV, "utf8").trim().split("\n").map(JSON.parse));
    // The process started with export off keeps the saved launch context, even when a later turn is recorded.
    expect(processes.map((p) => p.env.TRACEPARENT)).toEqual([spanCarrier(launched), spanCarrier(launched)]);
  } finally { w.release(); w.run(["stop", "--name", "toggle"]); await w.settled("toggle"); w.run(["cleanup", "--worker", "toggle"]); }
}, 30000);

test("revoked consent or a failed holder queue write cannot change a completed turn", async () => {
  for (const mode of ["consent", "off", "write"]) {
    const w = traceWorld();
    try {
      expect(w.launch("silent", w.task(`${BRIEF} HOLD`)).ok).toBe(true);
      if (mode === "consent") writeFileSync(w.configPath, JSON.stringify({ ...w.config, otel: { ...w.config.otel, consent: "a".repeat(32) } }));
      if (mode === "off") writeFileSync(w.configPath, JSON.stringify({ ...w.config, otel: undefined }));
      if (mode === "write") rmSync(join(w.home, ".cache/routr/otel/traces"), { recursive: true });
      w.release(); expect(await w.settled("silent")).toBe(true);
      expect(w.state("silent")).toMatchObject({ state: "idle", turns: [expect.objectContaining({ outcome: "finished" })] });
      expect(readFileSync(w.state("silent").turns[0].report, "utf8")).toContain("VERDICT: done");
      if (mode !== "write") expect(w.spans().filter((s) => s.name === "invoke_agent silent")).toEqual([]);
    } finally { w.release(); w.run(["stop", "--name", "silent"]); await w.settled("silent"); w.run(["cleanup", "--worker", "silent"]); }
  }
}, 90000);

test("workers launched with export off record independent root turns after opt-in and give resumed processes their turn context", async () => {
  // The holder decides parentage for every adapter before starting the process.
  const kind = "agy";
  const saved = { TRACEPARENT: "invalid-off-parent", TRACESTATE: "vendor=PRIVATE_STATE", BAGGAGE: "a=PRIVATE_BAGGAGE" };
  const w = traceWorld(saved); w.env.FAKE_ENV = join(w.home, "env.jsonl");
  writeFileSync(w.configPath, JSON.stringify({ ...w.config, otel: undefined }));
  try {
    expect([kind, w.launch("roots", w.task(BRIEF), [], undefined, kind).ok]).toEqual([kind, true]);
    expect(await w.settled("roots")).toBe(true);
    expect(JSON.parse(readFileSync(join(w.runDir("roots"), "worker.json"), "utf8"))).not.toHaveProperty("launch");
    expect(w.spans()).toEqual([]);
    writeFileSync(w.configPath, JSON.stringify(w.config));
    for (const text of [`${SENT} HOLD`, SENT]) {
      expect(w.run(["send", "--name", "roots", "--kind", "other", "--task", text], { TRACEPARENT: "00-" + "a".repeat(32) + "-" + "b".repeat(16) + "-01" }).ok).toBe(true);
      w.release(); expect(await w.settled("roots")).toBe(true);
    }
    expect(await queuedTurns(w, "roots", 2)).toBe(true);
    const turns = w.spans().filter((s) => s.name === "invoke_agent roots").sort((a, b) => wireAttrs(a)["routr.turn"] - wireAttrs(b)["routr.turn"]);
    expect([kind, turns.length]).toEqual([kind, 2]);
    expect(turns.map((s) => wireAttrs(s)["routr.turn"])).toEqual([2, 3]);
    expect(new Set(turns.map((s) => s.traceId)).size).toBe(2);
    for (const t of turns) {
      expect(t.parentSpanId).toBeUndefined(); expect(t.flags).toBe(1);
      expect(t.traceId).not.toBe("4bf92f3577b34da6a3ce929d0e0e4736"); expect(t.traceId).not.toBe("a".repeat(32));
      expect(wireAttrs(t)).not.toHaveProperty("routr.launch.id");
      expect(wireAttrs(t)).toMatchObject({ "routr.turn.outcome": "finished", "routr.turn.messages": 1 });
    }
    const processes = turnsOf(kind, readFileSync(w.env.FAKE_ENV, "utf8").trim().split("\n").map(JSON.parse));
    const baggage = nameIn("roots", saved.BAGGAGE);
    expect(processes).toHaveLength(3); expect(carriersIn(processes[0].env)).toEqual({ ...saved, BAGGAGE: baggage });
    expect(processes.slice(1).map((p) => carriersIn(p.env))).toEqual(turns.map((s) => ({ TRACEPARENT: spanCarrier(s), BAGGAGE: baggage })));
    expect(JSON.stringify(w.batches())).not.toMatch(/PRIVATE-BRIEF|PRIVATE-SEND|PRIVATE_STATE|PRIVATE_BAGGAGE/);
  } finally { w.release(); w.run(["stop", "--name", "roots"]); await w.settled("roots"); w.run(["cleanup", "--worker", "roots"]); }
}, 60000);

test("an unsampled launch saves its sampling decision and the worker keeps it through export off and on", async () => {
  // Sampling is shared. Kiro also exposes any unwanted prompt metadata.
  const kind = "kiro";
  const saved = { TRACEPARENT: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00", TRACESTATE: "vendor=PRIVATE_STATE", BAGGAGE: "a=PRIVATE_BAGGAGE" };
  const w = traceWorld(saved); w.env.FAKE_ENV = join(w.home, "env.jsonl");
  try {
    expect(w.launch("unsampled", w.task(BRIEF), [], undefined, kind).ok).toBe(true); expect(await w.settled("unsampled")).toBe(true);
    const worker = JSON.parse(readFileSync(join(w.runDir("unsampled"), "worker.json"), "utf8"));
    expect(worker.launch).toEqual({ sampled: false }); expect(w.spans()).toEqual([]);
    for (const on of [false, true]) {
      writeFileSync(w.configPath, JSON.stringify({ ...w.config, otel: on ? w.config.otel : undefined }));
      expect(w.run(["send", "--name", "unsampled", "--kind", "other", "--task", SENT], { TRACEPARENT: "00-" + "a".repeat(32) + "-" + "b".repeat(16) + "-01" }).ok).toBe(true);
      expect(await w.settled("unsampled")).toBe(true);
    }
    expect(w.spans().filter((s) => s.name.startsWith("invoke_agent "))).toEqual([]);
    for (const r of rpcs(w)) { expect(r).not.toHaveProperty("trace"); expect(r).not.toHaveProperty("_meta"); }
    const processes = turnsOf(kind, readFileSync(w.env.FAKE_ENV, "utf8").trim().split("\n").map(JSON.parse));
    expect(processes).toHaveLength(3);
    for (const p of processes) expect(carriersIn(p.env)).toEqual({ ...saved, BAGGAGE: nameIn("unsampled", saved.BAGGAGE) });
  } finally { w.run(["stop", "--name", "unsampled"]); await w.settled("unsampled"); w.run(["cleanup", "--worker", "unsampled"]); }
}, 60000);

test("an initially off holder preserves an unsampled saved parent for its later automatic turn", async () => {
  const parent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00", w = traceWorld({ TRACEPARENT: parent });
  w.env.FAKE_ENV = join(w.home, "env.jsonl");
  writeFileSync(w.configPath, JSON.stringify({ ...w.config, otel: undefined }));
  try {
    expect(w.launch("later-root", w.task(`${BRIEF} HOLD BACKGROUND`)).ok).toBe(true);
    expect(JSON.parse(readFileSync(join(w.runDir("later-root"), "worker.json"), "utf8"))).not.toHaveProperty("launch");
    writeFileSync(w.configPath, JSON.stringify(w.config)); w.release(); expect(await w.settled("later-root")).toBe(true);
    const turns = w.spans().filter((s) => s.name === "invoke_agent later-root");
    expect(turns).toHaveLength(0);
    const processes = turnsOf("claude", readFileSync(w.env.FAKE_ENV, "utf8").trim().split("\n").map(JSON.parse));
    expect(processes).toHaveLength(1); expect(processes[0].env.TRACEPARENT).toBe(parent);
  } finally { w.release(); w.run(["stop", "--name", "later-root"]); await w.settled("later-root"); w.run(["cleanup", "--worker", "later-root"]); }
}, 30000);
