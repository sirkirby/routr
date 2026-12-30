// Check registration files and private receipts before adopting or changing them.
import { lstatSync, readFileSync } from "node:fs";
import { checkTeamAccess } from "../teams/store.ts";
import { fields } from "../platform/fields.ts";

// A possible shell reference stops removal. It never proves ownership.
export function referencesHook(text: string, args: unknown, hook: "claude-hook" | "codex-hook") {
  if (/(?:^|[/\\])routr(?:\.exe)?$/i.test(text) && Array.isArray(args) && args[0] === "team" && args[1] === hook) return true;
  const pattern = new RegExp(String.raw`\broutr(?:\.exe)?\s+team\s+${hook}\b`, "i");
  // A backslash can be a Windows path separator or a shell escape.
  // Check both interpretations so the basename keeps its boundary.
  const unquoted = text.replace(/["'\x60]/g, "");
  return pattern.test(unquoted) || pattern.test(unquoted.replaceAll("\\", ""));
}
export const stat = (file: string) => lstatSync(file, { throwIfNoEntry: false });
export const object = (x: unknown) => !!x && typeof x === "object" && !Array.isArray(x);
export function requireSafe(ok: unknown): asserts ok { if (!ok) throw new Error(); }

// The harness can store per-tool approvals and other preferences alongside the launch command.
export function matchesServer(entry: unknown, expected: { command: string; args: string[] }) {
  const { command, args } = fields(entry);
  return command === expected.command && Array.isArray(args) && args.length === expected.args.length &&
    expected.args.every((arg, i) => args[i] === arg);
}

// A renamed or copied server is evidence of a reference, never ownership.
// Without an executable path (source checkout), check the Routr basename.
export function teamServer(servers: unknown, endpoint: string, binary: string, original?: unknown) {
  requireSafe(servers === undefined || object(servers));
  for (const [name, entry] of Object.entries(fields(servers))) {
    const { command, args } = fields(entry);
    if (name === "routr" || typeof command !== "string" || !Array.isArray(args) ||
      args[0] !== "team" || args[1] !== endpoint) continue;
    requireSafe(command !== original && (binary ? command !== binary : !/(?:^|[/\\])routr(?:\.exe)?$/i.test(command)));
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
  requireSafe(s.isFile() && s.nlink === 1 && s.size <= maxFileBytes);
  checkTeamAccess(s, name ?? "the private registration receipt", !name);
  const raw = new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
  const data: unknown = JSON.parse(raw);
  requireSafe(object(data));
  const tokens = (text: string) => text.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/\s/g, "");
  requireSafe(tokens(raw) === tokens(JSON.stringify(data)));
  return { raw, data: fields(data) };
}
