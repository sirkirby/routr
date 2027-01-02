// The list of releases the site publishes: what is on it, and that it names the files the updater downloads.
import { expect, test } from "bun:test";
import { releaseIndex, RELEASE_FILES } from "../../site/releases.ts";
import { assetName } from "../../src/setup/update.ts";

const files = (names = RELEASE_FILES) => names.map(name => ({ name, state: "uploaded", size: 1 }));
const release = (tag_name, more = {}) => ({ tag_name, draft: false, prerelease: false, published_at: "2027-01-01T00:00:00Z", assets: files(), ...more });

test("a release is on the published list once it is published and every file is uploaded", () => {
  const index = releaseIndex([
    release("v1.0.2"),
    release("v1.1.0-beta.1", { prerelease: true }),
    release("v1.0.3", { assets: files(RELEASE_FILES.slice(1)) }),     // still uploading: no checksum file yet
    release("v1.0.6", { assets: [...files().slice(1), { name: RELEASE_FILES[0], state: "starter", size: 0 }] }), // an upload that failed
    release("v1.0.4", { draft: true }),
    release("nightly"),
    release("v1.0.5", { prerelease: undefined }),                     // unreadable: never taken for a stable release
    "v9.9.9",
  ], new Date("2027-01-02T03:04:05Z"));
  expect(index).toEqual({ schema: 1, generated_at: "2027-01-02T03:04:05.000Z", releases: [
    { tag_name: "v1.0.2", prerelease: false, published_at: "2027-01-01T00:00:00Z" },
    { tag_name: "v1.1.0-beta.1", prerelease: true, published_at: "2027-01-01T00:00:00Z" },
  ] });
  expect(releaseIndex({ not: "a list" }).releases).toEqual([]);
});

test("the list requires the files the updater downloads on every target", () => {
  const targets = [["darwin", "arm64"], ["darwin", "x64"], ["linux", "arm64"], ["linux", "x64"], ["win32", "x64"]];
  expect([...RELEASE_FILES].sort()).toEqual(["SHA256SUMS", ...targets.map(([os, arch]) => assetName(os, arch))].sort());
});
