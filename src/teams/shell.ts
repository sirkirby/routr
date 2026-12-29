// What a lead's own routr commands ask of its team, from its shell: launch puts the worker it
// started in the team, and wait hears of a question one of its workers asked. Nothing here is a
// tool call: both act for the lead only on workers its own launch recorded.
import { ownRoot } from "../platform/state-files.ts";
import { envOn, shellHarnesses } from "../platform/worker-env.ts";
import { inbox } from "./mail.ts";
import { end, enrol, sessionKey, workerOf, type Member, type Run } from "./participants.ts";
import { recorded, retireGone } from "./run.ts";
import { sessionId } from "./session-event.ts";
import { installationStatus, projectIfAny, retryBusy, TeamError, type Project, type State } from "./store.ts";

// A routr command run in a shell a lead's harness started finds the session named there. That is how a
// lead's own launch and wait find it: a hint to which member is asked for, checked against the open leads
// of the project, and no proof that a tool call may be made. Not a worker's shell, and not one where two
// harnesses name a session: a harness started from another's shell is not that lead. Claude Code's own
// child marker says nothing here: it is set in a lead's own shell too. Codex names the thread and the
// session it began as: they differ in a thread Codex started for a subagent, which is no lead.
type Origin = { harness: "claude" | "codex"; session: string };
export function leadShell(env: NodeJS.ProcessEnv): Origin | undefined {
  const named = shellHarnesses(env);
  if (envOn(env, "ROUTR_WORKER") === "1" || named.length !== 1) return;
  if (named[0] === "claude") {
    const session = envOn(env, "CLAUDE_CODE_SESSION_ID");
    return sessionId(session) ? { harness: "claude", session } : undefined;
  }
  if (named[0] === "codex") {
    const thread = envOn(env, "CODEX_THREAD_ID")?.toLowerCase(), root = envOn(env, "CODEX_SESSION_ID")?.toLowerCase();
    return sessionId(thread) && (!root || root === thread) ? { harness: "codex", session: thread } : undefined;
  }
}
// The open lead this shell's session is: after a Claude Code /clear, the session that followed it.
const lead = (s: State, origin: Origin): Member | undefined => {
  const key = sessionKey(origin), codex = origin.harness === "codex";
  return (codex ? s.codex : s.participation) ? s.members.find((m) => !m.worker && !!m.harness === codex && m.status === "open" && !!m.route && (m.cleared ?? m.session) === key) : undefined;
};
// A shell with no team lead in it costs no look at the project: teams are off for its harness, or no session
// is named. A folder in no Git project has no team either.
function shell(cwd: string, env: NodeJS.ProcessEnv, clock: () => number) {
  const origin = leadShell(env);
  if (!origin || !installationStatus(ownRoot(), origin.harness).enabled) return;
  const project = projectIfAny(cwd, clock, origin.harness);
  return project ? { origin, project } : undefined;
}

// Once launch has left a record: the worker joins the team of the lead that launched it, in the project its
// folder is in. Undefined where no team lead ran the launch; a team that cannot be reached throws.
export async function joinTeam(cwd: string, worker: Run, { env = process.env, clock = Date.now } = {}) {
  const here = shell(cwd, env, clock);
  if (!here) return;
  const { origin, project } = here;
  return retryBusy(() => project.edit((s, now, archived) => {
    const me = lead(s, origin);
    if (!me) return;
    retireGone(project, s.members, me);
    const state = recorded(project, worker);
    if (state === "busy") throw new TeamError("busy");
    if (state !== "here") return;
    return { participant: enrol(s.members, me, worker, now, archived) };
  }), "mail");
}
// The other way: a worker its lead keeps apart from here on (--isolated on a second launch into its pane), or
// one whose start failed, is out of that lead's team if it was in.
export async function leaveTeam(cwd: string, worker: Run, { env = process.env, clock = Date.now } = {}) {
  const here = shell(cwd, env, clock);
  if (!here) return;
  const { origin, project } = here;
  await retryBusy(() => project.edit((s) => {
    const me = lead(s, origin), m = me && workerOf(s.members, worker);
    if (me && m?.worker?.owner === me.id) end(s.members, m);
  }), "mail");
}

// The questions this lead's workers have open with it, by worker name: ids only, never their text. Asked for the
// folders a wait watches, again and again while it waits. A folder's project is found once, and a folder in no
// project is remembered as that; one whose project could not be found just now is asked again five seconds on.
// Each project is looked at once however many of its folders are watched, through the first of them that
// answers, and one project that cannot be read costs the others nothing. `unread` says that this look could not
// read a project's mail (a busy store, a sandbox around the command), so a question there may not have been said.
export function workerQuestions({ env = process.env, clock = Date.now } = {}) {
  const found = new Map<string, Project | null>(), failed = new Map<string, number>();
  const projectOf = (cwd: string) => {
    if (!found.has(cwd) && clock() - (failed.get(cwd) ?? -Infinity) >= 5000) try { found.set(cwd, shell(cwd, env, clock)?.project ?? null); } catch { failed.set(cwd, clock()); }
    return found.get(cwd) ?? null;
  };
  const origin = leadShell(env);
  return (folders: string[]) => {
    if (!origin) return { questions: [], unread: false };
    const stores = new Map<string, Project[]>();
    let unread = false;
    for (const cwd of folders) { const p = projectOf(cwd); if (p) stores.set(p.project, [...stores.get(p.project) ?? [], p]); else if (!found.has(cwd)) unread = true; }
    const questions = [...stores.values()].flatMap((same) => {
      for (const project of same) try {
        return project.edit((s) => {
          const me = lead(s, origin);
          if (!me) return [];
          retireGone(project, s.members, me);
          const names = new Map(s.members.flatMap((m) => m.status === "open" && m.worker?.owner === me.id ? [[m.id, m.worker.name] as const] : []));
          return inbox(s, me, "open").flatMap((m) => m.request && names.has(m.sender) ? [{ name: names.get(m.sender)!, question: m.message_id }] : []);
        });
      } catch {}
      unread = true;
      return [];
    });
    return { questions, unread };
  };
}
