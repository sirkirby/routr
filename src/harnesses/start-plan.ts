import { HARNESSES, effortInModel, kindError } from "./harnesses.ts";
import { warning } from "../cli/warnings.ts";

type Defaults = { kind: string; subagentModel?: string | null; subagentEffort?: string | null };
type Start = Defaults & { model?: string | null; effort?: string | null; cwd?: string; dryRun?: boolean; interactive?: boolean; core?: boolean; session?: string };
type Flags = { interactive?: string[]; permissions: string[]; trust?: (cwd: string) => string[] };
export type Harness = Flags & {
  label: string; executable: string; model: string; effort?: string; autoEffort?: string; noEffort?: string;
  dirFlag?: string; promptFlag?: string; session?: { flag?: string; used?: string }; core?: Partial<Flags>;
  effortEnv?: (level: string) => Record<string, string>; effortValue?: (level: string) => string;
  notes?: (model?: string | null, effort?: string | null) => string[];
  subagents?: (defaults: { model: Defaults["subagentModel"]; effort: Defaults["subagentEffort"] }) =>
    { env?: Record<string, string>; argv?: string[]; warnings?: string[] };
};
const registry: Record<string, Harness> = HARNESSES;

export const MODEL_REQUIRED = "--model is required; a worker must not use the harness default";
export function subagentDefaults({ kind, subagentModel, subagentEffort }: Defaults) {
  const h = Object.hasOwn(registry, kind) && registry[kind];
  if (!h) throw kindError();
  if ((subagentModel || subagentEffort) && !h.subagents) throw new Error(`${h.label} (${kind}) has no setting for all subagents; --subagent-model and --subagent-effort are unsupported`);
  return { argv: [], env: {}, warnings: [], ...(h.subagents?.({ model: subagentModel, effort: subagentEffort }) ?? {}) };
}
// What a harness's start is given in its environment beside its arguments: its subagent fallbacks, and its effort where
// the harness takes that from the environment (`effortEnv`). The same for a pane, a tab and every headless turn.
export const startEnv = ({ kind, effort, subagentModel, subagentEffort }: Start) => { const h = registry[kind];
  return { ...subagentDefaults({ kind, subagentModel, subagentEffort }).env, ...(effort && effort !== h.autoEffort && h.effortEnv ? h.effortEnv(effort) : {}) }; };
// `interactive: false`: the flags for a headless start, which has words of its own in place of `interactive`. `core`: as it
// starts in a herdr-core terminal.
// `session`: the id an `assign` harness starts its conversation under (worker-session.ts); ignored by any other.
export function plan({ kind, model, effort, cwd, dryRun = false, subagentModel, subagentEffort, interactive = true, core = false, session }: Start) {
  const h = Object.hasOwn(registry, kind) && registry[kind];
  if (!h) throw kindError();
  const subagents = subagentDefaults({ kind, subagentModel, subagentEffort });
  if (!model && !dryRun) throw new Error(MODEL_REQUIRED);
  // An effort that repeats the one the model id ends in says nothing new: it is taken, not refused (leads passed
  // it from habit and had to launch again without it). One that differs is still refused: the two cannot both hold.
  if (effort && effort === effortInModel(kind, model)) effort = undefined;
  if (effort && !h.effort) throw new Error(h.noEffort);
  if (effort && effortInModel(kind, model)) throw new Error(`${model} already ends in an effort: leave --effort off, or use the id without the ending`);
  if (h.dirFlag && !cwd) throw new Error(`${kind} requires a directory for ${h.dirFlag}`);
  if (effort === h.autoEffort) effort = undefined;
  const start = core ? { ...h, ...h.core } : h;
  const argv = [...(interactive ? start.interactive ?? [] : []), ...start.permissions, ...(interactive && start.trust && cwd ? start.trust(cwd) : []), ...(h.dirFlag && cwd ? [h.dirFlag, cwd] : []), ...(model ? [h.model, model] : []),
    ...(effort && h.effort && !h.effortEnv ? [h.effort, h.effortValue?.(effort) ?? effort] : []), ...(session && h.session?.flag ? [h.session.flag, session] : []), ...subagents.argv];
  return {
    executable: h.executable, argv, env: startEnv({ kind, effort, subagentModel, subagentEffort }),
    warnings: [...(!model ? [warning("model_required", "Plan only: choose --model before launching.")] : []), ...(h.notes?.(model, effort) ?? []), ...subagents.warnings],
  };
}

// What a harness runs with in a herdr-core terminal: its plan there, and its first message as an argument. That message is never the brief: `hc` keeps a terminal's argv, and `ps` shows it (p50).
export const terminalPlan = (o: Start, firstMessage: string) => {
  const h = registry[o.kind], p = plan({ ...o, core: true });
  return { ...p, argv: [...p.argv, ...(h.promptFlag ? [h.promptFlag] : []), firstMessage] };
};
