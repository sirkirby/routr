# Quickstart

Start with a small task. In this example, two workers investigate a timeout and the lead compares their findings before anyone changes the code.

## 1. Install routr

Start with at least one supported coding CLI installed and signed in. Follow the [install guide](install.md) for macOS, Linux or Windows. Check the installation in your terminal.

```sh
routr doctor
```

## 2. Choose your settings

If you finished setup in the installer, skip to the next step. Otherwise, run setup in your terminal.

```sh
routr setup
```

Choose a decision model, your subscriptions and the quota you want to keep for yourself. The default, TypeSafe’s Jev, needs a TypeSafe key. You can run Clef Flash locally with Ollama. See [decision models](../../docs/setup.md#2-decision-models).

Review the changes before saving. A key you enter is saved immediately, even if you cancel later.

## 3. Give the lead a plan

If Codex asks you to [review hooks](install.md#review-codex-hooks), do that first. Open a fresh session in your Git project. Type `/routr-orchestrate` followed by your plan, or `$routr-orchestrate` in Codex. You can also ask in plain language. Real workers use your subscriptions.

```
Use routr to orchestrate an investigation into the nightly export timeout. Have one worker trace the failure and another check test coverage. Report the evidence before changing anything.
```

The lead asks routr to size the work and rank eligible accounts. It can accept the suggestion or change the work level, model or effort.

If the first worker finds that retries reset the clock, ask your lead to check whether the tests catch that case.

## 4. Follow the work

In a second terminal in the same project, run the following command.

```sh
routr top
```

Watch which accounts get work. Ask your lead to show you the failing case and the checks that reproduced it.

> **Next** · See how [agents can ask each other questions](teams.md) and [confirm a change mid-task](review.md).
