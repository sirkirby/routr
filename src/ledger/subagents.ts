import { LEVELS } from "../advice/questions.ts";
import { EFFORTS } from "../observability/shaped.ts";

const SUBAGENT_EFFORT = new RegExp(`^(.*)\\s*(?:→|->)\\s*(${EFFORTS.join("|")})\\s*$`, "i");
import { fields } from "../platform/fields.ts";
export function parseSubagent(value: unknown) {
  if (!value) return null;
  if (typeof value === "object") {
    const s = fields(value);
    const rawAdvised = s.advised ? String(s.advised).trim().toLowerCase() : null;
    const advised = rawAdvised && LEVELS.includes(rawAdvised) ? rawAdvised : null;
    if (advised) {
      return {
        subtask: String(s.subtask ?? "").trim(),
        advised,
        model: s.model ? String(s.model).trim() : null,
        ...(s.effort ? { effort: String(s.effort).trim().toLowerCase() } : {}),
      };
    }
    return {
      subtask: String(s.raw ?? s.subtask ?? "").trim(),
      advised: null,
      model: null,
    };
  }
  const raw = String(value).trim();
  const text = raw.replace(/^SUBAGENTS:\s*/i, "").trim();
  if (!text || text.toLowerCase() === "none" || /^none\s*\(.*\)$/i.test(text)) return null;
  const m = text.match(/^(.*?)\s*(?:→|->)\s*(basic|standard|strong)\s*(?:→|->)\s*(.*)$/i);
  if (m && m[1].trim()) {
    // The fourth part is optional, so a line without it still has its model. Only a known level after the last arrow is
    // an effort: a model name can hold an arrow (`local->small`), and everything before that arrow stays the model.
    const e = m[3].match(SUBAGENT_EFFORT);
    return {
      subtask: m[1].trim(),
      advised: m[2].trim().toLowerCase(),
      model: (e ? e[1] : m[3]).trim() || null,
      ...(e ? { effort: e[2].toLowerCase() } : {}),
    };
  }
  return {
    subtask: text,
    advised: null,
    model: null,
  };
}

export function parseReportSubagents(reportText?: string) {
  if (!reportText) return [];
  const lines = reportText.split("\n");
  const result = [];
  for (const line of lines) {
    const m = line.match(/^\s*SUBAGENTS:\s*(.*)$/i);
    if (m) {
      const parsed = parseSubagent(m[1]);
      if (parsed) result.push(parsed);
    }
  }
  return result;
}
