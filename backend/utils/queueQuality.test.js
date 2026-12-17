// Run: node --test backend/utils/queueQuality.test.js
const test = require("node:test");
const assert = require("node:assert");
const {
  parseMasterPlaylistHeights,
  evaluateServerQualityForTarget,
} = require("./queue");
const { compareQualityHeightForTarget } = require("./constants");

test("parseMasterPlaylistHeights extracts unique sorted variant heights", () => {
  const m3u8 = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1920x1080
1080.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=1280x720
720.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=640x360
360.m3u8`;

  assert.deepStrictEqual(parseMasterPlaylistHeights(m3u8), [360, 720, 1080]);

  const m3u8WithIframeTrack = `#EXTM3U
#EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=2455578,RESOLUTION=1920x1080
index-f1-v1-a1.m3u8
#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=42386,RESOLUTION=640x360,URI="iframes-f3-v1-a1.m3u8"`;
  assert.deepStrictEqual(parseMasterPlaylistHeights(m3u8WithIframeTrack), [1080]);

  assert.deepStrictEqual(
    parseMasterPlaylistHeights("#EXTM3U\n#EXTINF:4.0,\nseg0.ts"),
    [],
  );
});

test("evaluateServerQualityForTarget does not falsely accept 1080p-only server for 360p request", () => {
  // Single-variant 1080p server should NOT match a 360p request
  const single1080 = evaluateServerQualityForTarget([1080], "360p");
  assert.strictEqual(single1080.effectiveHeight, 1080);
  assert.strictEqual(single1080.isMatch, false);

  // Adaptive HLS server containing 360p + 720p + 1080p DOES match 360p
  const adaptive = evaluateServerQualityForTarget([360, 720, 1080], "360p");
  assert.strictEqual(adaptive.effectiveHeight, 360);
  assert.strictEqual(adaptive.isMatch, true);

  // Single-variant 720p server does NOT match 1080p request (keeps looking for 1080p)
  const single720For1080 = evaluateServerQualityForTarget([720], "1080p");
  assert.strictEqual(single720For1080.effectiveHeight, 720);
  assert.strictEqual(single720For1080.isMatch, false);

  // Single-variant 1080p server matches 1080p request
  const single1080For1080 = evaluateServerQualityForTarget([1080], "1080p");
  assert.strictEqual(single1080For1080.effectiveHeight, 1080);
  assert.strictEqual(single1080For1080.isMatch, true);

  // Fallback ranking: for 360p request, 720p beats 1080p; for 1080p request, 720p beats 480p
  assert.ok(compareQualityHeightForTarget(720, 1080, 360) < 0);
  assert.ok(compareQualityHeightForTarget(720, 480, 1080) < 0);
});
