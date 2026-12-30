# Install & upgrade

routr ships as one standalone binary with two agent skills. It uses the coding CLIs you already have installed and signed in. You don’t need Node or Bun.

## Before you install

The installer downloads the latest stable release, checks its checksum, installs the binary and skills, and opens guided setup in an interactive terminal. First and full setup can register user hooks and a routr MCP server for eligible Claude Code and Codex accounts.

Choose **Skip teams this time** to defer registration. To postpone all setup, set `ROUTR_NO_SETUP=1` in the installer’s environment. A key you enter during setup is saved immediately.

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
routr doctor
```

If setup didn’t open, run `routr setup`. For Codex, review the four commands in `/hooks` and decide whether to trust them. Start new sessions after setup. [Try your first task](start.md#3-give-the-lead-a-plan).

## Upgrade an existing installation

Read the release notes for the version you’re moving to, then update the binary and skills.

```sh
routr update
```

The updater does not register teams. To join, run `routr setup`, choose **Local teams**, review and save. Check the skipped items and start fresh sessions. An agent with an older guide loaded needs to reread it or restart.

See [the release history](../../../CHANGELOG.md) for compatibility, defaults and what was verified.

## Remove routr

While the default accounts are still signed in, turn off team participation for each registered harness. Check the result before uninstalling.

```sh
routr team disable
```

```sh
routr uninstall --dry-run
```

Uninstall refuses while a registration is recorded. Finish outstanding workers first. `routr uninstall` removes messages and exclusions even without `--purge`. It keeps config, keys and ledger unless you request a purge. Read [what routr removes](../../../docs/guarantees.md#what-routr-writes).
