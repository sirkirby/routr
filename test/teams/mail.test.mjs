import { expect } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { codexSession } from "../../src/teams/codex-session.ts";
import { claudeSession } from "../../src/teams/claude-session.ts";
import { memberReserve } from "../../src/teams/participants.ts";
import { projectStore } from "../../src/teams/store.ts";
import { messageKey, submit } from "../../src/teams/mail.ts";
import { test, alpha, beta, fixture, lead, spec } from "./fixture.mjs";

const text = "Private question fixture", day = 86400000;
function setup() {
  const f = fixture(), { api, clock } = f;
  const a = api.join(alpha).participant, b = api.join(beta).participant;
  const key = () => messageKey(clock());
  return { ...f, a, b, key, ask: { key: key(), to: b, request: true, text } };
}

test("one resolution survives a resume and fresh retry keys without leaking text or claiming completion", () => {
  const { api, open, peer, key, ask } = setup(), other = open(peer);
  const saved = api.message(alpha, ask), id = saved.message_id;
  const reply = { reply_to: id, key: key(), text: "Use both fields" };
  expect(other.inbox(beta)).toHaveLength(1);
  expect(() => other.message(beta, reply)).toThrow();
  expect(() => api.read(alpha, id)).toThrow();
  expect(() => api.ack(alpha, id)).toThrow();
  expect(() => other.status(beta, id)).toThrow();
  expect(() => other.cancel(beta, id)).toThrow();
  const ack = other.ack(beta, id);
  expect(other.ack(beta, id)).toEqual(ack);
  expect(other.inbox(beta)).toMatchObject([{ message_id: id, acknowledged: true, read: false }]);
  expect(api.status(alpha, id).recipients[0]).toMatchObject({ acknowledged: true, read: false, answer: null });
  expect(JSON.stringify([saved, ack, other.inbox(beta), api.status(alpha, id)])).not.toContain(text);
  const resumed = { ...beta, instance: "now" };
  api.leave(beta);
  other.join(resumed);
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

test("a team notice reaches the lead's own workers, a project notice only leads, and no lead writes to another's worker", () => {
  const { api, start, cleanup, a, ask, key } = setup(), s = spec("writer", "1");
  const id = start(alpha, s);
  const send = (who, to) => api.message(who, { ...ask, request: false, key: key(), to });
  expect(() => send(beta, id)).toThrow();
  expect(send(alpha, "team").recipients.map((r) => r.participant)).toEqual([id]);
  expect(send(beta, "project").recipients.map((r) => r.participant)).toEqual([a]);
  // A worker that was cleaned up is no one to write to.
  cleanup(s);
  expect(() => send(alpha, id)).toThrow();
  expect(api.roster(alpha).map((m) => m.role)).toEqual(["lead", "lead"]);
});

test("bad input and an occupied temporary path leave the prior snapshot untouched", () => {
  const { api, open, file, ask, clock } = setup();
  const before = readFileSync(file, "utf8");
  for (const change of [{ text: "" }, { text: " " }, { text: "a\0b" }, { text: "é".repeat(2049) }, { key: messageKey(clock() + day) },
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

test("project mail skips a full inbox until a question is resolved", () => {
  const { api, cwd, ask, key, clock } = setup(), third = lead("third");
  const other = api.join(third).participant;
  projectStore(cwd, clock).edit((state, now) => {
    for (let i = 0; i < 256; i++) submit(state, state.members[0], now, { ...ask, key: key() }, () => true);
  });
  const broadcast = () => api.message(alpha, { ...ask, key: key(), to: "project" }).recipients;
  expect(broadcast().map(r => r.participant)).toEqual([other]);
  expect(api.inbox(third)).toHaveLength(1);
  const full = api.inbox(beta);
  expect(full).toHaveLength(256);
  api.ack(beta, full[0].message_id);
  expect(broadcast()).toHaveLength(1);
  api.cancel(alpha, full[0].message_id);
  expect(broadcast()).toHaveLength(2);
  expect(api.inbox(beta)).toHaveLength(256);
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

function occupied(file) {
  const raw = readFileSync(file);
  const { members, archive } = JSON.parse(raw.toString());
  return raw.length + memberReserve(members, archive);
}

// Requests remain through day seven.
// Batch submission in one edit and trim the last two bodies for an exact fit.
function capacity() {
  const f = setup(), { api, cwd, clock, key } = f, project = projectStore(cwd, clock);
  const recipients = Array.from({ length: 10 }, (_, i) => api.join(lead("extra" + i)).participant);
  function fill(free) {
    project.edit((s, now) => {
      let size = Buffer.byteLength(JSON.stringify(s)) + 1;
      const target = 8 * 1024 * 1024 - free - memberReserve(s.members, s.archive);
      for (let i = 0; size < target; i++) {
        const to = recipients[i % recipients.length];
        submit(s, s.members[0], now, { key: key(), to, text: "x".repeat(4096), request: true }, () => true);
        size += JSON.stringify(s.messages.at(-1)).length + 1;
      }
      const excess = size - target;
      s.messages.at(-2).text = "x".repeat(4096 - Math.floor(excess / 2));
      s.messages.at(-1).text = "x".repeat(4096 - Math.ceil(excess / 2));
    });
  }
  return { ...f, project, fill };
}

test("a full mailbox still allows reading and cancelling mail", async () => {
  const { cwd, clock, api, a, key, fill, file, project } = capacity();
  const env = { CLAUDE_CODE_SESSION_ID: crypto.randomUUID(), CLAUDE_CODE_ENTRYPOINT: "cli" };
  const server = await (await claudeSession(cwd, { clock, env })).connect();
  const text = "x".repeat(128);
  const incoming = api.message(alpha, { key: key(), to: server.joined.participant, text, request: false });
  const outgoing = await server.invoke("message", { key: key(), to: a, text, request: false });
  // A lead from an older snapshot can read even when there is no room to add its queue address.
  const session = crypto.randomUUID(), to = api.join({ harness: "codex", session }).participant;
  const letter = api.message(alpha, { key: key(), to, text, request: false });
  fill(0);
  expect(occupied(file)).toBe(8 * 1024 * 1024);
  expect(() => project.edit(s => { s.messages[0].text += "x"; })).toThrow("unavailable");
  const codex = codexSession(cwd, { env: {}, clock });
  const meta = { "x-codex-turn-metadata": { session_id: session, thread_id: session } };
  expect(await codex.invoke("read", { message_id: letter.message_id }, meta)).toMatchObject({ correspondence: text });
  expect(await server.invoke("read", { message_id: incoming.message_id })).toMatchObject({ correspondence: text });
  expect((await server.invoke("cancel", { message_id: outgoing.message_id })).recipients[0].withdrawn).toBe(true);
  expect(JSON.parse(readFileSync(file, "utf8")).format).toBe(1);
  expect(await server.invoke("inbox", {})).toEqual([]);
});

test("a bounded snapshot must still fit after short bodies expire", () => {
  const { api, ask, advance, file, fill } = capacity();
  api.message(alpha, { ...ask, text: "x", request: false });
  const before = readFileSync(file);
  expect(() => fill(25)).toThrow();
  expect(readFileSync(file)).toEqual(before);
  fill(256);
  expect(occupied(file)).toBe(8 * 1024 * 1024 - 256);
  expect(api.inbox(beta)).toHaveLength(1);
  advance(7 * day);
  expect(api.inbox(beta)).toEqual([]);
});

test("receipt recovery survives the new-key cutoff while the question remains open", () => {
  const { api, ask, advance, key } = setup();
  const other = key(), saved = api.message(alpha, ask);
  api.message(alpha, { ...ask, key: key(), request: false });
  advance(9 * day);
  expect(api.message(alpha, ask)).toEqual(saved);
  expect(() => api.message(alpha, { ...ask, key: other })).toThrow();
  expect(() => api.message(alpha, { ...ask, text: "edited" })).toThrow();
  expect(api.inbox(beta)).toHaveLength(1);
  expect(api.cancel(alpha, saved.message_id).recipients[0].withdrawn).toBe(true);
});

