# Setting up routr

Walk the user through this. Ask before you write or install anything, and show what you are about to write. To
change one setting later, or to explain one, read `references/settings.md`.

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

It changes nothing. It says which harnesses are installed and signed in, which have a usage reading, whether each
decision model answers, and whether a config exists. Lines marked `!!` need fixing, and it ends with a numbered list
of what to do next.

- **A harness that is installed but not signed in gets no work, and setup does not add it.** doctor names the
  command that signs it in, and the user runs it. routr never starts a sign-in, and neither do you.
- **`routr setup` does the writing** (step 3). You run it with `--yes` and the choices you settled with the user.
  It is safe to run again: it fills in what is missing and leaves the rest alone. `routr doctor --fix` is the same
  command.

## 2. Decision models

The first model that answers, in an ordered list, reads each brief and report. Ask for a first choice and an
optional backup, and say what each needs and how it did on routr's tests (104 briefs, 36 of them real tasks):

- **TypeSafe's Jev** (`typesafe`, the default): 81 to 83 of the 104 levels right, and the most of the real tasks
  (28 of 36). Needs a TypeSafe API key, which they create at https://console.typesafe.ai/keys.
- **Cloudflare's Clef on Workers AI** (`cloudflare`): for someone who already has a Cloudflare account. 72 of 104,
  more often too high than too low. Needs a Cloudflare API token with Workers AI Read, the only permission routr
  needs (https://dash.cloudflare.com/profile/api-tokens), and their account ID. What Workers AI's free allowance
  covers is theirs to check on Cloudflare's pricing page. `cloudflare:clef-flash`, a smaller model, reads levels too
  low more often.
- **OpenAI's GPT-6 Luna** (`openai`): metered on their OpenAI account. 85 of 104, but more of them too low than Jev
  and fewer of the real tasks right (26 of 36). On a few briefs it refuses a question every time, so give it a
  backup. Needs an OpenAI API key (https://platform.openai.com/api-keys).
- **Clef Flash on their own machine through Ollama** (`ollama`): free, and nothing leaves the machine. 70 to 72 of
  104, more often too low. Needs Ollama, a GPU or Apple Silicon, and the model build `routr doctor` names. Never
  pull a model for them without asking: it is a download of more than 10 GB.

Set the list with `routr setup --yes --decision typesafe,cloudflare:clef-flash`; one choice works too. Ollama is
tried after every hosted entry, wherever it is in the list. If none answers, routr still gives advice, at the user's
fallback level.

**The user stores a key themselves, so it never passes through this conversation.** Ask them to run, in their own
terminal (in Claude Code they can type `! routr key set <provider>`):

    routr key set typesafe        # or: routr key set cloudflare (the token, then the account ID), or routr key set openai

- Do not ask the user to paste a key to you, and never print or log one.
- Afterwards run `routr doctor`: each decision model has its own line saying whether it answers, and why not.
- A user who manages keys themselves can export `TYPESAFE_API_KEY`, or `CLOUDFLARE_API_TOKEN` and
  `CLOUDFLARE_ACCOUNT_ID`, in their shell profile: it wins over the saved one.
- For OpenAI, use `routr key set openai` and leave `OPENAI_API_KEY` unset: an exported one reaches every worker
  started from that shell, Codex included.
- Never put a key in a project `.env`: routr does not read one, and it risks being committed.

## 3. Settings

For each subscription, settle with the user:

- **its everyday model and effort:** `routr doctor` prints each harness's list. Leaving the model out is fine: the
  lead then picks from the list each time;
- **the hardest work they will send it:** `basic` (rote or well-specified work), `standard` (the worker must find
  something out or choose an approach) or `strong` (a wrong or shallow result would be expensive and hard to notice);
- **the reserve:** the share routr holds back from workers, so that the lead, and anything the user runs outside
  routr, still has room. 0% holds nothing back;
- **account use:** `normal` for everyday work, a funded enterprise account included, or `fallback` for when the
  normal accounts cannot suitably take the work.

Offer setup's own suggestions for the work level and the reserve. Then run it with what they chose:

    routr setup --yes --model claude=<id> --hardest cursor=standard --reserve claude=25% --use codex=normal ...

It writes `~/.config/routr/config.json` and nothing of any harness's. Existing choices stand until the user changes
them, an unknown flag is refused before anything changes, and each write keeps the old file as `config.json.bak`.
Every value is the user's preference; none describes a model. `references/settings.md` has every setting and its
flag.

A user who would rather click through than tell you each choice can run `routr setup` alone in a terminal: it is a
guided screen (`ACCESSIBLE=1 routr setup` asks the same as numbered lines, for a screen reader). You cannot drive
it, since it needs a terminal. It is also where a person adds a second Claude Code or Codex account and signs it in.

## 4. Usage

Nothing to set up: routr reads each harness's usage itself, through the harness's own command. Two things to know:

- On Windows, reading Cursor's usage needs the terminal `herdr` installed.
- Do not suggest replacing a statusline the user already has. `routr statusline` is there for a user who wants one.

## 5. Seeing workers

Where the lead runs decides how its workers appear. Each of these is optional:

- **The Herdr app** ([download](https://herdr.dev/download/), which also installs herdr-core): each worker gets a
  tab of its own, on the harness's own screen, and the user can type into it.
- **herdr in a terminal:** each worker runs in a pane, on the harness's own screen, and the user can type into it.
- **Neither:** workers run headless, and `routr watch --name <name>` follows one in any terminal.

In any of them, `routr top` shows the project's room and decisions, kept current: suggest the user run it in a pane
or terminal beside the lead. `routr dash` writes a longer view of the ledger to one HTML file and opens it; when you
run it for someone, give them the path it prints.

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
Only if they say yes, run `routr telemetry on`. Do not ask again.

## 8. Confirm

Run doctor again, then one real call, and show the user the result:

    routr dispatch "Rename getUsr to getUser in src/api/users.ts and update its call sites"
