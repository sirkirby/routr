// Each launch has its own clock. A disappearing agent breaks a run of ready readings, and a
// sighting (even a busy one) breaks a run of missing readings. The caller owns the overall deadline.
const SETTLE_MS = 1500, GONE_GRACE_MS = 5000;
export function paneReadiness(now: () => number) {
  let readySince: number | null = null, goneSince: number | null = null;
  return {
    gone() {
      readySince = null;
      goneSince ??= now();
      return now() - goneSince > GONE_GRACE_MS;
    },
    ready(eligible: boolean) {
      goneSince = null;
      if (!eligible) { readySince = null; return false; }
      readySince ??= now();
      return now() - readySince >= SETTLE_MS;
    },
  };
}
