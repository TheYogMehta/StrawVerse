"use strict";

const { settingfetch, settingupdate } = require("../settings");
const { pauseQueue } = require("../queue");
const { logger } = require("../AppLogger");
const { resolveManagedRoots, getDiskSpaceForPath } = require("./roots");
const { executeCleanup, isCleanupInFlight } = require("./cleaner");
const { sanitizeStorageSenseSettings } = require("./config");

const STARTUP_DELAY_MS = 45_000;
const INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours
const BYTES_PER_GB = 1024 * 1024 * 1024;

let started = false;
let startupTimer = null;
let intervalTimer = null;

/**
 * Notify renderer UI when free disk space drops below threshold.
 * @param {{ freeBytes: number, thresholdBytes: number, targetDir: string, action: string }} payload
 */
function emitLowSpaceAlert(payload) {
  try {
    if (typeof global.sendToRenderer === "function") {
      global.sendToRenderer("storage-low-space", payload);
    }
  } catch (_) {}
}

/**
 * Run automated rules sweep quietly (never throws, skips if mutex is held).
 * @param {{ reason?: string }} [options]
 * @returns {Promise<{ ran: boolean, freedBytes: number, deletedCount: number }>}
 */
async function runScheduledSweep(options = {}) {
  if (isCleanupInFlight()) {
    return { ran: false, freedBytes: 0, deletedCount: 0 };
  }

  try {
    const settings = await settingfetch();
    const rules = sanitizeStorageSenseSettings(settings?.storageSense);
    if (!rules.autoPurgeTemp && !rules.autoDeleteWatched) {
      return { ran: false, freedBytes: 0, deletedCount: 0 };
    }

    const result = await executeCleanup(
      { mode: "rules" },
      { settings },
    );

    const updated = sanitizeStorageSenseSettings({
      ...rules,
      lastAutoRunAt: new Date().toISOString(),
      lastAutoRunFreedBytes: result.freedBytes,
    });
    await settingupdate({ storageSense: updated });

    if (result.deletedCount > 0) {
      logger.info(
        `[StorageSense] Auto sweep (${options.reason || "scheduled"}) freed ${result.freedBytes} bytes across ${result.deletedCount} items.`,
      );
    }

    return {
      ran: true,
      freedBytes: result.freedBytes,
      deletedCount: result.deletedCount,
    };
  } catch (err) {
    logger.warn(`[StorageSense] Auto sweep skipped/failed: ${err.message}`);
    return { ran: false, freedBytes: 0, deletedCount: 0 };
  }
}

/**
 * Check free space on the target download volume against the configured low-disk threshold.
 * When `lowDiskGuardEnabled` is true and free space < threshold:
 * - Always emits `storage-low-space`.
 * - If `warn_and_clean_safe`, runs safe temp + image cache cleanup (and watched media if enabled).
 * - If `warn_and_pause_downloads`, pauses queue and returns `{ blocked: true }`.
 *
 * @param {string} [targetDir]
 * @returns {Promise<{ low: boolean, blocked: boolean, freeBytes: number|null, thresholdBytes: number }>}
 */
async function checkLowDiskSpace(targetDir) {
  try {
    const settings = await settingfetch();
    const rules = sanitizeStorageSenseSettings(settings?.storageSense);
    const thresholdBytes = rules.lowDiskThresholdGb * BYTES_PER_GB;

    if (!rules.lowDiskGuardEnabled) {
      return { low: false, blocked: false, freeBytes: null, thresholdBytes };
    }

    const roots = await resolveManagedRoots(settings);
    const checkDir = targetDir || roots.animeDir;
    const space = await getDiskSpaceForPath(checkDir);
    if (!space.available || space.freeBytes === null) {
      return { low: false, blocked: false, freeBytes: null, thresholdBytes };
    }

    if (space.freeBytes >= thresholdBytes) {
      return {
        low: false,
        blocked: false,
        freeBytes: space.freeBytes,
        thresholdBytes,
      };
    }

    emitLowSpaceAlert({
      freeBytes: space.freeBytes,
      thresholdBytes,
      targetDir: checkDir,
      action: rules.lowDiskAction,
    });

    if (rules.lowDiskAction === "warn_and_clean_safe" && !isCleanupInFlight()) {
      try {
        await executeCleanup(
          { mode: "category", categories: ["temp", "imageCache"] },
          { settings, roots },
        );
        if (rules.autoDeleteWatched) {
          await executeCleanup(
            { mode: "rules" },
            { settings, roots },
          );
        }
      } catch (err) {
        logger.warn(
          `[StorageSense] Low-disk auto-clean failed: ${err.message}`,
        );
      }
      const recheck = await getDiskSpaceForPath(checkDir);
      return {
        low: recheck.available && recheck.freeBytes < thresholdBytes,
        blocked: false,
        freeBytes: recheck.freeBytes,
        thresholdBytes,
      };
    }

    if (rules.lowDiskAction === "warn_and_pause_downloads") {
      try {
        pauseQueue();
      } catch (_) {}
      return {
        low: true,
        blocked: true,
        freeBytes: space.freeBytes,
        thresholdBytes,
      };
    }

    return {
      low: true,
      blocked: false,
      freeBytes: space.freeBytes,
      thresholdBytes,
    };
  } catch {
    return { low: false, blocked: false, freeBytes: null, thresholdBytes: 0 };
  }
}

/**
 * Start background Storage Sense scheduler (idempotent, unref'd timers so Node/Electron can exit cleanly).
 */
function startStorageSenseScheduler() {
  if (started) return;
  started = true;

  startupTimer = setTimeout(() => {
    runScheduledSweep({ reason: "startup" }).catch(() => {});
  }, STARTUP_DELAY_MS);
  if (typeof startupTimer.unref === "function") startupTimer.unref();

  intervalTimer = setInterval(() => {
    runScheduledSweep({ reason: "interval" }).catch(() => {});
  }, INTERVAL_MS);
  if (typeof intervalTimer.unref === "function") intervalTimer.unref();
}

/**
 * Stop background scheduler (used in tests/shutdown).
 */
function stopStorageSenseScheduler() {
  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  if (intervalTimer) {
    clearInterval(intervalTimer);
    intervalTimer = null;
  }
  started = false;
}

module.exports = {
  startStorageSenseScheduler,
  stopStorageSenseScheduler,
  runScheduledSweep,
  checkLowDiskSpace,
};
