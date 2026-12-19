import { headless } from "./backends/backend-headless.mjs";
import { terminal } from "./backends/backend-terminal.mjs";
import { pane } from "./backends/backend-pane-worker.mjs";
import type { executionFor } from "../launch/backends.mjs";

type Backend = ReturnType<typeof executionFor>;
type Action = { ok: boolean; state: string; said: string };
type Adapter = {
  follows(worker: unknown, operation: string): { why: string } | null;
  look(worker: unknown): Promise<{ view: { state: string } }>;
  pending(worker: unknown, reported: number): boolean;
  send(worker: unknown, text: string, context: unknown): Promise<Action>;
  stop(worker: unknown, context: unknown): Promise<Action>;
  end(worker: unknown, options: { dryRun: boolean; out: unknown; assertOwned(): void }, context: unknown): Promise<unknown>;
  release(worker: unknown, assertOwned: () => void): void;
};

// Where a worker runs, read from its record, picks the adapter that does what the commands ask of it. The one table.
// A record that names a backend this routr has no adapter for is read as headless, as every record was before
// terminal workers; so is a folder that is not routr's when a wait asks whether it runs. The table's own entries only:
// a record's `backend` is text from a file, and "constructor" or "__proto__" must not reach what an object inherits.
export const ADAPTERS = { headless, terminal, pane } satisfies Record<Backend, Adapter>;
