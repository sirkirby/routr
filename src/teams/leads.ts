// Optional hook and MCP integrations. Every harness with a shell session can lead by command.
//   proof: how a tool call is known to be its session's.
//     held: each session has a tool server of its own, a child of the session's process, which holds the
//       session's address while it lives. That session's hook approves a call, and a wait may stay open.
//     call: sessions may share one tool server, so every call is matched to the hook event of its own session
//       and turn, and no call stays open.
//   spell(session): the one spelling of a session id the harness writes in more than one (Codex: letter case).
//   review: what the person still does in the harness before a registration works there, for guided setup to
//     say beside it. None where registering is enough.
//   endpoints(): its hook and its tool server, loaded when one runs.
//   installer(): what puts its hooks and its server in the harness's own settings and takes them out, for installation and removal.
import { sessionId } from "./session-event.ts";

export type Options = { env?: NodeJS.ProcessEnv; clock?: () => number };
// What a session's tool server answers with. Undefined from invoke: the call is refused.
export type Connection = {
  available(): Promise<boolean>;
  invoke(name: unknown, input: unknown, meta: unknown, signal: AbortSignal): Promise<unknown>;
  disconnect?(): Promise<void>;
};
export type Endpoints = {
  // One hook event: answered through `deliver`, or not at all.
  hook(cwd: string, event: unknown, deliver: (result: object) => Promise<void>, options?: Options): Promise<unknown>;
  // The tool server of one input stream, or none where no lead is. `opening` ends with the stream.
  server(cwd: string, options: Options | undefined, opening: AbortSignal): Promise<{ connect(signal: AbortSignal): Promise<Connection | undefined> } | undefined>;
};
// `turned_off`: the person disabled a routr hook in Codex. Their choice, so it asks for nothing, and it never hides a
// hook that still needs allowing or a registration that needs repair.
export type HookTrust = "allowed" | "not_allowed" | "changed" | "turned_off" | "unknown";
// Only routr's own event names cross from the settings check to the local reminder.
export type HookReview = { trust: HookTrust; waiting: string[]; unknown: string[] };
export type RegistrationCheck = { hooks?: "current" | "missing" | "outdated"; mcp?: "present" | "missing"; hook_trust?: HookTrust };
export type Installer = {
  configure(action: "wire" | "diagnose" | "inspect" | "remove", options?: { binary?: string; missing?: boolean; check?: () => Promise<boolean> }): Promise<RegistrationCheck & {
    ok: boolean; text: string; changed?: boolean; skipped?: boolean; next?: string; manual?: string[];
  }>;
};
type Lead = {
  proof: "held" | "call";
  spell?(session: string): string;
  review?: string;
  endpoints(): Promise<Endpoints>;
  installer(): Promise<Installer>;
};

const reviewCodex = "open Codex, review routr's hooks with /hooks and start a fresh session.";
export const codexReviewWarning = "Codex needs permission to run routr's hooks — " + reviewCodex;
const LEADS: Record<string, Lead> = {
  claude: {
    proof: "held",
    endpoints: async () => (await import("./claude-session.ts")).endpoints,
    installer: async () => (await import("../setup/claude-install.ts")).installer,
  },
  codex: {
    proof: "call", review: "Please " + reviewCodex,
    spell: (session) => sessionId(session) ? session.toLowerCase() : session,
    endpoints: async () => (await import("./codex-session.ts")).endpoints,
    installer: async () => (await import("../setup/codex-install.ts")).installer,
  },
};

export const leadHarnesses = () => Object.keys(LEADS);
// A lead harness's hook and tool server, loaded, and whether its sessions may share one server. An entry point
// loads it before it touches its input: nothing is then awaited between reading a hook's event and answering
// it, or between a server's start and its first read.
export type Loaded = { endpoints: Endpoints; shared: boolean };
export async function loadLead(id: unknown): Promise<Loaded | undefined> {
  const lead = leadHarness(id);
  return lead && { endpoints: await lead.endpoints(), shared: lead.proof === "call" };
}
export const leadHarness = (id: unknown): Lead | undefined => typeof id === "string" && Object.hasOwn(LEADS, id) ? LEADS[id] : undefined;
// How this harness proves an MCP call, where it has that integration.
export const held = (who: { harness?: string }) => leadHarness(who.harness)?.proof === "held";
