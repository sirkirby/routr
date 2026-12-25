import { createHash } from "node:crypto";

// Where a worker runs, decided here and nowhere else: launch asks, and what it returns is what anything later reads
// (the worker's record, traces, the launch index). Herdr's own session wins, as the lead is in it when both are set (the
// TUI started from a core terminal); then a core terminal, where the harness runs for a person to see, in a terminal of
// its own; anywhere else it runs headless. The harness plays no part: what differs between harnesses in a core terminal
// is data in harnesses.ts.
// The dedicated team launch is headless even when the lead has a terminal.
export const executionFor = (env: NodeJS.ProcessEnv, enrolled = false) => (enrolled ? "headless" : env.HERDR_ENV === "1" ? "pane" : env.HC_TERMINAL_ID ? "terminal" : "headless");
// Whether the caller is in a core terminal (the Herdr app) by the same rule. A few questions ask it for themselves
// rather than the backend a worker got: what `cleanup` can see of what runs in a folder, which core terminals finishing
// a worker checks, whether `watch` reports program status to its terminal, and doctor's report.
export const inCore = (env: NodeJS.ProcessEnv) => executionFor(env) === "terminal";
// The place a command is run from, by the ids herdr and herdr-core put in the environment of what runs there: a herdr
// pane (its id) or a core terminal (its address), and which herdr session or core that is, since both ids repeat from
// one to the next: 12 hex of a hash of its socket's path, never the path, which a worker's record does not keep of its
// lead. Null anywhere else, where nothing names the place. A lead's commands all carry its own, which a launch saves
// in the worker's record and an unnamed wait compares (samePlace): no lead is asked who it is.
const placeId = (v: unknown) => (typeof v === "string" && /^[^\0-\x1f\x7f]{1,4096}$/.test(v) ? v : null);
export const leadPlace = (env: NodeJS.ProcessEnv) => {
  const execution = executionFor(env), id = placeId(execution === "pane" ? env.HERDR_PANE_ID : execution === "terminal" ? env.HC_TERMINAL_ID : null);
  if (!id) return null;
  const socket = placeId(execution === "pane" ? env.HERDR_SOCKET_PATH : env.HC_TERMINAL_SOCKET);
  return { in: execution, id, ...(socket ? { session: createHash("sha256").update(socket).digest("hex").slice(0, 12) } : {}) };
};
import { fields } from "../platform/fields.ts";
type Place = ReturnType<typeof leadPlace> | undefined;
export const samePlace = (saved: unknown, b: Place) => {
  const a = fields(saved);
  return !!b && a.in === b.in && a.id === b.id && (a.session ?? null) === (b.session ?? null);
};

// Where the lead is, said the same way in every answer a lead reads first (dispatch, launch, wait, workers, doctor),
// from the one rule above: a lead does not test its own environment. What follows a worker is the same two commands
// wherever it runs, and the answer says them.
const WHERE = {
  pane: { lead: "a herdr pane", workers: "each worker runs in a herdr pane beside you" },
  terminal: { lead: "a terminal of the Herdr app (herdr-core)", workers: "each worker runs in a tab of its own" },
  headless: { lead: "neither herdr nor the Herdr app", workers: "each worker runs headless, with no screen" },
};
export const whereOf = (env: NodeJS.ProcessEnv, enrolled = false) => {
  const execution = executionFor(env, enrolled);
  return { execution, ...WHERE[execution], wait: "routr wait --name <worker>", send: "routr send --name <worker> --kind <fix|other> --task-file <file>" };
};
