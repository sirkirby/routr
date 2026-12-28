// The usage-readings module, through its interface: a fake clock, fake readers, a recording starter and fake sign-in
// answers. Nothing is detached and no harness is called. Lock and claim races run against the real file store in a
// scratch folder.
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CLOCKS, fileStore, memoryStore, usageReadings } from "../../src/usage/usage-readings.ts";
import { codexSnapshot, summarize } from "../../src/usage/usage.ts";
import { kiroReading } from "../../src/usage/kiro-usage.ts";
import { staleReaders, usageFailure } from "../../src/usage/usage-failure.ts";
import { releaseFileLock, takeLock } from "../../src/platform/state-files.ts";
import { scratch } from "../helpers.mjs";

const T = 1_800_000_000;
const V = "0.9.0";
const clockAt = (t = T) => { const c = { t, now: () => c.t, advance: (s) => { c.t += s; return c; } }; return c; };
const recorder = (ok = true) => { const s = { calls: [], start: (argv) => { s.calls.push(argv); return ok; } }; return s; };
const tokenOf = (argv) => argv[argv.indexOf("--claim") + 1];
// Sign-in answers by key: `state()` counts each ask, `kept()` is the kept answer (null: none).
const answers = (now = {}, kept = {}) => {
  const s = { asked: [], state: async (key, o) => { s.asked.push([key, Boolean(o?.fresh)]); return (typeof now === "function" ? now(key, o) : now[key]) ?? { state: "yes", billing: null }; },
    kept: (key) => kept[key] ?? null, why: (key, state) => `${key} is ${state}` };
  return s;
};
// Fake inline and slow readers use the same ports as the registry.
const inline = (source, rowAt, extra = {}) => ({ source, speed: "inline", read: async (ctx) => rowAt(ctx.nowSec), ...extra });
const kiroCredits = (pct) => ({ ok: true, subscription: "kiro", credits_used: pct, credits_limit: 100, used_pct: pct, headroom: 1 - pct / 100 });
const slow = (raws, toReading = kiroReading, source = "kiro /usage") => {
  const r = { source, speed: "background", checks: 0, reading: (raw, at) => toReading(raw, at),
    check: async () => { r.checks++; const next = Array.isArray(raws) ? raws.shift() : raws; return typeof next === "function" ? next() : next; } };
  return r;
};
const claude = (pct, ts = T) => (nowSec) => summarize({ pool: "claude", source: "claude /usage", ts, windows: [{ name: "seven_day", usedPct: pct, windowMin: 10080, resetsAt: ts + 7 * 86400 }], nowSec });
const make = (o = {}) => {
  const ports = { clock: clockAt(), starter: recorder(), store: memoryStore(), signIn: answers(), ...o };
  return { ...ports, r: usageReadings({ configPath: null, version: V, ...ports }) };
};
const rowsOf = (served) => served.map((s) => s.row);

// ---- at most one refresh per period --------------------------------------------------------------------------------
test("eight callers at once start one refresh between them, with the caller's --config; null starts it with none", () => {
  for (const [configPath, tail] of [["rel/routr.json", ["--config", resolve("rel/routr.json")]], [null, []]]) {
    const dir = scratch("claim-eight"), starter = recorder(), clock = clockAt();
    const readers = { claude: inline("claude /usage", claude(10)), kiro: slow([]) };
    const results = Array.from({ length: 8 }, () => usageReadings({ configPath, version: V, store: fileStore(dir, { legacy: null }), clock, starter, readers, signIn: answers() }).kept(["claude", "kiro"]));
    expect(results.map((x) => x.refreshing)).toEqual([true, false, false, false, false, false, false, false]);
    expect(starter.calls).toHaveLength(1);
    expect(starter.calls[0]).toEqual(["usage", "--background", "--claim", expect.any(String), ...tail]);
    // Within the period, nobody else starts one; past it, one more.
    clock.advance(10 * 60 - 1);
    usageReadings({ configPath, version: V, store: fileStore(dir, { legacy: null }), clock, starter, readers, signIn: answers() }).kept(["claude", "kiro"]);
    expect(starter.calls).toHaveLength(1);
    clock.advance(2);
    usageReadings({ configPath, version: V, store: fileStore(dir, { legacy: null }), clock, starter, readers, signIn: answers() }).kept(["claude", "kiro"]);
    expect(starter.calls).toHaveLength(2);
    expect(starter.calls[1].slice(4)).toEqual(tail);
  }
});

test("eight processes at once against one store claim each key once between them", async () => {
  const dir = scratch("claim-processes"), starts = join(dir, "starts.jsonl");
  const children = Array.from({ length: 8 }, () => Bun.spawn([process.execPath, join(import.meta.dir, "../fixtures/claim-race.mjs"), dir, starts, "/x/routr.json"], { stdout: "pipe", stderr: "pipe" }));
  writeFileSync(join(dir, "go"), "");
  const outs = await Promise.all(children.map(async (p) => { expect(await p.exited, await new Response(p.stderr).text()).toBe(0); return JSON.parse(await new Response(p.stdout).text()); }));
  // Each key is claimed by one caller: one refresh as a rule, and never two for one key (two callers can each win a
  // different key's lock, and each starts one for the key it holds).
  const started = readFileSync(starts, "utf8").trim().split("\n").map((l) => JSON.parse(l)), tokens = started.map(tokenOf);
  expect(started.length).toBeGreaterThanOrEqual(1); expect(started.length).toBeLessThanOrEqual(2);
  expect(outs.filter(Boolean)).toHaveLength(started.length);
  expect(new Set(tokens).size).toBe(started.length);
  for (const argv of started) expect(argv.slice(-2)).toEqual(["--config", resolve("/x/routr.json")]); // resolved: a drive letter on Windows
  const store = fileStore(join(dir, "usage"), { legacy: null });
  expect(tokens.flatMap((t) => store.claimed(t)).sort()).toEqual(["claude", "kiro"]);
});

test("a mark that cannot be written starts nothing, and a start that fails leaves the mark: neither tries on every call", () => {
  const dir = scratch("claim-blocked"), blocked = join(dir, "not-a-folder");
  writeFileSync(blocked, "");
  const starter = recorder();
  for (let i = 0; i < 3; i++) usageReadings({ configPath: null, store: fileStore(join(blocked, "usage"), { legacy: null }), clock: clockAt(), starter, readers: { claude: inline("claude /usage", claude(10)) }, signIn: answers() }).kept(["claude"]);
  expect(starter.calls).toEqual([]);
  const failing = recorder(false), store = memoryStore();
  const first = usageReadings({ configPath: null, store, clock: clockAt(), starter: failing, readers: { kiro: slow([]) }, signIn: answers() }).kept(["kiro"]);
  const again = usageReadings({ configPath: null, store, clock: clockAt(T + 60), starter: failing, readers: { kiro: slow([]) }, signIn: answers() }).kept(["kiro"]);
  expect([first.refreshing, again.refreshing, failing.calls.length]).toEqual([false, false, 1]);
  expect(first.served[0].row.note).not.toContain("being taken"); // only a refresh that started is said
});

// ---- validity at both bounds ----------------------------------------------------------------------------------------
test("a reading's validity holds at both bounds, the same live and kept: a Codex stop for 300 s, a Kiro reading for a day", async () => {
  const stop = (n) => codexSnapshot({ spendControlReached: true, primary: { usedPercent: 10, windowDurationMins: 300 } }, "app-server", T, n);
  const { r, store, clock } = make({ readers: { codex: inline("app-server", stop), kiro: slow([kiroCredits(20)]) } });
  await r.live(["codex"]); // kept as read
  store.put("kiro", { ...kiroReading(kiroCredits(20), T), trustedUntil: T + CLOCKS.backgroundTrustSec }, { at: T, by: V, outcome: "ok" });
  const at = async (t) => {
    clock.t = t;
    const live = rowsOf(await r.live(["codex", "kiro"], { mayRefresh: [] })), kept = rowsOf(r.kept(["codex", "kiro"], { mayRefresh: [] }).served);
    return [live.map((x) => [x.headroom, x.class]), kept.map((x) => [x.headroom, x.class])];
  };
  expect(await at(T + 299)).toEqual([[[0, "metered"], [0.8, "included"]], [[0, "metered"], [0.8, "included"]]]);
  expect(await at(T + 301)).toEqual([[[null, "unknown"], [0.8, "included"]], [[null, "unknown"], [0.8, "included"]]]);
  expect(await at(T + 23 * 3600)).toEqual([[[null, "unknown"], [0.8, "included"]], [[null, "unknown"], [0.8, "included"]]]);
  expect(await at(T + 24 * 3600)).toEqual([[[null, "unknown"], [null, "unknown"]], [[null, "unknown"], [null, "unknown"]]]);
  // Nor before it was read: a reading from 60 s in the future (a clock set back) is not used.
  expect(await at(T - 60)).toEqual([[[null, "unknown"], [null, "unknown"]], [[null, "unknown"], [null, "unknown"]]]);
});

// ---- kept readings keep no failed read ------------------------------------------------------------------------------
test("a sign-in switched to a key and back: an earlier sign-in's windows are not ranked for the key, live or kept, and the subscription's are ranked again at once", async () => {
  // One folder. `actual` is what the harness's status says now; routr's kept answer changes only when it asks afresh,
  // as the real one does within its 6 hours.
  const key = { billing: "metered", why: "signed in with an API key, billed per token" };
  let row = claude(60), actual = null, cached = null, never = true;
  const signIn = answers();
  signIn.state = async (k, o) => { signIn.asked.push([k, Boolean(o?.fresh)]); if (o?.fresh || never) { cached = actual; never = false; } return { state: "yes", billing: cached }; };
  signIn.kept = () => ({ state: "yes", billing: cached });
  const { r, store } = make({ signIn, readers: { claude: inline("claude /usage", (n) => row(n), { billsBySignIn: true }) } });
  const live = async () => rowsOf(await r.live(["claude"]))[0], kept = () => rowsOf(r.kept(["claude"], { mayRefresh: [] }).served)[0];
  // A subscription, read at 60% used: one ask, the kept answer trusted.
  expect(await live()).toMatchObject({ headroom: 0.4, class: "included" });
  expect(signIn.asked).toEqual([["claude", false]]);
  // Signed in with a key; the read fails, with nothing behind it. The kept copy is still the subscription's reading.
  actual = key; row = (n) => summarize({ pool: "claude", source: "claude /usage", nowSec: n, failure: usageFailure("no_response") });
  expect(await live()).toMatchObject({ class: "metered", headroom: null, windows: [], source: "claude /usage", failure: usageFailure("no_response") });
  expect(signIn.asked.at(-1)).toEqual(["claude", true]); // the failed read asked the sign-in again
  expect(store.get("claude").entry.reading.windows[0].usedPct).toBe(60); // and left the kept copy as it was
  expect(kept()).toMatchObject({ class: "metered", headroom: null, windows: [], source: "claude /usage" });
  expect(kept().note).toBe("metered: signed in with an API key, billed per token. Usage windows kept from an earlier reading are not ranked for this sign-in");
  expect(kept().failure).toBeUndefined();
  // Back on the subscription while the kept answer still says key: the read returns windows, which disagrees with
  // that answer, so the status is asked again, and the board ranks the new reading at once.
  actual = null; row = claude(20); signIn.asked.length = 0;
  expect(await live()).toMatchObject({ headroom: 0.8, class: "included" });
  expect(signIn.asked).toEqual([["claude", false], ["claude", true]]);
  expect(kept()).toMatchObject({ headroom: 0.8, class: "included" });
  // And with the kept answer agreeing again, a read with a number asks nothing more.
  signIn.asked.length = 0;
  expect(await live()).toMatchObject({ headroom: 0.8 });
  expect(signIn.asked).toEqual([["claude", false]]);
  // A status that still says key beside windows the read of this call returned: they stand, and it is said.
  actual = key; cached = key;
  const both = await live();
  expect(both.headroom).toBe(0.8); expect(both.note).toContain("yet usage windows arrived: ranked on the windows");
  expect(kept()).toMatchObject({ class: "metered", headroom: null }); // the kept copy is not this call's read
});

test("a failed read leaves the kept reading as it was; only a live read says the last try failed", async () => {
  let claudeRow = claude(30);
  const { r, store, starter, clock } = make({ readers: { claude: inline("claude /usage", (n) => claudeRow(n)), kiro: slow([kiroCredits(20), { ok: false, code: "read_failed", why: "raw" }]) } });
  await r.live(["claude", "kiro"]);
  await r.refreshClaimed(tokenOf(starter.calls[0]));
  claudeRow = (n) => summarize({ pool: "claude", source: "claude /usage", nowSec: n, failure: usageFailure("no_response") });
  clock.advance(CLOCKS.backgroundRefreshSec + 60);
  const live = rowsOf(await r.live(["claude", "kiro"]));
  await r.refreshClaimed(tokenOf(starter.calls[1]));
  expect(store.get("claude").entry.reading.windows[0].usedPct).toBe(30);
  expect(store.get("kiro").entry).toMatchObject({ reading: { windows: [{ usedPct: 20 }] }, attempt: { outcome: "failed", code: "read_failed" } });
  expect(JSON.stringify(store.get("kiro").entry)).not.toContain("raw");
  const kept = rowsOf(r.kept(["claude", "kiro"], { mayRefresh: [] }).served);
  expect(kept.map((x) => [x.pool, x.failure ?? null, x.headroom])).toEqual([["claude", null, 0.7], ["kiro", null, 0.8]]);
  const kiroLive = rowsOf(await r.live(["kiro"], { mayRefresh: [] }))[0];
  expect(kiroLive).toMatchObject({ headroom: 0.8, failure: usageFailure("read_failed"), kept: { source: "kiro snapshot", ageSec: CLOCKS.backgroundRefreshSec + 60 } });
  expect(kiroLive.note).toContain("the last try failed: routr could not read this usage source.");
  expect(live[0].failure).toEqual(usageFailure("no_response"));
  // A day without a good reading: only a live read warns that the reader stopped working.
  clock.advance(CLOCKS.backgroundTrustSec);
  const config = { subscriptions: { kiro: {} } };
  expect(staleReaders(rowsOf(await r.live(["kiro"], { mayRefresh: [] })), config).map((s) => s.pool)).toEqual(["kiro"]);
  expect(staleReaders(rowsOf(r.kept(["kiro"], { mayRefresh: [] }).served), config)).toEqual([]);
});

test("a kept reading is replaced only by a newer one: a refresh that ran long cannot put back an older reading", async () => {
  let ts = T;
  const { r, store } = make({ readers: { claude: inline("claude /usage", (n) => claude(ts === T ? 40 : 99, ts)(n)) } });
  await r.live(["claude"]);
  ts = T - 120;
  await r.live(["claude"]);
  expect(store.get("claude").entry.reading).toMatchObject({ takenAt: T, windows: [{ usedPct: 40 }] });
  // The file store keeps the same rule.
  const files = fileStore(scratch("monotonic"), { legacy: null });
  files.put("claude", { source: "claude /usage", takenAt: T, windows: [{ name: "five_hour", usedPct: 40 }] }, undefined);
  files.put("claude", { source: "claude /usage", takenAt: T - 120, windows: [{ name: "five_hour", usedPct: 99 }] }, undefined);
  expect(files.get("claude").entry.reading).toMatchObject({ takenAt: T, windows: [{ usedPct: 40 }] });
});

test("only a reading the harness gave is kept: not a given number, a sign-in refusal, or a fallback that carries an older reading", async () => {
  const fallback = (n) => ({ ...claude(50)(n), failure: usageFailure("no_response"), kept: { source: "statusline", ageSec: 900 } });
  const { r, store } = make({ readers: { claude: inline("claude /usage", fallback), codex: inline("app-server", claude(10)) }, signIn: answers({ agy: { state: "no" } }) });
  const served = await r.live(["claude", "codex", "agy"], { given: { codex: 0.5 } });
  expect(rowsOf(served).map((x) => [x.pool, x.headroom, x.signedIn ?? true])).toEqual([["claude", 0.5, true], ["codex", 0.5, true], ["agy", null, false]]);
  expect([...store.entries.keys()]).toEqual([]);
});

// ---- billing travels with the sign-in answer ------------------------------------------------------------------------
const METERED = { billing: "metered", why: "signed in with an API key, billed per token" };
const noWindows = (n) => summarize({ pool: "claude", source: "claude /usage", nowSec: n, reason: "no_windows_after_answer", note: "no windows" });
test("billing settles from the sign-in answer it came with: kept, fresh, and a doctor's answers without a second check", async () => {
  // A fresh process whose first call is kept(): the kept answer alone, no check run.
  const signIn = answers({}, { claude: { state: "yes", billing: METERED } });
  const { r } = make({ readers: { claude: inline("claude /usage", noWindows) }, signIn });
  const [kept] = rowsOf(r.kept(["claude"], { mayRefresh: [] }).served);
  expect([kept.class, kept.billing?.billing, signIn.asked]).toEqual(["metered", "metered", []]);
  // A live read with no windows asks the status again now: a login switched since the kept answer counts.
  const switched = answers((k, o) => (o?.fresh ? { state: "yes", billing: METERED } : { state: "yes", billing: null }));
  const [live] = rowsOf(await make({ readers: { claude: inline("claude /usage", noWindows, { billsBySignIn: true }) }, signIn: switched }).r.live(["claude"]));
  expect([live.class, live.reason, switched.asked]).toEqual(["metered", undefined, [["claude", false], ["claude", true]]]);
  // …and when that answer is no longer "signed in", the harness is left out of this call.
  const out = answers((k, o) => (o?.fresh ? { state: "no", billing: null } : { state: "yes", billing: null }));
  const [left] = rowsOf(await make({ readers: { claude: inline("claude /usage", noWindows, { billsBySignIn: true }) }, signIn: out }).r.live(["claude"]));
  expect(left).toMatchObject({ signedIn: false, headroom: null, note: "claude is no" });
  // Windows arrived beside a kept answer that says paid per token: they disagree, so the status is asked again (the
  // sign-in may have gone back to a subscription), and the windows this read returned decide.
  const once = answers({ claude: { state: "yes", billing: METERED } });
  const [windows] = rowsOf(await make({ readers: { claude: inline("claude /usage", claude(40), { billsBySignIn: true }) }, signIn: once }).r.live(["claude"]));
  expect([windows.headroom, windows.class, once.asked]).toEqual([0.6, "included", [["claude", false], ["claude", true]]]);
  // Windows beside a kept answer that says nothing of billing: no second ask.
  const agreed = answers({ claude: { state: "yes", billing: null } });
  await make({ readers: { claude: inline("claude /usage", claude(40), { billsBySignIn: true }) }, signIn: agreed }).r.live(["claude"]);
  expect(agreed.asked).toEqual([["claude", false]]);
  // Doctor's answers, just asked afresh: no status check at all, and their billing settles the class.
  const doctor = answers();
  const [d] = rowsOf(await make({ readers: { claude: inline("claude /usage", noWindows, { billsBySignIn: true }) }, signIn: doctor }).r.live(["claude"], { signIns: { claude: { state: "yes", billing: METERED } } }));
  expect([d.class, doctor.asked]).toEqual(["metered", []]);
});

test("a harness that is not signed in is never read, never kept, and says how to sign in, live or kept", async () => {
  const reader = slow([kiroCredits(10)]), claudeReads = [];
  const { r, starter } = make({ readers: { kiro: reader, claude: inline("claude /usage", (n) => { claudeReads.push(n); return claude(10)(n); }) },
    signIn: answers({ kiro: { state: "no answer" }, claude: { state: "no" } }, { kiro: { state: "no" } }) });
  const live = rowsOf(await r.live(["kiro", "claude"]));
  expect(live.map((x) => [x.pool, x.signedIn, x.note])).toEqual([["kiro", false, "kiro is no answer"], ["claude", false, "claude is no"]]);
  expect([reader.checks, claudeReads, starter.calls]).toEqual([0, [], []]);
  expect(rowsOf(r.kept(["kiro"], { mayRefresh: [] }).served)[0]).toMatchObject({ signedIn: false, note: "kiro is no" });
  // A refresh job finds it signed out: the try is recorded as excluded, and nothing is read.
  const job = make({ readers: { kiro: slow([kiroCredits(10)]) }, signIn: answers({ kiro: { state: "no" } }) });
  job.r.kept(["kiro"]);
  await job.r.refreshClaimed(tokenOf(job.starter.calls[0]));
  expect([job.store.get("kiro").entry.attempt.outcome, job.store.get("kiro").entry.reading]).toEqual(["excluded", null]);
});

// ---- nothing waits on background work -------------------------------------------------------------------------------
test("a slow reader that never answers: live() and kept() still answer at once; only a person's named read waits on it", async () => {
  const never = slow(() => new Promise(() => {}));
  const { r, starter } = make({ readers: { kiro: never, claude: inline("claude /usage", claude(10)) } });
  const served = await r.live(["claude", "kiro"]);
  expect(rowsOf(served).map((x) => x.pool)).toEqual(["claude", "kiro"]);
  expect([never.checks, starter.calls.length]).toEqual([0, 1]);
  expect(served[1].row.note).toContain("being taken in the background");
  expect(r.kept(["kiro"]).refreshing).toBe(false); // one under way
  // mayRefresh: [] (a named read, doctor for an unconfigured harness) starts nothing.
  const quiet = make({ readers: { kiro: slow([]) } });
  await quiet.r.live(["kiro"], { mayRefresh: [] });
  quiet.r.kept(["kiro"], { mayRefresh: [] });
  expect(quiet.starter.calls).toEqual([]);
});

test("a person's named read reads now, keeps it, claims nothing, and records every try", async () => {
  const reader = slow([{ ok: false, code: "no_response", why: "RAW", read_yourself: "x" }, kiroCredits(66), () => { throw new Error("RAW"); }]);
  const { r, store, starter, clock } = make({ readers: { kiro: reader } });
  expect(await r.readNow("kiro")).toEqual({ ok: false, ...usageFailure("no_response") });
  expect(store.get("kiro").entry).toEqual({ reading: null, attempt: { at: T, by: V, outcome: "failed", code: "no_response" } });
  clock.advance(5);
  expect(await r.readNow("kiro")).toEqual(kiroCredits(66));
  expect(store.get("kiro").entry).toMatchObject({ reading: { takenAt: T + 5, trustedUntil: T + 5 + CLOCKS.backgroundTrustSec, windows: [{ name: "monthly_credits", usedPct: 66 }] }, attempt: { outcome: "ok" } });
  expect(await r.readNow("kiro")).toEqual({ ok: false, ...usageFailure("read_failed") });
  expect(store.get("kiro").entry.reading.windows[0].usedPct).toBe(66);
  expect(starter.calls).toEqual([]);
  // A Kiro read that left its session behind keeps its note for the command's warning.
  const kiro = make({ readers: { kiro: slow([{ ok: false, code: "invalid_response", note: "Kiro kept an empty usage session; inspect its saved sessions to remove it." }]) } });
  expect(await kiro.r.readNow("kiro")).toMatchObject({ ok: false, code: "invalid_response", note: expect.stringContaining("empty usage session") });
  // Not signed in: its reader's own gate leaves it unread, and says why; the try is recorded as excluded.
  const out = make({ readers: { kiro: slow([{ ok: false, excluded: true, why: "not signed in: run `kiro-cli login`" }]) } });
  expect(await out.r.readNow("kiro")).toEqual({ ok: false, excluded: true, why: "not signed in: run `kiro-cli login`" });
  expect(out.store.get("kiro").entry).toEqual({ reading: null, attempt: { at: T, by: V, outcome: "excluded" } });
  // A reading that worked but cannot be kept is still the person's answer; nothing is kept.
  const odd = make({ readers: { kiro: slow([{ ok: true, opened: true }], () => null) } });
  expect(await odd.r.readNow("kiro")).toEqual({ ok: true, opened: true });
  expect(odd.store.get("kiro").entry).toEqual({ reading: null, attempt: { at: T, by: V, outcome: "failed", code: "invalid_response" } });
  // A source read in the call has no named read.
  expect(await make({ readers: { claude: inline("claude /usage", claude(1)) } }).r.readNow("claude")).toMatchObject({ ok: false, code: "source_missing" });
});

test("the refresh job reads only what its claim still holds, and keeps each key as it lands", async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const { r, store, starter } = make({ readers: { claude: inline("claude /usage", claude(25)), kiro: slow([() => gate.then(() => kiroCredits(30))]) } });
  r.kept(["claude", "kiro"]);
  await r.refreshClaimed("not-the-token");
  await r.refreshClaimed(undefined);
  expect([store.get("claude").entry.reading, store.get("kiro").entry.reading]).toEqual([null, null]);
  const job = r.refreshClaimed(tokenOf(starter.calls[0]));
  await Bun.sleep(5);
  // Claude's reading is in while Kiro's is still being read.
  expect([store.get("claude").entry.reading?.windows[0].usedPct, store.get("kiro").entry.reading]).toEqual([25, null]);
  release(); await job;
  expect(store.get("kiro").entry).toMatchObject({ reading: { windows: [{ usedPct: 30 }] }, attempt: { outcome: "ok" } });
  expect(store.claimed(tokenOf(starter.calls[0]))).toEqual([]);
  // A claim taken over by a newer one: the older job reads nothing.
  const late = make({ readers: { kiro: slow([kiroCredits(5)]) } });
  late.r.kept(["kiro"]);
  late.clock.advance(CLOCKS.backgroundRefreshSec + 1);
  late.r.kept(["kiro"]);
  await late.r.refreshClaimed(tokenOf(late.starter.calls[0]));
  expect(late.store.get("kiro").entry.reading).toBeNull();
});

// ---- keys -----------------------------------------------------------------------------------------------------------
test("source keys of one harness are stored, claimed and billed apart", async () => {
  const signIn = answers({}, { codex: { state: "yes", billing: METERED }, "codex~work": { state: "yes", billing: null } });
  const { r, store, starter } = make({ readers: { codex: inline("app-server", (n) => summarize({ pool: "codex", source: "app-server", nowSec: n })) }, signIn });
  const kept = r.kept(["codex", "codex~work"]);
  expect(rowsOf(kept.served).map((x) => [x.pool, x.class])).toEqual([["codex", "metered"], ["codex~work", "unknown"]]);
  expect([...store.entries.keys()].sort()).toEqual(["codex", "codex~work"]);
  expect(store.claimed(tokenOf(starter.calls[0])).sort()).toEqual(["codex", "codex~work"]);
  const files = fileStore(scratch("keys"), { legacy: null });
  files.put("codex~work", { source: "app-server", takenAt: T, windows: [] }, undefined);
  expect([files.get("codex~work").entry.reading.takenAt, files.get("codex").entry]).toEqual([T, undefined]);
});

// ---- the file store -------------------------------------------------------------------------------------------------
test("the file store's entries are owner-only, and unreadable ones are said with a code", async () => {
  const dir = join(scratch("unreadable"), "usage");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "kiro.json"), "{ not json");
  const store = fileStore(dir, { legacy: null });
  expect(store.get("kiro")).toEqual({ failure: "invalid_response" });
  const r = usageReadings({ configPath: null, store, clock: clockAt(), starter: recorder(), readers: { kiro: slow([]) }, signIn: answers() });
  r.kept(["kiro"]); // claims: a write
  if (process.platform !== "win32") expect(statSync(join(dir, "kiro.json")).mode & 0o777).toBe(0o600);
  // A folder where an entry should be: read_failed. A kept reading with no number: it cannot be read.
  mkdirSync(join(dir, "claude.json"));
  expect(store.get("claude")).toEqual({ failure: "read_failed" });
  writeFileSync(join(dir, "agy.json"), JSON.stringify({ reading: { source: "x", takenAt: T, windows: [{ name: "included", usedPct: "MARKER" }], other: "MARKER" }, attempt: { at: T, by: V, outcome: "failed", code: "MARKER", error: "MARKER" } }));
  expect(JSON.stringify(store.get("agy"))).not.toContain("MARKER");
  const bad = usageReadings({ configPath: null, store, clock: clockAt(T + 1), starter: recorder(), readers: { agy: slow([]) }, signIn: answers() });
  const [unreadable] = rowsOf(await bad.live(["agy"], { mayRefresh: [] }));
  expect([unreadable.headroom, unreadable.note]).toEqual([null, "the saved reading cannot be read; the last try failed: routr could not read this usage source.; remaining capacity is unknown."]);
});

// ---- routr's old files ----------------------------------------------------------------------------------------------
const LEGACY_FILES = ["cursor-usage.json", "kiro-usage.json", "usage-readings.json", "usage-refresh.json"];
const ageFile = (file, sec) => { const t = new Date(Date.now() - sec * 1000); utimesSync(file, t, t); };

test("a reading under the old Grok Build key is ignored and swept after inactivity and lock release", () => {
  const dir = scratch("old-usage-key"), store = fileStore(dir, { legacy: null });
  const old = join(dir, "cursor.json"), lock = `${old}.lock`, reading = { source: "grok usage", takenAt: T, windows: [] };
  writeFileSync(old, JSON.stringify({ reading, attempt: { pending: true, token: "old-claim", at: T, by: V } }));
  writeFileSync(join(dir, "unrelated.json"), "{}");
  expect(store.get("grok")).toEqual({});
  expect(store.claimed("old-claim")).toEqual([]);
  expect(store.put("claude", reading)).toBe(true);
  expect(existsSync(old)).toBe(true);
  ageFile(old, 2 * 86400);
  expect(takeLock(lock, () => false)).toBe(true);
  expect(store.put("grok", { ...reading, takenAt: T + 1 })).toBe(true);
  expect(store.get("grok").entry.reading.takenAt).toBe(T + 1);
  expect(existsSync(old)).toBe(true);
  expect(existsSync(lock)).toBe(true);
  releaseFileLock(lock);
  expect(store.put("claude", reading)).toBe(true);
  expect(existsSync(old)).toBe(false);
  expect(existsSync(join(dir, "unrelated.json"))).toBe(true);
});

test("routr's old files go only once no older routr can be using them: over a day unchanged, with their lock absent or abandoned", async () => {
  const cache = join(scratch("legacy"), ".cache/routr"), dir = join(cache, "usage"), DAY = 24 * 3600;
  mkdirSync(cache, { recursive: true });
  for (const f of [...LEGACY_FILES, "claude-usage.json", "signed-in.json"]) writeFileSync(join(cache, f), "{}");
  // Grok's snapshot is two days old, but an older routr refreshing it right now holds its lock (taken a minute ago,
  // under its 120 s rule). Kiro's is two days old, with a lock a refresh that died long ago left. The kept readings,
  // written with no lock, are two days old. The cache mark was written a minute ago: an older routr is still running.
  const grokLock = join(cache, "cursor-usage.json.lock"), kiroLock = join(cache, "kiro-usage.json.lock");
  for (const f of ["cursor-usage.json", "kiro-usage.json", "usage-readings.json"]) ageFile(join(cache, f), 2 * DAY);
  ageFile(join(cache, "usage-refresh.json"), 60);
  writeFileSync(grokLock, JSON.stringify({ pid: process.pid, token: "older-routr" })); ageFile(grokLock, 60);
  writeFileSync(kiroLock, JSON.stringify({ pid: process.pid, token: "dead" })); ageFile(kiroLock, 3600);
  const store = fileStore(dir, { legacy: cache });
  // Reading removes nothing, and neither does a write that cannot land.
  store.get("grok");
  const blocked = fileStore(join(cache, "signed-in.json", "usage"), { legacy: cache });
  expect(blocked.put("claude", { source: "claude /usage", takenAt: T, windows: [] }, undefined)).toBe(false);
  expect(LEGACY_FILES.every((f) => existsSync(join(cache, f)))).toBe(true);
  // The first write: the old unlocked file goes, and Kiro's with its abandoned lock; a fresh one stays, and a held lock
  // keeps its file.
  store.put("claude", { source: "claude /usage", takenAt: T, windows: [] }, undefined);
  expect(readdirSync(cache).sort()).toEqual(["claude-usage.json", "cursor-usage.json", "cursor-usage.json.lock", "signed-in.json", "usage", "usage-refresh.json"]);
  expect(JSON.parse(readFileSync(grokLock, "utf8")).token).toBe("older-routr"); // never removed or taken over while held
  // That older routr stops: its lock is abandoned (past 120 s) and the mark ages out; a later write removes them.
  ageFile(grokLock, 121);
  store.put("claude", { source: "claude /usage", takenAt: T + 1, windows: [] }, undefined);
  expect(readdirSync(cache).sort()).toEqual(["claude-usage.json", "signed-in.json", "usage", "usage-refresh.json"]);
  ageFile(join(cache, "usage-refresh.json"), DAY + 60);
  store.put("claude", { source: "claude /usage", takenAt: T + 2, windows: [] }, undefined);
  expect(readdirSync(cache).sort()).toEqual(["claude-usage.json", "signed-in.json", "usage"]);
});

// ---- after an update ------------------------------------------------------------------------------------------------
test("after an update, a slow source whose last try an older routr failed is read again at once, even beside a fresh reading", async () => {
  const fresh = { ...kiroReading(kiroCredits(20), T - 600), trustedUntil: T - 600 + CLOCKS.backgroundTrustSec };
  for (const [by, starts] of [["0.7.0", 1], [null, 1], [V, 0]]) {
    const store = memoryStore({ entries: { kiro: { reading: fresh, attempt: { at: T - 300, by, outcome: "failed", code: "read_failed" } } } });
    const { r, starter } = make({ store, readers: { kiro: slow([]) } });
    const [row] = rowsOf(await r.live(["kiro"]));
    expect([by, starter.calls.length]).toEqual([by, starts]);
    if (starts) expect(row.note).toBe("20 of 100 credits used; a fresh reading is being taken in the background; the last try failed: routr could not read this usage source.");
    expect(row.headroom).toBe(0.8);
  }
  // A good try waits four hours before another background read.
  const ok = memoryStore({ entries: { kiro: { reading: fresh, attempt: { at: T - 300, by: V, outcome: "ok" } } } });
  const quiet = make({ store: ok, readers: { kiro: slow([]) } });
  await quiet.r.live(["kiro"]);
  expect(quiet.starter.calls).toEqual([]);
  quiet.clock.advance(4 * 3600);
  await quiet.r.live(["kiro"]);
  expect(quiet.starter.calls).toHaveLength(1);
});

// ---- an unreadable entry keeps saying so ----------------------------------------------------------------------------
test("a claim records its try beside an unreadable entry: doctor's read keeps saying invalid_response until a try completes", async () => {
  const dir = scratch("unreadable-claim");
  writeFileSync(join(dir, "kiro.json"), "{ not json");
  const store = fileStore(dir, { legacy: null });
  const doctorRead = async (r) => rowsOf(await r.live(["kiro"], { signIns: { kiro: { state: "yes", billing: null } }, mayRefresh: ["kiro"] }))[0];
  const { r, starter } = make({ store, readers: { kiro: slow([{ ok: false, code: "no_response" }]) } });
  for (let i = 0; i < 2; i++) {
    const row = await doctorRead(r);
    expect([i, row.failure, row.headroom]).toEqual([i, usageFailure("invalid_response"), null]);
  }
  expect(starter.calls).toHaveLength(1);
  // The refresh's own try replaces what the unreadable entry said.
  await r.refreshClaimed(tokenOf(starter.calls[0]));
  expect((await doctorRead(r)).failure).toEqual(usageFailure("no_response"));
});

test("a reading served with no live read is too old to use after a day, whatever its source: never a window that reset shown as empty", async () => {
  // A source read in the call, with nothing older standing in (Grok, Antigravity): 90% used, its week ending in 2 days.
  const weekly = (nowSec) => summarize({ pool: "grok", source: "grok usage", ts: T, windows: [{ name: "weekly", usedPct: 90, windowMin: 10080, resetsAt: T + 2 * 86400 }], nowSec });
  const { r, clock } = make({ readers: { grok: inline("grok usage", weekly) } });
  expect(rowsOf(await r.live(["grok"]))[0].headroom).toBeCloseTo(0.1);
  clock.advance(3600);
  const hourOld = rowsOf(r.kept(["grok"], { mayRefresh: [] }).served)[0];
  expect([Math.round(hourOld.headroom * 100), hourOld.ageSec]).toEqual([10, 3600]);
  // Five days on, every refresh having failed: its week has reset, and it is unknown, with its age, not 100% room.
  clock.advance(5 * 86400 - 3600);
  const old = rowsOf(r.kept(["grok"], { mayRefresh: [] }).served)[0];
  expect([old.headroom, old.windows, old.ageSec]).toEqual([null, [], 5 * 86400]);
  expect(old.note).toContain("too old to use");
  expect(old.failure).toBe(undefined); // age alone is not a failed read
  expect(CLOCKS.backgroundTrustSec).toBe(86400);
  // A kept reading with windows and no time it was taken has no age to trust; one with no windows says nothing that ages.
  const windows = [{ name: "weekly", usedPct: 10, windowMin: 10080, resetsAt: null }];
  for (const takenAt of [null, 0]) {
    const undated = make({ store: memoryStore({ entries: { grok: { reading: { source: "grok usage", takenAt, windows } } } }), readers: { grok: inline("grok usage", weekly) } });
    expect(rowsOf(undated.r.kept(["grok"], { mayRefresh: [] }).served)[0]).toMatchObject({ headroom: null, windows: [] });
  }
  const none = make({ store: memoryStore({ entries: { claude: { reading: { source: "claude /usage", takenAt: null, windows: [], class: "metered" } } } }), readers: { claude: inline("claude /usage", claude(10)) } });
  expect(rowsOf(none.r.kept(["claude"], { mayRefresh: [] }).served)[0].note ?? "").not.toContain("too old");
});
