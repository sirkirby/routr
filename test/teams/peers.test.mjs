import { expect } from "bun:test";
import { messageKey } from "../../src/teams/mail.ts";
import { test, alpha, beta, fixture, spec, worker } from "./fixture.mjs";

function pair() {
  const { api, start, clock } = fixture();
  api.join(alpha);
  api.join(beta);
  const a = spec("left", "a"), b = spec("right", "b"), one = worker(a), two = worker(b);
  const left = start(alpha, a), right = start(alpha, b);
  const send = (who, to, request = false) => api.message(who, { key: messageKey(clock()), text: "shared fact", to, request });
  return { api, left, right, one, two, start, send };
}

test("only an owner can grant a pair of its own direct non-isolated runs quiet contact", () => {
  const { api, left, right, one, two, start, send } = pair();
  const blind = start(alpha, spec("blind", "c", true)), foreign = start(beta, spec("foreign", "d"));
  expect(() => send(one, right)).toThrow();
  expect(api.roster(one)).toHaveLength(2);
  for (const actor of [beta, one, two]) expect(() => api.peers(actor, left, right, true)).toThrow();
  for (const other of [left, blind, foreign]) expect(() => api.peers(alpha, left, other, true)).toThrow();
  api.peers(alpha, left, right, true);
  api.peers(alpha, right, left, true);
  expect(api.roster(one).map((p) => p.participant)).toContain(right);
  expect(api.roster(two)).toHaveLength(3);
  expect(() => send(two, left, true)).toThrow();
  expect(() => send(two, foreign)).toThrow();
  expect(() => send(one, blind)).toThrow();
  expect(() => send(one, "team")).toThrow();
  const id = send(one, right).message_id;
  expect(api.inbox(alpha)).toEqual([]);
  expect(api.peerHistory(beta)).toEqual([]);
  expect(() => api.peerHistory(beta, id)).toThrow();
  expect(() => api.peerHistory(two)).toThrow();
  expect(api.peerHistory(alpha)).toHaveLength(1);
  expect(JSON.stringify(api.peerHistory(alpha))).not.toContain("shared fact");
  expect(api.peerHistory(alpha, id).text).toBe("shared fact");
  expect(() => api.ack(alpha, id)).toThrow();
  expect(() => api.read(alpha, id)).toThrow();
  expect(api.status(one, id).recipients[0]).toMatchObject({ read: false, acknowledged: false });
  expect(api.read(two, id).text).toBe("shared fact");
  expect(send(two, left).recipients[0].participant).toBe(left);
  expect(api.peerHistory(alpha)).toHaveLength(2);
});

test("revocation closes access without losing the owner's history or enabling a replacement", () => {
  const { api, left, right, one, two, start, send } = pair();
  api.peers(alpha, left, right, true);
  const id = send(one, right).message_id;
  api.peers(alpha, right, left, false);
  expect(api.roster(one)).toHaveLength(2);
  expect(api.inbox(two)).toEqual([]);
  expect(() => api.read(two, id)).toThrow();
  expect(() => send(two, left)).toThrow();
  api.peers(alpha, left, right, true);
  expect(() => api.read(two, id)).toThrow();
  api.retire(alpha, two.run);
  const next = start(alpha, spec("right", "c"));
  expect(next).not.toBe(right);
  expect(() => send(one, next)).toThrow();
  expect(() => api.peers(alpha, left, right, true)).toThrow();
  expect(api.peerHistory(alpha, id).text).toBe("shared fact");
});

test("peer traffic leaves room for an owner question", () => {
  const { api, left, right, one, send } = pair();
  api.peers(alpha, left, right, true);
  for (let i = 0; i < 32; i++) send(one, right);
  expect(() => send(one, right)).toThrow();
  expect(send(alpha, right, true).recipients).toHaveLength(1);
});
