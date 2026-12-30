## My leads cannot see each other

Run `routr team status`. It checks registration, not reachability. If registration is missing, open **Local teams** in `routr setup`. Check the default account’s sign-in and the skipped items. In Codex review `/hooks` and decide whether to trust the commands.

Start fresh sessions in the same Git checkout or linked worktrees on this machine. A resumed session or a separate clone won’t join the same team. Check for a project exclusion, then ask the lead to check its roster. [Local teams](teams.md).

## A worker cannot ask a question

Look at `team` and `unavailable` in the launch result. A worker started outside a participating lead’s own shell, in a different project or with `--isolated` can be outside the team. If a question seems missing, have the lead check open requests. Idle leads receive notices at their next prompt.

## A worker is unreachable

A sandbox may block access to the worker’s channel or local state. The worker may still be running. With the person’s approval, check `routr workers` outside the sandbox before trying to restart or clean up. [Headless worker guarantees](../../../docs/guarantees.md#headless-workers).

## Uninstall refuses because of a registration

Keep the default account signed in. Run `routr team disable` and read each harness’s result. If a registration was renamed or edited, verify the entry before following the recovery instructions. Keep unrelated settings intact.
