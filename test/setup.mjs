// Preloaded before every test file (bunfig.toml). Tests call no harness and touch nothing of the maintainer's.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

// A stub herdr goes first on PATH, so a test that reaches past its fake is refused instead of driving the maintainer's
// own herdr (a wrong argument once opened four real Grok panes there, 2026-09-25). Windows looks a command up by
// PATHEXT and skips the extensionless stub, so there the folders holding herdr leave PATH.
// The same for herdr-core's hc and the app's herdr-app.
const withoutHerdr = (path) => process.platform !== "win32" ? path
  : path.split(delimiter).filter((d) => !["herdr", "hc", "herdr-app"].flatMap((n) => [`${n}.exe`, `${n}.cmd`, `${n}.bat`]).some((f) => existsSync(join(d, f)))).join(delimiter);
process.env.PATH = join(import.meta.dir, "fixtures", "no-herdr") + delimiter + withoutHerdr(process.env.PATH ?? "");
// git -C alone cannot override the caller's index, checkout, config or hooks.
// Tests exercising Git overrides add their own only after this preload.
for (const key of Object.keys(process.env)) if (/^GIT_/i.test(key)) delete process.env[key];
delete process.env.HERDR_ENV;
// A real lead session would override the fixture’s --lead-session and add its id to worker baggage.
for (const k of ["CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "CODEX_SESSION_ID", "CURSOR_CONVERSATION_ID", "GROK_SESSION_ID", "ANTIGRAVITY_CONVERSATION_ID", "KIRO_SESSION_ID"]) delete process.env[k];
// Run from a terminal of the Herdr app, a launch would otherwise go to its terminal backend, and to the real hc.
for (const k of ["HC_TERMINAL_ID", "HC_TERMINAL_SOCKET", "HC_SCOPE"]) delete process.env[k];
// A folder the caller's own harness was pointed at (an extra account, a routr worker's account) is not the fixture's.
const { HARNESSES } = await import("../src/harnesses/harnesses.ts");
for (const h of Object.values(HARNESSES)) if (h.folder?.variable) delete process.env[h.folder.variable];
delete process.env.ROUTR_HOME; // routr's folders are under each test's scratch home, never a folder the maintainer named
process.env.ROUTR_NO_REFRESH = "1"; // no detached usage refresh, and nothing written to the real cache
process.env.ROUTR_NO_UPDATE = "1";  // no release lookup, and no detached updater
process.env.ROUTR_NO_USED_READ = "1"; // no harness asked what a session used when a test cleans a worker up

// Every folder a test makes is inside one scratch folder, removed when the run ends however a test ended, and nothing
// is written into test/. Every CLI a test spawns sees a scratch home, never the maintainer's own (its config, ledger,
// cache). A spawn that could start a harness also empties PATH: a logged-out harness opens a browser to sign in.
const scratch = mkdtempSync(join(tmpdir(), "routr-test-"));
process.env.ROUTR_TEST_SCRATCH = scratch;
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
process.env.HOME = process.env.USERPROFILE = mkdtempSync(join(scratch, "home-"));
