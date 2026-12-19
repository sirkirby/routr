import type { encodeLogs, encodeTraces, headroomObservation, encodeHeadroom } from "../../src/observability/otel.ts";
import type { commandTrace } from "../../src/observability/traces.ts";
type Input<T, Value extends T> = Value;
type Span = Parameters<typeof encodeTraces>[0][number];
export type Gauge = Input<Parameters<typeof encodeHeadroom>[0][number], NonNullable<ReturnType<typeof headroomObservation>>>;
// @ts-expect-error An unfinished span cannot be exported.
export type Incomplete = Input<Span, Omit<Span, "endTimeUnixNano">>;
// @ts-expect-error A span is not a log record.
export type NotLog = Input<Parameters<typeof encodeLogs>[0][number], Span>;
export type CommandResult = Input<Promise<number>, ReturnType<typeof commandTrace<Promise<number>>>>;
