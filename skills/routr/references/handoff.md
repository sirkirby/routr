# routr: what every answer holds, and trace context

Read this when a command's answer or its `next` is unclear, or when you pass a session id.

## Handoff contracts

`dispatch` and `subagent` require a nonempty brief: inline, stdin, or `--task-file <path>`. File input replaces stdin, and
is refused beside an inline brief; an unreadable file or a flag without a usable value is refused. Unknown flag-led input without a stdin
brief returns `ok: false`, without a reading, and points to a quoted brief or the file form in `next`. Neither
command prints the brief.
`launch` requires `--harness` (or `--subscription`, which names the account yourself) and `--name`, a model for a real start, and matching `--advice` whenever it sends a task.
Advice files accept UTF-8 (with or without BOM) and UTF-16LE (with or without BOM), including PowerShell 5.1 output.
A pane worker started without a task needs no advice (only a pane can start without one). Use the launch id and ledger from the template when
you record your check. Use the full form in `recording.md` when there is no launch row. Keep the dispatch advice
and task for that case.

The commands a lead reads (`subagent`, `dispatch`, `check`, `launch`, `record`, `cleanup`, `wait`, `send`, `workers`,
`stop`, `usage`) return
`ok`, `headline`, `unavailable`, `warnings` and `next` first. Launch puts its harness command
in `start` (`executable`, `argv`, `env`), and history in `ran` or dry-run `would_run`. Record returns the advice `id`
and the row’s `run_id`. Launch also gives that run id when its ledger append succeeds.

Watch for `unread` on any command answer in your project. It counts mail for your session.
Run `routr inbox` and read each message. An absent count can also mean the mailbox was unavailable.

A supplied `--headroom` reading affects only `dispatch` and `usage`.

Follow every result’s `next` array. A command `next` names is written for the default settings file: after a run
given `--config <path>`, add the same flag to a `setup`, `doctor`, `usage`, `subagent`, `dispatch`, `check`,
`record`, `board`, `top`, `share`, `assess`, `key set`, `update` or `telemetry` it names. `launch`, `cleanup`, `wait`, `send`, `workers`, `stop` and `watch` take no
`--config`, and refuse it. Each entry is one of:

- `kind: "run"`: `why`, exact `argv`, and `command`, a line for bash, PowerShell 5.1/7 and cmd. If any word falls
  outside the safe set, `command` is null: execute `argv` directly. `stdout_to`, when present, names the file to save
  stdout to; it is never a redirection token in `argv`.
  A Git step can start with `env -u` to clear variables that select the repository, worktree, index or object store.
  If `env` is unavailable, run the Git command in a shell with the variables named by `-u` unset.
- `kind: "do"`: `why`, and optionally a `template` with placeholders for the lead to fill. It is an instruction,
  never a runnable command. Unsafe values become named placeholders instead of expanding shell text. Launch’s record
  template requires matching task advice, also in dry runs. A real launch includes it only after an attempt to start
  the worker or submit its task. The full template uses model and effort placeholders when the worker choice is
  unknown. Inline tasks omit `--task-file` and never appear in output.

The safe set is nonempty words containing only letters, digits, `_ . / : = @ + - , ~`, backslash and space, without
a leading tilde, adjacent backslashes or a trailing backslash. Spaces, backslashes, `@`, commas, internal tildes,
`--` and dash arguments containing a dot or colon are double-quoted. If the first word would need quotes or contains
`=`, `command` is null. History (`ran`, `would_run`) is display only, with prompt lengths in place of prompt
text; only follow-up steps go in `next`.

## Worker marker

routr sets `ROUTR_WORKER=1`, with the worker's name in `ROUTR_WORKER_NAME` and its record id in
`ROUTR_WORKER_RUN`, on headless and terminal workers and on new pane shells. Launch also gives team workers their lead's project in
`ROUTR_TEAM_PROJECT`. Existing panes keep their environment. Descendants can inherit these variables, including a worker's own subagents and later commands in a
reused shell: they reach that worker's team mail as it does. Never use the marker to identify a lead.

## Trace context

routr gives headless workers, terminal workers, and workers in a pane it makes (a split or a new worktree), the OpenTelemetry context
carriers (`TRACEPARENT`, `TRACESTATE`, `BAGGAGE`) from its environment. With export off they pass unchanged, but
for two `BAGGAGE` members launch sets: `gen_ai.conversation.id`, your session id when routr knows it, and
`gen_ai.agent.name`, the worker's name; they replace any you inherited, and other members are kept. When routr
does not know your session, an inherited `gen_ai.conversation.id` passes as it was, so it may name another session.
When they would not fit beside what you inherited, it passes as it was. A carrier outside routr's limits is not
passed (for `BAGGAGE`, what routr sets goes alone). A warning says each. With
export on, a sampled launch passes its launch span as the parent; an invalid inherited parent starts a new trace
and drops inherited tracestate. Existing panes keep their own environment; launch says it passed none. Every pane
routr opens sets all three names, empty for a carrier it does not pass, excluding herdr's stale server context.

On `dispatch`, `subagent` and `launch`, pass `--lead-session <your session id>` when routr cannot read your id from
the harness environment and you know it. Never invent an id. This joins the lead to its launches in the person's
OpenTelemetry receiver as each command span's `gen_ai.conversation.id`, and names you in each worker's `BAGGAGE`;
a worker's own conversation id goes only on the `invoke_agent` span for what it was handed. Inline advice consumes the flag and
next word only when that word is a valid id; otherwise they remain in the brief with a flag-like note. Launch and
file-based advice ignore malformed values with a fixed warning. A dry-run launch may queue its planned span while
export is on, but creates no index entry.
Never turn on OpenTelemetry export for the user unasked. Export uses fixed fields and leaves prompts and
reports out. For a user who asks to inspect the exported fields, give them the
[published schema](https://github.com/sirkirby/routr/blob/main/docs/opentelemetry.md#signals).
