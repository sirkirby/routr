// Only routr's own event names. No trust records, command text, session ids or authority.
import { lstatSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { home, realOr, routrHomeSet, underGuard, writeTextAtomic } from "../platform/state-files.ts";
import type { HookReview } from "./leads.ts";
import { teamDirectory, checkTeamAccess } from "./store.ts";

function reminder() {
  if (routrHomeSet() || process.env.CODEX_HOME && realOr(process.env.CODEX_HOME) !== realOr(join(home(), ".codex"))) return;
  return join(teamDirectory(false), "codex-hook-review");
}

// As for the installation receipt, at most 64 names of 64 characters each.
// An empty file names no event: any hook may settle it.
function pending(file: string) {
  const s = lstatSync(file, { throwIfNoEntry: false });
  if (!s) return;
  if (!s.isFile() || s.nlink !== 1 || s.size > 64 * 65) throw new Error("unsafe reminder");
  checkTeamAccess(s, "the hook reminder", true);
  if (!s.size) return [];
  const names = readFileSync(file, "utf8").split("\n");
  if (names.length > 64 || names.some(name => !/^[A-Z][A-Za-z0-9]{0,63}$/.test(name))) throw new Error("invalid reminder");
  return names;
}

// Wiring names the events it found waiting; an inconclusive read keeps one that already was.
// A hook that was waiting and now runs shows the person has reviewed since: that ends the
// reminder, since two of the hooks rarely run. One that was already allowed shows nothing.
// Return undefined for no edit and "" to remove the file.
function change(file: string, review: HookReview | string) {
  const prior = pending(file);
  if (typeof review === "string") return prior && (!prior.length || prior.includes(review)) ? "" : undefined;
  const next = [...review.waiting, ...review.unknown.filter(name => prior && (!prior.length || prior.includes(name)))];
  if (!next.length) return prior ? "" : undefined;
  const text = next.join("\n");
  if (text !== prior?.join("\n")) return text;
}

function update(review: HookReview | string) {
  try {
    const file = reminder();
    // Even taking the guard changes the folder. Check first, then decide again under it.
    if (!file || change(file, review) === undefined) return;
    underGuard(file, () => {
      const text = change(file, review);
      if (text === "") unlinkSync(file);
      else if (text) {
        if (lstatSync(file + ".tmp." + process.pid, { throwIfNoEntry: false })) return false;
        writeTextAtomic(file, text, { mode: 0o600, mkdir: false, preserveOnError: true, busyFor: 0 });
      }
      return true;
    });
  } catch { /* An optional warning cannot block registration or a hook. */ }
}
export const rememberHookReview = (review: HookReview) => update(review);
export const hookRan = (event: string) => update(event);
export function hookReviewPending() {
  try { const file = reminder(); return !!file && !!pending(file); } catch { return false; }
}
