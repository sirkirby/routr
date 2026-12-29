// Live check, on THIS machine, of the read that asks a harness what a finished session used (used.ts): one small
// headless turn on each harness that has such a read and is signed in, then the read, set against the total the
// harness's own stream gave for that turn. They must be equal by kind: that is what proves the read on the installed
// version. Antigravity has no such read: its count is the running total its own stream gives at the end of a turn
// (used.ts: streamUsed), so its check is of that: two turns of one conversation, the second in a new process, read
// by the reader a worker's holder uses, where each total must be the one before it plus that turn's own model calls. Run after changing the read, and after
// updating Claude Code, Codex, Grok Build or Antigravity (CONTRIBUTING.md):
//   bun run smoke:used
// It spends one short turn on each harness (two on Antigravity), on its default model, and leaves that one session
// in the harness's own history (a read needs a saved session; Antigravity's second turn continues its first).
// Writes nothing of routr's. Exits 1 when a read is
// missing or differs.
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HARNESSES, KINDS, notReady } from "../src/harnesses/harnesses.ts";
import { start } from "../src/platform/processes.ts";
import { harnessEnv } from "../src/platform/worker-env.ts";
import { usedOf } from "../src/ledger/ledger.ts";
import { agyReader } from "../src/workers/backends/headless-adapters.ts";
import { claudeCounts, codexCount, grokCounts, usedBy } from "../src/ledger/used.ts";

const TASK = "Reply with the single word ONE. Run no command and change no file.";
const TURN_MS = 120000;
const lines = (child, onLine) => { let buf = ""; child.stdout.setEncoding("utf8"); child.stdout.on("data", (d) => { buf += d; for (let n; (n = buf.indexOf("\n")) >= 0; buf = buf.slice(n + 1)) { let e; try { e = JSON.parse(buf.slice(0, n)); } catch { continue; } if (e && typeof e === "object") onLine(e); } }); };
const ended = (child) => new Promise((resolve) => child.on("close", resolve));
const within = (p) => Promise.race([p, new Promise((resolve) => setTimeout(() => resolve("timeout"), TURN_MS))]);

// One turn each, as a headless worker's holder runs it, answering the session id and the stream's own total as counts.
const TURNS = {
  async claude(cwd) {
    const session = randomUUID();
    const c = start("claude", ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", ...HARNESSES.claude.permissions, "--session-id", session], { cwd, env: harnessEnv(), stdio: ["pipe", "pipe", "ignore"] });
    let usage = null;
    const done = new Promise((resolve) => lines(c, (e) => { if (e.type === "result") { usage = e.modelUsage ?? null; resolve(); } }));
    c.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: TASK } }) + "\n");
    const how = await within(done); c.stdin.end(); if (how === "timeout") c.kill(); await ended(c);
    const counts = usage && claudeCounts(usage);
    return { session, counts };
  },
  async codex(cwd) {
    const c = start("codex", ["app-server", "-c", "check_for_update_on_startup=false"], { cwd, env: harnessEnv(), stdio: ["pipe", "pipe", "ignore"] });
    const send = (o) => c.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\n");
    let session = null, total = null;
    const done = new Promise((resolve) => lines(c, (e) => {
      if (e.id === 1 && !e.method) { send({ method: "initialized", params: {} }); send({ id: 2, method: "thread/start", params: { cwd, approvalPolicy: "never", sandbox: "read-only" } }); }
      else if (e.id === 2 && !e.method) { session = e.result?.thread?.id ?? null; if (session) send({ id: 3, method: "turn/start", params: { threadId: session, input: [{ type: "text", text: TASK }] } }); else resolve(); }
      else if (e.method === "thread/tokenUsage/updated" && e.params?.threadId === session) total = e.params.tokenUsage?.total ?? null;
      else if (e.method === "turn/completed" && e.params?.threadId === session) setTimeout(resolve, 1000); // a count after the turn's end would still be taken
    }));
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "routr", version: "0" } } });
    const how = await within(done); c.stdin.end(); if (how === "timeout") c.kill(); await ended(c);
    const one = total && codexCount(total), counts = one && [one];
    return { session, counts };
  },
  // Its stream's total is the turn's, with input not from a cache apart, under the model its first line names: on
  // its default model that is the name the read uses (a model started by an id with an effort ending is counted under
  // the id without it). The session is the one routr names with the registry's flag, as for a worker in a tab or a
  // pane, and it counts only when the stream's first line names the same one, which is the id a headless worker has.
  async grok(cwd) {
    const named = randomUUID(); let session = null;
    const c = start(HARNESSES.grok.executable, ["-p", "--output-format", "stream-json", ...HARNESSES.grok.permissions, HARNESSES.grok.session.flag, named], { cwd, env: harnessEnv(), stdio: ["pipe", "pipe", "ignore"] });
    let model = null, usage = null;
    const done = new Promise((resolve) => lines(c, (e) => { if (e.type === "system" && e.subtype === "init") { model = e.model ?? null; session = e.session_id === named ? named : null; } if (e.type === "result") { usage = session && e.session_id === named ? e.usage ?? null : null; resolve(); } }));
    c.stdin.end(TASK);
    const how = await within(done); if (how === "timeout") c.kill(); await ended(c);
    const u = usage && typeof usage === "object" ? usage : null;
    const input = u && u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens;
    const counts = u && model && grokCounts({ [model]: { inputTokens: input, cachedReadTokens: u.cacheReadTokens, cacheCreationTokens: u.cacheWriteTokens,
      outputTokens: u.outputTokens, reasoningTokens: u.reasoningTokens ?? 0, totalTokens: input + u.outputTokens } }); // its stream leaves out a reasoning count of 0; the read gives it
    return { session, counts };
  },
};

// A harness whose count is its stream's own running total. Each line goes through the reader a headless worker's
// holder uses, and the turn rows are built as the holder builds them, so what is checked is what routr would keep.
// Beside that the raw lines are read here: each raw total must be the one before it plus that turn's own model calls
// (a running total), and the count the reader kept must be that raw total, kind by kind.
const RAW_KINDS = ["input_tokens", "output_tokens", "thinking_tokens", "cache_read_tokens", "total_tokens"];
const STREAMS = {
  async agy(cwd) {
    const turn = async (conversation) => {
      const c = start(HARNESSES.agy.executable, ["--print=", "--input-format", "stream-json", "--output-format", "stream-json", ...HARNESSES.agy.permissions, HARNESSES.agy.dirFlag, cwd, ...(conversation ? ["--conversation", conversation] : [])],
        { cwd, env: harnessEnv(), stdio: ["pipe", "pipe", "ignore"] });
      const read = agyReader(), calls = []; let session = null, result = null, raw = null;
      const done = new Promise((resolve) => lines(c, (e) => {
        const ev = read(JSON.stringify(e));
        if (ev?.session) session = ev.session;
        if (e.event === "step_update" && e.step_update?.state === "DONE" && e.step_update.usage) calls.push(e.step_update.usage);
        if (ev?.result) { result = ev.result; raw = e.result?.usage ?? null; resolve(); }
      }));
      c.stdin.write(JSON.stringify({ event: "user", message: { content: TASK } }) + "\n");
      const how = await within(done); c.stdin.end(); if (how === "timeout") c.kill(); await ended(c);
      return { session, result, raw, calls };
    };
    const first = await turn(null);
    if (!first.session || !first.result?.used) return { why: `routr's reader got no ${first.session ? "count" : "conversation"} from the first turn` };
    const second = await turn(first.session);
    if (second.session !== first.session || !second.result?.used) return { why: second.result?.used ? "the second turn was not in the first one's conversation" : "routr's reader got no count from the second turn" };
    const grew = (before, t) => RAW_KINDS.every((k) => t.raw?.[k] === (before?.[k] ?? 0) + t.calls.reduce((n, u) => n + (u[k] ?? 0), 0));
    if (!grew(null, first) || !grew(first.raw, second)) return { why: "a turn's total is not the total before it plus that turn's own model calls" };
    const same = (t) => { const u = t.result.used; return u.input === t.raw.input_tokens + t.raw.cache_read_tokens && u.cache_read === t.raw.cache_read_tokens && u.output === t.raw.output_tokens && u.reasoning === t.raw.thinking_tokens; };
    if (!same(first) || !same(second)) return { why: "the count routr's reader kept is not the stream's total" };
    const row = (t) => ({ outcome: t.result.failed ? "failed" : "finished", used: { session: t.session, count: t.result.used } });
    return { session: first.session, turns: [row(first), row(second)], last: second.result.used };
  },
};

// The stream's total, read by the same rules as the read's answer and kept as a row would keep it, must be the read's
// answer exactly: every count, every kind, every model's name.
const kept = (covers, counts) => JSON.stringify((usedOf({ covers, counts })?.counts ?? []).map((c) => JSON.stringify(c)).sort());
let failed = false;
for (const kind of KINDS.filter((k) => HARNESSES[k].session?.used)) {
  const label = HARNESSES[kind].label, why = await notReady(kind);
  if (why) { console.log(`${label}: skipped (${why})`); continue; }
  const cwd = mkdtempSync(join(tmpdir(), "routr-smoke-used-"));
  try {
    if (HARNESSES[kind].session.used === "stream") {
      const seen = await STREAMS[kind](cwd), used = seen.why ? null : await usedBy({ kind, name: "smoke" }, { session: seen.session }, { env: {}, turns: seen.turns });
      const ok = Boolean(used) && !used.missing && kept(used.covers, used.counts) === kept(used.covers, [seen.last]);
      failed ||= !ok;
      console.log(`${label}: ${ok ? "ok" : "FAILED"}: ${seen.why ?? (used.missing ? `no count is kept (${used.missing})` : ok ? "its stream's total is a running total, and the last one is kept" : "what is kept differs from its last total")}; covers ${used?.covers ?? "nothing"}`);
      continue;
    }
    const turn = await TURNS[HARNESSES[kind].session.used](cwd);
    if (!turn.session || !turn.counts) { failed = true; console.log(`${label}: FAILED (its stream gave no ${turn.session ? "total" : "session"} for the turn)`); continue; }
    const used = await usedBy({ kind, name: "smoke" }, { session: turn.session }, { env: {} });
    const ok = !used.missing && kept(used.covers, turn.counts) === kept(used.covers, used.counts);
    failed ||= !ok;
    console.log(`${label}: ${ok ? "ok" : "FAILED"}: the read ${used.missing ? `has no count (${used.missing})` : ok ? "equals the stream" : "differs from the stream"}; covers ${used.covers ?? "nothing"}`);
    if (!ok && !used.missing) console.log(`  stream ${kept(used.covers, turn.counts)}\n  read   ${kept(used.covers, used.counts)}`);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}
process.exit(failed ? 1 : 0);
