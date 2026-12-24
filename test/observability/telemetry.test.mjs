// telemetry.ts: what is shared, when, and that nothing leaks
import * as settings from "../../src/setup/config.ts";
import { expect, spyOn, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";

import { COMMANDS } from "../../src/cli/command-table.ts";
import { closeEntry, judgeEntry, launchEntry } from "../../src/ledger/ledger.ts";
import { cliEnv, row, scratch, SCRIPT } from "../helpers.mjs";
import { questionSet, VERDICTS, CHECK_RESULTS } from "../../src/observability/shaped.ts";

function enabledConfig(ledger) {
  const path = join(dirname(ledger), "sender.json");
  writeFileSync(path, JSON.stringify({ telemetry: true }));
  return path;
}

test("historical subagent labels yield only fixed model ids, never annotations or trailing tasks", async () => {
  const { telemetryRows } = await import("../../src/observability/telemetry.ts");
  const { subagentLabels } = JSON.parse(readFileSync(join(import.meta.dir, "../fixtures/seen-values.json"), "utf8"));
  const project = (model) => telemetryRows([row({ subagents: [{ advised: "basic", model }] })], "fixture")[0];
  for (const [label, expected] of Object.entries(subagentLabels)) {
    expect(project(label).subagents).toEqual([{ advised: "basic", model: expected }]);
    expect(project(label + " PRIVATE").subagents[0].model).toBe("other");
  }
  for (const prefix of ["GPT-6 Sol/high", "gpt-6-sol → high"]) {
    const r = project(prefix + "; PRIVATE → standard → gpt-6-sol");
    expect(r.subagents[0].model).toBe("gpt-6-sol");
    expect(JSON.stringify(r)).not.toContain("PRIVATE");
  }
  for (const value of ["PRIVATE/high", "PRIVATE high", "sonnet/private", "sonnet/high; private", "sonnet/high; private → basic → haiku", "inherited Claude", "gpt-6-sol, high private", ["sonnet/high"]])
    expect(project(value).subagents[0].model).toBe("other");
  const [r] = telemetryRows([row({ chose: { model: "sonnet/high" }, outcome: { verdict: "pass", check: "none" } })], "fixture");
  expect(r.chose.model).toBe("other");
  expect(r.outcome).toMatchObject({ verdict: "pass", check: "none" });
});

test("the telemetry smoke check still fails for unknown labels without printing rejected text", () => {
  const home = scratch("telemetry-smoke"), dir = join(home, ".local/share/routr");
  mkdirSync(dir, { recursive: true });
  const entry = row({ subagents: [{ model: "PRIVATE high", advised: "standard" }] });
  writeFileSync(join(dir, "ledger.jsonl"), JSON.stringify(entry) + "\n");
  const run = Bun.spawnSync([process.execPath, "--no-env-file", join(import.meta.dir, "../../scripts/smoke-telemetry.mjs")], { env: cliEnv(home, { ROUTR_HOME: home }) });
  expect(run.exitCode).toBe(1);
  expect(run.stdout.toString()).toContain("subagents.0.model: 1");
  expect(run.stdout.toString() + run.stderr.toString()).not.toContain("PRIVATE");
});

test("legacy share and sender bytes match v3 exactly, including both versions of a revised legacy run", async () => {
  const home = scratch("legacy-share-bytes"), ledger = join(home, "ledger.jsonl"), file = join(home, "share.jsonl");
  const run_id = randomUUID(), old = row({ run_id, jev_model: "jev-1.13.0" });
  const revised = { ...old, ts: "2026-09-22T12:00:00.000Z", outcome: { verdict: "partial", check: "fail", attempts: 3, seconds: 75 } };
  writeFileSync(ledger, [old, revised].map((e) => JSON.stringify(e)).join("\n") + "\n");
  writeFileSync(join(home, "telemetry.json"), JSON.stringify({ install_id: "fixture", opted_in_at: "2026-09-01T00:00:00.000Z" }));
  const known = '{"v":3,"day":"2026-09-21","mode":"dispatch","question_set":"r4","provider":"typesafe","decision_model":"jev-1.13.0","brief_chars":300,"advised":{"level":"standard","sure":true,"between":null,"work_type":"research","high_risk":false,"fallback":false,"facts":{"approach_open":0.9}},"chose":{"subscription":"codex","model":"big-model","effort":"medium","level":"standard"},"outcome":{"verdict":"done","check":"pass","attempts":1,"seconds":60},"subagents":[{"advised":"basic","model":"small-model"}]}';
  const first = '{"row_key":"698b45eadac7149080c7e434866fd146",' + known.slice(1);
  const second = '{"row_key":"bc7eaed5baf6f5a097af7b9bd830a502",' + known.slice(1).replace("2026-09-21", "2026-09-22")
    .replace('"verdict":"done","check":"pass","attempts":1,"seconds":60', '"verdict":"partial","check":"fail","attempts":3,"seconds":75');
  const cli = Bun.spawnSync([process.execPath, SCRIPT, "share", "--ledger", ledger, "--out", file], { env: cliEnv(home) });
  expect(cli.exitCode).toBe(0);
  expect(readFileSync(file, "utf8")).toBe(`${first}\n${second}\n`);
  const { sendRows } = await import("../../src/observability/telemetry.ts"), bodies = [];
  const fetchFn = async (_url, { body }) => { bodies.push(body); return new Response("{}"); };
  expect(await sendRows({ ledger, configPath: enabledConfig(ledger), all: true, fetchFn })).toEqual({ ok: true, sent: 2 });
  expect(bodies[0]).toEndWith(`"rows":[${first},${second}]}`);
});

test("share and the sender omit unjudged launches and keep the latest judgement's attempts, seconds and date", async () => {
  const home = scratch("judged-share"), ledger = join(home, "ledger.jsonl"), file = join(home, "share.jsonl");
  const advice = { ...row(), level: "standard", sure: true, work_type: "research" }, at = Date.parse("2026-09-23T10:00:00.000Z");
  const start = () => launchEntry(advice, { launch_id: randomUUID(), subscription: "codex", model: "big-model", effort: "medium", at });
  const open = start(), closed = start(), done = start();
  const judge = (options, ts) => ({ ...judgeEntry(done, options), ts });
  const first = judge({ verdict: "partial", check: "fail", attempts: 1, seconds: 40 }, "2026-09-23T11:00:00.000Z");
  const revised = judge({ verdict: "done", check: "pass", attempts: 2, seconds: 75 }, "2026-09-24T10:00:00.000Z");
  const close = (r) => ({ ...closeEntry(r, { end: "stopped", ended_at: at + 10000 }), ts: "2026-09-25T10:00:00.000Z" });
  const write = (rows) => writeFileSync(ledger, rows.map((e) => JSON.stringify(e)).join("\n") + "\n");
  writeFileSync(join(home, "telemetry.json"), JSON.stringify({ install_id: "fixture", opted_in_at: "2026-09-01T00:00:00.000Z" }));
  const share = () => Bun.spawnSync([process.execPath, SCRIPT, "share", "--ledger", ledger, "--out", file], { env: cliEnv(home) });
  const { pendingCount, sendRows } = await import("../../src/observability/telemetry.ts"), bodies = [];
  const fetchFn = async (_url, { body }) => { bodies.push(JSON.parse(body)); return new Response("{}"); };
  write([open, closed, close(closed)]);
  expect(share().stdout.toString()).toContain("nothing to share yet");
  expect(existsSync(file)).toBe(false);
  expect(await sendRows({ ledger, configPath: enabledConfig(ledger), all: true, fetchFn })).toEqual({ ok: true, sent: 0 });
  expect(bodies).toEqual([]);
  write([open, closed, close(closed), done, first, revised, close(revised), row()]);
  expect(share().exitCode).toBe(0);
  const rows = readFileSync(file, "utf8").trim().split("\n").map(JSON.parse);
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ day: "2026-09-24", outcome: { verdict: "done", check: "pass", attempts: 2, seconds: 75 } });
  expect(await sendRows({ ledger, configPath: enabledConfig(ledger), all: true, fetchFn })).toEqual({ ok: true, sent: 2 });
  expect(bodies[0].rows).toEqual(rows.toReversed());
  expect(pendingCount(ledger)).toBe(0);
});

test("shared question-set and outcome projections retain their published values", async () => {
  const { telemetryRows } = await import("../../src/observability/telemetry.ts");
  expect(questionSet("r5")).toBe("r5"); expect(questionSet("c1")).toBe("c1"); expect(questionSet("PRIVATE_MARKER")).toBe("other");
  for (const verdict of VERDICTS) for (const check of CHECK_RESULTS) {
    const out = telemetryRows([row({ outcome: { verdict, check } })], "fixture")[0];
    expect(out.outcome).toMatchObject({ verdict, check });
  }
});

test("telemetry status reads the last daily send and explains scheduling without writing", async () => {
  const home = scratch("telemetry-status"), env = cliEnv(home, { PATH: home, ROUTR_NO_UPDATE: "" });
  const cache = join(home, ".cache/routr"), log = join(cache, "telemetry.log"), stamp = join(cache, "update-check");
  const command = () => JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, "telemetry", "status"], { env }).stdout.toString());
  try {
    const empty = command();
    expect(empty.last_send).toBeNull();
    expect(empty.daily_send).toEqual({ can_run: false, why_not: "running from source: the daily job never runs here; use routr telemetry send" });
    expect(existsSync(cache)).toBe(false);
    mkdirSync(cache, { recursive: true });
    writeFileSync(log, JSON.stringify({ at: "2026-09-25T12:00:00.000Z", ok: true, sent: 3 }) + "\n");
    expect(command().last_send).toEqual({ at: "2026-09-25T12:00:00.000Z", ok: true, sent: 3, refused: null, error: null });
    writeFileSync(log, JSON.stringify({ at: "2026-09-26T12:00:00.000Z", ok: false, sent: 0, refused: 1, error: "endpoint answered 500" }) + "\n");
    expect(command().last_send).toEqual({ at: "2026-09-26T12:00:00.000Z", ok: false, sent: 0, refused: 1, error: "endpoint answered 500" });
    writeFileSync(log, "broken");
    expect(command().last_send).toBeNull();
    const state = join(home, ".local/share/routr/telemetry.json");
    mkdirSync(join(home, ".local/share/routr"), { recursive: true });
    writeFileSync(state, JSON.stringify({ opted_in_at: "2026-09-24T00:00:00.000Z" }));
    writeFileSync(stamp, "\n");
    const checked = new Date("2026-09-25T12:00:00.000Z");
    utimesSync(stamp, checked, checked);
    // The daily job's own view, as a release binary sees it (standalone), with a clock the test sets.
    const yes = { telemetry: true, auto_update: false };
    const daily = (config, switches = {}, now = Date.parse("2026-09-25T20:00:00.000Z")) => JSON.parse(Bun.spawnSync([process.execPath, "-e",
      `import { dailyTelemetrySend } from './src/observability/telemetry.ts'; console.log(JSON.stringify(dailyTelemetrySend(${JSON.stringify(config)}, process.env, true, ${now})))`],
    { env: { ...env, ...switches } }).stdout.toString());
    writeFileSync(state, JSON.stringify({ opted_in_at: "2026-09-24T00:00:00.000Z" }));
    // Opted in, auto-update off: the job still runs for the send. ROUTR_NO_UPDATE stops updates, never a send.
    writeFileSync(log, JSON.stringify({ at: "2026-09-25T12:00:02.000Z", ok: true, sent: 3 }) + "\n");
    expect(daily(yes)).toMatchObject({ can_run: true, problem: null, running: false, last_run: "2026-09-25T12:00:00.000Z", next_run: "2026-09-26T12:00:00.000Z" });
    expect(daily(yes).started_by).toContain("dispatch");
    expect(daily(yes, { ROUTR_NO_UPDATE: "1" })).toMatchObject({ can_run: true, why_not: null });
    expect(daily(yes, {}, Date.parse("2026-09-27T00:00:00.000Z")).next_run).toBe("now");
    expect(daily({ telemetry: false }).why_not).toContain("telemetry off");
    // A run that stamped and then logged no send: said, unless the lock's owner is alive (a run in progress).
    writeFileSync(log, JSON.stringify({ at: "2026-09-24T12:00:00.000Z", ok: true, sent: 3 }) + "\n");
    expect(daily(yes).problem).toContain("recorded no send");
    writeFileSync(join(cache, "update.lock"), String(process.pid));
    expect(daily(yes)).toMatchObject({ running: true, problem: null });
    rmSync(join(cache, "update.lock"));
    // A stamp from before the yes (an update-only run) is not a lost send.
    writeFileSync(state, JSON.stringify({ opted_in_at: "2026-09-25T13:00:00.000Z" }));
    expect(daily(yes).problem).toBeNull();
  } finally { rmSync(home, { recursive: true, force: true }); }
});
test("shared rows carry what tuning needs and nothing that identifies the user or the work", async () => {
  const { shareRows } = await import("../../src/ledger/ledger.ts");
  const text = JSON.stringify(shareRows([row()]));
  for (const secret of ["abc12345", "deadbeefcafe", "billing", "acme", "10:11", "big-model", "small-model", "usable"]) expect(text).not.toContain(secret);
  const [r] = shareRows([row()]);
  expect(r).toMatchObject({ v: 2, day: "2026-09-21", advised: { level: "standard", facts: { approach_open: 0.9 } }, chose: { subscription: "codex", level: "standard" }, outcome: { attempts: 1 }, subagents: [{ advised: "basic" }] });
  expect(JSON.stringify(shareRows([row()], { withModels: true }))).toContain("big-model");
});

test("the decision model that answered, and its provider, travel from the advice into the ledger and the shared rows", async () => {
  const { toEntry, shareRows } = await import("../../src/ledger/ledger.ts");
  const e = toEntry({ id: "x", level: "basic", sure: true, facts: {}, question_set: "r5", provider: "cloudflare", decision_model: "clef" }, { verdict: "done", check: "pass" });
  expect(e).toMatchObject({ provider: "cloudflare", decision_model: "clef" });
  expect(shareRows([e])[0]).toMatchObject({ provider: "cloudflare", decision_model: "clef" }); // routr's instrument, not the user's: it identifies nothing
  const down = toEntry({ id: "y", level: "basic", sure: false, facts: {}, fallback: true, provider: "ollama" }, {});
  expect(down).toMatchObject({ provider: "ollama", decision_model: null });       // fallback: the model never answered, and which one was down is kept
  expect(shareRows([row({ jev_model: "jev-1.13.0" })])[0]).toMatchObject({ provider: "typesafe", decision_model: "jev-1.13.0" }); // a row from before providers
  expect(shareRows([row()])[0]).toMatchObject({ provider: null, decision_model: null }); // rows written before either field existed
});

test("telemetry rows carry what tuning needs, never text or anything that points back at the user's work", async () => {
  const { telemetryRows } = await import("../../src/observability/telemetry.ts");
  const [r] = telemetryRows([row({ jev_model: "jev-1.13.0" })], "install-a");
  const text = JSON.stringify(r);
  for (const secret of ["abc12345", "deadbeefcafe", "billing", "acme", "10:11", "usable", "count files"]) expect(text).not.toContain(secret);
  expect(r).toMatchObject({ v: 3, day: "2026-09-21", provider: "typesafe", decision_model: "jev-1.13.0", chose: { model: "big-model" }, outcome: { seconds: 60 }, subagents: [{ advised: "basic", model: "small-model" }] });
  // Anything typed by hand is cut to a known value or a short name before it can leave the machine.
  const [h] = telemetryRows([row({ chose: { subscription: "codex", model: "sonnet, since the acme repo's Stripe key handling is subtle", effort: "high", level: "extreme" },
    outcome: { verdict: "done: fixed the acme migration", check: "pass", attempts: 1 }, subagents: [{ subtask: "x", advised: "strong", model: "sonnet because billing is hard" , effort: "low" }] })], "install-a");
  expect(h.chose).toEqual({ subscription: "codex", model: "other", effort: "high", level: "other" });
  expect(h.outcome.verdict).toBe("other");
  expect(h.subagents).toEqual([{ advised: "strong", model: "other" }]);
  expect(JSON.stringify(h)).not.toMatch(/acme|billing|Stripe/);
  expect(telemetryRows([5, null, { ts: "x" }, row()], "install-a")).toHaveLength(1);                   // A line that is not a row is skipped No shape admits a path, URL, email, token, or a project name where only a known value belongs.
  const [p] = telemetryRows([row({ question_set: "https://acme.internal/q", jev_model: "chris@acme.com",
    advised: { level: "standard", sure: true, work_type: "fix-the-acme-payments-webhook", facts: { approach_open: 0.9, acme_payments_secret_project: 0.5 } },
    chose: { subscription: "acme-corp-enterprise", model: "/Users/chris/Repos/acme-secret", effort: "ghp_16C7e42F292c6912E7710c838347Ae178B4a", level: "standard" },
    subagents: [{ advised: "strong", model: "/Users/chris/acme-payments/src/billing.ts" }, { advised: "basic", model: "sk-proj-AbCdEfGhIjKlMnOpQrStUv" }] })], "install-a");
  expect(JSON.stringify(p)).not.toMatch(/acme|Users|ghp_|sk-proj|@|https/);
  expect(p.advised.facts).toEqual({ approach_open: 0.9 });
  // A decision model is one routr offers, or a Jev version; a provider is one of routr's. Anything else is "other".
  const [m] = telemetryRows([row({ provider: "acme-ai-gateway", decision_model: "/Users/chris/models/acme-finetune.gguf" })], "i");
  expect(m).toMatchObject({ provider: "other", decision_model: "other" });
  for (const [provider, model] of [["cloudflare", "clef"], ["cloudflare", "clef-flash"], ["typesafe", "jev-1.16.0"]])
    expect(telemetryRows([row({ provider, decision_model: model })], "i")[0]).toMatchObject({ provider, decision_model: model });
  for (const m of ["gpt-5.6-terra", "claude-opus-5-5[1m]", "cursor-grok-4.6-high", "gemini-3.8-flash-medium", "opus"])
    expect(telemetryRows([row({ chose: { subscription: "codex", model: m, effort: "xhigh", level: "strong" } })], "i")[0].chose).toEqual({ subscription: "codex", model: m, effort: "xhigh", level: "strong" });
  expect(telemetryRows([row({ chose: { subscription: "agy", model: "x", effort: "default", level: "basic" } })], "i")[0].chose.effort).toBe("default"); // seen in a real row
  expect(r.row_key).toMatch(/^[0-9a-f]{32}$/);
  expect(telemetryRows([row({ jev_model: "jev-1.13.0" })], "install-a")[0].row_key).toBe(r.row_key); // resending is harmless
  expect(telemetryRows([row()], "install-b")[0].row_key).not.toBe(r.row_key);                         // and unlinkable across installs
  // The endpoint refuses any string longer than 80 characters: a row must never need one.
  const long = []; JSON.stringify(r, (k, v) => { if (typeof v === "string" && v.length > 80) long.push(k); return v; });
  expect(long).toEqual([]);
});

test("telemetry is off unless the person turns it on, and the usual switches keep it off", async () => {
  const { telemetryStatus, setTelemetry } = await import("../../src/observability/telemetry.ts");
  const yes = { opted_in_at: "2026-09-24T00:00:00.000Z" };
  expect(telemetryStatus({}, {}, {}).on).toBe(false);                               // the default: nothing is shared
  expect(telemetryStatus({ telemetry: "yes" }, {}, yes).on).toBe(false);            // only a real true turns it on
  expect(telemetryStatus({ telemetry: true }, {}, yes).on).toBe(true);
  expect(telemetryStatus({ telemetry: true }, {}, {}).why_off).toContain("before sharing became opt-in"); // 0.1.21's default yes is not a yes
  expect(telemetryStatus({ telemetry: true }, { DO_NOT_TRACK: "1" }, yes).why_off).toBe("DO_NOT_TRACK is set");
  expect(telemetryStatus({ telemetry: true }, { DO_NOT_TRACK: "0" }, yes).on).toBe(true);
  expect(telemetryStatus({ telemetry: true }, { ROUTR_TELEMETRY: "off" }, yes).on).toBe(false);
  expect(telemetryStatus({ telemetry: true }, { CI: "true" }, yes).why_off).toBe("running in CI");
  const { loadConfig } = await import("../../src/setup/config.ts");
  const dir = scratch("tel"), ledger = join(dir, "ledger.jsonl");
  try {
    writeFileSync(join(dir, "c.json"), JSON.stringify({ prefer: { review: "standard" } }));
    expect(loadConfig(join(dir, "c.json")).config.telemetry).toBe(false);
    expect(loadConfig(join(dir, "missing.json")).config.telemetry).toBe(false);
    // Turning it on records the yes and starts the mark at that moment, so nothing from before (or from a stretch with
    // it off) is ever sent by the daily job.
    writeFileSync(join(dir, "telemetry.json"), JSON.stringify({ install_id: "i", started: "2026-01-01T00:00:00.000Z", sent_through: "2026-01-02T00:00:00.000Z" }));
    expect(setTelemetry(true, join(dir, "c.json"), { ledger, now: "2026-07-01T00:00:00.000Z" }).ok).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, "c.json"), "utf8"))).toEqual({ prefer: { review: "standard" }, telemetry: true }); // the rest is kept
    expect(JSON.parse(readFileSync(join(dir, "telemetry.json"), "utf8"))).toEqual({ install_id: "i", settings_id: expect.any(String), consent_id: expect.any(String), opted_in_at: "2026-07-01T00:00:00.000Z", started: "2026-07-01T00:00:00.000Z", sent_through: "2026-07-01T00:00:00.000Z" });
    expect(loadConfig(join(dir, "c.json")).config.telemetry).toBe(true);
    setTelemetry(false, join(dir, "c.json"), { ledger });
    expect(JSON.parse(readFileSync(join(dir, "telemetry.json"), "utf8")).opted_in_at).toBeNull();
    // A hand edit to false, seen by the daily job, withdraws the yes too.
    const { forgetConsentUnlessOn } = await import("../../src/observability/telemetry.ts");
    setTelemetry(true, join(dir, "c.json"), { ledger });
    forgetConsentUnlessOn({ telemetry: false }, ledger);
    expect(JSON.parse(readFileSync(join(dir, "telemetry.json"), "utf8")).opted_in_at).toBeNull();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("telemetry sends only rows it has not sent, and moves on only after the endpoint accepts them", async () => {
  const dir = scratch("send");
  try {
    const ledger = join(dir, "ledger.jsonl");
    writeFileSync(ledger, [row({ ts: "2026-09-21T10:00:00.000Z" }), row({ ts: "2026-09-22T10:00:00.000Z" })].map((r) => JSON.stringify(r)).join("\n") + "\n");
    const { sendRows } = await import("../../src/observability/telemetry.ts");
    const bodies = [];
    let status = 500;
    const fetchFn = async (_u, init) => { bodies.push(JSON.parse(init.body)); return new Response("{}", { status }); };
    // A direct call without recorded consent cannot send even with --all.
    expect((await sendRows({ ledger, configPath: enabledConfig(ledger), fetchFn, all: true })).ok).toBe(false);
    writeFileSync(join(dir, "telemetry.json"), JSON.stringify({ opted_in_at: "2026-09-23T00:00:00.000Z" }));
    expect(await sendRows({ ledger, configPath: enabledConfig(ledger), fetchFn, now: "2026-09-23T00:00:00.000Z" })).toEqual({ ok: true, sent: 0 });
    expect(bodies).toHaveLength(0);
    writeFileSync(join(dir, "telemetry.json"), JSON.stringify({ opted_in_at: "2026-09-01T00:00:00.000Z", started: "2026-09-01T00:00:00.000Z", sent_through: "2026-09-01T00:00:00.000Z" }));
    const failed = await sendRows({ ledger, configPath: enabledConfig(ledger), fetchFn });
    expect(failed.ok).toBe(false);
    status = 200;
    expect((await sendRows({ ledger, configPath: enabledConfig(ledger), fetchFn })).sent).toBe(2);   // the failed batch is sent again
    expect((await sendRows({ ledger, configPath: enabledConfig(ledger), fetchFn })).sent).toBe(0);   // and not a third time
    expect(bodies[1].rows.length).toBe(2);
    expect((await sendRows({ ledger, configPath: enabledConfig(ledger), fetchFn, all: true })).sent).toBe(2);                     // --all: everything, on request
    expect(bodies[1]).toMatchObject({ version: expect.any(String), os: `${process.platform}-${process.arch}` });
    expect(JSON.stringify(bodies)).not.toContain("private note");
    expect(JSON.parse(readFileSync(join(dir, "telemetry.json"), "utf8")).sent_through).toBe("2026-09-22T10:00:00.000Z"); // beside the ledger it read
    const { pendingCount } = await import("../../src/observability/telemetry.ts");
    expect(pendingCount(ledger)).toBe(0);
    writeFileSync(ledger, readFileSync(ledger, "utf8") + JSON.stringify(row({ ts: "2026-09-23T10:00:00.000Z" })) + "\n");
    expect(pendingCount(ledger)).toBe(1);                                                        // what share reports as waiting
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("feedback sends what the person wrote, and nothing when there is nothing to send", async () => {
  const { sendFeedback } = await import("../../src/observability/telemetry.ts");
  const dir = scratch("fb"), ledger = join(dir, "ledger.jsonl");
  const sent = [];
  const fetchFn = async (_u, init) => { sent.push(JSON.parse(init.body)); return new Response("{}", { status: 200 }); };
  expect((await sendFeedback("  ", { fetchFn, ledger })).ok).toBe(false);
  expect((await sendFeedback("x".repeat(4001), { fetchFn, ledger })).ok).toBe(false);
  expect((await sendFeedback("the grok usage read failed twice", { fetchFn, ledger })).ok).toBe(true);
  expect(sent).toHaveLength(1);
  expect(sent[0].text).toBe("the grok usage read failed twice");
});

test("each provider's decision model is pinned to an exact build, and ROUTR_DECISION_MODEL names another for the gate", async () => {
  const { decisionTarget, PROVIDERS } = await import("../../src/advice/providers.ts");
  expect(decisionTarget(null, {})).toMatchObject({ provider: "typesafe", model: "jev-1.16.0", measured: true });
  expect(Object.keys(PROVIDERS.typesafe.models).every((m) => /^jev-\d+\.\d+\.\d+$/.test(m))).toBe(true); // an exact version, never an alias that moves under the evidence
  expect(Object.keys(PROVIDERS.ollama.models).every((m) => /:/.test(m) && !/:latest$/.test(m))).toBe(true);    // an explicit tag: latest is a different build per platform
  for (const p of Object.values(PROVIDERS)) for (const prof of Object.values(p.models)) {
    expect(prof.sure_at).toBeGreaterThan(0); expect(prof.torn.right + prof.torn.low + prof.torn.high).toBe(prof.torn.of); // every offered model carries its measured profile
  }
  expect(decisionTarget({ decision: { provider: "cloudflare" } }, {})).toMatchObject({ provider: "cloudflare", model: "clef" });
  expect(decisionTarget({ decision: { provider: "cloudflare", model: "clef-flash" } }, {}).profile).toBe(PROVIDERS.cloudflare.models["clef-flash"]);
  expect(decisionTarget(null, { ROUTR_DECISION_MODEL: " jev-preview " })).toMatchObject({ provider: "typesafe", model: "jev-preview", measured: false, profile: PROVIDERS.typesafe.models["jev-1.16.0"] });
  expect(decisionTarget(null, { ROUTR_DECISION_MODEL: "cloudflare:clef-flash" })).toMatchObject({ provider: "cloudflare", model: "clef-flash", measured: true });
});

test("one client asks every provider: its endpoint, its key, its envelope, and confidence on TypeSafe's scale", async () => {
  const { ask, confidence } = await import("../../src/advice/systemone.ts");
  const dir = scratch("providers"), file = join(dir, "env");
  writeFileSync(file, "# routr\nTYPESAFE_API_KEY=ts_test_1234567890\nCLOUDFLARE_API_TOKEN=cf_test_1234567890\nCLOUDFLARE_ACCOUNT_ID=0123456789abcdef0123456789abcdef\n");
  const level = { type: "score", score: 0.92, probabilities: { 0: 0.08, 1: 0.92, 2: 0 }, confidence: 0.75 }; // entropy's reading of a 0.92/0.08 split
  const requested = { level: { type: "score", criteria: ["basic", "standard", "strong"] }, t: { type: "noul" } };
  const sent = [];
  const fetchFn = async (url, init) => {
    sent.push({ url, auth: init.headers.Authorization, body: JSON.parse(init.body) });
    const answer = { model: JSON.parse(init.body).model, answers: { level, t: { type: "noul", noul: 0.9 } }, usage: { input_tokens: 10 } };
    return Response.json(url.includes("cloudflare") ? { success: true, errors: [], messages: [], result: answer } : answer);
  };
  const jev = await ask({}, requested, { env: {}, file, fetchFn });
  expect(sent[0]).toMatchObject({ url: "https://api.typesafe.ai/v1/systemone", auth: "Bearer ts_test_1234567890", body: { model: "jev-1.16.0" } });
  expect(jev).toMatchObject({ provider: "typesafe", model: "jev-1.16.0" });
  expect(jev.answers.level.confidence).toBe(0.75);                                // TypeSafe's own confidence is kept as sent
  const cf = await ask({}, requested, { config: { decision: { provider: "cloudflare" } }, env: {}, file, fetchFn });
  expect(sent[1]).toMatchObject({ url: "https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/ai/run/@cf/cloudflare/clef", auth: "Bearer cf_test_1234567890", body: { model: "clef" } });
  expect(cf).toMatchObject({ provider: "cloudflare", model: "clef" });             // the envelope is unwrapped
  expect(cf.answers.level.confidence).toBeCloseTo(0.88, 2);                        // recomputed on TypeSafe's scale
  expect(cf.answers.level.provider_confidence).toBe(0.75);
  expect(cf.answers.t).toEqual({ type: "noul", noul: 0.9 });
  const env = { CLOUDFLARE_API_TOKEN: "cf_env_1234567890" };                      // an environment variable wins over the file
  await ask({}, requested, { config: { decision: { provider: "cloudflare" } }, env, file, fetchFn });
  expect(sent[2].auth).toBe("Bearer cf_env_1234567890");
  const local = await ask({}, requested, { config: { decision: { provider: "ollama" } }, env: { OLLAMA_HOST: "0.0.0.0:11500" }, file: join(dir, "none"), fetchFn });
  expect(sent[3].url).toBe("http://0.0.0.0:11500/v1/systemone");
  expect(sent[3].body).toMatchObject({ keep_alive: "15m" }); expect(sent[3].auth).toBeUndefined();
  expect(local.provider).toBe("ollama");
  // Cloudflare's errors, a missing key, and a model Ollama has not pulled each say what to do.
  const refuse = async () => Response.json({ success: false, errors: [{ code: 5006, message: "Bad input" }], result: {} });
  await expect(ask({}, requested, { config: { decision: { provider: "cloudflare" } }, env: {}, file, fetchFn: refuse })).rejects.toThrow("Cloudflare Workers AI: the provider returned a reply routr cannot read. Try again; if it persists, check the decision provider.");
  await expect(ask({}, requested, { config: { decision: { provider: "cloudflare" } }, env: {}, file: join(dir, "none"), fetchFn })).rejects.toThrow("routr key set cloudflare");
  const notPulled = async () => new Response('{"error":"model not found, try pulling it first"}', { status: 404 });
  await expect(ask({}, requested, { config: { decision: { provider: "ollama" } }, env: {}, fetchFn: notPulled })).rejects.toThrow("ollama pull");
  // Ollama 0.40.0 on Windows answered every Clef request this way (2026-10-11): say to update, not the raw error.
  const nanLogit = async () => new Response(JSON.stringify({ error: JSON.stringify({ error: { code: 500, message: "Clef: non-finite logit" } }) }), { status: 500 });
  await expect(ask({}, requested, { config: { decision: { provider: "ollama" } }, env: {}, fetchFn: nanLogit, deadlineMs: 2000 })).rejects.toThrow("update Ollama to 0.40.1 or later");
  const down = async () => { throw new TypeError("fetch failed"); };
  await expect(ask({}, requested, { config: { decision: { provider: "ollama" } }, env: {}, fetchFn: down })).rejects.toThrow("is not running");
  // The formulas, on the cases TypeSafe documents: an even split is 0, one certain option is 1.
  expect(confidence("choice", { a: 0.5, b: 0.5 })).toBe(0);
  expect(confidence("choice", { a: 1, b: 0, c: 0 })).toBe(1);
  expect(confidence("score", { 0: 0.5, 1: 0.5, 2: 0 })).toBeCloseTo(0.25, 5);
  expect(confidence("score", { 0: 1 / 3, 1: 1 / 3, 2: 1 / 3 })).toBe(0);
});

test("OpenAI's Decisions API is asked in its own shape and its answers read as System One's", async () => {
  const { ask } = await import("../../src/advice/systemone.ts");
  const state = { task: { brief: "Fix a typo in README.md" } }, sent = [];
  const requested = {
    t: { type: "noul", instructions: "T" }, b: { type: "noul", instructions: "B", criteria: { true: "yes", false: "no" } },
    level: { type: "score", instructions: "L", criteria: ["basic", "standard", "strong"] },
    kind: { type: "choice", instructions: "K", criteria: { docs: "prose", debug: "a fault" } },
  };
  const b = { type: "predicate", name: "b", probability: 0.1 };
  // As a real reply (2026-11-20): `score` is the expected level, `confidence` TypeSafe's reading of the split.
  const level = { type: "score", name: "level", score: 0.92, confidence: 0.88, probabilities: [{ value: 0, label: "0", probability: 0.08 }, { value: 1, label: "1", probability: 0.92 }, { value: 2, label: "2", probability: 0 }] };
  const kind = { type: "choice", name: "kind", choice: "docs", confidence: 0.8, probabilities: [{ value: "docs", probability: 0.9 }, { value: "debug", probability: 0.1 }] };
  const t = { type: "predicate", name: "t", probability: 0.9 };
  const reply = (yesNo, score = level) => ({ config: { decision: { provider: "openai" } }, env: { OPENAI_API_KEY: "oa_test_1234567890" }, fetchFn: async (url, init) => {
    sent.push({ url, auth: init.headers.Authorization, body: JSON.parse(init.body) });
    return Response.json({ model: "gpt-6-luna", answers: [t, yesNo, score, kind], usage: { input_tokens: 3400 } });
  } });
  const r = await ask(state, requested, reply(b));
  expect(sent[0]).toEqual({ url: "https://api.openai.com/v1/decisions", auth: "Bearer oa_test_1234567890", body: { model: "gpt-6-luna", input: JSON.stringify(state), questions: [
    { type: "predicate", name: "t", instructions: "T" },
    { type: "predicate", name: "b", instructions: "B\ntrue: yes\nfalse: no" },
    { type: "score", name: "level", instructions: "L", levels: [{ label: "0", description: "basic" }, { label: "1", description: "standard" }, { label: "2", description: "strong" }] },
    { type: "choice", name: "kind", instructions: "K", choices: [{ value: "docs", description: "prose" }, { value: "debug", description: "a fault" }] }] } });
  expect(r).toMatchObject({ provider: "openai", model: "gpt-6-luna", usage: { input_tokens: 3400 } });
  expect(r.answers.t).toEqual({ type: "noul", noul: 0.9 }); expect(r.answers.b).toEqual({ type: "noul", noul: 0.1 });
  // OpenAI's confidence is TypeSafe's definition, so it is kept as sent, like Jev's.
  expect(r.answers.level).toEqual({ type: "score", score: 0.92, probabilities: { 0: 0.08, 1: 0.92, 2: 0 }, confidence: 0.88 });
  expect(r.answers.kind).toEqual({ type: "choice", choice: "docs", probabilities: { docs: 0.9, debug: 0.1 }, confidence: 0.8 });
  expect((await ask(state, requested, reply(b, { ...level, probabilities: undefined }))).answers.level).toEqual({ type: "score", score: 0.92, confidence: 0.88 }); // a spread is optional, as for every provider
  await expect(ask(state, requested, reply({ type: "refusal", name: "b" }))).rejects.toThrow("OpenAI: the model declined to answer. If no backup decision model answered, add one with routr setup.");
  // Unreadable replies stop as invalid_response, even with a refusal in them: a repeated name or spread value (a later
  // entry would hide an earlier invalid one), a refusal beside a malformed entry, or a refusal of a question not asked.
  const answering = (answers, status = 200) => ({ config: { decision: { provider: "openai" } }, env: { OPENAI_API_KEY: "oa_test_1234567890" },
    fetchFn: async () => Response.json({ model: "gpt-6-luna", answers }, { status }) });
  const code = (opts) => ask(state, requested, opts).then(() => "answered", (e) => e.code);
  expect(await code(answering([t, b, level, kind, { ...level, score: 0.1 }]))).toBe("invalid_response");
  expect(await code(answering([t, { ...b, probability: 500 }, level, kind, b]))).toBe("invalid_response");
  expect(await code(answering([t, b, { ...level, probabilities: [...level.probabilities, { value: 0, label: "0", probability: 0.5 }] }, kind]))).toBe("invalid_response");
  expect(await code(answering([null, { type: "refusal", name: "t" }]))).toBe("invalid_response");
  expect(await code(answering([t, b, level, kind, { type: "refusal", name: "unasked" }]))).toBe("invalid_response");
  expect(await code(answering([{ type: "refusal", name: "t" }, b, level, kind]))).toBe("declined");
  // A refusal declines only once the rest of the reply is valid: beside an answer out of range, of an unknown type, with
  // a repeated spread value, or a spread value no string can stand for, it is unreadable.
  for (const bad of [{ ...level, score: 500 }, { ...level, type: "rating" },
    { ...level, probabilities: [...level.probabilities, { value: 2, label: "2", probability: 0 }] },
    { ...level, probabilities: [{ value: { toString: 0, valueOf: 0 }, probability: 1 }] }])
    expect(await code(answering([{ type: "refusal", name: "t" }, b, bad, kind]))).toBe("invalid_response");
  // A refusal-shaped HTTP error is still an HTTP error: retried on 429, then reported with its status.
  let now = 0, calls = 0;
  const limited = { ...answering([{ type: "refusal", name: "t" }], 429), fetchFn: async () => { calls++; return Response.json({ answers: [{ type: "refusal", name: "t" }] }, { status: 429 }); },
    clock: { now: () => now, sleep: async (ms) => { now += ms; } } };
  await expect(ask(state, requested, limited)).rejects.toMatchObject({ code: "provider_error", status: 429 });
  expect(calls).toBeGreaterThan(1);
});

// ---- Telemetry: data must not be LOST either. Leak tests above check that text cannot get out; these check that real
// values survive, that what routr says about sending matches what it does, and that the disclosure page lists every field.
test("every value seen in real rows survives telemetry, with former subscription ids exported as their current ids", async () => {
  const { telemetryRows } = await import("../../src/observability/telemetry.ts");
  const seen = JSON.parse(readFileSync(join(import.meta.dir, "../fixtures/seen-values.json"), "utf8"));
  // What `routr record` documents (help table) belongs in the seen lists too.
  const doc = Object.fromEntries(COMMANDS.record.flags.filter((f) => /^<.*\|.*>$/.test(f.arg ?? "")).map((f) => [f.name.slice(2), f.arg.slice(1, -1).split("|")]));
  for (const k of ["verdict", "check"]) for (const v of doc[k]) expect(seen[k]).toContain(v);
  const { HARNESSES } = await import("../../src/harnesses/harnesses.ts");
  expect(seen.subscription.sort()).toEqual([...Object.keys(HARNESSES), "cursor"].sort());
  const ledger = join(scratch("seen-telemetry"), "ledger.jsonl");
  const { read } = await import("../../src/ledger/ledger.ts");
  const lost = [];
  const at = (field, v) => row({ chose: { subscription: field === "subscription" ? v : "codex", model: field === "model" ? v : "m-1", effort: field === "effort" ? v : "low", level: "basic" },
    outcome: { verdict: field === "verdict" ? v : "done", check: field === "check" ? v : "pass", attempts: 1 } });
  for (const field of ["effort", "model", "subscription", "verdict", "check"]) for (const v of seen[field]) {
    writeFileSync(ledger, JSON.stringify(at(field, v)) + "\n");
    const [r] = telemetryRows(read(ledger), "i");
    const got = { effort: r.chose.effort, model: r.chose.model, subscription: r.chose.subscription, verdict: r.outcome.verdict, check: r.outcome.check }[field];
    if (got !== (field === "subscription" && v === "cursor" ? "grok" : v)) lost.push(`${field}=${v} → ${got}`);
  }
  expect(lost).toEqual([]);
});

test("routr share says what will really happen to the rows, in each state", async () => {
  const { shareCommand } = await import("../contract.mjs");
  const dir = scratch("sharemsg"), ledger = join(dir, "ledger.jsonl"), out = join(dir, "out.jsonl");
  try {
    writeFileSync(ledger, [row({ ts: "2026-09-21T10:00:00.000Z" }), row({ ts: "2026-09-23T10:00:00.000Z" })].map((r) => JSON.stringify(r)).join("\n") + "\n");
    const say = (config, isStandalone = () => true, env = {}) => shareCommand({ ledger, out }, config, { env, isStandalone });
    expect(say({ telemetry: false })).toContain("none of these is shared");
    expect(existsSync(join(dir, "telemetry.json"))).toBe(false);                 // looking creates no install id
    writeFileSync(join(dir, "telemetry.json"), JSON.stringify({ opted_in_at: "2026-09-22T00:00:00.000Z", sent_through: "2026-09-22T00:00:00.000Z" }));
    const on = say({ telemetry: true });
    expect(on).toContain("1 of these is waiting to be sent");                     // only the row after the yes
    expect(on).toContain("once a day");
    const source = say({ telemetry: true }, () => false);
    expect(source).not.toContain("once a day");                                    // the daily job does not run from source
    expect(source).toContain("routr telemetry send");
    expect(say({ telemetry: true }, () => true, { DO_NOT_TRACK: "1" })).toContain("none of these is shared");
    expect(readFileSync(out, "utf8").trim().split("\n")).toHaveLength(2);         // the file shows every row, in sent form
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("docs/telemetry.md lists every field a sent row carries", async () => {
  const { telemetryRows } = await import("../../src/observability/telemetry.ts");
  const page = readFileSync(join(import.meta.dir, "../../docs/telemetry.md"), "utf8").toLowerCase();
  const [r] = telemetryRows([row({ provider: "cloudflare", decision_model: "clef" })], "i");
  const missing = [];
  for (const [k, v] of Object.entries(r)) {
    if (!page.includes(`\`${k}\``)) missing.push(k);
    if (v && typeof v === "object" && !Array.isArray(v) && k !== "facts")
      for (const sub of Object.keys(v)) if (sub !== "facts" && !page.includes(sub.replace(/_/g, " ")) && !page.includes(sub)) missing.push(`${k}.${sub}`);
  }
  expect(missing).toEqual([]);
});

test("end to end: nothing leaves before a yes, then only rows after it, with no text (real CLI, mock endpoint)", async () => {
  const got = [];
  const server = Bun.serve({ port: 0, fetch: async (req) => { const b = await req.json(); got.push(b); return Response.json({ accepted: b.rows?.length ?? 0, refused: 0 }); } });
  const home = scratch("e2e");
  try {
    const env = cliEnv(home, { ROUTR_TELEMETRY_URL: `http://127.0.0.1:${server.port}` });
    for (const k of ["CI", "DO_NOT_TRACK", "ROUTR_TELEMETRY", "GITHUB_ACTIONS"]) delete env[k];
    const cli = (...args) => Bun.spawn(["bun", join(import.meta.dir, "../../src/routr.ts"), ...args], { env, stdout: "pipe", stderr: "pipe" });
    const run = async (...args) => { const p = cli(...args); const [o] = await Promise.all([new Response(p.stdout).text(), p.exited]); return o; };
    const advice = join(home, "advice.json");
    const record = async () => {
      writeFileSync(advice, JSON.stringify({ id: "a1b2c3d4", ts: new Date().toISOString(), mode: "dispatch", question_set: "r4", jev_model: "jev-1.13.0", brief_sha: "deadbeefcafe", brief_chars: 900,
        level: "standard", sure: true, work_type: "debug", high_risk: false, facts: { approach_open: { p: 0.9 }, cause_unknown: { p: 0.95 } } }));
      await run("record", "--advice", advice, "--subscription", "codex", "--model", "gpt-5.6-terra", "--effort", "default", "--verdict", "done: fixed the acme billing bug", "--check", "pass", "--note", "private: acme", "--project", "acme-payments");
    };
    await record();                                                              // before any yes
    expect(await run("telemetry", "send")).toContain("nothing was sent");
    expect(got).toHaveLength(0);
    expect(await run("telemetry", "on")).toContain('"telemetry": "on"');
    await new Promise((r) => setTimeout(r, 20));
    await record();                                                              // after the yes
    expect(await run("share")).toContain("1 of these is waiting to be sent");
    const sent = JSON.parse(await run("telemetry", "send"));
    expect(sent).toMatchObject({ ok: true, sent: 1 });
    expect(got).toHaveLength(1);
    expect(got[0].rows).toHaveLength(1);
    const [r] = got[0].rows;
    expect(r).toMatchObject({ chose: { subscription: "codex", model: "gpt-5.6-terra", effort: "default" }, outcome: { verdict: "other", check: "pass" }, advised: { facts: { approach_open: 0.9, cause_unknown: 0.95 } } });
    expect(JSON.stringify(got)).not.toMatch(/acme|private|deadbeef|a1b2c3d4/);
    expect(JSON.parse(await run("telemetry", "send")).sent).toBe(0);                // never twice
  } finally { server.stop(true); rmSync(home, { recursive: true, force: true }); }
});

test("ROUTR_NO_UPDATE stops updates, never a daily send the person turned on (from the verification of #40)", () => {
  const home = scratch("no-update-send"), state = join(home, ".local/share/routr/telemetry.json");
  mkdirSync(dirname(state), { recursive: true });
  writeFileSync(state, JSON.stringify({ opted_in_at: "2026-09-24T00:00:00.000Z" }));
  // The real start path (maybeAutoUpdate), as a release binary runs it, in its own process with that HOME.
  const starts = (config, extra = {}) => Bun.spawnSync([process.execPath, "-e",
    `import { maybeAutoUpdate } from './src/setup/update.ts'; let spawned = false; maybeAutoUpdate(${JSON.stringify(config)}, { isStandalone: () => true, spawn: () => (spawned = true) }); console.log(spawned)`],
  { env: { ...cliEnv(home, { ROUTR_NO_UPDATE: "1", ...extra }) } }).stdout.toString().trim();
  try {
    expect(starts({ telemetry: true })).toBe("true");
    expect(starts({ telemetry: false })).toBe("false"); // nothing to send and updates off: nothing starts
    expect(starts({ telemetry: true }, { DO_NOT_TRACK: "1" })).toBe("false");
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("the commands telemetry status names as starting the daily job are the ones that start it", async () => {
  const { DAILY_STARTERS } = await import("../../src/observability/telemetry.ts");
  expect([...DAILY_STARTERS].sort()).toEqual(Object.values(COMMANDS).filter((c) => c.autoUpdate).map((c) => c.name).sort());
});

test("each provider finding stays fixed", async () => {
  const { ask, readSecretsFile, secretsFor, writeSecrets } = await import("../../src/advice/systemone.ts");
  const { decisionTarget, ollamaHost } = await import("../../src/advice/providers.ts");
  const { loadConfig } = await import("../../src/setup/config.ts");
  const { toEntry } = await import("../../src/ledger/ledger.ts");
  const { parsePiped } = await import("../../src/setup/key.ts");
  const dir = scratch("core-review");
  // 1. A provider or model named after an object property is not a provider: the default, a note, and advice still answers.
  for (const name of ["constructor", "__proto__", "toString"]) {
    const p = join(dir, `${name}.json`); writeFileSync(p, JSON.stringify({ decision: { provider: name, model: name } }));
    const { config, notes } = loadConfig(p);
    expect(config.decision).toEqual([{ provider: "typesafe", model: null }]); expect(notes.join(" ")).toContain("decision[0]");
    expect(decisionTarget({ decision: { provider: "cloudflare", model: name } }, {}).model).toBe("clef");
  }
  // 2. A name set twice keeps one line, the new value: the stale one below can no longer win.
  const file = join(dir, "env");
  writeFileSync(file, "TYPESAFE_API_KEY=old_one_1234567890\n# keep me\nTYPESAFE_API_KEY=old_two_1234567890\n");
  writeSecrets({ TYPESAFE_API_KEY: "new_key_1234567890" }, file);
  expect(readFileSync(file, "utf8")).toBe("TYPESAFE_API_KEY=new_key_1234567890\n# keep me\n");
  expect(readSecretsFile(file).TYPESAFE_API_KEY).toBe("new_key_1234567890");
  // 3. OLLAMA_HOST is read as Ollama reads it.
  expect(ollamaHost({ OLLAMA_HOST: "http://127.0.0.1:11500/" })).toBe("http://127.0.0.1:11500");
  expect(ollamaHost({ OLLAMA_HOST: "https://ollama.example.com" })).toBe("https://ollama.example.com:443");
  expect(ollamaHost({ OLLAMA_HOST: "0.0.0.0" })).toBe("http://0.0.0.0:11434");
  expect(ollamaHost({})).toBe("http://127.0.0.1:11434");
  // The oldest Ollama that runs Clef: a pre-release of a newer one counts as that one, and a source build (0.0.0) is not judged.
  const { olderThan, ollamaTooOld } = await import("../../src/advice/providers.ts");
  expect(["0.40.0", "0.35.1", "0.9.9", "0.40.1-rc1"].map((v) => olderThan(v, "0.40.1"))).toEqual([true, true, true, true]);
  expect(["0.40.1", "0.40.3", "0.41.0-rc1", "1.0.0", "0.40.10"].map((v) => olderThan(v, "0.40.1"))).toEqual([false, false, false, false, false]);
  for (const [version, said] of [["0.40.0", "Ollama 0.40.0 is running; Clef needs 0.40.1 or later: update Ollama (https://ollama.com) and restart it"], ["0.40.3", null], ["0.0.0", null]]) {
    const server = Bun.serve({ port: 0, fetch: () => Response.json({ version }) });
    try { expect(await ollamaTooOld({ OLLAMA_HOST: `127.0.0.1:${server.port}` })).toBe(said); } finally { server.stop(true); }
  }
  // 4. A key in the environment is used even when the saved file cannot be read (a folder stands in for an unreadable file).
  mkdirSync(join(dir, "unreadable"));
  expect(secretsFor("typesafe", { env: { TYPESAFE_API_KEY: "env_key_1234567890" }, file: join(dir, "unreadable") })).toEqual({ TYPESAFE_API_KEY: "env_key_1234567890" });
  const r = await ask({}, {}, { env: { TYPESAFE_API_KEY: "env_key_1234567890" }, file: join(dir, "unreadable"), fetchFn: async () => Response.json({ model: "jev-1.13.0", answers: {} }) });
  expect(r.model).toBe("jev-1.13.0");
  // 5. Piped values may mix NAME=value and bare lines.
  expect(parsePiped("CLOUDFLARE_API_TOKEN=tok_1234567890ab\n0123456789abcdef0123456789abcdef\n", [{ name: "CLOUDFLARE_API_TOKEN" }, { name: "CLOUDFLARE_ACCOUNT_ID" }]))
    .toEqual({ CLOUDFLARE_API_TOKEN: "tok_1234567890ab", CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef" });
  // 6. Advice saved by an older routr (jev_model) keeps the model that answered when it is recorded now.
  expect(toEntry({ id: "z", level: "basic", sure: true, facts: {}, jev_model: "jev-1.13.0" }, {})).toMatchObject({ provider: "typesafe", decision_model: "jev-1.13.0" });
});

test("a damaged send watermark cannot include history from before consent", async () => {
  const dir = scratch("damaged-watermark"), ledger = join(dir, "ledger.jsonl"), state = join(dir, "telemetry.json");
  const { pendingCount, sendRows } = await import("../../src/observability/telemetry.ts");
  const consent = "2026-09-22T00:00:00.000Z", now = "2026-09-23T00:00:00.000Z";
  const bodies = [], fetchFn = async (_url, init) => { bodies.push(init.body); return new Response("{}"); };
  writeFileSync(ledger, JSON.stringify(row({ ts: "2026-09-21T10:00:00.000Z" })) + "\n");
  for (const sent_through of [123, undefined, "", "0", "2026-09-01T00:00:00.000Z"]) {
    writeFileSync(state, JSON.stringify({ started: consent, opted_in_at: consent, sent_through }));
    expect(pendingCount(ledger)).toBe(0);
    expect(await sendRows({ ledger, configPath: enabledConfig(ledger), fetchFn, now })).toEqual({ ok: true, sent: 0 });
    expect(bodies).toHaveLength(0);
    expect(pendingCount(ledger)).toBe(0);
  }
  writeFileSync(state, JSON.stringify({ started: consent, opted_in_at: consent }));
  writeFileSync(ledger, [row({ ts: "2026-09-21T10:00:00.000Z" }), row({ ts: "2026-09-22T10:00:00.000Z" })].map((r) => JSON.stringify(r)).join("\n") + "\n");
  expect(pendingCount(ledger)).toBe(1);
  expect(await sendRows({ ledger, configPath: enabledConfig(ledger), fetchFn, now: "2026-09-20T00:00:00.000Z" })).toEqual({ ok: true, sent: 1 });
  expect(JSON.parse(bodies[0]).rows[0].day).toBe("2026-09-22");
  expect(await sendRows({ ledger, configPath: enabledConfig(ledger), fetchFn, all: true })).toEqual({ ok: true, sent: 2 });
});

test("whole-second ledger timestamps respect consent and never send twice", async () => {
  const dir = scratch("seconds"), ledger = join(dir, "ledger.jsonl"), state = join(dir, "telemetry.json");
  const { pendingCount, sendRows, telemetryRows } = await import("../../src/observability/telemetry.ts");
  const consent = "2026-09-22T00:00:00.500Z", ts = "2026-09-23T10:00:00Z", sent = row({ ts });
  const entries = [row({ ts: "2026-09-22T00:00:00Z" }), sent];
  writeFileSync(ledger, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
  const mark = (sent_through) => writeFileSync(state, JSON.stringify({ install_id: "demo", opted_in_at: consent, started: consent, sent_through }));
  const rows = [], fetchFn = async (_, init) => { rows.push(...JSON.parse(init.body).rows); return new Response("{}"); };
  mark(consent);
  expect(pendingCount(ledger)).toBe(1);
  expect((await sendRows({ ledger, configPath: enabledConfig(ledger), fetchFn })).sent).toBe(1);
  expect(rows).toEqual(telemetryRows([sent], "demo"));
  expect(JSON.parse(readFileSync(state, "utf8")).sent_through).toBe("2026-09-23T10:00:00.000Z");
  for (const cursor of ["2026-09-23T10:00:00.000Z", ts]) {
    mark(cursor);
    expect(pendingCount(ledger)).toBe(0);
    expect((await sendRows({ ledger, configPath: enabledConfig(ledger), fetchFn })).sent).toBe(0);
  }
});

test("a failed batch can retry rows sharing its timestamp with the previous batch", async () => {
  const dir = scratch("retry"), ledger = join(dir, "ledger.jsonl"), consent = "2026-09-01T00:00:00.000Z";
  const { pendingCount, sendRows } = await import("../../src/observability/telemetry.ts");
  writeFileSync(join(dir, "telemetry.json"), JSON.stringify({ install_id: "demo", opted_in_at: consent, started: consent, sent_through: consent }));
  const entries = Array.from({ length: 501 }, (_, i) => row({ ts: "2026-09-22T00:00:00.000Z", run_id: String(i) }));
  writeFileSync(ledger, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
  let calls = 0;
  const fetchFn = async () => new Response("{}", { status: ++calls === 2 ? 503 : 200 });
  expect((await sendRows({ ledger, configPath: enabledConfig(ledger), fetchFn })).ok).toBe(false);
  expect(pendingCount(ledger)).toBe(entries.length);
  expect((await sendRows({ ledger, configPath: enabledConfig(ledger), fetchFn })).sent).toBe(entries.length);
  expect(pendingCount(ledger)).toBe(0);
});

test("a truncated consent time cannot authorize sharing earlier rows in the same second", async () => {
  const dir = scratch("consent"), ledger = join(dir, "ledger.jsonl");
  const { telemetryState, telemetryStatus } = await import("../../src/observability/telemetry.ts");
  for (const opted_in_at of ["2026-09-22T00:00:00Z", "2026-09-22T00:00:00.5Z"]) {
    writeFileSync(join(dir, "telemetry.json"), JSON.stringify({ opted_in_at }));
    expect(telemetryStatus({ telemetry: true }, {}, telemetryState(ledger)).on).toBe(false);
  }
});

test("equivalent UTC forms retain row keys and order beyond milliseconds", async () => {
  const dir = scratch("utc"), ledger = join(dir, "ledger.jsonl"), consent = "2026-09-22T10:00:00.123Z";
  const { pendingCount, sendRows, telemetryRows } = await import("../../src/observability/telemetry.ts");
  const entries = ["00.123000+00:00", "00.123456Z", "01+00:00"].map((s) => row({ ts: "2026-09-22T10:00:" + s }));
  writeFileSync(ledger, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
  writeFileSync(join(dir, "telemetry.json"), JSON.stringify({ install_id: "demo", started: consent, opted_in_at: consent }));
  const rows = [], fetchFn = async (_, init) => { rows.push(...JSON.parse(init.body).rows); return new Response("{}"); };
  expect(pendingCount(ledger)).toBe(2);
  await sendRows({ ledger, configPath: enabledConfig(ledger), fetchFn });
  expect(rows).toEqual(telemetryRows(entries.slice(1), "demo"));
  expect(pendingCount(ledger)).toBe(0);
  rows.length = 0;
  await sendRows({ ledger, configPath: enabledConfig(ledger), fetchFn, all: true });
  expect(rows).toEqual(telemetryRows(entries, "demo"));
});

test("a change of consent during a send stops later batches and preserves the new marker", async () => {
  const { underGuard } = await import("../../src/platform/state-files.ts");
  const dir = scratch("renew"), ledger = join(dir, "ledger.jsonl"), state = join(dir, "telemetry.json");
  const { sendRows, setTelemetry } = await import("../../src/observability/telemetry.ts");
  const config = join(dir, "config.json"), consent = "2026-09-01T00:00:00.000Z", later = "2026-10-01T00:00:00.000Z";
  writeFileSync(ledger, Array.from({ length: 501 }, (_, i) => JSON.stringify(row({ run_id: String(i) }))).join("\n") + "\n");
  for (const all of [false, true]) {
    setTelemetry(true, config, { ledger, now: consent });
    let calls = 0, entered = false;
    const result = await sendRows({ ledger, configPath: config, all, fetchFn: async () => {
      calls++;
      expect(existsSync(state + ".lock")).toBe(true);
      // A contender that saw a missing lock before publication cannot take its guard now.
      entered = underGuard(state + ".lock", () => true);
      await Promise.resolve();
      expect(existsSync(state + ".lock.takeover")).toBe(false);
      expect(existsSync(state + ".lock")).toBe(false);
      setTelemetry(false, config, { ledger });
      setTelemetry(true, config, { ledger, now: later });
      return new Response("{}");
    } });
    expect(entered).toBe(false);
    expect([result.ok, calls]).toEqual([false, 1]);
    expect(JSON.parse(readFileSync(state, "utf8")).sent_through).toBe(later);
  }
});

test("a sender honors settings edits and a new opt-in even at the same clock time", async () => {
  const { sendRows, setTelemetry } = await import("../../src/observability/telemetry.ts");
  const dir = scratch("same-time"), ledger = join(dir, "ledger.jsonl"), configPath = join(dir, "settings.json");
  const now = "2026-09-01T00:00:00.000Z";
  writeFileSync(ledger, Array.from({ length: 501 }, (_, i) => JSON.stringify(row({ run_id: String(i) }))).join("\n") + "\n");
  for (const edit of ["renew", "off", "unset", "missing", "damaged"]) {
    writeFileSync(configPath, "{}");
    expect(setTelemetry(true, configPath, { ledger, now }).ok).toBe(true);
    let calls = 0;
    const result = await sendRows({ ledger, configPath, fetchFn: async () => {
      calls++;
      await Promise.resolve();
      if (edit === "renew") {
        setTelemetry(false, configPath, { ledger });
        setTelemetry(true, configPath, { ledger, now });
      } else if (edit === "unset") writeFileSync(configPath, "{}");
      else if (edit === "missing") rmSync(configPath);
      else writeFileSync(configPath, edit === "off" ? '{"telemetry":false}' : "{");
      return new Response("{}");
    } });
    expect([result.ok, calls]).toEqual([false, 1]);
    if (edit !== "renew") {
      writeFileSync(configPath, '{"telemetry":true}');
      const retry = await sendRows({ ledger, configPath, fetchFn: async () => { calls++; return new Response("{}"); } });
      expect([retry.ok, calls]).toEqual([false, 1]);
    }
    expect(JSON.parse(readFileSync(join(dir, "telemetry.json"), "utf8")).sent_through).toBe(now);
  }
});

test("a competing state writer cannot have its consent overwritten by a sender", async () => {
  const { sendRows, setTelemetry } = await import("../../src/observability/telemetry.ts");
  const dir = scratch("send-lock"), ledger = join(dir, "ledger.jsonl"), configPath = join(dir, "settings.json");
  const state = join(dir, "telemetry.json"), lock = state + ".lock", now = "2026-09-01T00:00:00.000Z";
  setTelemetry(true, configPath, { ledger, now });
  writeFileSync(ledger, JSON.stringify(row()) + "\n");
  const blocked = sendRows({ ledger, configPath, fetchFn: async () => {
    await Promise.resolve();
    writeFileSync(lock, JSON.stringify({ pid: process.pid, token: "another" }));
    return new Response("{}");
  } });
  await expect(blocked).rejects.toThrow("busy");
  const { forgetConsentUnlessOn } = await import("../../src/observability/telemetry.ts");
  expect(() => forgetConsentUnlessOn({ telemetry: false }, ledger)).not.toThrow();
  const off = setTelemetry(false, configPath, { ledger });
  expect(off.ok).toBe(false);
  expect(off.error).toContain(lock);
  expect(off.error).toContain("unwritable");
  expect(JSON.parse(readFileSync(state, "utf8")).sent_through).toBe(now);
  expect(JSON.parse(readFileSync(lock, "utf8")).token).toBe("another");
  rmSync(lock);
  const { telemetryState } = await import("../../src/observability/telemetry.ts");
  expect(telemetryState(ledger).opted_in_at).toBeNull();
  const retry = await sendRows({ ledger, configPath, fetchFn: async () => { throw new Error("unexpected POST"); } });
  expect(retry.ok).toBe(false);
  expect(setTelemetry(true, configPath, { ledger, now }).ok).toBe(true);
  expect(telemetryState(ledger).opted_in_at).toBe(now);
});

test("a temporary settings read error blocks the send without retiring consent", async () => {
  const { sendRows, setTelemetry, telemetryState } = await import("../../src/observability/telemetry.ts");
  const dir = scratch("settings-io"), ledger = join(dir, "ledger.jsonl"), configPath = join(dir, "settings.json");
  const now = "2026-09-01T00:00:00.000Z";
  setTelemetry(true, configPath, { ledger, now });
  writeFileSync(ledger, JSON.stringify(row()) + "\n");
  const fetchFn = async () => new Response("{}");
  // Opening a directory as a file fails independently of the user's permissions.
  rmSync(configPath);
  mkdirSync(configPath);
  expect((await sendRows({ ledger, configPath, fetchFn })).ok).toBe(false);
  rmSync(configPath, { recursive: true });
  writeFileSync(configPath, '{"telemetry":true}');
  expect(telemetryState(ledger).opted_in_at).toBe(now);
  expect((await sendRows({ ledger, configPath, fetchFn })).sent).toBe(1);
});

test("failed requests still retire an observed opt-out without advancing the cursor", async () => {
  const { sendRows, setTelemetry, telemetryState } = await import("../../src/observability/telemetry.ts");
  const dir = scratch("failed-send"), ledger = join(dir, "ledger.jsonl"), configPath = join(dir, "settings.json");
  const now = "2026-09-01T00:00:00.000Z";
  writeFileSync(ledger, JSON.stringify(row()) + "\n");
  for (const mode of ["reject", "http", "throw"]) {
    setTelemetry(true, configPath, { ledger, now });
    const request = sendRows({ ledger, configPath, fetchFn: () => {
      writeFileSync(configPath, '{"telemetry":false}');
      if (mode === "throw") throw new Error("failed");
      return mode === "reject" ? Promise.reject(new Error("failed")) : Promise.resolve(new Response("", { status: 503 }));
    } });
    if (mode === "http") expect((await request).ok).toBe(false);
    else await expect(request).rejects.toThrow("failed");
    expect(telemetryState(ledger)).toMatchObject({ opted_in_at: null, sent_through: now });
  }
});

test("an old request observes a later opt-out even after consent was renewed or the cursor lock is busy", async () => {
  const { sendRows, setTelemetry, telemetryState } = await import("../../src/observability/telemetry.ts");
  const now = "2026-09-01T00:00:00.000Z";
  for (const mode of ["ok", "failed", "busy"]) {
    const dir = scratch("late-off"), ledger = join(dir, "ledger.jsonl"), configPath = join(dir, "settings.json");
    setTelemetry(true, configPath, { ledger, now });
    writeFileSync(ledger, JSON.stringify(row()) + "\n");
    const sent = sendRows({ ledger, configPath, fetchFn: async () => {
      await Promise.resolve();
      expect(setTelemetry(true, configPath, { ledger, now }).ok).toBe(true);
      writeFileSync(configPath, "{}");
      if (mode === "busy") writeFileSync(join(dir, "telemetry.json.lock"), JSON.stringify({ pid: process.pid, token: "busy" }));
      return new Response("{}", { status: mode === "failed" ? 503 : 200 });
    } });
    if (mode === "busy") await expect(sent).rejects.toThrow("busy");
    else expect((await sent).ok).toBe(false);
    expect(telemetryState(ledger).opted_in_at).toBeNull();
  }
});

test("a withdrawal survives contention on both the state and send locks", async () => {
  const { forgetConsentUnlessOn, setTelemetry, telemetryState } = await import("../../src/observability/telemetry.ts");
  const dir = scratch("held-send"), ledger = join(dir, "ledger.jsonl"), config = join(dir, "settings.json");
  expect(setTelemetry(true, config, { ledger }).ok).toBe(true);
  for (const ext of ["lock", "send.takeover"]) writeFileSync(join(dir, "telemetry.json." + ext), JSON.stringify({ pid: process.pid, token: "busy" }));
  expect(forgetConsentUnlessOn({ telemetry: false }, ledger)).toBe("pending");
  expect(telemetryState(ledger).opted_in_at).toBeNull();
});

test("a confirmed settings read retires only the opt-in that preceded it", async () => {
  const { forgetConsentUnlessOn, setTelemetry, telemetryState } = await import("../../src/observability/telemetry.ts");
  const { loadConfig } = await import("../../src/setup/config.ts");
  const dir = scratch("observed-off"), ledger = join(dir, "ledger.jsonl"), path = join(dir, "settings.json");
  for (const renew of [false, true]) {
    setTelemetry(true, path, { ledger });
    const seen = telemetryState(ledger);
    writeFileSync(path, "{}");
    loadConfig(path, () => {
      if (renew) setTelemetry(true, path, { ledger });
      else writeFileSync(path, '{"telemetry":true}');
      forgetConsentUnlessOn({ telemetry: false }, ledger, seen);
    });
    expect(Boolean(telemetryState(ledger).opted_in_at)).toBe(renew);
  }
  loadConfig(dir, () => { throw new Error("a failed read did not confirm an opt-out"); });
});

test("a request from another settings file cannot retire the new opt-in", async () => {
  const { sendRows, setTelemetry, telemetryState } = await import("../../src/observability/telemetry.ts");
  const dir = scratch("other-config"), ledger = join(dir, "ledger.jsonl"), a = join(dir, "a.json"), b = join(dir, "b.json");
  const now = "2026-09-01T00:00:00.000Z";
  writeFileSync(ledger, JSON.stringify(row()) + "\n");
  for (const status of [200, 503]) {
    setTelemetry(true, a, { ledger, now });
    const result = await sendRows({ ledger, configPath: a, fetchFn: async () => {
      await Promise.resolve();
      expect(setTelemetry(true, b, { ledger, now }).ok).toBe(true);
      writeFileSync(a, "{}");
      return new Response("{}", { status });
    } });
    expect(result.ok).toBe(false);
    expect(telemetryState(ledger).opted_in_at).toBe(now);
    expect((await sendRows({ ledger, configPath: b, fetchFn: async () => new Response("{}") })).sent).toBe(1);
  }
});

test("share and an explicit send honor the selected settings file", async () => {
  const { setTelemetry, telemetryState } = await import("../../src/observability/telemetry.ts");
  const { DATA_DIR } = await import("../../src/platform/state-files.ts");
  const home = scratch("custom-share"), ledger = join(DATA_DIR(home), "ledger.jsonl"), path = join(home, "custom.json");
  const cli = (...args) => Bun.spawnSync([process.execPath, SCRIPT, ...args, "--config", path], { env: cliEnv(home, { ROUTR_TELEMETRY_URL: "http://127.0.0.1:1" }) });
  const enable = () => setTelemetry(true, path, { ledger, now: "2026-09-01T00:00:00.000Z" });
  expect(enable().ok).toBe(true);
  writeFileSync(ledger, JSON.stringify(row()) + "\n");
  const shared = cli("share").stdout.toString();
  expect(shared).toContain("1 of these is waiting");
  expect(shared).toContain("manual");
  expect(shared).toContain("--config");
  writeFileSync(path, "{}");
  expect(cli("telemetry", "send").exitCode).not.toBe(0);
  expect(telemetryState(ledger).opted_in_at).toBeNull();
});

test("the daily update survives a pending withdrawal and an unwritable telemetry log", async () => {
  const { setTelemetry, telemetryState, telemetryCommand } = await import("../../src/observability/telemetry.ts");
  const { backgroundUpdate } = await import("../../src/setup/update.ts");
  const { TELEMETRY_LOG, DATA_DIR } = await import("../../src/platform/state-files.ts");
  const { CONFIG_PATH } = await import("../../src/setup/config.ts");
  const prior = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, ROUTR_NO_UPDATE: process.env.ROUTR_NO_UPDATE };
  try {
    delete process.env.ROUTR_NO_UPDATE;
    for (const mode of ["off", "busy", "unwritable", "renew"]) {
      process.env.HOME = process.env.USERPROFILE = scratch("retire-job");
      expect(setTelemetry(true).ok).toBe(true);
      writeFileSync(CONFIG_PATH(), '{"telemetry":false}');
      if (mode === "busy" || mode === "unwritable") {
        for (const ext of ["lock", "send.takeover"]) writeFileSync(join(DATA_DIR(), "telemetry.json." + ext), JSON.stringify({ pid: process.pid, token: "busy" }));
        if (mode === "unwritable") mkdirSync(TELEMETRY_LOG(), { recursive: true });
      }
      const before = telemetryState().consent_id, load = settings.loadConfig;
      let ran = false, renewed = false;
      const lookup = spyOn(settings, "loadConfig").mockImplementation((path, off) => load(path, () => {
        if (mode === "renew" && !renewed) {
          renewed = true;
          expect(setTelemetry(true).ok).toBe(true);
        }
        off?.();
      }));
      try { await backgroundUpdate({ run: async () => { ran = true; return { ok: true, updated: false }; } }); }
      finally { lookup.mockRestore(); }
      expect(ran).toBe(true);
      if (mode === "renew") {
        expect(renewed).toBe(true);
        expect(telemetryState().consent_id).toBeDefined();
        expect(telemetryState().consent_id).not.toBe(before);
      } else expect(telemetryState().opted_in_at).toBeNull();
      if (mode === "busy") expect(JSON.parse(readFileSync(TELEMETRY_LOG(), "utf8")).error).toContain("pending");
      if (mode === "busy" || mode === "unwritable") {
        const status = () => telemetryCommand(["status"], { telemetry: false });
        expect(status().telemetry).toBe("off");
        expect(status().why_off).toContain("withdrawal pending");
        rmSync(join(DATA_DIR(), "telemetry.json.send.takeover"));
        expect(status().why_off).not.toContain("withdrawal pending");
      }
      if (mode === "unwritable") expect(readdirSync(TELEMETRY_LOG())).toEqual([]);
    }
  } finally { Object.assign(process.env, prior); }
}, 15000);

test("share checks for a pending request beside the selected ledger only", async () => {
  const { shareCommand } = await import("../contract.mjs");
  const dir = scratch("pending-share"), ledger = join(dir, "ledger.jsonl"), out = join(dir, "export.jsonl");
  writeFileSync(ledger, JSON.stringify(row()) + "\n");
  writeFileSync(join(dir, "telemetry.json"), JSON.stringify({ opted_in_at: null, sent_through: "2026-09-01T00:00:00.000Z" }));
  const share = () => shareCommand({ ledger, out }, { telemetry: false }, { env: {} });
  expect(share()).not.toContain("withdrawal pending");
  writeFileSync(join(dir, "telemetry.json.send.takeover"), JSON.stringify({ pid: process.pid, token: "busy" }));
  expect(share()).toContain("withdrawal pending");
});
