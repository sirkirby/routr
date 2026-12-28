import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { read as ledgerRows, runOfLaunch } from "../../src/ledger/ledger.ts";
import { scratch } from "../helpers.mjs";
import { BRIEF, SENT, world } from "./headless-fixture.mjs";

test("a headless Antigravity worker's row holds what its stream said the conversation had used at its last turn, and nothing is asked; a last turn with none leaves no count", async () => {
  const w = world(), ledger = join(w.home, "used.jsonl"); delete w.env.ROUTR_NO_USED_READ;
  const total = (n) => { const f = join(w.home, `${n}.usage.json`); w.env.FAKE_AGY_USAGE = f; return f; };
  const usedOf = (l) => runOfLaunch(ledgerRows(ledger), l.launch_id).observed.used;
  const finish = (n) => { const c = w.run(["cleanup", "--worker", n]); expect(c).toMatchObject({ ok: true, state: "removed" }); return c.steps.find((s) => s.step === "used")?.detail; };
  const turn = async (n, text, file) => { expect(w.run(["send", "--name", n, "--kind", "other", "--task-file", w.task(text, file)]).state).toBe("resumed"); w.run(["wait", "--name", n, "--timeout", "20000ms"]); expect(await w.settled(n)).toBe(true); };
  const begin = async (n) => { total(n); const l = w.launch(n, w.task(BRIEF, `${n}.md`), ["--ledger", ledger], undefined, "agy"); expect([l.state, l.error]).toEqual(["prompted", undefined]);
    expect(w.run(["wait", "--name", n, "--timeout", "20000ms"]).state).toBe("finished"); expect(await w.settled(n)).toBe(true); return l; };
  try {
    // Two turns, the second in a new process that continues the conversation: the last total, not the two added.
    const a = await begin("u1"); await turn("u1", SENT, "more.md");
    const conv = w.state("u1").session_id;
    expect(w.state("u1").turns.map((t) => t.used)).toEqual([{ session: conv, count: { input: 1100, cache_read: 1000, output: 10, reasoning: 4 } }, { session: conv, count: { input: 2200, cache_read: 2000, output: 20, reasoning: 8 } }]);
    // The kept total is in no answer: not in the worker's listed turns.
    expect(JSON.stringify(w.run(["workers"]))).not.toContain("cache_read");
    expect(finish("u1")).toBe("Kept what Antigravity said its session had used when its last turn finished");
    expect(usedOf(a)).toEqual({ covers: "thread", counts: [{ model: null, input: 2200, cache_read: 2000, output: 20, reasoning: 8 }] });
    // A last turn that failed: the total kept before it leaves that turn out, so there is no count.
    const b = await begin("u2"); await turn("u2", `${SENT} FAIL`, "fail.md");
    expect(finish("u2")).toBe("No count of what its session used (no_count)");
    expect(usedOf(b)).toEqual({ missing: "no_count" });
    // A turn that failed and a later one that finished: whether the later total holds the failed turn's use is not
    // known, so there is still no count. The same for a turn whose result held no usage (an older Antigravity).
    const c = await begin("u3"); await turn("u3", `${SENT} FAIL`, "fail3.md"); await turn("u3", SENT, "after.md");
    expect(w.state("u3").turns.map((t) => [t.outcome, t.used === undefined])).toEqual([["finished", false], ["failed", true], ["finished", false]]);
    expect(usedOf(c)).toBe(undefined); finish("u3");
    expect(usedOf(c)).toEqual({ missing: "no_count" });
    const d = await begin("u4"); await turn("u4", `${SENT} NOUSAGE`, "none.md"); await turn("u4", SENT, "after4.md"); finish("u4");
    expect(usedOf(d)).toEqual({ missing: "no_count" });
  } finally { for (const n of ["u1", "u2", "u3", "u4"]) w.run(["cleanup", "--worker", n]); }
}, 120000);

test("a damaged turn cannot turn an earlier partial usage count into the worker total", async () => {
  const { headless } = await import("../../src/workers/backends/backend-headless.ts");
  const { streamUsed } = await import("../../src/ledger/used.ts");
  const dir = scratch("broken-turn");
  writeFileSync(join(dir, "state.json"), JSON.stringify({ turns: [
    { turn: 1, outcome: "finished", used: { session: "one", count: { input: 5 } } },
    { turn: 2, outcome: "failed", report: {} },
  ] }));
  expect(streamUsed(headless.keptTurns({ dir }), "one")).toEqual({ missing: "no_count" });
});
