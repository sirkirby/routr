import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve, relative } from "node:path";

const root = join(import.meta.dir, "../src");
const files = readdirSync(root, { recursive: true }).filter((f) => /\.[cm]?[jt]s$/.test(f));
const scanner = new Bun.Transpiler({ loader: "ts" });
const imports = (source) => scanner.scanImports(source.replace(/^#!.*/, "")).filter((i) => i.kind !== "dynamic-import").map((i) => i.path);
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

test("static imports and re-exports stay acyclic, including uncalled commands", () => {
  const graph = new Map();
  for (const file of files) {
    const source = readFileSync(join(root, file), "utf8"), deps = [];
    for (const spec of imports(source)) {
      if (spec.startsWith("node:") || /\.(md|html|yaml)$/.test(spec)) continue;
      const target = relative(root, resolve(root, dirname(file), spec));
      expect(files.includes(target), file + " imports " + spec).toBe(true);
      deps.push(target);
    }
    graph.set(file, deps);
  }
  checkGraph(graph);
});

test("the graph follows re-exports and side effects, excluding deferred loads and erased types", () => {
  expect(imports('import "./a.mjs"; export * from "./b.ts"; import type { C } from "./c.ts"; import("./d.mjs");'))
    .toEqual(["./a.mjs", "./b.ts"]);
  expect(() => checkGraph(new Map([["a", ["b"]], ["b", ["a"]]]))).toThrow("a -> b -> a");
});
