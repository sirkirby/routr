// What a lead's own routr commands ask of its team, from its shell: launch puts the worker it
// started in the team, and wait hears of a question one of its workers asked. Nothing here is a
// tool call: both act for the lead only on workers its own launch recorded.
import { ownRoot } from "../platform/state-files.ts";
import { claudeShell } from "./claude.ts";
import { inbox } from "./mail.ts";
import { enrol, sessionKey, type Member, type Run } from "./participants.ts";
import { recorded, retireGone } from "./run.ts";
import { installationStatus, projectIfAny, retryBusy, TeamError, type Project, type State } from "./store.ts";

type Origin = NonNullable<ReturnType<typeof claudeShell>>;
// The open lead this shell's session is: after a /clear, the session that followed it.
const lead = (s: State, origin: Origin): Member | undefined => {
  const key = sessionKey(origin);
  return s.participation && s.members.find((m) => !m.worker && !m.harness && m.status === "open" && !!m.route && (m.cleared ?? m.session) === key);
};
// A shell with no team lead in it costs no look at the project: teams are off, or no session is named. A folder
// in no Git project has no team either.
function shell(cwd: string, env: NodeJS.ProcessEnv, clock: () => number) {
  const origin = claudeShell(env);
  if (!origin || !installationStatus(ownRoot(), "claude").enabled) return;
  const project = projectIfAny(cwd, clock, "claude");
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
    const state = recorded(project, worker);
    if (state === "busy") throw new TeamError("busy");
    if (state !== "here") return;
    return { participant: enrol(s.members, me, worker, now, archived) };
  }), "mail");
}

// The questions this lead's workers have open with it, by worker name: ids only, never their text. Asked for the
// folders a wait watches, again and again while it waits: each folder's project is found once, and each project
// is looked at once however many of its folders are watched.
export function workerQuestions({ env = process.env, clock = Date.now } = {}) {
  const projects = new Map<string, Project | null>();
  const projectOf = (cwd: string) => {
    if (!projects.has(cwd)) { let found = null; try { found = shell(cwd, env, clock)?.project ?? null; } catch {} projects.set(cwd, found); }
    return projects.get(cwd) ?? null;
  };
  const origin = claudeShell(env);
  return (folders: string[]) => {
    if (!origin) return [];
    const stores = new Map(folders.flatMap((cwd) => { const p = projectOf(cwd); return p ? [[p.project, p] as const] : []; }));
    return [...stores.values()].flatMap((project) => project.edit((s) => {
      const me = lead(s, origin);
      if (!me) return [];
      retireGone(project, s.members, me);
      const names = new Map(s.members.flatMap((m) => m.status === "open" && m.worker?.owner === me.id ? [[m.id, m.worker.name] as const] : []));
      return inbox(s, me, "open").flatMap((m) => m.request && names.has(m.sender) ? [{ name: names.get(m.sender)!, question: m.message_id }] : []);
    }));
  };
}
