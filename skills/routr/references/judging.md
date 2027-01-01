# routr orchestrator: step 4, judge, send back, escalate

Read this before you wait for a worker, and each time one reports. The loop is in the skill's `../SKILL.md`.

You are the judge. Rework is normal: a worker often patches the symptom instead of fixing the pattern, and the loop
is how that gets caught. Workers use the skills and conventions the user has set up in their harness; judge the
result against the project's own standards, not just the brief.

- Wait with `routr wait --name <worker>`. It returns on new outcomes, input, a team worker's question, malformed records, or timeout.
  When its `unavailable` names `team`, it could not read your team's mail (a sandbox around the command can cause it): check `routr inbox --open` for a worker's question.
  Read the worker's row and `next` for the screen, report or recovery step. Wait by name only on workers you launched.
  If the row has `uncommitted`, follow the Git status step before judging or sending the worker back.
  Its turn may have ended before it committed, or it may have written files for you to read.
  An unnamed wait follows your team workers across a clear when you keep your address. For workers
  outside the team it checks the launch session. After a clear, follow your isolated workers by name.
  Other workers appear in `elsewhere`. With neither team nor session it uses your pane or tab, including
  unknown places. Outside both it includes all such records.
  Worker news is usually reported once. A harness question can repeat. Answer a worker's `questions` entry
  when you see it.
- When all you can do is wait, run `routr wait --mail` in the background in your Git project. Add `--name <worker>`
  to narrow the workers. The listener picks up new turns and, without names, new launches too.
  Keep it running while you wait where completion starts a turn. If `where.listener` warns otherwise,
  check `routr inbox` even if no reminder arrives. Check the worker rows even when unread mail ends the wait. Read each of the
  `messages` with `routr inbox read <id>` before listening again, or the same unread mail will return at once.
  A wait that fails because what started it has ended marked nothing as said: if your session still runs, run it again.
  Let your harness hold the wait in the background. Started with the shell's `&`, a wait whose shell then exits is one
  routr can no longer tie to your session: once you have run no routr command for a while, senders are no longer told
  that it reaches you.
- Give a worker a message with `routr send --name <worker> --kind <fix|other> --task-file <file>`
  (to a pane worker, at most 30,000 bytes with the reminder routr adds; `state: "unknown"` means routr cannot
  tell whether it arrived: read the pane before you send anything again); a turn a pane worker took another
  way (a prompt you sent with herdr, something the user typed) can be reported once routr sees it idle. Use
  routr to send corrections so they count toward the run's rounds. Supply your own observed count if you sent
  work another way. `needs_input` means the agent is
  showing an approval or question: read it, answer it if it is within the task's scope, otherwise ask the user (in
  herdr, `herdr notification show`). (herdr can report an Antigravity worker `idle` while it is still working.)
- **Keep a foreground wait within your command tool's limit.** The default is 90 seconds without `--mail`. A listener has no default time limit. Set `--timeout` with
  a unit (`110s`, `50m`), or use `--timeout 0` to check once. When a wait times out, or a worker has worked far longer than its task should take, inspect
  its pane with `herdr agent read <pane> --lines 30`, its terminal with `hc read`, or a headless worker with
  `routr workers --name <worker>`. A question can show as working and wait for an answer no one gives. Answer one within scope with
  `herdr agent send-keys` or `hc keys`, not a new prompt.
- **If the worker is unreadable, read `next`** even when the overall state says `running`. Retry a temporary
  read failure and inspect a malformed record. A stop result of `unknown` leaves the stop unconfirmed.
- Get the worker's FULL report and save it (in a pane, all of it, not just the tail on screen: read more lines until you have its start; outside herdr, the
  turn's `report` file for a headless worker, or `hc read` for a terminal worker), and take a first read: `routr check --brief <file> --report <file>`. It flags a
  report that names no verification, skips part of the brief, admits gaps, reads as a symptom patch, or strays out
  of scope. It never accepts work.
- Then run YOUR check: the diff exists and is in the right directory, the project's tests pass when you run them,
  the change follows the patterns around it. Never trust an exit code, a "success" status, or the report alone: a
  `VERDICT` line, a worker's or a reviewer's, is a claim. Check the branch, the commits and the tests before you
  tell the user where the work stands.
- **Falls short → send it back to the same worker** with the specific points; it has the context, so this is the
  context-preserving fix when the approach is sound. If the approach is wrong or the worker thrashes, use the evidence
  to change model, effort or harness and attach the relevant report. Correct missing context or changed requirements
  before blaming execution. You may change the execution within the user's account boundaries without asking for each
  adjustment; reassess the work level only when the work warrants it. When fixes repeat, question the fix before you
  change who makes it ("Question a fix before you repeat it", below).
- **One send-back for one review.** Put every finding the builder must act on in one message. A decision that is
  the user's still goes to the user, and a trivial fix is still yours ("Size each review round to what it found",
  below). Where several findings have one cause, state the rule they share and where else it applies, not each
  instance, so the builder fixes the rule and not the one case.
- **Say what each message is.** `--kind fix` sends back work that came back short, whoever found it; `--kind other`
  is everything else: an answer, a question, a check you ask a reviewer for, the rest of a message you just sent.
  `send` answers with `fixes`, the fixes routr has counted for that work, less any a stop dropped (null when it
  refused before counting), and a `--takes-over` launch with the `fixes` it carried. `all: false` means there may be more than routr could count, so question the fix yourself
  without waiting for routr to ask. Send one fix at a time and read its answer first: a fix sent while another is on
  its way is checked without it.
- **Question a fix before you repeat it.** At the third fix to a piece of work, or sooner when a review finds the
  same kind of problem in the same place again, do not pass the next finding on. Decide first what it is:
  - the design underneath is wrong (`--call design`): change the design. Take the mechanism out or make it smaller,
    or give the builder the rule the brief missed, then get one fresh independent review of what changed;
  - an edge case hardly anyone will meet (`--call edge-case`): it may need no fix at all;
  - a real new defect (`--call defect`): send it.

  From the third fix on, `routr send` hands nothing over until you give that call with `--why "<short reason>"`
  (one line, at most 500 characters; both go with `--kind fix` only, and together, and you may give them sooner).
  It answers `state: "refused"`, `message.why: "call_needed"` and the command to send again in `next`. Answer
  as the judge, not to get past it. From the fourth, read the code and check the design yourself before you send
  anything. Once you have answered, the fix goes: routr refuses no number of them.
- **The count goes with the work, not the worker.** A new review does not start it again. When another worker takes the
  work over, give the launch that hands it the task `--takes-over <launch_id>`, the id of the launch it replaces. A
  reviewer replaces no builder, so its launch has none.
- **Same worker or a fresh one.** As a rule of thumb, related work goes back to the same worker, which already has the
  context. Unrelated work goes to a fresh worker, even when one is idle: every turn pays for everything a worker already
  carries.
- **Size each review round to what it found.** A decision that is the user's goes to the user; a change in behaviour
  goes back to the builder; a trivial fix (one literal, a typo) you check yourself rather than launching another
  round.
- **Keep the user able to follow**: one line when you launch (what, where, which model, why) and one line when a result
  lands (accepted, sent back, or escalated, and why).
