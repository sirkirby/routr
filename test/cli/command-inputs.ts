import type { adviseCommand, checkCommand, recordCommand, usageCommand } from "../../src/cli/commands.ts";

type Accepts<T, Input extends T> = Input;
export type Dispatch = Accepts<Parameters<typeof adviseCommand>[0], "dispatch">;
// @ts-expect-error Only brief-reading commands may request advice.
export type WrongCommand = Accepts<Parameters<typeof adviseCommand>[0], "record">;
// @ts-expect-error A report flag holds one file path.
export type ReportList = Accepts<Parameters<typeof checkCommand>[0], { report: string[] }>;
// @ts-expect-error The parser passes repeated causes as a list.
export type SingleCause = Accepts<Parameters<typeof recordCommand>[0], { causes: string }>;
// @ts-expect-error Parsed headroom is numeric.
export type RawHeadroom = Accepts<Parameters<typeof usageCommand>[2], { example: string }>;
