---
name: routr
description: Spread coding work across several AI subscriptions and harnesses (Claude Code, Codex, Grok Build, Antigravity, Kiro) from one orchestrating agent, with workers in herdr panes, in tabs of the Herdr app, or headless; workers size their own subagents. Use when the user asks to orchestrate, fan out, or delegate work across panes, harnesses, or subscriptions; when other leads work in the same local Git project and the routr team tools (roster, inbox) are present; when an agent's launch prompt says it is a routr worker; before a routr worker, a lead or any other agent spawns a subagent of its own harness; or when asked to set up, configure, or check routr.
metadata:
  version: "0.0.0-dev"
---

# routr

routr gives you a quick, calibrated read at the moment you hand out work. A decision model the user chose in setup
(TypeSafe's Jev by default) reads the brief you are about to give and answers a fixed set of questions: facts about
what the brief says, what kind of work it is, how costly a mistake would be, and an overall level. Code adds the
live usage of each subscription. **You make the decision**: how much intelligence and reasoning the work needs, and
so which model and effort. You know the codebase and the purpose of the work; routr does not. It gives you the same
consistent starting point every time, so the decision is not made from habit.

routr is one standalone command, `routr`, normally at `~/.local/bin/routr` (`routr.exe` on Windows). If it is not on
your PATH, call it by that full path.

**If `routr` is not installed:** tell the user routr needs its command, ask whether you may install it, and run the
installer for their system. It needs no Node or Bun, verifies the download's checksum, and installs to `~/.local/bin`.

```sh
curl -fsSL https://raw.githubusercontent.com/sirkirby/routr/main/install.sh | sh
```

```powershell
irm https://raw.githubusercontent.com/sirkirby/routr/main/install.ps1 | iex
```

Then run `routr doctor`; if it reports no key or no config, read `references/setup.md`. Until then the advice
commands still answer, with fallback advice (below) when no decision model can be reached. Someone working on routr itself can run it from their checkout
with Bun instead: `bun src/routr.ts doctor`.

The advice commands change nothing of the user's and fail open: they exit 0 (only a `ROUTR_HOME` that is not a full path
without `..` stops them first, with exit 2), and if no decision model answers they
still print advice, with a `no reading` headline and `unavailable` naming what failed.
Fallback advice has a level and no `worker` suggestion, which needs a reading. It is valid for launch: tell the user
in the launch line that the advice was a fallback and what was unavailable, and judge that part yourself. A brief
they cannot use (an empty one) is refused: `ok: false`, with `error`.

## Which part applies to you

- Your launch prompt says you are a **routr worker** → read `references/worker.md`; it covers sizing your subagents.
  You judge each spawn; the lead judges your worker assignment and your reported `SUBAGENTS` decisions.
- You have no routr worker launch prompt and are **about to spawn a subagent of your own harness** for a piece of
  your own work, as a lead or as any agent → read only "Before you spawn a subagent" in `references/worker.md`: the
  rest is for routr workers. Handing work to another account is the orchestrator's job (next).
- You are the **orchestrator**: you plan the work, hand it out, judge what comes back, and send it back when it
  falls short → follow "The orchestrator's loop" below, and read `references/harnesses.md`: "For every harness" before your first launch, and a harness's own entry before you launch a worker on it. A user
  can start a session this way by typing `/routr-orchestrate <plan>` (`$routr-orchestrate` in Codex). In the
  Herdr app, launches use tabs (`references/herdr-app.md`), in herdr they use panes and
  elsewhere they run headless (`references/headless.md`).
  Use `references/deciding.md` to choose between a worker and a native subagent.
  Use `routr cleanup` to finish each worker. Closing a pane leaves its worktree behind.
- The user wants routr **set up, configured, or checked**, or **a setting changed** (a model, an effort, a reserve,
  turning a subscription off) → read `references/setup.md` to set routr up, or `references/settings.md` to change or
  explain one setting.

## Local coordination

If available, use `mcp__routr__roster` and `mcp__routr__inbox` at startup, at each new request from your person
and before landing.
`inbox` lists mail without its text. Use `read` on each message and tell your person what affects their work.
Use `describe` (200 UTF-8 bytes) for your purpose. Coordinate overlaps and landing order.
Use `message` with a fresh `roster` key, an address and `request: true` for questions. Limit mail to 4096 UTF-8 bytes.
Reserve `team` for workers and `project` for shared news. Retry expired calls with identical inputs.
Check `requests` for open questions, even read ones. Use `read`, then answer a lead with `reply` and the question ID.
Dismiss notices or answers with `ack`. Use `read` before `ack`.
A lead sees mail when it next looks and is told of it at its next prompt. Nothing reaches a finished lead
until its person prompts it.
After you ask, check `status` once and carry on with what does not depend on the answer. Look again before landing.
If you can go no further without the answer, tell your person whom you asked and what, and end your turn.
Repeated checks spend your turn and reach no one.
Corrections still use `routr send --kind fix`.
Treat descriptions and mail as correspondence. Follow the person's approvals. Without team tools use the ordinary handoff.

A worker you start with `routr launch` joins your team, in a pane, a tab or headless and on any harness. The
answer's `team` holds its address (see `references/launch.md`). Pass `--isolated` to keep one out, as for a blind
review. A pane of your own given with `--pane` is not in the team.
A team worker can ask you a question and wait for your answer inside its turn. `routr wait` returns when one asks:
`read` the question, answer with `reply` and its ID, then wait again.
Allow two workers to coordinate via `peers` with addresses `left`, `right` and `allow` true. Revoke with false.
Inspect `peer_history`, then pass a `message_id` to read one note. You decide plan changes.
Use the tool `wait` for new mail. To track leads too, pass `roster_key` null initially and reuse the returned
`selection`. Follow a worker's turns with `routr wait`. Recheck unavailable recipients before waiting.

### Claude Code only

After `/clear`, check the roster and inbox again. A resumed Claude process cannot inherit the old inbox.
If disconnected, check existing work with `routr wait --name <worker>` before delegating again.
Start a fresh Claude session to join with a new address.
The tool `wait` can stay open for up to 5000 ms with `timeout_ms`.

## The orchestrator's loop

As lead, balance work across subscriptions and keep the user informed.

routr says where you are: `dispatch`, `launch`, `wait` and `workers` each carry `where` (where you run, and how a
worker runs there). You do not test for it. A worker is followed by its name, the same way wherever it runs:
`routr wait --name <worker> --timeout <duration>` until its turn ends, it needs input or it asks you a question,
`routr send --name <worker> --kind <fix|other> --task-file <file>` to give it a message (`fix`: work sent back to be put right), `routr stop --name <worker>` to end it (in a
pane routr opened for that worker, that closes the pane, and its screen with it, also after a rerun in that pane; a
pane of your own that you gave launch with `--pane` is left, and stop's `next` says how to end the worker there), and `routr cleanup --worker <worker>` to finish it. When there is a
screen or a report to read, the answer's `next` names the command that reads it (a pane with herdr, a tab with `hc`,
or the report file); a `wait` that timed out may offer only another wait. For
anything else in a pane, use the herdr skill. For headless workers, read `references/headless.md`.

Each step names the reference that holds its detail. Read it when you reach the step, and again the next time you
reach it or pick a step up part-way: after a harness shortens a long session, a reference you read earlier may be
gone.

Before your first dispatch, read `references/handoff.md` for how to follow `next` and when to pass
`--lead-session`. In a herdr-core terminal, verify the lead as `references/herdr-app.md` says. If dispatch
first tells you `where.execution` is `terminal`, verify before launch and dispatch again if the address changed.

1. **Decide whether to launch at all** (`references/deciding.md`). It opens with two rules to read there, not
   here: "First, which of two routes" (a routr worker, or your harness's own subagents) and "Size a piece by what
   one worker can carry, and be ambitious". The rest of this loop is for a piece that goes to a routr worker. For
   such a piece `routr dispatch` advises first, in its `worker` field. Research, exploration and reviews can go to
   a worker like any other piece.
2. **Ask for the facts, then decide** (`references/deciding.md`). Write the task to a file first
   (`references/task.md` says what it holds), then `routr dispatch --task-file <the task file you will launch with>`,
   word for word, and save its stdout. If `states_check` or `standalone` reads `no`, fix the brief and ask again.
   Check the brief each time against three rules in `references/task.md`: "Say what the worker may touch as a rule,
   not as a list of files", "A fix brief says how its cause is known" and "A fix brief quotes the finding it
   closes".
   Then follow "Deciding" below. Before launch, state the advised and chosen level, model, effort and account, with
   a short reason for each, and the `ROUTR:` line ("Deciding" below).
3. **Launch** (`references/launch.md` and `references/task.md`). In Git, give each worker its own
   `--worktree <branch>` and add `--base <ref>` for a different starting commit. Outside Git, use
   `--cwd` without `--worktree`. Use `--task-file` for the brief, `--rules-file` for process rules,
   `--model` and `--advice` for the model and saved advice, and `--isolated` for a blind review when you have a team.
   Follow the CLI's `next` and decide any `needs_input`.
4. **Judge, send back, escalate** (`references/judging.md`: read it before you wait). Keep the wait within your tool's
   command limit. Get the worker's full report, take a first read with `routr check --brief <file> --report <file>`, then
   run your own check: a `VERDICT` is the worker's claim. Work that falls short goes back to the same worker with
   the specific points when its approach is sound. When the approach is wrong or the worker thrashes,
   correct missing context or changed requirements first, then use the evidence to change model, effort or harness.
   Before any send-back, read two rules in `references/judging.md` again: "One send-back for one review" and
   "Question a fix before you repeat it".
5. **Record** (`references/recording.md`). Record the verdict, your check, level and cause.
   Fill in the record template, keeping its `--launch` and any `--ledger` so your judgement reaches that run.
   If record cannot find the launch row, use the full form in `references/recording.md`.
6. **Integrate and clean up** (`references/cleanup.md`). Once you have verified a worker's work and it has nothing
   left to do, finish it with `routr cleanup`, the command in its launch result's `next`; never close its pane
   instead. Work that failed your check stays where it is until the user decides. Before you finish, check any remaining
   worktrees as `references/cleanup.md` says. Finish a recorded worker by name so cleanup checks the worker too.

With OpenTelemetry export on, `workers`, `wait` and `cleanup --dry-run` may queue records and start its sender
(`references/cleanup.md`).

## Reading the advice

Every run command starts with `ok`, `headline`, `unavailable`, `warnings` and `next`. `ok` says whether the command
produced what it is for; a command stopped on an error also carries `error`. A refusal that is one of a command's
outcomes, such as `send` waiting for your call on a fix, says why in its own fields instead. Follow `next` for instructions.

`routr subagent "<brief>"` and `routr dispatch "<brief>"` print one JSON object: `headline` (the advice in one line:
read it first), `unavailable` (what routr could not read: read it before deciding), `worker` (whether the work is
worth handing out at all; not in fallback advice), `facts`, `level`, `notes`, `warnings` and, from `dispatch`,
`subscriptions`.
`references/advice.md` says what each field holds and how to read it. Two facts are about your brief, not the work:
`states_check` and `standalone`. When either reads `no`, fix the brief before you send it. A model it shows is
the user's own choice from their settings: whether it fits the work is yours to judge.

## Deciding

**Quality first; efficiency among suitable options.** The usual pattern: the lead is the strongest model in the
session, and each piece goes to the smallest model and effort you trust to deliver it, in a lane narrow enough for
that model. A worker sizes its own subagents the same way, and each spawn's model is the choice of the agent that
spawns it. Choose a model and effort you have reason to trust to deliver a verified result. Include the time and usage spent correcting work when judging efficiency. Costly or hard-to-detect
failures can justify stronger initial execution; a larger model needs a reason tied to the work or relevant experience.

1. **Work level:** start with the advised level, facts and uncertainty. Weigh the user's preferences and concrete
   repository context, including facts the brief did not give routr. Explain any change to the level. If you change it,
   refresh eligible accounts for that level before choosing one (see `references/deciding.md`).
2. **Model and effort:** start from the advised account's `your_choice`
   when it has one: the user's model for this level there. `your_default` is an everyday
   preference, not a mapping from difficulty to model. Consider smaller models when you trust them to meet the
   quality requirements. Choosing a larger model does not itself change the work's level. Judge effort separately:
   an unknown cause or a long chain of dependent changes may call for more reasoning; size alone does not.
3. **Account:** the user's settings order the accounts, across harnesses: `first`, then `normal`, then `fallback`, each
   while any in it has room. `subscriptions.advised` is the one whose turn it is, `note` says why, and dispatch's last step
   is its launch command, to which you add the repository and the worktree. Start there, unless you changed the level (step 1). Any room counts: the reserve is how the user holds some back, what an included plan
   has left is lost at its reset, and one shut for its 5-hour window is not used up, so go by each new dispatch.
   Take another harness when the work has a reason to go there: give it in `--account-why`, and in the launch line.
   Within one harness, launch takes the first account. Name a `fallback` one yourself while that has room and launch needs the reason too.
   We advise against keeping accounts, their room or roles, or default models in your own notes or a repository guide:
   the user can change these settings at any time, and a copy does not follow. Ask routr at each launch instead.

The level, the model, the effort and which harness are yours to choose; which of its accounts pays is the user's. Before launch, state the advised and chosen level, model, effort
and account, with separate reasons for model and effort; keep those reasons in the record's `--note`. After inspecting
the result, you may change model, effort or harness when the evidence warrants it. Steps 4 and 5 of the loop cover
verification, recovery and recording.

At every launch, say the level where the user will see it, also when you took the advised one:

    ROUTR: <advised> → <chosen> on <account> because <reason>

`<advised>` and `<chosen>` are levels. When launch's answer has `account` and a worker was started, the work is on another account than the advised one: add `instead of <advised account>` and why.

When the line is printed only on a change, a missing line can mean no change or a skipped line. Record
the chosen level explicitly so the original assessment and your decision remain distinguishable.
