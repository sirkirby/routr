// Workers in herdr-core: `routr watch`, and doctor. No hc and no harness run.
import { expect, test } from "bun:test";
import { statusReport } from "../../src/workers/watch.ts";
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
