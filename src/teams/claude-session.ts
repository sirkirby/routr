// The session name identifies the lead. The parent process pairs the two hooks of a /clear.
// Only the server holds the live instance.
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fields } from "../platform/fields.ts";
import { envOn } from "../platform/worker-env.ts";
import type { Endpoints } from "./leads.ts";
import { connectionMember, endedUnder, hookRoute, clearGrace, end, endRoute, bind, findOrMake, keepClearedName, known, nameProcess, newId, processLead, projectLeads, reachable, reopen, retiredSession, sameSession, sessionKey, type Caller } from "./participants.ts";
import { noticed, promptNotice } from "./mail.ts";
import { invokeTool } from "./operations.ts";
import { continuation, turnEnd } from "./wake.ts";
import { directSession, teamGuidance } from "./session-event.ts";
import { projectStore, retryBusy, type State } from "./store.ts";

const harness = "claude";
// How long before a server's own start its process's start hook may have run and still name that server's lead.
const startGrace = 60_000;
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
            nameProcess(s.members, me, terminal, now);
            return "startup" as const;
          }), "mail", () => ready(opened + 3000));
          return result ?? "outside" as const;
        }
        if (event.hook_event_name === "SessionStart" && (event.source === "startup" || event.source === "resume")) {
          return await retryBusy(() => project.edit((s, now) => {
            if (!bound()) return;
            const me = findOrMake(s, origin, now);
            if (!me) return;
            // A new process resuming after a clear needs its own server route.
            if (me.cleared && (me.hook !== route || !me.instance)) keepClearedName(s.members, me);
            // A server started under another name keeps its own route beside this one.
            if (!me.cleared && hookRoute(me) !== route) bind(me, route);
            else if (!me.cleared) me.status = "open";
            nameProcess(s.members, me, terminal, now);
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
        if (event.hook_event_name === "SessionStart" && (event.source === "clear" || event.source === "resume")) return "outside" as const;
        return;
      }
    },

    async connect(signal?: AbortSignal) {
      try {
        if (!server()) return;
        const who: Caller = { ...origin, role: "lead", instance: newId() };
        const connected = async () => !signal?.aborted && server() && bound();
        let participant: string | undefined, served = false, closed = false;
        const since = clock() - startGrace;
        // Claude Code can start a server under a name its hooks and shell do not use: after a session was chosen
        // in its resume picker the server had the name the process started with (2.1.358, 2026-12-31). So the
        // server serves the lead its own process's start hook named, and only without one the lead of the name
        // it was given. It makes that lead at its first call, when a prompt's hooks have run, never on connecting.
        // Claude Code keeps the server when /resume changes the session in place (same record): once the lead it
        // served has ended, it follows its process to the lead resumed there, and never back to its own name.
        async function take(make: boolean) {
          if (participant) return;
          // Kept only once the change is published.
          participant = await retryBusy(() => project.edit((s, now) => {
            if (closed || signal?.aborted || !server() || !bound()) return;
            const named = processLead(s.members, harness, terminal, since, now);
            // A clear is settling: no address until its next session starts.
            if (named?.pause) return;
            const me = named ? reopen(named, harness, now) : !served && (make || known(s.members, origin)) ? findOrMake(s, origin, now) : undefined;
            if (!me || me.seen > now) return;
            const hooks = named && hookRoute(named);
            // Reconnect can arrive without a disconnect. Replacing the instance retires the old server.
            if (me.cleared) keepClearedName(s.members, me);
            bind(me, route, who.instance);
            if (hooks && hooks !== route) me.hook = hooks;
            // Only a later roster change is news at a prompt.
            me.roster ??= projectLeads(s.members, me, now).roster_key;
            return me.id;
          }), "mail", connected, signal);
          served ||= !!participant;
        }
        function current(s: State, now: number) {
          if (closed || signal?.aborted || !server() || !bound() || !participant) return;
          if (endedUnder(s.members, participant, who)) participant = undefined;
          else return connectionMember(s.members, participant, who, now);
        }
        function member(s: State, now: number) {
          const me = current(s, now);
          if (me?.status === "open") return me;
        }
        // A busy project at startup leaves the address to the first call.
        await take(false).catch(() => {});
        return {
          async available() {
            try {
              // A tools/list can race the new SessionStart. Never advertise
              // access while paused or hold the project guard waiting for it.
              const until = performance.now() + 3000;
              while (!closed) {
                await take(false);
                // Without an address yet, the first call takes one. One that ended has none to give.
                if (!participant) return !served && await connected();
                const result = await retryBusy(() => project.edit((s, now) => {
                  const me = current(s, now);
                  return me?.pause === terminal ? "waiting" : me?.status === "open";
                }), "mail", () => ready(until), signal);
                // Its lead ended under it: take the one its process resumed, or none.
                if (!participant) continue;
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
                if (!bound() || !participant) return;
                // A server that closes during a clear has quit: no session follows.
                const me = connectionMember(s.members, participant, who, now);
                if (me.pause === terminal) end(s.members, me);
                else if (me.status === "open") me.status = "detached";
              }), "mail");
            } catch { /* Already retired, or no safe snapshot to update. */ }
          },
          async invoke(name: unknown, input: unknown) {
            try {
              if (closed) return;
              await take(true);
              const result = await invokeTool(project, member, connected, name, input, signal);
              if (result !== undefined || participant) return result;
              // Its lead ended under it: serve the one its process resumed, if any.
              await take(true);
              return participant && await invokeTool(project, member, connected, name, input, signal);
            } catch { return; }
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
    const session = await claudeSession(cwd, options), response = await hookResponse(session, event);
    if (!response) return;
    await deliver(response);
    await session?.delivered();
  },
  async server(cwd, options) {
    const session = await claudeSession(cwd, options).catch(() => undefined);
    return session && { connect: (signal) => session.connect(signal) };
  },
};
