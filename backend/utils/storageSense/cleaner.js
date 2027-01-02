"use strict";

const fs = require("fs");
const path = require("path");
const { run, exec } = require("../db");
const { clearCache } = require("../ImageCacheManager");
const { settingfetch } = require("../settings");
const { logger } = require("../AppLogger");
const { cleanupEmptyDownloadFolder } = require("../../download");
const { resolveManagedRoots, assertWithinManagedRoot } = require("./roots");
const { resolveCleanupCandidates } = require("./rules");
const { invalidateScanCache } = require("./scanner");

let cleanupInFlight = false;

/**
 * Safely delete a file or directory inside `allowedRoots`, refusing external symlinks.
 * @param {string} targetPath
 * @param {string[]} allowedRoots
 */
async function safeRemovePath(targetPath, allowedRoots) {
  const canonical = await assertWithinManagedRoot(targetPath, allowedRoots, {
    allowEqualToRoot: false,
  });
  const st = await fs.promises.lstat(canonical);
  if (st.isSymbolicLink()) {
    const err = new Error("Refusing to remove symlink");
    err.code = "SYMLINK_REFUSED";
    throw err;
  }
  if (st.isDirectory()) {
    await fs.promises.rm(canonical, { recursive: true, force: true });
  } else {
    await fs.promises.unlink(canonical);
  }
}

/**
 * Placeholder hook for DB sync after media file deletion.
 * StrawVerse tracks downloaded episodes/chapters directly from disk,
 * so removing the file + calling cleanupEmptyDownloadFolder() keeps state in sync.
 */
async function syncDbAfterDeletion() {
  return;
}

/**
 * Execute cleanup using the exact same candidate resolver as Preview.
 * Enforces a single-flight mutex.
 *
 * @param {object} request
 * @param {object} [options]
 * @returns {Promise<{ success: boolean, freedBytes: number, deletedCount: number, skippedActiveCount: number, errors: Array<{ path: string, code: string, message: string }> }>}
 */
async function executeCleanup(request, options = {}) {
  if (cleanupInFlight) {
    const err = new Error("Another storage cleanup is already running.");
    err.status = 409;
    err.code = "CLEANUP_IN_PROGRESS";
    throw err;
  }

  cleanupInFlight = true;
  try {
    const settings = options.settings || (await settingfetch()) || {};
    const roots = options.roots || (await resolveManagedRoots(settings));
    const plan = await resolveCleanupCandidates(request, {
      ...options,
      settings,
      roots,
    });

    const allowedLogRoots = [roots.userDataDir];
    if (roots.externalLogDir) allowedLogRoots.push(roots.externalLogDir);

    let freedBytes = 0;
    let deletedCount = 0;
    const errors = [];
    const touchedFolders = new Map();

    for (const item of plan.items) {
      try {
        if (item.category === "imageCache") {
          await clearCache();
          freedBytes += Number(item.bytes) || 0;
          deletedCount += 1;
          continue;
        }

        if (item.category === "enrichmentCache") {
          await run("DELETE FROM MediaEnrichmentCache");
          freedBytes += Number(item.bytes) || 0;
          deletedCount += 1;
          continue;
        }

        if (item.category === "vacuumDb") {
          await exec("VACUUM");
          deletedCount += 1;
          continue;
        }

        if (item.category === "logs") {
          const baseName = path.basename(item.path);
          if (baseName === "app.log") {
            // Never unlink active app.log
            continue;
          }
          await safeRemovePath(item.path, allowedLogRoots);
          freedBytes += Number(item.bytes) || 0;
          deletedCount += 1;
          continue;
        }

        if (item.category === "whisperModels") {
          if (!roots.whisperModelsDir) continue;
          const canonical = await assertWithinManagedRoot(
            item.path,
            [roots.whisperModelsDir],
            { allowEqualToRoot: true },
          );
          await fs.promises.rm(canonical, { recursive: true, force: true });
          freedBytes += Number(item.bytes) || 0;
          deletedCount += 1;
          continue;
        }

        // Standard file / folder deletion (temp, anime, manga, movies)
        await safeRemovePath(item.path, roots.deletableRoots);
        freedBytes += Number(item.bytes) || 0;
        deletedCount += 1;

        if (item.type && item.mediaId) {
          const isWholeFolder = request.mode === "titles";
          await syncDbAfterDeletion(
            item.type,
            item.mediaId,
            Number.isFinite(item.itemNumber) ? item.itemNumber : null,
            isWholeFolder,
          );
          const parentDir = isWholeFolder ? item.path : path.dirname(item.path);
          touchedFolders.set(`${item.type}:${item.mediaId}`, {
            folderPath: parentDir,
            type: item.type,
            id: item.mediaId,
          });
        }
      } catch (err) {
        if (err && err.code === "ENOENT") {
          // Already removed externally; skip silently
          continue;
        }
        const code = err?.code || "DELETE_FAILED";
        errors.push({
          path: item.path,
          code,
          message: err?.message || "Failed to delete item",
        });
        logger.warn(
          `[StorageSense] Cleanup error (${code}) for ${item.path}: ${err?.message}`,
        );
      }
    }

    for (const folder of touchedFolders.values()) {
      try {
        await cleanupEmptyDownloadFolder(
          folder.folderPath,
          folder.type,
          folder.id,
        );
      } catch (_) {}
    }

    invalidateScanCache();

    return {
      success: errors.length === 0,
      freedBytes,
      deletedCount,
      skippedActiveCount: plan.skippedActiveCount,
      errors,
    };
  } finally {
    cleanupInFlight = false;
  }
}

/**
 * Check if a cleanup sweep is currently executing.
 * @returns {boolean}
 */
function isCleanupInFlight() {
  return cleanupInFlight;
}

module.exports = {
  executeCleanup,
  safeRemovePath,
  syncDbAfterDeletion,
  isCleanupInFlight,
};
