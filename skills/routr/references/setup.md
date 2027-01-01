# Setting up routr

Walk the user through this. Ask before you write or install anything, and show what you are about to write. To
change one setting later, or to explain one, read `settings.md`.

Contents: installing routr (below); 1. Check; 2. Decision models; 3. Settings; 4. Usage; 5. Seeing workers; 6. PATH;
7. Telemetry; 8. Confirm; local teams.

routr needs its own command (`routr --version` shows it). Before installing, explain that install and
every update refresh skills, hooks and the user MCP server for supported signed-in default accounts.
The same applies when the installer skips the guided questions.

macOS and Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/sirkirby/routr/main/install.sh | ROUTR_NO_SETUP=1 sh
```

Windows (PowerShell):

```powershell
$env:ROUTR_NO_SETUP = '1'; irm https://raw.githubusercontent.com/sirkirby/routr/main/install.ps1 | iex
```

## 1. Check

    routr doctor --verbose

It changes none of the user's settings. Plain `routr doctor` is the short form: what is ready, then the steps. With
`--verbose` it says which harnesses are installed and signed in, which have a usage reading, whether each
decision model answers, and whether a config exists. Lines marked `!!` need fixing, and it ends with a numbered list
of what to do next, or says everything is in place.

- Read `routr doctor --json` by harness. `harnesses` says installed and signed in. In `wiring`,
  `skill` checks both skills, `hooks` checks routr's groups and `mcp` checks its local server entry.
  Leave a `kept` skill folder alone. Current skills and hooks and a present entry need no repair.
  A source checkout skips comparing guide contents. For missing or outdated parts,
  offer the installed `routr doctor --fix` with permission. For a conflict or an unverified part,
  read `why` and follow `next` below. A skipped check proves nothing about the files.
  If a copy contains personal files, including in an extra account, show the person its path and
  the files to move aside. Leave them in place for the person.
- `team_store` checks the current Git project. Readable or empty is fine. Outside Git, run doctor
  in the checkout. If unavailable, ask the person to check the checkout and private team folder
  permissions. If `team_store_issue` names a link, ask the person to preserve the contents and
  replace the link with a real directory.
- **A harness that is installed but not signed in gets no work.** Setup does not add it either, unless one of its
  extra accounts is signed in. doctor names the command that signs it in, and the user runs it. You never start a
  sign-in; routr does only in its guided screen, when the person chooses to there.
- **Grok Build is the command `grok`**, which must be on PATH; its subscription is `grok`. routr does not run the
  Cursor CLI, which Grok Build is replacing: where only that is installed, `routr doctor` says what the person can
  do, and the choice is theirs (switching changes their Cursor CLI).
- **`routr setup` does the writing** (step 3). You run it with `--yes` and the choices you settled with the user.
  It is safe to run again: it fills in what is missing. Afterwards run `routr setup --show` and tell the user what
  is set. `routr doctor --fix` runs setup without questions, even in a terminal. For a settings path,
  use `routr doctor --fix --config <path>` in that order. Use `./` before a filename
  beginning with a dash. When it refuses over the file or an entry in it, or the user wants the
  file rebuilt, read "When the file itself needs correcting" in `settings.md`: `routr setup --force` rebuilds
  the file and puts most settings back to the suggestions, keeping those that guide names, and none from a file that
  is not valid JSON.

## 2. Decision models

The models are asked in the order of a list, and the first that answers reads the brief or report. One that is
unreachable or has no key passes to the next; a refused key or an unreadable reply stops there and is reported. Ask
for a first choice and an optional backup, and say what each needs and how it did on routr's tests (104 briefs, 36 of them real tasks):

- **TypeSafe's Jev** (`typesafe`, the default): 79 of the 104 levels right, and the most of the real tasks
  (30 of 36). Needs a TypeSafe API key, which they create at https://console.typesafe.ai/keys.
- **Cloudflare's Clef on Workers AI** (`cloudflare`): for someone who already has a Cloudflare account. 72 of 104,
  more often too high than too low. Needs a Cloudflare API token with Workers AI Read, the only permission routr
  needs (https://dash.cloudflare.com/profile/api-tokens), and their account ID. What Workers AI's free allowance
  covers is theirs to check on Cloudflare's pricing page. `cloudflare:clef-flash`, a smaller model, reads levels too
  low more often.
- **OpenAI's GPT-6 Luna** (`openai`): metered on their OpenAI account. 85 of 104, but more of them too low than Jev
  and fewer of the real tasks right (26 of 36). On a few briefs it refuses a question every time, so give it a
  backup. Needs an OpenAI API key (https://platform.openai.com/api-keys).
- **Clef Flash through Ollama** (`ollama`): free, and the brief goes only to the Ollama server they run, on their
  own machine unless they have pointed routr at another. 70 to 72 of 104, more often too low. Needs Ollama 0.40.1
  or later and the model build `routr doctor` names, which is a large download: never pull it for them without
  asking. With `ollama` in the list you set (below), `routr doctor` says whether it answers, names the build and says
  what to do if not. Without a GPU or Apple Silicon a brief can take longer than routr waits. No key.

First and full setup refresh registrations too. For example, use
`routr setup --yes --decision typesafe,cloudflare:clef-flash` to choose two models. One choice works too.
Once a config exists, editing settings by flag skips registration. Run `routr setup --yes` alone for full setup.
Changing a subscription later leaves existing registrations in place. Ollama is
tried after every hosted entry, wherever it is in the list. If none answers, routr still gives advice, at the user's
fallback level. `ROUTR_DECISION_MODEL`, when the user has it set, replaces the whole list for that call: check for
it when doctor and the list disagree.

**The user stores a hosted model's key themselves, so it never passes through this conversation.** Ask them to run this in a terminal of their
own, outside the conversation: the command asks for the key there.

    routr key set typesafe        # or: routr key set cloudflare (the token, then the account ID), or routr key set openai

- Do not ask the user to paste a key to you, and never print or log one.
- Afterwards run `routr doctor`: it names the decision models that answer, and says why for each that does not.
- A user who manages keys themselves can export `TYPESAFE_API_KEY`, or `CLOUDFLARE_API_TOKEN` and
  `CLOUDFLARE_ACCOUNT_ID`, in their shell profile: it wins over the saved one.
- For OpenAI, use `routr key set openai` and leave `OPENAI_API_KEY` unset: an exported one reaches every worker
  started from that shell, Codex included.
- Never put a key in a project `.env`: routr does not read one, and it risks being committed.

## 3. Settings

Ask whether they have a second Claude Code or Codex account to use: "Another account of the same harness" in
`settings.md` adds it.

For each subscription, settle with the user:

- **its everyday model and effort:** `routr doctor --verbose` shows the start of each harness's list and the
  command for the rest;
- **its optional models by work level:** ask if they prefer a model and optionally an effort for `basic`, `standard`
  or `strong` work on that account. Use `--basic`, `--standard` or `--strong` with `<subscription>=<model>[=<effort>]`.
  That gives the lead the user's starting choice at that level.
- **the hardest work they will send it:** `basic` (rote or well-specified work), `standard` (the worker must find
  something out or choose an approach) or `strong` (a wrong or shallow result would be expensive and hard to notice);
- **the reserve:** the share routr holds back from workers, so that the lead, and anything the user runs outside
  routr, still has room. 0% holds nothing back;
- **account use:** the order accounts get work in: `first`, then `normal` (everyday work, a funded enterprise account
  included), then `fallback`, each once no account before it that can do the work has room. With the same use, a metered
  account takes its turn among the subscriptions of other harnesses, an even part of the launches, or a larger one with `--share`. Tell someone who
  has both, and ask which they want: subscriptions `first`, or the metered account `fallback`, uses the subscriptions up before it.

Offer setup's own suggestions for the work level and the reserve: `routr doctor --json` has them as
`starter_config` while there is no config, and `routr setup --show` once setup has written them. Then run it with
what they chose:

    routr setup --yes --model claude=<id> --hardest grok=standard --reserve claude=25% --use codex=normal ...

It writes `~/.config/routr/config.json` and checks wiring (below). On saving, a write over an existing file
keeps the old one as `config.json.bak`. Pass only the flags the user agreed to. Every value is the user's
preference; none describes a model. `settings.md`
has the settings and how to change each.

A user who would rather click through than tell you each choice can run `routr setup` alone in a terminal: it is a
guided screen (`ACCESSIBLE=1 routr setup` asks the same as numbered lines, for a screen reader). You cannot drive
it, since it needs a terminal. It is also where a person adds a second Claude Code or Codex account and signs it in.

## 4. Usage

Nothing to set up: routr reads each harness's usage itself, through the harness's own command.
Do not suggest replacing a statusline the user already has. `routr statusline` is there for a user who wants one.

## 5. Seeing workers

Where the lead runs decides how its workers appear. Each of these is optional:

- **The Herdr app** ([download](https://herdr.dev/download/), which also installs herdr-core): each worker gets a
  tab of its own, on the harness's own screen, and the user can type into it.
- **herdr in a terminal:** each worker runs in a pane, on the harness's own screen, and the user can type into it.
- **Neither:** workers run headless, and `routr watch --name <name>` follows one in any terminal.

In any of them, `routr top` shows the project's room and decisions, kept current: suggest the user run it in a pane
or terminal beside the lead. `routr dash` writes a longer view of the ledger to one HTML file, and opens it when run
in a terminal; when you run it for someone, give them the path it prints.

For pane workers the lead uses herdr's own skill for pane and agent commands. Both herdr and its skill come from
herdr, not from routr. If `routr doctor --verbose` shows either missing and the user wants pane workers, offer to install
them; the app and headless workers need neither:

    curl -fsSL https://herdr.dev/install.sh | sh                 # herdr itself (see herdr.dev for brew and Windows)
    npx skills add herdrdev/herdr --skill herdr -g               # herdr's agent skill (bunx works where there is no Node)

## 6. PATH

The install script says when `~/.local/bin` is not on the user's PATH, and `routr doctor` says when a harness's own
command is installed but not on it. Offer to add it to their shell profile (or the user PATH on Windows), so that
agents, herdr panes and the Herdr app's terminals can run `routr` by name.

## 7. Telemetry

Telemetry is off unless the user turns it on, and `routr setup --yes` never turns it on. Ask them once, in one or
two lines: routr can share anonymous outcomes with its maintainers once a day (what it read from each brief, what
was chosen, how it went; never a brief or any text) to help tune its questions. `routr share` shows exactly what
would be sent, and https://github.com/sirkirby/routr/blob/main/docs/telemetry.md has the details for them to read.
If they say yes, run `routr telemetry on`; if no, `routr telemetry off`, which records their answer. Do not ask again.

## 8. Confirm

Run doctor again, then one real call, and show the user the result:

    routr dispatch "Rename getUsr to getUser in src/api/users.ts and update its call sites"

## Local teams

A lead session on any supported harness can use `routr team`, `routr inbox` and `routr message` in its Git project.
Local MCP tools use the same address without waiting for hooks. Claude Code joins on connection, and
after a resume its tools follow the session where routr's hooks run; without them, the person reconnects
routr with `/mcp`.
In Codex, run `routr team` once in the session's shell in this project if the session has yet to join.
Tell the person that routr can type a notice into an idle terminal. For Claude Code or Codex, the
Stop hook can continue a turn once for new mail. As a fallback, routr can queue a reminder in Codex,
even outside Herdr. A turn can run shortly after the terminal closes. No reminder includes mail text.
Use `routr launch --isolated` to keep a worker out of team mail.

Use the installed `routr skill install` to refresh skills and registrations without questions.
First and full setup, including `routr doctor --fix`, run the same check. Read each `wiring` row even on
exit 0 (`--json` lists them all, skipped ones too). Follow `why` and `next` for a harness that needs attention. A turned-off subscription is skipped.
Use the default home without `ROUTR_HOME` or `--config`. Registration needs a signed-in default account.

- `skipped` includes a missing command and all hooks turned off in the harness, such as Claude Code's
  `disableAllHooks` or hooks turned off in Codex's settings. Respect that choice and skip review.
  If another run holds the lock, let it finish and follow the retry step in `next`.
- A command that gave no answer is `needs_you`. Run `routr doctor --fix` to retry wiring. The next
  update also retries. If uninstall stopped, check `removed` and any `uncertain` entries for each
  harness before retrying `routr uninstall`.
- For `needs_you`, check the named default folder. Routr needs regular settings files local to this
  machine because the entries include its binary path. Never replace a link for the person.
- If another server is named `routr`, ask the person to rename theirs. For a changed hook or server,
  restore the original or have the person remove only entries they verified, then retry.

- Claude Code needs `CLAUDE_CONFIG_DIR` unset and a version with command hook arguments.
  Check `claude --version` against the minimum the wiring result names.
- Codex needs its default `CODEX_HOME`. Read `hook_trust`. For `allowed` say nothing about review.
  For `not_allowed` or `changed`, pass on the event names from `hooks_waiting` and the review step.
  Ask the person to run `codex`, then type `/hooks`. If Codex shows "Hooks need review" first, have
  them choose "Review hooks". They start a fresh session after allowing the named hooks.
  Only they can decide. For `turned_off` the person disabled a routr hook
  in Codex: say so if it matters and ask for nothing. For `unknown`, say routr cannot tell and have
  them check `/hooks` once the hooks are in place. Follow a retry step if the check failed.
  The automatic update line reports the last update. Use today's hook trust line for current advice.
- Both register a user MCP server named `routr` and separate SessionStart, UserPromptSubmit,
  SessionEnd and Stop groups. Claude Code gets one more, on routr's own tool calls, so its tools follow
  a resumed session. Never grant hook trust for the person.

Before moving or removing the binary, preview with `routr uninstall --dry-run`. Outside a terminal the
removal itself needs `--yes`: give it only once the person has agreed. Uninstall removes verified
entries, including preferences on the server, and local mail even without `--purge`. It works signed out.
If a harness command is missing, show the person the `manual` steps for any entries left behind.
Keep unrelated entries intact.

The `routr team claude-hook`, `routr team claude-mcp`, `routr team codex-hook` and `routr team codex-mcp`
commands are for the harness. They do not install hooks. Leave the person's hooks and MCP settings in place. Never paste a hook event into a prompt.
