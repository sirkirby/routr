// The launch share between metered accounts: the pure view, its place in the ranking, and the ledger it reads.
import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { poolOrder, recentLaunches } from "../../src/advice/shares.ts";
import { appendRow, closeEntry, judgeEntry, launchEntry, toEntry } from "../../src/ledger/ledger.ts";
const countLaunch = (subscription) => appendRow(launchEntry(null, { launch_id: randomUUID(), subscription }));
import { rankSubscriptions } from "../../src/advice/pick.ts";
import { loadConfig } from "../../src/setup/config.ts";
import { cfg, live, metered, none, scratch } from "../helpers.mjs";

const DAY = 86400000, NOW = 1_800_000_000_000;
const subs = (over = {}) => cfg({ subscriptions: {
  claude: { hardest_work: "strong", reserve: 0, use: "normal", share: 3, ...over.claude },
  codex: { hardest_work: "strong", reserve: 0, use: "normal", share: 1, ...over.codex },
  grok: { hardest_work: "strong", reserve: 0.1, ...over.grok },
} });
const rank = (c, counts, usage = [metered("claude"), metered("codex"), live("grok", 0.6)], level = "strong") => rankSubscriptions(level, usage, c, counts && { counts });

const two = [metered("claude"), metered("codex")], onlyMetered = (over) => { const c = subs(over); delete c.subscriptions.grok; return c; };
const names = (r) => r.ranked.map((x) => x.subscription);

test("3 to 1 with 9 of 20 launches on claude: claude is next, 30 points under its target; codex is over its own", () => {
  const r = rank(onlyMetered(), { claude: 9, codex: 11 }, two);
  expect(r.advised).toBe("claude");
  const by = Object.fromEntries(r.ranked.map((x) => [x.subscription, x]));
  expect(by.claude.share).toEqual({ weight: 3, target: 0.75, used_pct: 45, left: 0.3, launches: 9, of: 20 });
  expect(by.codex.share).toEqual({ weight: 1, target: 0.25, used_pct: 55, left: 0, launches: 11, of: 20 });
  // A share is not a headroom: metered accounts keep no number, and candidates keep their name order.
  expect([by.claude.headroom, by.claude.usable, by.codex.headroom]).toEqual([null, null, null]);
  expect(r.candidates.normal).toEqual(["claude", "codex"]);
  expect(r.note).toContain("Your settings put claude first for strong work: it is metered and its turn among the accounts set to normal: 9 of the 20 routr launches on these accounts in the last 7 days, for a part of 75%; then codex");
  expect(names(rank(onlyMetered(), { claude: 30, codex: 1 }, two))).toEqual(["codex", "claude"]);
});

test("no launches yet: the metered account with the larger weight goes first; equal ones go by name", () => {
  expect(rank(onlyMetered(), {}, two)).toMatchObject({ advised: "claude", ranked: [{ share: { used_pct: 0, left: 0.75, of: 0 } }, {}] });
  const equal = onlyMetered({ claude: { share: 2 }, codex: { share: 2 } });
  for (const counts of [{}, { claude: 4, codex: 4 }]) expect(rank(equal, counts, [...two].reverse()).advised).toBe("claude");
});

test("without a share, or with one on only one account, an unset one counts as 1", () => {
  expect(rank(onlyMetered({ codex: { share: null } }), { claude: 0, codex: 4 }, two).ranked.find((x) => x.subscription === "codex").share).toMatchObject({ weight: 1, target: 0.25 });
  const unset = onlyMetered({ claude: { share: null }, codex: { share: null } });
  expect(rank(unset, { claude: 3, codex: 1 }, two)).toMatchObject({ advised: "codex", ranked: [{ share: { weight: 1, target: 0.5 } }, {}] });
});

test("a part too small for whole percents is shown as 1%, as an account's room is", () => {
  const c = cfg({ subscriptions: Object.fromEntries([["claude", 99], ["codex", 99], ["grok", 99], ["kiro", 1]].map(([n, share]) => [n, { hardest_work: "strong", reserve: 0, share, billing: "metered" }])) });
  const r = rank(c, { claude: 1, codex: 1, grok: 1 }, ["claude", "codex", "grok", "kiro"].map(metered));
  expect(r.advised).toBe("kiro"); expect(r.ranked[0].share).toMatchObject({ target: 0.01, left: 0.01, used_pct: 0 }); expect(r.note).toContain("for a part of 1%");
});

// The maintainer's case: a lone metered seat of one harness, given the same use as the subscriptions of others.
test("a metered account in one pool with subscriptions takes its part of the launches; the rest go to the most room", () => {
  const c = cfg({ subscriptions: Object.fromEntries(["claude", "agy", "codex"].map((n) => [n, { hardest_work: "strong", reserve: 0, use: "normal" }])) });
  const usage = [live("claude", 0.4), live("agy", 0.8), metered("codex")], counts = {}, seen = [];
  for (let i = 0; i < 9; i++) { const { advised } = rank(c, counts, usage); counts[advised] = (counts[advised] ?? 0) + 1; seen.push(advised); }
  expect(seen).toEqual(["agy", "codex", "agy", "agy", "codex", "agy", "agy", "codex", "agy"]);
  // Off its turn it stands behind every subscription of the pool, also one whose room is unknown.
  expect(names(rank(c, { agy: 1, codex: 1 }, [none("claude"), live("agy", 0.8), metered("codex")]))).toEqual(["agy", "claude", "codex"]);
  // A share weighs it: 2 against each subscription's 1 is half the launches.
  c.subscriptions.codex.share = 2;
  expect(rank(c, { agy: 5, codex: 5 }, usage).ranked.find((x) => x.subscription === "codex").share).toMatchObject({ weight: 2, target: 0.5, left: 0 });
});

test("a metered account waits while a subscription of its own harness, given the same use, has room", () => {
  const c = cfg({ subscriptions: { claude: { hardest_work: "strong", reserve: 0 }, "claude-work": { harness: "claude", hardest_work: "strong", reserve: 0, share: 9 }, agy: { hardest_work: "strong", reserve: 0 } } });
  const usage = (room) => [live("claude", room), metered("claude-work"), live("agy", 0.8)];
  const waits = rank(c, { agy: 20 }, usage(0.01));
  expect([names(waits), waits.ranked.some((x) => x.share)]).toEqual([["agy", "claude", "claude-work"], false]);
  const out = rank(c, { agy: 20 }, usage(0));
  expect([out.advised, names(out)]).toEqual(["claude-work", ["claude-work", "agy", "claude"]]);
});

test("the use orders accounts across harnesses, whatever their room: first, normal, fallback, then those without room", () => {
  const use = { claude: "normal", codex: "fallback", agy: "first", grok: "first", kiro: "first" };
  const c = cfg({ subscriptions: Object.fromEntries(Object.entries(use).map(([n, u]) => [n, { hardest_work: "strong", reserve: 0, use: u }])) });
  const usage = (agy, grok) => [live("claude", 0.5), { ...live("codex", 0.9), class: "metered" }, live("agy", agy), live("grok", grok), live("kiro", 0)];
  const r = rank(c, {}, usage(0.1, 0.2));
  expect(r).toMatchObject({ advised: "grok", candidates: { first: ["agy", "grok"], normal: ["claude"], fallback: ["codex"] } });
  expect(names(r)).toEqual(["grok", "agy", "claude", "codex", "kiro"]);
  expect(r.note).toBe("Your settings put grok first for strong work: the most room of the subscriptions set to first (20% to use); then agy; after those, set to normal: claude; after those, set to fallback: codex.");
  expect(rank(c, {}, usage(0, 0)).advised).toBe("claude");
});

test("turns need a metered account with room beside another one, and a readable history", () => {
  const plain = (r) => expect(r.ranked.some((x) => x.share)).toBe(false);
  plain(rank(onlyMetered(), {}, [metered("claude"), { ...metered("codex"), signedIn: false, note: "signed out" }]));
  // Another use is another pool; an account turned off, or not given this level, is in none.
  for (const codex of [{ use: "fallback" }, { enabled: false }, { hardest_work: "standard" }]) plain(rank(onlyMetered({ codex }), {}, two));
  // No history given (the named `usage <subscription>` view): none.
  plain(rankSubscriptions("strong", two, onlyMetered(), null));
  // History that cannot be read is not zero launches: no turns, and the note says why, only where turns would apply.
  const unreadable = { counts: {}, unreadable: true }, r = rankSubscriptions("strong", two, onlyMetered(), unreadable);
  plain(r);
  expect(r.note).toContain("Metered accounts take no turns here: routr's ledger could not be read.");
  expect(rankSubscriptions("strong", two, onlyMetered({ codex: { use: "fallback" } }), unreadable).note).not.toContain("ledger");
});

const pool = (...names) => names.map((subscription) => ({ subscription, harness: subscription, class: "metered", usable: null }));
test("an exact tie goes to the larger weight, never to floating-point noise", () => {
  // Weights 1, 1, 2 with 2, 5, 5 of 12 launches: claude and kiro are both exactly 1/12 below their targets.
  expect(poolOrder(pool("claude", "codex", "kiro"), { counts: { claude: 2, codex: 5, kiro: 5 } }, { claude: { share: 1 }, codex: { share: 1 }, kiro: { share: 2 } })).toMatchObject({ due: "kiro", order: ["kiro", "claude", "codex"] });
});

test("the seven-day share matches the same launches in the old history, including an unjudged launch", () => {
  const home = scratch("share-home"), ledger = join(home, "ledger.jsonl");
  const records = [
    { subscription: "claude", at: NOW - 8 * DAY },
    { subscription: "claude", at: NOW - 6 * DAY },
    { subscription: "codex", at: NOW - 1000 },
    { subscription: "codex", at: NOW },
  ];
  const folder = join(home, ".local/state/routr/launch-counts");
  mkdirSync(folder, { recursive: true });
  const launches = records.map((r) => {
    const launch_id = randomUUID();
    writeFileSync(join(folder, launch_id + ".json"), JSON.stringify({ ...r, at: new Date(r.at).toISOString() }));
    return launchEntry(null, { ...r, launch_id });
  });
  // The old reader counted every subscription inside the window. The actual old files are ignored now.
  const oldCounts = {};
  for (const r of records) if (r.at >= NOW - 7 * DAY) oldCounts[r.subscription] = (oldCounts[r.subscription] ?? 0) + 1;
  expect(recentLaunches({ home, ledger, now: NOW })).toEqual({ counts: {} });
  expect(existsSync(ledger)).toBe(false);
  const judged = judgeEntry(launches[2], { verdict: "done", check: "pass" });
  const closed = closeEntry(judged, { end: "stopped", ended_at: NOW });
  const oldRecord = toEntry({ id: "abcd1234" }, { subscription: "claude", verdict: "done", check: "pass" });
  for (const r of [...launches, judged, closed, oldRecord]) expect(appendRow(r, ledger)).toBe(true);
  const after = recentLaunches({ home, ledger, now: NOW });
  expect(after.counts).toEqual({ claude: 1, codex: 2 });
  expect(rank(onlyMetered(), after.counts, two)).toEqual(rank(onlyMetered(), oldCounts, two));
});

test("an unreadable ledger yields no share, including when a parent is a file", () => {
  const home = scratch("share-blocked"), blocked = join(home, "blocked"), directory = join(home, "directory");
  writeFileSync(blocked, "");
  mkdirSync(directory);
  // Windows answers "not found" for a path under a file, as for a ledger not written yet: only a folder in the
  // ledger's place is unreadable there.
  for (const ledger of [directory, ...(process.platform === "win32" ? [] : [join(blocked, "ledger.jsonl")])])
    expect(recentLaunches({ ledger, now: NOW })).toEqual({ counts: {}, unreadable: true });
});

test("accounts at or above their targets keep the larger weight first", () => {
  // Weights 3, 1, 1 with 8, 2, 0 launches: claude and codex are both at or above target (left 0); kiro is due.
  expect(poolOrder(pool("claude", "codex", "kiro"), { counts: { claude: 8, codex: 2, kiro: 0 } }, { claude: { share: 3 }, codex: { share: 1 }, kiro: { share: 1 } })).toMatchObject({ due: "kiro", order: ["kiro", "claude", "codex"] });
});

test.skipIf(process.platform === "win32" || process.getuid?.() === 0)("a ledger without read permission makes the launch share unknown", () => {
  const ledger = join(scratch("share-perm"), "ledger.jsonl");
  writeFileSync(ledger, "", { mode: 0o000 });
  try { expect(recentLaunches({ ledger, now: NOW })).toEqual({ counts: {}, unreadable: true }); }
  finally { chmodSync(ledger, 0o600); }
});

test("config: share is a whole number from 1 to 99; anything else is reported and left out", () => {
  const dir = scratch("share-config"), path = join(dir, "config.json");
  const base = { hardest_work: "strong", reserve: 0 };
  writeFileSync(path, JSON.stringify({ subscriptions: { claude: { ...base, share: 3 }, codex: { ...base, share: 0 }, grok: { ...base, share: 2.5 }, agy: { ...base, share: "3" }, kiro: { ...base } } }));
  const { config, notes } = loadConfig(path);
  expect(Object.fromEntries(Object.entries(config.subscriptions).map(([n, s]) => [n, s.share]))).toEqual({ claude: 3, codex: null, grok: null, agy: null, kiro: null });
  expect(notes.filter((n) => n.includes(".share:")).length).toBe(3);
  expect(notes.find((n) => n.startsWith("subscriptions.codex.share"))).toContain("is not a whole number from 1 to 99, so it is left out");
});

const limited = (name, headroom) => ({ ...live(name, headroom), class: "metered", windows: [{ name: "spend_limit", usedPct: (1 - headroom) * 100, windowMin: null, resetsAt: null }] });
const twoToOne = () => subs({ claude: { share: 2, reserve: 0.1 }, codex: { reserve: 0.1 } });
const shareCases = [
  ["both metered", metered("claude"), metered("codex")],
  ["first limited", limited("claude", 0.9), metered("codex")],
  ["second limited", metered("claude"), limited("codex", 0.9)],
  ["both limited", limited("claude", 0.9), limited("codex", 0.3)],
];
// Weights 2 and 1 beside one subscription, which counts as 1: half, a quarter and a quarter of the launches.
for (const [shape, first, second] of shareCases) test(`2:1 launch ratio with ${shape}: a budget's number never changes whose turn it is`, () => {
  const config = twoToOne(), usage = [first, second, live("grok", 0.6)];
  for (const [counts, order] of [[{}, ["grok", "claude", "codex"]], [{ claude: 4 }, ["codex", "grok", "claude"]], [{ codex: 4 }, ["claude", "grok", "codex"]], [{ claude: 2, codex: 1, grok: 1 }, ["grok", "claude", "codex"]]]) {
    const r = rank(config, counts, usage), rows = Object.fromEntries(r.ranked.map((x) => [x.subscription, x]));
    expect([names(r), r.advised]).toEqual([order, order[0]]);
    expect([rows.claude.share, rows.codex.share, rows.grok.share]).toMatchObject([{ weight: 2, target: 0.5 }, { weight: 1, target: 0.25 }, undefined]);
    expect(r.candidates.normal).toEqual(["claude", "codex", "grok"]);
  }
});

test("a cap at its limit or reserve leaves the ratio, and its launches no longer count", () => {
  for (const room of [0, 0.1]) {
    const r = rank(twoToOne(), { claude: 8, codex: 1 }, [limited("claude", room), metered("codex"), live("grok", 0.6)]);
    expect(r.ranked.find((x) => x.subscription === "claude").share).toBeUndefined();
    expect(r.ranked.find((x) => x.subscription === "codex").share).toMatchObject({ target: 0.5, launches: 1, of: 1 });
    expect(r.candidates.normal).toEqual(["codex", "grok"]);
  }
});

test("routr usage keeps the ratio through metered/limited readings and ledger launches", async () => {
  const { usageCommand } = await import("../contract.mjs");
  const previous = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = process.env.USERPROFILE = scratch("limited-share-usage");
  try {
    for (let i = 0; i < 4; i++) expect(countLaunch("claude")).toBe(true);
    for (const [, first, second] of shareCases) {
      const out = await usageCommand([], twoToOne(), {}, { read: async () => [first, second, live("grok", 0.6)] });
      expect(out.ok).toBe(true); expect(out.subscriptions.advised).toBe("codex");
      expect(out.headline).toContain("Your settings put codex first for basic work");
      const firstRow = out.subscriptions.ranked.find((x) => x.subscription === "claude");
      expect(firstRow.headroom).toBe(first.headroom);
      if (first.windows?.length) expect(firstRow.windows[0]).toMatchObject({ window: "spend_limit", usable: 0.8 });
      expect(names(out.subscriptions)).toEqual(["codex", "grok", "claude"]);
      expect(firstRow.share).toEqual({ weight: 2, target: 0.5, used_pct: 100, left: 0, launches: 4, of: 4 });
    }
  } finally { Object.assign(process.env, previous); }
});

test("an unreadable ledger is said when the turns it costs are in a later use", () => {
  const c = cfg({ subscriptions: { claude: { hardest_work: "strong", reserve: 0, use: "first" }, codex: { hardest_work: "strong", reserve: 0 }, grok: { hardest_work: "strong", reserve: 0, billing: "metered" } } });
  const r = rankSubscriptions("strong", [live("claude", 0.5), metered("codex"), metered("grok")], c, () => ({ unreadable: true }));
  expect(r.advised).toBe("claude"); expect(r.note).toContain("routr's ledger could not be read");
});
