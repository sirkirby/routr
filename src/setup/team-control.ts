// The settings actions of `routr team`, the same for every lead harness of the lead table. `status`, `enable`
// and `disable` cover each of them, or the one named after the action; `exclude` and `include` are one Git
// project's choice, which every lead harness follows. What a harness's own settings hold is its installer's.
import { HARNESSES } from "../harnesses/harnesses.ts";
import { signInHint, signInState } from "../harnesses/signin.ts";
import { routrHomeSet } from "../platform/state-files.ts";
import { type Installer, leadHarness, leadHarnesses } from "../teams/leads.ts";
import { excludeProject, retryBusy, TeamFolderError } from "../teams/store.ts";

type Said = { ok: boolean; text: string };
type Seams = {
  installer?: (harness: string) => Promise<Installer>;
  // Why a harness cannot be registered now, or nothing.
  unready?: (harness: string) => Promise<string | undefined>;
  print?: (line: Said) => void;
};

// Registration is for a harness found installed and signed in, as setup's is.
async function notReady(harness: string) {
  const entry = HARNESSES[harness]!;
  if (!(await import("./doctor.ts")).which(entry.executable)) return `\`${entry.executable}\` was not found on PATH`;
  const { state } = await signInState(harness, entry, { fresh: true });
  return state === "yes" ? undefined : signInHint(entry, state);
}

async function projectChoice(exclude: boolean): Promise<Said> {
  if (routrHomeSet()) return { ok: false, text: "A project's team choice needs the default home. Unset ROUTR_HOME." };
  try {
    const excluded = await retryBusy(() => excludeProject(process.cwd(), exclude));
    return { ok: true, text: excluded ? "Excluded this Git project and its worktrees. Exclude again after moving or recloning it."
      : "Cleared the project exclusion. The global setting still applies." };
  } catch (error) {
    return { ok: false, text: error instanceof TeamFolderError ? error.message
      : "Project choice unconfirmed. Retry inside the Git project and check access to private Routr state. A session may still participate." };
  }
}

// The exit code, or nothing where `args` name no settings action (the caller says how the command is used).
export async function teamCommand(args: string[], { installer = (h) => leadHarness(h)!.installer(), unready = notReady,
  print = (line) => { (line.ok ? console.log : console.error)(line.text); } }: Seams = {}): Promise<number | undefined> {
  const [action, named, ...more] = args;
  if (more.length) return;
  if (action === "exclude" || action === "include") {
    if (named !== undefined) return;
    const said = await projectChoice(action === "exclude");
    print(said);
    return said.ok ? 0 : 1;
  }
  if (action !== "status" && action !== "enable" && action !== "disable" || named !== undefined && !leadHarness(named)) return;
  let failed = false, on = false;
  for (const harness of named === undefined ? leadHarnesses() : [named]) {
    const say = (ok: boolean, text: string) => print({ ok, text: HARNESSES[harness]!.label + ": " + text });
    // With no harness named, enable takes the ones that are ready and says which it left.
    const why = action === "enable" ? await unready(harness) : undefined;
    if (why) {
      if (named === undefined) say(true, `left as it is, ${why}.`);
      else { say(false, `not registered, ${why}.`); failed = true; }
      continue;
    }
    const said = await (await installer(harness)).configure(action);
    say(said.ok, said.text);
    if (said.ok) on = true;
    else failed = true;
  }
  if (action === "enable" && !failed && !on) {
    print({ ok: false, text: "No lead harness is ready, so nothing was registered." });
    return 1;
  }
  return failed ? 1 : 0;
}

// Why uninstall must wait, or nothing: a harness whose team registration is recorded, on or part-way, or whose
// state could not be read. Disable first, while the binary its entries name is still here.
export async function teamUninstallBlock(root: string, installer: NonNullable<Seams["installer"]> = (h) => leadHarness(h)!.installer()) {
  for (const harness of leadHarnesses()) {
    const label = HARNESSES[harness]!.label;
    try {
      if ((await installer(harness)).registered(root))
        return `routr uninstall removed nothing. ${label} still has a team registration. Run routr team disable before removing the binary.`;
    } catch (error) {
      return "routr uninstall removed nothing. " + (error instanceof TeamFolderError ? error.message
        : `Check ${label} team settings with routr team status ${harness}. Repair the local registration before removing the binary.`);
    }
  }
}
