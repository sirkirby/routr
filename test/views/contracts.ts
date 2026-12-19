import type { readFlags } from "../../src/cli/command-line.ts";
import type { boardCommand, Board } from "../../src/views/board.ts";
import type { renderTop } from "../../src/views/top.ts";

type Input<T, Value extends T> = Value;
export type BoardScreen = Input<Parameters<typeof renderTop>[0], Awaited<ReturnType<typeof boardCommand>>>;
type Options = ReturnType<typeof readFlags<{ "--cwd": "folder"; "--open-now": "switch" }>>;
export type Folder = Input<Options, { cwd: string; openNow: true }>;
// @ts-expect-error A folder takes a path.
export type NoFolder = Input<Options, { cwd: true }>;
// @ts-expect-error A warning on the board is already display text.
export type Wrapped = Input<Board["warnings"], { message: string }[]>;
