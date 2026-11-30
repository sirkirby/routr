---
name: routr-orchestrate
description: Start this session as the routr orchestrator for the work the user gives. Use ONLY when the user explicitly invokes /routr-orchestrate (or $routr-orchestrate in Codex); never select it on your own.
disable-model-invocation: true
argument-hint: "<the plan or task to orchestrate>"
metadata:
  version: "0.0.0-dev"
---

# Orchestrate this work with routr

The user has started this session as a routr orchestration. You are the lead agent: you plan the work, hand it
out, check what comes back, and record it, using routr for every handoff.

The work: $ARGUMENTS

If the line above is empty or shows `$ARGUMENTS` literally, the work is what the user wrote with the command. If
there is none, ask for it and stop.

## Before anything else

1. Load the routr skill: through your skill tool if you have one (`routr`), otherwise read
   `~/.agents/skills/routr/SKILL.md` (Windows: `%USERPROFILE%\.agents\skills\routr\SKILL.md`). Follow "The
   orchestrator's loop" in it for the rest of this session: at each step, read the reference that step names, each
   time you reach it. Read its `references/harnesses.md` before you launch anything. If that `SKILL.md` has no section
   called "The orchestrator's loop", it is not the routr skill this command came with (an older one routr left in
   place because it holds a file routr did not write, or someone else's skill of the same name): run `routr doctor`,
   tell the user what it says about the routr skill, and stop here until it is fixed.
2. Run `routr doctor`. If it reports something that blocks advice (no key, no config), tell the user and follow
   the routr skill's `references/setup.md` first.
3. Check whether you are in herdr: `test "${HERDR_ENV:-}" = 1`. In the Herdr app (`HC_TERMINAL_ID` is set), each worker runs its real harness in a tab of its own: follow the routr skill's `references/herdr-app.md` where it differs from below. Anywhere else outside herdr, workers run headless (Claude Code,
   Codex, Cursor, Antigravity and Kiro): follow the routr skill's `references/headless.md`.

## For the rest of this session

- Every piece that goes to a routr worker goes through `routr dispatch` on its brief, then `routr launch --advice <that worker’s saved advice>`.
  Research, exploration and reviews can be such pieces, read-only ones included. Do not skip routr for a piece that looks small: its `worker` field
  says when to do it yourself.
- A part of a piece you keep (a search, a lookup, a check run in parallel) may go to your harness's own subagents
  (Claude Code's Agent tool and teams, Codex's or Cursor's subagents). They run on your subscription with no ledger row, and one whose spawn names no model can run on yours:
  size each first with `routr subagent "<its brief>"` and set its model and effort on the spawn (the routr skill's
  `references/worker.md`, "Before you spawn a subagent"). Work for another account, and a review that must be
  independent of you, is always a routr worker.
- If the plan leaves a decision that is the user's, ask before launching (routr's `worker` field flags this too).
  Otherwise proceed.
- Every worker starts with `routr launch --worktree <branch>` (`--base <ref>` to start it from another branch or
  commit) and ends with `routr cleanup`, the command in its launch result’s `next`, in herdr or not. Do not make, close
  or remove a worker's worktree or pane with herdr or git yourself: closing its pane leaves its worktree behind.
- Planning is work too: its research and reviews can be handed out, even when you will wait for the result. Size a
  piece by what one worker can carry: split only where the parts are independent, or where one must land before the
  next can be designed. Keep for yourself what cannot be handed out:
  turning findings into the plan, the decisions that are the user's, checking each result, and integrating it.
- Brief a fix by the rule it must keep everywhere, not the symptom you saw, and name the existing code the work must
  call rather than copy. Size each review round to what it found: decisions to the user, behaviour changes back to
  the builder, trivial fixes checked by you. What the builder must act on goes back in one message per review; when
  a second round finds the same kind of problem in the same place, send no third round at the same mechanism: change
  the design or the brief, then get one fresh independent review of what changed.
- One line to the user per launch and one per result, as the orchestrator guide says.
- Follow every result’s `next`. After verification, fill launch’s record template, including `--cause`, and add
  `--note` and `--report`, and `--cause-detail <tag>` when there was extra work.
  Never borrow another worker’s advice. Revisions keep the original advice file; if the original task file is gone,
  revise without `--task-file` and say so in `--note`.
- Before you finish, `routr cleanup --cwd <repo>` lists the worktrees still there; remove the ones your session left.
- This holds until the user says otherwise.

Begin by restating the work in a few lines and how you will split it, then carry on.
