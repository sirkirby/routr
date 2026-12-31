# routr: reading the advice

Read this when you read `routr dispatch` or `routr subagent` output and a field is unclear. How to decide from it is
"Deciding" in the skill's `../SKILL.md`.

Every run command starts with `ok`, `headline`, `unavailable`, `warnings` and `next`. `ok` says whether the command
produced what it is for; a command stopped on an error also carries `error` (a refusal that is one of its outcomes,
such as `send` waiting for your call or `cleanup` keeping a worker, says why in its own fields). Follow `next` for instructions.

`routr subagent "<brief>"` and `routr dispatch "<brief>"` print one JSON object. The brief can also be piped on stdin
or read with `--task-file <path>`.
Ask about the exact text the worker will get, not a summary of it: for a launch, `routr dispatch --task-file <path>`
(the loop in `../SKILL.md` has the whole flow, and `launch --advice` requires matching advice).

- `headline`: the advice in one line. Read it first; the rest is the detail behind it. When the decision-model
  list gives no answer, it starts with `no reading`, names the last failed model and provider, and states the fallback
  level. A reading names the model that answered.
- `unavailable`: what routr could not read, as a list (`[]` when nothing was missing). A `decision model` entry names
  `provider`, the attempted `model`, a fixed failure `code` and its recovery action in `why` (`status` also records a provider error's HTTP status). A `usage` entry names `subscription`, `source`,
  `code` and `why`. Fresh usable readings stay available even after a failed refresh. Otherwise `reading` says
  `unknown` or `kept`; a kept older reading adds `reading_source` and `age_sec`. An internal usage-ranking error
  names `source: "routr"` with no subscription. Read these before deciding, tell the user in the launch line when advice was a fallback, and
  judge the missing part yourself. `check` uses the same field, adding `brief` or `report` for unreadable files.
  A later model's answer is ordinary advice: its headline names that model, and earlier failures in `unavailable`
  do not make it fallback advice. Tell the user the backup answered and why the first choice could not answer.
  Only true fallback and missing usage need your own reading of those parts. `launch` carries the saved decision-model entries and
  says the attempted model is unknown if fallback advice cannot identify it. `decision_model` names the answering model and is absent on fallback.
- `worker`: whether the work is worth handing out at all: `do it yourself` (one or two small edits or one command), `settle it with
  the user first` (the brief leaves them a decision), or `worth a
  worker`. For `worth a worker`, `why` also says when the pieces read as independent: `deciding.md` says when to split. A suggestion with its reason; you know what else is running. From `routr subagent`, a worker is a
  subagent, and `why` gives a subagent's reasons (it runs on your own subscription, so a reserve is not one); from
  `routr dispatch`, a worker you start with `routr launch`. From `dispatch`, `worker.first_report` and a sentence
  in `notes` say, when this machine has enough runs of that kind of work, the time routr saw at least half of
  their workers' first reports within. It is measured, and it is not part of the suggestion: routr cannot time
  work you keep, so weigh it yourself against how long the piece would take you and whether you have other work
  meanwhile. For a worker in a pane or tab it is the time a `wait` looked, so it holds any gap before a lead looked.
- `facts`: yes / no / unclear readings of what the brief says, each with its probability: does it name where to
  work, is the approach left open, is the cause unknown, is the change cross-cutting, are concurrency or stored data
  involved, is it expensive to undo. How decisive and how repeatable the readings are depends on the decision model
  that answered. `unclear` means the brief does not settle it: you can, from the codebase.
  Two facts are about your brief, not the work: `states_check` and `standalone`. When either reads `no`, fix the
  brief before you send it.
- `level`: a one-word summary: `basic` (rote or well-specified), `standard` (must find something out or choose an
  approach), or `strong` (a wrong or shallow result would be expensive and hard to notice). `sure: false` marks
  an uncertain reading or fallback advice. With `between`, routr reports the more likely level, or the lower on a tie.
  An uncertain reading without a spread rounds the model's score. When it was torn, its note can say how often
  that was right on routr's real tasks for the model that answered (`decision_model`), and which way it was wrong. routr never judges which model fits
  the work: a model in the answer is the user's own choice from their settings.
- `notes`: the user's standing preferences and any risk warning, written for you to weigh. They are advice.
- `warnings` (always a list): facts about this call: a config setting routr could not use, an input it ignored or
  read differently, a skipped check, or something left behind. Input examples include an unreadable `--headroom`,
  a flag-like word set aside while stdin supplied the brief, or a flag-like word kept as part of a prose brief.
  Follow `next` for any action the warning calls for; changing the task needs fresh dispatch advice before launch.
- A flag-led invocation without a stdin brief is refused with `ok: false`, without a reading. Quote the whole inline
  brief if it contains flags, or use `--task-file <path>`; follow `next` to correct the input.
- `subscriptions` (`dispatch` and `usage`). `advised` is the account the user's settings put first for this level, and `note`
  says why and who comes after. The order goes by `use`, across harnesses: `first`, then `normal`, then `fallback`, each
  once no account before it has room. Accounts with the same `use` share the work: subscriptions by most room, metered ones
  by turns (`share`, below), and a metered one waits while a subscription of its own harness has room. `candidates` lists
  the accounts with room, or room unknown, by `use`, in name order. `ranked` has them in the order above, with usable headroom marked `live`, `given`
  (you passed it in), `metered` (no window), or `unknown`. `age_sec` is how old the reading is, and `note` says what the harness showed beside
  the number (Kiro: its plan and credits) or why room is unknown. A snapshot too
  old to use has unknown room with its age in `age_sec`; age alone is not a read failure. A metered account with
  unknown capacity is a valid reading. Under `windows` it shows each usage window as the harness reports it: percent
  used and hours until it resets. An account without room has `room_at`, the time it is due to have some again (absent when routr cannot tell), and `subscriptions.note` says it in hours: dispatch again then. The user's reserve shrinks as a window nears its reset, because unused capacity
  expires then. `your_default` is the user's everyday choice on that subscription. `your_choice`, when present, is
  their model and optional effort for the ranked work level. A subscription named
  `<harness>-<name>` is an extra account of that harness: choose from that harness's models, and `launch --harness`
  takes it when the user's settings put it first. `excluded` lists subscriptions the
  user does not give work this hard, any the user turned off, and any whose harness is not signed in (its `why`
  says what to run). An account that is on and not signed in, or whose harness does not answer its sign-in check, gets no work, and
  harnesses sign people out on their own: `warnings` names it with the reason and the first step of `next` asks
  you to tell the user. Tell them once in a session, then follow the other steps; only the user can sign in. The reserve is what the user keeps for themselves: when everything is at its reserve, hold the work or ask
  the user. `class` says how the account is paid for: `included` (a plan), `metered` (pay per use),
  or `unknown`. A limit is one more window; a metered seat with a window has a usable number after reserve.
  Without a usable reading, room is unknown (`usable: null`) and the account stays offered. `use` is the user's choice, independent of billing, and
  unset means `normal`. A metered account taking turns with others of the same `use` carries `share`
  (`weight`, `target` and `behind`: its weight, the part of the launches that
  gives it, and how many launches it is behind that part). It is next when it is further behind than the
  subscriptions, counted together, are; with no launches yet, a subscription goes first. It is a ratio of launches, not a budget or
  a headroom. A metered seat at its limit or reserve leaves it; one waiting for a
  subscription of its own harness has no `share`, and no row has one when the ledger cannot be read.
