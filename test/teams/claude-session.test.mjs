import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { underGuard } from "../../src/platform/state-files.ts";
import { recordStore } from "../../src/workers/worker-record.ts";
import { claudeSession } from "../../src/teams/claude-session.ts";
import { projectStore } from "../../src/teams/store.ts";
import { messageKey } from "../../src/teams/mail.ts";
import { alpha, spec, test } from "./fixture.mjs";
import { setup } from "./session-fixture.mjs";

test("a session needs both endpoints and a single fresh startup", async () => {
  const { open, hook, start, end, env, api, peer, clock, file, session } = await setup();
  const early = await open();
  expect(await early.connect()).toBeUndefined();
  for (const extra of [{ agent_id: "native" }, { team_name: "" }, { source: "resume" }, { cwd: peer }, { session_id: crypto.randomUUID() }])
    await hook({ ...start, ...extra });
  expect(await early.connect()).toBeUndefined();
  for (const extra of [{ ROUTR_WORKER: "1" }, { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" }, { CLAUDE_CODE_ENTRYPOINT: "" }, { CLAUDE_CODE_SESSION_ID: "" }])
    expect(await open({ env: { ...env, ...extra } })).toBeUndefined();
  await hook(start);
  expect(api.roster(alpha)).toHaveLength(2);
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
  await hook(start);
  expect(await (await open()).connect()).toBeUndefined();
});

test("an expired start and a worker reservation cannot admit a lead", async () => {
  const { open, hook, start, api, advance, reserve, session } = await setup();
  await hook(start);
  advance(10_000);
  expect(await (await open()).connect()).toBeUndefined();
  await hook(start);
  reserve(alpha, { ...spec("writer", "b"), session });
  expect(await (await open()).connect()).toBeUndefined();
  expect(api.roster(alpha).map(m => m.role)).toEqual(["lead", "lead", "worker"]);
});

test("a startup and approval in separate processes reach exactly one server and end with the harness", async () => {
  const { cwd, home, env, clock, api, start, end, event } = await setup();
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
  function spawn() {
    const child = Bun.spawn([process.execPath, "--no-env-file", "-e", script], {
      cwd, env: { ...env, HOME: home, USERPROFILE: home, ROUTR_HOME: home, PATH: process.env.PATH },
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
    const callId = await spawn()(event("requests"));
    expect((await selected({ callId })).map(m => m.message_id)).toEqual([sent.message_id]);
    expect(await selected({ callId })).toBeNull();
    const late = await spawn()(event("requests"));
    await spawn()(end);
    expect(await selected({ callId: late })).toBeNull();
    expect(api.status(alpha, sent.message_id).recipients[0].read).toBe(false);
    expect(api.roster(alpha)).toHaveLength(2);
  } finally {
    for (const child of children) child.stdin.end();
    expect(await Promise.all(children.map(c => c.exited))).toEqual(children.map(() => 0));
  }
});

test("a late startup cannot reverse an end before attachment", async () => {
  for (const pending of [false, true]) {
    const { open, hook, start, end, api } = await setup();
    const delayed = await open();
    if (pending) await hook(start);
    await hook(end);
    await delayed.hook(start);
    expect(await (await open()).connect()).toBeUndefined();
    expect(api.roster(alpha)).toHaveLength(2);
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
  const { open, connect, env, api, event, hook } = await setup();
  const { server, ask, approve } = await connect();
  const id = server.joined.participant, message_id = ask(alpha, "kept"), args = { message_id };
  const delivery = () => api.roster(alpha).find(m => m.participant === id).delivery;
  const grant = await approve("read", args);
  await server.disconnect();
  expect(delivery()).toBe("unavailable");
  expect(await hook(event("requests"))).toBeUndefined();
  expect(await (await open({ env: { ...env, CLAUDE_CODE_SESSION_ID: crypto.randomUUID() } })).connect()).toBeUndefined();
  const candidates = await Promise.all([(await open()).connect(), (await open()).connect()]);
  expect(candidates.filter(Boolean)).toHaveLength(1);
  const next = candidates.find(Boolean);
  expect(next.joined.participant).toBe(id);
  expect(delivery()).toBe("inbox");
  expect(await next.invoke("read", grant)).toBeUndefined();
  expect((await next.invoke("read", await approve("read", args))).correspondence).toBe("kept");
});

test("a clear between reservation attempts rejects the old launch but accepts a fresh one", async () => {
  const { api, file, prepare, cwd, clock, owner } = await setup();
  const project = projectStore(cwd, clock), worker = spec("writer", "a");
  const route = "1".repeat(64), next = "2".repeat(64);
  const lead = s => s.members.find(m => m.id === owner);
  project.edit(s => { lead(s).route = route; });
  prepare(worker);
  await recordStore().lock(worker.name, async () => {
    let pending;
    expect(underGuard(file, () => {
      pending = api.enrollment(alpha, false, { hook: route })(worker);
      return true;
    })).toBe(true);
    // The same participant, session and server now answer to a new hook.
    project.edit(s => { lead(s).hook = next; });
    await expect(pending).rejects.toThrow("unavailable");
    const lost = api.enrollment(alpha, false, { hook: next, current: async () => false });
    await expect(lost(worker)).rejects.toThrow("unavailable");
    expect(project.edit(s => s.members.some(m => m.worker))).toBe(false);
    const fresh = api.enrollment(alpha, false, { hook: next, current: async () => true });
    expect(typeof await fresh(worker)).toBe("function");
  });
});

test("settlement during clear records only the original reservation and does not renew its owner", async () => {
  const { api, prepare, confirm, cwd, clock, advance, owner } = await setup();
  const project = projectStore(cwd, clock), store = recordStore(), route = "1".repeat(64);
  const lead = s => s.members.find(m => m.id === owner);
  project.edit(s => { lead(s).route = route; });
  const first = spec("writer", "a"), second = spec("reader", "b");
  const enroll = api.enrollment(alpha, false, { hook: route, current: async () => true });
  prepare(first);
  prepare(second);
  const settle = await store.lock(first.name, () => enroll(first));
  confirm(alpha, first);
  const seen = clock();
  project.edit(s => { Object.assign(lead(s), { status: "detached", pause: "2".repeat(64), seen }); });
  advance(500);
  await expect(store.lock(second.name, () => enroll(second))).rejects.toThrow("unavailable");
  expect(await settle("accepted")).toBe("accepted");
  expect(project.edit(s => lead(s))).toMatchObject({ status: "detached", seen });
  expect(project.edit(s => s.members.filter(m => m.worker).map(m => m.worker.launch))).toEqual(["accepted"]);
  project.edit(s => { lead(s).instance = "3".repeat(64); });
  await expect(settle("accepted")).rejects.toThrow("unavailable");
});

test("clear carries the inbox across new hook identities on the surviving server only", async () => {
  const { open, env, connect, hook, start, end, event, api, file, session } = await setup();
  const { server, ask, approve } = await connect();
  const id = server.joined.participant, message_id = ask(alpha, "kept"), args = { message_id };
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
  await last.hook({ ...end, session_id: lastId });
  expect(delivery()).toBeUndefined();
});

test("a late clear and a resume cannot claim a detached or retired address", async () => {
  const { open, env, connect, hook, start, end, advance } = await setup();
  const { server } = await connect();
  await hook({ ...end, reason: "clear" });
  advance(10_000);
  const next = crypto.randomUUID();
  const other = await open({ env: { ...env, CLAUDE_CODE_SESSION_ID: next } });
  expect(await other.hook({ ...start, session_id: next, source: "clear" })).toBe("outside");
  await server.disconnect();
  expect(await hook({ ...start, source: "resume" })).toBe("outside");
  expect(await (await open()).connect()).toBeUndefined();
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
