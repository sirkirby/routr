# Quickstart

Give your lead a small investigation. In this example, two workers track down a timeout and compare what they find before anyone changes the code.

> This walkthrough previews messaging that’s still in development. The [installer](install.md) downloads the stable release. Check [release notes](../../../CHANGELOG.md) for what your version supports.

## 1. Install routr

Start with at least one supported coding CLI installed and signed in. Follow the [install guide](install.md) for macOS, Linux or Windows. Check the installation in your terminal.

```sh
routr doctor
```

## 2. Choose your settings

```sh
routr setup
```

The interactive installer opens this for you. Choose a decision model, your subscriptions and the quota you want to keep for yourself. The default, TypeSafe’s Jev, needs a TypeSafe key. You can run Clef Flash locally with Ollama. See [decision models](../../../docs/setup.md#2-decision-models).

Review the changes before saving. A key you enter is saved immediately, even if you cancel later.

## 3. Give the lead a plan

Start or resume a session in a Git project. Claude Code and Codex are recommended, and any supported harness can lead. Give it a small task you can check. Real workers use your subscriptions.

```
You are the orchestrator. Investigate the nightly export timeout. Have one worker trace the failure and another check test coverage. Let them share the failing test case. Report the evidence before changing anything.
```

The lead asks routr to size the work and rank eligible accounts. It can accept the suggestion or change the work level, model or effort.

If the first worker finds that retries reset the clock, it can send the failing case to the test writer. If the intended timeout is unclear, either worker can ask the lead. [See how agents coordinate](teams.md).

## 4. Follow the work

In a second terminal in the same project, run the following command.

```sh
routr top
```

Watch which accounts get work. Ask your lead to show you the failing case and the checks that reproduced it. If the requirements change, [steer the workers and check their replies](review.md).
