# Local teams

A Claude Code or Codex lead can ask another lead what it’s changing, take a question from a worker, or let two workers exchange a note. The messages are files on your machine.

## Connect a harness

Run `routr setup`. On an existing installation, choose **Local teams**. Choose **On** for each harness you want to connect, review and save. Use the installed binary, default home and a signed-in default account. New Claude Code registrations require version 2.1.139 or later.

Setup registers user hooks and an MCP server. In Codex, review all four commands in `/hooks` and decide whether to trust them. Check the skipped items in setup. [Full registration details](../../../docs/setup.md#3-config).

## Try two leads

Start fresh interactive Claude Code or Codex sessions in the same local Git project. Linked worktrees count. A separate clone does not. Ask the first lead to describe its work, then ask the second one to check the roster and coordinate any overlap.

```
Check the routr roster. Tell the other lead I’m investigating the export timeout. Ask which files it plans to change.
```

A message grants no approval. An idle lead gets a notice at its next prompt. Prompt it to read its inbox if you need a response now.

## Let a worker ask

A participating lead can launch a worker on any supported harness. The launch result’s `team` field shows membership. A team worker asks with `routr ask`. Its lead’s `routr wait` returns a message ID so the lead can read and reply. A worker waits 90 seconds by default. An answer alone won’t start a new turn.

## Change direction

Send a changed requirement to your lead and ask it to check back with the workers. [How steering and confirmation work](review.md#steer-work-in-progress).

## Connect two workers

The lead can allow one specific pair to send short notes. For example, the worker fixing an export can tell the worker writing tests which fixture reproduces it. The lead can inspect the exchange or revoke access. Decisions still go to the lead.

## Keep a review separate

Ask for a **fresh worker** launched with `--isolated`, without `--pane`. An agent reused in a pane can retain its original mailbox. A harness’s own subagents share their worker’s place on the team. [How subagents work](agents.md).

## Control participation

| Goal | Action |
|---|---|
| Check registered settings | `routr team status` |
| Skip registration once | `routr setup --no-teams` |
| Turn off one harness | Choose **Off** in setup and save |
| Leave one project and its worktrees | Run `routr team exclude` in that project |
| Allow future sessions there | `routr team include` |

Turning off routing for a subscription leaves the team connection in place. Turn teams off explicitly while still signed in before uninstalling.

## Where mail goes

The store is under `~/.local/state/routr/teams`. Notices and answers expire after seven days and questions after at most thirty. The next successful operation clears expired text. A harness can retain what it reads. Text you copy into a brief or report follows that input’s rules.

Read [local team guarantees](../../../docs/guarantees.md#local-team-connections) or [diagnose a missing connection](help.md#my-leads-cannot-see-each-other).
