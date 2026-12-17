// libs
const path = require("path");
const fs = require("fs");
const os = require("os");
const { queryOne, run } = require("./db");
const { sanitizeFolderName } = require("./constants");

async function getOrCreateMediaDir(
  parentDir,
  title,
  mediaId,
  mediaType = "Anime",
  create = false,
) {
  let existingFolderName = null;
  if (mediaId) {
    try {
      const tableName =
        mediaType === "Manga"
          ? "Manga"
          : mediaType === "Movies" || mediaType === "MoviesSeries"
            ? "Movies"
            : "Anime";
      const row = await queryOne(
        `SELECT folder_name FROM ${tableName} WHERE id = ? OR LOWER(id) = LOWER(?) LIMIT 1`,
        [mediaId, mediaId],
      );
      if (row && row.folder_name) {
        existingFolderName = row.folder_name;
      }
    } catch (_) {}
  }

  if (existingFolderName) {
    const targetDir = path.join(parentDir, existingFolderName);
    if (create && !fs.existsSync(targetDir)) {
      await fs.promises.mkdir(targetDir, { recursive: true });
    }
    return targetDir;
  }

  const folderName = sanitizeFolderName(title);
  const targetDir = path.join(parentDir, folderName);
  if (create && !fs.existsSync(targetDir)) {
    await fs.promises.mkdir(targetDir, { recursive: true });
  }

  if (mediaId) {
    try {
      const tableName =
        mediaType === "Manga"
          ? "Manga"
          : mediaType === "Movies" || mediaType === "MoviesSeries"
            ? "Movies"
            : "Anime";
      await run(
        `UPDATE ${tableName} SET folder_name = ? WHERE id = ? AND (folder_name IS NULL OR folder_name = '')`,
        [folderName, mediaId],
      );
    } catch (_) {}
  }

  return targetDir;
}

// Downloads/<Type> root (custom location or default)
async function getTypeDir(customdir, Type, create = false) {
  let Directory;
  if (customdir && typeof customdir === "string" && customdir.trim()) {
    Directory = customdir.trim();
    if (create) {
      try {
        await fs.promises.mkdir(Directory, { recursive: true });
      } catch (_) {}
    }
  } else {
    const destination = getDownloadsFolder();
    const folderName =
      Type === "Movies" || Type === "MoviesSeries" ? "MoviesSeries" : Type;
    Directory = path.join(destination, `./${folderName}`);
    if (create) {
      try {
        await fs.promises.mkdir(Directory, { recursive: true });
      } catch (_) {}
    }
  }

  if (create && Directory) {
    const dirNomedia = path.join(Directory, ".nomedia");
    if (!fs.existsSync(dirNomedia)) {
      try {
        fs.writeFileSync(dirNomedia, "");
      } catch (_) {}
    }
  }
  return Directory;
}

function getEffectiveDownloadLocation(type, config) {
  if (!config) return null;
  const norm = String(type || "").toLowerCase();
  if (norm === "anime") return config.CustomDownloadLocationAnime || null;
  if (norm === "movies" || norm === "movies-tvshows" || norm === "moviesseries")
    return config.CustomDownloadLocationMovies || null;
  return config.CustomDownloadLocationManga || null;
}

function getEffectiveLibraryPaths(type, config) {
  const norm = String(type || "").toLowerCase();
  let raw = null;
  if (config) {
    if (norm === "anime") raw = config.LibraryPathsAnime;
    else if (
      norm === "movies" ||
      norm === "movies-tvshows" ||
      norm === "moviesseries"
    )
      raw = config.LibraryPathsMovies;
    else raw = config.LibraryPathsManga;
  }

  const seen = new Set();
  const cleaned = (Array.isArray(raw) ? raw : [])
    .map((p) => (typeof p === "string" ? p.trim() : ""))
    .filter((p) => {
      if (!p || seen.has(p)) return false;
      seen.add(p);
      return true;
    });

  if (cleaned.length > 0) {
    return { paths: cleaned, isCustomLibrary: true };
  }

  const dl = getEffectiveDownloadLocation(type, config);
  return {
    paths: [dl || getDownloadsFolder()],
    isCustomLibrary: false,
  };
}

// Dir GET
async function GetDir(title, customdir, Type, mediaId = null, create = false) {
  const Directory = await getTypeDir(customdir, Type, create);
  return await getOrCreateMediaDir(Directory, title, mediaId, Type, create);
}

// Media-server layout: Anime/<Series>/Season NN or MoviesSeries/<Series>/Season NN. Pins the entry's folder_name
// to it so the library finds the episodes there.
async function mediaServerDir(
  series,
  season,
  customdir,
  mediaId = null,
  type = "Anime",
) {
  const seriesFolder = sanitizeFolderName(series);
  const folderName = `${seriesFolder}/Season ${String(season).padStart(2, "0")}`;
  const targetDir = path.join(
    await getTypeDir(customdir, type, true),
    folderName,
  );
  await fs.promises.mkdir(targetDir, { recursive: true });
  if (mediaId) {
    try {
      const table =
        type === "Movies" || type === "MoviesSeries" ? "Movies" : "Anime";
      await run(`UPDATE ${table} SET folder_name = ? WHERE id = ?`, [
        seriesFolder,
        mediaId,
      ]);
    } catch (_) {}
  }
  return targetDir;
}

// Anime Dir Maker
async function directoryMaker(title, ep, customdir, mediaId = null) {
  return await GetDir(title, customdir, "Anime", mediaId, true);
}

// Manga Dir Maker
async function MangaDir(title, customdir, mediaId = null) {
  return await GetDir(title, customdir, "Manga", mediaId, true);
}

// Movies & Series Dir Maker (single movie: MoviesSeries/<Title>)
async function MovieDir(title, customdir, mediaId = null) {
  return await GetDir(title, customdir, "MoviesSeries", mediaId, true);
}

/**
 * Create and return the season directory for a multi-season series (`MoviesSeries/<Title>/<seasonNum>`).
 * Coerces non-integer or negative season values safely to 1 to prevent path traversal.
 */
async function MovieSeriesDir(title, season, customdir, mediaId = null) {
  const seriesDir = await GetDir(
    title,
    customdir,
    "MoviesSeries",
    mediaId,
    true,
  );
  const parsed =
    season !== undefined && season !== null ? parseInt(season, 10) : NaN;
  const seasonNum = Number.isInteger(parsed) && parsed >= 0 ? parsed : 1;
  const seasonDir = path.join(seriesDir, String(seasonNum));
  await fs.promises.mkdir(seasonDir, { recursive: true });
  return seasonDir;
}

// download folder Location
function getDownloadsFolder() {
  return (
    process.env.STRAWVERSE_PUBLIC_ROOT ||
    process.env.NODEJS_MOBILE_DATA_DIR ||
    path.join(os.homedir(), "Downloads")
  );
}

// Check Path Exists
async function ensureDirectoryExists(directoryPath) {
  if (!path.isAbsolute(directoryPath)) {
    throw new Error("Invalid directory path");
  }
  try {
    await fs.promises.access(directoryPath);
  } catch (err) {
    if (err.code === "ENOENT") {
      try {
        await fs.promises.mkdir(directoryPath, { recursive: true });
      } catch (mkdirErr) {
        throw new Error("Invalid directory path");
      }
    } else {
      throw new Error("Invalid directory path");
    }
  }
}

module.exports = {
  sanitizeFolderName,
  directoryMaker,
  mediaServerDir,
  MangaDir,
  MovieDir,
  MovieSeriesDir,
  ensureDirectoryExists,
  getDownloadsFolder,
  GetDir,
  getTypeDir,
  getEffectiveDownloadLocation,
  getEffectiveLibraryPaths,
};
