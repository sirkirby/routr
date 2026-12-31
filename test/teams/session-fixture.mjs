import { expect } from "bun:test";
import { claudeSession } from "../../src/teams/claude-session.ts";
import { messageKey } from "../../src/teams/mail.ts";
import { alpha, beta, fixture } from "./fixture.mjs";

export async function setup() {
  const f = fixture(), { cwd, clock, api } = f;
  const session = crypto.randomUUID();
  const env = { CLAUDE_CODE_SESSION_ID: session, CLAUDE_CODE_ENTRYPOINT: "cli" };
  const open = (options = {}) => claudeSession(cwd, { clock, env, ...options });
  const start = { cwd, session_id: session, hook_event_name: "SessionStart", source: "startup" };
  const end = { cwd, session_id: session, hook_event_name: "SessionEnd" };
  api.join(alpha);
  api.join(beta);
  const hook = async (event) => (await open()).hook(event);
  async function connect() {
    await hook(start);
    const server = await (await open()).connect();
    expect(server).toBeDefined();
    const ask = (sender, text) => api.message(sender, {
      key: messageKey(clock()), to: server.joined.participant, request: true, text,
    }).message_id;
    const use = (name, args = {}) => server.invoke(name, args);
    return { server, ask, use };
  }
  return { ...f, env, open, start, end, session, hook, connect };
}
