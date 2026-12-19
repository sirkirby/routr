import { parseLaunchArgs, type LaunchArgs } from "../../src/launch/launch.ts";
import { launchContext } from "../../src/launch/launch-index.ts";

function launchContract(args: string[], raw: unknown) {
  const options: LaunchArgs = parseLaunchArgs(args);
  options.timeout.toFixed();
  options.subscription.toUpperCase();
  // @ts-expect-error Timeout has already been normalized to milliseconds.
  options.timeout = "3s";
  // @ts-expect-error A launch need not have an account folder.
  options.account.dir.toUpperCase();
  const context = launchContext(raw);
  // @ts-expect-error A malformed entry never supplies a trace.
  context.traceId.toLowerCase();
}
export type Contract = typeof launchContract;
