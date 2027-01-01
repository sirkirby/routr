// What a launch says, whichever backend ran it: launch and each backend write its answer through these.
import type { Step } from "../cli/next.ts";
import type { launchLevel } from "../ledger/ledger.ts";
import type { takenOver } from "../ledger/observed.ts";
import type { whereOf } from "./backends.ts";
import { fields } from "../platform/fields.ts";
import orchestratorGuide from "../../skills/routr/references/launch.md" with { type: "text" };

// The guide is the source of this instruction, embedded at build time just like the installed skills.
export const STARTUP_INPUT = orchestratorGuide.match(/<!-- startup-input -->\s*([\s\S]*?)\s*<!-- \/startup-input -->/)![1].replace(/\s*\n\s*/g, " ");

export const levelClause = (level: ReturnType<typeof launchLevel>) => level ? `; advised ${level.advised} → chose ${level.chosen}` : "";

export type Outcome = { attempted: boolean; submitted: boolean; adopted: boolean; cleanup: string[] | null; created?: boolean; started?: boolean; refused?: boolean };
export type LaunchResult = {
  ok: boolean; state: "failed" | "planned" | "prompted" | "ready" | "needs_input"; kind: string | null; subscription: string | null;
  name: string | null; pane: string | null; cwd: string; model: string | null; effort: string | null; prompt_chars: number | null;
  ran: string[]; next: Step[]; start: { executable: string | null; argv: string[]; env: Record<string, string | null> };
  steps: { step: string; ok: boolean; detail: string }[]; warnings: string[]; unavailable: { part: string; code: string; why: string; subscription?: string }[];
  launch_id?: string | null; run_id?: string | null; advice?: { file: string; matches: boolean }; error?: string;
  level?: ReturnType<typeof launchLevel>; account?: { advised: string; chosen: string; why: string | null }; takes_over?: ReturnType<typeof takenOver>;
  lead_terminal?: { address: string; space: string | null };
  where?: ReturnType<typeof whereOf>; would_run?: string[]; screen?: string | null;
  needs_input?: { why: string; note?: string; hc?: { state: string | null; kind?: string; reported?: boolean };
    herdr?: { state: string; rule?: string; rules?: string; explained?: string } };
  headline?: string; worker?: null | { name: string; run: string; backend: "pane" | "headless" | "terminal"; pane?: string; terminal?: string | null; session?: string | null; session_missing?: string };
  worktree?: { branch: string; path: string; workspace?: string | null; base?: string };
  // The worker's address in the team of the lead that launched it, or null: no team lead ran this launch, the worker
  // was kept apart, or nothing was started.
  team: { participant: string } | null;
};

// A launch that failed, said the one way in launch's answer: `submitted` when its prompt had been tried by then.
export function launchFailed(out: Pick<LaunchResult, "ok" | "state" | "error" | "steps">, e: unknown, submitted: boolean) {
  out.ok = false; out.state = "failed"; out.error = `${submitted ? "Launch failed after prompt submission: " : ""}${String(fields(e).message ?? e)}`;
  out.steps.push({ step: "failed", ok: false, detail: out.error });
}
