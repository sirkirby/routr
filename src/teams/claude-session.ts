// The hook and stdio server are independent children of the same Claude
// process. Core must corroborate both. Only the server holds the live instance.
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { fields } from "../platform/fields.ts";
import { client, getTerminal, statusWord } from "../platform/hc.ts";
import { realPath } from "../platform/state-files.ts";
import { envOn } from "../platform/worker-env.ts";
import { WORKER_LABEL } from "../workers/worker-record.ts";
import { direct, directTool } from "./claude.ts";
import { active, end, join, newId, projectLeads, sameSession, type Caller } from "./participants.ts";
import { startLimit, validStart } from "./participation.ts";
import { approveRequest, invokeRequest } from "./requests.ts";
import { projectStore, retryBusy, type State } from "./store.ts";

// Changing the choice and closing the associated addresses share the
// publication guard with delivery. A repeat enable preserves open sessions.
export function participate(cwd: string, enable: boolean, clock = Date.now) {
  projectStore(cwd, clock).edit((s) => {
    if (enable === true) s.participation ??= { generation: newId(), starts: [], ends: [] };
    else if (enable === false) {
      for (const m of s.members) if (m.route) end(s.members, m);
      delete s.participation;
    }
  });
}

async function foreground(address: string, cwd: string, parent: number, run: typeof client) {
  const reply = await getTerminal(address, run, 1500);
  if (!reply.ok) return false;
  const t = fields(reply.data), fg = fields(t.foreground), args = fg.argv, status = statusWord(t);
  if (t.labels !== undefined && (!t.labels || typeof t.labels !== "object" || Array.isArray(t.labels) ||
    Object.hasOwn(t.labels, WORKER_LABEL))) return false;
  return t.address === address && t.parent === null && t.state === "live" &&
    (status === "idle" || status === "working" || status === "done") &&
    fg.name === "claude" && fg.pid === parent && typeof fg.cwd === "string" && isAbsolute(fg.cwd) &&
    realPath(fg.cwd) === cwd && Array.isArray(args) && args.length > 0 &&
    args.every(a => typeof a === "string" && a !== "-p" && !/^--(print|input-format|output-format)(=|$)/.test(a));
}

export async function claudeSession(cwd: string, { env = process.env, run = client, clock = Date.now } = {}) {
  const parent = process.ppid, session = env.CLAUDE_CODE_SESSION_ID, address = env.HC_TERMINAL_ID;
  const socket = env.HC_TERMINAL_SOCKET;
  const independent = () => env.CLAUDE_CODE_ENTRYPOINT === "cli" && envOn(env, "ROUTR_WORKER") !== "1" &&
    !envOn(env, "CLAUDE_CODE_CHILD_SESSION");
  if (!isAbsolute(cwd) || !session || !address || !/^t[a-z0-9]{1,127}$/.test(address) || !socket ||
    parent <= 1 || !independent()) return;
  const project = projectStore(cwd, clock), { path } = project;
  const generation = await retryBusy(() => project.edit(s => s.participation?.generation), 8);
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
          return await retryBusy(() => project.edit((s, now) => {
            const choice = chosen(s);
            if (!choice) return;
            choice.starts = choice.starts.filter(start => start.route !== route);
            const me = s.members.find(m => m.route === route && sameSession(m, origin));
            if (me) end(s.members, me);
            else {
              // End can arrive before the startup hook, even before it
              // checks the terminal. Keep these apart from verified starts.
              choice.ends = choice.ends.filter(e => e.route !== route);
              // At saturation reject new starts until the next end expires.
              // Evict only the earliest expiry, covered by that refusal.
              if (choice.ends.length === startLimit) choice.ends.sort((a, b) => a.issued - b.issued).shift();
              choice.ends.push({ route, issued: now });
            }
          }), 8);
        }
        if (event.hook_event_name === "SessionStart" && event.source === "startup") {
          const start = { route, issued: clock() };
          return await retryBusy(() => project.edit((s, now) => {
            const choice = chosen(s);
            if (!choice || !validStart(start, now) || choice.starts.length >= startLimit || choice.ends.length === startLimit ||
              choice.ends.some(e => e.route === route) || choice.starts.some(e => e.route === route) ||
              s.members.some(m => sameSession(m, origin))) return;
            choice.starts.push(start);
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
        const who: Caller = { ...origin, role: "lead", instance: newId() };
        // A stdio server may start before the hook. Only wait for an
        // outstanding startup on this route. Never poll the terminal.
        if (signal) {
          const until = performance.now() + 4000;
          for (let delay = 10; ; delay = Math.min(200, delay * 2)) {
            if (signal.aborted || performance.now() >= until) return;
            const state = await retryBusy(() => project.edit(s => {
              const choice = chosen(s);
              if (!choice || choice.ends.some(e => e.route === route) || s.members.some(m => sameSession(m, origin))) return "closed";
              return choice.starts.some(a => a.route === route) ? "ready" : "pending";
            }));
            if (state === "closed") return;
            if (state === "ready") break;
            await new Promise<void>(resolve => setTimeout(resolve, delay));
          }
        }
        if (signal?.aborted) return;
        const joined = await retryBusy(() => project.edit((s, now, archived) => {
          const choice = chosen(s);
          if (signal?.aborted || !choice?.starts.some(a => a.route === route) || s.members.some(m => sameSession(m, origin))) return;
          const result = join(s.members, who, now, undefined, archived);
          if (result.state !== "joined") return;
          choice.starts = choice.starts.filter(a => a.route !== route);
          const me = active(s.members, who, now);
          me.route = route;
          return { participant: me.id, ...projectLeads(s.members, me, now) };
        }), 4, live);
        if (!joined) return;
        let closed = false;
        function member(s: State, now: number) {
          if (closed || signal?.aborted || !chosen(s)) return;
          const me = active(s.members, who, now);
          if (me.route === route) return me;
        }
        return {
          joined,
          // Losing the pipe invalidates its calls. Only SessionEnd or a
          // change of project choice retires the logical address.
          disconnect() { closed = true; },
          async available() {
            try {
              return !closed && await retryBusy(() => project.edit((s, now) => !!member(s, now)), 4, live);
            } catch { return false; }
          },
          async invoke(name: unknown, input: unknown) {
            try {
              if (closed) return;
              return await invokeRequest(project, member, live, name, input);
            } catch { return; }
          },
        };
      } catch { return; }
    },
  };
}
