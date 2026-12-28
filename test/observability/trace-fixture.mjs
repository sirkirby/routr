import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cfg, scratch } from "../helpers.mjs";
import { prepareOtel } from "../../src/observability/otel.ts";

export function exporting(env = {}) {
  const home = scratch("traces"), configPath = join(home, "config.json"), config = cfg({ subscriptions: {}, otel: { endpoint: "http://127.0.0.1:4318", consent: "1234567890abcdef1234567890abcdef" } });
  writeFileSync(configPath, JSON.stringify(config)); prepareOtel({ home });
  let tick = 1800000000000;
  const spawned = [], otel = { home, configPath, now: () => tick++, spawn: (args) => { spawned.push(args); return true; } };
  const batches = () => readdirSync(join(home, ".cache/routr/otel/traces")).filter((n) => n.endsWith(".json")).sort().map((n) => JSON.parse(readFileSync(join(home, ".cache/routr/otel/traces", n), "utf8")));
  return { home, config, otel, env, spawned, batches, spans: () => batches().flatMap((b) => b.resourceSpans[0].scopeSpans[0].spans) };
}

export const attrs = (s) => Object.fromEntries(s.attributes.map(({ key, value }) => [key, value.stringValue ?? value.boolValue ?? (value.intValue == null ? value.doubleValue ?? value.arrayValue?.values.map((v) => v.stringValue) : Number(value.intValue))]));
export const parent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
