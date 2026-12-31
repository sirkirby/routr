// Terminal clients shared by the worker and lead flows.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runDir } from "../src/workers/worker-record.ts";
import { herdrError, herdrOK } from "./helpers.mjs";

// herdr as routr calls it: panes, each with the terminal in it and the agent herdr sees there (null: a shell), which a
// test changes as it goes. A prompt starts the agent working and moves its state number, as herdr's does.
export function herdrSim(panes = [{ pane_id: "w1:p2", terminal_id: "term_a", agent: { agent: "claude", agent_status: "working", state_change_seq: 10 } }]) {
  const sim = { panes, calls: [], down: false, onPrompt: null, onRemove: null };
  const at = (id) => sim.panes.find((p) => p.pane_id === id);
  sim.agent = (id = "w1:p2") => at(id).agent;
  sim.set = (status, id = "w1:p2") => { const a = at(id).agent; if (a.agent_status !== status) { a.agent_status = status; a.state_change_seq += 1; } };
  sim.words = () => sim.calls.map((a) => a.slice(0, 2).join(" "));
  sim.run = async (a) => {
    sim.calls.push(a);
    if (sim.down) return null;
    const key = a.slice(0, 2).join(" "), p = at(a[2]);
    if (key === "agent get") return !p ? herdrError("pane_not_found") : !p.agent ? herdrError("agent_not_found") : herdrOK({ agent: { ...p.agent, pane_id: p.pane_id, terminal_id: p.terminal_id, terminal_title: "the task's own words" } });
    // `session`: what herdr reports of the agent's own session, from its harness's hook (absent: it reports none).
    if (key === "pane get") return p ? herdrOK({ pane: { pane_id: p.pane_id, terminal_id: p.terminal_id, ...(p.session ? { agent_session: { kind: "id", value: p.session } } : {}) } }) : herdrError("pane_not_found");
    if (key === "pane list") return herdrOK({ panes: sim.panes.filter((x) => a[2] !== "--workspace" || x.workspace_id === a[3]).map((x) => ({ pane_id: x.pane_id, terminal_id: x.terminal_id, workspace_id: x.workspace_id ?? "w1", agent_status: x.agent?.agent_status ?? "unknown" })) });
    if (key === "agent prompt") { const r = sim.onPrompt?.(a); if (r) return r; sim.set("working", a[2]); return herdrOK({ state: "working" }); }
    if (key === "pane close") { sim.panes = sim.panes.filter((x) => x.pane_id !== a[2]); return herdrOK({}); }
    if (key === "workspace list") return herdrOK({ workspaces: sim.workspaces ?? [{ workspace_id: "w1" }] });
    if (key === "pane process-info") return herdrOK({ process_info: { shell_pid: 1, foreground_process_group_id: at(a[3])?.pid,
      foreground_processes: sim.commands?.[a[3]] ?? [{ pid: at(a[3])?.pid ?? 1 }] } });
    if (key === "worktree list") return herdrOK(sim.worktrees);
    if (key === "worktree remove") { sim.onRemove(a); sim.panes = sim.panes.filter((x) => x.workspace_id !== a[3]); return herdrOK({}); }
    throw new Error(`unexpected herdr call: ${a.join(" ")}`);
  };
  return sim;
}

export const recordOf = (name = "w1") => JSON.parse(readFileSync(join(runDir(name), "worker.json"), "utf8"));
export const LEAD = { address: "t3", state: "live", name: "lead", labels: { "herdr.space": "sp1" } };
// `hc` and `herdr-app`, answering in core's schema (hc 0.1.17). `sees` is what `get` says of the worker's terminal, in
// order, the last repeating; `over` replaces any answer by its word.
export const fakeHc = ({ sees = [{ status: { app: "x", state: "working" }, turn: 0 }], over = {}, name = "w1", lead = LEAD } = {}) => {
  const calls = []; let seen = 0;
  const run = async (cmd, args, ms) => {
    calls.push({ cmd, args, ms });
    const a = over[args[0]];
    if (a !== undefined) { const v = typeof a === "function" ? a(args, calls) : a; if (v !== undefined) return v; }
    if (cmd === "herdr-app") return { code: 0, out: "" };
    if (args[0] === "get" && args[1] === lead.address) return { code: 0, out: JSON.stringify(lead) };
    // The label launch set, as hc keeps it, read from the record; `sees` may say otherwise.
    if (args[0] === "get") { const t = sees[Math.min(seen++, sees.length - 1)]; return { code: 0, out: JSON.stringify({ address: "t9", name, state: "live", parent: lead.address, labels: { ...lead.labels, ...(existsSync(join(runDir(name), "worker.json")) ? { "routr.worker": recordOf(name).id } : {}) }, ...t }) }; }
    if (args[0] === "run") return { code: 0, out: JSON.stringify({ address: "t9", name }) };
    if (args[0] === "read") return { code: 0, out: "the screen\n" };
    return { code: 0, out: "{}" };
  };
  return { run, calls, words: () => calls.filter((c) => c.cmd === "hc").map((c) => c.args[0]) };
};
