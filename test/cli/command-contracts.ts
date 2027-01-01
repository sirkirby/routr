// Check every real table entry, keeping each literal name and reach mode from the table.
import type { First, Global } from "../../src/cli/contexts.ts";
import type { COMMANDS } from "../../src/cli/command-table.ts";

type Handler<C> =
  | { exit: "own"; run: (ctx: C) => Promise<number | null> }
  | { exit: "ok" | "natural"; run: (ctx: C) => Promise<{ ok: boolean }> }
  | { exit: "zero"; run: (ctx: C) => Promise<object | void> };

type Command<Name> = {
  name: Name;
  description: string;
  trace: false | { state: boolean; lead: boolean; links: boolean; untraced?: (line: string[]) => boolean };
  refresh: "entry" | "activity" | "none" | ((line: string[]) => "entry" | "none");
  teamWarning: boolean;
  autoUpdate: boolean;
  decisionModel: "assessment" | "check" | "probe" | null;
  advice: boolean;
} & (
  | { reach: "early"; run: null; exit: "own" }
  | ({ reach: "first" } & Handler<First>)
  | ({ reach: "brief" | "globals" } & Handler<Global>)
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
// @ts-expect-error An acting command must return an answer with ok.
export type MissingOutcome = RequiredInput<Handler<First>, { exit: "ok"; run: () => Promise<{ state: string }> }>;
// @ts-expect-error A command handling its own output returns an exit code or null.
export type PrintedTwice = RequiredInput<Handler<Global>, { exit: "own"; run: () => Promise<{ ok: boolean }> }>;
