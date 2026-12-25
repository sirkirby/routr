import { PassThrough, Readable } from "node:stream";
import { claudeHook, claudeStdio } from "../../src/teams/claude-stdio.ts";
import { expect } from "bun:test";
import { hookResponse, claudeProtocol } from "../../src/teams/claude-protocol.ts";
import { claudeSession, participate } from "../../src/teams/claude-session.ts";
import { messageKey } from "../../src/teams/mail.ts";
import { ROUTR_VERSION } from "../../src/platform/version.ts";
import { alpha, fixture, test } from "./fixture.mjs";

const list = { jsonrpc: "2.0", id: 0, method: "tools/list" };
const start = { ...list, id: "hello", method: "initialize", params: {
  protocolVersion: "2025-11-25", clientInfo: { name: "fixture", version: "1" }, capabilities: {},
} };
const ready = { jsonrpc: "2.0", method: "notifications/initialized" };
const request = (name, args) => ({ ...list, id: 1, method: "tools/call", params: { name, arguments: args } });

test("MCP negotiates once, ignores notifications and refuses unavailable calls without reflecting input", async () => {
  const protocol = claudeProtocol(undefined), { respond } = protocol;
  expect(await respond(ready)).toBeUndefined();
  expect(await respond(list)).toHaveProperty("error");
  for (const bad of [null, [], { ...start, id: null }, { ...start, params: {} }, { ...start, id: {} }])
    expect(await respond(bad)).toHaveProperty("error");
  const init = await respond({ ...start, params: { ...start.params, protocolVersion: "unknown" } });
  expect(init).toMatchObject({ id: "hello", result: { protocolVersion: start.params.protocolVersion,
    serverInfo: { name: "routr", version: ROUTR_VERSION } } });
  expect(await respond(start)).toHaveProperty("error");
  expect(await respond(list)).toHaveProperty("error");
  expect(await respond(ready)).toBeUndefined();
  expect((await respond(list)).result.tools).toEqual([]);
  expect((await respond({ ...list, params: { cursor: "next" } })).error.code).toBe(-32602);
  for (const privateValue of ["private-marker", "call-identifier"]) {
    const rows = await Promise.all([respond(request("reply", { text: privateValue })),
      respond(request(privateValue, {})), respond({ ...list, method: privateValue })]);
    expect(rows[0].result.isError).toBe(true);
    expect(rows[1].error.code).toBe(-32602);
    expect(rows[2].error.code).toBe(-32601);
    expect(JSON.stringify(rows)).not.toContain(privateValue);
  }
  protocol.close();
  expect(await respond(list)).toBeUndefined();
});

async function setup() {
  const { api, cwd, clock } = fixture();
  const session = crypto.randomUUID();
  const env = { CLAUDE_CODE_SESSION_ID: session, CLAUDE_CODE_ENTRYPOINT: "cli", HC_TERMINAL_ID: "ta", HC_TERMINAL_SOCKET: "local" };
  const run = async () => ({ code: 0, out: JSON.stringify({ address: "ta", state: "live", status: "idle",
    parent: null, foreground: { pid: process.ppid, name: "claude", cwd, argv: ["claude"] } }) });
  api.join(alpha);
  participate(cwd, true, clock);
  const open = () => claudeSession(cwd, { env, run, clock });
  const hook = async data => hookResponse(await open(), { session_id: session, cwd, ...data });
  const server = claudeProtocol(await open());
  await server.respond(start);
  await server.respond(ready);
  return { cwd, clock, hook, server, api, open };
}

test("server first, exact hook permission, metadata only, repeated call and revocation", async () => {
  const { cwd, clock, hook, server, api } = await setup();
  const pending = server.respond(list);
  await hook({ hook_event_name: "SessionStart", source: "startup" });
  expect((await pending).result.tools.map(t => t.name)).toEqual(["requests", "read", "reply"]);
  const target = api.roster(alpha)[1];
  const { message_id } = api.message(alpha, { to: target.participant, key: messageKey(clock()), request: true, text: "private question" });
  async function approve(name, args, extra = {}) {
    const grant = await hook({ hook_event_name: "PreToolUse", tool_name: "mcp__routr__" + name, tool_input: args, ...extra });
    return grant?.hookSpecificOutput.updatedInput;
  }
  expect(await approve("read", { message_id }, { agent_id: "child" })).toBeUndefined();
  const meta = await server.respond(request("requests", await approve("requests", {})));
  expect(meta.result.content[0].text).toContain(message_id);
  expect(JSON.stringify(meta)).not.toContain("private question");
  const read = request("read", await approve("read", { message_id }));
  expect((await server.respond(read)).result.content[0].text).toContain("private question");
  expect((await server.respond(read)).result.isError).toBe(true);
  const reply = request("reply", await approve("reply", { reply_to: message_id, text: "held" }));
  participate(cwd, false, clock);
  expect((await server.respond(reply)).result.isError).toBe(true);
  expect((await server.respond(list)).result.tools).toEqual([]);
  expect(api.status(alpha, message_id).recipients[0].answer).toBeNull();
  server.close();
});

test("disconnect while awaiting startup cannot add a participant later", async () => {
  const { api, server, hook } = await setup();
  const pending = server.respond(list);
  server.close();
  await hook({ hook_event_name: "SessionStart", source: "startup" });
  expect(await pending).toBeUndefined();
  expect(api.roster(alpha)).toHaveLength(1);
});

test("stdio recovers at a line boundary and never emits rejected content", async () => {
  const pipe = new PassThrough(), rows = [], received = Promise.withResolvers();
  const { cwd } = fixture();
  const running = claudeStdio(cwd, pipe, async line => {
    rows.push(line);
    if (rows.length === 5) received.resolve();
  }, { env: {} });
  pipe.write('{"private":"unclosed\n');
  pipe.write("x".repeat(65537));
  pipe.write(JSON.stringify(start) + "\n");
  pipe.write(Buffer.from([0xff, 10]));
  const split = Buffer.from(JSON.stringify({ ...start, id: "🪴" }) + "\r\n");
  const mid = split.indexOf(Buffer.from("🪴")) + 1;
  pipe.write(split.subarray(0, mid));
  pipe.write(split.subarray(mid));
  pipe.write(JSON.stringify(ready) + "\n" + JSON.stringify(list) + "\n");
  await received.promise;
  pipe.end('{"secret":"incomplete"}');
  await running;
  expect(rows).toHaveLength(5);
  for (const row of rows) expect(row.split("\n")).toHaveLength(2);
  expect(rows.slice(0, 3).map(line => JSON.parse(line).error.code)).toEqual([-32700, -32700, -32700]);
  expect(JSON.parse(rows[3]).id).toBe("🪴");
  expect(JSON.parse(rows[4]).result.tools).toEqual([]);
  expect(rows.join("")).not.toMatch(/private|secret|unclosed/);
  const out = async line => rows.push(line);
  for (const data of ["{malformed", "a".repeat(65537), "null", JSON.stringify({ hook_event_name: "SessionStart" })])
    await claudeHook(cwd, Readable.from([Buffer.from(data)]), out, { env: {} });
  expect(rows).toHaveLength(5);
});

test("closing stdio retires that connection before a fresh server reattaches", async () => {
  const { api, server, open, hook } = await setup();
  await hook({ hook_event_name: "SessionStart", source: "startup" });
  expect((await server.respond(list)).result.tools).toHaveLength(3);
  const lead = () => api.roster(alpha)[1];
  const id = lead().participant;
  await Promise.all([server.close(), server.close()]);
  expect(lead().delivery).toBe("unavailable");
  const replacement = claudeProtocol(await open());
  await replacement.respond(start);
  await replacement.respond(ready);
  expect((await replacement.respond(list)).result.tools).toHaveLength(3);
  expect(lead()).toMatchObject({ participant: id, delivery: "inbox" });
  await server.close();
  expect(lead().delivery).toBe("inbox");
  await replacement.close();
});
