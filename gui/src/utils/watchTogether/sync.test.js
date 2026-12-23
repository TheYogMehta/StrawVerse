import test from "node:test";
import assert from "node:assert/strict";
import { planSync, DRIFT_SEC, SEEK_COOLDOWN_MS } from "./sync.js";

const now = 100_000;

test("nothing to do without a local player", () => {
  assert.deepEqual(
    planSync({
      host: { t: 10, playing: true },
      local: null,
      now,
      lastSeekAt: 0,
    }),
    {},
  );
});

test("in step: nothing to do", () => {
  const local = { t: 10.5, paused: false, at: now };
  assert.deepEqual(
    planSync({ host: { t: 10, playing: true }, local, now, lastSeekAt: 0 }),
    {},
  );
});

test("host paused, we play: pause", () => {
  const local = { t: 10, paused: false, at: now };
  assert.deepEqual(
    planSync({ host: { t: 10, playing: false }, local, now, lastSeekAt: 0 }),
    { pause: true },
  );
});

test("host plays, we are paused: play", () => {
  const local = { t: 10, paused: true, at: now };
  assert.deepEqual(
    planSync({ host: { t: 10, playing: true }, local, now, lastSeekAt: 0 }),
    { pause: false },
  );
});

test(`more than ${DRIFT_SEC} s off: seek to the host`, () => {
  const local = { t: 50, paused: false, at: now };
  assert.deepEqual(
    planSync({ host: { t: 10, playing: true }, local, now, lastSeekAt: 0 }),
    { seek: 10 },
  );
});

test("our position moves on while playing since the last report", () => {
  // Last report 1.5 s ago at 8.6 s: we are at ~10.1 s now, so no seek.
  const local = { t: 8.6, paused: false, at: now - 1500 };
  assert.deepEqual(
    planSync({ host: { t: 10, playing: true }, local, now, lastSeekAt: 0 }),
    {},
  );
  // Paused: the position stays where it was reported.
  const paused = { t: 7, paused: true, at: now - 1500 };
  assert.deepEqual(
    planSync({
      host: { t: 10, playing: false },
      local: paused,
      now,
      lastSeekAt: 0,
    }),
    { seek: 10 },
  );
});

test("no new seek right after the last one, so a slow seek doesn't loop", () => {
  const local = { t: 50, paused: false, at: now };
  const recent = now - (SEEK_COOLDOWN_MS - 1);
  assert.deepEqual(
    planSync({
      host: { t: 10, playing: true },
      local,
      now,
      lastSeekAt: recent,
    }),
    {},
  );
});

test("pause and seek together", () => {
  const local = { t: 50, paused: false, at: now };
  assert.deepEqual(
    planSync({ host: { t: 10, playing: false }, local, now, lastSeekAt: 0 }),
    { pause: true, seek: 10 },
  );
});
