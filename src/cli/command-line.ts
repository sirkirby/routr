// Reading a command line against the command table: which entry it reaches (the dispatcher and its trace both ask
// route, so a span is recorded only for a command that runs), the global flags it carries, a guarded flag a global took
// as its value, the flags of the commands that read a folder, and a brief. node: built-ins and wording only: every
// command but statusline loads this module, and board, top and dash read their flags with it.
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { list } from "./wording.ts";

// A `--timeout` says its unit: a whole number followed by ms, s, m or h (250ms, 110s, 50m, 2h). A bare number is
// refused, with each reading that fits spelled out, because nothing in it says which was meant. Seen 2026-11-30, in
// orchestrations of real tasks by fresh leads: seven of the first eight passed seconds where routr took milliseconds
// (60, 90, 110, 600, 1500, 1800, 3000, 3600), and one of them called `routr wait` 3,115 times in ten minutes. Only
// three of the seven passed a number under 1000 at all, and each of those also passed one over it, so a rule that
// refused only a number under a second would have left every one of them a way in. `zero`: whether 0 is a value (wait
// takes it, with or without a unit: look once and return). A number in any other spelling (1e3, 1.5) is refused with
// the examples, not with readings.
export function milliseconds(value: unknown, { zero = false } = {}) {
  const refuse = (why: string) => { throw new Error(`--timeout ${why}`); };
  const text = String(value ?? "").trim(), unit = /^(\d+)(ms|s|m|h)$/.exec(text), digits = /^\d+$/.test(text) ? text.replace(/^0+(?=\d)/, "") : null;
  const fits = Number.isSafeInteger, LONG = "is too long: write a shorter time";
  if (digits && digits !== "0") {                       // a bare number: say each reading that would be taken
    if (!fits(Number(digits))) refuse(LONG);
    refuse(`needs its unit: write ${fits(Number(digits) * 1000) ? `${digits}s for ${digits} seconds, or ` : ""}${digits}ms for milliseconds`);
  }
  if (!unit && digits !== "0") refuse("takes a whole number with its unit: 250ms, 90s, 50m or 2h");
  const n = unit ? Number(unit[1]) * { ms: 1, s: 1000, m: 60000, h: 3600000 }[unit[2] as "ms" | "s" | "m" | "h"] : 0;
  if (!fits(n)) refuse(LONG);
  if (n === 0 && !zero) refuse("must be more than 0");
  return n;
}

// A table entry by its own name only: an inherited key ("constructor", "__proto__") is no command.
export const commandNamed = <T>(table: Record<string, T>, name: unknown) => (typeof name === "string" && Object.hasOwn(table, name) ? table[name] : null);
const asksHelp = (words: string[]) => words.includes("--help") || words.includes("-h");

// The global flags, wherever they stand on the line: the first `--config <path>`, then every `--headroom <value>`, even
// an empty one, so none can end up in a brief. Validate the original line before running the command.
export function takeGlobals(line: string[]) {
  const words = [...line];
  const take = (name: string) => { const i = words.indexOf(name); return i >= 0 ? words.splice(i, 2)[1] : undefined; };
  const configPath = take("--config"), headroom = [];
  while (words.includes("--headroom")) headroom.push(take("--headroom"));
  return { words, configPath, headroom };
}

// Where a command line goes: { to: "help", entry } (null: the top-level help), { to: "version" }, { to: "unknown", word },
// or { to: "run", entry } with `args` (reached first: its words as typed) or `line` (reached after the globals).
import type { Global } from "./contexts.ts";
type Flag = { name: string; arg?: string | null; guard?: string | boolean };
type Table = typeof import("./command-table.ts").COMMANDS;
type Definition = Table[keyof Table];
type RouteEntry<D> = D extends Definition ? Omit<D, "flags" | "trace" | "refusal"> : never;
type Command = RouteEntry<Definition> & { word?: string; flags?: readonly Flag[]; trace?: false | { state?: boolean; lead?: boolean; links?: boolean; untraced?: (args: string[]) => boolean };
  refusal?: "screen" | { headline: string; tail?: string; extra?: object; indent?: number } };
export function route(argv: string[], table: Table) {
  const first = commandNamed<Command>(table, argv[0]);
  if (["help", "--help", "-h"].includes(argv[0])) return { to: "help" as const, entry: commandNamed<Command>(table, argv[1]) };
  // A brief may itself say "--help": a command that reads one hears help only in the word right after it.
  if (first && asksHelp(first.reach === "brief" ? argv.slice(1, 2) : argv.slice(1))) return { to: "help" as const, entry: first };
  // An exception, by name: a line that starts with launch is launch's, even with --version on it (a task may say it).
  if (first?.reach === "first" && first === table.launch) return { to: "run" as const, entry: first, args: argv.slice(1) };
  if (argv.includes("--version")) return { to: "version" as const };
  // Repair belongs to doctor. Keep its value slots intact for setup, including
  // a leading --config whose path could itself be the word "doctor".
  if (argv.includes("--fix") && (first === table.doctor || argv[0] === "--config" && argv[2] === "doctor"))
    return { to: "run" as const, entry: table.setup satisfies Command, repair: true, args: argv.filter((_, i) => i !== (first ? 0 : 2)) };
  if (first?.reach === "first" && (first.word == null || argv[1] === first.word)) return { to: "run" as const, entry: first, args: argv.slice(first.word == null ? 1 : 2) };
  const line = takeGlobals(argv), entry = commandNamed<Command>(table, line.words[0]);
  return entry && (entry.reach === "globals" || entry.reach === "brief") ? { to: "run" as const, entry, line } : { to: "unknown" as const, word: line.words[0] };
}

// Validate the typed line before any option can take another as a value,
// including when a global would disappear between a flag and its value.
export function valueProblem(args: string[], flags: readonly Flag[], globals = false, inline = false) {
  let config = false, positional = 0;
  for (let i = 0; i < args.length; i++) {
    const flag = args[i]!;
    if (flag.startsWith("--config=")) return "give --config and its path as separate arguments";
    if (flag === "--config") {
      if (config) return "--config was given more than once";
      config = true;
    } else if (!(globals && flag === "--headroom") && !flags.some(f => f.name === flag && f.arg)) {
      if (!flag.startsWith("-")) positional++;
      continue;
    }
    // In an inline brief only a recognized session id makes this word an option.
    if (inline && flag === "--lead-session" && positional > 1) continue;
    const value = args[++i];
    if (!value?.trim() || value.startsWith("-") && (flag === "--config" || !/\s/.test(value))) return flag + " requires a value before the next flag";
  }
}

// A guarded flag a global took as its value (`--headroom --launch <id>`, the global's value missing) is refused, never
// read as absent: its count on the line as typed differs from its count once the globals are off. A "joined" guard
// counts `--flag=<value>` too. The refusal names the entry's guarded flags in table order; null when none was taken.
export function guardRefusal(entry: Command, typed: string[], words: string[]) {
  const guarded = (entry.flags ?? []).filter((f) => f.guard);
  const count = (ws: string[], f: Flag) => ws.filter((w) => w === f.name || (f.guard === "joined" && w.startsWith(`${f.name}=`))).length;
  if (guarded.every((f) => count(typed, f) === count(words, f))) return null;
  const tail = entry.refusal !== "screen" && entry.refusal?.tail ? `; ${entry.refusal.tail}` : "";
  return `${entry.name}: ${list(guarded.map((f) => f.name), "or")} cannot be a value for --config or --headroom${tail}`;
}

// The flags of a command that reads a folder (board, top, dash), each kind "folder" (an existing one), "file" (not a
// folder) or "switch", each given once. Anything else is refused with the command's synopsis; `ignored` words are
// passed over. Answers each flag by its name in camelCase (--no-open: noOpen), a path resolved.
type Kind = "folder" | "file" | "switch";
type Camel<S extends string> = S extends `${infer A}-${infer B}` ? `${A}${Capitalize<Camel<B>>}` : S;
type Flags<T> = { [K in keyof T as K extends `--${infer S}` ? Camel<S> : never]?: T[K] extends "switch" ? true : string };
export function readFlags<T extends Record<string, Kind>>(command: string, words: string[], kinds: T, opts?: { ignored?: string[] }): Flags<T>;
export function readFlags(command: string, words: string[], kinds: Record<string, Kind>, { ignored = [] }: { ignored?: string[] } = {}) {
  const o: Record<string, string | true> = {}, rest = [...words], key = (flag: string) => flag.slice(2).replace(/-(.)/g, (_, c) => c.toUpperCase());
  const synopsis = `routr ${command} ${Object.entries(kinds).map(([f, kind]) => (kind === "switch" ? `[${f}]` : `[${f} <${kind}>]`)).join(" ")}`;
  while (rest.length) {
    const w = rest.shift()!;
    if (ignored.includes(w)) continue;
    if (!Object.hasOwn(kinds, w)) throw new Error(`${command}: unknown ${w.startsWith("-") ? "flag" : "argument"} ${w}; ${synopsis}`);
    if (o[key(w)] != null) throw new Error(`${command}: ${w} was given more than once`);
    if (kinds[w] === "switch") { o[key(w)] = true; continue; }
    const v = rest.shift();
    if (!v || v.startsWith("--")) throw new Error(`${command}: ${w} takes a ${kinds[w]}`);
    let dir = false; try { dir = statSync(resolve(v)).isDirectory(); } catch {}
    if (kinds[w] === "folder" && !dir) throw new Error(`${command}: ${w} ${v} is not a folder`);
    if (kinds[w] === "file" && dir) throw new Error(`${command}: ${w} ${v} is a folder`);
    o[key(w)] = resolve(v);
  }
  return o;
}

// The brief a command that reads one (subagent, dispatch) advises on, and its answer: the advice, or a refusal that says
// how to supply the exact task. `ctx` is the dispatcher's: the words after the command, the input notes so far.
export async function adviseOnBrief({ mode, args: rest, loaded, notes: inputNotes, given, lead, configPath }: Global) {
  const { warning } = await import("./warnings.ts"), { doNext } = await import("./next.ts"), commands = await import("./commands.ts"), { whereOf } = await import("../launch/backends.ts");
  // A dispatch says where the lead is whether or not it advises: a refused one is still the first answer a lead reads.
  if (mode !== "dispatch" && mode !== "subagent") throw new Error("expected an advice command");
  const briefRefusal = (error: string) => ({ ok: false, headline: `routr: no advice: ${error}`, unavailable: [], warnings: [...loaded().notes, ...inputNotes],
    next: [doNext("Supply the exact task: quote an inline brief, pipe it on stdin, or use this file form.", `routr ${mode} --task-file <path>`)], error, ...(mode === "dispatch" ? { where: whereOf(process.env) } : {}) });

  // File input is explicit: a missing value is refused rather than accidentally reading stdin or advising on a flag.
  if (rest.includes("--task-file")) {
    const at = rest.indexOf("--task-file");
    try {
      if (rest.length !== 2 || at !== 0) throw new Error("--task-file takes one path; quote the whole inline brief if it contains --task-file, or use --task-file <path>");
      const brief = (await import("../advice/advice-file.ts")).readTask(rest[1]).trim();
      if (!brief) throw new Error("--task-file: the task must not be empty");
      return await commands.adviseCommand(mode, brief, loaded(), given, { lead, warnings: inputNotes, otel: { configPath } });
    } catch (e) { return briefRefusal(e instanceof Error ? e.message : "could not read the task"); }
  }

  // A word that looks like a flag these commands do not take (--json) is never quietly advised on. Given alone with a
  // brief on stdin, it is set aside and stdin is the brief (found 2026-09-26: `routr subagent --json < brief.txt` gave
  // advice about the text "--json"). Without a real stdin brief, a flag-led invocation is refused: a misspelled
  // --task-file and its path must not get a reading. Quote a flag-led multi-word brief to make that intent explicit.
  const flagLike = rest.filter((w) => /^--?[a-z][\w-]*$/i.test(w));
  let piped = "";
  if (!process.stdin.isTTY && (!rest.length || flagLike.length === rest.length)) { try { piped = (await import("node:fs")).readFileSync(0, "utf8").trim(); } catch {} }
  const setAside = flagLike.length && flagLike.length === rest.length && piped;
  const unknownFlag = !/\s/.test(rest[0] ?? "") && rest[0]?.match(/^--?[a-z][\w-]*/i)?.[0];
  if (unknownFlag && !setAside) return briefRefusal(`Unknown ${mode} flag: ${unknownFlag}. Quote an inline brief or use routr ${mode} --task-file <path>.`);
  if (flagLike.length) inputNotes.push(warning("brief_flag", setAside
    ? `${flagLike.join(" ")}: not ${flagLike.length > 1 ? "flags" : "a flag"} routr ${mode} takes, so ignored; the brief was read from stdin`
    : `${flagLike.join(" ")} looks like ${flagLike.length > 1 ? "flags" : "a flag"} routr ${mode} does not take; read as part of the brief`));
  const brief = rest.length && !setAside ? rest.join(" ").trim() : piped;
  if (!brief) return briefRefusal("empty brief");
  return await commands.adviseCommand(mode, brief, loaded(), given, { lead, warnings: inputNotes, otel: { configPath } });
}
