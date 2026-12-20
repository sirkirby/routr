// The ids routr had for a harness before its current one, and the one place an old id is spelled. Settings, ledger
// rows, worker records, saved advice and kept readings written before a rename still hold the old id: each is read
// through currentHarnessId at the one place it is read, and nothing is rewritten for it but the settings file, by
// setup. A name a person or an agent types is never read through it: an old id typed is a name routr does not know.
// Imports nothing, so reading a worker record for help never loads the harness registry.
//   cursor: the id while the harness was the Cursor CLI, which Grok Build is replacing (2026-12).
const FORMER = { cursor: "grok" };
export function currentHarnessId(name: string): string;
export function currentHarnessId(name: unknown): unknown;
export function currentHarnessId(name: unknown) { return (typeof name === "string" && Object.hasOwn(FORMER, name) ? FORMER[name as keyof typeof FORMER] : name); }
export const formerHarnessIds = () => Object.keys(FORMER);
// A name a harness had before is stored data's, read as the current one, and never a name routr takes where it is
// typed: a row recorded under it would be read back as the harness's.
export const formerName = (name: string) => formerHarnessIds().includes(name);

// Only the absence of every account field can mean a worker uses the ambient login.
export function completeAccount(w: Record<string, unknown>) {
  return w.subscription === undefined
    ? w.config_dir === undefined && w.default_folder === undefined
    : typeof w.subscription === "string" && !!w.subscription.trim() && typeof w.config_dir === "string" && !!w.config_dir.trim();
}
