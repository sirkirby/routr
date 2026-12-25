import { expect } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { recordStore } from "../../src/workers/worker-record.ts";
import { workerEndpoint } from "../../src/teams/claude-worker.ts";
import { claudeProtocol, hookResponse } from "../../src/teams/claude-protocol.ts";
import { participate } from "../../src/teams/claude-session.ts";
import { projectStore } from "../../src/teams/store.ts";
import { approveRequest, invokeRequest } from "../../src/teams/requests.ts";
import { messageKey } from "../../src/teams/mail.ts";
import { alpha, fixture, spec, test } from "./fixture.mjs";

function setup(isolated = false) {
  const f = fixture(), { api, clock, cwd, peer, reserve } = f;
  const owner = api.join(alpha).participant;
  participate(cwd, true, clock);
  projectStore(cwd, clock).edit(s => { s.members.find(m => m.id === owner).route = "a".repeat(64); });
  const worker = { ...spec("writer", "a", isolated), session: crypto.randomUUID() };
  const target = reserve(alpha, worker);
  const state = changes => writeFileSync(join(recordStore().runDir(worker.name), "state.json"), JSON.stringify({
    format: 1, gen: 1, session_id: worker.session, state: "working", turn: 1, turns: [{ turn: 1 }],
    holder_pid: process.pid, harness_pid: process.ppid, ...changes,
  }));
  state({});
  const env = { ROUTR_WORKER: "1", CLAUDE_CODE_SESSION_ID: worker.session };
  const open = (dir = peer, extra = {}) => workerEndpoint(dir, { clock, env: { ...env, ...extra } });
  const hook = async (input, dir = peer) => hookResponse(await open(dir, { CLAUDE_CODE_CHILD_SESSION: "1" }),
    { session_id: worker.session, cwd: dir, ...input });
  const start = (extra, dir) => hook({ hook_event_name: "SessionStart", source: "startup", ...extra }, dir);
  const grant = async (name, args) => (await hook({ hook_event_name: "PreToolUse", tool_name: "mcp__routr__" + name,
    tool_input: args }))?.hookSpecificOutput.updatedInput;
  return { ...f, worker, state, open, start, grant, owner, target };
}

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
  expect((await waiting).result.tools.map(t => t.name).sort()).toEqual(["ack", "answer", "inbox", "question", "read", "reply", "requests"]);
  state({});
  api.launch(alpha, worker.run, "accepted");
  expect(await grant("roster", {})).toBeUndefined();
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
  api.message(alpha, { reply_to: asked.question, key: messageKey(clock()), text: "Scope" });
  expect(await call("reply", asked)).toMatchObject({ sender: owner, text: "Scope" });
  await server.close();
});

test("worker startup requires matching holder, parent, checkout and direct event", async () => {
  const { api, cwd, start, state, open, worker, grant } = setup();
  expect(await open(cwd, { ROUTR_WORKER: "0" })).toBeUndefined();
  expect(await start({ agent_id: "native" })).toBeUndefined();
  expect(await start({}, cwd)).toBeUndefined();
  for (const bad of [{ gen: 2 }, { state: "idle" }, { harness_pid: process.ppid + 1 },
    { holder_pid: null }, { session_id: crypto.randomUUID() }]) {
    state(bad);
    expect(await start()).toBeUndefined();
  }
  state({});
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

function leadCalls({ cwd, clock, owner }) {
  const project = projectStore(cwd, clock);
  const member = s => s.members.find(m => m.id === owner);
  return (name, args = {}, start) => {
    const callId = project.edit((s, now) => approveRequest(s, member(s), now, name, args));
    return invokeRequest(project, member, async () => true, name, { ...args, callId }, { start });
  };
}

test("an idle or resumed worker cannot receive new mail on the original connection", async () => {
  const f = setup(), use = leadCalls(f);
  await f.start();
  f.api.launch(alpha, f.worker.run, "accepted");
  expect(await (await (await f.open()).connect()).available()).toBe(true);
  const send = () => use("message", { key: messageKey(f.clock()), to: f.target, text: "Still there?", request: true });
  const { message_id } = await send();
  for (const changed of [{ state: "idle", turns: [{ turn: 1, outcome: "finished" }] }, { gen: 2 }, { holder_pid: null }]) {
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
  expect(() => f.reserve(alpha, f.worker)).toThrow();
  expect(f.reserve(alpha, spec(f.worker.name, "b"))).not.toBe(f.target);
});
