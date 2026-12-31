import { expect } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cliEnv, SCRIPT } from "../helpers.mjs";
import { fixture, test } from "./fixture.mjs";
import { waitCommand } from "../../src/workers/workers.ts";
import { leadCommand } from "../../src/teams/lead-command.ts";
import { claudeSession } from "../../src/teams/claude-session.ts";
import { codexSession } from "../../src/teams/codex-session.ts";
import { automatic, excludeProject } from "../../src/teams/store.ts";

for (const harness of ["claude", "codex"]) {
  test(harness + " start, commands and approved tools share one address in either order and resume with mail", async () => {
    const { cwd, peer, clock, shell } = fixture(), sub = join(cwd, "sub");
    mkdirSync(sub);
    automatic(true, harness);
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
      const callId = "call1", turn_id = "turn1";
      const grant = await hook("PreToolUse", { tool_name: "mcp__routr__roster", tool_input: {}, tool_use_id: callId, turn_id });
      const tools = await server.invoke("roster", claude ? { callId: grant } : {}, {
        callId, "x-codex-turn-metadata": { session_id: session, thread_id: session, turn_id },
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

test("ambiguous, absent and worker sessions cannot lead, and exclusion covers command-only leads", async () => {
  const { cwd, peer, clock } = fixture(), named = { ANTIGRAVITY_CONVERSATION_ID: "one" };
  const team = env => leadCommand("team", [], { cwd, clock, env });
  for (const [env, why] of [[{}, "no harness"], [{ ...named, KIRO_SESSION_ID: "two" }, "multiple harnesses"], [{ ...named, ROUTR_WORKER: "1" }, "worker shell"]])
    expect(await team(env)).toMatchObject({ ok: false, error: expect.stringContaining(why) });
  expect((await team(named)).members).toHaveLength(1);
  excludeProject(peer, true, clock);
  expect(await team(named)).toMatchObject({ ok: false, error: expect.stringContaining("excluded") });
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
    expect(sent.ok).toBe(true);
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

test("an idle listener stays listed past an ordinary wait's deadline without writing on every poll", async () => {
  const { cwd, clock, advance, file, shell } = fixture(), before = process.cwd();
  const other = { cwd, clock, env: { KIRO_SESSION_ID: "sender" } };
  const body = shell({ name: "sender" }).text("Still waiting?");
  let tick = 0, initial;
  try {
    process.chdir(cwd);
    const result = await waitCommand(["--mail"], { env: { KIRO_SESSION_ID: "reader" }, now: clock, pause: async () => {
      if (!tick) initial = readFileSync(file, "utf8");
      if (tick === 1) expect(readFileSync(file, "utf8")).toBe(initial);
      if (tick === 5) {
        const reader = (await leadCommand("team", [], other)).members.find(m => m.listening);
        expect(reader).toBeDefined();
        expect((await leadCommand("message", ["--to", reader.participant, "--task-file", body], other)).ok).toBe(true);
      }
      advance(tick++ ? 31_000 : 2_000);
      if (tick > 6) throw Error("listener missed mail");
    } });
    expect(result.messages).toHaveLength(1);
  } finally { process.chdir(before); }
});

test("a killed listener disappears from the roster even with a fresh heartbeat", async () => {
  const { start, listening, roster } = listenerFixture(), child = start();
  try { await listening(); }
  finally { child.kill("SIGKILL"); await child.exited; }
  expect(await roster()).toBeUndefined();
});
