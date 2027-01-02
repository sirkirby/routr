---
name: routr-release
description: Prepare, publish, or verify a release of the routr repository, including upgrade guidance, squash merge, version tagging, and published artifact checks. Use for routr maintainer releases, not updating an installed copy.
---

# Release routr

Work from the repository root. Read [AGENTS.md](../../../AGENTS.md), the release section of
[CONTRIBUTING.md](../../../CONTRIBUTING.md), and the current
[release workflow](../../../.github/workflows/release.yml) before choosing commands. These are the authority
for permissions, versioning and platform gates. Apply the user's existing authorization; a request to prepare
or review a release ends with a reviewable candidate, while an authorized release continues through publication
and verification. Do not turn skill creation or documentation work into a new release.

## Prepare the release

1. Refresh the worktree status, PR head and base, remote tags, and latest GitHub releases. Establish the exact
   changes being released and the requested version increment. Choose an unused tag above the latest relevant
   release; account for existing prereleases. Source version fields stay `0.0.0-dev`. A `-beta.N` or `-rc.N` tag
   reaches beta-channel users through the automatic update, typically within a day: treat publishing one as shipping to them. Only `-alpha.N`
   stays off every channel (installed by naming it in `ROUTR_VERSION`).
2. Read the release-note authoring requirements in CONTRIBUTING.md. For a stable release, move `CHANGELOG.md`'s
   Unreleased lines into a new `## vX.Y.Z — YYYY-MM-DD` section linking its notes file, leave an empty Unreleased
   above it, and check it lists every user-facing change in the release. Prepare `docs/releases/<exact-tag>.md`
   in a PR before tagging, including for prereleases. Cover the final release scope, user-visible behavior,
   configuration defaults and JSON compatibility. Commit titles supply the generated change list; this file
   supplies the explanation and upgrade steps. Ensure its tag matches the planned tag.
   Keep README streamlined and version-independent: what routr does, installation, setup and links to detailed
   docs. Put version-specific upgrade instructions and change history in the release notes, not README.
3. When new settings or configuration choices ship, recommend running `routr setup` after upgrading. It is the
   normal place to review existing choices, change one subscription or walk through everything. Explain what
   to review and which choices are preserved. Distinguish required migrations from this recommended review;
   backward compatibility is not a reason to discourage setup. Use flags as an alternative for choices already
   settled with the user. Ordinary review uses setup without `--force`.
4. Check README, INSTALL, affected docs, bundled agent guides and CLI help against actual behavior. Agent guides
   are embedded in the binary; repository edits reach installed users at the next release. Updates reinstall
   the bundled skill, but an agent that already loaded it may need to reread it or start a new session.
   Before a minor release (a new `X.Y.0`), have two workers read the whole skill against the code, the contract
   and the release notes since the last minor release, one the orchestration guides and one the setup guides.
   The skill check in `bun test` keeps commands, flags and one-source facts in step; it cannot read prose, so a
   sentence that a later change made false is found only by reading. Fix what they find before the tag.
5. Trace the release workflow's build and smoke checks against the candidate before tagging. For changes to a
   bundled skill or its metadata, compare what a stamped build installs in a temporary home with the files and
   version the workflow checks. The regular test jobs do not run these release-only checks.
6. Run `bun test` and the applicable gates from AGENTS.md and CONTRIBUTING.md. Match smoke checks to the changed
   behavior. Test installs from a clean clone into a throwaway home. Keep the real user's settings, credentials,
   ledger and installed binary out of artifact tests. If a live worker/eval is needed, smoke one item first and
   verify transcripts. Report simulated inputs and unmeasured quality/cost/time claims explicitly.

6. When the release changes what install or update writes into a harness's own settings, exercise the candidate
   on a test installation that has been in use, with the harness's own CLI signed in, on each system you can
   reach; never on a person's working machine. Build the candidate for that system, put it in place of the
   installed binary, run `routr skill install` with `ROUTR_NO_UPDATE=1` (what an update runs after the swap), and
   read `routr doctor`. Copy the harness's settings first and compare after. The artifact tests use fresh
   settings and a stand-in harness: they cannot show what a used home holds, and a fault there reaches every
   person who updates.

7. Before a stable tag, run the native install workflow on the candidate (`gh workflow run install.yml --ref
   <branch>`) and require all its targets green. It builds the candidate the way the release workflow does,
   stamped and compiled with a version, and makes one stamped as an old version update itself from GitHub. The
   suite and an unstamped candidate run code the release does not ship: 1.0.0 and 1.0.1 took themselves for
   development builds only once stamped, and could not update. An update from an older release to the new one
   shows the older updater, not the new one.

Ready to merge means the release note file and relevant documentation are reviewed, the candidate is identified
by commit, and its required checks pass. A missing note is fixed in the PR before any tag is pushed.

## Merge and tag

Refresh the PR head and all three platform checks immediately before merging. Pending checks are not green.
Squash-merge the checked head with `gh pr merge <number> --squash --admin --match-head-commit <checked-sha>`
when permitted by AGENTS.md and the user's task. If the head changes, verify that head before proceeding.

Fetch the squash commit and verify its tree matches the reviewed candidate. If intervening base changes make
the trees differ, inspect the difference and verify the resulting candidate before tagging. Confirm the exact-tag
notes are present in that commit and the planned tag is still unused locally and remotely. Create a new annotated
tag pointing explicitly to that verified commit, then push that tag alone. Merging a PR does not publish a release.

Existing release tags are immutable: never move or delete one. If a release fails, inspect the failing job before
retrying. Retry the same commit only for a transient failure; a source correction goes through a PR and a new tag.
Do not rerun an already published release to edit prose: the workflow can replace assets. Edit its notes directly
with `gh release edit <tag> --notes-file <file>` and reconcile the versioned note in a PR when authorized.

## Verify publication

Follow the release workflow for the exact tag through completion. Confirm the expected platform artifacts,
macOS signing/notarization and stable-release Gatekeeper checks, native binary smoke jobs, checksums and the
GitHub release job. Keep CI proof distinct from local execution and from real worker behavior.

Read back the published release: correct tag/commit, stable or prerelease status, expected assets and the reviewed
notes included in the body. The site's workflow and the native install workflow start by themselves when the release
workflow ends. The site publishes the list of releases that a routr newer than 1.0.2 reads to find its update.
The install workflow fetches the release by its tag and, on every target, asks its binary whether it counts itself
as a release, waits until routr.build lists it, and makes an old build update itself: on the stable channel to
GitHub's latest stable release, which a new stable release is; on the beta channel to a beta or release candidate
just published. An alpha is on the list and no channel takes it. Wait for both workflows and require them green:
a release the list does not show is offered to nobody. A release withdrawn by hand leaves the list, and one
changed by hand is right on it, when the site is next built, and ten minutes later at most where a copy is kept:
start the site's workflow on main then (`gh workflow run site.yml --ref main`) and require it green. Download the matching native binary and SHA256SUMS to a temporary directory. Verify
its checksum, signature where applicable, reported version, and the affected CLI behavior. Use an isolated
HOME/USERPROFILE, disable updates and telemetry, and avoid inherited keys or access to installed harnesses.
Check embedded skill installation there when guides changed. A local ad-hoc build is not proof of the published
artifact's signature or notarization.

Finish with the PR and release links, commit/tag, tests and artifact checks actually completed, and any unresolved
limitations. State the recommended user upgrade action. Never claim publication from a successful tag push alone.
