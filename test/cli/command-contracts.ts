// Check every real table entry, keeping each literal name and reach mode from the JavaScript definition.
import type { First, Global } from "../../src/cli/contexts.ts";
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
type Check<T extends { [K in keyof typeof COMMANDS]: Command<K> }> = T;
export type CheckedCommands = Check<typeof COMMANDS>;

// Negative controls for the required inputs at the dispatcher and adapter boundaries.
type RequiredInput<T, Value extends T> = Value;
type Worker = ReturnType<typeof import("../../src/workers/adapters.ts").workerFor>;
// @ts-expect-error First commands need access to the user's settings.
export type MissingSettings = RequiredInput<First, Omit<First, "settings">>;
// @ts-expect-error A global command must receive the notes accumulated during parsing.
export type MissingNotes = RequiredInput<Global, Omit<Global, "notes">>;
// @ts-expect-error A missing record is represented by null, never an absent field.
export type MissingRecord = RequiredInput<Worker, Omit<Worker, "record">>;
