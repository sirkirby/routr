// Codex sessions in different folders can share a server. A call names its session but no
// folder, so only a hook or a command in the project can establish membership.
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { fields } from "../platform/fields.ts";
import { childSession, directSession, teamGuidance, sessionId } from "./session-event.ts";
import { envOn } from "../platform/worker-env.ts";
import type { Endpoints, Options } from "./leads.ts";
import { continuation, turnEnd } from "./wake.ts";
import { hookRan } from "./codex-trust.ts";
import { noticed, promptNotice } from "./mail.ts";
import { bind, ClockBehind, endRoute, findOrMake, leadActivity, newId, projectLeads, sessionMember } from "./participants.ts";
import { invokeTool } from "./operations.ts";
import { projectStore, retryBusy } from "./store.ts";

const hash = (...parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const harness = "codex";
const context = (hookEventName: string, additionalContext: string) => ({ hookSpecificOutput: { hookEventName, additionalContext } });

function directThread(cwd: string, event: Record<string, unknown>) {
  const session = directSession(cwd, event)?.toLowerCase();
  if (session && (!("thread_id" in event) || sessionId(event.thread_id) && event.thread_id.toLowerCase() === session)) return session;
}

export function codexSession(cwd: string, { env = process.env, clock = Date.now, deadline }: Options = {}) {
  const worker = () => envOn(env, "ROUTR_WORKER") === "1";
  if (worker() || !isAbsolute(cwd)) return;
  const project = projectStore(cwd, clock, deadline);
  return {
    async available() {
      try { return project.read(() => !worker()); }
      catch { return false; }
    },
    async hook(input: unknown, deliver?: (result: object) => Promise<void>) {
      try {
        const event = fields(input), name = event.hook_event_name, session = directThread(project.path, event);
        if (!session || !(name === "UserPromptSubmit" || name === "SessionEnd" ||
          name === "SessionStart" && (event.source === "startup" || event.source === "resume"))) return;
        const who = { harness, session }, route = hash(project.project, session);
        const result = await retryBusy(() => project.edit((s, now, archived) => {
          if (worker()) return;
          hookRan(name);
          if (name === "SessionEnd") return endRoute(s.members, who, route, archived);
          if (name === "SessionStart") {
            const me = findOrMake(s, who, now, { env, source: name });
            if (!me) return;
            if (me.route !== route || !me.instance) bind(me, route, newId());
            const { leads, roster_key } = projectLeads(s.members, me, now);
            return { participant: me.id, route, instance: me.instance, roster_key, mail: [], output: context(name, leads.length + " other leads listed. " + teamGuidance) };
          }
          const notice = promptNotice(s, who, now, { env, route });
          return notice && { ...notice, output: context(name, notice.text) };
        }), "mail", undefined, undefined, deadline);
        if (!result) return;
        await deliver?.(result.output);
        // A short write or closed hook stream must leave the signal pending.
        // Messages arriving during the write still need their own signal.
        await retryBusy(() => project.edit((s, now) => {
          if (!worker()) noticed(s, now, result);
        }), "mail", undefined, undefined, deadline);
        return result.output;
      } catch { return; }
    },

    async invoke(name: unknown, input: unknown, metadata: unknown, signal?: AbortSignal) {
      try {
        const turn = fields(fields(metadata)["x-codex-turn-metadata"]);
        if (!sessionId(turn.session_id) || !sessionId(turn.thread_id) || childSession(turn)) return;
        const session = turn.session_id.toLowerCase();
        if (turn.thread_id.toLowerCase() !== session) return;
        const who = { harness, session };
        return await invokeTool(project, (s, now) => {
          const me = sessionMember(s.members, who);
          if (me?.status !== "open" || worker() || signal?.aborted) return;
          // Acting now would move the lead's last-seen time back.
          if (me.seen > now) throw new ClockBehind();
          leadActivity(me, now, who, { env, source: "tool" });
          return me;
        }, async () => !worker() && !signal?.aborted, name, input, signal, { shared: true, env });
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
    const resume = turnEnd(cwd, { harness, session }, input.stop_hook_active, options?.clock, options?.env ?? process.env);
    if (resume !== undefined) hookRan("Stop");
    if (resume) await deliver(continuation);
  },
  async server(cwd, options) {
    const session = codexSession(cwd, options);
    return session && { connect: async () => session };
  },
};
