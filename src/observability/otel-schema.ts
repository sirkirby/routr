// All signals share this typed allow-list. Values are classified at their origin before projection; no text catch-all.
import { FACTS, CHECKS } from "../advice/questions.ts";
import { HARNESSES, KINDS } from "../harnesses/harnesses.ts";
import { COMMANDS } from "../cli/command-table.ts";
// The semantic conventions every batch follows (docs/opentelemetry.md), named once so a bump moves every signal.
export const SCHEMA_URL = "https://opentelemetry.io/schemas/1.44.0";
// The GenAI token counts a span may carry, as gen_ai.usage.<key>. A dotted one (a part of another) is sent only when above 0.
export const TOKEN_USAGE = Object.freeze(["input_tokens", "output_tokens", "cache_read.input_tokens", "cache_write.input_tokens", "reasoning.output_tokens"]);
export const TRACE_ATTRIBUTES = Object.freeze({ "routr.question_set.version": "string", "routr.candidates": "string[]", "routr.unavailable": "string[]",
  "vcs.repository.url.full": "string", "vcs.ref.head.name": "string", "routr.cwd": "string", "routr.worktree": "string",
  "routr.kind": "string", "routr.backend": "string", "routr.launch.id": "string", "gen_ai.agent.name": "string", "gen_ai.conversation.id": "string", "routr.model": "string", "routr.advice.matched": "boolean", "routr.carriers.forwarded": "string[]",
  ...Object.fromEntries([...Object.keys(FACTS), "level", "high_blast_radius"].map((k) => [`routr.assessment.${k}`, "double"])), "routr.assessment.work_type": "string",
  ...Object.fromEntries(Object.keys(CHECKS).map((k) => [`routr.check.${k}`, "double"])), "routr.check.flags": "string[]",
  "gen_ai.operation.name": "string", "gen_ai.provider.name": "string", "gen_ai.request.model": "string", "gen_ai.response.model": "string",
  ...Object.fromEntries(TOKEN_USAGE.map((k) => [`gen_ai.usage.${k}`, "int"])),
  "routr.turn": "int", "routr.turn.outcome": "string", "routr.turn.messages": "int", "routr.conversation.missing": "string",
  "routr.usage.state": "string", "routr.usage.source": "string",
  ...Object.fromEntries(Object.values(COMMANDS).filter((c) => c.trace && c.trace.state).map((c) => [`routr.${c.name}.state`, "string"])), // the command table's
  "routr.verdict": "string", "routr.check": "string", "routr.level": "string", "routr.attempts": "int", "routr.seconds": "double", "routr.causes": "string[]", "routr.subscription": "string", "routr.effort": "string", "routr.effort_from": "string", "routr.advice.id": "string", "error.type": "string" });
export const typed = (value: unknown, type: string) => type === "string" ? typeof value === "string" : type === "boolean" ? typeof value === "boolean" : type === "string[]" ? Array.isArray(value) && value.every((v) => typeof v === "string") : type === "int" ? typeof value === "number" && Number.isSafeInteger(value) && value >= 0 : typeof value === "number" && Number.isFinite(value);
// The pinned log semantic conventions define structured events: use eventName, with no body or event.name
// attribute.
export const LOG_EVENTS = Object.freeze({
  "routr.needs_input": { severityNumber: 13, severityText: "WARN", attributes: { "routr.needs_input.why": "string" } },
  "routr.warning": { severityNumber: 13, severityText: "WARN", attributes: { "routr.warning.code": "string" } },
  "routr.usage.failed": { severityNumber: 13, severityText: "WARN", attributes: { "error.type": "string", "routr.subscription": "string" } },
  "routr.worker.state": { severityNumber: 9, severityText: "INFO", attributes: { "routr.worker.state.from": "string", "routr.worker.state.to": "string" } },
});
export const NEEDS_INPUT_CODES = Object.freeze(["shell_not_ready", "startup_question", "worker_busy", "wrong_harness", "wrong_folder", "wrong_account", "identity_unknown", "worker_question", "start_unconfirmed"]);

export const OTEL_ATTRIBUTES: Readonly<Record<string, string>> = Object.freeze({ ...TRACE_ATTRIBUTES, ...Object.assign({}, ...Object.values(LOG_EVENTS).map((v) => v.attributes)), "routr.usage.window": "string" });
export const IDENTITY_ATTRIBUTES = Object.freeze(["vcs.repository.url.full", "vcs.ref.head.name", "routr.cwd", "routr.worktree", "routr.kind", "routr.backend", "routr.launch.id", "gen_ai.agent.name", "gen_ai.conversation.id", "routr.turn"]);
// A subscription here is a harness's name; an extra account's is left out or sent as other. A window is one its usage
// reader names (the registry's `usage.windows`).
export const USAGE_WINDOWS = Object.freeze([...new Set(KINDS.flatMap((k) => HARNESSES[k].usage.windows))]);
export const SUBSCRIPTIONS = Object.freeze([...KINDS]);
export function signalAttributes(values: Record<string, unknown>, allowed: readonly string[] = Object.keys(OTEL_ATTRIBUTES)) {
  return Object.fromEntries(Object.entries(values).filter(([key, value]) => allowed.includes(key) && OTEL_ATTRIBUTES[key] && value != null && typed(value, OTEL_ATTRIBUTES[key])));
}
