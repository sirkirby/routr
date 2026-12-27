import { checkTeamAccess } from "../../src/teams/store.ts";
import { expect } from "bun:test";
import { chmodSync, linkSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { projectStore } from "../../src/teams/store.ts";
import { test, alpha, beta, fixture, lead, spec, worker } from "./fixture.mjs";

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

test("reservation precedes first hook and survives uncertain submission without promotion or name reuse", () => {
  const { api, open, reserve, confirm } = fixture(), a = spec("writer", "a"), w = worker(a);
  const owner = api.join(alpha).participant;
  api.join(beta);
  const id = reserve(alpha, a);
  expect(() => api.reserve(alpha, a)).toThrow();
  expect(reserve(alpha, a)).toBe(id);
  expect(api.join(w)).toEqual({ participant: id, state: "pending" });
  expect(() => api.join({ ...lead(w.session), harness: w.harness })).toThrow();
  expect(() => api.join({ ...w, run: "b".repeat(32) })).toThrow();
  expect(() => api.reserve(beta, a)).toThrow();
  expect(() => api.launch(beta, a.run, "accepted")).toThrow();
  api.launch(alpha, a.run, "blocked");
  expect(() => api.roster(w)).toThrow();
  api.launch(alpha, a.run, "uncertain");
  expect(() => open().launch(alpha, a.run, "accepted")).toThrow();
  expect(() => api.reserve(alpha, spec("writer", "c"))).toThrow();
  expect(open().join(w).state).toBe("pending");
  confirm(alpha, a);
  api.launch(alpha, a.run, "accepted", true);
  expect(api.roster(w).map((m) => m.participant)).toEqual([owner, id]);
  expect(api.roster(beta).map((m) => m.role)).toEqual(["lead", "lead"]);
  expect(() => api.reserve(w, spec("nested", "c"))).toThrow();
  api.leave(alpha);
  expect(() => api.roster(w)).toThrow();
});

test("a confirmed refusal leaves a tombstone for a delayed hook and frees just the name", () => {
  const { api, start, reserve } = fixture(), a = spec("reader", "a"), b = spec("reader", "b");
  api.join(alpha);
  const id = reserve(alpha, a);
  api.launch(alpha, a.run, "refused");
  expect(start(alpha, b)).not.toBe(id);
  expect(() => api.join(worker(a))).toThrow();
  expect(() => api.join({ ...lead(a.session), harness: a.harness })).toThrow();
  expect(() => api.launch(alpha, a.run, "accepted", true)).toThrow();
  expect(api.roster(alpha)[1].run).toBe(b.run);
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

test("two verified replacements of one lost instance cannot both win", async () => {
  const { api, cwd, home, clock } = fixture(), joined = api.join(alpha);
  const script = `import { team } from ${JSON.stringify(new URL("../../src/teams/team.ts", import.meta.url).href)};
    const api = team(process.cwd(), { clock: () => ${clock()} });
    const who = { ...${JSON.stringify(alpha)}, instance: process.argv.at(-1) };
    for (let tries = 0; tries < 20; tries++) {
      try { console.log(api.join(who, ${JSON.stringify(alpha.instance)}).participant); break; }
      catch (e) { if (e.message !== "busy") { console.log("denied"); break; } await Bun.sleep(10); }
    }`;
  const attempts = ["first", "second"].map(async (key) => {
    const child = Bun.spawn([process.execPath, "--no-env-file", "-e", script, key], {
      cwd, env: { HOME: home, PATH: process.env.PATH, USERPROFILE: home, ROUTR_HOME: home }, stdout: "pipe", stderr: "inherit",
    });
    const output = (await new Response(child.stdout).text()).trim();
    expect(await child.exited).toBe(0);
    return output;
  });
  expect((await Promise.all(attempts)).sort()).toEqual(["denied", joined.participant].sort());
  expect(() => api.roster(alpha)).toThrow();
});

test("an instance cannot name itself as its predecessor to resolve conflicting claims", () => {
  const { api, file, start } = fixture();
  api.join(alpha);
  api.join(beta);
  const work = spec("reader", "d");
  start(alpha, work);
  for (const original of [worker(work), alpha]) {
    const replacement = { ...original, instance: "successor" };
    expect(api.join(replacement)).toEqual({ state: "conflict" });
    const before = readFileSync(file, "utf8");
    expect(() => api.join(original, original.instance)).toThrow();
    expect(readFileSync(file, "utf8")).toBe(before);
    expect(() => api.inbox(original)).toThrow();
    const resumed = api.join(replacement, original.instance);
    expect(resumed.state).toBe("joined");
    expect(api.join(replacement)).toEqual(resumed);
    expect(() => api.join(original)).toThrow();
  }
});

test("a duplicate start or resume cannot move presence backwards after a clock change", () => {
  const { api, file, advance } = fixture();
  const joined = api.join(alpha);
  const next = { ...alpha, instance: "new" };
  const before = readFileSync(file, "utf8");
  advance(-1);
  expect(() => api.join(alpha)).toThrow();
  expect(() => api.join(next, alpha.instance)).toThrow();
  expect(readFileSync(file, "utf8")).toBe(before);
  advance(1);
  expect(api.join(next, alpha.instance)).toEqual(joined);
});

test("a verified replacement retires the old accepted name but never an unresolved launch", () => {
  const { api, start, reserve } = fixture(), first = spec("writer", "a"), next = spec("writer", "b");
  api.join(alpha);
  api.join(beta);
  start(alpha, first);
  start(beta, next);
  expect(api.roster(alpha).some(m => m.run === first.run)).toBe(false);
  expect(() => api.join(worker(first))).toThrow();
  expect(api.roster(worker(next)).map(m => m.role)).toEqual(["lead", "worker"]);
  const waiting = spec("reader", "c");
  reserve(alpha, waiting);
  api.launch(alpha, waiting.run, "uncertain");
  expect(() => reserve(beta, spec("reader", "d"))).toThrow();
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

test("an open team can observe a linked worker without running Git under the project guard", async () => {
  const { api, start, home, peer } = fixture(), s = spec("review", "7");
  api.join(alpha);
  const id = start(alpha, s);
  const old = process.env.PATH;
  try {
    process.env.PATH = home;
    expect(api.roster(alpha).some(m => m.participant === id)).toBe(true);
    expect((await api.wait(alpha)).workers[0].state).toBe("working");
    renameSync(join(peer, ".git"), join(peer, "moved"));
    expect((await api.wait(alpha)).workers[0].state).toBe("stale");
  } finally { process.env.PATH = old; }
});

test("a redirected worktree during an edit cannot publish a change", () => {
  const { peer, file, clock } = fixture();
  const project = projectStore(peer, clock);
  expect(() => project.edit((s) => {
    s.prunedThrough = 10;
    writeFileSync(join(peer, ".git"), "gitdir: invalid\n");
  })).toThrow();
  expect(statSync(file, { throwIfNoEntry: false })).toBeUndefined();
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
});
