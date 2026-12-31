import { expect } from "bun:test";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { claudeSession } from "../../src/teams/claude-session.ts";
import { messageKey } from "../../src/teams/mail.ts";
import { alpha, test } from "./fixture.mjs";
import { leadCommand } from "../../src/teams/lead-command.ts";
import { setup } from "./session-fixture.mjs";
import { launchOwner, launchTeam } from "../../src/teams/shell.ts";
import { newRecord, recordStore } from "../../src/workers/worker-record.ts";
import { waitCommand } from "../../src/workers/workers.ts";
import { projectStore } from "../../src/teams/store.ts";
import { Readable } from "node:stream";
import { teamHook } from "../../src/teams/stdio.ts";
import { loadLead } from "../../src/teams/leads.ts";

// The server process outlives the session name it started with: a resume picker left open, /resume inside a
// session. A hook on routr's own tool calls says which session calls, and the server serves that lead or refuses.
test("team tools follow a resumed session in one Claude Code process and never answer for another session", async () => {
  const { open, start, end, env, api, cwd, clock, advance, home, file } = await setup();
  const as = session => ({ ...env, CLAUDE_CODE_SESSION_ID: session });
  const child = session => open({ env: as(session) });
  const lead = async session => (await leadCommand("team", [], { env: as(session), cwd, clock })).participant;
  // The hook of a tool call, through the entry the harness runs.
  const claude = await loadLead("claude");
  // Claude Code names the folder it started in to each hook, wherever the agent has moved to since.
  const called = (session, id, extra, at = cwd) => teamHook(claude, at, Readable.from([Buffer.from(JSON.stringify(
    { cwd: at, session_id: session, hook_event_name: "PreToolUse", tool_name: "mcp__routr__roster", tool_use_id: id, ...extra }))]), async () => {},
  { env: { ...as(session), CLAUDE_PROJECT_DIR: cwd }, clock });
  const use = (server, id, name = "roster", args = {}) => server.invoke(name, args, id && { "claudecode/toolUseId": id });
  const listed = () => api.roster(alpha).map(m => m.participant);
  const mail = to => ({ message_id: api.message(alpha, { key: messageKey(clock()), to, request: true, text: "kept" }).message_id });
  const took = (id, session) => projectStore(cwd, clock).edit(s => Object.assign(s.members.find(m => m.id === id), { route: "f".repeat(64), instance: null }));

  // A picker left open: the server joined under a name no session ever has.
  const server = await (await open()).connect(), startup = server.joined.participant;
  const second = crypto.randomUUID(), third = crypto.randomUUID(), b = await child(second), c = await child(third);
  await b.hook({ ...start, source: "resume", session_id: second });
  const resumed = await lead(second);
  // Where no hook has run, the server has only its own name, as before.
  expect((await use(server, "toolu_unmarked")).participant).toBe(startup);
  // A subagent's call is its session's.
  await called(second, "toolu_1", { agent_id: "native", agent_type: "general-purpose" });
  expect((await use(server, "toolu_1")).participant).toBe(resumed);
  expect(listed()).not.toContain(startup);
  const kept = mail(resumed);
  expect((await use(server, "toolu_unmarked", "read", kept))).toBeUndefined(); // hooks run here: no mark, no answer
  await called(second, "toolu_2");
  expect((await use(server, "toolu_2", "read", kept)).correspondence).toBe("kept");
  expect(await use(server, "toolu_2", "read", kept)).toBeUndefined(); // a mark is taken once
  // The agent changed into a folder outside the project: its calls are still its session's.
  await called(second, "toolu_away", {}, home);
  expect((await use(server, "toolu_away")).participant).toBe(resumed);
  // A file of the person's beside the marks, however old, is not routr's to remove.
  const theirs = join(dirname(file), "call-personal");
  writeFileSync(theirs, "theirs");
  utimesSync(theirs, 0, 0);

  // /resume inside the session, forth and back with no call between: one name ends, the next starts, the server stays.
  await b.hook({ ...end, session_id: second, reason: "resume" });
  await c.hook({ ...start, source: "resume", session_id: third });
  await called(third, "toolu_3");
  expect((await use(server, "toolu_3")).participant).toBe(await lead(third));
  await c.hook({ ...end, session_id: third, reason: "resume" });
  // /branch: a new name starts in the same process, as a fork.
  const fork = crypto.randomUUID(), fourth = crypto.randomUUID();
  await (await child(fork)).hook({ ...start, source: "fork", session_id: fork });
  await called(fork, "toolu_fork");
  expect((await use(server, "toolu_fork")).participant).toBe(await lead(fork));
  // A session whose start hook never ran has a lead once a command made one, and no process has it: the
  // server takes it up, as after a clear whose end hook was missed.
  const made = await lead(fourth);
  await called(fourth, "toolu_made");
  expect((await use(server, "toolu_made")).participant).toBe(made);
  expect(existsSync(theirs)).toBe(true);
  await b.hook({ ...start, source: "resume", session_id: second });
  await c.hook({ ...start, source: "resume", session_id: third });
  await b.hook({ ...start, source: "resume", session_id: second });
  await called(second, "toolu_4");
  expect((await use(server, "toolu_4", "read", kept)).correspondence).toBe("kept");

  // A call the person refused leaves its mark. A server that joined later is not moved by it, and nothing ends.
  await called(second, "toolu_refused");
  advance(1000);
  await b.hook({ ...end, session_id: second, reason: "resume" });
  await c.hook({ ...start, source: "resume", session_id: third });
  await b.hook({ ...start, source: "resume", session_id: second }); // its end hook never ran: still open
  await c.hook({ ...start, source: "resume", session_id: third });
  const later = await (await child(third)).connect(), current = later.joined.participant;
  expect(await use(later, "toolu_refused", "read", kept)).toBeUndefined();
  expect(listed()).toEqual(expect.arrayContaining([resumed, current]));
  // The server it replaced stays replaced through a resume.
  await called(second, "toolu_5");
  expect(await use(server, "toolu_5")).toBeUndefined();

  // Another process took the session before this one's server served it: its call is refused, never answered
  // as the lead the server holds, whose mail it could then read.
  const fresh = await (await open()).connect(), held = fresh.joined.participant;
  expect(held).toBe(startup);
  const mine = mail(held);
  took(resumed);
  await called(second, "toolu_6");
  expect(await use(fresh, "toolu_6")).toBeUndefined();
  await called(second, "toolu_7");
  expect(await use(fresh, "toolu_7", "read", mine)).toBeUndefined();
  expect(listed()).toContain(held);
});

test("a hook joins once and a new server takes over even if the old one has not disconnected", async () => {
  const { open, hook, start, end, env, api, peer, file, session } = await setup();
  const early = await open();
  for (const extra of [{ agent_id: "native" }, { team_name: "" }, { cwd: peer }, { session_id: crypto.randomUUID() }])
    await hook({ ...start, ...extra });
  expect(api.roster(alpha)).toHaveLength(2);
  for (const extra of [{ ROUTR_WORKER: "1" }, { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" }, { CLAUDE_CODE_ENTRYPOINT: "" }, { CLAUDE_CODE_SESSION_ID: "" }])
    expect(await open({ env: { ...env, ...extra } })).toBeUndefined();
  await hook(start);
  expect(api.roster(alpha)).toHaveLength(3);
  const first = await early.connect();
  expect(first.joined.leads).toHaveLength(2);
  await hook(start);
  const current = await (await open()).connect();
  const id = first.joined.participant;
  expect(await current.available()).toBe(true);
  expect((await current.invoke("roster", {})).participant).toBe(id);
  expect(await first.invoke("describe", { description: "stale" })).toBeUndefined();
  expect(api.roster(alpha)).toHaveLength(3);
  for (const text of [session, start.cwd])
    expect(readFileSync(file, "utf8")).not.toContain(text);
  await hook({ ...end, agent_id: "native" });
  expect(api.roster(alpha)).toHaveLength(3);
  await hook({ ...end, reason: "clear" });
  await first.disconnect();
  const next = crypto.randomUUID();
  const successor = await open({ env: { ...env, CLAUDE_CODE_SESSION_ID: next } });
  await successor.hook({ ...start, source: "clear", session_id: next });
  expect((await current.invoke("roster", {})).participant).toBe(id);
  expect(api.roster(alpha).find(m => m.participant === id).description).toBe("");
  await successor.hook({ ...end, session_id: next });
  await successor.hook({ ...end, session_id: next });
  expect(api.roster(alpha)).toHaveLength(2);
});

test("a subordinate event cannot start a lead and a native child marker excludes a server", async () => {
  const { env, open, start, api } = await setup();
  const hookProcess = await open({ env: { ...env, CLAUDE_CODE_CHILD_SESSION: "1" } });
  await hookProcess.hook({ ...start, agent_id: "subordinate" });
  expect(api.roster(alpha)).toHaveLength(2);
  await hookProcess.hook(start);
  expect(await hookProcess.connect()).toBeUndefined();
  const endpoint = await open();
  env.CLAUDE_CODE_CHILD_SESSION = "yes";
  expect(await endpoint.connect()).toBeUndefined();
  delete env.CLAUDE_CODE_CHILD_SESSION;
  expect(await endpoint.connect()).toBeDefined();
});

test("a detached lead reconnects in its own session with its inbox", async () => {
  const { open, connect, env, api, cwd, clock } = await setup();
  const { server, ask } = await connect();
  const id = server.joined.participant, message_id = ask(alpha, "kept"), args = { message_id };
  const delivery = () => api.roster(alpha).find(m => m.participant === id).delivery;
  await server.disconnect();
  expect(delivery()).toBe("unavailable");
  expect((await leadCommand("team", [], { env, cwd, clock })).participant).toBe(id);
  expect(delivery()).toBe("inbox");
  const next = await (await open()).connect();
  expect(next.joined.participant).toBe(id);
  expect(delivery()).toBe("inbox");
  expect(await server.invoke("read", args)).toBeUndefined();
  expect((await next.invoke("read", args)).correspondence).toBe("kept");
});

test("clear carries the inbox across new hook identities on the surviving server only", async () => {
  const { open, env, connect, hook, start, end, api, file, session, clock, cwd } = await setup();
  const { server, ask } = await connect();
  const id = server.joined.participant, message_id = ask(alpha, "kept"), args = { message_id };
  const team = launchTeam(cwd, { env, clock }), store = recordStore(), name = "writer", dir = store.runDir(name);
  const record = newRecord({ name, kind: "claude", model: "fixture", cwd, team_project: team.project, lead_session: launchOwner(env) }, { backend: "headless" });
  mkdirSync(dir, { recursive: true });
  store.write(dir, record);
  expect(await team.joinTeam({ name, run: record.id })).toBeDefined();
  writeFileSync(join(dir, "state.json"), JSON.stringify({ state: "idle", turn: 1, turns: [{ turn: 1, outcome: "finished" }] }));
  const delivery = () => api.roster(alpha).find(m => m.participant === id)?.delivery;
  const next = crypto.randomUUID();
  const child = (session, extra) => open({ env: { ...env, CLAUDE_CODE_SESSION_ID: session, ...extra } });
  const clear = { ...start, source: "clear", session_id: next };
  const second = await child(next);
  expect(await second.hook(clear)).toBe("outside");
  await hook({ ...end, reason: "clear" });
  expect(delivery()).toBe("unavailable");
  const listing = server.available();
  expect(await second.hook({ ...clear, forked_from_id: session })).toBeUndefined();
  expect(await second.hook(clear)).toBe("startup");
  expect(await listing).toBe(true);
  expect(delivery()).toBe("inbox");
  await hook(end);
  // Resuming the original name leaves the surviving server and mail with the successor.
  expect(await hook({ ...start, source: "resume" })).toBe("startup");
  const original = await leadCommand("team", [], { env, cwd, clock });
  expect(original.participant).toBeString();
  expect(original.participant).not.toBe(id);
  // The original shell must leave the finished turn for the lead that kept the address.
  const wait = session => waitCommand(["--timeout", "0"], { env: { CLAUDE_CODE_SESSION_ID: session }, now: clock });
  expect(await wait(session)).toMatchObject({ state: "none", elsewhere: [name] });
  expect(await wait(next)).toMatchObject({ state: "finished", workers: [{ name }] });
  expect((await leadCommand("inbox", [], { env, cwd, clock })).messages).toEqual([]);
  expect((await server.invoke("read", args)).correspondence).toBe("kept");
  await second.hook({ ...end, reason: "clear", session_id: next });
  const thirdId = crypto.randomUUID(), third = await child(thirdId);
  expect(await third.hook({ ...clear, session_id: thirdId })).toBe("startup");
  await second.hook({ ...end, session_id: next });
  expect(await server.available()).toBe(true);
  for (const secret of [session, next, thirdId]) expect(readFileSync(file, "utf8")).not.toContain(secret);
  await third.hook({ ...end, session_id: thirdId, reason: "clear" });
  expect(await second.hook(clear)).toBe("outside");
  expect(await server.invoke("requests", {})).toBeUndefined();
  const lastId = crypto.randomUUID(), last = await child(lastId);
  expect(await last.hook({ ...clear, session_id: lastId })).toBe("startup");
  await server.disconnect();
  await last.hook({ ...start, source: "resume", session_id: lastId });
  expect((await last.connect()).joined.participant).toBe(id);
  await last.hook({ ...end, session_id: lastId });
  expect(delivery()).toBeUndefined();
  expect((await leadCommand("team", [], { env: { CLAUDE_CODE_SESSION_ID: lastId }, cwd, clock })).participant).toBe(id);
});

test("clearing in a linked worktree keeps one address for the shell and the surviving server", async () => {
  const { connect, env, cwd, peer, clock, start, end } = await setup();
  const { server, ask } = await connect();
  const message_id = ask(alpha, "kept"), id = server.joined.participant;
  const before = await claudeSession(peer, { env, clock });
  await before.hook({ ...end, cwd: peer, reason: "clear" });
  // Claude Code moves the shell back to the project folder on a clear: the two events can come from two checkouts.
  const next = { ...env, CLAUDE_CODE_SESSION_ID: crypto.randomUUID() };
  const after = await claudeSession(cwd, { env: next, clock });
  await after.hook({ ...start, source: "clear", session_id: next.CLAUDE_CODE_SESSION_ID });
  const shell = await leadCommand("team", [], { cwd: peer, env: next, clock });
  expect(shell.participant).toBe(id);
  expect((await server.invoke("roster", {})).participant).toBe(id);
  expect((await server.invoke("read", { message_id })).correspondence).toBe("kept");
});

test("a late clear cannot claim an address, while a resume keeps it", async () => {
  const { open, env, connect, hook, start, end, advance } = await setup();
  const { server } = await connect();
  await hook({ ...end, reason: "clear" });
  advance(10_000);
  const next = crypto.randomUUID();
  const other = await open({ env: { ...env, CLAUDE_CODE_SESSION_ID: next } });
  expect(await other.hook({ ...start, session_id: next, source: "clear" })).toBe("outside");
  await server.disconnect();
  expect(await hook({ ...start, source: "resume" })).toBe("startup");
  expect((await (await open()).connect()).joined.participant).toBe(server.joined.participant);
  advance(10 * 60_000);
  expect(await other.hook({ ...start, session_id: next, source: "clear" })).toBe("outside");
});

test("a terminal's own name in the environment changes nothing, whatever it holds", async () => {
  const { open, env, start, end, api, clock, session } = await setup();
  const before = api.roster(alpha).length;
  // A lead's terminal decides nothing. A check that had to find these
  // terminals would refuse, since no Herdr Core serves them, and names that
  // differ between hook and server, across a
  // reconnect and across a clear would fail any comparison.
  const nowhere = "/nonexistent/herdr-core.sock";
  const named = (id, socket, extra = {}) => open({ env: { ...env, HC_TERMINAL_ID: id, HC_TERMINAL_SOCKET: socket, ...extra } });
  expect(await (await named("t7", nowhere)).hook(start)).toBe("startup");
  const server = await (await named("t8", "/other.sock")).connect(), id = server.joined.participant;
  expect(api.roster(alpha)).toHaveLength(before + 1);
  const read = async (endpoint, text) => {
    const message_id = api.message(alpha, { key: messageKey(clock()), to: id, request: true, text }).message_id;
    return (await endpoint.invoke("read", { message_id }))?.correspondence;
  };
  expect(await read(server, "one")).toBe("one");
  await server.disconnect();
  const again = await (await named("t1", "")).connect();
  expect(again.joined.participant).toBe(id);
  expect(await read(again, "two")).toBe("two");
  const next = crypto.randomUUID(), cleared = { CLAUDE_CODE_SESSION_ID: next };
  await (await named("t2", nowhere)).hook({ ...end, reason: "clear" });
  expect(await (await named("t9", "/third.sock", cleared)).hook({ ...start, source: "clear", session_id: next })).toBe("startup");
  expect(await again.available()).toBe(true);
  expect(await read(again, "three")).toBe("three");
  await (await named("t4", "", cleared)).hook({ ...end, session_id: next });
  expect(api.roster(alpha)).toHaveLength(before);
  expect(session).not.toBe(next);
});
