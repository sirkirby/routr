// The harness registry is the one place that knows a harness: every entry declares every field the rest of routr reads
// from it, so a new harness that misses one fails here, not on a user's machine.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { HARNESSES, KINDS, privateConfigCopy, SOURCES, modelsInCursorList } from "../src/lib/harnesses.mjs";
import { claudeSnapshot, codexSnapshot, readAgy } from "../src/lib/usage.mjs";
import { memoryStore, usageReadings } from "../src/lib/usage-readings.mjs";
import { ADAPTERS } from "../src/lib/headless.mjs";
import { SUBSCRIPTIONS, USAGE_WINDOWS } from "../src/lib/otel-schema.mjs";
import { OWN_SKILL_FOLDERS } from "../src/lib/command-table.mjs";

const str = (v) => typeof v === "string" && v.length > 0;
const strs = (v) => Array.isArray(v) && v.every(str);
const fn = (v) => typeof v === "function";
const bool = (v) => typeof v === "boolean";
const obj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
// Each field routr reads from an entry: `true` when every entry must declare it, and its shape. A shape returns the
// paths that are wrong ("" for the field itself), so a nested field is named when it is the one at fault.
const is = (ok) => (ok ? [] : [""]);
const plain = (check) => (v) => is(check(v));
const need = (o, keys) => keys.filter((k) => o[k] === undefined);
// Each key a shape knows, checked when present; any key it does not know is wrong, as is a value that is no object.
const strict = (spec, required = []) => (o) => {
  if (!obj(o)) return [""];
  return [...Object.entries(spec).flatMap(([k, check]) => (o[k] === undefined ? [] : check(o[k]).map((p) => (p ? `${k}.${p}` : k)))),
    ...Object.keys(o).filter((k) => !Object.hasOwn(spec, k)), ...need(o, required)];
};
const PLATFORMS = ["aix", "darwin", "freebsd", "linux", "openbsd", "sunos", "win32"];
const USAGE = strict({ source: plain(str), read: plain(fn), byHand: plain(fn), windows: plain((v) => strs(v) && v.length > 0),
  check: plain(fn), reading: plain(fn), fields: plain(strs), used: plain(fn), checkHelp: plain(str), readHelp: plain(str),
  // What `routr usage <name>` says when a fresh read leaves something behind: its warning, and the step for it.
  left: strict({ warning: plain(fn), next: plain(str) }, ["warning", "next"]),
  needsHerdrOn: plain((v) => strs(v) && v.every((p) => PLATFORMS.includes(p))), unexplainedNoWindows: plain(bool) }, ["source", "byHand", "windows"]);
const FIELDS = {
  label: [true, plain(str)], executable: [true, plain(str)], app: [true, plain(str)], installAs: [true, plain(str)], shortLabel: [true, plain(str)],
  otelProvider: [true, plain(str)], permissions: [true, plain(strs)], model: [true, plain(str)], models: [true, plain(fn)],
  auth: [true, strict({ check: plain(strs), login: plain(strs), signedIn: plain(fn), signIn: plain(str), billing: plain(fn) }, ["check", "signedIn", "signIn"])],
  suggested: [true, (s) => is(obj(s) && ["basic", "standard", "strong"].includes(s.hardest_work) && typeof s.reserve === "number")],
  usage: [true, USAGE],
  skills: [false, plain(str)], effort: [false, plain(str)], effortValue: [false, plain(fn)], autoEffort: [false, plain(str)], autoEffortMeans: [false, plain(str)],
  noEffort: [false, plain(str)], remembersEffort: [false, plain(str)], dirFlag: [false, plain(str)], notes: [false, plain(fn)], subagents: [false, plain(fn)],
  trust: [false, plain(fn)], startup: [false, plain(str)], unknownModelRunsDefault: [false, plain(bool)], list: [false, plain(str)], openList: [false, plain(str)],
  efforts: [false, plain(fn)], quiet: [false, plain(strs)], interactive: [false, plain(strs)], promptFlag: [false, plain(str)], noStatus: [false, plain(bool)],
  // What differs in a herdr-core terminal: the same fields, each as plan() reads it.
  core: [false, strict({ interactive: plain(strs), permissions: plain(strs), trust: plain(fn), startup: plain(str) })],
  helper: [false, strict({ command: plain(fn), children: plain((v) => Array.isArray(v) && v.every((x) => x instanceof RegExp)), left: plain(fn) }, ["command", "children", "left"])],
  // A plain name: it is typed into a pane's shell (herdr.mjs's SHELLS) without quoting.
  privateConfig: [false, strict({ file: plain(str), variable: plain((v) => typeof v === "string" && /^[A-Z_][A-Z0-9_]*$/.test(v)) }, ["file", "variable"])],
  // The same: an extra account's variable is typed into a pane's shell by its set or unset line.
  // How routr knows a pane or terminal worker's own session (worker-session.mjs): given it at start, by the harness's flag, or found.
  // `used`: the read that asks it what a finished session used (used.mjs).
  session: [false, (v) => (obj(v) && (v.assign ? v.assign === "uuid" && typeof v.flag === "string" && v.find === undefined : ["codex", "agy"].includes(v.find) && v.flag === undefined)
    && (v.used === undefined || ["claude", "codex", "cursor"].includes(v.used)) && Object.keys(v).every((k) => ["assign", "flag", "find", "used"].includes(k)) ? [] : [""])],
  folder: [false, strict({ variable: plain((v) => typeof v === "string" && /^[A-Z_][A-Z0-9_]*$/.test(v)), default: plain(str), unnamed: plain(bool), firstRun: plain(bool) }, ["variable", "default"])],
};
// What one entry gets wrong, as `field` or `field.nested` paths; [] when it is whole. A field read only when another is
// there is required with it: a fresh read (`usage.check`) keeps `fields`, heads its answer with `used` and is described
// by `checkHelp`; an effort meaning "the model's own default" (`autoEffort`) says what that means; one that is
// remembered (`remembersEffort`) needs an effort flag; and a harness with no effort flag says why one is refused.
function problems(h) {
  const out = [];
  for (const [field, [required, shape]] of Object.entries(FIELDS)) {
    if (!Object.hasOwn(h, field)) { if (required) out.push(field); continue; }
    out.push(...shape(h[field]).map((p) => (p ? `${field}.${p}` : field)));
  }
  out.push(...Object.keys(h).filter((k) => !Object.hasOwn(FIELDS, k)));
  // A source is read in the call (`read`) or too slow for it (`check`, and `reading` to keep what it read): one of them.
  if (obj(h.usage) && h.usage.check) out.push(...need(h.usage, ["reading", "fields", "used", "checkHelp"]).map((k) => `usage.${k}`));
  if (obj(h.usage) && !h.usage.read === !h.usage.check) out.push("usage.read");
  if (h.autoEffort && !h.autoEffortMeans) out.push("autoEffortMeans");
  if (h.remembersEffort && !h.effort) out.push("effort");
  if (!h.effort && !h.noEffort) out.push("noEffort");
  return out;
}

test("every harness declares every field routr reads from it, in the shape routr reads, and no field routr does not know", () => {
  for (const kind of KINDS) expect([kind, problems(HARNESSES[kind])]).toEqual([kind, []]);
});

test("an entry missing a field routr reads only in some cases, or with a nested field of the wrong shape, is caught", () => {
  const kiro = HARNESSES.kiro, cursor = HARNESSES.cursor;
  const without = (o, key) => { const c = { ...o }; delete c[key]; return c; };
  const broken = [
    [{ ...cursor, usage: without(cursor.usage, "fields") }, "usage.fields"],
    [{ ...cursor, usage: without(cursor.usage, "used") }, "usage.used"],
    [{ ...cursor, usage: without(cursor.usage, "checkHelp") }, "usage.checkHelp"],
    [{ ...kiro, usage: { ...kiro.usage, left: {} } }, "usage.left.warning"],
    [{ ...kiro, usage: { ...kiro.usage, left: {} } }, "usage.left.next"],
    [{ ...kiro, usage: { ...kiro.usage, left: { warning: "text", next: "step" } } }, "usage.left.warning"],
    [{ ...kiro, usage: { ...kiro.usage, left: { warning: () => null } } }, "usage.left.next"],
    [{ ...kiro, usage: { ...kiro.usage, windows: [] } }, "usage.windows"],
    [{ ...kiro, usage: { ...kiro.usage, stray: 1 } }, "usage.stray"],
    [{ ...cursor, usage: { ...cursor.usage, needsHerdrOn: ["windows"] } }, "usage.needsHerdrOn"],
    [{ ...kiro, core: { ...kiro.core, interactive: "chat" } }, "core.interactive"],
    [{ ...kiro, core: { ...kiro.core, permissions: "--trust-all-tools" } }, "core.permissions"],
    [{ ...kiro, core: { ...kiro.core, trust: ["--trust-workspace"] } }, "core.trust"],
    [{ ...kiro, core: { ...kiro.core, startup: 1 } }, "core.startup"],
    [{ ...kiro, core: { ...kiro.core, interactve: ["chat"] } }, "core.interactve"],
    [{ ...cursor, privateConfig: { file: ".cursor/cli-config.json" } }, "privateConfig.variable"],
    [{ ...cursor, privateConfig: { ...cursor.privateConfig, variable: "A B" } }, "privateConfig.variable"],
    [{ ...HARNESSES.codex, folder: { ...HARNESSES.codex.folder, variable: "A B" } }, "folder.variable"],
    [{ ...HARNESSES.claude, folder: { ...HARNESSES.claude.folder, default: 1 } }, "folder.default"],
    [without(kiro, "autoEffortMeans"), "autoEffortMeans"],
    [without(kiro, "shortLabel"), "shortLabel"],
    [{ ...HARNESSES.claude, openList: true }, "openList"],
    [without(cursor, "noEffort"), "noEffort"],
    [{ ...cursor, remembersEffort: "/effort" }, "effort"],
  ];
  for (const [entry, path] of broken) expect([path, problems(entry)]).toEqual([path, expect.arrayContaining([path])]);
});

test("the lists routr sends and checks are the registry's own", () => {
  expect(SUBSCRIPTIONS).toEqual(KINDS);
  expect(Object.keys(SOURCES)).toEqual(KINDS);
  expect(new Set(USAGE_WINDOWS)).toEqual(new Set(KINDS.flatMap((k) => HARNESSES[k].usage.windows)));
  // Every harness runs headless (help names them all as headless workers), each by an adapter of its own.
  expect(Object.keys(ADAPTERS).sort()).toEqual([...KINDS].sort());
  // The one list help keeps in its own order: the harnesses with a skills folder of their own.
  expect(OWN_SKILL_FOLDERS.split(", ").sort()).toEqual(KINDS.filter((k) => HARNESSES[k].skills).map((k) => HARNESSES[k].label).sort());
  // The dashboard colours each account by its key, in both themes: a new harness needs its colour there.
  const page = readFileSync(new URL("../src/lib/dash.html", import.meta.url), "utf8");
  for (const kind of KINDS) expect([kind, page.match(new RegExp(`--${kind}: #`, "g"))?.length]).toEqual([kind, 2]);
});

test("each usage reader names only the windows its harness declares", async () => {
  const now = 1_800_000_000, names = (r) => r.windows.map((w) => w.name);
  const declared = (kind, got) => expect([kind, got.filter((n) => !HARNESSES[kind].usage.windows.includes(n))]).toEqual([kind, []]);
  const limit = (used_percentage) => ({ used_percentage, resets_at: now + 600 });
  declared("claude", names(claudeSnapshot({ ts: now, rate_limits: { five_hour: limit(10), seven_day: limit(20), spend_limit: limit(30) } }, now)));
  const win = { usedPercent: 10, windowDurationMins: 300, resetsAt: now + 600 };
  declared("codex", names(codexSnapshot({ primary: win, secondary: win, individualLimit: { remainingPercent: 50, resetsAt: Date.UTC(2027, 1, 1) / 1000 } }, "app-server", now, now)));
  declared("codex", names(codexSnapshot({ spendControlReached: true }, "app-server", now, now)));
  const groups = [{ name: "Gemini", buckets: ["5h", "weekly"].map((window) => ({ window, remaining_fraction: 0.5, reset_time: new Date((now + 600) * 1000).toISOString() })) }];
  const agy = await readAgy({ exec: async () => JSON.stringify({ command: { data: { groups } } }) });
  expect(names(agy)).toEqual(["5h", "weekly"]); declared("agy", names(agy));
  // A slow source: its raw reading, kept by its own `reading`, and served as every command sees it.
  const raws = { cursor: { ok: true, subscription: "cursor", plan: "Pro", included_used_pct: 10, auto_used_pct: null, api_used_pct: null, headroom: 0.9 },
    kiro: { ok: true, subscription: "kiro", plan: "KIRO FREE", credits_used: 5, credits_limit: 50, used_pct: 10, resets_at: now + 86400, unrecognized_lines: 0, headroom: 0.9 } };
  for (const kind of ["cursor", "kiro"]) {
    const reading = await HARNESSES[kind].usage.reading(raws[kind], now);
    const [row] = usageReadings({ configPath: null, store: memoryStore({ entries: { [kind]: { reading } } }), clock: { now: () => now }, signIn: { kept: () => null, why: () => "" } })
      .kept([kind], { mayRefresh: [] }).served.map((s) => s.row);
    expect(row.windows.length).toBeGreaterThan(0); declared(kind, names(row));
  }
});

test("a private config copy that fails throws its own error, even when its folder cannot be removed after", () => {
  const root = mkdtempSync(join(tmpdir(), "routr-private-")), from = join(root, "missing.json");
  const signIn = () => privateConfigCopy("cursor", join(root, "a"), { from });
  expect(signIn).toThrow(`Cursor has no config at ${from}: sign in with \`cursor-agent\` first`);
  expect(existsSync(join(root, "a"))).toBe(false);
  // The pane's policy (the file system's own error), and a removal that fails: the copy's error is still the one thrown.
  const stuck = () => privateConfigCopy("cursor", join(root, "b"), { from, failed: (e) => e, remove: () => { throw new Error("EBUSY"); } });
  expect(stuck).toThrow(/ENOENT/);
});

test("Cursor's model list is read from its `- <id>` lines and its starred default, and nothing else on a line is an id", () => {
  // Its list as agent host 2.0.9 prints it (2026-12-09), cut to a few lines.
  const list = "You are logged in with cursor.com.\n\nDefault model: model-a.7\n\nAvailable models:\n  - default\n  * model-a.7 (default)\n  - model-a.6\n  - other_model-2p5-fast\n";
  expect(modelsInCursorList(list)).toEqual(["default", "model-a.7", "model-a.6", "other_model-2p5-fast"]);
  // The older `<id> - <name>` list, an empty answer and no answer hold none it reads: doctor then shows no list.
  expect(modelsInCursorList("model-a - Model A\nmodel-b - Model B (default)\n")).toEqual([]);
  for (const none of ["", null, undefined]) expect(modelsInCursorList(none)).toEqual([]);
  // A sentence that begins with a dash, a star with no default, a dash with one, an id too long to be one, two words.
  for (const line of ["  - update available (default)", "  * model-a.7", "  - model-a.7 (default)", `  - ${"m".repeat(129)}`, "  - model a", "- ", "  -model-a", "  - ../x"]) expect(modelsInCursorList(`${line}\n`)).toEqual([]);
  // The list is open: an id with an effort ending is taken by the harness and is not on it.
  expect(typeof HARNESSES.cursor.openList).toBe("string");
});
