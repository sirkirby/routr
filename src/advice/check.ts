// Jev answers about a worker's report → a quick first read for the orchestrator, who is the judge. Pure: no I/O.
// It never accepts or rejects work: the orchestrator's own check (run it, read the diff) decides.
import { doNext } from "../cli/next.ts";
import { CHECKS } from "./questions.ts";

import type { Answer, Finding } from "./questions.ts";
export function readReport(a: Record<string, Answer>) {
  const kind = a.work_type?.choice;
  const flags = [], unclear = [], checks: Record<string, Finding> = {};
  for (const [k, c] of Object.entries(CHECKS)) {
    const p = a[k]?.noul;
    if (p == null) continue;
    if ("onlyFor" in c && !c.onlyFor.includes(kind ?? "")) continue; // an answer about a branch this work is not on is noise
    const reading = p >= 0.8 ? "yes" : p <= 0.2 ? "no" : "unclear";
    checks[k] = { reading, p: Math.round(p * 100) / 100 };
    if (reading === c.flag) flags.push(c.say);
    else if (reading === "unclear") unclear.push(k);
  }
  const claimed = a.verdict?.choice ?? "unstated";
  if (claimed !== "done") flags.push(`the report claims "${claimed}", not done`);
  const next = flags.length
    ? "Run your own check of the flagged points before sending anything back or changing the assignment."
    : "Nothing in the report argues against it. Now run your own check; that is what decides.";
  return { headline: flags.length ? `routr: ${flags.length} reason${flags.length > 1 ? "s" : ""} to send this back` : "routr: the report gives no reason to send this back", claimed, flags, unclear, checks, next: [doNext(next)] };
}
