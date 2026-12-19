import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve, relative } from "node:path";

const root = join(import.meta.dir, "../src");
const files = readdirSync(root, { recursive: true }).filter((f) => /\.[cm]?[jt]s$/.test(f));
const scanner = new Bun.Transpiler({ loader: "ts" });
const imports = (source) => scanner.scanImports(source.replace(/^#!.*/, ""));
function checkGraph(graph) {
  const done = new Set(), path = [];
  function visit(file) {
    if (done.has(file)) return;
    if (path.includes(file)) throw new Error(path.slice(path.indexOf(file)).concat(file).join(" -> "));
    path.push(file);
    for (const dependency of graph.get(file)) visit(dependency);
    path.pop();
    done.add(file);
  }
  for (const file of graph.keys()) visit(file);
}

test("only the entrypoint sits at the source root and no module goes back into lib", () => {
  const paths = files.map((file) => file.replaceAll("\\", "/"));
  expect(paths.filter((file) => !file.includes("/") || file.startsWith("lib/"))).toEqual(["routr.mjs"]);
});

test("all literal source imports resolve and static imports and re-exports stay acyclic", () => {
  const graph = new Map();
  for (const file of files) {
    const source = readFileSync(join(root, file), "utf8"), deps = [];
    for (const { path: spec, kind } of imports(source)) {
      if (spec.startsWith("node:") || /\.(md|html|yaml)$/.test(spec)) continue;
      const target = relative(root, resolve(root, dirname(file), spec));
      expect(files.includes(target), file + " imports " + spec).toBe(true);
      // The dispatcher loads implementations on demand. A deferred edge can point back to the
      // command table (for example, setup reads its flag definitions).
      if (kind !== "dynamic-import") deps.push(target);
    }
    graph.set(file, deps);
  }
  checkGraph(graph);
});

test("the scanner distinguishes deferred loads from re-exports and side effects and ignores erased types", () => {
  expect(imports('import "./a.mjs"; export * from "./b.ts"; import type { C } from "./c.ts"; import("./d.mjs");'))
    .toEqual([{ path: "./a.mjs", kind: "import-statement" }, { path: "./b.ts", kind: "import-statement" },
      { path: "./d.mjs", kind: "dynamic-import" }]);
  expect(() => checkGraph(new Map([["a", ["b"]], ["b", ["a"]]]))).toThrow("a -> b -> a");
});
