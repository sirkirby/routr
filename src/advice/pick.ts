// Level + live usage + user config → subscriptions ranked by usable headroom. Pure: no I/O.
// Usable is worked out PER WINDOW and the tightest window counts: what is left, minus the user's reserve. The reserve is
// what routr holds back from workers (for the orchestrator and whatever the user runs outside routr) during the REST of
// the window, so it shrinks as the reset approaches:
// unused capacity expires at the reset, and holding a full reserve on the last day only wastes it.
// A metered account may carry a budget window; without a reading, remaining capacity is unknown.
// The orchestrator chooses; it may know things this cannot (what is already running, what comes next).
import { LEVELS } from "./questions.ts";
import { modelWithEffort, OFF } from "../cli/wording.ts";
import { ACCOUNT_USE } from "../setup/config.ts";
import { poolOrder } from "./shares.ts";

// The account the user's settings send a piece of work to, of `rows` from a dispatch's ranking (all of them, or one
// harness's): the first with room in the first use that has one: first, then normal, then fallback. Room is what the ranking calls
// it: any usable share at all, or a reading that is not known. How far an account runs down is its reserve's to say, so
// little room is no reason to pass it over (issue 265: a lead left 11% unused and ran three workers on a metered seat).
import type { Launches, Share } from "./shares.ts";
import type { RankingRow, Reading } from "../usage/reading.ts";
import type { Config } from "./capacity.ts";
type Ranked = {
  subscription: string; class: string; use: string; reserve: number; hardest_work: string; your_default?: string; your_choice?: string;
  usable: number | null; headroom: number | null; usage: "unknown" | "metered" | "given" | "live"; age_sec: number | null;
  share?: Share; room_at?: string; note?: string;
  windows?: { window: string; used_pct: number; resets_in_h: number | null; left: number; reserve_now: number; usable: number }[];
};
export const accountFor = <T extends Pick<Ranked, "use" | "usable">>(rows: T[]) => {
  const open = rows.filter((r) => r.usable == null || r.usable > 0);
  for (const use of ACCOUNT_USE) { const row = open.find((r) => r.use === use); if (row) return row; }
  return open[0] ?? null;
};

// What is left of something, as a share in whole percents, and never 0 while any is left: rounded to 0, an account with
// 0.4% read as empty and work went to a fallback seat. (The floor under it is floating-point noise: 1 - 0.7 - 0.3.)
const NOISE = 1e-9;
export const leftOf = (x: number) => (x > NOISE ? Math.max(0.01, Math.round(x * 100) / 100) : 0);

// When a window without room has it again if nothing more is used, in epoch seconds: its reset, or before it, once the
// shrinking reserve falls below what is left. Null when it does not say when it resets, or said a time that is past.
// One that reset within the last minute did so after it was read (a dispatch takes seconds): its time stands, so launch
// asks again. A time no date can hold is none: a harness's odd number must not cost the other accounts their ranking.
const roomAgainAt = (w: Reading["windows"][number], reserve: number, nowSec: number) => {
  if (w.resetsAt == null || !(w.resetsAt > nowSec - 60) || !Number.isFinite(new Date(w.resetsAt * 1000 + 1).getTime())) return null;
  const left = 1 - w.usedPct / 100 - NOISE;
  return left > 0 && reserve > 0 && w.windowMin ? Math.max(nowSec, w.resetsAt - (left / reserve) * w.windowMin * 60) : w.resetsAt;
};

export const levelExcludedWhy = (level: string) => `the user does not give it ${level} work`;
// `launches` is pastLaunches' answer (shares.ts), loaded by the caller so this stays pure; without it, metered accounts take no turns.
export function rankSubscriptions(level: string, usage: RankingRow[], c: Config, launches: Launches = null) {
  const ranked: Ranked[] = [], excluded = [];
  for (const [name, s] of Object.entries(c.subscriptions)) {
    if (!s) continue;
    if (s.enabled === false) { excluded.push({ subscription: name, why: OFF.reason(name) }); continue; }
    // A harness that is not signed in cannot take the work; the reading says what to run.
    // So does a harness's own entry that is, here, the login of one of its extra accounts: ranked once, as the account.
    const signedOut = usage.find((p) => p.pool === name && (p.signedIn === false || p.sameAs));
    if (signedOut) { excluded.push({ subscription: name, why: signedOut.note }); continue; }
    if (LEVELS.indexOf(s.hardest_work) < LEVELS.indexOf(level)) { excluded.push({ subscription: name, why: levelExcludedWhy(level) }); continue; }
    const u = usage.find((p) => p.pool === name);
    const live = u?.headroom != null;
    // The class is the shape the harness reported (usage.ts), or the user's `billing` when the harness cannot show it.
    // A number the caller read itself (`--headroom`) is a window and outranks both. With no windows, the user's
    // `billing` wins over what the harness's sign-in status said (an API-key Claude reads `metered`: usage-readings.ts).
    const cls = live ? (u.given ? "included" : u.class ?? "included") : s.billing ?? u?.class ?? "unknown";
    const r2 = (x: number) => Math.round(x * 100) / 100, nowSec = (c.now ?? Date.now()) / 1000;
    const choice = s.by_level?.[level];
    const base = { subscription: name, class: cls, use: s.use ?? "normal", reserve: s.reserve, hardest_work: s.hardest_work,
      ...(s.default_model ? { your_default: modelWithEffort(s.default_model, s.default_effort) } : {}),
      ...(choice ? { your_choice: modelWithEffort(choice.model, choice.effort) } : {}) };
    if (u?.headroom == null) {
      ranked.push({ ...base, usable: null, headroom: null, usage: cls === "metered" ? "metered" : "unknown", age_sec: u?.ageSec ?? null, note: u?.note ?? "remaining capacity is unknown: no usage reading" });
      continue;
    }
    const headroom = u.headroom;
    // One line per window, so the numbers can be checked against the harness's own usage screen. A window whose length
    // is unknown, or whose reset is past, holds the full reserve (past caps: synthetic probes, not seen live).
    const read = (u.windows ?? []).filter((w) => Number.isFinite(w.usedPct)), windows = read.map((w) => {
      const ahead = w.resetsAt != null && w.resetsAt > nowSec && w.windowMin ? Math.min(1, Math.max(0, (w.resetsAt - nowSec) / (w.windowMin * 60))) : 1;
      const left = Math.max(0, 1 - w.usedPct / 100);
      return { window: w.name, used_pct: w.usedPct < 100 ? Math.min(99, Math.round(w.usedPct)) : Math.round(w.usedPct), resets_in_h: w.resetsAt ? Math.round(Math.max(0, w.resetsAt - nowSec) / 360) / 10 : null, left: leftOf(left), reserve_now: r2(s.reserve * ahead), usable: leftOf(left - s.reserve * ahead) };
    });
    const usable = windows.length ? Math.min(...windows.map((w) => w.usable)) : leftOf(headroom - s.reserve);
    // An account shut for its 5-hour window is not used up, and a lead told only that it had no room could leave it for
    // the rest of a session. "room_at": when the last of its empty windows has room again; absent when one does not say.
    const again = read.filter((_, i) => windows[i].usable === 0).map((w) => roomAgainAt(w, s.reserve, nowSec));
    const roomAt = again.length && again.every((at) => at != null) ? Math.max(...again) : null;
    ranked.push({ ...base, usable, headroom: leftOf(headroom), ...(roomAt != null ? { room_at: new Date(Math.ceil(roomAt * 1000) + 1).toISOString() } : {}), ...(windows.length ? { windows } : {}), usage: u.given ? "given" : "live", age_sec: u?.ageSec ?? null,
      // Carry what the harness showed beside the number (Antigravity's pool).
      ...(u?.note ? { note: u.note } : {}) });
  }
  // Each use is a pool of its own, first, then normal, then fallback, in the order poolOrder gives its accounts. An account
  // without room comes after every one that has some, whatever its use: it takes nothing now.
  const harnessOf = (name: string) => c.subscriptions[name]?.harness ?? name;
  const open = ranked.filter((r) => r.usable == null || r.usable > 0), shut = ranked.filter((r) => r.usable === 0);
  // Read at most once, and only when a pool's turns need it.
  let seen: Exclude<Launches, null | (() => unknown)> | undefined;
  const once: Launches = typeof launches === "function" ? () => (seen ??= launches()) : launches;
  const pools = ACCOUNT_USE.map((use) => ({ use, ...poolOrder(open.filter((r) => r.use === use).map((r) => ({ ...r, harness: harnessOf(r.subscription) })), once, c.subscriptions) }));
  for (const pool of pools) for (const [name, share] of Object.entries(pool.share)) open.find((r) => r.subscription === name)!.share = share;
  const ordered = [...pools.flatMap((p) => p.order.map((name) => open.find((r) => r.subscription === name)!)),
    ...ACCOUNT_USE.flatMap((use) => shut.filter((r) => r.use === use))];
  const pool = pools.find((p) => p.order.length), advised = pool?.order[0] ?? null;
  // Candidate lists express permission, not suitability or a ranking. The lead chooses model/effort fit first.
  const candidates = Object.fromEntries(pools.map((p) => [p.use, [...p.order].sort()]));
  const note = !ranked.length ? !Object.keys(c.subscriptions).length ? "no subscriptions are configured: routr setup sets them up"
    : `no eligible subscriptions for ${level} work${excluded.length ? `; ${excluded.map((e) => `${e.subscription}: ${e.why}`).join("; ")}` : ""}`
    : !pool ? `every subscription that takes ${level} work is at its reserve`
    : advisedWhy(level, pool, ordered[0], pools.filter((p) => p !== pool && p.order.length), pools.some((p) => p.unreadable));
  const hours = (at: string) => Math.max(0.1, Math.ceil((Date.parse(at) - (c.now ?? Date.now()) - 1000) / 360e3) / 10);
  const back = ordered.filter((r) => r.room_at).map((r) => `${r.subscription} in ${hours(r.room_at!)} h`);
  const again = back.length ? `. No room now, and room again: ${back.join(", ")}. Ask again then` : "";
  return { advised, candidates, ranked: ordered, excluded, note: `${note.replace(/\.$/, again ? "" : ".")}${again}` };
}

// Why the user's settings put this account first, in a line a lead can repeat: its use, then what decided among the
// accounts that share it, then who comes after.
type Pool = ReturnType<typeof poolOrder> & { use: string };
export const roomOf = (row: Pick<Ranked, "usable">) => (row.usable == null ? "its room is unknown" : `${Math.round(row.usable * 100)}% to use`);
function advisedWhy(level: string, pool: Pool, row: Ranked, later: Pool[], unreadable: boolean) {
  const alone = pool.order.length === 1, room = roomOf(row);
  const n = row.share, turn = n && `its part is ${Math.round(n.target * 100)}% of the launches, and ${n.of ? `it took ${n.launches} of the last ${n.of}` : "routr has made none on them yet"}`;
  const why = alone ? `the only account set to ${pool.use} with room for ${level} work (${room})`
    : pool.due === row.subscription ? `it is metered and its turn has come among the accounts set to ${pool.use} (${turn})`
    : row.usable != null && row.class !== "metered" ? `the most room of the subscriptions set to ${pool.use} (${room})`
    : n ? `the accounts set to ${pool.use} have each had their part of the launches, and it is next in line`
    : `ahead of the others set to ${pool.use} (${room})`;
  const next = pool.order.slice(1).filter((name) => !pool.waiting.includes(name));
  const after = [...(next.length ? [`then ${next.join(", ")}`] : []), ...(pool.waiting.length ? [`then ${pool.waiting.join(", ")}, once no subscription of the same harness set to ${pool.use} has room`] : []), ...later.map((p) => `after those, set to ${p.use}: ${p.order.join(", ")}`)];
  return `Your settings put ${row.subscription} first for ${level} work: ${why}${after.length ? `; ${after.join("; ")}` : ""}.${unreadable ? " Metered accounts take no turns here: routr's ledger could not be read." : ""}`;
}
