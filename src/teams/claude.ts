// An adapter supplies a verified live instance. A session id in a hook identifies
// the intended conversation, never a permission for a later tool call.
import { directSession, sessionId } from "./session-event.ts";
import { fields } from "../platform/fields.ts";
import { envOn } from "../platform/worker-env.ts";
import type { Caller } from "./participants.ts";

export function direct(cwd: string, input: unknown) {
  const session = directSession(cwd, input);
  if (session) return { harness: "claude", session };
}

export function directTool(cwd: string, input: unknown, who: Pick<Caller, "session">, prefix: string) {
  const event = fields(input);
  if (event.hook_event_name !== "PreToolUse" || direct(cwd, input)?.session !== who.session ||
    typeof event.tool_name !== "string" || !event.tool_name.startsWith(prefix)) return;
  return { name: event.tool_name.slice(prefix.length), input: event.tool_input };
}

// A routr command run in a shell Claude Code started names its session there. That is how a lead's
// own launch and wait find it: a hint to which member is asked for, checked against the open leads
// of the project, and no proof that a tool call may be made. Not a worker's shell, and not one where
// another harness's session is named too: a harness started from this shell is not this lead.
const others = ["CODEX_THREAD_ID", "CURSOR_CONVERSATION_ID", "GROK_SESSION_ID", "ANTIGRAVITY_CONVERSATION_ID", "PI_SESSION_ID", "OPENCODE_SESSION_ID"];
export function claudeShell(env: NodeJS.ProcessEnv) {
  const session = envOn(env, "CLAUDE_CODE_SESSION_ID");
  if (envOn(env, "ROUTR_WORKER") === "1" || !sessionId(session) || others.some((name) => envOn(env, name))) return;
  return { harness: "claude", session };
}
