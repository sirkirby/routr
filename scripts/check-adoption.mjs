// The regular suite runs before dependencies are installed. Exercise the compiler API in the adoption job.
import assert from "node:assert/strict";
import { inspect, problems } from "./type-adoption.mjs";
const js = (header) => inspect("src/example.mjs", header + "\nexport const x = 1;");
const typed = inspect("src/example.ts", "export const x = 1;");
const checked = js("// @ts-check");
assert.deepEqual(problems(null, typed), []);
assert.deepEqual(problems(js(""), js("")), []); // unchanged JavaScript or a detected move
assert.ok(problems(null, js("")).length);
assert.ok(problems(null, checked).length);
assert.deepEqual(problems(null, js("#!/usr/bin/env bun\n// @ts-check\n// JavaScript because Node runs this directly")), []);
assert.ok(problems(checked, js("")).length);
assert.ok(problems(typed, checked).length);
assert.ok(problems(null, inspect("src/a.ts", "// @ts-nocheck\nexport {}")).length);
assert.ok(problems(null, inspect("src/a.ts", "// @ts-ignore\nexport {}")).length);
assert.deepEqual(problems(null, inspect("src/a.ts", "// @ts-expect-error deliberately invalid input\nexport {}")), []);
