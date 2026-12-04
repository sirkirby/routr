// A run's row from launch to judgement (ledger.mjs) and the notes it is filled from (observed.mjs): the shapes every
// command that writes or reads a run shares.
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendRow, closeEntry, firstReportSeconds, isJudged, judgeEntry, judgedRuns, latestRuns, launchEntry, launchesWithin, observedOf, read, roundsOf, runOfLaunch, unjudgedRuns } from "../src/lib/ledger.mjs";
import { closeRun, note, observedIn, OBSERVED_FILE, openRun, roundsSoFar, rowLink, runIn } from "../src/lib/observed.mjs";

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

test("a run is its lines joined: a finish after a judgement keeps the judgement, and a judgement after a finish keeps how it ended", () => {
  const start = launched();
  const closed = closeEntry(start, { sends: ["2026-12-04T10:20:00Z"], turns: [{ at: "2026-12-04T10:15:00Z", by: "seen" }, { at: "2026-12-04T10:30:00Z", by: "holder" }], ended_at: "2026-12-04T10:40:00Z", end: "cleaned_up" });
  const judged = { ...judgeEntry(start, { verdict: "done", check: "pass", causes: ["none"], level: "strong", note: "ok", subagents: ["check → basic → model"] }), ts: "2026-12-04T10:32:00.000Z" };
  const finishedAfterJudgement = { ...closeEntry(judged, closed.observed), ts: "2026-12-04T10:41:00.000Z" };
  expect(finishedAfterJudgement.outcome).toBeNull();
  expect(finishedAfterJudgement.subagents).toBeUndefined();
  for (const order of [[start, closed, judged], [start, judged, finishedAfterJudgement]]) {
    const [run] = latestRuns(order);
    expect(run.outcome).toMatchObject({ verdict: "done", check: "pass", note: "ok" });
    expect(run.observed).toMatchObject({ end: "cleaned_up", ended_at: "2026-12-04T10:40:00.000Z", sends: ["2026-12-04T10:20:00.000Z"] });
    expect(run.chose.level).toBe("strong");
    expect(run.ts).toBe(judged.ts);
    expect(run.subagents).toEqual(judged.subagents);
    expect(latestRuns(order)).toHaveLength(1);
  }
  expect(roundsOf(closed)).toBe(2);
  expect(firstReportSeconds(closed)).toBe(14 * 60);
});

test("a close based on an older judgement keeps the latest verdict and never repeats the lead's text", () => {
  const start = launched();
  const old = judgeEntry(start, { verdict: "partial", check: "fail", level: "basic", note: "private lead note", subagents: ["private subtask → strong → m"] });
  const closed = closeEntry(old, { end: "stopped", ended_at: T0 + 1000 });
  const revised = judgeEntry(old, { verdict: "done", check: "pass", level: "strong", note: "verified" });
  expect(closed).toMatchObject({ outcome: null, chose: { level: null } });
  expect(closed).not.toHaveProperty("subagents");
  expect(JSON.stringify(closed)).not.toContain("private");
  const [run] = latestRuns([start, old, revised, closed]);
  expect(run).toMatchObject({ outcome: { verdict: "done", check: "pass", note: "verified" }, chose: { level: "strong" }, observed: { end: "stopped" } });
});

test("the judgement takes routr's count where the lead gives none, and the lead's where it does", () => {
  const closed = closeEntry(launched(), { sends: ["2026-12-04T10:20:00Z", "2026-12-04T10:25:00Z"], turns: [] });
  const j = judgeEntry(closed, { verdict: "partial", check: "fail", causes: ["execution"], cause_details: ["copied-existing-code"] });
  expect(j.outcome).toMatchObject({ verdict: "partial", check: "fail", attempts: 3, causes: ["execution"], cause_details: ["copied-existing-code"], note: null });
  expect(j.outcome.seconds).toBeGreaterThan(0);
  expect(j.chose.level).toBe("standard"); // not given: the advised level, as record always did
  expect(j).toMatchObject({ run_id: closed.run_id, launch_id: LAUNCH, project: "routr", id: "ab12cd34" });
  expect(judgeEntry(closed, { verdict: "done", check: "pass", attempts: 1, seconds: 60 }).outcome).toMatchObject({ attempts: 1, seconds: 60 });
  expect(() => judgeEntry(closed, { verdict: "done", check: "pass", causes: ["nonsense"] })).toThrow();
  const ahead = launched({ at: Date.now() + 60000 });
  expect(judgeEntry(ahead, { verdict: "done", check: "pass" }).outcome.seconds).toBeNull();
  // A revision of the judgement keeps the note it had unless a new one is given.
  expect(judgeEntry(j, { verdict: "done", check: "pass" }).outcome.note).toBe(null);
  expect(judgeEntry({ ...j, outcome: { ...j.outcome, note: "first" } }, { verdict: "done", check: "pass" }).outcome.note).toBe("first");
});

test("what routr saw is checked field by field, cut at its bound with a mark, and reads nothing it did not see", () => {
  const o = observedOf({ backend: "terminal", name: "w", launched_at: T0, sends: ["x", 5, "2026-12-04T10:20:00Z"], turns: [{ at: "nope" }, { at: "2026-12-04T10:30:00Z", by: "other", outside: true }], ended_at: "2026-12-04T11:00:00Z", end: "vanished" });
  expect(o).toEqual({ backend: "terminal", name: "w", launched_at: "2026-12-04T10:01:00.000Z", sends: ["1970-01-01T00:00:00.005Z", "2026-12-04T10:20:00.000Z"], turns: [{ at: "2026-12-04T10:30:00.000Z", by: "seen", outside: true }], ended_at: null, end: null });
  expect(observedOf({ sends: Array.from({ length: 250 }, (_, i) => T0 + i) })).toMatchObject({ truncated: true });
  expect(observedOf({ sends: Array.from({ length: 250 }, (_, i) => T0 + i) }).sends).toHaveLength(200);
  expect(observedOf(null)).toBe(null);
  expect(roundsOf({})).toBe(null);
  expect(firstReportSeconds(launched())).toBe(null);
  // A turn routr did not start is not the first report of the task.
  expect(firstReportSeconds(closeEntry(launched(), { turns: [{ at: "2026-12-04T10:05:00Z", outside: true }, { at: "2026-12-04T10:11:00Z" }] }))).toBe(600);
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
  expect(observedIn(dir)).toEqual({ sends: [], turns: [], ended: null });
  expect(note(dir, "turn", { at: T0 + 60000, by: "seen", turn: 1 })).toBe(true);
  expect(note(dir, "turn", { at: T0 + 50000, by: "seen", turn: 1 })).toBe(true);
  expect(note(dir, "sent", { at: T0 + 70000 })).toBe(true);
  expect(note(dir, "turn", { at: "2026-12-04T10:03:00.000Z", by: "holder", turn: 2 })).toBe(true);
  expect(note(dir, "turn", { at: T0 + 200000, outside: true })).toBe(true);
  expect(note(dir, "typed", {})).toBe(false);
  expect(note(dir, "sent", { at: "not a time" })).toBe(false);
  expect(note(join(dir, "missing"), "sent")).toBe(false);
  expect(observedIn(dir)).toEqual({ sends: ["2026-12-04T10:02:10.000Z"],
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
  // The judgement was written from the row alone (one round); the closed run holds a send, and the count follows it.
  expect(run).toMatchObject({ outcome: { verdict: "done", attempts: 2, attempts_from: "counted" }, observed: { end: "cleaned_up" } });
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
  // The folder now belongs to another run under the same name: this run's rounds are its row's.
  writeFileSync(join(dir, "row.json"), JSON.stringify({ launch_id: OTHER, run_id: "5f0e0d0c-0b0a-4a09-8807-060504030201" }));
  expect(roundsSoFar(opened, { dirOf })).toBe(1);
  const closed = closeEntry(opened, { sends: [T0 + 1000], end: "cleaned_up", ended_at: T0 + 5000 });
  expect(roundsSoFar(closed, { dirOf })).toBe(2);
  expect(roundsSoFar(closed, { dirOf: () => join(home, "gone") })).toBe(2);
  // A row whose lists were cut at their bound does not know its count.
  expect(roundsSoFar(closeEntry(opened, { sends: Array.from({ length: 201 }, (_, i) => T0 + i) }), { dirOf })).toBe(null);
  // While the folder is this run's, its notes are the count, also for a row a stop has closed: the worker can be resumed.
  writeFileSync(join(dir, "row.json"), JSON.stringify({ launch_id: LAUNCH, run_id: opened.run_id }));
  expect(roundsSoFar(closeEntry(opened, { end: "stopped", ended_at: T0 + 500 }), { dirOf })).toBe(3);
  // Notes that are there and cannot be read: not known.
  rmSync(join(dir, OBSERVED_FILE)); mkdirSync(join(dir, OBSERVED_FILE));
  expect(roundsSoFar(opened, { dirOf })).toBe(null);
  expect(roundsSoFar({ outcome: { verdict: "done" } }, { dirOf })).toBe(null);
});

test("a stopped worker that a send resumes is not left as stopped: the row is closed again with what followed", () => {
  const home = mkdtempSync(join(tmpdir(), "routr-run-")), dir = join(home, "worker"), ledger = join(home, "ledger.jsonl");
  mkdirSync(dir);
  openRun(advice, { launch_id: LAUNCH, project: "routr", subscription: "claude", model: "opus", effort: "high", backend: "headless", name: "h", at: T0 }, { ledger, dir });
  note(dir, "ended", { at: T0 + 60000, end: "stopped" });
  expect(closeRun(dir, { end: "stopped", at: T0 + 60000 }).observed).toMatchObject({ end: "stopped", sends: [] });
  // Stopped and nothing since: a later finish changes nothing.
  expect(closeRun(dir, { end: "cleaned_up", at: T0 + 70000 })).toBe(null);
  // A message the worker took after the stop: it went on, so the stop is not how the run ended.
  note(dir, "sent", { at: T0 + 80000 });
  expect(observedIn(dir).ended).toBe(null);
  const again = closeRun(dir, { end: "cleaned_up", at: T0 + 200000, turns: [{ at: T0 + 30000, by: "holder" }, { at: T0 + 150000, by: "holder" }] });
  expect(again.observed).toMatchObject({ end: "cleaned_up", ended_at: "2026-12-04T10:04:20.000Z", sends: ["2026-12-04T10:02:20.000Z"] });
  expect(again.observed.turns).toHaveLength(2);
  expect(latestRuns(read(ledger))[0].observed).toMatchObject({ end: "cleaned_up", sends: ["2026-12-04T10:02:20.000Z"] });
  // Stopped a second time after the resume: that stop stands.
  note(dir, "ended", { at: T0 + 300000, end: "stopped" });
  expect(observedIn(dir).ended).toEqual({ at: "2026-12-04T10:06:00.000Z", end: "stopped" });
});

test("a count routr filled in follows the run to its end; a count the lead gave stays the lead's", () => {
  const start = launched();
  // Judged after one follow-up; then one more message, then cleanup: the run had three rounds.
  const judged = judgeEntry(start, { verdict: "done", check: "pass", rounds: 2 });
  expect(judged.outcome).toMatchObject({ attempts: 2, attempts_from: "counted" });
  const closed = closeEntry(start, { sends: [T0 + 1000, T0 + 2000], end: "cleaned_up", ended_at: T0 + 3000 });
  expect(latestRuns([start, judged, closed])[0].outcome).toMatchObject({ verdict: "done", attempts: 3, attempts_from: "counted" });
  // Not ended yet: the judgement's own count stands.
  expect(latestRuns([start, judged])[0].outcome.attempts).toBe(2);
  const given = judgeEntry(start, { verdict: "done", check: "pass", rounds: 2, attempts: 1 });
  expect(given.outcome).toMatchObject({ attempts: 1, attempts_from: "given" });
  expect(latestRuns([start, given, closed])[0].outcome.attempts).toBe(1);
  // Unknown stays unknown, and a row from before this change has no such field and is left as it is.
  expect(judgeEntry(start, { verdict: "done", check: "pass", rounds: null }).outcome).toMatchObject({ attempts: null, attempts_from: null });
  const old = { run_id: "2f0e0d0c-0b0a-4a09-8807-060504030201", ts: "2026-11-01T00:00:00.000Z", outcome: { verdict: "done", check: "pass", attempts: 4 } };
  expect(latestRuns([old, { ...old, ts: "2026-11-02T00:00:00.000Z" }])[0].outcome).toEqual({ verdict: "done", check: "pass", attempts: 4 });
});
