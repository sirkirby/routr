import { rmSync } from "node:fs";

// Removes a temporary folder, waiting up to `ms` for Windows to let it go: a workspace just closed, or a process just
// ended, can still hold it (EBUSY, seen 2026-10-26 on Windows 11, herdr 0.9.5). Bun 1.4.3's rmSync ignores maxRetries
// (it threw EBUSY after 1 ms there), so the retry is here. Returns the seconds it waited; throws what the last try threw.
export async function removeWhenFree(path, ms = 60000) {
  const began = performance.now();
  for (;;) {
    try { rmSync(path, { recursive: true, force: true }); return (performance.now() - began) / 1000; }
    catch (e) { if (!["EBUSY", "EPERM", "ENOTEMPTY"].includes(e?.code) || performance.now() - began >= ms) throw e; }
    await new Promise((r) => setTimeout(r, 500));
  }
}
