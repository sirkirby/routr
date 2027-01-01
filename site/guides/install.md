# Install & upgrade

routr ships as one standalone binary with two agent skills. It uses the coding CLIs you already have installed and signed in. You don’t need Node or Bun.

## Before you install

The installer downloads the latest stable release, checks its checksum, installs the binary and skills, and opens guided setup in an interactive terminal.

For signed-in default Claude Code and Codex accounts, routr also registers hooks and a local MCP server named `routr`. This includes accounts you haven’t added to your settings. It skips extra accounts and accounts you’ve turned off. See [registration and exceptions](../../docs/contracts.md#local-team-settings).

Set `ROUTR_NO_SETUP=1` to skip the guided questions. Skill installation and registration still run. A key you enter during setup is saved immediately.

## macOS and Linux

```sh
curl -fsSL https://raw.githubusercontent.com/sirkirby/routr/main/install.sh | sh
```

## Windows PowerShell

```powershell
irm https://raw.githubusercontent.com/sirkirby/routr/main/install.ps1 | iex
```

## Check the installation

Add `~/.local/bin` to PATH if prompted and open a new terminal. On Windows use `%USERPROFILE%\.local\bin`.

```sh
routr --version
routr doctor --verbose
```

If setup didn’t open, run `routr setup`. Review your decision model, subscriptions and reserves. [Setup and settings](../../docs/setup.md).

## Review Codex hooks

If `routr doctor` names hooks that need review, open Codex and type `/hooks`. If you see **Hooks need review** at startup, choose **Review hooks**. Only you decide which hooks to allow. Start a fresh session after allowing them.

[Agent coordination](teams.md) also works through routr commands without hooks.

## Upgrade an existing installation

Read the [release notes](../../CHANGELOG.md) for the version you’re moving to. Updates follow your selected release channel and refresh the binary, skills, hooks and local MCP entries.

```sh
routr update
routr doctor --verbose
```

Check which hooks and servers are in place. [Review Codex hooks](#review-codex-hooks) if prompted. Start new agent sessions to load the updated skills and connections. Run `routr setup` to review your settings.

Coming from 0.26.1? Your routing choices, reserves and decision model carry over. The old updater doesn’t report which hooks or servers it registered, so check the verbose output above. See [upgrading to 1.0.0](../../docs/releases/v1.0.0.md#upgrading-from-v0261).

## Remove routr

Finish outstanding workers and [clean up their runs](../../docs/contracts.md#cleanup) first. If worker run folders remain under your home folder, routr stops before removing anything.

Preview the removal with `routr uninstall --dry-run`. Uninstall removes team messages and verified routr hooks and MCP entries even without `--purge`.

```sh
routr uninstall
```

Review any manual steps. Your config, keys and ledger stay unless you request a purge. Read [what routr removes](../../docs/guarantees.md#what-routr-writes).
