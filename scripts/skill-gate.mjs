// A pull request that changes what routr does (its code, the contract, the guarantees) and not the skill says why the
// skill needs no change. The skill ships in the binary, so a guide left behind reaches every user at the next release:
// an audit before v0.23.2 found the guides behind changes that had each updated only the guide for what they added.
// Run in CI on each pull request event, edits to its description included; the decision is skillGate, tested in bun test.
import { execFileSync } from "node:child_process";

// What an agent's use of routr can depend on. Tests and release notes are not: they change no behaviour.
export const ACTS = (path) => path.startsWith("src/") || path === "docs/contracts.md" || path === "docs/guarantees.md";
// A reason of at least two words, not the placeholder, on a line of its own, outside an HTML comment (which the
// rendered description hides).
export const REASON = /^Skill: no change because [^<\s]\S*[ \t]+\S/m;
const shown = (body) => String(body ?? "").replace(/<!--[\s\S]*?-->/g, "");
// A guide is a Markdown file of a skill: its other files (a harness's metadata) are not what an agent reads to act.
const GUIDE = (path) => path.startsWith("skills/") && path.endsWith(".md");

export function skillGate(changed, body) {
  const acts = changed.filter(ACTS);
  if (!acts.length || changed.some(GUIDE)) return { ok: true };
  if (REASON.test(shown(body))) return { ok: true };
  return { ok: false, why: `This pull request changes ${acts.length === 1 ? acts[0] : `${acts.length} files of what routr does (${acts.slice(0, 3).join(", ")}${acts.length > 3 ? ", …" : ""})`} and no guide under skills/. Update the guide an agent reads for it, or add a line of its own to the description, outside a comment: "Skill: no change because <the reason, two words or more>".` };
}

if (import.meta.main) {
  const { BASE, HEAD, BODY } = process.env;
  if (!BASE || !HEAD) { console.error("skill-gate: BASE and HEAD are required"); process.exit(2); }
  const changed = execFileSync("git", ["diff", "--name-only", `${BASE}...${HEAD}`], { encoding: "utf8" }).split("\n").filter(Boolean);
  const r = skillGate(changed, BODY);
  console.log(r.ok ? "skill-gate: ok" : `skill-gate: ${r.why}`);
  process.exit(r.ok ? 0 : 1);
}
