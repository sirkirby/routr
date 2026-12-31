import { expect } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fixture, test } from "./fixture.mjs";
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
      const file = shell({ name: "sender" }).text("Still here?");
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
