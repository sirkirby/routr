// Ask Codex to edit only the named user keys. The version returned by
// config/read guards the entire batch, including the worker marker.
import { basename, dirname, isAbsolute, join, normalize } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { HARNESSES } from "../harnesses/harnesses.ts";
import { fields } from "../platform/fields.ts";
import { powerShellQuote, quote } from "../platform/herdr.ts";
import { run } from "../platform/processes.ts";
import { home, realOr, writeJsonAtomic } from "../platform/state-files.ts";
import { checkSettingsSize, referencesCommand, object, requireSafe, snapshot, stat, teamServer } from "./team-files.ts";

type Data = Record<string, unknown>;
export type CodexCall = (method: string, params: Data) => Promise<unknown>;
export const codexCall: CodexCall = async (method, params) => {
  const input = [
    { id: 1, method: "initialize", params: { clientInfo: { name: "routr", version: "0" } } },
    { method: "initialized", params: {} }, { id: 2, method, params },
  ].map(o => JSON.stringify(o)).join("\n") + "\n";
  // Only the read is sent twice (the runner's `lost`): a write that was taken and then sent again would be refused for its version.
  const response = await run(HARNESSES.codex.executable, ["app-server", "--stdio"], { input, strictUtf8: true, cwd: home(), timeoutMs: 10000,
    until: out => /"id":\s*2[,}][^\n]*\n/.test(out), ...(method === "config/read" ? { lost: "again" as const } : {}) });
  for (const line of (response ?? "").split("\n")) {
    if (!line) continue;
    const item = fields(JSON.parse(line));
    if (item.id === 2 && !item.method && !item.error && object(item.result)) return item.result;
  }
  throw new Error("Codex settings unavailable");
};

export const codexEvents = ["SessionStart", "UserPromptSubmit", "PreToolUse", "SessionEnd"];
// PowerShell parses a quoted executable alone as a string expression.
export function codexHookCommand(binary: string, windows: boolean) {
  return (windows ? "& " + powerShellQuote(binary) : quote(binary)) + " team codex-hook";
}
function entries(binary: string) {
  const win = process.platform === "win32";
  requireSafe(isAbsolute(binary) && normalize(binary) === binary && basename(binary) === (win ? "routr.exe" : "routr") &&
    !/[\x00-\x1f\x7f]/.test(binary) && (!win || !/["%!^`$&|<>]/.test(binary)));
  const command = codexHookCommand(binary, win);
  const server = { command: binary, args: ["team", "codex-mcp"], env_vars: ["ROUTR_WORKER"] };
  const groups = codexEvents.map(name => ({ name, group: {
    ...(name === "PreToolUse" ? { matcher: "^mcp__routr__" } : {}),
    hooks: [{ type: "command", command, timeout: name === "SessionEnd" ? 3 : 5 }],
  } }));
  return { server, groups };
}

const related = (input: unknown) => {
  const handler = fields(input);
  requireSafe(object(input) && typeof handler.type === "string" &&
    (handler.type !== "command" || typeof handler.command === "string"));
  return [handler.command, handler.commandWindows, handler.command_windows,
    ...(Array.isArray(handler.args) ? handler.args : [])].some(v => typeof v === "string" && referencesCommand(v, /codex-hook/i));
};

export function hasCodexHook(input: unknown) {
  if (input === undefined) return false;
  requireSafe(object(input));
  return Object.values(fields(input)).some(list => Array.isArray(list) && list.some(item => {
    const hooks = fields(item).hooks;
    return Array.isArray(hooks) && hooks.some(related);
  }));
}

// Replacing a whole event list echoes neighboring groups back to Codex.
// An integer outside the safe range may already have lost precision.
function safeNumbers(value: unknown): boolean {
  if (typeof value === "number") return Number.isSafeInteger(value);
  return !value || typeof value !== "object" || Object.values(value).every(safeNumbers);
}

// Codex reads a person's hooks from hooks.json and from config.toml, and warns at every start when one folder has
// hooks in both. So routr's four go where the person's already are: hooks.json when Codex loads their hooks from
// there and none from config.toml, otherwise config.toml. Codex says which it loads (hooks/list): a hooks.json
// it rejects, or an event it does not know, holds no hook for it. A Codex without that answer gets config.toml.
// The receipt keeps the place, since a later hook of theirs can change the answer.
export type HookPlace = "json" | "toml";
async function hookPlace(call: CodexCall, file: string, separate: string): Promise<HookPlace> {
  const listed = fields(await call("hooks/list", { cwds: [home()] }).catch(() => undefined)).data;
  const from = new Set((Array.isArray(listed) ? listed : []).flatMap(entry => {
    const hooks = fields(entry).hooks;
    return Array.isArray(hooks) ? hooks.map(fields).filter(hook => hook.source === "user" && typeof hook.sourcePath === "string")
      .map(hook => realOr(String(hook.sourcePath))) : [];
  }));
  return from.has(realOr(separate)) && !from.has(realOr(file)) ? "json" : "toml";
}

// Never interpret a matching entry as proof that we installed it. Only the
// caller holding a completed receipt may request removal.
export async function codexPlan(call: CodexCall, file: string, binary: string, empty: string[] = [], original?: unknown, place?: HookPlace) {
  const { server, groups } = entries(binary);
  const result = fields(await call("config/read", { includeLayers: true }));
  requireSafe(Array.isArray(result.layers));
  const layers = result.layers.map(fields);
  const user = layers.filter(layer => fields(layer.name).type === "user");
  const layer = user[0], name = fields(layer?.name);
  requireSafe(user.length === 1 && layer && name.file === file && name.profile == null &&
    typeof layer.version === "string" && layer.version.length && !layer.disabledReason && object(layer.config));
  for (const other of layers) {
    if (other === layer) continue;
    const data = fields(other.config);
    requireSafe(teamServer(data.mcp_servers, "codex-mcp", binary, original) === undefined && !hasCodexHook(data.hooks));
  }
  const config = fields(layer.config);
  const separate = join(dirname(file), "hooks.json"), json = snapshot(separate, "~/.codex/hooks.json");
  requireSafe((config.hooks === undefined || object(config.hooks)) && (json.data.hooks === undefined || object(json.data.hooks)));
  const where = place ?? await hookPlace(call, file, separate);
  const hooks = fields(where === "json" ? json.data.hooks : config.hooks), kept = { ...hooks };
  requireSafe(!hasCodexHook(where === "json" ? config.hooks : json.data.hooks));
  const registered = teamServer(config.mcp_servers, "codex-mcp", binary, original);
  const installed = registered !== undefined;
  requireSafe(!installed || isDeepStrictEqual(registered, server));
  const edits: { keyPath: string; value: unknown; mergeStrategy: "replace" }[] = [
    { keyPath: "mcp_servers.routr", value: installed ? null : server, mergeStrategy: "replace" },
  ];
  for (const [event, value] of Object.entries(hooks))
    if (!codexEvents.includes(event)) requireSafe(!hasCodexHook({ [event]: value }));
  for (const { name, group } of groups) {
    const list = hooks[name] === undefined ? [] : hooks[name];
    // Codex reads a group with no hooks as an empty one. What is read from hooks.json is already known to be written back as it was.
    requireSafe(Array.isArray(list) && (where === "json" || safeNumbers(list)) &&
      list.every(item => object(item) && (fields(item).hooks === undefined || Array.isArray(fields(item).hooks))));
    const rest = list.filter(item => !isDeepStrictEqual(item, group));
    requireSafe(list.length === rest.length + Number(installed) && !hasCodexHook({ [name]: rest }));
    const value = installed ? (rest.length || empty.includes(name) ? rest : null) : [...list, group];
    if (where === "toml") edits.push({ keyPath: "hooks." + name, value, mergeStrategy: "replace" });
    else if (value) kept[name] = value; else delete kept[name];
  }
  // Before anything is recorded or written: a hooks.json too large with routr's groups added is refused whole.
  const next = { ...json.data, hooks: kept };
  if (where === "json" && !installed) checkSettingsSize(next);
  return {
    installed,
    place: where,
    empty: codexEvents.filter(name => Array.isArray(hooks[name]) && hooks[name].length === 0),
    // Codex's write goes first: one refused for its version leaves nothing behind in hooks.json.
    async apply() {
      const written = fields(await call("config/batchWrite", { edits, expectedVersion: layer.version, reloadUserConfig: false }));
      requireSafe(written.status === "ok" && written.filePath === file && !written.overriddenMetadata);
      if (where !== "json") return;
      requireSafe(snapshot(separate, "~/.codex/hooks.json").raw === json.raw && !stat(separate + ".tmp." + process.pid));
      writeJsonAtomic(separate, next, { userFile: true, preserveOnError: true, mkdir: false, indent: 2 });
    },
  };
}
