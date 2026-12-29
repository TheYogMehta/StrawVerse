const test = require("node:test");
const assert = require("node:assert/strict");
const { createRateLimiter } = require("../rateLimit");

test("allows up to the limit, then refuses with retryAfter", () => {
  let t = 0;
  const rl = createRateLimiter({ limit: 3, windowMs: 60000, now: () => t });
  assert.equal(rl.hit("a").ok, true);
  rl.hit("a");
  assert.equal(rl.hit("a").ok, true);
  const r = rl.hit("a");
  assert.equal(r.ok, false);
  assert.equal(r.retryAfterSec, 60);
  assert.equal(rl.hit("b").ok, true);
});

test("cost counts extra", () => {
  const rl = createRateLimiter({ limit: 3, windowMs: 60000, now: () => 0 });
  assert.equal(rl.hit("a", 3).ok, true);
  assert.equal(rl.hit("a").ok, false);
});

test("window resets and old keys are swept", () => {
  let t = 0;
  const rl = createRateLimiter({ limit: 1, windowMs: 1000, now: () => t });
  rl.hit("a");
  rl.hit("b");
  assert.equal(rl.size(), 2);
  t = 1001;
  assert.equal(rl.hit("a").ok, true);
  assert.equal(rl.size(), 1);
});
