# routr

routr helps a lead coding agent hand work to workers on the user's own AI subscriptions. These are the names routr's
code, guides and contributors use for its concepts. When a name here and a name in the code differ, the code is the
one to change.

## Who does the work

**Lead**:
The agent that plans the work, hands it out with `routr launch`, judges what comes back, and decides. routr advises it.
The skill's guide for this role is the orchestrator guide, the loop in the skill's `SKILL.md` and the reference files its
steps name, and it calls the lead the orchestrator.
_Avoid_: main agent

**Local team**:
A lead and its workers on one machine. Any supported harness can lead. The Git project where the lead
runs routr, including linked worktrees, connects it to other leads. Each participant has an address for
correspondence. The lead's shell names its session. Hooks and MCP tools use the same address where available.

**Wiring**
Installing or refreshing routr's skills and, where supported, its hooks and local MCP server.
A registration receipt records which entries routr can update or remove.

**Hook trust**
Whether Codex allows routr's registered hooks to run. The person decides in Codex.
Team commands and local MCP tools work without hook trust.

**Listener**
A lead's running `routr wait --mail` command. It ends on unread mail in the current Git project or news
from a watched worker, or once it sees that its session has gone. Listing mail leaves it unread.

**Wake route**
How routr draws a lead's attention to saved mail. A matching wait can return, a terminal can get a
notice or a turn-end hook can continue the work. If none reaches the lead, routr can queue a reminder
in Codex. The lead can also see the mail at its next prompt or command.

**Turn-end hook**
The harness's `Stop` event lets routr ask a working lead to continue for mail it has yet to hear about.
The session stays open when a turn ends.

**Turn-end watcher**
A detached copy of routr that waits for a working lead's terminal to go idle and any quiet period
to end, for a lead whose session has not run a turn-end hook. It submits a terminal notice only for
new mail. Senders share one watcher for the same lead and terminal occupant.

**Terminal notice**
The fixed line routr submits to a lead's idle terminal to tell it to run `routr inbox`. It contains no mail text.

**Project announcement**
A note addressed to other leads in the local project. It requests no reply.

**Worker**:
One harness session doing one piece of the lead's work under the name launch gave it, until `routr cleanup` finishes
it. Launch usually starts it; in a pane it can instead take over an idle agent already there.
_Avoid_: agent, subagent (a subagent is what a worker or a lead spawns inside its own harness: it runs on that
session's subscription and has no ledger row)

**Team worker**:
A worker in its lead's local team: one its lead's launch started and recorded, in a pane, a tab or
headless, on any harness. It asks its lead and reads its mail with routr commands, under the name and record
id launch gave it, while its record and team membership stand. A lead whose session ended is still
its lead and can return.
_Avoid_: enrolled worker

**Peer note**
A short message between two team workers whose lead has allowed them to contact each other.
Their lead can inspect the exchange. Questions that need a decision still go to the lead.

**Worker marker**
The fixed environment variable `ROUTR_WORKER=1` that tells other tools a process may descend from a worker.
Beside it, `ROUTR_WORKER_NAME` and `ROUTR_WORKER_RUN` hold the worker's name and record id, which a
team worker's commands check. `ROUTR_TEAM_PROJECT` identifies its lead's project. None of them identifies a lead.

**Local project**
A Git checkout and the linked worktrees sharing its common Git directory, under one user's routr state folder.
A separate clone is a different project even when it has the same origin.

**Participant**
A lead or direct worker in a local project. A lead's address belongs to one logical session. A worker's address
belongs to one lead and one run, and to no session. A harness's own subagents stay inside that harness.

**Instance**
The current connection of a participant. A verified resume can replace a lost connection while keeping the address.

**Call mark**
What a hook of a harness whose tool server is held by one session leaves for one tool call: which session made it.
The server that gets the call takes it and answers for that session's lead or refuses, so the tools follow a session
resumed under the same server and never answer for one that was left.

**Harness**:
A coding agent CLI the user already has installed and signed in: Claude Code, Codex, Grok Build, Antigravity or Kiro.
_Avoid_: tool, provider (a provider is where a decision model runs)

**Harness id**:
routr's name for a harness in settings, command arguments and records: `claude`, `codex`, `grok`, `agy`, `kiro`. It
is routr's own, and need not follow the harness's product name or its command. An id a harness had before is read
from what was stored under it and refused where it is typed.

**Login**:
A harness and the folder it signs in from: what one sign-in answer and one usage reading belong to. A harness's own
entry is the login of the folder the environment names, or of its default folder.

**Extra account**:
Another signed-in account of a harness, listed under that harness's `accounts` in the config with the folder it is
signed in from. It is a subscription of its own, named `<harness>-<name>`, with its harness's settings but for the
ones it states, and routr names its folder in the harness's own variable to every process it starts for it.
_Avoid_: profile

**Advised account**:
The account the user's settings send a piece of work to, across harnesses: `subscriptions.advised` in a dispatch, the first by
account use and turn that has room. `routr launch --harness` takes the first of one harness by the same order. Another
account than the advised one is the lead's change of account, shown in `account`.

**Account use**:
What the user keeps an account for, and the order accounts get work in: `first`, then `normal`, then `fallback`.
Accounts with the same use share the work: subscriptions by most room, metered accounts by turns.

**Models by work level**:
A subscription's `by_level` table of the user's model and optional effort for each work level they choose to set.
A ranked row's `your_choice` shows the entry for that work level as a starting point for the lead.

**Rebuild baseline**:
The settings `routr setup` writes from scratch when nothing is answered: the suggestions for each harness found, with
the user's own choices the rebuild keeps. A first run and `--force` write it with their answers and flags on top, and
a guided `--force` run starts its questions and its review from it.

**Harness registry**:
The one place routr knows a harness, apart from the lead table for hooks and tools: one entry each, with how to start it, read its sign-in and usage and what a finished session used, name it in
help and doctor, and what sets it apart, as properties named for the reason. Three measured tables beside it name
the environment variables harnesses set or read, by variable rather than by harness: the lead's session variables a
worker must not inherit and the config locations it keeps (worker environment), the lead's session ids routr reads
(trace context), and the sandboxes a worker cannot start from (worker start). A harness's own protocol work (its
headless adapter, the parsing inside its usage reader and its read of what a session used) sits beside the registry
too.

## routr's commands

**Command table**:
The one place routr knows a command: one entry each, with its help (flags, arguments, description) and output
contract, and the rules every entry writes out: how a command line reaches it, its exit rule, whether it is traced
and with what, whether it starts the daily updater, whether it calls a decision model, and whether it is an advice
command. Help, dispatch, tracing and the tests that walk every command all read it. A flag a global flag could take as
its value is marked guarded beside its help line.
_Avoid_: help table (help is one of its readers)

## What routr knows of usage

**Usage reading**:
One subscription's usage as its harness reported it: its windows, class and note, when it was taken, and how long its
source lets it be used. routr keeps the last good one of each subscription, so a command that must not wait (board)
serves it aged to now. Every command is served it as a row, the shape it ranks. A kept Kiro reading is
named `<name> snapshot` where output says where a reading came from.
_Avoid_: cache entry

**Source key**:
What a login's sign-in answer and usage reading are kept and claimed under: the harness's name for its default
folder, and the harness with a fingerprint of the folder for any other. Two subscription names on one login share one.

**Refresh claim**:
The mark a call writes on a subscription whose kept reading is due, under that subscription's lock, before it starts
one detached refresh for everything it claimed: callers at the same moment claim each subscription once between them.

## Where a worker runs

**Backend**:
Where a worker runs, decided once at launch from where the lead is: a pane, a terminal or headless.
_Avoid_: mode

**Pane worker**:
A worker whose harness runs in a herdr pane, because the lead is in a herdr session. A herdr session wins when the
lead is also in a herdr-core terminal. The worker is the terminal herdr had in that pane at launch: the pane's id is
only where it was, and can change.

**Terminal worker**:
A worker whose harness runs on its own screen in a herdr-core terminal of its own (a tab of its own in the Herdr app),
because the lead is in a herdr-core terminal and not in a herdr session.
_Avoid_: core worker, app worker

**Headless worker**:
A worker whose harness runs with no screen, held by a holder, because the lead is in neither herdr nor herdr-core.

**Holder**:
The routr process that owns a headless worker's harness and answers the worker commands about it.

**routr's folders**:
The four folders routr keeps what is its own in: settings and keys, the ledger and worktrees, worker records, and the
cache. Under the home folder, or under the folder `ROUTR_HOME` names, a full path: then a separate routr setup with
its own settings, ledger and workers, on the same signed-in harnesses, skills and binary. A worker routr starts gets
its lead's; one put in an existing pane keeps that pane's.

**Run folder**:
The folder routr keeps for one worker: its record, which turns a wait has reported, a pane worker's count of its
turns, a terminal worker's prompt, and a headless worker's reports. It can also hold the ledger row link
(`row.json`) and the run's observation notes (`observed.jsonl`).

**Worker record**:
What routr saved about a worker when it launched: its name, harness, model, backend and folder, and where it runs (a
pane worker's pane, the terminal in it, and its herdr session), and, for a launch run from a herdr pane or a Herdr app
terminal, that place. An unnamed wait checks the run's team owner, then the recorded lead session,
then the place when neither is known. A name is one worker until that worker is cleaned up.

**Where**:
What routr tells a lead about its own place, in the answers a lead reads first (`where`): the backend its workers get,
in words, and the two commands that follow a worker there. A lead does not test its environment for it.

**Worker session**:
The session id a worker's harness keeps for it, which routr names as `session` and as the worker's
`gen_ai.conversation.id`: only one routr can prove is that worker's, given to the harness at start or found in the
harness's own record under the worker's first message. When routr has none, it says why (`session_missing`).
_Avoid_: conversation (the OpenTelemetry attribute's word), lead session (the lead's own id)

**Backend adapter**:
What the worker commands (`workers`, `wait`, `send`, `stop`, `watch`, `cleanup --worker`) do to a worker for one
backend: look at it, send to it, stop it, end it, or say it is followed elsewhere. Picked from the worker's record
through one table: what a command looks at follows the name (the record there now), and what it does follows the
identity (the record it started with, whose id is checked where it acts). Nothing else after launch asks which backend a
worker has.
_Avoid_: headless adapter for the headless backend's (a headless adapter is a harness's protocol work under the holder)

## What a launch leaves

**Launch identity**:
The one id each launch is made with, and the two rules that decide what a launch is from how it ended. It counts
toward the user's launch share (a worker that took its task or was left ready, or a terminal worker stopped at a
question): only then does its answer carry `launch_id` and launch attempt to open the run's ledger row. A later `--pane` rerun can find
it (any started worker that took its task, was left ready or stopped at a question): only then does the launch index
keep it. A pane worker stopped at a question is findable and not counted; the rerun that finishes it is what counts.

**Launch index**:
The OpenTelemetry export's record of each findable launch, under its launch id with its trace's span, kept 30 days and
written only when export is on: how a `--pane` rerun, cleanup and record link to the launch's span.

## What the ledger keeps

**Run**:
One worker's work from its launch through its end and judgement. A run's row is the joined view of the ledger
lines under its `run_id`. The launch opens it, the finishing command writes its observations, and the lead
judges it with `record`. A stopped worker that resumes with a send belongs to the same run. The launch share
counts the default ledger's launch rows by launch time.

**Judged**:
A run for which the lead recorded an `outcome` with a verdict and check. Reports count these runs for outcomes.
A run awaits judgement if launch opened its row with a task and the lead has yet to judge it.

**Fix**:
A message its lead says sends work back to be put right (`routr send --kind fix`); any other message is `other`. Fixes
are counted for the work, across the workers that took it over (`launch --takes-over`), and are not attempts, which
count every message.

**Checkpoint**:
Where `routr send` hands nothing over until the lead says what it takes a fix to be (its call: `design`, `edge-case`
or `defect`) and why: the third fix to a piece of work, and each later one. routr asks, and never judges the answer.

**Observed**:
What routr saw of a run, in `observed`: where and when it launched, timestamps of sends and turn ends, and when
and how the run ended. The round count starts at one for a launch with a task (none without) and adds each accepted send still counted
after subtracting messages a headless stop dropped. It also holds, as `used`, what the worker's harness said its
session used (Used).

**First report**:
The time from a run's launch to the first turn end routr noted for its worker, for a run whose row can say a
report came then: the launch gave a task; the run was cleaned up, not stopped or lost; the lead judged it done or
partial; its lists were not cut or unread; the first noted turn was one routr handed the worker, and routr noted
no message for the worker before it ended (a headless worker's queued one included). A turn can also end by failing or by a stop, and the row does not keep which:
that is why a run judged blocked, not judged, or ended by a stop has none. A turn a wait saw is noted when the
wait looked, so for a pane or tab worker the time is the latest the report can have come and holds the lead's gap
before looking; a headless worker's is the turn's own end. Not told apart: a first turn that was stopped, or that failed, in a run
a later message resumed, and a tab launch's wait at a start-up question. `dispatch` states, for the kind of work
it read, the minutes at least half of this machine's launches of the last 30 days reported within, when five or
more have a first report; the dash page states times by the same rule for the judged runs in its scope, by kind of work and by
account, counting rows as its other cards do. It stands beside the suggestion and is never part of it: routr has no time for work a lead keeps.

**Used**:
What a worker's harness says its session used, in `observed.used`: token counts by kind, asked of the harness
itself when cleanup closes the run (a headless Antigravity worker's is the running total its own output gave at
its last turn, which the holder kept). It says what it covers (`session` or `thread`), or why there is no count.
Never a price, and not a usage reading, which is how much of a subscription's windows is left.


**Cause**:
Why a run took extra work, from record's fixed list (`execution`, `brief`, `scope`, `review`, `launch`, `unknown`), or
`none` for no extra work. A run recorded without one is "not recorded", not `unknown`.

**Cause detail**:
The lead's own short tag for what kind of extra work it was (`copied-existing-code`), beside a cause. routr keeps no list
of them; it counts them by project and points out one that comes back within `cause_repeat_days`. Local only, like a
note.
_Avoid_: cause tag, category (the fixed list is the cause)

