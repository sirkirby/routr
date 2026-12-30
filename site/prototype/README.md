# routr.build 1.0 local prototype

The circuit (A) is the selected design for the local prototype. Keep this branch out of the Pages deployment.

From this worktree, run `bun --no-env-file site/prototype/build.ts --serve` to rebuild and serve on http://127.0.0.1:4187/. Omit `--serve` to write just the self-contained HTML at `dist/routr-prototype/index.html`. It can be opened directly.

The header’s **Appearance** control offers System, Light and Dark. System follows the browser’s color scheme and is the default. A small script before the styles reads the local override. Choosing System removes it. Changes sync across tabs on the same origin. If storage is unavailable, a choice lasts for this page view.

The homepage and documentation share a CSS palette and the same appearance control. The scenarios and balances are illustrative. No harness, model or installer runs. The copy controls copy real commands.

The circuit keeps Claude Code as the lead and uses Codex and Grok Build as workers. The stripe, routing selector and team examples read the CLI’s harness registry and lead list at build time. A new harness gets a neutral mark and sample balance until someone supplies an illustration and example. The native subagent example is conditional on the harness supporting delegation.

## Review the interactions

Open [Routing](http://127.0.0.1:4187/#how) and try three sample briefs. The highlighted path connects Jev’s illustrative assessment to the accounts and the lead’s choice. Change the level, model or harness for this task. Use **Sample settings** to change each subscription’s hardest work and model presets. The example assumes signed-in plans at the same priority with known usable capacity after reserves. Toggle Codex 1’s reserve to see Codex 2 take its place on Strong work. Sample routing edits stay in memory. Both model menus use the same illustrative family labels. Keep version numbers in dated records and exact command examples.

Open [Local teams](http://127.0.0.1:4187/#teams) and change the relationship. The four diagrams show a question and reply, permission for two workers to exchange notes, independent leads in linked worktrees and delegation inside a harness. The diagrams animate on entry.

Open [Steering](http://127.0.0.1:4187/#verify) to follow one deadline change across three simulated Herdr terminal panes. The 22-second replay uses scripted text and condensed tool activity. It pauses outside the viewport. Pause, replay or select any of the four steps to inspect that point. With reduced motion, playback waits for a click.

## Where the content lives

- Existing reference pages come from the Markdown in this checkout. Draft task guides live in `site/prototype/guides/` with relative Markdown links. Troubleshooting combines the repo page with a draft supplement. Use **View Markdown** to inspect the inputs.
- The builder turns the dated stable sections of `CHANGELOG.md` into a release list. Each links to the matching `docs/releases/<tag>.md` and includes the change list. A version without a local tag reachable from this checkout is marked as a preview. This is a local snapshot and says nothing about the current state of GitHub Releases. Prereleases stay outside the stable list.
- Search and navigation use the same generated content. Rebuild after edits or tag changes and refresh. This server does not watch files or fetch tags. No public deployment workflow runs here.

## Proposed publishing model

Keep task guides in the repo alongside the reference Markdown. Link people from the README to the published guides and keep source links usable on GitHub. Keep the installed skill self-contained. Build previews for pull requests, publish the stable docs from the exact tag after a successful release, and allow reviewed documentation corrections against that version. Generate the release index from the existing changelog and notes. A release should require no extra site article.
