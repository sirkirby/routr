// One comparison for launch and record: advice on a summary or another worker is not advice on this task.
import { fallbackAdvice } from "../cli/output.ts";
import { readFileSync } from "node:fs";
import { briefSha } from "../ledger/ledger.ts";
import { isDecisionCode, DecisionError, decisionUnavailable, isProvider } from "./providers.ts";
import { folderSha } from "../platform/state-files.ts";
import { currentHarnessId } from "../harnesses/harness-ids.ts";

// Advice, briefs and reports use the same decoding. PowerShell 5.1's > writes UTF-16LE;
// Set-Content -Encoding utf8 writes a UTF-8 BOM. A BOM-less UTF-16 file of text starts with an ASCII character
// followed by NUL, which cannot occur in UTF-8 text. null: an odd length cannot be UTF-16.
function decode(bytes: Buffer) {
  const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes.length > 1 && bytes[1] === 0);
  if (utf16 && bytes.length % 2) return null;
  return bytes.toString(utf16 ? "utf16le" : "utf8").replace(/^\uFEFF/, "");
}

export type Saved = Record<string, unknown>;
type Advice = Saved & { id: string; brief_sha: string };
import { fields } from "../platform/fields.ts";
export function readAdvice(file: string | number) {
  let bytes;
  try { bytes = readFileSync(file); } catch { throw new Error("--advice: could not read it; supply a readable advice file"); }
  let raw: unknown;
  try { raw = JSON.parse(decode(bytes) ?? ""); } catch { throw new Error("--advice: not JSON; save the dispatch result as JSON"); }
  const advice = usableAdvice(raw);
  const subscriptions = fields(advice.subscriptions);
  // Launch and record carry the saved ranking into the ledger's headroom map.
  if (Array.isArray(subscriptions.ranked)) {
    const names = new Set(subscriptions.ranked.map((row: unknown) => fields(row).subscription));
    subscriptions.ranked = subscriptions.ranked.flatMap((value: unknown) => {
      const row = fields(value);
      const id = currentHarnessId(row?.subscription);
      if (id === row?.subscription) return [value];
      return names.has(id) ? [] : [{ ...row, subscription: id }];
    });
  }
  return advice;
}
export function usableAdvice(value: unknown): Advice {
  const advice = fields(value);
  if (advice && (advice.ok === false || Object.hasOwn(advice, "error"))) throw new Error("--advice: this is a refused dispatch, not advice; dispatch the exact task again");
  for (const field of ["id", "brief_sha"]) {
    const text = advice[field];
    if (typeof text !== "string" || !text.trim()) throw new Error(`--advice: missing ${field}; dispatch the exact task again`);
  }
  return advice as Advice;
}
// A pane worker's advice: only dispatch ranks the accounts and applies the user's reserves and level limits, and
// subagent advice skips both, so launch takes dispatch advice only.
export function dispatchAdvice<T extends Saved>(advice: T) {
  if (advice?.mode !== "dispatch") throw new Error(advice?.mode === "subagent"
    ? "--advice: this is routr subagent advice, which sizes a subagent and ranks no accounts; dispatch the exact task"
    : "--advice: not dispatch advice; dispatch the exact task again");
  return advice;
}
export function matchAdvice(advice: Saved, task: string) {
  usableAdvice(advice);
  if (typeof advice?.brief_sha !== "string" || !advice.brief_sha) throw new Error("--advice: missing brief_sha; dispatch the exact task again");
  if (advice.brief_sha !== briefSha(task)) throw new Error("--advice was given on a different text than this task; dispatch the exact task again");
}
// An extra account's name is a folder only in one config file, as it reads now: advice that ranked the name from
// another folder (dispatch --config, or `accounts` changed since) is not advice on the account launch would start.
// Advice that says nothing of the name is taken as it always was.
export function matchAccount(advice: Saved, account: { name: string; dir: string }) {
  const ranked = fields(advice.accounts)[account.name];
  if (ranked !== undefined && ranked !== folderSha(account.dir)) throw new Error(`--advice ranked ${account.name} from a different folder than this launch would start; dispatch the exact task again, without --config`);
}
// Saved advice is an outside boundary too: project known fields and regenerate the sentence from its code. A
// missing/invalid identity stays unknown; today's config must never fill in yesterday's attempted model.
export function savedDecisionUnavailable(advice: Saved) {
  const entry = fields(Array.isArray(advice.unavailable) ? advice.unavailable.find((u: unknown) => fields(u).part === "decision model") : null);
  if (!isProvider(entry.provider) || typeof entry.model !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/.test(entry.model)
    || !isDecisionCode(entry.code) || entry.code === "attempt_unknown")
    return { part: "decision model", provider: null, model: null, code: "attempt_unknown", why: new DecisionError({ provider: null, model: null }, "attempt_unknown").message };
  // Rebuilt Ollama hints use today's host, never today's model: that comes from saved advice.
  const target = { provider: entry.provider, model: entry.model };
  return decisionUnavailable(new DecisionError(target, entry.code, typeof entry.status === "number" ? entry.status : undefined), target);
}
export function readTextFile(file: unknown, flag: string, label: string) {
  if (typeof file !== "string" || !file.trim() || /^-\S/.test(file)) throw new Error(`${flag} requires a usable path`);
  let text;
  try { text = decode(readFileSync(file)); } catch { throw new Error(`${flag}: could not read the ${label} file`); }
  if (text == null) throw new Error(`${flag}: not readable text; save it as UTF-8 or UTF-16`);
  return text;
}

export const readTask = (file: unknown) => readTextFile(file, "--task-file", "task");

export function savedDecisionFailures(advice: Saved) {
  const entries = Array.isArray(advice.unavailable) ? advice.unavailable.filter((u) => u?.part === "decision model") : [];
  return entries.length ? entries.map((entry) => savedDecisionUnavailable({ unavailable: [entry] })) : fallbackAdvice(advice) ? [savedDecisionUnavailable(advice)] : [];
}
