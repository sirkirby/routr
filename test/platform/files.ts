import { readJsonFile, takeLock, writeJsonAtomic } from "../../src/platform/state-files.ts";

function checkFile(file: string) {
  const result = readJsonFile(file);
  if (result.absent || result.unreadable) return;
  // @ts-expect-error a successful read proves JSON syntax only
  result.value.turn;
  // @ts-expect-error stale ownership must be checked at the time of takeover
  takeLock(file, true);
  // @ts-expect-error retry budgets are milliseconds
  writeJsonAtomic(file, {}, { busyFor: "10" });
}
export type FileContract = typeof checkFile;
