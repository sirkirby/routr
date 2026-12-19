// Consent and endpoint checks on the config's hot path: no I/O, encoder, HTTP or secrets imports.
export function otelEndpoint(value: unknown) {
  try {
    if (typeof value !== "string" || /[\s?#\\]/.test(value)) throw 0;
    const u = new URL(value), host = u.hostname.replace(/^\[|\]$/g, "");
    // URL canonicalises and validates IP literals first, including short IPv4 forms; this is never a DNS lookup.
    const loopback = host === "localhost" || host === "::1" || /^127(?:\.\d+){3}$/.test(host);
    if ((u.protocol !== "https:" && !(u.protocol === "http:" && loopback)) || u.username || u.password || /\/\/[^/]*@/.test(value)) throw 0;
    return u.href.replace(/\/+$/, "");
  } catch { throw new Error("invalid OpenTelemetry endpoint: use https, or http on loopback, without userinfo, query or fragment"); }
}

const off = (why_off: string) => ({ on: false as const, why_off, endpoint: null, consent: null });

export function otelSwitch(config: unknown, env: NodeJS.ProcessEnv = process.env) {
  if (String(env.OTEL_SDK_DISABLED).toLowerCase() === "true") return off("OTEL_SDK_DISABLED=true");
  if (env.ROUTR_OTEL === "0") return off("ROUTR_OTEL=0");
  const setting = config && typeof config === "object" && "otel" in config ? config.otel : null;
  if (!setting || typeof setting !== "object" || !("endpoint" in setting) || !setting.endpoint) return off("no endpoint configured");
  if (!("consent" in setting) || typeof setting.consent !== "string" || !/^[0-9a-f]{32}$/.test(setting.consent)) return off("missing or malformed consent");
  try { return { on: true as const, why_off: null, endpoint: otelEndpoint(setting.endpoint), consent: setting.consent }; }
  catch { return off("invalid endpoint"); }
}
