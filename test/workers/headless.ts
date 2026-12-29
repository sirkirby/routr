import { ADAPTERS, headlessArgv, readEvent } from "../../src/workers/backends/headless-adapters.ts";

function check(raw: unknown) {
  // @ts-expect-error Unclassified harness data is not a session ID.
  headlessArgv({ session: raw });
  const event = readEvent("{}");
  // @ts-expect-error A stream event need not carry a result.
  if (event) event.result.failed;
  // @ts-expect-error Every connection needs the child's input and output pipes.
  ADAPTERS.codex.connect(null, { emit() {} });
}
export type Contract = typeof check;
