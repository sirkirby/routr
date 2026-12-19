import { formerName } from "../harnesses/harness-ids.mjs";
import { warning } from "./warnings.mjs";

// `--headroom claude=0.4` or `=40%`: usage the caller read itself. A value that cannot be read (empty, "%" alone, out
// of 0..1, no name) is a note in the answer, never dropped without a word, and never read as 0.
export function parseHeadroom(values: readonly (string | undefined)[]) {
  const given: Record<string, number> = {}, notes: string[] = [];
  for (const h of values) {
    const [k0 = "", v = ""] = String(h ?? "").split("="), k = k0.trim(), t = v.trim(), num = t.endsWith("%") ? t.slice(0, -1).trim() : t;
    const x = num && /^[0-9.]+$/.test(num) ? Number(num) / (t.endsWith("%") ? 100 : 1) : NaN;
    if (k && !formerName(k) && Number.isFinite(x) && x >= 0 && x <= 1) given[k] = x;
    else notes.push(warning("headroom_ignored", `--headroom ${h ?? ""} is not <subscription>=<a share from 0 to 1, or a percent>: ignored`));
  }
  return { given, notes };
}
