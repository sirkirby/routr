// Only Codex writes its config. Routr writes hooks.json when the person's hooks are there, and owns a separate
// receipt recording which file Codex loaded.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { standalone } from "../platform/processes.ts";
import { home, realOr } from "../platform/state-files.ts";
import type { HookReview } from "../teams/leads.ts";
import { rememberHookReview } from "../teams/codex-trust.ts";
import { checkTeamAccess } from "../teams/store.ts";
import { codexCall, codexPlan, hasCodexHook, removeJsonHooks } from "./codex-settings.ts";
import { sameEvents, sameReceipt, eventList, events, originalEvents, Problem, regularFile, requireRecord, requireSafe, settingsFolder, snapshot, stat } from "./team-files.ts";
import { type Action, authenticated, inspectionBinary, register } from "./registration.ts";

function userFile(root: string, allowAbsent = false) {
  const folder = join(root, ".codex"), directory = stat(folder);
  const file = join(folder, "config.toml"), config = stat(file);
  if (!directory?.isDirectory()) settingsFolder("~/.codex");
  checkTeamAccess(directory, "~/.codex");
  if (!config && allowAbsent) return file;
  requireSafe(config, "~/.codex/config.toml is missing.", "Start Codex once so it writes its settings");
  regularFile(config, "~/.codex/config.toml");
  requireSafe(config.size <= 8 * 1024 * 1024, "~/.codex/config.toml is larger than 8 MB.");
  checkTeamAccess(config, "~/.codex/config.toml");
  return file;
}

// A file containing only whitespace or comments has no executable entries.
// All other TOML, including escaped names, must be interpreted by Codex.
function emptyConfig(root: string) {
  const folder = join(root, ".codex"), directory = stat(folder);
  if (!directory) return true;
  requireSafe(directory.isDirectory(), "~/.codex is not a folder.");
  if (!stat(join(folder, "config.toml"))) return true;
  const bytes = readFileSync(userFile(root));
  let text = "";
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { requireSafe(false, "~/.codex/config.toml is not UTF-8 text.", "Correct the file"); }
  return text.split("\n").every(line => /^[ \t]*(?:#.*)?\r?$/.test(line));
}

const serverStep = "Codex is missing. In ~/.codex/config.toml, remove [mcp_servers.routr] only if it runs routr team codex-mcp.";
const tomlStep = "In ~/.codex/config.toml, remove only hook groups that run routr team codex-hook.";
const jsonStep = "In ~/.codex/hooks.json, remove only hook groups that run routr team codex-hook.";

export async function configureCodex(action: Action, { binary = standalone() ? process.execPath : "", check = () => authenticated("codex"), call = codexCall, missing = false } = {}) {
  let trust: (() => Promise<HookReview>) | undefined;
  const leaveOff = "Routr leaves that choice in place.";
  function hooksOff(): never {
    if (action === "wire") rememberHookReview({ trust: "turned_off", waiting: [], unknown: [] });
    throw new Problem("Hooks are turned off in Codex user settings.", leaveOff, true);
  }
  const result = await register("codex", action, binary, async ({ parts, removal, saved, guard, save, leave }) => {
    const wire = action === "wire" || action === "diagnose", root = home(), config = join(root, ".codex");
    if (!missing && process.env.CODEX_HOME && realOr(process.env.CODEX_HOME) !== realOr(config))
      throw new Problem("Codex is using an account override.", "Unset CODEX_HOME and retry with the default Codex account.");
    const emptyUserFile = !wire && !missing && emptyConfig(root);
    if (emptyUserFile && !hasCodexHook(snapshot(join(config, "hooks.json"), "~/.codex/hooks.json").data.hooks)) return;
    let prior;
    if (saved) {
      const { hooks, stage, binary: original } = saved;
      const managed = saved.managed === undefined ? originalEvents : eventList(saved.managed);
      const empty = eventList(saved.empty);
      requireRecord((hooks === "toml" || hooks === "json") && typeof original === "string" && original &&
        typeof stage === "string" && ["adding", "writing", "ready", "removing"].includes(stage) &&
        empty.every(name => managed.includes(name)) && isDeepStrictEqual(saved,
          { version: 1, stage, binary: original, hooks, empty, ...(saved.managed !== undefined && { managed }) }), "Codex");
      prior = { place: hooks, binary: original, empty, managed } as const;
    }
    // Codex may have removed the last TOML entry just before a kill.
    // The separately recorded hooks.json edit still needs to finish.
    if (missing || emptyUserFile) {
      const directory = stat(config);
      if (!directory) return;
      requireSafe(directory.isDirectory(), "~/.codex is not a folder.");
      requireSafe(prior, "Codex's settings are empty and routr has no record of a registration there.", "Run routr doctor --fix.", true);
      checkTeamAccess(directory, "~/.codex");
      if (missing && stat(join(config, "config.toml"))?.size) {
        leave(serverStep);
        if (prior.place === "toml") leave(tomlStep);
      }
      if (prior.place !== "json") {
        requireSafe(missing, "~/.codex/hooks.json holds a hook that mentions routr's team codex-hook command, while routr recorded its hooks in ~/.codex/config.toml, which is missing or has no settings.",
          "Look at that hook in ~/.codex/hooks.json. Remove the one handler if it is routr's, leaving the others in its group; if it is yours, reword its command so it does not mention that one");
        return;
      }
      const remove = removeJsonHooks(join(config, "hooks.json"), binary, prior);
      if (!remove) return;
      removal.plan("hooks");
      return async () => { guard(); removal.start("hooks"); remove(); removal.confirm("hooks"); };
    }
    if (action === "diagnose" && !binary) binary = inspectionBinary(prior?.binary);
    requireSafe(binary, "Only an installed routr can register: a source checkout has no executable to name.", "Run the installed routr.", true);
    requireSafe(!wire || await check(), "Signed out.", "Sign in to the default account and retry routr skill install.", true);
    const file = userFile(root, wire);
    // Codex owns TOML. Its user layer version protects a write. Unrelated
    // bytes may change during a read without invalidating our registration.
    const plan = await codexPlan(call, file, binary, wire, prior, { diagnose: action === "diagnose" }) ?? hooksOff();
    if (action === "diagnose") {
      parts.hooks = plan.hooks;
      parts.mcp = plan.server ? "present" : "missing";
    }
    if (wire) trust = plan.trust;
    userFile(root, wire);
    if (!plan.present && !wire) return;
    if (!wire && plan.server) removal.plan("user MCP entry");
    if (!wire && plan.changeHooks) removal.plan("hooks");
    const ready = { version: 1, binary, stage: "ready", empty: plan.empty, hooks: plan.place,
      ...(saved?.managed || !sameEvents(events, originalEvents) ? { managed: events } : {}) };
    if (!plan.changed && sameReceipt(saved, ready)) return;
    const writing = { ...ready, stage: "writing", managed: [...new Set([...(prior?.managed ?? []), ...events])],
      empty: [...new Set([...(prior?.empty ?? []), ...plan.empty])] };
    return async () => {
      guard();
      userFile(root, wire);
      if (plan.changed) {
        if (!wire) save({ ...saved, stage: "removing" });
        else if (!plan.server) save({ ...(prior ? writing : ready), stage: "adding" });
        else save(writing);
        if (!wire) {
          // A lost reply or a concurrent JSON edit can follow a successful
          // versioned batch. Check each attempted removal even on that path.
          const verify = async () => {
            guard();
            userFile(root);
            const left = await codexPlan(call, file, binary, false, prior, { removing: removal }) ?? hooksOff();
            if (!left.changeHooks) removal.confirm("hooks");
            requireSafe(!left.changed, "Codex still reports a routr entry after the removal.", "Run routr uninstall again.", true);
          };
          try { await plan.apply(guard, removal); }
          catch (error) {
            try { await verify(); } catch { /* keep the original failure and unconfirmed parts */ }
            throw error;
          }
          await verify();
        } else {
          await plan.apply(() => save(writing));
          guard();
          userFile(root);
          const verified = await codexPlan(call, file, binary, true,
            { place: plan.place, binary, managed: events, empty: ready.empty }) ?? hooksOff();
          requireSafe(!verified.changed, "Codex does not report routr's entries after the change.", "Run routr doctor --fix again.", true);
          trust = verified.trust;
        }
      }
      if (wire) save(ready);
    };
  }, missing ? [serverStep, tomlStep, jsonStep] : undefined);
  // Failure to read trust must never interrupt a verified registration or
  // hold its lock. Doctor already started both reads together.
  if (!result.ok || !trust) return result;
  try {
    const review = await trust();
    if (action === "wire") rememberHookReview(review);
    return { ...result, hook_trust: review.trust, ...(review.waiting.length && { hooks_waiting: review.waiting }) };
  } catch {
    return { ...result, ok: false, hook_trust: "unknown" as const, text: "Codex did not answer the hook trust check.",
      next: "Run routr doctor --fix to try again." };
  }
}
export const installer = { configure: configureCodex };
