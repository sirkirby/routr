import { expect } from "bun:test";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { underGuard } from "../../src/platform/state-files.ts";
import { recordStore } from "../../src/workers/worker-record.ts";
import { claudeSession, participate } from "../../src/teams/claude-session.ts";
import { endRoute } from "../../src/teams/participants.ts";
import { projectStore } from "../../src/teams/store.ts";
import { messageKey } from "../../src/teams/mail.ts";
import { alpha, beta, fill, fixture, spec, test } from "./fixture.mjs";

async function setup() {
  const f = fixture(), { cwd, clock, api } = f;
  const session = crypto.randomUUID();
  const env = { HC_TERMINAL_ID: "t7", HC_TERMINAL_SOCKET: "local-socket", CLAUDE_CODE_SESSION_ID: session, CLAUDE_CODE_ENTRYPOINT: "cli" };
  const terminal = { address: "t7", state: "live", parent: null, status: { state: "idle" },
    foreground: { cwd, pid: process.ppid, name: "claude", argv: ["claude", "private argument"] } };
  const run = async () => ({ code: 0, out: JSON.stringify(terminal), err: "" });
  const open = (options = {}) => claudeSession(cwd, { clock, env, run, ...options });
  const start = { cwd, session_id: session, hook_event_name: "SessionStart", source: "startup" };
  const end = { cwd, session_id: session, hook_event_name: "SessionEnd" };
  const event = (name, args = {}) => ({ cwd, session_id: session, hook_event_name: "PreToolUse",
    tool_name: "mcp__routr__" + name, tool_input: args });
  const owner = api.join(alpha).participant;
  api.join(beta);
  expect(await open()).toBeUndefined();
  participate(cwd, true, clock);
  const hook = async (event) => (await open()).hook(event);
  async function connect() {
    await hook(start);
    const server = await (await open()).connect();
    expect(server).toBeDefined();
    const ask = (sender, text) => api.message(sender, {
      key: messageKey(clock()), to: server.joined.participant, request: true, text,
    }).message_id;
    const approve = async (name, args = {}) => ({ ...args, callId: await hook(event(name, args)) });
    const use = async (name, args) => server.invoke(name, await approve(name, args));
    return { server, ask, approve, use };
  }
  return { ...f, env, terminal, owner, open, run, start, end, session, event, hook, connect };
}

test("a session needs both endpoints, one verified terminal and a single fresh startup", async () => {
  const { open, hook, start, end, env, terminal, api, peer, clock, file, session } = await setup();
  const early = await open();
  expect(await early.connect()).toBeUndefined();
  for (const extra of [{ agent_id: "native" }, { team_name: "" }, { source: "resume" }, { cwd: peer }, { session_id: crypto.randomUUID() }])
    await hook({ ...start, ...extra });
  expect(await early.connect()).toBeUndefined();
  for (const extra of [{ ROUTR_WORKER: "1" }, { HC_TERMINAL_ID: "remote/t7" }, { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" }])
    expect(await open({ env: { ...env, ...extra } })).toBeUndefined();
  await hook(start);
  expect(api.roster(alpha)).toHaveLength(2);
  expect(await (await open({ env: { ...env, HC_TERMINAL_SOCKET: "other" } })).connect()).toBeUndefined();
  const other = await claudeSession(peer, { clock, env, run: async () => ({ code: 0, out: JSON.stringify({
    ...terminal, foreground: { ...terminal.foreground, cwd: peer },
  }) }) });
  expect(await other.connect()).toBeUndefined();
  const joined = (await Promise.all([early.connect(), (await open()).connect()])).filter(Boolean);
  expect(joined).toHaveLength(1);
  expect(joined[0].joined.leads).toHaveLength(2);
  await hook(start);
  expect(await (await open()).connect()).toBeUndefined();
  expect(api.roster(alpha)).toHaveLength(3);
  for (const text of [session, env.HC_TERMINAL_SOCKET, "private argument", start.cwd])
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

test("an end during verification, expiry and an unresolved worker reservation cannot leave a lead", async () => {
  const { open, run, hook, start, end } = await setup();
  const paused = Promise.withResolvers(), checking = Promise.withResolvers();
  const pending = (await open({ run: async () => { checking.resolve(); await paused.promise; return run(); } })).hook(start);
  await checking.promise;
  await hook(end);
  paused.resolve();
  await pending;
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

test("only an independent foreground session may approve or use a call", async () => {
  const { open, terminal, hook, event, connect, env } = await setup();
  const { server, approve } = await connect();
  const fg = terminal.foreground;
  for (const override of [{ parent: "t2" }, { state: "finished" }, { address: "t8" }, { status: "blocked" },
    { foreground: null }, ...[{ pid: process.ppid + 1 }, { name: "other" }, { name: "claude.exe.old" }, { cwd: "/" }, { argv: [] },
      { argv: ["claude", "-p"] }, { argv: ["claude", "--output-format=json"] }, { argv: ["claude", "--input-format"] }]
      .map(change => ({ foreground: { ...fg, ...change } }))]) {
    const prior = { ...terminal }, grant = await approve("requests");
    Object.assign(terminal, override);
    expect(await hook(event("requests"))).toBeUndefined();
    expect(await server.invoke("requests", grant)).toBeUndefined();
    Object.assign(terminal, prior);
  }
  const grant = await approve("requests");
  env.ROUTR_WORKER = "1";
  expect(await open()).toBeUndefined();
  expect(await server.invoke("requests", grant)).toBeUndefined();
});

test("an explicit reply reaches only the selected sender and no approval survives withdrawal", async () => {
  const { connect, hook, event, api, cwd, file, open, start, session, clock } = await setup();
  const { server, ask, approve, use } = await connect();
  const a = ask(alpha, "first private ticket"), b = ask(beta, "selected ticket");
  const args = { message_id: b }, reply = { reply_to: b, text: "private answer" };
  const list = await use("requests");
  expect(list.map(m => m.message_id)).toEqual([a,b]);
  expect(JSON.stringify(list)).not.toContain("ticket");
  for (const e of [event("reply", reply), event("inbox", { participant: session }), event("unknown"), event("answer", { text: "x" }), event("requests", null),
    event("read", { ...args, callId: "injected" }), { ...event("read", args), parent_thread_id: session }])
    expect(await hook(e)).toBeUndefined();
  const wrong = await approve("read", args);
  expect(await server.invoke("read", { ...wrong, message_id: a })).toBeUndefined();
  expect(await server.invoke("read", wrong)).toBeUndefined();
  expect((await use("read", args)).correspondence).toBe("selected ticket");
  const grant = await approve("reply", reply);
  for (const secret of [grant.callId, reply.text]) expect(readFileSync(file, "utf8")).not.toContain(secret);
  participate(cwd, true, clock);
  const answer = await server.invoke("reply", grant);
  expect(await server.invoke("reply", grant)).toBeUndefined();
  expect(api.read(beta, answer.message_id).text).toBe(reply.text);
  expect(api.status(alpha, a).recipients[0]).toMatchObject({ read: false, answer: null });
  const pending = await approve("read", { message_id: a }), old = await open();
  participate(cwd, false, clock);
  expect(await open()).toBeUndefined();
  participate(cwd, true, clock);
  await old.hook(start);
  expect(await (await open()).connect()).toBeUndefined();
  expect(await server.invoke("read", pending)).toBeUndefined();
  expect(api.status(alpha, a).recipients[0].read).toBe(false);
  expect(api.roster(alpha)).toHaveLength(2);
});

test("corrupt or duplicated startup evidence is refused without rewriting the snapshot", async () => {
  const { hook, start, file, open } = await setup();
  await hook(start);
  const original = JSON.parse(readFileSync(file, "utf8")), p = original.participation;
  for (const bad of [null, { ...p, generation: "" }, { ...p, starts: [...p.starts, ...p.starts] },
    { ...p, starts: [{ ...p.starts[0], ready: 1 }] }]) {
    const raw = JSON.stringify({ ...original, participation: bad });
    writeFileSync(file, raw);
    await expect(open()).rejects.toThrow("unavailable");
    expect(readFileSync(file, "utf8")).toBe(raw);
  }
});

test("a failed reply spends its approval even when the inbox has room on replay", async () => {
  const { connect, owner, api, cwd, clock } = await setup();
  const { server, ask, approve, use } = await connect();
  const reply_to = ask(alpha, "question");
  await use("read", { message_id: reply_to });
  const grant = await approve("reply", { reply_to, text: "message" });
  const first = fill(cwd, clock, owner);
  expect(await server.invoke("reply", grant)).toBeUndefined();
  api.cancel(beta, first);
  expect(await server.invoke("reply", grant)).toBeUndefined();
  expect(api.status(alpha, reply_to).recipients[0].answer).toBeNull();
  expect(await use("reply", { reply_to, text: "message" })).toHaveProperty("message_id");
});

test("a startup and approval in separate processes reach exactly one server and end with the harness", async () => {
  const { cwd, home, env, clock, api, start, end, event } = await setup();
  const script = `import { claudeSession } from ${JSON.stringify(new URL("../../src/teams/claude-session.ts", import.meta.url).href)};
    const run = async () => ({ code: 0, out: JSON.stringify({ address: "t7", parent: null, state: "live", status: "idle",
      foreground: { name: "claude", pid: process.ppid, cwd: process.cwd(), argv: ["claude"] } }) });
    const endpoint = await claudeSession(process.cwd(), { run, clock: () => ${clock()} });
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

test("denied foreground at use burns the call even if Claude becomes active again", async () => {
  const { connect, terminal, api } = await setup();
  const { server, ask, approve, use } = await connect();
  const message_id = ask(alpha, "unread"), args = { message_id };
  const grant = await approve("read", args);
  expect(grant.callId).toBeString();
  terminal.status.state = "blocked";
  expect(await server.invoke("read", grant)).toBeUndefined();
  terminal.status.state = "idle";
  expect(await server.invoke("read", grant)).toBeUndefined();
  expect(api.status(alpha, message_id).recipients[0].read).toBe(false);
  expect((await use("read", args)).correspondence).toBe("unread");
});

test("a suspended foreground check cannot extend a spent permission or act across opt-out", async () => {
  for (const change of ["expiry", "opt-out"]) {
    const { hook, start, run, open, api, cwd, clock, advance, event } = await setup();
    await hook(start);
    let verify = false;
    const session = await open({ run: async () => {
      if (verify) {
        if (change === "expiry") advance(10_000);
        else { participate(cwd, false, clock); participate(cwd, true, clock); }
      }
      return run();
    } });
    const server = await session.connect();
    const { message_id } = api.message(alpha, { key: messageKey(clock()), text: "question", to: server.joined.participant, request: true });
    const callId = await hook(event("read", { message_id }));
    expect(callId).toBeString();
    verify = true;
    expect(await server.invoke("read", { callId, message_id })).toBeUndefined();
    expect(api.status(alpha, message_id).recipients[0].read).toBe(false);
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

test("a broken foreground path cannot reserve a startup, and missing projects hide paths", async () => {
  const { cwd, open, hook, start, env, terminal, file } = await setup();
  await expect(claudeSession(cwd + "/absent", { env })).rejects.toThrow(/^unavailable$/);
  terminal.foreground.cwd = cwd + "/absent";
  await hook(start);
  expect(JSON.parse(readFileSync(file, "utf8")).participation.starts).toEqual([]);
  terminal.foreground.cwd = cwd;
  await hook(start);
  expect(await (await open()).connect()).toBeDefined();
});

test("a detached worker label and native child marker exclude a terminal without a parent", async () => {
  const { terminal, env, open, hook, start } = await setup();
  const hookProcess = await open({ env: { ...env, CLAUDE_CODE_CHILD_SESSION: "1" } });
  for (const labels of [{ "routr.worker": "worker" }, [], "bad"]) {
    terminal.labels = labels;
    await hook(start);
    delete terminal.labels;
    expect(await (await open()).connect()).toBeUndefined();
  }
  terminal.labels = { unrelated: "ok" };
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

function hold(file, ms) {
  const guard = file + ".takeover";
  writeFileSync(guard, JSON.stringify({ pid: process.pid, token: "busy" }), { flag: "wx" });
  return new Promise(resolve => setTimeout(() => { unlinkSync(guard); resolve(); }, ms));
}

test("a session end waits out a busy project even at initial lookup", async () => {
  const { file, hook, end, connect, api } = await setup();
  await connect();
  await Promise.all([hold(file, 120), hook(end)]);
  expect(api.roster(alpha)).toHaveLength(2);
});

test("foreground verification is repeated after a busy publication", async () => {
  const { file, open, run, hook, start, terminal, event } = await setup();
  await hook(start);
  let pause = false, held;
  const endpoint = await open({ run: async () => {
    const reply = await run();
    if (pause) {
      pause = false;
      held = hold(file, 2);
      terminal.status.state = "blocked";
    }
    return reply;
  } });
  const server = await endpoint.connect();
  const callId = await hook(event("requests"));
  expect(callId).toBeString();
  pause = true;
  expect(await server.invoke("requests", { callId })).toBeUndefined();
  await held;
  terminal.status.state = "idle";
  expect(await server.invoke("requests", { callId })).toBeUndefined();
});

test("unattached session ends survive archival and cannot block a fresh session", async () => {
  const { file, open, hook, start, end, advance, env, cwd, clock } = await setup();
  await hook(end);
  projectStore(cwd, clock).edit((s, _now, archived) => {
    for (let i = 0; i < 255; i++)
      endRoute(s.members, { harness: "claude", session: crypto.randomUUID() }, "0".repeat(64), archived);
  });
  advance(10_000);
  await hook(start);
  expect(await (await open()).connect()).toBeUndefined();
  const state = JSON.parse(readFileSync(file, "utf8"));
  expect(state.archive).toBeString();
  expect(state.participation.starts).toEqual([]);
  const session = crypto.randomUUID();
  const next = await open({ env: { ...env, CLAUDE_CODE_SESSION_ID: session } });
  await next.hook({ ...start, session_id: session });
  expect(await next.connect()).toBeDefined();
});

test("a detached lead reconnects on its own terminal with its inbox and fresh permissions", async () => {
  const { open, connect, env, api, event, hook, terminal } = await setup();
  terminal.foreground.name = "claude.exe";
  const { server, ask, approve } = await connect();
  const id = server.joined.participant, message_id = ask(alpha, "kept"), args = { message_id };
  const delivery = () => api.roster(alpha).find(m => m.participant === id).delivery;
  const grant = await approve("read", args);
  await server.disconnect();
  expect(delivery()).toBe("unavailable");
  expect(await hook(event("requests"))).toBeUndefined();
  expect(await (await open({ env: { ...env, HC_TERMINAL_SOCKET: "other" } })).connect()).toBeUndefined();
  const candidates = await Promise.all([(await open()).connect(), (await open()).connect()]);
  expect(candidates.filter(Boolean)).toHaveLength(1);
  const next = candidates.find(Boolean);
  expect(next.joined.participant).toBe(id);
  expect(delivery()).toBe("inbox");
  expect(await next.invoke("read", grant)).toBeUndefined();
  expect((await next.invoke("read", await approve("read", args))).correspondence).toBe("kept");
});

test("a fresh approval recovers a lost reply receipt without changing or duplicating the answer", async () => {
  const { connect, file } = await setup();
  const { ask, use, approve } = await connect();
  const reply_to = ask(alpha, "retry"), args = { reply_to, text: "original" };
  await use("read", { message_id: reply_to });
  const saved = await use("reply", args);
  expect(saved).toHaveProperty("message_id");
  expect((await approve("reply", { ...args, text: "replacement" })).callId).toBeUndefined();
  expect(await use("reply", args)).toEqual(saved);
  const answers = JSON.parse(readFileSync(file, "utf8")).messages.filter(m => m.reply_to === reply_to);
  expect(answers).toHaveLength(1);
  expect(answers[0].keys).toHaveLength(1);
});

test("a single-use grant survives short contention while both workers poll", async () => {
  const { file, connect } = await setup();
  const { server, approve } = await connect();
  const grant = await approve("requests");
  const [, result] = await Promise.all([hold(file, 180), server.invoke("requests", grant)]);
  expect(result).toEqual([]);
  expect(await server.invoke("requests", grant)).toBeUndefined();
});

test("a busy spend cannot leave an approval reusable after the refusal", async () => {
  const { file, connect } = await setup();
  const { server, approve } = await connect();
  const grant = await approve("requests");
  expect(grant.callId).toBeString();
  const [, result] = await Promise.all([hold(file, 3000), server.invoke("requests", grant)]);
  expect(result).toBeUndefined();
  expect(await server.invoke("requests", grant)).toBeUndefined();
  expect(await server.invoke("requests", await approve("requests"))).toEqual([]);
});

test("a lead can still approve an inspection through successive worker polls", async () => {
  const { file, run, open, connect, event } = await setup();
  const { server } = await connect();
  let checks = 0, held;
  const endpoint = await open({ run: async () => {
    await held;
    if (++checks <= 5) held = hold(file, 2);
    return run();
  } });
  const callId = await endpoint.hook(event("peer_history"));
  await held;
  expect(callId).toBeString();
  expect(await server.invoke("peer_history", { callId })).toEqual([]);
  expect(await server.invoke("peer_history", { callId })).toBeUndefined();
});

test("initial discovery and scoped progress tolerate the same worker polling as tool calls", async () => {
  const { file, open, hook, run, start, event } = await setup();
  await hook(start);
  let collisions = 0, held;
  const endpoint = await open({ run: async () => {
    await held;
    if (collisions > 0) { collisions--; held = hold(file, 2); }
    return run();
  } });
  const server = await endpoint.connect();
  collisions = 5;
  expect(await server.available()).toBe(true);
  const args = { runs: [] };
  const callId = await hook(event("progress", args));
  collisions = 5;
  const result = await server.invoke("progress", { ...args, callId });
  await held;
  expect(result).toMatchObject({ workers: [], selection: { runs: [] } });
});

test("Core can publish status and foreground after the startup hook begins", async () => {
  const { terminal, start, open, api } = await setup();
  const replies = [{ status: null, foreground: undefined }, { status: null }, {}];
  const endpoint = await open({ run: async () => ({
    code: 0, err: "", out: JSON.stringify({ ...terminal, ...replies.shift() }),
  }) });
  const server = await open();
  const connecting = server.connect(new AbortController().signal);
  expect(await endpoint.hook(start)).toBe("startup");
  expect(replies).toHaveLength(0);
  expect((await connecting)?.joined.participant).toBeString();
  expect(api.roster(alpha)).toHaveLength(3);
});

test("a missing Core response may recover at startup but a refusal is final", async () => {
  const { open, run, start } = await setup();
  for (const first of [{ code: 1, out: "", err: "refused" }, null]) {
    let calls = 0;
    const hook = await open({ run: async () => ++calls === 1 ? first : run() });
    expect(await hook.hook(start)).toBe(first ? undefined : "startup");
    expect(calls).toBe(first ? 1 : 2);
  }
});

test("an early server allows for a later hook and delayed Core status", async () => {
  const { open, terminal, start, run } = await setup();
  const joining = (await open()).connect(new AbortController().signal);
  await Bun.sleep(2100);
  let samples = 0;
  const hook = await open({ run: async () => {
    if (++samples > 2) return run();
    await Bun.sleep(950);
    return { code: 0, err: "", out: JSON.stringify({ ...terminal, status: null }) };
  } });
  expect(await hook.hook(start)).toBe("startup");
  expect((await joining)?.joined.participant).toBeString();
});

test("a conflicting observation ends the wait even after a missing sample", async () => {
  const { open, terminal, start } = await setup();
  const samples = [{ status: null }, { parent: "t1" }, {}];
  const hook = await open({ run: async () => ({
    code: 0, err: "", out: JSON.stringify({ ...terminal, ...samples.shift() }),
  }) });
  expect(await hook.hook(start)).toBeUndefined();
  expect(samples).toHaveLength(1);
});

test("startup cannot wait past contradictory Core evidence or accept a later terminal replacement", async () => {
  const { open, terminal, start } = await setup();
  const fg = terminal.foreground;
  for (const override of [{ status: "blocked" }, { status: "unknown" }, { status: {} },
    { parent: "t1" }, { address: "t8" }, { state: "finished" }, { labels: { "routr.worker": "writer" } },
    { foreground: { ...fg, pid: fg.pid + 1 } }, { foreground: { ...fg, argv: ["claude", "-p"] } }]) {
    let calls = 0;
    const endpoint = await open({ run: async () => ({ code: 0, err: "",
      out: JSON.stringify(++calls === 1 ? { ...terminal, status: null, ...override } : terminal) }) });
    expect(await endpoint.hook(start)).toBeUndefined();
    expect(calls).toBe(1);
  }
});

test("ending the session while Core is starting prevents a late registration", async () => {
  const { terminal, start, end, hook, open, run } = await setup();
  let calls = 0;
  const endpoint = await open({ run: async () => {
    if (++calls === 1) return { code: 0, err: "", out: JSON.stringify({ ...terminal, status: null }) };
    await hook(end);
    return run();
  } });
  expect(await endpoint.hook(start)).toBeUndefined();
  expect(calls).toBe(2);
  expect(await (await open()).connect()).toBeUndefined();
});

test("an incomplete Core observation times out without reserving a lead", async () => {
  const { terminal, start, open, file } = await setup();
  const limits = [];
  const endpoint = await open({ run: async (_bin, _args, timeout) => {
    limits.push(timeout);
    return { code: 0, err: "", out: JSON.stringify({ ...terminal, status: null, foreground: null }) };
  } });
  expect(await endpoint.hook(start)).toBeUndefined();
  expect(limits.length).toBeGreaterThan(1);
  expect(limits.length).toBeLessThanOrEqual(31);
  expect(limits.every(ms => ms > 0 && ms <= 1500)).toBe(true);
  expect(limits.at(-1)).toBeLessThan(1500);
  expect(JSON.parse(readFileSync(file, "utf8")).participation.starts).toEqual([]);
});

test("incomplete status never delays approval or preserves a spent call", async () => {
  const { terminal, connect, open, run, event } = await setup();
  const { server, approve } = await connect();
  const grant = await approve("requests");
  let calls = 0;
  const endpoint = await open({ run: async () => { calls++; return run(); } });
  terminal.status = null;
  expect(await endpoint.hook(event("requests"))).toBeUndefined();
  expect(calls).toBe(1);
  expect(await server.invoke("requests", grant)).toBeUndefined();
  terminal.status = "idle";
  expect(await server.invoke("requests", grant)).toBeUndefined();
});

test("a failed approval write cannot authorize the same Claude call again", async () => {
  const { connect, file } = await setup();
  const { approve, server } = await connect();
  const grant = await approve("roster"), tmp = file + ".tmp." + process.pid;
  writeFileSync(tmp, "occupied");
  const refused = server.invoke("roster", grant);
  await Bun.sleep(20);
  unlinkSync(tmp);
  expect(await refused).toBeUndefined();
  expect(await server.invoke("roster", grant)).toBeUndefined();
  expect(await server.invoke("roster", await approve("roster"))).toBeDefined();
});

test("a replacement server can start while the matching connection is closing", async () => {
  const { connect, open } = await setup();
  const { server } = await connect();
  const replacement = (await open()).connect(new AbortController().signal);
  await Bun.sleep(30);
  await server.disconnect();
  expect((await replacement)?.joined.participant).toBe(server.joined.participant);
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
  expect(await (await child(next, { HC_TERMINAL_SOCKET: "other" })).hook(clear)).toBe("outside");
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

test("a delayed Core sample cannot silence resume guidance or break a clear", async () => {
  const { open, env, start, end, run } = await setup();
  let late = false;
  const delayed = async () => {
    if (!late) return run();
    late = false;
    return { code: 0, out: JSON.stringify({ address: "t7", state: "live", parent: null, status: null }) };
  };
  const server = await open({ run: delayed });
  await server.hook(start);
  const connection = await server.connect();
  await server.hook({ ...end, reason: "clear" });
  const session = crypto.randomUUID();
  const next = await open({ run: delayed, env: { ...env, CLAUDE_CODE_SESSION_ID: session } });
  late = true;
  expect(await next.hook({ ...start, session_id: session, source: "clear" })).toBe("startup");
  late = true;
  expect(await connection.available()).toBe(true);
  late = true;
  expect(await next.hook({ ...start, session_id: session, source: "resume" })).toBe("outside");
});

test("a session in a terminal Core does not manage joins on the harness's evidence and never asks Core", async () => {
  const { open, env, start, end, event, api, clock } = await setup();
  let asked = 0;
  const run = async () => { asked++; return { code: 1, out: "", err: "" }; };
  const { HC_TERMINAL_ID, HC_TERMINAL_SOCKET, ...plain } = env;
  const at = (session = plain.CLAUDE_CODE_SESSION_ID, extra = {}) => open({ env: { ...plain, CLAUDE_CODE_SESSION_ID: session, ...extra }, run });
  // Half a terminal name is a broken Core terminal, never an ordinary one.
  for (const extra of [{ HC_TERMINAL_ID }, { HC_TERMINAL_SOCKET }, { ROUTR_WORKER: "1" }, { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" }])
    expect(await at(undefined, extra)).toBeUndefined();
  expect(await (await at()).connect()).toBeUndefined();
  expect(await (await at()).hook(start)).toBe("startup");
  expect(await (await at(undefined, { CLAUDE_CODE_CHILD_SESSION: "1" })).connect()).toBeUndefined();
  const server = await (await at()).connect(), id = server.joined.participant;
  expect(server.joined.leads).toHaveLength(2);
  const mail = () => api.roster(alpha).find(m => m.participant === id)?.delivery;
  const message_id = api.message(alpha, { key: messageKey(clock()), to: id, request: true, text: "plain" }).message_id;
  const read = async (session) => server.invoke("read", { message_id,
    callId: await (await at(session)).hook({ ...event("read", { message_id }), ...(session ? { session_id: session } : {}) }) });
  expect((await read()).correspondence).toBe("plain");
  const next = crypto.randomUUID(), clear = { ...start, source: "clear", session_id: next };
  await (await at()).hook({ ...end, reason: "clear" });
  expect(mail()).toBe("unavailable");
  // The Core half of the identity is part of the address: a terminal name appearing mid-clear is another place.
  expect(await (await open({ env: { ...env, CLAUDE_CODE_SESSION_ID: next } })).hook(clear)).toBe("outside");
  expect(await (await at(next)).hook(clear)).toBe("startup");
  expect(await server.available()).toBe(true);
  expect(mail()).toBe("inbox");
  expect((await read(next)).correspondence).toBe("plain");
  expect(await (await at(next)).hook({ ...start, source: "resume", session_id: next })).toBe("outside");
  await (await at(next)).hook({ ...end, session_id: next });
  expect(mail()).toBeUndefined();
  expect(asked).toBe(0);
});

test("a hook and a server that disagree about a Core terminal never pair, and empty names mean no Core terminal", async () => {
  const { open, env, start, end, api } = await setup();
  const { HC_TERMINAL_ID, HC_TERMINAL_SOCKET, ...plain } = env;
  const before = api.roster(alpha).length;
  // The route covers the terminal's name: neither half-pair can spend the other's startup.
  expect(await (await open({ env: plain })).hook(start)).toBe("startup");
  expect(await (await open()).connect()).toBeUndefined();
  expect(await (await open({ env: plain })).connect()).toBeDefined();
  await (await open({ env: plain })).hook(end);
  const second = crypto.randomUUID(), at = (base) => open({ env: { ...base, CLAUDE_CODE_SESSION_ID: second } });
  expect(await (await at(env)).hook({ ...start, session_id: second })).toBe("startup");
  expect(await (await at(plain)).connect()).toBeUndefined();
  expect(api.roster(alpha)).toHaveLength(before);
  expect(await (await at(env)).connect()).toBeDefined();
  await (await at(env)).hook({ ...end, session_id: second });
  // An exported empty name is how the rest of routr reads "not in a Core terminal" too.
  const empty = { ...plain, HC_TERMINAL_ID: "", HC_TERMINAL_SOCKET: "", CLAUDE_CODE_SESSION_ID: crypto.randomUUID() };
  const fresh = { ...start, session_id: empty.CLAUDE_CODE_SESSION_ID };
  expect(await (await open({ env: empty, run: async () => { throw new Error("asked"); } })).hook(fresh)).toBe("startup");
  for (const half of [{ HC_TERMINAL_ID }, { HC_TERMINAL_SOCKET }]) expect(await open({ env: { ...empty, ...half } })).toBeUndefined();
  expect(await (await open({ env: empty })).connect()).toBeDefined();
});
