import { expect } from "bun:test";
import { claudeProtocol, hookResponse } from "../../src/teams/protocol.ts";
import { claudeSession, participate } from "../../src/teams/claude-session.ts";
import { claudeHook } from "../../src/teams/stdio.ts";
import { Readable } from "node:stream";
import { fixture, test } from "./fixture.mjs";

async function project() {
  const { cwd, peer, clock } = fixture();
  participate(cwd, true, clock);
  let n = 0;
  return async function lead(path = cwd) {
    const session = crypto.randomUUID();
    const env = { CLAUDE_CODE_SESSION_ID: session, CLAUDE_CODE_ENTRYPOINT: "cli" };
    const dir = path === "linked" ? peer : path;
    const open = () => claudeSession(dir, { env, clock });
    const hook = async data => hookResponse(await open(), { session_id: session, cwd: dir, ...data });
    const startup = await hook({ hook_event_name: "SessionStart", source: "startup" });
    const server = claudeProtocol(await open());
    const rpc = (method, params) => server.respond({ id: n++, jsonrpc: "2.0", method, params });
    await rpc("initialize", { protocolVersion: "2025-11-25", clientInfo: { name: "test", version: "1" }, capabilities: {} });
    await server.respond({ jsonrpc: "2.0", method: "notifications/initialized" });
    const tools = (await rpc("tools/list", {})).result.tools.map(t => t.name);
    async function approve(name, args = {}, extra = {}) {
      const r = await hook({ hook_event_name: "PreToolUse", tool_name: "mcp__routr__" + name, tool_input: args, ...extra });
      return r?.hookSpecificOutput.updatedInput;
    }
    async function invoke(name, args) {
      const r = await rpc("tools/call", { name, arguments: args });
      if (r?.result && !r.result.isError) return JSON.parse(r.result.content[0].text);
    }
    const use = async (name, args = {}) => invoke(name, await approve(name, args) ?? args);
    // As the harness runs it at each prompt: the whole hook command, with the person's prompt on its input.
    async function prompt(fail = false) {
      const said = [], write = async line => { if (fail) throw new Error("closed"); said.push(line); };
      await claudeHook(dir, Readable.from([Buffer.from(JSON.stringify({ session_id: session, cwd: dir, hook_event_name: "UserPromptSubmit", prompt: "the person's own words" }))]), write, { env, clock });
      return said.join("");
    }
    return { env, use, approve, invoke, tools, startup, prompt, close: server.close, end: () => hook({ hook_event_name: "SessionEnd" }) };
  };
}

test("independent leads can find each other, coordinate a change and privately read the answer", async () => {
  const lead = await project(), a = await lead(), b = await lead("linked"), c = await lead();
  expect(a.tools).toContain("roster");
  expect(a.startup.hookSpecificOutput.additionalContext).toContain("roster");
  expect(await b.use("describe", { description: "Landing schema" })).toEqual({ described: true });
  expect(await b.use("describe", { description: "bad\nline" })).toBeUndefined();
  const { participant, members, key } = await a.use("roster");
  expect(members).toHaveLength(3);
  const to = members.find(m => m.description === "Landing schema").participant;
  const args = { key, to, text: "Wait for the migration?", request: true };
  const sent = await a.use("message", args);
  expect(sent.recipients.map(r => r.participant)).toEqual([to]);
  const id = { message_id: sent.message_id };
  expect((await b.use("progress")).messages.map(m => m.message_id)).toEqual([id.message_id]);
  expect(await b.use("progress")).toEqual({ workers: [], messages: [] });
  expect(await c.use("progress")).toEqual({ workers: [], messages: [] });
  expect(await a.use("read", id)).toBeUndefined();
  expect(await c.use("read", id)).toBeUndefined();
  expect(await c.use("ack", id)).toBeUndefined();
  expect(await c.use("requests")).toEqual([]);
  expect(await c.use("status", id)).toBeUndefined();
  expect(await c.use("cancel", id)).toBeUndefined();
  expect(await c.use("inbox")).toEqual([]);
  expect(JSON.stringify(await b.use("inbox"))).not.toContain(args.text);
  expect((await b.use("read", id)).correspondence).toBe(args.text);
  expect(await c.use("reply", { reply_to: id.message_id, text: "Not mine" })).toBeUndefined();
  const answer = await b.use("reply", { reply_to: id.message_id, text: "Ready now" });
  expect((await a.use("status", id)).recipients[0].answer).toBe(answer.message_id);
  const [letter] = await a.use("inbox");
  expect(letter).toMatchObject({ sender: to, reply_to: id.message_id, request: false });
  expect((await a.use("read", { message_id: letter.message_id })).correspondence).toBe("Ready now");
  expect((await b.use("status", { message_id: answer.message_id })).recipients[0].participant).toBe(participant);
  expect(await a.use("inbox")).toEqual([]);
});

test("a hook binds the exact audience, body, request and retry key, and retries never expand a broadcast", async () => {
  const lead = await project(), a = await lead(), b = await lead("linked");
  const { key } = await a.use("roster");
  const { participant, key: other } = await b.use("roster");
  const args = { key, to: "project", text: "Tag pending", request: false };
  expect(await a.use("message", { ...args, to: "team" })).toBeUndefined();
  expect(await a.approve("message", args, { agent_id: "child" })).toBeUndefined();
  for (const change of [{ key: other }, { request: true }, { to: participant }, { text: "override" }]) {
    const grant = await a.approve("message", args);
    expect(grant.callId).toBeString();
    expect(await a.invoke("message", { ...grant, ...change })).toBeUndefined();
    expect(await a.invoke("message", grant)).toBeUndefined();
  }
  expect(await b.use("inbox")).toEqual([]);
  const saved = await a.use("message", args);
  const c = await lead();
  expect(await a.use("message", args)).toEqual(saved);
  expect(await c.use("inbox")).toEqual([]);
  expect(await a.use("message", { ...args, request: true })).toBeUndefined();
  expect(await a.use("message", { ...args, to: participant })).toBeUndefined();
  const id = { message_id: saved.message_id };
  expect((await b.use("ack", id)).acknowledged).toBe(true);
  expect((await a.use("status", id)).recipients[0]).toMatchObject({ read: false, acknowledged: true });
  expect(await b.use("inbox")).toEqual([]);
  expect((await b.use("read", id)).correspondence).toBe("Tag pending");
  const pending = await a.use("message", { ...args, key: other, request: true, to: participant });
  const question = { message_id: pending.message_id };
  const before = await b.approve("read", question);
  expect((await a.use("cancel", question)).recipients[0].withdrawn).toBe(true);
  expect(await b.invoke("read", before)).toBeUndefined();
});

test("senders can distinguish an outstanding question from an unavailable recipient", async () => {
  const lead = await project(), a = await lead(), b = await lead();
  const { key } = await a.use("roster"), { participant: to } = await b.use("roster");
  const args = { key, to, request: true, text: "Sequencing?" };
  const { message_id } = await a.use("message", args);
  const delivery = async () => (await a.use("status", { message_id })).recipients[0].delivery;
  expect(await delivery()).toBe("inbox");
  await b.close();
  expect(await delivery()).toBe("unavailable");
  await b.end();
  expect(await delivery()).toBe("unavailable");
  expect((await a.use("message", args)).recipients[0]).toMatchObject({ participant: to, delivery: "unavailable" });
  expect((await a.use("cancel", { message_id })).recipients[0].withdrawn).toBe(true);
});

test("a scoped progress check follows a lead joining and addresses mail even without selected workers", async () => {
  const lead = await project(), a = await lead();
  const first = await a.use("progress", { runs: [], roster_key: null });
  expect(first.leads).toEqual([]);
  expect(first.selection.runs).toEqual([]);
  const b = await lead("linked");
  await b.use("describe", { description: "Release coordination" });
  const changed = await a.use("progress", first.selection);
  expect(changed.leads.map(m => m.description)).toEqual(["Release coordination"]);
  expect(changed.selection.roster_key).not.toBe(first.selection.roster_key);
  const { participant } = await a.use("roster");
  const watching = a.use("progress", { ...changed.selection, timeout_ms: 3000 });
  const letter = await b.use("message", { to: participant, request: true, key: (await b.use("roster")).key, text: "Ready?" });
  const next = await watching;
  expect(next.selection).toEqual(changed.selection);
  expect(next.messages.map(m => m.message_id)).toEqual([letter.message_id]);
  expect(next.workers).toEqual([]);
  expect(next.leads).toBeUndefined();
  expect(JSON.stringify(next)).not.toContain("Ready?");
  expect((await a.use("inbox"))[0].read).toBe(false);
  expect((await a.use("progress", next.selection)).messages).toEqual([]);
});

test("scope and wait length are bound to the approval and a missing run stays stale", async () => {
  const lead = await project(), a = await lead(), run = "1".repeat(32);
  for (const args of [{ timeout_ms: -1 }, { timeout_ms: 5001 }, { timeout_ms: 0.5 }, { runs: null },
    { runs: ["name"] }, { runs: [run, run] }, { roster_key: "wrong" }, { owner: run }])
    expect(await a.approve("progress", args)).toBeUndefined();
  const args = { runs: [run], timeout_ms: 1, roster_key: null };
  const approved = await a.approve("progress", args);
  expect(approved.callId).toBeString();
  expect(await a.invoke("progress", { ...approved, runs: [] })).toBeUndefined();
  expect(await a.invoke("progress", approved)).toBeUndefined();
  const observed = await a.use("progress", args);
  expect(observed.workers).toEqual([{ run, state: "stale", notice: false, turns: [] }]);
  expect(observed.selection.runs).toEqual([run]);
});

test("a session that stops qualifying during a wait leaves the next presentation for the lead", async () => {
  const lead = await project(), sender = await lead();
  const owner = await lead("linked");
  const { participant } = await owner.use("roster");
  const key = (await sender.use("roster")).key;
  const approved = await owner.approve("progress", { timeout_ms: 3000 });
  const waiting = owner.invoke("progress", approved);
  await Bun.sleep(100);
  owner.env.CLAUDE_CODE_ENTRYPOINT = "sdk-cli";
  const letter = await sender.use("message", { key, to: participant, request: true, text: "Can I merge?" });
  expect(await waiting).toBeUndefined();
  owner.env.CLAUDE_CODE_ENTRYPOINT = "cli";
  expect(await owner.invoke("progress", approved)).toBeUndefined();
  expect((await owner.use("progress")).messages.map(m => m.message_id)).toEqual([letter.message_id]);
});

test("an idle check reaches its timeout and closing a connection withdraws a pending wait", async () => {
  const lead = await project();
  const owner = await lead("linked");
  const granted = await owner.approve("progress", { runs: [], timeout_ms: 300 }), began = performance.now();
  const idle = await owner.invoke("progress", granted);
  expect(performance.now() - began).toBeGreaterThanOrEqual(300);
  expect(idle).toEqual({ workers: [], messages: [], missing: [], selection: { runs: [] } });
  const approved = await owner.approve("progress", { timeout_ms: 4000 });
  const wait = owner.invoke("progress", approved);
  await Bun.sleep(100);
  const closing = performance.now();
  await owner.close();
  expect(await wait).toBeUndefined();
  // The wait itself ends with the connection: it does not run out its four seconds unseen.
  expect(performance.now() - closing).toBeLessThan(1000);
});

test("a prompt tells an idle lead once that mail is waiting or the leads changed, with no text of either", async () => {
  const lead = await project(), a = await lead();
  expect(await a.prompt()).toBe("");
  const b = await lead("linked");
  await b.use("describe", { description: "Release coordination" });
  expect(await a.prompt()).toContain("mcp__routr__roster");
  expect(await a.prompt()).toBe("");
  const { participant } = await a.use("roster");
  await b.use("message", { to: participant, request: false, key: (await b.use("roster")).key, text: "Hold your edits" });
  // A line the harness never took is offered again.
  expect(await a.prompt(true)).toBe("");
  const told = await a.prompt();
  expect(JSON.parse(told).hookSpecificOutput.hookEventName).toBe("UserPromptSubmit");
  expect(told).toContain("mcp__routr__inbox");
  expect(told).toContain("mcp__routr__read");
  expect(told).not.toMatch(/Hold your edits|Release coordination|the person's own words/);
  expect(await a.prompt()).toBe("");
  expect((await a.use("inbox"))[0].read).toBe(false);
});
