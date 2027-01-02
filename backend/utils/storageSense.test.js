"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const {
  DEFAULT_STORAGE_SENSE_SETTINGS,
  sanitizeStorageSenseSettings,
  assertWithinManagedRoot,
  getStorageOverview,
  resolveCleanupCandidates,
  executeCleanup,
  safeRemovePath,
  isCandidateActive,
} = require("./storageSense");

function makeFixtureRoots(baseDir) {
  const animeDir = path.join(baseDir, "Anime");
  const mangaDir = path.join(baseDir, "Manga");
  const moviesDir = path.join(baseDir, "Movies");
  const imageCacheDir = path.join(baseDir, "image_cache");
  const tempDir = path.join(baseDir, "temp");
  const userDataDir = path.join(baseDir, "userData");
  const whisperModelsDir = path.join(userDataDir, "whisper-sidecar", "models");
  const databasePath = path.join(userDataDir, "database.db");

  for (const d of [
    animeDir,
    mangaDir,
    moviesDir,
    imageCacheDir,
    tempDir,
    userDataDir,
    whisperModelsDir,
  ]) {
    fs.mkdirSync(d, { recursive: true });
  }
  fs.writeFileSync(databasePath, "sqlite-placeholder");

  return {
    userDataDir,
    defaultDownloads: baseDir,
    mediaRoots: { Anime: animeDir, Manga: mangaDir, Movies: moviesDir },
    animeDir,
    mangaDir,
    moviesDir,
    imageCacheDir,
    tempDir,
    whisperModelsDir,
    externalLogDir: userDataDir,
    databasePath,
    isDesktop: true,
    deletableRoots: [
      animeDir,
      mangaDir,
      moviesDir,
      imageCacheDir,
      tempDir,
      whisperModelsDir,
    ],
  };
}

describe("Storage Sense config sanitization", () => {
  it("applies safe opt-in defaults", () => {
    const cfg = sanitizeStorageSenseSettings({});
    assert.equal(cfg.autoPurgeTemp, true);
    assert.equal(cfg.tempMaxAgeHours, 24);
    assert.equal(cfg.autoDeleteWatched, false);
    assert.equal(cfg.watchedMaxAgeDays, 14);
    assert.equal(cfg.keepLatestWatched, 0);
    assert.equal(cfg.lowDiskGuardEnabled, false);
    assert.equal(cfg.lowDiskThresholdGb, 5);
    assert.equal(cfg.lowDiskAction, "warn_and_clean_safe");
    assert.deepEqual(cfg.protectedTitles, []);
    assert.equal(DEFAULT_STORAGE_SENSE_SETTINGS.autoDeleteWatched, false);
  });

  it("clamps numeric ranges and deduplicates protectedTitles", () => {
    const cfg = sanitizeStorageSenseSettings({
      tempMaxAgeHours: 9999,
      watchedMaxAgeDays: -5,
      keepLatestWatched: 500,
      lowDiskThresholdGb: 0,
      lowDiskAction: "invalid_action",
      protectedTitles: ["Anime:123", "Anime:123", "BadType:1", "Manga:45", ""],
    });
    assert.equal(cfg.tempMaxAgeHours, 720);
    assert.equal(cfg.watchedMaxAgeDays, 1);
    assert.equal(cfg.keepLatestWatched, 100);
    assert.equal(cfg.lowDiskThresholdGb, 1);
    assert.equal(cfg.lowDiskAction, "warn_and_clean_safe");
    assert.deepEqual(cfg.protectedTitles, ["Anime:123", "Manga:45"]);
  });
});

describe("Storage Sense path safety", () => {
  let tmpBase;
  let roots;

  beforeEach(() => {
    tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "sv-storage-test-"));
    roots = makeFixtureRoots(tmpBase);
  });

  afterEach(() => {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  });

  it("allows files strictly inside managed roots", async () => {
    const file = path.join(roots.tempDir, "stale.tmp");
    fs.writeFileSync(file, "abc");
    const resolved = await assertWithinManagedRoot(file, roots.deletableRoots);
    assert.ok(resolved.endsWith("stale.tmp"));
  });

  it("blocks path traversal outside managed roots", async () => {
    const outside = path.join(roots.tempDir, "..", "..", "etc", "passwd");
    await assert.rejects(
      () => assertWithinManagedRoot(outside, roots.deletableRoots),
      { code: "OUTSIDE_MANAGED_ROOT" },
    );
  });

  it("blocks deleting the root directory itself", async () => {
    await assert.rejects(
      () => assertWithinManagedRoot(roots.tempDir, roots.deletableRoots),
      { code: "OUTSIDE_MANAGED_ROOT" },
    );
  });

  it("blocks symlinks pointing outside managed roots", async () => {
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "sv-outside-"));
    const outsideFile = path.join(outsideDir, "secret.txt");
    fs.writeFileSync(outsideFile, "do-not-delete");
    const linkPath = path.join(roots.tempDir, "escape.tmp");
    fs.symlinkSync(outsideFile, linkPath);

    try {
      await assert.rejects(
        () => safeRemovePath(linkPath, roots.deletableRoots),
        { code: "OUTSIDE_MANAGED_ROOT" },
      );
      assert.equal(fs.existsSync(outsideFile), true);
    } finally {
      fs.rmSync(outsideDir, { recursive: true, force: true });
    }
  });
});

describe("Storage Sense overview, developerMode, preview & execute", () => {
  let tmpBase;
  let roots;

  beforeEach(() => {
    tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "sv-storage-flow-"));
    roots = makeFixtureRoots(tmpBase);
  });

  afterEach(() => {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  });

  it("omits dev-only categories when developerMode is false and includes them when true", async () => {
    const nonDev = await getStorageOverview({
      roots,
      settings: { developerMode: false, storageSense: {} },
    });
    assert.equal(nonDev.developerMode, false);
    assert.ok(nonDev.categories.anime);
    assert.ok(nonDev.categories.temp);
    assert.equal(nonDev.categories.whisperModels, undefined);
    assert.equal(nonDev.categories.enrichmentCache, undefined);
    assert.equal(nonDev.categories.logs, undefined);
    assert.equal(nonDev.categories.database, undefined);

    const dev = await getStorageOverview({
      roots,
      settings: { developerMode: true, storageSense: {} },
    });
    assert.equal(dev.developerMode, true);
    assert.ok(dev.categories.whisperModels);
    assert.ok(dev.categories.enrichmentCache);
    assert.ok(dev.categories.logs);
    assert.ok(dev.categories.database);
  });

  it("enforces HTTP 403 server-side for dev-only categories when developerMode is false", async () => {
    for (const cat of ["whisperModels", "enrichmentCache", "logs", "vacuumDb"]) {
      await assert.rejects(
        () =>
          resolveCleanupCandidates(
            { mode: "category", categories: [cat] },
            { roots, settings: { developerMode: false } },
          ),
        (err) => err.status === 403,
      );
    }
  });

  it("filters stale temp files accurately and deletes only eligible ones", async () => {
    const nowMs = Date.now();
    const oldFile = path.join(roots.tempDir, "old.tmp");
    const newFile = path.join(roots.tempDir, "new.tmp");
    fs.writeFileSync(oldFile, "1234567890");
    fs.writeFileSync(newFile, "abcdef");

    const oldTime = new Date(nowMs - 48 * 3600 * 1000);
    fs.utimesSync(oldFile, oldTime, oldTime);

    const settings = {
      developerMode: false,
      storageSense: { autoPurgeTemp: true, tempMaxAgeHours: 24 },
    };

    const preview = await resolveCleanupCandidates(
      { mode: "rules" },
      { roots, settings, nowMs, activeIds: new Set() },
    );
    assert.equal(preview.itemCount, 1);
    assert.equal(preview.items[0].path, oldFile);
    assert.equal(preview.totalBytes, 10);

    const result = await executeCleanup(
      { mode: "rules" },
      { roots, settings, nowMs, activeIds: new Set() },
    );
    assert.equal(result.success, true);
    assert.equal(result.deletedCount, 1);
    assert.equal(result.freedBytes, 10);
    assert.equal(fs.existsSync(oldFile), false);
    assert.equal(fs.existsSync(newFile), true);
  });

  it("skips active queue items during preview and cleanup", async () => {
    const activeFile = path.join(roots.tempDir, "anime-active-123.part");
    fs.writeFileSync(activeFile, "partial-data");
    const oldTime = new Date(Date.now() - 48 * 3600 * 1000);
    fs.utimesSync(activeFile, oldTime, oldTime);

    const preview = await resolveCleanupCandidates(
      { mode: "rules" },
      {
        roots,
        settings: {
          developerMode: false,
          storageSense: { autoPurgeTemp: true, tempMaxAgeHours: 1 },
        },
        activeIds: new Set(["anime-active-123"]),
      },
    );
    assert.equal(preview.itemCount, 0);
    assert.equal(preview.skippedActiveCount, 1);
    assert.equal(fs.existsSync(activeFile), true);

    assert.equal(
      isCandidateActive(
        { mediaId: "m1" },
        new Set(["m1"]),
        new Set(),
      ),
      true,
    );
  });
});
