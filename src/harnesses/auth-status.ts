// What `claude auth status` says about billing (Claude's `auth.billing`). Measured 2026-10-07 (Claude Code,
// macOS): an API key login prints `"authMethod": "api_key"`, `"apiProvider": "firstParty"` and no
// subscriptionType, and its `/usage` then shows only a session cost summary, no windows: the same as a
// subscription login whose credentials were not available (`--bare`, 2026-10-05). So `/usage` alone cannot tell
// per-token billing from missing credentials, and authMethod can. A subscription login prints `"authMethod":
// "claude.ai"` and a subscriptionType: windows decide. Read from Claude Code's own code (2.1.293), not
// measured: `api_key_helper` is an API key from the user's apiKeyHelper; the apiProvider values its code sets
// for a cloud provider (below) are that provider's account, billed per token by it (its docs); `gateway` is a
// Claude apps gateway, whose spend limit arrives as a window, so it is left to the windows.
// Both are allow-lists: any other value, or one that is not a string, is null (an unknown provider once counted
// as metered, its raw text in the reason). Every reason is a fixed string from these tables, never text from
// the answer, which also carries the email, organisation and ids. Its code always sets authMethod, to one of
// CLAUDE_AUTH (initialised to "none"), and with a cloud provider always to `third_party`; so authMethod is
// checked first, and a cloud provider counts only beside `third_party`. Only an ABSENT apiProvider is
// first-party (an older answer); an explicit null or any non-string is no reading (`null` once read as
// first-party, and a cloud provider once counted whatever authMethod said).
// A usage-based Enterprise seat, measured 2026-10-27 (Claude Code 2.1.311, macOS): `"authMethod": "claude.ai"`,
// `"apiProvider": "firstParty"` and `"subscriptionType": "enterprise"`, with `/usage` showing no windows and only
// credits spent. An Enterprise seat with a quota keeps the same subscriptionType (Anthropic's Team/Enterprise
// article: older Enterprise seats carry limits), so the plan name alone does not decide: this reading applies only
// to a `/usage` that answered with no windows (`when`, withBilling). A failed read stays a failed read.
const CLAUDE_AUTH = new Set(["none", "third_party", "claude.ai", "api_key_helper", "oauth_token", "api_key"]);
const CLAUDE_CLOUD = new Set(["bedrock", "vertex", "foundry", "anthropicAws", "anthropicGoogleCloud", "mantle"]);
const CLAUDE_CLOUD_WHY = "Claude Code runs through a cloud provider's account, billed per token by that provider (from its docs, not measured)";
const CLAUDE_ENTERPRISE_WHY = "signed in to a Claude Enterprise seat whose /usage shows no usage windows, billed by usage";
const KEY_WHY = "signed in with an API key, billed per token";
const CLAUDE_KEY_WHY = { api_key: KEY_WHY, api_key_helper: "signed in with an API key from apiKeyHelper, billed per token (not measured)" };
function authJson(text: string): Record<string, unknown> | null {
  try {
    const o: unknown = JSON.parse(text);
    return o && typeof o === "object" && !Array.isArray(o) ? o as Record<string, unknown> : null;
  } catch { return null; }
}
export function claudeBilling(out: unknown) {
  const text = String(out ?? "");
  const o = authJson(text) ?? authJson(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  if (o?.loggedIn !== true) return null;
  const auth = o.authMethod;
  if (typeof auth !== "string" || !CLAUDE_AUTH.has(auth)) return null;
  const provider = Object.hasOwn(o, "apiProvider") ? o.apiProvider : "firstParty";
  if (typeof provider !== "string") return null;
  if (CLAUDE_CLOUD.has(provider)) return auth === "third_party" ? { billing: "metered", why: CLAUDE_CLOUD_WHY } : null;
  if (provider !== "firstParty") return null;
  if (auth === "claude.ai") return o.subscriptionType === "enterprise" ? { billing: "metered", why: CLAUDE_ENTERPRISE_WHY, when: "no_windows" } : null;
  if (!Object.hasOwn(CLAUDE_KEY_WHY, auth)) return null;
  return { billing: "metered", why: CLAUDE_KEY_WHY[auth as keyof typeof CLAUDE_KEY_WHY] };
}

// The probe combines stdout and stderr, so the answer can have diagnostics on lines of their own around it. The answer
// is the block from the first line that opens an object to the last line that closes one, read as one JSON object. It
// counts only when it is not a member of a larger JSON value: in one, the character before the object is `[`, `,` or
// `:`, and the one after it `,`, `]` or `}`, however the lines fall. Anything else is not a signed-in answer.
export function grokSignedIn(out: unknown) {
  const text = String(out ?? "");
  if (/"isAuthenticated"\s*:\s*false\b/.test(text)) return false;
  const found = text.match(/^[ \t]*(\{[\s\S]*\})[ \t\r]*$/m);
  if (!found || found.index == null) return false;
  const before = text.slice(0, found.index).trimEnd().slice(-1), after = text.slice(found.index + found[0].length).trimStart()[0];
  return !"[,:".includes(before || " ") && !",]}".includes(after ?? " ") && authJson(found[1])?.isAuthenticated === true;
}

// What `codex login status` says about billing (Codex's `auth.billing`). Measured 2026-11-29 (codex-cli 0.172.0,
// macOS): signed in with `codex login --with-api-key` it prints "API key configured - <the key, masked>", and its
// app server then answers the rate-limit read with an error ("chatgpt authentication required to read rate
// limits", usage.mjs): a key has no plan window, so this line is what says how the account is paid for. A fixed
// reason, never text from the answer, which carries the masked key.
export const codexBilling = (out: unknown) => (/^\s*API key configured\b/m.test(String(out ?? "")) ? { billing: "metered", why: KEY_WHY } : null);
