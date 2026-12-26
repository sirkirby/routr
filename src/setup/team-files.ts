// Check registration files and private receipts before adopting or changing them.
import { lstatSync, readFileSync } from "node:fs";
import { fields } from "../platform/fields.ts";

// A possible shell reference stops removal. It never proves ownership.
export const literalCommand = (text: string) => text.replace(/["'\x60\\]/g, "");
export const stat = (file: string) => lstatSync(file, { throwIfNoEntry: false });
export const object = (x: unknown) => !!x && typeof x === "object" && !Array.isArray(x);
export function requireSafe(ok: unknown): asserts ok { if (!ok) throw new Error(); }

// Reject duplicate keys (including escaped spellings), comments, lossy
// numbers and invalid UTF-8 before serializing someone else's settings.
const maxFileBytes = 8 * 1024 * 1024;
export function checkSettingsSize(value: unknown) {
  requireSafe(Buffer.byteLength(JSON.stringify(value, null, 2) + "\n") <= maxFileBytes);
}
export function snapshot(path: string, privateOnly = false): { raw: string | undefined; data: Record<string, unknown> } {
  const s = stat(path);
  if (!s) return { raw: undefined, data: {} };
  requireSafe(s.isFile() && s.nlink === 1 && s.size <= maxFileBytes &&
    (process.platform === "win32" || s.uid === process.getuid?.() && !(s.mode & (privateOnly ? 0o077 : 0o022))));
  const raw = new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
  const data: unknown = JSON.parse(raw);
  requireSafe(object(data));
  const tokens = (text: string) => text.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/\s/g, "");
  requireSafe(tokens(raw) === tokens(JSON.stringify(data)));
  return { raw, data: fields(data) };
}
