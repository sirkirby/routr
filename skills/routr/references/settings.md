# routr settings

Read this when the user asks to change a setting ("switch Cursor to another model", "stop using Antigravity", "hold
back more of Claude"), or asks what one means. Change it with its flag. A setting that has no flag is a line in
`~/.config/routr/config.json`: show the user the line and where it goes, and change it only with their yes.

First read what is set now:

    routr setup --show

It prints the settings as routr reads them, as JSON, asks no harness and changes nothing. Then run `routr setup --yes`
with the flag for what they asked, and tell them what changed: the output lists it. A flag can be repeated and
combined with others in one run.

| The user wants to… | Run |
|---|---|
| change the everyday model on a subscription | `routr setup --yes --model cursor=<id>`, an id from the harness's list (`routr doctor` prints it; Claude Code also takes a model's full name) |
| change the everyday effort | `routr setup --yes --effort codex=high`, a level that harness takes for that model; Kiro's `auto` leaves it to the model |
| change the hardest work a subscription may take | `routr setup --yes --hardest cursor=strong` (`basic`, `standard` or `strong`) |
| change how much routr holds back | `routr setup --yes --reserve claude=25%` (a share: 0.25 or 25%; 0% holds nothing back) |
| stop using a subscription, keeping its settings | `routr setup --yes --disable agy` |
| use it again | `routr setup --yes --enable agy` |
| add a harness installed since | `routr setup --yes`: it adds every harness that is installed and signed in |
| use a funded account for everyday work | `routr setup --yes --use codex=normal` |
| keep an account for fallback | `routr setup --yes --use codex=fallback` |
| split launches between normal metered accounts, or stop | `routr setup --yes --share claude=3 --share codex=1` / `routr setup --yes --share claude=off` |
| get early builds, or stop | `routr setup --yes --channel beta` / `routr setup --yes --channel stable` |
| set the ordered decision models | `routr setup --yes --decision typesafe,cloudflare:clef-flash`; the user then stores a key with `routr key set <provider>` in their own terminal (`setup.md`, step 2) |
| share anonymous outcomes, or stop | `routr telemetry on` / `routr telemetry off`: only when the user says so |
| export OpenTelemetry to their endpoint, or stop | `routr setup --yes --otel-endpoint <url>` / `routr setup --yes --otel-off`: only when the person asks ("OpenTelemetry export" below) |
| add another Claude Code or Codex account, or remove one | "Another account of the same harness" below |

A flag routr cannot apply fails with the reason and changes nothing: a model the harness does not list (Claude Code
excepted), an effort it does not take for that model, a harness that is not signed in (the error says what to run).
A subscription that is turned off keeps every setting and gets no work until it is on again. `routr doctor` flags a
setting that is missing or invalid, with the command that fixes it.

## What each setting means

Every value is the user's preference. None describes a model.

- **`reserve`:** the share of a subscription routr never hands to workers, so the lead and anything the user runs
  outside routr still have room.
- **`hardest_work`:** the hardest work routr may send to a subscription. `basic`: rote or well-specified work.
  `standard`: the worker must find something out or choose an approach. `strong`: a wrong or shallow result would be
  expensive and hard to notice.
- **`default_model` and `default_effort`:** the user's everyday model on that harness. The lead starts from it and
  moves up or down with the work. With none set, the lead picks from the harness's list each time. doctor warns when
  the harness no longer offers it; it cannot check a Claude Code model given by its full name.
- **`use`:** `normal` or `fallback`; unset means normal. Normal accounts are considered first for the work.
  A fallback account is considered when none of them suitably takes it.
- **`billing`:** `included` or `metered`, to set only when the harness cannot show which it is. routr detects a seat
  paid per use from the harness's own answers. For a Claude seat that shows no usage windows and that routr does not
  recognise, the advice says "no usage windows" and doctor lists a step: set `"billing": "metered"` for it, or
  `"billing": "included"` when the seat has a quota. It has no flag: it is a line under that subscription.
- **`share`:** a whole number from 1 to 99, an account's weight in the user's ratio of launches between normal
  metered accounts that have room: `claude` 3 and `codex` 1 is about three workers on Claude for every one on Codex.
  It needs at least two such accounts. The advice names the account below its share (`share_due`); the lead still
  chooses by fit first.
- **`prefer`:** the user's standing preference for a kind of work (`implement`, `debug`, `refactor`, `review`,
  `research`, `test_writing`, `docs`), such as `"research": "strong"`. Shown to agents as advice, never forced. No flag.
- **`sure_at`, `risk_above`, `fallback_level`, `cause_repeat_days`:** leave at their defaults unless the user asks.
  No flags.
- **`auto_update`** (on by default; no flag): routr checks for a new release in the background, at most once a day, and uses
  it from the next run. Off, the user updates by hand with `routr update`, and `routr update --check` looks.
- **`update_channel`** (`stable` by default): `beta` also takes beta and release-candidate builds. Going back to
  `stable` never installs an older version by itself: the user stays where they are until a stable release is newer,
  or runs `routr update --force`.

## Another account of the same harness

Claude Code and Codex can each have more than one account, each signed in from its own folder.

- **You never sign in for the user.** Add an account they have already signed in to with
  `routr setup --yes --account claude-work=~/.claude-work`. routr checks that folder's sign-in and refuses until it is
  signed in, saying what the user runs.
- **A person can do all of it in the guided screen** (`routr setup`, then Subscriptions, then "+ Add another …
  account"), sign-in included.
- **Have the user open the harness in that folder once** and answer its first screens, or a worker stops at them:
  `CLAUDE_CONFIG_DIR=<folder> claude --dangerously-skip-permissions`. Then run `routr skill install`, which links
  routr's skills into the account's folder.
- **It is then a subscription of its own,** named `<harness>-<name>` (`claude-work`), with its harness's settings
  until it is given its own by the same flags (`--reserve claude-work=10%`, `--use claude-work=fallback`,
  `--hardest`, `--model`, `--effort`, `--share`, `--enable`, `--disable`).
- **Remove it** with `routr setup --yes --remove-account <name>`. Its folder and sign-in stay as they are.

## OpenTelemetry export

Separate from anonymous telemetry. Never turn it on unasked.

- **On:** `routr setup --yes --otel-endpoint <url>`, with the person's own endpoint: HTTPS, or HTTP on loopback,
  with no user name, password or query in it.
- **Headers:** the person sets them, in their own terminal, with `routr key set otel-headers`. Do not ask for a
  header value or pass one through this conversation.
- **Off:** `routr setup --yes --otel-off`. `OTEL_SDK_DISABLED=true` or `ROUTR_OTEL=0` also keep it off.
- **What it sends:** traces, logs and a subscription headroom gauge, with repository names, relative paths and ids
  in them; never a brief, a report or a secret. `routr doctor` and `routr setup --show` report whether it is on.
