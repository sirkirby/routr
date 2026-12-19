// The receiving runtime, through real shells, is the oracle: never a splitter that repeats our renderer.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { commandLine, doNext, runNext, recordNext, templateCommand } from "../../src/cli/next.ts";

// "--" must not come first: bun drops a leading "--" from a script's arguments even without a shell.
const words = ["plain", "Letters09_./:=@+-,", "two words", " leading", "trailing ", " ", "C:\\work\\task.md", "C:\\two words\\task.md", "@account", "a,b", "--level=standard", "-Dmaven.test.skip=true", "-a.b", "-foo:bar", "--", "C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\task.md", "path/with~tilde"];
test("next separates runnable argv, stdout destination, and instructions", () => {
  expect(runNext("save advice", ["routr", "dispatch", "--task-file", "two words"], "advice.json")).toEqual({
    kind: "run", why: "save advice", argv: ["routr", "dispatch", "--task-file", "two words"],
    command: 'routr dispatch --task-file "two words"', stdout_to: "advice.json",
  });
  expect(doNext("verify", "routr record --model <model>")).toEqual({ kind: "do", why: "verify", template: "routr record --model <model>" });
  for (const first of ["two words", "C:\\work\\routr", "@routr", "routr,exe", "A=B", "x~routr", "-a.b"]) expect(commandLine([first, "arg"])).toBeNull();
  expect(templateCommand(["routr", "record", "--advice", "$HOME/advice.json", "--task-file", "C:\\work\\`task`", "--model", "<model>"])).toBe("routr record --advice <advice> --task-file <task-file> --model <model>");
  for (const word of words) expect(commandLine(["routr", word])).not.toBeNull();
  for (const word of ["", "a\\\\b", "\\\\server\\share", "C:\\work\\", "a\tb", "a\nb", "a\rb", "a\0b", "é", "a'b", 'a"b', "$HOME", "`id`", "a;b", "a&b", "a|b", "a<b", "a>b", "%PATH%", "!var!", "(x)", "[x]", "{x}", "*", "?", "#x", "~home", "^x"]) {
    const step = runNext("unsafe string; use argv", ["routr", word]);
    expect([word, step.command]).toEqual([word, null]);
    expect(step.argv).toEqual(["routr", word]);
  }
});

const receiver = join(import.meta.dir, "../fixtures", "argv.mjs");

test("the launch's record template carries a selected ledger and falls back to the full inputs without a launch id", () => {
  const launchId = "aaaa1111-0000-4000-8000-000000000000", ledger = join(import.meta.dir, "ledger fixture.jsonl");
  const o = { advice: "advice.json", "task-file": "task.md", subscription: "claude", model: "m", effort: "low" };
  expect(recordNext({ ...o, ledger }, { launchId }).template).toBe(`routr record --launch ${launchId} --level <level> --verdict <done|partial|blocked> --check <pass|fail|none> --cause <execution|brief|scope|review|launch|unknown|none> --ledger "${ledger}"`);
  expect(recordNext(o, { undelivered: true }).template).toBe("routr record --advice advice.json --task-file task.md --subscription claude --model m --effort low --level <level> --verdict blocked --check none --cause launch");
});
const line = () => commandLine(["bun", receiver, ...words]);
for (const [shell, flags, enabled] of [
  ["bash", ["-c"], process.platform !== "win32"],
  ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command"], process.platform === "win32"],
  ["pwsh.exe", ["-NoProfile", "-NonInteractive", "-Command"], process.platform === "win32"],
  ["cmd.exe", ["/d", "/s", "/c"], process.platform === "win32"],
]) (enabled ? test : test.skip)(`next command preserves exact argv through ${shell}`, () => {
  const command = line();
  expect(command).not.toBeNull();
  const r = Bun.spawnSync([shell, ...flags, command], { stdin: "ignore", windowsVerbatimArguments: shell === "cmd.exe" });
  expect({ code: r.exitCode, err: r.stderr.toString().trim() }).toEqual({ code: 0, err: "" });
  expect(JSON.parse(r.stdout.toString())).toEqual(words);
}, 30000); // Windows PowerShell 5.1 can take more than bun's default 5 s just to start (seen on the Windows CI job)
