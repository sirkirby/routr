// Whether the worker a member stands for is still the one launch recorded. Asked of the
// record alone, which every backend writes the same way: nothing here knows how a worker runs,
// and nothing is asked of a harness or a holder.
import { stillInProject } from "../platform/git-checkout.ts";
import { recordStore } from "../workers/worker-record.ts";
import { end, type Member, type Run } from "./participants.ts";
import { TeamError, type Project } from "./store.ts";

// here: its record is this run's, in this project. gone: cleaned up, or its name is another run's by now.
// unknown: a record that cannot be read just now proves neither.
export function recorded(project: Project, { run, name }: Run): "here" | "gone" | "unknown" | "busy" {
  return recordStore(project.root).tryRead(name, (_dir, record, removed) => {
    if (removed) return "gone";
    if (!record) return "unknown";
    if (record.id !== run) return "gone";
    return typeof record.cwd === "string" && stillInProject(record.cwd, project.project) ? "here" : "gone";
  }) ?? "busy";
}
// Mail reaches a lead through its own session. A worker reads its mail while its record stands.
export function available(project: Project, m: Member, { strict = false } = {}) {
  if (!m.worker) return true;
  const state = recorded(project, m.worker);
  if (state === "here") return true;
  if (strict && state !== "gone") throw new TeamError(state === "busy" ? "busy" : "unavailable");
  return false;
}
// Cleanup and a launch over the name are the only ways a worker leaves. Its member ends
// with it, which closes the questions it left open. Before its lead reads or addresses anything.
export function retireGone(project: Project, members: Member[], owner: Member) {
  for (const m of members)
    if (m.status !== "ended" && m.worker?.owner === owner.id && recorded(project, m.worker) === "gone") end(members, m);
}
