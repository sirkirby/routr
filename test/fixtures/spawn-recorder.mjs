// Preloaded into a routr CLI by a test: each detached start routr would make (the processes module's spawnSelf) is
// written to ROUTR_TEST_SPAWNS as one JSON line, and nothing is started. With ROUTR_TEST_KIRO_PCT, Kiro's own read
// answers that share used at once, with no screen and no sign-in gate (the test seeds the sign-in answer).
import { mock } from "bun:test";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const path = fileURLToPath(new URL("../../src/platform/processes.mjs", import.meta.url));
const real = await import(path);
mock.module(path, () => ({ ...real, spawnSelf: (args) => { appendFileSync(process.env.ROUTR_TEST_SPAWNS, `${JSON.stringify(args)}\n`); return true; } }));
if (process.env.ROUTR_TEST_KIRO_PCT) {
  const { SOURCES } = await import("../../src/harnesses/harnesses.mjs");
  const pct = Number(process.env.ROUTR_TEST_KIRO_PCT);
  SOURCES.kiro.check = async () => ({ ok: true, subscription: "kiro", credits_used: pct / 2, credits_limit: 50, used_pct: pct, headroom: 1 - pct / 100 });
}
