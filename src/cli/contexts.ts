// The dispatcher supplies these values to the handlers selected by each command's reach.
type Shared = { args: string[]; print(value: unknown, indent?: number): void };
export type First = Shared & { settings: { settings(): object }; failed(error: unknown): object; loadConfig(path?: string): object };
export type Global = Shared & {
  mode: string; configPath: string | undefined; lead: string | null;
  given: Record<string, number>; notes: string[]; loaded(): object;
  take(flag: string): string | undefined; takeAll(flag: string): (string | undefined)[]; warnings(reason: string): string[];
};
