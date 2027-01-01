// Installed is not enough: a harness that is not signed in cannot do routr's work, and asking it for its models or
// its usage opens a sign-in in the user's browser (seen 2026-09-26: `agy -p /usage` started Google's sign-in and waited
// for a code; `kiro-cli chat --list-models` opened Kiro's). So each harness first answers its own status check, which
// never starts a sign-in (measured logged in and logged out, 2026-09-26), and one that is not signed in is left out:
// no model list, no usage read, no launch. The check is the registry's `auth` (harnesses.ts).
// The answer is kept in the cache, so a dispatch rarely pays for it: a sign-out is rare, so "signed in" is kept 6 hours.
// "Not signed in" is never kept: a sign-in the user has just done counts the next time routr asks (2026-11-19: kept
// for 10 minutes, it left Cursor out of `routr usage` after the user had signed in again), and a harness left signed
// out costs one quick check per command (0.3 to 3.4 s, in parallel with the others). "No answer" (not installed, or
// hung) is kept 10 minutes, so a check that hangs does not cost its whole timeout on every command. doctor and setup
// always check afresh.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CACHE_DIR, writeJsonAtomic } from "../platform/state-files.ts";
import { fields } from "../platform/fields.ts";
import { probe } from "../platform/processes.ts";

export const SIGNED_IN_FILE = () => join(CACHE_DIR(), "signed-in.json");
const KEEP_SEC = { yes: 6 * 3600, "no answer": 10 * 60 };
export type Auth = { executable: string; auth: { check: string[]; login?: string[]; signIn: string;
  signedIn(out: string, code: number | null): boolean; billing?(out: string, code: number | null): unknown } };
// `timeoutMs`: a caller with less time than the check's own. Its "no answer" says the caller could not wait, not that
// the harness hangs, so it is never kept: kept, it would leave the harness out of every command for 10 minutes.
// `env`: the environment the check runs in, where that is not this process's.
export type Options = { fresh?: boolean; nowSec?: number; file?: string | null; ask?: typeof probe; timeoutMs?: number; env?: NodeJS.ProcessEnv };
export type State = "yes" | "no" | "no answer";
export type Billing = { billing: "metered"; why: string; when?: "no_windows" };
type Status = { state: State; billing: Billing | null };
const readJson = (file: string) => { try { return fields(JSON.parse(readFileSync(file, "utf8"))); } catch { return {}; } };

// What the same answer said about billing (the registry's `auth.billing`), kept beside the state with the same
// lifetime and returned with it: one answer, so no reader of billing depends on which check ran first in a process.
// Where it decides a class (a reading without windows), the usage-readings module asks again first (fresh): a login
// switched within the 6 hours must not keep the old class. Only the class, the reader's fixed reason and its fixed
// condition are kept, never anything else the status printed (Claude's carries the email, organisation and ids). A
// reader that throws, or answers anything else, is no reading.
const billingOf = (value: unknown): Billing | null => { const b = fields(value); return (b.billing === "metered" && typeof b.why === "string" ? { billing: "metered", why: b.why.slice(0, 200), ...(b.when === "no_windows" ? { when: "no_windows" } : {}) } : null); };

// `harness` is the registry entry. `{ state, billing }`: the state is "yes", "no", or "no answer" (not installed, or it
// hung): only "yes" gets work, and each other state says what to do about it. `billing` is what the same answer said
// about billing, or null (always null beside a state that is not "yes").
export async function signInState(name: string, harness: Auth, { fresh = false, nowSec = Date.now() / 1000, file = SIGNED_IN_FILE(), ask = probe, timeoutMs, env }: Options = {}): Promise<Status> {
  const kept = fields(file && readJson(file)[name]);
  if (!fresh && (kept.state === "yes" || kept.state === "no answer") && typeof kept.ts === "number" && nowSec - kept.ts < KEEP_SEC[kept.state]) return { state: kept.state, billing: kept.state === "yes" ? billingOf(kept.billing) : null };
  const r = await ask(harness.executable, harness.auth.check, { lost: "again", ...(timeoutMs !== undefined && { timeoutMs }), ...(env && { env }) });
  const state = !r ? "no answer" : harness.auth.signedIn(r.out, r.code) ? "yes" : "no";
  let billing = null;
  if (state === "yes" && r) try { billing = billingOf(harness.auth.billing?.(r.out, r.code)); } catch {}
  if (file && (r || timeoutMs === undefined)) try { writeJsonAtomic(file, { ...readJson(file), [name]: { ts: nowSec, state, ...(billing ? { billing } : {}) } }); } catch {}
  return { state, billing };
}
export const signedIn = async (name: string, harness: Auth, o?: Options) => (await signInState(name, harness, o)).state === "yes";
// The kept answer alone, however old, or null: for a read that must not run a harness (the usage-readings module's
// kept readings). `{ state, billing }`, as signInState returns it.
export const keptSignIn = (name: string, { file = SIGNED_IN_FILE() } = {}): Status | null => {
  const kept = fields(readJson(file)[name]), state = kept?.state;
  return (state === "yes" || state === "no" || state === "no answer") ? { state, billing: state === "yes" ? billingOf(kept.billing) : null } : null;
};
// What to tell the user about a harness that is not ready.
export const signInHint = (harness: Auth, state: State) => (state === "no answer"
  ? `\`${harness.executable}\` did not answer its sign-in check (not installed, or it hung)`
  : `not signed in: ${harness.auth.signIn}`);
