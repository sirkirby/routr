// Only Codex writes its config. Routr writes hooks.json when the person's hooks are there, and owns a separate
// receipt recording which file Codex loaded.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { standalone } from "../platform/processes.ts";
import { home, realOr } from "../platform/state-files.ts";
import { checkTeamAccess } from "../teams/store.ts";
import { codexCall, codexPlan, hasCodexHook } from "./codex-settings.ts";
import { eventList, events, originalEvents, requireSafe, snapshot, stat } from "./team-files.ts";
import { type Action, authenticated, Problem, register } from "./registration.ts";

function userFile(root: string, allowAbsent = false) {
  const folder = join(root, ".codex"), directory = stat(folder);
  const file = join(folder, "config.toml"), config = stat(file);
  requireSafe(directory && directory.isDirectory());
  checkTeamAccess(directory, "~/.codex");
  if (!config && allowAbsent) return file;
  requireSafe(config && config.isFile() && config.nlink === 1 && config.size <= 8 * 1024 * 1024);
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

export async function configureCodex(action: Action, { binary = standalone() ? process.execPath : "", check = () => authenticated("codex"), call = codexCall } = {}) {
  return register("codex", action, async ({ saved, guard, save }) => {
    const wire = action === "wire", root = home(), config = join(root, ".codex");
    if (process.env.CODEX_HOME && realOr(process.env.CODEX_HOME) !== realOr(config))
      throw new Problem("Unset CODEX_HOME and retry with the default Codex account.");
    if (!wire && emptyConfig(root)) {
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
      prior = { place: hooks, binary: original, empty, managed } as const;
    }
    requireSafe(binary && await check());
    const file = userFile(root, wire);
    const contents = () => stat(userFile(root, wire)) ? readFileSync(file) : undefined;
    const before = contents(), plan = await codexPlan(call, file, binary, wire, prior);
    requireSafe(isDeepStrictEqual(before, contents()));
    if (!plan.present && !wire) return;
    // An ambiguous first add or removal cannot authorize a later deletion.
    requireSafe(!plan.present || saved?.stage !== "adding" &&
      (saved?.stage !== "removing" || plan.place === "json" && !plan.server));
    const ready = { version: 1, binary, stage: "ready", empty: plan.empty, hooks: plan.place,
      ...(saved?.managed || !isDeepStrictEqual(events, originalEvents) ? { managed: events } : {}) };
    if (!plan.changed && isDeepStrictEqual(saved, ready)) return;
    const writing = { ...ready, stage: "writing", managed: [...new Set([...(prior?.managed ?? []), ...events])],
      empty: [...new Set([...(prior?.empty ?? []), ...plan.empty])] };
    return async () => {
      guard();
      requireSafe(isDeepStrictEqual(before, contents()));
      if (plan.changed) {
        save(!wire ? { ...saved, stage: "removing" } : prior ? writing : { ...ready, stage: "adding" });
        await plan.apply(() => { if (wire) save(writing); else guard(); });
        guard();
        userFile(root);
        const verified = await codexPlan(call, file, binary, wire, wire ?
          { place: plan.place, binary, managed: events, empty: ready.empty } : prior);
        requireSafe(!verified.changed);
      }
      if (wire) save(ready);
    };
  });
}
export const installer = { configure: configureCodex };
