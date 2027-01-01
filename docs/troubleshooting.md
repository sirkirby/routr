# Troubleshooting

Start with `routr doctor`. It changes nothing and says what is missing: the key, the config, a harness that is not on
your PATH, herdr or its skill. `routr doctor --verbose` lists every check; each harness's usage line there names where the
reading came from.

## `routr: command not found`

The installer puts `routr` in `~/.local/bin` (`%USERPROFILE%\.local\bin` on Windows) and tells you when that folder
is not on your PATH. Add it to your shell profile, or to your user PATH on Windows, and open a new terminal.

## macOS: the binary is killed, or "cannot be verified"

From 0.3.2 on, routr's macOS binaries are signed with a Developer ID and notarized by Apple. Before a stable release is
published, a copy marked the way a browser marks a download must pass Gatekeeper's check, and the Apple Silicon one must run (on a
CI runner; a pre-release reports that check but is published either way). Releases before 0.3.2 were signed ad hoc only. macOS
blocks the first run of such a binary when it was downloaded **in a browser** (browser downloads are quarantined), and
a macOS update has started killing another project's ad-hoc binary that ran before. The fix for both is to upgrade: `routr update`, or the
install script, which is never affected by quarantine (a download made with `curl` is not marked). To run an old one
you downloaded in a browser, clear the mark once:

```sh
xattr -d com.apple.quarantine ~/.local/bin/routr
```

## Updates

routr updates itself in the background, at most once a day, and the new version takes effect on your next run.
`routr doctor` shows a newer release that check saw on your channel, and `routr doctor --verbose` when it last
checked and the result; doctor itself asks GitHub nothing. `routr update` updates now; `routr update --check` only looks. To stop automatic updates,
set `"auto_update": false` in `~/.config/routr/config.json`; `routr doctor --verbose` then reminds you that
`routr update --check` looks by hand. Versions before
0.1.7 do not update themselves: run the install command once more.

**1.0.0 and 1.0.1 do not update themselves either.** Both were withdrawn the day they were published. Each takes
itself for a development build: `routr update` answers "this routr is a development build, which no release
replaces", and `routr doctor --verbose` says automatic updates are off for that reason. Run the install command
once more; it keeps your settings, and later versions update themselves again:

```sh
curl -fsSL https://raw.githubusercontent.com/sirkirby/routr/main/install.sh | sh
```

```powershell
irm https://raw.githubusercontent.com/sirkirby/routr/main/install.ps1 | iex
```

The automatic update and `routr update` follow your update channel, which `routr doctor --verbose` shows: stable releases, unless you chose beta builds with
`routr setup --channel beta`. Back on stable after a beta, routr stays on that beta until a stable release is newer;
`routr update --force` installs the newest stable now.

After updating, run `routr setup` to review settings and check the
[release notes](https://github.com/sirkirby/routr/releases) for specific upgrade steps.
If an agent still follows an older guide after the update, ask it to
reread the installed routr skill and its orchestration guide, or start a new session.

## Every answer starts with `no reading`

No decision-list entry answered, or a refused key or unreadable reply stopped the list. There may be no key or
network, or (with Ollama) the server is not running or the model is not pulled. `routr doctor` tests each entry and shows why, and the command that fixes it: a key is
stored with `routr key set` (TypeSafe's from https://console.typesafe.ai/keys; Cloudflare's token, with
Workers AI Read, and account ID; OpenAI's from https://platform.openai.com/api-keys), and a local model is fetched with `ollama pull <the tag doctor names>`. routr keeps
answering without a reading: the level is then your fallback level, beside the accounts and their room, and `check` leaves
the report to the lead. An earlier failure beside a later model's answer is
ordinary advice; its headline names the model that answered.

routr reads a provider key from `~/.config/routr/env` (what `routr key set` writes) or from your shell's environment,
never from a project's `.env`: since 0.8.0 the binary does not load one. A key or `ROUTR_*` setting kept only in a
project's `.env` is not seen.

A Cloudflare token in your shell (`CLOUDFLARE_API_TOKEN`, as wrangler uses) wins over the one `routr key set` saved.
If doctor says the key was refused, that token may lack the Workers AI permission: unset it for routr, or give it
Workers AI Read.

An OpenAI key in your shell (`OPENAI_API_KEY`, as OpenAI's own tools use) wins over the one `routr key set` saved,
and a headless worker routr starts from that shell inherits it too. Whether that changes what Codex charges is not
known. To keep a key to routr, save it with `routr key set openai` and leave the variable unset.

With Ollama, the first brief after the model was unloaded also waits for it to load; routr keeps it loaded for
15 minutes after each brief. `the local model is
not a decision model, or Ollama is too old` means to check the model and update Ollama to 0.40.1 or later, then restart
it. A brief that times
out every time may be running on the CPU (`ollama ps` says), where an answer can take longer than the 30 s routr
waits.

## Claude's usage shows as "unknown"

routr reads Claude's usage by running `claude -p /usage` (a built-in command that spends no model turn) in
its private temp folder. A user skill or command named `usage` replaces the built-in command and spends a model
turn. `command_shadowed` means routr found such a name before starting, or refused a reply with a model turn
already spent. Rename or remove your own usage skill or command, or pass `--headroom` from a number you already have.

Other causes: `claude` is not on routr's PATH, it did not answer in 12 s, or its answer showed no usage windows
(a seat with no quota: set `billing` for claude in the config). Only after ruling out a usage skill or command,
run the same command yourself to see what Claude says; with such a skill, this command spends:

    claude -p /usage --output-format json --no-session-persistence --settings '{"disableAllHooks":true}' --strict-mcp-config

When it fails, routr uses the last `routr statusline` snapshot if there is one, however old (its age is shown), and
unknown capacity otherwise. You do not need `routr statusline`; setup no longer sets it.

## A subscription is left out: "not signed in"

routr asks each harness whether it is signed in before it asks it anything else, and one that is not gets no work:
dispatch lists it under `excluded` with the command to run, doctor says the same, and launch skips it, as setup does
unless one of its extra accounts is signed in. Sign in with that command; the next `routr usage`, dispatch or launch sees it (`routr board`
and `top` show the last answer until then). routr never opens a sign-in
itself, except that guided setup offers to for an extra account you are adding or have listed there, when you say yes. "Did not answer its sign-in check" means the command is missing from PATH or hung.

## Grok Build's usage is "unknown"

routr reads Grok Build's plan usage with `grok usage --json`, in each call. When that fails, the `usage` entry
for Grok Build in `unavailable` has the code, on `dispatch` and `usage` (`routr usage grok` narrows the view
to it, once Grok Build is in your settings), and `routr doctor --verbose` says why on Grok Build's usage line. Run `grok usage --json` yourself:

- It succeeds and prints JSON with `"status": "ok"`, a `usedPercent` of 0 or more and no `partialFailure`: pass `--headroom grok=<share left>`, which is `1 - usedPercent/100`
  (0.9 or 90% when 10% is used; 0 when it is over 100), until routr reads it again.
- It prints a sentence and no JSON (a team that manages its own limits), or the JSON says part of it failed: routr
  has no number to read. Pass `--headroom` from what your team's page shows, or leave Grok Build unknown.
- The command is missing or does not know `usage --json`: install or update Grok Build and put `grok` on PATH.
  routr runs `grok`; the older Cursor CLI is not supported.

## "<name>'s usage has not been read for N h"

`routr dispatch` and `routr usage` warn this when a subscription's usage reader worked before, has not produced a
reading for a day or more, and failed its last try; `routr doctor` lists it too. It is said of a source with an
older reading standing in (Kiro, Claude Code, Codex); a failed Grok Build or Antigravity read is in `unavailable` of
every `dispatch` and `usage` instead. Routing then has unknown
capacity. A harness update can change what routr reads. Run the command in `next`, `routr usage <name>`: it reads now and its `unavailable` entry says why a reading
fails. Until it reads again, pass `--headroom <name>=<share left>` yourself (0.9 or 90%).

## Kiro's usage is "unknown"

Kiro's `/usage` command is slow, so routr runs it in the background about once per working session (and at once
after an update when the last try got no reading), in
the system temp folder, and keeps the reading in `~/.cache/routr/usage/kiro.json`. Each run leaves an empty saved
session in Kiro, which routr deletes with `kiro-cli chat --delete-session`; if that fails, `routr usage kiro` warns
that Kiro kept an empty usage session: remove it from Kiro's saved sessions. Until the first reading lands Kiro is `unknown`, and the row's `note` says why. When a later read fails, the last reading still counts, with its age, until it is a day old.
Run `routr usage kiro` to read it now; if it cannot be read, pass `--headroom kiro=<share left>` yourself (0.9 or 90%).

## Doctor says a harness's registration needs you

`routr doctor` lists a line for Claude Code or Codex when routr could not put its hooks and local MCP entry in
place, or could not check them. The line says what stopped it. routr edits `~/.claude/settings.json` and
`~/.codex/hooks.json` only when it can keep the rest of the file exactly as written, so it leaves alone a file
with a comment, a trailing comma, a key twice, a byte-order mark or a number such as `30.0`, and names the file.
Correct it and run `routr doctor --fix`.

When the line names routr's own record of what it registered, the record is one this version cannot use. Move
it aside as the line says. Then look at the hooks and the `routr` MCP server in the harness's settings: remove
only those that run the routr executable with a `team` command, leave everything else, and run
`routr doctor --fix`.

routr 1.0.0 answered all of these with one sentence, "Routr could not verify the registration." Run the install
command once more (1.0.0 does not update itself, see "Updates" above), and doctor says which it is.

## Team tools answer "Local request unavailable"

routr's team tools in Claude Code or Codex could not show that a call came from the session that holds their
address. (A mistake in the call, such as text that is too long or an id this session has no message for, is
answered with its reason instead. So is a clock that reads earlier than when the session was last seen (try
again once it has caught up), and a team store that is busy or cannot be read, which the shell commands meet
too: `routr doctor --verbose` says whether this project's team can be read.) For a call they cannot place, the
shell commands still work and
have the session's address when run in the project where the session started: `routr team`, `routr inbox`,
`routr message`. One refusal after a resume or a reconnect can pass on the next call. If it
repeats, reconnect routr with `/mcp` in Claude Code (in Codex, run `routr team` once in the session's shell in
the project where it started), or restart the session. `routr doctor --verbose` says whether routr's hooks and local MCP
entry are in place; with hooks missing, Claude Code's tools do not follow a resumed session.

A refusal that says routr's program changed or was removed after the tools started is another case: the
session's tools may still be running the routr from before an update or a reinstall. A routr process started
before the Codex queue update refuses the whole project while a Codex lead's record holds a queue address,
even for Claude Code, until you reconnect or restart that process. The shell commands run the
installed one. The tools use it once the harness starts routr's server again: in Claude Code reconnect routr with
`/mcp`, or restart the session. A server that starts again needs routr installed.
