# Missing messages

This guide covers messages between leads and workers. For any other problem, start with [troubleshooting](../../docs/troubleshooting.md).

## My leads cannot see each other

Check that both sessions are on this machine in the same Git project. Linked worktrees share a project. Sessions in separate clones can’t see each other. Ask each session to orchestrate and describe what it’s working on.

## A worker needs an answer

Ask the lead to run `routr inbox --open`. It lists unanswered questions even after the lead has read them. Have the lead check the brief and reply. If the question changes scope, make that decision yourself. Ask the worker to confirm before relying on a change.

## Two workers need to compare notes

Tell their lead which two workers should communicate and what to share. For example, ask the implementer to send the test writer the failing fixture. The lead can check the exchange and withdraw access.

## A reply is missing

Check [worker progress](watch.md) before starting a replacement. For a message sent by a lead, ask that lead to check `routr message status <id>` for a read or reply. A worker waiting for its lead can use `routr ask --question <id>` to wait again without repeating the question.

A busy lead may miss the reminder if you interrupt its turn. Ask it to check `routr inbox`. If a worker has stopped waiting, the lead can use `routr send` to ask it to check its inbox. If it looks like an installation issue, start with `routr doctor`.

[How agents coordinate](teams.md)
