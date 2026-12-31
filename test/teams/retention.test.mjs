import { expect } from "bun:test";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { projectStore } from "../../src/teams/store.ts";
import { end, findOrMake } from "../../src/teams/participants.ts";
import { fixture, test, alpha, beta, lead, spec } from "./fixture.mjs";

function churn(f, prefix) {
  projectStore(f.cwd, f.clock).edit((s, now) => {
    for (let i = 0; i < 256; i++) {
      findOrMake(s, lead(prefix + i), now);
      end(s.members, s.members.at(-1));
    }
  });
}

test("compaction forgets unreferenced addresses but never admits a retired worker run", () => {
  const f = fixture(), { api, file, start, open } = f;
  const first = api.join(alpha);
  const old = spec("old", "a"), peer = spec("peer", "b");
  const left = start(alpha, old), right = start(alpha, peer);
  api.peers(alpha, left, right, true);
  f.cleanup(old); f.cleanup(peer);
  api.leave(alpha);
  api.join(beta);
  churn(f, "first");
  churn(f, "second");
  const state = JSON.parse(readFileSync(file, "utf8"));
  expect(state.members).toHaveLength(1);
  expect(state.members[0].retired).toEqual([]);
  expect(state.pairs).toEqual([]);
  const reopened = open();
  expect(reopened.join(alpha).participant).not.toBe(first.participant);
  expect(() => start(beta, old)).toThrow();
  const dir = dirname(file), chunks = readdirSync(dir).filter(name => name.endsWith(".retired"));
  expect(chunks).toHaveLength(2);
  writeFileSync(join(dir, chunks[0]), "broken");
  expect(() => start(beta, spec("unknown", "d"))).toThrow();
  expect(open().roster(beta)).toHaveLength(2);
});

test("a worker that is gone stays while its lead can still read what it wrote, and no longer", async () => {
  const f = fixture(), { api, file, start, shell, cleanup, advance } = f;
  api.join(alpha);
  const old = spec("left", "a"), peer = spec("right", "b");
  const a = start(alpha, old), b = start(alpha, peer), from = shell(old);
  api.peers(alpha, a, b, true);
  expect((await from.message("--to", "right", "--task-file", from.text("Peer update"))).ok).toBe(true);
  cleanup(old);
  churn(f, "past");
  expect(api.roster(alpha).some(m => m.participant === a)).toBe(false);
  expect(api.peerHistory(alpha)).toHaveLength(1);
  const members = () => JSON.parse(readFileSync(file, "utf8")).members;
  expect(members().some(m => m.id === a)).toBe(true);
  advance(32 * 86400000);
  churn(f, "recent");
  expect(JSON.parse(readFileSync(file, "utf8")).pairs).toEqual([]);
  expect(members().some(m => m.id === a)).toBe(false);
});
