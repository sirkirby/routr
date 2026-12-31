// herdr-core (`hc`), the terminal runtime under the Herdr app, and the app's own `herdr-app`: every call routr makes to
// them, what comes back as JSON, and the fixed codes a failure is said in. Its terminals set HC_TERMINAL_ID and not
// HERDR_ENV; the app shows a terminal only with the labels herdr.space and herdr.tab (routr-lab p50, hc 0.1.17, 2026-11-03).
// Shapes are core's own schema (`hc schema`, hc 0.1.17): a terminal's `state` is live or finished, `status` the program's
// own report or null, `turn` goes up each time that status leaves working. What hc says is never passed on as text.
import { WORKER_LABEL } from "./herdr-ids.ts";
import { fields } from "./fields.ts";
import { start, stop } from "./processes.ts";

// routr's own calls keep the environment, as a herdr client's do: hc finds its core and its caller there. Resolves
// `{ out, err, code }`, or null when it could not start or did not answer in time; never throws.
type Reply = { out: string; err: string; code: number | null };
type Client = (cmd: string, args: string[], ms: number) => Promise<Reply | null>;
export const client: Client = (cmd, args, ms) => new Promise((done) => {
  let child: ReturnType<typeof start>, out = "", err = "", finished = false, exited = false;
  const finish = (v: Reply | null) => { if (finished) return; finished = true; clearTimeout(timer); if (!exited && child) stop(child); done(v); };
  const timer = setTimeout(() => finish(null), ms);
  try { child = start(cmd, args, { stdio: ["ignore", "pipe", "pipe"] }); } catch { return finish(null); }
  child.on("error", () => finish(null));
  child.on("exit", () => { exited = true; });
  child.stdout!.on("data", (d) => { out += d; });
  child.stderr!.on("data", (d) => { err += d; });
  child.on("close", (code) => finish({ out, err, code }));
});
// Core's error kind, or its "no terminal t9" (schema README): read only to tell a terminal that is gone from a refusal.
const NOT_FOUND = /\bnot_found\b|\bno terminal\b/i;
const failure = (r: Reply) => (NOT_FOUND.test(`${r.out ?? ""}\n${r.err ?? ""}`) ? "not_found" : "refused");
// hc answers JSON when piped; `run` prints text unless asked (its help).
export const callHc = async (args: string[], run: Client, ms = 10000) => {
  const r = await run("hc", args, ms);
  if (r == null) return { ok: false as const, code: "not_available" as const };
  if (r.code !== 0) return { ok: false as const, code: failure(r) };
  try { return { ok: true as const, data: JSON.parse(r.out) as unknown }; } catch { return { ok: false as const, code: "unreadable" as const }; }
};
// A call whose exit is its answer: `kill`, `rm`.
export const actHc = async (args: string[], run: Client, ms = 10000) => {
  const r = await run("hc", args, ms);
  return r == null ? { ok: false as const, code: "not_available" as const } : r.code === 0 ? { ok: true as const } : { ok: false as const, code: failure(r) };
};

export { isAddress } from "./herdr-ids.ts";
// The status words a program reports, as schema lists them: an object in `get`, a word in `ls`. Anything else is none.
const WORDS = new Set(["idle", "working", "done", "blocked", "error"]);
export const statusWord = (t: unknown) => { const status = fields(t).status, s = typeof status === "string" ? status : fields(status).state; return typeof s === "string" && WORDS.has(s) ? s : null; };
const KINDS = new Set(["permission", "question", "auth"]);
export const statusKind = (t: unknown) => { const k = fields(fields(t).status).kind; return typeof k === "string" && KINDS.has(k) ? k : null; };
export const turnOf = (t: unknown) => { const n = fields(t).turn; return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : 0; };
export const isFinished = (t: unknown) => fields(t).state === "finished";
export const getTerminal = (address: string, run: Client, ms?: number) => callHc(["get", address, "--json"], run, ms);

// The app numbers a tab it did not make; this gives it a name. True once the app has taken it.
export const renameTab = async (tab: string, name: string, run: Client) => (await run("herdr-app", ["do", "tab.rename", "--id", tab, "--name", name], 3000))?.code === 0;

// hc answers a send on stdout, and a refusal as `{ error: { kind, message, hint } }` on stderr with a nonzero exit (hc
// 0.1.19, seen 2026-11-10: a terminal still starting is `unavailable`, "nothing was typed"). A refusal it names typed
// nothing: refused, never unknown. Only its kind is read; its message and hint are never passed on.
const REFUSED_KINDS = new Set(["blocked", "unavailable"]);
// `seen`: the status routr just read. hc's `--if` takes only idle or working, and types nothing when the status has
// moved on since (a question that came up between the look and the send).
export async function sendToTerminal(target: string, pointer: string, hc: typeof client, seen: unknown, ms = 15000) {
  const r = await hc("hc", ["send", target, pointer, ...(seen === "idle" || seen === "working" ? ["--if", seen] : []), "--json"], ms);
  if (r == null) return { code: "unknown" };
  const parsed = (text: string) => { try { const v: unknown = JSON.parse(text); return v && typeof v === "object" ? fields(v) : null; } catch { return null; } };
  const body = parsed(r.out) ?? (r.code !== 0 ? parsed(r.err ?? "") : null);
  // `started`: whether it went working within a few seconds (hc's own answer). One that did not may have been pasted and
  // not submitted: its turn is not kept, so a wait does not hold out for a turn that may never come.
  if (r.code === 0 && typeof body?.turn === "number" && Number.isSafeInteger(body.turn) && body.turn >= 0) return { code: "handed_to_harness", turn: body.started === false ? null : body.turn };
  const kind = fields(body?.error).kind;
  if (r.code !== 0 && typeof kind === "string" && REFUSED_KINDS.has(kind)) return { code: "refused", why: "refused" };
  return { code: "unknown" };
}

// hc 0.1.23 has no conversation id. Bind the lead's own command to one creation of
// the terminal and its foreground harness, never to an alias, a shell or a multiplexer.
export async function foregroundHarness(address: string, h: { app: string; executable: string }, run: Client, ms: number) {
  const got = await getTerminal(address, run, ms);
  if (!got.ok) throw new Error("terminal unavailable");
  const t = fields(got.data), status = fields(t.status), fg = fields(t.foreground);
  if (t.address !== address || t.state !== "live" || fields(t.labels)[WORKER_LABEL] != null || t.reported !== true || status.app !== h.app ||
    typeof fg.name !== "string" || fg.name.replace(/\.exe$/i, "") !== h.executable ||
    typeof fg.pid !== "number" || !Number.isSafeInteger(fg.pid) || fg.pid <= 1 ||
    typeof t.created_ms !== "number" || !Number.isSafeInteger(t.created_ms) || t.created_ms <= 0) return;
  return { pid: fg.pid, created: t.created_ms, idle: statusWord(t) === "idle" && status.kind == null };
}
