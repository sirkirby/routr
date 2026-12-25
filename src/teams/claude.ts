// An adapter supplies a verified live instance. A session id in a hook identifies
// the intended conversation, never a permission for a later tool call.
import { isAbsolute } from "node:path";
import { fields } from "../platform/fields.ts";
import { realPath } from "../platform/state-files.ts";
import { directHarness, holderRecord } from "../workers/backends/headless-state.ts";
import { recordStore } from "../workers/worker-record.ts";
import { approveRequest, invokeRequest, spend } from "./requests.ts";
import { issue, validAt } from "./permits.ts";
import { checkAddress } from "./run.ts";
import { inbox, receive, releaseWake, wakeRequest, submit, validBody, validKey, type Message } from "./mail.ts";
import { active, current, exact, identifier, join, newId, projectLeads, sameSession, type Caller, type Member } from "./participants.ts";
import { projectStore, retryBusy, TeamError } from "./store.ts";

const subordinate = ["agent_id", "agent_type", "parent_thread_id", "forked_from_id", "parent_session_id", "team_name"];
export function direct(cwd: string, input: unknown) {
  const e = fields(input);
  if (!isAbsolute(cwd) || typeof e.cwd !== "string" || !isAbsolute(e.cwd) ||
    typeof e.session_id !== "string" || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(e.session_id) ||
    subordinate.some((k) => k in e) || realPath(cwd) !== realPath(e.cwd)) return;
  return { harness: "claude", session: e.session_id };
}

// An integration must first identify an independently started instance and
// its project outside the event. Never use this as a fallback for workerStart.
export async function leadStart(cwd: string, input: unknown, verified: { caller: Caller; project: string; previous?: string }, clock = Date.now) {
  try {
    const event = fields(input), who = { ...verified.caller }, previous = verified.previous;
    // Only the integration can attest to succession. An event cannot
    // promote a fork, a fresh launch or an unknown session to a resume.
    const resume = previous !== undefined;
    if (event.hook_event_name !== "SessionStart" || event.source !== (resume ? "resume" : "startup") ||
      who.role !== "lead" || who.harness !== "claude") return;
    const origin = direct(cwd, input);
    if (!origin || origin.session !== who.session) return;
    const project = projectStore(cwd, clock);
    if (project.project !== verified.project) return;
    return await retryBusy(() => project.edit((s, now, archived) => {
      const result = join(s.members, who, now, previous, archived);
      if (result.state !== "joined") return;
      const me = current(s.members, who, now);
      return { participant: me.id, ...projectLeads(s.members, me, now) };
    }));
  } catch { return; }
}

// No run or role on the command line. Only a preallocated worker can enter here.
// A missing, late or ambiguous event cannot fall back to registering a lead.
export async function workerStart(cwd: string, input: unknown, instance: string, parent?: number, clock = Date.now) {
  try {
    const event = fields(input);
    if (event.hook_event_name !== "SessionStart" || event.source !== "startup") return;
    const origin = direct(cwd, input);
    if (!origin) return;
    const project = projectStore(cwd, clock);
    return await retryBusy(() => project.edit((s, now, archived) => {
      const member = s.members.find((m) => sameSession(m, origin)), w = member?.worker;
      // A timeout may precede the only startup hook. Keep the instance
      // pending until the owner reconciles the original launch.
      if (!w || member.status !== "open" || !["reserved", "uncertain", "accepted"].includes(w.launch)) return;
      const matching = recordStore(project.root).tryRead(w.name, (dir, record) => {
        if (!holderRecord(record) || record.id !== w.run || record.kind !== origin.harness ||
          realPath(record.cwd) !== realPath(cwd)) return false;
        if (parent === undefined) return true;
        if (parent !== process.ppid) return false;
        // The child can start before its holder publishes the PID. Retry
        // the whole observation outside both guards, with the normal bound.
        if (!directHarness(dir, parent, origin.session, true)) throw new TeamError("busy");
        return true;
      });
      if (matching === null) throw new TeamError("busy");
      if (!matching) return;
      return join(s.members, { ...origin, role: "worker", run: w.run, instance }, now, undefined, archived).state;
    }), "mail");
  } catch { return; } // a lifecycle hook must never stop the harness
}

const serverName = (s: string) => typeof s === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(s);
export function directTool(cwd: string, input: unknown, who: Pick<Caller, "session">, prefix: string) {
  const event = fields(input);
  if (event.hook_event_name !== "PreToolUse" || direct(cwd, input)?.session !== who.session ||
    typeof event.tool_name !== "string" || !event.tool_name.startsWith(prefix)) return;
  return { name: event.tool_name.slice(prefix.length), input: event.tool_input };
}
function operation(server: string, name: unknown, input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return;
  const args = fields(input);
  if (name === "inbox" && exact(args, [])) return { server, name, text: null };
  if ((name === "answer" || name === "continue") && exact(args, ["text"]) && validBody(args.text)) return { server, name, text: args.text };
}

// Internal bridge for verified leads. The adapter chooses the server and outstanding
// request. No caller-supplied destination, run or role. A tool still performs the
// normal inbox or reply transaction with its own current-address checks.
export function claudeCalls(cwd: string, caller: Caller, server = "routr", clock = Date.now) {
  const who = { ...caller };
  if (who.role !== "lead" || who.harness !== "claude" || !serverName(server)) throw new TeamError("unavailable");
  const project = projectStore(cwd, clock), prefix = "mcp__" + server + "__";
  return {
    // Call at the point of handoff. The adapter owns the bounded listener,
    // permission state and turn lifetime. Polling must not renew presence.
    async signalWake(input: unknown, ready: () => boolean, handoff: (request: string) => "attempted" | "suppressed") {
      try {
        const event = fields(input);
        if (event.hook_event_name !== "Stop" || direct(cwd, input)?.session !== who.session ||
          "stop_hook_active" in event && event.stop_hook_active !== false) return;
        // Preview without marking. Losing the listener or the guard cannot
        // strand a request. Only claim that same request for the same instance
        // if no wait, cancellation or other listener got there first.
        if (typeof handoff !== "function" || ready() !== true) return;
        const id = project.edit((s, now) => wakeRequest(s, active(s.members, who, now)));
        if (!id || ready() !== true) return;
        const claim = { id, attempt: newId() };
        const saved = project.edit((s, now) => {
          const me = active(s.members, who, now);
          if (ready() === true) return wakeRequest(s, me, claim);
        });
        if (!saved) return;
        // Never hold the project guard across a signal. Only a definite
        // refusal before output restores eligibility. A throw, crash or
        // ambiguous result leaves the unread request in the explicit inbox.
        // The adapter can bind the next call to this request privately.
        // Only the fixed reminder belongs in the signal.
        const result = handoff(id);
        if (result === "attempted") return id;
        if (result === "suppressed") await retryBusy(() =>
          project.edit((s, now) => releaseWake(s, active(s.members, who, now), claim)));
      } catch { return; }
    },
    async approve(input: unknown, request: string) {
      try {
        const tool = directTool(cwd, input, who, prefix);
        if (!tool || !identifier(request)) return;
        const call = operation(server, tool.name, tool.input);
        if (!call) return;
        return await retryBusy(() => project.edit((s, now) => {
          const me = current(s.members, who, now);
          if (!inbox(s, me, "open").some((m) => m.request && m.message_id === request)) return;
          return issue(s.permits ??= [], me, request, call, now);
        }));
      } catch { return; }
    },
    async take(name: unknown, input: unknown) {
      try {
        const { callId, ...args } = fields(input), call = operation(server, name, args);
        if (!identifier(callId) || !call || Array.isArray(input)) return;
        const permit = await spend(project, (s, now) => active(s.members, who, now), callId, call);
        if (!permit) return;
        return await retryBusy(() => project.edit((s, now) => {
          if (!validAt(permit, now)) return;
          const me = current(s.members, who, now), request = permit.request;
          const item = inbox(s, me, "open").find((m) => m.request && m.message_id === request);
          if (!item || call.name !== "inbox" && !item.read) return;
          return { request, args: call.text === null ? {} : { text: call.text } };
        }));
      } catch { return; }
    },
  };
}

// Peer notes need an active owner grant. A reply lookup retrieves
// the answer to their own question. Answering the owner's question uses
// the common selected-message checks with a distinct worker tool name.
function workerMail(name: unknown) {
  if (name === "answer") return "reply";
  if (name === "roster" || name === "peer_note" || name === "inbox" || name === "requests" || name === "read" || name === "ack") return name;
}
function workerOperation(server: string, name: unknown, value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const args = fields(value);
  if (name === "question" && exact(args, ["key", "text"]) && validKey(args.key) && validBody(args.text))
    return { name, server, key: args.key, text: args.text } as const;
  if (name === "reply" && exact(args, ["question"]) && identifier(args.question))
    return { name, server, question: args.question, text: null } as const;
}
export function claudeWorkerCalls(cwd: string, caller: Caller, server = "routr", clock = Date.now,
  verify?: (me: Member) => boolean, signal?: AbortSignal) {
  const who = { ...caller };
  if (who.role !== "worker" || who.harness !== "claude" || !serverName(server)) throw new TeamError("unavailable");
  const project = projectStore(cwd, clock), prefix = "mcp__" + server + "__";
  function checked(members: Member[], now: number) {
    const me = current(members, who, now);
    if (!me.worker || verify && !verify(me)) throw new TeamError("unavailable");
    checkAddress(project, me);
    return { me, owner: me.worker.owner };
  }
  return {
    async approve(input: unknown) {
      try {
        const tool = directTool(cwd, input, who, prefix);
        if (!tool) return;
        const mail = workerMail(tool.name);
        if (mail) return await retryBusy(() => project.edit((s, now) => {
          const { me } = checked(s.members, now);
          return approveRequest(s, me, now, mail, tool.input, server);
        }), "mail", undefined, signal);
        const call = workerOperation(server, tool.name, tool.input);
        if (!call) return;
        return await retryBusy(() => project.edit((s, now) => {
          const { me, owner } = checked(s.members, now);
          const subject = call.name === "question" ? owner : call.question;
          if (call.name === "reply" && !answerFor(s.messages, me, owner, subject)) return;
          return issue(s.permits ??= [], me, subject, call, now);
        }), "mail", undefined, signal);
      } catch { return; }
    },
    async invoke(name: unknown, input: unknown) {
      try {
        const mail = workerMail(name);
        // checked verifies the actual worker run inside both transactions.
        if (mail) return await invokeRequest(project, (s, now) => checked(s.members, now).me,
          async () => true, mail, input, { server, signal });
        const { callId, ...args } = fields(input), call = workerOperation(server, name, args);
        if (!identifier(callId) || !call || Array.isArray(input)) return;
        const permit = await spend(project, (s, now) => checked(s.members, now).me, callId, call, signal);
        if (!permit) return;
        return await retryBusy(() => project.edit((s, now) => {
          if (!validAt(permit, now)) return;
          const subject = permit.request;
          const { me, owner } = checked(s.members, now);
          if (call.name === "question") {
            if (subject !== owner) return;
            const saved = submit(s, me, now, { key: call.key, text: call.text, request: true, to: owner }, (m) => checkAddress(project, m));
            return { question: saved.message_id };
          }
          if (subject !== call.question) return;
          const answer = answerFor(s.messages, me, owner, subject);
          if (!answer) return;
          const letter = receive(s, me, answer.id, "read");
          if ("text" in letter) return { question: subject, sender: owner, text: letter.text };
        }), "mail", undefined, signal);
      } catch { return; }
    },
  };
}
function answerFor(messages: Message[], me: Member, owner: string, question: string) {
  return messages.find((m) => m.reply_to === question && m.sender === owner && m.to === me.id && m.text);
}
