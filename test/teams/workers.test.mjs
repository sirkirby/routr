// A team worker, from both ends: the lead's team tools and the worker's own routr commands.
import { expect } from "bun:test";
import { chmodSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Readable } from "node:stream";
import { waitCommand } from "../../src/workers/workers.ts";
import { recordStore } from "../../src/workers/worker-record.ts";
import { leadCommand } from "../../src/teams/lead-command.ts";
import { codexSession } from "../../src/teams/codex-session.ts";
import { launchTeam, workerQuestions } from "../../src/teams/shell.ts";
import { teamHook } from "../../src/teams/stdio.ts";
import { loadLead } from "../../src/teams/leads.ts";
import { messageKey, submit } from "../../src/teams/mail.ts";
import { projectStore } from "../../src/teams/store.ts";
import { alpha, beta, fixture, spec, test } from "./fixture.mjs";
import { setup } from "./session-fixture.mjs";

const watch = (name, env, clock) => workerQuestions([{ record: recordStore().read(name).worker }], { env, clock });
const joinTeam = (cwd, worker, options) => launchTeam(cwd, options)?.joinTeam(worker);

// A Claude Code lead in its session, and what its shell does when it runs launch: `launch(worker)` is the
// record a start leaves and the join that follows it.
async function team() {
  const f = await setup(), { env, clock, peer, prepare } = f;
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
  expect((await w.ask("Which branch do I build on?")).message_id).toBe(first.message_id);
  // The lead's wait hears of it by id; only the lead reads it.
  expect(asked(writer)).toEqual([{ name: "writer", message_id: first.message_id }]);
  expect(() => api.read(alpha, first.message_id)).toThrow();
  expect((await use("read", { message_id: first.message_id })).correspondence).toBe("Which branch do I build on?");
  await use("reply", { reply_to: first.message_id, text: "On main." });
  expect(await w.again(first.message_id)).toMatchObject({ ok: true, state: "answered", message_id: first.message_id, correspondence: "On main." });
  expect(asked(writer)).toEqual([]);
});

test("a Codex lead's launch puts the worker in its team: the worker asks, the lead's wait names the question and its answer reaches the worker", async () => {
  const f = fixture(), { peer, clock } = f, session = crypto.randomUUID(), env = { CODEX_THREAD_ID: session, CODEX_SESSION_ID: session };
  const server = codexSession(peer, { env: {}, clock });
  const hook = (hook_event_name, extra = {}) => server.hook({ hook_event_name, cwd: peer, session_id: session, ...extra });
  const use = async (name, input = {}) => {
    return server.invoke(name, input, { "x-codex-turn-metadata": { session_id: session, thread_id: session } });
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
  expect(watch("writer", env, clock)()).toEqual({ questions: [{ name: "writer", message_id: first.message_id }], unread: false });
  expect((await use("read", { message_id: first.message_id })).correspondence).toBe("Which branch do I build on?");
  await use("reply", { reply_to: first.message_id, text: "On main." });
  expect(await w.again(first.message_id)).toMatchObject({ ok: true, state: "answered", correspondence: "On main." });
  expect((await w.inbox("read", "bad")).error).toMatch(/takes a message id.*routr inbox/);
  expect((await w.inbox("ack", "0".repeat(32))).error).toMatch(/no message you can read/);
  // Its wait tool checks and returns: the server answers one call at a time.
  expect([await use("wait", { timeout_ms: 1000 }), await use("wait")]).toEqual([{ message: expect.stringContaining("returns at once") }, { messages: [] }]);
  // A team store that cannot be read is said, not passed over as no question.
  const stored = readFileSync(f.file, "utf8");
  writeFileSync(f.file, "{");
  expect(watch("writer", env, clock)()).toEqual({ questions: [], unread: true });
  expect((await use("inbox")).message).toMatch(/could not be read.*routr doctor/);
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
  expect((await w.inbox()).messages).toMatchObject([{ message_id: due.message_id, request: true }]);
  await w.inbox("read", due.message_id);
  expect((await w.message("--reply", due.message_id, "--task-file", w.text("Not yet."))).state).toBe("answered");
  expect(await w.again(next.message_id)).toMatchObject({ ok: true, state: "waiting" });
  const meanwhile = await w.ask("Still there?");
  expect(meanwhile).toMatchObject({ ok: true, state: "waiting" });
  expect((await leadCommand("inbox", ["--open"], here)).messages).toMatchObject([{ message_id: next.message_id, sender: id }, { message_id: meanwhile.message_id, sender: id }]);
  // A lead's read of a question says it is one, and how to answer it.
  expect(await leadCommand("inbox", ["read", next.message_id], here)).toMatchObject({ request: true, next: [{ template: `routr message --reply ${next.message_id} --task-file <path>` }] });
  await leadCommand("message", ["--reply", next.message_id, "--task-file", w.text("No.")], here);
  expect(await w.again(next.message_id)).toMatchObject({ state: "answered", correspondence: "No." });
  const later = await w.ask("What next?");
  expect((await leadCommand("inbox", [], here)).messages).toMatchObject([{ reply_to: due.message_id, sender: id }, { message_id: meanwhile.message_id, sender: id }, { message_id: later.message_id, sender: id }]);
});

test("a lead's question reaches its worker's mail, and two workers write to each other only while their lead allows it", async () => {
  // A worker is written to by its name, whatever the name looks like: this one has the shape of an address.
  const f = await team(), { use, launch, shell, env, cwd, clock } = f, a = spec("left", "a"), b = spec("b".repeat(32), "b");
  const left = await launch(a), right = await launch(b, "grok"), l = shell(a), r = shell(b);
  const { key } = await use("roster");
  const asked = await use("message", { to: left, request: true, key, text: "Is the index built?" });
  const listed = await l.inbox();
  expect(listed.messages).toEqual([expect.objectContaining({ message_id: asked.message_id, from: "lead", request: true, read: false })]);
  expect(JSON.stringify(listed)).not.toContain("index");
  expect((await r.inbox()).messages).toEqual([]);
  expect((await r.inbox("read", asked.message_id)).ok).toBe(false);
  // An answer follows a read.
  expect((await l.message("--reply", asked.message_id, "--task-file", l.text("Yes."))).ok).toBe(false);
  expect(await l.inbox("read", asked.message_id)).toMatchObject({ state: "read", correspondence: "Is the index built?", message: { from: "lead" } });
  const answer = await l.message("--reply", asked.message_id, "--task-file", l.text("Yes."));
  expect(answer).toMatchObject({ state: "answered", wake: "next" });
  expect(asked.recipients[0]).not.toHaveProperty("wake");
  expect((await use("status", { message_id: asked.message_id })).recipients[0].answer).toBe(answer.message.message_id);

  expect((await l.message("--to", b.name, "--task-file", l.text("The schema is v3."))).ok).toBe(false);
  expect((await leadCommand("team", ["peers", left, right, "--allow"], { env, cwd, clock })).allowed).toBe(true);
  const note = await l.message("--to", b.name, "--task-file", l.text("The schema is v3."));
  expect(note).not.toHaveProperty("wake");
  expect(note).toMatchObject({ ok: true, state: "sent" });
  const history = await leadCommand("inbox", ["--peer"], { env, cwd, clock });
  expect(history.messages).toMatchObject([{ sender: left, to: right, message_id: note.message.message_id }]);
  expect((await leadCommand("inbox", ["read", note.message.message_id, "--peer"], { env, cwd, clock })).correspondence).toBe("The schema is v3.");
  expect(await r.inbox()).toMatchObject({ peers: ["left"], messages: [{ read: false }] });
  expect(await r.inbox("read", note.message.message_id)).toMatchObject({ correspondence: "The schema is v3.", message: { from: "worker", name: "left", request: false } });
  expect(await r.inbox("ack", note.message.message_id)).toMatchObject({ state: "acknowledged", message: { message_id: note.message.message_id } });
  // The lead can read what they said to each other.
  expect((await use("peer_history", { message_id: note.message.message_id })).correspondence).toBe("The schema is v3.");
  await use("peers", { left, right, allow: false });
  expect((await r.message("--to", "left", "--task-file", r.text("Thanks."))).ok).toBe(false);
  // Another worker's real question is answered as one that does not exist, whole: a guessed id tells nothing.
  const theirs = await r.ask("Mine?"), guessed = await l.again(theirs.message_id);
  expect(guessed).toMatchObject({ ok: false, message_id: null });
  expect(guessed).toEqual(await l.again("0".repeat(32)));
  // A look that fails once the question is kept names it to wait for: the same file again could ask a second one.
  // So does a team folder that stops being private: a worker is not told to rearrange its person's folders.
  const kept = (a) => expect([a.ok, a.next.map((n) => n.argv)]).toEqual([false, [["routr", "ask", "--question", a.message_id, "--timeout", "90s"]]]);
  if (process.platform !== "win32") {
    const folder = dirname(f.file);
    kept(await r.ask("And now?", "5s", { pause: async () => chmodSync(folder, 0o755) }));
    chmodSync(folder, 0o700);
  }
  kept(await r.ask("Still there?", "5s", { pause: async () => writeFileSync(f.file, "{") }));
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
  expect((await shell(writer, { ROUTR_WORKER_RUN: "f".repeat(32) }).inbox()).error).toMatch(none);
  expect((await shell(writer, { ROUTR_WORKER: "" }).inbox()).error).toMatch(/no harness/);
  // A worker's harness has its lead's hooks registered too: they answer nothing there.
  const rows = [];
  await teamHook(await loadLead("claude"), cwd, Readable.from([Buffer.from(JSON.stringify({ ...f.start, session_id: crypto.randomUUID() }))]), async (line) => { rows.push(line); },
    { env: { CLAUDE_CODE_SESSION_ID: crypto.randomUUID(), CLAUDE_CODE_ENTRYPOINT: "cli", ROUTR_WORKER: "1" }, clock });
  expect(rows).toEqual([]);

  // Cleanup ends it: its open question closes, and a new worker of the same name is another worker.
  const { message_id: question } = await w.ask("Can I delete the old index?");
  const poll = watch(writer.name, env, clock);
  cleanup(writer);
  expect(poll().questions).toEqual([]);
  expect(await use("requests")).toEqual([]);
  expect((await use("roster")).members.some((m) => m.participant === id)).toBe(false);
  expect((await w.again(question)).error).toMatch(none);
  const next = spec("writer", "b"), second = await launch(next);
  expect(second).not.toBe(id);
  expect((await w.inbox()).error).toMatch(none);
  expect((await shell(next).inbox()).ok).toBe(true);

  // A folder that cannot be read just now proves nothing: the worker stays in the team.
  renameSync(peer, peer + ".away");
  await use("roster");
  renameSync(peer + ".away", peer);
  expect((await shell(next).inbox()).ok).toBe(true);
  // A pane worker stopped at a startup question is finished by a second launch into its pane, which writes a
  // record of its own. The pane's shell keeps the id its split was given, and the worker its place in the team.
  const paned = spec("paned", "d"), pane = { backend: "pane", pane: "w1:p2", pane_terminal: "term_1", pane_opened: true };
  prepare(paned, "codex", pane);
  const member = (await joinTeam(peer, paned, { env, clock })).participant;
  prepare(spec("paned", "e"), "codex", { ...pane, shell_run: paned.run });
  expect((await shell(paned).inbox()).ok).toBe(true);
  expect((await use("roster")).members.some((m) => m.participant === member)).toBe(true);
  // Another lead's launch into that pane takes the worker out of the first lead's team, mail and all.
  await shell(paned).ask("Whose am I?");
  const taker = { ...env, CLAUDE_CODE_SESSION_ID: "", KIRO_SESSION_ID: "taker" };
  expect(await joinTeam(peer, paned, { env: taker, clock })).toBeUndefined();
  expect((await shell(paned).inbox()).error).toMatch(none);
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
  expect(result.questions).toEqual([{ name: watched.name, message_id: question.message_id }]);
  expect([question.wake, unrelated.wake]).toEqual(["listener", "next"]);
  expect((await shell(watched).ask("After the wait?")).wake).toBe("next");
});

test("a question whose asker ended, and a full inbox, are each said in their own words", async () => {
  const { api, use, launch, shell, env, cwd, clock, lead } = await team(), writer = spec("writer", "a");
  const here = { env, cwd, clock };
  await launch(writer);
  const { message_id } = api.message(alpha, { key: messageKey(clock()), to: lead, request: true, text: "Which branch?" });
  await use("read", { message_id });
  api.leave(alpha);
  const ended = "the session that asked has ended";
  expect((await use("reply", { reply_to: message_id, text: "main" })).message).toContain(ended);
  const w = shell(writer);
  const refused = await leadCommand("message", ["--reply", message_id, "--task-file", w.text("main")], here);
  expect(refused.error).toContain(ended);
  const read = await leadCommand("inbox", ["read", message_id], here);
  expect(read).toMatchObject({ ok: true, correspondence: "Which branch?", note: expect.stringContaining(ended), next: [] });
  expect(JSON.stringify([refused, read.note, read.headline])).not.toContain("routr inbox read");

  // Filled in one edit: a send each is seconds of the suite's time.
  const from = api.join(beta).participant;
  projectStore(cwd, clock).edit((s, now) => {
    const me = s.members.find((m) => m.id === from);
    for (let i = 0; i < 256; i++) submit(s, me, now, { key: messageKey(now), to: lead, text: "note " + i, request: false }, () => true);
  });
  const asked = await w.ask("May I merge?");
  expect(asked).toMatchObject({ ok: false, state: "failed", message_id: null });
  expect(asked.error).toMatch(/your lead's inbox is full.*go on with the task.*in your report/);
  const file = w.text("One more."), other = { cwd, clock, env: { KIRO_SESSION_ID: "other" } };
  // With every other lead ended, a project send has only the full inbox to go to.
  api.leave(beta);
  for (const audience of [["--to", lead], ["--project"]])
    expect((await leadCommand("message", [...audience, "--task-file", file], other)).error).toContain("an inbox it is for is full");
}, 60000);
