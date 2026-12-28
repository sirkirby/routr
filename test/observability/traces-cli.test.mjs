import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { cliEnv, scratch, SCRIPT } from "../helpers.mjs";
import { COMMANDS } from "../../src/cli/command-table.ts";
import { usageCommand } from "../../src/cli/commands.ts";
import { launch } from "../../src/launch/launch.ts";
import { briefSha } from "../../src/ledger/ledger.ts";
import { attrs, exporting, parent } from "./trace-fixture.mjs";

test("the real CLI consumes --lead-session independently of the brief and queues under --config", () => {
  const x = exporting(), id = "019a1aaa-1234-7123-8123-123456789abc";
  writeFileSync(join(x.home, ".cache/routr/otel/sender.lock"), JSON.stringify({ pid: process.pid, token: "fixture" }));
  const env = cliEnv(x.home, { PATH: x.home, CODEX_THREAD_ID: "", CLAUDE_CODE_SESSION_ID: "", CURSOR_CONVERSATION_ID: "", ANTIGRAVITY_CONVERSATION_ID: "", OTEL_SDK_DISABLED: "false", ROUTR_OTEL: "1" });
  const r = Bun.spawnSync([process.execPath, SCRIPT, "dispatch", "--config", x.otel.configPath, "--lead-session", id, "BRIEF_MARKER"], { env });
  const result = JSON.parse(r.stdout.toString());
  expect(result.ok).toBe(true); expect(result.brief_chars).toBe(12);
  expect(x.spans().find((s) => s.name === "routr dispatch")).toBeDefined();
  expect(attrs(x.spans().find((s) => s.name === "routr dispatch"))["gen_ai.conversation.id"]).toBe(id);
  const refused = Bun.spawnSync([process.execPath, SCRIPT, "dispatch", "--config", x.otel.configPath, "--task-file", join(x.home, "missing")], { env });
  expect(JSON.parse(refused.stdout.toString()).ok).toBe(false);
  expect(x.spans().filter((s) => s.name === "routr dispatch")).toHaveLength(2);
  for (const args of [["BRIEF_MARKER", "--lead-session"], ["BRIEF_MARKER", "--lead-session", id, "--lead-session", id]]) {
    const bad = Bun.spawnSync([process.execPath, SCRIPT, "dispatch", "--config", x.otel.configPath, ...args], { env });
    expect(JSON.parse(bad.stdout.toString()).ok).toBe(true);
    expect(JSON.parse(bad.stdout.toString()).warnings).toContain(args.length === 2
      ? "--lead-session looks like a flag routr dispatch does not take; read as part of the brief"
      : "--lead-session was ignored: no valid session id was supplied");
  }
});

test("inline advice preserves a flag-like lead-session phrase verbatim", () => {
  const brief = "fix the --lead-session parsing bug";
  for (const on of [true, false]) {
    const x = exporting(); if (!on) { delete x.config.otel; writeFileSync(x.otel.configPath, JSON.stringify(x.config)); }
    writeFileSync(join(x.home, ".cache/routr/otel/sender.lock"), JSON.stringify({ pid: process.pid, token: "fixture" }));
    const env = cliEnv(x.home, { PATH: x.home, OTEL_SDK_DISABLED: "false", ROUTR_OTEL: "1" });
    for (const mode of ["dispatch", "subagent"]) {
      const child = Bun.spawnSync([process.execPath, SCRIPT, mode, ...brief.split(" "), "--config", x.otel.configPath], { env });
      expect(child.exitCode).toBe(0); const r = JSON.parse(child.stdout.toString());
      expect(r.ok).toBe(true); expect(r.brief_sha).toBe(briefSha(brief)); expect(r.brief_chars).toBe(brief.length);
      expect(r.warnings).toContain(`--lead-session looks like a flag routr ${mode} does not take; read as part of the brief`);
    }
  }
});

test("malformed lead ids remain in inline advice while launch drops them with a fixed warning, on or off", async () => {
  for (const on of [true, false]) {
    const x = exporting(); if (!on) { delete x.config.otel; writeFileSync(x.otel.configPath, JSON.stringify(x.config)); }
    writeFileSync(join(x.home, ".cache/routr/otel/sender.lock"), JSON.stringify({ pid: process.pid, token: "fixture" }));
    const env = cliEnv(x.home, { PATH: x.home, CODEX_THREAD_ID: "", CLAUDE_CODE_SESSION_ID: "", CURSOR_CONVERSATION_ID: "", ANTIGRAVITY_CONVERSATION_ID: "", OTEL_SDK_DISABLED: "false", ROUTR_OTEL: "1" });
    for (const mode of ["dispatch", "subagent"]) {
      const child = Bun.spawnSync([process.execPath, SCRIPT, mode, "BRIEF_MARKER", "--lead-session", "PRIVATE_INVALID_ID", "--config", x.otel.configPath], { env });
      expect(child.exitCode).toBe(0); const r = JSON.parse(child.stdout.toString());
      expect(r.ok).toBe(true); expect(r.brief_chars).toBe("BRIEF_MARKER --lead-session PRIVATE_INVALID_ID".length);
      expect(r.warnings).toContain(`--lead-session looks like a flag routr ${mode} does not take; read as part of the brief`);
      expect(child.stdout.toString()).not.toContain("PRIVATE_INVALID_ID");
    }
    const r = await launch(["--subscription", "claude", "--name", "fixture", "--model", "fixture", "--lead-session", "PRIVATE_INVALID_ID", "--dry-run"], { env: {}, otel: x.otel, settings: () => ({ config: x.config }) });
    expect(r.ok).toBe(true); expect(r.state).toBe("planned");
    expect(r.warnings).toContain("--lead-session was ignored: no valid session id was supplied");
    expect(JSON.stringify(r)).not.toContain("PRIVATE_INVALID_ID");
  }
});

test("housekeeping emits nothing even when an argument names an emitting command", () => {
  const x = exporting();
  writeFileSync(join(x.home, ".cache/routr/otel/sender.lock"), JSON.stringify({ pid: process.pid, token: "fixture" }));
  const env = cliEnv(x.home, { PATH: x.home, OTEL_SDK_DISABLED: "false", ROUTR_OTEL: "1" });
  for (const args of [["share", "--out", "usage"], ["assess", "--ledger", "launch"], ["setup", "--show"], ["dispatch", "--version"]]) {
    const r = Bun.spawnSync([process.execPath, SCRIPT, ...args, "--config", x.otel.configPath], { env, cwd: x.home });
    expect(r.exitCode).toBe(0);
  }
  expect(x.batches()).toEqual([]);
});

test("a line dispatch refuses records no span: tracing reads the line as dispatch does", () => {
  const x = exporting();
  writeFileSync(join(x.home, ".cache/routr/otel/sender.lock"), JSON.stringify({ pid: process.pid, token: "fixture" }));
  const env = cliEnv(x.home, { PATH: x.home, OTEL_SDK_DISABLED: "false", ROUTR_OTEL: "1", ROUTR_NO_UPDATE: "1" });
  const run = (args) => Bun.spawnSync([process.execPath, SCRIPT, ...args], { env, cwd: x.home, stdin: "ignore" });
  // A traced command reached first, after a global flag, is unknown usage, and so is a second --config before a command.
  const refused = [...Object.keys(COMMANDS).filter((n) => COMMANDS[n].trace && COMMANDS[n].reach === "first").map((n) => ["--config", x.otel.configPath, n]),
    ["--config", x.otel.configPath, "--config", x.otel.configPath, "dispatch", "safe task"], ["--config", x.otel.configPath, "constructor"]];
  expect(refused.length).toBeGreaterThan(3);
  for (const args of refused) { const r = run(args); expect([args, r.exitCode]).toEqual([args, 2]); }
  expect(x.batches()).toEqual([]);
  // The same export records the span of a line that runs.
  expect(run(["--config", x.otel.configPath, "check", "--brief", "none", "--report", "none"]).exitCode).toBe(0);
  expect(x.spans().map((s) => s.name)).toEqual(["routr check"]);
});

test("detached background usage emits no spans through the CLI or module command", async () => {
  const x = exporting({ TRACEPARENT: parent });
  writeFileSync(join(x.home, ".cache/routr/otel/sender.lock"), JSON.stringify({ pid: process.pid, token: "fixture" }));
  const env = cliEnv(x.home, { PATH: x.home, TRACEPARENT: parent, OTEL_SDK_DISABLED: "false", ROUTR_OTEL: "1" });
  for (const words of [["--background"], ["grok", "--background", "--level", "basic"]]) {
    const r = Bun.spawnSync([process.execPath, SCRIPT, "usage", ...words, "--config", x.otel.configPath], { env });
    expect(r.exitCode).toBe(0); expect(x.batches()).toEqual([]);
  }
  await usageCommand(["--background"], x.config, {}, { env: x.env, otel: x.otel, read: async () => [] });
  expect(x.batches()).toEqual([]); expect(x.spawned).toEqual([]);
});

test("a null config cannot crash commands which only read it for tracing", () => {
  const home = scratch("trace-null-config"), dir = join(home, ".config/routr"); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "config.json"), "null");
  const env = cliEnv(home, { PATH: home });
  for (const args of [["workers"], ["wait", "--timeout", "0"], ["send"], ["stop"], ["cleanup", "--unknown"], ["launch", "--subscription", "claude", "--name", "fixture", "--model", "fixture", "--dry-run"]]) {
    const child = Bun.spawnSync([process.execPath, SCRIPT, ...args], { env });
    expect(JSON.parse(child.stdout.toString())).toHaveProperty("ok");
    expect(child.stderr.toString()).not.toContain("TypeError");
  }
});

test("a real command finishes while its detached sender waits on a loopback endpoint that never answers", async () => {
  let received;
  const request = new Promise((r) => { received = r; }), server = createServer((req) => { req.resume(); received(); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const x = exporting(); x.config.otel.endpoint = `http://127.0.0.1:${server.address().port}`; writeFileSync(x.otel.configPath, JSON.stringify(x.config));
  const env = cliEnv(x.home, { PATH: x.home, OTEL_SDK_DISABLED: "false", ROUTR_OTEL: "1", TRACEPARENT: parent });
  try {
    const at = performance.now(), child = Bun.spawn([process.execPath, SCRIPT, "usage", "--config", x.otel.configPath], { env, stdout: "pipe", stderr: "pipe" });
    expect(await child.exited).toBe(0); expect(performance.now() - at).toBeLessThan(2000);
    expect(JSON.parse(await new Response(child.stdout).text()).ok).toBe(true);
    let timer; try { await Promise.race([request, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("sender made no loopback request")), 3000); })]); } finally { clearTimeout(timer); }
  } finally {
    try { const { pid } = JSON.parse(readFileSync(join(x.home, ".cache/routr/otel/sender.lock"), "utf8")); if (pid > 1 && pid !== process.pid) process.kill(pid, "SIGKILL"); } catch {}
    server.closeAllConnections(); await new Promise((r) => server.close(r));
  }
});
