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
//   gone:   a process that was above this one at the start, other than the one directly above, has ended.
//   there:  every one of them is where it was.
//   unseen: no conclusion. The list could not be read up to process 1, or held one process below that: a lone
//           shell may have lost its harness before this command began. Or the process directly above has ended and
//           the rest are there: a launcher that had done its work. The rest are still watched, so that gone can follow.
// Each look asks for the process ids, which is cheap. The list itself is read again once in `every`, or when asked
// (`again`): it also tells an ended process that nobody has collected yet, and one whose id is used again by a
// process with another process above it.
export type Starter = (again?: boolean) => "there" | "gone" | "unseen";
export function startedBy({ every = 30_000, read = ancestors, alive = processAlive, clock = () => performance.now() } = {}): Starter {
  let above = read() ?? [], launched = true, at = clock();
  const ended = (pid: number | undefined) => pid !== undefined && pid > 1 && !alive(pid);
  const whole = above.at(-1) === 1 && above.length > 2;
  let last: ReturnType<Starter> = whole ? "there" : "unseen";
  // Above `from` now, against what was: the first place that holds another process, or -1, and whether all could be read.
  const look = (from: number, was: number[]) => {
    const now = was.length ? read(from) ?? [] : [];
    return { other: was.findIndex((pid, i) => now[i] !== undefined && now[i] !== pid), full: now.length >= was.length };
  };
  return (again = false) => {
    if (!above.length || last === "gone") return last;
    if (above.slice(launched ? 1 : 0).some(ended)) return last = "gone";
    let left = launched && ended(above[0]);
    if (!left && !again && clock() - at < every) return last;
    at = clock();
    if (launched && !left) {
      const { other, full } = look(process.pid, above);
      if (other > 0) return last = "gone";
      if (other < 0) return last = whole && full ? "there" : "unseen";
      left = true;
    }
    if (left) { launched = false; above = above.slice(1); }
    return last = above.length && look(above[0]!, above.slice(1)).other >= 0 ? "gone" : "unseen";
  };
}
