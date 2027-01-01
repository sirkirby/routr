# Output contracts

What each routr command an orchestrator reads takes, and what it prints. This page specifies the command output.
The field maps near its end record the change to these fields from the output before them; there, "today" means that
earlier output.

Commands covered: `subagent`, `dispatch`, `check`, `launch` (dry run, in herdr, in a herdr-core terminal, and headless), `record`, `cleanup` (each mode),
`wait`, `send`, `workers`, `stop`, `board`, `top`, `dash`, a lead's `team`, `inbox` and `message` for both roles, a team worker's `ask`, and
`usage` (no name, `--level`, and each named reader: `claude`, `codex`, `agy`, `grok`, `kiro`). Setup, doctor and key output for decision models is covered below; maintenance inputs are listed separately below.
The command table that drives help text marks these same commands; a test holds the two lists equal and runs every
covered command's whole output through the field-map and no-private-text checks.

## What every answer says

Each command under "Commands covered" fits its job (a reading, a worker, a verdict on a report, a ledger row, a removal), and each answers the
same five things in the same fields, first in the object. (`top` prints text for a person, and the commands not
listed there, `setup`, `doctor` and `key` included, have answers of their own.)

| field | type | always | meaning |
|---|---|---|---|
| `ok` | boolean | yes | Whether the command produced what it is for, so the next step can go ahead as designed. Defined per command below. It never means routr accepts work, and never means nothing was missing: `unavailable` says that. |
| `headline` | string | yes | What happened, in one plain line starting `routr: `. The line to read first and to show the user. Never the brief, never a pane's screen. |
| `unavailable` | list | yes | What routr could not read, and why (`[]` when nothing was missing). Each entry has `part`, a fixed `code`, and `why`, a fixed sentence with the recovery action; parts add their own identifying fields (below). Text from outside routr never supplies a `why`. |
| `warnings` | list of strings | yes | What the lead should know about this call: an input routr ignored or read differently, a setting it could not use, a check it skipped, something it left behind. Stated as facts; what to do about one is a `next` step. Never a repeat of an `unavailable` entry or of `headline`. |
| `next` | list | yes | What comes next: `{ kind: "run", why, argv, command, stdout_to? }` or `{ kind: "do", why, template? }`, as today. Every step routr asks the lead to take in this run, because of this answer, is a `next` entry. Other fields explain; where they name a remedy, it is what fixes the entry they sit in, not a request to act now (see "Explanation or instruction", below). |
| `unread` | positive integer | when mail is waiting | The existing lead's unread mail in the current folder's Git project. Adds a `routr inbox` run step to `next` except on `inbox` itself. |
| `error` | string | only on an error | Present exactly when the command stopped on an error: it refused its input (a required input missing or unusable), or something failed that the command does not report as one of its outcomes. `ok` is then false. An `ok: false` without `error` is an outcome routr reached on purpose (a worker that needs input, a refused removal, a report it could not read), described by `headline` and the command's own fields. |

In a `next` step of kind `run`, `command` is a line for bash, PowerShell 5.1/7 and cmd, or null when the
words cannot be quoted safely. In that case execute `argv` directly.
A Git step can start with `env -u` to clear variables that select the repository, worktree, index or object store.
If `env` is unavailable, run the Git command in a shell with the variables named by `-u` unset.

The `unread` rule applies to every command's JSON answer, including refusals and maintenance commands.
The count is taken at printing, after the command's own actions. It is absent for worker shells,
unknown sessions, nonmembers, an empty inbox or an unavailable store. It changes no receipts or membership.
Text screens, help and harness protocol streams keep their own formats.

`launch`, `cleanup`, `wait`, `send` and `stop`, and a team worker's `ask`, `inbox` and `message`, also return `state`, one word
for the outcome, from a fixed list per command.

A routr command that a `warnings` line, a `why` or a `next` entry names is written for the settings file routr reads by
default. After a run given `--config <path>`, add the same flag to a `setup`, `doctor`, `usage`, `subagent`,
`dispatch`, `check`, `record`, `board`, `top`, `share`, `assess`, `key set`, `update` or `telemetry` it names.
Otherwise the command uses the default file. The global `--headroom <subscription>=<share>` is repeatable.
Only `dispatch` and `usage` use the reading. `subagent`, `check`, `record`, `board`, `top`, `dash`, `share`,
`assess` and `doctor` accept it and ignore the reading.
`launch`, `cleanup`, `wait`, `send`, `workers`, `stop` and `watch` take no `--config`, and refuse it.

The first `--config` needs a nonblank path. Commands that read it refuse a missing path or a flag in
its place before acting. Use `./` before a filename beginning with a dash. For repair, put `doctor`
first, as in `routr doctor --fix --config <path>`. With `--config <path>` before `doctor`, the command
only inspects the settings. The older `routr setup --fix` form also runs repair.

A line that routr can route to no command, and that holds no `--version`, prints one line on stderr, nothing on
stdout, and exits 2. The line is one of four fixed texts and never repeats what was typed, since that may be a brief
or a key:

- `routr <version> has no command by that name. Run routr --help for its commands.` The version is this routr's: a
  command of a newer routr is one cause.
- `routr <version> was given no command. Run routr --help for its commands.` when no word is left once the global
  flags are taken.
- `routr: that is not how <command> is run. Run routr <command> --help for its usage.` when the word is a routr
  command in a place or form it does not run in.
- `routr: help comes first in a line. Run routr --help, or routr help <command>.` when the word is `help`, `--help`
  or `-h`.

One refusal comes before any of this: with `ROUTR_HOME` set to anything but a full path, every command prints "routr:
ROUTR_HOME is set and is not a full path to a folder, so routr did nothing: set it to a full path with no `..` in it
(on Windows, one that starts at a drive or a share), or unset it" on stderr, prints nothing on stdout and exits 2,
having read and written nothing. An empty value is an unset one. `--help` still prints; `routr statusline`, the
detached OpenTelemetry sender and the two forms a harness runs itself (`routr team <harness>-hook` and
`routr team <harness>-mcp`) exit 0 having read, printed and written nothing, since a harness reads a hook's exit
of 2 as a refusal of your prompt; and a terminal worker's own program (`workers --run`) runs, as it uses none of
routr's folders. What the setting does is in docs/guarantees.md.

Names that mean one thing everywhere:

- `why`: the reason for the entry it sits in (a `next` step, an `unavailable` entry, an excluded subscription, a
  worktree cleanup cannot remove, a launch that needs input). Never a field of its own at the top level.
- `note`: an explanation that travels with a number or a setting, for the lead to weigh: why capacity is
  unknown, what a harness showed beside it, how the ranking treats the user's settings, what routr knows about a
  harness's startup question. A note is not a warning: nothing is wrong with the call.
- `notes`: in `subagent` and `dispatch` only, the advice's own reasoning (the user's preferences, a risk warning, how a
  torn level was settled, a brief to fix). Part of the advice, not about the call.
- `screen`: what a pane showed when routr stopped, or the fixed sentence saying it is withheld because the task was
  sent, as it always is for a worker in a herdr-core terminal, which has its task from the start. The only place a pane's
  text reaches output.
- `subscription`: a subscription's name, wherever one is named (`unavailable` entries, ranked and excluded rows, a
  named usage reading).
- `ran` and `would_run`: display lines of the herdr and git commands a command ran, and the harness command a headless
  launch prepared (shown once the worker's folder is known, even when a later step stopped the start), or in a dry run
  would run. Display
  only (prompt text replaced by its length); never something to execute. Runnable lines are only ever in `next`.

`unavailable` parts and their extra fields:

| `part` | extra fields | from |
|---|---|---|
| `decision model` | `provider`, `model` (attempted), `status` (a provider error's HTTP status) | `subagent`, `dispatch`, `check`; `launch` copies the saved advice's entries |
| `usage` | `subscription` (null for routr's own ranking failure), `source`, `reading` (`unknown` or `kept`), `reading_source` and `age_sec` for a kept reading | `dispatch`, `usage` |
| `brief`, `report` | none | `check` |
| `model list` | `subscription` | `launch` (a harness whose model list routr checks could not be read) |
| `team` | none | `launch` (the worker could not be added to its lead's team, or taken out of it); `wait` (the team's mail could not be read on the wait's last look, so a worker's question may not have been said) |
| `pane`, `worktree`, `terminal` | `pane` or `path` | `cleanup` (what runs in a pane, a worktree's git state, or, in herdr-core, whether a terminal runs in a worktree, could not be read) |

`command_shadowed` means a user command named usage replaces the harness's own, so routr will not run it
because that would spend. A print reply with positive `num_turns` is also refused with this code.

Codes are the fixed lists routr already has (the decision-model failure codes, the usage failure codes) plus
`unreadable` for a file, a model list, a pane or a worktree.

`where`, on `dispatch`, `launch`, `wait` and `workers`, and in `doctor`'s report: where the lead runs, by the rule
launch picks a worker's backend with, so a lead does not test its own environment. `{ execution, lead, workers, wait,
send }`: `execution` is `pane` (inside herdr), `terminal` (a herdr-core terminal) or `headless`; `lead` and `workers`
say that in words; `wait` and `send` are the two command templates that follow a worker, the same in all three.

## Maintenance inputs

Use `routr --version` for the version and `routr <command> --help` or `-h` for syntax. Where a command
requires a word such as `install` or `set`, put it immediately after the command name.

| Command | Inputs |
|---|---|
| `skill install` | `--dry-run` previews destinations. |
| `key set [typesafe\|cloudflare\|openai\|otel-headers]` | `--config <path>` selects the decision list. `--no-verify` skips the provider test. Headers always skip it. |
| `update` | `--config <path>` selects settings. `--check` checks only. `--force` installs the channel's newest release even if already current or newer. |
| `telemetry [status\|on\|off\|send]` | `--config <path>` selects the settings to read or change. Only `send` uses `--all`, which includes rows from before opt-in. |
| `share` | `--config <path>`, `--ledger <path>` and `--out <file>` select settings, source and destination for a local preview. |
| `assess` | `--config <path>` and `--ledger <path>` select settings and recorded outcomes. |
| `doctor` | `--config <path>`, `--verbose`, `--json` and `--fix` select settings, detail, JSON output and repair. |
| `uninstall` | `--dry-run` previews removal. `--purge` includes settings, keys and ledger. `--yes` skips confirmation. `--json` selects JSON output. |
| `feedback "<text>"` | Sends the supplied note. |
| `statusline` | No switches. |

`setup` takes `--config <path>`, `--yes` for defaults without questions, `--force` to rewrite settings,
`--show` to inspect them, and `--json` for JSON output. `--channel stable|beta` chooses the update channel.
`--no-statusline` is accepted for compatibility and does nothing. Use `--enable <subscription>` or
`--disable <subscription>` to change availability. Give `<subscription>=<value>` to `--model`, `--effort`,
`--use`, `--share`, `--hardest` or `--reserve`. The settings below cover `--account`, `--remove-account`,
`--basic`, `--standard`, `--strong`, `--decision`, `--otel-endpoint` and `--otel-off`.

## Ordered decision models

`decision` in settings is an ordered list of `{ provider, model }`. A single object in an existing user file reads
as a list of one. Each entry must name a known provider and a measured model that runs on this machine (`model:
null` uses that provider's default). Bad entries and duplicate resolved provider/model pairs are dropped, keeping the first occurrence.
Each warning names the dropped entry, the reason and a concrete setup command preserving the surviving entries
(or the default when none survives). A non-object entry says it must be an object and shows the required shape. An empty or all-bad list uses the default, TypeSafe's Jev. `ROUTR_DECISION_MODEL`
replaces the whole list with one model for that call, retaining the model gate's unmeasured-model override.

`dispatch`, `subagent` and `check` share the same traversal. Hosted entries retain their order; local Ollama entries
come after every hosted entry, whatever their position in settings, because a local model may need to load. One
overall deadline bounds the decision: 10 seconds for hosted-only lists, 30 seconds when a local model is included.
Each hosted attempt, including retries, gets at most 8 seconds of the remaining deadline. Entries with no time left
are reported as `timeout` without a request. The first answer supplies the reading and its own measured profile
(`sure_at` and torn record); the list never combines readings.

Failures that move on: `timeout`, `unreachable`, `provider_error`, `no_key`, `model_unsupported`, `declined` (the model refused a question), and the existing
`daily_allowance` and `model_missing` cases. `key_refused` and `invalid_response` stop: the person must fix a refused
key, and an unreadable reply is not a reason to ask someone else. `secrets_unreadable` and `internal_error` also stop.
When none answers, advice uses `fallback_level` as before; check asks the lead to judge the report.

Each failed entry produces one `decision model` entry in `unavailable`, in attempted order, naming its provider,
model, code, fixed recovery sentence and, for `provider_error`, HTTP status. Provider text never supplies a sentence.
A later successful reading has these earlier failures beside it. Its headline names the answering model and provider
(`reading by <model> on <provider label>`); it is ordinary advice, with `decision_model` and `provider` naming that
answer. Launch copies all saved decision failures, rebuilding their sentences. Launch and record use one fallback
check: an explicit older `fallback: true`, or decision failures without an answering `decision_model` (or older
`jev_model`). Thus a backup reading records its answering identity and `advised.fallback: false` in the ledger.
When no model answers, `provider` and the headline both identify the last failed entry; the full ordered failure
list remains in `unavailable`. Unavailable diagnostics stay in the command answer.
Dispatch asks the lead to tell the user when a backup answered and why the first choice could not answer. Its
request to judge missing readings applies only to true fallback or unavailable usage, not to a backup reading.

### Setup, doctor and key output

- `setup --decision <provider>[:<model>],...` accepts an ordered comma-separated list, for example
  `typesafe,cloudflare:clef-flash`. The guided screen chooses a first model and an optional backup, each
  starting from the saved list in its order, less any entry routr cannot use (a longer saved list keeps its further
  entries when its first two are kept), and explains that local models run last. The command writes a list, reports the change in `did`, preserves a backup of an
  existing settings file and says which keys or local models still need attention in `skipped`. Duplicate flag
  entries are dropped with their warnings in `skipped`. An equivalent list (including an older single-object
  setting or an omitted default) changes nothing and creates no backup when all entries are valid. A file with
  dropped entries is repaired even when the effective list is unchanged; setup says it repaired the file and names
  the effective list it kept. A change of list that takes dropped entries out with it says how many. Comparisons use the shared settings check, so ignored entries never become the old
  model in a change message. A first run reports the file it wrote; only a real change to an existing effective
  list is described as a changed decision list.
- `doctor`'s text is short: this routr and any newer release, one line of the subscriptions ready for work (signed
  in, in the settings and not turned off) and the decision models that answer, then the steps to take, each with
  its reason. A problem a step names is not said again; a `!!` line stays for one no step names (a harness outside
  the settings that is installed off PATH, a failed export), as do the settings file's notes. The last line counts
  the checks left out. `--verbose` prints every check instead, one line each, marked `ok`, `--` or `!!`; what
  follows about a line of the text is about that listing. `--json` is the same with either.
- `next_steps` gives a decision-list failure once for entries that share it, and then names those entries.
- `doctor` tests every entry independently in effective order, even after a ready entry or a refused key. Text has
  one decision-model line per entry. JSON has `decision`, a list replacing the former single `key` object: each
  entry carries `provider`, `label`, `asked`, `measured`, `local`, `where`, optional `unversioned`, `found`, `works`;
  on success `model`, `ms`, `note`; on failure `code`, `error` (fixed wording). `next_steps` includes each repair.
- `doctor` JSON has `where` ("What every answer says"): where the command runs, as a lead's answers say it. Text has
  the line `you are in <lead>: <workers>`, left out in a herdr-core terminal with no `hc` on PATH, where the next line
  says what is missing.
- `doctor` JSON has `core`: `path`, where `hc` was found on PATH or null; `off_path`, where it was found in a usual
  install folder when it is not on PATH, else null (as a harness's `off_path`); and `inside_terminal`, true when
  `HC_TERMINAL_ID` is set and `HERDR_ENV` is not. None says the Herdr app is running. With `inside_terminal` true
  and `path` null, a launch starts no worker (it does not run headless): `next_steps` gains a step that says so,
  naming the folder to add to PATH when `off_path` has one, and leaves out the step that offers herdr or the Herdr
  app, which is given elsewhere when neither `herdr` nor `hc` is on PATH. Herdr's skill is asked for
  when herdr is installed and either the lead is in a herdr session or `hc` was not found.
- On Unix, `doctor` and setup look for executable files. A directory or a file without execute
  permission is skipped even if its name matches a command earlier on PATH.
- `doctor --json` pairs `harnesses` (including `installed` and, when installed, `signed_in`) with
  [`wiring`](#local-team-settings) by harness name. Doctor only inspects. Each row adds `skill` for the two
  skills and their placements (`current`, `missing`, `outdated`, `conflict` or `kept`), and where verified,
  `hooks` (`current`, `missing` or `outdated`) and `mcp` (`present` or `missing`). An absent result is
  unverified. A recorded hook group routr no longer ships makes the hooks `outdated`.
  A missing command gets no registration checks. A source doctor can compare entries
  with the executable in their receipt. It checks for missing skills and files but skips comparing
  installed guides with development copies. A binary marks a differing complete copy in `skill`
  with `outdated: true` even at the same version. `kept` means a harness has its own skill folder
  that routr leaves alone. A conflict at the shared location still needs attention.
  Each real copy, including one in an extra account, gets the same checks. When a copy contains
  personal files, `skill` lists its path, missing files and extras. The wiring row reports `conflict`.
  Follow the manual step in `next_steps` before trying to refresh that copy.
  One `routr doctor --fix` step covers all the skills and registrations it can repair. Use the installed binary for repair.
  `needs_you` covers a repair as well as a manual step. Read `why`, `next` and `next_steps`.
  For Codex hooks that need review, the row's `hooks_waiting` lists the event names and the text step names
  them on one line, including in the short answer. If wiring also needs repair, the hook names stay with
  the review step.
- `team_store` describes this checkout's project snapshot. `readable` means it passed the team's read checks,
  `empty` means no snapshot yet, `outside_git` means no project and `unavailable` means the checkout
  or private store could not be read. A folder problem adds `team_store_issue` and the same explanation
  to `next_steps` that a team command gives, even before the first snapshot. Doctor creates no team and returns no correspondence.
- `doctor` reads Grok Build's usage in the call through its CLI.
- `doctor` JSON's `sign_in`, on a harness and on an extra account, is the sentence saying why it gets no work. On
  a harness that is installed it is how to sign in. On one whose command is not on PATH (`installed: false`) it
  says that the command was not found, or where it is installed off PATH (`off_path`): read `installed` to tell
  the two apart. For Grok Build, when `cursor-agent` is on the machine and `grok` is nowhere, the entry also has
  `before: "cursor-agent"` and the sentence adds what the person can do. `setup` refuses a flag for such a harness
  with the same sentence, and its guided screen lists Grok Build with it. `next_steps`, in `doctor` and in `setup`,
  has a step for a harness that is in the settings, turned on, and not on PATH.
- `doctor` JSON has `accounts` when the config has an extra account, on or off: by name,
  `harness`, `signed_in`, `sign_in` when not (naming its folder when it is signed out), `usage` and `usage_stale`,
  each checked afresh with its folder. One whose harness is not on this machine is there too, never asked: `harness`,
  `signed_in: false` and its harness's `sign_in` (the command was not found, or is installed off PATH). It gets no work, and setup can still
  take it out.
- `setup --account <harness>-<name>=<folder>` adds an extra account under its harness's entry, written as its folder.
  Refused, with nothing written, when the harness has no folder setting routr knows, the folder is not a full path or
  under `~/`, the harness is not installed, another account lists that folder, or that folder is not signed in (the
  error names the command to run; a flag run never signs in), and when a new name is not a-z, 0-9, `-` and `_` (one already in
  the file under another name still works). Every `setup` run but `--show` and `--force` is also refused while the settings file,
  its `subscriptions` or a harness's entry there is written as anything but an object. For a file that is not valid JSON or holds no
  settings object, the error says `--force` keeps nothing from it before it names that command. `setup --remove-account <harness>-<name>` takes one out:
  its entry goes, and its folder, its sign-in and routr's skills linked there stay; a name that is not an account in
  the config is refused. The guided screen adds and removes one too, and alone may run the harness's sign-in for an
  account being added, on the person's yes.
  `--model`, `--effort`, `--basic`, `--standard`, `--strong`, `--hardest`, `--reserve`, `--use`, `--share`, `--enable` and `--disable` take an extra
  account's name: the setting is written on the account, which is then `{ folder, ...settings }`; a name the config
  does not have is refused with the `--account` command that adds it.
- `setup --basic`, `--standard` and `--strong` each take repeatable `<subscription>=<model>[=<effort>]` values.
  They use the `--model` and `--effort` checks, including the refusal for an effort beside
  a model id that already carries one. `<subscription>=off` removes that level, and asks nothing of the harness: it
  works for a subscription in the settings whose harness is signed out or gone. An entry the account already reads changes nothing, so an extra
  account's table is its own once it differs from its harness's. A level above `hardest_work` is kept and never
  shown, since no row is ranked there. `setup --show` returns each
  subscription's effective `by_level` as a table of `{ model, effort? }` entries or `null`. An extra account inherits
  the entire table when it omits `by_level`, or can state its own table or `null`. `--show` refuses change flags.
  From a file edited by hand, an entry with no model, and an effort beside a model that carries its own (on a
  harness that takes no separate effort, or after a model id that ends in one), are left out with a config note.
- `doctor` adds a `config.problems` entry for each saved per-level model missing from a closed live model list,
  using the same check as for `default_model`. An inherited table's entries are checked on the harness's entry.
- A usage row of a harness's own entry that is, in this environment, the login of one of its extra accounts has
  `sameAs`, that account's name, and no reading: `subscriptions.excluded` names it with why.
  `next_steps` gives each one turned on and signed out its own step. A harness signed out on its own lists its `models` through its
  first extra account signed in, in config order, and `setup` then takes its settings.
- `key set <provider>` keeps the existing owner-only key storage and test output (`ok`, `provider`, `file`, `works`,
  `model`, `ms`, `error` as applicable). For a provider outside the configured list, `note` names that fact and the
  `routr setup --decision ...` command that appends it while retaining existing choices. It changes no settings.
  This rule applies to every provider, including Ollama; a provider already listed gets no setup command.
  With no provider it uses the first configured entry that needs a key, skipping local models. A local-only list
  reports that it needs no key. Its test asks only the named provider, independent of overrides.

### OpenTelemetry setup, headers and status

Status counts waiting files across all three signal queues: traces, logs and metrics. Log and gauge fields are
published in [OpenTelemetry's signal schema](opentelemetry.md#signals); command output fields are unchanged.

`setup --otel-endpoint <url>` writes `otel: { endpoint, consent }` and starts the detached sender. It accepts HTTPS,
or HTTP on loopback, without userinfo, query or fragment. It normalises trailing slashes, keeps a path prefix and
appends `/v1/traces`, `/v1/logs` or `/v1/metrics` per signal. Every setting of the endpoint creates fresh consent,
even for the same URL. `setup --otel-off` removes the entire setting and starts the sender to discard old batches.
The flags are mutually exclusive. Neither flag deletes queue files. `--show` refuses either change flag beside it.
`--yes` alone never enables export. The guided question asks the person and defaults to skipping it. Setup publishes
the config atomically. An ordinary setup run repairs missing queue folders when consent is valid; `--show` only reads.

`key set otel-headers` takes one hidden or piped OTLP headers list: comma-separated `name=value` pairs split at the
first equals sign, with spaces and tabs around parts trimmed and percent escapes decoded once. Names must be HTTP
header tokens, and decoded values visible ASCII, spaces or tabs. Duplicate names are compared without case.
Malformed escapes, control characters and reserved names (`content-type`, `content-length`, `host`,
`transfer-encoding`, `connection`, `accept-encoding`, `content-encoding`, `te`, `upgrade`, `expect`, `trailer`,
`keep-alive`) are refused without printing their values.
It stores a lossless, percent-encoded `ROUTR_OTEL_HEADERS` in the owner-only secrets file, without a test call or an
environment override. Its success result is `{ ok: true, key: "otel-headers", file, headers: "set" }`; its failure
result is `{ ok: false, key: "otel-headers", error }` with fixed wording and no rejected value. It changes no config.

`doctor` and `setup --show` both return `otel` from the same read-only status builder:

| Field | Meaning |
|---|---|
| `on`, `why_off` | Whether this process may export; a fixed off reason, or null when on |
| `endpoint_origin` | The URL origin only, without its path; null when no valid endpoint is active |
| `headers` | `"set"`, `"not set"` or `"invalid"`; never names or values |
| `can_queue`, `queue_error` | Whether this process can queue; a fixed repair sentence for enabled but missing/unreadable folders or an uninstall, otherwise null |
| `last_export` | null, or `{ at, ok, sent, refused, error }`: ISO time, success, accepted batches, refused batches, fixed failure code or null |
| `queued_files` | Waiting trace/log batches and metric observation files, excluding atomic temporary files and in-flight claims |
| `oldest_age_sec` | Age of the oldest waiting batch by file time, clamped at zero; null when empty |
| `dropped_total` | Lifetime lost batches and explicitly rejected records |
| `dropped_by_code` | Lifetime counts by fixed code; also includes `partial_warning` and `response_unreadable` diagnostics, which do not increase `dropped_total` |

`routr doctor --verbose` prints these values in text, all but `can_queue`; the short text has a queue problem, as a step, and a failed last export. Status reads create no files and start no sender. `DO_NOT_TRACK` and CI
do not disable this export; `OTEL_SDK_DISABLED=true` (any case), `ROUTR_OTEL=0`, or no valid endpoint/consent do.
Missing queue folders produce a doctor repair step naming `routr setup`. Invalid saved headers are detected before
claiming a batch: it stays queued, `last_export` has `{ ok: false, sent: 0, refused: 0, error: "headers_invalid" }`,
and the sender stops. Partial success counts as one sent batch and zero refused batches; rejected records are
counted in `dropped_by_code.rejected`, separately from the batch counts in `last_export`.
Uninstall adds `otel_sender_running: true` and a fixed `note` when a sender is running; Windows keeps its binary
until the sender exits and returns its path in `kept_binary`. That same keep decision controls its message: removal
is waiting, rather than complete. `kept_files` continues to mean user files in routr's skill folders. A dry run puts
that binary in `would_keep`, using the same rule. Delivery and the resource are described in [OpenTelemetry](opentelemetry.md).

## Text from outside routr

AGENTS.md lets outside text reach output only where a command's contract names it. This contract names one place for
free text: `screen`, what a pane showed, and only before the task was sent (after that it may show the brief, and
`screen` is the fixed withheld sentence, as today). Everything else a herdr or git call returns is classified where
routr starts the process: what leaves that point is routr's own words, and the structured herdr values below, each
checked against a fixed shape.

A headless worker's harness stream is read only by its holder. What reaches output from it is routr's own reading of it: a session id
(checked against the harness's id shape, else null), a tool name from a fixed list (else `mcp` or `other`) as
`last_tool`, turn numbers and their outcomes, the time since the last event, a count of background commands (`tasks`),
and report paths. No free text: the report text stays in its file, and the harness's stderr is not read.

Structured herdr values. Launch reports herdr's reading of an agent (`needs_input.herdr`) and builds `needs_input.why`
from it; today it copies herdr's values as they come and interpolates them. Each is checked at the boundary, before any
`why`, `headline`, step `detail` or `herdr` field is built, and a value outside its shape is never printed:

| value | from herdr | accepted shape | outside the shape |
|---|---|---|---|
| agent state (`herdr.state`, `herdr.explained`, and the state named in `why`) | `agent get`'s status, `agent explain`'s state, a prompt's outcome | one of the lifecycle states routr handles: `idle`, `working`, `blocked`, `done` | `unknown`, said as "a state routr does not know"; treated as not ready, as an unreported state is today |
| matched rule (`herdr.rule`) | `agent explain`'s matched rule id | lowercase letters, digits and `_`, starting with a letter, at most 64 characters (`trust_directory`, `live_blocked_form`, `osc_title_idle`) | left out, as when herdr matched none |
| rules version (`herdr.rules`) | `agent explain`'s manifest version | a dotted date and serial, `YYYY.MM.DD.N` (`2026.10.01.1`) | left out |
| agent kind (in `why`: "the pane runs …") | `agent get`'s agent | one of routr's harness kinds; herdr's `grok` and `cursor` are both routr's `grok` (Grok Build) | "another agent" |
| agent folder (in `why`: "works in …") | `agent get`'s working folder | an absolute path of at most 512 characters with no control characters | "a folder herdr does not report", as today when none is given |
| readiness | `agent get`'s interactive-ready flag | `true`, `false` or absent | absent |
| terminal id (a pane worker's identity; never printed) | `pane get`, `pane list` and `agent get`'s `terminal_id` | a letter or digit, then letters, digits, `:`, `_` or `-`, at most 128 characters | absent: launch writes no record, and a worker is not matched |
| state number (a pane worker's turn count; never printed) | `agent get`'s `state_change_seq` | a whole number from 0 | absent: only turns routr handed over are counted |

Pane, workspace and worktree ids and the worktree path herdr creates are routr's values once checked (launch already
checks they are strings; cleanup checks the pane list's shape), and are printed as identifiers.

Before these contracts, two commands broke this; a review proved it by planting a marker in each. Cleanup printed
git’s first line of stderr ("git did not remove <path>: <git's own reason>", and the same for a branch git kept), and launch printed herdr’s
error message (and, for a failed start, herdr's whole JSON answer) in a step's `detail`, which this map would also have
put in `error` and `headline`. Cleanup also named the processes herdr says run in a pane.

The rule, as #82 made it for the decision-model providers:

- The process boundary (the one place routr starts herdr and git) returns a result or a classified failure: a fixed
  `code` and a fixed `why`, naming the call by routr's own words for it (`herdr worktree create`, `git worktree
  remove`), never by the process's message. Codes: `herdr_unreachable` (herdr not found, no answer, timed out),
  `herdr_refused` (herdr answered with an error), `herdr_invalid_response` (an answer without what routr asked for),
  `git_unreachable`, `git_refused` (a nonzero exit), `git_invalid_response`. herdr's own error code may choose among
  routr's codes (as launch already treats `agent_not_running` and `timeout` apart) but is never printed.
- While launch waits for a shell prompt, it retries an unreadable `pane process-info` answer within its deadline.
  The deadline error names unreadable processes when the last process read failed. With less than 50 ms left, the
  wait ends with its deadline error, as it does after a herdr timeout that passed the deadline. Earlier timeouts,
  other unreachable calls and refusals stop immediately. Cleanup refuses an unreadable pane.
- A missing herdr executable retains `herdr_unreachable`, says herdr is not installed or not on PATH, and adds
  an installation/PATH step in `next`. Other unreachable calls say they did not answer.
- `headline`, `warnings`, `steps[].detail`, `error`, `unavailable[].why` and `why` anywhere are built from those
  codes and from values routr already holds (its arguments, pane and workspace ids, paths it was given or created).
- What herdr says runs in a pane is counted, not named: "w1:p3 is running 2 commands besides its shell", with a `next`
  step to read the pane, which shows them to the lead without routr printing them.
- The post-submission redaction stays: once a task may have been sent, no pane read is printed.

## Explanation or instruction

A field other than `next` may explain: what is true (of the brief, a number, a setting, the ranking), why, and what
would change it. When it names a remedy, it is the fix for the entry it sits in, phrased as what fixes it ("turned off
in your settings: routr setup --enable grok", "the local server is not running: start it"), so the lead knows the
cause without being asked to act; the lead does not turn a subscription on or change a setting unasked. An
instruction, something the lead should do now in this run because of this answer (choose, start at, go higher, hold
the work, ask or tell the user, fix the brief, read by hand, review, inspect), is a `next` step, added only in the
situation that calls for it. This keeps one place to follow and lets a note be read without being obeyed.

What moves (the `subscriptions.note` and reading rows apply wherever the ranking appears: `dispatch`, and `usage`
plain, with `--level`, or named):

| today | stays as explanation | becomes a `next` step |
|---|---|---|
| advice note "Fix the brief first: …" | (the fact is in `facts` and the headline) | "Fix the brief: …, then dispatch it again", when a brief fact reads `no` and the work goes to a worker |
| advice note on a torn or unsure level | "routr is between standard and strong (…); strong is the more likely: on 36 real tasks …" | "Start at strong; go higher if a fact calls for it" |
| advice note "routr could not tell from the brief: …. You can: you know the codebase." | "routr could not tell from the brief: …" | "Settle these from the codebase: …" |
| advice note on a user preference | "The user prefers strong for debugging work; routr reads this piece as standard." | "Go with strong unless the work is plainly rote" |
| advice note on high risk | "A mistake here could be costly (85% likely high risk)." | "Do not go below standard, and review the result" |
| `subscriptions.note`, normal | "Your settings put agy first for strong work: the most room of the subscriptions set to first (80% to use); then claude; after those, set to fallback: codex." | "Start from agy, on <model>, the user's own choice for strong work there" (the start of dispatch's account step) |
| `subscriptions.note`, everything at its reserve | "every subscription that takes strong work is at its reserve" | "Hold the work or ask the user: every subscription that takes strong work is at its reserve", first of the capacity steps in `next`, in place of the launch step |
| `subscriptions.note`, an account without room that has a `room_at` (added to either of the above) | "No room now, and room again: claude in 2 h. Ask again then" | none |
| `subscriptions.note`, nothing takes the level | "no eligible subscriptions for strong work", followed by each exclusion’s reason | "Hold the work, or choose a lower level and refresh with routr usage --level, or ask the user" when the level excluded an account; otherwise use an eligible subscription or ask the user. Never offer a level below basic |
| `subscriptions.note`, nothing configured | "no subscriptions are configured: routr setup sets them up" | "Tell the user routr is not set up (routr setup), and ask which subscription to use meanwhile" |
| a ranked row's by-hand instruction | the reason remaining capacity is unknown | run `grok usage --json`, read `usedPercent`, and pass `--headroom grok=<share left>`, with that row's `usage` entry |
| a Claude row's note "… set `billing: \"metered\"` for claude in the config" | reworded as the remedy: "a seat with no quota is set with `billing: \"metered\"`" | (none: the user's setting) |
| `unavailable` `internal_error` why "… Read capacity yourself before choosing an account." | "An internal error stopped routr from ranking usage." | "Read capacity yourself before choosing an account" |
| decision-model `why` ("Try again; if it keeps timing out, check the decision provider") | kept: the recovery action that makes the read work again, as #85 set | (the lead's step is the fallback's "judge the level yourself") |
| launch warnings "Pane w1:p2 was left alive; inspect it …", "Prompt may have been submitted; inspect the pane …", "Could not rename …: address it by its pane" | the fact, alone | "Inspect pane w1:p2 before closing it or retrying", "Address this worker by its pane, w1:p2" |
| launch's harness notes ("… check the model's /effort panel") and "Plan only: choose --model before launching." | "Kiro remembers --effort as the user's default for this model"; "Grok Build lists no effort levels, so routr did not check high for this model"; "This launch passed no effort to the existing pane" | "Check the model's /effort panel in the pane"; "Read the worker's screen once it has started" (Grok Build with an effort and a screen); "Choose --model before launching" |
| record warning "… Omit --task-file only for an inline task, or to revise …; say so in --note." | "The advice was not checked against a task." | "If this task came from a file, revise this row with --run-id and --task-file; otherwise say why in --note" |
| `needs_input.note` (how a harness stops asking at startup) | kept: it says what makes the harness stop asking | (the step is `next`'s answer-then-continue) |

`worker.suggestion` and `level` are the reading's answers, not instructions: `next` turns them into steps.

## Settled questions

**`notes`, `config_notes` and `input_notes` against `warnings`.** `notes` stays: it is the advice's own reasoning,
written for the lead to weigh, and it is the same for the same brief and settings. Its instructions move to `next`
("Explanation or instruction", above). `config_notes` (a setting routr
could not use, a missing config) and `input_notes` (a `--headroom` it ignored, a flag-like word it set aside or kept
in the brief) move into `warnings`: both are about this call, not the work, and they are what `warnings` is for in
every other command. Every command that reads the config now reports its config warnings, not only `subagent` and
`dispatch` (today `usage` and `check` drop them), and `check` gets the input warnings it can produce.

**`rule`.** Removed. Its sentences become `next` steps. `next` is the field the lead is told to follow on every
command; a second field of standing instructions competes with it, and as a fixed paragraph repeated on every call it
reads as boilerplate. The incident it guards against (seen 2026-10-14: an orchestrator read `worth a worker` as leave
to spawn its own subagents) is answered as well by a `next` step in the same answer, so the text stays in the output.
`subagent`'s steps: choose the subagent's model and effort yourself and set each on the spawn where the harness takes
one (until 0.18.2 this step also said "never stronger than yourself and not your own model by default"), and report `ROUTR: <advised> → <chosen> because <reason>` when the level differs; the advice sizes a
subagent of the asker's own harness, and work for another account or an independent review goes out with `dispatch`
and `launch --advice` (until 0.18.2 this step said an orchestrator never runs `subagent` or spawns its own
subagents; a lead may now do both inside a piece it keeps). `dispatch`'s steps: settle the level (refresh with
`routr usage --level <chosen>` if it changed, keeping this advice); start from `subscriptions.advised` and choose model and effort,
quality first; launch with this saved advice on the exact task (a template), telling the user what was unavailable
when `unavailable` is not empty; record from launch's template.

**Launch's `command` and `argv`.** Both are renamed, because `command` and `argv` inside `next` mean a runnable line
and its exact words, and a field meaning the same thing has one name. Launch's `command` (the herdr commands it ran,
prompt shown as its length) becomes `ran`; its dry-run `planned_command` becomes `would_run`; `cleanup`'s `command`
becomes `ran` too. The prompt's length stays in the display line (`<prompt: N chars>`) and in `prompt_chars`. Launch's
top-level `argv` and `env` (the harness command started in the pane, and its environment) move into
`start: { executable, argv, env }`, which says what they are; `executable` is added so the line reads whole.

**Record's `recorded`.** Renamed `id`. It holds the advice's id, which the advice and the ledger row both call `id`
(beside the row's `run_id`), so the answer names it as the row it wrote does. `recorded: null` on a failure is removed:
`ok: false` with `error` already says nothing was recorded.

**Cleanup's `refused` and each worktree's `why`.** `refused` (an object holding only `why`) is removed: `state:
"refused"` says it was refused, and the reason is the `headline` (`routr: kept <path>: 3 uncommitted changes …`). What
to do is in `next`, as today. Each listed worktree's `why` stays: it is the reason for the entry it sits in, which is
what `why` means everywhere. When a refusal comes from something cleanup could not read (what runs in a pane, a
worktree's commit, status or file flags), that read is also an `unavailable` entry; a refusal from what it did read
(a working agent, uncommitted changes) is not.

**Usage's `note`.** Kept, and not a warning. `subscriptions.note` explains the ranking and the user's account policy
(which account comes first and why, who comes after, room unknown, everything at its reserve, nothing
configured); each ranked row's `note` explains its number (what the harness showed beside it, why room is unknown).
Nothing is wrong with the call when they appear, and the lead reads them to choose. Plain `usage`'s top-level `note`
moves to `subscriptions.note`, the same place as in `dispatch`.

**An account that is on and gets no work.** A harness signs a person out on its own after some days, and an account
that is on in the settings and not signed in (or whose harness does not answer its sign-in check) is left out of
the ranking, which goes on to the next one. So that this is said and not only skipped, `dispatch`, `usage` and
`board` add a `warnings` line for each such account (`<name> is set up in routr but gets no work: <why>`, the
sentence `routr doctor` has for it; `<why>` is the sign-in gate's reason: what to run, with an extra account's
folder, or that the harness did not answer its sign-in check), and put before every other step in `next` one for
the lead to tell the user that reason, once in a session; the headline
of `dispatch` and of an unnamed `usage` names the account. A named `usage` of a default account that is the
same sign-in as an extra account here says only that, as before. The
account stays in `subscriptions.excluded` with the same reason. One the user turned off gets no line. Guided setup
opens with a note, "Needs you", holding `routr doctor`'s step for each.

**A reader that stopped working.** When a subscription's last reading is over a day old and its last try failed,
`dispatch` and `usage` add a `warnings` line saying so (its age and the failure's code, and that room is unknown: a harness update may have changed what routr reads) and a `next` step to try `routr usage <name>`
again; in `doctor --json` each signed-in harness so affected carries `usage_stale` (that warning and the command
to try again), and one that is configured and on adds it to `next_steps`. How to read it by hand stays in `next` too. A metered seat (by its harness, or the
user's `billing`) is ranked as unknown capacity, and gets no such line; nor does a reader that never read
anything (already `unknown` in `unavailable`). A fresh `usage <name>` read that works clears it; one that fails again
keeps it. It needs an older reading to have an age: Grok Build and Antigravity, read in the call with nothing standing
in for them, never get the line, and their failed read is a `usage` entry in `unavailable` of every `dispatch` and `usage`
instead (`doctor --verbose` says why on the harness's usage line; `board` and `top` read nothing live).

**Reading usage by hand.** A `next` step gives the harness's command and a `--headroom <name>=<share left>`
template. The fixed failure `code` and `why` are in `unavailable`.

**Kiro's cleanup note.** Moved into `warnings`. "Kiro kept an empty usage session" is something routr left behind and
could not remove, which the lead should know about and may act on; it explains no number, so it is not a `note`.
(Today it reaches the output only when the reading succeeded.)

**`fallback` beside `unavailable`.** Removed from `subagent`, `dispatch` and `check`. In the advice commands it is
exactly "`unavailable` holds a `decision model` entry and no `decision_model` answered"; in `check` it is set when a file could not be read and no
model was asked, so one name has two meanings. Two fields for one fact can disagree, and `candidates.fallback` (an
account use) shares the word. The ledger's `advised.fallback` does not change: `record` fills it from the advice's
`decision model` entry (and from `fallback: true` in advice saved by an older routr, which it reads as it already
reads `jev_model`). `launch` decides it was given fallback advice the same way.

Further decisions this map makes, each for the reason given:

- Excluded subscriptions' `reason` becomes `why`: the reason for that entry, named as everywhere else.
- Launch's `needs_input.screen` and its failure-time `pane_text` become one top-level `screen`: both are what the pane
  showed when launch stopped. `needs_input.pane` is removed (the top-level `pane` is the same pane). `needs_input` is
  present only when `state` is `needs_input`, as the other optional fields are present only when they apply.
- Plain `usage` returns `subscriptions`, the same object `dispatch` returns, so a lead reads both the same way. Ranked
  rows carry `hardest_work` in both (today only `usage` has it), so a row has one shape. `level` is always present
  (`basic` when none was given). The fixed `how` sentence is removed: it is the same on every call, and the ranking page
  says it.
- Launch's "Fallback advice: …" warning is removed: it repeats the `decision model` entry `launch` already puts in
  `unavailable`. The advice commands' "Router unavailable (…)" note is removed from `notes` for the same reason; "judge
  the level yourself" becomes a `next` step.
- `check` refuses (with `error`) when `--brief` or `--report` is not given, as a required input; a given file it cannot
  read stays an `unavailable` entry. `subagent` and `dispatch` refuse an empty brief as JSON and exit 0, like their
  other refusals (today: a line on stderr and exit 2).
- `record` needs a verdict and check. Without a matching launch row it also needs the advice and explicit worker
  choice. The full record template includes effort, using `default` or a placeholder when appropriate.
- `record` and `launch` accept only usable advice (see record): a saved refusal is not advice.
- A launch dry run whose real launch would be refused (no advice, or advice on another text) returns `ok: false` with
  that refusal in `error`, and still plans (`would_run`). Today it returns `ok: true` with the refusal in `warnings`,
  which tells a lead the launch is good to go.
- A harness model list that launch could not read (today a warning) is an `unavailable` entry: a read routr could not
  make.
- Usage's ranking failing outright reports a fixed `internal_error` entry in `unavailable`, as `dispatch` does; today
  it prints the exception's text as `error`.
- Launch's `--trust` is accepted and ignored with a warning, kept for older launch lines. The guides and binary ship
  together, so this map drops it: it becomes an unknown option.

## subagent and dispatch

A reading of a brief. `subagent` sizes a subagent a worker, a lead or any agent is about to spawn in its own harness; `dispatch`
does the same for a worker `launch` starts (in a pane, or headless outside herdr) and adds the subscriptions in the order the user's settings give them, with
usage. The saved `dispatch` answer is the advice
file `launch --advice` and `record --advice` take.

Inputs:

- Required: a nonempty brief, exactly one of an inline brief, stdin, or `--task-file <path>`. Refused (with `error`)
  when missing, empty, unreadable, or a flag-led word without a stdin brief.
- Used when given: `--config <path>`; `--lead-session <id>` ("Lead session identity", below); `--headroom
  <subscription>=<share>` (repeatable; `dispatch` only, it outranks a reading).

`ok`:

| case | `ok` |
|---|---|
| a reading made | true |
| no decision model answers: the advice is the user's fallback level | true. The answer is still advice the lead acts on and launch accepts. `unavailable` holds each failed `decision model` entry, `headline` starts `routr: no reading`, and `next` says to judge the level yourself. |
| some usage readings failed (`dispatch`) | true; each is a `usage` entry in `unavailable` (`reading: unknown` or `kept`); ranked `usage` is `live`/`given` with a number, `metered` or `unknown` without one |
| the brief refused | false, with `error`; no reading fields |

`headline`: today's (the worker suggestion, level, kind of work, facts that bear on difficulty, `HIGH RISK`, `FIX THE
BRIEF FIRST`, followed by the answering model and provider; or `no reading` and the fallback level). On a refusal: `routr: no advice: <error>`.

Shared fields: all six. `warnings` holds config and input warnings, and (`dispatch`) an account that is on and gets
no work ("An account that is on and gets no work", above), with its step first in `next`, and a reader that stopped working
("A reader that stopped working", above), with its `routr usage <name>` step in `next`. `next` holds `rule`'s steps and, in their
situations, the steps moved out of `notes` and `subscriptions.note` ("Explanation or instruction").

Own fields:

- The advice's identity, read by `launch` and `record`: `id`, `ts`, `mode`, `question_set`, `brief_sha`,
  `brief_chars`.
- Who answered: `provider` (on fallback, the last failed entry's provider), `decision_model` (absent on fallback), `unmeasured`
  (when the model has no measured profile), `ms`, and `answers` (the raw judgments: `level` `{ score, confidence,
  probabilities }`, `work_type` `{ choice, confidence }`, `high_blast_radius`), absent on fallback.
- The advice: `level`, `sure`, `between` (when torn), `work_type`, `high_risk`, `worker` `{ suggestion, why }`,
  `facts` (each `{ reading, p, means? }`), `notes`, `meaning`. `worker` is absent when no decision model answered. `worker.suggestion` takes the same three values on
  both commands (`do it yourself`, `settle it with the user first`, `worth a worker`); for `worth a worker`, `worker.why` also says when the pieces read as independent (`facts.separable`); `worker.why` gives a worker's reasons on `dispatch` and a subagent's on `subagent`, which runs on
  the asker's own subscription.
- `dispatch` only: `worker.first_report` `{ work_type, runs, days, minutes }`, and one sentence in `notes` saying
  the same ("Measured on this machine: …"). It is the first report (GLOSSARY.md, which says which runs have one)
  of this machine's launches for the kind of work the advice read: `runs` launches of the last `days` (30) have
  one, in every project and on every account, and routr saw at least half of them report within `minutes` of
  their launch (whole minutes, rounded up, at least 1). Absent, with no sentence, when fewer than 5 runs of that
  kind have one, when the default ledger cannot be read, and on fallback advice. It is a measured fact beside the
  suggestion: `worker.suggestion` and `worker.why` are the same with it and without it, and routr has no time
  for a piece the lead keeps. For a pane or tab worker the time is when a `wait` looked, so it holds the lead's
  gap before looking.
- `dispatch` only: `subscriptions` `{ advised, candidates: { first, normal, fallback }, ranked, excluded, note }`. A ranked
  row: `subscription`, `class` (`included`, `metered`, `unknown`), `use` (`normal` when unset), `reserve`, `hardest_work`, `your_default`?, `your_choice`?, `usable`, `headroom`, `windows`? (each
  `{ window, used_pct, resets_in_h, left, reserve_now, usable }`), `room_at` (an account without room: the ISO time it has room again if nothing more is used,
  the last reset among its windows without room, or before it as the reserve shrinks; absent when routr cannot tell), `usage` (`live`, `given`, `unknown`, `metered`),
  `age_sec`, `note`?, `share`?. An excluded row: `{ subscription, why }`. A `subscription` may be an extra account's
  name, `<harness>-<name>` (`accounts` in the config).
  `your_default` is the everyday choice. `your_choice` is present for an account with a `by_level` entry at the
  ranked level: the advised level in `dispatch`, the level given to `usage`, and `basic` wherever no level is given
  (`usage` alone, and the board). Both use `<model>` or `<model> @ <effort>`. When the advised account has one, the account
  step in `next` names it and the launch template carries its model and effort. The table leaves ranking and eligibility as they were.
- `dispatch` only: `where` ("What every answer says").
- `dispatch` only, when the config has extra accounts: `accounts`, each one's folder as a 12-character fingerprint by
  its name, never the path; read by `launch`.
- `dispatch` only: `account_prints`, by harness, a 12-character fingerprint of its accounts as this ranking read them: each
  one's name, on/off, `use`, `reserve`, `hardest_work`, `billing`, `share` and login. `launch` compares it.
- `subscriptions.advised` is the account the user's settings put first at this level, or null when none has room. `ranked`
  holds the accounts with room in that order, then those without. The order goes by `use`, across harnesses: `first`,
  `normal`, `fallback`. Within one use: metered accounts further behind their part of the launches than the subscriptions are (`share`, below), the furthest behind first (ties to
  the larger weight, then the one that has waited longest, then the name; at the limit of 3 the longest wait comes first); subscriptions by `usable`, largest first, then those whose room is unknown; the
  other metered ones; last, any metered one whose own harness has a subscription in that use with room or room unknown.
  `note` says why `advised` comes first and who follows, and dispatch's `headline` ends in `; account: <advised>`. `candidates` holds the accounts
  with room or room unknown by `use`, in name order.
- `share` on a metered row: `{ weight, target, behind }`, present when it shares its use with
  another account that has room or room unknown and does not wait for its own harness's subscription. `weight` is its `share` setting, 1 when unset; each
  subscription in the use counts as 1. `target` is the weight's fraction of all the weights. `behind` is how many launches the account is behind
  that part, from -3 (ahead) to 3: each of routr's own launches on those accounts, in order and whatever class they read when launched,
  adds `target` to every one and takes 1 from the account it ran on, held between those two. Its turn has come when it is further behind than the subscriptions, counted together the same way, or, among metered accounts alone, the furthest behind. With no
  launches yet, a subscription goes first, or among metered accounts alone the larger weight. Dispatch and unnamed usage
  read the default ledger for it only when a metered account shares its use. If the ledger is then unreadable, no row has
  `share`, metered accounts follow the subscriptions, and `note` says so. Launches are in order of launch time. `usage <subscription>` shows
  one row, has no share, and names no advised account.
- `next` in `dispatch`, when an account has room: a step that names `advised`, with the user's model for the level when they
  set one, and asks the lead to give its choice in `--level` and its reasons in `--why`. The launch template has
  `--level <basic|standard|strong> --why "<reason>"`, with `--harness` filled in and `--model` and `--effort` from
  that `by_level` entry (`--effort` is left out where the harness or the model id carries it).

## check

A first read of a worker's report against its brief. It never accepts or rejects work: the lead's own check decides.

Inputs:

- Required: `--brief <file>` and `--report <file>`, read as UTF-8, or UTF-16LE with a byte-order mark, like a dispatch task file. Refused
  (with `error`) when either flag is missing.
- Used when given: `--config <path>`.

`ok`:

| case | `ok` |
|---|---|
| a reading made, no flags | true |
| a reading made, flagged (reasons to send it back) | true. `ok` says routr read the report; it never means routr accepts the work, flagged or not. The flags are in `flags` and `headline`. |
| a given file unreadable | false, no `error`; `unavailable` names `brief` or `report` |
| the decision model unavailable | false, no `error`; `unavailable` names it. Unlike `dispatch`, there is no fallback product: without a reading there is nothing to act on. |
| a flag missing | false, with `error` |

`headline`: today's (`routr: N reasons to send this back`, `routr: the report gives no reason to send this back`, or
`routr: no reading (…); judge the report yourself`); successful readings append the answering model and provider.

Shared fields: all six. `warnings`: a very short report ("make sure it is the worker's full report"), config warnings.
`next` asks the lead to run their own check, including verifying any flagged points before sending anything back
or changing the assignment. Without a reading, it asks the lead to judge the report against the brief.

Own fields: `mode`, `question_set`, `provider`, `decision_model`, `unmeasured`?, `ms`, `claimed` (the report's own
verdict), `flags`, `unclear`, `checks` (each `{ reading, p }`). On no reading only `mode`, `question_set` and, for a
decision-model failure, `provider`.

## launch

Starts a worker in a herdr pane (a new worktree, a split, or a given pane), in a herdr-core terminal, or anywhere else a
headless worker (both below), and sends it its task.

Inputs:

- Required: `--harness` or `--subscription` (one of them), `--name`; `--model` (real and dry run); `--advice <file>` whenever a task is given (matching
  `dispatch` advice on that exact task, compared without the spaces and line ends around it; `subagent` advice ranks no accounts and is refused). Dry runs and refusals for missing or unusable inputs make no herdr or herdr-core call, including for the lead's location. A refusal gives `error`; real launches
  use `state: "failed"`, and dry runs follow the `ok` rule below, still planning when `--subscription` named the account and the arguments could be read.
- With a task and its advice, `--level <basic|standard|strong>` gives the chosen work level, defaulting to the
  advised level. It leaves the saved account ranking alone. `--why <reason>` explains the choice of level, model
  and effort. As with `--account-why`, whitespace runs become one space and the trimmed line must have 1 to 500
  characters. Both flags are optional and independent. Neither may be given without a task.
- `--harness <name>` takes the account from the advice, so it needs a task: of that harness's rows in
  `subscriptions.ranked`, the first with room (a positive `usable`, or an unknown one) in `first` use, then in `normal`, then
  in `fallback`. Room comes from the advice (`left`, `usable` and `headroom` are whole percents, 0.01 while anything less is left). Refused with `error`, also on a dry run
  and with nothing planned: unusable advice, no such account, `--subscription` beside it, or an extra account's name. Advice
  that lists no account at all (its ranking failed) leaves the settings' accounts that take the advised level, each with its room unknown.
- With `--harness`, and with `--subscription` naming a fallback account, advice is refused with `error` and a dispatch step in
  `next` when that harness's accounts changed since (its `account_prints` entry is not the one launch works out: any of those
  settings, an account added or removed, their order, or another login or folder under one of the names), when a saved
  account reading for that harness is invalid, or when the account that would come
  first had no room then and its `room_at` has passed (a subscription before a metered account of its harness with the same use). `--account-why` does not pass it.
- `--subscription` names the account. With a task, launch compares it with the account the advice puts first. When they differ,
  the answer has `account`, `{ advised, chosen, why }` (`why`: the lead's reason or null), the headline says so once
  the launch got anywhere, and the run's row keeps it. Advice refused as out of date (above) has no `account`. `advised` is `subscriptions.advised` when that is a harness's or an account's name, or for advice without one, that harness's first account. When the chosen account is
  `fallback` and another of the same harness that is not has room or room unknown, launch
  is refused with `error` before any harness, pane or worktree call unless `--account-why <reason>` is given (at most
  500 characters; kept in the ledger, never sent); a dry run answers `ok: false` with `error` and still plans. A launch
  is not refused for going to another harness than the advised account's; `--harness` needs one of its accounts to have room or room unknown. When the two accounts differ and the launch goes on, `next` says to tell the user, and a `fallback` account taken without a reason while the advised one, of another harness, is not adds warning `fallback_early`. A reason for the advised account is ignored, with warning `account_why_unused`.
- `--subscription` is a harness, or an extra account's name (`claude-work`, from `accounts` in the config): the worker starts on
  that harness with the account's folder in the harness's own variable, and `kind` in the answer is the harness.
  `start.env` shows that variable as `"<forwarded>"`, or as `null` where it is removed instead (Claude Code's
  `~/.claude`). With extra accounts in the settings, a harness's own name is held the same way to the folder launch's own
  environment gives it, and its record has `subscription`, `config_dir` and `default_folder` too; the exceptions are in
  docs/guarantees.md ("More than one account of a harness"). For an extra account, refused with `error`: advice whose dispatch ranked the name from another folder (another `--config`
  file, or `accounts` changed since; advice with no entry for the name is taken as before); `--pane` (an existing
  pane keeps its own shell's environment; the rerun in `next` for a pane this launch split carries `--continue`,
  routr's own, which is refused without `--pane`; once the harness was started there, `next`
  offers a fresh launch without `--pane` instead, which takes over the stopped worker's name: below); a pane shell other than sh, bash, zsh, fish, PowerShell or cmd, and
  fish for a removed variable. An account the config left out is no `--subscription`. An agent already running in the `--pane` is
  `needs_input` `wrong_account`, and the task is not sent.
- Used when given: `--cwd` (default `.`), `--worktree <branch>`, `--base <ref>` and `--copy <path>` (relative to
  `--cwd`, with `--worktree`),
  `--pane <id>`, `--direction`, `--isolated` (the worker joins no team, below), `--task` or `--task-file`, `--rules-file` (with a task: a readable file with text in it, added after the task), `--lead-session <id>`, `--effort` (Antigravity takes none of its own: its model id carries it), `--timeout <duration>`
  (more than 0: a whole number with its unit, `ms`, `s`, `m` or `h`, such as `120s` or `2m`; digits without a unit are refused, and so is 0),
  `--subagent-model <id>`, `--subagent-effort <level>`, `--ledger <file>` (default `~/.local/share/routr/ledger.jsonl`),
  `--dry-run`. The ledger path resolves from the launch command's working directory. A repeated flag or one
  with an empty, flag-like or NUL-containing path is refused.

`--subagent-model` and `--subagent-effort` are independent, opt-in fallbacks for spawns that name no model or effort,
including those a skill starts. The worker judges each spawn using `routr subagent` and its knowledge of the code;
the lead judges the worker's model, effort and account and its reported `SUBAGENTS` decisions. Leave the flags off
unless there is a reason for this worker. No test shows that smaller subagents keep quality.
Omitting either supplies no setting for it; omitting both preserves existing behavior. Values follow `--model` and
`--effort`: nonempty, not flag-like, no NUL; no model or effort allow-list. All four flags refuse ASCII single and
double quotes and U+2018–U+201E (the full quote set recognized by [PowerShell's tokenizer](https://github.com/PowerShell/PowerShell/blob/master/src/System.Management.Automation/engine/parser/CharTraits.cs); U+201F is not in it), with
`error` before any harness, pane or worktree call, on every shell and on dry runs. This is a shared quoting check,
not a model allow-list. Claude Code receives
`CLAUDE_CODE_SUBAGENT_MODEL` / `CLAUDE_CODE_SUBAGENT_EFFORT` in its environment, shown in `start.env` and, for a new
pane, as `--env NAME=VALUE` on its split in `ran` / `would_run`. These values never pass through the pane's shell:
metacharacters, `%`, `!` and line breaks require no shell escaping or cmd refusal. An existing `--pane` gets
none, and `start.env` lists none: a warning says it keeps its original environment. The variables remain in a pane
routr created after the worker exits, until `routr cleanup` closes it; never reuse that pane. A `needs_input` retry
repeats the same flags with `--pane`; it applies no environment setting again, and the pane keeps any fallback its
original split supplied. Giving the effort flag adds a warning: Anthropic's changelog says it was added in 2.1.316;
earlier versions were not tested. Codex receives `-c` overrides for `agents.default_subagent_model`
and `agents.default_subagent_reasoning_effort`, each value encoded as a TOML string (a literal string when possible, otherwise a basic string), shown in `start.argv` and
`ran` / `would_run`. Setting both on the spawn beat a differing fallback on Claude Code and Codex, measured once each;
one setting alone was not measured. For Grok Build, Antigravity and Kiro routr has no setting for all subagents:
either flag is refused with `error` before any harness, pane or worktree call, including on dry runs. Codex's argv
fallback applies to a new process even in an existing shell; it leaves no shell assignment behind. An agent already
running in `--pane` keeps its original settings: a warning says launch applied no fallback, and `start` is
`{ executable: null, argv: [], env: {} }` when these flags were given. This also permits startup retries to adopt the
original agent. Model and effort fallback values are not added to the ledger, telemetry or OpenTelemetry. Only fixed
warning codes use the existing OpenTelemetry `routr.warning.code` field, including `subagent_effort_version` and
`subagent_fallback_not_passed`; the displayed warning text stays local.

`--effort` for Grok Build travels the same way, and never as Grok Build's own `--effort` flag, which with a screen
saves the level and the model as the user's defaults. The worker receives `GROK_CONFIG`, Grok Build's JSON overlay
on its settings for one process, holding `models.default_reasoning_effort` and nothing else; it replaces a
`GROK_CONFIG` of the user's own for that worker. It is in `start.env` with its value, on a new pane's split, in a
tab's and in every headless turn's environment, and `start.argv` holds no effort. routr checks no level, since Grok
Build lists none: warning `effort_unchecked` says so, and for a worker with a screen `next` adds reading that screen,
which shows the effort in force. An existing `--pane` gets none: the effort is checked as given and then dropped, so
`effort` is null in the answer and in the run's row, `start.env` lists none, and warning `effort_not_passed` says the
pane keeps the environment it started with. A model id that ends in an effort is refused
beside an `--effort` that differs from it, with `error`, before any harness, pane or worktree call and on dry runs:
the ending is the effort the model runs at. An `--effort` that repeats the ending is taken as if it were left off:
the answer, the start, the worker's record and the run's row are those of a launch without it. This is the same
for Grok Build and Antigravity; an Antigravity id with no such ending takes no `--effort`.

`--takes-over <launch_id>` says this worker takes over the work of an earlier launch: the count of fixes sent to that
work goes on from there ("send", the checkpoint). Launch counts them as it starts, with any that launch took over
itself, writes `{ launch_id, fixes }` in the run's row and the worker's folder, and answers it as `takes_over`. `fixes`
is `{ count, calls, all }` as in `send`, with warning `fixes_unknown` when it is not `all`. It is refused with `error`,
also on a dry run, when the id is not a launch id or the ledger (the one `--ledger` names, else the one the earlier
worker's folder names, else the default) has no such launch. routr never finds a takeover by itself: it cannot tell
that two briefs are the same work. A worker launched with no task, then given one by a later launch, takes over what
that later launch says.

`state`: `planned`, `ready`, `prompted`, `needs_input`, `failed`.

A launch ending `prompted` or `ready`, or a herdr-core terminal launch ending `needs_input`, gets a
`launch_id` and attempts one ledger append. The launch's line holds the advice when there was a task, the
subscription, model and effort, the project, the worker's backend and name, `observed.launched_at` and
`outcome: null`. `chose.level` holds the choice from launch, or null if neither the lead nor the advice gave a
level. `chose.why` holds the reason when given. The reason stays local, outside telemetry and OpenTelemetry export. An adopted agent's model and effort are unknown. The default
ledger supplies the launch share. A dry run, refusal, failed start or pane launch ending `needs_input` writes no
launch line. A pane recovery rerun writes its own line if it reaches `prompted` or `ready`. A failed append
leaves the launch result intact and `run_id` null. In a worker's run folder, launch attempts to save the level decision
in `row.json` even if the append failed. Only a successful append adds the link to the row and any explicit
ledger path. Later worker commands use that link.

`ok`:

| case | `ok` |
|---|---|
| dry run (`planned`) | true when the preflight checks made by the dry run pass. With a named `--subscription`, a missing model or refused advice gives `ok: false` and `error` and can still print `would_run`. If launch stops before planning, for example on invalid arguments or when `--harness` cannot select an account, there is no `would_run`. A dry run plans a pane launch and skips the real backend's checks, including sign-in, whether the subscription is on, name and worktree availability, and Kiro's model list. |
| `ready` (no task given) or `prompted` | true |
| `needs_input` | false, no `error` |
| `failed` | false, with `error` |

In a pane whose shell is cmd, a folder launch would type there (the `--cwd` of a `--pane`, an extra account's folder) that holds `%` or `!` is refused before anything is typed: `ok: false`, `state: "failed"`, and the fixed
`error` "A cmd shell expands % and ! in a folder path even inside quotes, so routr will not type this one into it. Use
a folder whose path has neither, or a pane running PowerShell." A pane launch split is closed; a `--pane` is kept.
In a PowerShell or cmd pane, a harness command (as herdr's `agent start` types it) holding a typographic quote (‘ ’ ‚ ‛),
in a folder path such as Codex's trusted folder or Antigravity's `--add-dir`, is refused the same way, with the fixed
`error` "herdr types this worker's command into a PowerShell or cmd pane in a way that breaks at a typographic quote
(‘ ’ ‚ ‛), and it would hold one in a folder path. Use a folder whose path has none, or a pane running a POSIX shell."
In a fish pane, a folder launch would type or a word of the harness command holding a backslash before another
backslash or a quote, or ending in a backslash, is refused the same way (fish reads those as escapes even inside
quotes), with the fixed `error` "fish reads a backslash before another backslash or a quote as an escape even inside
quotes, so a folder path holding one, or ending in a backslash, would reach it changed. Use a folder whose path has
none, or a pane running another shell."

A `--worktree` launch opens the worker's pane itself. herdr makes a worktree only from a repository's main checkout
and resolves `--base` there. When the launch's folder is in a linked worktree and Git names the repository's main
checkout and the commit to start at, `herdr worktree create` is given that checkout as `--cwd`, and as `--base` the
commit the launch's `--base` names in the launch's folder, or with no `--base` the commit the linked worktree is on:
the branch starts where a headless launch from that folder starts it, and `ran` shows that commit. If routr cannot
verify the main checkout (a worktree of a bare repository) or resolve the requested start commit (`HEAD` by default),
it passes the original folder and base, if any, to herdr, whose refusal is then the launch's error. The answer's
`worktree.base` is the launch's `--base` as given. `ran` shows, in order: `herdr worktree create`, then (after any
`--copy`) `herdr pane split <root pane> --direction right --cwd <worktree path> --no-focus --env …`, a split of the
pane herdr opened with the worktree, then `herdr pane close <root pane>`; the agent starts in the new pane, which is
`pane`. A dry run's `would_run` shows the same three with `<root-pane>` and `<worktree-path>`. A harness whose command
names its folder (Antigravity's `--add-dir`) is given the worktree's path, in `start.argv` and in the agent start
(`<worktree-path>` in a dry run), never the repository's. When the split, or the
close of the root pane, fails, the launch fails before any agent starts (`state: "failed"`): `error` says the worktree
was created (after a failed close, also that its workspace has an extra shell pane, naming it) and gives the
`routr cleanup --cwd <repo> --worktree <branch>` that removes it, which is also the cleanup step in `next`. A launch
never goes on with two panes in a worktree's workspace, where `routr cleanup --pane` would close the worker's pane and
leave the worktree. `--copy` copies as a headless launch does: never through a link and never over a file the
worktree has. A copy it refuses fails the launch before the split, and `error` gives the same cleanup command.

A headless start, a herdr-core terminal worker and a new pane split get `ROUTR_WORKER=1`, the worker's name in
`ROUTR_WORKER_NAME` and its record id in `ROUTR_WORKER_RUN`. `start.env` shows all three and a split shows
each as `--env` in `ran` or `would_run`. A dry run makes no record and shows `ROUTR_WORKER_RUN=<record id>`.
For a team launch the worker also gets `ROUTR_TEAM_PROJECT`, the digest of the lead's Git project, saved as
`team_project` in the worker record. A dry run omits `ROUTR_TEAM_PROJECT`. These variables need no trace export and take no space in `BAGGAGE`.
A launch into an existing pane, including adoption, passes none of them and leaves its environment alone:
what runs there keeps the variables its shell was started with, or has none.

`team` is `{ participant }`, the worker's address in a local team, or null. A launch that recorded a worker
adds it to the team of the [lead](#lead-commands) whose shell ran the launch, the same way on every backend and for any harness, and adds a `do` step to `next` saying so. It is added as soon
as its record is written: before a terminal opens or a headless worker's harness starts, and for a pane once
the launch has left the pane. A team store busy with another command can take about a second of the launch's
time then. `team` is null with `--isolated`, on a dry run, when no worker was started, when the start
failed (`state: "failed"`: a record kept for cleanup is in no team), or from a shell that is not such a lead's. The launch command's current folder selects the project. The worker's folder
can be in another project or outside Git. With `--pane`
it is null for a pane of the lead's own. A launch into the pane routr opened for the same worker (the rerun
after `needs_input`, or a task given later) decides as a first launch does, by the id that pane's shell was
given: without `--isolated` the worker is in the team and `team` is its address, the same one as before;
with `--isolated` it is out of the team from then on. If the caller is in another project, has no lead session or is a different lead,
the worker leaves its original team and `team` is null: its mail with the first lead does not
follow it to another. A launch with `--pane` changes no other membership:
an agent adopted under another name keeps the name and id its shell has, and with them that worker's team
mail, until that worker is cleaned up. When the team's mail could not be reached, or the lead's project
could not be read just now, `team` is null, `unavailable` has `{ part: "team", code: "unreachable", why }`
and the launch stands: the worker runs without team mail. The same entry, with its own `why`, says when a
worker that should have left the team (a failed start, `--isolated` on a second launch into its pane) could
not be taken out and may still be in it. In that second case the worker has its task before it leaves the
team; what was in its mail then was there for it before the launch too.

With export off, the `TRACEPARENT`, `TRACESTATE` and `BAGGAGE` in launch's own environment (any case, on
Windows; an empty one is absent) go to every pane launch splits (beside the caller, or in a new worktree), as
`--env NAME=VALUE` on that `herdr pane split`. Each is passed only within routr's limits: printable ASCII or tab, at
most 512 bytes (`TRACEPARENT`, `TRACESTATE`) or 8192 (`BAGGAGE`). One outside them is not passed, and a warning names
it, never its value: "`<NAME>` was not passed to the worker: routr passes it only when it is at most `<limit>` bytes of
printable ASCII or tabs" (for `BAGGAGE` to a worker launch starts, the `baggage_replaced` warning below takes its
place); the others still go. Every split names all three: each one not passed, absent or withheld,
is `--env NAME=` (empty), so the pane does not inherit one from herdr's server; OpenTelemetry treats an empty carrier
as absent. A `--pane` and an adopted agent get none: when any is present, one warning says "This launch passed none
of `<names>` to the worker: an existing pane keeps the environment its shell, or the agent already running there,
started with, and routr never types a carrier into a shell". A dry run plans and warns the same way. No value is ever
output: `start.env` lists each carrier passed as `"<forwarded>"` (and none that is empty), and `ran` and `would_run`
show the split's `--env NAME=<forwarded>`, or `--env NAME=` for an empty one. `screen` has the value of every carrier
launch found, passed or withheld, replaced by `<carrier>`, also across the pane's line wraps; so has each of the
two `BAGGAGE` members below, and the lead's session id on its own. That is what this launch holds: a pane an earlier
launch split can print what that launch gave it (another lead's session id, its launch span), which this one does not
know and does not replace.

Every launch that gives its worker carriers (a pane it splits, a headless worker, a terminal worker), with export on
or off, sets two members in the `BAGGAGE` it gives: `gen_ai.conversation.id=<lead session id>` when routr knows the
lead's session (the harness environment, else `--lead-session`: the id the launch span carries) and
`gen_ai.agent.name=<name>`. They come first; every other inherited member follows as it came, in its order, and an
inherited member with either key is replaced. With no lead session known, an inherited `gen_ai.conversation.id`
passes through, and the worker's `BAGGAGE` then names it but not, from routr, its lead. An inherited member is not
checked against the W3C grammar: one that was not valid stays as it came. So `BAGGAGE` is passed, and `start.env`
lists `BAGGAGE: "<forwarded>"`, on every such launch, inherited or not. An inherited `BAGGAGE` outside routr's limits
is replaced by one holding only routr's members, with the warning (`baggage_replaced`) "The inherited BAGGAGE
exceeded routr's forwarding limits and was not passed to the worker; routr's members are set alone:
gen_ai.agent.name, and gen_ai.conversation.id when routr knows its lead's session" in place of the withheld one.
When routr's members would take the inherited value past 8192 bytes, or past the 180 members the W3C grammar allows,
it is passed as it was inherited, with the warning (`baggage_unnamed`) "routr's members (gen_ai.conversation.id,
gen_ai.agent.name) were not set in the worker's BAGGAGE: with them the inherited value would pass a limit (8192
bytes, 180 members), so it is left as it was inherited". Both are said as the other carrier warnings are, when launch works out
what to pass, so a launch that fails after that has them too. A `--pane` and an adopted agent get no member from
this launch, as they get no carrier: launch's "passed none" warning names only the carriers it found. A pane an
earlier launch split still has the `BAGGAGE` that launch gave it.

`ROUTR_HOME` (docs/guarantees.md, "routr's folders somewhere other than your home folder"), when the lead has it set,
goes to a pane the launch splits the same way: `start.env` has `ROUTR_HOME: "<forwarded>"`, and `ran` and `would_run`
show `--env ROUTR_HOME=<forwarded>`. The path is not otherwise hidden: `screen` shows it when the pane printed it, and
paths inside that folder are printed as they are. A `--pane` gets none, with the warning "This launch did not pass
ROUTR_HOME to the worker: an existing pane keeps the environment its shell, or the agent already running there,
started with, so a routr command the worker runs uses the folders that environment names". A lead without it passes
and says nothing. In a herdr-core terminal it is one of the config locations `start.env` lists; a headless worker
inherits it.

With export on and a sampled launch, the worker receives the routr launch span as `TRACEPARENT`. If inherited
`TRACEPARENT` was withheld, its warning instead says "The inherited TRACEPARENT exceeded routr's forwarding limits;
the worker gets this routr launch span instead". Existing panes get the warning "This launch did not pass its
routr launch span or carriers to the worker: an existing pane keeps the environment its shell, or the agent already
running there, started with, and routr never types a carrier into a shell". Invalid inherited parentage also drops
`TRACESTATE`. Unsampled launches retain the export-off behavior. Screen redaction includes the generated parent.

`headline`: `routr: <name> (<subscription>) took its task in pane <pane>`; `routr: <name> is ready in pane <pane>; no task
sent`; `routr: <name> needs input in pane <pane>: <why>`; `routr: launch failed: <error>`; `routr: planned <subscription>
launch, nothing ran` (adding `; a real launch would refuse: <error>`).
On every backend and in a dry run, when there is no `error`, a launch with `level` adds
`; advised <advised> → chose <chosen>` and, when given, ` because <why>`. The account clause
`; on <chosen account>, where the advice gives <advised account>` follows when `account` is present.

Shared fields: all six. `unavailable`: the saved advice's `decision model` entries, a `model list` entry, a `team` entry when the worker could not be added to the lead's team. `warnings`:
config warnings (a setting it could not use), harness notes (an effort the harness remembers, one routr could not check, or one an existing pane was not given), a skipped `--copy`, a pane left behind, a prompt
that may have been submitted, a rename that failed, a trace-context carrier withheld, replaced or not passed, or a `BAGGAGE` too full to name the worker (above), each as a
  fact. `next` supplies recovery, recording and cleanup when applicable. With matching task advice and a non-null `run_id`,
the record template is `routr record --launch <launch_id> --verdict <done|partial|blocked> --check
<pass|fail|none> --cause <cause>`, keeping the launch's level. With a null `run_id` the template uses the full
advice and worker-choice form, including effort, and starts with `--launch <launch_id>` when the answer has a
launch id. It fills `--level` with the lead's choice or, when omitted, the advised level, leaving `<level>`
only when neither is known. Either form carries the
absolute `--ledger` when given. A startup question uses its
answer-then-continue steps without a competing inspect-before-retry step. The startup instruction is the guide's
exact rule, embedded from that single source: read the pane and its options before sending keys (the default can be
"No, exit"); accept folder trust only for a directory the lead created or a worktree of the repository the user
already has it working in; otherwise ask the user and leave the pane waiting. Secrets and sign-in also wait for the
user. If launch failed before any task submission,
the record step says no task was delivered and uses `--verdict blocked --check none`. herdr's own messages and answers
never reach `steps[].detail`, `error` or `headline`: a failed herdr call is said by its classified code ("Text from
outside routr").

Own fields: `state`, `kind`, `subscription`, `level` (when matching advice has a level, including fallback advice
and dry runs, `{ advised, chosen, why }` with `why` null if omitted), `account` (when it is not the advised one), `name`, `pane`, `cwd`, `model`, `effort`, `start` `{ executable, argv, env }`, `steps`
(each `{ step, ok, detail }`), `ran`, `would_run` (dry run only), `prompt_chars`, `advice` `{ file, matches }` (when a
task was given), `worktree` `{ branch, base?, path, workspace }` (when one was made), `needs_input` `{ why, herdr?,
note? }` (only in `needs_input`; `herdr` is `{ state, rule?, explained?, rules? }`), `screen` (when launch stopped at
a pane: needs input, or failed after reading the pane), `launch_id` (on every backend: the launch's id, a UUID, when
its worker took its task or was left ready for one, and when a terminal worker stopped at a question; null otherwise,
a dry run included). The same id is in the ledger line, in the record template's `--launch` and in the exported
span's `routr.launch.id` when there is one. A `--pane` recovery rerun has its own id, and its span links to the launch
it finishes. `run_id` is the ledger run's id, or null when no launch line was appended.
Also `worker` `{ name, backend: "pane", run, pane }` once the pane worker's record is written (below), and `where`
("What every answer says"), and `team`
(above).

A pane launch's worker record. A launch that opened a pane and left it there, started a harness in its pane, or sent
it a task (also when it then stops at `needs_input` or fails) writes the worker's record in a run folder under its
name: its settings, `pane`, `pane_terminal`, `pane_opened` (true unless the pane was named with `--pane`),
`herdr_socket` (the launch's `HERDR_SOCKET_PATH`, when set), `pane_session` (the session id this launch started the
harness under, where it typed the start command of a harness that takes one from routr; an agent it adopted gives
none, but for the one case below), and the worktree it made; never the task. The terminal is
what `herdr pane get <pane>` names, asked once the pane is known and before anything is started or sent there, and
again as the record is written: both are in `ran`, and a pane whose terminal differs between the two is not recorded
as the worker. Beside the record `pane.json` holds the worker's turn count: a turn is owed when herdr saw the agent
take the task up (`prompted`, or `needs_input` with herdr reading the agent `blocked` right after its prompt); a task
submitted without that is noted as submitted only; and with no turn owed, unless the launch failed, the count starts
from herdr's number for an agent of the worker's harness sitting idle there (`herdr agent get`, also in `ran`), so a
turn taken before the first wait is seen. `next` then has `routr wait --name <name>` (run), `herdr agent read <pane>` (run) and
the `routr send` template when the state is `prompted`, and its cleanup step is `routr cleanup --worker <name>`. When
herdr names no terminal for the pane, names another than before, the folder cannot be written, or (finishing an
earlier launch in its own pane) another launch took the name meanwhile, no record is written, `worker` is absent, a `do` step says routr's wait and send do not reach the worker and to follow it by its
pane with herdr, and the cleanup step is the pane's or the worktree's own, as before. Writing it never changes the
launch's `state`. A counted launch that produced no worker record still gets a ledger line if it can be written.
That run has no folder link, so no cleanup closes it: its row keeps no end. Replacing or reclaiming a pane worker's name closes
the earlier run when launch removes its folder.

A name is one worker. After every refusal that needs no pane and before a pane is opened or a task sent, a pane
launch takes its `--name` as every launch does, by making its run folder, so two launches cannot both hold it; a
launch that then leaves no record gives it back. It is refused (`failed`, with `error`) while a worker holds the name: "a worker named <name> exists; finish it
with routr cleanup --worker <name>, or choose another --name" for a headless or terminal worker, or a folder that
is not a worker's; "… runs in pane <pane>; wait for it (routr wait --name <name>), then finish it with routr cleanup
--worker <name>, or choose another --name" for a pane worker herdr shows running in another pane; "… exists and
cannot be seen from here (<why>); finish it from where it runs, or choose another --name" for one in another herdr
session, when herdr does not answer, or when another harness now runs in its pane; "… has ended and its worktree is
still there; finish it with routr cleanup --worker <name>, or choose another --name" for a pane worker whose terminal
is gone or whose harness has ended while the worktree launch made for it is still on disk. A pane worker's record gives way, and is replaced by this launch's, when herdr
shows its terminal in no pane or no agent in its pane and it has no worktree left, or when this launch names the pane its terminal is in
(`--pane`): the new record then keeps that one's `pane_opened` and worktree, and the old record stays until the new
one is written. It keeps that one's `pane_session` only where it adopts the agent that launch started and that launch's
`pane.json` says it stopped at a question with no task handed over: routr started one run in that session (what a
person typed into the pane meanwhile is in the session, and in its count). A
launch that adopts an agent in any other case starts a second run in a session that already holds turns, so before
it sends anything it takes `pane_session` out of every pane worker's record that names the terminal herdr named
for that agent, under whatever name: those rows then say `no_session`. Where herdr named no terminal for the
agent, every pane worker's record loses it. The launch sends its task only once every worker's record has been
looked at: one that cannot be read ("the record of worker <name> could not be read, so launch cannot tell whether
the agent in this pane is that worker's; nothing was sent. Look at it with routr workers --name <name>") or whose
lock another routr command holds fails the launch with nothing sent, and records it had already rewritten stay
without their id. So does the record of a pane worker whose launch stopped at a question before any task was
submitted (that launch notes it in `pane.json`; nothing else counts, and an unreadable file says nothing), when this
launch is into the same folder with no `--pane`, nothing has been sent to it since, herdr's number for it has not
grown past the one a wait noted, and its harness sits idle (by herdr's reading of its screen, where herdr's state still says blocked), has ended, or its pane is gone: launch's own next step where a pane cannot be reused (an account held to its folder). The new record keeps the worktree
that folder is, and `next` has a `do` step with the `herdr pane close` template for the pane the earlier launch
stopped in, which routr leaves. Where the earlier harness still sits in that pane under the worker's name, launch first
asks herdr to take that name off it (`steps` add `earlier_pane` when herdr did): herdr gives a name to one agent at a
time and would refuse this launch's start. An agent that has another name by then keeps it. herdr changes no
name while it still calls that agent's start pending, right after its question is answered: launch asks again for a few
seconds, looking at the pane again each time. A `--pane` launch that adopts an agent sends its task only while the pane still
holds the terminal herdr named when launch judged that agent, when herdr names the terminal both times: otherwise it
fails with "pane <pane> changed hands while launch was looking at it; nothing was sent". A task herdr refused to type
(`agent_blocked`: the agent was already at a question) was not sent: the launch is `needs_input` with `why` "<harness>
was waiting at a question, so herdr typed nothing: the task was not sent." and the steps of a question before the
task (the keys template, and the same launch with `--pane`), with no "may have been submitted" warning. A pane the
lead named with `--pane` where the start failed and nothing was sent gets no record. The looks this takes (`herdr agent get`, `herdr pane
list`) are in `ran`.

### launch outside herdr (headless)

Outside herdr and herdr-core (`HERDR_ENV` is not `1`, and `HC_TERMINAL_ID` is not set), a real launch starts a headless Claude Code, Codex, Grok Build, Antigravity or Kiro worker instead of a pane. A dry run
plans the pane launch as before: it does not check the environment.

- Required, beyond launch's own: a task (`--task-file` or `--task`, at most 3 MB with launch's
  wrapping) with its matching `--advice`. Refused (with `error`, `state: "failed"`), before a run folder is written or a
  holder or worker started: `--pane` or `--direction`; no task; a task too large; a lead's sandbox it can
  see (`SANDBOX_RUNTIME`, `CODEX_SANDBOX`); a state folder it cannot write, as inside a sandbox that names itself
  nowhere; a name whose run folder exists; a home whose socket path would be too long;
  with `--worktree`, a `--cwd` git finds no repository at, a branch that exists, a worktree folder that exists, or a
  `--base` that is not a commit git finds; the subscription turned off; the harness not signed in; for Kiro, a
  `--model` its own list (`kiro-cli chat --list-models`) does not have (read only once it is on and signed in).
- `--worktree <branch>` (with `--base`, `--copy`): launch makes the worktree with git under
  `~/.local/share/routr/worktrees`, on that new branch, and the worker runs there; `worktree` is `{ branch, base?, path,
  workspace: null }`, `cwd` its path, and `steps` add `worktree` and `copy`. git refusing `worktree add` is a failure
  with `error`. When no holder could have started, launch removes the copies, the worktree
  (through cleanup's checks) and its branch while that still points at the commit it started on, as it does the run
  folder; what it cannot remove is a warning. When git did not make the worktree, a branch of that name is left and a
  warning says so (it may be another command's). When it keeps the run folder (the holder is starting or does not answer),
  it keeps the worktree too, and `cleanup --worker` removes both. `--copy` paths are relative to `--cwd`, as in herdr,
  and never copied through a link or over a file the worktree has.
- `--timeout` (default `120s`) sets budgets, not a bound on the whole call: polling for the holder gets up to 15
  seconds of it (a probe under way when that runs out finishes), and the request handing the harness the task gets between
  35 and 45 seconds (the holder itself answers after 30). The sign-in check, the lock and each channel handshake can
  add time.
- `state`: `prompted` or `failed`. `prompted` means the task reached the harness and it named its session (Claude:
  written to its input, not proven read; Antigravity: written to its input, not proven read, and the session is its
  conversation id; Kiro: its `session/prompt` written, and the session is its ACP session id; Grok Build: written to its input, which is then closed, not proven read, and the session is its session id; Codex: its app-server started the turn, and the session is its thread id),
  or, with the task in, 30 seconds passed without a session. A harness still starting at 30 seconds, the task not yet
  in, is a failure saying whether it took it is not known (`not_started_in_time`). `wait` says how the turn went.
- `headline` starts with `routr: <name> (<subscription>) took its task, running headless`. The level and account
  clauses and failures follow the same rules as in a pane.
- Own fields as a pane launch, with `pane: null` and `worker` `{ name, backend: "headless", run, session }` (`run`:
  the run folder; `session`: the harness's session id (Codex: its thread id; Antigravity: its conversation id; Kiro: its ACP session id), or null).
  `start.argv` is the harness's headless command line (Codex: `app-server` with its update check at startup off; its
  model and effort go in the protocol, subagent defaults in TOML string config overrides; Antigravity: with the worker's folder in `--add-dir`; Kiro: `acp` with `--trust-tools=*`, its model and effort; Grok Build: `-p --output-format stream-json` with the pane's flags, its effort in its environment as in a pane, and `--resume <session>` on each later turn); it is set once the worker's folder is known: a launch
  refused before that shows the pane command planned first, not the headless one. `ran` displays it. `start.env`
  lists the worker marker with the worker's name and record id, each trace-context carrier passed as `"<forwarded>"`, plus any Claude Code subagent defaults given. The carriers within
  routr's limits (as for a pane launch, with the same warning for one withheld) are saved with the worker and given to
  every turn of it, whoever starts its next holder: a `send` from another environment does not change them. `steps`: `reserve`, `holder`, `prompt` (Kiro: `model` first, when its list was read). When no holder could have started, launch removes the run folder
  it made and `worker` is null; when the holder is starting or does not answer, it keeps the folder and `worker`, and
  `next` says to look at it with `routr workers --name <name>` before retrying.
- A `prompted` launch attempts to open a ledger row and link it from the run folder. When cleanup closes it,
  turn times come from the holder's record (`by: "holder"`), only for turns with a timestamp and outcome `finished`,
  `failed` or `stopped`.
- `next`: `routr wait --name <name>` (run), the record template, and `routr cleanup --worker <name>` (run). A failure
  after the task was handed over warns that it may have been sent, with `routr workers --name <name>` (run) to look
  before retrying.

Subagent defaults given at launch are saved as optional `subagent_model` / `subagent_effort` in the headless worker's
private `worker.json`, so resumed processes receive the same settings. They are removed with the worker's run folder
by cleanup; they are not ledger fields. `start` shows the same defaults as the pane plan.

### launch in a herdr-core terminal

In a herdr-core terminal (`HC_TERMINAL_ID` set, `HERDR_ENV` not `1`), for every harness, a real launch runs the harness
interactively in a terminal of its own, a tab in the Herdr app, and the lead follows it with `hc`. A dry run plans the pane
launch as before.

- Required, beyond launch's own: a task (`--task-file` or `--task`) with its matching `--advice`. Refused (with `error`,
  `state: "failed"`), before anything is written: `--pane` or `--direction`; no task; a lead's sandbox it can see; a name
  whose run folder exists; with `--worktree`, what a headless launch refuses; the subscription turned off; the harness not
  signed in; for Kiro, a `--model` its own list does not have; `hc` refusing, not answering, or answering what routr cannot
  read about the lead's own terminal.
- `lead_terminal` once resolved is `{ address, space }`, the live terminal matching `HC_TERMINAL_ID` and its
  `herdr.space` identifier (null outside an app space). A different address, non-live state or malformed space
  refuses before reservation. The address is the explicit `hc run --parent` and the fallback place for an unnamed wait.
  A lead session with a foreground shell draws a warning and a step to check the lead. A worker whose first
  successful startup read does not confirm both parent and space draws a warning and a step to inspect that
  worker. If placement is wrong, the lead pauses further launches on this core and rechecks the address.
  If the address was correct, the lead reports the mismatch to the user and waits for direction.
  Neither warning changes the launch state or starts another worker.
- `--worktree <branch>` (with `--base`, `--copy`): as a headless launch.
- `--timeout` (default `120s`) bounds the wait for it to start.
- `start` is the harness's command as the runner will run it: `start.argv` ends with its first message, which says only
  where the task file is (after Antigravity's `-i`; Codex starts with `--no-daemon` in a pane too; Kiro's `--v3 chat --trust-all-tools`, where a pane has `--v2 chat --trust-tools=*`).
  A harness with a flag that trusts a folder for one run, saving nothing, gets it for the worker's folder, in a pane too:
  Codex `-c "projects={'<folder>'={trust_level='trusted'}}"` (TOML literal strings; the folder is a basic string when the path has a `'`), Kiro V3 `--trust-workspace` (Grok Build's `--trust` as before);
  a headless start never had the question. `start.env` lists
  the worker marker with the worker's name and record id, each trace-context carrier and config location passed as `"<forwarded>"`, plus any Claude Code subagent defaults. `ran` displays that
  command and the `hc run`, with the lead's space as `<lead's space>` and routr's own program as `routr`. `hc run` also carries the label
  `routr.worker=<record id>`, and its program is told the run folder's path and that id.
- `state`: `prompted`, `needs_input` or `failed`.
  - `prompted`: `hc get` says status `working` or `done`, or a turn above 0.
  - `needs_input` (`ok: false`, no `error`): status `blocked` before any of that, with `needs_input` `{ why, hc: { state:
    "blocked", kind? }, note? }`; or its process running for 20 seconds while core
    says it has reported nothing (`hc: { state: null, reported: false }`); or `--timeout` reached first, with `hc.state`
    the last status word or null. `screen` is
    the fixed withheld sentence: the harness has the pointer to its task from its start, so launch reads no terminal.
    routr answers nothing. `next` starts with `hc read <t> --lines 200`, gives the guide's startup instruction with `hc keys <t>
    <keys>`, says not to launch it again, and adds the steps below: the worker has its task, and goes on once answered.
    `steps` end with `needs_input`, and the launch opens its run's row at once. The row counts toward the
    share when written to the default ledger.
  - `failed`: the harness ended first, or reported `error`, with the same `screen`; `worker` is kept, and `next` has `hc read
    <t> --lines 200` and `routr cleanup --worker`. `hc` refusing the new terminal (after one more try under `<name>-<id>`, as a name may be taken): the run
    folder and worktree are removed and `worker` is null. `hc` not answering it, or an answer routr cannot read: they are
    kept, `worker.terminal` is null, and `next` adds `hc ls`.
- `headline` starts with `routr: <name> (<subscription>) took its task in terminal <t>` or
  `routr: <name> needs input in terminal <t>: <why>`. The level and account clauses and failures follow the same rules as in a pane.
- Own fields as a pane launch, with `pane: null` and `worker` `{ name, backend: "terminal", run, terminal, session,
  session_missing? }` (`run`: the run folder; `terminal`: its address; once it took its task, `session`: its harness's
  session id, or null with `session_missing` saying why, as `workers` says them). `steps`: `reserve`, `terminal`, `prompt` (Kiro: `model` first, when its list was read).
- `next`: `routr wait --name <name>` (run); `hc read <t> --lines 200` (run);
  `routr send --name <name> --kind <fix|other> --task-file <file>` (a template); the record template; `routr cleanup --worker <name>`
  (run).
- The prompt file holds launch's composed prompt. `prompt_chars` is its length.

## record

Records the lead's judgement as one appended line. With a launch row, it judges that run. The full form can also
record work with no launch row. `--config <path>` selects settings for resolving default effort.

- Required: `--verdict <done|partial|blocked>`, `--check <pass|fail|none>`. `--launch <launch_id>` selects a run in
  `--ledger <file>` (default `~/.local/share/routr/ledger.jsonl`). Use the lowercase UUIDv4 `launch_id` from launch's
  answer. An empty, malformed or repeated launch id is refused. An unreadable selected ledger refuses the lookup.
  While a worker's run folder still names that launch, its judgement goes to the ledger that folder names and to no
  other: record refuses another `--ledger`, also one that holds a copy of the row, and names the right one.
- With a matching row, those are the only required inputs. Giving `--advice` checks the original `id` and
  `brief_sha`. `--task-file` checks the task against the saved hash and fails if the row has no task hash. Optional
  `--subscription`, `--model`, `--effort` (resolved as with the full form), `--project` and `--run-id` must match
  the existing run when supplied. Recording the same launch again revises its judgement under the same `run_id`.
- If the selected ledger has no row for `--launch` and a run folder still links that launch to a different ledger,
  record refuses and names that ledger. Otherwise use the full form: give `--advice <file>` or pipe advice on stdin,
  and give `--subscription`, `--model` and `--effort`. This covers pre-upgrade launches and failed launch appends.
  `--subscription` takes a current harness id or an extra account's name (`<harness>-<name>`, in the settings or
  not); any other name is refused, and nothing is recorded. A revision, with `--launch` or `--run-id`, names its
  row's own subscription, whatever name an older routr recorded it under, but for a harness's former id.
  A short call that cannot find the row says which launch and ledger it checked and asks for those inputs. A
  successful full-form record with an unmatched `--launch` creates a new row and always warns `launch_not_found`.
  The full form also applies without `--launch`.
  `--task-file` checks against the advice when supplied. A full-form `--run-id` revision keeps the original advice
  identity, project, worker choice and launch link, and is refused, as `--launch` is, in another ledger than the
  one a worker's run folder names for that row's launch. For a new full-form run, `--project` supplies the project,
  otherwise it is the repository name, or the current folder's name outside a repository.
- Optional judgement inputs: `--level` overrides the level on a launch row. Omit it to keep the last recorded
  level or, at first judgement, the launch choice. Older launches with no choice and new full-form records
  default to the advised level. Other optional inputs include `--report` (a UTF-8 report, or UTF-16LE with a byte-order mark, whose `SUBAGENTS:` line goes into the row), repeatable
  `--subagent "<subtask> → <level> → <model> → <effort>"` (effort optional and
  local), `--note`, repeatable `--cause` and `--cause-detail` (up to 40 characters of lowercase letters or digits
  with single hyphens between words, requires a cause other than `none`), `--attempts` (a positive whole number) and
  `--seconds` (a finite nonnegative duration). Omitting the note or subagent evidence on a revision keeps the
  earlier value. Both forms refuse a supplied level outside `basic`, `standard` and `strong`. With `--launch`, a
  flag with no value, or one given twice that is not repeatable, is refused (`--attempts` with nothing after it is not "left out"), and in both
  forms a value flag left as the last word (`--subagent`, `--note`, `--cause` and the rest) is refused, never read as
  empty. A revision that gives no `--attempts` keeps a count the lead gave before (`attempts_from: "given"`) and the
  count of a judgement routr has nothing to count for; otherwise routr counts again, as of the revision.
- For a launch row, default `attempts` is one for the task plus one for each send still counted after subtracting
  messages dropped by a headless stop. Record counts from the run folder's notes while the run is open and that
  folder links to this run, also after a stop. It is null, never a guess, when: those notes cannot be read or hold a
  damaged line; the run is open and its folder is gone or links another run (for a worker routr follows by a run
  folder, `observed.followed`: its notes went with the folder); the launch had no task and nothing was sent since (a worker left ready was
  handed no round); or the closed row is `truncated` or `unread`. Once the run is closed, record uses the row's
  observations. A worker with no run folder (a pane launch that wrote no record) can be sent nothing by routr, so
  its count is the task alone. A null count adds the warning `attempts_unknown`, so the lead can give `--attempts`.
  The count is the judgement's: the rounds when the lead judged ("The ledger and telemetry").
  Default `seconds` is elapsed time from `observed.launched_at` to this record, rounded to whole seconds, or null
  when that interval cannot be determined.
  In the full form, omitted attempts and seconds stay null, and `--effort default` can resolve to the
  configured default for a harness that takes effort separately or an effort word in a model id for one that
  does not; for Grok Build, which takes an effort and whose ids may end in one, the id's ending is the effort
  whatever was given beside it, then the one given, then the configured default, and `none` is a level given. `chose.effort_from` says where the value came from. A launch's row holds the effort launch passed, or the
  one its model id carries, and null with neither (what the harness then ran at is the harness's own: the configured
  default is not passed and not recorded). An `--effort` given to `record --launch` is compared with the row only
  when the row holds one.

When advice is supplied or required, `record` uses the same file check as `launch` before comparing a task or
reading a report. Advice must be a JSON object with a nonempty string `id` and `brief_sha`. A refusal
(`ok: false` or an `error` field) is unusable. Advice saved by an older routr may omit `ok`.
The full form refuses an invalid `subscriptions.ranked` and asks for a fresh dispatch of the exact task.

| advice file | result |
|---|---|
| new success (`ok: true`, `id`, `brief_sha`) | accepted |
| new fallback (`ok: true`, decision failures and no answering model) | accepted; `advised.fallback` is true |
| backup reading (`ok: true`, `decision_model`, earlier decision failures) | accepted; `advised.fallback` is false |
| older success (no `ok`, `id`, `brief_sha`) | accepted |
| older fallback (no `ok`, `fallback: true`, with or without an `unavailable` entry) | accepted; `advised.fallback` is true, and launch says the attempted model is unknown when no entry names it, as today |
| a refusal, new or older (`ok: false` or `error`; no `id` or `brief_sha`) | refused: "--advice: this is a refused dispatch, not advice; dispatch the exact task again" |
| any other object without `id` or `brief_sha` | refused, naming the missing field |
| not JSON, or unreadable | refused, as today |

`ok`: true when the row was appended; false, with `error`, when nothing was.

`headline`: `routr: recorded run <run_id> (advice <id>) in <ledger>` (omitting the advice clause when `id` is
null), or `routr: nothing recorded: <error>`.

Shared fields: all six. `unavailable` is always `[]`. The full form warns with `advice_unchecked` when no task was
supplied. A launch row was already checked at launch when it had a task. `next`:

- A cause-repeat step when this judgement adds a cause detail already used by another judged run in the same project within
  the configured window. The step says which revision flag to use after adding a check or rule and recording it in
  the note.
- Only `done` with `check pass` proceeds to integration and cleanup. Other outcomes call for rework or escalation
  and a revised judgement.
- A `kind: "do"` revision template. With `--launch` it carries the launch id and absolute ledger path, verdict,
  check and note placeholders, and causes when supplied. Otherwise it carries the original advice, task file
  when supplied, worker choice, project, run id and ledger, with verdict, check and note placeholders. Advice and
  task paths in the full template are absolute. For stdin advice it asks for the same advice saved to a file.
- Unless the judgement is `done` with `check pass`, a `launch` template with `--takes-over` (and `--ledger`, when the row is not in the default one), when the run has a launch id: for another
  worker that takes the work over, so the count of fixes goes with it.
- When the advice was unchecked, the next step asks for the task file on revision or an explanation in the note.
  An unknown or malformed `--run-id` in the full form points to the earlier output and the selected ledger for the
  worker's run id.

Own fields: `id` (the advice's id, or null for a launch without advice), `run_id`, `ledger`, `unjudged` (the
selected ledger's count after the append, or null if it could not be reread), `fixes` (`{ count, calls, all }`, as `send` gives it, the
fixes of the work it took over included).

## cleanup

Finishes a worker: removes its worktree, or closes its pane, after checking that no change git tracks or shows as untracked would
be lost (files git ignores go with the worktree, unchecked, and so does an untracked file identical to the main checkout's). `--worker
<name>` does it for any worker, wherever it runs, and is the cleanup step every launch that wrote a record gives.
Use it for a recorded worker so cleanup checks the worker too. The worktree listing and path form do not check
the headless holder or its harness's process group.

Inputs:

- Required: at most one of `--worktree <branch>`, `--path <path>`, `--pane <id>`, `--worker <name>`; `--delete-branch`
  only with `--worktree`, `--path` or `--worker`; `--pane` and `--worker` take no `--cwd`. Refused (with `error`)
  otherwise.
- Outside herdr (`HERDR_ENV` is not `1`), the list and `--worktree`/`--path` modes read and remove worktrees through
  git, with the same checks. In herdr-core (`HC_TERMINAL_ID` set) a worktree is also refused (`refused`) while a live
  terminal of this machine's core started in its folder or has its program there now, or when hc's terminals cannot
  be read or it does not say where a live terminal's program is; for a terminal labelled as a routr worker's, `next` is
  `cleanup --worker <name>` when this machine has its record. `--worker` makes the same check of its worktree, passing
  over its own terminal, which it ends first. `warnings` says what cleanup sees: core's terminals there (`cleanup_terminals_only`), or nothing that runs
  there (`cleanup_unseen`). When herdr or git answers the removal with an error, yet git no longer lists the worktree
  and its folder is there, empty, and the same folder cleanup checked (Windows keeps a folder something still holds),
  cleanup finishes the removal: it closes the workspace that removal was for, if herdr still has it open there with a
  shell and nothing else in its panes (a `workspace` step), and removes the empty folder. It starts no new try after
  ten seconds, and each try makes every check: herdr lists the agent it ended until its process is gone, so an agent
  still listed there is looked at again until then. `removed` then, and the `remove` step says the folder had been left. It refuses,
  with a `remove` step that is not `ok` and says git no longer lists the worktree, and says why, when the folder is not empty, when another workspace is open there, when an agent or a command is in
  that workspace or a worker's terminal outside it has the folder, and in herdr-core when a terminal is in it. After git removes a worktree in routr's own worktrees folder, an empty repository folder
  left there is removed too (a `folder` step).
- `--worktree <branch>` with no worktree on that branch refuses (`refused`) instead of answering `absent` when one or
  more of the repository's detached linked worktrees are in a folder with the name herdr or a headless launch gives
  that branch: a worker that checked out a commit left it there. `worktree` names it when there is just one, and
  `next` has one `run` step per such folder, `cleanup --path` for it, to use once it is checked to be the worker's;
  cleanup never removes one on that name alone.
- `--worker` refuses (`refused`) while the worker runs or does not answer, while its `worker.json` or `state.json` is
  there and cannot be read (the headline names the file. Retry a temporary failure. For malformed worker fields
  or turn history, inspect the files and follow the manual recovery steps in `next`), or while a process group it recorded still
  has members; for a worker launch gave a worktree, it first removes the worktree as `--path` would (`--delete-branch`
  and `--dry-run` pass on), and keeps the worker whole, with that refusal's reason and `next`, when it would not;
  `worktree` and `branch` are then as for `--path`. It refuses too when the worktree at that path is on another
  branch than the one launch made (it is someone else's), when it is launch's own folder left detached (what it holds
  is not checked; `next` says to look at it and finish it with `cleanup --path`), when it is not the folder launch made (removed and made
  again there), or when git lists no worktree there but a folder is, unless that is launch's own folder, empty: the
  rest of a removal that stopped part-way, which it finishes as above (the workspace it may close is then the one
  holding the worker's own terminal). It keeps the branch then; with `--delete-branch`, `next` says how to
  delete it: nothing shows that a branch of that name is still the one launch made. `--worktree` and `--path` do not
  finish a removal an earlier run left: git no longer lists the worktree, so they answer `absent`, and a refusal of
  theirs that leaves such a folder says in `next` to remove it yourself. `headline` `routr: removed worker <name>`,
  `routr: kept <name>: <why>`, `routr: would remove <folder>[ and <worktree path>]`, `routr: nothing to remove: no
  worker <name>`; a worktree it could not check is refused ("its worktree could not be checked"), and so is a run
  folder that is not one routr's launch wrote. For a worker launch gave a worktree, `warnings` says what it cannot
  see: a command the worker started that left the harness's process group or detached itself (on Windows, anything
  once the harness has ended). For a worker launched
  without a worktree it removes only the run folder and its reports, inspects no repository, and warns that the
  worker's changes in its folder are the lead's to check. Own field: `name`.
- `--worker` on a terminal worker has no holder to check. Instead it refuses while `hc get` says status `working` or
  `blocked` (`next`: `routr wait`, and that `routr stop` gives up its work), when `hc` does not answer, refuses for any reason
  but "no such terminal", or answers what routr cannot read, when the terminal at that address does not carry the record's id in its `routr.worker` label (launch sets it; it keeps everything then, as an address and a name can be another terminal's on another core), when `hc kill` fails, and when `hc` does not find the
  terminal while `run.json` records no end and its process id is alive, or `run.json` cannot be read. Otherwise it ends the terminal with `hc kill`,
  then removes it with `hc rm` (tried again for about two seconds; one that stays is a `terminal_left` warning, with the
  command), `steps` adding `terminal` and `terminal_removed`, and goes on as above. A `--dry-run` ends and removes nothing. A refusal from the
  worktree's checks leaves the worktree and run folder, with the terminal gone.
- `--worker` on a pane worker finds its terminal as `workers` does (below). It refuses when the worker cannot be
  seen (run outside herdr or in another herdr session, herdr not answering, another harness in its pane), and while
  herdr reads its agent `working` (`next`: `routr wait`), `blocked` (`next`: read and answer it with herdr) or in a
  state herdr does not name. Then, with a worktree whose open workspace holds the worker's pane (`herdr pane list`,
  `herdr workspace list`): it leaves the pane and removes the worktree as `--path` would inside herdr, through `herdr
  worktree remove --workspace`, which closes the workspace and the pane with it; a check that fails before the removal keeps worktree,
  pane and worker (a removal that then stops part-way, as above, can have closed the workspace and the pane; the worker's record stays), and so does a last look, right before the removal, that finds the worker's terminal in another
  workspace by then (`next`: close that pane, then cleanup again). It refuses when herdr does not say which workspace
  the pane is in (`next` looks again). Otherwise (no worktree, or a pane that has left its worktree's workspace): it
  closes the pane when routr opened it, as `--pane` closes one, so refused while a command runs in its shell besides
  the shell itself, and only while both of that path's looks find the worker's own terminal in it ("<pane> no longer
  holds the worker's terminal: it changed hands since it was looked at" otherwise; `steps` adds `pane`). A pane named
  with `--pane` at launch is left as it is, with a `pane` step saying so and a `do` step with the `herdr pane close`
  template; when that worker has a worktree, it refuses instead (the pane is outside its worktree's workspace and
  routr did not open it, so removing the worktree would leave it running). A worktree is then removed as above. A terminal already in no pane
  is a `pane` step saying it is gone. Then it removes the run folder. A `--dry-run` closes and removes nothing.
- Inside herdr, `--worktree` and `--path` check pane workers whose records name the worktree or its folder as their
  working directory. Only a known different herdr session excludes a worker. A worker whose session is uncertain
  still counts as using the folder. Cleanup refuses if it cannot verify the session or terminal, or if the set of
  matching records or their contents change during the check. When the current session cannot be identified,
  retry from the worker's herdr session.
- Cleanup also refuses if a worker's terminal is in a pane outside the worktree's workspace. Removing the worktree
  would leave that worker running. `next` gives the `herdr pane close` template, then cleanup again. Routr checks
  before planning a dry run or removing a copy, and again before removing the worktree.
- `--pane` refuses if the pane cannot be matched to a listed workspace. The `pane` entry in `unavailable`
  marks the missing check. Cleanup keeps the only pane of a linked worktree and refuses a pane that moved to another workspace during the check.
- `--pane`, and `--worktree` or `--path` inside herdr, also remove the run folder of a pane worker of this herdr
  session whose terminal (by herdr's id for it, never by the pane's id alone) was in the pane closed, or whose worktree
  or folder was the worktree removed. Cleanup keeps a record that changed before it could be removed. Once the
  run folder is removed, the name is free again, and no wait reports it lost. Not the worker `--worker` itself is finishing, whose folder that command
  removes.
- Before removing a run folder, cleanup attempts to close its linked run in the launch's ledger: the row's one
  closing line. It uses `end: "cleaned_up"` and the current time, unless the folder's notes hold an earlier stop or
  loss that no later counted send follows: that end is then the run's, with its own time. A worker stopped and then
  resumed by a send did not end at the stop, so its row ends at cleanup. A row that already has a closing line gets
  no other. A dry run or refusal appends nothing.
- That closing line also holds `observed.used`: what the worker's harness says its session used. When the run's
  row is still open, `cleanup --worker` asks the harness itself, after its own checks say the worker's harness has
  ended and before the folder goes, and a `used` step says that it asked or why there is no count. A headless
  Antigravity worker's harness is asked nothing: Antigravity's own output says, when a turn finishes, what the
  conversation has used so far, the worker's holder keeps that with the turn, and cleanup puts the last turn's in
  the row, when every turn of the worker finished with one, in the one conversation; the `used` step says that it
  was kept. It is
  `{ covers, counts }` or `{ missing }`:
  - `covers`: `session` (Claude Code: every model call of the session, its subagents' and the harness's own
    included; Grok Build: the session by model, a subagent's call included in the one run measured) or `thread` (Codex: the worker's own thread; a subagent runs in a thread of its own, which is not
    counted. Antigravity: the worker's own conversation; a subagent runs in a conversation of
    its own, which is not counted).
  - `counts`: one entry for each model the harness names, or one entry when it names none. `model` is that name, or
    null (none named, or a name that is not a plain word). The rest are whole token counts: `input` (all input),
    `cache_read` and `cache_write` (the parts of the input a cache served or stored), `output` (all output),
    `reasoning` (the part of the output spent reasoning). A kind the harness did not give is absent. They are
    counts, never a price, and counts from different harnesses or models do not add up to a cost.
  - `missing`: why there is no count, never a zero. `no_reader` (routr has no read for this worker: Kiro, and Antigravity in a pane or a
    tab, where routr reads no output of it), `no_session` (routr holds no session id it can prove is this worker's: a pane
    worker, but for the one case under "A pane worker" below, a terminal worker whose session was not found, a headless worker whose harness never named one), `signed_out` (the harness's sign-in check did not say it is signed in: signed
    out, not installed, or not answering; so it is not asked), `shadowed` (a command or skill of your own named
    `usage` in Claude Code's folder stands in for `/usage`, so it is not asked; or something that check by name did
    not see ran in its place and took a turn, which is not counted), `no_answer` (the harness did not answer in
    time, could not be started, ended before it had answered, answered with more than routr reads (Grok Build: 16 MiB), or routr could not make the folder it runs in or use the
    worker's account folder here),
    `refused` (it answered with an error, or not for this session: one it does not know, one another process still
    writes, an answer that names another session), `no_count` (it answered for the session with no count: Claude Code has none while that session's
    harness still runs; Codex sent none before its two replies were in; Grok Build said it recorded no usage for it; a headless Antigravity
    worker had no turn, or one of its turns, the last or an earlier one, did not finish (stopped, failed or lost) or
    finished with no usage in its result, as every turn an earlier routr kept did: a total may leave such a turn
    out, so none is given; or its last total was all zeros. A message that never started a turn, because
    Antigravity could not be started or was never handed it, is no turn and takes no count away), `invalid` (what it gave is not a count the
    row keeps: not whole numbers, a part above its whole, a kind that is there and is not a number, more models
    than a row holds, for Grok Build models that do not add up to the session's own total, or for Antigravity a total
    that does not add up, is below one an earlier turn of the worker gave, or was said of another conversation than
    the worker's).
  A pane worker is asked only when three things hold. Its record holds `pane_session`, the session id its launch
  started the harness under (see "A pane launch's worker record": Claude Code and Grok Build take one from routr;
  no record keeps one for a session a second run was started in). Cleanup looks while the agent is still there,
  before it closes the pane or removes the worktree, and herdr names that same id as the session of the agent in
  the worker's terminal (`pane get`'s `agent_session`). And this cleanup then closes the pane itself (state
  `closed`), or removes the worktree whose workspace holds it (state `removed`).
  Otherwise the row says `no_session` and nothing is asked: herdr names another session (the conversation was
  cleared or started again in the pane) or none (Grok Build gives herdr none) or does not answer, the pane was one
  routr did not open and leaves open, the harness had ended there, the pane was gone or went before the close, the
  worktree was already gone, or the record holds no id.
  The read is Claude Code's own `/usage` on the session resumed as a fork that is not saved, with your hooks and MCP
  servers off, in a private folder under the system temp folder, removed after when it is empty and still the one routr made; and for Codex a new
  app-server, with your apps, plugins, hooks and the MCP servers your config names turned off for that run (those with a table of their own under a plain name; one under a
  quoted name or in an inline table is not seen, and starts), asked
  to resume the thread, with no turn; and for Grok Build its own `grok usage <session id>`. For a headless Antigravity
  worker nothing is run and no sign-in is checked. None writes to the
  session, and none calls a model
  unless something of your own stands in for Claude Code's `/usage` that the check by name cannot see. For Codex that is what was
  measured on threads with full permissions, which routr asks for whenever it starts a Codex worker; resumed, a
  thread that ran in a sandbox had one line added to its session file by Codex (`docs/guarantees.md`, "What a run
  used"). The harness is run where
  the worker's own ran: its extra account, or the config folder its launch saved (a terminal worker's), else this
  command's own environment; Grok Build always in this command's own, where a session kept under another home folder
  (`GROK_HOME`) is one it does not know (`refused`, or `signed_out` where this one has no sign-in). The read is cut at 12 s for Claude Code and 8 s for Codex and for Grok Build; a sign-in check with no
  recent answer kept can add its own wait before it. It never fails cleanup. A dry run or a refused cleanup asks
  nothing. With `ROUTR_NO_USED_READ=1` set nothing is asked, an Antigravity worker's kept total is left out, there is no
  `used` step, and the row has no `used` at all, as a row closed by an earlier routr has none. The other ways a pane worker's run folder goes (`--pane`,
  `--worktree`, `--path`, a launch that takes an ended worker's name, and a launch whose record replaces an earlier
  one's) ask no harness: the row says
  `no_session`, or `no_reader`.
- Successful `--worker` removal of a linked run that awaits judgement (a launch with a task and no judgement yet) adds
  warning `run_unjudged` ("this run has no verdict yet") and a `kind: "do"` step with the short record template,
  including its custom ledger if supplied. A worker left ready without a task has nothing to judge and gets neither.
  Cleanup continues.
- Used when given: `--cwd` (default `.`), `--delete-branch`, `--dry-run`.

Modes and `state`:

| mode | states |
|---|---|
| `--pane <id>` | `closed`, `absent`, `planned`, `refused`, `failed` |
| `--cwd` with no worker named: list | `listed`, `failed` |
| `--worktree` or `--path`: remove | `removed`, `absent`, `planned`, `refused`, `failed` |
| `--worker <name>`: a worker's worktree, a pane routr opened for it, then its run folder | `removed`, `absent`, `planned`, `refused`, `failed` |

`ok`:

| case | `ok` |
|---|---|
| `closed`, `removed`, `absent` | true: the worker's pane or worktree is gone, or was not there |
| `listed` | true when the list was made, whatever it holds |
| `planned` (dry run) | true: a real run would remove or close it now |
| `removed`, but the branch kept (`--delete-branch` on an unmerged branch) | true; `branch.deleted` is false and `warnings` says why. The branch is extra to the worker. |
| `refused` | false, no `error`, including a partial run: files copied in at launch were removed, then a later check refused the worktree (its `steps` show both) |
| `failed` | false, with `error` |

`headline`: `routr: removed <path>`; `routr: closed <pane>`; `routr: nothing to remove: no worktree <name>` (or `no
pane <pane>`); `routr: would remove <path>` or `routr: would close <pane>` (dry run); `routr: N worktrees, M can be removed now`; `routr: kept <path or pane>: <why>`;
`routr: cleanup failed: <error>`.

Shared fields: all six. `unavailable`: a `pane`, `worktree` or `terminal` entry when a refusal comes from a read cleanup
could not make. `warnings`: a branch git kept, the repository's other worktrees when the named one is absent. `next`: what to
do about a refusal, the command that removes a worktree instead of closing its only pane, the list's removal template.
A refusal's reason, and so the headline, is routr's own sentence: "git refused `worktree remove` for <path>",
"<pane> is running 2 commands besides its shell", never
git's or herdr's text or a process's name ("Text from outside routr").

Own fields: `state`, `steps`, `ran`; `cwd` (worktree modes); `pane` (pane mode); `worktrees` (list: each `{ branch,
path, workspace, detached, removable, why? }`); `worktree` `{ branch, path, workspace, detached }` (remove mode, once
found); `branch` `{ name, deleted }` (removed, when the worktree had one).

## wait

Waits for workers, wherever they run. Changes nothing of yours; it writes, in each worker's run folder, the highest turn it has
reported and the last state it gave notice of, so a later wait reports only what is newer. For the same worker
record, it also appends the time of each newly reported terminal or pane turn and the first `lost` notice to
`observed.jsonl`. The turn time (`by: "seen"`) is when wait first reported that turn, an upper bound because herdr
and the Herdr app report state without a timestamp. For a pane, wait counts a turn at an idle reading. For a tab,
it uses the completed-turn count in the core's reading. A pane turn is marked `outside: true` when herdr's state
sequence advanced with no turn owed and no uncertain submission. Headless ledger turn times come from the holder
when cleanup closes the row. A turn marked `no_finish` (lost with the holder) or `not_started` (a message
that never started a turn) contributes no turn time, even when the state carries a timestamp.
Wait writes no ledger line. The OpenTelemetry queue exception still applies when export is on.

**Listening for mail.** Add `--mail` in a lead's shell in a Git checkout. As with `routr inbox`, the
command finds or creates this lead only in the current project. It refuses a worker shell, ambiguous
or missing session, missing project or an unavailable mailbox. It listens even without
workers and returns on unread mail, including mail already waiting, or on the worker news below.
A listener keeps waiting when workers go idle without news. It checks again each time for workers
the lead has launched or sent another turn since it started. With `--name` it follows only those names,
including later turns, and the same project inbox. Without `--timeout` a listener has no deadline.
After registration it retries a temporary mailbox read failure for up to two seconds or until the
deadline, whichever comes first. One that lasts longer ends the listener with `ok: false` and an `error` that
says the team's mail could not be read and to check `routr team`, then listen again. Ending or clearing the session revokes the registration.

A listener ends with `ok: false` and an `error` once it sees that a process above the one that launched it has
gone: the harness, or whatever started that. Until it sees this, a sender can still be told `listener`. Its answer
could reach no one, so it lists no mail, reports no worker news and marks neither as said. A lead whose session
still runs listens again. A worker wait registered with this lead's team follows the same rules.

Some waits cannot tell whether their session still runs. The system may not say what is above the command
(Windows, a sandbox that refuses `ps` on macOS, a container's boundary). There may be a single process between it and the
system's first, such as a shell whose harness had already gone. Or the process that launched it may have exited
while those above it stay. Such a wait runs on and answers as usual, but its renewals do not count as activity by
the lead: `last_seen` stays, and once the lead shows as stale the wait stops renewing. Within 90 seconds
the roster drops `listening` and senders no longer get `listener`, until the lead's next command, tool call or hook.

When background completion is known not to start a turn or its effect is unknown,
`where.listener` warns that the listener may not start a turn. Where routr could confirm this lead's
terminal and its harness takes a notice, senders can give notice in that terminal. Otherwise the
warning directs the lead to `routr inbox`. A sender can also queue a reminder for a Codex lead
without a known terminal. The wait still runs.

On mail, `messages` contains the same entries as `routr inbox`, without text. The headline gives the number
of unread messages and `next` includes `routr inbox read <id>` for each one. Two listeners can return the
same message. Only a read or acknowledgement clears unread mail while it remains open.
Even with mail already waiting, the listener checks its workers. It reports new turns alongside mail
and gives a repeat wait in `next` for workers still running. Mail alone can return `idle` with no worker rows.
A timeout with no workers and no mail returns `none`.

Use `--name <name>` once per worker to follow specific names. The default follows this lead's workers
with pending work or news, as described below. `--timeout <duration>` defaults to `90s` without `--mail`.
Give a whole number with its unit (`ms`, `s`, `m` or `h`), such as `90s` or `50m`. The one exception is
`0`, which looks once and returns. For other bare numbers, the refusal shows the valid ways to write
them in seconds and milliseconds, or just milliseconds for a number too large in seconds. Other
spellings such as `1e3` and `1.5s` are refused with examples. In a foreground call, stay under your
shell tool's command limit (2 minutes by default in Claude Code). A name with no worker is refused (`error`).

`state`: `finished` (a watched worker has a turn not reported before, or has newly `failed`, `stopped`, `lost`,
`no_task` or become `unreachable`, or a terminal or pane worker newly `needs_input`: each said once per holder generation, a question once per turn), `running` (no turn is new and a watched worker is still running when mail arrives, the timeout passes, malformed data requires inspection or a team worker asks a question), `idle`
(no turn is new and nothing watched is running), `none` (no worker to wait on), `failed` (refused). A team worker's question (`questions`, below) returns the wait in any of the first three and does not change which it is. A worker whose
state is `unreadable` is waited for as one running: unnamed, it is watched; at the timeout, `running`, and the headline
names it with `(its state could not be read)`. When the worker record has invalid fields or its saved turn
history is malformed, `wait` returns immediately. With no other news or questions the result is still
`running` with the same unreadable-state headline. The worker remains `unreadable` because it may still be running.
A parsed record still scopes an unnamed wait to the saved session or launch place even when other fields are malformed. Both `workers` and `wait` give an inspection step. Any suggested repeat wait covers only other pending workers.
`watch` reports the malformed data and stops.

`ok`: true unless refused; the exit status is 0 either way, so a script reads `ok`. `headline`: `routr: <name> finished a turn` (or `finished N turns`, or `<name> <state>` for
a notice, `<name> needs input` for `needs_input`). A turn that did not finish is said by its outcome, never as finished (a worker that has itself ended, such as one `failed`, by its state):
`<name>'s turn N failed` (`ended without finishing`, `did not start`, `was stopped`), after any finished ones
(`<name> finished a turn, turn 2 failed`). Each is joined with `; `; `routr: still running: <names>`; `routr: nothing running: <name> <state>, …`; `routr: no
worker to wait on`.

**Whose workers a wait with no names covers.** For a team worker, the lead's address in the launch
project must own that run. A lead that keeps its address across a Claude Code `/clear` keeps its team
workers. Resuming the original name separately does not give them back to the original shell.

Without a team owner, the launching harness and session must match the shell. An isolated worker
stays with the original session after a clear. The successor can follow it by name.
Launch saves their digest even for an isolated worker or a launch outside Git. Older headless and terminal
records can carry the session name in the leading conversation and worker-name pair routr wrote in
`BAGGAGE`. Those match by session name alone. A shell without a single lead session matches neither.

For records without a session, the launch place decides. From a herdr pane or core terminal, a wait covers
workers launched from there, plus pane or terminal records without a place. The place is `HERDR_PANE_ID`
and the herdr session named by `HERDR_SOCKET_PATH`, or `HC_TERMINAL_ID` and the core named by
`HC_TERMINAL_SOCKET`. Headless launches have no pane or terminal. Outside both, a wait covers all records
without a session. An unreadable record is checked from any place. A reused place can include an earlier
lead's workers under this fallback.

`elsewhere` lists other workers by name. Their news stays for their lead. With only other leads' workers,
a wait without mail returns `none` and the headline says how many were launched elsewhere and names them.
A named wait follows exactly those names anywhere, leaves `elsewhere` empty and can take another lead's news.

A launch replacing a worker under the same name records its own session and place. An unnamed wait
checks ownership again before each look and before reporting, moving a name it no longer covers to
`elsewhere`. A launch can still land between a check and the write it guards, such as a pane turn count.
No lock spans a whole look and launch.

A [team worker](#team-workers) that asks its lead a question returns the wait of a lead that watches it, once
for each question, while the worker goes on with its turn: `state` is what the watched workers are doing
(`running` while the asker waits inside its turn, `finished` when a turn also ended, `idle` when the asker's
turn had already ended and been reported), `questions` lists `{ name, message_id }` (the worker and the message
id, never its text), the headline says `<name> asks you a question`, and `next` has a `do` step naming the
commands `routr inbox read <id>` and `routr message --reply <id> --task-file <file>`. Run those commands
in the launch project. A worker wait without `--mail` works from any folder. It looks for questions in each watched worker's recorded team project
(older records use the worker's folder). Checking a worker never creates a lead. Where its session already leads that team, it
refreshes the lead when it starts watching a set of runs, and takes the lead's mail back if its tool server dropped while it
waits. It checks for questions once a second. Where a background command ending starts a turn, the
wait records in the team store that it reported those questions and messages, as listing the inbox
does: they continue no turn, and the note at the next prompt stays. Elsewhere a shell wait may
finish in the background without reaching the lead, so it records nothing.
It keeps the ids it reported beside the turn it reported, in the worker's run folder, for as long as each question is open: a question is said once
to one wait at a time, and two waits on the same worker run at the same moment can both say it. When its last
look could not read the team's mail (the team store was busy, or a sandbox around the command keeps it from
routr's state folder), `unavailable` has `{ part: "team", code: "unreachable", why }`: a question may be open
that the wait did not say, and `routr inbox --open` lists it.

Own fields: `where` ("What every answer says"), `state`, `elsewhere` (list of worker names, always present; above), `questions` (list, always present; above), `workers` (each as `workers` prints it, plus `gen`, the holder generation, and `turns` holding
only the turns reported now: `{ turn, outcome, report, delivered }`; `outcome` is `finished`, `failed`, `no_finish`
(the process ended without finishing the turn), `not_started` or `stopped` (a turn still running is not reported);
`report` is a path or null;
`delivered` counts messages that went into that turn: for Grok Build, Antigravity and Kiro, and Codex once a turn has ended, the turn the message started, not the one running when it was sent.
`uncommitted` is the number of changed tracked files and new untracked files in the worker's recorded worktree,
excluding untracked files identical to the main checkout's as in cleanup. It appears only when the count is positive
and wait reports an ended turn or a new `failed`, `stopped` or `lost` notice. It is a count taken just after wait
looked at the worker, not of the turn: a turn that starts in between can add to it. Wait skips the check when it saw
a later turn `working` or `starting`, and leaves the field out when the worktree is gone or Git has not answered in
about a second).
A report keeps the harness's turn text up to 1 MiB (Claude Code: its result text; Codex: its final answer or last unphased answer; Grok Build: its last text-bearing assistant message or the result; Antigravity: the result's response; Kiro: the text after its last tool call). A
turn can end without one. `next`: for each new report a `do` step with the `routr check` template on its path, and
for a turn without one a step to look at the worker's work yourself; for each worker with `uncommitted`, one
`run` step after its report or the step to look at its work, with `git -C <worktree path> status --short --untracked-files=all` to inspect
the files before judging or sending the worker back; a step for a worker that is `lost` or has a
process group left; a step saying background commands may start another turn; `routr wait` again (run) for the
workers still running. Inside a sandbox that names itself, `warnings` says the sandbox may hide a worker's channel.
Where a worker's channel refuses this wait while its process is there or out of sight, `warnings` says that of the
worker and `next` says to run the wait outside any sandbox, each time, and a headline with no worker running reads
`nothing seen running`.

For a worker in a herdr-core terminal, routr asks `hc get <t> --json` on each look. Status
`working` is pending; after a successful send, an idle reading at or before the turn hc said that send started is
pending too. Any other status returns. Its `turn` is hc's turn counter and each newly counted turn has
`outcome: "finished"`, `report: null` and `delivered: 0`. `next` for it is `hc read <t> --lines 200` (run): terminal
text never enters output or a report file. Its wait row includes `backend: "terminal"` and the saved `terminal`
address, beside the common worker fields; its `session` and `session_missing` are as `workers` gives them. Status `error` is state `failed` and is a notice. A terminal at a question
is state `needs_input`, a notice, with `why`: status `blocked` ("<harness> is waiting at a question."), or launch's
rule for a question the harness reports nothing for: hc's `reported` is false, the runner's `run.json` records the
harness started and not ended, and 20 seconds have passed since its `started_at` (the same sentence as launch's
`needs_input.why`; launch counts its 20 seconds from its own first look). It is news once for each turn it comes at. The headline says `<name> needs input`; because entering the question can advance hc's counter, the
same answer can report a finished turn (`<name> finished a turn and needs input`). `next` is `hc read <t> --lines 200`
(run), a `hc keys <t> <keys>` template (before its first turn and any send, with the orchestrator guide's startup-input
rule, as at launch; later, to answer within the task's scope or ask the user), and `routr wait --name <name>` (run). A
later wait without `--mail` that watches nothing still running, while it still sits at a question already reported, returns at once
saying `<name> needs input` again, with the same steps; with a worker still running, it waits for that one and then says the question
again. At turn 0
with no send and no question, status `idle` or none is state `starting`, which is pending: once a startup question is
answered, hc reports idle at turn 0 until the harness takes up its prompt. A wait that times out on it says the worker
has not started its task yet. Its program finishing is the existing `stopped` notice; its terminal disappearing
is the existing `lost` notice, with `routr cleanup --worker <name>` in `next`; an unknown hc reading is `unreachable`.
Each notice is reported once. An unnamed wait includes every terminal worker it covers ("Whose workers a wait with
no names covers", above), including an
idle one, because its current status and turn are known only after the hc look. `workers` keeps its terminal row and
states unchanged.

For a worker in a herdr pane, routr finds its terminal on each look as `workers` does (below), with `herdr agent get
<pane>`. herdr's status `working`, or one herdr does not name, is pending. `idle` or `done` is state `idle`. `blocked`
is `needs_input`, a notice, with `why` "<harness> is waiting at a question.", news once for each turn it comes at and
said again by each later wait, as for a terminal worker; `next` is `herdr agent read <pane>` (run), a `herdr agent
send-keys <pane> <keys>` template, and `routr wait --name <name>` (run). `turn` is routr's own count, kept in
`pane.json` in the run folder and advanced only by a wait, at an idle reading, by one: when routr handed over a task
or a message since the last turn counted, or when herdr's number for the agent's state (`agent get`'s
`state_change_seq`) is greater than the number routr last noted at an idle reading, which is a turn started without
routr (a prompt sent with herdr, something typed into the pane). Both at once are one turn, and several turns between
two waits count as one. routr notes that number when it counts a turn, at launch when the agent sat idle then, and
otherwise at the first wait that reads it idle: a turn started without routr before any of those is not seen (a
worker stopped at a startup question that was then prompted with herdr and not through its launch reads `no_task`). A count
that could not be written to `pane.json` is not reported, and is counted again at the next look. Each newly
counted turn has `outcome: "finished"`, `report: null` and `delivered: 0`, and `next` is `herdr agent read <pane>`
(run): a pane's text never enters output or a report file. Its row includes `backend: "pane"` and `pane`, the pane its
terminal is in now; `session` is null. A worker that has not been sent its task (nothing was submitted to it and no turn
is counted: it was launched with none, or its launch stopped at a startup question) is not `idle` when herdr reads it idle but
`no_task`, a notice, with `why` "<name> has not been sent its task." and `next` the read step and a `do` step with
the template `routr launch <the same flags> --pane <pane>`: its task goes in through the launch step its launch gave,
which wraps it. At a question it is `needs_input` with `why` "<harness> is waiting at a question before it has its
task.", and `next` is the read step, the `herdr agent send-keys` template under the orchestrator guide's
startup-input rule, as at launch, and that launch template. A pane with no agent left is the `stopped` notice, with the read step and
`routr cleanup --worker <name>`; its terminal in no pane of this herdr session is the `lost` notice, with `routr
cleanup --worker <name>`; a worker that cannot be seen (herdr not answering, another harness in its pane, a wait run
outside herdr or in another herdr session) is `unreachable`. An unnamed wait includes a pane worker only when it runs
in that worker's herdr session, and, run from a pane, only when it covers that worker ("Whose workers a wait with no
names covers", above).

## send

A correction or follow-up for a worker launched with advice; the original advice and rules carry
over. The message is the text given, with the report reminder appended. A headless worker's message is at most 3 MB.
For any backend, a successful `delivered`, `queued` or `resumed` is noted with its time in `observed.jsonl` if
the worker record is still the same, with what its lead said it was. A refused or unconfirmed send adds no send observation. When a headless stop
reports dropped messages, routr subtracts them from these notes when it counts rounds. A queued message lost with
its holder without a stop is still counted. A send noted after a stop resumes the same run: the stop is then not how the run
ended, and its one closing line, written when cleanup removes the folder, holds what followed.

Inputs: required: `--name`, `--kind` and one of `--task` or `--task-file`. `--kind` says what the message is: `fix`
(work that came back short, going back to be put right) or `other` (anything else); send refuses without it, as routr
cannot tell them apart. Used when given, with a fix only, and only together: `--call` (`design`, `edge-case` or
`defect`: what the lead takes the fix to be) and `--why` (its reason: whitespace is folded to one line, at most 500 characters). Refused (`error`): an unknown worker, an empty or too
large message, the subscription turned off; and when a new holder must start: a worker whose process does not answer,
a process group of its still running, a sandbox it can see, a worker with no session to resume, the harness not signed
in, and a worker whose `worker.json` or `state.json` is there and cannot be read (whether it has a session, or a
process group still running, is then not known. The `error` names the file. Retry temporary read failures.
For malformed fields or turn history, `next` gives inspection and manual recovery steps). A holder never starts over a file it cannot read; send then says so.

**The checkpoint.** routr counts the fixes the worker's work has been sent: those delivered to this worker, less any a
stop dropped, plus those its launch took over (`launch --takes-over`). When the fix about to go would be the third or
a later one and has no `--call`, nothing is sent: `state: "refused"`, `message: { code: "refused", why: "call_needed" }`,
and `next` puts the question (is the design wrong, is it an edge case, is it a real new defect), with the same command
as a template, and names `--takes-over` for a worker that replaces this one (with `--ledger` when this run's row is not in the default one). From the fourth, it also asks the lead to
read the code and check the design first. With a call and a reason the fix goes, whatever the call is and however many there were:
routr has no opinion on either, and sets no limit. It is asked before the message or the task file is read. When routr
cannot tell every fix (a send noted by an earlier routr, notes it cannot read, such a count taken over) it counts
those it knows and warns `fixes_unknown`, as it does when it could not note the fix it just sent. The question is asked
on the count as the send starts: a fix sent while another is still on its way is checked without it, and both are in
the count after. A fix routr could not note, or notes someone deleted, are missing from later counts.

`state`: `delivered` (into the running worker. Claude: written into its input, `message.code` `handed_to_harness`, not
proven read. Antigravity and Kiro, between turns: written into its input, or Kiro's `session/prompt` written
(`handed_to_harness`); it starts a turn of its own. Grok Build: never, as each turn is a process that has read its whole input. Codex: taken by its app-server, `accepted`: steered into the
running turn, or, once that turn has ended, started as the next turn in the same process), `queued` (the holder keeps
the message in memory, at most 8. For Antigravity and Kiro while a turn runs, or older messages still wait
(`message.why` `next_turn`): handed over as each turn ends, one turn per message, in the order sent, in the same
process. Otherwise (always for Grok Build, whose input closes once its task is in) when the harness's input had closed: once that process has exited the holder starts a new one
resuming the same session with it. When the process exits with messages still kept, a new one resumes with them:
Grok Build, Antigravity and Kiro run each as a turn of its own, in the order sent; Claude and Codex take them together as one
turn, whose `delivered` counts them. Something of its process group still there as it exits is looked at again for up to
2 seconds before the messages count as not started. A process that ended before it took its task, or a session that cannot be resumed, is not resumed: Grok Build, Antigravity and
Kiro give each kept message a turn of its own, `not_started`; Claude and Codex one `not_started` turn for them all. Lost if the holder dies first; dropped by a stop, which says how many), `resumed` (a new holder resumed the session with it: `prompted`), `refused` (the holder did not take it:
`message.why` is a fixed code, such as `no_session`, `stopping`, `queue_full`, `harness_ended` when the resumed
harness ended before taking it, `harness_refused` when Codex said no or Kiro would not load its session, `not_started` when Codex or Kiro had not started the
task's turn within 30 seconds, or `not_written` when its input would not take it), `unknown` (handed over and no answer came: whether it
was taken is not known, and it is never sent again on its own; `no_reply` when Codex ended before answering;
`headline` `routr: whether <name> took the message is not known (<why>)`), `failed` (refused input).
A terminal worker: `delivered` (`handed_to_harness`: hc typed the pointer to the message file, sent with hc's `--if`
for the status routr just read when that is idle or working), `refused` with nothing sent and `next` to read and answer
the question (`hc read`, `hc keys`) when its harness has yet to report status or reports `blocked`, or when hc itself refuses (`blocked`, or `unavailable` while its
terminal is still starting), and `refused` "nothing was sent" when its terminal could not be looked at, is not this
worker's, or has ended. `unknown` only when hc was asked to send and its answer did not say.

`ok`: true for `delivered`, `queued`, `resumed`. Own fields: `state`, `name`, `message` `{ code, why? }`, `fixes`
`{ count, calls, all }` (the fixes routr has counted, this one among them when it was taken; the lead's calls on them,
in order; and `all`, false when there may be more than routr could count; null when the send was refused before routr
looked). `warnings`
names each trace-context carrier saved with the worker that is now outside routr's limits, or saved as anything but
a non-empty string (its run folder changed since launch), with launch's fixed warning: a holder this send starts
withholds it. `next`:
`routr wait --name <name>` (run); for `unknown`, `routr workers --name <name>` (run) to look before sending again.

For a worker in a herdr pane, routr finds its terminal as `workers` does, then runs `herdr agent prompt <pane>
<message> --wait --until working --until blocked --timeout 15000`, once; the message is that command's argument, as a
pane launch's task is, and is in no output. `state: "delivered"`, `message.code: "handed_to_harness"`, when herdr saw
the agent working or at a question after it: a turn is then owed, which a wait reports when herdr next reads the
agent idle. An agent already working takes it into the turn it is in, or as the turn after. `state: "refused"`, with
nothing sent: when herdr reads the agent `blocked`, or refuses the prompt itself for that (`agent_blocked`), with
`next` to read and answer the question (`herdr agent read`, a `herdr agent send-keys` template); when its pane has no
agent or its terminal is in no pane (`message.why` `ended`, `next` `routr cleanup --worker <name>`); when it cannot be
seen; and when its record was replaced. `state: "unknown"`, `message.code: "unknown"`, for every other answer of
herdr's (it typed the message and did not see the agent start in time, it refused the prompt for another reason, or
the call failed), as routr cannot tell whether it arrived: `next` is `routr workers --name <name>` (run) and the read step, and routr
never sends it again. A delivered message's headline is the one a headless Claude worker's has ("written to the
running worker's input (not yet proven read)"). A message that, with the report reminder routr appends, is over
30,000 bytes is refused (`error`): it is one argument of the `herdr` command, and that bound holds on every system.

For a worker in a herdr-core terminal, routr first asks `hc get <t> --json` and checks the terminal's
`routr.worker` label against the record's id. It writes the whole message to an owner-only file in the run folder, then
runs `hc send <checked address> "<pointer to that file>" --json`; neither the message nor terminal text is in argv or
output. The hc turn in a successful answer is kept in owner-only `send.json`, so wait follows the turn the send started; not when hc says
no turn started (the message may have been pasted and not submitted), and a write that fails is not reported.
The message files and `send.json` remain in the run folder until `cleanup --worker` removes it.
Success is `state: "delivered"`, `message.code: "handed_to_harness"`. hc refusing because the program is at a question
is `state: "refused"`, `message: { code: "refused", why: "refused" }`; `next` says to read and answer the question with
hc. No answer or an unreadable answer from the send itself is `state: "unknown"`, `message.code: "unknown"`: whether hc
took the pointer is not known. If the lookup failed, the identity did not match, the record was replaced, or the
terminal was finished or gone, hc send was not called: `state` is `refused` and the headline says nothing was sent.

## workers

Each headless worker as its holder last recorded it, checked against whether its channel answers. With export off,
changes nothing but the kept session id of a terminal worker, once found. The exit status is 0 also when `ok` is false.

On every backend, a worker whose run folder holds its launch decision has `level` with the same
`{ advised, chosen, why }` as at launch. A worker whose pane launch ended `needs_input` has no `level`
until the rerun takes the task. The headline adds `(advised <advised> → chose <chosen>)` after that worker's state.
A later `record --level` changes the judgement only.

Inputs: used when given: `--name` (repeatable). Own fields: `where` ("What every answer says") and `workers`, each `{ name, kind, model, effort, level?, cwd, state,
turn, seconds_since_event, last_tool, tasks, queued, session, report, carriers_withheld?, harness_group? }`.
`carriers_withheld`: the names of trace-context carriers its holder last withheld from the harness, because those
saved with the worker are now outside routr's limits; present only then, never a value. `state` is `starting`,
`working`, `waiting` (between turns: background commands running, a message queued, or the harness exiting), `idle`,
`failed`, `stopped`, `no_task` (its process started and no task came), `lost` (its process ended mid-turn without
settling: its channel refuses and its process is gone), `unreachable` (its channel does not answer, or, on macOS
and Linux, refuses while its process is there or out of this command's sight, as inside a sandbox: it may be
running, `warnings` says so and `next` says to run the command outside any sandbox; or a marker its holder writes, `gen-<n>.claim`, `.ready` or `.released`, is
there and cannot be read; a readable release is still taken as the holder's word. For such a marker, `send`, `stop`
and `cleanup --worker` name it and say what to do if it stays so, as for an unreadable `state.json`), or
`unreadable` (its `state.json` is there and cannot be read, never shown as `starting`, which is a worker whose holder
has not written one yet; or its `worker.json` cannot be read, and then `kind`, `model`, `effort` and `cwd` are null:
never left out as no worker). On Windows a file another process holds or is replacing is read again for up to 100 ms
first. Invalid worker fields and malformed saved turns also count as unreadable. Inspect those files before
manual recovery. For a persistent read failure, follow the orchestrator guide. `last_tool` is one of the harness's own tool names (Claude's
tools; Codex's item types, such as `commandExecution` and `fileChange`; Antigravity's tools, such as `run_command`; Kiro's tool kinds, such as `execute` and `edit`; Grok Build's tools, such as `shell`, `read` and `search_replace`),
`mcp`, `other`, or null. `report` is the path of the latest turn's report that has one, or null. `tasks` counts Claude's background commands;
it is 0 for Codex, Grok Build, Antigravity and Kiro, which report none. `harness_group`: a process group it
recorded that still has members (a lost worker's harness, or a command that outlived it), on macOS and Linux. Every member of the group counts.
Never worker text. Inside a sandbox it can see, `warnings` says so.

A worker in a herdr-core terminal gets a row of its record and of where its terminal is, from `hc get` and its runner's
`run.json` (the reading `cleanup --worker` acts on): `name`, `kind`, `model`, `effort`, `cwd`, `backend: "terminal"`,
`terminal`, `session`, `session_missing` when `session` is null, and `state`.

`session` is the harness's own session id for this worker, only one routr can prove is its own: the id its runner
gave it as it started (Claude Code's `--session-id`, Grok Build's `-s`), or the one its
harness's record holds for its first message, which names its prompt file, named for this launch's record (Codex's
rollout, Antigravity's conversation transcript). A Codex session whose own record names the one it came from (a
subagent's, a fork) can hold a copy of that message and is never taken for the worker's; any other two sessions holding it name neither. A found id is kept in the run
folder for that record. It stays the id the worker started with, even when the harness later moves to a new session (`/clear`).
`session_missing` is a fixed code: `no_source` (Kiro keeps none routr can prove), `not_assigned` (its harness
takes its id from routr, and its runner has recorded none), or `not_found` (the harness has not written it yet; routr looks again on each read). The
states:

- `in_terminal`: live and labelled with the record's id; `status` is its harness's status word, or null. `next` has its
  `hc` steps.
- `finished`: its program ended and the terminal is still listed. `gone`: hc does not know it, and its runner recorded
  an end or is no longer running (a closed tab, a core that lost it). For both, `next` runs `routr cleanup --worker
  <name>`.
- `unknown`, with `why`: hc did not answer (within 3 seconds here), refused for any reason but "no such terminal", or
  gave an answer that is not a terminal, the address now names a terminal without
  the record's id (another one, or another core's), the runner's `run.json` cannot be read, or the runner still runs
  though hc does not know its terminal. `next` says what to look at; there is no cleanup step.

Reading `hc` never changes the terminal.

A worker in a herdr pane gets a row of its record and of where its terminal is, from herdr: `name`, `kind`, `model`,
`effort`, `cwd`, `backend: "pane"`, `pane` (the pane its terminal is in now), `session` (null) and `state`. The worker
is the terminal its record names (`pane_terminal`), in the herdr session its record names: routr asks `herdr agent get`
for the recorded pane and compares the answer's `terminal_id`, and when that is another terminal's, or no agent is
there, finds the terminal in `herdr pane list`. The states:

- `in_pane`: a pane holds its terminal, and its harness runs there; `status` is herdr's word for the agent. `next`
  has `routr wait --name <name>` (run), `herdr agent read <pane>` (run) and the `routr send` template; for a worker
  not yet sent its task, the read step and the `routr launch <the same flags> --pane <pane>` template instead.
- `finished`: a pane holds its terminal and no agent runs in it. `gone`: no pane of this herdr session holds its
  terminal. For both, `next` runs `routr cleanup --worker <name>`.
- `unknown`, with `why`: the command runs outside herdr, or in a herdr session whose socket path is not the record's
  (`next` is empty: it is followed from the session that launched it); herdr did not answer (within 3 seconds here;
  `next` looks again); the pane changed hands between routr's two looks (`next` looks again); herdr named no terminal
  for the agent there ("herdr did not name the terminal in pane <pane>, so whether it is <name>'s is not known"); or
  another harness now runs in its pane (`next` reads the pane, and says to close it yourself
  once the worker's harness has ended there). There is no cleanup step.

Reading herdr never changes the pane, and `workers` counts no turn.

## stop

Stops a worker. A headless worker is stopped through its own process. Inputs: required: `--name`.

`state`: `stopped` (the harness and its process group are gone), `still_exiting` (told to stop; the harness not gone
within six seconds, or any member of its group still there two seconds after it went, a stop
between two of its processes included), `absent` (not running), `lost` (its process is gone, or a group it recorded still has members),
`unreachable`, `unknown` (also when it is not running and its `worker.json` or `state.json` cannot be read, so whether
its harness's group still runs is not known. The headline names the file and says when no stop was attempted.
This also applies to an unreadable channel marker. A headless holder that answers can still be asked to stop.
Retry temporary failures.
For malformed data, follow the inspection and manual recovery steps in `next`), `failed` (refused). `ok`: true for `stopped` and `absent`. For `lost` and `unreachable`,
`warnings` says routr never stops a process by a saved id and `next` says what to look at; for `still_exiting` and
`unknown` from a temporary failure, `next` adds `routr workers --name <name>` to look again in a moment. Inside a sandbox it can see,
`warnings` says so, as for `wait`. A worker whose channel refuses this command while its process is there or out of sight (as inside a sandbox that names itself nowhere) is answered differently: `unreachable`, or `unknown` when its state cannot be read as well; `warnings` says it may be running in place of the saved-id warning, and `next` says to run the command outside any sandbox and has no cleanup step. Own fields: `state`, `name`. A stop drops messages the holder still keeps
(`queued`, including Kiro's held messages). When the holder reports a positive count, `warnings` gives the count
and the run folder gets a `dropped` note with `n` so those sends are taken back from the round count.
`next`: `routr cleanup --worker <name>` (run).

For a worker in a herdr-core terminal, routr asks `hc get <t> --json`, checks the terminal's `routr.worker` label
against the record's id, then runs `hc kill <checked address>`. Success is `stopped`; a terminal already finished or
gone, or gone by the kill, is `absent`; an unreadable lookup, another worker's label, a replaced record or another
failure is `unknown`, and nothing is killed without the identity check. A refused kill says nothing was stopped; no
answer says whether hc received the request is not known. The terminal is left for `cleanup --worker`, which remains
the final `next` step.

For a worker in a herdr pane, routr finds its terminal as `workers` does, then runs `herdr pane close <pane>`: herdr
has no other way to end what runs in a pane, so its screen goes with it. Success is `stopped`, and the headline names
the pane closed; a pane with no agent left, or a terminal in no pane, is `absent`. `unknown`, with nothing stopped:
the worker cannot be seen, its record was replaced, herdr did not close the pane, or routr did not open the pane (it
was named with `--pane` at launch), and then `next` reads the pane and has the `herdr pane close` template for the
lead to use. `cleanup --worker` remains the final `next` step.

A successful `stopped` for the same worker notes the end and its time in its run folder (`observed.jsonl`), and
writes no ledger line: the run's row is closed once, by the command that removes its run folder, which takes the
noted stop as the run's end unless a later counted send resumed the worker. Until then the row has no end.

## watch

`routr watch --name <name>` (required, once): a person's view of one headless worker, as text and not JSON. It prints
the worker's harness, model and folder, then a line whenever its state, turn, tool or background commands change and
when a turn ends, with that turn's report path; never the worker's text. It only reads, and ends with exit 0 once the
worker is cleaned up or another is launched under its name. A record it cannot read for a moment while it follows does not end it; one it cannot read at the start is exit 1. With
`HC_TERMINAL_ID` set it also sets the terminal's title to the worker's name and reports status over OSC 7501: the
state, the harness's name and the worker's name. No such worker: a line on stderr, exit 1.

A worker in a herdr-core terminal has its own tab, and one in a herdr pane its own pane: `watch` says so on stderr,
and exits 1.

## usage

What routr sees of each subscription's usage, and how dispatch would rank it, with no brief. A capacity view, never a
reassessment of work.

The unnamed capacity view reads the default ledger for the launch share only under the share conditions in
[dispatch](#subagent-and-dispatch).

Inputs:

- Required: none.
- Used when given: one subscription name (`claude`, `codex`, `agy`, `grok`, `kiro`, or an extra account's name,
  `<harness>-<name>`); `--level <basic|standard|strong>`
  (once, unnamed only, without `--background`); `--config`; `--headroom` (repeatable); `--json` (accepted, changes
  nothing); `--background` (routr's own refresh job, which no one reads, unnamed) with `--claim <token>` (the claim its
  starter marked on each subscription it reads: without it, or once a newer claim has taken a subscription, the job
  reads nothing of it, and it keeps each reading as it lands). Refused (with `error`) for an unknown flag, `--claim`
  without `--background`, a name with `--background`, a
  second name, a bad `--level`, or a name that is not configured (except `kiro`, which can be read
  unconfigured).

`ok`:

| case | `ok` |
|---|---|
| no name, or `--level`: the view made | true, also when some readings failed (each has a `usage` entry in `unavailable`; ranked `usage` is `live`/`given` with a number, `metered` or `unknown` without one) or a subscription is excluded |
| the ranking itself failed | false, no `error`; `unavailable` holds routr's `internal_error` entry |
| named `claude`, `codex`, `agy`, `grok` or an extra account | as no name, for that one subscription: these are read on every call, unless `--headroom` gives the number, and naming one narrows the view. A failed read is `ok: true` with its entry; a signed-out one is `ok: true` with it in `excluded`. |
| named `kiro`: a fresh reading taken | true |
| named `kiro`: the reading failed | false, no `error`; a `usage` entry in `unavailable` (with the last good reading `kept`, when there is one) and a `next` step to read it by hand |
| named `kiro`: not signed in | false, no `error`; it is in `subscriptions.excluded` with its `why` (the sign-in command), and nothing is read |
| refused input | false, with `error` |

`headline`: `routr: ` and `subscriptions.note` (`Your settings put <name> first for <level> work: …`, or `every
subscription that takes <level> work is at its reserve`; for a named subscription with room or room unknown, `<name>, seen alone: <its room>`), adding `; N readings unavailable`. Named `kiro`:
`routr: Kiro, 40% used, read now` or `routr: no fresh Kiro reading (<code>)`. An unranked view names
each actual exclusion (turned off, not configured, or not signed in) and its remedy; a fresh reading can succeed while
the subscription remains unranked. The headline includes that fact.

Shared fields: all six. `warnings`: config and input warnings; an account that is on and gets no work ("An account
that is on and gets no work", above); a reader that stopped working ("A reader that stopped
working", above); Kiro's leftover usage session; a named `kiro` that is not configured, so not ranked (also named in `subscriptions.excluded`). `next`, each step only in its situation ("Explanation or instruction"),
for plain usage, `--level` and a named subscription alike:

- an account that is on and gets no work: tell the user its reason, once in a session (before every other step);
- every subscription that takes the level is at its reserve: hold the work or ask the user (first of the capacity steps);
- no eligible subscription: hold the work, use an eligible subscription or ask the user. Only an unnamed view
  above basic with an exclusion due to work level offers choosing a lower level and refreshing with `routr usage --level`;
- no subscription is configured: tell the user routr is not set up (`routr setup`), and ask which subscription to use
  meanwhile;
- a reading failed, live or cached (a `usage` entry in `unavailable`), for a harness with a by-hand way: read it by hand
  and pass `--headroom <name>=<share left>` (an extra account's step names its folder);
- the ranking failed (routr's `internal_error` entry): read capacity yourself before choosing an account;
- a reader that stopped working: try it again with `routr usage <name>` (run);
- named `kiro`, when Kiro kept an empty usage session: remove it from Kiro's saved sessions;
- with `--level`, when there are candidates: start from `subscriptions.advised`, and keep the
  original dispatch advice for launch and record.

`[]` only when none of these applies: a plain view with nothing at its reserve and every reading made.

Own fields: `level`; `subscriptions` (the same object as `dispatch`'s, with `your_choice` drawn from `by_level` for that level; for a named subscription, its row alone, with no `share` and `advised` null);
named only: `subscription`; named `kiro` with a fresh reading: `reading`, the harness's own numbers for a
person to check against its CLI output (`{ plan, credits_used, credits_limit, used_pct, resets_at, unrecognized_lines?, headroom }`).
Grok Build reports its percentage and reset through the standard ranked window. An unfamiliar period is `unknown`.

## board

What only routr knows, for one project, in one answer: `routr top` draws it for a person, and any agent can read
it. A reading command: it changes nothing of the user's, calls no harness, and answers within milliseconds.

- Used when given: `--cwd <folder>`: the project, by the git repository that folder is in (a worktree counts as its
  repository), or the folder's own name outside one: routr's rule for a ledger row's project; omitted, every project on
  this machine. `--config`. Refused
  (`ok: false`, `error`): `--cwd` with no value, given twice, or not a folder; any other flag or argument but `--json`, which changes nothing. A given
  `--headroom` is not used, and a `headroom_unused` warning says so.
- `project`: that name, or null. `level`: `basic`, the work the room is ranked for, so no account is left out for its
  `hardest_work`.
- `subscriptions`: exactly `usage`'s ranking, from each subscription's last good reading kept by any live read
  (`dispatch`, `usage`, `doctor`, `setup`), aged to now: `age_sec` says how old, and a window that has reset since
  counts as reset. A reading a day old or more, or past the time its source can be trusted for, is too old to use: its room is unknown, with its age and a note
  saying so, and no failed read (no read has replaced it; board cannot say why). A kept "not signed in" answer leaves a harness out, as in `usage`; no status check is run. A
  subscription with no kept reading has a `usage` entry in `unavailable` with code `not_read_yet`. When a
  subscription is due (Claude, Codex, Grok Build and Antigravity: its kept reading missing or over 10 minutes old, with no
  try in that time; Kiro: no try in 4 hours, or the last an older routr's that got no reading), board claims it and starts one detached `routr usage --background` for all it claimed (at most one per
  subscription per period, however many callers) and does not wait. A note says a fresh reading is being taken only
  when this call started it. Null, with an `internal_error` usage entry, when routr could not rank.
- `decisions`: at most 50 entries in scope, newest first by the later of launch time or latest judgement time.
  Includes every launch of the seven-day window with no judgement yet (also a worker left ready without a task, which
  awaits none) and all judged runs. Each joined run appears once, with
  `launch_id`, `run_id`, `id` (the advice's), `name`, `backend`, `project`, `launched_at`, `recorded_at`
  (latest judgement), `advised` and `chose`. Legacy runs can lack launch observations. The advised shape is
  `{ level, sure, between, work_type, high_risk, fallback, facts }`; the chosen shape is
  `{ subscription, model, effort, effort_from, level }`. Before judgement, the chosen level is the launch
  choice or null if unknown. Each field is its
  documented scalar or null: a level is `basic`, `standard` or `strong`, `between` a list of at most two levels, and
  `facts` holds short names and finite probabilities. Display strings are capped at 32 characters for a work type and
  128 for a choice. `fixes` is `{ count, calls, all }`, the fixes the run's work was
  sent, as in `send`; never the lead's reasons. `outcome` is `{ verdict, check, attempts, causes, seconds }` for a judged run, otherwise null.
- `outcomes` over seven days, before the display limit: `launches` by `observed.launched_at` and `unjudged` among
  those launches. Launch times up to one minute ahead are accepted for clock skew. `recorded` counts runs whose
  first judgement is after the seven-day cutoff, once each. `done_first_time`, `level_changed`
  (both advised and chosen levels present and different) and `check_failed` use those runs' latest judgements.
- `unavailable`: `usage` entries as in `usage`, and `{ part: "ledger", code: "unreadable", why }` if the ledger
  could not be read. In that case `decisions` is empty and the outcome counts are null. `next` supplies capacity steps, after a step for each account that is on and gets no work, which `warnings` names ("An account that is on and gets no work").
- `headline`: `routr: <n> decisions in <project or all projects>; <account> is first for basic work` (the last part only when an account has room).

## top

`routr top [--cwd <folder>]`: board for a person, as text and not JSON, kept current until they quit. It shows
board's answer and nothing else, so never a ledger note, a brief, or a nested value. Its seven-day footer includes
the board's count awaiting judgement.

- Used when given: `--cwd <folder>` (default: the current folder): the project, by board's rule (outside a git repository,
  the folder's name). At a filesystem root, which has no name, it shows every project, and says so. `--config`. Refused, with a line on stderr and exit 2: `--cwd` with
  no value, given twice, not a folder, or taken as the value of `--config` or `--headroom`; any other flag or
  argument. A given `--headroom` is not used, and says so as board does.
- In a terminal: the alternate screen, board read again every 5 seconds and drawn to the terminal's size: Room and
  Decisions one above the other, side by side from 128 columns. Keys: up/down (or j/k) pick a decision, Enter opens
  its detail (board's fields for it), Esc closes it, `a` switches between the project and every project, `u` starts
  one detached `routr usage` (with the `--config` given) to refresh live readers such as Grok Build and draws again when it ends, `q`, Esc or Ctrl+C quits with
  exit 0. Raw mode and the screen are restored on quit, SIGINT, SIGTERM and SIGHUP (exit 0), and when the screen
  cannot be drawn (a line on stderr, exit 1). Lines are cut to the terminal's columns, wide characters counted as two.
  Unicode and colour by the rules setup's prompts use; text from the user's records is drawn without control characters.
- Not a terminal (a pipe, a file): one plain snapshot of every decision, exit 0. `ACCESSIBLE=1` or `TERM=dumb`: a
  plain snapshot, and another for each line typed (`a`, or nothing), until `q`; `u` starts the usage read and shows the
  board again when it ends, never waiting on it.

## dash

`routr dash [--cwd <folder>] [--out <file>] [--no-open]`: one HTML page of this machine's ledger, all of it, the
joined judgements and the date and project of each run awaiting judgement. Its charts count judged runs and the summary shows how many await judgement.
The page's project and date filters apply to both counts. It dates judged runs by judgement and unjudged runs by launch.
It does not judge: no cost, no score, no recommendation. Model names appear only as they were recorded. It calls no
harness and makes no network call. It changes nothing but the file it writes. Exit 0, including a refusal: the answer
says so.

- Used when given: `--cwd <folder>` (default: the current folder): the project filter, by board's rule, as `top`
  (outside a git repository, the folder's name; at a filesystem root, every project, and the page says so). The file holds every project's rows either way. `--out <file>`: where to write (default:
  `dash.html` in routr's cache folder, owner-only on macOS and Linux). `--no-open`: write the file and do not open
  it. A global `--config` is accepted and not read. Refused (`ok: false`, `error`): `--cwd` or `--out` with no value,
  given twice, `--cwd` not a folder, `--out` a folder, `--out` a file that exists and is not a page `routr dash` wrote
  (the error names the path and says to choose another; a missing file, or a page that carries
  `<meta name="generator" content="routr dash">`, is written), `--no-open` given twice; any other flag or argument. A
  `--cwd`, `--out` or `--no-open` taken as the value of `--config` or `--headroom` is refused. A given `--headroom`
  is not used, and a `headroom_unused` warning says so. The write is a temporary file in the same folder, renamed over
  the path, so a symlink at the path is replaced and not followed.
- At a terminal, opens the file in the default browser and says so. Piped, or with `--no-open`, opens nothing: the
  answer is JSON, and `next` tells the agent to give the person the path. Opening starts a process directly, never
  through a shell: `open` on macOS, `xdg-open` on Linux, `rundll32 url.dll,FileProtocolHandler` on Windows. A failed
  open is still `ok: true`: it says it could not open, and gives the path.
- `file`: the path written. `opened`: whether the browser was opened. `runs`: number of judged runs across all projects.
  `unjudged`: number awaiting judgement across all projects. Both are null when the ledger could not be read. `project`: the project's name by board's rule, or null at a filesystem root. Absent on a refusal,
  which writes nothing.
- The page is self-contained. Its content security policy is `default-src 'none'`. Rows are embedded as JSON with
  `<` escaped and drawn with `textContent`. A row is projected field by field: time, project, advised level, whether
  routr was torn, whether it called the work high risk, the chosen level, account, model and effort, whether it was
  done first time, attempts, whether the check failed, causes, the usable room each account showed, the kind of work
  routr read (one of the kinds it asks about, or null), and the minutes to the worker's first report (null where
  the row cannot say). The advised
  and chosen fields are the scalars `board` shows: a level, a short string, a boolean or a number, or null. Never a
  nested value, a note, a brief's hash or length, an advice id or a run id. For runs awaiting judgement the
  project is shown only if it has the shape of a folder name (one segment of at most 128 characters, with no
  slash, backslash or ASCII control character). Judged rows use the recorded project string.
- The page counts done first time as `routr assess` and `board` do: done, check pass, one attempt and explicit cause none, out of
  every recorded run. A run that recorded no attempts is not done first time; mean attempts leaves it out.
- "How long a first report took": for the judged runs in the page's scope that have a first report (GLOSSARY.md),
  by kind of work and by account: how many, and the shortest time at least half, and at least three quarters, of
  them came back within, in whole minutes rounded up: the rule `dispatch` states its time by. The page says a time
  is when routr looked, and that it does not say an account suited the work. Its footer counts the runs with no
  such time.
- `unavailable`: `{ part: "ledger", code: "unreadable", why }` when the ledger cannot be read, and the page says so.
  A missing or empty ledger gives zero for both counts. Lines that cannot be read as JSON objects are skipped.
- `headline`: `routr: wrote <file> (<n> recorded, <n> awaiting judgement)`, adding ` and opened it` or `; could not open it`. When the ledger
  could not be read: `routr: the ledger could not be read; wrote <file>`.
- `next`: when the file was not opened, one step telling the agent to give the person the path. `[]` when it was opened.

## The ledger and telemetry

The ledger is append-only. All appends, including both forms of record, add a newline first if a nonempty
ledger's last line has none. A run's row joins the lines with the same valid `run_id` in file order. Rows without
a valid run id are kept individually.

- The launch opens the run with a whole row: `ts`, `run_id`, `launch_id`, `project`, advice `id` and `asked_at`,
  `mode`, `question_set`, `provider`, `decision_model`, `brief_sha`, `brief_chars`, `advised`, `headroom`,
  `chose`, `outcome: null` and `observed` with the launch time. Advice and worker fields are checked field by
  field. A run opened without a task has no advice. The launch leaves out a worker model, effort or decision model
  that is a path or an address (a drive letter's path, a file or web address). The row keeps the effort launch passed or
  the one its model id carries, and null with neither: the configured default is not written.
- A closing line holds exactly `ts` (when routr wrote the line), `run_id`, `launch_id` and `observed`.
- A judgement for a launch's row is a whole row with `outcome` and `subagents` and without `observed`. Record copies
  the launch's advice and worker choice from the run field by field. The lead's supplied level, or its default,
  becomes `chose.level`.

The joined row takes `observed` from the latest launch or closing line, retaining the launch's backend, name and
launch time when present. It keeps the launch choice until the first judgement, then takes the judgement,
chosen level, subagents and run `ts` from the latest judgement. It keeps the launch line's `chose.why` when given.
Each kind writes its own fields, so a line based on an earlier reading cannot undo the other kind's work. A revision of a run recorded without launch observations
takes the place of its earlier judgement.

`observed` carries:

| Field | Value |
|---|---|
| `backend`, `name` | Where the worker runs (`pane`, `terminal` or `headless`) and its name. |
| `launched_at` | ISO time at launch. |
| `sends` | Accepted send times still counted after subtracting sends dropped by a headless stop, oldest first. |
| `fixes` | The sends that were fixes, oldest first, each with `at`, and the lead's `call` and `why` when given. Absent in a row an earlier routr closed. |
| `unsaid` | `true` when a send does not say what it was (noted by an earlier routr), so there may be more fixes. Absent otherwise. |
| `takes_over` | `{ launch_id, fixes }`: the launch whose work this run took over, and the fixes that work had been sent by then, `{ count, calls, all }`. Absent without `launch --takes-over`. |
| `account` | `{ advised, chosen, why }`: the account the advice gave and the one the lead launched on, with its reason or null. Absent when they are the same. |
| `turns` | Turn ends, oldest first, each with `at`, `by` (`holder` or `seen`), and `outside: true` for a pane turn known to have started outside routr. Headless times come only from `finished`, `failed` or `stopped` turns with an end time in the holder's record. |
| `ended_at`, `end` | ISO time and `cleaned_up`, `stopped` or `lost`. Both are null before close. |
| `truncated` | True when an observation list was cut to its first 200 entries. The row then gives no count of rounds. |
| `unread` | True when closing found observation notes it could not read, or a damaged line among them. The row then gives no count of rounds. |
| `followed` | True when the worker has a run folder routr notes in (every worker with a record). Absent for a pane launch that wrote no record. |
| `used` | What the worker's harness said its session used, on the closing line: `{ covers, counts }` or `{ missing }` ("cleanup", above). Absent when the read is turned off or the row was closed by an earlier routr. |


An observation line in the run folder holds a time and kind (`sent`, `turn`, `ended` or `dropped`), plus
any associated turn or end fields, the dropped count `n`, or for a `sent` note `as` (`fix` or `other`) and the lead's `call` and `why`. A `dropped` note takes back the latest `n`
sends already noted, up to the number available, once for the holder that dropped them however many commands
noted its answer, and as of the time that stop was asked for. Each note starts on its own line, whatever the last
write left; a line that is not a note as routr writes one (a known kind, an ISO time, a whole dropped count above
0, a known end) is skipped and makes the notes damaged. A stop is noted with the time it was asked for, and an end stands only when
it is later than every counted send: a message the worker took while a stop's answer was on its way resumed it. The observation lines contain no message or report text; `why` is the lead's own, and stays local like its note.
The launch records the brief's hash and length. The launch and closing lines contain no brief, task, report
or screen. The lead's note and subagent sizing evidence stay local.

A judgement for a launch row has `outcome.attempts_from` set to `given` when the lead supplies `--attempts`,
`counted` when routr filled in the rounds it had counted when the lead judged, and null when it could not count
them. `outcome.attempts` is the judgement's and no later line changes it: a message sent after the judgement is in
the closed row's `observed.sends`, and in `attempts` only when the lead revises the judgement. The rounds of the
whole run are the task (none for a launch with no task) plus the length of a closed row's `observed.sends`, unknown
when the row is `truncated` or `unread`.

A run is closed once and belongs to one launch (or to none, when recorded without one): the join uses the first
closing line that names the run's launch and says how and when it ended, for a run that is there before it in the
file, and leaves out any other; it leaves out a whole row under a run's id whose launch is another, or none where
the run has one; and the launch's own line a second time changes nothing. No command writes any of these. Telemetry,
`share` and the board's count of recorded runs read only the lines the join used.

`assess` reports each judged run once and prints the count awaiting judgement. A run awaits judgement when it
has a valid run id and launch id, its launch's whole row with a parseable launch time in `observed`, a task (the
row holds the advice's reading, `advised`, which a launch has exactly when it was given a task) and no judgement.
A worker left ready without a task has nothing to judge. Damaged or hand-made lines without that launch and
task evidence are excluded. Acceptance, first-pass counts, cause repeats and the tuning workbench's level review
use judgements. The level review also reports the count awaiting judgement. First pass requires done, check pass,
one attempt and explicitly no extra work. For a run opened by launch, telemetry and `share` use the latest
judgement with advice as written by `record`: no later line changes a judgement. `share` sends nothing itself. See [telemetry](telemetry.md).

`assess` also says how many judged runs had a fix sent back, how many had three or more, how many may have had more
than routr could count (a run with a send by an earlier routr, or whose notes are gone), and the lead's calls by kind, each
counted under the run it was made on and not again for a run that took its work over.

`assess` prints text, of the default ledger or of the one `--ledger <file>` names. Its table of runs by subscription and model, and one by project when the judged runs name
more than one, hold every judged run of any age, most runs first. Each row ends with `last run`: how long ago the
latest of its runs started, in whole days (`today`, `1 day ago`, `N days ago`), or `unknown` when none of them
has a readable time. A run's time is its launch, which a later judgement of it does not move; a run recorded
without a launch, or whose launch time cannot be read, has the time it was last recorded. A time ahead of now is not read.

## Field maps

Destinations: **kept** (as is), **renamed** (to the name given), **moved** (to the place given), **removed**, **added**.
Shared fields that are new to a command are listed as added.

### subagent and dispatch

| previous field | destination | reason |
|---|---|---|
| `ok` (refusals only) | kept; **added** on every answer | one meaning of "did it work" in every command |
| `error` (refusals) | kept | marks a refusal |
| `headline` | kept; **added** on refusals | every answer has one line |
| `id`, `ts`, `mode`, `question_set`, `brief_sha`, `brief_chars` | kept | the advice's identity; ledger inputs |
| `unavailable` and its entries (`part`, `provider`, `model`, `code`, `why`, `status`; `subscription`, `source`, `reading`, `reading_source`, `age_sec`) | kept | already the shared shape |
| `provider`, `decision_model`, `ms` | kept | who answered; ledger inputs (`provider` on fallback names the last failed entry's provider) |
| `unmeasured` | kept | qualifies `decision_model` in saved advice, for comparing models later |
| `answers.level.score`, `.confidence`, `.probabilities`; `answers.work_type.choice`, `.confidence`; `answers.high_blast_radius` | kept | raw judgments kept with the advice so preferences can be re-applied without asking again |
| `fallback` | removed | decision failures without an answering model indicate fallback; `record` and `launch` share that check (above) |
| `level`, `sure`, `between`, `work_type`, `high_risk` | kept | the advice; ledger inputs |
| `worker.suggestion`, `worker.why` | kept | the advice |
| `facts.<name>.reading`, `.p`, `.means` | kept | the advice; `p` is a ledger input |
| `notes` | kept, without the "Router unavailable" note, and each note's instruction moved to `next` | the advice's reasoning; the fallback note repeats `unavailable`; instructions are `next` steps ("Explanation or instruction") |
| `meaning` | kept | says what the advised level means; changes with the level |
| `subscriptions.advised`, `.candidates.first`, `.candidates.normal`, `.candidates.fallback` | kept, with `advised` in place of `most_room` and `share_due`, and `.candidates.first` added | the ranking |
| `subscriptions.note` | kept, its instructions moved to `next` (hold the work, ask or tell the user) | the ranking's policy explanation; instructions are `next` steps in their situation |
| `subscriptions.ranked[]`: `subscription`, `class` (`included`, `metered`, `unknown`), `use` (`normal` when unset), `reserve`, `your_default`, `usable`, `headroom`, `usage`, `age_sec`, `note` | kept | the ranking; `subscription`, `usable`, `usage` are ledger inputs |
| `account_prints` | new | whether a harness's accounts are still the ones this ranking read: launch compares it |
| `subscriptions.ranked[].room_at` | new | when an account without room has it again: launch compares it with the time, and the note says it in hours |
| `subscriptions.ranked[].windows[]`: `window`, `used_pct`, `resets_in_h`, `left`, `reserve_now`, `usable` | kept | per-window numbers to check against the harness |
| `subscriptions.ranked[].hardest_work` | added | one row shape with `usage` |
| `subscriptions.excluded[].subscription` | kept | |
| `subscriptions.excluded[].reason` | renamed `why` | the reason for the entry is `why` everywhere |
| `next` | kept, with `rule`'s steps added | the one field of instructions |
| `rule` | removed (its sentences become `next` steps) | settled above |
| `config_notes` | moved to `warnings` | about the call, not the work |
| `input_notes` | moved to `warnings` | about the call, not the work |
| `warnings` | added | shared field |
| (empty brief: a stderr line, exit 2) | becomes a JSON refusal, exit 0 | a missing required input is refused like the others; advice commands exit 0 |

### check

| previous field | destination | reason |
|---|---|---|
| `ok` | added | shared field |
| `headline` | kept | |
| `mode`, `question_set` | kept | which question set answered |
| `unavailable` (`brief`/`report` entries: `part`, `code`, `why`; the `decision model` entry) | kept | shared shape |
| `fallback` | removed | here it meant "no reading", while in the advice commands it means "the decision model failed": one name, two meanings; `ok: false` and `unavailable` say it |
| `warning` | moved to `warnings` | one shared field, a list |
| `claimed`, `flags`, `unclear` | kept | the reading |
| `checks.<name>.reading`, `.p` | kept | the reading |
| `next` | kept; added when a file was unreadable (today absent); its step no longer repeats the decision model's `why` | every answer says what comes next; the recovery is in `unavailable` |
| `provider`, `decision_model`, `ms` | kept | who answered |
| `unmeasured` | added | the same "who answered" block as the advice commands |
| `error` | added (missing `--brief` or `--report`) | required inputs are refused |
| `warnings` | added | shared field |

### launch (dry run and real)

| previous field | destination | reason |
|---|---|---|
| `ok` | kept; follows the launch `ok` rule above, including dry-run refusals | `ok: true` must not tell a lead a refused launch is good to go |
| `state` | kept | |
| `kind`, `name`, `pane`, `cwd`, `model`, `effort` | kept | what was launched, and where |
| `command` | renamed `ran` | `command` means a runnable line in `next`; this is display history |
| `planned_command` (dry run) | renamed `would_run` | as above; says it is a plan |
| `argv`, `env` | moved to `start.argv`, `start.env` | `argv` means a runnable command's words in `next`; this is the harness start |
| (trace-context carriers passed) | added to `start.env`, each as `"<forwarded>"`; `ran` and `would_run` show `--env NAME=<forwarded>`, and `--env NAME=` for one not passed | names what the worker gets; a carrier's value is never output |
| (the harness's executable) | added as `start.executable` | the start line reads whole |
| `steps[]`: `step`, `ok` | kept | what it did, in order |
| `steps[].detail` | kept, built from classified codes, never herdr's message or answer | outside text reaches output only as `screen` |
| `warnings` | kept, without "Fallback advice: …" and the unread model list, each as a fact, its step moved to `next` | the first repeats `unavailable`; the second is a read routr could not make; instructions are `next` steps |
| `next` | kept | |
| `needs_input` (null when not needed) | kept, present only in `needs_input` | optional fields are present only when they apply |
| `needs_input.why` | kept | |
| `needs_input.screen` | moved to top-level `screen` | one name for what the pane showed |
| `needs_input.pane` | removed | the same value as the top-level `pane` |
| `needs_input.herdr.state`, `.rule`, `.explained`, `.rules` | kept, each checked against its shape at the herdr boundary; a value outside it becomes `unknown` or is left out | herdr's own reading, permitted as validated structured values ("Text from outside routr") |
| `needs_input.note` | kept | what routr knows of the harness's startup question; an explanation, so a `note` |
| `prompt_chars` | kept | the prompt's length, never its text |
| `launch_id`, `run_id` | launch id kept, run id added | the launch and its ledger row, each null when absent |
| `unavailable` | kept; gains `model list` entries | |
| `advice.file`, `advice.matches` | kept | the advice check |
| `worktree.branch`, `.base`, `.path`, `.workspace` | kept | the worktree it made |
| `pane_text` | renamed `screen` | one name for what the pane showed |
| `headline` | added | shared field |
| (the worker's place in a local team) | added as `team`, `{ participant }` or null | a lead reads there whether its worker can ask it |
| `error` | added (refusals and `failed`; dry run that a real launch would refuse) | today the reason is only a step's `detail` |

### record

| previous field | destination | reason |
|---|---|---|
| `ok` | kept | |
| `recorded` | renamed `id` | it is the advice's id, which the advice and the ledger row call `id` |
| `recorded: null` (on failure) | removed | `ok: false` and `error` already say nothing was recorded |
| `run_id`, `ledger` | kept | the run judged, and where |
| `unjudged` | added | runs still awaiting judgement in the selected ledger |
| `fixes` | added | `{ count, calls, all }`: the fixes the run's work was sent ("send") |
| `warnings` | kept, with `launch_not_found` whenever the full form creates a row for an unmatched launch id | facts about the record; instructions go in `next` |
| `next` | kept, with outcome-specific integration or rework, a filled revision template, and recovery for an unknown `run_id` | the lead can follow this answer for both new rows and revisions |
| `error` | kept; includes unusable advice, missing required flags, an invalid level or a launch linked to another ledger when missing from the selected one | the refusal says why nothing was recorded |
| `headline`, `unavailable` | added | shared fields (`unavailable` always `[]`) |

### Ledger lines

| Fields | Destination | Reason |
|---|---|---|
| `ts`, `run_id`, `launch_id`, `observed` | closing line | only the closing line's identity, time and observations |
| Advice and worker choice, `outcome`, `subagents` | judgement line with the same `run_id` and `launch_id`; no `observed` | record can judge or revise without overwriting observations |
| `outcome.attempts_from` | added to judgements for a launch row | `given`, `counted` or null: where the judgement's `attempts` came from. No later line changes either |
| `observed.truncated`, `observed.unread` | observation flags | either flag makes the row's round count unknown |
| `observed.used` | added to closing lines | what the worker's harness said its session used, or why there is no count |

### cleanup (each mode)

| previous field | destination | reason |
|---|---|---|
| `ok`, `state` | kept | |
| `cwd` | kept in worktree modes; omitted in pane mode (today `null`) | present only when it applies |
| `command` | renamed `ran` | display history, not a runnable line |
| `next`, `steps`, `warnings` | kept; successful worker cleanup can add `run_unjudged` and a record template | a linked run can still be judged after cleanup |
| `refused.why` | moved to `headline`, as routr's own sentence; `refused` removed | `state` says it was refused; the object held one string; the reason may not carry git's or herdr's text |
| `pane` (pane mode) | kept | |
| `worktrees[]`: `branch`, `path`, `workspace`, `detached`, `removable` | kept | the list |
| `worktrees[].why` | kept | the reason for that entry |
| `worktree`: `branch`, `path`, `workspace`, `detached` | kept | the worktree named |
| `branch.name`, `branch.deleted` | kept | |
| `headline`, `unavailable` | added | shared fields; `unavailable` names a pane or worktree cleanup could not read |
| `error` | added (`failed`) | today the reason is only a step's `detail` |

### usage: no name, `--level`, and named `claude`, `codex`, `agy`, `grok`

| previous field | destination | reason |
|---|---|---|
| `ok`, `error` | kept | |
| `level` (only with `--level`) | kept, always present | the level the view was filtered for; plain usage is `basic` |
| `most_room` | replaced by `subscriptions.advised` | one object, read the same way in `dispatch` |
| `candidates.normal`, `candidates.fallback` | moved to `subscriptions.candidates` | as above |
| `note` | moved to `subscriptions.note` | as above; an explanation, not a warning |
| `excluded[].subscription` | moved to `subscriptions.excluded` | as above |
| `excluded[].reason` | moved and renamed `subscriptions.excluded[].why` | as above, and the reason for an entry is `why` |
| `ranked[]` (every row field, `windows[]` included) | moved to `subscriptions.ranked` | as above |
| `ranked[].hardest_work` | moved with its row | now in `dispatch`'s rows too |
| `how` | removed | a fixed sentence, the same on every call; the ranking page says it |
| `input_notes` | moved to `warnings` | about the call |
| (ranking failure: `error` with the exception's text) | becomes an `internal_error` entry in `unavailable`, `ok: false` | fixed wording, as `dispatch` gives it |
| `headline`, `unavailable`, `warnings`, `next` | added | shared fields; usage failures were only in row notes |
| `subscription` (named) | added | names the subscription asked for |

### usage: named `kiro`

| previous field | destination | reason |
|---|---|---|
| `ok` | kept | follows the fresh reading |
| `subscription` | kept | |
| `plan`, `headroom` | moved to `reading` | the harness's own numbers, kept apart from routr's ranked row |
| Kiro: `credits_used`, `credits_limit`, `used_pct`, `resets_at`, `unrecognized_lines` | moved to `reading` | as above |
| `code`, `why` (failed reading) | moved to an `unavailable` entry (`part: "usage"`, `subscription`, `source`, `code`, `why`, `reading`) | what routr could not read, in the shared shape |
| `read_yourself` | moved to a `next` `do` step (template `--headroom <name>=<share left>`) | an instruction; today it is dropped before output |
| Kiro: `note` (empty session kept) | moved to `warnings` | something left behind, not an explanation of a number |
| `excluded: true`, `why` (not signed in) | moved to `subscriptions.excluded[]` `{ subscription, why }` | the same exclusion shape as every ranking |
| `level`, `subscriptions` | added | the same view as unnamed usage, for that subscription, after the fresh reading |
| `headline`, `unavailable`, `warnings`, `next` | added | shared fields |

## Git readings in cleanup

For a named folder routr ignores inherited variables that select Git's repository, worktree, index or
object store. This includes worktree creation, wait, cleanup checks and removal. Git steps in `next` prefix
the command with `env -u <name>` for each such variable present when the step was made. No values are printed.

Git's status and file-flag output is used for safety checks, but refusal prose counts
changed, untracked and unchecked files rather than copying their names. Those names are outside text; `next` offers
the git inspection command. Missing or malformed git commit, status, file-flag and ref readings are unreadable
worktree state, never proof that a worktree is safe. A model list read that throws is unavailable like an empty list.

An unreadable ref check is an unreadable check, not an unheld commit. Cleanup states which read failed and offers
the corresponding git inspection command. An explain answer without a state adds no disagreement to a blocked reading.

## Lead session identity

`dispatch`, `subagent` and `launch` accept optional `--lead-session <id>`. Supply your actual session id when routr
cannot read it from the measured harness environment; never invent one. It accepts UUIDv4, UUIDv7 or 16–64 lowercase
hex characters. Inline advice consumes `--lead-session` and its next word only when that word is a valid id;
otherwise both remain in the brief, with the usual looks-like-a-flag note. Launch and file-based advice drop missing
or malformed values with the fixed warning `--lead-session was ignored: no valid session id was supplied`.
Repeated valid ids are dropped with that same warning. These optional identity checks never refuse the command.
A valid measured environment source takes precedence. The flag changes no command result field except warnings,
a recovery command in `next` that repeats the launch as it was typed, this flag and its id included, and a `screen`,
where the lead's session id routr settled on (this one, unless the environment gave another) is replaced by
`<carrier>`:
it supplies the command span's `gen_ai.conversation.id` only when OpenTelemetry export is on and the command records a span,
and, on `launch`, the worker's `BAGGAGE` member `gen_ai.conversation.id` with export on or off (above). The
[published schema](opentelemetry.md#signals) lists the environment sources, lineage, launch index and every sent
attribute. Export-off command behavior is otherwise unchanged.

Headless worker metadata saves `launch: { launch_id, traceId, spanId }` for a recorded sampled launch, or
`launch: { sampled: false }` when an enabled launch inherits an unsampled parent. With export off at launch,
`launch` is absent: the saved valid parent still supplies sampling and parentage after opt-in; only no valid
parent creates sampled roots. An explicit unsampled decision or a valid unsampled saved parent keeps turn spans
and state-transition logs silent through later export changes. Holders queue no headroom observations. Later
commands link only validated recorded launch ids. This is local worker metadata, not a public command field, and
does not add anything to the record template. `workers`, `wait` and `cleanup --dry-run` may
queue records and start the detached OpenTelemetry sender when export is on. A dry-run launch may queue its planned span then, without executing its launch plan.

The launch index contains entries only for workers that actually started (`ready`, `prompted`, `needs_input`).
Dry runs and failed or refused launches create no entry. Cleanup links exclude finished entries; record can still
link to a finished launch. Detached jobs inherit no trace carriers; headless holders emit completed turn spans
when export permits them. Tracing setup failures run the command untraced, without changing its result.

## Lead commands

Run these in a Git checkout from a shell naming exactly one [harness session](harnesses.md#lead-commands).
The first command finds or creates the lead. Subfolders and linked worktrees share the same project.
A resumed session keeps its address, its workers with standing launch records and retained mail,
including their open questions. After a matched Claude Code `/clear`, the new session keeps those and
the original one gets its own address if resumed. An ended address compacted after all references
to it disappeared is replaced on return. Lead commands work without hooks or a tool server.
Missing or conflicting session names or no project prevent lead commands. In a worker shell,
`team` is refused and `inbox` and `message` use the [worker forms](#team-workers).
`--lead-session` does not supply team identity. Each command prints the five shared JSON fields and
exits 0 on success or 1 with `ok: false` and `error` on refusal. `routr team` with an operation
or flag it does not know is a usage error: usage on standard error, nothing on standard output, exit 2. Other
arguments a lead command rejects get its JSON refusal. None runs advice, updates or tracing.

| Command and inputs | Additional fields on success |
|---|---|
| `routr team` | Your `participant` address and `members` (yourself, other leads and your workers). While your own `description` is empty, `next` has a step: say what this session is working on, with `routr team describe`. Each has `participant`, `role`, `description`, `last_seen` in Unix milliseconds, `presence` (active, stale or unknown) and `delivery` (inbox or unavailable). Leads add `place` (`pane`, `terminal` or null when unknown). Leads with a live listener add `listening: true`. Workers add `name` and have null `last_seen`. |
| `routr team describe <text>` | `described: true`. One argument, one line up to 200 UTF-8 bytes, empty to clear. |
| `routr team peers <a> <b> --allow` or `--revoke` | `allowed` (boolean). Use two of your worker addresses. Permission covers both directions. |
| `routr inbox` | `messages`, unread mail including replies. Each entry has `message_id`, `sender`, `request`, `reply_to`, `created`, `expires`, `read`, `acknowledged`, `answered`, `withdrawn` and `expired`. Times are Unix milliseconds. Each message has a `routr inbox read <id>` step in `next`. |
| `routr inbox --open` | `messages`, open questions including read ones, each with `message_id`, `sender`, `created`, `expires` and `read`. |
| `routr inbox read <id>` | `message_id`, `sender`, `request` (whether it asks for an answer) and `correspondence` (text). Marks the message read. A question still open has the step that answers it in `next`. A question whose asker's session has ended has `note`, which says so, and no step. |
| `routr inbox ack <id>` | The fields of one unread list entry, with `acknowledged: true`. Dismisses notices and answers. Neither reads nor answers a question. |
| `routr inbox --peer` | `messages`, retained notes between your workers, each with `message_id`, `sender`, `to` and `created`. |
| `routr inbox read <id> --peer` | `message_id`, `sender`, `to` and `correspondence`. Inspection leaves the recipient's receipt unchanged. |
| `routr message --to <address> [--request] --task-file <file>` | `message_id` and `recipients`. Use one other lead or your worker, or replace `--to <address>` with `--project` for other project leads or `--team` for your workers. Add `--request` for one answer per recipient. |
| `routr message --reply <id> --task-file <file>` | The answer's `message_id`, `recipients` and the question's `reply_to`. Read the question first. Only its sender receives the answer. |
| `routr message status <id>` | `message_id` and current `recipients` for a message you sent. |
| `routr message cancel <id>` | `message_id` and updated `recipients`. Withdraws unanswered deliveries. Answers stand and cannot be cancelled. |

A command that is not done says why in `error`. A send says it reached no one, or that an inbox it is for is
full. A reply to a question whose asker's session has ended says there is nothing to answer, and that the
question opens again if that session returns. `read`, `status`, `cancel`, `reply` and the peer forms say what
this session has no such message or pair for, and a message id that is missing or is not one says where to get
one, before the team is looked at. A busy team store says to try again, and so does a clock that reads earlier
than when this session was last seen. Anything else says the team's mail could not be read or did not take it,
to repeat it
once, and then to run `routr doctor`, whose `team_store` says whether the project's team can be read. None of
these holds mail or another participant's words.

Only a read prints mail text. Send and reply require a file with nonblank text up to 4096 UTF-8 bytes
without NUL. Each send creates a new message. Check an uncertain delivery with `routr message status <id>`.
Project sends skip leads absent from the roster, unreachable leads and full inboxes. A reachable lead
shows as stale after 30 minutes without activity and leaves the roster after 24 hours. Returning with
the same session restores its address and unexpired mail. Repeating an answer with identical text
recovers its receipt while available. A different answer fails. Each recipient has `participant`,
`delivery`, `read`, `acknowledged`, `answer` (message ID or null), `withdrawn` and `expired`.
Check the list for who received it. Delivery means storage.

### Waking a lead

On send and reply, including the corresponding tools, each lead in `recipients` also has `wake`.
Worker recipients and subsequent status and cancel results omit it.

| `wake` | What the sender can expect |
|---|---|
| `listener` | A live listener or wait covers this mail on a harness where completion starts a turn. Expect attention soon. One that saw its session end is not counted ([when](#wait)). |
| `notice` | Routr handed the fixed notice to the idle lead's terminal client. The app may still be waiting for quiet. |
| `turn_end` | The verified terminal shows the lead working. A turn-end watcher is running or this session has run its turn-end hook. Routr expects a reminder when the turn ends but cannot confirm it. Where it relies on the hook, the hook may already have run for this turn, and it does not run for a turn the person interrupts. |
| `queued` | Codex accepted the reminder. An idle open session takes it at once, a working one when its turn ends. It can wait if the last turn was interrupted or the session is closed, and routr cannot tell. |
| `next` | No new wake was confirmed. This includes a working lead with neither route, unknown terminal status, a suppressed notice and a recovered receipt. A line may already be waiting for this lead. Allow until the next prompt, routr command or later mail. |

Routr tries a matching listener first, then the terminal routes. A `notice` or `turn_end` ends
the attempt. A retry for mail already announced to a working lead ends with `next`.
Where there is no terminal route, or it fails or refuses the notice, routr can queue
the reminder for a Codex lead. Its hook or local tool server supplies the session UUID.
The hook identifies the home. A tool server without `CODEX_HOME` keeps that home or assumes the default.
The lead's Codex account must read as signed in, by the same check and kept answer as everywhere else. If it
is signed out or gives no answer in time, routr does not try the queue and the mail stays new.
The lead's last direct contact must be less than 24 hours ago. A lead marked stale can still
qualify. A queued reminder uses the same quiet period as a terminal notice. Even after that period,
routr waits for the session's next prompt hook before queueing again. If no hook has run in
the session, another routr command or tool call suffices.

After saving mail, routr can start a detached turn-end watcher for a working lead in a Herdr app
tab or herdr pane whose session has not run a turn-end hook: on a first turn, where the hook is
not installed or not allowed, and on a harness without one. Once the hook has run in the session,
the hook tells the lead and no watcher starts. The sender does not wait
for the watcher. Senders share one watcher for that lead and terminal occupant. It waits through
questions for the person and any quiet period. At idle it tries the same fixed notice as an idle
send for all mail still new. If the terminal refuses, the watcher keeps watching. If the hook already
claimed the mail, the watcher stays silent. Reading, listing, acknowledging, a prompt note and a wait
that reached the lead also rule out the watcher for that mail.

The internal `routr team --watch-mail <project> <lead> <id>` takes the project digest, participant ID
and watcher ID. It must match the registered process. It prints nothing and exits 0, including on
failure. See the [local team guarantees](guarantees.md#local-team-connections) for when it stops.

Only a failure of the last route tried adds `wake_error: true`. A successful queue handoff after
a terminal error gives `queued` without that field. A queue timeout gives `next` with `wake_error: true`
and leaves the line marked as waiting. On Windows, `next` with `wake_error: true` for a Codex lead can also mean
that its `codex` command is a wrapper that needs a shell, which routr does not queue through: each queue attempt
says so until Codex is installed as a program or by npm. Without a queue attempt, a confirmed terminal
refusal gives `next`, and an unclassified lookup or send failure or a watcher start failure with
no hook evidence gives `next` with `wake_error: true`.
An app send still running after a second gives `notice` and continues detached. A Kiro lead gets no notice:
`listener` or `next`. A notice suppresses further typing for 90 seconds, or until that lead reads a
message or dismisses a note or an answer. The mail remains saved
even if typing fails. Routr never resends a lead's message. No route proves a read or an answer. Use `routr message status <id>`.

## Local team settings

The installers and every updater run `routr skill install` on the new binary. It installs both skills
and checks hooks and the local user MCP server for each supported harness independently. First setup
(even with flags), full setup (guided or `--yes`) and `routr doctor --fix` run the same wiring step.
`routr doctor --fix` is setup without its questions, in a terminal too. It looks as doctor does before and
after the repair. Its text is `Fixed` with one line for each thing that changed (skills written, a config
written, a harness whose hooks or local MCP entry doctor found missing or outdated before and in place after),
`Could not fix` with one line for each registration still not in place and each failed skill write or copy left because of personal files, or
`Nothing needed fixing.` when neither list has a line; then doctor's short text as it now stands, so a step a
repair leaves to you (hook review in Codex) is there. `--verbose` with it prints setup's own lines instead: each
harness's state, each note, and every check. In `--json`, `next_steps` are doctor's after the repair.
A settings flag on an existing config skips registration. So do `--config`, `ROUTR_HOME`, a source
checkout and `skill install --dry-run`. Skills still follow the usual folder rules.

`skill install` keeps its `installed` array of `{ skill, where, how }` including unchanged copies,
and optional `kept` and `failed`. It exits 1 for a failed skill write or when it cannot take the
install lock, including while another install or uninstall is running. A lock refusal gives the reason
in `failed` and a retry step in `next`. Otherwise it exits 0. A failed skill write still allows registration.
Check `wiring` even on exit 0. It is the same array in setup's JSON and, after a swap, in the
update result and background update log. Each shared skill placement appears once in `installed`.
An updater keeps unfamiliar part, state and hook trust names and the optional `hooks_waiting` list of event
names. An unreadable `wiring` section is omitted without changing the swap or skill result. Older updaters
may omit `hooks_waiting` or report only the skills.
Each row names the `harness`, `checked` parts (`skill`, and where applicable `hooks`, `mcp` and `hook_trust`),
and one `state`:

- `wired` changed a skill or registration. `next` can give a review step.
- `unchanged` leaves matching files and receipts alone.
- `skipped` gives `why` a registration was left alone. A missing harness or a subscription turned off
  in settings gets no new registration. Turning off routing leaves existing registrations in place.
  Routr also respects a harness setting that disables all hooks and skips registration while another
  run holds the lock. Setup omits absent harnesses from its notes and names the harness in each other note.
- `needs_you` gives `why` and `next`. One harness can finish while another needs attention.
  `why` says what stopped the registration: for a settings file, which one and what about it; otherwise the
  receipt, the harness command that gave no answer, or the conflict. A `next` that is a correction ends in the
  command to run after it, and doctor lists it with its own harness's reason.
  `routr doctor --verbose` shows these actions in the last automatic update's result. If a command gave no answer,
  `routr doctor --fix` tries again and so does the next update. To retry an interrupted uninstall,
  run `routr uninstall` again. For a settings problem, check the default folder, use a
  regular local settings file instead of a link, or resolve the named server or hook conflict as directed.

Registration requires a signed-in default account. No question, login or decision-model call is part
of wiring. Both harnesses use a user MCP entry named `routr` and separate SessionStart, UserPromptSubmit,
SessionEnd and Stop command groups. Claude Code has a fifth, PreToolUse, matched to routr's own tools only.
Wiring removes retired routr groups it can verify against the receipt and keeps other entries on the same event.

- Claude Code needs `CLAUDE_CONFIG_DIR` unset and `claude --version` of at least 2.1.139.
  Claude manages the server through its CLI. Removal has no version minimum.
- Codex needs the default `CODEX_HOME`. Its app server can create a missing user `config.toml` and
  writes the server with arguments `team codex-mcp`, forwarding `ROUTR_WORKER`. The groups go to
  `hooks.json` when Codex loads user hooks from there alone and to `config.toml` otherwise.

If you turn off hooks in Codex, the row is `skipped` with the reason and no review step. Otherwise
Codex's `hook_trust` checks all four recorded groups, including Stop. `allowed` needs no review. `not_allowed` means
Codex has not been allowed to run them yet. `changed` means a previously allowed hook needs review
again. Either makes the row `needs_you`, even on repeat installation. A changed hook takes precedence.
For either state, `hooks_waiting` lists routr's enabled events Codex reported as new or changed, using the
names in Codex's hook browser. Setup names them in its wiring notes and tells the person to run `codex`,
then type `/hooks`. If Codex shows "Hooks need review" first, the person chooses "Review hooks".
After allowing the hooks, the person starts a fresh Codex session.
Setup and `doctor --fix` leave opening the browser and reviewing the hooks to the person.
`turned_off` means you disabled one or more of routr's hooks in Codex and none of the others waits
for review: it asks for nothing, and the row's state says whether anything else was done or needs you.
`unknown` means routr cannot tell, including when Codex reports no trust status. With the hooks in
place, check them in Codex with `/hooks` and start a fresh session after allowing them. A failed
check gives a retry step. The last automatic update describes that run, even after a later review.

For a Codex lead, `team`, `inbox`, `message`, `launch` and `wait` add one review reminder to `warnings`
after wiring finds `not_allowed` or `changed`. It ends when one of the hooks that waited runs for a
lead in the default account, which shows the person has reviewed since; a hook that was already
allowed ends nothing. It also ends when later wiring finds none waiting, or on uninstall. An
inconclusive result keeps a hook that was already waiting. The command starts no harness to check, so
a hook the person left out of their review is reported by wiring and `routr doctor`, not here. The
reminder has no effect on the command's result.

`routr uninstall --dry-run` includes hooks and MCP entries it can remove in `would_remove`.
Uninstall looks for receipts and installer locks, then removes verified entries before deleting the binary and
state, including correspondence even without `--purge`. Hooks and user MCP entries are separate items
per harness, such as `claude hooks` and `claude user MCP entry`. Even on failure, `removed` lists confirmed
removals and `uncertain`, when present, lists attempted removals routr could not verify.
Removal needs no sign-in. If a harness command is missing from PATH, routr removes the verified hooks
it writes directly. Preview and removal both return `manual`, a list of steps for entries left to you.
With the command available, a conflict stops removal. Restore a renamed server or changed hook or remove only
entries you have verified, then retry. Extra server preferences survive updates and go with the server
on uninstall. See [ownership and recovery](guarantees.md#local-team-connections).

## Turn-end hook

Both `routr team claude-hook` and `routr team codex-hook` accept a direct `Stop` event for an
existing lead in this Git project. A valid event records that this session has run the hook, even
with an empty inbox. Neither registration nor trust alone gives a sender `turn_end`.
A session end or Claude Code clear drops the evidence.

With a boolean `stop_hook_active` and unread mail still to announce, stdout is one JSON line:

```json
{"decision":"block","reason":"You have routr mail — run routr inbox and use routr inbox read <id> for each message."}
```

Routr claims all such messages before asking the harness to continue. Each can continue a turn only
once. New mail qualifies even during a continuation (`stop_hook_active: true`). The harness and other
hooks can still end the turn. A lead's inbox listing or acknowledgement, a prompt note, a queued or
typed notice or a wait that reached the lead rules out continuation for that mail. The foreground wait tool
reaches the lead. A shell wait counts only where background completion starts a turn.

A continuation leaves mail unread. It rules out a turn-end watcher notice for that mail and starts
no quiet period. The next prompt note, a typed notice for later mail and a waiting worker's retries
all stay available.
In every other case, including an absent or invalid flag, a worker, an unknown session and a busy
or unreadable store, the hook prints nothing and exits 0. So does every hook call, `routr team <name>-hook`,
whatever it meets: an error of its own, or a name this routr does not know.

## Codex team endpoints

The two Codex commands are harness endpoints. They share the Claude Code endpoints' standard
streams, size and queue limits, argument errors and MCP protocol version. Neither registers a hook,
trusts a command or starts a harness session.

- `routr team codex-hook` consumes one event. In a Git project a `SessionStart` with
  source `startup` or `resume` finds or registers the session's lead. The session must have a UUID and the event directory must
  match the current checkout. A known worker, explicit child or fork cannot join this way.
  The startup response reports a count of other leads. A `UserPromptSubmit` can signal changes to
  the roster or waiting mail. It finds or creates the lead by session even without a matching start.
  Neither hook includes descriptions or message text.
  A direct `Stop` uses the [turn-end hook](#turn-end-hook) above.
  `SessionEnd` retires the session. Other events get no response and change nothing.
- `routr team codex-mcp` can list the tools below before a session joins. Several sessions in different
  folders can share this server. A call gives no folder, so the server looks up an existing lead in
  the Git project where it started. Codex must supply matching session and thread UUIDs in
  `_meta["x-codex-turn-metadata"]` with no child or fork marker. A call never creates a lead.
  In that project, run `routr team` once in the session's shell to join, then retry. This works
  even while the hooks await review. In another project, use routr's shell commands instead.
- The shared server answers one call at a time. Its `wait` returns at once so other sessions can
  proceed. The tool lists no `timeout_ms` and refuses a value above zero. A queued reminder, the turn-end
  hook, a terminal notice, a listener or the next prompt can signal new mail.

## Claude Code team endpoints

These two harness processes speak their own protocols on standard input and output.
Both take exactly one word after `routr team`, accept no flags and skip tracing, updates and advice.
Bad arguments exit 2 with fixed usage on standard error. A hook event or MCP line is limited to 64 KiB of UTF-8.

- `routr team claude-hook` reads one JSON document. A direct `SessionStart` with source `startup` or `resume`
  finds or creates the lead and returns fixed startup guidance in `hookSpecificOutput.additionalContext`.
  The event must match the interactive session and its folder in a Git project. Workers stay out.
  The hook retries a busy store for up to three seconds after reading the event. It makes no terminal
  lookup. The guidance contains no participant details or message text.
  A direct `UserPromptSubmit` finds or creates the lead by session, marks it as seen even without a
  matching start and can return `additionalContext` saying that
  the leads listed changed or that mail is waiting. In both harnesses the note covers unread mail
  still open that no earlier prompt or foreground wait tool has reported. A listing, a finished shell
  wait, a queued or typed notice, a continuation or acknowledging a question leaves that note pending. Each is said once when routr can record that the harness
  took the line, within three seconds of reading the event; otherwise it is said again at the next prompt.
  It holds no description and no message text, and routr uses none of the prompt the event carries.
  A direct `Stop` uses the [turn-end hook](#turn-end-hook) above.
  A `PreToolUse` runs for routr's own tools only and tells the server which session makes the call, also for a
  call of one of the session's subagents. For an event of the interactive session the hook leaves a mark for
  that one call in routr's team folder: a private file named by a digest of the project, the Claude Code
  process and the call, holding digests of the session name and of the route that session has in this
  process, and the time. No session name and no text. The project is that of the folder Claude Code started
  in, which Claude Code names in the hook's environment (`CLAUDE_PROJECT_DIR`), so the mark is found by the
  server wherever the agent has changed folder to, another Git project or none included; without that name
  the hook uses its own folder. The server that gets the call takes the mark, once; one never taken (a call
  the person refused) is removed when a later mark is written, once it is an hour old. The hook reads nothing
  of the team and prints nothing, so it takes no part in the harness's permission decision.
  A direct `SessionStart` with source `fork` (a session branched under a new name, as `/branch` does inside
  a process) is handled as one with source `resume`.
  The hook ignores unrecognized events, including those from retired hook groups.
- A matching Claude `SessionEnd` with reason `clear` pauses the lead. Its connection can continue
  when a direct `SessionStart` with source `clear` and a new session ID
  arrives within ten seconds in the same process and Git project, even in a linked worktree.
  A tool listing can wait briefly for that start. The tools and shell commands keep the same
  address, inbox and workers.
  An unmatched clear start returns guidance in `hookSpecificOutput.additionalContext` without
  transferring the old address to the new session. If `SessionEnd` was missed and the other hooks run,
  the new session has a new address once a prompt or a command made its lead, and the server moves to it
  with the session's next tool call: the earlier address ends as at a session end, keeping its workers
  and its mail for a return to that session. If no hook runs, the surviving server still uses the earlier
  address while shell commands use a new one: open questions at the earlier address are read and
  answered through the tools first, and reconnecting routr with `/mcp`, or restarting Claude Code, then
  brings the tools to the shell's address.
  While waiting for a clear, delivery is `unavailable` and presence is `unknown`. The next edit after ten seconds retires the lead if no matching start arrived. A `SessionEnd`
  for any other reason retires the lead at once. Its workers keep their places and their team
  commands, and what they send is kept for the lead's return. A session that ends without one (a
  crash, a kill) only closes its server: the lead stays, disconnected, with its address and its workers,
  until a command, hook or server reconnects it.
  A snapshot without space to record the pause retires the lead immediately too.
- `routr team claude-mcp` and `routr team codex-mcp` speak MCP over newline-delimited JSON-RPC, in one of two
  revisions, settled once for the life of the connection. `server/discover`, or any request that names
  revision `2026-07-28` in its `_meta`, settles that revision: no handshake, every result with
  `resultType: "complete"`, and `ttlMs` and `cacheScope: "private"` on the answers to `server/discover` and
  `tools/list`. `initialize` settles revision `2025-11-25` with its handshake, whatever its `_meta` names.
  Neither opening request waits for Git. The first `tools/list` or `tools/call` opens the project connection.
  Any other request that names another revision gets error `-32022` with the supported revision and the one
  asked for; that error, and a `ping` before either, settle nothing. The tools and their answers are the
  same in both, and a call to a tool that takes no input may leave `arguments` out. A cancellation notice is
  not acted on in either revision: a call ends by itself (`wait` takes a timeout of up to five seconds), and
  its answer is still sent.
- `routr team claude-mcp` needs an interactive Claude Code session in a Git checkout with no worker or child
  marker.
  On connection it finds or creates the lead from `CLAUDE_CODE_SESSION_ID` in its environment.
  For the same session name in a project, the shell, server and start hook reach the same
  address in any order. The server can join without a hook.
  Claude Code starts the server with one session name and keeps it through `/resume` inside a session,
  and can start it before a session is chosen in the resume picker. A call names no session, only
  Claude Code's id for that tool use, which the hook on routr's tool calls gets together with the session.
  The server decides each marked call from its mark. For the lead it holds, it answers. For another open
  lead that no server holds, and that this process started last or no process has (a lead a prompt or a
  command made, whose start hook did not run), it moves to that lead: the tools then have the shell's
  address, and the lead the server held, if still open and its own, ends as at a session end. Any other
  marked call is refused and changes nothing: a session with no lead or an ended one, a lead another
  process took or another server joined, a mark written before this server's last move or before it
  connected, or a server that a later one of the same process replaced, which stays replaced through any
  session change. A marked call is never answered as the lead the server merely happens to hold. Something
  at a mark's place that routr did not write (a link, another size, other permissions) is refused. A call
  with no mark is answered as the held lead until the server has taken one mark; from then on hooks run
  here, and an unmarked call is refused. Where routr's hooks do not run at all, the tools hold the address
  of the name the server started with, or none once that session has ended; reconnecting routr with `/mcp`,
  or restarting Claude Code, brings them to the shell's address. A matched `/clear` is not such a case: it
  keeps one address for both.
  Calls on this connection act as the lead, including calls from its subagents.
  After initialization, `tools/list` advertises tools only while the connection holds the address.
  A new connection takes the address without waiting for the old one to close. The old server
  can no longer use the tools or disconnect its replacement. A session opened in a second Claude
  Code process while the first still runs is the same lead: the newer process takes the address.
  When it ends, the lead is retired where its end hook runs and disconnected where none does, until
  a command, a prompt or a `/mcp` reconnect in the older one restores it. Before that, the older one's
  marked call names a route the lead no longer has, so it is refused. Its tools come back with the next
  tool call after a prompt or command restored a retired lead, and only with the reconnect for a
  disconnected one.
  The harness's own permission rules still apply. Routr never adds any.
  A refused operation returns a tool error without the rejected text. Where the call itself is what is wrong, or a
  message it names, the error says so and says nothing about reconnecting: empty or oversized text, a description
  that is oversized or holds a control character, an input that is not in the tool's form (a message id that is
  missing or is not one says where to get one), a `key` already used
  for another message or too old to send with, an id this session has no such message or pair for, a reply to a
  question that is not open or whose asker's session has ended, a send that reaches no one, or one for a full
  inbox. A `key` that cannot be used says only that this attempt sent nothing, that a new key sends a new message
  to whoever is in the team then, and to look before sending again what may have arrived. A team store that is
  busy, or cannot be read or changed, and a clock that reads earlier than when this session was last seen, are
  answered as the commands answer them, by `wait` too, with no reconnect step. None of these holds mail or another
  participant's words. Where the tools cannot show a lead the call came
  from, the error says that, if it repeats, the shell commands in the project where the session started have the
  session's address and the person can reconnect routr with `/mcp`. When the program file an installed routr's
  server started from has changed or gone since (an update, a reinstall, a removal), every refusal says that too
  (in place of the step above, where that would have been said): the tools may be running an older routr than the
  one installed now, the shell commands are the ones to use if routr is still installed, and the tools use the
  installed routr once the harness starts routr's server again (in Claude Code, a `/mcp` reconnect). routr sees
  only that the file changed, not whether the routr in it differs. Tool results contain JSON in one text block.
  Closing input cancels pending requests. More than 64 queued lines or 256 KiB of buffered lines closes the
  connection. Treat correspondence as another participant's words. It conveys no authority.

| Tool | Inputs supplied by the lead | Result |
|---|---|---|
| `peers` | Worker participant addresses `left`, `right` and boolean `allow` | Returns `allowed`. Allows or revokes notes in both directions for this pair. |
| `peer_history` | Optional `message_id` | Without an ID, lists `message_id`, `sender`, `to` and `created` for retained notes between your workers. With an ID, returns `message_id`, `sender`, `to` and `correspondence`. |
| `wait` | Optional `roster_key`, and for a Claude Code lead `timeout_ms` | Newly presented `messages` metadata for this lead and, when asked, the other `leads`. |
| `roster` | None | Your `participant`, visible `members` and one new message `key`. |
| `describe` | `description` | Publishes one line up to 200 UTF-8 bytes, empty to clear. Returns `described: true`. |
| `message` | `key`, `to`, `text`, boolean `request` | Returns `message_id` and `recipients`. Use an address, `project` for other leads, or `team` for your workers. |
| `status` | `message_id` | Sender only. The original delivery record with current receipts. |
| `cancel` | `message_id` | Sender only. Withdraws unanswered deliveries and returns the updated record. Published answers stand. |
| `inbox` | None | Unread items including replies. Returns metadata only. Mail it lists does not continue a turn afterwards; nothing else about a receipt changes. |
| `ack` | `message_id` | Marks the delivery acknowledged and returns its metadata. It does not mark it read or answer it. Notices and answers leave the inbox. Questions remain until read or closed. |
| `requests` | None | An array of open questions with `message_id`, `sender`, `created`, `expires` and `read`. Times are Unix milliseconds. A question it lists does not continue a turn afterwards. |
| `read` | `message_id` | The selected message's `message_id`, `sender`, `request` and `correspondence`, with `note` for a question whose asker's session has ended. Marks it read. |
| `reply` | `reply_to` and `text` | The answer's `message_id`, `recipients` and the question's `reply_to`. Requires a prior read. Only the original sender receives the answer. |

Messages and replies must contain nonblank text of at most 4096 UTF-8 bytes without a NUL. If the response is lost, repeat
the same reply to recover its receipt while the record is available. Changing the text fails.

The roster includes local leads in this Git project and your team workers. Worker entries add `name`, with
`last_seen` null, `presence` `unknown` and `delivery` `inbox` while the worker's record stands. Each entry has
`participant`, `role`, `description`, `last_seen`, `presence` and `delivery`.
Leads add `place` (`pane`, `terminal` or null when unknown). Leads with a live listener add `listening: true`. Presence can be active, stale or unknown. Roster delivery can be `inbox` or `unavailable`.
The address belongs to the session. Its presence can become stale while its inbox still accepts mail.
Project notices and questions skip full inboxes and leads unseen for 24 hours, as for the lead commands.
Use the returned recipient list to check delivery. A message with no eligible recipient fails, a private
message or an answer to a full inbox included, and says whether an inbox was full or no one could be reached.

Use a fresh key from `roster` for each new message. For an uncertain result retry with exactly the same key,
audience, request flag and text. The first publication fixes the recipients. Later arrivals never receive
the retry. A stored question can recover its receipt after the key is too old for new mail. Each recipient record gives its participant, delivery, read, acknowledged, withdrawn and expired
state and the answer ID or null. Delivery changes to `unavailable` when a participant disconnects or retires.
A delivery record establishes storage only. Inbox metadata adds `request`, `reply_to`, `acknowledged`, `answered`, `withdrawn`
and `expired` to the fields of a listed question.

### The lead's wait

`wait` consumes this lead's new observations only. Presenting a message leaves it unread. What a worker is
doing is `routr wait`'s to say, on every backend.
Use `roster_key: null` to see the other local leads. Pass the returned key on later calls to receive
`leads` only when that view changes. Each entry has `participant`, `description`, `presence` and `delivery`.
Descriptions are correspondence. Only `wait` returns `roster_key`, in `selection`. Use the separate `key`
from `roster` to send a message.
A Claude Code lead can set `timeout_ms` to a whole number from 0 to 5000 for a short wait. Each poll rechecks that the session still
qualifies. Brief lock retries can take additional time. The call returns early on new mail or a requested
roster change. The timeout applies to one call only. No background listener stays behind.
Each lead operation also ends the membership of any lead's worker whose record is gone or whose name
another run has taken, which closes the questions it left open. A busy or unreadable record alone leaves
membership unchanged.

### Team workers

A team worker is one `routr launch` added to a lead's team (`team` in launch's answer). It has no tools and
no connection: it uses three commands in its own shell, which find it by the `ROUTR_WORKER`,
`ROUTR_WORKER_NAME`, `ROUTR_WORKER_RUN` and, when supplied, `ROUTR_TEAM_PROJECT` launch put in its environment. All follow "What every answer
says", change nothing but the team's mail, write no ledger line and send no telemetry or OpenTelemetry record.
Each checks, on every call, that the record under that name still stands for that id (its own, or for a
pane worker the id its pane's shell was given), that the project matches the record (older workers use the recorded
folder's Git project) and that the worker is in
the team of a lead. The lead's session need not be there: a worker keeps its place while its lead's session
is away (ended, disconnected, or in a Claude Code `/clear`), and what it sends is kept for the lead.
If a check fails, `ok` is false, `state` is `failed` and `error`
says the worker has no team lead and to go on with the task. A record or folder that cannot be read just now
is not that: `error` says to run the command again once and, if it says so again, to go on with the task. A
question asked while the lead's session is away is taken and waits: the lead finds it in its inbox when its
session returns, and the worker gets the answer if it is still waiting then. A wait that ends at its timeout
with the lead still away says so in its `headline`. A question the lead asked a worker stays open for the
worker to answer while the lead's session is away. A worker whose launch is under half a minute old is given up to three seconds for
launch to finish adding it. Text files hold nonblank text of at most 4096 UTF-8 bytes.

**`routr ask`** asks the lead a question and waits for the answer.

- Required: exactly one of `--question-file <path>` (ask) and `--question <id>` (wait again for the answer to
  a question already asked).
- Used when given: `--timeout <duration>` (default `90s`; `0` looks once).
- Own fields: `state`, `message_id` (the question's, null when none was sent), `correspondence` (the answer's
  text, when `answered`). Sending or trying to wake the lead adds `wake` and, on an uncertain failure,
  `wake_error` for its own lead only, as on a recipient of `routr message`. While waiting, every ten seconds routr retries
  the wake for an unread question under the same rules, even after a turn-end reminder.
  Waiting again sends no second question.
- `state`: `answered` (the answer is marked read); `waiting` (no answer within the timeout: `next` has the
  command that waits again); `failed` (`error`: no team lead, an
  unreadable or oversized file, a question not taken, an answer that could not be read).
- Once the question has its `message_id`, a failure says that the question is kept, and `next` has
  `routr ask --question <message_id>`, which sends nothing.
- A question not taken, because the lead's inbox is full or the team's mail could not be read or did not take
  it, says in `error` to go on with the task and say in the report what would have been asked (after running the
  command again once, where another try can help).
- The same text from the same worker on the same UTC day is the same question: a repeated command finds it
  and its answer and sends no second one.
- The question reaches the lead's inbox and `requests`, and returns its `routr wait`. The lead answers with
  the tool `reply`. An answer starts no turn.

**`routr inbox`** lists and reads what reached the worker. Only leads can use `--open` or `--peer`.

- With no argument: `state: "listed"`, `messages` (each `{ message_id, from, request, reply_to, created,
  read }`, without text; `from` is `lead` or `worker`, and a worker's message also has `name`, the teammate's
  name, or null once routr has dropped that teammate's record) and `peers` (the names of the workers the lead lets this one write to
  whose records still stand).
- `read <id>`: `state: "read"`, `message` `{ message_id, from, request }`, with `name` as in the list, and
  `correspondence`, its text. Marks it read.
- `ack <id>`: `state: "acknowledged"`, `message` `{ message_id }`. A notice or answer leaves the list.

**`routr message`** answers the lead or sends a peer note. Give exactly one of the following forms.
Only leads can use `--project`, `--team`, `--request`, `status` or `cancel`.

- `--reply <id> --task-file <path>`: answers a question it has read. `state: "answered"`, `message`
  `{ message_id }`. Only the asker receives it. The answer also has `wake` and, on error, `wake_error`
  for the worker's lead as in `ask`. A peer note has no lead recipient and neither field.
- `--to <worker> --task-file <path>`: a note to one teammate the lead has allowed. `state: "sent"`,
  `message` `{ message_id }`. Refused when the lead has not allowed that pair. The same text to the same
  teammate on the same UTC day is the same note: a repeated command returns the first one's `message_id` and
  sends nothing again.

Peer notes use the same size limit and retention as other messages. A worker can have up to
32 outstanding peer notes across all its peers, leaving room for the lead. A lead can enable a pair
only for two of its own reachable workers. The workers cannot request an answer from a peer or broadcast.
Revoking the pair withdraws its deliveries. Granting the pair again does not restore access to old notes.
The owner can still inspect retained notes without marking them read or acknowledged.

A `message` or `inbox` command that is not done says why in `error`: a message id that is missing or is not one
says where to get one before the team is looked at, `read` and
`ack` of a message that is not there, was withdrawn or is another's give one answer, and a note or an answer for
a full inbox names whose it is (the lead's, or the teammate's name). Anything else the team's mail refuses says
to run the same command again once and, if it says so again, to go on with the task. `routr ask --question` with
an id the worker asked no question under says so, with `message_id` null; a question once saved or found keeps its
`message_id` when a later look fails, and `next` has the command that waits for it with `--question`: asking the
same file again could ask a second question.

A lead asks a worker with `message`, its address and `request: true`. The worker sees it at its next
`routr inbox`. To have a worker look, the lead sends it a line with `routr send --kind other`, which counts as
any send does. A reply or a note never counts as a send, a round or a fix.
