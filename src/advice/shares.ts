// The order among accounts the user gave the same use, and the turns metered ones take in it.
// A subscription's room says when it should be next: what it has left is lost at its reset, and as it is used another
// one has more. A metered account has no such number (or a budget, which is not capacity that expires), so sorted by room
// it would come last for as long as any subscription had some. It takes turns by launches instead: an even part of the
// launches on these accounts, or the part its `share` gives it.
// Advice only: the lead still chooses model and effort fit first, and nothing here enforces the order.
// The ledger counts every launch that took its task or was left ready with no task. Launches before the ledger held them
// live in the old history folder, which no reader uses.
import { DATA_DIR } from "../platform/state-files.ts";
import { join } from "node:path";
import { read, SUBSCRIPTION } from "../ledger/ledger.ts";
import { launchesWithin } from "../ledger/assessment.ts";

// The account of every launch routr made, oldest first. `unreadable` when the ledger cannot be read: the caller
// gives no turns then, since launches it cannot see are not none.
export type Launched = { names: string[]; unreadable?: boolean };
export type Launches = Launched | (() => Launched) | null;
export function pastLaunches({ home, ledger = join(DATA_DIR(home), "ledger.jsonl"), now, rows }: { home?: string; ledger?: string; now?: number; rows?: unknown[] | null } = {}): Launched {
  try { if (rows === undefined) rows = read(ledger); } catch { rows = null; }
  return launchNames(rows ? launchesWithin(rows, { now, days: Infinity }) : null);
}
export const launchNames = (launches: { chose?: { subscription?: unknown } }[] | null): Launched => (launches
  ? { names: launches.map((r) => r.chose?.subscription).filter((name): name is string => typeof name === "string" && SUBSCRIPTION.test(name)) }
  : { names: [], unreadable: true });

export type Share = { weight: number; target: number; behind: number };
// The most launches an account can be behind its part, or ahead of it.
const MOST_BEHIND = 3;
export type Pooled = { subscription: string; harness: string; class: string; usable: number | null };

// The accounts of one pool (same use, room or room unknown) in the order the user's settings give them, pure.
//   Subscriptions: most room first, then those whose room is unknown.
//   Metered accounts: a turn each time one is further behind its part of the launches than the subscriptions, counted
//   together, are behind theirs, the furthest behind first. One whose own
//   harness has a subscription in the pool waits behind the others: the same models run on capacity already paid for.
// Every launch on these accounts gives each of them its part of one, and takes one from the account it ran on. What is
// left is how many launches an account is behind. It stops at MOST_BEHIND, so an account just given this use is not owed
// all it missed: counted over seven days, one beside two busy subscriptions was due for the next 28 launches in a
// simulation. A shorter count forgets who was skipped when a lead dispatches several pieces at once, and one of three
// equal accounts then got nothing. Three launches keep parts within about
// two points with up to four at once. The subscriptions' own balance is what keeps metered accounts from passing
// them over for good when many start together.
// `share`: each turn-taker's part (`target`), and how many launches it is `behind` it (below 0: ahead). A subscription
// counts as 1 in the ratio; `share` weighs metered accounts only.
// `due`: the metered account whose turn it is, or null. `waiting`: those behind their own harness's subscription. `unreadable`: turns would apply, but the ledger cannot be read.
export function poolOrder(pool: Pooled[], launches: Launches, subscriptions: Partial<Record<string, { share?: number | null }>>): { order: string[]; share: Record<string, Share>; due: string | null; waiting: string[]; unreadable?: true } {
  const byRoom = [...pool].sort((a, b) => (b.usable ?? -1) - (a.usable ?? -1));
  const plans = byRoom.filter((r) => r.class !== "metered"), waits = (r: Pooled) => plans.some((p) => p.harness === r.harness);
  const metered = byRoom.filter((r) => r.class === "metered"), takers = metered.filter((r) => !waits(r)), waiting = metered.filter(waits);
  const names = (rows: Pooled[]) => rows.map((r) => r.subscription), plain = { order: names([...plans, ...takers, ...waiting]), share: {}, due: null, waiting: names(waiting) };
  const sharing = [...plans, ...takers];
  if (!takers.length || sharing.length < 2 || !launches) return plain;
  // The launches may come as a function (pastLaunches itself): the ledger is then read only now, when turns apply.
  if (typeof launches === "function") launches = launches();
  if (launches.unreadable) return { ...plain, unreadable: true };
  const weight = (r: Pooled) => (r.class === "metered" ? subscriptions[r.subscription]?.share ?? 1 : 1);
  const total = sharing.reduce((n, r) => n + weight(r), 0);
  // In whole numbers, `total` for one launch: floating point would break exact ties.
  const most = MOST_BEHIND * total, held = (n: number) => Math.max(-most, Math.min(most, n));
  const owed = new Map(takers.map((r) => [r.subscription, 0])), plan = new Set(plans.map((r) => r.subscription));
  let owedPlans = 0;
  for (const name of launches.names) if (owed.has(name) || plan.has(name)) {
    for (const r of takers) owed.set(r.subscription, held(owed.get(r.subscription)! + weight(r) - (r.subscription === name ? total : 0)));
    owedPlans = held(owedPlans + plans.length - (plan.has(name) ? total : 0));
  }
  const behind = (r: Pooled) => owed.get(r.subscription)!, last = new Map(launches.names.map((name, i) => [name, i]));
  // As with an account's room, a part or a debt too small to show in two decimals is shown as 0.01: it is not none.
  const r2 = (x: number) => (x > 0 ? Math.max(0.01, Math.round(x * 100) / 100) : Math.round(x * 100) / 100 + 0);
  const share = Object.fromEntries(takers.map((r) => [r.subscription, { weight: weight(r), target: r2(weight(r) / total), behind: r2(behind(r) / total) }]));
  // A tie goes to the larger weight, then to the one that has waited longest. At the limit the wait comes first: what each
  // is behind beyond it is not kept, and by weight a small share never got a turn when eight started at once.
  const wait = (a: Pooled, b: Pooled) => (last.get(a.subscription) ?? -1) - (last.get(b.subscription) ?? -1);
  const turns = [...takers].sort((a, b) => behind(b) - behind(a) || (behind(a) === most ? wait(a, b) : 0) || weight(b) - weight(a) || wait(a, b) || a.subscription.localeCompare(b.subscription));
  const isDue = (r: Pooled) => (plans.length ? behind(r) > owedPlans : behind(r) > 0), due = turns.filter(isDue), rest = turns.filter((r) => !isDue(r));
  return { order: names([...due, ...plans, ...rest, ...waiting]), share, due: due[0]?.subscription ?? null, waiting: names(waiting) };
}
