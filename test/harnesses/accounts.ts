// Pin the actual registry and normalized defaults to their consumers across the JavaScript boundary.
import type { accountsFor } from "../../src/harnesses/accounts.ts";
import type { HARNESSES } from "../../src/harnesses/harnesses.mjs";
import type { SUB_DEFAULTS } from "../../src/setup/config.mjs";
import type { capacityView } from "../../src/advice/capacity.ts";

type Fits<Contract, Value extends Contract> = Value;
type Accounts = ReturnType<typeof accountsFor>;
type Defaults = { subscriptions: { example: typeof SUB_DEFAULTS } };
export type Folders = Fits<Parameters<typeof accountsFor>[0], typeof HARNESSES>;
export type AccountDefaults = Fits<Parameters<Accounts["accountOf"]>[1], Defaults>;
export type CapacityDefaults = Fits<Parameters<typeof capacityView>[2], Defaults>;
export type RawName = Fits<Parameters<Accounts["accountName"]>[0], unknown>;
export type RawAddition = Fits<Parameters<Accounts["newAccountName"]>[0], unknown>;
// @ts-expect-error A folder needs both a default path and an environment variable.
export type MissingVariable = Fits<Parameters<typeof accountsFor>[0], { example: { label: string; folder: { default: string } } }>;
