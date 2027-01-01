// Installers and already released updaters call "skill install" on the new
// binary. Keep its skill result and exit status independent of registration.
import { doNext } from "../cli/next.ts";
import { join } from "node:path";
import { accountName, accountSkillFolders, HARNESSES, KINDS, SKILLS } from "../harnesses/harnesses.ts";
import { signInHint } from "../harnesses/signin.ts";
import { executableFile, standalone } from "../platform/processes.ts";
import { ensureParent, home, lockActive, lockIsStale, releaseFileLock, routrHomeSet, SKILL_LOCK, takeLock, UNINSTALL_LOCK } from "../platform/state-files.ts";
import { leadHarness, type Installer, type RegistrationCheck } from "../teams/leads.ts";
import { signInIssue } from "./team-files.ts";
import { installSkill, sharedPath, type Folder } from "./skill-install.ts";

export const registrationRepair = (fromSource: boolean) => fromSource ? "Run the installed routr doctor --fix." : "Run routr doctor --fix.";
export function reviewWhy({ hook_trust, hooks_waiting }: RegistrationCheck): string | undefined {
  if (hook_trust !== "not_allowed" && hook_trust !== "changed") return;
  const events = hooks_waiting?.length ? ` (${hooks_waiting.join(", ")})` : "";
  return `Codex needs you to review routr's hooks${events}${hook_trust === "changed" ? " again" : ""}.`;
}
export type Wiring = RegistrationCheck & { skill?: "current" | "missing" | "outdated" | "conflict" | "kept"; harness: string; checked: string[]; state: "wired" | "unchanged" | "skipped" | "needs_you"; why?: string; next?: string };
type Options = {
  diagnose?: boolean; args: string[]; full?: boolean; binary?: string; accounts?: Folder[]; install?: typeof installSkill | null;
  installer?: (name: string) => Promise<Installer>;
  found?: Record<string, { installed: boolean; signed_in?: boolean; sign_in?: string }>;
};
type Settings = { subscriptions: Partial<Record<string, { enabled?: unknown; harness?: string; config_dir?: string }>> };
export async function wire(config: Settings, options: Options) {
  if (options.diagnose || options.args.includes("--dry-run") || options.install === null) return apply(config, options);
  const lock = SKILL_LOCK(), removing = () => lockActive(UNINSTALL_LOCK(home(), {}));
  const blocked = (why: string) => ({ ok: false, next: [doNext(why, "routr skill install")], installed: [], kept: [], failed: SKILLS.map(skill => ({ skill, where: sharedPath(home(), skill), error: why })),
    wiring: KINDS.map((harness): Wiring => ({ harness, checked: [], state: "skipped", why })) });
  const busy = "Another routr run is installing or removing routr. Let it finish, then retry.";
  if (removing()) return blocked(busy);
  try { ensureParent(lock); } catch { return blocked("Check write access to routr's state folder, then retry."); }
  if (!takeLock(lock, lockIsStale)) return blocked(lockActive(lock) ? busy :
    "Routr could not take its install lock. Let any other routr run finish, then retry. If it happens again, check write access to routr's state folder.");
  try {
    if (removing()) return blocked(busy);
    const binary = options.binary ?? (standalone() ? process.execPath : "");
    if (binary && !executableFile(binary)) return blocked("The routr executable is missing. Check the installation.");
    return await apply(config, options);
  } finally { releaseFileLock(lock); }
}
async function apply(config: Settings, { args, diagnose = false, full = true, binary = standalone() ? process.execPath : "",
  accounts = accountSkillFolders(config), install = installSkill, installer = name => leadHarness(name)!.installer(), found }: Options) {
  const dryRun = args.includes("--dry-run");
  const skills = diagnose ? undefined : install?.({ accounts, dryRun });
  const skip = dryRun ? "Dry run leaves harness settings alone."
    : args.includes("--config") ? "Run without --config to wire the default accounts."
    : routrHomeSet() ? "Unset ROUTR_HOME to wire the default accounts."
    : !full ? "A single settings change leaves harness settings alone."
    : !binary && !diagnose ? "Run the installed routr to wire harnesses outside a source checkout." : undefined;
  // In parallel, with bounded process calls in each adapter. The longest path
  // is Codex: status (5s), read, list, batch, verification and trust (5 x 6.5s).
  const wiring = await Promise.all(KINDS.map(async (harness): Promise<Wiring> => {
    const entry = HARNESSES[harness]!, lead = leadHarness(harness);
    const checked = ["skill"], row: Omit<Wiring, "state"> = { harness, checked };
    const here = (where: string) => SKILLS.some(skill => where === sharedPath(home(), skill) ||
      entry.skills && where === join(home(), entry.skills, skill) ||
      accounts.some(a => accountName(a.label)?.harness === harness && where === join(a.path, skill)));
    const changed = skills?.installed?.some(s => here(s.where) && !s.how.startsWith("unchanged"));
    const problem = skills?.failed?.some(s => here(s.where)) || skills?.kept?.some(s => here(s.where));
    const skillIssue: Wiring = { ...row, state: "needs_you", why: "A skill could not be refreshed.", next: "Check the kept or failed skills and retry routr skill install." };
    if (dryRun) return { ...row, state: "skipped", why: skip };
    try {
      const installed = found ? found[harness]?.installed : (await import("./doctor.ts")).which(entry.executable);
      if (!installed) return { ...row, state: "skipped", why: "Harness not found on PATH." };
      if (!lead) return problem ? skillIssue : { ...row, state: changed ? "wired" : "unchanged" };
      const reason = skip ?? (config.subscriptions[harness]?.enabled === false ? "Turned off in routr settings." : undefined);
      if (reason) return problem ? skillIssue : { ...row, state: "skipped", why: reason };
      if (found && !found[harness]?.signed_in) {
        const issue = signInIssue(found[harness]?.sign_in === signInHint(entry, "no answer") ? "no answer" : "no");
        return { ...row, state: "needs_you", why: issue.message, next: diagnose && found[harness]?.sign_in === signInHint(entry, "no")
          ? signInHint(entry, "no") : issue.next };
      }
      checked.push("hooks", "mcp");
      const result = await (await installer(harness)).configure(diagnose ? "diagnose" : "wire",
        { binary, ...(diagnose && { check: async () => !!found?.[harness]?.signed_in }) });
      if (diagnose) {
        row.hooks = result.hooks;
        row.mcp = result.mcp;
      }
      if (result.hook_trust) {
        row.hook_trust = result.hook_trust;
        if (result.hooks_waiting?.length) row.hooks_waiting = result.hooks_waiting;
        checked.push("hook_trust");
      }
      if (problem && result.skipped) return skillIssue;
      if (!result.ok) return { ...row, state: result.skipped ? "skipped" : "needs_you", why: result.text, next: result.next ?? "Retry routr skill install." };
      const why = [], next = [];
      if (problem) { why.push(skillIssue.why); next.push(skillIssue.next); }
      if (diagnose && result.changed) {
        why.push("The local team registration is missing or incomplete.");
        next.push(registrationRepair(!binary));
      }
      if (lead.review && row.hook_trust) {
        const trust = row.hook_trust;
        const waits = reviewWhy(row);
        if (waits) why.push(waits);
        if (trust !== "allowed" && trust !== "turned_off" && (!diagnose || row.hooks === "current")) next.push(lead.review);
      }
      if (why.length) return { ...row, state: "needs_you", why: why.join(" "), next: next.join(" ") };
      return { ...row, state: !diagnose && (changed || result.changed) ? "wired" : "unchanged",
        ...(next.length && { next: next.join(" ") }) };
    } catch {
      return { ...row, state: "needs_you", why: "Harness settings unavailable.", next: "Check the default account and retry routr skill install." };
    }
  }));
  return { ok: true, ...skills, wiring };
}
