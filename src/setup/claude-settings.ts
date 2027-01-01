// Plan the two independent Claude settings changes before touching either.
// The caller supplies only the named MCP entry and the saved Routr receipt.
// Even identical entries without a receipt belong to the person.
import { basename, isAbsolute, normalize } from "node:path";
import { eventList, sameEvents, events as shared, hookConflict, originalEvents, Problem, referencesHook, unknownRecord, Unverified, unusualBinary, verifyServer } from "./team-files.ts";
import { hookLimit } from "../teams/leads.ts";
import { isDeepStrictEqual } from "node:util";

// Claude Code's server keeps the session name it started with through a resume and gets no session with a
// call: the hook on routr's own tool calls says which session makes each (docs/harnesses.md has the observation).
const events = [...shared, "PreToolUse"];
type Data = Record<string, unknown>;
type Receipt = { version: 2; binary: string; root: boolean; events: string[]; managed?: string[] };
type Input = { binary: string; settings: unknown; server?: unknown; receipt?: unknown; enabled: boolean };
const object = (x: unknown): x is Data => !!x && typeof x === "object" && Object.getPrototypeOf(x) === Object.prototype;
function refuse(why: string, step?: string, whole = false): never { throw new Unverified(why, step, whole); }
const noObject = "~/.claude/settings.json does not hold a JSON object.", badRecord = "Routr's record of what it registered for Claude Code is not one this version wrote.";
const hooksShape = "The hooks section of ~/.claude/settings.json is not in the shape Claude Code documents: each event holds a list of groups, and each group a list of hooks.";
function group(binary: string, event: string) {
  return { ...(event === "PreToolUse" ? { matcher: "^mcp__routr__" } : {}),
    hooks: [{ type: "command", command: binary, args: ["team", "claude-hook"], timeout: hookLimit.seconds }] };
}
function related(h: Data) {
  return h.type === "command" && typeof h.command === "string" && (referencesHook(h.command, h.args, "claude-hook") ||
    Array.isArray(h.args) && h.args[0] === "team" && h.args[1] === "claude-hook");
}
// A reference can identify an outdated registration but never proves ownership.
export function referencesTeam(settings: unknown, server: unknown) {
  if (object(server) && Array.isArray(server.args) && server.args[0] === "team" && server.args[1] === "claude-mcp") return true;
  if (!object(settings)) refuse(noObject);
  if (!Object.hasOwn(settings, "hooks")) return false;
  if (!object(settings.hooks)) refuse(hooksShape);
  return !teamGroups(settings.hooks).next().done;
}
function* teamGroups(hooks: Data) {
  for (const [name, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) refuse(hooksShape);
    for (const [index, item] of groups.entries()) {
      if (!object(item) || !Array.isArray(item.hooks) || !item.hooks.every(object)) refuse(hooksShape);
      if (item.hooks.some(related)) yield { name, index, item };
    }
  }
}
function proof(value: unknown, binary: string): Receipt {
  if (!object(value) || !Array.isArray(value.events) || typeof value.root !== "boolean") throw unknownRecord(badRecord);
  const created = eventList(value.events);
  const managed = value.managed === undefined ? undefined : eventList(value.managed);
  const receipt: Receipt = { version: 2, binary, root: value.root, events: created, ...(managed && { managed }) };
  if (value.binary !== binary) refuse("Routr registered for Claude Code from another place than the routr that is running now.", "Run the routr that registered it, or run routr uninstall with it and install again.", true);
  if (!isDeepStrictEqual(receipt, value) || created.some(e => !(managed ?? originalEvents).includes(e))) throw unknownRecord(badRecord);
  if (!managed && !sameEvents(created, originalEvents.filter(e => value.root || created.includes(e)))) throw unknownRecord(badRecord);
  return receipt;
}

function serverPlan(input: Input) {
  const { binary } = input;
  if (!isAbsolute(binary) || normalize(binary) !== binary || /[\x00-\x1f\x7f]|\$\{/.test(binary) ||
    basename(binary) !== (process.platform === "win32" ? "routr.exe" : "routr")) refuse(unusualBinary, "Install routr with its install script");
  const server = { type: "stdio", command: binary, args: ["team", "claude-mcp"], env: {} };
  const prior = input.receipt === undefined ? undefined : proof(input.receipt, binary);
  verifyServer(input.server, server, !!prior);

  return { server, prior };
}

export function teamSettings(input: Input) {
  const { binary, enabled } = input;
  if (typeof enabled !== "boolean") refuse("Routr was not told whether to add or remove its hooks.");
  const settings = structuredClone(input.settings);
  if (enabled && object(settings) && settings.disableAllHooks === true)
    throw new Problem("All hooks are turned off in Claude Code settings.", "Routr leaves that choice in place.", true);
  const { server, prior } = serverPlan(input);
  if (!object(settings)) refuse(noObject);
  if (enabled && settings.disableAllHooks !== undefined && settings.disableAllHooks !== false) refuse("disableAllHooks in ~/.claude/settings.json is neither true nor false.");
  const root = !Object.hasOwn(settings, "hooks");
  const hooks = root ? {} : settings.hooks;
  if (!object(hooks)) refuse(hooksShape);
  const managed = prior?.managed ?? originalEvents;
  const found = new Map<string, number>();
  for (const { name, index, item } of teamGroups(hooks)) {
    if (!prior || !managed.includes(name) || found.has(name) || !isDeepStrictEqual(item, group(binary, name))) hookConflict();
    found.set(name, index);
  }
  const wanted = enabled ? events : [];
  for (const [event, index] of found) {
    if (wanted.includes(event)) continue;
    const list = hooks[event];
    if (!Array.isArray(list)) refuse(hooksShape);
    list.splice(index, 1);
    if (!list.length && prior?.events.includes(event)) delete hooks[event];
  }
  if (!enabled) {
    if (!Object.keys(hooks).length && prior?.root) delete settings.hooks;
    return { settings };
  }
  const created = events.filter(e => prior?.events.includes(e) || !Object.hasOwn(hooks, e));
  for (const event of events) {
    if (found.has(event)) continue;
    const list = hooks[event] ??= [];
    if (!Array.isArray(list)) refuse(hooksShape);
    list.push(group(binary, event));
  }
  settings.hooks = hooks;
  const receipt: Receipt = { version: 2, binary, root: prior?.root ?? root, events: created,
    ...(prior?.managed || !sameEvents(events, originalEvents) ? { managed: events } : {}) };
  // A crash on either side of the atomic rename must leave proof for either set.
  const writing = prior && !sameEvents(managed, events) ? { ...receipt,
    managed: [...new Set([...managed, ...events])], events: [...new Set([...prior.events, ...created])] } : receipt;
  return { settings, server, receipt, writing };
}
