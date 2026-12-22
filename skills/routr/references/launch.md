# routr orchestrator: step 3, launch

Read this when you launch a worker, and when a launch comes back `needs_input` or `failed`. The loop is in the skill's
`SKILL.md`; writing the task is `task.md`.

Contents: every worker gets its own worktree; the launch command and its flags; reading its answer; `needs_input`;
the sequence launch performs.

**Every worker gets its own worktree.** Pass `--worktree <branch>` to `routr launch`: it creates a git worktree of the
repository in `--cwd`, which herdr opens as a workspace nested under the repository in the sidebar, and launches the
worker there. This is the rule for read-only workers too. The user can find every worker in one place and click into
it, your own tab stays clean, and no worker works in the main checkout. A worktree is not a fence: the harness runs
with its own permissions, so the brief and your rules say which files a worker may change. A worktree holds tracked files only: if the
work needs an untracked file or folder (a local config, test data), pass `--copy <path>` for each one and the
launcher copies it across. Never copy a file holding secrets unless the task needs it. Worktrees live under
`~/.herdr/worktrees`; Claude Code counts a worktree as its repository, so a worker is asked whether to trust the
folder only when the user has never trusted the repository in Claude (run `claude` in it once and choose Yes). Outside a git repository there is nothing to nest under: leave `--worktree` off and the launcher
splits a pane beside you.

A worktree's branch starts at the checkout's current commit. Work that builds on another worker's branch (stacked
work), or a reviewer of one branch or commit, gets `--base <ref>` as well: the branch, tag or commit id to start
from. Use it rather than making the worktree yourself with herdr or git: a worktree made outside routr comes with no
cleanup command in a launch result to finish it with.

**Launch.** `routr launch` does the whole sequence in one call. It splits the pane, checks that the user's shell
is ready, applies that harness's permissive flags and its model and effort syntax (chosen so it asks nothing at
startup), waits until the agent is ready, wraps your task in the opening and closing lines, and prints one JSON
object describing what it did.

    routr launch --harness <harness> --name <agent-name> \
        --cwd <repo> --worktree <branch> [--base <ref>] --model <id> [--effort <level>] --task-file <path> \
        [--rules-file <path>] --advice <file> [--timeout <duration>] [--dry-run]

`--harness` is the harness your model runs on (`claude`, `codex`, `grok`, `agy`, `kiro`). launch takes its account from
the task's advice: in `subscriptions.ranked`, that harness's first row with room or room unknown, by use (`first`, `normal`,
`fallback`). Room is as the advice read it. The answer's `subscription` says which account it took.
`--subscription` names the account yourself, in place of `--harness`: a harness's own name is the login it has by default
here, which may be the one the user keeps for last, and `claude-work` an extra one. Use it for a launch with no task (nothing
compares its account with the others: look at the user's settings yourself), when the advice lists no accounts, or with a reason.
launch refuses a fallback account while the advice has another one of that harness in `first` or `normal` use with room or room unknown, unless
`--account-why "<reason>"` says what the advice could not know (at most 500 characters, kept in the local ledger). Little room
left is not such a reason. Which harness the work goes to is your call: to go to another one than the advised, name it in
`--harness` and give the reason in `--account-why`, which is kept with the run. launch warns when you take a fallback account before
its turn without one, and starts nothing when the advice has no account with room on that harness. When the account is not the one the advice puts first (`subscriptions.advised`), `account` in the answer holds `advised`, `chosen` and `why` (null
when you gave none), also where launch refused it for want of a reason: `ok` says whether the launch went through. A dry run answers it too and starts nothing. When a worker was started, the user hears it in your launch line.
When that harness's accounts changed in the user's settings since the advice (or its own name is another login now), or the
one that would come first was due to have room again by now (its `room_at`), launch asks for a new dispatch of the exact
task, unless you named an account not kept for fallback yourself; an extra account that now names another folder always needs one.
`routr usage` or a reason does not stand in for it. Pass no `--pane` where the settings list more than one
account of the harness, except in routr's own rerun: an existing pane keeps its own shell's environment, so the worker could
run on another account (launch refuses it for an extra account, and cannot see it for the harness's own name).
`--name` is the worker's name for as long as it exists, and what every later command takes: launch refuses a name a
worker still holds. Finish that worker first (`routr cleanup --worker <name>`), or choose another name.

- `--model` is required: never let a harness pick its own default, which may be its largest model. Effort goes in
  `--effort` where the harness takes it separately. On Antigravity the model id carries it: leave `--effort` off,
  as routr refuses it there. On Grok Build routr passes the level without checking it, since Grok Build lists none,
  and warns; it refuses one beside a model id that ends in an effort (its section of the harness notes says what to
  look for), and passes none into an existing `--pane`, which keeps the environment it started with. On Kiro, `--effort auto` (its suggested default,
  with `--model auto`) passes no flag and leaves effort to the model; a level is passed, but Kiro remembers it as
  the user's default for that model, and a model without effort ignores it. Kiro also runs its default on a model id
  it does not know, without a word: launch checks the id against Kiro's own list (`kiro-cli chat --list-models`)
  before it opens a pane or starts a headless worker, and names it in `unavailable` when it could not read the list.
  `--model`, `--effort` and the two fallback flags refuse ASCII quotes and U+2018–U+201E on every path, including dry
  runs: PowerShell treats these as quotes. This is a quoting check, not a model allow-list.
- `--subagent-model` and `--subagent-effort` are opt-in fallbacks for subagents whose spawn names no model or effort,
  such as those a skill starts. The worker judges each spawn using `routr subagent` and its knowledge of the code;
  the lead judges the worker's model, effort and account, then whether its `SUBAGENTS` lines were sound. Leave these
  flags off unless you have a reason for this worker.
  The flags are independent; omitting either supplies no setting for it. Claude Code takes
  environment variables: a new pane gets them through its split, a headless process
  through its environment. An existing `--pane` gets none, with a warning; on a retry it keeps what the original
  split supplied. Codex takes TOML string config overrides on a new process, including in an existing shell. An
  already running agent keeps its original settings, with a warning; no fallback is applied to it. launch warns
  when the effort flag is given, since an older Claude Code may not take it. For Grok Build, Antigravity and Kiro routr has no
  setting for all subagents: either flag is refused with `error` before any harness, pane or worktree call. `start`
  and a dry run show what launch passes. `references/worker.md` has what each harness takes on a spawn.
- `--task-file` holds your task alone (parts 2 and 3). Only a pane can be launched with no task (no `--task-file` or
  `--task`): it is left ready and unprompted, and its first task goes through `routr launch --pane <pane>` again,
  with that task's advice (`routr workers --name <name>` gives the command). On an extra account that rerun is
  refused once its harness runs in the pane (launch cannot tell which account it is on): launch an extra account
  with its task. A headless or Herdr app launch with no task is refused.
- `--rules-file` holds your process rules, added after the task. routr passes them on without judging them, and
  `--advice` compares the task alone.
- `--advice` takes the advice file you saved from `routr dispatch`. launch compares the text that advice was about
  with the task it sends. A task requires usable JSON advice (nonempty `id` and `brief_sha`, no `ok: false` or `error`)
  with a matching `brief_sha`: otherwise launch refuses before any harness, pane or worktree call. Dry runs make the same checks, return `ok: false` with `error` on a refusal, and plan what they can.
  With no task (no `--task-file` or `--task`) there is nothing to compare, and no `advice` field.
- routr answers no question: not the user's shell (its plugins and startup files ask their own), not a harness at
  startup. It passes each harness's own flags so none is asked (Kiro `--trust-tools=*` in a pane, Codex
  `--dangerously-bypass-hook-trust` for its hooks review), and, where the harness has one, a flag that trusts the
  worker's folder for that run only and saves nothing (Grok Build `--trust`, Codex `-c projects=…`, Kiro V3 `--trust-workspace`
  in a core terminal). Claude Code and Antigravity have none, and still ask to trust a folder outside a trusted one; in a
  core terminal Kiro V3 asks about its trust-all-tools mode until the person has answered once (`references/harnesses.md`).
  Anything asked anyway comes back to you as `needs_input` (below). `--trust` is no longer accepted.
- A cmd shell expands `%` and `!` in a folder path even inside quotes, so launch refuses (`failed`) to type such a
  folder into one: use a folder without them, or a pane running PowerShell. In a PowerShell or cmd pane it also refuses
  a folder path with a typographic quote (‘ ’) in the harness's command, which herdr would type broken; in a fish pane,
  one with a backslash before another backslash or a quote, or ending in one, which fish would read changed.
- `--timeout <duration>` is how long launch waits for the worker to get ready. In a pane it is one budget for its
  shell, its agent and the agent taking the task, all together; in the Herdr app, the wait for the worker to start.
  A headless launch keeps waits of its own, so it can take longer. A whole number with its unit (`120s`, `2m`; the
  default is 120s). Digits without a unit, and 0, are refused.
- `--dry-run` requires `--model` and prints `would_run` without executing worker actions (no `would_run` when an argument is refused or `--harness` finds no account). It may queue a planned
  span when OpenTelemetry export is on, but creates no launch index entry. It plans a pane launch wherever you are,
  and returns `ok: false` and `error` when that launch would refuse its arguments, folder, task, advice or account. It does
  not check the environment, sign-in, whether the named subscription is on, whether the worker's name or worktree can be taken,
  or whether Kiro lists the model, so a real launch can still refuse what a dry run planned (a headless launch with no task).
- Give `--takes-over <launch_id>` when this worker replaces another on the same work: the count of fixes sent to it
  goes on from there (`judging.md`). routr finds that launch in the ledger `--ledger` names, else the one the
  earlier worker's folder names, else the default: when the earlier launch had `--ledger`, give the same one here and
  on a retry, as its folder may be gone by then. Leave it off for a reviewer and for new work.
- Give `--ledger <file>` when the user wants this run in a separate ledger. Keep the record template's ledger
  argument so you judge the row where launch wrote it.
- Read the JSON it prints. `state` is `planned` (from `--dry-run`), `ready`, `prompted`, `needs_input`, or `failed`.
  When launch could not write a pane worker's record, `worker` is absent and `next` says to follow its pane with
  herdr: `routr wait` and `routr send` by name cannot reach it, and cleanup takes the pane or worktree form.
  `headline` says what happened. `warnings` states facts about the call. `steps` says what it did, in order. Follow `next`: it includes
  the cleanup command (step 6, `cleanup.md`) and, after a start or task-submission attempt, this worker’s record template.
  Preflight refusals have no record template; dry runs with matching advice include the planned template. A failed
  launch that never submitted a task says so in the record step and uses `blocked` with `--check none`.
  Use the form launch gives you. When its record template asks for advice and worker choice, keep those inputs,
  any launch id and the ledger path together so you can record the check later (`recording.md`).
- **`needs_input` is yours to decide.** Something in the pane waits for an answer routr does not give: a shell's own
  question, a harness's startup question, a worker that has not started. `screen` is top-level (what the pane shows; withheld once the task was sent, since it then shows the brief).
  `needs_input` holds `why`; when herdr read the pane, `herdr` (its reading: the state and the rule `herdr agent
  explain` matched; when a worker launch started still read `blocked` but explain read its screen as another state
  until the timeout, `explained` holds that state and `rule` is left out, since that rule is not the question's); and
  a `note` when routr knows something of that harness. Read `why` and `next` first. `next` says how to carry on. Answer what is within the task's scope yourself, with
  `herdr pane send-keys <pane> <keys>`: a question your own launch raised, a folder you created, the user's shell
  asking whether to load a file. Ask the user for anything that is not yours to answer: a password or other secret, a
  sign-in, a folder you did not create, anything that cannot be undone. Then follow `next`: before the task was sent it
  is usually the same `routr launch` with `--pane <pane>`, which carries on from the shell, or adopts the agent already
  running there and sends it the task (for an extra account whose harness has already started there, `next` asks for
  a new pane instead, since routr cannot tell which account that pane's agent is signed in to). Use the command `next` gives, not your first one: it names the account launch chose. It adopts only an agent of the kind you asked for that is idle (or done) and ready for input, in `--cwd`, and keeps
  the model, effort and sign-in it is running; it never waits on an agent it did not start, since one it waited for could have
  work of its own. Following `next` right after you answer works when herdr already reads the agent idle (launch checks
  herdr's live reading, so a `blocked` state herdr has not yet updated does not stop it). Otherwise it comes back as
  `needs_input` (the agent is starting or working): wait until it is idle (`herdr agent wait <pane> --until idle`)
  and run it again. A task you gave inline with `--task` is never printed: give it again.
- `prompted` in a pane or the Herdr app means the worker took the prompt and started, not that it finished
  (headless, it can mean only that the task was written to the harness: `headless.md`). Waiting for the work is step 4 (`judging.md`).
- launch sends the task once, and herdr's own state says whether the worker took it. When herdr sees no activity at
  first ("the prompt stalled": a harness still starting, a slow connection), launch waits for the agent to start
  (`steps` then holds `prompt_wait`) and never sends the task again or presses a key for it: herdr's rule is that a
  stalled prompt may still have arrived. If the agent has not started by the end of the timeout, the result is
  `needs_input`, and its `next` says: do not launch it again; read the pane; press Enter if the task sits unsent in
  the input box (`herdr agent send-keys <pane> enter`); and if the box is empty and the agent never started, the task
  never arrived: run the `routr launch` command `next` describes, which wraps and sends it again. Never
  send it with a bare `herdr agent prompt`: launch wrapped it (the opening, your rules, the closing line), and a bare
  prompt would arrive without them.

`references/harnesses.md` says what to do with each harness. Read its entry when a launch surprises you or when you
are choosing a model. A new worker's task always goes through `routr launch` with its own advice.
The sequence below explains what launch performs; it is not a route around the advice check:

1. `herdr worktree create --cwd <repo> --branch <name> [--base <ref>] --no-focus`; split the root pane it returns
   (`herdr pane split <root pane> --direction right --cwd <worktree path> --no-focus`, with the trace-context
   carriers as `--env`), close the root pane, and use the new one.
2. Read the pane; wait for a clean shell prompt before typing ("For every harness" in `harnesses.md`).
3. `herdr agent start <name> --kind <kind> --pane <id> -- <permissive flags>`.
4. **Read the pane after every start**, whatever state herdr reports. A startup question may be showing under any
   state, and `herdr agent explain <pane>` says what herdr's rules matched; a screen they do not know reads as
   `idle`.

   <!-- startup-input -->
   Read the pane and its options before sending keys: the default answer can be "No, exit". Accept folder trust only
   for a directory you created or a worktree of the repository the user already has you working in; otherwise ask the
   user and leave the pane waiting. For other startup questions, answer only within scope; ask the user for a secret
   or sign-in and leave the pane waiting.
   <!-- /startup-input -->

5. `herdr agent prompt <pane> "<text>" --wait --until working --until idle --until done --until blocked --timeout <ms>`.

Every worker is finished with `routr cleanup` (step 6, `cleanup.md`). Never reuse a pane
for another worker: keys sent while an agent is exiting land in the wrong place.
