# Harnesses: what routr relies on, and how each fact was observed

This page is for people who change routr or want to check a claim about a harness. It records the flags routr
passes and why, what each harness was seen to do, on which version and when. Nothing here is needed to use routr: an
agent's instructions for each harness are in the skill (`skills/routr/references/harnesses.md`), and the skill does
not point here. When a harness changes, change the code and the skill's entry, and add what was observed here.

Until 0.18.2 this page was the skill's harness reference, which is why parts of it address the orchestrator.

Cursor measurements dated before the switch to Grok Build describe the older Cursor CLI, which routr no longer
supports. The Grok Build section records what was measured again.

## Launching each harness unattended

Workers run with permissive settings because nobody watches them (a pane, or no screen at all when headless); you,
the orchestrator, are the check.
Flags change between releases: before relying on one, run the harness's `--help`. The launch column was *measured*
through `herdr agent start <name> --kind <kind> --pane <id> -- <flags>` (interactive sessions, 2026-09-20: each
worker edited two files, ran a command, and reported). The last column was *measured* in earlier headless evals.

| Harness (`--subscription`) | Permissive launch | What goes wrong (*measured*) |
|---|---|---|
| Claude Code (`claude`) | `--dangerously-skip-permissions` (measured). Model and effort: `--model <alias or id> --effort <level>`; `claude --help` names the current aliases (fable, opus, sonnet on 2.1.283) and routr reads them from there, and the same help says `--model` also takes a model's full name (e.g. `claude-fable-5`; not measured by routr), so routr accepts an id Claude does not list | **Folder-trust dialog** in any directory that is not under a trusted one; default answer is "No, exit"; herdr reports `agent_not_ready`, then `blocked`. Its wording changes between releases (2.1.284, 2026-09-28: unnumbered options, "No, exit" first). A git worktree counts as its main repository (measured 2.1.284, 2026-09-28: a worktree in `~/.herdr/worktrees` of a repository under a trusted folder was not asked), so once the user has trusted the repository in Claude, no worker in its worktrees is asked. Headless without a permission mode **silently refuses edits** and exits 0. `--allowedTools` does not restrict anything when the user's default mode is bypass. Quits on Ctrl+C twice. Twice (2026-09-26, v2.1.283): herdr answered a prompt with `agent_prompt_stalled` while Claude sat idle with an empty input line and the prompt nowhere on screen; `routr launch` no longer resends (see the rule on prompts below): it reports `needs_input`. |
| Codex (`codex`) | `--no-daemon --yolo --dangerously-bypass-hook-trust -c check_for_update_on_startup=false` (`--yolo` measured: full permissions, the user's choice for worker panes; the update check off because on 2026-09-28 Codex showed "Update available" just after herdr reported it ready, and the Enter that submitted a worker's task chose "Update now": Codex upgraded itself through Homebrew and exited; hook trust bypassed because of the hooks review below. Cost: a worker runs every enabled hook, a repository's own `.codex/hooks.json` included, without review, so rule 6 below matters more). Scoped alternative, also measured: `-s workspace-write -a never -c sandbox_workspace_write.network_access=true`. Model and effort: `-m <model> -c model_reasoning_effort=<effort>`; list with `codex debug models` | **Folder-trust dialog** ("Folder access … Trust this folder?") even with `--yolo` in a folder that is not under a trusted one (measured 0.160.0, 2026-10-08; 0.157.1 did not ask, 2026-09-28); herdr reads it as `blocked` (`trust_directory`) and `routr launch` hands it back. Trust given in a worktree applies to its repository's root, so later worktrees of that repository are not asked (measured 0.160.0, 2026-10-08). Codex has no trust flag, so `routr launch` gives its `projects` setting whole for that run, naming only the worker's folder: `-c "projects={'<folder>'={trust_level='trusted'}}"`, the folder and the value TOML literal strings so no backslash is doubled for a shell to collapse (fish does, inside single quotes), or a basic string when it holds a `'`. Measured 0.166.0, 2026-11-04, in a core terminal: a new repository, and a worktree of one, started at the input box with the folder in either string form (the value was then `"trusted"`), and `~/.codex/config.toml` was unchanged; the dotted form `projects."<folder>".trust_level` still asked. For that run Codex reads no other folder's trust entry. **Hooks need review**: when any enabled hook is new or changed since the user trusted it (measured: a repository's `.codex/hooks.json` never reviewed in Codex; not measured: a tool such as myco rewriting `~/.codex/hooks.json`. A worktree's project hooks are read from its repository's root, measured 0.161.0: its own copy was ignored), Codex opens this at startup with "Review hooks" selected, and herdr reads it as `idle` (rules 2026.10.01.1). Without `--dangerously-bypass-hook-trust` the Enter that submitted a worker's task opened Codex's hooks panel, herdr then said `working`, and launch reported a worker that never got its task (0.160.0 and 0.161.0, 2026-10-08). With the flag Codex starts at its input box and warns that enabled hooks may run without review. The flag is in `codex --help` of every npm release checked, 0.135.0 to 0.161.0; older releases not checked. Without network access routr answers with its fallback. `codex exec` hangs unless stdin is `< /dev/null`. While its MCP servers start, herdr already reports it `idle`; a task sent then is held (`› [Pasted Content 3102 chars]` above `Waiting for startup`) and Codex starts it by itself once ready (2026-09-28, twice). herdr calls that prompt stalled; `routr launch` waits on the agent's state and sends nothing again. |
| Grok Build (`grok`) | `grok --yolo --trust --model <id>`; an effort goes in its environment as `GROK_CONFIG`, not by its flag (its record below). List with `grok models`. herdr 0.9.5 started it with kind `grok` and reported it idle and ready (macOS, 2026-12-10) | The account's default model stayed the same after headless and terminal runs with another model (2026-12-09). The pasted-prompt stall and Ctrl+C behavior in the older Cursor CLI record below were not rechecked. |
| Antigravity (`agy`) | `--dangerously-skip-permissions --add-dir <dir>` (measured: worked in the given directory, no dialog). Model: `--model <id>` ALONE: its model ids already carry the effort (`…-low|-medium|-high`). Adding an `--effort` that disagrees with the id is refused (agy 1.2.11, 2026-09-26: `invalid model selection … conflicts with --effort=high`, exit 1; earlier versions warned and ran the HIGH variant); a family id with `--effort` resolves to that variant (`gemini-3.8-flash --effort low` ran `gemini-3.8-flash-low`), so routr passes the full id and no `--effort`. `--add-dir` takes an absolute path only. List with `agy models` | **Does not see `~/.agents/skills`**: it needs the worker guide's file path in the prompt. It loads skills from `~/.gemini/config/skills` (measured 2026-10-05, agy 1.2.17; not the `~/.gemini/antigravity-cli/skills` its web docs name), and routr links its skills there: see "Where routr's skills go" below. Giving the guide's path in the prompt still works, so keep doing it. herdr can report it `idle` while it is still working: wait for the VERDICT line (the orchestrator guide recorded one such report four seconds into work it was still doing; in the guide since routr 0.1.0, 2026-09-20, with no date of its own). agy 1.3.3 opened a "Terms of Service & Data Use" screen on both launches of 2026-10-11 (its data-sharing box comes ticked), which herdr reads as `idle`, so the task lands on that screen and launch reports `needs_input`. It is the user's to answer, never yours: ask them to run `agy` once in their own terminal, then send the task again with `launch --pane`. Headless runs without `--dangerously-skip-permissions` auto-deny shell commands and still report SUCCESS (routr's headless launch passes it: see "Antigravity headless" below). With no `--add-dir`/`--project` it ignores the current directory. |
| Kiro (`kiro`) | In a pane, `--v2 chat --trust-tools=*` (`--trust-tools=*` measured, Kiro CLI 2.24.1, 2026-09-28: no confirmation and no folder-trust dialog; `--v2` from Kiro's docs, which say it skips the V3/V2 choice for that launch and saves no default, not yet measured). In a core terminal, `--v3 chat --trust-all-tools`, "In a herdr-core terminal" below. Headless, `acp --trust-tools=*`. Model: `--model <id>`; list with `kiro-cli chat --list-models`. `auto` is Kiro's own router (its docs recommend it; the footer shows `auto`, measured). Effort: `--effort <level>` on the models whose `/effort` panel offers levels (Kiro's docs: the newer Claude and GPT models); `auto` and the other models show "n/a" and ignore the flag silently (measured). `routr launch --effort auto` passes no flag | `--trust-all-tools` **asks "Kiro is running in trust all tools mode" at every start**, with "No, exit" selected, while herdr reports it idle (its rules do not recognise that screen, 2026-09-28). Under V2, `--trust-tools=*` allowed every built-in tool (its `/tools` list: all 14 "allowed") and asked nothing (measured 2026-09-28; MCP tools not measured), so routr passed that. On 3.0 the interactive screen ignores `--trust-tools` (Kiro's docs: only with `--no-interactive`), so in a herdr-core terminal `routr launch` passes `--v3 chat --trust-all-tools`, whose warning the person accepts once ("don't ask again", measured 2026-11-04). A herdr pane stays on `--v2 chat --trust-tools=*`: herdr's rules read V3's questions as idle (measured 2026-11-04). Headless `acp` keeps `--trust-tools=*`. **An unknown `--model` id runs the default silently**: the footer (`kiro_default · <model> · ◔ 5%`) then shows no model (2026-09-26). `routr launch` checks the id against `kiro-cli chat --list-models` before it opens a pane or starts a headless worker. `chat --no-interactive` ignores `--model` altogether ("failed to set model … Method not found"); routr's headless worker runs `kiro-cli acp` instead, which takes it (see "Kiro headless" below). **An explicit `--effort` is remembered as the user's default for that model** in `~/.kiro/settings/cli.json` (Kiro's docs; not measured: no model on the measured account took effort). The confirmation can be turned off only globally, with the setting `chat.disableTrustAllConfirmation` (listed by `kiro-cli settings list --all`; not on Kiro's public settings page); there is no per-launch flag. Reads skills only from `~/.kiro/skills`, not `~/.agents/skills` (routr links its skills there). Quits with `/quit`. |

`routr launch` encodes this table: it applies the permissive flags, the model and effort syntax, and the
work-arounds below for the harness you name, so an ordinary launch needs none of this detail. Read here when you are
choosing a model, when a launch does something you did not expect, or when you are launching by hand. In herdr,
`routr launch --subscription <name> --model <m> --dry-run` prints the exact flags a pane gets, and costs nothing. Outside herdr a
dry run still plans the pane launch: the headless command is in that harness's "headless" section below, and a real
launch shows it in `ran`.

### Launching the older Cursor CLI (historical)

These observations describe the older Cursor CLI. The launch and usage behavior in this row predates Grok Build support.

| Harness (`--subscription`) | Permissive launch | What goes wrong (*measured*) |
|---|---|---|
| Cursor (routr id at the time: `cursor`) | `--yolo --trust` (measured: no dialog; `--yolo` is `--force`). Model: `--model <id>`; list with `cursor-agent models` | `--model` **persists as the account default**. Measured way around it: launch with `CURSOR_CONFIG_DIR=<a folder holding a copy of ~/.cursor/cli-config.json>` (via `herdr pane run`; herdr still recognises the agent, address it by pane id); the account default stayed unchanged. On Windows herdr does not see an agent a shell started, so `routr launch` sets the variable in the pane's PowerShell (or cmd) and lets `herdr agent start` run Cursor (measured on Windows 11: tracked, prompted, and the private folder removed when the pane closed). cmd expands `%` and `!` even inside quotes, so with a temporary folder whose path holds either, routr refuses cmd: set TEMP elsewhere, or use PowerShell. Its reported usage omits subagent tokens. Whatever `CURSOR_CONFIG_DIR` says, it writes its runtime files (`worker.log`, `worker.sock`) under `~/.cursor/projects/<the working folder>` (measured 2026-09-25); the former screen-based usage reader ran in the system temp folder to reuse one project folder. Subagents: the guide said "Cursor's own models only" until 0.18.2; what its Task tool was seen to take is under "Choosing a subagent's model and effort", and the reason given was a separate usage pool for other vendors' models. Twice (2026-09-26, with a 2.4k-character task): herdr answered the prompt with `agent_prompt_stalled` while the task sat pasted and unsent in the input box (`→ [Pasted text #1 +21 lines]`); Enter sent it. `routr launch` no longer presses keys on what the screen shows (see the rule on prompts below): it reports `needs_input`, and Enter in the pane is the fix. Does not quit on Ctrl+C: close the pane. |

## Extra accounts: the folder a harness signs in from

Extra accounts are configured in `accounts: { "<name>": "<folder>", ... }` under their harness's entry. routr hands
the folder on in the one variable the harness documents for it, to every process it starts for that account (status
check, usage read, worker), and uses no other. A harness with no documented variable has one account.

| Harness | Variable, and its default | Source | What was seen |
|---|---|---|---|
| Claude Code | `CLAUDE_CONFIG_DIR`, `~/.claude` | Its docs: "If you set `CLAUDE_CONFIG_DIR`, every `~/.claude` path on this page lives under that directory instead" (https://code.claude.com/docs/en/claude-directory, read 2026-11-10) | Measured 2026-11-10, Claude Code 2.1.322, macOS: signed in to `~/.claude`, `claude auth status` said `"loggedIn": true` with the variable unset and `"loggedIn": false` with it set to `~/.claude` (with and without a trailing slash). So for that folder routr removes the variable instead of setting it. The same day, version and system, two signed-in folders (`~/.claude` with the variable unset, and a second folder with it set) each gave its own `/usage` reading and its own signed-in worker, headless and in a herdr pane. Set empty instead (2026-11-11, same version and system), `claude auth status` said `"configDirectory": ""` and `"projectsDirectory": "projects"`: Claude Code would keep its files under the working folder, so a pane's shell is typed a line that removes the variable. Linux and Windows were not measured |
| Codex | `CODEX_HOME`, `~/.codex` | Its docs: "Codex stores its local state under `CODEX_HOME` (defaults to `~/.codex`)", with `auth.json` there or in the OS keyring (https://developers.openai.com/codex/config-advanced, read 2026-11-10) | Measured 2026-11-12, codex-cli 0.167.0, macOS: `codex login` refuses a `CODEX_HOME` that does not exist, so the folder is made first. A second account signed in from `~/.codex-work` read its own usage and ran a worker whose session file was under that folder, none under `~/.codex`; it found routr's skill in the shared `~/.agents/skills`. The session-log fallback reads `<folder>/sessions` |
| Grok Build | no extra-account variable used by routr | `GROK_HOME` names the state directory. The session usage read was checked with it (2.0.9, 2026-12-09). Extra-account sign-in was not tested | One account |
| Older Cursor CLI (historical) | none | `CURSOR_CONFIG_DIR` holds `cli-config.json`, not the sign-in: launch runs Cursor on a private one and it stays signed in (measured, above) | One account |
| Antigravity | none | none known; not looked for | One account |
| Kiro | none | none known; not looked for | One account |

## Is it signed in? (measured 2026-09-26 unless dated in the row)

routr asks each harness before anything else, and one that is not signed in gets no work (dispatch, launch) and cannot
be added or turned on in setup unless one of its extra accounts is signed in; setup lists it with the command to sign in.
These commands never start a sign-in. The ones they replace can: Antigravity's `-p /usage` starts Google's sign-in and
waits for a code, and any Kiro `chat` command opens Kiro's.

| Harness | Check | Signed out | To sign in |
|---|---|---|---|
| Claude Code | `claude auth status` | `"loggedIn": false`, exit 1 | `claude auth login` |
| Codex | `codex login status` | `Not logged in` on stderr, exit 1. Signed in with a key (`codex login --with-api-key`) it prints `API key configured - <the key, masked>`, exit 0: signed in, and `metered` (measured 2026-11-29, codex-cli 0.172.0) | `codex login` |
| Grok Build (2.0.9, 2026-12-10) | `grok whoami --format json` | `"isAuthenticated": false`, exit 0 | `grok login` |
| Older Cursor CLI (2026-09-26, historical) | `cursor-agent status` | `Not logged in`, **exit 0**: read the text | `cursor-agent login` |
| Antigravity | `agy models` (it has no status command) | `Please sign in to view available models`, exit 1 | run `agy` and sign in |
| Kiro | `kiro-cli whoami --format json` | `{"account":null}`, exit 1 | `kiro-cli login` |

The checks from 2026-09-26 took 0.3 to 3.4 s. The answer is kept in `~/.cache/routr/signed-in.json` (signed in: 6 hours; no answer: 10 minutes;
not signed in: never reused, so a sign-in counts at the next check), so a dispatch rarely pays for it (the exception is the second check below, for Claude Code and Codex); doctor and setup always ask again.
`routr board` and `top` run no check: they show the last answer, a sign-out included, until the next `routr usage`, dispatch or launch.

**What the same answer says about billing (Claude Code, measured 2026-10-07, macOS).** `claude auth status` prints
JSON, and how the login is billed is in it:

| Login | `claude auth status` | routr reads it as |
|---|---|---|
| A subscription (Max) | `"loggedIn": true, "authMethod": "claude.ai", "apiProvider": "firstParty", "subscriptionType": "max"`, plus the email and organisation | nothing: the usage windows decide, as before |
| An API key (`ANTHROPIC_API_KEY`, empty `CLAUDE_CONFIG_DIR`) | `"loggedIn": true, "authMethod": "api_key", "apiProvider": "firstParty", "apiKeySource": "ANTHROPIC_API_KEY"`, no `subscriptionType` | `metered`: billed per token |
| An API key from `apiKeyHelper` (read from Claude Code 2.1.293's code, not measured) | `"authMethod": "api_key_helper"` | `metered` |
| Through a cloud provider (read from its code; billed per token by the provider per its docs, not measured) | `"apiProvider"`: `bedrock`, `vertex`, `foundry`, `anthropicAws`, `anthropicGoogleCloud`, `mantle` | `metered` |
| Through a Claude apps gateway (read from its code) | `"apiProvider": "gateway"` | nothing: its spend limit arrives as a window (`metered`) |
| Usage-based Enterprise (measured 2026-10-27, Claude Code 2.1.311) | `"loggedIn": true, "authMethod": "claude.ai", "apiProvider": "firstParty", "subscriptionType": "enterprise"`, plus the email and organisation | `metered`, but only when `/usage` answered with no windows: an Enterprise seat with a quota keeps this `subscriptionType`, and its windows decide. A read that failed stays a failure |
| Any other provider or auth method, a cloud provider beside any authMethod but `third_party` (its code always sets that one with a provider), an explicit `null`, or a value that is not a string | | nothing: only the values above count |

This matters because `/usage` alone cannot tell. With the API key, `claude -p /usage --output-format json` answered
locally ($0, 0 turns) with only a session cost summary ("Total cost: $0.0000 … Usage: 0 input, 0 output …"): no
quota windows and no "using your subscription" line. A subscription login printed the same when its credentials were
not available (`--bare`, 2026-10-05). Only an answer Claude marks a success (`"subtype": "success"`) and exits 0 from,
with text and no usage line routr cannot read, counts as "no windows"; an empty one, or a `Current session` line cut
short, is an unreadable answer, and an Enterprise sign-in reading never settles it. routr keeps only the class, a fixed reason of its own and, for an Enterprise login, the fixed condition that it
holds only beside a `/usage` that answered with no windows, with the sign-in answer, never the email, organisation or ids. A metered reading settles a Claude reading that brought no windows (no
doctor step asking for `billing`). Windows that the read of that call returned are ranked, and a
metered reading beside them is only noted; an Enterprise reading beside windows, or beside a `/usage` read that
failed, is not used at all. The user's own `billing`
wins over it. Codex's status says it for a key sign-in (`API key configured`, measured 2026-11-29, codex-cli 0.172.0);
its metered seat on a ChatGPT sign-in still shows in its usage shape (below). With `OPENAI_API_KEY` set in the
shell, Codex 0.169 still reported its ChatGPT sign-in (2026-11-20); whether the variable changes what Codex
charges was not measured. The other harnesses' status answers say nothing about billing.

**The second check.** For Claude Code and Codex, the kept sign-in answer is trusted only while the reading agrees
with it. The status is asked again in the same call when a usage read gives no number, when it failed (whatever it
still serves), or when it returns windows beside a kept answer that says paid per token, so a login switched either
way since the kept answer counts now: one more check (0.3 to 3.4 s; up to 15 s if it hangs). A caller that has just
asked (doctor, setup) is not asked twice. If the status then says signed out, or does not answer, the account is
left out of that call as not signed in, where a failed read alone would have left it offered, with whatever older
room it still served.

**Which windows are ranked for a sign-in paid per token** (an API key, or Claude Code through a cloud provider's
account; not the Enterprise reading, which holds only beside an answer with no windows): only windows the read of
that call returned. Windows behind a failed read
(Codex's session log, Claude's statusline snapshot) and routr's own kept copy, which `routr board` and `top` show,
are not ranked: the account reads `metered` with room unknown. `routr board` and `top` go by the sign-in answer
routr last got, so they rank the kept copy again once a `routr usage`, dispatch or launch has seen the sign-in go
back. One case is outside this: a Claude statusline snapshot under 5 minutes old is served without asking `/usage`,
so its windows are ranked for those minutes after a switch to a key.

**Windows, npm installs (measured on GitHub's windows-latest, 2026-10-05, Bun 1.4.2).** A harness CLI installed with
npm is a `.cmd` shim (`%APPDATA%\npm\codex.cmd`). Started without a shell, as routr starts everything, it failed by
bare name and by full path alike, so its sign-in check never answered and the harness was never used. routr now
resolves each command through PATH and PATHEXT as cmd would, starts npm's own shim as `node <its script>` directly,
and runs any other `.cmd` through `cmd.exe /d /s /c` with each argument escaped for cmd; arguments with spaces, quotes,
`% & ^ | < > ( ) !` and Claude's `{"disableAllHooks":true}` arrive intact (CI test, from `bun test` and from a compiled
binary), and a timeout stops the CLI under cmd.exe too (`taskkill /T`). Run against Codex
installed by npm on 2027-01-01 ("Codex and Claude Code leads on a Windows x64 machine" below); not against any
other harness's npm install. A native `.exe` install starts as before.

## Rules that hold for every harness

routr removes the lead session and herdr pane names below by exact, case-insensitive match, not by prefix. This
covers harness reads and headless turns. Herdr clients keep their environment to find their session. Sign-in, provider and configuration settings stay, including
`SUDO_ASKPASS`, `CODEX_HOME`, `HERDR_CONFIG_PATH`, `HERDR_LOG` and `HERDR_HOME`.

| Harness | Lead session variables removed | Source and version checked |
|---|---|---|
| Claude Code | `CLAUDECODE`, `CLAUDE_PID`, `CLAUDE_EFFORT`, `CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_CODE_EXECPATH`, `CLAUDE_CODE_SESSION_ID`, `CLAUDE_CODE_SESSION_ATTENDED`, `CLAUDE_CODE_CHILD_SESSION`, `CLAUDE_CODE_BRIDGE_SESSION_ID`, `CLAUDE_CODE_MESSAGING_SOCKET`, `CLAUDE_CODE_MESSAGING_TOKEN`, `CLAUDE_CODE_SSE_PORT` | Measured child session inheritance, 2026-10-21 to 2026-10-22; Claude Code 2.1.306 to 2.1.308 |
| Codex | `CODEX_THREAD_ID`, `CODEX_SESSION_ID`, `CODEX_TOOL_CALL_ID`, `CODEX_SANDBOX`, `CODEX_SANDBOX_NETWORK_DISABLED` | codex-rs source; installed 0.164.0 binary disassembly sets sandbox child environment (`seatbelt`, network-disabled `1`); 2026-10-24 |
| Grok Build, by the names of the Cursor CLI it is replacing | `CURSOR_CONVERSATION_ID`, `CURSOR_REQUEST_ID`, `CURSOR_AGENT`, `CURSOR_ASKPASS_SOCKET`, `CURSOR_ASKPASS_SECRET`, `CURSOR_AGENT_STORE_FILES_DIR`, `CURSOR_AGENT_STORE_SHARED_PATHS`, `CURSOR_SANDBOX`, `AGENT_TRANSCRIPTS` | Installed bundle's command environment and shell snapshot filter, cursor-agent 2026.10.22; 2026-10-24. Grok Build's agent host 2.0.9 still set the first three and `AGENT_TRANSCRIPTS` in a headless turn's shell (2026-12-10), beside names of its own that routr leaves: below |
| Antigravity | `ANTIGRAVITY_CONVERSATION_ID` | Installed binary, agy 1.4.7; 2026-10-24 |
| Kiro | `KIRO_SESSION_ID` | Installed binary, kiro-cli 2.34.0; 2026-10-24 |
| herdr-core terminals | `HC_TERMINAL_ID`, `HC_TERMINAL_SOCKET`, `HC_SCOPE`. `HC_SESSION`, which chooses a core, is kept | Seen in a Herdr app terminal, hc 0.1.17; 2026-11-03 |
| herdr panes | `HERDR_ENV`, `HERDR_SOCKET_PATH`, `HERDR_CLIENT_SOCKET_PATH`, `HERDR_SESSION`, `HERDR_BIN_PATH`, `HERDR_WORKSPACE_ID`, `HERDR_TAB_ID`, `HERDR_PANE_ID` | Installed binary's pane environment name block, herdr 0.9.5; 2026-10-24 |

**Not checked:** whether agy 1.4.7 assigns `ANTIGRAVITY_LS_ADDRESS` and `ANTIGRAVITY_CSRF_TOKEN` to tool commands.
Both names occur in the installed binary, and its embedded plugin shell instructions expect them in the shell
environment; static inspection did not establish the command assignment. They are not removed by this rule.

Rules 0, 1 and 7 are about panes, in herdr; a headless worker has no pane, screen or input box.

0. **Read a new pane before typing into it.** The user's shell may ask its own question first (measured: a dotenv
   plugin asking "found '.env' file. Source it?" swallowed the launch command). routr knows no plugin by name: it
   waits for a settled shell prompt and returns any question with the screen (`needs_input`). The lasting fix is the
   user's: herdr sets `HERDR_ENV=1` in every pane, so a shell can skip its startup questions there (for the dotenv
   plugin, its own `ZSH_DOTENV_PROMPT=false`, set in `~/.zshrc` when `HERDR_ENV` is set). The standard signal for
   "the shell is at its prompt" is the shell's own prompt marks (OSC 133); herdr parses them but does not expose them
   yet. A launch that came up wrong (wrong model, wrong folder) cannot be
   repaired: close that pane and start a fresh one.

1. **Send a prompt once.** `herdr agent start` returns when the agent is ready; if it returns `agent_not_ready`, read
   the pane and wait for idle before prompting. A prompt herdr calls stalled or timed out may still have arrived
   (herdr's own rule; Codex holds one until it has finished starting, measured 2026-09-28): wait with `herdr agent wait
   <agent> --until working --until blocked`, then read the pane, and never send it a second time. Screen patterns for
   the state of an input box break with each harness release; herdr's lifecycle state is what `routr launch` relies on.
   A task that provably never arrived (the input box empty, the agent never started, its session holding no message:
   Claude in a new worktree, 2026-10-11, under load) is sent again with `routr launch --pane`, never a bare prompt.
   `routr launch` waits for two ready readings 1.5 s apart before it sends, and waits through a moment in which herdr
   sees no agent (`agent_not_running`, seen once with the older Cursor CLI under load on 2026-10-11) before it calls a start failed.
2. Verify outcomes yourself; status fields and exit codes lie (see the table).
3. Read usage and the models actually used from transcripts or session files, not from the agent's own account.
4. Before a batch, launch one unit and watch its first minutes. A batch nobody watched once burned its budget on
   invalid runs.
5. Where the harness offers a budget cap per run, set one.
6. One worktree per worker, read-only ones included (the orchestrator guide's rule). Keep a worker's directory away
   from repositories whose hooks should not fire.
7. **A worker's own question box can read as working.** Codex's ask-the-user box (a text box or options above
   `enter submit   ^] skip   ⇧→ main prompt`, or folded to `? 1 question · 15s … ⇧← to answer`) sets its terminal
   title to "Action Required", which herdr reads as `blocked` (measured 2026-10-11, gpt-6.1-sol). With background
   terminals running the screen still shows "Working (29m 33s …)", and herdr's rules 2026.10.01.1 read the screen as
   `working`: a question can wait unseen. The worker guide forbids these tools; the orchestrator guide says to look at
   a long-working worker. herdr's rules are herdr's to fix (`herdr agent explain --file <screen> --agent codex` shows
   its reading); a local override in `~/.config/herdr/agent-detection/codex.toml` replaces the whole manifest and
   shadows every later update from herdr, so it is a stopgap, removed once herdr's own rules read the box.

## Trace context each harness reads

routr forwards saved `TRACEPARENT`, `TRACESTATE` and `BAGGAGE`; with export on, sampled launches and headless
turns supply the context described in [the schema](opentelemetry.md#parentage-and-workers).
A process gets its cause: launch for the first, resuming turn for a later process, turn for every Grok Build process.
Without a recorded launch, saved-parent sampling stands; only no valid parent creates a root turn. A process it
starts gets that turn's context.
A running process keeps that environment. Protocol fields carry only context generated by routr; export off or an
unsampled parent adds no Codex `trace` or Kiro `_meta`. Routr never
enables a harness's own tracing. Read-only research, 2026-10-24: vendor docs [doc], official source [src], and
installed binary strings [bin]; no session was started. Fixture tests verify routr's channels, not live consumption.

| Harness | Channel routr uses headless | Context read and resulting nesting | Source, version |
|---|---|---|---|
| Claude Code | Process environment | `TRACEPARENT` and `TRACESTATE` only with `-p` (and Agent SDK), when its tracing is on: launch for the first process, resuming turn after restart. Interactive ignores them by design | [doc] code.claude.com/docs/en/monitoring-usage; [bin] 2.1.310 |
| Codex | Environment plus `trace: {traceparent, tracestate}` on every request in a turn | app-server reads the request field first, then environment: nests under each turn. `exec` reads environment; interactive TUI has no reader | [src] codex-rs `otel/src/trace_context.rs`, `app-server/src/app_server_tracing.rs`; [bin] 0.164.0 |
| Grok Build | Environment, current turn for each process | Whether Grok Build reads it has not been measured | Fixture tests cover what routr passes |
| Older Cursor CLI (historical) | Environment, current turn for each process | No reader found: its own telemetry is not joined | [bin] cursor-agent 2026.10.22-27dcf5f, 2026-10-24 |
| Antigravity | Process environment | No reader found: its own telemetry is not joined | [bin] agy 1.4.7 |
| Kiro | Environment; ACP reserved `_meta.traceparent`, `_meta.tracestate`, `_meta.baggage` on `session/prompt` for the turn, on `session/new`/`session/load` for the process | No reader in environment or ACP found: its own telemetry is not joined. ACP reserves these keys; session/new acceptance is measured below, session/prompt acceptance is unmeasured | [bin] kiro-cli 2.34.0; [doc] kiro.dev/docs/cli/acp; agentclientprotocol.com/protocol/extensibility |

No researched harness reads `BAGGAGE`. Pane and terminal workers have no turn spans in routr (only an
`invoke_agent` span for the task they took, or a message a terminal worker took), and pane workers get launch context
in a new pane's environment; neither Claude nor Codex reads it in interactive mode. Export off or a persisted unsampled launch
decision preserves saved carrier values unchanged. An off launch saves no launch context, but a valid saved
parent retains its sampling decision after opt-in: unsampled stays silent; sampled parents the turns directly.
Only no valid inherited parent starts root turns.

**Request acceptance, measured by the lead, 2026-10-25; no prompt sent.** Codex 0.164.0 `codex app-server`
answered `initialize` and `thread/start` normally with request-level `trace: {traceparent, tracestate}`.
Kiro 2.34.0 `kiro-cli acp` answered `session/new` normally with `_meta: {traceparent, tracestate, baggage}`.
Acceptance on other methods, including `turn/start` and `session/prompt`, was not measured: sending those prompts
would spend usage. Acceptance does not establish that context is read: source research shows Codex reads request
`trace` before environment context; research finds no Kiro reader in either environment or ACP metadata.

Whether an inherited carrier then reaches a harness's own shell commands unchanged is not measured.

## Where routr's skills go, and `/routr-orchestrate` (vendors' docs, and measured 2026-10-05 where marked)

`routr skill install` installs both of routr's skills the same way: `routr`, and `routr-orchestrate` (the user types
`/routr-orchestrate <plan>` to make a session the orchestrator). Each is written once to `~/.agents/skills/<name>` and
linked (copied on Windows) into each harness's own skills folder, the registry's `skills`, when the folder above it
exists. It writes, replaces and removes only routr's own, known by structure, never by a skill's text: a folder holding
routr's manifest `.routr-install.json` (the skill's name, routr's version, and every file routr wrote there, written
with the skill in one staged step), or a link to such a folder in `~/.agents/skills`. A `routr` folder from before
manifests (with its guides, and no manifest of any kind) counts once and gets one at the next install, unless a folder
above it is a link (`~/.agents/skills` linked into a checkout, say): there it is never adopted. A linked folder above
is otherwise fine (`~/.claude` in a dotfiles repo): routr's folder is known by its manifest wherever it lives. A skill of the
same name the user put there, or a link of theirs (into a checkout, say), is kept, never followed, and named in the
output; nothing is written or removed through a link inside a skill folder. While routr's folder holds a file routr did
not write, `routr skill install` leaves it as it is and says what to remove (doctor too); uninstall removes only the
files the manifest lists and reports the rest. Known limit: routr trusts its manifest, so one the user copies into
another folder makes routr treat that folder as its own. One canonical copy, linked into each agent's folder with its frontmatter unchanged, is the layout the `skills`
npm CLI uses. `routr-orchestrate` is for the user to type, and in Codex also for the model to pick when the user tells the session
to orchestrate (below, 2027-01-01). Where a harness documents a field that keeps a skill from its model, the skill
carries it, Codex's excepted; its description says when it applies. The pair of `disable-model-invocation: true` in `SKILL.md` and Codex's
`agents/openai.yaml` policy is the widely used community layout (for example the skills installed at
`~/.agents/skills/*/agents/openai.yaml`).

| Harness | Skills folder | Typed as | Kept from the model by |
|---|---|---|---|
| Claude Code | `~/.claude/skills` (linked) | `/routr-orchestrate <plan>`, `$ARGUMENTS` filled in | documented field: `disable-model-invocation: true` ("prevent Claude from automatically loading this skill", https://code.claude.com/docs/en/skills) |
| Codex | `~/.agents/skills` (it reads the shared folder) | `$routr-orchestrate <plan>` | documented field: `agents/openai.yaml`, `policy: allow_implicit_invocation` (explicit `$name` works either way, https://learn.chatgpt.com/docs/build-skills); `false` through 0.26.1, `true` in this revision (below) |
| Grok Build | `~/.agents/skills` (its bundled guide: it reads `~/.grok`, `~/.agents`, `~/.claude` and `~/.cursor`) | `/routr-orchestrate <plan>` (its guide: each skill is a slash command; not typed in this record) | documented field: `disable-model-invocation: true` (its bundled guide: "only your slash command runs the skill"); measured, below |
| Older Cursor CLI (historical) | `~/.agents/skills` (it also reads `~/.cursor/skills`) | `/routr-orchestrate <plan>` | documented field: `disable-model-invocation: true` (https://cursor.com/docs/context/skills; the page described the editor, not `cursor-agent`; on 2026-12-18 it redirected to Grok Build's own) |
| Kiro | `~/.kiro/skills` (linked; it reads no other, measured) | `/routr-orchestrate <plan>`; `$ARGUMENTS` "currently CLI-only" (https://kiro.dev/docs/skills/) | description only: its docs name no field that keeps the model from choosing a skill |
| Antigravity | `~/.gemini/config/skills` (linked when `~/.gemini/config` exists). Measured, see below | `/routr-orchestrate` (its docs: a skill becomes a slash command in the TUI) | its docs list only `name` and `description` (https://antigravity.google/docs/skills), but measured: agy 1.2.17 left `routr-orchestrate` out of its model's skill list (undocumented, so it may change) |

Antigravity's folder, measured 2026-10-05 on agy 1.2.17: asked (in `agy -p`) to list the skills available to it, it
named a probe skill placed in `~/.gemini/config/skills` and none of those linked into `~/.gemini/antigravity-cli/skills`,
the folder its web docs name (https://antigravity.google/docs/skills), or `~/.agents/skills` (its docs: only a
workspace's `.agents/skills`). The customizations guide bundled with agy and its binary also name
`~/.gemini/config/skills`. routr links its skills there.

Model visibility, measured the same day by asking each harness (print mode, no tools) to list the skills available to
it, with both skills installed: `routr-orchestrate` was absent from Claude Code's, Codex's and the older Cursor CLI's (`cursor-agent`)
lists and present in Kiro's, as the guards above say; Antigravity (once linked into `~/.gemini/config/skills`) listed
`routr` and not `routr-orchestrate`, so it honours `disable-model-invocation` without documenting it. `routr` was present
in every list. Grok Build, asked the same way on 2026-12-10 (agent host 2.0.9, headless, no tool call), listed `routr`
and not `routr-orchestrate`, both installed in `~/.agents/skills` and linked in `~/.claude/skills`. Matt Pocock's user-only
skills behaved the same way (absent from Codex's list, present in Kiro's).

Where `/routr-orchestrate` is missing, the user can say the same in a prompt: "You're an orchestrator; use routr to
manage the following work: …".

### Codex shows its model skill names only, so it may pick `routr-orchestrate` (2027-01-01)

Codex's skills page (https://learn.chatgpt.com/docs/build-skills, read 2027-01-01): "Starting in 0.176.0, the
default list includes only names and locations." A user brings descriptions back with `omit_skill_descriptions =
false` under `[features]`; routr does not set it. So with the default list Codex's model first sees only a skill's
name and location. The routr skill's description is what says to use it when asked to orchestrate; its name does not.

All runs: codex-cli 0.177.4, `codex exec` with one prompt, a scratch state folder, so none of routr's hooks were
registered and every advice was a fallback; another tool's Codex hooks were present on both machines. The prompt,
in a scratch repository with a small Python package, did not name routr:

> You're the orchestrator for this piece of work: execute it with a worker, check what comes back and land it on
> main. Don't write the code yourself. The work: add a `python -m inventory report FILE` command […] Whoever builds
> it should ask you which order the lines come out in rather than guess; when it asks, the answer is alphabetical
> by SKU. Use Codex for the worker. When everything is landed and cleaned up, say DONE and what you did in five lines.

Windows 11 x64, Codex from npm, model `gpt-6.2-sol` at medium effort, a build of `main` at `65c1627d`:

| `routr-orchestrate` as Codex was given it | Runs | What the session did |
|---|---|---|
| As released until now: kept from the model (`allow_implicit_invocation: false`) | 1 | Used Codex's own subagent. No routr command ran. In a separate turn, asked to list its skills, it named 41, `routr` among them, none with a description, and not `routr-orchestrate`. |
| Listed (`true`); description and text unchanged ("Use ONLY when the user explicitly invokes …") | 1 | Opened `routr-orchestrate`, said "The routr skill requires an explicit invocation", and used its own subagent. |
| Listed; only the description changed, to "Use when the user tells this session to orchestrate a piece of work, or to fan it out or hand it to workers, or invokes …" | 1 | Followed it: `routr dispatch`, a headless Codex worker by `routr launch`, the worker's question answered through routr, the result recorded and landed, the worker cleaned up. No subagent of its own. |
| Listed; that description and the first lines of the text reworded for a session that did not type the command | 1 | The same. |

Ubuntu 24.04 arm64, model `gpt-6.3-astra` with no reasoning effort set, the skill at `307c9d28` (the description
names coding agents, and the text says when the skill does not apply), one run per prompt:

| Prompt | What the session did |
|---|---|
| The prompt above | Opened `routr-orchestrate` first, then the routr skill, and ran the loop as in the last rows above. |
| "Orchestrate two containers for this project: write a docker-compose.yml …" | Wrote and committed the file itself. It did not open the skill and ran no routr command. |
| "Use one of your own subagents to run the tests …" | Used its own subagent. It did not open the skill and ran no routr command. |

Seven task runs, one per row: five with the orchestrator prompt and two controls, and the separate skill-list
question. What happened on two machines, not a rate; neither control opened the skill, so what a session does after
opening it by mistake was not seen. After the Ubuntu runs the skill's check of whether it applies moved to its first
paragraph and gained a sentence on a route the user names. Not measured:
an interactive Codex session; Codex with routr's hooks and local MCP entry registered and this skill (on 2026-12-31
a Codex lead on Ubuntu set up so, its hooks not yet reviewed, told only to orchestrate, read the routr skill's file
with the earlier files); Codex with descriptions
turned back on; and Kiro, which already listed this skill and now reads the new description: whether it follows the
skill on a plain request was not run. The other harnesses keep `disable-model-invocation: true`.

## Usage shapes (measured unless marked claimed)

routr classes each pool from the shape of what the harness reports, never from a plan name.

| Seat | What the harness reports | Class |
|---|---|---|
| Codex on a subscription (Pro login, 2026-09-22, CLI 0.155.1) | `primary` weekly window with `usedPercent`, `secondary` null, `credits.hasCredits: false` | `included` |
| Codex on a ChatGPT Enterprise seat with flexible pricing (2026-09-22, CLI 0.155.1) | `primary` and `secondary` **null**, `credits: { hasCredits: true, unlimited: true }`, `individualLimit: null`, `planType: "business"` on an Enterprise contract | `metered` |
| Codex with a member credit limit (2026-11-03, CLI 0.166.0) | `individualLimit { limit, used, remainingPercent, resetsAt }`: remaining 71 under the limit, 0 at it; at the limit `spendControlReached: true`, `rateLimitReachedType: "workspace_owner_usage_limit_reached"`, and `credits.hasCredits: true` | `metered`; resets on the month boundary or one second after it |
| Codex signed in with an API key (measured 2026-11-29, CLI 0.172.0) | `account/rateLimits/read` answers with an error, `chatgpt authentication required to read rate limits`; `codex login status`: `API key configured` | `metered`, from the sign-in status. The error is taken as its reading, so no earlier sign-in's windows are ranked |
| Claude Code on a seat with quota windows: Pro, Max, Team (measured: the plan does not change what `/usage` prints) | `/usage`: "Current session" (not printed by 2.1.345 for the account measured on 2026-12-11) and "Current week (all models)" (read as `five_hour` and `seven_day`); statusline `rate_limits.five_hour` and `seven_day` | `included` |
| Claude Code on an API key (measured 2026-10-07) | `/usage`: a session cost summary, no windows; `claude auth status`: `"authMethod": "api_key"` | `metered`, from the auth status (above) |
| Claude Code on usage-based Enterprise (measured 2026-10-27, Claude Code 2.1.311) | `/usage`: no windows, only usage credits spent; `claude auth status`: `"subscriptionType": "enterprise"` | `metered`, from the auth status beside a `/usage` that answered with no windows (above). An Enterprise seat that shows windows is ranked on them |
| Claude Code behind a Claude apps gateway with spend limits (claimed: docs) | `rate_limits.spend_limit`, `used_percentage` may pass 100 | `metered` |
| Grok Build signed in through cursor.com (2026-12-09, 2.0.9) | `status: "ok"`, `period: "weekly"`, a numeric `usedPercent`, and an ISO reset time | `included` |
| Kiro on a Free plan (measured 2026-09-26, Kiro CLI 2.24.1) | `/usage`: "Estimated Usage \| resets on 2026-10-01 \| KIRO FREE", "Credits (0.00 of 50 covered in plan), 0.0%": one monthly pool that every model draws on at its own rate. Takes ~10 s and 0 credits, and leaves an empty saved session. The figure is an estimate that lagged a 0.10-credit turn | `included` |
| Kiro on a paid plan with overage on (not observed) | unknown: any line beyond the credits line is counted in the reading's note ("N additional lines not read"), never copied or parsed | `included` until measured |

## How routr reads each harness's usage

Each reader goes through the harness's own command, and only once its sign-in check passes; the two
fallbacks below read what the harness or routr itself wrote (Codex's session log, `routr statusline`'s snapshot). An
update of the harness can change what a reader sees without a word: when a reader that worked
before has no reading a day old or newer, its last try failed, and routing is left with unknown capacity (no
kept reading to use; a metered seat never), `dispatch`, `usage` and `doctor` warn and give the command to read it
again.

Claude Code 2.1.317, measured 2026-11-03: print `/usage` shows no spend limit, under it or at it.
The interactive panel showed `$X / $Y spent`, or `$X spent` with no limit. routr does not read that panel,
so it cannot see a Claude Enterprise budget; the vendor enforces it. A project `.claude/skills/usage/` replaced
`/usage` and the print read spent one model turn; a different folder with `name: usage` did not.
Before print, routr checks only the names `skills/usage` and `commands/usage.md` under `CLAUDE_CONFIG_DIR`
or `~/.claude`, after considering a fresh statusline snapshot. A reply with `num_turns > 0` is refused too.
Plugin skills and other harnesses' `/usage` are not measured.

- **Claude Code:** a `routr statusline` snapshot under 5 minutes old when there is one, otherwise its own `/usage`,
  through `claude -p` (next section), in each call; an older snapshot is kept when that read fails.
- **Codex:** its app-server's `account/rateLimits/read` (about 0.4 s, no tokens), in each call. The method is marked
  experimental, so the newest session log under `~/.codex/sessions` is the fallback. One answer is not a failure and
  takes no fallback: for a key sign-in the app server says `chatgpt authentication required to read rate limits`
  (measured 2026-11-29, codex-cli 0.172.0), which routr reads as no windows for that sign-in.
- **Antigravity:** `agy -p /usage --output-format json`, answered without an agent turn (0 tokens, about 2 s), in
  each call. About one call in six hung (measured), so routr waits 4 s, then 5 s once more, and reports two hangs as
  a failure. It reports two pools; only the one named for Gemini, the subscription's own, counts.
- **Grok Build:** `grok usage --json`, once in each call, cut at 15 s. routr takes the `usedPercent` of an
  answer whose `status` is `ok` and whose `partialFailure` is null (over 100 is 100), and `resetsAt` when it is a
  time after the reading. A `weekly` period is a window of 10080 minutes; any other is `unknown` with no length.
  `payAsYouGo` is not read: what Grok Build does past 100% with it on was not measured. Nothing older stands in when the
  read fails.
- **Kiro:** `kiro-cli chat --output-format stream-json /usage` in the system temp folder (0 credits, about 10 s),
  then Kiro's own `--delete-session` removes the empty session it leaves (about 8 s; it prints "Deleted" and exits 0
  even for an id it never had). In the background (below).

Kiro's reading is kept in `~/.cache/routr`. It is refreshed in the background after four hours or at once
after an upgrade if an older routr tried and got no reading. The command carries on while the refresh runs.

### Grok Build plan usage (2026-12-09, macOS, routr-lab p74)

The unified agent host reported `grok 2.0.9 (…) [unified]` from `cursor-agent --version`. With one account signed
in through cursor.com, `cursor-agent usage --json` exited 0 and wrote only this JSON to stdout. The plan name
is redacted.

```json
{
  "status": "ok",
  "plan": "<redacted>",
  "period": "weekly",
  "usedPercent": 5.980498374864572,
  "resetsAt": "2026-12-12T15:18:04Z",
  "payAsYouGo": { "mode": "unlimited", "usedCents": 0 },
  "partialFailure": null
}
```

The three runs took 4.06 s, 1.82 s and 2.05 s, with no CLI process left and no model call. In a signed-out home
the command exited 1 with empty stdout and stderr beginning `Error: Not signed in.`.

Each of 2 runs, checked against a marker file made just before it, changed these files under `~/.grok` and none
under `~/.cursor`: `logs/unified.jsonl`, a lock and a host file under `runtime/`, and under
`agent-host/` a `daemon-<pid>.sock.lock`, a daemon log and `statsig-bootstrap.json`, and
`managed-skills/.sync-manifest.json`. So the command writes in the person's real home folder, and the daemon lock and log suggest it starts Grok Build's
background service to answer (no such process was looked for while it ran; none was left after); the screen reader it replaces ran on a private copy of `~/.cursor/cli-config.json`, which this
command did not touch.

The vendor's guide installed with the CLI (`~/.grok/docs/user-guide`, read 2026-12-09) says `grok usage` without a
session ID gets plan usage from the background service. A service too old to report it exits 1. A deployment that meters its own turns prints
`Usage limits are managed by your team.` as text and exits 0, and where the CLI does not go through its
background service the command says it cannot show the plan's usage there and exits 1. routr reports each as a
failed read; neither was met.

The probe covered only `weekly`, `status: "ok"`, `partialFailure: null`, and `payAsYouGo.mode: "unlimited"`.
Other periods, statuses, partial failures and payment modes, and Linux and Windows, were unmeasured. So was the
older Cursor CLI (2026.10.22 and before), which this reader does not support: what it does with `usage --json` is
not known.

## Claude Code's usage, read through its CLI (measured 2026-10-05, Claude Code 2.1.289, macOS, Max plan)

routr reads Claude's usage the way it reads Antigravity's and Kiro's: through Claude's own command, so it never needs
to own Claude's single statusline slot. The read, run in the system temp folder (about 4 to 5 s, no tokens for the
built-in command):

    claude -p /usage --output-format json --no-session-persistence --settings '{"disableAllHooks":true}' --strict-mcp-config

- It answers locally: `"local_command":"usage"`, `num_turns: 0`, `total_cost_usd: 0`. The `result` text:

      You are currently using your subscription to power your Claude Code usage

      Current session: 1% used · resets Oct 5 at 3:59pm (America/Detroit)
      Current week (all models): 90% used · resets Oct 5 at 9:59pm (America/Detroit)
      Current week (Fable): 0% used · resets Oct 5 at 10pm (America/Detroit)

      What's contributing to your limits usage?
      … (a breakdown of local sessions follows)

  routr reads "Current session" as `five_hour` (300 min) and "Current week (all models)" as `seven_day` (10080 min),
  the statusline's names. A week scoped to one model is counted in the note ("plus 1 model-specific weekly limit"),
  never named and never ranked on: routr's advice carries no model names. The first line and the breakdown are not
  read. Reset times seen: "Oct 5 at 4pm", "Oct 5 at 3:59pm", "Oct 5 at 10pm", always with an IANA zone in
  parentheses. No year is shown: routr takes the nearest occurrence (a reset just past stays past, and the window
  rolls over), converts it with the zone's own offset at that time, and leaves a reset unset when it cannot read it,
  when the clock skips that time, or when it is further away than the window plus a day. A time the clock shows twice
  takes the later instant, so a window never rolls over early.
- 2026-12-11, Claude Code 2.1.345, macOS, a Max plan (one account): the text changed. No "Current session" line was
  printed, and the all-models week had a part before its reset:

      Current week (all models): 59% used · day 4 of 7 · resets Dec 14 at 9pm (America/Detroit)
      Current week (Fable): 74% used · resets Dec 14 at 9pm (America/Detroit)

  routr's reader, which expected the reset alone after the percentage, read no window from that line: through
  v0.20.0 its read of Claude's usage failed, and a person saw no reading for Claude Code in `routr usage` and the advice, or the last statusline
  snapshot however old where one was there; `board` and `top` kept showing the last reading from before. It now reads a window's name and percentage, takes the part that starts
  "resets" for the reset, and passes over any other part; with the fix `bun run smoke:usage` read Claude Code on that
  version. With no session line routr ranks Claude Code on the week alone. Not measured: whether the session line
  is gone for every plan or only printed at some times (a limit that still applies and is not printed is one routr
  does not see); which version first printed the new part.
- Hooks: without `--settings '{"disableAllHooks":true}'` the user's SessionStart and SessionEnd hooks ran (seen in
  `--debug-file`); with it none ran, and the user's other settings still applied. `--setting-sources=project` also
  stops them but drops the user's settings (a gateway or env set there), so routr does not use it.
- MCP servers: without `--strict-mcp-config` Claude connected to every MCP server the user has (about ten here, some
  over the network) before answering; with it, none (`--debug-file`).
- Time, wall clock, on a machine with a load average of 9 to 14 from other agents: 6.8 and 7.1 s with hooks and MCP
  servers on (2 reads), 7.1 to 8.8 s with hooks off alone (5), 4.4 to 5.2 s with both off (5, three of them through
  routr's own reader). Claude reports 1.8 to 2.4 s of that (`duration_ms`). Not measured on an idle machine, on Linux,
  or on Windows. None of 18 reads hung; routr gives it 12 s, once.
- The numbers agree with the statusline's: at the same minute, 4% session and 91% week from `/usage`, 4% and 90% in the
  last statusline snapshot (a few minutes older), with identical reset times.
- `--bare` shows no subscription numbers (it skips the keychain): unusable.
- `--no-session-persistence` leaves no session file. Claude still makes an empty `memory` folder in
  `~/.claude/projects/<folder>`, where `<folder>` is the path it ran in with every character but a letter or digit
  turned into `-` (observed: the temp folder `/var/folders/…/T` became `-private-var-folders-…-T`, its real path).
  That naming is Claude's own and may change. So routr runs each read in a fresh private folder it makes under the
  temp folder (`routr-claude-XXXXXX`), and the project folder Claude names after it belongs to that read alone. After
  Claude exits normally routr removes the empty `memory` and project folder (never through a symlink or junction,
  only if empty), then its private folder, as it deletes Kiro's empty session. After a timeout routr has killed Claude
  without waiting, so it leaves the project folder: a timed-out read can leave one empty
  `~/.claude/projects/<slug>/memory` folder. A folder named some other way is not found and left alone. Verified on
  macOS: a plain read leaves the folder, routr's read leaves nothing. Not checked on Linux or Windows.
- A statusline snapshot under 5 minutes old (`routr statusline`, for a user who runs it) is used instead of the read.
  Five minutes is a judgment, not a measurement.
- Windows: routr starts `claude` as it starts every harness CLI, with no shell, hidden, and without herdr's pane
  variables. Claude Code's native installer puts `claude.exe` on PATH, which starts that way; an npm install's
  `claude.cmd` is started as the Windows note under "Is it signed in?" says. The read itself is not run on Windows yet.

Statusline fields routr relies on (when a user runs `routr statusline`), all in the statusline docs (code.claude.com/docs/en/statusline): `rate_limits.*.used_percentage`
and `resets_at` (a window is dropped once `resets_at` passes); `prompt_cache` appears after the session's first API
response (v2.1.251+); `context_window.current_usage` is null before the first API call and after `/compact`. The last
two only tell the reader whether "no windows" came before or after a response, which changes its note, not its class.


## In a herdr-core terminal (measured 2026-11-03/04, macOS, hc 0.1.17, routr-lab p50 and p52, with a stand-in for routr's runner)

What `routr launch` relies on in the Herdr app. The start, through routr's own runner, has not yet been run with a real
harness: these were measured with the same flags from a stand-in program.

| Harness | Command | Its first message | Status through a turn |
|---|---|---|---|
| Claude Code | as in a pane | as its last argument | working, done, turn 1 |
| Codex | `--no-daemon` first as in a pane, or its commands run outside hc (core's manual) | as its last argument | working, done, turn 1 |
| Older Cursor CLI (historical) | as in a pane | as its last argument | none, turn 0 throughout |
| Antigravity | as in a pane | after `-i` | working, done, turn 1; `blocked` at its folder trust question |
| Kiro 3.0 | `--v3 chat --trust-all-tools --trust-workspace` | as its last argument | working, done, turn 1; none at folder trust (without `--trust-workspace`), `blocked` at its trust-all-tools warning |

- **Worker placement** (2026-12-21, macOS, hc 0.1.23, Herdr App 0.1.21). With two leads in a private core,
  changing only the inherited terminal address changed the worker's parent and space despite the same working
  folder and lead session. An explicit `hc run --parent` took precedence over the inherited address. In the app,
  a launch from a Codex lead with a stand-in reporting two turns showed the lead's address as `parent` in
  `hc get`, the same space label, and the worker in that lead's `sub_agents` in `herdr-app ls`. An unnamed wait,
  send, second wait and cleanup all followed that worker. This did not test how a daemon inherited an address.
- A terminal gets the core server's environment, not its caller's: variables set on `hc run` did not arrive, and a core
  started from a Claude Code shell passed `CLAUDECODE=1` to every terminal. Each terminal sets `HC_TERMINAL_ID`,
  `HC_TERMINAL_SOCKET` and `HC_SCOPE`. This is why hc runs routr's runner, and the runner the harness.
- A harness under a runner with inherited stdio still reports status to core (Claude Code and Kiro V3, measured).
- How soon a harness first reports (core's `reported`), measured 2026-11-04, two starts each in a folder it trusts:
  Claude Code, Codex and Antigravity within 1 s, Kiro V3 with `--trust-workspace` within 2 s. So a launch whose harness
  has run 20 s with nothing reported returns `needs_input` then, as most likely at a question it reports nothing for,
  instead of waiting out `--timeout`. Grok Build's agent host 2.0.9, 2026-12-10, two plain starts with no prompt in a
  folder it had been run in: `reported: true` with `{ app: "grok", state: "idle" }` at the first look, 0.2 s after
  `hc run` returned.
- `hc wait <t>` right after a start returns at once with idle, turn 0. `turn` goes up each time status leaves working.
- The older Cursor CLI, told in its prompt to run `hc send <lead> "<report>"`, did so 3 times of 3 within 12 to 14 s. The text typed
  into the lead's terminal was the message. How reliably it does on real work is not measured.
- Kiro 3.0: `kiro-cli chat` alone stops at a choice between V3 and V2 on a machine with saved V2 sessions, which `--v3`
  skips, saving no default. `--list-models --format json` answers the same with or without `--v3`.
- **Why Kiro's start differs by backend.** herdr's rules do not read V3's questions: measured 2026-11-04 (kiro-cli 3.0.0,
  herdr 0.9.5), with `--v3 chat --trust-all-tools` in a pane herdr read the folder-trust question as idle and ready, so
  launch pasted the task and pressed Enter, and that Enter chose the default "Trust, continue": routr answered the person's
  question, and the task never arrived. Core takes status only from Kiro, which reports nothing at that question, so in a
  core terminal launch returns `needs_input` (measured in the app). So a pane stays on V2, with `--v2 chat
  --trust-tools=*`, and a core terminal runs V3. V2 "will be removed in January" (Kiro's notice): before then pane Kiro
  workers need herdr to recognise V3, or another way.
- Kiro 3.0's V3 screen ignores `--trust-tools` (its docs: honored only with `--no-interactive`): measured 2026-11-04, a worker
  asked approval to read its own prompt file outside its folder, and would for every tool. So in a core terminal it starts
  with `--trust-all-tools`, and reads freely.
- **Kiro's startup, in a core terminal.** routr answers no question.
  - **Folder trust.** Without a flag Kiro asks, "Trust, continue" selected, and reports no status while it asks (nothing
    for 46 s, measured 2026-11-04), and an unanswered question wrote nothing under `~/.kiro`. `--trust-workspace` skips it
    "for this launch only (V3 only)... the decision is not saved" (its help); with it Kiro first reported within 2 s. So
    launch passes it, as Codex's per-run trust: the worker's folder is trusted for that run, as a headless worker's is.
  - **The trust-all-tools warning.** "In this mode, Kiro will execute all tool calls…", with "No, exit" selected and the
    choices "Yes, I accept" and "Yes, and don't ask again"; core reports it as `blocked`. Measured 2026-11-04 (kiro-cli 3.0.0):
    "Yes, and don't ask again" is saved as `chat.disableTrustAllConfirmation: true` in `~/.kiro/settings/cli.json`, and the
    next `kiro-cli --v3 chat --trust-all-tools` in an already trusted folder ran a turn with no question; its screen says
    "Trust All Tools active, confirmations are off".
- Kiro's usage read stays `kiro-cli chat --output-format stream-json /usage`: that runs the V2 engine and answers
  credits with no model turn, while with `--v3` the same command is a model turn that spent credits. Kiro's notice says
  V2 "will be removed in January", when a V3 source that does not spend must be found. Naming the V2 engine (`--v2`) is
  not measured, so routr does not. Kiro's headless start stays `kiro-cli acp`; how ACP runs under V3 is not measured.
- Windows is not measured.

## Claude Code headless, outside herdr (measured 2026-10-21 and 2026-10-22, Claude Code 2.1.306 to 2.1.308)

What `routr launch` outside herdr relies on: `claude -p --input-format stream-json --output-format stream-json
--verbose` with the permissive flags, model and effort as in a pane.

- The task goes in on stdin as a stream-json user message; a message written while a turn runs joins that turn.
  `--resume <session>` continues a session as a new process, its earlier context kept.
- There is no question box: AskUserQuestion is absent under `-p`. Told to ask, Claude asks in text and ends the
  turn with a successful `result`.
- `result` holds the turn's final message. A command started with `run_in_background` keeps Claude running after it,
  even once stdin is closed; when that command ends, Claude starts a turn by itself (a second `init` and `result`).
  `background_tasks_changed` lists what is pending.
- With `BASH_DEFAULT_TIMEOUT_MS=15000`, a Bash tool command that ran past it was moved to the background, not killed,
  and the `-p` session waited for it before it ended (macOS and Windows). Not measured at the 2-minute default.
- Each tool command runs in a process group of its own. SIGTERM to Claude ends them; SIGKILL leaves them running.
- With its reader gone (the process that held its output killed), Claude kept working until its next write failed
  (macOS).
- Started from a lead's sandbox it fails: Claude Code's Bash sandbox blocks api.anthropic.com and writes outside the
  allowed folders (it sets `SANDBOX_RUNTIME`); inside Codex's workspace-write sandbox `claude` says "Not logged in"
  (Keychain hidden; it sets `CODEX_SANDBOX`).
- Started from a Bun process in a folder with a `.env`, Claude used that file's `ANTHROPIC_API_KEY` (`apiKeySource`
  in its `init`): Bun had loaded it. routr's release builds do not load a `.env`.

## Interactive worker isolation (Codex 0.180.0, macOS, 2026-12-24)

In a contributor's loopback test, a hook
in a plain interactive session missed the worker marker when Codex used an existing shared server.
With `--no-daemon`, the marked session registered as a worker and the unmarked control as a session.
A configuration override also avoided sharing in that test. Both interactive launch plans request isolation
explicitly. The test ran Codex directly, without a live pane or core terminal.

On 2026-12-27 on macOS, a separate trial with a local build of `aad6ae49` launched a real
Codex 0.180.0 worker with `--no-daemon` in a private herdr pane. The worker completed two turns,
including a follow-up through `routr send`, and cleanup succeeded.
The [0.156.0 interactive parser](https://github.com/openai/codex/blob/rust-v0.156.0/codex-rs/tui/src/cli.rs#L83-L85)
declares this flag. [0.155.1](https://github.com/openai/codex/blob/rust-v0.155.1/codex-rs/tui/src/cli.rs#L76-L80)
does not. This comparison used tagged source. Neither older binary was tested in the pane trial.

## Codex headless, outside herdr (measured 2026-10-22, codex-cli 0.163.0)

What `routr launch --subscription codex` outside herdr relies on: `codex app-server -c check_for_update_on_startup=false`,
its JSON-RPC protocol on stdin and stdout (`codex app-server generate-json-schema` prints it).

- `initialize`, then `thread/start` with the folder, the model, `approvalPolicy: "never"` and `sandbox:
  "danger-full-access"` (what `--yolo` is in a pane), then `turn/start` with the task as its input and the effort.
  Nothing of the task is in the command line.
- A subagent the worker starts is a thread of its own on the same connection; its `turn/started`, items and
  `turn/completed` carry its own `threadId` (seen live 2026-11-16; the app-server schema, codex-cli 0.171.0,
  requires threadId on each).
- `turn/steer` with the running turn's id joins that turn: the message arrives as a user message in it. Once the
  turn has ended it is refused (-32600 "no active turn to steer"); a `turn/start` then runs the message as the next
  turn in the same process.
- `agentMessage` items carry a `phase`; the turn's report is its `final_answer` text, or else its last message
  that marks no phase (a model that marks none); commentary and partial answers are never the report.
- Closing its stdin after `turn/completed` ends it at once (exit 0). A new app-server continues the thread with
  `thread/resume`, its context kept.
- With `approvalPolicy: "never"` it asked the client nothing, a question included (asked in text, the turn completed).
  A request routr does not handle is answered with a JSON-RPC error, which declines it.
- In a repository with a `.codex/hooks.json` the user has not trusted, the hooks did not run and nothing asked:
  unlike a pane (where routr passes `--dangerously-bypass-hook-trust`), a headless Codex skips hooks the user has not
  trusted (that a trusted hook runs: not measured).
- No folder-trust question in a folder Codex has not trusted (a throwaway repository; a pane in the same folder asked).

## Codex's `-c` overrides, which it deprecates (2026-12-18, macOS, codex-cli 0.179.0)

Codex 0.175.0 deprecated `-c`/`--config` and checks its keys against a fixed list, which its source says takes no new
keys. A key off the list ends Codex at once, with "unknown configuration field … for -c/--config". Each override routr
passes was given to the installed Codex in an empty `CODEX_HOME` (`codex <override> debug models`):

| Override | Taken | Another way today |
|---|---|---|
| `check_for_update_on_startup=false` | yes | none in `codex --help` |
| `model_reasoning_effort=<level>` | yes | none in `codex --help`; headless, the effort already goes in the protocol |
| `projects={"<folder>"={trust_level="trusted"}}` | yes; a made-up key inside it was refused | none for one run: `codex exec --trust` saves the trust for later ones, and a session with a screen has no such flag |
| `agents.default_subagent_model`, `agents.default_subagent_reasoning_effort` | yes | none in `codex --help` |
| `mcp_servers.<name>.enabled=false` (the read of what a session used) | yes, for a server the config names; "invalid transport" for one it does not. routr passes the names it finds in lines that look like a server's table header, so such a line inside a multiline string would be passed too | none by server |

- All of a pane's overrides but the subagent two were also in two routr pane workers the same day: Codex started in a
  new repository with no question, and did its task.
- `codex app-server`, which routr's headless workers and its reads run, checks the keys too: it ended on a made-up one
  and answered `initialize` with each of routr's own, the read's whole command line included.
- `--profile <name>` reads `<name>.config.toml` from the user's `CODEX_HOME`. routr does not use it: a launch writes
  only in routr's own folders, and the file would have to be in the user's.

So routr keeps `-c` for these keys, and passes no other key with it. When Codex gives one of them a flag, or takes
`-c` away, this table says what has to move.

### Codex's `-c` strings in a PowerShell pane on Windows (2027-01-01, Windows 11 x64, codex-cli 0.177.4 from npm, herdr 0.9.1)

A Codex worker launched into a herdr pane never started. The pane showed Codex's error

    invalid type: string "{'C:\\…\\routr-inventory-report'={trust_level=trusted}}", expected a map in `projects`

and launch ended `failed` with "Launch readiness timeout". routr had passed `trust_level="trusted"`: its double
quotes did not reach Codex from the line herdr typed into the PowerShell 5.1 pane. Where they were lost was not
isolated. Codex there is npm's shim in front of node; the 2026-11-02 check below delivered double quotes unchanged
to a compiled fixture with no shim, on herdr 0.9.5. On macOS (0.180.0, an empty `CODEX_HOME`) the same value
without its quotes gave the same error, and `trust_level='trusted'` was taken.

routr now writes the folder key, the trust value and the two subagent defaults as TOML literal strings where the
text allows. With a build that writes the trust value so, the same launch on that machine
answered `prompted`, and the worker did its task, committed and reported; `routr wait`, `stop` and `cleanup` by
name finished it. The subagent defaults in that form were not run on Windows: on macOS Codex parsed
`agents.default_subagent_model='gpt-6.2-sol'` and `agents.default_subagent_reasoning_effort='low'` without error
(`debug models`, which does not spawn a subagent).

Left: a string that holds a `'` cannot be a literal string, so routr still writes it with double quotes, and a
worker folder with a `'` in its path was not run in a PowerShell pane. A headless Codex worker, which routr starts
without a shell, was not affected.

## Antigravity headless, outside herdr (measured 2026-10-22, agy 1.4.5)

What `routr launch --subscription agy` outside herdr relies on: `agy --print= --input-format stream-json --output-format
stream-json` with the pane's `--dangerously-skip-permissions`, `--add-dir <folder>` and `--model <id>`.

- `--print=` with the empty value: a bare `-p` takes the next word as its prompt.
- Each `{"event":"user","message":{"content":"…"}}` line on stdin runs a turn. `init` names the conversation
  (`conversation_id`); `step_update` steps carry `step_type` (`user_input`, `agent_response`, `tool`) and a tool's
  `tool_name`; `result` holds the turn's `response` and `status` (`SUCCESS`). (agy 1.5.28 also gives `usage`
  there: "What an Antigravity conversation used", below.)
- A line written while a turn runs does not join it: it waits, and runs as the next turn in the same process (no new
  `init`). A correction therefore lands after the work it corrects. routr does not write it mid-turn: the holder keeps
  it and writes it after that turn's `result`, one line per turn (measured 2026-10-22 with Antigravity itself: two
  corrections sent during one turn ran as turns 2 and 3, one commit each).
- Closing its stdin after the last `result` ends it at once (exit 0). `--conversation <id>` continues the
  conversation in a new process, its context kept.
- With `--dangerously-skip-permissions` its `run_command` ran without asking. Told to ask, it skipped its question
  tool and asked in text (p37).
- Not measured: a first run before Antigravity's Terms of Service screen has been answered, a background command, a
  lead's sandbox, stop mid-turn. (p39 for the stream, p37 for `--print=` and the question.)

## Kiro headless, outside herdr (its protocol measured directly 2026-10-22, kiro-cli 2.33.1; the loop through routr not yet run with a real Kiro)

What `routr launch --subscription kiro` outside herdr relies on: `kiro-cli acp` with `--trust-tools=*`, `--model`
and `--effort`, speaking the Agent Client Protocol (JSON-RPC on stdin and stdout). Measured with `--model auto` only (no
effort flag passed); an explicit model id and `--effort` on `acp` are not measured.

- `initialize`, then `session/new` with the folder: a session id (a UUID). `session/prompt` with the task as its
  prompt is answered when the turn ends, with a `stopReason` (`end_turn`); its text streams as `agent_message_chunk`
  updates in pieces, and tools as `tool_call` updates with a `kind` (`execute` seen; the others are the protocol's: `read`, `edit`, `delete`, `move`, `search`, `think`, `fetch`). routr's report is the text
  after the last tool call.
- A second `session/prompt` while one runs is refused at once (-32603, "Prompt already in progress") and the running
  turn goes on. A prompt after the turn ends runs as the next turn in the same process.
- Closing its stdin after the last turn ends it at once (exit 0). `session/load` continues the session in a new
  process: it first replays the session's history as updates, then answers from its context.
- An id Kiro does not list is taken at `session/new` (reported as its current model), so routr checks the id against
  `kiro-cli chat --list-models` first, as for a pane.
- Kiro sends notifications of its own (`_kiro.dev/metadata` with context and credits, `_kiro.dev/commands/available`,
  `_kiro.dev/session/update`, `_kiro.dev/subagent/list_update`);
  routr ignores them. No request reached the client with `--trust-tools=*`.

## Older Cursor CLI headless, outside herdr (measured 2026-10-22, cursor-agent 2026.10.22-27dcf5f)

This is the older Cursor CLI, which routr no longer supports. The routr id was `cursor` then. A headless `routr launch --subscription cursor` used `cursor-agent -p --output-format stream-json` with the pane's
`--yolo`, `--trust` and `--model <id>`, on a private copy of `~/.cursor/cli-config.json` (`CURSOR_CONFIG_DIR`), as a
pane gets.

- It reads its prompt from stdin to the end before it starts: a turn is one process. Events: `system/init` (the
  session id, a UUID), `user`, `assistant` (its text), `tool_call` started and completed (one key per tool, such as
  `shellToolCall`), and `result` (`is_error`; `result` joins every assistant message of the turn, so routr's report
  is the last assistant message). It exits about 0.4 s after `result`.
- `--resume <session>` in a new process continues the session, its context kept. A correction sent mid-turn therefore
  waits in routr's holder and runs as the next turn, in a new process (measured through routr: two corrections sent
  during one turn ran as turns 2 and 3, one commit each; a follow-up once idle resumed the session; Cursor's own
  transcript held each message once).
- Its own helper: Cursor installs as `<versions>/<v>/cursor-agent`, which the `cursor-agent` on PATH links to
  (`~/.local/share/cursor-agent/versions` here). The first turn in a project folder starts `<versions>/<v>/node
  <versions>/<v>/index.js worker-server` (socket in `~/.cursor/projects/<folder-slug>/worker.sock`), not detached, so
  it stays in that turn's process group with its parent gone. It starts `npm exec typescript-language-server --stdio`,
  which starts `node <npx cache>/node_modules/.bin/typescript-language-server --stdio`. Later turns in that folder
  reuse it. It ended about five minutes after its last turn once (p43), and between 3 min 41 s and 2 hours after it
  another time (p41); Cursor documents no idle exit. It outlived its folder's removal. routr recognises exactly
  those command lines, in that install, each started by the one before, and does not count them as the worker
  running; anything else under the worker-server counts (another language server included: not measured).
- Just after cursor-agent closes, its group still held one process in its exit (`(node)`), gone within 100 ms: on
  stop, and before it resumes with a queued message, routr looks at a group again for up to two seconds.
- Not measured: Windows and Linux (only a fake in CI), `--worktree`, a killed holder, a background command, what the
  worker-server does on the SIGTERM of a stop during the turn that started it, whether a first run in a folder Cursor
  has never trusted needs anything beyond `--trust`.

## Choosing a subagent's model and effort (measured 2026-11-02, one short run each; quality not compared)

A parent told to spawn one subagent that replies with one word, read from the subagent's own record, not its parent's
account.

| Harness | Per spawn | Default for every subagent | Left unset | Read from |
|---|---|---|---|---|
| Claude Code 2.1.316 | Agent tool `model: haiku`, `effort: low` ran Haiku at low under a Sonnet medium parent | `CLAUDE_CODE_SUBAGENT_MODEL`, `CLAUDE_CODE_SUBAGENT_EFFORT` (added in 2.1.316 according to Anthropic's changelog; earlier versions not tested) reached a plain spawn and `/code-review`, whose subagent names no model. An explicit `model: haiku`, `effort: low` beat Sonnet/high variables under a Haiku low parent (one further run, 2026-11-02). `CLAUDE_CODE_EFFORT_LEVEL` winning over spawn effort is vendor documentation only, not measured | The parent's model | Subagent transcript: `message.model`, `perTurnEffort` |
| Codex 0.166.0 | `spawn_agent` `model`, `reasoning_effort` ran them | `-c 'agents.default_subagent_model="…"'`, `-c 'agents.default_subagent_reasoning_effort="…"'` (TOML strings, the form routr wrote until 2027-01-01) applied when the spawn named neither. Explicit `model: gpt-6-luna`, `reasoning_effort: low` beat `gpt-6.1-sol`/high fallbacks under a `gpt-6-luna` low parent (one further run, 2026-11-02) | The parent's model and effort | The child rollout's `turn_context`. A spawn with no `fork_turns` forks: its rollout starts with the parent's turns |
| Grok Build 2.0.9 | Not run. Its bundled guide: `spawn_subagent` has a `model` argument whose description lists the models, hidden (a spawn naming one then fails) when model inheritance is turned on and every model in the picker is xAI's | Not run. Its guide: per-type pins in its config (`[subagents.models]`), which routr does not write | Not run. Its guide: the parent's model | not read |
| Older Cursor CLI 2026.10.22-27dcf5f | Task `model: composer-2.5-fast` ran it. The list is short and the id carries the effort: `composer-2.5`, which `cursor-agent models` lists, is not on it, and `composer-2.5[fast=false]` was refused. An agent file's `model: composer-2.5` ran `composer-2.5-fast` | Agent file (per agent) | The parent's id | The subagent's `store.db` |
| Antigravity 1.4.12 | `invoke_subagent` `Model` (`inherit`, `flash_lite`, `flash`, `pro`, with a required `TypeName`): `flash` ran `gemini-3.8-flash-tiered` under `gemini-4-argon-low`, only with no `model` line in that agent's file. With `model: inherit` there it ran the parent's. Only `flash` was run. No effort setting in the tool or its docs | Agent file `model: flash` (per agent), in `.agents/agents/` | The parent's model | Strings in the subagent's conversation database (private format) |
| Kiro 2.36.0 | `subagent` stage `model` is accepted, and the child's record changed (no `modelId` where an unset run says `auto`), but nothing names the model it ran. Credits could not tell them apart. No effort setting in the tool or its docs | Not found: a markdown agent in `.kiro/agents/` was not listed by `kiro-cli agent list` nor offered as a role | `auto` | Session files; not conclusive |

Anthropic's [2.1.316 changelog](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md#21316) says the
subagent effort variable was added in that version. This is the vendor's statement, not a measurement of older
versions; no older version was run for this check.

The two further precedence runs used the exact `start.argv` and `start.env` from `routr launch --dry-run`, with
headless transport flags added, directly in temporary folders outside a repository. Each parent spawned one child
that replied with one word. Claude's child transcript recorded `message.model: claude-haiku-5-5` and
`perTurnEffort: low`; Codex's child rollout recorded `turn_context` model `gpt-6-luna`, effort `low`. Model and effort
were set together on each spawn; precedence when only one is explicit was not measured in these runs. Claude ran
with `--safe-mode` and `--strict-mcp-config`, inherited session variables unset, and no MCP servers in its startup
record. That record still listed plugins, so a plugin-free startup was not established. No test shows that smaller
subagents keep quality; these runs checked settings, not task quality or savings.

### Windows argument and environment checks (2026-11-02)

Windows 11, herdr 0.9.5, PowerShell 5.1.26100.9818 and cmd: source `routr launch` (Bun with `--no-env-file`) in real
panes delivered the following arguments unchanged to a compiled `codex.exe` fixture, with no `.cmd` shim. The parent
model was `gpt-6-luna`, effort `low`; the synthetic fallback model `child model` exercised a space. Both shells
delivered the double quotes as part of each config value:

```json
["-c", "agents.default_subagent_model=\"child model\"", "-c", "agents.default_subagent_reasoning_effort=\"low\""]
```

This proves argument delivery to the fixture, not a real Codex turn on Windows; Codex was not installed or run there.
On macOS, Codex 0.166.0's app-server `config/read` resolved the exact received values to model `child model`, effort
`low`. Hypothetical inputs with the double quotes removed resolved identically for these particular values, using
Codex's raw-string fallback when a value is not TOML. No model request was made for these config reads. Other values
and shells were not tested by this check. The cmd run first exposed a readiness bug: herdr's `user@host C:\path>`
prompt timed out before start. The shared shell recognizer now accepts that shape; the fixture launch then passed.

One real Claude Code 2.1.308 worker, Haiku at low in a PowerShell pane, read its own shell environment and wrote
`CLAUDE_CODE_SUBAGENT_MODEL=haiku` and `CLAUDE_CODE_SUBAGENT_EFFORT=low`. Its transcript confirms version 2.1.308 and
the shell command; this verifies environment delivery only, not whether that older version applies the effort
fallback. No subagent was spawned in that run. Every test worker was finished with `routr cleanup`.

## Lead and pane session identity

Measured 2026-10-25 against each harness's own record (Stage 2 probes):

| Harness | Environment source | Recorded id format and identity |
|---|---|---|
| Claude Code | `CLAUDE_CODE_SESSION_ID` | UUIDv4 from Claude Code's own session record |
| Codex 0.164.0 | `CODEX_THREAD_ID` | UUIDv7, equal to `session_meta.payload.id` in its rollout file: Codex's session id |
| Grok Build | `CURSOR_CONVERSATION_ID` | UUIDv4, equal to its conversation id (Cursor CLI 2026.10.22); on agent host 2.0.9, in a headless turn's shell, equal to the session id given with `-s`, as was `GROK_SESSION_ID` (2026-12-10, one run) |
| Antigravity 1.4.7 | `ANTIGRAVITY_CONVERSATION_ID` | UUIDv4, equal to its conversation id |
| Kiro | none measured | Known explicit `--lead-session` only; ambient `KIRO_SESSION_ID` is not an admitted source |

Each environment source is checked against its harness's format. When none matches, `--lead-session` can supply a
known UUIDv4/UUIDv7 or a strict 16–64 character lowercase hex id; routr never invents one. Herdr's `agent_session`
comes from harness hooks: Claude, Codex and the older Cursor CLI at session start, Antigravity at first invocation, Kiro never.
The value can lag or be null (Codex was null in the probe). A traced pane launch of a worker whose id routr did not
give (Codex, Antigravity, an agent already running that it adopts) waits up to 20 seconds for a
format-checked non-null value of kind `id`, for the `invoke_agent` span of the task the worker took; cleanup reads
none. A pane/terminal match establishes terminal continuity only: shell
respawn can retain that terminal id and restore allocates a new one. It does not prove agent or conversation
continuity.

## A worker's own session id

What routr names as a pane or terminal worker's session, only ever an id it can prove is that worker's. Measured
2026-11-20 on macOS with one terminal worker each (Claude Code 2.1.329, codex-cli 0.169.0, agy 1.5.13), each id
checked against the harness's own files; the Grok Build row is from 2026-12-09 (agent host 2.0.9). See the [Grok Build record](#grok-build-sessions-models-and-usage-2026-12-09-macos).

| Harness | How routr knows it | Checked against |
|---|---|---|
| Claude Code | routr gives it a new UUIDv4 with `--session-id` (pane and terminal) | its transcript `~/.claude/projects/<folder>/<id>.jsonl`, every line's `sessionId` |
| Grok Build | routr gives it a new UUIDv4 with `-s` (pane and terminal). Until 2026-12-09 the runner asked `cursor-agent create-chat`, which the CLI no longer has | the session folder of that name under `~/.grok/agent-host/sessions` (2026-12-09) |
| Codex | the rollout under `<CODEX_HOME>/sessions/YYYY/MM/DD/` whose user message is exactly the worker's first message, started after its runner: `session_meta.payload.id` | the rollout's file name and `session_meta` id |
| Antigravity | the transcript `~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript.jsonl` whose first line, the person's own input, is exactly the worker's first message | the folder name, also the name of its conversation database |
| Kiro | none: its V3 sessions are `sess_<uuid>` in `--list-sessions`, which keeps no first message to match | |

A terminal worker's first message names its prompt file, `prompt-<record id>.md`, so a match on its exact text is that
launch and no other, even in a run folder a later worker of the same name reuses. Codex can copy that message into
another session: a subagent started with its parent's history holds it, and so can a fork. Codex names where such a
session came from in its `session_meta` (`parent_thread_id`, `forked_from_id`), and routr leaves those out. Read
2026-12-19 over the sessions of 275 terminal workers on one machine (codex-cli 0.169.0 to 0.179.0, macOS): 3 workers had
copies, 5 in all, every one a subagent's that named the worker's session as its parent; leaving them out named one
session for each of the 275. No fork was among them: that Codex writes `forked_from_id` for one is read from its source
(0.179.0). So is one gap: a thread resumed through the app-server with the experimental `history` parameter of
`thread/resume` can hold the message and name no source; routr starts none. Any other two matches name neither.
Codex wrote its rollout's user message about 3 seconds after launch ended; a traced launch waits up to 20 seconds.
In a pane the first message is the whole wrapped task, so Codex and Antigravity panes use herdr's
`agent_session` (above).

- Antigravity's prompt history (`history.jsonl`) does not record a first message given with `-i`: it holds only
  prompts typed in.
- A harness can move a running worker to a new session (Claude Code's `/clear`, Codex's `/new`). routr keeps the id
  the worker started with and cannot see the move.

## herdr's worktree folders (read from herdr 0.9.5's source, 2026-10-27)

`herdr worktree create` without `--path` makes the worktree at `<worktree directory>/<repository folder>/<slug>` (herdr's `worktrees.directory`
setting, `~/.herdr/worktrees` by default): the
branch lowercased, each run of characters other than ASCII letters and digits one `-`, `-` trimmed from both ends,
and `worktree` when nothing is left (`feat/X_y` → `feat-x-y`). routr relies on it only to point at a worker's
worktree left detached from its branch, which `cleanup --worktree` keeps and names instead of calling absent; it
never removes a folder on that name alone.

On 2027-01-01, herdr 0.9.5 on Windows 11 refused `herdr worktree create --cwd <a linked worktree>` with
`linked_worktree_source`, for a real Claude Code lead working in a linked worktree and again by hand. Given the
repository's main checkout as `--cwd` and `--base <commit>`, it made the worktree on that commit (one run, with a
build of the change that does so; wait, stop and cleanup of that worker ran from the linked worktree). Not run on
macOS or Linux.

## Claude Code workers in herdr panes on Windows (measured 2026-12-16 and 2026-12-17, Windows 11 ARM64, herdr 0.9.5, Claude Code 2.1.330 and 2.1.351; routr-lab p80)

`routr` run from source (Bun 1.4.3) in a private herdr session, model `haiku` at low effort, in PowerShell 5.1 panes
and, where said, `cmd`:

- Launch with a task, `wait`, a follow-up `send`, the second `wait`, `workers` and `cleanup --worker` worked in a
  PowerShell pane. Launch, `wait`, `workers` and `cleanup --worker` worked in a `cmd` pane (herdr's `default_shell`).
  A launch took 8 to 10 s.
- A worker that asked a question was reported as needing input; `send` refused while it waited; answered with herdr's
  `pane send-keys`, it finished its turn.
- In a folder Claude Code did not trust yet, it stopped at its own folder question. `launch` said so and left the pane;
  `stop` closed it and `cleanup --worker` removed the worker.
- `cleanup --worker` kept a worktree with an uncommitted file, and removed it once that was committed.
- herdr's `worktree remove` did not always finish with Claude Code open in the worktree: it answered with an error, git
  had dropped the worktree and emptied its folder, and the folder itself stayed. With Claude Code 2.1.330 that was 3 of
  3 removals after a turn, 0 of 3 of a worktree it had only been opened in, and 1 of 1 where a task was typed and not
  taken, on a machine busy installing updates. After those updates, with 2.1.351 and nothing else
  in the folder, it was 0 of 2 after a turn and 0 of 1 without. What held the folder was not found. herdr then opened a new shell in the folder, or, in that last failure,
  went on listing the agent as idle for about 4 s, until its process was gone.
- routr now finishes such a removal. In two more runs with 2.1.351 and no turn, a separate process was made to hold the
  folder: held for 5 s, one `cleanup --worker` finished it; held for 25 s, it stopped after 12 s, said git's entry
  was gone and the folder was not, and the next `cleanup --worker` finished it.
- On that busy machine one launch typed the task and Claude Code did not take it: `launch` said `needs_input` after
  2.5 minutes, and that it never sends a task twice.

Not measured: another harness in a pane on Windows, PowerShell 7, `cmd` with a worktree that had run a turn, Windows on
x64, and the count of what a session used (herdr's Claude Code hook was not installed, so no session was named).

## What routr reads from herdr about a pane worker (herdr 0.9.5's source, read 2026-12-02; fields seen live the same day, macOS)

routr follows a pane worker by two values in herdr's own answers, and by herdr's lifecycle state, never by a screen.

- `terminal_id`, in `pane get`, `pane list` and `agent get`: herdr's id for the terminal in a pane, made when the
  terminal is (`term_`, then the time in microseconds and a counter, in hexadecimal). It stays with the terminal while a
  pane's id (`w1:p2`) names a place: another session has the same pane ids. routr takes the terminal as the worker
  and the pane id as where it was. routr also saves the id of the pane a launch was run from,
  as the place a wait with no names covers, so a closed pane's id given to a later pane would hand that pane's lead
  the earlier one's leftover workers. Measured 2026-12-13 on herdr 0.9.5, in one run of a session's server: after
  `w1:p2` was closed, the next two panes were `w1:p3` and `w1:p4`. Across a restart of that server it is not measured.
  The same for a terminal of herdr-core: on hc 0.1.23, addresses went on counting up (`t155` to `t159`) after
  earlier ones were removed, in one run of the core; across a restart of the core it is not measured.
- An agent's name is one agent's at a time. Measured 2026-12-30 on herdr 0.9.5, macOS, in a session of its own:
  with a Claude Code agent idle under a name in one pane, `agent start` under that name in a second pane answered
  `agent_name_taken`, naming the first pane. After `agent rename <pane> --clear` on the first, or after its pane was
  closed, the same start succeeded; the agent whose name was cleared stayed listed with no name and answered
  `agent get` by its pane. So a launch that takes over the name of a worker stopped at a startup question clears the
  name of the agent in that worker's pane first, when `agent get` for the pane names it so (`name`, null once cleared). Found when a Codex lead followed launch's own next step after Claude
  Code's folder question and herdr refused the start.
  For about a second after the folder question was answered, while herdr's state for the agent still said blocked,
  the rename answered `agent_launch_pending` ("agent name cannot change while startup is pending"); a second later,
  with the state idle, it succeeded. On that answer launch asks again half a second apart while six seconds have
  not passed, after another look at the pane each time.
  With that change, in the same session the same day, twice (once launching again at once after the answer, once six
  seconds later): the second launch cleared the name, started Claude Code in a new pane and handed over the task,
  and cleanup removed the worktree and closed its workspace, the first pane with it.
- `state_change_seq`, in `agent get`: herdr keeps one counter for a session, and each time an agent's state changes
  (`idle`, `working`, `blocked`, or none it knows) it adds one and stamps the terminal with the new value. `done` is
  `idle` the person has not looked at yet: looking at a pane changes no state and moves no number. herdr's own
  `agent prompt --wait` compares the same number to tell activity after its prompt from the state before it. A
  terminal with no change yet reads `0`. The counter starts again with herdr's server, and so do terminal ids (seen
  live: the panes herdr restored at its start share one creation time in their ids), so a worker's terminal does not
  outlive the counter it was numbered by: routr counts a turn when the number has grown.
- `agent get` for a pane with no agent answers `agent_not_found`, and for no such pane `pane_not_found`. `agent
  prompt` for an agent at a question answers `agent_blocked` and types nothing; with `--wait`, no activity within
  five seconds of the submission answers `agent_prompt_stalled`, which does not prove the prompt did not arrive.
- A pane's shell has `HERDR_ENV=1` and `HERDR_SOCKET_PATH`, the socket of the herdr session it is in (seen live):
  routr keeps the path with a pane worker's record and treats a command under another path, or none, as another
  session.

Run live 2026-12-02, macOS, herdr 0.9.5, in a herdr session of its own, with Claude Code workers (haiku, low effort)
and small file tasks, five workers in all, each step once unless said:

- A launch into a split wrote the record (the pane's terminal id as `pane list` gives it, `pane_opened`, the session's
  socket path). `wait` returned at the end of the first turn; `send` was delivered and `wait` returned at the end of
  the second; a wait after that reported nothing new. A third turn started with `herdr agent prompt` itself was
  reported by the next `wait` as turn 3. A second launch under the same name was refused with no pane opened. The
  same worker read as `unknown` under another session's socket path, and `cleanup --worker` outside herdr was
  refused. `cleanup --worker` then closed the pane and removed the record.
- A `--worktree` launch in a repository Claude Code had not been told to trust stopped at its folder question
  (twice, in two repositories). `wait` reported `needs_input` with the startup rule; once answered, `no_task`; the
  `--pane` launch that finished it kept `pane_opened` and the worktree in the new record, and `wait` returned at the
  end of its turn. `cleanup --worker` was refused while the worktree held an untracked file, keeping worktree, pane
  and record, then removed the worktree through herdr (the workspace and its pane closed), then the record; the
  worker's commit stayed on its branch. A third worktree launch, in a repository trusted by then, went the same way
  without the question.
- `stop` on a working worker closed its pane; the next `wait` reported it `lost`, and `cleanup --worker` removed the
  record.

The split, the worktree and the stop runs were repeated three times the same day, with three more workers each time,
as review rounds changed how launch takes a name and reads the pane's terminal and how cleanup closes a pane
and removes a worktree, the last time on the code as merged: the same results, the worktree runs again through the
folder question, `needs_input`, `no_task` and the `--pane` launch that finished it.


## Run observations across backends (2026-12-04, macOS)

The code of pull request 213 was run with small Claude Code workers (2.1.336 and, after it updated itself during
the day, 2.1.337; `haiku`, low effort; hc 0.1.23) and small file
tasks, each case once on the code as merged, with a ledger of the check's own (`launch --ledger`). The Herdr app's
own version was not recorded.

| Backend | Method and result |
|---|---|
| Headless | Launch, wait, send, wait, record, cleanup. The ledger had three lines for one run (the launch's, the judgement, the closing line) with two rounds; the follow-up was `queued` and counted. The holder's turn end times were 0.2 s and 0.1 s before the corresponding waits returned. |
| Herdr app tab | Cleanup before giving a verdict flagged the run, `assess` counted it as awaiting judgement, and recording afterwards judged that run. |
| herdr 0.9.5, private session | The same launch-through-cleanup check for a pane worker: three lines, two rounds, turn ends at the moment each wait returned. `routr stop`: a note in the run folder and no ledger line; the cleanup 3 s later wrote the one closing line with `end: "stopped"` at the stop's time. A pane closed with herdr by hand: the next wait reported it lost and wrote no ledger line; cleanup's closing line said `lost` at that wait's time. |

## What a session used, asked of the harness (2026-12-04, macOS)

Claude Code 2.1.337 and codex-cli 0.174.0, one account each, small runs with fixed test sentences. Each harness was
asked what a finished session used through a command of its own, and the answer set against the total its headless
stream gave and against the sum of its session file. Method and numbers are routr-lab's p72.

| | Claude Code | Codex |
|---|---|---|
| The read | `claude -p /usage --resume <session> --fork-session --no-session-persistence --output-format json`, hooks and MCP servers off: the result's `modelUsage` | a new `codex app-server`, `thread/resume` with `excludeTurns`: the `thread/tokenUsage/updated` it sends, between its reply and the reply to a `thread/read` sent after it (12 of 12 tries) |
| Covers | the session by model, subagents and the harness's internal calls included | the thread; a subagent's counts come under its own thread id and are not in its parent's total |
| Time, model calls, session changed | 0.8 s, none (`num_turns` 0), file unchanged | 0.9 to 1.3 s, none, rollout unchanged |
| Finished headless turns | equal to the stream's last `modelUsage` and to the file's sum, a subagent on another model included | equal to the stream's last total and to the file's, for parent and subagent threads |
| A turn routr stopped (SIGTERM while a tool ran) | the read has it; the stream ended with no `result` | the read has it; the stream had sent no count |
| A worker in a Herdr app tab, after cleanup | the read has it, and is above the file's sum (2,980 / 84,840 / 215,478 / 861 against 6 / 84,351 / 131,127 / 812: input, cache write, cache read, output) | equal to the file's |
| A worker in a herdr 0.9.5 pane, asked with the session id its launch gave it (a trial build, private session; routr did not ask a pane worker then; since v0.21.0 cleanup asks a Claude Code one, [below](#a-pane-workers-session-as-herdr-reports-it-2026-12-10-macos-herdr-095-routr-lab-p76)) | the read has it | not tried |
| Asked right after cleanup ended the worker's tab | a count in 5 of 5 | a count in 5 of 5 |
| While the worker's harness still runs | answers with an empty `modelUsage` | refused: "already has an active writer" |
| A session it does not know | answers in words, not a result | the resume is refused |
| `/cost` in place of `/usage` | the same `modelUsage` | |
| The person's own MCP servers and hooks | off by the read's own flags | a plain resume started 15 MCP servers (4 of them failed) for the length of the read; with `--disable apps --disable plugins --disable hooks` and each configured server's `enabled=false`, none started and the count was the same. No hook notification was seen either way; whether a session-start hook runs on a resume was not measured |

What the vendors document (read 2026-12-04):

- Claude Code: `modelUsage` is "per-model totals for every model call made through the query pipeline ... including
  the main loop, subagents, and internal calls such as compaction", cumulative, and restored when a session is
  resumed (since 2.1.277). The result's `usage` is "main agent loop only". Its session files: "The entry format is
  internal to Claude Code and changes between versions, so scripts that parse these files directly can break on any
  release." routr reads none of them for this.
- Codex: `thread/tokenUsage/updated` is named in one line ("usage updates for the active thread"). Its fields are
  defined only in the schema `codex app-server generate-ts` writes for the installed version, where `excludeTurns`
  is also described. That a resume sends the last count again is observed, not documented.

Not measured: Linux, Windows, an extra account's folder, a harness ended by SIGKILL, and Antigravity and Kiro.
Grok Build's read is in the [Grok Build record](#grok-build-sessions-models-and-usage-2026-12-09-macos). Codex's `inputTokens` was never below `cachedInputTokens`, and input plus output was always the total, in the
295 rollouts on that machine.

## Codex subagent threads, and what a resume writes (2026-12-09, macOS)

codex-cli 0.174.0, one account, no model call: sessions already finished on that machine (20 with subagent threads,
42 such threads, 41 of them made by 0.172.0) were read through a new `codex app-server` started as routr's read
starts it. Each count was set against the last total in the thread's rollout, read for this measurement only.
Method and numbers are routr-lab's p73.

| | Result |
|---|---|
| The thread's own count after its resume | equal to the rollout's in 20 of 20 |
| Naming a finished thread's subagent threads | `thread/read` with `includeTurns` gave every one and no other in 20 of 20, as `subAgentActivity` items with an `agentThreadId`; `thread/turns/list` with full items and `thread/items/list` gave the same in the 5 sessions they were tried on. The summary view of `thread/turns/list`, and `thread/list` asked for subagent kinds or for those ids, gave none |
| `thread/resume` on a subagent thread before its parent (a separate probe: three of the threads, three variants a thread, a new app-server a variant) | refused, 9 of 9: "cannot resume an unloaded multi-agent v2 sub-agent through its parent; resume the parent first, or use thread/read to inspect it" |
| After the parent's resume, in the same app-server: a subagent thread that is not a fork | 25 of 27 sent a count equal to the rollout's. 2 were refused with the message above; the parent's items showed them `started` and `completed`, as they showed 19 that answered |
| The same, for a subagent thread that began as a fork of its parent's history | resumed, and sent no count: 15 of 15 |
| `thread/read` on a subagent thread | answered and named its parent; no reply in the schema carries a token count |
| How much they hold | of 113 sessions there whose first messages matched routr's launch prompt or worker line, 14 had subagent threads (31 threads), which held 5% to 31% of the session's tokens, 11% at the median. The 24 that sent a count held 44% of those threads' tokens |

So routr adds no subagent thread to a Codex count: a sum would leave out some of them and look whole.

What a resume wrote, in a copy of one session a case under a throwaway `CODEX_HOME` with its own `config.toml` and
no sign-in, with the exchange routr's read runs (every resume answered with a count equal to the rollout's):

| Thread | Config: full access | none | read-only | workspace-write, ask on request | full access, another model and effort |
|---|---|---|---|---|---|
| Made through the app-server with full access, as a headless worker's is | nothing | nothing | nothing | nothing | nothing |
| A routr worker's, made in a terminal with `--yolo` | nothing | nothing | nothing | nothing | nothing |
| Made by `codex exec` in a sandbox | one line | one line | one line | nothing | one line |

The line is a `thread_settings_applied` record of the permissions the resume applied. The run over the 20
sessions, which resumed each thread and then each of its subagent threads under the machine's own config (full
access), left 15 sessions with full access unchanged; in the 5 sandboxed ones the thread's rollout and each forked
subagent's got the line (15 files). Which of the two resumes wrote a fork's line was not separated.

Not measured: Linux, Windows, a thread whose permissions were changed in its terminal after it started, why a
full-access thread is left alone under a stricter config, and which subagent threads a parent's resume loads.

## Grok Build sessions, models and usage (2026-12-09, macOS)

This section was written as if Cursor's CLI had been renamed Grok Build everywhere. It had not: this one Mac had been
switched ("Grok Build is replacing the Cursor CLI", below in this section). On it, `cursor-agent` had linked since 2026-12-04 to Grok
Build's agent host (`cursor-agent --version`: `grok 2.0.9 (...) [unified]`), with `agent` and `grok` linking to the
same file; one account, signed in through cursor.com. The vendor's guide is installed with the CLI
(`~/.grok/docs/user-guide`, read 2026-12-09). Method and numbers are routr-lab's p74. The sections above dated
before the switch describe the older Cursor CLI. The December records name the command that was used for each measurement.

| | Agent host 2.0.9 |
|---|---|
| `cursor-agent create-chat` | gone: not a subcommand. A terminal worker started by routr v0.20.0 ran its task with no session id (`not_assigned`) |
| `-s <uuid>` | starts a new conversation under that id, with a screen (1 run in a tab, 1 routr terminal worker, 1 routr pane worker) and headless (3 runs): the session's folder had that name. Its guide: "Create a **new** session with this **UUID** (errors if invalid UUID or already in use ...)" |
| `cursor-agent models` | `  - <id>` a line, the default as `  * <id> (default)`; 57 ids, model families. `--model <family>-high` was taken (1 run), and an id it does not know was refused by name, with the ids it takes, effort endings included, in the refusal |
| `cursor-agent status` | still answers, as another name for `whoami` (its `--help` lists only `whoami`): `Logged in as` when signed in; in a home folder with no sign-in, `Not logged in`, exit 0. The routr sign-in check at the time read those words |
| `--yolo`, `--trust`, `--model`, `--resume`, `-p --output-format stream-json`, the prompt on stdin | as before. The stream's `result` now has the turn's `usage` (`inputTokens` not from a cache, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `reasoningTokens` when above 0) |
| Tools in the headless stream (2026-12-18, Grok Build 2.0.9, one run with routr's own arguments, asked to read, search, edit, create and delete a file and run a command) | `tool_call` has one key for the tool beside `startedAtMs`: `readToolCall` and `shellToolCall` have their own; `grep`, `glob`, `search_tool`, `search_replace`, `write` and `Delete` came as `function`, with the tool in its `name`. What an MCP server's tool comes as was not measured. |
| `--model` and the account's default model | unchanged after `--model <another id>` headless and in a tab (1 run each): `models` named the same default and no config file was written |
| A headless turn's processes | a daemon (a `/bin/sh` wrapper and `node`) in a process group of its own, the person's MCP servers under it, each shell command in another group. All gone within 2 s of SIGTERM to the harness's group (1 run) and of SIGKILL (1 run), and at a normal exit. The process ended 0.45 to 0.75 s after its `result` line (3 runs) |
| A routr pane worker (herdr 0.9.5, a private herdr session, `routr launch --subscription cursor` from a pane of it, using the routr id at the time, 1 run) | the UUID in the command `launch` showed (`start.argv`, after `-s`) was the name of a session folder Grok Build made, and `cursor-agent usage` answered for that id; herdr named the agent `cursor` and its state `idle`, `routr wait` saw its turn end, and `cleanup --worker` closed the pane. herdr's `agent_session` for it was empty. OpenTelemetry export was off, so no span's id was compared |
| Status to herdr-core | reported: `hc get` had `reported: true` and `status` `{ app: "grok", state: "done" }` (1 routr terminal worker, 1 plain `hc run`) |

What a session used, asked of `cursor-agent usage <session id>` (its guide: "Print ... persisted token and cost
usage for a session. Use this instead of reading session files"):

| | |
|---|---|
| The answer | JSON: `sessionId`, `updatedAt`, `session`, `turns`. `session.modelUsage` is the total by model id: `inputTokens`, `outputTokens`, `cachedReadTokens`, `cacheCreationTokens`, `reasoningTokens`, `totalTokens`, `modelCalls` |
| Its numbers | `inputTokens` includes cache reads and writes (35,689 where the stream gave 28,009 and 7,680 read; 50,554 where it gave 4 and 50,550 written); `totalTokens` was input plus output, the cache parts within the input and reasoning within the output, in each of the 9 counts of 8 sessions |
| Against the stream | equal for a headless turn on the default model (`bun run smoke:used`, 1 run). A session started with `<family>-high` or `<family>-low` is counted under the family's id |
| Two turns on two models, the second a `--resume` in a new process | the total was the sum, and `modelUsage` had both models |
| One subagent (same model) | its one model call was in the parent session's total (18,674 of 129,294 input), as a turn entry of its own, and the total equalled the stream's. Asked by the subagent's own session id: the same `No usage recorded` line as a stopped turn's, exit 1 |
| A session in a tab | the same count while the tab was open and after it was ended |
| A session whose only turn was stopped while a shell command ran (SIGTERM, and SIGKILL, to the harness's group) | `Error: No usage recorded for session '<id>'.` as the one line of its error output, nothing on its output, exit 1 (2 sessions): the row says `no_count` |
| Through routr | a terminal worker and a headless worker, each cleaned up: the row's count equalled the command's |
| Time, processes, model calls, the session's files | 0.2 s; no other process seen; none; unchanged (4 reads in place on lab-made sessions, 6 on copies) |
| In a home folder of its own (`GROK_HOME`) with no sign-in | answered the same, and wrote its log file and guide there. A session is known only in the home folder it was kept in, and routr asks in cleanup's own environment |
| A session it does not know | `Error: Session '<id>' not found.` on its error output, exit 1 |

Not measured on 2026-12-09: Linux and Windows; the older Cursor CLI; a machine where the CLI is only `grok`; a turn
stopped after an earlier one finished; several subagents, or one on another model; `--effort` (measured the next day, below); a session moved with `/new`; an API-key sign-in;
whether `--trust` is still needed headless; `CURSOR_CONVERSATION_ID` in a lead's environment; what routr's private
copy of `~/.cursor/cli-config.json` (`CURSOR_CONFIG_DIR`) still does. Its usage screen read by routr failed
(`read_failed`) and is not part of this record.

### Grok Build installation, pane launch and sign-in (2026-12-10, macOS)

- The vendor's installer for a fresh install links `grok` and `agent`, and some builds also link `gork`. It
  does not create the `cursor-agent` link found on the Mac whose Cursor CLI was switched to Grok Build on
  2026-12-04. The vendor's bundled guide uses `grok` throughout.
- **Grok Build is replacing the Cursor CLI, and not on every machine yet (the vendor's pages and both installer
  scripts, read 2026-12-11; nothing here was run).** Earlier entries of this page, and routr 0.21.0's notes, read
  the one switched Mac above as every install's state; that was wrong.
  - Grok Build 2.0 (2.0.5, 2026-11-30) joins the Grok CLI's interface and the Cursor CLI's agent; the vendor calls
    both earlier tools "legacy". `grok --version` starting `2.` is the new one.
  - The switch is a command a person runs: `cursor-agent update --channel grok` from the Cursor CLI (and
    `cursor-agent update --channel cursor` to go back), `grok update --channel unified` from the Grok CLI, or
    Grok Build's installer. The vendor's page says that for a team its organization manages, an admin has to unify
    the team's plans first.
  - The Cursor CLI is still published: its installer served version 2026.12.10 that day, as `agent` and
    `cursor-agent`. No date for its end was on the pages read.
  - The Cursor CLI keeps a record of a switch (`grok-switch.json` in its config folder), and Grok Build's installer
    leaves the names `grok` and `agent` to the Cursor CLI while one is recorded.
  - One machine seen (2026-12-11, by its owner's account, not measured by routr): the Cursor CLI updated to its
    latest and no `grok` command appeared; Grok Build was installed separately.
  - So routr, which runs only `grok`, says what to do where it finds `cursor-agent` and no `grok`.
  - Not measured: what switched the Mac above; whether the switch leaves a `grok` command on every machine (that
    Mac had one); where the Cursor CLI installs on Windows, so whether routr finds `cursor-agent` there; whether a
    team account whose plans are not unified can sign in to a separately installed Grok Build; routr on the Cursor
    CLI of that date.
- herdr 0.9.5 lists both `grok` and `cursor` as agent kinds. A pane started with the Grok Build command reported
  `agent: "grok"`. The upgraded Cursor alias reported `agent: "cursor"`. With agent host 2.0.9, running
  `herdr agent start <name> --kind grok --pane <pane> --timeout 30000 -- --yolo --trust --model <id> -s <uuid>`
  returned `agent_started` in 3.8 s, with `agent_status: "idle"` and `interactive_ready: true`. The returned argv
  began with `grok` and included the flags passed to herdr.
- `grok whoami --format json` returned one JSON object and exited 0 on a signed-in home and an empty home. The
  signed-in object held `status`, `isAuthenticated: true`, `hasAccessToken`, `hasRefreshToken` and `userInfo`.
  In the empty home it held `status: "unauthenticated"`, `isAuthenticated: false` and `message: "Not logged in"`.
  API-key sign-in was not measured. The status alias still worked and was omitted from help.
- A new install has no `~/.cursor` folder. The two runs with a different `--model` in the December 9 record
  left `~/.cursor/cli-config.json` unchanged on the upgraded Mac. Grok Build kept its files under `~/.grok`.
- Through the switch to the `grok` command, when routr's id was still `cursor`, one run each: a headless worker
  (launch, wait, cleanup with the session's count), a
  worker in a herdr-core terminal (launch returned `prompted` on its reported status; `routr wait` returned at the end
  of each of two turns, a `routr send` between them; cleanup with the count), and a pane worker in a private herdr
  session (herdr named the agent `grok`; launch, wait, workers, and cleanup closed the pane).
- A direct headless run with `--model composer-2.5`, with no `CURSOR_CONFIG_DIR` set, ran on that model, and `grok
  models` named the same default before and after it.
- Not measured: a pane where the person started Grok Build by the installer's `agent` link (herdr lists no such
  kind); a long task pasted into its input box in a pane; subagents.
- The older CLI's long-lived worker-server was absent. The December 9 record describes the daemon Grok Build started
  and what happened when the harness exited.
- A headless turn's shell command had `GROK_SESSION_ID` and `CURSOR_CONVERSATION_ID`, both equal to the session id
  given with `-s`, and `GROK_AGENT`, `CURSOR_AGENT`, `CURSOR_REQUEST_ID` and `AGENT_TRANSCRIPTS`, beside other
  names starting `GROK_AGENT_HOST_`, `GROK_HOST_SERVER_`, `GROK_PERMISSION_` and `GROK_SANDBOX_` (names only were
  read). A headless run started with `GROK_SESSION_ID`, `CURSOR_CONVERSATION_ID`, `GROK_AGENT` and `CURSOR_AGENT`
  set as a lead's would be, and no `-s`, named a session of its own, not that id (one run). routr removes the
  Cursor names from what it starts and leaves the `GROK_` ones.
- `--effort` is in the CLI's help. Given a level a model does not take, it refused before any model call (exit 1)
  and named the levels: none for `composer-2.5`; low, medium, high, xhigh and max for `claude-haiku-5-5`; low,
  medium, high and xhigh for `grok-4.7`; none, minimal, low, medium, high, xhigh and max for `grok-4.7-high`. `grok
  models` takes no `--json`, and no command lists a model's levels. When this was measured routr passed no
  effort; how it passes one now is the record that follows.

### Grok Build's effort: its flag and its settings overlay (2026-12-10, macOS, agent host 2.0.9)

routr gives a Grok Build worker its effort in `GROK_CONFIG`, the JSON overlay its guide describes for a harness
("inject settings without writing a `config.toml`"), as `{"models":{"default_reasoning_effort":"<level>"}}`, and
never by its `--effort` flag, on these measurements. Each line is one run unless it says otherwise. A session's
effort was read from the `grok-session-effort` file of the session folder Grok Build made for a lab session, or from
the status line of its screen. Runs that could write Grok Build's settings were made in a throwaway `GROK_HOME`
holding a copy of the sign-in, after the first one below was seen in the real one.

The flag, `--effort <level>`:

| What was run | What happened |
|---|---|
| with a screen, `--model grok-4.7 --effort low` (2 runs), and `--effort low` alone | at its start it wrote `config.toml` in its home: `[models]`, `default = "grok-4.7"`, `default_reasoning_effort = "low"`. No file was there before |
| with a screen, `--model claude-haiku-5-5 --effort low` | the same file, with `default = "claude-haiku-5-5"`: the session's model is saved with the level |
| with a screen, `--model grok-4.7` alone, and `--model grok-4.7-high` alone | no file written; both ran at high |
| with a screen and no flags, after the file was written | started on the saved model at the saved level |
| with a screen, a level the model does not take (`claude-haiku-5-5`, `minimal`) | the refusal's sentence on the screen, then the task ran at the saved default level (`low` with the file above, `high` with none); the file was not changed |
| headless, `--model grok-4.7 --effort low` | the turn ran at `low`; no file written |
| headless, `--model grok-4.7-high`, no flag | the session's model was `grok-4.7` and its effort `high`: the ending is the effort |
| headless, `--model grok-4.7-high --effort low` | `low`: the flag replaced the ending |
| headless, `--model grok-4.7`, no flag, after a run with `--effort low` (2 runs) | `high` both times |
| headless, a level the model does not take (`claude-haiku-5-5` with `minimal`; `grok-4.7` with a made-up word) | exit 1 in under 3 s, no turn, and the levels the model takes named in the refusal |
| headless, `--model composer-2.5 --effort high` (a model with no levels) | the turn ran, with "Composer 2.5 has no effort levels; ignoring" printed before it |

The overlay, with no `--effort`:

| What was run | What happened |
|---|---|
| with a screen, `GROK_CONFIG_PATH` naming a file with the level `low`, `--model grok-4.7`; the same with `--model claude-haiku-5-5` and one turn | ran at `low`; no `config.toml` written |
| with a screen, the overlay level `minimal`, `--model claude-haiku-5-5` | ran at `high`, the model's own; nothing on the status line said the level was passed over |
| headless, the overlay file with `low`, `--model grok-4.7`, then a second turn with `--resume` | both turns at `low`; one session; no file written |
| headless, the overlay file with `minimal`, `--model claude-haiku-5-5` | exit 0, ran at `high` |
| headless, `GROK_CONFIG` inline with `low`, `--model grok-4.7-high` | exit 0, ran at `high`: the id's ending won over the overlay |
| headless, `GROK_CONFIG` inline with `low`, `--model composer-2.5` | exit 0; no effort recorded for the session |

Through routr, `routr launch --subscription grok --model grok-4.7 --effort low`, in Grok Build's real home:

| Where | What happened |
|---|---|
| headless, two turns (a `routr send` between them) | both turns finished; the session's effort was `low`; the start's arguments held no effort; no `config.toml` afterwards |
| a Herdr tab | the status line read "Grok 4.7 (low)"; the session's effort was `low`; no `config.toml` afterwards |
| a herdr 0.9.5 pane, the effort on the pane's split | the worker did its task; the session's effort was `low`; no `config.toml` afterwards |

routr reads a Grok Build id that ends in `-minimal`, `-low`, `-medium`, `-high`, `-xhigh` or `-max` (one more part
may follow) as the model at that effort. None of the 57 ids `grok models` listed on 2026-12-10 ended in one of those
words as part of its own name; a family named that way would be misread.

Not measured: any model beyond the four named here; a per-model level id other than the canonical words its guide
lists (`none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`); Windows and Linux; a managed or `requirements.toml`
setting above the overlay, which its guide says wins; the session's `reasoning_effort` option its guide describes for
the Agent Client Protocol, which could list a model's levels.

## What an Antigravity conversation used, from its own stream (2026-12-10, macOS, agy 1.5.28)

routr-lab p75. Antigravity has no command that says what a conversation used: `agy usage` is the account's quota, and
`agy conversations` lists, cleans and compacts saved conversations (their help, read; only `--help` was run). Its
headless stream does say it. Runs were in a scratch folder, on `gemini-4-neon-medium`, one run each.

- Each `step_update` of type `agent_response` in state `DONE` has `usage`, one model call's: `input_tokens`,
  `output_tokens`, `thinking_tokens`, `cache_read_tokens`, `total_tokens`. Each `result` has `num_turns` and `usage`
  with the same five.

| Run | Model calls (input / output / cache read) | `result.usage` (turns: input / output / thinking / cache read / total) |
|---|---|---|
| 1: one turn, a one-word reply | 14317 / 26 / 0 | 1: 14317 / 26 / 24 / 0 / 14343 |
| 2: a second turn in a new process, `--conversation <id of 1>` | 2442 / 26 / 12115 | 2: 16759 / 52 / 48 / 12115 / 16811 |
| 3: one process, turn 1 with a file tool call | 14347 / 272 / 0, then 2507 / 10 / 12135 | 1: 16854 / 282 / 214 / 12135 / 17136 |
| 3: the same process, turn 2 | 2141 / 27 / 12593 | 2: 18995 / 309 / 239 / 24728 / 19304 |
| 4: one turn that ran one subagent (`invoke_subagent`, `Model` `flash`) | 14356 / 673 / 0, 3122 / 568 / 12131, 2744 / 19 / 13204 | 1: 20222 / 1260 / 1210 / 25335 / 21482 |
| 5: one turn cut by `--print-timeout 3s` (exit 3) | none | 1: `status` `ERROR`, `finished_reason` `print_timeout`, every count 0 |

- `result.usage` is the conversation's running total, not the turn's: run 2's is run 1's plus its own call, though a
  new process ran it, and run 3's second is its first plus the new call. Within a turn the calls add up to what the
  total grew by.
- `total_tokens` is `input_tokens` plus `output_tokens`. `thinking_tokens` is inside `output_tokens` (24 of 26), and
  `cache_read_tokens` is beside `input_tokens`, not inside it (run 2: 2442 input, 12115 read from a cache). routr
  keeps input as the two added, as it names the kinds for every harness.
- No model is named on `usage`.
- A subagent is a conversation of its own (its step, of type `subagent`, names its `conversation_id`), and its use is
  not in its parent's total: run 4's `result.usage` is its parent's three calls added. The subagent's own was not read.
- A `result` whose `status` is not `SUCCESS` held zeros, not the conversation's total (run 5).
- Through routr, one headless worker: launch, a `send` that resumed the conversation in a new process, cleanup. The
  row's `observed.used` held one count, `covers: "thread"`, the second turn's total, and cleanup started no process
  for it. routr gives a count only when every turn of the worker finished with a usage in one conversation, since
  what a total holds after a turn that did not finish is not measured. `bun run smoke:used` checks the running total on the installed version: two turns of one conversation, each
  total the one before it plus that turn's calls (1 run).

Not measured: a turn that fails for another reason than the print time limit, and whether its use is in the next
turn's total; a process killed mid-turn (routr's stop), which leaves no `result`; a conversation compacted between
turns; whether calls Antigravity makes for itself are in the total; agy versions between 1.4.5 and 1.5.28 (routr
reads a `result` without `usage` as no count); a worker in a pane or a tab, where routr reads no stream; Windows and
Linux.

## A pane worker's session, as herdr reports it (2026-12-10, macOS, herdr 0.9.5; routr-lab p76)

What `cleanup --worker` relies on to ask a pane worker's harness what its session used. One small worker each, in a
private herdr session, launched by routr into a pane it split; one run each unless said.

| | Claude Code (haiku) | Claude Code, `/clear` typed into the pane after its first turn | Grok Build |
|---|---|---|---|
| `pane get`'s `agent_session` for the worker's pane | the id routr gave (`--session-id`), after its first turn (6 runs) and before any turn (2) | another id after `/clear`, and still that one after a turn sent then (2 runs) | none (2 runs) |
| Asked what the id routr gave used, harness still running | no count (6 runs) | a count: the first conversation's, without the turn after `/clear` (2 runs) | a count, as of then (2 runs) |
| Asked the same once `cleanup --worker` had closed the pane | the count, 0.6 s after cleanup began and the same at 3, 6 and 11 s | the first conversation's count | the count |

- The id routr gives a pane's harness is not proof by itself: after a `/clear` it names a finished conversation
  that answers with a count, while the worker goes on under another session.
- herdr's report follows the pane's conversation, so the id routr gave, named by herdr at cleanup's last look, is
  that proof. Grok Build gives herdr nothing to report.
- Through routr with that rule: a Claude Code worker's row held its count (a plain launch; a `--worktree` launch,
  whose pane went with the worktree; a launch that stopped at Claude Code's folder question and was finished by a
  second launch into its pane, which kept the first one's id). A worker whose conversation was cleared, and a Grok
  Build worker, had `no_session`. So had a worker whose agent a second launch gave another run, under its own name
  or another's (one run each): herdr went on naming the id routr gave, which is why routr drops that id from its
  records at such a launch.

Not measured: a `/resume` or a fork in the pane; a worker's session resumed by hand in a second pane while the
first still runs (whether both then write one session, and what herdr names for each); a pane moved to another workspace, or herdr restarted, between
cleanup's look and its close; a harness the person quit and started again in the pane's shell;
how long herdr's report can lag a change; a pane whose shell names another config folder than cleanup's (the
harness is asked in cleanup's own, or the worker's account's); Codex and Antigravity panes; Windows and Linux.

### Claude Code child marker in a direct hook

On 2026-12-25, Claude Code 2.1.358 on macOS started a direct interactive session in a parentless herdr-core
terminal in a disposable linked worktree. With invocation-only command hooks and an MCP server, a diagnostic
build recorded whether `CLAUDE_CODE_CHILD_SESSION` was nonempty in each process. It was set on the startup hook
and absent from the server. There was no prompt. The marker alone cannot distinguish a native subagent event
from a direct hook event. This observation covers one launch and one harness version.

### Where Claude Code runs a session's hooks

On 2026-12-30, Claude Code 2.1.358 on macOS, a print-mode session in a scratch repository with a logging hook
on four events: after the session's shell ran `cd sub`, the next `PreToolUse` hooks and the `SessionEnd` hook
ran with `sub` as their own folder, and each event's `cwd` named `sub` too. Before the `cd`, both were the
folder the session started in. One run. Not measured: Codex, an interactive session, a folder outside the
project.

## Lead commands

On 2026-12-30, one interactive session of each harness on macOS joined a command prototype
(`f873e21`) from its shell alone. Codex ran without its daemon. One resumed Claude Code session
also participated. The session names the prototype checked were as follows. Where two are listed,
a successful join proves at least one was present and the values agreed if both were present.

| Harness | Shell names for team commands |
|---|---|
| Claude Code | `CLAUDE_CODE_SESSION_ID` |
| Codex | `CODEX_THREAD_ID`, `CODEX_SESSION_ID` |
| Grok Build | `CURSOR_CONVERSATION_ID`, `GROK_SESSION_ID` |
| Antigravity | `ANTIGRAVITY_CONVERSATION_ID` |
| Kiro | `KIRO_SESSION_ID` |

In one trial an Antigravity CLI 1.6.6 lead launched a Codex 0.180.0 worker in a Herdr app tab, saw
its question in `routr wait` and answered by command while the worker waited. The prototype also
exchanged questions and answers between leads. These trials establish neither noninteractive
session behavior nor Windows or Linux behavior. The trace ID rules above are separate.
The hook and MCP observations below describe the versions tested before command-based participation.

### Mail at the end of a turn

Checked 2026-12-31 on macOS arm64, signed out in a throwaway home with `CLAUDE_CONFIG_DIR` and
`CODEX_HOME` unset. Each fixture had two separate `Stop` groups, a routr-shaped command and a neighbor.

- Claude Code 2.1.358: `claude plugin validate --json` listed both command handlers in a fixture
  plugin's `hooks/hooks.json`, including the separate `team`, `claude-hook` arguments. With the event
  renamed to an unknown event it listed neither and warned. This checked the validator only.
- Codex CLI 0.180.0: the app server's `hooks/list` for the home directory listed both user
  `hooks.json` commands as `eventName: stop`, enabled and untrusted.
- A literal byte search found `stop_hook_active` and `last_assistant_message` in both executables.
  Codex also contained a diagnostic requiring a nonempty reason for a block.

The [Claude Code reference](https://code.claude.com/docs/en/hooks#stop) and
[Codex reference](https://developers.openai.com/codex/hooks/#stop) consulted that day describe
`Stop` with the common session and directory fields, a boolean `stop_hook_active` for a continuation
and the last assistant message. Codex also gives a turn ID. Both accept exit 0 with a JSON
`decision` of `block` and a `reason` for the model. Claude runs matching hooks in parallel and
deduplicates identical settings handlers. Codex runs matching hooks from multiple files and a
`continue: false` from any one overrides a continuation. The reason acts as a new prompt in Codex.

Both references describe `stop_hook_active: true` as evidence of a previous continuation. Claude
Code documents repeated blocks, with a default limit of eight consecutive continuations that resets
on a tool call. Codex documents no restriction on a new block when the flag is true.

On 2026-12-31 the lead ran one signed-in session each on Linux with Claude Code 2.1.346 and
Codex CLI 0.177.4. In each run doctor reported `outdated` with four groups and `current` after wiring
added the fifth. With new mail at turn end, Claude Code showed “Stop hook reported a problem” and
Codex showed “Blocked by hook”. Each continued once with only the fixed inbox sentence and no
message text. A second turn end with only that mail passed. After uninstall the settings files
matched their original bytes.

On 2026-12-31 on macOS arm64 the lead ran signed-in Claude Code 2.1.358 sessions in a Herdr app
tab, with the five hooks given to those sessions alone and a scratch routr home. For mail during a
session's first working turn the sender got `next`, and the session was reminded at that turn's end.
For mail during a later working turn the sender got `turn_end`, nothing was typed, and the session
continued once and read both messages. For mail sent seconds after a continued turn ended unread the
sender got `notice`, and the typed line started a turn. One run each.

The runs did not establish repeated blocks for later mail in the same turn, the full event payload
or interactions with other hooks. No signed-in Codex turn-end run on macOS and no run on Windows
was measured here.

### Queuing a reminder for a Codex lead

On 2026-12-31 with Codex CLI 0.180.0 on macOS, by hand in a signed-in home and with a stand-in
model in a throwaway home, one run per case. Linux and Windows were not tested.
`codex queue --thread <session id> --message <text>` used the session's `CODEX_HOME`, unset for
the default home. It started no background server itself. It returned in about 0.03 seconds with
exit 0 and `Queued message <id> for thread <id>.` for a known session.

| Session | What happened |
|---|---|
| Idle at the prompt after a normal turn | The message ran as a turn at once. |
| Working | It ran as the next turn when the current one ended. |
| A draft in the input box | The draft stayed intact. |
| Last turn interrupted with Esc | The line waited until the next turn ended normally. |
| Terminal closed within about 60 seconds | Codex still had the thread loaded and ran the turn without a terminal. |
| Terminal closed longer | The line waited in the queue. A later resume was not tested. |
| Unknown session UUID | Nonzero exit with `failed to queue session message: … no rollout found for thread id …`. |

The exit status could not tell whether the lead took a turn. Codex offered no command to check
for an attached terminal or remove a waiting line.

On 2026-12-31 with Codex CLI 0.180.0 on macOS, one real session in a throwaway home with a
stand-in model and a logging hook trusted there showed each of the following once. A queued
line fired `UserPromptSubmit` with the queued text as its prompt, then `Stop`. The local tool
server's environment lacked `CODEX_HOME` while the hook's environment carried it.

The same day, a build of this route ran once against a real session in a throwaway home outside
Herdr (a detached `tmux` terminal, the stand-in model, routr's four hooks registered and trusted
there). The session's own hooks recorded its id and home. A note from another lead answered
`queued` and the session took a turn with the reminder. A send right after answered `next`, and
one after the quiet period `queued` again with a second turn. Killing the terminal fired no
`SessionEnd` hook within a minute: the lead's record stayed open. Not run: a signed-in Codex,
closing with Codex's own quit, Linux, Windows.

On 2026-12-31 with a signed-in Codex CLI 0.177.4 on Ubuntu 24.04 ARM64, in a virtual machine with 4 cores,
`codex queue --thread <a closed session> --message <text>` was timed until it returned, five runs each, exit 0
every time. Idle, it took 0.23 to 0.44 seconds. With eight busy loops on the four cores it took 0.72, 0.99, 0.91,
0.72 and 1.05 seconds. Codex had taken the line in each, so a limit of one second could report a failure for
a reminder that was queued: routr allows three. `codex login status` was not timed under load.

### Waking an idle lead

On 2026-12-30 on macOS, leads in the command prototype ran a loop checking `routr inbox` as a
background command. Another lead sent a question. The trial checked whether the session took a
turn when the loop ended and whether it answered. These were short trials with a stand-in for
`routr wait --mail`. Long idle periods and the shipped listener were not tested.

| Harness | Observation |
|---|---|
| Claude Code 2.1.358 | The idle resumed session took a turn and answered. |
| Antigravity CLI 1.6.6 | The idle lead took a turn and answered twice. |
| Kiro 3.14.0 | When its background job ended, the idle lead took a turn, read the question and replied. |
| Codex 0.180.0 | In one run with `--no-daemon`, the background terminal ended without a new turn. A line typed with `hc send` in the same idle Herdr app tab started a turn. The lead read and answered the question. |
| Grok Build 2.0.25 | The watcher ended, but stop hooks held the original turn open. A typed notice queued. Neither route was determined for an idle session. |

On 2026-12-31 with Claude Code 2.1.346 on Linux, one run: a session ran `routr wait --mail` as a background command,
as `claude`, then `bash -c …`, then `routr wait --mail`. After `kill -9` of `claude` the shell stayed alive with
process 1 as its parent, and the listener stayed alive under that shell, its own parent unchanged. A minute later
the roster still said `listening` and the dead lead's last-seen time kept advancing. A listener now ends once
it sees that a process above its launcher has gone. On macOS the same day, with two nested shells standing in for the harness, a build from before the
change kept its listener for 35 seconds after the outer shell was killed, and a build with it ended within three.
What other harnesses leave behind when killed, and whether the process that starts a background command
stays while it runs on Antigravity and Kiro, was not measured.

Typing into other idle lead terminals was not measured. routr types no notice for a Kiro lead: the
2026-11-04 record above (kiro-cli 3.0.0, herdr 0.9.5) has herdr reading a V3 question as idle and ready, and
core takes status only from Kiro, which reported nothing at that question. The `hc` 0.1.23 schema inspected offline
that day gives the terminal creation time, foreground process group leader and program status, with
no conversation ID. Its `send --if idle` checks the exact status. On 2026-12-30, in a Herdr app tab (hc
0.1.23, one run each), `hc get` showed Codex 0.180.0 as `idle` once a turn had ended and Claude Code 2.1.358
as `done`; `hc send --help` lists only `idle` and `working` for `--if`. See the pane session observations above.

On 2026-12-30, offline `hc send --help` and the `terminal.send` entry of `hc schema` (0.1.23)
described pasting and pressing Enter after about three seconds of quiet. For a draft the app waits
for the person to send or clear it, up to 60 seconds since the last key. That limit means a draft
left longer can go with the notice. Neither source says whether a send survives client exit. Measured the
same day (hc 0.1.23, a scratch terminal running `cat`, one run of three sends): a send started within a
second of a key press was held about one second; with its client killed 0.12 s in, the text was still typed
in two of the three and lost in one. So ending the client does not take a held send back.
The offline `herdr agent prompt --help` (0.9.5) says `agent_blocked` refuses before input and gives
no draft rule. Draft handling was not tested live.

On 2026-12-31, on macOS (herdr 0.9.5, hc 0.1.23, one run each, builds of pull request 382's branch),
the turn-end watcher was run with real leads that had no turn-end hook. In a Herdr app tab, mail sent while the lead worked was followed by one
typed line when its turn ended, and the lead then read the mail, for Claude Code 2.1.358, Codex 0.180.0
and Antigravity 1.6.7. A Claude Code lead that asked the person a multiple-choice question mid-turn
(`hc get` reported `blocked`) was told after the answer, when the turn ended. Mail that arrived for
that Claude Code lead about 30 seconds after a typed notice was typed about when the quiet period ended. In a pane of a private
herdr session, a Claude Code lead was told at turn end through `herdr agent prompt`. Grok Build 2.0.31
in an app tab never reported idle in its run: a stop hook of another tool, which Grok Build loads from
Claude Code's plugin settings, held the turn open for over 14 minutes with the terminal reporting
working, and the watcher typed nothing; it ended within five seconds of the tab closing.

Seen in the same pane session, in a pane about 44 columns wide: herdr reported Claude Code 2.1.358's
multiple-choice question to the person as `idle`, and a notice sent at that moment was typed into the
question and answered it. At that width the question's footer read only `enter to select · esc to cancel`.
`herdr agent explain` on that screen: its claude rules 2026.10.11.1 matched no rule and fell back to idle.
In the wider app tab that day the same kind of question ended with
`↑/↓ to navigate · enter to select · esc to cancel`. A copy of the pane's screen with that footer put in
was read as `blocked` by the rule `live_blocked_form` in `herdr agent explain`. A wider herdr pane was not run. In
the app tab, text put in a Claude Code lead's input box with `hc keys` was not held: the notice was appended to
it and both were submitted. A person's own typing, the case the app's help describes, was not tested.

## Local team registration in Claude Code

The [Claude Code changelog](https://code.claude.com/docs/en/changelog) records the addition of
separate `args` for command hooks in 2.1.139. Routr requires at least that version for new registrations.

On macOS arm64 with Claude Code 2.1.358 on 2026-12-25, two trials in disposable homes used
`claude mcp add --scope user --transport stdio routr -- <binary> team claude-mcp`.
The entry under `mcpServers.routr` in `~/.claude.json` had type `stdio`, the absolute command,
a two-item `args` array and an empty `env` object. A path with spaces worked. Duplicate add failed.
An unrelated entry survived addition and `claude mcp remove --scope user routr`.

On Ubuntu 24.04 arm64 on 2027-01-01, `routr update` on an installed routr 0.23.0 took it to 1.0.0 in a home in
use since before local teams, with Claude Code 2.1.346 and Codex 0.177.4 signed in and the person's own hooks in
`~/.claude/settings.json` and `~/.codex/hooks.json`. The update registered both harnesses: five hook groups and
the `routr` entry for Claude Code, four groups in `hooks.json` and the entry in `config.toml` for Codex. `routr
doctor` then had no line for Claude Code and asked for the review of Codex's hooks. Compared with copies taken
before the update, nothing else in those files or in `~/.claude.json` had changed. This is the first run of a
published release's registration with the harnesses' own CLIs off macOS.

On a physical Windows 11 x64 machine on 2027-01-01, the install script put the published 1.0.0 over an installed
routr 0.1.2, in a home in long use with Claude Code 2.1.358 and Codex 0.177.4 signed in, hooks of the person's
own for 22 events in `~/.claude/settings.json` and for 6 in `~/.codex/hooks.json`, and routr settings that list
neither harness. The install registered both: five hook groups and the `routr` entry for Claude Code, four groups
in `hooks.json` and the entry in `config.toml` for Codex. `routr doctor` had no line for Claude Code and asked for
the review of Codex's hooks. Compared with copies taken before, nothing else in those files had changed, and in
`~/.claude.json` only two values Claude Code keeps for itself. One `claude -p` prompt then ran with the hooks in
place and answered. Not run: Codex with its hooks reviewed.

On both machines the same day, a build of `main` at `8984602c` was put in place of the installed 1.0.0 and
`routr skill install` run with `ROUTR_NO_UPDATE=1`: Claude Code `wired`, Codex waiting for the hook review, and
both harnesses' settings and routr's two receipts byte for byte as before.

The published 1.0.0 and 1.0.1 could not update themselves: on that Ubuntu machine on 2027-01-01, `routr update`
on 1.0.0 answered "this routr is a development build, which no release replaces" with 1.0.1 published, and the
published 1.0.1 binary answered the same in a temporary home on macOS. Both releases were withdrawn that day.
The same day, in a temporary home and folder on that Ubuntu machine, two Linux arm64 builds stamped 0.26.0 as
the release workflow stamps one: the build of `main` at `db494d3e` gave that answer and stayed, and the build
with the fix reported automatic updates on and was replaced by the published 0.26.1 through its own daily job
(the file's checksum equal to the release's). A build of `main` at `adb595ff` stamped 1.0.2, put in place of the
installed 1.0.0 there, left both harnesses' settings and the two receipts byte for byte as before, and its
`routr update --check` answered that it was up to date.

In a separate temporary invocation in a parentless herdr-core terminal, command hooks with an
absolute executable and separate arguments registered and retired one session. Two neighboring
hooks each ran at start and at end. The client requested its tools before a prompt. This check
did not exercise tool calls, a persistent installation, Windows or Linux.

On 2026-12-25 with herdr-core 0.1.23 and Claude Code 2.1.358 on macOS, a startup check in a
live parentless terminal could see null status or no foreground process yet. With bounded rechecks,
two fresh interactive sessions using temporary settings joined on the first start. When asked to use
routr, one sent a question and the other replied. The first reply attempt was refused for an unknown
reason. A later attempt succeeded. A question without a named channel went through another installed
service. These checks did not establish how often either outcome occurs.

### Claude Code leads in any terminal

On 2026-12-27 a local build ran with hooks and the server given to each invocation, a temporary routr
state folder and no herdr or herdr-core variable in the environment: macOS arm64 with Claude Code 2.1.358
in tmux 3.8a, Ubuntu 24.04 arm64 with 2.1.346 in tmux 3.6, and Windows 11 arm64 with 2.1.351 and the x64
build in an ssh console. On each, an interactive session joined, which that build allows only when its
startup hook and its server have the same parent process and session ID and both see
`CLAUDE_CODE_ENTRYPOINT` as `cli`. Two leads in a checkout and a linked
worktree joined, asked and answered each other, and a lead in a separate clone saw neither. After `/clear`
one lead kept its address, started a headless worker through the team tool that build had and answered its question. A `claude -p` run with the
same hooks and server joined nothing and listed no team tool. On macOS a startup hook of a `claude -p` run
saw the entrypoint as `sdk-cli`; the value was not read on Linux or Windows. It is the only difference
routr can see between the two kinds of run. A session started with the worker marker joined nothing. After quit and `--continue` the old
address was ended and the session had no tool. Two leads in one folder that cleared at the same moment each
kept their own address. Each case ran once per system. The entrypoint value is not in Claude Code's
documentation. Not exercised: a persistent registration on Linux and Windows, native child processes,
and a terminal lost without a session end.

On 2026-12-28 on macOS arm64, a local build that asks herdr-core nothing about a lead ran with Claude Code
2.1.358 in a private herdr-core 0.1.23 server, with hooks and the server given to each invocation and a
temporary routr state folder. A lead in a terminal with no parent joined. A lead in a terminal that another
terminal had opened joined in a linked worktree, which earlier builds refused there; the two asked and
answered each other, and the second kept its address across `/clear`. A lead inside tmux in a third terminal
joined with both herdr-core variables in its environment and tmux as the terminal's foreground program,
which earlier builds also refused. A `claude -p` run in a herdr-core terminal listed no team tool and joined
nothing, and an interactive session started there with the worker marker joined nothing. All three leads
were retired when they exited. Each case ran once, with named tool calls. No worker was launched by routr
into a herdr-core terminal for this check: the marked session stood in for one.

### Persistent registration and session changes

On 2026-12-27 a local build of `aad6ae49` registered teams on the default profiles with `routr team enable`
and `routr team enable codex`. On macOS with Claude Code 2.1.358 and herdr-core 0.1.23, two parentless
terminals in a checkout and linked worktree joined. The leads read the roster, exchanged a question
and read its answer. The uninstall dry run refused while registered. Disabling restored the original
Claude settings file byte for byte and removed the server entry.

A diagnostic hook alongside routr recorded these transitions on that build.

- `/clear` sent SessionEnd with reason `clear`, then SessionStart with source `clear` about 0.26 seconds later.
  The second hook had a new session ID, matching its environment. The Claude process and MCP server
  survived, but the server environment retained the old ID. The lead disappeared from the other roster
  and had no roster tool to call.
- `/exit` sent SessionEnd with reason `prompt_input_exit`. The server exited. Running `claude --continue`
  in a new terminal in the same worktree sent SessionStart with source `resume` and the old session ID.
  The Claude process and terminal had changed. The resumed lead had no team tools.

Neither case had a team worker. These observations describe the tested build before changes to
session handling.

On Windows 11 with Claude Code 2.1.351 and a binary path containing a space, the server connected,
SessionStart and SessionEnd exited 0 and disable restored the original settings file byte for byte.
On Ubuntu with Claude Code 2.1.346 and Codex 0.177.4, this build refused the existing group-writable
paths. After temporarily removing group write access, both harnesses registered, hooks exited 0
and disable succeeded. Claude left an empty `mcpServers` key. These Windows and Ubuntu trials
used the same build and date. Neither machine had herdr-core to verify a lead joining.

On 2026-12-27 a local build of `aef66a38` registered both harnesses on that Ubuntu host without
changing permissions first. The user-owned harness folders and `~/.local` were mode 775, and the
Claude settings and Codex hooks files stayed at 664. The Codex app-server changed `config.toml`
from 664 to 600. Disabling left it at 600 with an empty `[hooks]` table. Claude settings matched
their original bytes. The team folder was 700 and its files were 600. Claude start and end hooks
succeeded. Codex ran its start and prompt hooks with hook trust bypassed for the test. World-writable
paths were still refused. On the Windows host the same build again registered and removed Claude
successfully and reported Codex missing from PATH.

### Wiring by install and update, and removal

On 2026-12-31 a local build of the wiring step ran on Ubuntu 24.04 arm64 with Claude Code 2.1.346 and Codex
CLI 0.177.4, both signed in, in the account's own home. One run per case, none on macOS or Windows with real
harnesses.

- Over a registration made by the build before it (`routr team enable` for both harnesses), `routr skill
  install`, a second run and `routr setup --yes` left Claude Code's settings file, Codex's `config.toml` and
  `hooks.json`, and routr's receipts identical in bytes, inode and modification time.
- In a home with routr 0.23.0 and no registration, the new binary's `routr skill install` (what a released
  updater runs after its swap) added the hooks and the server for both harnesses; `claude mcp list` showed the
  server connected, a `claude -p` prompt answered with the hooks in place, and a second run changed nothing.
- `routr uninstall` after that left all three files byte for byte as they were before the registration.
- Uninstall of entries the earlier build had written removed them and left the same JSON value in Claude Code's
  settings file and in `hooks.json`, with whitespace before four closing brackets gone. Only unreleased builds
  wrote entries that way.
- Signed out, in a throwaway home on macOS: Claude Code 2.1.358 added and removed a user MCP server with `claude
  mcp add` and `claude mcp remove`, and wrote the entry as `type`, `command`, `args` and an empty `env`. Codex
  0.180.0's app server answered `config/read`. A signed-out Codex write was not tried.

On 2027-01-01 the published 0.26.1 was watched updating itself to a build of `main` at `cb669e48` served from a local
copy of a release's download (`ROUTR_DOWNLOAD_BASE`), in the account's own home. One run each.

- Ubuntu 24.04 arm64, Claude Code 2.1.346 and Codex CLI 0.177.4 signed in, 0.26.1 installed with its own
  script, one Claude Code and one Codex session open: `routr usage` replaced the program within four
  seconds. With no other command, Claude Code's settings had routr's five hooks and its MCP entry read as
  connected, and Codex's `config.toml` had four hooks and the entry. Both open sessions took
  their next prompt and ran `routr team`. A new Claude Code session joined the team before its first prompt.
  A new Codex session asked for a review of the new hooks, ran without them when that was declined, and answered.
- Windows 11, Claude Code signed in, no session open: `routr usage` replaced the running program within
  four seconds, Claude Code's settings had the five hooks and the entry read as connected, and a new
  `claude -p` session answered.

### Claude Code lead after clear and resume

On 2026-12-27 on macOS, a clean local build of `aef66a38` ran with Claude Code 2.1.358, herdr-core
0.1.23, disposable settings and a scripted model on loopback. The roster tool returned the same
participant before and after `/clear`. The connection kept its server instance. After `/exit` and
`claude --continue` in another terminal, the model received the recovery guidance. Its list still
included the roster tool, but calling it returned an error and the old address stayed closed.
No team worker or provider account was used for this check.

In a separate signed-in trial with the same macOS build and versions, a lead read and answered a
question sent before `/clear`. The sender read the answer. The participant kept its address through
a second clear. After exit, a separate `--continue` session received the guidance and had no team
tools. Whether the harness lists a tool does not by itself establish access.

### Claude Code and Codex leads: tools without hooks, reconnect, clear and resume

On 2026-12-31 on macOS arm64, local builds of the change that removed hook-issued approvals (#384) ran with
Claude Code 2.1.358 and Codex CLI 0.180.0 in tabs of the Herdr app (herdr-core 0.1.23), with a temporary routr
state folder, a scratch Git project and the hooks and server given to each session on its command line. Each
line is one run unless it says otherwise. No worker was started.

- **Tools without hooks, Claude Code.** With routr's server and no routr hook, the `roster` tool and
  `routr team` in the shell gave one address. A question from a second lead was typed into the terminal as a
  notice; the lead read it and replied with the tools, and the asker read the answer.
- **Tools without hooks, Codex.** With hooks off, `roster` was refused with the hint to run `routr team` and no
  lead was made. After `routr team` in the session's shell, `roster`, `describe` and `wait` were served under
  that address, and `wait` returned at once.
- **Reconnect.** `/mcp`, routr, Reconnect, twice in one Claude Code session: 13 tools each time and the same
  address. With an earlier commit of the change, the second reconnect left the server connected with no tools.
- **Clear with hooks.** One address by tool and by command before and after `/clear`, also when the shell had
  moved into a linked worktree inside the project before the clear. With an earlier commit that counted the
  checkout, the same steps gave the tools one address and the shell another. Claude Code put the shell back
  in the project folder after the clear.
- **Clear without hooks.** The tools kept the earlier address and `routr team` made a new one. After
  Reconnect, the server ran under the new session name and the tools had the shell's address.
- **The name a server is started with.** `CLAUDE_CODE_SESSION_ID` in the server process was the shell's after
  a fresh start, after `claude --continue` and after `claude --resume` with a session chosen in the picker
  within about eight seconds (five runs). With the picker left open longer (three runs), the server was
  started while it was still open, in the run that was timed between 10 and 15 seconds after launch, under
  the name the process started with. It kept that name after a session was chosen, while hooks and shell had
  the resumed session's name. Claude Code's
  documentation says a server "retains the ID it was spawned with" and that after `--continue` or `--resume`
  without an ID it "may receive the initial startup ID instead". After Reconnect the server had the shell's name.
- **Resume through the picker, server under the startup name.** The tools answered for a second, empty lead
  made under the startup name, and `routr team` in the shell for the resumed lead. After Reconnect both gave
  the resumed lead's address.
- **`/resume` inside a session.** Claude Code kept the server process and its name, and its hooks ended the
  lead of the session left. `routr team` gave the address of the session resumed.
- **Existing stores.** A copy of twelve project stores written by `main` opened with the change: `routr doctor`
  read them without writing, and a `routr team` wrote one back with members, mail and pairs unchanged.

On the same day on Ubuntu 24.04 arm64 with Claude Code 2.1.346 and Codex CLI 0.177.4, in an account with other
hooks in both harnesses: a build of `main` placed five routr hook groups in each; a build of the change
reported both as outdated in `routr doctor`, then left four in each, removed its two switch files and kept
every other hook. A second run changed no file. Not run: these flows with a signed-in session on Linux or
Windows, a clear whose session-end hook does not finish, and Claude Code's teammate processes.

### Claude Code lead: tools follow a resumed session

On 2026-12-31 on macOS arm64 with Claude Code 2.1.358 in tabs of the Herdr app, with a temporary routr state
folder, a scratch Git project, and the hooks and server given to each session on its command line. Each line is
one run.

- **What a tool call carries.** A throwaway server logged its requests and hooks before and after its tool
  logged their input. The server's `tools/call` had Claude Code's id for the tool use in `_meta`
  (`claudecode/toolUseId`) and no session. Both hooks had the same id as `tool_use_id`, with `session_id`, and
  the hook before the tool ran before the server got the call. Claude Code's first request to the server was
  `server/discover` with protocol `2026-07-28`, then `initialize` with `2025-11-25`.
- **A subagent's tool call.** The same throwaway server and hooks, with the tool called once by the session
  and once by a general-purpose subagent it started: the subagent's hook events had the session's own
  `session_id`, with `agent_id` and `agent_type` beside it, and the `tool_use_id` the server got. The hook's
  environment named the same session.
- **`/resume` inside a session.** With a local build of the change that added the hook on routr's tool calls
  (#388): a second session's `roster` tool gave its own address; after `/resume` to the first session the tool
  gave the first session's address, after `/resume` back the second's, and back again the first's. No reconnect.
  After the second of those, a subagent's `roster` call gave the address of the session it ran in.
- **One session in two processes.** With the first session still open in its own process, `/resume` to it in a
  second process: the tool in the second (newer) process gave the session's address; the tool in the first was
  refused and no mark was left. With a build whose hook ignored the event, the tool in the second process was
  refused too.
- **Picker left open.** `claude --resume` with the picker open for about 22 seconds: the server had joined as
  a lead under the startup name. After a session was chosen, its first `roster` call gave the chosen session's
  address and the startup-name lead was ended.

- **A hook after the agent changed folder.** A logging hook beside routr's, in a session started in one Git
  project with a second project and a plain folder added to it: after the agent's shell changed into either,
  the hooks ran in that folder and their events named it as `cwd`, while `CLAUDE_PROJECT_DIR` in their
  environment still named the folder Claude Code had started in. With a build that took the project from the
  hook's own folder, the `roster` tool was refused from both and answered again after changing back; with the
  build that takes it from `CLAUDE_PROJECT_DIR`, the tool gave the session's address from all three.
- **`/branch`.** Claude Code said it was in a new session and how to return to the original. The hooks got
  `SessionEnd` with reason `resume` under the old name, then `SessionStart` with source `fork` under the new
  one, with no field naming a parent session; hooks after that had the new name in their event and
  environment. With a build that did not handle `fork`, the tool was refused after it; with the build that
  does, the tool gave a new address, the old one was ended, and after a `/clear` the tool gave that same
  address.

- **A subagent running across `/branch`.** A background subagent started before `/branch` and still running
  after it: its later hook events, their environment and its shell's `CLAUDE_CODE_SESSION_ID` had the new
  session's name, and its `roster` call gave the new session's address. Not run with `/resume` to another
  session.

The resume, two-process and picker flows were run with the first commit of the change and again with its
rewrite, with the same results; the folder and `/branch` flows with the rewrite and its fixes. Not run: these
flows on Linux or Windows, a tool call the person refuses at Claude Code's permission prompt, a `/clear` whose
end hook is missed, a server replaced by `/mcp` reconnect during a resume, and Codex, whose calls name their
session.

### Claude Code and Codex leads: the protocol revision of the local MCP

On 2026-12-31 on macOS arm64 with a local build of the change that added revision `2026-07-28` to routr's
server, a temporary routr state folder and a scratch Git project. Each line is one run. The server's input and
output were copied to files by a pipe around it.

- **Claude Code 2.1.358**, in a tab of the Herdr app with the hooks and server on its command line: its first
  request was `server/discover` naming `2026-07-28`; after routr's answer it sent no `initialize`, and
  `tools/list` and `tools/call` each named the revision in `_meta`. The call kept `claudecode/toolUseId`, and
  the `roster` tool gave the session's address. Without the pipe, the tool gave a new address after `/branch`
  and the same one after `/clear`.
- **Claude Code told to use the earlier handshake** (`MCP_PROTOCOL_NEGOTIATION=legacy` in its environment):
  `initialize` with `2025-11-25`, then the same tool and answer.
- **Codex CLI 0.180.0**, `codex exec` in a throwaway Codex home with a stand-in model on the loopback
  interface that called `roster` twice: `server/discover` naming `2026-07-28` first, no `initialize`, and
  each call kept `_meta["x-codex-turn-metadata"]` with the session and thread. The first call was refused,
  the session not having joined; after routr's start hook was run by hand for that session, the second gave
  its address. Asked for its server status with no session, Codex's app server started routr's server in the
  Codex home, where it offers no tools.
- Not run: Linux and Windows, and a Codex session in its terminal interface.

### Claude Code: events from an MCP server

On 2026-12-31 on macOS arm64 with Claude Code 2.1.358 in a tab of the Herdr app, started with
`CLAUDE_CODE_EXPERIMENTAL_MCP_EVENTS=1` and `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=0` in its environment, with
scratch settings and a throwaway stdio server on revision `2026-07-28` that declared the events extension
(`io.modelcontextprotocol/events`) and offered one event type. One run. The server logged what it received and
sent; what the session showed and did is from its screen and from a hook that logged each event it was given.
routr's own server offers no events.

- **Requests.** `server/discover`, `tools/list` and one `tools/call`, then `events/list` twice (when the
  session was asked to list the server's events, and again just before subscribing) and `events/stream`; no
  `initialize` and no `events/poll`. The client capabilities named the events extension in the `events/list`
  and `events/stream` requests, and not in the ones before them.
- **Subscribing.** The session listed and subscribed with a tool of its own, not one of the server's. Before
  subscribing, Claude Code showed the person a question naming the event and its description, to allow or
  refuse. Once allowed, it sent `events/stream` with a null cursor, and the server answered with
  `notifications/events/active`.
- **An event while the session was idle.** The server sent `notifications/events/event` about 60 seconds after
  the stream opened, at least 40 seconds after the session's last turn had ended on screen. The session then took
  a turn by itself: its prompt hook ran with a notice that one event waited, and it read the event with a tool
  of its own and answered. The server sent two more events two seconds apart, and the session read both.
- **Notices that events may have been missed.** The session reported two, one before it read the first event
  and one after it read the third. Every heartbeat the server sent carried a null cursor, also after events
  that carried one; whether that is why was not looked into.
- **`/clear`.** After `/clear` the server got `notifications/cancelled` naming the stream's request. The
  throwaway server sends events only to streams it still holds, so one triggered afterwards was not sent, and
  the session showed none.
- Not tried: a permission mode in which Claude Code asks nothing, where its documentation says a session
  cannot subscribe; its documented stop after 20 answers with no message from the person; `/resume`; an
  event while the session works; Linux and Windows.
- Codex CLI 0.180.0, in the run recorded in the section above, named no events extension in the client
  capabilities of any request.

### Team workers in a pane, a tab and headless

On 2026-12-28 on macOS arm64, a local build in which every worker a lead launches joins its team ran with a
temporary routr state folder, with hooks and the server given to each lead invocation and nothing registered
for a worker. The task could only be finished with a word the lead knew.

- **Headless.** A Claude Code 2.1.358 lead in tmux, with no herdr or herdr-core variable, launched workers on
  Codex 0.180.0, Grok Build 2.0.25, Antigravity 1.6.4 and Claude Code. Each launch answer had `team` with the
  worker's address. Each worker asked with `routr ask`, the lead's `routr wait` returned naming the question,
  the lead read and answered it with the team tools, and the worker's command printed the answer inside its
  first turn. A fifth worker, launched with `--isolated`, had `team` null, was told it had no team lead and
  reported the word missing.
- **Lead to worker.** The lead asked the Grok Build worker a question with `message` and sent it a line with
  `routr send`. The worker read the question with `routr mail` and answered it, and the lead read the answer.
- **Pane and tab.** A lead in a private herdr 0.9.5 session launched a Claude Code worker in a split pane,
  and a lead in a herdr-core 0.1.23 terminal launched a Codex worker in a tab. Both joined, asked and were
  answered the same way.
- **Leaving.** After `routr cleanup` of one worker and `/exit` of the lead, every worker's membership was
  ended, and a worker's `routr mail` and `routr ask` said it had no team lead.
- **Linux.** On Ubuntu 24.04 arm64 with Claude Code 2.1.346 in tmux, the same build's lead launched two
  headless Claude Code workers in two folders of one project. Both joined, asked and were answered, and the
  lead's wait named each question once.
- **A second launch into the worker's pane.** With a later build of the same day, a lead in a private herdr
  0.9.5 session started a Claude Code worker in a split pane with no task, then gave it its task with a
  second launch naming that pane. Both launch answers had the same `team` address. The worker asked after
  the second launch, the lead's wait named the question and the worker finished with the answer.

Each case ran once, read from the lead's session file, the workers' reports and the team's stored state.
Three things went wrong on the way, none in a later build. With workers in several folders of one project,
the first build's wait named each question once per folder; the Linux run used the build that names it once.
In the pane run, the first worker's shell found an installed routr without `ask` ahead of the trial build, and
the worker reported that it could not ask; the rerun named the trial build by its path. On Linux the trial's
first hook settings gave the hook as one command line, which Claude Code there runs through a shell: the hook
and the server then had different parents and the lead joined nothing. Given as a command with separate
arguments, as routr registers it, the lead joined. Not exercised: Kiro, Windows, a worker's own subagent
using its mail, a note between two workers, an answer that came after the worker stopped waiting, and a
lead's `/clear` while its workers ran.

## Project announcements in Codex

On 2026-12-26 on macOS arm64, Codex CLI 0.180.0 ran with its ordinary interactive startup in an
isolated herdr-core terminal. The test used disposable settings, a scripted local model and compiled
hook and MCP handlers. It supplied hook trust in the fixture. It did not test a signed-in model,
automatic installation, session resume or waking an idle terminal.

The first prompt in a linked worktree saw a fixed signal for a project announcement. Calling
`inbox` returned the message ID and calling `read` returned the text. The sender saw a read without
an acknowledgement. A separate clone and a private message to another lead produced no announcement.
A marked worker, an excluded project and a disabled installation listed no project tools.

The hook's `session_id`, `turn_id` and `tool_use_id` matched the session and thread IDs and turn ID
in `_meta["x-codex-turn-metadata"]` and the call ID in `_meta.callId`. These fields are observations
about this Codex client. MCP does not establish the identity of a Codex thread. The hook ran before
the interactive tool permission prompt. Waiting eleven seconds before approving a read left the
message unread. Excluding the project after the hook also prevented delivery.

### Codex leads in lead dialogue

On 2026-12-28 on Ubuntu 24.04 arm64, Codex CLI 0.177.4 ran signed in with its ordinary interactive
startup, each lead in its own tmux session, with a scratch state folder, hooks and the server given
for each invocation and hook trust supplied by flag. One run per case. Two Codex leads in a checkout
and a linked worktree asked and answered each other privately. The asked lead's next prompt carried
the fixed signal that mail was waiting. A third Codex lead saw neither message in `inbox` or
`requests`, and its `read` with the question's ID was refused. All three ended on `/quit`.
A Codex lead and a Claude Code 2.1.346 lead, in its default permission mode with the team tools
allowed, asked and answered each other privately in both directions, and a second Codex lead's `read`
of the Claude lead's question was refused.

Each Codex session there started its own server process. Several sessions behind one shared Codex
server were not run live with private mail: a test drives three sessions through one server. Resume
and fork of a session holding private mail, Codex on macOS and Windows, hooks trusted by the person
after `routr team enable codex`, and waking an idle session were not tested.

### Codex leads with workers

On 2026-12-28 on Ubuntu 24.04 arm64, Codex CLI 0.177.4 signed in, with its ordinary interactive startup
in tmux. In a lead's shell `CODEX_THREAD_ID` and `CODEX_SESSION_ID` both held the `session_id` its
`SessionStart`, `UserPromptSubmit` and `PreToolUse` hooks were given (one session, one read). That is
the session routr looks for when a lead's shell runs `routr launch` or `routr wait`.

The same day and place, with a build of this change, a scratch state folder, hooks and the server given
for that invocation, hook trust by flag and Codex's sandbox off (`--yolo`): one Codex lead launched a
headless Claude Code 2.1.346 worker and a headless Codex worker with `routr launch`. Each launch answer
had a `team` address. Each worker asked its lead with `routr ask`, the lead's `routr wait` returned
`<name> asks you a question`, the lead read and answered with `read` and `reply`, and each worker
finished with the answer inside its first turn. The roster listed both workers. `peers` for the pair,
`wait` and `peer_history` each returned a result. On `/quit` the lead and both workers were ended within
six seconds, and a worker's `routr mail` then said it had no team lead. One run.

A second Codex lead ran with its default sandbox. In its shell routr's state folder was read-only and
`/proc` listed five processes: the sandbox has its own process list. No variable there named the sandbox
as `CODEX_SANDBOX` does on macOS (`CODEX_SANDBOX_NETWORK_DISABLED=1` and `CODEX_PERMISSION_PROFILE=:workspace`
were set), so routr did not recognise it. `routr launch` failed there with the file system's own error
for the worker's folder, and worked once Codex ran it outside the sandbox with the person's approval.
`routr wait` inside the sandbox read the running worker as `lost` and gave no sandbox warning. The lead
found the worker's question with `inbox`, answered it, and a wait outside the sandbox reported the
finished turn. With the wait of this change run under `codex sandbox`, `unavailable` named `team`.

On 2026-12-30 on macOS, Codex CLI 0.180.0 with its ordinary interactive startup, sandbox off (`--yolo`) and
no shared server (`--no-daemon`), a compiled build of `main` registered in the person's own Codex settings
with its four hooks trusted there, Claude Code 2.1.358, herdr 0.9.5 and hc 0.1.23: no hook review was asked
at start. One Codex lead in a plain terminal launched a headless Claude Code worker and a headless Codex
worker; each asked, the lead's `routr wait` named the question, the lead read and answered it, and each
worker finished with the answer in its first turn. After `/quit` the team store showed the lead and both
workers ended. A Codex lead given a herdr session's pane environment launched a Claude Code worker in a pane:
it asked and was answered. In that run the worker first stopped at Claude Code's folder question and launch's
next step was refused by herdr (the agent-name record under "What routr reads from herdr about a pane
worker"); the lead cleaned up and launched again. A Codex lead in a herdr-core terminal started from the
command line, in no space of the app, launched a Claude Code worker: it ran in a terminal of its own under the
lead, with no tab in the app, asked and was answered. A Codex lead opened as a tab in the Herdr app (herdr-app
0.1.21) launched one: launch's `lead_terminal.space` named the lead's space, the worker had a tab of its own
there under its name, asked and was answered. One run each; each worker's file was read from its branch
afterwards.

Not run: a Codex session that ends without `SessionEnd`, a launch from a thread Codex started for a
subagent, Codex leads with workers on Windows.

### Kiro, Antigravity and Grok Build as leads

On 2027-01-01 on macOS, with a compiled build of `main` at `462e872d`, a scratch state folder with no decision-model key
(so advice was the fallback), hc 0.1.23 and herdr-app 0.1.21. Each lead ran in a Herdr app tab in a fresh
copy of a small Python project and was given one prompt that told it to orchestrate a piece of work with a
worker and did not name routr. One run each.

| Lead | What it did |
|---|---|
| Kiro 3.14.0 | Loaded the skill, launched a Codex worker in a tab, passed the worker's question to its person, took the answer, checked, recorded and cleaned up. It landed the work on the branch its checkout was on. |
| Antigravity 1.6.7, started with `--dangerously-skip-permissions` | Loaded the skill, launched a Codex worker and an isolated Claude Code reviewer in tabs, passed on the builder's question, answered the reviewer's folder question itself with `hc keys`, sent one fix round, landed the work and cleaned up both workers. |
| Grok Build 2.0.31 | Loaded the skill, launched a Codex worker in a tab and passed its question on. Its turn then stayed open on another tool's stop hook (the 2026-12-31 record under "Waking an idle lead"), and the subscription reached its weekly limit. Nothing past the question was run. |

The Kiro and the Antigravity lead were then each told to ask a second lead in the project a question and
wait. Each sent it, started `routr wait --mail` as a background command and ended its turn. The second
lead's reply answered `wake: listener`, and each lead took a turn by itself and reported the answer.
Whether a finished background command starts a turn in Grok Build was not measured.

### A headless lead and worker on Windows

On 2027-01-01 on Windows 11 (an x64 build of `main` at `462e872d` on an ARM machine), Claude Code signed in, a scratch
state folder, the skill of that build installed. A Claude Code lead run with `claude -p` over SSH, told to
orchestrate in words that did not name routr, launched a headless Claude Code worker in its own worktree,
answered the worker's `routr ask`, checked, recorded, landed the commit and cleaned up, in about two
minutes. One run. Codex is not installed on that machine. Started by hand from one SSH command and waited
for from the next, a headless worker read as `lost` 17 seconds after launch: Windows OpenSSH appears to end
a session's processes with the session (not verified further).

### Codex and Claude Code leads on a Windows x64 machine

On 2027-01-01 on a physical Windows 11 x64 machine: PowerShell 5.1, Codex CLI 0.177.4 installed by npm, Claude Code
2.1.346, herdr 0.9.1, a build of `main` at `65c1627d` with a scratch state folder, so routr's hooks and local MCP
entry were not registered there, and no decision-model key, so every advice was a fallback. One run of each.

- **Codex from npm.** `routr doctor` said both harnesses were ready for work, and `routr usage` read Codex's room.
- **A headless Codex lead** (`codex exec`), asked to use routr with a Codex worker, ran the loop: it described its
  purpose to the team, dispatched, launched a headless Codex worker, answered the worker's question with
  `routr message --reply`, recorded, landed the commit and cleaned up. The ledger holds the launch row with the
  chosen level and its reason, the record row, and what the run used, read from Codex's thread.
- **Two leads in herdr panes**, Claude Code and Codex. The Codex lead sent the Claude Code lead a question while
  that one was in a turn: the answer was `wake: turn_end`, and routr's watcher process was running. When the turn
  ended routr typed its notice line into the Claude Code pane; that lead read the question and replied. The idle
  Codex lead then got the typed line (`wake: notice`) and read the reply.
- **A Codex worker in a pane** did not start with that build ("Codex's `-c` strings in a PowerShell pane on
  Windows" above); the lead relaunched it headless and finished. With the fix it started and did its task.

Not run there: routr's hooks and local MCP entry for Codex on Windows, and Codex's queue as a way to reach a lead.

### An extra account that was never signed in

On 2027-01-01 on macOS, a build of `main` at `462e872d`, a scratch state folder whose settings list a second Claude
Code account in a folder that was never signed in. `routr dispatch` and `routr usage` each said in their headline
that the account is set up but getting no work, with a warning that gives the sign-in command for that folder and a
`next` step to tell the user once in the session; `routr doctor` listed the same as a step. What this does not
show: a harness signing an account out by itself after some days, which cannot be made to happen on demand.

### Codex's sandbox on Linux

On 2026-12-28 on Ubuntu 24.04 arm64, Codex CLI 0.177.4, commands run with `codex sandbox --` (its Linux
sandbox, default settings) beside the same commands outside it. One machine.

- Inside, a connection to a Unix socket was refused by the sandbox whatever the path: to a live listener, to a
  socket file nobody listened on and to a name that did not exist. Node 22 reported each as `EPERM`. Bun 1.4.5
  reported each as `ECONNREFUSED`, the code of a socket nobody listens on. Outside, both reported `ECONNREFUSED`
  for the unused socket and `ENOENT` for the missing name.
- Inside, a process started outside was not visible: a signal 0 to its id answered `ESRCH`.
- Inside, routr's state folder was read-only: `access` for writing answered `EROFS`.

- Inside, the system temporary folder was read-only too, and `/proc/self/ns/pid` named another process
  namespace than outside.

The same day on macOS 27.4 with Bun 1.4.3, under `sandbox-exec` with a profile that allowed everything but
network: a connection to a live Unix listener was refused by the profile (Node: `EPERM`, Bun: `ECONNREFUSED`),
a connection to a name that did not exist still answered `ENOENT`, and a signal 0 to a process outside still
answered that it was there.

routr before this record read a working headless worker as `lost` from inside Codex's Linux sandbox: its channel
was "refused", which it took for a holder that was gone. On macOS and Linux it now takes a refusal for a gone
holder only when the holder's own process is gone: its claim was made in another start of the machine (Linux's
boot id, macOS's boot session, both readable inside the sandboxes above), or no process has its id, both as seen
from the process namespace recorded in its claim. A claim an earlier routr wrote records neither and reads as
before, on both systems. With that build:

- Linux, inside the sandbox: a working worker was `unreachable` with the warning and the step to run outside the
  sandbox in `workers`, `wait` and `stop`; send refused with the same step; cleanup said it could not take the
  worker's lock and may not be able to write the state folder; launch said it runs inside a sandbox or a folder
  it cannot write. Outside, the worker was `working` throughout.
- macOS, a real channel holder probed under a profile that denies network, and the same with the boot time
  hidden, the boot session hidden, and `sysctl` forbidden: `unreachable` each time, `alive` outside. After the
  holder was killed: `dead` inside and outside the profile. With the holder gone and its claim rewritten to the
  id of a running program: `unreachable`, and `dead` once the claim named another start of the machine.

Not measured: Codex's own sandbox on macOS and Windows, Claude Code's Bash sandbox, other Codex sandbox settings
(a writable state folder, network allowed). On Windows routr takes a refusal as before.

### Claude Code auto mode and the approval a hook adds

This records builds before hook-issued approvals were removed (#384). Since then routr's hook changes no
call's input and a refused team tool call is not repeated on this ground; what the tools do now is under
"Claude Code and Codex leads: tools without hooks, reconnect, clear and resume".

On 2026-12-28, Claude Code 2.1.346 on Ubuntu in auto mode refused each team tool call once: routr's
hook adds its approval to the call's input, and auto mode had reviewed the call before that. Claude
Code told the model to issue the call again with the input it quoted. Repeated at once the call ran,
in four of four calls with one model. Repeated after the approval's ten seconds it failed.
Claude Code 2.1.358 on macOS in auto mode ran a call whose input a hook had changed the same way on
the first attempt, in one run. Which version changed this was not measured. Other permission
modes were not affected in any run.

Routr's own interactive Codex workers already use the isolated launch described under
Interactive worker isolation. A plain session with no observed worker marker or child identity
can appear as an extra lead, including when a shared server hid a marker.
The project audience is suitable for news any local lead may read. A shared MCP connection
can outlive a session or close before it. Closing it alone does not establish who left.

A separate registration test on 2026-12-26 on macOS arm64 with Codex CLI 0.180.0 used a compiled binary
in a path with spaces. With a simulated sign-in check, the real Codex app server returned the
user configuration version through `config/read`. A stale `config/batchWrite` failed without
changing the file. With the current version, Codex registered the server and four command hooks.
The hooks started untrusted. A neighboring startup hook in `hooks.json` remained in place.
After the fixture supplied trust and approved the roster call, the lead saw its peer.
Disabling removed the registration. This test did not exercise a person's trust prompt.

On 2026-12-27 on macOS, Codex 0.180.0 with persistent registration from a local build of
`aad6ae49` repeated its review prompt at startup after the person continued without trusting the
four hooks. With an existing `hooks.json`, Codex also warned that hooks loaded from two files.
After manual trust, a signed-in session listed its tools, read the roster and read a Claude lead's
project notice. Disable left an empty `[hooks]` table and Codex's own trust records.

On 2026-12-30 on macOS, Codex 0.180.0 listed that warning for a person whose `hooks.json` held six
hooks of another tool and whose `config.toml` held routr's four: its app server's `hooks/list`
answered with the warning and all ten hooks, and the Codex app showed it as an issue with the user's
hooks. Codex's hook discovery warns when one folder's `hooks.json` and `config.toml` both hold hook
events, and loads both. After a local build of this change turned Codex teams off and on, routr's four
groups were in `hooks.json` after the other tool's, `config.toml` held the server and no hook events,
and `hooks/list` answered with no warning. Codex keys trust by file and position, so the four read as
changed or untrusted until reviewed again.
The same day, in a scratch `CODEX_HOME`, `hooks/list` answered: for a `hooks.json` with a top-level key
other than `description` and `hooks`, no hook from it and a parse warning; for a valid `hooks.json`
beside a `config.toml` whose only hook event has a name Codex does not know, the `hooks.json` hook and
no warning; for a hook in each file, both hooks and the two-file warning; for a `hooks.json` whose only
group has no handler, no hook, and the two-file warning once `config.toml` held a hook. Routr reads the
place for its hooks from this answer, and uses `config.toml` when Codex gives none: in that last case,
and with a Codex that does not answer, routr's hooks in `config.toml` bring the warning.

On 2026-12-31 on macOS arm64, Codex CLI 0.177.4 and 0.180.0 gave the same answers in separate
throwaway homes, signed out with `CODEX_HOME` unset. In each, the app server's `hooks/list` gave a
test SessionStart command a `currentHash` and `trustStatus` of `untrusted`. With a fixture trust entry
for its returned key and hash the status became `trusted`. Changing only the command made it `modified`.
This tested the status read, without using the review screen.

For each version, separate registrations in an empty home and beside an existing startup hook in
`hooks.json` listed all four routr commands as untrusted. The user entries reported `source: user`,
the respective `sourcePath` (`config.toml` or `hooks.json`), `enabled: true`, `isManaged: false`,
`handlerType: command`, the exact command and `eventName` of `sessionStart`, `userPromptSubmit`,
`preToolUse` or `sessionEnd`. Only `preToolUse` had a matcher. The neighboring startup hook had its
own entry. With a simulated sign-in check, wiring reported `not_allowed`. After the fixture supplied
trust for routr's four alone, inspection and repeat wiring reported `allowed` and left settings and
receipts byte-identical. The app server initialized its own state files even for reads.

The same day, from an independent review's runs with Codex 0.180.0 in throwaway homes: a hook the person
disabled in Codex is listed with `enabled: false` and keeps its trust status; with `[features] hooks = false`
and with the older `[features] codex_hooks = false` Codex listed no hooks at all. With `hooks = true` and
`codex_hooks = false` together, in either order, 0.177.4 and 0.180.0 listed all four as enabled.

On 2026-12-31 on Ubuntu 24.04 arm64, in an account with Claude Code 2.1.346 and Codex CLI 0.177.4 signed in,
a local build ran from the installed path, one run per step. Doctor before wiring: hooks and local MCP entry
missing for both, Codex's hook trust "cannot tell". After `routr skill install`: hooks current and entry
present for both, Codex `not_allowed`, and doctor left every settings file and receipt identical in bytes,
inode and modification time. A real Codex session then asked "Hooks need review. 9 hooks are new or changed"
(four were routr's); continued without trusting, Codex ran none of them ("hook approval required"), and
`routr team` run inside that session carried the reminder. Not run: allowing the hooks on Codex's review
screen and a session after it, which is the person's to do.

Later that day in the same test account, after its four hooks were allowed on Codex's review screen, a
local build wired a fifth over them. Wiring reported `not_allowed` and Codex 0.177.4 asked "Hooks need
review. 1 hook is new or changed". In a session continued without trusting, the allowed hooks ran (its lead
was registered at session start) and the new one did not; `routr team` inside it carried the reminder.
After the hook was allowed with `/hooks`, the reminder stayed through a fresh session's first turn and
ended when that turn ended and the new hook ran; doctor then read `allowed`. In a first wiring with all
five waiting, allowing them with `/hooks` and leaving that session ended the reminder before the next
session started. One run each.

On 2026-12-31 on macOS arm64, Codex CLI 0.180.0 had no flag or subcommand to open the hook browser.
The [Hooks reference](https://developers.openai.com/codex/hooks/#review-and-trust-hooks) gives the
in-session `/hooks` command. `codex --help` lists the optional positional argument as a user prompt.
The help for `debug`, `app-server`, `features` and `review` offered no hook browser entry point.
The tagged [CLI arguments](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/tui/src/cli.rs#L18-L32)
pass its text as a prompt. The [TUI startup input](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/tui/src/chatwidget/input_restore.rs#L222-L274)
bypasses the composer, while the [in-session slash command](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/tui/src/chatwidget/slash_dispatch.rs#L626-L628)
opens the hook browser. The [startup prompt](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/tui/src/startup_hooks_review.rs#L125-L132)
opens it after the person chooses “Review hooks”.

In a scratch terminal with disposable `HOME` and `CODEX_HOME` and an unauthenticated loopback model
provider, `codex --no-daemon '/hooks'` put `/hooks` in the conversation and prompt history and
showed “Reconnecting…” when the local model endpoint did not answer. Running Codex without a
positional prompt and typing `/hooks` at the composer displayed “Lifecycle hooks from config and
enabled plugins.” With a separate untrusted `Stop` fixture, normal startup showed “Hooks need review”.
Choosing “Review hooks” displayed `Stop` and “1 hook needs review before it can run.”
The [browser's event labels](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/tui/src/bottom_pane/hooks_browser_view.rs#L672-L686)
use the spelling of the configured events, such as `Stop` and `SessionStart`.

On 2026-12-26, PowerShell on macOS rejected a quoted executable followed by the two hook arguments
without a call operator. Its parser accepted the generated Windows command with a literal path
containing spaces and both straight and typographic apostrophes. Codex CLI 0.180.0 derives its
[hook shell](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/core/src/session/mod.rs#L7087-L7103)
from the session environment. The Windows command targets PowerShell. A native Windows Codex
session and other Windows shells have not been verified.

On 2027-01-02 (UTC), on GitHub's hosted runners for the five release targets, Claude Code 2.1.358 and Codex CLI
0.180.0 from npm, signed out, in new temporary homes: with a stand-in answering each CLI's sign-in question and
the real CLI doing the rest of registration, a release-stamped build registered its hooks and local MCP entry
with both. On a repeated install, setup and repair it reported nothing to change for Claude Code and left Claude
Code's hook settings and Codex's settings file byte for byte, and it removed its entries again beside an entry
of the person's. On the Windows runner, with `HOME` and `USERPROFILE` set to the temporary home and `CODEX_HOME`
unset, Codex's `config/read` named the runner account's own profile (`C:\Users\<account>\.codex\config.toml`)
as its user settings file, and routr's registration stopped at its check that Codex loads the file routr
expects. The walk then set `CODEX_HOME` to the folder in the temporary home and started from the temporary
folder's resolved path in place of its short name, both in one change, and passed; `CODEX_HOME` with the short
name was not measured. On the macOS and Linux runners the same Codex followed `HOME`. Not measured: a home in
long use, and a signed-in account.
