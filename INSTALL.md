# Install routr

Paste this whole file into your coding agent (Claude Code, Codex, Grok Build, ...) and ask it to install routr.
Everything below is written for the agent.

---

You are installing routr for the user: a skill and a small command that help a lead agent spread work across the
user's AI subscriptions. Work through the steps in order. Ask before you install or write anything, show what you
are about to write, and never print the user's API key.

**1. Install.** routr is one standalone binary; it needs no Node, Bun, or packages. An interactive installer
can open guided setup even on upgrade and wait on its questions, so the commands below set `ROUTR_NO_SETUP=1`.
Explain before installing that even with guided setup deferred, install and every update refresh both
skills and register hooks and a local user MCP server for signed-in default Claude Code and Codex
accounts (also one routr's settings do not list, unless it is turned off there). First and full setup and `routr doctor --fix` repeat that check.
Run the installer for this system:

   macOS and Linux:

   ```sh
   curl -fsSL https://raw.githubusercontent.com/sirkirby/routr/main/install.sh | ROUTR_NO_SETUP=1 sh
   ```

   Windows (PowerShell):

   ```powershell
   $env:ROUTR_NO_SETUP = '1'; irm https://raw.githubusercontent.com/sirkirby/routr/main/install.ps1 | iex
   ```

It downloads the binary for this machine from the latest GitHub release, checks its checksum, puts it at
`~/.local/bin/routr`, and installs the routr skill to `~/.agents/skills/routr`, with `routr-orchestrate` beside it (a skill the user types,
`/routr-orchestrate <plan>`, to start a session as the orchestrator), each linked into the skills folder of Claude
Code, Kiro and Antigravity where they are set up. If it says
`~/.local/bin` is not on the PATH, offer to add it to the user's shell profile, and use the full path meanwhile.

**2. Check.** Run `routr doctor --verbose`. It changes nothing. It shows which harnesses are installed and signed in (one that
is not signed in gets no work until the user signs in; doctor names the command), which have live usage, whether the
decision model answers, each signed-in harness's current model list (the first twelve in text; `--json` has all; for Claude Code, its aliases; its help says it also takes a model's full name), and a numbered list of what is left to do. Plain `routr doctor` is the short form: what is ready, then that list.

**3. Set up.** Read `~/.agents/skills/routr/references/setup.md` and follow it with the user: which decision model
reads the briefs (TypeSafe's Jev by default, with a key from https://console.typesafe.ai/keys; Cloudflare's Clef,
on their Cloudflare account; OpenAI's GPT-6 Luna, with a key from https://platform.openai.com/api-keys; or Clef Flash free on their machine through Ollama), its key if it needs one (they store it
themselves with `routr key set`, so it never passes through you), and the config with `routr setup --yes --model <subscription>=<id> --reserve <subscription>=<share> --use <subscription>=<first|normal|fallback> ...`
(a default model and effort, the hardest work, reserve and account use (first, normal or fallback) per subscription, settled with the user; change a setting by its flag, and for one of the few that have none follow
`~/.agents/skills/routr/references/settings.md`), and, if they want workers in herdr panes, herdr and herdr's agent skill (the Herdr app gives workers their own tabs).
Workers run headless without either Herdr option. A user who would rather choose on screen can run `routr setup`
in their own terminal instead.
After settling the choices, run `routr setup --yes --json` alone for full setup and check its `wiring`
rows, including skipped harnesses. A settings flag on an existing config skips registration.
Registration needs routr's default home, no `--config`, `CLAUDE_CONFIG_DIR` unset for Claude Code and
the default `CODEX_HOME` for Codex. Claude Code needs version 2.1.139 or later.
Where the Codex row's `hook_trust` is `not_allowed` or `changed`, ask the person to review routr's hooks in
Codex with `/hooks`; where it is `allowed` or they turned hooks off, ask for nothing. Codex can repeat its
prompt on each start until the person trusts the hooks. Leave that decision to them.

After updating an existing install, run `routr doctor --verbose`, pass on any hook review it names, ask the
person to start fresh sessions, and recommend `routr setup` to review settings. The
[release notes](https://github.com/sirkirby/routr/releases) have each release's upgrade steps. An agent reviews choices
with the user and applies the agreed flags.

**4. Confirm.** Run `routr doctor` again and show it to the user, then one real call:

    routr dispatch "Rename getUsr to getUser in src/api/users.ts and update its call sites"

**5. Tell the user how to use it.** They start a session as the orchestrator by typing `/routr-orchestrate <plan>`
(`$routr-orchestrate` in Codex), or ask their lead agent to "use routr" for a piece of work. In the
[Herdr app](https://herdr.dev/download/) each worker gets a tab showing its progress; in a [herdr](https://herdr.dev)
session workers run in panes the user can watch; elsewhere they run headless, and `routr watch --name <name>` follows one. Sizing
subagents works in any session.
