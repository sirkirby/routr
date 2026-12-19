// A run's row from launch to judgement (ledger.ts) and the notes it is filled from (observed.ts): the shapes every
// command that writes or reads a run shares.
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendRow, closeEntry, isJudged, judgeEntry, judgedRuns, latestRuns, launchEntry, observedOf, read, roundsOf, runOfLaunch, unjudgedRuns } from "../../src/ledger/ledger.ts";
import { FIRST_REPORT_DAYS, FIRST_REPORT_RUNS, firstReportMinutes, levelReview, firstReports, firstTime, launchesWithin, within, workTypeOf } from "../../src/ledger/assessment.ts";
import { closeRun, note, observedIn, OBSERVED_FILE, openRun, roundsSoFar, rowLink, runIn } from "../../src/ledger/observed.ts";

const LAUNCH = "0f0e0d0c-0b0a-4a09-8807-060504030201", OTHER = "1f0e0d0c-0b0a-4a09-8807-060504030201";
const advice = { id: "ab12cd34", ts: "2026-12-04T10:00:00.000Z", mode: "dispatch", question_set: "q9", provider: "typesafe", decision_model: "jev-1.14.0", brief_sha: "0123456789ab", brief_chars: 900,
  level: "standard", sure: true, between: null, work_type: "implement", high_risk: false, facts: { tiny: { p: 0.1 }, secret: { p: "x" } },
  subscriptions: { ranked: [{ subscription: "codex", usable: 0.9, usage: "live" }] } };
const T0 = Date.parse("2026-12-04T10:01:00.000Z");
const launched = (over = {}) => launchEntry(advice, { launch_id: LAUNCH, project: "routr", subscription: "codex", model: "gpt-6.2-sol", effort: "medium", backend: "pane", name: "builder", at: T0, ...over });

test("a launch's row holds the reading and the choice, no judgement, and nothing that is not its shape", () => {
  const e = launched();
  expect(e).toMatchObject({ launch_id: LAUNCH, project: "routr", id: "ab12cd34", brief_sha: "0123456789ab", outcome: null,
    advised: { level: "standard", work_type: "implement", facts: { tiny: 0.1 } },
    chose: { subscription: "codex", model: "gpt-6.2-sol", effort: "medium", effort_from: "given", level: null },
    observed: { backend: "pane", name: "builder", launched_at: "2026-12-04T10:01:00.000Z", sends: [], turns: [], ended_at: null, end: null } });
  expect(e.run_id).toMatch(/^[0-9a-f-]{36}$/);
  expect(isJudged(e)).toBe(false);
  const odd = launched({ project: "a/b", subscription: "Not A Name", model: "has space", backend: "cloud", name: "Bad Name" });
  expect(odd).toMatchObject({ project: null, chose: { subscription: null, model: null }, observed: { backend: null, name: null } });
  expect(() => launchEntry(advice, { launch_id: "nope" })).toThrow();
});

test("a launch with no task has a row with no advice, and an adopted agent's model and effort are not known", () => {
  const e = launchEntry(null, { launch_id: LAUNCH, project: "routr", subscription: "claude", model: null, effort: null, backend: "pane", name: "ready-one", at: T0 });
  expect(e).toMatchObject({ id: null, advised: null, brief_sha: null, headroom: {}, chose: { subscription: "claude", model: null, effort: null, effort_from: null, level: null }, outcome: null });
});

const joined = (...lines) => latestRuns(lines)[0];
const at = (line, ts) => ({ ...line, ts });

test("each kind of line owns its part: a closing line holds what routr saw and nothing else, a judgement never holds it", () => {
  const start = launched();
  const closed = closeEntry(start, { sends: ["2026-12-04T10:20:00Z"], turns: [{ at: "2026-12-04T10:15:00Z", by: "seen" }, { at: "2026-12-04T10:30:00Z", by: "holder" }], ended_at: "2026-12-04T10:40:00Z", end: "cleaned_up" });
  expect(Object.keys(closed).sort()).toEqual(["launch_id", "observed", "run_id", "ts"]);
  expect(closed.observed).toMatchObject({ backend: "pane", name: "builder", launched_at: "2026-12-04T10:01:00.000Z", end: "cleaned_up" });
  const judged = judgeEntry(start, { verdict: "done", check: "pass", causes: ["none"], level: "strong", note: "ok", subagents: ["check → basic → model"] });
  expect(judged).not.toHaveProperty("observed");
  expect(judged).toMatchObject({ run_id: start.run_id, launch_id: LAUNCH, project: "routr", id: "ab12cd34", brief_sha: "0123456789ab", advised: start.advised, headroom: start.headroom,
    chose: { ...start.chose, level: "strong" }, outcome: { verdict: "done", check: "pass", note: "ok" } });
  // A hand edit of the row is not copied into routr's lines or the lead's: neither holds a field it does not own.
  const edited = { ...start, report: "private report text", chose: { ...start.chose, model: "C:/Users/someone/private", stray: { text: "private" } }, headroom: { codex: { usable: 0.9, usage: "live", note: "private" } } };
  expect(JSON.stringify(closeEntry(edited, { end: "stopped", ended_at: T0 + 1000 }))).not.toContain("private");
  const j = judgeEntry(edited, { verdict: "done", check: "pass" });
  expect(j).not.toHaveProperty("report");
  expect(j.chose).not.toHaveProperty("stray");
  expect(j.headroom).toEqual({ codex: { usable: 0.9, usage: "live" } });
});

test("a run is its lines joined, in every order they can be written", () => {
  const start = launched();
  const closed = at(closeEntry(start, { sends: ["2026-12-04T10:20:00Z"], turns: [{ at: "2026-12-04T10:15:00Z" }], ended_at: "2026-12-04T10:40:00Z", end: "cleaned_up" }), "2026-12-04T10:40:00.000Z");
  const judged = at(judgeEntry(start, { verdict: "done", check: "pass", causes: ["none"], level: "strong", note: "ok", subagents: ["check → basic → model"], attempts: 2 }), "2026-12-04T10:32:00.000Z");
  for (const order of [[start, closed, judged], [start, judged, closed]]) {
    const runs = latestRuns(order);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ ts: judged.ts, outcome: { verdict: "done", check: "pass", note: "ok", attempts: 2 }, chose: { level: "strong", model: "gpt-6.2-sol" }, subagents: judged.subagents,
      advised: start.advised, observed: { end: "cleaned_up", ended_at: "2026-12-04T10:40:00.000Z", sends: ["2026-12-04T10:20:00.000Z"] } });
  }
  expect(roundsOf(joined(start, closed))).toBe(2);
  // A revision replaces the judgement: a cleared note, cleared subagents, a changed level.
  const revised = at(judgeEntry(joined(start, judged, closed), { verdict: "partial", check: "fail", level: "basic", note: null, subagents: [] }), "2026-12-04T11:00:00.000Z");
  expect(joined(start, judged, closed, revised)).toMatchObject({ ts: revised.ts, outcome: { verdict: "partial", note: null }, chose: { level: "basic" }, subagents: [], observed: { end: "cleaned_up" } });
  // A revision that gives no note keeps the one there.
  expect(judgeEntry(joined(start, judged), { verdict: "done", check: "pass" }).outcome.note).toBe("ok");
  // An unjudged line cannot take a judgement away, and a line of another kind of thing is not a run's.
  expect(joined(start, judged, { ...start, ts: "2026-12-04T12:00:00.000Z" }).outcome).toMatchObject({ verdict: "done" });
});

test("a judgement written from an older reading cannot undo how the run ended", () => {
  const start = launched();
  const cleaned = at(closeEntry(start, { sends: ["2026-12-04T10:12:00Z"], end: "cleaned_up", ended_at: "2026-12-04T10:30:00Z" }), "2026-12-04T10:30:00.000Z");
  // record read the run while it was still open, and its line lands after cleanup's.
  const stale = at(judgeEntry(start, { verdict: "done", check: "pass", rounds: 2 }), "2026-12-04T10:30:01.000Z");
  const run = joined(start, cleaned, stale);
  expect(run.observed).toMatchObject({ end: "cleaned_up", sends: ["2026-12-04T10:12:00.000Z"] });
  expect(run.outcome).toMatchObject({ verdict: "done", attempts: 2 });
});

test("the judgement takes routr's count where the lead gives none, and the lead's where it does; a level is one of the three", () => {
  const run = joined(launched(), closeEntry(launched(), { sends: ["2026-12-04T10:20:00Z", "2026-12-04T10:25:00Z"], end: "cleaned_up", ended_at: "2026-12-04T10:26:00Z" }));
  const open = launched();
  const j = judgeEntry(open, { verdict: "partial", check: "fail", causes: ["execution"], cause_details: ["copied-existing-code"], rounds: 3 });
  expect(j.outcome).toMatchObject({ verdict: "partial", check: "fail", attempts: 3, attempts_from: "counted", causes: ["execution"], cause_details: ["copied-existing-code"], note: null });
  expect(j.outcome.seconds).toBeGreaterThan(0);
  expect(j.chose.level).toBe("standard"); // not given: the advised level, as record always did
  expect(judgeEntry(open, { verdict: "done", check: "pass", attempts: 1, seconds: 60, rounds: 3 }).outcome).toMatchObject({ attempts: 1, attempts_from: "given", seconds: 60 });
  expect(judgeEntry(open, { verdict: "done", check: "pass", rounds: null }).outcome).toMatchObject({ attempts: null, attempts_from: null });
  expect(run.observed.sends).toHaveLength(0); // each launched() is its own run: the closing line above belongs to another
  for (const bad of [{ causes: ["nonsense"] }, { level: "strnog" }, { verdict: "fine" }, { check: "ok" }]) expect(() => judgeEntry(open, { verdict: "done", check: "pass", ...bad })).toThrow();
});

test("attempts are the rounds when the lead judged; the whole run's rounds are its closed row's", () => {
  const start = launched();
  const t = (m) => `2026-12-04T10:${m}:00.000Z`;
  const close = (m, o) => at(closeEntry(start, { ended_at: t(m), end: "cleaned_up", ...o }), t(m));
  const judge = (m, o) => at(judgeEntry(start, { verdict: "done", check: "pass", ...o }), t(m));
  // Judged after one follow-up; one more message, then cleanup. The judgement says two, the run had three.
  const run = joined(start, judge(20, { rounds: 2 }), close(30, { sends: [t(10), t(25)] }));
  expect(run.outcome).toMatchObject({ attempts: 2, attempts_from: "counted" });
  expect(roundsOf(run)).toBe(3);
  // The order the two lines were written in changes neither.
  const other = joined(start, close(30, { sends: [t(10), t(25)] }), judge(31, { rounds: 3 }));
  expect([other.outcome.attempts, roundsOf(other)]).toEqual([3, 3]);
  // The lead's own count is the lead's; unknown stays unknown; a closed row with no count gives none.
  expect(joined(start, judge(20, { attempts: 1, rounds: 2 }), close(30, { sends: [t(10)] })).outcome).toMatchObject({ attempts: 1, attempts_from: "given" });
  expect(joined(start, judge(20, { rounds: null }), close(30, { sends: [t(10)] })).outcome).toMatchObject({ attempts: null, attempts_from: null });
  expect(roundsOf(joined(start, close(30, { unread: true })))).toBe(null);
  expect(roundsOf(joined(start, close(30, { sends: Array.from({ length: 201 }, (_, i) => T0 + i) })))).toBe(null);
  expect(firstTime(joined(start, judge(20, { rounds: 1, causes: ["none"] }), close(30, { sends: [t(25)] })))).toBe(true); // accepted first time; tidied afterwards
  // A row from before this change is left as it is, revision by revision.
  const old = { run_id: "2f0e0d0c-0b0a-4a09-8807-060504030201", ts: "2026-11-01T00:00:00.000Z", chose: { level: "basic" }, outcome: { verdict: "done", check: "pass", attempts: 4 } };
  expect(joined(old, { ...old, ts: "2026-11-02T00:00:00.000Z" })).toEqual({ ...old, ts: "2026-11-02T00:00:00.000Z" });
});

test("a closing line is used only for the run it closes: a damaged one, or one with no launch before it, changes nothing", () => {
  const start = launched();
  const good = closeEntry(start, { sends: [T0 + 1000], end: "cleaned_up", ended_at: T0 + 5000 });
  const damaged = { ts: "2026-12-04T11:00:00.000Z", run_id: start.run_id, launch_id: LAUNCH, observed: { ended_at: "damaged" } };
  expect(joined(start, good, damaged).observed).toMatchObject({ end: "cleaned_up", sends: ["2026-12-04T10:01:01.000Z"] });
  expect(joined(start, { ...good, launch_id: OTHER }).observed.end).toBe(null);
  // A closing line alone is no run: nothing to judge, nothing to count as a launch.
  expect(latestRuns([good])).toEqual([]);
  expect(runOfLaunch([good], LAUNCH)).toBe(null);
  expect(launchesWithin([good], { now: T0 + 6000 })).toEqual([]);
  expect(unjudgedRuns([good])).toEqual([]);
  // A whole judgement recorded with --launch when there was no launch row (the full form) is found by its launch.
  const full = { run_id: "2f0e0d0c-0b0a-4a09-8807-060504030201", launch_id: LAUNCH, chose: { subscription: "codex" }, outcome: { verdict: "done", check: "pass" } };
  expect(runOfLaunch([full], LAUNCH)).toEqual(full);
  expect(runOfLaunch([{ run_id: full.run_id, launch_id: LAUNCH, outcome: { verdict: "done" } }], LAUNCH)).toBe(null);
});

test("what routr saw is checked field by field, cut at its bound with a mark, and reads nothing it did not see", () => {
  const o = observedOf({ backend: "terminal", name: "w", launched_at: T0, sends: ["x", 5, "2026-12-04T10:20:00Z"], turns: [{ at: "nope" }, { at: "2026-12-04T10:30:00Z", by: "other", outside: true }], ended_at: "2026-12-04T11:00:00Z", end: "vanished" });
  expect(o).toEqual({ backend: "terminal", name: "w", launched_at: "2026-12-04T10:01:00.000Z", sends: ["1970-01-01T00:00:00.005Z", "2026-12-04T10:20:00.000Z"], turns: [{ at: "2026-12-04T10:30:00.000Z", by: "seen", outside: true }], ended_at: null, end: null });
  expect(observedOf({ sends: Array.from({ length: 250 }, (_, i) => T0 + i) })).toMatchObject({ truncated: true });
  expect(observedOf({ sends: Array.from({ length: 250 }, (_, i) => T0 + i) }).sends).toHaveLength(200);
  expect(observedOf(null)).toBe(null);
  expect(roundsOf({})).toBe(null);
});

test("reports count judged runs, say how many are not, and a row from before launches wrote rows is judged", () => {
  const old = { ts: "2026-11-01T00:00:00.000Z", run_id: "2f0e0d0c-0b0a-4a09-8807-060504030201", launch_id: null, outcome: { verdict: "done", check: "pass" } };
  const open = launched(), done = launched({ launch_id: OTHER });
  const rows = [old, open, done, judgeEntry(done, { verdict: "done", check: "pass" })];
  expect(judgedRuns(rows).map((e) => e.run_id)).toEqual([old.run_id, done.run_id]);
  expect(unjudgedRuns(rows).map((e) => e.run_id)).toEqual([open.run_id]);
  expect(runOfLaunch(rows, OTHER).outcome.verdict).toBe("done");
  expect(runOfLaunch(rows, "nope")).toBe(null);
  expect(runOfLaunch(rows, "3f0e0d0c-0b0a-4a09-8807-060504030201")).toBe(null);
});

test("the launches of the window are counted once each by the launch's own time, whatever was written later", () => {
  const now = T0 + 3 * 86400000;
  const inWindow = launched(), late = { ...judgeEntry(inWindow, { verdict: "done", check: "pass" }), ts: new Date(now).toISOString() };
  const tooOld = launched({ launch_id: OTHER, at: now - 8 * 86400000 });
  const future = launched({ launch_id: "4f0e0d0c-0b0a-4a09-8807-060504030201", at: now + 3600000 });
  const noLaunch = { ts: new Date(now).toISOString(), run_id: "5f0e0d0c-0b0a-4a09-8807-060504030201", launch_id: null, chose: { subscription: "codex" }, outcome: { verdict: "done", check: "pass" } };
  expect(launchesWithin([inWindow, tooOld, future, noLaunch, late], { now }).map((e) => e.launch_id)).toEqual([LAUNCH]);
});

test("a row is one appended line, and a ledger that cannot be written is said, not thrown", () => {
  const dir = mkdtempSync(join(tmpdir(), "routr-rows-")), file = join(dir, "sub", "ledger.jsonl");
  expect(appendRow(launched(), file)).toBe(true);
  expect(appendRow(closeEntry(launched(), { end: "lost", ended_at: T0 + 1000 }), file)).toBe(true);
  expect(readFileSync(file, "utf8").split("\n").filter(Boolean)).toHaveLength(2);
  expect(read(file)[1].observed).toMatchObject({ end: "lost" });
  writeFileSync(join(dir, "plain"), "x");
  expect(appendRow(launched(), join(dir, "plain", "ledger.jsonl"))).toBe(false);
});

test("notes in a run folder become the row's sends and turns; a turn two waits both saw counts once, at its earlier time", () => {
  const dir = mkdtempSync(join(tmpdir(), "routr-notes-"));
  expect(observedIn(dir)).toEqual({ sends: [], fixes: [], turns: [], ended: null });
  expect(note(dir, "turn", { at: T0 + 60000, by: "seen", turn: 1 })).toBe(true);
  expect(note(dir, "turn", { at: T0 + 50000, by: "seen", turn: 1 })).toBe(true);
  expect(note(dir, "sent", { at: T0 + 70000 })).toBe(true);
  expect(note(dir, "turn", { at: "2026-12-04T10:03:00.000Z", by: "holder", turn: 2 })).toBe(true);
  expect(note(dir, "turn", { at: T0 + 200000, outside: true })).toBe(true);
  expect(note(dir, "typed", {})).toBe(false);
  expect(note(dir, "sent", { at: "not a time" })).toBe(false);
  expect(note(join(dir, "missing"), "sent")).toBe(false);
  expect(observedIn(dir)).toEqual({ sends: ["2026-12-04T10:02:10.000Z"], fixes: [], unsaid: true, // as an earlier routr noted a send
    turns: [{ at: "2026-12-04T10:01:50.000Z", by: "seen" }, { at: "2026-12-04T10:03:00.000Z", by: "holder" }, { at: "2026-12-04T10:04:20.000Z", by: "seen", outside: true }], ended: null });
  // A damaged line is skipped; the notes hold a time and a kind, never text.
  writeFileSync(join(dir, OBSERVED_FILE), readFileSync(join(dir, OBSERVED_FILE), "utf8") + "{broken\n" + JSON.stringify({ at: "2026-12-04T10:09:00.000Z", kind: "sent", text: "secret" }) + "\n");
  expect(observedIn(dir).sends).toEqual(["2026-12-04T10:02:10.000Z", "2026-12-04T10:09:00.000Z"]);
  expect(JSON.stringify(observedIn(dir))).not.toContain("secret");
});

test("a launch opens the run's row and tells the run folder which it is; the finishing command closes that row from the folder's notes", () => {
  const home = mkdtempSync(join(tmpdir(), "routr-run-")), dir = join(home, "worker"), ledger = join(home, "ledger.jsonl");
  mkdirSync(dir);
  const opened = openRun(advice, { launch_id: LAUNCH, project: "routr", subscription: "codex", model: "gpt-6.2-sol", effort: "medium", backend: "terminal", name: "builder", at: T0 }, { ledger, dir });
  expect(opened).toMatchObject({ launch_id: LAUNCH, outcome: null });
  expect(rowLink(dir)).toEqual({ launch_id: LAUNCH, run_id: opened.run_id, ledger });
  expect(runIn(dir)).toMatchObject({ ledger, run: { run_id: opened.run_id } });
  note(dir, "turn", { at: T0 + 300000, turn: 1 }); note(dir, "sent", { at: T0 + 400000 }); note(dir, "turn", { at: T0 + 500000, turn: 2 });
  // The lead judges it before it is cleaned up: the close keeps the judgement.
  appendRow(judgeEntry(runIn(dir).run, { verdict: "done", check: "pass" }), ledger);
  const closed = closeRun(dir, { end: "cleaned_up", at: T0 + 600000 });
  expect(closed.observed).toMatchObject({ sends: ["2026-12-04T10:07:40.000Z"], end: "cleaned_up", ended_at: "2026-12-04T10:11:00.000Z" });
  expect(closed.observed.turns).toHaveLength(2);
  const [run] = latestRuns(read(ledger));
  // The judgement was written from the row alone (one round); the closed run holds the send.
  expect(run).toMatchObject({ outcome: { verdict: "done", attempts: 1, attempts_from: "counted" }, observed: { end: "cleaned_up" } });
  expect(roundsOf(run)).toBe(2);
  // Closed once: a second removal writes nothing.
  expect(closeRun(dir, { end: "cleaned_up", at: T0 + 700000 })).toBe(null);
  expect(read(ledger)).toHaveLength(3);
});

test("an end routr noted earlier stands over the finishing command's own, and a headless worker's turns are its holder's", () => {
  const home = mkdtempSync(join(tmpdir(), "routr-run-")), dir = join(home, "worker"), ledger = join(home, "ledger.jsonl");
  mkdirSync(dir);
  openRun(advice, { launch_id: LAUNCH, project: "routr", subscription: "claude", model: "opus", effort: "high", backend: "headless", name: "h", at: T0 }, { ledger, dir });
  expect(note(dir, "ended", { at: T0 + 120000, end: "stopped" })).toBe(true);
  expect(note(dir, "ended", { at: T0 + 130000, end: "exploded" })).toBe(false);
  const closed = closeRun(dir, { end: "cleaned_up", at: T0 + 900000, turns: [{ at: T0 + 100000, by: "holder" }] });
  expect(closed.observed).toMatchObject({ end: "stopped", ended_at: "2026-12-04T10:03:00.000Z", turns: [{ at: "2026-12-04T10:02:40.000Z", by: "holder" }] });
});

test("a folder that names no row, or a row that is not in its ledger, closes nothing and throws nothing", () => {
  const home = mkdtempSync(join(tmpdir(), "routr-run-")), dir = join(home, "worker");
  mkdirSync(dir);
  expect(rowLink(dir)).toBe(null);
  expect(closeRun(dir, { end: "cleaned_up" })).toBe(null);
  writeFileSync(join(dir, "row.json"), JSON.stringify({ launch_id: LAUNCH, run_id: "5f0e0d0c-0b0a-4a09-8807-060504030201", ledger: join(home, "none.jsonl") }));
  expect(runIn(dir)).toBe(null);
  expect(closeRun(dir, { end: "cleaned_up" })).toBe(null);
  writeFileSync(join(dir, "row.json"), JSON.stringify({ launch_id: "x", run_id: "y", ledger: "relative.jsonl" }));
  expect(rowLink(dir)).toBe(null);
  // A row that could not be written leaves the launch as it was.
  writeFileSync(join(home, "plain"), "x");
  expect(openRun(advice, { launch_id: LAUNCH, subscription: "codex" }, { ledger: join(home, "plain", "l.jsonl"), dir })).toBe(null);
});

test("a judgement recorded before cleanup counts the rounds noted so far; a finished run's are its row's; unreadable is not none", () => {
  const home = mkdtempSync(join(tmpdir(), "routr-run-")), dir = join(home, "builder"), ledger = join(home, "ledger.jsonl"), dirOf = (n) => join(home, n);
  mkdirSync(dir);
  const opened = openRun(advice, { launch_id: LAUNCH, project: "routr", subscription: "codex", model: "gpt-6.2-sol", effort: "medium", backend: "terminal", name: "builder", at: T0 }, { ledger, dir });
  expect(roundsSoFar(opened, { dirOf })).toBe(1);
  note(dir, "sent", { at: T0 + 1000 }); note(dir, "sent", { at: T0 + 2000 });
  expect(roundsSoFar(opened, { dirOf })).toBe(3);
  expect(judgeEntry(opened, { verdict: "done", check: "pass", rounds: roundsSoFar(opened, { dirOf }) }).outcome.attempts).toBe(3);
  expect(judgeEntry(opened, { verdict: "done", check: "pass", rounds: null }).outcome.attempts).toBe(null);
  expect(judgeEntry(opened, { verdict: "done", check: "pass", rounds: 3, attempts: 1 }).outcome.attempts).toBe(1);
  // The folder now belongs to another run under the same name: this run's notes are gone, and its count is not known.
  writeFileSync(join(dir, "row.json"), JSON.stringify({ launch_id: OTHER, run_id: "5f0e0d0c-0b0a-4a09-8807-060504030201" }));
  expect(roundsSoFar(opened, { dirOf })).toBe(null);
  const closed = joined(opened, closeEntry(opened, { sends: [T0 + 1000], end: "cleaned_up", ended_at: T0 + 5000 }));
  expect(roundsSoFar(closed, { dirOf })).toBe(2);
  expect(roundsSoFar(closed, { dirOf: () => join(home, "gone") })).toBe(2);
  // A row whose lists were cut at their bound does not know its count.
  expect(roundsSoFar(joined(opened, closeEntry(opened, { sends: Array.from({ length: 201 }, (_, i) => T0 + i), end: "cleaned_up", ended_at: T0 + 5000 })), { dirOf })).toBe(null);
  writeFileSync(join(dir, "row.json"), JSON.stringify({ launch_id: LAUNCH, run_id: opened.run_id }));
  // Notes that are there and cannot be read: not known.
  rmSync(join(dir, OBSERVED_FILE)); mkdirSync(join(dir, OBSERVED_FILE));
  expect(roundsSoFar(opened, { dirOf })).toBe(null);
  expect(roundsSoFar({ outcome: { verdict: "done" } }, { dirOf })).toBe(null);
});

test("the row is closed once, when the folder goes: a stop that stood is how it ended, a stop a send followed is not", () => {
  const home = mkdtempSync(join(tmpdir(), "routr-run-")), ledger = join(home, "ledger.jsonl");
  const open = (name, launch_id) => { const dir = join(home, name); mkdirSync(dir); openRun(advice, { launch_id, project: "routr", subscription: "claude", model: "opus", effort: "high", backend: "headless", name, at: T0 }, { ledger, dir }); return dir; };
  // Stopped, and nothing since: the stop is the end, at its own time, whenever cleanup comes.
  const a = open("a", LAUNCH);
  note(a, "ended", { at: T0 + 60000, end: "stopped" });
  expect(read(ledger)).toHaveLength(1); // a stop notes; it writes no line
  expect(closeRun(a, { end: "cleaned_up", at: T0 + 900000 }).observed).toMatchObject({ end: "stopped", ended_at: "2026-12-04T10:02:00.000Z", sends: [] });
  // Stopped, then resumed by a send: it went on, so the stop is not how the run ended, and the row holds all of it.
  const b = open("b", OTHER);
  note(b, "ended", { at: T0 + 60000, end: "stopped" }); note(b, "sent", { at: T0 + 80000 });
  expect(observedIn(b).ended).toBe(null);
  const closed = closeRun(b, { end: "cleaned_up", at: T0 + 200000, turns: [{ at: T0 + 30000, by: "holder" }, { at: T0 + 150000, by: "holder" }] });
  expect(closed.observed).toMatchObject({ end: "cleaned_up", ended_at: "2026-12-04T10:04:20.000Z", sends: ["2026-12-04T10:02:20.000Z"] });
  expect(closed.observed.turns).toHaveLength(2);
  // Stopped again after the resume: that stop stands.
  const c = open("c", "4f0e0d0c-0b0a-4a09-8807-060504030201");
  note(c, "ended", { at: T0 + 60000, end: "stopped" }); note(c, "sent", { at: T0 + 80000 }); note(c, "ended", { at: T0 + 300000, end: "stopped" });
  expect(closeRun(c, { end: "cleaned_up", at: T0 + 900000 }).observed).toMatchObject({ end: "stopped", ended_at: "2026-12-04T10:06:00.000Z", sends: ["2026-12-04T10:02:20.000Z"] });
  expect(latestRuns(read(ledger)).map((e) => e.observed.end)).toEqual(["stopped", "cleaned_up", "stopped"]);
});

test("a line always starts on its own line: a ledger whose last line has no newline keeps both rows", () => {
  const dir = mkdtempSync(join(tmpdir(), "routr-rows-")), file = join(dir, "ledger.jsonl");
  const start = launched(), judged = judgeEntry(start, { verdict: "done", check: "pass" });
  writeFileSync(file, JSON.stringify(start) + "\n" + JSON.stringify(judged)); // the judgement's newline is gone (a hand edit)
  expect(latestRuns(read(file))[0].outcome.verdict).toBe("done");
  expect(appendRow(closeEntry(start, { end: "cleaned_up", ended_at: T0 + 5000 }), file)).toBe(true);
  expect(read(file)).toHaveLength(3);
  expect(latestRuns(read(file))[0]).toMatchObject({ outcome: { verdict: "done" }, observed: { end: "cleaned_up" } });
  // An empty file gets no blank first line.
  writeFileSync(file, "");
  appendRow(start, file);
  expect(readFileSync(file, "utf8").startsWith("{")).toBe(true);
});

test("only a row a launch opened awaits judgement: a damaged or hand-made object is no run", () => {
  const open = launched();
  const rows = [{}, { project: "/Users/someone/private", observed: { launched_at: "2026-12-04T10:00:00Z" } }, { run_id: "5f0e0d0c-0b0a-4a09-8807-060504030201", launch_id: LAUNCH, observed: { launched_at: "never" } }, open];
  expect(unjudgedRuns(rows).map((e) => e.run_id)).toEqual([open.run_id]);
});

test("a path never passes for a model id: a drive letter's path in the advice or the choice is dropped", () => {
  const e = launchEntry({ ...advice, decision_model: "C:/Users/someone/private" }, { launch_id: LAUNCH, project: "routr", subscription: "codex", model: "D:\\models\\mine", effort: "/abs/path", backend: "pane", name: "w", at: T0 });
  expect([e.decision_model, e.chose.model, e.chose.effort]).toEqual([null, null, null]);
  expect(launchEntry({ ...advice, decision_model: "@cf/meta/llama-9" }, { launch_id: LAUNCH, subscription: "codex", model: "us.anthropic.claude:0", backend: "pane", name: "w", at: T0 })).toMatchObject({ decision_model: null, chose: { model: "us.anthropic.claude:0" } });
});

test("a run is closed once and belongs to one launch: a second closing line, or a row that names another launch, changes nothing", () => {
  const start = launched();
  const first = closeEntry(start, { sends: [T0 + 1000], turns: [{ at: T0 + 2000 }], end: "cleaned_up", ended_at: T0 + 5000 });
  const second = closeEntry(start, { end: "stopped", ended_at: T0 + 9000 });
  expect(joined(start, first, second).observed).toMatchObject({ end: "cleaned_up", sends: ["2026-12-04T10:01:01.000Z"] });
  // A whole row with this run's id and another launch's (no command writes one): the run keeps its launch and its lines.
  const judged = judgeEntry(start, { verdict: "done", check: "pass" });
  const foreign = launchEntry(advice, { launch_id: OTHER, project: "routr", subscription: "claude", model: "opus", backend: "pane", name: "other", at: T0 + 100000 });
  const run = joined(start, judged, first, { ...foreign, run_id: start.run_id });
  expect(run).toMatchObject({ launch_id: LAUNCH, outcome: { verdict: "done" }, chose: { subscription: "codex" }, observed: { end: "cleaned_up", name: "builder" } });
  expect(runOfLaunch([start, judged, first, { ...foreign, run_id: start.run_id }], LAUNCH).run_id).toBe(start.run_id);
});

test("a count is of what routr could see: no task is no round, a followed worker whose folder is gone is not known, damaged notes are not known", () => {
  const home = mkdtempSync(join(tmpdir(), "routr-run-")), ledger = join(home, "ledger.jsonl"), dirOf = (n) => join(home, n);
  // Left ready with no task: no round was handed over.
  const ready = launchEntry(null, { launch_id: LAUNCH, project: "routr", subscription: "claude", model: "opus", backend: "pane", name: "ready", at: T0 });
  expect(roundsOf(ready)).toBe(0);
  expect(judgeEntry(ready, { verdict: "blocked", check: "none" }).outcome).toMatchObject({ attempts: null, attempts_from: null });
  // A worker routr follows by a run folder: with the folder gone before the run was closed, its notes are gone too.
  const dir = join(home, "w"); mkdirSync(dir);
  const opened = openRun(advice, { launch_id: OTHER, project: "routr", subscription: "codex", model: "gpt-6.2-sol", backend: "headless", name: "w", at: T0 }, { ledger, dir });
  expect(opened.observed.followed).toBe(true);
  note(dir, "sent", { at: T0 + 1000 }); note(dir, "sent", { at: T0 + 2000 });
  expect(roundsSoFar(opened, { dirOf })).toBe(3);
  expect(roundsSoFar(opened, { dirOf: () => join(home, "gone") })).toBe(null);
  // A worker with no run folder (a pane launch that wrote no record) can be sent nothing by routr: the task is all.
  expect(roundsSoFar(launched(), { dirOf: () => join(home, "gone") })).toBe(1);
  // A note cut short: the next note still lands on its own line, and the count says it is not known.
  writeFileSync(join(dir, OBSERVED_FILE), readFileSync(join(dir, OBSERVED_FILE), "utf8") + '{"at":"2026-12-04T10:01:03.000Z","kind":"se');
  expect(note(dir, "sent", { at: T0 + 4000 })).toBe(true);
  expect(observedIn(dir)).toMatchObject({ damaged: true, sends: ["2026-12-04T10:01:01.000Z", "2026-12-04T10:01:02.000Z", "2026-12-04T10:01:04.000Z"] });
  expect(roundsSoFar(opened, { dirOf })).toBe(null);
  const closed = closeRun(dir, { end: "cleaned_up", at: T0 + 9000 });
  expect(closed.observed).toMatchObject({ unread: true, followed: true });
  expect(roundsOf(latestRuns(read(ledger))[0])).toBe(null);
});

test("a stop is noted at the time it was asked for, so a message taken while its answer was on the way resumed the worker", () => {
  const dir = mkdtempSync(join(tmpdir(), "routr-notes-"));
  // Asked to stop at :05, a send taken at :06, the stop's answer back at :07 and noted with the time it was asked.
  note(dir, "sent", { at: T0 + 6000 }); note(dir, "ended", { at: T0 + 5000, end: "stopped" });
  expect(observedIn(dir).ended).toBe(null);
  // The same moment for both: the message wins, the worker went on.
  const tie = mkdtempSync(join(tmpdir(), "routr-notes-"));
  note(tie, "ended", { at: T0 + 5000, end: "stopped" }); note(tie, "sent", { at: T0 + 5000 });
  expect(observedIn(tie).ended).toBe(null);
  note(tie, "ended", { at: T0 + 7000, end: "stopped" });
  expect(observedIn(tie).ended).toEqual({ at: "2026-12-04T10:01:07.000Z", end: "stopped" });
});

// A run as its lines stand once it is judged and cleaned up: launched at T0, its first turn noted `minutes` later.
const LID = (n) => `${String(n).padStart(8, "0")}-0b0a-4a09-8807-060504030201`;
const timed = (n, minutes, { verdict = "done", end = "cleaned_up", sends = [], turn = {}, ...over } = {}) => {
  const row = launched({ launch_id: LID(n), at: T0, ...over });
  return [row, ...(verdict ? [judgeEntry(row, { verdict, check: "pass" })] : []),
    closeEntry(row, { end, ended_at: T0 + 3600000, sends: sends.map((m) => T0 + m * 60000), turns: minutes == null ? [] : [{ at: T0 + minutes * 60000, by: "seen", ...turn }] })];
};

test("a run's first report is the time from its launch to its first noted turn, and only where the row can say a report came then", () => {
  const of = (lines) => firstReportMinutes(latestRuns(lines)[0]);
  expect(of(timed(1, 12.5))).toBe(12.5);
  expect(of(timed(1, 12.5, { verdict: "partial" }))).toBe(12.5);
  expect(of(timed(1, 12.5, { sends: [20] }))).toBe(12.5);                 // a message after the report
  expect(of(timed(1, 12.5).slice(0, 2))).toBe(null);                      // judged and not cleaned up: no turn in the row yet
  expect(of(timed(1, null))).toBe(null);                                  // cleaned up with no turn
  expect(of(timed(1, 12, { turn: { outside: true } }))).toBe(null);       // a turn routr did not hand the worker
  expect(of(timed(1, -3))).toBe(null);                                    // a turn at or before the launch
  expect(of(timed(1, 12, { sends: [3] }))).toBe(null);                    // a message reached the worker first: the turn covers both
  // A turn can end by a stop or by failing, and the row does not keep which: only a run that was cleaned up and
  // that the lead judged done or partial is taken to have reported.
  for (const end of ["stopped", "lost"]) expect(of(timed(1, 0.5, { end }))).toBe(null);
  for (const verdict of ["blocked", null]) expect(of(timed(1, 0.5, { verdict }))).toBe(null);
  const [row, judged, close] = timed(1, 12);
  expect(of([row, judged, { ...close, observed: { ...close.observed, truncated: true } }])).toBe(null);
  expect(of([row, judged, { ...close, observed: { ...close.observed, unread: true } }])).toBe(null);
  const bare = launchEntry(null, { launch_id: LID(2), project: "routr", subscription: "codex", backend: "pane", name: "ready", at: T0 });
  expect(of([bare, judgeEntry(bare, { verdict: "done", check: "pass" }), closeEntry(bare, { end: "cleaned_up", ended_at: T0 + 60000, turns: [{ at: T0 + 30000, by: "seen" }] })])).toBe(null); // no task
  // The judgement can come after the cleanup: the run is the same run.
  expect(of([row, close, judged])).toBe(12);
  // The kind a time is stated under is one routr asks about, or none.
  expect([workTypeOf(row), workTypeOf({ advised: { work_type: "made-up kind" } }), workTypeOf({})]).toEqual(["implement", null, null]);
});

test("within is the shortest whole number of minutes that share of the runs came back within, rounded up, never under one", () => {
  expect(within([30, 2, 9])).toBe(9);
  expect(within([2, 9, 11, 30])).toBe(9);                                 // two of the four came back within nine
  expect(within([10, 20, 26.4, 30, 40])).toBe(27);                        // 26 would be true of two of the five
  expect(within([7.4])).toBe(8);
  expect(within([0.2, 0.3, 0.4])).toBe(1);
  expect(within([1, 2, 3, 4, 5, 6, 7, 8], 0.75)).toBe(6);                 // six of the eight
  expect(within([])).toBe(null);
  for (const v of [[3.2, 8.01, 8.5, 50], [1.5, 1.6], [12, 12, 12.9]]) for (const share of [0.5, 0.75]) expect(v.filter((m) => m <= within(v, share)).length / v.length).toBeGreaterThanOrEqual(share);
});

test("first reports are stated by kind of work, over the window, each launch once, and only with enough runs", () => {
  const now = T0 + 86400000, kindOf = (kind) => (l) => (l.advised ? { ...l, advised: { ...l.advised, work_type: kind } } : l);
  const runs = (kind, times, from = 0, over = {}) => times.flatMap((m, i) => timed(from + i, m, over).map(kindOf(kind)));
  const lines = [...runs("implement", [10, 40, 20, 30.2, 50]), ...runs("review", [5, 6, 7, 8], 10), ...runs("debug", [9, 9, 9, 9, 9], 20, { at: T0 - FIRST_REPORT_DAYS * 86400000 }), ...runs("made-up kind", [1, 1, 1, 1, 1], 30)];
  const got = firstReports(lines, { now });
  expect([...got.keys()]).toEqual(["implement"]);                          // review: four runs; debug: before the window; an unknown kind is never said
  expect(got.get("implement")).toEqual({ work_type: "implement", runs: 5, days: FIRST_REPORT_DAYS, minutes: 31 });
  expect(FIRST_REPORT_RUNS).toBe(5);
  // A run with no time is not a run of the count; one on another account or project is.
  const five = [...lines, ...runs("review", [null], 40), ...runs("review", [0.4], 41, { verdict: "blocked" }), ...runs("review", [9], 42, { subscription: "claude", project: "other" })];
  expect(firstReports(five, { now }).get("review")).toEqual({ work_type: "review", runs: 5, days: FIRST_REPORT_DAYS, minutes: 7 });
  // A launch whose row was copied under another run id is still one launch.
  const copy = runs("review", [8], 13).map((l) => ({ ...l, run_id: "6f0e0d0c-0b0a-4a09-8807-060504030201" }));
  expect(firstReports([...lines, ...copy], { now }).has("review")).toBe(false);
});

test("a list containing a verdict is neither a report nor a failed verification", () => {
  const row = { advised: { level: "standard" }, chose: { level: "standard" },
    observed: { launched_at: "2026-01-01T10:00:00Z", turns: [{ at: "2026-01-01T10:01:00Z" }], end: "cleaned_up" },
    outcome: { verdict: ["partial"] } };
  const tooLow = () => levelReview(Array(5).fill(row)).some((line) => line.startsWith("TOO LOW?"));
  expect([firstReportMinutes(row), tooLow()]).toEqual([null, false]);
  row.outcome.check = "fail";
  expect(tooLow()).toBe(true);
  row.outcome.verdict = "partial";
  expect(firstReportMinutes(row)).toBe(1);
});
