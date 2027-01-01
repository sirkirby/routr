import { headless } from "./backends/backend-headless.ts";
import { terminal } from "./backends/terminal-adapter.ts";
import { pane } from "./backends/backend-pane-worker.ts";
import type { executionFor } from "../launch/backends.ts";
import type { client } from "../platform/hc.ts";
import type { recordStore, ManagedRecord, Stored } from "./worker-record.ts";
import type { notReady } from "../harnesses/harnesses.ts";
import type { plan } from "../harnesses/start-plan.ts";
import type { LaunchArgs, Options } from "../launch/launch.ts";
import type { LaunchResult, Outcome } from "../launch/launch-answer.ts";

type Backend = ReturnType<typeof executionFor>;
export type Worker = {
  name: string;
  dir: string;
  record: ManagedRecord | null;
  unreadable: string | null | undefined;
  damaged(code?: string): import("../cli/next.ts").Step[];
  still(): "same" | "gone" | "replaced" | { unreadable: string | null | undefined };
};
// Both a fresh action and a retained observation give the adapter this same view of one read.
export function workerFor(name: string, dir: string, record: Worker["record"], unreadable: string | null | undefined,
  damagedNext: (dir: string, name: string, record: Worker["record"], code?: string | null) => import("../cli/next.ts").Step[], still: Worker["still"]): Worker {
  return { name, dir, record, unreadable, damaged: (code) => damagedNext(dir, name, record, code ?? unreadable), still };
}

export type Context = { env: NodeJS.ProcessEnv; store: ReturnType<typeof recordStore>; ready: typeof notReady; spawn: typeof import("../platform/processes.ts").spawnSelf | undefined; hc?: typeof client; herdr: typeof import("../platform/herdr.ts").runHerdr | undefined };
export type Look = { check: boolean; wait: boolean; ms?: number; at?: number };
// Only a wait view has a generation. Every such view supplies the turns that wait filters.
type BaseView = { name: string; kind: string; model: string; effort?: string | null; cwd: string; state: string; backend?: string; why?: string;
  session?: string | null; status?: string | null; pane?: string; terminal?: string | null; harness_group?: number | null; carriers_withheld?: string[] };
export type WaitView = BaseView & { tasks: number; queued: number; last_tool: string | null; seconds_since_event: number | null; report: string | null; gen: number; turn: number; turns: { turn: number; outcome: string; report: string | null; delivered: number }[] };
export type ScreenView = BaseView & { gen?: never; turns?: never };
type Action = { ok: boolean; said: string; next: readonly Step[] };
// `blocked`: something keeps this command from the worker's process, which may be running: nothing of it is removed.
export type Stop = Action & { state: "stopped" | "absent" | "lost" | "unknown" | "unreachable" | "still_exiting"; warnings: readonly string[]; blocked?: boolean };
type Session = { session: string } | { missing: string } | null;
import type { Step } from "../cli/next.ts";
// What launch hands the backend it starts a worker in: one set for every backend, and each takes what it needs.
// `id`: the id of the record this start writes, which the worker's own shell is given to say who it is.
// `args`: the launch's own arguments, for a command that repeats it. `assigned`: the session id launch gave the harness.
type Plan = ReturnType<typeof plan>;
export type Start = Required<Pick<Options, "env" | "ready" | "settings" | "spawn" | "run" | "sleep" | "now" | "self">> & Pick<Options, "hc"> &
  { id: string; args: string[]; ledger: string | null; assigned: string | null; prompt: string | null; p: Plan; planFor(cwd: string): Plan; checkListed(): Promise<void>;
    // Called once the worker's record stands, with the id its shell has (null for a pane of the lead's own, whose
    // shell routr gave none). A rerun also gives the original record, even when it sent a task but could
    // not write the replacement, so the original membership can end. Never throws.
    recorded(shell: string | null, prior?: Stored): Promise<void> };
type Adapter<View> = {
  // Start a worker here. The launch's answer is filled in as it goes; a failure is reported in it, not thrown past
  // what the start had already done.
  start(o: LaunchArgs, out: LaunchResult, launch: Start): Promise<Outcome>;
  owns(dir: string): boolean;
  session?(worker: Worker, done: { worktree?: string }): Session | Promise<Session>;
  beforeSend?(worker: Worker): string[];
  limit?(message: string): string | null;
  keptTurns?(worker: Worker): unknown[];
  observedTurns?(dir: string): { at: string; by: string }[] | undefined;
  follows(worker: Worker, operation: string): { why: string; shown?: string; next: Step[] } | null;
  look(worker: Worker, options: Look, context: Context): Promise<{ view: View; next: Step[]; outsideTurns?: number[]; warnings?: string[] }>;
  pending(worker: Worker, reported: number, context: Context): boolean;
  send(worker: Worker, text: string, context: Context): Promise<import("./replies.ts").Sent>;
  stop(worker: Worker, context: Context): Promise<Stop>;
  end(worker: Worker, options: { dryRun: boolean; out: unknown; assertOwned(): void }, context: Context): Promise<{ why: string; next: Step | Step[] } | null>;
  release(worker: Worker, assertOwned: () => void): void;
};

// Where a worker runs, read from its record, picks the adapter that does what the commands ask of it. The one table.
// A record that names a backend this routr has no adapter for is read as headless, as every record was before
// terminal workers; so is a folder that is not routr's when a wait asks whether it runs. The table's own entries only:
// a record's `backend` is text from a file, and "constructor" or "__proto__" must not reach what an object inherits.
export const ADAPTERS: { [K in Backend]: Adapter<K extends "headless" ? WaitView : WaitView | ScreenView> } = { headless, terminal, pane };
