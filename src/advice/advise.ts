// A decision model's answers + user preferences → a FACT SHEET and advice for the agent that asked. Pure: no I/O.
// System One feeds System Two: the decision model (Jev, Clef, or GPT-6 Luna: providers.ts) reads what the brief says, fast and
// calibrated; the agent, who knows the codebase and the purpose of the work, decides how much intelligence and
// reasoning to buy. Nothing here overrides either.
import { FACTS, LEVELS } from "./questions.ts";
import { doNext } from "../cli/next.ts";
import { decisionTarget } from "./providers.ts";

import type { Answer, Finding } from "./questions.ts";
export type Answers = Record<string, Answer> & {
  level: { score: number; confidence?: number; probabilities?: Record<number, number> };
  work_type: { choice: string; probabilities?: Record<string, number> };
  high_blast_radius: { noul: number };
};
type Settings = { sure_at?: number | null; risk_above: number; prefer: Partial<Record<string, string>> };
import type { Profile } from "./providers.ts";
const pct = (p: number | undefined) => `${Math.round((p ?? 0) * 100)}%`;
const YES = 0.8, NO = 0.2; // P26's bar for a decisive answer

// `routr subagent` sizes a subagent of the asker's own harness: the same three suggestions, with reasons that hold for
// one. A subagent runs on the asker's own subscription, so "near its reserve" is no reason to spawn it.
const SUBAGENT_WHY = {
  "settle it with the user first": "the brief leaves a decision to the user; settle it before you delegate",
  "do it yourself": "it is one or two small edits or one command; a subagent adds start-up overhead",
  "worth a worker": "routr read no reason to keep it with you or to split it; it runs on your own subscription",
};
// Independent pieces are a reason beside "worth a worker", never a suggestion to split: a brief with several findings
// reads as separable, and one worker carried every real task that did (docs/evidence.md, "Moving the pin": Jev 1.16).
const APART = (one: string) => `the pieces read as independent, so one ${one} can take them all when it can carry them, or you can split them to run side by side and ask routr again per piece`;
export const forSubagent = (advice: ReturnType<typeof advise>) => {
  const said = advice?.worker?.suggestion;
  if (!said || !SUBAGENT_WHY[said]) return advice;
  const why = said === "worth a worker" && advice.facts?.separable?.reading === "yes" ? `routr read no reason to keep it with you; it runs on your own subscription; ${APART("subagent")}` : SUBAGENT_WHY[said];
  return { ...advice, worker: { ...advice.worker, why } };
};

// `profile` is the answering model's (providers.ts): its sure_at, unless the user set one, and the numbers the torn note
// quotes. Jev's when not given.
export function advise(a: Answers, c: Settings, profile: Profile = decisionTarget(null, {}).profile) {
  const s = a.level;
  const sure = s.confidence != null && s.confidence >= (c.sure_at ?? profile.sure_at);
  // Sure: round to the nearest level. Torn: the MOST LIKELY level (r5). Measured on 36 real tasks from the
  // maintainer's worker runs (P32, 2026-09-26: each labelled by two blind judges, the 16 they split by the maintainer):
  // Jev was torn on 31; on the same gate answers (2026-09-27) the most likely level was right on 29 of 36 (7 one level
  // low, none high), r4's "lower of the two" on 15 (21 low). r4's rule came from 68 short labelled briefs (P31), where
  // Jev reads high and the lower level was right about five times in six; there the most likely level scores 53-54
  // against 59-60 (13-14 over). Over all 104, 82-83 against 74-75. The gate reports both sets. A tie goes lower.
  const probs = LEVELS.map((_, i) => s.probabilities?.[i] ?? 0);
  const topTwo = [0, 1, 2].sort((x, y) => probs[y] - probs[x]).slice(0, 2).sort((x, y) => x - y);
  const between = sure || !s.probabilities ? null : topTwo.map((i) => LEVELS[i]);
  const likely = [0, 1, 2].reduce((best, i) => (probs[i] > probs[best] ? i : best), 0);
  const level = between ? LEVELS[likely] : LEVELS[Math.min(2, Math.max(0, Math.round(s.score)))];
  const notes = [], next = [], briefSteps = [], facts: Record<string, Finding> = {}, unclear = [];
  for (const [k, f] of Object.entries(FACTS)) {
    const p = a[k]?.noul;
    if (p == null) continue;
    const reading = p >= YES ? "yes" : p <= NO ? "no" : "unclear";
    facts[k] = { reading, p: Math.round(p * 100) / 100, ...(reading === "unclear" ? {} : { means: f.say[reading === "yes" ? 0 : 1] }) };
    if (reading === "unclear") unclear.push(k);
    if (f.about === "brief" && reading === "no") briefSteps.push(doNext(`Fix the brief: ${f.say[1]}, then dispatch it again`));
  }
  // Said as it was decided: the more likely of two, the lower of two equally likely, or the rounded score when
  // the model gave no spread at all. The record quoted is the answering model's own (its profile).
  const tie = between && probs[topTwo[0]] === probs[topTwo[1]];
  const t = profile.torn, off = [t.low && "too low", t.high && "too high"].filter(Boolean);
  const record = `on ${t.of} real tasks it was the right level ${t.right} times${off.length ? `, and when it was wrong it was one level ${off.join(" or ")}` : ""}`;
  if (!sure) {
    notes.push(!between ? `routr is unsure of the level; its rounded score is ${level}.`
      : `routr is between ${between.join(" and ")} (${LEVELS.map((l, i) => `${l} ${pct(s.probabilities?.[i])}`).join(", ")}); ${level} is ${tie ? "the lower of two equally likely levels" : `the more likely: ${record}`}.`);
    next.push(doNext(`Start at ${level}; go higher if a fact calls for it`));
  }
  if (unclear.length) { notes.push(`routr could not tell from the brief: ${unclear.join(", ")}.`); next.push(doNext(`Settle these from the codebase: ${unclear.join(", ")}`)); }
  // Preferences for every kind of work the model finds plausible, so an unsure work type does not hide one.
  const kinds = Object.entries(a.work_type.probabilities ?? { [a.work_type.choice]: 1 }).filter(([, p]) => p >= 0.3).map(([k]) => k);
  for (const k of kinds) {
    const want = c.prefer[k];
    if (want && LEVELS.indexOf(want) > LEVELS.indexOf(level)) { notes.push(`The user prefers ${want} for ${k} work; routr reads this piece as ${level}.`); next.push(doNext(`Go with ${want} unless the work is plainly rote`)); }
  }
  const risky = a.high_blast_radius.noul > c.risk_above;
  if (risky) { notes.push(`A mistake here could be costly (${pct(a.high_blast_radius.noul)} likely high risk).`); next.push(doNext("Do not go below standard, and review the result")); }
  // Worth a worker? A suggestion from three literal facts; the agent knows what else is running and may overrule it.
  const is = (k: string) => facts[k]?.reading === "yes";
  const worker: { suggestion: keyof typeof SUBAGENT_WHY; why: string } = is("needs_user") ? { suggestion: "settle it with the user first", why: "the brief leaves a decision to the user; a worker cannot ask them" }
    : is("tiny") ? { suggestion: "do it yourself", why: "it is one or two small edits or one command; a worker adds start-up overhead" }
    : { suggestion: "worth a worker", why: `when it can run while you do something else, or your own subscription is near its reserve${is("separable") ? `; ${APART("worker")}` : ""}` };
  // No brief is being sent when the work stays with the agent, so its gaps are not worth a note.
  const sending = worker.suggestion === "worth a worker";
  return { level, sure, ...(between ? { between } : {}), work_type: a.work_type.choice, high_risk: risky, worker, facts, notes, next: [...(sending ? briefSteps : []), ...next] };
}

// The advice in one line, for an agent to read first: what to do with the work, the level, the kind of work, the facts
// that read yes and bear on difficulty, then the two warnings. Facts about the brief or the launch are left out: they
// have their own fields.
const NOT_ABOUT_DIFFICULTY = /^(states_check|standalone|names_location|tiny|separable|needs_user)$/;
export function headline(advice: ReturnType<typeof advise>) {
  const lead = advice.worker && advice.worker.suggestion !== "worth a worker" ? `${advice.worker.suggestion.toUpperCase()} · ` : "";
  const level = `${advice.level}${advice.sure ? "" : advice.between ? ` (torn between ${advice.between.join(" and ")})` : " (unsure)"}`;
  const yes = Object.entries(advice.facts ?? {}).filter(([k, f]) => f.reading === "yes" && !NOT_ABOUT_DIFFICULTY.test(k)).map(([k]) => k);
  const fixBrief = advice.worker?.suggestion === "worth a worker" && Object.entries(advice.facts ?? {}).some(([k, f]) => FACTS[k as keyof typeof FACTS]?.about === "brief" && f.reading === "no");
  return `routr: ${lead}${level}, ${advice.work_type ?? "unknown"} work${yes.length ? `; ${yes.join(", ")}` : ""}${advice.high_risk ? "; HIGH RISK" : ""}${fixBrief ? "; FIX THE BRIEF FIRST" : ""}`;
}
