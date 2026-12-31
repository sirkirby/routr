// One capacity view wherever a command shows ranked subscriptions (dispatch, usage, board): the ranking, the usage that
// could not be read, the readers that stopped working, and what to do next. Callers add what is only theirs.
import { doNext, runNext } from "../cli/next.ts";
import { warning } from "../cli/warnings.ts";
import { levelExcludedWhy, rankSubscriptions, roomOf } from "./pick.ts";
import { staleReaders, usageFailure, usageUnavailable } from "../usage/usage-failure.ts";
import { accountOf, HARNESSES, withFolder } from "../harnesses/harnesses.ts";

import type { RankingRow } from "../usage/reading.ts";
type Ranking = ReturnType<typeof rankSubscriptions>;
type Unavailable = ReturnType<typeof usageUnavailable>;
type Subscription = {
  reserve: number; hardest_work: string; enabled?: boolean; use?: string | null; share?: number | null; billing?: string | null;
  harness?: string; config_dir?: string; default_model?: string | null; default_effort?: string | null;
  by_level?: Partial<Record<string, { model: string; effort?: string | null }>> | null;
};
export type Config = { subscriptions: Partial<Record<string, Subscription>>; now?: number };
type Options = { named?: string | null; configured?: boolean; unavailable?: Unavailable };
export const hasCandidates = (r: Ranking | undefined): r is Ranking => !!r && Object.values(r.candidates).some((names) => names.length > 0);
export const emptyRanking = (note: string) => ({ advised: null, candidates: { first: [], normal: [], fallback: [] }, ranked: [], excluded: [], note });

// The view of `usage` (rows from a read or kept readings) ranked for `level`. `named`: the subscription a named `usage`
// view ranks alone, which never offers a lower level. `configured`: whether routr has any subscription configured,
// when `config` is narrowed to the named one. `unavailable`: entries only the caller knows (a named fresh read that
// failed), merged before the steps are worked out, so their by-hand step is said too. Throws when ranking fails: each
// command says that its own way, with capacityFailure.
// Returns `subscriptions`, `unavailable`, `next` (the capacity steps, which go first in a command's `next`), `stale`,
// each reader that stopped working as `{ pool, warning, retry }`: its warning, and the step to try it again, and
// `idle`, each account that is on in the settings and gets no work (below), in the words doctor's steps use.
export function capacityView(level: string, usage: RankingRow[], config: Config, launches: Parameters<typeof rankSubscriptions>[3] = null, { named = null, configured = Object.keys(config.subscriptions).length > 0, unavailable: extra = [] }: Options = {}) {
  const ranking = rankSubscriptions(level, usage, config, launches);
  // Ranked alone, an account is first of nothing: which one the settings put first takes all of them.
  const subscriptions = named && ranking.advised ? { ...ranking, advised: null, note: `${named}, seen alone: ${roomOf(ranking.ranked[0])} for ${level} work. routr usage without a name shows the order the user's settings give their accounts.` } : ranking;
  const unavailable = usageUnavailable(usage).filter((u) => !subscriptions.excluded.some((e) => e.subscription === u.subscription));
  for (const u of extra) if (!unavailable.some((x) => x.subscription === u.subscription)) unavailable.push(u);
  const stale = staleReaders(usage, config).map((s) => ({ ...s, retry: runNext(`Try reading ${s.pool}'s usage again.`, ["routr", "usage", s.pool]) }));
  return { subscriptions, unavailable, next: capacityNext(subscriptions, unavailable, level, configured, named, config), stale, idle: idleAccounts(usage, config) };
}

// An account that is on in the settings and is not signed in (or whose harness does not answer) gets no work, and
// the ranking goes on to the next one: without this nothing in an answer says the person's account has dropped out,
// and a harness signs a person out on its own after some days. One entry each: `warning` for a command's
// `warnings`, `tell` for the first of its steps, since only the lead can tell the person. The reason is the
// sign-in gate's own: what to run, with an extra account's folder, or that the harness did not answer its check,
// which may be nothing to do with sign-in. So the step says the reason and no more; what to do with the work is
// the capacity steps' to say.
function idleAccounts(usage: RankingRow[], config: Config) {
  return usage.flatMap((p) => p.signedIn === false && config.subscriptions[p.pool] && config.subscriptions[p.pool]!.enabled !== false ? [{
    subscription: p.pool,
    warning: warning("account_idle", `${p.pool} is set up in routr but gets no work: ${p.note}`),
    tell: doNext(`Tell the user, once in this session: ${p.pool} is set up in routr but gets no work (${p.note}). routr doctor checks it again`),
  }] : []);
}
// The words a headline adds for them.
export const idleHeadline = (idle: { subscription: string }[]) => (idle.length ? `; ${idle.map((i) => i.subscription).join(", ")} set up but getting no work (see warnings)` : "");

// What a command says when ranking failed: its `unavailable` entry (with the command's own `why`, if it has one) and
// the step to read capacity by hand.
export function capacityFailure(why = usageFailure("internal_error").why) {
  return { failure: { part: "usage", subscription: null, source: "routr", ...usageFailure("internal_error"), why }, next: doNext("Read capacity yourself before choosing an account") };
}

function capacityNext(r: Ranking, unavailable: Unavailable, level: string, configured: boolean, named: string | null, config: Config) {
  const steps = [];
  if (!configured) steps.push(doNext("Tell the user routr is not set up (routr setup), and ask which subscription to use meanwhile"));
  else if (!r.ranked.length) steps.push(doNext(level !== "basic" && !named && r.excluded.some((e) => e.why === levelExcludedWhy(level))
    ? "Hold the work, or choose a lower level and refresh with routr usage --level, or ask the user"
    : "Hold the work, use an eligible subscription for this run, or ask the user; the exclusions explain what fixes eligibility"));
  else if (!hasCandidates(r)) steps.push(doNext(`Hold the work or ask the user: every subscription that takes ${level} work is at its reserve`));
  for (const u of unavailable.filter((u) => u.part === "usage")) {
    // Each harness's own words for reading it by hand: shared by reader diagnostics and these steps, never tucked into a ranked row's note.
    // An extra account's are its harness's, with its folder and its own name.
    const a = accountOf(u.subscription, config), h = a?.kind ?? u.subscription;
    const byHand = Object.hasOwn(HARNESSES, h) ? HARNESSES[h as keyof typeof HARNESSES].usage.byHand(u.subscription) : null;
    if (u.code === "command_shadowed") steps.push(doNext("Rename or remove your own usage skill or command, or pass --headroom from a number you already have", `--headroom ${u.subscription}=<share left>`));
    else if (byHand) steps.push(doNext(`Read ${u.subscription}'s usage by hand${a ? ` ${withFolder(a)}` : ""}: ${byHand}`, `--headroom ${u.subscription}=<share left>`));
  }
  return steps;
}
