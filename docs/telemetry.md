# Telemetry

routr can share anonymous outcomes with its maintainers to help tune its questions. **It is off unless you turn it
on.** routr is open source and defaults to sharing nothing; nothing changes until you say yes.

## Why it helps

routr's questions are kept, re-worded, or dropped on evidence (see [evidence.md](evidence.md)). So far that evidence
comes from the maintainers' own work. What routr read from a brief, next to what the agent then chose and whether the
work came back right, is the only way to tell whether a question gives good advice on other people's work. Findings
are published in aggregate in [evidence.md](evidence.md).

## Turning it on and off

    routr telemetry on        # share, once a day from now on
    routr telemetry off       # stop
    routr telemetry status    # the setting, and when rows were last sent
    routr share               # write exactly what would be sent to a file you can read; sends nothing

`routr setup` asks a person once (default no). An agent running setup for you never turns it on; it is told to ask
you. Nothing is sent, not even by `routr telemetry send`, while it is off, while `ROUTR_TELEMETRY=0` or
`DO_NOT_TRACK=1` is set, or in CI. A setting left by routr 0.1.21 (which shared by default) does not count: it stays off
until you run `routr telemetry on`.

Routr checks the setting and recorded consent before each batch. Each new opt-in applies to the settings file
used to turn sharing on. Routr keeps its identifier and a hash of the settings path locally. With a custom
settings file, use the same `--config` for manual sends. The daily job uses the default settings file. Turning sharing off stops later batches, even if you turn it
back on while a request is in flight. A request already sent cannot be recalled. If the daily job observes an opt-out
while a sender is paused starting a request, `routr telemetry status` can report withdrawal pending in
`why_off`. That one request may still start. Check status again once the sender has resumed or exited.

Each time you turn it on, only rows recorded from that moment are shared. Rows recorded before, or while it was off,
stay on your machine unless you choose to send them with `routr telemetry send --all`.

## Checking that it sends

Run `routr telemetry status`: `last_send` is the daily job's last send (when, how many rows, any error), and `daily_send` says whether the job can run on this install, whether its last run stopped before it could send, and when it runs next (on the first routr command that starts it after that time). `routr doctor` flags a failed send, a run that recorded no send, rows still pending with no send for over 48 hours, and rows pending where the daily job cannot run (a source checkout, which sends only with `routr telemetry send`). Only what happened since your latest `routr telemetry on` counts.

## What is sent

Once a day, the detached background job that also checks for updates sends judgements recorded since the last
send. Only judged work with advice is eligible. For a run opened by launch, the job uses the latest judgement
as `record` wrote that line, including its attempt count and timestamp. Launch and closing lines add nothing
to the send, and no later line changes a judgement. A failed send is retried the next day. Each row holds:

| Field | Example | What it is |
|---|---|---|
| `v` | `3` | the row format |
| `day` | `2026-09-24` | the date the row was recorded; no time of day (the server notes when it received a send) |
| `mode` | `dispatch` | `dispatch` or `subagent` |
| `question_set` | `r5` | which routr questions read the brief |
| `provider`, `decision_model` | `cloudflare`, `clef` | which decision model read the brief, and where it ran (`typesafe`, `cloudflare`, `openai` or `ollama`): only the models routr offers, or a Jev version, are named; anything else is `"other"` |
| `brief_chars` | `1975` | the brief's length, never its text |
| `advised` | level, sure, between, work type, high risk, fallback, facts | what routr read: its level (and the two it was torn between), whether it was sure of it, whether no decision model answered (`fallback`), and yes/no probabilities for its fixed questions |
| `chose` | `codex`, `gpt-5.6-terra`, `high`, `strong` | the subscription, model, effort, and level the agent chose; an extra account (`accounts` in your config) is sent as its harness (`claude-work` as `claude`), never by its own name. The effort is the one the run had: an agent's "default" is sent as your configured default, or as the effort the model id ends in (Antigravity, and a Grok Build id that ends in one); "none" is sent as given, except on Antigravity and for a Grok Build id that ends in an effort, where the id's effort is sent whatever was given; where it came from stays in your ledger and is not sent |
| `outcome` | `done`, `pass`, attempts `1`, seconds `420` | how the work turned out. A historical verdict of `pass` stays `pass`, separate from the check result |
| `subagents` | `[{ advised: "basic", model: "…" }]` | the level advised and the model used for each subagent |
| `row_key` | 32 hex characters | a hash of your install id and the row, so a resend is harmless |

The subscription value in `chose` is `claude`, `codex`, `grok`, `agy` or `kiro`. Old Grok Build ledger rows
with `cursor` are sent as `grok`.

Attempts are a legacy activity count, not a quality measure. This format still sends `1` when attempts are unknown;
the local ledger preserves unknown as null. Extra tries can include launch trouble, scope changes or successful
review follow-ups. For runs recorded with the full form and no launch observations, revisions still have separate telemetry rows. Local `run_id`, `outcome.causes` and `outcome.cause_details` are excluded
from both telemetry and share output, so these rows alone cannot reconcile revisions or classify rework.

Each send also carries routr's version, your OS and CPU type (`darwin-arm64`), and a random install id created on
your machine the first time rows are sent or you send feedback (`routr share` makes none). The install id is not derived from anything about you or your
machine.

Every field is built from an exact list of known values (harnesses, levels, verdicts, efforts, work types, fact
names) or a narrow pattern (the question set, and a Jev version the maintainers try before routr offers it). Anything else is sent as `"other"`. The one field no
list can check is a **model name**: routr has no complete list of worker models. Anything shaped like a model name (letters,
digits, `.`, `-`, `:`, brackets, at most 48 characters and no run of 17 or more letters and digits; no paths, URLs, emails, or tokens) is sent as written. The endpoint also refuses any
row carrying a string longer than 80 characters.

Some older subagent reports included an effort, count or display name in the model field. For recognized
labels routr shares only a fixed model ID. Two historical combined-task formats also identify a single model.
A label starting with `GPT-6 Sol/high` or `gpt-6-sol → high`, followed by a semicolon and a second
subtask with a known level and the same model (`GPT-6 Sol/high` or `gpt-6-sol`), yields one `gpt-6-sol`.
The exact label `inherited Codex` maps to `null` because it names no model. For other strings the
ordinary model-name rule above still applies. For example, `inherited Claude` becomes `"other"` because
of the space, while `inherited:example` fits the pattern and is shared as written. Keep private details
out of model names. The original ledger is unchanged.

## What is never sent

Your briefs or any other text, notes, worker reports, project or repository names, file paths, the ledger's own ids,
hashes of briefs, usage numbers, your decision provider's key, or anything from your code. The run's
`observed` fields, with the fixes you sent back, your calls on them and your reasons, stay in the local ledger.

## Where it goes

- **Endpoint:** `https://telemetry.routr.build`, a Cloudflare Worker run by routr's maintainer.
- **Storage:** a Cloudflare D1 database in the same account. Only the maintainers can read it.
- **Your IP address** is seen by Cloudflare, as with any request, and used by the Worker only as a rate-limit key. It
  is not stored with your rows, and the Worker keeps no request logs.
- **Not shared or sold.** The rows are used to tune routr's questions; what is learned is published in aggregate.

## Feedback

    routr feedback "what worked, what did not"

This is separate from telemetry and works whether telemetry is on or off. It is the only text routr ever sends, and
only what you typed, with routr's version, your OS, and your install id.

## Deleting what you shared

Your install id is how the maintainers find your rows: `routr telemetry status` shows it. Run
`routr feedback "please delete my telemetry"` from the same machine (the note carries the id) and they delete the rows
by hand. If you run `routr uninstall --purge` or remove `~/.local/share/routr`, the id goes with it (a plain uninstall
keeps it), so note it first if you may want your rows deleted later.

## For contributors

The client is [`src/observability/telemetry.ts`](../src/observability/telemetry.ts). A new field in a sent row changes this page in the
same pull request.

Account class, usage reading state, source and window names stay out of anonymous telemetry. OpenTelemetry
export has its own [usage source and window fields](opentelemetry.md#subscription-headroom).
