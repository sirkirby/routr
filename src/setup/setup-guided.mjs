// `routr setup` for a person at a terminal: a guided flow that only COLLECTS choices and hands them back in the shape
// the flags take (models, efforts, hardest, reserves, switches), so setup applies them with the same code an agent's
// `--yes` run uses, and the two can never disagree. Nothing is written here; the review screen comes before any write.
// First run: which subscriptions routr may use, then one screen of settings for each. Run again: a summary of what is
// set and a menu to change one thing (aws configure's "Enter keeps the current value"), or to walk everything.
import { accountName, effortInModel, HARNESSES, newAccountName, reportWhy, TAKES_EFFORT } from "../harnesses/harnesses.mjs";
import { configDirOf } from "../platform/state-files.mjs";
import { LEVELS } from "../advice/questions.mjs";
import { BACK, CANCEL } from "../cli/tui.mjs";
import { NOTICE } from "../observability/telemetry.mjs";
import { LEVEL_MEANING, modelWithEffort, RESERVE } from "../cli/wording.mjs";
import { DEFAULTS, HOLDS, isSettings, isShare, levelModels, sameLevelModel, SHARE_MAX, SUB_DEFAULTS, UPDATE_CHANNELS } from "./config.mjs";
import { decisionSettings, decisionTargets, modelsHere, PROVIDER_NAMES, PROVIDERS } from "../advice/providers.mjs";
import { otelEndpoint } from "../observability/otel.mjs";

const LEAVE = ""; // "leave the model to the lead agent": no default_model
const SKIP = Symbol("skip"); // a question does not apply
const NO_SHARE = "none"; // no launch share: the account counts as 1 beside one that has a share
const PRESETS = [0, 0.1, 0.2, 0.25, 0.3, 0.5];
const pct = (x) => `${Number((x * 100).toPrecision(12))}%`; // as it is, less floating-point noise: a reserve of 0.104 is 10.4%, not 10%
const FIELDS = { model: "Everyday model", effort: "Everyday effort", hardest: "Hardest work", reserve: "Reserve", use: "Account use", share: "Launch share", byLevel: "Models by work level" };
const levelModelLabel = (entry) => entry ? modelWithEffort(entry.model, entry.effort) : "no entry";
const levelModelSummary = (table) => LEVELS.filter((level) => table?.[level]).map((level) => `${level} ${levelModelLabel(table[level])}`).join(", ");
// Esc goes to the previous visible question, including across a question that does not apply.
async function walk(questions) {
  for (let i = 0, step = 1; i >= 0 && i < questions.length; i += step) {
    const answer = await questions[i]();
    if (answer === CANCEL) return CANCEL;
    if (answer !== SKIP) step = answer === BACK ? -1 : 1;
    if (i + step < 0) return BACK;
  }
  return "done";
}

// Which decision model reads each brief: every model routr has measured that runs on this machine, with what it needs
// and how it did on routr's own items (providers.mjs, `hint`). Returns a list of { provider, model }, BACK or CANCEL.
export const decisionLabel = (d) => Array.isArray(d) ? d.map(decisionLabel).join(" then ") : `${PROVIDERS[d.provider].label} · ${d.model}`;
export async function askDecision(ui, now) {
  const current = Array.isArray(now) ? now : [now];
  const options = PROVIDER_NAMES.flatMap((p) => modelsHere(p).map((m) => ({ value: `${p}\u0000${m}`, label: `${PROVIDERS[p].label} · ${m}`, hint: PROVIDERS[p].models[m].hint })));
  const v = await ui.select({ message: `Which decision model reads each brief? ${ui.style.dim("(first choice; local models are tried after hosted models)")}`, initial: `${current[0].provider}\u0000${current[0].model}`, options });
  if (typeof v !== "string") return v;
  // The saved backup stands as the choice only where it is offered: not when it was just chosen as the first.
  const others = options.filter((o) => o.value !== v), saved = current[1] ? `${current[1].provider}\u0000${current[1].model}` : "none";
  const backup = await ui.select({ message: "Optional backup decision model?", initial: others.some((o) => o.value === saved) ? saved : "none",
    options: [{ value: "none", label: "No backup" }, ...others] });
  if (typeof backup !== "string") return backup;
  const chosen = [v, ...(backup === "none" ? [] : [backup])].map((value) => { const [provider, model] = value.split("\u0000"); return { provider, model }; });
  // The two questions cover a first model and one backup. A longer saved list whose first two are kept keeps the rest.
  const same = current.length > 2 && chosen.length === 2 && chosen.every((c, i) => c.provider === current[i].provider && c.model === current[i].model);
  return same ? [...chosen, ...current.slice(2).map(({ provider, model }) => ({ provider, model }))] : chosen;
}

// A subscription's settings as routr reads them. A hardest work, reserve, account use or launch share its entry does
// not hold (null, misspelt, a reserve in quotes or above 1, a share of 0) is routr's default, as the config loader
// reads it: what the lists and each question's starting answer show, since that is what work is sent on. The review
// and the save are of the file as it is written.
const asRead = (s) => ({ ...s, hardest_work: HOLDS.hardest_work(s.hardest_work) ? s.hardest_work : SUB_DEFAULTS.hardest_work, reserve: HOLDS.reserve(s.reserve) ? s.reserve : SUB_DEFAULTS.reserve,
  use: HOLDS.use(s.use) ? s.use : SUB_DEFAULTS.use, share: isShare(s.share) ? s.share : SUB_DEFAULTS.share });
// One line per subscription: what it runs and what it takes.
export const describe = (n, entry) => {
  const s = asRead(entry), byLevel = levelModelSummary(s.by_level);
  const settings = s.enabled === false ? "off (settings kept)"
    : `${modelWithEffort(s.default_model || "model left to the lead agent", s.default_effort)} · ${s.hardest_work} work · reserve ${pct(s.reserve)}${s.use ? ` · ${s.use} use` : ""}${s.share != null ? ` · share ${s.share}` : ""}`;
  return byLevel ? `${settings} · ${byLevel}` : settings;
};

// A harness setup can take settings for: installed and signed in, or signed out on its own with an extra account signed
// in, which takes its settings.
export const takesSettings = (r, n) => r.harnesses[n]?.installed && (r.harnesses[n].signed_in || Object.values(r.accounts ?? {}).some((a) => a.harness === n && a.signed_in));
// A setting's value on a review line. One the file holds that routr does not read (a misspelt level, a reserve in
// quotes, a share of 0) is said as it is written, so it is not taken for the value it resembles. A reserve that is
// missing or null is said as the 0% routr reads.
const readable = (k, v) => v == null || (Object.hasOwn(HOLDS, k) ? HOLDS[k](v) : k === "share" ? isShare(v) : typeof v === "string");
const said = (k, v) => (!readable(k, v) ? JSON.stringify(v) : k === "reserve" ? pct(v ?? 0) : String(v ?? "none"));
// Why a harness or an extra account cannot be used now, from the inspection `r`.
const signInText = (r, n) => (!Object.hasOwn(HARNESSES, n) ? r.accounts?.[n]?.sign_in ?? "not signed in" : r.harnesses[n]?.installed ? r.harnesses[n].sign_in ?? "not signed in" : reportWhy(r, n));
// What a rebuild itself changes from the file as it was, before any answer or flag: each everyday model, effort,
// hardest work and reserve that goes back to the suggestion, each subscription it adds or no longer writes, and any
// other setting it does not keep. A setting is compared as it reads: one left out reads as routr's default, so
// `enabled: true` going is no change. `rebuild` is the file as it was and what was already said of it (setup.mjs),
// `config` the rebuild baseline. The guided review shows it, and a forced run with flags says it: one list.
const REBUILT = [["default_model", "everyday model"], ["default_effort", "everyday effort"], ["hardest_work", "hardest work"], ["reserve", "reserve"]];
export function rebuildChanges(rebuild, config, r, arrow = "→") {
  const file = config?.subscriptions ?? {};
  const out = [...rebuild.said ?? []], before = rebuild.file.subscriptions ?? {}, named = (n) => (Object.hasOwn(HARNESSES, n) ? HARNESSES[n].label : n), json = (v) => JSON.stringify(v ?? null);
  for (const [n, entry] of Object.entries(before)) {
    if (!Object.hasOwn(file, n)) { out.push(`${named(n)}: no longer in the file${isSettings(entry) ? ", with its settings" : ""}${Object.hasOwn(HARNESSES, n) ? ` (${signInText(r, n)})` : ""}`); continue; }
    const was = isSettings(entry) ? entry : {}, now = file[n];
    for (const [k, what] of REBUILT) if ((was[k] ?? null) !== (now[k] ?? null)) out.push(`${named(n)}: ${what} back to the suggestion, ${said(k, was[k])} ${arrow} ${said(k, now[k])}`);
    // A setting written as null is the same as one left out; a key that is no setting is gone whatever it held.
    const dropped = Object.keys(was).filter((k) => !REBUILT.some(([x]) => x === k) && (json(was[k] ?? SUB_DEFAULTS[k]) !== json(now[k] ?? SUB_DEFAULTS[k]) || (!Object.hasOwn(SUB_DEFAULTS, k) && !Object.hasOwn(now, k))));
    if (dropped.length) out.push(`${named(n)}: ${dropped.join(", ")} not kept`);
  }
  for (const n of Object.keys(file)) if (!Object.hasOwn(before, n)) out.push(`${named(n)}: added · ${describe(n, file[n])}`);
  const known = (k) => k === "otel" || Object.hasOwn(DEFAULTS, k); // the settings routr reads at the top of the file
  const top = Object.keys(rebuild.file).filter((k) => k !== "subscriptions" && (json(rebuild.file[k]) !== json(config[k]) || (!known(k) && !Object.hasOwn(config, k))));
  for (const k of top) out.push(`${k} ${json(rebuild.file[k])}: ${!Object.hasOwn(config, k) || config[k] === undefined ? "not kept" : `back to routr's default, ${json(config[k])}`}`);
  return out;
}

// `r` is doctor's inspection, `config` the file as it is (null on a first run). `efforts(n, model)` lists a harness's
// levels for a model. Returns the choices, or CANCEL when the person quits without writing.
// `rebuild`: on a rebuild (--force over an existing file), `file`, the file as it was, and `said`, what setup says the
// rebuild does that comparing the two cannot show (a key renamed, a file that was not JSON); `config` is then the
// rebuild baseline, what setup writes when nothing is answered (setup.mjs). Every question is walked, as on a first run, and starts from
// the baseline, every change is a change from it, and the review says first what the rebuild itself changes from the
// file, then what was answered.
export async function guided({ ui, r, config, efforts, telemetry = false, decided = null, accounts: acct = null, rebuild = null }) {
  const file = config?.subscriptions ?? {};
  // An extra account is a subscription here like any other, named <harness>-<name> and asked the same questions. What
  // it has now is its harness's settings with its own over them, as the config is read, so only a setting the person
  // makes differ from its harness's is written for it. `accountsAdded`: accounts added in this run, with their folder.
  const of = (n) => (Object.hasOwn(HARNESSES, n) ? n : accountName(n).harness), H = (n) => HARNESSES[of(n)];
  const label = (n) => (Object.hasOwn(HARNESSES, n) ? HARNESSES[n].label : `${H(n).label} · ${accountName(n).short}`);
  const without = (o, keys) => Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => !keys.includes(k)));
  const inherited = (h) => without(file[h], ["accounts", "enabled"]);
  // What an account states itself. A use, hardest work or reserve it does not hold (null, a reserve in quotes) is read
  // as its harness's, so it is not one of them: asked, compared and written as a setting left out (a null model,
  // effort or share is none of its own).
  const holds = (k, v) => !Object.hasOwn(HOLDS, k) || HOLDS[k](v); // any other key is held as written
  const own = (h, short) => { const e = file[h]?.accounts?.[short]; return e && typeof e === "object" ? Object.fromEntries(Object.entries(e).filter(([k, v]) => holds(k, v))) : {}; };
  // The rows: each harness's own entry, then the extra accounts routr reads under it. An entry of the file under any
  // other name (a misspelt harness, an account written beside its harness) is none routr can set up, as setup's flags
  // refuse its name: it is not a row, and a save gives it no settings.
  const current = Object.fromEntries(Object.entries(file).filter(([n]) => Object.hasOwn(HARNESSES, n))), accountsAdded = {};
  for (const h of Object.keys(HARNESSES)) for (const short of Object.keys(file[h]?.accounts ?? {})) {
    if (!r.accounts?.[`${h}-${short}`]) continue; // one routr left out (doctor says why) is not offered
    current[`${h}-${short}`] = { ...inherited(h), ...without(own(h, short), ["folder"]) };
  }
  const isAccount = (n) => !Object.hasOwn(HARNESSES, n);
  // What an account states itself, and what the person answered for it in this run (`touched`). Every other setting
  // of its is its harness's as it stands NOW, changes made to the harness in this run included (`sync`), so the
  // lists and the review show what will be read back, and an answer that matches the harness's old value is kept
  // when the harness moves.
  const KEYS = ["default_model", "default_effort", "hardest_work", "reserve", "use", "share"];
  const ownOf = (n) => { const a = accountName(n); return own(a.harness, a.short); };
  const touched = {}, stated = (n, k) => touched[n]?.has(k) || Object.hasOwn(ownOf(n), k);
  // A harness with no entry yet (signed out on its default folder) gets the starter one when its account is saved:
  // the account is shown and compared against that.
  const starter = (h) => ({ ...HARNESSES[h].suggested, ...(TAKES_EFFORT.includes(h) ? { default_effort: HARNESSES[h].suggested.default_effort ?? "medium" } : {}) });
  const harnessNow = (n, k) => (draft[of(n)] ?? file[of(n)] ?? starter(of(n)))[k];
  // What an account takes from its harness. A use, hardest work or reserve the harness does not hold is what will be
  // read there: the suggestion the write fills a missing hardest work or reserve with, else routr's default, since
  // the write leaves a null or any other value as it is.
  const fromHarness = (n, k) => { const v = harnessNow(n, k); if (k === "share") return isShare(v) ? v : SUB_DEFAULTS.share; return holds(k, v) ? v : v === undefined && k !== "use" ? H(n).suggested[k] : SUB_DEFAULTS[k]; };
  const baseByLevel = (n) => isAccount(n) ? levelModels(ownOf(n).by_level, levelModels(harnessNow(n, "by_level"))) : levelModels(current[n]?.by_level);
  const levelChanges = (n) => {
    const was = baseByLevel(n), now = draft[n].by_level;
    return LEVELS.filter((level) => !sameLevelModel(was?.[level], now?.[level])).map((level) => [level, was?.[level], now?.[level]]);
  };
  const sync = () => { for (const n of candidates) if (isAccount(n)) {
    for (const k of KEYS) if (!stated(n, k)) draft[n][k] = fromHarness(n, k);
    if (!touched[n]?.has("by_level")) draft[n].by_level = baseByLevel(n);
  } };
  const signedNow = new Set(); // accounts signed in from this screen, after the inspection found them signed out
  const signedIn = (n) => (isAccount(n) ? Boolean(accountsAdded[n]) || signedNow.has(n) || r.accounts?.[n]?.signed_in === true : takesSettings(r, n));
  // Each harness, then its accounts.
  const candidates = Object.keys(HARNESSES).flatMap((n) => [...(signedIn(n) || current[n] ? [n] : []), ...Object.keys(current).filter((x) => isAccount(x) && of(x) === n)]);
  // Installed but not signed in, and not set up: listed with what to run, never offered until the sign-in is done.
  // So is one that is not here while the tool it replaces is (the report's `before`): listed with what to do.
  const waiting = Object.keys(HARNESSES).filter((n) => !current[n] && (r.harnesses[n]?.installed ? !signedIn(n) : r.harnesses[n]?.before));
  const signInOf = (n) => signInText(r, n);
  // One set up but not signed in (or not installed) keeps its settings and can be turned off, but not turned on, and
  // its settings are not walked: the model list and the effort levels come from the harness, and asking a harness that
  // is not signed in can open its sign-in (signin.mjs).
  const locked = (n) => !signedIn(n) && !(current[n] && current[n].enabled !== false);
  // The working copy: what is set now, or the suggestions for a harness routr has not set up yet.
  // An existing subscription is drafted as it is (no effort suggested where none is set: that would be a change the
  // person did not make); `enabled` is computed last, the way loadConfig reads it.
  // A hardest work or reserve an entry does not hold. A run over the file as it is fills it with the suggestion when
  // it saves (setup's write), so the draft holds the suggestion and the review says the fill. A rebuild fills nothing:
  // its baseline is whole, but for an entry kept as it was, where a missing one reads as routr's default, is shown as
  // that, and is no change until answered otherwise; there, one written as null is one not held.
  // The write fills only a key that is missing, so a null stays as it is there.
  const unheld = (n, k) => (rebuild ? current[n][k] ?? SUB_DEFAULTS[k] : current[n][k] === undefined ? H(n).suggested[k] : current[n][k]), unheldWas = (k) => (rebuild && (k === "hardest_work" || k === "reserve") ? SUB_DEFAULTS[k] : undefined);
  const draft = Object.fromEntries(candidates.map((n) => [n, { ...(current[n] ? { ...current[n], hardest_work: unheld(n, "hardest_work"), reserve: unheld(n, "reserve") } : starter(n)),
    by_level: levelModels(current[n]?.by_level), enabled: current[n]?.enabled !== false }]));
  sync();
  const answers = {};
  const read = (n) => asRead(draft[n]); // what a list or a question's starting answer shows

  const chooseModel = (n, message, now, none) => {
    const list = r.harnesses[of(n)]?.models ?? [];
    const options = list.map((id) => ({ value: id, label: id }));
    // A list that is only a sample (Claude Code's aliases) does not mean an id off it has gone.
    if (now && !list.includes(now)) options.unshift({ value: now, label: now, hint: H(n).openList ? "current" : "current, not in the harness's list now" });
    return ui.search({ message, options, initial: now, pinned: [{ value: LEAVE, ...none }], typed: Boolean(H(n).openList) });
  };
  const effortOptions = (n, levels) => levels.map((l) => ({ value: l, label: l, hint: l === H(n).autoEffort ? H(n).autoEffortMeans : undefined }));
  // An effort already saved that the harness does not list for the model cannot be the choice shown: the question
  // says so, so the one shown in its place is not read as what was saved.
  const unlisted = (saved, levels, model) => (saved && !levels.includes(saved) ? ` ${ui.style.dim(`(${saved} is saved, and ${model ? `${model} does not list it` : "it is not listed"}: choose one that is)`)}` : "");
  // Each field is its own question; each returns BACK or CANCEL as the tui does.
  const ask = {
    model: async (n) => {
      const v = await chooseModel(n, `${label(n)}: everyday model ${ui.style.dim("(your agents start here and go up or down with the work)")}`,
        draft[n].default_model ?? LEAVE, { label: "leave it to the lead agent", hint: "no default" });
      if (typeof v === "string") {
        const moved = (v || null) !== (draft[n].default_model ?? null);
        draft[n].default_model = v || null;
        // A model that does not take the effort set gets one it does (medium where it can), before the list of changes is
        // shown: the same rule setup applies to --model, so what is shown is what is saved. Only for a model that
        // changed: the same one chosen again leaves the effort to its own question, which says when it is unlisted.
        const levels = moved && v && TAKES_EFFORT.includes(of(n)) && draft[n].default_effort ? await efforts(of(n), v) : null;
        if (levels?.length && !levels.includes(draft[n].default_effort)) draft[n].default_effort = levels.includes("medium") ? "medium" : levels[0];
        // An id that ends in an effort is that effort: no everyday effort is kept beside it, and none is asked.
        if (effortInModel(of(n), v) && draft[n].default_effort != null) draft[n].default_effort = null;
      }
      return v;
    },
    effort: async (n) => {
      if (!TAKES_EFFORT.includes(of(n)) || effortInModel(of(n), draft[n].default_model)) return SKIP;
      // A harness with no list of its levels (Grok Build) is asked in words: routr can check only that it is a word,
      // and what the harness does with a level its model does not take shows when a worker starts. An empty answer
      // keeps what is set, none included.
      if (!H(n).efforts) {
        const v = await ui.text({ message: `${label(n)}: everyday effort ${ui.style.dim(`(one word, a level its model takes, such as medium: ${H(n).label} lists none, so routr cannot check it; empty keeps it as it is)`)}`,
          initial: draft[n].default_effort ?? "", parse: (t) => { const s = t.trim().toLowerCase(); if (s && !/^[a-z]+$/.test(s)) throw new Error("a level is one word, such as medium"); return s; } });
        if (typeof v === "string" && v) draft[n].default_effort = v;
        return v;
      }
      const levels = await efforts(of(n), draft[n].default_model);
      if (!levels?.length) return SKIP;
      const now = levels.includes(draft[n].default_effort) ? draft[n].default_effort : levels.includes("medium") ? "medium" : levels[0];
      const v = await ui.select({ message: `${label(n)}: everyday effort${unlisted(draft[n].default_effort, levels, draft[n].default_model)}`, initial: now,
        options: effortOptions(n, levels) });
      if (typeof v === "string") draft[n].default_effort = v;
      return v;
    },
    byLevel: async (n) => {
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
          const v = await ui.select({ message: `${label(n)}: effort for ${level} work${unlisted(entry.effort, allowed, entry.model)}`, initial: allowed.includes(entry.effort) ? entry.effort : LEAVE, options });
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
    hardest: async (n) => {
      const v = await ui.select({ message: `${label(n)}: the hardest work routr may send there`, initial: read(n).hardest_work,
        options: LEVELS.map((l) => ({ value: l, label: l, hint: LEVEL_MEANING[l] })) });
      if (typeof v === "string") draft[n].hardest_work = v;
      return v;
    },
    reserve: async (n) => {
      const now = read(n).reserve;
      const options = [...new Set([...PRESETS, now])].sort((a, b) => a - b).map((x) => ({ value: x, label: pct(x), hint: x === 0 ? "hold nothing back" : undefined }));
      let v = await ui.select({ message: `${label(n)}: reserve ${ui.style.dim(`(${RESERVE.rule})`)}`, initial: now, options: [...options, { value: "other", label: "another share…" }] });
      if (v === "other") v = await ui.text({ message: `${label(n)}: reserve, 0 to 100%`, initial: pct(now),
        parse: (t) => { const s = String(t).trim(); if (s === pct(now)) return now; const x = s.endsWith("%") ? Number(s.slice(0, -1)) / 100 : Number(s) > 1 ? Number(s) / 100 : Number(s); if (!s || !Number.isFinite(x) || x < 0 || x > 1) throw new Error("a share from 0% to 100%"); return Number(x.toPrecision(12)); } }); // the share shown keeps the saved value, and a typed one its fraction of a percent, less floating-point noise
      if (typeof v === "number") draft[n].reserve = v;
      return v;
    },
  };
  const useOf = (n) => read(n).use ?? "normal";
  ask.use = async (n) => {
    const v = await ui.select({ message: `${label(n)}: how may routr use this account?`, initial: useOf(n), options: [
      { value: "normal", label: "Normal use", hint: "consider it for everyday work, including funded enterprise usage" },
      { value: "fallback", label: "Fallback", hint: "only once no normal account that can do the work has room" }] });
    // Visiting this setting is an explicit choice, even when it matches the default.
    if (typeof v === "string") draft[n].use = v;
    return v;
  };
  // Offer weights for normal metered pairs; ranking excludes caps with no usable room.
  // Inspection gives the class, not usable room: a weight can be configured before room returns.
  // Setup keeps an included reading; otherwise billing, then the observed class. A billing correction can hide
  // a metered budget here; ranking still counts its window.
  const reads = (n) => { const seen = (isAccount(n) ? r.accounts?.[n] : r.harnesses[n])?.usage_class; return seen === "included" ? seen : draft[n].billing ?? seen; };
  // An account added in this run was not read by the inspection, so its class is not known: it is asked its share
  // beside another metered account, and ranking counts the weight only once it reads metered.
  const sharer = (x) => draft[x].enabled && (reads(x) === "metered" || Boolean(accountsAdded[x])) && useOf(x) === "normal";
  const shares = (n) => sharer(n) && candidates.filter(sharer).length >= 2 && candidates.some((x) => sharer(x) && !accountsAdded[x]);
  ask.share = async (n) => {
    const now = read(n).share ?? NO_SHARE;
    const options = [...new Set([1, 2, 3, 4, 5, ...(now === NO_SHARE ? [] : [now])])].sort((a, b) => a - b).map((x) => ({ value: x, label: String(x) }));
    let v = await ui.select({ message: `${label(n)}: launch share ${ui.style.dim("(its weight in how you split launches between these accounts: 3 here and 1 on another is about three for every one)")}`,
      initial: now, options: [{ value: NO_SHARE, label: "no share", hint: "counts as 1 when another account in the ratio has one" }, ...options, { value: "other", label: "another weight…" }] });
    if (v === "other") v = await ui.text({ message: `${label(n)}: launch share, 1 to ${SHARE_MAX}`, initial: now === NO_SHARE ? "" : String(now),
      parse: (t) => { const x = Number(String(t).trim()); if (!/^\d+$/.test(String(t).trim()) || !isShare(x)) throw new Error(`a whole number from 1 to ${SHARE_MAX}`); return x; } });
    if (v === NO_SHARE) draft[n].share = null;
    else if (typeof v === "number") draft[n].share = v;
    return v;
  };
  // An answer for an account is its own from then on, whatever its harness's value is or becomes. A model answer can
  // move its effort too.
  const FIELD_KEY = { model: "default_model", effort: "default_effort", hardest: "hardest_work", reserve: "reserve", use: "use", share: "share" };
  for (const f of Object.keys(FIELD_KEY)) { const inner = ask[f]; ask[f] = async (n) => {
    const effort = draft[n].default_effort, v = await inner(n);
    if (isAccount(n) && v !== BACK && v !== CANCEL && v !== SKIP) { (touched[n] ??= new Set()).add(FIELD_KEY[f]); if (draft[n].default_effort !== effort) touched[n].add("default_effort"); }
    sync();
    return v;
  }; }
  const fieldsOf = (n) => Object.keys(FIELDS).filter((k) => (k !== "effort" || TAKES_EFFORT.includes(of(n))) && (k !== "share" || shares(n)));
  // Walking an account's settings asks the share last and separately (askShares): whether it applies depends on every
  // account's use, and a new metered account only becomes normal use when its own Account use is answered.
  const walkFields = (n) => ["model", "effort", "hardest", "byLevel", "reserve", "use"].filter((k) => fieldsOf(n).includes(k));
  const askShares = async (names) => {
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
  const fields = (n, list) => walk(list.map((field) => () => ask[field](n)));


  // Which subscriptions routr may hand work to. Unchecked, a new harness is kept, turned off, so it can be turned on later.
  // A harness not signed in says so on its own line of the list, so going back to this question does not repeat it.
  // With none that can be ticked (none there, or each signed out and off), it is not asked: it could not be answered.
  const open = (n) => !waiting.includes(n) && !locked(n);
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
  const channelNow = UPDATE_CHANNELS.includes(config?.update_channel) ? config.update_channel : "stable";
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
  const takesAccounts = (h) => HARNESSES[h].folder && r.harnesses[h]?.installed;
  const unread = (h) => { const a = file[h]?.accounts; return a != null && (typeof a !== "object" || Array.isArray(a) || Object.keys(a).some((short) => !r.accounts?.[`${h}-${short}`])); };
  const multi = Object.keys(HARNESSES).filter((h) => takesAccounts(h) && !unread(h));
  let toldUnread = false;
  const tellUnread = () => {
    if (toldUnread || !acct) return;
    toldUnread = true;
    for (const h of Object.keys(HARNESSES).filter((x) => takesAccounts(x) && unread(x)))
      ui.line(`${HARNESSES[h].label}: your settings file holds an account of it that routr cannot use, so no account is added here until that entry is corrected or deleted in the file (routr doctor says why)`, { dim: true });
  };
  // The folder an account is signed in from, as written: one added in this run, or the config's.
  const folderOf = (n) => { if (accountsAdded[n]) return accountsAdded[n]; const a = accountName(n), e = file[a.harness]?.accounts?.[a.short]; return e && typeof e === "object" ? e.folder : e; };
  // An account's line in a list: its folder beside its name, so two accounts of one harness can be told apart at a glance.
  const listed = (n) => (isAccount(n) && folderOf(n) ? `${label(n)} ${ui.style.dim(`(${folderOf(n)})`)}` : label(n));
  const addLabel = (h) => `+ Add another ${HARNESSES[h].label} account`;
  // Adding one, start to finish, without leaving setup: its name, its folder (suggested from the name), the harness's
  // own sign-in run here when the folder is not signed in and the person says yes, the harness opened once where a new
  // folder asks first-run questions, then the settings that usually differ. `acct` is setup's: `check` says why a
  // folder cannot be added (`signedOut`: only because it is not signed in), `signIn` and `open` run the harness in this
  // terminal and come back when it exits. routr starts a sign-in nowhere else, and only on that yes.
  const handOff = (run) => (ui.handOff ? ui.handOff(run) : run());
  // After a sign-in run here, for a harness whose new folder asks first-run questions: wherever the sign-in was run
  // from. Back or no leaves it signed in, with what is left to do said.
  const offerOpen = async (n, name, folder) => {
    const h = of(n);
    if (!HARNESSES[h].folder.firstRun || !acct.open) return null;
    const go = await ui.confirm({ message: `Open ${HARNESSES[h].label} in it once now? ${ui.style.dim(`(a new folder asks its first-run questions, and a worker stops at them: answer them, then quit ${HARNESSES[h].label} to come back here)`)}`, initial: true });
    if (go === CANCEL) return CANCEL;
    if (go === true) await handOff(() => acct.open(n, folder));
    else ui.line(`${name}: not opened. A worker there stops at ${HARNESSES[h].label}'s first-run questions until someone answers them once.`);
    return null;
  };
  const askAccount = async (h) => {
    const short = await ui.text({ message: `${HARNESSES[h].label}: a name for this account ${ui.style.dim(`(for example work or personal2: routr calls it ${h}-<name>)`)}`, initial: "",
      parse: (t) => { const v = String(t).trim(), n = `${h}-${v}`; if (!newAccountName(n)) throw new Error("a-z, 0-9, - and _, a letter or a digit first, and 32 characters at most with the harness's name"); if (removed.includes(n)) throw new Error(`${n} is being removed in this run: save, then add it again`); if (current[n] || Object.hasOwn(HARNESSES, n)) throw new Error(`${n} is already a subscription`); return v; } });
    if (typeof short !== "string") return short;
    const n = `${h}-${short}`, folder = await ui.text({ message: `Its folder ${ui.style.dim(`(where ${HARNESSES[h].label} keeps this login, apart from your others: Enter takes the one shown, or give one already signed in)`)}`, initial: `~/${HARNESSES[h].folder.default}-${short}`,
      parse: (t) => { const v = String(t).trim(); if (!configDirOf(v)) throw new Error("a full path, or one under ~/"); return v; } });
    if (typeof folder !== "string") return folder;
    let no = await acct.check(n, folder), fresh = false;
    if (no?.signedOut && acct.signIn) {
      const go = await ui.confirm({ message: `${folder} is not signed in yet. Sign in now? ${ui.style.dim(`(${HARNESSES[h].label}'s own sign-in runs here: sign in with the account this is for, and setup carries on when it is done)`)}`, initial: true });
      if (go === CANCEL || go === BACK) return go;
      if (go) {
        fresh = true; await handOff(() => acct.signIn(n, folder)); no = await acct.check(n, folder);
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
  const removed = [], removedFolder = {};
  const removeAccount = async (n) => {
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

  // A setting's value on a review line. One the file holds that routr does not read (a misspelt level, a reserve in
  // quotes, a share of 0) is said as it is written, so it is not taken for the value it resembles. A reserve that is
  // missing or null is said as the 0% routr reads; where the answer is 0% too, the line says none (`changes`): the
  // file changes there, and what routr reads does not.
  // What would change, one line each: the review, and the count on the menu.
  const changes = () => {
    const out = [];
    for (const n of candidates) {
      // An account is compared with what it would read without this run's answers for it: its own settings, else its
      // harness's as they now stand.
      const now = draft[n], was = isAccount(n) && current[n] ? { ...current[n], ...Object.fromEntries(KEYS.filter((k) => !Object.hasOwn(ownOf(n), k)).map((k) => [k, fromHarness(n, k)])) } : current[n];
      // Its harness with no entry yet gets one, which the account's unanswered settings are read from: said, with them.
      if (accountsAdded[n] && !file[of(n)] && !draft[of(n)] && !out.some((l) => l.startsWith(`${H(n).label}: `))) out.push(`${H(n).label}: added for its account · ${describe(of(n), { ...starter(of(n)), enabled: true })}`);
      if (accountsAdded[n]) out.push(`${label(n)}: added, signed in from ${accountsAdded[n]}`);
      if (!was) { out.push(`${label(n)}: ${now.enabled || levelModelSummary(now.by_level) ? `added · ${describe(n, now)}` : "added, turned off"}`); continue; }
      if ((was.enabled !== false) !== now.enabled) out.push(`${label(n)}: ${now.enabled ? "turned on" : "turned off (settings kept)"}`);
      for (const [k, what] of [["default_model", "model"], ["default_effort", "effort"], ["hardest_work", "hardest work"], ["reserve", "reserve"], ["use", "account use"], ["share", "launch share"]]) {
        // An account with no use of its own or its harness's reads normal, which is what the write compares its answer
        // with: said as none here, an answer of normal was a change on the review that the file never held.
        const unsaid = k === "use" && isAccount(n) ? "normal" : null, a = was[k] ?? unheldWas(k) ?? unsaid, b = now[k] ?? unsaid;
        if (a !== b) out.push(`${label(n)}: ${what} ${a == null && said(k, a) === said(k, b) ? "none" : said(k, a)} ${ui.glyphs.arrow} ${said(k, b)}`);
      }
      for (const [level, a, b] of levelChanges(n)) out.push(`${label(n)}: ${level} model ${levelModelLabel(a)} ${ui.glyphs.arrow} ${levelModelLabel(b)}`);
    }
    for (const n of removed) out.push(`${H(n).label} · ${accountName(n).short}: removed from routr (its folder ${removedFolder[n]} is left as it is)`);
    if (answers.telemetry !== undefined) out.push(`telemetry: ${answers.telemetry ? "on" : "off"}`);
    if (answers.otel?.on) out.push("OpenTelemetry export: on");
    if (answers.channel && answers.channel !== channelNow) out.push(`update channel: ${channelNow} ${ui.glyphs.arrow} ${answers.channel}`);
    const taken = repair ? `, and ${repair} ${repair === 1 ? "entry" : "entries"} routr cannot use ${repair === 1 ? "is" : "are"} taken out of the file` : "";
    if (answers.decision && decisionLabel(answers.decision) !== decisionLabel(decisionNow)) out.push(`decision model: ${decisionLabel(decisionNow)} ${ui.glyphs.arrow} ${decisionLabel(answers.decision)}${taken}`);
    else if (answers.decision && repair) out.push(`decision model: stays ${decisionLabel(decisionNow)}${taken}`);
    return out;
  };
  const rebuilt = () => (rebuild ? rebuildChanges(rebuild, config, r, ui.glyphs.arrow) : []);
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
      else { v = await finish(); if (v === "back") { s = 0; continue; } if (v === "quit") return CANCEL; if (v === "write" || v === "nothing") return v; }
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
      ...waiting.map((n) => `${label(n).padEnd(wide)} ${signInOf(n)}`), `${"Decisions".padEnd(wide)} ${decisionLabel(answers.decision ?? decisionNow)}${answers.decision && decisionLabel(answers.decision) !== decisionLabel(decisionNow) ? " (not saved yet)" : ""}`, `${"Updates".padEnd(wide)} ${channelNow} channel`]);
    for (;;) {
      const pending = changes().length;
      const v = await ui.select({ message: "What would you like to do?", initial: "one", options: [
        { value: "one", label: "Subscriptions", hint: acct && multi.length ? `change one's settings, or add another ${multi.map((h) => HARNESSES[h].label).join(" or ")} account` : "change a subscription's settings" },
        { value: "choose", label: "Choose which subscriptions routr uses", hint: "turn one on or off" },
        ...(telemetry ? [{ value: "extras", label: "Anonymous outcomes (telemetry)" }] : []),
        { value: "channel", label: "Update channel", hint: `${answers.channel ?? channelNow}: stable releases, or beta builds too` },
        { value: "decision", label: "Decision model", hint: decisionLabel(answers.decision ?? decisionNow) },
        { value: "all", label: "Walk through everything" },
        { value: "otel", label: "OpenTelemetry export", hint: "send to your own endpoint (routr setup --otel-off stops it)" },
        pending ? { value: "save", label: `Save and exit (${pending} change${pending === 1 ? "" : "s"})` } : { value: "done", label: "Exit" },
        ...(pending ? [{ value: "quit", label: "Exit without saving" }] : [])] });
      if (v === CANCEL || v === "quit") return CANCEL;
      if (v === "done" || (v === BACK && !pending)) return "nothing";
      if (v === "save") { ui.note("Saving", changes()); return "write"; }
      // Esc with changes not saved: the same way out as at the end of a first run, so nothing is lost by accident.
      if (v === BACK) { const w = await finish(); if (w === "write") return "write"; if (w === "quit" || w === CANCEL) return CANCEL; continue; }
      if (v === "choose") { const c = await choose(); if (c === CANCEL) return CANCEL; if (Array.isArray(c)) { const added = c.filter((x) => !current[x]); for (const n of added) if (await fields(n, walkFields(n)) === CANCEL) return CANCEL; if (await askShares(added) === CANCEL) return CANCEL; } continue; }
      if (v === "extras") { if (await extras() === CANCEL) return CANCEL; continue; }
      if (v === "otel") { if (await askOtel() === CANCEL) return CANCEL; continue; }
      if (v === "channel") { if (await askChannel() === CANCEL) return CANCEL; continue; }
      if (v === "decision") { const d = await askDecision(ui, answers.decision ?? decisionNow); if (d === CANCEL) return CANCEL; if (Array.isArray(d)) answers.decision = d; continue; }
      if (v === "all") { const f = await full(); if (f === CANCEL) return CANCEL; if (f === "write") return "write"; continue; }
      // Nested like any settings menu: a subscription, then its settings, each with its value now. Changing one comes
      // back to the same list with the new value; Back (or Esc) goes up one level, to the subscriptions, then the menu.
      let n = candidates[0];
      for (;;) {
        // The list is where an account is added too: one line per harness that can have another, after the subscriptions.
        tellUnread();
        const adds = acct ? multi.map((h) => ({ value: `+${h}`, label: addLabel(h), hint: "another subscription of it, signed in from a folder of its own" })) : [];
        const picked = await ui.select({ message: "Subscriptions", initial: candidates.includes(n) ? n : candidates[0], options: [
          ...candidates.map((x) => ({ value: x, label: listed(x), hint: signedIn(x) ? describe(x, draft[x]) : `${describe(x, draft[x])} · ${signInOf(x)}` })), ...adds, { value: BACK, label: "Back" }] });
        if (picked === CANCEL) return CANCEL;
        if (picked === BACK) break;
        if (picked.startsWith("+")) { const a = await askAccount(picked.slice(1)); if (a === CANCEL) return CANCEL; if (accountsAdded[a]) { if (await askShares([a]) === CANCEL) return CANCEL; n = a; } continue; }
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
            await handOff(() => acct.signIn(n, folderOf(n))); ui.line("");
            const no = await acct.check(n, folderOf(n));
            if (no) ui.line(`${label(n)}: ${no.signedOut ? `${folderOf(n)} is still not signed in` : no.why}`); else { signedNow.add(n); ui.line(`${label(n)} is signed in.`, { dim: true }); if (await offerOpen(n, label(n), folderOf(n)) === CANCEL) return CANCEL; }
          }
          continue;
        }
        if (!signedIn(n)) { ui.line(`${label(n)}: ${signInOf(n)}, then change its settings here.`, { dim: true }); continue; }
        let f = "model";
        for (;;) {
          const now = { model: draft[n].default_model || "left to the lead agent", effort: effortInModel(of(n), draft[n].default_model) ? `${effortInModel(of(n), draft[n].default_model)}, from the model id` : draft[n].default_effort ?? "not set", hardest: read(n).hardest_work, byLevel: levelModelSummary(draft[n].by_level) || "none", reserve: pct(read(n).reserve), use: useOf(n), share: read(n).share ?? "none" };
          f = await ui.select({ message: `${label(n)}: which setting?`, initial: f, options: [
            ...fieldsOf(n).map((k) => ({ value: k, label: FIELDS[k], hint: now[k] })),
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
  const out = { models: {}, efforts: {}, byLevel: Object.fromEntries(LEVELS.map((level) => [level, {}])), hardest: {}, reserves: {}, switches: {}, uses: {}, shares: {}, accounts: { ...accountsAdded }, removeAccounts: [...removed], ...given,
    ...(otel?.on ? { otelEndpoint: otel.endpoint } : {}), write: outcome === "write" };
  if (out.channel === channelNow) delete out.channel; // as --channel: only a change is applied
  if (out.decision && decisionLabel(out.decision) === decisionLabel(decisionNow) && !repair) delete out.decision; // as --decision
  sync();
  for (const n of candidates) {
    const d = draft[n];
    for (const [level, , entry] of levelChanges(n)) out.byLevel[level][n] = entry ?? "off";
    if (isAccount(n)) {
      // Only what the person answered, and only where it differs from what the account would read anyway.
      const base = (k) => (Object.hasOwn(ownOf(n), k) ? ownOf(n)[k] : fromHarness(n, k)) ?? null, differs = (k) => touched[n]?.has(k) && (d[k] ?? null) !== (k === "use" ? base(k) ?? "normal" : base(k));
      if (differs("default_model")) out.models[n] = d.default_model || null;
      if (differs("default_effort")) out.efforts[n] = d.default_effort ?? null; // cleared, as the review says: none of its own
      if (differs("hardest_work")) out.hardest[n] = d.hardest_work;
      if (differs("reserve")) out.reserves[n] = d.reserve;
      if (differs("use")) out.uses[n] = d.use;
      if (differs("share")) out.shares[n] = d.share ?? "off";
      if ((current[n].enabled !== false) !== d.enabled) out.switches[n] = d.enabled;
      continue;
    }
    // A harness not in the file is written as the starter settings (Kiro's carry a model): its answers are changes
    // from those, so "leave it to the lead agent" is sent, and takes the starter's model out.
    const was = current[n] ?? starter(n);
    if ((d.default_model ?? null) !== (was.default_model ?? null)) out.models[n] = d.default_model || null;
    if (TAKES_EFFORT.includes(n) && (d.default_effort ?? null) !== (was.default_effort ?? null)) out.efforts[n] = d.default_effort ?? null; // cleared too
    if (d.hardest_work !== (was.hardest_work ?? unheldWas("hardest_work"))) out.hardest[n] = d.hardest_work;
    if (d.reserve !== (was.reserve ?? unheldWas("reserve"))) out.reserves[n] = d.reserve;
    if (!current[n] || (was.enabled !== false) !== d.enabled) out.switches[n] = d.enabled;
    if (d.use && d.use !== was.use) out.uses[n] = d.use;
    if ((d.share ?? null) !== (was.share ?? null)) out.shares[n] = d.share ?? "off";
  }
  return out;
}
