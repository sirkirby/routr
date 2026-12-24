import { expect } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { projectStore } from "../../src/teams/store.ts";
import { messageKey, submit } from "../../src/teams/mail.ts";
import { test, alpha, beta, fixture, lead, spec, worker } from "./fixture.mjs";

const text = "Private question fixture", day = 86400000;
function setup() {
  const f = fixture(), { api, clock } = f;
  const a = api.join(alpha).participant, b = api.join(beta).participant;
  const key = () => messageKey(clock());
  return { ...f, a, b, key, ask: { key: key(), to: b, request: true, text } };
}

test("one resolution survives a verified resume and fresh retry keys without leaking text or claiming completion", () => {
  const { api, open, peer, key, ask } = setup(), other = open(peer);
  const saved = api.message(alpha, ask), id = saved.message_id;
  const reply = { reply_to: id, key: key(), text: "Use both fields" };
  expect(other.inbox(beta)).toHaveLength(1);
  expect(() => other.message(beta, reply)).toThrow();
  expect(() => api.read(alpha, id)).toThrow();
  expect(() => other.cancel(beta, id)).toThrow();
  const ack = other.ack(beta, id);
  expect(other.ack(beta, id)).toEqual(ack);
  expect(api.status(alpha, id).recipients[0]).toMatchObject({ acknowledged: true, read: false, answer: null });
  expect(JSON.stringify([saved, ack, other.inbox(beta), api.status(alpha, id)])).not.toContain(text);
  const resumed = { ...beta, instance: "now" };
  other.join(resumed, beta.instance);
  expect(() => api.read(beta, id)).toThrow();
  expect(other.read(resumed, id).text).toBe(text);
  expect(other.inbox(resumed)).toHaveLength(0);
  expect(other.inbox(resumed, true)).toHaveLength(1);
  const sent = other.message(resumed, reply);
  const retry = { ...reply, key: key() };
  expect(api.message(resumed, retry)).toEqual(sent);
  expect(() => api.message(resumed, { ...ask, key: retry.key })).toThrow();
  expect(() => api.message(resumed, { ...reply, key: key(), text: "Use only one" })).toThrow();
  expect(api.inbox(alpha)).toHaveLength(1);
  expect(api.inbox(resumed, true)).toHaveLength(0);
  expect(api.status(alpha, id).recipients[0].answer).toBe(sent.message_id);
  expect(api.cancel(alpha, id).recipients[0].withdrawn).toBe(false);
  expect(api.read(alpha, sent.message_id).text).toBe(reply.text);
});

test("a frozen broadcast excludes late arrivals and preserves receipts on withdrawal", () => {
  const { api, open, ask, key } = setup(), request = { ...ask, to: "project" };
  const saved = api.message(alpha, request), id = saved.message_id;
  const third = lead("third");
  api.join(third);
  expect(open().message(alpha, request)).toEqual(saved);
  expect(api.inbox(third)).toHaveLength(0);
  expect(() => api.read(third, id)).toThrow();
  expect(() => api.message(alpha, { ...request, request: false })).toThrow();
  expect(() => api.message(alpha, ask)).toThrow();
  api.read(beta, id);
  api.ack(beta, id);
  const cancelled = api.cancel(alpha, id);
  expect(cancelled.recipients[0]).toMatchObject({ read: true, acknowledged: true, withdrawn: true });
  expect(api.message(alpha, request)).toEqual(cancelled);
  expect(() => api.message(beta, { key: key(), reply_to: id, text: "late" })).toThrow();
  expect(api.inbox(beta, true)).toHaveLength(0);
});

test("workers only reach their own lead and an isolated reviewer receives no team broadcast", () => {
  const { api, start, a, b, ask, key } = setup(), s = spec("writer", "1"), blind = spec("review", "2", true), w = worker(s);
  const id = start(alpha, s);
  start(alpha, blind);
  const send = (who, to) => api.message(who, { ...ask, key: key(), to });
  for (const to of [b, "project", "team", id]) expect(() => send(w, to)).toThrow();
  expect(() => send(beta, id)).toThrow();
  expect(send(alpha, "team").recipients.map((r) => r.participant)).toEqual([id]);
  expect(api.inbox(worker(blind))).toHaveLength(0);
  const question = send(w, a);
  expect(api.inbox(alpha)[0].message_id).toBe(question.message_id);
  api.leave(w);
  const replacement = spec("writer", "3");
  start(alpha, replacement);
  expect(api.inbox(worker(replacement))).toHaveLength(0);
  api.read(alpha, question.message_id);
  expect(() => api.message(alpha, { key: key(), reply_to: question.message_id, text: "answer" })).toThrow();
});

test("bad input and an occupied temporary path leave the prior snapshot untouched", () => {
  const { api, open, file, ask, clock } = setup();
  const before = readFileSync(file, "utf8");
  for (const change of [{ text: "" }, { text: "é".repeat(2049) }, { key: messageKey(clock() + day) },
    { key: messageKey(clock() - 9 * day) }, { extra: "x" }, { reply_to: "f".repeat(32) }])
    expect(() => api.message(alpha, { ...ask, ...change })).toThrow();
  expect(readFileSync(file, "utf8")).toBe(before);
  const tmp = file + ".tmp." + process.pid;
  writeFileSync(tmp, "unknown");
  expect(() => api.message(alpha, ask)).toThrow();
  expect(readFileSync(file, "utf8")).toBe(before);
  expect(readFileSync(tmp, "utf8")).toBe("unknown");
  expect(open().inbox(beta)).toEqual([]);
});

test("resolved bodies expire earlier than unanswered questions and expired keys never reappear", () => {
  const { api, file, ask, advance, key } = setup();
  const answered = api.message(alpha, ask).message_id;
  api.read(beta, answered);
  api.message(beta, { reply_to: answered, key: key(), text: "reply fixture" });
  const pending = { ...ask, key: key(), text: "Outstanding" };
  api.message(alpha, pending);
  advance(8 * day);
  expect(api.inbox(beta)).toHaveLength(1);
  expect(readFileSync(file, "utf8")).not.toContain("reply fixture");
  expect(readFileSync(file, "utf8")).not.toContain(text);
  expect(() => api.message(alpha, ask)).toThrow();
  advance(22 * day);
  expect(api.inbox(beta)).toHaveLength(0);
  expect(readFileSync(file, "utf8")).not.toContain(pending.text);
  expect(() => api.message(alpha, pending)).toThrow();
});

test("capacity is per recipient and a failed fan-out creates no partial deliveries", () => {
  const { api, cwd, ask, key, clock } = setup(), third = lead("third");
  api.join(third);
  projectStore(cwd, clock).edit((state, now) => {
    for (let i = 0; i < 256; i++) submit(state, state.members[0], now, { ...ask, key: key() }, () => true);
  });
  const broadcast = { ...ask, to: "project" };
  expect(() => api.message(alpha, broadcast)).toThrow();
  expect(api.inbox(third)).toEqual([]);
  const full = api.inbox(beta);
  expect(full).toHaveLength(256);
  api.ack(beta, full[0].message_id);
  expect(() => api.message(alpha, broadcast)).toThrow();
  api.cancel(alpha, full[0].message_id);
  expect(api.message(alpha, broadcast).recipients).toHaveLength(2);
  expect(api.inbox(beta)).toHaveLength(256);
});

test("a writer exiting before publication leaves no partial delivery and a lost response can be replayed", async () => {
  const { cwd, home, api, ask, clock, open } = setup();
  const script = `import { projectStore } from ${JSON.stringify(new URL("../../src/teams/store.ts", import.meta.url).href)};
    import { submit } from ${JSON.stringify(new URL("../../src/teams/mail.ts", import.meta.url).href)};
    const action = await Bun.stdin.json();
    projectStore(process.cwd(), () => ${clock()}).edit((s, now) => {
      submit(s, s.members[0], now, action, () => true);
      process.exit(21);
    });`;
  const child = Bun.spawn([process.execPath, "--no-env-file", "-e", script], {
    cwd, stdin: Buffer.from(JSON.stringify(ask)), env: { HOME: home, PATH: process.env.PATH, USERPROFILE: home, ROUTR_HOME: home }, stderr: "inherit",
  });
  expect(await child.exited).toBe(21);
  expect(api.inbox(beta)).toHaveLength(0);
  api.message(alpha, ask);
  const retry = open().message(alpha, ask);
  expect(api.inbox(beta).map((m) => m.message_id)).toEqual([retry.message_id]);
});

test("a valid retry key still identifies expired mail without retaining the body or redelivering", () => {
  const { api, file, ask, open, advance } = setup();
  const ordinary = { ...ask, request: false };
  const id = api.message(alpha, ordinary).message_id;
  advance(7 * day + 1);
  expect(open().message(alpha, ordinary)).toMatchObject({ message_id: id, recipients: [{ expired: true }] });
  expect(() => api.message(alpha, { ...ordinary, text: "different" })).toThrow();
  expect(api.inbox(beta)).toEqual([]);
  expect(readFileSync(file, "utf8")).not.toContain(text);
  advance(day);
  expect(() => api.message(alpha, ordinary)).toThrow();
  expect(api.inbox(beta)).toEqual([]); // prune on the next committed transaction
  expect(readFileSync(file, "utf8")).not.toContain(id);
});

test("a late resolution survives expiry of its question without permitting a new answer", () => {
  const { api, key, ask, file, advance } = setup();
  const reply_to = api.message(alpha, ask).message_id;
  advance(29 * day);
  api.read(beta, reply_to);
  const answer = { reply_to, key: key(), text: "only answer" };
  const saved = api.message(beta, answer);
  advance(2 * day);
  expect(api.message(beta, { ...answer, key: key() })).toEqual(saved);
  expect(() => api.message(beta, { ...answer, key: key(), text: "replacement" })).toThrow();
  expect(api.inbox(alpha).map(m => m.message_id)).toEqual([saved.message_id]);
  expect(readFileSync(file, "utf8")).not.toContain(text);
});

test("a different participant pruning mail closes its retry window even after clock rollback", () => {
  const { api, open, ask, advance, key } = setup(), late = lead("late");
  const broadcast = { ...ask, to: "project", request: false };
  expect(api.message(alpha, broadcast).recipients).toHaveLength(1);
  api.join(late);
  advance(7.5 * day + 1); // fixture starts at UTC noon
  api.roster(beta);
  advance(-2);
  expect(() => open().message(alpha, broadcast)).toThrow();
  expect(api.inbox(late)).toEqual([]);
  expect(api.message(alpha, { ...broadcast, key: key() }).recipients).toHaveLength(2);
});

test("departed requests free inbox capacity without a read or answer", () => {
  const { api, cwd, clock, ask, key } = setup(), third = lead("third");
  api.join(third);
  projectStore(cwd, clock).edit((state, now) => {
    for (let i = 0; i < 256; i++) submit(state, state.members[0], now, { ...ask, key: key() }, () => true);
  });
  const fresh = { ...ask, key: key() };
  expect(() => api.message(third, fresh)).toThrow();
  api.leave(alpha);
  const id = api.message(third, fresh).message_id;
  expect(api.inbox(beta).map(m => m.message_id)).toEqual([id]);
});

test("a bounded snapshot must still fit after short bodies expire", () => {
  const { api, cwd, clock, ask, key, advance, file } = setup();
  const recipients = Array.from({ length: 10 }, (_, i) => api.join(lead("extra" + i)).participant);
  // Use production submission and validation, batching the writes in one edit.
  // One short ordinary body will outlive the available bytes when it becomes a digest.
  function fill(free) {
    projectStore(cwd, clock).edit((s, now) => {
      const put = (to, text, request) => submit(s, s.members[0], now, { key: key(), to, text, request }, () => true);
      put(ask.to, "x", false);
      let size = Buffer.byteLength(JSON.stringify(s)) + 1;
      const target = 8 * 1024 * 1024 - free;
      for (let i = 0; size < target; i++) {
        put(recipients[i % recipients.length], "x".repeat(4096), true);
        size += JSON.stringify(s.messages.at(-1)).length + 1;
      }
      const excess = size - target;
      s.messages[1].text = "x".repeat(4096 - Math.floor(excess / 2));
      s.messages[2].text = "x".repeat(4096 - Math.ceil(excess / 2));
    });
  }
  expect(() => fill(25)).toThrow();
  expect(api.inbox(beta)).toEqual([]);
  fill(256);
  expect(Buffer.byteLength(readFileSync(file))).toBe(8 * 1024 * 1024 - 256);
  expect(api.inbox(beta)).toHaveLength(1);
  advance(7 * day);
  expect(api.inbox(beta)).toEqual([]);
});
