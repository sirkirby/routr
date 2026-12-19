import { checkRecord, newRecord } from "../../src/workers/worker-record.ts";
import { workerSession } from "../../src/workers/worker-session.ts";

async function records(raw: unknown) {
  const base = { name: "example", kind: "codex", model: "model", cwd: "." };
  newRecord(base, { backend: "headless" });
  // @ts-expect-error Terminal workers need a name and saved configuration locations.
  newRecord(base, { backend: "terminal" });
  // @ts-expect-error A pane needs a terminal identity and its ownership flag.
  newRecord(base, { backend: "pane", pane: "one" });
  const saved = checkRecord(raw, base.name);
  // @ts-expect-error A legacy record has not proved its model.
  if (saved) saved.model.toLowerCase();
  const match = await workerSession(base);
  // @ts-expect-error The harness may not have a session source.
  match.session.toLowerCase();
}
export type RecordContract = typeof records;
