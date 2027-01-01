import { expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_ENV, fixtureGit, LEAD_ENV, mark, SCRIPT } from "../helpers.mjs";
import { BRIEF, SENT, world, filesUnder, rpcs, turnsOf, carriersIn, nameIn, until } from "./headless-fixture.mjs";

test("a headless worker asks its lead from another checkout with the environment its harness received", async () => {
  const w = world({ KIRO_SESSION_ID: "lead", ROUTR_WORKER: "" }), log = join(w.home, "env.jsonl");
  w.env.FAKE_ENV = log;
  fixtureGit(w.work, "init", "-q");
  fixtureGit(w.inputs, "init", "-q");
  // Start with no workers, then with the same worker idle. Neither wait knows the next turn yet.
  const listen = async (act, turn) => {
    const child = Bun.spawn([process.execPath, SCRIPT, "wait", "--mail", "--timeout", "20s"], { cwd: w.work, env: w.env, stdout: "pipe" });
    try {
      expect(await until(() => w.run(["team"]).members?.some(m => m.listening))).toBe(true);
      const result = act();
      const news = JSON.parse(await new Response(child.stdout).text());
      expect(news).toMatchObject({ state: "finished", workers: [{ name: "writer", turns: [{ turn }] }] });
      return result;
    } finally { if (child.exitCode === null) child.kill(); await child.exited; }
  };
  try {
    const launched = await listen(() => w.launch("writer", w.task(BRIEF), ["--cwd", w.inputs]), 1);
    expect(launched.team?.participant).toBeString();
    expect(await w.settled("writer")).toBe(true);
    await listen(() => w.run(["send", "--name", "writer", "--kind", "other", "--task-file", w.task(SENT)]), 2);
    expect(await w.settled("writer")).toBe(true);
    const [turn] = turnsOf("claude", readFileSync(log, "utf8").trim().split("\n").map(l => JSON.parse(l)));
    const asked = w.run(["ask", "--question-file", w.task("Which branch?"), "--timeout", "0"], turn.env);
    expect(asked.state).toBe("waiting");
    const wait = w.run(["wait", "--mail", "--name", "writer", "--timeout", "0"], {}, w.inputs);
    expect(wait.questions).toEqual([{ name: "writer", message_id: asked.message_id }]);
    expect(wait).not.toHaveProperty("unread"); // The worker's question belongs to the launch project.
    expect(w.run(["inbox", "--open"]).messages).toMatchObject([{ message_id: asked.message_id, sender: launched.team.participant }]);
    // Watching a worker makes no lead in the launch project.
    const team = w.run(["team"]).members.length;
    expect(w.run(["wait", "--name", "writer", "--timeout", "0"], { KIRO_SESSION_ID: "stranger" }, w.inputs).questions ?? []).toEqual([]);
    expect(w.run(["team"]).members).toHaveLength(team);
  } finally { w.run(["stop", "--name", "writer"]); w.run(["cleanup", "--worker", "writer"]); }
});

test("headless subagent defaults reach fixture harnesses unchanged, on launch and resume", async () => {
  const child = `child ; & | < > ^ $() \`literal\` % !`;
  // Launch tests cover the individual flags. Only Claude (environment) and Codex (argv)
  // support defaults, so check that each carries both settings or neither across a resume.
  for (const kind of ["claude", "codex"]) {
    const cases = [[], ["--subagent-model", child, "--subagent-effort", child]];
    for (const flags of cases) {
      const w = world({ FAKE_SUBAGENT_ENV: "1" }), log = join(w.home, "defaults.jsonl"); w.env.FAKE_ENV = log;
      // Keep this test independent of defaults the developer's own parent may have supplied.
      delete w.env.CLAUDE_CODE_SUBAGENT_MODEL; delete w.env.CLAUDE_CODE_SUBAGENT_EFFORT;
      try {
        const l = w.launch("defaults", w.task(BRIEF), flags, undefined, kind);
        expect([kind, flags, l.state, l.error]).toEqual([kind, flags, "prompted", undefined]);
        const hasModel = flags.includes("--subagent-model"), hasEffort = flags.includes("--subagent-effort");
        const expected = kind === "claude" ? { ...(hasModel ? { CLAUDE_CODE_SUBAGENT_MODEL: child } : {}), ...(hasEffort ? { CLAUDE_CODE_SUBAGENT_EFFORT: child } : {}) } : {};
        expect(l.start.env).toEqual({ ...expected, BAGGAGE: "<forwarded>", ...mark("defaults") }); // BAGGAGE names every worker launch starts
        const record = JSON.parse(readFileSync(join(w.runDir("defaults"), "worker.json"), "utf8"));
        expect(record.subagent_model).toBe(hasModel ? child : undefined); expect(record.subagent_effort).toBe(hasEffort ? child : undefined);
        expect(w.run(["wait", "--name", "defaults", "--timeout", "20000ms"]).state).toBe("finished");
        expect(await w.settled("defaults")).toBe(true);
        expect(w.run(["send", "--name", "defaults", "--kind", "other", "--task-file", w.task(SENT, "more.md")]).state).toBe("resumed");
        expect(w.run(["wait", "--name", "defaults", "--timeout", "20000ms"]).state).toBe("finished");
        expect(await w.settled("defaults")).toBe(true);
        const rows = turnsOf(kind, readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)));
        expect(rows).toHaveLength(2);
        for (const row of rows) {
          const defaultsEnv = Object.fromEntries(Object.entries(row.env).filter(([k]) => k.startsWith("CLAUDE_CODE_SUBAGENT_")));
          expect(defaultsEnv).toEqual(expected);
          const extra = row.argv.filter((a) => a.startsWith("agents.default_subagent_"));
          expect(extra).toEqual(kind === "codex" ? [...(hasModel ? [`agents.default_subagent_model=${JSON.stringify(child)}`] : []), ...(hasEffort ? [`agents.default_subagent_reasoning_effort=${JSON.stringify(child)}`] : [])] : []);
          if (kind === "codex") expect(l.start.argv.filter((a) => a.startsWith("agents.default_subagent_"))).toEqual(extra);
        }
        expect(w.run(["cleanup", "--worker", "defaults"]).ok).toBe(true);
      } finally { w.release(); w.run(["stop", "--name", "defaults"]); w.run(["cleanup", "--worker", "defaults"]); }
    }
  }
}, 90000);

test("a headless worker removes every lead session name on its initial and resumed turns, keeping sign-in and config", async () => {
  // All workers use the same environment filter. Grok also exercises a separate process per turn.
  const kind = "grok";
  // Give reads a distinct inherited value, even when the test itself runs inside a worker.
  const inherited = { ROUTR_WORKER: "inherited", ROUTR_WORKER_NAME: "inherited", ROUTR_WORKER_RUN: "inherited" };
  const w = world({ ...inherited, FAKE_HOLDER_ENV: JSON.stringify({ CODEX_SANDBOX: "lead-session", codex_sandbox: "lead-session" }) }), log = join(w.home, "env.jsonl");
  Object.assign(w.env, LEAD_ENV, Object.fromEntries(Object.entries(LEAD_ENV).map(([k, v]) => [k.toLowerCase(), v])), CONFIG_ENV, { FAKE_ENV: log });
  delete w.env.CODEX_SANDBOX; delete w.env.codex_sandbox;
  // In a core terminal launch goes to the terminal backend: headless begins outside one. The send below, which starts
  // a new holder, comes from inside one, so that name is checked as the rest are.
  delete w.env.HC_TERMINAL_ID; delete w.env.hc_terminal_id;
  try {
    const launched = w.launch("env", w.task(BRIEF), [], undefined, kind);
    expect([kind, launched.state, launched.error]).toEqual([kind, "prompted", undefined]);
    w.env.HC_TERMINAL_ID = "lead-session";
    expect(w.run(["wait", "--name", "env", "--timeout", "20000ms"]).state).toBe("finished");
    expect(await w.settled("env")).toBe(true);
    expect(w.run(["send", "--name", "env", "--kind", "other", "--task-file", w.task(SENT, "more.md")]).state).toBe("resumed");
    expect(w.run(["wait", "--name", "env", "--timeout", "20000ms"]).state).toBe("finished");
    expect(await w.settled("env")).toBe(true);
    const rows = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const turns = turnsOf(kind, rows);
    expect(turns).toHaveLength(2);
    expect(rows.some(({ argv }) => argv.join(" ") === "whoami --format json")).toBe(true);
    // Each turn is told which worker it is: its name and its record's id, the same on the resumed turn.
    const record = JSON.parse(readFileSync(join(w.runDir("env"), "worker.json"), "utf8")).id;
    for (const row of rows) {
      const { env } = row;
      for (const k of Object.keys(LEAD_ENV)) { expect(env).not.toHaveProperty(k); expect(env).not.toHaveProperty(k.toLowerCase()); }
      // A turn's BAGGAGE names its worker: none of the lead's session variables above is a session id routr takes.
      const config = { ...CONFIG_ENV, ...(turns.includes(row) ? { ...mark("env", record), BAGGAGE: nameIn("env") } : inherited) };
      expect(env).toEqual(config);
    }
  } finally { w.run(["stop", "--name", "env"]); w.run(["cleanup", "--worker", "env"]); }
}, 90000);

// Trace-context carriers for headless workers: launch saves the ones within routr's limits with the worker, and every
// turn gets those, whoever starts the holder: detached holders inherit no carriers, and must read the launch's
// carriers from worker.json, not the sender's.
const LAUNCHED = { TRACEPARENT: "00-0af7651916cd43dd8448eb211c80319c-CARRIER_HL_TP-01", TRACESTATE: "k=CARRIER_HL_TS,\tz=\"%PATH%\"", BAGGAGE: "a=CARRIER_HL_BG;p=1,b=c d!&'" };
test("a headless Grok Build worker gets its effort in its environment on every turn, one a send starts included, and never in its arguments", async () => {
  const overlay = '{"models":{"default_reasoning_effort":"low"}}';
  const w = world(), log = join(w.home, "effort.jsonl"); w.env.FAKE_ENV = log; delete w.env.GROK_CONFIG;
  try {
    const l = w.launch("e1", w.task(BRIEF), ["--effort", "low"], undefined, "grok", "grok-4.7");
    expect([l.state, l.error]).toEqual(["prompted", undefined]);
    expect(l.start.env.GROK_CONFIG).toBe(overlay);
    expect(w.run(["wait", "--name", "e1", "--timeout", "20000ms"]).state).toBe("finished");
    expect(await w.settled("e1")).toBe(true);
    expect(w.run(["send", "--name", "e1", "--kind", "other", "--task-file", w.task(SENT, "more.md")]).state).toBe("resumed");
    expect(w.run(["wait", "--name", "e1", "--timeout", "20000ms"]).state).toBe("finished");
    expect(await w.settled("e1")).toBe(true);
    const turns = readFileSync(log, "utf8").trim().split("\n").map((x) => JSON.parse(x)).filter(({ argv }) => argv.includes("-p"));
    expect(turns.map((t) => [t.env.GROK_CONFIG, t.argv.includes("--effort"), t.argv.includes("--resume")])).toEqual([[overlay, false, false], [overlay, false, true]]);
    // With no effort given, a GROK_CONFIG of the person's own reaches the worker as it is.
    w.env.GROK_CONFIG = '{"features":{}}';
    const plain = w.launch("e2", w.task(BRIEF, "plain.md"), [], undefined, "grok", "grok-4.7");
    expect([plain.state, plain.start.env.GROK_CONFIG]).toEqual(["prompted", undefined]);
    expect(w.run(["wait", "--name", "e2", "--timeout", "20000ms"]).state).toBe("finished");
    expect(await w.settled("e2")).toBe(true);
    expect(readFileSync(log, "utf8").trim().split("\n").map((x) => JSON.parse(x)).filter(({ argv }) => argv.includes("-p")).at(-1).env.GROK_CONFIG).toBe('{"features":{}}');
  } finally { for (const n of ["e1", "e2"]) w.run(["cleanup", "--worker", n]); }
}, 60000);

test("headless turns retain launch carriers across sends and holder restarts", async () => {
  // The holder restores carriers for all harnesses. Codex also exposes the RPC trace field.
  const kind = "codex";
  const w = world(LAUNCHED), log = join(w.home, "env.jsonl");
  w.env.FAKE_ENV = log; w.env.FAKE_TRACE_RPC = "1";
  try {
    // The first send reaches the running process.
    const l = w.launch("tc", w.task(`${BRIEF} HOLD`), [], undefined, kind);
    expect([kind, l.state, l.error]).toEqual([kind, "prompted", undefined]);
    expect([kind, l.start.env]).toEqual([kind, { TRACEPARENT: "<forwarded>", TRACESTATE: "<forwarded>", BAGGAGE: "<forwarded>", ...mark("tc") }]);
    const saved = { ...LAUNCHED, BAGGAGE: nameIn("tc", LAUNCHED.BAGGAGE) };
    expect(JSON.parse(readFileSync(join(w.runDir("tc"), "worker.json"), "utf8")).carriers).toEqual(saved);
    expect(w.run(["send", "--name", "tc", "--kind", "other", "--task", SENT], { BAGGAGE: "sender=mid-turn" }).ok).toBe(true);
    w.release();
    expect(w.run(["wait", "--name", "tc", "--timeout", "20000ms"]).state).toBe("finished");
    expect(await w.settled("tc")).toBe(true);
    // Idle: the sender's own carriers differ, and the holder it starts resumes with the launch's.
    const resumed = w.run(["send", "--name", "tc", "--kind", "other", "--task-file", w.task(SENT, "more.md")], { TRACEPARENT: "00-sender-01", BAGGAGE: "sender=resume" });
    expect([kind, resumed.state, resumed.error]).toEqual([kind, "resumed", undefined]);
    expect(w.run(["wait", "--name", "tc", "--timeout", "20000ms"]).state).toBe("finished");
    expect(await w.settled("tc")).toBe(true);
    const rows = readFileSync(log, "utf8").trim().split("\n").map((x) => JSON.parse(x)), turns = turnsOf(kind, rows);
    expect([kind, turns.length >= 2]).toEqual([kind, true]);
    for (const t of turns) expect([kind, carriersIn(t.env)]).toEqual([kind, saved]);
    for (const r of rpcs(w)) { expect(r).not.toHaveProperty("trace"); expect(r).not.toHaveProperty("_meta"); }
    // A harness read (its sign-in status, a model list) is not a worker: none.
    for (const r of rows.filter((x) => !turns.includes(x))) expect([kind, carriersIn(r.env)]).toEqual([kind, {}]);
    expect(w.state("tc").carriers_withheld).toBeUndefined();
    // No value in any file routr wrote in the run folder but worker.json, which keeps them.
    for (const f of filesUnder(w.runDir("tc")).filter((f) => f !== "worker.json" && !f.split(/[\\/]/).includes("reports"))) {
      expect([kind, f, readFileSync(join(w.runDir("tc"), f), "utf8").includes("CARRIER_HL")]).toEqual([kind, f, false]);
    }
    // A worker stopped while it runs, then cleaned up: those outputs are checked below with the rest.
    rmSync(w.gate, { force: true });
    expect([kind, w.launch("tr", w.task(`${BRIEF} HOLD`, "running.md"), [], undefined, kind).state]).toEqual([kind, "prompted"]);
    expect([kind, w.run(["workers", "--name", "tr"]).workers[0].state]).toEqual([kind, "working"]);
    expect([kind, w.run(["stop", "--name", "tr"]).state]).toEqual([kind, "stopped"]);
  } finally { for (const n of ["tc", "tr"]) { w.run(["stop", "--name", n]); w.run(["cleanup", "--worker", n]); } }
  // Every command's whole output, teardown included: no value.
  expect(w.outputs.length).toBeGreaterThan(20);
  for (const o of w.outputs) expect([kind, /CARRIER_HL|sender=/.test(o)]).toEqual([kind, false]);
}, 180000);

test("a headless worker's turns get BAGGAGE naming its lead and itself, kept with the worker; inherited members kept, the lead's replaced", async () => {
  const LEAD = "8d997247-4335-4a7b-8a2e-d883ab27799f", OTHER = "0198c2d1-7f3e-7a10-9b2c-3d4e5f607182";
  const w = world({ BAGGAGE: "gen_ai.conversation.id=set-by-hand,a=1;p=2,gen_ai.agent.name=lead" }), log = join(w.home, "env.jsonl");
  Object.assign(w.env, { FAKE_ENV: log, CLAUDE_CODE_SESSION_ID: LEAD });
  try {
    const l = w.launch("bl", w.task(BRIEF));
    expect([l.state, l.start.env]).toEqual(["prompted", { BAGGAGE: "<forwarded>", ...mark("bl") }]);
    const named = `gen_ai.conversation.id=${LEAD},gen_ai.agent.name=bl,a=1;p=2`;
    expect(JSON.parse(readFileSync(join(w.runDir("bl"), "worker.json"), "utf8")).carriers).toEqual({ BAGGAGE: named });
    w.run(["wait", "--name", "bl", "--timeout", "20000ms"]); expect(await w.settled("bl")).toBe(true);
    // A later turn, from a sender whose own BAGGAGE differs, gets the launch's.
    expect(w.run(["send", "--name", "bl", "--kind", "other", "--task", SENT], { BAGGAGE: "sender=1" }).state).toBe("resumed");
    w.run(["wait", "--name", "bl", "--timeout", "20000ms"]); expect(await w.settled("bl")).toBe(true);
    expect(turnsOf("claude", readFileSync(log, "utf8").trim().split("\n").map((x) => JSON.parse(x))).map((t) => carriersIn(t.env))).toEqual([{ BAGGAGE: named }, { BAGGAGE: named }]);
    // Without the harness's session, the --lead-session given.
    delete w.env.CLAUDE_CODE_SESSION_ID;
    expect(w.launch("bk", w.task(BRIEF, "k.md"), ["--lead-session", OTHER]).state).toBe("prompted");
    expect(JSON.parse(readFileSync(join(w.runDir("bk"), "worker.json"), "utf8")).carriers).toEqual({ BAGGAGE: `gen_ai.conversation.id=${OTHER},gen_ai.agent.name=bk,a=1;p=2` });
  } finally { for (const n of ["bl", "bk"]) { w.run(["stop", "--name", n]); w.run(["cleanup", "--worker", n]); } }
  for (const o of w.outputs) expect(/gen_ai\.(?:conversation\.id|agent\.name)=|a=1;p=2|sender=1/.test(o)).toBe(false);
}, 60000);

test("a headless worker's saved carriers are checked on every load: a bad one is withheld and said, an older worker gets none", async () => {
  const w = world({ TRACEPARENT: LAUNCHED.TRACEPARENT, BAGGAGE: "a=\x1b[2J" }), log = join(w.home, "env.jsonl");
  w.env.FAKE_ENV = log;
  try {
    const l = w.launch("tb", w.task(BRIEF));
    // Launch replaces the BAGGAGE outside routr's limits by one naming the worker alone, and says so, never with a value.
    expect([l.state, l.start.env]).toEqual(["prompted", { TRACEPARENT: "<forwarded>", BAGGAGE: "<forwarded>", ...mark("tb") }]);
    expect(l.warnings.filter((x) => /BAGGAGE|TRACE/.test(x))).toEqual(["The inherited BAGGAGE exceeded routr's forwarding limits and was not passed to the worker; routr's members are set alone: gen_ai.agent.name, and gen_ai.conversation.id when routr knows its lead's session"]);
    expect(l.warnings.join("\n")).not.toContain("\x1b");
    expect(JSON.parse(readFileSync(join(w.runDir("tb"), "worker.json"), "utf8")).carriers).toEqual({ TRACEPARENT: LAUNCHED.TRACEPARENT, BAGGAGE: nameIn("tb") });
    w.run(["wait", "--name", "tb", "--timeout", "20000ms"]); expect(await w.settled("tb")).toBe(true);
    // worker.json changed since: unknown keys ignored, a non-string and a control character withheld, the rest used.
    const file = join(w.runDir("tb"), "worker.json"), saved = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify({ ...saved, carriers: { TRACEPARENT: 7, TRACESTATE: "a\x1bb", BAGGAGE: "k=v", NODE_OPTIONS: "--require /x.js" } }));
    const s = w.run(["send", "--name", "tb", "--kind", "other", "--task", SENT]);
    expect(s.state).toBe("resumed");
    expect(s.warnings.filter((x) => /TRACE|BAGGAGE/.test(x))).toEqual(["TRACEPARENT", "TRACESTATE"].map((n) => expect.stringContaining(`${n} was not passed to the worker`)));
    w.run(["wait", "--name", "tb", "--timeout", "20000ms"]); expect(await w.settled("tb")).toBe(true);
    // The detached holder has no output: it records the names, and workers and wait show them.
    expect(w.state("tb").carriers_withheld).toEqual(["TRACEPARENT", "TRACESTATE"]);
    expect(w.run(["workers", "--name", "tb"]).workers[0].carriers_withheld).toEqual(["TRACEPARENT", "TRACESTATE"]);
    let turns = turnsOf("claude", readFileSync(log, "utf8").trim().split("\n").map((x) => JSON.parse(x)));
    expect(turns.map((t) => carriersIn(t.env))).toEqual([{ TRACEPARENT: LAUNCHED.TRACEPARENT, BAGGAGE: nameIn("tb") }, { BAGGAGE: "k=v" }]);
    expect(turns.at(-1).env).not.toHaveProperty("NODE_OPTIONS");
    // A worker launched before carriers were saved has none, whatever the sender's environment holds.
    delete saved.carriers; writeFileSync(file, JSON.stringify(saved));
    expect(w.run(["send", "--name", "tb", "--kind", "other", "--task", SENT], { ...LAUNCHED }).state).toBe("resumed");
    w.run(["wait", "--name", "tb", "--timeout", "20000ms"]); expect(await w.settled("tb")).toBe(true);
    turns = turnsOf("claude", readFileSync(log, "utf8").trim().split("\n").map((x) => JSON.parse(x)));
    expect(carriersIn(turns.at(-1).env)).toEqual({});
    expect(w.state("tb").carriers_withheld).toBeUndefined();
    expect(w.run(["workers", "--name", "tb"]).workers[0]).not.toHaveProperty("carriers_withheld");
    // Only an absent key is absent: one saved as null (or empty) is withheld and named, not skipped without a word.
    writeFileSync(file, JSON.stringify({ ...saved, carriers: { TRACEPARENT: LAUNCHED.TRACEPARENT, BAGGAGE: null, TRACESTATE: "" } }));
    const n = w.run(["send", "--name", "tb", "--kind", "other", "--task", SENT]);
    expect(n.state).toBe("resumed");
    expect(n.warnings.filter((x) => /TRACE|BAGGAGE/.test(x))).toEqual(["TRACESTATE", "BAGGAGE"].map((c) => expect.stringContaining(`${c} was not passed to the worker`)));
    w.run(["wait", "--name", "tb", "--timeout", "20000ms"]); expect(await w.settled("tb")).toBe(true);
    expect(w.run(["workers", "--name", "tb"]).workers[0].carriers_withheld).toEqual(["TRACESTATE", "BAGGAGE"]);
    turns = turnsOf("claude", readFileSync(log, "utf8").trim().split("\n").map((x) => JSON.parse(x)));
    expect(carriersIn(turns.at(-1).env)).toEqual({ TRACEPARENT: LAUNCHED.TRACEPARENT });
  } finally { w.run(["stop", "--name", "tb"]); w.run(["cleanup", "--worker", "tb"]); }
}, 60000);
