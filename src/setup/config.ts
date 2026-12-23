// User config: plain preferences only. Nothing here describes a model, so nothing goes stale when models change.
import { warning } from "../cli/warnings.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LEVELS } from "../advice/questions.ts";
import { HARDEST, NO_CONFIG, RESERVE } from "../cli/wording.ts";
import { CONFIG_DIR, configDirOf, realOr } from "../platform/state-files.ts";
import { accountName, effortInModel, HARNESSES } from "../harnesses/harnesses.ts";
import { currentHarnessId } from "../harnesses/harness-ids.ts";
import { SUBSCRIPTION } from "../ledger/ledger.ts";
import { DEFAULT_PROVIDER, decisionSettings } from "../advice/providers.ts";
import { otelSwitch } from "../observability/otel-settings.ts";

type Fields = Record<string, unknown>;
export type Model = { model: string; effort?: string };
type Choices = Partial<Record<string, Model>>;
type Account = { harness: string; config_dir: string };
export type Settings = { enabled: boolean; hardest_work: string; reserve: number; default_model: string | null; default_effort: string | null;
  by_level: Choices | null; billing: string | null; use: string | null; share: number | null };
type Renamed = { name: string; id: string; collision: boolean };
export type Config = { fallback_level: string; sure_at: number | null; risk_above: number; decision: { provider: string; model: string | null }[];
  auto_update: boolean; update_channel: string; telemetry: boolean; cause_repeat_days: number; prefer: Partial<Record<string, string>>;
  subscriptions: Partial<Record<string, Settings & Partial<Account>>>; otel?: { endpoint: string; consent: string } };
const registry: Record<string, { label: string; folder?: unknown; effort?: unknown }> = HARNESSES;
export const CONFIG_PATH = (h?: string) => join(CONFIG_DIR(h), "config.json");
export const DEFAULTS: Config = {
  fallback_level: "standard",  // advised when the decision model cannot be reached
  sure_at: null,               // confidence from which a level is presented as settled; null: the decision model's own (providers.ts; Jev 1.16's is 0.8)
  decision: [{ provider: DEFAULT_PROVIDER, model: null }], // which System One model reads the brief (providers.ts); model null: the provider's default
  risk_above: 0.75,            // high_blast_radius probability that gets called out as high risk
  prefer: { research: "strong", review: "strong" }, // your preference per kind of work; shown to the agent as advice, never forced
  auto_update: true,           // check for a new release at most once a day, in the background; applied on the next run
  update_channel: "stable",    // which releases updates follow: "stable", or "beta" (also -beta.N and -rc.N; never alpha)
  telemetry: false,            // opt-in: share anonymous outcomes (never text) once a day to help tune routr; docs/telemetry.md
  cause_repeat_days: 7,        // record points out a cause detail seen again in one project within this many days; 0 turns it off
  subscriptions: {},
};
// `billing` fills a gap when the harness reports no capacity; a measured cap always counts.
// `use` is the user's choice, independent of any reading; unset means normal.
// `enabled: false` turns a subscription off without forgetting its settings: routr gives it no work until it is on again.
// `accounts` lists extra accounts under a harness's own entry (accounts, below), each with the harness's settings but
// for the ones it states itself. The harness's own entry is the account the environment names, as before there were any.
export const UPDATE_CHANNELS = ["stable", "beta"];
export const SUB_DEFAULTS = { enabled: true, hardest_work: "strong", reserve: 0, default_model: null, default_effort: null, by_level: null, billing: null, use: null, share: null };
const BILLING = ["included", "metered"];
// What an account is for, in the order routr sends work: each use waits until no account in the ones before it has room.
export const ACCOUNT_USE = ["first", "normal", "fallback"];
const isLevel = (v: unknown): v is string => typeof v === "string" && LEVELS.includes(v);
// Whether an entry holds a hardest work, reserve or account use: a value routr reads as written. Any other (missing,
// null, a reserve in quotes) is read as the default, or for an extra account as its harness's.
export const HOLDS = { hardest_work: isLevel, reserve: (v: unknown): v is number => typeof v === "number" && v >= 0 && v <= 1, use: (v: unknown): v is string => typeof v === "string" && ACCOUNT_USE.includes(v) };
const object = (v: unknown): v is Fields => v !== null && typeof v === "object" && !Array.isArray(v);

// A table replaces the inherited table as a whole. Only an absent or ignored table inherits. With `kind`, its harness,
// an effort a launch there would refuse beside its model (a harness that takes none, an id that ends in one: the
// registry's rule, which setup's flags check too) is left out, so a row never shows a pair that cannot be launched.
export function levelModels(value: unknown, inherited: Choices | null = null, leave: (key: string, why: string) => void = () => {}, kind: string | null = null) {
  const h = Object.hasOwn(HARNESSES, kind ?? "") ? registry[kind ?? ""] : null;
  if (value === undefined) return inherited;
  if (value === null) return null;
  if (!object(value)) { leave("", "must be an object"); return inherited; }
  const out: Choices = {};
  // Launch reads a value that starts with a dash as its next flag, so advice could not hand such a choice to it.
  const flag = (v: unknown) => typeof v === "string" && v.startsWith("-");
  for (const [level, entry] of Object.entries(value)) {
    if (!isLevel(level)) { leave(`.${level}`, "is not a work level"); continue; }
    if (!object(entry) || typeof entry.model !== "string" || !entry.model.trim()) { leave(`.${level}`, "must be an object with a string model"); continue; }
    if (flag(entry.model)) { leave(`.${level}`, "has a model that starts with a dash"); continue; }
    const choice: Model = { model: entry.model };
    out[level] = choice;
    if (entry.effort === undefined) continue;
    const why = typeof entry.effort !== "string" || !entry.effort ? "must be a string" : flag(entry.effort) ? "starts with a dash" : h && !h.effort ? `${h.label} takes no separate effort` : h && effortInModel(kind, entry.model) ? `${entry.model} already ends in an effort` : null;
    if (why) leave(`.${level}.effort`, why); else if (typeof entry.effort === "string") choice.effort = entry.effort;
  }
  return out;
}
export const sameLevelModel = (a?: Model | null, b?: Model | null) => a?.model === b?.model && a?.effort === b?.effort;
// `share`: a metered account's weight in the launches on the accounts with the same use (shares.ts). A whole number,
// so 3 and 1 read as "three for every one"; anything else is reported and left out, which means no ratio of its own.
export const SHARE_MAX = 99;
export const isShare = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= SHARE_MAX;
function launchShare(v: unknown, name: string, notes: string[]) {
  if (v === undefined || v === null) return SUB_DEFAULTS.share;
  if (isShare(v)) return v;
  notes.push(warning("config_choice", `subscriptions.${name}.share: ${JSON.stringify(v)} is not a whole number from 1 to ${SHARE_MAX}, so it is left out`));
  return SUB_DEFAULTS.share;
}

// The extra accounts under a harness's own entry (subscriptions.<harness>.accounts), by subscription name. Each is
// written as its folder, or as `{ folder, ...settings }` where it differs from its harness: `{ harness, config_dir, own }`,
// `own` the settings it states. One routr cannot use is left out, with a note saying why. `subs`: the harnesses' own
// entries, the only ones routr reads accounts under.
function accounts(subs: Record<string, Fields>, notes: string[]) {
  const out: Record<string, Account & { own: Fields; target: string }> = {};
  const leave = (target: string, why: string) => notes.push(warning("config_choice", `${target}: ${why}, so it is left out`));
  for (const [h, s] of Object.entries(subs)) {
    if (s?.accounts == null) continue;
    if (typeof s.accounts !== "object" || Array.isArray(s.accounts)) { leave(`subscriptions.${h}.accounts`, "accounts must be an object of <name>: <folder>"); continue; }
    for (const [short, v] of Object.entries(s.accounts)) {
      const name = `${h}-${short}`, target = `subscriptions.${h}.accounts.${short}`;
      const own = object(v) ? v : null, folder = own ? own.folder : v, dir = configDirOf(folder);
      if (!registry[h].folder) leave(target, `${registry[h].label} has no folder setting routr knows`);
      else if (!SUBSCRIPTION.test(name)) leave(target, `${name} is not a name routr takes: a-z, 0-9, - and _, 32 characters at most`);
      else if (Object.hasOwn(HARNESSES, name)) leave(target, `${name} is a harness's own name`);
      else if (!dir) leave(target, `folder ${JSON.stringify(folder)} is not a full path or one under ~/`);
      else if (Object.values(out).some((o) => o.harness === h && realOr(o.config_dir) === realOr(dir))) leave(target, `its folder is ${Object.keys(out).find((n) => out[n].harness === h && realOr(out[n].config_dir) === realOr(dir))}'s too, and one folder is one account`);
      else out[name] = { harness: h, config_dir: dir, own: own ?? {}, target };
    }
  }
  return out;
}

// One subscription's settings as written (`s`), checked: `where` is how a note names it. `base`: an extra account's
// harness's settings, as loaded: a setting the account leaves out is its harness's, and is not noted as unset. Whether
// it is on is each one's own: a harness turned off leaves its extra accounts as they are.
function settingsOf(s: Fields, name: string, where: string, notes: string[], base: Settings | null = null, kind = name): Settings {
  const from = base ?? SUB_DEFAULTS;
  // An account that writes `null` for its model, effort or launch share has none, where its harness has one: leaving
  // the setting out is how it takes its harness's.
  const none = (k: string) => Boolean(base) && s?.[k] === null;
  // The two settings that decide where work may go are the user's: a missing or invalid one is a problem to fix, and
  // the note says how. Until then the router still answers, on the stand-in named.
  const reserve = s.reserve, validReserve = HOLDS.reserve(reserve);
  if (s?.hardest_work === undefined) { if (!base) notes.push(warning("config_hardest", `${HARDEST.unset(name)}. ${HARDEST.choose(name)}`)); }
  else if (!isLevel(s.hardest_work)) notes.push(warning("config_hardest", base ? `${where}.hardest_work: ${JSON.stringify(s.hardest_work)} is not a level, so its harness's is used` : `${HARDEST.invalid(name, s.hardest_work)}. ${HARDEST.choose(name)}`));
  if (s?.reserve === undefined) { if (!base) notes.push(warning("config_reserve", `${RESERVE.unset(name)}. ${RESERVE.choose(name)}`)); }
  else if (!validReserve) notes.push(warning("config_reserve", base ? `${where}.reserve: ${JSON.stringify(s.reserve)} is not a share from 0 to 1, so its harness's is used` : `${RESERVE.invalid(name, s.reserve)}. ${RESERVE.choose(name)}`));
  const oneOf = (k: "billing" | "use", allowed: string[]) => { const v = s?.[k]; if (v === undefined || v === null) return from[k]; if (typeof v === "string" && allowed.includes(v)) return v; notes.push(warning("config_choice", `${where}.${k}: ${JSON.stringify(v)} is not one of ${allowed.join(", ")}, using ${from[k] ?? (k === "use" ? "normal use" : "the harness's own reading")}`)); return from[k]; };
  if (s?.enabled !== undefined && typeof s.enabled !== "boolean") notes.push(warning("config_enabled", `${where}.enabled: ${JSON.stringify(s.enabled)} is not true or false, so it stays on`));
  if (s?.metered_rank !== undefined || s?.assumed_headroom !== undefined) notes.push(warning("config_choice", `${where}: metered_rank and assumed_headroom no longer do anything; the next routr setup change removes them, or delete them by hand. routr setup --use ${name}=fallback keeps this seat out of everyday work`));
  return {
    enabled: s?.enabled !== false,
    hardest_work: isLevel(s?.hardest_work) ? s.hardest_work : from.hardest_work,
    reserve: validReserve ? reserve : from.reserve, // noted above when missing or invalid
    // The user's everyday model for this harness: where the orchestrator starts before moving up or down. Passed through, never interpreted.
    default_model: typeof s?.default_model === "string" ? s.default_model : none("default_model") ? SUB_DEFAULTS.default_model : from.default_model,
    default_effort: typeof s?.default_effort === "string" ? s.default_effort : none("default_effort") ? SUB_DEFAULTS.default_effort : from.default_effort,
    by_level: levelModels(s?.by_level, from.by_level, (key, why) => notes.push(warning("config_choice", `${where}.by_level${key}: ${why}, so it is left out`)), kind),
    billing: oneOf("billing", BILLING),
    use: oneOf("use", ACCOUNT_USE),
    share: none("share") ? SUB_DEFAULTS.share : s?.share === undefined || s?.share === null ? from.share : launchShare(s.share, where.replace(/^subscriptions\./, ""), notes),
  };
}

// Whether an entry holds settings: an object. Text, a number, a list and null hold none.
export const isSettings = object;
// The file's subscriptions with an entry under a harness's former id read as its current one, in the file's order and
// whole, so setup writes it back as given; `renamed` says which. Where the file has both, the current one is used
// (`collision`) and the old one is left out. `held`: false where the file has `subscriptions` written as anything but
// settings, so no entry of it can be read; a file without one holds that as it should.
export function readSubscriptions(raw: unknown) {
  const renamed: Renamed[] = [], held = raw === undefined || isSettings(raw), given = held ? raw ?? {} : {};
  const subscriptions: Fields = Object.fromEntries(Object.entries(given).flatMap(([name, settings]) => {
    const id = currentHarnessId(name);
    if (id === name) return [[name, settings]];
    const collision = Object.hasOwn(given, id);
    renamed.push({ name, id, collision });
    return collision ? [] : [[id, settings]];
  }));
  return { subscriptions, renamed, held };
}
// The key the file has for the entry read as `id`: a former id's where that one is read as it.
export const writtenAs = (id: string, renamed: Renamed[]) => renamed.find((was) => was.id === id && !was.collision)?.name ?? id;
// What a reading (readSubscriptions) found written as anything but settings, as the file names it: `subscriptions` itself,
// else each such harness entry. Nothing can be saved over one: text spread into its letters, and a list kept no entry.
export const notSettings = ({ subscriptions, renamed, held }: ReturnType<typeof readSubscriptions>) => !held ? ["subscriptions"] : Object.keys(subscriptions).filter((n) => Object.hasOwn(HARNESSES, n) && !isSettings(subscriptions[n])).map((n) => `subscriptions.${writtenAs(n, renamed)}`);

// Never throws: a missing or broken config means defaults plus a note, so the router still answers.
export function loadConfig(path = CONFIG_PATH(), onConfirmedOff?: () => void) {
  const notes: string[] = [];
  let input: unknown = {};
  let transient = false;
  try { input = JSON.parse(readFileSync(path, "utf8")); }
  catch (e) {
    if (e instanceof Error && "code" in e && e.code === "ENOENT") notes.push(warning("config_missing", NO_CONFIG(path)));
    else {
      transient = !(e instanceof SyntaxError);
      notes.push(warning("config_unreadable", `config unreadable (${String(e instanceof Error ? e.message : e).slice(0, 80)}): using defaults`));
    }
  }
  // Valid JSON that is not an object (`null`, a list, a number) holds no settings: the same as an unreadable file.
  const raw = object(input) ? input : {};
  if (!transient && raw.telemetry !== true) onConfirmedOff?.();
  if (raw !== input) {
    notes.push(warning("config_unreadable", `config unreadable (${Array.isArray(input) ? "a list" : JSON.stringify(input)}, not an object): using defaults`));
  }
  // Every number here is a share between 0 and 1. Anything else (a reserve of -1 would turn an empty subscription into
  // a full one) is reported and replaced by the default.
  const share = <T extends number | null>(v: unknown, fallback: T, where: string) => { if (v === undefined) return fallback; if (typeof v === "number" && v >= 0 && v <= 1) return v; notes.push(warning("config_share", `${where}: ${JSON.stringify(v)} is not a number from 0 to 1, using ${fallback ?? "the decision model's own"}`)); return fallback; };
  const num = <K extends "sure_at" | "risk_above">(k: K) => share(raw[k], DEFAULTS[k], k);
  const config: Config = { fallback_level: isLevel(raw.fallback_level) ? raw.fallback_level : DEFAULTS.fallback_level, sure_at: raw.sure_at === null ? null : num("sure_at"), risk_above: num("risk_above"),
    decision: decisionSetting(raw.decision, notes), auto_update: raw.auto_update !== false, update_channel: DEFAULTS.update_channel, telemetry: raw.telemetry === true, cause_repeat_days: DEFAULTS.cause_repeat_days, prefer: {}, subscriptions: {} };
  if (typeof raw.cause_repeat_days === "number" && Number.isInteger(raw.cause_repeat_days) && raw.cause_repeat_days >= 0 && raw.cause_repeat_days <= 365) config.cause_repeat_days = raw.cause_repeat_days;
  else if (raw.cause_repeat_days !== undefined) notes.push(warning("config_repeat", `cause_repeat_days: ${JSON.stringify(raw.cause_repeat_days)} is not a whole number of days from 0 to 365, using ${DEFAULTS.cause_repeat_days}`));
  if (typeof raw.update_channel === "string" && UPDATE_CHANNELS.includes(raw.update_channel)) config.update_channel = raw.update_channel;
  else if (raw.update_channel !== undefined) notes.push(warning("config_channel", `update_channel: ${JSON.stringify(raw.update_channel)} is not one of ${UPDATE_CHANNELS.join(", ")}, using stable: routr setup --channel stable|beta`));
  if (raw.otel !== undefined) {
    const setting = otelSwitch({ otel: raw.otel }, {});
    if (setting.on) config.otel = { endpoint: setting.endpoint, consent: setting.consent };
    else notes.push(warning("config_otel", `OpenTelemetry export is off: ${setting.why_off}; set an endpoint with routr setup --otel-endpoint <url>`));
  }
  for (const [k, v] of Object.entries(raw.prefer ?? DEFAULTS.prefer)) isLevel(v) ? (config.prefer[k] = v) : notes.push(warning("config_prefer", `prefer.${k}: "${v}" is not a level, ignored`));
  const { subscriptions, renamed, held } = readSubscriptions(raw.subscriptions);
  for (const { name, id, collision } of renamed) {
    const old = `subscriptions.${name}`, now = `subscriptions.${id}`;
    // An entry that holds no settings is left out below, under the key the file has: setup renames and removes
    // nothing over one, so nothing here says it does, or that the entry is used.
    if (!isSettings(subscriptions[id])) { if (collision) notes.push(warning("config_renamed", `${old} is left out, as ${now} is in the file: delete one of the two by hand`)); continue; }
    notes.push(warning("config_renamed", collision
      ? `${now} is used and ${old} is left out: routr setup --yes removes ${old}, or delete it by hand`
      : `${old} is read as ${now}: routr setup --yes renames the key, or rename it by hand`));
  }
  // A subscription is a harness's own entry, or an extra account under one. An entry under any other name (a
  // misspelt harness, an account written beside its harness) is nothing routr can start a worker on: left out, with a
  // note, so the advice never ranks it.
  const own: Record<string, Fields> = {}, unheld = held ? [] : [warning("config_choice", "subscriptions: it is not written as settings ({ … }), so every entry is left out: correct or delete it in the file first, as routr setup changes nothing until then but with --force, which rebuilds the file")];
  for (const [name, s] of Object.entries(subscriptions)) {
    // A harness's entry that is not an object holds no settings to read: left out too, not read as one with none
    // set, which named setup flags for it that setup cannot apply. Its note comes before every other: setup refuses to
    // save over such an entry (setup.ts), so no command another note names works until it is corrected.
    if (Object.hasOwn(HARNESSES, name)) { if (isSettings(s)) own[name] = s; else unheld.push(warning("config_choice", `subscriptions.${writtenAs(name, renamed)}: its entry is not written as settings ({ … }), so it is left out: correct or delete it in the file first, as routr setup changes nothing until then but with --force, which rebuilds the file`)); }
    else notes.push(warning("config_choice", `subscriptions.${name}: ${JSON.stringify(name)} is not a harness (${Object.keys(HARNESSES).join(", ")}), so it is left out${accountName(name) ? `; an extra account is written under its harness's accounts` : ""}`));
  }
  notes.unshift(...unheld);
  for (const [name, s] of Object.entries(own)) config.subscriptions[name] = settingsOf(s, name, `subscriptions.${name}`, notes);
  for (const [name, { own: stated, target, ...rec }] of Object.entries(accounts(own, notes))) config.subscriptions[name] = { ...settingsOf(stated, name, target, notes, config.subscriptions[rec.harness], rec.harness), ...rec };
  return { config, notes };
}

// One command's reading of the config: its trace and its body see the same one, read once (a file edited meanwhile
// can otherwise give the two different settings). `settings` is a command's own loader, or the user's file.
type Loaded = ReturnType<typeof loadConfig>;
export function oneReading(settings?: undefined): () => Loaded;
export function oneReading<T extends Config | Loaded>(settings: () => T): () => T;
export function oneReading<T extends Config | Loaded>(settings: (() => T) | undefined): () => T | Loaded;
export function oneReading(settings: () => Config | Loaded = () => loadConfig()) {
  let reading: Config | Loaded | undefined;
  return () => (reading ??= settings());
}
// A loader may give `{ config, notes }` (loadConfig) or, in tests, the config itself.
export const configOf = (loaded: Config | ReturnType<typeof loadConfig>) => "config" in loaded ? loaded.config : loaded;

// The same provider/model checks and duplicate warnings as setup, without changing the user's file.
function decisionSetting(setting: unknown, notes: string[]) {
  const { decision, warnings } = decisionSettings(setting);
  notes.push(...warnings);
  return decision;
}

// A named account has its own switch. Older workers identify only the harness.
export const workerDisabled = (config: Config, worker: { kind: string; subscription?: string | null }) =>
  config.subscriptions[worker.subscription ?? worker.kind]?.enabled === false;

// The subscriptions routr may hand work to: every configured one the user has not turned off.
export const enabledSubscriptions = (config: Config) => Object.keys(config.subscriptions).filter((n) => config.subscriptions[n]?.enabled !== false);
