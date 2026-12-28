import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ask, failureMessage, secretsFor } from "../../src/advice/systemone.ts";
import { DecisionError, decisionTarget, ollamaTooOld, PROVIDERS } from "../../src/advice/providers.ts";
import { adviseCommand, checkCommand } from "../contract.mjs";
import { checkQuestions, questions } from "../../src/advice/questions.ts";
import { BRIEF_MARKER, KEY_MARKER, PROVIDER_MARKER, replyFetch } from "../fixtures/provider-fetch.mjs";
import { cfg, cliEnv, scratch, SCRIPT } from "../helpers.mjs";
import { COMMANDS } from "../../src/cli/command-table.ts";
// What the command table says of a command line's decision model: its answer carries a reading (or an unavailable
// naming the model), it reads a brief, or it only tests the model.
const reading = ([c]) => ["assessment", "check"].includes(COMMANDS[c].decisionModel);
const briefed = ([c]) => COMMANDS[c].reach === "brief";

const providers = ["typesafe", "cloudflare", "openai", "ollama"];
const credentials = { TYPESAFE_API_KEY: KEY_MARKER, OPENAI_API_KEY: KEY_MARKER, CLOUDFLARE_API_TOKEN: KEY_MARKER, CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef" };
const clean = (value) => { const text = typeof value === "string" ? value : JSON.stringify(value); expect(text).not.toContain(BRIEF_MARKER); expect(text).not.toContain(KEY_MARKER); expect(text).not.toContain(PROVIDER_MARKER); };
const expected = (provider, code, status, details = {}) => new DecisionError(decisionTarget({ decision: { provider } }, {}), code, status, details).message;
const cases = (provider) => [
  ["http500", "provider_error", 500], ["http429", "provider_error", 429], ["http529", "provider_error", 529],
  ["http401", "key_refused"], ["http403", "key_refused"],
  ["http404", provider === "ollama" ? "model_missing" : "provider_error", 404],
  ["unsupported", provider === "ollama" ? "model_unsupported" : "provider_error", 400],
  ["logit", provider === "ollama" ? "model_unsupported" : "provider_error", 500],
  ["network", "unreachable"], ["timeout", "timeout"], ["json", "invalid_response"],
  ["missing_answers", "invalid_response"], ["missing_question", "invalid_response"], ["answers", "invalid_response"],
  ["confidence", "invalid_response"], ["probability", "invalid_response"],
  ...(provider === "openai" ? [["refusal", "declined"]] : []),
  ...(provider === "cloudflare" ? [["envelope", "invalid_response"], ["allowance", "daily_allowance"], ["allowance200", "daily_allowance"], ["string_code", "provider_error", 429], ["unknown_code", "provider_error", 429]] : []),
];

for (const provider of providers) test(`${provider}: every request failure carries only its class, provider and fixed action`, async () => {
  const config = { decision: { provider } }, file = join(scratch("boundary-errors"), "none");
  for (const [scenario, code, status] of cases(provider)) {
    let error;
    try { await ask({ task: { brief: BRIEF_MARKER } }, questions, { config, env: credentials, file, deadlineMs: 20, fetchFn: replyFetch(provider, scenario) }); }
    catch (e) { error = e; }
    expect(error).toBeInstanceOf(DecisionError);
    expect(error).toMatchObject({ code, provider, message: expected(provider, code, status) });
    clean(error.message); clean(error); clean(error.stack);
  }
  if (provider !== "ollama") {
    let called = false;
    await expect(ask({}, questions, { config, env: {}, file, fetchFn: async () => { called = true; } }))
      .rejects.toMatchObject({ code: "no_key", provider, message: expected(provider, "no_key") });
    expect(called).toBe(false);
  }
});

test("the real request signal, and a timeout while reading a body, are classified without exception text", async () => {
  for (const provider of providers) {
    const config = { decision: { provider } };
    // Keep a timer referenced because AbortSignal.timeout itself does not keep Node's event loop alive.
    const hold = setTimeout(() => {}, 1000);
    try {
      await expect(ask({}, questions, { config, env: credentials, deadlineMs: 5, fetchFn: (_url, { signal }) => new Promise((resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true })) }))
        .rejects.toMatchObject({ code: "timeout", provider, message: expected(provider, "timeout") });
      const e = new Error(`${BRIEF_MARKER} ${KEY_MARKER}`); e.name = "AbortError";
      await expect(ask({}, questions, { config, env: credentials, fetchFn: async () => ({ ok: true, json: async () => { throw e; } }) }))
        .rejects.toMatchObject({ code: "timeout", provider });
      await expect(ask({}, questions, { config, env: credentials, fetchFn: async () => ({ ok: true, json: async () => { throw new TypeError(`${BRIEF_MARKER} ${KEY_MARKER}`); } }) }))
        .rejects.toMatchObject({ code: "unreachable", provider, message: expected(provider, "unreachable") });
    } finally { clearTimeout(hold); }
  }
});

// Drive the shipped CLI, including its real print/exit behavior. A preload supplies fetchFn via fetch's default;
// no model, network, harness, detached refresh or real home is used. Each run has its own secrets/config/ledger.
for (const provider of providers) test(`${provider}: every CLI caller prints fixed failures, never provider text`, () => {
  const home = scratch("boundary-cli"), config = join(home, ".config/routr/config.json");
  mkdirSync(join(home, ".config/routr"), { recursive: true });
  writeFileSync(config, JSON.stringify({ decision: { provider }, subscriptions: {}, auto_update: false }));
  const brief = join(home, "brief"), report = join(home, "report"), advice = join(home, "advice.json"), ledger = join(home, "ledger.jsonl");
  writeFileSync(brief, BRIEF_MARKER); writeFileSync(report, "Worker report with verification. ".repeat(10));
  // Every command the table says calls a decision model, with the lines that drive it here: one without lines fails.
  // setup keeps the config it finds (it covers every harness here) and names a failing model in next_steps, as doctor does.
  const lines = { dispatch: [["dispatch", BRIEF_MARKER]], subagent: [["subagent", BRIEF_MARKER]], check: [["check", "--brief", brief, "--report", report]],
    doctor: [["doctor", "--json"], ["doctor"]], setup: [["setup", "--yes", "--json"]], key: provider !== "ollama" ? [["key", "set", provider]] : [] }; // Ollama never asks for a key or runs a key test
  expect(Object.keys(lines).sort()).toEqual(Object.keys(COMMANDS).filter((n) => COMMANDS[n].decisionModel).sort());
  const commands = Object.values(lines).flat();
  const run = (args, scenario, noKey = false, extraEnv = {}) => {
    const result = Bun.spawnSync([process.execPath, "--preload", join(import.meta.dir, "../fixtures/provider-fetch.mjs"), SCRIPT, ...args], {
      env: cliEnv(home, { PATH: home, ...(noKey ? {} : credentials), ROUTR_TEST_PROVIDER: provider, ROUTR_TEST_REPLY: scenario, ...extraEnv }),
      stdin: Buffer.from(provider === "cloudflare" ? `${KEY_MARKER}\n${credentials.CLOUDFLARE_ACCOUNT_ID}\n` : `${KEY_MARKER}\n`),
    });
    expect(result.exitCode).toBe(0); clean(result.stdout.toString()); clean(result.stderr.toString());
    return result.stdout.toString();
  };
  const rows = () => existsSync(ledger) ? readFileSync(ledger, "utf8").trim().split("\n").map(JSON.parse) : [];
  const covered = new Set();
  const unavailable = (stdout, command, code, status) => {
    if (!reading(command)) return;
    const r = JSON.parse(stdout), model = decisionTarget({ decision: { provider } }, {}).model;
    expect(r.unavailable).toEqual([{ part: "decision model", provider, model, code, why: expected(provider, code, status, { file: join(home, ".config/routr/env") }),
      ...(code === "provider_error" ? { status: status ?? 0 } : {}) }]);
    covered.add(code);
    expect(r.headline).toBe(`routr: no reading (${model} on ${PROVIDERS[provider].label} unavailable: ${code}); ${command[0] === "check" ? "judge the report yourself" : "fallback level standard"}`);
    expect(r.decision_model).toBeUndefined();
  };
  // The get-a-key text appears exactly once, and never for an unreadable secrets file: `key set` writes that file too.
  const doctorFailure = (stdout, gets = 1) => {
    const r = JSON.parse(stdout);
    expect(r.next_steps[0]).toBe(r.decision[0].error);
    if (provider !== "ollama") expect(r.next_steps[0].split(PROVIDERS[provider].get).length - 1).toBe(gets);
  };
  const record = (stdout) => {
    const before = rows().length, id = JSON.parse(stdout).id;
    writeFileSync(advice, stdout);
    const result = JSON.parse(run(["record", "--advice", advice, "--subscription", "codex", "--model", "worker", "--effort", "default", "--verdict", "done", "--check", "pass", "--ledger", ledger], "valid"));
    expect(result).toMatchObject({ id, ledger }); expect(result.run_id).toBeString();
    const after = rows(); expect(after).toHaveLength(before + 1); expect(after.at(-1)).toMatchObject({ id, run_id: result.run_id });
    expect(after.at(-1)).not.toHaveProperty("unavailable");
    if (JSON.parse(stdout).unavailable.some((u) => u.part === "decision model")) expect(after.at(-1).decision_model).toBeNull();
    clean(readFileSync(ledger, "utf8"));
  };
  // The preload gives retryable replies a one-request budget: exercise their real classification without delays.
  for (const [scenario, code, status] of [...cases(provider), ["internal", "internal_error"]]) {
    for (const command of commands) {
      const stdout = run(command, scenario);
      expect(stdout).toContain(expected(provider, code, status));
      unavailable(stdout, command, code, status);
      if (briefed(command)) {
        const parsed = JSON.parse(stdout); expect(parsed).toMatchObject({ ok: true, level: "standard" });
        record(stdout);
      }
      if (command[0] === "doctor" && command.includes("--json") && code === "key_refused") {
        doctorFailure(stdout);
      }
    }
  }
  for (const scenario of ["work_type", "verdict"]) {
    for (const command of commands.filter((line) => reading(line) && (!briefed(line) || scenario === "work_type"))) {
      const stdout = run(command, scenario);
      expect(stdout).toContain(expected(provider, "invalid_response"));
      unavailable(stdout, command, "invalid_response");
      if (briefed(command)) {
        record(stdout);
      }
    }
  }
  // A valid answer can still carry arbitrary text in unused fields and response metadata: none crosses the boundary.
  for (const command of commands) {
    const stdout = run(command, "valid");
    if (reading(command)) {
      expect(JSON.parse(stdout).fallback).toBeUndefined();
      expect(JSON.parse(stdout).unavailable).toEqual([]);
    }
    if (briefed(command)) {
      record(stdout);
    }
  }
  if (provider !== "ollama") {
    // Clear the test key saved above before testing absent credentials and an unreadable secrets file.
    writeFileSync(join(home, ".config/routr/env"), "");
    for (const command of commands.filter(([c]) => c !== "key")) { // key set is what writes the key
      const stdout = run(command, "valid", true);
      expect(stdout).toContain(expected(provider, "no_key"));
      unavailable(stdout, command, "no_key");
      if (command[0] === "doctor" && command.includes("--json")) doctorFailure(stdout);
    }
    rmSync(join(home, ".config/routr/env")); mkdirSync(join(home, ".config/routr/env"));
    for (const command of commands.filter(([c]) => c !== "key")) { // key set is what writes the key
      const stdout = run(command, "valid", true);
      // JSON output escapes a Windows path's backslashes; text output (doctor without --json) prints it as it is.
      const file = join(home, ".config/routr/env");
      expect(stdout).toContain("routr cannot read its secrets file"); expect(stdout.includes(file) || stdout.includes(JSON.stringify(file).slice(1, -1))).toBe(true);
      unavailable(stdout, command, "secrets_unreadable");
      if (command[0] === "doctor" && command.includes("--json")) doctorFailure(stdout, 0);
    }
  }
  expect([...covered].sort()).toEqual([...new Set([...cases(provider).map(([, code]) => code), "internal_error", ...(provider !== "ollama" ? ["no_key", "secrets_unreadable"] : [])])].sort());
  if (provider === "typesafe") {
    const stdout = run(["doctor"], "identity", false, { ROUTR_DECISION_MODEL: "jev-preview" });
    expect(stdout).toContain("jev-1.15.0, asked as jev-preview answers");
    expect(JSON.parse(run(["doctor", "--json"], "identity")).decision[0].measured).toBe(false);
    expect(JSON.parse(run(["dispatch", BRIEF_MARKER], "identity"))).toMatchObject({ decision_model: "jev-1.15.0", unmeasured: true });
  }
  if (provider === "ollama") {
    const r = JSON.parse(run(["doctor", "--json"], "digest")); expect(r.decision[0].note).toBeNull();
    // --yes setup checks local readiness, including /api/version; no key or harness is needed.
    const stdout = run(["setup", "--yes", "--decision", "ollama:clef-flash:9b-q8_0", "--json"], "version");
    expect(stdout).not.toContain("Ollama 0.40.0");
  }
}, 90000); // dozens of CLI runs beside other files: a Windows CI runner starts processes slowly

for (const provider of providers) test(`${provider}: declared choices, numbers and probability keys/values are enforced before use`, async () => {
  const config = { decision: { provider } }, fetchValid = replyFetch(provider, "valid");
  const modify = (change) => async (url, init) => {
    const j = await (await fetchValid(url, init)).json(), result = provider === "cloudflare" ? j.result : j;
    if (provider === "openai") {
      const answers = Object.fromEntries(result.answers.map((a) => [a.name, a.type === "predicate" ? { ...a, noul: a.probability } : a]));
      change(answers);
      result.answers = Object.entries(answers).map(([name, a]) => a?.type === "predicate" ? { ...a, name, probability: a.noul }
        : a && { ...a, name, probabilities: Array.isArray(a.probabilities) ? a.probabilities : Object.entries(a.probabilities).map(([value, probability]) => ({ value, probability })) });
    } else change(result.answers);
    return Response.json(j);
  };
  const mutations = [
    (a) => { a.work_type.choice = BRIEF_MARKER; }, (a) => { a.verdict.choice = KEY_MARKER; },
    (a) => { a.states_verification.noul = -0.1; }, (a) => { a.states_verification.noul = 1.1; },
    (a) => { a.states_verification.noul = KEY_MARKER; }, (a) => { a.work_type.confidence = null; },
    (a) => { a.work_type.confidence = 1.1; }, (a) => { a.work_type.probabilities = { implement: -0.1 }; },
    (a) => { a.work_type.probabilities = { implement: KEY_MARKER }; }, (a) => { a.work_type.probabilities = { [BRIEF_MARKER]: 1 }; },
    (a) => { a.work_type.probabilities = []; }, (a) => { a.verdict.choice = { text: KEY_MARKER }; },
    (a) => { a.verdict.type = KEY_MARKER; }, (a) => { a.verdict = null; },
  ];
  for (const change of mutations) await expect(ask({}, checkQuestions, { config, env: credentials, fetchFn: modify(change) })).rejects.toMatchObject({ code: "invalid_response", provider });
  for (const value of [-1, 3, null, KEY_MARKER]) await expect(ask({}, questions, { config, env: credentials, fetchFn: modify((a) => { a.level.score = value; }) })).rejects.toMatchObject({ code: "invalid_response" });
  for (const probabilities of [{ 0: 1.1 }, { 3: 1 }, { [BRIEF_MARKER]: 1 }]) await expect(ask({}, questions, { config, env: credentials, fetchFn: modify((a) => { a.level.probabilities = probabilities; }) })).rejects.toMatchObject({ code: "invalid_response" });
  const valid = await ask({}, questions, { config, env: credentials, fetchFn: fetchValid });
  clean(valid); expect(valid.model).toBe(decisionTarget(config, {}).model); expect(valid.usage).toEqual({ input_tokens: 10 });
});

test("model identities resolve aliases and expose pin mismatches only through each provider's validator", async () => {
  for (const provider of providers) {
    const config = { decision: { provider } }, target = decisionTarget(config, {});
    const identities = provider === "typesafe" ? ["jev-1.16.0", "jev-1.15.0"] : Object.keys(PROVIDERS[provider].models);
    for (const requested of provider === "typesafe" ? ["jev-preview", target.model] : [target.model]) {
      for (const identity of [...identities, `${BRIEF_MARKER} ${KEY_MARKER}`, null, 7, {}, "constructor", "jev-preview", "jev-1.16.0 evil"]) {
        const fetchFn = async (url, init) => {
          const j = await (await replyFetch(provider, "valid")(url, init)).json(), result = provider === "cloudflare" ? j.result : j;
          result.model = identity; return Response.json(j);
        };
        const r = await ask({}, questions, { target: { ...target, model: requested }, env: credentials, fetchFn });
        expect(r.model).toBe(identities.includes(identity) ? identity : requested); clean(r);
      }
    }
  }
});

test("missing secrets name routr's own secret and variable; unreadable files are distinct and never send a request", async () => {
  const dir = scratch("unreadable-secrets"), file = join(dir, "env"); mkdirSync(file);
  for (const provider of ["typesafe", "cloudflare", "openai"]) {
    const config = { decision: { provider } };
    for (const secret of PROVIDERS[provider].secrets) {
      const env = { ...credentials }; delete env[secret.name];
      const missing = new DecisionError(decisionTarget(config, {}), "no_key", undefined, { secret: secret.name });
      expect(() => secretsFor(provider, { env, file: join(dir, "absent") })).toThrow(missing.message);
      expect(missing.message).toContain(secret.label); expect(missing.message).toContain(secret.name);
      let sent = false;
      try { await ask({}, questions, { config, env, file, fetchFn: async () => { sent = true; } }); throw new Error("unexpected success"); }
      catch (e) {
        expect(e).toBeInstanceOf(DecisionError); expect(e.code).toBe("secrets_unreadable");
        expect(e.message).toContain(file); expect(e.message).toContain(secret.name); clean(e.message);
      }
      expect(sent).toBe(false);
    }
    expect(secretsFor(provider, { env: credentials, file })).toMatchObject(Object.fromEntries(PROVIDERS[provider].secrets.map((s) => [s.name, credentials[s.name]])));
  }
});

test("a request routr cannot build is an internal error, not a failed network call or provider reply", async () => {
  for (const provider of providers) {
    let sent = false;
    const config = { decision: { provider } }, original = PROVIDERS[provider].request;
    try {
      PROVIDERS[provider].request = () => { throw new Error(`${BRIEF_MARKER} ${KEY_MARKER}`); };
      await expect(ask({}, questions, { config, env: credentials, fetchFn: async () => { sent = true; } })).rejects.toMatchObject({ provider, code: "internal_error", message: expected(provider, "internal_error") });
      expect(sent).toBe(false);
    } finally { PROVIDERS[provider].request = original; }
    const state = {}; state.self = state;
    await expect(ask(state, questions, { config, env: credentials, fetchFn: async () => { sent = true; } })).rejects.toMatchObject({ code: "internal_error" });
    expect(sent).toBe(false);
  }
});

test("failures inside advise and readReport use the same fixed internal sentence without exposing exception text", async () => {
  const config = cfg(), internal = "routr: an internal error stopped the decision check. Run routr doctor; if it persists, report it to routr.";
  const fail = () => { throw new Error(`${BRIEF_MARKER} ${KEY_MARKER}`); };
  expect(failureMessage(new Error(KEY_MARKER), config)).toBe(internal);
  for (const mode of ["dispatch", "subagent"]) {
    const r = await adviseCommand(mode, BRIEF_MARKER, { config }, {}, { askFn: async () => ({ answers: { get level() { return fail(); } } }), read: async () => [] });
    expect(r.unavailable[0].why).toBe(internal); expect(r.notes).toEqual([]); clean(r);
  }
  const dir = scratch("internal-report"), brief = join(dir, "brief"), report = join(dir, "report");
  writeFileSync(brief, BRIEF_MARKER); writeFileSync(report, "Complete report. ".repeat(20));
  const r = await checkCommand({ brief, report }, { config, askFn: async () => ({ answers: { get work_type() { return fail(); } } }) });
  expect(r).toMatchObject({ ok: false, unavailable: [{ part: "decision model", code: "internal_error", why: internal }] }); expect(r.next[0].why).toContain("Judge the report yourself"); clean(r);
});

test("Ollama accepts only declared version and digest formats, keeping unknown metadata out of readiness and doctor notes", async () => {
  const P = PROVIDERS.ollama, model = "clef-flash:9b-q8_0", profile = P.models[model];
  for (const version of [undefined, null, 7, {}, "0.40", "0.40.0 extra", `0.40.0 ${BRIEF_MARKER} ${KEY_MARKER}`, "0.40.0\n" + KEY_MARKER, "0.40.3", "0.0.0", "0.41.0-rc1"]) {
    const fetchFn = async (url) => Response.json(url.endsWith("/api/version") ? { version } : { models: [{ name: model, digest: "a".repeat(64) }] });
    expect(await ollamaTooOld({}, fetchFn)).toBeNull(); expect(await P.ready(model, {}, fetchFn)).toBeNull();
  }
  for (const version of ["0.40.0", "0.40.1-rc1"]) {
    const message = await ollamaTooOld({}, async () => Response.json({ version }));
    expect(message).toContain(`Ollama ${version} is running`); expect(message).toContain("update Ollama"); clean(message);
  }
  for (const digest of [undefined, null, 7, {}, "abcdef", "ABCDEF012345", `a123456789ab${BRIEF_MARKER} ${KEY_MARKER}`, "a123456789ab extra", profile.digest]) {
    expect(await P.check(model, profile, {}, async () => Response.json({ models: [{ name: model, digest }] }))).toBeNull();
  }
  const note = await P.check(model, profile, {}, async () => Response.json({ models: [{ name: model, digest: "a".repeat(64) }] }));
  expect(note).toContain("here is build aaaaaaaaaaaa"); expect(note).toContain(`not ${profile.digest}`); clean(note);
  const fetchFn = async () => { throw new Error(`${BRIEF_MARKER} ${KEY_MARKER}`); };
  await expect(ask({}, questions, { config: { decision: { provider: "ollama" } }, env: { OLLAMA_HOST: "127.0.0.1:11999" }, fetchFn })).rejects.toThrow("cannot be reached at http://127.0.0.1:11999");
});

test("HTTP families and Cloudflare's numeric allowance code give different actions without using messages", async () => {
  for (const provider of providers) {
    const config = { decision: { provider } };
    for (const [status, action] of [[400, "Check the decision model and provider settings before trying again."], [429, "Check the provider's limits and try again after they reset."], [500, "Try again later."]]) {
      await expect(ask({}, questions, { config, env: credentials, deadlineMs: 20, fetchFn: replyFetch(provider, `http${status}`) })).rejects.toThrow(action);
    }
  }
  const message = "Cloudflare Workers AI: the daily free allowance is used up. Wait for the daily reset or enable the Workers Paid plan in Cloudflare.";
  for (const scenario of ["allowance", "allowance200"]) {
    let sent = 0;
    await expect(ask({}, questions, { config: { decision: { provider: "cloudflare" } }, env: credentials, fetchFn: (...args) => { sent++; return replyFetch("cloudflare", scenario)(...args); } })).rejects.toMatchObject({ code: "daily_allowance", message });
    expect(sent).toBe(1);
  }
  // Authentication status wins even if the body also happens to match another fixed provider diagnostic.
  for (const provider of providers) for (const status of [401, 403]) {
    await expect(ask({}, questions, { config: { decision: { provider } }, env: credentials,
      fetchFn: async () => Response.json({ success: false, errors: [{ code: 3036, message: `${BRIEF_MARKER} ${KEY_MARKER}` }], error: "does not support decision" }, { status }),
    })).rejects.toMatchObject({ code: "key_refused" });
  }
});

for (const provider of ["typesafe", "cloudflare", "openai"]) test(`${provider}: setup's real key step displays classified failures without markers`, () => {
  const home = scratch("setup-provider-key"), folder = join(home, ".config/routr"); mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "config.json"), JSON.stringify({ decision: { provider }, subscriptions: {}, telemetry: false, auto_update: false }));
  const scenarios = ["http500", "http401", "json", "network", "timeout", ...(provider === "cloudflare" ? ["envelope", "allowance"] : [])];
  for (const scenario of scenarios) {
    const code = cases(provider).find(([s]) => s === scenario);
    const result = Bun.spawnSync([process.execPath, "--preload", join(import.meta.dir, "../fixtures/provider-fetch.mjs"), join(import.meta.dir, "../fixtures/provider-setup.mjs")], {
      env: cliEnv(home, { PATH: home, ...credentials, ROUTR_TEST_PROVIDER: provider, ROUTR_TEST_REPLY: scenario }),
      stdin: Buffer.from(provider === "cloudflare" ? `${KEY_MARKER}\n${credentials.CLOUDFLARE_ACCOUNT_ID}\n` : `${KEY_MARKER}\n`),
    });
    expect(result.exitCode).toBe(0); const stdout = result.stdout.toString(); clean(stdout); clean(result.stderr.toString());
    expect(stdout).toContain(expected(provider, code[1], code[2]));
    const r = JSON.parse(stdout); expect(r.result.ok).toBe(true); expect(r.result.did.join(" ")).toContain(`saved the ${PROVIDERS[provider].label} key`);
  }
}, 30000);

test("check names a missing or unreadable input file through the CLI and still exits 0", () => {
  const home = scratch("check-inputs"), brief = join(home, "brief"), report = join(home, "report"), unreadable = join(home, "directory");
  writeFileSync(brief, BRIEF_MARKER); writeFileSync(report, KEY_MARKER); mkdirSync(unreadable);
  for (const flag of ["brief", "report"]) for (const path of [join(home, "missing"), unreadable]) {
    const result = Bun.spawnSync([process.execPath, "--preload", join(import.meta.dir, "../fixtures/provider-fetch.mjs"), SCRIPT,
      "check", "--brief", flag === "brief" ? path : brief, "--report", flag === "report" ? path : report], {
      env: cliEnv(home, { PATH: home, ...credentials, ROUTR_TEST_PROVIDER: "typesafe", ROUTR_TEST_REPLY: "valid" }), stdin: "ignore",
    });
    expect(result.exitCode).toBe(0); expect(result.stderr.toString()).toBe(""); clean(result.stdout.toString());
    expect(JSON.parse(result.stdout.toString())).toMatchObject({ ok: false, unavailable: [{ part: flag, code: "unreadable", why: `The ${flag} file could not be read. Provide a file that exists and is readable.` }], headline: `routr: no reading (${flag} unavailable: unreadable); judge the report yourself` });
  }
});

test("measurement and profile follow the answering identity, including aliases and pin mismatches", async () => {
  const cases = [
    ["typesafe", "jev-1.16.0", "jev-1.16.1", false, "jev-1.16.0"],
    ["typesafe", "jev-1.16.0", "jev-1.16.0", true, "jev-1.16.0"],
    ["typesafe", "jev-preview", "jev-1.16.0", true, "jev-1.16.0"],
    ["typesafe", "jev-preview", "jev-1.16.1", false, "jev-1.16.0"],
    // A version routr no longer offers is read like any unmeasured one: the pin's profile, and not measured.
    ["typesafe", "jev-1.13.0", "jev-1.13.0", false, "jev-1.16.0"],
    ["typesafe", "jev-1.14.0", "jev-1.14.0", false, "jev-1.16.0"],
    ["typesafe", "jev-9.0.0", "jev-9.0.0", false, "jev-1.16.0"],
    ["cloudflare", "clef", "clef-flash", true, "clef-flash"],
    ["cloudflare", "clef-flash", "clef", true, "clef"],
    ["ollama", "clef-flash:9b-q8_0", "clef-flash:9b-mxfp8", true, "clef-flash:9b-mxfp8"],
    ["ollama", "clef-flash:9b-mxfp8", "clef-flash:9b-q8_0", true, "clef-flash:9b-q8_0"],
  ];
  for (const [provider, requested, model, measured, profile] of cases) {
    const fetchFn = async (url, init) => {
      const raw = await (await replyFetch(provider, "valid")(url, init)).json(), result = provider === "cloudflare" ? raw.result : raw;
      result.model = model; return Response.json(raw);
    };
    const r = await ask({}, questions, { config: { decision: { provider } }, env: { ...credentials, ROUTR_DECISION_MODEL: requested }, fetchFn });
    expect(r).toMatchObject({ model, measured }); expect(r.profile).toBe(PROVIDERS[provider].models[profile]); clean(r);
  }
});
