import { expect } from "bun:test";
import { team } from "../../src/teams/team.ts";
import { messageKey } from "../../src/teams/mail.ts";
import { claudeWorkerCalls, workerStart } from "../../src/teams/claude.ts";
import { test, alpha, beta, fill, fixture, spec, worker } from "./fixture.mjs";

const session = "33333333-4444-4333-8444-555555555555";
const hook = (cwd) => ({ session_id: session, cwd, hook_event_name: "SessionStart", source: "startup" });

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
  const { api, owner, tools, event, invoke, ask, clock, who, start, peer } = workerSetup();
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
  const sibling = { ...spec("reader", "b"), session: crypto.randomUUID() };
  start(alpha, sibling);
  const other = claudeWorkerCalls(peer, worker(sibling), "routr", clock);
  for (const [name, input] of [["reply", saved], ["read", { message_id: sent.message_id }], ["ack", { message_id: sent.message_id }]])
    expect(await other.approve({ ...event(name, input), session_id: sibling.session })).toBeUndefined();
  expect(api.inbox(worker(sibling))).toEqual([]);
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

test("a worker question refused at publication needs a fresh grant after a slot opens", async () => {
  const { api, owner, cwd, clock, event, tools, ask, invoke } = workerSetup();
  const args = ask(), callId = await tools.approve(event("question", args));
  const first = fill(cwd, clock, owner);
  expect(await tools.invoke("question", { ...args, callId })).toBeUndefined();
  api.cancel(beta, first);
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
