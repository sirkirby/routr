import { expect, test } from "bun:test";
import { capacityView } from "../../src/advice/capacity.ts";

test("an excluded account only reports unavailable usage when a fresh read failed", () => {
  const config = { subscriptions: { grok: { reserve: 0.1, hardest_work: "basic", use: "normal" } } };
  const reading = { pool: "grok", source: "grok /usage", ageSec: null, class: "unknown", headroom: null, windows: [], failure: { code: "read_failed" } };
  const view = capacityView("strong", [reading], config, null);
  expect(view.subscriptions.excluded).toEqual([{ subscription: "grok", why: "the user does not give it strong work" }]);
  expect(view.unavailable).toEqual([]);
  const failure = { part: "usage", subscription: "grok", source: "grok usage", code: "read_failed", why: "routr could not read this usage source.", reading: "unknown" };
  expect(capacityView("strong", [reading], config, null, { unavailable: [{ ...failure }] }).unavailable).toEqual([failure]);
});

test("an account viewed alone is not said to come first: the order takes every account", () => {
  const view = capacityView("strong", [{ pool: "codex", ageSec: 0, headroom: 0.5, windows: [], class: "included" }], { subscriptions: { codex: { hardest_work: "strong", reserve: 0, use: "fallback" } } }, null, { named: "codex" }).subscriptions;
  expect(view).toMatchObject({ advised: null, candidates: { fallback: ["codex"] }, ranked: [{ subscription: "codex" }] });
  expect(view.note).toStartWith("codex, seen alone: "); expect(view.note).not.toContain("first for");
});
