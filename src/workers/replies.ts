// Worker replies shared by the commands and adapters: active states, how to inspect a process group,
// and the closed vocabulary of send results that may reach the lead.
import { HARNESSES } from "../harnesses/harnesses.ts";
import { runNext } from "../cli/next.ts";

export const RUNNING = new Set(["working", "waiting", "starting"]);
// A process group's members with their command lines, on this system (pgrep's -a lists ancestors on macOS).
export const lookAt = (pg: number) => (process.platform === "darwin" ? `pgrep -lf -g ${pg}` : `pgrep -a -g ${pg}`);

// The holder's replies to a message, and the codes its channel fails with: a closed list. Anything else is one fixed
// code, so no text from outside reaches an answer.
const OTHER = "unrecognised";
const SEND_CODES = new Set(["handed_to_harness", "accepted", "queued", "prompted", "refused", "unknown", "failed"]);
const SEND_WHYS = new Set([
  // the holder's own and its harness adapters' (headless.ts, headless-adapters.ts)
  "empty", "ended", "harness_ended", "harness_not_started", "harness_refused", "next_turn", "no_reply", "no_session", "not_started",
  "not_started_in_time", "not_written", "queue_full", "state_not_written", "stopping", "task_not_written", "unknown_op",
  // no answer at all, and the channel's (channel.ts) and the system's socket codes
  "no_answer", "bad_hello", "bad_request", "client_refused", "failed", "frame_too_large", "frame_unreadable", "handshake_timeout", "no_secret",
  "not_private", "path_too_long", "proto_mismatch", "refused", "server_unproven", "unproven",
  "EACCES", "ECLOSED", "ECONNREFUSED", "ECONNRESET", "ENAMETOOLONG", "ENOENT", "ENOTSOCK", "EPERM", "EPIPE", "ETIMEDOUT"]);
const closed = (set: Set<string>, v: unknown) => (v == null ? undefined : typeof v === "string" && set.has(v) ? v : OTHER);
// A reply as routr can say it: its code and reason from the lists above, and nothing else of it.
type Reply = { code?: unknown; why?: unknown };
export type Sent = { warnings?: string[]; state: "resumed" | "queued" | "delivered" | "unknown" | "refused"; ok: boolean;
  message: { code: string; why?: string }; said: string; next: import("../cli/next.ts").Step[] };
const sentCode = (r: Reply | null | undefined) => { const code = closed(SEND_CODES, r?.code) ?? OTHER, why = closed(SEND_WHYS, r?.why); return { code, ...(why ? { why } : {}) }; };
const SENT: Partial<Record<string, (label: string, why?: string) => string>> = { handed_to_harness: () => "written to the running worker's input (not yet proven read)",
  accepted: () => "taken by the running worker (into its running turn, or as its next)",
  queued: (label, why) => (why === "next_turn" ? "queued: it runs as the worker's next turn, once the running one ends" : `queued: it runs as the worker's next turn, in a new ${label} process on the same session`),
  prompted: () => "the worker resumed its session with it as the next turn" };
// What a send said, for the command to answer: { state, ok, message, said, next }.
export function sentAs(name: string, kind: string, reply: Reply | null | undefined): Sent {
  const message = sentCode(reply), { code, why } = message;
  if (SENT[code]) return { state: code === "prompted" ? "resumed" : code === "queued" ? "queued" : "delivered", ok: true, message,
    said: `${name}: ${SENT[code](HARNESSES[kind as keyof typeof HARNESSES]?.label ?? kind, why)}`, next: [runNext("Wait for this worker's turn to end.", ["routr", "wait", "--name", name])] };
  if (code === "unknown") return { state: "unknown", ok: false, message, said: `whether ${name} took the message is not known (${why ?? "no_answer"})`,
    next: [runNext(`Whether ${name} got the message is not known: look at it before sending it again.`, ["routr", "workers", "--name", name])] };
  return { state: "refused", ok: false, message, said: `${name} did not take the message (${why ?? code})`, next: [] };
}

// Refused before a message went to either screen backend.
export function nothingSent(why: string, next: import("../cli/next.ts").Step[] = [], message = { code: "refused", why: "refused" }): Sent {
  return { state: "refused", ok: false, message, said: `${why}; nothing was sent`, next };
}
