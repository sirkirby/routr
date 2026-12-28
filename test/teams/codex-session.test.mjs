import { dirname, join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { codexHook, codexStdio } from "../../src/teams/stdio.ts";
import { expect } from "bun:test";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { permitLifetime } from "../../src/teams/permits.ts";
import { automatic, excludeProject, projectStore } from "../../src/teams/store.ts";
import { codexSession } from "../../src/teams/codex-session.ts";
import { messageKey } from "../../src/teams/mail.ts";
import { alpha, beta, fixture, test } from "./fixture.mjs";

function client(f, session = crypto.randomUUID(), env = {}) {
  const { peer: cwd, clock } = f;
  const server = codexSession(cwd, { env, clock });
  const hook = (hook_event_name, extra = {}) => server?.hook({ hook_event_name, cwd, session_id: session, ...extra });
  const start = extra => hook("SessionStart", { source: "startup", ...extra });
  const prompt = () => hook("UserPromptSubmit");
  const prepare = (name, input = {}) => {
    const callId = "call_" + crypto.randomUUID(), turn_id = crypto.randomUUID();
    const turn = { session_id: session, thread_id: session, turn_id };
    const metadata = { callId, "x-codex-turn-metadata": turn };
    return {
      callId, turn_id, turn, metadata,
      approve: extra => hook("PreToolUse", { tool_name: "mcp__routr__" + name, tool_input: input, tool_use_id: callId, turn_id, ...extra }),
      invoke: (params = input, meta = metadata, signal) => server?.invoke(name, params, meta, signal),
    };
  };
  const use = async (name, input) => {
    const action = prepare(name, input);
    expect(await action.approve()).toBeUndefined();
    return action.invoke();
  };
  return { session, hook, prompt, start, prepare, use };
}

test("the first prompt learns of peers and later prompts report changes once, with no correspondence in the hook", async () => {
  const f = fixture(), a = client(f), b = client(f);
  automatic(true, "codex");
  f.api.join(alpha);
  f.api.describe(alpha, "private fixture description");
  const context = (await a.start()).hookSpecificOutput;
  expect(context.hookEventName).toBe("SessionStart");
  expect(context.additionalContext).not.toContain("private fixture");
  expect(await a.prompt()).toBeUndefined();
  expect(await b.start()).toBeDefined();
  expect((await a.prompt()).hookSpecificOutput.additionalContext).toContain("roster");
  expect(await a.prompt()).toBeUndefined();
  const roster = await a.use("roster");
  expect(roster.members).toHaveLength(3);
  expect(await a.use("describe", { description: "editing" })).toEqual({ described: true });
  expect((await b.prompt()).hookSpecificOutput.additionalContext).toContain("roster");
  const msg = await a.use("message", { to: "project", text: "fixture payload", key: roster.key, request: false });
  expect(msg.recipients).toHaveLength(2);
  const notice = (await b.prompt()).hookSpecificOutput.additionalContext;
  expect(notice).toContain("inbox");
  expect(notice).not.toContain("fixture payload");
  expect(await b.prompt()).toBeUndefined();
  const list = await b.use("inbox");
  expect(list).toMatchObject([{ read: false, acknowledged: false }]);
  expect(await b.use("read", { message_id: list[0].message_id })).toMatchObject({ correspondence: "fixture payload" });
  expect((await a.use("status", { message_id: msg.message_id })).recipients.filter(r => r.read && !r.acknowledged)).toHaveLength(1);
  await b.hook("SessionEnd");
  expect((await a.use("roster")).members).toHaveLength(2);
  expect(await b.start()).toBeUndefined();
});

test("a shared client must match the approved tool, arguments, thread, turn and call once", async () => {
  const f = fixture(), a = client(f), b = client(f);
  automatic(true, "codex");
  await a.start(); await b.start();
  const call = a.prepare("roster");
  expect(await call.invoke()).toBeUndefined();
  await call.approve();
  const meta = turn => ({ ...call.metadata, "x-codex-turn-metadata": { ...call.turn, ...turn } });
  for (const other of [{}, { ...call.metadata, callId: "wrong" }, meta({ thread_id: b.session }),
    meta({ parent_thread_id: b.session }), meta({ session_id: b.session, thread_id: b.session }), meta({ turn_id: "other" })]) {
    expect(await call.invoke({}, other)).toBeUndefined();
  }
  expect(await call.invoke({ callId: call.callId })).toBeUndefined();
  expect(await call.invoke()).toBeDefined();
  expect(await call.invoke()).toBeUndefined();
  const changed = a.prepare("describe", { description: "expected" });
  await changed.approve();
  expect(await changed.invoke({ description: "other" })).toBeUndefined();
  expect(await changed.invoke()).toBeUndefined();
  const wrong = a.prepare("roster");
  await wrong.approve({ tool_name: "mcp__routr__inbox" });
  expect(await wrong.invoke()).toBeUndefined();
  const expired = a.prepare("roster");
  await expired.approve();
  f.advance(permitLifetime);
  expect(await expired.invoke()).toBeUndefined();
  const stored = readFileSync(f.file, "utf8");
  for (const privateId of [a.session, call.turn_id, call.callId]) expect(stored).not.toContain(privateId);
});

test("an excluded project, changed installation or ended session drops pending approvals", async () => {
  for (const kind of ["end", "exclude", "disable"]) {
    const f = fixture(), a = client(f);
    automatic(true, "codex");
    f.api.join(alpha);
    await a.start();
    const call = a.prepare("message", { key: messageKey(f.clock()), text: "obsolete", request: false, to: "project" });
    await call.approve();
    if (kind === "end") await a.hook("SessionEnd");
    if (kind === "exclude") { excludeProject(f.cwd, true, f.clock); excludeProject(f.peer, false, f.clock); }
    if (kind === "disable") { automatic(false, "codex"); automatic(true, "codex"); }
    expect(await call.invoke()).toBeUndefined();
    expect(f.api.inbox(alpha)).toEqual([]);
    expect(await a.start()).toBeUndefined();
    expect(await client(f).start()).toBeDefined();
  }
});

test("sessions on one server exchange a private question and answer that a third session cannot read or answer", async () => {
  const f = fixture(), a = client(f), b = client(f), c = client(f);
  automatic(true, "codex");
  for (const each of [a, b, c]) expect(await each.start()).toBeDefined();
  const roster = await a.use("roster"), mine = roster.participant;
  const to = (await b.use("roster")).participant;
  expect(new Set([mine, to, (await c.use("roster")).participant]).size).toBe(3);
  const asked = await a.use("message", { key: roster.key, to, request: true, text: "private fixture question" });
  expect(asked.recipients.map(r => r.participant)).toEqual([to]);
  // The addressed session hears of it at its next prompt. The other hears nothing.
  expect((await b.prompt()).hookSpecificOutput.additionalContext).toContain("inbox");
  expect(await c.prompt()).toBeUndefined();
  for (const [name, input] of [["read", { message_id: asked.message_id }], ["ack", { message_id: asked.message_id }],
    ["status", { message_id: asked.message_id }], ["reply", { reply_to: asked.message_id, text: "not mine" }]])
    expect(await c.use(name, input)).toBeUndefined();
  expect(await c.use("inbox")).toEqual([]);
  expect(await c.use("requests")).toEqual([]);
  // The other session's own approval cannot carry the addressed session's identity.
  const forged = c.prepare("read", { message_id: asked.message_id });
  await forged.approve();
  const theirs = b.prepare("read", { message_id: asked.message_id });
  expect(await forged.invoke(undefined, theirs.metadata)).toBeUndefined();
  expect(await b.use("requests")).toMatchObject([{ message_id: asked.message_id, read: false }]);
  expect(await b.use("read", { message_id: asked.message_id })).toMatchObject({ correspondence: "private fixture question" });
  const answer = await b.use("reply", { reply_to: asked.message_id, text: "private fixture answer" });
  expect(answer).toMatchObject({ reply_to: asked.message_id });
  expect(await a.use("status", { message_id: asked.message_id })).toMatchObject({ recipients: [{ participant: to, answer: answer.message_id }] });
  expect(await c.use("read", { message_id: answer.message_id })).toBeUndefined();
  expect((await a.prompt()).hookSpecificOutput.additionalContext).toContain("inbox");
  expect(await a.use("read", { message_id: answer.message_id })).toMatchObject({ correspondence: "private fixture answer" });
  expect(JSON.stringify(await c.use("inbox"))).not.toContain("private fixture");
});

test("unmarked fresh starts join automatically, explicit children, workers and unfamiliar resumes stay out", async () => {
  const f = fixture(), a = client(f);
  expect(await a.start()).toBeUndefined();
  automatic(true, "codex");
  f.api.join(beta);
  for (const extra of [{ cwd: f.cwd }, { agent_id: "sub" }, { source: "resume" }, { source: "fork" }, { parent_thread_id: null },
    { session_id: "missing" }, { agent_type: "child" }]) expect(await client(f).start(extra)).toBeUndefined();
  expect(await client(f, crypto.randomUUID(), { ROUTR_WORKER: "1" }).start()).toBeUndefined();
  expect(f.api.roster(beta)).toHaveLength(1);
  expect(await a.start()).toBeDefined();
  expect(await a.start()).toBeUndefined();
  expect(f.api.roster(beta)).toHaveLength(2);
});

test("one MCP stream discovers project tools before startup and serves separate leads without sharing approvals", async () => {
  const f = fixture(), a = client(f), b = client(f);
  const input = new PassThrough(), output = [];
  const options = { env: {}, clock: f.clock };
  const running = codexStdio(f.peer, input, async line => { output.push(JSON.parse(line)); }, options);
  let id = 0;
  async function rpc(method, params = {}) {
    input.write(JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n");
    for (let i = 0; !output.length && i < 100; i++) await Bun.sleep(5);
    const reply = output.shift();
    expect(reply?.id).toBe(id);
    return reply;
  }
  try {
    await rpc("initialize", { protocolVersion: "2025-11-25", clientInfo: { name: "fixture", version: "1" }, capabilities: {} });
    input.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    expect((await rpc("tools/list")).result.tools).toEqual([]);
    automatic(true, "codex");
    const { tools } = (await rpc("tools/list")).result;
    expect(tools.map(t => t.name).sort()).toEqual(["ack", "cancel", "describe", "inbox", "message", "read", "reply", "requests", "roster", "status"]);
    expect(JSON.stringify(tools)).not.toContain("callId");
    expect(JSON.stringify(tools)).not.toContain("worker");
    f.api.join(alpha);
    expect(f.api.roster(alpha)).toHaveLength(1);
    const context = [];
    const event = { hook_event_name: "SessionStart", session_id: a.session, cwd: f.peer, source: "startup" };
    await codexHook(f.peer, Readable.from([Buffer.from(JSON.stringify(event))]), async line => context.push(JSON.parse(line)), options);
    expect(context[0].hookSpecificOutput.hookEventName).toBe("SessionStart");
    await b.start();
    const call = a.prepare("roster");
    await call.approve();
    const params = { name: "roster", arguments: {}, _meta: call.metadata };
    const wrong = { ...call.metadata, "x-codex-turn-metadata": { ...call.turn, session_id: b.session, thread_id: b.session } };
    expect((await rpc("tools/call", { ...params, _meta: wrong })).result.isError).toBe(true);
    const result = (await rpc("tools/call", params)).result;
    expect(JSON.parse(result.content[0].text).members).toHaveLength(3);
    expect((await rpc("tools/call", params)).result.isError).toBe(true);
    expect((await rpc("tools/call", { ...params, name: "launch_worker" })).error.code).toBe(-32602);
    excludeProject(f.cwd, true, f.clock);
    expect((await rpc("tools/list")).result.tools).toEqual([]);
  } finally {
    input.end();
    await running;
  }
});

test("explicit child markers and conflicting thread IDs cannot authorize a call", async () => {
  const f = fixture(), a = client(f);
  automatic(true, "codex");
  await a.start();
  const call = a.prepare("roster");
  await call.approve({ thread_id: crypto.randomUUID() });
  expect(await call.invoke()).toBeUndefined();
  for (const k of ["agent_id", "agent_type", "team_name", "forked_from_id", "parent_session_id", "parent_thread_id"]) {
    const next = a.prepare("roster");
    await next.approve();
    expect(await next.invoke({}, { ...next.metadata, "x-codex-turn-metadata": { ...next.turn, [k]: "child" } })).toBeUndefined();
  }
});

test("a Codex UUID has one identity across reservations, starts and ends", async () => {
  const f = fixture(), a = client(f);
  automatic(true, "codex");
  f.api.join(alpha);
  const session = "ace00000-0011-4433-8888-123456789abc";
  f.reserve(alpha, { name: "assigned", run: "6".repeat(32), harness: "codex", session, isolated: true });
  expect(await client(f, session.toUpperCase()).start()).toBeUndefined();
  await a.start();
  const call = a.prepare("roster");
  await call.approve();
  await a.hook("SessionEnd", { session_id: a.session.toUpperCase() });
  expect(await call.invoke()).toBeUndefined();
  expect(await client(f, a.session.toUpperCase()).start()).toBeUndefined();
});

test("a refused Codex call cannot spend its approval again after contention clears", async () => {
  const f = fixture(), a = client(f);
  automatic(true, "codex");
  await a.start();
  const call = a.prepare("roster"), guard = f.file + ".takeover";
  await call.approve();
  writeFileSync(guard, String(process.pid));
  const pending = call.invoke();
  try { await Bun.sleep(2000); }
  finally { unlinkSync(guard); }
  expect(await pending).toBeUndefined();
  expect(await call.invoke()).toBeUndefined();
  expect(await a.use("roster")).toBeDefined();
});

test("each harness has its own opt-in and changing one leaves the other session intact", async () => {
  const f = fixture(), a = client(f);
  automatic(true);
  expect(await a.start()).toBeUndefined();
  const project = projectStore(f.peer, f.clock);
  const generation = () => project.edit(s => s.participation?.generation);
  const original = generation();
  expect(original).toBeString();
  automatic(true, "codex");
  expect(await a.start()).toBeDefined();
  expect(generation()).toBe(original);
  automatic(false);
  expect(generation()).toBeUndefined();
  expect(await a.use("roster")).toBeDefined();
  automatic(true);
  const next = generation();
  expect(next).not.toBe(original);
  const pending = a.prepare("roster");
  await pending.approve();
  automatic(false, "codex");
  expect(await pending.invoke()).toBeUndefined();
  expect(generation()).toBe(next);
  expect(await client(f).start()).toBeUndefined();
  expect(automatic()).toBe(true);
});

test("a damaged Claude setting leaves Codex approvals and exclusion available", async () => {
  const f = fixture(), a = client(f);
  automatic(true);
  automatic(true, "codex");
  await a.start();
  const call = a.prepare("roster");
  await call.approve();
  writeFileSync(join(dirname(f.file), "automatic.json"), "damaged");
  expect(await call.invoke()).toBeDefined();
  expect(excludeProject(f.cwd, true, f.clock)).toBe(true);
  expect(await a.start()).toBeUndefined();
});

test("reading an earlier shared enrollment retires only the legacy announcement address", async () => {
  const f = fixture(), a = client(f);
  automatic(true);
  automatic(true, "codex");
  f.api.join(alpha);
  const second = f.api.join(beta).participant;
  await a.start();
  const sent = f.api.message(alpha, { to: "project", request: false, text: "pending", key: messageKey(f.clock()) });
  const old = JSON.parse(readFileSync(f.file, "utf8"));
  delete old.codex;
  const first = old.participation.generation;
  writeFileSync(f.file, JSON.stringify(old));
  automatic(false, "codex");
  expect(f.api.inbox(beta)).toMatchObject([{ message_id: sent.message_id }]);
  expect(f.api.roster(alpha).map(m => m.participant)).toContain(second);
  const state = JSON.parse(readFileSync(f.file, "utf8"));
  expect(state.participation.generation).toBe(first);
  expect(state.members.find(m => m.announcements).status).toBe("ended");
  expect(await a.use("roster")).toBeUndefined();
  expect(excludeProject(f.cwd, true, f.clock)).toBe(true);
});

test("a broken hook output leaves the roster and message signal for the next prompt", async () => {
  const f = fixture(), a = client(f);
  automatic(true, "codex");
  await a.start();
  f.api.join(alpha);
  const send = () => f.api.message(alpha, { key: messageKey(f.clock()), to: "project", request: false, text: "pending" });
  send();
  const event = { hook_event_name: "UserPromptSubmit", session_id: a.session, cwd: f.peer };
  const deliver = write => codexHook(f.peer, Readable.from([Buffer.from(JSON.stringify(event))]), write, { clock: f.clock, env: {} });
  await deliver(async () => { throw new Error("broken pipe"); });
  const lines = [];
  await deliver(async line => { lines.push(line); send(); });
  expect(lines[0]).toContain("roster");
  expect(lines[0]).toContain("inbox");
  expect((await a.prompt()).hookSpecificOutput.additionalContext).toContain("inbox");
  expect(await a.prompt()).toBeUndefined();
});

test("closing a busy stream discards its pending approval before another connection can replay it", async () => {
  const f = fixture(), a = client(f);
  automatic(true, "codex");
  await a.start();
  const prepared = a.prepare("describe", { description: "cancelled" });
  await prepared.approve();
  const guard = f.file + ".takeover", controller = new AbortController();
  writeFileSync(guard, String(process.pid));
  const pending = prepared.invoke(undefined, undefined, controller.signal);
  try { controller.abort(); await Bun.sleep(50); }
  finally { unlinkSync(guard); }
  expect(await pending).toBeUndefined();
  const replacement = codexSession(f.peer, { clock: f.clock, env: {} });
  expect(await replacement.invoke("describe", { description: "cancelled" }, prepared.metadata)).toBeUndefined();
  expect(readFileSync(f.file, "utf8")).not.toContain("cancelled");
});

test("a Codex endpoint never interprets a worker operation", async () => {
  const { codexProtocol } = await import("../../src/teams/protocol.ts");
  const server = codexProtocol(undefined);
  await server.respond({ jsonrpc: "2.0", id: 1, method: "initialize", params: {
    clientInfo: { name: "fixture", version: "1" }, capabilities: {}, protocolVersion: "2025-11-25",
  } });
  await server.respond({ jsonrpc: "2.0", method: "notifications/initialized" });
  const result = await server.respond({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "reply_and_notify", arguments: {} } });
  expect(result.error?.code).toBe(-32602);
  await server.close();
});

test("a failed approval write cannot authorize the same shared Codex call again", async () => {
  const f = fixture(), a = client(f);
  automatic(true, "codex");
  await a.start();
  const call = a.prepare("roster"), tmp = f.file + ".tmp." + process.pid;
  await call.approve();
  writeFileSync(tmp, "occupied");
  const refused = call.invoke();
  await Bun.sleep(20);
  unlinkSync(tmp);
  expect(await refused).toBeUndefined();
  expect(await call.invoke()).toBeUndefined();
  expect(await a.use("roster")).toBeDefined();
});
