import { expect } from "bun:test";
import { claudeSession } from "../../src/teams/claude-session.ts";
import { automatic } from "../../src/teams/store.ts";
import { messageKey } from "../../src/teams/mail.ts";
import { alpha, beta, fixture } from "./fixture.mjs";

export async function setup() {
  const f = fixture(), { cwd, clock, api } = f;
  const session = crypto.randomUUID();
  const env = { CLAUDE_CODE_SESSION_ID: session, CLAUDE_CODE_ENTRYPOINT: "cli" };
  const open = (options = {}) => claudeSession(cwd, { clock, env, ...options });
  const start = { cwd, session_id: session, hook_event_name: "SessionStart", source: "startup" };
  const end = { cwd, session_id: session, hook_event_name: "SessionEnd" };
  const event = (name, args = {}) => ({ cwd, session_id: session, hook_event_name: "PreToolUse",
    tool_name: "mcp__routr__" + name, tool_input: args });
  const owner = api.join(alpha).participant;
  api.join(beta);
  expect(await open()).toBeUndefined();
  automatic(true, "claude");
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
  return { ...f, env, owner, open, start, end, session, event, hook, connect };
}
