// Live smoke test for the telemetry data path, on THIS machine's real ledger. Reads only; sends nothing; writes nothing.
// Run before releasing any change to what telemetry sends (CONTRIBUTING.md), and after opting in on a dogfood install:
//   bun run smoke:telemetry
// It counts fields projected as "other" without echoing rejected text, the longest string in a
// sent row (the endpoint refuses over 80), how many rows are waiting, and whether telemetry is really on here.
import { LEDGER_PATH, read } from "../src/ledger/ledger.ts";
import { loadConfig } from "../src/setup/config.ts";
import { pendingCount, telemetryRows, telemetryState, telemetryStatus } from "../src/observability/telemetry.ts";

const entries = read(LEDGER_PATH()), rows = telemetryRows(entries, "smoke");
// A launch and its revisions can project to one row. Count the projected fields directly:
// indexing a separately filtered ledger by row number can attribute the loss to another run.
const lost = new Map();
function walk(o, path = "") {
  for (const [k, v] of Object.entries(o)) {
    const field = path + k;
    if (v === "other") lost.set(field, (lost.get(field) ?? 0) + 1);
    else if (v && typeof v === "object") walk(v, field + ".");
  }
}
for (const row of rows) walk(row);
let longest = 0;
for (const r of rows) JSON.stringify(r, (k, v) => { if (typeof v === "string") longest = Math.max(longest, v.length); return v; });
const st = telemetryStatus(loadConfig().config), state = telemetryState();
console.log(`${entries.length} ledger lines · ${rows.length} rows in sent form · longest string ${longest} (endpoint limit 80)`);
console.log(`telemetry ${st.on ? "on" : `off (${st.why_off})`} · opted in ${state.opted_in_at ?? "never"} · ${st.on ? pendingCount() : 0} waiting to be sent`);
if (lost.size) {
  console.log('Fields sent as "other" (counts only). Values are hidden. Review them in your local ledger before adding safe labels to test/fixtures/seen-values.json and the allowlist.');
  for (const [field, count] of lost) console.log(`  ${field}: ${count}`);
  process.exitCode = 1;
} else console.log("no value would arrive as \"other\"");
if (longest > 80) { console.log("a row carries a string over 80 characters: the endpoint would refuse it"); process.exitCode = 1; }
