// `routr setup` for a person at a terminal: a guided flow that only COLLECTS choices and hands them back in the shape
// the flags take (models, efforts, hardest, reserves, switches), so setup applies them with the same code an agent's
// `--yes` run uses, and the two can never disagree. Nothing is written here; the review screen comes before any write.
// First run: which subscriptions routr may use, then one screen of settings for each. Run again: a summary of what is
// set and a menu to change one thing (aws configure's "Enter keeps the current value"), or to walk everything.
import { accountName, effortInModel, HARNESSES, newAccountName, TAKES_EFFORT } from "../harnesses/harnesses.ts";
import { fields as object } from "../platform/fields.ts";
import { configDirOf } from "../platform/state-files.ts";
import { LEVELS } from "../advice/questions.ts";
import { draftChanges, KEYS } from "./draft-changes.ts";
import { asRead, describe, levelModelLabel, levelModelSummary, pct, rebuildChanges, signInText, takesSettings } from "./settings-review.ts";
import { type UI, type Navigation, BACK, CANCEL } from "../cli/tui.ts";
import { NOTICE } from "../observability/telemetry.ts";
import { LEVEL_MEANING, list, RESERVE } from "../cli/wording.ts";
import { HOLDS, isShare, levelModels, sameLevelModel, SHARE_MAX, SUB_DEFAULTS, UPDATE_CHANNELS } from "./config.ts";
import { isProvider, type Provider, decisionSettings, decisionTargets, modelsHere, PROVIDER_NAMES, PROVIDERS } from "../advice/providers.ts";
import { otelEndpoint } from "../observability/otel.ts";
import { leadHarness, leadHarnesses } from "../teams/leads.ts";

const LEAVE = ""; // "leave the model to the lead agent": no default_model
const SKIP = Symbol("skip"); // a question does not apply
const NO_SHARE = "none"; // no launch share: the account counts as 1
const PRESETS = [0, 0.1, 0.2, 0.25, 0.3, 0.5];
const FIELDS: Record<string, string> = { model: "Everyday model", effort: "Everyday effort", hardest: "Hardest work", reserve: "Reserve", use: "Account use", share: "Launch share", byLevel: "Models by work level" };
// Esc goes to the previous visible question, including across a question that does not apply.
type Choice = { provider: Provider; model: string };
type Row = Record<string, unknown>;
type File = Row & { subscriptions?: Record<string, Row> };
type Draft = Row & { enabled: boolean; by_level?: ReturnType<typeof levelModels> };
type Answers = { channel?: string; decision?: Choice[]; telemetry?: boolean; otel?: { on: false } | { on: true; endpoint: string } };
type Actions = {
  check(name: string, folder: string): Promise<{ why: string; signedOut?: boolean } | null>;
  keep?(name: string, folder: string): void; drop?(name: string): void;
  open?(name: string, folder: string): Promise<unknown>; signIn?(name: string, folder: string): Promise<unknown>;
};
type TeamChoice = "on" | "off";
type Guide = { teams?: ReadonlyMap<string, ReturnType<typeof import("./team-choice.ts").teamState>>; problems?: ReadonlyMap<string, string>; unavailable?: string; ui: UI; r: import("./doctor.ts").Report; config: File | null; telemetry?: boolean; decided?: Choice[] | null;
  accounts?: Actions | null; rebuild?: Parameters<typeof rebuildChanges>[0] | null;
  efforts(name: string, model?: string): Promise<string[] | null> | undefined };
type Change = keyof ReturnType<typeof draftChanges>["writes"];
type Selections = Record<Change, Row> & Omit<Answers, "otel"> & { byLevel: Record<string, Row>; accounts: Record<string, string>;
  removeAccounts: string[]; otelEndpoint?: string; teamChoices: Map<string, TeamChoice>; deferTeams?: boolean; write: boolean };
const word = (v: unknown) => typeof v === "string" ? v : undefined;
async function walk(questions: (() => Promise<unknown>)[]): Promise<Navigation | "done"> {
  for (let i = 0, step = 1; i >= 0 && i < questions.length; i += step) {
    const answer = await questions[i]();
    if (answer === CANCEL) return CANCEL;
    if (answer !== SKIP) step = answer === BACK ? -1 : 1;
    if (i + step < 0) return BACK;
  }
  return "done";
}

// Which decision model reads each brief: every model routr has measured that runs on this machine, with what it needs
// and how it did on routr's own items (providers.ts, `hint`). Returns a list of { provider, model }, BACK or CANCEL.
export const decisionLabel = (d: Choice | Choice[]): string => Array.isArray(d) ? d.map(decisionLabel).join(" then ") : `${PROVIDERS[d.provider].label} · ${d.model}`;
export async function askDecision(ui: UI, now: Choice | Choice[]): Promise<Navigation | Choice[]> {
  const current = Array.isArray(now) ? now : [now];
  const options = PROVIDER_NAMES.flatMap((p) => modelsHere(p).map((m) => ({ value: `${p}\u0000${m}`, label: `${PROVIDERS[p].label} · ${m}`, hint: PROVIDERS[p].models[m].hint })));
  const v = await ui.select({ message: `Which decision model reads each brief? ${ui.style.dim("(first choice; local models are tried after hosted models)")}`, initial: `${current[0].provider}\u0000${current[0].model}`, options });
  if (typeof v !== "string") return v;
  // The saved backup stands as the choice only where it is offered: not when it was just chosen as the first.
  const others = options.filter((o) => o.value !== v), saved = current[1] ? `${current[1].provider}\u0000${current[1].model}` : "none";
  const backup = await ui.select({ message: "Optional backup decision model?", initial: others.some((o) => o.value === saved) ? saved : "none",
    options: [{ value: "none", label: "No backup" }, ...others] });
  if (typeof backup !== "string") return backup;
  const chosen = [v, ...(backup === "none" ? [] : [backup])].map((value) => { const [provider, model] = value.split("\u0000"); if (!isProvider(provider)) throw new Error("unknown provider"); return { provider, model }; });
  // The two questions cover a first model and one backup. A longer saved list whose first two are kept keeps the rest.
  const same = current.length > 2 && chosen.length === 2 && chosen.every((c, i) => c.provider === current[i].provider && c.model === current[i].model);
  return same ? [...chosen, ...current.slice(2).map(({ provider, model }) => ({ provider, model }))] : chosen;
}

// `r` is doctor's inspection, `config` the file as it is (null on a first run). `efforts(n, model)` lists a harness's
// levels for a model. Returns the choices, or CANCEL when the person quits without writing.
// `rebuild`: on a rebuild (--force over an existing file), `file`, the file as it was, and `said`, what setup says the
// rebuild does that comparing the two cannot show (a key renamed, a file that was not JSON); `config` is then the
// rebuild baseline, what setup writes when nothing is answered (setup.ts). Every question is walked, as on a first run, and starts from
// the baseline, every change is a change from it, and the review says first what the rebuild itself changes from the
// file, then what was answered.
export async function guided({ ui, r, config, teams = new Map(), problems = new Map(), unavailable, efforts, telemetry = false, decided = null, accounts: acct = null, rebuild = null }: Guide): Promise<Selections | typeof CANCEL> {
  const file = config?.subscriptions ?? {};
  // An extra account is a subscription here like any other, named <harness>-<name> and asked the same questions. What
  // it has now is its harness's settings with its own over them, as the config is read, so only a setting the person
  // makes differ from its harness's is written for it. `accountsAdded`: accounts added in this run, with their folder.
  const of = (n: string) => (Object.hasOwn(HARNESSES, n) ? n : accountName(n)!.harness), H = (n: string) => HARNESSES[of(n)];
  const label = (n: string) => (Object.hasOwn(HARNESSES, n) ? HARNESSES[n].label : `${H(n).label} · ${accountName(n)!.short}`);
  const without = (o: Row, keys: string[]) => Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => !keys.includes(k)));
  const inherited = (h: string) => without(file[h], ["accounts", "enabled"]);
  // What an account states itself. A use, hardest work or reserve it does not hold (null, a reserve in quotes) is read
  // as its harness's, so it is not one of them: asked, compared and written as a setting left out (a null model,
  // effort or share is none of its own).
  const holds = (k: string, v: unknown) => !Object.hasOwn(HOLDS, k) || HOLDS[k as keyof typeof HOLDS](v); // any other key is held as written
  const own = (h: string, short: string) => { const e = object(file[h]?.accounts)[short]; return e && typeof e === "object" ? Object.fromEntries(Object.entries(object(e)).filter(([k, v]) => holds(k, v))) : {}; };
  // The rows: each harness's own entry, then the extra accounts routr reads under it. An entry of the file under any
  // other name (a misspelt harness, an account written beside its harness) is none routr can set up, as setup's flags
  // refuse its name: it is not a row, and a save gives it no settings.
  const current = Object.fromEntries(Object.entries(file).filter(([n]) => Object.hasOwn(HARNESSES, n))), accountsAdded: Record<string, string> = {};
  for (const h of Object.keys(HARNESSES)) for (const short of Object.keys(file[h]?.accounts ?? {})) {
    if (!r.accounts?.[`${h}-${short}`]) continue; // one routr left out (doctor says why) is not offered
    current[`${h}-${short}`] = { ...inherited(h), ...without(own(h, short), ["folder"]) };
  }
  const isAccount = (n: string) => !Object.hasOwn(HARNESSES, n);
  // What an account states itself, and what the person answered for it in this run (`touched`). Every other setting
  // of its is its harness's as it stands NOW, changes made to the harness in this run included (`sync`), so the
  // lists and the review show what will be read back, and an answer that matches the harness's old value is kept
  // when the harness moves.
  const ownOf = (n: string) => { const a = accountName(n)!; return own(a.harness, a.short); };
  const touched: Record<string, Set<string>> = {}, stated = (n: string, k: string) => touched[n]?.has(k) || Object.hasOwn(ownOf(n), k);
  // A harness with no entry yet (signed out on its default folder) gets the starter one when its account is saved:
  // the account is shown and compared against that.
  const starter = (h: string): Row => ({ ...HARNESSES[h].suggested, ...(TAKES_EFFORT.includes(h) ? { default_effort: HARNESSES[h].suggested.default_effort ?? "medium" } : {}) });
  const harnessNow = (n: string, k: string) => (draft[of(n)] ?? file[of(n)] ?? starter(of(n)))[k];
  // What an account takes from its harness. A use, hardest work or reserve the harness does not hold is what will be
  // read there: the suggestion the write fills a missing hardest work or reserve with, else routr's default, since
  // the write leaves a null or any other value as it is.
  const fromHarness = (n: string, k: string) => { const v = harnessNow(n, k); if (k === "share") return isShare(v) ? v : SUB_DEFAULTS.share; return holds(k, v) ? v : v === undefined && k !== "use" ? object(H(n).suggested)[k] : object(SUB_DEFAULTS)[k]; };
  const baseByLevel = (n: string) => isAccount(n) ? levelModels(ownOf(n).by_level, levelModels(harnessNow(n, "by_level"))) : levelModels(current[n]?.by_level);
  const levelChanges = (n: string) => {
    const was = baseByLevel(n), now = draft[n].by_level;
    return LEVELS.filter((level) => !sameLevelModel(was?.[level], now?.[level])).map((level) => [level, was?.[level], now?.[level]] as const);
  };
  const sync = () => { for (const n of candidates) if (isAccount(n)) {
    for (const k of KEYS) if (!stated(n, k)) draft[n][k] = fromHarness(n, k);
    if (!touched[n]?.has("by_level")) draft[n].by_level = baseByLevel(n);
  } };
  const signedNow = new Set(); // accounts signed in from this screen, after the inspection found them signed out
  const signedIn = (n: string) => (isAccount(n) ? Boolean(accountsAdded[n]) || signedNow.has(n) || r.accounts?.[n]?.signed_in === true : takesSettings(r, n));
  // Each harness, then its accounts.
  const candidates = Object.keys(HARNESSES).flatMap((n) => [...(signedIn(n) || current[n] ? [n] : []), ...Object.keys(current).filter((x) => isAccount(x) && of(x) === n)]);
  // Installed but not signed in, and not set up: listed with what to run, never offered until the sign-in is done.
  // So is one that is not here while the tool it replaces is (the report's `before`): listed with what to do.
  const waiting = Object.keys(HARNESSES).filter((n) => !current[n] && (r.harnesses[n]?.installed ? !signedIn(n) : r.harnesses[n]?.before));
  const signInOf = (n: string) => signInText(r, n);
  // One set up but not signed in (or not installed) keeps its settings and can be turned off, but not turned on, and
  // its settings are not walked: the model list and the effort levels come from the harness, and asking a harness that
  // is not signed in can open its sign-in (signin.ts).
  const locked = (n: string) => !signedIn(n) && !(current[n] && current[n].enabled !== false);
  // The working copy: what is set now, or the suggestions for a harness routr has not set up yet.
  // An existing subscription is drafted as it is (no effort suggested where none is set: that would be a change the
  // person did not make); `enabled` is computed last, the way loadConfig reads it.
  // A hardest work or reserve an entry does not hold. A run over the file as it is fills it with the suggestion when
  // it saves (setup's write), so the draft holds the suggestion and the review says the fill. A rebuild fills nothing:
  // its baseline is whole, but for an entry kept as it was, where a missing one reads as routr's default, is shown as
  // that, and is no change until answered otherwise; there, one written as null is one not held.
  // The write fills only a key that is missing, so a null stays as it is there.
  const unheld = (n: string, k: string) => (rebuild ? current[n][k] ?? object(SUB_DEFAULTS)[k] : current[n][k] === undefined ? object(H(n).suggested)[k] : current[n][k]), unheldWas = (k: string) => (rebuild && (k === "hardest_work" || k === "reserve") ? object(SUB_DEFAULTS)[k] : undefined);
  const draft: Record<string, Draft> = Object.fromEntries(candidates.map((n) => [n, { ...(current[n] ? { ...current[n], hardest_work: unheld(n, "hardest_work"), reserve: unheld(n, "reserve") } : starter(n)),
    by_level: levelModels(current[n]?.by_level), enabled: current[n]?.enabled !== false }]));
  sync();
  const answers: Answers = {};
  const read = (n: string) => asRead(draft[n]); // what a list or a question's starting answer shows

  const chooseModel = (n: string, message: string, now: string, none: { label: string; hint?: string }) => {
    const list = r.harnesses[of(n)]?.models ?? [];
    const options: { value: string; label: string; hint?: string }[] = list.map((id) => ({ value: id, label: id }));
    // A list that is only a sample (Claude Code's aliases) does not mean an id off it has gone.
    if (now && !list.includes(now)) options.unshift({ value: now, label: now, hint: H(n).openList ? "current" : "current, not in the harness's list now" });
    return ui.search({ message, options, initial: now, pinned: [{ value: LEAVE, ...none }], typed: Boolean(H(n).openList) });
  };
  const effortOptions = (n: string, levels: string[]) => levels.map((l) => ({ value: l, label: l, hint: l === H(n).autoEffort ? H(n).autoEffortMeans : undefined }));
  // An effort already saved that the harness does not list for the model cannot be the choice shown: the question
  // says so, so the one shown in its place is not read as what was saved.
  const unlisted = (saved: unknown, levels: string[], model: unknown) => (saved && !levels.includes(String(saved)) ? ` ${ui.style.dim(`(${saved} is saved, and ${model ? `${model} does not list it` : "it is not listed"}: choose one that is)`)}` : "");
  // Each field is its own question; each returns BACK or CANCEL as the tui does.
  const ask: Record<string, (n: string) => Promise<unknown>> = {
    model: async (n: string) => {
      const v = await chooseModel(n, `${label(n)}: everyday model ${ui.style.dim("(your agents start here and go up or down with the work)")}`,
        word(draft[n].default_model) ?? LEAVE, { label: "leave it to the lead agent", hint: "no default" });
      if (typeof v === "string") {
        const moved = (v || null) !== (draft[n].default_model ?? null);
        draft[n].default_model = v || null;
        // A model that does not take the effort set gets one it does (medium where it can), before the list of changes is
        // shown: the same rule setup applies to --model, so what is shown is what is saved. Only for a model that
        // changed: the same one chosen again leaves the effort to its own question, which says when it is unlisted.
        const levels = moved && v && TAKES_EFFORT.includes(of(n)) && draft[n].default_effort ? await efforts(of(n), v) : null;
        if (levels?.length && !levels.includes(word(draft[n].default_effort) ?? "")) draft[n].default_effort = levels.includes("medium") ? "medium" : levels[0];
        // An id that ends in an effort is that effort: no everyday effort is kept beside it, and none is asked.
        if (effortInModel(of(n), v) && draft[n].default_effort != null) draft[n].default_effort = null;
      }
      return v;
    },
    effort: async (n: string) => {
      if (!TAKES_EFFORT.includes(of(n)) || effortInModel(of(n), draft[n].default_model)) return SKIP;
      // A harness with no list of its levels (Grok Build) is asked in words: routr can check only that it is a word,
      // and what the harness does with a level its model does not take shows when a worker starts. An empty answer
      // keeps what is set, none included.
      if (!H(n).efforts) {
        const v = await ui.text({ message: `${label(n)}: everyday effort ${ui.style.dim(`(one word, a level its model takes, such as medium: ${H(n).label} lists none, so routr cannot check it; empty keeps it as it is)`)}`,
          initial: word(draft[n].default_effort) ?? "", parse: (t) => { const s = t.trim().toLowerCase(); if (s && !/^[a-z]+$/.test(s)) throw new Error("a level is one word, such as medium"); return s; } });
        if (typeof v === "string" && v) draft[n].default_effort = v;
        return v;
      }
      const levels = await efforts(of(n), word(draft[n].default_model));
      if (!levels?.length) return SKIP;
      const now = levels.includes(word(draft[n].default_effort) ?? "") ? word(draft[n].default_effort) : levels.includes("medium") ? "medium" : levels[0];
      const v = await ui.select({ message: `${label(n)}: everyday effort${unlisted(draft[n].default_effort, levels, draft[n].default_model)}`, initial: now,
        options: effortOptions(n, levels) });
      if (typeof v === "string") draft[n].default_effort = v;
      return v;
    },
    byLevel: async (n: string) => {
      for (;;) {
        // With a table already there the question says so and names it: asked as "set one?" with No ahead, a saved
        // table read as turned off. No keeps it either way.
        const has = levelModelSummary(draft[n].by_level);
        const set = await ui.confirm({ message: has ? `${label(n)}: change its models per work level? ${ui.style.dim(`(now ${has}; No keeps them)`)}`
          : `${label(n)}: set a model per work level? ${ui.style.dim("(optional: your agents start from it for work at that level)")}`, initial: false });
        if (set !== true) return set;
        const table = { ...draft[n].by_level };
        const levels = LEVELS.slice(0, LEVELS.indexOf(read(n).hardest_work) + 1);
        const result = await walk(levels.flatMap((level) => [async () => {
          const v = await chooseModel(n, `${label(n)}: model for ${level} work`, table[level]?.model ?? LEAVE, { label: "no entry" });
          if (typeof v === "string") {
            if (!v) delete table[level];
            else if (v !== table[level]?.model) table[level] = { model: v };
          }
          return v;
        }, async () => {
          const entry = table[level];
          if (!entry || !TAKES_EFFORT.includes(of(n)) || !H(n).efforts || effortInModel(of(n), entry.model)) return SKIP;
          const allowed = await efforts(of(n), entry.model);
          if (!allowed?.length) return SKIP;
          const options = [{ value: LEAVE, label: "none" }, ...effortOptions(n, allowed)];
          const v = await ui.select({ message: `${label(n)}: effort for ${level} work${unlisted(entry.effort, allowed, entry.model)}`, initial: entry.effort && allowed.includes(entry.effort) ? entry.effort : LEAVE, options });
          if (typeof v === "string") table[level] = v ? { model: entry.model, effort: v } : { model: entry.model };
          return v;
        }]));
        if (result === CANCEL) return CANCEL;
        if (result === BACK) continue;
        // An account's table is its own answer only where it differs from the one it would read anyway: walked and
        // left as it was, it goes on following its harness's, changes made to that later in this run included.
        const same = LEVELS.every((level) => sameLevelModel(baseByLevel(n)?.[level], table[level]));
        draft[n].by_level = table;
        if (isAccount(n)) { if (same) touched[n]?.delete("by_level"); else (touched[n] ??= new Set()).add("by_level"); }
        sync();
        return result;
      }
    },
    hardest: async (n: string) => {
      const v = await ui.select({ message: `${label(n)}: the hardest work routr may send there`, initial: read(n).hardest_work,
        options: LEVELS.map((l) => ({ value: l, label: l, hint: LEVEL_MEANING[l as keyof typeof LEVEL_MEANING] })) });
      if (typeof v === "string") draft[n].hardest_work = v;
      return v;
    },
    reserve: async (n: string) => {
      const now = read(n).reserve;
      const options = [...new Set([...PRESETS, now])].sort((a, b) => a - b).map((x) => ({ value: x, label: pct(x), hint: x === 0 ? "hold nothing back" : undefined }));
      let v = await ui.select<number | "other">({ message: `${label(n)}: reserve ${ui.style.dim(`(${RESERVE.rule})`)}`, initial: now, options: [...options, { value: "other", label: "another share…" }] });
      if (v === "other") v = await ui.text({ message: `${label(n)}: reserve, 0 to 100%`, initial: pct(now),
        parse: (t) => { const s = String(t).trim(); if (s === pct(now)) return now; const x = s.endsWith("%") ? Number(s.slice(0, -1)) / 100 : Number(s) > 1 ? Number(s) / 100 : Number(s); if (!s || !Number.isFinite(x) || x < 0 || x > 1) throw new Error("a share from 0% to 100%"); return Number(x.toPrecision(12)); } }); // the share shown keeps the saved value, and a typed one its fraction of a percent, less floating-point noise
      if (typeof v === "number") draft[n].reserve = v;
      return v;
    },
  };
  const useOf = (n: string) => read(n).use ?? "normal";
  ask.use = async (n: string) => {
    const v = await ui.select({ message: `${label(n)}: how may routr use this account?`, initial: useOf(n), options: [
      { value: "first", label: "First", hint: "before the normal ones: a subscription to use up ahead of a metered account, for example" },
      { value: "normal", label: "Normal use", hint: "consider it for everyday work, including funded enterprise usage" },
      { value: "fallback", label: "Fallback", hint: "only once no other account that can do the work has room" }] });
    // Visiting this setting is an explicit choice, even when it matches the default.
    if (typeof v === "string") draft[n].use = v;
    return v;
  };
  // Offer a weight wherever ranking gives a metered account turns: beside any other account of its use, but not while it
  // waits for a subscription of its own harness there (shares.ts). A signed-out account takes no work, so it is no company. Ranking excludes caps with no usable room.
  // Inspection gives the class, not usable room: a weight can be configured before room returns.
  // Setup keeps an included reading; otherwise billing, then the observed class. A billing correction can hide
  // a metered budget here; ranking still counts its window.
  const reads = (n: string) => { const seen = (isAccount(n) ? r.accounts?.[n] : r.harnesses[n])?.usage_class; return seen === "included" ? seen : draft[n].billing ?? seen; };
  // An account added in this run was not read by the inspection, so its class is not known: it is asked its share
  // beside another metered account, and ranking counts the weight only once it reads metered.
  const metered = (x: string) => reads(x) === "metered" || Boolean(accountsAdded[x]);
  // Asked level by level, as work is: a subscription kept from the hardest work leaves its harness's metered account turns there.
  const takes = (x: string, level: number) => LEVELS.findIndex((l) => l === read(x).hardest_work) >= level, plan = (x: string) => !metered(x);
  const takesTurnsWith = (n: string) => {
    if (!draft[n].enabled || !metered(n)) return [];
    const pool = candidates.filter((x) => x === n || (draft[x].enabled && signedIn(x) && useOf(x) === useOf(n)));
    const company = (level: number) => {
      const here = pool.filter((x) => takes(x, level)), waits = (x: string) => here.some((y) => plan(y) && of(y) === of(x));
      return !here.includes(n) || waits(n) ? [] : here.filter((x) => x !== n && (plan(x) ? !accountsAdded[n] : !waits(x) && !(accountsAdded[n] && accountsAdded[x])));
    };
    const at = LEVELS.map((_, level) => company(level));
    return pool.filter((x) => at.some((names) => names.includes(x)));
  };
  const shares = (n: string) => takesTurnsWith(n).length > 0;
  ask.share = async (n: string) => {
    const now = read(n).share ?? NO_SHARE;
    const options = [...new Set([1, 2, 3, 4, 5, ...(now === NO_SHARE ? [] : [now])])].sort((a, b) => a - b).map((x) => ({ value: x, label: String(x) }));
    let v = await ui.select({ message: `${label(n)}: launch share ${ui.style.dim(`(it takes turns with ${list(takesTurnsWith(n).map(label), "and")}: where one without a share counts as 1, 3 here gets three launches to its one. A Fallback account waits until no First or Normal one has room)`)}`,
      initial: now, options: [{ value: NO_SHARE, label: "no share", hint: "counts as 1" }, ...options, { value: "other", label: "another weight…" }] });
    if (v === "other") v = await ui.text({ message: `${label(n)}: launch share, 1 to ${SHARE_MAX}`, initial: now === NO_SHARE ? "" : String(now),
      parse: (t) => { const x = Number(String(t).trim()); if (!/^\d+$/.test(String(t).trim()) || !isShare(x)) throw new Error(`a whole number from 1 to ${SHARE_MAX}`); return x; } });
    if (v === NO_SHARE) draft[n].share = null;
    else if (typeof v === "number") draft[n].share = v;
    return v;
  };
  // An answer for an account is its own from then on, whatever its harness's value is or becomes. A model answer can
  // move its effort too.
  const FIELD_KEY: Record<string, string> = { model: "default_model", effort: "default_effort", hardest: "hardest_work", reserve: "reserve", use: "use", share: "share" };
  for (const f of Object.keys(FIELD_KEY)) { const inner = ask[f]; ask[f] = async (n: string) => {
    const effort = draft[n].default_effort, v = await inner(n);
    if (isAccount(n) && v !== BACK && v !== CANCEL && v !== SKIP) { (touched[n] ??= new Set()).add(FIELD_KEY[f]); if (draft[n].default_effort !== effort) touched[n].add("default_effort"); }
    sync();
    return v;
  }; }
  const fieldsOf = (n: string) => Object.keys(FIELDS).filter((k) => (k !== "effort" || TAKES_EFFORT.includes(of(n))) && (k !== "share" || shares(n)));
  // Walking an account's settings asks the share last and separately (askShares): whether it applies depends on every
  // account's use, and a new metered account only becomes normal use when its own Account use is answered.
  const walkFields = (n: string) => ["model", "effort", "hardest", "byLevel", "reserve", "use"].filter((k) => fieldsOf(n).includes(k));
  const askShares = async (names: string[]) => {
    const list = names.filter(shares);
    for (let i = 0; i < list.length;) {
      const v = await ask.share(list[i]);
      if (v === CANCEL) return CANCEL;
      if (v === BACK) { if (i === 0) return BACK; i--; continue; }
      i++;
    }
    return "done";
  };
  // Several fields in order; Esc goes back one field, and back past the first returns BACK.
  const fields = (n: string, list: string[]) => walk(list.map((field) => () => ask[field](n)));


  // Which subscriptions routr may hand work to. Unchecked, a new harness is kept, turned off, so it can be turned on later.
  // A harness not signed in says so on its own line of the list, so going back to this question does not repeat it.
  // With none that can be ticked (none there, or each signed out and off), it is not asked: it could not be answered.
  const open = (n: string) => !waiting.includes(n) && !locked(n);
  const choose = async () => {
    if (!candidates.some(open)) {
      for (const n of [...candidates, ...waiting]) ui.line(`${label(n)}: ${signInOf(n)}`, { dim: true });
      // A harness signed out on its default folder can still have another folder signed in: that account is offered.
      if (acct) { const a = await askAccounts(); if (a === CANCEL) return CANCEL; }
      if (!candidates.some(open)) { ui.line("No harness is installed and signed in yet: sign in to one, then run routr setup again."); return "none"; }
    }
    const v = await ui.multiselect({ message: "Which subscriptions may routr hand work to?", min: 1,
      options: [...candidates, ...waiting].map((n) => (waiting.includes(n) || locked(n)
        ? { value: n, label: label(n), disabled: signInOf(n) }
        : { value: n, label: listed(n), hint: [current[n] ? describe(n, draft[n]) : "new", ...(signedIn(n) ? [] : [signInOf(n)])].join(" · ") })),
      initial: candidates.filter((n) => draft[n].enabled) });
    if (Array.isArray(v)) for (const n of candidates) draft[n].enabled = v.includes(n);
    return v;
  };
  // The update channel: one setting for the whole file, offered from the menu only (a first run keeps stable). A value
  // routr cannot read counts as stable, as loadConfig reads it.
  const channelNow = config && typeof config.update_channel === "string" && UPDATE_CHANNELS.includes(config.update_channel) ? config.update_channel : "stable";
  // The decision model in effect now, through the shared settings check as setup compares it, so an entry it leaves out
  // never reads as the one in effect; `repair`: how many it leaves out, which saving a decision list takes out of the
  // file (a first run's choice was made before the key: `decided`).
  const checkedNow = decisionSettings(config?.decision), repair = checkedNow.problems.length;
  const decisionNow = decisionTargets({ decision: checkedNow.decision }, {}, { localLast: false }).map(({ provider, model }) => ({ provider, model }));
  if (decided) answers.decision = decided;
  const askChannel = async () => {
    const v = await ui.select({ message: "Which releases should routr update to?", initial: answers.channel ?? channelNow, options: [
      { value: "stable", label: "Stable", hint: "releases only (the default)" },
      { value: "beta", label: "Beta", hint: "also beta and release-candidate builds; a newer stable release still wins" }] });
    if (typeof v === "string") answers.channel = v;
    return v;
  };
  const extras = async () => {
    if (telemetry) {
      ui.line(NOTICE, { dim: true });
      const v = await ui.confirm({ message: "Share anonymous outcomes once a day?", initial: false });
      if (v === CANCEL || v === BACK) return v;
      answers.telemetry = v;
    }
    if (!config?.otel) return askOtel();
    return "done";
  };
  const askOtel = async () => {
    ui.line("OpenTelemetry sends traces, logs and a subscription headroom gauge to your endpoint, including repository names, relative paths and ids; never briefs, reports or secrets. Schema: https://github.com/sirkirby/routr/blob/main/docs/opentelemetry.md. Set authentication separately with routr key set otel-headers.", { dim: true });
    const v = await ui.confirm({ message: "Export OpenTelemetry to your own endpoint?", initial: false });
    if (v === CANCEL || v === BACK) return v;
    // The last answer is the one applied: a No after a Yes and its endpoint takes the endpoint back.
    if (!v) { answers.otel = { on: false }; return v; }
    const endpoint = await ui.text({ message: "OpenTelemetry endpoint", initial: "", parse: otelEndpoint });
    if (typeof endpoint === "string") answers.otel = { on: true, endpoint };
    return endpoint;
  };

  // The harnesses that can have another account: one with a folder setting, installed here, whose saved accounts routr
  // reads whole. One it left out (the inspection has none of that name), or `accounts` that is no object, is not listed
  // here, so an account added beside it could take its name or its folder and write over what it saved: none is added
  // for that harness until the file is corrected, and the screen says so once. Why an entry is left out is doctor's
  // to say: its notes are sentences, and one about an account's setting is not told from one about an entry here.
  const takesAccounts = (h: string) => HARNESSES[h].folder && r.harnesses[h]?.installed;
  const unread = (h: string) => { const a = file[h]?.accounts; return a != null && (typeof a !== "object" || Array.isArray(a) || Object.keys(a).some((short) => !r.accounts?.[`${h}-${short}`])); };
  const multi = Object.keys(HARNESSES).filter((h) => takesAccounts(h) && !unread(h));
  let toldUnread = false;
  const tellUnread = () => {
    if (toldUnread || !acct) return;
    toldUnread = true;
    for (const h of Object.keys(HARNESSES).filter((x) => takesAccounts(x) && unread(x)))
      ui.line(`${HARNESSES[h].label}: your settings file holds an account of it that routr cannot use, so no account is added here until that entry is corrected or deleted in the file (routr doctor says why)`, { dim: true });
  };
  // The folder an account is signed in from, as written: one added in this run, or the config's.
  const folderOf = (n: string) => { if (accountsAdded[n]) return accountsAdded[n]; const a = accountName(n)!, e = object(file[a.harness]?.accounts)[a.short]; return word(e) ?? word(object(e).folder); };
  // An account's line in a list: its folder beside its name, so two accounts of one harness can be told apart at a glance.
  const listed = (n: string) => (isAccount(n) && folderOf(n) ? `${label(n)} ${ui.style.dim(`(${folderOf(n)})`)}` : label(n));
  const addLabel = (h: string) => `+ Add another ${HARNESSES[h].label} account`;
  // Adding one, start to finish, without leaving setup: its name, its folder (suggested from the name), the harness's
  // own sign-in run here when the folder is not signed in and the person says yes, the harness opened once where a new
  // folder asks first-run questions, then the settings that usually differ. `acct` is setup's: `check` says why a
  // folder cannot be added (`signedOut`: only because it is not signed in), `signIn` and `open` run the harness in this
  // terminal and come back when it exits. routr starts a sign-in nowhere else, and only on that yes.
  const handOff = (run: () => Promise<unknown>) => (ui.handOff ? ui.handOff(run) : run());
  // After a sign-in run here, for a harness whose new folder asks first-run questions: wherever the sign-in was run
  // from. Back or no leaves it signed in, with what is left to do said.
  const offerOpen = async (n: string, name: string, folder: string) => {
    const h = of(n);
    if (!HARNESSES[h].folder?.firstRun || !acct?.open) return null;
    const go = await ui.confirm({ message: `Open ${HARNESSES[h].label} in it once now? ${ui.style.dim(`(a new folder asks its first-run questions, and a worker stops at them: answer them, then quit ${HARNESSES[h].label} to come back here)`)}`, initial: true });
    if (go === CANCEL) return CANCEL;
    if (go === true) await handOff(() => acct.open!(n, folder));
    else ui.line(`${name}: not opened. A worker there stops at ${HARNESSES[h].label}'s first-run questions until someone answers them once.`);
    return null;
  };
  const askAccount = async (h: string) => {
    if (!acct) return "none";
    const short = await ui.text({ message: `${HARNESSES[h].label}: a name for this account ${ui.style.dim(`(for example work or personal2: routr calls it ${h}-<name>)`)}`, initial: "",
      parse: (t) => { const v = String(t).trim(), n = `${h}-${v}`; if (!newAccountName(n)) throw new Error("a-z, 0-9, - and _, a letter or a digit first, and 32 characters at most with the harness's name"); if (removed.includes(n)) throw new Error(`${n} is being removed in this run: save, then add it again`); if (current[n] || Object.hasOwn(HARNESSES, n)) throw new Error(`${n} is already a subscription`); return v; } });
    if (typeof short !== "string") return short;
    const n = `${h}-${short}`, folder = await ui.text({ message: `Its folder ${ui.style.dim(`(where ${HARNESSES[h].label} keeps this login, apart from your others: Enter takes the one shown, or give one already signed in)`)}`, initial: `~/${HARNESSES[h].folder!.default}-${short}`,
      parse: (t) => { const v = String(t).trim(); if (!configDirOf(v)) throw new Error("a full path, or one under ~/"); return v; } });
    if (typeof folder !== "string") return folder;
    let no = await acct.check(n, folder), fresh = false;
    if (no?.signedOut && acct.signIn) {
      const go = await ui.confirm({ message: `${folder} is not signed in yet. Sign in now? ${ui.style.dim(`(${HARNESSES[h].label}'s own sign-in runs here: sign in with the account this is for, and setup carries on when it is done)`)}`, initial: true });
      if (go === CANCEL || go === BACK) return go;
      if (go) {
        fresh = true; await handOff(() => acct.signIn!(n, folder)); no = await acct.check(n, folder);
        ui.line(""); // the harness's last line is its own: what setup says next starts on a line of its own
        if (no?.signedOut) { ui.line(`${HARNESSES[h].label} · ${short}: ${folder} is still not signed in, so it was not added. Choose "${addLabel(h)}" again to try once more.`); return "none"; }
      }
    }
    if (no) { ui.line(`${HARNESSES[h].label} · ${short}: ${no.why}`); return "none"; }
    if (fresh && await offerOpen(n, `${HARNESSES[h].label} · ${short}`, folder) === CANCEL) return CANCEL;
    acct.keep?.(n, folder); // from here it is this run's: its folder is taken until it is saved or removed
    accountsAdded[n] = folder; current[n] = { ...inherited(h), ...Object.fromEntries(KEYS.filter((k) => draft[h]?.[k] !== undefined).map((k) => [k, draft[h][k]])) };
    draft[n] = { ...current[n], enabled: true };
    candidates.splice(Math.max(candidates.indexOf(h), ...candidates.map((x, i) => (isAccount(x) && of(x) === h ? i : -1))) + 1, 0, n);
    sync(); // its first question starts from what it takes from its harness, as every later one does
    ui.line(`${label(n)} is signed in from ${folder}. It starts with ${HARNESSES[h].label}'s settings, model and effort included: change those under Subscriptions.`, { dim: true });
    // Asked now: what usually differs between two accounts of one harness. Its everyday model and effort stay its harness's
    // until changed, so answering nothing writes nothing of its own.
    const v = await fields(n, ["hardest", "byLevel", "reserve", "use"]);
    return v === CANCEL ? CANCEL : n;
  };
  // Taking an account out of routr: its entry goes, and its folder and sign-in stay as they are. One added in this run
  // is simply not written.
  const removed: string[] = [], removedFolder: Record<string, string | undefined> = {};
  const removeAccount = async (n: string) => {
    const go = await ui.confirm({ message: `Remove ${label(n)} from routr? ${ui.style.dim(`(routr stops using it: ${folderOf(n)} and its sign-in stay as they are)`)}`, initial: false });
    if (go !== true) return go;
    candidates.splice(candidates.indexOf(n), 1);
    removedFolder[n] = folderOf(n);
    if (accountsAdded[n]) delete accountsAdded[n]; else removed.push(n);
    // Nothing of it is left in this run: its name (one added here) and its folder can be used again.
    delete current[n]; delete draft[n]; delete touched[n]; acct?.drop?.(n);
    return true;
  };
  // A first run offers it after the subscriptions are chosen, as a list with "no" first: one line per harness that can
  // have another account.
  const askAccounts = async () => {
    tellUnread();
    if (!acct || !multi.length) return "done";
    for (;;) {
      const v = await ui.select({ message: `Do you have another ${multi.map((h) => HARNESSES[h].label).join(" or ")} subscription to use too? ${ui.style.dim("(a second login of the same harness, kept in a folder of its own)")}`, initial: "no",
        options: [{ value: "no", label: "No, carry on" }, ...multi.map((h) => ({ value: h, label: addLabel(h) }))] });
      if (v === CANCEL || v === BACK) return v;
      if (v === "no") return "done";
      if (await askAccount(v) === CANCEL) return CANCEL;
    }
  };

  // Both preview and save compare an account with what it inherits after this run's harness edits.
  const compare = (n: string) => {
    const account = isAccount(n), own = account ? ownOf(n) : {};
    const before = account ? { ...current[n], ...Object.fromEntries(KEYS.filter((k) => !Object.hasOwn(own, k)).map((k) => [k, fromHarness(n, k)])) } : current[n] ?? starter(n);
    return draftChanges({ before, now: draft[n], account, added: !current[n], takesEffort: TAKES_EFFORT.includes(n), touched: touched[n], unheldWas }, ui.glyphs.arrow);
  };
  // What would change, one line each: the review, and the count on the menu.
  const teamChoices = new Map<string, TeamChoice>();
  const leads = [...teams.keys()];
  // What saving leaves a harness as: the person's choice here, else on for a registration that is due on an enabled
  // subscription, else what it is now.
  const teamOutcome = (n: string) => teamChoices.get(n) ?? (teams.get(n) === "not registered yet" && draft[n]?.enabled ? "on" : teams.get(n)!);
  const teamChanges = () => leads.filter(n => teamOutcome(n) !== teams.get(n));
  // Skipping for this run is for registrations setup proposes itself; a choice the person made here they can change.
  const proposedOnly = () => teamChanges().length > 0 && !teamChoices.size;
  const teamLabel = (n: string) => `${label(n)} ${teamOutcome(n)}${teamOutcome(n) !== teams.get(n) ? " when you save" : ""}`;
  const teamSummary = () => unavailable ?? (leads.length ? leads.map(teamLabel).join(" · ")
    : `not available: needs ${leadHarnesses().map(n => H(n).label).join(" or ")} installed and signed in on its default account`);
  const askTeams = async () => {
    for (let n: string | typeof BACK | typeof CANCEL = leads[0]!;;) {
      n = await ui.select<string | typeof BACK>({ message: "Local teams", initial: n, options: [
        ...leads.map(name => ({ value: name, label: teamLabel(name) })), { value: BACK, label: "Back" }] });
      if (n === CANCEL || n === BACK) return n;
      // Setup proposes and changes nothing for a harness whose state it could not read or whose last change did not
      // finish: that harness's own team command says what is wrong, and finishes a removal.
      if (teams.get(n) === "needs attention") { ui.note(`Local teams for ${label(n)}`, [problems.get(n) ?? `A change to its team registration did not finish. Run routr team disable ${n}: it removes what is left or says what to check. Then turn it on here.`]); continue; }
      const review = leadHarness(n)?.review;
      const choice = await ui.select<TeamChoice | typeof BACK>({ message: `Local teams for ${label(n)}`, initial: teamOutcome(n) === "off" ? "off" : "on", options: [
        { value: "on", label: "On", hint: `routr's hooks and tool server in its settings${review ? ` (${review})` : ""}` },
        { value: "off", label: "Off", hint: "stays off on later setup runs" }, { value: BACK, label: "Back" }] });
      if (choice === CANCEL) return CANCEL;
      if (choice === BACK) continue;
      // The state it already has is no change; anything else is the person's own choice, applied when they save.
      if (choice === teams.get(n)) teamChoices.delete(n); else teamChoices.set(n, choice);
    }
  };
  const changes = () => {
    const out: string[] = [];
    for (const n of candidates) {
      const now = draft[n];
      // Its harness with no entry yet gets one, which the account's unanswered settings are read from: said, with them.
      if (accountsAdded[n] && !file[of(n)] && !draft[of(n)] && !out.some((l) => l.startsWith(`${H(n).label}: `))) out.push(`${H(n).label}: added for its account · ${describe(of(n), { ...starter(of(n)), enabled: true })}`);
      if (accountsAdded[n]) out.push(`${label(n)}: added, signed in from ${accountsAdded[n]}`);
      if (!current[n]) { out.push(`${label(n)}: ${now.enabled || levelModelSummary(now.by_level) ? `added · ${describe(n, now)}` : "added, turned off"}`); continue; }
      for (const line of compare(n).lines) out.push(`${label(n)}: ${line}`);
      for (const [level, a, b] of levelChanges(n)) out.push(`${label(n)}: ${level} model ${levelModelLabel(a)} ${ui.glyphs.arrow} ${levelModelLabel(b)}`);
    }
    for (const n of teamChanges()) {
      const review = leadHarness(n)?.review;
      const action = teamOutcome(n) === "off"
        ? teams.get(n) === "on" ? "off: removes routr's hooks and tool server from its settings" : "off: remembers your choice without registering"
        : `on: adds routr's hooks and tool server to its settings${review ? ` (${review})` : ""}`;
      out.push(`${label(n)} · local teams ${action}`);
    }
    for (const n of removed) out.push(`${H(n).label} · ${accountName(n)!.short}: removed from routr (its folder ${removedFolder[n]} is left as it is)`);
    if (answers.telemetry !== undefined) out.push(`telemetry: ${answers.telemetry ? "on" : "off"}`);
    if (answers.otel?.on) out.push("OpenTelemetry export: on");
    if (answers.channel && answers.channel !== channelNow) out.push(`update channel: ${channelNow} ${ui.glyphs.arrow} ${answers.channel}`);
    const taken = repair ? `, and ${repair} ${repair === 1 ? "entry" : "entries"} routr cannot use ${repair === 1 ? "is" : "are"} taken out of the file` : "";
    if (answers.decision && decisionLabel(answers.decision) !== decisionLabel(decisionNow)) out.push(`decision model: ${decisionLabel(decisionNow)} ${ui.glyphs.arrow} ${decisionLabel(answers.decision)}${taken}`);
    else if (answers.decision && repair) out.push(`decision model: stays ${decisionLabel(decisionNow)}${taken}`);
    return out;
  };
  const rebuilt = () => (rebuild && config ? rebuildChanges(rebuild, config, r, ui.glyphs.arrow) : []);
  // The end of the run: what changed, then the usual way out. Save is the default; nothing is written before it.
  // A rebuild says what it changes itself first, then what was answered: together, all that saving changes.
  const finish = async () => {
    const list = changes(), redone = rebuilt();
    if (!list.length && !redone.length) return "nothing";
    if (rebuild) {
      ui.note("What --force changes", redone.length ? redone : ["nothing: the file keeps every setting it has"]);
      ui.note("Your changes", list.length ? list : ["none"]);
    } else ui.note("Your changes", list);
    return ui.select({ message: "Save your changes?", initial: "write", options: [
      { value: "write", label: "Save and exit", hint: config ? "the old file is kept as config.json.bak" : undefined },
      ...(proposedOnly() ? [{ value: "defer", label: "Skip teams this time", hint: "save any other changes and exit" }] : []),
      { value: "back", label: "Go back" }, { value: "quit", label: "Exit without saving" }] });
  };

  // First run: every step in order; Esc steps back.
  const full = async () => {
    const steps = ["choose", "settings", "accounts", "shares", "extras", "finish"];
    for (let s = 0; s < steps.length;) {
      let v;
      if (steps[s] === "choose") v = await choose();
      else if (steps[s] === "settings") {
        v = "done";
        for (const n of candidates.filter((x) => draft[x].enabled && signedIn(x) && !accountsAdded[x])) { v = await fields(n, walkFields(n)); if (v !== "done") break; } // an account added in this run was asked its settings then
      } else if (steps[s] === "accounts") v = await askAccounts();
      else if (steps[s] === "shares") v = await askShares(candidates.filter((x) => signedIn(x)));
      else if (steps[s] === "extras") v = await extras();
      else { v = await finish(); if (v === "back") { s = 0; continue; } if (v === "quit") return CANCEL; if (v === "write" || v === "defer" || v === "nothing") return v; }
      if (v === CANCEL) return CANCEL;
      // A rebuild with no subscription to ask about still says what it changes, and can be saved.
      if (v === "none") { if (!rebuild) return "none"; s = steps.indexOf("extras"); continue; }
      if (v === BACK) { s = Math.max(0, s - 1); continue; }
      s++;
    }
    return "write";
  };

  // Run again: what is set, then a menu, until the person writes or leaves.
  const menu = async () => {
    const wide = Math.max(12, ...candidates.map((n) => label(n).length));
    ui.note("Your settings", [...candidates.map((n) => `${label(n).padEnd(wide)} ${current[n] ? describe(n, draft[n]) : "detected, not set up yet"}${signedIn(n) ? "" : ` · ${signInOf(n)}`}`),
      ...waiting.map((n) => `${label(n).padEnd(wide)} ${signInOf(n)}`), `${"Decisions".padEnd(wide)} ${decisionLabel(answers.decision ?? decisionNow)}${answers.decision && decisionLabel(answers.decision) !== decisionLabel(decisionNow) ? " (not saved yet)" : ""}`, `${"Updates".padEnd(wide)} ${channelNow} channel`,
      `${"Local teams".padEnd(wide)} ${teamSummary()}`]);
    for (;;) {
      const pending = changes().length, registering = teamChanges().length;
      const v = await ui.select({ message: "What would you like to do?", initial: "one", options: [
        { value: "one", label: "Subscriptions", hint: acct && multi.length ? `change one's settings, or add another ${multi.map((h) => HARNESSES[h].label).join(" or ")} account` : "change a subscription's settings" },
        { value: "choose", label: "Choose which subscriptions routr uses", hint: "turn one on or off" },
        ...(telemetry ? [{ value: "extras", label: "Anonymous outcomes (telemetry)" }] : []),
        { value: "channel", label: "Update channel", hint: `${answers.channel ?? channelNow}: stable releases, or beta builds too` },
        { value: "decision", label: "Decision model", hint: decisionLabel(answers.decision ?? decisionNow) },
        { value: "all", label: "Walk through everything" },
        { value: "otel", label: "OpenTelemetry export", hint: "send to your own endpoint (routr setup --otel-off stops it)" },
        // With no lead harness to choose for, "Your settings" already says why: an item here could only repeat it.
        ...(leads.length ? [{ value: "teams", label: "Local teams", hint: `leads and workers in one Git project exchange questions · ${teamSummary()}` }] : []),
        pending ? { value: "save", label: `${registering ? "Review changes" : "Save and exit"} (${pending} change${pending === 1 ? "" : "s"})` } : { value: "done", label: "Exit" },
        ...(pending ? [pending === registering && proposedOnly() ? { value: "defer", label: "Exit and skip teams this time" }
          : { value: "quit", label: "Exit without saving" }] : [])] });
      if (v === "defer") return "defer";
      if (v === CANCEL || v === "quit") return CANCEL;
      if (v === "done" || (v === BACK && !pending)) return "nothing";
      if (v === "save" && !registering) { ui.note("Saving", changes()); return "write"; }
      // Esc with changes not saved: the same way out as at the end of a first run, so nothing is lost by accident.
      if (v === BACK || v === "save") { const w = await finish(); if (w === "write" || w === "defer") return w; if (w === "quit" || w === CANCEL) return CANCEL; continue; }
      if (v === "choose") { const c = await choose(); if (c === CANCEL) return CANCEL; if (Array.isArray(c)) { const added = c.filter((x) => !current[x]); for (const n of added) if (await fields(n, walkFields(n)) === CANCEL) return CANCEL; if (await askShares(added) === CANCEL) return CANCEL; } continue; }
      if (v === "teams") { if (await askTeams() === CANCEL) return CANCEL; continue; }
      if (v === "extras") { if (await extras() === CANCEL) return CANCEL; continue; }
      if (v === "otel") { if (await askOtel() === CANCEL) return CANCEL; continue; }
      if (v === "channel") { if (await askChannel() === CANCEL) return CANCEL; continue; }
      if (v === "decision") { const d = await askDecision(ui, answers.decision ?? decisionNow); if (d === CANCEL) return CANCEL; if (Array.isArray(d)) answers.decision = d; continue; }
      if (v === "all") { const f = await full(); if (f === CANCEL) return CANCEL; if (f === "write" || f === "defer") return f; continue; }
      // Nested like any settings menu: a subscription, then its settings, each with its value now. Changing one comes
      // back to the same list with the new value; Back (or Esc) goes up one level, to the subscriptions, then the menu.
      let n = candidates[0];
      for (;;) {
        // The list is where an account is added too: one line per harness that can have another, after the subscriptions.
        tellUnread();
        const adds = acct ? multi.map((h) => ({ value: `+${h}`, label: addLabel(h), hint: "another subscription of it, signed in from a folder of its own" })) : [];
        const picked = await ui.select<string | typeof BACK>({ message: "Subscriptions", initial: candidates.includes(n) ? n : candidates[0], options: [
          ...candidates.map((x) => ({ value: x, label: listed(x), hint: signedIn(x) ? describe(x, draft[x]) : `${describe(x, draft[x])} · ${signInOf(x)}` })), ...adds, { value: BACK, label: "Back" }] });
        if (picked === CANCEL) return CANCEL;
        if (picked === BACK) break;
        if (picked.startsWith("+")) { const a = await askAccount(picked.slice(1)); if (a === CANCEL) return CANCEL; if (typeof a === "string" && accountsAdded[a]) { if (await askShares([a]) === CANCEL) return CANCEL; n = a; } continue; }
        n = picked;
        if (!signedIn(n) && isAccount(n) && acct) {
          // An account that is not signed in has no settings to walk, and can still be signed in here or taken out.
          const here = r.harnesses[of(n)]?.installed && acct.signIn;
          const what = await ui.select({ message: r.harnesses[of(n)]?.installed ? `${label(n)} is not signed in` : `${label(n)}: ${signInOf(n)}`, initial: here ? "signin" : BACK, options: [
            ...(here ? [{ value: "signin", label: "Sign in now", hint: `${H(n).label}'s own sign-in runs here, for ${folderOf(n)}` }] : []),
            { value: "remove", label: "Remove this account from routr", hint: "its folder stays as it is" }, { value: BACK, label: "Back" }] });
          if (what === CANCEL) return CANCEL;
          if (what === "remove") { if (await removeAccount(n) === CANCEL) return CANCEL; }
          else if (what === "signin") {
            const folder = folderOf(n);
            if (!folder) { ui.line("This account has no folder to sign in from."); continue; }
            await handOff(() => acct.signIn!(n, folder)); ui.line("");
            const no = await acct.check(n, folder);
            if (no) ui.line(`${label(n)}: ${no.signedOut ? `${folderOf(n)} is still not signed in` : no.why}`); else { signedNow.add(n); ui.line(`${label(n)} is signed in.`, { dim: true }); if (await offerOpen(n, label(n), folder) === CANCEL) return CANCEL; }
          }
          continue;
        }
        if (!signedIn(n)) { ui.line(`${label(n)}: ${signInOf(n)}, then change its settings here.`, { dim: true }); continue; }
        let f: string | Navigation = "model";
        for (;;) {
          const now = { model: draft[n].default_model || "left to the lead agent", effort: effortInModel(of(n), draft[n].default_model) ? `${effortInModel(of(n), draft[n].default_model)}, from the model id` : draft[n].default_effort ?? "not set", hardest: read(n).hardest_work, byLevel: levelModelSummary(draft[n].by_level) || "none", reserve: pct(read(n).reserve), use: useOf(n), share: read(n).share ?? "none" };
          f = await ui.select<string | typeof BACK>({ message: `${label(n)}: which setting?`, initial: f, options: [
            ...fieldsOf(n).map((k) => ({ value: k, label: FIELDS[k], hint: String(now[k as keyof typeof now]) })),
            ...(isAccount(n) ? [{ value: "remove", label: "Remove this account from routr", hint: "its folder and sign-in stay as they are" }] : []),
            { value: BACK, label: "Back" }] });
          if (f === CANCEL) return CANCEL;
          if (f === BACK) break;
          if (f === "remove") { const gone = await removeAccount(n); if (gone === CANCEL) return CANCEL; if (gone === true) break; f = "model"; continue; }
          if (await ask[f](n) === CANCEL) return CANCEL; // Esc inside a setting keeps its value and comes back here
        }
      }
    }
  };

  const outcome = config && !rebuild ? await menu() : await full();
  if (outcome === CANCEL) return CANCEL;
  // In the flags' shape, so setup applies them as it applies --model, --effort, --hardest, --reserve, --enable/--disable.
  // Each setting is sent from the draft as it stands, against what setup writes without it: an answer given and then
  // taken back or cleared is sent as what it ends as, or not at all.
  const { otel, ...given } = answers;
  const out: Selections = { teamChoices, models: {}, efforts: {}, byLevel: Object.fromEntries(LEVELS.map((level) => [level, {}])), hardest: {}, reserves: {}, switches: {}, uses: {}, shares: {}, accounts: { ...accountsAdded }, removeAccounts: [...removed], ...given,
    ...(otel?.on ? { otelEndpoint: otel.endpoint } : {}), ...(outcome === "defer" && { deferTeams: true }),
    write: outcome === "write" || outcome === "defer" && (!config || !!rebuild || changes().length > teamChanges().length) };
  if (out.channel === channelNow) delete out.channel; // as --channel: only a change is applied
  if (out.decision && decisionLabel(out.decision) === decisionLabel(decisionNow) && !repair) delete out.decision; // as --decision
  sync();
  for (const n of candidates) {
    for (const [level, , entry] of levelChanges(n)) out.byLevel[level][n] = entry ?? "off";
    for (const [group, value] of Object.entries(compare(n).writes)) out[group as Change][n] = value;
  }
  return out;
}
