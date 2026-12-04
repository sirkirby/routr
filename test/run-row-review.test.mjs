// A run's row: the cases an independent review raised against the first build (2026-12-04), each at the interface it
// showed at. Temporary ledgers and folders; no harness, no model.
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { appendRow, closeEntry, judgeEntry, latestRuns, launchEntry, read, roundsOf, unjudgedRuns } from "../src/lib/ledger.mjs";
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
  // One stop drops its messages once, however many commands asked for it and noted the same answer.
  const two = scratch("dropped-twice");
  note(two, "sent", { at: T0 + 1000 }); note(two, "sent", { at: T0 + 2000 });
  note(two, "dropped", { at: T0 + 3000, n: 1, of: 4 }); note(two, "dropped", { at: T0 + 3001, n: 1, of: 4 });
  expect(observedIn(two).sends).toHaveLength(1);
  note(two, "sent", { at: T0 + 4000 }); note(two, "dropped", { at: T0 + 5000, n: 1, of: 5 }); // a later holder's stop is another
  expect(observedIn(two).sends).toHaveLength(1);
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
  const run = latestRuns(read(ledger))[0];
  expect(run.outcome).toMatchObject({ verdict: "done", attempts: 2 }); // as the lead judged
  expect(roundsOf(run)).toBe(null);                                     // the run's own: not known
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
  mkdirSync(live, { recursive: true, mode: 0o700 }); // routr's own folders are the owner's alone
  try {
    openRun(advice, g, { ledger: trial, dir: live });
    const wrong = recordCommand({ launch: g.launch_id, ledger: other, advice: adviceFile, subscription: "codex", model: "worker-model", effort: "medium", verdict: "done", check: "pass", project: "acme" }, [], cfg());
    expect(wrong).toMatchObject({ ok: false, error: `launch ${g.launch_id} wrote its row to ${trial}, not ${other}: record it there with --ledger ${trial}` });
    expect(read(other).some((e) => e.launch_id === g.launch_id)).toBe(false);
  // A copy of the trial's ledger holds the row too: the judgement still belongs where the worker's folder says.
    const copy = join(home, "copy.jsonl"); writeFileSync(copy, readFileSync(trial, "utf8"));
    expect(recordCommand({ launch: g.launch_id, ledger: copy, verdict: "done", check: "pass" }, [], cfg())).toMatchObject({ ok: false, error: `launch ${g.launch_id} wrote its row to ${trial}, not ${copy}: record it there with --ledger ${trial}` });
    expect(read(copy)).toHaveLength(read(trial).length);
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
  // The run went on to a second round after the judgement: that is in what routr saw, not in what was judged or sent.
  const run = latestRuns([start, judged, closed])[0];
  expect([run.outcome.attempts, roundsOf(run)]).toEqual([1, 2]);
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

test("a model id is never a path or an address, and a line is safe to append to a ledger that cannot be read", () => {
  const e = launchEntry({ ...advice, decision_model: "file:///Users/someone/private" }, fields({ model: "https://example.invalid/m", effort: "C:\\x" }));
  expect([e.decision_model, e.chose.model, e.chose.effort]).toEqual([null, null, null]);
  expect(launchEntry({ ...advice, decision_model: "clef-flash:9b-q8_0" }, fields({ model: "us.anthropic.claude:0" }))).toMatchObject({ decision_model: "clef-flash:9b-q8_0", chose: { model: "us.anthropic.claude:0" } });
  expect(launchEntry(advice, fields({ model: "models/../private/fixture.bin" })).chose.model).toBe(null);
  // A hand edit of a launch's row does not reach the judgement written from it.
  const edited = { ...launchEntry(advice, fields()), project: "/private/fixture/repo", decision_model: "file:///private/fixture/decision" };
  edited.chose = { ...edited.chose, model: "/private/fixture/models/model" };
  const j = judgeEntry(edited, { verdict: "done", check: "pass" });
  expect([j.project, j.decision_model, j.chose.model]).toEqual([null, null, null]);
  expect(JSON.stringify(j)).not.toContain("private");
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    const file = join(scratch("write-only"), "ledger.jsonl"), start = launchEntry(advice, fields());
    writeFileSync(file, JSON.stringify(start) + "\n" + JSON.stringify(judgeEntry(start, { verdict: "done", check: "pass" }))); // no last newline
    chmodSync(file, 0o200);
    try { expect(appendRow(closeEntry(start, { end: "cleaned_up", ended_at: T0 + 5000 }), file)).toBe(true); } finally { chmodSync(file, 0o600); }
    expect(read(file)).toHaveLength(3);
  }
});

test("record refuses a flag given twice or with no value, and does not compare an effort the launch never passed", () => {
  const home = scratch("record-flags"), ledger = join(home, "ledger.jsonl");
  const f = fields({ effort: null, model: "sonnet", subscription: "claude" });
  expect(appendRow(launchEntry(advice, f), ledger)).toBe(true);
  expect(read(ledger)[0].chose).toMatchObject({ effort: null }); // launch passed none: what the harness used is not known
  const base = { launch: f.launch_id, ledger, verdict: "done", check: "pass" };
  expect(recordCommand({ ...base, project: "" }, [], cfg())).toMatchObject({ ok: false, error: "--project requires a value" });
  expect(recordCommand({ ...base, level: "" }, [], cfg())).toMatchObject({ ok: false, error: "--level requires a value" });
  expect(recordCommand({ ...base, repeated_flag: "--level" }, [], cfg())).toMatchObject({ ok: false, error: "--level was given more than once" });
  for (const flag of ["attempts", "seconds", "report"]) expect(recordCommand({ ...base, [flag]: "" }, [], cfg())).toMatchObject({ ok: false, error: `--${flag} requires a value` });
  expect(recordCommand({ ...base, effort: "default", model: "sonnet" }, [], cfg())).toMatchObject({ ok: true });
  expect(recordCommand({ ...base, model: "opus" }, [], cfg())).toMatchObject({ ok: false });
  // A count routr could not make is said, so the lead can give it: here a worker left ready, handed no task.
  const ready = fields({ name: "ready" });
  appendRow(launchEntry(null, ready), ledger);
  const said = recordCommand({ launch: ready.launch_id, ledger, verdict: "blocked", check: "none" }, [], cfg());
  expect(said.ok).toBe(true);
  expect(said.warnings.map(warningCode)).toContain("attempts_unknown");
  expect(recordCommand({ launch: ready.launch_id, ledger, verdict: "blocked", check: "none", attempts: "1" }, [], cfg()).warnings.map(warningCode)).not.toContain("attempts_unknown");
});
