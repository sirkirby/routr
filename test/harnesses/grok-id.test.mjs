import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { boardCommand } from "../../src/views/board.ts";
import { judgeEntry, launchEntry, read } from "../../src/ledger/ledger.ts";
import { assess } from "../../src/ledger/assessment.ts";
import { pastLaunches } from "../../src/advice/shares.ts";
import { sendRows } from "../../src/observability/telemetry.ts";
import { cfg, cliEnv, metered, row, scratch, SCRIPT } from "../helpers.mjs";

const cli = (home, ...args) => Bun.spawnSync([process.execPath, SCRIPT, ...args], { env: cliEnv(home, { PATH: home }), stdin: "ignore" });
const answer = (home, ...args) => JSON.parse(cli(home, ...args).stdout.toString());
const jsonLines = (rows) => rows.map((v) => JSON.stringify(v)).join("\n") + "\n";
const oldEntry = { hardest_work: "strong", reserve: 0.31, default_model: "fixture", use: "fallback", extra: { kept: true } };
const currentEntry = { hardest_work: "basic", reserve: 0.43, default_model: "new-fixture", billing: "metered" };

test("setup reads the old Grok Build key without writing and migrates it when it saves", () => {
  for (const both of [false, true]) {
    const home = scratch("grok-settings"), path = join(home, "config.json");
    const claude = { hardest_work: "standard", reserve: 0.2 }, grok = both ? currentEntry : oldEntry;
    const original = { extra: { keep: [1, 2] }, telemetry: false, auto_update: false, subscriptions: { claude, cursor: oldEntry, ...(both ? { grok } : {}) } };
    const bytes = JSON.stringify(original);
    writeFileSync(path, bytes);
    const setup = (...args) => answer(home, "setup", "--json", "--config", path, ...args);
    const shown = setup("--show");
    expect(shown.subscriptions.grok).toMatchObject({ default_model: grok.default_model, hardest_work: grok.hardest_work, reserve: grok.reserve });
    expect(shown.subscriptions).not.toHaveProperty("cursor");
    expect(shown.notes).toEqual([expect.stringContaining(both ? "subscriptions.grok is used and subscriptions.cursor is left out" : "subscriptions.cursor is read as subscriptions.grok")]);
    expect(shown.notes[0]).toContain("routr setup --yes");
    expect(readFileSync(path, "utf8")).toBe(bytes);
    expect(existsSync(`${path}.bak`)).toBe(false);
    const saved = setup("--yes", "--reserve", "claude=25%");
    expect(saved.ok).toBe(true);
    expect(saved.did.join(" ")).toContain(both ? "subscriptions.cursor removed (subscriptions.grok is used)" : "subscriptions.cursor renamed to subscriptions.grok");
    expect(readFileSync(`${path}.bak`, "utf8")).toBe(bytes);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ ...original, subscriptions: { claude: { ...claude, reserve: 0.25 }, grok } });
    expect(setup("--show").notes ?? []).toEqual([]);
  }
});

test("a setup run with nothing else to change renames the old Grok Build key", () => {
  const home = scratch("grok-settings-plain"), path = join(home, "config.json");
  const original = { telemetry: false, auto_update: false, subscriptions: { cursor: oldEntry } }, bytes = JSON.stringify(original);
  writeFileSync(path, bytes);
  const saved = answer(home, "setup", "--json", "--config", path, "--yes");
  expect(saved.ok).toBe(true);
  expect(saved.did.join(" ")).toContain("subscriptions.cursor renamed to subscriptions.grok");
  expect(readFileSync(`${path}.bak`, "utf8")).toBe(bytes);
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ ...original, subscriptions: { grok: oldEntry } });
  // Nothing left to rename: a second run keeps the file.
  const again = readFileSync(path, "utf8");
  expect(answer(home, "setup", "--json", "--config", path, "--yes").ok).toBe(true);
  expect(readFileSync(path, "utf8")).toBe(again);
});

test("typed former ids receive the ordinary refusals", () => {
  const home = scratch("grok-refusals"), path = join(home, "config.json");
  writeFileSync(path, JSON.stringify({ telemetry: false, auto_update: false, subscriptions: { cursor: oldEntry } }));
  const run = (...args) => answer(home, ...args, "--config", path);
  for (const name of ["cursor", "unknown"]) {
    const launch = answer(home, "launch", "--dry-run", "--name", "fixture", "--model", "fixture", "--subscription", name);
    expect(launch).toMatchObject({ ok: false, error: expect.stringContaining("must be claude, codex, grok, agy, or kiro") });
    for (const [flag, value] of [["model", "fixture"], ["hardest", "strong"], ["reserve", "25%"], ["effort", "low"], ["use", "fallback"], ["share", "2"]]) {
      expect(run("setup", "--yes", "--json", `--${flag}`, `${name}=${value}`))
        .toMatchObject({ ok: false, error: expect.stringContaining("grok") });
    }
  }
  // A row recorded under the former id would be read back as Grok Build's, and a reading given under it as nobody's:
  // record refuses it with launch's words, and --headroom ignores it and says so.
  const ledger = join(home, "ledger.jsonl");
  const record = (name) => run("record", "--ledger", ledger, "--subscription", name, "--model", "fixture", "--effort", "low", "--verdict", "done", "--check", "pass");
  expect(record("cursor")).toMatchObject({ ok: false, error: expect.stringContaining("must be claude, codex, grok, agy, or kiro") });
  expect(existsSync(ledger)).toBe(false);
  expect(run("usage", "--headroom", "cursor=0.8").warnings).toContain("--headroom cursor=0.8 is not <subscription>=<a share from 0 to 1, or a percent>: ignored");
  expect(existsSync(`${path}.bak`)).toBe(false);
});

test("a settings entry under a name that is no harness is no subscription: the advice does not rank it, and record refuses the name", () => {
  const home = scratch("grok-other-names"), path = join(home, "config.json"), ledger = join(home, "ledger.jsonl");
  writeFileSync(path, JSON.stringify({ telemetry: false, auto_update: false, subscriptions: { claude: { hardest_work: "strong", reserve: 0 }, foo: { hardest_work: "strong", reserve: 0 } } }));
  const usage = answer(home, "usage", "--headroom", "foo=0.5", "--config", path);
  expect(JSON.stringify([usage.subscriptions, usage.unavailable])).not.toContain('"foo"'); // not ranked, excluded or read: it was ranked from the headroom given
  expect(usage.warnings).toContain('subscriptions.foo: "foo" is not a harness (claude, codex, grok, agy, kiro), so it is left out');
  const advice = join(home, "advice.json");
  writeFileSync(advice, JSON.stringify({ id: "eaadd002", mode: "dispatch", brief_sha: "abcdef012345", level: "basic" }));
  const record = (name) => answer(home, "record", "--config", path, "--advice", advice, "--ledger", ledger, "--subscription", name, "--model", "fixture", "--effort", "low", "--verdict", "done", "--check", "pass");
  expect(record("foo")).toMatchObject({ ok: false, error: expect.stringContaining("must be claude, codex, grok, agy, or kiro") });
  expect(existsSync(ledger)).toBe(false);
  // An extra account's name is taken by its shape: a run on one the settings no longer hold can still be recorded.
  expect(record("claude-gone")).toMatchObject({ ok: true });
  expect(JSON.parse(readFileSync(ledger, "utf8")).chose.subscription).toBe("claude-gone");
  // A row an older routr recorded under such a name can still be revised: the revision names the row's own subscription.
  const older = join(home, "older.jsonl"), first = answer(home, "record", "--config", path, "--advice", advice, "--ledger", older, "--subscription", "claude", "--model", "fixture", "--effort", "low", "--verdict", "partial", "--check", "none");
  writeFileSync(older, readFileSync(older, "utf8").replace('"subscription":"claude"', '"subscription":"foo"'));
  const revise = (name) => answer(home, "record", "--config", path, "--advice", advice, "--ledger", older, "--run-id", first.run_id, "--subscription", name, "--model", "fixture", "--effort", "low", "--verdict", "done", "--check", "pass");
  expect(revise("foo")).toMatchObject({ ok: true, run_id: first.run_id });
  expect(readFileSync(older, "utf8").trim().split("\n").map((l) => JSON.parse(l)).map((e) => [e.chose.subscription, e.outcome?.verdict ?? e.verdict])).toEqual([["foo", "partial"], ["foo", "done"]]);
  expect(revise("bar")).toMatchObject({ ok: false });
  expect(readFileSync(older, "utf8").trim().split("\n")).toHaveLength(2);
  // The same for a row that carries a launch id, revised by it.
  const launched = join(home, "launched.jsonl"), id = "0f0e0d0c-0b0a-4a09-8807-060504030201", full = ["--config", path, "--ledger", launched, "--launch", id];
  expect(answer(home, "record", ...full, "--advice", advice, "--subscription", "claude", "--model", "fixture", "--effort", "low", "--verdict", "partial", "--check", "none")).toMatchObject({ ok: true });
  writeFileSync(launched, readFileSync(launched, "utf8").replace('"subscription":"claude"', '"subscription":"foo"'));
  expect(answer(home, "record", ...full, "--subscription", "foo", "--verdict", "done", "--check", "pass")).toMatchObject({ ok: true });
  expect(answer(home, "record", ...full, "--subscription", "bar", "--verdict", "done", "--check", "pass")).toMatchObject({ ok: false });
  expect(readFileSync(launched, "utf8").trim().split("\n").map((l) => JSON.parse(l).chose.subscription)).toEqual(["foo", "foo"]);
});

test("a --force rebuild that drops the renamed entry says it removed it, with the old key alone or both", () => {
  for (const both of [false, true]) {
    const home = scratch("grok-settings-force"), path = join(home, "config.json"), subscriptions = { cursor: oldEntry, ...(both ? { grok: currentEntry } : {}) };
    writeFileSync(path, JSON.stringify({ telemetry: false, auto_update: false, subscriptions }));
    // No harness is on this PATH, so the rebuild keeps no entry.
    const forced = answer(home, "setup", "--json", "--config", path, "--yes", "--force");
    expect(forced.ok).toBe(true);
    expect(forced.did.join(" ")).toContain("subscriptions.cursor removed (--force rebuilt the file, and Grok Build was not found)");
    expect(forced.did.join(" ")).not.toMatch(/renamed|is used/);
    expect(JSON.parse(readFileSync(path, "utf8")).subscriptions).toEqual({});
    expect(JSON.parse(readFileSync(`${path}.bak`, "utf8")).subscriptions).toEqual(subscriptions);
  }
});

test("the board, launch shares, review and telemetry read mixed ledger generations as one subscription", async () => {
  const home = scratch("grok-ledger"), ledger = join(home, "ledger.jsonl"), out = join(home, "shared.jsonl");
  const now = Date.now(), advice = { ...row(), sure: true, level: "standard", facts: {} };
  const open = (subscription, at) => launchEntry(advice, { launch_id: randomUUID(), subscription, at, backend: "headless", name: "fixture", model: "fixture", effort: "high" });
  const old = { ...open("cursor", now - 5000), headroom: { cursor: { usable: 0.2, usage: "live" } } }, current = open("grok", now - 4000);
  const judged = { ...judgeEntry(current, { level: "standard", verdict: "done", check: "pass", seconds: 2, attempts: 1 }), ts: new Date(now - 3000).toISOString() };
  const legacy = row({ ts: new Date(now - 2000).toISOString(), chose: { subscription: "cursor", model: "fixture", level: "standard", effort: "high" },
    headroom: { cursor: { usable: 0.3 }, grok: { usable: 0.4 } } });
  const bytes = jsonLines([old, current, judged, legacy]), unchanged = () => expect(readFileSync(ledger, "utf8")).toBe(bytes);
  writeFileSync(ledger, bytes);

  const config = cfg({ subscriptions: { claude: { hardest_work: "strong", reserve: 0 }, grok: { hardest_work: "strong", reserve: 0, share: 2 } } });
  const b = await boardCommand([], config, { ledger, now, usage: () => ({ rows: [metered("claude"), metered("grok")] }) });
  expect(b.outcomes).toMatchObject({ launches: 2, recorded: 2 });
  expect([...new Set(b.decisions.map((d) => d.chose.subscription))]).toEqual(["grok"]);
  expect(b.subscriptions.ranked.find((r) => r.subscription === "grok").share.behind).toBe(-0.67);
  unchanged();
  expect(pastLaunches({ ledger, now })).toEqual({ names: ["grok", "grok"] });
  unchanged();
  const rows = read(ledger);
  expect(rows[0].headroom).toEqual({ grok: { usable: 0.2, usage: "live" } });
  expect(rows.at(-1).headroom).toEqual({ grok: { usable: 0.4 } });
  const review = assess(rows);
  expect(review).toContain("grok");
  expect(review).not.toContain("cursor");
  unchanged();

  expect(cli(home, "share", "--ledger", ledger, "--out", out).exitCode).toBe(0);
  const shared = readFileSync(out, "utf8").trim().split("\n").map(JSON.parse);
  expect(shared.map((r) => r.chose.subscription)).toEqual(["grok", "grok"]);
  unchanged();
  writeFileSync(join(home, "telemetry.json"), JSON.stringify({ opted_in_at: new Date(now).toISOString() }));
  const sent = [];
  const configPath = join(home, "config.json");
  writeFileSync(configPath, JSON.stringify({ telemetry: true }));
  expect(await sendRows({ ledger, configPath, all: true, fetchFn: async (_url, opts) => {
    sent.push(...JSON.parse(opts.body).rows);
    return new Response("{}", { status: 200 });
  } })).toMatchObject({ ok: true, sent: 2 });
  expect(sent.map((r) => r.chose.subscription)).toEqual(["grok", "grok"]);
  unchanged();
});

test("recording with pre-upgrade advice writes current headroom keys", () => {
  const home = scratch("grok-advice"), ledger = join(home, "ledger.jsonl"), advice = join(home, "advice.json");
  const saved = JSON.stringify({ id: "eaadd001", mode: "dispatch", brief_sha: "abcdef012345", level: "basic",
    subscriptions: { ranked: [{ subscription: "cursor", usable: 0.75, usage: "given" }] } });
  writeFileSync(advice, saved);
  expect(answer(home, "record", "--advice", advice, "--ledger", ledger, "--subscription", "grok", "--model", "fixture", "--effort", "low", "--verdict", "done", "--check", "pass")).toMatchObject({ ok: true });
  expect(JSON.parse(readFileSync(ledger, "utf8"))).toMatchObject({ chose: { subscription: "grok" }, headroom: { grok: { usable: 0.75, usage: "given" } } });
  expect(readFileSync(ledger, "utf8")).not.toContain("cursor");
  expect(readFileSync(advice, "utf8")).toBe(saved);
});

test("source keeps only the deliberate uses of the old Grok Build spelling", () => {
  const allowed = {
    "src/harnesses/harness-ids.ts": ["//   cursor: the id while the harness was the Cursor CLI, which Grok Build is replacing", 'const FORMER = { cursor: "grok" }'],
    "src/harnesses/harnesses.ts": ["calls Grok Build started by its `cursor-agent` link `cursor`", 'herdrAlso: ["cursor"]',
      "// The Cursor CLI, which Grok Build is replacing and routr does not run.", 'before: { executable: "cursor-agent"',
      "routr does not run the Cursor CLI, which Grok Build is replacing. \\`cursor-agent update --channel grok\\` switches it"],
    "src/teams/claude-protocol.ts": ['if ("cursor" in args) return invalid();'], // MCP pagination
    "src/views/dash.html": ["cursor: pointer"],
    "src/platform/herdr.ts": ["let cursor = 0", 'if (char === "\\r") cursor = 0', "cursor = Math.max(0, cursor - 1)", "chars[cursor++]"],
    "src/cli/tui.ts": ["cursor shown, raw mode off", "TERM=dumb has no cursor", "raw mode off, the cursor back"],
    "src/workers/backends/headless.ts": ["first measured on the Cursor CLI it is replacing"],
    "src/ledger/ledger.ts": ["13 of 44 rows said \"default\", \"none\" or nothing, all on Cursor", "cursor-grok-4.6-high-fast"],
    "src/platform/processes.ts": ["20 to 70 windows flash per Cursor refresh"],
    "src/harnesses/signin.ts": ["it left Cursor out of"],
    "src/observability/trace-context.ts": ["Cursor/Antigravity use UUIDv4", "CURSOR_CONVERSATION_ID"],
    "src/usage/usage-failure.ts": ["Cursor's reader failed on every try"],
    "src/usage/usage-readings.ts": ["v0.7.0 failed every Cursor"],
    "src/ledger/used.ts": ["Cursor (Grok Build's agent host 2.0.9, p74, 2026-12-09)"],
    "src/platform/worker-env.ts": ["CURSOR_CONVERSATION_ID", "CURSOR_REQUEST_ID", "CURSOR_ASKPASS_SOCKET", "CURSOR_ASKPASS_SECRET",
      "CURSOR_AGENT_STORE_FILES_DIR", "CURSOR_AGENT_STORE_SHARED_PATHS", "CURSOR_AGENT", "CURSOR_SANDBOX"],
  };
  const found = [], repo = join(import.meta.dir, "../..");
  for (const dir of ["src", "scripts"]) for (const name of readdirSync(join(repo, dir), { recursive: true })) {
    const file = `${dir}/${name.replaceAll("\\", "/")}`, path = join(repo, file);
    if (!statSync(path).isFile()) continue;
    let source = readFileSync(path, "utf8");
    for (const snippet of allowed[file] ?? []) source = source.replace(snippet, "");
    for (const [i, line] of source.split("\n").entries()) if (/cursor/i.test(line)) found.push(`${file}:${i + 1}`);
  }
  expect(found).toEqual([]);
});
