// The session name identifies the lead. The parent process pairs the two hooks of a /clear.
// Only the server holds the live instance.
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fields } from "../platform/fields.ts";
import { envOn } from "../platform/worker-env.ts";
import type { Endpoints } from "./leads.ts";
import { callerLead, connectionMember, Inactive, hookRoute, clearGrace, end, endRoute, bind, findOrMake, keepClearedName, newId, projectLeads, reachable, retiredSession, sameSession, sessionKey, type Caller } from "./participants.ts";
import { noticed, promptNotice } from "./mail.ts";
import { invokeTool, storeFailure } from "./operations.ts";
import { Refused } from "./mail-input.ts";
import { continuation, turnEnd } from "./wake.ts";
import { directSession, teamGuidance } from "./session-event.ts";
import { projectStore, retryBusy, type State } from "./store.ts";

const harness = "claude";
const interactive = (env: NodeJS.ProcessEnv) => env.CLAUDE_CODE_ENTRYPOINT === "cli" && envOn(env, "ROUTR_WORKER") !== "1";

export async function claudeSession(cwd: string, { env = process.env, clock = Date.now } = {}) {
  const opened = performance.now();
  const parent = process.ppid, session = env.CLAUDE_CODE_SESSION_ID;
  // Claude marks direct hooks as children too. Check that marker on the
  // server only. The hook must instead pass the direct event checks.
  const server = () => !envOn(env, "CLAUDE_CODE_CHILD_SESSION");
  if (!isAbsolute(cwd) || !session || parent <= 1 || !interactive(env)) return;
  const project = projectStore(cwd, clock), { path } = project;
  const origin = { harness, session };
  const route = createHash("sha256").update(JSON.stringify([project.project, session, parent])).digest("hex");
  const terminal = createHash("sha256").update(JSON.stringify([project.project, parent])).digest("hex");
  const hookOwner = (s: State) => s.members.find(m => !m.worker && m.harness === harness && hookRoute(m) === route);
  const bound = () => process.ppid === parent && env.CLAUDE_CODE_SESSION_ID === session && interactive(env);
  const ready = async (until: number) => bound() && performance.now() < until;
  // One tool call, as a hook and the server of one Claude Code process both know it.
  const callKey = (id: unknown) => typeof id === "string" && id && id.length <= 512
    ? createHash("sha256").update(JSON.stringify([project.project, parent, "call", id])).digest("hex") : undefined;

  let shown: ReturnType<typeof promptNotice>;
  return {
    // After the harness took a prompt's notice: what it named is not named again.
    async delivered() {
      const notice = shown;
      if (!notice) return;
      try {
        await retryBusy(() => project.edit((s, now) => {
          if (bound()) noticed(s, now, notice);
        }), "mail", () => ready(opened + 3000));
      } catch { /* the signal stays for the next prompt */ }
    },
    async hook(input: unknown) {
      const event = fields(input);
      try {
        if (event.hook_event_name === "PreToolUse") {
          // The server keeps the name it started with through a resume, and a call names no session. Say which
          // session makes this call, and the route it has in this process: the server that gets the call
          // decides from that. A subagent's call is its session's too. Nothing is read and nothing printed.
          const key = callKey(event.tool_use_id);
          if (key && bound() && event.session_id === session)
            project.mark(key, sessionKey(origin) + route + String(clock()).padStart(16, "0"));
          return;
        }
        if (!bound() || directSession(path, input) !== session) return;
        if (event.hook_event_name === "SessionEnd") {
          return await retryBusy(() => project.edit((s, now, archived) => {
            if (!bound()) return;
            const me = hookOwner(s);
            if (!me) {
              // A late end from the original hook must not end its successor.
              if (!s.members.some(m => m.route === route)) endRoute(s.members, origin, route, archived);
              return;
            }
            if (me.pause) return;
            if (event.reason !== "clear" || !reachable(me)) {
              end(s.members, me);
              return;
            }
            me.status = "detached";
            delete me.listeners;
            delete me.place;
            delete me.watcher;
            delete me.notified;
            delete me.turnEnd;
            me.pause = terminal;
            me.seen = now;
          }, s => {
            // A full snapshot from before pause reservations may only
            // have room to retire the address.
            const me = hookOwner(s);
            if (me?.pause) end(s.members, me);
          }), "mail");
        }
        if (event.hook_event_name === "SessionStart" && event.source === "clear") {
          const result = await retryBusy(() => project.edit((s, now, archived) => {
            if (!bound()) return;
            const waiting = s.members.filter(m => m.pause === terminal);
            const me = waiting[0];
            if (!me || waiting.length !== 1 || now - me.seen >= clearGrace ||
              s.members.some(m => m.route === route || m.hook === route || sameSession(m, origin)) ||
              retiredSession(origin, archived)) return;
            // Reserve the new name against a replay of the clear event.
            endRoute(s.members, origin, route, archived);
            me.hook = route;
            // What this lead's shell names from now on: its launches and waits find it by this.
            me.cleared = sessionKey(origin);
            delete me.pause;
            me.status = "open";
            me.seen = now;
            return "startup" as const;
          }), "mail", () => ready(opened + 3000));
          return result ?? "outside" as const;
        }
        // `fork` is a branch of the session inside its process: a new name, started like a resumed one.
        if (event.hook_event_name === "SessionStart" && (event.source === "startup" || event.source === "resume" || event.source === "fork")) {
          return await retryBusy(() => project.edit((s, now) => {
            if (!bound()) return;
            const me = findOrMake(s, origin, now);
            if (!me) return;
            // A new process resuming after a clear needs its own server route.
            if (me.cleared && (me.hook !== route || !me.instance)) keepClearedName(s.members, me);
            if (!me.cleared) bind(me, route);
            me.roster = projectLeads(s.members, me, now).roster_key;
            return "startup" as const;
          }), "mail", () => ready(opened + 3000));
        }
        if (event.hook_event_name === "UserPromptSubmit") {
          // A prompt shows the lead is there. The notice
          // and its record share the start's three seconds, so a busy project cannot hold a prompt past the hook's five.
          return shown = await retryBusy(() => project.edit((s, now) => {
            if (!bound()) return;
            return promptNotice(s, origin, now);
          }), "mail", () => ready(opened + 3000));
        }
      } catch {
        if (event.hook_event_name === "SessionStart" && (event.source === "clear" || event.source === "resume" || event.source === "fork")) return "outside" as const;
        return;
      }
    },

    async connect(signal?: AbortSignal) {
      try {
        if (!server()) return;
        let who: Caller = { ...origin, role: "lead", instance: newId() };
        // A server that connected later in this process replaced this one, also for a lead it moves to. Each
        // says so with its line, under the same guard as its join.
        const line = createHash("sha256").update(newId()).digest("hex");
        const connected = async () => !signal?.aborted && server() && bound();
        const joined = await retryBusy(() => project.edit((s, now) => {
          if (signal?.aborted || !server() || !bound()) return;
          const me = findOrMake(s, origin, now);
          if (!me || me.seen > now) return;
          // Reconnect can arrive without a disconnect. Replacing the instance retires the old server.
          if (me.cleared) keepClearedName(s.members, me);
          bind(me, route, who.instance);
          const leads = projectLeads(s.members, me, now);
          // Only a later roster change is news at a prompt.
          me.roster ??= leads.roster_key;
          try { project.claim(terminal, line); } catch { /* then only the lead's own connection says who is replaced */ }
          return { participant: me.id, ...leads };
        }), "mail", connected, signal);
        if (!joined) return;
        let { participant } = joined;
        let closed = false;
        // Whose call this is. With a mark, the session its hook named: the lead this server holds, or another
        // of this process the server then moves to. A marked call it cannot serve is refused, never answered
        // as the lead it happens to hold. Without one, no hook ran: the lead it holds, until a mark has shown
        // that hooks run here, after which an unmarked call proves nothing and is refused. Something at the
        // mark's place that routr did not write is no mark and no absence of one: refused.
        let hooked = false, lost = false, since = clock();
        async function mine(meta: unknown) {
          if (lost) return false;
          const key = callKey(fields(meta)["claudecode/toolUseId"]), mark = key ? project.take(key) : undefined;
          if (mark === undefined) return !hooked;
          if (!mark) return false;
          hooked = true;
          const last = project.claimed(terminal);
          if (last && last !== line) {
            lost = true;
            return false;
          }
          const session = mark.slice(0, 64), to = mark.slice(64, 128), at = Number(mark.slice(128)), connection = newId();
          const decide = (s: State) => closed || signal?.aborted || !server() || !bound() ? "refused" as const
            : callerLead(s.members, participant, session, to, who, connection, at >= since);
          // The usual call changes nothing: look first, without the guard. A read's copy is not written back.
          let whose = project.read(decide);
          if (typeof whose === "object") whose = await retryBusy(() => project.edit(decide), "mail", connected, signal);
          if (typeof whose !== "object") return whose === "held";
          participant = whose.moved;
          who = { ...who, instance: connection };
          since = at;
          return true;
        }
        function current(s: State, now: number) {
          if (closed || signal?.aborted || !server() || !bound()) return;
          return connectionMember(s.members, participant, who, now);
        }
        // No lead for a connection that has lost its own: thrown from inside an edit, that would pass for a
        // store that cannot be read. Anything else thrown keeps its own answer.
        function member(s: State, now: number) {
          try {
            const me = current(s, now);
            if (me?.status === "open") return me;
          } catch (error) { if (!(error instanceof Inactive)) throw error; }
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
                  const me = current(s, now);
                  return me?.pause === terminal ? "waiting" : me?.status === "open";
                }), "mail", () => ready(until), signal);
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
                if (!bound()) return;
                // A server that closes during a clear has quit: no session follows.
                const me = connectionMember(s.members, participant, who, now);
                if (me.pause === terminal) end(s.members, me);
                else if (me.status === "open") me.status = "detached";
              }), "mail");
            } catch { /* Already retired, or no safe snapshot to update. */ }
          },
          async invoke(name: unknown, input: unknown, meta?: unknown) {
            try {
              if (closed) return;
              if (!await mine(meta)) return;
              return await invokeTool(project, member, connected, name, input, signal, { env });
            } catch (error) {
              // Finding whose call this is reads the store too: one that failed is said, on a connection that stands.
              const why = await connected() ? storeFailure(error) : undefined;
              return why ? new Refused(why) : undefined;
            }
          },
        };
      } catch { return; }
    },
  };
}

async function hookResponse(session: Awaited<ReturnType<typeof claudeSession>>, input: unknown) {
  const event = fields(input);
  const response = await session?.hook(input);
  if (response === "outside" && event.hook_event_name === "SessionStart") {
    return { hookSpecificOutput: { hookEventName: "SessionStart",
      additionalContext: "Check routr team and routr inbox for this session. Check existing workers with routr wait --name before repeating work." } };
  }
  if (response === "startup" && event.hook_event_name === "SessionStart") {
    return { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: teamGuidance } };
  }
  if (response && typeof response === "object" && event.hook_event_name === "UserPromptSubmit") {
    return { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: response.text } };
  }
}

export const endpoints: Endpoints = {
  async hook(cwd, event, deliver, options) {
    const input = fields(event);
    if (input.hook_event_name === "Stop") {
      const env = options?.env ?? process.env, session = directSession(cwd, event);
      if (!session || session !== env.CLAUDE_CODE_SESSION_ID || !interactive(env) || process.ppid <= 1) return;
      if (turnEnd(cwd, { harness, session }, input.stop_hook_active, options?.clock)) await deliver(continuation);
      return;
    }
    // A tool call's hook runs in the folder the agent has moved to, which can be another project or none. Its
    // server belongs to the folder Claude Code started in, which Claude Code names in a hook's environment.
    const started = input.hook_event_name === "PreToolUse" ? (options?.env ?? process.env).CLAUDE_PROJECT_DIR : undefined;
    const session = await claudeSession(started && isAbsolute(started) ? started : cwd, options), response = await hookResponse(session, event);
    if (!response) return;
    await deliver(response);
    await session?.delivered();
  },
  async server(cwd, options) {
    const session = await claudeSession(cwd, options).catch(() => undefined);
    return session && { connect: (signal) => session.connect(signal) };
  },
};
