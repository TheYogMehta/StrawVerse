"use strict";

const fs = require("fs");
const path = require("path");
const { queryAll, queryOne } = require("../db");
const { isMediaFile } = require("../constants");
const { settingfetch } = require("../settings");
const { resolveManagedRoots, getVolumeStats } = require("./roots");
const {
  sanitizeStorageSenseSettings,
  makeProtectedKey,
} = require("./config");

const SCAN_CACHE_TTL_MS = 30_000;
const TEMP_FILE_RE = /\.(tmp|part|partial|download|aria2)$/i;

let cachedOverview = null;
let cachedAt = 0;
let cachedDevMode = false;
let inFlightScan = null;

/**
 * Invalidate the in-memory storage overview cache.
 */
function invalidateScanCache() {
  cachedOverview = null;
  cachedAt = 0;
}

/**
 * Recursively measure a directory's size and file count without following symlinks.
 * @param {string} dirPath
 * @returns {Promise<{ bytes: number, fileCount: number, tempBytes: number, tempCount: number, latestMtimeMs: number }>}
 */
async function measureDirectory(dirPath) {
  let bytes = 0;
  let fileCount = 0;
  let tempBytes = 0;
  let tempCount = 0;
  let latestMtimeMs = 0;

  if (!dirPath) {
    return { bytes, fileCount, tempBytes, tempCount, latestMtimeMs };
  }

  const stack = [dirPath];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = await fs.promises.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        stack.push(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        const st = await fs.promises.lstat(fullPath);
        if (!st.isFile()) continue;
        const size = Number(st.size) || 0;
        const mtime = Number(st.mtimeMs) || 0;
        if (mtime > latestMtimeMs) latestMtimeMs = mtime;
        if (TEMP_FILE_RE.test(entry.name)) {
          tempBytes += size;
          tempCount += 1;
        } else {
          bytes += size;
          fileCount += 1;
        }
      } catch {
        continue;
      }
    }
  }

  return { bytes, fileCount, tempBytes, tempCount, latestMtimeMs };
}

/**
 * Measure a single file safely (no symlink traversal).
 * @param {string} filePath
 * @returns {Promise<{ bytes: number, exists: boolean }>}
 */
async function measureFile(filePath) {
  if (!filePath) return { bytes: 0, exists: false };
  try {
    const st = await fs.promises.lstat(filePath);
    if (!st.isFile()) return { bytes: 0, exists: false };
    return { bytes: Number(st.size) || 0, exists: true };
  } catch {
    return { bytes: 0, exists: false };
  }
}

/**
 * Count completed watched/read items per media ID from SQLite.
 * @returns {Promise<{ Anime: Map<string, number>, Movies: Map<string, number>, Manga: Map<string, number> }>}
 */
async function loadCompletedCounts() {
  const result = {
    Anime: new Map(),
    Movies: new Map(),
    Manga: new Map(),
  };

  try {
    const rows = await queryAll(
      "SELECT anime_id as id, COUNT(DISTINCT episode_number) as cnt FROM WatchHistory WHERE is_completed = 1 GROUP BY anime_id",
    );
    for (const r of rows || []) {
      result.Anime.set(String(r.id), Number(r.cnt) || 0);
    }
  } catch (_) {}

  try {
    const rows = await queryAll(
      "SELECT movie_id as id, COUNT(*) as cnt FROM SeriesMovieWatchHistory WHERE is_completed = 1 GROUP BY movie_id",
    );
    for (const r of rows || []) {
      result.Movies.set(String(r.id), Number(r.cnt) || 0);
    }
  } catch (_) {}

  try {
    const rows = await queryAll(
      "SELECT manga_id as id, COUNT(DISTINCT chapter_number) as cnt FROM ReadHistory WHERE is_completed = 1 GROUP BY manga_id",
    );
    for (const r of rows || []) {
      result.Manga.set(String(r.id), Number(r.cnt) || 0);
    }
  } catch (_) {}

  return result;
}

/**
 * Load metadata map for a media type indexed by folder_name (lowercased) and id.
 * @param {"Anime"|"Manga"|"Movies"} type
 * @returns {Promise<Map<string, object>>}
 */
async function loadMediaMetaByFolder(type) {
  const byFolder = new Map();
  const table = type;
  try {
    const rows = await queryAll(`SELECT id, title, folder_name FROM ${table}`);
    for (const row of rows || []) {
      if (row.folder_name) {
        byFolder.set(String(row.folder_name).toLowerCase(), row);
      }
      if (row.id) {
        byFolder.set(String(row.id).toLowerCase(), row);
      }
    }
  } catch (_) {}
  return byFolder;
}

/**
 * Scan one media root directory (Anime, Manga, or Movies) and return aggregate + per-title usage.
 * @param {"Anime"|"Manga"|"Movies"} type
 * @param {string} rootDir
 * @param {Set<string>} protectedSet
 * @param {Map<string, number>} completedMap
 * @returns {Promise<{ bytes: number, fileCount: number, tempBytes: number, tempCount: number, titles: object[] }>}
 */
async function scanMediaType(type, rootDir, protectedSet, completedMap) {
  let bytes = 0;
  let fileCount = 0;
  let tempBytes = 0;
  let tempCount = 0;
  const titles = [];

  if (!rootDir) return { bytes, fileCount, tempBytes, tempCount, titles };

  let entries;
  try {
    entries = await fs.promises.readdir(rootDir, { withFileTypes: true });
  } catch {
    return { bytes, fileCount, tempBytes, tempCount, titles };
  }

  const metaByFolder = await loadMediaMetaByFolder(type);

  for (const entry of entries) {
    const fullPath = path.join(rootDir, entry.name);
    if (entry.isSymbolicLink()) continue;

    if (entry.isFile()) {
      try {
        const st = await fs.promises.lstat(fullPath);
        if (!st.isFile()) continue;
        const size = Number(st.size) || 0;
        if (TEMP_FILE_RE.test(entry.name)) {
          tempBytes += size;
          tempCount += 1;
        } else {
          bytes += size;
          fileCount += 1;
        }
      } catch (_) {}
      continue;
    }

    if (!entry.isDirectory()) continue;

    const stats = await measureDirectory(fullPath);
    bytes += stats.bytes;
    fileCount += stats.fileCount;
    tempBytes += stats.tempBytes;
    tempCount += stats.tempCount;

    if (stats.bytes === 0 && stats.fileCount === 0) continue;

    const meta = metaByFolder.get(entry.name.toLowerCase()) || null;
    const id = meta ? String(meta.id) : entry.name;
    const title = meta && meta.title ? String(meta.title) : entry.name;
    const mediaItemCount = await countMediaFiles(fullPath, type);

    titles.push({
      type,
      id,
      title,
      folderName: entry.name,
      bytes: stats.bytes,
      fileCount: stats.fileCount,
      itemCount: mediaItemCount,
      watchedItemCount: completedMap.get(id) || 0,
      protected: protectedSet.has(makeProtectedKey(type, id)),
      lastAccessed: stats.latestMtimeMs
        ? new Date(stats.latestMtimeMs).toISOString()
        : null,
    });
  }

  return { bytes, fileCount, tempBytes, tempCount, titles };
}

/**
 * Count actual media files (video/manga) inside a title folder.
 * @param {string} dirPath
 * @param {"Anime"|"Manga"|"Movies"} type
 * @returns {Promise<number>}
 */
async function countMediaFiles(dirPath, type) {
  let count = 0;
  const stack = [dirPath];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = await fs.promises.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile() && isMediaFile(entry.name, type)) {
        count += 1;
      }
    }
  }
  return count;
}

/**
 * Measure internal app logs (app.log, app-previous.log, crash.log + external log dir).
 * @param {object} roots
 * @returns {Promise<{ bytes: number, fileCount: number }>}
 */
async function measureLogs(roots) {
  let bytes = 0;
  let fileCount = 0;

  const coreLogs = ["app.log", "app-previous.log", "crash.log"].map((f) =>
    path.join(roots.userDataDir, f),
  );
  for (const fp of coreLogs) {
    const info = await measureFile(fp);
    if (info.exists) {
      bytes += info.bytes;
      fileCount += 1;
    }
  }

  if (
    roots.externalLogDir &&
    path.resolve(roots.externalLogDir) !== path.resolve(roots.userDataDir)
  ) {
    const ext = await measureDirectory(roots.externalLogDir);
    bytes += ext.bytes;
    fileCount += ext.fileCount;
  }

  return { bytes, fileCount };
}

/**
 * Estimate MediaEnrichmentCache size from SQLite.
 * @returns {Promise<{ bytes: number, fileCount: number }>}
 */
async function measureEnrichmentCache() {
  try {
    const row = await queryOne(
      "SELECT COUNT(*) as cnt, COALESCE(SUM(LENGTH(payload_json)), 0) as totalBytes FROM MediaEnrichmentCache",
    );
    return {
      bytes: Number(row?.totalBytes) || 0,
      fileCount: Number(row?.cnt) || 0,
    };
  } catch {
    return { bytes: 0, fileCount: 0 };
  }
}

/**
 * Measure SQLite database.db (+ WAL/SHM sidecars).
 * @param {string} databasePath
 * @returns {Promise<{ bytes: number, fileCount: number }>}
 */
async function measureDatabase(databasePath) {
  let bytes = 0;
  let fileCount = 0;
  for (const suffix of ["", "-wal", "-shm"]) {
    const info = await measureFile(databasePath + suffix);
    if (info.exists) {
      bytes += info.bytes;
      fileCount += 1;
    }
  }
  return { bytes, fileCount };
}

/**
 * Perform a fresh storage scan (deduplicated via single-flight promise).
 * @param {{ refresh?: boolean, settings?: object, roots?: object }} [options]
 * @returns {Promise<object>}
 */
async function getStorageOverview(options = {}) {
  const settings = options.settings || (await settingfetch()) || {};
  const developerMode = Boolean(settings.developerMode);
  const useCache = !options.refresh && !options.roots && !options.settings;

  if (
    useCache &&
    cachedOverview &&
    cachedDevMode === developerMode &&
    Date.now() - cachedAt < SCAN_CACHE_TTL_MS
  ) {
    return cachedOverview;
  }

  if (useCache && inFlightScan && cachedDevMode === developerMode) {
    return inFlightScan;
  }

  const runScan = async () => {
    const roots = options.roots || (await resolveManagedRoots(settings));
    const storageSettings = sanitizeStorageSenseSettings(settings.storageSense);
    const protectedSet = new Set(storageSettings.protectedTitles);
    const completedCounts = await loadCompletedCounts();

    const [
      animeScan,
      mangaScan,
      moviesScan,
      imageCacheScan,
      tempDirScan,
      volumes,
    ] = await Promise.all([
      scanMediaType("Anime", roots.animeDir, protectedSet, completedCounts.Anime),
      scanMediaType("Manga", roots.mangaDir, protectedSet, completedCounts.Manga),
      scanMediaType(
        "Movies",
        roots.moviesDir,
        protectedSet,
        completedCounts.Movies,
      ),
      measureDirectory(roots.imageCacheDir),
      measureDirectory(roots.tempDir),
      getVolumeStats(roots),
    ]);

    const tempBytes =
      tempDirScan.bytes +
      tempDirScan.tempBytes +
      animeScan.tempBytes +
      mangaScan.tempBytes +
      moviesScan.tempBytes;
    const tempFileCount =
      tempDirScan.fileCount +
      tempDirScan.tempCount +
      animeScan.tempCount +
      mangaScan.tempCount +
      moviesScan.tempCount;

    const categories = {
      anime: {
        bytes: animeScan.bytes,
        fileCount: animeScan.fileCount,
        devOnly: false,
        supported: true,
        path: roots.animeDir,
      },
      manga: {
        bytes: mangaScan.bytes,
        fileCount: mangaScan.fileCount,
        devOnly: false,
        supported: true,
        path: roots.mangaDir,
      },
      movies: {
        bytes: moviesScan.bytes,
        fileCount: moviesScan.fileCount,
        devOnly: false,
        supported: true,
        path: roots.moviesDir,
      },
      imageCache: {
        bytes: imageCacheScan.bytes,
        fileCount: imageCacheScan.fileCount,
        devOnly: false,
        supported: true,
        path: roots.imageCacheDir,
      },
      temp: {
        bytes: tempBytes,
        fileCount: tempFileCount,
        devOnly: false,
        supported: true,
        path: roots.tempDir,
      },
    };

    if (developerMode) {
      const [whisperScan, enrichmentScan, logsScan, dbScan] = await Promise.all([
        roots.whisperModelsDir
          ? measureDirectory(roots.whisperModelsDir)
          : Promise.resolve({ bytes: 0, fileCount: 0 }),
        measureEnrichmentCache(),
        measureLogs(roots),
        measureDatabase(roots.databasePath),
      ]);

      categories.whisperModels = {
        bytes: whisperScan.bytes,
        fileCount: whisperScan.fileCount,
        devOnly: true,
        supported: Boolean(roots.isDesktop && roots.whisperModelsDir),
        path: roots.whisperModelsDir || undefined,
      };
      categories.enrichmentCache = {
        bytes: enrichmentScan.bytes,
        fileCount: enrichmentScan.fileCount,
        devOnly: true,
        supported: true,
      };
      categories.logs = {
        bytes: logsScan.bytes,
        fileCount: logsScan.fileCount,
        devOnly: true,
        supported: true,
        path: roots.externalLogDir || roots.userDataDir,
      };
      categories.database = {
        bytes: dbScan.bytes,
        fileCount: dbScan.fileCount,
        devOnly: true,
        supported: true,
        path: roots.databasePath,
      };
    }

    const titles = [
      ...animeScan.titles,
      ...mangaScan.titles,
      ...moviesScan.titles,
    ].sort((a, b) => b.bytes - a.bytes);

    let totalManagedBytes = 0;
    for (const cat of Object.values(categories)) {
      totalManagedBytes += Number(cat.bytes) || 0;
    }

    const overview = {
      scannedAt: new Date().toISOString(),
      developerMode,
      volumes,
      totalManagedBytes,
      categories,
      titles,
      settings: storageSettings,
    };

    if (useCache) {
      cachedOverview = overview;
      cachedAt = Date.now();
      cachedDevMode = developerMode;
    }

    return overview;
  };

  if (!useCache) {
    return runScan();
  }

  cachedDevMode = developerMode;
  inFlightScan = runScan().finally(() => {
    inFlightScan = null;
  });
  return inFlightScan;
}

module.exports = {
  TEMP_FILE_RE,
  SCAN_CACHE_TTL_MS,
  getStorageOverview,
  invalidateScanCache,
  measureDirectory,
  measureFile,
};
