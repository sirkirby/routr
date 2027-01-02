# Changelog

A short history of what changed in each routr release, one line per change. Each release links to its full notes in
[docs/releases](docs/releases): upgrade steps, compatibility, and how it was checked live there, not here.

## Unreleased

## v1.0.3 — 2027-01-02

[Full notes](docs/releases/v1.0.3.md)

- `routr update` and the daily update read the list of releases from routr.build, on every channel, and no longer ask GitHub's API, which refuses an address that many others ask from ("GitHub answered 403") (#430).

## v1.0.2 — 2027-01-01

[Full notes](docs/releases/v1.0.2.md)

- 1.0.0 and 1.0.1 were withdrawn the day they were published: a routr of either version takes itself for a development build, so `routr update` and the automatic update change nothing there. On either, run the install command once more; from 1.0.2 routr updates itself again (#423)
- `routr doctor`, setup and update say what stopped a registration, and for a settings file routr edits which one and what about it; a `~/.claude.json` over 8 MB does not stop one (#420)
- [routr.build](https://routr.build/docs/install/) explains hook registration, Codex review, messaging and upgrades (#419)
- [routr.build](https://routr.build/) describes messaging between leads and workers as released, no longer as a preview (#413)
- In Codex, a session you tell to orchestrate a piece of work can pick routr's orchestrate skill by its name and hand the work out through routr, without the word routr in your prompt (#417)
- A Codex worker launched into a herdr pane in Windows PowerShell no longer times out at start: routr writes its folder-trust argument without the double quotes that did not reach Codex there (#416)
- `routr launch` and `routr workers` show the advised and chosen work levels and the lead’s reason, and `routr record` keeps the launch choice unless you change it (#412)
- routr's repository carries its plugin file for Myco (`integrations/myco-plugin.json`): added in Myco's settings, it lets a session's page say what the session did with routr in words. (#411)
- In a herdr pane, `routr launch --worktree` works from a linked worktree of an ordinary repository: herdr makes worktrees only from a repository's main checkout, so routr names that checkout for it and starts the worker's branch, by default, at the commit your worktree is on; a `--base` such as `HEAD` means your worktree's (#409)
- The skill's guide to working with other leads and your workers is its own page, so the main page every agent reads stays short; the `/mcp` step is said to be Claude Code's, with Codex's beside it (#407)
- An agent that installs routr for you says first that the install registers hooks and a local MCP entry, and no longer waits on setup's questions; the guides say where questions you read and did not answer are listed (#407)
- A worker on a machine whose team folder is linked or not private is told to go on with its task, and a question it already asked keeps the step that waits for its answer (#408)
- An uninstall during first setup or an update can no longer leave hooks or a local MCP entry pointing to a removed program (#405)
- Team hooks stop waiting before their harness timeout, and the local MCP server answers discovery and initialization before looking up the Git project (#405)
- Reordering the events in a registration receipt no longer prompts a repair (#405)
- Doctor names personal files blocking a skill repair, including in copies for extra accounts (#405)
- Uninstall lists hooks and local MCP entries separately and reports confirmed and uncertain removals if a later step fails (#405)
- Routr limits how much output a terminal or sign-in check can keep in memory (#405)
- Doctor and a lead's team commands identify a linked team folder, or one whose parent they cannot open, and say how to fix it (#405)
- A missing path after `--config` can no longer direct a repair to your default settings (#405)
- A team tool answers a mistake in the call with what is wrong (text or a description too long, a key already used for another message, an id this session has no message for), and says when the team's mail is busy or cannot be read or this computer's clock has stepped back, instead of "Local request unavailable" and a reconnect of routr (#406)
- Team mail says when an inbox is full or no one can be reached, and a worker whose question was not taken is told to go on with its task and report what it would have asked; once a question is kept, a failed look names it to wait for, so it is not asked twice (#406)
- Answering a question whose asker's session has ended is refused in those words, and reading it says so, instead of sending you back to read it again (#406)
- `routr inbox read` of a question gives a lead `request` and the step that answers it, as it gives a worker (#406)
- A worker whose name is 32 hexadecimal characters can be written to with `routr message --to` (#406)
- `routr ask` and the `questions` of `routr wait` name a message's id `message_id`, as every other answer does (#406)
- Worktree creation, inspection, cleanup and workers use the intended checkout even inside a Git hook, which protects edits Git was told to skip: routr's Git calls and a worker no longer inherit the variables that choose a repository, work tree or index, such as `GIT_DIR` (#403)
- Relaunching the same pane worker with `--isolated` or from another project ends its original team mail (#403)
- A dry run, or a launch refused for a missing or unusable input, no longer calls the terminal host, and advice no longer waits for a lookup of the lead's terminal (#403)
- Help puts `skill install` and `key set` in runnable order and lists settings and compatibility flags (#403)
- `routr wait --mail` ends once it sees that the session that started it has gone, marking nothing as said. Until then a sender can still be told that it covers their mail. Where it cannot see that, it no longer keeps the lead present (#404)
- A reminder for a Codex lead is queued only when that lead's account is signed in, and a busy machine has three seconds for it instead of one (#404)
- A team, its mail and a worker's worktree are still recognised after the computer restarts: routr no longer names a folder by a number macOS can change at a restart (#402)
- Doctor and setup name the routr hooks waiting for review and show how to open the review in Codex (#400)
- A Codex lead outside Herdr hears of new team mail when routr hands a reminder to Codex's own queue (#401)
- `routr wait` tells you when a worker's turn ends with uncommitted files in its worktree and gives you the Git command to look (#398)
- When routr's program changes under a session's running team tools (an update, a reinstall), a call they refuse says they may be running an older routr and points to the shell commands (#397)
- `routr team` tells a lead with no description how to set one, so other leads do not see a blank line for it (#395)
- `routr launch` takes an `--effort` that repeats the effort a model id ends in, for Antigravity and Grok Build, and still refuses one that differs (#395)
- A command routr does not have gets one line with routr's version, not the usage of every command (#394)
- An account that is on in your settings but signed out no longer drops out of use in silence: `routr dispatch`, `routr usage` and `routr board` name it in a warning with the reason, the lead is told to tell you, and `routr setup` opens with it. (#392)
- routr's local MCP speaks the 2026-07-28 revision of the protocol, which Claude Code and Codex ask for first, and still answers a client on the revision before it. The team tools are unchanged. (#389)
- Team tools in Claude Code follow a session you resume, with `/resume` or from the resume picker, without reconnecting routr, and are refused where routr cannot show a call is the current session's. `routr doctor --fix` adds the hook this needs. (#388)
- `routr doctor` is short: what is ready, then the steps to take, with a problem said once where a step names it. `routr doctor --verbose` lists every check as before. `routr doctor --fix` now says `Fixed` with one line for each thing that changed, `Could not fix` for what it could not put right, or that nothing needed fixing, then what still needs you. If a script or guide of yours reads a line of doctor's text, add `--verbose`, or read `--json`, which keeps its fields: in `next_steps` a step two decision models share is now given once and names them, and `doctor --fix --json` gives doctor's steps after the repair. (#386)
- Claude Code and Codex can use local team tools without hooks. In Codex, run `routr team` once in the project if the session has yet to join. (#384)
- A routr hook can no longer stop a prompt by failing: every hook call ends quietly, also one this routr does not know. `routr doctor --fix` repairs in a terminal without opening setup. A build compiled from a checkout is never replaced by a release. (#385)
- A lead on Claude Code, Codex, Grok Build or Antigravity that is mid-turn when mail arrives is told when the turn ends even where no turn-end hook has run: a routr process waits for its Herdr app tab or herdr pane to go idle and types the usual one-line notice. (#382)
- A Claude Code or Codex lead that is mid-turn when mail arrives is told once when that turn ends. Where routr can see that coming, the sender's answer says `wake: turn_end`. Codex asks you to review the new hook. (#381)
- `routr doctor` checks skills, hooks, local MCP entries and the project's team store. Setup, updates, doctor and Codex team commands tell you when routr's hooks need your review. (#380)
- Local teams need no switch: install and every update place routr's skill and, for signed-in default Claude Code and Codex accounts you have not turned off, its hooks and local MCP entry, `routr setup` and `routr doctor --fix` repair them, and `routr uninstall` removes what routr wrote. `routr team enable`, `disable`, `status`, `exclude` and `include`, `--no-teams` and setup's Local teams menu are gone. (#379)
- An idle lead is woken when mail arrives: with no listener that will start a turn, routr types one fixed line into its Herdr app tab or herdr pane (not for a Kiro lead, which takes no typed notice), and every send says how each lead was reached (`wake`). A worker waiting on a question retries the wake. (#377, #378)
- Leads can listen for mail and worker news with `routr wait --mail`, see unread counts on command answers and wait without names for their own session's workers. (#376)
- Lead a local team from any supported harness with `routr team`, `routr inbox` and `routr message`. Resume with your mail and answer workers even when they run in another project. (#374)
- A worker keeps its place in the team while its lead's session is away. A question it asks then is kept: the lead finds it on resume, and a worker still waiting gets the answer. (#375)
- A Claude Code or Codex lead keeps its team tools, its mail notices and a clean exit from the team after its shell moves into a subfolder of the checkout. Before, every team tool answered "Local request unavailable" until the shell moved back, and quitting there left the lead and its workers in the team. (#371)
- Uninstall recognizes the registered server even after you save a Codex tool approval or customize server preferences. Hooks such as `~/.codex-hooks/notify.sh` no longer block setup or removal. (#372)
- Launch again after a worker stopped at a startup question in a herdr pane now starts: the idle harness in the first pane kept the worker's name in herdr, which refused the second start. routr takes the name off that agent first. (#370)
- See the registration result for each lead harness in `routr setup`. (#368)
- Add routr's Codex team hooks to your `hooks.json` when your Codex hooks are only there, instead of always to `config.toml`, which made Codex warn about hooks in two files. (#369)
- Local teams: the Claude Code and Codex sessions you start in one Git project on one machine, across its linked worktrees, find each other and exchange notes, questions and answers through routr's team tools, in any terminal on macOS, Linux and Windows. Separate clones stay apart. (#322, #326, #327, #328, #344, #345, #347)
- A worker a Claude Code or Codex lead launches joins that lead's team, in a pane, a tab or headless and on any harness: it asks its lead with `routr ask` and reads and answers its mail with `routr inbox` and `routr message`, the commands a lead uses, and the lead's `routr wait` returns when it asks. `routr launch --isolated` starts a worker outside the team, for a review. (#330, #357, #358, #391)
- Let two workers exchange short notes once their lead allows that pair. The lead can read the notes. (#331)
- Tell a lead at its next prompt that team mail is waiting or the leads listed changed, and tell leads in the skill to read each waiting message and how to wait for an answer. (#347, #351, #352)
- A Claude Code lead's team tool `wait` can wait up to five seconds for new mail or a change in the leads listed. (#332)
- The skill says to repeat `--isolated` when a reviewer's pane is launched again, and that an attempt count you recorded stays until you give another. (#363)
- Keep a Claude Code lead's address and its workers across `/clear`, and tell a resumed session how to check existing work and join afresh. (#338, #343)
- First and full setup check the hooks and local MCP server for enabled, signed-in default Claude Code and Codex accounts. (#339, #343)
- Preview hook and server removal with `routr uninstall --dry-run`. Uninstall works signed out and lists any steps left for you when a harness command is missing. (#329, #337, #361)
- Protect harness settings while registering and removing: only entries routr added are removed, a renamed server stops removal instead of being guessed at, and group-writable Unix settings you own are accepted. (#337, #340, #343)
- Give new workers `ROUTR_WORKER=1`, their name and their record id in their environment, shown in launch's `start.env`. Codex workers in a herdr pane now start with `--no-daemon`. (#325, #357)
- Stop a worker in a Herdr app tab from inheriting a `ROUTR_HOME` your lead does not have set: its routr commands use the same folders as the lead's. (#357)
- On Unix, `routr doctor` and setup count a harness as installed only when its command on PATH is an executable file: a folder or a file without execute permission is skipped. (#343)
- Stop reading a running worker as lost from inside a sandbox on macOS and Linux: `wait`, `workers` and `stop` read it as unreachable, warn that it may be running and say to run the command outside the sandbox, and `send`, `cleanup` and `launch` there refuse with what to do. This holds for workers started from this release on. (#359)
- Keep a Claude Code or Codex session working when `ROUTR_HOME` is set to a value routr cannot use and team hooks are registered: the team hook does nothing and says nothing there. (#362)
- Keep a lead in its team when git answers slowly on a busy machine. (#350)
- Stop waiting out a time limit for a command that ended before routr was handed it, seen on a busy Mac: a git read, a sign-in check or a model list is started once more, where a launch with a worktree could be refused after twenty seconds. (#355)
- Fixed a race between concurrent commands that could skip a usage refresh or leave telemetry settings busy. (#324)
- On [routr.build](https://routr.build/), try routing with sample subscriptions, search the guides and release notes, and preview how agents coordinate. (#387)
- [routr.build](https://routr.build/#install) shows the stable version and total release downloads beside the install commands. (#399)

## v0.26.1 — 2026-12-22

[Full notes](docs/releases/v0.26.1.md)

- routr reads briefs with Jev `jev-1.16.0`, TypeSafe's long-term support release, replacing `jev-1.14.0`, which routr no longer offers. It reads fewer real tasks too low, and rates some easy work one level higher. Jev's default bar for a `sure` level rises from 0.7 to 0.8. (#320)
- `split it across workers` is no longer a suggestion: when the suggestion is `worth a worker` and the brief's pieces read as independent, its reason says so, and the lead decides whether to split. (#320)

## v0.26.0 — 2026-12-22

[Full notes](docs/releases/v0.26.0.md)

- `routr dispatch` names the account your settings put first across harnesses, says why, and fills in its launch command with your model for that level. A launch on another account shows both and keeps the lead's reason; which harness suits the work stays the lead's call. (#317)
- Account use has a third value, `first`: `routr setup --yes --use claude=first` sends work there before `normal` and `fallback` accounts. (#317)
- A metered account with the same use as your subscriptions, also when you never set one, takes turns by launches, an even part unless you set `--share`, and waits while a subscription of its own harness has room. Two metered accounts with the same use now split launches evenly with no `--share` set; before, one of them needed a share. Guided setup asks for the share wherever such an account takes turns. (#317)
- In `subscriptions`, `advised` replaces `most_room` and `share_due`, `candidates` gains `first`, and a fallback account is always listed after the others with room. The dispatch, usage and board headlines name the account that comes first, and launch warns when a fallback account is used before its turn without a reason. (#317)
- Metered accounts take turns by how many launches each is behind its part, at most three, and no longer by a count over seven days: an account you just gave the same use as others no longer catches up on a week of launches, and the parts hold when launches are days apart or up to four start at once. In `share`, `behind` replaces `used_pct`, `left`, `launches` and `of`. (#318)
- When a lead changes the work level, dispatch and usage say to name the refreshed account and its model at launch, and launch no longer warns of a fallback account taken with a reason. A model or effort by work level that starts with a dash is refused by `routr setup`, and left out of saved settings with a warning. (#318)
- Guided setup names the accounts a metered one takes turns with, and offers its launch share also when its harness's subscription does not take the hardest work. (#318)
- `routr check` asks the lead to verify flagged points before it sends work back, and `check` and `record` read the UTF-16 files PowerShell writes, as `dispatch` does. (#318)
- `routr setup` says that `--force` keeps nothing from a settings file it cannot read, before offering it. The skill's guides are corrected throughout: storing a key, what `--force` keeps, waiting, recovery, cleanup and account choice. (#318)

## v0.25.4 — 2026-12-21

[Full notes](docs/releases/v0.25.4.md)

- Herdr App launches show the lead terminal and space, set the worker's parent explicitly and warn about possible placement mistakes. (#316)

## v0.25.3 — 2026-12-20

[Full notes](docs/releases/v0.25.3.md)

- Routr recognizes its skill links when two paths name the same home folder, including `/tmp` and `/private/tmp` on macOS. (#311)
- `routr stop` now says when an unreadable worker file prevented it from trying to stop the worker. (#310)
- Worker commands explain when a malformed record needs inspection and keep the worker folder intact. Cleanup rechecks folder ownership and refuses malformed pane ownership flags. (#306)
- Headless workers ignore malformed message content and reject invalid session IDs. (#305)
- Launch asks for fresh advice when choosing an account would rely on an invalid reading. (#302)
- After a binary swap, `routr update` reports malformed skill paths and tells you how to retry installation. (#300)
- A damaged telemetry send timestamp no longer lets a normal send include history from before consent. Failed sends can retry rows that share a timestamp across batches. (#299)
- Telemetry status warns when a withdrawal is pending and an earlier request may still start. (#309)
- `routr top` now shows board warnings that were previously missing from the terminal. (#298)
- Recording rejects broken subscription rankings, and damaged run history no longer implies a first-pass success or blocks sharing and assessment. (#297)
- Antigravity usage retries a malformed Gemini reading and reports it unavailable if a reported limit is still unreadable. (#293)
- OpenTelemetry stays off if the saved consent value is a list instead of a string. (#289)
- When a terminal worker’s record is unreadable, `routr stop` reports an unknown state and how to check again. (#286)
- `routr share` and opt-in telemetry preserve older `pass` verdicts and recognize more subagent model labels without sharing annotations. (#312)

## v0.25.2 — 2026-12-19

[Full notes](docs/releases/v0.25.2.md)

- A subagent's copy of a Codex worker's session, in a terminal of the Herdr app, no longer leaves the worker with no session id, and cleanup with none to read its usage by: routr leaves out sessions that Codex records as coming from another. (#277)

## v0.25.1 — 2026-12-19

[Full notes](docs/releases/v0.25.1.md)

- Open the [routing demo](https://routr.build/) from the README banner and see the same example in shared links. (#276)
- Find installation, routing and verification guides in the [routr.build guide index](https://routr.build/llms.txt). (#274)
- Try routing a task across subscriptions and find the install commands at [routr.build](https://routr.build/). (#272)
- When a run is recorded in a ledger of its own (`--ledger`), the command routr gives for handing its work to another worker names that ledger. Without it, launch refused the command once the first worker was cleaned up. (#271)
- `routr setup` refuses to save over a settings file, or a `subscriptions` in it, written as anything but `{ … }` (text, a list, a number); it could say it saved settings the file did not keep. `--force` says when it replaced `subscriptions`, and `routr doctor` and the advice name one like that. `routr telemetry on` and `off` refuse such a file too. (#275)
- The README starts with installing, the setup page is written to the person setting routr up, and the docs are corrected against what routr does. (#270)

## v0.25.0 — 2026-12-18

[Full notes](docs/releases/v0.25.0.md)

- `routr launch --harness <name>` takes the account your settings put first: one in normal use until it reaches its reserve, then a fallback one. A fallback account named with `--subscription` is refused while a normal one of that harness has any room, unless the lead gives a reason (`--account-why`), which the ledger keeps. Launch's answer names the account it used, and the advised one when that differs. (#266)
- An account with less than 0.5% to use above its reserve counts as having room (shown as 1%). It was rounded to empty, so routr offered a fallback account instead. (#266)
- `routr dispatch` and `routr usage` say when an account without room has it back, such as after a 5-hour limit, and launch does not follow advice from before then to a fallback account. It asks for a new dispatch, as it does when that harness's accounts changed in your settings since the advice. (#266)
- With extra accounts in your settings, a worker launched on a harness's own name runs on the folder your lead's environment names, in a pane and in the Herdr app too; it could start on another account than the one ranked. (#266)
- `routr wait`, `routr workers` and `routr watch` name the last tool a headless Grok Build worker used (`read`, `grep`, `search_replace` and others); before, most read `other`. (#267)

## v0.24.0 — 2026-12-17

[Full notes](docs/releases/v0.24.0.md)

- `routr send` now needs `--kind fix` or `--kind other`, and counts the fixes sent back to a piece of work. From the third, it sends nothing until the lead gives its call (`--call design`, `edge-case` or `defect`) and a short `--why`; then it goes, with no limit. `routr launch --takes-over <launch_id>` carries the count to a replacement worker, and `record`, `assess`, `board` and `top` show it. A script that calls `routr send` has to add `--kind`. (#262)
- `routr send`, `wait`, `stop`, `workers`, `launch`, `cleanup`, `setup` and `doctor --fix` name an argument they do not know by its option alone; they printed it whole, with any text given in it (`--tsk=<text>`). (#262)
- The routr skill's guides say what routr does now: how to read `send`'s count of fixes and its refusal at the checkpoint, giving `--takes-over` the earlier launch's `--ledger`, and smaller corrections in the launch, judging, headless, Herdr app, cleanup, handoff, advice, deciding, setup and settings guides. (#264)

## v0.23.3 — 2026-12-17

[Full notes](docs/releases/v0.23.3.md)

- Of the notes on your settings, the one on a harness entry that holds no settings now comes first, and says `routr setup` changes nothing until that entry is corrected (or `--force` rebuilds the file). `routr setup --force` also says when it drops a key routr does not use that was written as `null`. (#256)
- On Windows, `routr cleanup` finishes removing a worktree whose folder Windows still held when herdr or git removed it. With a Claude Code worker in a herdr pane, cleanup could stop with the worktree gone from git, and the worker, its pane and the empty folder left behind; running it again did not help. (#257)

## v0.23.2 — 2026-12-15

[Full notes](docs/releases/v0.23.2.md)

- The routr skill's guides say what routr does now. That covers correcting a settings file routr refuses (with what `routr setup --force` resets and keeps), fallback advice having no worker suggestion, routr refusing `--effort` for Antigravity, `stop` leaving a pane the lead supplied, `launch --timeout`, a pane send's size limit, and following a `next` after `--config`. Stale decision-model figures are out of the advice guide. (#252)
- The routr skill says that a run launched with `--ledger <file>` is recorded, assessed and shared with the same `--ledger`, and the routr-orchestrate skill's description is written for the agent that reads it. (#253)

## v0.23.1 — 2026-12-14

[Full notes](docs/releases/v0.23.1.md)

- `routr setup --account` refuses a new account whose own name is empty or starts with `-` or `_`, as the guided screen does: `routr setup --account claude-=<folder>` wrote an account under an empty name, read as `claude-`. One already written is read, used, pointed at another folder and removed with `--remove-account` as before. (#250)
- `routr setup --yes --force` says what the rebuild itself changed, as the guided review does: each subscription no longer in the file, each everyday model, effort, hardest work or reserve put back to the suggestion, and any other setting not kept, one `--force: ` line each (what has a line of its own in any run keeps that line), then what a flag given with it changed from the rebuild. It said the keys it renamed or removed and which harnesses it wrote, and some flags given with it went unsaid. (#249)
- A harness's entry written in the settings file as anything but an object (text, a number, a list, `null`) is left out with a note `routr doctor` shows, and every `routr setup` run but `--show` and `--force` is refused over it, with what to correct, before anything is asked or written. It was read as a subscription with nothing set; a save over text or a number stopped with an error, one over a list said it set a hardest work or reserve the file did not keep, and one over `null` wrote the entry anew or saved around it. (#248)
- A settings entry under a name that is neither a harness nor a harness's former name (a misspelt one, an account written beside its harness instead of under its `accounts`) is left out, with a note `routr doctor` shows: the advice ranked it and `routr usage` listed it, though `routr launch` and setup's flags refused the name. An account under `accounts` is read whatever the top level holds, where an entry there under its name (`claude-work`) hid it. `routr record --subscription` takes a harness or an extra account's name for a new row and refuses any other, where it wrote a ledger row under any but Grok Build's former name; a row already recorded under another name can still be revised. With no subscription configured, the ranking's note reads "no subscriptions are configured: routr setup sets them up". (#246)
- `routr setup` without `--force` no longer stops with an error over a settings file that holds an entry under a name that is no harness (a misspelt one, say): guided setup stopped before its menu, and a save stopped where the entry lacked a hardest work or reserve. Such an entry is given no settings. One under an extra account's name (`claude-work`, beside the account under `accounts`) is no longer drawn by the guided screen as a row mixing the two, and a save no longer writes a suggested hardest work or reserve into that account. `routr setup --account` over an account written as a list puts the folder in its place, where it reported a folder change the file did not keep; where `accounts` itself is written as a list or as text it is refused, where it reported an account the file did not keep or stopped with an error. (#245)
- The contract says that a command a warning or a next step names is written for the default settings file (after a run given `--config <path>`, add the flag to it), and which commands refuse `--config`; the OpenTelemetry page says that, with the export on and the trace sampled, a `routr launch` refused before it had a valid `--name` has a span with no worker name. Documentation only. (#247)

## v0.23.0 — 2026-12-14

[Full notes](docs/releases/v0.23.0.md)

- Guided `routr setup --force` starts every question from what the rebuild will write: whether a subscription is off, its account use, launch share, billing, models by work level and extra accounts, the decision model and the OpenTelemetry export. So Enter no longer turns a subscription back on or moves it to normal use, and "no entry" or "no share" removes what was kept. Its review says first what the rebuild itself changes in the file, such as a model going back to the suggestion or a subscription no longer found, then your answers; saving writes exactly that, and with neither to say it leaves the settings file and its backup alone. With no subscription that can be turned on, a run with something to review goes on to the review, which it could not reach. An entry kept as it was for its extra accounts gains no hardest work or reserve. (#237, #241)
- In any guided `routr setup`: an extra account that walks its harness's models by work level and changes nothing goes on following it; a saved effort the model no longer lists is said in the effort questions, when the harness lists efforts to choose from, where another choice was shown as if it were the saved one; an OpenTelemetry endpoint taken back with No is no longer saved, nor a decision model changed back in the menu; an everyday effort cleared and left cleared is saved cleared; a decision list repaired on save is said in the review, and its question starts from the saved list, less any entry routr cannot use, so Enter adds no provider, changes no order and keeps a list longer than its two questions; a reserve is shown as it is, not rounded to a whole percent; and leaving Kiro's model to the lead agent on a first run is saved as no model. (#237, #241)
- `routr doctor` lists a harness's models under its first signed-in extra account when the harness's own login is signed out, where they stood under the harness's own line, the login routr does not use. When such an account is removed with `routr setup`, setup reads the model list through the login that is left. (#238)
- A worker `routr launch` starts has its lead's session and its own name in its `BAGGAGE`, as `gen_ai.conversation.id` and `gen_ai.agent.name`, so a tool that reads the worker's environment can link it to the session that launched it, with OpenTelemetry export on or off. The session is set when routr knows it. Other inherited members are kept; these two replace any inherited, and a worker that launches workers names itself; when they would not fit beside the inherited ones, it passes as it was, and an inherited `BAGGAGE` outside routr's limits, not passed before either, is replaced by what routr sets alone; a warning says either. A worker put in an existing pane gets none, as before. (#239)
- `routr launch` finds the session of a Codex worker in a Herdr app tab when the worker starts just before midnight and Codex files its session under the next day; launch did not look under that day and reported it not found. (#240)
- Guided `routr setup`'s review no longer lists "account use none → normal" for an extra account whose use was left at normal, a change it showed and never saved; with no use saved for the account or its harness, a change to fallback reads "normal → fallback". An extra account's `use`, `hardest_work` or `reserve` that routr reads as its harness's (written as `null`, or a value it does not accept, such as a reserve in quotes) is asked and reviewed as its harness's, and an answer that differs is saved as the account's own: an answer for it could be reviewed and not saved, or saved and not reviewed. Left alone, the value stays in the file. Where a run leaves a harness's own `hardest_work` or `reserve` at `null` or a value routr does not accept, as a run without `--force` does, an account that leaves the setting out is asked and reviewed from what routr reads there (strong work, 0%); under a `null` one the review listed a change to the suggestion that was not saved. (#243)
- Guided `routr setup` without `--force` shows a harness's hardest work written as `null` or misspelt, or its reserve written in quotes, as routr reads it (strong work, 0%) where it shows that subscription's settings, and starts its question there: a hardest work of `null` was listed as "null work", and its question did not start on strong. An account use or launch share that is no such value is no longer listed as one. A review line that changes a harness's misspelt level or reserve in quotes says it as written (`"0.25" → 25%`, where it read "25% → 25%"). Where the file holds an extra account routr cannot use as written, guided setup adds no account for that harness, and says so where it would have offered one: an account added under that entry's name wrote the run's answers over its settings and was called an addition. Enter on the share the "another share…" reserve question shows keeps the reserve the question started from: it rounded to a whole percent, so Enter on a saved 10.4% saved 10%. (#244)

## v0.22.0 — 2026-12-13

[Full notes](docs/releases/v0.22.0.md)

- `routr wait` with no names, run from a herdr pane or a terminal of the Herdr app, covers the workers launched
  from that pane or terminal, and lists the rest in `elsewhere`. It covered every lead's workers, so one
  lead's wait used up another lead's news. Outside herdr and the app it still covers every worker. A pane or terminal
  worker launched before this change is covered from everywhere, as it was. A worker another lead launches over
  while such a wait runs leaves it, but for one moment the notes describe. (#233, #235)
- `ROUTR_HOME=<full path>` keeps routr's settings, keys, ledger, worker records and cache under that folder in place
  of your home folder, for a test or a second setup that must not touch your own. Harness sign-ins, skills and the
  binary stay shared, and workers routr starts get the same value (one put in an existing pane keeps that pane's).
  `routr uninstall` is run without it. A value that is not a full path is refused: routr says so and does not run. While an update
  runs, a second lock, `~/.cache/routr/binary.lock`, is held, since every setup shares the one binary. (#232)
- `routr doctor`, in a terminal of the Herdr app with no `hc` on PATH, says a launch starts no worker there and what to do; it said workers run headless. (#231)
- `routr assess` says how long ago the latest run started on each row (or was recorded, where a run has no launch time), for an account's model and for a project, so a large count from months ago is not read as today's habit. Projects are listed most runs first, as models are. A hand-edited ledger row whose project is a number no longer stops it, and its subagents count prints a model named like an object's own property (`constructor`) right. (#230)
- A model for each level of work: set one per account, in guided setup or with `routr setup --basic`, `--standard` and `--strong`, which can name an effort too. `routr dispatch` and `routr usage` show it beside that account as `your_choice`. `routr doctor` says when a model named there is no longer on the harness's list. (#229, #236)
- In guided setup, Esc goes back to the question asked before, past one that did not apply. `routr setup --model` refuses a second `=` instead of dropping what follows it. (#229)
- `routr dispatch` says how long a worker's first report has taken on this machine for the kind of work it read, when the ledger has enough runs of that kind, and `routr dash` shows those times by kind of work and by account. The suggestion itself does not change. (#228)

## v0.21.1 — 2026-12-11

[Full notes](docs/releases/v0.21.1.md)

- `routr doctor` and `routr setup` say what to do on a machine that has the Cursor CLI and no Grok Build: routr 0.21.0 only said `grok` was not found. The docs and the 0.21.0 notes said Cursor's CLI had become Grok Build; it is being replaced, by a command you run, and a team plan needs its admin first. `routr doctor` also lists a step for any harness in your settings, turned on, that it cannot start (not found, or installed off `PATH`), and an extra account of a harness installed off `PATH` says so. (#227)

## v0.21.0 — 2026-12-11

[Full notes](docs/releases/v0.21.0.md)

- Claude Code's usage is read again on Claude Code 2.1.345, whose `/usage` text gained a part routr's reader did not expect ("day 4 of 7"): the read failed, so `routr usage` and the advice had no reading for Claude Code, or the last statusline snapshot however old where one was there, and `board` and `top` kept showing the last reading from before, with its age. The reader now passes over a part it does not know. (#225)
- A Claude Code worker in a herdr pane now has a count of what its session used in its run's row, when `routr cleanup --worker` closes the pane and herdr still names the session routr started there. A conversation cleared in the pane, a pane routr did not open, an adopted agent, and Grok Build or Codex in a pane still have none (`no_session`). (#223)
- A headless Antigravity worker's row now holds what its conversation used (`observed.used`, `covers: "thread"`): Antigravity's own output says it when a turn finishes, routr keeps the last turn's total, and `cleanup --worker` asks nothing for it. A worker with a turn that did not finish has no count, and neither has an Antigravity worker in a pane or a tab. (#222)
- Grok Build takes an effort: `routr launch --subscription grok --effort <level>` gives it to the worker, and `routr setup --effort grok=<level>` or the guided screen saves an everyday one (a new setup starts at `medium`). routr passes it in the worker's environment, not by Grok Build's own `--effort` flag, which with a screen saves the level and the model as your defaults. Grok Build lists no levels, so routr checks none and `launch` warns: where the model does not take the level, the worker runs at the model's own effort. A model id ending in an effort is that effort: `launch` and `setup` refuse `--effort` beside one (#221)
- Grok Build's subscription is now named `grok`: pass `--subscription grok`, and `grok=…` to setup's flags and `--headroom`; `--subscription cursor` is refused. Settings written under `subscriptions.cursor` are still read, and `routr setup --yes` renames the key. Ledger rows, saved advice and open workers written under `cursor` are read as `grok`, and the ledger is not rewritten. Telemetry and OpenTelemetry export send `grok` where they sent `cursor`, and a Grok Build worker's `gen_ai.provider.name` is `x_ai` (#220)
- Grok Build is replacing Cursor's CLI, and routr now runs Grok Build, as `grok`. A new Grok Build install, which has no Cursor settings, can launch; `routr wait` follows a Grok Build worker in a Herdr tab; sign-in is checked with `grok whoami`. The older Cursor CLI is no longer supported. In OpenTelemetry export, its usage source value is now `grok usage` (#219)
- A Cursor CLI switched to Grok Build runs Grok Build's agent host, which has no `create-chat`: a Grok Build worker that routr starts in a tab or a pane starts under a session id routr gives it (`-s`). `launch` and `workers` name a tab worker's session again, and a pane worker's OpenTelemetry span names its own. `routr doctor` and `routr setup` read its new model list; an id with an effort ending that the list leaves out is still taken. `routr cleanup --worker` asks it what a worker's session used, for a worker in a tab or headless, and keeps the token counts in the run's row (#217)
- Grok Build's usage is read in the call from its own `usage --json` command, with its weekly reset time; its usage screen is no longer read, and nothing needs herdr on Windows to read usage. `routr usage grok` is now the standard view narrowed to Grok Build: it has no `reading` field, a failed read is `ok: true` with a `usage` entry in `unavailable`, and it is refused when Grok Build is not in your settings. `routr board` and `routr top` show a reading no read has replaced for a day as unknown room with its age, for every harness, where a reading read in the call was shown at any age (#218)
- The guarantees and the contract no longer say without condition that asking Codex what a session used writes nothing to it: that was measured on threads with full permissions, which routr asks for whenever it starts a Codex worker, and a thread that ran in a sandbox got one line from Codex under most configs tried. They also say why a Codex count adds no subagent thread (#216)

## v0.20.0 — 2026-12-09

[Full notes](docs/releases/v0.20.0.md)

- A launch that hands a worker its task, or leaves it ready, writes the run's ledger row, with its advice and the worker chosen, whether or not the lead records it. When the worker is cleaned up, routr adds what it saw: the later messages it delivered, the turn ends it saw, and how and when the run ended. (#213)
- `routr record --launch <launch_id>` judges that row and needs only `--verdict` and `--check`: the advice, account, model and effort are the launch's. When you give no `--attempts` or `--seconds`, routr fills in the rounds it counted and the seconds since the launch, for a row its launch wrote. A launch with no row (one made before this version and not yet recorded, or one whose row could not be written) is recorded with the full form as before. (#213)
- For a launch that has a row, `routr record` refuses a `--subscription`, `--model`, `--effort` or `--project` that contradicts a value the row holds, where 0.19.0 recorded them as passed. `record` also refuses a `--level` that is not a level, and a flag that takes a value left as the last word. (#213)
- `routr assess`, `board`, `top` and `dash` count rates over judged runs and say how many launches with a task still await judgement. (#213)
- `routr launch --ledger <file>` writes a run's row to another ledger, for a trial or a test, and that worker's later commands follow it. `routr record --launch` for it takes the same `--ledger`, and refuses to write that launch's judgement anywhere else while its worker's run folder says where the row is. (#213)
- The launch share and `routr board` read launches from the ledger. The separate 7-day launch history is no longer written or read, so the share starts counting again on upgrade and `routr board` shows no unjudged launch made before it. A run recorded before the upgrade keeps its judgement on the board, without the worker's name, where it ran and its launch time. (#213)
- Telemetry and `routr share` take only the latest judgement of a run a launch opened, and `routr share` writes no file for a ledger with launch rows and no judged run with advice. OpenTelemetry export's warning codes gain `run_unjudged` and `attempts_unknown` and lose `launch_history_unreadable`, and a record span carries the rounds and seconds routr filled in. (#213)
- A first `routr record` of a run without `--launch` writes a row of its own and leaves the launch's row awaiting judgement: keep the `--launch` that launch's template gives. A launch given no `--effort` has none in its row unless its model id carries one, where 0.19.0's `record --effort default` could write the configured default. (#213)
- For scripts: `launch` answers with `run_id`, and `record`, `board` and `dash --json` with `unjudged`; `record`'s revision template after `--launch` is the short form, and `advice_unchecked` is warned only when no row was found by `--launch` and no task file was given; with an unreadable ledger, `board`'s launch counts are null and `assess` says its counts are unknown. (#213)
- `routr cleanup --worker` says when the run it finishes has a task and no verdict yet, with the record step; it does not refuse. (#213)
- A run's row holds what its worker's harness says the session used: `routr cleanup --worker` asks Claude Code or Codex itself and keeps the token counts by kind, or the reason there are none, in `observed.used`. It asks for a worker in a tab or headless whose run's row is still open, and can add a few seconds to cleanup; `ROUTR_NO_USED_READ=1` turns it off. A worker in a herdr pane has no count. (#214)
- With `CLAUDE_CONFIG_DIR` set, a usage reading of the Claude Code account in that folder removes its own empty folder from that folder's `projects`, where it looked in `~/.claude/projects`. (#214)

## v0.19.0 — 2026-12-04

[Full notes](docs/releases/v0.19.0.md)

- In herdr, a worker in a pane is followed by its name like every other worker: `routr wait`, `routr send`, `routr workers`, `routr stop` and `routr cleanup --worker` now work for it, through herdr's own reading of the agent. Until now they could not find it by its name, and a lead waited and sent with herdr's commands instead. A turn started with herdr directly, or typed into the pane, is reported by `routr wait` too, once routr has seen the agent idle. (#211)
- A pane launch that wrote its worker's record gives `routr cleanup --worker <name>` as its cleanup step, which leaves open a pane of yours that you named with `--pane` and says how to close it, unless that pane is in the workspace of a worktree it removes. A pane launch refuses a `--name` a worker still holds, as launches outside herdr do. `routr cleanup --cwd <repo> --worktree <branch>` and `routr cleanup --pane <pane>` still work. (#211)
- `dispatch`, `launch`, `wait`, `workers` and `doctor` say where the lead runs (`where`): in a herdr pane, in a tab of the Herdr app, or neither, so a lead does not have to be told. (#211)
- `routr wait --timeout` and `routr launch --timeout` take a whole number with its unit (`110s`, `50m`, `2h`, `250ms`) and refuse a number without one, saying how to write it. Until now a bare number was milliseconds, and a lead that passed seconds asked for a wait of that many milliseconds. Add the unit to any timeout you pass, except `routr wait --timeout 0`: `--timeout 590000` becomes `--timeout 590s`. `routr wait --timeout 0` is unchanged: it looks once and returns. (#209, #210)

## v0.18.4 — 2026-11-30

[Full notes](docs/releases/v0.18.4.md)

- `routr setup` fills in only the setting a subscription lacks. A subscription with a reserve but no hardest work had its reserve reset to the suggestion too. (#207)
- The skill's setup guide is two short files: `references/setup.md` walks through setting routr up, and the new `references/settings.md` says how to change or explain one setting. Both hold only what an agent acts on; the full text is `docs/setup.md`. (#207)
- The full setup reference (`docs/setup.md`) and the guided screen's last line agree with the new settings reference: stopping a launch split turns every weight off, and nearly every setting has a flag. (#208)

## v0.18.3 — 2026-11-30

[Full notes](docs/releases/v0.18.3.md)

- The skill's harness guide holds only what an agent acts on, a few lines for each harness: 87 lines where it had 642, read as "For every harness" before the first launch and a harness's entry before each launch on it. What routr relies on in each harness, and how each fact was observed, is now `docs/harnesses.md` for people who change routr. (#204)
- A subagent's model is the agent's choice: the guides and `routr subagent` no longer say "never stronger than yourself". They describe the pattern routr is for, a smaller model in a narrow lane, and leave the choice to the agent. (#205)
- The orchestrator and worker guides drop the dates, counts, incidents and "not measured" notes they gave as reasons, and say what to do. The records are in `docs/evidence.md` and `docs/harnesses.md`. The setup guide still gives each decision model's test figures, and the headless guide still says where a harness's behaviour is unknown. (#205)
- The guides and routr's advice no longer tell an agent that handing work to subagents doubles usage or that doing it itself costs half: that was one audit from September, and `docs/evidence.md` now gives its figures as they were recorded. (#203)
- A lead may use its own harness's subagents inside a piece of work it keeps: the guides no longer forbid it, and say to size each one first. `routr subagent` says so in its `next`, and its `worker.why` now gives a subagent's reasons. (#202)
- The orchestrator guides gain rules from daily use: stop at the second review round that finds the same kind of problem, one send-back per review, how a fix brief states its cause and the finding it closes, scope as a rule, and the `ROUTR:` line at every launch. (#202)

## v0.18.2 — 2026-11-29

[Full notes](docs/releases/v0.18.2.md)

- Codex signed in with an API key (`codex login --with-api-key`) is no longer left out as not signed in. (#198)
- A Codex signed in with an API key is ranked as `metered`, from its own sign-in status. routr no longer reports a failed usage read for it when Codex answers that a key has no rate limits, and does not rank windows kept from a ChatGPT sign-in its folder had before, in advice or on the board. A usage read that fails for a key sign-in, Claude Code's or Codex's, is now reported under the usage source that failed, not the sign-in check. (#199)
- The routr skill keeps the orchestrator's loop in `SKILL.md`, with short reference files that each step names in place of one long guide, so a lead still has the loop after Claude Code compacts a long session (it puts back only a skill's `SKILL.md`; other harnesses were not checked) and reads each step's detail when it reaches it. The guides' rules are unchanged. (#200)

## v0.18.1 — 2026-11-21

[Full notes](docs/releases/v0.18.1.md)

- A headless Codex worker that starts a subagent no longer has its turn ended, or its report taken, by that subagent. (#195)

## v0.18.0 — 2026-11-20

[Full notes](docs/releases/v0.18.0.md)

- Choose OpenAI's GPT-6 Luna as a decision model, metered on your OpenAI account: `routr setup --decision openai`, and `routr key set openai` saves its key. A question it refuses moves on to your next decision model. (#187)

## v0.17.0 — 2026-11-20

[Full notes](docs/releases/v0.17.0.md)

- Every pane and terminal worker's `invoke_agent` span names that worker's own session as `gen_ai.conversation.id`, or says why it cannot in `routr.conversation.missing`; `routr workers` and a terminal launch show it as `session`. Claude Code and Cursor are given their id as they start; Codex and Antigravity terminal workers are found by their first message; Kiro has none. (#191)

## v0.16.0 — 2026-11-19

[Full notes](docs/releases/v0.16.0.md)

- OpenTelemetry export: `dispatch`, `subagent`, `launch` and `send` spans carry the lead's session as `gen_ai.conversation.id`, replacing `routr.lead.session_id`; a pane or terminal worker's task, and a message a terminal worker takes, get an `invoke_agent` span with the worker's repository, branch and (in a pane) conversation. (#189)
- routr sees a harness you have just signed in to the next time it asks, instead of leaving it out as "not signed in" for up to 10 minutes. (#188)

## v0.15.0 — 2026-11-12

[Full notes](docs/releases/v0.15.0.md)

- routr can run more than one Claude Code or Codex account: add each extra one in `routr setup`, or with `routr setup --account <harness>-<name>=<folder>`, and it is checked, read, ranked and launched as its own subscription, with its harness's settings or its own. (#180)
- `routr setup` adds another Claude Code or Codex account from its Subscriptions list without leaving setup: it suggests the folder, offers to run the harness's own sign-in and to open Claude Code once for its first-run screens. An account that is not signed in can be signed in from the list, and any account removed again (`--remove-account` by flag). (#183)
- `routr launch` takes `--subscription <name>`, the name `dispatch` ranks and `record` takes, in place of `--kind`. (#180)
- `routr record --cause-detail <tag>` names what kind of extra work a run took in your own words; `routr assess` counts the tags by project, and `record` points out a tag that comes back in the same project within 7 days (`cause_repeat_days`). Tags stay on your machine. (#182)
- Launch's record template now asks for `--cause`, a revision's template keeps the run's causes, and `routr assess` counts runs recorded with no cause as "not recorded" rather than `unknown`. (#182)
- The worker guide adds a `REUSED:` line to the report and a last self-check before reporting; the orchestrator guide asks briefs to name the existing code to call, not copy, and to check claims about the code before launch. (#182)
- Fixes to adding an account in `routr setup`: a sign-in ended with Ctrl+C is still reported when setup ends, Ctrl+C in `ACCESSIBLE=1` stops setup with its usual summary, "Sign in now" on a listed account offers Claude Code's first-run opening too, and an account whose harness was uninstalled can still be removed. (#184)

## v0.14.1 — 2026-11-11

[Full notes](docs/releases/v0.14.1.md)

- `routr wait` returns a terminal worker at a question as `needs_input`, with steps to read and answer it: one hc reports blocked, or one that has reported no status for 20 seconds, as at Claude Code's folder question. (#179)
- `routr wait` no longer headlines a turn that failed, was stopped or did not finish as "finished a turn". (#179)
- `routr top --help` and `routr dash --help` say a folder outside a repository is its own project, and `routr send --help` says the message file is owner-only on macOS and Linux. (#179)

## v0.14.0 — 2026-11-11

[Full notes](docs/releases/v0.14.0.md)

- With OpenTelemetry export on, `routr record --launch <launch_id>` links the run to its launch again: a launch from the command line now carries one id in its answer, its trace and its worker's record. (#174)
- A background refresh of Cursor's or Kiro's usage now reads the subscriptions of the `--config` its caller was given, not the default config. (#171)
- `routr board` no longer repeats a note such as "a fresh reading is being taken in the background" long after it was true: it says so only when that call started one. (#171)
- After upgrading, Cursor and Kiro read "no reading yet" until their first background refresh lands: readings kept by earlier versions are not carried over. (#171)
- `routr wait`, `routr send` and `routr stop` now follow terminal workers in the Herdr app, while their finished reports remain in their tabs to read with `hc`. (#173)
- `routr watch` in a herdr pane no longer sends the Herdr app's status codes or a terminal title when that pane's session was started from an app terminal. (#165)
- `routr cleanup --worker` keeps a worker launched again under the same name while it waited, and says its record changed, instead of finishing the new worker. (#170)
- `routr constructor`, `routr toString` and other names every JavaScript object has are now unknown commands: they print the usage and exit 2, as any unknown word does, instead of exiting 0 with no output (or, with `--help`, printing help for no command). (#175)
- A command line routr refuses as unknown usage, such as `routr --config <path> launch`, no longer records an OpenTelemetry span for a command that never ran. (#175)
- `routr top` and `routr dash` outside a git repository show the folder's project, named as launch and record name it, instead of every project. (#177)
- The `routr dash` page counts "done first time" out of every recorded run, as `routr assess` and `routr board` do; a run with no attempts recorded is no longer left out. (#177)
- `routr wait` on a terminal worker that has not started its task yet (idle at turn 0, as right after a startup question is answered) keeps waiting to its timeout and says so, instead of reporting nothing running. (#177)
- `routr usage --help` says Cursor's usage read needs herdr on Windows only. (#177)

## v0.13.2 — 2026-11-06

[Full notes](docs/releases/v0.13.2.md)

- The orchestrator guide asks a brief to state what the result must satisfy (what must stay unchanged, the limits each part must keep, what it must not touch), and says a brief can pass both brief facts and still miss it. (#163)

## v0.13.1 — 2026-11-05

[Full notes](docs/releases/v0.13.1.md)

- `routr dash` writes one HTML page of this machine's ledger, what you asked, what you chose and how it turned out, and opens it in your browser. It replaces a symlink at that path instead of the file the link points at, and `--out` will not overwrite a file that is not a dash page. A ledger value that is not a level, a string, a boolean or a number is left out of the page, and out of `routr board` and `routr top`, and `routr record` no longer stores one from an advice file. The choice is stored as it was recorded. (#161)

## v0.13.0 — 2026-11-05

[Full notes](docs/releases/v0.13.0.md)

- `routr top` shows `routr board` for a person, kept current in a terminal: each account's room, each launch's decision and outcome for this project, and 7-day counts; `u` reads usage now. In the Herdr app, split a pane and run it beside the lead. (#159)
- `routr board [--cwd <folder>]` answers what only routr knows for a project: each account's room (from kept usage readings, no harness called), each launch's decision joined to its recorded outcome, and 7-day counts. Every live usage read now keeps its result for it. (#157)
- `routr workers` asks `hc` where a worker in the Herdr app is: in its tab, finished, gone, or unknown, and gives `cleanup --worker` for a finished or gone one; the guide says never to remove such a worker's worktree by hand. `cleanup --worker` now keeps everything when `hc` refuses for any reason other than "no such terminal". (#156)
- Each launch gets a `launch_id`, kept in routr's launch history with its decision, and `record --launch` (in launch's record template) labels the row with the launch's project, so work recorded from a scratch folder lands under its repository. (#155)

## v0.12.0 — 2026-11-04

[Full notes](docs/releases/v0.12.0.md)

- Codex and Kiro workers in the Herdr app and in herdr panes start trusting their own folder for that run only, saving nothing, so they no longer stop at a folder-trust question. In the app, a worker that has reported nothing after 20 seconds comes back `needs_input` then, not after the full `--timeout`. (#153)
- In the Herdr app, `routr cleanup --cwd`, `--worktree` and `--path` refuse while a terminal is in the worktree, and name `cleanup --worker` for a worker's; cleanup also removes the empty folder a repository's last worktree leaves in routr's worktrees folder. (#152)
- In the Herdr app each worker now runs its real harness in a tab of its own, and the lead follows it with `hc`; `routr cleanup --worker` ends its terminal. Kiro runs on its V3 engine there, with `--trust-all-tools`; in a herdr pane it stays on V2, now named with `--v2`. (#151)
- On macOS and Linux, Cursor's usage no longer needs herdr: routr reads it in a terminal of its own. (#149)
- Setup, doctor and the guides treat the Herdr app as a way to see workers, and doctor no longer tells an app user to install the older herdr's skill. (#148)

## v0.11.0 — 2026-11-03

[Full notes](docs/releases/v0.11.0.md)

- Workers are visible in the Herdr app: each gets a tab named for it, showing its progress, and appears in the Agents list. `routr watch` follows a headless worker in any terminal. (#146)
- The app's pop-ups say a worker's own name, with its id only when that name is taken. (#147)

## v0.10.0 — 2026-11-03

[Full notes](docs/releases/v0.10.0.md)

- Metered accounts with no `use` set now get everyday work; keep one for fallback with `routr setup --use <name>=fallback`. Removed `metered_rank`, `--metered` and `assumed_headroom`; setup refuses old flags and clears old settings when saving. Unreadable usage stays unknown, and reported budgets count as usage windows (#144).
- Respect Codex member limits and keep metered accounts with limits in your launch ratio while they have room (#143).
- Skip Claude usage reads shadowed by a user command that would spend (#143).
- `routr wait --timeout` no longer refuses a wait over 10 minutes, so a watcher in the background can wait as long as the work (#142).

## v0.9.6 — 2026-11-02

[Full notes](docs/releases/v0.9.6.md)

- The orchestrator guide gives a rule of thumb for when work goes back to the same worker and when it goes to a fresh one (#139).
- Windows cmd launches recognize a `user@host C:\path>` prompt instead of timing out before agent start (#138).
- `launch --subagent-model` and `--subagent-effort` offer opt-in fallbacks for unnamed subagent choices on Claude Code and Codex; both explicit spawn settings won in one measurement per supported harness, and unsupported harnesses refuse them (#138).

## v0.9.5 — 2026-11-02

[Full notes](docs/releases/v0.9.5.md)

- The worker guide says how to set a subagent's model and effort on each harness, as measured, and `record --subagent`
  takes an optional effort, kept in the local ledger only (#136).

## v0.9.4 — 2026-10-27

[Full notes](docs/releases/v0.9.4.md)

- routr reads briefs with Jev `jev-1.14.0`, replacing `jev-1.13.0`, which is no longer offered. A maintainer
  decision on mixed gate results: slightly lower on labelled levels, within the gate's run-to-run noise; on verified
  outcomes it over-rated less and read fewer tasks as strong (#134).

## v0.9.3 — 2026-10-27

[Full notes](docs/releases/v0.9.3.md)

- A `share` setting splits work between metered accounts by a ratio you choose: with `claude` 3 and `codex` 1, the
  advice names the account below its target (`share_due`) from routr's own launches in the last 7 days, and the lead
  takes it among suitable options. Set it with `routr setup --share <subscription>=<1-99>` (#131), or in guided
  `routr setup` as Launch share when two or more metered accounts are in normal use (#132).
- Guided `routr setup` no longer stops answering keys after the decision model's key question, whether you typed a key
  or pressed Enter to skip it, with arrow keys or numbered answers (#132).

## v0.9.2 — 2026-10-27

[Full notes](docs/releases/v0.9.2.md)

- A config file holding JSON `null`, a list or any value that is not an object no longer crashes the advice commands,
  `usage` or `doctor`: it is read as unreadable, and routr answers on the defaults (#125).
- `launch --worktree --copy` in a herdr pane no longer overwrites a file the commit has or copies through a link, as a
  headless launch already refused (#125).
- An update whose new binary hangs no longer blocks every later update as "another routr update is running" (#125).
- The OpenTelemetry sender no longer busy-loops for up to a minute when you set export up again while it is sending (#125).
- `routr setup`, `routr telemetry on|off` and `routr uninstall` write config.json and Claude's settings.json whole,
  keeping their permissions and any link to them, so another command never reads them half written (#125).
- `routr usage --level` with an unknown level lists only the real levels (#125).
- `routr cleanup --worktree <branch>` no longer answers "nothing to remove" when the worker left its worktree detached
  from the branch: it keeps the worktree and gives the `--path` command that removes it once checked. `cleanup --worker` no longer calls
  its own detached worktree someone else's (#127).
- A usage-based Claude Enterprise seat, whose `/usage` shows no usage windows, is now ranked as `metered` instead of
  `unknown` on an assumed headroom; an Enterprise seat that shows windows is still ranked on them (#128).
- An Antigravity worker launched in herdr with `--worktree` is started in its worktree, not the main checkout, where
  it could have written (#129).

## v0.9.1 — 2026-10-26

[Full notes](docs/releases/v0.9.1.md)

- A headless worker whose saved state or record cannot be read just now is shown as `unreadable` and handled as
  unknown: a new holder never starts over it (one could write over the worker's session), `cleanup` keeps it, `send`
  and `stop` refuse unless the worker's process answers (`send` only when just its state is unreadable), `wait` keeps
  waiting, and each says what to do if the file stays unreadable. (#123)

## v0.9.0 — 2026-10-26

[Full notes](docs/releases/v0.9.0.md)

- On Windows, a headless worker's saved state is now far less likely to be missing for a moment while another routr
  command reads it, which could make `routr workers` show a finished worker as starting, or `routr send` refuse it as
  having no session. (#121)
- On Windows, launch no longer waits out its 30 s and stops when PowerShell's prompt is wider than the worker's pane
  (a long worktree path in a half-width pane): the shell wait reads a wrapped prompt's whole line from herdr. (#120)
- routr's shared file lock holds when a process pauses or crashes (on file systems with hard links), a background
  usage refresh that resumes late no longer overwrites a newer reading, concurrent sends to a headless worker keep
  each turn's trace context, and a clock change no longer distorts span durations. (#119)
- Setup, help and the guides describe what OpenTelemetry export sends (traces, logs and the headroom gauge, with
  repository names, relative paths and ids) and what commands do with export on. (#118)
- OpenTelemetry export now includes structured warning, input, usage-failure and worker-state logs, plus subscription headroom per usage window. (#117)
- OpenTelemetry export now includes each headless worker turn, with turn context passed through each harness’s process or request channel; workers launched with export off can begin tracing after opt-in, preserving inherited sampling. (#116)
- OpenTelemetry export now traces orchestration and decisions, joins workers to their launches and lead sessions, and publishes every sent field. (#115)
- You can configure OpenTelemetry export to your own endpoint, with secret headers, delivery status and a detached sender that retries queued batches. (#114)
- Workers in a `--worktree` launch's pane now get the OpenTelemetry trace context too, and no pane launch opens picks
  up a stale one from the herdr server: each carrier routr does not pass is set empty there. (#113)
- With export off, workers now get the OpenTelemetry trace context (`TRACEPARENT`, `TRACESTATE`, `BAGGAGE`) routr was started with,
  unchanged: headless workers on every turn, and workers in a pane launch splits. An existing pane gets none, and
  launch says so; output shows only `<forwarded>`, never a value. With export on and a sampled trace, routr’s own
  launch or turn span replaces `TRACEPARENT`. (#112)
- Launch and Cursor's usage read no longer fail when herdr briefly cannot report a new pane's processes while its shell starts; they keep waiting, up to the command's timeout. (#111)
- On Windows, a folder whose name has a curly quote (`Chris’s`) now reaches a PowerShell pane exactly, for launch and
  Cursor's usage read. A cmd pane gets no folder path that holds `%` or `!` (cmd expands them even inside quotes);
  routr says so and types nothing. (#109)
- Workers and usage reads no longer inherit the lead agent's session from Codex, Cursor, Antigravity or Kiro (before,
  only Claude Code's and Codex's thread id were removed), including Cursor's sudo-prompt secret, and reads in routr's
  private herdr session get the same filter. (#110)

## v0.8.3 — 2026-10-24

[Full notes](docs/releases/v0.8.3.md)

- The orchestrator guide says to brief a fix by the rule it must keep everywhere, not the symptom seen, and to size
  each review round to what it found: decisions to the user, behaviour changes back to the builder, trivial fixes
  checked by the lead. (#107)

## v0.8.2 — 2026-10-23

[Full notes](docs/releases/v0.8.2.md)

- `routr uninstall` removes nothing while a headless worker is still there, and `--purge` nothing while a worktree a
  headless launch made is: `--purge` used to delete those worktrees with their uncommitted work, unchecked, and a
  worker's run folder and reports were left behind. It now also removes routr's own state folder. (#104)
- `routr doctor`, `--help` and every guide say what 0.8 does: workers run in herdr panes or headless outside herdr,
  herdr is needed only for pane workers and Cursor's usage, and an orchestrator never runs `routr subagent`. (#103)

## v0.8.1 — 2026-10-23

[Full notes](docs/releases/v0.8.1.md)

- After an update, `routr usage` starts a fresh reading of Cursor and Kiro at once when the last try got no reading: a
  failed try by an older routr (Cursor under herdr 0.9.5 with 0.7.0) held the next one back for up to 4 hours, so
  Cursor stayed `unknown` with assumed headroom until `routr usage cursor` was run by hand. (#101)

## v0.8.0 — 2026-10-22

[Full notes](docs/releases/v0.8.0.md)

- Outside herdr, `routr launch --kind cursor` starts a headless Cursor worker, one process a turn on your sign-in: a
  correction sent mid-turn waits and runs as its next turn on the same session, and Cursor's own worker-server, which
  outlives each turn, does not block the next turn or `cleanup --worker`, which leaves it running and says so (run
  end to end once, on macOS). (#99)
- Outside herdr, `routr launch --kind kiro` starts a headless Kiro worker through its ACP mode, on your sign-in: a
  correction sent mid-turn waits and runs as its next turn, and a follow-up loads its session (its protocol measured;
  not yet run end to end with a real Kiro). (#96)
- A usage reader that stopped working is said: when a subscription's last reading is over a day old and its last
  try failed, `routr dispatch`, `routr usage` and `routr doctor` say so, instead of quietly ranking on the assumed
  headroom. (#98)
- With herdr 0.9.5, `routr usage cursor` reads Cursor's usage again (it reported `read_failed`, so routing assumed half
  its headroom), and `routr launch --kind cursor` in a pane starts Cursor again: herdr now answers nothing when it types
  into a pane, and routr took that for no answer. (#97)
- Outside herdr, `routr launch --kind agy` starts a headless Antigravity worker in its stream-json mode, on your
  sign-in: `routr send` queues a correction as its next turn, or continues its conversation with a follow-up. (#95)
- Outside herdr, `routr launch --kind codex` starts a headless Codex worker through its app-server, on your sign-in:
  `routr send` steers a correction into its running turn, or resumes its thread with a follow-up. (#94)
- Outside herdr, `routr launch --worktree` gives a headless worker its own git worktree, as in herdr, and `routr cleanup
  --worker` removes it with the same checks; `routr cleanup` run outside herdr lists and removes worktrees through git.
  (#93)
- Outside herdr, `routr launch --kind claude` starts a headless Claude Code worker on your sign-in, and `routr wait`,
  `routr send` (a correction mid-turn, or a follow-up that resumes its session), `routr workers` and `routr stop`
  follow it; `routr cleanup --worker` removes it. (#92)
- The routr binary no longer loads a `.env` or `bunfig.toml` from the folder you run it in. In a project whose `.env`
  set `ANTHROPIC_API_KEY`, routr's own Claude Code reads (sign-in status, usage) used that key instead of your
  subscription, so Claude Code could read as billed per token; a decision-model key or `ROUTR_*` variable in that
  `.env` was used too. Workers that `routr launch` starts were not affected. (#91)

## v0.7.0 — 2026-10-19

[Full notes](docs/releases/v0.7.0.md)

- `routr launch` takes advice from `routr dispatch` only: `routr subagent` advice ranks no accounts, so a launch on it
  would skip your reserves and level limits. (#88)
- Name backup decision models: routr asks them in order before using the fallback level, and a backup’s answer is
  ordinary advice that says which models could not answer and why. (#87)
- Every command a lead reads now shares ok, headline, unavailable, warnings and next; output paths are consistent,
  required inputs are checked, and launch’s --trust is removed. Startup steps follow the guide's trust rule; record
  steps match the outcome and include a template with absolute file paths to revise that run. Relative output files
  work on Windows. (#86)
- Each reading says in `unavailable` what routr could not read, and why: the decision model it tried and what to do
  about it, or a usage source it could not read now. When the decision model could not answer, the headline says so
  first; launch on fallback advice says so too. Usage failures no longer copy a harness's own text. (#85)
- `routr launch` refuses a task without advice on that exact task, reviews included; a dry run warns and still
  plans. Your reserves and level limits are applied in `dispatch`, so a launch can no longer skip them. (#84)
- `dispatch` and `subagent` read the exact brief with `--task-file`, also as PowerShell saves it (UTF-16 or with a
  byte-order mark); a brief made only of flags routr does not take gets no reading. (#84)
- Each result says what comes next in `next`: commands that run unchanged in bash, PowerShell and cmd, or
  instructions for the lead. Launch's `cleanup` and `needs_input.then`, and cleanup's `then` and `refused.then`,
  moved there; `check` and `skill install` return it as a list. (#84)
- Launch hands back this worker's `record` template, and `record --task-file` refuses advice given on another task.
  (#84)
- A decision model's reply can no longer put its text in routr's output or your ledger. Failures are now a fixed
  set of messages, each saying what to do, and answers are checked against what each question allows. (#82)
- `check` with a missing brief or report says which file, and Ollama's version and build are shown only in their
  expected form. (#82)
- [docs/guarantees.md](docs/guarantees.md) lists what routr reads, writes, starts and removes on your machine, and
  the limits that remain. (#81)

## v0.6.1 — 2026-10-15

[Full notes](docs/releases/v0.6.1.md)

- An orchestrator hands out research and reviews to pane workers, not to its own subagents.
- `routr subagent` says who it is for: a routr worker, or an agent outside herdr.

## v0.6.0 — 2026-10-11

[Full notes](docs/releases/v0.6.0.md)

- Choose your decision model: TypeSafe's Jev, Cloudflare's Clef, or Clef Flash running locally on Ollama.
- `routr key set cloudflare` saves a Cloudflare token and account ID beside your TypeSafe key.
- Workers that ask a question are noticed.
- `routr launch` delivers tasks more reliably, and when one never arrives it names the command that sends it again.
- Antigravity's consent screen is reported instead of being read as idle.

## v0.5.4 — 2026-10-08

[Full notes](docs/releases/v0.5.4.md)

- Codex workers get their task when one of your Codex hooks is new or changed: launch skips Codex's hook review, so
  a worker runs your enabled hooks, a repository's included.
- Codex's folder question comes with how to stop it.

## v0.5.3 — 2026-10-07

[Full notes](docs/releases/v0.5.3.md)

- routr knows when Claude is billed per token.
- Switching how Claude is signed in shows up right away.
- Claude Team seats are no longer treated as unknown.

## v0.5.2 — 2026-10-07

[Full notes](docs/releases/v0.5.2.md)

- Updates succeed on slow connections, and downloads go straight to disk.

## v0.5.1 — 2026-10-07

[Full notes](docs/releases/v0.5.1.md)

- Workers are finished with `routr cleanup`, which keeps committed and uncommitted work.
- `routr launch --base <ref>` starts a worker's branch at another branch, tag or commit.
- Both skills and the orchestrator guide say the same thing about starting and finishing workers.

## v0.5.0 — 2026-10-07

[Full notes](docs/releases/v0.5.0.md)

Includes v0.5.0-beta.1 to beta.3.

- Claude Code's usage is read from Claude itself (`claude -p /usage`); setup no longer installs a statusline.
- Start an orchestration with `/routr-orchestrate <your plan>` (Codex: `$routr-orchestrate`).
- npm-installed harnesses work on Windows.
- Antigravity gets routr's skills.
- After a worker's startup question, running launch's `then` hands it its task once herdr reads it ready, and a busy
  worker is never given a second one.
- `routr doctor` makes no network call; updates cannot step backwards; timed-out reads always end.
- Skill installs and uninstall touch only routr's own files.

## v0.4.2 — 2026-10-05

[Full notes](docs/releases/v0.4.2.md)

- No more flashing windows on Windows.
- A beta update channel.
- Updates download the exact version they checked and ignore malformed release tags.
- A usage, sign-in or model-list read from inside a herdr pane no longer passes on the pane's variables.

## v0.4.1 — 2026-10-01

[Full notes](docs/releases/v0.4.1.md)

- The lead chooses model and effort for a verified, high-quality result, then compares capacity among suitable options.
- `routr usage --level basic|standard|strong` refreshes eligible accounts when the lead changes the advised level.
- Recording separates the work's difficulty from the model chosen.
- An invalid `--level` is rejected before any named usage refresh.

## v0.4.0 — 2026-09-30

[Full notes](docs/releases/v0.4.0.md)

- Account use: funded enterprise or other usage-based accounts can be considered for everyday work. Run
  `routr setup` after upgrading to review it.
- `routr record` takes outcome causes, and `--run-id` revises one run.

Releases before v0.4.0 are on [GitHub](https://github.com/sirkirby/routr/releases).
