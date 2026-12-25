import { expect } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { claudeSession, participate } from "../../src/teams/claude-session.ts";
import { messageKey } from "../../src/teams/mail.ts";
import { alpha, beta, fill, fixture, spec, test } from "./fixture.mjs";

function setup() {
  const f = fixture(), { cwd, clock, api } = f;
  const session = crypto.randomUUID();
  const env = { HC_TERMINAL_ID: "t7", HC_TERMINAL_SOCKET: "local-socket", CLAUDE_CODE_SESSION_ID: session, CLAUDE_CODE_ENTRYPOINT: "cli" };
  const terminal = { address: "t7", state: "live", parent: null, status: { state: "idle" },
    foreground: { cwd, pid: process.ppid, name: "claude", argv: ["claude", "private argument"] } };
  const run = async () => ({ code: 0, out: JSON.stringify(terminal), err: "" });
  const open = (options = {}) => claudeSession(cwd, { clock, env, run, ...options });
  const start = { cwd, session_id: session, hook_event_name: "SessionStart", source: "startup" };
  const end = { cwd, session_id: session, hook_event_name: "SessionEnd" };
  const event = (name, args = {}) => ({ cwd, session_id: session, hook_event_name: "PreToolUse",
    tool_name: "mcp__routr__" + name, tool_input: args });
  const owner = api.join(alpha).participant;
  api.join(beta);
  expect(open()).toBeUndefined();
  participate(cwd, true, clock);
  const hook = (event) => open().hook(event);
  async function connect() {
    await hook(start);
    const server = await open().connect();
    expect(server).toBeDefined();
    const ask = (sender, text) => api.message(sender, {
      key: messageKey(clock()), to: server.joined.participant, request: true, text,
    }).message_id;
    const approve = async (name, args = {}) => ({ ...args, callId: await hook(event(name, args)) });
    const use = async (name, args) => server.invoke(name, await approve(name, args));
    return { server, ask, approve, use };
  }
  return { ...f, env, terminal, owner, open, run, start, end, session, event, hook, connect };
}

test("a session needs both endpoints, one verified terminal and a single fresh startup", async () => {
  const { open, hook, start, end, env, terminal, api, peer, clock, file, session } = setup();
  const early = open();
  expect(await early.connect()).toBeUndefined();
  for (const extra of [{ agent_id: "native" }, { team_name: "" }, { source: "resume" }, { cwd: peer }, { session_id: crypto.randomUUID() }])
    await hook({ ...start, ...extra });
  expect(await early.connect()).toBeUndefined();
  for (const extra of [{ ROUTR_WORKER: "1" }, { HC_TERMINAL_ID: "remote/t7" }, { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" }])
    expect(open({ env: { ...env, ...extra } })).toBeUndefined();
  await hook(start);
  expect(api.roster(alpha)).toHaveLength(2);
  expect(await open({ env: { ...env, HC_TERMINAL_SOCKET: "other" } }).connect()).toBeUndefined();
  const other = claudeSession(peer, { clock, env, run: async () => ({ code: 0, out: JSON.stringify({
    ...terminal, foreground: { ...terminal.foreground, cwd: peer },
  }) }) });
  expect(await other.connect()).toBeUndefined();
  const joined = (await Promise.all([early.connect(), open().connect()])).filter(Boolean);
  expect(joined).toHaveLength(1);
  expect(joined[0].joined.leads).toHaveLength(2);
  await hook(start);
  expect(await open().connect()).toBeUndefined();
  expect(api.roster(alpha)).toHaveLength(3);
  for (const text of [session, env.HC_TERMINAL_SOCKET, "private argument", start.cwd])
    expect(readFileSync(file, "utf8")).not.toContain(text);
  await hook({ ...end, agent_id: "native" });
  expect(api.roster(alpha)).toHaveLength(3);
  joined[0].disconnect();
  expect(api.roster(alpha)).toHaveLength(3);
  await hook(end);
  await hook(end);
  expect(api.roster(alpha)).toHaveLength(2);
  await hook(start);
  expect(await open().connect()).toBeUndefined();
});

test("an end during verification, expiry and an unresolved worker reservation cannot leave a lead", async () => {
  const { open, run, hook, start, end, api, advance, reserve, session } = setup();
  const paused = Promise.withResolvers(), checking = Promise.withResolvers();
  const pending = open({ run: async () => { checking.resolve(); await paused.promise; return run(); } }).hook(start);
  await checking.promise;
  await hook(end);
  paused.resolve();
  await pending;
  expect(await open().connect()).toBeUndefined();
  await hook(start);
  advance(10_000);
  expect(await open().connect()).toBeUndefined();
  await hook(start);
  reserve(alpha, { ...spec("writer", "b"), session });
  expect(await open().connect()).toBeUndefined();
  expect(api.roster(alpha).map(m => m.role)).toEqual(["lead", "lead", "worker"]);
});

test("only an independent foreground session may approve or use a call", async () => {
  const { open, terminal, hook, event, connect, env } = setup();
  const { server, approve } = await connect();
  const fg = terminal.foreground;
  for (const override of [{ parent: "t2" }, { state: "finished" }, { address: "t8" }, { status: "blocked" },
    { foreground: null }, ...[{ pid: process.ppid + 1 }, { name: "other" }, { cwd: "/" }, { argv: [] },
      { argv: ["claude", "-p"] }, { argv: ["claude", "--output-format=json"] }, { argv: ["claude", "--input-format"] }]
      .map(change => ({ foreground: { ...fg, ...change } }))]) {
    const prior = { ...terminal }, grant = await approve("requests");
    Object.assign(terminal, override);
    expect(await hook(event("requests"))).toBeUndefined();
    expect(await server.invoke("requests", grant)).toBeUndefined();
    Object.assign(terminal, prior);
  }
  const grant = await approve("requests");
  env.ROUTR_WORKER = "1";
  expect(open()).toBeUndefined();
  expect(await server.invoke("requests", grant)).toBeUndefined();
});

test("an explicit reply reaches only the selected sender and no approval survives withdrawal", async () => {
  const { connect, hook, event, api, cwd, file, open, start, session, clock } = setup();
  const { server, ask, approve, use } = await connect();
  const a = ask(alpha, "first private ticket"), b = ask(beta, "selected ticket");
  const args = { message_id: b }, reply = { reply_to: b, text: "private answer" };
  const list = await use("requests");
  expect(list.map(m => m.message_id)).toEqual([a,b]);
  expect(JSON.stringify(list)).not.toContain("ticket");
  for (const e of [event("reply", reply), event("inbox"), event("answer", { text: "x" }), event("requests", null),
    event("read", { ...args, callId: "injected" }), { ...event("read", args), parent_thread_id: session }])
    expect(await hook(e)).toBeUndefined();
  const wrong = await approve("read", args);
  expect(await server.invoke("read", { ...wrong, message_id: a })).toBeUndefined();
  expect(await server.invoke("read", wrong)).toBeUndefined();
  expect((await use("read", args)).correspondence).toBe("selected ticket");
  const grant = await approve("reply", reply);
  for (const secret of [grant.callId, reply.text]) expect(readFileSync(file, "utf8")).not.toContain(secret);
  participate(cwd, true, clock);
  const answer = await server.invoke("reply", grant);
  expect(await server.invoke("reply", grant)).toBeUndefined();
  expect(api.read(beta, answer.message_id).text).toBe(reply.text);
  expect(api.status(alpha, a).recipients[0]).toMatchObject({ read: false, answer: null });
  const pending = await approve("read", { message_id: a }), old = open();
  participate(cwd, false, clock);
  expect(open()).toBeUndefined();
  participate(cwd, true, clock);
  await old.hook(start);
  expect(await open().connect()).toBeUndefined();
  expect(await server.invoke("read", pending)).toBeUndefined();
  expect(api.status(alpha, a).recipients[0].read).toBe(false);
  expect(api.roster(alpha)).toHaveLength(2);
});

test("corrupt or duplicated startup evidence is refused without rewriting the snapshot", async () => {
  const { hook, start, file, open } = setup();
  await hook(start);
  const original = JSON.parse(readFileSync(file, "utf8")), p = original.participation;
  for (const bad of [null, { ...p, generation: "" }, { ...p, starts: [...p.starts, ...p.starts] },
    { ...p, starts: [{ ...p.starts[0], ready: 1 }] }]) {
    const raw = JSON.stringify({ ...original, participation: bad });
    writeFileSync(file, raw);
    expect(open).toThrow("unavailable");
    expect(readFileSync(file, "utf8")).toBe(raw);
  }
});

test("a failed reply spends its approval even when the inbox has room on replay", async () => {
  const { connect, owner, api, cwd, clock } = setup();
  const { server, ask, approve, use } = await connect();
  const reply_to = ask(alpha, "question");
  await use("read", { message_id: reply_to });
  const grant = await approve("reply", { reply_to, text: "message" });
  const first = fill(cwd, clock, owner);
  expect(await server.invoke("reply", grant)).toBeUndefined();
  api.cancel(beta, first);
  expect(await server.invoke("reply", grant)).toBeUndefined();
  expect(api.status(alpha, reply_to).recipients[0].answer).toBeNull();
  expect(await use("reply", { reply_to, text: "message" })).toHaveProperty("message_id");
});
