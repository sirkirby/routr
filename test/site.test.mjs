import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

const metadataFor = html => JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);

test("the landing page, sitemap and crawler indexes agree on the public site and link to published guides", () => {
  const origin = "https://" + read("site/CNAME").trim();
  const html = read("site/index.html");
  const metadata = metadataFor(html);
  expect(metadata.url).toBe(origin + "/");
  expect(html).toContain('rel="canonical" href="' + metadata.url + '"');
  expect(html).toContain('href="' + origin + '/llms.txt"');
  expect(read("site/sitemap.xml")).toContain("<loc>" + metadata.url + "</loc>");
  expect(read("site/robots.txt")).toContain("Sitemap: " + origin + "/sitemap.xml");
  const guides = [...read("site/llms.txt").matchAll(/\(https:\/\/raw\.githubusercontent\.com\/sirkirby\/routr\/main\/([^)]+)\)/g)];
  expect(guides.length).toBeGreaterThan(0);
  for (const [, path] of guides) expect(read(path).length).toBeGreaterThan(0);
});

test("share previews use the published social card and its actual dimensions", () => {
  const html = read("site/index.html");
  const url = "https://" + read("site/CNAME").trim() + "/routr-social.png";
  const card = readFileSync(new URL("../site/routr-social.png", import.meta.url));
  expect(card.toString("ascii", 1, 4)).toBe("PNG");
  expect(html).toContain(`property="og:image" content="${url}"`);
  expect(html).toContain(`name="twitter:image" content="${url}"`);
  expect(metadataFor(html).image).toBe(url);
  expect(html).toContain(`property="og:image:width" content="${card.readUInt32BE(16)}"`);
  expect(html).toContain(`property="og:image:height" content="${card.readUInt32BE(20)}"`);
});
