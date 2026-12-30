@@ start
# Quickstart

Give a coding agent a task, follow its workers, then ask it to show you the result. You can do all three in an ordinary terminal.

## 1. Install routr

Start with at least one supported CLI installed and signed in. Use the [install guide](#docs/install) for macOS, Linux or Windows. If you already have routr, check your setup.

```sh
routr doctor
```

For this walkthrough, use Claude Code or Codex as your lead. You can use other harnesses for orchestration, but these two can also lead a local team.

## 2. Choose your settings

```sh
routr setup
```

The interactive installer opens this for you. Choose a decision model, your subscriptions and the quota you want to keep for yourself. The default, TypeSafe’s Jev, needs a TypeSafe key. You can run Clef Flash locally with Ollama. See [decision models](#docs/setup/2-decision-models).

> First and full setup can add user hooks and a routr MCP server for enabled, signed-in default Claude Code and Codex accounts. Review the proposed changes before saving. **Skip teams this time** defers registration. A key you enter is saved immediately, even if you cancel later.

## 3. Give the lead a plan

Open a fresh session in a Git project. In Codex, review the four routr hooks in `/hooks`, decide whether to trust them and start fresh after setup. Start with a task you can check. For example, in a project with an export job, ask in plain language.

```
Use routr to investigate the nightly export timeout. Have one worker trace the failure and another check test coverage. Report the evidence before changing anything.
```

You can also put your plan after `/routr-orchestrate` or, in Codex, `$routr-orchestrate`. Real workers use the subscriptions you selected.

## 4. Follow the work

In a second terminal, in the same project, run the following command.

```sh
routr top
```

Watch which accounts get work. Your lead can answer questions from [team workers](#docs/teams), verify the findings and record what happened. Ask for the failing case and the checks that reproduced it.

@@ install
# Install & upgrade

routr ships as one standalone binary with two agent skills. It uses the coding CLIs you already have installed and signed in. You don’t need Node or Bun.

## Before you install

The installer downloads the latest stable release, checks its checksum, installs the binary and skills, and opens guided setup in an interactive terminal. First and full setup can register user hooks and a routr MCP server for eligible Claude Code and Codex accounts.

Choose **Skip teams this time** to defer registration. To postpone all setup, set `ROUTR_NO_SETUP=1` in the installer’s environment. A key you enter during setup is saved immediately.

## macOS and Linux

```sh
curl -fsSL https://raw.githubusercontent.com/sirkirby/routr/main/install.sh | sh
```

## Windows PowerShell

```powershell
irm https://raw.githubusercontent.com/sirkirby/routr/main/install.ps1 | iex
```

## Check the installation

Add `~/.local/bin` to PATH if prompted and open a new terminal. On Windows use `%USERPROFILE%\.local\bin`.

```sh
routr --version
routr doctor
```

If setup didn’t open, run `routr setup`. For Codex, review the four commands in `/hooks` and decide whether to trust them. Start new sessions after setup. [Try your first task](#docs/start/3-give-the-lead-a-plan).

## Upgrade to 1.0

Once the stable release is available, update the binary and skills.

```sh
routr update
```

Your settings carry over. The updater does not register teams. To join, run `routr setup`, choose **Local teams**, review and save. Check the skipped items and start fresh sessions. An agent with an older guide loaded needs to reread it or restart.

See [the full upgrade notes](#docs/release) for compatibility, defaults and what was verified.

## Remove routr

While the default accounts are still signed in, turn off team participation for each registered harness. Check the result before uninstalling.

```sh
routr team disable
```

```sh
routr uninstall --dry-run
```

Uninstall refuses while a registration is recorded. Finish outstanding workers first. `routr uninstall` removes messages and exclusions even without `--purge`. It keeps config, keys and ledger unless you request a purge. Read [what routr removes](#docs/guarantees/what-routr-writes).

@@ teams
# Local teams

A Claude Code or Codex lead can ask another lead what it’s changing, take a question from a worker, or let two workers exchange a note. The messages are files on your machine.

## Connect a harness

Run `routr setup`. On an existing installation, choose **Local teams**. Choose **On** for each harness you want to connect, review and save. Use the installed binary, default home and a signed-in default account. New Claude Code registrations require version 2.1.139 or later.

Setup registers user hooks and an MCP server. In Codex, review all four commands in `/hooks` and decide whether to trust them. Check the skipped items in setup. [Full registration details](#docs/setup/local-teams).

## Try two leads

Start fresh interactive Claude Code or Codex sessions in the same local Git project. Linked worktrees count. A separate clone does not. Ask the first lead to describe its work, then ask the second one to check the roster and coordinate any overlap.

```
Check the routr roster. Tell the other lead I’m investigating the export timeout. Ask which files it plans to change.
```

A message grants no approval. An idle lead gets a notice at its next prompt. Prompt it to read its inbox if you need a response now.

## Let a worker ask

A participating lead can launch a worker on any supported harness. The launch result’s `team` field shows membership. A team worker asks with `routr ask`. Its lead’s `routr wait` returns a message ID so the lead can read and reply. A worker waits 90 seconds by default. An answer alone won’t start a new turn.

## Connect two workers

The lead can allow one specific pair to send short notes. For example, the worker fixing an export can tell the worker writing tests which fixture reproduces it. The lead can inspect the exchange or revoke access. Decisions still go to the lead.

## Keep a review separate

Ask for a **fresh worker** launched with `--isolated`, without `--pane`. An agent reused in a pane can retain its original mailbox. A harness’s own subagents share their worker’s place on the team. [How subagents work](#docs/agents).

## Control participation

| Goal | Action |
|---|---|
| Check registered settings | `routr team status` |
| Skip registration once | `routr setup --no-teams` |
| Turn off one harness | Choose **Off** in setup and save |
| Leave one project and its worktrees | Run `routr team exclude` in that project |
| Allow future sessions there | `routr team include` |

Turning off routing for a subscription leaves the team connection in place. Turn teams off explicitly while still signed in before uninstalling.

## Where mail goes

The store is under `~/.local/state/routr/teams`. Notices and answers expire after seven days and questions after at most thirty. The next successful operation clears expired text. A harness can retain what it reads. Text you copy into a brief or report follows that input’s rules.

Read [local team guarantees](#docs/guarantees/local-team-connections) or [diagnose a missing connection](#docs/help/my-leads-cannot-see-each-other).

@@ agents
# Workers & subagents

A worker takes a whole piece of your plan. A native subagent handles a smaller question inside a session.

## Choose the scope

| | Routr worker | Native subagent |
|---|---|---|
| Example | Fix the export retry loop | Find callers of the retry helper |
| Started by | Your lead through `routr launch` | A lead or worker through its own harness |
| Account | Selected by your settings within the chosen harness | Parent’s subscription |
| Advice | `routr dispatch` | `routr subagent` |
| Record | A worker run in the ledger | No separate worker row |

## Size a subtask

```sh
routr subagent "Find each caller of the export retry helper."
```

This gives advice. The parent decides whether to spawn, selects model and effort where supported, and checks the answer. The parent stays responsible for its assignment.

## Harness support

Claude Code, Codex, Grok Build, Antigravity and Kiro have different native subagent controls. Availability depends on the harness, version and session. Grok Build’s subagent path hasn’t been verified through routr. Kiro chooses what runs.

A worker’s subagents inherit its place on the team and can use its mail. They don’t get separate roster addresses. For a blind review, have the lead start a fresh, isolated worker. [See local teams](#docs/teams).

@@ accounts
# Multiple accounts

Use more than one Claude Code or Codex subscription. Give each its own login folder, reserve and place in the routing order.

## Add a subscription

Run `routr setup`, choose **Subscriptions**, then add another account for the harness. Follow the prompts for its folder and sign-in. Review and save. Keep sign-in in your own terminal. The default account stays where it is.

## Decide which goes first

- **First** uses eligible accounts in this group before everyday accounts.
- **Normal** is for everyday work.
- **Fallback** waits behind both groups.

Your reserve is the share of each usage window you keep back. As a known reset approaches, routr gradually releases that reserve. Unknown room is shown separately.

## Check the result

```sh
routr usage --level standard
```

Review the accounts, their available room and any exclusion reasons. The lead decides which harness fits the work. See [how ranking works](#docs/ranking).

@@ watch
# Follow the work

Where the lead runs determines where workers open. Local teams work with or without Herdr.

## In a terminal

Workers run headless outside Herdr. Open another terminal in the project for an overview of capacity, launches and outcomes.

```sh
routr top
```

List workers and follow one by name.

```sh
routr workers
routr watch --name export
```

## In Herdr

The Herdr app gives each worker a tab. In a terminal running herdr, workers appear in panes. A startup prompt might need your answer. Check the [Herdr setup instructions](#docs/setup/5-seeing-workers-the-herdr-app-or-herdr-panes) for prerequisites.

## After a run

`routr dash` opens a local HTML view of judged work in your machine’s default ledger. It includes response times and runs awaiting judgement.

@@ review
# Verify a result

Your lead decides what counts as complete. A worker report gives it a starting point.

## Compare with the brief

The lead can use `routr check` to compare a report with the work requested. Look for missing checks, skipped requirements, admitted gaps and changes outside scope.

## Reproduce the outcome

For an intermittent export failure, have the lead inspect the change, reproduce the old failure, run the same case with the fix and check adjacent behavior. Ask which cases remain untested.

## Decide what happens next

The lead can return a correction to the same worker or ask for a fresh independent review. For a blind review, use a new worker with `--isolated` and no reused pane. The lead records the outcome locally and cleans up when the work is safe to remove.

[Read the evidence](#docs/evidence) for what routr’s questions can and cannot tell you.

@@ commands
# Command guide

Use `routr <command> --help` for flags and required inputs. The [CLI contracts](#docs/contracts) describe the fields that scripts and agents read.

## Set up and maintain

| Command | Purpose |
|---|---|
| `routr doctor` | Check harnesses, decisions and configuration |
| `routr setup` | Review settings, subscriptions and team participation |
| `routr setup --show` | Read effective settings |
| `routr team status` | Check registration for Claude Code and Codex |
| `routr team enable` / `disable` | Change both harnesses, or name `claude` or `codex` |
| `routr team exclude` / `include` | Control participation in the current Git project |
| `routr update` | Update the binary and bundled skills |
| `routr uninstall` | Remove the installation after disabling teams |

## Plan and launch

- [subagent and dispatch](#docs/contracts/subagent-and-dispatch) size a subtask or advise on a worker assignment.
- [usage](#docs/contracts/usage) shows capacity without a brief.
- [launch](#docs/contracts/launch) starts a worker. A task requires advice for the exact brief.

## Coordinate and inspect

- [wait](#docs/contracts/wait) reports progress and worker questions. Check `questions` even while `state` is `running`.
- [send](#docs/contracts/send) sends a follow-up or correction.
- [workers](#docs/contracts/workers), [watch](#docs/contracts/watch) and [stop](#docs/contracts/stop) help a lead follow a run.
- [ask and mail](#docs/contracts/team-workers) are for a team worker to use from its own shell.

## Check and finish

Use [check](#docs/contracts/check) to compare a report to the brief, [record](#docs/contracts/record) for the verdict and [cleanup](#docs/contracts/cleanup) to finish a worker. [top](#docs/contracts/top) and [dash](#docs/contracts/dash) show work across runs.

@@ help
## My leads cannot see each other

Run `routr team status`. It checks registration, not reachability. If registration is missing, open **Local teams** in `routr setup`. Check the default account’s sign-in and the skipped items. In Codex review `/hooks` and decide whether to trust the commands.

Start fresh sessions in the same Git checkout or linked worktrees on this machine. A resumed session or a separate clone won’t join the same team. Check for a project exclusion, then ask the lead to check its roster. [Local teams](#docs/teams).

## A worker cannot ask a question

Look at `team` and `unavailable` in the launch result. A worker started outside a participating lead’s own shell, in a different project or with `--isolated` can be outside the team. If a question seems missing, have the lead check open requests. Idle leads receive notices at their next prompt.

## A worker is unreachable

A sandbox may block access to the worker’s channel or local state. The worker may still be running. With the person’s approval, check `routr workers` outside the sandbox before trying to restart or clean up. [Headless worker guarantees](#docs/guarantees/headless-workers).

## Uninstall refuses because of a registration

Keep the default account signed in. Run `routr team disable` and read each harness’s result. If a registration was renamed or edited, verify the entry before following the recovery instructions. Keep unrelated settings intact.
