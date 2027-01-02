// `routr update`: replace this binary with the newest release on the user's update channel (`update_channel`: stable,
// or beta), verified against the release's checksums, then reinstall the skill so the guides match the command. It runs
// when asked, and by itself at most once a day in a detached background job (`maybeAutoUpdate`), which
// `"auto_update": false` turns off. Every swap is checksum-verified, and a run in progress keeps its binary.
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, closeSync, existsSync, lstatSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fields } from "../platform/fields.ts";
import { type Config, loadConfig } from "./config.ts";
import { BINARY_LOCK, CACHE_DIR, ensureParent, lockIsStale, lockOwned, lockToken, releaseFileLock, takeLock, TELEMETRY_LOG, UPDATE_LOCK, UPDATE_STAMP, writeJsonAtomic } from "../platform/state-files.ts";
import { spawnSelf, standalone, startSync } from "../platform/processes.ts";
import { forgetConsentUnlessOn, telemetryState, hoursAgo, sendRows, telemetryStatus } from "../observability/telemetry.ts";
import { newer, ROUTR_VERSION, unreleased } from "../platform/version.ts";

type Download = { fetchFn?: typeof fetch; stallMs?: number; maxMs?: number };
type Output = Download & { write?: (fd: number, bytes: Uint8Array, offset: number, length: number) => number };
type UpdateOptions = Output & { configPath?: string; checkOnly?: boolean; force?: boolean; base?: string; self?: string; spawn?: typeof startSync;
  isStandalone?: typeof standalone; current?: string; channel?: string };
type UpdateResult = { ok: boolean; current?: string; latest?: string | null; now?: string | null; updated: boolean;
  channel?: string; installed?: string; available?: boolean; note?: string; error?: string } & Partial<SkillResult>;

const REPO = "sirkirby/routr";
// A compiled release binary has no script path of its own; a source checkout runs under Bun.

export function assetName(platform = process.platform, arch = process.arch) {
  const os = platform === "win32" ? "windows" : platform === "darwin" || platform === "linux" ? platform : null;
  if (!os) return null;
  if (os === "windows") return "routr-windows-x64.exe"; // Windows on ARM runs the x64 build under emulation
  return `routr-${os}-${arch === "arm64" ? "arm64" : "x64"}`;
}


// Which releases each update channel follows, by tag. Stable: releases only. Beta: also -beta.N and -rc.N, so a
// beta user moves to a stable release as soon as it is the newest. Alpha is on no channel: a maintainer installs one
// by naming it in ROUTR_VERSION for the install script.
// Strict semver numbers (no leading zeros), so a mistyped tag such as v1.01.0 is on no channel.
const N = String.raw`(?:0|[1-9]\d*)`;
export const CHANNEL_TAGS = { stable: new RegExp(`^v?${N}\\.${N}\\.${N}$`), beta: new RegExp(`^v?${N}\\.${N}\\.${N}(?:-(?:beta|rc)\\.${N})?$`) };
// The newest release on a channel from a list of releases in GitHub's field names, or null. Drafts never count, and
// the stable channel also skips anything marked a pre-release whatever its tag says. An entry is read only when its
// tag is text that starts with v, as GitHub's tags do, and it says whether it is a pre-release: anything else is
// passed over, never made into a tag and never taken for a stable release.
export function pickRelease(releases: unknown, channel = "stable") {
  const tags = channel === "beta" ? CHANNEL_TAGS.beta : CHANNEL_TAGS.stable;
  let best = null;
  for (const row of Array.isArray(releases) ? releases : []) {
    const r = fields(row);
    const tag = r.tag_name;
    if (typeof tag !== "string" || !tag.startsWith("v") || !tags.test(tag)) continue;
    if (r.draft || typeof r.prerelease !== "boolean" || (channel !== "beta" && r.prerelease)) continue;
    const v = tag.replace(/^v/, "");
    if (!best || newer(v, best)) best = v;
  }
  return best;
}

// The list of published releases, which the site publishes from GitHub Releases each time it is built: a release is
// on it once it is published with its checksums and every binary. It is one request for every channel and needs no
// account. Until 1.0.2 the updater asked GitHub's REST API, which allows one address sixty requests an hour without
// an account: CI was refused there on 2027-01-01, and so is a person at an address many others ask from. The list
// only ever gains fields, since every routr newer than 1.0.2 that is out there reads it.
export const RELEASE_LIST = "https://routr.build/releases.json";

// The newest version on the channel: the highest the channel follows, on the published list.
export async function latestVersion(timeoutMs = 4000, channel = "stable", fetchFn = fetch) {
  const signal = AbortSignal.timeout(timeoutMs);
  const r = await fetchFn(RELEASE_LIST, { headers: { accept: "application/json", "user-agent": "routr" }, signal });
  if (!r.ok) throw new Error(`routr.build answered ${r.status}`);
  let list: unknown;
  // A body that ran out of time is a timeout, as the request is; only one that arrived and is no list is unreadable.
  try { list = await r.json(); } catch (error) { if (signal.aborted) throw error; throw new Error("routr.build's list of releases could not be read"); }
  const v = pickRelease(fields(list).releases, channel);
  if (!v) throw new Error(`routr.build lists no release${channel === "beta" ? " on the beta channel" : ""}`);
  return v;
}

// Every channel downloads by the exact tag it checked, never `latest/download`: the binary and SHA256SUMS fetched are
// those of the version compared, even when a release is published between the check and the download.
export const downloadBase = (version: string) => `https://github.com/${REPO}/releases/download/v${String(version).replace(/^v/, "")}`;
const isPre = (v: string) => String(v).includes("-");

// How long a release download may take. Both are judgments, from a measurement on 2026-10-07: release binaries are 59 to
// 82 MB (darwin-arm64 59, darwin-x64 66, linux 77, windows-x64 82), and the old limit of 120 s for the whole download
// failed `routr update` 3 times of 3 on a ~0.34 MB/s link where curl fetched the same asset in 181 s; the daily update
// failed there every day, said only in update.log. A slow link is no failure: a download stops only when no bytes
// arrive for DOWNLOAD_STALL_MS (a link that is gone, not one that is slow), or at DOWNLOAD_MAX_MS, a backstop so a
// trickle cannot hold the update lock forever (82 MB in 30 min is ~0.05 MB/s, far below the slowest link seen).
export const DOWNLOAD_STALL_MS = 30_000;
export const DOWNLOAD_MAX_MS = 30 * 60_000;
// Every start of a binary the updater asks something (`--version`, `skill install`) has a limit: one that hangs (a
// first-run Gatekeeper check, a bad build) would otherwise keep the update lock held by a live pid, which never
// reads as stale, and every later update would say another one is running. SIGKILL: a child that ignores SIGTERM
// outlived a 15 s limit by as long as it liked (measured 16.5 s for one that exited itself then).
export const ASK_BINARY_MS = 15_000;
export const SKILL_INSTALL_MS = 60_000;
const span = (ms: number) => (ms >= 60_000 ? `${Math.round(ms / 60_000)} min` : ms >= 1000 ? `${Math.round(ms / 1000)} s` : `${ms} ms`);

// Fetch `url` and hand each chunk of its body to `onChunk` as it arrives: nothing holds the whole binary in
// memory (the old download buffered it with arrayBuffer()). The stall timer restarts with every chunk and also
// covers the wait for the server's answer; the backstop runs from the start. Either one aborts the request
// through its signal (fetch then rejects, or a body read fails) and cancels the body (a pending read then
// ends), and the error says which it was. No read is raced against a long-lived promise: in Bun 1.3.13 every
// read raced against one shared abort promise stayed attached to it, so an 80 x 1 MiB transfer kept all 80
// chunks (RSS +72 MB between chunk 10 and 80). `fetchFn` is the seam a test drives with a fake stream; like
// fetch, it must honour the signal.
export async function streamDownload(url: string, name: string, onChunk: (chunk: Uint8Array) => void, { fetchFn = fetch, stallMs = DOWNLOAD_STALL_MS, maxMs = DOWNLOAD_MAX_MS }: Download = {}) {
  const ac = new AbortController();
  let failure: Error | null = null, stall: ReturnType<typeof setTimeout> | undefined, reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const stop = (msg: string) => {
    if (failure) return;
    failure = new Error(msg); ac.abort(failure);
    try { reader?.cancel(failure).catch(() => {}); } catch {}
  };
  const arm = () => { clearTimeout(stall); stall = setTimeout(() => stop(`the download of ${name} stalled: no data for ${span(stallMs)}`), stallMs); };
  const backstop = setTimeout(() => stop(`the download of ${name} was still going after ${span(maxMs)}, so it was stopped`), maxMs);
  try {
    arm();
    const r = await fetchFn(url, { redirect: "follow", signal: ac.signal });
    if (failure) throw failure;
    if (!r.ok) throw new Error(`download of ${name} failed (${r.status})`);
    if (!r.body) return; // no body: the checksum decides
    reader = r.body.getReader();
    for (;;) {
      arm();
      const { done, value } = await reader.read();
      if (failure) throw failure; // a cancelled read ends as `done`: that is the stall or the backstop, not the end
      if (done) return;
      if (value?.length) onChunk(value);
    }
  } catch (e) {
    try { reader?.cancel(failure ?? e).catch(() => {}); } catch {}
    throw failure ?? e;
  } finally { clearTimeout(stall); clearTimeout(backstop); }
}

// Stream the release binary into `file`, hashing as it goes, and return its sha256 hex. `file` is created
// exclusively ("wx" fails on any existing path, a link included): opening a fixed `${self}.download` with "w"
// followed a link to the binary itself and overwrote it on a checksum mismatch that then said "Nothing was
// changed". Every byte of a chunk is written before the next (writeSync may write fewer than asked; a short
// write under a 4-byte file size limit installed a truncated binary that passed, because the whole chunk was
// hashed), and only the bytes written are hashed. `write` (writeSync) is the seam a test drives with partial
// writes.
export async function downloadTo(url: string, name: string, file: string, { write = writeSync, ...opts }: Output = {}) {
  const hash = createHash("sha256"), fd = openSync(file, "wx"); // from here on `file` is this call's own
  const put = (chunk: Uint8Array) => {
    for (let off = 0; off < chunk.length;) {
      const n = write(fd, chunk, off, chunk.length - off);
      if (!(n > 0)) throw new Error(`writing the download of ${name} made no progress (is the disk full?)`);
      hash.update(chunk.subarray(off, off + n)); off += n;
    }
  };
  try { await streamDownload(url, name, put, opts); }
  catch (e) { try { closeSync(fd); } catch {} try { rmSync(file, { force: true }); } catch {} throw e; }
  closeSync(fd);
  return hash.digest("hex");
}

// Each run stages its download under its own name beside `self`; a run killed mid-download leaves its file behind.
// `sweepStaging` removes those, and only those: exactly this pattern beside `self`, and only regular files (lstat: a
// link is never followed or removed). It runs under the update lock (lockedUpdate, backgroundUpdate), so no other
// update is writing one.
const stagingName = (self: string) => `${self}.download-${process.pid}-${randomBytes(4).toString("hex")}`;
export function sweepStaging(self: string) {
  const base = basename(self).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), mine = new RegExp(`^${base}\\.download-\\d+-[0-9a-f]{8}$`);
  let names = []; try { names = readdirSync(dirname(self)); } catch { return; }
  for (const n of names) {
    if (!mine.test(n)) continue;
    const p = join(dirname(self), n);
    try { if (lstatSync(p).isFile()) rmSync(p, { force: true }); } catch {}
  }
}

// The version of the binary now at `self`, asked of it (`--version`), or null when it gives none. Comparing an update
// against the running process's version could let an older detached update overwrite a newer one a person
// had installed by hand meanwhile; the swap now compares against what is actually there.
export function installedVersion(self: string, spawn = startSync) {
  try { const v = String(spawn(self, ["--version"], { encoding: "utf8", timeout: ASK_BINARY_MS, killSignal: "SIGKILL" })?.stdout ?? "").trim(); return /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(v) ? v.replace(/^v/, "") : null; }
  catch { return null; }
}

// What `routr skill install` (the new binary's, which prints its result as JSON) did, from that JSON rather
// than its exit status alone. Skills it kept (not routr's, or holding files routr did not write) were reported
// as reinstalled. Installed, kept and failed are each said, with what to do about a kept one.
// The reader runs the previous binary. Keep new words from a newer installer,
// and let an incompatible wiring shape cost only this optional field.
type ReportRow = { harness: string; checked: string[]; state: string; hook_trust?: string; hooks_waiting?: string[]; why?: string; next?: string };
function readWiring(value: unknown): ReportRow[] | undefined {
  if (!Array.isArray(value)) return;
  const result: ReportRow[] = [];
  for (const item of value) {
    const { harness, checked, state, hook_trust, hooks_waiting, why, next } = fields(item);
    if (typeof harness !== "string" || typeof state !== "string" || !Array.isArray(checked) ||
      !checked.every(part => typeof part === "string") || why !== undefined && typeof why !== "string" ||
      next !== undefined && typeof next !== "string" || hook_trust !== undefined && typeof hook_trust !== "string" ||
      hooks_waiting !== undefined && (!Array.isArray(hooks_waiting) || !hooks_waiting.every(event => typeof event === "string"))) return;
    result.push({ harness, checked, state, ...(hook_trust !== undefined && { hook_trust }), ...(hooks_waiting !== undefined && { hooks_waiting }),
      ...(why !== undefined && { why }), ...(next !== undefined && { next }) });
  }
  return result;
}
type SkillResult = { wiring?: ReportRow[]; skill_reinstalled: boolean; skill_repair?: string; skill?: {
  installed: string[]; kept: { where: string; why: string }[]; failed: { where: string; error: string }[];
} };
export function skillOutcome(res: { status: number | null; stdout?: unknown }): SkillResult {
  const stdout = String(res?.stdout ?? "").trim();
  // Preserve the exit-status fallback for an installer that prints nothing.
  if (!stdout) return { skill_reinstalled: res?.status === 0 };
  let j: unknown;
  try { j = JSON.parse(stdout); } catch { throw new Error("invalid skill install result"); }
  if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error("invalid skill install result");
  const rows = (value: unknown) => {
    if (!Array.isArray(value)) throw new Error("invalid skill install result");
    return value.map(fields);
  };
  const text = (value: unknown) => {
    if (typeof value !== "string") throw new Error("invalid skill install result");
    return value;
  };
  const data = fields(j);
  const kept = rows(data.kept === undefined ? [] : data.kept).map((k) => ({ where: text(k.where), why: text(k.why) })), failed = rows(data.failed === undefined ? [] : data.failed).map((f) => ({ where: text(f.where), error: text(f.error) }));
  const wiring = readWiring(data.wiring);
  return { ...(wiring && { wiring }), skill_reinstalled: res.status === 0 && !kept.length && !failed.length,
    skill: { installed: rows(data.installed).map((x) => text(x.where)), kept, failed },
    ...(kept.length ? { skill_repair: `routr's skills were not reinstalled at ${kept.map((k) => `${k.where} (${k.why})`).join("; ")}. Move or clear each, then run \`routr skill install\`` } : {}) };
}

// The locks a run holds, taken in the order given: all of them, or none. `busy` names the one it could not take, and
// `unusable` says no live update holds that one: it is not there, or its owner is gone and it still could not be
// taken, so it could not be written. A release that fails leaves a lock whose owner is gone once this process
// exits, which the next run takes over.
const unheld = (file: string) => { if (!existsSync(file)) return true; try { return lockIsStale(file); } catch { return false; } };
const hold = (files: string[]) => {
  const held: { file: string; token: ReturnType<typeof lockToken> }[] = [], release = () => { for (const h of held.reverse()) releaseFileLock(h.file, h.token); };
  for (const file of files) {
    try { ensureParent(file); } catch {}
    if (!takeLock(file, (f) => lockIsStale(f))) { release(); return { busy: file, unusable: unheld(file) }; }
    held.push({ file, token: lockToken(file) });
  }
  return { owned: () => held.every((h) => lockOwned(h.file, h.token)), release };
};
const DEFERRED = "another routr setup was updating the binary, so this one looked for no release";
const unusableLock = (file: string) => `routr could not write its update lock (${file}): nothing was changed`;

// Manual `routr update` takes the daily job's lock (backgroundUpdate) and the binary's, so no two ever swap at once:
// not this setup's two, and not two setups' (ROUTR_HOME), which share the binary. A look (--check) swaps nothing and
// takes none. `locks` is a seam.
export async function lockedUpdate(opts: UpdateOptions = {}, { locks = [LOCK(), BINARY_LOCK()], run = update } = {}) {
  if (opts.checkOnly) return run(opts);
  const got = hold(locks);
  if (!got.release) return { ok: false, updated: false, error: got.unusable ? unusableLock(got.busy) : `another routr update is running (${got.busy}): nothing was changed. Try again once it finishes` };
  try { return await run(opts, { owned: got.owned }); } finally { got.release(); }
}

// `self`, `fetchFn`, `spawn`, `isStandalone` and `current` are seams: a test drives a real swap on a scratch file, with no
// network. The channel is the user's setting (`update_channel`), never a flag: a flag would be lost at the next
// automatic update, which reads the setting too. `stallMs`, `maxMs` and `write` are seams too, so a test runs a slow
// download fast and a short write without a full disk.
export async function update({ configPath, checkOnly = false, force = false, base = process.env.ROUTR_DOWNLOAD_BASE,
  self = process.execPath, fetchFn = fetch, spawn = startSync, isStandalone = standalone, current = ROUTR_VERSION,
  channel = loadConfig().config.update_channel, stallMs = DOWNLOAD_STALL_MS, maxMs = DOWNLOAD_MAX_MS, write = writeSync }: UpdateOptions = {}, { owned = () => true }: { owned?: () => boolean } = {}): Promise<UpdateResult> {
  const out: UpdateResult = { ok: false, current, latest: null, updated: false, ...(channel === "beta" ? { channel } : {}) };
  const on = channel === "beta" ? " on the beta channel" : "";
  // A look (--check) takes no lock, so it touches nothing; every other run holds the update lock (lockedUpdate,
  // backgroundUpdate) and first clears what a killed run left, whatever it then finds to do.
  if (!checkOnly) sweepStaging(self);
  try {
    out.latest = base ? "(from ROUTR_DOWNLOAD_BASE)" : await latestVersion(4000, channel, fetchFn);
    // A source checkout reads 0.0.0-dev, so every release looks newer; it is updated with git, never by this. Nor is
    // a binary compiled from one, forced or not: on 2026-12-31 the daily job of such a build, run under a ROUTR_HOME
    // without its owner's settings, put the release in its place, which lacked the hook command that build's hooks named.
    if (!base && !isStandalone()) return { ...out, ok: true, note: `this routr runs from a source checkout: update it with \`git pull\` (latest release${on}: ${out.latest})` };
    if (!base && unreleased(current)) return { ...out, ok: true, note: `this routr is a development build, which no release replaces: build it again from its checkout (latest release${on}: ${out.latest})` };
    const available = base ? true : newer(out.latest, current);
    // Never a downgrade by itself: someone on 0.5.0-beta.2 who goes back to stable keeps it until a stable release is
    // newer. --force installs the channel's newest now, older or not.
    if (!available && !force) return { ...out, ok: true, note: isPre(current) && channel !== "beta" && out.latest !== current
      ? `routr ${current} is a pre-release and the stable channel's newest is ${out.latest}: you stay on ${current} until a stable release is newer. \`routr update --force\` installs ${out.latest} now`
      : `routr is up to date${on}` };
    if (checkOnly) return { ...out, ok: true, available: true, note: `${out.latest} is available${on}: run \`routr update\`` };
    if (!isStandalone()) return { ...out, ok: true, available: true, note: "this routr runs from a source checkout: update it with `git pull`" };
    const asset = assetName();
    if (!asset) throw new Error(`no release build for ${process.platform}/${process.arch}`);
    const from = base ?? downloadBase(out.latest), dl = { fetchFn, stallMs, maxMs };
    // The binary streams to a file of this run's own beside `self` (the same folder, so the swap is a rename).
    // downloadTo removes it when the download fails; from then on it is removed on every way out that does not move it
    // into place. Only that exact path is ever removed: never one this run did not create.
    const tmp = stagingName(self);
    let staged = false;
    try {
      const got = await downloadTo(`${from}/${asset}`, asset, tmp, { ...dl, write });
      staged = true;
      const parts: Buffer[] = []; await streamDownload(`${from}/SHA256SUMS`, "SHA256SUMS", (c) => parts.push(Buffer.from(c)), dl);
      const want = Buffer.concat(parts).toString("utf8").split("\n").map((l) => l.trim().split(/\s+/)).find((p) => p[1] === asset)?.[0];
      if (!want || want !== got) throw new Error(`checksum mismatch for ${asset}; nothing was changed`);
      // Last thing before the swap: never replace a binary that is already this release or newer (installedVersion),
      // or a development build put there since this run started, forced or not.
      // ROUTR_DOWNLOAD_BASE names no version to compare, so it is not asked there.
      const there = base ? null : installedVersion(self, spawn);
      if (unreleased(there)) return { ...out, ok: true, installed: there!, note: `the routr at ${self} is now a development build, which no release replaces (installed since this run started): not replaced` };
      if (!base && !force) {
        if (there && !newer(out.latest, there)) return { ...out, ok: true, installed: there,
          note: `the routr at ${self} is already ${there}${there === out.latest ? "" : `, newer than ${out.latest}`} (installed since this run started): not replaced. \`routr update --force\` installs ${out.latest}` };
      }
      // A download can outlive its lock. Prove the captured token at the irreversible action, after awaits.
      if (!owned()) throw new Error("the update lock was taken over; nothing was changed");
      swapBinary(self, tmp);
    } finally { if (staged) try { rmSync(tmp, { force: true }); } catch {} }
    // From here on the new binary is in place: whatever happens next, the result must say so (0.1.14 to 0.1.16 threw
    // on an undeclared name here and reported "Nothing was changed" after every successful update).
    out.updated = true;
    const v = spawn(self, ["--version"], { encoding: "utf8", timeout: ASK_BINARY_MS, killSignal: "SIGKILL" });
    out.now = String(v.stdout ?? "").trim() || null;
    const settingsArgs = configPath === undefined ? [] : ["--config", configPath];
    const skill = skillOutcome(spawn(self, ["skill", "install", ...settingsArgs], { encoding: "utf8", timeout: SKILL_INSTALL_MS, killSignal: "SIGKILL" }));
    const s = skill.skill, said = s && (s.kept.length || s.failed.length) ? ` · skills: ${s.installed.length} installed, ${s.kept.length} kept, ${s.failed.length} failed${s.kept.length ? " (skill_repair says what to do)" : ""}` : "";
    const attention = skill.wiring?.filter(row => row.state === "needs_you" || row.state !== "skipped" && (row.next || row.hook_trust))
      .map(row => [row.harness, row.hook_trust === "allowed" ? "hooks allowed" : row.hook_trust === "unknown" ? "hook trust unknown" : row.hook_trust === "turned_off" ? "a hook turned off in Codex" : "",
        row.why, row.next].filter(Boolean).join(" · ")).join(" · ");
    return { ...out, ok: true, updated: true, ...skill, note: `updated ${current} → ${out.now ?? out.latest}${on}${said}${attention ? " · " + attention : ""}` };
  } catch (e) {
    // Say what is true: after a failed swap the old binary was put back, unless that failed too; after a successful
    // swap the update happened even if a later step failed.
    const error = String(fields(e).message ?? e).slice(0, 200);
    if (out.updated) return { ...out, ok: false, error, note: `updated to ${out.latest}, but a step after the swap failed (${error}). Run \`routr skill install\` yourself` };
    const intact = existsSync(self);
    return { ...out, ok: false, error, note: intact ? "Nothing was changed. You can also re-run the install command from the README." : `routr is no longer at ${self}: the previous binary is beside it as routr.old. Re-run the install command from the README.` };
  }
}

// ---- Automatic updates, the way long-lived CLIs do it: checked in the background, applied between runs. ----
// A normal command only looks at one file's age. When the last check is more than a day old it starts a DETACHED
// updater and carries on; it never waits for it and makes no network call itself. The updater swaps the binary in
// place, so a run already in progress keeps the binary it started with and the next run gets the new one.
export { lockIsStale }; // lives with the state files now, beside takeLock, so telemetry status can read the lock too

// Put `bin` where `self` is: a Buffer, or the path of a downloaded file, which is moved (not copied) to `${self}.new`.
// A running binary can be renamed on every system, but on Windows it cannot be overwritten, so it is moved aside first.
// If the new file cannot be moved in, the old one goes back: never leave no binary. Known limit: a process killed
// between the two renames leaves the old binary at `${self}.old` and nothing at `self`; the install command puts one back.
export function swapBinary(self: string, bin: string | Uint8Array, { rename = renameSync } = {}) {
  const fresh = `${self}.new`, old = `${self}.old`;
  if (typeof bin === "string") renameSync(bin, fresh); else writeFileSync(fresh, bin);
  chmodSync(fresh, 0o755);
  rmSync(old, { force: true });
  rename(self, old);
  try { rename(fresh, self); }
  catch (e) { try { renameSync(old, self); } catch {} try { rmSync(fresh, { force: true }); } catch {} throw e; }
  try { rmSync(old, { force: true }); } catch {} // Windows keeps it locked until this process exits; the next update removes it
}

const CACHE = CACHE_DIR;
const LOCK = UPDATE_LOCK;
export const UPDATE_LOG = () => join(CACHE(), "update.log");
export { TELEMETRY_LOG };
const DAY = 24 * 60 * 60 * 1000;

export const dueForCheck = (lastCheckMs: number, nowMs = Date.now()) => !Number.isFinite(lastCheckMs) || nowMs - lastCheckMs > DAY;

// Why automatic updates are off, or null when they are on: the one answer doctor, setup's channel note and the daily job
// all use. A source checkout is updated with git, never by the job (it starts only from a compiled binary), and a
// binary compiled from one is built again there.
export const updatesOff = (config: Pick<Config, "auto_update">, { isStandalone = standalone, env = process.env, current = ROUTR_VERSION } = {}) =>
  !isStandalone() ? "running from source" : unreleased(current) ? "a development build, which no release replaces"
    : env.ROUTR_NO_UPDATE ? "ROUTR_NO_UPDATE is set" : config?.auto_update === false ? "auto_update is false in your config" : null;
// The job runs only from a compiled binary (maybeAutoUpdate checks that first), so it asks the rest.
const updatesOn = (config: Config, current?: string) => !updatesOff(config, { isStandalone: () => true, current });

// The daily job: the update check and the telemetry send share one detached process and one stamp.
// `isStandalone` and `spawn` are seams, so a test can check which runs start without a release binary.
export function maybeAutoUpdate(config: Config, { isStandalone = standalone, spawn = spawnSelf, current = ROUTR_VERSION } = {}) {
  try {
    if (!isStandalone()) return false;
    try { rmSync(`${process.execPath}.old`, { force: true }); } catch {} // Windows: the binary a previous update moved aside
    if (!updatesOn(config, current) && !telemetryStatus(config).on) return false; // ROUTR_NO_UPDATE stops updates, not a send the person turned on
    let last = NaN; try { last = statSync(UPDATE_STAMP()).mtimeMs; } catch {}
    if (!dueForCheck(last)) return false;
    return spawn(["update", "--background"]);
  } catch { return false; } // updating must never get in the way of the command that was asked for
}

// What the daily job writes to UPDATE_LOG after its check: the result, and the newest release it saw on which channel, so
// doctor can say an update is waiting without asking GitHub itself (a command never makes the updater's network call).
// `latest` is kept only when it is a release version (not ROUTR_DOWNLOAD_BASE's placeholder).
// After a swap it also keeps what the skill reinstall did (skillOutcome), the repair for a kept skill included.
export const updateRecord = (r: UpdateResult, channel: string, at = new Date().toISOString()) =>
  ({ at, ok: r.ok, updated: r.updated, note: r.note, error: r.error ?? null, latest: CHANNEL_TAGS.beta.test(String(r.latest ?? "")) ? r.latest : null, channel: channel ?? "stable",
    ...(r.wiring && { wiring: r.wiring }), ...(r.skill_reinstalled !== undefined ? { skill_reinstalled: r.skill_reinstalled } : {}), ...(r.skill ? { skill: r.skill } : {}), ...(r.skill_repair ? { skill_repair: r.skill_repair } : {}) });

// `run` and `current` are seams: a test drives the job with a fake update, and no network.
export async function backgroundUpdate({ run = update, current = ROUTR_VERSION } = {}) {
  const job = hold([LOCK()]);
  if (!job.release) return; // one daily job at a time in a setup
  try {
    writeFileSync(UPDATE_STAMP(), new Date().toISOString() + "\n"); // first, so a failing check is not retried on every command
    const seen = telemetryState();
    let pending = false;
    const { config } = loadConfig(undefined, () => { pending = forgetConsentUnlessOn({ telemetry: false }, undefined, seen) === "pending"; });
    if (pending) {
      try { writeJsonAtomic(TELEMETRY_LOG(), { at: new Date().toISOString(), ok: false, sent: 0, error: "Telemetry withdrawal pending. Check routr telemetry status." }, { preserveOnError: true }); }
      catch {} // The updater must still run if the log folder is unwritable.
    }
    // Telemetry first: it is quick, and an update that swaps the binary should not take it with it.
    if (telemetryStatus(config).on) { const t = await sendRows().catch((e) => ({ ok: false, error: String(fields(e).message ?? e).slice(0, 160) })); writeJsonAtomic(TELEMETRY_LOG(), { at: new Date().toISOString(), ...t }, { preserveOnError: true }); }
    if (!updatesOn(config, current)) return;
    // The binary is every setup's: while another setup's updater has it, this one swaps nothing, and records that it
    // looked for no release, so the stamp written above is not read as a check of one.
    const binary = hold([BINARY_LOCK()]);
    const record = (r: UpdateResult) => { if (job.owned()) writeJsonAtomic(UPDATE_LOG(), updateRecord(r, config.update_channel), { preserveOnError: true }); }; // whole and never missing: status reads it
    if (!binary.release) { record(binary.unusable ? { ok: false, updated: false, error: unusableLock(binary.busy) } : { ok: true, updated: false, note: DEFERRED }); return; }
    try { record(await run({ channel: config.update_channel }, { owned: () => job.owned() && binary.owned() })); } finally { binary.release(); }
  } finally { job.release(); }
}

// Whether automatic updates are on and why not, when the daily job last checked, its last result, and the update it saw
// waiting. Read from the job's own files only: doctor (and setup, which runs its inspection) never asks GitHub. A release
// is offered only when the job saw it on the channel the user is on now (after a switch the old record says nothing)
// and it is newer than this binary. With updates off the record is no longer refreshed, so nothing is offered and the
// person is told how to look by hand. `isStandalone`, `env`, `now`, `current`, `log` and `stamp` are test seams.
export function autoUpdateStatus(config: Pick<Config, "auto_update" | "update_channel">, { isStandalone = standalone, env = process.env, now = Date.now(), current = ROUTR_VERSION, log = UPDATE_LOG(), stamp = UPDATE_STAMP() } = {}) {
  const why_off = updatesOff(config, { isStandalone, env, current }), on = !why_off, channel = config?.update_channel ?? "stable";
  let checked = null, last: unknown = null;
  try { checked = Math.round((now - statSync(stamp).mtimeMs) / 3600000); } catch {}
  try { last = JSON.parse(readFileSync(log, "utf8")); } catch {}
  const { latest, channel: logged, at } = fields(last);
  const waiting = on && typeof latest === "string" && CHANNEL_TAGS.beta.test(latest) && logged === channel && newer(latest, current);
  return { on, channel, why_off, checked_hours_ago: checked, last,
    available: waiting ? { version: latest, seen_hours_ago: hoursAgo(typeof at === "string" ? at : null, now) } : null,
    ...(on ? {} : { check_by_hand: "routr update --check" }) };
}
