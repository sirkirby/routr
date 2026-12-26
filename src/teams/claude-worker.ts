// Only a direct child of the recorded headless Claude process can use
// the reserved session. A worker marker selects this path and grants nothing.
import { setTimeout as sleep } from "node:timers/promises";
import { fields } from "../platform/fields.ts";
import { realPath } from "../platform/state-files.ts";
import { envOn } from "../platform/worker-env.ts";
import { directHarness, holderRecord } from "../workers/backends/headless-state.ts";
import { recordStore } from "../workers/worker-record.ts";
import { claudeWorkerCalls, direct, workerStart } from "./claude.ts";
import { messageKey } from "./mail.ts";
import { boundInstance, newId, sameSession, workerInstance, type Caller, type Member } from "./participants.ts";
import { projectStore, retryBusy, TeamError } from "./store.ts";

export async function workerEndpoint(cwd: string, { env = process.env, clock = Date.now } = {}) {
  const session = env.CLAUDE_CODE_SESSION_ID, parent = process.ppid;
  if (!session || parent <= 1 || envOn(env, "ROUTR_WORKER") !== "1") return;
  const origin = { session, harness: "claude" };
  const project = projectStore(cwd, clock, "claude"), store = recordStore(project.root);
  const entry = await retryBusy(() => project.edit(s => {
    const target = s.members.find(m => sameSession(m, origin));
    const w = target?.worker;
    if (!s.participation || !w || w.isolated || target?.status !== "open") return;
    const owner = s.members.find(m => m.id === w.owner && m.route);
    const detached = owner?.status === "detached";
    if (owner?.status !== "open" && !(detached && target.route && w.launch === "accepted")) return;
    return { generation: s.participation.generation, run: w.run, name: w.name, detached };
  }), "mail");
  if (!entry) return;
  const { generation, run, name } = entry;
  const instance = workerInstance(project.project, generation, run, session, parent);
  const who: Caller = { ...origin, role: "worker", run, instance };
  const primary = (me: Member, starting = false) => {
    if (me.worker?.run !== run || me.worker.name !== name || me.worker.isolated || process.ppid !== parent ||
      envOn(env, "ROUTR_WORKER") !== "1" || env.CLAUDE_CODE_SESSION_ID !== session) return false;
    const matched = store.tryRead(name, (dir, record) => holderRecord(record) && record.id === run &&
      record.kind === "claude" && realPath(record.cwd) === project.path && directHarness(dir, parent, session, starting));
    if (matched === null) throw new TeamError("busy");
    return matched === true;
  };
  return {
    async hook(input: unknown) {
      const event = fields(input);
      if (direct(cwd, input)?.session !== session) return;
      // Keep already delivered mail readable on the existing connection.
      // A detached lead cannot sponsor a new worker, route or exchange.
      if (entry.detached && !["inbox", "requests", "read", "ack", "reply"].some(name => event.tool_name === "mcp__routr__" + name)) return;
      if (event.hook_event_name === "SessionStart") {
        const result = await workerStart(cwd, input, instance, parent, clock);
        if (result === "joined" || result === "pending") return "worker" as const;
        return;
      }
      return claudeWorkerCalls(cwd, who, "routr", clock, m => !!m.route && primary(m)).approve(input);
    },
    async connect(signal?: AbortSignal) {
      // Bind grants to this server lifetime. Only discovery may attach
      // a verified child, and a late close cannot detach its replacement.
      if (entry.detached) return;
      const route = newId() + newId();
      let listed = false;
      let closed = false;
      const here = () => !closed && !signal?.aborted && !envOn(env, "CLAUDE_CODE_CHILD_SESSION");
      const calls = claudeWorkerCalls(cwd, who, "routr", clock, m => here() && m.route === route && primary(m), signal);
      return {
        role: "worker" as const,
        async available() {
          // The harness may ask for its tools before its session-start
          // hook. Wait only for that reservation, and never for a prompt.
          const until = performance.now() + 4000;
          for (let delay = 10; here() && performance.now() < until; delay = Math.min(delay * 2, 200)) {
            try {
              const ready = project.edit((s, now) => {
                const m = s.members.find(m => m.worker?.run === run);
                if (!m || m.status !== "open" || s.participation?.generation !== generation) return false;
                // Discovery can follow connect by several seconds. Only an
                // established connection may outlive the owner's connection.
                if (m.route !== route && !s.members.some(owner =>
                  owner.id === m.worker?.owner && owner.route && owner.status === "open")) return false;
                if (!m.instance) return;
                // Claude can wait for discovery before its first stream event.
                // Listing grants no access. Both approval and invocation still
                // require acceptance and the session reported by the holder.
                const pending = m.worker?.launch === "reserved";
                if (m.route && m.route !== route || !pending && m.worker?.launch !== "accepted" ||
                  !primary(boundInstance(s.members, who, now), pending)) return false;
                m.route = route;
                return true;
              });
              if (ready !== undefined || listed) { listed = true; return !!ready; }
            } catch (error) {
              if (!(error instanceof TeamError && error.message === "busy")) return false;
            }
            try { await sleep(delay, undefined, { signal }); } catch { return false; }
          }
          return false;
        },
        async disconnect() {
          closed = true;
          try {
            await retryBusy(() => project.edit(s => {
              const m = s.members.find(m => m.worker?.run === run && m.route === route);
              if (m) delete m.route;
            }), "mail");
          } catch { /* Retained holder state also bounds delivery. */ }
        },
        async invoke(tool: unknown, args: unknown) {
          if (!here()) return;
          const result = await calls.invoke(tool, args);
          if (tool === "inbox" && Array.isArray(result)) return { messages: result, key: messageKey(clock()) };
          return result;
        },
      };
    },
  };
}
