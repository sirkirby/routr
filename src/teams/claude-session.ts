// The hook and stdio server are independent children of the same Claude
// process. That parent and its session identify a lead in any terminal. In a
// Herdr Core terminal, Core must corroborate both too. Only the server holds
// the live instance.
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fields } from "../platform/fields.ts";
import { client, getTerminal, statusWord } from "../platform/hc.ts";
import { realPath } from "../platform/state-files.ts";
import { envOn } from "../platform/worker-env.ts";
import { WORKER_LABEL } from "../workers/worker-record.ts";
import { direct, directTool } from "./claude.ts";
import { active, approvalRoute, end, endRoute, join, newId, projectLeads, reconnect, retiredSession, sameSession, type Caller } from "./participants.ts";
import { startLimit, validStart, withdraw } from "./participation.ts";
import { approveRequest, invokeRequest } from "./requests.ts";
import { projectStore, retryBusy, TeamError, type State } from "./store.ts";

// Changing the choice and closing the associated addresses share the
// publication guard with delivery. A repeat enable preserves open sessions.
export function participate(cwd: string, enable: boolean, clock = Date.now) {
  projectStore(cwd, clock, "claude").edit((s) => {
    if (enable === true && !s.excluded) s.participation ??= { generation: newId(), starts: [] };
    else if (enable === false) withdraw(s, "claude");
  });
}

// The server can open first. Allow two seconds of skew, three for
// the hook and two for observing its record and checking Core again.
const serverBudget = 7000;

async function foreground(address: string, cwd: string, parent: number, run: typeof client, timeout = 1500) {
  const reply = await getTerminal(address, run, timeout);
  if (!reply.ok) return reply.code === "not_available" ? undefined : false;
  const t = fields(reply.data), fg = fields(t.foreground), args = fg.argv, status = statusWord(t);
  if (t.labels !== undefined && (!t.labels || typeof t.labels !== "object" || Array.isArray(t.labels) ||
    Object.hasOwn(t.labels, WORKER_LABEL))) return false;
  if (t.address !== address || t.parent !== null || t.state !== "live" ||
    t.status !== null && status !== "idle" && status !== "working" && status !== "done") return false;
  // Core may report a live terminal before it has sampled Claude. Missing
  // evidence can be checked again at startup. Conflicting evidence is final.
  if (t.foreground == null) return undefined;
  if (typeof fg.name !== "string" || !/^claude(?:\.exe)?$/i.test(fg.name) || fg.pid !== parent ||
    typeof fg.cwd !== "string" || !isAbsolute(fg.cwd) || realPath(fg.cwd) !== cwd ||
    !Array.isArray(args) || !args.length ||
    !args.every(a => typeof a === "string" && a !== "-p" && !/^--(print|input-format|output-format)(=|$)/.test(a))) return false;
  return t.status === null ? undefined : true;
}

export async function claudeSession(cwd: string, { env = process.env, run = client, clock = Date.now } = {}, opening?: AbortSignal) {
  const opened = performance.now(), deadline = opened + serverBudget;
  const parent = process.ppid, session = env.CLAUDE_CODE_SESSION_ID;
  // A Herdr Core terminal names itself in the environment, so Core can be
  // asked what runs in it. Any other terminal has no one to ask: the harness's
  // own evidence and the process tree decide, as they already must in Core.
  // Leads joined, corresponded, cleared and enrolled a worker that way with no
  // Core on macOS, Linux and Windows (routr-lab outside-core, 2026-12-27).
  const address = env.HC_TERMINAL_ID || undefined, socket = env.HC_TERMINAL_SOCKET || undefined;
  const core = address !== undefined || socket !== undefined;
  const independent = () => env.CLAUDE_CODE_ENTRYPOINT === "cli" && envOn(env, "ROUTR_WORKER") !== "1";
  // Claude marks direct hooks as children too. Check that marker on the
  // server only. The hook must instead pass the direct event checks.
  const server = () => !envOn(env, "CLAUDE_CODE_CHILD_SESSION");
  if (!isAbsolute(cwd) || !session || parent <= 1 || !independent() ||
    core && (!address || !/^t[a-z0-9]{1,127}$/.test(address) || !socket)) return;
  const project = projectStore(cwd, clock, "claude"), { path } = project;
  // A named terminal is never taken on trust: half a name was refused above.
  const witness = async (timeout?: number) => address ? foreground(address, path, parent, run, timeout) : true;
  const generation = await retryBusy(() => project.edit(s => s.participation?.generation), opening ? { until: deadline, signal: opening } : "mail");
  if (!generation) return;
  const origin = { harness: "claude", session };
  const route = createHash("sha256").update(JSON.stringify([project.project, generation, path, session, socket, address, parent])).digest("hex");
  // Both hook and server must be children of this exact Claude process.
  // Only a matched clear may change the hook session while the server lives.
  const terminal = createHash("sha256").update(JSON.stringify([project.project, generation, path, socket, address, parent])).digest("hex");
  const hookOwner = (s: State) => s.members.find(m => !m.worker && !m.announcements && approvalRoute(m) === route);
  const bound = () => process.ppid === parent && env.CLAUDE_CODE_SESSION_ID === session && (env.HC_TERMINAL_ID || undefined) === address &&
    (env.HC_TERMINAL_SOCKET || undefined) === socket && independent();
  const chosen = (s: State) => bound() && s.participation?.generation === generation ? s.participation : undefined;
  const live = async () => bound() && await witness() === true && bound();

  // Core may need time to sample a foreground process at a session boundary.
  // Conflicting evidence is final. An incomplete sample can be retried only
  // within this hook's (or tools/list's) original time budget.
  const ready = async (until: number) => {
    while (bound()) {
      const left = Math.floor(until - performance.now());
      if (left <= 0) return;
      const match = await witness(Math.min(left, 1500));
      if (match !== undefined) return match && bound() && performance.now() < until;
      if (performance.now() + 100 >= until) return;
      await sleep(100);
    }
    return false;
  };

  return {
    async hook(input: unknown) {
      const event = fields(input);
      try {
        if (!bound() || direct(path, input)?.session !== session) return;
        if (event.hook_event_name === "SessionEnd") {
          // Core can already have lost the foreground. Closing grants nothing.
          return await retryBusy(() => project.edit((s, now, archived) => {
            const choice = chosen(s);
            if (!choice) return;
            choice.starts = choice.starts.filter(start => start.route !== route);
            const me = hookOwner(s);
            if (!me) {
              // A late end from the original hook must not end its successor.
              if (!s.members.some(m => m.route === route)) endRoute(s.members, origin, route, archived);
              return;
            }
            if (me.pause) return;
            const clear = event.reason === "clear" && me.status === "open";
            if (!clear && !s.members.some(m => m.worker?.owner === me.id && m.status !== "ended")) {
              end(s.members, me);
              return;
            }
            me.status = "detached";
            me.pause = clear ? terminal : "exit";
            me.seen = now;
          }, s => {
            // A full snapshot from before pause reservations may only
            // have room to retire the address. Never keep the old grant.
            const me = hookOwner(s);
            if (me?.pause) end(s.members, me);
          }), "mail");
        }
        if (event.hook_event_name === "SessionStart" && event.source === "resume")
          return await ready(opened + 3000) === false ? undefined : "outside" as const;
        if (event.hook_event_name === "SessionStart" && event.source === "clear") {
          const result = await retryBusy(() => project.edit((s, now, archived) => {
            if (!chosen(s)) return;
            const waiting = s.members.filter(m => m.pause === terminal);
            const me = waiting[0];
            if (!me || waiting.length !== 1 || now - me.seen >= 10_000 ||
              s.members.some(m => m.route === route || m.hook === route || sameSession(m, origin)) ||
              retiredSession(origin, archived)) return;
            // This session is a hook alias only. Burn its independent join
            // and replay identity, even after another clear or compaction.
            endRoute(s.members, origin, route, archived);
            me.hook = route;
            delete me.pause;
            me.status = "open";
            me.seen = now;
            return "startup" as const;
          }), "mail", async () => await ready(opened + 3000) === true);
          return result ?? "outside" as const;
        }
        if (event.hook_event_name === "SessionStart" && event.source === "startup") {
          // Share one budget across any Core reads and mailbox retries.
          const start = { route, issued: clock() }, until = opened + 3000;
          return await retryBusy(() => project.edit((s, now, archived) => {
            const choice = chosen(s);
            if (!choice || !validStart(start, now) || choice.starts.length >= startLimit ||
              choice.starts.some(e => e.route === route) || hookOwner(s) ||
              s.members.some(m => sameSession(m, origin)) || retiredSession(origin, archived)) return;
            choice.starts.push(start);
            return "startup" as const;
          }), "mail", async () => await ready(until) === true);
        }
        const tool = directTool(path, input, origin, "mcp__routr__");
        if (!tool) return;
        return await retryBusy(() => project.edit((s, now) => {
          if (!chosen(s)) return;
          const me = hookOwner(s);
          if (!me || me.status !== "open" || me.seen > now) return;
          return approveRequest(s, me, now, tool.name, tool.input);
        }), "mail", live);
      } catch {
        if (event.hook_event_name === "SessionStart" && (event.source === "clear" || event.source === "resume")) return "outside" as const;
        return;
      }
    },

    async connect(signal?: AbortSignal) {
      try {
        if (!server()) return;
        const who: Caller = { ...origin, role: "lead", instance: newId() };
        // A stdio server may start before the hook. Only wait for an
        // outstanding startup on this route. Never poll the terminal.
        const until = opening ? deadline : performance.now() + serverBudget;
        if (signal) {
          for (let delay = 10; ; delay = Math.min(200, delay * 2)) {
            if (signal.aborted || performance.now() >= until) return;
            try {
              const state = project.edit(s => {
                const choice = chosen(s);
                if (!choice) return "closed";
                const prior = s.members.find(m => sameSession(m, origin));
                if (prior) {
                  // The previous server may still be committing its detach.
                  // Never claim the route until that write succeeds.
                  if (prior.route !== route || prior.pause) return "closed";
                  if (prior.status === "open") return "pending";
                  return prior.status === "detached" ? "ready" : "closed";
                }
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
            await witness(Math.min(remaining, 1500)) === true && performance.now() < until;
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
              // A tools/list can race the new SessionStart. Never advertise
              // access while paused or hold the project guard waiting for it.
              const until = performance.now() + 3000;
              while (!closed) {
                const result = await retryBusy(() => project.edit((s, now) => {
                  if (s.members.some(m => m.id === joined.participant && m.pause === terminal)) return "waiting";
                  return !!member(s, now);
                }), "mail", async () => await ready(until) === true, signal);
                if (result !== "waiting") return result;
                if (performance.now() >= until) return false;
                await sleep(50, undefined, { signal });
              }
              return false;
            } catch { return false; }
          },
          async disconnect() {
            if (closed) return;
            closed = true;
            try {
              await retryBusy(() => project.edit((s, now) => {
                if (!chosen(s)) return;
                const pending = s.members.find(m => m.id === joined.participant && m.pause === terminal);
                if (pending) { pending.pause = "exit"; return; }
                const me = active(s.members, who, now);
                if (me.route === route) me.status = "detached";
              }), "mail");
            } catch { /* Already retired, or no safe snapshot to update. */ }
          },
          async invoke(name: unknown, input: unknown) {
            try {
              if (closed) return;
              // Bind long calls to the hook that spent their approval.
              let approved: string | undefined;
              return await invokeRequest(project, (s, now) => {
                const me = member(s, now);
                if (!me) return;
                const hook = approvalRoute(me);
                approved ??= hook;
                if (approved === hook) return me;
              }, connected, name, input, {
                signal,
                start: async (args, current) => approved
                  ? (await import("./start-worker.ts")).startWorker(path, who, args, current, approved) : undefined,
              });
            } catch { return; }
          },
        };
      } catch { return; }
    },
  };
}
