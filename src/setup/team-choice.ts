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
export function teamState(name: string) {
  const { dir, recorded, enabled } = installationStatus(ownRoot(), name);
  // A later enable leaves the remembered disable in place. The live switch wins.
  if (enabled) return "on";
  // A receipt or a switch file with participation off is a registration or a removal that stopped part-way: a
  // finished removal deletes both. The harness's own team command resumes it, so setup changes nothing for it.
  if (recorded || stat(join(dir, name + "-install.json"))) return "needs attention";
  return stat(manual(dir, name)) ? "off" : "not registered yet";
}

export function registrationDue(name: string) {
  return teamState(name) === "not registered yet";
}
