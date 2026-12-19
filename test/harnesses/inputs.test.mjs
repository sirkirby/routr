import { expect, test } from "bun:test";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { codexList, kiroList, HARNESSES } from "../../src/harnesses/harnesses.ts";
import { signInState } from "../../src/harnesses/signin.ts";
import { scratch } from "../helpers.mjs";

test("Codex model lists keep only string IDs and effort levels in either format", () => {
  const rows = [null, 1, "row", { slug: 2 }, { id: false }, { slug: "hidden", visibility: "hide" }, { id: "other" },
    { slug: "example", supported_reasoning_levels: [null, false, "", 1, { effort: 7 }, "low", { effort: "high" }] }];
  for (const reply of [rows, { models: rows }]) {
    const list = codexList(JSON.stringify(reply));
    expect(list.models).toEqual(["other", "example"]);
    expect(list.efforts("example")).toEqual(["low", "high"]);
    expect(list.efforts("other")).toBeNull();
  }
  expect(codexList('{"models":{}}')).toBeNull();
});

test("Kiro keeps valid IDs from mixed rows and distinguishes an unreadable list", () => {
  const models = [null, false, "row", { model_id: 42 }, { model_id: "first" }, {}, { model_id: "second" }];
  expect(kiroList(JSON.stringify({ models }))).toEqual(["first", "second"]);
  for (const text of ["null", "not JSON", '{"models":"wrong"}']) expect(kiroList(text)).toBeNull();
});

test("invalid sign-in cache entries ask again and valid answers expire at their own deadlines", async () => {
  const file = join(scratch("sign-in-cache"), "status.json");
  let calls = 0;
  const ask = async () => { calls++; return null; };
  const check = (raw, nowSec) => {
    writeFileSync(file, JSON.stringify(raw));
    calls = 0;
    return signInState("codex", HARNESSES.codex, { file, ask, nowSec });
  };
  for (const raw of [null, 5, "invalid", { codex: 1 }, { codex: { state: "yes", ts: "100" } }, { codex: { state: "invalid", ts: 100 } }]) {
    expect((await check(raw, 101)).state).toBe("no answer");
    expect(calls).toBe(1);
  }
  for (const [state, seconds] of [["yes", 21600], ["no answer", 600]]) {
    const value = { codex: { state, ts: 100 } };
    expect((await check(value, 99 + seconds)).state).toBe(state);
    expect(calls).toBe(0);
    await check(value, 100 + seconds);
    expect(calls).toBe(1);
  }
});
