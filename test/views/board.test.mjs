// `routr board`: the room each account has from what routr keeps, served without a harness call, launch and judgement rows, scope by a folder's project, counts by the ledger's rules, and what fails open.
import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileStore } from "../../src/usage/usage-readings.ts";
import { summarize } from "../../src/usage/usage.ts";
import { CACHE_DIR } from "../../src/platform/state-files.ts";
import { cliEnv, SCRIPT } from "../helpers.mjs";
import { boardCommand, DECISIONS_MAX } from "../../src/views/board.ts";
import { closeEntry, judgeEntry, launchEntry, projectName } from "../../src/ledger/ledger.ts";
import { cfg, scratch } from "../helpers.mjs";

const NOW = 1_800_000_000; // seconds

// Board's own wiring: what routr keeps (usage-readings.ts, whose tests cover keeping, claiming and serving), as rows.
test("board ranks what routr keeps, with no harness called: a kept 'not signed in' answer leaves one out, a missing reading is not_read_yet", async () => {
  const was = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = process.env.USERPROFILE = scratch("board-home"); // its own sign-in answers, read by no other test
  try { await boardKept(); } finally { for (const [k, v] of Object.entries(was)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
});
async function boardKept() {
  const store = fileStore(), now = Date.now() / 1000;
  store.put("claude", { source: "claude /usage", takenAt: now - 60, windows: [{ name: "seven_day", usedPct: 40, windowMin: 10080, resetsAt: now + 86400 }] }, undefined);
  mkdirSync(CACHE_DIR(), { recursive: true });
  writeFileSync(join(CACHE_DIR(), "signed-in.json"), JSON.stringify({ codex: { ts: now, state: "no" } }));
  const config = cfg({ subscriptions: { claude: { reserve: 0, hardest_work: "strong" }, codex: { reserve: 0, hardest_work: "strong" }, agy: { reserve: 0, hardest_work: "strong" } } });
  const b = await boardCommand([], config, { ledger: join(scratch("board-kept"), "none.jsonl") });
  expect(b.subscriptions.ranked.map((r) => [r.subscription, r.usage, r.age_sec >= 60])).toEqual([["claude", "live", true], ["agy", "unknown", false]]);
  expect(b.subscriptions.excluded).toEqual([{ subscription: "codex", why: expect.stringContaining("not signed in") }]);
  expect(b.unavailable.map((u) => [u.subscription, u.code])).toEqual([["agy", "not_read_yet"]]);
}

const launch = (over) => launchEntry({ id: "ab12cd34", level: "strong", sure: true, work_type: "review" },
  { launch_id: randomUUID(), at: Date.parse("2026-11-04T10:00:00Z"), subscription: "codex", model: "m", effort: "high", project: "myco", backend: "terminal", name: "rev", ...over });
const run = (over) => ({ ts: "2026-11-04T11:00:00Z", run_id: randomUUID(), launch_id: null, project: "myco", id: "ab12cd34",
  advised: { level: "strong" }, chose: { subscription: "codex", model: "m", effort: "high", effort_from: "given", level: "strong" },
  outcome: { verdict: "done", check: "pass", seconds: null, attempts: 1, causes: null, note: "the recorder's own words" }, ...over });

// ---- the command ------------------------------------------------------------------------------------------------------
function world() {
  const dir = scratch("board"), repo = join(dir, "myco"), ledger = join(dir, "ledger.jsonl");
  mkdirSync(join(repo, ".git"), { recursive: true });
  return { dir, repo, ledger, rows: [] };
}
const usageOk = () => ({ rows: [summarize({ pool: "claude", source: "claude /usage", ts: NOW, windows: [{ name: "five_hour", usedPct: 20 }], nowSec: NOW })], refreshing: false });
const config = cfg({ subscriptions: { claude: { reserve: 0, use: "normal", hardest_work: "strong" } } });

test("board scopes to the folder's repository, counts by the ledger's rules before the display limit, and never prints a note", async () => {
  const w = world(), now = Date.parse("2026-11-04T12:00:00Z");
  const a = launch({ project: "myco" }), other = launch({ project: "elsewhere" });
  // A run and its revision count once; a run first recorded 8 days ago is outside the window.
  const first = { ...judgeEntry(a, { verdict: "partial", check: "fail", attempts: 1, causes: ["execution"], note: "SECRET-NOTE" }), ts: "2026-11-04T11:00:00Z" };
  const revised = { ...first, ts: "2026-11-04T11:30:00Z", outcome: { verdict: "done", check: "pass", attempts: 2, causes: ["execution"], note: "SECRET-NOTE" } };
  const old = run({ ts: "2026-10-27T11:00:00Z", chose: { level: "basic" } });
  const many = Array.from({ length: DECISIONS_MAX + 5 }, (_, i) => run({ id: "11110000", ts: `2026-11-04T0${i % 9}:00:00Z`, outcome: { verdict: "done", check: "pass", attempts: 1, causes: [], note: null } }));
  writeFileSync(w.ledger, [a, other, first, revised, old, ...many, run({ project: "elsewhere" })].map((r) => JSON.stringify(r)).join("\n") + "\n");
  const b = await boardCommand(["--cwd", join(w.repo)], config, { usage: usageOk, ledger: w.ledger, now });
  expect([b.ok, b.project, b.level, b.decisions.length]).toEqual([true, projectName(w.repo), "basic", DECISIONS_MAX]);
  expect(b.decisions.find((d) => d.launch_id === a.launch_id)).toMatchObject({ run_id: first.run_id, outcome: { verdict: "done", check: "pass", attempts: 2 } });
  expect(b.decisions.some((d) => d.launch_id === other.launch_id)).toBe(false);
  // 1 launch; runs first recorded in 7 days: the revised one and the 55; first time: the 55 (done, pass, 1, no causes).
  expect(b.outcomes).toEqual({ launches: 1, unjudged: 0, recorded: DECISIONS_MAX + 6, done_first_time: DECISIONS_MAX + 5, level_changed: 0, check_failed: 0 });
  expect(b.subscriptions.ranked.map((r) => r.subscription)).toEqual(["claude"]);
  expect(JSON.stringify(b)).not.toContain("SECRET-NOTE");
});

test("board fails open: an unreadable ledger is said, its numbers null, never zero; bad input is refused", async () => {
  const w = world(); mkdirSync(w.ledger); // a folder where the ledger file should be: unreadable
  const b = await boardCommand([], config, { usage: usageOk, ledger: w.ledger });
  expect([b.ok, b.unavailable.map((u) => u.part).sort(), b.outcomes]).toEqual([true, ["ledger"], { launches: null, unjudged: null, recorded: null, done_first_time: null, level_changed: null, check_failed: null }]);
  const broken = await boardCommand([], config, { usage: () => { throw new Error("x"); }, ledger: join(w.dir, "none.jsonl") });
  expect([broken.ok, broken.subscriptions, broken.unavailable[0].code, broken.unavailable[0].why]).toEqual([true, null, "internal_error", "routr could not rank its kept usage readings"]);
  expect(broken.next.filter((n) => /capacity/i.test(n.why))).toEqual([]); // board's contract: no recovery step when ranking fails
  for (const [args, why] of [[["--cwd"], "takes a folder"], [["--cwd", w.repo, "--cwd", w.repo], "more than once"], [["--level", "strong"], "unknown flag"], [["--cwd", join(w.dir, "gone")], "is not a folder"]]) {
    const r = await boardCommand(args, config, { usage: usageOk, ledger: w.ledger });
    expect([r.ok, r.error]).toEqual([false, expect.stringContaining(why)]);
  }
  // A line that is JSON but not a row (a hand edit) is skipped, as one that does not parse.
  const odd = join(w.dir, "odd.jsonl"); writeFileSync(odd, `null\n[1]\n7\n${JSON.stringify(run({}))}\n`);
  const read = await boardCommand([], config, { usage: usageOk, ledger: odd });
  expect([read.ok, read.decisions.length, read.unavailable]).toEqual([true, 1, []]);
  // On the command line, a global flag cannot take --cwd as its value and leave every project's board.
  for (const extra of [["--headroom", "--cwd"], ["--config", "--cwd"]]) {
    const cli = Bun.spawnSync([process.execPath, SCRIPT, "board", ...extra, w.repo], { env: cliEnv(scratch("board-cli")) });
    const out = JSON.parse(cli.stdout.toString());
    expect([out.ok, out.error]).toEqual([false, expect.stringContaining("--cwd cannot be a value")]);
  }
});

test("board keeps legacy judgements separate and counts open and closed runs with no judgement once each", async () => {
  const w = world(), now = Date.parse("2026-11-04T12:00:00Z"), project = projectName(w.repo);
  const open = launch({ project }), closed = launch({ project }), done = launch({ project, at: now - 8 * 86400000 });
  const here = run({ project }), there = launch({ project: "elsewhere" });
  const judged = { ...judgeEntry(done, { verdict: "done", check: "pass", attempts: 1, causes: ["none"] }), ts: "2026-11-04T11:00:00Z" };
  const finish = (r) => ({ ...closeEntry(r, { end: "cleaned_up", ended_at: now }), ts: "2026-11-04T12:00:00Z" });
  writeFileSync(w.ledger, [open, closed, finish(closed), done, judged, finish(judged), here, there].map((r) => JSON.stringify(r)).join("\n") + "\n");
  const board = await boardCommand(["--cwd", w.repo], config, { usage: usageOk, ledger: w.ledger, now });
  expect(board.outcomes).toEqual({ launches: 2, unjudged: 2, recorded: 2, done_first_time: 1, level_changed: 0, check_failed: 0 });
  for (const r of [open, closed]) expect(board.decisions.find((d) => d.run_id === r.run_id)).toMatchObject({
    name: "rev", launch_id: r.launch_id, launched_at: "2026-11-04T10:00:00.000Z", recorded_at: null, outcome: null,
  });
  expect(board.decisions.find((d) => d.launch_id === done.launch_id)).toMatchObject({ run_id: done.run_id, recorded_at: "2026-11-04T11:00:00.000Z" });
  expect(board.decisions.find((d) => d.run_id === here.run_id)).toMatchObject({ launch_id: null, launched_at: null });
  expect(board.decisions.map((d) => d.run_id).sort()).toEqual([open.run_id, closed.run_id, done.run_id, here.run_id].sort());
});

test("board keeps file order at the display boundary and counts the full history", async () => {
  const w = world(), now = Date.parse("2026-11-04T12:00:00Z");
  const rows = Array.from({ length: 10000 }, () => run({ ts: "2026-11-04T10:00:00Z" }));
  rows.at(-1).ts = "2026-11-04T11:00:00Z";
  writeFileSync(w.ledger, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  const b = await boardCommand([], config, { usage: usageOk, ledger: w.ledger, now });
  expect(b.decisions.map((r) => r.run_id)).toEqual([rows.at(-1), ...rows.slice(0, DECISIONS_MAX - 1)].map((r) => r.run_id));
  expect(b.outcomes.recorded).toBe(rows.length);
});
