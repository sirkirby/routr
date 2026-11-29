# routr orchestrator: step 5, record

Read this when you record a worker, each time. The loop is in the skill's `SKILL.md`.

Keep each worker’s advice when you ask for it. Follow the record entry in launch’s `next`, fill its placeholders,
and add `--note` and `--report` after verifying the result. Never borrow another worker’s advice; with no advice for
a worker, record nothing. `record` is the only command that writes to the ledger: it appends one line to the user's
ledger.

    routr record --advice <file> --task-file <this worker’s task file> --subscription <s> --model <m> --effort <e> \
        --level <the level you settled on> --verdict <done|partial|blocked> \
        --check <pass|fail|none> [--report <file>] [--subagent "<subtask> → <level> → <model> → <effort>"] \
        [--attempts <n>] [--seconds <n>] --cause <cause> [--cause-detail <tag>] [--run-id <id>] [--launch <launch_id>] \
        [--note "<reasons for the model, effort and account; what happened>"]

Launch's record template fills `--launch` with its `launch_id`: keep it. The row then takes that launch's project,
the repository the worker was in, wherever you record from.

Pass `--level` explicitly, even when unchanged, and use `--note` for separate model, effort and account reasons,
any level override, and the observed result. Keep the original advice intact: selecting a larger model alone does
not change the work's difficulty.

`--effort` is what you launched with. Write `default` if you passed none: routr records the effort the run had, and
says where it came from in `chose.effort_from`: `model id` on Cursor and Antigravity, whose ids carry it
(`grok-4.7-high`); `config default`, your configured `default_effort`, on a harness that takes effort separately; or
`given`, what you wrote, kept as it is when neither says (no default set, or no effort in the id).
`--verdict` is the worker's own VERDICT line. `--check` is your verification. Pass the saved report with `--report` so
the worker's subagent choices are recorded too. `--attempts` counts observed tries by this worker; a partial report
does not establish a count. Omit it when unknown.
`--seconds` is elapsed time from handoff through your verification, including waiting and corrections, or until the
run stops. Omit it when unknown. A pass means you verified and accepted the result.

Classify extra work with repeatable `--cause`, on every record: launch's template carries it. `execution` for
correcting work against the agreed brief (including fixes you made yourself); `brief` for missing or ambiguous
context; `scope` for requirements added later; `review` for a successful review finding issues and checking their
fixes; `launch` for trouble starting or delivering the prompt; `unknown` when the cause is not established. Several
may apply. `review` says where a problem was found, not where it came from, so give the cause it found beside it
(`--cause review --cause brief`). Use `--cause none` alone when no extra work occurred. Attempts alone never
establish model failure.

Name what kind of extra work it was with repeatable `--cause-detail <tag>`: a short tag in your own words, lowercase
with hyphens (`copied-existing-code`, `unchecked-claim`, `parallel-briefs-same-rule`). Reuse the same tag for the
same kind, so `routr assess` counts them together by project. When a tag comes back in the same project within
`cause_repeat_days` (7), record's `next` says so: a second time is usually a rule your briefs are missing. Add it
before the next launch (a line in your brief template, or a check in the repository), then revise the row with
`--run-id` and say which in `--note`. Tags stay on this machine like notes; telemetry and OpenTelemetry never send
them.

Record each worker separately, including failed start attempts and workers replaced during escalation. A preflight
refusal starts no worker and has no record template. Each new record returns a new `run_id`; a revision keeps it. Advice must belong to
that worker’s exact task. To revise the outcome for that same worker, pass its returned
`--run-id` and the same advice, project, subscription, model, effort and level, with the complete updated outcome.
Follow record's `next`: only `done` with `check pass` proceeds to integration and cleanup; otherwise send the work
back or escalate, then verify and revise the row before cleanup. Every success includes a `kind: "do"` revision
template with that run's identity already filled, including its resolved effort and chosen level; fill verdict,
check and note. Advice, task and ledger paths in the template are absolute, so you can follow it from another folder.
For advice piped on stdin, save that same advice to fill the template's advice-file placeholder.
`--run-id` takes `run_id` from record's earlier output, not `id` (the advice id). If it is unknown, follow `next`
to read the worker's `run_id` from that earlier output or its row for this advice id in the selected ledger.
A fresh dispatch has a new advice `id` and is refused for a revision, even on the same task.
If the original task file is gone, revise without `--task-file` and say so in `--note`.
Omitted `--note`, `--report` and `--subagent` preserve the existing note and subagent choices. To replace them, supply
the new note or report/subagent list; an empty note clears the note, and `--subagent none` clears the list.
`assess` counts the latest revision once. It keeps old rows without run IDs separate. Only `done`, `check pass`,
`attempts 1` and `cause none` count as accepted first pass. The ledger stores a brief hash and length, never its text.

`routr assess` reports verified acceptance, causes and capacity without automatically recommending a different model
from attempt counts. A failure can justify immediate recovery; repeated comparable verified outcomes can inform
future choices. Review the actual work and correction causes before generalizing. Session evidence and the local
ledger support judgment, not a model ranking or automatic learning across sessions. Persistent changes to the user's
configured preferences remain explicit. Run IDs, notes, causes and cause details stay local. If the user turned telemetry on, recorded
rows also reach routr's maintainers (anonymous, never text; `routr share` shows exactly what).
When you finish a long run, mention `routr assess`, and that `routr feedback "<text>"` sends the maintainers a note.
