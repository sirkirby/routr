import { expect, test } from "bun:test";
import { mkdirSync, symlinkSync, existsSync } from "node:fs";
import { join } from "node:path";
import { cliEnv, fakeExecutable, fixtureGit, scratch, SCRIPT } from "../helpers.mjs";
import { COMMANDS } from "../../src/cli/command-table.ts";

function entry(args, input = "") {
  const home = scratch("protocol"), env = cliEnv(home, { ROUTR_HOME: home });
  const p = Bun.spawnSync([process.execPath, "--no-env-file", SCRIPT, "team", ...args], {
    cwd: home, env, stdin: Buffer.from(input), stdout: "pipe", stderr: "pipe", timeout: 5000,
  });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
}

test("team endpoints accept only a protocol and never run updater, advice or tracing", () => {
  expect(COMMANDS.team).toMatchObject({ trace: false, autoUpdate: false, decisionModel: null, advice: false });
  for (const args of [["other"], ["claude-hook", "secret"], ["claude-mcp", "--config", "secret"],
    ["codex-hook", "secret"], ["codex-mcp", "--config", "secret"]]) {
    const { code, err, out } = entry(args);
    expect(code).toBe(2);
    expect(err).toContain("routr team");
    expect(err).not.toContain("secret");
    expect(out).toBe("");
  }
});

for (const harness of ["claude", "codex"]) {
  test(`outside a Git project ${harness} hooks are silent and the MCP tool list is empty`, () => {
    for (const input of ["private text", JSON.stringify({ hook_event_name: "SessionStart", session_id: "private" })])
      expect(entry([harness + "-hook"], input)).toEqual({ code: 0, err: "", out: "" });
    const lines = [
      { id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "fixture", version: "1" } } },
      { method: "notifications/initialized" }, { id: 2, method: "tools/list" },
    ].map(value => JSON.stringify({ jsonrpc: "2.0", ...value }));
    const { code, err, out } = entry([harness + "-mcp"], lines.join("\n") + "\n");
    expect(code).toBe(0);
    expect(err).toBe("");
    const replies = out.trim().split("\n").map(line => JSON.parse(line));
    expect(replies.map(r => r.id)).toEqual([1, 2]);
    expect(replies[1].result).toEqual({ tools: [] });
  });
}

test("server/discover answers before a slow Git lookup", () => {
  const home = scratch("discover"), env = cliEnv(home, { PATH: home, ROUTR_HOME: home, ROUTR_WORKER: "" });
  fakeExecutable(home, "git", 'require("node:fs").writeFileSync("started", ""); setTimeout(() => {}, 1500);');
  const p = Bun.spawnSync([process.execPath, "--no-env-file", SCRIPT, "team", "codex-mcp"], {
    cwd: home, env, stdin: Buffer.from('{"jsonrpc":"2.0","id":1,"method":"server/discover"}\n'), stdout: "pipe", stderr: "pipe", timeout: 5000,
  });
  expect(JSON.parse(p.stdout).result.resultType).toBe("complete");
  expect(existsSync(join(home, "started"))).toBe(false);
});

test.skipIf(process.platform === "win32")("neither Git ignoring TERM nor an input left open holds the shortest hook past its timeout", async () => {
  const home = scratch("hook"), env = cliEnv(home, { PATH: home, ROUTR_HOME: home, ROUTR_WORKER: "" });
  fakeExecutable(home, "git", 'process.on("SIGTERM", () => {}); require("node:fs").writeFileSync("started", ""); setTimeout(() => {}, 6000);');
  const event = { hook_event_name: "SessionEnd", cwd: home, session_id: "01234567-1234-4567-89ab-123456789abc" };
  for (const input of [JSON.stringify(event), "{"]) {
    const p = Bun.spawn([process.execPath, "--no-env-file", SCRIPT, "team", "codex-hook"], {
      cwd: home, env, stdin: "pipe", stdout: "pipe", stderr: "pipe", timeout: 2900, killSignal: "SIGKILL",
    });
    p.stdin.write(input);
    if (input === "{") await p.stdin.flush();
    else p.stdin.end();
    expect(await Promise.all([p.exited, p.stdout.text(), p.stderr.text()])).toEqual([0, "", ""]);
  }
  expect(existsSync(join(home, "started"))).toBe(true);
}, 7000);

test("doctor and team name a linked parent even before a mailbox exists", () => {
  const home = scratch("linked"), target = scratch("other");
  fixtureGit(home, "init", "-q");
  mkdirSync(join(home, ".local"));
  symlinkSync(target, join(home, ".local/state"), "junction");
  const run = (...args) => JSON.parse(Bun.spawnSync([process.execPath, SCRIPT, ...args], {
    cwd: home, env: cliEnv(home, { KIRO_SESSION_ID: "fixture", ROUTR_WORKER: "", ...(args[0] === "doctor" && { PATH: home }) }),
  }).stdout.toString());
  const doc = run("doctor", "--json");
  expect(doc.team_store).toBe("unavailable");
  expect(doc.next_steps).toContain(doc.team_store_issue);
  expect(doc.team_store_issue).toContain("~/.local/state is a link");
  expect(run("team").error).toBe(doc.team_store_issue);
  expect(existsSync(join(target, "routr/teams"))).toBe(false);
});
