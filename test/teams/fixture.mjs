import { inbox, peerHistory, receive, sent, setPeers, submit } from "../../src/teams/mail.ts";
import { projectStore } from "../../src/teams/store.ts";
import { describe, end, enrol, findOrMake, sameSession, roster } from "../../src/teams/participants.ts";
import { available, retireGone } from "../../src/teams/run.ts";
import { leadCommand } from "../../src/teams/lead-command.ts";
import { COMMANDS } from "../../src/cli/command-table.ts";
import { askCommand } from "../../src/teams/worker-mail.ts";
import { test as run } from "bun:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join as path } from "node:path";
import { fixtureGit, scratch } from "../helpers.mjs";
import { recordStore, newRecord } from "../../src/workers/worker-record.ts";
import { STATE_DIR } from "../../src/platform/state-files.ts";
import { localProject } from "../../src/platform/git-checkout.ts";

// A hook registered at import time would cover only the first suite loading this helper.
// Always restore the caller's state root, including when a fixture assertion fails.
export const test = (title, body, limit) => run(title, async () => {
  const original = process.env.ROUTR_HOME;
  try { await body(); }
  finally { if (original === undefined) delete process.env.ROUTR_HOME; else process.env.ROUTR_HOME = original; }
}, limit);
// Hold the mailbox when the session checks its environment just before an edit.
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
export const lead = (session) => ({ role: "lead", harness: "claude", session, instance: session + "-live" });
export const alpha = lead("alpha"), beta = lead("beta");
// A worker as launch records it: its name and its record's id.
export const spec = (name, digit) => ({ name, run: digit.repeat(32) });
// What a lead's team tools do, without a harness session around them: the tests of mail and membership say who calls.
function team(cwd, { clock, lease }) {
  const project = projectStore(cwd, clock);
  const there = (m) => available(project, m), strict = (m) => available(project, m, { strict: true });
  const as = (who, fn) => project.edit((s, now, archived) => { const me = s.members.find(m => sameSession(m, who) && m.status === "open"); if (!me) throw Error(); me.seen = now; retireGone(project, s.members, me); return fn(s, me, now, archived); });
  return {
    join: who => project.edit((s, now) => ({ participant: findOrMake(s, who, now).id })),
    leave: who => as(who, (s, me) => end(s.members, me)),
    roster: (who) => as(who, (s, me, now) => roster(s.members, me, now, lease, there)),
    describe: (who, text) => as(who, (_s, me) => describe(me, text)),
    enrol: (who, worker) => as(who, (s, me, now, archived) => enrol(s.members, me, worker, now, archived)),
    peers: (who, left, right, allow) => as(who, (s, me) => setPeers(s, me, left, right, allow, () => {})),
    peerHistory: (who, id) => as(who, (s, me) => peerHistory(s, me, id)),
    message: (who, action) => as(who, (s, me, now) => submit(s, me, now, action, strict, there)),
    status: (who, id) => as(who, (s, me, now) => sent(s, me, now, id, false, there)),
    cancel: (who, id) => as(who, (s, me, now) => sent(s, me, now, id, true, there)),
    inbox: (who, open = false) => as(who, (s, me) => inbox(s, me, open ? "open" : "unread")),
    read: (who, id) => as(who, (s, me) => receive(s, me, id, "read")),
    ack: (who, id) => as(who, (s, me) => receive(s, me, id, "ack")),
  };
}
export function fixture() {
  const home = scratch("team"), cwd = path(home, "project"), peer = path(home, "peer");
  process.env.ROUTR_HOME = home;
  mkdirSync(cwd);
  const git = (...args) => fixtureGit(cwd, ...args);
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "initial");
  git("worktree", "add", "-q", "-b", "peer", peer);
  let time = Date.UTC(2026, 1, 10, 12);
  const clock = () => time, open = (dir = cwd) => team(dir, { clock, lease: 1000 });
  const file = path(STATE_DIR(), "teams", localProject(cwd) + ".json");
  const api = open();
  // The record a launch leaves of a worker, in the peer worktree.
  function prepare(s, kind = "codex", where = { backend: "headless" }) {
    const store = recordStore(), folder = store.runDir(s.name);
    mkdirSync(folder, { recursive: true });
    store.write(folder, newRecord({ id: s.run, name: s.name, kind, cwd: peer, model: "fixture" }, where));
  }
  // A worker its lead launched: recorded, then in the team.
  function start(owner, s, kind) {
    prepare(s, kind);
    return api.enrol(owner, s);
  }
  // What cleanup leaves of it: nothing.
  const cleanup = (s) => rmSync(recordStore().runDir(s.name), { recursive: true, force: true });
  // The worker's own shell: its routr commands, with what launch put in its environment.
  // Every answer a worker's command gives in these flows holds only the fields its contract lists.
  const listed = (command) => (r) => {
    const stray = Object.keys(r).filter((k) => !["ok", "headline", "unavailable", "warnings", "next", "error", ...COMMANDS[command].contract.fields].includes(k));
    if (stray.length) throw new Error(`a worker's ${command} returned ${stray.join(", ")}, which its contract does not list`);
    return r;
  };
  function shell(s, over = {}) {
    const env = { ROUTR_HOME: home, ROUTR_WORKER: "1", ROUTR_WORKER_NAME: s.name, ROUTR_WORKER_RUN: s.run, ...over };
    let n = 0;
    const text = (body) => { const file = path(home, `text-${s.name}-${++n}.md`); writeFileSync(file, body); return file; };
    const setup = { env, clock, pause: async () => {} };
    return {
      env, text,
      ask: (body, timeout = "0s", more) => askCommand(["--question-file", text(body), "--timeout", timeout], { ...setup, ...more }),
      again: (question, timeout = "0s") => askCommand(["--question", question, "--timeout", timeout], setup),
      inbox: (...args) => leadCommand("inbox", args, setup).then(listed("inbox")),
      message: (...args) => leadCommand("message", args, setup).then(listed("message")),
    };
  }
  return { home, cwd, peer, file, api, open, start, prepare, cleanup, shell, clock, advance(ms) { time += ms; } };
}
