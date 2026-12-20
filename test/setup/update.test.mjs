// update.ts: releases, the binary swap, and the daily check
import { expect, test } from "bun:test";
import { join } from "node:path";
import { chmodSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { startSync } from "../../src/platform/processes.ts";
import { loadConfig } from "../../src/setup/config.ts";
import { SCRATCH, scratch } from "../helpers.mjs";

test("update picks the right release asset and compares versions like semver", async () => {
  const { assetName } = await import("../../src/setup/update.ts"), { newer } = await import("../../src/platform/version.ts");
  expect(assetName("darwin", "arm64")).toBe("routr-darwin-arm64");
  expect(assetName("linux", "x64")).toBe("routr-linux-x64");
  expect(assetName("win32", "arm64")).toBe("routr-windows-x64.exe");
  expect(assetName("freebsd", "x64")).toBeNull();
  expect(newer("0.1.10", "0.1.9")).toBe(true);
  expect(newer("v0.2.0", "0.1.99")).toBe(true);
  expect(newer("0.1.6", "0.1.6")).toBe(false);
  expect(newer("0.1.6", "0.1.6-rc.1")).toBe(true);        // the release is newer than its own pre-release
  expect(newer("0.1.5", "0.1.6")).toBe(false);
});

test("the background update check is due at most once a day, and the config can turn it off", async () => {
  const { dueForCheck } = await import("../../src/setup/update.ts");
  const now = 1_800_000_000_000;
  expect(dueForCheck(NaN, now)).toBe(true);                               // never checked
  expect(dueForCheck(now - 2 * 3600 * 1000, now)).toBe(false);            // two hours ago
  expect(dueForCheck(now - 25 * 3600 * 1000, now)).toBe(true);
  const off = join(SCRATCH, "noupdate.json"); writeFileSync(off, JSON.stringify({ auto_update: false }));
  expect(loadConfig(off).config.auto_update).toBe(false);
  expect(loadConfig("/nonexistent/config.json").config.auto_update).toBe(true);
});

test("a failed binary swap puts the old binary back", async () => {
  const { swapBinary } = await import("../../src/setup/update.ts");
  const dir = scratch("swap"), self = join(dir, "routr");
  writeFileSync(self, "old");
  let calls = 0;
  const failSecond = (a, b) => { if (++calls === 2) throw new Error("locked"); (require("node:fs")).renameSync(a, b); };
  expect(() => swapBinary(self, Buffer.from("new"), { rename: failSecond })).toThrow("locked");
  expect(readFileSync(self, "utf8")).toBe("old");
  expect(existsSync(`${self}.new`)).toBe(false);
  swapBinary(self, Buffer.from("new"));
  expect(readFileSync(self, "utf8")).toBe("new");
});

test("an update lock is taken over only when its owner is gone", async () => {
  const { lockIsStale } = await import("../../src/setup/update.ts");
  const f = join(scratch("lock"), "update.lock");
  writeFileSync(f, String(process.pid));
  expect(lockIsStale(f)).toBe(false);                                    // we are alive
  expect(lockIsStale(f, { alive: () => false })).toBe(true);
  writeFileSync(f, "");                                                  // a lock from an older routr: no pid, fresh
  expect(lockIsStale(f)).toBe(false);
});

test("routr update reports a real swap as an update and reinstalls the skill (the 0.1.14 regression)", async () => {
  const { update } = await import("../../src/setup/update.ts");
  const dir = scratch("upd"), self = join(dir, "routr");
  writeFileSync(self, "OLD");
  const fresh = Buffer.from("NEW-BINARY");
  const sum = (await import("node:crypto")).createHash("sha256").update(fresh).digest("hex");
  const { assetName } = await import("../../src/setup/update.ts");
  const fetchFn = async (u) => served(String(u).endsWith("SHA256SUMS") ? Buffer.from(`${sum}  ${assetName()}\n`) : fresh);
  const calls = [];
  const spawn = (file, args, opts) => { calls.push([file, args[0], opts?.timeout, opts?.killSignal]); return { status: 0, stdout: args[0] === "--version" ? "9.9.9\n" : "" }; };
  const r = await update({ base: "http://fake.invalid/r", self, fetchFn, spawn, isStandalone: () => true });
  expect(r).toMatchObject({ ok: true, updated: true, now: "9.9.9", skill_reinstalled: true });
  expect(readFileSync(self, "utf8")).toBe("NEW-BINARY");
  // Each start of the new binary has a limit: a hang must not keep the update lock (held by a live pid) forever.
  const { ASK_BINARY_MS, SKILL_INSTALL_MS } = await import("../../src/setup/update.ts");
  expect(calls).toEqual([[self, "--version", ASK_BINARY_MS, "SIGKILL"], [self, "skill install".split(" ")[0], SKILL_INSTALL_MS, "SIGKILL"]]);
  // A failure after the swap is still an update, and says so.
  writeFileSync(self, "OLD");
  const bad = await update({ base: "http://fake.invalid/r", self, fetchFn, spawn: () => { throw new Error("spawn broke"); }, isStandalone: () => true });
  expect(bad.updated).toBe(true); expect(bad.ok).toBe(false); expect(bad.note).toContain("updated to");
  expect(readFileSync(self, "utf8")).toBe("NEW-BINARY");
});

test("routr update by hand takes the daily job's lock; a look (--check) needs none", async () => {
  const { lockedUpdate } = await import("../../src/setup/update.ts");
  const lock = join(scratch("ulock"), "update.lock");
  writeFileSync(lock, String(process.pid));                               // the daily job, alive, mid-update
  let ran = 0; const run = async () => { ran++; return { ok: true }; };
  const held = await lockedUpdate({}, { locks: [lock], run });
  expect(held).toMatchObject({ ok: false, updated: false }); expect(held.error).toContain("another routr update is running");
  expect(ran).toBe(0);
  expect(readFileSync(lock, "utf8")).toBe(String(process.pid));           // not taken over, not removed
  expect(await lockedUpdate({ checkOnly: true }, { locks: [lock], run })).toEqual({ ok: true });
  rmSync(lock);
  expect(await lockedUpdate({}, { locks: [lock], run: async () => ({ ok: existsSync(lock) }) })).toEqual({ ok: true }); // held while it runs
  expect(existsSync(lock)).toBe(false);                                   // and let go after
  // With the binary's lock, which every setup on the machine shares: both held while it runs, and neither kept when
  // the second is another updater's.
  const binary = join(scratch("ulock-binary"), "binary.lock");
  expect(await lockedUpdate({}, { locks: [lock, binary], run: async (o, { owned }) => ({ ok: existsSync(lock) && existsSync(binary) && owned() }) })).toEqual({ ok: true });
  expect([existsSync(lock), existsSync(binary)]).toEqual([false, false]);
  writeFileSync(binary, String(process.pid));
  expect(await lockedUpdate({}, { locks: [lock, binary], run })).toEqual({ ok: false, updated: false, error: `another routr update is running (${binary}): nothing was changed. Try again once it finishes` });
  expect([ran, existsSync(lock), readFileSync(binary, "utf8")]).toEqual([1, false, String(process.pid)]); // the look alone ran
  // A lock that cannot be written at all is said to be that, not another update.
  const blocked = join(scratch("ulock-blocked"), "file"); writeFileSync(blocked, "");
  expect(await lockedUpdate({}, { locks: [lock, join(blocked, "binary.lock")], run })).toEqual({ ok: false, updated: false, error: `routr could not write its update lock (${join(blocked, "binary.lock")}): nothing was changed` });
  expect([ran, existsSync(lock)]).toEqual([1, false]);
  // So is one whose owner is gone and that still cannot be taken: no update is running.
  if (process.platform !== "win32" && process.getuid() !== 0) {
    const shut = scratch("ulock-shut"), stale = join(shut, "binary.lock");
    writeFileSync(stale, "999999999"); chmodSync(shut, 0o555);
    try { expect(await lockedUpdate({}, { locks: [lock, stale], run })).toEqual({ ok: false, updated: false, error: `routr could not write its update lock (${stale}): nothing was changed` }); } finally { chmodSync(shut, 0o755); }
    expect([ran, existsSync(lock), readFileSync(stale, "utf8")]).toEqual([1, false, "999999999"]);
  }
});

test("an updater that loses its lock during download stops before swapping and keeps the new owner's lock", async () => {
  const { assetName, lockedUpdate } = await import("../../src/setup/update.ts");
  const dir = scratch("update-lost-lock"), lock = join(dir, "update.lock"), self = join(dir, "routr"); writeFileSync(self, "OLD");
  const fresh = Buffer.from("NEW"), sum = (await import("node:crypto")).createHash("sha256").update(fresh).digest("hex");
  const replacement = JSON.stringify({ pid: process.pid, token: "new-owner" });
  const r = await lockedUpdate({ base: "http://fake.invalid/r", self, isStandalone: () => true, spawn: () => { throw new Error("must not run"); },
    fetchFn: async (url) => {
      if (String(url).endsWith("SHA256SUMS")) { writeFileSync(lock, replacement); return served(Buffer.from(`${sum}  ${assetName()}\n`)); }
      return served(fresh);
    } }, { locks: [lock] });
  expect(r).toMatchObject({ ok: false, updated: false }); expect(r.error).toContain("lock");
  expect(readFileSync(self, "utf8")).toBe("OLD"); expect(readFileSync(lock, "utf8")).toBe(replacement);
  expect(readdirSync(dir).some((n) => n.includes("download-") || n.endsWith(".new"))).toBe(false);
});

test("an update never replaces a binary that is already as new as the download, unless forced", async () => {
  const { update } = await import("../../src/setup/update.ts");
  const run = async (there, force = false) => {
    const self = join(scratch("upd-there"), "routr"); writeFileSync(self, "WHAT A MANUAL UPDATE PUT THERE");
    const r = await update({ channel: "stable", current: "0.5.0", self, base: undefined, force, fetchFn: await fakeGitHub([]),
      spawn: (f, a) => ({ status: 0, stdout: a[0] === "--version" ? `${there}\n` : "" }), isStandalone: () => true });
    return { r, bin: readFileSync(self, "utf8") };
  };
  // An older daily job (this process is 0.5.0, GitHub's newest 0.5.1) finds 0.5.2 installed by hand meanwhile: kept.
  const newerThere = await run("0.5.2");
  expect(newerThere.r).toMatchObject({ ok: true, updated: false, installed: "0.5.2" });
  expect(newerThere.r.note).toContain("is already 0.5.2, newer than 0.5.1");
  expect(newerThere.bin).toBe("WHAT A MANUAL UPDATE PUT THERE");
  expect((await run("0.5.1")).bin).toBe("WHAT A MANUAL UPDATE PUT THERE");  // the same release: nothing to do
  expect((await run("0.5.0")).bin).toBe("NEW-BINARY");                     // older there: replaced
  expect((await run("garbled")).bin).toBe("NEW-BINARY");                   // no version to compare: replaced, as before
  expect((await run("0.5.2", true)).bin).toBe("NEW-BINARY");               // --force installs it anyway
});

test("an update reports which skills were reinstalled, kept and failed, from the installer's JSON, and logs it", async () => {
  const { update, updateRecord } = await import("../../src/setup/update.ts");
  const self = join(scratch("upd-skill"), "routr"); writeFileSync(self, "OLD");
  const keptWhy = "/h/.claude/skills/routr has files routr didn't write (mine.md): remove them or the folder, then run `routr skill install`";
  const installer = { ok: true, installed: [{ skill: "routr", where: "/h/.agents/skills/routr", how: "written" }], kept: [{ skill: "routr", where: "/h/.claude/skills/routr", why: keptWhy }] };
  const r = await update({ channel: "stable", current: "0.5.0", self, base: undefined, fetchFn: await fakeGitHub([]),
    spawn: (f, a) => ({ status: 0, stdout: a[0] === "--version" ? "" : JSON.stringify(installer, null, 1) }), isStandalone: () => true });
  expect(r).toMatchObject({ ok: true, updated: true, skill_reinstalled: false,
    skill: { installed: ["/h/.agents/skills/routr"], kept: [{ where: "/h/.claude/skills/routr", why: keptWhy }], failed: [] } });
  expect(r.skill_repair).toContain(`/h/.claude/skills/routr (${keptWhy})`);
  expect(r.note).toContain("skills: 1 installed, 1 kept, 0 failed");
  const logged = updateRecord(r, "stable");
  expect(logged).toMatchObject({ skill_reinstalled: false, skill: r.skill, skill_repair: r.skill_repair });
  // Everything installed: reinstalled, nothing to repair.
  writeFileSync(self, "OLD");
  const all = await update({ channel: "stable", current: "0.5.0", self, base: undefined, fetchFn: await fakeGitHub([]),
    spawn: (f, a) => ({ status: 0, stdout: a[0] === "--version" ? "" : JSON.stringify({ ok: true, installed: installer.installed }) }), isStandalone: () => true });
  expect(all).toMatchObject({ skill_reinstalled: true, skill: { kept: [], failed: [] } });
  expect(all.skill_repair).toBeUndefined();
  const malformed = await update({ current: "0.5.0", self, fetchFn: await fakeGitHub([]),
    spawn: (f, a) => ({ status: 0, stdout: a[0] === "--version" ? "" : JSON.stringify({ installed: [{ where: ["bad"] }] }) }), isStandalone: () => true });
  expect(malformed).toMatchObject({ ok: false, updated: true, error: "invalid skill install result" });
  expect(malformed.note).toContain("routr skill install");
});

test("only the legacy empty result or an installer report with a list of paths can confirm installation", async () => {
  const { skillOutcome } = await import("../../src/setup/update.ts");
  const result = (stdout) => skillOutcome({ status: 0, stdout });
  expect(result("")).toEqual({ skill_reinstalled: true });
  expect(result('{"installed":[]}').skill_reinstalled).toBe(true);
  for (const bad of [[], {}, null, { installed: null }, { installed: [], kept: null }, { installed: [], failed: null }])
    expect(() => result(JSON.stringify(bad))).toThrow("invalid skill install result");
  expect(() => result("{")).toThrow("invalid skill install result");
});

test("versions compare by semver 2.0 precedence, pre-releases included", async () => {
  const { compareVersions, newer } = await import("../../src/platform/version.ts");
  // Each is newer than the one before it.
  const order = ["0.4.9", "0.5.0-alpha.1", "0.5.0-alpha.beta", "0.5.0-beta", "0.5.0-beta.1", "0.5.0-beta.2", "0.5.0-beta.10", "0.5.0-beta.10.1", "0.5.0-rc.1", "0.5.0", "0.5.1-beta.1", "0.5.1", "0.10.0"];
  for (let i = 1; i < order.length; i++) {
    expect([order[i], newer(order[i], order[i - 1])]).toEqual([order[i], true]);
    expect([order[i], newer(order[i - 1], order[i])]).toEqual([order[i], false]);
  }
  expect(compareVersions("v0.5.0-beta.2", "0.5.0-beta.2")).toBe(0);
  expect(compareVersions("0.5.0+build.7", "0.5.0")).toBe(0);              // build metadata does not count
  expect(newer("0.5.0-1", "0.5.0-alpha")).toBe(false);                   // numbers rank below words
  expect(newer("0.1.0", "0.0.0-dev")).toBe(true);                        // a source checkout sees every release as newer
});

// GitHub's release list, newest first as the API gives it, with a draft and an alpha ahead of everything.
const RELEASES = [
  { tag_name: "v0.7.0", draft: true, prerelease: false },
  { tag_name: "v0.6.0-alpha.1", draft: false, prerelease: true },
  { tag_name: "v0.6.0-beta.10", draft: false, prerelease: true },
  { tag_name: "v0.6.0-beta.2", draft: false, prerelease: true },
  { tag_name: "v0.5.1", draft: false, prerelease: false },
  { tag_name: "v0.5.1-rc.1", draft: false, prerelease: true },
  { tag_name: "v0.5.0", draft: false, prerelease: false },
];

test("each update channel picks its newest release: drafts never, alpha on no channel, stable only releases", async () => {
  const { pickRelease } = await import("../../src/setup/update.ts");
  expect(pickRelease(RELEASES, "beta")).toBe("0.6.0-beta.10");
  expect(pickRelease(RELEASES, "stable")).toBe("0.5.1");
  expect(pickRelease(RELEASES.slice(4), "beta")).toBe("0.5.1");          // a release overtakes its own rc on beta
  expect(pickRelease([...RELEASES, { tag_name: "v0.9.0", draft: false, prerelease: true }], "stable")).toBe("0.5.1"); // marked pre-release
  expect(pickRelease([{ tag_name: "v1.0.0", draft: true }], "beta")).toBeNull();
  expect(pickRelease(null, "beta")).toBeNull();
  // Strict semver numbers: a mistyped tag is on no channel, so it never outranks a real one.
  expect(pickRelease([{ tag_name: "v1.1.0-beta.1" }, { tag_name: "v1.01.0-beta.2" }, { tag_name: "v1.1.0-beta.03" }], "beta")).toBe("1.1.0-beta.1");
});

test("stable takes GitHub's latest release only when its tag is a stable version", async () => {
  const { latestVersion } = await import("../../src/setup/update.ts");
  const answer = (tag) => async () => ({ ok: true, status: 200, json: async () => ({ tag_name: tag }) });
  expect(await latestVersion(1000, "stable", answer("v0.5.1"))).toBe("0.5.1");
  await expect(latestVersion(1000, "stable", answer("v2.0.0-alpha.1"))).rejects.toThrow("is not a stable version");
});

// A fake GitHub: the API answers with the release list, a download records its URL and serves a binary that checks out.
async function fakeGitHub(asked) {
  const { assetName } = await import("../../src/setup/update.ts");
  const bin = Buffer.from("NEW-BINARY"), sum = (await import("node:crypto")).createHash("sha256").update(bin).digest("hex");
  return async (u) => {
    asked.push(String(u));
    if (String(u).endsWith("/releases/latest")) return { ok: true, status: 200, json: async () => RELEASES.find((r) => r.tag_name === "v0.5.1") };
    if (String(u).includes("/releases?per_page=100")) return { ok: true, status: 200, json: async () => RELEASES };
    return served(String(u).endsWith("SHA256SUMS") ? Buffer.from(`${sum}  ${assetName()}\n`) : bin);
  };
}

// A download as fetch answers it: a body stream, and no way to buffer it whole (the update must stream, never call
// arrayBuffer() on a 59 to 82 MB binary). `chunks` is a list of buffers, sent `every` ms apart; `stopAfter` sends that
// many and then nothing more, ever.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function served(bin, { every = 0, chunks = null, stopAfter = Infinity, buffered = [] } = {}) {
  const parts = chunks ?? [bin];
  let i = 0;
  const body = new ReadableStream({
    async pull(c) {
      if (i >= stopAfter) return new Promise(() => {}); // the link goes quiet
      if (every) await wait(every);
      if (i >= parts.length) return c.close();
      c.enqueue(new Uint8Array(parts[i++]));
    },
  });
  const whole = (how) => async () => { buffered.push(how); throw new Error(`the update buffered a download with ${how}()`); };
  return { ok: true, status: 200, body, arrayBuffer: whole("arrayBuffer"), text: whole("text"), json: whole("json"), blob: whole("blob"), bytes: whole("bytes") };
}

// A release whose binary arrives in `n` chunks, `every` ms apart, and a fetch that serves it (SHA256SUMS at once).
async function slowRelease(n, every, over = {}) {
  const { assetName } = await import("../../src/setup/update.ts");
  const chunks = Array.from({ length: n }, (_, k) => Buffer.from(`chunk-${k};`)), bin = Buffer.concat(chunks);
  const sum = over.sum ?? (await import("node:crypto")).createHash("sha256").update(bin).digest("hex");
  const buffered = [];
  const fetchFn = async (u) => (String(u).endsWith("SHA256SUMS") ? served(Buffer.from(`${sum}  ${assetName()}\n`), { buffered })
    : served(bin, { chunks, every, buffered, stopAfter: over.stopAfter }));
  return { bin, fetchFn, buffered };
}

test("a slow but steady download succeeds, however long it takes in all, and never holds the binary in memory", async () => {
  const { update } = await import("../../src/setup/update.ts");
  const dir = scratch("upd-slow"), self = join(dir, "routr"); writeFileSync(self, "OLD");
  // 20 chunks 50 ms apart: 1 s in all, five times the 200 ms stall limit. The old total timeout of that size failed it.
  const { bin, fetchFn, buffered } = await slowRelease(20, 50);
  const t0 = Date.now();
  const r = await update({ base: "http://fake.invalid/r", self, fetchFn, stallMs: 200, spawn: () => ({ status: 0, stdout: "" }), isStandalone: () => true });
  expect(Date.now() - t0).toBeGreaterThanOrEqual(900);
  expect(r).toMatchObject({ ok: true, updated: true });
  expect(readFileSync(self)).toEqual(bin);
  expect(buffered).toEqual([]);
  expect(readdirSync(dir).sort()).toEqual(["routr"]);                    // no .download, .new or .old left
});

test("a download that stops sending fails as a stall, and leaves the old binary and no temporary file", async () => {
  const { update } = await import("../../src/setup/update.ts");
  const dir = scratch("upd-stall"), self = join(dir, "routr"); writeFileSync(self, "OLD");
  const { fetchFn } = await slowRelease(20, 20, { stopAfter: 3 });
  const r = await update({ base: "http://fake.invalid/r", self, fetchFn, stallMs: 200, spawn: () => ({ status: 0, stdout: "" }), isStandalone: () => true });
  expect(r).toMatchObject({ ok: false, updated: false });
  expect(r.error).toBe(`the download of ${(await import("../../src/setup/update.ts")).assetName()} stalled: no data for 200 ms`);
  expect(r.note).toContain("Nothing was changed");
  expect(readFileSync(self, "utf8")).toBe("OLD");
  expect(readdirSync(dir)).toEqual(["routr"]);
  // A server that never answers at all is a stall too; the default limits read as a person would say them.
  const { DOWNLOAD_STALL_MS, DOWNLOAD_MAX_MS, streamDownload } = await import("../../src/setup/update.ts");
  expect([DOWNLOAD_STALL_MS, DOWNLOAD_MAX_MS]).toEqual([30_000, 1_800_000]);
  const silent = (u, { signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))); // as fetch does
  await expect(streamDownload("http://fake.invalid/x", "x", () => {}, { fetchFn: silent, stallMs: 100 })).rejects.toThrow("the download of x stalled: no data for 100 ms");
});

// Each read raced against one shared abort promise stayed attached to it, so Bun kept every chunk until the
// download ended (80 x 1 MiB: RSS +72 MB between chunk 10 and 80; with the fix +23 MB, as a bare read loop
// does). Counted exactly here: weak references to the chunks already handled, after a full collection.
test("a streamed download lets go of each chunk once it is written", async () => {
  const { streamDownload } = await import("../../src/setup/update.ts");
  const N = 200, refs = [];
  let i = 0;
  const body = new ReadableStream({ pull(c) { if (i++ >= N) return c.close(); c.enqueue(new Uint8Array(1024).fill(i & 255)); } });
  let alive = null;
  await streamDownload("http://fake.invalid/x", "x", (chunk) => {
    refs.push(new WeakRef(chunk));
    if (refs.length === N) { Bun.gc(true); alive = refs.slice(0, N - 20).filter((r) => r.deref()).length; }
  }, { fetchFn: async () => ({ ok: true, status: 200, body }) });
  expect(alive).toBeLessThan(20); // the old race kept all 180
});

test("a download still trickling at the backstop is stopped, and says it was the backstop", async () => {
  const { update } = await import("../../src/setup/update.ts");
  const dir = scratch("upd-max"), self = join(dir, "routr"); writeFileSync(self, "OLD");
  const { fetchFn } = await slowRelease(1000, 20);                     // never stalls, would take 20 s
  const r = await update({ base: "http://fake.invalid/r", self, fetchFn, stallMs: 200, maxMs: 300, spawn: () => ({ status: 0, stdout: "" }), isStandalone: () => true });
  expect(r).toMatchObject({ ok: false, updated: false });
  expect(r.error).toContain("was still going after 300 ms, so it was stopped");
  expect(r.error).not.toContain("stalled");
  expect(readFileSync(self, "utf8")).toBe("OLD");
  expect(readdirSync(dir)).toEqual(["routr"]);
});

test("a checksum mismatch after a streamed download changes nothing", async () => {
  const { update } = await import("../../src/setup/update.ts");
  const dir = scratch("upd-sum"), self = join(dir, "routr"); writeFileSync(self, "OLD");
  const { fetchFn } = await slowRelease(5, 5, { sum: "0".repeat(64) });
  const r = await update({ base: "http://fake.invalid/r", self, fetchFn, spawn: () => ({ status: 0, stdout: "" }), isStandalone: () => true });
  expect(r).toMatchObject({ ok: false, updated: false });
  expect(r.error).toContain("checksum mismatch");
  expect(readFileSync(self, "utf8")).toBe("OLD");
  expect(readdirSync(dir)).toEqual(["routr"]);
});

test("an update that finds a newer binary already in place removes its download", async () => {
  const { update } = await import("../../src/setup/update.ts");
  const dir = scratch("upd-there-tmp"), self = join(dir, "routr"); writeFileSync(self, "MANUAL");
  const r = await update({ channel: "stable", current: "0.5.0", self, base: undefined, fetchFn: await fakeGitHub([]),
    spawn: () => ({ status: 0, stdout: "0.5.2\n" }), isStandalone: () => true });
  expect(r).toMatchObject({ ok: true, updated: false, installed: "0.5.2" });
  expect(readdirSync(dir)).toEqual(["routr"]);
});

// A fixed `${self}.download` opened with "w" followed a link to the binary itself, so a checksum mismatch
// overwrote it and said "Nothing was changed", and a match installed a link to itself; an unrelated file there
// was overwritten and removed. Each run now stages under its own name, created exclusively.
test("an update never writes through or removes a file it did not create beside the binary", async () => {
  const { downloadTo, update } = await import("../../src/setup/update.ts");
  const { lstatSync, symlinkSync } = await import("node:fs");
  const links = process.platform !== "win32"; // a file link needs privileges on Windows
  const run = async (sum) => {
    const dir = scratch("upd-link"), self = join(dir, "routr"); writeFileSync(self, "OLD");
    if (links) symlinkSync(self, `${self}.download`); else writeFileSync(`${self}.download`, "SOMEONE ELSE'S");
    writeFileSync(join(dir, "notes.download"), "MINE");
    const { fetchFn, bin } = await slowRelease(3, 0, sum ? { sum } : {});
    const r = await update({ base: "http://fake.invalid/r", self, fetchFn, spawn: () => ({ status: 0, stdout: "" }), isStandalone: () => true });
    return { r, dir, self, bin };
  };
  const bad = await run("0".repeat(64));
  expect(bad.r).toMatchObject({ ok: false, updated: false });
  expect(readFileSync(bad.self, "utf8")).toBe("OLD");                     // not written through the link
  expect(readdirSync(bad.dir).sort()).toEqual(["notes.download", "routr", "routr.download"]);
  const good = await run();
  expect(good.r).toMatchObject({ ok: true, updated: true });
  expect(lstatSync(good.self).isSymbolicLink()).toBe(false);
  expect(readFileSync(good.self)).toEqual(good.bin);
  expect(readFileSync(join(good.dir, "notes.download"), "utf8")).toBe("MINE");
  expect(readdirSync(good.dir).sort()).toEqual(["notes.download", "routr", "routr.download"]);
  if (!links) expect(readFileSync(`${good.self}.download`, "utf8")).toBe("SOMEONE ELSE'S");
  // The staging file is created exclusively: an existing path, a link included, is refused and left as it was.
  const dir = scratch("dl-excl"), target = join(dir, "target"), there = join(dir, "there");
  writeFileSync(target, "KEEP"); writeFileSync(there, "THERE");
  const { fetchFn } = await slowRelease(2, 0);
  await expect(downloadTo("http://fake.invalid/r/x", "x", there, { fetchFn })).rejects.toThrow();
  expect(readFileSync(there, "utf8")).toBe("THERE");
  if (links) {
    symlinkSync(target, join(dir, "link"));
    await expect(downloadTo("http://fake.invalid/r/x", "x", join(dir, "link"), { fetchFn })).rejects.toThrow();
    expect(readFileSync(target, "utf8")).toBe("KEEP");
  }
});

// WriteSync's count was ignored, so a short write (a real 4-byte file size limit) left a truncated binary whose
// hash was taken from the whole chunk: it passed the checksum and was installed.
test("a download writes every byte, hashes only what was written, and fails when a write makes no progress", async () => {
  const { update } = await import("../../src/setup/update.ts");
  const { writeSync } = await import("node:fs");
  const dir = scratch("upd-short"), self = join(dir, "routr"); writeFileSync(self, "OLD");
  const { fetchFn, bin } = await slowRelease(4, 0);
  const sizes = [];
  const short = (fd, buf, off, len) => { sizes.push(Math.min(len, 3)); return writeSync(fd, buf, off, Math.min(len, 3)); }; // 3 bytes at a time
  const r = await update({ base: "http://fake.invalid/r", self, fetchFn, write: short, spawn: () => ({ status: 0, stdout: "" }), isStandalone: () => true });
  expect(r).toMatchObject({ ok: true, updated: true });
  expect(readFileSync(self)).toEqual(bin);
  expect(sizes.every((n) => n <= 3) && sizes.length > bin.length / 3 - 1).toBe(true);
  writeFileSync(self, "OLD");
  const full = await update({ base: "http://fake.invalid/r", self, fetchFn: (await slowRelease(4, 0)).fetchFn, write: () => 0,
    spawn: () => ({ status: 0, stdout: "" }), isStandalone: () => true });
  expect(full).toMatchObject({ ok: false, updated: false });
  expect(full.error).toContain("made no progress");
  expect(readFileSync(self, "utf8")).toBe("OLD");
  expect(readdirSync(dir)).toEqual(["routr"]);
});

// A run killed mid-download left its staging file for good. The next run under the lock clears those, and
// nothing else: only regular files named exactly as routr names them, beside this binary.
test("an update clears staging files a killed run left, and nothing else; a look (--check) touches nothing", async () => {
  const { update } = await import("../../src/setup/update.ts");
  const { mkdirSync, symlinkSync } = await import("node:fs");
  const links = process.platform !== "win32";
  const dir = scratch("upd-sweep"), self = join(dir, "routr"); writeFileSync(self, "OLD");
  const stale = join(dir, "routr.download-123-deadbeef");
  const keep = ["routr.download", "routr.download-1-xyz", "routr.download-1-deadbeef0", "other.download-1-aaaaaaaa", "routr.download-2-aaaaaaaa", "target", ...(links ? ["routr.download-9-0123abcd"] : [])];
  for (const n of keep) if (n !== "routr.download-2-aaaaaaaa" && n !== "routr.download-9-0123abcd") writeFileSync(join(dir, n), n);
  mkdirSync(join(dir, "routr.download-2-aaaaaaaa"));                       // a folder is not a staging file
  if (links) symlinkSync(join(dir, "target"), join(dir, "routr.download-9-0123abcd"));
  const opts = async (checkOnly) => ({ checkOnly, channel: "stable", current: "0.5.1", self, base: undefined, fetchFn: await fakeGitHub([]), spawn: () => ({ status: 0, stdout: "" }), isStandalone: () => true });
  writeFileSync(stale, "PARTIAL");
  expect((await update(await opts(true))).note).toBe("routr is up to date");
  expect(existsSync(stale)).toBe(true);                                    // a look takes no lock, so it removes nothing
  expect((await update(await opts(false))).note).toBe("routr is up to date"); // cleared even when there is nothing to do
  expect(existsSync(stale)).toBe(false);
  expect(readdirSync(dir).sort()).toEqual(["routr", ...keep].sort());
  expect(readFileSync(join(dir, "target"), "utf8")).toBe("target");
});

test("a binary swap can move a downloaded file into place", async () => {
  const { swapBinary } = await import("../../src/setup/update.ts");
  const dir = scratch("swap-file"), self = join(dir, "routr");
  writeFileSync(self, "old"); writeFileSync(`${self}.download`, "new");
  swapBinary(self, `${self}.download`);
  expect(readFileSync(self, "utf8")).toBe("new");
  expect(readdirSync(dir)).toEqual(["routr"]);
});

test("an update downloads the exact tag it checked, on either channel", async () => {
  const { assetName, update } = await import("../../src/setup/update.ts");
  const run = async (channel, current) => {
    const asked = [], self = join(scratch("upd-tag"), "routr");
    writeFileSync(self, "OLD");
    const r = await update({ channel, current, self, base: undefined, fetchFn: await fakeGitHub(asked), spawn: () => ({ status: 0, stdout: "" }), isStandalone: () => true });
    return { r, asked: asked.filter((u) => !u.includes("api.github.com")) };
  };
  const beta = await run("beta", "0.5.1");
  expect(beta.r).toMatchObject({ ok: true, updated: true, latest: "0.6.0-beta.10", channel: "beta" });
  expect(beta.r.note).toContain("on the beta channel");
  expect(beta.asked).toEqual([`https://github.com/sirkirby/routr/releases/download/v0.6.0-beta.10/${assetName()}`, "https://github.com/sirkirby/routr/releases/download/v0.6.0-beta.10/SHA256SUMS"]);
  const stable = await run("stable", "0.5.0");
  expect(stable.r).toMatchObject({ ok: true, updated: true, latest: "0.5.1" });
  expect(stable.r.channel).toBeUndefined();
  expect(stable.asked.every((u) => u.startsWith("https://github.com/sirkirby/routr/releases/download/v0.5.1/"))).toBe(true);
});

test("on beta, the official release replaces its own last beta", async () => {
  const { update } = await import("../../src/setup/update.ts");
  const asked = [], self = join(scratch("upd-release"), "routr");
  writeFileSync(self, "BETA");
  const list = [{ tag_name: "v1.1.0", draft: false, prerelease: false }, { tag_name: "v1.1.0-beta.10", draft: false, prerelease: true }];
  const github = await fakeGitHub(asked);
  const fetchFn = async (u) => (String(u).includes("/releases?per_page=100") ? { ok: true, status: 200, json: async () => list } : github(u));
  // `--version` answers for the binary at `self`: the beta before the swap, the release after it.
  const spawn = (file, args) => ({ status: 0, stdout: args[0] === "skill" ? '{"installed":[]}' : readFileSync(self, "utf8") === "BETA" ? "1.1.0-beta.10\n" : "1.1.0\n" });
  const r = await update({ channel: "beta", current: "1.1.0-beta.10", self, base: undefined, fetchFn, spawn, isStandalone: () => true });
  expect(r).toMatchObject({ ok: true, updated: true, latest: "1.1.0", now: "1.1.0", channel: "beta" });
  expect(asked.filter((u) => !u.includes("api.github.com")).every((u) => u.includes("/releases/download/v1.1.0/"))).toBe(true);
});

test("going back to stable on a pre-release never downgrades by itself, and --force installs the newest stable", async () => {
  const { update } = await import("../../src/setup/update.ts");
  const self = join(scratch("upd-down"), "routr");
  writeFileSync(self, "BETA");
  const opts = async (asked) => ({ channel: "stable", current: "0.6.0-beta.2", self, base: undefined, fetchFn: await fakeGitHub(asked), spawn: (file, args) => ({ status: 0, stdout: args[0] === "skill" ? '{"installed":[]}' : "0.5.1\n" }), isStandalone: () => true });
  const asked = [];
  const kept = await update(await opts(asked));
  expect(kept).toMatchObject({ ok: true, updated: false, latest: "0.5.1" });
  expect(kept.note).toBe("routr 0.6.0-beta.2 is a pre-release and the stable channel's newest is 0.5.1: you stay on 0.6.0-beta.2 until a stable release is newer. `routr update --force` installs 0.5.1 now");
  expect(asked.every((u) => u.includes("api.github.com"))).toBe(true);  // nothing downloaded
  expect(readFileSync(self, "utf8")).toBe("BETA");
  const forced = await update({ ...(await opts([])), force: true });
  expect(forced).toMatchObject({ ok: true, updated: true, now: "0.5.1" });
  expect(readFileSync(self, "utf8")).toBe("NEW-BINARY");
  // On beta, the same machine is simply up to date until a newer beta or release.
  expect((await update({ ...(await opts([])), channel: "beta", current: "0.6.0-beta.10" })).note).toBe("routr is up to date on the beta channel");
});

test("update_channel defaults to stable, and an unknown value is reported and read as stable", () => {
  const dir = scratch("channel");
  let n = 0; // plain file names: Windows refuses the quotes a JSON-encoded name would hold
  const at = (v) => { const f = join(dir, `config-${n++}.json`); writeFileSync(f, JSON.stringify(v === undefined ? {} : { update_channel: v })); return loadConfig(f); };
  expect(at(undefined).config.update_channel).toBe("stable");
  expect(at(undefined).notes).toEqual([]);
  expect(at("beta").config.update_channel).toBe("beta");
  const bad = at("nightly");
  expect(bad.config.update_channel).toBe("stable");
  expect(bad.notes).toEqual(['update_channel: "nightly" is not one of stable, beta, using stable: routr setup --channel stable|beta']);
  expect(loadConfig("/nonexistent/config.json").config.update_channel).toBe("stable");
});

// Doctor says an update is waiting from what the daily job saw, never by asking GitHub itself (AGENTS.md: a command
// makes no network call for the updater). The job's record and doctor's reading of it, with a fake cache.
test("the daily job records the newest release it saw and on which channel, and a placeholder version is not kept", async () => {
  const { updateRecord } = await import("../../src/setup/update.ts");
  const at = "2026-10-05T00:00:00.000Z";
  expect(updateRecord({ ok: false, updated: false, latest: "0.6.0", note: "Nothing was changed.", error: "checksum mismatch" }, "beta", at))
    .toEqual({ at, ok: false, updated: false, note: "Nothing was changed.", error: "checksum mismatch", latest: "0.6.0", channel: "beta" });
  expect(updateRecord({ ok: true, updated: true, latest: "(from ROUTR_DOWNLOAD_BASE)" }, undefined, at)).toMatchObject({ latest: null, channel: "stable", error: null });
});

test("the background job writes that record to update.log, with a fake update and no network", async () => {
  const { backgroundUpdate, UPDATE_LOG } = await import("../../src/setup/update.ts");
  const { UPDATE_STAMP } = await import("../../src/platform/state-files.ts");
  const before = process.env.ROUTR_NO_UPDATE;
  delete process.env.ROUTR_NO_UPDATE;
  const asked = [];
  try {
    await backgroundUpdate({ run: async (o) => { asked.push(o); return { ok: true, updated: false, latest: "0.7.0", note: "0.7.0 is available" }; } });
    expect(asked).toEqual([{ channel: "stable" }]);
    expect(JSON.parse(readFileSync(UPDATE_LOG(), "utf8"))).toMatchObject({ ok: true, updated: false, latest: "0.7.0", channel: "stable", error: null });
  } finally {
    process.env.ROUTR_NO_UPDATE = before;
    rmSync(UPDATE_LOG(), { force: true }); rmSync(UPDATE_STAMP(), { force: true }); // other tests see no check
  }
});

test("doctor offers a release the daily job saw only on the user's channel, newer than this binary, with its age", async () => {
  const { autoUpdateStatus } = await import("../../src/setup/update.ts");
  const dir = scratch("update-log"), log = join(dir, "update.log"), stamp = join(dir, "update-check");
  const now = Date.parse("2026-10-05T12:00:00.000Z");
  const seen = (latest, channel, at = "2026-10-05T09:00:00.000Z") => writeFileSync(log, JSON.stringify({ at, ok: true, updated: false, note: "", error: null, latest, channel }) + "\n");
  const status = (config = {}, over = {}) => autoUpdateStatus({ update_channel: "stable", ...config }, { isStandalone: () => true, env: {}, now, current: "0.5.0", log, stamp, ...over });
  seen("0.6.0", "stable");
  expect(status()).toMatchObject({ on: true, why_off: null, available: { version: "0.6.0", seen_hours_ago: 3 } });
  expect(status().check_by_hand).toBeUndefined();
  expect(status({ update_channel: "beta" }).available).toBeNull();   // seen for another channel: says nothing about this one
  seen("0.6.0-beta.1", "beta");
  expect(status({ update_channel: "beta" }).available).toEqual({ version: "0.6.0-beta.1", seen_hours_ago: 3 });
  expect(status().available).toBeNull();
  seen(["0.6.0"], "stable");
  expect(status().available).toBeNull();
  seen("0.5.0", "stable");
  expect(status().available).toBeNull();                              // the same version: nothing waiting
  seen("0.4.9", "stable");
  expect(status().available).toBeNull();                              // older: never offered
  seen("0.6.0", undefined);
  expect(status().available).toBeNull();                              // a record from before the channel was kept
  rmSync(log);
  expect(status()).toMatchObject({ on: true, last: null, available: null, checked_hours_ago: null }); // no cache at all
  // Updates off: the record is no longer refreshed, so nothing is offered; doctor names the reason and the way to look.
  seen("0.6.0", "stable");
  expect(status({ auto_update: false })).toMatchObject({ on: false, why_off: "auto_update is false in your config", available: null, check_by_hand: "routr update --check" });
  expect(status({}, { env: { ROUTR_NO_UPDATE: "1" } })).toMatchObject({ on: false, why_off: "ROUTR_NO_UPDATE is set", available: null, check_by_hand: "routr update --check" });
  expect(status({}, { isStandalone: () => false })).toMatchObject({ on: false, why_off: "running from source", available: null, check_by_hand: "routr update --check" });
});

test("doctor shows the waiting release with its age, and with updates off the command that looks by hand", async () => {
  const { nextSteps, render } = await import("../../src/setup/doctor.mjs");
  const r = { runtime: "routr 0.5.0 (standalone binary)", herdr: { path: "/bin/herdr", inside_session: true, skill: true }, skill: [], harnesses: {},
    decision: [{ works: true, model: "jev", ms: 300 }], config: { path: "/c.json", exists: true, subscriptions: [], off: [], problems: [], notes: [] },
    auto_update: { on: true, channel: "stable", checked_hours_ago: 3, last: null }, update_available: "0.6.0", update_seen_hours_ago: 3, next_steps: [] };
  expect(render(r)).toContain("routr 0.5.0 (standalone binary) · 0.6.0 is available, seen 3 h ago: run `routr update`");
  expect(nextSteps(r)).toContain("Update to 0.6.0: routr update");
  const off = { ...r, update_available: undefined, update_seen_hours_ago: undefined, auto_update: { on: false, channel: "stable", why_off: "ROUTR_NO_UPDATE is set", check_by_hand: "routr update --check" } };
  expect(render(off)).toContain("automatic updates off: ROUTR_NO_UPDATE is set · stable channel · `routr update --check` looks for a newer release");
  expect(render(off)).not.toContain("is available");
});

test("doctor's inspection makes no network call for updates: fetch is never called, with automatic updates on", async () => {
  const { inspect } = await import("../../src/setup/doctor.mjs");
  const before = { fetch: globalThis.fetch, PATH: process.env.PATH, NO: process.env.ROUTR_NO_UPDATE, KEY: process.env.TYPESAFE_API_KEY };
  const calls = [];
  globalThis.fetch = async (u) => { calls.push(String(u)); throw new Error("no network in this test"); };
  process.env.PATH = scratch("empty-path"); // no harness is found, so none is started
  delete process.env.ROUTR_NO_UPDATE; delete process.env.TYPESAFE_API_KEY; // no key: the key's test call is not made either
  try {
    const r = await inspect({ configPath: join(scratch("doctor-cfg"), "config.json"), quiet: true });
    expect(calls).toEqual([]); // before, doctor asked GitHub for the latest release on every run
    expect(r.decision[0]).toMatchObject({ found: false, works: false });
    expect(r.update_available).toBeUndefined();
    expect(r.next_steps.length).toBeGreaterThan(0);
  } finally {
    globalThis.fetch = before.fetch; process.env.PATH = before.PATH; process.env.ROUTR_NO_UPDATE = before.NO;
    if (before.KEY === undefined) delete process.env.TYPESAFE_API_KEY; else process.env.TYPESAFE_API_KEY = before.KEY;
  }
});

// On every platform, Windows included: there the kill is TerminateProcess, whatever the signal.
test("a binary that ignores SIGTERM is still ended at the limit: the updater's starts kill, not ask", () => {
  const began = performance.now();
  const r = startSync(process.execPath, ["-e", "process.on('SIGTERM', () => {}); setTimeout(() => {}, 20000)"], { encoding: "utf8", timeout: 300, killSignal: "SIGKILL" });
  expect(performance.now() - began).toBeLessThan(5000);
  expect(r.signal).toBe("SIGKILL");
});
