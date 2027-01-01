// `routr setup`: does what `routr doctor` says is missing. It writes the config for the harnesses found and (only for
// a person at a terminal) asks which decision model to use and for its key. It leaves Claude Code's statusline alone: Claude's usage is read
// through its own `/usage` (usage.ts), so routr no longer needs Claude's statusline slot. `--no-statusline` is
// still accepted, and does nothing, for scripts written for an older routr.
// A person gets questions; an agent passes `--yes` and the choices it settled with the user as flags. Same code, same file.
import { PAIR, subscriptionDefaults } from "./draft-changes.ts";
import { optionSaid } from "../cli/next.ts";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { COMMANDS } from "../cli/command-table.ts";
import { ACCOUNT_USE, CONFIG_PATH, isSettings, isShare, levelModels, loadConfig, notSettings, readSubscriptions, sameLevelModel, SHARE_MAX, UPDATE_CHANNELS } from "./config.ts";
import { LEVELS } from "../advice/questions.ts";
import { settingSummary } from "../cli/wording.ts";
import { envOff, setTelemetry } from "../observability/telemetry.ts";
import { valueProblem } from "../cli/command-line.ts";
import { idleSteps, inspect, otherSkillVersions, paint, render, skillsIncomplete, skillsMissing, starterConfig } from "./doctor.ts";
import { accountAt, accountName, accountSkillFolder, accountSkillFolders, effortInModel, HARNESSES, modelOffList, newAccountName, reportWhy, signIn, signInWhy } from "../harnesses/harnesses.ts";
import { setKey } from "./key.ts";
import { attended, standalone } from "../platform/processes.ts";
import { configDirOf, realOr, writeJsonAtomic } from "../platform/state-files.ts";
import { updatesOff } from "./update.ts";
import { wire, type Wiring } from "./wiring.ts";
import { hasExtras, installSkill } from "./skill-install.ts";
import { askDecision, decisionLabel, guided } from "./setup-guided.ts";
import { fields } from "../platform/fields.ts";
import { asRead, rebuildChanges, takesSettings } from "./settings-review.ts";
import { decisionTarget, decisionTargets, decisionSettings, PROVIDER_NAMES, PROVIDERS } from "../advice/providers.ts";
import { secretsFor } from "../advice/systemone.ts";
import { CANCEL, createUI } from "../cli/tui.ts";
import { baseVersion, ROUTR_VERSION, unreleased } from "../platform/version.ts";
import { newOtelConsent, otelEndpoint, otelStatus, otelSwitch, prepareOtel, startOtelSender } from "../observability/otel.ts";

type Row = Record<string, unknown>;
type File = Row & { subscriptions: Record<string, Row> };
type Read = ReturnType<typeof readSubscriptions>;
type Addition = { harness: string; short: string; folder: string; dir: string };
type Additions = Record<string, Addition>;
type Account = NonNullable<ReturnType<typeof accountAt>>;
type Options = {
  repair?: boolean;
  inspect?: typeof inspect; question?: import("../cli/tui.ts").Ask; interactive?: boolean; env?: NodeJS.ProcessEnv;
  install?: typeof installSkill; share?: typeof setTelemetry; key?: typeof setKey; hasKey?(provider: import("../advice/providers.ts").Provider): boolean;
  print?(text: string): void; efforts?(name: string, model?: string): Promise<string[] | null> | undefined;
  accountSignIn?(a: Account): ReturnType<typeof signIn>; accountLogin?(a: Account): ReturnType<typeof attended>;
  accountOpen?(a: Account): ReturnType<typeof attended>; ui?(): ReturnType<typeof createUI>; isStandalone?: typeof standalone;
  installer?(name: string): Promise<Pick<import("../teams/leads.ts").Installer, "configure">>;
  otelStart?: typeof startOtelSender; otelHome?: string; writeConfig?: typeof writeJsonAtomic;
};
const message = (e: unknown) => e instanceof Error ? e.message : String(e);
const named = (name: string) => Object.hasOwn(HARNESSES, name) || Boolean(accountName(name));
const NAMES = `one of: ${Object.keys(HARNESSES).join(", ")}, or an extra account's name (<harness>-<name>)`;
const accountFlagTakes = () => `--account takes <harness>-<name>=<folder>, on ${Object.keys(HARNESSES).filter((k) => HARNESSES[k].folder).map((k) => HARNESSES[k].label).join(" or ")} (claude-work=~/.claude-work): a-z, 0-9, - and _, 32 characters at most, and <name> starts with a letter or a digit`;
// `--account claude-work=~/.claude-work`: another account of a harness, signed in from that folder (repeatable).
export function parseAccounts(args: string[]) {
  const out: Additions = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== "--account") continue;
    const at = (args[i + 1] ?? "").indexOf("="), name = (args[i + 1] ?? "").slice(0, Math.max(at, 0)), folder = (args[i + 1] ?? "").slice(at + 1), dir = configDirOf(folder);
    if (at < 1 || !accountName(name)) throw new Error(accountFlagTakes());
    if (!dir) throw new Error(`--account ${name}=…: the folder must be a full path or one under ~/`);
    out[name] = { ...accountName(name)!, folder, dir };
  }
  return out;
}

// `--remove-account claude-work`: take an account out of routr (repeatable).
export function parseRemovals(args: string[]) {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== "--remove-account") continue;
    if (!accountName(args[i + 1])) throw new Error("--remove-account takes an extra account's name, <harness>-<name> (claude-work)");
    if (!out.includes(args[i + 1])) out.push(args[i + 1]);
  }
  return out;
}

// `--model claude=sonnet --model codex=<id>`: repeatable name=id pairs.
export const parseModels = (args: string[]) => parsePairs(args, "--model", (v) => v || null, "<model id>");

// `--hardest grok=strong`: the most demanding work the user sends to a subscription.
// `--reserve claude=0.25` (or 25%): the share routr holds back from workers (wording.ts has the words people see).
// Both decide the ranking, so both are the user's to set: asked at a terminal, or passed as flags, at setup or any time.
export const parseLevel = (a: unknown) => { const t = String(a ?? "").trim().toLowerCase(); return LEVELS.find((l, i) => t === l || t === String(i + 1)) ?? null; };
export const parseShare = (a: unknown) => { const t = String(a ?? "").trim(), n = t.endsWith("%") ? Number(t.slice(0, -1)) / 100 : Number(t); return t && Number.isFinite(n) && n >= 0 && n <= 1 ? Math.round(n * 100) / 100 : null; };
function parsePairs<T>(args: string[], flag: string, parse: (model?: string, effort?: string) => T | null, what: string, maxValues = 1) {
  const out: Record<string, T> = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== flag) continue;
    const [name, ...values] = (args[i + 1] ?? "").split("=");
    const value = values.length <= maxValues ? parse(...values) : null;
    if (!named(name) || value == null) throw new Error(`${flag} takes <subscription>=${what}, with ${NAMES}`);
    out[name] = value;
  }
  return out;
}
export const parseHardest = (args: string[]) => parsePairs(args, "--hardest", parseLevel, "basic|standard|strong");
export const parseUse = (args: string[]) => parsePairs(args, "--use", (v) => v && ACCOUNT_USE.includes(v) ? v : null, ACCOUNT_USE.join("|"));
// `--share claude=3`: a metered account's weight in the launches on the accounts with the same use (shares.ts); `off` removes it.
export const parseLaunchShare = (args: string[]) => parsePairs(args, "--share", (v) => v === "off" ? "off" : /^\d+$/.test(v ?? "") && isShare(Number(v)) ? Number(v) : null, `<1-${SHARE_MAX}>|off`);
// `--effort codex=high`: the everyday effort there, checked against the harness's own levels once it is found.
const effortWord = (v?: string) => v && /^[a-z]+$/i.test(v ?? "") ? v.toLowerCase() : null;
export const parseEffort = (args: string[]) => parsePairs(args, "--effort", effortWord, "<level>");
function parseLevelModel(model?: string, effort?: string): import("./config.ts").Model | "off" | null {
  if (!model || model.startsWith("-")) return null; // launch would read it as a flag, so the settings reader drops it (config.ts)
  const off = /^off$/i.test(model); // as --share reads it: the word, in any case, is never a model id
  if (effort === undefined) return off ? "off" : { model };
  const word = effortWord(effort);
  return !off && word ? { model, effort: word } : null;
}
// `--enable agy` / `--disable agy`: which subscriptions routr may hand work to. Turning one off keeps its settings.
export function parseSwitches(args: string[]) {
  const out: Record<string, boolean> = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== "--enable" && args[i] !== "--disable") continue;
    const name = args[i + 1];
    if (!named(name)) throw new Error(`${args[i]} takes a subscription name: ${NAMES}`);
    out[name] = args[i] === "--enable";
  }
  return out;
}
// `routr setup --show`: the settings as routr reads them, for an agent to see before it changes one. Asks no harness.
export function showSettings(path: string, opts: { env?: NodeJS.ProcessEnv; home?: string; now?: () => number } = {}) {
  const { config, notes } = loadConfig(path);
  return { ok: true, config: path, exists: existsSync(path), ...config, otel: otelStatus(config, opts.env, opts), ...(notes.length ? { notes } : {}) };
}
export const parseReserve = (args: string[]) => parsePairs(args, "--reserve", parseShare, "<0..1, or a percent>");
// `--channel beta|stable`: which releases updates follow. A setting, not an update flag, so the daily update keeps it.
export function parseChannel(args: string[]) {
  const i = args.indexOf("--channel");
  if (i < 0) return undefined;
  if (!UPDATE_CHANNELS.includes(args[i + 1])) throw new Error(`--channel takes ${UPDATE_CHANNELS.join(" or ")}`);
  return args[i + 1];
}
// `--decision typesafe,cloudflare:clef-flash`: the ordered models that may read each brief. A provider
// alone takes its default model; a model must be one routr has measured there (providers.ts).
export function parseDecision(args: string[], warnings: string[] = []) {
  const i = args.indexOf("--decision");
  if (i < 0) return undefined;
  const entries = (args[i + 1] ?? "").split(",").map((part) => {
    const v = part.trim(), at = v.indexOf(":");
    return { provider: at < 0 ? v : v.slice(0, at), model: at < 0 ? null : v.slice(at + 1) || null };
  });
  const result = decisionSettings(entries), bad = result.problems.find((p) => p.code !== "duplicate");
  if (bad) throw new Error(`--decision takes <provider>[:<model>],... in order, with one of: ${PROVIDER_NAMES.join(", ")}. ${bad.why}`);
  warnings.push(...result.warnings);
  return decisionTargets({ decision: result.decision }, {}, { localLast: false }).map(({ provider, model }) => ({ provider, model }));
}
// What setup says after the channel changed. It runs no update and asks GitHub nothing, so it names no version.
// Nothing moves a pre-release back to stable by itself (update.ts): a person leaving beta on one is told so.
// With automatic updates off, only `routr update` moves it, and the note says why they are off: `off` is updatesOff's
// answer (update.ts, the one doctor shows too), null when they are on. Reading only the config said "the daily update
// does it" under ROUTR_NO_UPDATE and from a source checkout, where no daily update runs.
export function channelNote(channel: string, running = ROUTR_VERSION, isStandalone = standalone(), off: string | null = null) {
  // A build no release made is replaced by none, so no command moves it: the note promises no update.
  if (unreleased(running)) return `update channel: ${channel}. This routr is ${isStandalone ? "a development build" : "a source checkout"}, which no release replaces`;
  const auto = !off, later = auto ? "; otherwise the daily update does it" : ` (automatic updates are off: ${off})`;
  if (channel === "beta") return `update channel: beta. \`routr update\` installs the newest beta, rc or stable release now${later}`;
  const pre = isStandalone && running.includes("-");
  return `update channel: stable. ${pre ? `You stay on ${running} until a stable release is newer; \`routr update --force\` installs the newest stable now${auto ? "" : later}` : `\`routr update\` installs the newest stable release now${later}`}`;
}

// What setup answers over `subscriptions`, or a harness's entry in it, that is not an object (text, a number, a list,
// null): one the settings reader leaves out (config.ts), and that setup's write, which sets keys on it, cannot take. `read`
// is a reading of the file's subscriptions; null when all of it holds settings.
const notSettingsRefusal = (read: Read, path: string) => { const [key] = notSettings(read); return key ? { ok: false, error: `${key} in ${path} is not written as settings ({ … }), so routr setup changes nothing: correct or delete it in the file first, or rebuild the file with --force` } : null; };
// A new account's own name starts with a letter or a digit. One the file already has under another keeps its flag, to
// point it at another folder: asked of the file as written, since one the settings reader leaves out (a folder it
// cannot take) is there to be repaired. Checked at both reads, as an entry that holds no settings is.
const unnamedRefusal = (adds: Additions, { subscriptions }: Pick<Read, "subscriptions">) => (Object.entries(adds).some(([n, a]) => !newAccountName(n) && !Object.hasOwn(fields(fields(subscriptions[a.harness]).accounts), a.short)) ? { ok: false, error: accountFlagTakes() } : null);
// Why a settings file takes no settings as it is written, or null: one there is none of, or that holds an object, does.
const unsettledAt = (path: string) => { if (!existsSync(path)) return null; try { return isSettings(JSON.parse(readFileSync(path, "utf8"))) ? null : "holds no settings object"; } catch { return "is not valid JSON"; } };
const unsettledRefusal = (path: string, why: string | null) => (why ? { ok: false, error: `${path} ${why}. Fix it in the file: --force keeps nothing from a file like this. To rewrite it anyway: routr setup --force` } : null);
const subscriptionsAt = (path: string) => { try { return readSubscriptions(JSON.parse(readFileSync(path, "utf8"))?.subscriptions); } catch { return readSubscriptions(undefined); } };

// The steps of a write that take no answer and no flag, run on the settings about to be written: keys that no longer
// do anything are taken out, and a key read under a harness's former id (config's readSubscriptions) is said as renamed,
// or as removed where the current key is used or the rebuild writes no entry for it. Every write runs them once: a
// rebuild while it builds its baseline, so its review shows them, any other run on the file as it stands. Returns what
// is said of each.
function tidy(config: File, renamed: Read["renamed"]) {
  const legacy = [], keys = [];
  for (const [n, sub] of Object.entries(config.subscriptions ?? {})) for (const key of ["metered_rank", "assumed_headroom"]) if (sub?.[key] !== undefined) {
    delete sub[key]; keys.push([n, key]); legacy.push(`${n}.${key} removed (no longer used)${key === "metered_rank" && Object.hasOwn(HARNESSES, n) ? `; this seat now takes everyday work unless --use ${n}=fallback is set` : ""}`);
  }
  return { legacy, keys, renamed: renamed.map(({ name, id, collision }) => !config.subscriptions?.[id] ? `subscriptions.${name} removed (--force rebuilt the file, and ${HARNESSES[id]?.label ?? id} was not found)`
    : collision ? `subscriptions.${name} removed (subscriptions.${id} is used)` : `subscriptions.${name} renamed to subscriptions.${id}`) };
}

// The rebuild baseline: what setup writes from scratch when nothing is answered and no flag is given. `old` is the
// file as it was (null when there is none, or it does not parse), `current` its subscriptions under their current
// names and `renamed` what moved there, `found` the harnesses this run can set up. It is the suggestions for each
// harness found, keeping the person's own choices: telemetry, automatic updates and their channel, the decision model,
// the OpenTelemetry export, a sure_at they set (but 0.8, an older setup's default), and per subscription kept whether it
// is off, its use, billing, launch share, models by work level and extra accounts. An entry with accounts under a harness
// not found stays as it was, but for keys that no longer do anything. A first run starts from it, and `--force`
// rewrites the file from it; a guided forced run is given it as the settings its questions and review start from, so
// what the screen shows is what is written. The one place that says what a rebuild keeps. Returns the settings, and
// what `tidy` said of them.
function rebuildBaseline(old: Row | null, current: Row, renamed: Read["renamed"], found: string[]) {
  const config: File = { ...starterConfig(found), ...(typeof old?.telemetry === "boolean" ? { telemetry: old.telemetry } : {}), ...(typeof old?.auto_update === "boolean" ? { auto_update: old.auto_update } : {}),
    ...(typeof old?.update_channel === "string" && UPDATE_CHANNELS.includes(old.update_channel) ? { update_channel: old.update_channel } : {}), ...(old?.decision ? { decision: old.decision } : {}), ...(old?.otel ? { otel: old.otel } : {}),
    // A sure_at the person set is theirs; 0.8 was Jev's, written by an older setup, and now follows the model.
    ...(typeof old?.sure_at === "number" && old.sure_at !== 0.8 ? { sure_at: old.sure_at } : {}) };
  for (const [n, s] of Object.entries(current ?? {})) if (config.subscriptions[n] && isSettings(s)) {
    if (s?.enabled === false) config.subscriptions[n].enabled = false;
    // A rebuild must not silently change where the person permits routine spending.
    for (const k of ["use", "billing", "share", "by_level", "accounts"]) if (s?.[k] !== undefined) config.subscriptions[n][k] = s[k];
  }
  // Nor drop the extra accounts written under a harness this rebuild did not find: its entry stays as it was.
  for (const [n, s] of Object.entries(current ?? {})) if (!config.subscriptions[n] && isSettings(s) && s.accounts != null) config.subscriptions[n] = s;
  const settings = structuredClone(config); // the write changes it in place: nothing of the old file's is shared with it
  return { config: settings, ...tidy(settings, renamed) };
}

// What the review's list is given to say in a forced run with flags, so each thing is said once: the file as it was
// (`rebuild`), less what such a run says in a line it has in any run. Those are a sure_at of 0.8, a key `tidy` took
// out of an entry the rebuild kept, and an entry under a former name that the rebuild writes no entry for.
function saidInList(rebuild: { file: Row & { subscriptions: Row }; said: string[] }, baseline: ReturnType<typeof rebuildBaseline>, renamed: Read["renamed"]) {
  const gone = renamed.filter((was) => !was.collision && !baseline.config.subscriptions?.[was.id]).map((was) => was.id);
  const less = (n: string, entry: unknown) => (entry && typeof entry === "object" && !Array.isArray(entry) ? Object.fromEntries(Object.entries(entry).filter(([k]) => !baseline.keys.some(([name, key]) => name === n && key === k))) : entry);
  const subscriptions = Object.fromEntries(Object.entries(rebuild.file.subscriptions ?? {}).filter(([n]) => !gone.includes(n)).map(([n, entry]) => [n, less(n, entry)]));
  return { file: { ...Object.fromEntries(Object.entries(rebuild.file).filter(([k, v]) => !(k === "sure_at" && v === 0.8))), subscriptions }, said: rebuild.said.filter((line) => !baseline.renamed.includes(line)) };
}

// `deps` are seams so a test can drive a whole run, questions and all, without a terminal, the machine's harnesses, the
// network, or the user's own files: what is installed (`inspect`), the person's answers (`question`, read line by line
// in the tui's accessible mode, or `ui`, a ready-made tui), each harness's effort levels (`efforts`), and each step that
// writes outside the config (the skill, the telemetry state, the key), and whether a provider's key is saved (`hasKey`).
export async function setup(args: string[], { repair: fix = false, installer, inspect: look = inspect, question, interactive: tty = Boolean(process.stdin.isTTY), env = process.env,
  install = installSkill, share: shareOn = setTelemetry, key = setKey, hasKey = (provider) => { try { secretsFor(provider, { env }); return true; } catch { return false; } }, print = console.log, efforts: levelsOf = (n, model) => HARNESSES[n].efforts?.(model), accountSignIn = (a) => signIn(a, { fresh: true }),
  // The harness's own sign-in, and the harness itself, in the person's terminal: for an account they add in guided setup.
  // The folder is made first: Codex refuses to sign in to one that does not exist (measured 2026-11-12, codex-cli 0.167.0).
  accountLogin = (a) => { try { mkdirSync(a.dir, { recursive: true }); } catch {} return attended(HARNESSES[a.kind].executable, HARNESSES[a.kind].auth.login!, { account: a.env }); }, accountOpen = (a) => attended(HARNESSES[a.kind].executable, HARNESSES[a.kind].permissions, { account: a.env }), ui: makeUI, isStandalone = standalone, otelStart = startOtelSender, otelHome, writeConfig = writeJsonAtomic }: Options = {}) {
  const problem = valueProblem(args, COMMANDS.setup.flags);
  if (problem) return { ok: false, error: problem };
  const values = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    if (fix && (args[i] === "--fix" || args[i] === "--verbose")) continue;
    const option = COMMANDS.setup.flags.find((f) => f.name === args[i]);
    if (!option) return { ok: false, error: `Unknown setup flag or argument: ${optionSaid(args[i])}. See routr setup --help; account use is --use <name>=first, normal or fallback` };
    if ("arg" in option && option.arg) values.set(option.name, args[++i]!);
  }
  const configPath = values.get("--config"), path = configPath ?? CONFIG_PATH();
  // `doctor --fix` is a repair someone asked for by name: it asks nothing, in a terminal too. It opened the guided
  // screen there, and leaving that screen with Escape repaired nothing.
  const verbose = args.includes("--verbose"), interactive = tty && !args.includes("--yes") && !fix;
  const say = (s: string) => { if (!args.includes("--json")) print(s); };
  const did: string[] = [], skipped: string[] = [];
  const repairQueue = (config: unknown) => {
    if (!otelSwitch(config, {}).on) return;
    const problem = otelStatus(config, {}, { home: otelHome }).queue_error;
    if (prepareOtel({ home: otelHome })) { if (problem) did.push("repaired OpenTelemetry queue folders"); }
    else if (problem) skipped.push(problem);
  };
  let otelEndpointValue;
  const otelOff = args.includes("--otel-off"), otelSet = args.includes("--otel-endpoint");
  if (otelOff && otelSet) return { ok: false, error: "choose --otel-endpoint or --otel-off, not both" };
  if (otelSet) try { otelEndpointValue = otelEndpoint(values.get("--otel-endpoint")); } catch (e) { return { ok: false, error: message(e) }; }
  let models, byLevel, hardest, reserves, efforts, switches, uses, launchShares, channel, decision, adds, removes;
  try {
    adds = parseAccounts(args); removes = parseRemovals(args); models = parseModels(args);
    byLevel = Object.fromEntries(LEVELS.map((level) => [level, parsePairs(args, `--${level}`, parseLevelModel, "<model>[=<effort>]|off", 2)]));
    hardest = parseHardest(args); reserves = parseReserve(args); efforts = parseEffort(args); switches = parseSwitches(args); uses = parseUse(args); launchShares = parseLaunchShare(args); channel = parseChannel(args); decision = parseDecision(args, skipped);
  } catch (e) { return { ok: false, error: message(e) }; }
  const perLevelFlags = LEVELS.map((level) => [`--${level}`, byLevel[level]] as const);
  const accountFlags: (readonly [string, Row])[] = [["--model", models], ["--effort", efforts], ...perLevelFlags, ["--hardest", hardest], ["--reserve", reserves], ["--use", uses], ["--share", launchShares], ["--enable/--disable", switches]];
  // Whether any setting flag was given, read once here, before a guided run adds its choices to the same maps.
  const flagged = removes.length > 0 || Object.keys(adds).length > 0 || accountFlags.some(([, set]) => Object.keys(set).length) || channel !== undefined || decision !== undefined || otelSet || otelOff;
  // --show only reads: with a change flag beside it, an agent could take the settings printed for the change made.
  if (args.includes("--show")) return flagged || args.includes("--force")
    ? { ok: false, error: "--show only reads your settings: run the change without it, then --show again to see it" } : showSettings(path, { home: otelHome, env });

  // A harness's entry written as anything but an object holds no settings and takes none. A save over text or a
  // number stopped with an error, and one over a list said it set what the file did not keep. Refused here, before
  // anything is inspected, asked or written, and again at the read the write is made from (below): the file may have
  // changed while the harnesses were asked. A rebuild writes every entry anew, so --force goes on.
  { const read = subscriptionsAt(path), refused = (!args.includes("--force") && (unsettledRefusal(path, unsettledAt(path)) ?? notSettingsRefusal(read, path))) || unnamedRefusal(adds, read); if (refused) return refused; }

  const guidedRun = interactive && !flagged;
  // Scripted answers (a test, or a caller with its own line reader) drive the tui's accessible mode: numbered questions.
  const ui = !guidedRun ? null : makeUI ? makeUI() : question ? createUI({ ask: question, accessible: true, output: { write: (t) => print(t.replace(/\n$/, "")) } }) : createUI();
  let r: Awaited<ReturnType<typeof inspect>>;
  if (ui) {
    ui.intro("routr setup");
    const spin = ui.spinner("Checking your harnesses, their sign-in, and your decision model");
    r = await look({ setup: true, configPath: path, quiet: true });
    const ready = Object.keys(r.harnesses).filter((n) => r.harnesses[n].installed && r.harnesses[n].signed_in);
    ready.push(...Object.keys(r.accounts ?? {}).filter((n) => r.accounts?.[n]?.signed_in));
    spin.stop(`${ready.length} signed in (${ready.join(", ") || "none"}) · decision model ${r.decision.some((k) => k.works) ? "answers" : "not answering yet"}`);
    // One that is on and gets no work is said first thing, in doctor's words: a harness signs a person out on its own.
    const idle = idleSteps(r);
    if (idle.length) ui.note("Needs you", idle);
  } else {
    say("Looking at what is installed…");
    // A repair looks as doctor does, registrations included, before and after: what it says it fixed is the
    // difference between the two looks, and what is left is doctor's own answer afterwards.
    // Doctor's look takes a settings path only when one was given: a path means `--config` to it, and with
    // one it checks no registration.
    r = await look({ setup: !fix, configPath: fix ? configPath : path, quiet: args.includes("--json"), verbose: verbose || !fix });
  }
  // Only a harness that is installed AND signed in, or has an extra account that is (takesSettings), can be set up:
  // one signed out gets no work until the user signs in.
  const found = Object.keys(r.harnesses).filter((n) => takesSettings(r, n));
  // An extra account: one this run adds must be on an installed harness and signed in from its folder, as a harness
  // must be; routr says what to run and never signs in. A setting named for one is for an account the config has, or
  // one added now. From here on a flag's name is checked as its harness (`of`).
  const isAccount = (n: string) => !Object.hasOwn(HARNESSES, n), of = (n: string) => (isAccount(n) ? accountName(n)!.harness : n);
  // Why an account cannot be added, or null: the same check for a flag and for the guided flow (`again`: what to do
  // once the folder is signed in).
  // `pending`: accounts the guided flow has accepted in this run, not yet written: a later one may not take their folder.
  const ranFor = new Set(); // the folders a harness's sign-in was run for in this run, each said once however it is spelled
  const pending: Additions = {}, released = new Set(); // `released`: accounts being removed in this run, whose folder is free again
  // `{ why }`, with `signedOut: true` when the only thing wrong is that the folder is not signed in.
  const cannotAdd = async (n: string, a: Addition, again: string) => {
    if (!r.harnesses[a.harness]?.installed) return { why: reportWhy(r, a.harness) };
    // One folder is one account: the config loader would leave a second name on it out, so it is refused here.
    const same = [...Object.entries(loadConfig(path).config.subscriptions).flatMap(([x, v]) => v?.harness === a.harness && v.config_dir ? [[x, v.config_dir] as const] : []), ...Object.entries({ ...adds, ...pending }).filter(([, x]) => x.harness === a.harness).map(([x, v]) => [x, v.dir])]
      .find(([x, dir]) => x !== n && !released.has(x) && !removes.includes(x) && realOr(dir) === realOr(a.dir));
    if (same) return { why: `its folder is ${same[0]}'s too, and one folder is one account` };
    const account = accountAt(n, a.harness, a.dir), { state } = await accountSignIn(account);
    return state === "yes" ? null : { why: `${signInWhy(account, state)}, then ${again}`, signedOut: state === "no" };
  };
  for (const [n, a] of Object.entries(adds)) { const why = await cannotAdd(n, a, `routr setup --account ${n}=${a.folder} again`); if (why) return { ok: false, error: `--account ${n}=…: ${why.why}` }; }
  for (const n of removes) {
    if (Object.hasOwn(adds, n)) return { ok: false, error: `--remove-account ${n}: it is added by --account in the same run` };
    if (r.accounts?.[n] === undefined) return { ok: false, error: `--remove-account ${n}: ${n} is not an account in your config` };
    const flag = accountFlags.find(([, set]) => Object.hasOwn(set, n));
    if (flag) return { ok: false, error: `--remove-account ${n}: ${flag[0]} ${n} is given in the same run, and a removed account has no settings` };
  }
  const known = (n: string) => !isAccount(n) || Object.hasOwn(adds, n) || r.accounts?.[n] !== undefined;
  for (const [flagName, set] of accountFlags)
    for (const n of Object.keys(set)) if (!known(n)) return { ok: false, error: `${flagName} ${n}: ${n} is not an account in your config; add it first: routr setup --account ${n}=<folder>` };
  // One check for a model and an effort, whichever flag names them: the everyday pair or a level's.
  const choiceProblem = async (n: string, flag: string, { model, effort }: { model?: string; effort?: string }, checkModel = true) => {
    const h = of(n), harness = HARNESSES[h], extra = isAccount(n), available = found.includes(h);
    const perLevel = flag !== "--model" && flag !== "--effort";
    const prefix = `${flag} ${n}=`;
    const list = r.harnesses[h]?.models;
    if (checkModel && model !== undefined) {
      if (!extra && !available) return `${prefix}…: ${reportWhy(r, h)}`;
      if (modelOffList(h, list ?? null, model)) return `${prefix}${model}: not in the harness's current list (${list!.join(", ")})`;
    }
    if (effort === undefined) return null;
    if (!harness.effort) return `${prefix}…: ${harness.noEffort}`;
    if (!extra && !available && !r.config.subscriptions.includes(n)) return `${prefix}…: ${n} is not configured and ${reportWhy(r, h)}`;
    const ending = effortInModel(h, model);
    if (ending) return `${prefix}…: ${model} already ends in an effort (${ending}); ${perLevel ? "leave the effort off" : "leave --effort off"}, or choose the id without the ending`;
    const levels = extra || available ? await levelsOf(h, model) : null;
    if (levels?.length && !levels.includes(effort)) return `${prefix}${perLevel ? `${model}=` : ""}${effort}: ${harness.label} takes ${levels.join(", ")}${model ? ` for ${model}` : ""}`;
    return null;
  };
  for (const [n, id] of Object.entries(models)) {
    const error = await choiceProblem(n, "--model", { model: id });
    if (error) return { ok: false, error };
  }
  for (const [flag, set] of perLevelFlags) for (const [n, entry] of Object.entries(set)) {
    // Taking an entry out asks nothing of the harness: it works signed out, or with the harness gone.
    const error = entry === "off" ? null : await choiceProblem(n, flag, entry);
    if (error) return { ok: false, error };
  }
  // A level's `off` is a setting of the subscription like these: it asks nothing of the harness, but of a name that is set up.
  const levelsOff = perLevelFlags.map(([flagName, set]) => [flagName, Object.fromEntries(Object.entries(set).filter(([, entry]) => entry === "off"))]);
  for (const [flagName, set] of [["--hardest", hardest], ["--reserve", reserves], ["--use", uses], ["--share", launchShares], ...levelsOff])
    for (const n of Object.keys(set)) if (!isAccount(n) && !found.includes(n) && !r.config.subscriptions.includes(n)) return { ok: false, error: `${flagName} ${n}=…: ${n} is not configured and ${reportWhy(r, n)}` };
  for (const [n, on] of Object.entries(switches)) {
    // An extra account is turned on only once it is signed in, as a harness is; one added now was just checked.
    if (isAccount(n)) { if (on && r.accounts?.[n]?.signed_in === false) return { ok: false, error: `--enable ${n}: ${r.accounts[n].sign_in}` }; continue; }
    // Set up, it keeps its settings on or off; one turned off is turned on again only once it is signed in.
    if (r.config.subscriptions.includes(n) && (!on || found.includes(n) || !r.config.off?.includes(n))) continue;
    // A harness found now is added in this run, so it can be added turned off ("set up, but keep agy off").
    if (!on && !found.includes(n)) return { ok: false, error: `--disable ${n}: ${n} is not set up in routr, so there is nothing to turn off` };
    if (!found.includes(n)) return { ok: false, error: `--enable ${n}: ${reportWhy(r, n)}` };
  }
  // An effort must be one the harness takes for the model it will run: the one given now, or the one already set.
  // A file written since the inspection said there was none (another setup, the person) is not this run's to replace:
  // a first run writes over it with no backup, whatever it holds.
  if (!r.config.exists && existsSync(path)) return { ok: false, error: `${path} was written while routr setup was looking at this machine, so it changes nothing: run it again` };
  let old: Row | null = null, unreadable = false;
  try { const raw: unknown = JSON.parse(readFileSync(path, "utf8")); old = isSettings(raw) ? raw : null; } catch { unreadable = true; }
  const read = readSubscriptions(old?.subscriptions), { subscriptions: current, renamed } = read;
  { const refused = (!args.includes("--force") && notSettingsRefusal(read, path)) || unnamedRefusal(adds, { subscriptions: current }); if (refused) return refused; }
  for (const [n, a] of Object.entries(adds)) { const list = fields(current[a.harness]).accounts; if (list != null && (typeof list !== "object" || Array.isArray(list))) return { ok: false, error: `--account ${n}=…: subscriptions.${a.harness}.accounts in ${path} is not written as <name>: <folder> entries, so no account can be added under it: correct or delete it in the file first` }; }
  for (const [n, level] of Object.entries(efforts)) {
    const base = fields(current[of(n)]), own = isAccount(n) ? fields(fields(base.accounts)[accountName(n)!.short]) : base;
    // An extra account's null is an explicit choice. Only an absent model takes the harness's.
    const model = models[n] ?? (own?.default_model === undefined ? models[of(n)] ?? base.default_model : own.default_model);
    const error = await choiceProblem(n, "--effort", { model: typeof model === "string" ? model : undefined, effort: level }, false);
    if (error) return { ok: false, error };
  }
  // The skills agents read (routr, and routr-orchestrate): one missing or incomplete, or left behind by an older routr.
  // Writing them again is always safe, and it is done whatever the person chose, since it is not a setting. From a
  // source checkout (0.0.0-dev) a release's skill never matches, and rewriting it would fight the installed binary: a
  // release's skills already there are left alone, and the person is told what to run instead.
  // A harness row's note says a state in routr's words (`needs_you`): a repair's short answer leaves these out
  // and says what changed and what could not be put right instead.
  const rowNotes = new Set<string>(), unfixed: string[] = [];
  let wired: Wiring[] = [];
  const wiringStep = async (draft: File | null) => {
    const base = baseVersion(ROUTR_VERSION);
    // An account added in this run has no link in its folder yet: the same step makes it.
    const gaps = [...skillsMissing(r).map((n) => `${n} is missing`), ...skillsIncomplete(r).map((k) => `${k.where} lacks ${k.missing.join(", ")}`), ...Object.keys(adds).map((n) => `${n}'s folder has no routr skills yet`)];
    const release = !isStandalone() && otherSkillVersions(r).length > 0;
    if (release && gaps.length) {
      skipped.push(`routr's skills need repair (${gaps.join("; ")}), but this routr runs from a source checkout and the installed skills come from a release: run the installed routr's \`routr skill install\` (usually ~/.local/bin/routr skill install)`);
    }
    // Only what was installed is said; a step that failed makes the whole run unsuccessful (`failure` below).
    // Each extra account's skills folder is a place like a harness's own: those in the config, and those added now.
    // One being removed in this run is no place of routr's any more: nothing is written in its folder.
    const places = [...accountSkillFolders(loadConfig(path).config).filter((x) => !removes.includes(x.label)), ...Object.entries(adds).flatMap(([n, a]) => accountSkillFolder(n, a.harness, a.dir))];
    const out = await wire(draft ?? loadConfig(path).config, { args, full: !flagged || !r.config.exists,
      binary: isStandalone() ? process.execPath : "", found: r.harnesses, installer,
      install: release || !isStandalone() && !gaps.length ? null : install,
      accounts: places.filter((x, i) => places.findIndex((y) => y.path === x.path) === i) });
    const failed = out.failed ?? [];
    if (!failed.length && out.installed?.some(x => !x.how.startsWith("unchanged"))) did.push(`installed the routr skills ${base} for your agents`);
    else if (failed.length && out.installed?.some(x => !x.how.startsWith("unchanged"))) did.push(`installed the routr skills ${base} at ${out.installed.filter(x => !x.how.startsWith("unchanged")).map((x) => x.where).join(", ")}`);
    skillFailures.push(...failed.map((f) => `${f.where}: ${f.error}`));
    for (const k of out?.kept ?? []) skipped.push(`${k.where}: ${k.why}`);
    wired = out.wiring;
    for (const row of out.wiring) {
      if (!r.harnesses[row.harness]?.installed || !row.why && !row.checked.includes("hooks")) continue;
      const trust = row.hook_trust === "allowed" ? "hooks allowed" :
        row.hook_trust === "unknown" ? "routr cannot tell whether Codex allows its hooks" :
        row.hook_trust === "turned_off" ? "a routr hook is turned off in Codex" : "";
      const note = [HARNESSES[row.harness].label, row.state, trust, row.why, row.next].filter(Boolean).join(" · ");
      (row.state === "wired" ? did : skipped).push(note);
      rowNotes.add(note);
    }
    return out.wiring;
  };
  const skillFailures: string[] = [];
  const failure = () => (skillFailures.length ? { ok: false, error: `routr's skills were not fully installed (${skillFailures.join("; ")}): fix that, then run routr skill install`, failed: skillFailures } : {});
  // A person at a terminal gets the guided flow; flags and --yes (an agent) never ask anything.
  // A file that holds no settings object takes none: a save over a list said it wrote settings the file did not keep.
  const unsettled = unreadable ? "is not valid JSON" : isSettings(old) ? null : "holds no settings object";
  let config: File | null = null;
  if (r.config.exists && !args.includes("--force")) {
    if (unsettled) return unsettledRefusal(path, unsettled);
    // Only objects can be edited. The write below retains other entries under unrecognised names.
    const subscriptions = Object.fromEntries(Object.entries(current).flatMap(([name, row]) => isSettings(row) ? [[name, row] as const] : []));
    config = { ...old, subscriptions };
  }
  // With no file kept as it is (a first run, or --force), the write starts from the rebuild baseline. A guided
  // `--force` over an existing file is a rebuild: its screen starts from that baseline, and is given the file as it was
  // (its subscriptions under their current names), to say what the rebuild itself changes.
  const baseline = config ? null : rebuildBaseline(old, current, renamed, found);
  const rebuild = args.includes("--force") && r.config.exists ? { file: { ...(unsettled ? {} : old), subscriptions: current },
    said: [...(unsettled ? [`${path} ${unsettled}: the rebuild writes it anew`] : []), ...(read.held ? [] : ["subscriptions was not written as settings ({ … }): the rebuild writes it anew"]), ...baseline!.renamed] } : null;
  // Installed but not signed in, and not in the file this run writes (--force keeps only what the rebuild keeps): said
  // in every kind of run (--json too), so an agent can tell the person.
  const leftOut = (kept: string[]) => Object.keys(r.harnesses).filter((n) => r.harnesses[n].installed && !found.includes(n) && !kept.includes(n))
    .map((n) => `${HARNESSES[n]?.label ?? n} left out: ${r.harnesses[n].sign_in}, then routr setup again`);
  const telemetryAsked = old != null && Object.hasOwn(old, "telemetry");
  // A forced run with flags has no review, so it says what the rebuild itself changes where it says what it did, in
  // the review's words, then what its flags changed. It said the keys renamed or removed and which harnesses it wrote:
  // nothing of an entry dropped, of a setting put back to the suggestion, or of what a flag given with --force changed.
  const forcedRun = Boolean(rebuild) && !guidedRun;
  const forced = forcedRun && rebuild && baseline ? rebuildChanges(saidInList(rebuild, baseline, renamed), baseline!.config, r) : [];
  let choices = null;
  // A provider's key, typed by the person (never passed by an agent), when the provider chosen has none yet; for a local
  // one, whether it is ready. Once per provider in a run: a model changed on the same provider asks nothing again.
  const handled = new Set();
  // Stopping before the review writes no settings; a key typed on the way was saved when it was typed, and is said.
  const stopped = () => { const kept = did.filter((d) => d.startsWith("saved the") || d.startsWith("ran ")); const said = `setup stopped: your settings were not changed${kept.length ? ` (${kept.join("; ")})` : ", and nothing was written"}`;
    ui!.cancel(said[0].toUpperCase() + said.slice(1) + "."); ui!.close(); return { ok: false, cancelled: true, error: said, did, skipped }; };
  const keyFor = async ({ provider, model }: NonNullable<ReturnType<typeof parseDecision>>[number]) => {
    const P = PROVIDERS[provider];
    const once = P.local ? `${provider}:${model}` : provider; // a key per provider; a local model's readiness per model
    if (handled.has(once)) return;
    handled.add(once);
    if (P.local) { const not = await P.ready!(model, env); ui!.note(P.label, [not ? `Runs on this machine: no key. ${not}` : `${model} is pulled and Ollama is running: nothing more to do.`]); return; }
    // The provider doctor just tried and found failing is asked again even with a key saved (one revoked, or mistyped).
    if (!r.decision.some((k) => k.provider === provider && !k.works) && hasKey(provider)) return;
    ui!.note(`${P.label} key`, [`routr asks the decision model about each piece of work: it needs your ${P.label} key.`, typeof P.get === "function" ? P.get(model) : P.get]);
    const k = await key({ provider });
    (k.ok ? did : skipped).push(k.ok ? `saved the ${P.label} key to ${k.file}${"works" in k && k.works ? " and it works" : `: ${k.error}`}` : `${P.label} key not saved: ${k.error}. Run \`routr key set ${provider}\` when you have it`);
  };
  if (ui && !flagged) {
    // The decision model first, and its key: nothing routr advises works without one.
    if (!r.decision.some((k) => k.works)) {
      ui.note("Decision model", ["routr asks a small decision model about each piece of work. TypeSafe's Jev needs a TypeSafe key;", "Cloudflare's Clef runs on your Cloudflare account, or free on this machine through Ollama; OpenAI's GPT-6 Luna needs an OpenAI key."]);
      // It starts from the saved list in its saved order, through the shared settings check, as the menu's question
      // does and as the review compares it: an entry routr cannot use is never offered as the saved choice, nor read
      // as another provider's, and Enter on both questions changes nothing.
      const d = await askDecision(ui, decisionTargets({ decision: decisionSettings((config ? loadConfig(path).config : rebuild ? baseline!.config : null)?.decision).decision }, {}, { localLast: false }));
      if (d === CANCEL) { return stopped(); }
      if (Array.isArray(d)) { decision = d; for (const entry of d) await keyFor(entry); }
    }
    choices = await guided({ ui, r, config: rebuild ? baseline!.config : config, rebuild, efforts: levelsOf, telemetry: !telemetryAsked && !envOff(env), decided: decision ?? null,
      accounts: {
        check: async (n, folder) => cannotAdd(n, { ...accountName(n)!, folder, dir: configDirOf(folder)! }, "add it again"),
        keep: (n, folder) => { pending[n] = { ...accountName(n)!, folder, dir: configDirOf(folder)! }; released.delete(n); },
        drop: (n) => { delete pending[n]; released.add(n); },
        // What the harness did is done whatever becomes of the settings: said, however the run ends.
        // Once for a folder, and only when the harness did start.
        signIn: async (n, folder) => {
          const h = accountName(n)!.harness, dir = configDirOf(folder)!, code = await accountLogin(accountAt(n, h, dir)), key = `${h} ${realOr(dir)}`;
          if (code !== null && !ranFor.has(key)) { ranFor.add(key); did.push(`ran ${HARNESSES[h].label}'s sign-in for ${folder}: that folder and what it signed in stay`); }
          return code;
        },
        open: async (n, folder) => accountOpen(accountAt(n, accountName(n)!.harness, configDirOf(folder)!)),
      } });
    if (choices === CANCEL) { return stopped(); }
    if (!choices.write) {
      repairQueue(config);
      const wiring = await wiringStep(config);
      if (did.length) ui.note("Done", did); // a sign-in run from the screen is said here too, with no setting changed
      if (skipped.length) ui.note("Notes", skipped, { dim: true });
      if (skillFailures.length) ui.note("Failed", skillFailures);
      ui.outro("Your settings did not change."); ui.close();
      return { ok: true, wiring, did, skipped: [...skipped, ...leftOut(baseline ? Object.keys(baseline!.config.subscriptions) : r.config.subscriptions), did.length ? "settings unchanged" : "nothing changed"], config: path, next_steps: r.next_steps, ...failure() };
    }
    for (const [n, folder] of Object.entries(choices.accounts ?? {})) adds[n] = { ...accountName(n)!, folder, dir: configDirOf(folder)! };
    for (const n of choices.removeAccounts ?? []) if (!removes.includes(n)) removes.push(n);
    Object.assign(models, choices.models); Object.assign(efforts, choices.efforts); Object.assign(hardest, choices.hardest);
    for (const level of LEVELS) Object.assign(byLevel[level], choices.byLevel[level]);
    Object.assign(reserves, choices.reserves); Object.assign(switches, choices.switches);
    Object.assign(uses, choices.uses);
    Object.assign(launchShares, choices.shares);
    if (choices.channel) channel = choices.channel;
    if (choices.otelEndpoint !== undefined) otelEndpointValue = choices.otelEndpoint;
    // The decision list as the screen ends with it: one chosen first and taken back there is not written.
    decision = choices.decision; for (const entry of decision ?? []) await keyFor(entry);
  }

  // 1. The config. An existing file is kept; harnesses found since then are added (turned off when the person left
  // them unticked), and each choice or flag is applied; nothing else is touched.
  const { fresh, settings } = subscriptionDefaults(found, config?.subscriptions ?? {}, HARNESSES, hardest, reserves);
  // A first run and --force write the rebuild baseline, with every choice and flag applied on top of it below.
  const changed: string[] = [];
  if (!config) {
    config = baseline!.config;
    if (old?.sure_at === 0.8) did.push(`dropped sure_at 0.8, an older setup's default: it now follows the decision model (if you chose 0.8 yourself, put "sure_at": 0.8 back in ${path})`);
  }
  else for (const n of fresh) config.subscriptions = { ...config.subscriptions, [n]: starterConfig([n], models).subscriptions[n] };
  // Then every choice onto its subscription, new or old; what changed on an old one is said.
  const otelChanged = otelOff || otelEndpointValue !== undefined;
  if (otelChanged) {
    if (otelOff) delete config.otel;
    else config.otel = { endpoint: otelEndpointValue, consent: newOtelConsent() };
    changed.push(`OpenTelemetry export ${otelOff ? "off" : "on"}`);
  }
  // The accounts this run adds, under their harness's entry: a new one as its folder, one already there pointed at the
  // folder given, its own settings kept. An entry written as anything but a folder or an object holds neither, and is
  // replaced by the folder. A harness with no entry yet (signed out on its own) gets the suggested one.
  for (const [n, a] of Object.entries(adds)) {
    // Said in a forced run with flags, which has just said the rebuild writes no entry for that harness.
    if (!config.subscriptions[a.harness]) { config.subscriptions[a.harness] = starterConfig([a.harness], models).subscriptions[a.harness]; if (forcedRun) changed.push(`${a.harness} written with the suggested settings, for ${n}`); }
    const list = fields(config.subscriptions[a.harness].accounts ??= {}), was = list[a.short];
    if (isSettings(was)) { if (was.folder !== a.folder) { changed.push(`${n}'s folder ${JSON.stringify(was.folder)} → ${JSON.stringify(a.folder)}`); was.folder = a.folder; } }
    else if (was !== a.folder) { changed.push(was === undefined ? `added ${n}, signed in from ${a.folder}, with ${HARNESSES[a.harness].label}'s settings` : `${n}'s folder ${JSON.stringify(was)} → ${JSON.stringify(a.folder)}`); list[a.short] = a.folder; }
  }
  // An account taken out: its entry goes, and nothing else of its is touched (its folder, its sign-in, routr's skills
  // linked there).
  for (const n of removes) {
    const a = accountName(n)!, list = fields(config.subscriptions[a.harness]?.accounts);
    if (!list || list[a.short] === undefined) continue;
    const value = list[a.short], folder = isSettings(value) ? value.folder : value;
    delete list[a.short]; if (!Object.keys(list).length) delete config.subscriptions[a.harness].accounts;
    changed.push(`removed ${n} (its folder ${folder} is left as it is)`);
  }
  // Where a subscription's settings are written: its own entry, or for an extra account its entry under its harness's
  // `accounts`, written as its folder alone until it has a setting of its own.
  const entryOf = (n: string, write = false): Row | null => {
    if (!isAccount(n)) return config.subscriptions[n];
    const a = accountName(n)!, list = fields(config.subscriptions[a.harness]?.accounts);
    if (!list || list[a.short] === undefined) return null;
    if (typeof list[a.short] === "string") { if (!write) return {}; list[a.short] = { folder: list[a.short] }; }
    const entry = list[a.short];
    return isSettings(entry) ? entry : null;
  };
  const put = (n: string, k: string, v: unknown) => {
    const saved = entryOf(n);
    if (!saved || v === undefined || saved[k] === v) return;
    if (v === null && saved[k] === undefined && isAccount(n) && config.subscriptions[of(n)]?.[k] == null) return; // none already, as its harness
    const sub = entryOf(n, true)!;
    // A forced run with flags says each as a change from the rebuild, as the guided review says each answer.
    if (forcedRun || (!fresh.includes(n) && r.config.exists && !args.includes("--force"))) changed.push(`${n}.${k} ${sub[k] === undefined ? "set to" : `${JSON.stringify(sub[k])} →`} ${JSON.stringify(v)}`);
    // Nothing of its own: the key goes. For an account whose harness has that setting, null is written, which is how
    // it has none where its harness has one (config.ts).
    if (v === null && !(isAccount(n) && config.subscriptions[of(n)]?.[k] != null)) delete sub[k]; else sub[k] = v;
  };
  for (const [n, s] of Object.entries(settings)) for (const k of PAIR) if (s[k] !== undefined) put(n, k, s[k]);
  for (const [n, id] of Object.entries(models)) put(n, "default_model", id);
  for (const [n, level] of Object.entries(efforts)) put(n, "default_effort", level);
  // Write each harness first, so a change to an inheriting account starts from the table it would read after this run.
  const levelAccounts = [...new Set(LEVELS.flatMap((level) => Object.keys(byLevel[level])))];
  for (const n of [...levelAccounts.filter((name) => !isAccount(name)), ...levelAccounts.filter(isAccount)]) {
    const inherited = isAccount(n) ? levelModels(config.subscriptions[of(n)]?.by_level) : null;
    const before = levelModels(entryOf(n)?.by_level, inherited), after = { ...before };
    for (const level of LEVELS) {
      const entry = byLevel[level][n];
      if (entry === "off") delete after[level];
      else if (entry) after[level] = entry;
    }
    // An account's table is its own once it differs from its harness's: an entry it already reads changes nothing.
    if (LEVELS.some((level) => !sameLevelModel(before?.[level], after[level])))
      put(n, "by_level", Object.keys(after).length ? after : null);
  }
  // A new model that ends in an effort is that effort: the everyday effort beside it goes (the starter's too), and said.
  for (const [n, id] of Object.entries(models)) if (id && effortInModel(of(n), id) && (entryOf(n)?.default_effort != null || (isAccount(n) && config.subscriptions[of(n)]?.default_effort != null))) put(n, "default_effort", null);
  // A new model may not take the effort already set: it is reset to one it takes (medium where it can), and said.
  for (const [n, id] of Object.entries(models)) {
    const sub = entryOf(n);
    if (!id || efforts[n] || !sub?.default_effort || !HARNESSES[of(n)].effort) continue;
    const levels = await levelsOf(of(n), id);
    if (!levels?.length || (typeof sub.default_effort === "string" && levels.includes(sub.default_effort))) continue;
    const to = levels.includes("medium") ? "medium" : levels[0];
    changed.push(`${n}.default_effort ${JSON.stringify(sub.default_effort)} → ${JSON.stringify(to)} (${id} does not take ${sub.default_effort})`);
    sub.default_effort = to;
  }
  for (const [n, on] of Object.entries(switches)) put(n, "enabled", on);
  for (const [n, use] of Object.entries(uses)) put(n, "use", use);
  for (const [n, w] of Object.entries(launchShares)) if (w !== "off" || entryOf(n)?.share !== undefined || (isAccount(n) && config.subscriptions[of(n)]?.share != null)) put(n, "share", w === "off" ? null : w);
  // The update channel is one setting for the whole file. An invalid value reads as stable, so it is replaced either way.
  // Asking for the channel already in effect writes nothing, unless the file holds a value routr cannot read.
  const channelWas = typeof config.update_channel === "string" && UPDATE_CHANNELS.includes(config.update_channel) ? config.update_channel : "stable";
  const channelMoved = channel !== undefined && channel !== channelWas;
  if (channelMoved || (channel !== undefined && config.update_channel !== undefined && config.update_channel !== channel)) {
    if (forcedRun || (r.config.exists && !args.includes("--force"))) changed.push(`update_channel ${config.update_channel === undefined ? "set to" : `${JSON.stringify(config.update_channel)} →`} ${JSON.stringify(channel)}`);
    config.update_channel = channel;
  }
  // Default model pins follow routr's measured registry; an explicitly different model keeps its name.
  if (decision) {
    const checked = decisionSettings(config.decision);
    const was = decisionTargets({ decision: checked.decision }, {}, { localLast: false });
    const moved = decisionLabel(was) !== decisionLabel(decision);
    const entries = decision.map(({ provider, model }) => ({ provider, model: model === decisionTarget({ decision: { provider } }, {}).model ? null : model }));
    if (moved || checked.problems.length) {
      const dropped = `${checked.problems.length} dropped ${checked.problems.length === 1 ? "entry" : "entries"}`;
      if (r.config.exists) changed.push(moved ? `decision ${decisionLabel(was)} → ${decisionLabel(decision)}${checked.problems.length ? ` (${dropped} removed from the file)` : ""}`
        : `decision file to remove ${dropped} (effective list stays ${decisionLabel(was)})`);
      config.decision = entries;
      if (moved && config.sure_at === 0.8) { delete config.sure_at; changed.push("sure_at 0.8 removed: it now follows the decision model"); }
      for (const { provider, model } of decision) {
        const P = PROVIDERS[provider];
        if (!ui && !P.local && !hasKey(provider)) skipped.push(`${P.label} needs its key: the user runs routr key set ${provider} in their own terminal`);
        if (!ui && P.local) { const not = await P.ready!(model, env); if (not) skipped.push(`${P.label}: ${not} (a download of more than 10 GB: ask the user first)`); }
      }
    }
  }
  // A file kept as it is gets the steps that take no answer here; a rebuild's baseline had them when it was built.
  // Either way they are said here, after what the flags and answers changed.
  { const t = baseline ?? tidy(config, renamed); changed.push(...t.legacy, ...t.renamed); }
  const wiring = await wiringStep(config);
  if (!r.config.exists || args.includes("--force") || fresh.length || changed.length) {
    // Whatever is there now is kept, not only what the inspection saw: questions take minutes, and a file can appear meanwhile.
    if (existsSync(path)) { copyFileSync(path, `${path}.bak`); if (!r.config.exists) did.push(`kept the ${path} that was written while setup ran, as ${path}.bak`); }
    const saved = baseline ? config : { ...config, subscriptions: { ...current, ...config.subscriptions } };
    writeConfig(path, saved, { indent: 2, preserveOnError: true, userFile: true }); // Never expose a missing-config window to the sender.
    did.push(...forced.map((line) => `--force: ${line}`));
    if (changed.length) did.push(`changed ${changed.join(", ")}`);
    did.push(`wrote ${path}${fresh.length ? ` with ${fresh.join(", ")}` : changed.length ? "" : " (no harness found yet: run `routr setup` again after installing one)"}`);
  } else skipped.push(`config ${path} already covers every harness found: kept as it is`);
  repairQueue(config);
  if (otelChanged) {
    otelStart({ home: otelHome, configPath: path }); // Only the sender removes old-consent files, including on off
  }
  if (channelMoved) did.push(channelNote(channel!, ROUTR_VERSION, isStandalone(), updatesOff({ auto_update: config.auto_update !== false }, { isStandalone, env }))); // what happens next; setup itself updates nothing
  skipped.push(...leftOut(Object.keys(config.subscriptions ?? {}))); // as the file now stands: an entry a flag or an answer made is in it

  // 2. Telemetry: off unless a person says yes. Asked once, default no; an agent's run never turns it on.
  if (!telemetryAsked && !envOff(env)) {
    if (choices?.telemetry !== undefined) {
      shareOn(choices.telemetry, path);
      (choices.telemetry ? did : skipped).push(choices.telemetry ? "telemetry on: anonymous outcomes, once a day (routr telemetry off to stop)" : "telemetry off (routr telemetry on, any time, to help tune routr)");
    } else skipped.push(choices || (fix && tty) ? "telemetry is off: routr telemetry on shares anonymous outcomes (docs/telemetry.md)" : "telemetry is off. Ask the user whether to share anonymous outcomes (docs/telemetry.md); if they say yes: routr telemetry on");
  }

  // Looked at again, not reused: this second look is what starts the first background usage reading (Kiro)
  // for a subscription setup just configured, so a new install has a reading before its first dispatch.
  const after = await look({ setup: !fix, configPath: fix ? configPath : path, quiet: true });
  const result = { ok: true, wiring, did, skipped, config: path, next_steps: after.next_steps, ...failure() };
  if (ui) {
    ui.note("Done", did.length ? did : ["nothing needed writing"]);
    if (skipped.length) ui.note("Notes", skipped, { dim: true });
    if (skillFailures.length) ui.note("Failed", skillFailures);
    if (after.next_steps.length) ui.note("Still to do", after.next_steps.map((x, i) => `${i + 1}. ${x}`));
    ui.outro(`Change any setting later with routr setup, or ask your agent: nearly every setting has a flag (routr setup --help).`);
    ui.close();
    return result;
  }
  if (args.includes("--json")) return result;
  if (fix && !verbose) {
    // A repair someone asked for: what changed, what could not be put right, then doctor's answer now.
    // --verbose prints every line. A registration counts as fixed when doctor's look before found it missing
    // or outdated and its look after finds it in place, whatever the write reported.
    const fixed = did.filter((d) => !rowNotes.has(d));
    for (const now of after.wiring ?? []) {
      const was = r.wiring?.find((x) => x.harness === now.harness), label = HARNESSES[now.harness].label;
      const parts = [was?.hooks && was.hooks !== "current" && now.hooks === "current" ? (was.hooks === "missing" ? "hooks added" : "hooks brought up to date") : "",
        was?.mcp === "missing" && now.mcp === "present" ? "local MCP entry added" : ""].filter(Boolean);
      if (parts.length) fixed.push(`${label}: ${parts.join(", ")}`);
      const tried = wired.find((x) => x.harness === now.harness);
      // A write that asked for the person and left a registration doctor cannot call in place, missing or unverified.
      // One in place that waits only for a review (Codex) is a step below, not a failure.
      if (tried?.state === "needs_you" && tried.checked.includes("hooks") && !(now.hooks === "current" && now.mcp === "present")) unfixed.push([label, tried.why, tried.next].filter(Boolean).join(" · "));
    }
    for (const k of after.skill.filter(x => x.extra?.length)) unfixed.push(hasExtras(k.where, k.extra));
    unfixed.push(...skillFailures);
    const head = [fixed.length ? `${paint(1, "Fixed")}\n${fixed.map((d) => `  ${paint(32, "done")} ${d}`).join("\n")}` : "",
      unfixed.length ? `${paint(1, "Could not fix")}\n${unfixed.map((d) => `  ${paint("1;31", "!! ")}${d}`).join("\n")}` : ""].filter(Boolean);
    // What stands under Could not fix is not said again as a step in the same words.
    say(`\n${head.length ? head.join("\n\n") : "Nothing needed fixing."}\n\n${render({ ...after, next_steps: after.next_steps.filter((s) => !unfixed.includes(s)) }, { unfinished: unfixed.length > 0 })}`);
  } else say(`\n${did.map((d) => `${paint(32, "done")} ${d}`).concat(skipped.map((x) => `${paint(33, "note")} ${x}`)).join("\n")}\n\n${render(after, { verbose: true })}`);
  if (!interactive && !args.includes("--yes") && !fix && !flagged) say("\nNot a terminal, so nothing was asked: suggestions were used. An agent changes a setting with a flag: routr setup --help lists them.");
  if (found.length && did.some((d) => d.startsWith("wrote"))) say(`\nYour settings are plain JSON at ${path}: ${Object.entries(config.subscriptions).filter(([n]) => Object.hasOwn(HARNESSES, n)).map(([n, x]) => settingSummary(n, asRead(x))).join("; ")}. Change one any time: routr setup --yes --model <name>=<id> (or --effort, --hardest, --reserve, --use, --share, --disable, --channel, --decision), or ask your agent.`);
  return result;
}
