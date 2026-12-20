---
name: routr-structure
description: Use when placing, moving or splitting Routr source modules or changing cross-domain imports. Covers lazy loading, embedded files, and verification that must follow the code.
---

# Restructure Routr

Start with the [source map](../../../CONTRIBUTING.md#source-map) and the project rules. Trace one command from its table entry to the behavior being moved. Find the other callers of that behavior, including the detached sender and worker runners where applicable.

## Choose the owner

Keep the decision with the module that knows the fact. For example, shared worker reply classification belongs beside the worker interface, so a pane adapter can use it without loading a headless holder. Put harness-specific interpretation behind the registry. Keep command presentation out of both.

Before introducing a shared module, identify the callers that should agree and the details each should be free to change. Preserve the existing interface when only moving files. Separate mechanical moves from changes in behavior.

## Follow the dependencies

- Search tracked files for the old relative path and basename. Check constructed paths, imports in child-process fixture strings, source inventories, smoke scripts, code ownership, version stamping and embedded text imports. Check paths from the new directory in both source and compiled execution.
- Keep the private package's `main` field pointed at the CLI. Source launchers use the checkout directory.
  After a move, run `bun --no-env-file /absolute/path/to/checkout --version` from another folder and verify
  that background commands use the same entry.
- Keep fast paths small. Follow static imports and re-exports from help, statusline and global argument parsing. A lazy import protects startup only if another static path does not already reach the same implementation.
- Type the normalized result and verify its actual producer. Preserve runtime checks for unknown inputs and older stored records. Try a deliberately wrong field or missing adapter in a negative type test.
- For a source inventory or guarantee test, prove it sees the moved file. Keep its negative control. A green scan that visited fewer files can hide lost coverage.

Use strict TypeScript for every production module. Run `bun run adoption` and check the module and declaration counts in the affected domains. Confirm that a moved implementation is still included in strict checking.

Run the affected behavior tests and the [project checks](../../../CONTRIBUTING.md#tests). For entrypoint or embedded path changes, compile to a temporary directory and compare help with the base in a scratch home with updates disabled. Report what ran, what stayed unverified and whether a shipped guide needs updating.
