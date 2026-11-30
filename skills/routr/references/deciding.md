# routr orchestrator: steps 1 and 2, whether to hand work out and to whom

Read this when you are about to hand out a piece of work, each time. The loop is in the skill's `SKILL.md`.

## 1. Decide whether to launch at all

**First, which of two routes.** Both are yours to use; they are for different things.

- A **routr worker** (`routr dispatch`, then `routr launch`) is for a whole piece that should run somewhere else: on
  another account or another vendor's model, or as a review that must not share your reading of the work. A piece
  can also go to one because it can run while you do something else, or because your own subscription is close to
  its reserve. It gets a ledger row when you record it.
- Your **harness's own subagents** (Claude Code's Agent tool and its teams, Codex's or Cursor's subagents) are for a
  part of a piece you keep that can run while you work on the rest: a search, a lookup, a check. They run on your
  subscription, inside your session, and leave no ledger row. Size each one before you spawn it ("Before you spawn
  a subagent" in `worker.md`, with `routr subagent "<its brief>"`; it also says to spawn only for work that can run
  in parallel): a spawn that names no model gets your harness's default for subagents, or with none set, your own
  model, and focused work on the model you plan with is the waste routr exists to catch.

A review that has to be independent of you is a routr worker whatever its size: `do it yourself` in dispatch's
`worker` field reads the size of the work, not who may check it. `settle it with the user first` still comes first.

routr does not stop either route. Which costs less for the same result is not measured. Everything from here to the
end of the loop (dispatch, the task file, launch, the record) is about a piece that may go to a routr worker.

Launching a worker is not free: it pays a fixed context cost to start. The one comparison measured was of a lead
working alone against the same lead handing parts to its own subagents, on one task: delegating work that did not
split cleanly roughly doubled usage with no gain in quality (`docs/evidence.md`); nothing comparable is measured for
routr workers. `routr dispatch` advises on this first, in its `worker` field, and you decide: `do it yourself`
when it reads the work as one or two small edits, `settle it with the user first` when the brief leaves them a
decision, `split it across workers` when it reads the pieces as independent (apply the size rule below, then ask
routr once per piece), and otherwise `worth a worker`, when it can run while you do something else or your own
subscription is close to its reserve.

Planning is work too. Research, exploration and reviews can go to a worker like any other piece, read-only ones
included, even when you will wait for the result: ask `routr dispatch` about each one you mean to hand out. What
stays with you is what cannot be handed out: turning findings into the plan, the decisions that are the user's,
checking each result, and integrating it.

**Size a piece by what one worker can carry, and be ambitious.** By default a whole feature, or a whole change to
one subsystem, is one piece when one worker can carry it. Split only where the parts are independent and can run at
the same time, or where one must land and be seen working before the next can be designed. Every extra piece starts
a new context, loses detail in the handoff and pays this whole loop again: brief, launch, review, send-back, merge.
As a rule of thumb, follow-on work in the same area goes to the worker that did the first part (`judging.md`, "Same
worker or a fresh one", has when it does not). This is one maintainer's practice on one project, not a measurement.

## 2. Ask for the facts, then decide

    routr dispatch --task-file <the task file you will launch with>

Save its stdout to `<scratch>/advice-<n>.json`.

Ask about the task itself, word for word: the file you will pass to `launch --task-file`. A summary gets advice about
the summary (in the maintainer's ledger, at least 12 of 42 dispatch calls were given one, and routr's facts then
described text the worker never saw). `launch --advice` requires matching `dispatch` advice on that exact task, including
reviews (`subagent` advice ranks no accounts and is refused). A standing choice of your own (reviewers on a fixed model and effort, for example) is no reason to skip dispatch: you can still choose it after
reading the advice. Dispatch answers even when its decision model is unavailable; matching fallback advice is valid.
Read `unavailable` before deciding: it names the missing part, the attempted decision model or usage source, and
its fixed failure code and reason. Tell the user in the launch line when advice was a fallback and what was
unavailable, and judge that part yourself. A later decision model's answer is ordinary advice: `decision_model` names
who answered and earlier failures in `unavailable` do not mean fallback. Tell the user the backup answered and why
the first choice could not answer; judge the missing level yourself only on true fallback, and missing usage separately. The list tries local Ollama after hosted entries because it may need to load,
with an 8 s cut per hosted attempt and one overall deadline (10 s hosted-only, 30 s with local).
Launch carries all saved decision-model entries; older fallback advice
says the attempted model is unknown. A stale usage snapshot shows its age; unknown metered capacity is a valid
reading, and excluded accounts remain in `excluded`. These are separate from a failed read. Keep your
process rules for the worker (what it may and may not do, how to report, git steps) out of that file: they go in `--rules-file`, which launch passes
to the worker and routr does not judge. In 18 of 36 real tasks such rules were 5 to 38% of the text, and they moved routr's
readings.

First, the brief: if `states_check` or `standalone` reads `no`, fix the brief and ask again. A worker cannot ask you
questions. Even when neither reads `no`, the brief may still be incomplete: check it against part 2 of "Write the task" (`task.md`).

Follow "Deciding" in `SKILL.md`: settle the work level, identify suitable model/effort options, then compare accounts.
Use `facts`, `notes`, `subscriptions.candidates`, `subscriptions.ranked` and relevant repository or verified outcome
evidence. Consult the harness's models when needed (see `harnesses.md`); an everyday default does not establish fit.
Among normal metered accounts with room, `subscriptions.share_due` is the user's launch ratio speaking: take it among
suitable options, or say in the launch line why this work goes elsewhere. Unset `use` is normal, whatever the reading.
An account with no usable reading stays offered with room unknown; weigh that uncertainty.

Dispatch's candidates were filtered for the advised level. If you choose a different level, refresh eligibility:

    routr usage --level <basic|standard|strong>

Use the level you chose. This reads usage and applies the user's account settings without asking the decision model again. Check
`ok` and `level`, then choose from its `subscriptions.candidates`; if it fails, eligibility was not refreshed. Resolve the error or
hold the launch until you can establish eligibility. Keep the original dispatch file for `launch --advice` and
`record --advice`; the usage response is a capacity view, not a replacement assessment.

Ask about each worker's exact brief before launch. If selection is delayed or intervening work changes capacity,
refresh with `routr usage --level <chosen>` again. A changed brief needs new dispatch advice.

Before launch, state the advised and chosen level, model, effort and account with a short reason for each choice.
Include the `ROUTR:` line from the skill at every launch, also when the level is the advised one. Name model and
effort explicitly in the launch.

Usage is read by routr itself for every subscription; you pass nothing. Cursor's and Kiro's come from a reading routr
refreshes in the background about once per working session, and at once after an update when the last try got no
reading (its `age_sec` says how old); `routr usage cursor` or
`routr usage kiro` takes a fresh one now if you have reason to think it moved. `routr usage` (no name) shows what routr sees of every subscription, ranked,
without a brief.
