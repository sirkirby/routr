// Cause details: the lead's own tags for rework, counted by project, and the reminder when one comes back. Pure
// fixtures and temporary ledgers; no harness, no model.
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadConfig } from "../../src/setup/config.mjs";
import { warningCode } from "../../src/cli/warnings.mjs";
import { appendRow, closeEntry, launchEntry, latestRuns, read, toEntry } from "../../src/ledger/ledger.mjs";
import { assess, causeRepeats } from "../../src/ledger/assessment.mjs";
import { telemetryRows } from "../../src/observability/telemetry.mjs";
import { shareRows } from "../../src/ledger/ledger.mjs";
import { takeOverNext } from "../../src/cli/next.mjs";
import { takenOver } from "../../src/ledger/observed.mjs";
import { recordCommand } from "../contract.mjs";
import { cfg, row, scratch } from "../helpers.mjs";
import { boardCommand } from "../../src/views/board.mjs";
import { detailLines } from "../../src/views/top.mjs";

const advice = { id: "cause-advice", brief_sha: "abc", level: "standard", mode: "dispatch", facts: {} };
const choice = { subscription: "codex", model: "worker-model", effort: "medium", level: "standard", verdict: "done", check: "pass", project: "acme" };
const DAY = 86400000;
const at = (daysAgo, e) => ({ ...e, ts: new Date(Date.now() - daysAgo * DAY).toISOString() });
const tagged = (daysAgo, details, over = {}) => at(daysAgo, toEntry(advice, { ...choice, causes: ["brief"], cause_details: details, ...over }));
const reminders = (r) => r.next.filter((n) => n.why.startsWith("--cause-detail"));

test("a cause detail is a short slug beside a cause other than none, kept once each", () => {
  expect(toEntry(advice, { ...choice, causes: ["brief", "review"], cause_details: ["copied-existing-code", "copied-existing-code"] }).outcome)
    .toMatchObject({ causes: ["brief", "review"], cause_details: ["copied-existing-code"] });
  expect(toEntry(advice, { ...choice, causes: ["brief"] }).outcome.cause_details).toBeNull();
  for (const bad of [["Copied existing code"], ["copied_existing"], ["-x"], ["x-"], ["a".repeat(41)], [undefined], [""]])
    expect(() => toEntry(advice, { ...choice, causes: ["brief"], cause_details: bad })).toThrow("--cause-detail takes a short tag");
  for (const causes of [undefined, [], ["none"]])
    expect(() => toEntry(advice, { ...choice, causes, cause_details: ["unchecked-claim"] })).toThrow("--cause other than none");
});

test("assess counts runs with no cause as not recorded, apart from unknown, and groups tags by project", () => {
  const entries = [
    toEntry(advice, { ...choice }),                                                   // no --cause
    toEntry(advice, { ...choice, causes: ["unknown"] }),
    tagged(1, ["copied-existing-code"]), tagged(2, ["copied-existing-code", "unchecked-claim"]), tagged(30, ["copied-existing-code"]),
    tagged(1, ["unchecked-claim"], { project: "site" }),
  ];
  const report = assess(entries, cfg());
  expect(report).toContain("unknown 1, not recorded 1");
  expect(report).toContain("cause details (your own tags), by project:");
  const lines = report.split("\n"), acme = lines.indexOf("  acme"), site = lines.indexOf("  site");
  expect(lines[acme + 1]).toMatch(/^ {4}copied-existing-code {2}3 runs, 2 in the last 7 days$/);
  expect(lines[acme + 2]).toMatch(/^ {4}unchecked-claim {7}1 run, 1 in the last 7 days$/);
  expect(lines[site + 1]).toBe(lines[acme + 2]); // one column width across projects
  expect(assess(entries, cfg({ cause_repeat_days: 0 }))).toContain("    copied-existing-code  3 runs\n");
  expect(assess([toEntry(advice, { ...choice, causes: ["none"] })], cfg())).not.toContain("cause details");
});

test("a repeat is another run in the same project inside the window, a revised run counted once, never the run itself", () => {
  const mine = tagged(0, ["copied-existing-code"]);
  const other = tagged(3, ["copied-existing-code"]), revised = { ...other, ts: new Date(Date.now() - DAY).toISOString() };
  expect(causeRepeats([mine], mine)).toEqual([]);
  expect(causeRepeats([other, revised, mine], mine)).toEqual([{ tag: "copied-existing-code", runs: 1 }]);
  expect(causeRepeats([tagged(8, ["copied-existing-code"]), mine], mine)).toEqual([]);                 // outside 7 days
  expect(causeRepeats([tagged(8, ["copied-existing-code"]), mine], mine, { days: 10 })).toHaveLength(1);
  expect(causeRepeats([other, mine], mine, { days: 0 })).toEqual([]);                                  // turned off
  expect(causeRepeats([tagged(1, ["copied-existing-code"], { project: "site" }), mine], mine)).toEqual([]);
  expect(causeRepeats([tagged(1, ["unchecked-claim"]), mine], mine)).toEqual([]);
  // A hand-edited row is read as record would have kept it: a non-list or an overlong tag is not counted, a repeated
  // one counts once (rework review of #181, 2026-11-12).
  const edited = (details) => ({ ...other, outcome: { ...other.outcome, cause_details: details } });
  expect(causeRepeats([edited("copied-existing-code"), mine], mine)).toEqual([]);
  const long = "a".repeat(41), longMine = { ...mine, outcome: { ...mine.outcome, cause_details: [long] } };
  expect(causeRepeats([edited([long]), longMine], longMine)).toEqual([]);
  expect(assess([edited(["copied-existing-code", "copied-existing-code"])], cfg())).toContain("copied-existing-code  1 run,");
});

test("record points out a tag that comes back before the next launch, once per new tag, and fails open", () => {
  const dir = scratch("cause-repeat"), ledger = join(dir, "ledger.jsonl"), adviceFile = join(dir, "advice.json");
  writeFileSync(adviceFile, JSON.stringify(advice));
  const base = { ...choice, advice: adviceFile, ledger, causes: ["brief"] };
  const first = recordCommand({ ...base, cause_details: ["copied-existing-code"] }, [], cfg());
  expect(reminders(first)).toEqual([]);
  const second = recordCommand({ ...base, cause_details: ["copied-existing-code", "unchecked-claim"] }, [], cfg());
  expect(reminders(second)).toHaveLength(1);
  expect(reminders(second)[0].why).toBe("--cause-detail copied-existing-code is now on 2 runs in acme in the last 7 days. A repeat is usually a rule the briefs are missing: before the next launch, add what would have caught it (a line in your brief template, or a check in the repository), then revise this row with --run-id and say which in --note.");
  expect(second.next.indexOf(reminders(second)[0])).toBe(0);                                           // before integrating
  // Revising the run to say what was added is not reminded again; a tag the revision adds is.
  expect(reminders(recordCommand({ ...base, run_id: second.run_id, cause_details: ["copied-existing-code", "unchecked-claim"], note: "added a brief line" }, [], cfg()))).toEqual([]);
  // A revised run whose stored details were hand-edited to a string is reminded of the tag, as one with none would be.
  const edited = recordCommand({ ...base, cause_details: ["copied-existing-code"] }, [], cfg());
  const rows = read(ledger).map((e) => e.run_id === edited.run_id ? { ...e, outcome: { ...e.outcome, cause_details: "copied-existing-code" } } : e);
  writeFileSync(ledger, rows.map((e) => JSON.stringify(e)).join("\n") + "\n");
  expect(reminders(recordCommand({ ...base, run_id: edited.run_id, cause_details: ["copied-existing-code"] }, [], cfg()))).toHaveLength(1);
  const third = recordCommand({ ...base, cause_details: ["unchecked-claim"] }, [], cfg());
  expect(reminders(third)[0].why).toContain("--cause-detail unchecked-claim is now on 2 runs");
  expect(reminders(recordCommand({ ...base, cause_details: ["copied-existing-code"] }, [], cfg({ cause_repeat_days: 0 })))).toEqual([]);
  expect(latestRuns(read(ledger))).toHaveLength(5);
  // The revision template carries the run's own causes and details, so following it keeps them.
  const template = second.next.find((n) => n.template?.includes("--run-id")).template;
  expect(template).toContain("--cause brief --cause-detail copied-existing-code --cause-detail unchecked-claim --note <note>");
});

test("cause_repeat_days takes a whole number of days, 0 to 365, and says when it cannot", () => {
  const dir = scratch("repeat-config"), path = join(dir, "config.json");
  const load = (v) => { writeFileSync(path, JSON.stringify({ cause_repeat_days: v })); return loadConfig(path); };
  expect(load(14).config.cause_repeat_days).toBe(14);
  expect(load(0).config.cause_repeat_days).toBe(0);
  for (const bad of [-1, 2.5, "7", 366, null]) {
    const { config, notes } = load(bad);
    expect(config.cause_repeat_days).toBe(7);
    expect(notes.map(warningCode)).toContain("config_repeat");
  }
  writeFileSync(path, "{}");
  expect(loadConfig(path).config.cause_repeat_days).toBe(7);
});

test("record --launch counts a repeated cause on judged runs, and a revision does not remind twice", () => {
  const ledger = join(scratch("launch-cause"), "ledger.jsonl"), tag = "copied-existing-code";
  // Launched with advice as a launch's row keeps it: an id of the advice's own shape.
  const start = () => launchEntry({ ...advice, id: "ca05e1d0", brief_sha: "0123456789ab" }, { ...choice, launch_id: randomUUID() });
  const open = start(), closed = start(), selected = start();
  for (const r of [tagged(1, [tag]), open, closed, closeEntry(closed, { end: "stopped", ended_at: Date.now() }), selected]) expect(appendRow(r, ledger)).toBe(true);
  const args = { launch: selected.launch_id, ledger, verdict: "done", check: "pass", causes: ["brief"], cause_details: [tag] };
  const record = recordCommand(args, [], cfg());
  expect(record).toMatchObject({ ok: true, unjudged: 2 });
  expect(reminders(record)).toMatchObject([{ why: expect.stringContaining("is now on 2 runs in acme") }]);
  expect(record.next.find((n) => n.template)?.template).toContain("--cause brief --cause-detail copied-existing-code");
  expect(reminders(recordCommand({ ...args, note: "added a check" }, [], cfg()))).toEqual([]);
});

// The record span's projection is checked in traces.test.mjs, and board, top and dash in output-contracts.test.mjs.
test("cause details never reach telemetry or share output", () => {
  const plain = row(), local = { ...plain, outcome: { ...plain.outcome, causes: ["brief"], cause_details: ["private-tag-marker"] } };
  expect(telemetryRows([local], "fixture-install")).toEqual(telemetryRows([{ ...plain, outcome: { ...plain.outcome, causes: ["brief"] } }], "fixture-install"));
  expect(JSON.stringify(shareRows([local]))).not.toContain("private-tag-marker");
});

test("record, assess, board and top show the fixes a run's work was sent and the lead's calls; its reasons stay in the ledger", async () => {
  const home = scratch("fixes-shown"), ledger = join(home, "ledger.jsonl"), WHY = "PRIVATE-REASON-4c1e", at = Date.now() - 60000;
  const advice = { id: "ab12cd34", mode: "dispatch", question_set: "q9", level: "standard", sure: true, work_type: "implement" };
  const start = launchEntry(advice, { launch_id: randomUUID(), project: "p", subscription: "codex", model: "m", effort: "high", backend: "headless", name: "b", at, takes_over: { launch_id: randomUUID(), fixes: { count: 1, calls: ["defect"], all: true } } });
  const fix = (n, more) => ({ at: at + n, ...more });
  const closed = closeEntry(start, { end: "cleaned_up", ended_at: at + 5000, sends: [at + 1, at + 2, at + 3], fixes: [fix(1), fix(3, { call: "design", why: WHY })] });
  const old = launchEntry(advice, { launch_id: randomUUID(), project: "p", subscription: "codex", model: "m", effort: "high", backend: "headless", name: "c", at });
  for (const r of [start, closed, old, closeEntry(old, { end: "cleaned_up", ended_at: at + 5000, sends: [at + 1] })]) appendRow(r, ledger);
  const shown = { count: 3, calls: ["defect", "design"], all: true }, unsaid = { count: 0, calls: [], all: false };
  const said = recordCommand({ launch: start.launch_id, ledger, verdict: "partial", check: "fail" }, [], cfg());
  expect([said.fixes, said.next.at(-1).template]).toEqual([shown, takeOverNext(start.launch_id, ledger).template]);
  expect(said.next.at(-1).template).toContain(` --takes-over ${start.launch_id} --ledger `);
  // The step works as given once cleanup has taken the worker's folder, which was what said where the row is.
  expect(takenOver(start.launch_id, { ledger: resolve(ledger) }).fixes).toEqual(shown);
  expect(() => takenOver(start.launch_id)).toThrow("cannot be taken over");
  const done = recordCommand({ launch: old.launch_id, ledger, verdict: "done", check: "pass" }, [], cfg());
  expect([done.fixes, JSON.stringify(done.next).includes("--takes-over")]).toEqual([unsaid, false]); // its send never said what it was
  const text = assess(read(ledger), cfg());
  expect(text).toContain("1 runs with any, 1 with 3 or more; 1 may have more than routr could count. Your calls, each under the run it was made on: design 1, edge-case 0, defect 0.");
  const b = await boardCommand([], cfg(), { ledger, usage: () => ({ rows: [], refreshing: [] }) });
  expect(b.decisions.map((d) => [d.name, d.fixes]).sort()).toEqual([["b", shown], ["c", unsaid]]);
  const detailOf = (d) => detailLines(d, { width: 100, g: { sep: " · ", more: "…" }, c: { bold: (s) => s, dim: (s) => s }, now: Date.now() }).join("\n"), detail = detailOf(b.decisions.find((d) => d.name === "b"));
  expect(detail).toContain("3 sent back · your calls: defect, design");
  expect(detailOf({ ...b.decisions[0], fixes: unsaid })).toContain("not known");
  expect(detailOf({ ...b.decisions[0], fixes: { ...shown, all: false } })).toContain("at least 3 sent back");
  // The reason is the lead's own text: in the ledger, and in nothing routr prints or sends.
  expect(JSON.stringify(read(ledger))).toContain(WHY);
  const sent = JSON.stringify(telemetryRows(read(ledger), "fixture"));
  expect(sent).not.toMatch(/fixes|takes_over|design/);
  for (const out of [JSON.stringify(said), text, JSON.stringify(b), detail, sent]) expect(out).not.toContain(WHY);
});

test("assess counts a judged run whose worker is still there, and a damaged fix in a row hides neither the rest nor the board", async () => {
  const ledger = join(scratch("fixes-live"), "ledger.jsonl"), at = Date.now() - 60000;
  const start = launchEntry({ id: "ab12cd34", mode: "dispatch", level: "standard" }, { launch_id: randomUUID(), project: "p", subscription: "codex", model: "m", effort: "high", backend: "headless", name: "gone", at, followed: true });
  appendRow(start, ledger);
  recordCommand({ launch: start.launch_id, ledger, verdict: "done", check: "pass" }, [], cfg());
  expect(assess(read(ledger), cfg(), { fixes: () => ({ count: 3, calls: ["design"], all: true }) })).toContain("1 runs with any, 1 with 3 or more; 0 may have more");
  appendRow({ ...closeEntry(start, { end: "cleaned_up", ended_at: at + 1, sends: [at], fixes: [] }), observed: { backend: "headless", name: "gone", launched_at: new Date(at).toISOString(), sends: [], fixes: [null, { at: new Date(at).toISOString(), call: "design" }], ended_at: new Date(at + 1).toISOString(), end: "cleaned_up" } }, ledger);
  const b = await boardCommand([], cfg(), { ledger, usage: () => ({ rows: [], refreshing: [] }) });
  expect(b.decisions[0].fixes).toEqual({ count: 1, calls: ["design"], all: false });
});
