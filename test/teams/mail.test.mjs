import { expect } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claudeSession, participate } from "../../src/teams/claude-session.ts";
import { recordStore } from "../../src/workers/worker-record.ts";
import { permitLifetime, permitReserve } from "../../src/teams/permits.ts";
import { memberReserve } from "../../src/teams/participants.ts";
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
  expect(() => api.ack(alpha, id)).toThrow();
  expect(() => other.status(beta, id)).toThrow();
  expect(() => other.cancel(beta, id)).toThrow();
  const ack = other.ack(beta, id);
  expect(other.ack(beta, id)).toEqual(ack);
  expect(other.inbox(beta)).toMatchObject([{ message_id: id, acknowledged: true, read: false }]);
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
  expect(send(beta, "project").recipients.map((r) => r.participant)).toEqual([a]); // leads only: not alpha's worker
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
  const { members, archive, permits } = JSON.parse(raw.toString());
  return raw.length + memberReserve(members, archive) + permitReserve(permits);
}

// Already presented requests need no wake space and remain through day seven.
// Batch submission in one edit and trim the last two bodies for an exact fit.
function capacity() {
  const f = setup(), { api, cwd, clock, key } = f, project = projectStore(cwd, clock);
  const recipients = Array.from({ length: 10 }, (_, i) => api.join(lead("extra" + i)).participant);
  function fill(free) {
    project.edit((s, now) => {
      let size = Buffer.byteLength(JSON.stringify(s)) + 1;
      const target = 8 * 1024 * 1024 - free - memberReserve(s.members, s.archive) - permitReserve(s.permits);
      for (let i = 0; size < target; i++) {
        const to = recipients[i % recipients.length];
        submit(s, s.members[0], now, { key: key(), to, text: "x".repeat(4096), request: true }, () => true);
        s.messages.at(-1).recipients[0].presented = true;
        size += JSON.stringify(s.messages.at(-1)).length + 1;
      }
      const excess = size - target;
      s.messages.at(-2).text = "x".repeat(4096 - Math.floor(excess / 2));
      s.messages.at(-1).text = "x".repeat(4096 - Math.ceil(excess / 2));
    });
  }
  return { ...f, project, fill };
}

async function routedMailbox() {
  const mailbox = capacity(), { cwd, clock } = mailbox;
  const session = crypto.randomUUID();
  const env = { CLAUDE_CODE_SESSION_ID: session, CLAUDE_CODE_ENTRYPOINT: "cli" };
  participate(cwd, true, clock);
  const open = () => claudeSession(cwd, { clock, env });
  const hook = async event => (await open()).hook({ cwd, session_id: session, ...event });
  await hook({ hook_event_name: "SessionStart", source: "startup" });
  const server = await (await open()).connect();
  return { ...mailbox, hook, server };
}

test("a full mailbox still allows a direct hook to approve reading and cancelling mail", async () => {
  const { api, a, key, fill, file, project, advance, hook, server } = await routedMailbox();
  async function use(name, args) {
    const callId = await hook({ hook_event_name: "PreToolUse", tool_name: "mcp__routr__" + name, tool_input: args });
    expect(callId).toBeString();
    const raw = readFileSync(file);
    expect(raw.length).toBeLessThanOrEqual(8 * 1024 * 1024);
    expect(raw.toString()).not.toContain(callId);
    if (name === "read") {
      expect(() => project.edit(s => { s.messages[0].text += "x"; })).toThrow("unavailable");
      expect(await hook({ hook_event_name: "PreToolUse", tool_name: "mcp__routr__inbox", tool_input: {} })).toBeUndefined();
    }
    return server.invoke(name, { ...args, callId });
  }
  const text = "x".repeat(128);
  const incoming = api.message(alpha, { key: key(), to: server.joined.participant, text, request: false });
  const outgoing = await use("message", { key: key(), to: a, text, request: false });
  fill(0);
  expect(occupied(file)).toBe(8 * 1024 * 1024);
  expect(() => project.edit(s => { s.messages[0].text += "x"; })).toThrow("unavailable");
  expect(await use("read", { message_id: incoming.message_id })).toMatchObject({ correspondence: text });
  expect((await use("cancel", { message_id: outgoing.message_id })).recipients[0].withdrawn).toBe(true);
  const approval = await hook({ hook_event_name: "PreToolUse", tool_name: "mcp__routr__inbox", tool_input: {} });
  expect(approval).toBeString();
  advance(permitLifetime);
  expect(await server.invoke("inbox", { callId: approval })).toBeUndefined();
  expect(JSON.parse(readFileSync(file, "utf8")).format).toBe(1);
  expect(await use("inbox", {})).toEqual([]);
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

test("a lost worker run is unavailable in the roster, sender receipts and exact retries", () => {
  const { api, ask, start } = setup(), s = spec("writer", "1");
  const to = start(alpha, s), action = { ...ask, to };
  const saved = api.message(alpha, action);
  expect(saved.recipients[0].delivery).toBe("inbox");
  writeFileSync(join(recordStore().runDir(s.name), "state.json"), "{}");
  expect(api.roster(alpha).find(m => m.participant === to).delivery).toBe("unavailable");
  expect(api.status(alpha, saved.message_id).recipients[0].delivery).toBe("unavailable");
  expect(api.message(alpha, action).recipients[0].delivery).toBe("unavailable");
  expect(api.cancel(alpha, saved.message_id).recipients[0].delivery).toBe("unavailable");
});
