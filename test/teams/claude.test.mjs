import { expect } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { recordStore } from "../../src/workers/worker-record.ts";
import { projectStore, TeamError } from "../../src/teams/store.ts";
import { spend } from "../../src/teams/requests.ts";
import { team } from "../../src/teams/team.ts";
import { messageKey } from "../../src/teams/mail.ts";
import { localProject } from "../../src/platform/git-checkout.ts";
import { leadStart, claudeCalls, claudeWorkerCalls, workerStart } from "../../src/teams/claude.ts";
import { test, alpha, beta, fill, fixture, spec, worker } from "./fixture.mjs";

const session = "33333333-4444-4333-8444-555555555555";
const hook = (cwd) => ({ session_id: session, cwd, hook_event_name: "SessionStart", source: "startup" });

test("a direct startup in the reserved checkout finds its worker without a run argument", async () => {
  const { api, reserve, confirm, cwd, peer } = fixture();
  const bound = { ...spec("writer", "b"), session }, caller = worker(bound);
  api.join(alpha);
  expect(await workerStart(peer, hook(peer), caller.instance)).toBeUndefined();
  reserve(alpha, bound);
  expect(await workerStart(cwd, hook(cwd), caller.instance)).toBeUndefined();
  expect(await workerStart(cwd, hook(peer), caller.instance)).toBeUndefined();
  for (const extra of [{ agent_id: null }, { agent_type: "native" }, { parent_thread_id: "" }, { team_name: "peer" },
    { forked_from_id: "fork" }, { source: "resume" }, { session_id: "bad" }, { hook_event_name: "Stop" }])
    expect(await workerStart(peer, { ...hook(peer), ...extra }, "different")).toBeUndefined();
  expect(api.roster(alpha)[1].last_seen).toBeNull();
  expect(await workerStart(peer, hook(peer), caller.instance)).toBe("pending");
  expect(() => api.inbox(caller)).toThrow();
  confirm(alpha, bound);
  api.launch(alpha, bound.run, "accepted");
  expect(team(peer).roster(caller)[0].role).toBe("lead");
  expect(await workerStart(peer, hook(peer), caller.instance)).toBe("joined");
  expect(await workerStart(peer, hook(peer), "different")).toBe("conflict");
  expect(() => api.inbox(caller)).toThrow();
});

test("a startup after an uncertain launch stays pending until the lead reconciles it", async () => {
  const { api, reserve, confirm, peer } = fixture();
  const bound = { ...spec("writer", "b"), session }, caller = worker(bound);
  api.join(alpha);
  reserve(alpha, bound);
  api.launch(alpha, bound.run, "uncertain");
  expect(await workerStart(peer, hook(peer), caller.instance)).toBe("pending");
  expect(() => team(peer).inbox(caller)).toThrow();
  confirm(alpha, bound);
  expect(() => api.launch(alpha, bound.run, "accepted")).toThrow();
  api.launch(alpha, bound.run, "accepted", true);
  expect(team(peer).inbox(caller)).toEqual([]);
});

test("a withdrawn or replaced launch cannot use a late hook to become a lead", async () => {
  const { api, reserve, peer } = fixture();
  api.join(alpha);
  const first = { ...spec("writer", "a"), session };
  reserve(alpha, first);
  rmSync(recordStore().runDir(first.name), { recursive: true });
  expect(await workerStart(peer, hook(peer), "new")).toBeUndefined();
  api.launch(alpha, first.run, "refused");
  reserve(alpha, spec("writer", "b"));
  expect(await workerStart(peer, hook(peer), "new")).toBeUndefined();
  expect(api.roster(alpha).map((m) => m.role)).toEqual(["lead", "worker"]);
});

function setup() {
  const f = fixture(), { cwd, api, clock } = f;
  const who = { role: "lead", harness: "claude", session, instance: "private-live-instance" };
  api.join(alpha);
  const to = api.join(who).participant;
  const ask = () => api.message(alpha, { key: messageKey(clock()), text: "question", request: true, to }).message_id;
  const request = ask(), calls = claudeCalls(cwd, who, "routr", clock);
  const event = (name = "inbox", args = {}) => ({
    session_id: session, cwd, hook_event_name: "PreToolUse", tool_name: "mcp__routr__" + name, tool_input: args,
  });
  return { ...f, who, calls, ask, request, event };
}

test("a direct Claude invocation grants only the exact operation, arguments, instance and request", async () => {
  const { api, file, who, calls, event, request, peer } = setup();
  for (const change of [{ agent_id: null }, { parent_thread_id: "child" }, { agent_type: "native" }, { cwd: peer },
    { hook_event_name: "PostToolUse" }, { session_id: crypto.randomUUID() }, { tool_input: { callId: "mine" } },
    { tool_name: "mcp__another__inbox" }, { tool_name: "mcp__routr__unknown" }, { tool_input: null }])
    expect(await calls.approve({ ...event(), ...change }, request)).toBeUndefined();
  const text = "Private proposed answer", args = { text };
  const approval = () => calls.approve(event("answer", args), request);
  const premature = await approval();
  expect(await calls.take("answer", { callId: premature, text })).toBeUndefined();
  const readId = await calls.approve(event(), request);
  expect(await calls.take("inbox", { callId: readId })).toEqual({ request, args: {} });
  expect(await calls.take("inbox", { callId: readId })).toBeUndefined();
  expect(api.status(alpha, request).recipients[0].read).toBe(false);
  api.read(who, request);
  expect(await calls.take("answer", { callId: premature, text })).toBeUndefined();
  expect(await calls.take("continue", { callId: await approval(), text })).toBeUndefined();
  const altered = await approval();
  expect(await calls.take("answer", { callId: altered, text: "different" })).toBeUndefined();
  expect(await calls.take("answer", { callId: altered, text })).toBeUndefined();
  const callId = await approval(), disk = readFileSync(file, "utf8");
  for (const sentinel of [callId, session, who.instance, text]) expect(disk).not.toContain(sentinel);
  expect(await calls.take("answer", { callId, text })).toEqual({ request, args });
  expect(await calls.take("answer", { callId, text })).toBeUndefined();
  expect(api.status(alpha, request).recipients[0].answer).toBeNull();
});

test("a delayed MCP call cannot follow a replacement request, a resumed session or a different server", async () => {
  const { api, calls, cwd, who, clock, event, request, ask, advance } = setup();
  const issue = async (id) => ({ callId: await calls.approve(event(), id) });
  const saved = await issue(request);
  api.cancel(alpha, request);
  const next = ask();
  expect(await calls.take("inbox", saved)).toBeUndefined();
  expect(await calls.approve(event(), request)).toBeUndefined();
  const expired = await issue(next);
  advance(10000);
  expect(await calls.take("inbox", expired)).toBeUndefined();
  expect(await claudeCalls(cwd, who, "other", clock).take("inbox", await issue(next))).toBeUndefined();
  const late = await issue(next), resumed = { ...who, instance: "replacement" };
  api.join(resumed, who.instance);
  expect(await calls.take("inbox", late)).toBeUndefined();
  expect(await claudeCalls(cwd, resumed, "routr", clock).take("inbox", late)).toBeUndefined();
  expect(api.status(alpha, next).recipients[0].read).toBe(false);
});

test("two processes sharing a server proof cannot both take one call", async () => {
  const { home, cwd, calls, request, who, event, clock } = setup();
  const callId = await calls.approve(event(), request);
  const code = `import { claudeCalls } from ${JSON.stringify(new URL("../../src/teams/claude.ts", import.meta.url).href)};
    const { who, callId } = JSON.parse(await Bun.stdin.text());
    const bridge = claudeCalls(process.cwd(), who, "routr", () => ${clock()});
    console.log(await bridge.take("inbox", { callId }) ? "allowed" : "denied");`;
  async function take() {
    const child = Bun.spawn([process.execPath, "--no-env-file", "-e", code], {
      cwd, env: { HOME: home, USERPROFILE: home, ROUTR_HOME: home, PATH: process.env.PATH },
      stdin: Buffer.from(JSON.stringify({ who, callId })), stdout: "pipe", stderr: "inherit",
    });
    const result = (await new Response(child.stdout).text()).trim();
    expect(await child.exited).toBe(0);
    return result;
  }
  expect((await Promise.all([take(), take()])).sort()).toEqual(["allowed", "denied"]);
});

test("malformed or duplicated proofs prevent reading and preserve the original file", async () => {
  const { file, calls, event, request } = setup();
  const callId = await calls.approve(event(), request);
  const original = JSON.parse(readFileSync(file, "utf8"));
  const [p] = original.permits;
  for (const permits of [[p, p], [{ ...p, extra: "unknown" }], [{ ...p, proof: "bad" }], null]) {
    const malformed = JSON.stringify({ ...original, permits });
    writeFileSync(file, malformed);
    expect(await calls.take("inbox", { callId })).toBeUndefined();
    expect(readFileSync(file, "utf8")).toBe(malformed);
  }
});

function workerSetup() {
  const f = fixture(), { api, clock, peer, start } = f;
  const owner = api.join(alpha).participant;
  api.join(beta);
  const bound = { ...spec("writer", "a"), session };
  start(alpha, bound);
  const who = worker(bound);
  const tools = claudeWorkerCalls(peer, who, "routr", clock);
  const event = (name, args) => ({ session_id: session, cwd: peer, hook_event_name: "PreToolUse", tool_name: "mcp__routr__" + name, tool_input: args });
  const invoke = async (name, args) => tools.invoke(name, { ...args, callId: await tools.approve(event(name, args)) });
  const ask = () => ({ key: messageKey(clock()), text: "Is the tenant part of the key?" });
  return { ...f, owner, tools, event, invoke, ask, who };
}

test("direct worker tools address the owner only and read only an answer to the original question", async () => {
  const { api, owner, tools, event, invoke, ask, clock, who } = workerSetup();
  const args = ask(), e = event("question", args);
  expect(await tools.approve({ ...e, agent_id: "native" })).toBeUndefined();
  expect(await invoke("question", { ...args, to: owner })).toBeUndefined();
  expect(await invoke("continue", args)).toBeUndefined();
  const callId = await tools.approve(e);
  const saved = await tools.invoke("question", { callId, ...args });
  expect(saved.question).toHaveLength(32);
  expect(await tools.invoke("question", { callId, ...args })).toBeUndefined();
  expect(await invoke("question", args)).toEqual(saved);
  expect(api.inbox(alpha)).toHaveLength(1);
  expect(api.inbox(beta)).toHaveLength(0);
  expect(await invoke("reply", saved)).toBeUndefined();
  expect(api.read(alpha, saved.question).text).toBe(args.text);
  const sent = api.message(alpha, { key: messageKey(clock()), reply_to: saved.question, text: "Yes" });
  const approved = await tools.approve(event("reply", saved));
  expect(await tools.invoke("reply", { callId: approved, question: sent.message_id })).toBeUndefined();
  expect(await tools.invoke("reply", { callId: approved, ...saved })).toBeUndefined();
  expect(api.status(alpha, sent.message_id).recipients[0].read).toBe(false);
  expect(await invoke("reply", saved)).toEqual({ ...saved, sender: owner, text: "Yes" });
  expect(api.status(alpha, sent.message_id).recipients[0].read).toBe(true);
  expect(api.inbox(who)).toHaveLength(0);
});

test("the worker cannot change its approved key or act after replacement", async () => {
  const { api, tools, ask, event, who, start } = workerSetup();
  const args = ask(), issue = () => tools.approve(event("question", args));
  expect(await tools.invoke("question", { callId: await issue(), ...ask() })).toBeUndefined();
  const callId = await issue();
  api.retire(alpha, who.run);
  start(alpha, spec("writer", "b"));
  expect(await tools.invoke("question", { callId, ...args })).toBeUndefined();
  expect(await issue()).toBeUndefined();
  expect(api.inbox(alpha)).toHaveLength(0);
});

test("a verified independent start sees just the other leads and never registers a worker or child", async () => {
  const { api, peer, cwd, file, clock, reserve } = fixture();
  const who = { role: "lead", harness: "claude", session, instance: "fresh" }, event = hook(peer);
  const proof = { caller: who, project: localProject(cwd) };
  const start = (e = event, p = proof) => leadStart(peer, e, p, clock);
  const id = api.join(alpha).participant;
  api.describe(alpha, "Storage reads");
  const initial = readFileSync(file, "utf8");
  for (const change of [{ agent_id: null }, { agent_type: "worker" }, { parent_session_id: session }, { team_name: "" },
    { parent_thread_id: "child" }, { forked_from_id: "fork" }, { source: "resume" }, { source: "compact" },
    { hook_event_name: "UserPromptSubmit" }, { cwd }, { session_id: crypto.randomUUID() }])
    expect(await start({ ...event, ...change })).toBeUndefined();
  expect(await start(event, { ...proof, project: "f".repeat(64) })).toBeUndefined();
  expect(await start(event, { ...proof, caller: { ...who, harness: "codex" } })).toBeUndefined();
  expect(await start(event, { ...proof, caller: worker(spec("writer", "a")) })).toBeUndefined();
  expect(readFileSync(file, "utf8")).toBe(initial);
  const joined = await start({ ...event, prompt: "private task", transcript_path: "private transcript" });
  expect(joined.leads).toEqual([{ participant: id, description: "Storage reads", presence: "active", delivery: "inbox" }]);
  expect((await start()).participant).toBe(joined.participant);
  expect(api.roster(alpha).map((m) => m.description)).toEqual(["Storage reads", ""]);
  expect(readFileSync(file, "utf8")).not.toContain("private");
  expect(await start(event, { ...proof, caller: { ...who, instance: "concurrent" } })).toBeUndefined();
  expect(() => api.roster(who)).toThrow();
  const other = { ...spec("writer", "c"), session: crypto.randomUUID() };
  reserve(alpha, other);
  const reserved = () => start({ ...event, session_id: other.session }, { ...proof, caller: { ...who, session: other.session } });
  expect(await reserved()).toBeUndefined();
  api.launch(alpha, other.run, "refused");
  expect(await reserved()).toBeUndefined();
  expect(api.roster(alpha).filter((m) => m.role === "lead")).toHaveLength(2);
});

test("the startup roster hands off to a quiet wait without reading mail or reviving an ended session", async () => {
  const { api, peer, cwd, clock } = fixture();
  const who = { role: "lead", harness: "claude", session, instance: "first" };
  const verified = { caller: who, project: localProject(cwd) };
  const initial = await leadStart(peer, hook(peer), verified, clock);
  expect(initial.leads).toEqual([]);
  expect((await api.wait(who, { roster_key: initial.roster_key })).leads).toBeUndefined();
  api.join(alpha);
  const letter = api.message(alpha, { to: initial.participant, request: true, text: "Private question", key: messageKey(clock()) });
  const news = await api.wait(who, { roster_key: initial.roster_key });
  expect(news.leads).toHaveLength(1);
  expect(news.messages.map((m) => m.message_id)).toEqual([letter.message_id]);
  expect(JSON.stringify(news)).not.toContain("Private question");
  expect(api.inbox(who)[0].read).toBe(false);
  const resumed = { ...who, instance: "resumed" };
  api.join(resumed, who.instance);
  expect(await leadStart(peer, hook(peer), verified, clock)).toBeUndefined();
  await expect(api.wait(who, news.selection)).rejects.toThrow("unavailable");
  expect(api.read(resumed, letter.message_id).text).toBe("Private question");
  api.leave(resumed);
  expect(await leadStart(peer, hook(peer), { ...verified, caller: resumed }, clock)).toBeUndefined();
  expect(api.roster(alpha)).toHaveLength(1);
});

test("only a verified predecessor can carry the inbox across a Claude resume", async () => {
  const { api, peer, cwd, clock } = fixture();
  const caller = { role: "lead", harness: "claude", session, instance: "original" };
  const proof = { caller, project: localProject(cwd) };
  const initial = await leadStart(peer, hook(peer), proof, clock);
  api.join(beta);
  const message = api.message(beta, { to: initial.participant, request: true, text: "Pending", key: messageKey(clock()) });
  const resume = { ...hook(peer), source: "resume" };
  const next = { ...proof, caller: { ...caller, instance: "new" } };
  const verified = { ...next, previous: caller.instance };
  expect(await leadStart(peer, { ...resume, previous: caller.instance }, next, clock)).toBeUndefined();
  expect(await leadStart(peer, hook(peer), verified, clock)).toBeUndefined();
  expect(await leadStart(peer, resume, { ...next, previous: "wrong" }, clock)).toBeUndefined();
  expect(await leadStart(peer, { ...resume, agent_id: "native" }, verified, clock)).toBeUndefined();
  expect(await leadStart(peer, { ...resume, source: "fork" }, verified, clock)).toBeUndefined();
  expect(api.inbox(caller)[0].read).toBe(false);
  expect((await leadStart(peer, resume, verified, clock)).participant).toBe(initial.participant);
  expect(() => api.inbox(caller)).toThrow();
  expect(await leadStart(peer, resume, verified, clock)).toBeUndefined();
  expect(api.read(next.caller, message.message_id).text).toBe("Pending");
  api.leave(next.caller);
  expect(await leadStart(peer, resume, { ...verified, previous: next.caller.instance }, clock)).toBeUndefined();
});

test("a live Stop handler can claim one fresh request without consuming ordinary mail or a second question", async () => {
  const { peer, api, clock, advance } = fixture();
  const who = { role: "lead", harness: "claude", session, instance: "active" };
  const to = api.join(who).participant;
  api.join(beta);
  const send = (request = true) => api.message(beta, { to, request, text: "private body", key: messageKey(clock()) }).message_id;
  const ordinary = send(false), read = send(), cancelled = send(), acknowledged = send();
  api.read(who, read);
  api.cancel(beta, cancelled);
  api.ack(who, acknowledged);
  const calls = claudeCalls(peer, who, "routr", clock);
  const stop = { session_id: session, cwd: peer, hook_event_name: "Stop" };
  const claim = (extra = {}, ready = () => true) => calls.signalWake({ ...stop, ...extra }, ready, () => "attempted");
  advance(1001);
  expect(await claim()).toBeUndefined();
  expect(api.roster(beta).find(m => m.participant === to).presence).toBe("stale");
  const first = send(), second = send();
  for (const change of [{ agent_id: "child" }, { session_id: crypto.randomUUID() }, { hook_event_name: "SubagentStop" },
    { hook_event_name: "UserPromptSubmit" }, { stop_hook_active: true }, { stop_hook_active: "false" }])
    expect(await claim(change)).toBeUndefined();
  for (const ready of [() => false, () => { throw Error("lost"); }, () => "yes", async () => true])
    expect(await claim({}, ready)).toBeUndefined();
  expect(await claim({ stop_hook_active: false })).toBe(first);
  expect(api.inbox(who).find(m => m.message_id === first).read).toBe(false);
  const wait = await api.wait(who);
  expect(wait.messages.map(m => m.message_id)).toEqual([ordinary, acknowledged, second]);
  expect(await claim()).toBeUndefined();
  expect(api.read(who, first).text).toBe("private body");
  const third = send();
  const replacement = { ...who, instance: "new" };
  api.join(replacement, who.instance);
  expect(await claim()).toBeUndefined();
  expect((await api.wait(replacement)).messages.map(m => m.message_id)).toEqual([third]);
});

test("a wait and two idle hooks compete for a single presentation and leave the request recoverable", async () => {
  const { home, peer, api, clock } = fixture();
  const who = { role: "lead", harness: "claude", session, instance: "original" };
  const to = api.join(who).participant;
  api.join(beta);
  const mail = api.message(beta, { to, request: true, key: messageKey(clock()), text: "private request" });
  const stop = { session_id: session, cwd: peer, hook_event_name: "Stop", stop_hook_active: false };
  const script = `import { claudeCalls } from ${JSON.stringify(new URL("../../src/teams/claude.ts", import.meta.url).href)};
    import { team } from ${JSON.stringify(new URL("../../src/teams/team.ts", import.meta.url).href)};
    const who = ${JSON.stringify(who)}, clock = () => ${clock()};
    const id = process.argv[1] === "wait"
      ? (await team(process.cwd(), { clock }).wait(who, { timeout: 500 })).messages[0]?.message_id
      : await claudeCalls(process.cwd(), who, "routr", clock).signalWake(${JSON.stringify(stop)}, () => true, () => "attempted");
    console.log(JSON.stringify(id ?? null));`;
  const claims = await Promise.all(["wake", "wait", "wake"].map(async (kind) => {
    const child = Bun.spawn([process.execPath, "--no-env-file", "-e", script, kind], {
      cwd: peer, env: { HOME: home, USERPROFILE: home, ROUTR_HOME: home, PATH: process.env.PATH },
      stdout: "pipe", stderr: "inherit",
    });
    const result = await new Response(child.stdout).text();
    expect(await child.exited).toBe(0);
    return JSON.parse(result);
  }));
  expect(claims.filter(Boolean)).toEqual([mail.message_id]);
  expect((await api.wait(who)).messages).toEqual([]);
  expect(await claudeCalls(peer, who, "routr", clock).signalWake(stop, () => true, () => "attempted")).toBeUndefined();
  expect(api.inbox(who)[0]).toMatchObject({ read: false, acknowledged: false });
  expect(api.read(who, mail.message_id).text).toBe("private request");
});

test("losing the listener before handoff restores a request to its owner's wait", async () => {
  const { api, calls, request, who, cwd, ask } = setup();
  const stop = { session_id: session, cwd, hook_event_name: "Stop", stop_hook_active: false };
  for (const [id, lost] of [[request, () => false], [null, () => { throw Error("listener lost"); }]]) {
    const current = id ?? ask();
    let checks = 0;
    expect(await calls.signalWake(stop, () => ++checks === 1 || lost(), () => "attempted")).toBeUndefined();
    expect(checks).toBe(2);
    expect(api.status(alpha, current).recipients[0].wake).toBeUndefined();
    expect((await api.wait(who)).messages.map(m => m.message_id)).toEqual([current]);
    expect(api.read(who, current).text).toBe("question");
  }
});

test("a possible handoff stays uncertain across a restart without a duplicate signal or implicit read", async () => {
  const { api, calls, request, who, cwd, open, peer, clock, file } = setup();
  const stop = { session_id: session, cwd, hook_event_name: "Stop" };
  expect(await calls.signalWake(stop, () => true, () => "attempted")).toBe(request);
  const saved = open(peer).status(alpha, request);
  expect(saved.recipients[0]).toMatchObject({ wake: "uncertain", read: false, acknowledged: false });
  const restored = { ...who, instance: "restored" };
  api.join(restored, who.instance);
  expect(await claudeCalls(cwd, restored, "routr", clock).signalWake(stop, () => true, () => "attempted")).toBeUndefined();
  expect((await api.wait(restored)).messages).toEqual([]);
  expect(api.inbox(restored)[0]).toMatchObject({ message_id: request, wake: "uncertain" });
  const state = JSON.parse(readFileSync(file, "utf8"));
  const claim = state.messages[0].recipients[0].presented;
  expect(typeof claim).toBe("string");
  expect(JSON.stringify([saved, api.inbox(restored)])).not.toContain(claim);
  expect(api.read(restored, request).text).toBe("question");
  expect(api.status(alpha, request).recipients[0].read).toBe(true);
});

test("a wake is private to its recipient and damaged attempts cannot become fresh mail", async () => {
  const { api, file, clock, cwd } = fixture();
  const who = { role: "lead", harness: "claude", session, instance: "original" };
  api.join(alpha);
  const target = api.join(who).participant;
  api.join(beta);
  const action = { to: "project", request: true, key: messageKey(clock()), text: "question" };
  const id = api.message(alpha, action).message_id;
  const calls = claudeCalls(cwd, who, "routr", clock);
  const stop = { session_id: session, cwd, hook_event_name: "Stop" };
  expect(await calls.signalWake(stop, () => true, () => "attempted")).toBe(id);
  const replay = api.message(alpha, action);
  expect(replay.recipients.filter(r => r.wake).map(r => r.participant)).toEqual([target]);
  expect((await api.wait(beta)).messages.map(m => m.message_id)).toEqual([id]);
  const state = JSON.parse(readFileSync(file, "utf8"));
  const r = state.messages[0].recipients.find(entry => entry.participant === target);
  r.presented = "invalid";
  const broken = JSON.stringify(state);
  writeFileSync(file, broken);
  expect(await calls.signalWake(stop, () => true, () => "attempted")).toBeUndefined();
  await expect(api.wait(who)).rejects.toThrow("unavailable");
  expect(readFileSync(file, "utf8")).toBe(broken);
});

test("a lead replacement or cancellation during listener checks leaves no stale wake", async () => {
  for (const change of ["replace", "lost", "cancel", "read"]) {
    const { api, calls, request, who, cwd, ask } = setup();
    const next = { ...who, instance: "successor" }, other = ask();
    let checks = 0;
    const result = await calls.signalWake({ session_id: session, cwd, hook_event_name: "Stop" }, () => {
      if (++checks === 1) return true;
      if (change === "cancel") api.cancel(alpha, request);
      else if (change === "read") api.read(who, request);
      else api.join(next, who.instance);
      return change !== "lost";
    }, () => "attempted");
    expect(result).toBeUndefined();
    expect(api.status(alpha, request).recipients[0].wake).toBeUndefined();
    const replaced = change === "replace" || change === "lost";
    expect((await api.wait(replaced ? next : who)).messages.map(m => m.message_id)).toEqual(replaced ? [request, other] : [other]);
  }
});

test("a listener expiring inside the final claim leaves the wait eligible", async () => {
  const { api, calls, request, who, cwd } = setup();
  let checks = 0;
  expect(await calls.signalWake({ session_id: session, cwd, hook_event_name: "Stop" }, () => ++checks < 3, () => "attempted")).toBeUndefined();
  expect(checks).toBe(3);
  expect((await api.wait(who)).messages.map(m => m.message_id)).toEqual([request]);
});

test("a permanent departure closes obligations without hiding the original question", async () => {
  const { api, who, request, cwd, calls, advance } = setup();
  const stop = { ...hook(cwd), hook_event_name: "Stop", stop_hook_active: false };
  advance(2000);
  expect(api.inbox(who, true)).toHaveLength(1); // a stale sender can return
  api.leave(alpha);
  expect(await calls.signalWake(stop, () => true, () => "attempted")).toBeUndefined();
  expect((await api.wait(who)).messages).toEqual([]);
  expect(api.inbox(who, true)).toEqual([]);
  expect(api.read(who, request).text).toBe("question");
});

test("a busy guard delays enrollment and direct calls without duplicating a permit", async () => {
  const { api, file, calls, request, event, reserve } = setup();
  const { underGuard } = await import("../../src/platform/state-files.ts");
  async function delayed(run) {
    let pending;
    expect(underGuard(file, () => { pending = run(); return true; })).toBe(true);
    return await pending;
  }
  const callId = await delayed(() => calls.approve(event(), request));
  expect(typeof callId).toBe("string");
  expect(await delayed(() => calls.take("inbox", { callId }))).toEqual({ request, args: {} });
  expect(await calls.take("inbox", { callId })).toBeUndefined();
  const s = spec("writer", "a");
  reserve(alpha, s);
  await recordStore().lock(s.name, async () => {
    const settle = await delayed(() => api.enrollment(alpha, false)(s));
    expect(typeof settle).toBe("function");
  });
});

test("a suppressed wake restores only its own claim and never repeats the handoff", async () => {
  for (const change of ["quiet", "replaced", "other attempt", "unknown", "throw", "cancel"]) {
    const { api, file, calls, request, who, cwd } = setup();
    const next = { ...who, instance: "next" };
    const stop = { session_id: session, cwd, hook_event_name: "Stop" };
    let count = 0, saved;
    const offer = () => calls.signalWake(stop, () => true, () => {
      count++;
      saved = api.status(alpha, request).recipients[0].wake;
      if (change === "throw") throw Error("signal might have left");
      if (change === "unknown") return "unknown";
      if (change === "cancel") api.cancel(alpha, request);
      if (change === "replaced") api.join(next, who.instance);
      if (change === "other attempt") {
        const state = JSON.parse(readFileSync(file, "utf8"));
        state.messages.find(m => m.id === request).recipients[0].presented = "c".repeat(32);
        writeFileSync(file, JSON.stringify(state));
      }
      return "suppressed";
    });
    expect(await offer()).toBeUndefined();
    expect(count).toBe(1);
    expect(saved).toBe("uncertain");
    const retained = ["replaced", "other attempt", "unknown", "throw"].includes(change);
    expect(api.status(alpha, request).recipients[0].wake).toBe(retained ? "uncertain" : undefined);
    const caller = change === "replaced" ? next : who;
    expect((await api.wait(caller)).messages.map(m => m.message_id)).toEqual(retained || change === "cancel" ? [] : [request]);
    expect((await api.wait(caller)).messages).toEqual([]);
    expect(api.inbox(caller).length).toBe(change === "cancel" ? 0 : 1);
  }
});

test("a busy release retries only the suppressed presentation and rechecks the instance", async () => {
  for (const change of ["released", "replace", "mutate", "exhausted"]) {
    const { api, file, calls, request, who, cwd } = setup();
    const guard = file + ".takeover", next = { ...who, instance: "successor" };
    let offers = 0;
    const pending = calls.signalWake({ session_id: session, cwd, hook_event_name: "Stop" }, () => true, () => {
      offers++;
      writeFileSync(guard, JSON.stringify({ pid: process.pid, token: "busy" }), { flag: "wx" });
      return "suppressed";
    });
    expect(offers).toBe(1);
    const replace = change === "replace" || change === "mutate";
    if (change !== "exhausted") rmSync(guard);
    if (replace) api.join(next, who.instance);
    if (change === "mutate") who.instance = next.instance;
    expect(await pending).toBeUndefined();
    if (change === "exhausted") rmSync(guard);
    expect(offers).toBe(1);
    const caller = replace ? next : who, released = change === "released";
    expect(api.status(alpha, request).recipients[0].wake).toBe(released ? undefined : "uncertain");
    expect((await api.wait(caller)).messages.map(m => m.message_id)).toEqual(released ? [request] : []);
    expect(api.inbox(caller)[0].read).toBe(false);
  }
});

test("a missing handoff cannot claim a request", async () => {
  const { api, calls, request, who, cwd } = setup();
  expect(await calls.signalWake({ session_id: session, cwd, hook_event_name: "Stop" }, () => true)).toBeUndefined();
  expect(api.status(alpha, request).recipients[0].wake).toBeUndefined();
  expect((await api.wait(who)).messages.map(m => m.message_id)).toEqual([request]);
});

test("an existing worker bridge cannot follow a mutable caller into a resumed instance", async () => {
  const { api, tools, who, event, ask, peer, clock } = workerSetup();
  const previous = who.instance, input = event("question", ask());
  who.instance = "resumed";
  expect(api.join(who, previous).state).toBe("joined");
  expect(await tools.approve(input)).toBeUndefined();
  expect(await claudeWorkerCalls(peer, who, "routr", clock).approve(input)).toBeString();
});

test("the adapter can bind an immediate approval to the selected request before signalling", async () => {
  const { api, calls, request, who, cwd, ask, event } = setup();
  const stop = { session_id: session, cwd, hook_event_name: "Stop" };
  // A previous wait presented the oldest request without reading it.
  expect((await api.wait(who)).messages.map(m => m.message_id)).toEqual([request]);
  const selected = ask(), later = ask();
  let approval;
  const signalled = await calls.signalWake(stop, () => true, (id) => {
    approval = calls.approve(event(), id);
    return "attempted";
  });
  expect(signalled).toBe(selected);
  expect(await calls.take("inbox", { callId: await approval })).toEqual({ request: selected, args: {} });
  expect((await api.wait(who)).messages.map(m => m.message_id)).toEqual([later]);
  expect(api.inbox(who).map(m => m.message_id)).toEqual([request, selected, later]);
});

test("a worker question refused at publication needs a fresh grant after a slot opens", async () => {
  const { api, owner, cwd, clock, event, tools, ask, invoke } = workerSetup();
  const args = ask(), callId = await tools.approve(event("question", args));
  const first = fill(cwd, clock, owner);
  expect(await tools.invoke("question", { ...args, callId })).toBeUndefined();
  api.cancel(beta, first);
  expect(await tools.invoke("question", { ...args, callId })).toBeUndefined();
  expect(await invoke("question", args)).toHaveProperty("question");
});

test("a worker cannot reuse an approval after the spend timed out", async () => {
  const { peer, clock, tools, event, ask, invoke } = workerSetup();
  const args = ask(), callId = await tools.approve(event("question", args));
  expect(callId).toBeString();
  // Hold the first attempt and eight retries. Release only for discard,
  // independent of how long a loaded machine takes to run each timer.
  const project = projectStore(peer, clock);
  let attempts = 0;
  const busy = { ...project, edit(fn) {
    if (++attempts <= 9) throw new TeamError("busy");
    return project.edit(fn);
  } };
  const result = await spend(busy, s => s.members.find(m => m.worker), callId, { server: "routr", name: "question", ...args });
  expect(result).toBeUndefined();
  expect(await tools.invoke("question", { ...args, callId })).toBeUndefined();
  expect(await invoke("question", args)).toHaveProperty("question");
});

test("an enrolled worker can read its owner's notices and answer a specific question once", async () => {
  const { api, clock, who, event, tools, invoke, owner } = workerSetup();
  const send = (request, text) => api.message(alpha, { key: messageKey(clock()), to: "team", text, request }).message_id;
  const notice = send(false, "new plan"), question = send(true, "Are we ready?");
  const unrelated = api.message(beta, { key: messageKey(clock()), to: owner, text: "unrelated", request: true });
  const mail = await invoke("inbox", {});
  expect(mail.map(m => m.message_id)).toEqual([notice, question]);
  expect(JSON.stringify(mail)).not.toContain("new plan");
  const id = { message_id: question }, answer = { reply_to: question, text: "After verification" };
  expect(await invoke("read", { message_id: unrelated.message_id })).toBeUndefined();
  expect(await invoke("answer", answer)).toBeUndefined();
  expect(await tools.approve({ ...event("read", id), agent_id: "child" })).toBeUndefined();
  expect((await invoke("ack", { message_id: notice })).acknowledged).toBe(true);
  expect(api.status(alpha, notice).recipients[0].read).toBe(false);
  expect(await invoke("read", id)).toMatchObject({ ...id, sender: owner, correspondence: "Are we ready?" });
  expect((await invoke("requests", {})).map(m => m.message_id)).toEqual([question]);
  const grant = await tools.approve(event("answer", answer));
  expect(grant).toBeString();
  expect(await tools.invoke("answer", { ...answer, text: "changed", callId: grant })).toBeUndefined();
  expect(await tools.invoke("answer", { ...answer, callId: grant })).toBeUndefined();
  const sent = await invoke("answer", answer);
  expect(sent.reply_to).toBe(question);
  expect(await invoke("answer", answer)).toEqual(sent);
  expect(await invoke("answer", { ...answer, text: "revised" })).toBeUndefined();
  expect(api.read(alpha, sent.message_id).text).toBe(answer.text);
  expect(await invoke("requests", {})).toEqual([]);
  expect(api.inbox(beta)).toEqual([]);
  expect(api.inbox(who)).toEqual([]);
  expect((await invoke("roster", {})).members.map(m => m.participant)).toEqual([owner, api.join(who).participant]);
  for (const name of ["peer_history", "describe", "status", "cancel", "message"])
    expect(await tools.approve(event(name, {}))).toBeUndefined();
});

test("worker inbox approvals cannot change servers, survive a recall or pass to a successor", async () => {
  const { api, start, clock, peer, who, event, tools } = workerSetup();
  const send = () => ({ message_id: api.message(alpha, { key: messageKey(clock()), to: "team", text: "private", request: true }).message_id });
  const id = send(), another = claudeWorkerCalls(peer, who, "other", clock);
  const read = async args => ({ ...args, callId: await tools.approve(event("read", args)) });
  const first = await read(id);
  expect(first.callId).toBeString();
  expect(await another.invoke("read", first)).toBeUndefined();
  expect(await tools.invoke("read", first)).toBeUndefined();
  const recalled = await read(id);
  api.cancel(alpha, id.message_id);
  expect(await tools.invoke("read", recalled)).toBeUndefined();
  const last = await read(send());
  expect(last.callId).toBeString();
  api.leave(who);
  const replacement = { ...spec("writer", "c"), session: crypto.randomUUID() };
  start(alpha, replacement);
  expect(await tools.invoke("read", last)).toBeUndefined();
  expect(await claudeWorkerCalls(peer, worker(replacement), "routr", clock).invoke("read", last)).toBeUndefined();
  expect(api.inbox(worker(replacement))).toEqual([]);
});
