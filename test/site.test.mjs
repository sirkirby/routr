import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("every file of this repository that the site links to exists", () => {
  const text = read("site/index.html") + read("site/llms.txt");
  const paths = [...text.matchAll(/https:\/\/(?:raw\.githubusercontent\.com\/sirkirby\/routr\/main|github\.com\/sirkirby\/routr\/blob\/main)\/([^"')#\s]+)/g)].map(m => m[1]);
  expect(paths.length).toBeGreaterThan(5);
  for (const path of new Set(paths)) expect([path, existsSync(new URL("../" + path, import.meta.url))]).toEqual([path, true]);
});
