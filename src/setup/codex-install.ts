// Only Codex writes its config. Routr writes hooks.json when the person's hooks are there, and owns a separate
// receipt recording which file Codex loaded.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { standalone } from "../platform/processes.ts";
import { home, realOr } from "../platform/state-files.ts";
import type { HookTrust } from "../teams/leads.ts";
import { rememberHookReview } from "../teams/codex-trust.ts";
import { checkTeamAccess } from "../teams/store.ts";
import { codexCall, codexPlan, hasCodexHook, removeJsonHooks } from "./codex-settings.ts";
import { eventList, events, originalEvents, Problem, regularFile, requireSafe, settingsFolder, snapshot, stat } from "./team-files.ts";
import { type Action, authenticated, inspectionBinary, register } from "./registration.ts";

function userFile(root: string, allowAbsent = false) {
  const folder = join(root, ".codex"), directory = stat(folder);
  const file = join(folder, "config.toml"), config = stat(file);
  if (!directory?.isDirectory()) settingsFolder("~/.codex");
  checkTeamAccess(directory, "~/.codex");
  if (!config && allowAbsent) return file;
  requireSafe(config);
  regularFile(config, "~/.codex/config.toml");
  requireSafe(config.size <= 8 * 1024 * 1024);
  checkTeamAccess(config, "~/.codex/config.toml");
  return file;
}

// A file containing only whitespace or comments has no executable entries.
// All other TOML, including escaped names, must be interpreted by Codex.
function emptyConfig(root: string) {
  const folder = join(root, ".codex"), directory = stat(folder);
  if (!directory) return true;
  requireSafe(directory.isDirectory());
  if (!stat(join(folder, "config.toml"))) return true;
  const text = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(userFile(root)));
  return text.split("\n").every(line => /^[ \t]*(?:#.*)?\r?$/.test(line));
}

const serverStep = "Codex is missing. In ~/.codex/config.toml, remove [mcp_servers.routr] only if it runs routr team codex-mcp.";
const tomlStep = "In ~/.codex/config.toml, remove only hook groups that run routr team codex-hook.";
const jsonStep = "In ~/.codex/hooks.json, remove only hook groups that run routr team codex-hook.";

export async function configureCodex(action: Action, { binary = standalone() ? process.execPath : "", check = () => authenticated("codex"), call = codexCall, missing = false } = {}) {
  let trust: (() => Promise<HookTrust | "disabled">) | undefined;
  const leaveOff = "Routr leaves that choice in place.";
  function hooksOff(): never {
    if (action === "wire") rememberHookReview("disabled");
    throw new Problem("Hooks are turned off in Codex user settings.", leaveOff, true);
  }
  const result = await register("codex", action, async ({ parts, saved, guard, save, leave }) => {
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
      requireSafe((hooks === "toml" || hooks === "json") && typeof original === "string" && original &&
        typeof stage === "string" && ["adding", "writing", "ready", "removing"].includes(stage) &&
        empty.every(name => managed.includes(name)) && isDeepStrictEqual(saved,
          { version: 1, stage, binary: original, hooks, empty, ...(saved.managed !== undefined && { managed }) }));
      prior = { place: hooks, binary: original, empty, managed } as const;
    }
    // Codex may have removed the last TOML entry just before a kill.
    // The separately recorded hooks.json edit still needs to finish.
    if (missing || emptyUserFile) {
      const directory = stat(config);
      if (!directory) return;
      requireSafe(directory.isDirectory() && prior);
      checkTeamAccess(directory, "~/.codex");
      if (missing && stat(join(config, "config.toml"))?.size) {
        leave(serverStep);
        if (prior.place === "toml") leave(tomlStep);
      }
      if (prior.place !== "json") {
        requireSafe(missing);
        return;
      }
      const remove = removeJsonHooks(join(config, "hooks.json"), binary, prior);
      return remove && (async () => { guard(); remove(); });
    }
    if (action === "diagnose" && !binary) binary = inspectionBinary(prior?.binary);
    requireSafe(binary && (!wire || await check()));
    const file = userFile(root, wire);
    // Codex owns TOML. Its user layer version protects a write. Unrelated
    // bytes may change during a read without invalidating our registration.
    const plan = await codexPlan(call, file, binary, wire, prior, action === "diagnose") ?? hooksOff();
    if (action === "diagnose") {
      parts.hooks = plan.hooks;
      parts.mcp = plan.server ? "present" : "missing";
    }
    if (wire) trust = plan.trust;
    userFile(root, wire);
    if (!plan.present && !wire) return;
    const ready = { version: 1, binary, stage: "ready", empty: plan.empty, hooks: plan.place,
      ...(saved?.managed || !isDeepStrictEqual(events, originalEvents) ? { managed: events } : {}) };
    if (!plan.changed && isDeepStrictEqual(saved, ready)) return;
    const writing = { ...ready, stage: "writing", managed: [...new Set([...(prior?.managed ?? []), ...events])],
      empty: [...new Set([...(prior?.empty ?? []), ...plan.empty])] };
    return async () => {
      guard();
      userFile(root, wire);
      if (plan.changed) {
        if (!wire) save({ ...saved, stage: "removing" });
        else if (!plan.server) save({ ...(prior ? writing : ready), stage: "adding" });
        else save(writing);
        await plan.apply(() => { if (wire) save(writing); else guard(); });
        guard();
        userFile(root);
        const verified = await codexPlan(call, file, binary, wire, wire ?
          { place: plan.place, binary, managed: events, empty: ready.empty } : prior) ?? hooksOff();
        requireSafe(!verified.changed);
        if (wire) trust = verified.trust;
      }
      if (wire) save(ready);
    };
  }, missing ? [serverStep, tomlStep, jsonStep] : undefined);
  // Failure to read trust must never interrupt a verified registration or
  // hold its lock. Doctor already started both reads together.
  if (!result.ok || !trust) return result;
  try {
    const hook_trust = await trust();
    if (action === "wire") rememberHookReview(hook_trust);
    if (hook_trust === "disabled") return { ...result, ok: false, skipped: true,
      text: "A routr hook is turned off in Codex.", next: leaveOff };
    return { ...result, hook_trust };
  } catch {
    return { ...result, ok: false, hook_trust: "unknown" as const, text: "Codex did not answer the hook trust check.",
      next: "Run routr doctor --fix to try again." };
  }
}
export const installer = { configure: configureCodex };
