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

export type Share = { weight: number; target: number; used_pct: number; left: number; launches: number; of: number };
export type Pooled = { subscription: string; harness: string; class: string; usable: number | null };

// The accounts of one pool (same use, room or room unknown) in the order the user's settings give them, pure.
//   Subscriptions: most room first, then those whose room is unknown.
//   Metered accounts: a turn each time one is below its part of the last round of launches, the furthest below first. One whose own
//   harness has a subscription in the pool waits behind the others: the same models run on capacity already paid for.
// A round is as many launches as the weights add up to, so in one each account can take exactly its part. Only the launches
// of the round this one completes are looked at. A longer count has to be caught up on: over seven days, an account just
// given the same use as two busy ones took the next 28 launches of a simulated 60, and with launches days apart the
// parts came out wrong, since the count ran empty between them.
// `share`: each turn-taker's part, in the shape of a usage window: the percent of these launches it took (used_pct) and how
// far below its target it is (left). A subscription counts as 1 in the ratio; `share` weighs metered accounts only.
// `due`: the metered account whose turn it is, or null. `waiting`: those behind their own harness's subscription. `unreadable`: turns would apply, but the ledger cannot be read.
export function poolOrder(pool: Pooled[], launches: Launches, subscriptions: Partial<Record<string, { share?: number | null }>>): { order: string[]; share: Record<string, Share>; due: string | null; waiting: string[]; unreadable?: true } {
  const byRoom = [...pool].sort((a, b) => (b.usable ?? -1) - (a.usable ?? -1));
  const plans = byRoom.filter((r) => r.class !== "metered"), waits = (r: Pooled) => plans.some((p) => p.harness === r.harness);
  const metered = byRoom.filter((r) => r.class === "metered"), takers = metered.filter((r) => !waits(r)), behind = metered.filter(waits);
  const names = (rows: Pooled[]) => rows.map((r) => r.subscription), plain = { order: names([...plans, ...takers, ...behind]), share: {}, due: null, waiting: names(behind) };
  const sharing = [...plans, ...takers];
  if (!takers.length || sharing.length < 2 || !launches) return plain;
  // The launches may come as a function (pastLaunches itself): the ledger is then read only now, when turns apply.
  if (typeof launches === "function") launches = launches();
  if (launches.unreadable) return { ...plain, unreadable: true };
  const weight = (r: Pooled) => (r.class === "metered" ? subscriptions[r.subscription]?.share ?? 1 : 1);
  const total = sharing.reduce((n, r) => n + weight(r), 0);
  const round = launches.names.filter((name) => sharing.some((r) => r.subscription === name)).slice(1 - total), of = round.length;
  const ran = (r: Pooled) => round.filter((name) => name === r.subscription).length;
  // As with an account's room, a part too small to show in whole percents is shown as 1%: it is not none.
  const r2 = (x: number) => (x > 0 ? Math.max(0.01, Math.round(x * 100) / 100) : 0);
  // How far below its target, compared in whole numbers: weight/total − n/of over the common denominator total·of.
  // Floating point would break exact ties. With no launches yet the weight alone decides, and a subscription goes first.
  const below = (r: Pooled) => Math.max(0, of ? weight(r) * of - ran(r) * total : plans.length ? 0 : weight(r));
  const share = Object.fromEntries(takers.map((r) => {
    const target = weight(r) / total, used = of ? ran(r) / of : 0;
    return [r.subscription, { weight: weight(r), target: r2(target), used_pct: Math.round(used * 100), left: r2(target - used), launches: ran(r), of }];
  }));
  const turns = [...takers].sort((a, b) => below(b) - below(a) || weight(b) - weight(a) || a.subscription.localeCompare(b.subscription));
  const due = turns.filter((r) => below(r) > 0), rest = turns.filter((r) => !below(r));
  return { order: names([...due, ...plans, ...rest, ...behind]), share, due: due[0]?.subscription ?? null, waiting: names(behind) };
}
