# routr: the harnesses

Read "For every harness" before your first launch. Read a harness's own entry before you launch a worker on it, and
again when one of its launches does something you did not expect.

To see what a pane launch would do without starting a worker, run
`routr launch --subscription <name> --name preview --model <m> --dry-run`: `start` holds the planned flags and
`would_run` the planned commands (with `--harness` it needs the task and its advice too). It is a plan; a real launch says what it did in `ran`.

## For every harness

- **Workers run with permissive settings, because nobody watches them. You are the check.** Verify each result
  yourself: a status field or an exit code can say success when nothing was done.
- **A harness whose check says it is signed out gets no work.** You never start a sign-in: routr names the command,
  and the user runs it. routr starts one only in its guided setup screen, for an extra account, when the person
  chooses it there.
- **A startup question routr detects comes back as `needs_input`.** It is yours to decide by the rule in
  `launch.md`. A terms-of-service screen, a sign-in and a warning about trusting every tool are the user's to answer,
  never yours.
- **In a pane, send a task once.** A prompt herdr calls stalled or timed out may still have arrived: wait, then read
  the pane. A task that provably never arrived goes again with the `routr launch` command `next` gives, never as a bare prompt.
- **Replace a worker on the wrong model or in the wrong folder.** Stop it with `routr stop --name <name>` if
  running. Confirm it ended, save what you need, and run `routr cleanup --worker <name>`. For placement, see `herdr-app.md`.
- **By hand, read a new pane before you type into it.** The user's shell may ask a question of its own first, and
  your keys would answer it.
- **Before a batch, launch one worker and watch its first minutes.**
- **Read usage, and the model that ran, from the harness's own records,** not from what the worker says about itself.
- **Keep a worker out of a repository whose hooks should not fire.**

## Model and effort

Start with `routr doctor --verbose` for the models each signed-in harness offers, and use the harness's own list command when
you need the rest. Run a list command by hand only for a harness that is signed in: signed out, Kiro's opens its
sign-in.

| Harness (`--subscription`) | Its list command | `--model` | `--effort` |
|---|---|---|---|
| Claude Code (`claude`) | `claude --help` names its aliases | an alias, or a model's full name | a level |
| Codex (`codex`) | `codex debug models` | an id | a level |
| Grok Build (`grok`) | `grok models` | a listed id, or one with an effort ending such as `-high`, which the list leaves out | a level its model takes; routr cannot check it |
| Antigravity (`agy`) | `agy models` | an id, with the effort in it | leave it off: routr refuses one that differs from the id's |
| Kiro (`kiro`) | `kiro-cli chat --list-models` | an id, or `auto` for Kiro's own router | `--effort auto` passes none; a level only on models that offer levels |

## Claude Code (`claude`)

- **In a pane or an app terminal it asks to trust a folder that is not under one it already trusts,** with
  "No, exit" as the default answer. A worktree counts as its repository: once the user has trusted the repository
  in the Claude Code account the worker runs on, no worker in its worktrees is asked.

## Codex (`codex`)

- **Signed in with an API key** (`codex login --with-api-key`), Codex counts as signed in and is ranked `metered`,
  billed per token, with no limit to read: its room is unknown, so weigh the user's spending limits before you send
  it work.
- **In a pane or terminal worker, enabled hooks can run without a review prompt,** a repository's own
  `.codex/hooks.json` included. A headless worker skips a repository's hook the user has not trusted.
- **A task sent while Codex is still starting can be held and start by itself.** herdr calls that prompt stalled:
  wait, then read the pane, before you decide it was lost.
- **Its question box can read as `working`** (`judging.md`).

## Grok Build (`grok`)

- **`--model` selects the model for this worker.** The account keeps its default model. An adopted pane worker
  keeps the model it started with.
- **`--effort` is passed unchecked.** Grok Build has no list of the levels a model takes, so routr cannot check
  one, and launch says so in a warning. Where the model does not take the level, the worker runs at the model's own
  effort and nothing says so: a worker's screen shows the effort in force, so read it once after a launch with
  `--effort`; a headless worker shows it nowhere.
- **A model id that ends in an effort is the model at that effort.** Launch refuses an `--effort` that differs from it:
  leave it off, or use the id without the ending. One that repeats it is taken as if it were left off: nothing is
  passed for it, and there is no warning and no screen to read for it.
- **routr gives Grok Build its effort in the worker's environment (`GROK_CONFIG`), not by Grok Build's own
  `--effort` flag,** because that flag, with a screen, saves the level and the model as the user's own defaults.
  Do not add the flag by hand. An existing pane (`--pane`) keeps the environment it started with, so it gets no
  effort, and launch says so.
- **In a pane, whether a long task can sit pasted and unsent in its input box is not known:** the older Cursor CLI
  did that, and it came back as `needs_input`. Press Enter only once you have read the pane and seen the paste
  still unsent.

## Antigravity (`agy`)

- **In a pane, herdr can report it `idle` while it is still working,** and `routr wait` then reports its turn early.
  Read its pane: with no `VERDICT` line yet, it is not done. On its first turn, wait for that line itself with
  `herdr pane wait-output <pane> --regex '(?m)^\W*VERDICT: (done|partial|blocked)\s*$' --timeout <ms>` (anchored to
  the whole line, or it matches the echo of your own launch prompt). After a message, an earlier turn's line is still
  on the screen and matches at once: read the pane and look for a `VERDICT` line below your message.
- **A "Terms of Service" screen, or a sign-in, is the user's to answer,** then follow the `next` of the launch
  answer. In the Herdr app the user answers it on the worker's own screen, and the same worker goes on by itself: do
  not launch it again. In a pane, ask them to run `agy` once in their own terminal, then send the task again with
  `routr launch --pane` once you have seen that it never arrived.
- **In a pane or an app terminal it can ask to trust a folder it has not been told to trust,** and waits there.
- **Signed out, do not run its `/usage` by hand:** that starts Google's sign-in and waits for a code.

## Kiro (`kiro`)

- **`--model auto` lets Kiro choose the model, and `--effort auto` passes no effort.** Kiro's documentation says a
  level you pass is saved as the user's default for that model, so pass one only when the work needs it.
- **Its warning about trusting every tool is the user's to answer,** including whether to save the answer. In the
  Herdr app it comes back as `needs_input`, and `needs_input.note` says what it is.
- **Let `routr launch` choose its interface flags;** do not pass them yourself.
