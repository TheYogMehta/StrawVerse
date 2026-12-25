const test = require("node:test");
const assert = require("node:assert/strict");
const {
  parseEpisodeList,
  formatRanges,
  parseTitleId,
  downloadedEpisodeNumbers,
  estimateSize,
  parseCli,
  versionBelow,
  splitRetryNote,
} = require("./cli");

test("parseEpisodeList: single numbers, ranges and all", () => {
  assert.deepEqual([...parseEpisodeList("1-3,5, 7 - 8")], [1, 2, 3, 5, 7, 8]);
  assert.deepEqual([...parseEpisodeList("12.5")], [12.5]);
  assert.equal(parseEpisodeList("all"), null);
  assert.equal(parseEpisodeList(" ALL "), null);
  assert.equal(parseEpisodeList(""), null);
  assert.equal(parseEpisodeList(undefined), null);
  assert.deepEqual([...parseEpisodeList("3,3,1-2")].sort(), [1, 2, 3]);
});

test("parseEpisodeList: rejects bad input", () => {
  assert.throws(() => parseEpisodeList("5-1"), /Bad episode range/);
  assert.throws(() => parseEpisodeList("abc"), /Bad episode list/);
  assert.throws(() => parseEpisodeList("1,,2"), /Bad episode list/);
  assert.throws(() => parseEpisodeList("-3"), /Bad episode list/);
});

test("formatRanges: collapses runs, keeps half episodes apart", () => {
  assert.equal(formatRanges([1, 2, 3, 5, 7, 8]), "1-3, 5, 7-8");
  assert.equal(formatRanges(["3", "1", "2", "2"]), "1-3");
  assert.equal(formatRanges([12, 12.5, 13]), "12, 12.5, 13");
  assert.equal(formatRanges([]), "");
  assert.equal(formatRanges([0, 1]), "0-1");
});

test("parseTitleId: MAL ids and provider ids", () => {
  assert.deepEqual(parseTitleId("59978"), { source: "mal", id: "59978" });
  assert.deepEqual(parseTitleId("pahe:3630"), { source: "pahe", id: "3630" });
  assert.deepEqual(parseTitleId("pahe:abc:def"), {
    source: "pahe",
    id: "abc:def",
  });
  assert.throws(() => parseTitleId("frieren"), /not an id/);
  assert.throws(() => parseTitleId(""), /not an id/);
  assert.throws(() => parseTitleId(":12"), /not an id/);
});

test("estimateSize: matches the app's Download All estimate", () => {
  const s = estimateSize([12, 24, null], "1080p");
  assert.equal(s.episodes, 48); // unknown count = 12
  assert.equal(s.unknown, 1);
  assert.equal(s.mbPerEpisode, 350);
  assert.equal(s.text, "17 GB"); // 48 * 350 / 1024 = 16.4 -> rounded up
  assert.equal(estimateSize([3000], "1080p").text, "1.0 TB");
  assert.equal(estimateSize([10], "720p").mbPerEpisode, 180);
  assert.equal(estimateSize([10], "weird").mbPerEpisode, 350);
  assert.equal(estimateSize([1], "1080p").text, "350 MB");
  assert.equal(estimateSize([3], "1080p").text, "1.1 GB"); // 1050 MB, rounded up
  assert.equal(estimateSize([28], "1080p").text, "9.6 GB"); // 9800 MB
  assert.equal(estimateSize([30], "1080p").text, "11 GB"); // 10.25 GB
});

test("parseCli: commands, options and validation", () => {
  const p = parseCli([
    "download",
    "59978",
    "--episodes",
    "1-2",
    "--dub",
    "--dry-run",
  ]);
  assert.equal(p.command, "download");
  assert.deepEqual(p.args, ["59978"]);
  assert.equal(p.opts.dub, true);
  assert.equal(p.opts.dryRun, true);
  assert.deepEqual([...p.opts.episodeSet], [1, 2]);
  assert.equal(p.opts.page, 1);

  const s = parseCli(["search", "spy", "x", "family", "--page", "2"]);
  assert.deepEqual(s.args, ["spy", "x", "family"]);
  assert.equal(s.opts.page, 2);
  assert.equal(s.opts.episodeSet, null);

  assert.throws(() => parseCli(["search", "x", "--page", "0"]), /Bad page/);
  assert.throws(() => parseCli(["search", "x", "--page", "1.5"]), /Bad page/);
  assert.throws(
    () => parseCli(["download", "1", "--quality", "4k"]),
    /Unknown quality/,
  );
  assert.throws(() => parseCli(["search", "--bogus"]), /Unknown option/);
  assert.equal(parseCli([]).command, undefined);
});

test("downloadedEpisodeNumbers: plain numbers and season-folder keys", () => {
  assert.deepEqual(
    [...downloadedEpisodeNumbers([1, "2", "s1_e3", "S1_E4.5", "s2_e9", "x"])],
    [1, 2, 3, 4.5],
  );
  assert.deepEqual([...downloadedEpisodeNumbers(undefined)], []);
  assert.deepEqual([...downloadedEpisodeNumbers(["s1_e1", 1])], [1]);
});

test("versionBelow: numeric parts, v prefix, missing parts as 0", () => {
  assert.equal(versionBelow("1.2.0", "1.10"), true);
  assert.equal(versionBelow("1.10", "1.9.9"), false);
  assert.equal(versionBelow("v2.0", "2.0.0"), false);
  assert.equal(versionBelow("2.0", "2.0.1"), true);
  assert.equal(versionBelow("", "1.0"), false);
  assert.equal(versionBelow("1.0", undefined), false);
});

test("splitRetryNote: takes the downloader's retry text off the caption", () => {
  const base = "Downloading EP 2 Initial D ( 1080p )";
  assert.deepEqual(
    splitRetryNote(
      `${base}Download error on segment 57! Retrying in 1s (attempt 2/4)...`,
    ),
    { base, segment: 57, secondPass: 0 },
  );
  assert.deepEqual(
    splitRetryNote(
      `${base}Segment 9 failed, will retry after the rest finish...`,
    ),
    { base, segment: 9, secondPass: 0 },
  );
  assert.deepEqual(
    splitRetryNote(`${base}Retrying 3 failed segment(s) one by one...`),
    { base, segment: null, secondPass: 3 },
  );
  assert.deepEqual(splitRetryNote(`${base} (Remuxing 40%)`), {
    base: `${base} (Remuxing 40%)`,
    segment: null,
    secondPass: 0,
  });
  assert.deepEqual(splitRetryNote(undefined), {
    base: "",
    segment: null,
    secondPass: 0,
  });
});
