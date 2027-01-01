# routr orchestrator: step 5, record

Read this when you record a worker, each time. The loop is in the skill's `../SKILL.md`.

Use the record entry in launch's `next` after you check the work, while its report is still available.
Keep the launch id and the ledger from the template so your judgement lands on the worker's own row.
When the template asks for advice and worker choice, follow the full form below.

    routr record --launch <launch_id> [--level <level>] --verdict <done|partial|blocked> \
        --check <pass|fail|none> --cause <cause> [--report <file>] [--note "<reasons and result>"]

The launch id selects the run. The command needs a verdict and check. Omit `--level` to keep the launch choice
or, on a revision, the last recorded level. Give it to change the level. Use `--note` for why you changed it
and what you verified. A larger model alone does not change the work's difficulty.
Take `--verdict` from the worker's report and supply your own `--check`.
A pass means you verified and accepted the result. Give the saved `--report` so routr can read its subagent
choices. Use repeatable `--subagent "<subtask> → <level> → <model> → <effort>"` for choices you supply yourself.

When launch saved the row, leave `--attempts` and `--seconds` out if routr's readings fit: it counts the task and
each message it accepted for the worker up to this record, one still queued included. Record again after work you send back, so the count and your verdict
are of the same moment. Pass your own count when you know of rounds routr could not see, or when record warns
that it could not count them. A count you gave stays until you give another: pass the new one each time you record again. Give an explicit duration when the launch-to-record time
would include unrelated waiting. A partial report alone establishes no count.

record's `fixes` is another count: the fixes sent to this run's work, those a `--takes-over` launch carried over
included, and your calls on them (`all: false` when there may be more than routr could count). Attempts count sends to the harness. Team replies stay in the inbox and add no attempt. Judge repeated corrections by `fixes`. `routr assess` counts the runs that had fixes, and
your calls by kind, each under the run it was made on.

Classify extra work with repeatable `--cause` on every record. Use `execution` for correcting work against the
agreed brief, including fixes you made, `brief` for missing or ambiguous context, `scope` for added requirements,
`review` for a review that found issues and checked their fixes, `launch` for start or delivery trouble, and
`unknown` when the cause is unclear. Give the cause a review found beside `review` (for example,
`--cause review --cause brief`). Use `--cause none` alone when no extra work occurred. Attempts alone never establish
model failure.

Give repeatable `--cause-detail <detail>` with a cause other than `none`. Use up to 40 characters of lowercase
letters or digits, with single hyphens between words (`unchecked-claim`). Reuse a detail so `routr assess` counts it by project. When record's
`next` points out a repeat, add what would have caught it before the next launch, such as a line in the brief
template or a repository check. Revise this run and name what you added in the note.

Record each worker separately, including workers replaced during escalation. When you send work back, revise
the same run with `--launch` and the same ledger after you verify again. Follow record's `next`. Only a
`done` with `check pass` proceeds to integration and cleanup. Other outcomes call for rework or escalation.
Include the complete updated judgement. Omitting the note or subagent evidence preserves it. An empty note
clears the note and `--subagent none` clears the list.

## When the launch has no row

Use the full form for a worker started by hand or a launch with no ledger row. If record names another ledger,
use that path. If it warns `launch_not_found`, it created a new row from your inputs. Check the ledger before
using the full form so you judge the original row when it exists. Keep `--launch` when you have the id.

    routr record --advice <file> --task-file <task file> --subscription <s> --model <m> --effort <e> \
        --level <level> --verdict <done|partial|blocked> --check <pass|fail|none> --cause <cause>

This form has no flag for the reason you gave launch in `--why`: put it in `--note`, or it is lost at cleanup.

Use the dispatch advice for that exact task. If record reports an invalid subscription ranking, dispatch the task
again for fresh advice. A preflight
refusal supplies no record template. A failed launch with a template saying the task was never delivered is
recorded as blocked with check none and cause launch. The full form needs the worker choice. Use `--effort default`
if you passed none at launch. For an inline task, omit `--task-file` and explain the unchecked advice in
`--note`. Supply attempts and seconds when you know them. For a full-form revision without a launch id, use
record's revision template with its `--run-id`, original advice and worker choice. Take the run id from
`run_id` in record's answer. If the original task file is gone, omit it and explain why in the note.

`routr assess` counts judged runs once and says how many still await judgement. A first-pass acceptance needs
done, check pass, one attempt and cause none. Its tables hold judged runs of any age: read a row's `last run`
before its count, because the row with the most runs can be a model the user has since left. Check the actual work and reason for corrections before using
past results to choose model, effort or account. Run ids, notes, causes and cause details stay local when sharing
anonymous telemetry. `routr share` shows the judgement fields as telemetry would send them (an unknown attempt
count reads 1 there); judge attempts from `routr assess`, which counts unknown ones as unknown. For a run launched
with `--ledger <file>`, give `routr record`, `routr assess` and `routr share` the same `--ledger <file>`: each reads
the default ledger otherwise.
