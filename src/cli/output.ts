// Shared envelope: the five fields always lead, while an error exists only for a stopped command.
import type { Step } from "./next.ts";
type Envelope = ({ ok?: boolean; error?: never } | { ok?: false; error: string }) & { headline?: string; unavailable?: { part: string; code: string; why: string }[]; warnings?: string[]; next?: Step[] };
export function answer<T extends Envelope>(out: T) {
  const { ok = false, headline = "routr: no answer", unavailable = [], warnings = [], next = [], ...own } = out;
  return { ok, headline, unavailable, warnings, next, ...own };
}
export const refusal = (job: string, error: string, warnings: string[] = [], next: Step[] = []) => answer({ ok: false, headline: `routr: ${job}: ${error}`, error, warnings, next });

// Earlier decision failures beside a reading do not make that reading fallback advice. Shared by saved advice and the ledger.
export const fallbackAdvice = (advice: { fallback?: unknown; decision_model?: unknown; jev_model?: unknown; unavailable?: unknown }) => advice.fallback === true || !advice.decision_model && !advice.jev_model && Array.isArray(advice.unavailable) && advice.unavailable.some((u) => u?.part === "decision model");
