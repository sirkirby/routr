import { expect } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claudeSession } from "../../src/teams/claude-session.ts";
import { messageKey } from "../../src/teams/mail.ts";
import { alpha, test } from "./fixture.mjs";
import { leadCommand } from "../../src/teams/lead-command.ts";
import { setup } from "./session-fixture.mjs";
import { launchOwner, launchTeam } from "../../src/teams/shell.ts";
import { newRecord, recordStore } from "../../src/workers/worker-record.ts";
import { waitCommand } from "../../src/workers/workers.ts";

test("a hook joins once and only one server can hold its tools", async () => {
  const { open, hook, start, end, env, api, peer, clock, file, session } = await setup();
  const early = await open();
  expect(await early.connect()).toBeUndefined();
  for (const extra of [{ agent_id: "native" }, { team_name: "" }, { cwd: peer }, { session_id: crypto.randomUUID() }])
    await hook({ ...start, ...extra });
  expect(await early.connect()).toBeUndefined();
  for (const extra of [{ ROUTR_WORKER: "1" }, { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" }, { CLAUDE_CODE_ENTRYPOINT: "" }, { CLAUDE_CODE_SESSION_ID: "" }])
    expect(await open({ env: { ...env, ...extra } })).toBeUndefined();
  await hook(start);
  expect(api.roster(alpha)).toHaveLength(3);
  expect(await (await open({ env: { ...env, CLAUDE_CODE_SESSION_ID: crypto.randomUUID() } })).connect()).toBeUndefined();
  const other = await claudeSession(peer, { clock, env });
  expect(await other.connect()).toBeUndefined();
  const joined = (await Promise.all([early.connect(), (await open()).connect()])).filter(Boolean);
  expect(joined).toHaveLength(1);
  expect(joined[0].joined.leads).toHaveLength(2);
  await hook(start);
  expect(await (await open()).connect()).toBeUndefined();
  expect(api.roster(alpha)).toHaveLength(3);
  for (const text of [session, start.cwd])
    expect(readFileSync(file, "utf8")).not.toContain(text);
  await hook({ ...end, agent_id: "native" });
  expect(api.roster(alpha)).toHaveLength(3);
  await joined[0].disconnect();
  expect(api.roster(alpha)).toHaveLength(3);
  await hook(end);
  await hook(end);
  expect(api.roster(alpha)).toHaveLength(2);
});

test("an expired start cannot admit a tool server", async () => {
  const { open, hook, start, advance } = await setup();
  await hook(start);
  advance(10_000);
  expect(await (await open()).connect()).toBeUndefined();
});

// Claude Code runs a hook where the session's shell last moved to: the approval and the end come from a subfolder.
test("a startup and approval in separate processes reach exactly one server and end with the harness, also from a subfolder", async () => {
  const { cwd, home, env, clock, api, start, end, event } = await setup(), sub = join(cwd, "sub");
  mkdirSync(sub);
  const script = `import { claudeSession } from ${JSON.stringify(new URL("../../src/teams/claude-session.ts", import.meta.url).href)};
    const endpoint = await claudeSession(process.cwd(), { clock: () => ${clock()} });
    const send = x => console.log(JSON.stringify(x ?? null));
    let server;
    for await (const line of console) {
      if (!line.trim()) continue;
      const input = JSON.parse(line);
      if (input === "connect") {
        server = await endpoint.connect();
        send(server?.joined.participant);
      } else if (input.hook_event_name) send(await endpoint.hook(input));
      else send(await server.invoke("requests", input));
    }`;
  const children = [];
  function spawn(at = cwd) {
    const child = Bun.spawn([process.execPath, "--no-env-file", "-e", script], {
      cwd: at, env: { ...env, HOME: home, USERPROFILE: home, ROUTR_HOME: home, PATH: process.env.PATH },
      stdin: "pipe", stdout: "pipe", stderr: "inherit", timeout: 10000,
    });
    children.push(child);
    const reader = child.stdout.getReader(), decoder = new TextDecoder();
    return async (input) => {
      child.stdin.write(JSON.stringify(input) + "\n");
      child.stdin.flush();
      let line = "";
      while (!line.endsWith("\n")) {
        const { done, value } = await reader.read();
        if (done) throw Error("No endpoint reply");
        line += decoder.decode(value, { stream: true });
      }
      return JSON.parse(line);
    };
  }
  try {
    const left = spawn(), right = spawn();
    await spawn()(start);
    const attempts = await Promise.all([left("connect"), right("connect")]);
    expect(attempts.filter(Boolean)).toHaveLength(1);
    const selected = attempts[0] ? left : right;
    const sent = api.message(alpha, { key: messageKey(clock()), request: true, text: "hidden", to: attempts.find(Boolean) });
    const callId = await spawn(sub)({ ...event("requests"), cwd: sub });
    expect((await selected({ callId })).map(m => m.message_id)).toEqual([sent.message_id]);
    expect(await selected({ callId })).toBeNull();
    const late = await spawn()(event("requests"));
    await spawn(sub)({ ...end, cwd: sub });
    expect(await selected({ callId: late })).toBeNull();
    expect(api.status(alpha, sent.message_id).recipients[0].read).toBe(false);
    expect(api.roster(alpha)).toHaveLength(2);
  } finally {
    for (const child of children) child.stdin.end();
    expect(await Promise.all(children.map(c => c.exited))).toEqual(children.map(() => 0));
  }
});

test("a subordinate event cannot start a lead and a native child marker excludes a server", async () => {
  const { env, open, start } = await setup();
  const hookProcess = await open({ env: { ...env, CLAUDE_CODE_CHILD_SESSION: "1" } });
  await hookProcess.hook({ ...start, agent_id: "subordinate" });
  expect(await (await open()).connect()).toBeUndefined();
  await hookProcess.hook(start);
  expect(await hookProcess.connect()).toBeUndefined();
  const endpoint = await open();
  env.CLAUDE_CODE_CHILD_SESSION = "yes";
  expect(await endpoint.connect()).toBeUndefined();
  delete env.CLAUDE_CODE_CHILD_SESSION;
  expect(await endpoint.connect()).toBeDefined();
});

test("a detached lead reconnects in its own session with its inbox and fresh permissions", async () => {
  const { open, connect, env, api, event, hook, cwd, clock } = await setup();
  const { server, ask, approve } = await connect();
  const id = server.joined.participant, message_id = ask(alpha, "kept"), args = { message_id };
  const delivery = () => api.roster(alpha).find(m => m.participant === id).delivery;
  const grant = await approve("read", args);
  await server.disconnect();
  expect(delivery()).toBe("unavailable");
  expect(await hook(event("requests"))).toBeUndefined();
  expect(await (await open({ env: { ...env, CLAUDE_CODE_SESSION_ID: crypto.randomUUID() } })).connect()).toBeUndefined();
  expect((await leadCommand("team", [], { env, cwd, clock })).participant).toBe(id);
  expect(delivery()).toBe("inbox");
  const candidates = await Promise.all([(await open()).connect(), (await open()).connect()]);
  expect(candidates.filter(Boolean)).toHaveLength(1);
  const next = candidates.find(Boolean);
  expect(next.joined.participant).toBe(id);
  expect(delivery()).toBe("inbox");
  expect(await next.invoke("read", grant)).toBeUndefined();
  expect((await next.invoke("read", await approve("read", args))).correspondence).toBe("kept");
});

test("clear carries the inbox across new hook identities on the surviving server only", async () => {
  const { open, env, connect, hook, start, end, event, api, file, session, clock, cwd } = await setup();
  const { server, ask, approve } = await connect();
  const id = server.joined.participant, message_id = ask(alpha, "kept"), args = { message_id };
  const team = launchTeam(cwd, { env, clock }), store = recordStore(), name = "writer", dir = store.runDir(name);
  const record = newRecord({ name, kind: "claude", model: "fixture", cwd, team_project: team.project, lead_session: launchOwner(env) }, { backend: "headless" });
  mkdirSync(dir, { recursive: true });
  store.write(dir, record);
  expect(await team.joinTeam({ name, run: record.id })).toBeDefined();
  writeFileSync(join(dir, "state.json"), JSON.stringify({ state: "idle", turn: 1, turns: [{ turn: 1, outcome: "finished" }] }));
  const grant = await approve("read", args);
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
  expect(await second.connect()).toBeUndefined();
  expect(await server.invoke("read", grant)).toBeUndefined();
  expect(await hook(event("requests"))).toBeUndefined();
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
  const first = await second.hook({ ...event("read", args), session_id: next });
  expect((await server.invoke("read", { ...args, callId: first })).correspondence).toBe("kept");
  const stale = await second.hook({ ...event("requests"), session_id: next });
  await second.hook({ ...end, reason: "clear", session_id: next });
  const thirdId = crypto.randomUUID(), third = await child(thirdId);
  expect(await third.hook({ ...clear, session_id: thirdId })).toBe("startup");
  await second.hook({ ...end, session_id: next });
  expect(await server.available()).toBe(true);
  for (const secret of [session, next, thirdId]) expect(readFileSync(file, "utf8")).not.toContain(secret);
  await third.hook({ ...end, session_id: thirdId, reason: "clear" });
  expect(await second.hook(clear)).toBe("outside");
  expect(await server.invoke("requests", { callId: stale })).toBeUndefined();
  const lastId = crypto.randomUUID(), last = await child(lastId);
  expect(await last.hook({ ...clear, session_id: lastId })).toBe("startup");
  await server.disconnect();
  await last.hook({ ...start, source: "resume", session_id: lastId });
  expect((await last.connect()).joined.participant).toBe(id);
  await last.hook({ ...end, session_id: lastId });
  expect(delivery()).toBeUndefined();
  expect((await leadCommand("team", [], { env: { CLAUDE_CODE_SESSION_ID: lastId }, cwd, clock })).participant).toBe(id);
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
  expect(await (await open()).connect()).toBeUndefined();
});

test("a terminal's own name in the environment changes nothing, whatever it holds", async () => {
  const { open, env, start, end, event, api, clock, session } = await setup();
  const before = api.roster(alpha).length;
  // A lead's terminal decides nothing. A check that had to find these
  // terminals would refuse, since no Herdr Core serves them, and names that
  // differ between hook and server, between approval and use, across a
  // reconnect and across a clear would fail any comparison.
  const nowhere = "/nonexistent/herdr-core.sock";
  const named = (id, socket, extra = {}) => open({ env: { ...env, HC_TERMINAL_ID: id, HC_TERMINAL_SOCKET: socket, ...extra } });
  expect(await (await named("t7", nowhere)).hook(start)).toBe("startup");
  const server = await (await named("t8", "/other.sock")).connect(), id = server.joined.participant;
  expect(api.roster(alpha)).toHaveLength(before + 1);
  const read = async (endpoint, hookEnv, text, extra = {}) => {
    const message_id = api.message(alpha, { key: messageKey(clock()), to: id, request: true, text }).message_id;
    const callId = await (await hookEnv).hook({ ...event("read", { message_id }), ...extra });
    return (await endpoint.invoke("read", { message_id, callId }))?.correspondence;
  };
  expect(await read(server, named("remote/t7", ""), "one")).toBe("one");
  await server.disconnect();
  const again = await (await named("t1", "")).connect();
  expect(again.joined.participant).toBe(id);
  expect(await read(again, named("t7", nowhere), "two")).toBe("two");
  const next = crypto.randomUUID(), cleared = { CLAUDE_CODE_SESSION_ID: next };
  await (await named("t2", nowhere)).hook({ ...end, reason: "clear" });
  expect(await (await named("t9", "/third.sock", cleared)).hook({ ...start, source: "clear", session_id: next })).toBe("startup");
  expect(await again.available()).toBe(true);
  expect(await read(again, named("t3", nowhere, cleared), "three", { session_id: next })).toBe("three");
  await (await named("t4", "", cleared)).hook({ ...end, session_id: next });
  expect(api.roster(alpha)).toHaveLength(before);
  expect(session).not.toBe(next);
});
