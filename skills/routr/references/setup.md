# Setting up routr

Walk the user through this. Ask before you write or install anything, and show what you are about to write. To
change one setting later, or to explain one, read `settings.md`.

Contents: installing routr (below); 1. Check; 2. Decision models; 3. Settings; 4. Usage; 5. Seeing workers; 6. PATH;
7. Telemetry; 8. Confirm; optional local teams.

routr needs its own command (`routr --version` shows it). If it is missing, install it first.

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

It changes none of the user's settings. It says which harnesses are installed and signed in, which have a usage reading, whether each
decision model answers, and whether a config exists. Lines marked `!!` need fixing, and it ends with a numbered list
of what to do next, or says everything is in place.

- **A harness that is installed but not signed in gets no work.** Setup does not add it either, unless one of its
  extra accounts is signed in. doctor names the command that signs it in, and the user runs it. You never start a
  sign-in; routr does only in its guided screen, when the person chooses to there.
- **Grok Build is the command `grok`**, which must be on PATH; its subscription is `grok`. routr does not run the
  Cursor CLI, which Grok Build is replacing: where only that is installed, `routr doctor` says what the person can
  do, and the choice is theirs (switching changes their Cursor CLI).
- **`routr setup` does the writing** (step 3). You run it with `--yes` and the choices you settled with the user.
  It is safe to run again: it fills in what is missing. Afterwards run `routr setup --show` and tell the user what
  is set. `routr doctor --fix` is the same command. When it refuses over the file or an entry in it, or the user wants the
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

Before the first setup, explain that it adds signed-in subscriptions and registers local teams for
enabled, signed-in default Claude Code and Codex accounts. If still choosing subscriptions, run
`routr setup --yes --no-teams --decision typesafe,cloudflare:clef-flash` to defer registration.
One choice works too. Once a config exists, editing settings by flag skips registration. When ready,
run `routr setup --yes` alone for full setup or enable individual teams below.
Changing a subscription later leaves existing registrations in place. Ollama is
tried after every hosted entry, wherever it is in the list. If none answers, routr still gives advice, at the user's
fallback level. `ROUTR_DECISION_MODEL`, when the user has it set, replaces the whole list for that call: check for
it when doctor and the list disagree.

**The user stores a hosted model's key themselves, so it never passes through this conversation.** Ask them to run this in a terminal of their
own, outside the conversation: the command asks for the key there.

    routr key set typesafe        # or: routr key set cloudflare (the token, then the account ID), or routr key set openai

- Do not ask the user to paste a key to you, and never print or log one.
- Afterwards run `routr doctor`: each decision model has its own line saying whether it answers, and why not.
- A user who manages keys themselves can export `TYPESAFE_API_KEY`, or `CLOUDFLARE_API_TOKEN` and
  `CLOUDFLARE_ACCOUNT_ID`, in their shell profile: it wins over the saved one.
- For OpenAI, use `routr key set openai` and leave `OPENAI_API_KEY` unset: an exported one reaches every worker
  started from that shell, Codex included.
- Never put a key in a project `.env`: routr does not read one, and it risks being committed.

## 3. Settings

Ask whether they have a second Claude Code or Codex account to use: "Another account of the same harness" in
`settings.md` adds it.

For each subscription, settle with the user:

- **its everyday model and effort:** `routr doctor` shows the start of each harness's list and the command for the
  rest;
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

It writes `~/.config/routr/config.json` and can register local teams (below). On saving, a write over an existing file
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
herdr, not from routr. If `routr doctor` shows either missing and the user wants pane workers, offer to install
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

## Optional local teams

These settings control automatic hooks and MCP tools. Any supported session can use `routr team`,
`routr inbox` and `routr message` in its Git project without registration.
Tell the person that when mail arrives, routr may type a notice into an idle lead's terminal.

With an existing config, have the person run `routr setup` and choose **Local teams** to see which
signed-in default accounts are on, off or not registered yet. They can turn each on or off, review
and save. One that needs attention is left alone: choosing it says why and what to run. Off removes routr's hooks and tool server or keeps an unregistered harness out. It persists
until they turn it back on. Use an installed routr. From a source checkout the menu has no **Local teams**: **Your settings** says why.

Full setup registers missing user hooks and a user MCP server automatically for enabled, signed-in default Claude Code
and Codex accounts unless disabled. Mention this when explaining setup. It registers none with `--config` or with `ROUTR_HOME`
set. Team settings commands require the default home. To defer registration, pass `--no-teams` or
choose **Skip teams this time** during review. If only proposed registrations are pending on a repeat run,
choose **Exit and skip teams this time**.
Tell the person about any skipped registrations and Codex's `/hooks` review. Leave permissions and trust to them.
Use the commands below for checks, individual changes and repairs.
`routr team status`, `enable` and `disable` cover Claude Code and Codex together and print a line for each.
Add `claude` or `codex` to act on one. With no harness named, enable registers the ones found installed and
signed in, one the person disabled before included, and says which it left: name the harness when they want
one. With one named, a harness that is not ready is a failure. Read each harness's line as well as the exit:
with no harness named, enable exits 0 when one harness registered and the other was not ready.
On Unix, the person must own the harness folders, settings files and parents of the team store.
Routr accepts group-writable paths and refuses world-writable ones. Keep the team store private.

For Codex leads, check `routr team status codex`. If requested, run `routr team enable codex` with the
installed binary and default signed-in Codex account. Leave trust to the person. Ask them to review the four
commands in Codex with `/hooks` and start a new session. Codex may repeat the prompt on every start until
trusted. Routr adds them to the user's `hooks.json` when Codex loads their hooks only from there, else to `config.toml`.
A successful status checks registration only.
Use `routr team disable codex` before uninstalling. If withdrawal is unconfirmed, wait and retry.
If participation is off but removal failed, check the user server named `routr` and
the SessionStart, UserPromptSubmit, PreToolUse and SessionEnd groups. Never replace a conflicting entry.
After an interrupted settings change, have the person verify and remove only the remaining Routr
entries, then retry disable. Keep Codex signed in to check other settings. Project exclusions apply to every harness.

For Claude Code, use `routr team status claude` to check the global setting. If requested,
use the installed `routr team enable claude` with the default signed-in Claude Code account and no home overrides.
New registrations need a Claude Code version that supports separate hook arguments. If setup cannot
confirm that, check `claude --version` and ask the person to update if needed.
Pause other settings edits. This registers a user MCP server and adds four hook groups. Start an interactive
Claude Code session in any terminal to pick up the hooks. Listing tools alone proves no access.
Check your address with `routr team`.

Use `routr team exclude` in a Git project to withdraw it and its worktrees. `routr team include` clears
that exclusion. While still signed in, disable each registered harness before moving or uninstalling Routr.
`routr team disable` covers both. Read each harness's line: one can fail while the other finishes.
Repeat exclusions after moving or recloning a project. Uninstall deletes messages and exclusions.

For either harness, enabling again keeps extra server settings. Disabling removes them with the server,
including any remembered Codex tool approvals. A renamed server can block removal. Verify the team command, restore the
registered name or remove only the verified entry, then retry disablement. Setup keeps the harness off.

If Claude Code disablement fails, check whether withdrawal succeeded. Retry after other settings changes finish.
Check that the default Claude account is signed in. The user MCP entry named `routr` runs the installed binary
with arguments `team claude-mcp`. The separate SessionStart, UserPromptSubmit, PreToolUse and SessionEnd command groups
run it with `team claude-hook`. Only PreToolUse has the matcher `^mcp__routr__`.
Restore changed commands, arguments or hook groups or have the person remove only verified Routr entries.
After an uncertain removal, have the person verify any remaining entries before manually removing them.
Keep unrelated entries intact. Run `routr team disable claude` again once those registrations are gone.

The `routr team claude-hook`, `routr team claude-mcp`, `routr team codex-hook` and `routr team codex-mcp`
commands are for the harness. They do not enable a
project or install hooks. Leave the person's hooks and MCP settings in place. Never paste a hook event or a tool
approval into a prompt to try to enable access.
