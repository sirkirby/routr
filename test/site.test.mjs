import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("the landing page, sitemap and crawler indexes agree on the public site and link to published guides", () => {
  const origin = "https://" + read("site/CNAME").trim();
  const html = read("site/index.html");
  const metadata = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  expect(metadata.url).toBe(origin + "/");
  expect(html).toContain('rel="canonical" href="' + metadata.url + '"');
  expect(html).toContain('href="' + origin + '/llms.txt"');
  expect(read("site/sitemap.xml")).toContain("<loc>" + metadata.url + "</loc>");
  expect(read("site/robots.txt")).toContain("Sitemap: " + origin + "/sitemap.xml");
  const guides = [...read("site/llms.txt").matchAll(/\(https:\/\/raw\.githubusercontent\.com\/sirkirby\/routr\/main\/([^)]+)\)/g)];
  expect(guides.length).toBeGreaterThan(0);
  for (const [, path] of guides) expect(read(path).length).toBeGreaterThan(0);
});
