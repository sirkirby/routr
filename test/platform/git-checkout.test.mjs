import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureGit, scratch } from "../helpers.mjs";
import { localProject } from "../../src/platform/git-checkout.ts";
import { realPath } from "../../src/platform/state-files.ts";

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
  // A team outlives a restart: its project is named by the Git folder's path, file number and birth time, and by
  // nothing that can change at one. macOS gives a disk another device number when it mounts it again.
  const common = realPath(join(root, ".git")), st = lstatSync(common, { bigint: true });
  expect(id).toBe(createHash("sha256").update(JSON.stringify([common, `${st.ino}:${st.birthtimeNs}`])).digest("hex"));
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
