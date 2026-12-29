import { expect } from "bun:test";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { projectStore } from "../../src/teams/store.ts";
import { end, join as register } from "../../src/teams/participants.ts";
import { fixture, test, alpha, beta, lead, spec } from "./fixture.mjs";

function churn(f, prefix) {
  projectStore(f.cwd, f.clock).edit((s, now, archived) => {
    for (let i = 0; i < 256; i++) {
      register(s.members, lead(prefix + i), now, undefined, archived);
      end(s.members, s.members.at(-1));
    }
  });
}

test("inactive identities leave the live snapshot without permitting old starts, runs or resumes", () => {
  const f = fixture(), { api, file, start, open } = f;
  api.join(alpha);
  const old = spec("old", "a"), peer = spec("peer", "b");
  const left = start(alpha, old), right = start(alpha, peer);
  api.peers(alpha, left, right, true);
  api.leave(alpha);
  api.join(beta);
  const next = { ...beta, instance: "replacement" };
  api.join(next, beta.instance);
  churn(f, "first");
  churn(f, "second");
  const state = JSON.parse(readFileSync(file, "utf8"));
  expect(state.members).toHaveLength(1);
  expect(state.members[0].retired).toEqual([]);
  expect(state.pairs).toEqual([]);
  const reopened = open();
  for (const who of [alpha, lead("first0"), lead("second255"), beta])
    expect(() => reopened.join(who)).toThrow();
  expect(() => start(next, old)).toThrow();
  expect(reopened.roster(next)).toHaveLength(1);
  expect(reopened.join(lead("fresh")).state).toBe("joined");
  const dir = dirname(file), chunks = readdirSync(dir).filter(name => name.endsWith(".retired"));
  expect(chunks).toHaveLength(2);
  writeFileSync(join(dir, chunks[0]), "broken");
  expect(() => open().join(lead("unknown"))).toThrow();
  expect(open().roster(next)).toHaveLength(2);
});

test("a worker that is gone stays while its lead can still read what it wrote, and no longer", async () => {
  const f = fixture(), { api, file, start, shell, cleanup, advance } = f;
  api.join(alpha);
  const old = spec("left", "a"), peer = spec("right", "b");
  const a = start(alpha, old), b = start(alpha, peer), from = shell(old);
  api.peers(alpha, a, b, true);
  expect((await from.mail("--to", "right", "--text-file", from.text("Peer update"))).ok).toBe(true);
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
