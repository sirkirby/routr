// `routr doctor`: read-only setup check. Finds the harnesses that are installed, the usage sources that exist,
// the decision model (its provider's key, or a local Ollama), and the config, and ends with the commands that fix what is missing. It writes nothing:
// `routr setup` (setup/setup.ts) does, from the same inspection.
import { fields } from "../platform/fields.ts";
import type { Served } from "../usage/usage.ts";
import type { Provider } from "../advice/providers.ts";
import { leftOf } from "../advice/pick.ts";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { inCore, whereOf } from "../launch/backends.ts";
import { delimiter, join, sep, win32 } from "node:path";
import { CONFIG_PATH, DEFAULTS, enabledSubscriptions, loadConfig } from "./config.ts";
import { absent, accountName, accountOf, accountSkillFolders, effortInModel, HARNESSES, KINDS, modelOffList, reportWhy, signIn, signInWhy, SKILLS, TAKES_EFFORT } from "../harnesses/harnesses.ts";
import { signInHint } from "../harnesses/signin.ts";
import { usageReadings } from "../usage/usage-readings.ts";
import { failureMessage, ping, secretsFor } from "../advice/systemone.ts";
import { DecisionError, decisionTargets, DEFAULT_PROVIDER, ollamaHost, PROVIDERS, SECRETS_FILE } from "../advice/providers.ts";
import { NO_WINDOWS_AFTER_ANSWER } from "../usage/usage.ts";
import { staleReaders } from "../usage/usage-failure.ts";
import { home } from "../platform/state-files.ts";
import { executableFile, resolveCommand, standalone } from "../platform/processes.ts";
import { autoUpdateStatus } from "./update.ts";
import { dailyTelemetrySend, hoursAgo, lastTelemetrySend, pendingCount, telemetryState, telemetryStatus } from "../observability/telemetry.ts";
import { baseVersion, ROUTR_VERSION } from "../platform/version.ts";
import { otelStatus } from "../observability/otel.ts";
import { teamStoreStatus } from "../teams/store.ts";
import { registrationRepair, reviewWhy, wire } from "./wiring.ts";
import { current, extraFiles, hasExtras, missingFiles, NOT_OURS, skillPlaces } from "./skill-install.ts";

// Search PATH directly (no shell), so this works the same on macOS, Linux, and Windows. On Windows it is the process
// module's resolveCommand, the rule start() follows: a harness doctor calls found is one routr can start (PATH in order,
// PATHEXT's .com/.exe/.bat/.cmd only, never the current folder first). Raw PATHEXT also lists .JS and .VBS, so doctor
// once called a harness found that routr could not start. `platform`, `env`, `cwd` and `exists` are test seams.
type Lookup = { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; cwd?: string; exists?: (p: string) => boolean; path?: string; dirHome?: string };
type Entry = typeof HARNESSES[string];
type Decision = { provider: Provider; label: string; asked: string; measured: boolean; local: boolean; unversioned?: boolean; where: string;
  found?: boolean; works?: boolean; code?: string; error?: string; note?: string | null; ms?: number; model?: string };
type AccountCheck = { harness: string; signed_in: boolean; sign_in?: string; usage?: string; usage_class?: string; usage_stale?: string };
type Check = { command: string; installed: boolean; off_path: string | null; before?: string; signed_in?: boolean; sign_in?: string;
  usage: string | null; usage_class?: string; usage_note?: string | null; usage_source?: string; usage_reason?: string;
  usage_billing?: { billing: string; why: string; source: string }; usage_stale?: string; account_use?: string; models?: string[] | null };
type Telemetry = ReturnType<typeof telemetryStatus> & { last_send?: ReturnType<typeof lastTelemetrySend>; daily_send?: ReturnType<typeof dailyTelemetrySend>;
  quiet_hours?: number | null; pending?: number; needs_attention?: boolean };
type Inspection = Awaited<ReturnType<typeof examine>>;
export type Report = Awaited<ReturnType<typeof inspect>>;
export function which(cmd: string, { platform = process.platform, env = process.env, cwd = process.cwd(), exists, path }: Lookup = {}) {
  if (platform === "win32") return resolveCommand(cmd, { env, cwd, ...(exists ? { exists } : {}), ...(path !== undefined ? { path } : {}) });
  for (const dir of (path ?? env.PATH ?? "").split(delimiter)) {
    const p = join(dir, cmd);
    if (dir && (exists ?? executableFile)(p)) return p;
  }
  return null;
}

// Installed but not on this process's PATH (seen on a fresh Mac: ~/.local/bin is only added by the interactive shell).
// The same lookup as `which`, in the usual install folders instead of PATH.
export function offPath(cmd: string, { platform = process.platform, dirHome = home(), ...seams }: Lookup = {}) {
  const win = platform === "win32", at = (d: string) => (win ? win32.join(dirHome, d) : join(dirHome, d));
  const dirs = [at(".local/bin"), at(".bun/bin"), at("bin"), ...(win ? [] : ["/opt/homebrew/bin", "/usr/local/bin"])];
  return which(cmd, { platform, ...seams, path: dirs.join(win ? ";" : delimiter) });
}

// What routr says of a harness whose command is not on this machine: one sentence, the same from doctor and setup.
// A harness that replaces another tool names that tool's command in its entry (`before`): when that one is here and
// the harness's own is nowhere, the sentence goes on to say what to do about it.
const offPathWhy = (command: string, at: string) => `\`${command}\` is installed at ${at} but not on PATH: add its folder to PATH so routr and herdr can start it`;
export const replacedHere = (harness: Entry, seams?: Lookup) => {
  const old = harness.before?.executable;
  return old && !offPath(harness.executable, seams) && (which(old, seams) ?? offPath(old, seams)) ? old : null;
};
export const notFound = (harness: Entry, seams?: Lookup) => (replacedHere(harness, seams) ? `${absent(harness)}. \`${harness.before!.executable}\` is here: ${harness.before!.then}` : absent(harness));
// Why a harness whose command is not on PATH cannot be started: installed off PATH (`off`, where), or not here.
export const notOnPath = (harness: Entry, off = offPath(harness.executable)) => (off ? offPathWhy(harness.executable, off) : notFound(harness));

const MODELS_SHOWN = 12;


// The config `routr setup` writes: the user's defaults for the harnesses found. A model is set only when the user chose one.
export function starterConfig(found: string[], models: Partial<Record<string, string>> = {}) {
  // No sure_at: it follows the decision model (providers.ts) unless the person sets one.
  return { fallback_level: DEFAULTS.fallback_level, risk_above: DEFAULTS.risk_above, prefer: { ...DEFAULTS.prefer },
    subscriptions: Object.fromEntries(found.map((n) => [n, { ...(TAKES_EFFORT.includes(n) && !effortInModel(n, models[n]) ? { default_effort: "medium" } : {}), ...HARNESSES[n].suggested, ...(models[n] ? { default_model: models[n] } : {}) }])) };
}

// routr's own copies of its skills (an entry without a name is the routr skill; one not marked `ours: false` is routr's).
const repairable = (r: Inspection) => r.skill.filter(k => k.ours !== false && !k.extra?.length &&
  !r.skill.some(shared => shared.where === SHARED_AT(k.name) && (shared.extra?.length || shared.ours === false)));
// The skills routr installs whose shared copy (~/.agents/skills/<name>, which Codex and Grok Build read) is not
// there. Each is required on its own: any harness copy of routr's satisfied this check, so a deleted shared
// copy went unreported while Claude's survived. A shared place holding something not routr's is not missing
// (installing cannot fix it): it has its own line and next step.
export const SHARED_AT = (n: string) => `~/.agents/skills/${n}`;
export const skillsMissing = (r: Inspection) => SKILLS.filter((n) => !r.skill.some((k) => (k.name ?? "routr") === n && k.where === SHARED_AT(n)));
// routr's copies that lack one of the files it ships (a SKILL.md with no openai.yaml, say), and harness folders set up
// here that lack routr's link to one of its skills.
export const skillsIncomplete = (r: Inspection) => [...repairable(r).filter((k) => k.missing?.length), ...(r.skill_unlinked ?? []).map((u) => ({ ...u, missing: [`the link for ${u.for}`] }))];
// Its copies that came from another release: from a source checkout (0.0.0-dev) every release differs, so none counts.
const otherVersion = (k: Inspection["skill"][number]) => baseVersion(k.version) !== baseVersion(ROUTR_VERSION);
export const otherSkillVersions = (r: Inspection) => r.skill.filter(k => k.ours !== false && otherVersion(k));
export const skillsStale = (r: Inspection) => r.from_source ? [] : repairable(r).filter(otherVersion);

// Each subscription that is set up and on, and gets no work: one line each, the same in doctor's steps and in guided
// setup's opening. A harness signs a person out on its own, and routr goes on with the other accounts.
export function idleSteps(r: Inspection): string[] {
  const steps: string[] = [];
  // A subscription the user set up whose harness is signed out gets no work until they sign in again.
  for (const n of r.config.subscriptions ?? []) if (!r.config.off?.includes(n) && r.harnesses[n]?.installed && !r.harnesses[n].signed_in) steps.push(`${HARNESSES[n].label} is set up in routr but gets no work: ${r.harnesses[n].sign_in}`);
  // So does one whose command routr cannot start: gone from this machine, never here under the name routr now
  // runs, or installed where PATH does not reach.
  for (const n of r.config.subscriptions ?? []) if (!r.config.off?.includes(n) && r.harnesses[n] && !r.harnesses[n].installed) steps.push(`${HARNESSES[n].label} is set up in routr but gets no work: ${reportWhy(r, n)}`);
  for (const [n, a] of Object.entries(r.accounts ?? {})) if (!r.config.off?.includes(n) && !a.signed_in) steps.push(`${n} is set up in routr but gets no work: ${a.sign_in}`);
  return steps;
}
// What is left to do, most important first, each with the command that does it.
// Pane workers use herdr's skill, so a lead in herdr needs it whatever else is installed. With herdr-core and not in
// herdr, it is optional: the app shows workers without it.
// In a terminal of the Herdr app with no `hc` on PATH: where it is, when it is in a usual install folder (`off_path`,
// the lookup a harness's command gets), so the step names the folder to add.
const NO_HC_HERE = (core: Inspection["core"]) => `You are in a terminal of the Herdr app and \`hc\` ${core.off_path ? `is installed at ${core.off_path} but not on PATH` : "was not found on PATH or in the usual install folders"}: routr launch starts no worker from here until it is on PATH. ${core.off_path ? "Add its folder to PATH" : "Find `hc` and add its folder to PATH"}`;
const needsHerdrSkill = (r: Inspection) => !r.herdr.skill && (!r.core?.path || r.herdr.inside_session);
const skillRepair = (r: Inspection) => !r.wiring ? "routr skill install"
  : r.from_source && otherSkillVersions(r).length ? "the installed routr doctor --fix" : "routr doctor --fix";
const skillsNeedRepair = (r: Inspection) => Boolean(skillsMissing(r).length || skillsIncomplete(r).length || skillsStale(r).length ||
  r.wiring?.some(row => row.skill === "missing" || row.skill === "outdated"));
export function nextSteps(r: Inspection): string[] {
  const steps = [];
  // Every configured entry is tested independently; one working backup does not hide a broken first choice.
  // Two entries of one provider can need the same key: the step is said once and names them.
  const shared = new Map<string, string[]>();
  for (const k of r.decision) {
    const P = PROVIDERS[k.provider] ?? PROVIDERS[DEFAULT_PROVIDER], get = typeof P.get === "function" ? P.get(k.asked) : P.get;
    const step = !k.works ? (k.code ? k.error! : P.local ? `Make the local decision model answer: ${k.error}`
      : k.found ? `The ${P.label} key was found but the test call failed (${k.error}). ${get}` : `Add your ${P.label} key. ${get}`) : k.note;
    if (step) shared.set(step, [...shared.get(step) ?? [], ...(k.asked ? [k.asked] : [])]);
  }
  // One entry keeps its step word for word: the same fixed sentence every command gives for that failure.
  for (const [step, asked] of shared) steps.push(asked.length > 1 ? `${step} (for ${asked.join(" and ")})` : step);
  if (!r.config.exists) steps.push("Create your config (your defaults for each subscription found): routr setup");
  else if (r.config.problems?.length) steps.push(`Fix your settings: ${r.config.problems.join("; ")}`);
  else if (Object.entries(r.harnesses).some(([n, h]) => h.signed_in && !r.config.subscriptions.includes(n))) steps.push(`Add the harnesses found since the config was written (${Object.entries(r.harnesses).filter(([n, h]) => h.signed_in && !r.config.subscriptions.includes(n)).map(([n]) => n).join(", ")}): routr setup`);
  for (const n of r.config.subscriptions ?? []) if (!r.config.off?.includes(n) && (r.harnesses[n] ?? r.accounts?.[n])?.usage_stale) steps.push((r.harnesses[n] ?? r.accounts![n]).usage_stale!);
  steps.push(...idleSteps(r));
  if (!Object.values(r.harnesses).some((h) => h.installed)) steps.push(`Install and log in to at least one harness: ${KINDS.slice(0, -1).map((n) => HARNESSES[n].installAs).join(", ")}, or ${HARNESSES[KINDS.at(-1)!].installAs}`);
  // A harness whose reader answered with no windows for a reason routr cannot tell (its `usage.unexplainedNoWindows`:
  // Claude's /usage, or its statusline after a prompt): a seat with no quota, or a plan routr has not seen send them.
  // routr does not guess which; the user says, either way, and the step clears. Nor is there anything to ask when its
  // sign-in status already said how it bills (an API key login: `usage_billing`, usage-readings.ts).
  for (const n of KINDS.filter((k) => HARNESSES[k].usage.unexplainedNoWindows)) {
    const h = r.harnesses[n];
    if (h?.installed && h.usage_reason === NO_WINDOWS_AFTER_ANSWER && !h.usage_billing && !r.config.billing?.[n])
      steps.push(`${HARNESSES[n].shortLabel} reports no usage windows, and routr cannot tell why. If this seat has no quota, add "billing": "metered" under subscriptions.${n} in ${r.config.path} and routr ranks it as billed usage. If it has a quota, add "billing": "included", or check again after another turn`);
  }
  for (const k of r.skill.filter(x => x.extra?.length)) steps.push(hasExtras(k.where, k.extra));
  // One repair run covers both skills and every registration. Keep manual steps
  // (including a review alongside a missing MCP entry) separate.
  const skills = skillsNeedRepair(r);
  const fix = registrationRepair(r.from_source), repairs = [], manual = [];
  let command = fix;
  for (const row of r.wiring ?? []) {
    if (!row.next || row.state === "skipped" || !row.checked.includes("hooks") &&
      r.harnesses[row.harness]?.sign_in !== signInHint(HARNESSES[row.harness], "no answer")) continue;
    const label = HARNESSES[row.harness].label;
    const reason = [label, row.why].filter(Boolean).join(" · ");
    if (row.next.startsWith(fix)) {
      const review = row.next.slice(fix.length).trim();
      const waits = review && reviewWhy(row);
      repairs.push(waits ? [label, row.why?.replace(waits, "").trim()].filter(Boolean).join(" · ") : reason);
      if (review) manual.push([label, waits, review].filter(Boolean).join(" · "));
    } else if (/^Run (the installed )?routr doctor --fix\b/.test(row.next)) { // only a step that is that command: a correction that ends in it stays with its own reason
      repairs.push(reason);
      if (!r.from_source) command = row.next;
    } else manual.push([reason, row.next].join(" · "));
  }
  if (repairs.length) {
    if (skills) repairs.unshift("Refresh the routr skills.");
    steps.push(repairs.join(" · ") + " " + command);
  } else if (skills) steps.push("Install the routr skills that match this routr: " + skillRepair(r));
  steps.push(...manual);
  if (r.team_store === "unavailable") steps.push(r.team_store_issue ?? "Check the Git checkout and owner-only access to the teams folder and its project file in routr's state folder.");
  // A folder of the same name that routr did not write is never replaced: the user moves it, or keeps theirs.
  for (const k of r.skill.filter((x) => x.ours === false && x.where === SHARED_AT(x.name))) steps.push(k.why
    ? `routr installs no ${k.name} skill at ${k.where}: ${k.why}. Rename or remove it, then run routr skill install`
    : `${k.where} is not routr's, so routr installs no ${k.name} skill there: rename or remove it, then run routr skill install`);
  if (r.telemetry?.needs_attention) steps.push("Telemetry is on but not sending: `routr telemetry status` says why (last_send, daily_send), and `routr telemetry send` sends now");
  if (r.otel?.queue_error) steps.push(r.otel.queue_error);
  if (r.update_available) steps.push(`Update to ${r.update_available}: routr update`);
  // In a terminal of the Herdr app a launch goes through `hc` and starts nothing without it: it does not fall back to headless.
  if (r.core?.inside_terminal && !r.core.path) steps.push(NO_HC_HERE(r.core));
  else if (!r.herdr.path && !r.core?.path) steps.push("For workers in herdr panes install herdr (https://herdr.dev), or for workers in tabs, the Herdr app (https://herdr.dev/download/). Without either, workers run headless");
  if (r.herdr.path && needsHerdrSkill(r)) steps.push("Install herdr's agent skill: npx skills add herdrdev/herdr --skill herdr -g");
  return steps;
}

// Everything doctor reports, as data. `routr setup` starts from the same inspection.
type InspectOptions = { setup?: boolean; configPath?: string | null; quiet?: boolean; verbose?: boolean };
export async function inspect(options: InspectOptions = {}) {
  const r = await examine(options);
  // Skills already have a shared step. Add their advice to the individual
  // JSON rows only after collecting the registration steps.
  const next_steps = nextSteps(r);
  for (const row of r.wiring ?? []) {
    if (!r.harnesses[row.harness]?.installed || row.skill === "current" || row.skill === "kept") continue;
    const repair = row.skill === "conflict" ? "Check the skill folders routr left alone." : `Run ${skillRepair(r)}.`;
    row.why = [row.why, "The routr skills need attention."].filter(Boolean).join(" ");
    row.next = [row.state !== "skipped" && row.next, row.skill !== "conflict" && row.next?.includes("routr doctor --fix") ? "" : repair].filter(Boolean).join(" ");
    row.state = "needs_you";
  }
  return { ...r, next_steps };
}
async function examine({ configPath, quiet, setup, verbose }: InspectOptions) {
  const bun = fields(fields(globalThis).Bun).version;
  const harnesses: Record<string, Check> = {}, decision: Decision[] = [], extra: { accounts?: Record<string, AccountCheck> } = {};
  const r = { where: whereOf(process.env), from_source: !standalone(), runtime: `routr ${ROUTR_VERSION} (${standalone() ? "standalone binary" : `from source under ${bun ? "bun " + bun : "node " + process.version}`})`, core: { path: which("hc"), off_path: which("hc") ? null : offPath("hc"), inside_terminal: inCore(process.env) }, herdr: { path: which("herdr") ?? offPath("herdr"), inside_session: process.env.HERDR_ENV === "1",
    // The orchestrator guide leans on herdr's own skill for pane and agent commands; routr does not bundle it.
    skill: [".agents/skills/herdr", ".claude/skills/herdr"].some((d) => existsSync(join(home(), d, "SKILL.md"))) }, harnesses, decision, ...extra };
  // Every check that waits on something else (each harness, the key's test call) runs at once:
  // one after another, a logged-out harness that is slow to answer made doctor sit silent for most of a minute.
  // A person at a terminal sees each one finish, on stderr so the report and `--json` stay clean.
  const found = KINDS.filter((n) => which(HARNESSES[n].executable));
  const tty = Boolean(process.stderr.isTTY) && !quiet;
  const step = async <T>(label: string, p: Promise<T>) => { try { return await p; } finally { if (tty && verbose) process.stderr.write(`  checked ${label}\n`); } };
  const path = configPath ?? CONFIG_PATH();
  const { config, notes } = loadConfig(path); // read once: the usage step and the config report use the same reading
  // An extra account of a harness found here, on or off, is asked and read as its harness is, with its folder: its
  // harness signed in says nothing of it.
  const accounts = Object.keys(config.subscriptions).filter((n) => found.includes(config.subscriptions[n]!.harness!)), keys = [...found, ...accounts];
  const targets = decisionTargets(config);
  if (tty) process.stderr.write(`Checking ${["the decision models", ...found.map((n) => `\`${HARNESSES[n].executable}\``)].join(" and ")}${found.length ? " (a harness can take up to 20 s to answer)" : ""}…\n`);
  const keyCheck = async () => {
    for (const target of targets) {
      const P = PROVIDERS[target.provider];
      const k: Decision = { provider: target.provider, label: P.label, asked: target.model, measured: target.measured, local: Boolean(P.local), ...(P.unversioned ? { unversioned: true } : {}),
        where: P.local ? ollamaHost() : P.secrets.map((x) => `${x.name} (environment, or ${SECRETS_FILE()})`).join(", ") };
      r.decision.push(k);
      try {
        secretsFor(target.provider, { target }); k.found = true;
        const t = await ping({ target, deadlineMs: P.local ? P.deadlineMs : Math.min(8000, P.deadlineMs) });
        Object.assign(k, { works: true, ms: Math.round(t.latencyMs), model: t.model, measured: t.measured, note: await P.check?.(t.model, t.profile).catch(() => null) });
      } catch (e) { k.found ??= false; k.works = false; k.code = e instanceof DecisionError ? e.code : "internal_error"; k.error = failureMessage(e, { decision: target }); }
    }
  };
  // Installed is not enough: each harness is asked whether it is signed in, afresh, before anything else is asked of it.
  // One that is not gets no model list and no usage read, since either could open its sign-in in the browser.
  // Each answer is `{ state, billing }`: its billing is today's, read from the same answer.
  const answersP = Promise.all(keys.map((n) => step(`${n}'s sign-in`, signIn(accountOf(n, config) ?? n, { fresh: true })))).then((s) => Object.fromEntries(keys.map((n, i) => [n, s[i]])));
  const statesP = answersP.then((a) => Object.fromEntries(keys.map((n) => [n, a[n].state])));
  // No release lookup here: doctor is an advice command, and a command never makes the updater's network call. Whether a
  // newer release is waiting comes from what the daily job saw (autoUpdateStatus, below); `routr update --check` asks.
  const [usage, , states, wiring, ...models] = await Promise.all([
    // Every installed harness is shown, but only a configured one may start a background refresh (Kiro's reading),
    // with this doctor's --config. Its sign-in answers were just asked afresh, so their billing is today's: no second
    // status check.
    step("usage", answersP.then((signIns) => usageReadings({ configPath: configPath ?? null, config }).live(keys, { signIns, mayRefresh: enabledSubscriptions(config) }))
      .then((served) => served.map((x) => x.row))), // a turned-off one is never refreshed
    step("the decision models", keyCheck()),
    statesP,
    // Setup does its own wiring after the person has made their choices.
    setup ? undefined : statesP.then(async states => (await wire(config, {
      diagnose: true, args: configPath ? ["--config"] : [],
      found: Object.fromEntries(found.map(n => [n, { installed: true, signed_in: states[n] === "yes",
        sign_in: signInHint(HARNESSES[n], states[n]) }])),
    })).wiring),
    // One signed out on its own lists them through its first extra account signed in: models are a harness's setting.
    ...found.map((n) => statesP.then((st) => { const by = st[n] === "yes" ? n : accounts.find((a) => config.subscriptions[a]?.harness === n && st[a] === "yes");
      return !by ? null : step(`${n}'s models`, Promise.resolve(HARNESSES[n].models?.({ account: accountOf(by, config) })).then((l) => l || null, () => null)); })),
  ]);
  // How a reading reads in one line: a number, a billed seat's note, or why there is none.
  const source = (u: Served["row"]) => "source" in u ? u.source : undefined;
  const said = (u: Served["row"]) => (u.headroom != null ? `live: ${Math.round(leftOf(u.headroom) * 100)}% left (${source(u)}, ${u.ageSec}s old)`
    : u.class === "metered" ? `${u.note} (${source(u)})` : `none: ${u.note} (${source(u)})`);
  // A reader that has failed for over a day, said as a step (usage-failure.ts).
  const stale = (n: string, u: Served["row"]) => { const [s] = staleReaders([u], { subscriptions: config.subscriptions }); return s ? { usage_stale: `${s.warning}. Try reading ${n}'s usage again: routr usage ${n}` } : {}; };
  for (const n of KINDS) {
    const command = HARNESSES[n].executable;
    if (!found.includes(n)) {
      const off = offPath(command), before = replacedHere(HARNESSES[n]);
      r.harnesses[n] = { command, installed: false, off_path: off, sign_in: notOnPath(HARNESSES[n], off),
        ...(before ? { before } : {}), usage: null }; continue;
    }
    const u = usage.find((x) => x.pool === n)!;
    const signed = states[n] === "yes";
    r.harnesses[n] = { command, installed: true, off_path: null, signed_in: signed, ...(signed ? {} : { sign_in: signInHint(HARNESSES[n], states[n]) }),
      usage: said(u), usage_source: source(u), usage_class: u.class, usage_note: u.note, ...("reason" in u && u.reason ? { usage_reason: u.reason } : {}),
      // The billing its own sign-in status stated, and where it was read: shown as the usage line (said, above).
      ...(u.class && u.billing ? { usage_billing: u.billing } : {}), ...(signed ? stale(n, u) : {}) };
  }
  // An extra account's sign-in and usage, as its harness's above: `sign_in` names its folder.
  for (const n of accounts) {
    const u = usage.find((x) => x.pool === n)!, signed = states[n] === "yes";
    (r.accounts ??= {})[n] = { harness: config.subscriptions[n]!.harness!, signed_in: signed, ...(signed ? {} : { sign_in: signInWhy(accountOf(n, config)!, states[n]) }), usage: said(u), usage_class: u?.class, ...(signed ? stale(n, u) : {}) };
  }
  // One whose harness is not on this machine is an account of the config all the same: said, never asked, and
  // setup can still change it or take it out. Its sentence is its harness's: not found, or installed off PATH.
  for (const [n, s] of Object.entries(config.subscriptions)) if (s?.harness && !found.includes(s.harness)) (r.accounts ??= {})[n] = { harness: s.harness, signed_in: false, sign_in: reportWhy(r, s.harness) };
  const lists = Object.fromEntries(found.map((n, i) => [n, models[i]]));
  for (const n of found) r.harnesses[n].models = lists[n];
  // The installer writes the skill and the binary together, but a skill copied by hand or left behind by an older
  // install can drift: it may name commands this binary lacks, or miss ones it has.
  // Each of routr's skills (the routr skill, and routr-orchestrate) in each folder it is installed to: whether that copy
  // is routr's (skill-install.ts, `owner`), its version, and any file routr ships that it lacks.
  const places = skillPlaces(home(), accountSkillFolders(config));
  const display = (path: string) => path.startsWith(home() + sep) ? "~/" + path.slice(home().length + 1).split(sep).join("/") : path;
  // Preserve the shared copy first in each skill's report.
  const skill = SKILLS.flatMap(name => places.filter(p => p.skill === name).sort((a, b) => Number(!!a.label) - Number(!!b.label))).map(({ skill: name, path, state, why = NOT_OURS }) => {
    if (state === "absent") return null;
    let version = "unknown"; try { version = readFileSync(join(path, "SKILL.md"), "utf8").match(/^\s*version:\s*"?([^"\r\n]+)"?/m)?.[1] ?? "unknown"; } catch {}
    const real = state === "ours" && lstatSync(path).isDirectory(); // a link is checked through the folder it points at
    // A reason only where a linked folder is what blocks it: a pre-manifest routr folder routr will not adopt there.
    const missing = state === "ours" ? missingFiles(name, path) : [], extra = real ? extraFiles(path, name) : [];
    const outdated = wiring && !r.from_source && state === "ours" && !missing.length && !extra.length && !current(path, name);
    return { name, where: display(path), version, ours: state === "ours", missing, extra, ...(outdated ? { outdated: true } : {}),
      ...(why !== NOT_OURS ? { why: why.replace(home(), "~") } : {}) };
  }).filter((s) => s !== null);
  // Each harness set up here should have routr's link (or copy) of each skill whose shared copy is routr's: one that
  // is absent (its link failed, or was removed) is a repair. A folder there that is not routr's is reported above.
  const skill_unlinked = places.filter((p) => p.label && p.set && p.state === "absent" && skill.some(s => s.where === SHARED_AT(p.skill) && s.ours && !s.extra.length))
    .map((p) => ({ name: p.skill, where: p.path.replace(home(), "~"), for: p.label }));
  if (wiring) {
    // A source checkout never refreshes installed guides just for differing
    // from its development copy. A binary can also fix same-version drift.
    const copies = places.filter(p => p.set).map(p => {
      const copy = skill.find(k => k.where === display(p.path));
      const label = p.label;
      if (p.state === "theirs") return { label, status: label ? "kept" : "conflict" };
      if (copy?.extra.length) return { label, status: "conflict" };
      if (p.state === "absent" || copy?.missing.length) return { label, status: "missing" };
      return { label, status: copy?.outdated ? "outdated" : "current" };
    });
    for (const row of wiring) {
      const states = copies.filter(p => !p.label || p.label === HARNESSES[row.harness].label || accountName(p.label)?.harness === row.harness);
      row.skill = states.some(p => p.status === "conflict") ? "conflict" : states.some(p => p.status === "missing") ? "missing"
        : states.some(p => p.status === "outdated") ? "outdated" : states.some(p => p.status === "kept") ? "kept" : "current";
    }
  }
  // `problems` are settings that are missing or wrong, each with its fix; `notes` are only for information.
  const problems = existsSync(path) ? [...notes] : [], info: string[] = []; // no config at all is its own line and next step
  const settings = { path, exists: existsSync(path), subscriptions: Object.keys(config.subscriptions), off: Object.keys(config.subscriptions).filter((n) => config.subscriptions[n]?.enabled === false), billing: Object.fromEntries(Object.entries(config.subscriptions).filter(([, s]) => s?.billing).map(([n, s]) => [n, s?.billing])), problems, notes: info };
  // A metered pool's place in the ranking is the user's setting; say which applies where the usage is shown. A class
  // the user set by hand replaces the reader's note, which would otherwise ask for what is already set.
  for (const [n, sub] of Object.entries(config.subscriptions)) {
    if (!sub) continue;
    const h = r.harnesses[n];
    if (!h?.installed) continue;
    if (sub.billing) h.usage = h.usage_class === "unknown" ? `${sub.billing} by your setting (billing: ${sub.billing})` : `${h.usage} · billing: ${sub.billing} by your setting`;
    h.account_use = sub.use ?? "normal";
    h.usage += ` · ${h.account_use} use`;
  }
  // A saved model needs the user's attention when the harness no longer offers it.
  const checkModel = (n: string, h: string, setting: string, flag: string, model: string) => {
    if (modelOffList(h, lists[h], model)) problems.push(`${setting} "${model}" is not in the harness's current model list: routr setup --${flag} ${n}=<id>`);
  };
  for (const [n, sub] of Object.entries(config.subscriptions)) {
    if (!sub) continue;
    const h = sub.harness ?? n;
    if (!sub.harness) {
      if (!sub.default_model) info.push(`subscriptions.${n}: no default_model set; the orchestrator will pick from the harness's live list`);
      else checkModel(n, h, `subscriptions.${n}.default_model`, "model", sub.default_model);
    }
    // An inherited table is the harness's validated table. Report its entries there once.
    if (sub.harness && sub.by_level === config.subscriptions[h]?.by_level) continue;
    const path = sub.harness ? `subscriptions.${h}.accounts.${accountName(n)!.short}` : `subscriptions.${n}`;
    for (const [level, entry] of Object.entries(sub.by_level ?? {})) if (entry) checkModel(n, h, `${path}.by_level.${level}.model`, level, entry.model);
  }
  const store = setup ? undefined : teamStoreStatus(process.cwd());
  const result = { ...r, wiring, team_store: store?.status, team_store_issue: store?.issue, config: settings, starter_config: settings.exists ? null : starterConfig(found), skill, skill_unlinked, auto_update: autoUpdateStatus(config) };

  // A newer release the daily job saw on this channel, and how long ago (none from a source checkout, or with updates off).
  const a = result.auto_update.available, updates = a ? { update_available: a.version, update_seen_hours_ago: a.seen_hours_ago } : {};
  let telemetry: Telemetry = telemetryStatus(config, process.env, undefined, path);
  const otel = otelStatus(config);
  if (telemetry.on) {
    // Only what happened since the current yes counts: a send before it (then off, then on again) says nothing now.
    // Rows pending with no send for two days (since that send, or since the yes) mean the daily job is not sending;
    // so do rows pending where the job cannot run at all (a source checkout).
    const pending = pendingCount(), daily = dailyTelemetrySend(config), yes = telemetryState().opted_in_at;
    const logged = lastTelemetrySend(), last = logged && !(Date.parse(logged.at) < Date.parse(yes ?? "")) ? logged : null;
    const quiet = hoursAgo(last?.at ?? yes);
    const stale = pending > 0 && quiet != null && quiet > 48;
    telemetry = { ...telemetry, last_send: last, pending, daily_send: daily, quiet_hours: quiet,
      needs_attention: last?.ok === false || Boolean(daily.problem) || stale || Boolean(daily.why_not && pending > 0) };
  }
  return { ...result, ...updates, telemetry, otel };
}

export async function doctor({ json, configPath, verbose }: InspectOptions & { json?: boolean }, print: import("../cli/contexts.ts").Global["print"]) {
  const r = await inspect({ configPath, quiet: json, verbose });
  if (json) return print(r, 1);
  console.log(`routr doctor (changes nothing)\n\n${render(r, { verbose })}`);
}

// Colour only for a person at a terminal, and never when NO_COLOR is set (https://no-color.org).
const COLOUR = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
export const paint = (code: number | string, s: string) => (COLOUR ? `\x1b[${code}m${s}\x1b[0m` : s);

// `!!` (red) stops routr from working as intended; `--` (yellow) is optional or absent; `ok` (green) is fine.
// A person reads this to learn what needs them: by default it holds one line of what is ready and the steps to take,
// each of which says its reason, plus any `!!` line that no step restates. `verbose` lists every check, as the whole
// report did before 2026-12-31, when a repair's one line that mattered stood among forty that did not.
export function render(r: Report, { verbose = false, unfinished = false } = {}) {
  const out: string[] = [];
  let hidden = 0, needs = 0;
  const mark = (state: boolean | string) => (state === true || state === "ok" ? paint(32, "ok ") : state === "need" ? paint("1;31", "!! ") : paint(33, "-- "));
  const line = (state: boolean | string, text: string, show = state === "need") => {
    if (state === "need") needs++;
    if (verbose || show) out.push(mark(state) + (state === "need" ? paint(31, text) : text)); else hidden++;
  };
  const { notes, problems = [] } = r.config;
  const seen = r.update_seen_hours_ago == null ? "" : `, seen ${r.update_seen_hours_ago} h ago`;
  line(!r.update_available, `${r.runtime}${r.update_available ? ` · ${r.update_available} is available${seen}${verbose ? ": run `routr update`" : ""}` : ""}`, true);
  if (!verbose) {
    const off = (n: string) => r.config.off?.includes(n);
    // Ready is what routr may hand work to: signed in, in the settings and not turned off there.
    const ready = [...Object.entries(r.harnesses).filter(([n, h]) => h.installed && h.signed_in && r.config.subscriptions.includes(n) && !off(n)).map(([n]) => n),
      ...Object.entries(r.accounts ?? {}).filter(([n, a]) => a.signed_in && !off(n)).map(([n]) => n)];
    const models = r.decision.filter((k) => k.works).map((k) => k.model);
    if (ready.length || models.length) out.push(mark("ok") + [ready.length ? `ready for work: ${ready.join(", ")}` : "", models.length ? `decision ${models.length > 1 ? "models answer" : "model answers"}: ${models.join(", ")}` : ""].filter(Boolean).join(" · "));
  }
  // Not in a herdr-core terminal with no hc: the next line says what is wrong there, and a launch would fail on it.
  if (r.where && !(r.where.execution === "terminal" && !r.core?.path)) line(true, `you are in ${r.where.lead}: ${r.where.workers}`);
  if (r.core?.inside_terminal) line(Boolean(r.core.path), r.core.path ? "herdr-core (inside its terminal): each worker runs in a terminal of its own, a tab of its own in the Herdr app, which you follow with hc" : `herdr-core terminal, but \`hc\` is not on PATH${r.core.off_path ? ` (it is at ${r.core.off_path})` : ""}: routr launch needs it here and starts no worker without it`);
  else if (r.core?.path) line(true, "herdr-core (installed; not inside its terminal): a lead in the Herdr app shows each worker in a tab of its own");
  line(Boolean(r.herdr.path), `herdr ${r.herdr.path ? (r.herdr.inside_session ? "(inside a herdr session)" : "(installed; not inside a session)") : `not found: workers in herdr panes need it (https://herdr.dev). ${r.core?.path ? "The Herdr app does not need it otherwise" : r.core?.inside_terminal ? "A launch from this terminal needs `hc`, not herdr" : "Without it, workers run headless"}`}`);
  if (r.herdr.path && (r.herdr.skill || needsHerdrSkill(r))) line(r.herdr.skill, `herdr skill ${r.herdr.skill ? "installed" : "not found: the orchestrator guide uses it. Install with: npx skills add herdrdev/herdr --skill herdr -g"}`);
  const base = baseVersion(ROUTR_VERSION);
  // One line per skill and version: the folders routr's copies are in, and whether they match this routr; then any copy
  // missing a file, and any folder of that name that is not routr's.
  const run = r.wiring ? "" : ": run `routr skill install`";
  const stepped = !skillsNeedRepair(r); // false: a step names the repair, so the short text does not say it twice
  for (const name of SKILLS) {
    const all = r.skill.filter((k) => (k.name ?? "routr") === name), ours = all.filter((k) => k.ours !== false);
    if (!ours.length && !all.some(x => x.where === SHARED_AT(name))) line("need", `${name} skill not installed for your agents${run}`, stepped);
    // The shared copy on its own (skillsMissing): Codex and Grok Build read only that one, whatever else is installed.
    else if (skillsMissing(r).includes(name)) line("need", `${name} skill missing from ${SHARED_AT(name)}, the copy Codex and Grok Build read${run}`, stepped);
    for (const v of [...new Set(ours.map((k) => k.version))]) {
      const copies = ours.filter(k => k.version === v), at = copies.map(k => k.where);
      const issue = !r.from_source && baseVersion(v) !== base ? ` but this routr is ${base}${run}`
        : copies.some(k => k.outdated) ? " · files differ from this routr" : "";
      line(issue ? "need" : "ok", `${name} skill ${at.join(", ")} ${at.length > 1 ? "are" : "is"} ${v}${issue}`, Boolean(issue) && stepped);
    }
    // The same missing file can show up through every harness link.
    const incomplete = ours.filter(k => k.missing?.length);
    for (const missing of new Set(incomplete.map(k => k.missing.join(", ")))) {
      const at = incomplete.filter(k => k.missing.join(", ") === missing).map(k => k.where);
      line("need", `${name} skill ${at.join(", ")} ${at.length > 1 ? "are" : "is"} incomplete (no ${missing})${run}`, stepped);
    }
    for (const u of (r.skill_unlinked ?? []).filter((x) => x.name === name)) line("need", `${name} skill not linked for ${u.for} (${u.where})${run}`, stepped);
    for (const k of ours.filter((x) => x.extra?.length)) line("need", hasExtras(k.where, k.extra), false);
    for (const k of all.filter((x) => x.ours === false)) line("absent", k.why ? `${k.where}: ${k.why}` : `${k.where} is not routr's: routr leaves it as it is`);
  }
  if (r.team_store) line(r.team_store === "unavailable" ? "need" : r.team_store === "outside_git" ? "absent" : "ok",
    "team store · " + ({ empty: "no team saved for this project", outside_git: "outside a Git project", readable: "readable", unavailable: "could not read this project's team" })[r.team_store], false);
  const any = Object.values(r.harnesses).some((h) => h.installed);
  // `byAccount`: the list stands under an extra account. The harness's own list command would ask its default
  // login, the one signed out there, so the rest is pointed at where this answer already holds it (this command, whatever settings file it was run with).
  const modelsOf = (n: string, byAccount = false) => {
    const h = r.harnesses[n];
    const more = h.models && h.models.length > MODELS_SHOWN ? `, … (${h.models.length} in all; ${byAccount ? "this command with `--json` has the rest" : `run \`${HARNESSES[n].list ?? `${h.command} models`}\` for the rest`})` : "";
    return h.models?.length ? `\n            models: ${h.models.slice(0, MODELS_SHOWN).join(", ")}${more}` : "";
  };
  for (const [n, h] of Object.entries(r.harnesses)) {
    const off = r.config.off?.includes(n);
    const where = off ? `\`${h.command}\`${h.installed ? " found" : " not found"} · turned off in your settings (${h.installed && !h.signed_in ? `${h.sign_in}, then ` : ""}routr setup --enable ${n})`
      : h.installed && !h.signed_in ? `\`${h.command}\` found, but ${h.sign_in!.replace(/^`[^`]+` /, "it ")}. routr leaves it out until then`
      : h.installed ? `\`${h.command}\` found · signed in · usage ${h.usage}`
      : h.off_path ? offPathWhy(h.command, h.off_path)
      : h.before ? reportWhy(r, n) : `\`${h.command}\` not found`;
    // A harness's models are listed under a sign-in that can use them: its own, or, signed out on its own, its first
    // extra account signed in (the one an inspection reads them through). Under its own line there, they read as
    // what the signed-out login offers.
    const row = r.wiring?.find(row => row.harness === n);
    const skills = h.installed && row?.skill && row.skill !== "kept" ? ` · skills ${row.skill}` : "";
    line(off ? "absent" : h.installed ? (h.signed_in ? "ok" : r.config.subscriptions.includes(n) ? "need" : "absent") : h.off_path || !any || r.config.subscriptions.includes(n) ? "need" : "absent", `${n.padEnd(7)} ${where}${skills}${h.signed_in ? modelsOf(n) : ""}`,
      // What no step says: a harness outside the settings that is installed off PATH, or that an earlier command of its vendor can become.
      !off && !h.installed && Boolean(h.off_path || h.before) && !r.config.subscriptions.includes(n));
    if (!h.installed || !row) continue;
    if (row.checked.includes("hooks")) {
      const unsaid = !row.next || row.state === "skipped"; // no step speaks for this row
      line(row.hooks === "current" ? "ok" : row.state === "skipped" ? "absent" : "need", `${n} hooks · ${row.hooks ?? "not verified"}`, unsaid && row.hooks !== "current" && row.state !== "skipped");
      const waits = reviewWhy(row);
      if (row.hook_trust) line(row.hook_trust === "allowed" ? "ok" : waits ? "need" : "absent",
        `${n} hook trust · ${waits ?? (row.hook_trust === "allowed" ? "allowed" : row.hook_trust === "turned_off" ? "a routr hook is turned off in Codex" : "routr cannot tell")}`,
        unsaid && Boolean(waits));
      line(row.mcp === "present" ? "ok" : row.state === "skipped" ? "absent" : "need", `${n} local MCP entry · ${row.mcp ?? "not verified"}`, unsaid && row.mcp !== "present" && row.state !== "skipped");
    }
    if (row.why && row.state === "skipped") line("absent", n + " · " + row.why);
  }
  const accounts = Object.entries(r.accounts ?? {});
  for (const [n, a] of accounts) {
    const off = r.config.off?.includes(n);
    const models = !r.harnesses[a.harness]?.signed_in && n === accounts.find(([, x]) => x.harness === a.harness && x.signed_in)?.[0] ? modelsOf(a.harness, true) : "";
    line(off ? "absent" : a.signed_in ? "ok" : "need", `${n} ${a.harness} account${off ? ` · turned off in your settings (${a.signed_in ? "" : `${a.sign_in}, then `}routr setup --enable ${n})`
      : a.signed_in ? ` · usage ${a.usage}` : `, but ${a.sign_in!.replace(/^`[^`]+` /, "it ")}. routr leaves it out until then`}${models}`, false);
  }
  for (const k of r.decision) {
    const asked = k.asked && k.model !== k.asked ? `, asked as ${k.asked}` : "";
    const measured = k.measured === false ? " · not a model routr has measured (ROUTR_DECISION_MODEL)" : k.unversioned ? ` · ${k.label} does not version this name: docs/evidence.md says what was measured` : "";
    line(k.works ? "ok" : "need", `decision model ${k.label}: ${k.works ? `${k.model}${asked} answers (${k.ms} ms)${measured}${k.note ? ` · ${k.note}` : ""}`
      : k.local ? `${k.asked} does not answer: ${k.error}` : `${k.asked}: ${k.found ? "key found but the test call failed" : "key missing"}: ${k.error}`}`, false);
  }
  const settings = `config ${r.config.path}${r.config.exists ? ` · subscriptions: ${r.config.subscriptions.join(", ") || "none"}` : " not found: run `routr setup` to create it"}`;
  const under = (said: string[]) => (r.config.exists && said.length ? `\n   ${said.join("\n   ")}` : "");
  if (verbose) line(r.config.exists && !problems.length ? "ok" : "need", settings + under([...problems, ...notes]));
  else {
    // A step names a missing file and each problem; the notes of what routr leaves out are said only here.
    // One check, counted once: shown for its notes, else left to its step or to --verbose.
    if (r.config.exists && notes.length) { if (problems.length) needs++; line("ok", settings + under(notes), true); }
    else line(r.config.exists && !problems.length ? "ok" : "need", settings, false);
  }
  const au = r.auto_update;
  if (r.otel) {
    const t = r.otel;
    line(t.queue_error ? "need" : "ok", `OpenTelemetry export ${t.on ? `on · ${t.endpoint_origin}` : `off: ${t.why_off}`} · headers ${t.headers} · queued ${t.queued_files} · oldest ${t.oldest_age_sec ?? "none"} s · dropped ${t.dropped_total}${t.queue_error ? ` · ${t.queue_error}` : ""}`, false);
    const last = fields(t.last_export);
    if (t.last_export) line(last.ok ? "ok" : "need", `OpenTelemetry last export ${last.at}: ${last.sent} sent, ${last.refused} refused${last.error ? ` · ${last.error}` : ""}`);
    if (Object.keys(t.dropped_by_code).length) line("ok", `OpenTelemetry counts ${JSON.stringify(t.dropped_by_code)}`);
  }
  // The channel is shown on or off: `routr update` by hand follows it too.
  const channel = au.channel === "beta" ? "beta channel (beta and rc releases too; `routr setup --channel stable` leaves it)" : "stable channel";
  line("ok", `automatic updates ${au.on ? `on · ${channel} · last checked ${au.checked_hours_ago == null ? "never" : au.checked_hours_ago + " h ago"}${au.last ? ` · last result: ${fields(au.last).error ?? fields(au.last).note}` : ""}` : `off: ${au.why_off} · ${channel} · \`${au.check_by_hand ?? "routr update --check"}\` looks for a newer release`}`);
  if (r.telemetry) line("ok", r.telemetry.on ? "telemetry on: anonymous outcomes (never text) once a day · `routr share` shows exactly what · `routr telemetry off` stops it"
    : `telemetry off${r.telemetry.why_off?.startsWith("not turned on") ? " (the default)" : `: ${r.telemetry.why_off}`} · \`routr telemetry on\` shares anonymous outcomes that help tune routr (docs/telemetry.md)`);
  if (r.telemetry?.on) {
    const t = r.telemetry, s = t.last_send, ago = s ? `${hoursAgo(s.at)} h ago` : "";
    const rows = (n: number) => `${n} ${n === 1 ? "row" : "rows"}`;
    const said = [s ? (s.ok ? `last sent ${ago} (${rows(s.sent)}${s.refused ? `, ${s.refused} refused` : ""})` : `last send failed ${ago}: ${s.error ?? "unknown error"}`) : "nothing sent yet"];
    if (t.daily_send?.why_not) said.push(t.daily_send.why_not);
    else if (t.daily_send?.running) said.push("a daily run is in progress now");
    else if (t.daily_send?.problem) said.push(t.daily_send.problem);
    if (t.pending && t.pending > 0 && (t.quiet_hours ?? 0) > 48) said.push(`no send for over 48 h, ${rows(t.pending)} pending`);
    else if (t.pending && t.pending > 0 && t.daily_send?.why_not) said.push(`${rows(t.pending)} pending`);
    line(t.needs_attention ? "need" : "ok", `telemetry sends: ${said.join(" · ")}`, false);
  }
  // No all-clear under a `!!` line that has no step of its own (a failed export).
  if (r.next_steps.length) out.push("", paint(1, "Next steps"));
  else if (!needs && !unfinished) out.push("", paint(32, "Everything routr needs is in place.")); // `unfinished`: a repair above it failed
  r.next_steps.forEach((s, i) => out.push(`  ${i + 1}. ${s}`));
  if (hidden) out.push("", `Add \`--verbose\` to list every check (${hidden} more).`);
  return out.join("\n");
}
