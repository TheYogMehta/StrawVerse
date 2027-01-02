"use strict";

const fs = require("fs");
const path = require("path");
const { queryAll, queryOne } = require("../db");
const {
  isMediaFile,
  getEpisodeNumberFromFilename,
  getChapterNumberFromFilename,
} = require("../constants");
const { getQueue } = require("../queue");
const { settingfetch } = require("../settings");
const { resolveManagedRoots } = require("./roots");
const { TEMP_FILE_RE, measureDirectory, measureFile } = require("./scanner");
const {
  VALID_MEDIA_TYPES,
  VALID_CATEGORIES,
  DEV_ONLY_CATEGORY_SET,
  sanitizeStorageSenseSettings,
  makeProtectedKey,
} = require("./config");

const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

/**
 * Collect IDs and path fragments currently referenced by DownloadQueue.
 * @returns {Set<string>}
 */
function getActiveQueueIdentifiers() {
  const active = new Set();
  try {
    const queue = getQueue();
    if (!Array.isArray(queue)) return active;
    for (const item of queue) {
      if (!item) continue;
      const status = String(item.status || "").toLowerCase();
      if (
        status &&
        status !== "queued" &&
        status !== "downloading" &&
        status !== "paused"
      ) {
        continue;
      }
      if (item.id !== undefined && item.id !== null) active.add(String(item.id));
      if (item.animeId) active.add(String(item.animeId));
      if (item.mangaId) active.add(String(item.mangaId));
      if (item.movieId) active.add(String(item.movieId));
      if (item.mediaId) active.add(String(item.mediaId));
      if (item.outputPath) active.add(path.resolve(String(item.outputPath)));
    }
  } catch (_) {}
  return active;
}

/**
 * Check whether any candidate path/mediaId matches an active queue item or active playback.
 * @param {{ path?: string, mediaId?: string }} candidate
 * @param {Set<string>} activeIds
 * @param {Set<string>} activePlaybackIds
 * @returns {boolean}
 */
function isCandidateActive(candidate, activeIds, activePlaybackIds) {
  if (candidate.mediaId) {
    const idStr = String(candidate.mediaId);
    if (activeIds.has(idStr) || activePlaybackIds.has(idStr)) {
      return true;
    }
  }
  if (candidate.path) {
    const resolved = path.resolve(candidate.path);
    if (activeIds.has(resolved) || activePlaybackIds.has(resolved)) {
      return true;
    }
    for (const activeEntry of activeIds) {
      if (
        activeEntry &&
        activeEntry.length >= 6 &&
        !activeEntry.includes(path.sep) &&
        resolved.includes(activeEntry)
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Walk a directory and collect stale temp/partial files older than `maxAgeMs`.
 * @param {string} rootDir
 * @param {number} maxAgeMs
 * @param {boolean} onlyTempExtension
 * @param {number} nowMs
 * @returns {Promise<object[]>}
 */
async function collectTempFiles(rootDir, maxAgeMs, onlyTempExtension, nowMs) {
  const results = [];
  if (!rootDir) return results;

  const stack = [rootDir];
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
        continue;
      }
      if (!entry.isFile()) continue;
      if (onlyTempExtension && !TEMP_FILE_RE.test(entry.name)) continue;

      try {
        const st = await fs.promises.lstat(fullPath);
        if (!st.isFile()) continue;
        const ageMs = nowMs - Number(st.mtimeMs || 0);
        if (maxAgeMs > 0 && ageMs < maxAgeMs) continue;
        results.push({
          category: "temp",
          label: entry.name,
          path: fullPath,
          bytes: Number(st.size) || 0,
          reason:
            maxAgeMs > 0
              ? `Temp/partial file older than ${Math.round(maxAgeMs / MS_PER_HOUR)}h`
              : "Temp/partial file",
        });
      } catch {
        continue;
      }
    }
  }

  return results;
}

/**
 * Collect completed watched/read media candidates eligible for auto-deletion.
 * @param {object} roots
 * @param {object} rules
 * @param {number} nowMs
 * @returns {Promise<object[]>}
 */
async function collectWatchedMediaCandidates(roots, rules, nowMs) {
  const candidates = [];
  const protectedSet = new Set(rules.protectedTitles || []);
  const cutoffIso = new Date(
    nowMs - rules.watchedMaxAgeDays * MS_PER_DAY,
  ).toISOString();
  const keepLatest = Number(rules.keepLatestWatched) || 0;

  const typeConfigs = [
    {
      type: "Anime",
      rootDir: roots.animeDir,
      historySql:
        "SELECT anime_id as media_id, episode_number as item_num, COALESCE(completed_at, last_watched) as done_at FROM WatchHistory WHERE is_completed = 1",
      mediaTable: "Anime",
    },
    {
      type: "Manga",
      rootDir: roots.mangaDir,
      historySql:
        "SELECT manga_id as media_id, chapter_number as item_num, COALESCE(completed_at, last_read) as done_at FROM ReadHistory WHERE is_completed = 1",
      mediaTable: "Manga",
    },
    {
      type: "Movies",
      rootDir: roots.moviesDir,
      historySql:
        "SELECT movie_id as media_id, episode_number as item_num, COALESCE(completed_at, last_watched) as done_at FROM SeriesMovieWatchHistory WHERE is_completed = 1",
      mediaTable: "Movies",
    },
  ];

  for (const cfg of typeConfigs) {
    let historyRows = [];
    let mediaRows = [];
    try {
      historyRows = (await queryAll(cfg.historySql)) || [];
      mediaRows =
        (await queryAll(`SELECT id, title, folder_name FROM ${cfg.mediaTable}`)) ||
        [];
    } catch {
      continue;
    }

    const mediaById = new Map();
    for (const m of mediaRows) {
      mediaById.set(String(m.id), m);
    }

    // Group completed rows by media_id
    const byMedia = new Map();
    for (const row of historyRows) {
      const id = String(row.media_id);
      if (!byMedia.has(id)) byMedia.set(id, []);
      byMedia.get(id).push(row);
    }

    for (const [mediaId, rows] of byMedia.entries()) {
      if (protectedSet.has(makeProtectedKey(cfg.type, mediaId))) continue;
      const meta = mediaById.get(mediaId);
      if (!meta || !meta.folder_name) continue;

      const folderPath = path.join(cfg.rootDir, meta.folder_name);
      const localFiles = await listLocalMediaFiles(folderPath, cfg.type);
      if (localFiles.length === 0) continue;

      // Sort newest-first so keepLatest protects the most recent completed items
      const sorted = [...rows].sort((a, b) =>
        String(b.done_at || "").localeCompare(String(a.done_at || "")),
      );
      const eligibleRows = keepLatest > 0 ? sorted.slice(keepLatest) : sorted;

      const eligibleNums = new Set();
      for (const r of eligibleRows) {
        if (!r.done_at || String(r.done_at) <= cutoffIso) {
          const num = Number(r.item_num);
          if (Number.isFinite(num)) eligibleNums.add(num);
        }
      }
      if (eligibleNums.size === 0) continue;

      for (const fileInfo of localFiles) {
        const parsedNum =
          cfg.type === "Manga"
            ? getChapterNumberFromFilename(fileInfo.name)
            : getEpisodeNumberFromFilename(fileInfo.name);
        if (parsedNum === null || !eligibleNums.has(Number(parsedNum))) {
          continue;
        }
        candidates.push({
          category: cfg.type.toLowerCase(),
          label: `${meta.title || meta.folder_name} — ${fileInfo.name}`,
          path: fileInfo.path,
          bytes: fileInfo.bytes,
          reason: `Completed more than ${rules.watchedMaxAgeDays} days ago`,
          type: cfg.type,
          mediaId,
          itemNumber: Number(parsedNum),
        });
      }
    }
  }

  return candidates;
}

/**
 * List local media files recursively inside a title folder.
 * @param {string} folderPath
 * @param {"Anime"|"Manga"|"Movies"} type
 * @returns {Promise<Array<{ name: string, path: string, bytes: number }>>}
 */
async function listLocalMediaFiles(folderPath, type) {
  const out = [];
  const stack = [folderPath];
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
        try {
          const st = await fs.promises.lstat(fullPath);
          if (st.isFile()) {
            out.push({
              name: entry.name,
              path: fullPath,
              bytes: Number(st.size) || 0,
            });
          }
        } catch (_) {}
      }
    }
  }
  return out;
}

/**
 * Build candidate list for manual category cleanup.
 * @param {string} category
 * @param {object} roots
 * @param {number} nowMs
 * @returns {Promise<object[]>}
 */
async function collectCategoryCandidates(category, roots, nowMs) {
  if (category === "imageCache") {
    const stats = await measureDirectory(roots.imageCacheDir);
    if (stats.bytes === 0 && stats.fileCount === 0) return [];
    return [
      {
        category: "imageCache",
        label: `Image Cache (${stats.fileCount} files)`,
        path: roots.imageCacheDir,
        bytes: stats.bytes,
        reason: "Clear all cached posters and covers",
      },
    ];
  }

  if (category === "temp") {
    const inTempDir = await collectTempFiles(roots.tempDir, 0, false, nowMs);
    const inAnime = await collectTempFiles(roots.animeDir, 0, true, nowMs);
    const inManga = await collectTempFiles(roots.mangaDir, 0, true, nowMs);
    const inMovies = await collectTempFiles(roots.moviesDir, 0, true, nowMs);
    return [...inTempDir, ...inAnime, ...inManga, ...inMovies];
  }

  if (category === "whisperModels") {
    if (!roots.whisperModelsDir) return [];
    const stats = await measureDirectory(roots.whisperModelsDir);
    if (stats.bytes === 0 && stats.fileCount === 0) return [];
    return [
      {
        category: "whisperModels",
        label: `Whisper Models (${stats.fileCount} files)`,
        path: roots.whisperModelsDir,
        bytes: stats.bytes,
        reason: "Remove downloaded local transcription models",
      },
    ];
  }

  if (category === "enrichmentCache") {
    try {
      const row = await queryOne(
        "SELECT COUNT(*) as cnt, COALESCE(SUM(LENGTH(payload_json)), 0) as totalBytes FROM MediaEnrichmentCache",
      );
      const cnt = Number(row?.cnt) || 0;
      if (cnt === 0) return [];
      return [
        {
          category: "enrichmentCache",
          label: `Metadata Enrichment Cache (${cnt} entries)`,
          path: roots.databasePath,
          bytes: Number(row?.totalBytes) || 0,
          reason: "Clear cached trailers, credits, and enrichment payloads",
        },
      ];
    } catch {
      return [];
    }
  }

  if (category === "logs") {
    const out = [];
    for (const file of ["app-previous.log", "crash.log"]) {
      const fp = path.join(roots.userDataDir, file);
      const info = await measureFile(fp);
      if (info.exists && info.bytes > 0) {
        out.push({
          category: "logs",
          label: file,
          path: fp,
          bytes: info.bytes,
          reason: "Remove archived/crash log file",
        });
      }
    }
    if (
      roots.externalLogDir &&
      path.resolve(roots.externalLogDir) !== path.resolve(roots.userDataDir)
    ) {
      let entries = [];
      try {
        entries = await fs.promises.readdir(roots.externalLogDir, {
          withFileTypes: true,
        });
      } catch (_) {}
      for (const entry of entries) {
        if (!entry.isFile() || entry.isSymbolicLink()) continue;
        const fp = path.join(roots.externalLogDir, entry.name);
        const info = await measureFile(fp);
        if (info.exists) {
          out.push({
            category: "logs",
            label: entry.name,
            path: fp,
            bytes: info.bytes,
            reason: "Remove external session log file",
          });
        }
      }
    }
    return out;
  }

  if (category === "vacuumDb") {
    const info = await measureFile(roots.databasePath);
    return [
      {
        category: "vacuumDb",
        label: "Compact SQLite Database (VACUUM)",
        path: roots.databasePath,
        bytes: 0,
        reason: `Rebuild database.db (${(info.bytes / (1024 * 1024)).toFixed(1)} MB) to reclaim free pages`,
      },
    ];
  }

  return [];
}

/**
 * Build candidate list for deleting local files of specific titles.
 * @param {Array<{ type: string, id: string }>} titles
 * @param {object} roots
 * @returns {Promise<object[]>}
 */
async function collectTitleCandidates(titles, roots) {
  const candidates = [];
  for (const item of titles) {
    if (!item || !VALID_MEDIA_TYPES.includes(item.type) || !item.id) continue;
    const type = item.type;
    const id = String(item.id);
    const rootDir = roots.mediaRoots[type];
    if (!rootDir) continue;

    let meta = null;
    try {
      meta = await queryOne(
        `SELECT id, title, folder_name FROM ${type} WHERE id = ?`,
        [id],
      );
    } catch (_) {}

    const folderName = meta?.folder_name || id;
    const folderPath = path.join(rootDir, folderName);
    const stats = await measureDirectory(folderPath);
    if (stats.bytes === 0 && stats.fileCount === 0) continue;

    candidates.push({
      category: type.toLowerCase(),
      label: `${meta?.title || folderName} (${stats.fileCount} files)`,
      path: folderPath,
      bytes: stats.bytes,
      reason: "Delete all local downloaded files for this title",
      type,
      mediaId: id,
    });
  }
  return candidates;
}

/**
 * Unified candidate resolver powering both Preview (dry-run) and Execute.
 * Throws `{ status: 400 | 403 }` on invalid requests or unauthorized dev-only categories.
 *
 * @param {object} request
 * @param {object} [options]
 * @returns {Promise<{ totalBytes: number, itemCount: number, skippedActiveCount: number, warnings: string[], items: object[] }>}
 */
async function resolveCleanupCandidates(request, options = {}) {
  const req = request && typeof request === "object" ? request : {};
  const mode = req.mode;
  if (!["rules", "category", "titles"].includes(mode)) {
    const err = new Error('Invalid cleanup mode. Expected "rules", "category", or "titles".');
    err.status = 400;
    throw err;
  }

  const settings = options.settings || (await settingfetch()) || {};
  const developerMode = Boolean(settings.developerMode);
  const roots = options.roots || (await resolveManagedRoots(settings));
  const nowMs = options.nowMs || Date.now();
  const activeIds = options.activeIds || getActiveQueueIdentifiers();
  const activePlaybackIds = options.activePlaybackIds || new Set();

  const rules = sanitizeStorageSenseSettings(
    req.rulesOverride
      ? { ...(settings.storageSense || {}), ...req.rulesOverride }
      : settings.storageSense,
  );

  let rawCandidates = [];
  const warnings = [];

  if (mode === "category") {
    const categories = Array.isArray(req.categories) ? req.categories : [];
    if (categories.length === 0) {
      const err = new Error("At least one category is required.");
      err.status = 400;
      throw err;
    }
    for (const cat of categories) {
      if (!VALID_CATEGORIES.includes(cat)) {
        const err = new Error(`Unknown storage category: ${cat}`);
        err.status = 400;
        throw err;
      }
      if (DEV_ONLY_CATEGORY_SET.has(cat) && !developerMode) {
        const err = new Error(
          "Developer mode is required for this storage action.",
        );
        err.status = 403;
        throw err;
      }
    }
    for (const cat of categories) {
      const list = await collectCategoryCandidates(cat, roots, nowMs);
      rawCandidates.push(...list);
    }
  } else if (mode === "titles") {
    const titles = Array.isArray(req.titles) ? req.titles : [];
    if (titles.length === 0) {
      const err = new Error("At least one title is required.");
      err.status = 400;
      throw err;
    }
    rawCandidates = await collectTitleCandidates(titles, roots);
  } else {
    // mode === "rules"
    if (rules.autoPurgeTemp) {
      const maxAgeMs = rules.tempMaxAgeHours * MS_PER_HOUR;
      const inTempDir = await collectTempFiles(
        roots.tempDir,
        maxAgeMs,
        false,
        nowMs,
      );
      const inAnime = await collectTempFiles(
        roots.animeDir,
        maxAgeMs,
        true,
        nowMs,
      );
      const inManga = await collectTempFiles(
        roots.mangaDir,
        maxAgeMs,
        true,
        nowMs,
      );
      const inMovies = await collectTempFiles(
        roots.moviesDir,
        maxAgeMs,
        true,
        nowMs,
      );
      rawCandidates.push(...inTempDir, ...inAnime, ...inManga, ...inMovies);
    }

    if (rules.autoDeleteWatched) {
      const watched = await collectWatchedMediaCandidates(roots, rules, nowMs);
      rawCandidates.push(...watched);
    }

    if (!rules.autoPurgeTemp && !rules.autoDeleteWatched) {
      warnings.push("No automatic cleanup rules are currently enabled.");
    }
  }

  let skippedActiveCount = 0;
  const items = [];
  let totalBytes = 0;

  for (const candidate of rawCandidates) {
    if (
      candidate.category !== "imageCache" &&
      candidate.category !== "enrichmentCache" &&
      candidate.category !== "logs" &&
      candidate.category !== "vacuumDb" &&
      isCandidateActive(candidate, activeIds, activePlaybackIds)
    ) {
      skippedActiveCount += 1;
      continue;
    }
    if (candidate.category === "vacuumDb" && activeIds.size > 0) {
      skippedActiveCount += 1;
      warnings.push("Skipped SQLite VACUUM while downloads are active.");
      continue;
    }
    items.push(candidate);
    totalBytes += Number(candidate.bytes) || 0;
  }

  return {
    totalBytes,
    itemCount: items.length,
    skippedActiveCount,
    warnings,
    items,
  };
}

module.exports = {
  resolveCleanupCandidates,
  getActiveQueueIdentifiers,
  isCandidateActive,
  collectTempFiles,
  collectWatchedMediaCandidates,
  collectCategoryCandidates,
  collectTitleCandidates,
};
