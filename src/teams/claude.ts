// An adapter supplies a verified live instance. A session id in a hook identifies
// the intended conversation, never a permission for a later tool call.
import { directSession } from "./session-event.ts";
import { fields } from "../platform/fields.ts";
import { realPath } from "../platform/state-files.ts";
import { directHarness, holderRecord } from "../workers/backends/headless-state.ts";
import { recordStore } from "../workers/worker-record.ts";
import { approveRequest, invokeRequest, spend } from "./requests.ts";
import { issue, validAt } from "./permits.ts";
import { checkAddress } from "./run.ts";
import { receive, submit, validBody, validKey, type Message } from "./mail.ts";
import { current, exact, identifier, join, sameSession, type Caller, type Member } from "./participants.ts";
import { projectStore, retryBusy, TeamError } from "./store.ts";

export function direct(cwd: string, input: unknown) {
  const session = directSession(cwd, input);
  if (session) return { harness: "claude", session };
}

// No run or role on the command line. Only a preallocated worker can enter here.
// A missing, late or ambiguous event cannot fall back to registering a lead.
export async function workerStart(cwd: string, input: unknown, instance: string, parent?: number, clock = Date.now) {
  try {
    const event = fields(input);
    if (event.hook_event_name !== "SessionStart" || event.source !== "startup") return;
    const origin = direct(cwd, input);
    if (!origin) return;
    const project = projectStore(cwd, clock, "claude");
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
  const project = projectStore(cwd, clock, "claude"), prefix = "mcp__" + server + "__";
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
