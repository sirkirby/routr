// A lock holder paused at one file operation while others act, through node:fs itself, so a test reaches the same
// point whatever the lock code's own seams are. Modes: lock, guard and claim (paused as each is published),
// release (paused between an owner's check and its delete), mark (a refresh claimer paused before its mark), spawn (a
// refresh claimer paused after its mark has landed, before it starts the refresh).
import { mock } from "bun:test";
import fs from "node:fs";
import { join } from "node:path";
const [mode, dir] = process.argv.slice(2);
const fds = new Map(), hooks = [];
// A hook runs once, on the first operation it matches, before that operation.
const hook = (match, run) => hooks.push({ match, run });
const fire = (op, path) => { const i = hooks.findIndex((h) => h.match(op, String(path))); if (i !== -1) hooks.splice(i, 1)[0].run(String(path)); };
mock.module("node:fs", () => ({
  ...fs,
  readFileSync: (path, ...rest) => { fire("read", path); return fs.readFileSync(path, ...rest); },
  openSync: (path, ...rest) => { const fd = fs.openSync(path, ...rest); fds.set(fd, String(path)); fire("open", path); return fd; },
  writeFileSync: (target, ...rest) => { fire("write", typeof target === "number" ? fds.get(target) : target); return fs.writeFileSync(target, ...rest); },
  linkSync: (from, to) => { fire("link", to); return fs.linkSync(from, to); },
  unlinkSync: (path) => { fire("unlink", path); fs.unlinkSync(path); fire("removed", path); },
  renameSync: (from, to) => { const r = fs.renameSync(from, to); fire("renamed", to); return r; },
}));
const { lockToken, releaseFileLock, takeLock } = await import("../../src/platform/state-files.ts");
const file = join(dir, "job.lock"), guard = `${file}.takeover`, out = {};
const record = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } };
// What another process sees at that path now: absent, or present with or without its owner's pid.
const seen = (p) => (!fs.existsSync(p) ? "absent" : Number.isInteger(record(p)?.pid) ? "pid" : "no pid");
const age = (p) => { if (fs.existsSync(p)) { const t = new Date(Date.now() - 11 * 60_000); fs.utimesSync(p, t, t); } };
const publishing = (match) => (op, p) => (op === "write" || op === "link") && match(p);

// First try a normal takeover at the pause. A retained guard prevents it.
// Also simulate external loss of the guard to keep testing a displaced owner.
function replace(lock) {
  out.contender = takeLock(lock, () => true);
  if (out.contender) return true;
  fs.unlinkSync(lock + ".takeover");
  return takeLock(lock, () => true);
}

if (mode === "guard" || mode === "claim") {
  takeLock(file, () => false); const mine = lockToken(file);
  if (mode === "claim") fs.writeFileSync(guard, JSON.stringify({ pid: 999999999, token: "crashed" }));
  const target = mode === "guard" ? (p) => p === guard : (p) => /\.takeover\.[0-9a-f]{16}\.\d+$/.test(p);
  // Paused ten minutes as it is published: another release reclaims what it can see, then the owner's own release
  // goes on, and between its check and its delete a third process tries to take the lock.
  hook(publishing(target), (p) => { out.seen = seen(p); age(p); out.other = releaseFileLock(file, "another-token"); });
  hook((op, p) => op === "unlink" && p === file, () => { out.taken = takeLock(file, () => true); out.token = lockToken(file); });
  out.released = releaseFileLock(file, mine);
  out.lock = record(file)?.token ?? null;
} else if (mode === "lock") {
  // Paused ten minutes as it publishes the lock itself: another taker sees what is there, and takes it if it can.
  const { lockIsStale } = await import("../../src/platform/state-files.ts");
  hook(publishing((p) => p === file), (p) => { out.seen = seen(p); age(p); out.other = takeLock(file, lockIsStale); out.otherToken = lockToken(file) ?? null; });
  out.mine = takeLock(file, lockIsStale); out.mineToken = lockToken(file) ?? null;
  out.lock = record(file)?.token ?? null;
} else if (mode === "release") {
  takeLock(file, () => false);
  hook((op, p) => op === "unlink" && p === file, () => { out.taken = takeLock(file, () => true); out.token = lockToken(file); });
  out.released = releaseFileLock(file);
  out.lock = record(file)?.token ?? null;
} else if (mode === "contended") {
  const { fileStore } = await import("../../src/usage/usage-readings.ts");
  const lock = join(dir, "kiro.json.lock"), gate = lock + ".takeover";
  // A contender already saw an absent lock. Let it publish its guard as soon as
  // the owner releases that path, before it rechecks and sees the live lock.
  hook((op, p) => op === "removed" && p === gate, () => {
    out.released = true;
    if (fs.existsSync(lock)) fs.writeFileSync(gate, JSON.stringify({ pid: process.pid, token: "contender" }), { flag: "wx" });
  });
  let starts = 0;
  const store = fileStore(dir, { legacy: null });
  out.claim = store.claim(["kiro"], "test-token", () => true, { at: 1_800_000_000, by: "0.0.0-dev" }, () => ++starts === 1);
  out.starts = starts;
  out.left = fs.existsSync(lock);
} else if (mode === "mark") {
  const { fileStore, usageReadings } = await import("../../src/usage/usage-readings.ts");
  const entry = join(dir, "kiro.json"), lock = `${entry}.lock`, T = 1_800_000_000;
  // Replace the lock at the ownership check just before marking.
  hook((op, p) => op === "read" && p === lock, () => {
    out.taken = replace(lock);
    fs.writeFileSync(entry, JSON.stringify({ reading: { source: "kiro /usage", takenAt: T + 100, windows: [{ name: "monthly_credits", usedPct: 70 }] }, attempt: { at: T + 100, by: "0.0.0-dev", outcome: "ok" } }));
  });
  let started = 0;
  const readers = { kiro: { source: "kiro /usage", speed: "background", check: async () => ({ ok: false }), reading: () => null } };
  usageReadings({ configPath: null, store: fileStore(dir, { legacy: null }), clock: { now: () => T }, starter: { start: () => { started++; return true; } }, readers, signIn: { kept: () => null, why: () => "" } }).kept(["kiro"]);
  out.started = started; out.entry = record(entry);
} else if (mode === "spawn") {
  const { fileStore, usageReadings } = await import("../../src/usage/usage-readings.ts");
  const entry = join(dir, "kiro.json"), lock = `${entry}.lock`, T = 1_800_000_000;
  // Replace the lock after the pending mark lands and before start.
  hook((op, p) => op === "renamed" && p === entry, () => {
    out.marked = record(entry)?.attempt?.pending === true;
    out.taken = replace(lock);
  });
  let started = 0;
  const readers = { kiro: { source: "kiro /usage", speed: "background", check: async () => ({ ok: false }), reading: () => null } };
  const kept = usageReadings({ configPath: null, store: fileStore(dir, { legacy: null }), clock: { now: () => T }, starter: { start: () => { started++; return true; } }, readers, signIn: { kept: () => null, why: () => "" } }).kept(["kiro"]);
  out.started = started; out.refreshing = kept.refreshing; out.note = kept.served[0].row.note;
}
console.log(JSON.stringify(out));
