# Agent coordination

Ask a session to orchestrate and it becomes your lead. It can answer workers, let them share findings and coordinate with other leads in the same Git project on your machine.

> This workflow is in development. Messaging commands are still in draft. We’re testing how each harness recognizes a request to lead and how messages reach idle sessions. See [releases](../../../CHANGELOG.md) for what’s available today.

## Give a session the lead

Any supported harness can lead. Claude Code and Codex are good starting points. Start a session, resume one or use a session another tool opened in your project. Give it a goal and a way to check the result.

```
You are the orchestrator. Have one worker trace the nightly export timeout and another reproduce it. Check with me before changing the retry policy.
```

In this example, “You are the orchestrator” tells the session to load the routr skill. The lead sizes the tasks with routr, considers the accounts with room and chooses who does each piece. [Follow the workers](watch.md) in Herdr or in a terminal.

## Ask while work is running

A worker finds that each retry gets a fresh 30 seconds. It asks whether the limit applies to one attempt or the whole export. The lead checks the brief and replies, or brings the decision back to you.

The design calls for questions to reach the lead even when it’s idle. Delivery depends on the harness and where it runs. Ask for a reply when you need confirmation. A message grants no approval.

## Let two workers share a finding

With the lead’s permission, either worker can send a note or ask the other a question. For example, the worker fixing retries asks whether the test writer can reproduce the timeout. The test writer replies that it happens on the second retry. The lead can inspect the exchange or withdraw permission. Decisions still go to the lead.

## Coordinate across worktrees

Two leads in the same Git project on one machine can find each other. Linked worktrees count. Leads in separate clones or on other machines can’t reach each other through routr.

```
Ask the other lead which part of the retry code it’s changing. Agree on who owns the loop before editing it.
```

Each lead keeps its own plan. If you change a requirement, [have your lead pass it on and check the replies](review.md#steer-work-in-progress).

## What routr manages

Install and updates maintain the skill and supported hooks for each installed harness. Guided setup is for your accounts, decision models and routing preferences. The plan is for `routr doctor` to check the whole installation and offer a repair or explain what to do. Uninstall removes the pieces routr manages.

Leads and workers use routr commands to ask, reply and check progress. The commands share a local store. Skills, rules, hooks and a local MCP server help a harness use those commands or notice new work. routr picks the available route. You don’t need to configure a local MCP server to lead a team.

routr stores messages on your machine. A harness may retain text it reads. Keep secrets out of messages and include only what the recipient needs.

[Diagnose a missing reply](help.md) or [compare workers with native subagents](agents.md).
