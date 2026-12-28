import { expect, test } from "bun:test";
import { guided } from "../../src/setup/setup-guided.ts";

const schema = "https://github.com/sirkirby/routr/blob/main/docs/opentelemetry.md";

for (const existing of [false, true]) test(`guided export consent links to the exported fields before asking (${existing ? "enabled exporter" : "first setup"})`, async () => {
  const lines = [], prompts = [], menu = ["otel", "done"];
  const ui = { line: (s) => lines.push(s), note: () => {}, style: { dim: (s) => s }, glyphs: { arrow: "→" }, search: async () => "", text: async (q) => q.initial,
    multiselect: async (q) => q.initial, select: async (q) => q.message === "What would you like to do?" ? menu.shift() : q.initial,
    confirm: async (q) => {
      if (q.message === "Export OpenTelemetry to your own endpoint?") {
        prompts.push(q.initial);
        expect(lines.join("\n")).toContain(schema);
      }
      return false;
    } };
  await guided({ ui, r: { harnesses: { grok: { installed: true, signed_in: true } } },
    config: existing ? { subscriptions: { grok: { enabled: true } }, otel: { endpoint: "https://example.test", consent: "a".repeat(32) } } : null, efforts: async () => null });
  expect(prompts).toEqual([false]);
});
