---
name: routr-orchestrate
description: Runs this session as the routr orchestrator for the work the user gives. Use when the user tells this session to orchestrate a piece of work for coding agents, or to fan it out or hand it to worker agents, or invokes /routr-orchestrate ($routr-orchestrate in Codex).
disable-model-invocation: true
argument-hint: "<the plan or task to orchestrate>"
metadata:
  version: "0.0.0-dev"
---

# Orchestrate this work with routr

If you opened this by yourself, check that it applies: the user asked this session to lead work for coding agents.
If they want something else orchestrated (containers, a pipeline), go back to their request. If they said how the
work is to be handed out, such as only your own subagents, do that.

The user has made this session the orchestrator, by typing the command or in their own words. You are the lead agent: you plan the work, hand it
out, check what comes back, and record it, using routr for every handoff.

The work: $ARGUMENTS

If the line above is empty or shows `$ARGUMENTS` literally, the work is what the user asked for. If
they gave the role and no work, ask for it and stop.

## Before anything else

1. Load the routr skill: through your skill tool if you have one (`routr`), otherwise read
   `~/.agents/skills/routr/SKILL.md` (Windows: `%USERPROFILE%\.agents\skills\routr\SKILL.md`). Follow "The
   orchestrator's loop" in it for the rest of this session: at each step, read the reference that step names, each
   time you reach it. Read "For every harness" in `../routr/references/harnesses.md` before the first launch, and
   each harness's entry before using it. If the routr skill has no section called "The orchestrator's loop",
   it is not the one this skill came with (an older one routr left in
   place because it holds a file routr did not write, or someone else's skill of the same name): run `routr doctor --verbose`,
   tell the user what it says about the routr skill, and stop here until it is fixed.
2. Run `routr doctor`. If it reports no key or no config, tell the user and follow the routr skill's
   `../routr/references/setup.md` first. Until it is set up, routr's advice may be a fallback, with no `worker` suggestion.
3. `routr doctor --verbose` says where you are ("you are in …", or, in a herdr-core terminal without `hc` on PATH, that no worker can start there until it is), and so does `where` in every dispatch and launch answer: you do not test for it. In herdr, each worker runs in a pane. In the Herdr app, each runs its real harness in a tab of its own: follow the routr skill's `../routr/references/herdr-app.md` where it differs from below. Anywhere else, workers run headless (Claude Code,
   Codex, Grok Build, Antigravity and Kiro): follow the routr skill's `../routr/references/headless.md`.

## For the rest of this session

- Every piece that goes to a routr worker goes through `routr dispatch` on its brief. Use
  `routr launch --advice <that worker’s saved advice> --level <chosen> --why "<reason>"`.
  Check `routr team` and `routr inbox` in your project. A worker in your team can ask you questions, as
  `../routr/references/launch.md` says. Add `--isolated` for a blind review.
  Research, exploration and reviews can be such pieces, read-only ones included. Do not skip routr for a piece that looks small: its `worker` field
  advises when to do it yourself.
- Your harness's own subagents (Claude Code's Agent tool and teams, Codex's or Grok Build's subagents) are the other
  route. "First, which of two routes" in the routr skill's `../routr/references/deciding.md` says which is for what; size
  each subagent before you spawn it, as "Before you spawn a subagent" in its `../routr/references/worker.md` says.
- If the plan leaves a decision that is the user's, ask before launching (routr's `worker` field flags this too).
  Otherwise proceed.
- An ordinary worker starts with `routr launch` (in a git repository with `--worktree <branch>`, and `--base <ref>` to start it from another branch or
  commit) and ends with `routr cleanup`, the command in its launch result’s `next`, in herdr or not. Do not make, close
  or remove a worker's worktree or pane with herdr or git yourself, unless a routr answer's `next` asks you to:
  closing its pane leaves its worktree behind.
- Planning is work too: its research and reviews can be handed out, even when you will wait for the result. How
  large a piece is, and when to split one: "Size a piece by what one worker can carry, and be ambitious" in `../routr/references/deciding.md`. Keep for yourself what cannot be handed out:
  turning findings into the plan, the decisions that are the user's, checking each result, and integrating it.
- Brief a fix by the rule it must keep everywhere, not the symptom you saw, and name the existing code the work must
  call rather than copy. Size each review round to what it found: decisions to the user, behaviour changes back to
  the builder, trivial fixes checked by you. Before any send-back, read "One send-back for one review" and
  "Question a fix before you repeat it" in `../routr/references/judging.md`.
- One line to the user per launch and one per result, as "Keep the user able to follow" in `../routr/references/judging.md`
  says.
- Read each result’s `next`. Verify any `check` flags before sending work back or changing the assignment.
  Fill the record template, keeping its launch id and any
  ledger path. Give the worker's verdict, your check, any level change, cause, note and report, and a cause detail for extra
  work. Revise with the same launch id and ledger. If you need the full form, use the advice saved for that exact
  task. See `../routr/references/recording.md` in the routr skill.
- Before you finish, check remaining worktrees as `../routr/references/cleanup.md` says. Finish a recorded
  worker by name so cleanup checks the worker too.
- This holds until the user says otherwise.

Begin by restating the work in a few lines and how you will hand it out, then carry on.
