// The boundary for commands handed back to a lead. Backslashes need quotes for bash; adjacent or final ones change
// double-quote parsing. PowerShell 5.1 also splits dotted/colon-bearing dash arguments unless quoted.
import { gitOverride } from "../platform/worker-env.ts";
import { resolve } from "node:path";
import { LEDGER_PATH } from "../ledger/ledger.ts";
const safeWord = (w: unknown): w is string => typeof w === "string" && /^[A-Za-z0-9_.\/:=@+\-,\\ ~]+$/.test(w) && !w.startsWith("~") && !w.includes("\\\\") && !w.endsWith("\\");
const needsQuotes = (w: string) => /[ \\@,~]/.test(w) || (w.startsWith("-") && (/[.:]/.test(w) || w === "--"));
const word = (w: string) => needsQuotes(w) ? `"${w}"` : w;
export function commandLine(argv: readonly string[]) {
  // A quoted executable is a string in PowerShell, and an assignment is not an executable in bash.
  if (!argv.length || argv.some((w) => !safeWord(w)) || needsQuotes(argv[0]) || argv[0].includes("=")) return null;
  return argv.map(word).join(" ");
}
// Git -C alone still follows a hook's index. Remove inherited overrides by name, never by value.
function checkoutCommand<T>(argv: readonly T[]) {
  if (argv[0] !== "git" || argv[1] !== "-C") return argv;
  const keys = Object.keys(process.env).filter(gitOverride);
  return keys.length ? ["env", ...keys.flatMap(k => ["-u", k]), ...argv] : argv;
}
export function runNext(why: string, words: readonly string[], stdout_to?: string | null) {
  const argv = checkoutCommand(words);
  return { kind: "run" as const, why, argv, command: commandLine(argv), ...(stdout_to == null ? {} : { stdout_to }) };
}
export const readMessageNext = ({ message_id }: { message_id: string }) => runNext("Read this message.", ["routr", "inbox", "read", message_id]);
export const doNext = (why: string, template?: string | null) => ({ kind: "do" as const, why, ...(template == null ? {} : { template }) });
export const answerNext = (message_id: string) => doNext("Answer it: write your answer to a file.", `routr message --reply ${message_id} --task-file <path>`);
// History is display only. Unlike next, it can describe commands with redacted prompt lengths and shell syntax.
export const displayCommand = (argv: readonly string[]) => argv.map((w) => safeWord(w) ? word(w) : JSON.stringify(w)).join(" ");
// Templates are instructions, not runnable strings. Never turn an unsafe path/model into an expanding double-quoted
// value: name the argument the lead must fill instead. Only our narrow placeholder alphabet passes through verbatim.
export const templateCommand = (argv: readonly (string | number | null | undefined)[]) => checkoutCommand(argv).map((w, i) => /^<[A-Za-z0-9_| -]+>$/.test(String(w)) ? w : safeWord(w) ? word(w)
  : `<${/^--[a-z][\w-]*$/.test(String(argv[i - 1] ?? "")) ? String(argv[i - 1] ?? "").slice(2) : `argument-${i + 1}`}>`).join(" ");

// `routr send` as a step hands it back: `as` is what the message is, then what a fix at the checkpoint also needs.
export const sendTemplate = (name: string, as = ["<fix|other>"]) => templateCommand(["routr", "send", "--name", name, "--kind", ...as, "--task-file", "<file>"]);

// The launch another worker takes this work over with. `ledger`: where the run's row is (null: the default). Any but the
// default is named: launch finds it by the run folder only while that folder is kept, and cleanup usually comes first.
export const takeOverNext = (launchId: string, ledger: string | null = null) => doNext("If another worker takes this work over, launch it with this, so the count of fixes goes with the work.",
  templateCommand(["routr", "launch", "<its flags>", "--takes-over", launchId, ...(ledger == null || resolve(ledger) === resolve(LEDGER_PATH()) ? [] : ["--ledger", resolve(ledger)])]));

// Causes are in both templates because a flag the template leaves out is a flag leads skip: on one ledger, 280 of 650
// runs (2026-11-12) were recorded with no cause at all. A revision carries the run's own causes and details, so revising
// it to say what changed keeps them.
const CAUSE_PLACEHOLDER = "<execution|brief|scope|review|launch|unknown|none>";
const CAUSE_HINT = "--cause none when there was no extra work; otherwise each cause, and --cause-detail <tag> in your own words for what kind it was.";
type Outcome = { causes?: string[] | null; cause_details?: string[] | null };
type RecordOptions = { dryRun?: boolean; pane?: string | boolean; model?: string; advice?: string; "task-file"?: string; subscription?: string; kind?: string; effort?: string; ledger?: string | null };
type RecordFlags = { adopted?: boolean; undelivered?: boolean; launchId?: string | null; row?: boolean };
export type Step = ReturnType<typeof runNext | typeof doNext>;
const causeWords = (o: Outcome) => !Array.isArray(o.causes) ? ["--cause", CAUSE_PLACEHOLDER] : !o.causes.length ? ["--cause", "none"]
  : [...o.causes.flatMap((c) => ["--cause", c]), ...(o.cause_details ?? []).flatMap((d) => ["--cause-detail", d])];
// `row`: the launch's ledger row is there, so record needs only the launch and the lead's judgement. Without one (the
// row could not be written, or there was no launch) it is the full form, which names the launch when there was one.
export function recordNext(o: RecordOptions, { adopted = false, undelivered = false, launchId = null, row = Boolean(launchId) }: RecordFlags = {}) {
  const unknown = adopted || (o.dryRun && o.pane) || !o.model;
  // The level is the lead's to say, so the template asks for it: a flag a template leaves out is a flag leads skip.
  const start = launchId && row ? ["--launch", launchId, "--level", "<level>"] : [...(launchId ? ["--launch", launchId] : []), "--advice", o.advice,
    ...(o["task-file"] ? ["--task-file", o["task-file"]] : []), "--subscription", o.subscription ?? o.kind,
    "--model", unknown ? "<model>" : o.model,
    "--effort", unknown ? "<effort>" : o.effort ?? "default",
    "--level", "<level>"];
  const argv = ["routr", "record", ...start, "--verdict", undelivered ? "blocked" : "<done|partial|blocked>", "--check", undelivered ? "none" : "<pass|fail|none>",
    "--cause", undelivered ? "launch" : CAUSE_PLACEHOLDER, ...(o.ledger != null ? ["--ledger", resolve(o.ledger)] : [])];
  return doNext(undelivered ? "No task was delivered. Record this launch as blocked with --check none and explain the launch failure in --note." : `Verify this worker's result, then fill this record template; add --note and --report. ${CAUSE_HINT}`, templateCommand(argv));
}

export function recordRevisionNext(o: { launch?: string | null; advice?: string | null; task_file?: string | null },
  entry: { launch_id?: string | null; outcome: Outcome; chose: { subscription: string | number | null; model: string | number | null; effort: string | number | null; level: string | null }; project?: string | number | null; run_id?: string }, ledger: string) {
  if (o.launch) {
    const argv = ["routr", "record", "--launch", entry.launch_id, "--verdict", "<done|partial|blocked>", "--check", "<pass|fail|none>", "--note", "<note>",
      "--ledger", resolve(ledger), ...(entry.outcome.causes == null ? [] : causeWords(entry.outcome))];
    return doNext(`To revise this worker's outcome, fill this template with the updated verdict, check and note, and change the causes if they changed. ${CAUSE_HINT}`, templateCommand(argv));
  }
  const argv = ["routr", "record", "--advice", o.advice != null ? resolve(o.advice) : "<advice-file>",
    ...(o.task_file != null ? ["--task-file", resolve(o.task_file)] : []), "--subscription", entry.chose.subscription,
    "--model", entry.chose.model, "--effort", entry.chose.effort, "--level", entry.chose.level,
    "--project", entry.project, ...(entry.launch_id ? ["--launch", entry.launch_id] : []), "--ledger", resolve(ledger), "--run-id", entry.run_id,
    "--verdict", "<done|partial|blocked>", "--check", "<pass|fail|none>", ...causeWords(entry.outcome), "--note", "<note>"];
  return doNext(`To revise this worker's outcome, fill this template with the updated verdict, check and note, and change the causes if they changed; use the original advice file. ${CAUSE_HINT}`, templateCommand(argv));
}

export function launchNext(next: Step[], { record, cleanup, adopted, attempted, planned, submitted, failed, launchId = null, row = false }:
  RecordFlags & { record?: RecordOptions | null; cleanup?: string[] | null; attempted?: boolean; planned?: boolean; submitted?: boolean; failed?: boolean }) {
  return [...next, ...(record && (planned || attempted) ? [recordNext(record, { adopted, launchId, row, undelivered: failed && attempted && !submitted && !planned })] : []),
    ...(cleanup ? [runNext("After verification, finish this worker.", cleanup)] : [])];
}

// A word a command's options do not have, as its refusal names it: the option alone. A value given with it (`--why=…`) or
// in its place may be a brief, a reason or a key, and is never printed back.
export const optionSaid = (arg: unknown) => String(arg).match(/^--?[a-z][\w-]*/i)?.[0] ?? "a value with no option before it (quote text that has spaces)";
