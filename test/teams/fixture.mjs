import { messageKey, submit } from "../../src/teams/mail.ts";
import { projectStore } from "../../src/teams/store.ts";
import { expect, test as run } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureGit, scratch } from "../helpers.mjs";
import { recordStore, newRecord } from "../../src/workers/worker-record.ts";
import { team } from "../../src/teams/team.ts";
import { STATE_DIR } from "../../src/platform/state-files.ts";
import { localProject } from "../../src/platform/git-checkout.ts";

// A hook registered at import time would cover only the first suite loading this helper.
// Always restore the caller's state root, including when a fixture assertion fails.
export const test = (title, body) => run(title, async () => {
  const original = process.env.ROUTR_HOME;
  try { await body(); }
  finally { if (original === undefined) delete process.env.ROUTR_HOME; else process.env.ROUTR_HOME = original; }
});
// A Claude session reads its own evidence again before each attempt at the
// mailbox, outside the project guard. Acting at the next such read places a
// change exactly between two steps of one call: after its approval is spent and
// before its result is published, or after readiness and before the join. Arm
// it right before the call under test.
export function atNextCheck(env, file, act) {
  const value = env.CLAUDE_CODE_ENTRYPOINT;
  Object.defineProperty(env, "CLAUDE_CODE_ENTRYPOINT", { configurable: true, enumerable: true, get() {
    if (!existsSync(file + ".takeover")) {
      Object.defineProperty(env, "CLAUDE_CODE_ENTRYPOINT", { configurable: true, enumerable: true, writable: true, value });
      act();
    }
    return value;
  } });
}
export const lead = (session) => ({ role: "lead", harness: "fixture", session, instance: session + "-live" });
export const alpha = lead("alpha"), beta = lead("beta");
export const spec = (name, digit, isolated = false) => ({ name, run: digit.repeat(32), isolated, session: name + "-" + digit, harness: "claude" });
export const worker = (s) => ({ ...lead(s.session), harness: s.harness, role: "worker", run: s.run });
export function fixture() {
  const home = scratch("team"), cwd = join(home, "project"), peer = join(home, "peer");
  process.env.ROUTR_HOME = home;
  mkdirSync(cwd);
  const git = (...args) => fixtureGit(cwd, ...args);
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "initial");
  git("worktree", "add", "-q", "-b", "peer", peer);
  let time = Date.UTC(2026, 1, 10, 12);
  const clock = () => time, open = (dir = cwd) => team(dir, { clock, lease: 1000 });
  const file = join(STATE_DIR(), "teams", localProject(cwd) + ".json");
  const api = open();
  function prepare(s) {
    const store = recordStore(), folder = store.runDir(s.name);
    mkdirSync(folder, { recursive: true });
    store.write(folder, newRecord({ id: s.run, name: s.name, kind: s.harness, cwd: peer, model: "fixture" }, { backend: "headless" }));
  }
  function reserve(owner, s, hook) {
    prepare(s);
    return recordStore().tryRead(s.name, () => api.reserve(owner, s, hook));
  }
  function confirm(owner, s) {
    writeFileSync(join(recordStore().runDir(s.name), "state.json"), JSON.stringify({
      format: 1, state: "working", session_id: s.session, gen: 1, turn: 1, turns: [{ turn: 1 }],
    }));
  }
  function start(owner, s) {
    const id = reserve(owner, s);
    confirm(owner, s);
    api.launch(owner, s.run, "accepted");
    expect(api.join(worker(s))).toEqual({ participant: id, state: "joined" });
    return id;
  }
  return { home, cwd, peer, file, api, open, start, prepare, reserve, confirm, clock, advance(ms) { time += ms; } };
}

export function fill(cwd, clock, owner) {
  return projectStore(cwd, clock).edit((s, now) => {
    const sender = s.members.find(m => m.id !== owner && !m.worker);
    const send = () => submit(s, sender, now, { key: messageKey(now), request: true, text: "pending", to: owner }, () => true);
    const first = send();
    for (let i = 1; i < 256; i++) send();
    return first.message_id;
  });
}
