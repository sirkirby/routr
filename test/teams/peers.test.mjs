import { expect } from "bun:test";
import { test, alpha, beta, fixture, spec } from "./fixture.mjs";

function pair() {
  const f = fixture(), { api, start, shell } = f;
  api.join(alpha);
  api.join(beta);
  const a = spec("left", "a"), b = spec("right", "b");
  const left = start(alpha, a), right = start(alpha, b), one = shell(a), two = shell(b);
  const note = (from, to, text = "shared fact") => from.message("--to", to, "--task-file", from.text(text));
  return { ...f, left, right, one, two, note };
}

test("only the lead that launched both workers lets them write to each other, and it alone reads what they said", async () => {
  const { api, start, left, right, one, two, note } = pair();
  const foreign = start(beta, spec("foreign", "d"));
  expect((await note(one, "right")).ok).toBe(false);
  expect(() => api.peers(beta, left, right, true)).toThrow();
  for (const other of [left, foreign]) expect(() => api.peers(alpha, left, other, true)).toThrow();
  api.peers(alpha, left, right, true);
  api.peers(alpha, right, left, true);
  expect((await note(one, "foreign")).ok).toBe(false);
  const id = (await note(one, "right")).message.message_id;
  expect(api.inbox(alpha)).toEqual([]);
  expect(api.peerHistory(beta)).toEqual([]);
  expect(() => api.peerHistory(beta, id)).toThrow();
  expect(api.peerHistory(alpha)).toHaveLength(1);
  expect(JSON.stringify(api.peerHistory(alpha))).not.toContain("shared fact");
  expect(api.peerHistory(alpha, id).text).toBe("shared fact");
  expect(() => api.read(alpha, id)).toThrow();
  expect((await two.inbox("read", id)).correspondence).toBe("shared fact");
  expect((await note(two, "left", "noted")).ok).toBe(true);
  expect(api.peerHistory(alpha)).toHaveLength(2);
});

test("taking the permission back closes the notes to both workers and keeps them for their lead", async () => {
  const { api, start, cleanup, left, right, one, two, note } = pair();
  api.peers(alpha, left, right, true);
  const id = (await note(one, "right")).message.message_id;
  api.peers(alpha, right, left, false);
  expect((await two.inbox()).messages).toEqual([]);
  expect((await two.inbox("read", id)).ok).toBe(false);
  expect((await note(two, "left")).ok).toBe(false);
  api.peers(alpha, left, right, true);
  expect((await two.inbox("read", id)).ok).toBe(false);
  // A new worker under the same name is not the one the permission was for.
  cleanup(spec("right", "b"));
  const next = start(alpha, spec("right", "c"));
  expect(next).not.toBe(right);
  expect((await note(one, "right")).ok).toBe(false);
  expect(() => api.peers(alpha, left, right, true)).toThrow();
  expect(api.peerHistory(alpha, id).text).toBe("shared fact");
});

test("notes between workers leave room for their lead's question", async () => {
  const { api, clock, left, right, one, note } = pair();
  api.peers(alpha, left, right, true);
  for (let i = 0; i < 32; i++) expect((await note(one, "right", "fact " + i)).ok).toBe(true);
  expect((await note(one, "right", "one more")).ok).toBe(false);
  const { messageKey } = await import("../../src/teams/mail.ts");
  expect(api.message(alpha, { key: messageKey(clock()), text: "Done?", to: right, request: true }).recipients).toHaveLength(1);
});
