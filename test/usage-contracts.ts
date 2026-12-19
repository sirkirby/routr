import type { capacityView } from "../src/advice/capacity.ts";
import type { summarize } from "../src/usage/reading.ts";
import type { usageUnavailable } from "../src/usage/usage-failure.ts";

type Input<T, Value extends T> = Value;
type Row = ReturnType<typeof summarize>;
export type CapacityRow = Input<Parameters<typeof capacityView>[1][number], Row>;
// @ts-expect-error Only normalized rows can be passed to the failure reporter.
export type InvalidRows = Input<Parameters<typeof usageUnavailable>[0], number>;
// @ts-expect-error A missing reading has null headroom, not an absent field.
export type MissingHeadroom = Input<Parameters<typeof capacityView>[1][number], Omit<Row, "headroom">>;
