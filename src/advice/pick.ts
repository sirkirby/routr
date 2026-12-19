// Level + live usage + user config → subscriptions ranked by usable headroom. Pure: no I/O.
// Usable is worked out PER WINDOW and the tightest window counts: what is left, minus the user's reserve. The reserve is
// what routr holds back from workers (for the orchestrator and whatever the user runs outside routr) during the REST of
// the window, so it shrinks as the reset approaches:
// unused capacity expires at the reset, and holding a full reserve on the last day only wastes it.
// A metered account may carry a budget window; without a reading, remaining capacity is unknown.
// The orchestrator chooses; it may know things this cannot (what is already running, what comes next).
import { LEVELS } from "./questions.ts";
import { modelWithEffort, OFF } from "../cli/wording.ts";
import { SHARE_WINDOW_DAYS, shareView } from "./shares.ts";

// The account the user's settings send a piece of work to, of one harness's `rows` from a dispatch's ranking: the first
// with room among those in normal use, then the first with room among the fallback ones. Room is what the ranking calls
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
  return open.find((r) => r.use !== "fallback") ?? open[0] ?? null;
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
// `launches` is recentLaunches' answer (shares.ts), loaded by the caller so this stays pure; without it, no share.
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
  // Pools with room, most first; then pools without a number; then pools at their reserve.
  const key = (r: Ranked) => (r.usable == null ? -0.5 : r.usable > 0 ? r.usable : -1);
  ranked.sort((x, y) => key(y) - key(x));
  // Capture capacity order before the ratio moves sharers: most_room prefers a normal account with a number,
  // even when a metered account takes a numeric account's earlier slot. Included rows keep their slots.
  const open = ranked.filter((r) => r.usable != null && r.usable > 0), unknown = ranked.filter((r) => r.usable == null);
  const most = open.find((r) => r.use === "normal") ?? open[0];
  // The user's launch ratio orders eligible normal metered accounts among themselves, the account furthest below its
  // target first. It is never a headroom: a share of launches and a share of a usage window are different units.
  const view = shareView(ranked, launches, c.subscriptions), share = view?.unreadable ? null : view;
  if (share) {
    for (const r of ranked) if (share.view[r.subscription]) r.share = share.view[r.subscription];
    const slots = ranked.map((r, i) => (r.share ? i : -1)).filter((i) => i >= 0), byShare = share.order.map((n) => ranked.find((r) => r.subscription === n)!);
    slots.forEach((slot, i) => { ranked[slot] = byShare[i]; });
  }
  // Candidate lists express permission, not suitability or a ranking. The lead chooses model/effort fit first.
  const candidates = Object.fromEntries(["normal", "fallback"].map((use) => [use,
    [...open, ...unknown].filter((r) => r.use === use).map((r) => r.subscription).sort()]));
  const note = !ranked.length ? !Object.keys(c.subscriptions).length ? "no subscriptions are configured: routr setup sets them up"
    : `no eligible subscriptions for ${level} work${excluded.length ? `; ${excluded.map((e) => `${e.subscription}: ${e.why}`).join("; ")}` : ""}`
    : !open.length && !unknown.length ? `every subscription that takes ${level} work is at its reserve`
    : `${open.length ? `${most.subscription} has the most usable headroom among accounts with a number (normal first)` : "remaining capacity is unknown"}.${unknown.length && open.length ? " Remaining capacity is unknown for other accounts." : ""}${share ? ` ${shareNote(share)}` : view?.unreadable ? " Your share is not shown: routr's ledger could not be read." : ""}`;
  const hours = (at: string) => Math.max(0.1, Math.ceil((Date.parse(at) - (c.now ?? Date.now()) - 1000) / 360e3) / 10);
  const back = ranked.filter((r) => r.room_at).map((r) => `${r.subscription} in ${hours(r.room_at!)} h`);
  const shut = back.length ? `. No room now, and room again: ${back.join(", ")}. Ask again then` : "";
  return { most_room: most?.subscription ?? null, ...(share ? { share_due: share.due } : {}), candidates, ranked, excluded, note: `${note.replace(/\.$/, shut ? "" : ".")}${shut}` };
}

// What the ratio says, in a line: who is due and why, or that the launches already match it. The launches counted are
// routr's own on these accounts, whatever class they read as when they were launched.
function shareNote({ due, view }: { due: string | null; view: Record<string, Share> }) {
  const v = Object.values(view)[0], of = v.of, days = `the last ${SHARE_WINDOW_DAYS} days`;
  const weights = Object.entries(view).map(([n, x]) => `${n} ${x.weight}`).join(", ");
  if (!due) return `By your share (${weights}), the ${of} routr launches on these accounts in ${days} match it: none is due.`;
  const d = view[due];
  return `By your share (${weights}), ${due} is due: ${of ? `${d.launches} of the ${of} routr launches on these accounts in ${days}` : `no routr launches on these accounts in ${days}`}, target ${Math.round(d.target * 100)}%.`;
}
