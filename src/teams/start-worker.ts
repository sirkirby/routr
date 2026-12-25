// Loaded only for a verified lead's explicit launch request.
import { warningCode } from "../cli/warnings.ts";
import { launch, type LaunchStage } from "../launch/launch.ts";
import type { Caller } from "./participants.ts";
import { team } from "./team.ts";

export async function startWorker(path: string, who: Caller, args: string[], current: () => Promise<boolean>) {
  if (who.role !== "lead") return;
  const enroll = team(path).enrollment(who, false);
  let run: string | undefined, confirmed = false;
  let stage: LaunchStage = "inputs";
  const result = await launch([...args, "--cwd", path, "--lead-session", who.session], {
    stage: value => { stage = value; },
    async enroll(spec) {
      // Account, sign-in and worktree checks can outlive the connection.
      // Recheck immediately before reserving and starting the holder.
      if (!await current()) throw new Error("lead unavailable");
      const settle = await enroll(spec);
      run = spec.run;
      return async outcome => {
        const state = await settle(outcome);
        confirmed = state === "accepted";
        return state;
      };
    },
  });
  const warnings = result.warnings.map(warningCode).filter(code => code === "worktree_left" ||
    code === "branch_changed" || code === "branch_unowned" || code === "prompt_uncertain");
  // Never copy command arguments, paths, task text, session ids or
  // diagnostics into the server reply. Enrollment and delivery differ.
  return {
    name: result.name, launch_id: result.launch_id, run_id: result.run_id,
    state: result.state === "prompted" ? "prompted" : result.worker || run ? "inspect" : "refused",
    enrollment: confirmed ? "confirmed" : run ? "unconfirmed" : "none",
    ...(result.state !== "prompted" ? { stage } : {}),
    ...(run ? { run } : {}), warnings,
  };
}
