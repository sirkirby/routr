// Retained headless state is shared by the holder, the adapter and scoped
// readers. Observing an existing run must not initialize its launch path.
import { join } from "node:path";
import { fields } from "../../platform/fields.ts";
import { textOf } from "../../platform/process-boundary.ts";
import { processAlive, readJsonFile } from "../../platform/state-files.ts";
import { HARNESSES } from "../../harnesses/harnesses.ts";
import type { agyCount } from "../../ledger/used.ts";
import { RUNNING } from "../replies.ts";
import { channelId, FORMAT, usableRecord, type ManagedRecord, type Stored } from "../worker-record.ts";

// usableRecord checks the registered harness. Every registered harness
// has a headless adapter, checked together in the harness inventory test.
export function holderRecord(w: Stored | null | undefined): w is ManagedRecord & { id: string; backend: "headless" } {
  return w?.backend === "headless" && channelId(w.id) && usableRecord(w, HARNESSES);
}

export type Turn = { turn: number; started_at?: string; ended_at?: string; outcome?: string; delivered?: number; report?: string | null;
  used?: { session: string | null; count: NonNullable<ReturnType<typeof agyCount>> } | null };
export type State = { format: number; turn: number; turns: Turn[]; gen: number; holder_pid: number | null; harness_pid: number | null;
  harness_pgid: number | null; tasks: number; queued: number; carriers_withheld?: string[]; state?: string; updated_at?: string;
  last_tool?: string; last_event_at?: string; session_id?: string | null };
const savedTurn = (t: unknown): t is Turn => {
  const row = fields(t);
  return typeof row.turn === "number" && (row.outcome == null || typeof row.outcome === "string")
    && (row.delivered == null || typeof row.delivered === "number") && (row.report == null || typeof row.report === "string");
};

// Readers and the holder must agree on whether this session can be resumed.
export function savedHistory(data: Record<string, unknown>): Turn[] | undefined {
  if ((data.turn != null && typeof data.turn !== "number") || (data.session_id != null && typeof data.session_id !== "string")) return;
  const turns: unknown = data.turns ?? [];
  if (Array.isArray(turns) && turns.every(savedTurn)) return turns;
}

// What the holder wrote last (headless.ts is its only writer), as readJsonFile reads it, from the run folder it was given.
export const stateAt = (dir: string): { unreadable?: string; value?: Partial<State> } => {
  const r = readJsonFile(join(dir, "state.json"));
  if (r.unreadable || r.absent) return { unreadable: r.unreadable };
  const data = fields(r.value);
  // A partial history can turn an earlier usage reading into a false final total.
  const turns = savedHistory(data);
  if (!turns) return { unreadable: "invalid" };
  const number = (key: string) => typeof data[key] === "number" ? data[key] : undefined;
  return { value: { format: number("format"), state: textOf(data.state), gen: number("gen"), turn: number("turn"), session_id: textOf(data.session_id),
    holder_pid: number("holder_pid"), harness_pid: number("harness_pid"), harness_pgid: number("harness_pgid"), tasks: number("tasks"), queued: number("queued"),
    updated_at: textOf(data.updated_at), last_event_at: textOf(data.last_event_at), last_tool: textOf(data.last_tool),
    turns: data.turns == null ? undefined : turns,
    carriers_withheld: Array.isArray(data.carriers_withheld) ? data.carriers_withheld.filter((v): v is string => typeof v === "string") : undefined } };
};

// A direct Claude child must match the live harness of this exact
// generation. Its SessionStart can precede the first stream event.
export function directHarness(dir: string, parent: number, session: string, starting = false) {
  const st = stateAt(dir).value;
  return parent > 1 && st?.format === FORMAT && st.gen === 1 && st.state === "working" && st.harness_pid === parent &&
    !!st.holder_pid && Number.isSafeInteger(st.holder_pid) && st.holder_pid > 1 && processAlive(st.holder_pid) &&
    (st.session_id === session || starting && st.session_id == null);
}

export const HOLDER_ENDS = new Set(["finished", "failed", "stopped"]);
// Complete retained history only. A scoped reader never probes the harness, reports raw
// output or charges a turn. The holder remains the sole source of observed headless usage.
export function retainedProgress(dir: string, alive = processAlive) {
  let st = stateAt(dir).value;
  const pid = st?.holder_pid;
  const dead = st?.state && RUNNING.has(st.state) && pid != null && Number.isSafeInteger(pid) && pid > 0 && !alive(pid);
  if (dead) {
    // The holder can publish its final turn between the read and the PID check.
    // Revalidate its last snapshot before recording progress for the owner.
    const latest = stateAt(dir).value;
    if (!latest || latest.gen !== st?.gen || latest.session_id !== st?.session_id ||
      latest.state && RUNNING.has(latest.state) && latest.holder_pid !== pid) return null;
    st = latest;
  }
  if (st?.format !== FORMAT || !st.turns || !st.session_id || !st.gen || !Number.isSafeInteger(st.gen) || st.gen < 1 ||
    st.turn !== st.turns.length || !st.state || !["idle", "failed", "stopped", "no_task"].includes(st.state) && !RUNNING.has(st.state)) return null;
  const turns: { turn: number; outcome: string }[] = [];
  for (const t of st.turns) {
    if (t.turn !== turns.length + 1) return null;
    if (t.outcome == null && t.turn === st.turn && RUNNING.has(st.state)) break;
    if (!t.outcome || !(HOLDER_ENDS.has(t.outcome) || t.outcome === "no_finish" || t.outcome === "not_started")) return null;
    turns.push({ turn: t.turn, outcome: t.outcome });
  }
  // A dead PID disproves a running holder. A live one never authorizes a
  // send (it may have been reused). Only the channel can do that.
  const running = RUNNING.has(st.state);
  const lost = running && !!dead;
  const state = lost ? "lost" : st.state;
  return { gen: st.gen, state, session: st.session_id, turns, running: running && !lost,
    directPid: !lost && st.gen === 1 && state === "working" && pid != null && Number.isSafeInteger(pid) && pid > 1 &&
      st.harness_pid != null && Number.isSafeInteger(st.harness_pid) && st.harness_pid > 1 && alive(st.harness_pid) ? st.harness_pid : null,
    usable: !lost && (running || state === "idle") };
}
