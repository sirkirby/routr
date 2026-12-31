// Only Codex writes its config. Routr writes hooks.json when the person's hooks are there, and owns a separate
// receipt recording which file Codex loaded.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { standalone } from "../platform/processes.ts";
import { home, realOr } from "../platform/state-files.ts";
import { checkTeamAccess } from "../teams/store.ts";
import { codexCall, codexPlan, hasCodexHook, removeJsonHooks } from "./codex-settings.ts";
import { eventList, events, originalEvents, Problem, regularFile, requireSafe, settingsFolder, snapshot, stat } from "./team-files.ts";
import { type Action, authenticated, register } from "./registration.ts";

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
  return register("codex", action, async ({ saved, guard, save, leave }) => {
    const wire = action === "wire", root = home(), config = join(root, ".codex");
    if (!missing && process.env.CODEX_HOME && realOr(process.env.CODEX_HOME) !== realOr(config))
      throw new Problem("Codex is using an account override.", "Unset CODEX_HOME and retry with the default Codex account.");
    if (!wire && !missing && emptyConfig(root)) {
      requireSafe(!hasCodexHook(snapshot(join(config, "hooks.json"), "~/.codex/hooks.json").data.hooks));
      return;
    }
    let prior;
    if (saved) {
      const { hooks, stage, binary: original } = saved;
      const managed = saved.managed === undefined ? originalEvents : eventList(saved.managed);
      const empty = eventList(saved.empty);
      requireSafe((hooks === "toml" || hooks === "json") && typeof original === "string" && original &&
        typeof stage === "string" && ["adding", "writing", "ready", "removing"].includes(stage) &&
        empty.every(name => managed.includes(name)) && isDeepStrictEqual(saved,
          { version: 1, stage, binary: original, hooks, empty, ...(saved.managed !== undefined && { managed }) }));
      prior = { place: hooks, binary: original, empty, managed, adding: stage === "adding" } as const;
    }
    if (missing) {
      const directory = stat(config);
      if (!directory) return;
      requireSafe(directory.isDirectory() && prior);
      checkTeamAccess(directory, "~/.codex");
      if (stat(join(config, "config.toml"))?.size) {
        leave(serverStep);
        if (prior.place === "toml") leave(tomlStep);
      }
      if (prior.place !== "json") return;
      const remove = removeJsonHooks(join(config, "hooks.json"), binary, prior);
      return remove && (async () => { guard(); remove(); });
    }
    requireSafe(binary && (!wire || await check()));
    const file = userFile(root, wire);
    // Codex owns TOML. Its user layer version protects a write. Unrelated
    // bytes may change during a read without invalidating our registration.
    const plan = await codexPlan(call, file, binary, wire, prior);
    userFile(root, wire);
    if (!plan.present && !wire) return;
    if (plan.present && saved?.stage === "removing" && !(plan.place === "json" && !plan.server))
      throw new Problem("An earlier Codex removal was not confirmed.", "Check the remaining routr entries and remove only verified ones before retrying.");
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
          { place: plan.place, binary, managed: events, empty: ready.empty } : prior);
        requireSafe(!verified.changed);
      }
      if (wire) save(ready);
    };
  }, missing ? [serverStep, tomlStep, jsonStep] : undefined);
}
export const installer = { configure: configureCodex };
