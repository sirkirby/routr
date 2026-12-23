// An adapter supplies a verified live instance. A session id in a hook identifies
// the intended conversation, never a permission for a later tool call.
import { isAbsolute } from "node:path";
import { fields } from "../platform/fields.ts";
import { realPath } from "../platform/state-files.ts";
import { holderRecord } from "../workers/backends/headless.ts";
import { recordStore } from "../workers/worker-record.ts";
import { issue, consume } from "./permits.ts";
import { inbox } from "./mail.ts";
import { current, exact, identifier, join, sameSession, type Caller } from "./participants.ts";
import { projectStore, retryBusy, TeamError } from "./store.ts";

const subordinate = ["agent_id", "agent_type", "parent_thread_id", "forked_from_id", "parent_session_id", "team_name"];
function direct(cwd: string, input: unknown) {
  const e = fields(input);
  if (!isAbsolute(cwd) || typeof e.cwd !== "string" || !isAbsolute(e.cwd) ||
    typeof e.session_id !== "string" || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(e.session_id) ||
    subordinate.some((k) => k in e) || realPath(cwd) !== realPath(e.cwd)) return;
  return { harness: "claude", session: e.session_id };
}

// No run or role on the command line. Only a preallocated worker can enter here.
// A missing, late or ambiguous event cannot fall back to registering a lead.
export async function workerStart(cwd: string, input: unknown, instance: string) {
  try {
    const event = fields(input);
    if (event.hook_event_name !== "SessionStart" || event.source !== "startup") return;
    const origin = direct(cwd, input);
    if (!origin) return;
    const project = projectStore(cwd);
    return await retryBusy(() => project.edit((s, now) => {
      const member = s.members.find((m) => sameSession(m, origin)), w = member?.worker;
      if (!w || member.status !== "open" || w.launch !== "reserved" && w.launch !== "accepted") return;
      const matching = recordStore(project.root).tryRead(w.name, (_, record) => holderRecord(record) &&
        record.id === w.run && record.kind === origin.harness && realPath(record.cwd) === realPath(cwd));
      if (matching === null) throw new TeamError("busy");
      if (!matching) return;
      return join(s.members, { ...origin, role: "worker", run: w.run, instance }, now).state;
    }));
  } catch { return; } // a lifecycle hook must never stop the harness
}

function operation(server: string, name: unknown, input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return;
  const args = fields(input);
  if (name === "inbox" && exact(args, [])) return { server, name, text: null };
  if ((name === "answer" || name === "continue") && exact(args, ["text"]) && typeof args.text === "string" &&
    args.text.trim() && !args.text.includes("\0") && Buffer.byteLength(args.text) <= 4096) return { server, name, text: args.text };
}

// Internal bridge for verified leads. The adapter chooses the server and outstanding
// request. No caller-supplied destination, run or role. A tool still performs the
// normal inbox or reply transaction with its own current-address checks.
export function claudeCalls(cwd: string, who: Caller, server = "routr", clock = Date.now) {
  if (who.role !== "lead" || who.harness !== "claude" || !/^[a-z][a-z0-9-]{0,63}$/.test(server)) throw new TeamError("unavailable");
  const project = projectStore(cwd, clock), prefix = "mcp__" + server + "__";
  return {
    approve(input: unknown, request: string) {
      try {
        const event = fields(input);
        if (!identifier(request) || event.hook_event_name !== "PreToolUse" || direct(cwd, input)?.session !== who.session ||
          typeof event.tool_name !== "string" || !event.tool_name.startsWith(prefix)) return;
        const call = operation(server, event.tool_name.slice(prefix.length), event.tool_input);
        if (!call) return;
        return project.edit((s, now) => {
          const me = current(s.members, who, now);
          if (!inbox(s, me, "open").some((m) => m.request && m.message_id === request)) return;
          return issue(s.permits ??= [], me, request, call, now);
        });
      } catch { return; }
    },
    take(name: unknown, input: unknown) {
      try {
        const { callId, ...args } = fields(input), call = operation(server, name, args);
        if (!identifier(callId) || !call || Array.isArray(input)) return;
        return project.edit((s, now) => {
          const me = current(s.members, who, now);
          const request = consume(s.permits ?? [], me, callId, call);
          if (!request) return;
          const item = inbox(s, me, "open").find((m) => m.request && m.message_id === request);
          if (!item || call.name !== "inbox" && !item.read) return;
          return { request, args: call.text === null ? {} : { text: call.text } };
        });
      } catch { return; }
    },
  };
}
