import { expect } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { recordStore } from "../../src/workers/worker-record.ts";
import { workerEndpoint } from "../../src/teams/claude-worker.ts";
import { claudeProtocol, hookResponse } from "../../src/teams/protocol.ts";
import { claudeSession, participate } from "../../src/teams/claude-session.ts";
import { projectStore, TeamError } from "../../src/teams/store.ts";
import { approveRequest, invokeRequest } from "../../src/teams/requests.ts";
import { messageKey } from "../../src/teams/mail.ts";
import { accept, finish, publish } from "../../src/teams/continuation.ts";
import { alpha, fixture, spec, test } from "./fixture.mjs";

const ownerRoute = "a".repeat(64);
function setup(isolated = false, f = fixture(), name = "writer", digit = "a") {
  const { api, clock, cwd, peer, reserve } = f;
  const owner = api.join(alpha).participant;
  participate(cwd, true, clock);
  projectStore(cwd, clock).edit(s => { s.members.find(m => m.id === owner).route = ownerRoute; });
  const worker = { ...spec(name, digit, isolated), session: crypto.randomUUID() };
  const target = reserve(alpha, worker, ownerRoute);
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
  expect(early.result.content[0].text).toBe("Local request unavailable.");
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

test("direct workers can share a notice only while their lead grants that exact pair", async () => {
  const a = setup(), b = setup(false, a, "reader", "b"), use = leadCalls(a);
  const connect = async f => {
    await f.start();
    f.api.launch(alpha, f.worker.run, "accepted");
    const channel = await (await f.open()).connect();
    expect(await channel.available()).toBe(true);
    const invoke = async (name, args = {}) => channel.invoke(name, await f.grant(name, args));
    return { channel, invoke };
  };
  const { channel, invoke } = await connect(a), other = await connect(b);
  const grant = { left: a.target, right: b.target, allow: true };
  const note = { key: messageKey(a.clock()), to: b.target, text: "Use both columns" };
  const project = projectStore(a.cwd, a.clock);
  const owner = s => s.members.find(m => m.id === a.owner);
  const revokeBeforePublication = async () => {
    const callId = project.edit((s, now) => approveRequest(s, owner(s), now, "peers", grant));
    expect(callId).toBeString();
    expect(await invokeRequest(project, owner, async () => {
      await use("peers", { ...grant, allow: false });
      return true;
    }, "peers", { ...grant, callId })).toBeUndefined();
    expect(await a.grant("peer_note", note)).toBeUndefined();
  };
  await revokeBeforePublication();
  expect(await a.grant("peer_note", note)).toBeUndefined();
  expect(await a.grant("peers", grant)).toBeUndefined();
  expect(await a.grant("peer_history", {})).toBeUndefined();
  expect(await use("peers", grant)).toEqual({ allowed: true });
  expect((await invoke("roster")).members.map(m => m.participant)).toEqual([a.owner, a.target, b.target]);
  for (const to of ["project", "team", a.owner, a.target])
    expect(await a.grant("peer_note", { ...note, to })).toBeUndefined();
  expect(await a.grant("peer_note", { ...note, request: true })).toBeUndefined();
  const held = await a.grant("peer_note", note);
  expect(held.callId).toBeString();
  project.edit(s => { owner(s).status = "detached"; });
  expect(await channel.invoke("peer_note", held)).toBeUndefined();
  project.edit(s => { owner(s).status = "open"; });
  expect(await channel.invoke("peer_note", held)).toBeUndefined();
  const altered = await a.grant("peer_note", note);
  expect(await channel.invoke("peer_note", { ...altered, text: "other" })).toBeUndefined();
  expect(await channel.invoke("peer_note", altered)).toBeUndefined();
  const posted = await invoke("peer_note", note), id = { message_id: posted.message_id };
  expect(await invoke("peer_note", note)).toEqual(posted);
  const listing = await use("peer_history");
  expect(listing).toHaveLength(1);
  expect(JSON.stringify(listing)).not.toContain(note.text);
  expect(await use("peer_history", id)).toMatchObject({ ...id, correspondence: note.text });
  // The two workers can be polling while the lead inspects their exchange.
  // Only the transaction after the single approval spend may be retried.
  const callId = project.edit((s, now) => approveRequest(s, owner(s), now, "peer_history", id));
  let checks = 0;
  const busy = { ...project, edit(fn) {
    if (checks > 0 && checks <= 10) throw new TeamError("busy");
    return project.edit(fn);
  } };
  const inspect = () => invokeRequest(busy, owner, async () => { checks++; return true; }, "peer_history", { ...id, callId });
  expect(await inspect()).toMatchObject({ ...id, correspondence: note.text });
  expect(await inspect()).toBeUndefined();
  expect(await use("inbox")).toEqual([]);
  expect(await use("ack", id)).toBeUndefined();
  expect((await other.invoke("inbox")).messages[0]).toMatchObject({ ...id, request: false, acknowledged: false });
  const pending = await a.grant("peer_note", { ...note, key: messageKey(a.clock()) });
  expect(pending.callId).toBeString();
  expect(await use("peers", { ...grant, allow: false })).toEqual({ allowed: false });
  expect((await invoke("roster")).members).toHaveLength(2);
  expect(await b.grant("read", id)).toBeUndefined();
  await use("peers", grant);
  expect(await channel.invoke("peer_note", pending)).toBeUndefined();
  expect(await use("peer_history")).toEqual(listing);
  // The foreground check happens between consumption and publication.
  const delayed = await a.grant("peer_note", { ...note, key: messageKey(a.clock()) });
  const reset = async () => {
    await use("peers", { ...grant, allow: false });
    await use("peers", grant);
    return true;
  };
  expect(await invokeRequest(project, s => s.members.find(m => m.id === a.target),
    reset, "peer_note", delayed)).toBeUndefined();
  await revokeBeforePublication();
  expect(await use("peer_history")).toEqual(listing);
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

test("a linked answer is private and a refused notice needs an explicit new approval to retry", async () => {
  const f = setup(), use = leadCalls(f), project = projectStore(f.cwd, f.clock);
  await f.start();
  f.api.launch(alpha, f.worker.run, "accepted");
  const channel = await (await f.open()).connect();
  expect(await channel.available()).toBe(true);
  const invoke = async (name, args) => channel.invoke(name, await f.grant(name, args));
  const { question } = await invoke("question", { key: messageKey(f.clock()), text: "Which values?" });
  const args = { run: f.worker.run, reply_to: question, key: messageKey(f.clock()), text: "Both" };
  const me = s => s.members.find(m => m.id === f.owner);
  const grant = () => project.edit((s, now) => approveRequest(s, me(s), now, "reply_and_notify", args));
  expect(grant()).toBeUndefined();
  await use("read", { message_id: question });
  expect(await use("reply_and_notify", { ...args, run: "b".repeat(32) })).toBeUndefined();
  expect(await use("reply_and_notify", { ...args, kind: "fix" })).toBeUndefined();
  const callId = grant();
  expect(callId).toBeString();
  const attempt = input => invokeRequest(project, me, async () => true, "reply_and_notify", { ...input, callId });
  expect(await attempt({ ...args, retry: true })).toBeUndefined();
  expect(await attempt(args)).toBeUndefined();
  const result = await use("reply_and_notify", args);
  expect(result).toEqual({ message_id: expect.any(String), continuation: "refused" });
  expect(await use("reply_and_notify", { ...args, text: "One" })).toBeUndefined();
  expect(JSON.stringify(result)).not.toContain("Both");
  expect(await use("reply_and_notify", args)).toEqual(result);
  const fresh = { ...args, key: messageKey(f.clock()), retry: true };
  expect(await use("reply_and_notify", fresh)).toEqual(result);
  expect((await invoke("reply", { question })).text).toBe("Both");
  expect(await use("reply_and_notify", fresh)).toEqual(result);
  expect(await use("reply_and_notify", { ...fresh, key: messageKey(f.clock()) })).toBeUndefined();
  expect(await f.grant("reply_and_notify", args)).toBeUndefined();
  await channel.disconnect();
});

test("a new approval can fence a stranded reminder but cannot repeat a claimed one", async () => {
  const f = setup(), use = leadCalls(f), project = projectStore(f.cwd, f.clock);
  await f.start();
  f.api.launch(alpha, f.worker.run, "accepted");
  const channel = await (await f.open()).connect();
  expect(await channel.available()).toBe(true);
  const key = () => messageKey(f.clock());
  const { question } = await channel.invoke("question", await f.grant("question", { key: key(), text: "Path?" }));
  await use("read", { message_id: question });
  const args = { run: f.worker.run, reply_to: question, key: key(), text: "Both" };
  const me = s => s.members.find(m => m.id === f.owner);
  // The sender exited immediately after publication.
  const { notice } = publish(project, me, { ...args, kind: "other" }, () => 1);
  expect((await use("reply_and_notify", args)).continuation).toBe("pending");
  const retry = { ...args, retry: true, key: key() };
  const grant = input => project.edit((s, now) => approveRequest(s, me(s), now, "reply_and_notify", input));
  const callId = grant(retry);
  expect(callId).toBeString();
  const holder = { ...f.worker, gen: 1, pid: process.ppid };
  expect(accept(project, notice.attempt, { ...holder, pid: process.pid })).toBe(false);
  let checks = 0, claimed;
  const live = async () => {
    if (++checks === 1) return true;
    claimed = project.edit(s => s.messages.find(m => m.reply_to === question).continuation.attempt);
    // The holder has claimed before the sender disconnects.
    accept(project, claimed, holder);
    return false;
  };
  const result = await invokeRequest(project, me, live, "reply_and_notify", { ...retry, callId });
  expect(result.continuation).toBe("uncertain");
  expect(claimed).not.toBe(notice.attempt);
  expect(accept(project, notice.attempt, holder)).toBe(false);
  expect(grant({ ...retry, key: key() })).toBeUndefined();
  finish(project, claimed, "written");
  expect(await use("reply_and_notify", retry)).toEqual({ ...result, continuation: "written" });
  expect((await use("cancel", { message_id: result.message_id })).recall).toBe("too_late");
  await channel.disconnect();
});

test("a fresh worker hook tolerates brief contention before it can identify the worker", async () => {
  const f = setup();
  await f.start();
  f.api.launch(alpha, f.worker.run, "accepted");
  const channel = await (await f.open()).connect();
  expect(await channel.available()).toBe(true);
  const guard = f.file + ".takeover";
  writeFileSync(guard, JSON.stringify({ pid: process.pid, token: "busy" }), { flag: "wx" });
  const release = setTimeout(() => rmSync(guard), 180);
  try {
    const approved = await f.grant("roster", {});
    expect(await channel.invoke("roster", approved)).toHaveProperty("members");
  } finally {
    clearTimeout(release);
    rmSync(guard, { force: true });
    await channel.disconnect();
  }
});

test("closing worker input interrupts both approval spends while the project stays busy", async () => {
  const f = setup();
  await f.start();
  f.api.launch(alpha, f.worker.run, "accepted");
  const controller = new AbortController();
  const channel = await (await f.open()).connect(controller.signal);
  expect(await channel.available()).toBe(true);
  const roster = await f.grant("roster", {});
  const question = await f.grant("question", { key: messageKey(f.clock()), text: "Which path?" });
  const guard = f.file + ".takeover";
  writeFileSync(guard, JSON.stringify({ pid: process.pid, token: "busy" }), { flag: "wx" });
  const both = Promise.all([channel.invoke("roster", roster), channel.invoke("question", question)]);
  await Bun.sleep(140);
  controller.abort();
  try {
    expect(await Promise.race([both, Bun.sleep(400).then(() => "timeout")])).toEqual([undefined, undefined]);
  } finally {
    rmSync(guard);
    await both;
    await channel.disconnect();
  }
  const replacement = await (await f.open()).connect();
  expect(await replacement.available()).toBe(true);
  expect(await replacement.invoke("roster", roster)).toBeUndefined();
  expect(await replacement.invoke("question", question)).toBeUndefined();
  await replacement.disconnect();
});

test("a reminder never publishes to an idle, resumed or disconnected worker", async () => {
  const f = setup(), use = leadCalls(f);
  await f.start();
  f.api.launch(alpha, f.worker.run, "accepted");
  const channel = await (await f.open()).connect();
  expect(await channel.available()).toBe(true);
  const { question } = await channel.invoke("question", await f.grant("question", { key: messageKey(f.clock()), text: "Which?" }));
  await use("read", { message_id: question });
  const args = { key: messageKey(f.clock()), run: f.worker.run, reply_to: question, text: "Both" };
  for (const state of [{ state: "idle" }, { gen: 2 }, {}]) {
    f.state(state);
    if (!Object.keys(state).length) await channel.disconnect();
    await expect(use("reply_and_notify", args)).rejects.toThrow("unavailable");
    expect(await use("requests")).toMatchObject([{ message_id: question, read: true }]);
    expect(projectStore(f.cwd, f.clock).edit(s => s.messages.length)).toBe(1);
  }
});

test("foreground loss spends approval and fences handoff on both sides of publication", async () => {
  const f = setup(), use = leadCalls(f), project = projectStore(f.cwd, f.clock);
  await f.start();
  f.api.launch(alpha, f.worker.run, "accepted");
  const channel = await (await f.open()).connect();
  expect(await channel.available()).toBe(true);
  const { question } = await channel.invoke("question", await f.grant("question", { key: messageKey(f.clock()), text: "Which?" }));
  await use("read", { message_id: question });
  const args = { key: messageKey(f.clock()), run: f.worker.run, reply_to: question, text: "Both" };
  const me = s => s.members.find(m => m.id === f.owner);
  const grant = input => project.edit((s, now) => approveRequest(s, me(s), now, "reply_and_notify", input));
  const first = grant(args);
  const attempt = (callId, live = async () => true) => invokeRequest(project, me, live, "reply_and_notify", { ...args, callId });
  await expect(attempt(first, async () => false)).rejects.toThrow("unavailable");
  expect(await attempt(first)).toBeUndefined();
  expect(project.edit(s => s.messages.length)).toBe(1);
  const second = grant(args);
  let checks = 0;
  const result = await attempt(second, async () => ++checks === 1);
  expect(result.continuation).toBe("refused");
  expect(checks).toBe(2);
  expect(await attempt(second)).toBeUndefined();
  expect((await channel.invoke("inbox", await f.grant("inbox", {}))).messages[0].message_id).toBe(result.message_id);
  await channel.invoke("ack", await f.grant("ack", { message_id: result.message_id }));
  expect(grant({ ...args, retry: true, key: messageKey(f.clock()) })).toBeUndefined();
  expect(await use("reply_and_notify", args)).toEqual(result);
  await channel.disconnect();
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
  const terminal = { address: "t7", state: "live", status: "idle", parent: null,
    foreground: { pid: process.ppid, name: "claude", cwd, argv: ["claude"] } };
  const session = crypto.randomUUID(), next = crypto.randomUUID();
  const endpoint = id => claudeSession(cwd, { clock, env: { HC_TERMINAL_ID: "t7", HC_TERMINAL_SOCKET: "local",
    CLAUDE_CODE_SESSION_ID: id, CLAUDE_CODE_ENTRYPOINT: "cli" }, run: async () => ({ code: 0, out: JSON.stringify(terminal), err: "" }) });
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
