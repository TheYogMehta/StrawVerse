const test = require("node:test");
const assert = require("node:assert");
const {
  extractDomain,
  getDomainConcurrency,
  getInitialDomainConcurrency,
  recordDomainBatchSuccess,
  resetDomainConcurrency,
  markCoolingDown,
  isCoolingDown,
} = require("./domainConcurrency");
const { downloader } = require("./downloader");

test("DomainConcurrency should maintain a floor of 4 on slow CDN throughput without 429", async () => {
  const domain = "test-slow-domain.top";
  resetDomainConcurrency(domain);

  let conc = await getInitialDomainConcurrency(domain, 8);
  assert.strictEqual(conc, 8);

  // Initial fast burst
  recordDomainBatchSuccess(domain, 25 * 1024 * 1024);
  conc = await getDomainConcurrency(domain);
  assert.ok(conc >= 6, `Expected conc >= 6, got ${conc}`);

  // CDN slows down naturally
  recordDomainBatchSuccess(domain, 80 * 1024);
  recordDomainBatchSuccess(domain, 70 * 1024);
  recordDomainBatchSuccess(domain, 30 * 1024);
  recordDomainBatchSuccess(domain, 20 * 1024);
  recordDomainBatchSuccess(domain, 10 * 1024);
  recordDomainBatchSuccess(domain, 5 * 1024);
  recordDomainBatchSuccess(domain, 1 * 1024);

  conc = await getDomainConcurrency(domain);
  // Concurrency should NOT drop below floor of 4 without explicit HTTP errors
  assert.ok(conc >= 4, `Expected concurrency to stay >= 4 on slow throughput, got ${conc}`);
});

test("DomainConcurrency should ignore stale failure records older than 30 minutes", async () => {
  const { run } = require("./db");
  const staleDomain = "stale-failure-domain.com";
  resetDomainConcurrency(staleDomain);

  // Insert a failure updated 1 hour ago
  const oneHourAgo = Date.now() - 60 * 60 * 1000;
  await run(
    `INSERT OR REPLACE INTO DomainConcurrency (domain, current_concurrency, max_concurrency, total_requests, failed_requests, updated_at)
     VALUES (?, 4, 4, 10, 5, ?)`,
    [staleDomain, oneHourAgo],
  );

  // When requesting initial concurrency, it should not be clamped by the 1-hour-old failure
  const conc = await getInitialDomainConcurrency(staleDomain, 8);
  assert.strictEqual(conc, 8, `Expected initial concurrency 8, got ${conc}`);
});

test("resolveHlsSubtitlePlaylist respects domainConcurrency cooldown and throttles on 429", async () => {
  const playlistUrl = "https://sub-cdn.subtest.invalid/sub.m3u8";
  const domain = extractDomain(playlistUrl);
  resetDomainConcurrency(domain);
  markCoolingDown(domain, 30000);

  const dl = new downloader({
    directory: "/tmp",
    streamUrl: "https://sub-cdn.subtest.invalid/master.m3u8",
  });
  let activeFetches = 0;
  let maxConcurrentFetches = 0;

  dl.fetchSubtitleText = async (url) => {
    activeFetches++;
    maxConcurrentFetches = Math.max(maxConcurrentFetches, activeFetches);
    await new Promise((r) => setTimeout(r, 15));
    activeFetches--;
    if (url.endsWith("seg2.vtt")) {
      const err = new Error("HTTP 429");
      err.statusCode = 429;
      throw err;
    }
    return "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nLine\n";
  };

  const playlist = [
    "#EXTM3U",
    "#EXTINF:4.0,",
    "seg1.vtt",
    "#EXTINF:4.0,",
    "seg2.vtt",
    "#EXTINF:4.0,",
    "seg3.vtt",
    "#EXTINF:4.0,",
    "seg4.vtt",
    "#EXTINF:4.0,",
    "seg5.vtt",
  ].join("\n");

  const merged = await dl.resolveHlsSubtitlePlaylist(playlist, playlistUrl);
  assert.ok(merged.includes("WEBVTT"));
  assert.ok(
    maxConcurrentFetches <= 2,
    `Expected <= 2 concurrent fetches during cooldown, got ${maxConcurrentFetches}`,
  );
  assert.strictEqual(isCoolingDown(domain), true);
  resetDomainConcurrency(domain);
});
