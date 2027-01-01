// Check registration files and private receipts before changing them.
import { lstatSync, readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { writeTextAtomic } from "../platform/state-files.ts";
import { checkTeamAccess } from "../teams/store.ts";
import { fields } from "../platform/fields.ts";

// A possible shell reference stops removal. It never proves ownership.
export function referencesHook(text: string, args: unknown, hook: "claude-hook" | "codex-hook") {
  if (/(?:^|[/\\])routr(?:\.exe)?$/i.test(text) && Array.isArray(args) && args[0] === "team" && args[1] === hook) return true;
  const pattern = new RegExp(String.raw`\broutr(?:[.-][\w.-]+)?\s+team\s+${hook}\b`, "i");
  // A backslash can be a Windows path separator or a shell escape.
  // Check both interpretations so the basename keeps its boundary.
  const unquoted = text.replace(/["'\x60]/g, "");
  return pattern.test(unquoted) || pattern.test(unquoted.replaceAll("\\", ""));
}
export const stat = (file: string) => lstatSync(file, { throwIfNoEntry: false });
export const object = (x: unknown) => !!x && typeof x === "object" && !Array.isArray(x);
// Only fixed classifications cross the settings and command boundaries.
export class Problem extends Error {
  constructor(why: string, readonly next: string, readonly skipped = false, readonly uninstallNext = next) { super(why); }
}
export const noAnswer = (command: string) => new Problem(command + " gave no answer.",
  "Run routr doctor --fix to try again. The next update also retries.", false, "Run routr uninstall again.");
export const signInIssue = (state: "no answer" | "no") => state === "no answer" ? noAnswer("The sign-in check")
  : new Problem("Signed out.", "Sign in to the default account and retry routr skill install.");
export function regularFile(s: { isFile(): boolean; nlink: number }, name: string) {
  if (!s.isFile() || s.nlink !== 1) throw new Problem(name + " is linked or not a regular file. Routr does not write through links.",
    "Use a regular file local to this machine before retrying.");
}
export function settingsFolder(name: string): never {
  throw new Problem(name + " is missing or not a regular folder.", "Check the default account folder and retry.");
}
export function hookConflict(): never {
  throw new Problem("A routr hook was changed or is outside its receipt.", "Restore the original hook or remove only the verified routr group and retry.");
}
export function requireSafe(ok: unknown): asserts ok { if (!ok) throw new Error(); }

// The harness can store per-tool permissions and other preferences alongside the launch command.
export function matchesServer(entry: unknown, expected: { command: string; args: string[] }) {
  const { command, args } = fields(entry);
  return command === expected.command && Array.isArray(args) && args.length === expected.args.length &&
    expected.args.every((arg, i) => args[i] === arg);
}

// The harness owns every field except the launch command and arguments.
// A receipt and that same launch identify the named server at every stage.
export function verifyServer(entry: unknown, expected: { command: string; args: string[] }, recorded: boolean) {
  if (entry === undefined) return;
  if (!recorded) throw new Problem("A server named routr has no matching receipt.",
    "Check the user MCP server named routr. Rename your own server or remove only a verified leftover and retry.");
  if (!matchesServer(entry, expected))
    throw new Problem("The recorded routr MCP server was changed.", "Restore the original routr server or remove only the verified entry and retry.");
}

// A renamed or copied server is evidence of a reference, never ownership.
// Without an executable path (source checkout), check the Routr basename.
export function teamServer(servers: unknown, endpoint: string, binary: string, original?: unknown) {
  requireSafe(servers === undefined || object(servers));
  for (const [name, entry] of Object.entries(fields(servers))) {
    const { command, args } = fields(entry);
    if (name === "routr" || typeof command !== "string" || !Array.isArray(args) ||
      args[0] !== "team" || args[1] !== endpoint) continue;
    if (command === original || (binary ? command === binary : /(?:^|[/\\])routr(?:\.exe)?$/i.test(command)))
      throw new Problem("The routr MCP server was renamed or copied.", "Check renamed copies and restore the original server name before retrying.");
  }
  return fields(servers).routr;
}

// Reject duplicate keys (including escaped spellings), comments, lossy
// numbers and invalid UTF-8 before serializing someone else's settings.
const maxFileBytes = 8 * 1024 * 1024;
export function checkSettingsSize(value: unknown) {
  requireSafe(Buffer.byteLength(JSON.stringify(value, null, 2) + "\n") <= maxFileBytes);
}
// One JSON file read whole: a harness's own settings file, by the name its installer gives it for what a person
// is told, or with no name routr's private registration receipt.
export function snapshot(path: string, name?: string): { raw: string | undefined; data: Record<string, unknown> } {
  const s = stat(path);
  if (!s) return { raw: undefined, data: {} };
  regularFile(s, name ?? "The registration receipt");
  requireSafe(s.size <= maxFileBytes);
  checkTeamAccess(s, name ?? "the private registration receipt", !name);
  const raw = new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
  const data: unknown = JSON.parse(raw);
  requireSafe(object(data));
  const tokens = (text: string) => text.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/\s/g, "");
  requireSafe(tokens(raw) === tokens(JSON.stringify(data)));
  return { raw, data: fields(data) };
}

// Main's receipts describe the containers to put back on removal, not every group:
// Claude events are newly created lists, Codex empty lists existed before us.
// Freeze the implicit set so changing the shipped set never changes an old receipt.
export const originalEvents = ["SessionStart", "UserPromptSubmit", "PreToolUse", "SessionEnd"];
export const events = ["SessionStart", "UserPromptSubmit", "SessionEnd", "Stop"];
// Only validated event lists are sets. Hook arguments and groups stay ordered.
export const sameEvents = (a: string[], b: string[]) => a.length === b.length && a.every(e => b.includes(e));
export function sameReceipt(a: unknown, b: unknown) {
  const normalize = (receipt: unknown) => Object.fromEntries(Object.entries(fields(receipt)).map(([key, value]) =>
    [key, ["events", "empty", "managed"].includes(key) && Array.isArray(value) ? [...value].sort() : value]));
  return isDeepStrictEqual(normalize(a), normalize(b));
}
export function eventList(value: unknown): string[] {
  requireSafe(Array.isArray(value) && value.length <= 64 && value.every(n => typeof n === "string" && /^[A-Z][A-Za-z0-9]{0,63}$/.test(n))
    && new Set(value).size === value.length);
  return value;
}

// Only append to a list or remove a verified group. Reuse the exact spelling
// of every other JSON member and array item, including escapes and whitespace.
// snapshot has already checked the grammar and rejected duplicate keys.
function spliceJson(raw: string, before: unknown, after: unknown): string {
  if (isDeepStrictEqual(before, after)) return raw;
  const array = Array.isArray(before);
  requireSafe(array ? Array.isArray(after) : object(before) && object(after));
  const next = fields(after), old = fields(before);
  const tokens = /"(?:[^"\\]|\\.)*"|[^"\s{}[\],:]+|[{}[\],:]/g;
  const take = () => { const t = tokens.exec(raw); requireSafe(t); return t; };
  take();
  const head = raw.slice(0, tokens.lastIndex), parts: string[] = [];
  let index = 0, cursor = tokens.lastIndex;
  for (;;) {
    let token = take();
    if (token[0] === "}" || token[0] === "]") break;
    const key = array ? String(index++) : String(JSON.parse(token[0]));
    if (!array) { take(); token = take(); }
    const start = token.index;
    for (let depth = 0;; token = take()) {
      if (token[0] === "[" || token[0] === "{") depth++;
      if (token[0] === "]" || token[0] === "}") depth--;
      if (!depth) break;
    }
    const end = tokens.lastIndex, delimiter = take();
    const dest = array ? String(parts.length) : key;
    if (array ? isDeepStrictEqual(old[key], next[dest]) : Object.hasOwn(next, key))
      parts.push(raw.slice(cursor, start) + spliceJson(raw.slice(start, end), old[key], next[dest]) + raw.slice(end, delimiter.index));
    if (delimiter[0] !== ",") break;
    cursor = tokens.lastIndex;
  }
  for (const [name, value] of Object.entries(next))
    if (array ? Number(name) >= parts.length : !Object.hasOwn(old, name))
      parts.push((array ? "" : JSON.stringify(name) + ":") + JSON.stringify(value));
  return head + parts.join(",") + raw.slice(tokens.lastIndex - 1);
}

export function writeSettings(file: string, raw: string | undefined, settings: unknown) {
  const text = raw === undefined ? JSON.stringify(settings, null, 2) + "\n" : spliceJson(raw, JSON.parse(raw), settings);
  requireSafe(Buffer.byteLength(text) <= maxFileBytes && isDeepStrictEqual(JSON.parse(text), settings) &&
    !stat(file + ".tmp." + process.pid));
  writeTextAtomic(file, text, { userFile: true, preserveOnError: true, mkdir: false, ...(raw === undefined && { mode: 0o600 }) });
}
