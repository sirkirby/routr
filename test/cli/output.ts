import { answer } from "../../src/cli/output.ts";
import { doNext, runNext } from "../../src/cli/next.ts";
import { warning } from "../../src/cli/warnings.ts";

const reply = answer({ ok: true, id: "example", next: [doNext("Review"), runNext("Check", ["routr", "doctor"])] });
reply.id.toUpperCase();
for (const step of reply.next) {
  if (step.kind === "run") step.argv.join(" ");
  // @ts-expect-error instructions cannot be executed as a command
  else step.argv.join(" ");
}
// @ts-expect-error warning codes must be registered at their origin
warning("missing_warning", "example");
// @ts-expect-error the envelope carries a boolean result
answer({ ok: "yes" });
answer({ ok: false });
// @ts-expect-error unavailable parts include fixed recovery guidance
answer({ unavailable: [{ part: "ledger", code: "unreadable" }] });
// @ts-expect-error an error is text
answer({ ok: false, error: 1 });
// @ts-expect-error a successful answer cannot carry an error
answer({ ok: true, error: "failed" });

import type { dashCommand } from "../../src/views/dash.ts";
type Dashboard = Extract<ReturnType<typeof dashCommand>, { file: unknown }>;
function dashboard(reply: Dashboard) {
  reply.file.toUpperCase();
  // @ts-expect-error dashboard output is checked at the producer
  reply.ok = "yes";
}
export type DashboardContract = typeof dashboard;
