// Shared file input and worker retry identity.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { validBody } from "./mail.ts";

export class MailInputError extends Error {}
export function body(path: string, flag: string) {
  let text: string;
  try { text = readFileSync(resolve(path), "utf8"); } catch { throw new MailInputError(`${flag} could not be read`); }
  if (!validBody(text)) throw new MailInputError(`${flag} must hold nonblank text without NUL, at most 4096 UTF-8 bytes`);
  return text;
}
// The same text from the same worker on the same day is the same message: a command run again after its
// answer was lost finds the one it sent, and sends no second.
export const retryKey = (now: number, ...parts: string[]) => new Date(now).toISOString().slice(0, 10) + "." + createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
