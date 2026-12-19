#!/usr/bin/env bun
// @ts-check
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
  if (!homeProblem) await (await import("./observability/otel.mjs")).sendOtel({ configPath: argv[1] === "--config" ? argv[2] : undefined });
  process.exit(0);
}
/** @param {string[]} args */
const asksHelp = (args) => args.includes("--help") || args.includes("-h");
if (argv[0] === "statusline" && !asksHelp(argv)) { if (!homeProblem) (await import("./views/statusline.ts")).statusline(); process.exit(0); }

const { COMMANDS, runnerLine } = await import("./cli/command-table.ts");
const { guardRefusal, route } = await import("./cli/command-line.ts");
// Where this line goes, read once: the command runs there, and its trace is that command's.
const routed = route(argv, COMMANDS);
if (routed.to === "help") {
  const { formatCommandHelp, formatTopLevelHelp } = await import("./cli/help.mjs");
  console.log(routed.entry ? formatCommandHelp(routed.entry) : formatTopLevelHelp());
  process.exit(0);
}
const way = routed;
if (homeProblem && !runnerLine(argv)) { console.error(`routr: ${homeProblem}`); process.exit(2); }

/** @type {(result: unknown) => void} */
let traceOutput = () => {};
/** @type {import("./cli/contexts.ts").First["print"]} */
const print = (r, indent) => { traceOutput(r); console.log(JSON.stringify(r, null, indent)); };
/** @param {{message?: unknown} | null} e */
const failed = (e) => ({ ok: false, error: String(e?.message ?? e).slice(0, 160) });
const { loadConfig } = await import("./setup/config.ts");
// One reading of a config file per run: a command's trace and the command itself see the same settings, read once.
/** @type {Map<string | undefined, ReturnType<typeof loadConfig>>} */
const readings = new Map();
/** @param {string | undefined} path */
const configAt = (path) => {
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
/** @param {{ exit: string, indent?: number }} entry
 * @param {number | null | void | { ok: boolean }} out */
function exited(entry, out) {
  if (entry.exit === "own") return /** @type {number | null} */ (out); // null: the holder keeps running until its worker is done, then exits by itself
  if (out !== undefined) print(out, entry.indent);
  const result = /** @type {{ ok: boolean }} */ (out);
  if (entry.exit === "natural" && result?.ok) return undefined; // ends when the work it started does
  return entry.exit === "ok" ? (result.ok ? 0 : 1) : 0;
}

async function main() {
  const { warning } = await import("./cli/warnings.ts"), { list } = await import("./cli/wording.ts");
  if (way.to === "version") { console.log((await import("./platform/version.ts")).ROUTR_VERSION); return 0; }
  if (way.to === "unknown") { console.error((await import("./cli/help.mjs")).formatUnknownUsage()); return 2; }
  if (way.args) {
    const { entry } = way;
    /** @satisfies {import("./cli/contexts.ts").First} */
    const context = { args: way.args, settings, print, failed, loadConfig };
    return exited(entry, await entry.run(context));
  }

  const { entry } = way;
  // Reached after the global flags. --headroom grok=0.97 : usage the caller read itself (repeatable); it overrides any
  // reading. A share (0.97) or a percent (97%) is read; anything else is said in the answer, never dropped without a word.
  const { words, configPath, headroom } = way.line;
  const { given, notes } = (await import("./cli/headroom.ts")).parseHeadroom(headroom);
  let line = words, lead = null;
  if (entry.reach === "brief") {
    const taken = (await import("./observability/trace-context.mjs")).takeLeadSession(words, { inline: !words.includes("--task-file") });
    ({ args: line, lead } = taken); notes.push(...taken.warnings);
  }
  const args = line.slice(1), loaded = () => configAt(configPath);
  const refused = guardRefusal(entry, argv, args);
  /** @param {string} reason */
  const refuse = async (reason) => {
    if (entry.refusal === "screen") { console.error(`routr: ${reason}`); return 2; } // a screen refuses as unknown usage does
    const { headline, extra, indent } = entry.refusal ?? { headline: "no answer" };
    print({ ...(await import("./cli/output.ts")).refusal(headline, reason), ...extra }, indent);
    return 0;
  };
  if (refused && entry.refusal !== "screen" && entry.refusal?.beforeUpdate) return await refuse(refused);
  // At most once a day this starts a detached background updater; it never delays or changes the command itself.
  if (entry.autoUpdate) (await import("./setup/update.mjs")).maybeAutoUpdate(loaded().config);
  if (refused) return await refuse(refused);
  // `take` removes the first `name <value>` from args and returns the value; `takeAll` every one.
  /** @param {string} name */
  const take = (name) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
  /** @param {string} name */
  const takeAll = (name) => { const r = []; while (args.includes(name)) r.push(take(name)); return r; };
  /** @param {string} why */
  const warnings = (why) => [...notes, ...(Object.keys(given).length ? [warning("headroom_unused", `${why}; --headroom is for ${list(headroomFor, "and")}`)] : [])];
  /** @satisfies {import("./cli/contexts.ts").Global} */
  const context = { mode: entry.name, args, take, takeAll, configPath, loaded, given, notes, warnings, lead, print };
  return exited(entry, await entry.run(context));
}

// Start before argument/file I/O, finish after output. Module commands share this context; early CLI refusals do too.
// Only a command this line runs is traced, never routr's own forms of one.
/** @param {string} flag */
const value = (flag) => argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined;
const traced = way.to === "run" && way.entry.trace && !way.entry.trace.untraced?.(argv) ? way.entry.name : null;
let invoke = main;
if (traced && way.to === "run") {
  try {
    const tracing = await import("./observability/traces.mjs"), configPath = value("--config"), { takeLeadSession } = await import("./observability/trace-context.mjs"); traceOutput = tracing.traceOutput;
    invoke = () => tracing.commandTrace(traced, () => ({ config: configAt(configPath).config, otel: { configPath },
      lead: way.entry.flags?.some(/** @param {{name:string}} f */ (f) => f.name === "--lead-session") ? takeLeadSession(argv).lead : null, cwd: value("--cwd"), explicitLevel: argv.includes("--level") }), main);
  } catch {} // Optional tracing must not prevent a command from starting.
}
const code = await invoke();
if (code != null) process.exit(code);
