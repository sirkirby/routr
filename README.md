# routr

<a href="https://routr.build/">
  <picture>
    <source media="(max-width: 640px)" srcset="site/routr-social.png">
    <img src="assets/routr-banner.png" alt="One lead agent. Every subscription. Try the routr.build demo to see how available quota affects which account gets the task.">
  </picture>
</a>

routr lets one coding agent run a team of others across the AI subscriptions you already pay for: Claude Code,
Codex, Grok Build, Antigravity, and Kiro.

**It uses what is already on your machine.** The workers are the harness CLIs you have installed and logged in to,
started in [herdr](https://github.com/herdrdev/herdr) panes (routr is named after it), in tabs of the Herdr app, or,
without either, Claude Code, Codex, Grok Build, Antigravity and Kiro running headless. There are no provider API
keys to hand over, no proxy, and no new accounts: your subscriptions, your logins, your settings. Keys routr
needs are for its own chosen decision providers, and those are optional: it can run on your own machine.

**The questions are the product.** Each time the lead is about to hand out work, and again when the work comes
back, routr asks a fixed set of narrow yes-or-no questions about the text. They were tuned against real briefs and
real worker reports: the ones that separated easy work from hard work, and good reports from flawed ones, stayed,
and the rest were dropped ([the evidence](docs/evidence.md)). A System One model answers them with calibrated
probabilities, nearly always with the same yes, no or unclear when asked again: [TypeSafe's Jev](https://docs.typesafe.ai) by default, well under a second,
or Cloudflare's open [Clef](https://blog.cloudflare.com/clef-decision-models/), on your Cloudflare account or free
on your own machine through [Ollama](https://ollama.com), or OpenAI's GPT-6 Luna on your OpenAI account. Jev gets the
most levels right on the real tasks in routr's tests; [how each compares](docs/evidence.md#decision-models). Code adds each subscription's live usage. The
lead agent, your smartest model, stays the judge.

Choose an ordered decision list with `routr setup --decision typesafe,cloudflare:clef-flash`. The first answer
supplies the reading; earlier failures stay in `unavailable`. Local Ollama runs after hosted choices because it may
need to load. If none answers, routr uses your fallback level. A backup reading is ordinary advice.

A worker can [ask its lead a question](https://routr.build/docs/teams/) while it works. With the lead’s
permission, two workers can compare notes. You can [change direction mid-task](https://routr.build/docs/review/)
and have the lead check that each worker understood.

[Try the quickstart](https://routr.build/docs/start/) or [read the upgrade notes](https://routr.build/docs/releases/).

## Install

You need at least one of the harnesses above installed and signed in. routr itself is one standalone binary: no Node, Bun,
or packages.

macOS and Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/sirkirby/routr/main/install.sh | sh
```

Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/sirkirby/routr/main/install.ps1 | iex
```

That puts `routr` in `~/.local/bin`, checks the download against the release checksums, and installs routr's skills
for your agents, and then starts `routr setup` (run it yourself any time; with no terminal, or with
`ROUTR_NO_SETUP=1` set, the installer asks nothing). If it says `~/.local/bin` is not on your PATH, add it and open a new terminal before you type `routr`:

```sh
routr setup
```

When no decision model answers yet, it asks which one should read your briefs, and for its key (typed without echo,
never shown); run again, its menu's "Decision model" changes it:

- **TypeSafe's Jev** (the default, and the one that gets the most levels right on the real tasks in routr's tests): an
  [API key](https://console.typesafe.ai/keys).
- **Cloudflare's Clef** on Workers AI: an [API token](https://dash.cloudflare.com/profile/api-tokens) with
  Workers AI Read (the only permission routr needs), and your account ID. What Workers AI's free allowance covers is in
  [the evidence](docs/evidence.md#decision-models).
- **OpenAI's GPT-6 Luna**: an [API key](https://platform.openai.com/api-keys); metered on your OpenAI account. How it
  reads, and the few briefs it refuses, is in [the evidence](docs/evidence.md#openais-gpt-6-luna-2026-11-20).
- **Clef Flash on your own machine**, free: [Ollama](https://ollama.com) 0.40.1 or later and
  `ollama pull clef-flash:9b-mxfp8` on Apple Silicon (12 GB; 5-7 s a brief on an M4 Max), or
  `ollama pull clef-flash:9b-q8_0` elsewhere (11 GB; under a second on an NVIDIA RTX 5090 laptop GPU). It needs a GPU
  or Apple Silicon: on a laptop CPU alone a brief took 36-41 s, longer than routr waits.

Clef reads the level of work less accurately than Jev on routr's tests ([the numbers](docs/evidence.md#decision-models));
`routr setup --decision <provider>[:<model>],...` changes the ordered list any time. The guided screen offers a first
model and an optional backup. Then it finds the harnesses that are installed and signed in, and lets you choose which
ones routr may use and each one's everyday model, effort, hardest work, reserve and account use. Arrow keys choose and Esc goes back.
A key is saved when you type it. Claude Code's usage needs no setup: routr reads it from Claude's own `/usage` in each
call. `routr doctor` then says what is ready and lists anything left to do (`--verbose` lists every check), and
`routr doctor --fix` repairs what it can without asking anything, then says what it fixed and what it could not: skills, hooks and local MCP entries, a missing config, and a
signed-in harness your settings do not list, which it adds with suggested settings. Run `routr setup` again
to review settings. Or ask your agent to "set up
routr", or paste [INSTALL.md](INSTALL.md) into it: it uses the same command and talks the choices through with you. Every
setting, and everything setup asks and writes, is in [docs/setup.md](docs/setup.md).

Install, every update, first and full setup and `routr doctor --fix` refresh the skills and register
[local team](#local-teams) hooks and a user MCP server for signed-in default Claude Code and Codex
accounts, including accounts your settings do not list. Extra accounts and accounts you turned off are skipped.
Skipping guided setup still allows registration. If `routr doctor` lists Codex hooks awaiting review, open Codex
and type `/hooks` or choose **Review hooks** at startup. Start a fresh session after allowing them.
[Team commands](docs/contracts.md#lead-commands) work without hooks.

Later, ask your agent to change a setting ("change the model for strong work in Grok Build", "stop using Antigravity"): nearly every
setting has a command, and the skill tells it which, and how to change the few that do not.

### Start an orchestration

Open your lead agent (in the Herdr app for tabs, in herdr for panes) and type your plan after the `routr-orchestrate` skill, which
routr installs beside the routr skill:

    /routr-orchestrate <your plan or task>

In Codex it is `$routr-orchestrate <your plan>`. The session becomes the routr orchestrator: the agent loads the routr
skill, runs `routr doctor`, and hands the work out through routr. Anywhere, the same works as a plain prompt:
"You're an orchestrator; use routr to manage the following work: …". In Codex you can also tell the session it is
the orchestrator for the work without naming routr: Codex shows its model skill names only (by default since CLI
0.176.0), and the model may pick `routr-orchestrate` by its name. In the other harnesses the command is yours to type. What
each harness lists, and the runs behind this, are in [docs/harnesses.md](docs/harnesses.md).

### Where workers appear

Where the lead runs decides how you see its workers:

- In the [Herdr app](https://herdr.dev/download/), each worker runs its real harness in a tab of its own, which the
  lead follows with `hc`, herdr-core's command. `routr doctor` tells you when `hc` is not on that terminal's PATH.
- In [herdr](https://herdr.dev) in a terminal, each worker runs in a pane on the harness's own screen. This needs herdr
  and its agent skill (`npx skills add herdrdev/herdr --skill herdr -g`); `routr doctor --verbose` shows whether each is installed.
- Anywhere else, `routr launch` starts Claude Code, Codex, Grok Build, Antigravity and Kiro workers headless, followed with
  `routr wait`, and `routr watch` shows one in any terminal.

In any of these, `routr top` in a terminal of its own (a split beside the lead) shows what routr knows for the project:
each account's room, recent launch decisions, judged outcomes and a seven-day count awaiting judgement.

`routr dash` writes a page of this machine's default ledger and opens it in your browser. It charts judged runs,
says how long workers' first reports took by kind of work and by account, and shows how many runs still await
judgement.

Sizing subagents needs neither Herdr tool.

### Local teams

The agents working in one Git project on your machine can write to each other.

- **A worker can ask its lead.** A worker a lead launches joins that lead's team, on any
  harness and wherever it runs. It asks with `routr ask` instead of guessing, and the lead's `routr wait` returns
  when it does.
- **Two workers can compare notes.** Their lead can allow a pair with `routr team peers`, inspect the exchange
  with `routr inbox --peer` and revoke access. Either worker can send the other a note.
- **Leads see each other.** Run `routr team` from a supported harness's shell to see other leads in the project,
  including its linked worktrees. Exchange notes and questions with `routr message` and `routr inbox`.
  A resumed session can pick up its mail. A lead can run `routr wait --mail` in the background to hear about
  unread mail and worker news. Whether completion starts a turn depends on the harness.
  Routr can prompt an idle lead in a Herdr app tab or herdr pane to check its inbox, except on Kiro.
  A hook or watcher can remind a busy lead when its turn ends. Codex can also queue a reminder.
  An interrupted turn can delay the notice. A lead can check `routr message status <id>` to see whether
  the recipient read or answered its message. See [how notifications work](docs/contracts.md#waking-a-lead).
- **Local MCP tools share the lead's mailbox.** In Claude Code they need nothing first. In Codex, run
  `routr team` once in the session's shell if the session has not joined the project yet. Neither needs
  a hook to use the tools. After a resume, Claude Code's tools follow the session where routr's hooks
  run; without them, reconnect routr with `/mcp`.
- **A message grants no authority.** Each lead still follows its own person. There is no mail service: routr keeps the
  messages as files in its state folder on your machine, where a notice expires after seven days and a question
  after thirty at most.

Use `routr launch --isolated` for a blind review. A new worker launched that way sees no team mail.
[Guarantees](docs/guarantees.md#local-team-connections) explains what routr stores and
[local team settings](docs/contracts.md#local-team-settings) explains registration and repair.

Something not working? `routr doctor` says what is missing, and [docs/troubleshooting.md](docs/troubleshooting.md)
covers the rest.

### Updates

routr keeps itself current. At most once a day a command starts a background check; a new release is downloaded,
verified against its checksums, and swapped in, and your next `routr` run uses it. Nothing you are running is
interrupted. `routr update` does it on demand, `routr doctor` shows any newer release that check saw and, with
`--verbose`, when it last checked (doctor makes no network call for it), and `"auto_update": false` in the config turns it off. Run `routr doctor --verbose` to check
the registrations, review any new or changed Codex hooks and start fresh sessions to load the updated skills and tools.
After updating, run `routr setup` to review your settings. See the
[release notes](https://github.com/sirkirby/routr/releases) for changes and upgrade details.

Updates follow stable releases. For early builds, choose the beta channel: the daily update and `routr update` then
follow betas and release candidates as well, and move you to a stable release once it is newer than your beta. Going back to stable
keeps your beta until a stable release passes it; `routr update --force` switches now:

    routr setup --channel beta
    routr setup --channel stable

### Removing it

Run `routr uninstall` even if you signed out. It previews removal and asks first. It checks its receipts
and removes verified hooks and MCP entries before removing routr and local team messages. Use
`--dry-run` to preview. If a harness command is missing, follow the listed manual steps for any
entries left behind. Your config, keys and ledger stay unless you choose `--purge`.
Finish each worker with `routr cleanup --worker <name>` first.
Uninstall refuses while a worker's run folder remains under your home folder; it does not look in a folder
`ROUTR_HOME` named ([guarantees](docs/guarantees.md)).

## The loop

1. **Plan.** The lead asks `routr dispatch < task.md`, on the exact task it will hand over, and gets a fixed set of narrow facts about it, plus
   each subscription's usable headroom. routr leaves the worker's model to the lead.
2. **Build.** The lead chooses a suitable harness, model and effort. Dispatch names the account your settings put first: `first` ones, then
   `normal`, then `fallback`, each down to its reserve; the lead can go to another harness and says why. `routr launch` starts the worker with that
   harness's flags, in a git worktree of its own when you name a branch for it (`--worktree`, the usual way): in a herdr pane, handling shell prompts on the way and reporting any
   question a harness asks at startup, in the Herdr app, in a tab of its own, followed with `hc`; or anywhere else, headless, followed with `routr wait`.
3. **Judge.** When the worker reports, `routr check` takes a first read of the report against the brief. The lead
   then runs its own check, which is what decides.
4. **Fix.** Work that falls short is judged by the rules in the skill's
   [judging guide](skills/routr/references/judging.md): when it goes back to the same worker, what goes in one
   send-back, and when a second round means the design or the brief has to change. There is no need to start high
   "to be safe": work that falls short comes back through this loop.
5. **Record.** Launch attempts to open the run's row in a local ledger with its advice and worker choice. After
   checking the result, give the verdict and check using launch's record template. If the ledger append succeeded,
   the template selects the row with `--launch <launch_id>` and routr can supply observed rounds and elapsed time.
   Cleanup adds what routr saw of the run, how it ended and, for a Claude Code, Codex or Grok Build worker in a tab or
   headless, the token counts that harness reports for the session, or why there are none. `routr assess` shows verified acceptance, reasons for extra work and how
   many launches with a task still await judgement.

## What the advice looks like

    $ routr dispatch "The nightly export job times out on large accounts. Find the cause, fix it, add a regression test, run bun test."

    headline   routr: standard, debug work; approach_open, cause_unknown; reading by jev-1.16.0 on TypeSafe; account: agy
    worker     worth a worker
    facts      names_location no · approach_open yes · cause_unknown yes · cross_cutting no
               concurrency_or_data unclear · hard_to_reverse no · states_check yes · standalone yes
    account    agy: the most room of the subscriptions set to normal (86% to use); then grok, codex, claude
    candidates first: none · normal: agy, claude, codex, grok · fallback: none
    ranked     agy     0.86 usable   weekly 3% used, resets in 164 h · 5-hour 12% used, resets in 1 h
               grok    0.82 usable   (given by the caller)
               codex   0.36 usable   weekly 50% used, resets in 116 h
               claude  0.35 usable   weekly 61% used, resets in 28 h · 5-hour 36% used, resets in 2 h

routr prints this as one JSON object; the listing shows the parts that matter, by short names.

- **worker** (`worker.suggestion`): is this worth handing out at all? `do it yourself` for one or two small edits or one command, `settle it with the
  user first` when the brief leaves them a decision, else `worth a worker`, whose reason says when the pieces read as independent.
- **facts**: what the brief states, each read as yes, no, or unclear with its probability. `unclear` means the brief
  does not settle it; the lead can, because it knows the codebase. `states_check` and `standalone` are about the
  brief itself: when either reads no, fix the brief before sending it.
- **level**: `basic`, `standard`, or `strong`, a one-word summary, with `sure: false` when routr was split.
- **account** (`subscriptions.advised`, `subscriptions.note`): the account your settings put first, why, and who comes after.
- **candidates** (`subscriptions.candidates`): the accounts with room by their use, listed alphabetically.
- **ranked** (`subscriptions.ranked`): the accounts in that order, not a model recommendation. Usable headroom per subscription, with every
  usage window as the harness reports it. Your reserve is subtracted, and it shrinks as a window nears its reset, because unused capacity expires then. How the ranking
  works, step by step: [docs/ranking.md](docs/ranking.md).
- **notes**: your standing preferences and any risk warning. Advice, never an override.

The lead decides how much intelligence and reasoning the work needs. It starts at the advice and at your default
model, and goes higher only when a fact calls for it. The lead explains its decision in its own words.
`routr launch` shows the advised and chosen levels and the lead's reason in its headline and saves them in the local ledger.

## Commands

    routr <command> --help

| Command | What it does |
|---|---|
| `subagent "<brief>"` | A worker, a lead or any agent is about to spawn a subagent of its own harness: facts, level, worth-a-worker. The brief can also come from `--task-file <path>`. Work handed to another account goes through `dispatch`. |
| `dispatch "<brief>"` | An orchestrator is about to launch a worker: the same, plus the account your settings put first and the others in order. Give it the exact task the worker will get (`routr dispatch --task-file task.md`, saving stdout as `advice.json`); `launch --advice advice.json` requires a match. `--headroom <name>=0.9` (or `90%`) overrides a reading. |
| `usage [<subscription>]` | Each subscription's usage and the order your settings put them in, with no brief. A name narrows the view. `usage kiro` also refreshes Kiro now. |
| `launch` | Start one worker, with the harness's flags and model syntax, in a git worktree of its own with `--worktree <branch>` (`--base` starts it from another branch or commit), else in the current folder. `--harness <name>` takes that harness's first account by your settings; `--subscription <name>` names one; with a task, a fallback account is then refused while a first or normal one of that harness has room or its room is unknown, unless `--account-why` says why (advice that has gone out of date needs a new `dispatch` either way). In herdr it runs in a pane: launch handles shell prompts, reports startup questions (never answered), then gives it the task. In the Herdr app it runs in a tab. Anywhere else it runs headless, where no one answers a harness's own question: a worker puts it in its report, or asks its lead with `routr ask` when it is in a team. A task requires matching `--advice`. `--dry-run` shows the plan and starts nothing; it catches what it can see from the inputs, and a real launch can still refuse. `--ledger <file>` sets where the run is recorded. `next` holds recovery, the record template and cleanup. |
| `wait`, `send`, `workers`, `stop` | Follow a worker by its name, the same way wherever it runs: `wait` returns when one finishes a turn, needs input or, in a team, asks its lead a question, `send` gives it a message and says what it is (`--kind fix` or `other`; from the third fix on it first asks what you take the problem to be), `workers` shows each one's state, `stop` ends one (a pane only if routr opened it). In a herdr pane they go through herdr, and in the Herdr app through `hc`; the worker's screen is read there. Outside both, `launch` starts Claude Code, Codex, Grok Build, Antigravity and Kiro workers headless: `wait` gives a finished turn's report path; `send` corrects it (Codex: steered into the running turn; Claude Code: written to its input, joining the running turn or starting the next as Claude decides, not yet measured through routr; Grok Build, Antigravity and Kiro: as the next turn) or resumes its session with a follow-up; `workers` shows each one's state; `stop` ends one. |
| `team`, `inbox`, `message` | [Lead a local team](docs/contracts.md#lead-commands) from your session's shell. List leads and workers, read mail, ask questions and answer them. |
| `ask`, `inbox`, `message` | [Team workers](docs/contracts.md#team-workers) use `ask` to ask their lead and wait inside the turn, `inbox` to list and read mail, and `message` to answer their lead or send a teammate a note by name. |
| `watch` | A person's view of one headless worker: state, tools and report paths as they change, never its text, until it is cleaned up. |
| `cleanup` | Finish a worker: remove its worktree and workspace (or close its pane), never while anything it can see runs there (outside herdr it cannot see what runs in a worktree's folder) or it holds uncommitted work (files git ignores go with it, and so does an untracked file identical to the main checkout's). `--worker <name>` finishes any worker by its name: its worktree, with the same checks, a pane routr opened for it, then its run folder and reports. Before that folder goes it can ask the harness of a Claude Code, Codex or Grok Build worker in a tab or headless, or of a Claude Code worker in a pane it closes, what the session used, for the run's row (a headless Antigravity worker's count is the one its own output gave). It says when the run it finishes had a task and has no verdict yet, and gives the record template. Keeps the branch unless `--delete-branch` and it is merged. With no worker named, lists the repo's worktrees. `--dry-run` says what it would do. |
| `check --brief <f> --report <f>` | A first read of a worker's report: no verification named, part of the brief skipped, gaps admitted, a symptom patch, out of scope. |
| `record`, `assess` | Judge a launched run by its launch id, then read judged outcomes and the count still awaiting judgement. |
| `share` | Write exactly what telemetry sends to a file you can read. Sends nothing. |
| `telemetry on\|off\|status\|send` | Share anonymous outcomes once a day; off unless you turn it on ([details](docs/telemetry.md)). |
| `feedback "<text>"` | Send the maintainers a note in your own words. |
| `key set [typesafe\|cloudflare\|openai]` | Store your decision model's key (TypeSafe's API key, a Cloudflare API token and account ID, or an OpenAI API key): typed without echo, saved readable only by you, then tested. Ollama needs none. |
| `update` | Update to the newest release on your update channel now (routr also does this by itself in the background, at most once a day). |
| `setup` | Your settings. At a terminal, a guided screen for which subscriptions routr uses, then each one's everyday model and effort, hardest work, optional models by work level, reserve and account use. Add another Claude Code or Codex account if you have one. Set a launch share for a metered account that takes turns with others of the same use. Run it again to change one setting or add an account. An agent reads the settings with `--show` and changes them with a flag (`--model`, `--effort`, `--basic`, `--standard`, `--strong`, `--hardest`, `--reserve`, `--use`, `--share`, `--enable`, `--disable`, `--account`, `--remove-account`, `--channel`, `--decision`). |
| `uninstall` | Remove verified hooks and local MCP entries by receipt, then routr itself, including the binary, its two skills, the cache and its own state, and a `routr statusline` entry in Claude Code's settings (an older routr's setup set one). Keeps your config, keys, and ledger; `--purge` removes those too. It refuses while a worker's run folder is still there under your home folder (`cleanup --worker` finishes it; it does not look in a folder `ROUTR_HOME` named), or when `--purge` would remove a worktree under routr's data folder. |
| `doctor` | Check the setup: harnesses found, live usage, every decision-list entry in order, config, each harness's current model list (for Claude Code, its aliases). Prints what is ready, what needs you and what to do next; `--verbose` lists every check. Changes nothing. |

The advice commands change nothing of yours and never block an agent: with no network or no key they still answer
with a `no reading` headline and one entry per failed decision model in `unavailable`. What they may still write, all
of it routr's own bookkeeping, is in [docs/guarantees.md](docs/guarantees.md).

## Configuration

Everything in the config is a preference of yours. Nothing in it describes a model's ability or price, so nothing
goes stale when models change.

Grok Build's subscription is named `grok`, in the config and in `--subscription grok`, and routr runs it with the
command `grok`. routr does not run the Cursor CLI (`cursor-agent`), which Grok Build is replacing: where that is
installed and `grok` is not, `routr doctor` and `routr setup` say so and name the ways to get Grok Build. Settings written when the
subscription was named `cursor` are read as `grok`, and `routr setup --yes` renames the key.

- Per subscription, asked by `routr setup` and changed with `routr setup --hardest <name>=<level>` or
  `--reserve <name>=<share>`: `reserve` (the share routr holds back from workers; it shrinks as a window nears its reset), `hardest_work` (the hardest work you would hand
  it), `default_model` and `default_effort` (your everyday choice there, picked from the harness's live list; for Claude Code, whose help says it also takes a model's full name, setup accepts an id it does not list, and Grok Build lists no effort levels, so its effort is one word saved unchecked), `by_level` (your model and optional effort for each work level you set), and account use. Without a usable reading, capacity is unknown and the account stays offered. `--use <name>=first|normal|fallback` is the order
  accounts get work in, each once no account before it that can do the work has room. This is independent of billing.
  Without `use`, every account is normal; readings never change this choice.
  `billing` names the kind when the harness cannot show it.
- `accounts`, under a harness's entry: more accounts of that harness, each a name and the folder it is signed in
  from. Add one in `routr setup`: Subscriptions, then "+ Add another Claude Code account". It asks a name, suggests the
  folder, offers to run the harness's sign-in for it there and to open Claude Code once for its first-run screens, and
  takes its settings. By flag, sign the folder in yourself first (`CLAUDE_CONFIG_DIR=<folder> claude auth login`;
  `mkdir -p <folder>` then `CODEX_HOME=<folder> codex login`), then `routr setup --account claude-work=~/.claude-work`
  and `routr skill install`; `--remove-account claude-work` takes it out again. Each is a subscription of its own (`claude-work`) with its
  own sign-in and usage reading, which `routr launch --harness claude` takes by your settings, or a lead names with `--subscription claude-work`. It has the harness's settings until you
  give it its own (`routr setup --use claude-work=fallback --reserve claude-work=10%`), and is turned on or off on its
  own. `claude` itself stays the account your environment names. Claude Code and Codex only. Measured 2026-11-12 on
  macOS with two Claude Code and two Codex accounts: both extra accounts' usage read, and a Codex worker ran in its
  account's folder. Not measured on Linux or Windows.
- `prefer`: your standing preference per kind of work, for example `"review": "strong"`.

Usage is read live for Claude Code (from its own `/usage`, with your hooks and MCP servers off for that read; it
costs no tokens for the built-in command), Codex, Grok Build (with `grok usage --json`) and Antigravity. A user command named `usage`
blocks the Claude print read because running it would spend. routr does not need Claude's statusline; if you run `routr statusline` there
anyway, a snapshot under 5 minutes old is used instead of starting Claude. Kiro's usage and session cleanup run
in the background about once per working session, or at once after an update when the last try got no reading.
A seat with no quota reports no windows: measured on a ChatGPT Enterprise seat, which routr detects and calls `metered`; on Claude signed in with an API key, which
routr reads from `claude auth status` and calls `metered` too; and on a usage-based Claude Enterprise seat, whose
`claude auth status` names the Enterprise plan, called `metered` only when its `/usage` answered with no windows (an
Enterprise seat with a quota shows windows and is ranked on them). For any other Claude seat without windows the class
is your `billing` setting, because Claude shows nothing to tell a seat with no quota from a plan routr has not seen
(your setting also wins over what routr detected). A metered seat without a window gets
no headroom number and gets work by its use. Beside other accounts with the same use it takes turns, an even part of the
launches, or a larger one with a launch share (`routr setup --share claude=3`).
While a subscription of its own harness with the same use has room, it waits instead, whatever its share.
A cap the vendor enforces is read as one
more window (Codex member limits observed under and at the limit, 2026-11-03).
Claude Enterprise budgets are not visible to routr; the vendor enforces them.

## Evidence

[docs/evidence.md](docs/evidence.md) shows how the decisions and the scoring were measured. In short: the facts
routr reads from a brief are decisive and came out the same on 141 of 144 when asked five times; the level is right on 30 of
36 real worker tasks (Jev 1.16; and on 50 of 68 short labelled briefs, where it runs high); the judge questions separate good worker reports from flawed ones; workers on Claude Code, Codex and the older Cursor CLI followed
the skill when the launch prompt named it. Claude Code, Codex, Antigravity and the older Cursor CLI ran the full
headless loop on a one-file task. Kiro's protocol was checked directly, and Grok Build's probes are in the
[harness record](docs/harnesses.md#grok-build-sessions-models-and-usage-2026-12-09-macos). End-to-end runs with a real
lead delivered verified work across subscriptions. routr does not estimate
or manage context; harnesses own that.

## Telemetry

Off unless you turn it on. `routr telemetry on` shares anonymous outcomes with routr's maintainers once a day (what
routr read from each brief, what was chosen, and the recorded judgement) to help tune its questions. Anonymous telemetry excludes brief text.
`routr share` shows exactly what would be sent. Everything else, including where it goes and how to have it deleted,
is in [docs/telemetry.md](docs/telemetry.md).

## Contributing

The most useful contribution is your outcomes: `routr telemetry on` is enough. Notes on what worked and what did
not are next: `routr feedback`.

Code and wording changes come by pull request. A change to a question's wording is a new question-set version and
needs its measurement; see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
