import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { PassThrough, Readable } from "node:stream";
import { claudeHook, claudeStdio } from "../../src/teams/stdio.ts";
import { expect } from "bun:test";
import { hookResponse, claudeProtocol } from "../../src/teams/protocol.ts";
import { claudeSession, participate } from "../../src/teams/claude-session.ts";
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

async function setup(initialize = true) {
  const { api, cwd, clock, file } = fixture();
  const session = crypto.randomUUID();
  const env = { CLAUDE_CODE_SESSION_ID: session, CLAUDE_CODE_ENTRYPOINT: "cli" };
  api.join(alpha);
  participate(cwd, true, clock);
  const open = () => claudeSession(cwd, { env, clock });
  const hook = async data => hookResponse(await open(), { session_id: session, cwd, ...data });
  const server = claudeProtocol(await open());
  if (initialize) {
    await server.respond(start);
    await server.respond(ready);
  }
  return { cwd, clock, hook, server, api, open, env, file };
}

test("resume guidance also applies to a session that never joined", async () => {
  const { hook, server } = await setup(false);
  const hint = await hook({ hook_event_name: "SessionStart", source: "resume" });
  const note = hint.hookSpecificOutput.additionalContext;
  expect(note).toContain("has no Routr team address");
  expect(note).toContain("routr wait --name");
  expect(note).not.toContain("its previous");
  server.close();
});

test("server first, exact hook permission, metadata only, repeated call and revocation", async () => {
  const { cwd, clock, hook, server, api } = await setup();
  const pending = server.respond(list);
  const hint = await hook({ hook_event_name: "SessionStart", source: "startup" });
  for (const name of ["roster", "inbox", "read", "reply"])
    expect(hint.hookSpecificOutput.additionalContext).toContain("mcp__routr__" + name);
  const tools = (await pending).result.tools;
  expect(tools.find(t => t.name === "reply_and_notify").description).toContain("For another lead use reply");
  expect(tools.map(t => t.name)).toEqual(["roster", "describe", "message", "status", "cancel", "inbox", "ack", "requests", "read", "reply", "reply_and_notify", "retire_worker", "progress", "launch_worker", "peers", "peer_history"]);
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
  participate(cwd, false, clock);
  const denied = (await server.respond(reply)).result;
  expect(denied.isError).toBe(true);
  expect(denied.content[0].text).toContain("fresh approval");
  for (const privateValue of ["held", message_id, reply.params.arguments.callId])
    expect(JSON.stringify(denied)).not.toContain(privateValue);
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
  expect((await server.respond(list)).result.tools).toHaveLength(16);
  const lead = () => api.roster(alpha)[1];
  const id = lead().participant;
  await Promise.all([server.close(), server.close()]);
  expect(lead().delivery).toBe("unavailable");
  const replacement = claudeProtocol(await open());
  await replacement.respond(start);
  await replacement.respond(ready);
  expect((await replacement.respond(list)).result.tools).toHaveLength(16);
  expect(lead()).toMatchObject({ participant: id, delivery: "inbox" });
  await server.close();
  expect(lead().delivery).toBe("inbox");
  await replacement.close();
});

const frame = value => JSON.stringify(value) + "\n";
test("a busy startup stays eligible until the server's startup deadline", async () => {
  const { hook, server, file } = await setup(false);
  await hook({ hook_event_name: "SessionStart", source: "startup" });
  await server.respond(start);
  const guard = file + ".takeover";
  writeFileSync(guard, JSON.stringify({ pid: process.pid, token: "busy" }), { flag: "wx" });
  await server.respond(ready);
  const listing = server.respond(list);
  await Bun.sleep(150);
  unlinkSync(guard);
  expect((await listing).result.tools).toHaveLength(16);
  await server.close();
});

test("actual stream EOF cancels a pending startup even with an unanswered list", async () => {
  const { cwd, env, clock, run, hook, api } = await setup(false);
  const pipe = new PassThrough(), initialized = Promise.withResolvers(), rows = [];
  const done = claudeStdio(cwd, pipe, async line => {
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
  expect(api.roster(alpha)).toHaveLength(1);
  expect(rows).toHaveLength(1);
});

test("EOF with a call in flight cancels the read and all queued responses", async () => {
  const { cwd, env, clock, hook, api, file } = await setup(false);
  const pipe = new PassThrough(), listed = Promise.withResolvers(), rows = [];
  await hook({ hook_event_name: "SessionStart", source: "startup" });
  const done = claudeStdio(cwd, pipe, async line => {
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
    const done = claudeStdio(cwd, pipe, async line => { rows.push(line); }, { env: {} });
    if (fail === "error") pipe.destroy(new Error("private"));
    else pipe.write(fail === "count" ? "private\n".repeat(65) : ("x".repeat(65536) + "\n").repeat(5));
    await done;
    expect(rows).toHaveLength(0);
  }
});

test("closing input releases an unanswered write even if the client no longer reads stdout", async () => {
  const { cwd } = fixture(), pipe = new PassThrough(), writing = Promise.withResolvers(), stuck = Promise.withResolvers();
  let signal;
  const done = claudeStdio(cwd, pipe, (_, closing) => {
    signal = closing;
    writing.resolve();
    return stuck.promise;
  }, { env: {} });
  pipe.write(frame(start));
  await writing.promise;
  pipe.end();
  const outcome = await Promise.race([done.then(() => "closed"), Bun.sleep(400).then(() => "timeout")]);
  stuck.resolve();
  await done;
  expect(outcome).toBe("closed");
  expect(signal.aborted).toBe(true);
});

test("a busy join after readiness retries within the startup deadline", async () => {
  const { hook, cwd, env, clock, file } = await setup(false);
  await hook({ hook_event_name: "SessionStart", source: "startup" });
  const guard = file + ".takeover";
  const endpoint = await claudeSession(cwd, { env, clock });
  // The session reads its evidence once more, outside the project guard, between
  // seeing the startup and joining. Making the project busy at that read puts
  // the contention on the join and not on the readiness check before it.
  let released;
  atNextCheck(env, file, () => {
    writeFileSync(guard, JSON.stringify({ pid: process.pid, token: "busy" }), { flag: "wx" });
    released = new Promise(resolve => setTimeout(() => { unlinkSync(guard); resolve(); }, 170));
  });
  const began = performance.now();
  const server = await endpoint.connect(new AbortController().signal);
  expect(released).toBeDefined();
  expect(performance.now() - began).toBeGreaterThanOrEqual(150);
  await released;
  expect(server).toBeDefined();
  await server.disconnect();
});

test("closing a stream cancels initial project lookup without exhausting the guard budget", async () => {
  const { file, cwd, env, clock } = await setup(false);
  const guard = file + ".takeover";
  writeFileSync(guard, JSON.stringify({ pid: process.pid, token: "busy" }), { flag: "wx" });
  const input = new PassThrough(), rows = [];
  const done = claudeStdio(cwd, input, async line => { rows.push(line); }, { env, clock });
  input.end(frame(start));
  const outcome = await Promise.race([done.then(() => "closed"), Bun.sleep(400).then(() => "timeout")]);
  unlinkSync(guard);
  await done;
  expect(outcome).toBe("closed");
  expect(rows).toHaveLength(0);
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
  const replacement = claudeProtocol(await open());
  await replacement.respond(start);
  await replacement.respond(ready);
  expect((await replacement.respond(call)).result.isError).toBe(true);
  await replacement.close();
  expect(outcome).toBe("closed");
});
