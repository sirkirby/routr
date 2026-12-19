// The behavioral suite runs before dependencies are installed. Exercise the compiler API in the adoption job.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { inspect, strictProject } from "./type-adoption.mjs";

const check = (extension, header = "", path = "src/domain/example." + extension) =>
  inspect(path, header + "\nexport const x = 1;", new Set([resolve(path)]));
assert.deepEqual(check("ts"), { kind: "modules", issues: [] });
assert.equal(check("d.ts").kind, "declarations");
assert.equal(check("html"), null);
assert.ok(inspect("src/missing.ts", "", new Set()).issues.length);
for (const extension of ["mjs", "cjs", "js", "jsx", "mts", "cts", "tsx", "JS", "TS"]) {
  assert.ok(check(extension, "// @ts-check\n// JavaScript because Node runs this directly").issues.length, extension);
}
for (const header of ["// @ts-nocheck", "// @ts-ignore deliberate workaround", "// @ts-ignore @ts-expect-error bypass attempt", "// @ts-expect-error"]) {
  assert.ok(check("ts", header).issues.length, header);
}
assert.deepEqual(check("ts", "// @ts-expect-error deliberately invalid input").issues, []);

const options = { strict: true, noEmit: true };
assert.ok(strictProject(options));
for (const override of [{ noImplicitAny: false }, { strictNullChecks: false }, { useUnknownInCatchVariables: false },
  { allowJs: true }, { noCheck: true }, { strict: false }, { noEmit: false }]) {
  assert.ok(!strictProject({ ...options, ...override }), JSON.stringify(override));
}
