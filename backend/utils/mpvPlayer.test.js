const test = require("node:test");
const assert = require("node:assert/strict");
const mpvPlayer = require("./mpvPlayer");

test("shouldSuppressMpvClose honors sessionRequestId updated on MPV reuse", () => {
  assert.equal(typeof mpvPlayer.shouldSuppressMpvClose, "function");

  // Reused process: spawned by #14, reused by #15 and #16 -> active is #16
  assert.equal(
    mpvPlayer.shouldSuppressMpvClose({
      activePlayRequestId: 16,
      spawnedRequestId: 14,
      sessionRequestId: 16,
    }),
    false,
  );

  // Genuinely superseded process: active moved on to #17 while session is #16
  assert.equal(
    mpvPlayer.shouldSuppressMpvClose({
      activePlayRequestId: 17,
      spawnedRequestId: 14,
      sessionRequestId: 16,
    }),
    true,
  );

  // Fallback to spawnedRequestId when sessionRequestId is missing
  assert.equal(
    mpvPlayer.shouldSuppressMpvClose({
      activePlayRequestId: 11,
      spawnedRequestId: 10,
      sessionRequestId: undefined,
    }),
    true,
  );
  assert.equal(
    mpvPlayer.shouldSuppressMpvClose({
      activePlayRequestId: 10,
      spawnedRequestId: 10,
      sessionRequestId: undefined,
    }),
    false,
  );
});

test("isDefinitivelyUnplayableProbe rejects 404/410/HTML/JSON while keeping protected and transient failures", () => {
  assert.equal(typeof mpvPlayer.isDefinitivelyUnplayableProbe, "function");

  assert.equal(
    mpvPlayer.isDefinitivelyUnplayableProbe({
      ok: false,
      status: 404,
      isProtected: false,
      message: "HTTP 404",
    }),
    true,
  );
  assert.equal(
    mpvPlayer.isDefinitivelyUnplayableProbe({
      ok: false,
      status: 410,
      isProtected: false,
      message: "HTTP 410",
    }),
    true,
  );
  assert.equal(
    mpvPlayer.isDefinitivelyUnplayableProbe({
      ok: false,
      status: 200,
      isProtected: false,
      message: "Stream URL returned HTML page instead of media",
    }),
    true,
  );
  assert.equal(
    mpvPlayer.isDefinitivelyUnplayableProbe({
      ok: false,
      status: 200,
      isProtected: false,
      message: "Direct video URL returned JSON error response",
    }),
    true,
  );

  // Protected (403/503) and transient timeouts remain viable candidates
  assert.equal(
    mpvPlayer.isDefinitivelyUnplayableProbe({
      ok: false,
      status: 403,
      isProtected: true,
      message: "HTTP 403",
    }),
    false,
  );
  assert.equal(
    mpvPlayer.isDefinitivelyUnplayableProbe({
      ok: false,
      status: undefined,
      isProtected: false,
      message: "timeout of 2000ms exceeded",
    }),
    false,
  );
  assert.equal(mpvPlayer.isDefinitivelyUnplayableProbe({ ok: true }), false);
});

test("isValidSubtitlePayload and detectSubtitleExtension validate subtitle contents accurately", () => {
  assert.equal(typeof mpvPlayer.isValidSubtitlePayload, "function");
  assert.equal(typeof mpvPlayer.detectSubtitleExtension, "function");

  // Invalid payloads
  assert.equal(mpvPlayer.isValidSubtitlePayload("", "text/vtt"), false);
  assert.equal(
    mpvPlayer.isValidSubtitlePayload("<html><body>403 Forbidden</body></html>", "text/vtt"),
    false,
  );
  assert.equal(
    mpvPlayer.isValidSubtitlePayload("<!DOCTYPE html><html></html>", "text/plain"),
    false,
  );
  assert.equal(
    mpvPlayer.isValidSubtitlePayload('{"error":"not found"}', "text/plain"),
    false,
  );
  assert.equal(
    mpvPlayer.isValidSubtitlePayload("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi", "text/html"),
    false,
  );
  assert.equal(
    mpvPlayer.isValidSubtitlePayload("Just some random error text without cues", "text/plain"),
    false,
  );

  // Valid payloads
  const vtt = "\uFEFFWEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello";
  assert.equal(mpvPlayer.isValidSubtitlePayload(vtt, "text/vtt"), true);
  assert.equal(mpvPlayer.detectSubtitleExtension(vtt), ".vtt");

  const srt = "1\n00:00:01,000 --> 00:00:03,000\nHello";
  assert.equal(mpvPlayer.isValidSubtitlePayload(srt, "text/plain"), true);
  assert.equal(mpvPlayer.detectSubtitleExtension(srt), ".srt");

  const ass = "[Script Info]\nTitle: Test\n[Events]\nDialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,Hello";
  assert.equal(mpvPlayer.isValidSubtitlePayload(ass, "text/plain"), true);
  assert.equal(mpvPlayer.detectSubtitleExtension(ass), ".ass");
});
