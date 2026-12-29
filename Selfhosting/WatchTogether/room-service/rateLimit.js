// Fixed-window counter per key. Keys (client IPs) live only in memory and are
// dropped as soon as their window has passed.
function createRateLimiter({ limit, windowMs, now = Date.now }) {
  const entries = new Map();
  let lastSweep = -Infinity;

  function sweep(t) {
    if (t - lastSweep < 1000) return;
    lastSweep = t;
    for (const [key, entry] of entries) {
      if (entry.resetAt <= t) entries.delete(key);
    }
  }

  function hit(key, cost = 1) {
    const t = now();
    sweep(t);
    let entry = entries.get(key);
    if (!entry) {
      entry = { count: 0, resetAt: t + windowMs };
      entries.set(key, entry);
    }
    if (entry.count + cost > limit) {
      return { ok: false, retryAfterSec: Math.ceil((entry.resetAt - t) / 1000) };
    }
    entry.count += cost;
    return { ok: true, retryAfterSec: 0 };
  }

  return { hit, size: () => entries.size };
}

module.exports = { createRateLimiter };
