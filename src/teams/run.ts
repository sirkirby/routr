// Whether the worker a member stands for is still the one launch recorded. Asked of the
// record alone, which every backend writes the same way: nothing here knows how a worker runs,
// and nothing is asked of a harness or a holder.
import { placeOf } from "../platform/git-checkout.ts";
import { recordStore, shellRun } from "../workers/worker-record.ts";
import { digest, end, type Member, type Run } from "./participants.ts";
import { TeamError, type Mailbox } from "./store.ts";

// here: its record is this run's, in this project. gone: cleaned up, its name is another run's by now, or its
// launch belongs to another project. unknown: a record or a folder that cannot be read just now, or a record with no
// id to compare, proves neither, and ends no membership.
export function recorded(project: Mailbox, { run, name }: Run): "here" | "gone" | "unknown" | "busy" {
  return recordStore(project.root).tryRead(name, (_dir, record, removed) => {
    if (removed) return "gone";
    const id = record && shellRun(record);
    if (!record || !id || typeof record.cwd !== "string") return "unknown";
    if (id !== run) return "gone";
    if (record.team_project !== undefined) {
      if (!digest(record.team_project)) return "unknown";
      return record.team_project === project.project ? "here" : "gone";
    }
    const place = placeOf(record.cwd, project.project);
    return place === "in" ? "here" : place === "out" ? "gone" : "unknown";
  }) ?? "busy";
}
// Mail reaches a lead through its own session. A worker reads its mail while its record stands.
export function available(project: Mailbox, m: Member, { strict = false } = {}) {
  if (!m.worker) return true;
  const state = recorded(project, m.worker);
  if (state === "here") return true;
  if (strict && state !== "gone") throw new TeamError(state === "busy" ? "busy" : "unavailable");
  return false;
}
// Cleanup and a launch over the name are the only ways a worker leaves. Its member ends
// with it, which closes the questions it left open. Before a lead reads or addresses anything, and of every
// lead's workers: one whose lead never comes back is taken out by whichever lead acts next.
export function retireGone(project: Mailbox, members: Member[]) {
  for (const m of members)
    if (m.status !== "ended" && m.worker && recorded(project, m.worker) === "gone") end(members, m);
}
