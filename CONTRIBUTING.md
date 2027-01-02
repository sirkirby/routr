# Contributing

routr improves by pull request. It never rewrites its own questions or rules; an installed copy only updates to a newer release.

`main` is protected: changes arrive as pull requests, the tests must pass on Linux, macOS, and Windows, and the
maintainer (see `.github/CODEOWNERS`) reviews them. Pull requests are squash-merged, so the PR title becomes the
commit subject and, at the next tag, a line in the release notes: write it for a user.

## Ground rules

- **Questions are about the work, never about models.** routr does not encode how good or how expensive a model is,
  and it never names one. Anything that would go stale with the next model release stays out, or becomes a plain
  user setting.
- **The agent decides.** routr advises the agent that asked; no code rule overrides it.
- **Measured, or marked unmeasured.** A claim in the guides or the README is backed by something in
  `docs/evidence.md`, or says plainly that it is not yet measured.
- **Standard mechanisms only**: skills, prompts, hooks. No dependence on a harness's private environment variables.
- **The advice commands change nothing of yours and fail open.** What they may still do (foreground harness reads,
  routr's bookkeeping under `~/.cache/routr`, starting a detached job) is in [docs/guarantees.md](docs/guarantees.md).
  Only `launch`, `send`, `stop` and `cleanup` act on workers, the user's panes and worktrees.

## Changing a question

The question sets live in `src/advice/questions.ts` and carry a version (`VERSION` for the advice,
`CHECK_VERSION` for the judge step). A wording change is a new version. In the pull request, say what you ran it
against (the briefs or reports, how they were labelled, by whom) and the result next to the old wording's result on
the same items. Narrow, literal questions about what a text states do well; questions that estimate what work will
take do not (see the evidence). TypeSafe's own agent skill (https://docs.typesafe.ai/agent-skill) is useful when you
design or debug a question. Users of routr do not need it: routr calls the API itself.

## Decision models and their pins

routr asks the decision models in the user's ordered list, one at a time until one answers, from the providers in `src/advice/providers.ts` (TypeSafe, Cloudflare
Workers AI, OpenAI, Ollama). Everything that differs between providers lives there: the endpoint, the key, the envelope around
the answer, and what "ready" means. `src/advice/systemone.ts` is the one client, and it puts every provider's
`confidence` on TypeSafe's scale, so the rest of routr reads them all the same way.

A model is offered only with a profile measured on the saved items behind the evidence: its `sure_at` (the lowest bar
from 0.5 to 0.8 at which its level, when sure, is right at least as often as Jev 1.13.0's at 0.8, or 0.8 when no bar qualifies) and the record its torn note
quotes (right, low and high on the 36 real tasks). Each is pinned as exactly as its provider allows: Jev by version,
never an alias; an Ollama model by an explicit tag and the digest that was measured (`latest` is a different build per
platform). Cloudflare's and OpenAI's names are not versioned (OpenAI documents only `gpt-6-luna`), which
`docs/evidence.md` says, so their models are re-run through the gate rather than pinned.

### Moving to a new model or version

The pin is meant to move: TypeSafe improves Jev often, Cloudflare ships new Clef models, and routr should run on the
newest release, once it is compared with the pin and anything it does worse is understood.

1. The maintainers' workbench watches `jev-latest` and `jev-preview` daily and flags a version that differs from the pin.
2. The candidate is run side by side with the pinned Jev on the saved items behind the evidence (labelled briefs,
   worker reports, reviewer reports, repeated readings), three runs each, and each measure is compared on its mean.
   What is gated is what a lead acts on (`docs/evidence.md`, "Moving the pin": measured for the facts, inferred for the
   level): the level (exact, under- and over-rated, the real tasks, stability), `standalone`, and the report and
   reviewer verdicts. Under-rating may not
   rise at all. The other facts' decisiveness and stability are reported, not gated. Beside it, the maintainers'
   workbench scores both versions against verified outcomes on real tasks from their own ledger, with tolerances set
   from a same-version run. The gate takes any provider:
   `--candidate jev-preview`, `--candidate cloudflare:clef`, `--candidate openai:gpt-6-luna`, `--candidate ollama:<tag>`. Moving to a new Jev release is the default, and the
   run says what to tune with it: a worse result on a gated measure is understood first, then tuned or accepted, and the pull
   request says which and why. A new model on another provider is offered beside Jev, not instead of it, with its own column in
   `docs/evidence.md` and its profile measured from the same run.
3. A model that is taken lands in a pull request that names the gate's result, adds or moves its profile in
   `src/advice/providers.ts`, updates `docs/evidence.md`, and ships in the next release. A preview is tested but not
   pinned until it is released, going by the provider's release notes: an alias can lag them.

`ROUTR_DECISION_MODEL=<model>` (on the first configured provider) or `<provider>:<model>` runs routr on that model alone without
a release, for the gate and for trying one on real work; a model with no profile is read with its provider's default
profile, and `routr doctor --verbose` says it is not measured. A ledger row with advice records the provider and the model that answered
(`provider`, `decision_model`; rows from before providers have `jev_model`), so real outcomes can be compared across
models.

## Changing what telemetry sends

Telemetry is opt-in and its promise is in [docs/telemetry.md](docs/telemetry.md). A change to `src/observability/telemetry.ts`
must keep two failure modes out, and the tests check both: text getting OUT (every field is an exact list or a narrow
shape), and real values getting LOST (a value seen in real rows arriving as "other").

1. A new field changes the table in `docs/telemetry.md` in the same pull request (a test checks every field is listed).
2. The smoke check reports field names and counts. Review rejected values in the local ledger and add only
   safe examples to `test/fixtures/seen-values.json`. Never copy private text. Tests check the exported values,
   including the current id for a former subscription and the expected model id or null for historical subagent labels.
3. Re-read every message that describes sending (`share`, `telemetry status`, setup, doctor, installers) against
   what the code now does; a test covers `share` in each state.
4. The end-to-end test against a mock endpoint keeps passing: it is what proves a row arrives as sent.
5. Before release, on a machine that has opted in: `bun run smoke:telemetry`. It reads the real ledger, sends nothing,
   and fails on any value that would arrive as "other" or any string the endpoint would refuse. An extra account is
   sent as its harness (`claude-work` as `claude`), never by its name.

OpenTelemetry export is separate: a change to what it sends updates [docs/opentelemetry.md](docs/opentelemetry.md) and passes
`bun run smoke:otel`, which uses fixture harnesses and a local collector.

## Usage readers

A reader reads a harness's own answer, which an update of the harness can change without notice. After changing a
reader, and after updating a harness on a machine signed in to it: `bun run smoke:usage`. It takes a live
reading from each subscription that is on and signed in, by its own path (no kept snapshot, no fallback), and fails
when one cannot read. Each extra account is read after the harnesses, as its harness is, with its folder.

## What a run used

`routr cleanup --worker` asks Claude Code, Codex or Grok Build what a worker's session used, through the harness's own
command. What that command answers is the harness's to change. After changing the read, and after updating Claude
Code, Codex or Grok Build on a machine signed in to them: `bun run smoke:used`. It runs one short headless turn on each, on the
harness's default model, then the read, and fails when the turn's stream names no session or total, or when the read has no count or
differs from the total the stream gave for that turn. It spends that one turn on each and leaves the session in the harness's own history.

Antigravity is not asked: a headless worker's count is the running total its own stream gives when a turn finishes.
The same smoke checks that on the installed version, after an Antigravity update too: two short turns of one
conversation, the second in a new process, read by the reader a worker's holder uses, where each total must be the
one before it plus that turn's own model calls, and the count that reader kept must be the stream's total.

## Worker environment

A headless worker's process starts with an environment built in one place: the harness environment (no lead session
or herdr pane variables), plus the trace-context carriers saved at launch and an extra account's folder variable. A pane worker is not given that: it
inherits its pane shell's environment, which herdr's server starts, and on a pane it splits, a worktree's included, routr sets the carriers
(`--env`, empty for one it does not pass, so the server's own does not show through), that variable, the lead's `ROUTR_HOME`, and
a subagent fallback or Grok Build effort the launch was given. herdr carries those into the pane, and an update to herdr could change how. After changing worker environment handling, and after updating herdr, from a pane of
a herdr session: `bun run smoke:carriers`. It splits a pane with routr's own split code and hostile but valid carriers,
checks they reach that pane's shell byte for byte, and on macOS and Linux checks they reach a Claude Code that herdr
starts there with no task. For an extra account it checks that a hostile but valid folder reaches the pane's shell
byte for byte, and that the default folder's unset line leaves the variable absent. It then opens a worktree pane
with launch's own worktree steps in a throwaway repository it
creates, checks the carriers arrive exactly and one left out arrives empty, and removes the worktree, any workspace
herdr opened on that repository, and the repository. It spends no subscription.

## Changing a harness recipe

`docs/harnesses.md` and `src/harnesses/harnesses.ts` record flags and failure modes that were observed.
Say which version of the harness you ran and what you saw. Read the harness's own documentation too: one account shows
only what its plan offers (Kiro's effort levels exist only on its newer models), and what comes from the docs alone is
marked as claimed.

Adding a harness is one entry in the harness registry: its command and how it names itself (its label, its short label
in a sentence that names several, and its install hint), its launch flags, model list and effort levels, suggested
settings, skills folder, and `auth` (the status command that says whether it is signed in, measured signed in and
signed out, and never one that starts a sign-in); its usage reader, with the names of the windows that reader
produces, how a person reads its usage by hand, and what help says of it; its OpenTelemetry provider name; and what
sets it apart, as properties named for the reason (it rewrites its own config as it runs, it remembers an effort as
the user's default, its usage read needs herdr on Windows). Doctor, setup, launch, usage, help, OpenTelemetry export,
`routr dash`, skill install and uninstall all build from the registry, and the registry test fails until the entry
declares every field routr needs, in the shape routr reads it, including the fields one property brings with it.
A harness that documents a variable naming the folder it signs in from declares it as `folder`, which gives it extra
accounts.
Beside the entry: its row in `docs/harnesses.md` (the launch table and the sign-in table), its entry in the skill's `references/harnesses.md` (only what an agent acts on), its status output
both ways in the usage tests' sign-in table, its name in the telemetry test's seen values, its colour in both themes
of the `routr dash` page, its headless adapter (measured against the harness first, as the others' were) with a fake
for it in the worker tests, and, where the harness has a skills folder of its own, its name in help's list of them (a
test checks the colour, the adapter and that list). Three tables name environment variables, not harnesses, so no test
can say one is missing: a harness may set none. Check each against the harness: the lead's session variables a worker
must not inherit, and the config locations it keeps (the worker environment); the lead's session id routr reads for
its trace (the trace context); and a sandbox it runs commands in, from which a worker cannot start (worker start).
When you try it in a throwaway home, empty `PATH` too: a harness that is not logged in there opens a browser to sign
in.

Any supported harness can lead or work in a local team. List its shell session variables in the worker
environment table. Commands use them to find the lead in its Git project. Launch gives workers the
project digest alongside the worker marker, name and run ID. The record and worker environment must
agree, including after a headless resume or a second launch into a pane routr opened.

For optional hooks and MCP tools, add an entry in the lead table. It says how to normalize session IDs
where needed, how a tool call is known to be that session's, and which endpoints and installer to load.
The project store, members, mail and tool protocol name no harness. Commands and tools share the lead
operations. `routr team` serves `<key>-hook` and `<key>-mcp` for every entry.
Uninstall waits on every entry's installer.

## Testing an install

Test installs against a **clean clone**, in a throwaway home (`HOME=$(mktemp -d)`), never against your working
checkout. Tools that install from a folder copy it as it is on disk, including untracked files such as a `.env`
holding your key. The install scripts only ever download release assets.

Run `bun run smoke:install <directory>` with a trusted prior release binary for this machine and its
`SHA256SUMS` in that directory (`bun run smoke:install <directory> <target> --update` for the leg that updates
over the network, with the target as the release assets name it, such as `darwin-arm64`). The walk executes that binary. It clones your local **commit**, builds
the candidate there the way a release is built (stamped with a version, then compiled with it) and serves both
binaries over loopback to the shipped installer. It checks fresh install, upgrade, rejected download, team
settings with a stand-in Claude CLI, skill contents, that the candidate does not take itself for a development
build, and safe removal in temporary homes. It needs no subscription. With `--update` it also updates over the network, as a person's routr does:
the prior release must count itself as a release and compare itself with the latest one, and a candidate stamped
as an old version must replace itself by its own `routr update`, reading the list of releases on routr.build: on
the stable channel with a stable release, on the beta channel with nothing older and never an alpha. The workflow
names GitHub's latest stable release, and there the candidate must arrive at exactly it on stable, so a list that
is behind GitHub or ahead of it fails; a run by hand names none. After a release the walk first waits, for eleven
minutes at most, until routr.build lists that release; a stable release must then be what the stable channel gives,
and a beta or release candidate what the beta channel gives. Releases up to 1.0.2 ask GitHub's API instead, which allows one address sixty requests an hour
without an account, and runners share addresses: where GitHub says, before the walk asks, that fewer than five
are left, the walk gives a warning and leaves such a release's own check out there. Once a routr has asked, a
refusal that lasts through the walk's retries fails it.

The native install workflow runs the walk with `--update` on all supported targets: against the latest stable
release for a pull request that changes the installers, setup or the version, and once a day; and after every
release against that release, fetched by its tag, with the walk from main. There it runs a second time with the
newest Claude Code and Codex installed and signed out (`ROUTR_SMOKE_CLAUDE` and `ROUTR_SMOKE_CODEX` name them):
a stand-in answers the sign-in question and passes on only the commands registration uses (the version, Claude
Code's `mcp`, Codex's app server, with `CODEX_HOME` in the walk's home), and the walk checks what each CLI keeps
in its own settings after install, a repeated install and removal. Those commands ask no model and no account
anything, also on a machine where a person is signed in. Only this second run registers with Codex and needs
npm: when it alone fails, the cause is routr's Codex registration, a harness that changed, or the download. Run it manually on a candidate branch
before tagging, and read its run after a release. The walk does not sign, notarize or publish, and its homes
are new and signed out: it cannot show what a home in long use holds. The real CLIs still read a machine's
managed settings, so on a managed machine a policy can fail the second run.

## Source map

Start at the command table for a CLI behavior. Follow the command to the module that makes the decision.
The entrypoint dispatches commands and keeps the statusline and detached sender on short paths.

| Under `src/` | What belongs here |
| --- | --- |
| `cli/` | Command definitions, flag parsing, help, shared output and command orchestration |
| `advice/` | Questions, decision providers, ranking, capacity and advice files |
| `harnesses/` | Harness capabilities, sign-in, account identity and harness-specific conventions |
| `usage/` | Subscription readings, windows, refresh scheduling and failure classification |
| `launch/` | Backend selection, launch identity, starting work and answering the lead |
| `workers/` | Worker records, shared lifecycle, messages, waiting and cleanup |
| `teams/` | Local project membership, team workers and addressed correspondence |
| `workers/backends/` | Pane, terminal and headless implementations, including the holder and harness-specific headless adapters |
| `ledger/` | Run entries, observed work, what a run used, subagent reports and historical assessment |
| `setup/` | Configuration, guided setup and review, diagnostics, keys, installation and updates |
| `views/` | Board, terminal display, dashboard and statusline |
| `observability/` | Separate telemetry and OpenTelemetry delivery, trace context and permitted fields |
| `platform/` | Process creation, worker environments, state files, terminal clients, worktrees and version |

For example, a new live subscription reading belongs in usage. What a completed worker actually used belongs
in the ledger. A new way to run a worker belongs in the worker backends. Which backend the lead gets belongs
in launch. Keep the common operations on the worker interface so the commands can use every backend.

Use direct imports with explicit extensions. Keep static imports acyclic and load command implementations
on demand. A re-export can load a whole implementation before a command runs. Check the fast paths when
moving shared code. The [structure skill](.agents/skills/routr-structure/SKILL.md) covers path-sensitive checks.

Write production modules under `src/` in strict TypeScript (`.ts`). Use `import type` for types.
Keep declaration files for assets separate from executable modules. Tests, development scripts, fixtures
and the script embedded in the dashboard page can use JavaScript.

Type both sides of shared interfaces. Check the actual producer and consumers, including older saved records.
Validate input from providers, harnesses and files at runtime. Keep representative malformed inputs in the
behavior tests. Use negative type tests for invalid combinations the compiler should reject. Explain any
necessary `@ts-expect-error` on the same line. Never disable checking for a file.

Run `bun run adoption` to check the whole working tree under `src/`, including new files. It verifies module
extensions, inclusion in the TypeScript project and suppression directives. It reports executable modules
and declarations separately by directory. CI runs it with the tests.

## Building and releasing

Agents preparing or publishing a release follow the [repo release skill](.agents/skills/routr-release/SKILL.md).

For a local source launcher, point Bun at the absolute checkout directory. The private package's
`main` field selects the CLI. This keeps the caller's working directory and arguments intact when
the entry file moves. Disable automatic environment-file loading so a project's `.env` cannot change
which account a harness uses.

```sh
exec bun --no-env-file "/absolute/path/to/routr" "$@"
```

The source uses TypeScript ES modules under `src/`, run with Bun while developing
(`bun src/routr.ts doctor`). Releases are standalone binaries built with `bun build --compile`. CI and releases use the
Bun version in `.bun-version`; develop with the same one to see what CI sees. A Bun upgrade changes that file in its
own PR, so a change in Bun's behaviour shows in that PR's tests apart from any other change. Release builds add
`--no-compile-autoload-dotenv --no-compile-autoload-bunfig`. Run from source (`bun src/routr.ts`), or built without
those flags, Bun still loads a `.env` and `bunfig.toml` from the folder you run it in, so routr there does not see the
environment the release binary sees.

Merging to `main` releases nothing. **A release happens when a version tag is pushed, and only then:**

    git tag -a vX.Y.Z <commit> -m "routr vX.Y.Z" && git push origin refs/tags/vX.Y.Z

For a pre-release use `vX.Y.Z-rc.1` (`-alpha.N`, `-beta.N`, `-rc.N`). The tag is the only place a version is set:
in the repository `src/platform/version.ts`, `package.json`, and the `version` lines in `skills/routr/SKILL.md` and `skills/routr-orchestrate/SKILL.md` all read
`0.0.0-dev` (a test checks it), so there is nothing to bump before a release and nothing to write back after one.
A binary you compile from a checkout reads `0.0.0-dev` too, and routr's updater never replaces it with a release.

`CHANGELOG.md` is the short history beside the release notes below, and only summarizes and links: a pull request with a user-facing change adds one line for it under Unreleased, with its PR number; a stable
release moves those lines into a new `## vX.Y.Z — YYYY-MM-DD` section linking its notes file, and leaves an empty
Unreleased above it; pre-releases stay under Unreleased.
Write each line for a user. The release workflow refuses a stable tag without its section, and a test holds the
headings to that shape.

Before pushing any release tag, merge `docs/releases/<tag>.md` (for example `docs/releases/v0.4.0.md`) with the
release's user-facing highlights and upgrade instructions. State whether setup or a settings review is needed,
which existing defaults are preserved, and any JSON compatibility changes. When no action is needed, say so.
Keep measured results separate from intended benefits. A pre-release needs its own exact-tag file too.
The workflow requires a nonempty file before building and inserts it verbatim between the install instructions
and the generated commit list. It does not infer migration advice from PR titles. Review the file with the code;
when choosing the tag, confirm it covers the final release scope. Versioned note filenames do not change the
`0.0.0-dev` fields above.

`.github/workflows/release.yml` then checks the tag's form, runs the tests, stamps the tag's version into those four
files in each build (`scripts/stamp-version.mjs`; the skills and `package.json` get the version without a pre-release ending), builds the five binaries
(macOS ones on macOS, signed with the maintainer's Developer ID under the hardened runtime and notarized by Apple; a
copy marked as a browser download must then pass Gatekeeper (and the Apple Silicon one must run), which fails a stable release and is only reported
for a pre-release; the signing secrets live in the `release` environment, which only a `v*` tag can use, and a release
fails without them rather than ship an ad-hoc binary), runs the Windows binary on Windows, and creates the GitHub
release with checksums, install commands, the reviewed version-specific notes, and a "What's Changed" list of the
commit subjects since the previous stable tag (for a pre-release, since the newest other tag), the newest 50 at most. Write commit subjects a user can read: they become that list. Pre-releases are marked as such
and are never "latest", so the install scripts ignore them unless `ROUTR_VERSION` names one. But a `-beta.N` or `-rc.N`
release reaches users on the beta update channel (`"update_channel": "beta"`) through the automatic update, at the
first routr command after their daily check (unless they turned automatic updates off): publishing one is shipping to them, so it gets the same review and notes as a release. An `-alpha.N`
reaches no channel; it is installed only by naming it in `ROUTR_VERSION`. The guides are embedded
in the binary (`routr skill install`), so a guide change ships with the next release.

## Tests

Group new behavior tests by the same responsibility as the source, as in `test/ledger/`. Keep shared
fixtures and repository-wide guarantee tests at the test root. Older suites can move a domain at a time.

    bun install --frozen-lockfile
    bun run lint
    bun run typecheck
    bun run adoption
    bun run test

The development dependencies support linting JavaScript and checking types without emitting files.
Bun runs the tests and compiles the binary directly. Keep behavioral tests runnable before installing
development dependencies, as CI runs them on macOS, Linux and Windows.

The last command is `bun test` with 30 seconds for each test that sets no limit of its own, and is what CI runs. Many tests start
routr several times over, and a slow machine takes longer than Bun's own 5 seconds to do it; Bun reads a limit for
the whole suite from the command line only. A test asserts how long something took only where the time is what it tests.

Test files run side by side in as many worker processes as the machine has cores, each file on its own. With
enough cores the suite takes about as long as its slowest file. A file shares nothing with another: its own
throwaway folders, a listening port the system picks, nothing left in the environment.
`test/timings.json` holds how long each file took, and only decides which start first; refresh it with
`bun run test --update-timings` when a file's weight changes. Split a file that has become the slowest by far.

CI runs all of it on every pull request. A run that passes leaves an artifact named for the tree it tested. A push
to `main` skips the test jobs, lint, typecheck and adoption included, when this workflow already passed for exactly
these files, as after the merge of a pull request that was up to date with `main`. Otherwise it runs them.

Nothing in the test suite calls a model or a real harness: workers run against fake harnesses, providers against
recorded answers.

### What gets a test

The suite is kept few and fast, so that it runs in a minute and a failure means something. A test stays only if
it fails when someone who uses routr, a person at a terminal or an agent following the skill, would notice:

- a command's documented contract breaks: an input it requires, a field it returns, what it changes, its exit code;
- a guarantee breaks: a brief, a key or provider text is printed or sent, routr removes what is not its own,
  something is sent without opt-in, an advice command fails closed;
- a flow the skill teaches stops working end to end;
- a harness's or provider's output is misread at the boundary that reads it: one table of observed shapes for each
  reader.

What gets none: how the code is built (a helper's return shape, call order, a private function's edge case) where
a flow test already fails for the same break; an improbable sequence, unless breaking it would expose or lose a
person's data; one shared behaviour again for each harness, provider or command, except a rule that holds
everywhere, which is checked on the whole output of every command; wording that is not a contract (fixed error
codes, the launch prompt and help from the command table are); a format or migration no release wrote; how long
something took, unless the time is the behaviour. A harness's entries in the registry tables are the one table
for its reader, not a test for each harness.

A bug found in review gets a fix, and a test only when it breaks a contract or guarantee that no test fails for.
A change that replaces something removes its tests in the same pull request.
A test that takes seconds has to earn them: when it loops over every harness to prove one shared piece of code,
drive one and say why one stands for all.

Before trusting a cut, break each protection that is meant to stay, one small change to the source at a time,
and see that a test fails. List in the pull request what is no longer tested, so the decision is the reviewer's
too. A reviewer asks for a test only where a break of a contract or guarantee fails none.

The skill ships in the binary, so its guides are tested against it: every `routr` command and flag a guide writes
exists (in code spans and code blocks), every command is named in a guide and every flag in a guide that names its
command, or is listed in the skill test with the reason none needs to (a person runs it, or an agent runs it only
as routr writes it in a `next`), every `--decision` list a guide writes names decision models routr has, the harnesses, decision models and setting defaults the guides state are the code's, and the skill keeps
its shape (frontmatter limits, `SKILL.md` size, a contents list in a long guide, no dates or versions). Those
checks cannot tell a false sentence: a pull request that changes code, `docs/contracts.md` or `docs/guarantees.md`
and no guide under `skills/` says in its description why the guides need no change, in a line
`Skill: no change because …`. The `skill` workflow checks for it on every edit of the description. It cannot
tell whether the guides a PR changes are the ones its change made wrong: the review reads for that.
