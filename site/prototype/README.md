# routr.build 1.0 local prototype

This disposable design study is for comparing introductions to routing, local teams and native subagents. The design is open for review. Keep this branch out of the Pages deployment.

From this worktree, run `bun --no-env-file site/prototype/build.ts --serve` to rebuild and serve on http://127.0.0.1:4187/. Omit `--serve` to write just the self-contained HTML at `dist/routr-prototype/index.html`. It can be opened directly.

Use the bottom bar or arrow keys to compare `?variant=A` (circuit), `?variant=B` (walkthrough) and `?variant=C` (terminal). Close the bar to see the design without it. The small control at bottom right brings it back.

The landing page shares the examples, installation flow, navigation and documentation across all three options. The scenarios and balances are illustrative. No harness, model or installer runs. The copy controls copy real commands.

The docs use the repository Markdown at the base of this branch and draft guides in this folder. Search runs in memory. The builder adapts headings, links and a few claims for the prototype without changing release files. The output contains no live usage or credentials.
