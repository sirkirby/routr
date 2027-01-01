// The dispatcher supplies these values to the handlers selected by each command's reach.
import type { loadConfig } from "../setup/config.ts";
type Loaded = ReturnType<typeof loadConfig>;
type Shared = { args: string[]; print(value: unknown, indent?: number): Promise<void> };
export type First = Shared & { repair?: boolean; configPath?: string; settings: { settings(): Loaded }; failed(error: unknown): { ok: boolean; error: string }; loadConfig: typeof loadConfig };
export type Global = Shared & {
  mode: string; configPath: string | undefined; lead: string | null;
  given: Record<string, number>; notes: string[]; loaded(): Loaded;
  take(flag: string): string | undefined; takeAll(flag: string): (string | undefined)[]; warnings(reason: string): string[];
};
