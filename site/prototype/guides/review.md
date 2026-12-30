# Steer and verify the work

Your lead decides what counts as complete. You can redirect work before the first report and ask for evidence before accepting the result.

## Steer work in progress

Suppose you ask for a fix to a nightly export timeout. While the workers investigate, you discover that the total time budget is 20 seconds. Tell the lead what changed.

> The whole export has 20 seconds, including retries. Pass that limit to the implementer and the test writer. Check that both understood it before accepting the fix.

The lead can inspect progress, send the revised instruction and ask the team workers to confirm. A worker can read a question with `routr mail` and reply with `routr mail --answer` inside its turn. A message reaches the inbox first. It takes an explicit reply to confirm understanding.

## When a change takes effect

A team message and a follow-up are different. A worker sees a question when it checks mail. To prompt a check or pass along a changed requirement, the lead can use `routr send --kind other`. This can start another turn and use subscription capacity. Use `--kind fix` for corrections to work that came back short.

| Headless worker | What a follow-up does |
|---|---|
| Codex | Can steer a running turn directly. |
| Claude Code | Receives input. The harness decides whether it joins this turn or the next. |
| Grok Build, Antigravity, Kiro | While busy, queue the follow-up for a later turn. A worker can still check team mail during its current turn. |

A delivery receipt alone cannot tell you what the worker understood. If a reply is missing, check the worker’s state before assuming the change took effect. For panes, tabs and headless details see the [send contract](../../../docs/contracts.md#send). Use the [worker views](watch.md) to inspect progress.

## Compare with the brief

The lead can use `routr check` to compare a report with the work requested. Look for missing checks, skipped requirements, admitted gaps and changes outside scope.

## Reproduce the outcome

For an intermittent export failure, have the lead inspect the change, reproduce the old failure, run the same case with the fix and check adjacent behavior. Ask which cases remain untested.

## Decide what happens next

The lead can return a correction to the same worker or ask for a fresh independent review. For a blind review, use a new worker with `--isolated` and no reused pane. The lead records the outcome locally and cleans up when the work is safe to remove.

[Read the evidence](../../../docs/evidence.md) for what routr’s questions can and cannot tell you.
