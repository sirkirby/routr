# routr orchestrator: outside herdr, headless workers

Read this when you are in neither herdr nor the Herdr app. It says what differs from the steps; the loop is in the
skill's `SKILL.md`.

Outside herdr and herdr-core, `routr launch --subscription claude`, `codex`, `cursor`, `agy` or `kiro` starts the worker without a pane: routr runs the
harness's own headless mode (Claude Code's `-p`, Codex's app-server, Cursor's `-p`, one process a turn, Antigravity's `--print`, Kiro's ACP mode) on the user's sign-in, in its worktree (or
`--cwd` without one), held by a routr process of its own. Dispatch, the task file, `--advice`, the
model and effort choice, `check` and `record` are as in herdr. What differs:

- **Follow it from any terminal.** Tell the user a worker can be followed with `routr watch --name <name>` in a terminal
  of their own: it shows state, tools and report paths, never the worker's text, and closing it stops nothing.
- **Every harness, worktrees as in herdr.** A headless Kiro worker has run only against a
  fake and a direct probe of its protocol, not yet end to end through routr: watch its first turn closely. A headless Cursor worker has run end to end through
  routr once, on macOS only. `--pane` and `--direction` are refused outside
  herdr. A headless Cursor runs on a private copy of its config, as in a pane, and needs `~/.cursor/cli-config.json`
  (it is there once the user has signed in to `cursor-agent`). A headless Codex runs without `--dangerously-bypass-hook-trust`: hooks the user has not trusted in Codex do
  not run, unlike in a pane.
  `--worktree <branch>` (with `--base` and `--copy`) works as in step 3 (`launch.md`): routr makes the git worktree itself, under
  `~/.local/share/routr/worktrees`, and the worker runs there. The branch must be new: an existing branch, or a
  worktree folder already there, is refused. The rule is the same too: every worker gets its own worktree, read-only
  ones included. Outside a git repository, leave `--worktree` off: the worker then works in `--cwd`, so give one
  writing worker that folder at a time. A `--dry-run` outside herdr still plans herdr's worktree create and does not
  check the branch.
- **Not from inside a sandbox.** A worker started from your sandboxed shell cannot reach its provider or routr's
  state, so launch refuses there, and so does a send that has to start the worker again; run those as commands outside
  the sandbox. A send to a worker that is running goes over its channel as usual. `wait`, `workers` and `stop` still
  run there and warn that the sandbox may hide a worker's channel: `unreachable` then means the channel did not answer,
  and the worker may still be running.
- **Wait with routr.** `routr wait --name <name>` returns when the worker finishes a turn, fails, stops, is lost or
  does not answer (`unreachable`), or at
  its timeout with `state: "running"`: then wait again, as its `next` says. The default is 90 seconds. `--timeout` takes a
  whole number with its unit, `ms`, `s`, `m` or `h` (`--timeout 110s`, `--timeout 50m`); a number without a unit is
  refused, except `0`, which looks once and returns. In a foreground call, keep it under your own shell tool's command limit (2 minutes by
  default in Claude Code). A
  wait running in the background can be as long as the work, but it is also the longest you go without hearing about a
  worker that hangs: a process that dies is still reported at once. Name several workers to get whichever finishes first.
- **Read each turn's outcome and report.** A turn's `report` is a path to the worker's final message of that turn
  (Codex: its final answer; Cursor: its last assistant message, not the joined `result`; Kiro: the text it wrote after its last tool call, so a Kiro worker that runs a command
  after writing its report leaves only what follows: ask for the report with `routr send`), cut at 1 MB, or null when it wrote none. Read the file and run `routr check --brief <task file> --report <path>`. The final
  message is the report the worker guide asks for; when it is missing or cut short, ask the worker for it with
  `routr send` before you accept the work.
- **A headless worker cannot ask.** A question it writes ends its turn, and the report holds it: answer within scope
  with `routr send`, ask the user what is theirs to answer, then send that. A question the harness itself raises
  (Codex asking its client) is declined, and the turn goes on.
- **Send back with `routr send`.** `routr send --name <name> --task-file <file>` sends a correction into the turn
  that is running (Codex: it joins that turn, and one that arrives just as the turn ends starts the next turn instead;
  Claude: written to its input, where Claude decides whether it joins the running turn or starts the next, not yet
  measured through routr; Cursor, Antigravity and Kiro: routr holds it, `state: "queued"`, and it runs as a turn of its own once the
  running one ends, in the order sent; Cursor's in a new process on the same session) or, when the worker is
  idle, resumes its session with it as the next turn. It keeps the worker's context, so this is the send-back of step
  4. With Cursor, Antigravity and Kiro, a correction does not stop work already under way: `wait` first returns the report of the turn
  that was running, which the correction may change; the turn whose `delivered` counts your message carries the
  correction, so judge that report. When the running work is wrong enough to waste, `routr stop` the worker first,
  then `routr send` the correction to continue the conversation in a new process. A stop
  drops any message routr still holds (`state: "queued"`), and its `warnings` say how many. Send the messages
  that still apply, then verify the resumed turn before you judge the same run.
  `state: "delivered"` means it reached the running worker (Claude: written to its input, not proven read; Antigravity
  and Kiro, between turns: written in, starting a turn; Cursor: never, a correction is queued or resumes it; Codex: accepted by its app-server), not that the worker acted
  on it; wait for the turn's report.
  `state: "unknown"` means it was handed over and no answer came: look with `routr workers` before you send it again.
  Unrelated work is a new launch with its own advice.
- **Background commands.** A Claude worker that left a command running in the background may start another turn by
  itself when that command ends. `wait` reports that turn like any other. Codex's, Cursor's, Antigravity's and Kiro's background
  commands are not tracked: routr closes their input once a turn ends (Cursor's as soon as its task is in; its process
  ends with its turn), which ended each at once in the measured runs (none had a background command left). Whether any
  of them starts a turn by itself, or what happens to a command still running, is not measured; `wait` reports such a
  turn like any other, and a command left in its process group blocks `send` and cleanup (see "Lost"). With Cursor it
  also ends every correction queued behind that turn `not_started`: send them again once it has ended.
- **Look at it.** `routr workers` shows each worker's state, turn, seconds since it last did something, its last
  tool, and its latest report path, never its text. Taking a worker over interactively is not built yet: do not open
  its session with `claude --resume`, `codex resume`, `agy --conversation`, `cursor-agent --resume <session>` or Kiro's own resume (`kiro-cli chat --resume`; whether it opens an ACP session is not measured) while routr may resume it (a `send` would start a second
  process on the same session, and routr cannot see the first). Read its reports instead.
- **Stop and clean up.** `routr stop --name <name>` ends a worker through its own process. Save the report and record your check before removing the run folder. Every worker ends with
  `routr cleanup --worker <name> [--delete-branch]`, the step in its launch result's `next`: it removes the worker's
  worktree with the checks of step 6 (`cleanup.md`; and keeps everything when one fails), then its run folder and reports, so read
  what you need first. It refuses while the worker runs. It cannot see a background command the worker started that
  outlived it: stop those yourself first. Finish a headless worker's worktree with `cleanup --worker`, which checks its
  process first, not with `--path`. Outside herdr, `routr cleanup --cwd <repo>` lists and removes other worktrees
  through git. In the Herdr app it refuses while a terminal is in the worktree; anywhere else it cannot see whether
  something runs in a worktree's folder: run it only for work that has ended. A
  worker launched without `--worktree` worked in `--cwd`: its changes are yours to integrate. A Cursor worker's
  `cleanup --worker` leaves Cursor's own worker-server for its folder running and says so: it is Cursor's, as after a
  `cursor-agent` run there, so leave it. In `pgrep -lf -g <group>` (macOS; `pgrep -a -g <group>` on Linux),
  `…/cursor-agent/versions/<v>/index.js worker-server` and the language server under it are that helper, not the
  worker. When routr still counts the group and it shows only that worker-server and that language server under it,
  they are Cursor's:
  wait for the worker-server to end on its own (about five minutes after its last turn, in the one run timed), then
  send or clean up again.
- **Lost, or something left running.** If a worker's own process dies, `wait` and `workers` say `lost`. On macOS
  and Linux they name the process group its harness ran in while that group still has members (a lost harness, or a
  command that outlived it), and send and cleanup refuse until it is empty. routr never stops a process by a saved
  id: look at the group (`pgrep -lf -g <group>` on macOS, `pgrep -a -g <group>` on Linux), stop it if it is this worker's, then clean up.
  Use the reports to check what the worker actually took before resending or giving your own attempt count.
  A message the lost holder was still holding can remain in routr's round count.
- **Unreadable.** When a worker's `state.json` or `worker.json` is there and cannot be read, `workers` says
  `unreadable`, `wait` keeps waiting, and cleanup refuses rather than guess: the error names the file. Stop still
  stops a worker process that answers, and send still delivers to one when only `state.json` is unreadable; otherwise
  they refuse too. A marker its process writes (`gen-<n>.claim`, `.ready`, `.released`) that cannot be read makes the
  worker `unreachable`, and send, stop and cleanup name it the same way.
  Run the command again in a moment (on Windows another process may have held it). If it stays unreadable, routr will
  not act on that worker: check the file's permissions, or whether it is damaged; then make sure nothing of it still
  runs, finish its worktree with
  `routr cleanup --path`, keep what you need from its run folder (the error's `next` names it), and remove that folder
  yourself.
