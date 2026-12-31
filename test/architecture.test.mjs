import { isAsset, sourceImports, staticReach } from "./source-imports.mjs";
import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve, relative } from "node:path";

const root = join(import.meta.dir, "../src");
const files = readdirSync(root, { recursive: true }).filter((f) => /\.[cm]?[jt]s$/.test(f));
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

test("all literal source imports resolve and static imports and re-exports stay acyclic", () => {
  const graph = new Map();
  for (const file of files) {
    const source = readFileSync(join(root, file), "utf8"), deps = [];
    for (const { path: spec, kind } of sourceImports(source)) {
      if (spec.startsWith("node:")) continue;
      const target = relative(root, resolve(root, dirname(file), spec));
      if (isAsset(spec)) {
        expect(statSync(join(root, target), { throwIfNoEntry: false })?.isFile(), file + " embeds " + spec).toBe(true);
        continue;
      }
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
  expect(sourceImports('import "./a.mjs"; export * from "./b.ts"; import type { C } from "./c.ts"; import("./d.mjs");'))
    .toEqual([{ path: "./a.mjs", kind: "import-statement" }, { path: "./b.ts", kind: "import-statement" },
      { path: "./d.mjs", kind: "dynamic-import" }]);
  expect(() => checkGraph(new Map([["a", ["b"]], ["b", ["a"]]]))).toThrow("a -> b -> a");
});

test("startup follows a re-export through a side-effect import but skips lazy code and assets", () => {
  const start = join(root, "start.mjs"), middle = join(root, "middle.ts"), driver = join(root, "driver.mjs");
  const sources = new Map([[start, 'export * from "./middle.ts"; import("./lazy.mjs");'],
    [middle, 'import "./driver.mjs"; import page from "./page.html" with { type: "text" };'],
    [driver, 'import "node:http";']]);
  const result = staticReach(start, (file) => sources.get(file));
  expect([...result.files]).toEqual([start, middle, driver]);
  expect([...result.builtins]).toEqual(["node:http"]);
});

test("making a worktree does not eagerly load worker cleanup", () => {
  const { files } = staticReach(join(root, "platform/worktree.ts"));
  expect(files.has(join(root, "workers/cleanup.ts"))).toBe(false);
});

test("team hooks, a lead's shell and a worker's mail load no holder, launch or channel", () => {
  for (const entry of ["session-event", "claude-session", "codex-session", "leads", "stdio", "shell", "worker-mail", "wait"]) {
    const { files } = staticReach(join(root, "teams", entry + ".ts"));
    for (const path of ["workers/backends/headless.ts", "workers/backends/headless-adapters.ts", "workers/backends/backend-headless.ts",
      "workers/worker-start.ts", "workers/channel.ts", "observability/traces.ts", "ledger/observed.ts"])
      expect(files.has(join(root, path)), entry + " loads " + path).toBe(false);
  }
});
