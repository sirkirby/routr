// Setup fills missing registrations. An explicit disable must survive later
// setup runs, even when removal leaves no registration receipt or switch.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { installationStatus } from "../teams/store.ts";
import { stat } from "./team-files.ts";

type Harness = "claude" | "codex";
const manual = (dir: string, name: Harness) => join(dir, name + "-manual");

export function rememberDisable(dir: string, name: Harness) {
  const path = manual(dir, name);
  if (!stat(path)) writeFileSync(path, "", { mode: 0o600, flag: "wx" });
}

// Called before showing the review and again under that harness's installer
// lock. Existing registrations, including interrupted ones, stay independent.
export function registrationDue(name: Harness) {
  const { dir, recorded } = installationStatus(undefined, name);
  return !recorded && !stat(manual(dir, name)) && !stat(join(dir, name + "-install.json"));
}
