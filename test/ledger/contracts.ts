import type { append, launchEntry, closeEntry, toEntry, appendRow, judgeEntry } from "../../src/ledger/ledger.ts";

type Input<T, Value extends T> = Value;
type Launch = ReturnType<typeof launchEntry>;
export type Launched = Input<Parameters<typeof appendRow>[0], Launch>;
export type Closed = Input<Parameters<typeof appendRow>[0], ReturnType<typeof closeEntry>>;
export type Recorded = Input<Parameters<typeof append>[0], ReturnType<typeof toEntry>>;
export type Judged = Input<Parameters<typeof append>[0], ReturnType<typeof judgeEntry>>;
// @ts-expect-error A launch has no verdict yet.
export type Unjudged = Input<Parameters<typeof append>[0], Launch>;
