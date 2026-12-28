import { expect } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { recordStore } from "../../src/workers/worker-record.ts";
import { claudeProtocol, hookResponse } from "../../src/teams/protocol.ts";
import { claudeSession } from "../../src/teams/claude-session.ts";
import { projectStore } from "../../src/teams/store.ts";
import { messageKey } from "../../src/teams/mail.ts";
import { alpha, spec, test } from "./fixture.mjs";
import { leadCalls, ownerRoute, setup } from "./worker-fixture.mjs";

test("an early direct worker hook binds the reserved run and exposes only worker tools", async () => {
  const { api, open, start, grant, worker, state, clock, target, owner } = setup();
  state({ session_id: null });
  const server = claudeProtocol(await open());
  const rpc = (method, params) => server.respond({ jsonrpc: "2.0", id: 1, method, params });
  await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "fixture", version: "1" } });
  await server.respond({ jsonrpc: "2.0", method: "notifications/initialized" });
  const waiting = rpc("tools/list");
  expect((await start()).hookSpecificOutput.additionalContext).toContain("question");
  expect(await grant("inbox", {})).toBeUndefined();
  expect((await waiting).result.tools.map(t => t.name).sort()).toEqual(["ack", "answer", "inbox", "peer_note", "question", "read", "reply", "requests", "roster"]);
  state({});
  api.launch(alpha, worker.run, "accepted");
  expect(await grant("peers", {})).toBeUndefined();
  const call = async (name, args) => {
    const r = await rpc("tools/call", { name, arguments: await grant(name, args) });
    return JSON.parse(r.result.content[0].text);
  };
  const sent = api.message(alpha, { key: messageKey(clock()), to: target, text: "Revised", request: false });
  const { key, messages } = await call("inbox", {});
  expect(messages[0].message_id).toBe(sent.message_id);
  expect((await call("read", { message_id: sent.message_id })).correspondence).toBe("Revised");
  const asked = await call("question", { key, text: "What changed?" });
  expect(api.read(alpha, asked.question).text).toBe("What changed?");
  const early = await rpc("tools/call", { name: "reply", arguments: asked });
  expect(early.result.isError).toBe(true);
  expect(early.result.content).toEqual([{ type: "text", text: expect.any(String) }]);
  expect(JSON.stringify(early.result)).not.toContain(asked.question);
  api.message(alpha, { reply_to: asked.question, key: messageKey(clock()), text: "Scope" });
  expect(await call("reply", asked)).toMatchObject({ sender: owner, text: "Scope" });
  await server.close();
});

test("worker startup requires matching holder, parent, checkout and direct event", async () => {
  const f = setup(), { api, cwd, start, state, open, worker, grant } = f;
  expect(await open(cwd, { ROUTR_WORKER: "0" })).toBeUndefined();
  expect(await start({ agent_id: "native" })).toBeUndefined();
  expect(await start({}, cwd)).toBeUndefined();
  // Each invalid start waits for the holder to publish its state. Give them separate runs so the waits overlap.
  const invalid = [{ gen: 2 }, { state: "idle" }, { harness_pid: process.ppid + 1 },
    { holder_pid: null }, { session_id: crypto.randomUUID() }];
  const attempts = invalid.map((bad, i) => {
    const run = setup(false, f, "invalid" + i, String(i + 1));
    run.state(bad);
    return run.start();
  });
  for (const result of await Promise.all(attempts)) expect(result).toBeUndefined();
  expect(await start()).toBeDefined();
  api.launch(alpha, worker.run, "accepted");
  const live = await (await open()).connect();
  expect(await live.available()).toBe(true);
  const args = await grant("inbox", {});
  expect(args.callId).toBeString();
  state({ harness_pid: process.ppid + 1 });
  expect(await live.invoke("inbox", args)).toBeUndefined();
  expect(await live.available()).toBe(false);
  expect(await grant("inbox", {})).toBeUndefined();
});

test("a blind reviewer receives no worker registration or discovery hint", async () => {
  expect(await setup(true).start()).toBeUndefined();
});

test("an idle or resumed worker cannot receive new mail on the original connection", async () => {
  const f = setup(), use = leadCalls(f);
  await f.start();
  f.api.launch(alpha, f.worker.run, "accepted");
  expect(await (await (await f.open()).connect()).available()).toBe(true);
  const send = () => use("message", { key: messageKey(f.clock()), to: f.target, text: "Still there?", request: true });
  const { message_id } = await send();
  for (const changed of [{ state: "idle", turns: [{ turn: 1, outcome: "finished" }] }, { gen: 2 }, { holder_pid: null }, { harness_pid: process.pid }]) {
    f.state(changed);
    expect((await use("roster")).members.find(m => m.participant === f.target).delivery).toBe("unavailable");
    expect((await use("status", { message_id })).recipients[0].delivery).toBe("unavailable");
    await expect(send()).rejects.toThrow("unavailable");
  }
});

test("launch approval is spent on entry and slow checkout still rechecks the live owner", async () => {
  const f = setup(), use = leadCalls(f);
  const args = { name: "worker", model: "model", effort: "low", worktree: "branch", base: "HEAD",
    task_file: join(f.cwd, "task"), advice: join(f.cwd, "advice") };
  await use("launch_worker", args, async (_, current) => {
    expect(await current()).toBe(true);
    f.advance(15000);
    expect(await current()).toBe(true);
    f.api.leave(alpha);
    expect(await current()).toBe(false);
  });
});

test("only one live worker connection receives calls and a reconnect retires old approvals", async () => {
  const f = setup(), use = leadCalls(f);
  f.state({ harness_pid: null, session_id: null });
  const startup = f.start();
  setTimeout(() => f.state({}), 30);
  expect(await startup).toBeDefined();
  f.api.launch(alpha, f.worker.run, "accepted");
  const live = async () => (await f.open()).connect();
  const first = await live(), other = await live();
  expect(await first.available()).toBe(true);
  expect(await other.available()).toBe(false);
  const stale = await f.grant("inbox", {});
  expect(stale.callId).toBeString();
  await first.disconnect();
  const worker = (await use("roster")).members.find(m => m.participant === f.target);
  expect(worker.delivery).toBe("unavailable");
  expect(await f.grant("inbox", {})).toBeUndefined();
  const second = await live();
  expect(await second.available()).toBe(true);
  await first.disconnect();
  expect(await second.invoke("inbox", stale)).toBeUndefined();
  expect((await second.invoke("inbox", await f.grant("inbox", {}))).messages).toEqual([]);
  await second.disconnect();
  f.state({ state: "idle", turns: [{ turn: 1, outcome: "finished" }] });
  expect((await use("progress")).workers[0].turns[0].outcome).toBe("finished");
});

test("only a cleaned up pending run can be retired and its old session stays retired", async () => {
  const f = setup(), use = leadCalls(f), run = { run: f.worker.run };
  f.api.launch(alpha, f.worker.run, "uncertain");
  const dir = recordStore().runDir(f.worker.name);
  await expect(use("retire_worker", run)).rejects.toThrow();
  rmSync(join(dir, "worker.json"));
  await expect(use("retire_worker", run)).rejects.toThrow();
  rmSync(dir, { recursive: true });
  expect(await use("retire_worker", run)).toEqual({ retired: true });
  expect(await f.open()).toBeUndefined();
  expect(() => f.reserve(alpha, f.worker, ownerRoute)).toThrow();
  expect(f.reserve(alpha, spec(f.worker.name, "b"), ownerRoute)).not.toBe(f.target);
});

test("a bound worker can retrieve its answer while the lead reconnects", async () => {
  const f = setup(), use = leadCalls(f), project = projectStore(f.cwd, f.clock);
  await f.start();
  f.api.launch(alpha, f.worker.run, "accepted");
  const channel = await (await f.open()).connect();
  expect(await channel.available()).toBe(true);
  const invoke = async (tool, args) => channel.invoke(tool, await f.grant(tool, args));
  const { question } = await invoke("question", { key: messageKey(f.clock()), text: "Which?" });
  await use("read", { message_id: question });
  expect(await use("reply", { reply_to: question, text: "Both" })).toBeDefined();
  project.edit(s => { s.members.find(m => m.id === f.owner).status = "detached"; });
  expect(await channel.available()).toBe(true);
  expect(await invoke("reply", { question })).toMatchObject({ text: "Both" });
  expect(await f.grant("question", { key: messageKey(f.clock()), text: "More?" })).toBeUndefined();
  expect(await f.start()).toBeUndefined();
  const extra = await f.open();
  expect(extra).toBeDefined();
  expect(await extra.connect()).toBeUndefined();
  await channel.disconnect();
  expect(await f.open()).toBeUndefined();
});

test("a lead detaching before discovery cannot sponsor a new worker connection", async () => {
  const f = setup(), project = projectStore(f.cwd, f.clock);
  await f.start();
  f.api.launch(alpha, f.worker.run, "accepted");
  const channel = await (await f.open()).connect();
  const ownerStatus = status => project.edit(s => { s.members.find(m => m.id === f.owner).status = status; });
  ownerStatus("detached");
  expect(await channel.available()).toBe(false);
  expect(await f.open()).toBeUndefined();
  ownerStatus("open");
  expect(await channel.available()).toBe(true);
  await channel.disconnect();
});

test("an enrolled worker can read a reply after clear and during a bounded exit grace", async () => {
  const { cwd, clock, start, open, grant, worker, api, owner, advance } = setup();
  await start();
  api.launch(alpha, worker.run, "accepted");
  const channel = await (await open()).connect();
  const session = crypto.randomUUID(), next = crypto.randomUUID();
  const endpoint = id => claudeSession(cwd, { clock, env: { CLAUDE_CODE_SESSION_ID: id, CLAUDE_CODE_ENTRYPOINT: "cli" } });
  const lead = await endpoint(session);
  await lead.hook({ cwd, hook_event_name: "SessionStart", source: "startup", session_id: session });
  const server = await lead.connect();
  // Transfer the fixture reservation to the verified server before exercising the hooks.
  projectStore(cwd, clock).edit(s => {
    const w = s.members.find(m => m.worker?.owner === owner);
    w.worker.owner = server.joined.participant;
  });
  expect(await channel.available()).toBe(true);
  const call = async (name, args) => channel.invoke(name, await grant(name, args));
  const key = messageKey(clock());
  const { question } = await call("question", { key, text: "What changed?" });
  await lead.hook({ cwd, session_id: session, hook_event_name: "SessionEnd", reason: "clear" });
  const cleared = await endpoint(next);
  expect(await cleared.hook({ cwd, session_id: next, hook_event_name: "SessionStart", source: "clear" })).toBe("startup");
  expect(await channel.available()).toBe(true);
  const use = async (name, args) => server.invoke(name, { ...args, callId: await cleared.hook({
    cwd, session_id: next, hook_event_name: "PreToolUse", tool_name: "mcp__routr__" + name, tool_input: args }) });
  expect((await use("read", { message_id: question })).correspondence).toBe("What changed?");
  expect(await use("reply", { reply_to: question, text: "The key" })).toBeDefined();
  await cleared.hook({ cwd, session_id: next, hook_event_name: "SessionEnd", reason: "prompt_input_exit" });
  const resume = await hookResponse(cleared, { cwd, session_id: next, hook_event_name: "SessionStart", source: "resume" });
  expect(resume.hookSpecificOutput.additionalContext).toContain("routr wait --name");
  expect(await cleared.connect()).toBeUndefined();
  expect(await grant("question", { key, text: "new" })).toBeUndefined();
  advance(599_999);
  expect(await call("reply", { question })).toMatchObject({ text: "The key" });
  expect(await channel.available()).toBe(true);
  advance(1);
  expect(await channel.available()).toBe(false);
});
