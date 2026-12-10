// Live check, on THIS machine, of the read that asks a harness what a finished session used (used.mjs): one small
// headless turn on each harness that has such a read and is signed in, then the read, set against the total the
// harness's own stream gave for that turn. They must be equal by kind: that is what proves the read on the installed
// version. Run after changing the read, and after updating Claude Code, Codex or Grok Build (CONTRIBUTING.md):
//   bun run smoke:used
// It spends one short turn on each harness, on its default model, and leaves that one session in the harness's own
// history (the read needs a saved session). Writes nothing of routr's. Exits 1 when a read is missing or differs.
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HARNESSES, KINDS, notReady } from "../src/lib/harnesses.mjs";
import { start } from "../src/lib/processes.mjs";
import { harnessEnv } from "../src/lib/worker-env.mjs";
import { usedOf } from "../src/lib/ledger.mjs";
import { claudeCounts, codexCount, cursorCounts, usedBy } from "../src/lib/used.mjs";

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
  async cursor(cwd) {
    const named = randomUUID(); let session = null;
    const c = start(HARNESSES.cursor.executable, ["-p", "--output-format", "stream-json", ...HARNESSES.cursor.permissions, HARNESSES.cursor.session.flag, named], { cwd, env: harnessEnv(), stdio: ["pipe", "pipe", "ignore"] });
    let model = null, usage = null;
    const done = new Promise((resolve) => lines(c, (e) => { if (e.type === "system" && e.subtype === "init") { model = e.model ?? null; session = e.session_id === named ? named : null; } if (e.type === "result") { usage = session && e.session_id === named ? e.usage ?? null : null; resolve(); } }));
    c.stdin.end(TASK);
    const how = await within(done); if (how === "timeout") c.kill(); await ended(c);
    const u = usage && typeof usage === "object" ? usage : null;
    const input = u && u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens;
    const counts = u && model && cursorCounts({ [model]: { inputTokens: input, cachedReadTokens: u.cacheReadTokens, cacheCreationTokens: u.cacheWriteTokens,
      outputTokens: u.outputTokens, reasoningTokens: u.reasoningTokens ?? 0, totalTokens: input + u.outputTokens } }); // its stream leaves out a reasoning count of 0; the read gives it
    return { session, counts };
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
