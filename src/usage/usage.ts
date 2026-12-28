// Live usage per subscription, read from what each harness writes locally or answers through its own CLI. Read-only.
// headroom = remaining share of the TIGHTEST window (0..1). No pace or burn modelling: the router decides on what is left.
// Every pool has windows and a payment class: `included` (a plan), `metered` (billed per use),
// or `unknown` (nothing readable). Measured 2026-09-22 on a ChatGPT Enterprise seat: no windows at all, only
// `credits.unlimited: true`, and a plan name of `business`. So the shape is the key, never the plan name.
import { CLAUDE_SNAPSHOT, home } from "../platform/state-files.ts";
import { probe, run } from "../platform/processes.ts";
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GROK } from "../harnesses/grok-command.ts";
import { usageFailure } from "./usage-failure.ts";

export { CLAUDE_SNAPSHOT };
export const CODEX_SESSIONS = () => join(home(), ".codex/sessions");
const now = () => Date.now() / 1000;

// Where a reading came from in time travels as plain fields on the row a reader returns, so a spread keeps them:
// `takenAt` (seconds, null when nothing was read), `trustedUntil` (seconds: its source's own limit on how long it may be
// used, when it has one: a resetless Codex stop for 5 minutes, a Kiro reading for a day) and `windowSince`
// (seconds, by window name: a window that reset since it was read starts at its reset, never back at the reading). They
// are provenance, not command fields: the usage-readings module serves the row without them (`servedRow`), and
// OpenTelemetry stamps a headroom observation with them, never with now.
const PROVENANCE = ["takenAt", "trustedUntil", "windowSince"] as const;

import { fields } from "../platform/fields.ts";
import type { Account } from "../harnesses/accounts.ts";
import { summarize, type Reading, type RankingRow } from "./reading.ts";
export { summarize };

// What every entry point of the usage-readings module serves for one subscription: `row`, exactly the reader's row
// without its provenance, and that provenance in milliseconds (`takenAt`, and `windowSince` by window name), which only
// OpenTelemetry reads. A value already served passes through, so a command can take either.
const numeric = (value: unknown) => typeof value === "number" ? value : null;
const ms = (sec: unknown) => (typeof sec === "number" && Number.isFinite(sec) && sec > 0 && Number.isSafeInteger(Math.round(sec * 1000)) ? Math.round(sec * 1000) : null);
type Row = RankingRow & Pick<Reading, typeof PROVENANCE[number]>;
type PublicRow<T> = T extends unknown ? Omit<T, typeof PROVENANCE[number]> : never;
export type Served = { key: string; row: PublicRow<RankingRow>; takenAt: number | null; windowSince: Record<string, number> };
export function servedRow(x: Served | (Row & { key?: string }), key = x.key ?? ("pool" in x ? x.pool : "")): Served {
  if ("row" in x) return x;
  const row = { ...x };
  for (const k of PROVENANCE) delete row[k];
  const windowSince = Object.fromEntries(Object.entries(x?.windowSince ?? {}).flatMap(([n, t]): [string, number][] => { const stamp = ms(t); return stamp == null ? [] : [[n, stamp]]; }));
  return { key, row, takenAt: ms(x?.takenAt), windowSince };
}
export const failedUsage = (pool: string, source: string, code: unknown = "read_failed") => summarize({ pool, source, failure: usageFailure(code) });

// A cap's period is not assumed. When its reset falls on a UTC month boundary the window is that month (the vendors
// document monthly caps resetting on the 1st at 00:00 UTC); otherwise the length is unknown and the ranker holds the
// full reserve instead of tapering it.
export function monthMinutes(resetsAt: number | null | undefined) {
  if (!resetsAt) return null;
  const d = new Date(resetsAt * 1000);
  if (d.getUTCDate() !== 1 || d.getUTCHours() || d.getUTCMinutes() || d.getUTCSeconds() > 1) return null;
  // Codex 0.166.0, 2026-11-03: boundary and boundary +1 s observed; period length uses the boundary.
  d.setUTCSeconds(0, 0);
  return Math.round((d.getTime() - Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)) / 60000);
}

// How long a resetless Codex spend stop holds: its reset is unknown, so it is not trusted for longer. A judgment, not
// a measurement (the stop has not been seen live).
export const CODEX_STOP_SEC = 300;
// How old the session log's reading may be and still stand for a live read when the app server fails: as fresh as
// Claude's statusline snapshot must be (CLAUDE_FRESH_SEC). Older, it is a kept reading, and says its age.
const CODEX_LOG_FRESH_SEC = 5 * 60;

// One reader for both Codex shapes: the app-server's camelCase and the session log's snake_case. Pure, so the recorded
// shapes (an Enterprise seat, a Pro login) are tests. Observed 2026-09-22: the Enterprise seat has `primary` and
// `secondary` null and `credits.unlimited` true; the Pro login one weekly `primary` and credits off.
export function codexSnapshot(input: unknown, source: string, ts: number, nowSec = now()) {
  const rl = fields(input);
  const g = (o: unknown, camel: string, snake: string) => fields(o)[camel] ?? fields(o)[snake];
  const win = (name: string, w: unknown) => ({ name, usedPct: numeric(g(w, "usedPercent", "used_percent")), windowMin: numeric(g(w, "windowDurationMins", "window_minutes")), resetsAt: numeric(g(w, "resetsAt", "resets_at")) });
  const ws = ["primary", "secondary"].filter((k) => rl[k]).map((k) => win(k, rl[k]));
  const cap = g(rl, "individualLimit", "individual_limit"), credits = fields(rl.credits);
  const notes = [];
  const stopped = g(rl, "spendControlReached", "spend_control_reached") === true;
  // A member credit limit (the owner's monthly cap) is one more window: the tightest wins, as with any other.
  // A stop beside a cap with room is synthetic, not seen live: the stop wins and keeps the cap reset.
  if (cap) { const resetsAt = numeric(g(cap, "resetsAt", "resets_at")); ws.push({ name: "monthly_cap", usedPct: stopped ? 100 : 100 - Number(g(cap, "remainingPercent", "remaining_percent")), windowMin: monthMinutes(resetsAt), resetsAt }); }
  // Resetless stops (unobserved) expire after CODEX_STOP_SEC, including logs: an old stop cannot block a seat forever.
  if (stopped && !cap) {
    if (!(Number.isFinite(ts) && nowSec - ts >= 0 && nowSec - ts < CODEX_STOP_SEC))
      return summarize({ pool: "codex", source, ts, nowSec, note: "spend control reading is too old to use: its reset is unknown" });
    ws.push({ name: "spend_limit", usedPct: 100, windowMin: null, resetsAt: null });
  }
  const until = stopped && !cap ? ts + CODEX_STOP_SEC : undefined;
  const reached = g(rl, "rateLimitReachedType", "rate_limit_reached_type");
  if (reached) notes.push("a rate limit was reached");
  if (g(rl, "spendControlReached", "spend_control_reached") === true) notes.push("spend control reached: the cap is used up");
  const hasCredits = Boolean(g(credits, "hasCredits", "has_credits"));
  // Metered only with NO windows: the one observed shape. Credits beside windows (a Business seat past its included
  // usage; claimed, not observed) leave the windows in charge and are only noted. A finite balance without windows is
  // also claimed: it is a quota of sorts, but not a share. Only a numeric balance is displayable.
  const metered = !cap && !ws.length && (credits?.unlimited || hasCredits);
  const balance = typeof credits?.balance === "number" ? credits.balance
    : typeof credits?.balance === "string" && /^\d+(?:\.\d+)?$/.test(credits.balance) ? Number(credits.balance) : null;
  if (metered) notes.push(credits.unlimited ? "metered: unlimited credits, usage is billed, no quota reported"
    : `metered: workspace credits${Number.isFinite(balance) ? ` (balance ${balance})` : ""}, usage is billed, no window reported`);
  else if (!cap && !stopped && ws.length && (credits?.unlimited || hasCredits)) notes.push("workspace credits are on: the harness keeps working past 100% on billed usage");
  return summarize({ pool: "codex", source, ts, windows: ws, note: notes.join("; ") || undefined, cls: cap || stopped || metered ? "metered" : undefined, nowSec, until });
}

// The Claude snapshot `routr statusline` writes. Windows come from `rate_limits`; `spend_limit` (behind a Claude apps
// gateway) is a cap whose used share can pass 100, clamped here. A render with no windows (a session's first renders,
// or a plan that sends none) is served the last windows seen, however old: `ageSec` says how old, and a lapsed window
// rolls over to empty, as before. Absence is NOT read as "no quota": the statusline docs list only Pro and Max as
// sending `rate_limits` (yet a Team seat's `/usage` shows the same windows: the plan does not change it), and a plan
// with no quota is the user's `billing: "metered"` to say, unless Claude's sign-in status says so (an API key: usage-readings.ts).
// The one `reason` a reading carries when its harness answered and showed no windows (Claude's `/usage`, Codex's app
// server on a key sign-in), so doctor and billing key on it and not on the wording of the note.
export const NO_WINDOWS_AFTER_ANSWER = "no_windows_after_answer";
export function claudeSnapshot(input: unknown, nowSec = now()) {
  const s = fields(input);
  const mins: Record<string, number | null> = { five_hour: 300, seven_day: 10080, spend_limit: null };
  const toWs = (rl: unknown) => Object.entries(fields(rl)).flatMap(([k, value]) => {
    const v = fields(value);
    return Object.hasOwn(mins, k) && v.used_percentage != null ? [{ name: k, usedPct: Math.min(100, Number(v.used_percentage)), windowMin: mins[k], resetsAt: numeric(v.resets_at) }] : [];
  });
  let ws = toWs(s.rate_limits), ts = numeric(s.ts);
  if (!ws.length && s.seen) { ws = toWs(fields(s.seen).rate_limits); ts = numeric(fields(s.seen).ts); }
  if (ws.length) return summarize({ pool: "claude", source: "statusline", ts, windows: ws, cls: ws.some((w) => w.name === "spend_limit") ? "metered" : "included", nowSec });
  return summarize({ pool: "claude", source: "statusline", ts: numeric(s.ts), note: s.answered
    ? "Claude reports no usage windows for this seat. A plan with no quota that routr does not recognise sends none: a seat with no quota is set with `billing: \"metered\"` for claude in the config"
    : "no windows yet: Claude reports usage after its first response of a session", nowSec, reason: s.answered ? NO_WINDOWS_AFTER_ANSWER : undefined });
}

function newestFile(dir: string) {
  // sessions/YYYY/MM/DD/*.jsonl: descend into the lexically last directory at each level.
  let cur = dir;
  for (let i = 0; i < 3; i++) {
    const subs = existsSync(cur) ? readdirSync(cur).filter((n) => /^\d+$/.test(n)).sort() : [];
    if (!subs.length) return null;
    cur = join(cur, subs[subs.length - 1]);
  }
  const files = readdirSync(cur).filter((f) => f.endsWith(".jsonl")).map((f) => join(cur, f));
  return files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0] ?? null;
}

export function readCodex({ sessions = CODEX_SESSIONS(), nowSec = now() } = {}) {
  const f = newestFile(sessions);
  if (!f) return summarize({ pool: "codex", source: "session log" });
  const lines = readFileSync(f, "utf8").split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"rate_limits"')) continue;
    try {
      const o = fields(JSON.parse(lines[i])), payload = fields(o.payload);
      const rl = fields(payload.rate_limits ?? fields(payload.info).rate_limits ?? o.rate_limits);
      if (!rl?.primary && !rl?.credits && !rl?.individualLimit && !rl?.individual_limit && !rl?.spendControlReached && !rl?.spend_control_reached) continue;
      return codexSnapshot(rl, "session log", Date.parse(String(o.timestamp)) / 1000, nowSec);
    } catch {}
  }
  return summarize({ pool: "codex", source: "session log" });
}

// Claude's own `/usage`, in print mode: a local command (`"local_command":"usage"`, 0 turns, 0 cost; Claude Code
// 2.1.289, 2026-10-05, Max plan). Its text, as measured:
//   Current session: 1% used · resets Oct 5 at 3:59pm (America/Detroit)
//   Current week (all models): 90% used · resets Oct 5 at 9:59pm (America/Detroit)
//   Current week (Fable): 0% used · resets Oct 5 at 10pm (America/Detroit)
// The session and all-models lines take the statusline's window names, so ranking, reserves and doctor treat both
// sources alike. A weekly line scoped to one model is counted in the note and never named: routr's advice carries no
// model names (AGENTS.md), and the router does not choose models. Anything else (the line about the subscription,
// the local breakdown that follows) is left out. The same lines on Max and Team (measured). An API key login shows only a
// session cost summary and no windows (measured 2026-10-07), as a subscription without its credentials does: its class
// comes from `claude auth status` instead (the harness auth status reading).
const CLAUDE_LINES: Record<string, { name: string; windowMin: number }> = { "session": { name: "five_hour", windowMin: 300 }, "week (all models)": { name: "seven_day", windowMin: 10080 } };
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// The wall time in a zone at the instant `ms`, read back as if it were UTC (ms), from Intl alone (no time zone data of
// routr's own).
function wallAt(ms: number, zone: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
}
// Every instant (epoch ms) at which the zone's clock shows this wall time: one as a rule, two in the hour a clock goes
// back (ambiguous), none in the hour it skips forward (nonexistent). Each offset in force within a day either side is
// tried, and an instant counts only if it reads back as the same wall time in that zone.
function wallTimes(y: number, mo: number, d: number, h: number, mi: number, zone: string) {
  const asUtc = Date.UTC(y, mo, d, h, mi), day = 86400000;
  const offsets = new Set([asUtc - day, asUtc, asUtc + day].map((ms) => wallAt(ms, zone) - ms));
  return [...new Set([...offsets].map((o) => asUtc - o))].filter((t) => wallAt(t, zone) === asUtc).sort((a, b) => a - b);
}
// "Oct 5 at 3:59pm (America/Detroit)" → epoch seconds, or null when it does not read exactly so. It names no year: of
// last year's, this year's and next year's, the occurrence nearest now; a reset just past stays past, and summarize
// rolls its window over, as for the statusline. One further from now than `maxSec` (the window's length and a day) is
// not a reading of this window: null. A wall time the clock skips is null; one it shows twice takes the LATER instant,
// so a window is never rolled over before its reset (no headroom invented), and the instant is the end of the minute
// shown (below). Never guessed: null, and the note says so.
export function parseClaudeReset(text: unknown, nowSec = now(), maxSec = Infinity) {
  const m = String(text ?? "").trim().match(/^([a-z]{3})[a-z]*\.?\s+(\d{1,2})\s+at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s*\(([A-Za-z0-9_+\-/]+)\)$/i);
  if (!m) return null;
  const mo = MONTHS.indexOf(m[1].toLowerCase()), d = +m[2], h12 = +m[3], mi = +(m[4] ?? 0);
  if (mo < 0 || d < 1 || h12 < 1 || h12 > 12 || mi > 59) return null;
  const h = (h12 % 12) + (m[5].toLowerCase() === "pm" ? 12 : 0); // 12am is 0, 12pm is 12
  const year = new Date(nowSec * 1000).getUTCFullYear();
  try {
    // The year first, by the wall time read as UTC (within hours of the truth), then the instant in that year alone:
    // a wall time skipped this year must not borrow another year's.
    const y = [year - 1, year, year + 1].filter((x) => d <= new Date(Date.UTC(x, mo + 1, 0)).getUTCDate())
      .sort((a, b) => Math.abs(Date.UTC(a, mo, d, h, mi) / 1000 - nowSec) - Math.abs(Date.UTC(b, mo, d, h, mi) / 1000 - nowSec))[0];
    const at = y == null ? null : wallTimes(y, mo, d, h, mi, m[6]).at(-1);
    // The text shows minutes only, and "3:59pm" may mean any second of that minute: the reset is taken as the
    // minute's END (+59 s), so a full window is never rolled over up to a minute early, headroom invented.
    const end = at == null ? null : at / 1000 + 59;
    return end != null && Math.abs(end - nowSec) <= maxSec ? end : null;
  } catch { return null; } // a zone Intl does not know
}

// The text of Claude's `/usage` → the windows routr ranks on, and a note. Pure, so the measured text is a test.
// A window's line is its name, its percentage, then parts set off by "·": the one that starts "resets" is read, and
// any other is passed over (2.1.345 added "day 4 of 7" before it, which broke a reader that expected the reset
// alone: docs/harnesses.md), so a part Claude adds later costs no reading. A reset is never guessed: with two parts
// about a reset, or one in other words than "resets <time>", the window has none and the note says so.
export function parseClaudeUsage(text: unknown, nowSec = now()) {
  const windows = [], scoped = [], unread = [];
  let unparsed = 0; // lines that start like a usage window but do not read as one
  for (const line of String(text ?? "").split("\n")) {
    const m = line.trim().match(/^Current (session|week \(([^)]*)\))\s*:\s*(\d+(?:\.\d+)?)%\s*used((?:\s*·[^·]*)*)$/i);
    if (!m) { if (/^current (session|week)\b/i.test(line.trim())) unparsed++; continue; }
    // A part with nothing in it, or "resets" with no time, is a line cut short: unreadable, as before.
    const parts = m[4].split("·").slice(1).map((part) => part.trim());
    if (parts.some((part) => !part || /^resets$/i.test(part))) { unparsed++; continue; }
    const used = Number(m[3]), key = m[1].toLowerCase(), known = CLAUDE_LINES[key];
    if (!known) { scoped.push(used); continue; } // a weekly limit for one model: counted, never named
    const about = parts.filter((part) => /reset|renew/i.test(part));
    const reset = about.length === 1 ? about[0].match(/^resets\s+(.+)$/i)?.[1] ?? null : null;
    const resetsAt = reset ? parseClaudeReset(reset, nowSec, known.windowMin * 60 + 86400) : null;
    if (about.length && resetsAt == null) unread.push(known.name);
    windows.push({ name: known.name, usedPct: Math.min(100, used), windowMin: known.windowMin, resetsAt });
  }
  const note = [
    scoped.length && `plus ${scoped.length} model-specific weekly limit${scoped.length === 1 ? "" : "s"} (highest ${Math.max(...scoped)}% used), not ranked on`,
    unread.length && `reset time not read for ${unread.join(", ")}: that window is not rolled over at its reset`,
  ].filter(Boolean).join("; ");
  return { windows, note: note || undefined, ...(unparsed ? { unparsed } : {}) };
}

// How routr reads Claude's usage. The statusline snapshot costs nothing and is written on every Claude turn, so a
// recent one is used as it is. Five minutes is a judgment, not a measurement: a working session renders far more
// often than that, and a weekly window does not move much in five minutes. Otherwise Claude's own `/usage` is read in
// the call, through its CLI, as Codex, Grok Build and Antigravity are: routr never needs to own Claude's single statusline slot.
export const CLAUDE_FRESH_SEC = 5 * 60;
// Measured 2026-10-05 (2.1.289, macOS, load average 9 to 14 from other agents): 4.4 to 5.2 s wall with the user's
// hooks and MCP servers off (5 reads), 6.8 to 8.8 s with them on (Claude reports ~2 s of that as its own). No hang in
// 18 reads, unlike agy's one in six, so one try, with room for a slower machine; a hang costs this once, and the call
// carries on with the fallback.
const CLAUDE_TIMEOUT_MS = 12000;
// `quiet`: the registry's arguments that keep the user's hooks and MCP servers out of routr's read (harnesses.ts).
// `--no-session-persistence` leaves no session file. It runs in a private folder of its own under the system temp
// folder, never the user's project (as Kiro's /usage runs in the temp folder).
export const claudeUsageArgs = (quiet: string[] = []) => ["-p", "/usage", "--output-format", "json", "--no-session-persistence", ...quiet];
const readJson = (file: string): unknown => { try { return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null; } catch { return null; } };

// Claude still makes `~/.claude/projects/<folder>/memory`, empty, for the folder it ran in (measured 2.1.289: the
// folder is the path with every character but a letter or digit turned into `-`, macOS's /var resolved to
// /private/var). So each read runs in a folder routr has just made (`routr-claude-XXXXXX` under the temp folder):
// the project folder Claude names after it belongs to this read alone, not inferred from "absent before". It is
// removed only after Claude exited normally (after a timeout routr's kill may land before Claude's last write), only
// as real folders (a symlink or, on Windows, a junction, which lstat reports as a symlink, is never followed), and
// only with rmdir, so a folder that is not empty stays, and only while the private folder is still the one routr made.
// The naming is Claude's own: a folder named otherwise is simply not found, and any surprise leaves things as they are.
const claudeProjectsDir = () => join(home(), ".claude/projects");
export const claudeProjectFolders = (cwd: string, projects = claudeProjectsDir()) => {
  let real = cwd; try { real = realpathSync(cwd); } catch {}
  return [...new Set([cwd, real].map((x) => join(projects, x.replace(/[^A-Za-z0-9]/g, "-"))))];
};
// rmdir a real, empty folder; anything else (missing, a link, a file, not empty) is left, and says false.
const removeEmpty = (dir: string) => { try { const st = lstatSync(dir); if (st.isSymbolicLink() || !st.isDirectory() || readdirSync(dir).length) return false; rmdirSync(dir); return true; } catch { return false; } };
function removeProjectFolder(folder: string) {
  try { if (lstatSync(folder).isSymbolicLink()) return; } catch { return; }
  removeEmpty(join(folder, "memory"));
  removeEmpty(folder);
}

// One quiet `/usage` of Claude's own, in a private folder routr has just made, with what it left there removed after:
// `{ out }`, its JSON answer as text, or `{ code }`, why there is none (a usage failure code). `more`: arguments after
// the usage ones (a session to resume, for what that session used: used.ts). `account`, `exec`, `tmp`, `projects`: as
// readClaude takes them.
type Claude = { quiet?: string[]; account?: Account | null; configDir?: string; exec?: typeof run; tmp?: string; projects?: string };
export async function askClaude({ more = [], account = null, configDir = account ? account.dir : (process.env.CLAUDE_CONFIG_DIR || join(home(), ".claude")), quiet = [], exec = run, tmp = tmpdir(), projects = join(configDir, "projects") }: Claude & { more?: string[] } = {}) {
  // The private folder, its identity, and the folders to clean, all fixed BEFORE Claude runs: nothing done after the
  // read is worked out from a path someone could have swapped for a link meanwhile. No private folder, no read:
  // Claude in the shared temp folder would leave a project folder routr could not call its own.
  let priv = null;
  try {
    const cwd = mkdtempSync(join(tmp, "routr-claude-")), st = lstatSync(cwd);
    priv = { cwd, dev: st.dev, ino: st.ino, targets: claudeProjectFolders(cwd, projects) };
  } catch {}
  if (!priv) return { code: "private_folder" };
  // Still the folder routr made: a real folder, the same device and inode as when it was made.
  const same = () => { try { const st = lstatSync(priv.cwd); return !st.isSymbolicLink() && st.isDirectory() && st.dev === priv.dev && st.ino === priv.ino; } catch { return false; } };
  let code, out = null;
  try {
    // Claude Code 2.1.317, 2026-11-03: a usage folder replaces /usage and spends. Check names only.
    if (["skills/usage", "commands/usage.md"].some((p) => existsSync(join(configDir, p)))) code = "command_shadowed";
    else out = await exec("claude", [...claudeUsageArgs(quiet), ...more], { cwd: priv.cwd, timeoutMs: CLAUDE_TIMEOUT_MS, exitZero: true, ...(account ? { account: account.env } : {}) });
  }
  catch { code = "read_failed"; }
  finally {
    // run() answers null on a timeout (it kills Claude and does not wait), an error, or no output: the project
    // folder is then left, as Claude may still be writing it; a timed-out read can leave one empty folder.
    if (same()) { if (out != null) priv.targets.forEach(removeProjectFolder); removeEmpty(priv.cwd); }
  }
  return out == null ? { code: code ?? "no_response" } : { out };
}

// Seams: `file` the statusline snapshot, `nowSec` the clock, `exec` the processes module's run, `tmp` the folder that holds
// each read's private folder, `projects` Claude's projects folder. It is only called once the usage-readings module's sign-in gate says Claude is signed in. That
// answer is kept up to 6 hours (signin.ts, as for every harness), so one read may follow a sign-out; Claude's `-p`
// does not open a browser sign-in.
// `account`: an extra account (harnesses' accountAt), read with its folder: Claude is asked with its variables, and
// that folder's `usage` names, `projects` and statusline snapshot are the ones looked at.
export async function readClaude({ account = null, configDir = account ? account.dir : (process.env.CLAUDE_CONFIG_DIR || join(home(), ".claude")), quiet = [], file = CLAUDE_SNAPSHOT(configDir), nowSec = now(), exec = run, tmp = tmpdir(), projects = join(configDir, "projects") }: Claude & { file?: string; nowSec?: number } = {}) {
  const snap = readJson(file);
  const fromSnap = snap ? claudeSnapshot(snap, nowSec) : null;
  // A snapshot from the future (a clock set back) is not fresh: its age says nothing.
  const age = fromSnap?.ageSec;
  if (fromSnap?.headroom != null && age != null && Number.isFinite(age) && age >= 0 && age < CLAUDE_FRESH_SEC) return fromSnap;
  const asked = await askClaude({ account, configDir, quiet, exec, tmp, projects });
  let why, code = asked.code, answered = false;
  const out = asked.out ?? null;
  if (code) why = usageFailure(code).why;
  else {
    let o: Record<string, unknown> = {}; try { o = fields(JSON.parse(out ?? "null")); } catch {}
    const p = typeof o?.result === "string" ? parseClaudeUsage(o.result, nowSec) : null;
    // "No windows" is an answer only when Claude said it succeeded and printed something with no usage line routr
    // could not read: an empty result, or a "Current session" line cut short, is unreadable, not a seat with no quota
    // (which a sign-in status naming Enterprise or an API key would then rank as metered).
    if (Number(o.num_turns) > 0) { code = "command_shadowed"; why = usageFailure(code).why; }
    else if (!p || o.is_error || o.subtype !== "success" || typeof o.result !== "string" || !o.result.trim() || (!p.windows.length && p.unparsed)) { code = "invalid_response"; why = usageFailure(code).why; }
    else {
      if (p.windows.length) return summarize({ pool: "claude", source: "claude /usage", ts: nowSec, windows: p.windows, note: p.note, nowSec });
      answered = true; why = "Claude's /usage shows no usage windows for this seat";
    }
  }
  // Claude answered and shows no windows: that is this seat's reading now, ahead of any snapshot. An old snapshot
  // from before a switch to an API key or a metered seat would rank the previous subscription's windows,
  // exhausted ones included; the snapshot is only for a live read that failed.
  if (answered) return summarize({ pool: "claude", source: "claude /usage", nowSec, reason: NO_WINDOWS_AFTER_ANSWER,
    note: `${why}. A plan with no quota that routr does not recognise shows none: a seat with no quota is set with \`billing: "metered"\` for claude in the config` });
  // The statusline's reading however old (its age is shown), as before this reader existed; else nothing, and why.
  if (fromSnap?.headroom != null) return { ...fromSnap, source: "claude /usage", failure: usageFailure(code), kept: { source: "statusline", ageSec: fromSnap.ageSec }, note: [fromSnap.note, `${why} This is the statusline's last reading`].filter(Boolean).join("; ") };
  // A snapshot that says Claude sent no windows after a response keeps saying so: doctor's step keys on it.
  return summarize({ pool: "claude", source: "claude /usage", nowSec, reason: fromSnap?.reason, failure: usageFailure(code), note: `${why} Remaining capacity is unknown` });
}

// Codex: the CLI's own app server answers account/rateLimits/read live (~0.4 s, no tokens). It is marked experimental,
// so the session-log reader stays as the fallback.
// `account`: an extra account (harnesses' accountAt): the app server is started with its variables, and the session
// log is its folder's.
export async function readCodexLive({ account = null, exec = run, fallback = account ? () => readCodex({ sessions: join(account.dir, "sessions") }) : readCodex, nowSec = now() }: { account?: Account | null; exec?: typeof run; fallback?: () => Reading | null; nowSec?: number } = {}) {
  const msgs = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "routr", version: "0" } } },
    { jsonrpc: "2.0", method: "initialized", params: {} },
    { jsonrpc: "2.0", id: 2, method: "account/rateLimits/read", params: {} },
  ];
  let out, code;
  try { out = await exec("codex", ["app-server"], { input: msgs.map((m) => JSON.stringify(m)).join("\n") + "\n", timeoutMs: 6000, until: (o) => /"id":2[,}][^\n]*\n/.test(o), lost: "again", ...(account ? { account: account.env } : {}) }); }
  catch { code = "read_failed"; } // wait for the whole line, not the first bytes of it
  for (const line of (out ?? "").split("\n")) {
    try {
      const o = fields(JSON.parse(line)), error = fields(o.error);
      if (o.id !== 2) continue;
      // A key sign-in: the app server answers, and says only a ChatGPT sign-in has rate limits (measured 2026-11-29,
      // codex-cli 0.172.0: error -32600, "chatgpt authentication required to read rate limits"). That answer is this
      // sign-in's reading, ahead of the session log: an old log would rank the windows of a ChatGPT sign-in the folder
      // had before, as Claude's snapshot would. How it is paid for comes from its sign-in status (`auth.billing`). The
      // whole message as measured: the same code with other words is a failed read like any other.
      if (error.code === -32600 && /^\s*chatgpt authentication required to read rate limits\.?\s*$/i.test(String(error.message ?? "")))
        return summarize({ pool: "codex", source: "app-server", ts: nowSec, nowSec, reason: NO_WINDOWS_AFTER_ANSWER, note: "Codex reports no usage windows for this sign-in: only a ChatGPT sign-in has them" });
      const rl = fields(o.result).rateLimits;
      if (!rl) continue;
      return codexSnapshot(rl, "app-server", nowSec, nowSec);
    } catch {}
  }
  let kept;
  try { kept = fallback(); } catch {}
  const failure = usageFailure(code ?? (out == null ? "no_response" : "invalid_response"));
  return { ...(kept ?? failedUsage("codex", "app-server")), source: "app-server", failure,
    ...(kept?.class === "metered" || kept?.headroom != null && !(kept.ageSec != null && Number.isFinite(kept.ageSec) && kept.ageSec >= 0 && kept.ageSec < CODEX_LOG_FRESH_SEC) ? { kept: { source: "session log", ageSec: kept.ageSec } } : {}),
    note: `${failure.why}${kept?.headroom != null || kept?.class === "metered" ? " Using the session log's last reading." : " Remaining capacity is unknown."}` };
}

// Antigravity: `/usage` in print mode is answered without an agent turn (0 tokens, ~2 s). It reports two pools;
// routr routes to the harness's OWN models, so only the pool named for Gemini counts.
export async function readAgy({ exec = run, nowSec }: { exec?: typeof run; nowSec?: number } = {}) {
  // Measured: the command answers in ~2 s, but about one call in six hangs. A short timeout and one retry turn that
  // into a rare failure instead of a common one; two hangs in a row are reported, never papered over.
  let code = "no_response";
  for (const timeoutMs of [4000, 5000]) {
    let out;
    try { out = await exec("agy", ["-p", "/usage", "--output-format", "json"], { timeoutMs }); }
    catch { code = "read_failed"; continue; }
    code = out == null ? "no_response" : "invalid_response";
    try {
      const groups = fields(fields(fields(JSON.parse(out ?? "null")).command).data).groups;
      if (!Array.isArray(groups)) continue;
      // Only the Gemini pool is the subscription's own. With none named, the usage is unknown: another pool's numbers
      // presented as live headroom would steer work on a guess.
      const own = groups.map(fields).find((g) => typeof g.name === "string" && /gemini/i.test(g.name));
      if (!own) return failedUsage("agy", "agy /usage", "invalid_response");
      // Every reported bucket can bind. Retry a malformed one instead of ranking the rest.
      // Registry window names allow export, not a required set. A weekly-only pool is valid too.
      const validBucket = (b: unknown): b is Record<string, unknown> & { remaining_fraction: number } => {
        const fraction = fields(b).remaining_fraction;
        return typeof fraction === "number" && fraction >= 0 && fraction <= 1;
      };
      if (!Array.isArray(own.buckets) || !own.buckets.length || !own.buckets.every(validBucket)) continue;
      const mins: Record<string, number> = { weekly: 10080, "5h": 300 };
      const ws = own.buckets.map((b) => {
        const name = typeof b.window === "string" && Object.hasOwn(mins, b.window) ? b.window : "unknown";
        return { name, usedPct: (1 - b.remaining_fraction) * 100, windowMin: mins[name] ?? 0, resetsAt: Date.parse(String(b.reset_time)) / 1000 };
      });
      const ts = nowSec ?? now();
      return summarize({ pool: "agy", source: "agy /usage", ts, nowSec: ts, windows: ws, note: "Gemini pool" });
    } catch {}
  }
  return failedUsage("agy", "agy /usage", code);
}

// Grok Build: `usage --json` prints the plan's usage and exits, with no agent turn (1.8 to 4.1 s, 3 reads, 2026-12-09,
// agent host 2.0.9: docs/harnesses.md). One window, named by its period; a period routr has not seen is `unknown`,
// with no length. Anything else it prints (a sign-in error, text where a team manages the limits) is a failed read,
// and so is an answer that says part of it failed (`partialFailure`, never met: which part is not known). A reading
// over 100% is 100%, as Claude Code's is. A reset time not after the reading is no reset time: read now, the window
// cannot have reset since, and the shared rule would otherwise count it as empty.
export const GROK_USAGE_SOURCE = `${GROK} usage`;
export async function readGrok({ exec = probe, nowSec }: { exec?: typeof probe; nowSec?: number } = {}) {
  const pool = "grok", source = GROK_USAGE_SOURCE;
  let reply;
  try { reply = await exec(GROK, ["usage", "--json"], { timeoutMs: 15000, separate: true }); }
  catch { return failedUsage(pool, source); }
  if (reply?.code !== 0) return failedUsage(pool, source);
  if (!reply.out?.trim()) return failedUsage(pool, source, "no_response");
  let data;
  try { data = fields(JSON.parse(reply.out)); }
  catch { return failedUsage(pool, source, "invalid_response"); }
  if (data?.status !== "ok" || typeof data.usedPercent !== "number" || !Number.isFinite(data.usedPercent) || data.usedPercent < 0 || data.partialFailure != null) return failedUsage(pool, source, "invalid_response");
  const weekly = data.period === "weekly";
  const reset = typeof data.resetsAt === "string" ? Date.parse(data.resetsAt) / 1000 : NaN;
  const ts = nowSec ?? now();
  return summarize({ pool, source, ts, nowSec: ts, windows: [{ name: weekly ? "weekly" : "unknown",
    usedPct: Math.min(100, data.usedPercent), windowMin: weekly ? 10080 : 0, resetsAt: Number.isFinite(reset) && reset > ts ? reset : null }] });
}
