// A saved account must be usable before a worker can be managed or its harness started.
// Keep this check independent of the registry. Help reads the worker name rule at startup.
import { configDirOf } from "../platform/state-files.ts";

export function readAccountFields(w: Record<string, unknown>): {
  issue: string | null; account?: { subscription: string; config_dir: string; default_folder?: boolean };
} {
  if (w.subscription === undefined && w.config_dir === undefined && w.default_folder === undefined) return { issue: null };
  if (typeof w.subscription !== "string" || !w.subscription.trim() || typeof w.config_dir !== "string" || !w.config_dir.trim())
    return { issue: "Worker record has incomplete account settings" };
  if (!configDirOf(w.config_dir)) return { issue: "Worker record's account folder is not a full path" };
  if (w.default_folder !== undefined && typeof w.default_folder !== "boolean") return { issue: "Worker record has an invalid default_folder" };
  return { issue: null, account: { subscription: w.subscription, config_dir: w.config_dir, default_folder: w.default_folder } };
}
