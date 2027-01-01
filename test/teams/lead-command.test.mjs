import { expect } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Readable } from "node:stream";
import { delimiter, join } from "node:path";
import { cliEnv, fakeExecutable, herdrError, herdrOK, SCRIPT } from "../helpers.mjs";
import { fakeHc, herdrSim, LEAD } from "../terminals.mjs";
import { fixture, spec, test } from "./fixture.mjs";
import { waitCommand } from "../../src/workers/workers.ts";
import { askCommand } from "../../src/teams/worker-mail.ts";
import { leadCommand } from "../../src/teams/lead-command.ts";
import { listen } from "../../src/teams/shell.ts";
import { claudeSession } from "../../src/teams/claude-session.ts";
import { codexSession } from "../../src/teams/codex-session.ts";
import { teamHook } from "../../src/teams/stdio.ts";
import { loadLead } from "../../src/teams/leads.ts";
import { watchMail } from "../../src/teams/wake.ts";

for (const harness of ["claude", "codex"]) {
  test(harness + " start, commands and tools share one address in either order and resume with mail", async () => {
    const { cwd, peer, clock, shell } = fixture(), sub = join(cwd, "sub");
    mkdirSync(sub);
    const other = { cwd, clock, env: { KIRO_SESSION_ID: "other" } };
    for (const commandFirst of [true, false]) {
      const session = crypto.randomUUID(), claude = harness === "claude";
      const env = claude ? { CLAUDE_CODE_SESSION_ID: session, CLAUDE_CODE_ENTRYPOINT: "cli" } : { CODEX_THREAD_ID: session.toUpperCase() };
      const here = { cwd, clock, env };
      const endpoint = claude ? await claudeSession(cwd, here) : codexSession(cwd, here);
      const hook = (hook_event_name, extra = {}) => endpoint.hook({ cwd, session_id: session, hook_event_name, ...extra });
      const roster = () => leadCommand("team", [], { ...here, cwd: peer });
      const before = commandFirst ? await roster() : null;
      const file = shell({ name: "sender" }).text("Still here?");
      if (before) {
        await leadCommand("message", ["--to", before.participant, "--task-file", file], other);
        const notice = await hook("UserPromptSubmit");
        expect(claude ? notice.text : notice.hookSpecificOutput.additionalContext).toContain("routr inbox");
        if (claude) await endpoint.delivered();
        expect(await hook("UserPromptSubmit")).toBeUndefined();
      }
      expect(await hook("SessionStart", { source: "startup" })).toBeDefined();
      const first = await leadCommand("team", [], { ...here, cwd: sub });
      if (before) expect(first.participant).toBe(before.participant);
      const server = claude ? await endpoint.connect(new AbortController().signal) : endpoint;
      const tools = await server.invoke("roster", {}, {
        "x-codex-turn-metadata": { session_id: session, thread_id: session },
      });
      expect(tools.participant).toBe(first.participant);
      expect(tools.members.filter(m => m.participant === first.participant)).toHaveLength(1);
      const sent = await leadCommand("message", ["--to", first.participant, "--task-file", file], other);
      await hook("SessionEnd");
      expect((await leadCommand("team", [], other)).members.some(m => m.participant === first.participant)).toBe(false);
      if (!commandFirst) await hook("SessionStart", { source: "resume" });
      expect((await roster()).participant).toBe(first.participant);
      expect(await leadCommand("inbox", ["read", sent.message_id], here)).toMatchObject({ correspondence: "Still here?" });
    }
  });
}

test("ambiguous, absent and worker sessions cannot lead", async () => {
  const { cwd, clock } = fixture(), named = { ANTIGRAVITY_CONVERSATION_ID: "one" };
  const team = env => leadCommand("team", [], { cwd, clock, env });
  for (const [env, why] of [[{}, "no harness"], [{ ...named, KIRO_SESSION_ID: "two" }, "multiple harnesses"], [{ ...named, ROUTR_WORKER: "1" }, "worker shell"]])
    expect(await team(env)).toMatchObject({ ok: false, error: expect.stringContaining(why) });
  expect((await team(named)).members).toHaveLength(1);
});

test("project sends take a fresh audience and a returning lead keeps its mail", async () => {
  const { cwd, clock, advance, shell } = fixture(), file = shell({ name: "sender" }).text("Check the branch.");
  const lead = { cwd, clock, env: { KIRO_SESSION_ID: "reader" } }, sender = { cwd, clock, env: { ANTIGRAVITY_CONVERSATION_ID: "sender" } };
  const send = () => leadCommand("message", ["--project", "--task-file", file], sender);
  const who = (await leadCommand("team", [], lead)).participant;
  const reader = async () => (await leadCommand("team", [], sender)).members.find(m => m.participant === who);
  const first = await send();
  await leadCommand("message", ["cancel", first.message_id], sender);
  advance(30 * 60_000 - 1);
  expect((await reader()).presence).toBe("active");
  advance(1);
  expect((await reader()).presence).toBe("stale");
  const again = await send();
  expect(again.message_id).not.toBe(first.message_id);
  advance(24 * 60 * 60_000 - 30 * 60_000);
  expect(await reader()).toBeUndefined();
  const other = await leadCommand("team", [], { cwd, clock, env: { KIRO_SESSION_ID: "other" } });
  expect((await send()).recipients.map(r => r.participant)).toEqual([other.participant]);
  expect((await leadCommand("team", [], lead)).participant).toBe(who);
  expect((await leadCommand("inbox", [], lead)).messages).toMatchObject([{ message_id: again.message_id }]);
});

function listenerFixture() {
  const { home, cwd, peer, shell, file: snapshot } = fixture();
  const lead = cliEnv(home, { ROUTR_WORKER: "", KIRO_SESSION_ID: "reader", ROUTR_TELEMETRY: "0", ROUTR_OTEL: "0" });
  const other = { cwd: peer, env: { CODEX_THREAD_ID: "sender" } };
  const start = () => Bun.spawn([process.execPath, SCRIPT, "wait", "--mail"], { cwd, env: lead, stdout: "pipe" });
  const roster = async () => (await leadCommand("team", [], other)).members.find(m => m.listening);
  const listening = async () => {
    for (let i = 0; i < 100; i++) {
      const member = await roster();
      if (member) return member.participant;
      await Bun.sleep(25);
    }
    throw Error("listener did not appear");
  };
  return { cwd, lead, other, snapshot, start, listening, roster, file: shell({ name: "sender" }).text("private message") };
}

test("a lead's listeners and its inbox all see the same unread mail across worktrees", async () => {
  const { cwd, lead, other, snapshot, start, listening, roster, file } = listenerFixture();
  const children = [start(), start()];
  try {
    const to = await listening();
    const sent = await leadCommand("message", ["--to", to, "--task-file", file], other);
    expect(sent.recipients).toMatchObject([{ participant: to, wake: "listener" }]);
    const list = () => leadCommand("inbox", [], { cwd, env: lead });
    const messages = (await list()).messages;
    expect(messages).toMatchObject([{ message_id: sent.message_id, sender: expect.any(String) }]);
    for (const child of children) {
      const output = await new Response(child.stdout).text();
      expect(output).not.toContain("private message");
      expect(JSON.parse(output)).toMatchObject({ ok: true, messages, unread: 1,
        next: expect.arrayContaining([expect.objectContaining({ command: "routr inbox read " + sent.message_id })]) });
      expect(await child.exited).toBe(0);
    }
    expect(await roster()).toBeUndefined();
    expect((await list()).messages).toEqual(messages);
    const once = env => JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, "wait", "--mail", "--timeout", "0"], { cwd, env }).stdout);
    for (const env of [{ CODEX_THREAD_ID: "other" }, { GROK_SESSION_ID: "other" }])
      expect(once({ ...lead, KIRO_SESSION_ID: "", ...env })).toMatchObject({ ok: true, where: { listener: expect.stringContaining("may not start a turn") } });
    const worker = once({ ...lead, ROUTR_WORKER: "1" });
    expect(worker).toMatchObject({ ok: false, error: expect.stringContaining("worker shell") });
    expect(worker).not.toHaveProperty("unread");
    expect(once(lead).messages).toEqual(messages);
    await leadCommand("inbox", ["ack", sent.message_id], { cwd, env: lead });
    expect(once(lead)).not.toHaveProperty("unread");
    writeFileSync(snapshot, "{private message");
    const advice = Bun.spawnSync([process.execPath, SCRIPT, "check"], { cwd, env: lead });
    expect(advice.exitCode).toBe(0);
    expect(JSON.parse(advice.stdout)).not.toHaveProperty("unread");
    expect(advice.stdout.toString()).not.toContain("private message");
  } finally { for (const child of children) if (child.exitCode === null) child.kill(); }
});

// A harness killed outright leaves the shell of its background command, and the command, running. The mail here
// arrives in between: the wait is stopped while its harness is killed, and finds both when it goes on.
if (process.platform !== "win32") test("a listener ends once its session is killed and leaves waiting mail unread and unannounced", async () => {
  const { cwd, lead: shared, other, snapshot, listening, roster, file } = listenerFixture(), out = join(cwd, "..", "listener.json");
  const session = crypto.randomUUID(), lead = { ...shared, KIRO_SESSION_ID: "", CLAUDE_CODE_SESSION_ID: session, CLAUDE_CODE_ENTRYPOINT: "cli" };
  const shell = `/bin/sh -c '"$0" "$1" wait --mail > "$2"; :' "$0" "$1" "$2" & wait`;
  // A group of its own, so that whatever is left of it ends with the test.
  const harness = Bun.spawn(["/bin/sh", "-c", shell, process.execPath, SCRIPT, out], { cwd, env: lead, detached: true, stderr: "ignore" });
  try {
    const to = await listening();
    const wait = JSON.parse(readFileSync(snapshot, "utf8")).members.find(m => m.id === to).listeners[0].pid;
    process.kill(wait, "SIGSTOP");
    harness.kill("SIGKILL");
    await harness.exited;
    const sent = await leadCommand("message", ["--to", to, "--task-file", file], other);
    expect(sent.recipients).toMatchObject([{ participant: to, wake: "listener" }]);
    process.kill(wait, "SIGCONT");
    for (let i = 0; i < 400 && await roster(); i++) await Bun.sleep(25);
    expect(await roster()).toBeUndefined();
    for (let i = 0; i < 400 && !readFileSync(out, "utf8"); i++) await Bun.sleep(25);
    const ended = JSON.parse(readFileSync(out, "utf8"));
    expect(ended).toMatchObject({ ok: false, error: expect.stringContaining("what started this wait has ended") });
    expect(ended).not.toHaveProperty("messages");
    // The turn-end hook names only mail that nothing has announced.
    expect(JSON.parse(await stop("claude", cwd, lead, Date.now, session)).decision).toBe("block");
    expect((await leadCommand("inbox", [], { cwd, env: lead })).messages).toMatchObject([{ message_id: sent.message_id }]);
  } finally { try { process.kill(-harness.pid, "SIGKILL"); } catch { /* all gone */ } }
});

test("a listener that cannot see its session does not keep the lead present", async () => {
  const { cwd, clock, advance, shell } = fixture(), before = process.cwd(), env = { KIRO_SESSION_ID: "reader" };
  const other = { cwd, clock, env: { ANTIGRAVITY_CONVERSATION_ID: "sender" } }, file = shell({ name: "sender" }).text("Still there?");
  const row = async () => (await leadCommand("team", [], other)).members.find(m => m.participant === to);
  const send = async () => (await leadCommand("message", ["--to", to, "--task-file", file], other)).recipients[0].wake;
  const to = (await leadCommand("team", [], { cwd, clock, env })).participant, seen = clock();
  try {
    process.chdir(cwd);
    const listener = await listen(env, clock, () => "unseen");
    for (let i = 0; i < 58; i++) { advance(31_000); await listener.poll(Infinity); }
    expect(await row()).toMatchObject({ listening: true, last_seen: seen, presence: "active" });
    expect(await send()).toBe("listener");
    for (let i = 0; i < 4; i++) { advance(31_000); await listener.poll(Infinity); }
    expect(await row()).toMatchObject({ last_seen: seen, presence: "stale" });
    expect(await send()).toBe("next");
    // The lead's own next command makes the same listener count again.
    await leadCommand("team", [], { cwd, clock, env });
    await listener.poll(Infinity);
    expect(await send()).toBe("listener");
    await listener.close(new Set());
  } finally { process.chdir(before); }
});

const notice = "You have routr mail. Run routr inbox.";

test("Codex takes one fixed line in the lead's home, once signed in there, until that lead returns", async () => {
  const { home, cwd, clock, advance, shell, start } = fixture(), log = join(home, "calls");
  const session = crypto.randomUUID(), account = join(home, "extra account");
  const here = { cwd, clock, env: { CODEX_THREAD_ID: session, CODEX_HOME: account } };
  const hook = (hook_event_name, extra = {}) => codexSession(cwd, here).hook({ cwd, session_id: session, hook_event_name, ...extra });
  await hook("SessionStart", { source: "startup" });
  const to = (await leadCommand("team", [], here)).participant;
  const server = codexSession(cwd, { clock, env: {} });
  const meta = { "x-codex-turn-metadata": { session_id: session, thread_id: session } };
  await server.invoke("roster", {}, meta); // The tool server has no CODEX_HOME.
  const task = shell({ name: "sender" }).text("private mail"), ready = join(home, "accept");
  fakeExecutable(home, "codex", `
    import { appendFileSync, existsSync } from "node:fs";
    const login = process.argv[2] === "login";
    while (!login && !existsSync(${JSON.stringify(ready)})) await Bun.sleep(5);
    appendFileSync(${JSON.stringify(log)}, JSON.stringify([process.argv.slice(2), process.env.CODEX_HOME]) + "\\n");
    if (login) { console.log(process.env.SIGNED_OUT ? "Not logged in" : "Logged in"); process.exit(process.env.SIGNED_OUT ? 1 : 0); }
    if (process.env.FAIL) process.exit(1);
  `);
  const started = () => readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line));
  const calls = () => started().filter(([args]) => args[0] === "queue");
  const argv = ["queue", "--thread", session, "--message", notice];
  const sender = { PATH: home, CODEX_HOME: join(home, "sender"), KIRO_SESSION_ID: "other" };
  const send = async (env = sender, clients = {}) => (await leadCommand("message", ["--to", to, "--task-file", task],
    { cwd, clock, env, queueMs: 20_000, ...clients })).recipients[0];
  // A signed-out account gets no other command, and that mail stays new for the turn-end hook.
  const signedOut = await send({ ...sender, SIGNED_OUT: "1" });
  expect(signedOut.wake).toBe("next");
  expect(signedOut).not.toHaveProperty("wake_error");
  expect(started()).toEqual([[["login", "status"], account]]);
  expect(JSON.parse(await stop("codex", cwd, here.env, clock, session)).decision).toBe("block");
  const pair = [send(), send({ ...sender, KIRO_SESSION_ID: "another" })];
  // The second sender sees the claim. A command before acceptance cannot rearm it.
  expect((await Promise.race(pair)).wake).toBe("next");
  expect((await leadCommand("inbox", [], here)).messages).toHaveLength(3);
  writeFileSync(ready, "");
  expect((await Promise.all(pair)).map(r => r.wake).sort()).toEqual(["next", "queued"]);
  advance(90_001);
  expect((await send()).wake).toBe("next");
  expect(calls()).toEqual([[argv, account]]);
  expect((await hook("UserPromptSubmit")).hookSpecificOutput.additionalContext).toContain("inbox");
  expect(await send({ ...sender, FAIL: "1" })).toMatchObject({ wake: "next", wake_error: true });
  const wakes = [];
  for (let i = 0; i < 3; i++) {
    wakes.push((await send()).wake);
    const { message_id } = (await leadCommand("inbox", [], here)).messages.at(-1);
    await server.invoke("read", { message_id }, meta);
    if (i === 1) await stop("codex", cwd, here.env, clock, session);
    advance(90_001);
  }
  await hook("UserPromptSubmit");
  advance(60 * 60_000);
  expect([...wakes, (await send()).wake]).toEqual(["queued", "next", "next", "queued"]);
  await hook("UserPromptSubmit");
  advance(24 * 60 * 60_000);
  expect((await send()).wake).toBe("next");
  expect(calls()).toHaveLength(4);

  const tab = { ...LEAD, created_ms: 42, foreground: { name: "codex", pid: 33 }, reported: true, status: { app: "codex", state: "idle" } };
  const over = { send: { code: 0, out: '{"turn":1}' } };
  const hc = fakeHc({ lead: tab, over });
  await leadCommand("team", [], { ...here, env: { ...here.env, HC_TERMINAL_ID: tab.address }, hc: hc.run });
  const terminal = (env = sender) => send(env, { hc: hc.run });
  expect((await terminal()).wake).toBe("notice");
  expect(hc.calls.filter(c => c.args[0] === "send").map(c => c.args[2])).toEqual([notice]);
  expect((await terminal()).wake).toBe("next");
  advance(90_001);
  await stop("codex", cwd, here.env, clock, session);
  tab.status.state = "working";
  expect((await terminal()).wake).toBe("turn_end");
  expect(calls()).toHaveLength(4);
  tab.status.state = "idle";
  over.send = null;
  const fallback = await terminal();
  expect(fallback.wake).toBe("queued");
  expect(fallback).not.toHaveProperty("wake_error");
  await hook("UserPromptSubmit");
  advance(90_001);
  expect(await terminal({ ...sender, FAIL: "1" })).toMatchObject({ wake: "next", wake_error: true });
  expect((await terminal()).wake).toBe("next"); // uncertain typing still keeps its quiet period
  advance(90_001);
  over.send = { code: 1, out: "", err: '{"error":{"kind":"status_mismatch"}}' };
  expect((await terminal()).wake).toBe("queued");
  const worker = spec("writer", "a");
  start({ harness: "codex", session }, worker);
  await hook("SessionEnd");
  advance(90_001);
  expect(await shell(worker, { PATH: home }).ask("Are you there?")).toMatchObject({ wake: "next" });
  expect(calls()).toHaveLength(7);
});

test("a fingerprint-only Codex lead keeps its mail and gains a validated queue address on its next tool call", async () => {
  const { home, cwd, clock, advance, shell, file } = fixture(), session = crypto.randomUUID();
  const env = { CODEX_THREAD_ID: session };
  const to = (await leadCommand("team", [], { cwd, clock, env })).participant;
  const other = { cwd, clock, queueMs: 20_000, env: { PATH: home, KIRO_SESSION_ID: "sender", CODEX_HOME: join(home, "sender") } };
  const task = shell({ name: "sender" }).text("private mail");
  const send = () => leadCommand("message", ["--to", to, "--task-file", task], other);
  fakeExecutable(home, "codex", `
    if (process.env.CODEX_HOME !== undefined) process.exit(1);
    if (process.argv[2] === "login") console.log("Logged in");
    else if (process.env.SLOW) await Bun.sleep(30_000);
  `);
  const first = await send();
  expect(first.recipients[0]).toMatchObject({ participant: to, wake: "next" });
  const server = codexSession(cwd, { clock, env: {} });
  const meta = { "x-codex-turn-metadata": { session_id: session, thread_id: session } };
  expect(await server.invoke("inbox", {}, meta)).toMatchObject([{ message_id: first.message_id }]);
  const before = process.cwd();
  try {
    process.chdir(cwd);
    const listener = await listen(env, clock, () => "there");
    expect((await send()).recipients[0]).toMatchObject({ participant: to, wake: "queued" });
    advance(90_001);
    await listener.poll(Infinity);
    expect((await send()).recipients[0].wake).toBe("next");
    await listener.close(new Set());
  } finally { process.chdir(before); }
  await server.invoke("inbox", {}, meta);
  other.env.SLOW = "1";
  other.queueMs = 100;
  const slow = (await send()).recipients[0];
  delete other.env.SLOW;
  advance(90_001);
  expect([slow, (await send()).recipients[0].wake]).toMatchObject([{ wake: "next", wake_error: true }, "next"]);
  const saved = JSON.parse(readFileSync(file, "utf8"));
  for (const bad of ["--other", crypto.randomUUID()]) {
    saved.members.find(m => m.id === to).queue.session = bad;
    writeFileSync(file, JSON.stringify(saved));
    expect((await send()).ok).toBe(false);
  }
});

for (const harness of ["claude", "codex"]) test(harness + " listener stays listed past an ordinary wait and covers mail only where it starts a turn", async () => {
  const { cwd, clock, advance, file, shell } = fixture(), before = process.cwd();
  const session = crypto.randomUUID();
  const sim = herdrSim([{ pane_id: "w1:p2", terminal_id: "term_a", pid: 33, session, agent: { agent: harness, agent_status: "idle" } }]);
  const other = { cwd, clock, env: { KIRO_SESSION_ID: "sender" }, startWatcher: () => undefined, herdr: sim.run };
  const body = shell({ name: "sender" }).text("Still waiting?");
  let tick = 0, initial, route;
  try {
    process.chdir(cwd);
    const env = { [harness === "claude" ? "CLAUDE_CODE_SESSION_ID" : "CODEX_THREAD_ID"]: session, HERDR_ENV: "1", HERDR_PANE_ID: "w1:p2" };
    const here = { cwd, env: { ...env, CLAUDE_CODE_ENTRYPOINT: "cli" }, clock, herdr: sim.run };
    await leadCommand("team", [], here);
    sim.set("working");
    const end = () => stop(harness, cwd, here.env, clock, session);
    expect(await end()).toBe("");
    const result = await waitCommand(["--mail"], { env, herdr: sim.run, now: clock, pause: async () => {
      if (!tick) initial = readFileSync(file, "utf8");
      if (tick === 1) expect(readFileSync(file, "utf8")).toBe(initial);
      if (tick === 5) {
        const reader = (await leadCommand("team", [], other)).members.find(m => m.listening);
        expect(reader.place).toBe("pane");
        const sent = await leadCommand("message", ["--to", reader.participant, "--task-file", body], other);
        route = sent.recipients[0].wake;
      }
      advance(tick++ ? 31_000 : 2_000);
      if (tick > 6) throw Error("listener missed mail");
    } });
    expect(route).toBe(harness === "claude" ? "listener" : "turn_end");
    expect(sim.calls.filter(a => a[1] === "prompt")).toEqual([]);
    expect(result.messages).toHaveLength(1);
    if (harness === "codex") {
      expect(JSON.parse(await end()).decision).toBe("block");
      const prompt = await codexSession(cwd, here).hook({ cwd, session_id: session, hook_event_name: "UserPromptSubmit" });
      expect(prompt.hookSpecificOutput.additionalContext).toContain("routr inbox");
    } else {
      expect(await end()).toBe("");
      const prompt = await (await claudeSession(cwd, here)).hook({ cwd, session_id: session, hook_event_name: "UserPromptSubmit" });
      expect(prompt.text).toContain("routr inbox");
    }
  } finally { process.chdir(before); }
});

async function stop(harness, cwd, env, clock, session_id, extra = {}) {
  const event = { cwd, session_id, hook_event_name: "Stop", stop_hook_active: false, last_assistant_message: "private reply", ...extra };
  let output = "";
  await teamHook(await loadLead(harness), cwd, Readable.from([Buffer.from(JSON.stringify(event))]), async line => { output += line; }, { env, clock });
  return output;
}

test("without a watcher, a working lead still hears new mail once through its turn-end hook", async () => {
  const { home, cwd, clock, shell, file, start, advance } = fixture(), session = crypto.randomUUID();
  fakeExecutable(home, "codex", "process.exit(0);");
  const tab = { ...LEAD, created_ms: 42, foreground: { name: "codex", pid: 33 }, reported: true, status: { app: "codex", state: "working" } };
  const hc = fakeHc({ lead: tab, over: { send: { code: 0, out: '{"turn":1}' } } });
  const env = { CODEX_THREAD_ID: session, HC_TERMINAL_ID: tab.address }, here = { cwd, clock, env, hc: hc.run };
  const to = (await leadCommand("team", [], here)).participant;
  const other = { cwd, clock, env: { KIRO_SESSION_ID: "sender" }, startWatcher: () => undefined, hc: hc.run };
  const task = shell({ name: "sender" }).text("private mail");
  const send = async () => (await leadCommand("message", ["--to", to, "--task-file", task], other)).recipients[0].wake;
  const end = extra => stop("codex", cwd, env, clock, session, extra);
  const block = '{"decision":"block","reason":"You have routr mail — run routr inbox and use routr inbox read <id> for each message."}\n';
  expect(await stop("codex", cwd, env, clock, crypto.randomUUID())).toBe("");
  const worker = spec("writer", "a");
  start({ harness: "codex", session }, worker);
  const ask = (...args) => askCommand([...args, "--timeout", "0"], { env: shell(worker, { PATH: home }).env, clock, hc: hc.run, startWatcher: () => undefined });
  const first = await ask("--question-file", task);
  expect(first.wake).toBe("next");
  expect(await stop("codex", cwd, { ...env, ROUTR_WORKER: "1" }, clock, session)).toBe("");
  expect(await end({ stop_hook_active: "false" })).toBe("");
  expect(await end({ stop_hook_active: undefined })).toBe("");
  expect((await ask("--question", first.message_id)).wake).toBe("next");
  expect(await end()).toBe(block);
  expect(await end()).toBe("");
  expect((await ask("--question", first.message_id)).wake).toBe("next");
  const second = await ask("--question-file", shell(worker).text("second question"));
  expect(second.wake).toBe("turn_end");
  expect((await ask("--question", second.message_id)).wake).toBe("turn_end");
  expect(await end({ stop_hook_active: true })).toBe(block);
  expect(await end({ stop_hook_active: true })).toBe("");
  expect(await end()).toBe("");
  const prompt = () => codexSession(cwd, here).hook({ cwd, session_id: session, hook_event_name: "UserPromptSubmit" });
  tab.status.state = "idle";
  expect(await send()).toBe("notice"); // nothing was typed for a continuation, so it starts no quiet period
  expect((await ask("--question", first.message_id)).wake).toBe("next");
  advance(90_001);
  expect((await ask("--question", first.message_id)).wake).toBe("notice");
  expect(hc.calls.filter(c => c.args[0] === "send")).toHaveLength(2);
  expect((await prompt()).hookSpecificOutput.additionalContext).toContain("routr inbox");
  expect(await prompt()).toBeUndefined();
  advance(90_001);
  expect(await send()).toBe("notice");
  expect(await end()).toBe("");
  tab.status.state = "working";
  expect(await send()).toBe("turn_end");
  expect((await prompt()).hookSpecificOutput.additionalContext).toContain("inbox");
  expect(await end()).toBe("");
  expect(await send()).toBe("turn_end");
  expect((await leadCommand("inbox", [], here)).messages).toHaveLength(6);
  expect(await end()).toBe("");
  expect((await prompt()).hookSpecificOutput.additionalContext).toContain("routr inbox");
  const question = await leadCommand("message", ["--request", "--to", to, "--task-file", task], other);
  expect((await leadCommand("inbox", ["ack", question.message_id], here)).ok).toBe(true);
  expect(await end()).toBe("");
  expect((await prompt()).hookSpecificOutput.additionalContext).toContain("routr inbox");
  await codexSession(cwd, here).hook({ cwd, session_id: session, hook_event_name: "SessionEnd" });
  await leadCommand("team", [], here);
  expect(await send()).toBe("next");
  writeFileSync(file, "{private mail");
  expect(await end()).toBe("");
});

test("two senders share one detached turn-end watcher and Grok gets one line for mail still new at idle", async () => {
  const { home, cwd, shell, file } = fixture(), log = join(home, "calls"), idle = join(home, "idle");
  const tab = { ...LEAD, created_ms: 42, foreground: { pid: 33 }, reported: true };
  fakeExecutable(home, "hc", `
    import { appendFileSync, existsSync, realpathSync } from "node:fs";
    const args = process.argv.slice(2), idle = () => existsSync(${JSON.stringify(idle)});
    if (process.env.HC_TERMINAL_SOCKET !== "fixture.sock") process.exit(1);
    if (args[0] === "wait" && realpathSync(process.cwd()) !== realpathSync(${JSON.stringify(home)})) args.push("wrong cwd");
    appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + "\\n");
    if (args[0] === "wait") {
      for (let i = 0; i < 3000 && !idle(); i++) await Bun.sleep(10);
      console.log(JSON.stringify({ terminal: "t3", ended: true, reason: "status" }));
    } else if (args[0] === "get") console.log(JSON.stringify({ ...${JSON.stringify(tab)}, status: { app: "grok", state: idle() ? "idle" : "working" } }));
    else if (args[0] === "send") console.log('{"turn":1}');
  `);
  const run = (session, ...args) => {
    const env = cliEnv(home, { PATH: home + delimiter + process.env.PATH, ROUTR_WORKER: "", HC_TERMINAL_SOCKET: "fixture.sock",
      ...(session === "lead" ? { GROK_SESSION_ID: session, HC_TERMINAL_ID: "t3" } : { KIRO_SESSION_ID: session }) });
    // This test runs real processes, and a loaded Windows runner has taken more than four seconds to run one
    // (2026-12-31, the fourth failure of this test that day on a time limit of its own). Its limits are there
    // to end a hang, so they are far above any runner: what is checked is what the processes do, not how fast.
    const result = Bun.spawnSync([process.execPath, SCRIPT, ...args], { cwd, env, timeout: 20_000 });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return JSON.parse(result.stdout);
  };
  const body = shell({ name: "sender" }).text("private mail");
  const calls = () => readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line));
  // The lead's own look at its terminal has the same one-second limit as a sender's. When a loaded runner
  // misses it, the lead is recorded without its process and every send answers next, with no wake_error
  // (Windows CI, twice on 2026-12-31): the lead's next command looks again, so run it until the look was in time.
  const joined = (until = Date.now() + 15_000) => {
    const me = run("lead", "team").participant;
    return JSON.parse(readFileSync(file, "utf8")).members.find(m => m.id === me).place?.pid || Date.now() >= until ? me : joined(until);
  };
  const to = joined();
  const waitFor = async check => {
    for (let i = 0; i < 750 && !check(); i++) await Bun.sleep(20);
    expect(check()).toBe(true);
  };
  // A real process looks at the terminal within a second. A loaded Windows runner takes longer, three
  // times in a row on 2026-12-31: the sender then answers next with wake_error, so ask again until
  // the look is in time. What is checked is the answer, not how fast a runner starts a process.
  const send = (session, until = Date.now() + 15_000) => {
    const sent = run(session, "message", "--to", to, "--task-file", body);
    return sent.recipients[0].wake_error && Date.now() < until ? send(session, until) : sent;
  };
  const watcher = () => JSON.parse(readFileSync(file, "utf8")).members.find(m => m.id === to).watcher;
  try {
    const first = send("one");
    expect(first.recipients[0].wake).toBe("turn_end");
    await waitFor(() => calls().some(a => a[0] === "wait"));
    const waiting = watcher();
    expect(waiting.pid).toBeGreaterThan(0);
    expect(send("two").recipients[0].wake).toBe("turn_end");
    expect(watcher().id).toBe(waiting.id);
    run("lead", "inbox", "read", first.message_id);
  } finally { writeFileSync(idle, ""); }
  await waitFor(() => calls().some(a => a[0] === "send") && !watcher());
  // The watcher waits ten seconds at a time. A runner slow enough to keep the lead working past one wait
  // makes the same watcher wait again: any number of waits, then the one line.
  const acted = calls().filter(a => a[0] !== "get"), waits = acted.slice(0, -1);
  expect(waits.length).toBeGreaterThan(0);
  for (const wait of waits) expect(wait).toEqual(["wait", "t3", "--timeout", "10", "--json"]);
  expect(acted.at(-1)).toEqual(["send", "t3", notice, "--if", "idle", "--json"]);
  expect(watcher()).toBeUndefined();
  expect(send("two").recipients[0].wake).toBe("next");
}, 90_000);

test("the turn-end watcher rechecks the pane and mail after each wait, even on the first turn", async () => {
  const { cwd, clock, shell, advance, start } = fixture(), session = crypto.randomUUID();
  const pane = { pane_id: "w1:p2", terminal_id: "term_a", pid: 33, agent: { agent: "claude", agent_status: "working" } };
  const sim = herdrSim([pane]), env = { CLAUDE_CODE_SESSION_ID: session, CLAUDE_CODE_ENTRYPOINT: "cli", HERDR_ENV: "1", HERDR_PANE_ID: pane.pane_id };
  const here = { cwd, clock, env, herdr: sim.run }, starts = [];
  const to = (await leadCommand("team", [], here)).participant, task = shell({ name: "sender" }).text("private mail");
  const other = { cwd, clock, env: { KIRO_SESSION_ID: "sender" }, herdr: sim.run, startWatcher: args => { starts.push(args); return process.pid; } };
  const worker = spec("writer", "a");
  start({ harness: "claude", session }, worker);
  for (const event of ["read", "list", "replaced", "idle", "quiet", "outage", "expired", "uncertain", "late hook"]) {
    sim.set("working");
    if (event === "uncertain") await leadCommand("team", [], here); // back on the roster after a day away
    const sent = event === "read" ? await askCommand(["--question-file", task, "--timeout", "0"], { ...other, env: shell(worker).env })
      : await leadCommand("message", ["--to", to, "--task-file", task], other);
    expect(sent.wake ?? sent.recipients[0].wake).toBe("turn_end");
    expect(starts).toHaveLength(1);
    const args = starts.pop();
    expect(args).toEqual(["team", "--watch-mail", expect.stringMatching(/^[0-9a-f]{64}$/), to, expect.stringMatching(/^[0-9a-f]{32}$/)]);
    let waits = 0, hook, outage, failedGet = false, blocked = false, refused = false;
    const began = clock(), pauses = [], prompts = [];
    const pause = async ms => {
      pauses.push(ms);
      if (pauses.length > 100) throw new Error("watcher never stopped");
      advance(ms);
      if (sim.agent().agent_status === "blocked") { blocked = true; sim.set("working"); }
    };
    sim.onPrompt = () => {
      prompts.push([sim.agent().agent_status, clock() - began]);
      if (event === "uncertain") return herdrError("timeout"); // the line may have been typed: never again
      if (event === "idle" && !refused) {
        refused = true;
        sim.set("working");
        return herdrError("agent_blocked");
      }
    };
    const herdr = async a => {
      if (event === "late hook" && a[0] === "agent" && a[1] === "get" && sim.agent().agent_status === "idle")
        hook = await stop("claude", cwd, env, clock, session);
      if (waits === 2 && a[0] === "agent" && a[1] === "get") {
        if (event === "outage") { outage ??= clock(); return herdrError("timeout"); }
        if (event === "idle" && !failedGet) { failedGet = true; return herdrError("timeout"); }
        if (event === "idle" && !blocked) sim.set("blocked");
      }
      if (a[1] !== "wait") return sim.run(a);
      if (!waits++) { advance(31_000); return herdrError("timeout"); }
      if (event === "read") await leadCommand("inbox", ["read", sent.message_id], here);
      if (event === "list") await leadCommand("inbox", [], here);
      if (event === "idle" && waits === 2) return herdrError("server_not_running");
      if (event === "quiet") await leadCommand("team", [], { ...here, herdr: async () => herdrError("timeout") });
      if (event === "replaced") pane.pid++;
      if (event === "expired") advance(24 * 3600_000);
      sim.set("idle");
      return herdrOK({ state: "idle" });
    };
    await watchMail(args.slice(2), { herdr }, clock, pause);
    expect(waits).toBe(event === "idle" ? 4 : 2);
    expect(pauses.every(ms => ms >= 1000)).toBe(true);
    if (event.endsWith("hook")) expect(JSON.parse(hook).decision).toBe("block");
    if (event === "replaced") pane.pid--;
    if (event === "outage") expect(clock() - outage).toBe(60_000);
    const calls = sim.calls.splice(0).filter(a => a[1] === "prompt");
    if (event === "idle") {
      expect(pauses.length).toBeGreaterThanOrEqual(6);
      expect(blocked).toBe(true);
      expect(prompts.map(([status]) => status)).toEqual(["idle", "idle"]);
    } else if (event === "quiet") expect(prompts).toEqual([["idle", 90_000]]);
    else if (event === "uncertain") expect(prompts).toHaveLength(1);
    else expect(prompts).toEqual([]);
    for (const call of calls) expect(call).toEqual(["agent", "prompt", pane.pane_id, notice]);
  }
  // The hook has now run in this session: it tells the lead, and no watcher starts.
  sim.set("working");
  expect((await leadCommand("message", ["--to", to, "--task-file", task], other)).recipients[0].wake).toBe("turn_end");
  expect(starts).toEqual([]);
});

test("the next send replaces a dead turn-end watcher even with a fresh heartbeat", async () => {
  const { cwd, home, shell, file } = fixture();
  const tab = { ...LEAD, created_ms: 42, foreground: { pid: 33 }, reported: true, status: { app: "grok", state: "working" } };
  const hc = fakeHc({ lead: tab }).run, here = { cwd, hc, env: { GROK_SESSION_ID: "lead", HC_TERMINAL_ID: tab.address } };
  const to = (await leadCommand("team", [], here)).participant, task = shell({ name: "sender" }).text("private mail");
  let child, starts = 0;
  const startWatcher = args => {
    if (starts++) return process.pid;
    child = Bun.spawn([process.execPath, SCRIPT, ...args], { cwd, env: cliEnv(home, { PATH: home }) });
    return child.pid;
  };
  const send = () => leadCommand("message", ["--to", to, "--task-file", task], { cwd, hc, startWatcher, env: { KIRO_SESSION_ID: "sender" } });
  try { expect((await send()).recipients[0].wake).toBe("turn_end"); }
  finally { if (child) { child.kill("SIGKILL"); await child.exited; } }
  expect(JSON.parse(readFileSync(file, "utf8")).members.find(m => m.id === to).watcher.pid).toBe(child.pid);
  expect((await send()).recipients[0].wake).toBe("turn_end");
  expect(starts).toBe(2);
});

test("a killed listener disappears from the roster even with a fresh heartbeat", async () => {
  const { start, listening, roster } = listenerFixture(), child = start();
  try { await listening(); }
  finally { child.kill("SIGKILL"); await child.exited; }
  expect(await roster()).toBeUndefined();
});

test("concurrent sends share one fixed notice until the lead runs a command or the notice ages out", async () => {
  const { cwd, clock, shell, file, advance } = fixture(), session = crypto.randomUUID();
  const tab = { ...LEAD, created_ms: 42, foreground: { name: "codex", pid: 33 }, reported: true, status: { app: "codex", state: "working" } };
  const over = { send: { code: 0, out: '{"turn":1}' } };
  const hc = fakeHc({ lead: tab, over });
  const here = { cwd, clock, env: { CODEX_THREAD_ID: session, HC_TERMINAL_ID: tab.address }, hc: hc.run };
  const to = (await leadCommand("team", [], here)).participant;
  const other = { cwd, clock, env: { KIRO_SESSION_ID: "sender" }, startWatcher: () => undefined, hc: hc.run };
  // A lead other leads see as a blank line is told how to say what it works on, until it has.
  expect((await leadCommand("team", [], other)).next).toEqual([{ kind: "do", template: 'routr team describe "<what you are working on>"',
    why: "Other leads in this project see no description for you. Say in one line what this session is working on." }]);
  await leadCommand("team", ["describe", "private description"], other);
  expect((await leadCommand("team", [], other)).next).toEqual([]);
  const task = shell({ name: "sender" }).text("private brief\nnot a command");
  const send = () => leadCommand("message", ["--to", to, "--task-file", task], other);
  const sends = () => hc.calls.filter(c => c.args[0] === "send").map(c => c.args);
  for (const patch of [{ state: "working" }, { state: "blocked", kind: "question" }, { state: "idle", kind: "permission" }, { state: "unknown" }]) {
    tab.status = { app: "codex", ...patch };
    expect((await send()).recipients[0].wake).toBe("next");
  }
  tab.status = { app: "codex", state: "idle" };
  tab.labels = { "routr.worker": "a".repeat(32) };
  expect((await send()).recipients[0].wake).toBe("next");
  tab.labels = LEAD.labels;
  tab.foreground.pid++;
  expect((await send()).recipients[0].wake).toBe("next");
  expect(sends()).toEqual([]);
  tab.foreground.pid--;
  const pair = await Promise.all([send(), send()]);
  expect(pair.map(r => r.recipients[0].wake).sort()).toEqual(["next", "notice"]);
  expect((await send()).recipients[0].wake).toBe("next");
  const line = ["send", "t3", notice, "--if", "idle", "--json"];
  expect(sends()).toEqual([line]);
  const status = () => leadCommand("message", ["status", pair[0].message_id], other);
  expect((await status()).recipients[0]).toMatchObject({ read: false });
  await leadCommand("inbox", ["read", pair[0].message_id], here);
  expect((await status()).recipients[0]).toMatchObject({ read: true });
  expect((await send()).recipients[0].wake).toBe("notice");
  advance(60_000);
  expect((await send()).recipients[0].wake).toBe("next");
  advance(60_000);
  over.send = { code: 1, out: "", err: '{"error":{"kind":"status_mismatch"}}' };
  const refused = (await send()).recipients[0];
  expect(refused.wake).toBe("next");
  expect(refused).not.toHaveProperty("wake_error");
  over.send = { code: 0, out: '{"turn":2}' };
  expect((await send()).recipients[0].wake).toBe("notice");
  expect(sends()).toEqual([line, line, line, line]);
  // A harness that reports done once its turn has ended is idle too; hc's --if has no such word.
  advance(120_000);
  tab.status = { app: "codex", state: "done" };
  expect((await send()).recipients[0].wake).toBe("notice");
  expect(sends().at(-1)).toEqual(["send", "t3", notice, "--json"]);
  expect(JSON.stringify(hc.calls)).not.toContain("private");
  expect(readFileSync(file, "utf8")).not.toContain(session);
  delete here.env.HC_TERMINAL_ID;
  expect((await leadCommand("team", [], here)).members.find(m => m.participant === to).place).toBeNull();
  expect((await send()).recipients[0].wake).toBe("next");
  expect(sends()).toHaveLength(5);
});

test("an idle pane must keep its terminal, foreground process and any reported conversation", async () => {
  const { cwd, clock, shell, advance } = fixture(), session = crypto.randomUUID();
  const pane = { pane_id: "w1:p2", terminal_id: "term_a", pid: 33, agent: { agent: "claude", agent_status: "blocked", state_change_seq: 10 } };
  const sim = herdrSim([pane]);
  const here = { cwd, clock, herdr: sim.run, env: { CLAUDE_CODE_SESSION_ID: session, HERDR_ENV: "1", HERDR_PANE_ID: pane.pane_id, HERDR_SOCKET_PATH: "/original.sock" } };
  const sender = { cwd, clock, env: { KIRO_SESSION_ID: "sender" }, startWatcher: () => undefined, herdr: sim.run };
  const to = (await leadCommand("team", [], here)).participant;
  const task = shell({ name: "sender" }).text("private mail");
  const send = () => leadCommand("message", ["--to", to, "--task-file", task], sender);
  expect((await send()).recipients[0].wake).toBe("next");
  sim.set("idle");
  pane.session = crypto.randomUUID();
  expect((await send()).recipients[0].wake).toBe("next");
  delete pane.session;
  pane.pid++;
  expect((await send()).recipients[0].wake).toBe("next");
  pane.pid--;
  pane.terminal_id = "term_b";
  expect((await send()).recipients[0].wake).toBe("next");
  pane.terminal_id = "term_a";
  const elsewhere = { ...sender, env: { ...sender.env, HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_SOCKET_PATH: "/another.sock" } };
  expect((await leadCommand("message", ["--to", to, "--task-file", task], elsewhere)).recipients[0].wake).toBe("next");
  const first = await send();
  expect(first.recipients[0].wake).toBe("notice");
  pane.session = session;
  // Listing does not let the next mail type again; reading does.
  await leadCommand("inbox", [], here);
  expect((await send()).recipients[0].wake).toBe("next");
  await leadCommand("inbox", ["read", first.message_id], here);
  sim.set("done");
  sim.onPrompt = () => herdrError("agent_blocked");
  const refused = (await send()).recipients[0];
  expect(refused.wake).toBe("next");
  expect(refused).not.toHaveProperty("wake_error");
  const env = { ...here.env, CLAUDE_CODE_ENTRYPOINT: "cli" };
  expect(JSON.parse(await stop("claude", cwd, env, clock, session)).decision).toBe("block");
  sim.set("working");
  expect((await send()).recipients[0].wake).toBe("turn_end");
  advance(90_001);
  sim.set("done");
  sim.onPrompt = () => { throw Error("private refusal"); };
  const failed = await send();
  expect(failed).toMatchObject({ ok: true, recipients: [{ participant: to, wake: "next", wake_error: true }] });
  expect(JSON.stringify(failed)).not.toContain("private");
  expect((await send()).recipients[0].wake).toBe("next");
  const line = ["agent", "prompt", "w1:p2", notice];
  expect(sim.calls.filter(a => a[1] === "prompt")).toEqual([line, line, line]);
  expect(JSON.stringify(sim.calls)).not.toContain("private");
  expect((await leadCommand("inbox", ["read", failed.message_id], here)).correspondence).toBe("private mail");
  const hooks = await claudeSession(cwd, { env, clock });
  await hooks.hook({ cwd, session_id: session, hook_event_name: "SessionStart", source: "startup" });
  await hooks.hook({ cwd, session_id: session, hook_event_name: "SessionEnd", reason: "clear" });
  pane.session = crypto.randomUUID();
  const cleared = { ...here, env: { ...env, CLAUDE_CODE_SESSION_ID: pane.session } };
  const successor = await claudeSession(cwd, cleared);
  expect(await successor.hook({ cwd, session_id: pane.session, hook_event_name: "SessionStart", source: "clear" })).toBe("startup");
  expect((await leadCommand("team", [], cleared)).participant).toBe(to);
  sim.set("working");
  expect((await send()).recipients[0].wake).toBe("next");
  expect(JSON.parse(await stop("claude", cwd, cleared.env, clock, pane.session)).decision).toBe("block");
  expect((await send()).recipients[0].wake).toBe("turn_end");
});
