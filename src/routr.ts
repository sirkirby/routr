#!/usr/bin/env bun
export {};
// routr: quick, calibrated advice for an agent that is about to hand out work. Every command is one entry of the command
// table (src/cli/command-table.ts): its flags and help text (`routr --help` prints them), how a line reaches it, how it
// exits, and whether it is traced and keeps routr up to date. This file walks it.
// A System One decision model (TypeSafe's Jev, Cloudflare's Clef, or OpenAI's GPT-6 Luna: providers.ts) judges the WORK in well under a second; routr adds usage and ranks by arithmetic (docs/ranking.md);
// the agent that asked makes the decision. Never names a model.
// Advice writes nothing of the user's and fails open; launch reports failures as JSON and exits nonzero.
// Each command's code is loaded only when that command runs: `statusline` runs on every Claude Code turn, so it and the
// detached OTLP sender are reached before the table loads.
const argv = process.argv.slice(2);
// A ROUTR_HOME routr cannot use: nothing reads or writes under the home folder in its place. The sender and the
// statusline do nothing and say nothing (the statusline's output is a line of Claude Code's screen, and it would
// otherwise wait on its input), and every command but help refuses. One form runs all the same: a terminal worker's
// runner, which finds its record by the path it is given and uses none of routr's folders. Its environment is the
// core's, not its lead's, and what its harness gets is what the lead's launch saved.
const homeProblem = (await import("./platform/state-files.ts")).routrHomeProblem();
if (argv[0] === "--otel-sender") {
  if (!homeProblem && (argv.length === 1 || argv.length === 3 && argv[1] === "--config" &&
    !(await import("./cli/command-line.ts")).valueProblem(argv, [])))
    await (await import("./observability/otel.ts")).sendOtel({ configPath: argv[2] });
  process.exit(0);
}
const asksHelp = (args: string[]) => args.includes("--help") || args.includes("-h");
if (argv[0] === "statusline" && !asksHelp(argv)) { if (!homeProblem) (await import("./views/statusline.ts")).statusline(); process.exit(0); }

const { COMMANDS, endpointLine, hookLine, runnerLine, watcherLine } = await import("./cli/command-table.ts");
// A harness runs a hook itself at a prompt or a turn's end and reads an exit of 2 as "block it". No hook of routr's
// blocks anything: whatever a hook call meets, also one this routr does not know, it ends with 0.
const hook = hookLine(argv);
if (hook) for (const failure of ["uncaughtException", "unhandledRejection"]) process.on(failure, () => process.exit(0));
const { guardRefusal, route, valueProblem } = await import("./cli/command-line.ts");
// Where this line goes, read once: the command runs there, and its trace is that command's.
const routed = route(argv, COMMANDS);
if (routed.to === "help") {
  const { formatCommandHelp, formatTopLevelHelp } = await import("./cli/help.ts");
  console.log(routed.entry ? formatCommandHelp(routed.entry) : formatTopLevelHelp());
  process.exit(0);
}
const way = routed;
// A harness runs its team hook itself at every prompt, and reads an exit of 2 as "block this prompt": as the
// statusline does, a harness's endpoint does nothing and says nothing.
if (homeProblem && (endpointLine(argv) || hook || watcherLine(argv))) process.exit(0);
if (homeProblem && !runnerLine(argv)) { console.error(`routr: ${homeProblem}`); process.exit(2); }

let traceOutput: (result: unknown) => void = () => {};
const print: import("./cli/contexts.ts").First["print"] = async (r, indent) => {
  traceOutput(r);
  // Only the printed copy gets the reminder and unread count, after tracing and any writes of the answer.
  try {
    const shell = await import("./teams/shell.ts");
    if (way.to === "run" && ["team", "inbox", "message", "launch", "wait"].includes(way.entry.name) &&
      r && typeof r === "object" && "warnings" in r && Array.isArray(r.warnings)) {
      const note = shell.teamWarning();
      if (note) r = { ...r, warnings: [...r.warnings, note] };
    }
    const unread = shell.unreadHere();
    if (unread && r && typeof r === "object") {
      const next = "next" in r && Array.isArray(r.next) ? r.next : [];
      const { runNext } = await import("./cli/next.ts");
      r = { ...r, unread, next: way.to === "run" && way.entry.name === "inbox" ? next : [...next, runNext("List your unread mail.", ["routr", "inbox"])] };
    }
  } catch {} // An unavailable mailbox must never cost the caller its answer.
  console.log(JSON.stringify(r, null, indent));
};
// Reject ambiguous input before updating presence, starting a trace or
// scheduling the updater. Keep each command's refusal format and exit rule.
if (way.to === "run") {
  const { entry, args, line } = way;
  if (line || ["key", "telemetry", "update", "skill", "setup"].includes(entry.name)) {
    const error = (line && guardRefusal(entry, argv, line.words.slice(1))) ||
      (entry.name === "setup" && !way.repair && args?.includes("--fix") && "Use --fix with routr doctor.") ||
      valueProblem(argv, entry.flags ?? [], !!line, entry.reach === "brief" && !argv.includes("--task-file"));
    if (error) {
      if (args) {
        if (entry.name === "setup" && !args.includes("--json") && !args.includes("--show")) console.error(error);
        else await print({ ok: false, error });
        process.exit(1);
      }
      if (entry.reach === "brief") {
        const where = entry.name === "dispatch" ? { where: (await import("./launch/backends.ts")).whereOf(process.env) } : {};
        await print({ ...(await import("./cli/output.ts")).refusal("no advice", error), ...where });
        process.exit(0);
      }
      if (entry.refusal === "screen") { console.error(`routr: ${error}`); process.exit(2); }
      const { headline, extra, indent } = entry.refusal ?? { headline: "no answer" };
      await print({ ...(await import("./cli/output.ts")).refusal(headline, error), ...extra }, indent);
      process.exit(0);
    }
  }
}
const failed = (e: unknown) => ({ ok: false, error: String(e && typeof e === "object" && "message" in e ? e.message ?? e : e).slice(0, 160) });
const { loadConfig } = await import("./setup/config.ts");
// One reading of a config file per run: a command's trace and the command itself see the same settings, read once.
const readings = new Map<string | undefined, ReturnType<typeof loadConfig>>();
const configAt = (path?: string) => {
  const cached = readings.get(path);
  if (cached) return cached;
  const reading = loadConfig(path);
  readings.set(path, reading);
  return reading;
};
const settings = { settings: () => configAt(undefined) }; // the commands reached first read the user's own file
// The commands that name --headroom in their help, for the note of one that does not use it.
const headroomFor = Object.values(COMMANDS).filter((c) => c.flags?.some((f) => f.name === "--headroom")).map((c) => c.name);

// The entry's exit rule, applied to what its run answered.
async function exited(entry: {exit: string; indent?: number}, out: number | null | void | {ok: boolean}) {
  if (entry.exit === "own") return typeof out === "number" ? out : null; // null: the holder keeps running until its worker is done, then exits by itself
  if (out !== undefined) await print(out, entry.indent);
  const result = typeof out === "object" ? out : null;
  if (entry.exit === "natural" && result?.ok) return undefined; // ends when the work it started does
  return entry.exit === "ok" ? (result?.ok ? 0 : 1) : 0;
}

async function main() {
  const { warning } = await import("./cli/warnings.ts"), { list } = await import("./cli/wording.ts");
  if (way.to === "version") { console.log((await import("./platform/version.ts")).ROUTR_VERSION); return 0; }
  if (way.to === "unknown") { console.error((await import("./cli/help.ts")).formatUnknownCommand(way.word, (await import("./platform/version.ts")).ROUTR_VERSION)); return 2; }
  if (way.args) {
    const { entry } = way;
    const context: import("./cli/contexts.ts").First = { args: way.args, repair: way.repair, configPath: value("--config"), settings, print, failed, loadConfig };
    return exited(entry, await entry.run(context));
  }

  const { entry } = way;
  // Reached after the global flags. --headroom grok=0.97 : usage the caller read itself (repeatable); it overrides any
  // reading. A share (0.97) or a percent (97%) is read; anything else is said in the answer, never dropped without a word.
  const { words, configPath, headroom } = way.line;
  const { given, notes } = (await import("./cli/headroom.ts")).parseHeadroom(headroom);
  let line = words, lead = null;
  if (entry.reach === "brief") {
    const taken = (await import("./observability/trace-context.ts")).takeLeadSession(words, { inline: !words.includes("--task-file") });
    ({ args: line, lead } = taken); notes.push(...taken.warnings);
  }
  const args = line.slice(1), loaded = () => configAt(configPath);
  // At most once a day this starts a detached background updater; it never delays or changes the command itself.
  if (entry.autoUpdate) (await import("./setup/update.ts")).maybeAutoUpdate(loaded().config);
  // `take` removes the first `name <value>` from args and returns the value; `takeAll` every one.
  const take = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
  const takeAll = (name: string) => { const r = []; while (args.includes(name)) r.push(take(name)); return r; };
  const warnings = (why: string) => [...notes, ...(Object.keys(given).length ? [warning("headroom_unused", `${why}; --headroom is for ${list(headroomFor, "and")}`)] : [])];
  const context: import("./cli/contexts.ts").Global = { mode: entry.name, args, take, takeAll, configPath, loaded, given, notes, warnings, lead, print };
  return exited(entry, await entry.run(context));
}

// Start before argument/file I/O, finish after output. Module commands share this context; early CLI refusals do too.
// Only a command this line runs is traced, never routr's own forms of one.
const value = (flag: string) => argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined;
const traced = way.to === "run" && way.entry.trace && !way.entry.trace.untraced?.(argv) ? way.entry.name : null;
let invoke = main;
if (traced && way.to === "run") {
  try {
    const tracing = await import("./observability/traces.ts"), configPath = way.line ? way.line.configPath : value("--config"), { takeLeadSession } = await import("./observability/trace-context.ts"); traceOutput = tracing.traceOutput;
    invoke = () => tracing.commandTrace(traced, () => ({ config: configAt(configPath).config, otel: { configPath },
      lead: way.entry.flags?.some((f) => f.name === "--lead-session") ? takeLeadSession(argv).lead : null, cwd: value("--cwd"), explicitLevel: argv.includes("--level") }), main);
  } catch {} // Optional tracing must not prevent a command from starting.
}
// Team operations and the mail listener register their own place. Other
// commands update an existing lead only, independently of their result.
if (way.to === "run" && !endpointLine(argv) && !watcherLine(argv) && !runnerLine(argv) &&
  !["doctor", "inbox", "message"].includes(way.entry.name) && !(way.entry.name === "wait" && argv.includes("--mail"))) {
  try { await (await import("./teams/shell.ts")).refreshHere(); } catch { /* optional */ }
}
const code = await invoke();
if (hook) process.exit(0);
if (code != null) process.exit(code);
