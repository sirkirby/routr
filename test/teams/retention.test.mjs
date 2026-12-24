import { expect } from "bun:test";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { projectStore } from "../../src/teams/store.ts";
import { end, join as register } from "../../src/teams/participants.ts";
import { messageKey } from "../../src/teams/mail.ts";
import { fixture, test, alpha, beta, lead, spec, worker } from "./fixture.mjs";

function churn(f, prefix) {
  projectStore(f.cwd, f.clock).edit((s, now, archived) => {
    for (let i = 0; i < 256; i++) {
      register(s.members, lead(prefix + i), now, undefined, archived);
      end(s.members, s.members.at(-1));
    }
  });
}

test("inactive identities leave the live snapshot without permitting old starts, runs or resumes", () => {
  const f = fixture(), { api, file, start, open, reserve } = f;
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
  for (const who of [alpha, lead("first0"), lead("second255"), beta, { ...alpha, session: old.session, harness: old.harness }])
    expect(() => reopened.join(who)).toThrow();
  expect(() => reserve(next, { ...old, session: "new-session" })).toThrow();
  expect(reopened.roster(next)).toHaveLength(1);
  expect(reopened.join(lead("fresh")).state).toBe("joined");
  const dir = dirname(file), chunks = readdirSync(dir).filter(name => name.endsWith(".retired"));
  expect(chunks).toHaveLength(2);
  writeFileSync(join(dir, chunks[0]), "broken");
  expect(() => open().join(lead("unknown"))).toThrow();
  expect(open().roster(next)).toHaveLength(2);
});

test("retirement keeps outstanding mail, peer history and undrained worker results", async () => {
  const f = fixture(), { api, file, clock, start, advance } = f;
  api.join(alpha);
  const old = spec("left", "a"), peer = spec("right", "b");
  const a = start(alpha, old), b = start(alpha, peer);
  api.peers(alpha, a, b, true);
  api.message(worker(old), { key: messageKey(clock()), to: b, text: "Peer update", request: false });
  api.leave(worker(old));
  churn(f, "past");
  expect(api.peerHistory(alpha)).toHaveLength(1);
  expect((await api.wait(alpha)).workers.map(w => w.run)).toContain(old.run);
  advance(32 * 86400000);
  churn(f, "recent");
  const state = JSON.parse(readFileSync(file, "utf8"));
  expect(state.pairs).toEqual([]);
  expect(state.members.some(m => m.id === a)).toBe(true);
});
