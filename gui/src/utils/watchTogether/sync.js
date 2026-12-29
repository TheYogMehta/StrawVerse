// What a guest's player should do after a host tick.
export const DRIFT_SEC = 2;
export const SEEK_COOLDOWN_MS = 3000;
export const MAX_LEAD_SEC = 10;
const RECENT_SEEK_MS = 15000;

// host: {t, playing}; local: {t, paused, at, speed?} from our last mpv report, or null.
// lead: seconds we aim past the host, learned from how much the last seek cost.
export function planSync({ host, local, now, lastSeekAt, lead = 0 }) {
  if (!local) return {};
  const plan = {};
  if (host.playing === local.paused) plan.pause = !host.playing;
  const ours =
    local.t +
    (local.paused
      ? 0
      : (Math.max(0, now - local.at) / 1000) * (local.speed || 1));
  const behind = host.t - ours;
  if (Math.abs(behind) > DRIFT_SEC && now - lastSeekAt >= SEEK_COOLDOWN_MS) {
    // Still off right after a seek: that seek's buffering cost is the error.
    const next =
      now - lastSeekAt < RECENT_SEEK_MS
        ? Math.min(MAX_LEAD_SEC, Math.max(0, lead + behind))
        : lead;
    plan.seek = host.t + (host.playing ? next : 0);
    plan.lead = next;
  }
  return plan;
}
