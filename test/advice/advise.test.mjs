// advise.ts and pick.ts: the level, the facts, and how subscriptions are ranked
import { expect, test } from "bun:test";
import { DecisionError, decisionTarget } from "../../src/advice/providers.ts";
import { advise, forSubagent, headline } from "../../src/advice/advise.ts";
import { rankSubscriptions } from "../../src/advice/pick.ts";
import { plan } from "../../src/harnesses/start-plan.ts";
import { parseLaunchArgs } from "../../src/launch/launch.ts";
import { NOW, ans, cfg, fact, live, none, scratch, win } from "../helpers.mjs";

test("rounds to the nearest level and never adjusts it", () => {
  expect(advise(ans(0.4, 0.9), cfg()).level).toBe("basic");
  expect(advise(ans(1.4, 0.9), cfg()).level).toBe("standard");
  expect(advise(ans(1.6, 0.9), cfg()).level).toBe("strong");
});

test("says when Jev is unsure and hands the decision to the agent", () => {
  const a = advise(ans(1.2, 0.3), cfg());
  expect(a.sure).toBe(false); expect(a.notes[0]).toContain("routr is between");
  expect(advise(ans(1.2, 0.85), cfg()).sure).toBe(true);
});

test("the pin's own measured profile decides what is sure and is the record a torn note quotes", () => {
  const { model, profile } = decisionTarget(null, {}); // docs/evidence.md, "Moving the pin": they move with the pin
  expect({ model, ...profile }).toMatchObject({ model: "jev-1.16.0", sure_at: 0.8, torn: { right: 30, of: 36, low: 5, high: 1 } });
  const own = { ...cfg(), sure_at: null };
  expect(advise(ans(1, 0.79), own).sure).toBe(false); expect(advise(ans(1, 0.8), own).sure).toBe(true);
  expect(advise(fact(ans(1.4, 0.5), {}), own).notes.join(" ")).toContain("on 36 real tasks it was the right level 30 times, and when it was wrong it was one level too low or too high");
});

test("a user preference is advice beside the level, not an override", () => {
  const a = advise(ans(0, 1, "review"), cfg());
  expect(a.level).toBe("basic");                                   // a rote count stays basic
  expect(a.notes.join(" ")).toContain("prefers strong for review");
  expect(advise(ans(2, 1, "review"), cfg()).notes).toEqual([]);      // nothing to say when already at the preference
});

test("preferences cover every plausible kind of work", () => {
  const a = advise(ans(1, 1, "implement", 0.1, { implement: 0.5, research: 0.4, docs: 0.1 }), cfg());
  expect(a.notes.join(" ")).toContain("research");
});

test("facts are read as yes, no, or unclear, and unclear ones go back to the agent", () => {
  const a = advise(fact(ans(1, 0.9), { names_location: 0.95, approach_open: 0.1, cause_unknown: 0.5 }), cfg());
  expect(a.facts.names_location.reading).toBe("yes"); expect(a.facts.approach_open.reading).toBe("no");
  expect(a.facts.cause_unknown.reading).toBe("unclear"); expect(a.notes.join(" ")).toContain("routr could not tell from the brief: cause_unknown");
});

test("gaps in the brief are flagged for fixing before it is sent", () => {
  const a = advise(fact(ans(1, 0.9), { states_check: 0.05, standalone: 0.1 }), cfg());
  expect(a.next.filter((n) => n.why.startsWith("Fix the brief:")).length).toBe(2);
  expect(advise(fact(ans(1, 0.9), { states_check: 0.95, standalone: 0.95 }), cfg()).notes).toEqual([]);
});

test("the user's default model is passed through, and caller-read headroom is used", () => {
  const c = cfg(); c.subscriptions.grok = { ...c.subscriptions.grok, default_model: "some-model", default_effort: "low" };
  const r = rankSubscriptions("basic", [live("claude", 0.3), { pool: "grok", source: "given by caller", given: true, ageSec: 0, windows: [], headroom: 0.97 }], c);
  expect(r.ranked[0]).toMatchObject({ subscription: "grok", usable: 0.87, usage: "given", your_default: "some-model @ low" });
});

test("high risk is called out", () => {
  const a = advise(ans(0.1, 1, "implement", 0.9), cfg());
  expect(a.high_risk).toBe(true); expect(a.notes.join(" ")).toContain("costly");
});

test("ranks by usable headroom after reserves; unknown room stays null", () => {
  const r = rankSubscriptions("basic", [live("claude", 0.6), live("codex", 0.5), none("grok")], cfg());
  expect(r.ranked.map((x) => x.subscription)).toEqual(["claude", "codex", "grok"]); // numeric room before unknown
  expect(r.ranked[2]).toMatchObject({ usage: "unknown", usable: null }); expect(r.advised).toBe("claude");
});

test("a subscription is never offered work harder than the user allows", () => {
  const r = rankSubscriptions("strong", [live("claude", 0.3), live("codex", 0.35), none("grok")], cfg());
  expect(r.advised).toBe("codex"); expect(r.excluded[0].subscription).toBe("grok");
});

test("never offers a reserve: all at reserve means no suggestion", () => {
  expect(rankSubscriptions("strong", [live("claude", 0.2), live("codex", 0.2)], cfg()).advised).toBeNull();
});

test("usage is read per call: a drained subscription drops down the ranking (P9)", () => {
  expect(rankSubscriptions("strong", [live("claude", 0.4), live("codex", 0.9)], cfg()).advised).toBe("codex");
  expect(rankSubscriptions("strong", [live("claude", 0.4), live("codex", 0.15)], cfg()).advised).toBe("claude");
});

test("the reserve shrinks as the window runs out, and each window is shown", () => {
  const c = { ...cfg(), now: NOW };
  const early = rankSubscriptions("basic", [{ pool: "claude", source: "t", ageSec: 1, headroom: 0.39, windows: [win(61, 160)] }], c).ranked.find((x) => x.subscription === "claude");
  const late = rankSubscriptions("basic", [{ pool: "claude", source: "t", ageSec: 1, headroom: 0.39, windows: [win(61, 28)] }], c).ranked.find((x) => x.subscription === "claude");
  expect(early.usable).toBe(0.15);                       // 0.39 left − 0.25 × (160/168)
  expect(late.usable).toBe(0.35);                        // 0.39 left − 0.25 × (28/168): a day from the reset, use it
  expect(late.windows[0]).toMatchObject({ window: "seven_day", used_pct: 61, resets_in_h: 28, left: 0.39, reserve_now: 0.04 });
});

test("the tightest window decides", () => {
  const c = { ...cfg(), now: NOW };
  const r = rankSubscriptions("basic", [{ pool: "claude", source: "t", ageSec: 1, headroom: 0.05, windows: [win(20, 100), { ...win(95, 1, 300), name: "five_hour" }] }], c).ranked.find((x) => x.subscription === "claude");
  expect(r.usable).toBe(0);                              // 5% left in the five-hour window − 0.25 × (1/5) reserve
});

test("worth a worker: tiny work stays with the agent, a user decision comes first, independent pieces are a reason, not a split", () => {
  expect(advise(fact(ans(0, 1), { tiny: 0.95 }), cfg()).worker).toEqual({ suggestion: "do it yourself", why: "it is one or two small edits or one command; a worker adds start-up overhead" });
  expect(advise(fact(ans(1, 1), { tiny: 0.95, needs_user: 0.9 }), cfg()).worker.suggestion).toBe("settle it with the user first");
  // 2026-12-22: Jev 1.16 reads 15 of 36 real tasks as separable, each carried by one worker: the lead hears it, and decides.
  const apart = advise(fact(ans(1, 1), { separable: 0.9, tiny: 0.1, states_check: 0.1 }), cfg());
  expect(apart.worker).toEqual({ suggestion: "worth a worker", why: "when it can run while you do something else, or your own subscription is near its reserve; the pieces read as independent, so keep them together if one worker can carry them, or split them to run side by side and ask routr again per piece" });
  expect(apart.facts.separable.reading).toBe("yes"); expect(headline(apart)).toMatch(/^routr: standard.*FIX THE BRIEF FIRST$/);
  expect(advise(fact(ans(1, 1), { separable: 0.9, tiny: 0.9 }), cfg()).worker.suggestion).toBe("do it yourself");
  expect(advise(fact(ans(1, 1), { tiny: 0.5 }), cfg()).worker).toEqual({ suggestion: "worth a worker", why: "when it can run while you do something else, or your own subscription is near its reserve" });
});

test("a torn level reads as the more likely of the two (r5)", () => {
  const torn = (probabilities, score) => ({ level: { score, confidence: 0.3, probabilities }, work_type: { choice: "implement", confidence: 1, probabilities: { implement: 1 } }, high_blast_radius: { noul: 0.1 } });
  const a = advise(torn({ 0: 0.05, 1: 0.45, 2: 0.5 }, 1.45), cfg());
  expect(a.level).toBe("strong"); expect(a.between).toEqual(["standard", "strong"]);
  expect(advise(torn({ 0: 0.48, 1: 0.52, 2: 0 }, 0.52), cfg()).level).toBe("standard");
  // Two of the real tasks behind r5 (P32): r4 advised standard and basic; both were labelled one level higher.
  expect(advise(torn({ 0: 0, 1: 0.2, 2: 0.8 }, 1.8), cfg()).level).toBe("strong");
  expect(advise(torn({ 0: 0.27, 1: 0.7, 2: 0.03 }, 0.76), cfg()).level).toBe("standard");
  expect(advise(torn({ 0: 0.5, 1: 0.5, 2: 0 }, 0.5), cfg()).level).toBe("basic"); // a tie goes to the lower level
  expect(a.notes.join(" ")).toContain("strong is the more likely");
  // Said as decided : a tie is the lower of two equals, and no spread is the rounded score.
  expect(advise(torn({ 0: 0.1, 1: 0.45, 2: 0.45 }, 1.35), cfg()).notes.join(" ")).toContain("standard is the lower of two equally likely levels");
  const flat = advise({ level: { score: 1.6, confidence: 0.3 }, work_type: { choice: "implement", confidence: 1, probabilities: { implement: 1 } }, high_blast_radius: { noul: 0.1 } }, cfg());
  expect(flat.level).toBe("strong");
  expect(flat.notes.join(" ")).toContain("routr is unsure of the level; its rounded score is strong.");
  expect(flat.notes.join(" ")).not.toContain("more likely");
  expect(advise(ans(1.6, 0.9), cfg()).between).toBeUndefined();             // sure: plain rounding, no range
});

test("dispatch's launch command, filled in, is one launch takes on every harness", async () => {
  const { adviseCommand } = await import("../contract.mjs");
  const askFn = async () => ({ provider: "typesafe", model: "jev-test", latencyMs: 1, answers: fact(ans(1.1, 0.9), {}) });
  const read = async (names) => names.map((n) => live(n, 0.5));
  const step = async (name, choice, more = {}) => {
    const c = cfg({ subscriptions: { [name]: { hardest_work: "strong", reserve: 0, ...(choice ? { by_level: { standard: choice } } : {}) }, ...more } });
    return (await adviseCommand("dispatch", "Fix it", { config: c, notes: [] }, {}, { askFn, read })).next.find((n) => n.template?.startsWith("routr launch"));
  };
  const flag = (words, name) => (words.includes(name) ? words[words.indexOf(name) + 1] : undefined);
  const cases = [["claude", { model: "m-own", effort: "high" }], ["codex", { model: "m-own", effort: "high" }], ["grok", { model: "g-own", effort: "high" }], ["grok", { model: "g-own-high" }],
    ["agy", { model: "a-own-high" }], ["kiro", { model: "auto", effort: "auto" }], ["claude", null], ["agy", null]];
  for (const [name, choice] of cases) {
    const { template } = await step(name, choice);
    const words = template.replace("<name>", "w").replace("<model>", "m-own").replace("<effort>", "high").replace("<task-file>", "t.md").replace("<advice-file>", "a.json").split(" ").slice(2);
    expect(template.includes("--effort")).toBe(name !== "agy" && choice?.model !== "g-own-high");
    expect(parseLaunchArgs(words, undefined, (o) => o.harness)).toMatchObject({ harness: name, name: "w" });
    expect(() => plan({ kind: name, model: flag(words, "--model"), effort: flag(words, "--effort"), cwd: "/tmp" })).not.toThrow();
  }
  // With the model still to choose, a Grok Build id may carry its effort: the step says when the flag is left out.
  expect((await step("grok", null)).why).toContain("Leave --effort off when the model id ends in an effort.");
  expect((await step("codex", null)).why).not.toContain("Leave --effort off");
  // --harness reaches another harness; another account of this one is reached by its name.
  const extra = { "claude-work": { harness: "claude", config_dir: scratch("work"), hardest_work: "strong", reserve: 0, use: "fallback" } };
  expect((await step("claude", null, extra)).why).toContain("name its harness, or give another claude account in --subscription in place of --harness, and say the reason in --account-why");
  expect((await step("claude", null, { codex: { hardest_work: "strong", reserve: 0 } })).why).toContain("name its harness and say the reason");
});

test("dispatch and subagent answer from a function: the decision model's reading, the ranking, and the user's fallback when it is down", async () => {
  const { adviseCommand } = await import("../contract.mjs");
  const jev = async () => ({ provider: "typesafe", model: "jev-test", latencyMs: 12.4, answers: fact(ans(1.1, 0.9), {}) });
  const read = async (names) => names.map((n) => live(n, n === "grok" ? 0.9 : 0.3));
  const d = await adviseCommand("dispatch", "Fix the parser", { config: cfg(), notes: [] }, {}, { askFn: jev, read });
  expect(d).toMatchObject({ mode: "dispatch", level: "standard", provider: "typesafe", decision_model: "jev-test", ms: 12, brief_chars: 14 });
  expect(d.subscriptions.advised).toBe("grok");
  expect(d.headline).toEndWith("; account: grok");
  // The command to launch with is filled in with the account the settings put first, and the user's model for the level.
  const launchOf = (x) => x.next.find((n) => n.template?.startsWith("routr launch")).template;
  expect(launchOf(d)).toBe("routr launch --harness grok --name <name> --model <model> --effort <effort> --task-file <task-file> --advice <advice-file>");
  const by = cfg(); by.subscriptions.codex = { ...by.subscriptions.codex, use: "first", by_level: { standard: { model: "m-own", effort: "high" } } };
  const chosen = await adviseCommand("dispatch", "Fix the parser", { config: by, notes: [] }, {}, { askFn: jev, read });
  expect(launchOf(chosen)).toContain("--harness codex --name <name> --model m-own --effort high --task-file");
  expect(chosen.next.map((n) => n.why).join(" ")).toContain("Start from codex, on m-own @ high, the user's own choice for standard work there");
  by.subscriptions.agy = { hardest_work: "strong", reserve: 0, use: "first", by_level: { standard: { model: "gem-medium" } } };
  expect(launchOf(await adviseCommand("dispatch", "Fix the parser", { config: by, notes: [] }, {}, { askFn: jev, read }))).toContain("--harness agy --name <name> --model gem-medium --task-file"); // its effort is in the model's name
  expect(d.next.map((n) => n.why).join(" ")).toContain("Quality first:");
  expect(d.next.map((n) => n.why).join(" ")).toContain("routr usage --level <chosen>");
  expect(JSON.stringify(d)).not.toContain("Fix the parser"); // the brief itself is never in the output
  const sized = await adviseCommand("subagent", "Fix it", { config: cfg(), notes: [] }, {}, { askFn: jev });
  // seen 2026-10-14: an orchestrator read "worth a worker" as leave to spawn its own subagents. A lead may spawn them now;
  // the answer says what this advice is for, which command hands work to another account, and gives a subagent's reasons.
  const steps = sized.next.map((n) => n.why).join(" ");
  expect(steps).toContain("Choose the subagent's model and effort from these facts and the codebase, and set each on the spawn where your harness takes one: what you leave unset is your harness's to choose, and may be your own model.");
  expect(steps).not.toMatch(/stronger than yourself/i); // routr sizes and suggests: no ceiling on a subagent's model
  expect(steps).toContain("This advice sizes a subagent of your own harness, which runs on your subscription with no ledger row.");
  expect(steps).toContain("Work for another account, or a review that must be independent of you, goes out with routr dispatch and routr launch --advice.");
  expect(sized.worker).toEqual({ suggestion: "worth a worker", why: "routr read no reason to keep it with you or to split it; it runs on your own subscription" });
  // Each of the three suggestions keeps its value and gets a subagent's reason; advice with none (fallback) passes through.
  const asked = (facts) => forSubagent(advise(fact(ans(1, 1), facts), cfg())).worker;
  expect(asked({ tiny: 0.95, needs_user: 0.9 })).toEqual({ suggestion: "settle it with the user first", why: "the brief leaves a decision to the user; settle it before you delegate" });
  expect(asked({ tiny: 0.95 })).toEqual({ suggestion: "do it yourself", why: "it is one or two small edits or one command; a subagent adds start-up overhead" });
  expect(asked({ separable: 0.9, tiny: 0.1 })).toEqual({ suggestion: "worth a worker", why: "routr read no reason to keep it with you; it runs on your own subscription; the pieces read as independent, so keep them together if one subagent can carry them, or split them to run side by side and ask routr again per piece" });
  expect(forSubagent({ level: "standard", facts: {} })).toEqual({ level: "standard", facts: {} });
  expect(d.worker.why).toContain("your own subscription is near its reserve"); // dispatch keeps the worker's reasons
  const down = await adviseCommand("subagent", "Fix it", { config: cfg(), notes: ["a note"] }, {}, { askFn: async () => { throw new DecisionError(decisionTarget(null, {}), "unreachable"); } });
  expect(down).toMatchObject({ ok: true, level: "standard", warnings: ["a note"], provider: "typesafe" }); // which provider was down
  expect(down.decision_model).toBeUndefined();
  expect(down.subscriptions).toBeUndefined();
  expect(down.notes).toEqual([]); expect(down.next[0].why).toContain("Judge the level yourself");
  const none = await adviseCommand("dispatch", "x", { config: { ...cfg(), subscriptions: {} }, notes: [] }, {}, { askFn: jev, read });
  expect(none.subscriptions.note).toContain("no subscriptions are configured: routr setup sets them up");
  // Another model's answers are read with its own profile: its sure_at, and its own record in the torn note.
  const clef = { sure_at: 0.7, torn: { right: 26, of: 36, low: 5, high: 5 } };
  const c = await adviseCommand("subagent", "x", { config: cfg(), notes: [] }, {}, { askFn: async () => ({ provider: "cloudflare", model: "clef", latencyMs: 400, answers: fact(ans(1.4, 0.75), {}), profile: clef }) });
  expect(c).toMatchObject({ provider: "cloudflare", decision_model: "clef", sure: true });   // 0.75 clears Clef's 0.7, not Jev's 0.8
  const torn = await adviseCommand("subagent", "x", { config: cfg(), notes: [] }, {}, { askFn: async () => ({ provider: "cloudflare", model: "clef", latencyMs: 400, answers: fact(ans(1.4, 0.5), {}), profile: clef }) });
  expect(torn.notes.join(" ")).toContain("on 36 real tasks it was the right level 26 times, and when it was wrong it was one level too low or too high");
  const own = await adviseCommand("subagent", "x", { config: { ...cfg(), sure_at: 0.9 }, notes: [] }, {}, { askFn: async () => ({ provider: "cloudflare", model: "clef", latencyMs: 400, answers: fact(ans(1.4, 0.75), {}), profile: clef }) });
  expect(own.sure).toBe(false);                                                               // a sure_at the user set wins
});

test("the headline gives the level, the kind of work, what the brief leaves open, and any warning in capitals", async () => {
  const facts = { approach_open: { reading: "yes" }, standalone: { reading: "yes" }, cross_cutting: { reading: "no" } };
  expect(headline({ level: "standard", sure: true, work_type: "debug", facts })).toBe("routr: standard, debug work; approach_open");
  expect(headline({ level: "standard", sure: false, between: ["standard", "strong"], work_type: "review", facts: { states_check: { reading: "no" } }, high_risk: true, worker: { suggestion: "worth a worker" }, notes: ["Fix the brief: it names no check"] }))
    .toBe("routr: standard (torn between standard and strong), review work; HIGH RISK; FIX THE BRIEF FIRST");
  expect(headline({ level: "basic", sure: true, work_type: "docs", facts: { states_check: { reading: "no" } }, worker: { suggestion: "settle it with the user first" } }))
    .toBe("routr: SETTLE IT WITH THE USER FIRST · basic, docs work"); // nothing is sent yet, so no brief to fix
  expect(headline({ level: "basic", sure: false })).toBe("routr: basic (unsure), unknown work");
});

test("a subscription turned off keeps its settings, is left out of dispatch with how to turn it on, and is not read", async () => {
  const { loadConfig, enabledSubscriptions } = await import("../../src/setup/config.ts");
  const { adviseCommand } = await import("../contract.mjs");
  const { writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const file = join(scratch("off"), "config.json");
  writeFileSync(file, JSON.stringify({ subscriptions: { agy: { enabled: false, hardest_work: "standard", reserve: 0.1, default_model: "g" }, codex: { hardest_work: "strong", reserve: 0.2 }, kiro: { enabled: "no", hardest_work: "basic", reserve: 0 } } }));
  const { config, notes } = loadConfig(file);
  expect(config.subscriptions.agy).toMatchObject({ enabled: false, default_model: "g", reserve: 0.1 });
  expect(config.subscriptions.kiro.enabled).toBe(true);
  expect(notes).toContain('subscriptions.kiro.enabled: "no" is not true or false, so it stays on');
  expect(enabledSubscriptions(config)).toEqual(["codex", "kiro"]);
  const read = [];
  const d = await adviseCommand("dispatch", "x", { config, notes: [] }, {}, { askFn: async () => { throw new DecisionError(decisionTarget(null, {}), "unreachable"); }, read: async (names) => { read.push(...names); return names.map((n) => live(n, 0.9)); } });
  expect(read).toEqual(["codex", "kiro"]);
  expect(d.subscriptions.excluded).toContainEqual({ subscription: "agy", why: "turned off in your settings: routr setup --enable agy" });
});

test("dispatch states how long a worker's first report has taken here for the kind of work it read, beside the suggestion, and nothing when it cannot", async () => {
  const { adviseCommand } = await import("../contract.mjs");
  const { closeEntry, judgeEntry, launchEntry } = await import("../../src/ledger/ledger.ts"); const { FIRST_REPORT_DAYS } = await import("../../src/ledger/assessment.ts");
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { randomUUID } = await import("node:crypto");
  const jev = (kind = "implement") => async () => ({ provider: "typesafe", model: "jev-test", latencyMs: 12, answers: fact(ans(1.1, 0.9, kind), {}) });
  const read = async (names) => names.map((n) => live(n, 0.5));
  const dir = scratch("first-report"), ledger = join(dir, "ledger.jsonl"), at = Date.now() - 3600000;
  const run = (kind, minutes) => {
    const row = launchEntry({ id: "ab12cd34", work_type: kind, level: "standard", sure: true }, { project: "alpha", launch_id: randomUUID(), subscription: "codex", at });
    return [row, judgeEntry(row, { verdict: "done", check: "pass" }), closeEntry(row, { end: "cleaned_up", ended_at: at + 3000000, turns: [{ at: at + minutes * 60000, by: "seen" }] })];
  };
  const write = (lines) => writeFileSync(ledger, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const ask = (mode = "dispatch", kind, opts = {}) => adviseCommand(mode, "Fix the parser", { config: cfg(), notes: [] }, {}, { askFn: jev(kind), read, ledger, ...opts });
  const SAID = /^Measured on this machine: /;

  write([...[12, 40, 26.4, 10, 90].flatMap((m) => run("implement", m)), ...[5, 6, 7, 8].flatMap((m) => run("review", m))]);
  const d = await ask();
  expect(d.worker.first_report).toEqual({ work_type: "implement", runs: 5, days: FIRST_REPORT_DAYS, minutes: 27 }); // rounded up: 26 would be true of two of the five
  expect(d.notes.filter((n) => SAID.test(n))).toEqual(["Measured on this machine: on at least half of 5 implement runs in the last 30 days, routr saw the worker's first report within 27 minutes of launch. A time is when routr looked, so the report can have come sooner."]);
  // The suggestion and its reason are the brief's reading, with the time or without it.
  const bare = await ask("dispatch", "implement", { ledger: join(dir, "none.jsonl") });
  expect([d.worker.suggestion, d.worker.why]).toEqual([bare.worker.suggestion, bare.worker.why]);
  expect(bare.worker).not.toHaveProperty("first_report");
  expect(bare.notes.some((n) => SAID.test(n))).toBe(false);
  // Too few runs of the kind read, a ledger that cannot be read, a subagent, and fallback advice: nothing is said.
  const few = await ask("dispatch", "review");
  expect([few.ok, few.worker.first_report, few.notes.some((n) => SAID.test(n))]).toEqual([true, undefined, false]);
  mkdirSync(join(dir, "folder.jsonl"));
  const unread = await ask("dispatch", "implement", { ledger: join(dir, "folder.jsonl") });
  expect([unread.ok, unread.level, unread.worker.first_report]).toEqual([true, d.level, undefined]);
  const sub = await ask("subagent");
  expect([sub.worker.first_report, sub.notes.some((n) => SAID.test(n))]).toEqual([undefined, false]);
  const down = await ask("dispatch", "implement", { askFn: async () => { throw new DecisionError(decisionTarget(null, {}), "unreachable"); } });
  expect([down.ok, down.worker, down.notes.some((n) => SAID.test(n))]).toEqual([true, undefined, false]);
  // One minute is said in the singular.
  write([1, 1, 1, 1, 1].flatMap((m) => run("docs", m / 2)));
  expect((await ask("dispatch", "docs")).notes.find((n) => SAID.test(n))).toContain("the worker's first report within 1 minute of launch.");
});
