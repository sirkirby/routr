import type { advise, Answers } from "../../src/advice/advise.ts";
import type { shareView } from "../../src/advice/shares.ts";

type Input<T, Value extends T> = Value;
// @ts-expect-error An answer about risk is required even with a confident level.
export type NoRisk = Input<Parameters<typeof advise>[0], Omit<Answers, "high_blast_radius">>;
// @ts-expect-error Share weights are numbers after configuration validation.
export type TextShare = Input<Parameters<typeof shareView>[2], { example: { share: string } }>;
