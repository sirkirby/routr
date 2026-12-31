// Help text for routr and each of its commands, formatted from the command table: `routr --help`, `routr <command>
// --help`, and the line an unknown command gets.
import { COMMANDS } from "./command-table.ts";

export const DESCRIPTION = "routr: quick, calibrated advice for an agent that is about to hand out work.";

type Option = { name: string; description?: string; required?: boolean | string; default?: unknown; repeatable?: boolean; arg?: string | null };
type Help = { name: string; description: string; args?: readonly Option[]; flags?: readonly Option[] };
export function formatCommandSynopsis(cmd: Help) {
  const parts = [`routr ${cmd.name}`];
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
      parts.push(arg.required === false && !arg.name.startsWith("[") ? `[${arg.name}]` : arg.name); // an optional word is bracketed, as a flag is
    }
  }
  return parts.join(" ");
}

// What a line with no routr command gets, on stderr: one line, since a harness shows a hook's stderr to the person
// and the full usage hid what was wrong (2026-12-31: a hook ran a command its routr did not have). It names this
// routr's version, which is what differs when the command exists in a newer one. A word that is a command (one given
// after a global flag it does not take, or without the word it needs) is sent to that command's help. Any other word
// is repeated only when it has the shape of a command name: what else is typed there may be a brief or a key.
export function formatUnknownCommand(word: unknown, version: string) {
  if (typeof word === "string" && Object.hasOwn(COMMANDS, word)) return `routr: that is not how ${word} is run. Run routr ${word} --help for its usage.`;
  const named = typeof word === "string" && /^[a-z][a-z-]{0,23}$/.test(word);
  return `routr ${version} ${named ? `has no command "${word}"` : "found no command in that line"}. Run routr --help for its commands.`;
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
