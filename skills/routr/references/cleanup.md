# routr orchestrator: step 6, integrate and clean up

Read this when a worker's result is verified, and before you finish. The loop is in the skill's `../SKILL.md`.

With export on, `workers`, `wait` and `cleanup --dry-run` may queue records and start the detached OpenTelemetry sender.

A worker that writes commits its work on its own branch inside its worktree (tell it so in the task) and never pushes.
Every worker is finished with `routr cleanup`, the command in its launch result’s `next`, once you have verified its work
and it has nothing left to do. If you resumed it after a stop, check the work that followed before you finish.
Record your check first, while the report is still there. If cleanup warns `run_unjudged` and the worker had a task,
use its record template with the judgement you can verify. Do not close a worker's pane instead: a worktree's workspace normally has that one
pane, closing it closes the workspace, and the worktree is then left on disk where herdr no longer removes it.

    routr cleanup --worker <name> [--delete-branch] [--dry-run]

It removes the worker's worktree through the checks below, closes a pane routr opened for it, also after a second launch into that pane (a pane of your own that you named
with `--pane` is left open, and it says so), ends a tab, and removes the worker's record, which frees its name. Before
it removes the record of a Claude Code, Codex or Grok Build worker in a tab or headless, or of a Claude Code worker in a
pane it closes, it asks that harness what the worker's
session used, for the run's row: there is nothing for you to do, it can take a few seconds, and without a session id or a sign-in it records why there is no count (the user can turn
that read off with `ROUTR_NO_USED_READ=1` in the environment cleanup runs in). A headless
Antigravity worker's count is one routr kept from the worker's own output, so it asks nothing. When a
launch said it wrote no record for a pane worker, its `next` gives one of these instead, which also serve for a
worktree or pane left from an earlier session:

    routr cleanup --cwd <repo> --worktree <branch> [--delete-branch] [--dry-run]
    routr cleanup --pane <pane>          # a worker launched without --worktree

- If the user asked for the work to land, merge the worker's branch into the branch the user is on, run the project's
  checks again on the merged result, and then run cleanup with `--delete-branch`.
- Otherwise run cleanup without it: the branch stays. Tell the user where it is and what your check showed.
- cleanup refuses while the worker's agent is working or waiting at a question, or a command runs in its pane; in
  the Herdr app it reads the worker's state from hc (`herdr-app.md`). It
  also refuses while the worktree holds uncommitted changes, untracked files the main checkout does not hold as they
  are, files git is told not to check, or a commit that no branch or tag holds. An untracked file identical to the
  main checkout's (what `--copy` brings in) goes with the worktree, and so does everything git ignores (build output,
  `node_modules`, a copied `.env`), as with `git worktree remove`: tell a worker to commit anything it must keep.
  cleanup cannot see a commit made, or a worker started, after its last check: run it only once the worker is done.
  Its `headline` says why; `next` says what to do; never discard a worker's changes to get past it, and never push. Work that
  failed your check stays where it is until the user decides.
- On Windows a removed worktree can leave its empty folder behind while something still holds it: cleanup removes that
  folder itself. If it says it could not, the pane may be closed already, and the worker's record stays: close what is using the folder, then run `routr cleanup --worker <name>`
  again; with no worker's name, remove the empty folder yourself.
- `--delete-branch` deletes a branch only when git agrees it is merged; otherwise it is kept and `warnings` says so. A
  cleanup that finishes what an earlier one left keeps the branch too; `next` then says how to delete it.
- Before you finish, list linked worktrees with `routr cleanup --cwd <repo>`. For a recorded worker, use
  `routr cleanup --worker <name>` so cleanup checks the worker too. Remove a leftover by path only after you
  confirm it belongs to your session and nothing is still running there.

Finish by telling the user, per piece of work: what was done, on which subscription and model, your check, and where
the result is.
