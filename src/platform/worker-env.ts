// The environment a harness or a worker process gets, and nothing else: the lead's session variables and the W3C
// trace-context carriers taken out of what a harness inherits, the carriers checked and handed on (and the warnings when
// they are not), the config locations, and what each backend adds on top: a headless turn, a terminal worker's runner,
// a pane routr splits. The pane, headless and terminal backends all build their workers' environments here.
import { warning } from "../cli/warnings.ts";
import { OWN_FOLDERS, locations } from "./config-locations.ts";
import { leadSession } from "../observability/trace-context.ts";

// A variable by name, case-insensitively, as Windows' environment is.
type Env = NodeJS.ProcessEnv;
type Platform = NodeJS.Platform;
export type Overlay = Record<string, string | null | undefined>;
type Launch = { name?: string; lead?: string | null };
type Carrier = keyof typeof CARRIER_MAX;
type Found = { carriers: Partial<Record<Carrier, string>>; withheld: Carrier[]; baggage?: "full" | "replaced"; launchSpan?: boolean };
type Pane = string | null | undefined;
type Output = { start: { env: Overlay }; warnings: string[] };
export const envGet = (env: Env, name: string) => { const k = Object.keys(env).find((key) => key.toLowerCase() === name.toLowerCase()); return k ? env[k] : undefined; };

// The environment for harness reads, detached routr jobs, and headless turns (through workerEnv): routr's own,
// without the trace-context carriers (below), and without herdr's pane variables (HERDR_ENV, HERDR_SOCKET_PATH,
// HERDR_PANE_ID, ...). A harness inherits them, and herdr's integration hooks in
// that harness (e.g. ~/.claude/hooks/herdr-agent-state.sh, which acts only when all three are set) would report
// routr's few-second read as an agent session in the user's pane. routr's own herdr calls keep them to find the
// session. Windows names are case-insensitive, hence /i.
// The lead's own session variables go too: CLAUDECODE and Claude Code's session and messaging ones make a Claude that
// routr starts take itself for a child of the lead's session, and CODEX_THREAD_ID ties a Codex to the lead's thread
// (measured 2026-10-21: a child otherwise inherited the lead identity). Herdr 0.9.5 binary strings list the eight pane
// names: config (HERDR_CONFIG_PATH, HERDR_HOME, HERDR_LOG) must stay so server and clients use the same settings.
// herdr-core's three terminal names go the same way (seen in an app terminal, hc 0.1.17, 2026-11-03); HC_SESSION, which
// chooses a core, stays. routr's own hc calls keep them (hc.ts).
// The other harness session names were checked in vendor source and installed binaries
// 2026-10-24 (versions and sources in docs/harnesses.md). Exact names, not harness prefixes: sign-in, provider
// and config settings (CLAUDE_CODE_OAUTH_TOKEN, CLAUDE_CODE_USE_BEDROCK, CODEX_HOME, …) stay.
const LEAD_SESSION = /^(?:ROUTR_TEAM_PROJECT|HERDR_(?:ENV|SOCKET_PATH|CLIENT_SOCKET_PATH|SESSION|BIN_PATH|WORKSPACE_ID|TAB_ID|PANE_ID)|HC_(?:TERMINAL_ID|TERMINAL_SOCKET|SCOPE)|CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_CODE_(?:ENTRYPOINT|EXECPATH|SESSION_ID|SESSION_ATTENDED|CHILD_SESSION|BRIDGE_SESSION_ID|MESSAGING_SOCKET|MESSAGING_TOKEN|SSE_PORT)|CODEX_THREAD_ID|CODEX_SESSION_ID|CODEX_TOOL_CALL_ID|CODEX_SANDBOX|CODEX_SANDBOX_NETWORK_DISABLED|CURSOR_CONVERSATION_ID|CURSOR_REQUEST_ID|CURSOR_AGENT|CURSOR_ASKPASS_SOCKET|CURSOR_ASKPASS_SECRET|CURSOR_AGENT_STORE_FILES_DIR|CURSOR_AGENT_STORE_SHARED_PATHS|CURSOR_SANDBOX|AGENT_TRANSCRIPTS|ANTIGRAVITY_CONVERSATION_ID|KIRO_SESSION_ID)$/i;
// Of those, the names by which each harness says which session a command runs in. A shell that has one was started
// by that harness, whatever else it inherited: the harnesses whose session a shell names, by registry key.
// Grok Build names its own beside the Cursor one, and routr leaves that one in what it starts (docs/harnesses.md).
// Codex names the thread first, then the session it began as. A shell naming two different
// sessions cannot identify one lead.
const SHELL_SESSION: Record<string, string[]> = {
  claude: ["CLAUDE_CODE_SESSION_ID"], codex: ["CODEX_THREAD_ID", "CODEX_SESSION_ID"], grok: ["CURSOR_CONVERSATION_ID", "GROK_SESSION_ID"],
  agy: ["ANTIGRAVITY_CONVERSATION_ID"], kiro: ["KIRO_SESSION_ID"],
};
export const shellHarness = (value: unknown): value is string => typeof value === "string" && Object.hasOwn(SHELL_SESSION, value);
export const shellHarnesses = (env: NodeJS.ProcessEnv) => Object.keys(SHELL_SESSION).filter((h) => SHELL_SESSION[h].some((name) => envOn(env, name)));
// What a shell says of one harness's session: the value of each of that harness's names, in the order above.
export const shellSession = (env: NodeJS.ProcessEnv, harness: string) => (Object.hasOwn(SHELL_SESSION, harness) ? SHELL_SESSION[harness]! : []).map((name) => envOn(env, name));

// W3C trace context, as OpenTelemetry's "environment variables as context propagation carriers" names it: routr hands
// the carriers in its own environment on to workers, unchanged but for two BAGGAGE members a launch sets (launchFound).
// This transport boundary checks opaque strings, and splits BAGGAGE into its members only to set those two; traces owns
// TRACEPARENT's parsing and sampled launch parentage. Harness reads and detached routr jobs get none (harnessEnv); a
// worker start adds the checked ones back (workerEnv).
export const CARRIERS: Carrier[] = ["TRACEPARENT", "TRACESTATE", "BAGGAGE"];
const CARRIER = new RegExp(`^(?:${CARRIERS.join("|")})$`, "i");
// routr's own limit on what it hands on, not the W3C grammar: printable ASCII and horizontal tab (Baggage's optional
// whitespace; nothing in the three formats needs more), so no control character reaches a child's environment or
// herdr's argv. Bytes: room for later traceparent versions, W3C's minimum tracestate to propagate, and W3C's minimum
// baggage size, taken here as routr's maximum.
export const CARRIER_MAX = Object.freeze({ TRACEPARENT: 512, TRACESTATE: 512, BAGGAGE: 8192 });
const CARRIER_TEXT = /^[\t\x20-\x7e]*$/;
// Shown in output where a carrier stands: its value never is.
export const FORWARDED = "<forwarded>";
// { carriers, withheld }: those within the limits, by name, and the names of those present but outside them.
// `present(v)` says whether a value counts as there at all. Checked by character first, so a length is a count of bytes.
const checked = (get: (name: Carrier) => unknown, present: (value: unknown, name: Carrier) => boolean = (v) => v != null && v !== "") => {
  const carriers: Found["carriers"] = {}, withheld: Carrier[] = [];
  for (const name of CARRIERS) {
    const v = get(name);
    if (!present(v, name)) continue;
    if (typeof v === "string" && v !== "" && CARRIER_TEXT.test(v) && v.length <= CARRIER_MAX[name]) carriers[name] = v; else withheld.push(name);
  }
  return { carriers, withheld };
};
// The carriers in an environment: by exact name, and case-insensitively on Windows, as its environment is. An empty
// value is absent, as an unset variable.
// A variable as this platform reads it: by its exact name, and in any case on Windows.
export const envOn = (env: Env, name: string, platform = process.platform) => (platform === "win32" ? envGet(env, name) : env[name]);
export const carriersFrom = (env = process.env, { platform = process.platform } = {}) => checked((n) => envOn(env, n, platform));
// The two BAGGAGE members a launch sets, the GenAI attributes routr's own spans carry: the lead's session, as the
// command's span reads it (trace-context's leadSession), and the worker's own name. A worker that launches a worker
// names itself, not its own lead. Each value is written as it is: a session id routr accepts is lower-case hex and
// dashes, and a worker name lower-case letters, digits, `_` and `-`, all W3C baggage-octets, so nothing needs
// percent-encoding. A value outside them is left out (a guard: neither grammar admits one).
export const BAGGAGE_MEMBERS = Object.freeze({ lead: "gen_ai.conversation.id", name: "gen_ai.agent.name" });
const BAGGAGE_OCTETS = /^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]+$/;
// A list member's key: what comes before its `=` (or a property's `;`), without the optional whitespace around it.
const memberKey = (member: string) => member.split(/[=;]/, 1)[0].replace(/^[ \t]+|[ \t]+$/g, "");
// The carriers a launch hands its worker: those in its environment within the limits (carriersFrom), with BAGGAGE
// naming the worker (`name`) and, when routr knows it, its lead's session (from the lead's harness environment, else
// `lead`, the --lead-session given). An inherited member of either key is replaced, so routr's knowledge of the lead
// wins over an inherited conversation id; every other inherited member is kept as it was, in its order, after routr's
// two (first, so a reader that keeps only the leading members still has them). With no lead session known, an inherited
// conversation member passes as it came. An inherited BAGGAGE outside the limits is replaced by routr's members alone
// (`baggage: "replaced"`); one that routr's members would take past a limit (its bytes, or the 180 members the W3C
// grammar allows a baggage-string) is passed as it was (`baggage: "full"`). An inherited member is not checked against
// that grammar: one that was not valid stays as it came.
export const BAGGAGE_MEMBERS_MAX = 180;
const launchMembers = (env: Env, { lead, name }: Launch = {}) => {
  const pairs: [string, unknown][] = [[BAGGAGE_MEMBERS.lead, leadSession(env, lead)], [BAGGAGE_MEMBERS.name, name]];
  return pairs.filter((pair): pair is [string, string] => typeof pair[1] === "string" && BAGGAGE_OCTETS.test(pair[1]));
};
// What a pane's screen is redacted of beside the whole carriers: each member a launch sets, and the lead's session id
// on its own, since a shell's startup line may print the members apart, and a pane split by an earlier launch holds
// them beside other inherited members than this launch's.
export const launchMemberValues = (env = process.env, o: Launch = {}) => launchMembers(env, o).flatMap(([k, v]) => (k === BAGGAGE_MEMBERS.lead ? [`${k}=${v}`, v] : [`${k}=${v}`]));
export function launchFound(env = process.env, { lead, name }: Launch = {}, { platform = process.platform } = {}): Found {
  const found = carriersFrom(env, { platform });
  const ours = launchMembers(env, { lead, name });
  if (!ours.length) return found;
  const keys = ours.map(([k]) => k), inherited = found.carriers.BAGGAGE ?? "";
  const members = [...ours.map(([k, v]) => `${k}=${v}`), ...inherited.split(",").filter((m) => m.trim() !== "" && !keys.includes(memberKey(m)))], value = members.join(",");
  if (value.length > CARRIER_MAX.BAGGAGE || members.length > BAGGAGE_MEMBERS_MAX) return { ...found, baggage: "full" };
  const replaced = found.withheld.includes("BAGGAGE");
  return { carriers: { ...found.carriers, BAGGAGE: value }, withheld: found.withheld.filter((n) => n !== "BAGGAGE"), ...(replaced ? { baggage: "replaced" } : {}) };
}
// The carriers a worker was saved with (headless worker.json), checked again on every load: only the three names, and
// only own keys; anything else in the object is ignored. Only an absent key is absent: launch saves no other kind, so
// one present that is not a non-empty string (null, "", a number) was changed since, and is withheld and named.
const own = (saved: unknown, n: string): saved is Record<string, unknown> => !!saved && typeof saved === "object" && !Array.isArray(saved) && Object.hasOwn(saved, n);
export const savedCarriers = (saved: unknown) => checked((n) => (own(saved, n) ? saved[n] : undefined), (_v, n) => own(saved, n));
// Every carrier value present in an environment, within routr's limits or not: what pane text is redacted of.
export const carrierValues = (env = process.env, { platform = process.platform } = {}) => CARRIERS.map((n) => envOn(env, n, platform)).filter((v): v is string => typeof v === "string" && v !== "");
// Pane text (a screen routr returns) with each of `values` replaced by a fixed placeholder. A pane wraps a long line at
// its width, and a terminal may show a TAB as spaces: a value is matched across line breaks, a TAB as spaces too.
// A value split by anything else the screen drew (a colour code inside it) is not matched.
export const CARRIER_SHOWN = "<carrier>";
export function redactCarriers(text: string, values?: string[]) {
  if (typeof text !== "string" || !values?.length) return text;
  // Longest first, so a value inside another is not replaced in part.
  for (const v of [...values].sort((a, b) => b.length - a.length)) {
    const pattern = [...v].map((c) => (c === "\t" ? "[\t ]+" : c.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&"))).join("(?:\r?\n)?");
    text = text.replace(new RegExp(pattern, "g"), CARRIER_SHOWN);
  }
  return text;
}
// git rev-parse --local-env-vars, plus GIT_CEILING_DIRECTORIES so a caller cannot stop checkout discovery,
// less GIT_CONFIG_COUNT so settings such as safe.directory still reach Git. A hook's index or work tree
// would direct even git -C and a worker's own commits to the wrong checkout.
const GIT_OVERRIDES = new Set([
  "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CEILING_DIRECTORIES", "GIT_COMMON_DIR", "GIT_CONFIG",
  "GIT_CONFIG_PARAMETERS", "GIT_DIR", "GIT_GRAFT_FILE", "GIT_IMPLICIT_WORK_TREE", "GIT_INDEX_FILE",
  "GIT_NO_REPLACE_OBJECTS", "GIT_OBJECT_DIRECTORY", "GIT_PREFIX", "GIT_REPLACE_REF_BASE",
  "GIT_SHALLOW_FILE", "GIT_WORK_TREE",
]);
export const gitOverride = (key: string) => GIT_OVERRIDES.has(key.toUpperCase());
export const harnessEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k]) => !LEAD_SESSION.test(k) && !CARRIER.test(k) && !gitOverride(k)));
// What every worker routr starts finds in its own shell: that it is one, its name, and the id of the record its launch
// wrote. A routr command the worker runs (its mail) says who it is with these, and the command checks them against that
// record. Kept outside trace context so a full BAGGAGE or missing lead id cannot crowd them out. No value is a secret:
// the record is the proof, and it is the user's own file.
export type WorkerId = { name: string; id: string; team_project?: unknown };
export const workerMarker = ({ name, id, team_project }: WorkerId) => ({
  ROUTR_WORKER: "1", ROUTR_WORKER_NAME: name, ROUTR_WORKER_RUN: id,
  ...(typeof team_project === "string" && /^[a-f0-9]{64}$/.test(team_project) && { ROUTR_TEAM_PROJECT: team_project }),
});
// Every headless start, including a resumed holder. Apply the marker
// last with the same case rules as terminal workers.
export const workerEnv = (worker: WorkerId, carriers: unknown, extra: Env = {}, env = process.env, account: Overlay | null = null, { platform = process.platform } = {}) =>
  layered(platform, harnessEnv(env), savedCarriers(carriers).carriers, extra, account ?? {}, workerMarker(worker));

// Where a harness finds its sign-in and settings. A worker in a herdr-core terminal starts from the core's environment,
// not its lead's (measured 2026-11-03, hc 0.1.17: variables set on the `hc run` client did not arrive), so a lead on a
// sandboxed account would get workers on the core's account without these. Exactly these names, only when the caller
// set them, saved with the worker and checked again on every load. Paths: no key or token is among them.
// ROUTR_HOME goes with them: where routr keeps its own folders (state-files.ts), so a routr command the worker runs
// reads the settings and writes the ledger its lead's does.
export { OWN_FOLDERS, CONFIG_LOCATIONS } from "./config-locations.ts";
export const configLocations = (env = process.env, { platform = process.platform } = {}) => locations((n) => envOn(env, n, platform), platform);
export const savedConfigLocations = (saved: unknown, { platform = process.platform } = {}) => locations((n) => (own(saved, n) ? saved[n] : undefined), platform);
// A record that holds a ROUTR_HOME routr would refuse: its worker is not started. Left out, the worker's own routr
// commands would use the core's folders, or the home folder's, where its lead's are neither.
export const savedOwnFoldersUnusable = (saved: unknown, { platform = process.platform } = {}) => Boolean(own(saved, OWN_FOLDERS)) && savedConfigLocations(saved, { platform })[OWN_FOLDERS] === undefined;
// A later layer wins its name; on Windows names differ only by case, so the name it replaces goes too.
// A name a layer holds as null is removed, and nothing put in its place: the process must not have it (an extra
// account's).
const layered = (platform: Platform, ...layers: Overlay[]) => {
  const out: Env = {}, names = new Map<string, string>();
  for (const layer of layers) for (const [k, v] of Object.entries(layer)) {
    const key = platform === "win32" ? k.toUpperCase() : k;
    const previous = names.get(key);
    if (previous !== undefined) delete out[previous];
    if (v === null) continue;
    names.set(key, k); out[k] = v;
  }
  return out;
};
// An extra account's variables (harnesses' accountAt) over an environment: its folder variable in place of the same
// name in any case on Windows, or that name removed. Without one, the environment given, untouched.
export const accountEnv = (env: Env, account: Overlay | null | undefined, { platform = process.platform } = {}) => (account ? layered(platform, env, account) : env);
// Those variables as output shows them: a folder as FORWARDED, a removed name as null.
export const accountShownEnv = (account?: Overlay | null) => Object.fromEntries(Object.entries(account ?? {}).map(([k, v]) => [k, v === null ? null : FORWARDED]));
// A terminal worker's environment, as its runner builds it inside the terminal. The terminal's own, through harnessEnv,
// so a lead's identity a core picked up from the shell it started in is gone. Then the runner's own terminal names put
// back: they are this terminal's, not the lead's, and an `hc` command the harness runs names it by them. Then only what launch saved: the
// checked carriers, the config locations, the extra account's variables and the subagent fallbacks.
// An extra account's folder wins over the caller's config location. Nothing else of the caller's reaches it.
const TERMINAL_OWN = ["HC_TERMINAL_ID", "HC_TERMINAL_SOCKET", "HC_SCOPE"];
export const terminalEnv = ({ worker, carriers, config, fallbacks = {}, account = {} }: { worker: WorkerId; carriers?: unknown; config?: unknown; fallbacks?: Env; account?: Overlay }, env = process.env, { platform = process.platform } = {}) => {
  const mine = Object.fromEntries(TERMINAL_OWN.map((n) => [n, envOn(env, n, platform)]).filter(([, v]) => typeof v === "string" && v !== ""));
  // routr's own folders are the lead's or the default, never the core's: the worker's record is in its lead's,
  // and its own routr commands find it only there.
  return layered(platform, harnessEnv(env), mine, savedCarriers(carriers).carriers, { [OWN_FOLDERS]: null }, savedConfigLocations(config, { platform }), account, fallbacks, workerMarker(worker));
};

// The warnings for carriers a launch could not hand on: each withheld carrier by name and limit, never its value. A
// TRACEPARENT out of limits under a routr launch span is replaced by that span (traces' launchCarriers says which).
export const carrierWithheld = (name: Carrier) => warning("carrier_withheld", `${name} was not passed to the worker: routr passes it only when it is at most ${CARRIER_MAX[name]} bytes of printable ASCII or tabs`);
// BAGGAGE that launchFound could not name the worker in, or replaced, is said by a fixed warning, never with a value.
export const launchCarrierWarnings = (found: Found) => [...found.withheld.map((n) => found.launchSpan && n === "TRACEPARENT"
  ? warning("launch_parent_replaced", "The inherited TRACEPARENT exceeded routr's forwarding limits; the worker gets this routr launch span instead")
  : carrierWithheld(n)),
...(found.baggage === "replaced" ? [warning("baggage_replaced", `The inherited BAGGAGE exceeded routr's forwarding limits and was not passed to the worker; routr's members are set alone: ${BAGGAGE_MEMBERS.name}, and ${BAGGAGE_MEMBERS.lead} when routr knows its lead's session`)] : []),
...(found.baggage === "full" ? [warning("baggage_unnamed", `routr's members (${BAGGAGE_MEMBERS.lead}, ${BAGGAGE_MEMBERS.name}) were not set in the worker's BAGGAGE: with them the inherited value would pass a limit (${CARRIER_MAX.BAGGAGE} bytes, ${BAGGAGE_MEMBERS_MAX} members), so it is left as it was inherited`)] : [])];

// Trace-context carriers reach only a pane launch splits (herdr's `pane split --env`), beside the caller or in a new
// worktree. In an existing pane (--pane, an adopted agent) this fixed warning says the launch passed none: never that the
// worker has none (a --pane rerun into a pane routr split already has them in its shell), and never with a value.
const PASSED_NONE = (names: string[]) => `This launch passed none of ${names.join(", ")} to the worker: an existing pane keeps the environment its shell, or the agent already running there, started with, and routr never types a carrier into a shell`;
// Like carriers, fallback environment enters only a pane we create, never an assignment in an existing shell;
// a --pane retry keeps the environment that its original split supplied and applies nothing again.
const paneFallbacks = (pane: Pane, out: Output, fallbackEnv: Env) => {
  if (!pane) return fallbackEnv;
  for (const k of Object.keys(fallbackEnv)) delete out.start.env[k];
  if (Object.keys(fallbackEnv).length) out.warnings.push(warning("subagent_fallback_not_passed", "This launch passed no subagent environment fallback to the existing pane; its shell or agent keeps the environment it started with, including any fallback from the original split on a retry."));
  return {};
};
// The carriers this launch hands on: a pane it splits (beside the caller, or in a worktree) gets the ones within
// routr's limits, with a warning for each withheld; an existing pane gets none, said once. Only names and FORWARDED
// reach the output.
const paneCarriers = (pane: Pane, out: Output, found: Found) => {
  if (!pane) {
    out.warnings.push(...launchCarrierWarnings(found));
    out.start.env = { ...out.start.env, ...Object.fromEntries(Object.keys(found.carriers).map((k) => [k, FORWARDED])) };
    return found.carriers;
  }
  const present = CARRIERS.filter((n) => Object.hasOwn(found.carriers, n) || found.withheld.includes(n));
  if (present.length) out.warnings.push(warning("carriers_not_passed", found.launchSpan
    ? "This launch did not pass its routr launch span or carriers to the worker: an existing pane keeps the environment its shell, or the agent already running there, started with, and routr never types a carrier into a shell"
    : PASSED_NONE(present)));
  return {};
};
// ROUTR_HOME for a pane worker. A pane's shell starts from herdr's environment, not the lead's, so a pane this launch
// splits is given the lead's; an existing pane keeps what its shell has, said once, like a carrier.
const paneOwnFolders = (pane: Pane, out: Output, env: Env, platform: Platform) => {
  const dir = configLocations(env, { platform })[OWN_FOLDERS];
  if (!dir) return {};
  if (!pane) { out.start.env = { ...out.start.env, [OWN_FOLDERS]: FORWARDED }; return { [OWN_FOLDERS]: dir }; }
  out.warnings.push(warning("routr_home_not_passed", `This launch did not pass ${OWN_FOLDERS} to the worker: an existing pane keeps the environment its shell, or the agent already running there, started with, so a routr command the worker runs uses the folders that environment names`));
  return {};
};
// A pane worker's environment, for the split that makes its pane: `carried`, the carriers (`found`, as traces'
// launchCarriers gives them), and `extraEnv`, what its plan gives it there (subagent fallbacks, an effort) and the
// lead's ROUTR_HOME. Both are empty for an existing pane (launch --pane), while `fallbacks` is always what the plan had
// to give. Updates the answer's warnings and marks carriers and ROUTR_HOME shown in `out.start.env` as FORWARDED.
export const paneEnv = ({ worker, pane, found, plan, env = process.env, platform = process.platform }: { worker: WorkerId; pane?: Pane; found: Found; plan: Env; env?: Env; platform?: Platform }, out: Output) => {
  const carried = paneCarriers(pane, out, found);
  const extraEnv = { ...paneFallbacks(pane, out, plan), ...paneOwnFolders(pane, out, env, platform) };
  // A split sets the marker on its shell. Never type it into an existing pane: a worker there has none,
  // and so no mail with its lead.
  if (!pane) {
    Object.assign(out.start.env, workerMarker(worker));
    Object.assign(extraEnv, workerMarker(worker));
  }
  return { carried, extraEnv, fallbacks: plan };
};
