"use strict";

/**
 * Default Storage Sense configuration and validation helpers.
 * Safe opt-in posture: stale temp purge is ON by default, while
 * watched/read auto-delete and low-disk-space guard are OFF by default.
 */

const VALID_MEDIA_TYPES = Object.freeze(["Anime", "Manga", "Movies"]);

const VALID_LOW_DISK_ACTIONS = Object.freeze([
  "warn_only",
  "warn_and_clean_safe",
  "warn_and_pause_downloads",
]);

const VALID_CATEGORIES = Object.freeze([
  "imageCache",
  "temp",
  "whisperModels",
  "enrichmentCache",
  "logs",
  "vacuumDb",
]);

const DEV_ONLY_CATEGORIES = Object.freeze([
  "whisperModels",
  "enrichmentCache",
  "logs",
  "vacuumDb",
  "database",
]);

const DEV_ONLY_CATEGORY_SET = new Set(DEV_ONLY_CATEGORIES);

const DEFAULT_STORAGE_SENSE_SETTINGS = Object.freeze({
  autoPurgeTemp: true,
  tempMaxAgeHours: 24,
  autoDeleteWatched: false,
  watchedMaxAgeDays: 14,
  keepLatestWatched: 0,
  lowDiskGuardEnabled: false,
  lowDiskThresholdGb: 5,
  lowDiskAction: "warn_and_clean_safe",
  protectedTitles: [],
  lastAutoRunAt: null,
  lastAutoRunFreedBytes: 0,
});

/**
 * Clamp an integer to [min, max], returning fallback if not finite.
 * @param {unknown} value
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 * @returns {number}
 */
function clampInt(value, min, max, fallback) {
  const num = Number.parseInt(String(value), 10);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(Math.max(num, min), max);
}

/**
 * Build a sanitized Storage Sense settings object by merging raw input onto defaults.
 * @param {unknown} raw
 * @param {object} [base]
 * @returns {object}
 */
function sanitizeStorageSenseSettings(raw, base = DEFAULT_STORAGE_SENSE_SETTINGS) {
  const src = raw && typeof raw === "object" ? raw : {};
  const fallback =
    base && typeof base === "object"
      ? { ...DEFAULT_STORAGE_SENSE_SETTINGS, ...base }
      : { ...DEFAULT_STORAGE_SENSE_SETTINGS };

  const protectedRaw = Array.isArray(src.protectedTitles)
    ? src.protectedTitles
    : Array.isArray(fallback.protectedTitles)
      ? fallback.protectedTitles
      : [];

  const seenProtected = new Set();
  const protectedTitles = [];
  for (const entry of protectedRaw) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (!trimmed || !trimmed.includes(":") || seenProtected.has(trimmed)) {
      continue;
    }
    const [typePart, ...idParts] = trimmed.split(":");
    const idPart = idParts.join(":").trim();
    if (!VALID_MEDIA_TYPES.includes(typePart) || !idPart) continue;
    const normalized = `${typePart}:${idPart}`;
    if (!seenProtected.has(normalized)) {
      seenProtected.add(normalized);
      protectedTitles.push(normalized);
    }
  }

  const lowDiskAction = VALID_LOW_DISK_ACTIONS.includes(src.lowDiskAction)
    ? src.lowDiskAction
    : VALID_LOW_DISK_ACTIONS.includes(fallback.lowDiskAction)
      ? fallback.lowDiskAction
      : DEFAULT_STORAGE_SENSE_SETTINGS.lowDiskAction;

  const lastAutoRunAt =
    typeof src.lastAutoRunAt === "string" && src.lastAutoRunAt.trim()
      ? src.lastAutoRunAt.trim()
      : src.lastAutoRunAt === null
        ? null
        : fallback.lastAutoRunAt || null;

  const rawFreed = Number(
    src.lastAutoRunFreedBytes !== undefined
      ? src.lastAutoRunFreedBytes
      : fallback.lastAutoRunFreedBytes,
  );
  const lastAutoRunFreedBytes =
    Number.isFinite(rawFreed) && rawFreed >= 0 ? Math.floor(rawFreed) : 0;

  return {
    autoPurgeTemp:
      typeof src.autoPurgeTemp === "boolean"
        ? src.autoPurgeTemp
        : Boolean(fallback.autoPurgeTemp),
    tempMaxAgeHours: clampInt(
      src.tempMaxAgeHours !== undefined
        ? src.tempMaxAgeHours
        : fallback.tempMaxAgeHours,
      1,
      720,
      DEFAULT_STORAGE_SENSE_SETTINGS.tempMaxAgeHours,
    ),
    autoDeleteWatched:
      typeof src.autoDeleteWatched === "boolean"
        ? src.autoDeleteWatched
        : Boolean(fallback.autoDeleteWatched),
    watchedMaxAgeDays: clampInt(
      src.watchedMaxAgeDays !== undefined
        ? src.watchedMaxAgeDays
        : fallback.watchedMaxAgeDays,
      1,
      365,
      DEFAULT_STORAGE_SENSE_SETTINGS.watchedMaxAgeDays,
    ),
    keepLatestWatched: clampInt(
      src.keepLatestWatched !== undefined
        ? src.keepLatestWatched
        : fallback.keepLatestWatched,
      0,
      100,
      DEFAULT_STORAGE_SENSE_SETTINGS.keepLatestWatched,
    ),
    lowDiskGuardEnabled:
      typeof src.lowDiskGuardEnabled === "boolean"
        ? src.lowDiskGuardEnabled
        : Boolean(fallback.lowDiskGuardEnabled),
    lowDiskThresholdGb: clampInt(
      src.lowDiskThresholdGb !== undefined
        ? src.lowDiskThresholdGb
        : fallback.lowDiskThresholdGb,
      1,
      500,
      DEFAULT_STORAGE_SENSE_SETTINGS.lowDiskThresholdGb,
    ),
    lowDiskAction,
    protectedTitles,
    lastAutoRunAt,
    lastAutoRunFreedBytes,
  };
}

/**
 * Format a title protection key.
 * @param {string} type
 * @param {string|number} id
 * @returns {string}
 */
function makeProtectedKey(type, id) {
  return `${String(type).trim()}:${String(id).trim()}`;
}

module.exports = {
  VALID_MEDIA_TYPES,
  VALID_LOW_DISK_ACTIONS,
  VALID_CATEGORIES,
  DEV_ONLY_CATEGORIES,
  DEV_ONLY_CATEGORY_SET,
  DEFAULT_STORAGE_SENSE_SETTINGS,
  sanitizeStorageSenseSettings,
  clampInt,
  makeProtectedKey,
};
