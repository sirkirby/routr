// Shared by environment construction and saved worker validation. Keep help independent of the harness registry.
import { routrHomeDir } from "./state-files.ts";

export const OWN_FOLDERS = "ROUTR_HOME";
export const CONFIG_LOCATIONS = Object.freeze(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME", OWN_FOLDERS]);
const LOCATION = /^[^\0-\x1f\x7f]{1,4096}$/;
// ROUTR_HOME only as routr itself takes it (a full path): a record changed since launch hands a worker no other.
const valid = (n: string, v: unknown, platform: NodeJS.Platform): v is string =>
  typeof v === "string" && LOCATION.test(v) && (n !== OWN_FOLDERS || routrHomeDir(v, { platform }) !== null);
export const locations = (get: (name: string) => unknown, platform: NodeJS.Platform) => Object.fromEntries(CONFIG_LOCATIONS.flatMap((n): [string, string][] => {
  const v = get(n);
  return valid(n, v, platform) ? [[n, v]] : [];
}));

// An older record can omit locations. A damaged one must never silently inherit the core's login.
export function validLocations(saved: unknown) {
  if (saved === undefined) return true;
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return false;
  // Snapshot keys are canonical even on Windows. The reader ignores older, retired variables.
  return Object.entries(saved).every(([name, value]) => {
    const canonical = name.toUpperCase();
    return !CONFIG_LOCATIONS.includes(canonical) || (name === canonical && valid(name, value, process.platform));
  });
}
