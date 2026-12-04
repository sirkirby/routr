// What routr saw of a worker between its launch and its end, noted as it happens in the worker's run folder and read
// once, by the command that finishes the worker, into the run's ledger row (`observed`, ledger.mjs). Each note is a time
// and a kind, never text: `sent` (routr delivered a message after the task), `turn` (a turn ended: `by` says whether the
// worker's own holder wrote the time or a routr command first found the worker idle then). One line per note, appended:
// a note never rewrites an earlier one, and two commands noting at once both land. Best effort throughout: noting never
// changes what the command it rides on answers, and a file that cannot be read is no observation, never an empty one.
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const OBSERVED_FILE = "observed.jsonl";
const KINDS = ["sent", "turn"];

// One note. `at`: when it happened (default now; a holder's own time for a headless turn). Answers whether it was written.
export function note(dir, kind, { at = Date.now(), by, outside, turn } = {}) {
  try {
    const t = typeof at === "string" ? Date.parse(at) : at;
    if (!KINDS.includes(kind) || !Number.isFinite(t)) return false;
    const line = { at: new Date(t).toISOString(), kind, ...(kind === "turn" ? { by: by === "holder" ? "holder" : "seen", ...(outside === true ? { outside: true } : {}), ...(Number.isSafeInteger(turn) ? { turn } : {}) } : {}) };
    appendFileSync(join(dir, OBSERVED_FILE), JSON.stringify(line) + "\n", { mode: 0o600 });
    return true;
  } catch { return false; }
}

// The notes of a run folder as the row's `sends` and `turns`, oldest first; null when the file is there and cannot be
// read. A turn noted twice under one number (two waits that both saw it) counts once, at its earlier time.
export function observedIn(dir) {
  let text;
  try { text = readFileSync(join(dir, OBSERVED_FILE), "utf8"); } catch (e) { return e?.code === "ENOENT" ? { sends: [], turns: [] } : null; }
  const lines = text.split("\n").filter(Boolean).flatMap((l) => { try { const v = JSON.parse(l); return v && KINDS.includes(v.kind) && Number.isFinite(Date.parse(v.at)) ? [v] : []; } catch { return []; } })
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const numbered = new Set(), turns = [];
  for (const l of lines.filter((x) => x.kind === "turn")) {
    if (Number.isSafeInteger(l.turn)) { if (numbered.has(l.turn)) continue; numbered.add(l.turn); }
    turns.push({ at: l.at, by: l.by === "holder" ? "holder" : "seen", ...(l.outside === true ? { outside: true } : {}) });
  }
  return { sends: lines.filter((x) => x.kind === "sent").map((x) => x.at), turns };
}
