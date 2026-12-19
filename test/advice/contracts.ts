import type { advise, Answers } from "../../src/advice/advise.ts";
import type { shareView } from "../../src/advice/shares.ts";

type Input<T, Value extends T> = Value;
// @ts-expect-error An answer about risk is required even with a confident level.
export type NoRisk = Input<Parameters<typeof advise>[0], Pick<Answers, "level" | "work_type">>;
// @ts-expect-error Share weights are numbers after configuration validation.
export type TextShare = Input<Parameters<typeof shareView>[2], { example: { share: string } }>;
export type PipedAdvice = Input<Parameters<typeof import("../../src/advice/advice-file.ts").readAdvice>[0], 0>;
export type Uncertain = Input<Answers["level"], { score: 1; probabilities: { "1": 0.5 } }>;
