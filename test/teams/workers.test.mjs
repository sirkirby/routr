// A team worker, from both ends: the lead's team tools and the worker's own routr commands.
import { expect } from "bun:test";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { Readable } from "node:stream";
import { waitCommand } from "../../src/workers/workers.ts";
import { recordStore } from "../../src/workers/worker-record.ts";
import { leadCommand } from "../../src/teams/lead-command.ts";
import { codexSession } from "../../src/teams/codex-session.ts";
import { launchTeam, workerQuestions } from "../../src/teams/shell.ts";
import { teamHook } from "../../src/teams/stdio.ts";
import { loadLead } from "../../src/teams/leads.ts";
import { automatic } from "../../src/teams/store.ts";
import { alpha, fixture, spec, test } from "./fixture.mjs";
import { setup } from "./session-fixture.mjs";

const watch = (name, env, clock) => workerQuestions([{ record: recordStore().read(name).worker }], { env, clock });
const joinTeam = (cwd, worker, options) => launchTeam(cwd, options)?.joinTeam(worker);

// A Claude Code lead in its session, and what its shell does when it runs launch: `launch(worker)` is the
// record a start leaves and the join that follows it.
async function team() {
  const f = await setup(), { env, clock, peer, prepare } = f;
  automatic(true, "claude");
  const { server, use } = await f.connect();
  const launch = async (worker, kind) => { prepare(worker, kind); return (await joinTeam(peer, worker, { env, clock }))?.participant; };
  const asked = worker => watch(worker.name, env, clock)().questions;
  return { ...f, lead: server.joined.participant, use, launch, asked };
}

test("a worker its lead launched asks a question and gets the answer inside its own wait", async () => {
  const { api, use, launch, asked, shell } = await team(), writer = spec("writer", "a");
  const id = await launch(writer);
  expect((await use("roster")).members.find((m) => m.participant === id)).toMatchObject({ role: "worker", name: "writer", delivery: "inbox" });
  const w = shell(writer), first = await w.ask("Which branch do I build on?");
  expect(first).toMatchObject({ ok: true, state: "waiting", wake: "next" });
  expect(JSON.stringify(first)).not.toContain("branch");
  // The same question asked again is the same question: a lost answer sends no second.
  expect((await w.ask("Which branch do I build on?")).question).toBe(first.question);
  // The lead's wait hears of it by id; only the lead reads it.
  expect(asked(writer)).toEqual([{ name: "writer", question: first.question }]);
  expect(() => api.read(alpha, first.question)).toThrow();
  expect((await use("read", { message_id: first.question })).correspondence).toBe("Which branch do I build on?");
  await use("reply", { reply_to: first.question, text: "On main." });
  expect(await w.again(first.question)).toMatchObject({ ok: true, state: "answered", question: first.question, correspondence: "On main." });
  expect(asked(writer)).toEqual([]);
});

test("a Codex lead's launch puts the worker in its team: the worker asks, the lead's wait names the question and its answer reaches the worker", async () => {
  const f = fixture(), { peer, clock } = f, session = crypto.randomUUID(), env = { CODEX_THREAD_ID: session, CODEX_SESSION_ID: session };
  automatic(true, "codex");
  const server = codexSession(peer, { env: {}, clock });
  const hook = (hook_event_name, extra = {}) => server.hook({ hook_event_name, cwd: peer, session_id: session, ...extra });
  const use = async (name, input = {}) => {
    const callId = "call_" + crypto.randomUUID(), turn_id = crypto.randomUUID();
    await hook("PreToolUse", { tool_name: "mcp__routr__" + name, tool_input: input, tool_use_id: callId, turn_id });
    return server.invoke(name, input, { callId, "x-codex-turn-metadata": { session_id: session, thread_id: session, turn_id } });
  };
  await hook("SessionStart", { source: "startup" });
  const writer = spec("writer", "a");
  f.prepare(writer, "claude");
  // A thread Codex started for a subagent names itself, not the lead: its launch adds no one, whichever of the
  // two names the lead.
  for (const other of ["CODEX_THREAD_ID", "CODEX_SESSION_ID"])
    expect(await joinTeam(peer, writer, { env: { ...env, [other]: crypto.randomUUID() }, clock })).toBeUndefined();
  const id = (await joinTeam(peer, writer, { env, clock })).participant;
  expect((await use("roster")).members.find((m) => m.participant === id)).toMatchObject({ role: "worker", name: "writer", delivery: "inbox" });
  const w = f.shell(writer), first = await w.ask("Which branch do I build on?");
  expect(watch("writer", env, clock)()).toEqual({ questions: [{ name: "writer", question: first.question }], unread: false });
  expect((await use("read", { message_id: first.question })).correspondence).toBe("Which branch do I build on?");
  await use("reply", { reply_to: first.question, text: "On main." });
  expect(await w.again(first.question)).toMatchObject({ ok: true, state: "answered", correspondence: "On main." });
  // Its wait tool checks and returns: one held open would spend the approvals of the sessions sharing the server.
  expect([await use("wait", { timeout_ms: 1000 }), await use("wait")]).toEqual([undefined, { messages: [] }]);
  // A team store that cannot be read is said, not passed over as no question.
  const stored = readFileSync(f.file, "utf8");
  writeFileSync(f.file, "{");
  expect(watch("writer", env, clock)()).toEqual({ questions: [], unread: true });
  writeFileSync(f.file, stored);
  // Polling after a quit must not reopen the lead. Its worker keeps its place meanwhile, and a resume finds
  // what the worker asked, even when the shell is the first thing back.
  const poll = watch("writer", env, clock);
  expect(poll().questions).toEqual([]);
  const next = await w.ask("May I merge?");
  const here = { cwd: peer, env, clock };
  const due = await leadCommand("message", ["--to", id, "--request", "--task-file", w.text("Done yet?")], here);
  await hook("SessionEnd");
  expect(poll().questions).toEqual([]);
  // While its lead is away the worker keeps its place: its question waits, and so does one asked meanwhile.
  // What its lead asked it stays open to answer.
  expect((await w.mail()).messages).toMatchObject([{ message_id: due.message_id, request: true }]);
  await w.mail("--read", due.message_id);
  expect((await w.mail("--answer", due.message_id, "--text-file", w.text("Not yet."))).state).toBe("answered");
  expect(await w.again(next.question)).toMatchObject({ ok: true, state: "waiting" });
  const meanwhile = await w.ask("Still there?");
  expect(meanwhile).toMatchObject({ ok: true, state: "waiting" });
  expect((await leadCommand("inbox", ["--open"], here)).messages).toMatchObject([{ message_id: next.question, sender: id }, { message_id: meanwhile.question, sender: id }]);
  await leadCommand("inbox", ["read", next.question], here);
  await leadCommand("message", ["--reply", next.question, "--task-file", w.text("No.")], here);
  expect(await w.again(next.question)).toMatchObject({ state: "answered", correspondence: "No." });
  const later = await w.ask("What next?");
  expect((await leadCommand("inbox", [], here)).messages).toMatchObject([{ reply_to: due.message_id, sender: id }, { message_id: meanwhile.question, sender: id }, { message_id: later.question, sender: id }]);
});

test("a lead's question reaches its worker's mail, and two workers write to each other only while their lead allows it", async () => {
  const { use, launch, shell, env, cwd, clock } = await team(), a = spec("left", "a"), b = spec("right", "b");
  const left = await launch(a), right = await launch(b, "grok"), l = shell(a), r = shell(b);
  const { key } = await use("roster");
  const asked = await use("message", { to: left, request: true, key, text: "Is the index built?" });
  const listed = await l.mail();
  expect(listed.messages).toEqual([expect.objectContaining({ message_id: asked.message_id, from: "lead", request: true, read: false })]);
  expect(JSON.stringify(listed)).not.toContain("index");
  expect((await r.mail()).messages).toEqual([]);
  expect((await r.mail("--read", asked.message_id)).ok).toBe(false);
  // An answer follows a read.
  expect((await l.mail("--answer", asked.message_id, "--text-file", l.text("Yes."))).ok).toBe(false);
  expect(await l.mail("--read", asked.message_id)).toMatchObject({ state: "read", correspondence: "Is the index built?", message: { from: "lead" } });
  const answer = await l.mail("--answer", asked.message_id, "--text-file", l.text("Yes."));
  expect(answer).toMatchObject({ state: "answered", wake: "next" });
  expect(asked.recipients[0]).not.toHaveProperty("wake");
  expect((await use("status", { message_id: asked.message_id })).recipients[0].answer).toBe(answer.message.message_id);

  expect((await l.mail("--to", "right", "--text-file", l.text("The schema is v3."))).ok).toBe(false);
  expect((await leadCommand("team", ["peers", left, right, "--allow"], { env, cwd, clock })).allowed).toBe(true);
  const note = await l.mail("--to", "right", "--text-file", l.text("The schema is v3."));
  expect(note).not.toHaveProperty("wake");
  expect(note).toMatchObject({ ok: true, state: "sent" });
  const history = await leadCommand("inbox", ["--peer"], { env, cwd, clock });
  expect(history.messages).toMatchObject([{ sender: left, to: right, message_id: note.message.message_id }]);
  expect((await leadCommand("inbox", ["read", note.message.message_id, "--peer"], { env, cwd, clock })).correspondence).toBe("The schema is v3.");
  expect(await r.mail()).toMatchObject({ peers: ["left"], messages: [{ read: false }] });
  expect(await r.mail("--read", note.message.message_id)).toMatchObject({ correspondence: "The schema is v3.", message: { from: "worker", name: "left", request: false } });
  // The lead can read what they said to each other.
  expect((await use("peer_history", { message_id: note.message.message_id })).correspondence).toBe("The schema is v3.");
  await use("peers", { left, right, allow: false });
  expect((await r.mail("--to", "left", "--text-file", r.text("Thanks."))).ok).toBe(false);
});

test("team mail is only for the worker a team lead's launch recorded, for as long as both are there", async () => {
  const f = await team(), { use, launch, shell, cleanup, env, clock, peer, prepare, cwd } = f;
  const none = /no team lead/;
  // Launched by no team lead, from a worker's own shell, or with a name and id that are not a record's.
  const stray = spec("stray", "c");
  prepare(stray);
  expect(await joinTeam(peer, stray, { env: {}, clock })).toBeUndefined();
  expect(await joinTeam(peer, stray, { env: { ...env, ROUTR_WORKER: "1" }, clock })).toBeUndefined();
  expect((await shell(stray).ask("Anyone?")).error).toMatch(none);
  const writer = spec("writer", "a"), id = await launch(writer), w = shell(writer);
  expect((await shell(writer, { ROUTR_WORKER_RUN: "f".repeat(32) }).mail()).error).toMatch(none);
  expect((await shell(writer, { ROUTR_WORKER: "" }).mail()).error).toMatch(none);
  // A worker's harness has its lead's hooks registered too: they answer nothing there.
  const rows = [];
  await teamHook(await loadLead("claude"), cwd, Readable.from([Buffer.from(JSON.stringify({ ...f.start, session_id: crypto.randomUUID() }))]), async (line) => { rows.push(line); },
    { env: { CLAUDE_CODE_SESSION_ID: crypto.randomUUID(), CLAUDE_CODE_ENTRYPOINT: "cli", ROUTR_WORKER: "1" }, clock });
  expect(rows).toEqual([]);

  // Cleanup ends it: its open question closes, and a new worker of the same name is another worker.
  const { question } = await w.ask("Can I delete the old index?");
  const poll = watch(writer.name, env, clock);
  cleanup(writer);
  expect(poll().questions).toEqual([]);
  expect(await use("requests")).toEqual([]);
  expect((await use("roster")).members.some((m) => m.participant === id)).toBe(false);
  expect((await w.again(question)).error).toMatch(none);
  const next = spec("writer", "b"), second = await launch(next);
  expect(second).not.toBe(id);
  expect((await w.mail()).error).toMatch(none);
  expect((await shell(next).mail()).ok).toBe(true);

  // A folder that cannot be read just now proves nothing: the worker stays in the team.
  renameSync(peer, peer + ".away");
  await use("roster");
  renameSync(peer + ".away", peer);
  expect((await shell(next).mail()).ok).toBe(true);
  // A pane worker stopped at a startup question is finished by a second launch into its pane, which writes a
  // record of its own. The pane's shell keeps the id its split was given, and the worker its place in the team.
  const paned = spec("paned", "d"), pane = { backend: "pane", pane: "w1:p2", pane_terminal: "term_1", pane_opened: true };
  prepare(paned, "codex", pane);
  const member = (await joinTeam(peer, paned, { env, clock })).participant;
  prepare(spec("paned", "e"), "codex", { ...pane, shell_run: paned.run });
  expect((await shell(paned).mail()).ok).toBe(true);
  expect((await use("roster")).members.some((m) => m.participant === member)).toBe(true);
  // Another lead's launch into that pane takes the worker out of the first lead's team, mail and all.
  await shell(paned).ask("Whose am I?");
  const taker = { ...env, CLAUDE_CODE_SESSION_ID: "", KIRO_SESSION_ID: "taker" };
  expect(await joinTeam(peer, paned, { env: taker, clock })).toBeUndefined();
  expect((await shell(paned).mail()).error).toMatch(none);
  expect((await use("roster")).members.some((m) => m.participant === member)).toBe(false);
});

test("a named wait wakes for a question from its watched worker alone", async () => {
  const { launch, shell, env, clock } = await team(), watched = spec("watched", "b"), other = spec("other", "c");
  await launch(watched);
  await launch(other);
  const record = recordStore().read(watched.name).worker;
  let question, unrelated;
  const workers = { one: () => ({ name: watched.name, record, dir: recordStore().runDir(watched.name),
    look: async () => {
      unrelated = await shell(other).ask("Other question?");
      question = await shell(watched).ask("My question?");
      return null;
    } }) };
  const result = await waitCommand(["--name", watched.name, "--timeout", "0"], { workers, env, now: clock });
  expect(result.questions).toEqual([{ name: watched.name, question: question.question }]);
  expect([question.wake, unrelated.wake]).toEqual(["listener", "next"]);
  expect((await shell(watched).ask("After the wait?")).wake).toBe("next");
});
