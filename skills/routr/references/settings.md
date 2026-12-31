# routr settings

Read this when the user asks to change a setting ("switch Grok Build to another model", "stop using Antigravity", "hold
back more of Claude"), or asks what one means. Change it with its flag. A setting that has no flag is a line in
`~/.config/routr/config.json` ("Settings with no flag" below).

Contents: the flags (the table below); When the file itself needs correcting; What each setting means; Settings with
no flag; routr's folders somewhere else; Another account of the same harness; OpenTelemetry export.

Use `grok` for Grok Build in settings and command arguments.

First read what is set now:

    routr setup --show

It prints the settings as routr reads them, as JSON, asks no harness and changes nothing. Then run `routr setup --yes`
with the flag for what they asked, run `routr setup --show` again, and tell the user what is set now and what else
changed with it (a saved effort the new model does not take is reset, for example). Changes that do not conflict
can go in one run. A flag that names a subscription (`--model`, `--effort`, `--basic`, `--standard`, `--strong`, `--hardest`, `--reserve`, `--use`, `--share`,
`--enable`, `--disable`) can be given once for each; `--channel`, `--decision` and `--otel-endpoint` once in all.

| The user wants to… | Run |
|---|---|
| change the everyday model on a subscription | `routr setup --yes --model grok=<id>`, an id from the harness's list (`routr doctor` shows the first of it and where the rest is; Claude Code also takes a model's full name, and Grok Build a listed id with an effort ending such as `-high`). To have no everyday model, the guided screen has "leave it to the lead agent" |
| change the everyday effort | `routr setup --yes --effort codex=high`, a level that harness takes for that model; Kiro's `auto` leaves it to the model. A Grok Build level is saved unchecked, since Grok Build lists none, and refused beside a model id that ends in an effort |
| set a model by work level | `routr setup --yes --basic '<subscription>=<model>[=<effort>]'`, or use `--standard` or `--strong`. Model and effort use the everyday checks. Use `<subscription>=off` to remove an entry: that works signed out too. |
| change the hardest work a subscription may take | `routr setup --yes --hardest grok=strong` (`basic`, `standard` or `strong`) |
| change how much routr holds back | `routr setup --yes --reserve claude=25%` (a share: 0.25 or 25%; 0% holds nothing back) |
| stop using a subscription, keeping its settings | `routr setup --yes --disable agy` |
| use it again | `routr setup --yes --enable agy` |
| add a harness installed since | `routr setup --yes`: it adds every harness that is installed and signed in |
| use a funded account for everyday work | `routr setup --yes --use codex=normal` |
| send work to an account before the others | `routr setup --yes --use claude=first --use agy=first` |
| keep an account for fallback | `routr setup --yes --use codex=fallback` |
| give a metered account a larger part of the launches | `routr setup --yes --share claude=3 --share codex=1` |
| make the split even again | `routr setup --yes --share claude=off --share codex=off`: each counts as 1. To use a metered account only once those set to `first` or `normal` have no room, `--use codex=fallback` |
| get early builds, or stop | `routr setup --yes --channel beta` / `routr setup --yes --channel stable` |
| set the ordered decision models | `routr setup --yes --decision typesafe,cloudflare:clef-flash`; for a hosted one the user then stores its key with `routr key set <provider>` in their own terminal (`setup.md`, step 2) |
| share anonymous outcomes, or stop | `routr telemetry on` / `routr telemetry off`: only when the user says so |
| export OpenTelemetry to their endpoint, or stop | "OpenTelemetry export" below: only when the person asks |
| add another Claude Code or Codex account, or remove one | "Another account of the same harness" below |

Full setup, including `routr setup --yes` and `routr setup --force`, can register user hooks and an MCP server for
Claude Code and Codex. Team commands work without registration. Pass `--no-teams` when the person only wants to update routing settings. See "Optional
local teams" in `setup.md` for opt-outs and the Codex hook review.

When setup refuses a flag it says why: tell the user that, and do not work around a refused flag by editing the
file. A subscription that is turned off keeps every setting and gets no work until it is on again.

## When the file itself needs correcting

Some entries in the file routr cannot use, and leaves out: `routr doctor` lists each under the settings file, and
`setup --show` names them only in its notes.

- An entry under `subscriptions` whose name is no harness: a misspelt one, or an extra account written beside its
  harness instead of under its `accounts` (below). It gets no work. (An entry named `cursor` is read as `grok`; beside
  a `grok` entry, the `grok` one is read.)
- A harness's entry, or `subscriptions` itself, written as anything but an object (text, a number, a list, `null`). Until it is corrected or
  deleted, every `routr setup` and `routr doctor --fix` but `--show` and `--force` is refused, and the refusal says
  so. `routr setup --account` is also refused while that harness's
  `accounts` is a list, text or a number, with `--force` too: that one is corrected in the file.

Offer the correction: show the user the entry and what it should be, and write it only with their yes, as for a
setting with no flag (below). The other way out is `routr setup --force`, which
rebuilds the whole file from what routr suggests. It keeps each subscription's use, billing, share, models by
work level, extra accounts (with what is written on them) and being off, the update, telemetry, decision-model and
OpenTelemetry choices, and a `sure_at` other than 0.8. A harness's reserve, hardest work, everyday model and effort
go back to the suggestions, as do most other settings: say so, since work may then reach a subscription the user had
limited. From a file that is not valid JSON, or not `{ … }`, it keeps nothing, and from a `subscriptions` that is
not, no subscription's choices: offer to correct the file instead. A
harness that is not installed and signed in loses its entry, with its settings, unless it holds extra accounts:
tell the user which before you ask. It saves the old file beside it as `config.json.bak`. Run it
only with the user's yes; its `did` lines that start `--force:` say what the rebuild itself changed. Afterwards
compare `routr setup --show` with the backup, and tell the user each setting
that changed.

## What each setting means

Every value is the user's preference. None describes a model.

- **`reserve`:** the share of a subscription routr holds back from workers, so the lead and anything the user runs
  outside routr still have room. It shrinks as a window nears its reset.
- **`hardest_work`:** the hardest work routr may send to a subscription. `basic`: rote or well-specified work.
  `standard`: the worker must find something out or choose an approach. `strong`: a wrong or shallow result would be
  expensive and hard to notice.
- **`default_model` and `default_effort`:** the user's everyday model on that harness. The lead starts from it and
  moves up or down with the work, unless `by_level` names a model for the work's level. With none set, the lead picks from the harness's list each time. doctor warns when
  a harness no longer lists the model; it cannot check a Claude Code model given by its full name, a Grok Build id (its list leaves out the ids
  with an effort ending, so one off the list is kept as typed), or an extra account's.
- **`by_level`:** optional model and effort entries for `basic`, `standard` and `strong`. The lead sees the matching
  entry as `your_choice` when weighing work at that level, and starts from it. Doctor flags entries missing from a
  closed harness list. An entry above the account's `hardest_work` is kept and never shown.
- **`use`:** `first`, `normal` or `fallback`; unset means normal. The order accounts get work in, across harnesses: each
  use waits until no account before it that can do the work has room. Accounts with the same use share the work. To use up
  subscriptions before a metered account, make them `first` and leave it `normal`. The advice names the account that comes
  first, and the lead may go to another harness with a reason; within one harness a launch with a task refuses a fallback
  account before its turn, unless the lead gives one (`--account-why`).
- **`share`:** a whole number from 1 to 99, a metered account's weight in the launches on the accounts with the same use;
  unset counts as 1, and so does each subscription beside it. `claude` 3 and `codex` 1, both metered, is about three
  workers on Claude for every one on Codex. An account whose room is unknown counts as having room. It is next when it is
  further behind its part than the subscriptions, counted together, are behind theirs, unless a subscription of its own harness with the same use has room: then it waits, whatever its
  share. The lead still weighs fit. routr reads the launches in the default ledger.
- **`billing`:** `included` or `metered`, to set only when the harness cannot show which it is. routr detects a seat
  paid per use from the harness's own answers. For a Claude seat that shows no usage windows and that routr does not
  recognise, the advice says "no usage windows": `"billing": "metered"` settles it, or `"billing": "included"` when
  the seat has a quota.
- **`prefer`:** the user's standing preference for a kind of work (`implement`, `debug`, `refactor`, `review`,
  `research`, `test_writing`, `docs`), such as `"research": "strong"`. Shown to agents as advice, never forced.
  Unset, it is `research` and `review` at `strong`; a `prefer` written in the file replaces both.
- **`sure_at`:** how confident the decision model must be for routr to call a level settled. Unset, it follows the
  model that answered; a value set here applies to every decision model.
- **`risk_above`** (0.75): the decision model gives a probability that a mistake in the work would be costly to
  undo or reach far; above this value, routr's advice says so.
- **`fallback_level`** (`standard`): the level routr gives when no decision model answers.
- **`cause_repeat_days`** (7): how far back `routr record` looks among judged runs in the same project for the same `--cause-detail`
  before it says the cause came back. 0 turns that off.
- **`auto_update`** (on): routr checks for a new release in the background, at most once a day, and uses it from the
  next run. Off, the user updates by hand with `routr update`, and `routr update --check` looks.
- **`update_channel`** (`stable`): `beta` also takes beta and release-candidate builds. Going back to `stable` never
  installs an older version by itself: the user stays where they are until a stable release is newer, or runs
  `routr update --force`.

## Settings with no flag

`billing`, `prefer`, `sure_at`, `risk_above`, `fallback_level`, `cause_repeat_days` and `auto_update` have no flag.
Leave them alone unless the user asks. To change one, read the file itself, not `setup --show`, which shows an extra
account as a subscription of its own where the file nests it. Show the user the line and where it goes, and write it
only with their yes.

- `prefer`, `sure_at`, `risk_above`, `fallback_level`, `cause_repeat_days` and `auto_update` are at the top level.
- `billing` goes inside its subscription: `"subscriptions": { "claude": { "billing": "metered", … } }`.
- An extra account is inside its harness's entry, as its folder alone or as an object with settings of its own:
  `"claude": { "reserve": 0.25, "accounts": { "max2": "~/.claude-max2", "work": { "folder": "~/.claude-work", "use": "fallback", "billing": "metered" } } }`.
  A setting the account leaves out is its harness's, except being on or off, which each account has for itself.
  `null` for its `default_model`, `default_effort`, `by_level` or `share` means it has none where its harness has one.
  An account's own `by_level` replaces its harness's whole table.

## routr's folders somewhere else

When `ROUTR_HOME` is set in your environment, routr's settings, keys, ledger, worker records and cache are under that
folder, not the home folder: `routr doctor` prints the settings file's real path, and a path in this skill that
starts `~/.config/routr`, `~/.local/share/routr`, `~/.local/state/routr` or `~/.cache/routr` is under that folder.
Harness sign-ins and the skills stay where they are. Workers you launch get the same value, so their routr commands use the same folders; an existing pane
keeps its own, and launch warns. Commands run without it, or with another folder, do not see these workers. Do not
set, change or unset it yourself: it is the user's choice of which routr setup you work in. Set to anything but a
full path with no `..` in it (an empty value counts as unset), every command you run but help stops with one line saying so and exit 2: tell the user.
A harness's team hook says nothing there, so a session that joined no team can be the only sign of it.

## Another account of the same harness

Claude Code and Codex can each have more than one account, each signed in from its own folder.

- **You never sign in for the user.** Add an account they have already signed in to with
  `routr setup --yes --account claude-work=~/.claude-work`, under a name no account has yet: the harness's name, `-`,
  then lower-case letters, digits, `-` or `_`, starting with a letter or digit, 32 characters in all at most. routr checks that
  folder's sign-in and refuses until it is signed in, saying what the user runs. For Codex the folder has to exist
  first: `mkdir -p <folder>`, then `CODEX_HOME=<folder> codex login`. In PowerShell,
  `mkdir` takes the folder without `-p`, and the variable is set first, to a full path, in a terminal they close
  afterwards: `$env:CODEX_HOME="$HOME\.codex-work"; codex login` (`CLAUDE_CONFIG_DIR` below is set the same way).
- **A person can do all of it in the guided screen** (`routr setup`, then Subscriptions, then "+ Add another …
  account"), sign-in included.
- **For Claude Code, have the user open it in that folder once** and answer its first screens, or a worker stops at
  them: `CLAUDE_CONFIG_DIR=<folder> claude --dangerously-skip-permissions`. Codex needs no such step. Setup links
  routr's skills into a Claude Code account's folder; `routr skill install` repairs the link if doctor says it is
  missing.
- **It is then a subscription of its own,** named `<harness>-<name>` (`claude-work`), with its harness's settings
  until it is given its own by the same flags (`--reserve claude-work=10%`, `--use claude-work=fallback`,
  `--hardest`, `--model`, `--effort`, `--basic`, `--standard`, `--strong`, `--share`, `--enable`, `--disable`). Turning the harness off does not turn its
  accounts off: disable each one the user wants to stop using.
- **Remove it** with `routr setup --yes --remove-account claude-work`. Its folder, its sign-in and the skill links
  in it stay as they are.

## OpenTelemetry export

Separate from anonymous telemetry. Never turn it on unasked.

- **On:** `routr setup --yes --otel-endpoint <url>`, with the person's own base endpoint: HTTPS, or HTTP on
  loopback, with no user name, password, query or fragment in it. routr adds each signal's path.
- **Headers:** the person sets them, in their own terminal, with `routr key set otel-headers`, as comma-separated
  `name=value` pairs. Do not ask for a header value or pass one through this conversation. `routr doctor` and
  `routr setup --show` say whether headers are set, absent or invalid, without showing them.
- **Off:** `routr setup --yes --otel-off` removes the person's consent and has what is still queued discarded.
  `OTEL_SDK_DISABLED=true` or `ROUTR_OTEL=0` only stop export for the processes that have that variable: they
  revoke nothing.
- **What it sends:** traces, logs and a subscription headroom gauge, with repository names, relative paths and ids
  in them; never a brief, a report or a secret.
