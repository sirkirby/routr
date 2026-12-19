import type { advise, Answers } from "../../src/advice/advise.ts";
import type { shareView } from "../../src/advice/shares.ts";

type Input<T, Value extends T> = Value;
// @ts-expect-error An answer about risk is required even with a confident level.
export type NoRisk = Input<Parameters<typeof advise>[0], Omit<Answers, "high_blast_radius">>;
// @ts-expect-error Share weights are numbers after configuration validation.
export type TextShare = Input<Parameters<typeof shareView>[2], { example: { share: string } }>;

import type { ask } from "../../src/advice/systemone.ts";
import type { questions, checkQuestions } from "../../src/advice/questions.ts";
import type { readReport } from "../../src/advice/check.ts";

type Sizing = Awaited<ReturnType<typeof ask<typeof questions>>>;
type Report = Awaited<ReturnType<typeof ask<typeof checkQuestions>>>;
export type SizingInput = Input<Parameters<typeof advise>[0], Sizing["answers"]>;
export type ReportInput = Input<Parameters<typeof readReport>[0], Report["answers"]>;
// @ts-expect-error A worker report cannot size a task.
export type WrongQuestions = Input<Parameters<typeof advise>[0], Report["answers"]>;
