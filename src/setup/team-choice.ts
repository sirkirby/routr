// Setup fills missing registrations. An explicit disable must survive later
// setup runs, even when removal leaves no registration receipt or switch.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ownRoot } from "../platform/state-files.ts";
import { installationStatus } from "../teams/store.ts";
import { stat } from "./team-files.ts";

// `name`: a lead harness, by its key in the lead table.
const manual = (dir: string, name: string) => join(dir, name + "-manual");

export function rememberDisable(dir: string, name: string) {
  const path = manual(dir, name);
  if (!stat(path)) writeFileSync(path, "", { mode: 0o600, flag: "wx" });
}

// Called before showing the review and again under that harness's installer
// lock. Existing registrations, including interrupted ones, stay independent.
export function registrationDue(name: string) {
  const { dir, recorded } = installationStatus(ownRoot(), name);
  return !recorded && !stat(manual(dir, name)) && !stat(join(dir, name + "-install.json"));
}
