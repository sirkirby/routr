// The hook and stdio server are independent children of the same Claude
// process. Core must corroborate both. Only the server holds the live instance.
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { fields } from "../platform/fields.ts";
import { client, getTerminal, statusWord } from "../platform/hc.ts";
import { realPath } from "../platform/state-files.ts";
import { direct, directTool } from "./claude.ts";
import { active, end, join, newId, projectLeads, sameSession, type Caller } from "./participants.ts";
import { startLimit } from "./participation.ts";
import { approveRequest, invokeRequest } from "./requests.ts";
import { projectStore, retryBusy, type State } from "./store.ts";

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

async function foreground(address: string, cwd: string, parent: number, run: typeof client) {
  const reply = await getTerminal(address, run, 1500);
  if (!reply.ok) return false;
  const t = fields(reply.data), fg = fields(t.foreground), args = fg.argv, status = statusWord(t);
  return t.address === address && t.parent === null && t.state === "live" &&
    (status === "idle" || status === "working" || status === "done") &&
    fg.name === "claude" && fg.pid === parent && typeof fg.cwd === "string" && isAbsolute(fg.cwd) &&
    realPath(fg.cwd) === cwd && Array.isArray(args) && args.length > 0 &&
    args.every(a => typeof a === "string" && a !== "-p" && !/^--(print|input-format|output-format)(=|$)/.test(a));
}

export async function claudeSession(cwd: string, { env = process.env, run = client, clock = Date.now } = {}) {
  const parent = process.ppid, session = env.CLAUDE_CODE_SESSION_ID, address = env.HC_TERMINAL_ID;
  const socket = env.HC_TERMINAL_SOCKET;
  if (!isAbsolute(cwd) || !session || !address || !/^t[a-z0-9]{1,127}$/.test(address) || !socket ||
    parent <= 1 || env.CLAUDE_CODE_ENTRYPOINT !== "cli" || env.ROUTR_WORKER === "1") return;
  const path = realPath(cwd), project = projectStore(path, clock);
  const generation = await retryBusy(() => project.edit(s => s.participation?.generation));
  if (!generation) return;
  const origin = { harness: "claude", session };
  const route = createHash("sha256").update(JSON.stringify([project.project, generation, path, session, socket, address, parent])).digest("hex");
  const bound = () => process.ppid === parent && env.CLAUDE_CODE_SESSION_ID === session && env.HC_TERMINAL_ID === address &&
    env.HC_TERMINAL_SOCKET === socket && env.CLAUDE_CODE_ENTRYPOINT === "cli" && env.ROUTR_WORKER !== "1";
  const chosen = (s: State) => bound() && s.participation?.generation === generation ? s.participation : undefined;
  const live = async () => bound() && await foreground(address, path, parent, run) && bound();

  return {
    async hook(input: unknown) {
      try {
        const event = fields(input);
        if (!bound() || direct(path, input)?.session !== session) return;
        if (event.hook_event_name === "SessionEnd") {
          // Core can already have lost the foreground. Closing grants nothing.
          return await retryBusy(() => project.edit(s => {
            const choice = chosen(s);
            if (!choice) return;
            choice.starts = choice.starts.filter(start => start.route !== route);
            const me = s.members.find(m => m.route === route && sameSession(m, origin));
            if (me) end(s.members, me);
          }), 8);
        }
        if (event.hook_event_name === "SessionStart" && event.source === "startup") {
          // Reserve before the asynchronous check so an intervening end or
          // opt-out can win. A failed or abandoned check never admits a server.
          const id = newId();
          const pending = await retryBusy(() => project.edit((s, now) => {
            const choice = chosen(s);
            if (!choice || choice.starts.length >= startLimit || choice.starts.some(a => a.route === route) ||
              s.members.some(m => sameSession(m, origin))) return;
            choice.starts.push({ route, id, issued: now, ready: false });
            return true;
          }));
          if (!pending) return;
          const ready = await live();
          return await retryBusy(() => project.edit(s => {
            const choice = chosen(s), entry = choice?.starts.find(a => a.id === id && a.route === route);
            if (!choice || !entry) return;
            if (ready) entry.ready = true;
            else choice.starts = choice.starts.filter(a => a !== entry);
          }));
        }
        const tool = directTool(path, input, origin, "mcp__routr__");
        if (!tool || !await live()) return;
        return await retryBusy(() => project.edit((s, now) => {
          if (!chosen(s)) return;
          const me = s.members.find(m => m.route === route && sameSession(m, origin));
          if (!me || me.status !== "open" || me.seen > now) return;
          return approveRequest(s, me, now, tool.name, tool.input);
        }));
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
              if (!choice || s.members.some(m => sameSession(m, origin))) return "closed";
              return choice.starts.some(a => a.ready && a.route === route) ? "ready" : "pending";
            }));
            if (state === "closed") return;
            if (state === "ready") break;
            await new Promise<void>(resolve => setTimeout(resolve, delay));
          }
        }
        if (signal?.aborted || !await live()) return;
        const joined = await retryBusy(() => project.edit((s, now, archived) => {
          const choice = chosen(s);
          if (signal?.aborted || !choice?.starts.some(a => a.ready && a.route === route) || s.members.some(m => sameSession(m, origin))) return;
          const result = join(s.members, who, now, undefined, archived);
          if (result.state !== "joined") return;
          choice.starts = choice.starts.filter(a => a.route !== route);
          const me = active(s.members, who, now);
          me.route = route;
          return { participant: me.id, ...projectLeads(s.members, me, now) };
        }));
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
              return !closed && await live() && await retryBusy(() => project.edit((s, now) => !!member(s, now)));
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
