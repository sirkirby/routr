// state-files.ts: routr's own files, written whole and read back checked, and the locks that keep two routr processes
// from one job
import { expect, test } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as files from "../../src/platform/state-files.ts";
import { cliEnv, scratch } from "../helpers.mjs";

test("stale takeovers need no hard links and preserve the winning owner's file", async () => {
  const file = join(scratch("lock-without-links"), "job.lock");
  const p = Bun.spawn([process.execPath, join(import.meta.dir, "../fixtures/lock-no-links.mjs"), file], { stdout: "pipe", stderr: "pipe" });
  expect(await p.exited).toBe(0);
  // Links are tried, refused, and the exclusive open used instead.
  const r = JSON.parse(await new Response(p.stdout).text());
  expect(r).toMatchObject({ winners: 1, owned: true }); expect(r.links).toBeGreaterThan(0);
});

test("a failed initial lock write removes only its own incomplete lock and allows a retry", () => {
  const file = join(scratch("lock-write-failure"), "uninstall.lock");
  const write = () => { throw Object.assign(new Error("disk full"), { code: "ENOSPC" }); };
  expect(files.takeLock(file, () => false, { write })).toBe(false);
  expect(existsSync(file)).toBe(false);
  expect(files.takeLock(file, () => false)).toBe(true);
  const before = readFileSync(file, "utf8");
  expect(files.takeLock(file, () => false, { write })).toBe(false);
  expect(readFileSync(file, "utf8")).toBe(before);
});

test("a guard whose owner crashed is reclaimed at once, and the lock behind it taken over", () => {
  const dir = scratch("crashed-guard"), file = join(dir, "job.lock"), guard = `${file}.takeover`;
  writeFileSync(file, "999999999"); writeFileSync(guard, JSON.stringify({ pid: 999999999, token: "crashed" }));
  expect(files.takeLock(file, files.lockIsStale)).toBe(true);
  expect(files.lockOwned(file)).toBe(true); expect(readdirSync(dir)).toEqual(["job.lock"]);
  // An owner that is alive keeps its guard, however old it is.
  files.releaseFileLock(file); writeFileSync(file, "999999999"); writeFileSync(guard, JSON.stringify({ pid: process.pid, token: "paused" }));
  utimesSync(guard, new Date(Date.now() - 3600_000), new Date(Date.now() - 3600_000));
  expect(files.takeLock(file, files.lockIsStale)).toBe(false);
  expect(files.takeLock(file, files.lockIsStale, { alive: (pid) => pid !== process.pid })).toBe(true);
});

test("a moved lock with an unexpected generation is kept, never deleted as stale", () => {
  const dir = scratch("unexpected-lock"), file = join(dir, "job.lock"); writeFileSync(file, "999999999");
  expect(files.takeLock(file, () => true, { rename: (from, to) => { writeFileSync(from, "replacement"); renameSync(from, to); } })).toBe(false);
  const aside = readdirSync(dir).find((n) => n.startsWith("job.lock.stale."));
  expect(aside).toBeDefined(); expect(readFileSync(join(dir, aside), "utf8")).toBe("replacement");
});

test("a worker cleanup that loses its lock during checks keeps the worker and the replacement lock", async () => {
  const home = scratch("worker-lost-lock");
  const p = Bun.spawn([process.execPath, join(import.meta.dir, "../fixtures/worker-lost-lock.mjs")], { env: cliEnv(home), stdout: "pipe", stderr: "pipe" });
  expect(await p.exited).toBe(0);
  expect(JSON.parse(await new Response(p.stdout).text())).toEqual({ stopped: true, kept: true, owner: "replacement" });
});

test("real processes racing over the same observed stale lock elect one owner", async () => {
  const dir = scratch("stale-lock-processes"), file = join(dir, "job.lock"); writeFileSync(file, "999999999");
  const children = Array.from({ length: 2 }, () => Bun.spawn([process.execPath, join(import.meta.dir, "../fixtures/lock-taker.mjs"), file, dir], { env: cliEnv(dir), stdout: "pipe", stderr: "pipe" }));
  try {
    const until = Date.now() + 10_000;
    while (readdirSync(dir).filter((n) => n.startsWith("ready-")).length < 2) {
      if (Date.now() > until) throw new Error("lock test start timed out");
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    writeFileSync(join(dir, "go"), "go");
    while (readdirSync(dir).filter((n) => n.startsWith("result-")).length < 2) {
      if (Date.now() > until) throw new Error("lock test result timed out");
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    writeFileSync(join(dir, "finish"), "finish");
    const answers = await Promise.all(children.map(async (p) => { expect(await p.exited).toBe(0); return JSON.parse(await new Response(p.stdout).text()); }));
    expect(answers.filter((r) => r.won)).toHaveLength(1);
    expect(JSON.parse(readFileSync(file, "utf8")).token).toBe(answers.find((r) => r.won).token);
  } finally { for (const p of children) p.kill(); }
}, 20_000);

test.skipIf(process.platform === "win32")("writeJsonAtomic userFile writes through the person's link, keeps it, and keeps the file's mode", () => {
  const dir = scratch("user-file"), real = join(dir, "dotfiles-settings.json"), link = join(dir, "settings.json");
  writeFileSync(real, "{}"); chmodSync(real, 0o600); symlinkSync(real, link);
  files.writeJsonAtomic(link, { a: 1 }, { indent: 2, preserveOnError: true, userFile: true });
  expect(lstatSync(link).isSymbolicLink()).toBe(true);
  expect(JSON.parse(readFileSync(real, "utf8"))).toEqual({ a: 1 });
  expect(statSync(real).mode & 0o777).toBe(0o600);
  expect(readdirSync(dir).sort()).toEqual(["dotfiles-settings.json", "settings.json"]); // no temporary file left
});

test.skipIf(process.platform === "win32")("writeJsonAtomic userFile keeps a link to a file not made yet, and a group-writable mode the umask would narrow", () => {
  const dir = scratch("user-file-edge"), target = join(dir, "dotfiles", "config.json"), link = join(dir, "config.json");
  mkdirSync(join(dir, "dotfiles")); symlinkSync("dotfiles/config.json", link); // relative, and dangling
  files.writeJsonAtomic(link, { a: 1 }, { userFile: true, preserveOnError: true });
  expect(lstatSync(link).isSymbolicLink()).toBe(true); expect(JSON.parse(readFileSync(target, "utf8"))).toEqual({ a: 1 });
  chmodSync(target, 0o660);
  const was = process.umask(0o022);
  try { files.writeJsonAtomic(link, { a: 2 }, { userFile: true, preserveOnError: true }); } finally { process.umask(was); }
  expect(statSync(target).mode & 0o777).toBe(0o660);
});

test.skipIf(process.platform === "win32")("writeJsonAtomic userFile takes a link's .. where its folder really is, and refuses a loop of links", () => {
  const dir = scratch("user-file-links");
  mkdirSync(join(dir, "physical", "nested"), { recursive: true }); symlinkSync("physical/nested", join(dir, "alias"));
  writeFileSync(join(dir, "physical", "target.json"), "{}"); writeFileSync(join(dir, "target.json"), JSON.stringify({ owner: "unrelated" }));
  symlinkSync("../target.json", join(dir, "physical", "nested", "settings.json"));
  files.writeJsonAtomic(join(dir, "alias", "settings.json"), { a: 1 }, { userFile: true, preserveOnError: true });
  expect(JSON.parse(readFileSync(join(dir, "physical", "target.json"), "utf8"))).toEqual({ a: 1 });
  expect(JSON.parse(readFileSync(join(dir, "target.json"), "utf8"))).toEqual({ owner: "unrelated" });
  symlinkSync("b.json", join(dir, "a.json")); symlinkSync("a.json", join(dir, "b.json"));
  expect(() => files.writeJsonAtomic(join(dir, "a.json"), { a: 1 }, { userFile: true })).toThrow("too many links");
  expect(lstatSync(join(dir, "a.json")).isSymbolicLink()).toBe(true);
});
