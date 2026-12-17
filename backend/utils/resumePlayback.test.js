const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");

const history = require("./history");
const mpvPlayer = require("./mpvPlayer");

function createTestDb() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE Anime (
      id TEXT PRIMARY KEY,
      title TEXT,
      MalID TEXT
    );
    CREATE TABLE Movies (
      id TEXT PRIMARY KEY,
      title TEXT
    );
    CREATE TABLE WatchHistory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      anime_id TEXT,
      anime_title TEXT,
      episode_number NUMERIC,
      current_time REAL,
      duration REAL,
      time_spent REAL,
      is_completed INTEGER,
      last_watched TEXT,
      completed_at TEXT,
      hidden INTEGER DEFAULT 0,
      sub_dub TEXT
    );
    CREATE TABLE SeriesMovieWatchHistory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      movie_id TEXT,
      title TEXT,
      episode_number NUMERIC,
      season INTEGER DEFAULT 1,
      current_time REAL,
      duration REAL,
      time_spent REAL,
      is_completed INTEGER,
      last_watched TEXT,
      completed_at TEXT,
      hidden INTEGER DEFAULT 0,
      sub_dub TEXT
    );
  `);
  return db;
}

test("parseSeconds and computeResumeTime support >3h movies and 75%-completed resume", () => {
  assert.equal(history.parseSeconds(11500), 11500);
  assert.equal(history.parseSeconds("03:11:40"), 11500);
  assert.equal(history.parseSeconds(90000), 0);
  assert.equal(history.parseSeconds("2026-12-06T10:00:00Z"), 0);

  assert.equal(
    typeof history.computeResumeTime,
    "function",
    "computeResumeTime should be exported from history.js",
  );

  // 76% watched (isCompleted=true in DB, >15s left) should still resume
  assert.equal(
    history.computeResumeTime({
      currentTime: 5460,
      duration: 7200,
      isCompleted: true,
    }),
    5455,
  );

  // Near end (within endThresholdSeconds=15) restarts from 0
  assert.equal(
    history.computeResumeTime({
      currentTime: 7190,
      duration: 7200,
      isCompleted: true,
    }),
    0,
  );

  // Manually marked watched (currentTime: 1, duration: 1, isCompleted: true) restarts from 0
  assert.equal(
    history.computeResumeTime({
      currentTime: 1,
      duration: 1,
      isCompleted: true,
    }),
    0,
  );

  // Duration=0 and isCompleted=true restarts from 0
  assert.equal(
    history.computeResumeTime({
      currentTime: 300,
      duration: 0,
      isCompleted: true,
    }),
    0,
  );
});

test("selectLatestProgressRecord compares (season, number) tuples for multi-season series", () => {
  assert.equal(
    typeof history.selectLatestProgressRecord,
    "function",
    "selectLatestProgressRecord should be exported from history.js",
  );

  const opts = {
    isVideo: true,
    isMovies: true,
    numCol: "episode_number",
    currentCol: "current_time",
    dateCol: "last_watched",
  };

  // Case 1: S1E1..S1E10 completed + S2E1 in progress (even with timestamp close to S1E10)
  const records1 = [
    {
      episode_number: 10,
      season: 1,
      current_time: 2600,
      time_spent: 2600,
      is_completed: 1,
      last_watched: "2026-12-06T10:00:00.000Z",
    },
    {
      episode_number: 1,
      season: 2,
      current_time: 600,
      time_spent: 600,
      is_completed: 0,
      last_watched: "2026-12-06T10:00:05.000Z",
    },
  ];
  const res1 = history.selectLatestProgressRecord(records1, records1, opts);
  assert.equal(res1.targetRecord.season, 2);
  assert.equal(res1.targetRecord.episode_number, 1);
  assert.equal(res1.targetSuggestedNum, 1);

  // Case 2: S1E8 in progress + S2E2 in progress -> selects S2E2
  const records2 = [
    {
      episode_number: 8,
      season: 1,
      current_time: 400,
      time_spent: 400,
      is_completed: 0,
      last_watched: "2026-12-05T10:00:00.000Z",
    },
    {
      episode_number: 2,
      season: 2,
      current_time: 900,
      time_spent: 900,
      is_completed: 0,
      last_watched: "2026-12-06T10:00:00.000Z",
    },
  ];
  const res2 = history.selectLatestProgressRecord(records2, records2, opts);
  assert.equal(res2.targetRecord.season, 2);
  assert.equal(res2.targetRecord.episode_number, 2);
  assert.equal(res2.targetSuggestedNum, 2);

  // Case 3: S1E22 completed + S2E5 completed -> selects S2E5 (suggestedNumber: 6)
  const records3 = [
    {
      episode_number: 22,
      season: 1,
      current_time: 2600,
      time_spent: 2600,
      is_completed: 1,
      last_watched: "2026-12-05T10:00:00.000Z",
    },
    {
      episode_number: 5,
      season: 2,
      current_time: 2600,
      time_spent: 2600,
      is_completed: 1,
      last_watched: "2026-12-06T10:00:00.000Z",
    },
  ];
  const res3 = history.selectLatestProgressRecord(records3, records3, opts);
  assert.equal(res3.targetRecord.season, 2);
  assert.equal(res3.targetRecord.episode_number, 5);
  assert.equal(res3.targetSuggestedNum, 6);
});

test("resolveMpvResumeState handles movies, Movies.title lookup, season isolation, and >3h durations", () => {
  assert.equal(
    typeof mpvPlayer.resolveMpvResumeState,
    "function",
    "resolveMpvResumeState should be exported from mpvPlayer.js",
  );

  const db = createTestDb();
  db.prepare("INSERT INTO Movies (id, title) VALUES (?, ?)").run(
    "movie:inception-2010",
    "Inception",
  );
  db.prepare(
    `INSERT INTO SeriesMovieWatchHistory (movie_id, title, episode_number, season, current_time, duration, is_completed, last_watched, sub_dub)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    "movie:inception-2010",
    "Inception",
    1,
    1,
    1800,
    8880,
    0,
    "2026-12-06T12:00:00.000Z",
    "sub",
  );

  // 1. Single movie matched by movie_id with season=null and episode=1
  const r1 = mpvPlayer.resolveMpvResumeState({
    db,
    mediaId: "movie:inception-2010",
    mediaType: "Movies",
    title: "Inception",
    episode: 1,
    season: null,
  });
  assert.equal(r1.startSeek, 1795);

  // 2. Movie matched by Movies.title lookup when options.title is generic "Movie" and mediaId is a sibling/different ID
  const r2 = mpvPlayer.resolveMpvResumeState({
    db,
    mediaId: "movie:inception-2010",
    mediaType: "Movies",
    title: "Movie",
    episode: 1,
    season: 1,
  });
  assert.equal(r2.startSeek, 1795);

  // Also when history was saved under title "Inception" and a different movie_id is passed, DB lookup on Movies.id resolves "Inception"
  db.prepare("INSERT INTO Movies (id, title) VALUES (?, ?)").run(
    "other-provider-inception",
    "Inception",
  );
  const r2b = mpvPlayer.resolveMpvResumeState({
    db,
    mediaId: "other-provider-inception",
    mediaType: "Movies",
    title: "Movie",
    episode: 1,
    season: 1,
  });
  assert.equal(r2b.startSeek, 1795);

  // 3. Long movie (>3h: 11500s of 13200s)
  db.prepare("INSERT INTO Movies (id, title) VALUES (?, ?)").run(
    "movie:lotr-rotk",
    "Return of the King",
  );
  db.prepare(
    `INSERT INTO SeriesMovieWatchHistory (movie_id, title, episode_number, season, current_time, duration, is_completed, last_watched, sub_dub)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    "movie:lotr-rotk",
    "Return of the King",
    1,
    1,
    11500,
    13200,
    1,
    "2026-12-06T12:00:00.000Z",
    "sub",
  );
  const r3 = mpvPlayer.resolveMpvResumeState({
    db,
    mediaId: "movie:lotr-rotk",
    mediaType: "Movies",
    title: "Return of the King",
    episode: 1,
    season: 1,
  });
  assert.equal(r3.startSeek, 11495);

  // 4. Series season isolation: S1E1 and S2E3 exist; S2E1 has NO row -> S2E1 must NOT inherit S1E1
  db.prepare("INSERT INTO Movies (id, title) VALUES (?, ?)").run(
    "tv:severed",
    "Severed",
  );
  db.prepare(
    `INSERT INTO SeriesMovieWatchHistory (movie_id, title, episode_number, season, current_time, duration, is_completed, last_watched, sub_dub)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    "tv:severed",
    "Severed",
    1,
    1,
    1200,
    3000,
    0,
    "2026-12-05T12:00:00.000Z",
    "sub",
  );
  db.prepare(
    `INSERT INTO SeriesMovieWatchHistory (movie_id, title, episode_number, season, current_time, duration, is_completed, last_watched, sub_dub)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    "tv:severed",
    "Severed",
    3,
    2,
    950,
    3000,
    0,
    "2026-12-06T12:00:00.000Z",
    "sub",
  );

  const r4NoLeak = mpvPlayer.resolveMpvResumeState({
    db,
    mediaId: "tv:severed",
    mediaType: "Movies",
    title: "Severed",
    episode: 1,
    season: 2,
  });
  assert.equal(r4NoLeak.startSeek, 0);

  const r4Season2Ep3 = mpvPlayer.resolveMpvResumeState({
    db,
    mediaId: "tv:severed",
    mediaType: "Movies",
    title: "Severed",
    episode: 3,
    season: 2,
  });
  assert.equal(r4Season2Ep3.startSeek, 945);
});

test("createMpvResumeController guards premature DB saves and triggers fallback seek on file-loaded", () => {
  assert.equal(
    typeof mpvPlayer.createMpvResumeController,
    "function",
    "createMpvResumeController should be exported from mpvPlayer.js",
  );

  // Scenario A: Fresh launch with --start=900, MPV starts at 0.04s -> fallback seek
  const ctrlA = mpvPlayer.createMpvResumeController({
    initialStartSeek: 900,
    usedCliStartFlag: true,
  });
  assert.equal(ctrlA.shouldAllowDbSave(0.04, 100), false);

  const loadCmdsA = ctrlA.onFileLoaded();
  assert.deepEqual(loadCmdsA, [
    { command: ["get_property", "time-pos"], request_id: 9901 },
  ]);

  const replyCmdsA = ctrlA.onIpcReply({ request_id: 9901, data: 0.04 });
  assert.deepEqual(replyCmdsA, [{ command: ["seek", 900, "absolute"] }]);
  // Still gated until seeking finishes at target position
  assert.equal(ctrlA.shouldAllowDbSave(0.04, 500), false);

  ctrlA.onSeekingFinished(898.5);
  assert.equal(ctrlA.shouldAllowDbSave(898.5, 600), true);

  // Scenario B: Fresh launch with --start=900, MPV already at 895.2s
  const ctrlB = mpvPlayer.createMpvResumeController({
    initialStartSeek: 900,
    usedCliStartFlag: true,
  });
  const loadCmdsB = ctrlB.onFileLoaded();
  assert.deepEqual(loadCmdsB, [
    { command: ["get_property", "time-pos"], request_id: 9901 },
  ]);
  const replyCmdsB = ctrlB.onIpcReply({ request_id: 9901, data: 895.2 });
  assert.deepEqual(replyCmdsB, []);
  assert.equal(ctrlB.shouldAllowDbSave(895.2, 500), true);

  // Scenario C: Reused MPV (pendingSeekOnLoad=600) seeks on file-loaded, gates premature 0s save
  const ctrlC = mpvPlayer.createMpvResumeController({
    initialStartSeek: 0,
    usedCliStartFlag: false,
  });
  ctrlC.prepareForReuse(600);
  assert.equal(ctrlC.shouldAllowDbSave(0.0, 50), false);
  const loadCmdsC = ctrlC.onFileLoaded();
  assert.deepEqual(loadCmdsC, [{ command: ["seek", 600, "absolute"] }]);
  assert.equal(ctrlC.shouldAllowDbSave(0.0, 100), false);
  ctrlC.onSeekingFinished(599.0);
  assert.equal(ctrlC.shouldAllowDbSave(599.0, 200), true);
});
