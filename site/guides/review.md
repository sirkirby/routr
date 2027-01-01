# Steer and verify the work

Your lead decides what counts as complete. You can redirect work before the first report and ask for evidence before accepting the result.

## Steer work in progress

Suppose you ask for a fix to a nightly export timeout. While the workers investigate, you discover that the total time budget is 20 seconds. Tell the lead what changed.

> The whole export has 20 seconds, including retries. Pass that limit to the implementer and the test writer. Check that both understood it before accepting the fix.

The lead inspects the work in progress and passes the new limit to both workers. The implementer confirms that all retries will share one deadline. The test writer confirms that the test will fail if a retry resets the clock. Those two replies give the lead something concrete to verify.

## When a change takes effect

The [coordination example](teams.md) shows workers checking messages and answering during a task. The timing depends on the harness.

For a worker launched with advice, `routr send` passes along a follow-up or correction. This can start another turn and use subscription capacity. The table describes that command for headless workers.

| Headless worker | What a follow-up does |
|---|---|
| Codex | Can steer a running turn directly. |
| Claude Code | Receives input. The harness decides whether it joins this turn or the next. |
| Grok Build, Antigravity, Kiro | Queue a follow-up for a later turn while busy. |

A delivery receipt alone cannot tell you what the worker understood. If a reply is missing, check the worker’s state before assuming the change took effect. For panes, tabs and headless details see the [send contract](../../docs/contracts.md#send). Use the [worker views](watch.md) to inspect progress.

## Compare with the brief

The lead can use `routr check` to compare a report with the work requested. Look for missing checks, skipped requirements, admitted gaps and changes outside scope.

## Reproduce the outcome

For an intermittent export failure, have the lead inspect the change, reproduce the old failure, run the same case with the fix and check adjacent behavior. Ask which cases remain untested.

## Decide what happens next

The lead can return a correction to the same worker or ask for a fresh independent review. For a blind review, have the lead start a new worker with [`routr launch --isolated`](../../docs/contracts.md#launch) so it cannot read team mail. The lead records the outcome locally and cleans up when the work is safe to remove.

[Read the evidence](../../docs/evidence.md) for what routr’s questions can and cannot tell you.
