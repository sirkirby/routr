// Optional hook and MCP integrations. Every harness with a shell session can lead by command.
//   server: a session can hold a connection across a clear, or several sessions can share one server
//     which looks up the lead on each call and answers without holding a wait open. A call to a held server
//     names no session, so that harness also has a hook on routr's tool calls, which says whose call it is.
//   spell(session): the one spelling of a session id the harness writes in more than one (Codex: letter case).
//   review: what the person still does in the harness before a registration works there, for guided setup to
//     say beside it. None where registering is enough.
//   endpoints(): its hook and its tool server, loaded when one runs.
//   installer(): what puts its hooks and its server in the harness's own settings and takes them out, for installation and removal.
import { sessionId } from "./session-event.ts";

// `program`: the file a tool server runs from, when it is not this process's own (a test's stand-in).
export type Options = { env?: NodeJS.ProcessEnv; clock?: () => number; deadline?: number; program?: string };
// What a session's tool server answers with. Undefined from invoke: the call is refused.
export type Connection = {
  available(): Promise<boolean>;
  invoke(name: unknown, input: unknown, meta: unknown, signal: AbortSignal): Promise<unknown>;
  disconnect?(): Promise<void>;
};
export type Endpoints = {
  // One hook event: answered through `deliver`, or not at all.
  hook(cwd: string, event: unknown, deliver: (result: object) => Promise<void>, options?: Options): Promise<unknown>;
  // The tool server of one input stream, or none where no lead is.
  server(cwd: string, options?: Options): Promise<{ connect(signal: AbortSignal): Promise<Connection | undefined> } | undefined>;
};
// `turned_off`: the person disabled a routr hook in Codex. Their choice, so it asks for nothing, and it never hides a
// hook that still needs allowing or a registration that needs repair.
export type HookTrust = "allowed" | "not_allowed" | "changed" | "turned_off" | "unknown";
// Only routr's own event names cross from the settings check to the wiring report and local reminder.
export type HookReview = { trust: HookTrust; waiting: string[]; unknown: string[] };
export type RegistrationCheck = { hooks?: "current" | "missing" | "outdated"; mcp?: "present" | "missing"; hook_trust?: HookTrust; hooks_waiting?: string[] };
export type Installer = {
  configure(action: "wire" | "diagnose" | "inspect" | "remove", options?: { binary?: string; missing?: boolean; check?: () => Promise<boolean> }): Promise<RegistrationCheck & {
    ok: boolean; text: string; changed?: boolean; skipped?: boolean; next?: string; manual?: string[]; entries?: string[]; uncertain?: string[];
  }>;
};
// A hook spends only part of its registered timeout waiting. Leave room for
// process startup and exit, including on the shorter Codex SessionEnd.
const limit = (seconds: number, marginMs: number) => ({ seconds, waitMs: seconds * 1000 - marginMs });
export const hookLimit = limit(5, 1000);
export const codexEndLimit = limit(3, 700);
type Lead = {
  server: "held" | "shared";
  endHookMs?: number; // Where SessionEnd is registered with a shorter timeout.
  spell?(session: string): string;
  review?: string;
  endpoints(): Promise<Endpoints>;
  installer(): Promise<Installer>;
};

const reviewCodex = "Run `codex`, then type `/hooks`. If Codex shows \"Hooks need review\" first, choose \"Review hooks\". Start a fresh Codex session after allowing routr's hooks.";
// Shown to a lead already inside Codex: its person reviews there, so it is not told to run codex.
export const codexReviewWarning = "routr's Codex hooks may still wait for review: ask your person to type `/hooks` in Codex, and to start a fresh session after allowing them.";
const LEADS: Record<string, Lead> = {
  claude: {
    server: "held",
    endpoints: async () => (await import("./claude-session.ts")).endpoints,
    installer: async () => (await import("../setup/claude-install.ts")).installer,
  },
  codex: {
    server: "shared", review: reviewCodex, endHookMs: codexEndLimit.waitMs,
    spell: (session) => sessionId(session) ? session.toLowerCase() : session,
    endpoints: async () => (await import("./codex-session.ts")).endpoints,
    installer: async () => (await import("../setup/codex-install.ts")).installer,
  },
};

export const leadHarnesses = () => Object.keys(LEADS);
// A lead harness's hook and tool server, loaded, and whether its sessions may share one server. An entry point
// loads it before it touches its input: nothing is then awaited between reading a hook's event and answering
// it, or between a server's start and its first read.
export type Loaded = { endpoints: Endpoints; shared: boolean; endHookMs?: number };
export async function loadLead(id: unknown): Promise<Loaded | undefined> {
  const lead = leadHarness(id);
  return lead && { endpoints: await lead.endpoints(), shared: lead.server === "shared", endHookMs: lead.endHookMs };
}
export const leadHarness = (id: unknown): Lead | undefined => typeof id === "string" && Object.hasOwn(LEADS, id) ? LEADS[id] : undefined;
// Whether this harness holds its own server connection.
export const held = (who: { harness?: string }) => leadHarness(who.harness)?.server === "held";
