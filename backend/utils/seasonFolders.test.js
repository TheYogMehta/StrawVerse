const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const express = require("express");
const { DatabaseSync } = require("node:sqlite");

function createTestDb() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE Movies (
      id TEXT PRIMARY KEY,
      MalID TEXT,
      folder_name TEXT,
      title TEXT,
      type TEXT,
      provider TEXT,
      description TEXT,
      status TEXT,
      genres TEXT,
      aired TEXT,
      image_url TEXT,
      last_updated DATE,
      CustomTag TEXT,
      episodes_json TEXT
    );
    CREATE TABLE Anime (
      id TEXT PRIMARY KEY,
      MalID TEXT,
      folder_name TEXT,
      title TEXT,
      type TEXT,
      provider TEXT,
      description TEXT,
      status TEXT,
      genres TEXT,
      aired TEXT,
      image_url TEXT,
      last_updated DATE,
      CustomTag TEXT,
      episodes_json TEXT
    );
    CREATE TABLE SkipTimes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      anime_id TEXT,
      episode_number REAL
    );
    CREATE TABLE Settings (
      key TEXT PRIMARY KEY,
      value TEXT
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

test("getAllMetadata preserves Movies DB row and avoids duplicate cards for numeric season folders", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sv-season-meta-"));
  const season1Dir = path.join(tmpDir, "MoviesSeries", "Breaking Bad", "1");
  const season2Dir = path.join(tmpDir, "MoviesSeries", "Breaking Bad", "2");
  fs.mkdirSync(season1Dir, { recursive: true });
  fs.mkdirSync(season2Dir, { recursive: true });
  fs.writeFileSync(path.join(season1Dir, "Episode 1.mp4"), "video-s1e1");
  fs.writeFileSync(path.join(season2Dir, "Episode 1.mp4"), "video-s2e1");

  const dbMod = require("./db");
  const prevDb = global.db;
  const prevPublicRoot = process.env.STRAWVERSE_PUBLIC_ROOT;
  process.env.STRAWVERSE_PUBLIC_ROOT = tmpDir;
  const memDb = createTestDb();
  global.db = memDb;

  try {
    memDb
      .prepare(
        `INSERT INTO Movies (id, MalID, folder_name, title, type, provider, CustomTag, last_updated)
         VALUES (?, NULL, ?, ?, 'Movies', 'test-provider', '', '2026-01-01')`,
      )
      .run("bb-123", "Breaking Bad", "Breaking Bad");

    const { getAllMetadata } = require("./Metadata");
    const result = await getAllMetadata("Movies", tmpDir);

    const rowsInDb = memDb.prepare("SELECT * FROM Movies").all();
    assert.strictEqual(rowsInDb.length, 1, "Movies row must not be deleted");
    assert.strictEqual(rowsInDb[0].id, "bb-123");

    const items = result?.results || [];
    assert.strictEqual(items.length, 1, "Must emit one show-level card only");
    assert.strictEqual(items[0].folder_name, "Breaking Bad");
    assert.strictEqual(items[0].id, "bb-123");
    assert.deepStrictEqual(items[0].Downloaded, ["s1_e1", "s2_e1"]);

    const dlResult = await getAllMetadata("Movies", tmpDir, 1, "downloads");
    assert.strictEqual(
      dlResult?.results?.length,
      1,
      "Downloads view must keep multi-season series visible",
    );
  } finally {
    if (prevPublicRoot === undefined) {
      delete process.env.STRAWVERSE_PUBLIC_ROOT;
    } else {
      process.env.STRAWVERSE_PUBLIC_ROOT = prevPublicRoot;
    }
    global.db = prevDb;
    memDb.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("getSourceById resolves numeric season folders and flat Season 2+ downloads", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sv-season-src-"));
  const showDir = path.join(tmpDir, "MoviesSeries", "Dark");
  const s1Dir = path.join(showDir, "1");
  const s2Dir = path.join(showDir, "2");
  fs.mkdirSync(s1Dir, { recursive: true });
  fs.mkdirSync(s2Dir, { recursive: true });
  fs.writeFileSync(path.join(s1Dir, "Episode 1.mp4"), "s1e1");
  fs.writeFileSync(path.join(s2Dir, "Episode 1.mp4"), "s2e1");

  const flatShowDir = path.join(tmpDir, "MoviesSeries", "FlatSeries");
  fs.mkdirSync(flatShowDir, { recursive: true });
  fs.writeFileSync(path.join(flatShowDir, "FlatSeries S02E01.mp4"), "flat-s2e1");

  const prevDb = global.db;
  const memDb = createTestDb();
  global.db = memDb;

  try {
    memDb
      .prepare(
        `INSERT INTO Movies (id, folder_name, title, type, provider) VALUES (?, ?, ?, 'Movies', 'test')`,
      )
      .run("dark-1", "Dark", "Dark");
    memDb
      .prepare(
        `INSERT INTO Movies (id, folder_name, title, type, provider) VALUES (?, ?, ?, 'Movies', 'test')`,
      )
      .run("flat-1", "FlatSeries", "FlatSeries");

    const { getSourceById } = require("./Metadata");

    const s2Path = await getSourceById("Movies", tmpDir, "dark-1", 1, null, 2);
    assert.strictEqual(s2Path?.filepath, path.join(s2Dir, "Episode 1.mp4"));

    const s1Path = await getSourceById("Movies", tmpDir, "dark-1", 1, null, 1);
    assert.strictEqual(s1Path?.filepath, path.join(s1Dir, "Episode 1.mp4"));

    const flatS2Path = await getSourceById("Movies", tmpDir, "flat-1", 1, null, 2);
    assert.strictEqual(
      flatS2Path?.filepath,
      path.join(flatShowDir, "FlatSeries S02E01.mp4"),
    );
  } finally {
    global.db = prevDb;
    memDb.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("MovieSeriesDir creates numeric season directory and safely coerces invalid seasons", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sv-series-dir-"));
  const prevDb = global.db;
  const memDb = createTestDb();
  global.db = memDb;

  try {
    const { MovieSeriesDir } = require("./DirectoryMaker");
    const s3Dir = await MovieSeriesDir("Severance", 3, tmpDir, null);
    assert.strictEqual(s3Dir, path.join(tmpDir, "Severance", "3"));
    assert.strictEqual(fs.existsSync(s3Dir), true);

    const badSeasonDir = await MovieSeriesDir("Severance", "../escape", tmpDir, null);
    assert.strictEqual(badSeasonDir, path.join(tmpDir, "Severance", "1"));
  } finally {
    global.db = prevDb;
    memDb.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("POST /api/local/delete isolates numeric season folders without cross-season deletion", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sv-season-del-"));
  const showDir = path.join(tmpDir, "MoviesSeries", "Andor");
  const s1Dir = path.join(showDir, "1");
  const s2Dir = path.join(showDir, "2");
  fs.mkdirSync(s1Dir, { recursive: true });
  fs.mkdirSync(s2Dir, { recursive: true });

  const s1Ep1 = path.join(s1Dir, "Episode 1.mp4");
  const s2Ep1 = path.join(s2Dir, "Episode 1.mp4");
  fs.writeFileSync(s1Ep1, "s1e1");
  fs.writeFileSync(s2Ep1, "s2e1");

  const prevDb = global.db;
  const memDb = createTestDb();
  global.db = memDb;

  const settings = require("./settings");
  const prevConfig = await settings.settingfetch();
  const prevMoviesLoc = prevConfig?.CustomDownloadLocationMovies;

  let server = null;
  try {
    await settings.settingupdate({ CustomDownloadLocationMovies: tmpDir });
    memDb
      .prepare(
        `INSERT INTO Movies (id, folder_name, title, type, provider) VALUES (?, ?, ?, 'Movies', 'test')`,
      )
      .run("andor-1", "Andor", "Andor");

    const libraryRouter = require("../routes/library");
    const app = express();
    app.use(express.json());
    app.use(libraryRouter);

    await new Promise((resolve) => {
      server = http.createServer(app);
      server.listen(0, "127.0.0.1", resolve);
    });
    const { port } = server.address();

    const res = await fetch(`http://127.0.0.1:${port}/api/local/delete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "andor-1",
        type: "Movies",
        numbers: ["s1_e1"],
      }),
    });
    const body = await res.json();
    assert.strictEqual(res.status, 200);
    assert.strictEqual(body.error, false);
    assert.match(body.message, /Successfully deleted 1/);
    assert.strictEqual(fs.existsSync(s1Ep1), false, "Season 1 Episode 1 should be deleted");
    assert.strictEqual(fs.existsSync(s2Ep1), true, "Season 2 Episode 1 must NOT be deleted");
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await settings.settingupdate({ CustomDownloadLocationMovies: prevMoviesLoc ?? "" });
    global.db = prevDb;
    memDb.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
