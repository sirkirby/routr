// `routr statusline`: an optional statusline command for Claude Code. It prints the model and usage there and saves
// each snapshot to ~/.cache/routr/claude-usage.json, which the usage reader uses while it is recent; otherwise the
// reader asks Claude's own `/usage` (usage.ts), so setup no longer sets it. It keeps working for anyone who has it.
// It must never fail or print an error: a broken statusline is visible in every Claude session.
import { readFileSync } from "node:fs";
import { CLAUDE_SNAPSHOT, writeJsonAtomic } from "../platform/state-files.ts";

export function statusline() { try { run(); } catch {} }

// Is this Claude Code statusline command routr's? One test for setup, doctor, and uninstall (three copies had drifted).
// `routr` must be the whole program name (`/x/routr statusline`, `"C:\...\routr.exe" statusline`), so `myroutr statusline`
// is someone else's. The second form is the script routr shipped before it had a statusline command of its own.
export const isOurStatusline = (command: unknown) => /(^|[\\/\s"'])routr(\.exe)?["']?\s+statusline\b|claude-statusline-usage/.test(String(command ?? ""));

// The snapshot the usage reader parses. `answered` says a model response has happened this session: the statusline
// docs state `prompt_cache` appears after the first API response and `context_window.current_usage` is null before
// the first API call (recorded in docs/harnesses.md). The reader uses it only to word its note. `seen` keeps the
// last windows that did arrive, with their time, so a fresh session's first renders do not blank a good reading.
// Only inspect a field when the input is an object. Keep the statusline startup path independent of readers.
function field(value: unknown, name: string): unknown {
  return value && typeof value === "object" && Object.hasOwn(value, name) ? Reflect.get(value, name) : undefined;
}
export function snapshotFrom(data: unknown, prior: unknown, ts: number) {
  const has = (rl: unknown) => rl != null && typeof rl === "object" && Object.values(rl).some((v) => field(v, "used_percentage") != null);
  const limits = field(data, "rate_limits"), previous = field(prior, "rate_limits");
  const answered = has(limits) || field(data, "prompt_cache") != null || field(field(data, "context_window"), "current_usage") != null;
  const seen = has(limits) ? { ts, rate_limits: limits }
    : field(prior, "seen") ?? (has(previous) ? { ts: field(prior, "ts"), rate_limits: previous } : null);
  return { ts, model: field(field(data, "model"), "id") ?? null, rate_limits: limits ?? null, answered, seen };
}

function run() {
  let raw;
  try { raw = readFileSync(0, "utf8"); } catch { return; }
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return; }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    if (data === null) process.stdout.write("\n");
    return;
  }

  // Every render is written, windows or not: a seat with no quota never sends `rate_limits`, and the usage reader must
  // be able to tell that from a statusline that was never installed.
  const out = CLAUDE_SNAPSHOT(process.env.CLAUDE_CONFIG_DIR);
  let previous = null;
  try { previous = JSON.parse(readFileSync(out, "utf8")); } catch {}
  const snap = snapshotFrom(data, previous, Math.floor(Date.now() / 1000));
  try { writeJsonAtomic(out, snap); } catch {}

  const parts = [];
  const name = field(field(data, "model"), "display_name");
  if (name != null) parts.push(String(name));
  const five = field(field(snap.rate_limits, "five_hour"), "used_percentage");
  if (five != null) parts.push(`5h ${Math.floor(Number(five))}%`);
  const seven = field(field(snap.rate_limits, "seven_day"), "used_percentage");
  if (seven != null) parts.push(`7d ${Math.floor(Number(seven))}%`);
  process.stdout.write(parts.join(" · ") + "\n");
}
