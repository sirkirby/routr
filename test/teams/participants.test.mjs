import { checkTeamAccess } from "../../src/teams/store.ts";
import { expect } from "bun:test";
import { chmodSync, linkSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { projectStore } from "../../src/teams/store.ts";
import { test, alpha, beta, fixture, lead } from "./fixture.mjs";

test("a planning lead joins immediately across worktrees, with only its shareable description", () => {
  const { api, peer, open, file, advance } = fixture(), second = open(peer);
  const first = api.join(alpha);
  expect(api.join(alpha)).toEqual(first);
  second.join(beta);
  expect(second.roster(beta)[0].description).toBe("");
  api.describe(alpha, "Check the reader");
  for (const bad of ["a\nb", "a\u2028b", "é".repeat(101)]) expect(() => api.describe(alpha, bad)).toThrow();
  advance(1000);
  const roster = second.roster(beta);
  expect(roster[0]).toMatchObject({ participant: first.participant, presence: "stale", delivery: "inbox", description: "Check the reader" });
  expect(roster[1].presence).toBe("active");
  expect(JSON.stringify(roster)).not.toContain(alpha.session);
  expect(readFileSync(file, "utf8")).not.toContain(alpha.instance);
  if (process.platform !== "win32") {
    expect(statSync(file).mode & 0o077).toBe(0);
    expect(statSync(dirname(file)).mode & 0o077).toBe(0);
  }
  expect(() => api.join({ ...alpha, role: "native" })).toThrow();
  expect(() => api.join({ ...alpha, agent_id: "child" })).toThrow();
});

test("two claimants suspend delivery until a verified resume, a late previous instance cannot retire the new one", () => {
  const { api, open, advance } = fixture(), next = { ...alpha, instance: "new" };
  const joined = api.join(alpha);
  api.join(beta);
  expect(open().join(next)).toEqual({ state: "conflict" });
  expect(api.roster(beta)[0].delivery).toBe("unavailable");
  for (const who of [alpha, next]) expect(() => api.roster(who)).toThrow();
  expect(() => api.join(next, "wrong")).toThrow();
  advance(5000);
  expect(open().join(next, alpha.instance)).toEqual(joined);
  expect(() => api.join(alpha)).toThrow();
  expect(() => api.leave(alpha)).toThrow();
  expect(api.roster(next)[0].presence).toBe("active");
  api.leave(next);
  expect(api.roster(beta)).toHaveLength(1);
  expect(() => open().join(next, next.instance)).toThrow();
  expect(() => open().join(lead("fork"), next.instance)).toThrow();
});

test("replaced Git metadata, foreign files, links and malformed state are preserved and never adopted", () => {
  const { api, file, cwd } = fixture();
  api.join(alpha);
  const original = readFileSync(file, "utf8");
  for (const bad of ["private text", JSON.stringify({ ...JSON.parse(original), format: 2 }), original.replace('"open"', '"other"'), original.repeat(50000)]) {
    writeFileSync(file, bad);
    expect(() => api.join(beta)).toThrow("unavailable");
    expect(readFileSync(file, "utf8") === bad).toBe(true);
  }
  writeFileSync(file, original);
  if (process.platform !== "win32") {
    chmodSync(file, 0o644);
    expect(() => api.join(beta)).toThrow();
    chmodSync(file, 0o600);
  }
  linkSync(file, file + ".other");
  expect(() => api.join(beta)).toThrow();
  expect(readFileSync(file, "utf8")).toBe(original);
  renameSync(cwd, cwd + "-old");
  expect(() => api.roster(alpha)).toThrow();
});

test("unsafe state ancestors are diagnosed without modifying their permissions", () => {
  if (process.platform === "win32") return;
  const { api, open, file } = fixture(), parent = dirname(dirname(file));
  api.join(alpha);
  chmodSync(parent, 0o777);
  expect(() => open()).toThrow("~/.local/state/routr");
  expect(() => api.roster(alpha)).toThrow("~/.local/state/routr");
  expect(statSync(parent).mode & 0o777).toBe(0o777);
  chmodSync(parent, 0o755);
  expect(open().roster(alpha)).toHaveLength(1);
});

test("an open project rejects a nearer checkout and a changed common directory", () => {
  const { peer, clock } = fixture(), sub = join(peer, "nested");
  mkdirSync(sub);
  const project = projectStore(sub, clock);
  project.edit(() => {});
  mkdirSync(join(sub, ".git"));
  expect(() => project.edit(() => {})).toThrow();
  const linked = projectStore(peer, clock);
  const gitdir = resolve(peer, readFileSync(join(peer, ".git"), "utf8").trimEnd().slice("gitdir: ".length));
  writeFileSync(join(gitdir, "commondir"), ".\n");
  expect(() => linked.edit(() => {})).toThrow();
});

test("group permissions never substitute for ownership or private team storage", () => {
  if (process.platform === "win32") return;
  const uid = process.getuid();
  expect(() => checkTeamAccess({ uid: uid + 1, mode: 0o700 }, "~/.local")).toThrow("own ~/.local");
  expect(() => checkTeamAccess({ uid, mode: 0o750 }, "teams", true)).toThrow("private");
  const { api, file } = fixture();
  api.join(alpha);
  chmodSync(dirname(file), 0o755); // the team folder itself, opened to others since
  expect(() => api.join(beta)).toThrow("private");
});
