// A saved account must be usable before a worker can be managed or its harness started.
// Keep this check independent of the registry. Help reads the worker name rule at startup.
import { configDirOf } from "../platform/state-files.ts";

export type AccountRegistry = Record<string, { folder?: { unnamed?: boolean } }>;
export const extraName = (kind: string, name: string) => name.startsWith(`${kind}-`) && /^[a-z][a-z0-9_-]{0,31}$/.test(name);

export function readAccountFields(w: Record<string, unknown>, registry: AccountRegistry): {
  issue: string | null; account?: { subscription: string; config_dir: string; default_folder?: boolean };
} {
  if (w.subscription === undefined && w.config_dir === undefined && w.default_folder === undefined) return { issue: null };
  if (typeof w.subscription !== "string" || !w.subscription.trim() || typeof w.config_dir !== "string" || !w.config_dir.trim())
    return { issue: "Worker record has incomplete account settings" };
  if (!configDirOf(w.config_dir)) return { issue: "Worker record's account folder is not a full path" };
  if (w.default_folder !== undefined && typeof w.default_folder !== "boolean") return { issue: "Worker record has an invalid default_folder" };
  const kind = w.kind, folder = typeof kind === "string" && Object.hasOwn(registry, kind) ? registry[kind].folder : undefined;
  if (!folder || typeof kind !== "string" || (w.subscription !== kind && (!extraName(kind, w.subscription) || Object.hasOwn(registry, w.subscription))))
    return { issue: "Worker record has an account that does not belong to this harness" };
  if (w.default_folder && !folder.unnamed) return { issue: "Worker record has an invalid default_folder" };
  return { issue: null, account: { subscription: w.subscription, config_dir: w.config_dir, default_folder: w.default_folder } };
}
