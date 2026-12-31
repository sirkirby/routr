import { expect } from "bun:test";
import { dirname, join } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import { claudeSession } from "../../src/teams/claude-session.ts";
import { automatic, excludeProject, projectStore } from "../../src/teams/store.ts";
import { alpha, fixture, test } from "./fixture.mjs";

function direct({ cwd, clock }, session = crypto.randomUUID()) {
  const env = { CLAUDE_CODE_SESSION_ID: session, CLAUDE_CODE_ENTRYPOINT: "cli" };
  const open = () => claudeSession(cwd, { env, clock });
  const hook = async data => (await open())?.hook({ cwd, session_id: session, ...data });
  return {
    open, hook,
    async start() {
      await hook({ hook_event_name: "SessionStart", source: "startup" });
      return (await open())?.connect();
    },
    approve: () => hook({ hook_event_name: "PreToolUse", tool_name: "mcp__routr__requests", tool_input: {} }),
  };
}

test("a new Git project follows the installation choice and revokes earlier sessions across off and on", async () => {
  const f = fixture(), who = direct(f);
  f.api.join(alpha);
  expect(automatic(undefined, "claude")).toBe(false);
  expect(await who.open()).toBeUndefined();
  expect(automatic(true, "claude")).toBe(true);
  const server = await who.start();
  expect(server).toBeDefined();
  const callId = await who.approve();
  expect(callId).toBeString();
  automatic(true, "claude");
  expect(await server.invoke("requests", { callId })).toEqual([]);
  const pending = await who.approve();
  automatic(false, "claude");
  automatic(true, "claude");
  expect(await server.invoke("requests", { callId: pending })).toBeUndefined();
  expect(f.api.roster(alpha)).toHaveLength(1);
  expect((await who.start()).joined.participant).toBe(server.joined.participant);
  expect(await direct(f).start()).toBeDefined();
});

test("excluding any worktree withdraws the entire project, and survives a global preference change", async () => {
  const f = fixture(), who = direct(f);
  automatic(true, "claude");
  const server = await who.start();
  const callId = await who.approve();
  excludeProject(f.peer, true, f.clock);
  expect(await server.invoke("requests", { callId })).toBeUndefined();
  expect(await direct(f).open()).toBeUndefined();
  automatic(false, "claude");
  automatic(true, "claude");
  expect(await direct({ ...f, cwd: f.peer }).open()).toBeUndefined();
  excludeProject(f.cwd, false, f.clock);
  expect(await direct({ ...f, cwd: f.peer }).start()).toBeDefined();
});

test("a concurrent installation change wins before publication and a damaged switch fails closed", async () => {
  const f = fixture();
  automatic(true, "claude");
  const who = direct(f);
  await who.start();
  const before = readFileSync(f.file, "utf8");
  expect(() => projectStore(f.cwd, f.clock).edit(s => {
    automatic(false, "claude");
    s.members[0].description = "must not publish";
  })).toThrow();
  expect(readFileSync(f.file, "utf8")).toBe(before);
  const file = join(dirname(f.file), "claude-automatic.json");
  writeFileSync(file, '{"generation":"malformed secret"}');
  expect(() => automatic(true, "claude")).toThrow(/^unavailable$/);
  await expect(who.open()).rejects.toThrow(/^unavailable$/);
  expect(() => f.api.join(alpha)).toThrow(/^unavailable$/);
  expect(readFileSync(f.file, "utf8")).toBe(before);
  expect(readFileSync(file, "utf8")).toBe('{"generation":"malformed secret"}');
});
