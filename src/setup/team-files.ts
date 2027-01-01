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
// A check that failed, with what the person is told and, when one fits better than "correct that and retry", the
// step. Every check says which it was: a bare "could not verify" left a person with ten things to look at. It is
// not a Problem on purpose: code that tells a settled refusal from an unexpected error (the older-Codex fallback,
// the trust read) treats it as the latter, as it did when these checks threw a bare error.
// `step` is what to correct, without the command that tries again: the registration adds that, since it differs
// between registering and uninstalling. `whole`: the step is complete as written. `record`: the fault is in
// routr's own registration record, which nobody can correct, so the step names the file to remove.
export class Unverified extends Error {
  constructor(why: string, readonly step?: string, readonly whole = false, readonly record = false) { super(why); }
}
export function requireSafe(ok: unknown, why: string, step?: string, whole = false): asserts ok {
  if (!ok) throw new Unverified(why, step, whole);
}
// The same few things go wrong in many places.
export const changedMeanwhile = (file: string) => `${file} changed while routr was working on it.`;
export const retryStep = "Let any other routr run finish";
export const unknownRecord = (why: string) => new Unverified(why, undefined, false, true);
// The record names another executable than the one running: routr was installed somewhere else when it registered.
export const movedRecord = (harness: string) => unknownRecord(`Routr registered for ${harness} from another place than the routr that is running now, and only that one can change its entries.`);
export function requireRecord(ok: unknown, harness: string): asserts ok {
  if (!ok) throw unknownRecord(`Routr's record of what it registered for ${harness} is not one this version wrote.`);
}
export const unusualBinary = "Routr cannot register the path of its executable: it has to be absolute and normalized, hold no control character, and end in routr (routr.exe on Windows).";
export const binaryStep = "Install routr in a folder whose path meets that";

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
  requireSafe(servers === undefined || object(servers), endpoint === "claude-mcp" ? "mcpServers in ~/.claude.json is not a table of servers."
    : "mcp_servers in one of Codex's settings files is not a table of servers.");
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
export function checkSettingsSize(value: unknown, name: string) {
  requireSafe(Buffer.byteLength(JSON.stringify(value, null, 2) + "\n") <= maxFileBytes, `${name} is too large for routr to rewrite: over 8 MB as formatted JSON.`, "Make the file smaller");
}
// One JSON file read whole: a harness's own settings file, by the name its installer gives it for what a person
// is told, or with no name routr's private registration receipt. `reading`: a file routr reads and never writes
// (Claude Code's registry, which only its CLI changes). The size limit protects a write, so it is not asked of
// it: a registry grows with use, and the harness reads it whole at every start. The as-written check stays: a key
// written twice could hide the server table routr has to judge.
export function snapshot(path: string, name?: string, reading = false): { raw: string | undefined; data: Record<string, unknown> } {
  const s = stat(path);
  if (!s) return { raw: undefined, data: {} };
  regularFile(s, name ?? "The registration receipt");
  // What is wrong with the file, said so the person can put it right. Routr writes back only what it can keep as
  // written, so a file it cannot read that strictly is named with the reason and left alone.
  const file = name ?? "Routr's own registration record";
  function need(ok: unknown, what: string, step = "Correct the file"): asserts ok {
    if (!ok) throw name ? new Unverified(`${file} ${what}`, step) : unknownRecord(`${file} ${what}`);
  }
  need(reading || s.size <= maxFileBytes, "is larger than 8 MB.");
  checkTeamAccess(s, name ?? "the private registration receipt", !name);
  const bytes = readFileSync(path);
  let raw = "", data: unknown;
  try { raw = new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(bytes); } catch { need(false, "is not UTF-8 text."); }
  need(raw.charCodeAt(0) !== 0xfeff, "starts with a byte-order mark.", "Save it as UTF-8 without a byte-order mark");
  need(raw.trim(), "is empty.", "Put {} in it or remove it");
  try { data = JSON.parse(raw); } catch { need(false, "is not strict JSON: a comment or a trailing comma is enough."); }
  need(object(data), "does not hold a JSON object.");
  const tokens = (text: string) => text.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/\s/g, "");
  need(tokens(raw) === tokens(JSON.stringify(data)),
    "holds something routr cannot write back exactly as it is: a key twice, keys that are whole numbers out of order, or a number such as 30.0 or one too large to be exact.");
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
  if (!(Array.isArray(value) && value.length <= 64 && value.every(n => typeof n === "string" && /^[A-Z][A-Za-z0-9]{0,63}$/.test(n))
    && new Set(value).size === value.length))
    throw unknownRecord("Routr's record of what it registered lists hook events in a form this version did not write.");
  return value;
}

// Only append to a list or remove a verified group. Reuse the exact spelling
// of every other JSON member and array item, including escapes and whitespace.
// snapshot has already checked the grammar and rejected duplicate keys.
// A change routr cannot make and keep the rest as written is a fault in routr: snapshot() accepted the file.
const cannotSplice = (file: string) => new Unverified(`Routr could not change ${file} and keep the rest of it exactly as written.`, "Report this line: it is a fault in routr.", true);
function spliceJson(raw: string, before: unknown, after: unknown): string {
  if (isDeepStrictEqual(before, after)) return raw;
  const array = Array.isArray(before);
  if (!(array ? Array.isArray(after) : object(before) && object(after))) throw cannotSplice("a settings file");
  const next = fields(after), old = fields(before);
  const tokens = /"(?:[^"\\]|\\.)*"|[^"\s{}[\],:]+|[{}[\],:]/g;
  const take = () => { const t = tokens.exec(raw); if (!t) throw cannotSplice("a settings file"); return t; };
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
  requireSafe(Buffer.byteLength(text) <= maxFileBytes, `${file} would be larger than 8 MB with this change.`, "Make the file smaller");
  if (!isDeepStrictEqual(JSON.parse(text), settings)) throw cannotSplice(file);
  // The name holds this process's number, so another run does not meet the same file.
  requireSafe(!stat(file + ".tmp." + process.pid), `${file}.tmp.${process.pid} is in the way of this run.`, "Wait a moment");
  writeTextAtomic(file, text, { userFile: true, preserveOnError: true, mkdir: false, ...(raw === undefined && { mode: 0o600 }) });
}
