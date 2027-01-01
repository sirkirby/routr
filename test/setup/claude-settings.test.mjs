import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { teamSettings } from "../../src/setup/claude-settings.ts";

const binary = resolve("with spaces", process.platform === "win32" ? "routr.exe" : "routr");
const first = { matcher: "startup", hooks: [{ type: "command", command: "/another/program" }] };
const second = { hooks: [{ type: "prompt", prompt: "private-hook-fixture" }] };
const unrelated = { display: "private-display-fixture", statusLine: { command: "personal" } };
const mixed = { ...unrelated, hooks: { SessionStart: [first], PreToolUse: [second], SessionEnd: [], Stop: [first] } };
const plan = (settings, receipt, enabled = true, server) => teamSettings({ binary, settings, receipt, enabled, server });

test("never adopt another registration, guess at an edited group or remove a server by name", () => {
  const added = plan(mixed);
  for (const change of [
    p => { p.settings.hooks.SessionEnd.push(p.settings.hooks.SessionEnd[0]); },
    p => { p.settings.hooks.UserPromptSubmit.at(-1).hooks.push(first.hooks[0]); },
    p => { p.settings.hooks.Stop.push(p.settings.hooks.SessionStart.pop()); },
    p => { p.settings.hooks.SessionStart.at(-1).hooks[0].command += ".old"; },
    p => { p.server.args = ["something", "else"]; },
    p => { p.server.command += ".old"; },
  ]) {
    const p = structuredClone(added);
    change(p);
    const before = structuredClone(p);
    for (const enabled of [true, false]) expect(() => plan(p.settings, p.receipt, enabled, p.server)).toThrow(/routr (hook|MCP server)/);
    expect(p).toEqual(before);
  }
  expect(() => plan({}, undefined, true, added.server)).toThrow();
  expect(() => plan(added.settings)).toThrow();
});

test("invalid settings, disabled hooks and executable substitutions are refused without echoing user input", () => {
  for (const malformed of [null, [], { hooks: [] }, { hooks: { Stop: {} } }, { hooks: { Stop: [{}] } },
    { disableAllHooks: true }, { hooks: { SessionStart: [{ hooks: [null] }] } }])
    expect(() => plan(malformed)).toThrow(/^(~\/\.claude\/settings\.json does not hold a JSON object|The hooks section of ~\/\.claude\/settings\.json is not in the shape|All hooks are turned off)/);
  for (const path of ["routr", binary + ".other", resolve("x\nprivate", "routr"), resolve("${CLAUDE_PROJECT_DIR}", "routr")])
    expect(() => teamSettings({ binary: path, settings: {}, enabled: true })).toThrow(/^The routr executable is not at a path routr can register: it needs an absolute path to a file named routr\.$/);
});

test("similar third-party commands and prompt text do not establish ownership or block registration", () => {
  const other = [
    { hooks: [{ type: "command", command: binary, args: ["statusline"] }] },
    { hooks: [{ type: "command", command: "/path/my-claude-hooks", args: ["claude-hook"] }] },
    { hooks: [{ type: "prompt", prompt: "Does this look like a claude-hook or another task?" }] },
  ];
  const original = { hooks: { SessionStart: other } };
  const added = plan(original);
  expect(plan(added.settings, added.receipt, false, added.server)).toEqual({ settings: original });
  for (const hook of [
    { command: "routr team claude-hook" },
    { command: '"C:\\User Files\\bin\\routr.exe" "team" "claude-hook"' },
    { command: '/bin/routr "team" claude\\-hook' },
    { command: "/old/path/routr", args: ["team", "claude-hook"] },
    { command: binary, args: ["team", "claude-hook", "--modified"] },
  ]) expect(() => plan({ hooks: { SessionStart: [{ hooks: [{ type: "command", ...hook }] }] } })).toThrow();
});
