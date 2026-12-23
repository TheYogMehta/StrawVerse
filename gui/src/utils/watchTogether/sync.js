// What a guest's player should do after a host tick.
export const DRIFT_SEC = 2;
export const SEEK_COOLDOWN_MS = 3000;

// host: {t, playing}; local: {t, paused, at} from our last mpv report, or null.
export function planSync({ host, local, now, lastSeekAt }) {
  if (!local) return {};
  const plan = {};
  if (host.playing === local.paused) plan.pause = !host.playing;
  const ours =
    local.t + (local.paused ? 0 : Math.max(0, now - local.at) / 1000);
  if (
    Math.abs(ours - host.t) > DRIFT_SEC &&
    now - lastSeekAt >= SEEK_COOLDOWN_MS
  ) {
    plan.seek = host.t;
  }
  return plan;
}
