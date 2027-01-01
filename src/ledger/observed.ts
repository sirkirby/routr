// What routr saw of a worker between its launch and its end, noted as it happens in the worker's run folder and read
// once, by the command that finishes the worker, into the run's ledger row (`observed`, ledger.ts). Each note is a time
// and a kind, never text of a message: `sent` (routr delivered a message after the task: `as` is what its lead said it
// was, with the lead's own call and reason when it gave them), `turn` (a turn ended: `by` says whether the
// worker's own holder wrote the time or a routr command first found the worker idle then), `ended` (routr stopped the
// worker, or first found it lost: `end` says which), `dropped` (a stop dropped `n` messages a headless worker's holder
// still held: they never reached it, so they are not rounds; `of` names that holder, so one stop counts once). One line
// per note, appended:
// a note never rewrites an earlier one, and two commands noting at once both land. Best effort throughout: noting never
// changes what the command it rides on answers, and a file that cannot be read is no observation, never an empty one.
import { appendFileSync, readFileSync, rmSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { appendRow, closeEntry, countFixes, FIX_CALLS, fixesOf, launchEntry, launchLevel, LEDGER_PATH, lineStart, read, roundsOf, runOfLaunch, SEND_KINDS, takesOver, taskRounds, whyOf } from "./ledger.ts";
import { isLaunchId } from "../launch/launch-identity.ts";
import { readJsonFile, writeJsonAtomic } from "../platform/state-files.ts";
import { recordStore, WORKER_NAME, runDir } from "../workers/worker-record.ts";

import type { Row } from "./ledger.ts";
import { fields } from "../platform/fields.ts";
type Note = { at?: number | string; by?: string; outside?: boolean; turn?: number; end?: string; n?: number; of?: number; as?: string; call?: string; why?: string };
type Saved = Record<string, unknown> & { at: string; kind: string };
type Close = { end?: string; at?: number; turns?: unknown[]; used?: unknown };
type Location = { dirOf?: (name: string) => string };
export const OBSERVED_FILE = "observed.jsonl";
const KINDS = ["sent", "turn", "ended", "dropped"], NOTED_ENDS = ["stopped", "lost"];

// One note. `at`: when it happened (default now; a holder's own time for a headless turn). Answers whether it was written.
export function note(dir: string, kind: string, { at = Date.now(), by, outside, turn, end, n, of, as, call, why }: Note = {}) {
  try {
    const t = typeof at === "string" ? Date.parse(at) : at;
    if (!KINDS.includes(kind) || !Number.isFinite(t) || (kind === "ended" && !NOTED_ENDS.includes(end ?? "")) || (kind === "dropped" && !(n != null && Number.isSafeInteger(n) && n > 0))) return false;
    const line = { at: new Date(t).toISOString(), kind, ...(kind === "ended" ? { end } : {}), ...(kind === "sent" && SEND_KINDS.includes(as ?? "") ? { as, ...(FIX_CALLS.includes(call ?? "") ? { call } : {}), ...(whyOf(why) ? { why: whyOf(why) } : {}) } : {}), ...(kind === "dropped" ? { n, ...(Number.isSafeInteger(of) ? { of } : {}) } : {}),
      ...(kind === "turn" ? { by: by === "holder" ? "holder" : "seen", ...(outside === true ? { outside: true } : {}), ...(Number.isSafeInteger(turn) ? { turn } : {}) } : {}) };
    const file = join(dir, OBSERVED_FILE);
    appendFileSync(file, lineStart(file) + JSON.stringify(line) + "\n", { mode: 0o600 }); // on its own line, whatever the last write left
    return true;
  } catch { return false; }
}

// A note as `note` writes one: a known kind, an ISO time, and for a dropped count a whole number above 0. Anything else
// on a line is not a note.
function isNote(value: unknown): value is Saved {
  const { kind, at, n, end } = fields(value);
  return typeof kind === "string" && KINDS.includes(kind) && typeof at === "string" && Number.isFinite(Date.parse(at))
    && (kind !== "dropped" || (typeof n === "number" && Number.isSafeInteger(n) && n > 0))
    && (kind !== "ended" || (typeof end === "string" && NOTED_ENDS.includes(end)));
}
// The notes of a run folder as the row's `sends`, `fixes` and `turns`, oldest first (`unsaid`: a send there does not say
// what it was, as an earlier routr noted them, so the fixes may be more), and `ended` (`{ at, end }`: the first end
// noted that no later message follows, or null); null when the file is there and cannot be read. A turn noted twice under one number (two waits that
// both saw it) counts once, at its earlier time.
export function observedIn(dir: string) {
  let text;
  try { text = readFileSync(join(dir, OBSERVED_FILE), "utf8"); } catch (e) { return fields(e).code === "ENOENT" ? { sends: [], fixes: [], turns: [], ended: null } : null; }
  // A line that is not a note (cut short, or damaged) was something routr saw and can no longer read: said, as `damaged`.
  let damaged = false;
  const lines = text.split("\n").filter(Boolean).flatMap((l) => { try { const v: unknown = JSON.parse(l); if (isNote(v)) return [v]; } catch {} damaged = true; return []; })
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const numbered = new Set(), turns = [];
  for (const l of lines.filter((x) => x.kind === "turn")) {
    if (Number.isSafeInteger(l.turn)) { if (numbered.has(l.turn)) continue; numbered.add(l.turn); }
    turns.push({ at: l.at, by: l.by === "holder" ? "holder" : "seen", ...(l.outside === true ? { outside: true } : {}) });
  }
  // An end stands until the worker takes a message after it: a stopped worker that a send resumed did not end there.
  // A message noted when routr handed it over, then dropped by a stop before it reached the worker, is not a round:
  // each `dropped` note takes back the latest messages noted before it.
  // One stop drops its messages once, however many commands asked for it and noted the same answer (`of`: the holder
  // the stop ended).
  const sends = [], stops = new Set();
  for (const l of lines) {
    if (l.kind === "sent") sends.push(l);
    else if (l.kind === "dropped" && typeof l.n === "number" && Number.isSafeInteger(l.n) && l.n > 0) {
      if (Number.isSafeInteger(l.of)) { if (stops.has(l.of)) continue; stops.add(l.of); }
      sends.splice(Math.max(0, sends.length - l.n));
    }
  }
  const lastSent = sends.length ? Date.parse(sends.at(-1)!.at) : -Infinity;
  // (A stop is noted at the time it was asked for, so a message taken while its answer was on the way comes after it.)
  const ended = lines.find((x) => x.kind === "ended" && typeof x.end === "string" && NOTED_ENDS.includes(x.end) && Date.parse(x.at) > lastSent);
  const fixes = sends.filter((l) => l.as === "fix").map(({ at, call, why }) => ({ at, ...(call ? { call } : {}), ...(why ? { why } : {}) }));
  return { sends: sends.map((l) => l.at), fixes, turns, ended: ended ? { at: ended.at, end: ended.end } : null, ...(sends.every((l) => typeof l.as === "string" && SEND_KINDS.includes(l.as)) ? {} : { unsaid: true }), ...(damaged ? { damaged: true } : {}) };
}

// ---- the run's row, from the commands that start and finish a worker -------------------------------------------------
// A worker's run folder says which row is its run's: the launch, the run, and the ledger its launch was told to write
// (absent: the user's own). Written once, by the launch, after the row.
export const ROW_FILE = "row.json";
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function rowLink(dir: string) {
  const v = fields(readJsonFile(join(dir, ROW_FILE)).value);
  if (typeof v.launch_id !== "string" || !isLaunchId(v.launch_id) || typeof v.run_id !== "string" || !RUN_ID.test(v.run_id)) return null;
  const over = takesOver(v.takes_over);
  return { launch_id: v.launch_id, run_id: v.run_id, ...(over ? { takes_over: over } : {}), ledger: typeof v.ledger === "string" && isAbsolute(v.ledger) ? v.ledger : null };
}

// Workers shows the decision at launch, even if the ledger write failed or a later judgement changed the level.
export function workerLevel(dir: string) {
  const saved = fields(fields(readJsonFile(join(dir, ROW_FILE)).value).level);
  return launchLevel(saved.advised, saved.chosen, saved.why);
}

// The launch's line: the row is appended, then the run folder (when the worker has one) is told which row it is.
// `ledger`: the file launch was given (`--ledger`, absolute), or none for the user's own. Answers the row written, or
// null: a row that could not be written never changes the launch.
export function openRun(advice: unknown, fields: Parameters<typeof launchEntry>[1], { ledger = null, dir = null, config = null }: { ledger?: string | null; dir?: string | null; config?: Parameters<typeof launchEntry>[2] } = {}) {
  try {
    const entry = launchEntry(advice, { ...fields, followed: Boolean(dir) }, config);
    const written = appendRow(entry, ledger ?? LEDGER_PATH());
    const level = launchLevel(entry.advised?.level, entry.chose.level, entry.chose.why);
    if (dir && (written || level)) try {
      const link = written ? { launch_id: entry.launch_id, run_id: entry.run_id,
        ...(entry.observed?.takes_over ? { takes_over: entry.observed.takes_over } : {}), ...(ledger ? { ledger } : {}) } : {};
      writeJsonAtomic(join(dir, ROW_FILE), { ...link, level }, { mkdir: false, mode: 0o600 });
    } catch {}
    return written ? entry : null;
  } catch { return null; }
}

// The run a worker's folder names, its lines joined: `{ run, ledger }`, or null when the folder names none, its ledger
// cannot be read, or the row is not there.
export function runIn(dir: string) {
  try {
    const link = rowLink(dir);
    if (!link) return null;
    const ledger = link.ledger ?? LEDGER_PATH(), run = runOfLaunch(read(ledger), link.launch_id);
    return run && run.run_id === link.run_id ? { run, ledger } : null;
  } catch { return null; }
}

// The work a launch takes over (`launch --takes-over <launch_id>`), as its row keeps it: the earlier launch, and the fixes
// that work has been sent so far, so the count goes with the work and not with the worker. `ledger`: the one this launch
// writes, when it names one; otherwise the earlier worker's folder says where its row is. Throws when there is no such
// launch: a count that quietly began again is what the flag is there to prevent.
export function takenOver(launchId: string, { ledger = null }: { ledger?: string | null } = {}) {
  if (!isLaunchId(launchId)) throw new Error("--takes-over takes the launch_id field from the earlier launch's answer (its record template carries it)");
  const path = ledger ?? ledgerOfLaunch(launchId)?.ledger ?? LEDGER_PATH(), run = runOfLaunch(read(path), launchId);
  if (!run) throw new Error(`no launch ${launchId} in ${path}, so its count of fixes cannot be taken over; check the id, or leave --takes-over off for new work`);
  return { launch_id: launchId, fixes: fixesSoFar(run) };
}

// The closing line, written once, by the command that removes the worker's run folder: what the folder's notes say
// routr saw, and how the run ended. `end`: how this command ends it ("cleaned_up"); an end noted earlier that still
// stands (routr stopped the worker, or found it lost, and it took no message since) is the run's, with its own time.
// `turns`: a headless worker's, from its holder's own record, in place of the notes'. Answers the line written, or null
// (no row for this folder, a row already closed, or a ledger that could not be written): never throws. `used`: what
// the worker's harness said its session used, or why it has no count (used.ts), asked by the caller once that
// harness has ended.
export function closeRun(dir: string, { end, at = Date.now(), turns, used }: Close = {}) {
  try {
    const found = runIn(dir);
    if (!found || found.run.observed?.ended_at) return null;
    const seen = observedIn(dir);
    // Notes that are there and cannot be read: the row says so (`unread`), and gives no count of rounds.
    const entry = closeEntry(found.run, { ...(seen ? { sends: seen.sends, fixes: seen.fixes, ...(seen.unsaid ? { unsaid: true } : {}), turns: turns ?? seen.turns, ...(seen.damaged ? { unread: true } : {}) } : { unread: true, ...(turns ? { turns } : {}) }),
      end: seen?.ended?.end ?? end, ended_at: seen?.ended?.at ?? at, ...(used ? { used } : {}) });
    return appendRow(entry, found.ledger) ? entry : null;
  } catch { return null; }
}

// Once the caller has checked that a run folder may go, its observations go into the row before the files are lost.
export function removeRunFolder(dir: string, { turns, used }: Close = {}) {
  closeRun(dir, { end: "cleaned_up", turns, used });
  rmSync(dir, { recursive: true, force: true });
}

// The rounds routr has seen of a run so far, for a judgement recorded while its worker is still there (the usual order:
// record, then cleanup): the task, and each message noted in the worker's run folder since. Once the run is closed
// they are the row's own. `dirOf`: where a worker's run folder is, by its name. Null when the run holds no observation,
// or its folder's notes cannot be read: not seen is never counted as none.
export function roundsSoFar(run: Row, opts?: Location) {
  const seen = notesOf(run, opts);
  return seen && "row" in seen ? roundsOf(run) : seen && !seen.damaged ? taskRounds(run) + seen.sends.length : null;
}
// The fixes its work has been sent so far, the same way (countFixes).
export function fixesSoFar(run: Row, opts?: Location) {
  const seen = notesOf(run, opts);
  return seen && !("row" in seen) ? countFixes(seen.fixes, run.observed?.takes_over, !seen.damaged && !seen.unsaid) : fixesOf(run);
}
// Where a run's sends are to be read: `{ row: true }`, its row, or the notes in its worker's folder; null when neither can say.
function notesOf(run: Row, { dirOf = runDir }: Location = {}) {
  try {
    const o = run?.observed;
    if (!o?.launched_at) return null;
    // A closed run's are its row's. Until then they are in the worker's folder, while that folder is this run's.
    if (o.ended_at) return { row: true };
    const dir = typeof o.name === "string" && WORKER_NAME.test(o.name) ? dirOf(o.name) : null;
    // No folder of this run's: for a worker routr never followed, the launch's line is all there was; for one it did,
    // the notes are gone with the folder and the count is not known.
    if (!dir || rowLink(dir)?.run_id !== run.run_id) return o.followed === true ? null : { row: true };
    return observedIn(dir);
  } catch { return null; }
}
// What `routr send` asks before it hands a fix over, and says after: the fixes the worker's work has been sent, and the
// launch another worker would take over from, with the ledger it was given (null for the user's own).
export function fixesSent(dir: string) {
  const seen = observedIn(dir), link = rowLink(dir);
  return { fixes: countFixes(seen?.fixes ?? [], link?.takes_over, !!seen && !seen.damaged && !seen.unsaid), launch_id: link?.launch_id ?? null, ledger: link?.ledger ?? null };
}

// The ledger a launch's row was written to, as a worker's run folder still says it: `{ ledger }` (null for the user's
// own), or null when no run folder names that launch. `routr record` asks before it writes anywhere else.
export function ledgerOfLaunch(launchId: string, { store = recordStore() } = {}) {
  try {
    if (!isLaunchId(launchId)) return null;
    for (const name of store.names()) {
      const link = rowLink(store.runDir(name));
      if (link?.launch_id === launchId) return { ledger: link.ledger };
    }
  } catch {}
  return null;
}
