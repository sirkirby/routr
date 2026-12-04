# routr orchestrator: in the Herdr app, terminal workers

Read this when `HC_TERMINAL_ID` is set and `HERDR_ENV` is not. It says what differs from the steps; the loop is in the
skill's `SKILL.md`.

In the Herdr app, or any herdr-core terminal (`HC_TERMINAL_ID` is set and `HERDR_ENV` is not), `routr launch` runs the
harness itself, interactively, in a terminal of its own: a tab in your space, named for the worker, so the user sees the
real harness at work. Use `hc` for these workers as you use herdr's skill for panes (`hc --skill` is core's own guide).
`routr launch` and `routr cleanup --worker` are routr's; `routr workers` says where each one's terminal is (asking `hc`);
`routr wait`, `routr send` and `routr stop` follow it through `hc`; `routr watch` still says to use its terminal and
does nothing else. Dispatch, the task file, `--advice`, the model and effort choice, `check` and `record` are as in herdr. What
differs:

- **It starts with its task.** Launch needs `--task-file` (or `--task`) and `--advice`, and refuses `--pane` and
  `--direction`. `--worktree`, `--base` and `--copy` work as in step 3 (`launch.md`): routr makes the git worktree, under
  `~/.local/share/routr/worktrees`. Your task goes in a file only that worker reads, and its first message only says
  where. Launch also refuses from inside a sandbox it can see, as for a headless worker.
- **`prompted` means it started.** Launch waits for the harness to report `working`, or, for one that reports no status
  (Cursor), for its process to run. `worker.terminal` in its answer is the address you use with `hc`; call it `<t>` below.
- **`needs_input` is yours to decide, as in step 3.** A harness at a question before it can start comes back `blocked`, as
  Antigravity at its folder trust and Kiro at its trust-all-tools warning. A harness that has run 20 seconds without
  reporting any status comes back then, as one most likely at a question it reports nothing for. `screen` is withheld, as
  the worker has its task from the start: read it yourself with `hc read <t>`. routr answers nothing. Answer within the
  rule in step 3 with `hc keys <t> <keys>`, and ask the user for Kiro's trust-all-tools question: `needs_input.note`
  says what it is. The worker has its
  task and goes on by itself once answered: do not launch it again.
- **Wait with `routr wait --name <name>`** (its `--timeout` is as `headless.md` says: `110s`, `50m`). It asks hc for status and returns when the worker's status leaves
  `working`, when hc's turn counter goes up, or when its terminal finishes, disappears or cannot be read. A turn has no
  report file: follow `next` and read it with `hc read <t> --lines 200`. Right after `routr send`, wait keeps waiting
  through an idle reading for the turn that send started. A worker at a question, one hc reports `blocked` or one that
  has reported no status for 20 seconds (Claude Code's folder question), comes back as `needs_input`, "needs input":
  read it with `hc read`, answer it with `hc keys` (by the rule in step 3 before its first turn), and wait again.
  Before its first turn (idle or silent at turn 0, as right after you answer a startup question), the worker is
  `starting`: wait keeps waiting, and a timeout says it has not started its task yet. A timeout is a check-in, not a
  failure. Keep a foreground wait under
  your own shell tool's command limit.
- **Cursor reports no status.** `routr wait` says to follow it with hc, because hc cannot see its turns. Its prompt tells it to send its report to your terminal with
  `hc send`, which arrives typed in as a message to you and ends a `hc wait` you are in. If nothing has come after far
  longer than the task should take, read its terminal.
- **Read the report with `hc read <t> --lines <n>`,** save all of it, and run `routr check --brief <file> --report <file>`. Record your judgement of that launch
  after checking the result. A turn time routr saw tells you when wait first reported it.
- **Send back with `routr send`.** It adds the report reminder, writes the message to an owner-only file in the
  worker's run folder, and gives hc only a pointer to it, so the text does not appear in hc's argv. It types nothing
  into a harness that is at a question or has reported no status yet (typed at Claude Code's folder question, Enter
  picks "No, exit"): it says nothing was sent, and you read the question with `hc read`, answer it with `hc keys`
  when it is yours to answer, and send again. Never `hc send` into such a worker yourself.
- **Stop with `routr stop --name <name>`.** It checks the terminal's worker id and ends its program with hc, leaving the
  terminal and run folder for cleanup.
- **Finish with `routr cleanup --worker <name> [--delete-branch]`,** the step in launch's `next`. It refuses while hc says
  the worker is `working` or `blocked`. Otherwise it ends the terminal (`hc kill`, then `hc rm`), then removes the worktree
  with the checks of step 6 (`cleanup.md`), and keeps it and the run folder when one fails. To give up on a working worker, run
  `routr stop --name <name>` first. Cursor reports no status, so cleanup cannot see it working and ends it: be sure it has reported first.
- **A tab that has gone is still finished with `cleanup --worker`.** When its tab was closed, its harness exited, or a
  core restart lost it, `routr workers` says `finished` or `gone` and gives that step: cleanup then removes the worktree
  through its checks and the worker's record. Never remove such a worker's worktree yourself: its record stays, and
  routr keeps listing it. `unknown` means hc could not say: read its `why` before doing anything.
