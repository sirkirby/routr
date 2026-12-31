// A reminder only. No trust records, command text, session ids or authority.
// The home-wide registration is shared, so the next direct hook from that
// account can retire the reminder even when the person hasn't rerun setup.
import { lstatSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { home, realOr, routrHomeSet } from "../platform/state-files.ts";
import type { HookTrust } from "./leads.ts";
import { teamDirectory, checkTeamAccess } from "./store.ts";

function reminder() {
  if (routrHomeSet() || process.env.CODEX_HOME && realOr(process.env.CODEX_HOME) !== realOr(join(home(), ".codex"))) return;
  const file = join(teamDirectory(false), "codex-hook-review");
  const s = lstatSync(file, { throwIfNoEntry: false });
  if (s) {
    if (!s.isFile() || s.nlink !== 1 || s.size) return;
    checkTeamAccess(s, "the hook reminder", true);
  }
  return { file, present: !!s };
}

export function rememberHookReview(trust: HookTrust | "disabled") {
  if (trust === "unknown") return;
  try {
    const mark = reminder();
    if (!mark) return;
    if (trust === "not_allowed" || trust === "changed") {
      if (!mark.present) writeFileSync(mark.file, "", { flag: "wx", mode: 0o600 });
    } else if (mark.present) unlinkSync(mark.file);
  } catch { /* An optional warning cannot block registration or a hook. */ }
}
export function hookReviewPending() {
  try { return reminder()?.present; } catch { return false; }
}
