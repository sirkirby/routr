// The settings actions of `routr team`, the same for every lead harness of the lead table. `status`, `enable`
// and `disable` cover each of them, or the one named after the action; `exclude` and `include` are one Git
// project's choice, which every lead harness follows. What a harness's own settings hold is its installer's.
import { HARNESSES, notReady } from "../harnesses/harnesses.ts";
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

// Registration is for a harness found installed and signed in, as setup's is. The registry asks, so the answer
// is kept under the login the harness's folder variable names, never under another's.
async function unreadyNow(harness: string) {
  const { notOnPath, which } = await import("./doctor.ts"), entry = HARNESSES[harness]!;
  return which(entry.executable) ? await notReady(harness, { fresh: true }) ?? undefined : notOnPath(entry);
}

async function projectChoice(exclude: boolean): Promise<Said> {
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
export async function teamCommand(args: string[], { installer = (h) => leadHarness(h)!.installer(), unready = unreadyNow,
  print = (line) => { (line.ok ? console.log : console.error)(line.text); } }: Seams = {}): Promise<number | undefined> {
  const [action, named, ...more] = args;
  const project = action === "exclude" || action === "include";
  if (more.length || (project ? named !== undefined
    : action !== "status" && action !== "enable" && action !== "disable" || named !== undefined && !leadHarness(named))) return;
  // Team state and every harness's registration are the default home's.
  if (routrHomeSet()) {
    print({ ok: false, text: "Local team settings need the default home. Unset ROUTR_HOME." });
    return 1;
  }
  if (project) {
    const said = await projectChoice(action === "exclude");
    print(said);
    return said.ok ? 0 : 1;
  }
  let failed = false, on = false;
  for (const harness of named === undefined ? leadHarnesses() : [named]) {
    const say = (ok: boolean, text: string) => print({ ok, text: HARNESSES[harness]!.label + ": " + text });
    // Enable takes the harnesses that are ready and leaves the others as they are: a failure for one named.
    const why = action === "enable" ? await unready(harness) : undefined;
    if (why) {
      say(named === undefined, `left as it is, ${why}.`);
      if (named !== undefined) failed = true;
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
      return "routr uninstall removed nothing. " + (error instanceof TeamFolderError ? label + ": " + error.message
        : `Check ${label} team settings with routr team status ${harness}. Repair the local registration before removing the binary.`);
    }
  }
}
