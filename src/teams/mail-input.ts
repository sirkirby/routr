// What a caller gives a send, what it is told is wrong with it, and a worker's retry identity.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { validBody } from "./mail.ts";
import { identifier } from "./participants.ts";

export class MailInputError extends Error {}
// A lead's tool call that is answered with what is wrong. A command says the same words.
export class Refused {
  constructor(readonly message: string) {}
}
export const textRule = (what: string) => `${what} must hold nonblank text without NUL, at most 4096 UTF-8 bytes`;
export const descriptionRule = "give the description as one line of at most 200 UTF-8 bytes, without tabs or other control characters";
// Where each caller gets a message id. Every command and tool that takes one checks it with this before it looks
// at the team, so a missing or malformed id is never answered by the store or by general help.
const idSources = {
  received: "inbox or requests lists them (routr inbox, routr inbox --open)",
  question: "requests, or routr inbox --open, lists the open questions",
  sent: "your send answered with it",
  peer: "peer_history without one, or routr inbox --peer, lists them",
  worker: "routr inbox lists them",
  asked: "routr ask gave it to you when you asked",
};
export const idMistake = (id: unknown, what: string, from: keyof typeof idSources) =>
  identifier(id) ? undefined : `${what} takes a message id of 32 lowercase hexadecimal digits: ${idSources[from]}`;
// An id flag with nothing after it. A parser would answer that before the check could.
export const bare = (args: string[], flag: string) => args.some((a, i) => a === flag + "=" || a === flag && (!args[i + 1]?.trim() || /^-\S/.test(args[i + 1])));
export function body(path: string, flag: string) {
  let text: string;
  try { text = readFileSync(resolve(path), "utf8"); } catch { throw new MailInputError(`${flag} could not be read`); }
  if (!validBody(text)) throw new MailInputError(textRule(flag));
  return text;
}
// The same text from the same worker on the same day is the same message: a command run again after its
// answer was lost finds the one it sent, and sends no second.
export const retryKey = (now: number, ...parts: string[]) => new Date(now).toISOString().slice(0, 10) + "." + createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
