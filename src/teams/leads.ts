// The harnesses whose sessions can lead a local team, one entry each: the one place team code learns anything
// about a harness. The shared modules (the project store, members, mail, the tool protocol, a lead's shell)
// name none, and a stored team names one only by its key here. A new lead harness is an entry here, the module
// its `endpoints` loads and the installer its `installer` loads; a harness with no entry still works in a team,
// as a worker (worker-mail).
//   session(env): the session a shell of this harness names when a routr command runs in it, or none where
//     that shell is not a lead's own (a thread the harness started for a subagent). A lead's own launch and
//     wait find its member by it. The names it reads are the worker environment's (shellSession).
//   proof: how a tool call is known to be its session's.
//     held: each session has a tool server of its own, a child of the session's process, which holds the
//       session's address while it lives. That session's hook approves a call, and a wait may stay open.
//     call: sessions may share one tool server, so every call is matched to the hook event of its own session
//       and turn, and no call stays open.
//   spell(session): the one spelling of a session id the harness writes in more than one (Codex: letter case).
//   tool(name): the name its model knows one of routr's team tools by, for what routr tells a lead to use.
//   review: what the person still does in the harness before a registration works there, for guided setup to
//     say beside it. None where registering is enough.
//   endpoints(): its hook and its tool server, loaded when one runs.
//   installer(): what puts its hooks and its server in the harness's own settings and takes them out, for the
//     `team` command, setup and uninstall.
import { shellSession } from "../platform/worker-env.ts";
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
export type Installer = {
  // `status`, `enable` or `disable` in the harness's own settings: what it found or did, in a line.
  configure(action: string, options?: { fromSetup?: boolean }): Promise<{ ok: boolean; text: string }>;
  // Whether a registration is recorded, on or part-way under this home. Throws where it cannot tell.
  registered(root: string): boolean;
};
type Lead = {
  session(env: NodeJS.ProcessEnv): string | undefined;
  proof: "held" | "call";
  spell?(session: string): string;
  tool(name: string): string;
  review?: string;
  endpoints(): Promise<Endpoints>;
  installer(): Promise<Installer>;
};

// How Claude Code and Codex name the tools of an MCP server registered as `routr`.
const mcpTool = (name: string) => "mcp__routr__" + name;
const LEADS: Record<string, Lead> = {
  claude: {
    // Claude Code's own child marker says nothing here: it is set in a lead's own shell too.
    session: (env) => { const [id] = shellSession(env, "claude"); return sessionId(id) ? id : undefined; },
    proof: "held", tool: mcpTool,
    endpoints: async () => (await import("./claude-session.ts")).endpoints,
    installer: async () => (await import("../setup/claude-install.ts")).installer,
  },
  codex: {
    // Codex names the thread and the session it began as: they differ in a thread it started for a subagent.
    session: (env) => {
      const [thread, root] = shellSession(env, "codex").map((id) => id?.toLowerCase());
      return sessionId(thread) && (!root || root === thread) ? thread : undefined;
    },
    proof: "call", tool: mcpTool, review: "review with /hooks",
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
// A member's or a caller's harness, asked of a lead only: one with no entry is no lead's.
export const callProven = (who: { harness?: string }) => leadHarness(who.harness)?.proof === "call";
export const held = (who: { harness?: string }) => leadHarness(who.harness)?.proof === "held";
// A team tool as that lead's model knows it: the bare name where no lead harness is known.
export const leadTool = (harness: string | undefined, name: string) => leadHarness(harness)?.tool(name) ?? name;
