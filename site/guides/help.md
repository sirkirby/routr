# Missing messages

This guide covers messages between leads and workers. For any other problem, start with [troubleshooting](../../docs/troubleshooting.md).

## My leads cannot see each other

Check that both sessions are on this machine in the same Git project. Linked worktrees share a project. Sessions in separate clones can’t see each other. Ask each session to orchestrate and describe what it’s working on.

## A worker needs an answer

Ask the lead to check for open questions, read the relevant part of the brief and reply to the worker. If the question changes scope, make that decision yourself. Ask the worker to confirm before relying on a change.

## Two workers need to compare notes

Tell their lead which two workers should communicate and what to share. For example, ask the implementer to send the test writer the failing fixture. The lead can check the exchange and withdraw access.

## A reply is missing

Check [worker progress](watch.md) before starting a replacement. Ask the recipient to check for messages. A send tells the sender how each lead will hear of it. A lead that is working hears when its turn ends, or at its next prompt when that turn was interrupted. If it looks like an installation issue, start with `routr doctor`.

[How agents coordinate](teams.md)
