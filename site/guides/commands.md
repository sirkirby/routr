# Command guide

This guide covers the stable release. See [agent coordination](teams.md) for messaging between sessions.

Use `routr <command> --help` for flags and required inputs. The [CLI contracts](../../docs/contracts.md) describe the fields that scripts and agents read.

## Set up and maintain

| Command | Purpose |
|---|---|
| `routr doctor` | Check harnesses, decisions and configuration |
| `routr setup` | Review settings and subscriptions |
| `routr setup --show` | Read effective settings |
| `routr update` | Update the binary and bundled skills |
| `routr uninstall` | Remove the installation after worker cleanup |

## Plan and launch

- [subagent and dispatch](../../docs/contracts.md#subagent-and-dispatch) size a subtask or advise on a worker assignment.
- [usage](../../docs/contracts.md#usage) shows capacity without a brief.
- [launch](../../docs/contracts.md#launch) starts a worker. A task requires advice for the exact brief. The lead can pass `--level` and `--why` to record its choice alongside the advice. Use `--isolated` for a fresh worker that should review the work without access to team mail.

## Coordinate and inspect

- A [lead](../../docs/contracts.md#lead-commands) runs `routr team` to find other leads and its workers. It uses `routr message` to send a note or question and `routr inbox` to read replies. `routr inbox --open` lists questions the lead hasn’t answered yet.
- A [worker](../../docs/contracts.md#team-workers) uses `routr ask` to ask its lead and wait for an answer. It can exchange notes with a teammate when the lead allows the pair.
- `routr wait` reports worker progress and questions. A lead can use [`routr wait --mail`](../../docs/contracts.md#wait) to listen for messages and worker updates together. See [how routr alerts a lead](../../docs/contracts.md#waking-a-lead).
- [send](../../docs/contracts.md#send) sends a follow-up or correction.
- [workers](../../docs/contracts.md#workers), [watch](../../docs/contracts.md#watch) and [stop](../../docs/contracts.md#stop) help a lead follow a run.

## Check and finish

Use [check](../../docs/contracts.md#check) to compare a report to the brief, [record](../../docs/contracts.md#record) for the verdict and [cleanup](../../docs/contracts.md#cleanup) to finish a worker. [top](../../docs/contracts.md#top) and [dash](../../docs/contracts.md#dash) show work across runs.
