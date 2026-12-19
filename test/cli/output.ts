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
