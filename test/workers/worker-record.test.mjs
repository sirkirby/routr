import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { newRecord, recordStore } from "../../src/workers/worker-record.ts";
import { leftovers } from "../../src/setup/uninstall.ts";
import { STATE_DIR } from "../../src/platform/state-files.ts";
import { scratch } from "../helpers.mjs";

const common = { name: "w1", kind: "claude", model: "m", cwd: "/work" };
const stored = (root, record) => { const store = recordStore(root), dir = store.runDir(record.name); mkdirSync(dir, { recursive: true }); store.write(dir, record); return store; };

test("uninstall reads records through the store: a run folder of routr's is a worker, anything else is not routr's", () => {
  const home = scratch("record-uninstall"), root = STATE_DIR(home);
  stored(root, newRecord({ ...common, name: "a1" }, { backend: "headless" }));
  stored(root, newRecord({ ...common, name: "b2" }, { backend: "terminal", terminal_name: "b2", config: {} }));
  const store = recordStore(root);
  mkdirSync(store.runDir("c3")); writeFileSync(join(store.runDir("c3"), "worker.json"), JSON.stringify({ format: 2, name: "c3" }));
  mkdirSync(store.runDir("d4")); writeFileSync(join(store.runDir("d4"), "worker.json"), "{");
  mkdirSync(store.runDir("e5"));
  writeFileSync(join(store.dir, "a1.lock"), "");
  const found = leftovers(home);
  expect(found.workers).toEqual(["a1", "b2"]);
  expect(found.unknown).toEqual(["c3", "d4", "e5"].map((n) => store.runDir(n)));
});
