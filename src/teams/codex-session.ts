// A shared Codex process can serve several threads. MCP needs a matching
// startup in this checkout, and each call the hook event of its own session
// and turn. No terminal or worker authority follows it.
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { fields } from "../platform/fields.ts";
import { childSession, directSession, teamGuidance, sessionId } from "./session-event.ts";
import { envOn } from "../platform/worker-env.ts";
import type { Endpoints } from "./leads.ts";
import { continuation, turnEnd } from "./wake.ts";
import { rememberHookReview } from "./codex-trust.ts";
import { noticed, promptNotice } from "./mail.ts";
import { bind, endRoute, findOrMake, newId, projectLeads, sameSession } from "./participants.ts";
import { chosen } from "./participation.ts";
import { approveRequest, invokeRequest } from "./requests.ts";
import { projectStore, retryBusy, type State } from "./store.ts";

const hash = (...parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const token = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_.:-]{1,256}$/.test(value);
const harness = "codex", server = "routr";
const prefix = "mcp__" + server + "__";
const context = (hookEventName: string, additionalContext: string) => ({ hookSpecificOutput: { hookEventName, additionalContext } });

function directThread(cwd: string, event: Record<string, unknown>) {
  const session = directSession(cwd, event)?.toLowerCase();
  if (session && (!("thread_id" in event) || sessionId(event.thread_id) && event.thread_id.toLowerCase() === session)) return session;
}

// Match the trusted PreToolUse event to one MCP call without inserting a
// permission into model arguments or the session history. Metadata alone
// cannot issue a permit. The normal permit check also binds tool and inputs.
export function codexSession(cwd: string, { env = process.env, clock = Date.now } = {}) {
  const worker = () => envOn(env, "ROUTR_WORKER") === "1";
  if (worker() || !isAbsolute(cwd)) return;
  const project = projectStore(cwd, clock, harness);
  // Resolve the call without touching the mailbox. The first transaction
  // must spend or discard it, even if the mailbox is busy. The permit proof
  // still binds the exact member and current installation generation.
  function correlation(session: string, turn: unknown, call: unknown) {
    if (token(turn) && token(call)) return hash(harness, project.project, project.checkout, session, turn, call).slice(0, 32);
  }
  function binding(s: State, session: string) {
    const generation = chosen(s, harness)?.generation;
    if (!generation || worker()) return;
    const route = hash(harness, generation, project.project, project.checkout, session);
    const who = { harness, session };
    return { route, who };
  }
  return {
    async available() {
      try { return await retryBusy(() => project.edit(s => !!chosen(s, harness) && !worker()), "mail"); }
      catch { return false; }
    },
    async hook(input: unknown, deliver?: (result: object) => Promise<void>) {
      try {
        const event = fields(input), name = event.hook_event_name, session = directThread(project.path, event);
        if (!session) return;
        if (name === "PreToolUse" && (typeof event.tool_name !== "string" || !event.tool_name.startsWith(prefix))) return;
        const result = await retryBusy(() => project.edit((s, now, archived) => {
          const bound = binding(s, session);
          if (!bound) return;
          const { route, who } = bound;
          if (name === "UserPromptSubmit" || name === "PreToolUse" || name === "SessionEnd" ||
            name === "SessionStart" && (event.source === "startup" || event.source === "resume")) rememberHookReview("allowed");
          if (name === "SessionEnd") return endRoute(s.members, who, route, archived);
          if (name === "SessionStart") {
            if (event.source !== "startup" && event.source !== "resume") return;
            const me = findOrMake(s, who, now);
            if (!me) return;
            if (me.route !== route || !me.instance) bind(me, route, newId());
            const { leads, roster_key } = projectLeads(s.members, me, now);
            return { participant: me.id, route, instance: me.instance, roster_key, mail: [], output: context(name, leads.length + " other leads listed. " + teamGuidance) };
          }
          if (name === "UserPromptSubmit") {
            const notice = promptNotice(s, who, now);
            return notice && { ...notice, output: context(name, notice.text) };
          }
          const me = s.members.find(m => m.route === route && m.harness === harness && sameSession(m, who));
          if (!me || me.status !== "open" || me.seen > now) return;
          if (name === "PreToolUse" && typeof event.tool_name === "string") {
            const key = correlation(session, event.turn_id, event.tool_use_id);
            if (key) approveRequest(s, me, now, event.tool_name.slice(prefix.length), event.tool_input, server, key);
          }
        }), "mail");
        if (!result) return;
        await deliver?.(result.output);
        // A short write or closed hook stream must leave the signal pending.
        // Messages arriving during the write still need their own signal.
        await retryBusy(() => project.edit((s, now) => {
          if (binding(s, session)) noticed(s, now, result);
        }), "mail");
        return result.output;
      } catch { return; }
    },

    async invoke(name: unknown, input: unknown, metadata: unknown, signal?: AbortSignal) {
      try {
        const meta = fields(metadata), turn = fields(meta["x-codex-turn-metadata"]);
        if (!sessionId(turn.session_id) || !sessionId(turn.thread_id) || childSession(turn) ||
          !input || typeof input !== "object" || Array.isArray(input) || "callId" in input) return;
        const session = turn.session_id.toLowerCase();
        if (turn.thread_id.toLowerCase() !== session) return;
        const callId = correlation(session, turn.turn_id, meta.callId);
        if (!callId) return;
        // A resume can reuse the route and address. Never carry a spent
        // approval across a SessionEnd between the two guarded edits.
        let instance: string | undefined;
        return await invokeRequest(project, (s, now) => {
          const bound = binding(s, session);
          if (!bound) return;
          const me = findOrMake(s, bound.who, now, { serverRoute: bound.route });
          if (!me?.instance || me.status !== "open" || me.seen > now) return;
          instance ??= me.instance;
          if (me.instance === instance) return me;
        }, async () => !worker() && !signal?.aborted, name, { ...input, callId }, { signal, server, shared: true });
      } catch { return; }
    },
  };
}

export const endpoints: Endpoints = {
  async hook(cwd, event, deliver, options) {
    const input = fields(event);
    if (input.hook_event_name !== "Stop") return codexSession(cwd, options)?.hook(event, deliver);
    const session = directThread(cwd, input);
    if (!session || envOn(options?.env ?? process.env, "ROUTR_WORKER") === "1") return;
    const resume = turnEnd(cwd, { harness, session }, input.stop_hook_active, options?.clock);
    if (resume !== undefined) rememberHookReview("allowed");
    if (resume) await deliver(continuation);
  },
  // Nothing is held for a session here: each call brings its own proof.
  async server(cwd, options) {
    const session = codexSession(cwd, options);
    return session && { connect: async () => session };
  },
};
