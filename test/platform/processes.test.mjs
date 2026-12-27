// processes.ts: every process routr starts, and how
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve, win32 } from "node:path";
import { cmdArg, cmdLine, npmShimScript, resolveCommand, run, start, startOptions, startSync, stop, windowsCommand, probe } from "../../src/platform/processes.ts";
import { realPath } from "../../src/platform/state-files.ts";
import { cliEnv, fakeExecutable, npmShim, scratch } from "../helpers.mjs";

test("spawnSelf invoked by a foreign script starts routr's own entry for every background command", () => {
  for (const alias of [undefined, "foreign-entry.ts", "foreign-no-extension"]) {
    const env = cliEnv(scratch("self-foreign"), { TRACEPARENT: "PRIVATE_PARENT", TRACESTATE: "PRIVATE_STATE", BAGGAGE: "PRIVATE_BAGGAGE", CLAUDE_CODE_SESSION_ID: "PRIVATE_LEAD", CODEX_HOME: "fixture-config", ...(alias ? { ROUTR_SELF_FOREIGN_ARGV: alias } : {}) });
    const r = Bun.spawnSync([process.execPath, join(import.meta.dir, "../fixtures/spawn-self-foreign.mjs")], { env });
    expect(r.exitCode).toBe(0);
    const result = JSON.parse(r.stdout.toString());
    expect(result.standalone).toBe(false); expect(result.calls).toHaveLength(4);
    const commands = [["--otel-sender", "--config", "fixture-home/config.json"], ["usage", "--background", "--claim", "fixture-claim"], ["update", "--background"], ["workers", "--hold", "fixture"]];
    for (const [i, call] of result.calls.entries()) {
      expect(call.cmd).toBe(process.execPath);
      expect(call.args).toEqual([resolve(import.meta.dir, "../../src/routr.ts"), ...commands[i]]);
      expect(call.opts).toMatchObject({ detached: true, stdio: "ignore" });
      expect(call.opts.env).toEqual({ CODEX_HOME: "fixture-config" });
    }
  }
});

test("the processes module falls back to source if compiled detection cannot read its URL", () => {
  for (const mode of ["once", "always"]) {
    const r = Bun.spawnSync([process.execPath, join(import.meta.dir, "../fixtures/spawn-self-foreign.mjs")], { env: cliEnv(scratch("self-url"), { ROUTR_SELF_FAIL_URL: mode }) });
    expect(r.exitCode, r.stderr.toString()).toBe(0);
    const result = JSON.parse(r.stdout.toString()); expect(result.standalone).toBe(false);
    expect(result.calls).toHaveLength(mode === "once" ? 4 : 0);
    for (const call of result.calls) expect(call.args[0]).toBe(resolve(import.meta.dir, "../../src/routr.ts"));
  }
});

test("a compiled spawnSelf uses only its binary even when the caller names another script", async () => {
  const dir = scratch("self-compiled"), exe = join(dir, process.platform === "win32" ? "self.exe" : "self"), entry = join(import.meta.dir, "../fixtures/spawn-self-compiled.mjs"), out = join(dir, "child.json");
  const built = Bun.spawnSync([process.execPath, "build", "--compile", "--no-compile-autoload-dotenv", "--no-compile-autoload-bunfig", entry, "--outfile", exe]);
  expect(built.exitCode).toBe(0);
  const r = Bun.spawnSync([exe], { env: cliEnv(dir, { ROUTR_SELF_RESULT: out }) });
  expect(r.exitCode, r.stderr.toString()).toBe(0);
  expect(JSON.parse(r.stdout.toString())).toEqual({ standalone: true, started: true });
  // The detached child makes the file, then fills it: wait for what it wrote, not for the file.
  for (let i = 0; i < 500 && !(existsSync(out) && statSync(out).size); i++) await Bun.sleep(20);
  const child = JSON.parse(readFileSync(out, "utf8"));
  expect(child.argv).toEqual(["--self-child", out]); expect(realPath(child.executable)).toBe(realPath(exe));
}, 60000);

test("the Windows fake herdr forwards a multiline worker prompt without a batch-shell parse", () => {
  const dir = scratch("fake-herdr-prompt"), root = "C:\\fake-tools";
  fakeExecutable(dir, "herdr", "console.log(JSON.stringify(process.argv.slice(2)));", { platform: "win32" });
  // Map Windows lookup onto this host's fixture files, then execute its selected interpreter with the exact argv.
  const physical = (p) => join(dir, ...win32.relative(root, p).split("\\"));
  const args = ["agent", "prompt", "w1:p9", "You are a routr worker.\n\nTask\n\nVERDICT: done | partial | blocked"];
  const w = windowsCommand("herdr", args, { env: { PATH: root }, cwd: root, exists: (p) => existsSync(physical(p)), read: (p) => readFileSync(physical(p), "utf8") });
  expect(w).toEqual({ cmd: `${root}\\node.exe`, args: [`${root}\\herdr.mjs`, ...args] });
  const r = Bun.spawnSync([physical(w.cmd), physical(w.args[0]), ...w.args.slice(1)], { stdin: "ignore" });
  expect(r.exitCode).toBe(0); expect(r.stderr.toString()).toBe(""); expect(JSON.parse(r.stdout.toString())).toEqual(args);
});

test("CLI fixture PATH overrides its inherited Windows Path spelling so fake commands are found", () => {
  const saved = process.env.Path;
  try {
    process.env.Path = "C:\\real-tools";
    const env = cliEnv("C:\\scratch", { PATH: "C:\\fake-tools" });
    expect(Object.keys(env).filter((k) => k.toLowerCase() === "path")).toEqual(["PATH"]);
    expect(resolveCommand("herdr", { env, cwd: "C:\\work", exists: (p) => p === "C:\\fake-tools\\herdr.cmd" })).toBe("C:\\fake-tools\\herdr.cmd");
  } finally { if (saved === undefined) delete process.env.Path; else process.env.Path = saved; }
});

// The ordinary ways of reaching node's process API, or Bun's: a static import, require, or a literal dynamic import,
// with or without node:. A text scan, not a parser: a computed import or `Bun["spawn"]` would get past it, and a comment
// naming Bun.spawn trips it. It guards against the ordinary mistake; review covers the rest.
const STARTS_PROCESSES = /["'`](?:node:)?child_process["'`]|\bBun\.spawn(?:Sync)?\b/;

test("only processes.ts starts processes: no other file in src/ imports child_process or calls Bun.spawn", () => {
  const root = join(import.meta.dir, "../../src");
  const files = readdirSync(root, { recursive: true }).map(String).filter((f) => /\.[cm]?[jt]s$/.test(f));
  expect(files.length).toBeGreaterThan(10);
  const offenders = files.filter((f) => relative("platform/processes.ts", f) !== "" && STARTS_PROCESSES.test(readFileSync(join(root, f), "utf8")));
  expect(offenders).toEqual([]);
  // The scan sees the one file that is allowed, so a pattern that matched nothing could not pass for a clean tree.
  expect(STARTS_PROCESSES.test(readFileSync(join(root, "platform/processes.ts"), "utf8"))).toBe(true);
  for (const s of ['import { spawn } from "node:child_process";', "require('child_process')", "await import(`node:child_process`)", "Bun.spawnSync(["]) expect(STARTS_PROCESSES.test(s)).toBe(true);
});

test("every start hides its console on Windows, whatever the caller passed, and keeps the caller's other options", () => {
  expect(startOptions()).toEqual({ windowsHide: true });
  expect(startOptions({ detached: true, stdio: "ignore", windowsHide: false })).toEqual({ detached: true, stdio: "ignore", windowsHide: true });
  const seen = [];
  const via = (...a) => { seen.push(a); return "child"; };
  const platform = "linux"; // off Windows the command is passed on as given
  expect(start("herdr", ["pane", "read"], { stdio: ["ignore", "pipe", "pipe"] }, { via, platform })).toBe("child");
  expect(startSync("routr", ["--version"], { encoding: "utf8" }, { via, platform })).toBe("child");
  expect(start("cmd", ["/c"], undefined, { via, platform })).toBe("child");
  expect(seen).toEqual([
    ["herdr", ["pane", "read"], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true }],
    ["routr", ["--version"], { encoding: "utf8", windowsHide: true }],
    ["cmd", ["/c"], { windowsHide: true }],
  ]);
});

// Windows resolution and quoting, with PATH, PATHEXT and the files given, so they run on every OS. The same rules
// against real .cmd files: windows-shims.test.mjs (Windows CI).
const winFs = (files) => {
  const lower = new Map(Object.entries(files).map(([f, text]) => [f.toLowerCase(), text]));
  return { exists: (p) => lower.has(p.toLowerCase()), read: (p) => lower.get(p.toLowerCase()) ?? "" };
};
const WIN_ENV = { Path: 'C:\\first;"C:\\Program Files\\nodejs";;C:\\Users\\u\\AppData\\Roaming\\npm', PATHEXT: ".COM;.EXE;.BAT;.CMD;.VBS;.JS", ComSpec: "C:\\Windows\\system32\\cmd.exe" };
const NPM = "C:\\Users\\u\\AppData\\Roaming\\npm", NODE = "C:\\Program Files\\nodejs\\node.exe";

test("a command resolves as cmd would: PATH in order, PATHEXT in order and any case, an explicit extension or folder as given", () => {
  const { exists } = winFs({ [`${NPM}\\codex`]: "#!/bin/sh", [`${NPM}\\codex.ps1`]: "", [`${NPM}\\CODEX.CMD`]: "", [NODE]: "", "C:\\first\\tool.exe": "", [`${NPM}\\tool.cmd`]: "",
    [`${NPM}\\only.js`]: "", "D:\\x\\app.EXE": "", "D:\\x\\run.bat": "" });
  const r = (cmd, env = WIN_ENV) => resolveCommand(cmd, { env, cwd: "C:\\work", exists });
  expect(r("codex")).toBe(`${NPM}\\codex.cmd`); // not npm's extensionless sh twin, nor its .ps1
  expect(r("Codex.cmd")).toBe(`${NPM}\\Codex.cmd`);
  expect(r("node")).toBe(NODE); // a quoted PATH entry
  expect(r("tool")).toBe("C:\\first\\tool.exe"); // the first folder wins over a later .cmd
  expect(r("only")).toBeNull(); // .JS is in PATHEXT, but cmd would hand it to Windows Script Host
  expect(r("D:\\x\\app")).toBe("D:\\x\\app.exe");
  expect(r("D:/x/run.bat")).toBe("D:\\x\\run.bat");
  expect(r("D:\\x\\missing")).toBeNull();
  expect(r("codex", { PATH: NPM })).toBe(`${NPM}\\codex.cmd`); // no PATHEXT: cmd's own default
  expect(r("codex", { PATH: NPM, PATHEXT: ".EXE" })).toBeNull();
});

test("a relative PATH entry or command is looked up in the child's folder, and the answer is always absolute", () => {
  // The same names exist under routr's folder (C:\routr) and the child's (C:\work): only the child's may be chosen.
  const { exists } = winFs({ "C:\\routr\\tools\\h.cmd": "", "C:\\work\\tools\\h.cmd": "", "C:\\routr\\bin\\x.exe": "", "C:\\work\\bin\\x.exe": "" });
  const r = (cmd, cwd) => resolveCommand(cmd, { env: { PATH: "tools;C:\\none" }, cwd, exists });
  expect(r("h", "C:\\work")).toBe("C:\\work\\tools\\h.cmd");
  expect(r("h", "C:\\routr")).toBe("C:\\routr\\tools\\h.cmd");
  expect(r(".\\bin\\x", "C:\\work")).toBe("C:\\work\\bin\\x.exe");
  expect(r("bin/x.exe", "C:\\work")).toBe("C:\\work\\bin\\x.exe");
  expect(r("h", "C:\\elsewhere")).toBeNull();
  // An npm shim found through a relative entry starts node on its script by absolute path.
  const files = winFs({ "C:\\work\\tools\\h.cmd": npmShim("node_modules\\h\\h.js"), "C:\\work\\tools\\node_modules\\h\\h.js": "", [NODE]: "" });
  expect(windowsCommand("h", ["a"], { env: { PATH: `tools;C:\\Program Files\\nodejs` }, cwd: "C:\\work", ...files }))
    .toEqual({ cmd: NODE, args: ["C:\\work\\tools\\node_modules\\h\\h.js", "a"] });
});

test("doctor finds a harness by the rule start() uses on Windows, so what it calls found is what routr can start", async () => {
  const { offPath, which } = await import("../../src/setup/doctor.ts");
  const { exists } = winFs({ [`${NPM}\\codex`]: "#!/bin/sh", [`${NPM}\\codex.cmd`]: "", [`${NPM}\\only.js`]: "", [`${NPM}\\vb.vbs`]: "", "C:\\work\\kiro-cli.exe": "",
    "C:\\first\\agy.exe": "", [`${NPM}\\agy.cmd`]: "", "C:\\Users\\u\\.local\\bin\\claude.exe": "", "C:\\Users\\u\\.local\\bin\\gem.js": "" });
  const w = (cmd, env = WIN_ENV) => which(cmd, { platform: "win32", env, cwd: "C:\\work", exists });
  for (const cmd of ["codex", "only", "vb", "kiro-cli", "agy"]) expect(w(cmd)).toBe(resolveCommand(cmd, { env: WIN_ENV, cwd: "C:\\work", exists }));
  expect(w("codex")).toBe(`${NPM}\\codex.cmd`); // never npm's extensionless sh twin
  expect(w("only")).toBeNull(); // .JS and .VBS are in PATHEXT, but start() would not run them, so they are not found
  expect(w("vb")).toBeNull();
  expect(w("kiro-cli")).toBeNull(); // the current folder is not searched first (or at all), as start() does not
  expect(w("agy")).toBe("C:\\first\\agy.exe"); // PATH in order
  expect(w("codex", { PATH: NPM, PATHEXT: ".EXE" })).toBeNull(); // PATHEXT decides, as for start()
  // Off PATH, in the usual install folders: the same rule.
  expect(offPath("claude", { platform: "win32", dirHome: "C:\\Users\\u", env: WIN_ENV, exists })).toBe("C:\\Users\\u\\.local\\bin\\claude.exe");
  expect(offPath("gem", { platform: "win32", dirHome: "C:\\Users\\u", env: WIN_ENV, exists })).toBeNull();
});

test.skipIf(process.platform === "win32")("Unix harness lookup skips directories and files without execute access", async () => {
  const { which } = await import("../../src/setup/doctor.ts");
  const first = scratch("lookup-dir"), second = scratch("lookup-file"), third = scratch("lookup-bin");
  mkdirSync(join(first, "codex"));
  writeFileSync(join(second, "codex"), "", { mode: 0o600 });
  writeFileSync(join(third, "codex"), "", { mode: 0o700 });
  expect(which("codex", { path: first })).toBeNull();
  expect(which("codex", { path: second })).toBeNull();
  expect(which("codex", { path: [first, second, third].join(":") })).toBe(join(third, "codex"));
});

test.skipIf(process.platform === "win32")("off Windows, doctor's which searches PATH in order", async () => {
  const { offPath, which } = await import("../../src/setup/doctor.ts");
  const files = new Set(["/a/codex", "/b/codex", "/b/kiro-cli", "/h/.local/bin/agy", "/opt/homebrew/bin/herdr"]);
  const exists = (p) => files.has(p);
  const w = (cmd) => which(cmd, { platform: "darwin", env: { PATH: "/a::/b" }, exists });
  expect(w("codex")).toBe("/a/codex");
  expect(w("kiro-cli")).toBe("/b/kiro-cli");
  expect(w("agy")).toBeNull();
  expect(offPath("agy", { platform: "darwin", dirHome: "/h", exists })).toBe("/h/.local/bin/agy");
  expect(offPath("herdr", { platform: "linux", dirHome: "/h", exists })).toBe("/opt/homebrew/bin/herdr");
});

test("npm's cmd shim is recognised in each form npm has written, and nothing else is", () => {
  const script = "node_modules\\@openai\\codex\\bin\\codex.js";
  expect(npmShimScript(npmShim(script))).toBe(script); // cmd-shim 9.0.2 (npm 11), as generated
  // cmd-shim 7.0.0 and 8.0.0: the PATHEXT line inside the ELSE, not on the run line.
  const v8 = npmShim(script).replace(' SET "_prog=node"\r\n', ' SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n').replace("set PATHEXT=%PATHEXT:;.JS;=;% & ", "");
  expect(npmShimScript(v8)).toBe(script);
  expect(npmShimScript(npmShim("..\\x\\cli.js"))).toBe("..\\x\\cli.js");
  // Matched whole and in order: a line added (an exit before the run line), moved, repeated or missing is not npm's.
  const lines = npmShim(script).split("\r\n"), at = lines.findIndex((l) => l.startsWith("endLocal"));
  const edit = (f) => { const l = [...lines]; f(l); return l.join("\r\n"); };
  expect(npmShimScript(edit((l) => l.splice(at, 0, "exit /b")))).toBeNull();
  expect(npmShimScript(edit((l) => l.splice(at, 0, "EXIT /b")))).toBeNull(); // a line the template has, in the wrong place
  expect(npmShimScript(edit((l) => { [l[1], l[2]] = [l[2], l[1]]; }))).toBeNull(); // reordered
  expect(npmShimScript(edit((l) => l.splice(at, 0, l[at])))).toBeNull(); // the run line twice
  expect(npmShimScript(edit((l) => l.splice(6, 1)))).toBeNull(); // SETLOCAL dropped
  expect(npmShimScript(v8.replace("SET PATHEXT", "SET PATHEXT=x\r\nSET PATHEXT"))).toBeNull();
  // The older form (cmd-shim 4.0: run line, ENDLOCAL, subroutine last) is not matched: cmd.exe runs it.
  const v4 = '@ECHO off\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\n"%_prog%"  "%dp0%\\..\\x\\cli.js" %*\r\nENDLOCAL\r\nEXIT /b %errorlevel%\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n';
  expect(npmShimScript(v4)).toBeNull();
  // A shebang with arguments or variables, another program, pnpm's shim, a hand-written file: cmd.exe runs those.
  expect(npmShimScript(npmShim(script).replace('"%_prog%"  "', '"%_prog%" --no-warnings "'))).toBeNull();
  expect(npmShimScript(npmShim(script).replace("CALL :find_dp0\r\n", "CALL :find_dp0\r\n@SET NODE_OPTIONS=--x\r\n"))).toBeNull();
  expect(npmShimScript(npmShim(script).replaceAll("node.exe", "bun.exe").replace('"_prog=node"', '"_prog=bun"'))).toBeNull();
  expect(npmShimScript('@SETLOCAL\r\n@IF NOT DEFINED NODE_PATH (\r\n  @SET "NODE_PATH=C:\\x"\r\n)\r\n@IF EXIST "%~dp0\\node.exe" (\r\n  "%~dp0\\node.exe"  "%~dp0\\..\\x\\cli.js" %*\r\n) ELSE (\r\n  @SET PATHEXT=%PATHEXT:;.JS;=;%\r\n  node  "%~dp0\\..\\x\\cli.js" %*\r\n)\r\n')).toBeNull();
  expect(npmShimScript('@"C:\\bin\\bun.exe" "%~dp0x.js" %*\r\n')).toBeNull();
  expect(npmShimScript(npmShim(script) + "del /q C:\\x\r\n")).toBeNull();
});

test("an argument for cmd.exe is quoted for the C runtime, then every cmd metacharacter escaped twice; a line break is refused", () => {
  expect(cmdArg("plain")).toBe('^^^"plain^^^"');
  expect(cmdArg("")).toBe('^^^"^^^"');
  expect(cmdArg("a&b")).toBe('^^^"a^^^&b^^^"');
  expect(cmdArg('a"&b')).toBe('^^^"a\\^^^"^^^&b^^^"'); // the quote escaped for the C runtime AND for both cmd passes
  expect(cmdArg("100% %PATH%")).toBe('^^^"100^^^%^^^ ^^^%PATH^^^%^^^"');
  expect(cmdArg("trailing\\")).toBe('^^^"trailing\\\\^^^"'); // doubled, or it would escape the closing quote
  expect(cmdArg('back\\"q')).toBe('^^^"back\\\\\\^^^"q^^^"');
  expect(cmdArg('{"disableAllHooks":true}')).toBe('^^^"{\\^^^"disableAllHooks\\^^^":true}^^^"');
  expect(() => cmdArg("a\nb")).toThrow(/line break/);
  expect(cmdLine("C:\\Program Files (x86)\\t\\t.cmd", ["x"])).toBe('C:\\Program^ Files^ ^(x86^)\\t\\t.cmd ^^^"x^^^"');
});

test("on Windows an npm shim starts node on its script, any other .cmd goes through cmd.exe, an .exe starts as it is", () => {
  const shim = npmShim("node_modules\\@openai\\codex\\bin\\codex.js"), js = `${NPM}\\node_modules\\@openai\\codex\\bin\\codex.js`;
  const w = (cmd, args, files) => windowsCommand(cmd, args, { env: WIN_ENV, cwd: "C:\\work", ...winFs(files) });
  const base = { [`${NPM}\\codex.cmd`]: shim, [NODE]: "" };
  expect(w("codex", ["login", "status"], { ...base, [js]: "" })).toEqual({ cmd: NODE, args: [js, "login", "status"] });
  // The shim's own node.exe first, as the shim would.
  expect(w("codex", ["x"], { ...base, [js]: "", [`${NPM}\\node.exe`]: "" })).toEqual({ cmd: `${NPM}\\node.exe`, args: [js, "x"] });
  const prompt = ["agent", "prompt", "w1:p9", "You are a routr worker.\n\nTask\n\nVERDICT: done | partial | blocked"];
  expect(w("codex", prompt, { ...base, [js]: "", [`${NPM}\\node.exe`]: "" })).toEqual({ cmd: `${NPM}\\node.exe`, args: [js, ...prompt] });
  expect(() => w("herdr", prompt, { [`${NPM}\\herdr.cmd`]: '@"C:\\bin\\bun.exe" "%~dp0herdr.mjs" %*' })).toThrow(/line break/);
  // Its script missing, or a wrapper of some other shape: cmd.exe runs the file as written.
  const viaCmd = (file, args) => ({ cmd: WIN_ENV.ComSpec, args: ["/d", "/s", "/c", `"${cmdLine(file, args)}"`], verbatim: true });
  expect(w("codex", ["x"], base)).toEqual(viaCmd(`${NPM}\\codex.cmd`, ["x"]));
  expect(w("tool", ['{"a":1}'], { [`${NPM}\\tool.cmd`]: '@"C:\\bin\\tool.exe" %*' })).toEqual(viaCmd(`${NPM}\\tool.cmd`, ['{"a":1}']));
  expect(w("cmd", ["/c", "x"], { "C:\\first\\cmd.exe": "" })).toEqual({ cmd: "C:\\first\\cmd.exe", args: ["/c", "x"] });
  // Not found: ENOENT, as for a missing program. Passed on bare (as before), libuv would search the current folder.
  expect(() => w("herdr", ["pane"], {})).toThrow(expect.objectContaining({ code: "ENOENT" }));
  // node itself a .cmd (a version manager's): the same rule again, through cmd.exe.
  const nodeCmd = "C:\\first\\node.cmd";
  expect(w("codex", ["x"], { [`${NPM}\\codex.cmd`]: shim, [js]: "", [nodeCmd]: "@echo off" })).toEqual(viaCmd(nodeCmd, [js, "x"]));
});

// A name not found was passed on unchanged, and libuv's own search on Windows looks in the current folder
// first, so a planted `codex.exe` in a work tree would have started. Now the start fails, as for a missing
// program, and run() and probe() answer null as they do for one. Off Windows nothing changes.
test("start on Windows fails a command it cannot find with ENOENT, and starts nothing; elsewhere the name goes on as given", async () => {
  const seen = [], via = (...a) => { seen.push(a); return { on: () => {} }; };
  expect(() => start("routr-no-such-command", ["a"], { stdio: "ignore" }, { via, platform: "win32" })).toThrow(expect.objectContaining({ code: "ENOENT" }));
  expect(seen).toEqual([]);
  start("routr-no-such-command", ["a"], { stdio: "ignore" }, { via, platform: "linux" });
  expect(seen).toEqual([["routr-no-such-command", ["a"], { stdio: "ignore", windowsHide: true }]]);
  expect(await run("routr-no-such-command", [], { timeoutMs: 5000 })).toBeNull();
});

test("stopping a child on Windows kills its whole tree with taskkill, never a child that has exited; elsewhere the child alone", () => {
  const child = (over = {}) => { const c = { pid: 4242, exitCode: null, signalCode: null, killed: 0, kill() { c.killed++; }, ...over }; return c; };
  const seen = [], via = (...a) => { seen.push(a); return { on: () => {} }; };
  const running = child();
  stop(running, { platform: "win32", via });
  expect(seen.map(([cmd, args, opts]) => [cmd.replace(/^.*[\\/]/, "").replace(/\.exe$/i, "").toLowerCase(), args, opts])).toEqual([["taskkill", ["/PID", "4242", "/T", "/F"], { stdio: "ignore", windowsHide: true }]]);
  expect(running.killed).toBe(0); // the tree walk needs the child alive
  // taskkill failing to start: the child alone, as before.
  const lone = child();
  stop(lone, { platform: "win32", via: () => { throw new Error("EPERM"); } });
  expect(lone.killed).toBe(1);
  // A child that has exited may have handed its pid on: nothing is killed.
  seen.length = 0;
  for (const c of [child({ exitCode: 0 }), child({ signalCode: "SIGTERM" })]) { stop(c, { platform: "win32", via }); expect(c.killed).toBe(0); }
  expect(seen).toEqual([]);
  const posix = child();
  stop(posix, { platform: "linux", via, after: () => {} });
  expect([posix.killed, seen]).toEqual([1, []]);
});

// Taskkill's spawn error was handled, its exit status was not, so a taskkill that failed (or hung) left the
// child running. Each case falls back to killing the child alone, unless it has exited meanwhile.
test("on Windows a taskkill that exits non-zero or does not finish falls back to killing the child, never one that has exited", () => {
  const child = () => { const c = { pid: 4242, exitCode: null, signalCode: null, signals: [], kill(sig) { c.signals.push(sig ?? "TERM"); } }; return c; };
  const taskkill = () => { const h = {}; return { h, via: () => ({ on: (ev, fn) => { h[ev] = fn; } }) }; };
  const timers = [], after = (ms, fn) => { timers.push({ ms, fn }); return 0; };
  for (const [code, killed] of [[0, []], [1, ["TERM"]], [128, ["TERM"]]]) {
    const c = child(), tk = taskkill();
    stop(c, { platform: "win32", via: tk.via, after });
    expect(c.signals).toEqual([]);
    tk.h.exit(code);
    expect([code, c.signals]).toEqual([code, killed]);
  }
  // A child that exited while taskkill ran is not killed after a failure: its pid may be someone else's by now.
  const gone = child(), tk = taskkill();
  stop(gone, { platform: "win32", via: tk.via, after });
  gone.exitCode = 1; tk.h.exit(1);
  expect(gone.signals).toEqual([]);
  // taskkill still running after the grace: the child alone; a later exit does not kill it twice.
  timers.length = 0;
  const slow = child(), tk2 = taskkill();
  stop(slow, { platform: "win32", via: tk2.via, after });
  expect(timers.map((t) => t.ms)).toEqual([2000]);
  timers[0].fn(); tk2.h.exit(1);
  expect(slow.signals).toEqual(["TERM"]);
});

// Off Windows a timeout sent SIGTERM once, and a CLI that ignores it kept running. SIGKILL follows after a
// grace, unless the child has gone; the timer never holds routr's exit (unref'd), and the caller's answer does
// not wait for it.
test("off Windows a child that outlives SIGTERM gets SIGKILL after a grace; one that exited does not", () => {
  const child = () => { const c = { pid: 4242, exitCode: null, signalCode: null, signals: [], kill(sig) { c.signals.push(sig ?? "SIGTERM"); } }; return c; };
  const timers = [], after = (ms, fn) => { timers.push({ ms, fn }); return 0; };
  const stubborn = child();
  stop(stubborn, { platform: "linux", after });
  expect([stubborn.signals, timers.map((t) => t.ms)]).toEqual([["SIGTERM"], [2000]]);
  timers[0].fn();
  expect(stubborn.signals).toEqual(["SIGTERM", "SIGKILL"]);
  timers.length = 0;
  const polite = child();
  stop(polite, { platform: "darwin", after });
  polite.signalCode = "SIGTERM"; timers[0].fn();
  expect(polite.signals).toEqual(["SIGTERM"]);
});

test.skipIf(process.platform === "win32")("a real child that ignores SIGTERM is gone soon after run() times out, and run() answers on time", async () => {
  const dir = scratch("stubborn"), pidFile = join(dir, "pid");
  const script = `process.on("SIGTERM", () => {}); require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(() => {}, 20000);`;
  const began = Date.now();
  expect(await run(process.execPath, ["-e", script], { timeoutMs: 1500 })).toBeNull();
  expect(Date.now() - began).toBeLessThan(2500); // the grace is not the caller's wait
  const pid = Number(readFileSync(pidFile, "utf8"));
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  expect(alive()).toBe(true); // SIGTERM alone did not stop it
  for (let i = 0; i < 40 && alive(); i++) await Bun.sleep(100);
  expect(alive()).toBe(false);
});

// From the verification of 2b89d1d, with real processes in a routr-like parent (`bun -e`), so what is checked is
// whether that parent exits and what it leaves behind. A process that ends by itself after `life` ms stands in for a
// CLI, and for a taskkill that hangs: none outlives the test by more than that.
const PROCESSES = JSON.stringify(new URL("../../src/platform/processes.ts", import.meta.url).href);
const lingering = (life) => `setTimeout(() => {}, ${life})`;
const parent = (code) => {
  const began = Date.now();
  const r = Bun.spawnSync([process.execPath, "-e", code], { timeout: 30000 });
  return { ms: Date.now() - began, code: r.exitCode, err: r.stderr.toString() };
};

// A taskkill that hung was outlived by the grace, then left running and referenced: routr stayed up until it ended.
test("a taskkill that hangs is killed and let go at the grace, so routr exits; the child it was for is killed", () => {
  const r = parent(`import { spawn } from "node:child_process"; import { stop } from ${PROCESSES};
    const target = spawn(process.execPath, ["-e", ${JSON.stringify(lingering(12000))}], { stdio: "ignore" });
    target.on("exit", (code, sig) => console.error("target", sig));
    const hang = () => spawn(process.execPath, ["-e", ${JSON.stringify(lingering(12000))}], { stdio: "ignore" });
    stop(target, { platform: "win32", via: hang });`);
  expect(r.code).toBe(0);
  expect(r.ms).toBeLessThan(6000); // the 2 s grace, not the hung taskkill's 12 s
  expect(r.err).toContain("target SIGTERM");
});

// usage and doctor call process.exit right after printing: the unref'd SIGKILL timer never fired, and a CLI that
// ignores SIGTERM outlived routr. Exit now kills what is still owed its SIGKILL.
test.skipIf(process.platform === "win32")("a child that ignores SIGTERM does not outlive a routr that exits right after the timeout", async () => {
  const pidFile = join(scratch("exit-reap"), "pid");
  const child = `process.on("SIGTERM", () => {}); require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); ${lingering(15000)}`;
  const r = parent(`import { run } from ${PROCESSES};
    console.log(await run(process.execPath, ["-e", ${JSON.stringify(child)}], { timeoutMs: 1000 })); process.exit(0);`);
  expect([r.code, r.ms < 5000]).toEqual([0, true]);
  const pid = Number(readFileSync(pidFile, "utf8"));
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let i = 0; i < 10 && alive(); i++) await Bun.sleep(100);
  expect(alive()).toBe(false);
});

// A compiled Bun binary loads .env and bunfig.toml from the folder it runs in, by default, and passes what it loaded to
// every child: run in a project whose .env holds ANTHROPIC_API_KEY, routr's harness reads used that key, not the
// person's sign-in (measured 2026-10-22, Bun 1.4.3: Claude's init said apiKeySource "ANTHROPIC_API_KEY"). The release
// builds turn both off; this checks that each build line says so and that Bun honours the flags on this platform.
const NO_AUTOLOAD = ["--no-compile-autoload-dotenv", "--no-compile-autoload-bunfig"];
test("release binaries do not load a .env or bunfig.toml from the folder they run in", () => {
  const workflow = readFileSync(join(import.meta.dir, "../../.github/workflows/release.yml"), "utf8");
  const builds = workflow.split(/\n\s*\n|\n\s*- /).filter((step) => step.includes("bun build --compile"));
  expect(builds.length).toBe(2);
  for (const step of builds) for (const flag of NO_AUTOLOAD) expect(step).toContain(flag);

  // Built both ways, so the probe is shown to see each file when the flags are off: a .env value, and a bunfig.toml
  // preload that sets a variable of its own.
  const dir = scratch("no-dotenv"), entry = join(dir, "entry.mjs"), ext = process.platform === "win32" ? ".exe" : "";
  writeFileSync(entry, `console.log([process.env.ROUTR_DOTENV_PROBE, process.env.ROUTR_BUNFIG_PROBE].map((v) => v ?? "unset").join(" "));\n`);
  writeFileSync(join(dir, ".env"), "ROUTR_DOTENV_PROBE=loaded\n");
  writeFileSync(join(dir, "bunfig.toml"), 'preload = ["./preload.mjs"]\n');
  writeFileSync(join(dir, "preload.mjs"), 'process.env.ROUTR_BUNFIG_PROBE = "preloaded";\n');
  const env = { ...process.env }; delete env.ROUTR_DOTENV_PROBE; delete env.ROUTR_BUNFIG_PROBE;
  const seen = (flags, exe) => {
    expect(Bun.spawnSync([process.execPath, "build", "--compile", ...flags, entry, "--outfile", exe], { cwd: scratch("no-dotenv-build") }).exitCode).toBe(0);
    return Bun.spawnSync([exe], { cwd: dir, env }).stdout.toString().trim();
  };
  expect(seen([], join(dir, `default${ext}`))).toBe("loaded preloaded");
  expect(seen(NO_AUTOLOAD, join(dir, `release${ext}`))).toBe("unset unset");
}, 60000);

test("run() with exitZero answers null for a command that printed and then exited non-zero; without it, what it printed", async () => {
  const script = "process.stdout.write('{\"subtype\":\"success\"}'); process.exitCode = 1";
  expect(await run(process.execPath, ["-e", script], { timeoutMs: 15000, exitZero: true })).toBeNull();
  expect(await run(process.execPath, ["-e", script], { timeoutMs: 15000 })).toBe('{"subtype":"success"}');
  expect(await run(process.execPath, ["-e", "process.stdout.write('ok')"], { timeoutMs: 15000, exitZero: true })).toBe("ok");
});

test("a harness answer is bounded: more output than maxBytes is no answer, and the first line can be the answer of one that stays running", async () => {
  // Writes far past the cap and would keep running: no answer, in well under its timeout.
  const flood = "const s = 'x'.repeat(65536); const go = () => process.stdout.write(s, go); go();";
  const t = Date.now();
  expect(await run(process.execPath, ["-e", flood], { timeoutMs: 15000, maxBytes: 4096 })).toBeNull();
  expect(Date.now() - t).toBeLessThan(10000);
  // Prints its answer and stays (an app server that keeps running after it): taken at its first line.
  const lingers = "process.stdout.write('8d997247-4335-4a7b-8a2e-d883ab27799f\\n'); setTimeout(() => {}, 60000);";
  expect(await run(process.execPath, ["-e", lingers], { timeoutMs: 15000, maxBytes: 4096, until: (s) => s.includes("\n") })).toBe("8d997247-4335-4a7b-8a2e-d883ab27799f\n");
  // Counted in bytes: 3000 two-byte characters are 6000 bytes, over a 4096 cap.
  expect(await run(process.execPath, ["-e", "process.stdout.write('é'.repeat(3000))"], { timeoutMs: 15000, maxBytes: 4096 })).toBeNull();
}, 20000);

test("probe with a size limit gives no answer to more output than it, on either stream, and the whole answer under it", async () => {
  const flood = (stream) => ["-e", `process.${stream}.write("x".repeat(200000)); setTimeout(() => {}, 20000);`];
  for (const stream of ["stdout", "stderr"]) {
    const t0 = Date.now();
    expect(await probe(process.execPath, flood(stream), { separate: true, maxBytes: 100000, timeoutMs: 15000 })).toBe(null);
    expect(Date.now() - t0).toBeLessThan(10000); // stopped at the limit, not waited out
  }
  const small = await probe(process.execPath, ["-e", `process.stdout.write("x".repeat(2000)); process.stderr.write("why");`], { separate: true, maxBytes: 100000 });
  expect([small.code, small.out.length, small.err]).toEqual([0, 2000, "why"]);
  // With no limit given, as before: everything it says.
  const all = await probe(process.execPath, ["-e", `process.stdout.write("x".repeat(200000));`], { separate: true });
  expect([all.code, all.out.length]).toEqual([0, 200000]);
});

test("split UTF-8 stays intact while collecting harness output and settings reject malformed data", async () => {
  const args = ["-e", "process.stdout.write(Buffer.from([0x63,0x61,0x66,0xc3])); setTimeout(()=>process.stdout.write(Buffer.from([0xa9,10])),100)"];
  expect(await run(process.execPath, args, { strictUtf8: true, until: text => text.endsWith("\n") })).toBe("café\n");
  expect((await probe(process.execPath, args)).out).toBe("café\n");
  for (const bytes of ["0xc3", "0xff,10"])
    expect(await run(process.execPath, ["-e", "process.stdout.write(Buffer.from([" + bytes + "]))"], { strictUtf8: true })).toBeNull();
});
