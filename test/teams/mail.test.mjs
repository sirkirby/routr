import { expect } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claudeSession, participate } from "../../src/teams/claude-session.ts";
import { recordStore } from "../../src/workers/worker-record.ts";
import { consume, issue, permitLifetime, permitReserve } from "../../src/teams/permits.ts";
import { memberReserve, newId } from "../../src/teams/participants.ts";
import { projectStore } from "../../src/teams/store.ts";
import { finish, publish } from "../../src/teams/continuation.ts";
import { messageKey, submit, wakeRequest } from "../../src/teams/mail.ts";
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
  const env = { HC_TERMINAL_ID: "t7", HC_TERMINAL_SOCKET: "local", CLAUDE_CODE_SESSION_ID: session, CLAUDE_CODE_ENTRYPOINT: "cli" };
  const run = async () => ({ code: 0, out: JSON.stringify({ address: "t7", state: "live", parent: null, status: "idle",
    foreground: { cwd, pid: process.ppid, name: "claude", argv: ["claude"] } }) });
  participate(cwd, true, clock);
  const open = () => claudeSession(cwd, { clock, env, run });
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

// The preceding build did not reserve either field for the two routed leads.
function fillBeforeClear(file, fill) {
  fill(0);
  const state = JSON.parse(readFileSync(file, "utf8"));
  const extra = 2 * Buffer.byteLength(',"hook":"' + "0".repeat(64) + '","pause":"' + "0".repeat(64) + '"');
  state.messages[0].text += "y".repeat(extra);
  writeFileSync(file, JSON.stringify(state) + "\n");
  expect(occupied(file)).toBe(8 * 1024 * 1024 + extra);
  return state;
}

test("a clear without room for a pause still revokes the live approval in an older mailbox", async () => {
  const { api, ask, project, file, fill, hook, server } = await routedMailbox();
  const { message_id } = api.message(alpha, { ...ask, text: "x".repeat(128), to: server.joined.participant, request: false });
  project.edit(s => { s.members[0].route = "a".repeat(64); });
  fillBeforeClear(file, fill);
  const callId = await hook({ hook_event_name: "PreToolUse", tool_name: "mcp__routr__read", tool_input: { message_id } });
  expect(callId).toBeString();
  await hook({ hook_event_name: "SessionEnd", reason: "clear" });
  expect(await server.invoke("read", { message_id, callId })).toBeUndefined();
  const state = JSON.parse(readFileSync(file, "utf8"));
  expect(state.members.find(m => m.id === server.joined.participant).status).toBe("ended");
  expect(state.messages[0].recipients[0].read).toBe(false);
});

test("a mailbox filled before clear support keeps the first approval and read receipts", () => {
  const { cwd, clock, api, ask, file, fill, project } = capacity();
  const { message_id } = api.message(alpha, { ...ask, text: "x".repeat(128), request: false });
  participate(cwd, true, clock);
  project.edit(s => { s.members[0].route = "a".repeat(64); s.members[1].route = "b".repeat(64); });
  const state = fillBeforeClear(file, fill);
  const call = { name: "read", server: "claude", key: message_id, text: null };
  const id = project.edit((s, now) => issue(s.permits = [], s.members[1], newId(), call, now));
  expect(readFileSync(file).length).toBeLessThanOrEqual(8 * 1024 * 1024);
  expect(project.edit(s => consume(s.permits, s.members[1], id, call))).toBeDefined();
  expect(api.read(beta, message_id).text).toBe(state.messages[0].text);
  project.edit(s => { s.messages[0].text = s.messages[0].text.slice(1); });
  expect(() => project.edit(s => { s.messages[0].text += "x"; })).toThrow("unavailable");
});

test("snapshots filled before the first approval was reserved can shrink without growing again", () => {
  const { file, fill, project, api, ask } = capacity();
  api.message(alpha, { ...ask, text: "x".repeat(128), request: false });
  fill(0);
  const state = JSON.parse(readFileSync(file, "utf8"));
  state.messages[0].text += "x".repeat(permitReserve());
  writeFileSync(file, JSON.stringify(state) + "\n");
  project.edit(s => { s.messages[0].text = s.messages[0].text.slice(1); });
  expect(occupied(file)).toBe(8 * 1024 * 1024 + permitReserve() - 1);
  expect(() => project.edit(s => { s.messages[0].text += "x"; })).toThrow("unavailable");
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

test("a full snapshot still admits a wake claim for each recipient", () => {
  const { api, ask, file, project, fill } = capacity();
  const { message_id, recipients } = api.message(alpha, { ...ask, text: "x".repeat(128), to: "project" });
  const growth = recipients.length * (JSON.stringify(message_id).length - "false".length);
  expect(() => fill(growth - 1)).toThrow();
  fill(growth);
  project.edit((s) => {
    for (const r of recipients)
      expect(wakeRequest(s, s.members.find(m => m.id === r.participant), { id: message_id, attempt: newId() })).toBe(message_id);
  });
  expect(occupied(file)).toBe(8 * 1024 * 1024);
  expect(api.status(alpha, message_id).recipients.every(r => r.wake === "uncertain")).toBe(true);
});

test("a full snapshot still allows cancellation of a refused continuation", () => {
  const { api, start, a, key, file, project, fill } = capacity(), w = spec("writer", "a");
  start(alpha, w);
  const text = "x".repeat(128);
  const reply_to = api.message(worker(w), { key: key(), to: a, text, request: true }).message_id;
  api.read(alpha, reply_to);
  const { result, notice } = publish(project, alpha, { key: key(), reply_to, text, run: w.run, kind: "other" }, () => 1);
  expect(finish(project, notice.attempt, "unclaimed").continuation).toBe("refused");
  expect(() => fill(1)).toThrow();
  fill(2);
  expect(api.cancel(alpha, result.message_id).continuation).toBe("cancelled");
  expect(occupied(file)).toBe(8 * 1024 * 1024);
});

test("withdrawing a short request can move its expiry inside the retry window", () => {
  const { api, ask, advance, project, fill } = capacity();
  const request = { ...ask, text: "x" };
  const { message_id } = api.message(alpha, request);
  // Enough for the wake alone. Cancellation can also require a digest at day seven.
  expect(() => fill(35)).toThrow();
  fill(128);
  project.edit(s => expect(wakeRequest(s, s.members.find(m => m.id === ask.to), { id: message_id, attempt: newId() })).toBe(message_id));
  expect(api.cancel(alpha, message_id).recipients[0].withdrawn).toBe(true);
  advance(7 * day);
  expect(api.message(alpha, request)).toMatchObject({ message_id, recipients: [{ expired: true }] });
});

test("a full snapshot admits the reserved worker and a conflicting instance still suspends delivery", () => {
  const { api, reserve, fill, file } = capacity(), w = spec("worker", "a");
  const participant = reserve(alpha, w);
  fill(0);
  expect(api.join(worker(w))).toEqual({ participant, state: "pending" });
  api.launch(alpha, w.run, "uncertain");
  expect(api.join({ ...alpha, instance: "other" }).state).toBe("conflict");
  expect(() => api.inbox(alpha)).toThrow();
  expect(readFileSync(file).length).toBeLessThanOrEqual(8 * 1024 * 1024);
});

test("a full project can resolve repeated conflicts and still reject each predecessor after reopening", () => {
  const { api, open, fill, file } = capacity();
  fill(0);
  let current = alpha;
  for (const instance of ["second", "third"]) {
    const next = { ...alpha, instance };
    expect(api.join(next).state).toBe("conflict");
    expect(() => api.inbox(current)).toThrow();
    expect(() => api.inbox(next)).toThrow();
    expect(open().join(next, current.instance).state).toBe("joined");
    expect(() => open().join(current)).toThrow();
    expect(open().inbox(next)).toEqual([]);
    expect(readFileSync(file).length).toBeLessThanOrEqual(8 * 1024 * 1024);
    current = next;
  }
  expect(() => open().join(alpha)).toThrow();
});

test("a full snapshot can record a failed worker turn and its final drain", async () => {
  const { api, start, fill, file } = capacity(), w = spec("writer", "b");
  start(alpha, w);
  fill(0);
  writeFileSync(join(recordStore().runDir(w.name), "state.json"), JSON.stringify({
    format: 1, state: "failed", session_id: w.session, gen: Number.MAX_SAFE_INTEGER,
    turn: 1, turns: [{ turn: 1, outcome: "failed" }],
  }));
  expect((await api.wait(alpha)).workers[0]).toMatchObject({ notice: true, turns: [{ turn: 1, outcome: "failed" }] });
  api.leave(worker(w));
  expect((await api.wait(alpha)).workers[0].turns).toEqual([]);
  expect((await api.wait(alpha)).workers).toEqual([]);
  expect(readFileSync(file).length).toBeLessThanOrEqual(8 * 1024 * 1024);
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
