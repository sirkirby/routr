// config.ts: settings are validated and a broken config still answers
import { expect, test } from "bun:test";
import { join } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import { DEFAULTS, loadConfig } from "../../src/setup/config.ts";
import { SCRATCH, scratch } from "../helpers.mjs";

test("billing is validated and removed settings warn without rewriting config", () => {
  const odd = join(SCRATCH, "odd2.json"), raw = JSON.stringify({ subscriptions: { claude: { hardest_work: "strong", reserve: 0.1, billing: "free", metered_rank: "first", assumed_headroom: 0.9 }, codex: { hardest_work: "strong", reserve: 0.1, billing: "metered" } } });
  writeFileSync(odd, raw);
  const r = loadConfig(odd);
  expect(r.config.subscriptions.claude.billing).toBeNull(); expect(r.config.subscriptions.codex.billing).toBe("metered");
  expect(r.config.subscriptions.claude).not.toHaveProperty("metered_rank"); expect(r.config.subscriptions.claude).not.toHaveProperty("assumed_headroom");
  expect(r.notes).toHaveLength(2); expect(r.notes.join(" ")).toContain("routr setup --use claude=fallback");
  expect(readFileSync(odd, "utf8")).toBe(raw);
});

test("broken or missing config falls back to defaults with a note", () => {
  const bad = join(SCRATCH, "bad.json"); writeFileSync(bad, "{ not json");
  for (const path of [bad, "/nonexistent/config.json"]) { const r = loadConfig(path); expect(r.config.fallback_level).toBe("standard"); expect(r.notes.length).toBe(1); }
  for (const text of ["null", "[]", "3", '"x"']) {
    writeFileSync(bad, text);
    const r = loadConfig(bad);
    expect(r.config.fallback_level).toBe(DEFAULTS.fallback_level);
    expect(r.notes).toHaveLength(1); expect(r.notes[0]).toContain("config unreadable");
  }
  const odd = join(SCRATCH, "odd.json"); writeFileSync(odd, JSON.stringify({ prefer: { debug: "huge" }, subscriptions: { claude: { reserve: 0.3 } } }));
  const r = loadConfig(odd); expect(r.config.prefer.debug).toBeUndefined(); expect(r.config.subscriptions.claude.hardest_work).toBe("strong"); expect(r.notes.length).toBe(2);
  expect(r.notes.find((n) => n.includes("hardest_work is not set"))).toContain("routr setup --hardest claude=basic|standard|strong"); // the user's to set: the note says how
});

test("a config share outside 0..1 is reported and replaced: a negative reserve must not create capacity", () => {
  const f = join(scratch("cfg"), "config.json");
  writeFileSync(f, JSON.stringify({ sure_at: 7, subscriptions: { claude: { hardest_work: "strong", reserve: -1, assumed_headroom: 2 }, codex: { hardest_work: "strong", reserve: 0.2 } } }));
  const { config, notes } = loadConfig(f);
  expect(config.sure_at).toBe(DEFAULTS.sure_at);
  expect(config.subscriptions.claude.reserve).toBe(0);
  expect(config.subscriptions.claude).not.toHaveProperty("assumed_headroom");
  expect(config.subscriptions.codex.reserve).toBe(0.2);
  expect(notes.length).toBe(3);
  // Missing and explicit zero both reserve nothing. Only a missing value needs attention.
  writeFileSync(f, JSON.stringify({ subscriptions: { claude: { hardest_work: "strong" }, codex: { hardest_work: "strong", reserve: 0 } } }));
  const zero = loadConfig(f);
  expect([zero.config.subscriptions.claude.reserve, zero.config.subscriptions.codex.reserve]).toEqual([0, 0]);
  expect(zero.notes).toEqual([expect.stringContaining("routr setup --reserve claude=")]);
});

test("the decision model is a setting: a provider routr knows and a model it has measured there, else the default and a note", () => {
  const at = (decision, extra = {}) => { const p = join(SCRATCH, `decision-${Math.random()}.json`); writeFileSync(p, JSON.stringify({ ...extra, ...(decision === undefined ? {} : { decision }) })); return loadConfig(p); };
  expect(at(undefined).config.decision).toEqual([{ provider: "typesafe", model: null }]);
  expect(at({ provider: "cloudflare" }).config.decision).toEqual([{ provider: "cloudflare", model: null }]);
  expect(at({ provider: "cloudflare", model: "clef-flash" }).config.decision).toEqual([{ provider: "cloudflare", model: "clef-flash" }]);
  const unknown = at({ provider: "openrouter" });
  expect(unknown.config.decision).toEqual([{ provider: "typesafe", model: null }]);
  expect(unknown.notes.join(" ")).toContain('provider "openrouter" is not one of typesafe, cloudflare, openai, ollama');
  const unmeasured = at({ provider: "cloudflare", model: "clef-omni" });
  expect(unmeasured.config.decision).toEqual([{ provider: "typesafe", model: null }]);
  expect(unmeasured.notes.join(" ")).toContain('"clef-omni" is not one routr has measured on cloudflare');
  // sure_at follows the model unless the person sets one.
  expect(DEFAULTS.sure_at).toBeNull();
  expect(at(undefined).config.sure_at).toBeNull();
  expect(at(undefined, { sure_at: 0.9 }).config.sure_at).toBe(0.9);
});
