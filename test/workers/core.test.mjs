// Workers in herdr-core: `routr watch`, and doctor. No hc and no harness run.
import { expect, test } from "bun:test";
import { changes, statusReport } from "../../src/workers/watch.ts";
import { KINDS, HARNESSES } from "../../src/harnesses/harnesses.ts";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cliEnv, scratch, SCRIPT } from "../helpers.mjs";

const decoded = (s) => Object.fromEntries(s.slice("\x1b]7501;".length, -2).split(":").map((f) => f.split("=", 2)));
test("a worker's state reads as program status, in core's encoding, under its harness's own name", () => {
  for (const [state, status] of [["starting", "working"], ["working", "working"], ["waiting", "working"], ["idle", "done"], ["stopped", "idle"], ["failed", "error"], ["no_task", "error"], ["lost", "error"], ["unreachable", "error"]]) {
    const s = statusReport({ name: "w1", kind: "grok", state });
    expect(s.startsWith("\x1b]7501;")).toBe(true);
    expect(s.endsWith("\x1b\\")).toBe(true);
    expect(decoded(s).state).toBe(status);
    expect(decoded(s).app).toBe("grok");
    expect(Buffer.from(s.split("title=")[1].slice(0, -2), "base64").toString()).toBe("w1");
  }
  // It may be running: the last report stands.
  expect(statusReport({ name: "w1", kind: "grok", state: "unreadable" })).toBeNull();
  for (const k of KINDS) expect(typeof HARNESSES[k].app).toBe("string");
});

test("watch says each change once, and only fixed words and paths", () => {
  const seen = { turns: new Set(), state: null, turn: null, tool: null };
  const v = (o) => ({ name: "w1", kind: "claude", state: "working", turn: 1, tasks: 0, last_tool: null, turns: [{ turn: 1, outcome: "running", report: null }], ...o });
  expect(changes(v({ state: "starting", turn: 0, turns: [] }), seen)).toEqual(["starting"]);
  expect(changes(v({}), seen)).toEqual(["working, turn 1"]);
  expect(changes(v({}), seen)).toEqual([]);
  expect(changes(v({ last_tool: "Bash" }), seen)).toEqual(["working, turn 1, Bash"]);
  expect(changes(v({ last_tool: "Bash" }), seen)).toEqual([]);
  expect(changes(v({ last_tool: "Read", tasks: 2 }), seen)).toEqual(["working, turn 1, Read, 2 background commands"]);
  expect(changes(v({ last_tool: "Read", tasks: 1 }), seen)).toEqual(["working, turn 1, Read, 1 background command"]);
  expect(changes(v({ last_tool: "Read", tasks: 0 }), seen)).toEqual(["working, turn 1, Read"]);
  const ended = v({ state: "idle", last_tool: "Read", turns: [{ turn: 1, outcome: "finished", report: "/r/turn-1.md" }] });
  expect(changes(ended, seen, "12:00:00")).toEqual(["12:00:00  turn 1 ended (finished): report at /r/turn-1.md", "12:00:00  idle, turn 1"]);
  expect(changes(ended, seen)).toEqual([]);
  expect(changes(v({ state: "unreadable", turns: [] }), seen)).toEqual([]);
});

test("doctor sends an app user to neither the older herdr nor its skill, and says what the app gives", async () => {
  const { nextSteps, render } = await import("../../src/setup/doctor.ts");
  const r = (core, herdr) => ({ runtime: "routr 0.0.0-dev (from source)", from_source: true, core, herdr, skill: [], harnesses: {}, decision: [],
    config: { path: "/c.json", exists: true, subscriptions: [], off: [], problems: [], notes: [] }, auto_update: { on: false, why_off: "running from source" }, next_steps: [] });
  const none = { path: null, inside_terminal: false }, app = { path: "/bin/hc", inside_terminal: true }, installed = { path: "/bin/hc", inside_terminal: false };
  const told = (x) => nextSteps(x).filter((s) => /herdr/i.test(s));
  // Neither: both ways to see workers are named.
  expect(told(r(none, { path: null, skill: false }))[0]).toContain("https://herdr.dev/download/");
  // Terminal herdr without its skill still needs it for panes; with the app it does not.
  expect(told(r(none, { path: "/bin/herdr", skill: false }))[0]).toContain("skills add herdrdev/herdr");
  expect(told(r(app, { path: "/bin/herdr", skill: false }))).toEqual([]);
  // A lead in herdr uses panes and needs the skill, whatever else is installed.
  const inHerdr = r(installed, { path: "/bin/herdr", skill: false, inside_session: true });
  expect(told(inHerdr)[0]).toContain("skills add herdrdev/herdr");
  expect(render(inHerdr)).toContain("herdr skill not found");
  // With the app and no herdr, usage adds no dependency.
  expect(told(r(app, { path: null, skill: false }))).toEqual([]);
  const inApp = render(r(app, { path: null, skill: false }));
  expect(inApp).not.toContain("Grok Build's usage");
  expect(inApp).toContain("a tab of its own in the Herdr app");
  expect(inApp).toContain("The Herdr app does not need it otherwise");
  expect(inApp).not.toContain("herdr skill");
  expect(render(r(installed, { path: "/bin/herdr", skill: false }))).toContain("a lead in the Herdr app shows each worker");
  // In an app terminal with no hc on PATH a launch starts nothing (it does not run headless): doctor says so, once as its
  // line and once as the step, and does not send the person to install what they are already in.
  const inTab = { execution: "terminal", lead: "a terminal of the Herdr app (herdr-core)", workers: "each worker runs in a tab of its own" };
  for (const herdr of [{ path: null, skill: false }, { path: "/bin/herdr", skill: false }]) for (const off_path of [null, "/home/u/.local/bin/hc"]) {
    const lost = { ...r({ path: null, off_path, inside_terminal: true }, herdr), where: inTab };
    // Every step, not only those that name herdr: found in a usual folder, the step names it; found nowhere, it says so.
    expect(nextSteps(lost)).toEqual([expect.stringContaining("at least one harness"), expect.stringContaining("routr skill"), off_path
      ? "You are in a terminal of the Herdr app and `hc` is installed at /home/u/.local/bin/hc but not on PATH: routr launch starts no worker from here until it is on PATH. Add its folder to PATH"
      : "You are in a terminal of the Herdr app and `hc` was not found on PATH or in the usual install folders: routr launch starts no worker from here until it is on PATH. Find `hc` and add its folder to PATH",
      ...(herdr.path ? ["Install herdr's agent skill: npx skills add herdrdev/herdr --skill herdr -g"] : [])]); // herdr's skill is asked for as before
    expect(render(lost)).toContain(`herdr-core terminal, but \`hc\` is not on PATH${off_path ? " (it is at /home/u/.local/bin/hc)" : ""}: routr launch needs it here and starts no worker without it`);
    expect(render(lost)).not.toContain("headless");
    expect(render(lost)).not.toContain("you are in"); // the line that would say each worker gets a tab is left out
  }
  // The same terminal with hc on PATH keeps its line and gains no step.
  expect(nextSteps(r(app, { path: null, skill: false })).filter((s) => s.includes("hc"))).toEqual([]);
  expect(render({ ...r(app, { path: null, skill: false }), where: inTab })).toContain("you are in a terminal of the Herdr app (herdr-core): each worker runs in a tab of its own");
  expect(render(r(none, { path: null, skill: false }))).toContain("Without it, workers run headless");
});

test("doctor, run in a Herdr app terminal with hc in a usual install folder and not on PATH, finds it there and names the folder", () => {
  const home = scratch("core-off-path"), bin = join(home, "bin"), local = join(home, ".local", "bin"), win = process.platform === "win32";
  mkdirSync(bin, { recursive: true }); mkdirSync(local, { recursive: true });
  if (win) writeFileSync(join(local, "hc.cmd"), "@echo off\r\n");
  else { writeFileSync(join(local, "hc"), "#!/bin/sh\n"); chmodSync(join(local, "hc"), 0o755); }
  const doctor = (over) => JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, "doctor", "--json"], { env: cliEnv(home, { PATH: bin, HERDR_ENV: "", HC_TERMINAL_ID: "t1", ...over }) }).stdout.toString());
  const off = doctor({});
  expect(off.core).toEqual({ path: null, off_path: expect.stringContaining(join(".local", "bin", "hc")), inside_terminal: true });
  expect(off.next_steps).toContain(`You are in a terminal of the Herdr app and \`hc\` is installed at ${off.core.off_path} but not on PATH: routr launch starts no worker from here until it is on PATH. Add its folder to PATH`);
  // On PATH it is found there, and off_path says nothing; outside the app's terminal the step is not given.
  const on = doctor({ PATH: local });
  expect([on.core.path, on.core.off_path, on.next_steps.filter((s) => s.includes("`hc`"))]).toEqual([off.core.off_path, null, []]);
  expect(doctor({ HC_TERMINAL_ID: "" }).next_steps.filter((s) => s.includes("`hc`"))).toEqual([]);
}, 60_000);
