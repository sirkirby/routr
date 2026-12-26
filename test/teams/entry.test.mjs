import { expect, test } from "bun:test";
import { cliEnv, scratch, SCRIPT } from "../helpers.mjs";
import { COMMANDS } from "../../src/cli/command-table.ts";

function entry(args, input = "") {
  const home = scratch("protocol"), env = cliEnv(home, { ROUTR_HOME: home });
  const p = Bun.spawnSync([process.execPath, "--no-env-file", SCRIPT, "team", ...args], {
    cwd: home, env, stdin: Buffer.from(input), stdout: "pipe", stderr: "pipe", timeout: 5000,
  });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
}

test("team entry points accept only a protocol and never run updater, advice or tracing", () => {
  expect(COMMANDS.team).toMatchObject({ trace: false, autoUpdate: false, decisionModel: null, advice: false });
  for (const args of [[], ["other"], ["claude-hook", "secret"], ["claude-mcp", "--config", "secret"],
    ["codex-hook", "secret"], ["codex-mcp", "--config", "secret"]]) {
    const { code, err, out } = entry(args);
    expect(code).toBe(2);
    expect(err).toContain("routr team");
    expect(err).not.toContain("secret");
    expect(out).toBe("");
  }
});

for (const harness of ["claude", "codex"]) {
  test(`outside a participating session ${harness} hooks are silent and the MCP tool list is empty`, () => {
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
