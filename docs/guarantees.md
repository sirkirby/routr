# What routr does on your machine

What routr reads, writes, starts and removes, and when. Each of these is true of routr today. Its tests check the
ones whose break you would notice; where a limit remains, it is stated. A change to one updates this page and its
tests in the same pull request.

## Commands that advise, and commands that act

The advice commands (`subagent`, `dispatch`, `check`, `doctor`, `assess`, and `usage` but for `usage kiro`) change nothing of
yours (`doctor --fix` is `setup` without its questions). What they do besides answering:

- except for doctor, refresh an existing lead's queue eligibility or terminal location as described below.
- read your harnesses in the foreground, through each harness's own CLI (its status command, Claude's `/usage`);
- keep routr's own bookkeeping under `~/.cache/routr` (which harnesses are signed in, and in `usage/`, one file per
  subscription, its last good usage reading and its last try: windows, class and note, as the harness reported them,
  when it was tried, and a failure's code, never a brief). Once one of these is written, routr removes the files
  earlier versions kept there (`cursor-usage.json`, `kiro-usage.json`, `usage-readings.json`, `usage-refresh.json` and `usage/cursor.json`),
  each only when no older routr can be using it: its last change more than 24 hours ago, and its lock, where it has
  one, absent or abandoned. While an older routr is in use it
  rewrites its files, so they never reach that age; once nothing old runs, they age out and a later write removes
  them. Nothing in them is carried over;
- start one of routr's detached jobs and carry on: the updater, a usage refresh (`routr usage --background`) for
  the subscriptions a call found due, or the `routr usage` that `routr top` starts when you press `u`, or the
  OpenTelemetry sender when export is configured.

They fail open: any error still prints usable output and exits 0. `dispatch`, `subagent` and `check` return
`unavailable`, a list of the readings they could not make (`[]` when nothing was missing). Decision-model failures
name each failed provider and attempted model with a fixed code and recovery action. A later answer is an ordinary
reading and its headline names the model that answered; only no answer starts with `no reading`.
`check` also names an unreadable brief or report. `decision_model` continues to mean the model that answered
(null in a fallback ledger row); `unavailable` is output only, never stored in the ledger or sent in telemetry.

`record`, `setup`, `team`, `inbox`, `message`, `uninstall`, `key set`, `skill install`, `share`, `dash`, `update`, `telemetry on|off|send`, `feedback`,
`launch`, `cleanup`, `send`, `stop`, `usage kiro`, and a team worker's `ask` act, and each says what it did. Their read-only forms
(`telemetry status`, `setup --show`) only read settings. Like other commands they can update the lead's wake state.
`workers`, `wait` and `cleanup --dry-run` may
queue records and start the detached OpenTelemetry sender when export is on. From a lead shell, `wait`
refreshes its lead when it starts watching a set of runs in projects where the session already leads, wherever the
command runs. Checking a worker never creates a lead. A listener (`wait --mail`) finds or creates one only
in the caller's project and records its presence there. A wait can also take the lead's mail back after
its tool server drops. Even with export off, `wait` records which turns and team questions it
has reported in the worker's run folder. Both `workers` and `wait` keep a terminal worker's session id
there once they find it.

Local file writes normally create parent folders from the file's absolute location, including when only a relative
filename was given. OpenTelemetry batch and sender-state writes never create folders, so an uninstall cannot be
undone by an in-flight write. An existing directory is accepted; a file in its place or a permission error remains
a failure.

- `launch` drives panes in your herdr session; in a herdr-core terminal it starts the harness in a terminal of its own, and anywhere else a headless Claude Code, Codex, Grok Build, Antigravity or Kiro worker (both below). A task requires readable JSON advice from `routr dispatch` on that exact task
  (including `brief_sha`); missing, nonmatching or `routr subagent` advice is refused before any harness, terminal host or worktree call. Dry runs skip terminal hosts and return
  `ok: false` with `error` on the same refusal, and still plan when the account was named. Matching fallback advice is accepted, including advice
  saved as UTF-8 or UTF-16LE, with or without a BOM. Launch copies all its decision-model `unavailable` entries,
  including those before a backup reading. Older fallback advice that lacks the entry says the saved advice does not name the attempted model; launch never fills it from current settings. Recovery actions
  are rebuilt from the saved provider, model and code, including HTTP status for a provider error. The lead
  chooses the harness, model and effort. Which of a harness's accounts is used follows your settings: `--harness` takes
  the first with room, by use (`first`, `normal`, `fallback`), and a fallback account named by hand is refused while the advice has a first
  or normal one of that harness with room, unless the lead gives a reason (`--account-why`), which your ledger keeps and routr never sends. Room is the advice's reading, any at all counts, and an account whose room is unknown counts as having it;
  when that harness's accounts changed in your settings since then, or its own name is now another login, or one of its readings is invalid, or the account
  that would come first was due to have room again by now, launch asks for a new dispatch before it picks an account or
  takes a fallback one, whatever reason is given. Two things this cannot see: a worker started
  without a task has no advice to compare with, and an agent already running in a pane that launch is told to use keeps the
  sign-in it started on. Real launches return a record template only after a
  start or task-submission attempt; dry runs with matching advice return the planned template.
  A startup question's next step uses the guide's trust rule: accept only a directory the lead created or a worktree
  of the repository the user already has it working in; otherwise ask the user and leave the pane waiting. The lead
  reads the options before sending keys because the default can exit the worker.
- **Folder trust for one run.** A harness with a flag that trusts a folder for one run and saves nothing gets it for the
  worker's folder (its worktree, or `--cwd`), in a pane and in a herdr-core terminal: Codex `-c
  "projects={'<folder>'={trust_level='trusted'}}"` (a path that holds a `'` still needs double quotes, and that worker may not start in a Windows PowerShell pane if they are lost), Grok Build `--trust`, and Kiro `--trust-workspace` in a herdr-core terminal only (a pane runs Kiro V2, which has no such flag). That folder's own
  settings, hooks and MCP servers then load for that run without the question, as for a headless worker, which is never
  asked; nothing in your harness settings changes (measured for Codex and Kiro, 2026-11-04). For that run Codex reads no
  other folder's trust. Claude Code and Antigravity have no such flag: they ask, and the rule above applies.
- `record --launch` uses the launch row in the selected ledger. Give the verdict and your check.
  It checks optional evidence against what launch saved. Use the full advice and worker-choice form when there
  is no launch row. In that form, omitting the task file warns that the advice was unchecked. If the original
  file is gone, revise without it and say so in `--note`.
  The next step integrates and cleans up only for `done` with `check pass`. Other outcomes call for rework or
  escalation. Revisions use the same launch id or the full form's run id. Paths in the template are absolute.
  A `--cause-detail` tag stays in this machine's ledger like a note. `assess` counts it. Record points out a tag
  that recurs among judged runs in the same project within `cause_repeat_days`. Telemetry and OpenTelemetry
  never send the tag. The reminder never refuses a record.
- `cleanup` removes a worker's worktree (through herdr, or git when no workspace is open) or closes its pane. It
  refuses while anything it can see runs there or when it cannot tell, never uses `--force`, and refuses a worktree
  holding uncommitted changes, files git is told not to check, a commit no branch or tag holds, or untracked files
  the main checkout does not hold as they are. An untracked file identical to the main checkout's is taken for one
  `launch --copy` brought in and goes with the worktree, as ignored files do (as with `git worktree remove`). It
  deletes a branch only when asked and `git branch -d` agrees it is merged. Limit: neither herdr nor git can remove
  only if unchanged, so a commit made, or a worker started, after cleanup's last check is not seen.
  Use named cleanup for a recorded worker. Outside herdr the list and path forms do not check a headless holder
  or its harness's process group.
- `cleanup --worker` finishes any worker by its name. It removes a headless worker's worktree, when launch made one, with the same checks as `cleanup
  --worktree` (and keeps everything when one fails), then its run folder, its reports included, once its own process
  has ended and no process group it recorded still has members, under the lock a new holder is started under, and only
  while its record is still the one cleanup first read: a worker launched again under that name while cleanup waited
  for the lock is kept, and cleanup says its record changed. A state
  or record it cannot read is not taken as one recording no group: cleanup keeps the worker.
  For a read failure, retry and follow the recovery steps if it persists. For malformed worker fields or turn history,
  inspect the saved files. Before manual removal, verify nothing still runs, finish the worktree if present and
  save any work you need from the run folder. A
  worker launched without a worktree worked in your folder: cleanup does not inspect or touch it. What it cannot see
  is under "Headless workers" below. A worker in a herdr-core terminal has its terminal ended first: "Workers in a
  herdr-core terminal", below. A worker in a herdr pane has its worktree removed through herdr, or its pane closed
  when routr opened it. Closing a pane requires a known workspace and another pane if it is a linked worktree. See "Workers in a herdr pane" below. Before the run folder of a Claude Code, Codex or Grok Build
  worker that ran in a tab or headless goes, or of a Claude Code worker in a pane this cleanup closed, cleanup asks that harness what the worker's session used, when the run's
  row is still open and the harness is signed in: "What a run used", below.
- Git commands for a named folder ignore inherited variables that select the repository, worktree, index
  or object store.
  Cleanup refuses files Git is told to skip even when wait reported no uncommitted files.
- Outside herdr, `cleanup --cwd`, `--worktree` and `--path` list and remove worktrees through git (`git worktree
  list`, `git worktree remove`, never `--force`). They do not close a herdr workspace open on that worktree: run cleanup
  for a pane worker from inside herdr. In herdr-core (the Herdr app) they also refuse while a live terminal of the core
  started in a worktree's folder or has its program there now (`hc ls`, `hc get`), naming `cleanup --worker` for a
  routr worker's, and when hc cannot be read; other processes there are not seen. Anywhere else they cannot see
  whether anything runs in a worktree's folder. `warnings` says which.
- A removal that stops part-way (Windows keeps a folder something still holds) is finished only when what is left can
  be shown to be its rest: git lists no worktree there any more, and the folder is the one cleanup checked, or launch
  made, and is empty. cleanup then closes a herdr workspace on it only if that is the one the removal was for, or the
  one holding the worker's own terminal, and its panes hold a shell and nothing else; and it removes the folder with
  `rmdir`, which takes only an empty one. Anything else stays, and cleanup says what it is. As for every removal,
  something that changes between its last look and the act is not seen.
- Once git has removed a worktree in routr's own worktrees folder, cleanup removes that repository's folder there if
  it is now empty (`rmdir`, which takes only an empty folder); the next launch's worktree makes it again.
- `usage kiro` runs Kiro's own `/usage` in the system temp folder, deletes the empty session that leaves with Kiro's
  own `--delete-session` (and says so when it could not), and keeps the reading in `~/.cache/routr`.

## Updates

Updates are automatic but never in the way: at most once a day a command may start a detached updater and carry on.
The command does not wait for it or make a network call for it; it may report what the updater last did (`doctor`
says when an update is waiting). To learn which release is newest the updater reads one file, the list of releases
at `https://routr.build/releases.json`, which the site publishes from GitHub Releases: a release is on it once it is
published with its checksums and every binary. That request is the same from every routr. The binary and its
checksums come from that release on github.com, and the file asked for names your system and processor
(`routr-darwin-arm64`). Neither request carries an account. A check that cannot read the list leaves the binary and
the skills as they are; the daily one records that it tried and tries again the next day. The updater verifies the release checksum, swaps the binary in place, and
runs the new binary's `skill install` to refresh skills, hooks and local MCP entries. A running command
keeps its binary. Harness checks run in parallel with bounded process calls inside the updater's 60 s
limit. The background job records the wiring result in `~/.cache/routr/update.log`. It follows your `update_channel` (stable, or beta: also `-beta.N` and
`-rc.N`, never alpha) and never downgrades by itself. `"auto_update": false` turns it off. It never runs from a source
checkout or from `statusline`.

A development build, a binary someone compiled from a checkout, is never replaced by a release: not by the daily
update, whatever settings a run reads, and not by `routr update`, forced or not. Its hooks in a harness name commands
a release may not have. Build it again from its checkout. One exception in `routr update`: with `ROUTR_DOWNLOAD_BASE`,
a testing aid that names where it downloads from, it still replaces one. The installer puts the release at its
path whatever is there, as you asked it to.

## A harness whose name in routr changed

Grok Build's name in routr is `grok`; it was `cursor` while the harness was the Cursor CLI. What was written under
the old name is still read, and only the settings file is ever rewritten for it:

- **Settings.** A `subscriptions.cursor` entry is read as `subscriptions.grok`, with a note that says so. If both
  keys are present, the `grok` entry is the one read and the note says the old one is left out; a `grok` entry that
  holds no settings is left out too, as any harness's is. Reading never writes. Any
  `routr setup` run that writes the settings file (`--show` only reads, and a run refused over an entry that holds
  no settings writes nothing) writes the entry under `grok` only, keeps the old file as
  `config.json.bak`, and says what it renamed or removed. A `--force` rebuild keeps of it what it keeps of any
  entry, and none of it when Grok Build is not found on the
  machine, unless extra accounts are listed under it: then the entry stays, under `grok`.
- **The ledger.** A row that names the subscription `cursor`, in its choice or in its usage readings, is read as
  `grok` by every command that reads the ledger, `routr share` and telemetry included. The ledger file is not
  rewritten.
- **A worker's record.** A worker launched under the old name is listed, waited on, sent to, stopped and cleaned up
  as a Grok Build worker. Its record is not rewritten for that.
- **Advice saved to a file** before the update is read the same way by `launch` and `record`.
- **A kept usage reading** under the old name is not read. Its file, `usage/cursor.json` under routr's cache
  folder, is removed under the rule for the files earlier versions kept there (the top of this page).
- **A name typed into a command** is not read this way. `--subscription cursor` and setup's `cursor=…` flags are
  refused like any name routr does not know. `record --subscription cursor` is refused with the same words, so no
  new row is written under the old name, and `--headroom cursor=…` is ignored with a warning.

## Usage readings

`dispatch` and `usage` with no name read each enabled usage source's newest reading and show its age; `usage <name>`
reads that one; `subagent` reads none.
routr never has to own a harness feature (a statusline slot, a hook) to get its usage: it asks the harness's own CLI.

- Claude's is read in the call from its own `/usage`, hooks and MCP servers off; a statusline snapshot under 5 minutes
  old is used instead when one exists and holds a usable number. Before print, names `skills/usage` and `commands/usage.md` in the Claude
  config folder are checked without reading contents; either blocks the read with `command_shadowed`.
  A reply with positive `num_turns` is refused as a reading, though that turn is already spent and later calls
  would repeat it. Only those named locations are checked; plugin and managed skills are not measured.
- Claude, Codex, Grok Build and Antigravity are read in the call, alongside the decision model. For Grok Build routr runs
  `grok usage --json` once, and cuts it at 15 s. It reads your own Grok Build home folder
  (`~/.grok`), where it also writes Grok Build's own log, lock, runtime and background-service files; where that was
  measured it left no process and changed nothing under `~/.cursor` (`docs/harnesses.md`).
- Kiro's `/usage` and session cleanup take longer. When the last try is over 4 hours old, or an older routr tried
  and got no reading, a call claims a refresh and starts a detached `routr usage --background` with its own
  `--config`. The call says a fresh reading is being taken and carries on. This refresh runs from a source checkout
  too. Concurrent callers claim each subscription once between them.

Failed usage reads have fixed codes and sentences at the reader boundary and in the kept readings; harness
output and exception text are never copied into their diagnostics. A failed refresh keeps the last good reading
and notes the failed attempt. A fresh usable reading stays available. When a failed source leaves unknown
capacity or a kept older reading, `unavailable` says which. A kept reading names its source and age. Kiro's kept
readings are fresh for four hours, and local statusline and session-log readings for five minutes. A Kiro reading at least a day old expires, and so does any source's reading where it is served with no live read (`board`, `top`): its age is shown with unknown
capacity, and age alone is not a failure. A source whose last reading is a day old or more and whose last try
failed is also said in `warnings` of `dispatch` and `usage`, with a step to read it again, and `doctor` lists it; a
metered seat, which has no reading to make, is not. That warning is for a source with an older reading standing in
(Kiro's kept one, Claude Code's snapshot, Codex's session log). Grok Build and Antigravity have none: a read of theirs
that fails is in `unavailable` of every `dispatch` and `usage`, with its code, from the first failure, and `doctor --verbose`
says why on that harness's usage line. `board` and `top` call no harness themselves: they show the last reading with its age,
and no failed try, and start the detached refresh above for a subscription that is due one. Metered accounts without known capacity are valid readings. Accounts
left out by settings or sign-in status stay in `excluded`, outside the failed readings. One that is on and left
out for its sign-in is also said in `warnings`, with a first step for the lead to tell the person: an account a
harness signed out is never only skipped.

Codex spend-control stops without a member limit or reset block capacity for five minutes only, including from
session logs; older stops leave capacity unknown. Caps roll over only when the reset follows the reading's time;
plan windows still roll over as before. A past reset holds the full reserve (a synthetic case, not seen live).
A metered seat with a limit takes its turns among the accounts with the same use while it has usable room, except while a subscription
of its own harness with that use has room: then it waits. At its limit or reserve it leaves them.
The advice names the account your settings put first, across harnesses; a lead that goes to another harness is shown to have done so, and is not refused for it. Claude Enterprise budgets are not visible to routr.

An unset `use` means normal, independent of readings. Without a usable reading, `usable` stays null and the account
stays offered while its harness still says it is signed in, including an included plan. Claude Code's and Codex's
sign-in status also says when an account is paid per token (an API key): a read of theirs that gives no number, or
fails, asks that status again in the same call, and an account whose status then says signed out, or does not
answer, is left out as not signed in. For a sign-in paid per token, only windows that call's own read returned are
ranked, not ones kept from an earlier reading; the one exception is a Claude Code statusline snapshot under 5
minutes old, which is served without asking `/usage`. The payment classes are `included`, `metered` and `unknown`; a limit is
one more window, with the same reserve arithmetic.

How usage is ranked: [ranking.md](ranking.md). A reserve is never offered.

## What a run used

When `routr cleanup --worker` finishes a Claude Code, Codex or Grok Build worker that ran in a tab or headless, or a
Claude Code worker in a pane it closes whose session herdr still names as the one routr started ("What the count
leaves out", below), and its
run has a row still open, it asks that harness what the worker's session used, and puts the answer in the row's closing line (`observed.used`: token counts by
kind; `docs/contracts.md` has the fields). Besides the sign-in check, which may run the harness's status command
when no recent answer is kept, this is the one thing cleanup starts a harness for. A `used` step in its answer says
that it asked, or why there is no count.

A headless Antigravity worker is asked nothing: Antigravity has no command that says what a conversation used. Its
own output, which the worker's holder already reads for each turn's end and report, says when a turn finishes what
the conversation has used so far. The holder keeps those numbers with the turn in its state, and cleanup puts the
last turn's in the row, when every turn of the worker finished with them in the one conversation. No process is started for it, no sign-in is checked, and no file of Antigravity's is read;
the `used` step says the count was kept, not asked.

- **What runs.** For Claude Code, its own `/usage` on the worker's session, resumed as a fork that is not saved
  (`--resume <session> --fork-session --no-session-persistence`), with your hooks and MCP servers off, in a private
  folder routr makes under the system temp folder and removes after when it is empty and still the one it made, as
  its usage reading does. For Codex, a new
  `codex app-server` asked to resume the worker's thread with no turns in its reply; routr reads the one count it
  sends and stops it. A resume would start every MCP server that thread uses, so for this run routr turns off
  Codex's apps, plugins and hooks features and each MCP server your Codex config names in a table of its own
  (`[mcp_servers.<name>]`); a server named any other way there still starts, for as long as the read takes. For
  Grok Build, its own `grok usage <session id>`, which prints the session's counts and exits; where that was
  measured it started no other process, your MCP servers included. None of the three writes to
  the worker's session, and none calls a model, unless something of your
  own stands in for Claude Code's `/usage` that routr's check by name cannot see (the row then says `shadowed`, and
  what that turn counted is not kept). For Grok Build that is what was measured: none of a session's files changed, and
  in a home folder of its own the command added to Grok Build's log file there (`docs/harnesses.md`). For Codex, "does not write" is what was measured on threads with full permissions,
  which routr asks for whenever it starts a Codex worker (`docs/harnesses.md`). A thread that ran in a sandbox was
  different: resumed, Codex added one line to its session file, recording the permissions the resume applied, under
  four of the five Codex configs tried. A worker whose permissions you change in its tab was not measured.
- **Where.** The harness is run where the worker's own ran: with its extra account's folder, or the config folder
  its launch saved for a terminal worker, else in the environment cleanup itself runs in. Grok Build keeps its sessions
  in its home folder (`GROK_HOME`, which routr neither saves nor sets): it is asked in cleanup's own environment, with that environment's sign-in and its sessions. A
  worker whose Grok Build ran with another home folder is then a session it does not know (the row says `refused`), or is
  not asked at all where that environment has no sign-in (`signed_out`).
- **When.** Only after cleanup's own checks say the worker's harness has ended (what they cannot see of a headless
  worker's process, on Windows above all, is under "Headless workers"; a harness still running answered with no
  count, or refused, where that was measured), only when the harness's sign-in check says it is signed
  in (an answer kept from the last 6 hours counts, so one read may follow a sign-out; no read opens a
  sign-in), and only when the run's row is still open. A dry run or a refused cleanup asks nothing. routr cuts the
  read at 12 s for Claude Code and 8 s for Codex and for Grok Build; a sign-in check with no recent answer can add its own wait. A
  read that fails never fails cleanup.
- **What is kept.** Whole numbers, and each model's name when it is a plain word. Nothing else of the answer: not
  its text, not a path, not a cost figure. It stays in your ledger; telemetry and OpenTelemetry export send none of
  it.
- **What it is not asked.** With a command or skill of your own named `usage` in Claude Code's folder, `/usage`
  would run that instead and spend, so routr does not ask and the row says `shadowed`.
- **What can be left behind.** A Claude Code read that timed out can leave one empty folder in Claude Code's
  projects folder, as a timed-out usage reading can: routr removes it only after Claude Code has exited normally.
- **What the count leaves out.** Claude Code's covers the whole session, its subagents and the harness's own
  internal calls included. Grok Build's covers the session by model; in the one run measured, a subagent's model call
  was in its parent session's count, and a session whose only turn was stopped mid-command had no count. Codex's covers the worker's own thread: a subagent runs in a thread of its own, which is
  not counted. Codex gave a count for some finished subagent threads and none for others (`docs/harnesses.md`), so
  routr adds none. Antigravity's covers the worker's own conversation: a subagent runs in
  a conversation of its own, which is not counted (`docs/harnesses.md`). When any turn of that worker did not
  finish (stopped, failed or lost), or finished with no usage in its output, there is no count: the total kept
  before such a turn leaves it out, and whether a later total holds what it used is not known, so routr does not
  pass one off as the run's. The same when a total was said of another conversation than the worker's, or is
  below an earlier one. A message that never started a turn, because Antigravity could not be started or was
  never handed it, is not a turn that did not finish. A pane worker has a count only where routr can prove whose
  session it asks about: its launch started the harness under a session id routr gave, no later launch gave that
  agent a second run, herdr names that same id for the agent in the worker's terminal when cleanup looks, before
  it closes the pane or removes the worktree, and cleanup itself then closes the pane or removes the worktree whose
  workspace holds it. That is a Claude Code worker in a pane routr opened. A
  conversation cleared or started again in the pane has another id by then, and the id routr gave would answer
  with a count that leaves out everything after (`docs/harnesses.md`): no count. Neither for a pane routr did not
  open, which it leaves open with its harness running; for a pane already gone, gone before cleanup could close it,
  or whose harness had ended; for an agent a launch adopted, or a worker whose agent another launch adopted; or for Grok Build and Codex, for which herdr names no session routr gave. The other ways
  a pane worker's record goes ask nothing. An Antigravity worker in a pane or a
  tab has none either: routr reads no output of it there. Kiro
  workers have none: routr has no read for them. A person who clears or forks a worker's conversation in its
  tab leaves the session routr knows, and the count is of that session. A person who resumes a worker's session
  by hand somewhere else works in that same session: what is done there, by them or by a worker a launch adopts
  there, is in its count, and routr does not see it. A Codex terminal worker's session is the
  one whose record holds the worker's own first message, and names no session it came from: see "Workers in a herdr-core terminal".
- **Turning it off.** Set `ROUTR_NO_USED_READ=1` in the environment cleanup runs in: nothing is asked, an Antigravity worker's kept total is left out, and the row
  has no `used` entry.

## Signed in, not just installed

Sign-in and terminal probes keep at most 1 MiB by default across standard output and standard error
together. A check can set a smaller limit. Overflow makes the answer unavailable. If a terminal send
was attempted, routr cannot tell whether it was delivered. Git reads for worktree creation and cleanup
take complete listings without this cap. The optional worktree status in `wait` keeps its own 16 MiB limit.

A harness is used only once its own status command says it is signed in (Antigravity has none: `agy models`, which says so when signed out and starts no
sign-in). Grok Build's check is
`grok whoami --format json`: its answer must say `isAuthenticated: true`. A harness that is not signed in gets no other call: no model list, no usage
read, no refresh, no launch, and no read of what a run used (its row says `signed_out`; a headless Antigravity worker's count is one routr already kept, so it is still put in the row), because asking it anything else can open its sign-in in your browser. routr never
starts a harness's sign-in on its own; it says what to run. Queuing a reminder for a Codex lead follows the same
rule, for the lead's own account. `routr uninstall` is the exception: removing routr's hooks and local MCP entry needs no
sign-in, so it can call the command of a harness that is signed out. The one place it runs one is guided setup, at a terminal,
for an extra account the person is adding there, or one in its list that is not signed in and for which they choose
"Sign in now": it asks first, runs the harness's own sign-in command with the
account's folder (making the folder if it is not there), checks the folder again when the command ends, and adds
nothing if it is still not signed in. For a harness that asks first-run questions in a new folder it then offers to
open the harness there once, after either of those sign-ins. While either runs the terminal is the harness's, and setup takes it back when the
harness exits. What the harness wrote (the folder, its sign-in) stays whether or not the settings are saved, and
setup says it ran one, once for a folder, however the run ends: saved, left without saving, or stopped with Ctrl+C (in `ACCESSIBLE=1` too), and also when the sign-in itself was ended with Ctrl+C. Neither is done for a flag, for an agent's `--yes` run, or by any other command. Where an extra account of it is signed in, its model list is read
with that account's folder.

## More than one account of a harness

Extra accounts listed under a harness's own entry in `accounts` are subscriptions of their own, named
`<harness>-<name>`. Each has its harness's settings but for the ones it states itself, and is turned on or off on its
own. The harness's own entry is not one: it is the folder your lead's environment names (`CLAUDE_CONFIG_DIR`,
`CODEX_HOME`), or the harness's default. With extra accounts listed, a worker launched on it is held to that folder as an
extra account's worker is (below), whatever the pane's shell, the herdr core or a later sender names. Two cases are not:
a pane the lead named with `--pane`, and, where no variable names the folder, a shell routr cannot type the variable's
removal into. A config without `accounts` behaves as it did.

- **One login, one subscription.** A login is a harness and the folder it signs in from. Where your environment names
  an extra account's folder (inside one of its workers, or a shell that sets the variable to it), or names none and an
  account lists the default folder, the harness's own entry is that account's login, unless that account is turned off: it is checked and read once, as
  the account, and `dispatch`, `usage` and `board` leave the harness's own entry out, saying which account it is.
  Two accounts listed on one folder are one account: the second is left out with a note. routr cannot tell that two
  folders are signed in to the same account; it then counts that account's room twice.
- **What it is given.** Every process routr starts for it gets the folder in the one variable its harness documents
  (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`), over routr's own environment and over the same name in any case on Windows: its
  sign-in check, its usage read, and its worker in a pane routr splits, in a herdr-core terminal and headless. Where
  the harness must find its default folder unnamed (Claude Code's `~/.claude`), the variable is removed instead, your
  own value too. In a pane routr splits, a line typed into that pane's shell before the harness starts sets or removes
  it. A shell other than sh, bash, zsh, fish, PowerShell or cmd is refused, and so is fish where the variable must be
  removed (an exported universal of that name would still reach the harness). Nothing
  else of the environment changes, and no other variable is ever set for an account. Which
  variable, and where each was read or measured, is in the [harness record](harnesses.md).
- **Kept with the worker.** A headless or terminal worker's record holds the subscription's name, its folder and
  whether its variable was removed, and every later turn is started with them, whoever sends the next message and from
  whatever environment; one with the variable removed is refused where the home folder's default is another folder.
  The folder shows as `<forwarded>` in launch's `start.env`.
- **Never another account.** An account routr cannot use (a harness with no such variable, a folder that is not a
  full path or under `~/`, a name routr cannot take) is left out with a note, so `launch`
  refuses its name. `launch` reads the default config, so it refuses a name its advice ranked from another folder
  (`dispatch --config` another file, or `accounts` changed since). An existing pane keeps the environment it started
  with, so `launch` refuses `--pane` for an account, except in the rerun it offers itself for a pane it split, and it
  never hands an account's task to an agent already running in a pane. routr does not check that a pane holding a
  shell is the one it split: `--continue` typed by hand on another such pane is not refused, and its shell is given
  the folder.
- **Kept apart.** A sign-in answer and a usage reading are kept under their login: the harness's name for its default
  folder, and the harness with a fingerprint of the folder for any other, never the path. So one login's are never
  served for another, a name pointed at another folder starts with none, and a refresh claimed for a folder no name is
  on any more reads nothing. `routr statusline` saves one snapshot per folder Claude Code runs with, and an account is
  read from its own folder's.
- **A folder of its own.** An account's folder is a harness's whole home: its sign-in, its first-run screens, the
  folders it trusts and its skills are that folder's, not the default one's. A worker on a folder never opened stops
  at the harness's first screen, and routr says it needs input (measured 2026-11-12, Claude Code 2.1.322: the theme
  picker, then folder trust, then the bypass-permissions notice). `routr skill install` links routr's skills into an
  account's skills folder where its harness reads skills from its own folder; a Codex account read the shared folder
  (measured the same day, codex-cli 0.167.0). routr does not check that the models it lists for a harness are the ones
  an extra account may use.
- **Its name stays here.** Telemetry sends an extra account as its harness (`claude-work` as `claude`).
  OpenTelemetry sends a harness's name or `other`, and no usage reading of an extra account.

## Skills: what install and uninstall touch

`skills/` holds exactly what is installed for agents (the `routr` skill with its guides, and
`routr-orchestrate`, which the user types, which Codex's model may pick by name, and whose description Kiro's
model reads) and no code. Every skill is installed the same way: written to `~/.agents/skills`, and linked
into each harness's own skills folder, and an extra account's where its harness reads skills from its own folder, or copied there on Windows, where a link is refused, or where linking fails
(a copy routr made stays a copy).

Installation and removal identify routr’s skills by structure: a folder holding routr's manifest
`.routr-install.json` (written in the same staged write as the skill, naming it and every file routr wrote), or a
link to such a folder in `~/.agents/skills`. The home directory can have another name if both names resolve to
the same folder. A link through an unrelated shortcut to the skill does not qualify. Nothing is written or removed through a link inside a skill folder. One
exception, for folders an older routr wrote before manifests existed: a `routr` folder with no manifest is taken for
routr's when it holds the files that routr wrote then and its `SKILL.md` frontmatter names the skill; never below a linked
folder (a folder above one may be a link, as with dotfiles, but such a folder below a link is never adopted), and
never where any manifest exists. Install leaves routr's folder as it is while it holds a file routr did not write,
and says so; uninstall removes only the listed files and reports the rest. Known limit: routr trusts its manifest,
so one you copy into another folder makes routr treat that folder as its own.

## What routr writes

The binary is self-contained: the files under `skills/` and the dash page are embedded at build time, and it does not depend on a
repository checkout at run time. It reads harness state (usage sources, settings, model lists and, through the harness itself, what a finished worker's session used) and
writes only:

- under `~/.config/routr` (`config.json` written whole, where a link to it points), `~/.cache/routr`, `~/.local/share/routr` (the worktrees routr makes for headless and terminal workers, in its `worktrees`)
  and `~/.local/state/routr` (every worker's run folder: a headless, a terminal and a pane worker's);
- OpenTelemetry's trace and log requests, four-field usage observations, drop markers, sender state (including per-stream gauge watermarks) and lock under `~/.cache/routr/otel`. Trace and log
  resources use a random UUIDv4 per process, held only in memory, and write no identity file. The gauge's
  identity uses a random per-install id under `~/.local/state/routr/service-instance-id`, exclusively published so
  concurrent first calls agree, and derives its UUIDv5 service instance id from it. Identity writes require an
  existing state folder and stop during uninstall. The sender alone removes queue files or changes delivery totals;
  secrets stay in the secrets file;
- one ledger line for each launch ending `prompted` or `ready`, and for a terminal launch ending `needs_input`:
  the launch and run ids, launch time, project, what was advised and chosen, the lead's reason when given (which
  routr never sends), the worker's backend and name and an empty judgement. A pane launch stopped at a question is counted when its rerun takes the task. The default ledger
  is `~/.local/share/routr/ledger.jsonl`. An explicit `launch --ledger` sends the run there instead. The default
  ledger supplies the launch share and the board. Dispatch and unnamed usage read it for the share only
  if a metered account shares its use with another account that has room or room unknown. Dispatch also reads it, whenever it gives advice (a refusal reads nothing), for how long workers' first
  reports took in the last 30 days: times and kinds of work, which it states and keeps nowhere. Ledger writes are
  best effort for launch and cleanup. A failed append costs the line, and the
  worker command still reports its own result. In particular, a launch that returned a launch id but could not
  append its row returns a null run id;
- the launch's level decision and the lead's reason when given, in the worker's run folder (`row.json`).
  A successful ledger append adds the row link there, with the explicit ledger path when given.
  The ledger itself carries no path. A pane launch that wrote no worker record can still open a row, but it has
  no run folder with which routr can close it. A row whose folder link could not be written has the same limit;
- the worker's observations in that folder (`observed.jsonl`): times of accepted sends, new terminal or pane
  turn ends reported by wait, a stop or the first reported loss, and the number of queued messages a headless
  stop reports it dropped. Each note is a time and kind with structured turn, end or dropped-count fields, and for a
  send whether its lead called it a fix (`send` refuses without `--kind`), with the lead's own call and short reason, which `send` asks for from
  the third fix on. `launch --takes-over` carries that count to the worker that takes the work over.
  A message sent outside routr, or a send whose delivery routr cannot confirm, contributes
  nothing to `sends`. A turn started outside routr contributes to `turns` with `outside: true` when routr can
  tell from a pane's state changes. Several pane turns between waits can count as one. For a pane or tab,
  `by: "seen"` is when wait first reports the turn, normally when it sees the worker idle. It is an upper bound
  because herdr and the Herdr app give state and turn readings without end times. Headless turn ends come from
  turns the holder saw end (`by: "holder"`);
- the closing line for a run, once, when a checked removal discards its folder, before the observations are lost.
  It also holds what the worker's harness said its session used, as numbers, or the reason there is none ("What a
  run used", below).
  A stop routr made, or a loss a wait found, is noted in the folder with its time and is the run's end when no
  counted send came after it; a worker a send resumed after a stop did not end there, and its row ends at the
  removal. A stop writes no ledger line, so a stopped worker's row has no end until its folder is removed. The
  removal holds the worker's lock and checks the worker's identity. Two waits may report the same turn, but duplicate numbered turns are read at their earliest
  time. If the notes exist but cannot be read on a close, or hold a line that is not a note, the line marks
  `unread: true`. The row has no count of rounds in that case or when either observation list was cut at 200 entries
  (`truncated: true`). A stop is noted with the time it was asked for, so a message the worker took while the answer
  was on its way counts as a resume. Limit: when a message and a stop overlap, routr cannot know which the worker
  took first; a message noted after the stop was asked for is read as a resume, and the row then ends at cleanup,
  not at the stop. A wait records what it reported only for the worker it looked at, not for one
  launched since under the same name. A refused or dry-run cleanup writes no ledger line.
  Successful `cleanup --worker` gives a warning and record template when its linked row awaits judgement: a launch
  with a task and no judgement yet. A worker left ready without a task has nothing to judge;
- the lead's judgement in a separate line from `record`, before or after close. For a launch row, record copies the
  advice and worker choice field by field and writes the outcome and subagents. The closing line holds only its
  time, the run and launch ids and the observations. The joined row combines the latest observations, with the
  launch's time, backend and name, and the latest judgement, with its time and chosen level. Record counts attempts
  from the notes while the run folder still links to that run, including after a stop. If those notes cannot be
  read, the count is unknown. With no matching folder link, record uses the row's observations.
  The count is the judgement's and no later line changes it: a message sent after the judgement is in the closed
  row's `observed.sends`, and in `outcome.attempts` only when the lead revises the judgement. Every ledger append starts on its own line, adding a newline if one is missing;
- the sampled launch index under `~/.local/state/routr/launches`, only while exporting, after queueing its span, and
  only for a started worker (`ready`, `prompted` or `needs_input`); never for dry runs, failed or refused launches.
  It holds ids, canonical repository identity and native-path hashes, never absolute paths or content. Cleanup keeps
  tombstones for later record links; launch and the sender sweep routr's own UUID filenames after 30 days;
- in your repository's git metadata, the worktree and branch a headless or terminal `launch --worktree` adds;
- its own binary, when it updates itself;
- the skill folders on install, update, setup and repair, leaving matching files alone;
- `routr dash` writes one HTML file, `~/.cache/routr/dash.html` unless `--out` names another. The write is a temporary
  file in that folder, renamed over the path, so a symlink there is replaced and the file it pointed at is left as it
  was. On macOS and Linux the new file is owner-only (0600). `--out` replaces a file only when it is missing or is a
  page dash wrote (it carries `<meta name="generator" content="routr dash">`); any other file is left untouched and
  the command refuses, naming the path and saying to choose another. The page holds this machine's ledger as it draws
  it: each judged run's time, project, advised and chosen level, account, model and effort, whether it was done first time,
  attempts, a failed check, causes, the usable room each account showed, the kind of work routr read and the
  minutes to the worker's first report. Each holds only what its kind allows, and null otherwise: a level
  only when it is one of the three, a string, a boolean or a finite number, causes as a list of strings, and room as a number per account. A run awaits judgement when it has a valid run id and launch id, its launch's row with a parseable
  launch time, a task and no judgement. A worker left ready without a task is excluded. For a run awaiting judgement the page keeps its
  launch time and a project only if it has the shape of a folder name (one segment of at most 128 characters
  with no slash, backslash or ASCII control character). For judged runs it uses the recorded project string.
  The page holds no note, cause detail, brief hash or length, advice id or run id. Uninstall removes
  `~/.cache/routr`, and the default file with it;
- a file at a path you name for that command (`share --out`, `dash --out`, a `--ledger` or `--config` you give);
- the files `launch --copy` copies into a worker's worktree, in a pane or headless, never through a link and never
  over a file the worktree has (which `cleanup` removes again only while they are unchanged, except ones git ignores, which go with the worktree whatever they hold);
- temporary files it removes: the empty Kiro session `usage kiro`
  deletes again, the private folder each Claude `/usage` read runs in, with the empty `~/.claude/projects` folder
  Claude makes for it, removed after a normal exit (a timed-out read can leave that one empty folder).

Install, every update, first and full setup and `doctor --fix` manage routr's hooks in
`~/.claude/settings.json` and ask Claude Code to manage its user MCP entry in `~/.claude.json`.
Codex writes its own user settings in `~/.codex/config.toml`. Routr manages its own hook entries in
`~/.codex/hooks.json` when Codex loads your hooks there. Private registration receipts live under
`~/.local/state/routr/teams`. See [local team connections](#local-team-connections).
Separately, `uninstall` removes the `statusLine` entry an earlier routr's `setup` set in `~/.claude/settings.json`,
after a backup, and only when it runs `routr statusline` or the script routr shipped before that command. It writes the file whole, where a link to it points.

`uninstall` first checks and removes verified hooks and user MCP entries and lists [manual steps for missing harness commands](#local-team-connections). Then it removes the binary, routr's own skills (above), `~/.cache/routr` (including the default dash page) and `~/.local/state/routr` (sockets
and locks, worker state, team messages and the OpenTelemetry launch index). It reports a running OpenTelemetry sender. A request already in flight can finish within its 10 s
timeout, under the consent in force when it started. The sender checks the uninstall lock before each request and
state write and cannot recreate removed queue folders. A removal race can report FAILED with ENOTEMPTY: a second
uninstall finishes it. On Windows the binary stays for removal after that sender exits, about a minute.
Uninstall keeps `~/.config/routr` (config and keys) and `~/.local/share/routr` (the ledger, telemetry's install
id and worktrees made by headless or terminal launches) unless `--purge`. It removes nothing, and says what to run, while a
worker's run folder is still there, wherever that worker runs (a headless worker's holds its reports, and while it
runs, its holder is the routr binary):
`routr cleanup --worker <name>` finishes each with its checks, and a run folder a launch did not finish writing is
named by its path for you to look at. With `--purge` it also removes nothing while anything but empty folders is
under `~/.local/share/routr/worktrees`, including worktrees made by headless or terminal launches, since removing that
folder would delete it unchecked: `routr cleanup --cwd <path> --path <path>` finishes a worktree and keeps
uncommitted work, or a plain uninstall keeps it. A folder it cannot read stops it too: unreadable is not empty. Both
checks run again just before anything is removed, under a lock a headless launch looks at after it reserves its run
folder, so a launch that starts meanwhile either backs out or is seen. routr's state folder, which holds that lock,
is emptied last, the lock released only once the rest of it is gone; a worker launched after that keeps the folder,
and so does the empty reservation of a launch that backed out after the sweep: uninstall says so instead of removing
it. An uninstall lock whose owner has exited (an uninstall that was killed) stops nothing: launch, its stored state,
registration and OpenTelemetry export go on as if it were not there. A later uninstall checks ownership again under the
lock guard before taking over.

## routr's folders somewhere other than your home folder

Set `ROUTR_HOME` to a full path, and routr keeps its own four folders under that folder in place of your home folder:
`.config/routr`, `.cache/routr`, `.local/share/routr` and `.local/state/routr`, under the same names. Wherever this page
says `~/.config/routr` and the rest, read that folder for `~`. It is for a test that must not touch your settings,
ledger or workers, and for a second, separate routr setup on one machine. What that means:

- **Only routr's own folders move.** A harness still signs in from your home folder, or the folder its own variable
  names. Skills are installed where harnesses read them, and the binary is where it was installed: both are shared
  with a routr run without the setting.
- **A new folder starts empty.** No settings, no saved decision provider key, no ledger, and telemetry and
  OpenTelemetry export off, until you set them up there or copy them in. routr makes the folders when it first writes
  to them, with the permissions this page gives for each. On Windows, where this page says a file takes the access
  your home folder gives, a file under that folder takes the access that folder gives.
- **Each has its own workers.** A worker launched under one set of folders is listed, waited for, sent to, stopped and
  cleaned up only by commands run with the same setting.
- **A value routr cannot use stops it.** Unset or empty means your home folder. Any other value that is not a full
  path stops every command before it reads or writes anything, with one line on stderr and exit 2: routr never falls
  back to your home folder. Not a full path: a relative path, `~/…`, one with a control character, one with `..` in it
  (routr would drop `x/..` as text where the file system follows a link at `x` first), and on Windows one that does
  not start at a drive or a share (`\routr` is a folder on whichever drive a process is on). `--help` still prints.
  `routr statusline`, the detached OpenTelemetry sender and the team hook a harness runs itself read, print and
  write nothing, so a session started with such a value keeps working and joins no team. Its team tool server does
  the same when the harness hands it the value. Codex starts that server without it, so the server
  looks for an existing lead in the default store: a session that joined only under `ROUTR_HOME`
  has no tools there and uses routr's shell commands. One form still runs: the
  program in a terminal worker's own terminal, which finds its record by the path launch gave it and uses none of
  these folders, since its environment is the core's and not your lead's.
- **Workers routr starts get it.** A headless worker inherits it. A worker in a herdr-core terminal has it saved in its
  record with its config locations, checked again on each load: where the record has since come to hold a value
  routr would refuse, the worker is not started, and its terminal says so. A pane that launch splits is given it in the split. So a routr command a worker runs reads the
  settings and writes the ledger its lead's does. An existing pane (`--pane`) keeps what its shell has, and launch
  warns that it passed none. When your lead does not set it, a pane worker has whatever herdr's server has, and a
  terminal worker has none, whatever the core has: its routr commands use the default folders, which are your
  lead's when the core runs with the same home folder.
- **The folder is not hidden.** `start.env` and the split command launch prints show it as `<forwarded>`, as they show
  a config location. It is no secret, and is printed wherever routr prints a path inside it: a worker's run folder,
  a terminal worker's prompt file, the settings file. A pane's `screen` shows it when the pane printed it.
- **The statusline.** Claude Code runs `routr statusline` in its own environment. A Claude Code session started
  without the setting writes its usage snapshot under your home folder, where a routr run with the setting does not
  read it.
- **Updates.** The daily job keeps its once-a-day stamp, its lock and its result in the cache folder, so each set of
  folders checks, and sends what you turned on, for itself. All of them update the one binary, so a second lock, held
  while one updater changes it, is always `~/.cache/routr/binary.lock` in your home folder. While another setup's updater holds it, an update here changes nothing: `routr update` says
  another update is running, and the daily job leaves it to that one: it still stamps its day, and its result says
  it looked for no release. Where that file cannot be written, `routr
  update` says so and changes nothing.
- **Skill installation.** The skills are shared too. Their install lock stays in your home folder at
  `~/.local/state/routr/installing`, beside the uninstall lock, so uninstall can see it across setups.
  If writing a skill fails, routr still checks the eligible hooks and local MCP entries.
- **Uninstall.** `routr uninstall` removes nothing while `ROUTR_HOME` is set, and says to run it without: it removes the
  one binary and the skills, and its check for workers reads the folders under your home folder. Run without it,
  uninstall never looks in a folder `ROUTR_HOME` named. So it does not see a worker still recorded there, and removes
  the binary that worker runs on; a launch there does not wait for it; and a skill link in the skills folder of an
  extra account that only the settings there name stays. Finish each worker there with `routr cleanup --worker` under
  the setting first, start none there while uninstall runs, then remove what routr made under that folder yourself: `.config/routr`, `.cache/routr`,
  `.local/share/routr` and `.local/state/routr`.
- **Fixed text.** Help, and a few sentences that name a default place (`~/.config/routr/config.json`), say the home
  folder's path whatever the setting. `routr doctor --verbose` prints the settings file's real path.

## Processes and platforms

Detached background work starts routr's own compiled binary, or its source entry resolved from the module that starts its processes.
It never restarts the script that happened to import routr.

routr runs on macOS, Linux and Windows. It starts every process directly, never through `sh`, and with no Unix-only
paths (on Windows a `.cmd` or `.bat` file that is not an npm shim can only start through `cmd.exe`, so it does). The binary does not load a `.env` or `bunfig.toml` from the folder you run it in, so routr does not use a
project's `.env` itself or pass it to the harness commands it runs (sign-in status, usage reads and the read of what a session used). Variables already
in its environment, exported in your shell, still reach them. A worker that `routr launch` starts in a herdr pane runs
in that pane's own shell, which loads what that shell is set up to load: herdr's `agent start` types the harness's
command there, and routr types a folder change or an extra account's folder first when the launch calls for one. A headless worker is started directly, with
routr's own environment (so no project `.env` either). A worker in a herdr-core terminal is started directly by routr's
runner, with the environment "Workers in a herdr-core terminal" sets out. All process starts use shared platform defaults, which hide
the console on Windows (but a terminal worker's own, which is the one you see) and resolve a command as the shell would, starting an npm `.cmd` shim's script directly.
Harness reads and headless turns use the shared environment filter, which removes
herdr's pane variables, herdr-core's terminal variables, the harness lead session names in the
[harness record](harnesses.md#rules-that-hold-for-every-harness) and the trace-context
carriers, preserving sign-in, provider and configuration settings; a headless turn gets the worker marker and the carriers
saved at launch ("Trace context", below) and, for an extra account, its folder variable ("More than one account of a harness", above). A terminal worker's runner supplies the same filter first. A test inventories process starts: each supplies that filter or names an exact
exception for a non-harness process. Herdr clients and routr's `hc` and `herdr-app` calls keep their environment to find
their session. The filter also removes variables that select Git's repository, worktree, index or object
store so a worker's commits go to its own checkout. Git transport, author and global settings stay.
In a pane, routr types commands for that pane's own shell (POSIX `sh`, PowerShell or cmd), as you would. A folder
path typed into a shell reaches it exactly (in PowerShell, curly quotes as well as `'`), or is refused before anything
is typed: cmd expands `%` and `!` even inside quotes, so a cmd shell is never given a path holding either, and routr
says to use another folder or PowerShell. herdr types a harness's own command into a PowerShell or cmd pane itself,
escaping only the plain `'`, so a command that would hold a typographic quote in a folder path is refused there too.
fish reads a backslash before another backslash or a quote as an escape even inside quotes, so in a fish pane a path or
command holding one, or ending in a backslash, is refused as well. Follow-up commands have exact `argv` and a
common-shell `command` only for the documented safe alphabet and an unquoted, non-assignment executable; otherwise
`command` is null. Instructions and templates are marked `kind: "do"`, never runnable.
Unsafe template values become placeholders for the lead to fill, never expanding shell text. Execution history stays
display only, with prompt lengths instead of prompt text.

An effort for a Grok Build worker reaches it in its environment, and through no settings file: `GROK_CONFIG`,
Grok Build's own overlay on its settings for one process, holding the effort alone. routr keeps the level with the
worker's own record, to give the same one to each later turn. routr does not use Grok Build's
`--effort` flag, because with a screen that flag saves the level and the session's model as your defaults in Grok
Build's settings file. The overlay replaces a `GROK_CONFIG` of your own for that worker only; your Grok Build settings
file is not read, written or made by routr. A pane that already exists gets no effort: launch says so, and the run's
row holds none.

## Headless workers

Outside herdr, `routr launch` starts a Claude Code, Codex, Grok Build, Antigravity or Kiro worker headless: Claude Code's own `-p`
stream-json mode, Codex's app-server, Grok Build's `-p` stream-json mode (one process a turn), Antigravity's `--print` stream-json mode, or Kiro's ACP mode, on your sign-in, held by one routr process of its own (its holder).
`--pane` and `--direction` are refused outside herdr. In a herdr-core terminal launch runs the harness interactively
instead (next section). What a headless worker means on your machine:

- **Its watch terminal.** `routr watch` follows a worker from any terminal, and reads and changes nothing of it. In a
  herdr-core terminal it also reports the worker's status with OSC 7501: its state and its harness's name, nothing of its
  text. Launch opens no watch terminal of its own: in a core terminal every harness runs interactively instead.
- **Its worktree.** With `--worktree <branch>`, launch makes the worktree with git (`git worktree add -b`), under
  `~/.local/share/routr/worktrees/<repository>-<hash>/<branch>` (`/` and `\` in the branch become `-`), on a branch
  that must not exist yet, from `--base` or the checkout's HEAD, and copies the `--copy` files and folders in from
  `--cwd`, never through a link and never over a file the worktree has. When no holder could have started, launch
  removes the copies, the worktree (through cleanup's checks) and its branch while that still points at the commit it
  started on, as it does the run folder; what it cannot remove is a warning. When git did not make the worktree, a
  branch of that name is left alone and said: it may be another command's. When it keeps the run folder (the holder
  is starting or does not answer), it keeps the worktree too. `cleanup --worker` removes the worktree with the checks
  of `cleanup --worktree`, through git, and only while it is still the folder launch made, on the branch launch
  made: a worktree removed and made again at that path, or a folder there that git does not list as a worktree, is
  kept, with the worker's record. A copy taken from a subfolder `--cwd` is compared with the main checkout's file at
  the same path, so cleanup may keep it as the worker's. It cannot see a command the worker started that left
  the harness's process group or detached itself (on Windows, anything once the harness has ended), and removes the
  worktree anyway: it says so in `warnings`.
- **Where it lives.** Each worker has a run folder, `~/.local/state/routr/workers/<name>`: the worker's settings
  (kind, model, effort, folder, optional subagent model and effort fallbacks; never the brief, and of the environment
  only those explicit fallbacks and the trace-context carriers launch passed,
  within routr's limits: "Trace context", below), the holder's state (turns, their outcomes, the
  last tool's fixed name, the session id, and for Antigravity the token counts its output gave when each turn finished, with the conversation's id), a random secret, one file per holder generation, which turns `wait` has
  reported, and each turn's report. On macOS and Linux the folder is made 0700, and the secret, the settings and the
  reports 0600 (checked by the tests). On Windows it takes the access your home folder gives; routr sets and checks no
  access rules there, and access from another account is not measured. The channel's socket is in
  `~/.local/state/routr/s`. A name is taken by making its folder; launch refuses a name whose folder exists until
  `cleanup --worker` removes it. A checked folder removal attempts to close the linked row under
  the rules in "What routr writes." It takes timestamps from the holder's `finished`, `failed` and `stopped`
  turns and accepted send times from the folder, subtracting the messages a stop reports it dropped. Wait keeps
  its notices in the run folder.
- **The brief and your messages** go from launch or send to the holder over the channel, and from the holder to the
  harness on its standard input (Claude and Antigravity: a stream-json message; Grok Build: the message as its whole input; Kiro: its ACP `session/prompt`; Codex: the app-server's `turn/start`
  and `turn/steer` requests): never in a process's arguments. One over 3 MB is refused. routr writes no copy of them to disk; the holder keeps a message in memory
  only until it hands it over (Grok Build, Antigravity and Kiro: until the running turn ends). What it keeps of the worker's text is each
  turn's report: text kept from the harness for that turn, up to 1 MiB. Kiro's report keeps the text after its
  last tool call. A report can quote the brief or anything else the worker saw. Reports stay, owner-only on macOS and Linux, until `cleanup
  --worker` removes the run folder; commands print their paths, never their text, and they never reach the ledger or
  telemetry. The harness keeps its own session history as it always does. Its error output is not read. A tool is shown
  by its name only when it is one of the harness's own (Claude's tools, Codex's item types, Antigravity's tools, Kiro's tool kinds, the Grok Build tools routr lists); an MCP server's tool is
  `mcp` where the harness marks it as one, and any other `other`.
- **Kiro's permissions.** Kiro runs with `--trust-tools=*`, as in a pane (in a core terminal, on its V3 screen, which ignores
  it, `--trust-all-tools`), and routr tells it at `initialize` that it
  reads and writes no files and runs no terminal for it. A request Kiro makes of routr (a permission, for one) is
  declined with a JSON-RPC error. None came in the one measured protocol run, so what Kiro does after a decline is not
  measured.
- **Codex's permissions.** Codex runs with `approvalPolicy: "never"` and `sandbox: "danger-full-access"`, what
  `--yolo` is in a pane. Unlike a pane, a hook you have not trusted in Codex does not run: its app-server skips it,
  silently (measured). A request Codex makes of routr (an approval, a question, a tool call) is answered with a
  JSON-RPC error, which declines it; none came in the measured runs, so what Codex does after a decline is shown only
  with a stand-in app-server in the tests. A message Codex was handed and did not answer before it ended is reported
  as not known, and never sent again on its own.
- **The channel.** Both sides prove the run's secret before any text crosses. On macOS and Linux it is a Unix socket
  in an owner-only folder; a home whose socket path would exceed the system's limit (103 bytes on macOS, 107 on
  Linux) is refused before launch writes anything. On Windows it is a named pipe, and Windows' default security lets
  other local users and anonymous logons open it for reading: the handshake is what keeps them out (measured: a reader
  got only a fixed error), not the pipe's permissions. Not tested: another local account, a remote client.
- **What it starts.** The holder starts the harness (`claude`, `codex app-server`, `grok -p`, `agy --print=`, or `kiro-cli acp`) in its own process group
  (POSIX), in the worker's folder (its worktree, or `--cwd`), with herdr's and the lead's session variables removed,
  and records that group before the task goes in. It exits once the harness has. On macOS and Linux, `stop` sends
  SIGTERM to that group, then SIGKILL to the group two seconds later if the harness itself has not exited, and waits
  up to six seconds for it. Claude ends its tool commands, which run in groups of their own, on SIGTERM; they can
  survive a SIGKILL of Claude, and routr cannot see those (measured). Grok Build's daemon and a shell command of its turn, in groups of their own, ended
  with it on SIGTERM and on SIGKILL, in the one run of each measured (`docs/harnesses.md`). How Codex's, Antigravity's and Kiro's commands take SIGTERM and SIGKILL
  is not measured. Once the harness has gone, anything still in its group is not signalled again (its id may be
  another group's by then). On stop, and before it resumes with a queued message, routr looks at the group again for
  up to two seconds, as something of a harness may still be exiting just after it closes. Anything left then: stop says `still_exiting`, and the group stays recorded, so resuming and cleanup refuse
  until it is empty. On Windows it runs `taskkill /T /F` on the harness, or ends the harness alone if that fails. A
  command that detaches itself is not seen. Limit: once a recorded group has emptied, an unrelated process group
  given the same id later blocks that worker's resume and cleanup until it ends.
- **What it cannot see.** If the holder itself is killed, its Claude keeps working until its next output fails
  (measured on macOS, in a prototype of the holder, not through routr's own); on Windows the measured stand-in harness ended with its holder, and a real Claude has not been
  measured there. What a Codex app-server, Grok Build, Antigravity or Kiro does when its holder dies, mid-turn or not, is not measured. On macOS and
  Linux, routr then reports the worker `lost`, and names the process group it recorded while that group still has
  members, as it does when a tool command outlives the harness. Either way it refuses to resume or remove the worker
  until that group is empty, and it never stops a process by a saved id. A queued send lost with the holder
  without a stop still counts as a round. A turn lost with its holder (`no_finish`) and a message that never
  started a turn (`not_started`) have no end time in the ledger. A lead started inside an SSH session on
  Windows loses its workers when that session ends (sshd's job object closes every process in the session;
  measured). On Linux, a worker outlived an SSH logout with Ubuntu's defaults; with logind's `KillUserProcesses=yes`
  it would not (not measured).
- **Sandboxes.** A lead's sandbox carries over to what it starts. launch refuses when it can see one, and so does
  a send that must start a new holder; a send to a running worker goes over its channel as usual. routr sees a
  sandbox that names itself in the environment (Claude Code's Bash sandbox, Codex's on macOS). One that names
  itself nowhere (Codex's on Linux) shows in what it does: launch says it runs inside a sandbox or cannot write
  routr's state folder, and `wait`, `workers` and `stop` warn when a worker's channel refuses them while its
  process is there or out of their sight. On macOS and Linux a refusing channel reads as `lost` only when the
  worker's own process is gone: it was started in another start of the machine, by the identity the system gives
  each one, or no process has its id, as seen from the process namespace it started in. Otherwise the worker is
  `unreachable` and may be running. What that leaves:
  - a worker that died without saying so and whose process id another program has taken since, with no restart
    of the machine, stays `unreachable` until that program ends; one started in another process namespace (a
    container) that is gone stays `unreachable`;
  - whichever of the two, the start of the machine or the process namespace, the system did not give is left out
    of the judgement, so on Linux a worker whose namespace could not be read still reads as `lost` from inside
    Codex's sandbox;
  - a worker started by a routr from before this guarantee reads as before on macOS and Linux, `lost` whenever
    its channel refuses, until it ends;
  - on Windows, where no such sandbox was measured, a refusing channel reads as `lost`.
- **Sign-in.** launch and a send that starts a new holder check the harness's sign-in first, as every launch does.

## Workers in a herdr pane

Inside herdr (`HERDR_ENV` is `1`), `routr launch` runs the harness in a pane, and the lead follows it with `routr
wait`, `routr send` and `routr stop`, which use herdr's own commands; its screen is still read, and its questions
answered, with herdr (`herdr agent read`, `herdr agent send-keys`). The record, the turn count and the checks below
are tested against a simulated herdr, and the path was run with a real harness on macOS (`docs/harnesses.md`, "What
routr reads from herdr about a pane worker") and on Windows ("Claude Code workers in herdr panes on Windows"). Of the
harnesses only Claude Code was run through all of these commands in a pane. What that means on your machine:

- **Its record.** A launch that opened a pane and left it, started a harness in a pane, or sent it a task writes a
  worker record in a run folder, `~/.local/state/routr/workers/<name>`, as for every worker: the worker's settings,
  the pane's id, herdr's id for the terminal in that pane (`pane get`'s `terminal_id`, read before anything is started
  there and again as the record is written), whether routr opened the pane, the herdr session's socket path
  (`HERDR_SOCKET_PATH`, when set), the session id launch started the harness under (Claude Code, Grok Build), and a worktree launch made. Never the brief. When herdr gives no terminal id, gives
  another the second time, or the folder cannot be made, launch writes no record and says so: that worker is followed
  by its pane, with herdr, as every pane worker was before.
- **Whose pane it is.** The worker is that terminal, in that herdr session. Before `wait`, `send`, `stop`, `workers`
  or `cleanup --worker` does anything, it asks herdr for the agent in the recorded pane (`agent get`) and compares the
  terminal id. herdr names an agent by the command it runs, so routr starts Grok Build there as herdr's kind `grok`, and takes
  an agent herdr names `grok` or `cursor` as that harness. When the terminal id differs or no agent is there, it finds the terminal in herdr's pane list: in another pane, the
  worker is followed there; in none, the worker is gone, and routr touches no pane. A command run outside herdr, or
  in a herdr session with another socket path, is told the worker cannot be seen from there, and does nothing. A pane
  now running another harness is not acted on, nor an agent herdr names no terminal for. herdr not answering is never
  read as the worker being gone. Each action is one look for the terminal and then one `herdr` command, and cleanup's
  shared paths are given the terminal and check it at their own last look. Limit: herdr's commands take a pane, not a
  terminal, so a pane that changes hands between that look and the command after it is not seen; routr narrows that to
  the time between two commands and cannot close it.
- **Turns.** herdr does not count turns, so routr does, in `pane.json` in the run folder: one is owed once launch or
  `routr send` handed something over and herdr saw the agent take it up, and has ended when a wait next reads the
  agent idle. A turn routr did not start (a prompt you sent with herdr, something typed into the pane) is reported too:
  herdr numbers an agent's state changes (`state_change_seq`), and an idle agent whose number has grown since routr
  last noted it has worked again. routr notes it at each turn it counts, at launch when the agent sat idle then, and
  otherwise at the first wait that reads it idle, so a turn started without routr before any of those is not seen.
  Several such turns between two waits are reported as one. What herdr reads
  wrongly, routr reports wrongly: an agent herdr calls idle while it still works is reported as finished. Wait
  records the time it observed the turn and marks a turn `outside` only when it can tell routr did not start it.
- **Messages.** `routr send` gives herdr the message once (`agent prompt`, waiting until herdr sees the agent working
  or at a question). It types nothing into an agent at a question. When herdr does not see the agent start, the answer
  says whether it took the message is not known, and routr never sends it again. A message is at most 30,000 bytes. The message is an argument of the
  `herdr` command routr starts, as a pane launch's task is, so the system's process list holds it while that command
  runs. The observation of a confirmed send holds its time, whether the lead called it a fix, and the lead's call
  and reason, never the message.
- **Stopping.** herdr has no way to end what runs in a pane but closing it, so `routr stop` closes the pane, and its
  screen with it. Only a pane routr opened: for one you named with `--pane`, stop refuses and says how to close it.
  A successful stop notes the end; cleanup closes the linked row when it removes the
  record, under the rules in "What routr writes."
- **Cleanup.** `cleanup --worker` refuses while herdr reads the agent working or at a question, or in a state it
  does not name. With a worktree whose workspace holds the worker's pane, it removes the worktree through herdr with
  cleanup's own checks, which closes the workspace and its pane, and keeps worktree, pane and record when a check
  fails before the removal. A removal that then stops part-way can have closed the workspace and its pane; the
  record stays, so a later `cleanup --worker` can finish it, and that run keeps the branch. Otherwise it closes a pane routr opened, as `cleanup --pane` would (never while a command runs in its shell),
  and leaves one you named as it is, said; it refuses when leaving that pane would mean removing the worktree its
  harness runs in, and when herdr does not say which workspace the pane is in. Then it removes the run folder.
- **Workers using the folder.** Inside herdr, cleanup of a worktree by branch or path counts a pane worker whose
  record names that worktree or working directory unless it can identify a different herdr session. An uncertain
  session still counts. Cleanup refuses if it cannot verify a worker's session or terminal, if the matching records
  change during its checks, or if a terminal is outside the worktree's workspace and would be left running.
  After closing a pane with `cleanup --pane` or removing a worktree, cleanup removes the matching worker records
  of this session only while they still match the records it checked.
- **At the same moment.** Two waits on one worker can both report the same turn, as for every worker; and two
  `--pane` launches finishing the same stopped launch can both send its task: run one.
- **Names.** A pane launch takes its `--name` before any pane is opened, by making the run folder, and gives it back
  when it leaves no record; it is refused while the name is another worker's. A pane
  worker's record gives way only when herdr shows its terminal gone or its harness ended and no worktree launch made
  for it is left on disk (one with a worktree left is finished with `cleanup --worker` first), or when the launch is for
  the pane it runs in (`--pane`: finishing a launch that stopped at a question, or giving its agent a new run): that launch keeps what the earlier one
  recorded about who opened the pane and its worktree, replaces the earlier launch session and place with its own
  (an unnamed wait by another lead stops watching it, but for a launch that lands in the moment between one of that wait's checks and what it then writes: its count of
  the pane worker's turn, its mark of what it reported), and the session id that one started the harness under only
  where that launch had handed over no task. A launch that adopts an agent in any other case takes that id out of
  every pane worker's record naming the agent's terminal (every pane worker's record, where herdr names no terminal
  for the agent), and sends its task only once it has: a session two runs worked in is neither's to be counted by.
  A record it cannot read, or whose lock another command holds, stops that launch with nothing sent. A worker whose launch stopped at a question before any task
  was submitted, and that has been sent nothing since, also gives its name to a fresh launch into the same folder
  while its harness sits idle or has ended, or its pane is gone (launch's own next step where the pane cannot be reused): the new record
  keeps the worktree, and launch says the earlier pane is left for you to close. Where that harness still sits in
  it under the worker's name, launch asks herdr to take the name off that agent, since herdr gives a name to one
  agent at a time, and changes nothing else of it. Launch says when herdr did.
- **A wait with no names** checks the team owner first on every backend, then the launch session for a worker outside the team.
  A pane worker also needs the same herdr session for an unnamed wait. For records without a lead session,
  the fallback place is the launching pane's id and 12 hex characters of a hash of the session's socket path.
  A pane worker without either identifier and a record routr cannot read are checked from any place.
- **What it cannot see.** A command the worker started that outlived its harness; a pane you closed yourself (the
  record stays until `cleanup --worker` removes it, or, when no worktree of it is left, the next launch under that
  name); and whether a pane you named
  with `--pane` holds anything besides the worker.

## Workers in a herdr-core terminal

In the Herdr app, or with `HC_TERMINAL_ID` set and `HERDR_ENV` not `1`, `routr launch` runs the harness interactively in a
terminal of herdr-core. The lead follows it with `routr wait`, `routr send` and `routr stop`, which use `hc`; reports
and questions are still read from the terminal with `hc read`. This path has been run with a real harness on macOS;
Windows is not measured. What that means on your machine:

- **Which lead.** Launch checks that `HC_TERMINAL_ID` names a live terminal by address. It reports that address
  and the space identifier locally in `lead_terminal`. A valid address can still belong to another lead. A session
  with a foreground shell draws a warning, as does a worker whose first startup reading fails to confirm its
  parent or space. Launch never guesses another lead from the working folder or focus. Use the verified address
  for launch and for waits that need to match by place. Changing a tab's space does not change its parent or the saved launch place.
- **What it asks of `hc` and `herdr-app`.** `hc get` of your terminal, for its address and its app space; `hc run --bg
  --json` with `--name`, `--cwd`, `--parent`, `--outlive-parent` and `--no-notify`, and, when your terminal has a `herdr.space` label,
  that label and a `herdr.tab` label, and always a `routr.worker` label holding the id of the worker's record;
  `herdr-app do tab.rename` to name the tab for the worker; `hc get` while it starts; and at cleanup `hc get`, `hc kill`
  and `hc rm`. `workers`, and each look by `wait`, `send` and `stop`, use `hc get <terminal> --json`; send then uses
  `hc send <checked address> <message-file pointer> --json`, and stop uses `hc kill <checked address>`. The address is
  used only after the terminal's `routr.worker` label matches the worker record's id. Their answers are checked against
  core's schema, and never reach output as text. If `hc` refuses your terminal, nothing is written; if it refuses the
  new terminal, launch removes what it made. If it does not answer then, a terminal may be there, so launch keeps what it
  made, and `cleanup --worker` finishes it.
- **Its run folder and worktree.** As a headless worker's ("Headless workers", above), under the same names, and with
  `--worktree` the same git worktree and `--copy`. The record also holds, as the place the launch was run from, your lead's terminal as its environment names it (`HC_TERMINAL_ID`) and 12 hex characters of a
  hash of its core's socket path (never the path). An unnamed wait uses this place when the record has no
  lead session. It also holds `backend: "terminal"`, the terminal's address and
  name, and the config locations below.
- **The prompt file.** The whole prompt (launch's opening, your task and rules, the closing line) is written to
  `prompt-<id>.md` in the run folder (`<id>` the worker record's), 0600 on macOS and Linux in a 0700 folder (on Windows it takes the access your home folder
  gives), for the worker to read. It is never in a process's arguments: the first message says only where the file is.
  The terminal arguments hc keeps are `routr workers --run <run folder> --id <id>`. `cleanup --worker` removes the
  file with the run folder, and a stopped launch that removes its folder removes it. It stays there while the worker's
  record does. A harness keeps its own session history as it always does, which holds what the worker read. `prompt_chars`
  counts it; no command prints it.
- **Message files.** Each message `send` tries to hand over, a fix or not, is first written whole, including routr's report
  reminder, to a new `message-<id>.md` in the run folder, 0600 on macOS and Linux in its 0700 folder. hc receives only
  the path in a fixed pointer sentence, never the message. The file remains beside the worker record, also when hc then refuses, until
  `cleanup --worker` removes the run folder. `send.json`, under the same permissions, keeps the hc turn the latest
  accepted send started (when it could be written) so an immediate `routr wait` does not take the turn before it for this one.
- **No screen.** The harness has the pointer to its task from the moment it starts, so as in a pane once a task is sent,
  launch reads no screen and returns none: `screen` is a fixed sentence saying it is withheld, whether the worker stopped
  at a question or ended. The lead reads the terminal with `hc read`. routr answers no question.
- **The runner.** The program in the terminal is routr's own, `routr workers --run <run folder> --id <id>`: launch passes the folder
  by its path, as the terminal's `HOME` is the core's and may not be your lead's. It checks the record's id there, starts
  the harness directly on that terminal, stays until it exits, passes on the hangup and terminate `hc kill` sends, writes
  `run.json` beside the record (its own pid, the harness's, the times, the exit code or signal, the record's id, the
  session id it gave the harness, nothing of its text), and exits with its code. It starts one harness per worker, and
  refuses a second start. Status goes from the harness to core directly.
- **Its session id.** For Claude Code the runner makes a new id and passes it with `--session-id`, and for Grok Build
  with `-s`: each starts a new conversation under that id. For Codex and Antigravity routr reads the harness's
  own session files to find the one session holding the worker's first message (a Codex rollout's head, at most 2 MB of
  each written since the runner started; Antigravity's transcripts' first lines). A Codex session whose own record
  names the one it came from (a subagent's, a fork) is left out: it can hold a copy of that message. routr keeps only that id, in
  `session.json` in the run folder. Of what it reads there, only that session id is ever shown (`session`) or exported
  (`gen_ai.conversation.id`); no message text is printed, logged or sent.
- **Its environment.** The base is the terminal's own, which is the core server's, not your lead's, through the same
  filter as every harness start, so a lead's identity a core picked up from the shell it started in is removed. Then the
  terminal's own `HC_TERMINAL_ID`, `HC_TERMINAL_SOCKET` and `HC_SCOPE`, so an `hc` command the harness runs names its own terminal. Then the worker marker and what
  launch saved: the checked trace-context carriers; exactly `CLAUDE_CONFIG_DIR`, `CODEX_HOME`,
  `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME`, `XDG_CACHE_HOME` and `ROUTR_HOME` when your lead has them set (the first six choose which
  sign-in a harness uses, and the last where a routr command the worker runs finds routr's folders; each is checked again on load, and shown as `<forwarded>` in `start.env`, never its path there, though a path inside the `ROUTR_HOME` folder, such as the run folder's, is printed as it is); an extra account's folder variable, in place of your lead's ("More than one account of a harness", above); and the subagent defaults. Nothing else of your lead's reaches it, and no
  key or token is saved. Keys and tokens a worker uses come from the core's environment, as a pane's do from herdr's
  server. A harness config location the core has and your lead does not set stays the core's, and so does `HOME`: a harness finds
  its sign-in under the core's `HOME` unless a config location says otherwise. `ROUTR_HOME` does not: one your lead does
  not set is removed, so the worker's routr commands look in the default folders, where your lead's look and the
  worker's record is when the core has your lead's home folder.
- **`cleanup --worker`.** It refuses while `hc` says the worker is `working` or `blocked`, when `hc` does not answer, and
  when the terminal at that address does not carry the record's id in its `routr.worker` label: an address and a name can
  be another terminal's on another core, so it ends only its own, and keeps everything. Otherwise it ends the terminal with `hc
  kill` (hangup, then terminate, then kill: core's), and removes it with `hc rm`; one that stays is a warning. Then the
  worktree goes through the checks of `cleanup --worktree`, and when one fails, the worktree and run folder stay, though
  the terminal has gone.
  When `hc` does not find the terminal and the runner has recorded no end while its process id is alive, it may be in a core
  this `hc` does not reach, so cleanup refuses; it only looks at that id, and an unrelated process given the same id later
  blocks that cleanup until it ends. What a worker started that left the terminal is not seen.
- **`wait`, `send` and `stop`.** Wait notes each newly reported turn and the first lost notice
  in the run folder. A confirmed send adds its time. Stop checks the worker label before ending the terminal and
  notes the end on success. Cleanup closes the linked row when it removes the folder. `watch` points to hc,
  and `workers` lists the worker.
- **Sandboxes and sign-in.** As headless: launch refuses from a lead's sandbox it can see, and checks the harness's sign-in first.

## Worker marker

routr sets `ROUTR_WORKER=1` on each headless harness start, including a resumed worker, on the harness in
a herdr-core terminal and on the shell of a pane it splits. Beside it go the worker's name
(`ROUTR_WORKER_NAME`) and its record id (`ROUTR_WORKER_RUN`), and no session ID. All three are set
even when the lead ID is unknown or the trace carrier is full. A team launch also supplies
`ROUTR_TEAM_PROJECT`, the digest of the lead's Git project. The marker alone grants no access. The name
and id are what a worker's team commands go by ([worker participation](#worker-participation)).
routr starts interactive Codex workers with `--no-daemon` so their hooks run outside the shared server.
routr leaves existing panes alone. A split shell can keep the marker after the worker exits, and later processes
can inherit it. A harness may also start hooks from another environment. Neither presence nor absence proves
who started a session.

## Trace context

routr hands on the OpenTelemetry context carriers it finds in its own environment, `TRACEPARENT`, `TRACESTATE` and
`BAGGAGE` (W3C trace context, as OpenTelemetry's "environment variables as context propagation carriers" names them),
and names in `BAGGAGE` the session that launched a worker and the worker itself, so a tool that reads OpenTelemetry
context can link a worker to the session that launched it:

- **Export off: as found, but for two `BAGGAGE` members.** `TRACEPARENT` and `TRACESTATE` are passed exactly as routr
  found them, without parsing or generating context; `BAGGAGE` is passed with the two members below set. Names match
  the platform (any case on Windows); an empty one is absent. This forwarding makes no network call.
- **`BAGGAGE` names the lead and the worker.** Whether export is on or off, a launch that starts a worker with
  carriers sets two members in that worker's `BAGGAGE`: `gen_ai.conversation.id`, the lead's session id, and
  `gen_ai.agent.name`, the worker's name. The session id is the one routr's own launch span carries: the lead's harness
  environment where routr reads one ([OpenTelemetry schema](opentelemetry.md#parentage-and-workers) lists which), else
  the `--lead-session` given. routr's knowledge of the lead wins: an inherited member with either key is replaced, so a
  worker that launches its own workers names itself and its own session, not its lead. Every other inherited member is
  kept as it came, in its order, with its properties, after routr's two. When routr knows no lead session id, it sets
  no conversation member, and an inherited one, set by hand by a lead, passes through unchanged; routr cannot tell
  whether that value names the session that launched the worker. Both values are written as they are: a session id
  routr accepts and a worker name hold only characters W3C Baggage allows in a value. routr cannot see whether a
  harness or a recorder reads `BAGGAGE`, or whether the worker's own shell changes it (below).
- **Export on: launch parentage.** A valid inherited W3C `TRACEPARENT` parents routr's command span. An invalid or
  absent parent starts a new sampled trace and drops inherited `TRACESTATE`. A recorded launch hands its own span
  as the worker's `TRACEPARENT`; valid-parent `TRACESTATE` remains unchanged and `BAGGAGE` is named as with export off.
  An unsampled parent produces no traces, logs or launch index and keeps its carriers as export off passes them. With export on, commands still queue
  headroom observations regardless of trace sampling. Both process off switches preserve export-off forwarding.
  [OpenTelemetry schema](opentelemetry.md#signals) lists every sent field.
- **Which workers get them.** A headless worker gets them on every turn, a terminal worker from its runner, and a worker in a pane `routr launch` makes
  gets them as that pane's shell starts (herdr's `pane split --env`): a pane beside yours, or the pane in a new
  worktree. For a worktree, launch splits the pane herdr opened with the worktree and closes that first pane, because
  herdr's worktree create takes no environment. A worker in an existing pane (`--pane`), and an agent already running
  there that launch adopts, get none: that pane's shell, or that agent, already started with its own environment, and
  routr never types a carrier into a shell, so this launch does not name such a worker or its lead in its `BAGGAGE` either. When
  carriers or a generated launch span are present, launch says which context it did not pass, and why. A pane routr split earlier already has them in its shell, the two `BAGGAGE` members of the launch that split it among them, so a `--pane` rerun into it is not left without them.
- **Never the herdr server's.** A pane herdr makes starts from the environment herdr's server started with, which can
  hold a trace context from another session. So every pane launch makes gets all three names: the value routr passes,
  or an empty value for each one it does not pass, absent or withheld. OpenTelemetry treats an empty carrier as
  absent, so a worker in such a pane gets exactly routr's context, or none.
- **Not for harness reads.** routr's own reads of a harness (sign-in status, usage, model lists, what a session used) get no carrier. Every detached routr job also starts with the trace carriers,
  lead-session variables and herdr pane variables removed; background usage refreshes emit no spans. Headless holders emit completed turn spans only when export permits them.
- **Limits.** routr passes a carrier only when every character is printable ASCII or a tab, and it is at most 512
  bytes (`TRACEPARENT`, `TRACESTATE`) or 8192 (`BAGGAGE`). This is routr's own limit on what it hands on, not the W3C
  grammar. One outside it is not passed, and a warning names it, never its value; the others still go. With export
  on, a sampled launch replaces a withheld inherited parent with its own launch span and says so. An inherited
  `BAGGAGE` outside the limits is replaced by one holding only routr's members, and launch says so
  (`baggage_replaced`). When routr's two members would take an inherited `BAGGAGE` past 8192 bytes, or past the 180
  members the W3C grammar allows, it is passed as it was inherited, and launch says so (`baggage_unnamed`): that
  worker's `BAGGAGE` names it and its lead only if the inherited value already did. Neither warning holds a value. routr does not check an inherited member against the grammar: one that was not
  valid stays as it came.
- **Never a value in output.** No carrier's value is printed, logged, or put in the ledger or telemetry (trace ids enter OpenTelemetry parentage only): launch shows
  each one passed as `<forwarded>`, in `start.env` and in the split command it shows (`--env NAME=<forwarded>`; an
  empty one shows as `--env NAME=`, as it is). A
  pane's screen that launch returns (a question before the task was sent, or the last lines after a failure) has the
  value of every carrier routr found or generated, passed or withheld, replaced by `<carrier>`, also where the pane wrapped it
  across lines, and so has each of the two `BAGGAGE` members launch sets, and the lead's session id on its own; a value the screen drew with something inside it (a colour code) is not recognised, nor is one this launch does not hold: what an earlier launch gave a pane it split, printed again in a `--pane` rerun.
- **Headless.** Launch saves the carriers it passes in the worker's settings file, in its run folder (0600 on macOS
  and Linux), and every turn starts from those, whoever starts the next one: a `send` from another environment does
  not replace them. Saved carriers are checked against the limits again on each read: only the three names are
  used, and a value outside the limits, or anything but a non-empty string (null, empty), is withheld (`send` says
  so; `workers` and `wait` show the names in `carriers_withheld`). A worker launched before routr saved carriers gets
  none. `cleanup --worker` removes them with the run folder.
  With export on, the holder emits one `invoke_agent` span per completed turn, checking consent on each write:
  a child of its recorded launch, otherwise its valid saved parent, or a sampled root with no valid parent.
  An unsampled saved parent or explicit unsampled launch decision keeps turn spans and state-transition logs
  silent across export changes, including when launch export was off. Holders queue no headroom observations.
  The first process gets the recorded launch span; a resumed process or a process starting a turn without a
  recorded launch gets that turn's span; Grok Build gets the turn for every process.
  Codex requests carry the turn in `trace`; Kiro prompts use ACP `_meta`, with session creation/loading carrying
  the process context. These protocol fields are absent when export is off or sampling suppresses the turn.
  A message into a running turn creates no new span. An existing process keeps its environment. Export off or an
  unsampled parent keeps saved environment carriers unchanged. Reports and outcomes are saved before optional
  queue I/O; queue failures leave turns unchanged. A killed holder loses unqueued spans, including its in-flight
  turn's span; a replacement records `no_finish` locally without reconstructing it. Holders read the default config.
  [OpenTelemetry nesting and measurement limits](opentelemetry.md#parentage-and-workers) describe each harness.
- **Split panes.** The values are in herdr's command line while the split runs, visible to your own processes as any
  command line is. Once the pane's shell starts, its own startup files may still set or change these variables: that
  is your shell's configuration, not routr's. Whether a harness reads an inherited `TRACEPARENT`, and in which mode,
  is the harness's own: [harness record](harnesses.md#trace-context-each-harness-reads).

## Secrets, briefs and telemetry

A brief goes only to the decision models in your chosen list (or the one-call override) until one answers, and to
the worker it is for. routr sends a key only to its own provider. One you export in your shell also reaches a headless worker and the harness commands routr runs, as it does any
program you start there. A pane worker has its pane's environment and a Herdr app worker the core's, so it has such a key only when that does.
One kept with `routr key set` reaches none of them. routr never prints or logs either, and never puts them in
the ledger or in telemetry. The ledger stores a brief's hash and length. Launch and closing lines and observation
notes carry no brief, task, report, screen or routr-written note. A decision model, worker model or effort that
is not a plain id (a path, a drive letter's path, a file or web address) is left out of the launch's row. The row
holds the effort launch passed or the one its model id carries, never the configured default. An explicit `--ledger` path belongs
to the run folder's link. A note the lead supplies to `record` stays in the local ledger. Keys are kept only in routr's secrets file,
`~/.config/routr/env`, written by `routr key set`. The worker text routr stores is a headless worker's reports,
which can quote its brief ("Headless workers", above), and a terminal worker's prompt file, for that worker to read
("Workers in a herdr-core terminal", above).

The list keeps hosted choices in order and tries local Ollama choices last, because they may need to load. Hosted
attempts have an 8-second cut inside one overall deadline: 10 seconds for hosted-only lists, 30 seconds with local.
A timeout, unreachable provider, provider error, daily allowance, declined question, absent key, missing local model or unsupported
local runtime moves on. A refused key, unreadable reply, unreadable secrets file or internal error stops. Only when
none answers does advice use the user's fallback level. Each answering model keeps its own measured profile.
Doctor tests every entry independently and says which are ready; storing a provider key changes no decision list.

Decision-provider failures are classified into fixed sentences with an action to take; response bodies and envelope
messages never supply their wording. Answers are checked against the questions' choices and numeric ranges before
use; an unreadable or out-of-range reply makes advice fall back. Only checked answer fields and a model identity
accepted by its provider (otherwise the requested identity) reach advice or the ledger, so a reply repeating a brief
or key cannot pass through as text. Ollama's version and build digest must match their declared formats before display.

Telemetry is off unless you turn it on (`routr telemetry on`, or yes to setup's question, default no). An agent never
turns it on for you. It sends judgements with advice and no observation fields or text, only from the detached daily job or
`routr telemetry send`, and stays off under `ROUTR_TELEMETRY=0`, `DO_NOT_TRACK=1`, or CI. What is sent:
[telemetry.md](telemetry.md). `routr feedback` is the only text sent, and only what you typed.

OpenTelemetry export is a separate opt-in to your own endpoint. `DO_NOT_TRACK` and CI do not turn it off; its off
switches are `OTEL_SDK_DISABLED=true` (any case), `ROUTR_OTEL=0`, and removing its endpoint. An agent never enables it
unasked. Its headers are secrets, read only from the secrets file and never printed, logged, or placed in the queue,
sender state, ledger or telemetry. Response bodies are never stored. It sends structured, correlated events with
fixed codes and no body, and one remaining-subscription-allowance gauge per install and usage window. Unknown
capacity sends no point; statusline queues nothing. Its traces and logs carry repository names, relative paths
and ids, unlike anonymous telemetry. See [OpenTelemetry](opentelemetry.md) for every sent field.

## Output a lead reads

`subagent`, `dispatch`, `check`, `launch`, `record`, `cleanup`, `wait`, `send`, `workers`, `stop`, `usage` and `dash` always start with `ok`, `headline`,
`unavailable`, `warnings` and `next`. Follow `next` for instructions. An `error` marks refused inputs or a stopped
command; an expected outcome such as a worker needing input has `ok: false` without `error`. Missing required
inputs are refused even by commands that exit 0. Check needs `--brief` and `--report`. Record needs a verdict
and check. Both forms check any supplied level. Without a matching launch row it also needs advice, subscription,
model and effort. If a run folder still links that launch to another ledger, record refuses and names the ledger,
whatever the selected ledger holds. With `--launch`, a flag with no value is refused, and so is one given twice, but for those that repeat (`--cause`, `--cause-detail`, `--subagent`).

Launch and record share one usable-advice check before comparing the task, reading a report or writing a row:
a JSON object with nonempty `id` and `brief_sha`, without `ok: false` or any `error` field. Older advice without
`ok` remains usable. A saved refusal is refused. Launch offers the short record template only after its ledger
append succeeds. Its full template includes explicit effort and keeps the launch id when available. Launch dry runs
also refuse a missing model while printing their plan. Failed launches that sent no task offer a blocked record, not a worker-result verification step.

Herdr and git failures are classified into fixed codes and routr's own sentences. Structured herdr state, rule,
rules version, kind, folder and readiness are checked before use. An absent explain state adds no disagreement.
A missing herdr executable says so and supplies an installation/PATH step; a failed git ref read is reported as
unreadable, not as a commit no ref holds. Arbitrary process text appears only in `screen`
before the task was sent; after submission `screen` is a fixed withheld sentence. Process names are counted, never
printed. These diagnostics never enter the ledger or telemetry.

## Local team connections

Any session orchestrating on a supported harness can lead from its shell in a Git checkout.
A lead's `routr team`, `routr inbox`, `routr message`, `routr wait --mail` and team launch use the project of the command's
current folder. A wait checks each watched worker's launch project for questions, even from outside Git.
Subfolders and linked worktrees share one project.
Separate clones have separate mail.

A hook routr placed in a harness never stops your prompt, a tool call or the end of a turn by failing. A harness
reads a hook's exit code 2 as "block", so a hook call always ends with 0 and prints nothing it was not asked for:
with a store it cannot read, an error of its own, a `ROUTR_HOME` it cannot use, or a hook this routr does not know,
which a newer routr can leave in a harness's settings.

On one person's machine routr trusts the [session name in the shell](harnesses.md#lead-commands).
Anything running as you that supplies the same harness and session name can act as that lead and read
its mail. A shell marked as a worker cannot lead. Lead commands refuse a missing session, multiple
harnesses or conflicting names for one harness. Ordinary launch and wait still work without a lead.

An unnamed wait follows the owner of the worker's run in its launch project. A lead that keeps its
address across a Claude Code `/clear` keeps those workers even if the original session resumes separately.
Without a team owner, the wait compares the launching harness and session, saved as a digest in the
worker record. An isolated worker stays with the original launch session.
For older records it recognizes a session name from routr's leading conversation and worker-name pair
in the saved carriers. The wait checks ownership again as it follows the name. With no recorded session,
the pane or tab is the fallback. Outside both, this fallback covers all workers without a saved session.
A named wait can take another lead's worker news. Neither form reads another lead's inbox.

Commands, start and prompt hooks and tool servers use one member per harness and session in a project.
Routr resolves the address under the project guard. Resuming with the same name recovers the
address and retained mail. Compaction removes an ended address only when no retained mail or worker
needs it. What remains is a digest, so that session next gets a new address.
Lead commands and local MCP tools work without hooks. The server answers `server/discover` or `initialize`
before looking up the project. It opens the store once per connection, at the first `tools/list` or
`tools/call`. Its Git read has a two-second hard timeout.
If uninstall removes the store folder, the running server cannot recreate it or use a replacement.

Hook input, project lookup and retries on a busy store share one deadline measured from the start
of the input read. Routr stops waiting after four seconds for a five-second hook and after 2.3 seconds
for Codex SessionEnd, which has three seconds. Until the event is known, Codex uses the shorter limit.
The Git read gets at most two seconds of the time left. Routr kills a stalled Git process even if it
ignores a request to exit. A hook that runs out of time before answering stays silent and exits 0.
These limits leave time for startup and exit. The operating system can still delay a process or a
synchronous file operation.

A hook or server that receives `ROUTR_HOME` uses the same separate store as commands with that setting.

Wiring runs on installation, every update (including background updates), first and full setup and
`doctor --fix`. It needs the installed binary, default home and an installed harness whose own status
command confirms sign-in. A turned-off subscription keeps its settings and gets no new registration.
See [local team settings](contracts.md#local-team-settings)
for the result and exceptions. Claude Code must report version 2.1.139 or later to register hooks.
Routr adds no permission rules.

The receipt records the executable and identifies the hook groups and containers routr added. Under
each harness's installer lock routr adds missing entries, removes retired groups and updates the receipt.
A writing installer locks before the first harness check and verifies the executable under the lock.
Uninstall also checks for a skill installation in progress, including before the first receipt exists.
Receipt event order alone never requires repair. Hook definitions and command argument order still have to match.
An interrupted change resumes where ownership is clear. Matching entries stay in place. Existing entries without
proof are never adopted. When a harness needs attention the other harnesses still run.

For either harness, Routr verifies the recorded server named `routr` by its executable and exact arguments.
Wiring keeps any extra server settings. Uninstall removes the whole verified entry, including
saved tool permissions. A path containing `codex-hook` alone does not identify a Routr hook.
Routr checks each harness for renamed team servers before removing its registration.
If the same team command appears under a different name, verify the entry and restore its original
name or remove it yourself before retrying.

Avoid editing Claude settings during wiring or removal. Routr checks the `routr` server command and arguments
and looks for renamed copies, so unrelated changes to `~/.claude.json` can proceed. Routr checks
`settings.json` again before replacing it. Another writer could still race the final check or the CLI.
Claude settings and the registry must be ordinary unlinked JSON files if present. A JSON file routr edits
itself (`~/.claude/settings.json`, `~/.codex/hooks.json`) is changed only when routr can keep the rest of it as
written: a JSON object in UTF-8 without a byte-order mark, with no comment or trailing comma, no key twice,
numbers written as JSON prints them, and no larger than 8 MB. Claude Code's registry, which routr reads and only
Claude's CLI changes, is held to the same form without the size limit. Codex writes its own `config.toml`.
When one of these checks stops a registration, routr leaves the file alone and says what stopped it: for a
settings file it edits, which one and what about it. When its own receipt is one this version cannot read, the
step names the receipt, to move aside, and says to look at routr's entries in the harness's settings before
removing any by hand: without the receipt routr adopts none. An error routr did not expect says so. On Unix, you must own
the harness settings files, their harness folders and the parents of the team store from `~/.local` down.
Group writes are allowed. World writes are refused. Use a group you trust with those files and folders.
Every folder from `~/.local` through `~/.local/state/routr/teams` must be a real directory. A link could
redirect private mail or registration receipts outside the checked tree. If doctor names a link, preserve
its contents and replace the link with a real directory. Under `ROUTR_HOME` the same check starts below that root.
The team folder and its state must remain private to you. Routr does not change permissions to gain access.
Routr preserves other JSON entries when changing its hooks. A harness can reformat files it writes.
If an add or removal was interrupted, the same receipt, server name, command and arguments let
wiring complete the registration or uninstall finish removing it. Other fields belong to the harness.
Uninstall looks for each registration by its receipt and installer lock. Without either, uninstall
can leave entries behind when it removes the binary. Wiring never adopts an unrecorded entry.
If a receipt is lost or a command changed, check the account and restore the original entries
or manually remove only verified routr entries. Retry
`routr skill install` or `routr uninstall` as appropriate.

Removal requires no sign-in. If a harness command is missing from PATH, routr can still remove
verified hook groups from Claude Code's `settings.json` or Codex's `hooks.json`. It leaves the
harness-managed server and any hooks in Codex's `config.toml` for you to check. Both the preview
and uninstall list manual steps. Each reports hooks and user MCP entries separately. A stopped removal
reports what routr verified and names any removal it attempted but could not confirm. Uninstall continues with the other harnesses and removes local state.

For Codex, the app server writes the named server
in the default user's `config.toml` with a version check. It can reformat the edited tables.
The four hook groups go where your Codex hooks already are, since Codex warns at each start when it
loads hooks from both files: in `hooks.json` when Codex says it loads your hooks from there and none
from `config.toml`, and otherwise in `config.toml`, written by the app server in the same step.
Routr writes `hooks.json` itself only if it has not changed since the read. The receipt keeps the
original location even if you add other hooks later. Avoid concurrent edits during wiring or removal.

Doctor uses the same registration checks without taking an installer lock, writing settings or receipts,
or asking a harness to make changes. It reads the current project's team snapshot without creating one
or updating a lead's presence. The usual sign-in and usage bookkeeping still applies.

For hook trust routr asks the Codex app server for `hooks/list`. It compares user hooks from the recorded file
with routr's verified events and commands. Only a complete set of enabled, trusted matches counts as allowed.
Routr never consults or edits Codex's trust records, stores its hashes or prints its hook list.
Doctor and setup name only routr's own events waiting for review and tell you how to open the hook
browser. You open it in Codex and decide what to allow. After you allow the waiting hooks,
doctor reads their new status without a repair.
Wiring can leave a review reminder in routr's private team
folder with only routr's event names, up to 64 names of 64 characters each. A direct Codex lead
hook removes it only when its own event is one that waited: that shows the person has reviewed
since. Wiring drops each event it finds allowed, turned off or removed and keeps an event that
already waited through an uncertain answer. The reminder ends when none remain or on uninstall. A
worker hook, a hook that was already allowed or another harness cannot clear it.
The reminder goes only to the printed answer, after tracing. It changes no permissions.

Routr never grants hook trust or tool permissions. Codex can retain trust records and empty tables
after removal. Preview with `routr uninstall --dry-run` before moving the binary. With the harness command available, a conflict stops
uninstall before it removes the binary or state. An interruption can leave some entries already removed.

Codex sessions can share a server. A tool call identifies the session and thread but gives no folder.
Routr trusts matching IDs from Codex and serves only a session that is already a lead in the server's
project. A start or prompt hook can join it, or the session can run `routr team` in its shell there.
Explicit child and fork markers rule out access. An unmarked session can appear as an extra lead.
The shared server answers one call at a time, so its `wait` returns immediately.

Claude Code's server finds or creates the lead by the session name in its environment, even before
a start hook. Routr trusts what Claude Code says about interactive use in the environment
([harness notes](harnesses.md#claude-code-leads-in-any-terminal)). A worker or child marker
on the server rules out access. A subagent using the lead's connection acts as that lead.
No terminal lookup is needed for either harness. Reading and acknowledging mail are separate.

A moved or recloned common Git directory has a new identity. The identity is the folder's path, file number and
birth time. It holds no device number, which a system can assign anew when it mounts a disk, so a restart keeps
the team wherever the file system keeps those two. A copy that keeps both (a snapshot, a cloned disk) mounted at
the same path is taken for the same project.

Local team records live under `~/.local/state/routr/teams`. They include the text participants deliberately
exchange. A notice or answer expires after seven days. A question expires after 30 days, shortened to at most seven more days on resolution. Expired text is cleared on the next successful transaction, with identifiers and
retry records retained as needed to prevent replay. No background timer removes files while the project is idle.
Team commands and endpoints send no team records to the decision model, ledger, telemetry or OpenTelemetry. A harness can
retain what it reads, including tool results, under its own policies.

A new Claude Code connection takes the session's address immediately. The old connection can no
longer use it or disconnect the new one. When the current server disconnects, the inbox becomes
unavailable until the shell, hook or server returns. A crash or an unwritable project snapshot
can leave stale presence.

When routr's hooks match both events of a Claude Code `/clear` in the same process and Git project,
the tools and shell keep the address, correspondence and workers, even across linked worktrees.
If the original conversation resumes, it gets its own address. The successor keeps the server and inbox.
A late or unmatched start does not transfer the earlier address. If `SessionEnd` was missed and the
other hooks run, the tools move to the new session's address with its next tool call, and the earlier
address ends as at a session end, keeping its workers and its mail for a return to that session. If no
hook runs, the tools keep using the earlier address, with its workers and its mail, while the shell
uses a new one. Reconnect routr with `/mcp` or restart Claude Code to bring the tools to the shell's
address.

Claude Code starts routr's server with one session name and keeps it when you `/resume` inside a
session, choose a session in the resume picker after the server has started, or `/branch`. routr's
hook on its own tool calls says which session makes each call, a subagent's included and wherever
the agent has changed folder to, so a tool call after the resume is answered for the session you are
in, with the same address as `routr team` and `routr inbox` give in the shell in the project where
Claude Code started, or it is refused. The tools stay with that project's team; in another Git
project the shell commands are of that project's team. It is
refused when the server cannot show the call is its own session's: another Claude Code process took
that session, a newer server replaced this one, the hook's word for the call is older than the
server's last change of session or is not a file routr wrote, or, once the hook has spoken for one
call, it is missing for this one. Until the hook has spoken once, a call without its word is answered
for the name the server started with, as where no hook runs. A call the hook spoke for is never
answered for a session you have left. Such a refusal says to use the shell commands in the project where
the session started, which have your session's address, and that you can reconnect routr with `/mcp`. A mistake
in the call itself (a missing or malformed message id says where to get one), a message it cannot act
on, a clock that reads earlier than when the session was last seen, and a team store that is busy or
cannot be read are answered with their reason and without that step. For this the hook keeps a mark of
each call in routr's team
folder until the server takes it, and the server a line saying which server of its Claude Code
process connected last: private files of digests and a time, with no session name and no text. A mark
never taken is removed when a later one is written, once it is an hour old; a server's line after a
week. Where routr's hooks do not run, the tools can hold another address than the shell, or none: the
shell is right, and reconnecting routr with `/mcp` or restarting Claude Code brings the tools to the
same address. If you open one session in two Claude Code processes at once, both are the same lead and
the newer one holds the tools; a tool call in the older one is refused.

An update replaces routr's program, and a session's team tools that started before it go on running the routr
they started with until the harness starts routr's server again. Hooks and shell commands start the installed
routr each time. The older tools keep working where they can read what the installed routr writes. When they
refuse a call and their program file has changed or gone since they started, the refusal says so, says to use
the shell commands if routr is still installed, and says the tools use the installed routr once its server
starts again. routr looks only at the file: a reinstall of the same release reads the same as an update.

The project snapshot is limited to 8 MiB. New mail leaves room for changes to a lead's address
during a clear. If a full snapshot has no room to pause a lead on clear, routr retires
the lead immediately.

A session-end hook normally retires the lead. For a clear it pauses the address with unavailable
delivery for up to ten seconds. The next edit after that retires the lead if no matching start arrived.
Its workers keep their places and their mail: a question, an answer or a note a worker sends meanwhile is
kept, and the lead finds it when its session resumes.
Without an end event, a reachable lead shows as stale after 30 minutes without activity. After 24 hours
it leaves the roster and receives no project broadcasts. Its address and unexpired mail remain available
on return.
A lead chooses the description that other local leads can see. A worker sees no roster and no description. The startup reminder
contains no roster or mail. At its next prompt, in Claude Code and in Codex, a hook
can report a change of leads or unread mail still open, without a description or a message's text.
The mail note covers messages that no earlier prompt or foreground wait tool has reported.
Listing mail, a finished shell wait, acknowledging a question, a queued or typed notice and a turn-end reminder leave that note available.
The hook is given the prompt by the harness and uses none of it. A message addresses a participant or an explicit group. The first successful
submission freezes its audience. A tool retry with the same key cannot reach later arrivals.
Each `routr message` send is new. Project broadcasts skip full inboxes. A send that reaches no one, or that a
full inbox stops, says which, without mail or another participant's words. Acknowledging a notice, reading its
contents and sending an answer are separate operations. A message grants no permission to merge or release.

On Claude Code and Codex, the turn-end hook can ask the harness to continue for unread mail alone.
It checks a direct session against the project's existing leads and tries the local store once. It
starts no process, waits for no lock, makes no network call and uses none of the assistant's reply.
The only output is the [fixed inbox reminder](contracts.md#turn-end-hook) in a continuation request.
It contains no names, message text or other outside text. Workers, other sessions, an empty or already
announced inbox, a missing or invalid continuation flag and errors all get silence and exit 0.

Routr records the messages under the project guard before returning the reminder. Even if the output
is lost, each message can continue a turn at most once. Later mail gets its own chance even if a
hook already continued the turn. Mail the lead listed or acknowledged, or that a prompt hook,
queued reminder, terminal notice or wait reaching the lead covered, cannot continue the turn. The foreground wait
tool counts. A shell wait can finish in the background, so it counts only where that starts a turn.
On the terminal route a sender sees `turn_end` for a verified working terminal when a turn-end watcher is running or
this session has run the hook. Routr cannot confirm the reminder.

Mail is saved before routr tries to wake a lead. A failed route never undoes delivery. On a harness where
background completion starts a turn, a live listener or a wait covering the message suffices. A worker wait
covers only questions from watched runs. Otherwise routr may give the harness or the idle terminal
one fixed line, `You have routr mail. Run routr inbox.` It contains no message, brief, description or other outside
text. Routr never prompts a worker for mail. It never waits for a recipient to take a turn. It types no line
for a Kiro lead: herdr has read one of Kiro's questions as idle and ready, and Kiro reports nothing to the app
at it, so a line submitted there could answer one. A Kiro lead is woken by its listener while one runs.

For a Codex lead, the lead's own hook or local tool server records the session UUID and
`CODEX_HOME` on its member record in the private project mailbox under `~/.local/state/routr/teams`.
The hook's value takes precedence, including an unset variable for the default home.
The tool server can identify the session but may lack `CODEX_HOME`. In that case it keeps the
recorded home, or assumes the default if there is no address yet. A lead on an extra account
is reachable this way once its hook has run. A session end removes this address. Older records
without it still work. A routr process started before this update refuses the whole project
while any Codex lead has a queue address, so reconnect or restart that process.
Routr never shows the address on the roster.

Routr tries the listener and terminal routes first. A typed notice or an expected turn-end
reminder rules out queueing on that send. If no route is available or the terminal attempt fails
or is refused, routr can run `codex queue --thread <session id> --message <fixed line>` with
that address. First the lead's account, in that home, must read as signed in (see [Signed in, not just
installed](#signed-in-not-just-installed)): a kept answer counts, and otherwise routr runs
`codex login status` there for at most three seconds. Signed out or no answer, it runs nothing else, claims nothing and
leaves the mail new for a later reminder. It checks the address again before it claims the
reminder. The lead must have made direct contact in the last 24 hours, the roster's listing
window. Routr uses the lead's home and unsets `CODEX_HOME` for the default. A failed start or
nonzero exit releases the queue claim. At the three-second timeout routr reports a wake error
and keeps the claim because Codex may already have taken the line.
Routr skips a Windows wrapper that would require a shell.
The queue leaves a draft alone. Success only confirms that Codex took the line. In the minute
after the terminal closes, Codex can run a turn with no terminal attached. A line can also wait.
routr shares the terminal notice claim among senders and queues at most one line for a closed
session. Once a Codex hook has run in the session, only its next `UserPromptSubmit` hook, or a
resume after the session ended, allows another line. Reading mail, running routr commands, calling
tools and the `Stop` hook cannot do so, even after the quiet period. If the prompt hook is off or
stops running, the lead gets no further queued reminder in that session. Without a hook, a new routr command or local tool call suffices,
so the lead can get a reminder for each round of mail it reads within one turn.
A listener renewing its registration does not count.

Where routr may type a notice, it can also start a **turn-end watcher** for a working lead whose
session has not run the turn-end hook. A hook reports the end of its own turn. The watcher can
only go by the terminal host's status, so routr uses it where there is no hook to rely on.
This detached copy of routr runs from the home folder, or the folder `ROUTR_HOME` names, so it
holds open neither a sender's worktree nor routr's own folders.
It uses the sender's terminal host and the private team store. The sender does not wait for it.
The arguments are the project digest and lead and watcher IDs. The watcher prints and logs
nothing, starts no harness, makes no network call and writes nothing to the ledger,
telemetry or OpenTelemetry. Its registration holds only a random ID, a process claim and a heartbeat.
Senders share that registration under the project guard for the same lead and terminal occupant.
The next send that needs a watcher replaces a dead process or a registration whose heartbeat is
90 seconds old.

While the lead works, the watcher waits in ten-second slices with `hc wait` or `herdr agent wait`.
It checks the store and terminal again between slices. A question for the person, an error status
or a refused notice keeps it watching without typing, looking again every ten seconds. When the
host returns immediately for a working lead, the watcher pauses at least a second before looking
again. It retries a failed lookup or wait, giving up after about a minute of consecutive failures.

The watcher stops if its registration is gone or replaced, the terminal is gone or no longer holds
the same process and session, the lead is no longer eligible, the lead's turn-end hook has run, no
new mail remains, or routr's state folder is gone. Its heartbeat
never refreshes the lead. The lead leaves the roster after 24 hours without activity. At idle the
watcher waits out any quiet period, checks again and tries the same notice as a sender. A refusal
keeps it watching. A successful handoff ends the watch for that mail. An uncertain one ends the
watcher, because the line may have been typed: the mail stays new for the hook, the next prompt or
later mail. Under the same guard as the
hook, it claims all unread mail still new, including later arrivals. Reading, listing, acknowledging,
a prompt note, a notice, a continuation or a wait that reached the lead rules out the watcher for
that mail. A hook that claims first leaves the watcher nothing to type for those messages.

Team commands record the lead's pane or terminal address and a socket digest when available.
Advice can acknowledge activity for queued mail without looking up a terminal. Launch looks up the lead's
place when joining a worker to a team.
A failed lookup at that same address preserves the previous occupant evidence, watcher and quiet
period. Routr still requires fresh evidence before typing.
Routr skips a notice when the sender is on a different known socket of the same kind. A session
end or clear removes the place. The roster gives only the kind of place or null. With no place or no
confirmation of identity and readiness, including working, blocked, unreported or unknown status, routr
types nothing. It reads no screen to make this decision.

- In a pane, `herdr pane get` and `herdr pane process-info` must show the same terminal ID and
  foreground process group leader as at the lead's command. A conversation ID, if reported, must also
  match. `herdr agent get` must match the terminal ID and harness and report idle or done with no
  negative readiness signal. Routr uses `agent prompt`, which refuses a blocked agent. herdr decides
  that from its own rules for each harness's screen. Where they miss a question to the person, as
  seen for Claude Code in a narrow pane, herdr reports idle and routr's line is typed into the question.
- In the app, `hc get` must show the same live address, creation time and foreground process group
  leader as at the lead's command. The program must report its own app and idle or done status with no
  dialog kind. Routr uses `hc send`, with `--if idle` where the status is idle; the app's `--if` has no
  word for done, so there routr looks a second time just before it sends. Core cannot distinguish conversations switched inside
  one process. A different lead claiming the same place in this project displaces the prior lead.

State can change between checking and prompting. Routr hands the line to the Herdr app's or herdr's
own prompt submission mechanism. Routr cannot see drafts. The app holds the line while a person types,
up to its own limit. Text left in the input box longer is submitted with the notice. What herdr does
with text left in a pane's input box is unknown.

Concurrent senders claim one notice under the project guard. A notice suppresses
further typing for 90 seconds or until the
lead reads a message or dismisses a note or an answer, or another process takes its place in that terminal; listing mail
or running another routr command does not end it. A refusal confirming nothing was typed releases it
early. An uncertain result keeps the quiet period for other sends. The same sender can still try
the Codex queue. Unless that succeeds, the mail stays eligible for the turn-end hook.
If `hc send` is still running after a second, routr leaves
it running detached: the app may be holding the line for a person who is typing, or waiting to see the
harness start. A later refusal can go unseen, and while a person types for longer than the claim lasts,
further lines can be queued behind the first, one for each time the claim runs out. A wrapper that outlives its harness as the terminal's
foreground process is not told from it. While a worker waits in `routr ask`, it tries again every ten
seconds until the lead reads the question, even after a turn-end reminder. A lead's message has no such retry. The next prompt
hook where available and the unread count still apply.

A listener (`routr wait --mail`) ends on unread mail or worker news. The harness decides whether a
background command ending starts another turn. A listener uses the lead's own session in this project,
even when watching workers from other projects. It picks up later launches and new turns as it waits,
limited to the given names when named. It lists messages without text and leaves them unread. Even
when mail was already waiting, it reports what the workers are doing. It retries brief store outages.
Ending or clearing the session revokes its listeners. Each registers separately, renews every 30 seconds
while idle and removes its own registration on normal exit. The roster shows `listening: true` only for
a reachable lead with a heartbeat less than 90 seconds old and a process seen alive. The check uses the
process id, machine start and process namespace where available, as for a headless holder. A reused pid can
look live until the heartbeat expires. A listener in a different process namespace cannot be confirmed.

A harness that is killed can leave its listener running. So the listener reads the processes above it when it
starts and ends once it sees that one above its direct launcher has gone, before it hands over mail or worker
news and without marking either as said. Until it sees this, a sender can still be told of it. It reads only process
ids, from `/proc` on Linux and `ps` on macOS. Its renewals keep the lead present only while it can see every process
above it, up to the system's first, and there are at least two before that one.

Otherwise the wait is unverified: where the processes cannot all be read (Windows, a sandbox that refuses `ps`, a
container's boundary), under a lone shell, which may have lost its harness before the wait began, or when only its
direct launcher has exited, as a shell does that put it in the background. It runs on and answers as usual, and still
ends if it sees a process above its launcher go. But its renewals do not count as the lead having been seen: after
30 minutes without activity by the lead itself it stops renewing, and within another 90 seconds senders are no
longer told that it covers their mail. A worker wait registered with the lead's team follows the same rules, though
it never keeps the lead present.

Each command's JSON answer can show `unread`. Other commands point to `routr inbox`, and the inbox
listing points to the command that reads each message. This optional count checks only
the current project's bounded snapshot, without starting Git, taking a lock, creating folders, joining or
updating presence. Separately, even a read-only command can refresh routr's internal wake state for an
existing lead. It records activity for a lead with a queue address and checks for a move or a change
of pane process. That update tries the guard once. Unavailable mail leaves the answer alone. The count and the step are added after tracing
and go to neither the ledger nor telemetry.

### Worker participation

A lead's `routr launch` adds the worker it records to the lead's team on every backend.
The worker can run in another Git project or outside Git. A launch with `--isolated` or from a shell
without a lead adds no worker to a team. A launch whose
start failed leaves no worker in the team, though its record stays for cleanup. A launch into a pane of your
own named with `--pane` adds no one. Reusing the same worker's pane with `--isolated`, from another project,
without a lead or as another lead ends its membership in the original project. If removal fails, `unavailable`
warns that the worker may still receive mail. An agent given a task under
another name with `--pane` keeps the team mail of the worker it was started as, whatever that launch says:
a review that must see none of it needs a worker of its own. A launch that cannot reach the team store still starts its worker and says in `unavailable` that it is
not in the team. Joining adds nothing to the ledger, telemetry
or OpenTelemetry.

The workers launch starts carry the worker marker and cannot be leads, except in a pane you
named with `--pane` or an agent taken over there: routr sets nothing in that pane's environment, so a session there keeps what the pane already had. Where that is no marker, it can join as a lead of its own, like any session you start yourself.

A worker's team commands (`routr ask`, `routr inbox` and `routr message`) are accepted from a process that carries that
worker's name, record ID and team project in its environment. The worker's record must still match
and the membership must still stand. For earlier launches without a project in the record and shell,
routr checks the Git project of the recorded folder. A pane worker keeps the identity its shell was
given when a second launch finishes the first in the same pane. When another lead makes that second launch in the same Git project,
the worker leaves the first lead's team and joins no other. Its mail and permission to exchange
peer notes stay with the first team. The launching lead's waits hear it. Sending does not need the lead's session
to be there: what a worker sends is kept for its lead.
The worker's own subagents and other descendants can inherit those variables and act as that worker.
The ID and project are in the worker's record, which
any process running as you can read. No harness setting, hook or tool server is registered for a worker.

A worker sees mail when it runs one of those commands. Nothing is typed into a worker for mail and no turn is
started for it. A lead that wants a finished worker to read an answer sends it a line with `routr send`,
which starts a turn and can use subscription capacity, as any send does. `routr wait` reports each open
question of a worker it watches once, by the worker's name and the message's id, never its text. When
its last look could not read the team's mail, it says so in `unavailable` instead of reporting no question.
Cleaning a worker up, or launching another under its name, takes it out of the team and closes the questions
it left open, at its lead's next team command or tool call, next `routr launch` that adds a worker to the team in that
project or the start of the next `routr wait` on a worker in it. Its own team commands are refused from the moment its record is gone, and a teammate's
`routr inbox` no longer lists it. Retained messages remain readable by the lead until expiry. A record or a folder that cannot be
read just now proves no departure.

A worker can send a note only to another worker on the same team with its lead's explicit permission for
that pair. The lead's session need not be there. The lead can inspect the notes without receiving them.
Other leads cannot. A replacement worker with the same name needs a new grant. Revocation cannot erase what
a worker already saw.
