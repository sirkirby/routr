# Setup and settings, in full

This page is for people. It describes everything `routr setup` asks and writes, every setting, and how each is
detected. An agent setting routr up follows the skill's `references/setup.md`, and one changing a setting its
`references/settings.md`; both hold only what the agent acts on, and neither points here. Through 0.18.3 this page
was the skill's setup guide, which is why it addresses the agent.

Walk the user through this. Ask before you write or install anything, and show what you are about to write.
Requirements: the `routr` command (one standalone binary; `routr --version` shows it). To see workers as they run, use
the Herdr app (tabs) or herdr in a terminal (panes): step 5. Without either, an orchestrator can launch headless
Claude Code, Codex, Grok Build, Antigravity and Kiro workers, and the worker and subagent parts work as they are. If `routr` is missing, install it first:

macOS and Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/sirkirby/routr/main/install.sh | sh
```

Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/sirkirby/routr/main/install.ps1 | iex
```

## 1. Check

    routr doctor

It changes nothing. It reports which harnesses are installed and signed in, which have a live usage source, whether
each decision-list entry answers, and whether a config exists. A harness that is installed but not signed in gets no work
(dispatch, launch) until the user signs in, and setup neither adds it, turns it on, nor asks it for models or effort
levels, unless one of its extra accounts is signed in; one already on can still be turned off. Setup shows the
command to run beside it (greyed when it cannot be
chosen), `setup --yes` notes each one it did not add ("<name> left out: …"), doctor names the command, and routr never
starts a sign-in itself (the guided screen offers one only for an extra account the person is adding, or one in its list that is not signed in). Lines marked `!!` need fixing, and it ends with a numbered list of what to
do next. `routr setup` does the writing (step 3). A person can run it alone in a terminal and answer its
questions; you run it with `--yes` and the choices you settled with the user. `routr doctor --fix` is the same
command. It is safe to run again: it fills in what is missing (a skill left behind by an older routr, a harness
installed since) and leaves the rest alone.

For Grok Build, routr runs the command `grok`, so that name must be on PATH. Its subscription is named `grok`.
routr does not run the Cursor CLI (`cursor-agent`), which Grok Build is replacing. Its vendor's way across is a
command you run yourself, so a machine can have the Cursor CLI and no `grok`: there, `routr doctor` and `routr
setup` say so, with that command, beside the harness.

## 2. Decision models

The first answering model in an ordered list reads each brief and report. Ask for a first choice and optional backup, and say what each needs and how it did on
routr's tests:

- **TypeSafe's Jev** (the default): gets the most levels right on the 36 real tasks in routr's tests (28), and 81 to 83
  of all 104. Needs a
  TypeSafe API key. They create one at https://console.typesafe.ai/keys
  (TypeSafe's quick start shows the step: https://docs.typesafe.ai/introduction/quickstart).
- **Cloudflare's Clef on Workers AI** (`cloudflare`): for someone who already has a Cloudflare account, or whose
  organisation does. 72 of 104 levels right, more often too high than too low. Needs a Cloudflare API token with
  Workers AI Read, the only permission routr needs (https://dash.cloudflare.com/profile/api-tokens), and their account ID. What Workers
  AI's free allowance covers is theirs to check on Cloudflare's pricing page. `cloudflare:clef-flash`, a smaller model, reads levels too low more often.
- **OpenAI's GPT-6 Luna** (`openai`): metered on their OpenAI account. 85 of 104 levels right, but more of them too
  low than Jev, fewer right on the real tasks (26 of 36), and more often wrong that a brief is self-contained. On a few
  briefs it refuses a question every time: routr then asks the next model, or uses the fallback level, so give it a
  backup. Needs an OpenAI API key (https://platform.openai.com/api-keys).
- **Clef Flash on their own machine through Ollama** (`ollama`): free, and nothing leaves the machine. Ollama 0.40.1 or
  later, then the build `routr doctor` names: `clef-flash:9b-mxfp8` on Apple Silicon (12 GB, 5-7 s a brief on an M4
  Max), `clef-flash:9b-q8_0` elsewhere (11 GB; under a second on an NVIDIA laptop GPU). It needs a GPU or Apple
  Silicon: on a CPU alone a brief takes longer than routr waits. 70 to 72 of 104 levels right,
  more often too low. Never pull a model for them without asking: it is a download of more than 10 GB.

Set the ordered list: `routr setup --yes --decision typesafe,cloudflare:clef-flash`. A single choice works too.
The guided screen offers a first model and an optional backup. Ollama is tried after every hosted entry, whatever
its position in the list, because it may need to load. Each hosted attempt has an 8 s cut; the whole decision has
one deadline (10 s hosted-only, 30 s when local is included). A temporary failure or absent key moves to the next;
a refused key or unreadable reply stops and is reported. If none answers, advice uses `fallback_level`.
`ROUTR_DECISION_MODEL` replaces the list with one model for that call.

A key is stored by the user **themselves**, so it never passes through this conversation. Ask them to run, in their
own terminal (in Claude Code they can type `! routr key set <provider>`):

    routr key set typesafe        # or: routr key set cloudflare (it asks for the token, then the account ID), or routr key set openai

It asks without showing a secret, saves it to `~/.config/routr/env` readable only by them, and makes one test call.
Every provider, including Ollama, gets a command that appends it only when it is outside the list. Storing a key
keeps the list as it is. Plain `routr key set` chooses the first listed provider that needs a key; a local-only list
says none is needed. Equivalent decision settings are kept as they are; duplicate choices are dropped with a warning.
Do not ask the user to paste a key to you, and never print or log it. Then run `routr doctor`: each decision model gets its own line saying whether it answers and why it does not.

If the user would rather manage it themselves, exporting `TYPESAFE_API_KEY` (or `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID`) in their shell profile works too, and wins over the saved file. For OpenAI, use `routr key set
openai`: an `OPENAI_API_KEY` in the shell also reaches every worker started from it, Codex included, and an exported
one wins over the saved key, so leave it unset for routr. Do not put a key
in a project `.env`: routr does not read one, and it risks being committed.
Without a decision model routr still answers, but only with the fallback level.

## 3. Config

Use the setup flags. For each subscription, settle their everyday model there
(doctor prints each harness's live list; Claude Code's is its aliases, and its help says it also takes a model's full name; Grok Build's names model families, and it also takes one with an effort ending such as `-high`), the hardest work they will send it (`basic`, `standard`, or `strong`; say
what each means, below), and the reserve: the share routr holds back from workers, so the orchestrator and anything they run outside routr
still have room (0% holds nothing back). Also settle account use: `normal` for everyday work, including funded
enterprise usage, or `fallback` for only once no normal account that can do the work has room. Offer setup's work-level and
reserve suggestions. Existing choices stand until the user changes them. Then run:

    routr setup --yes --model claude=<id> --hardest grok=standard --reserve claude=25% --use codex=normal ...

Ask too whether there is a model, with an effort or without, that they want for a level of work on a subscription:
`--basic`, `--standard` and `--strong` each take `<subscription>=<model>[=<effort>]`. It is optional, and the lead
starts from it when it weighs that account for work at that level.

A person can instead run `routr setup` alone in a terminal: it is a guided screen. The first time it asks which
subscriptions routr may use, then each one's model (from the harness's live list, typed to filter; for Claude Code a full model name that is not
listed is offered "as typed", chosen by its number in accessible mode), effort, hardest
work, optional models and efforts by work level, reserve, and account use, then whether they have another Claude Code or Codex subscription to use too (a list:
"No, carry on" first, then "+ Add another … account" for each),
then, when two or more accounts read metered and are in normal use, each one's launch
share (no share, 1 to 5, or another weight up to 99; no share removes it), then lists the changes with Save and exit as the default (none of routr's settings is written before it; a sign-in the person ran from the screen has already happened, and setup says so however the run ends). Run again,
it shows what is set, extra accounts among the subscriptions, and a menu: Subscriptions (each one with its settings, an
extra account with its folder beside it, and "+ Add another … account" lines), turning subscriptions on or off, or
walking through everything, then
Save and exit or Exit without saving. A hardest work, reserve, account use or launch share the file holds in a way
routr does not read (`null`, a misspelt level, a reserve in quotes) is listed, and offered as each question's starting
answer, as routr reads it: its default, or for an extra account's hardest work, reserve and use its harness's. A run
without `--force` leaves it in the file as written until that question is answered, and lists a harness's
hardest work or reserve that is missing as the suggestion its save writes. An entry under `subscriptions` whose name is
no harness (a misspelt one, an account written beside its harness instead of under its `accounts`) is none setup sets
up: the guided screen does not list it among the subscriptions, and a run without `--force`, guided or with flags, leaves it in the file as
written, but for `metered_rank` and `assumed_headroom`, which do nothing and are removed from any entry.
Arrow keys choose, Esc goes back,
Ctrl+C stops without writing. `ACCESSIBLE=1` asks the same questions as numbered lines, for a screen reader. Suggest it
to a user who would rather click through than tell you each setting; you cannot drive it yourself, because it needs a
terminal.

It writes `~/.config/routr/config.json` for the harnesses found, and nothing of Claude Code's (step 4). A subscription with no `--model` gets no default, and the orchestrator picks from the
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
and channel, the decision models, the OpenTelemetry export, a `sure_at` the user set (but 0.8, which an older setup
wrote by default: the rebuild drops it and says so, so a user who chose 0.8 puts it back by hand), and for each
subscription it writes whether it is off, its account use, billing, launch share, models by work level and extra
accounts. A harness not found now is left out of the file, unless extra accounts are listed under it: then its entry
stays as it was, but for `metered_rank` and `assumed_headroom`, which do nothing. Run in a terminal, `routr setup
--force` walks every question, as the first run does, and each starts from what the rebuild would write with nothing
answered, its kept extra accounts included; when no subscription can be turned on, it goes on to the review. Its
review then lists two things, in this order: what the rebuild itself changes in the file (an everyday model, effort,
hardest work or reserve going back to the suggestion, a subscription added or no longer written, a key under Grok
Build's former name renamed or removed, a file that was not JSON written anew, any other setting not kept), then what
was answered, as changes from the rebuild. Saving writes exactly that, and with only the rebuild's own changes there
is still something to save. A forced run with `--yes` or flags has no review: it says the same first list where it
says what it did, each line starting `--force: `, then what its flags changed, as changes from the rebuild. Each thing is said once:
what a run says in a line it has in any run (a `sure_at` of 0.8 dropped, a key under Grok Build's former name renamed
or removed, `metered_rank` or `assumed_headroom` taken out of an entry that is kept) is left out of that list. **To change a setting later**, run
setup with just that flag, for example `routr setup --yes --hardest grok=strong`. Unset `use` means normal, whatever the reading. Every value is
the user's preference, and none describes a model. `routr doctor` flags a setting that is missing or invalid, with
the command that fixes it.

- `subscriptions`: one entry per subscription the orchestrator may launch on, named `claude`, `codex`, `grok`, `agy`, `kiro`.
  An entry under any other name is no subscription: routr leaves it out with a note, which doctor shows, reads no
  settings from it, and the advice does not rank it. The one exception is a harness's former name (`cursor`), read as
  its current one (below). A harness's entry written as anything but an object (text, a number, a list,
  `null`) holds no settings: routr leaves it out with a note too, and every `routr setup` run but `--show`, which only
  reads, and `--force`, which writes each entry anew, is refused before anything is asked or written, until the entry
  is corrected or deleted in the file.
  - `reserve`: the share of that subscription routr never hands to workers, so the orchestrator and anything the user
    runs outside routr still have room (0.25 holds back a quarter; 0 holds nothing back).
  - `hardest_work`: the hardest work routr may send to it. `basic`: rote or well-specified work; a small, fast model
    is enough. `standard`: the worker must find something out or choose an approach. `strong`: a wrong or shallow
    result would be expensive and hard to notice.
  - `default_model` and `default_effort`: the user's everyday model on that harness, chosen from the live list doctor
    prints (routr keeps no model list of its own). Claude Code lists only its aliases, and its help says it also takes a
    model's full name, so for Claude an id off the list is kept as typed. The orchestrator starts from it and moves up or down with the
    work. Doctor warns when the harness no longer offers it. It cannot check a Claude id off the alias list: if Claude
    Code stops taking one, a pane worker's pane says so, and a headless worker's turn fails. Grok Build's list leaves out
    the ids with an effort ending, so a Grok Build id off the list is kept as typed and not checked either. Nor is a
    Grok Build effort: no command of its lists a model's levels, so setup takes any one word, the guided screen asks
    for it in words where it offers a list for the others, and a level the model does not take shows only on a
    worker's screen. A Grok Build id that ends in an effort is the model at that effort: setup keeps no everyday
    effort beside it, removes the one set when the model changes to such an id, and refuses `--effort` for it. Kiro's are
    suggested as `auto` and `auto`: Kiro's own router, with effort left to the model (no `--effort` is passed, so
    nothing is saved to the user's Kiro settings).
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
    Enterprise seat (`"subscriptionType": "enterprise"` and a `/usage` with no windows), but only when its
    `/usage` answered with no windows; an Enterprise seat with a quota is ranked on its windows. Any other Claude seat
    that shows no usage windows (a plan routr has not seen) is left to you: the advice says "no usage windows", and `routr doctor` lists it as a next step. Set
    `"billing": "metered"` for such a Claude seat by hand; `"billing": "included"` says the seat has a quota and clears
    the same step. Your setting wins over what routr detected, while no windows arrive. Leave it out otherwise.
  - `use`: `normal` or `fallback`, independent of billing; unset means normal. Normal accounts are considered for suitable model/effort
    options before comparing headroom. Fallback is for once no normal account that can do the work has room: `routr launch` refuses it before then, within one harness, unless the lead gives a reason. This preference
    does not infer or enforce a shared prepaid balance or personal allowance. Set it with `--use name=normal|fallback`.
  - `share`: a whole number from 1 to 99, the account's weight in the user's ratio of launches between normal metered
    accounts with room after reserve: `claude` 3 and `codex` 1 is about three workers on
    Claude for every one on Codex. A cap keeps its seat in the ratio while there is room; at its limit or reserve
    it leaves, and launches are shared among those left. routr reads the default ledger for the share when at least
    two accounts qualify and at least one has a weight set. An account without a weight then counts as 1.
    Headroom balances included accounts. routr counts launches over the last 7 days and the advice names
    the account below its target (`share_due`); the lead still chooses model and effort fit first. Guided setup asks
    for it (Launch share) when two or more enabled accounts read metered and are in normal use;
    a metered weight can be configured before room returns. Set it with `--share name=<1-99>`, remove it with `--share name=off`.
  - `accounts`: more accounts of that harness, each a name and the folder it is signed in from. A new account's name
    is a-z, 0-9, `-` and `_`, starts with a letter or a digit, and is 32 characters at most with the harness's name
    (one already in the file under another name is used, pointed at another folder and removed as it is named). A person adds one in
    guided setup, without leaving it: Subscriptions, then "+ Add another Claude Code account" (or Codex). It asks a
    name and suggests the folder (`~/.claude-<name>`); where that folder is not signed in it offers to run the
    harness's own sign-in there and then, and for Claude Code to open it once for its first-run screens; then its
    hardest work, reserve and account use. It is then a subscription in the list like any other; one that is not signed in offers "Sign in now" there, then the same first-run opening; and "Remove this
    account from routr" takes it out (`--remove-account <name>` by flag), leaving its folder and
    sign-in as they are. An account whose harness is no longer installed stays in the list, with why, and can be removed either way. An agent never signs in for the user: it adds one with `routr setup --yes --account claude-work=~/.claude-work`: routr checks that folder's sign-in with the harness's own
    status command and refuses until it is signed in, saying what to run (`CLAUDE_CONFIG_DIR=<folder> claude auth login`;
    `CODEX_HOME=<folder> codex login`, which needs the folder made first), since only the guided screen runs a sign-in, and only when the person says yes. The folder is
    a harness's whole home, so for Claude Code have the user open it there once, the way routr starts workers
    (`CLAUDE_CONFIG_DIR=<folder> claude --dangerously-skip-permissions`), and answer its first screens: a worker
    stops at them otherwise. Codex needs no such step. Then run `routr skill install`, which links routr's skills into the account's folder. Each is a subscription named `<harness>-<name>`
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
- `prefer`: the user's standing preference per kind of work (`implement`, `debug`, `refactor`, `review`, `research`,
  `test_writing`, `docs`), for example `"research": "strong"`. Shown to agents as advice, never forced.
- `sure_at` (unset: the decision model's own measured bar; Jev 1.14's is 0.7), `risk_above` (0.75), `fallback_level`
  (`standard`): leave at the defaults unless asked. A `sure_at` set by hand applies to every decision model.
- `cause_repeat_days` (`7`): how many days back `record` looks for the same `--cause-detail` in a project before
  saying it came back; `0` turns that off. Leave it at the default unless asked.
- `auto_update` (`true`): routr checks for a new release in the background at most once a day and uses it from the
  next run. Set it to `false` if the user wants to update only by hand with `routr update`. `routr doctor` reports a
  newer release only from that daily check (it asks GitHub nothing itself); with it off, `routr update --check` looks.
- `update_channel` (`stable`): which releases updates install, the daily one and `routr update` alike. `beta` also
  takes `-beta.N` and `-rc.N` builds, and moves to a stable release once it is the newest. Set it with
  `routr setup --yes --channel beta|stable`. Going back to stable never installs an older version by itself: the user
  stays on the pre-release until a stable release is newer, or runs `routr update --force` to take the newest stable now.

## Changing a setting for the user

The user can ask you to change any setting ("switch Grok Build to Grok 4.7", "stop using Antigravity", "hold back more of
Claude"). Do it with a flag; never edit the file by hand (the few settings with no flag are the exception: `billing`,
`prefer`, `sure_at`, `risk_above`, `fallback_level`, `cause_repeat_days` and `auto_update` are lines in the file).
First read what is set now:

    routr setup --show

It prints the settings as routr reads them, as JSON, asks no harness, and changes nothing. Then run `routr setup --yes`
with the flag for what they asked, and tell them what changed (the output lists it). Each flag is repeatable and
can be combined with the others in one run.

| The user wants to… | Run |
|---|---|
| change the everyday model on a subscription | `routr setup --yes --model grok=<id>` (from the harness's live list: `routr doctor` prints it; for Claude Code the list is its aliases, and its help says a model's full name also works; Grok Build also takes a listed id with an effort ending such as `-high`) |
| change the everyday effort | `routr setup --yes --effort codex=high` (one of the levels that harness takes for that model; Kiro's `auto` leaves it to the model; a Grok Build level is saved unchecked, since Grok Build lists none, and refused beside a model id that ends in an effort) |
| set or remove a model for a work level | `routr setup --yes --basic '<subscription>=<model>[=<effort>]'`, or use `--standard` or `--strong`. Each flag is repeatable. Model and effort use the everyday checks. Use `<subscription>=off` to remove just that entry: that works signed out too. Editing an inherited table starts from what the harness supplies, and an entry the account already reads changes nothing. |
| change the hardest work a subscription may take | `routr setup --yes --hardest grok=strong` (`basic`, `standard`, or `strong`) |
| change how much routr holds back | `routr setup --yes --reserve claude=25%` (a share: 0.25 or 25%; 0% holds nothing back) |
| stop using a subscription, keeping its settings | `routr setup --yes --disable agy` |
| use it again | `routr setup --yes --enable agy` |
| add a harness installed since | `routr setup --yes` (it adds every harness that is installed and signed in) |
| use a funded account for everyday work | `routr setup --yes --use codex=normal` |
| keep an account for fallback | `routr setup --yes --use codex=fallback` |
| split launches between normal metered accounts with room | `routr setup --yes --share claude=3 --share codex=1` |
| stop splitting them | `routr setup --yes --share claude=off --share codex=off`: every weight off, since an account without one counts as 1 while another still has one |
| get early builds (beta and release candidates), or stop | `routr setup --yes --channel beta` / `routr setup --yes --channel stable` |
| set the ordered decision models | `routr setup --yes --decision typesafe,cloudflare:clef-flash` (a single choice also works); then the user stores its key with `routr key set <provider>` in their own terminal. Ollama needs none, but its model must be pulled: setup's note says when it is not, and the pull is the user's to agree to |
| share anonymous outcomes, or stop | `routr telemetry on` / `routr telemetry off`: only when the user says so |
| export OpenTelemetry to their endpoint, or stop | `routr setup --yes --otel-endpoint <url>` / `routr setup --yes --otel-off`: only when the person asks; the person sets headers with `routr key set otel-headers` in their own terminal |

A flag that routr cannot apply fails with the reason and changes nothing: a model the harness does not list (Claude Code excepted), an effort
it does not take for that model, a harness that is not signed in (the error says what to run). A subscription turned
off keeps every setting and gets no work, in dispatch or launch, until it is on again.

OpenTelemetry export is separate from anonymous telemetry. Never turn it on unasked. If the person requests it,
use their endpoint with `--otel-endpoint`: HTTPS, or HTTP on loopback, without userinfo or query; path prefixes are
kept. Do not ask for or pass header values through your transcript: the person runs `routr key set otel-headers`,
with hidden input or a pipe, for comma-separated OTLP `name=value` headers. `doctor` and `setup --show` report its
status and whether headers are set, absent or invalid. `--otel-off` revokes queued batches through the detached
sender. `--yes` alone never turns it on. `DO_NOT_TRACK` and CI do not turn it off; `OTEL_SDK_DISABLED=true` or
`ROUTR_OTEL=0` do. After reinstall, a valid endpoint can remain on while its queue folders are missing: ordinary
`routr setup` repairs them without changing consent. Export sends traces, logs and a subscription headroom gauge, including
repository names, relative paths and ids; never briefs, reports or secrets. See
[OpenTelemetry](https://github.com/sirkirby/routr/blob/main/docs/opentelemetry.md).

## 4. Claude usage (only if Claude Code is a subscription)

Nothing to set up. routr reads Claude's usage from Claude's own `/usage` in each call (`claude -p /usage`: no tokens,
run in the system temp folder with the user's hooks and MCP servers off for that read and their other
settings kept). It never needs Claude's statusline, and setup does not touch `~/.claude/settings.json`.
`routr statusline` still works as a statusline command for a user who wants it (it prints the model and usage and
saves a snapshot); routr uses that snapshot instead of starting Claude while it is under 5 minutes old. Do not
suggest replacing a statusline the user already has. Codex, Grok Build and Antigravity are also read directly in the call.
Grok Build uses `grok usage --json`.
Kiro's is read from its own `/usage` command in the background and needs nothing either; routr deletes the empty Kiro
session each reading leaves. `routr skill install` links the skill into `~/.kiro/skills`, the only folder Kiro reads.

## 5. Seeing workers: the Herdr app or herdr panes

Where the lead runs decides how its workers appear, and each of these is optional:

- **The Herdr app** ([download](https://herdr.dev/download/), which also installs herdr-core): each worker gets a tab of
  its own, on the harness's own screen, and you can type into it. Nothing else is needed. The lead follows it with `hc`.
- **herdr in a terminal**: each worker runs in a pane, on the harness's own screen, and you can type into it.
- **Neither**: workers run headless, and `routr watch --name <name>` follows one in any terminal.

In any of these, `routr top` shows the project's room and decisions, kept current: suggest the user split a pane (a
split in the Herdr app, a herdr pane, or any terminal) beside the lead and run it there.

`routr dash` writes one HTML file of judged work and the count awaiting judgement, then opens it. When you run
it for someone, give them the path it prints.

For pane workers, routr's orchestrator part uses herdr's own skill for pane and agent commands. Both belong to herdr
and are installed from herdr, not bundled with routr. If `routr doctor` shows either missing and the user wants pane
workers, offer to install them; the app and headless workers need neither:

    curl -fsSL https://herdr.dev/install.sh | sh                 # herdr itself (see herdr.dev for brew and Windows)
    npx skills add herdrdev/herdr --skill herdr -g               # herdr's agent skill (bunx works where there is no Node)

Sizing subagents (`routr subagent`) needs neither. routr needs no TypeSafe, Cloudflare or OpenAI skill either: it calls the
decision model's API itself, and the only thing the user supplies is the key (or, for Ollama, the pulled model).

## A separate set of folders (`ROUTR_HOME`)

`ROUTR_HOME=<full path>` makes routr keep its settings, keys, ledger, worker records and cache under that folder in
place of the home folder, while harnesses sign in as before and the skills and binary stay shared. It is for a test
that must not touch the user's own settings, ledger or workers, and for a second routr setup on one machine. A new
folder has no settings: run `routr setup` with the variable set, or copy `.config/routr` in. Wherever this page names
`~/.config/routr` or another of routr's folders, read that folder for `~`. Workers routr starts get the same value; a
worker put in an existing pane keeps that pane's. Run `routr uninstall` without it, after finishing the workers
launched under it and with none being launched there: uninstall does not look there. What it does and does not move is in [guarantees.md](guarantees.md).

## 6. PATH

The install script says when `~/.local/bin` is not on the user's PATH (and `routr doctor` says when a harness's own
command is installed but not on it). Offer to add it to their
shell profile (or the user PATH on Windows), so that agents, herdr panes and the Herdr app's terminals can run `routr` by name.

## 7. Telemetry

Telemetry is off unless the user turns it on, and `routr setup --yes` never turns it on. Ask them once, in one or two
lines: routr can share anonymous outcomes with its maintainers once a day (what it read from each brief, what was
chosen, how it went; never a brief or any text) to help tune its questions; `routr share` shows exactly what would be
sent, and https://github.com/sirkirby/routr/blob/main/docs/telemetry.md has the details. Only if they say yes, run
`routr telemetry on`. Do not ask again.

## 8. Confirm

Run doctor again, then one real call, and show the user the result:

    routr dispatch "Rename getUsr to getUser in src/api/users.ts and update its call sites"
