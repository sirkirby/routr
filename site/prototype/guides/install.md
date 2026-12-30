# Install & upgrade

routr ships as one standalone binary with two agent skills. It uses the coding CLIs you already have installed and signed in. You don’t need Node or Bun.

## Before you install

The installer downloads the latest stable release, checks its checksum, installs the binary and skills, and opens guided setup in an interactive terminal.

To postpone all setup, set `ROUTR_NO_SETUP=1` in the installer’s environment. A key you enter during setup is saved immediately.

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

If setup didn’t open, run `routr setup`. Review your decision model, subscriptions and reserves. [Setup and settings](../../../docs/setup.md).

## Upgrade an existing installation

Read the release notes for the version you’re moving to, then update the binary and skills.

```sh
routr update
```

Updates follow your selected release channel. Run `routr setup` to review your settings and `routr doctor` to check the installation. An agent with an older guide loaded needs to reread it or restart.

See [the release history](../../../CHANGELOG.md) for compatibility, defaults and what was verified.

## Remove routr

Finish outstanding workers and [clean up their runs](../../../docs/contracts.md#cleanup) first. The uninstaller refuses to uninstall while worker run folders remain under your home folder.

```sh
routr uninstall
```

Review what will be removed before confirming. Your config, keys and ledger stay unless you request a purge. Read [what routr removes](../../../docs/guarantees.md#what-routr-writes).
