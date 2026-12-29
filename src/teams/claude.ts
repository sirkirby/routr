// An adapter supplies a verified live instance. A session id in a hook identifies
// the intended conversation, never a permission for a later tool call.
import { directSession } from "./session-event.ts";
import { fields } from "../platform/fields.ts";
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
