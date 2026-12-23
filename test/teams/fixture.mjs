import { afterEach, expect } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { scratch } from "../helpers.mjs";
import { team } from "../../src/teams/team.ts";
import { STATE_DIR } from "../../src/platform/state-files.ts";
import { localProject } from "../../src/platform/git-checkout.ts";

const original = process.env.ROUTR_HOME;
afterEach(() => { if (original === undefined) delete process.env.ROUTR_HOME; else process.env.ROUTR_HOME = original; });
export const lead = (session) => ({ role: "lead", harness: "fixture", session, instance: session + "-live" });
export const alpha = lead("alpha"), beta = lead("beta");
export const spec = (name, digit, isolated = false) => ({ name, run: digit.repeat(32), isolated, session: name + "-" + digit, harness: "fixture" });
export const worker = (s) => ({ ...lead(s.session), role: "worker", run: s.run });
export function fixture() {
  const home = scratch("team"), cwd = join(home, "project"), peer = join(home, "peer");
  process.env.ROUTR_HOME = home;
  mkdirSync(cwd);
  const git = (...args) => {
    const r = Bun.spawnSync(["git", "-C", cwd, ...args], { env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" } });
    expect(r.exitCode).toBe(0);
  };
  git("init", "-q", "-b", "main");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "-q", "--allow-empty", "-m", "initial");
  git("worktree", "add", "-q", "-b", "peer", peer);
  let time = Date.UTC(2026, 1, 10, 12);
  const clock = () => time, open = (dir = cwd) => team(dir, { clock, lease: 1000 });
  const file = join(STATE_DIR(), "teams", localProject(cwd) + ".json");
  const api = open();
  function start(owner, s) {
    const id = api.reserve(owner, s);
    api.launch(owner, s.run, "accepted");
    expect(api.join(worker(s))).toEqual({ participant: id, state: "joined" });
    return id;
  }
  return { home, cwd, peer, file, api, open, start, clock, advance(ms) { time += ms; } };
}
