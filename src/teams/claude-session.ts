// The hook and stdio server are independent children of the same Claude
// process. Core must corroborate both. Only the server holds the live instance.
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fields } from "../platform/fields.ts";
import { client, getTerminal, statusWord } from "../platform/hc.ts";
import { realPath } from "../platform/state-files.ts";
import { envOn } from "../platform/worker-env.ts";
import { WORKER_LABEL } from "../workers/worker-record.ts";
import { direct, directTool } from "./claude.ts";
import { active, end, endRoute, join, newId, projectLeads, reconnect, retiredSession, sameSession, type Caller } from "./participants.ts";
import { startLimit, validStart } from "./participation.ts";
import { approveRequest, invokeRequest } from "./requests.ts";
import { projectStore, retryBusy, TeamError, type State } from "./store.ts";

// Changing the choice and closing the associated addresses share the
// publication guard with delivery. A repeat enable preserves open sessions.
export function participate(cwd: string, enable: boolean, clock = Date.now) {
  projectStore(cwd, clock).edit((s) => {
    if (enable === true) s.participation ??= { generation: newId(), starts: [] };
    else if (enable === false) {
      for (const m of s.members) if (m.route) end(s.members, m);
      delete s.participation;
    }
  });
}

async function foreground(address: string, cwd: string, parent: number, run: typeof client, timeout = 1500) {
  const reply = await getTerminal(address, run, timeout);
  if (!reply.ok) return false;
  const t = fields(reply.data), fg = fields(t.foreground), args = fg.argv, status = statusWord(t);
  if (t.labels !== undefined && (!t.labels || typeof t.labels !== "object" || Array.isArray(t.labels) ||
    Object.hasOwn(t.labels, WORKER_LABEL))) return false;
  return t.address === address && t.parent === null && t.state === "live" &&
    (status === "idle" || status === "working" || status === "done") &&
    typeof fg.name === "string" && /^claude(?:\.exe)?$/i.test(fg.name) && fg.pid === parent && typeof fg.cwd === "string" && isAbsolute(fg.cwd) &&
    realPath(fg.cwd) === cwd && Array.isArray(args) && args.length > 0 &&
    args.every(a => typeof a === "string" && a !== "-p" && !/^--(print|input-format|output-format)(=|$)/.test(a));
}

export async function claudeSession(cwd: string, { env = process.env, run = client, clock = Date.now } = {}, opening?: AbortSignal) {
  const deadline = performance.now() + 4000;
  const parent = process.ppid, session = env.CLAUDE_CODE_SESSION_ID, address = env.HC_TERMINAL_ID;
  const socket = env.HC_TERMINAL_SOCKET;
  const independent = () => env.CLAUDE_CODE_ENTRYPOINT === "cli" && envOn(env, "ROUTR_WORKER") !== "1";
  // Claude marks direct hooks as children too. Check that marker on the
  // server only. The hook must instead pass the direct event checks.
  const server = () => !envOn(env, "CLAUDE_CODE_CHILD_SESSION");
  if (!isAbsolute(cwd) || !session || !address || !/^t[a-z0-9]{1,127}$/.test(address) || !socket ||
    parent <= 1 || !independent()) return;
  const project = projectStore(cwd, clock), { path } = project;
  const generation = await retryBusy(() => project.edit(s => s.participation?.generation), opening ? { until: deadline, signal: opening } : 8);
  if (!generation) return;
  const origin = { harness: "claude", session };
  const route = createHash("sha256").update(JSON.stringify([project.project, generation, path, session, socket, address, parent])).digest("hex");
  const bound = () => process.ppid === parent && env.CLAUDE_CODE_SESSION_ID === session && env.HC_TERMINAL_ID === address &&
    env.HC_TERMINAL_SOCKET === socket && independent();
  const chosen = (s: State) => bound() && s.participation?.generation === generation ? s.participation : undefined;
  const live = async () => bound() && await foreground(address, path, parent, run) && bound();

  return {
    async hook(input: unknown) {
      try {
        const event = fields(input);
        if (!bound() || direct(path, input)?.session !== session) return;
        if (event.hook_event_name === "SessionEnd") {
          // Core can already have lost the foreground. Closing grants nothing.
          return await retryBusy(() => project.edit((s, _now, archived) => {
            const choice = chosen(s);
            if (!choice) return;
            choice.starts = choice.starts.filter(start => start.route !== route);
            endRoute(s.members, origin, route, archived);
          }), 8);
        }
        if (event.hook_event_name === "SessionStart" && event.source === "startup") {
          const start = { route, issued: clock() };
          return await retryBusy(() => project.edit((s, now, archived) => {
            const choice = chosen(s);
            if (!choice || !validStart(start, now) || choice.starts.length >= startLimit ||
              choice.starts.some(e => e.route === route) ||
              s.members.some(m => sameSession(m, origin)) || retiredSession(origin, archived)) return;
            choice.starts.push(start);
            return "startup" as const;
          }), 4, live);
        }
        const tool = directTool(path, input, origin, "mcp__routr__");
        if (!tool) return;
        return await retryBusy(() => project.edit((s, now) => {
          if (!chosen(s)) return;
          const me = s.members.find(m => m.route === route && sameSession(m, origin));
          if (!me || me.status !== "open" || me.seen > now) return;
          return approveRequest(s, me, now, tool.name, tool.input);
        }), 4, live);
      } catch { return; }
    },

    async connect(signal?: AbortSignal) {
      try {
        if (!server()) return;
        const who: Caller = { ...origin, role: "lead", instance: newId() };
        // A stdio server may start before the hook. Only wait for an
        // outstanding startup on this route. Never poll the terminal.
        const until = opening ? deadline : performance.now() + 4000;
        if (signal) {
          for (let delay = 10; ; delay = Math.min(200, delay * 2)) {
            if (signal.aborted || performance.now() >= until) return;
            try {
              const state = project.edit(s => {
                const choice = chosen(s);
                if (!choice) return "closed";
                const prior = s.members.find(m => sameSession(m, origin));
                if (prior) return prior.status === "detached" && prior.route === route ? "ready" : "closed";
                return choice.starts.some(a => a.route === route) ? "ready" : "pending";
              });
              if (state === "closed") return;
              if (state === "ready") break;
            } catch (error) {
              if (!(error instanceof TeamError) || error.message !== "busy") throw error;
            }
            await sleep(Math.min(delay, until - performance.now()), undefined, { signal });
          }
        }
        const connected = async () => !signal?.aborted && await live();
        if (signal?.aborted) return;
        const verifyJoin = async () => {
          const remaining = Math.floor(until - performance.now());
          return !signal?.aborted && remaining > 0 && bound() &&
            await foreground(address, path, parent, run, Math.min(remaining, 1500)) && performance.now() < until;
        };
        const joined = await retryBusy(() => project.edit((s, now, archived) => {
          const choice = chosen(s);
          if (signal?.aborted || !server() || !choice) return;
          const prior = s.members.find(m => sameSession(m, origin));
          if (prior) {
            if (!reconnect(prior, route, who, now, archived)) return;
          } else {
            if (!choice.starts.some(a => a.route === route)) return;
            const result = join(s.members, who, now, undefined, archived);
            if (result.state !== "joined") return;
          }
          choice.starts = choice.starts.filter(a => a.route !== route);
          const me = active(s.members, who, now);
          me.route = route;
          return { participant: me.id, ...projectLeads(s.members, me, now) };
        }), signal ? { until, signal } : 4, verifyJoin);
        if (!joined) return;
        let closed = false;
        function member(s: State, now: number) {
          if (closed || signal?.aborted || !server() || !chosen(s)) return;
          const me = active(s.members, who, now);
          if (me.route === route) return me;
        }
        return {
          joined,
          async available() {
            try {
              return !closed && await retryBusy(() => project.edit((s, now) => !!member(s, now)), 4, connected);
            } catch { return false; }
          },
          async disconnect() {
            if (closed) return;
            closed = true;
            try {
              await retryBusy(() => project.edit((s, now) => {
                if (!chosen(s)) return;
                const me = active(s.members, who, now);
                if (me.route === route) me.status = "detached";
              }), 8);
            } catch { /* Already retired, or no safe snapshot to update. */ }
          },
          async invoke(name: unknown, input: unknown) {
            try {
              if (closed) return;
              return await invokeRequest(project, member, connected, name, input, {
                signal,
                start: async (args, current) => (await import("./start-worker.ts")).startWorker(path, who, args, current),
              });
            } catch { return; }
          },
        };
      } catch { return; }
    },
  };
}
