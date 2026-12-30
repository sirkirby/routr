# routr.build 1.0 local prototype

The circuit (A) is the selected design for the local prototype. Keep this branch out of the Pages deployment.

From this worktree, run `bun --no-env-file site/prototype/build.ts --serve` to rebuild and serve on http://127.0.0.1:4187/. Omit `--serve` to write just the self-contained HTML at `dist/routr-prototype/index.html`. It can be opened directly.

The header’s **Appearance** control offers System, Light and Dark. System follows the browser’s color scheme and is the default. A small script before the styles reads the local override. Choosing System removes it. Changes sync across tabs on the same origin. If storage is unavailable, a choice lasts for this page view.

The homepage and documentation share a CSS palette and the same appearance control. The scenarios and balances are illustrative. No harness, model or installer runs. The copy controls copy real commands.

The circuit keeps Claude Code as the lead and uses Codex and Grok Build as workers. The stripe, routing selector and communication examples read the CLI’s harness registry at build time. Every supported harness can take the lead role in the design preview, including in a resumed session. A new harness gets a neutral mark and sample balance until someone supplies an illustration and example. The native subagent example is conditional on the harness supporting delegation.

## Review the interactions

Open [Routing](http://127.0.0.1:4187/#how) and try three sample briefs. The highlighted path connects Jev’s illustrative assessment to the accounts and the lead’s choice. Change the level, model or harness for this task. Use **Sample settings** to change each subscription’s hardest work and model presets. The example assumes signed-in plans at the same priority with known usable capacity after reserves. Toggle Codex 1’s reserve to see Codex 2 take its place on Strong work. Sample routing edits stay in memory. Both model menus use the same illustrative family labels. Keep version numbers in dated records and exact command examples.

Open [Communication](http://127.0.0.1:4187/#teams) and change the relationship. The four diagrams show a question and reply, permission for two workers to exchange notes, independent leads in linked worktrees and delegation inside a harness. Use the selector to rotate the harnesses through every role. The diagrams animate on entry. The examples describe the intended workflow while command names, skill activation and message delivery are being tested.

Open [Steering](http://127.0.0.1:4187/#verify) to follow one deadline change across three simulated Herdr terminal panes. The 22-second replay uses scripted text and condensed tool activity. It pauses outside the viewport. Pause, replay or select any of the four steps to inspect that point. With reduced motion, playback waits for a click.

## Where the content lives

- Draft Markdown guides live in `site/prototype/guides/`. The walkthrough introduces coordination as part of the first task. Keep the existing `#teams` and `#docs/teams` links working. The command guide and installer cover the stable workflow. **View Markdown** shows the source of the page you are reading.
- The builder reads reference Markdown, `CHANGELOG.md` and `docs/releases/<tag>.md` from the newest stable tag reachable from this checkout. Build with local release tags available. The release list comes from the dated entries in that snapshot. This keeps superseded, untagged instructions out of the docs, raw Markdown and search. The snapshot does not check GitHub Releases.
- Search and navigation use the same generated content. Rebuild after edits or tag changes and refresh. This server does not watch files or fetch tags. No public deployment workflow runs here.

## Proposed publishing model

Keep task guides in the repo alongside the reference Markdown. Link people from the README to the published guides and keep source links usable on GitHub. Keep the installed skill self-contained. Build previews for pull requests, publish the stable docs from the exact tag after a successful release, and allow reviewed documentation corrections against that version. Generate the release index from the existing changelog and notes. A release should require no extra site article.
