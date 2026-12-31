import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { PassThrough, Readable } from "node:stream";
import { teamHook, teamServer } from "../../src/teams/stdio.ts";
import { loadLead } from "../../src/teams/leads.ts";
import { expect } from "bun:test";
import { protocol as toolProtocol } from "../../src/teams/protocol.ts";
import { claudeSession, endpoints } from "../../src/teams/claude-session.ts";
import { automatic } from "../../src/teams/store.ts";
import { messageKey } from "../../src/teams/mail.ts";
import { ROUTR_VERSION } from "../../src/platform/version.ts";
import { alpha, atNextCheck, fixture, test } from "./fixture.mjs";

const list = { jsonrpc: "2.0", id: 0, method: "tools/list" };
const start = { ...list, id: "hello", method: "initialize", params: {
  protocolVersion: "2025-11-25", clientInfo: { name: "fixture", version: "1" }, capabilities: {},
} };
const ready = { jsonrpc: "2.0", method: "notifications/initialized" };
const request = (name, args) => ({ ...list, id: 1, method: "tools/call", params: { name, arguments: args } });

test("MCP negotiates once, ignores notifications and refuses unavailable calls without reflecting input", async () => {
  const protocol = toolProtocol(undefined, false), { respond } = protocol;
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

async function setup(initialize = true) {
  const { api, cwd, clock, file } = fixture();
  const session = crypto.randomUUID();
  const env = { CLAUDE_CODE_SESSION_ID: session, CLAUDE_CODE_ENTRYPOINT: "cli" };
  api.join(alpha);
  automatic(true, "claude");
  const open = () => claudeSession(cwd, { env, clock });
  const hook = async data => { let out; await endpoints.hook(cwd, { session_id: session, cwd: cwd, ...data }, async r => { out = r; }, { env, clock }); return out; };
  const server = toolProtocol(await open(), false);
  if (initialize) {
    await server.respond(start);
    await server.respond(ready);
  }
  return { cwd, clock, hook, server, api, open, env, file };
}

test("server first, exact hook permission, metadata only, repeated call and revocation", async () => {
  const { clock, hook, server, api } = await setup();
  const pending = server.respond(list);
  const hint = await hook({ hook_event_name: "SessionStart", source: "startup" });
  for (const name of ["routr team", "routr inbox", "routr inbox read", "routr message --reply"])
    expect(hint.hookSpecificOutput.additionalContext).toContain(name);
  const tools = (await pending).result.tools;
  expect(tools.map(t => t.name)).toEqual(["roster", "describe", "message", "status", "cancel", "inbox", "ack", "requests", "read", "reply", "wait", "peers", "peer_history"]);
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
  const missing = (await server.respond(request("reply", { reply_to: message_id, text: "held" }))).result;
  expect(missing.isError).toBe(true);
  expect(missing.content[0].text).toContain("Omit callId");
  expect(JSON.stringify(missing)).not.toContain(message_id);
  const reply = request("reply", await approve("reply", { reply_to: message_id, text: "held" }));
  automatic(false, "claude");
  const denied = (await server.respond(reply)).result;
  expect(denied.isError).toBe(true);
  expect(denied.content[0].text).toContain("fresh approval");
  for (const privateValue of ["held", message_id, reply.params.arguments.callId])
    expect(JSON.stringify(denied)).not.toContain(privateValue);
  expect((await server.respond(list)).result.tools).toEqual([]);
  expect(api.status(alpha, message_id).recipients[0].answer).toBeNull();
  server.close();
});

test("stdio recovers at a line boundary and never emits rejected content", async () => {
  const pipe = new PassThrough(), rows = [], received = Promise.withResolvers();
  const { cwd, clock } = fixture();
  const running = teamServer(await loadLead("claude"), cwd, pipe, async line => {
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
    await teamHook(await loadLead("claude"), cwd, Readable.from([Buffer.from(data)]), out, { env: {} });
  expect(rows).toHaveLength(5);

  // Both events are valid JSON. Only the byte limit rules out the first startup.
  automatic(true, "claude");
  const session_id = crypto.randomUUID();
  const env = { CLAUDE_CODE_SESSION_ID: session_id, CLAUDE_CODE_ENTRYPOINT: "cli" };
  const event = JSON.stringify({ cwd, session_id, hook_event_name: "SessionStart", source: "startup", prompt: "private é" });
  const exact = Buffer.from(event + " ".repeat(65536 - Buffer.byteLength(event)));
  await teamHook(await loadLead("claude"), cwd, Readable.from([exact, Buffer.from(" ")]), out, { env, clock });
  expect(rows).toHaveLength(5);
  await teamHook(await loadLead("claude"), cwd, Readable.from([exact]), out, { env, clock });
  expect(JSON.parse(rows[5]).hookSpecificOutput.hookEventName).toBe("SessionStart");
  expect(rows[5]).not.toContain("private");
});

test("closing stdio retires that connection before a fresh server reattaches", async () => {
  const { api, server, open, hook } = await setup();
  await hook({ hook_event_name: "SessionStart", source: "startup" });
  expect((await server.respond(list)).result.tools).toHaveLength(13);
  const lead = () => api.roster(alpha)[1];
  const id = lead().participant;
  await Promise.all([server.close(), server.close()]);
  expect(lead().delivery).toBe("unavailable");
  const replacement = toolProtocol(await open(), false);
  await replacement.respond(start);
  await replacement.respond(ready);
  expect((await replacement.respond(list)).result.tools).toHaveLength(13);
  expect(lead()).toMatchObject({ participant: id, delivery: "inbox" });
  await server.close();
  expect(lead().delivery).toBe("inbox");
  await replacement.close();
});

const frame = value => JSON.stringify(value) + "\n";
test("actual stream EOF cancels a pending startup even with an unanswered list", async () => {
  const { cwd, env, clock, run, hook, api } = await setup(false);
  const pipe = new PassThrough(), initialized = Promise.withResolvers(), rows = [];
  const done = teamServer(await loadLead("claude"), cwd, pipe, async line => {
    rows.push(line);
    initialized.resolve();
  }, { env, clock, run });
  pipe.write(frame(start) + frame(ready) + frame(list));
  await initialized.promise;
  await Bun.sleep(20);
  pipe.end();
  await Bun.sleep(30);
  await hook({ hook_event_name: "SessionStart", source: "startup" });
  await done;
  expect(api.roster(alpha)).toHaveLength(2);
  expect(rows).toHaveLength(1);
});

test("EOF with a call in flight cancels the read and all queued responses", async () => {
  const { cwd, env, clock, hook, api, file } = await setup(false);
  const pipe = new PassThrough(), listed = Promise.withResolvers(), rows = [];
  await hook({ hook_event_name: "SessionStart", source: "startup" });
  const done = teamServer(await loadLead("claude"), cwd, pipe, async line => {
    rows.push(line);
    if (rows.length === 2) listed.resolve();
  }, { env, clock });
  pipe.write(frame(start) + frame(ready) + frame(list));
  await listed.promise;
  const to = api.roster(alpha)[1].participant;
  const { message_id } = api.message(alpha, { to, key: messageKey(clock()), request: true, text: "private" });
  const grant = await hook({ hook_event_name: "PreToolUse", tool_name: "mcp__routr__read", tool_input: { message_id } });
  // The project turns busy at the check after the approval is spent, so the
  // call is held between spending and reading while its input closes.
  const guard = file + ".takeover", held = Promise.withResolvers();
  atNextCheck(env, file, () => {
    writeFileSync(guard, JSON.stringify({ pid: process.pid, token: "busy" }), { flag: "wx" });
    held.resolve();
  });
  pipe.write(frame(request("read", grant.hookSpecificOutput.updatedInput)) + "malformed\n");
  await held.promise;
  pipe.end();
  await Bun.sleep(30);
  unlinkSync(guard);
  await done;
  expect(JSON.parse(readFileSync(file, "utf8")).permits ?? []).toHaveLength(0);
  expect(api.status(alpha, message_id).recipients[0].read).toBe(false);
  expect(rows).toHaveLength(2);
});

test("a broken input or an overfull queue closes the pipe without echoing rejected content", async () => {
  const { cwd } = fixture();
  for (const fail of ["error", "count", "bytes"]) {
    const pipe = new PassThrough(), rows = [];
    const done = teamServer(await loadLead("claude"), cwd, pipe, async line => { rows.push(line); }, { env: {} });
    if (fail === "error") pipe.destroy(new Error("private"));
    else pipe.write(fail === "count" ? "private\n".repeat(65) : ("x".repeat(65536) + "\n").repeat(5));
    await done;
    expect(rows).toHaveLength(0);
  }
});

test("a closed connection abandons a busy spend and its old proof cannot follow a reconnect", async () => {
  const { file, hook, server, open } = await setup();
  await hook({ hook_event_name: "SessionStart", source: "startup" });
  await server.respond(list);
  const grant = await hook({ hook_event_name: "PreToolUse", tool_name: "mcp__routr__requests", tool_input: {} });
  const call = request("requests", grant.hookSpecificOutput.updatedInput);
  const guard = file + ".takeover";
  writeFileSync(guard, JSON.stringify({ pid: process.pid, token: "busy" }), { flag: "wx" });
  const response = server.respond(call);
  await Bun.sleep(140);
  const close = server.close();
  const outcome = await Promise.race([response.then(() => "closed"), Bun.sleep(400).then(() => "timeout")]);
  unlinkSync(guard);
  await close;
  expect(await response).toBeUndefined();
  const replacement = toolProtocol(await open(), false);
  await replacement.respond(start);
  await replacement.respond(ready);
  expect((await replacement.respond(call)).result.isError).toBe(true);
  await replacement.close();
  expect(outcome).toBe("closed");
});
