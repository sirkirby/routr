// The launch share between metered accounts: the pure view, its place in the ranking, and the ledger it reads.
import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { poolOrder, pastLaunches } from "../../src/advice/shares.ts";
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
// `launches`: the accounts of past launches, oldest first.
const rank = (c, launches, usage = [metered("claude"), metered("codex"), live("grok", 0.6)], level = "strong") => rankSubscriptions(level, usage, c, launches && { names: launches });

const two = [metered("claude"), metered("codex")], onlyMetered = (over) => { const c = subs(over); delete c.subscriptions.grok; return c; };
const names = (r) => r.ranked.map((x) => x.subscription);

const row = (r, name) => r.ranked.find((x) => x.subscription === name);
// Follows the advice `n` times from `launches` on, and answers the accounts it named.
const follow = (c, n, usage, launches = []) => { const all = [...launches]; for (let i = 0; i < n; i++) all.push(rank(c, all, usage).advised); return all.slice(launches.length); };
const part = (seen, name) => seen.filter((x) => x === name).length;

test("weights of 3 and 1 give three launches to one, and the note says whose turn it is", () => {
  const c = onlyMetered(), r = rank(c, ["claude", "claude", "codex"], two);
  expect(r.advised).toBe("claude");
  expect(row(r, "claude").share).toEqual({ weight: 3, target: 0.75, behind: 0.25 });
  expect(row(r, "codex").share).toEqual({ weight: 1, target: 0.25, behind: -0.25 });
  // A share is not a headroom: metered accounts keep no number, and candidates keep their name order.
  expect([row(r, "claude").headroom, row(r, "claude").usable, row(r, "codex").headroom]).toEqual([null, null, null]);
  expect(r.candidates.normal).toEqual(["claude", "codex"]);
  expect(r.note).toBe("Your settings put claude first for strong work: it is metered and its turn has come among the accounts set to normal (its part is 75% of the launches on them, and it is the furthest behind); then codex.");
  expect(names(rank(c, ["claude", "claude", "claude"], two))).toEqual(["codex", "claude"]);
  expect(part(follow(c, 40, two), "claude")).toBe(30);
});

test("no launches yet: the metered account with the larger weight goes first; equal ones go by name", () => {
  const r = rank(onlyMetered(), [], two);
  expect(r).toMatchObject({ advised: "claude", ranked: [{ share: { target: 0.75, behind: 0 } }, {}] });
  expect(r.note).toContain("the metered accounts set to normal take turns, and it is next in line");
  const equal = onlyMetered({ claude: { share: 2 }, codex: { share: 2 } });
  for (const launches of [[], ["claude", "codex"]]) expect(rank(equal, launches, [...two].reverse()).advised).toBe("claude");
});

test("without a share, or with one on only one account, an unset one counts as 1", () => {
  expect(row(rank(onlyMetered({ codex: { share: null } }), ["codex"], two), "codex").share).toMatchObject({ weight: 1, target: 0.25 });
  const unset = onlyMetered({ claude: { share: null }, codex: { share: null } });
  expect(rank(unset, ["claude"], two)).toMatchObject({ advised: "codex", ranked: [{ share: { weight: 1, target: 0.5, behind: 0.5 } }, {}] });
});

test("a part too small for whole percents is shown as 1%, as an account's room is", () => {
  const c = cfg({ subscriptions: Object.fromEntries([["claude", 99], ["codex", 99], ["grok", 99], ["kiro", 1]].map(([n, share]) => [n, { hardest_work: "strong", reserve: 0, share, billing: "metered" }])) });
  const r = rank(c, ["claude", "codex", "grok"], ["claude", "codex", "grok", "kiro"].map(metered));
  expect(r.advised).toBe("kiro"); expect(r.ranked[0].share).toMatchObject({ target: 0.01, behind: 0.01 }); expect(r.note).toContain("its part is 1% of the launches on them, and it is the furthest behind");
});

// The maintainer's case: a lone metered seat of one harness, given the same use as the subscriptions of others.
const three = (share) => cfg({ subscriptions: Object.fromEntries(["claude", "agy", "codex"].map((n) => [n, { hardest_work: "strong", reserve: 0, use: "normal", ...(n === "codex" ? { share } : {}) }])) });
const beside = [live("claude", 0.4), live("agy", 0.8), metered("codex")];
test("a metered account in one pool with subscriptions takes its part of the launches; the rest go to the most room", () => {
  expect(follow(three(), 9, beside)).toEqual(["agy", "codex", "agy", "agy", "codex", "agy", "agy", "codex", "agy"]);
  // Off its turn it stands behind every subscription of the pool, also one whose room is unknown.
  expect(names(rank(three(), ["agy", "codex"], [none("claude"), live("agy", 0.8), metered("codex")]))).toEqual(["agy", "claude", "codex"]);
  // A share weighs it: 2 against each subscription's 1 is half the launches.
  expect(part(follow(three(2), 40, beside), "codex")).toBe(20);
});

test("an account just given a use takes a few launches to join in, and does not catch up on all it missed", () => {
  const past = Array.from({ length: 60 }, (_, i) => (i % 2 ? "agy" : "claude")), seen = follow(three(), 65, beside, past);
  expect(seen.findIndex((x) => x !== "codex")).toBe(5);
  expect(part(seen.slice(5), "codex")).toBe(20); // its part from then on
  // The size of the weights does not matter, only their ratio.
  const even = (share) => follow(onlyMetered({ claude: { share }, codex: { share } }), 20, two, Array(60).fill("codex"));
  expect(even(30)).toEqual(even(1)); expect(part(even(30).slice(6), "claude")).toBe(7);
});

test("launches advised together, before any of them is recorded, still reach every account in its part", () => {
  const equal = cfg({ subscriptions: Object.fromEntries(["claude", "codex", "kiro"].map((n) => [n, { hardest_work: "strong", reserve: 0, billing: "metered" }])) }), usage = ["claude", "codex", "kiro"].map(metered);
  const together = (c, use, size) => { const all = []; while (all.length < 120) all.push(...Array(size).fill(rank(c, all, use).advised)); return all; };
  for (const size of [2, 3, 4]) for (const n of ["claude", "codex", "kiro"]) expect(Math.abs(part(together(equal, usage, size), n) - 40)).toBeLessThanOrEqual(4);
  for (const size of [2, 3, 4]) expect(Math.abs(part(together(three(), beside, size), "codex") - 40)).toBeLessThanOrEqual(4);
});

test("metered accounts never pass a subscription over for good, however many start together", () => {
  const all = ["claude", "codex", "kiro", "agy", "claude-b", "grok"], c = cfg({ subscriptions: Object.fromEntries(all.map((n) => [n, { hardest_work: "strong", reserve: 0, ...(n === "grok" ? {} : { billing: "metered", share: 4 }), ...(n === "claude-b" ? { harness: "claude" } : {}) }])) });
  const usage = [...all.slice(0, 5).map(metered), live("grok", 0.6)];
  for (const size of [1, 4, 6]) { const seen = []; while (seen.length < 420) seen.push(...Array(size).fill(rank(c, seen, usage).advised)); expect([size, part(seen.slice(120), "grok") > 0]).toEqual([size, true]); }
});

test("the smallest share gets its turns too when eight start at once", () => {
  const shares = { claude: 4, codex: 4, grok: 4, agy: 4, kiro: 4, "claude-b": 1 }, all = Object.keys(shares);
  const c = cfg({ subscriptions: Object.fromEntries(all.map((n) => [n, { hardest_work: "strong", reserve: 0, billing: "metered", share: shares[n], ...(n === "claude-b" ? { harness: "claude" } : {}) }])) }), seen = [];
  while (seen.length < 800) seen.push(...Array(8).fill(rank(c, seen, all.map(metered)).advised));
  expect(part(seen.slice(400), "claude-b")).toBeGreaterThan(0);
});

test("the parts are the same however long ago the launches were", () => {
  const ledger = join(scratch("share-sparse"), "ledger.jsonl"), seen = [];
  for (let i = 0; i < 12; i++) {
    const now = NOW + i * 9 * DAY, { advised } = rankSubscriptions("strong", beside, three(), pastLaunches({ ledger, now }));
    seen.push(advised); expect(appendRow(launchEntry(null, { launch_id: randomUUID(), subscription: advised, at: now }), ledger)).toBe(true);
  }
  expect(part(seen, "codex")).toBe(4);
});

test("a metered account waits while a subscription of its own harness, given the same use, has room", () => {
  const c = cfg({ subscriptions: { claude: { hardest_work: "strong", reserve: 0 }, "claude-work": { harness: "claude", hardest_work: "strong", reserve: 0, share: 9 }, agy: { hardest_work: "strong", reserve: 0 } } });
  const usage = (room) => [live("claude", room), metered("claude-work"), live("agy", 0.8)], past = Array(20).fill("agy");
  const waits = rank(c, past, usage(0.01));
  expect([names(waits), waits.ranked.some((x) => x.share)]).toEqual([["agy", "claude", "claude-work"], false]);
  expect(waits.note).toContain("; then claude; then claude-work, once no subscription of the same harness set to normal has room.");
  const out = rank(c, past, usage(0));
  expect([out.advised, names(out)]).toEqual(["claude-work", ["claude-work", "agy", "claude"]]);
});

test("the use orders accounts across harnesses, whatever their room: first, normal, fallback, then those without room", () => {
  const use = { claude: "normal", codex: "fallback", agy: "first", grok: "first", kiro: "first" };
  const c = cfg({ subscriptions: Object.fromEntries(Object.entries(use).map(([n, u]) => [n, { hardest_work: "strong", reserve: 0, use: u }])) });
  const usage = (agy, grok) => [live("claude", 0.5), { ...live("codex", 0.9), class: "metered" }, live("agy", agy), live("grok", grok), live("kiro", 0)];
  const r = rank(c, [], usage(0.1, 0.2));
  expect(r).toMatchObject({ advised: "grok", candidates: { first: ["agy", "grok"], normal: ["claude"], fallback: ["codex"] } });
  expect(names(r)).toEqual(["grok", "agy", "claude", "codex", "kiro"]);
  expect(r.note).toBe("Your settings put grok first for strong work: the most room of the subscriptions set to first (20% to use); then agy; after those, set to normal: claude; after those, set to fallback: codex.");
  expect(rank(c, [], usage(0, 0)).advised).toBe("claude");
});

test("turns need a metered account with room beside another one, and a readable history", () => {
  const plain = (r) => expect(r.ranked.some((x) => x.share)).toBe(false);
  plain(rank(onlyMetered(), [], [metered("claude"), { ...metered("codex"), signedIn: false, note: "signed out" }]));
  // Another use is another pool; an account turned off, or not given this level, is in none.
  for (const codex of [{ use: "fallback" }, { enabled: false }, { hardest_work: "standard" }]) plain(rank(onlyMetered({ codex }), [], two));
  // No history given (the named `usage <subscription>` view): none.
  plain(rankSubscriptions("strong", two, onlyMetered(), null));
  // History that cannot be read is not zero launches: no turns, and the note says why, only where turns would apply.
  const unreadable = { names: [], unreadable: true }, r = rankSubscriptions("strong", two, onlyMetered(), unreadable);
  plain(r);
  expect(r.note).toContain("Metered accounts take no turns here: routr's ledger could not be read.");
  expect(rankSubscriptions("strong", two, onlyMetered({ codex: { use: "fallback" } }), unreadable).note).not.toContain("ledger");
});

const pool = (...names) => names.map((subscription) => ({ subscription, harness: subscription, class: "metered", usable: null }));
test("an exact tie goes to the larger weight, then to the one that has waited longest, never to floating-point noise", () => {
  const order = (names, shares) => poolOrder(pool("claude", "codex", "kiro"), { names }, Object.fromEntries(["claude", "codex", "kiro"].map((n, i) => [n, { share: shares[i] }]))).order;
  expect(order(["codex"], [2, 1, 2])).toEqual(["claude", "kiro", "codex"]);
  expect(order(["claude", "codex", "kiro"], [1, 1, 1])).toEqual(["claude", "codex", "kiro"]);
  expect(order(["kiro", "codex", "claude"], [1, 1, 1])).toEqual(["kiro", "codex", "claude"]);
  expect(order(["kiro", "codex", "claude", "claude"], [1, 1, 2])).toEqual(["kiro", "codex", "claude"]);
});

test("the turns read each launch of the ledger once, oldest first, also an unjudged one, and nothing of the old history", () => {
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
  expect(pastLaunches({ home, ledger, now: NOW })).toEqual({ names: [] });
  expect(existsSync(ledger)).toBe(false);
  const judged = judgeEntry(launches[2], { verdict: "done", check: "pass" });
  const closed = closeEntry(judged, { end: "stopped", ended_at: NOW });
  const oldRecord = toEntry({ id: "abcd1234" }, { subscription: "claude", verdict: "done", check: "pass" });
  for (const r of [...launches, judged, closed, oldRecord]) expect(appendRow(r, ledger)).toBe(true);
  expect(pastLaunches({ home, ledger, now: NOW })).toEqual({ names: ["claude", "claude", "codex", "codex"] });
});

test("an unreadable ledger yields no share, including when a parent is a file", () => {
  const home = scratch("share-blocked"), blocked = join(home, "blocked"), directory = join(home, "directory");
  writeFileSync(blocked, "");
  mkdirSync(directory);
  // Windows answers "not found" for a path under a file, as for a ledger not written yet: only a folder in the
  // ledger's place is unreadable there.
  for (const ledger of [directory, ...(process.platform === "win32" ? [] : [join(blocked, "ledger.jsonl")])])
    expect(pastLaunches({ ledger, now: NOW })).toEqual({ names: [], unreadable: true });
});

test.skipIf(process.platform === "win32" || process.getuid?.() === 0)("a ledger without read permission makes the launch share unknown", () => {
  const ledger = join(scratch("share-perm"), "ledger.jsonl");
  writeFileSync(ledger, "", { mode: 0o000 });
  try { expect(pastLaunches({ ledger, now: NOW })).toEqual({ names: [], unreadable: true }); }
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
  for (const [launches, order] of [[[], ["grok", "claude", "codex"]], [["claude", "claude", "claude"], ["grok", "codex", "claude"]], [["claude", "claude", "grok"], ["codex", "grok", "claude"]], [["codex", "codex", "codex"], ["claude", "grok", "codex"]], [["claude", "codex", "claude"], ["grok", "codex", "claude"]]]) {
    const r = rank(config, launches, usage), rows = Object.fromEntries(r.ranked.map((x) => [x.subscription, x]));
    expect([names(r), r.advised]).toEqual([order, order[0]]);
    expect([rows.claude.share, rows.codex.share, rows.grok.share]).toMatchObject([{ weight: 2, target: 0.5 }, { weight: 1, target: 0.25 }, undefined]);
    expect(r.candidates.normal).toEqual(["claude", "codex", "grok"]);
  }
});

test("a cap at its limit or reserve leaves the ratio, and its launches no longer count", () => {
  for (const room of [0, 0.1]) {
    const r = rank(twoToOne(), ["codex", "claude", "claude"], [limited("claude", room), metered("codex"), live("grok", 0.6)]);
    expect(r.ranked.find((x) => x.subscription === "claude").share).toBeUndefined();
    expect(r.ranked.find((x) => x.subscription === "codex").share).toEqual({ weight: 1, target: 0.5, behind: -0.5 });
    expect(r.candidates.normal).toEqual(["codex", "grok"]);
  }
});

test("routr usage keeps the ratio through metered/limited readings and ledger launches", async () => {
  const { usageCommand } = await import("../contract.mjs");
  const previous = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = process.env.USERPROFILE = scratch("limited-share-usage");
  try {
    for (const name of ["claude", "claude", "claude", "grok"]) expect(countLaunch(name)).toBe(true);
    for (const [, first, second] of shareCases) {
      const out = await usageCommand([], twoToOne(), {}, { read: async () => [first, second, live("grok", 0.6)] });
      expect(out.ok).toBe(true); expect(out.subscriptions.advised).toBe("codex");
      expect(out.headline).toContain("Your settings put codex first for basic work");
      const firstRow = out.subscriptions.ranked.find((x) => x.subscription === "claude");
      expect(firstRow.headroom).toBe(first.headroom);
      if (first.windows?.length) expect(firstRow.windows[0]).toMatchObject({ window: "spend_limit", usable: 0.8 });
      expect(names(out.subscriptions)).toEqual(["codex", "grok", "claude"]);
      expect(firstRow.share).toEqual({ weight: 2, target: 0.5, behind: -1 });
    }
  } finally { Object.assign(process.env, previous); }
});

test("an unreadable ledger is said when the turns it costs are in a later use", () => {
  const c = cfg({ subscriptions: { claude: { hardest_work: "strong", reserve: 0, use: "first" }, codex: { hardest_work: "strong", reserve: 0 }, grok: { hardest_work: "strong", reserve: 0, billing: "metered" } } });
  const r = rankSubscriptions("strong", [live("claude", 0.5), metered("codex"), metered("grok")], c, () => ({ unreadable: true }));
  expect(r.advised).toBe("claude"); expect(r.note).toContain("routr's ledger could not be read");
});

test("the ledger is read at most once for a ranking, however many uses take turns", () => {
  const c = cfg({ subscriptions: Object.fromEntries(["claude", "codex", "grok", "kiro"].map((n, i) => [n, { hardest_work: "strong", reserve: 0, billing: "metered", use: i < 2 ? "normal" : "fallback" }])) });
  let reads = 0; const r = rankSubscriptions("strong", ["claude", "codex", "grok", "kiro"].map(metered), c, () => { reads++; return { names: [] }; });
  expect([reads, r.ranked.filter((x) => x.share).length]).toEqual([1, 4]);
});

test("the settings file's `first` reaches the ranking, the board's headline and its answer", async () => {
  const dir = scratch("first-use"), path = join(dir, "config.json"), base = { hardest_work: "strong", reserve: 0 };
  writeFileSync(path, JSON.stringify({ subscriptions: { claude: base, agy: { ...base, use: "first" }, codex: { ...base, use: "fallback" } } }));
  const { config, notes } = loadConfig(path), rows = [live("claude", 0.9), live("agy", 0.1), live("codex", 0.9)];
  expect(notes.filter((n) => n.includes("use"))).toEqual([]);
  expect(rankSubscriptions("strong", rows, config, { names: [] })).toMatchObject({ advised: "agy", candidates: { first: ["agy"], normal: ["claude"], fallback: ["codex"] } });
  const { boardCommand } = await import("../../src/views/board.ts");
  const b = await boardCommand([], config, { ledger: join(dir, "none.jsonl"), usage: () => ({ rows, refreshing: [] }) });
  expect(b.headline).toContain("; agy is first for basic work");
});
