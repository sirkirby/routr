# Command guide

Use `routr <command> --help` for flags and required inputs. The [CLI contracts](../../../docs/contracts.md) describe the fields that scripts and agents read.

## Set up and maintain

| Command | Purpose |
|---|---|
| `routr doctor` | Check harnesses, decisions and configuration |
| `routr setup` | Review settings, subscriptions and team participation |
| `routr setup --show` | Read effective settings |
| `routr team status` | Check registration for Claude Code and Codex |
| `routr team enable` / `disable` | Change both harnesses, or name `claude` or `codex` |
| `routr team exclude` / `include` | Control participation in the current Git project |
| `routr update` | Update the binary and bundled skills |
| `routr uninstall` | Remove the installation after disabling teams |

## Plan and launch

- [subagent and dispatch](../../../docs/contracts.md#subagent-and-dispatch) size a subtask or advise on a worker assignment.
- [usage](../../../docs/contracts.md#usage) shows capacity without a brief.
- [launch](../../../docs/contracts.md#launch) starts a worker. A task requires advice for the exact brief.

## Coordinate and inspect

- [wait](../../../docs/contracts.md#wait) reports progress and worker questions. Check `questions` even while `state` is `running`.
- [send](../../../docs/contracts.md#send) sends a follow-up or correction.
- [workers](../../../docs/contracts.md#workers), [watch](../../../docs/contracts.md#watch) and [stop](../../../docs/contracts.md#stop) help a lead follow a run.
- [ask and mail](../../../docs/contracts.md#team-workers) are for a team worker to use from its own shell.

## Check and finish

Use [check](../../../docs/contracts.md#check) to compare a report to the brief, [record](../../../docs/contracts.md#record) for the verdict and [cleanup](../../../docs/contracts.md#cleanup) to finish a worker. [top](../../../docs/contracts.md#top) and [dash](../../../docs/contracts.md#dash) show work across runs.
