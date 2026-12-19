import type { capacityView } from "../../src/advice/capacity.ts";
import type { summarize } from "../../src/usage/reading.ts";
import type { usageUnavailable } from "../../src/usage/usage-failure.ts";

type Input<T, Value extends T> = Value;
type Row = ReturnType<typeof summarize>;
export type CapacityRow = Input<Parameters<typeof capacityView>[1][number], Row>;
// @ts-expect-error Every row identifies its subscription.
export type InvalidRows = Input<Parameters<typeof usageUnavailable>[0], Omit<Row, "pool">[]>;
// @ts-expect-error A missing reading has null headroom, not an absent field.
export type MissingHeadroom = Input<Parameters<typeof capacityView>[1][number], Omit<Row, "headroom">>;

type Capacity = Parameters<typeof capacityView>;
export type Supplied = Input<Capacity[1][number], { pool: string; source: string; given: true; ageSec: 0; windows: []; headroom: number }>;
export type Exclusion = Input<Capacity[1][number], { pool: string; signedIn: false; note: string }>;
export type Lazy = Input<Capacity[3], typeof import("../../src/advice/shares.mjs").recentLaunches>;
export type Saved = Input<Parameters<typeof summarize>[0], { pool: string; source: string; cls: "capped"; windows: [{ name: string; usedPct: null }] }>;
export type Configured = Input<Capacity[2], { subscriptions: { example: { reserve: number; hardest_work: string } } }>;
// @ts-expect-error Ranking needs both the reserve and the hardest work accepted.
export type NoLevel = Input<Capacity[2], { subscriptions: { example: { reserve: number } } }>;

type Refresh = typeof import("../../src/usage/usage-readings.ts").usageReadings;
type LoadedConfig = ReturnType<typeof import("../../src/setup/config.ts").loadConfig>["config"];
export type RefreshConfig = Input<Parameters<Refresh>[0], { configPath: null; config: LoadedConfig }>;
// @ts-expect-error default config is explicit so a detached refresh uses the same settings
export type MissingPath = Input<Parameters<Refresh>[0], { config: LoadedConfig }>;
type LiveRow = Awaited<ReturnType<ReturnType<Refresh>["live"]>>[number]["row"];
export type LiveCapacity = Input<Capacity[1][number], LiveRow>;
export type ServedExclusion = Input<Parameters<typeof import("../../src/usage/usage.ts").servedRow>[0], Exclusion>;

type Served = import("../../src/usage/usage.ts").Served;
// @ts-expect-error A public reading carries no private timestamp.
export type PrivateTimestamp = Extract<Served["row"], { class: string }>["takenAt"];
export type NoLegacy = Input<Parameters<typeof import("../../src/usage/usage-readings.ts").fileStore>[1], { legacy: null }>;
