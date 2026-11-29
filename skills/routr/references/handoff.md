# routr: what every answer holds, and trace context

Read this when a command's answer or its `next` is unclear, or when you pass a session id.

## Handoff contracts

`dispatch` and `subagent` require a nonempty brief: inline, stdin, or `--task-file <path>`. File input replaces the
other forms; an unreadable file or a flag without a usable value is refused. Unknown flag-led input without a stdin
brief returns `ok: false`, without a reading, and points to a quoted brief or the file form in `next`. Neither
command prints the brief.
`launch` requires `--subscription` and `--name`, a model for a real start, and matching `--advice` whenever it sends a task.
Advice files accept UTF-8 (with or without BOM) and UTF-16LE (with or without BOM), including PowerShell 5.1 output.
No task needs no advice. `record --task-file` compares the task before reports are read or any row is appended:
unreadable, mismatched or unhashed advice records nothing (`ok: false`). An omitted task file is accepted for an
inline task and returns a warning that the advice was not checked against a task. Outcome revisions keep the original
advice file. If the original task file is gone, revise without `--task-file` and say so in `--note`.

The commands a lead reads (`subagent`, `dispatch`, `check`, `launch`, `record`, `cleanup`, `wait`, `send`, `workers`,
`stop`, `usage`) return
`ok`, `headline`, `unavailable`, `warnings` and `next` first. Launch puts its harness command
in `start` (`executable`, `argv`, `env`), and history in `ran` or dry-run `would_run`. Record returns the advice `id`
and the row’s `run_id`.

Follow every result’s `next` array. Each entry is one of:

- `kind: "run"`: `why`, exact `argv`, and `command`, a line for bash, PowerShell 5.1/7 and cmd. If any word falls
  outside the safe set, `command` is null: execute `argv` directly. `stdout_to`, when present, names the file to save
  stdout to; it is never a redirection token in `argv`.
- `kind: "do"`: `why`, and optionally a `template` with placeholders for the lead to fill. It is an instruction,
  never a runnable command. Unsafe values become named placeholders instead of expanding shell text. Launch’s record
  template requires matching task advice, also in dry runs. A real launch includes it only after an attempt to start
  the worker or submit its task. An adopted pane, a dry run naming `--pane`, or no model leaves model and effort as
  placeholders. Inline tasks omit `--task-file` and never appear in output.

The safe set is nonempty words containing only letters, digits, `_ . / : = @ + - , ~`, backslash and space, without
a leading tilde, adjacent backslashes or a trailing backslash. Spaces, backslashes, `@`, commas, internal tildes,
`--` and dash arguments containing a dot or colon are double-quoted. If the first word would need quotes or contains
`=`, `command` is null. History (`ran`, `would_run`) is display only, with prompt lengths in place of prompt
text; only follow-up steps go in `next`.

## Trace context

routr gives headless workers, terminal workers, and workers in a pane it makes (a split or a new worktree), the OpenTelemetry context
carriers (`TRACEPARENT`, `TRACESTATE`, `BAGGAGE`) from its environment. With export off they pass unchanged. With
export on, a sampled launch passes its launch span as the parent; an invalid inherited parent starts a new trace
and drops inherited tracestate. Existing panes keep their own environment; launch says it passed none. Every pane
routr opens sets all three names, empty for a carrier it does not pass, excluding herdr's stale server context.

On `dispatch`, `subagent` and `launch`, pass `--lead-session <your session id>` when routr cannot read your id from
the harness environment and you know it. Never invent an id. This joins the lead to its launches in the person's
OpenTelemetry receiver as each command span's `gen_ai.conversation.id`; a worker's own conversation id goes only on
the `invoke_agent` span for what it was handed. Inline advice consumes the flag and
next word only when that word is a valid id; otherwise they remain in the brief with a flag-like note. Launch and
file-based advice ignore malformed values with a fixed warning. A dry-run launch may queue its planned span while
export is on, but creates no index entry.
Never turn on OpenTelemetry export for the user unasked. The
[published schema](https://github.com/sirkirby/routr/blob/main/docs/opentelemetry.md#signals) describes what is sent.
