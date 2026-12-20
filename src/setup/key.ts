// `routr key set [typesafe|cloudflare|openai]`: store what a decision provider needs without it passing through an agent's
// transcript. The USER runs this in their own terminal; a secret is typed with no echo (or piped in) and merged into
// ~/.config/routr/env, owner-only, beside any other provider's. Ollama needs nothing: it runs on this machine.
import { type Secret, type Settings, decisionTarget, decisionTargets, decisionCommand, isProvider, PROVIDER_NAMES, PROVIDERS, SECRETS_FILE } from "../advice/providers.ts";
import { loadConfig } from "./config.ts";
import { failureMessage, ping, writeSecrets } from "../advice/systemone.ts";
import { parseOtelHeaders } from "../observability/otel.ts";

export const KEYS_URL = PROVIDERS.typesafe.keysUrl;

function readTyped(prompt: string, hidden: boolean) {
  return new Promise<string>((resolve, reject) => {
    const input = process.stdin;
    process.stderr.write(prompt);
    let buf = "";
    input.setRawMode(true); input.resume(); input.setEncoding("utf8");
    const done = <T>(fn: (value: T) => void, v: T) => { input.setRawMode(false); input.pause(); input.removeListener("data", onData); process.stderr.write("\n"); fn(v); };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") return done(resolve, buf);
        if (ch === "\u0003") return done(reject, new Error("cancelled"));           // Ctrl+C
        if (ch === "\u007f" || ch === "\b") { if (buf && !hidden) process.stderr.write("\b \b"); buf = buf.slice(0, -1); }
        else { buf += ch; if (!hidden) process.stderr.write(ch); }                 // paste arrives as one chunk
      }
    };
    input.on("data", onData);
  });
}

const readStdin = () => new Promise<string>((resolve) => { let s = ""; process.stdin.setEncoding("utf8"); process.stdin.on("data", (d) => (s += d)); process.stdin.on("end", () => resolve(s)); });

// Piped in: one value per line, each as NAME=value or bare. Bare lines fill, in order, the values not given by name.
export function parsePiped(text: string, secrets: readonly Pick<Secret, 'name'>[]) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean), out: Record<string, string> = {};
  const bare = lines.filter((l) => !/^[A-Za-z_][A-Za-z0-9_-]*=/.test(l));
  for (const s of secrets) {
    const named = lines.find((l) => l.startsWith(`${s.name}=`));
    out[s.name] = (named ? named.slice(s.name.length + 1) : bare.shift() ?? "").replace(/^["']|["']$/g, "");
  }
  return out;
}

export function checkValue(s: Secret, v: string) {
  if (s.shape) return s.shape.test(v) ? null : `that does not look like a ${s.label}`;
  return v.length < 12 || /\s/.test(v) ? `that does not look like a ${s.label}` : null;
}

export async function setKey({ provider, file = SECRETS_FILE(), verify = true, config = loadConfig().config }: { provider?: string; file?: string; verify?: boolean; config?: Settings } = {}) {
  if (provider === "otel-headers") {
    try {
      const text = process.stdin.isTTY ? await readTyped("OpenTelemetry headers: ", true) : (await readStdin()).replace(/\r?\n$/, "");
      writeSecrets({ ROUTR_OTEL_HEADERS: parseOtelHeaders(text).stored }, file);
      return { ok: true, key: "otel-headers", file, headers: "set" };
    } catch { return { ok: false, key: "otel-headers", error: "invalid or unwritable OpenTelemetry headers; nothing was written" }; }
  }
  const targets = decisionTargets(config, {}, { localLast: false });
  provider ??= targets.find((t) => PROVIDERS[t.provider].secrets.length)?.provider ?? targets[0].provider;
  if (!isProvider(provider)) return { ok: false, error: `no provider "${provider}": routr key set ${PROVIDER_NAMES.filter((n) => PROVIDERS[n].secrets.length).join("|")}` };
  const P = PROVIDERS[provider];
  const add = targets.some((t) => t.provider === provider) ? null : `${P.label} is not in your decision list. Add it with: ${decisionCommand([...targets, { provider }])}`;
  if (!P.secrets.length) return { ok: true, provider, note: `${P.label} needs no key: it runs on this machine.${add ? ` ${add}` : ""}` };
  const values: Record<string, string> = {};
  if (process.stdin.isTTY) {
    console.error(`${P.label}: ${P.get}. A secret is not shown as you type it${P.secrets.some((s) => !s.hidden) ? ` (the ${P.secrets.filter((s) => !s.hidden).map((s) => s.label).join(", ")} is)` : ""}.`);
    for (const s of P.secrets) values[s.name] = (await readTyped(`${s.label}: `, s.hidden)).trim().replace(new RegExp(`^${s.name}=`), "").replace(/^["']|["']$/g, "");
  } else Object.assign(values, parsePiped(await readStdin(), P.secrets));
  for (const s of P.secrets) { const bad = checkValue(s, values[s.name] ?? ""); if (bad) return { ok: false, provider, error: `${bad}; nothing was written` }; if (s.lower) values[s.name] = values[s.name].toLowerCase(); }
  writeSecrets(values, file);
  const out: { ok: true; provider: string; file: string; works: boolean | null; model?: string; ms?: number; error?: string; note?: string } = { ok: true, provider, file, works: null };
  if (verify) {
    // Tested as the provider just set up, whatever the config asks, with the values just typed.
    const env = { ...process.env, ...values };
    try { const r = await ping({ target: decisionTarget({ decision: { provider } }, {}), env, file }); out.works = true; out.model = r.model; out.ms = Math.round(r.latencyMs); }
    catch (e) { out.works = false; out.error = `saved, but the test call failed: ${failureMessage(e, { decision: { provider } })}`; }
  }
  if (add) out.note = add;
  return out; // never includes a secret
}
