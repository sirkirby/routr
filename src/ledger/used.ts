// What a harness says a finished session used: token counts by kind, asked of the harness itself once the worker's
// harness has ended, for the run's row (ledger.ts: `observed.used`). Never a price, never added across harnesses,
// and never read from a harness's session file: Anthropic says of Claude Code's that its format "changes between
// versions". Measured as p72 (2026-12-04, Claude Code 2.1.337, codex-cli 0.174.0, macOS; routr-lab), each read against
// the harness's headless stream and its session file:
//   - Claude Code: its own `/usage` on the session resumed as a fork that is not saved (`--resume <id> --fork-session
//     --no-session-persistence`). The result's `modelUsage` is the session's total by model, subagents and the
//     harness's internal calls included (its docs: a resume restores it, since 2.1.277). 0.8 s, no model call, the
//     session's file unchanged. While the session's harness still runs it holds no count.
//   - Codex: a new app-server with the person's apps, plugins, hooks and MCP servers off, `thread/resume` with
//     `excludeTurns`: it sends the thread's last `thread/tokenUsage/updated` again. About 1 s, no turn, the rollout unchanged. A subagent is a thread of its own
//     and is not in its parent's total. A thread another process still writes is refused.
//     Subagent threads are not added (p73, 2026-12-09, 42 of them): Codex sent a count for 25, none for the 15 that
//     began as forks of their parent's history, and refused 2. The rollout was unchanged for threads with full
//     permissions (2 copied under five configs, 15 in place), which routr asks for whenever it starts a Codex worker; resuming a
//     sandboxed thread made Codex add a settings line under four of the five.
//   - Cursor (Grok Build's agent host 2.0.9, p74, 2026-12-09): its own `usage <session id>`, which its guide gives
//     for this ("Use this instead of reading session files"). JSON, with the session's total by model; one subagent's
//     model call was in its parent's total, and asked for by its own id it had none. 0.2 s, no model call, no
//     other process started, and none of the session's files changed (4 reads in place, 6 on copies in a home
//     of their own, where it needed no sign-in and added to its log file).
//   - Antigravity (agy 1.5.28, p75, 2026-12-10) has no command that says what a conversation used. Its headless
//     stream does: each turn's `result` holds `usage`, the conversation's running total (a later turn's was the
//     earlier one's plus its own model calls, in the same process and in a new one that continued the conversation).
//     So nothing is asked: the count is what a headless worker's holder read on the worker's last turn, when every
//     turn of the worker finished with one in the same conversation (`stream`, below). A worker in a pane or a tab has no stream routr reads, and no count.
// Claude Code's and Codex's equalled the stream and the file to the token for finished headless turns; a stopped turn was only in the read
// and the file; and for a Claude Code session in a tab the read was above the file, which has no row for the
// harness's internal calls. What only one run showed is in docs/harnesses.md, not a rule here.
// A count is whole numbers the harness gave, or it is absent with a fixed reason (the row's USED_MISSING, ledger.ts):
// not read is never zero.
import { accountAt, HARNESSES, notReady, workerAccount } from "../harnesses/harnesses.ts";
import { modelName, USED_KINDS, usedOf } from "./ledger.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { probe, run } from "../platform/processes.ts";
import { home } from "../platform/state-files.ts";
import { sessionId } from "../observability/trace-context.ts";
import { askClaude } from "../usage/usage.ts";
import { savedConfigLocations } from "../platform/worker-env.ts";

import { fields } from "../platform/fields.ts";
type Data = Record<string, unknown>;
type Worker = Parameters<typeof workerAccount>[0] & { name: string; config?: unknown };
type Options = { exec?: typeof run; ask?: typeof probe; tmp?: string; turns?: unknown[]; ready?: typeof notReady; env?: NodeJS.ProcessEnv };
type Context = Options & { place: ReturnType<typeof placeOf> };
const isObject = (v: unknown): v is Data => v !== null && typeof v === "object" && !Array.isArray(v);
const whole = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
// A kind the harness may leave out: absent is absent, and anything there that is not a whole number spoils the count.
const given = (v: unknown) => v !== undefined && v !== null;
const missing = (why: string) => ({ missing: why });

// Where the worker's harness kept its sign-in and its sessions, as routr can run that harness again: its extra
// account, else the folder its launch saved for it (a terminal worker's), else null: this command's own environment.
function placeOf(w: Worker) {
  const account = workerAccount(w);
  if (account) return account;
  const f = HARNESSES[w.kind]?.folder, dir = f ? savedConfigLocations(w.config ?? {})[f.variable] : null;
  if (!dir) return null;
  try { return accountAt(w.name, w.kind, dir); } catch { return null; }
}

// Claude Code's `modelUsage`: one count a model. Its input excludes what a cache served or stored, so the three are
// added; its output already includes thinking (its docs: "don't add the two together").
export function claudeCounts(modelUsage: Data) {
  const counts = [];
  for (const [model, v] of Object.entries(modelUsage)) {
    if (!isObject(v) || !whole(v.inputTokens) || !whole(v.cacheReadInputTokens) || !whole(v.cacheCreationInputTokens) || !whole(v.outputTokens)) return null;
    if (given(v.thinkingTokens) && !(whole(v.thinkingTokens) && v.thinkingTokens <= v.outputTokens)) return null;
    counts.push({ model: modelName(model), input: v.inputTokens + v.cacheReadInputTokens + v.cacheCreationInputTokens,
      cache_read: v.cacheReadInputTokens, cache_write: v.cacheCreationInputTokens, output: v.outputTokens, ...(given(v.thinkingTokens) ? { reasoning: v.thinkingTokens } : {}) });
  }
  return counts;
}
async function claudeUsed(_w: Worker, session: string, { exec, tmp, place }: Context) {
  const asked = await askClaude({ more: ["--resume", session, "--fork-session"], quiet: HARNESSES.claude.quiet, ...(place ? { account: place } : {}), ...(exec ? { exec } : {}), ...(tmp ? { tmp } : {}) });
  if (asked.code) return missing(asked.code === "command_shadowed" ? "shadowed" : "no_answer");
  let o = null; try { o = JSON.parse(asked.out ?? ""); } catch {}
  // Not a result (a session it does not know is answered in words), or a result that says it failed.
  if (!isObject(o) || o.type !== "result" || o.is_error === true || o.subtype !== "success") return missing("refused");
  // It ran a turn: something stood in for `/usage` that the names checked did not show. What it counted is not the run's.
  if (Number(o.num_turns) > 0) return missing("shadowed");
  if (!isObject(o.modelUsage)) return missing("invalid");
  const counts = claudeCounts(o.modelUsage);
  return !counts ? missing("invalid") : counts.length ? { covers: "session", counts } : missing("no_count");
}

// Codex's total for a thread: its input includes what a cache served, its output what was spent reasoning, and its
// own total is the two added (so it was in every rollout measured). One that does not add up is not a count.
export function codexCount(t: unknown) {
  if (!isObject(t) || !whole(t.inputTokens) || !whole(t.cachedInputTokens) || !whole(t.outputTokens)) return null;
  if ([t.cacheWriteInputTokens, t.reasoningOutputTokens, t.totalTokens].some((v) => given(v) && !whole(v))) return null;
  if (t.cachedInputTokens + Number(t.cacheWriteInputTokens ?? 0) > t.inputTokens || Number(t.reasoningOutputTokens ?? 0) > t.outputTokens) return null;
  if (given(t.totalTokens) && t.totalTokens !== t.inputTokens + t.outputTokens) return null;
  return { input: t.inputTokens, cache_read: t.cachedInputTokens, ...(given(t.cacheWriteInputTokens) ? { cache_write: t.cacheWriteInputTokens } : {}),
    output: t.outputTokens, ...(given(t.reasoningOutputTokens) ? { reasoning: t.reasoningOutputTokens } : {}) };
}
// The wait for the whole exchange. The count came between the two replies in every read measured.
const CODEX_TIMEOUT_MS = 8000;
// Codex's own switches that keep the person's things out of routr's read, as Claude Code's `quiet` does. A resume
// starts every MCP server the thread would use (measured 2026-12-04, codex-cli 0.174.0: 15 on one machine, for the
// second the read took): its apps, plugins and hooks features are turned off for this run, and each server the
// person's config names in a table of its own (`[mcp_servers.<name>]`) is disabled for it. With those, none started
// and the count was the same. One named any other way (a quoted name, an inline table) is not seen here and starts.
const SERVER_TABLE = /^[ \t]*\[mcp_servers\.([A-Za-z0-9_-]+)[.\]]/gm;
export function codexQuiet(home: string) {
  let text = ""; try { text = readFileSync(join(home, "config.toml"), "utf8"); } catch {}
  const names = [...new Set([...text.matchAll(SERVER_TABLE)].map((m) => m[1]))];
  return ["--disable", "apps", "--disable", "plugins", "--disable", "hooks", ...names.flatMap((n) => ["-c", `mcp_servers.${n}.enabled=false`])];
}
async function codexUsed(_w: Worker, session: string, { exec = run, place, env = process.env }: Context) {
  const msgs = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "routr", version: "0" } } },
    { jsonrpc: "2.0", method: "initialized", params: {} },
    // No turns in the reply: nothing the worker wrote passes through routr, and a long thread's reply stays small.
    { jsonrpc: "2.0", id: 2, method: "thread/resume", params: { threadId: session, excludeTurns: true } },
    // Answered after the resume's count has been sent: the end of what there is to wait for.
    { jsonrpc: "2.0", id: 3, method: "thread/read", params: { threadId: session } },
  ];
  // Whole lines only, each read once and in order, and none after the exchange is over, so the answer is the same
  // however the output is cut into pieces. The count is the one sent for this thread before both replies are in: the
  // resume answered for this thread, and the read after it answered for it too. One that came later is not waited for.
  const forThread = (e: Data) => isObject(e.result) && fields(e.result.thread).id === session;
  let seen = 0, total: unknown = null, resumed: boolean | null = null, readBack: boolean | null = null;
  const over = () => resumed === false || readBack === false || (resumed === true && readBack === true);
  const read = (out: string) => {
    for (let n; !over() && (n = out.indexOf("\n", seen)) >= 0; seen = n + 1) {
      let e; try { e = JSON.parse(out.slice(seen, n)); } catch { continue; }
      if (!isObject(e)) continue;
      if (e.method === "thread/tokenUsage/updated" && fields(e.params).threadId === session) total = fields(fields(e.params).tokenUsage).total ?? null;
      else if (e.id === 2 && !e.method) resumed = forThread(e);
      else if (e.id === 3 && !e.method) readBack = forThread(e);
    }
    return over();
  };
  let out = null;
  // Where that Codex keeps its config: the worker's own folder, else this command's.
  const codexHome = place?.dir ?? (env.CODEX_HOME || join(home(), ".codex"));
  try { out = await exec("codex", ["app-server", "-c", "check_for_update_on_startup=false", ...codexQuiet(codexHome)], { input: msgs.map((m) => JSON.stringify(m)).join("\n") + "\n", timeoutMs: CODEX_TIMEOUT_MS, until: read, ...(place ? { account: place.env } : {}) }); } catch {}
  if (typeof out === "string") read(out);
  if (resumed === false || readBack === false) return missing("refused");
  if (!(resumed === true && readBack === true)) return missing("no_answer");
  if (total == null) return missing("no_count");
  const count = codexCount(total);
  return count ? { covers: "thread", counts: [count] } : missing("invalid");
}

// Grok Build's `modelUsage`: one count a model. Its input includes what a cache served and stored, its output what was
// spent reasoning, and its own total is the two added (so it was in each of the 9 counts measured). One that
// does not add up, or has no total to add up to, is not a count.
export function grokCounts(modelUsage: Data) {
  const counts = [];
  for (const [model, v] of Object.entries(modelUsage)) {
    if (!isObject(v) || !whole(v.inputTokens) || !whole(v.cachedReadTokens) || !whole(v.cacheCreationTokens) || !whole(v.outputTokens) || !whole(v.totalTokens)) return null;
    if (given(v.reasoningTokens) && !whole(v.reasoningTokens)) return null;
    if (v.cachedReadTokens + v.cacheCreationTokens > v.inputTokens || Number(v.reasoningTokens ?? 0) > v.outputTokens) return null;
    if (v.totalTokens !== v.inputTokens + v.outputTokens) return null;
    counts.push({ model: modelName(model), input: v.inputTokens, cache_read: v.cachedReadTokens, cache_write: v.cacheCreationTokens,
      output: v.outputTokens, ...(given(v.reasoningTokens) ? { reasoning: v.reasoningTokens } : {}) });
  }
  return counts;
}
// Each read measured took 0.2 s. Its answer holds every turn of the session beside the total, so it grows with the
// session: one past the size limit is no answer.
const GROK_TIMEOUT_MS = 8000, GROK_MAX_BYTES = 16 * 1024 * 1024;
// The kinds its session total and each model's have in common.
const GROK_KINDS = ["inputTokens", "cachedReadTokens", "cacheCreationTokens", "outputTokens", "reasoningTokens", "totalTokens"];
async function grokUsed(_w: Worker, session: string, { ask = probe }: Context) {
  const got = await ask(HARNESSES.grok.executable, ["usage", session], { timeoutMs: GROK_TIMEOUT_MS, separate: true, maxBytes: GROK_MAX_BYTES });
  // Not started, cut at the time or size limit, ended by a signal, or ended well having said nothing: no answer.
  if (!isObject(got) || !Number.isInteger(got.code)) return missing("no_answer");
  // It answers a session it does not know, and one it recorded no usage for, in words on its error output, with
  // exit 1 and nothing on its output. The second is told by its own sentence for this session, whole and alone on a
  // line as it was measured; anything else is a refusal.
  if (got.code !== 0) return missing(got.code === 1 && String(got.err ?? "").split("\n").some((l) => l.trim() === `Error: No usage recorded for session '${session}'.`) ? "no_count" : "refused");
  if (!String(got.out ?? "").trim()) return missing("no_answer");
  let o = null; try { o = JSON.parse(got.out); } catch {}
  if (!isObject(o)) return missing("invalid");
  if (o.sessionId !== session) return missing(sessionId(o.sessionId) ? "refused" : "invalid"); // an answer for another session; one that names none is not an answer
  if (!isObject(o.session) || !isObject(o.session.modelUsage)) return missing("invalid");
  const summary = o.session, usage = o.session.modelUsage;
  const counts = grokCounts(usage);
  if (!counts) return missing("invalid");
  // The session's own total is its models' added (so it was in each of the 8 sessions measured): models that add up
  // to less, or to more, are part of an answer, which is never kept as the session's count.
  // A sum past what a number holds exactly is not compared: it could equal a total it is not.
  const added = (k: string) => Object.values(usage).reduce<number>((n, v) => n + Number(fields(v)[k] ?? 0), 0);
  if (!GROK_KINDS.every((k) => whole(added(k)) && (k === "reasoningTokens" && !given(summary[k]) ? added(k) === 0 : summary[k] === added(k)))) return missing("invalid");
  // A session with nothing counted has no count: never a row of zeros.
  return counts.some((c) => c.input > 0 || c.output > 0) ? { covers: "session", counts } : missing("no_count");
}
const READERS = { claude: claudeUsed, codex: codexUsed, grok: grokUsed };

// Antigravity's `usage` on a turn's `result`: its input leaves out what a cache served (a later turn's input was
// below its cache read), its output includes what was spent thinking, and its own total is its input and output
// added (so it was in each finished result measured). One that does not add up is not a count.
export function agyCount(u: unknown) {
  if (!isObject(u) || !whole(u.input_tokens) || !whole(u.cache_read_tokens) || !whole(u.output_tokens)) return null;
  if ([u.thinking_tokens, u.total_tokens].some((v) => given(v) && !whole(v))) return null;
  if (Number(u.thinking_tokens ?? 0) > u.output_tokens) return null;
  if (given(u.total_tokens) && u.total_tokens !== u.input_tokens + u.output_tokens) return null;
  const input = u.input_tokens + u.cache_read_tokens;
  if (!whole(input)) return null;
  return { input, cache_read: u.cache_read_tokens, output: u.output_tokens, ...(given(u.thinking_tokens) ? { reasoning: u.thinking_tokens } : {}) };
}
// A harness whose own stream gives the conversation's running total at the end of each turn (Antigravity): the count
// is the one a headless worker's holder kept on the worker's LAST turn. Each turn's row holds `used` once the turn
// finished with a usage: `{ session, count }`, the conversation it was said of and the count, or null for a usage
// that was not a count. It is the run's count only when it can be shown to hold every turn:
//   - every turn the worker began finished with a usage. One that did not (stopped, failed, lost, a harness that
//     sent none, a turn an earlier routr kept) may be missing from any total, the later ones included: whether
//     Antigravity counts an unfinished turn afterwards was not measured. No count, never a lower one.
//   - every one was said of the conversation cleanup names: a total from another conversation holds none of this
//     one's turns, and a later conversation's total none of the earlier one's.
//   - no total is below an earlier turn's: then it is not a running total.
// A message that never started a turn (`not_started`: the harness could not be started, or was never handed it) is
// no turn of the conversation: the harness was given nothing, so its row is passed over.
// Its subagents run in conversations of their own and were not in the total measured: `thread`, as Codex's.
export function streamUsed(turns: unknown, session: string) {
  const kept = Array.isArray(turns) ? turns.filter((t) => !(isObject(t) && t.outcome === "not_started")) : [];
  if (!kept.length || !kept.every((t) => isObject(t) && t.outcome === "finished" && t.used !== undefined)) return missing("no_count");
  if (!kept.every((t) => isObject(t.used) && t.used.session === session && isObject(t.used.count))) return missing("invalid");
  const counts = kept.map((t) => t.used.count), last = counts.at(-1);
  if (counts.some((c) => USED_KINDS.some((k) => whole(c[k]) && !(c[k] <= last[k])))) return missing("invalid");
  return last.input > 0 || last.output > 0 ? { covers: "thread", counts: [last] } : missing("no_count");
}

// What cleanup's `used` step says of a count it has: whether a harness was asked for it.
export const usedStep = (w: Pick<Worker, "kind">) => { const h = HARNESSES[w?.kind], label = h?.label ?? "its harness";
  return h?.session?.used === "stream" ? `Kept what ${label} said its session had used when its last turn finished` : `Asked ${label} what its session used`; };

// What the harness says the worker's session used: `{ covers, counts }`, or `{ missing }` with why not. `session`: the
// worker's own, as its backend holds it (`{ session }` or `{ missing }`, or null for a worker with none).
// Asked only of a harness that is signed in, where the worker's harness kept its sign-in (placeOf), and only once
// that worker's harness has ended: a harness still running answers with no count or refuses. Never throws. Seams:
// `exec` the processes module's run and `ask` its probe (Grok Build's read, which needs the exit code), `ready` the
// sign-in gate, `tmp` the folder for Claude Code's private one.
// `turns`: the turn rows the worker's backend kept, for a harness whose count comes from its stream (streamUsed):
// nothing is asked of it, so its sign-in is not checked. A backend that keeps none (a pane, a tab) has no reader.
// With ROUTR_NO_USED_READ=1 nothing is asked and there is no entry at all (undefined): a person's own switch, and what
// tests run under (test/setup.mjs), so a cleanup in a test starts no harness.
export async function usedBy(w: Worker, session: { session?: string; missing?: string } | null, { exec, ask, tmp, turns, ready = notReady, env = process.env }: Options = {}) {
  if (env.ROUTR_NO_USED_READ === "1") return undefined;
  try {
    const how = HARNESSES[w?.kind]?.session?.used, reader = how && Object.hasOwn(READERS, how) ? READERS[how as keyof typeof READERS] : null, kept = how === "stream" && turns !== undefined;
    if (!reader && !kept) return missing("no_reader");
    const id = sessionId(session?.session);
    if (!id) return missing("no_session");
    if (kept) { const got = streamUsed(turns, id); return "missing" in got ? got : usedOf(got) ?? missing("invalid"); }
    const place = placeOf(w);
    if (await ready(place ?? w.kind)) return missing("signed_out");
    const got = await reader!(w, id, { exec, ...(ask ? { ask } : {}), tmp, place, env });
    // What the row would keep is what is called a count: an answer its own rule turns down is `invalid`, not a count
    // that then goes missing from the row.
    return "missing" in got ? got : usedOf(got) ?? missing("invalid");
  } catch { return missing("no_answer"); }
}
