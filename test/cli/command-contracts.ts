// Check every real table entry, keeping each literal name and reach mode from the JavaScript definition.
import type { COMMANDS } from "../../src/cli/command-table.mjs";

type Command<Name> = {
  name: Name;
  description: string;
  exit: "zero" | "natural" | "ok" | "own";
  trace: false | { state: boolean; lead: boolean; links: boolean; untraced?: (line: string[]) => boolean };
  autoUpdate: boolean;
  decisionModel: "assessment" | "check" | "probe" | null;
  advice: boolean;
} & (
  | { reach: "early"; run: null; exit: "own" }
  | { reach: "first"; run: (ctx: First) => Promise<unknown> }
  | { reach: "brief" | "globals"; run: (ctx: Global) => Promise<unknown> }
);
type Shared = { args: string[]; print(value: unknown, indent?: number): void };
type First = Shared & { settings: object; failed(error: unknown): object; loadConfig(path?: string): object };
type Global = Shared & {
  mode: string; configPath: string | undefined; lead: string | null;
  given: Record<string, number>; notes: string[]; loaded(): object;
  take(flag: string): string | undefined; takeAll(flag: string): string[]; warnings(reason: string): string[];
};

type Check<T extends { [K in keyof typeof COMMANDS]: Command<K> }> = T;
export type CheckedCommands = Check<typeof COMMANDS>;
