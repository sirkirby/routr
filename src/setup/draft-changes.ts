// A draft compares with the settings the file would supply without these answers. Existing files can
// hold malformed values, so comparison and rendering both retain those values until a person changes them.
import { said } from "./settings-review.mjs";

const fields = {
  default_model: ["model", "models"], default_effort: ["effort", "efforts"],
  hardest_work: ["hardest work", "hardest"], reserve: ["reserve", "reserves"],
  use: ["account use", "uses"], share: ["launch share", "shares"],
} as const;
type Key = keyof typeof fields;
export const KEYS = Object.keys(fields) as Key[];
type Settings = Partial<Record<Key | "enabled", unknown>>;
type Draft = {
  before: Settings; now: Settings; account: boolean; added: boolean; takesEffort: boolean;
  touched?: ReadonlySet<string>; unheldWas(key: Key): unknown;
};

export function draftChanges({ before, now, account, added, takesEffort, touched, unheldWas }: Draft, arrow: string) {
  const lines: string[] = [];
  const writes: Partial<Record<(typeof fields)[Key][1] | "switches", unknown>> = {};
  if (added || (before.enabled !== false) !== now.enabled) {
    writes.switches = now.enabled;
    lines.push(now.enabled ? "turned on" : "turned off (settings kept)");
  }
  for (const key of KEYS) {
    const [label, target] = fields[key];
    const fallback = account && key === "use" ? "normal" : null;
    const a = before[key] ?? unheldWas(key) ?? fallback, b = now[key] ?? fallback;
    if (a !== b) {
      const old = said(key, a), value = said(key, b);
      lines.push(`${label} ${a == null && old === value ? "none" : old} ${arrow} ${value}`);
    }

    // Accounts only write explicit overrides. A missing harness starts with its suggested settings,
    // so clearing its starter model is an explicit write too.
    const value = now[key];
    if (account) {
      if (!touched?.has(key) || (value ?? null) === (before[key] ?? fallback)) continue;
    } else if (key === "use") {
      if (!value || value === before.use) continue;
    } else if (key === "hardest_work" || key === "reserve") {
      if (value === (before[key] ?? unheldWas(key))) continue;
    } else if ((key === "default_effort" && !takesEffort) || a === b) continue;
    writes[target] = key === "default_model" ? value || null : key === "default_effort" ? value ?? null : key === "share" ? value ?? "off" : value;
  }
  return { lines, writes };
}

// Seed only missing values. A reserve already chosen stays put when hardest work needs a default.
// A flag or a guided answer overrides either suggestion, including one for an existing account.
export const PAIR = ["hardest_work", "reserve"] as const;
type Pair = Partial<Pick<Settings, typeof PAIR[number]>>;
export function subscriptionDefaults(found: string[], saved: Record<string, Pair>, harnesses: Record<string, { suggested: Pair }>,
  hardest: Record<string, unknown>, reserves: Record<string, unknown>) {
  const fresh = found.filter((n) => !saved[n]);
  const settings: Record<string, Pair> = Object.create(null);
  for (const n of new Set([...fresh, ...Object.keys(saved)])) {
    if (!Object.hasOwn(harnesses, n)) continue;
    for (const k of PAIR) if (saved[n]?.[k] === undefined) (settings[n] ??= {})[k] = harnesses[n].suggested[k];
  }
  for (const [n, v] of Object.entries(hardest)) settings[n] = { ...settings[n], hardest_work: v };
  for (const [n, v] of Object.entries(reserves)) settings[n] = { ...settings[n], reserve: v };
  return { fresh, settings };
}
