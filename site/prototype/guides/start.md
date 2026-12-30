# Quickstart

Give a coding agent a task, follow its workers, then ask it to show you the result. You can do all three in an ordinary terminal.

## 1. Install routr

Start with at least one supported CLI installed and signed in. Use the [install guide](install.md) for macOS, Linux or Windows. If you already have routr, check your setup.

```sh
routr doctor
```

For this walkthrough, use Claude Code or Codex as your lead. You can use other harnesses for orchestration, but these two can also lead a local team.

## 2. Choose your settings

```sh
routr setup
```

The interactive installer opens this for you. Choose a decision model, your subscriptions and the quota you want to keep for yourself. The default, TypeSafe’s Jev, needs a TypeSafe key. You can run Clef Flash locally with Ollama. See [decision models](../../../docs/setup.md#2-decision-models).

> First and full setup can add user hooks and a routr MCP server for enabled, signed-in default Claude Code and Codex accounts. Review the proposed changes before saving. **Skip teams this time** defers registration. A key you enter is saved immediately, even if you cancel later.

## 3. Give the lead a plan

Open a fresh session in a Git project. In Codex, review the four routr hooks in `/hooks`, decide whether to trust them and start fresh after setup. Start with a task you can check. For example, in a project with an export job, ask in plain language.

```
Use routr to investigate the nightly export timeout. Have one worker trace the failure and another check test coverage. Report the evidence before changing anything.
```

You can also put your plan after `/routr-orchestrate` or, in Codex, `$routr-orchestrate`. Real workers use the subscriptions you selected.

## 4. Follow the work

In a second terminal, in the same project, run the following command.

```sh
routr top
```

Watch which accounts get work. Your lead can answer questions from [team workers](teams.md), verify the findings and record what happened. Ask for the failing case and the checks that reproduced it.
