// Run: node --test backend/utils/constants.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  getEpisodeNumberFromFilename,
  mediaServerFileBase,
  hasLocalMediaFiles,
  formatMovieFilename,
  formatEpisodeFilename,
  scoreMovieMatch,
  rankMovieCandidates,
  SEASON_FOLDER_RE,
  parseSeasonFolderNumber,
  detectIsSingleMovie,
  parseQualityHeight,
  selectBestQualityVariant,
  sortSourcesByPreferredQuality,
} = require("./constants");

test("episode number from both naming schemes", () => {
  assert.strictEqual(getEpisodeNumberFromFilename("5Ep.mp4"), 5);
  assert.strictEqual(
    getEpisodeNumberFromFilename("Frieren - S01E05 [1080p].mp4"),
    5,
  );
  // Leading digits in the title must not win over SxxExx or other episode formats
  assert.strictEqual(
    getEpisodeNumberFromFilename("86 Eighty-Six - S02E11 [720p].mp4"),
    11,
  );
  assert.strictEqual(getEpisodeNumberFromFilename("86 - 01.mp4"), 1);
  assert.strictEqual(getEpisodeNumberFromFilename("86 - 11 [1080p].mkv"), 11);
  assert.strictEqual(getEpisodeNumberFromFilename("86 Episode 04.mp4"), 4);
  assert.strictEqual(
    getEpisodeNumberFromFilename("91 Days - 05 [1080p].mkv"),
    5,
  );
  assert.strictEqual(getEpisodeNumberFromFilename("01.mp4"), 1);
  assert.strictEqual(getEpisodeNumberFromFilename("12.5 [1080p].mkv"), 12.5);
  assert.strictEqual(
    getEpisodeNumberFromFilename("Show - S01E12.5 [1080p].mp4"),
    12.5,
  );
  assert.strictEqual(getEpisodeNumberFromFilename("Show - S1EP05.mp4"), 5);
  assert.strictEqual(
    getEpisodeNumberFromFilename("One Piece - 1052.mp4"),
    1052,
  );
  assert.strictEqual(getEpisodeNumberFromFilename("Episode 04.mp4"), 4);
});

test("file name comes from the Show/Season NN folder", () => {
  const dir = path.join("dl", "Anime", "Kaguya-sama Love is War", "Season 03");
  assert.strictEqual(
    mediaServerFileBase(dir, "3", "1080p"),
    "Kaguya-sama Love is War - S03E03 [1080p]",
  );
  assert.strictEqual(
    mediaServerFileBase(dir, "12.5", "1080p"),
    "Kaguya-sama Love is War - S03E12.5 [1080p]",
  );
  assert.strictEqual(
    mediaServerFileBase(path.join("dl", "Show", "Season 00"), 1, null),
    "Show - S00E01",
  );
  assert.strictEqual(
    mediaServerFileBase(path.join("dl", "Show", "Season 01"), "0.5", null),
    "Show - S01E00.5",
  );
  // Not a season folder: show name is the folder, season 1
  assert.strictEqual(
    mediaServerFileBase(path.join("dl", "Overlord IV"), 120, "720p"),
    "Overlord IV - S01E120 [720p]",
  );
});

test("show folder holding only season folders is not empty", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sv-"));
  try {
    const season = path.join(root, "Show", "Season 02");
    fs.mkdirSync(season, { recursive: true });
    fs.writeFileSync(path.join(season, "Show - S02E01 [1080p].mp4"), "x");
    const show = path.join(root, "Show");
    assert.strictEqual(hasLocalMediaFiles(show, "Anime"), false); // direct only
    assert.strictEqual(hasLocalMediaFiles(show, "Anime", true), true);
    assert.strictEqual(hasLocalMediaFiles(season, "Anime"), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("single movie naming conversion and formatting", () => {
  // Single movie formats to clean title with default and title_only
  assert.strictEqual(
    formatMovieFilename({ title: "Inception", isSingleMovie: true }),
    "Inception.mp4",
  );
  assert.strictEqual(
    formatMovieFilename({
      title: "Inception",
      isSingleMovie: true,
      namingScheme: "title_only",
    }),
    "Inception.mp4",
  );

  // Single movie with plex_jellyfin naming includes year and quality if provided
  assert.strictEqual(
    formatMovieFilename({
      title: "Inception",
      isSingleMovie: true,
      namingScheme: "plex_jellyfin",
      quality: "1080p",
      year: "2010",
    }),
    "Inception (2010) [1080p].mp4",
  );
  assert.strictEqual(
    formatMovieFilename({
      title: "Inception",
      isSingleMovie: true,
      namingScheme: "plex_jellyfin",
      quality: "1080p",
    }),
    "Inception [1080p].mp4",
  );

  // Series under Movies & Series formats with season and episode numbers
  assert.strictEqual(
    formatMovieFilename({
      title: "Breaking Bad",
      isSingleMovie: false,
      epNum: 1,
      season: 1,
      namingScheme: "default",
    }),
    "Breaking Bad - 01.mp4",
  );
  assert.strictEqual(
    formatMovieFilename({
      title: "Breaking Bad",
      isSingleMovie: false,
      epNum: 1,
      season: 1,
      namingScheme: "title_s01e01",
    }),
    "Breaking Bad - S01E01.mp4",
  );
  assert.strictEqual(
    formatMovieFilename({
      title: "Breaking Bad",
      isSingleMovie: false,
      epNum: 2,
      season: 1,
      namingScheme: "title_ep",
    }),
    "Breaking Bad - Episode 2.mp4",
  );

  // queue.js passes ext: "" to get a bare base name (downloader adds the extension)
  assert.strictEqual(
    formatEpisodeFilename({
      title: "One Piece",
      epNum: 5,
      namingScheme: "plex_jellyfin",
      ext: "",
    }),
    "One Piece - S01E05",
  );

  // formatEpisodeFilename delegates appropriately for movies
  assert.strictEqual(
    formatEpisodeFilename({
      title: "Spirited Away",
      isSingleMovie: true,
      namingScheme: "default",
    }),
    "Spirited Away.mp4",
  );

  // mediaServerFileBase supports single movies
  assert.strictEqual(
    mediaServerFileBase(
      path.join("dl", "MoviesSeries", "Inception"),
      1,
      "1080p",
      true,
      "Inception",
      "2010",
    ),
    "Inception (2010) [1080p]",
  );
});

test("movie filenames do not false-positive as episode numbers", () => {
  assert.strictEqual(getEpisodeNumberFromFilename("Inception.mp4"), null);
  assert.strictEqual(
    getEpisodeNumberFromFilename("Inception (2010).mp4"),
    null,
  );
  assert.strictEqual(
    getEpisodeNumberFromFilename("Inception (2010) [1080p].mp4"),
    null,
  );
  assert.strictEqual(
    getEpisodeNumberFromFilename("Inception [1080p].mp4"),
    null,
  );
  assert.strictEqual(
    getEpisodeNumberFromFilename("Fight Club (1999).mkv"),
    null,
  );
});

test("movie match scoring and confidence ranking", () => {
  const highScore = scoreMovieMatch(
    { title: "Inception", year: "2010-07-16", mediaType: "Movie" },
    { title: "Inception", year: "2010", type: "Movie" },
  );
  assert.strictEqual(highScore, 100);

  // Clear winner -> high confidence
  const clear = rankMovieCandidates(
    { title: "Inception", year: "2010", mediaType: "Movie" },
    [
      { id: "m1", title: "Inception", year: "2010", type: "Movie" },
      {
        id: "m2",
        title: "Inception: The Cobol Job",
        year: "2010",
        type: "Movie",
      },
    ],
  );
  assert.strictEqual(clear.confidence, "high");
  assert.strictEqual(clear.match?.id, "m1");

  // Ambiguous remakes with same title & no year -> low confidence
  const remake = rankMovieCandidates({ title: "Dune", mediaType: "Movie" }, [
    { id: "d1", title: "Dune", year: "1984", type: "Movie" },
    { id: "d2", title: "Dune", year: "2021", type: "Movie" },
  ]);
  assert.strictEqual(remake.confidence, "low");
  assert.strictEqual(remake.match, null);
  assert.strictEqual(remake.candidates.length, 2);

  // Movie vs TV disambiguation
  const kindSplit = rankMovieCandidates(
    { title: "Fargo", year: "1996", mediaType: "Movie" },
    [
      { id: "f-tv", title: "Fargo", year: "2014", type: "TV" },
      { id: "f-mv", title: "Fargo", year: "1996", type: "Movie" },
    ],
  );
  assert.strictEqual(kindSplit.confidence, "high");
  assert.strictEqual(kindSplit.match?.id, "f-mv");

  // Manual query always forces picker ("low")
  const manual = rankMovieCandidates(
    { title: "Inception", year: "2010", mediaType: "Movie" },
    [{ id: "m1", title: "Inception", year: "2010", type: "Movie" }],
    true,
  );
  assert.strictEqual(manual.confidence, "low");
  assert.strictEqual(manual.match, null);

  // Empty results -> none
  const empty = rankMovieCandidates({ title: "Nonexistent" }, []);
  assert.strictEqual(empty.confidence, "none");
  assert.strictEqual(empty.candidates.length, 0);
});

test("season folder pattern supports both Season NN and numeric seasonnumber folders", () => {
  assert.strictEqual(SEASON_FOLDER_RE.test("Season 01"), true);
  assert.strictEqual(SEASON_FOLDER_RE.test("Season 2"), true);
  assert.strictEqual(SEASON_FOLDER_RE.test("1"), true);
  assert.strictEqual(SEASON_FOLDER_RE.test("12"), true);
  assert.strictEqual(SEASON_FOLDER_RE.test("subs"), false);
  assert.strictEqual(parseSeasonFolderNumber("Season 02"), 2);
  assert.strictEqual(parseSeasonFolderNumber("2"), 2);
  assert.strictEqual(parseSeasonFolderNumber("subs"), null);
});

test("detectIsSingleMovie distinguishes standalone movies from series", () => {
  assert.strictEqual(
    detectIsSingleMovie({ type: "Movie", id: "movie:550" }),
    true,
  );
  assert.strictEqual(
    detectIsSingleMovie({
      type: null,
      id: "inception-2010",
      episodes: [{ id: "inception-2010", number: 1, title: "Full Movie" }],
    }),
    true,
  );
  assert.strictEqual(
    detectIsSingleMovie({
      type: "TV",
      id: "tv:1399",
      episodes: [{ id: "tv:1399:1:1", number: 1, season: 1 }],
    }),
    false,
  );
  assert.strictEqual(
    detectIsSingleMovie({
      type: null,
      id: "show-1",
      episodesJson: JSON.stringify({ 1: 8, 2: 9 }),
    }),
    false,
  );
  assert.strictEqual(
    detectIsSingleMovie({
      type: "Movie",
      mediaType: "Anime",
      id: "anime-movie",
    }),
    false,
  );
});

test("sortSourcesByPreferredQuality honors index-0 match and closest fallback order", () => {
  const paheSources = [
    { name: "Server 360p", quality: "360p" },
    { name: "Server 720p", quality: "720p" },
    { name: "Server 1080p", quality: "1080p" },
  ];

  // Regression: 360p at index 0 previously fell through to highest-first (1080p)
  assert.deepStrictEqual(
    sortSourcesByPreferredQuality(paheSources, "360p").map((s) => s.quality),
    ["360p", "720p", "1080p"],
  );
  assert.deepStrictEqual(
    sortSourcesByPreferredQuality(paheSources, "720p").map((s) => s.quality),
    ["720p", "360p", "1080p"],
  );
  assert.deepStrictEqual(
    sortSourcesByPreferredQuality(paheSources, "1080p").map((s) => s.quality),
    ["1080p", "720p", "360p"],
  );
  // Missing exact 480p prefers highest below target (360p) before lowest above (720p)
  assert.deepStrictEqual(
    sortSourcesByPreferredQuality(paheSources, "480p").map((s) => s.quality),
    ["360p", "720p", "1080p"],
  );
  // Default / highest / auto sorts descending
  assert.deepStrictEqual(
    sortSourcesByPreferredQuality(paheSources, "highest").map((s) => s.quality),
    ["1080p", "720p", "360p"],
  );
  // Unknown server names preserve original order
  const namedSources = [
    { name: "HD-1", quality: "HD-1" },
    { name: "VidPlay", quality: "VidPlay" },
  ];
  assert.deepStrictEqual(
    sortSourcesByPreferredQuality(namedSources, "360p").map((s) => s.name),
    ["HD-1", "VidPlay"],
  );
});

test("selectBestQualityVariant selects exact, near-exact, highest-below, or lowest-above variant", () => {
  const fullLadder = [
    { url: "u360", height: 360, bandwidth: 400000 },
    { url: "u720", height: 720, bandwidth: 1200000 },
    { url: "u1080", height: 1080, bandwidth: 2500000 },
  ];

  assert.strictEqual(selectBestQualityVariant(fullLadder, "360p").url, "u360");
  assert.strictEqual(selectBestQualityVariant(fullLadder, "720p").url, "u720");
  assert.strictEqual(
    selectBestQualityVariant(fullLadder, "1080p").url,
    "u1080",
  );
  assert.strictEqual(
    selectBestQualityVariant(fullLadder, "highest").url,
    "u1080",
  );
  assert.strictEqual(selectBestQualityVariant(fullLadder, null).url, "u1080");

  // Near-exact cropped height (e.g., 716p for 720p) should not jump to 1080p
  const croppedLadder = [
    { url: "u360", height: 360, bandwidth: 400000 },
    { url: "u716", height: 716, bandwidth: 1100000 },
    { url: "u1080", height: 1080, bandwidth: 2500000 },
  ];
  assert.strictEqual(
    selectBestQualityVariant(croppedLadder, "720p").url,
    "u716",
  );

  // When 360p is unavailable, pick lowest above (480p) instead of jumping to 1080p
  const no360Ladder = [
    { url: "u480", height: 480, bandwidth: 700000 },
    { url: "u720", height: 720, bandwidth: 1200000 },
    { url: "u1080", height: 1080, bandwidth: 2500000 },
  ];
  assert.strictEqual(selectBestQualityVariant(no360Ladder, "360p").url, "u480");

  // When 720p is unavailable, pick highest below (540p) rather than jumping to 1080p
  const gapLadder = [
    { url: "u360", height: 360, bandwidth: 400000 },
    { url: "u540", height: 540, bandwidth: 900000 },
    { url: "u1080", height: 1080, bandwidth: 2500000 },
  ];
  assert.strictEqual(selectBestQualityVariant(gapLadder, "720p").url, "u540");
  // When 1080p is unavailable, pick highest available below (720p)
  const cap720Ladder = [
    { url: "u360", height: 360, bandwidth: 400000 },
    { url: "u720", height: 720, bandwidth: 1200000 },
  ];
  assert.strictEqual(
    selectBestQualityVariant(cap720Ladder, "1080p").url,
    "u720",
  );

  assert.strictEqual(parseQualityHeight("Server 360p"), 360);
  assert.strictEqual(parseQualityHeight("HD-1"), 0);
  assert.strictEqual(parseQualityHeight("highest"), 0);
});

// The mobile apps (no Electron) set STRAWVERSE_APP_VERSION from their own package.json at startup;
// the repo root's package.json can lag a release, and extension installs check this version.
test("getCurrentAppVersion uses the app's own version outside Electron", () => {
  const { getCurrentAppVersion } = require("./constants");
  const saved = process.env.STRAWVERSE_APP_VERSION;
  process.env.STRAWVERSE_APP_VERSION = "99.1.0";
  try {
    assert.strictEqual(getCurrentAppVersion(), "99.1.0");
  } finally {
    if (saved === undefined) delete process.env.STRAWVERSE_APP_VERSION;
    else process.env.STRAWVERSE_APP_VERSION = saved;
  }
});
