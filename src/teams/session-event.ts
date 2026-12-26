// A reported child stays out of the lead roster. Unmarked sessions need
// no process ancestry lookup. Each adapter decides what access it supports.
import { isAbsolute } from "node:path";
import { fields } from "../platform/fields.ts";
import { realPath } from "../platform/state-files.ts";

export const sessionId = (id: unknown): id is string => typeof id === "string" && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
const subordinate = ["agent_id", "agent_type", "parent_thread_id", "forked_from_id", "parent_session_id", "team_name"];
export const childSession = (event: Record<string, unknown>) => subordinate.some(k => k in event);
export function directSession(cwd: string, input: unknown) {
  const e = fields(input);
  if (!isAbsolute(cwd) || typeof e.cwd !== "string" || !isAbsolute(e.cwd) ||
    !sessionId(e.session_id) ||
    childSession(e) || realPath(cwd) !== realPath(e.cwd)) return;
  return e.session_id;
}
