// Guided setup and a forced rebuild describe the same changes before the file is written.
import { HARNESSES, reportWhy } from "../harnesses/harnesses.mjs";
import { LEVELS } from "../advice/questions.mjs";
import { modelWithEffort } from "../cli/wording.ts";
import { DEFAULTS, HOLDS, isSettings, isShare, SUB_DEFAULTS } from "./config.ts";

type Status = { installed?: boolean; signed_in?: boolean; sign_in?: string };
type Report = { harnesses: Record<string, Status>; accounts?: Record<string, Status & { harness: string }> };
type Entry = Record<string, unknown>;
type FileSettings = { subscriptions?: Record<string, Entry> } & Record<string, unknown>;
const registry: Record<string, { label: string }> = HARNESSES;
const defaults: Record<string, unknown> = SUB_DEFAULTS;
export const pct = (x: number) => `${Number((x * 100).toPrecision(12))}%`; // as it is, less floating-point noise: a reserve of 0.104 is 10.4%, not 10%
const displayModel = (model: unknown, effort: unknown) => modelWithEffort(String(model), effort ? String(effort) : null);
export const levelModelLabel = (entry: unknown) => isSettings(entry) ? displayModel(entry.model, entry.effort) : "no entry";
export const levelModelSummary = (table: unknown) => isSettings(table) ? LEVELS.filter((level) => table[level]).map((level) => `${level} ${levelModelLabel(table[level])}`).join(", ") : "";
// A subscription's settings as routr reads them. A hardest work, reserve, account use or launch share its entry does
// not hold (null, misspelt, a reserve in quotes or above 1, a share of 0) is routr's default, as the config loader
// reads it: what the lists and each question's starting answer show, since that is what work is sent on. The review
// and the save are of the file as it is written.
export const asRead = (s: Entry): Entry & { hardest_work: string; reserve: number; use: string | null; share: number | null } => ({ ...s, hardest_work: HOLDS.hardest_work(s.hardest_work) ? s.hardest_work : SUB_DEFAULTS.hardest_work, reserve: HOLDS.reserve(s.reserve) ? s.reserve : SUB_DEFAULTS.reserve,
  use: HOLDS.use(s.use) ? s.use : SUB_DEFAULTS.use, share: isShare(s.share) ? s.share : SUB_DEFAULTS.share });
// One line per subscription: what it runs and what it takes.
export const describe = (_name: string, entry: Entry) => {
  const s = asRead(entry), byLevel = levelModelSummary(s.by_level);
  const settings = s.enabled === false ? "off (settings kept)"
    : `${displayModel(s.default_model || "model left to the lead agent", s.default_effort)} · ${s.hardest_work} work · reserve ${pct(s.reserve)}${s.use ? ` · ${s.use} use` : ""}${s.share != null ? ` · share ${s.share}` : ""}`;
  return byLevel ? `${settings} · ${byLevel}` : settings;
};

// A harness setup can take settings for: installed and signed in, or signed out on its own with an extra account signed
// in, which takes its settings.
export const takesSettings = (r: Report, n: string) => r.harnesses[n]?.installed && (r.harnesses[n].signed_in || Object.values(r.accounts ?? {}).some((a) => a.harness === n && a.signed_in));
// A setting's value on a review line. One the file holds that routr does not read (a misspelt level, a reserve in
// quotes, a share of 0) is said as it is written, so it is not taken for the value it resembles. A reserve that is
// missing or null is said as the 0% routr reads.
const readable = (k: string, v: unknown) => v == null || (Object.hasOwn(HOLDS, k) ? HOLDS[k as keyof typeof HOLDS](v) : k === "share" ? isShare(v) : typeof v === "string");
export const said = (k: string, v: unknown) => (!readable(k, v) ? JSON.stringify(v) : k === "reserve" ? pct(typeof v === "number" ? v : 0) : String(v ?? "none"));
// Why a harness or an extra account cannot be used now, from the inspection `r`.
export const signInText = (r: Report, n: string) => (!Object.hasOwn(HARNESSES, n) ? r.accounts?.[n]?.sign_in ?? "not signed in" : r.harnesses[n]?.installed ? r.harnesses[n].sign_in ?? "not signed in" : reportWhy(r, n));
// What a rebuild itself changes from the file as it was, before any answer or flag: each everyday model, effort,
// hardest work and reserve that goes back to the suggestion, each subscription it adds or no longer writes, and any
// other setting it does not keep. A setting is compared as it reads: one left out reads as routr's default, so
// `enabled: true` going is no change. `rebuild` is the file as it was and what was already said of it (setup.mjs),
// `config` the rebuild baseline. The guided review shows it, and a forced run with flags says it: one list.
const REBUILT = [["default_model", "everyday model"], ["default_effort", "everyday effort"], ["hardest_work", "hardest work"], ["reserve", "reserve"]];
export function rebuildChanges(rebuild: { said?: string[]; file: { subscriptions?: Record<string, unknown> } & Record<string, unknown> }, config: FileSettings, r: Report, arrow = "→") {
  const file = config?.subscriptions ?? {};
  const out = [...rebuild.said ?? []], before = rebuild.file.subscriptions ?? {}, named = (n: string) => (Object.hasOwn(HARNESSES, n) ? registry[n].label : n), json = (v: unknown) => JSON.stringify(v ?? null);
  for (const [n, entry] of Object.entries(before)) {
    if (!Object.hasOwn(file, n)) { out.push(`${named(n)}: no longer in the file${isSettings(entry) ? ", with its settings" : ""}${Object.hasOwn(HARNESSES, n) ? ` (${signInText(r, n)})` : ""}`); continue; }
    const was = isSettings(entry) ? entry : {}, now = file[n];
    for (const [k, what] of REBUILT) if ((was[k] ?? null) !== (now[k] ?? null)) out.push(`${named(n)}: ${what} back to the suggestion, ${said(k, was[k])} ${arrow} ${said(k, now[k])}`);
    // A setting written as null is the same as one left out; a key that is no setting is gone whatever it held.
    const dropped = Object.keys(was).filter((k) => !REBUILT.some(([x]) => x === k) && (json(was[k] ?? defaults[k]) !== json(now[k] ?? defaults[k]) || (!Object.hasOwn(SUB_DEFAULTS, k) && !Object.hasOwn(now, k))));
    if (dropped.length) out.push(`${named(n)}: ${dropped.join(", ")} not kept`);
  }
  for (const n of Object.keys(file)) if (!Object.hasOwn(before, n)) out.push(`${named(n)}: added · ${describe(n, file[n])}`);
  const known = (k: string) => k === "otel" || Object.hasOwn(DEFAULTS, k); // the settings routr reads at the top of the file
  const top = Object.keys(rebuild.file).filter((k) => k !== "subscriptions" && (json(rebuild.file[k]) !== json(config[k]) || (!known(k) && !Object.hasOwn(config, k))));
  for (const k of top) out.push(`${k} ${json(rebuild.file[k])}: ${!Object.hasOwn(config, k) || config[k] === undefined ? "not kept" : `back to routr's default, ${json(config[k])}`}`);
  return out;
}
