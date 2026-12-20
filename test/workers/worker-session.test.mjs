import { expect, test } from "bun:test";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scratch } from "../helpers.mjs";
import { assignSession, findSession, workerSession } from "../../src/workers/worker-session.ts";
import { plan, terminalPlan } from "../../src/harnesses/start-plan.ts";
import { firstMessage } from "../../src/workers/backends/backend-terminal.mjs";

const withHome = async (fn) => {
  const was = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }, home = scratch("session-home");
  process.env.HOME = process.env.USERPROFILE = home;
  try { return await fn(home); } finally { for (const [k, v] of Object.entries(was)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
};
const day = (t) => { const d = new Date(t); return [String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")]; };
const V7 = "01a1f952-b5ab-7fe0-89e1-f7887d45923e", OTHER = "01a1f952-0000-7fe0-89e1-f7887d45923e", V4 = "8d997247-4335-4a7b-8a2e-d883ab27799f";
const rollout = (id, at, texts) => [{ type: "session_meta", payload: { id, timestamp: new Date(at).toISOString(), cwd: "/w" } },
  { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions" }] } },
  ...texts.map((text) => ({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } }))].map((l) => JSON.stringify(l)).join("\n") + "\n";
const writeRollout = (root, name, body, at) => { const dir = join(root, "sessions", ...day(at)); mkdirSync(dir, { recursive: true }); const f = join(dir, name); writeFileSync(f, body); utimesSync(f, at / 1000, at / 1000); return f; };

test("Codex: the session whose own record holds this worker's first message, started after its runner; never another worker's, an older one, or an earlier one of the same name", async () => {
  await withHome(async (home) => {
    const root = join(home, ".codex"), since = Date.now() - 5000, message = firstMessage("/runs/b-one/prompt.md");
    const w = { kind: "codex", name: "b-one" };
    expect(findSession(w, { message, since })).toBeNull();
    // Another worker's pointer, a session from before this runner, and this text only as part of a longer message.
    writeRollout(root, "rollout-a.jsonl", rollout(OTHER, since + 100, [firstMessage("/runs/b-two/prompt.md")]), since + 100);
    writeRollout(root, "rollout-old.jsonl", rollout(OTHER, since - 60000, [message]), since + 200);
    writeRollout(root, "rollout-part.jsonl", rollout(OTHER, since + 300, [`${message} and more`]), since + 300);
    expect(findSession(w, { message, since })).toBeNull();
    writeRollout(root, "rollout-b.jsonl", rollout(V7, since + 1000, [message]), since + 1000);
    expect(findSession(w, { message, since })).toBe(V7);
    // An id that is not a session id is never named.
    writeRollout(root, "rollout-c.jsonl", rollout("not-an-id", since + 2000, [message]), since + 2000);
    expect(findSession(w, { message, since })).toBe(V7);
    // An extra account's folder is the one read.
    const extra = join(home, "codex-work");
    expect(findSession({ ...w, subscription: "codex-work", config_dir: extra }, { message, since })).toBeNull();
    writeRollout(extra, "rollout-d.jsonl", rollout(V7, since + 1000, [message]), since + 1000);
    expect(findSession({ ...w, subscription: "codex-work", config_dir: extra }, { message, since })).toBe(V7);
  });
});

test("Codex: a subagent's session and a fork, which hold a copy of the worker's first message, are never taken for the worker's own", async () => {
  await withHome(async (home) => {
    const root = join(home, ".codex"), since = Date.now() - 5000, message = firstMessage("/runs/b-one/prompt.md"), w = { kind: "codex", name: "b-one" };
    const copy = (name, id, from) => { const [head, ...rest] = rollout(id, since + 2000, [message]).split("\n"), v = JSON.parse(head); writeRollout(root, name, [JSON.stringify({ ...v, payload: { ...v.payload, ...from } }), ...rest].join("\n"), since + 2000); };
    const THIRD = "01a1f952-1111-7fe0-89e1-f7887d45923e";
    // Each field is enough, and each copy is left out while it is the only session there (two would name neither anyway).
    copy("rollout-copy.jsonl", OTHER, { session_id: V7, parent_thread_id: V7, thread_source: "subagent" });
    expect(findSession(w, { message, since })).toBeNull();
    copy("rollout-copy.jsonl", THIRD, { session_id: THIRD, forked_from_id: V7, source: "cli" });
    expect(findSession(w, { message, since })).toBeNull();
    // As Codex writes a subagent started with its parent's history: both.
    copy("rollout-sub.jsonl", OTHER, { session_id: V7, parent_thread_id: V7, forked_from_id: V7, thread_source: "subagent" });
    writeRollout(root, "rollout-own.jsonl", rollout(V7, since + 1000, [message]), since + 1000);
    expect(findSession(w, { message, since })).toBe(V7);
    // Two that each started on their own are still not told apart by a guess.
    writeRollout(root, "rollout-twin.jsonl", rollout("01a1f952-2222-7fe0-89e1-f7887d45923e", since + 1500, [message]), since + 1500);
    expect(findSession(w, { message, since })).toBeNull();
  });
});

test("Antigravity: the conversation whose own transcript starts with this worker's first message, at or after its runner started", async () => {
  await withHome(async (home) => {
    const brain = join(home, ".gemini", "antigravity-cli", "brain"), since = Date.now(), message = firstMessage("/runs/b-agy/prompt.md"), w = { kind: "agy", name: "b-agy" };
    const transcript = (id, first, at = since + 500) => {
      const dir = join(brain, id, ".system_generated", "logs"); mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "transcript.jsonl"), [JSON.stringify({ step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", created_at: new Date(at).toISOString(), content: `<USER_REQUEST>\n${first}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\n</ADDITIONAL_METADATA>` }), "{cut"].join("\n"));
    };
    expect(findSession(w, { message, since })).toBeNull();
    // Another worker's pointer, a conversation from before this runner, a longer first message, a folder that is no id.
    transcript(OTHER.replace(/^01a1/, "aaaa").replace("-7fe0-", "-4fe0-"), firstMessage("/runs/b-x/prompt.md"));
    transcript("8d997247-4335-4a7b-8a2e-000000000001", message, since - 60000);
    transcript("8d997247-4335-4a7b-8a2e-000000000002", `${message} and more`);
    transcript("not-an-id", message);
    expect(findSession(w, { message, since })).toBeNull();
    transcript(V4, message);
    expect(findSession(w, { message, since })).toBe(V4);
  });
});

test("a worker's id: what its runner assigned, else found, else why not; a found one is waited for only when asked", async () => {
  expect(await workerSession({ kind: "claude" }, { assigned: { session: V4 } })).toEqual({ session: V4 });
  expect(await workerSession({ kind: "grok" }, { assigned: { session: V4 } })).toEqual({ session: V4 });
  for (const kind of ["claude", "grok"]) expect(await workerSession({ kind }, { assigned: null })).toEqual({ missing: "not_assigned" });
  expect(await workerSession({ kind: "kiro" }, {})).toEqual({ missing: "no_source" });
  await withHome(async () => {
    let t = 0, slept = 0;
    const got = await workerSession({ kind: "codex", name: "b-w" }, { message: "x", since: Date.now(), wait: 1000, sleep: async (ms) => { slept += ms; t += ms; }, now: () => t });
    expect(got).toEqual({ missing: "not_found" });
    expect(slept).toBe(1000);
    expect(await workerSession({ kind: "codex", name: "b-w" }, { message: "x", since: Date.now() })).toEqual({ missing: "not_found" });
  });
});

test("Codex: a session is found under the day its runner started, the calendar day after, or the day of the lookup, whatever clock paces the wait", async () => {
  // Fixed local times either side of a midnight, and a fixed day for every lookup. Launch paces its wait with a clock
  // that counts from the start of its own process, which is no date.
  const at = (...d) => new Date(...d).getTime(), before = at(2026, 5, 10, 23, 59, 50), after = at(2026, 5, 11, 0, 0, 10), message = firstMessage("/runs/b-late/prompt.md");
  const w = { kind: "codex", name: "b-late" }, find = (since, today) => findSession(w, { message, since, today });
  await withHome(async (home) => {
    const look = () => workerSession(w, { message, since: before, now: () => 1234, today: () => after + 5000 });
    expect(await look()).toEqual({ missing: "not_found" });
    writeRollout(join(home, ".codex"), "rollout-late.jsonl", rollout(V7, after, [message]), after);
    expect(await look()).toEqual({ session: V7 });
    expect(find(before, at(2026, 8, 1, 12))).toBe(V7); // months later: the day after the runner's is read whenever it is looked for
  });
  // Filed under the runner's own day, looked for later.
  await withHome(async (home) => {
    writeRollout(join(home, ".codex"), "rollout-early.jsonl", rollout(V7, before + 6000, [message]), before + 6000);
    expect(find(before, at(2026, 8, 1, 12))).toBe(V7);
  });
  // A runner started just after midnight: its own day, and the day before for a session started within the slack before it.
  for (const shift of [1500, -1500]) await withHome(async (home) => {
    const start = at(2026, 5, 11, 0, 0, 1);
    writeRollout(join(home, ".codex"), "rollout-edge.jsonl", rollout(V7, start + shift, [message]), start + shift);
    expect([shift, find(start, at(2026, 8, 1, 12))]).toEqual([shift, V7]);
  });
  // A session that started two days on (the machine slept): found on the day it was filed, as it was before, and
  // not from another day, whose lookup reads neither its folder nor any other but the three above.
  await withHome(async (home) => {
    const later = at(2026, 5, 12, 9, 0, 0);
    writeRollout(join(home, ".codex"), "rollout-slept.jsonl", rollout(V7, later, [message]), later);
    expect([find(before, later + 60000), find(before, at(2026, 5, 13, 9)), find(before, at(2026, 8, 1, 12))]).toEqual([V7, null, null]);
    expect(await workerSession(w, { message, since: before, now: () => 1234, today: () => later + 60000 })).toEqual({ session: V7 }); // the day given, not the pacing clock
    // Nor is the machine's own clock read beside the day given: a session filed under the real today stays unread.
    // (Every day this test names is in June 2026, behind the real clock, so the real today is never one of them.)
    writeRollout(join(home, ".codex"), "rollout-now.jsonl", rollout(OTHER, Date.now(), [message]), Date.now());
    expect(find(before, at(2026, 5, 13, 9))).toBeNull();
  });
  // The clocks change (a 23-hour local day): the day after is still the next calendar day.
  const was = process.env.TZ; process.env.TZ = "America/Detroit";
  try {
    await withHome(async (home) => {
      const late = at(2026, 2, 7, 23, 59, 50), next = at(2026, 2, 8, 0, 0, 10);
      writeRollout(join(home, ".codex"), "rollout-dst.jsonl", rollout(V7, next, [message]), next);
      expect(find(late, at(2026, 8, 1, 12))).toBe(V7);
    });
  } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
});

test("assigning: a fresh UUIDv4 for Claude Code and for Grok, nothing for the others", async () => {
  for (const kind of ["claude", "grok"]) {
    const a = await assignSession(kind);
    expect(a.session).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect((await assignSession(kind)).session).not.toBe(a.session);
  }
  for (const kind of ["codex", "agy", "kiro"]) expect(await assignSession(kind)).toBeNull();
});

test("the assigned id is the harness's own flag, before the first message; no other harness takes one", () => {
  const p = terminalPlan({ kind: "claude", model: "m", cwd: "/w", session: V4 }, "go");
  expect(p.argv.slice(-3)).toEqual(["--session-id", V4, "go"]);
  expect(terminalPlan({ kind: "grok", model: "m", cwd: "/w", session: V4 }, "go").argv.slice(-3)).toEqual(["-s", V4, "go"]);
  for (const kind of ["codex", "kiro"]) expect(plan({ kind, model: "m", cwd: "/w", session: V4 }).argv).not.toContain(V4);
  expect(plan({ kind: "claude", model: "m", cwd: "/w" }).argv).not.toContain("--session-id");
  expect(plan({ kind: "grok", model: "m", cwd: "/w" }).argv).not.toContain("-s");
});
