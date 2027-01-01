// Ask Codex to edit only the named user keys. The version returned by
// config/read guards the entire batch, including the worker marker.
import { basename, dirname, isAbsolute, join, normalize } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { Removals } from "./registration.ts";
import { codexEndLimit, hookLimit, type HookReview } from "../teams/leads.ts";
import { HARNESSES } from "../harnesses/harnesses.ts";
import { fields } from "../platform/fields.ts";
import { powerShellQuote, quote } from "../platform/herdr.ts";
import { run } from "../platform/processes.ts";
import { home, realOr } from "../platform/state-files.ts";
import { changedMeanwhile, events, hookConflict, noAnswer, Problem, verifyServer, writeSettings, referencesHook, object, binaryStep, movedRecord, requireRecord, requireSafe, retryStep, snapshot, teamServer, unusualBinary, Unverified } from "./team-files.ts";

const codexHooksShape = "The hooks in ~/.codex/config.toml or ~/.codex/hooks.json are not in the shape Codex documents: a table of events, each a list of groups, each group with a list of hooks that are tables, and each command hook with a command.";

type Data = Record<string, unknown>;
// Not a Problem on purpose: the hook list falls back on any other error, for a Codex without that request.
const unreadable = (method: string) => new Unverified(`Codex answered routr's ${method} request with an error or in a form routr cannot read.`, "Update Codex");
export type CodexCall = (method: string, params: Data) => Promise<unknown>;
export const codexCall: CodexCall = async (method, params) => {
  const input = [
    { id: 1, method: "initialize", params: { clientInfo: { name: "routr", version: "0" } } },
    { method: "initialized", params: {} }, { id: 2, method, params },
  ].map(o => JSON.stringify(o)).join("\n") + "\n";
  // Only the read is sent twice (the runner's `lost`): a write that was taken and then sent again would be refused for its version.
  const response = await run(HARNESSES.codex.executable, ["app-server", "--stdio"], { input, strictUtf8: true, cwd: home(), timeoutMs: 6500,
    until: out => /"id":\s*2[,}][^\n]*\n/.test(out), ...(method === "config/read" ? { lost: "again" as const } : {}) });
  if (response === null) throw noAnswer("The Codex app server");
  for (const line of response.split("\n")) {
    if (!line) continue;
    let item: Data;
    try { item = fields(JSON.parse(line)); } catch { throw unreadable(method); }
    if (item.id === 2 && !item.method && !item.error && object(item.result)) return item.result;
  }
  throw unreadable(method);
};

// PowerShell parses a quoted executable alone as a string expression.
export function codexHookCommand(binary: string, windows: boolean) {
  return (windows ? "& " + powerShellQuote(binary) : quote(binary)) + " team codex-hook";
}
function entries(binary: string, names: string[]) {
  const win = process.platform === "win32";
  requireSafe(isAbsolute(binary) && normalize(binary) === binary && basename(binary) === (win ? "routr.exe" : "routr") &&
    !/[\x00-\x1f\x7f]/.test(binary) && (!win || !/["%!^`$&|<>]/.test(binary)), unusualBinary + (win ? " On Windows the path may not hold \" % ! ^ ` $ & | < or >." : ""),
    binaryStep);
  const command = codexHookCommand(binary, win);
  const server = { command: binary, args: ["team", "codex-mcp"], env_vars: ["ROUTR_WORKER"] };
  const groups = names.map(name => ({ name, group: {
    ...(name === "PreToolUse" ? { matcher: "^mcp__routr__" } : {}),
    hooks: [{ type: "command", command, timeout: (name === "SessionEnd" ? codexEndLimit : hookLimit).seconds }],
  } }));
  return { server, groups };
}

const related = (input: unknown) => {
  const handler = fields(input);
  requireSafe(object(input) && typeof handler.type === "string" &&
    (handler.type !== "command" || typeof handler.command === "string"), codexHooksShape);
  return [handler.command, handler.commandWindows, handler.command_windows,
    ...(Array.isArray(handler.args) ? handler.args : [])].some(v => typeof v === "string" && referencesHook(v, handler.args, "codex-hook"));
};

export function hasCodexHook(input: unknown) {
  if (input === undefined) return false;
  requireSafe(object(input), codexHooksShape);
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
// hooks in both. So routr's groups go where the person's already are: hooks.json when Codex loads their hooks from
// there and none from config.toml, otherwise config.toml. Codex says which it loads (hooks/list): a hooks.json
// it rejects, or an event it does not know, holds no hook for it. A Codex without that answer gets config.toml.
// The receipt keeps the place, since a later hook of theirs can change the answer.
export type HookPlace = "json" | "toml";
async function listedHooks(call: CodexCall) {
  const listed = fields(await call("hooks/list", { cwds: [home()] }).catch(error => {
    if (error instanceof Problem) throw error;
    return undefined; // older Codex without hooks/list
  })).data;
  return (Array.isArray(listed) ? listed : []).flatMap(entry => {
    const hooks = fields(entry).hooks;
    return Array.isArray(hooks) ? hooks.map(fields).filter(hook => hook.source === "user" && typeof hook.sourcePath === "string") : [];
  });
}
function hookPlace(list: Data[], file: string, separate: string): HookPlace {
  const from = new Set(list.map(hook => realOr(String(hook.sourcePath))));
  return from.has(realOr(separate)) && !from.has(realOr(file)) ? "json" : "toml";
}

// Only after the settings plan has matched the exact groups to the receipt.
// Never infer permission from presence, a neighbor on the same event or a hash.
function hookTrust(list: Data[], file: string, groups: ReturnType<typeof entries>["groups"]): HookReview {
  const path = realOr(file);
  const local = list.filter(h => isAbsolute(String(h.sourcePath)) && realOr(String(h.sourcePath)) === path);
  const states = groups.map(({ name, group }) => {
    const matches = local.filter(h => h.eventName === name[0]!.toLowerCase() + name.slice(1) &&
      h.handlerType === "command" && h.command === group.hooks[0]!.command && (h.matcher ?? undefined) === group.matcher);
    const hook = matches[0];
    if (matches.length !== 1 || hook?.isManaged !== false) return { name, state: "unknown" };
    if (hook.enabled === false) return { name, state: "turned_off" };
    const status = hook.trustStatus;
    return { name, state: hook.enabled === true && (status === "modified" || status === "untrusted" || status === "trusted")
      ? status : "unknown" };
  });
  // A hook the person turned off waits for nobody; the ones still on are judged first.
  const waiting = states.filter(h => h.state === "modified" || h.state === "untrusted").map(h => h.name);
  const unknown = states.filter(h => h.state === "unknown").map(h => h.name);
  const trust = states.some(h => h.state === "modified") ? "changed" : waiting.length ? "not_allowed" :
    unknown.length || !states.length ? "unknown" : states.some(h => h.state === "turned_off") ? "turned_off" : "allowed";
  return { trust, waiting, unknown };
}

type Prior = { empty: string[]; managed: string[]; place: HookPlace; binary: string };

function hookChanges(hooks: Data, where: HookPlace, wire: boolean, prior: Prior | undefined, groups: ReturnType<typeof entries>["groups"]) {
  const names = groups.map(group => group.name), kept = { ...hooks };
  const edits: { keyPath: string; value: unknown; mergeStrategy: "replace" }[] = [];
  for (const [event, value] of Object.entries(hooks))
    if (!names.includes(event) && hasCodexHook({ [event]: value })) hookConflict();
  const empty: string[] = [];
  for (const { name, group } of groups) {
    const list = hooks[name] === undefined ? [] : hooks[name];
    requireSafe(Array.isArray(list) && list.every(item => object(item) &&
      (fields(item).hooks === undefined || Array.isArray(fields(item).hooks))), codexHooksShape);
    const rest = list.filter(item => !isDeepStrictEqual(item, group));
    const found = rest.length !== list.length;
    if (hasCodexHook({ [name]: rest }) || found && (!prior?.managed.includes(name) || list.length !== rest.length + 1)) hookConflict();
    const wanted = wire && events.includes(name);
    if (wanted && (prior?.empty.includes(name) || !prior?.managed.includes(name) && Array.isArray(hooks[name]) && !list.length))
      empty.push(name);
    if (found === wanted) continue;
    const value = wanted ? [...list, group] : rest.length || prior?.empty.includes(name) ? rest : null;
    if (where === "toml") {
      requireSafe(safeNumbers(list), "A hook in ~/.codex/config.toml holds a number that is not a whole number routr can write back exactly.");
      edits.push({ keyPath: "hooks." + name, value, mergeStrategy: "replace" });
    } else if (value) kept[name] = value; else delete kept[name];
  }
  return { kept, empty, edits };
}

// When the CLI or its TOML entries are gone, the receipt still identifies
// the exact groups routr wrote directly in JSON.
export function removeJsonHooks(file: string, binary: string, prior: Prior) {
  requireRecord(prior.place === "json", "Codex");
  if (prior.binary !== binary) throw movedRecord("Codex");
  const read = () => snapshot(file, "~/.codex/hooks.json");
  const json = read();
  if (!hasCodexHook(json.data.hooks)) return;
  const { kept } = hookChanges(fields(json.data.hooks), "json", false, prior, entries(binary, prior.managed).groups);
  return () => {
    requireSafe(read().raw === json.raw, changedMeanwhile("~/.codex/hooks.json"), retryStep);
    writeSettings(file, json.raw, { ...json.data, hooks: kept });
    requireSafe(!hasCodexHook(read().data.hooks), "~/.codex/hooks.json still holds a routr hook after removal.", "Run routr uninstall again.", true);
  };
}

export async function codexPlan(call: CodexCall, file: string, binary: string, wire: boolean, prior?: Prior,
  { diagnose, removing }: { diagnose?: boolean; removing?: Removals } = {}) {
  const original = prior?.binary;
  const names = [...new Set([...events, ...(prior?.managed ?? [])])];
  const { server, groups } = entries(binary, names);
  const [read, list] = await Promise.all([call("config/read", { includeLayers: true }),
    diagnose ? listedHooks(call).catch(() => null) : undefined]);
  const result = fields(read);
  requireSafe(Array.isArray(result.layers), "Codex did not list its settings files when asked.", "Update Codex");
  const layers = result.layers.map(fields);
  const user = layers.filter(layer => fields(layer.name).type === "user");
  const layer = user[0], name = fields(layer?.name);
  requireSafe(user.length === 1 && layer && name.file === file && name.profile == null &&
    typeof layer.version === "string" && layer.version.length && !layer.disabledReason && object(layer.config),
    "Codex's answer does not show ~/.codex/config.toml as the one user settings file it loads, with a version.",
    "Update Codex and start it once without a profile");
  for (const other of layers) {
    if (other === layer) continue;
    const data = fields(other.config);
    if (teamServer(data.mcp_servers, "codex-mcp", binary, original) !== undefined)
      throw new Problem("Another Codex settings layer defines a server named routr.", "Check the conflicting server before retrying.");
    if (hasCodexHook(data.hooks)) hookConflict();
  }
  const config = fields(layer.config);
  // Codex still honours its older key where the newer one is absent, and lets the newer one win where
  // both are set (measured 2026-12-31, Codex 0.177.4 and 0.180.0).
  const { hooks: on, codex_hooks: older } = fields(config.features);
  if (wire && (on === false || on === undefined && older === false)) return null;
  const registered = teamServer(config.mcp_servers, "codex-mcp", binary, original);
  // A concurrent edit may make hooks.json unreadable after the user layer
  // was written. Its contents cannot undo a verified removal in that layer.
  if (registered === undefined) removing?.confirm("user MCP entry");
  if (removing && prior?.place === "toml" && (config.hooks === undefined || object(config.hooks)) && !hasCodexHook(config.hooks))
    removing.confirm("hooks");
  const separate = join(dirname(file), "hooks.json"), json = snapshot(separate, "~/.codex/hooks.json");
  requireSafe((config.hooks === undefined || object(config.hooks)) && (json.data.hooks === undefined || object(json.data.hooks)), codexHooksShape);
  if (!prior && list === null) throw noAnswer("The Codex hook list");
  const where = prior?.place ?? hookPlace(list ?? await listedHooks(call), file, separate);
  const hooks = fields(where === "json" ? json.data.hooks : config.hooks);
  if (hasCodexHook(where === "json" ? config.hooks : json.data.hooks)) hookConflict();
  const present = registered !== undefined || hasCodexHook(hooks);
  verifyServer(registered, server, !!prior);
  if (present && (!prior || original !== binary)) hookConflict();
  const { kept, empty, edits } = hookChanges(hooks, where, wire, prior, groups);
  const changeJson = !isDeepStrictEqual(hooks, kept);
  const changeHooks = edits.length > 0 || changeJson;
  if (wire !== (registered !== undefined))
    edits.unshift({ keyPath: "mcp_servers.routr", value: wire ? server : null, mergeStrategy: "replace" });
  const unchanged = () => {
    const current = snapshot(separate, "~/.codex/hooks.json");
    if (changeJson) requireSafe(current.raw === json.raw, changedMeanwhile("~/.codex/hooks.json"), retryStep);
    else if (where === "toml" && hasCodexHook(current.data.hooks)) hookConflict();
  };
  return {
    changeHooks, present, server: registered !== undefined, place: where, empty, changed: edits.length > 0 || changeJson,
    hooks: changeHooks ? hasCodexHook(hooks) ? "outdated" as const : "missing" as const : "current" as const,
    async trust(): Promise<HookReview> {
      if (changeHooks || !prior) return { trust: "unknown", waiting: [], unknown: events };
      if (list === null) throw noAnswer("The Codex hook list");
      return hookTrust(list ?? await listedHooks(call), where === "json" ? separate : file, groups.filter(({ name }) => events.includes(name)));
    },
    async apply(confirmed: () => void, removal?: Removals) {
      unchanged();
      if (edits.length) {
        if (registered !== undefined) removal?.start("user MCP entry");
        if (where === "toml" && changeHooks) removal?.start("hooks");
        const written = fields(await call("config/batchWrite", { edits, expectedVersion: layer.version, reloadUserConfig: false }));
        if (written.status !== "ok" || written.filePath !== file || written.overriddenMetadata)
          throw new Problem("Codex did not confirm its settings change.", "Check the Codex user settings and retry after other edits finish.");
        confirmed();
      }
      if (changeJson) {
        unchanged();
        removal?.start("hooks");
        writeSettings(separate, json.raw, { ...json.data, hooks: kept });
        if (removal && !hasCodexHook(snapshot(separate, "~/.codex/hooks.json").data.hooks)) removal.confirm("hooks");
      }
    },
  };
}
