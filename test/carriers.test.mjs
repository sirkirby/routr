// The environment each process routr starts gets, through the worker-environment module: the W3C trace-context carriers
// it hands on (which it takes, the transport limits), and the environments of a harness read (none of them, nor the
// lead's session), a headless turn, a terminal worker's runner and a pane worker (the checked ones, the adapter's own
// keys winning), and of routr's own herdr calls.
import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { existsSync, rmSync } from "node:fs";
import { displayCommand } from "../src/cli/next.ts";
import { warningCode } from "../src/cli/warnings.ts";
import { BAGGAGE_MEMBERS, CARRIERS, carriersFrom, carrierValues, carrierWithheld, configLocations, FORWARDED, harnessEnv, launchCarrierWarnings, launchFound, paneEnv, redactCarriers, savedCarriers, savedConfigLocations, terminalEnv, workerEnv } from "../src/platform/worker-env.ts";
import { probe, run } from "../src/platform/processes.ts";
import { runHerdr } from "../src/platform/herdr.ts";
import { CONFIG_ENV, LEAD_ENV } from "./helpers.mjs";

const TP = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01";
// No smoke carrier value in what the smoke printed: its hostile values and its agent markers. Its own folder's name
// (routr-smoke-carriers-…) and paths under it may appear: they are what a person needs to clean up by hand.
const noSmokeValue = (lines) => { const text = lines.join("\n"); expect([/routr-smoke-[0-9a-f]{8}-(TRACEPARENT|TRACESTATE|BAGGAGE)/.test(text), text.includes("routr_smoke-"), text.includes("%PATH%")]).toEqual([false, false, false]); };
const at = (n) => "a".repeat(n);

test("the three carriers are the W3C trace-context names, read as found; an empty one is absent", () => {
  expect(CARRIERS).toEqual(["TRACEPARENT", "TRACESTATE", "BAGGAGE"]);
  expect(carriersFrom({ PATH: "/bin" })).toEqual({ carriers: {}, withheld: [] });
  expect(carriersFrom({ TRACEPARENT: "", TRACESTATE: "", BAGGAGE: "" })).toEqual({ carriers: {}, withheld: [] });
  // Values are opaque: kept byte for byte, never parsed, trimmed or checked against the W3C grammar.
  const odd = { TRACEPARENT: " not-a-traceparent ", TRACESTATE: "k=v,\tx=\"y\"", BAGGAGE: "a=%2C;p=1,b=c d!&'" };
  expect(carriersFrom({ ...odd, OTHER: "x" })).toEqual({ carriers: odd, withheld: [] });
});

test("names are matched case-insensitively on Windows only, as Windows' environment is", () => {
  const env = { traceparent: TP, Baggage: "k=v" };
  expect(carriersFrom(env, { platform: "win32" })).toEqual({ carriers: { TRACEPARENT: TP, BAGGAGE: "k=v" }, withheld: [] });
  expect(carriersFrom(env, { platform: "linux" })).toEqual({ carriers: {}, withheld: [] });
  expect(carriersFrom(env, { platform: "darwin" })).toEqual({ carriers: {}, withheld: [] });
});

test("transport limits: a size at each limit goes, one byte over is withheld; tabs pass, control and non-ASCII characters do not", () => {
  const limits = { TRACEPARENT: 512, TRACESTATE: 512, BAGGAGE: 8192 };
  for (const [name, max] of Object.entries(limits)) {
    expect(carriersFrom({ [name]: at(max) })).toEqual({ carriers: { [name]: at(max) }, withheld: [] });
    expect(carriersFrom({ [name]: at(max + 1) })).toEqual({ carriers: {}, withheld: [name] });
  }
  expect(carriersFrom({ TRACESTATE: "a=1,\tb=2" }).carriers).toEqual({ TRACESTATE: "a=1,\tb=2" });
  expect(carriersFrom({ BAGGAGE: " ~" }).carriers).toEqual({ BAGGAGE: " ~" }); // 0x20 and 0x7E, the ends of the range
  for (const bad of ["a\rb", "a\nb", "a\x1b[31mb", "café", " ", "a\x7fb", "a\0b"]) {
    // One carrier out of its limits is withheld alone: the others still go.
    expect(carriersFrom({ TRACEPARENT: TP, TRACESTATE: bad, BAGGAGE: "k=v" })).toEqual({ carriers: { TRACEPARENT: TP, BAGGAGE: "k=v" }, withheld: ["TRACESTATE"] });
  }
  // A multi-byte character counts as what it is: never as a short string slipping under a byte limit.
  expect(carriersFrom({ TRACEPARENT: "é".repeat(200) }).withheld).toEqual(["TRACEPARENT"]);
});

test("a withheld carrier's warning names it and its limit, never its value", () => {
  for (const name of CARRIERS) {
    const w = carrierWithheld(name);
    expect(w).toContain(name);
    expect(w).toContain("not passed");
    expect(carrierWithheld(name)).toBe(w); // fixed: the value is never an input
  }
  expect(carrierWithheld("BAGGAGE")).toContain("8192");
});

test("a harness read gets no carrier, in any case; a worker start gets the checked ones, and its adapter's own keys win", () => {
  const env = { PATH: "/bin", TRACEPARENT: TP, TRACESTATE: "k=v", BAGGAGE: "b=1", traceparent: TP, Baggage: "b=2", OTEL_SERVICE_NAME: "kept" };
  expect(harnessEnv(env)).toEqual({ PATH: "/bin", OTEL_SERVICE_NAME: "kept" });
  // Sets the present carriers, leaves absent ones out, and starts from the harness environment (the caller's own dropped).
  expect(workerEnv({ TRACEPARENT: TP }, {}, env)).toEqual({ ROUTR_WORKER: "1", PATH: "/bin", OTEL_SERVICE_NAME: "kept", TRACEPARENT: TP });
  expect(workerEnv(undefined, {}, env)).toEqual({ ROUTR_WORKER: "1", PATH: "/bin", OTEL_SERVICE_NAME: "kept" });
  expect(workerEnv({ TRACEPARENT: TP, BAGGAGE: "b=3" }, { CLAUDE_CODE_SUBAGENT_MODEL: "child", BAGGAGE: "adapter" }, env))
    .toEqual({ ROUTR_WORKER: "1", PATH: "/bin", OTEL_SERVICE_NAME: "kept", TRACEPARENT: TP, BAGGAGE: "adapter", CLAUDE_CODE_SUBAGENT_MODEL: "child" });
  // What it is given goes through the same limits again: an unchecked object is never spread into a child's environment.
  expect(workerEnv({ TRACEPARENT: "a\nb", TRACESTATE: 7, BAGGAGE: "k=v", LD_PRELOAD: "/evil.so" }, {}, { PATH: "/bin" })).toEqual({ ROUTR_WORKER: "1", PATH: "/bin", BAGGAGE: "k=v" });
});

test("carriers saved with a worker are checked again on every load: unknown keys ignored, a non-string or out-of-limit value withheld", () => {
  expect(savedCarriers(undefined)).toEqual({ carriers: {}, withheld: [] }); // a worker made before carriers were saved
  for (const v of [null, "TRACEPARENT", 7, [TP], true]) expect(savedCarriers(v)).toEqual({ carriers: {}, withheld: [] });
  expect(savedCarriers({ TRACEPARENT: TP, NODE_OPTIONS: "--require /evil.js", traceparent: "x", __proto__: { BAGGAGE: "inherited" } }))
    .toEqual({ carriers: { TRACEPARENT: TP }, withheld: [] });
  expect(savedCarriers({ TRACEPARENT: 7, TRACESTATE: at(513), BAGGAGE: "k=v" })).toEqual({ carriers: { BAGGAGE: "k=v" }, withheld: ["TRACEPARENT", "TRACESTATE"] });
  expect(savedCarriers({ TRACEPARENT: { toString: () => TP }, TRACESTATE: "a\x1bb", BAGGAGE: "" })).toEqual({ carriers: {}, withheld: ["TRACEPARENT", "TRACESTATE", "BAGGAGE"] });
  // Only an absent key is absent: one present that is not a non-empty string (null, empty, a number) is withheld and named.
  for (const v of [null, "", 0, false, undefined]) expect([v, savedCarriers({ BAGGAGE: v, TRACEPARENT: TP })]).toEqual([v, { carriers: { TRACEPARENT: TP }, withheld: ["BAGGAGE"] }]);
  expect(workerEnv({ BAGGAGE: null, TRACEPARENT: TP }, {}, { PATH: "/bin" })).toEqual({ ROUTR_WORKER: "1", PATH: "/bin", TRACEPARENT: TP });
});


// ---- BAGGAGE naming a launched worker and its lead ---------------------------------------------------------------------
const LEAD = "8d997247-4335-4a7b-8a2e-d883ab27799f", OTHER = "0198c2d1-7f3e-7a10-9b2c-3d4e5f607182";
const baggageOf = (env, o = { name: "w1" }, opts) => launchFound(env, o, opts).carriers.BAGGAGE;

test("a launch names the worker, and its lead's session when routr knows it, in BAGGAGE: the harness's own session first, else --lead-session", () => {
  expect(BAGGAGE_MEMBERS).toEqual({ lead: "gen_ai.conversation.id", name: "gen_ai.agent.name" });
  expect(baggageOf({ CLAUDE_CODE_SESSION_ID: LEAD })).toBe(`gen_ai.conversation.id=${LEAD},gen_ai.agent.name=w1`);
  expect(baggageOf({ CODEX_THREAD_ID: OTHER })).toBe(`gen_ai.conversation.id=${OTHER},gen_ai.agent.name=w1`);
  expect(baggageOf({}, { name: "w1", lead: OTHER })).toBe(`gen_ai.conversation.id=${OTHER},gen_ai.agent.name=w1`);
  // The same reader as the command's span: the harness's environment wins over the flag; an id it does not take is unknown.
  expect(baggageOf({ CLAUDE_CODE_SESSION_ID: LEAD }, { name: "w1", lead: OTHER })).toBe(`gen_ai.conversation.id=${LEAD},gen_ai.agent.name=w1`);
  expect(baggageOf({ CLAUDE_CODE_SESSION_ID: "lead-session" }, { name: "w1", lead: "not an id" })).toBe("gen_ai.agent.name=w1");
  expect(launchFound({ TRACEPARENT: TP }, { name: "w1" })).toEqual({ carriers: { TRACEPARENT: TP, BAGGAGE: "gen_ai.agent.name=w1" }, withheld: [] });
  // Nothing to name (no launch options): the inherited carriers, as carriersFrom has them.
  expect(launchFound({ BAGGAGE: "k=v" }, {})).toEqual(carriersFrom({ BAGGAGE: "k=v" }));
  // A value is written as it is, never encoded: one with a character W3C Baggage does not allow in a value is left out.
  for (const bad of ["a b", "a,b", "a;b", "a\"b", "a\\b", "é", ""]) expect([bad, baggageOf({}, { name: bad })]).toEqual([bad, undefined]);
});

test("inherited members are kept byte for byte, in their order, after routr's two; either key routr sets is replaced wherever it stands", () => {
  const inherited = "a=1;p=2, gen_ai.conversation.id=old;q=1,b=%2C\t , gen_ai.agent.name = parent ;x,c=3,";
  expect(baggageOf({ CLAUDE_CODE_SESSION_ID: LEAD, BAGGAGE: inherited })).toBe(`gen_ai.conversation.id=${LEAD},gen_ai.agent.name=w1,a=1;p=2,b=%2C\t ,c=3`);
  // Keys compare exactly: a longer key, another case, or the value of another member is not one of routr's.
  const near = "gen_ai.conversation.idx=1,GEN_AI.AGENT.NAME=2,k=gen_ai.agent.name";
  expect(baggageOf({ BAGGAGE: near })).toBe(`gen_ai.agent.name=w1,${near}`);
  // No lead session known: an inherited conversation member passes as it came; the worker's name still replaces its lead's.
  expect(baggageOf({ BAGGAGE: "gen_ai.conversation.id=set-by-hand,gen_ai.agent.name=lead,k=v" })).toBe("gen_ai.agent.name=w1,gen_ai.conversation.id=set-by-hand,k=v");
  // A worker that launches a worker names itself: its own session, the new worker's name, and its lead's members gone.
  const worker = { CODEX_THREAD_ID: OTHER, BAGGAGE: baggageOf({ CLAUDE_CODE_SESSION_ID: LEAD, BAGGAGE: "k=v" }) };
  expect(baggageOf(worker, { name: "w2" })).toBe(`gen_ai.conversation.id=${OTHER},gen_ai.agent.name=w2,k=v`);
  // Windows: the inherited BAGGAGE under any case is the one named.
  expect(launchFound({ baggage: "k=v" }, { name: "w1" }, { platform: "win32" }).carriers).toEqual({ BAGGAGE: "gen_ai.agent.name=w1,k=v" });
});

test("BAGGAGE out of routr's limits is replaced by routr's members alone; one they would take past the limit goes as it was; each said by a fixed warning", () => {
  const replaced = launchFound({ CLAUDE_CODE_SESSION_ID: LEAD, TRACESTATE: "a\nb", BAGGAGE: `k=${"v".repeat(9000)}` }, { name: "w1" });
  expect(replaced).toEqual({ carriers: { BAGGAGE: `gen_ai.conversation.id=${LEAD},gen_ai.agent.name=w1` }, withheld: ["TRACESTATE"], baggage: "replaced" });
  const bad = launchFound({ BAGGAGE: "a\x1bb" }, { name: "w1" });
  expect([bad.carriers, bad.baggage]).toEqual([{ BAGGAGE: "gen_ai.agent.name=w1" }, "replaced"]);
  // At the limit with routr's members it is named; a byte more and the inherited value goes alone, unchanged.
  const room = 8192 - `gen_ai.conversation.id=${LEAD},gen_ai.agent.name=w1,`.length;
  expect(baggageOf({ CLAUDE_CODE_SESSION_ID: LEAD, BAGGAGE: `k=${"v".repeat(room - 2)}` })).toHaveLength(8192);
  const full = `k=${"v".repeat(room - 1)}`, kept = launchFound({ CLAUDE_CODE_SESSION_ID: LEAD, BAGGAGE: full }, { name: "w1" });
  expect(kept).toEqual({ carriers: { BAGGAGE: full }, withheld: [], baggage: "full" });
  const said = [launchCarrierWarnings(replaced), launchCarrierWarnings(kept)];
  expect(said.map((w) => w.map(warningCode))).toEqual([["carrier_withheld", "baggage_replaced"], ["baggage_unnamed"]]);
  expect(said[1][0]).toContain("8192");
  // The W3C grammar allows a baggage-string 180 members: routr's two beside 178 are set, beside 179 they are not.
  const many = (n) => Array.from({ length: n }, (_, i) => `k${i}=1`).join(",");
  expect(baggageOf({ CLAUDE_CODE_SESSION_ID: LEAD, BAGGAGE: many(178) }).split(",")).toHaveLength(180);
  expect(launchFound({ CLAUDE_CODE_SESSION_ID: LEAD, BAGGAGE: many(179) }, { name: "w1" })).toEqual({ carriers: { BAGGAGE: many(179) }, withheld: [], baggage: "full" });
  expect(baggageOf({ BAGGAGE: many(179) }).split(",")).toHaveLength(180); // no lead known: one member to set
  // Members routr replaces do not count twice: 178 others and an inherited one of each of routr's keys stay 180.
  expect(baggageOf({ CLAUDE_CODE_SESSION_ID: LEAD, BAGGAGE: `${many(178)},gen_ai.agent.name=old,gen_ai.conversation.id=old` })).toBe(`gen_ai.conversation.id=${LEAD},gen_ai.agent.name=w1,${many(178)}`);
  // An inherited member is not checked against the grammar: one with no `=` stays as it came.
  expect(baggageOf({ BAGGAGE: "a=1,bare" })).toBe("gen_ai.agent.name=w1,a=1,bare");
  for (const text of said.flat()) for (const value of [LEAD, "vvvv", "w1", "a\nb"]) expect([value, text.includes(value)]).toEqual([value, false]);
});

// ---- a pane worker ----------------------------------------------------------------------------------------------------
const answer = () => ({ warnings: [], start: { env: { CLAUDE_CODE_SUBAGENT_MODEL: "s" } } });
const PANE_PLAN = { CLAUDE_CODE_SUBAGENT_MODEL: "s", CLAUDE_CODE_SUBAGENT_EFFORT: "low" };

test("a pane routr splits gets the checked carriers and the plan's subagent fallbacks; output shows each carrier as FORWARDED", () => {
  const out = answer(), found = carriersFrom({ TRACEPARENT: TP, TRACESTATE: "a\nb", BAGGAGE: "k=v" });
  const got = paneEnv({ pane: undefined, found, plan: PANE_PLAN }, out);
  expect(got).toEqual({ carried: { TRACEPARENT: TP, BAGGAGE: "k=v" }, extraEnv: { ROUTR_WORKER: "1", CLAUDE_CODE_SUBAGENT_MODEL: "s", CLAUDE_CODE_SUBAGENT_EFFORT: "low" }, fallbacks: { CLAUDE_CODE_SUBAGENT_MODEL: "s", CLAUDE_CODE_SUBAGENT_EFFORT: "low" } });
  expect(out.start.env).toEqual({ ROUTR_WORKER: "1", CLAUDE_CODE_SUBAGENT_MODEL: "s", TRACEPARENT: FORWARDED, BAGGAGE: FORWARDED });
  expect(out.warnings).toEqual([carrierWithheld("TRACESTATE")]);
  expect(JSON.stringify(out)).not.toContain("k=v"); // a carrier value never reaches the answer
  expect(paneEnv({ found: carriersFrom({}), plan: { A: "1" } }, answer()).extraEnv).toEqual({ ROUTR_WORKER: "1", A: "1" });
});

test("an existing pane gets no carrier and no fallback, each said once without a value; a retry keeps what its split supplied", () => {
  const out = answer(), found = carriersFrom({ TRACEPARENT: TP, BAGGAGE: "a\x1bb" });
  const got = paneEnv({ pane: "w1:p2", found, plan: PANE_PLAN }, out);
  expect(got).toEqual({ carried: {}, extraEnv: {}, fallbacks: { CLAUDE_CODE_SUBAGENT_MODEL: "s", CLAUDE_CODE_SUBAGENT_EFFORT: "low" } });
  expect(out.start.env).toEqual({}); // the fallbacks the plan showed are taken out of the answer
  expect(out.warnings.map(warningCode)).toEqual(["carriers_not_passed", "subagent_fallback_not_passed"]);
  expect(out.warnings[0]).toContain("passed none of TRACEPARENT, BAGGAGE");
  expect(out.warnings.join("\n")).not.toContain(TP);
  // A launch span the pane cannot get is named as such; nothing to pass, nothing said.
  const span = answer();
  paneEnv({ pane: "w1:p2", found: { carriers: { TRACEPARENT: TP }, withheld: [], launchSpan: true }, plan: {} }, span);
  expect(span.warnings.map(warningCode)).toEqual(["carriers_not_passed"]); expect(span.warnings[0]).toContain("routr launch span");
  const quiet = { warnings: [], start: { env: {} } };
  expect(paneEnv({ pane: "w1:p2", found: carriersFrom({}), plan: {} }, quiet)).toEqual({ carried: {}, extraEnv: {}, fallbacks: {} });
  expect(quiet.warnings).toEqual([]);
});

test("a TRACEPARENT out of limits under a routr launch span is replaced by that span, and said so; any other withheld carrier is named", () => {
  expect(launchCarrierWarnings({ carriers: {}, withheld: ["TRACEPARENT", "BAGGAGE"], launchSpan: true }).map(warningCode)).toEqual(["launch_parent_replaced", "carrier_withheld"]);
  expect(launchCarrierWarnings({ carriers: {}, withheld: ["TRACEPARENT"] })).toEqual([carrierWithheld("TRACEPARENT")]);
});

// ---- a terminal worker's runner ---------------------------------------------------------------------------------------
const TERMINAL_CORE = { PATH: "/core/bin", HOME: "/core/home", HC_SESSION: "s1", CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "core-lead", TRACEPARENT: "00-core", HERDR_ENV: "1", OPENAI_API_KEY: "core-key",
  HC_TERMINAL_ID: "t9", HC_TERMINAL_SOCKET: "/core/t9.sock", HC_SCOPE: "worker-scope", CODEX_HOME: "/core/codex" };
const TERMINAL_CALLER = { HC_TERMINAL_ID: "t3", HC_TERMINAL_SOCKET: "/lead.sock", HC_SCOPE: "lead-scope", PATH: "/lead/bin", CODEX_HOME: "/lead/codex", CLAUDE_CONFIG_DIR: "/lead/claude", XDG_CONFIG_HOME: "/lead/xdg", ANTHROPIC_API_KEY: "lead-key", CLAUDE_CODE_OAUTH_TOKEN: "lead-token", SOME_LEAD_SETTING: "x",
  TRACEPARENT: "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01" };

test("the runner's environment: the core's, without a lead's identity, its own terminal, and only what launch saved", () => {
  const saved = { carriers: { TRACEPARENT: TERMINAL_CALLER.TRACEPARENT }, config: configLocations(TERMINAL_CALLER) };
  expect(saved.config).toEqual({ CODEX_HOME: "/lead/codex", CLAUDE_CONFIG_DIR: "/lead/claude", XDG_CONFIG_HOME: "/lead/xdg" });
  const env = terminalEnv({ ...saved, fallbacks: { CLAUDE_CODE_SUBAGENT_MODEL: "s" } }, TERMINAL_CORE);
  expect(env).toEqual({ ROUTR_WORKER: "1", PATH: "/core/bin", HOME: "/core/home", HC_SESSION: "s1", OPENAI_API_KEY: "core-key", HC_TERMINAL_ID: "t9", HC_TERMINAL_SOCKET: "/core/t9.sock", HC_SCOPE: "worker-scope",
    TRACEPARENT: TERMINAL_CALLER.TRACEPARENT, CODEX_HOME: "/lead/codex", CLAUDE_CONFIG_DIR: "/lead/claude", XDG_CONFIG_HOME: "/lead/xdg", CLAUDE_CODE_SUBAGENT_MODEL: "s" });
  // If the caller supplied no config location, keep the core's. Its carriers are removed unless the caller supplied them.
  const bare = terminalEnv({ carriers: {}, config: {} }, TERMINAL_CORE);
  expect(bare.CODEX_HOME).toBe("/core/codex");
  expect(bare).not.toHaveProperty("TRACEPARENT");
  // Exact names, checked again: anything else saved is ignored, and so is a value that is no path.
  expect(savedConfigLocations({ CODEX_HOME: "/a", ANTHROPIC_API_KEY: "k", CLAUDE_CONFIG_DIR: 3, XDG_DATA_HOME: "bad\nvalue", XDG_STATE_HOME: "" })).toEqual({ CODEX_HOME: "/a" });
  expect(terminalEnv({ carriers: { TRACEPARENT: "x\ny", OTHER: "z" }, config: "not an object" }, { PATH: "/p" })).toEqual({ ROUTR_WORKER: "1", PATH: "/p" });
  // Windows names differ by case only: one variable, the later layer's.
  const win = terminalEnv({ carriers: {}, config: { CODEX_HOME: "/a" } }, { codex_home: "/core", hc_terminal_id: "t9" }, { platform: "win32" });
  expect(win).toEqual({ ROUTR_WORKER: "1", HC_TERMINAL_ID: "t9", CODEX_HOME: "/a" });
});

// ---- harness reads and routr's own jobs ----------------------------------------------------
test("a harness never takes itself for the lead's core terminal, and HC_SESSION, which chooses a core, stays", () => {
  const kept = harnessEnv({ HC_TERMINAL_ID: "t7", HC_TERMINAL_SOCKET: "/s", HC_SCOPE: "x", HC_SESSION: "mine" });
  expect(kept).toEqual({ HC_SESSION: "mine" });
});

test("a harness gets none of the lead's session variables, and keeps its sign-in settings", () => {
  const env = { PATH: "/bin", CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "s", CLAUDE_CODE_MESSAGING_TOKEN: "t", CLAUDE_PID: "1", CODEX_THREAD_ID: "c", HERDR_PANE_ID: "p",
    CLAUDE_CODE_OAUTH_TOKEN: "kept", CLAUDE_CODE_USE_BEDROCK: "1", CODEX_HOME: "/c" };
  expect(harnessEnv(env)).toEqual({ PATH: "/bin", CLAUDE_CODE_OAUTH_TOKEN: "kept", CLAUDE_CODE_USE_BEDROCK: "1", CODEX_HOME: "/c" });
});

test("a harness read's environment drops only herdr's pane variables and keeps its settings", () => {
  const env = { PATH: "/bin", HOME: "/h", HERDR_ENV: "1", HERDR_SOCKET_PATH: "/s", HERDR_PANE_ID: "p", herdr_other: "x", NOT_HERDR_ENV: "kept" };
  expect(harnessEnv(env)).toEqual({ PATH: "/bin", HOME: "/h", herdr_other: "x", NOT_HERDR_ENV: "kept" });
  expect(env.HERDR_PANE_ID).toBe("p"); // the caller's copy is untouched
});

test("run and probe remove every harness's lead session names, in either case, while keeping sign-in and config (a bun child prints what it got)", async () => {
  const lead = { ...LEAD_ENV, ...Object.fromEntries(Object.entries(LEAD_ENV).map(([k, v]) => [k.toLowerCase(), v])) };
  const env = { ...lead, ...CONFIG_ENV }, names = Object.keys(env), saved = names.map((k) => process.env[k]);
  Object.assign(process.env, env);
  try {
    const keys = ["-e", "process.stdout.write(JSON.stringify(process.env))"];
    const viaRun = JSON.parse(await run(process.execPath, keys, { timeoutMs: 15000 }));
    const viaProbe = JSON.parse((await probe(process.execPath, keys)).out);
    for (const got of [viaRun, viaProbe]) {
      for (const k of Object.keys(lead)) expect(got).not.toHaveProperty(k);
      expect(got).toMatchObject(CONFIG_ENV);
      expect(Object.keys(got).some((k) => /^path$/i.test(k))).toBe(true); // Windows spells it Path
    }
    expect(harnessEnv(env)).toEqual(CONFIG_ENV);
  } finally {
    names.forEach((k, i) => { if (saved[i] === undefined) delete process.env[k]; else process.env[k] = saved[i]; });
  }
});

test("herdr's real client transport keeps pane and config variables at its process boundary", async () => {
  const env = { ...LEAD_ENV, ...CONFIG_ENV }, saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  const starts = [];
  try {
    const result = await runHerdr(["pane", "list"], 1000, { via: (cmd, args, opts) => {
      starts.push({ cmd, args, env: Object.fromEntries(Object.keys(env).map((k) => [k, (opts.env ?? process.env)[k]])) });
      const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
      queueMicrotask(() => { child.stdout.emit("data", JSON.stringify({ result: { panes: [] } })); child.emit("close", 0); });
      return child;
    } });
    expect(result.ok).toBe(true);
    expect(starts).toEqual([{ cmd: "herdr", args: ["pane", "list"], env }]);
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

test("smoke:carriers' own values are hostile but valid, exactly at each limit, and its checks find a value changed by a byte; the agent half uses short markers ps shows whole", async () => {
  const { agentCarriers, fixtureCommand, HOSTILE, hostileCarriers, missingIn, missingInText } = await import("../scripts/smoke-carriers.mjs");
  const sent = hostileCarriers("t");
  expect(carriersFrom(sent)).toEqual({ carriers: sent, withheld: [] });
  expect(Object.fromEntries(Object.entries(sent).map(([k, v]) => [k, v.length]))).toEqual({ TRACEPARENT: 512, TRACESTATE: 512, BAGGAGE: 8192 });
  for (const c of ["%", "\"", "&", "!", ";", ",", "=", "\t", " "]) expect([c, HOSTILE.includes(c)]).toEqual([c, true]);
  for (const v of Object.values(sent)) expect(v).toContain(HOSTILE);
  expect(new Set(Object.values(hostileCarriers())).size).toBe(3);
  // The fixture's environment: exact, or each carrier that differs by a byte (or is missing) named.
  expect(missingIn({ ...sent, PATH: "/bin" }, sent)).toEqual([]);
  expect(missingIn({ ...sent, TRACESTATE: sent.TRACESTATE.slice(0, -1), BAGGAGE: undefined }, sent)).toEqual(["TRACESTATE", "BAGGAGE"]);
  expect(missingIn(null, sent)).toEqual(CARRIERS);
  // The agent half: short markers ps shows unambiguously, valid for routr, each found whole in /proc or ps text.
  const marks = agentCarriers("t1");
  expect(carriersFrom(marks)).toEqual({ carriers: marks, withheld: [] });
  for (const v of Object.values(marks)) expect(v).toMatch(/^[A-Za-z0-9_-]+$/);
  expect(marks.TRACEPARENT).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
  expect(agentCarriers().TRACEPARENT).not.toBe(agentCarriers().TRACEPARENT);
  const proc = ["PATH=/bin", ...Object.entries(marks).map(([k, v]) => `${k}=${v}`), ""].join("\0");
  expect(missingInText(proc, marks)).toEqual([]);
  expect(missingInText(proc.replace(`BAGGAGE=${marks.BAGGAGE}`, `BAGGAGE=${marks.BAGGAGE}x`), marks)).toEqual(["BAGGAGE"]);
  const ps = `/usr/local/bin/claude PATH=/bin ${Object.entries(marks).map(([k, v]) => `${k}=${v}`).join(" ")} TERM=xterm\n`;
  expect(missingInText(ps, marks)).toEqual([]);
  // Whole entries only: a longer value, or the marker under another name, is not the carrier.
  expect(missingInText(ps.replace(`TRACEPARENT=${marks.TRACEPARENT}`, `TRACEPARENT=${marks.TRACEPARENT}0`), marks)).toEqual(["TRACEPARENT"]);
  expect(missingInText(ps.replace("TRACESTATE=", "XTRACESTATE="), marks)).toEqual(["TRACESTATE"]);
  expect(missingInText("", marks)).toEqual(CARRIERS);
  // What it types starts the fixture only: the runtime and the script, quoted for the pane's shell, never a carrier.
  expect(fixtureCommand("posix", "/opt/bun", "/tmp/a b/fixture.cjs")).toBe("/opt/bun '/tmp/a b/fixture.cjs'");
  expect(fixtureCommand("powershell", "C:\\bun.exe", "C:\\it's\\fixture.cjs")).toBe("& 'C:\\bun.exe' 'C:\\it''s\\fixture.cjs'");
});

test("pane text leaves routr with every carrier value routr holds replaced, withheld ones too, even wrapped across lines", () => {
  const env = { TRACEPARENT: TP, TRACESTATE: "", BAGGAGE: "k=v,\tz=1 2", OTHER: "kept" };
  // The values present, within routr's limits or not; an empty one is not a value.
  expect(carrierValues(env)).toEqual([TP, "k=v,\tz=1 2"]);
  expect(carrierValues({ BAGGAGE: "a\x1bb".repeat(3000) })).toEqual(["a\x1bb".repeat(3000)]);
  expect(carrierValues({ traceparent: TP }, { platform: "win32" })).toEqual([TP]);
  expect(carrierValues({ traceparent: TP }, { platform: "linux" })).toEqual([]);
  const values = carrierValues(env);
  expect(redactCarriers(`$ env\nTRACEPARENT=${TP}\nBAGGAGE=k=v,\tz=1 2\nkept\nSource it? [y/N]`, values))
    .toBe("$ env\nTRACEPARENT=<carrier>\nBAGGAGE=<carrier>\nkept\nSource it? [y/N]");
  // A pane wraps a long line at its width, and a terminal may show a TAB as spaces.
  expect(redactCarriers(`TRACEPARENT=${TP.slice(0, 20)}\n${TP.slice(20, 40)}\r\n${TP.slice(40)} done`, values)).toBe("TRACEPARENT=<carrier> done");
  expect(redactCarriers("BAGGAGE=k=v,    z=1 2", values)).toBe("BAGGAGE=<carrier>");
  expect(redactCarriers("nothing here", values)).toBe("nothing here");
  expect(redactCarriers("x", [])).toBe("x");
  expect(redactCarriers(null, values)).toBe(null);
  // A value with regular-expression characters is matched as itself.
  expect(redactCarriers("a.*b and aXXb", ["a.*b"])).toBe("<carrier> and aXXb");
});

test("smoke:carriers reads an agent's environment only once the process is the harness, by its argv0 or its executable", async () => {
  const { argv0Of, isHarness } = await import("../scripts/smoke-carriers.mjs");
  expect(argv0Of("/Users/u/.local/bin/claude --dangerously-skip-permissions\n")).toBe("/Users/u/.local/bin/claude");
  expect(argv0Of("claude\0--resume\0x\0", { proc: true })).toBe("claude");
  expect(argv0Of("")).toBe(null);
  const installed = "/Users/u/.local/share/claude/versions/2.1.310";
  expect(isHarness({ argv0: "claude" }, { installed })).toBe(true);
  expect(isHarness({ argv0: "/Users/u/.local/bin/claude" }, { installed })).toBe(true);
  expect(isHarness({ argv0: installed }, { installed })).toBe(true); // started by its resolved path
  expect(isHarness({ argv0: "node", exe: installed }, { installed })).toBe(true);
  // A wrapper, a shell or a helper in front of it is not it.
  for (const argv0 of ["sh", "/usr/bin/env", "node", "claude-wrapper", "/opt/claude/bin/node", null]) expect([argv0, isHarness({ argv0 }, { installed })]).toEqual([argv0, false]);
  expect(isHarness({ argv0: "node", exe: "/usr/bin/node" }, { installed: null })).toBe(false);
});

test("smoke:carriers closes every pane it made, even when a shell stops at a question, and fails naming a pane it could not close", async () => {
  const { smokeCarriers } = await import("../scripts/smoke-carriers.mjs");
  const calls = [], lines = [];
  const herdr = async (a) => {
    calls.push(a);
    if (a[1] === "split") return { ok: true, data: { result: { pane: { pane_id: `w1:p${calls.filter((c) => c[1] === "split").length + 6}` } } } };
    if (a[1] === "process-info") return { ok: true, data: { result: { process_info: { shell_pid: 1, foreground_processes: [{ pid: 1, name: "zsh", cwd: "/" }] } } } };
    if (a[1] === "read") return { ok: true, data: { result: { text: "found '.env' file. Source it? ([y]es/[N]o/[a]lways/n[e]ver)" } } };
    if (a[1] === "close") return { ok: false, code: "herdr_refused", why: "herdr refused pane close (herdr_refused)", data: {} };
    if (a[0] === "workspace" && a[1] === "list") return { ok: true, data: { result: { workspaces: [] } } };
    throw new Error(`unexpected ${a.join(" ")}`);
  };
  const failed = await smokeCarriers({ herdr, git: async () => ({ code: 1 }), env: { HERDR_ENV: "1" }, log: (l) => lines.push(l) });
  expect(failed).toBeGreaterThan(0);
  expect(calls.filter((a) => a[1] === "close")).toEqual([["pane", "close", "w1:p7"]]);
  expect(lines.join("\n")).toContain("the pane's shell: The shell asked a question before its prompt");
  expect(lines.join("\n")).toContain("could not close pane w1:p7");
  noSmokeValue(lines);
  expect(await smokeCarriers({ herdr, env: {}, log: () => {} })).toBe(1); // outside herdr: nothing done
});

test("smoke:carriers' worktree half leaves one carrier out, and expects it empty in the pane, whatever herdr's server has", async () => {
  const { hostileCarriers, leftOut, missingIn } = await import("../scripts/smoke-carriers.mjs");
  const sent = hostileCarriers();
  const { passed, expected } = leftOut(sent);
  expect(Object.keys(passed)).toEqual(["TRACEPARENT", "BAGGAGE"]);
  expect(expected).toEqual({ ...passed, TRACESTATE: "" });
  // The server's own value showing through is a failure; so is the variable missing altogether.
  expect(missingIn({ ...passed, TRACESTATE: "" }, expected)).toEqual([]);
  expect(missingIn({ ...passed, TRACESTATE: "server=1" }, expected)).toEqual(["TRACESTATE"]);
  expect(missingIn(passed, expected)).toEqual(["TRACESTATE"]);
});

test("smoke:carriers' worktree half runs routr's worktree steps in a throwaway repository, reads the new pane's shell, and removes the worktree", async () => {
  const { smokeCarriers } = await import("../scripts/smoke-carriers.mjs");
  const { mkdtempSync, readFileSync, realpathSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const tree = realpathSync.native(mkdtempSync(join(tmpdir(), "routr-smoke-tree-")));
  const calls = [], gits = [], lines = [];
  let envs = {};
  const ok = (result) => ({ ok: true, data: { result } });
  const herdr = async (a) => {
    calls.push(a);
    // The first half's pane stops at a shell question; the worktree's pane is at a prompt in the worktree.
    if (a[1] === "split" && a[2] === "--current") return ok({ pane: { pane_id: "w1:p7" } });
    if (a[0] === "worktree" && a[1] === "create") return ok({ root_pane: { pane_id: "w5:p1" }, worktree: { path: tree }, workspace: { workspace_id: "w5" } });
    if (a[1] === "split" && a[2] === "w5:p1") {
      // As herdr: each --env sets the pane's shell variable, an empty value included.
      envs = Object.fromEntries(a.flatMap((x, i) => (a[i - 1] === "--env" ? [[x.slice(0, x.indexOf("=")), x.slice(x.indexOf("=") + 1)]] : [])));
      return ok({ pane: { pane_id: "w5:p2" } });
    }
    if (a[1] === "close") return ok({});
    if (a[0] === "pane" && a[1] === "list") return ok({ panes: [{ pane_id: "w5:p2" }] });
    if (a[1] === "process-info") return ok({ process_info: { shell_pid: 1, foreground_processes: [{ pid: 1, name: "zsh", cwd: a[3] === "w5:p2" ? tree : "/" }] } });
    if (a[1] === "read") return ok({ text: a[2] === "w5:p2" ? "chris % " : "found '.env' file. Source it? ([y]es/[N]o/[a]lways/n[e]ver)" });
    if (a[1] === "run" && a[2] === "w5:p2") {
      // The fixture, played: it writes the shell's environment where its script says.
      const script = a[3].match(/'([^']+\.cjs)'|(\S+\.cjs)/).slice(1).find(Boolean);
      const out = JSON.parse(readFileSync(script, "utf8").match(/writeFileSync\(("[^"]+")/)[1]);
      writeFileSync(out, JSON.stringify({ PATH: "/bin", ...envs }));
      return ok({});
    }
    if (a[0] === "worktree" && a[1] === "remove") { rmSync(tree, { recursive: true, force: true }); return ok({}); }
    if (a[0] === "workspace" && a[1] === "list") return ok({ workspaces: [] });
    throw new Error(`unexpected ${a.join(" ")}`);
  };
  try {
    const failed = await smokeCarriers({ herdr, git: async (dir, a) => { gits.push([dir, ...a]); return { code: 0 }; }, env: { HERDR_ENV: "1" }, log: (l) => lines.push(l) });
    expect(failed).toBe(1); // the first half's shell question only
    expect(lines.join("\n")).toContain("worktree pane, posix shell, one carrier empty: ok");
    // The repository is a throwaway one in the smoke's own temporary folder, never the checkout it runs from.
    const repo = gits[0][0];
    expect(repo).toContain("routr-smoke-carriers-");
    expect(repo).not.toBe(process.cwd());
    expect(gits.map((g) => g[1])).toEqual(["init", "-c"]);
    // routr's own steps, in order: worktree create in that repository, the root split with the carriers, the root closed.
    const at = (pred) => calls.findIndex(pred);
    expect(calls[at((a) => a[0] === "worktree")].slice(0, 4)).toEqual(["worktree", "create", "--cwd", repo]);
    expect(at((a) => a[2] === "w5:p1" && a[1] === "split")).toBeLessThan(at((a) => a[1] === "close" && a[2] === "w5:p1"));
    expect(envs.ROUTR_WORKER).toBe("1");
    expect(envs.TRACESTATE).toBe("");
    expect(envs.TRACEPARENT.length).toBe(512);
    // Torn down: the worktree with its workspace, never its pane alone; the repository with the temporary folder.
    expect(calls.at(-2)).toEqual(["worktree", "remove", "--workspace", "w5"]);
    expect(calls.some((a) => a[1] === "close" && a[2] === "w5:p2")).toBe(false);
    expect(existsSync(repo)).toBe(false);
    noSmokeValue(lines);
  } finally { rmSync(tree, { recursive: true, force: true }); }
});

test("smoke:carriers finds the workspaces inside its own folder by checkout path, as this platform compares paths", async () => {
  const { workspacesIn } = await import("../scripts/smoke-carriers.mjs");
  const { join, resolve } = await import("node:path");
  // By path, never by name: the folder itself, or anything under it; a sibling sharing its prefix is not inside. Built
  // with this platform's path functions, so the case means the same everywhere.
  const root = resolve("/t", "smoke-1");
  const list = [{ workspace_id: "wEW", worktree: { checkout_path: join(root, "repo"), is_linked_worktree: false } }, { workspace_id: "wX", worktree: { checkout_path: join(`${root}-other`, "repo") } },
    { workspace_id: "w1", worktree: { checkout_path: resolve("/Users/u/repo") } }, { workspace_id: "w2" }, { workspace_id: "w3", worktree: { checkout_path: root } }];
  expect(workspacesIn(list, root)).toEqual(["wEW", "w3"]);
  // Windows paths as Windows compares them: any case, either slash; another drive or a sibling is not inside.
  const win = [["c:/t/smoke-1/repo", true], ["C:\\T\\SMOKE-1", true], ["C:\\T\\smoke-1\\", true], ["C:\\T\\smoke-1-other\\repo", false], ["D:\\T\\smoke-1\\repo", false], ["C:\\T", false]];
  expect(workspacesIn(win.map(([p], i) => ({ workspace_id: `w${i}`, worktree: { checkout_path: p } })), "C:\\T\\smoke-1", { platform: "win32" })).toEqual(win.flatMap(([, inside], i) => (inside ? [`w${i}`] : [])));
  // Elsewhere, case is part of the name: a folder differing only in case is another folder.
  expect(workspacesIn([{ workspace_id: "w1", worktree: { checkout_path: "/T/smoke-1/repo" } }], "/t/smoke-1", { platform: "linux" })).toEqual([]);
});

// A herdr and a git for the smoke's teardown. `create`: "ok", "refused" (nothing made) or "made" (refused, but it made
// the worktree and its workspace, as the repository's own list and herdr's workspaces show). `listed`: whether git can
// list the repository's worktrees. The worktree is a real folder herdr's remove deletes, unless `removeFails`.
// `listFails`: how many of herdr's first workspace lists fail; `treeWorkspace`: whether a worktree made by a failed create
// has a workspace open (git's remove deletes its folder when it has none).
async function teardown({ create = "ok", removeFails = false, closeFails = false, listed = true, listFails = 0, treeWorkspace = true } = {}) {
  const { smokeCarriers } = await import("../scripts/smoke-carriers.mjs");
  const { mkdtempSync, readFileSync, realpathSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { dirname, join } = await import("node:path");
  const tree = realpathSync.native(mkdtempSync(join(tmpdir(), "routr-smoke-tree-")));
  const calls = [], lines = [];
  let repo = null, envs = {};
  const ok = (result) => ({ ok: true, data: { result } });
  const made = create !== "refused";
  const herdr = async (a) => {
    calls.push(a);
    if (a[0] === "worktree" && a[1] === "create") {
      repo = a[a.indexOf("--cwd") + 1];
      return create === "ok" ? ok({ root_pane: { pane_id: "w5:p1" }, worktree: { path: tree }, workspace: { workspace_id: "w5" } }) : { ok: false, code: "herdr_refused", data: {} };
    }
    // As herdr 0.9.5 with no workspace open for the source: worktree create opened one for the throwaway repository too.
    if (a[0] === "workspace" && a[1] === "list" && listFails-- > 0) return { ok: false, code: "herdr_unreachable", data: {} };
    if (a[0] === "workspace" && a[1] === "list") return ok({ workspaces: [{ workspace_id: "w1", worktree: { checkout_path: process.cwd(), is_linked_worktree: false } },
      ...(repo ? [{ workspace_id: "wEW", worktree: { checkout_path: repo, is_linked_worktree: false } }] : []),
      ...(made && treeWorkspace ? [{ workspace_id: "w5", worktree: { checkout_path: tree, is_linked_worktree: true, repo_root: repo } }] : []),
      { workspace_id: "wY", worktree: { checkout_path: join(`${dirname(repo ?? "/x")}-other`, "repo") } }] });
    if (a[0] === "workspace" && a[1] === "close") return closeFails ? { ok: false, code: "herdr_refused", data: {} } : ok({});
    if (a[1] === "split" && a[2] === "--current") return ok({ pane: { pane_id: "w1:p7" } });
    if (a[1] === "split") { envs = Object.fromEntries(a.flatMap((x, i) => (a[i - 1] === "--env" ? [[x.slice(0, x.indexOf("=")), x.slice(x.indexOf("=") + 1)]] : []))); return ok({ pane: { pane_id: "w5:p2" } }); }
    if (a[1] === "close") return ok({});
    if (a[1] === "list") return ok({ panes: [{ pane_id: "w5:p2" }] });
    if (a[1] === "process-info") return ok({ process_info: { shell_pid: 1, foreground_processes: [{ pid: 1, name: "zsh", cwd: a[3] === "w5:p2" ? tree : "/" }] } });
    if (a[1] === "read") return ok({ text: a[2] === "w5:p2" ? "chris % " : "found '.env' file. Source it? ([y]es/[N]o/[a]lways/n[e]ver)" });
    if (a[1] === "run") {
      const script = a[3].match(/'([^']+\.cjs)'|(\S+\.cjs)/).slice(1).find(Boolean);
      writeFileSync(JSON.parse(readFileSync(script, "utf8").match(/writeFileSync\(("[^"]+")/)[1]), JSON.stringify(envs));
      return ok({});
    }
    if (a[0] === "worktree" && a[1] === "remove") { if (removeFails) return { ok: false, code: "herdr_refused", data: {} }; rmSync(tree, { recursive: true, force: true }); return ok({}); }
    throw new Error(`unexpected ${a.join(" ")}`);
  };
  const gits = [];
  const git = async (dir, a) => (gits.push(a), a[0] === "worktree" && a[1] === "remove" ? (rmSync(tree, { recursive: true, force: true }), { code: 0, out: "" }) : a[0] === "worktree" && a[1] === "list" ? (listed ? { code: 0, out: `worktree ${dir}\nHEAD ${"a".repeat(40)}\nbranch refs/heads/main\n\n${made ? `worktree ${tree}\nHEAD ${"a".repeat(40)}\nbranch refs/heads/x\n` : ""}` } : { code: 128, out: "" }) : { code: 0, out: "" });
  const failed = await smokeCarriers({ herdr, git, env: { HERDR_ENV: "1" }, log: (l) => lines.push(l) });
  const dir = dirname(repo);
  return { failed, calls, gits, lines, text: lines.join("\n"), repo, tree, dir, done: () => { rmSync(dir, { recursive: true, force: true }); rmSync(tree, { recursive: true, force: true }); } };
}
const closes = (calls) => calls.filter((a) => a[0] === "workspace" && a[1] === "close");
const removes = (calls) => calls.filter((a) => a[0] === "worktree" && a[1] === "remove");

test("smoke:carriers' teardown closes only the workspaces inside its folder, after the worktree, then removes the folder", async () => {
  for (const create of ["ok", "refused"]) {
    const t = await teardown({ create });
    try {
      // The first half's shell question; and a failed create.
      expect([create, t.failed]).toEqual([create, create === "ok" ? 1 : 2]);
      // Only the throwaway repository's workspace: never the caller's, never a sibling folder's.
      expect(closes(t.calls)).toEqual([["workspace", "close", "wEW"]]);
      expect(removes(t.calls)).toEqual(create === "ok" ? [["worktree", "remove", "--workspace", "w5"]] : []);
      if (create === "ok") expect(t.calls.indexOf(removes(t.calls)[0])).toBeLessThan(t.calls.indexOf(closes(t.calls)[0]));
      expect(existsSync(t.dir)).toBe(false);
      noSmokeValue(t.lines);
    } finally { t.done(); }
  }
  const t = await teardown({ closeFails: true });
  try {
    expect(t.failed).toBe(2);
    expect(t.text).toContain("could not close workspace wEW");
    expect(existsSync(t.repo)).toBe(true); // a workspace is still open on it
    expect(t.text).toContain(t.dir);
  } finally { t.done(); }
});

test("smoke:carriers' teardown keeps the repository, and names it and the worktree, when a removal failed or cannot be known", async () => {
  // herdr refused the removal: the repository holds the git metadata its retry needs.
  const refused = await teardown({ removeFails: true });
  try {
    expect(existsSync(refused.repo)).toBe(true);
    expect(refused.text).toContain(`could not remove the worktree at ${refused.tree}`);
    expect(refused.text).toContain(refused.repo);
    expect(refused.text).toContain(displayCommand(["herdr", "worktree", "remove", "--workspace", "w5"]));
    noSmokeValue(refused.lines);
  } finally { refused.done(); }
  // worktree create failed after making the worktree: the repository's own list finds it, herdr's list its workspace.
  const made = await teardown({ create: "made" });
  try {
    expect(removes(made.calls)).toEqual([["worktree", "remove", "--workspace", "w5"]]);
    expect(existsSync(made.dir)).toBe(false);
  } finally { made.done(); }
  // ... and when herdr's workspaces cannot be listed, whether that worktree has a workspace open is not known: neither
  // git nor herdr removes it (git's remove would leave the workspace open, outside the folder), and the repository stays.
  const blind = await teardown({ create: "made", listFails: 1 });
  try {
    expect(removes(blind.calls)).toEqual([]);
    expect(blind.gits.filter((a) => a[1] === "remove")).toEqual([]);
    expect(existsSync(blind.repo)).toBe(true);
    // Paths in prose are shown as they are; a command is shown as displayCommand quotes it (a backslash, a space).
    for (const t of [blind.repo, blind.tree, displayCommand(["herdr", "workspace", "list"]), "herdr worktree remove --workspace <id>", displayCommand(["git", "-C", blind.repo, "worktree", "remove", blind.tree])]) expect([t, blind.text.includes(t)]).toEqual([t, true]);
    noSmokeValue(blind.lines);
  } finally { blind.done(); }
  // Only a listing that answered and shows no workspace for it lets git remove it.
  const bare = await teardown({ create: "made", treeWorkspace: false });
  try {
    expect(removes(bare.calls)).toEqual([]);
    expect(bare.gits.filter((a) => a[1] === "remove")).toEqual([["worktree", "remove", bare.tree]]);
    expect(existsSync(bare.dir)).toBe(false);
  } finally { bare.done(); }
  // ... and when git's own list cannot be read, whether anything was made is not known: the repository stays.
  const unknown = await teardown({ create: "refused", listed: false });
  try {
    expect(removes(unknown.calls)).toEqual([]);
    expect(existsSync(unknown.repo)).toBe(true);
    expect(unknown.text).toContain(unknown.repo);
  } finally { unknown.done(); }
});

test("the worker marker survives full baggage and mixed-case Windows inheritance without changing existing panes", () => {
  const BAGGAGE = Array.from({ length: 180 }, (_, i) => "k" + i + "=v").join(",");
  const found = launchFound({ BAGGAGE }, { name: "writer", lead: LEAD });
  expect(found.baggage).toBe("full");
  const env = { routr_worker: "old" }, win = { platform: "win32" };
  const expected = { ROUTR_WORKER: "1", BAGGAGE };
  expect(workerEnv(found.carriers, {}, env, null, win)).toEqual(expected);
  expect(terminalEnv({ carriers: found.carriers }, env, win)).toEqual(expected);
  const fresh = paneEnv({ found, plan: {}, env, ...win }, answer());
  expect({ ...fresh.carried, ...fresh.extraEnv }).toEqual(expected);
  const existing = paneEnv({ pane: "w1:p2", found, plan: {}, env, ...win }, answer());
  expect(existing.extraEnv).toEqual({});
  expect(harnessEnv({})).toEqual({});
});
