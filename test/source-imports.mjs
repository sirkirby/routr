// Use the same parser for startup and dependency checks. Text imports embed assets without executing them.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const scanner = new Bun.Transpiler({ loader: "ts" });
export const sourceImports = (source) => scanner.scanImports(source.replace(/^#!.*/, ""));
export const isAsset = (path) => /\.(md|html|yaml)$/.test(path);

export function staticReach(start, read = (file) => readFileSync(file, "utf8")) {
  const files = new Set(), builtins = new Set();
  function visit(file) {
    if (files.has(file)) return;
    files.add(file);
    for (const { kind, path } of sourceImports(read(file))) {
      if (kind === "dynamic-import" || isAsset(path)) continue;
      if (path.startsWith("node:")) builtins.add(path);
      else visit(resolve(dirname(file), path));
    }
  }
  visit(start);
  return { files, builtins };
}
