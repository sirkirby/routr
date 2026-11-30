# routr orchestrator: step 4, judge, send back, escalate

Read this before you wait for a worker, and each time one reports. The loop is in the skill's `SKILL.md`.

You are the judge. Rework is normal: a worker often patches the symptom instead of fixing the pattern, and the loop
is how that gets caught. Workers use the skills and conventions the user has set up in their harness; judge the
result against the project's own standards, not just the brief.

- Wait with `herdr agent wait <pane> --until done --until idle --until blocked --timeout <ms>`, then read the tail of
  the pane. (A `wait-output` regex must be anchored to the whole line, `'^\W*VERDICT: (done|partial|blocked)\s*$'`,
  or it matches the echo of your own launch prompt. herdr has reported an Antigravity worker `idle` four seconds into
  work it was still doing.) `blocked` means the agent is showing an approval or question: read it, answer it if it is
  within the task's scope, otherwise ask the user (`herdr notification show`).
- **Never wait without a timeout, and look at a worker that has been working a long time.** Workers are told not to
  ask, but one sometimes does, in its harness's own question box, and herdr does not always read that as `blocked`:
  on 2026-10-11 a Codex worker's question sat under its still-running "Working (29m …)" timer (background terminals
  kept it going), herdr read the pane as `working`, and the question waited for an answer no one gave. When a wait
  times out, or a worker has been working far longer than its task should take, read the last lines of its pane
  (`herdr agent read <pane> --lines 30`). A question there is yours to answer as you would a `blocked` one; the answer
  goes in with `herdr agent send-keys`, not a new prompt.
- Get the worker's FULL report and save it (in a pane, all of it, not just the tail on screen; outside herdr, the
  turn's `report` file, `headless.md`), and take a first read: `routr check --brief <file> --report <file>`. It flags, in a second or less (several on a local model) and the same way every time, a
  report that names no verification, skips part of the brief, admits gaps, reads as a symptom patch, or strays out
  of scope. It never accepts work.
- Then run YOUR check: the diff exists and is in the right directory, the project's tests pass when you run them,
  the change follows the patterns around it. Never trust an exit code, a "success" status, or the report alone: a
  `VERDICT` line, a worker's or a reviewer's, is a claim. Check the branch, the commits and the tests before you
  tell the user where the work stands.
- **Falls short → send it back to the same worker** with the specific points; it has the context, so this is the
  context-preserving fix when the approach is sound. If the approach is wrong, corrections repeat, or the worker
  thrashes, use the evidence to change model, effort or harness and attach the relevant report. Correct missing
  context or changed requirements before blaming execution. You may change the execution within the user's account
  boundaries without asking for each adjustment; reassess the work level only when the work warrants it.
- **One send-back for one review.** Put every finding the builder must act on in one message. A decision that is
  the user's still goes to the user, and a trivial fix is still yours ("Size each review round to what it found",
  below). Where several findings have one cause, state the rule they share and where else it applies, not each
  instance. In the rounds of 2026-10-24 described below, each review found the next instance of the same gap;
  whether stating the rule prevents that is not measured.
- **Stop at the second round that finds the same kind of problem in the same place.** Do not send a third round at
  the same mechanism. Step back instead: take the mechanism out or make it smaller, or rewrite the brief with the
  rule it missed. The builder can make that change when the rest of its work is sound; then get one fresh
  independent review of what changed, which starts the count again. A further round for a different reason is
  fine: say the reason in the send-back. In one orchestration session whose 64 review findings were each judged by
  cause, 20 of the 22 found in a second or third round came from design that was added or widened to answer an
  earlier finding (`docs/evidence.md`, "Workers and leads": one project, one person's judgement). That is why the
  rule exists; whether stopping at the second round lowers rework is not measured.
- **Same worker or a fresh one.** As a rule of thumb, related work goes back to the same worker, which already has the
  context. Unrelated work goes to a fresh worker, even when one is idle: every turn pays for everything a worker already
  carries.
- **Size each review round to what it found.** A decision that is the user's goes to the user; a change in behaviour
  goes back to the builder; a trivial fix (one literal, a typo) you check yourself rather than launching another
  round. On 2026-10-24 one orchestration (observed, not measured) spent up to three cross-vendor review rounds per
  fix briefed as its symptom, each finding the next instance of the same gap; one round surfaced a decision that was
  the user's, and one was spent on a single test literal.
- Keep the user able to follow: one line when you launch (what, where, which model, why) and one line when a result
  lands (accepted, sent back, or escalated, and why).
