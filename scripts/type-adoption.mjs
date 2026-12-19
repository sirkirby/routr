// Run after installing development dependencies. Compare the tree under test with its base, including moves.
import { execFileSync } from "node:child_process";
import ts from "typescript";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
const source = (path) => /^src\/.*\.[cm]?[jt]sx?$/i.test(path);
const reason = /\S+\s+\S+/;
export function inspect(path, text) {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest);
  const typed = path.endsWith(".ts"), checked = typed || file.checkJsDirective?.enabled === true;
  const issues = [];
  if (!typed && !path.endsWith(".mjs")) issues.push("use .ts or .mjs");
  if (file.checkJsDirective?.enabled === false) issues.push("remove @ts-nocheck");
  for (const directive of file.commentDirectives ?? []) {
    const comment = text.slice(directive.range.pos, directive.range.end);
    const why = /@ts-(?:ignore|expect-error)\b[ :\t]+(.*)/i.exec(comment)?.[1];
    if (!why || !reason.test(why)) issues.push("explain the type suppression on its line");
  }
  return { typed, checked, issues, exception: /^\/\/ JavaScript because \S+[^\n]*[ \t]+\S+/m.test(text.slice(0, file.statements[0]?.getStart(file))) };
}

export function problems(before, after) {
  const issues = [...after.issues];
  if (before?.typed && !after.typed) issues.push("keep TypeScript");
  else if (before?.checked && !after.checked) issues.push("restore @ts-check or convert to TypeScript");
  if (!before && !after.typed && !(after.checked && after.exception)) issues.push("new modules use TypeScript or explain checked JavaScript");
  return issues;
}

if (import.meta.main) {
  const base = process.argv[2] ?? "origin/main";
  const parent = git("merge-base", base, "HEAD").trim();
  const changes = git("diff", "-M", "--name-status", "-z", parent, "HEAD", "--", "src").split("\0");
  const old = new Map();
  for (let i = 0; changes[i];) {
    const status = changes[i++], from = changes[i++], to = status.startsWith("R") ? changes[i++] : from;
    if (status !== "D") old.set(to, status === "A" || !source(from) ? null : from);
  }
  const counts = {};
  for (const path of git("ls-tree", "-r", "--name-only", "-z", "HEAD", "src").split("\0").filter(source)) {
    const after = inspect(path, git("show", "HEAD:" + path));
    const row = counts[path.split("/").slice(0, -1).join("/")] ??= { TypeScript: 0, checkedJS: 0, uncheckedJS: 0 };
    row[after.typed ? "TypeScript" : after.checked ? "checkedJS" : "uncheckedJS"]++;
    if (!old.has(path)) continue;
    const from = old.get(path);
    const before = from && inspect(from, git("show", parent + ":" + from));
    for (const issue of problems(before, after)) { console.error(path, issue); process.exitCode = 1; }
  }
  console.table(counts);
}
