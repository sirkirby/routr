// Scan the working tree independently of tsconfig so an excluded or untracked module cannot silently lose checking.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";

export function inspect(path, text, included) {
  if (!/\.[cm]?[jt]sx?$/i.test(path)) return null;
  if (!path.endsWith(".ts")) return { issues: ["use strict TypeScript (.ts) under src"] };
  const issues = [];
  if (!included.has(resolve(path))) issues.push("include in the TypeScript project");
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest);
  if (file.checkJsDirective?.enabled === false) issues.push("remove @ts-nocheck");
  for (const directive of file.commentDirectives ?? []) {
    const comment = text.slice(directive.range.pos, directive.range.end);
    if (directive.type !== ts.CommentDirectiveType.ExpectError || !/@ts-expect-error\b[ :\t]+\S+\s+\S+/i.test(comment)) issues.push("use @ts-expect-error with a reason on the same line");
  }
  return { kind: file.isDeclarationFile ? "declarations" : "modules", issues };
}

export function strictProject(options) {
  const { strict, allowJs, noCheck, noEmit } = options;
  // Individual strict flags override the umbrella option, including through an extended config.
  return strict && !allowJs && !noCheck && noEmit &&
    ts.optionDeclarations.every(({ strictFlag, name }) => !strictFlag || options[name] !== false);
}

if (import.meta.main) {
  const project = ts.getParsedCommandLineOfConfigFile(resolve("tsconfig.json"), {}, {
    ...ts.sys, onUnRecoverableConfigFileDiagnostic(d) { throw new Error(ts.flattenDiagnosticMessageText(d.messageText, "\n")); },
  });
  if (project.errors.length) throw new Error(ts.flattenDiagnosticMessageText(project.errors[0].messageText, "\n"));
  if (!strictProject(project.options)) throw new Error("Keep strict TypeScript checking without JavaScript or emitted files");
  const included = new Set(project.fileNames.map((name) => resolve(name)));
  const counts = {};
  for (const name of readdirSync("src", { recursive: true, withFileTypes: true })) {
    if (name.isDirectory()) continue;
    if (!name.isFile()) throw new Error("Expected a regular source file: " + name.name);
    const path = resolve(name.parentPath, name.name);
    const result = inspect(path, readFileSync(path, "utf8"), included);
    if (!result) continue;
    const row = counts[name.parentPath] ??= { modules: 0, declarations: 0 };
    if (result.kind) row[result.kind]++;
    for (const issue of result.issues) { console.error(path, issue); process.exitCode = 1; }
  }
  console.table(counts);
}
