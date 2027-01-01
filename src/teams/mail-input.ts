// What a caller gives a send, what it is told is wrong with it, and a worker's retry identity.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { validBody } from "./mail.ts";

export class MailInputError extends Error {}
// A lead's tool call that is answered with what is wrong. A command says the same words.
export class Refused {
  constructor(readonly message: string) {}
}
export const textRule = (what: string) => `${what} must hold nonblank text without NUL, at most 4096 UTF-8 bytes`;
export const descriptionRule = "give the description as one line of at most 200 UTF-8 bytes, without tabs or other control characters";
export function body(path: string, flag: string) {
  let text: string;
  try { text = readFileSync(resolve(path), "utf8"); } catch { throw new MailInputError(`${flag} could not be read`); }
  if (!validBody(text)) throw new MailInputError(textRule(flag));
  return text;
}
// The same text from the same worker on the same day is the same message: a command run again after its
// answer was lost finds the one it sent, and sends no second.
export const retryKey = (now: number, ...parts: string[]) => new Date(now).toISOString().slice(0, 10) + "." + createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
