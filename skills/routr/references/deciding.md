# routr orchestrator: steps 1 and 2, whether to hand work out and to whom

Read this when you are about to hand out a piece of work, each time. The loop is in the skill's `../SKILL.md`.

Contents: whether to launch at all (two routes, the size of a piece); asking for the facts; the account; changing the
level; what to state before launch.

## 1. Decide whether to launch at all

**First, which of two routes.** Both are yours to use; they are for different things.

- A **routr worker** (`routr dispatch`, then `routr launch`) is for a whole piece that should run somewhere else: on
  another account or another vendor's model. A piece can also go to one because it can run while you do something
  else, or because your own subscription is close to its reserve. Use launch's record template to keep your
  judgement with that worker's run.
- Your **harness's own subagents** (Claude Code's Agent tool and its teams, Codex's or Grok Build's subagents) are for a
  part of a piece you keep: a search, a lookup, a check. They run on your
  subscription, inside your session, and leave no ledger row. Size each one before you spawn it ("Before you spawn
  a subagent" in `worker.md`, with `routr subagent "<its brief>"`): a spawn that names no model gets what your harness chooses, often your own
  model, so name the model and effort you mean on each spawn, where the spawn takes them.

A review that must not share your reading of the work is a routr worker too, whatever its size (launched with
`--isolated` when you have a team, so no team mail reaches it, and started new: an agent reused with `--pane`
keeps what it has read): `do it yourself` in
dispatch's `worker` field reads the size of the work, not who may check it. `settle it with the user first` still comes first.

routr does not stop either route. Everything from here to the
end of the loop (dispatch, the task file, launch, the record) is about a piece that may go to a routr worker.

Launching a worker is not free: it pays a fixed context cost to start. `routr dispatch` advises on this first, in its `worker` field, and you decide: `do it yourself`
when it reads the work as one or two small edits or one command, `settle it with the user first` when the brief leaves them a
decision, and otherwise `worth a worker`, when it can run while you do something else or your own
subscription is close to its reserve. For `worth a worker`, `why` also says when the pieces read as independent.
Whether to split them is the size rule below; if you do, ask routr once per piece.
When this machine has enough runs of that kind of work, dispatch also states how long a worker's first report
has taken here, as routr saw it. Weigh it against your own time for the piece, which routr cannot measure.

Planning is work too. Research, exploration and reviews can go to a worker like any other piece, read-only ones
included, even when you will wait for the result: ask `routr dispatch` about each one you mean to hand out. What
stays with you is what cannot be handed out: turning findings into the plan, the decisions that are the user's,
checking each result, and integrating it.

**Size a piece by what one worker can carry, and be ambitious.** By default a whole feature, or a whole change to
one subsystem, is one piece when one worker can carry it. Split only where the parts are independent and can run at
the same time, or where one must land and be seen working before the next can be designed. Every extra piece starts
a new context, loses detail in the handoff and pays this whole loop again: brief, launch, review, send-back, merge.
As a rule of thumb, follow-on work in the same area goes to the worker that did the first part (`judging.md` has
when it does not).

## 2. Ask for the facts, then decide

    routr dispatch --task-file <the task file you will launch with>

Save its stdout to `<scratch>/advice-<n>.json`.

Ask about the task itself, word for word: the file you will pass to `launch --task-file`. A summary gets advice about
the summary: routr's facts then describe text the worker never sees. `launch --advice` requires matching `dispatch` advice on that exact task, including
reviews (`subagent` advice ranks no accounts and is refused). A standing choice of your own (reviewers on a fixed model and effort, for example) is no reason to skip dispatch: you can still choose it after
reading the advice. Dispatch answers even when its decision model is unavailable; matching fallback advice is valid.
Read `unavailable` before deciding: it names the missing part, the attempted decision model or usage source, and
its fixed failure code and reason. Tell the user before launch when advice was a fallback and what was
unavailable, and judge that part yourself. A later decision model's answer is ordinary advice: `decision_model` names
who answered and earlier failures in `unavailable` do not mean fallback. Tell the user the backup answered and why
the first choice could not answer; judge the missing level yourself only on true fallback, and missing usage separately. The list tries local Ollama after hosted entries because it may need to load,
with an 8 s cut per hosted attempt and one overall deadline (10 s hosted-only, 30 s with local).
Launch carries all saved decision-model entries; older fallback advice
says the attempted model is unknown. A stale usage snapshot shows its age; unknown metered capacity is a valid
reading, and excluded accounts remain in `excluded`. These are separate from a failed read. Keep your
process rules for the worker (what it may and may not do, how to report, git steps) out of that file: they go in `--rules-file`, which launch passes
to the worker and routr does not judge.

First, the brief: if `states_check` or `standalone` reads `no`, fix the brief and ask again. Make the brief self-contained: a worker with no team cannot ask you anything. Even when neither reads `no`, the brief may still be incomplete: check it against part 2 of "Write the task" (`task.md`).

Follow "Deciding" in `../SKILL.md`, settling the work level first.
Use `facts`, `notes`, `subscriptions` and relevant repository or verified outcome evidence. Start from
`subscriptions.advised`: the account the user's settings put first across harnesses, with the reason in `note`. Its
`your_choice`, if present, is the user's model for this level there, so its fit is settled unless the work shows
otherwise. Check fit against the work and consult the harness's models when needed (see `harnesses.md`). An account with
no usable reading stays offered with room unknown.

Go to another harness when the work gives a reason: a reviewer from another family than the builder, or a tool only one
harness has. Say it in `--account-why`. "It is what I usually use" and a line in your notes are not reasons about the work.
A note of yours that says to skip an account may be older than the user's settings: follow the settings, and tell the user
when you think the note still holds.

Do not weigh room between two accounts of one harness: `launch --harness <harness>` takes the one the user's settings
put first, for as long as it has any room. Passing over an account with 10% left sends the work to a seat the user
kept for when that one is empty, and the 10% is lost at the reset. If the account runs out part-way, the worker stops
there and you carry the work on: that is what the user chose.

Dispatch's candidates were filtered for the advised level. If you choose a different level, refresh eligibility:

    routr usage --level <basic|standard|strong>

Use the level you chose. This reads usage and applies the user's account settings without asking the decision model again. Check
`ok` and `level`, then start from its `subscriptions.advised` and that row's `your_choice` if present. When the work calls for another
harness, take the first refreshed row of that harness with room or room unknown. Name the account with `--subscription` at launch:
`--harness`, and dispatch's launch command, go by the saved advice, which ranked accounts and named a model for the advised level.
Give the changed level as the reason in `--account-why` when the account differs from the advice's. With no account left, hold the work or ask the user. If it fails, eligibility was not refreshed. Resolve the error or
hold the launch until you can establish eligibility. Keep the original dispatch file for `launch --advice` and
`record --advice`; the usage response is a capacity view, not a replacement assessment.

Ask about each worker's exact brief before launch. If selection is delayed or intervening work changes capacity,
dispatch the exact task again: launch reads room from the saved advice, not from `routr usage`. A changed brief needs new dispatch advice.

Before launch, tell the user in your own words which level, model, effort and account you chose and why.
Add `--level <chosen>` and `--why "<reason>"` to the launch even when you agree with the advice. Explain the level,
model and effort in that reason. The headline shows both levels and your reason. Name model and effort explicitly
in the launch (for Antigravity the effort is part of the model id, so give no `--effort`).

routr reads usage for each subscription itself; you pass nothing. `routr usage` shows the ranked view without a brief, and
`routr usage <subscription>` narrows it to one account. Grok Build is read in the call. Kiro's reading is refreshed
in the background about once per working session, and `age_sec` shows how old it is. Run `routr usage kiro` to
refresh Kiro immediately if you have reason to think it moved.
