const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

test("FindMapping correctly scans video files and extracts episode numbers", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "strawverse-test-dl-"));
  const animeDir = path.join(tmpDir, "Anime", "Test Show");
  fs.mkdirSync(animeDir, { recursive: true });

  // Create test video files and non-video files
  fs.writeFileSync(path.join(animeDir, "1Ep.mp4"), "fake-video-bytes");
  fs.writeFileSync(path.join(animeDir, "2Ep.mp4"), "fake-video-bytes");
  fs.writeFileSync(path.join(animeDir, "1Ep.srt"), "fake-sub-bytes");
  fs.writeFileSync(path.join(animeDir, ".DS_Store"), "fake-ds-store");

  const { FindMapping } = require("./Metadata");

  // Call FindMapping with the folder name and custom dir
  const result = await FindMapping("Anime", "Test Show", null, tmpDir);

  assert.ok(result, "FindMapping should return an object");
  assert.ok(Array.isArray(result.DownloadedEpisodes), "DownloadedEpisodes should be an array");
  assert.deepStrictEqual(result.DownloadedEpisodes, [1, 2], "Should detect episodes 1 and 2, filtering out srt and DS_Store");

  // Cleanup
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("FindMapping extracts episode numbers when queried by sanitized folder name", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "strawverse-test-dl2-"));
  const animeDir = path.join(tmpDir, "Anime", "The Super Cube");
  fs.mkdirSync(animeDir, { recursive: true });

  fs.writeFileSync(path.join(animeDir, "1Ep.mp4"), "fake-video-bytes");

  const { FindMapping } = require("./Metadata");

  const result = await FindMapping("Anime", "The Super Cube", null, tmpDir);

  assert.ok(result, "FindMapping should return an object");
  assert.deepStrictEqual(result.DownloadedEpisodes, [1], "Should detect episode 1 for The Super Cube");

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("FindMapping returns plain episode numbers for Anime files using S#EP# / S##E## naming schemes", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "strawverse-test-dl3-"));
  const animeDir = path.join(tmpDir, "Anime", "Black Clover Season 2");
  fs.mkdirSync(animeDir, { recursive: true });

  fs.writeFileSync(path.join(animeDir, "Black Clover Season 2 S1EP1.mp4.mp4"), "fake-video-bytes");
  fs.writeFileSync(path.join(animeDir, "Black Clover Season 2 S1EP2.mp4"), "fake-video-bytes");
  fs.writeFileSync(path.join(animeDir, "Black Clover Season 2 - S01E10.mp4"), "fake-video-bytes");

  const { FindMapping } = require("./Metadata");

  const result = await FindMapping("Anime", "Black Clover Season 2", null, tmpDir);

  assert.ok(result, "FindMapping should return an object");
  assert.deepStrictEqual(
    [...result.DownloadedEpisodes].sort((a, b) => a - b),
    [1, 2, 10],
    "Anime flat files with S#EP#/S##E## naming must produce plain numeric episode numbers so UI/scheduler/delete recognize them",
  );

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("FindMapping preserves sN_eM keys for Movies flat files with S##E## naming", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "strawverse-test-dl4-"));
  const movieDir = path.join(tmpDir, "MoviesSeries", "Flat Series");
  fs.mkdirSync(movieDir, { recursive: true });

  fs.writeFileSync(path.join(movieDir, "Flat Series - S02E03.mp4"), "fake-video-bytes");

  const { FindMapping } = require("./Metadata");

  const result = await FindMapping("Movies", "Flat Series", null, tmpDir);

  assert.ok(result, "FindMapping should return an object");
  assert.deepStrictEqual(
    result.DownloadedEpisodes,
    ["s2_e3"],
    "Movies multi-season series must keep season-prefixed keys",
  );

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
