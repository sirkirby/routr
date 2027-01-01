import { readFileSync, renameSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { teamHook, teamServer } from "../../src/teams/stdio.ts";
import { loadLead } from "../../src/teams/leads.ts";
import { expect } from "bun:test";
import { protocol as toolProtocol } from "../../src/teams/protocol.ts";
import { claudeSession, endpoints } from "../../src/teams/claude-session.ts";
import { leadCommand } from "../../src/teams/lead-command.ts";
import { messageKey } from "../../src/teams/mail.ts";
import { ROUTR_VERSION } from "../../src/platform/version.ts";
import { Refused } from "../../src/teams/mail-input.ts";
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
  const open = () => claudeSession(cwd, { env, clock });
  const hook = async data => { let out; await endpoints.hook(cwd, { session_id: session, cwd: cwd, ...data }, async r => { out = r; }, { env, clock }); return out; };
  const server = toolProtocol(await open(), false);
  if (initialize) {
    await server.respond(start);
    await server.respond(ready);
  }
  return { cwd, clock, hook, server, api, open, env, file };
}

// The revision without a handshake: what Claude Code asks for first.
test("a client on the stateless revision lists and calls with no handshake, and one on another revision is told which to use", async () => {
  const { server } = await setup(false);
  const version = "io.modelcontextprotocol/protocolVersion";
  const ask = (method, params = {}, revision = "2026-07-28") => server.respond({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: { [version]: revision } } });
  expect((await ask("server/discover", {}, "2099-01-01")).error).toMatchObject({ code: -32022, data: { supported: ["2026-07-28"], requested: "2099-01-01" } });
  expect((await ask("server/discover")).result).toMatchObject({ resultType: "complete", supportedVersions: ["2026-07-28"],
    capabilities: { tools: {} }, ttlMs: expect.any(Number), cacheScope: "private", _meta: { "io.modelcontextprotocol/serverInfo": { name: "routr", version: ROUTR_VERSION } } });
  const listed = (await ask("tools/list")).result;
  expect([listed.resultType, listed.tools.some(t => t.name === "roster"), listed.cacheScope, listed.ttlMs > 0]).toEqual(["complete", true, "private", true]);
  const called = (await ask("tools/call", { name: "roster" })).result;
  expect(called.resultType).toBe("complete");
  expect(JSON.parse(called.content[0].text).participant).toMatch(/^[a-f0-9]{32}$/);
  expect((await ask("tools/call", { name: "read", arguments: { message_id: "0".repeat(32) } })).result).toMatchObject({ resultType: "complete", isError: true });
  // One revision for the life of the stream: the earlier handshake is not taken up after it.
  expect(await server.respond(start)).toHaveProperty("error");
});

test("a Claude server joins without hooks and keeps the shell's address when the start hook arrives", async () => {
  const { cwd, env, clock, hook, server, api, file } = await setup();
  const tools = (await server.respond(list)).result.tools;
  const roster = async () => JSON.parse((await server.respond(request("roster", {}))).result.content[0].text);
  const { participant } = await roster();
  expect(participant).toBeString();
  expect((await leadCommand("team", [], { cwd, env, clock })).participant).toBe(participant);
  const hint = await hook({ hook_event_name: "SessionStart", source: "startup" });
  for (const name of ["routr team", "routr inbox", "routr inbox read", "routr message --reply"])
    expect(hint.hookSpecificOutput.additionalContext).toContain(name);
  expect(tools.map(t => t.name)).toEqual(["roster", "describe", "message", "status", "cancel", "inbox", "ack", "requests", "read", "reply", "wait", "peers", "peer_history"]);
  expect((await roster()).participant).toBe(participant);
  expect(api.roster(alpha)).toHaveLength(2);
  const { message_id } = api.message(alpha, { to: participant, key: messageKey(clock()), request: true, text: "private question" });
  const meta = await server.respond(request("requests", {}));
  expect(meta.result.content[0].text).toContain(message_id);
  expect(JSON.stringify(meta)).not.toContain("private question");
  const reply = request("reply", { reply_to: message_id, text: "held" });
  const denied = (await server.respond(reply)).result;
  expect(denied.isError).toBe(true);
  for (const privateValue of ["held", message_id]) expect(JSON.stringify(denied)).not.toContain(privateValue);
  // A mistake in the caller's own input is said, as the command says it, and sends no one to reconnect routr.
  const key = () => messageKey(clock()), to = "f".repeat(32), text = "x".repeat(4097);
  const other = api.join(alpha).participant, once = key();
  expect((await server.respond(request("message", { key: once, to: other, text: "first", request: false }))).result.isError).toBeUndefined();
  const said = async (name, args, why) => {
    const told = (await server.respond(request(name, args))).result;
    expect([told.isError, told.content[0].text]).toEqual([true, expect.stringMatching(why)]);
    expect(told.content[0].text).not.toContain("/mcp");
  };
  for (const [name, args, why] of [["message", { key: key(), to, text, request: false }, /4096 UTF-8 bytes/],
    ["reply", { reply_to: message_id, text: " " }, /nonblank/],
    ["describe", { description: "a\tb" }, /control characters/],
    ["message", { key: key(), to, text: "hi", request: false }, /can be reached/],
    ["message", { key: key(), to: "nobody", text: "hi", request: false }, /participant address/],
    // A key is for one message, and for a week.
    ["message", { key: once, to: other, text: "second", request: false }, /already used.*new message/],
    ["message", { key: "2000-01-01." + "a".repeat(32), to: other, text: "hi", request: false }, /too old.*new message/],
    ["read", { message_id: to }, /you can read has that id.*inbox/],
    ["status", { message_id: "mine" }, /your send answered with/],
    ["wait", { timeout_ms: 9000 }, /0 to 5000/]]) await said(name, args, why);
  // A store that is busy or cannot be read is said as that, by a wait too: the connection is as it was.
  writeFileSync(file + ".takeover", JSON.stringify({ pid: process.pid, token: "busy" }), { flag: "wx" });
  await said("inbox", {}, /team busy/);
  unlinkSync(file + ".takeover");
  const stored = readFileSync(file, "utf8");
  writeFileSync(file, "{");
  for (const name of ["inbox", "wait"]) await said(name, {}, /could not be read.*routr doctor/);
  // A call the hook marked reads the store to find whose it is, before any operation does.
  await hook({ hook_event_name: "PreToolUse", tool_use_id: "marked" });
  const marked = await server.respond({ ...request("inbox", {}), params: { name: "inbox", _meta: { "claudecode/toolUseId": "marked" } } });
  expect(marked.result.content[0].text).toMatch(/could not be read.*routr doctor/);
  writeFileSync(file, stored);
  await hook({ hook_event_name: "SessionEnd" });
  expect((await server.respond(list)).result.tools).toEqual([]);
  expect(api.status(alpha, message_id).recipients[0].answer).toBeNull();
  await server.close();
});

test("tools whose program changed on disk since they started say so when they refuse a call", async () => {
  const { cwd, home } = fixture(), program = join(home, "routr-program"), pipe = new PassThrough(), rows = [];
  const at = new Date(2026, 0, 1);
  // Both builds have one size and one time: only that it is another file tells them apart.
  for (const file of [program, program + ".new"]) { writeFileSync(file, "a build of routr"); utimesSync(file, at, at); }
  let answered = Promise.withResolvers();
  const running = teamServer(await loadLead("claude"), cwd, pipe, async line => { rows.push(JSON.parse(line)); answered.resolve(); }, { env: {}, program });
  const refusal = async (name = "inbox", args = {}) => {
    answered = Promise.withResolvers();
    pipe.write(JSON.stringify({ ...request(name, args), params: { name, arguments: args, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } } }) + "\n");
    await answered.promise;
    return rows.at(-1).result.content[0].text;
  };
  const changed = /changed or was removed.*reconnects routr with \/mcp/;
  expect(await refusal()).not.toMatch(changed);
  // An update puts a new file where the program was.
  renameSync(program + ".new", program);
  expect(await refusal()).toMatch(changed);
  // A removal leaves none.
  unlinkSync(program);
  expect(await refusal("reply", { reply_to: "0".repeat(32), text: "an answer" })).toMatch(changed);
  // A refusal that has its reason says it too.
  const older = toolProtocol({ connect: async () => ({ invoke: async () => new Refused("why") }) }, false, () => true);
  const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28" };
  const told = await older.respond({ ...request("inbox", {}), params: { name: "inbox", _meta: meta } });
  expect(told.result.content[0].text).toMatch(changed);
  await older.close();
  pipe.end();
  await running;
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
  const guard = file + ".takeover", held = Promise.withResolvers();
  atNextCheck(env, file, () => {
    writeFileSync(guard, JSON.stringify({ pid: process.pid, token: "busy" }), { flag: "wx" });
    held.resolve();
  });
  pipe.write(frame(request("read", { message_id })) + "malformed\n");
  await held.promise;
  pipe.end();
  await Bun.sleep(30);
  unlinkSync(guard);
  await done;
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
