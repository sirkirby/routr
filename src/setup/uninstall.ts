// `routr uninstall`: remove what the installer and `routr setup` put on this machine. By default the user's own data
// stays (config, decision provider keys, ledger), as with a typical uninstall; `--purge` removes that too. A person is shown the
// plan and asked; an agent or a script must pass `--yes`. Worktrees and herdr panes belong to the user's repos, not to routr.
// Headless workers are the exception that stops it: a worker's run folder (its reports, and while it runs, its holder,
// which is this binary) is routr's, and only `routr cleanup --worker` removes one with its checks. And the worktrees a
// headless launch made sit inside ~/.local/share/routr, so `--purge` would delete them unchecked. While any is there,
// uninstall removes nothing and says what to run (found in the doc sweep of 2026-10-23: `--purge` removed them whole).
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, unlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fields } from '../platform/fields.ts';
import { type Folder, type Skill, notOursWhy, owner, removeOwned, skillPlaces } from "./skill-install.ts";
import { CACHE_DIR, CONFIG_DIR, DATA_DIR, folderId, lockActive, lockIsStale, home as userHome, releaseFileLock, routrHomeSet, SKILL_LOCK, STATE_DIR, takeLock, UNINSTALL_LOCK, writeJsonAtomic, WORKTREES_DIR } from "../platform/state-files.ts";
import { standalone, start } from "../platform/processes.ts";
import { recordStore } from "../workers/worker-record.ts";
import { isOurStatusline } from "../views/statusline.ts";
import { accountSkillFolders, HARNESSES } from "../harnesses/harnesses.ts";
import { CONFIG_PATH, loadConfig } from "./config.ts";
import { leadHarness, leadHarnesses } from "../teams/leads.ts";
import { registrationDirectory } from "../teams/store.ts";
import { stat } from "./team-files.ts";
import { otelSenderRunning } from "../observability/otel.ts";


// A folder's entries; none when it is not there. Anything else unreadable is thrown: it is not known to be empty.
type Item = { path: string; what: string; skill?: Skill; state?: boolean; binary?: boolean };
type Locations = { home?: string; binary?: string | null; accounts?: Folder[] };
const failedPath = (e: unknown, fallback: string) => { const path = fields(e).path; return typeof path === "string" ? path : fallback; };
const entries = (p: string) => { try { return readdirSync(p).sort(); } catch (e) { if (fields(e).code === "ENOENT") return []; throw Object.assign(new Error(p), { path: p }); } };
const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch (e) { if (fields(e).code === "ENOENT") return false; throw Object.assign(new Error(p), { path: p }); } };
const emptyTree = (p: string): boolean => isDir(p) && entries(p).every((n) => emptyTree(join(p, n)));
// What would stop uninstall: workers, wherever they run (a run folder launch finished writing, running or not), run folders it did
// not finish, and anything under worktrees/ but empty folders (a worktree is <repo folder>/<branch> today; any other
// layout is reported, never trusted), plus paths it could not read.
export function leftovers(home = userHome()) {
  const workers = [], unknown = [], worktrees = [], unreadable = [];
  const store = recordStore(STATE_DIR(home)), dir = store.dir;
  try {
    for (const n of entries(dir)) {
      if (!isDir(join(dir, n))) continue; // a worker's lock file
      if (fields(store.read(n)).worker) workers.push(n); else unknown.push(join(dir, n));
    }
  } catch (e) { unreadable.push(failedPath(e, dir)); }
  const root = WORKTREES_DIR(home);
  try {
    for (const repo of entries(root)) {
      const r = join(root, repo);
      if (!isDir(r) || existsSync(join(r, ".git"))) { worktrees.push(r); continue; }
      for (const b of entries(r)) if (!emptyTree(join(r, b))) worktrees.push(join(r, b));
    }
  } catch (e) { unreadable.push(failedPath(e, root)); }
  return { workers, unknown, worktrees, unreadable };
}

// Why uninstall stops, and what to run first; null when nothing stops it.
export function blockedBy({ workers, unknown = [], worktrees, unreadable = [] }: ReturnType<typeof leftovers>, purge: boolean) {
  const steps = [];
  if (workers.length) steps.push(`workers are still here (${workers.join(", ")}): finish each with \`routr cleanup --worker <name>\` (it keeps a worktree with uncommitted work; stop a running one first with \`routr stop --name <name>\`)`);
  if (unknown.length) steps.push(`run folders a launch did not finish writing are here (${unknown.join(", ")}): look at each, and remove it yourself once nothing of it runs`);
  if (purge && worktrees.length) steps.push(`--purge would delete what a headless launch left under ~/.local/share/routr/worktrees, unchecked (${worktrees.join(", ")}): finish a worktree with \`routr cleanup --cwd <path> --path <path>\`, which keeps uncommitted work, look at anything else yourself, or uninstall without --purge to keep them`);
  if (unreadable.length) steps.push(`routr could not read ${unreadable.join(", ")}, so it cannot tell whether a worker or worktree is there: look at it`);
  return steps.length ? `routr uninstall removed nothing: ${steps.join("; ")}. Then run it again` : null;
}

// What would be removed, as data: a test can check the plan without touching a disk.
export function uninstallPlan({ home = userHome(), purge = false, binary = null, accounts = [] }: Locations & { purge?: boolean } = {}) {
  const remove: Item[] = [], keep: Item[] = [], notOurs: Item[] = [];
  if (binary) remove.push({ path: binary, what: "the routr binary", binary: true });
  // Each of routr's skills: each harness's link first, then the folder the links point at. Only routr's own: a link to
  // anything but routr's copy, or a folder of the same name routr did not write, stays (skill-install.ts, `owner`).
  for (const p of skillPlaces(home, accounts)) {
    if (p.state === "ours") remove.push({ path: p.path, what: `the ${p.skill} skill`, skill: p.skill });
    else if (p.state === "theirs") notOurs.push({ path: p.path, what: p.why! });
  }
  remove.push({ path: CACHE_DIR(home), what: "cache: usage snapshots, the dash page, update log, OpenTelemetry queue and sender state" });
  const left = leftovers(home);
  const data = [{ path: CONFIG_DIR(home), what: "your config and decision provider keys" },
    { path: DATA_DIR(home), what: left.worktrees.length ? "your ledger, and worktrees a headless launch made (yours to finish)" : "your ledger" }];
  (purge ? remove : keep).push(...data);
  // Last: it holds the uninstall lock, which keeps a launch from starting until everything else is gone. With no worker
  // left (blockedBy), what remains here includes local correspondence.
  remove.push({ path: STATE_DIR(home), what: "state including worker sockets, locks, team messages", state: true });
  const present = (l: Item[]) => l.filter((x) => { try { lstatSync(x.path); return true; } catch { return false; } });
  let statusline = false;
  try { statusline = isOurStatusline(JSON.parse(readFileSync(join(home, ".claude/settings.json"), "utf8")).statusLine?.command); } catch {}
  return { remove: present(remove), keep: present(keep), not_ours: notOurs, statusline, blocked: blockedBy(left, purge) };
}

// A link is unlinked, never followed.
const removePath = (p: string) => { if (lstatSync(p).isSymbolicLink()) unlinkSync(p); else rmSync(p, { recursive: true, force: true }); };

const keepBinary = (entry: Item, platform: NodeJS.Platform, senderRunning: boolean) => platform === "win32" && senderRunning && (entry.binary || entry.path === process.execPath);
const installing = "Routr is installing skills. Let it finish, then run routr uninstall again.";
// Preview every registration before removing any. Under the uninstall lock
// each adapter reads its own files again and verifies removal before the
// binary, skills or state can go.
async function registrations(home: string, binary: string | null, dry: boolean) {
  const entries: string[] = [], manual: string[] = [], uncertain: string[] = [];
  if (lockActive(SKILL_LOCK(home))) return { entries, manual, uncertain, error: installing };
  for (const name of leadHarnesses()) {
    try {
      const dir = registrationDirectory(home);
      if (!stat(join(dir, name + "-install.json")) && !stat(join(dir, name + "-install.lock"))) continue;
      if (home !== userHome()) throw new Error();
      const missing = !!binary && !(await import("./doctor.ts")).which(HARNESSES[name]!.executable);
      const result = await (await leadHarness(name)!.installer()).configure(dry ? "inspect" : "remove", { binary: binary ?? "", missing });
      entries.push(...result.entries ?? []);
      manual.push(...result.manual ?? []);
      uncertain.push(...result.uncertain ?? []);
      if (!result.ok) return { entries, manual, uncertain, error: [`Uninstall stopped at ${name}.`, result.text, result.next].filter(Boolean).join(" ") };
    } catch { return { entries, manual, uncertain, error: `Uninstall stopped. Check access to private ${name} registration files and retry.` }; }
  }
  return { entries, manual, uncertain };
}
export async function uninstall(args: string[], { home = userHome(), env = process.env, platform = process.platform, senderStatus = otelSenderRunning, binary = standalone() ? process.execPath : null, print = console.log,
  // Each extra account's skills folder, from the config as it is before anything is removed: routr's links there go too.
  accounts = (() => { try { return accountSkillFolders(loadConfig(CONFIG_PATH(home)).config); } catch { return []; } })() }: Locations & { env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; senderStatus?: typeof otelSenderRunning; print?: (line: string) => void } = {}) {
  const json = args.includes("--json"), dry = args.includes("--dry-run");
  // Uninstall removes the one routr on this machine, binary and skills, and its checks for workers read one set of
  // folders: under ROUTR_HOME those are not the home folder's, where workers it would break may be.
  if (routrHomeSet(env)) return { ok: false, error: "routr uninstall removed nothing: ROUTR_HOME is set, and uninstall checks and removes routr's folders under your home folder. Run it without ROUTR_HOME, once no worker launched under ROUTR_HOME is left: uninstall does not look there. What routr made under that folder (.config/routr, .cache/routr, .local/share/routr, .local/state/routr) is yours to remove" };
  const say = (s: string) => { if (!json) print(s); };
  const interactive = Boolean(process.stdin.isTTY) && !args.includes("--yes");
  let purge = args.includes("--purge");
  if (!interactive && !args.includes("--yes") && !dry) return { ok: false, error: "routr uninstall needs a terminal to ask, or --yes. Add --purge to remove your config, key, and ledger as well; --dry-run shows the plan" };

  // From a source checkout there is no installed binary of ours to remove: the launcher is the developer's own.
  let plan = uninstallPlan({ home, purge, binary, accounts });
  if (plan.blocked) return { ok: false, error: plan.blocked };
  const preview = await registrations(home, binary, true);
  if (preview.error) return { ok: false, error: preview.error };
  if (interactive && !dry) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const show = (p: ReturnType<typeof uninstallPlan>) => { say("\nThis removes:"); for (const entry of preview.entries) say("  " + entry); for (const step of preview.manual) say("  Left for you. " + step); for (const x of p.remove) say(`  ${x.path}   (${x.what})`); if (p.statusline) say("  the `routr statusline` entry in ~/.claude/settings.json (a backup is kept)"); if (p.keep.length || p.not_ours.length) { say("and keeps:"); for (const x of [...p.keep, ...p.not_ours]) say(`  ${x.path}   (${x.what})`); } };
    if (!purge && plan.keep.length && /^y/i.test((await rl.question("Also remove your config, decision provider keys, and ledger? [y/N] ")).trim())) {
      purge = true; plan = uninstallPlan({ home, purge, binary, accounts });
      if (plan.blocked) { rl.close(); return { ok: false, error: plan.blocked }; }
    }
    show(plan);
    const go = /^y/i.test((await rl.question("\nUninstall routr? [y/N] ")).trim());
    rl.close();
    if (!go) return { ok: true, removed: [], note: "nothing was removed" };
  }
  let senderRunning = senderStatus(home);
  const senderNote = (kept?: string | null) => senderRunning ? { otel_sender_running: true, note: `An OpenTelemetry sender is running. An in-flight request can finish within its 10 s timeout.${kept ? ` The binary at ${kept} can be removed once that sender exits (about a minute).` : ""}` } : {};
  if (dry) {
    const kept = plan.remove.filter((x) => keepBinary(x, platform, senderRunning));
    return { ok: true, dry_run: true, ...(preview.manual.length && { manual: preview.manual }), would_remove: [...preview.entries, ...plan.remove.filter((x) => !keepBinary(x, platform, senderRunning)).map((x) => x.path)], would_keep: [...plan.keep, ...kept].map((x) => x.path), not_ours: plan.not_ours.map((x) => x.path), statusline: plan.statusline, ...senderNote(kept[0]?.path) };
  }

  // Again now, under the uninstall lock: the person may have been asked for minutes, and a launch that reserves a run
  // folder from here on sees the lock and backs out (worker-start.ts reserve). The lock goes with the state folder.
  const lock = UNINSTALL_LOCK(home);
  try { mkdirSync(STATE_DIR(home), { recursive: true, mode: 0o700 }); } catch {}
  // takeLock checks again under the takeover guard, so only one retry
  // can replace a dead owner's marker.
  if (!takeLock(lock, lockIsStale)) {
    const why = lockActive(lock) ? "Another routr uninstall is running. Let it finish."
      : "Routr could not take the uninstall lock. Check access to the state folder.";
    return { ok: false, error: `routr uninstall removed nothing. ${why} Run routr uninstall again.` };
  }
  let late;
  try {
    late = blockedBy(leftovers(home), purge);
    // An installation may have started or finished during confirmation.
    // Never silently extend the plan to cover newly installed copies.
    if (!late && lockActive(SKILL_LOCK(home))) late = installing;
    if (!late && skillPlaces(home, accounts).some(p => p.state === "ours" && !plan.remove.some(x => x.path === p.path)))
      late = "The installed skills changed. Run routr uninstall again to check the new plan.";
  } catch (e) { releaseLock(lock); throw e; }
  if (late) { releaseLock(lock); return { ok: false, error: late }; }
  senderRunning = senderStatus(home); // A detached start can have arrived since the pre-lock snapshot
  const resultEntries = await registrations(home, binary, false);
  const { uncertain } = resultEntries;
  for (const part of uncertain) say("Could not confirm removal of " + part);
  if (resultEntries.error) {
    releaseLock(lock);
    for (const part of resultEntries.entries) say("removed " + part);
    for (const step of resultEntries.manual) say("Left for you. " + step);
    return { ok: false, error: resultEntries.error, removed: resultEntries.entries, ...(uncertain.length && { uncertain }), ...(resultEntries.manual.length && { manual: resultEntries.manual }) };
  }
  const { manual } = resultEntries;
  const removed = resultEntries.entries, failed: string[] = [], userFiles = [];
  if (plan.statusline) try {
    // Read again now: the plan may be minutes old (a person was asked), and the entry may have been replaced since.
    const file = join(home, ".claude/settings.json"), settings = JSON.parse(readFileSync(file, "utf8"));
    if (isOurStatusline(settings.statusLine?.command)) {
      copyFileSync(file, `${file}.bak-before-routr-uninstall`);
      delete settings.statusLine;
      writeJsonAtomic(file, settings, { indent: 2, preserveOnError: true, userFile: true }); // Claude's file: whole, through its link
      removed.push("the statusline entry in ~/.claude/settings.json");
    }
  } catch (e) { failed.push(`~/.claude/settings.json: ${String(fields(e).message ?? e).slice(0, 100)}`); }
  let done, state;
  try { done = carryOut(plan, { home, platform, senderRunning }); state = removeState(home, lock); }
  finally { releaseLock(lock); }
  removed.push(...done.removed, ...state.removed); failed.push(...done.failed, ...state.failed); userFiles.push(...done.userFiles);
  const notOurs = [...plan.not_ours, ...done.notOurs, ...state.notOurs];
  const result = { ok: !failed.length, removed, ...(uncertain.length && { uncertain }), ...(manual.length && { manual }), kept: plan.keep.map((x) => x.path), ...senderNote(done.keptBinary), ...(notOurs.length ? { not_ours: notOurs.map((x) => x.path) } : {}),
    ...(done.keptBinary ? { kept_binary: done.keptBinary } : {}),
    ...(userFiles.length ? { kept_files: userFiles } : {}), ...(failed.length ? { failed } : {}) };
  for (const p of removed) say(`removed ${p}`);
  for (const step of manual) say("Left for you. " + step);
  for (const p of result.kept) say(`kept    ${p}`);
  for (const x of notOurs) say(`kept    ${x.path} (${x.what})`);
  for (const p of userFiles) say(`kept    ${p} (yours, in routr's skill folder)`);
  if (result.kept_binary) say(`kept    ${result.kept_binary} (remove once the OpenTelemetry sender exits)`);
  if (result.note) say(result.note);
  for (const f of failed) say(`FAILED  ${f}`);
  if (!failed.length) say(result.kept_binary ? `\nRemoval is waiting for the OpenTelemetry sender; delete ${result.kept_binary} once it exits.` : `\nroutr is uninstalled.${result.kept.length ? " Your config, key, and ledger are still there for a reinstall; `--purge` removes them." : ""}`);
  return result;
}

// routr's state folder, last, whether or not the plan saw it (taking the lock may have made it): everything in it but
// the uninstall lock, then the lock, then the folder itself, never recursively. While the lock is there a launch that
// reserves a run folder backs out; one that comes after finds no lock and keeps its folder, which then keeps this one
// (said, not removed). `between` is for a test to act at the moment the lock is the only thing left.
export function removeState(home: string, lock: string, { between = () => {} } = {}) {
  const root = STATE_DIR(home), removed: string[] = [], failed: string[] = [], notOurs: Item[] = [];
  // A linked state folder is unlinked, never walked: what it points at is not known to be routr's. The link goes
  // first, while the lock behind it still holds; the lock is then removed where it really is.
  try {
    if (lstatSync(root).isSymbolicLink()) {
      const real = realpathSync(root);
      unlinkSync(root); removed.push(root); releaseLock(join(real, basename(lock)));
      return { removed, failed, notOurs };
    }
  } catch (e) { if (fields(e).code === "ENOENT") return { removed, failed, notOurs }; failed.push(`${root}: ${String(fields(e).message ?? e).slice(0, 100)}`); return { removed, failed, notOurs }; }
  // Which folder it is, checked again before each removal: one swapped for another (or a link) meanwhile is left.
  const id = folderId(root, { link: true });
  let names = [];
  try { names = readdirSync(root); } catch (e) { if (fields(e).code !== "ENOENT") failed.push(`${root}: could not read it`); return { removed, failed, notOurs }; }
  for (const n of names) {
    if (join(root, n) === lock) continue;
    if (!id || folderId(root, { link: true }) !== id) { failed.push(`${root}: it changed while routr was removing it`); break; }
    try { removePath(join(root, n)); } catch (e) { failed.push(`${join(root, n)}: ${String(fields(e).message ?? e).slice(0, 100)}`); }
  }
  between();
  if (failed.length) return { removed, failed, notOurs }; // the lock goes in uninstall's finally; the folder stays
  releaseLock(lock);
  try { rmdirSync(root); removed.push(root); }
  catch (e) { if (fields(e).code === "ENOTEMPTY" || fields(e).code === "EEXIST") notOurs.push({ path: root, what: "written there while routr was uninstalling (a worker launched since?)" }); else failed.push(`${root}: ${String(fields(e).message ?? e).slice(0, 100)}`); }
  return { removed, failed, notOurs };
}
// Only a lock that still holds this process's pid is ours to remove.
export const releaseLock = releaseFileLock;

// Remove what the plan lists. Each skill place is checked again right before it is touched: ownership was
// settled before the confirmation prompt and acted on after it, so a folder swapped in while the prompt waited
// (a user's own skill, no manifest) lost its SKILL.md and agents/openai.yaml. A place that is no longer routr's
// (owner(), the linked-folder rule for pre-manifest folders included) is kept and reported in `notOurs`; one
// already gone is nothing to do.
export function carryOut(plan: Pick<ReturnType<typeof uninstallPlan>, 'remove'>, { home = userHome(), platform = process.platform, senderRunning = false } = {}) {
  const removed: string[] = [], failed: string[] = [], userFiles = [], notOurs: Item[] = [];
  let keptBinary = null;
  for (const x of plan.remove) {
    if (x.state) continue; // removeState, last, around the uninstall lock
    try {
      if (keepBinary(x, platform, senderRunning)) { keptBinary = x.path; continue; }
      if (x.skill) {
        const now = owner(home, x.skill, x.path);
        if (now === "absent") continue;
        if (now !== "ours") { notOurs.push({ path: x.path, what: `${notOursWhy(home, x.skill, x.path)} (it changed after the plan was made)` }); continue; }
      }
      if (x.path === process.execPath && process.platform === "win32") {
        // Windows will not delete a running program. Move it aside (allowed), then a detached `cmd` deletes it once we exit.
        const aside = `${x.path}.old`; rmSync(aside, { force: true }); renameSync(x.path, aside);
        // The name goes into a `cmd` line unquoted, so only a plain one is allowed there; anything else is left for the user.
        if (!/^[\w.-]+$/.test(basename(aside))) throw new Error(`moved aside as ${aside}; delete that file yourself`);
        // Run from the binary's folder with a bare file name: a quoted path does not survive argument quoting on its way to `cmd` (seen: the file stayed).
        start("cmd", ["/c", `ping -n 4 127.0.0.1 >nul & del /f /q ${basename(aside)}`], { cwd: dirname(aside), detached: true, stdio: "ignore" }).unref();
      } else if (x.skill) {
        // routr's skill: only the files its manifest lists, then the folders left empty. A file the user added stays.
        // A file it could not remove (or would have to follow a link to reach) is a failure; the manifest then stays.
        const out = removeOwned(x.path, x.skill);
        failed.push(...out.failed);
        userFiles.push(...out.left.map((f) => join(x.path, f)));
        if (out.failed.length || out.left.length) { if (!out.failed.length) removed.push(`${x.path} (routr's files)`); continue; }
      } else removePath(x.path);
      removed.push(x.path);
    } catch (e) { failed.push(`${x.path}: ${String(fields(e).message ?? e).slice(0, 100)}`); }
  }
  return { removed, failed, userFiles, notOurs, keptBinary };
}
