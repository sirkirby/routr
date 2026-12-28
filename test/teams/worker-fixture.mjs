import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { recordStore } from "../../src/workers/worker-record.ts";
import { workerEndpoint } from "../../src/teams/claude-worker.ts";
import { hookResponse } from "../../src/teams/protocol.ts";
import { participate } from "../../src/teams/claude-session.ts";
import { projectStore } from "../../src/teams/store.ts";
import { approveRequest, invokeRequest } from "../../src/teams/requests.ts";
import { alpha, fixture, spec } from "./fixture.mjs";

export const ownerRoute = "a".repeat(64);
export function setup(isolated = false, f = fixture(), name = "writer", digit = "a") {
  const { api, clock, cwd, peer, reserve } = f;
  const owner = api.join(alpha).participant;
  participate(cwd, true, clock);
  projectStore(cwd, clock).edit(s => { s.members.find(m => m.id === owner).route = ownerRoute; });
  const worker = { ...spec(name, digit, isolated), session: crypto.randomUUID() };
  const target = reserve(alpha, worker, ownerRoute);
  const state = changes => writeFileSync(join(recordStore().runDir(worker.name), "state.json"), JSON.stringify({
    format: 1, gen: 1, session_id: worker.session, state: "working", turn: 1, turns: [{ turn: 1 }],
    holder_pid: process.pid, harness_pid: process.ppid, ...changes,
  }));
  state({});
  const env = { ROUTR_WORKER: "1", CLAUDE_CODE_SESSION_ID: worker.session };
  const open = (dir = peer, extra = {}) => workerEndpoint(dir, { clock, env: { ...env, ...extra } });
  const hook = async (input, dir = peer) => hookResponse(await open(dir, { CLAUDE_CODE_CHILD_SESSION: "1" }),
    { session_id: worker.session, cwd: dir, ...input });
  const start = (extra, dir) => hook({ hook_event_name: "SessionStart", source: "startup", ...extra }, dir);
  const grant = async (name, args) => (await hook({ hook_event_name: "PreToolUse", tool_name: "mcp__routr__" + name,
    tool_input: args }))?.hookSpecificOutput.updatedInput;
  return { ...f, worker, state, open, start, grant, owner, target };
}

export function leadCalls({ cwd, clock, owner }) {
  const project = projectStore(cwd, clock);
  const member = s => s.members.find(m => m.id === owner);
  return (name, args = {}, start) => {
    const callId = project.edit((s, now) => approveRequest(s, member(s), now, name, args));
    return invokeRequest(project, member, async () => true, name, { ...args, callId }, { start });
  };
}
