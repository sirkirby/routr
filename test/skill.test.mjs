// The shipped skill against the binary it ships in. Each PR used to update the guide for what it added and not the
// other guides its change affected; an audit before v0.23.2 found the commands and flags in step and the prose behind.
// These checks keep what can be checked mechanically in step: every command and flag the guides write exists, every
// one is in a guide (or is listed here, with the reason no guide needs to name it), facts with one source in the
// code are the same in the guides, and the skill keeps the shape every harness can read whole.
import { expect, test } from "bun:test";
import { readdirSync, statSync } from "node:fs";
import { join, posix, relative } from "node:path";
import { COMMANDS } from "../src/cli/command-table.ts";
import { FILES } from "../src/setup/skill-install.ts";
import { HARNESSES, KINDS } from "../src/harnesses/harnesses.ts";
import { isModel, isProvider, OLLAMA_MIN, PROVIDERS } from "../src/advice/providers.ts";
import { DEFAULTS } from "../src/setup/config.ts";

// A Windows checkout can give the guides CRLF line endings: read them as the binary's skill install writes them, by line.
const lf = (t) => t.replace(/\r\n/g, "\n");
const md = Object.entries(FILES).flatMap(([skill, files]) => Object.entries(files).filter(([p]) => p.endsWith(".md")).map(([p, text]) => ({ file: `${skill}/${p}`, text: lf(text) })));
const skillMd = (skill) => lf(FILES[skill]["SKILL.md"]);
const all = md.map((f) => f.text).join("\n");
const guide = (file) => md.find((f) => f.file === file).text;
const body = (text) => text.replace(/^---\n[\s\S]*?\n---\n/, "");

// What no guide needs to name: a person runs it, or an agent runs it only as routr writes it in a `next` (the guides
// say to follow `next` as given). Anything else the command table has, a guide names. Adding a command or flag means
// deciding which this is.
const UNNAMED = {
  feedback: "a note from the person to the maintainers, in their words",
  "uninstall --json": "for scripts; the person previews removal in a terminal",
  "launch --continue": "routr's own: an agent runs it only in the rerun a launch's `next` writes out",
  "share --out": "the person keeps a copy of what telemetry would send",
  "key --no-verify": "keys are set by the person, in their own terminal",
  "setup --no-statusline": "does nothing, accepted for older scripts",
  "setup --json": "for scripts; an agent reads `setup --show`",
  "doctor --json": "for scripts; an agent reads doctor's text and its numbered next steps",
  "record --project": "a label for a row with no launch; a lead records launches",
  "dash --out": "where the person wants the page",
  "dash --no-open": "the person's choice whether a browser opens",
  "dash --cwd": "the person runs dash; its default is the repository it runs in",
  "top --cwd": "the person runs top beside the lead; its default is the repository it runs in",
  "board --cwd": "its default is the repository it runs in, which is where a lead runs it",
  "dash --headroom": "dash ignores this global reading",
  "usage --json": "compatibility only, usage always prints JSON",
  "board --json": "compatibility only, board always prints JSON",
  "telemetry --all": "only the person chooses to send older rows",
  "telemetry --config": "telemetry is the person's to turn on or off",
  "skill --dry-run": "the guide uses skill install for repair, not to preview destinations",
};
// Commands as written for an agent to run: code spans, and the lines of code blocks (indented, or fenced as a shell or
// with no language), with a line continued by `\` joined to the next and a leading `$ ` dropped.
const SHELL_FENCE = /^(|sh|bash|zsh|shell|console|powershell|pwsh|cmd)$/;
function commandsIn(text) {
  const blocks = [];
  for (const m of text.matchAll(/^ *```([a-z]*)[^\n]*\n([\s\S]*?)^ *```/gm)) if (SHELL_FENCE.test(m[1])) blocks.push(m[2]);
  for (const m of text.replace(/^ *```[\s\S]*?^ *```/gm, "").matchAll(/(?:^ {4,}\S[^\n]*\n?)+/gm)) blocks.push(m[0]);
  const lines = blocks.flatMap((b) => b.replace(/\\\n\s*/g, " ").split("\n")).map((l) => l.trim().replace(/^\$ /, ""));
  return [...[...text.matchAll(/`(routr [^`]+)`/g)].map((m) => m[1]), ...lines.filter((l) => l.startsWith("routr "))]
    .map((s) => { const [, cmd, ...rest] = s.split(/\s+/); return { s, cmd, words: rest }; }).filter((c) => c.cmd && !/^[<-]/.test(c.cmd));
}
const flagOf = (w) => w.replace(/^[[(|]+/, "").replace(/[=[\]),.;:'"|].*$/, "");
const flagNames = (c) => (COMMANDS[c].flags ?? []).flatMap((f) => [f.name, ...(f.aliases ?? [])]).flatMap((n) => String(n).split(/[\s,|/]+/)).filter((n) => n.startsWith("--"));
const named = (c) => new RegExp(`routr ${c}\\b|\`${c}\``).test(all);

test("every file of the skill folders ships in the binary, and every reference is reached from SKILL.md", () => {
  const root = join(import.meta.dir, "../skills");
  const onDisk = []; const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : onDisk.push(relative(root, p).replace(/\\/g, "/")); } };
  walk(root);
  expect(onDisk.sort()).toEqual(Object.entries(FILES).flatMap(([s, files]) => Object.keys(files).map((p) => `${s}/${p}`)).sort());
  for (const p of Object.keys(FILES.routr).filter((p) => p.startsWith("references/"))) expect([p, skillMd("routr").includes(p.slice("references/".length))]).toEqual([p, true]);
});

test("relative guide references resolve from the file that names them", () => {
  const files = new Set(md.map(({ file }) => file));
  const missing = [];
  for (const { file, text } of md) {
    // A reference can be a code span or a Markdown link. Installed paths and URLs are not relative guide paths.
    const references = text.matchAll(/`([^`\n]+)`|\]\(([^)\n]+)\)/g);
    for (const [, code, link] of references) {
      const path = (code ?? link).split("#")[0];
      if (!/^(?:\.{1,2}\/|[\w-]+\/)*[\w-]+\.md$/.test(path)) continue;
      if (!files.has(posix.join(posix.dirname(file), path))) missing.push(`${file}: ${path}`);
    }
  }
  expect(missing).toEqual([]);
});

test("every routr command and flag a guide writes is in the command table", () => {
  const bad = [];
  for (const { file, text } of md) {
    for (const { s, cmd, words } of commandsIn(text)) {
      if (!COMMANDS[cmd]) { bad.push(`${file}: no command ${cmd} (${s})`); continue; }
      const known = new Set([...flagNames(cmd), "--help"]);
      for (const flag of words.map(flagOf)) if (/^--[a-z]/.test(flag) && !known.has(flag)) bad.push(`${file}: ${cmd} has no ${flag} (${s})`);
    }
  }
  expect(bad).toEqual([]);
});

test("every command and flag is named in a guide, or listed with the reason none needs to", () => {
  const missing = [], written = md.flatMap((f) => commandsIn(f.text));
  for (const c of Object.keys(COMMANDS)) {
    if (UNNAMED[c]) { expect([c, named(c)]).toEqual([c, false]); continue; } // listed, so a guide that starts naming it unlists it
    if (!named(c)) missing.push(c);
    // A flag is named for its command: in a command written with it, or in a guide that names the command.
    const about = md.map((f) => f.text).filter((t) => new RegExp(`routr ${c}\\b|\`${c}\``).test(t));
    for (const f of flagNames(c)) if (!UNNAMED[`${c} ${f}`] && !written.some((w) => w.cmd === c && w.words.map(flagOf).includes(f)) && !about.some((p) => p.includes(f))) missing.push(`${c} ${f}`);
  }
  expect(missing).toEqual([]);
  for (const k of Object.keys(UNNAMED)) { const [c, f] = k.split(" "); expect([k, Boolean(COMMANDS[c] && (!f || flagNames(c).includes(f)))]).toEqual([k, true]); }
});

// A SKILL.md sends an agent to a rule by its name in quotes. One renamed or removed left two of them pointing at nothing.
test("every rule a SKILL.md names in quotes is a heading or a rule of the guides", () => {
  const fold = (t) => t.replace(/\s+/g, " ").trim();
  const titles = md.flatMap((f) => [...f.text.matchAll(/^#+ (.+)$/gm), ...f.text.matchAll(/\*\*([^*]+)\*\*/g)].map((m) => fold(m[1])));
  const named = md.filter((f) => f.file.endsWith("/SKILL.md")).flatMap((f) => [...body(f.text).matchAll(/"([A-Z][^"]+)"/g)].map((m) => fold(m[1])));
  expect(named.length).toBeGreaterThan(10);
  expect(named.filter((n) => !titles.some((t) => t.startsWith(n)))).toEqual([]);
});

test("the harnesses and decision models in the guides are the ones routr has", () => {
  const description = skillMd("routr").match(/^description: (.*)$/m)[1];
  const headings = [...guide("routr/references/harnesses.md").matchAll(/^## (.+) \(`([a-z]+)`\)$/gm)].map((m) => [m[1], m[2]]);
  expect(headings).toEqual(KINDS.map((k) => [HARNESSES[k].label, k]));
  const spawns = guide("routr/references/worker.md").match(/^\| [A-Z][^|]* \|/gm).map((r) => r.slice(2, -2)).filter((r) => r !== "Harness");
  expect(spawns).toEqual(KINDS.map((k) => HARNESSES[k].label));
  for (const k of KINDS) expect([k, description.includes(HARNESSES[k].label)]).toEqual([k, true]);
  const decision = guide("routr/references/setup.md").split("## 2. Decision models")[1].split("\n## ")[0].replace(/\s+/g, " ");
  const offered = [...decision.matchAll(/- \*\*[^*]+\*\* \(`([a-z]+)`/g)].map((m) => m[1]);
  expect(offered.sort()).toEqual(Object.keys(PROVIDERS).sort());
  // The decision models a written `--decision` names are ones routr has: each a provider, and its model when given.
  const lists = md.flatMap((f) => commandsIn(f.text)).flatMap((c) => c.words.map((w, i) => (w === "--decision" ? c.words[i + 1] : w.startsWith("--decision=") ? w.slice(11) : null))).filter(Boolean);
  expect(lists.length).toBeGreaterThan(0);
  for (const e of lists.flatMap((l) => l.replace(/[`'".;)]+$/, "").split(","))) { const [p, ...m] = e.split(":"); expect([e, m.length ? isModel(p, m.join(":")) : isProvider(p)]).toEqual([e, true]); }
  expect(decision).toContain(`Ollama ${OLLAMA_MIN} or later`);
});

test("the defaults the settings guide states are the ones routr uses", () => {
  const s = guide("routr/references/settings.md");
  expect(s).toContain(`**\`risk_above\`** (${DEFAULTS.risk_above})`);
  expect(s).toContain(`**\`fallback_level\`** (\`${DEFAULTS.fallback_level}\`)`);
  expect(s).toContain(`**\`cause_repeat_days\`** (${DEFAULTS.cause_repeat_days})`);
  expect(s).toContain(`**\`auto_update\`** (${DEFAULTS.auto_update ? "on" : "off"})`);
  expect(s).toContain(`**\`update_channel\`** (\`${DEFAULTS.update_channel}\`)`);
  const prefer = Object.entries(DEFAULTS.prefer);
  expect(s).toContain(`Unset, it is ${prefer.map(([k]) => `\`${k}\``).join(" and ")} at \`${prefer[0][1]}\``);
  expect(new Set(prefer.map(([, v]) => v)).size).toBe(1); // the sentence names one level for both
});

test("the skills keep the shape every harness reads: frontmatter limits, size, contents lists, no dated claims", () => {
  for (const skill of Object.keys(FILES)) {
    const front = skillMd(skill).match(/^---\n([\s\S]*?)\n---\n/)[1];
    const name = front.match(/^name: (.*)$/m)[1], description = front.match(/^description: (.*)$/m)[1];
    // The Agent Skills spec: a name of lowercase letters, digits and hyphens, at most 64, the folder's own, and a
    // description of at most 1,024 characters. Anthropic's guide to writing skills asks for the description in the
    // third person, as it goes into another agent's prompt.
    expect([skill, name]).toEqual([skill, skill]);
    expect(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) && name.length <= 64).toBe(true);
    expect([skill, description.length > 0 && description.length <= 1024]).toEqual([skill, true]);
    expect([skill, /\b(I|me|my|you|your)\b/.test(description.replace(/\(or \$[a-z-]+ in Codex\)/, ""))]).toEqual([skill, false]);
    // Claude Code puts back the first 5,000 tokens of an invoked skill's SKILL.md after it compacts a session, and the
    // spec asks for under 500 lines. Four characters a token is generous for this prose; keep a margin under both.
    const b = body(skillMd(skill));
    expect([skill, b.split("\n").length < 300, b.length < 16000]).toEqual([skill, true, true]);
  }
  for (const { file, text } of md) {
    const lines = text.split("\n");
    // A reference over 100 lines says what it holds at the top, so an agent that reads part of it knows what is there.
    if (!file.endsWith("SKILL.md") && lines.length > 100) expect([file, lines.slice(0, 12).some((l) => l.startsWith("Contents:"))]).toEqual([file, true]);
    // A guide says what to do with a reason that stays true: a date, or a version of routr, a harness or a decision
    // model, is a record for docs/evidence.md or docs/harnesses.md. The one version a guide needs is Ollama's minimum.
    const b = body(text).replaceAll(OLLAMA_MIN, "");
    const dated = [...b.matchAll(/\b(19|20)\d\d-\d\d(-\d\d)?\b|\b(January|February|March|April|May|June|July|August|September|October|November|December) (19|20)\d\d\b|\bv?\d+\.\d+\.\d+\b|\b[A-Z][a-z]+ \d+\.\d+\b/g)].map((m) => m[0]);
    expect([file, dated.filter((d) => !/^PowerShell \d/.test(d))]).toEqual([file, []]);
  }
});

test("a pull request that changes what routr does and not the skill says why, or the skill check fails", async () => {
  const { skillGate } = await import("../scripts/skill-gate.mjs");
  const reason = "Skill: no change because the refusal's text is not in any guide";
  expect(skillGate(["test/launch.test.mjs", "docs/releases/v1.0.0.md", "CHANGELOG.md"], "").ok).toBe(true); // nothing an agent acts on
  expect(skillGate(["src/launch/launch.ts", "skills/routr/references/launch.md"], "").ok).toBe(true);
  expect(skillGate(["src/launch/launch.ts", "skills/routr-orchestrate/agents/openai.yaml"], "").ok).toBe(false); // not a guide
  for (const changed of [["src/launch/launch.ts"], ["docs/contracts.md"], ["docs/guarantees.md", "test/x.test.mjs"]]) {
    const r = skillGate(changed, "Fixes the launch answer.");
    expect([changed, r.ok]).toEqual([changed, false]);
    expect(r.why).toContain("Skill: no change because <the reason, two words or more>");
    expect(skillGate(changed, `Fixes the launch answer.\n\n${reason}\n`).ok).toBe(true);
  }
  // The line starts a line and gives a reason; a placeholder or a mention in passing is not one.
  for (const body of ["Skill: no change because", "Skill: no change because <the reason>", "Skill: no change because ok", "<!--\nSkill: no change because it is hidden\n-->"]) expect([body, skillGate(["src/a.mjs"], body).ok]).toEqual([body, false]);
  for (const body of ["Skill: no change because typo fix", "Fix.\r\n\r\nSkill: no change because no guide says it\r\n", "Strips `<!--` markers.\n\nSkill: no change because no guide describes them"]) expect([body, skillGate(["src/a.mjs"], body).ok]).toEqual([body, true]);
  expect(skillGate(["src/a.mjs"], `see "${reason}"`).ok).toBe(false);
  expect(skillGate(["src/a.mjs"], null).ok).toBe(false);
});
