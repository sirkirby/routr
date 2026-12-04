// A run's row: the cases an independent review raised against the first build (2026-12-04), each at the interface it
// showed at. Temporary ledgers and folders; no harness, no model.
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { appendRow, closeEntry, judgeEntry, latestRuns, launchEntry, read, unjudgedRuns } from "../src/lib/ledger.mjs";
import { closeRun, ledgerOfLaunch, note, observedIn, OBSERVED_FILE, openRun } from "../src/lib/observed.mjs";
import { headless } from "../src/lib/backend-headless.mjs";
import { recordStore } from "../src/lib/worker-record.mjs";
import { recordNext } from "../src/lib/next.mjs";
import { shareView } from "../src/lib/shares.mjs";
import { telemetryRows } from "../src/lib/telemetry.mjs";
import { warningCode } from "../src/lib/warnings.mjs";
import { recordCommand } from "./contract.mjs";
import { cfg, scratch } from "./helpers.mjs";

const advice = { id: "ab12cd34", ts: "2026-12-04T10:00:00.000Z", mode: "dispatch", question_set: "r5", provider: "typesafe", decision_model: "jev-1.14.0", brief_sha: "0123456789ab", brief_chars: 900,
  level: "standard", sure: true, between: null, work_type: "implement", high_risk: false, facts: {} };
const T0 = Date.parse("2026-12-04T10:01:00.000Z");
const fields = (over = {}) => ({ launch_id: randomUUID(), project: "acme", subscription: "codex", model: "worker-model", effort: "medium", backend: "headless", name: "w1", at: T0, ...over });

test("messages a stop dropped before they reached the worker are not rounds", () => {
  const dir = scratch("dropped");
  note(dir, "sent", { at: T0 + 1000 }); note(dir, "sent", { at: T0 + 2000 }); note(dir, "sent", { at: T0 + 3000 });
  expect(note(dir, "dropped", { at: T0 + 4000, n: 2 })).toBe(true);
  expect(observedIn(dir).sends).toEqual(["2026-12-04T10:01:01.000Z"]);
  // Sent again afterwards, as the stop's warning says to: that one is a round.
  note(dir, "sent", { at: T0 + 5000 });
  expect(observedIn(dir).sends).toHaveLength(2);
  // More dropped than were noted takes back what there is; a count that is not one is no note.
  note(dir, "dropped", { at: T0 + 6000, n: 9 });
  expect(observedIn(dir).sends).toEqual([]);
  for (const n of [0, -1, 1.5, "2", undefined]) expect(note(dir, "dropped", { n })).toBe(false);
});

test("a headless worker's turn ends are the ones its holder saw: a lost turn's stamp and an unstarted message are no time", () => {
  const dir = scratch("holder-turns");
  writeFileSync(join(dir, "state.json"), JSON.stringify({ turns: [
    { turn: 1, outcome: "no_finish", ended_at: "2026-12-04T15:00:00.000Z" }, // stamped by the next holder when it started
    { turn: 2, outcome: "finished", ended_at: "2026-12-04T15:05:00.000Z" },
    { turn: 3, outcome: "not_started", ended_at: "2026-12-04T15:06:00.000Z" },
    { turn: 4, outcome: "failed", ended_at: "2026-12-04T15:07:00.000Z" },
    { turn: 5, outcome: "stopped", ended_at: "2026-12-04T15:08:00.000Z" },
    { turn: 6 }] }));
  expect(headless.observedTurns(dir)).toEqual([{ at: "2026-12-04T15:05:00.000Z", by: "holder" }, { at: "2026-12-04T15:07:00.000Z", by: "holder" }, { at: "2026-12-04T15:08:00.000Z", by: "holder" }]);
});

test("notes that cannot be read close the row as unread, and it gives no count of rounds", () => {
  const home = scratch("unread"), dir = join(home, "w1"), ledger = join(home, "ledger.jsonl");
  mkdirSync(dir);
  const opened = openRun(advice, fields(), { ledger, dir });
  mkdirSync(join(dir, OBSERVED_FILE)); // there, and not a file routr can read
  appendRow(judgeEntry(opened, { verdict: "done", check: "pass", rounds: 2 }), ledger);
  const closed = closeRun(dir, { end: "cleaned_up", at: T0 + 9000, turns: [{ at: T0 + 5000, by: "holder" }] });
  expect(closed.observed).toMatchObject({ unread: true, sends: [], end: "cleaned_up", turns: [{ by: "holder" }] });
  expect(latestRuns(read(ledger))[0].outcome).toMatchObject({ verdict: "done", attempts: null, attempts_from: null });
});

test("a worker left ready with no task awaits no judgement; a launch with a task does", () => {
  const ready = launchEntry(null, fields()), tasked = launchEntry(advice, fields());
  expect(unjudgedRuns([ready, tasked, closeEntry(ready, { end: "cleaned_up", ended_at: T0 + 1000 })]).map((e) => e.run_id)).toEqual([tasked.run_id]);
});

test("record never writes a launch's judgement to another ledger than the launch's, and says when it finds no row", () => {
  const home = scratch("trial-ledger"), trial = join(home, "trial.jsonl"), other = join(home, "other.jsonl");
  const store = recordStore(join(home, "state")), dir = store.runDir("w1");
  mkdirSync(dir, { recursive: true });
  const f = fields(), opened = openRun(advice, f, { ledger: trial, dir });
  expect(ledgerOfLaunch(f.launch_id, { store })).toEqual({ ledger: trial });
  expect(ledgerOfLaunch(randomUUID(), { store })).toBe(null);
  expect(ledgerOfLaunch("nope", { store })).toBe(null);
  // The short form in the trial's ledger judges the row.
  expect(recordCommand({ launch: f.launch_id, ledger: trial, verdict: "done", check: "pass" }, [], cfg())).toMatchObject({ ok: true, run_id: opened.run_id });
  // With no row for the launch in the ledger it reads, the full form records a new row and always says so.
  const adviceFile = join(home, "advice.json"); writeFileSync(adviceFile, JSON.stringify(advice));
  const full = recordCommand({ launch: randomUUID(), ledger: other, advice: adviceFile, subscription: "codex", model: "worker-model", effort: "medium", verdict: "done", check: "pass", project: "acme" }, [], cfg());
  expect(full.ok).toBe(true);
  expect(full.warnings.map(warningCode)).toContain("launch_not_found");
  // While the worker's run folder still names the launch's ledger, the full form is refused anywhere else: nothing is written.
  const live = recordStore().runDir(`trial-${process.pid}`), g = fields({ name: `trial-${process.pid}` });
  mkdirSync(live, { recursive: true });
  try {
    openRun(advice, g, { ledger: trial, dir: live });
    const wrong = recordCommand({ launch: g.launch_id, ledger: other, advice: adviceFile, subscription: "codex", model: "worker-model", effort: "medium", verdict: "done", check: "pass", project: "acme" }, [], cfg());
    expect(wrong).toMatchObject({ ok: false, error: `launch ${g.launch_id} wrote its row to ${trial}, not ${other}: record it there with --ledger ${trial}` });
    expect(read(other).some((e) => e.launch_id === g.launch_id)).toBe(false);
  } finally { rmSync(live, { recursive: true, force: true }); }
  // A level that is not one is refused in both forms, never read as the advised one.
  for (const args of [{ launch: f.launch_id, ledger: trial }, { ledger: other, advice: adviceFile, subscription: "codex", model: "worker-model", effort: "medium" }])
    expect(recordCommand({ ...args, verdict: "done", check: "pass", level: "strnog" }, [], cfg())).toMatchObject({ ok: false, error: "--level takes basic|standard|strong" });
});

test("launch's record template is the short form only when its row was written", () => {
  const o = { advice: "/tmp/advice.json", subscription: "codex", model: "m", effort: "low" }, id = "aaaa1111-0000-4000-8000-000000000000";
  expect(recordNext(o, { launchId: id, row: true }).template).toBe(`routr record --launch ${id} --level <level> --verdict <done|partial|blocked> --check <pass|fail|none> --cause <execution|brief|scope|review|launch|unknown|none>`);
  const full = recordNext(o, { launchId: id, row: false }).template;
  expect(full).toContain(`--launch ${id} --advice /tmp/advice.json`);
  expect(full).toContain("--subscription codex --model m --effort low");
  expect(recordNext(o, {}).template).not.toContain("--launch");
});

test("what telemetry sends for a run is its judgement as recorded: a closing line written later changes nothing sent", () => {
  const start = launchEntry(advice, fields());
  const judged = { ...judgeEntry(start, { verdict: "done", check: "pass", causes: ["none"], rounds: 1 }), ts: "2026-12-04T10:20:00.000Z" };
  const closed = closeEntry(start, { sends: [T0 + 60000], end: "cleaned_up", ended_at: T0 + 120000 });
  const before = telemetryRows([start, judged], "install"), after = telemetryRows([start, judged, closed], "install");
  expect(after).toEqual(before);
  expect(before).toHaveLength(1);
  expect(before[0].outcome.attempts).toBe(1);
  // A reader of the joined run sees the count follow the run; what was sent under the row's key is unchanged.
  expect(latestRuns([start, judged, closed])[0].outcome.attempts).toBe(2);
  // An unjudged run, and a judged run with no advice, send nothing.
  expect(telemetryRows([start, closed, launchEntry(null, fields())], "install")).toEqual([]);
});

test("the ledger is read for the launch share only when a share applies", () => {
  let reads = 0;
  const launches = () => { reads++; return { counts: { a: 1 } }; };
  const ranked = [{ subscription: "a", use: "normal", class: "metered", usable: 0.5 }, { subscription: "b", use: "normal", class: "metered", usable: 0.5 }];
  expect(shareView(ranked, launches, { a: {}, b: {} })).toBe(null);          // no account has a share
  expect(shareView(ranked.slice(0, 1), launches, { a: { share: 2 } })).toBe(null); // one account: nothing to split
  expect(reads).toBe(0);
  expect(shareView(ranked, launches, { a: { share: 1 }, b: { share: 1 } })).toMatchObject({ due: "b" });
  expect(reads).toBe(1);
});
