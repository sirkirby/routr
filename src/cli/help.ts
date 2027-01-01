// Help text for routr and each of its commands, formatted from the command table: `routr --help`, `routr <command>
// --help`, and the line an unknown command gets.
import { COMMANDS } from "./command-table.ts";

export const DESCRIPTION = "routr: quick, calibrated advice for an agent that is about to hand out work.";

type Option = { name: string; description?: string; required?: boolean | string; default?: unknown; repeatable?: boolean; arg?: string | null };
type Help = { name: string; word?: string; description: string; args?: readonly Option[]; flags?: readonly Option[] };
export function formatCommandSynopsis(cmd: Help) {
  const parts = [`routr ${cmd.name}`];
  if (cmd.word) parts.push(cmd.word);
  for (const flag of cmd.flags ?? []) {
    const str = flag.arg ? `${flag.name} ${flag.arg}` : flag.name;
    if (flag.required === true) {
      parts.push(str);
    } else if (flag.repeatable) {
      parts.push(`[${str}]...`);
    } else {
      parts.push(`[${str}]`);
    }
  }
  if (cmd.args) {
    for (const arg of cmd.args) {
      if (arg.name === cmd.word) continue;
      parts.push(arg.required === false && !arg.name.startsWith("[") ? `[${arg.name}]` : arg.name); // an optional word is bracketed, as a flag is
    }
  }
  return parts.join(" ");
}

// What a line with no routr command gets, on stderr: one line, since a harness shows a hook's stderr to the person
// and the full usage hid what was wrong (2026-12-31: a hook ran a command its routr did not have). It names this
// routr's version, which differs when the command is one of a newer routr. The word typed there is never repeated:
// it may be a brief or a key, and no test of its shape can tell (a one-word brief, a lower-case token). Only a word
// that is one of routr's own is named: a command given in a place or form it does not run in, and help after a flag.
export function formatUnknownCommand(word: unknown, version: string) {
  if (typeof word === "string" && Object.hasOwn(COMMANDS, word)) return `routr: that is not how ${word} is run. Run routr ${word} --help for its usage.`;
  if (word === "help" || word === "--help" || word === "-h") return "routr: help comes first in a line. Run routr --help, or routr help <command>.";
  return `routr ${version} ${word == null ? "was given no command" : "has no command by that name"}. Run routr --help for its commands.`;
}

export function formatTopLevelHelp() {
  const maxCmdLen = Math.max(...Object.keys(COMMANDS).map((k) => k.length));
  const lines = [
    DESCRIPTION,
    "",
    "usage: routr <command> [options]",
    "       routr [--help | -h]",
    "       routr --version",
    "",
    "commands:",
    ...Object.values(COMMANDS).map((cmd) => `  ${cmd.name.padEnd(maxCmdLen + 3)}${cmd.description}`),
    "",
    "flags:",
    "  --help, -h   print help",
    "  --version    print version",
    "",
    "Run 'routr <command> --help' for details on each command.",
  ];
  return lines.join("\n");
}

export function formatCommandHelp(cmd: Help) {
  const lines = [
    `routr ${cmd.name}: ${cmd.description}`,
    "",
    `usage: ${formatCommandSynopsis(cmd)}`,
  ];
  if (cmd.args?.length) {
    const maxArgLen = Math.max(12, ...cmd.args.map((a) => a.name.length));
    lines.push("", "arguments:");
    for (const arg of cmd.args) {
      const req = typeof arg.required === "string" ? ` (${arg.required})` : arg.required ? " (required)" : "";
      const def = arg.default !== undefined ? ` (default: ${arg.default})` : "";
      lines.push(`  ${arg.name.padEnd(maxArgLen + 2)}${arg.description}${req}${def}`);
    }
  }
  {
    const flags = cmd.flags ?? [], flagStrs = flags.map((f) => (f.arg ? `${f.name} ${f.arg}` : f.name));
    const maxFlagLen = Math.max(12, "--help, -h".length, ...flagStrs.map((s) => s.length));
    lines.push("", "flags:");
    for (let i = 0; i < flags.length; i++) {
      const flag = flags[i];
      const flagStr = flagStrs[i];
      const req = typeof flag.required === "string" ? ` (${flag.required})` : flag.required ? " (required)" : "";
      const def = flag.default !== undefined ? ` (default: ${flag.default})` : "";
      lines.push(`  ${flagStr.padEnd(maxFlagLen + 2)}${flag.description}${req}${def}`);
    }
    lines.push(`  ${"--help, -h".padEnd(maxFlagLen + 2)}print this help`);
  }
  return lines.join("\n");
}
