// Plan the two independent Claude settings changes before touching either.
// The caller supplies only the named MCP entry and the saved Routr receipt.
// Even identical entries without a receipt belong to the person.
import { basename, isAbsolute, normalize } from "node:path";
import { referencesCommand } from "./team-files.ts";
import { isDeepStrictEqual } from "node:util";

const events = ["SessionStart", "UserPromptSubmit", "PreToolUse", "SessionEnd"] as const;
type Event = typeof events[number];
type Data = Record<string, unknown>;
// Version 2 names four hook groups. A record of another version claims nothing here: its groups are the person's to check.
type Receipt = { version: 2; binary: string; root: boolean; events: Event[] };
type Input = { binary: string; settings: unknown; server?: unknown; receipt?: unknown; enabled: boolean };
const object = (x: unknown): x is Data => !!x && typeof x === "object" && Object.getPrototypeOf(x) === Object.prototype;
function refuse(): never { throw new Error("team settings unavailable"); }
function group(binary: string, event: Event) {
  return { ...(event === "PreToolUse" ? { matcher: "^mcp__routr__" } : {}),
    hooks: [{ type: "command", command: binary, args: ["team", "claude-hook"], timeout: 5 }] };
}
function related(h: Data) {
  if (h.type !== "command" || typeof h.command !== "string") return false;
  if (referencesCommand(h.command, /\broutr(?:\.exe)?\s+team\s+claude-hook\b/i)) return true;
  return /(?:^|[/\\])routr(?:\.exe)?$/i.test(h.command) && Array.isArray(h.args) &&
    h.args[0] === "team" && h.args[1] === "claude-hook";
}
// Used after a receipt was lost. A reference is enough to stop
// uninstall but never enough to claim ownership or remove anything.
export function referencesTeam(settings: unknown, server: unknown) {
  if (object(server) && Array.isArray(server.args) && server.args[0] === "team" && server.args[1] === "claude-mcp") return true;
  if (!object(settings)) refuse();
  if (!Object.hasOwn(settings, "hooks")) return false;
  if (!object(settings.hooks)) refuse();
  return !teamGroups(settings.hooks).next().done;
}
function* teamGroups(hooks: Data) {
  for (const [name, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) refuse();
    for (const [index, item] of groups.entries()) {
      if (!object(item) || !Array.isArray(item.hooks) || !item.hooks.every(object)) refuse();
      if (item.hooks.some(related)) yield { name, index, item };
    }
  }
}
function proof(value: unknown, binary: string): Receipt {
  if (!object(value) || !Array.isArray(value.events) || typeof value.root !== "boolean") refuse();
  const prior = value.events;
  const receipt: Receipt = { version: 2, binary, root: value.root, events: events.filter(e => prior.includes(e)) };
  if (receipt.root && receipt.events.length !== events.length || !isDeepStrictEqual(receipt, value)) refuse();
  return receipt;
}

export function serverPlan(input: Pick<Input, "binary" | "server" | "receipt">) {
  const { binary } = input;
  if (!isAbsolute(binary) || normalize(binary) !== binary || /[\x00-\x1f\x7f]|\$\{/.test(binary) ||
    basename(binary) !== (process.platform === "win32" ? "routr.exe" : "routr")) refuse();
  const server = { type: "stdio", command: binary, args: ["team", "claude-mcp"], env: {} };
  const prior = input.receipt === undefined ? undefined : proof(input.receipt, binary);
  if (prior ? !isDeepStrictEqual(input.server, server) : input.server !== undefined) refuse();

  return { server, prior };
}

export function teamSettings(input: Input) {
  const { binary, enabled } = input;
  if (typeof enabled !== "boolean") refuse();
  const { server, prior } = serverPlan(input);
  const settings = structuredClone(input.settings);
  if (!object(settings) || enabled && settings.disableAllHooks !== undefined && settings.disableAllHooks !== false) refuse();
  const root = !Object.hasOwn(settings, "hooks");
  const hooks = root ? {} : settings.hooks;
  if (!object(hooks)) refuse();
  const found = new Map<Event, number>();
  for (const { name, index, item } of teamGroups(hooks)) {
    const event = events.find(e => e === name);
    if (!prior || !event || found.has(event) || !isDeepStrictEqual(item, group(binary, event))) refuse();
    found.set(event, index);
  }
  if (prior && found.size !== events.length) refuse();
  if (!enabled) {
    if (prior) {
      for (const event of events) {
        const list = hooks[event], index = found.get(event);
        if (!Array.isArray(list) || index === undefined) refuse();
        list.splice(index, 1);
        if (!list.length && prior.events.includes(event)) delete hooks[event];
      }
      if (!Object.keys(hooks).length && prior.root) delete settings.hooks;
    }
    return { settings };
  }
  if (prior) return { settings, server, receipt: prior };
  const receipt: Receipt = { version: 2, binary, root, events: events.filter(e => !Object.hasOwn(hooks, e)) };
  for (const event of events) {
    const list = hooks[event] ??= [];
    if (!Array.isArray(list)) refuse();
    list.push(group(binary, event));
  }
  settings.hooks = hooks;
  return { settings, server, receipt };
}
