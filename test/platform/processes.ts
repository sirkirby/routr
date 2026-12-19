import { run } from "../../src/platform/processes.ts";
import { savedCarriers, launchCarrierWarnings } from "../../src/platform/worker-env.ts";

async function contracts(raw: unknown) {
  const fields = savedCarriers(raw);
  launchCarrierWarnings(fields);
  // @ts-expect-error only recognized carrier names are forwarded
  fields.carriers.NEW_HEADER = "fixture";
  // @ts-expect-error stopping on stdout returns text before the exit status is known
  await run("fixture", [], { status: true, until: () => true });
  const code = await run("fixture", [], { status: true });
  // @ts-expect-error status mode returns an exit code
  code?.trim();
  const text = await run("fixture", []);
  // @ts-expect-error normal mode returns text
  text?.toFixed();
}
export type ProcessContract = typeof contracts;

type Action = Awaited<ReturnType<typeof import("../../src/platform/hc.ts").actHc>>;
export function failureCode(result: Action): string | null {
  return result.ok ? null : result.code;
}
