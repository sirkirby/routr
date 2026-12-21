// A terminal for a worker in herdr-core, in a tab of its own when the lead is in the app: which space, which names, and
// what the app is told. The terminal backend opens a worker's terminal here.
import { fields } from "./fields.ts";
import { callHc, client, isAddress, renameTab } from "./hc.ts";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
// hc's names are unique among live terminals, at most 32 of the characters a worker's name uses, and the app's pop-ups
// say them, so a worker's own name comes first. One hc refuses gets one more try with the worker's id: a name used again
// before the last worker's terminal has gone needs that, and a refusal for any other reason refuses again.
const withId = (name: string, id: string) => `${name.slice(0, 23)}-${id.slice(0, 8)}`;

type Lead = { address: string; space: string | null };

// The lead's own terminal: its address, and the app's space it is in (null off the app). Answers `{ code }` with one of
// callHc's codes when hc does not answer for it.
export async function leadTerminal(address: string, run = client) {
  if (!isAddress(address)) return { code: "unreadable" as const };
  const me = await callHc(["get", address, "--json"], run);
  if (!me.ok) return { code: me.code };
  const data = fields(me.data), space = fields(data.labels)["herdr.space"];
  // A name can move between terminals. Unnamed wait uses the inherited address, so never accept an alias here.
  if (data.state !== "live" || data.address !== address) return { code: "unreadable" as const };
  // Only a bounded identifier can reach diagnostics. A malformed label must not silently become an off-app launch.
  if (data.labels != null && (typeof data.labels !== "object" || Array.isArray(data.labels))) return { code: "unreadable" as const };
  // Like a terminal address, an app space id may have a machine prefix.
  if (space !== undefined && !isAddress(space)) return { code: "unreadable" as const };
  const program = fields(data.foreground).name;
  const shell = typeof program === "string" && /^-?(?:sh|bash|zsh|fish|dash|ksh|nu|pwsh|powershell|cmd)(?:\.exe)?$/i.test(program);
  return { lead: { address, space: space ?? null }, shell };
}

// A tab can move without its parent changing. Check both on the worker's first startup reading.
export function placedWith(worker: unknown, lead: Lead) {
  const data = fields(worker);
  return data.parent === lead.address && (fields(data.labels)["herdr.space"] ?? null) === lead.space;
}

// Off the app (no space label) it is still a terminal, listed by `hc ls`. It outlives the lead and types nothing into the
// lead. `labels`: its own, beside the app's. `trying(name)`: told each name before it is asked for.
// Answers `{ terminal, name, tab }`, or `{ code, name }` with one of callHc's codes and what it last asked for.
export async function openTerminal({ name, id, cwd, lead, argv, labels = [], trying = () => {}, run = client, pause = sleep }: {
  name: string; id: string; cwd: string; lead: Lead; argv: string[]; labels?: string[];
  trying?: (terminal: string) => void; run?: typeof client; pause?: typeof sleep }) {
  const tab = lead.space ? `routr-${id}` : null;
  const open = (terminal: string) => { trying(terminal); return callHc(["run", "--bg", "--json", "--name", terminal, "--cwd", cwd, "--parent", lead.address, "--outlive-parent", "--no-notify",
    ...(tab ? ["--label", `herdr.space=${lead.space}`, "--label", `herdr.tab=${tab}`] : []), ...labels.flatMap((l) => ["--label", l]), "--", ...argv], run); };
  let terminal = name, r = await open(terminal);
  if (!r.ok && r.code === "refused") r = await open(terminal = withId(name, id));
  if (!r.ok) return { code: r.code, name: terminal };
  const address = fields(r.data).address;
  if (!isAddress(address)) return { code: "unreadable", name: terminal };
  // The app numbers a tab it did not make. It takes a moment to adopt the terminal; a name that never lands costs only
  // the name, and with no app running there is nothing to name.
  if (tab) for (let i = 0; i < 6; i++) { if (await renameTab(tab, name, run)) break; await pause(300); }
  return { terminal: address, name: terminal, tab };
}
