# routr: the harnesses

Read the entry for a harness before you launch a worker on it, and again when one of its launches does something you
did not expect. `routr launch` applies each harness's own flags and work-arounds, so an ordinary launch needs nothing
from here but the model and effort. In herdr, `routr launch --subscription <name> --model <m> --dry-run` prints the
exact flags a pane would get, and costs nothing; a real launch shows what it ran in `ran`.

## For every harness

- **Workers run with full permissions, because nobody watches them. You are the check.** Verify each result
  yourself: a status field or an exit code can say success when nothing was done.
- **A harness that is not signed in gets no work.** routr never starts a sign-in and neither do you: routr's answer
  names the command, and the user runs it.
- **A question a harness asks at startup comes back as `needs_input`.** It is yours to decide by the rule in
  `launch.md`. A terms-of-service screen, a sign-in and a warning about trusting every tool are the user's to answer,
  never yours.
- **Send a task once.** A prompt herdr calls stalled or timed out may still have arrived: wait, then read the pane.
  A task that provably never arrived goes again with `routr launch --pane`, never as a bare prompt.
- **A pane that came up wrong (wrong model, wrong folder) cannot be repaired.** Finish that worker and launch a
  fresh one.
- **By hand, read a new pane before you type into it.** The user's shell may ask a question of its own first, and
  your keys would answer it.
- **Before a batch, launch one worker and watch its first minutes.**
- **Read usage, and the model that ran, from the harness's own records,** not from what the worker says about itself.
- **Keep a worker out of a repository whose hooks should not fire.**

## Model and effort

| Harness (`--subscription`) | Lists its models | `--model` | `--effort` |
|---|---|---|---|
| Claude Code (`claude`) | `claude --help` names its aliases | an alias, or a model's full name | a level |
| Codex (`codex`) | `codex debug models` | an id | a level |
| Cursor (`cursor`) | `cursor-agent models` | an id, with the effort in it | none: leave it off |
| Antigravity (`agy`) | `agy models` | an id, with the effort in it | none: one that disagrees with the id is refused |
| Kiro (`kiro`) | `kiro-cli chat --list-models` | an id, or `auto`, Kiro's own router | only on models that offer levels; `auto` passes none |

`routr doctor` prints each signed-in harness's current list.

## Claude Code (`claude`)

- **It asks to trust a folder that is not under one it already trusts,** with "No, exit" as the default answer. A
  worktree counts as its repository: once the user has trusted the repository, no worker in its worktrees is asked.
- **A prompt herdr calls stalled** comes back as `needs_input`. Read the pane before anything else; do not send the
  task again.

## Codex (`codex`)

- **Hooks run unreviewed in a pane or terminal worker,** a repository's own `.codex/hooks.json` included. A headless
  worker skips a hook the user has not trusted.
- **A task sent while Codex is still starting is held, and starts by itself.** herdr calls that prompt stalled.
- **Its question box can read as `working`.** Look at a worker that has worked far longer than its task should take
  (`judging.md`).
- **Headless, it asks nothing:** a question comes back as text in the turn's report.
- **Signed in with an API key** it is ranked `metered`, with room unknown.

## Cursor (`cursor`)

- **Its `--model` is saved as the account's default.** `routr launch` runs it on a private copy of its settings, so
  the user's default stays as it was. By hand, do the same or do not pass `--model`.
- **It reports no status.** In the Herdr app `routr wait` cannot see its turns, and it sends its report to your
  terminal (`herdr-app.md`).
- **A long task can sit pasted and unsent in its input box.** That comes back as `needs_input`; Enter in the pane
  sends it.
- **Its own usage figure leaves out its subagents' tokens.**
- **Give its subagents Cursor's own models:** another vendor's model inside Cursor draws on a separate, smaller pool.

## Antigravity (`agy`)

- **herdr can report it `idle` while it is still working.** Wait for its `VERDICT` line.
- **A "Terms of Service" screen, or a sign-in, is the user's to answer.** Ask them to run `agy` once in their own
  terminal, then send the task again with `routr launch --pane`.
- **It asks to trust a folder it has not been told to trust,** and waits there: `needs_input`.
- **Signed out, do not run its `/usage` by hand:** that starts Google's sign-in and waits for a code.

## Kiro (`kiro`)

- **`auto` lets Kiro choose the model.** Kiro's documentation says an effort you pass is saved as the user's default
  for that model, so pass one only when the work needs it.
- **Its warning about trusting every tool is the user's to answer.** In the Herdr app it comes back as
  `needs_input`, and `needs_input.note` says what it is; the user accepts it once.
- **In a herdr pane it runs its older interface, and in the Herdr app its newer one.** `routr launch` chooses; do
  not pass its interface flags yourself.
