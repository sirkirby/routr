import { PassThrough, Readable } from "node:stream";
import { teamHook, teamServer } from "../../src/teams/stdio.ts";
import { loadLead } from "../../src/teams/leads.ts";
import { expect } from "bun:test";
import { leadCommand } from "../../src/teams/lead-command.ts";
import { codexSession } from "../../src/teams/codex-session.ts";
import { alpha, beta, fixture, test } from "./fixture.mjs";
import { Refused } from "../../src/teams/mail-input.ts";

function client(f, session = crypto.randomUUID(), env = {}, server = codexSession(f.peer, { env, clock: f.clock })) {
  const { peer: cwd } = f;
  const hook = (hook_event_name, extra = {}) => server?.hook({ hook_event_name, cwd, session_id: session, ...extra });
  const start = extra => hook("SessionStart", { source: "startup", ...extra });
  const prompt = () => hook("UserPromptSubmit");
  const turn = { session_id: session, thread_id: session };
  const metadata = { "x-codex-turn-metadata": turn };
  const use = (name, input = {}, meta = metadata) => server?.invoke(name, input, meta);
  return { session, hook, prompt, start, turn, metadata, use };
}

test("the first prompt learns of peers and later prompts report changes once, with no correspondence in the hook", async () => {
  const f = fixture(), a = client(f), b = client(f);
  f.api.join(alpha);
  f.api.describe(alpha, "private fixture description");
  const context = (await a.start()).hookSpecificOutput;
  expect(context.hookEventName).toBe("SessionStart");
  expect(context.additionalContext).not.toContain("private fixture");
  expect(await a.prompt()).toBeUndefined();
  expect(await b.start()).toBeDefined();
  expect((await a.prompt()).hookSpecificOutput.additionalContext).toContain("routr team");
  expect(await a.prompt()).toBeUndefined();
  const roster = await a.use("roster");
  expect(roster.members).toHaveLength(3);
  expect(await a.use("describe", { description: "editing" })).toEqual({ described: true });
  expect((await b.prompt()).hookSpecificOutput.additionalContext).toContain("routr team");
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
  expect(await b.start({ source: "resume" })).toBeDefined();
});

test("sessions on one server exchange a private question and answer that a third session cannot read or answer", async () => {
  // One server object answers all three, as one shared Codex process does.
  const f = fixture(), shared = codexSession(f.peer, { env: {}, clock: f.clock });
  const [a, b, c] = [1, 2, 3].map(() => client(f, undefined, {}, shared));
  for (const each of [a, b, c]) expect(await each.start()).toBeDefined();
  const roster = await a.use("roster"), mine = roster.participant;
  const to = (await b.use("roster")).participant;
  expect(new Set([mine, to, (await c.use("roster")).participant]).size).toBe(3);
  const asked = await a.use("message", { key: roster.key, to, request: true, text: "private fixture question" });
  expect(asked.recipients.map(r => r.participant)).toEqual([to]);
  // The addressed session hears of it at its next prompt. The other hears nothing.
  expect((await b.prompt()).hookSpecificOutput.additionalContext).toContain("inbox");
  expect(await c.prompt()).toBeUndefined();
  // Another's message is refused in the very words of one that does not exist, so a guess learns nothing.
  const refusedAlike = async (name, input, id) => {
    const theirs = await c.use(name, input(id));
    expect([theirs instanceof Refused, theirs]).toEqual([true, await c.use(name, input("0".repeat(32)))]);
  };
  for (const name of ["read", "ack", "status"]) await refusedAlike(name, message_id => ({ message_id }), asked.message_id);
  await refusedAlike("reply", reply_to => ({ reply_to, text: "not mine" }), asked.message_id);
  expect(await c.use("inbox")).toEqual([]);
  expect(await c.use("requests")).toEqual([]);
  expect(await b.use("requests")).toMatchObject([{ message_id: asked.message_id, read: false }]);
  expect(await b.use("read", { message_id: asked.message_id })).toMatchObject({ correspondence: "private fixture question" });
  const answer = await b.use("reply", { reply_to: asked.message_id, text: "private fixture answer" });
  expect(answer).toMatchObject({ reply_to: asked.message_id });
  expect(await a.use("status", { message_id: asked.message_id })).toMatchObject({ recipients: [{ participant: to, answer: answer.message_id }] });
  for (const name of ["read", "ack", "status"]) await refusedAlike(name, message_id => ({ message_id }), answer.message_id);
  expect((await a.prompt()).hookSpecificOutput.additionalContext).toContain("inbox");
  expect(await a.use("read", { message_id: answer.message_id })).toMatchObject({ correspondence: "private fixture answer" });
  expect(await c.use("inbox")).toEqual([]);
});

test("direct starts join once, explicit children and workers stay out", async () => {
  const f = fixture(), a = client(f);
  f.api.join(beta);
  for (const extra of [{ cwd: f.cwd }, { agent_id: "sub" }, { source: "fork" }, { parent_thread_id: null },
    { session_id: "missing" }, { agent_type: "child" }]) expect(await client(f).start(extra)).toBeUndefined();
  expect(await client(f, crypto.randomUUID(), { ROUTR_WORKER: "1" }).start()).toBeUndefined();
  expect(f.api.roster(beta)).toHaveLength(1);
  expect(await a.start()).toBeDefined();
  expect(await a.start()).toBeDefined();
  expect(f.api.roster(beta)).toHaveLength(2);
});

test("one MCP stream discovers project tools before startup and only serves sessions that have joined this project", async () => {
  const f = fixture(), a = client(f), b = client(f);
  const input = new PassThrough(), output = [];
  const options = { env: {}, clock: f.clock };
  const running = teamServer(await loadLead("codex"), f.peer, input, async line => { output.push(JSON.parse(line)); }, options);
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
    const { tools } = (await rpc("tools/list")).result;
    expect(tools.map(t => t.name).sort()).toEqual(["ack", "cancel", "describe", "inbox", "message", "peer_history", "peers", "read", "reply", "requests", "roster", "status", "wait"]);
    const params = { name: "roster", arguments: {}, _meta: b.metadata };
    const refused = (await rpc("tools/call", params)).result;
    expect(refused.isError).toBe(true);
    expect(refused.content[0].text).toContain("routr team");
    const shell = await leadCommand("team", [], { cwd: f.cwd, clock: f.clock, env: { CODEX_THREAD_ID: a.session } });
    expect(shell.members).toHaveLength(1);
    const roster = async _meta => JSON.parse((await rpc("tools/call", { ...params, _meta })).result.content[0].text);
    expect((await roster(a.metadata)).participant).toBe(shell.participant);
    expect((await rpc("tools/call", params)).result.isError).toBe(true);
    expect((await roster(a.metadata)).members).toHaveLength(1);
    const context = [];
    const event = { hook_event_name: "SessionStart", session_id: a.session, cwd: f.peer, source: "startup" };
    await teamHook(await loadLead("codex"), f.peer, Readable.from([Buffer.from(JSON.stringify(event))]), async line => context.push(JSON.parse(line)), options);
    expect(context[0].hookSpecificOutput.hookEventName).toBe("SessionStart");
    await b.start();
    expect((await roster(b.metadata)).participant).not.toBe(shell.participant);
    expect((await roster(a.metadata)).members).toHaveLength(2);
    expect((await rpc("tools/call", { ...params, name: "unlisted" })).error.code).toBe(-32602);
  } finally {
    input.end();
    await running;
  }
});

test("Codex calls with explicit child markers or conflicting thread IDs are refused", async () => {
  const f = fixture(), a = client(f);
  await a.start();
  const invoke = turn => a.use("roster", {}, { "x-codex-turn-metadata": turn });
  expect(await invoke({ ...a.turn, thread_id: crypto.randomUUID() })).toBeUndefined();
  expect(await invoke({ session_id: a.session })).toBeUndefined();
  expect(await invoke({ thread_id: a.session })).toBeUndefined();
  for (const k of ["agent_id", "agent_type", "team_name", "forked_from_id", "parent_session_id", "parent_thread_id"])
    expect(await invoke({ ...a.turn, [k]: "child" })).toBeUndefined();
});

test("a Codex UUID has one identity across starts and ends", async () => {
  const f = fixture(), a = client(f);
  await a.start();
  await a.hook("SessionEnd", { session_id: a.session.toUpperCase() });
  expect(await a.use("roster")).toBeUndefined();
  expect(await client(f, a.session.toUpperCase()).start({ source: "resume" })).toBeDefined();
});
