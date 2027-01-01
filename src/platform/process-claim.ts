// A local process claim, shared by headless holders and mail listeners.
import { readFileSync, readlinkSync } from "node:fs";
import { ancestors, startSync } from "./processes.ts";
import { harnessEnv } from "./worker-env.ts";
import { processAlive } from "./state-files.ts";

// The process namespace this process is in, where the system has them (Linux): one in another namespace is not seen
// from here, alive or not. Null where there is none to read.
const processSpace = () => { try { return process.platform === "linux" ? readlinkSync("/proc/self/ns/pid") : null; } catch { return null; } };
// Which start of the machine this is, by the identity the system gives each one (Linux's boot id, macOS's boot
// session). Compared for equality only, never as a time: a clock is set and a virtual machine resumed without the
// machine starting again. Null where the system does not say, and then nothing is concluded from it.
let machine: string | null | undefined;
export function machineStart() {
  if (machine !== undefined) return machine;
  let id = "";
  try {
    if (process.platform === "linux") id = readFileSync("/proc/sys/kernel/random/boot_id", "utf8");
    else if (process.platform === "darwin") id = String(startSync("/usr/sbin/sysctl", ["-n", "kern.bootsessionuuid"], { env: harnessEnv(), encoding: "utf8", timeout: 2000, maxBuffer: 4096, stdio: ["ignore", "pipe", "ignore"] }).stdout ?? "");
  } catch {}
  return machine = /^[0-9a-f-]{36}$/i.test(id.trim()) ? id.trim().toLowerCase() : null;
}
// The process that made a claim, as far as this one can tell. Null for a claim with no readable pid.
//   unseen: its claim names a process namespace that is not this one's, so nothing here says anything about it,
//           the start of the machine included: a container can be given an identity of its own.
//   gone:   the claim was made in another start of the machine, so its process ended with that one; or no process
//           has its id.
//   there:  a process has its id. Ids come round, so it may be another program by now: that errs toward "it may run".
// Whichever of the two the system did not give, to the claim or to this process, is left out of the judgement.
export function claimant(c: Record<string, unknown>) {
  if (typeof c.pid !== "number" || !Number.isInteger(c.pid)) return null;
  if (typeof c.ns === "string" && c.ns !== processSpace()) return "unseen";
  if (typeof c.boot === "string" && machineStart() && c.boot !== machineStart()) return "gone";
  return processAlive(c.pid) ? "there" : "gone";
}
export const processClaim = (at = Date.now()) => ({ pid: process.pid, at, boot: machineStart(), ns: processSpace() });

// Whether what started this command is still there, for a command that can outlive it: a harness killed outright
// leaves the shell it ran the command in, and the command, running (docs/harnesses.md).
//   gone:   a process that was above this one at the start has ended.
//   there:  every one of them is where it was.
//   unseen: the system does not say, or nothing but the process directly above could be read: no conclusion.
// Each look asks for the process ids, which is cheap. The list itself is read again once in `every`, or when asked
// (`now`): it also tells an ended process whose id is used again, or that nobody has collected yet.
export type Starter = (now?: boolean) => "there" | "gone" | "unseen";
export function startedBy({ every = 30_000, read = ancestors, alive = processAlive, clock = () => performance.now() } = {}): Starter {
  const first = read();
  let last: ReturnType<Starter> = first && first.length > 1 ? "there" : "unseen", at = clock();
  return (now = false) => {
    if (!first || last === "gone") return last;
    if (first.some((pid) => pid > 1 && !alive(pid))) return last = "gone";
    if (!now && clock() - at < every) return last;
    at = clock();
    const seen = read();
    if (seen && first.some((pid, i) => seen[i] !== undefined && seen[i] !== pid)) return last = "gone";
    return last = seen && first.length > 1 && seen.length >= first.length ? "there" : "unseen";
  };
}
