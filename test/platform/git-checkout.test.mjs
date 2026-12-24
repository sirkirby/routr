import { expect, test } from "bun:test";
import { mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureGit, scratch } from "../helpers.mjs";
import { localProject } from "../../src/platform/git-checkout.ts";

function repository() {
  const base = scratch("checkout"), root = join(base, "my project");
  mkdirSync(root);
  const git = (...args) => fixtureGit(root, ...args);
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "initial");
  return { base, root, git };
}

test("the checkout and linked worktrees share a local project through subfolders and aliases", () => {
  const { base, root, git } = repository(), tree = join(base, "work tree"), alias = join(base, "alias");
  git("worktree", "add", "-q", "-b", "worker", tree);
  mkdirSync(join(tree, "src"));
  symlinkSync(tree, alias, process.platform === "win32" ? "junction" : "dir");
  const id = localProject(root);
  expect(id).toMatch(/^[a-f0-9]{64}$/);
  expect(localProject(join(alias, "src"))).toBe(id);
  git("init", "-q", join(tree, "src"));
  const nested = localProject(join(alias, "src"));
  expect(nested).toBeTruthy();
  expect(nested).not.toBe(id);
});

test("local projects ignore inherited Git paths, identical origins and reuse of a checkout name", () => {
  const { base, root, git } = repository(), other = join(base, "other"), dir = join(root, ".git");
  git("remote", "add", "origin", root);
  git("clone", "-q", "--local", root, other);
  const id = localProject(other);
  expect(id).toBeTruthy();
  expect(id).not.toBe(localProject(root));
  const overrides = { GIT_DIR: dir, GIT_WORK_TREE: root, GIT_COMMON_DIR: dir, GIT_CEILING_DIRECTORIES: base };
  const saved = Object.fromEntries(Object.keys(overrides).map((k) => [k, process.env[k]]));
  try {
    Object.assign(process.env, overrides);
    expect(localProject(other)).toBe(id);
    expect(localProject(base)).toBeNull();
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
  renameSync(other, other + "-old");
  git("clone", "-q", "--local", root, other);
  const next = localProject(other);
  expect(next).toBeTruthy();
  expect(next).not.toBe(id);
});

test("missing, bare, unreadable and redirected checkout metadata give no local project", () => {
  const { base, root, git } = repository(), bare = join(base, "bare"), bad = join(base, "broken");
  git("init", "--bare", "-q", bare);
  expect(localProject(bare)).toBeNull();
  expect(localProject(join(base, "missing"))).toBeNull();
  mkdirSync(bad);
  writeFileSync(join(bad, ".git"), "invalid");
  expect(localProject(bad)).toBeNull();
  const link = join(base, "redirected");
  mkdirSync(link);
  symlinkSync(join(root, ".git"), join(link, ".git"), process.platform === "win32" ? "junction" : "dir");
  expect(localProject(link)).toBeNull();
});

test("the test preload isolates Git writes from the invoking checkout", () => {
  const { root, git } = repository(), dir = join(root, ".git");
  writeFileSync(join(root, "staged"), "fixture");
  git("add", "staged");
  const snapshot = () => ["show-ref", "ls-files --stage", "worktree list --porcelain"].map(command =>
    git(...command.split(" ")));
  const before = snapshot();
  for (const [file, title] of [["platform/git-checkout", "the checkout and linked"], ["teams/participants", "a planning lead"],
    ["observability/traces", "a throwing cleanup trace hook"]]) {
    const child = Bun.spawnSync([process.execPath, "--no-env-file", "test", "test/" + file + ".test.mjs", "-t", title], {
      cwd: join(import.meta.dir, "../.."),
      env: { ...process.env, GIT_DIR: dir, GIT_WORK_TREE: root, GIT_INDEX_FILE: join(dir, "index") },
    });
    expect(snapshot()).toEqual(before);
    expect(child.exitCode).toBe(0);
    expect(child.stderr.toString()).toContain("1 pass");
  }
});

test("fixture Git ignores the caller's XDG global configuration", () => {
  const { base, git } = repository(), previous = process.env.XDG_CONFIG_HOME;
  mkdirSync(join(base, "git"));
  writeFileSync(join(base, "git", "config"), "[routr]\n  source = inherited\n");
  try {
    process.env.XDG_CONFIG_HOME = base;
    expect(git("config", "--default", "isolated", "--get", "routr.source")).toBe("isolated");
  } finally {
    if (previous === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = previous;
  }
});
