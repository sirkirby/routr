// The System One providers routr can ask, and the decision models it has measured on each. One registry, the way
// harnesses.ts holds the harnesses: everything that differs between providers is here (where to send, how to sign the
// request, how the answer comes back, what "ready" means), and systemone.ts is the one client that uses it. Three
// speak TypeSafe's System One contract (state + typed questions → typed answers); what differs is the envelope around it
// and how each computes `confidence`, which systemone.ts normalizes, so advise.ts reads every provider the same way.
// OpenAI's Decisions API asks the same typed questions in its own shape, which its `wrap` and `unwrap` translate.
//
// A model is offered only with a PROFILE measured on routr's saved items (routr-lab's gate, CONTRIBUTING.md): its own
// sure_at, and the numbers the "torn" note quotes. Profiles describe routr's instrument, never a worker model: nothing
// here ranks or prices the models that do the work. Results per model: docs/evidence.md, "Decision models".
//
// Profiles, from the gate of 2026-10-11, for jev-1.14.0 the gate of 2026-10-27 (three runs; docs/evidence.md,
// "Moving the pin"), and for gpt-6-luna the gate of 2026-11-20 (three runs) (104 labelled briefs; 36 real runs from the maintainer's worker runs):
// - sure_at: the lowest bar on 0.5..0.8 at which the model's level, when "sure", is right at least as often as Jev's at
//   0.8 (39 of 44, 89%), with confidence normalized as systemone.ts does.
// - torn: the level as routr presents it, on the 36 real runs: right, one level low, one level high.
import { warning } from "../cli/warnings.ts";
import { CONFIG_DIR } from "../platform/state-files.ts";
import { join } from "node:path";

export const SECRETS_FILE = (h?: string) => join(CONFIG_DIR(h), "env");

import { fields } from "../platform/fields.ts";
type Data = Record<string, unknown>;
export type Secret = { name: string; label: string; hidden: boolean; aliases?: string[]; shape?: RegExp; lower?: boolean };
export type Profile = { sure_at: number; torn: { of: number; low: number; right: number; high: number }; hint: string; runs?: string; digest?: string };
export type Questions = Record<string, { instructions: string } & (
  { type: "noul"; criteria?: Record<string, string> } | { type: "score"; criteria: string[] } | { type: "choice"; criteria: Record<string, string> })>;
export type Provider = "typesafe" | "cloudflare" | "openai" | "ollama";
type Env = NodeJS.ProcessEnv;
type Definition = {
  label: string; secrets: Secret[]; keysUrl?: string; get: string | ((model: string) => string);
  request(model: string, secrets: Record<string, string>, env: Env): { url: string; headers: Record<string, string>; body?: Data };
  wrap(body: { state: unknown; model: string; questions: Questions }): unknown;
  unwrap(data: Data): Data | null; identity(model: unknown): boolean;
  deadlineMs: number; models: Record<string, Profile>; nativeConfidence?: boolean; local?: boolean; unversioned?: boolean; refusals?: boolean;
  host?: typeof ollamaHost; errorCode?(j: Data): Code | null; failure?(status: number, text: string): Code | null;
  ready?(model: string, env?: Env, fetchFn?: typeof fetch): Promise<string | null>;
  check?(model: string, profile: Profile, env?: Env, fetchFn?: typeof fetch): Promise<string | null>;
};
const tagsFor = (value: unknown) => {
  const { models } = fields(value);
  return Array.isArray(models) ? models.map(fields) : [];
};
const isObject = (x: unknown): x is Data => x !== null && typeof x === "object" && !Array.isArray(x);
// OpenAI's answers, when the reply's list is readable: every entry an object with a string name, no name twice.
function openaiAnswers(j: unknown) {
  const answers = isObject(j) ? j.answers : null;
  if (!Array.isArray(answers) || !answers.every((a) => isObject(a) && typeof a.name === "string")) return null;
  return new Set(answers.map((a) => a.name)).size === answers.length ? answers : null;
}

// Ollama's own variable for where its server listens (`ollama serve` reads it), read the way Ollama's own
// client reads it (envconfig.Host): a bare host or host:port is http on 11434; a URL with a scheme and no port
// takes the scheme's own (80, 443); a path is kept. For example, http://127.0.0.1:11500/ was turned into an invalid URL.
export function ollamaHost(env = process.env) {
  const raw = (env.OLLAMA_HOST ?? "").trim();
  const [scheme, rest] = raw.includes("://") ? raw.split(/:\/\/(.*)/s) : ["http", raw];
  const port = !raw.includes("://") ? "11434" : scheme === "https" ? "443" : "80";
  const slash = rest.indexOf("/"), hostport = slash < 0 ? rest : rest.slice(0, slash), path = slash < 0 ? "" : rest.slice(slash).replace(/\/+$/, "");
  const m = hostport.match(/^(\[[^\]]+\]|[^:]*)(?::(\d+))?$/);
  return `${scheme}://${m?.[1] || "127.0.0.1"}:${m?.[2] ?? port}${path}`;
}

// The oldest Ollama that runs Clef Flash: 0.40.0 answered every request on Windows with "Clef: non-finite logit", on
// the GPU and on the CPU, and 0.40.3 answered (2026-10-11, RTX 5090 laptop); 0.40.1's notes name the fix (ollama#18777).
export const OLLAMA_MIN = "0.40.1";
// A pre-release comes before its release: 0.40.1-rc1 is older than 0.40.1, 0.41.0-rc1 is not.
export const olderThan = (v: string, min: string) => {
  const [core, pre] = String(v).split(/-(.*)/s), a = core.split(".").map((x) => parseInt(x, 10)), b = min.split(".").map(Number);
  for (let i = 0; i < b.length; i++) { const x = Number.isNaN(a[i]) ? 0 : a[i] ?? 0; if (x !== b[i]) return x < b[i]; }
  return Boolean(pre);
};
// What to do when the running Ollama is older than OLLAMA_MIN; null when it is new enough or does not say (a build from
// source reports 0.0.0).
export async function ollamaTooOld(env = process.env, fetchFn = fetch) {
  const v = await fetchFn(`${ollamaHost(env)}/api/version`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json()).then((j) => fields(j).version).catch(() => null);
  return typeof v === "string" && /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(v) && !v.startsWith("0.0.0") && olderThan(v, OLLAMA_MIN) ? `Ollama ${v} is running; Clef needs ${OLLAMA_MIN} or later: update Ollama (https://ollama.com) and restart it` : null;
}

export const PROVIDERS: Record<Provider, Definition> = {
  typesafe: {
    label: "TypeSafe",
    secrets: [{ name: "TYPESAFE_API_KEY", label: "TypeSafe API key", hidden: true, aliases: ["TYPESAFE_AI_KEY", "TYPESAFE-API-KEY", "TYPESAFE-AI-KEY"] }],
    keysUrl: "https://console.typesafe.ai/keys",
    get: "Create an API key at https://console.typesafe.ai/keys, then run: routr key set typesafe",
    request: (_model, s) => ({ url: "https://api.typesafe.ai/v1/systemone", headers: { Authorization: `Bearer ${s.TYPESAFE_API_KEY}` } }),
    wrap: (b) => b,
    unwrap: (j) => j,
    identity: (model) => typeof model === "string" && /^jev-\d+\.\d+\.\d+$/.test(model),
    nativeConfidence: true, // TypeSafe's own definition: kept as sent (its probabilities arrive rounded to 0.01)
    deadlineMs: 10000,
    models: {
      // The pin since 2026-10-27, replacing jev-1.13.0 (P23, P32 and most of docs/evidence.md were measured on that one),
      // a maintainer decision on mixed gate results: slightly lower on labelled levels, within the gate's run-to-run noise;
      // on verified outcomes it over-rated less and read fewer tasks as strong (docs/evidence.md, "Moving the pin").
      // sure_at 0.7: its sure levels were right 145 of 160 there, against 1.13's 115 of 129 at 0.8; 0.65 fell below.
      "jev-1.14.0": { sure_at: 0.7, torn: { right: 28, of: 36, low: 7, high: 1 },
        hint: "needs a TypeSafe API key · the most levels right on the real tasks in routr's tests: 28 of 36" },
    },
  },
  cloudflare: {
    label: "Cloudflare Workers AI",
    // wrangler's own names, so a person or a CI that already has them set needs nothing more.
    secrets: [
      { name: "CLOUDFLARE_API_TOKEN", label: "Cloudflare API token (Workers AI Read)", hidden: true },
      { name: "CLOUDFLARE_ACCOUNT_ID", label: "Cloudflare account ID", hidden: false, shape: /^[0-9a-f]{32}$/i, lower: true },
    ],
    keysUrl: "https://dash.cloudflare.com/profile/api-tokens",
    // Read is enough: a token with only Account > Workers AI > Read ran key set, setup, doctor and both models
    // (2026-10-11). Cloudflare's "Workers AI" token template also adds Edit, which routr never needs.
    get: "Create an API token with Workers AI Read (Account > Workers AI > Read) at https://dash.cloudflare.com/profile/api-tokens, then run: routr key set cloudflare (it also asks for your account ID)",
    request: (model, s) => ({ url: `https://api.cloudflare.com/client/v4/accounts/${s.CLOUDFLARE_ACCOUNT_ID}/ai/run/@cf/cloudflare/${model}`, headers: { Authorization: `Bearer ${s.CLOUDFLARE_API_TOKEN}` } }),
    // The REST API wraps the System One answer: { success, errors: [{ code, message }], messages, result }.
    wrap: (b) => b,
    unwrap: (j) => {
      if (j?.success === false || !fields(j.result).answers) return null;
      return fields(j.result);
    },
    identity: (model) => isModel("cloudflare", model),
    // Workers AI's numeric codes, checked 2026-10-18: https://developers.cloudflare.com/workers-ai/platform/errors/
    // Only codes select a sentence. A string code (even "3036") and all message text remain untrusted.
    errorCode: (j) => Array.isArray(j?.errors) && j.errors.some((e) => e?.code === 3036) ? "daily_allowance" : null,
    deadlineMs: 10000,
    // Workers AI names are not versioned: Cloudflare can change the weights behind one, so these cannot be pinned the
    // way Jev is. docs/evidence.md says so, and the gate is re-run on them.
    unversioned: true,
    models: {
      // Reads levels high more often than Jev (26 of 104 over, 6 under), the cheaper direction to be wrong in.
      clef: { sure_at: 0.7, torn: { right: 26, of: 36, low: 5, high: 5 },
        hint: "your Cloudflare account; Workers AI has a free daily allowance · 72 of 104 levels right, more often too high" },
      // Reads levels low (18 of 104 under): offered for its price and speed, not as the default.
      "clef-flash": { sure_at: 0.5, torn: { right: 23, of: 36, low: 13, high: 0 },
        hint: "your Cloudflare account, a smaller and faster Clef · 74 of 104 levels right, more often too low" },
    },
  },
  openai: {
    label: "OpenAI",
    // OpenAI's own name, so a person who has it set needs nothing more.
    secrets: [{ name: "OPENAI_API_KEY", label: "OpenAI API key", hidden: true }],
    get: "Create an API key at https://platform.openai.com/api-keys, then run: routr key set openai",
    request: (_model, s) => ({ url: "https://api.openai.com/v1/decisions", headers: { Authorization: `Bearer ${s.OPENAI_API_KEY}` } }),
    // One input, named questions. The state is JSON text. Every yes/no question is a predicate, with criteria appended
    // to its instructions; score levels are labelled by number.
    wrap: ({ state, model, questions }) => ({ model, input: JSON.stringify(state), questions: Object.entries(questions).map(([name, { type, instructions, criteria }]) =>
      type === "score" ? { type, name, instructions, levels: criteria.map((description, i) => ({ label: String(i), description })) }
        : type === "choice" ? { type, name, instructions, choices: Object.entries(criteria).map(([value, description]) => ({ value, description })) }
          : { type: "predicate", name, instructions: criteria ? `${instructions}\n${Object.entries(criteria).map(([value, description]) => `${value}: ${description}`).join("\n")}` : instructions }) }),
    // Named answers and spreads become System One's objects; readAnswers checks them against the request. A name or a
    // spread value given twice is unreadable: keeping either would hide the other, unchecked. A refused question stays
    // `{ type: "refusal" }`, and readAnswers declines only once every other answer is valid.
    unwrap: (j) => {
      const answers = openaiAnswers(j);
      if (!answers) return null;
      const spreads = answers.map((a) => a.probabilities).filter((p) => p !== undefined);
      if (spreads.some((p) => !Array.isArray(p) || !p.every((x) => isObject(x) && ["string", "number", "boolean"].includes(typeof x.value))
        || new Set(p.map((x) => String(x.value))).size !== p.length)) return null;
      return { ...j, answers: Object.fromEntries(answers.map((a) => [a.name, a.type === "refusal" ? { type: "refusal" }
        : a.type === "predicate" ? { type: "noul", noul: a.probability }
          : { ...a, probabilities: a.probabilities && Object.fromEntries(a.probabilities.map((x: Data) => [x.value, x.probability])) }])) };
    },
    // A successful reply (HTTP 200) may refuse some questions and answer the rest.
    refusals: true,
    identity: (model) => isModel("openai", model),
    // OpenAI's `confidence` is TypeSafe's definition: within 0.015 of it on all 258 levels and 225 choices of the
    // 2026-11-20 gate, so it is kept as sent.
    nativeConfidence: true,
    unversioned: true, // OpenAI documents only the name `gpt-6-luna`, with no dated version
    deadlineMs: 10000,
    models: {
      // Gate 2026-11-20 (3 runs, identical): 85 of 104 levels right (11 low, 8 high), real runs 26 of 36. No bar from
      // 0.5 to 0.8 makes its sure levels as reliable as Jev's (83-84% against 91%), so it keeps the highest. On 3 of 129
      // briefs it refuses one yes/no question every time, and the list moves on. OpenAI offers this name only, with no
      // dated version, so the gate is re-run on it.
      "gpt-6-luna": { sure_at: 0.8, torn: { right: 26, of: 36, low: 9, high: 1 },
        hint: "needs an OpenAI API key, metered · 85 of 104 levels right, more often too low" },
    },
  },
  ollama: {
    label: "Ollama (local)",
    secrets: [],
    get: (model) => `Install Ollama ${OLLAMA_MIN} or later (https://ollama.com), then run: ollama pull ${model}`,
    // keep_alive is Ollama's own field: the model stays loaded between briefs, so only the first call of a session waits
    // for it to load (Clef Flash: 5 to 17 s on an M4 Max, measured).
    request: (_model, _s, env) => ({ url: `${ollamaHost(env)}/v1/systemone`, headers: {}, body: { keep_alive: "15m" } }),
    wrap: (b) => b,
    unwrap: (j) => j,
    identity: (model) => isModel("ollama", model),
    host: ollamaHost,
    deadlineMs: 30000,
    local: true,
    // Bodies select a fixed failure, never supply its wording. Ollama 0.40.0's non-finite logit is the same
    // unsupported-runtime failure as a server too old to expose the decision endpoint (observed 2026-10-11).
    failure: (status, text) => status === 404 ? "model_missing"
      : /does not support decision|non-finite logit/.test(text) ? "model_unsupported" : null,
    // An explicit tag per model, never `latest`: Ollama's latest resolves to a different build on a Mac (MLX) than
    // elsewhere (GGUF), and the two answer differently. `digest` is the build that was measured; doctor says when the
    // one pulled here is another. `runs: "apple-silicon"`: an MLX build, which Ollama runs only there.
    // Speed on an M4 Max (2026-10-11, the shipped questions, a new brief each time, model loaded): Clef Flash as MLX
    // 5-7 s, as GGUF about 5 s; Clef 27B as MLX 13-26 s, as GGUF about 20 s. Every request carries routr's ~1,950
    // tokens of questions, so even a short brief costs that. Clef 27B is not offered here: too slow to advise in.
    // Clef Flash as GGUF on Windows (2026-10-11, Ollama 0.40.3, RTX 5090 laptop GPU): about 0.8 s a brief, loading
    // 4.8 s; on that laptop's CPU alone (Core Ultra 9 275HX) 36-41 s, past deadlineMs: it needs a GPU or Apple Silicon.
    // Whether it can answer, without asking it anything: the server is up and the model is pulled. Null when ready,
    // otherwise what to do. Setup says it instead of a generic "install, then pull" (seen in a real terminal).
    ready: async (model, env = process.env, fetchFn = fetch) => {
      // Both asked at once, so a slow version answer adds no wait of its own. A version Ollama does not give is not
      // held against it: the request itself then says what is wrong.
      const [tags, old] = await Promise.all([
        fetchFn(`${ollamaHost(env)}/api/tags`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json()).catch(() => null),
        ollamaTooOld(env, fetchFn),
      ]);
      if (!tags) return `Ollama is not running at ${ollamaHost(env)}: install Ollama ${OLLAMA_MIN} or later (https://ollama.com) and start it, then run: ollama pull ${model}`;
      if (old) return old;
      return tagsFor(tags).some((x) => x.name === model || x.model === model) ? null : `${model} is not pulled yet: run ollama pull ${model}`;
    },
    check: async (model, profile, env = process.env, fetchFn = fetch) => {
      if (!profile?.digest) return null;
      const res = await fetchFn(`${ollamaHost(env)}/api/tags`, { signal: AbortSignal.timeout(3000) });
      const m = tagsFor(await res.json()).find((x) => x.name === model || x.model === model);
      return typeof m?.digest === "string" && /^[0-9a-f]{12,}$/.test(m.digest) && !m.digest.startsWith(profile.digest) ? `${model} here is build ${m.digest.slice(0, 12)}, not ${profile.digest.slice(0, 12)}, the one routr measured: ollama pull ${model} gets that one` : null;
    },
    models: {
      // Measured as clef-flash:latest on a Mac, which is this build (same answers, 2026-10-11). Reads levels low (22 of
      // 104 under; on the 36 real runs, 17 one level low).
      "clef-flash:9b-mxfp8": { runs: "apple-silicon", digest: "bc72638064ee", sure_at: 0.6, torn: { right: 19, of: 36, low: 17, high: 0 },
        hint: "free, on this Mac (12 GB, several seconds a brief) · 70 of 104 levels right, more often too low" },
      // The GGUF build, which Ollama runs on every platform (llama.cpp). Measured on a Mac: 72 of 104, 20 under; on the
      // 36 real runs, 15 one level low. On Windows with an NVIDIA GPU its answers were the Mac's to within 0.018 on every
      // probability of 5 briefs, with no answer or level changed (2026-10-11).
      "clef-flash:9b-q8_0": { digest: "2aa4d39fd93b", sure_at: 0.6, torn: { right: 21, of: 36, low: 15, high: 0 },
        hint: "free, on this machine with a GPU (11 GB, under a second to about 5 s a brief) · 72 of 104 levels right, more often too low" },
    },
  },
};

export const PROVIDER_NAMES = Object.keys(PROVIDERS) as Provider[];
// Names come from a config file, a flag, or the environment: only the registry's own entries count
// ("constructor" and "__proto__" are properties of every object).
export const isProvider = (p: unknown): p is Provider => typeof p === "string" && Object.hasOwn(PROVIDERS, p);
export const isModel = (p: unknown, m: unknown): m is string => isProvider(p) && typeof m === "string" && Object.hasOwn(PROVIDERS[p].models, m);
export const DEFAULT_PROVIDER = "typesafe";
const appleSilicon = (platform = process.platform, arch: string = process.arch) => platform === "darwin" && arch === "arm64";
// The models a provider offers on this machine, its default first: an MLX build only on Apple Silicon.
type Machine = { platform?: NodeJS.Platform; arch?: string };
export const modelsHere = (provider: Provider, { platform, arch }: Machine = {}) => Object.keys(PROVIDERS[provider].models)
  .filter((m) => PROVIDERS[provider].models[m].runs !== "apple-silicon" || appleSilicon(platform, arch));
export const defaultModel = (provider: Provider, here?: Machine) => modelsHere(provider, here)[0] ?? Object.keys(PROVIDERS[provider].models)[0];
// Every model id routr offers, across providers: the only values telemetry sends as a decision model.
export const KNOWN_MODELS = PROVIDER_NAMES.flatMap((p) => Object.keys(PROVIDERS[p].models));

// One check for settings and setup: resolve default pins for equality, keep the first occurrence, and give every
// dropped entry a concrete repair command that preserves all valid choices. The runtime override stays separate
// because the model gate deliberately asks unmeasured versions.
export const decisionCommand = (entries: { provider: Provider; model?: string | null }[]) => `routr setup --decision ${entries.map(({ provider, model }) => `${provider}:${model ?? defaultModel(provider)}`).join(",")}`;
export function decisionSettings(setting: unknown) {
  const entries: unknown[] = setting == null ? [] : Array.isArray(setting) ? setting : [setting], decision: { provider: Provider; model: string | null }[] = [], problems = [], seen = new Set();
  for (const [index, entry] of entries.entries()) {
    const { provider, model = null } = fields(entry);
    let why, code;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) { code = "bad_entry"; why = 'an entry must be an object like {"provider":"typesafe","model":null}'; }
    else if (!isProvider(provider)) { code = "unknown_provider"; why = `provider ${JSON.stringify(provider)} is not one of ${PROVIDER_NAMES.join(", ")}`; }
    else if (model !== null && !isModel(provider, model)) { code = "unmeasured_model"; why = `${JSON.stringify(model)} is not one routr has measured on ${provider} (${Object.keys(PROVIDERS[provider].models).join(", ")})`; }
    else if (!modelsHere(provider).includes(model ?? defaultModel(provider))) { code = "wrong_platform"; why = `${model} does not run on this machine`; }
    const identity = `${provider}\u0000${model ?? (isProvider(provider) ? defaultModel(provider) : "")}`;
    if (!why && isProvider(provider) && seen.has(identity)) { code = "duplicate"; why = `duplicate ${provider}:${typeof model === "string" ? model : defaultModel(provider)}`; }
    if (why) problems.push({ index, entry, code, why });
    else if (isProvider(provider) && (model === null || typeof model === "string")) { seen.add(identity); decision.push({ provider, model }); }
  }
  if (!decision.length) decision.push({ provider: DEFAULT_PROVIDER, model: null });
  const fix = decisionCommand(decision);
  return { decision, problems, warnings: problems.map(({ index, entry, why }) => warning("decision_dropped", `decision[${index}] ${JSON.stringify(entry)} dropped: ${why}. Set the ordered list with ${fix}`)) };
}

// What routr will ask: the provider and model from the config (`decision`), or ROUTR_DECISION_MODEL
// ("<provider>:<model>", or a model id alone for the configured provider), which the maintainers' gate uses to try a
// model that has no profile yet. An unmeasured model reads with its provider's default profile, and says so.
export type Settings = { decision?: unknown } | null | undefined;
export function decisionTarget(config: Settings, env = process.env) {
  const setting = config?.decision;
  const d = fields(Array.isArray(setting) ? setting[0] : setting);
  let provider: Provider = isProvider(d.provider) ? d.provider : DEFAULT_PROVIDER;
  let model = isModel(provider, d.model) ? d.model : defaultModel(provider);
  const override = env.ROUTR_DECISION_MODEL?.trim();
  if (override) {
    const at = override.indexOf(":"), named = override.slice(0, at);
    if (at > 0 && isProvider(named)) { provider = named; model = override.slice(at + 1) || defaultModel(provider); }
    else model = override;
  }
  const measured = isModel(provider, model) ? PROVIDERS[provider].models[model] : null;
  return { provider, model, profile: measured ?? PROVIDERS[provider].models[defaultModel(provider)] ?? null, measured: Boolean(measured), overridden: Boolean(override) };
}

// Preserve the person's order among hosted models; local models run last because they may need to load.
export function decisionTargets(config: Settings, env = process.env, { localLast = true } = {}) {
  if (env.ROUTR_DECISION_MODEL?.trim()) return [decisionTarget(config, env)];
  const setting = config?.decision, entries = Array.isArray(setting) ? setting : setting ? [setting] : [];
  const targets = (entries.length ? entries : [{}]).map((decision) => decisionTarget({ decision }, {}));
  return localLast ? [...targets.filter((t) => !PROVIDERS[t.provider].local), ...targets.filter((t) => PROVIDERS[t.provider].local)] : targets;
}

// Headline identity uses the same provider labels as classified diagnostics.
export const readingModel = (r: { provider: Provider; model?: string; decision_model?: string }) => `${r.model ?? r.decision_model} on ${PROVIDERS[r.provider]?.label ?? r.provider}`;

// Only these sentences cross the provider boundary. No response body, envelope message, URL or thrown exception
// supplies text; the target is the one routr requested. Callers use the code/provider rather than reading prose.
type Detail = { missing?: Secret; get?: string; file: string; host?: string; P?: Definition; http: number; action: string };
const DECISION_MESSAGES = {
  no_key: ({ missing, get }) => `no ${missing?.label} saved. ${get}, or set ${missing?.name} in the environment.`,
  // Not the get-a-key text: `key set` writes this same file, so it would fail too.
  secrets_unreadable: ({ file, missing }) => `routr cannot read its secrets file ${file}. Check the file's permissions or set ${missing?.name} in the environment.`,
  key_refused: ({ get }) => `the key was refused. ${get}`,
  model_missing: ({ get }) => `the local model is not pulled. ${get}`,
  model_unsupported: ({ get }) => `the local model is not a decision model, or Ollama is too old: update Ollama to ${OLLAMA_MIN} or later and restart it. ${get}`,
  timeout: () => "the request timed out. Try again; if it keeps timing out, check the decision provider.",
  unreachable: ({ P, host, get }) => P?.local ? `the local server is not running or cannot be reached at ${host ?? P.host?.()}: start it (the Ollama app, or ollama serve). ${get}`
    : "the provider could not be reached. Check your connection and try again.",
  provider_error: ({ http, action }) => `the provider returned HTTP ${http}. ${action}`,
  invalid_response: () => "the provider returned a reply routr cannot read. Try again; if it persists, check the decision provider.",
  daily_allowance: () => "the daily free allowance is used up. Wait for the daily reset or enable the Workers Paid plan in Cloudflare.",
  declined: () => "the model declined to answer. If no backup decision model answered, add one with routr setup.",
  internal_error: () => "routr: an internal error stopped the decision check. Run routr doctor; if it persists, report it to routr.",
  attempt_unknown: () => "The saved fallback advice does not name the attempted decision model and its failure.",
} satisfies Record<string, (detail: Detail) => string>;
type Code = keyof typeof DECISION_MESSAGES;
export const DECISION_CODES = Object.keys(DECISION_MESSAGES);
export const isDecisionCode = (code: unknown): code is Code => typeof code === "string" && Object.hasOwn(DECISION_MESSAGES, code);

type Attempt = { provider: Provider | null; model?: string | null };
export class DecisionError extends Error {
  readonly code: Code;
  readonly provider: Provider | null;
  readonly model: string | null;
  declare readonly status?: number;
  constructor(target: Attempt, code: Code, status?: number, { secret, file = SECRETS_FILE(), host }: { secret?: string; file?: string; host?: string } = {}) {
    const { provider, model } = target, P = provider ? PROVIDERS[provider] : undefined;
    const get = typeof P?.get === "function" ? P.get(model ?? "") : P?.get;
    const missing = P?.secrets.find((s) => s.name === secret) ?? P?.secrets[0];
    const http = Number.isInteger(status) ? status! : 0;
    const action = http >= 500 ? "Try again later." : http === 429 ? "Check the provider's limits and try again after they reset."
      : http >= 400 ? "Check the decision model and provider settings before trying again." : "Check the decision provider.";
    const sentence = DECISION_MESSAGES[code]?.({ P, get, missing, file, host, http, action });
    super(code === "internal_error" || code === "attempt_unknown" ? sentence : `${P!.label}: ${sentence}`);
    this.name = "DecisionError";
    this.code = code;
    this.provider = provider;
    this.model = model ?? null;
    if (code === "provider_error") this.status = Number.isInteger(status) ? status! : 0;
  }
}

// Output-only diagnostic, including the same recovery action as every other caller of DecisionError.
export function decisionUnavailable(e: unknown, target: Attempt) {
  const error = e instanceof DecisionError ? e : new DecisionError(target, "internal_error");
  return { part: "decision model", provider: error.provider, model: error.model ?? target.model, code: error.code, why: error.message,
    ...(error.code === "provider_error" ? { status: error.status } : {}) };
}
export const noReading = (u: ReturnType<typeof decisionUnavailable>) => `routr: no reading (${u.model} on ${PROVIDERS[u.provider!].label} unavailable: ${u.code})`;

// Only classified failures can travel from list traversal to the command output.
export class DecisionListError extends DecisionError {
  readonly unavailable: ReturnType<typeof decisionUnavailable>[];
  constructor(errors: DecisionError[]) {
    const last = errors.at(-1)!;
    super(last, last.code, last.status);
    this.message = last.message;
    this.unavailable = errors.map((e) => decisionUnavailable(e, e));
  }
}
export const decisionFailures = (e: unknown, target: Attempt) => e instanceof DecisionListError ? e.unavailable : [decisionUnavailable(e, target)];

// No-reading output always identifies the last failed entry, beside the full ordered diagnostics.
export function failedReading(error: unknown, target: Attempt) {
  const unavailable = decisionFailures(error, target), last = unavailable.at(-1)!;
  return { provider: last.provider, unavailable, headline: noReading(last) };
}
