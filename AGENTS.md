# routr — project rules

routr is a skill plus one standalone CLI that helps a lead coding agent hand work to workers on the user's own AI
subscriptions (Claude Code, Codex, Grok Build, Antigravity, Kiro), in herdr panes, in terminals of herdr-core (tabs in the
Herdr app), or headless anywhere else. A System One
model answers fixed, measured questions about a brief or a worker report; code adds live usage; the lead agent
decides. ES modules in strict TypeScript (`.ts`), developed with Bun and shipped as compiled binaries.

## Non-goals

- routr is NOT the judge. It advises; no code rule overrides the lead agent or the user's settings.
- It MUST NOT encode how good or how expensive any model the work goes to is: no model names in advice, no cost
  formulas, no weights that go stale at the next model release. What routr's own decision models were measured to do
  is in `docs/evidence.md`, with a date, and their prices nowhere else. What varies by user is a plain setting in
  `~/.config/routr/config.json`.
- It does not estimate or manage context, proxy model traffic, or hold provider API keys for workers. Workers are the
  harness CLIs the user already has installed and signed in.
- There is ONE install path: the install scripts, which download a release binary that installs its own skill. Not a
  published package, not a marketplace plugin. Do not add a second one.

## Invariants

What each of these means on a user's machine, in full, is `docs/guarantees.md`. A change to any of them updates that
page and its tests in the same PR.

- Questions judge the WORK or the REPORT, never a model: narrow and literal, about what the text states. A question's
  wording changes only with a measurement against the old wording on the same items and a bumped question-set
  version. Public summary: `docs/evidence.md`.
- A decision model is pinned as exactly as its provider allows, never by an alias, and offered only with a profile
  measured by the model gate (CONTRIBUTING.md). Where a provider cannot version its models, `docs/evidence.md` says so
  and the gate is re-run. What differs between providers lives in the provider boundary and nowhere else.
- The advice commands change nothing of the user's and fail open: any error still prints usable output and exits 0.
  A command that acts says what it did.
- routr removes only what it has checked is its own and safe to remove, and says what its checks cannot see. When
  it cannot tell, it stops and says what to do; it never forces.
- Nothing waits on background work: the updater and slow usage refreshes run detached, and a command never waits for
  them or makes a network call for them. It may report what they last did.
- A harness is used only once its own status command says it is signed in. routr never starts a sign-in on its own:
  only guided setup does, in the person's terminal, for an extra account they are adding or have listed there, when
  they choose it.
- routr gets what it needs from a harness through standard mechanisms (skills, prompts, the harness's own CLI). It
  never takes over a harness feature (a statusline slot, a hook) and depends on no private internals beyond what
  `docs/harnesses.md` records as observed.
- The binary is self-contained (no repository checkout at run time) and has no runtime dependencies (`node:`
  built-ins only). It runs on macOS, Linux and Windows. It starts its own processes directly, never through `sh`; in
  a pane, it types commands for that pane's own shell.
- routr writes in its own folders and the destinations a command documents. Install, every update, first and full
  setup and `doctor --fix` manage routr's hooks and user MCP server for signed-in default Claude Code
  and Codex accounts the person has not turned off. Keep other entries intact and leave hook trust to the person.
- A brief goes only to the decision model and the worker it is for, and a key only to its provider. Neither is ever printed, logged, or put
  in the ledger or telemetry. A terminal worker's prompt is a file of its run folder, for that worker to read. A headless worker's report files, its own text, may quote its brief; where they are kept and for how long is
  `docs/guarantees.md`.
- Telemetry and OpenTelemetry export are OFF unless the person turns each on; an agent never turns either on
  unasked. A new sent field changes `docs/telemetry.md` for telemetry or `docs/opentelemetry.md` for OpenTelemetry
  export in the same PR. They have separate settings, state and delivery.
- Claims in `README.md`, `docs/evidence.md` and `docs/harnesses.md` are either measured or say they are not. A guide
  says what to do, with a reason that will stay true, and quotes no measurement: a measurement, with its date, version
  and method, is a record for `docs/evidence.md` or `docs/harnesses.md`, never an instruction, since what one run
  showed goes stale as harnesses change. A guide may still say how routr's own decision models did on its tests,
  which the advice reports and a person choosing one needs, and that a harness's behaviour is unknown, where an agent
  has to act with care.

## Design

- Group source by the responsibility it owns. Use the [source map](CONTRIBUTING.md#source-map) to place a change.
  Keep shared behavior with its owner and import it directly. Keep the static import graph acyclic and preserve
  lazy loading for command implementations. Avoid catch-all utility folders and directory-wide re-exports.
- Write production modules in strict TypeScript with explicit extensions and type-only imports for types.
  Bun runs and compiles the source directly. Keep tests, fixtures and development scripts runnable as documented.
  Validate external input at runtime before narrowing it. Preserve unknown and legacy cases at the point of reading.
- For a module move, split or cross-domain import change, use the [repo structure skill](.agents/skills/routr-structure/SKILL.md).
  Keep path changes reviewable separately from behavior changes.
- One module owns each outside boundary: the processes routr starts, the decision-model providers, the commands
  routr hands back to an agent. Text from outside (a provider's reply, a harness's output, a pane's screen) is
  classified there into what routr knows how to say. It reaches output only where a command's contract names it (a
  pane's screen shown to the lead when a worker needs input), and MUST NOT reach the ledger or telemetry.
- Fix the pattern, not the instance. A bug found in one harness, provider or command is fixed in the shared code
  they all go through, after checking every place with the same shape; where no shared code exists, make it.
- Each command has a documented contract: the inputs it requires, the ones it only uses when given, and the fields
  it returns. A field that means the same thing has one name in every command, and a new field follows those names.
- A contract and its tests change together. Do not keep an old field or flag beside its replacement: the binary and
  the guides ship and update together.
- An input a command is only correct with is a required input: the command refuses without it. Failing open covers
  the advice commands' output, never a skipped required input.
- Rules and guides name concepts, not source files: a source path in prose goes stale when the code moves.
- `GLOSSARY.md` names routr's concepts. Use its terms in code, prose and briefs; a new concept gets its entry in the PR
  that introduces it.
- The skill is self-contained: what an agent needs from routr in order to act ships in it, in files short enough for
  every harness to read whole, and it sends an agent to no page of the repository or the web for it. A tool routr
  works beside keeps its own skill (herdr's). routr sizes the work and suggests; it does not stand in the way of what
  a harness is built to do.

## Quality gates

- `bun test` MUST pass. Use `bun run test` for the repository timeout. Run `bun run lint`, `bun run typecheck` and `bun run adoption`.
  Tests call no model and no harness. A guarantee test that scans the source covers the entire production tree
  and follows moved modules.
- Keep the tests few and fast. A test stays only if it fails when someone who uses routr would notice: a command's
  contract, a guarantee, a flow the skill teaches, a harness or provider misread at the boundary that reads it.
  A bug found in review gets a fix, and a test only when it breaks a contract or guarantee that no test fails for.
  Write no test of how the code is built where a flow test already fails for the same break, of wording that is
  not a contract, of a format no release wrote, or of one shared behaviour again for each harness, provider or
  command (the whole-output rule below is the exception). A change removes the tests of what it replaces.
  CONTRIBUTING.md says how to cut.
- Group new domain tests under the matching directory in `test/`. Keep repository-wide checks at the root
  of the test suite. Move existing suites when working in their domain.
- A rule that holds everywhere (no secret, no brief text) has a test that checks the whole output of every command,
  not one call site.
- A change to the guides or the CLI surface updates the one table that drives all help text and the guide that
  mentions it. The launch prompt in the orchestrator guide is checked word for word by a test.
- A change to what routr does (code, `docs/contracts.md`, `docs/guarantees.md`) updates every guide of the skill
  it makes wrong, not only the one for what it adds, or its PR description says why none needs it, in a line
  `Skill: no change because …`. The `skill` check in CI refuses a PR that changes no guide and gives no reason;
  which guides a change makes wrong it cannot tell, so the review reads for that. A command no guide names, or a flag
  no guide naming its command mentions, is listed in the skill test with the reason none needs to.
- Installs are tested from a clean clone into a throwaway `HOME`, never from a working checkout: installers copy
  untracked files, including `.env`.
- A change to what telemetry sends passes `bun test` and `bun run smoke:telemetry` on an opted-in machine.
- A change to what OpenTelemetry sends passes `bun test` and `bun run smoke:otel` with fixture harnesses.
- A change to a usage reader passes `bun test` and `bun run smoke:usage` on a machine signed in to that harness.
- A change to the read of what a run used passes `bun test` and `bun run smoke:used` on a machine signed in to that
  harness.
- A change to worker environment handling passes `bun test` and `bun run smoke:carriers` inside a live herdr session.
- Before spending subscription usage on an eval or a worker run: one item as a smoke test, then watch the first
  results. Verify outcomes from transcripts and session files, not from an agent's own account.

## Releasing

For release preparation, publication or verification, read [.agents/skills/routr-release/SKILL.md](.agents/skills/routr-release/SKILL.md).

Merging to `main` releases nothing. A release happens when a `vX.Y.Z` tag is pushed (`-alpha.N` / `-beta.N` / `-rc.N`
for a pre-release). The tag is the ONLY place a version is set: the repository's version fields stay `0.0.0-dev` and
are stamped from the tag at build time (CONTRIBUTING.md lists them). Never commit a real version. Reviewed
`docs/releases/<tag>.md` supplies upgrade guidance; commit subjects supply the generated change list. Write both for
a user. `CHANGELOG.md` is the short history beside them: a pull request with a user-facing change adds one line for it under Unreleased, with its PR number; a stable
release moves those lines into a new `## vX.Y.Z — YYYY-MM-DD` section linking its notes file, and leaves an empty
Unreleased above it; pre-releases stay under Unreleased. The release workflow refuses a stable tag
without its section.

## Working style

- Changes reach `main` by pull request from a branch, squash-merged. The PR title becomes the commit subject and a
  release-note line: write it for a user. `main` and the `v*` tags are protected by rulesets that the maintainer
  can bypass.
- An agent working for the maintainer MAY squash-merge its own pull request with the admin bypass
  (`gh pr merge <n> --squash --admin`) once all three test jobs are green. It MUST NOT use the bypass to push to
  `main` directly, to merge with a failing or pending check, or to move a release tag.
- After merging, the agent MAY cut a release by pushing a NEW `vX.Y.Z` tag, one above the latest release. It never
  moves or deletes an existing tag.
- Evals, tuning data, and working notes live in a separate private workbench, not here. This repo holds what ships.
- Match the surrounding code's style: dense, commented where a decision is non-obvious, with the measurement that
  justified it named in the comment. Match its style, not its mistakes: when nearby code breaks a Design rule, fix
  the shared piece instead of copying it.
- Prose for users and agents is plain and specific. No marketing claims routr cannot back with `docs/evidence.md`.

## Code Review Rules

- Do not request Copilot reviews. Codex is the default automated reviewer.
- Flag any path that sends a brief beyond the decision model and its intended worker, or a key beyond its provider, or
  that exposes either in output, logs, the ledger, or telemetry. Telemetry and OpenTelemetry export must each remain
  opt-in.
- Advice commands must fail open on errors and leave user state unchanged, while still refusing missing required
  inputs. Flag cleanup that removes files routr has not verified are its own, or anything that makes a command wait on
  background updates or usage refreshes.
- Check changes to instructions, installation, and updates against `docs/guarantees.md`. The binary must remain
  self-contained and work on macOS, Linux, and Windows, and must preserve other entries in users' harness
  configuration.
- Flag behavior changes that leave the shipped skill's guides incorrect. Ask for a test only when a broken contract or
  guarantee would fail no existing test.
