// What a harness says a finished session used: token counts by kind, asked of the harness itself once the worker's
// harness has ended, for the run's row (ledger.mjs: `observed.used`). Never a price, never added across harnesses,
// and never read from a harness's session file: Anthropic says of Claude Code's that its format "changes between
// versions". Measured as p72 (2026-12-04, Claude Code 2.1.337, codex-cli 0.174.0, macOS; routr-lab), each read against
// the harness's headless stream and its session file:
//   - Claude Code: its own `/usage` on the session resumed as a fork that is not saved (`--resume <id> --fork-session
//     --no-session-persistence`). The result's `modelUsage` is the session's total by model, subagents and the
//     harness's internal calls included (its docs: a resume restores it, since 2.1.277). 0.8 s, no model call, the
//     session's file unchanged. While the session's harness still runs it holds no count.
//   - Codex: a new app-server, `thread/resume` with `excludeTurns`: it sends the thread's last
//     `thread/tokenUsage/updated` again. About 1 s, no turn, the rollout unchanged. A subagent is a thread of its own
//     and is not in its parent's total. A thread another process still writes is refused.
// Both equalled the stream and the file to the token for finished headless turns; a stopped turn was only in the read
// and the file; and for a Claude Code session in a tab the read was above the file, which has no row for the
// harness's internal calls. What only one run showed is in docs/harnesses.md, not a rule here.
// A count is whole numbers the harness gave, or it is absent with a fixed reason (the row's USED_MISSING, ledger.mjs):
// not read is never zero.
import { HARNESSES, notReady, workerAccount } from "./harnesses.mjs";
import { run } from "./processes.mjs";
import { sessionId } from "./trace-context.mjs";
import { askClaude } from "./usage.mjs";

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const whole = (v) => Number.isSafeInteger(v) && v >= 0;
const missing = (why) => ({ missing: why });
// A model id as a harness names it: a plain word. Anything else is not kept (the count still is).
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

// Claude Code's `modelUsage`: one count a model. Its input excludes what a cache served or stored, so the three are
// added; its output already includes thinking (its docs: "don't add the two together").
function claudeCounts(modelUsage) {
  const counts = [];
  for (const [model, v] of Object.entries(modelUsage)) {
    if (!isObject(v) || ![v.inputTokens, v.cacheReadInputTokens, v.cacheCreationInputTokens, v.outputTokens].every(whole)) return null;
    counts.push({ model: MODEL.test(model) ? model : null, input: v.inputTokens + v.cacheReadInputTokens + v.cacheCreationInputTokens,
      cache_read: v.cacheReadInputTokens, cache_write: v.cacheCreationInputTokens, output: v.outputTokens, ...(whole(v.thinkingTokens) ? { reasoning: v.thinkingTokens } : {}) });
  }
  return counts;
}
async function claudeUsed(w, session, { exec, tmp }) {
  const account = workerAccount(w);
  const asked = await askClaude({ more: ["--resume", session, "--fork-session"], quiet: HARNESSES.claude.quiet, ...(account ? { account } : {}), ...(exec ? { exec } : {}), ...(tmp ? { tmp } : {}) });
  if (asked.code) return missing(asked.code === "command_shadowed" ? "shadowed" : "no_answer");
  let o = null; try { o = JSON.parse(asked.out); } catch {}
  // Not a result (a session it does not know is answered in words), or a result that says it failed.
  if (!isObject(o) || o.type !== "result" || o.is_error === true || o.subtype !== "success") return missing("refused");
  // It ran a turn: something stood in for `/usage` that the names checked did not show. What it counted is not the run's.
  if (o.num_turns > 0) return missing("shadowed");
  if (!isObject(o.modelUsage)) return missing("invalid");
  const counts = claudeCounts(o.modelUsage);
  return !counts ? missing("invalid") : counts.length ? { covers: "session", counts } : missing("no_count");
}

// Codex's total for a thread: its input includes what a cache served, its output what was spent reasoning.
function codexCount(total) {
  if (!isObject(total) || ![total.inputTokens, total.cachedInputTokens, total.outputTokens].every(whole)) return null;
  return { input: total.inputTokens, cache_read: total.cachedInputTokens, ...(whole(total.cacheWriteInputTokens) ? { cache_write: total.cacheWriteInputTokens } : {}),
    output: total.outputTokens, ...(whole(total.reasoningOutputTokens) ? { reasoning: total.reasoningOutputTokens } : {}) };
}
// How long after the resume's own reply its count may still come: it came with the reply in every read measured.
const CODEX_TIMEOUT_MS = 8000;
async function codexUsed(w, session, { exec = run }) {
  const account = workerAccount(w);
  const msgs = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "routr", version: "0" } } },
    { jsonrpc: "2.0", method: "initialized", params: {} },
    // No turns in the reply: nothing the worker wrote passes through routr, and a long thread's reply stays small.
    { jsonrpc: "2.0", id: 2, method: "thread/resume", params: { threadId: session, excludeTurns: true } },
    // Answered after the resume's count has been sent: the end of what there is to wait for.
    { jsonrpc: "2.0", id: 3, method: "thread/read", params: { threadId: session } },
  ];
  // Whole lines only, each read once.
  let seen = 0, total = null, resumed = null, ended = false;
  const read = (out) => {
    for (let n; (n = out.indexOf("\n", seen)) >= 0; seen = n + 1) {
      let e; try { e = JSON.parse(out.slice(seen, n)); } catch { continue; }
      if (!isObject(e)) continue;
      if (e.method === "thread/tokenUsage/updated" && e.params?.threadId === session) total = e.params.tokenUsage?.total ?? null;
      else if (e.id === 2 && !e.method) resumed = isObject(e.result);
      else if (e.id === 3 && !e.method) ended = true;
    }
    return resumed === false || ended;
  };
  let out = null;
  try { out = await exec("codex", ["app-server", "-c", "check_for_update_on_startup=false"], { input: msgs.map((m) => JSON.stringify(m)).join("\n") + "\n", timeoutMs: CODEX_TIMEOUT_MS, until: read, ...(account ? { account: account.env } : {}) }); } catch {}
  if (typeof out === "string") read(out.endsWith("\n") ? out : out + "\n");
  if (resumed === false) return missing("refused");
  if (resumed !== true) return missing("no_answer");
  if (total == null) return missing("no_count");
  const count = codexCount(total);
  return count ? { covers: "thread", counts: [count] } : missing("invalid");
}
const READERS = { claude: claudeUsed, codex: codexUsed };

// What the harness says the worker's session used: `{ covers, counts }`, or `{ missing }` with why not. `session`: the
// worker's own, as its backend holds it (`{ session }` or `{ missing }`; a pane worker has none, and is given as null).
// Asked only of a harness that is signed in,
// and only once that worker's harness has ended. Never throws. Seams: `exec` the processes module's run, `ready` the
// sign-in gate, `tmp` the folder for Claude Code's private one.
// With ROUTR_NO_USED_READ=1 nothing is asked and there is no entry at all (undefined): a person's own switch, and what
// tests run under (test/setup.mjs), so a cleanup in a test starts no harness.
export async function usedBy(w, session, { exec, tmp, ready = notReady, env = process.env } = {}) {
  if (env.ROUTR_NO_USED_READ === "1") return undefined;
  try {
    const how = HARNESSES[w?.kind]?.session?.used, reader = READERS[how];
    if (!reader) return missing("no_reader");
    const id = sessionId(session?.session);
    if (!id) return missing("no_session");
    if (await ready(workerAccount(w) ?? w.kind)) return missing("signed_out");
    return await reader(w, id, { exec, tmp });
  } catch { return missing("no_answer"); }
}
