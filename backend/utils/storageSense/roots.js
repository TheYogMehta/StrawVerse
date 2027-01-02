"use strict";

const fs = require("fs");
const path = require("path");
const { getDownloadsFolder } = require("../DirectoryMaker");
const { getUserDataPath, isAndroid } = require("../constants");
const { getImageCacheDir } = require("../ImageCacheManager");
const { settingfetch, getEffectiveLogDir } = require("../settings");

/**
 * Resolve every StrawVerse-managed directory/file root.
 * @param {object} [settingsOverride]
 * @returns {Promise<object>}
 */
async function resolveManagedRoots(settingsOverride) {
  const settings = settingsOverride || (await settingfetch()) || {};
  const defaultDownloads = await getDownloadsFolder();
  const userDataDir = getUserDataPath();

  const animeBase = settings.CustomDownloadLocationAnime || defaultDownloads;
  const mangaBase = settings.CustomDownloadLocationManga || defaultDownloads;
  const moviesBase = settings.CustomDownloadLocationMovies || defaultDownloads;

  const animeDir = path.join(animeBase, "Anime");
  const mangaDir = path.join(mangaBase, "Manga");
  const moviesDir = path.join(moviesBase, "Movies");

  const imageCacheDir = getImageCacheDir();
  const tempDir = path.join(userDataDir, "temp");

  const isDesktop = !isAndroid && !process.env.NODEJS_MOBILE_DATA_DIR;
  const whisperModelsDir = isDesktop
    ? path.join(userDataDir, "whisper-sidecar", "models")
    : null;

  let externalLogDir = null;
  try {
    externalLogDir = getEffectiveLogDir();
  } catch (_) {}

  const databasePath = path.join(userDataDir, "database.db");

  const mediaRoots = {
    Anime: animeDir,
    Manga: mangaDir,
    Movies: moviesDir,
  };

  // Strict allowlist of roots inside which files may be deleted
  const deletableRoots = [
    animeDir,
    mangaDir,
    moviesDir,
    imageCacheDir,
    tempDir,
    ...(whisperModelsDir ? [whisperModelsDir] : []),
    ...(externalLogDir ? [externalLogDir] : []),
    // userDataDir is included ONLY for specific log files verified by cleaner
  ].filter(Boolean);

  return {
    userDataDir,
    defaultDownloads,
    mediaRoots,
    animeDir,
    mangaDir,
    moviesDir,
    imageCacheDir,
    tempDir,
    whisperModelsDir,
    externalLogDir,
    databasePath,
    isDesktop,
    deletableRoots,
  };
}

/**
 * Resolve canonical path using realpath (falling back to realpath of nearest existing ancestor).
 * @param {string} targetPath
 * @returns {Promise<string>}
 */
async function resolveCanonicalPath(targetPath) {
  const abs = path.resolve(String(targetPath || ""));
  try {
    return await fs.promises.realpath(abs);
  } catch (err) {
    if (err && err.code === "ENOENT") {
      const parent = path.dirname(abs);
      if (parent === abs) return abs;
      const canonicalParent = await resolveCanonicalPath(parent);
      return path.join(canonicalParent, path.basename(abs));
    }
    throw err;
  }
}

/**
 * Check if `candidate` is strictly inside `root` (never equal to `root`).
 * @param {string} candidate
 * @param {string} root
 * @returns {boolean}
 */
function isStrictlyInside(candidate, root) {
  const normCandidate =
    process.platform === "win32" ? candidate.toLowerCase() : candidate;
  const normRoot = process.platform === "win32" ? root.toLowerCase() : root;
  const withSep = normRoot.endsWith(path.sep)
    ? normRoot
    : normRoot + path.sep;
  return normCandidate.startsWith(withSep);
}

/**
 * Verify that `targetPath` resolves strictly inside one of `allowedRoots`
 * and does not escape via symlinks or `..` traversal.
 *
 * @param {string} targetPath
 * @param {string[]} allowedRoots
 * @param {{ allowEqualToRoot?: boolean }} [options]
 * @returns {Promise<string>} Canonical path if valid; throws Error otherwise.
 */
async function assertWithinManagedRoot(
  targetPath,
  allowedRoots,
  options = {},
) {
  if (!targetPath || typeof targetPath !== "string") {
    const err = new Error("Invalid target path");
    err.code = "INVALID_PATH";
    throw err;
  }
  if (!Array.isArray(allowedRoots) || allowedRoots.length === 0) {
    const err = new Error("No managed roots configured");
    err.code = "OUTSIDE_MANAGED_ROOT";
    throw err;
  }

  const canonicalTarget = await resolveCanonicalPath(targetPath);

  for (const rawRoot of allowedRoots) {
    if (!rawRoot || typeof rawRoot !== "string") continue;
    const canonicalRoot = await resolveCanonicalPath(rawRoot);
    if (options.allowEqualToRoot && canonicalTarget === canonicalRoot) {
      return canonicalTarget;
    }
    if (isStrictlyInside(canonicalTarget, canonicalRoot)) {
      return canonicalTarget;
    }
  }

  const err = new Error(
    `Refused path outside managed storage roots: ${targetPath}`,
  );
  err.code = "OUTSIDE_MANAGED_ROOT";
  throw err;
}

/**
 * Find the nearest existing directory for statfs checks.
 * @param {string} dirPath
 * @returns {Promise<string|null>}
 */
async function findExistingAncestor(dirPath) {
  let current = path.resolve(dirPath);
  for (let i = 0; i < 32; i++) {
    try {
      await fs.promises.access(current);
      return current;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return null;
      current = parent;
    }
  }
  return null;
}

/**
 * Query free/total disk space for the volume backing `dirPath`.
 * Gracefully returns `{ available: false }` on runtimes without `fs.promises.statfs`.
 * @param {string} dirPath
 * @returns {Promise<{ freeBytes: number|null, totalBytes: number|null, available: boolean }>}
 */
async function getDiskSpaceForPath(dirPath) {
  if (typeof fs.promises.statfs !== "function") {
    return { freeBytes: null, totalBytes: null, available: false };
  }
  try {
    const existing = await findExistingAncestor(dirPath);
    if (!existing) {
      return { freeBytes: null, totalBytes: null, available: false };
    }
    const stats = await fs.promises.statfs(existing);
    const blockSize = Number(stats.bsize || stats.frsize || 0);
    const totalBlocks = Number(stats.blocks || 0);
    const availBlocks = Number(stats.bavail ?? stats.bfree ?? 0);
    if (blockSize <= 0 || totalBlocks <= 0) {
      return { freeBytes: null, totalBytes: null, available: false };
    }
    return {
      freeBytes: Math.max(0, Math.floor(availBlocks * blockSize)),
      totalBytes: Math.max(0, Math.floor(totalBlocks * blockSize)),
      available: true,
    };
  } catch {
    return { freeBytes: null, totalBytes: null, available: false };
  }
}

/**
 * Group managed download roots by unique volume fingerprint (device id / totalBytes)
 * so separate drives for Anime/Manga/Movies are reported accurately.
 * @param {object} roots
 * @returns {Promise<Array<{ mount: string, roots: string[], freeBytes: number|null, totalBytes: number|null, available: boolean }>>}
 */
async function getVolumeStats(roots) {
  const candidates = [
    roots.animeDir,
    roots.mangaDir,
    roots.moviesDir,
    roots.imageCacheDir,
  ].filter(Boolean);

  const grouped = new Map();

  for (const dir of candidates) {
    const existing = await findExistingAncestor(dir);
    let devKey = existing || path.parse(path.resolve(dir)).root;
    let mountLabel = path.parse(path.resolve(dir)).root || dir;
    try {
      if (existing) {
        const st = await fs.promises.stat(existing);
        if (st && st.dev !== undefined) {
          devKey = String(st.dev);
        }
      }
    } catch (_) {}

    if (grouped.has(devKey)) {
      const entry = grouped.get(devKey);
      if (!entry.roots.includes(dir)) {
        entry.roots.push(dir);
      }
      continue;
    }

    const space = await getDiskSpaceForPath(dir);
    grouped.set(devKey, {
      mount: mountLabel,
      roots: [dir],
      freeBytes: space.freeBytes,
      totalBytes: space.totalBytes,
      available: space.available,
    });
  }

  return Array.from(grouped.values());
}

module.exports = {
  resolveManagedRoots,
  resolveCanonicalPath,
  isStrictlyInside,
  assertWithinManagedRoot,
  findExistingAncestor,
  getDiskSpaceForPath,
  getVolumeStats,
};
