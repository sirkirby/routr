# Setup and settings, in full

Everything `routr setup` asks and writes, every setting, and how each is detected. You do not need it to start: run
`routr setup` in a terminal and answer its questions, or ask your agent to set routr up. Your agent follows its own copy
of the steps, in the routr skill.

You need the `routr` command (one standalone binary; `routr --version` shows it) and at least one harness installed and
signed in: Claude Code, Codex, Grok Build, Antigravity or Kiro. To see workers as they run, use the Herdr app (tabs) or
herdr in a terminal (panes): step 5. Without either, workers run headless. If `routr` is missing, install it first:

macOS and Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/sirkirby/routr/main/install.sh | sh
```

Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/sirkirby/routr/main/install.ps1 | iex
```

If the script says `~/.local/bin` is not on your PATH, add it now ([step 6](#6-path)) and open a new terminal: the commands
below call `routr` by name. Run in a terminal, the script goes straight on to `routr setup` (step 3).

## 1. Check

    routr doctor --verbose

It changes nothing. Plain `routr doctor` is the short form: what is ready, then the steps to take. With
`--verbose` it reports which harnesses are installed and signed in, which have a live usage source, whether
each decision-list entry answers, and whether a config exists. A harness that is installed but not signed in gets no work
(dispatch, launch) until you sign in, and setup neither adds it, turns it on, nor asks it for models or effort
levels, unless one of its extra accounts is signed in; one already on can still be turned off. Setup shows the
command to run beside it (greyed when it cannot be
chosen), `setup --yes` notes each one it did not add ("<name> left out: …"), doctor names the command, and routr never
starts a sign-in itself (the guided screen offers one only for an extra account you are adding, or one in its list that is not signed in). Lines marked `!!` need fixing, and it ends with a numbered list of what to
do next. `routr setup` does the writing (step 3): alone in a terminal it asks its questions, and with `--yes` and flags it
asks nothing, which is how an agent runs it. `routr doctor --fix` is the same
command and asks nothing either, in a terminal too. It is safe to run again: it fills in what is missing (a skill left behind by an older routr, a harness
installed since) and leaves the rest alone.

Doctor also checks both skills and, for eligible default accounts, the hooks and local MCP entry.
Run it in a Git checkout to check whether routr can read that project's team store. An empty store
needs no repair. If it is unreadable, check the checkout and your access to the private team folder.
If doctor names a link in the state path, preserve the contents and replace the link with a real directory.
If an extra account has a skill copy with personal files, move them aside before refreshing the copy.
`routr doctor --json` gives the same checks in `harnesses`, `wiring` and `team_store`.

For Grok Build, routr runs the command `grok`, so that name must be on PATH. Its subscription is named `grok`.
routr does not run the Cursor CLI (`cursor-agent`), which Grok Build is replacing. Its vendor's way across is a
command you run yourself, so a machine can have the Cursor CLI and no `grok`: there, `routr doctor` and `routr
setup` say so, with that command.

## 2. Decision models

The first answering model in an ordered list reads each brief and report. Choose a first one and, if you like, a backup.
What each needs, and how it did on routr's tests:

- **TypeSafe's Jev** (the default): gets the most levels right on the 36 real tasks in routr's tests (30), and 79
  of all 104. Needs a
  TypeSafe API key, made at https://console.typesafe.ai/keys
  (TypeSafe's quick start shows the step: https://docs.typesafe.ai/introduction/quickstart).
- **Cloudflare's Clef on Workers AI** (`cloudflare`): if you, or your organisation, already have a Cloudflare account. 72 of 104 levels right, more often too high than too low. Needs a Cloudflare API token with
  Workers AI Read, the only permission routr needs (https://dash.cloudflare.com/profile/api-tokens), and your account ID. What Workers
  AI's free allowance covers is on Cloudflare's pricing page. `cloudflare:clef-flash`, a smaller model, reads levels too low more often.
- **OpenAI's GPT-6 Luna** (`openai`): metered on your OpenAI account. 85 of 104 levels right, but more of them too
  low than Jev, fewer right on the real tasks (26 of 36), and more often wrong that a brief is self-contained. On a few
  briefs it refuses a question every time: routr then asks the next model, or uses the fallback level, so give it a
  backup. Needs an OpenAI API key (https://platform.openai.com/api-keys).
- **Clef Flash on your own machine through Ollama** (`ollama`): free, and what routr asks it stays on the machine (unless `OLLAMA_HOST` names a server elsewhere). A hosted model in your list is asked first. Ollama 0.40.1 or
  later, then the build `routr doctor` names: `clef-flash:9b-mxfp8` on Apple Silicon (12 GB), `clef-flash:9b-q8_0`
  elsewhere (11 GB). It needs a GPU or Apple Silicon: on a CPU alone a brief takes longer than routr waits. 70 to 72
  of 104 levels right, more often too low. The model is a download of more than 10 GB.

To choose two models, run `routr setup --yes --decision typesafe,cloudflare:clef-flash`.
One choice works too. First setup also refreshes local team registrations. Once a config exists,
editing settings by flag skips registration. Run `routr setup --yes` alone for full setup without prompts.
Equivalent decision settings are kept as they are; duplicate choices are dropped with a warning.
The guided screen offers a first model and an optional backup. Ollama is tried after every hosted entry, whatever
its position in the list, because it may need to load. Each hosted attempt has an 8 s cut; the whole decision has
one deadline (10 s hosted-only, 30 s when local is included). A temporary failure or absent key moves to the next;
a refused key or unreadable reply stops and is reported. If none answers, advice uses `fallback_level`.
`ROUTR_DECISION_MODEL` replaces the list with one model for that call.

Store a key yourself, in a terminal of your own, outside any agent's conversation, so it never passes through one.
The command asks for the key there:

    routr key set typesafe        # or: routr key set cloudflare (it asks for the token, then the account ID), or routr key set openai

It asks without showing a secret, saves it to `~/.config/routr/env` readable only by you, and makes one test call
(`--no-verify` stores it without the call).
Storing a key keeps the list as it is; for a provider not in your list, Ollama included, `key set` also prints the
command that adds it. Plain `routr key set` chooses the first listed provider that needs a key; a local-only list
says none is needed. Then run `routr doctor`: it names the decision models that answer, and gives the step, with its reason, for any that does not.

If you would rather manage keys yourself, exporting `TYPESAFE_API_KEY` (or `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID`) in your shell profile works too, and wins over the saved file. For OpenAI, use `routr key set
openai`: an `OPENAI_API_KEY` in the shell also reaches every headless worker started from it, Codex included, and an exported
one wins over the saved key, so leave it unset for routr. Do not put a key
in a project `.env`: routr does not read one, and it risks being committed.
Without a decision model routr still answers: `dispatch` gives your fallback level with the accounts and their room,
and `check` leaves the report to the lead.

## 3. Config

For each subscription you settle:

- your everyday model there, from the harness's live list, which `routr doctor --verbose` prints (twelve at most; `routr doctor --json` has all; Claude Code lists only its aliases,
  and its help says it also takes a model's full name; Grok Build's names model families, and it also takes one with an
  effort ending such as `-high`);
- the hardest work you will send it: `basic`, `standard`, or `strong` (what each means is below);
- the reserve: the share routr holds back from workers, so the orchestrator and anything you run outside routr still have
  room (0% holds nothing back);
- its use, the order accounts get work in: `first`, then `normal` (everyday work, funded enterprise usage included), then
  `fallback`, each once no account before it that can do the work has room;
- if you want one, a model, with an effort or without, for a level of work. The lead starts from it when it weighs that
  account for work at that level.

By flags, which is how an agent does it once you have agreed the choices:

    routr setup --yes --model claude=<id> --hardest grok=standard --reserve claude=25% --use codex=normal ...

`--basic`, `--standard` and `--strong` each take `<subscription>=<model>[=<effort>]`. Choices you made before stand until
you change them.

Or run `routr setup` alone in a terminal: it is a guided screen. When no decision model answers, it
asks for one and its key first. The first time it then asks which subscriptions routr may use, then each one's model (from the harness's live list, typed to filter; for Claude Code a full model name that is not
listed is offered "as typed", chosen by its number in accessible mode), effort, hardest
work, optional models and efforts by work level, reserve, and account use, then whether you have another Claude Code or Codex subscription to use too (a list:
"No, carry on" first, then "+ Add another … account" for each),
then, when a metered account takes turns with another of the same use, its launch
share (no share, 1 to 5, or another weight up to 99; no share removes it), then whether to share anonymous outcomes and to export OpenTelemetry, then lists the changes.
Setup saves a decision model's key when you type it and
reports any sign-in you ran even if you leave without saving settings. Run again,
it shows what is set, extra accounts among the subscriptions, and a menu: Subscriptions (each one with its settings, an
extra account with its folder beside it, and "+ Add another … account" lines), turning subscriptions on or off, the update
channel, the decision model, telemetry (until answered), OpenTelemetry export, or walking through everything, then
a chance to review, save or discard changes. A hardest work, reserve, account use or launch share the file holds in a way
routr does not read (`null`, a misspelt level, a reserve in quotes) is listed, and offered as each question's starting
answer, as routr reads it: its default, or for an extra account's hardest work, reserve and use its harness's. A run
without `--force` leaves it in the file as written until that question is answered, and lists a harness's
hardest work or reserve that is missing as the suggestion its save writes. An entry under `subscriptions` whose name is
no harness (a misspelt one, an account written beside its harness instead of under its `accounts`) is none setup sets
up: the guided screen does not list it among the subscriptions, and a run without `--force`, guided or with flags, leaves it in the file as
written, but for `metered_rank` and `assumed_headroom`, which do nothing and are removed from any entry.
Arrow keys choose, Esc goes back,
Ctrl+C stops with your settings unchanged (a key you typed stays saved, and setup says so). `ACCESSIBLE=1` asks the same
questions as numbered lines, for a screen reader.

**Local teams.** Agents in the same Git project can exchange messages on this machine.
Install, every update, first and full setup and `routr doctor --fix` refresh the skills and register
hooks and a user MCP server for each supported, signed-in default account, also one your settings do not
list, unless you turned it off there. This happens even
when the installer skips guided setup. Turning off a subscription leaves existing registrations intact.
Use the installed `routr skill install` to retry without prompts. Check `wiring` even on exit 0.
A source checkout, `--config` or `ROUTR_HOME` skips hook and server changes.
Keep `CLAUDE_CONFIG_DIR` unset and `CODEX_HOME` at its default.
Codex gets four command groups and Claude Code five: its fifth runs on routr's own tool calls, so the
team tools follow a session you resume. The `Stop` hook can continue a lead's turn once to
point it to new mail. It gives the inbox commands without any message text. If doctor says a
registration is missing or incomplete (`outdated` hooks in its `--verbose` listing), run `routr doctor --fix` to
add missing groups and remove retired ones.

- `skipped` can mean the harness is missing from PATH or you disabled hooks in the harness, including
  Claude Code's `disableAllHooks`. If another run holds the lock, let it finish.
- A command that gave no answer is `needs_you`. Run `routr doctor --fix` to try again. The next update
  also retries. If uninstall stopped, run `routr uninstall` again.
- For `needs_you`, follow `next`. Check a missing default folder. Routr will not write through a link or
  to a non-regular settings file because its entries name this machine's binary. Use a regular local file.
  If your own server is named `routr`, rename it before retrying. Restore a changed hook or server or
  remove only a leftover you can verify.
- Before moving the binary, preview with `routr uninstall --dry-run`. Uninstall works signed out and
  removes verified entries and team messages even without `--purge`. If a harness command is missing,
  follow the `manual` steps for the entries left behind.
- New Claude registrations require Claude Code 2.1.139 or later for separate hook arguments.
  If routr cannot confirm the version, check `claude --version`, update if needed and retry.
- For Codex, `hook_trust` says whether all four commands may run. `allowed` needs no action.
  For `not_allowed` (first review) or `changed` (review again), run `codex`, then type `/hooks`.
  If Codex shows "Hooks need review" first, choose "Review hooks". Start a fresh Codex session after
  allowing the named hooks. Only you can allow them. While review is pending, run
  `routr team` in the session's shell to use the local MCP tools. A Codex lead's team commands
  can remind you until one of the hooks that waited runs for a lead, or wiring finds none waiting.
  Uninstall clears the reminder. If you turn off hooks in Codex, wiring clears it and
  reports `skipped`. If you disable a single hook and the rest are allowed, wiring reports
  `hook_trust` as `turned_off`.
  For `unknown`, routr could not tell. Check `/hooks` yourself
  once the commands are in place. If you continue without
  trusting them, Codex may ask again at each start. Codex warns when it loads hooks from both `hooks.json`
  and `config.toml`. To keep your hooks in one file, routr adds its groups to `hooks.json` when Codex says it
  loads your hooks from there and none from `config.toml`, and to `config.toml` otherwise, also when Codex
  cannot say. They stay in that file. With hooks of your own in both files the warning is yours to
  settle. Avoid editing `hooks.json` during registration and removal.
- On Unix, you must own your harness settings, their folders and the team store's parent folders.
  Routr accepts group-writable paths and refuses world-writable ones. The team store itself stays private.

Check the skipped items even if setup succeeded. See [local team settings](contracts.md#local-team-settings)
for receipt checks and recovery.

Setup writes `~/.config/routr/config.json` for the harnesses found. A subscription with no `--model` gets no default (Kiro's is `auto`), and the orchestrator picks from the
live list; one with no `--hardest` or `--reserve` gets the suggestion. An existing config is kept: setup adds
harnesses found since, fills a missing `hardest_work` or `reserve`, and applies any flag given, leaving everything
else alone. Unknown flags are refused before any changes. Saving removes `metered_rank` and `assumed_headroom`
from every harness's entry; those old keys do nothing. Reading settings leaves the file alone. A `subscriptions.cursor` entry, Grok Build's
name in routr before it was `grok`, is read as `subscriptions.grok`, with a note; any `routr setup` run that writes
the file, `routr setup --yes` included, renames the key and says so (`--show` only reads, and a run refused over an
entry that holds no settings, below, writes nothing). If both keys are present, the `grok` entry is the one read
and setup removes the old key; a `grok` entry that holds no settings is left out like any such entry, and the old key
with it. Every write keeps the old file as
`config.json.bak`. `--force` rebuilds it from the suggestions for the harnesses found now, keeping telemetry, updates
and channel, the decision models, the OpenTelemetry export, a `sure_at` you set (but 0.8, which an older setup
wrote by default: the rebuild drops it and says so, so if you chose 0.8 put it back by hand), and for each
subscription it writes whether it is off, its account use, billing, launch share, models by work level and extra
accounts. From a file that is not valid JSON, or not `{ … }`, it can keep none of this, and from a `subscriptions`
that is not, nothing of any subscription's. A harness not found now is left out of the file, unless extra accounts are listed under it: then its entry
stays as it was, but for `metered_rank` and `assumed_headroom`, which do nothing. Run in a terminal, `routr setup
--force` walks every question, as the first run does, and each starts from what the rebuild would write with nothing
answered, its kept extra accounts included; when no subscription can be turned on, it goes on to the review. Its
review then lists two things, in this order: what the rebuild itself changes in the file (an everyday model, effort,
hardest work or reserve going back to the suggestion, a subscription added or no longer written, a key under Grok
Build's former name renamed or removed, a file or a `subscriptions` that held no settings written anew, any other setting not kept), then what
was answered, as changes from the rebuild. Saving writes exactly that, and with only the rebuild's own changes there
is still something to save. A forced run with `--yes` or flags has no review: it says the same first list where it
says what it did, each line starting `--force: `, then what its flags changed, as changes from the rebuild. Each thing is said once:
what a run says in a line it has in any run (a `sure_at` of 0.8 dropped, a key under Grok Build's former name renamed
or removed, `metered_rank` or `assumed_headroom` taken out of an entry that is kept) is left out of that list. **To change a setting later**, run
setup with just that flag, for example `routr setup --yes --hardest grok=strong`. Unset `use` means normal, whatever the reading. Every value is
your preference, and none describes a model. `routr doctor` flags a setting that is missing or invalid, with
the command that fixes it.

- `subscriptions`: one entry per subscription the orchestrator may launch on, named `claude`, `codex`, `grok`, `agy`, `kiro`.
  An entry under any other name is no subscription: routr leaves it out with a note, which doctor shows, reads no
  settings from it, and the advice does not rank it. The one exception is a harness's former name (`cursor`), read as
  its current one (below). A harness's entry, or `subscriptions` itself, written as anything but an object (text, a number, a list,
  `null`) holds no settings: routr leaves it out with a note too, and every `routr setup` run but `--show`, which only
  reads, and `--force`, which writes each entry anew, is refused before anything is asked or written, until it
  is corrected or deleted in the file.
  - `reserve`: the share of that subscription routr holds back from workers, so the orchestrator and anything you
    run outside routr still have room (0.25 holds back a quarter; 0 holds nothing back). It shrinks
    as a window nears its reset, since unused capacity expires then.
  - `hardest_work`: the hardest work routr may send to it. `basic`: rote or well-specified work; a small, fast model
    is enough. `standard`: the worker must find something out or choose an approach. `strong`: a wrong or shallow
    result would be expensive and hard to notice.
  - `default_model` and `default_effort`: your everyday model on that harness, chosen from the live list
    `routr doctor --verbose` prints (routr keeps no model list of its own). Claude Code lists only its aliases, and its help says it also takes a
    model's full name, so for Claude an id off the list is kept as typed. The orchestrator starts from it and moves up or down with the
    work. Doctor warns when the harness no longer offers it. It cannot check a Claude id off the alias list: if Claude
    Code stops taking one, a pane worker's pane says so, and a headless worker's turn fails. Grok Build's list leaves out
    the ids with an effort ending, so a Grok Build id off the list is kept as typed and not checked either. Nor is a
    Grok Build effort: no command of its lists a model's levels, so setup takes any one word, the guided screen asks
    for it in words where it offers a list for the others, and a level the model does not take shows only on a
    worker's screen. A Grok Build id that ends in an effort is the model at that effort: setup keeps no everyday
    effort beside it, removes the one set when the model changes to such an id, and refuses `--effort` for it. Kiro's are
    suggested as `auto` and `auto`: Kiro's own router, with effort left to the model (no `--effort` is passed, so
    nothing is saved to your Kiro settings).
  - `by_level` is an optional table keyed by `basic`, `standard` or `strong`, each with a string `model` and an optional
    string `effort`. For example, `"by_level": { "basic": { "model": "<id>" }, "strong": { "model": "<id>", "effort": "high" } }`.
    `dispatch` and `usage` show the entry for the level they rank at as `your_choice` (`usage` with no `--level` ranks at basic). The lead decides whether the choice suits
    the work. The guided screen can skip the table or edit each level through `hardest_work`, with “no entry” for a
    model and “none” where the harness lists efforts. Doctor flags saved models missing from a closed live list.
  - Missing usage means room unknown (`usable: null`), still offered; a failed read is listed in `unavailable`.
  - `billing`: `included` or `metered`, only when the harness cannot show which it is. A Codex Enterprise seat on
    flexible pricing is detected (no windows, unlimited credits). So is Claude signed in with an API key,
    from `claude auth status` (`"authMethod": "api_key"`), and Claude through a cloud provider such as
    Bedrock or Vertex: both read as `metered`. So is a usage-based Claude
    Enterprise seat (`"subscriptionType": "enterprise"`), but only when its
    `/usage` answered with no windows; an Enterprise seat with a quota is ranked on its windows. Any other Claude seat
    that shows no usage windows (a plan routr has not seen) is left to you: the advice says "no usage windows", and `routr doctor` lists it as a next step. Set
    `"billing": "metered"` for such a Claude seat by hand; `"billing": "included"` says the seat has a quota and clears
    the same step. Your setting wins over what routr detected, while no windows arrive. Leave it out otherwise.
  - `use`: `first`, `normal` or `fallback`, independent of billing; unset means normal. The order accounts get work in, across
    harnesses: each use waits until no account before it that can do the work has room, and accounts with the same use share
    the work ([how](ranking.md)). To use up subscriptions before a metered account, make them `first`. The advice names the account that comes first; a lead may go to another harness with a
    reason. Within one harness, `routr launch` refuses a fallback account before its turn, unless the lead gives a reason. This preference
    does not infer or enforce a shared prepaid balance or personal allowance. Set it with `--use name=first|normal|fallback`.
  - `share`: a whole number from 1 to 99, a metered account's weight in the launches on the accounts with the same use. An
    account without one counts as 1, and so does each subscription: `claude` 3 and `codex` 1, both metered, is about three
    workers on Claude for every one on Codex. A cap keeps its seat in while there is room; at its limit or reserve it
    leaves. routr goes by the launches in the default ledger, and an account further behind its part than the subscriptions, counted
    together, comes next, except one whose own harness has a subscription with the same use: it waits while that has room, whatever its share.
    Room decides among subscriptions. Guided setup asks for it (Launch share) for each metered account that takes
    turns with another account of the same use that is on and signed in (for an account you add in that run, beside a
    metered one that was already there); a metered weight can be configured before room returns. Set it with `--share name=<1-99>`, remove it with `--share name=off`.
  - `accounts`: more accounts of that harness, each a name and the folder it is signed in from. A new account's name
    is a-z, 0-9, `-` and `_`, starts with a letter or a digit, and is 32 characters at most with the harness's name
    (one already in the file under another name is used, pointed at another folder and removed as it is named). Add one in
    guided setup, without leaving it: Subscriptions, then "+ Add another Claude Code account" (or Codex). It asks a
    name and suggests the folder (`~/.claude-<name>`); where that folder is not signed in it offers to run the
    harness's own sign-in there and then, and for Claude Code to open it once for its first-run screens; then its
    hardest work, models by work level, reserve and account use. It is then a subscription in the list like any other; one that is not signed in offers "Sign in now" there, then the same first-run opening; and "Remove this
    account from routr" takes it out (`--remove-account <name>` by flag), leaving its folder and
    sign-in as they are. An account whose harness is no longer installed stays in the list, with why, and can be removed either way. By flag, or when an agent does it for you, sign the folder in yourself first, then `routr setup --yes --account claude-work=~/.claude-work`: routr checks that folder's sign-in with the harness's own
    status command and refuses until it is signed in, saying what to run (`CLAUDE_CONFIG_DIR=<folder> claude auth login`;
    `CODEX_HOME=<folder> codex login`, which needs the folder made first; in PowerShell set the variable first, to a full path: `$env:CODEX_HOME="$HOME\.codex-work"; codex login`), since only the guided screen runs a sign-in, and only when you say yes. The folder is
    a harness's whole home, so for Claude Code open it there once, the way routr starts workers
    (`CLAUDE_CONFIG_DIR=<folder> claude --dangerously-skip-permissions`), and answer its first screens: a worker
    stops at them otherwise, then run `routr skill install`, which links routr's skills into the account's folder. Codex needs neither step: it reads the skills from the shared folder. Each is a subscription named `<harness>-<name>`
    (`claude-work`) with the harness's settings, written as its folder alone. Give it a setting of its own with the
    same flags as any subscription (`--reserve claude-work=10%`, `--use claude-work=fallback`, `--hardest`, `--model`,
    `--effort`, `--basic`, `--standard`, `--strong`, `--share`, `--enable`, `--disable`): it is then written as `{ "folder": ..., "reserve": 0.1, ... }`,
    and every setting it leaves out stays its harness's. An account's own `by_level` replaces the whole table. `null` for its `default_model`, `default_effort`, `by_level` or `share`
    means it has none where its harness has one (guided setup writes it for "leave it to the lead agent" and "no share"). It is turned on or off on its own: turning the harness off
    leaves its accounts as they are. `accounts` takes Claude Code and Codex only. An account routr cannot use (a
    folder that is not a full path or under `~/`, a folder another account lists) is left out
    with a note saying why, which doctor shows, and launch refuses it. While an installed harness's `accounts` hold one
    left out, or are written as anything but an object (`null` is none), guided setup adds no account for that
    harness and says so, and `routr doctor` says why: the screen does not list that entry,
    so an account added beside it could take its name or its folder. Correct or delete the entry in the file, then
    run `routr setup` again. `routr setup --account <name>=<folder>` over an entry written as neither a folder nor an
    object (a list, a number) puts the folder in its place, and is refused while `accounts` itself is written as
    anything but an object (`null` is none). The harness's own entry runs on the folder the
    environment names (Claude Code's `CLAUDE_CONFIG_DIR`, Codex's `CODEX_HOME`), or on its default. Where that is an
    extra account's folder, the two are one login and routr ranks it once, as the account. Claude Code's own
    `~/.claude` is run with the variable unset, which is how Claude Code finds that folder's sign-in.
    Example: `"claude": { "hardest_work": "strong", "reserve": 0.25, "accounts": { "max2": "~/.claude-max2", "work": { "folder": "~/.claude-work", "use": "fallback", "reserve": 0.1 } } }`.
- `prefer`: your standing preference per kind of work (`implement`, `debug`, `refactor`, `review`, `research`,
  `test_writing`, `docs`), for example `"research": "strong"`. Shown to agents as advice, never forced.
- `sure_at` (unset: the decision model's own measured bar; Jev 1.16's is 0.8), `risk_above` (0.75), `fallback_level`
  (`standard`): the defaults suit most people. A `sure_at` set by hand applies to every decision model.
- `cause_repeat_days` (`7`): how many days back `record` looks for the same `--cause-detail` in a project before
  saying it came back; `0` turns that off.
- `auto_update` (`true`): routr checks for a new release in the background at most once a day and uses it from the
  next run. Set it to `false` to update only by hand with `routr update`. `routr doctor` reports a
  newer release only from that daily check (it asks GitHub nothing itself); with it off, `routr update --check` looks.
- `update_channel` (`stable`): which releases updates install, the daily one and `routr update` alike. `beta` also
  takes `-beta.N` and `-rc.N` builds, and moves to a stable release once it is the newest. Set it with
  `routr setup --yes --channel beta|stable`. Going back to stable never installs an older version by itself: you
  stay on the pre-release until a stable release is newer, or run `routr update --force` to take the newest stable now.

## Changing one setting

Ask your agent ("switch Grok Build to Grok 4.7", "stop using Antigravity", "hold back more of Claude"), or use the flag
yourself. Only `billing`, `prefer`, `sure_at`, `risk_above`, `fallback_level`, `cause_repeat_days` and `auto_update` have
no flag: they are lines in the file. First read what is set now:

    routr setup --show

It prints the settings as routr reads them, as JSON, asks no harness, and changes nothing. Then run `routr setup --yes`
with the flag for the change; the output lists what it changed. Flags can be combined in one run, and one that names a
subscription can be given once for each. `--decision`, `--channel` and `--otel-endpoint` take one value, and given
twice only the first counts: give the decision models as one comma-separated list.

| To… | Run |
|---|---|
| change the everyday model on a subscription | `routr setup --yes --model grok=<id>` (from the harness's live list: `routr doctor --verbose` prints it; for Claude Code the list is its aliases, and its help says a model's full name also works; Grok Build also takes a listed id with an effort ending such as `-high`) |
| change the everyday effort | `routr setup --yes --effort codex=high` (one of the levels that harness takes for that model; Kiro's `auto` leaves it to the model; a Grok Build level is saved unchecked, since Grok Build lists none, and refused beside a model id that ends in an effort) |
| set or remove a model for a work level | `routr setup --yes --basic '<subscription>=<model>[=<effort>]'`, or use `--standard` or `--strong`. Model and effort use the everyday checks. Use `<subscription>=off` to remove just that entry: that works signed out too. Editing an inherited table starts from what the harness supplies, and an entry the account already reads changes nothing. |
| change the hardest work a subscription may take | `routr setup --yes --hardest grok=strong` (`basic`, `standard`, or `strong`) |
| change how much routr holds back | `routr setup --yes --reserve claude=25%` (a share: 0.25 or 25%; 0% holds nothing back) |
| stop using a subscription, keeping its settings | `routr setup --yes --disable agy` |
| use it again | `routr setup --yes --enable agy` |
| add a harness installed since | `routr setup --yes` (it adds every harness that is installed and signed in) |
| use a funded account for everyday work | `routr setup --yes --use codex=normal` |
| send work to an account before the others | `routr setup --yes --use claude=first` |
| keep an account for fallback | `routr setup --yes --use codex=fallback` |
| give a metered account a larger part of the launches | `routr setup --yes --share claude=3 --share codex=1` |
| make the split even again | `routr setup --yes --share claude=off --share codex=off`: each counts as 1. To use a metered account only once those set to `first` or `normal` have no room, `--use codex=fallback` |
| get early builds (beta and release candidates), or stop | `routr setup --yes --channel beta` / `routr setup --yes --channel stable` |
| set the ordered decision models | `routr setup --yes --decision typesafe,cloudflare:clef-flash` (a single choice also works); then store its key with `routr key set <provider>` in your own terminal. Ollama needs none, but its model must be pulled: setup's note says when it is not |
| share anonymous outcomes, or stop | `routr telemetry on` / `routr telemetry off` |
| export OpenTelemetry to your endpoint, or stop | `routr setup --yes --otel-endpoint <url>` / `routr setup --yes --otel-off`; set headers with `routr key set otel-headers` in your own terminal |

A flag that routr cannot apply fails with the reason and changes nothing: a model the harness does not list (Claude Code and Grok Build take some ids off their lists, above), an effort
it does not take for that model, a model for a harness that is not signed in (the error says what to run). A subscription turned
off keeps every setting and gets no work, in dispatch or launch, until it is on again.

OpenTelemetry export is separate from anonymous telemetry, and an agent never turns it on unasked.
`--otel-endpoint` takes HTTPS, or HTTP on loopback, without userinfo, query or fragment; path prefixes
are kept. Set header values with `routr key set otel-headers`, never through an agent's conversation: it takes
hidden input or a pipe, as comma-separated OTLP `name=value` headers. `doctor --verbose` and `setup --show` report its
status and whether headers are set, absent or invalid. `--otel-off` revokes queued batches through the detached
sender. `--yes` alone never turns it on. `DO_NOT_TRACK` and CI do not turn it off; `OTEL_SDK_DISABLED=true` or
`ROUTR_OTEL=0` do. After reinstall, a valid endpoint can remain on while its queue folders are missing: ordinary
`routr setup` repairs them without changing consent. Export sends traces, logs and a subscription headroom gauge, including
repository names, relative paths and ids; never briefs, reports or secrets. See
[OpenTelemetry](https://github.com/sirkirby/routr/blob/main/docs/opentelemetry.md).

## 4. Claude usage (only if Claude Code is a subscription)

Nothing to set up. routr reads Claude's usage from Claude's own `/usage` in each call (`claude -p /usage`: no tokens,
run in the system temp folder with your hooks and MCP servers off for that read and your other
settings kept). It never needs Claude's statusline. The local team hooks are separate.
`routr statusline` still works as a statusline command if you want it (it prints the model and usage and
saves a snapshot); routr uses that snapshot instead of starting Claude while it is under 5 minutes old and holds a usable number. Codex, Grok Build and Antigravity are also read directly in the call.
Grok Build uses `grok usage --json`.
Kiro's is read from its own `/usage` command in the background and needs nothing either; routr deletes the empty Kiro
session each reading leaves. `routr skill install` links the skill into `~/.kiro/skills` for Kiro.

## 5. Seeing workers: the Herdr app or herdr panes

Where the lead runs decides how its workers appear, and each of these is optional:

- **The Herdr app** ([download](https://herdr.dev/download/), which also installs herdr-core): each worker gets a tab of
  its own, on the harness's own screen, and you can type into it. The lead follows it with `hc`, herdr-core's command, which must be on that terminal's PATH
  (`routr doctor` says when it is not).
- **herdr in a terminal**: each worker runs in a pane, on the harness's own screen, and you can type into it.
- **Neither**: workers run headless, and `routr watch --name <name>` follows one in any terminal.

In any of these, `routr top` shows the project's room and decisions, kept current: run it in a split
beside the lead (in the Herdr app, a herdr pane, or any terminal).

`routr dash` writes one HTML file of judged work and the count awaiting judgement, then opens it and prints
its path.

For pane workers, routr's orchestrator part uses herdr's own skill for pane and agent commands. Both belong to herdr
and are installed from herdr, not bundled with routr. If `routr doctor --verbose` shows either missing and you want pane
workers, install them; the app and headless workers need neither:

    curl -fsSL https://herdr.dev/install.sh | sh                 # herdr itself (see herdr.dev for brew and Windows)
    npx skills add herdrdev/herdr --skill herdr -g               # herdr's agent skill (bunx works where there is no Node)

Sizing subagents (`routr subagent`) needs neither. routr needs no TypeSafe, Cloudflare or OpenAI skill either: it calls the
decision model's API itself, and the only thing you supply is the key (or, for Ollama, the pulled model).

## 6. PATH

The install script says when `~/.local/bin` is not on your PATH (and `routr doctor` says when a harness's own
command is installed but not on it). Add it to your shell profile (or the user PATH on Windows), so that agents, herdr
panes and the Herdr app's terminals can run `routr` by name.

## 7. Telemetry

Telemetry is off unless you turn it on, and `routr setup --yes` never does. An agent setting routr up asks you once.
With `routr telemetry on`, routr shares anonymous outcomes with its maintainers once a day (what it read from each brief,
what was chosen, how it went; never a brief or any text) to help tune its questions. `routr share` shows exactly what
would be sent, and [telemetry.md](telemetry.md) has the details.

## 8. Confirm

Run `routr doctor` again, then one real call:

    routr dispatch "Rename getUsr to getUser in src/api/users.ts and update its call sites"

## Myco

If you keep your sessions in Myco, `integrations/myco-plugin.json` in routr's repository is routr's plugin for it.
An administrator adds it in Myco under Settings → Plugins, in a Myco version that has that page. A session's page
then says what it did with routr in words ("Started a worker", "Sent a message") for routr's commands and its team
tools. The file is data only: it starts nothing, and routr needs nothing from Myco.

## A separate set of folders (`ROUTR_HOME`)

`ROUTR_HOME=<full path>` makes routr keep its settings, keys, ledger, worker records and cache under that folder in
place of the home folder, while harnesses sign in as before and the skills and binary stay shared. It is for a test
that must not touch your own settings, ledger or workers, and for a second routr setup on one machine. A new
folder has no settings: run `routr setup` with the variable set, or copy `.config/routr` in. Local teams under it
are separate from your default ones: `routr team`, `routr inbox` and `routr message` with the variable set use a
team store under that folder, and setup registers no hooks or tool server for it. Wherever this page names
`~/.config/routr` or another of routr's folders, read that folder for `~`. Workers routr starts get the same value; a
worker put in an existing pane keeps that pane's. Run `routr uninstall` without it, after finishing the workers
launched under it and with none being launched there: uninstall does not look there. What it does and does not move is in [guarantees.md](guarantees.md).
