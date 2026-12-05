// Live check, on THIS machine, of the read that asks a harness what a finished session used (used.mjs): one small
// headless turn on each harness that has such a read and is signed in, then the read, set against the total the
// harness's own stream gave for that turn. They must be equal by kind: that is what proves the read on the installed
// version. Run after changing the read, and after updating Claude Code or Codex (CONTRIBUTING.md):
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
import { modelName, usedOf } from "../src/lib/ledger.mjs";
import { usedBy } from "../src/lib/used.mjs";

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
    const counts = usage && Object.entries(usage).map(([model, v]) => ({ model, input: v.inputTokens + v.cacheReadInputTokens + v.cacheCreationInputTokens, cache_read: v.cacheReadInputTokens, cache_write: v.cacheCreationInputTokens, output: v.outputTokens }));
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
    const counts = total && [{ input: total.inputTokens, cache_read: total.cachedInputTokens, cache_write: total.cacheWriteInputTokens, output: total.outputTokens }];
    return { session, counts };
  },
};

// By kind, for each model the stream named (Codex names none): what the two do not both have counts as different.
const same = (stream, read) => stream.length === read.length && stream.every((s) => { const r = read.find((x) => (x.model ?? null) === modelName(s.model)); return r && ["input", "cache_read", "cache_write", "output"].every((k) => (s[k] ?? null) === (r[k] ?? null)); });
let failed = false;
for (const kind of KINDS.filter((k) => HARNESSES[k].session?.used)) {
  const label = HARNESSES[kind].label, why = await notReady(kind);
  if (why) { console.log(`${label}: skipped (${why})`); continue; }
  const cwd = mkdtempSync(join(tmpdir(), "routr-smoke-used-"));
  try {
    const turn = await TURNS[HARNESSES[kind].session.used](cwd);
    if (!turn.session || !turn.counts) { failed = true; console.log(`${label}: FAILED (its stream gave no ${turn.session ? "total" : "session"} for the turn)`); continue; }
    const used = await usedBy({ kind, name: "smoke" }, { session: turn.session }, { env: {} });
    const ok = !used.missing && same(turn.counts, used.counts);
    failed ||= !ok;
    console.log(`${label}: ${ok ? "ok" : "FAILED"}: the read ${used.missing ? `has no count (${used.missing})` : ok ? "equals the stream" : "differs from the stream"}; covers ${used.covers ?? "nothing"}`);
    // Printed as a row would keep them: numbers, and a model's name only when it is a plain word.
    if (!ok && !used.missing) console.log(`  stream ${JSON.stringify(usedOf({ covers: used.covers, counts: turn.counts })?.counts ?? "not a count a row would keep")}\n  read   ${JSON.stringify(used.counts)}`);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}
process.exit(failed ? 1 : 0);
