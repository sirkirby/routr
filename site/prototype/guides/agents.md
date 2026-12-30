# Workers & subagents

A worker takes a whole piece of your plan. A native subagent handles a smaller question inside a session.

## Choose the scope

| | Routr worker | Native subagent |
|---|---|---|
| Example | Fix the export retry loop | Find callers of the retry helper |
| Started by | Your lead through `routr launch` | A lead or worker through its own harness |
| Account | Selected by your settings within the chosen harness | Parent’s subscription |
| Advice | `routr dispatch` | `routr subagent` |
| Record | A worker run in the ledger | No separate worker row |

## Size a subtask

```sh
routr subagent "Find each caller of the export retry helper."
```

This gives advice. The parent decides whether to spawn, selects model and effort where supported, and checks the answer. The parent stays responsible for its assignment.

## Harness support

Claude Code, Codex, Grok Build, Antigravity and Kiro have different native subagent controls. Availability depends on the harness, version and session. Grok Build’s subagent path hasn’t been verified through routr. Kiro chooses what runs.

A worker’s subagents inherit its place on the team and can use its mail. They don’t get separate roster addresses. For a blind review, have the lead start a fresh, isolated worker. [See local teams](teams.md).
