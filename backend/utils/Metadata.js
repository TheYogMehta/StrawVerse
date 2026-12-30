// libs
const { logger } = require("./AppLogger");
const path = require("path");
const fs = require("fs");
const { extractSubtitlesSinglePass } = require("./ffmpeg");
const {
  tables,
  queryAll,
  queryOne,
  getKeyValue,
  run,
  batchRun,
  mappingQueryAll,
} = require("./db");
const ImageCacheManager = require("./ImageCacheManager");
const { sanitizeFolderName, getDownloadsFolder } = require("./DirectoryMaker");
const { migrateLegacyFolderIfNeeded } = require("./AnimeManga");
const {
  isVideoFile,
  isSubtitleFile,
  isMangaFile,
  hasLocalMediaFiles,
  hasLocalMediaFilesAsync,
  getEpisodeNumberFromFilename,
  getChapterNumberFromFilename,
  parseTags,
  SEASON_FOLDER_RE,
  parseSeasonFolderNumber,
  detectIsSingleMovie,
  normalizeMediaKind,
} = require("./constants");
const {
  resolveMovieKind,
  extractItemYear,
  matchesMovieYear,
  matchesMovieGenre,
  matchesMovieStatus,
  sortMovieResults,
} = require("./movieFilter");
const { resolveMalIdFromMapping } = require("./mappingResolver");

function formatFallbackTitle(str) {
  if (!str) return "Untitled";
  return str
    .replace(/[^a-zA-Z0-9]/g, " ")
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ")
    .trim();
}

function cleanStringForMatching(s) {
  if (!s) return "";
  return s
    .toLowerCase()
    .replace(/-[a-z0-9]{5}$/i, "")
    .replace(/[^a-z0-9]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function getMalIdFromMapping(type, providerName, cleanId) {
  if (!cleanId) return null;
  try {
    return await resolveMalIdFromMapping({
      id: cleanId,
      provider: providerName,
      mediaType: type,
    });
  } catch (e) {
    logger.error(`Error in getMalIdFromMapping: ${e.message}`);
    return null;
  }
}

// Add metadata
async function MetadataAdd(type, valuesToAdd) {
  if (!tables[type] || !valuesToAdd?.id) {
    throw new Error(`Invalid args!`);
  }

  if (type === "Movies") {
    delete valuesToAdd.MalID;
  } else if (!valuesToAdd.MalID || valuesToAdd.MalID === "") {
    try {
      const customMappingRow = await queryOne(
        "SELECT malid FROM unlinked_mal_ids WHERE id = ?",
        [valuesToAdd.id],
      );

      if (customMappingRow) {
        valuesToAdd.MalID = customMappingRow.malid
          ? String(customMappingRow.malid)
          : null;
      } else {
        const malId = await getMalIdFromMapping(
          type,
          valuesToAdd.provider,
          valuesToAdd.id,
        );
        if (malId) {
          valuesToAdd.MalID = String(malId);
        }
      }
    } catch (e) {
      logger.error(`Error resolving MalID in MetadataAdd: ${e.message}`);
    }
  }

  let existingRecord = await queryOne(`SELECT * FROM ${type} WHERE id = ?`, [
    valuesToAdd?.id,
  ]);

  if (!existingRecord) {
    if (valuesToAdd?.ImageUrl) {
      let Imageurl = valuesToAdd?.ImageUrl?.trim();
      valuesToAdd.image_url = Imageurl;
      if (Imageurl.startsWith("data:image/")) {
        try {
          const match = Imageurl.match(
            /^data:image\/([a-zA-Z+]+);base64,(.+)$/,
          );
          if (match) {
            const buffer = Buffer.from(match[2], "base64");
            await ImageCacheManager.saveLibraryImage(Imageurl, buffer);
          }
        } catch (e) {
          logger.error(`Failed to cache data URI in MetadataAdd: ${e.message}`);
        }
        valuesToAdd.image = null;
      } else {
        if (Imageurl.includes("/api/image?url=")) {
          Imageurl = decodeURIComponent(Imageurl.split("/api/image?url=")[1]);
        }
        try {
          const response = await global.axios.get(Imageurl, {
            responseType: "arraybuffer",
          });

          await ImageCacheManager.saveLibraryImage(
            Imageurl,
            Buffer.from(response.data),
          );
          valuesToAdd.image = null;
        } catch (err) {
          logger.error(`Failed to fetch and cache image from: ${Imageurl}`);
          const fallbackUrl = valuesToAdd.scraper_image;
          if (
            fallbackUrl &&
            fallbackUrl !== Imageurl &&
            typeof fallbackUrl === "string" &&
            fallbackUrl.startsWith("http")
          ) {
            try {
              logger.info(
                `Attempting fallback image caching from: ${fallbackUrl}`,
              );
              const fallbackResponse = await global.axios.get(fallbackUrl, {
                responseType: "arraybuffer",
              });
              await ImageCacheManager.saveLibraryImage(
                fallbackUrl,
                Buffer.from(fallbackResponse.data),
              );
              valuesToAdd.image_url = fallbackUrl;
            } catch (fallbackErr) {
              logger.error(
                `Failed to fetch fallback image from: ${fallbackUrl}`,
              );
            }
          }
          valuesToAdd.image = null;
        }
      }
    }

    if (valuesToAdd?.title) {
      const baseFolderName = sanitizeFolderName(valuesToAdd.title);
      valuesToAdd.folder_name = baseFolderName;
    }

    if (!valuesToAdd.hasOwnProperty("CustomTag")) {
      valuesToAdd.CustomTag = "";
    }

    try {
      const validColumns = Object.keys(tables[type]);
      const filteredValues = {};

      validColumns.forEach((column) => {
        if (
          valuesToAdd.hasOwnProperty(column) &&
          valuesToAdd[column] !== undefined
        ) {
          filteredValues[column] = valuesToAdd[column];
        } else {
          const columnType = tables[type][column];
          if (columnType.includes("TEXT")) {
            filteredValues[column] = "";
          } else if (columnType.includes("INTEGER")) {
            filteredValues[column] = 0;
          } else if (columnType.includes("BLOB")) {
            filteredValues[column] = null;
          }
        }
      });

      const fields = Object.keys(filteredValues).join(", ") + ", last_updated";
      const placeholders =
        Object.keys(filteredValues)
          .map(() => "?")
          .join(", ") + ", CURRENT_TIMESTAMP";
      const values = Object.values(filteredValues);

      await run(
        `INSERT OR REPLACE INTO ${type} (${fields}) VALUES (${placeholders})`,
        values,
      );
    } catch (error) {
      throw new Error(`Error inserting into ${type}: ${error.message}`);
    }
  } else {
    const currentTag = existingRecord.CustomTag;
    let hasTag = false;
    try {
      const parsed = JSON.parse(currentTag);
      if (Array.isArray(parsed) && parsed.length > 0) hasTag = true;
    } catch (e) {}
    if (!currentTag || currentTag === "[]" || !hasTag) {
      const defaultTag = JSON.stringify([
        type === "Manga" ? "Reading" : "Watching",
      ]);
      await run(
        `UPDATE ${type} SET CustomTag = ?, last_updated = CURRENT_TIMESTAMP WHERE id = ?`,
        [defaultTag, existingRecord.id],
      );
    }

    if (
      type !== "Movies" &&
      (!existingRecord.MalID || existingRecord.MalID === "")
    ) {
      let malIdToUpdate = valuesToAdd?.MalID;
      if (!malIdToUpdate && existingRecord.title) {
        try {
          const baseTitle = existingRecord.title.replace(
            /\s+(sub|dub|both)$/i,
            "",
          );
          const match = await queryOne(
            `SELECT MalID FROM ${type} WHERE (title LIKE ? OR folder_name LIKE ?) AND MalID IS NOT NULL AND MalID != '' LIMIT 1`,
            [`%${baseTitle}%`, `%${baseTitle}%`],
          );
          if (match?.MalID) {
            malIdToUpdate = match.MalID;
          }
        } catch (_) {}
      }
      if (malIdToUpdate) {
        await run(
          `UPDATE ${type} SET MalID = ?, last_updated = CURRENT_TIMESTAMP WHERE id = ?`,
          [String(malIdToUpdate), existingRecord.id],
        );
      }
    }
  }
}

// Remove metadata
async function MetadataRemove(type, id) {
  if (!tables[type]) {
    throw new Error(`Invalid table: ${type}`);
  }
  try {
    const row = await queryOne(
      `SELECT image_url FROM ${type} WHERE id = ? OR folder_name = ?`,
      [id, id],
    );

    if (row && row.image_url) {
      const imageUrl = row.image_url;
      const countAnime =
        (await queryOne(
          "SELECT COUNT(*) as count FROM Anime WHERE image_url = ?",
          [imageUrl],
        )?.count) || 0;
      const countManga =
        (await queryOne(
          "SELECT COUNT(*) as count FROM Manga WHERE image_url = ?",
          [imageUrl],
        )?.count) || 0;
      const countMovies =
        (await queryOne(
          "SELECT COUNT(*) as count FROM Movies WHERE image_url = ?",
          [imageUrl],
        )?.count) || 0;
      if (countAnime + countManga + countMovies <= 1) {
        ImageCacheManager.removeLibraryImage(imageUrl).catch((err) => {
          logger.error(`Error in removeLibraryImage: ${err.message}`);
        });
      }
    }

    await run(`DELETE FROM ${type} WHERE id = ? OR folder_name = ?`, [id, id]);
    if (type === "Anime") {
      try {
        await run(
          "DELETE FROM SkipTimes WHERE anime_id = ? OR anime_id LIKE ?",
          [id, `${id}-%`],
        );
      } catch (_) {}
    }
  } catch (error) {
    throw new Error(`Error deleting from ${type}: ${error.message}`);
  }
}

function resolveLocalFolder(metadata, folderSet, _type) {
  let resolvedFolder = metadata.folder_name || "";
  if (resolvedFolder && folderSet.has(resolvedFolder)) {
    return resolvedFolder;
  }
  if (metadata.id && folderSet.has(metadata.id)) {
    return metadata.id;
  }
  if (resolvedFolder) {
    const suffixes = ["_sub", "_dub", "_hsub"];
    for (const suffix of suffixes) {
      const checkFolder = `${resolvedFolder}${suffix}`;
      if (folderSet.has(checkFolder)) {
        return checkFolder;
      }
    }
  }

  if (metadata.title) {
    const baseName = sanitizeFolderName(metadata.title);
    const nameCandidates = [
      baseName,
      `${baseName}_sub`,
      `${baseName}_dub`,
      `${baseName}_hsub`,
      cleanStringForMatching(metadata.title),
    ];
    for (const cand of nameCandidates) {
      if (cand && folderSet.has(cand)) {
        return cand;
      }
    }
  }

  if (metadata.linkedProviders) {
    for (const lp of metadata.linkedProviders) {
      const lpName = lp.folder_name || sanitizeFolderName(lp.title);
      if (lpName) {
        const lpCandidates = [
          lpName,
          lp.id,
          `${lpName}_sub`,
          `${lpName}_dub`,
          `${lpName}_hsub`,
        ];
        for (const cand of lpCandidates) {
          if (cand && folderSet.has(cand)) {
            return cand;
          }
        }
      }
    }
  }

  return null;
}

function matchSeasonYearHelper(airedStr, season, year) {
  if (!airedStr && (season || year)) return false;
  if (!season && !year) return true;
  const s = String(airedStr).toLowerCase();

  if (year && year !== "All" && year !== "") {
    if (year === "Older") {
      const match = s.match(/\b(19\d\d|200\d)\b/);
      if (!match) return false;
    } else if (!s.includes(String(year).toLowerCase())) {
      return false;
    }
  }

  if (season && season !== "All" && season !== "") {
    const sLower = season.toLowerCase();
    if (s.includes(sLower)) return true;

    const winterMonths = ["jan", "feb", "mar", "-01-", "-02-", "-03-"];
    const springMonths = ["apr", "may", "jun", "-04-", "-05-", "-06-"];
    const summerMonths = ["jul", "aug", "sep", "-07-", "-08-", "-09-"];
    const fallMonths = ["oct", "nov", "dec", "-10-", "-11-", "-12-"];

    let months = [];
    if (sLower === "winter") months = winterMonths;
    else if (sLower === "spring") months = springMonths;
    else if (sLower === "summer") months = summerMonths;
    else if (sLower === "fall") months = fallMonths;

    return months.some((m) => s.includes(m));
  }

  return true;
}

// Get All Metadata
async function getLibraryFolderSources(mediaType = null) {
  try {
    const raw = await getKeyValue("Settings", "library_folder_sources");
    if (!raw) return [];
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    if (!mediaType) return parsed;
    const norm = String(mediaType).toLowerCase();
    return parsed.filter(
      (s) => s && s.path && String(s.mediaType || "").toLowerCase() === norm,
    );
  } catch (_) {
    return [];
  }
}

async function resolveFolderInBases(type, candidateNames, primaryDir) {
  const bases = [];
  const addBase = (b) => {
    if (typeof b === "string" && b.trim()) {
      const trimmed = b.trim();
      if (!bases.includes(trimmed)) bases.push(trimmed);
    }
  };
  if (Array.isArray(primaryDir)) {
    primaryDir.forEach(addBase);
  } else {
    addBase(primaryDir);
  }
  const extraSources = await getLibraryFolderSources(type);
  for (const s of extraSources) {
    addBase(s?.path);
  }

  for (const base of bases) {
    if (!base) continue;
    for (const cand of candidateNames) {
      if (!cand) continue;
      const pathsToTry = [
        path.join(base, type, cand),
        ...(type === "Movies" ? [path.join(base, "MoviesSeries", cand)] : []),
        path.join(base, cand),
      ];
      for (const p of pathsToTry) {
        if (fs.existsSync(p)) {
          return p;
        }
      }
    }
  }
  return null;
}

async function getAllMetadata(
  type,
  baseDir,
  page = 1,
  tag = null,
  filters = {},
  keyword = "",
) {
  let baseDirs;
  let includeDownloadsFallback = true;
  if (Array.isArray(baseDir)) {
    baseDirs = baseDir
      .map((d) => (typeof d === "string" ? d.trim() : ""))
      .filter(Boolean);
    if (baseDirs.length === 0) {
      baseDirs = [getDownloadsFolder()];
    } else {
      includeDownloadsFallback = false;
    }
  } else {
    baseDirs = [
      typeof baseDir === "string" && baseDir.trim()
        ? baseDir.trim()
        : getDownloadsFolder(),
    ];
  }
  if (!tables[type]) {
    throw new Error(`Invalid table: ${type}`);
  }

  try {
    const candidateDirs = [];
    const addDir = (d) => {
      if (d && fs.existsSync(d)) {
        const resolved = path.resolve(d);
        if (!candidateDirs.includes(resolved)) {
          candidateDirs.push(resolved);
        }
      }
    };
    for (const bDir of baseDirs) {
      if (type === "Movies") {
        addDir(path.join(bDir, "MoviesSeries"));
        addDir(path.join(bDir, "Movies"));
        addDir(bDir);
      } else {
        addDir(path.join(bDir, type));
        addDir(bDir);
      }
    }
    if (includeDownloadsFallback) {
      const downloadsRoot = getDownloadsFolder();
      if (type === "Movies") {
        addDir(path.join(downloadsRoot, "MoviesSeries"));
        addDir(path.join(downloadsRoot, "Movies"));
      } else {
        addDir(path.join(downloadsRoot, type));
      }
    }

    const knownDbFolders = new Set();
    try {
      const dbFolderRows =
        (await queryAll(
          `SELECT folder_name FROM ${type} WHERE folder_name IS NOT NULL AND folder_name != ''`,
        )) || [];
      for (const r of dbFolderRows) {
        knownDbFolders.add(r.folder_name);
      }
    } catch (_) {}

    const folders = [];
    const seenFolders = new Set();
    for (const cDir of candidateDirs) {
      try {
        const directories = await fs.promises.readdir(cDir, {
          withFileTypes: true,
        });
        for (const dir of directories) {
          if (
            dir.isDirectory() &&
            dir.name !== type &&
            dir.name !== "Anime" &&
            dir.name !== "Manga" &&
            dir.name !== "Movies" &&
            dir.name !== "MoviesSeries" &&
            !dir.name.startsWith(".")
          ) {
            if (seenFolders.has(dir.name)) continue;
            const subDirPath = path.join(cDir, dir.name);
            if (
              knownDbFolders.has(dir.name) ||
              (await hasLocalMediaFilesAsync(subDirPath, type, true))
            ) {
              seenFolders.add(dir.name);
              folders.push(dir.name);
            }
          }
        }
      } catch (_) {}
    }

    const selectCols =
      type === "Movies"
        ? "id, folder_name, title, type, provider, status, genres, aired, image_url, last_updated, CustomTag, episodes_json"
        : type === "Manga"
          ? "id, title, folder_name, provider, genres, type, status, author, released, image_url, last_updated, MalID, AnilistID, MangaBakaID, CustomTag"
          : "id, folder_name, title, type, provider, status, genres, aired, image_url, last_updated, MalID, AnilistID, MangaBakaID, CustomTag";

    let storedMetadata = [];
    try {
      storedMetadata = await queryAll(
        `SELECT ${selectCols} FROM ${type} ORDER BY last_updated DESC`,
      );
    } catch (err) {
      storedMetadata = [];
    }

    const folderSet = new Set(folders);
    const missingFolderSet = new Set();
    for (const entry of storedMetadata) {
      if (
        !folderSet.has(entry.folder_name) &&
        (!entry.CustomTag || entry.CustomTag === "") &&
        (!entry.MalID || entry.MalID === "") &&
        entry.folder_name
      ) {
        missingFolderSet.add(entry.folder_name);
      }
    }

    if (missingFolderSet.size > 0) {
      const missingFolders = Array.from(missingFolderSet);
      const chunkSize = 500;
      for (let i = 0; i < missingFolders.length; i += chunkSize) {
        const chunk = missingFolders.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => "?").join(",");
        run(
          `DELETE FROM ${type} WHERE folder_name IN (${placeholders})`,
          chunk,
        );
      }
      if (type === "Anime") {
        run(
          "DELETE FROM SkipTimes WHERE anime_id NOT IN (SELECT id FROM Anime)",
        );
      }
      storedMetadata = storedMetadata.filter(
        (entry) => !missingFolderSet.has(entry.folder_name),
      );
    }

    if (
      tag &&
      tag !== "All" &&
      tag !== "" &&
      tag.toLowerCase() !== "downloads"
    ) {
      const targetTag = tag.toLowerCase().trim();
      storedMetadata = storedMetadata.filter((item) => {
        if (!item.CustomTag) return false;
        const tags = parseTags(item.CustomTag);
        return tags.some(
          (t) => t && String(t).toLowerCase().trim() === targetTag,
        );
      });
    }

    storedMetadata.forEach((entry) => {
      if (!entry.title || entry.title.trim() === "") {
        if (entry.folder_name) {
          entry.title = formatFallbackTitle(entry.folder_name);
        } else if (entry.id) {
          entry.title = formatFallbackTitle(entry.id);
        } else {
          entry.title = "Untitled";
        }
      }
      entry.image = entry.image_url || null;
    });

    const storedFolderSet = new Set(storedMetadata.map((m) => m.folder_name));
    folders.forEach((alltitles) => {
      if (storedFolderSet.has(alltitles)) return;

      if (
        tag &&
        tag !== "All" &&
        tag !== "" &&
        tag.toLowerCase() !== "downloads"
      )
        return;

      storedMetadata.push({
        title: formatFallbackTitle(alltitles),
        folder_name: alltitles,
        id: alltitles,
        type: type,
        provider: "local source",
        CustomTag: "",
      });
    });

    storedMetadata.forEach((entry) => {
      if (entry.title) {
        entry.title = entry.title
          .replace(/\s+sub$/i, "")
          .replace(/\s+dub$/i, "")
          .replace(/\s+both$/i, "")
          .replace(/\s+sub\/dub$/i, "");
      }
    });

    const sourceFolderSet = new Set();
    if (
      tag &&
      tag !== "All" &&
      tag !== "" &&
      tag.toLowerCase() !== "downloads"
    ) {
      const targetTagLower = tag.toLowerCase().trim();
      const extraSources = await getLibraryFolderSources(type);
      const matchingSources = extraSources.filter(
        (s) => s.tag && String(s.tag).toLowerCase().trim() === targetTagLower,
      );

      for (const src of matchingSources) {
        const srcCandidates = [];
        const addSrcDir = (d) => {
          if (d && fs.existsSync(d)) {
            const resolved = path.resolve(d);
            if (!srcCandidates.includes(resolved)) srcCandidates.push(resolved);
          }
        };
        if (type === "Movies") {
          addSrcDir(path.join(src.path, "MoviesSeries"));
          addSrcDir(path.join(src.path, "Movies"));
        } else {
          addSrcDir(path.join(src.path, type));
        }
        addSrcDir(src.path);

        for (const cDir of srcCandidates) {
          try {
            const entries = await fs.promises.readdir(cDir, {
              withFileTypes: true,
            });
            for (const dir of entries) {
              if (
                dir.isDirectory() &&
                dir.name !== type &&
                dir.name !== "Anime" &&
                dir.name !== "Manga" &&
                dir.name !== "Movies" &&
                dir.name !== "MoviesSeries" &&
                !dir.name.startsWith(".")
              ) {
                const subDirPath = path.join(cDir, dir.name);
                if (
                  seenFolders.has(dir.name) ||
                  knownDbFolders.has(dir.name) ||
                  (await hasLocalMediaFilesAsync(subDirPath, type, true))
                ) {
                  sourceFolderSet.add(dir.name);
                  const alreadyInList = storedMetadata.some(
                    (m) => m.folder_name === dir.name || m.id === dir.name,
                  );
                  if (!alreadyInList) {
                    const dbRow = await queryOne(
                      `SELECT * FROM ${type} WHERE folder_name = ? OR id = ? LIMIT 1`,
                      [dir.name, dir.name],
                    ).catch(() => null);
                    if (dbRow) {
                      storedMetadata.push({
                        ...dbRow,
                        image: dbRow.image_url || null,
                      });
                    } else {
                      storedMetadata.push({
                        title: formatFallbackTitle(dir.name),
                        folder_name: dir.name,
                        id: dir.name,
                        type: type,
                        provider: "local source",
                        CustomTag: tag,
                      });
                    }
                  }
                }
              }
            }
          } catch (_) {}
        }
      }
    }

    // Filter out pure backend links (no local folders and no custom tags)
    storedMetadata = storedMetadata.filter((entry) => {
      const folderExists = entry.folder_name
        ? folderSet.has(entry.folder_name) ||
          sourceFolderSet.has(entry.folder_name)
        : false;
      const hasTags =
        entry.CustomTag && entry.CustomTag !== "" && entry.CustomTag !== "[]";
      return folderExists || hasTags;
    });

    const malMap = {};
    const uniqueMalIds = Array.from(
      new Set(
        storedMetadata
          .map((entry) => entry.MalID)
          .filter((malId) => malId && malId !== ""),
      ),
    );

    if (uniqueMalIds.length > 0) {
      try {
        const tableName = type === "Anime" ? "MyAnimeList" : "MyMangaList";
        const columns =
          type === "Anime"
            ? "id, title, totalEpisodes, watched, status"
            : "id, title, totalChapters as totalEpisodes, read as watched, status";
        const chunkSize = 500;
        const stringIds = uniqueMalIds.map(String);
        for (let i = 0; i < stringIds.length; i += chunkSize) {
          const chunk = stringIds.slice(i, i + chunkSize);
          const placeholders = chunk.map(() => "?").join(",");
          const malRows = await queryAll(
            `SELECT ${columns} FROM ${tableName} WHERE id IN (${placeholders})`,
            chunk,
          );
          malRows.forEach((r) => {
            malMap[String(r.id)] = {
              title: r.title || null,
              totalEpisodes: r.totalEpisodes || 0,
              watched: r.watched || 0,
              status: r.status || "",
            };
          });
        }
      } catch (e) {
        logger.error(`Error fetching malMap for unique MAL IDs: ${e.message}`);
      }
    }

    // Group and merge entries by MalID
    let groupedMetadata = [];
    const malIdGroups = {};

    storedMetadata.forEach((entry) => {
      if (entry.MalID && entry.MalID !== "") {
        if (!malIdGroups[entry.MalID]) {
          malIdGroups[entry.MalID] = [];
        }
        malIdGroups[entry.MalID].push(entry);
      } else {
        groupedMetadata.push(entry);
      }
    });

    Object.keys(malIdGroups).forEach((malId) => {
      const group = malIdGroups[malId];
      const mainEntry = group[0];

      let bestTitle = mainEntry.title;

      const malInfo = malMap[String(malId)];
      if (malInfo && malInfo.title) {
        bestTitle = malInfo.title;
      }

      if (bestTitle === mainEntry.title) {
        const cleanedFolderNames = group
          .map((g) => cleanStringForMatching(g.folder_name || g.id))
          .filter(Boolean);

        const matchingEntry = group.find((g) => {
          if (!g.title) return false;
          const cleanedTitle = cleanStringForMatching(g.title);
          return cleanedFolderNames.includes(cleanedTitle);
        });

        if (matchingEntry) {
          bestTitle = matchingEntry.title;
        } else {
          for (const folderName of cleanedFolderNames) {
            const match = group.find((g) => {
              if (!g.title) return false;
              const cleanedTitle = cleanStringForMatching(g.title);
              return (
                cleanedTitle.includes(folderName) ||
                folderName.includes(cleanedTitle)
              );
            });
            if (match) {
              bestTitle = match.title;
              break;
            }
          }
        }
      }

      if (bestTitle) {
        bestTitle = bestTitle
          .replace(/\s+sub$/i, "")
          .replace(/\s+dub$/i, "")
          .replace(/\s+both$/i, "")
          .replace(/\s+sub\/dub$/i, "");
      }

      mainEntry.title = bestTitle;

      mainEntry.linkedProviders = group.map((g) => ({
        id: g.id,
        provider: g.provider,
        CustomTag: g.CustomTag,
        title: g.title,
        folder_name: g.folder_name,
      }));

      groupedMetadata.push(mainEntry);
    });

    if (tag && tag.toLowerCase() === "downloads") {
      groupedMetadata = groupedMetadata.filter((item) => {
        const folder = resolveLocalFolder(item, folderSet, type);
        return !!folder;
      });
    }

    const siblingsMap = {};
    if (type === "Anime") {
      try {
        const animeRows = await queryAll(
          "SELECT id, MalID FROM Anime WHERE MalID IS NOT NULL AND MalID != ''",
        );
        animeRows.forEach((r) => {
          if (!siblingsMap[r.MalID]) {
            siblingsMap[r.MalID] = [];
          }
          siblingsMap[r.MalID].push(r.id);
        });
      } catch (e) {}
    }

    const watchMap = {};
    // Downloads add a history row with no progress; those are not watched episodes.
    if (type === "Anime") {
      try {
        const watchRows = await queryAll(`
          SELECT anime_id, MAX(episode_number) as max_ep 
          FROM WatchHistory 
          WHERE is_completed = 1 OR duration > 0 OR time_spent > 0
          GROUP BY anime_id
        `);
        watchRows.forEach((r) => {
          if (r.max_ep != null) {
            const num = Number(r.max_ep);
            watchMap[r.anime_id] = Math.max(
              watchMap[r.anime_id] || 0,
              isNaN(num) ? 0 : num,
            );
          }
        });
      } catch (e) {}
    } else if (type === "Movies") {
      try {
        const watchRows = await queryAll(`
          SELECT movie_id, MAX(episode_number) as max_ep 
          FROM SeriesMovieWatchHistory 
          GROUP BY movie_id
        `);
        watchRows.forEach((r) => {
          if (r.max_ep != null) {
            const num = Number(r.max_ep);
            watchMap[r.movie_id] = Math.max(
              watchMap[r.movie_id] || 0,
              isNaN(num) ? 0 : num,
            );
          }
        });
      } catch (e) {}
    } else if (type === "Manga") {
      try {
        const readRows = await queryAll(`
          SELECT manga_id, MAX(chapter_number) as max_ch 
          FROM ReadHistory 
          GROUP BY manga_id
        `);
        readRows.forEach((r) => {
          if (r.max_ch != null) {
            const num = Number(r.max_ch);
            watchMap[r.manga_id] = Math.max(
              watchMap[r.manga_id] || 0,
              isNaN(num) ? 0 : num,
            );
          }
        });
      } catch (e) {}
    }

    const mappingMap = {};
    const episodeCountMap = {};
    if (type === "Anime" && uniqueMalIds.length > 0) {
      try {
        const chunkSize = 500;
        for (let i = 0; i < uniqueMalIds.length; i += chunkSize) {
          const chunk = uniqueMalIds.slice(i, i + chunkSize);
          const placeholders = chunk.map(() => "?").join(",");
          const mappingRows =
            (await mappingQueryAll(
              `SELECT malid, livechart_id, episodes FROM anime WHERE malid IN (${placeholders})`,
              chunk,
            )) || [];
          mappingRows.forEach((r) => {
            mappingMap[Number(r.malid)] = r.livechart_id;
            if (Number(r.episodes) > 0) {
              episodeCountMap[Number(r.malid)] = Number(r.episodes);
            }
          });
        }
      } catch (e) {}
    }

    const upcomingMap = {};
    const maxAiredMap = {};
    const recentlyAiredMap = {};
    const livechartIds = Array.from(
      new Set(Object.values(mappingMap).filter(Boolean)),
    );
    if (type === "Anime" && livechartIds.length > 0) {
      try {
        const now = Math.floor(Date.now() / 1000);
        const localToday = new Date();
        const localTodayStart =
          new Date(
            localToday.getFullYear(),
            localToday.getMonth(),
            localToday.getDate(),
            0,
            0,
            0,
          ).getTime() / 1000;
        const localYesterdayStart = localTodayStart - 24 * 3600;
        const chunkSize = 500;

        for (let i = 0; i < livechartIds.length; i += chunkSize) {
          const chunk = livechartIds.slice(i, i + chunkSize);
          const placeholders = chunk.map(() => "?").join(",");
          const rows =
            (await mappingQueryAll(
              `SELECT livechart_id, episode, date FROM next_episodes WHERE livechart_id IN (${placeholders})`,
              chunk,
            )) || [];
          for (const r of rows) {
            if (r.date > now) {
              if (
                !upcomingMap[r.livechart_id] ||
                upcomingMap[r.livechart_id].date > r.date
              ) {
                upcomingMap[r.livechart_id] = {
                  episode: r.episode,
                  date: r.date,
                };
              }
            } else {
              if (
                maxAiredMap[r.livechart_id] === undefined ||
                r.episode > maxAiredMap[r.livechart_id]
              ) {
                maxAiredMap[r.livechart_id] = r.episode;
              }
              if (r.date >= localYesterdayStart) {
                if (
                  !recentlyAiredMap[r.livechart_id] ||
                  recentlyAiredMap[r.livechart_id].date < r.date
                ) {
                  recentlyAiredMap[r.livechart_id] = {
                    episode: r.episode,
                    date: r.date,
                  };
                }
              }
            }
          }
        }
      } catch (e) {}
    }

    groupedMetadata.forEach((item) => {
      let totalEpisodes = 0;
      let watchedEpisodes = 0;
      let nextEpisodeIn = null;
      let maxAired = null;
      let malStatus = "";

      if (item.MalID && malMap[String(item.MalID)]) {
        const malInfo = malMap[String(item.MalID)];
        totalEpisodes = malInfo.totalEpisodes;
        watchedEpisodes = malInfo.watched;
        malStatus = malInfo.status;
      }
      // Not on the user's MAL list: take the episode count from the mapping DB.
      if (!(totalEpisodes > 0) && episodeCountMap[Number(item.MalID)]) {
        totalEpisodes = episodeCountMap[Number(item.MalID)];
      }

      if (type === "Anime" || type === "Manga") {
        const mediaIds = Array.from(
          new Set([item.id, ...(siblingsMap[item.MalID] || [])]),
        );

        let localWatched = 0;
        mediaIds.forEach((mediaId) => {
          if (watchMap[mediaId]) {
            localWatched = Math.max(localWatched, watchMap[mediaId]);
          }
        });
        watchedEpisodes = Math.max(watchedEpisodes, localWatched);
      }

      if (type === "Anime") {
        if (item.MalID && mappingMap[Number(item.MalID)]) {
          const livechartId = mappingMap[Number(item.MalID)];

          if (maxAiredMap[livechartId] !== undefined) {
            maxAired = maxAiredMap[livechartId];
          }

          let nextEp = upcomingMap[livechartId];
          let showAired = false;

          if (recentlyAiredMap[livechartId]) {
            const airedEp = recentlyAiredMap[livechartId];
            if (watchedEpisodes < airedEp.episode) {
              nextEp = airedEp;
              showAired = true;
            }
          }

          if (nextEp) {
            if (watchedEpisodes >= nextEp.episode - 1) {
              if (showAired) {
                nextEpisodeIn = `Ep ${nextEp.episode}: Aired`;
              } else {
                const now = Math.floor(Date.now() / 1000);
                const diff = nextEp.date - now;
                const minutes = Math.ceil(diff / 60);
                const hours = Math.ceil(diff / 3600);
                const days = Math.ceil(diff / (24 * 3600));

                if (days > 0) {
                  nextEpisodeIn = `Ep ${nextEp.episode}: ${days} day${days > 1 ? "s" : ""}`;
                } else if (hours > 0) {
                  nextEpisodeIn = `Ep ${nextEp.episode}: ${hours} hr${hours > 1 ? "s" : ""}`;
                } else if (minutes > 0) {
                  nextEpisodeIn = `Ep ${nextEp.episode}: ${minutes} min${minutes > 1 ? "s" : ""}`;
                } else {
                  nextEpisodeIn = `Ep ${nextEp.episode}: soon`;
                }
              }
            }
          }
        }
      }

      const isCompleted =
        malStatus === "completed" ||
        (totalEpisodes > 0 && watchedEpisodes >= totalEpisodes);

      let sortWeight = 30; // Default: Plan to Watch / Not Started (watched === 0)

      if (isCompleted && nextEpisodeIn === null) {
        sortWeight = 50; // Fully Completed (move to bottom)
      } else if (nextEpisodeIn !== null) {
        sortWeight = 40; // Caught up / Completed but waiting for next release (nothing to watch right now)
      } else if (watchedEpisodes > 0) {
        if (
          type === "Anime" &&
          maxAired !== null &&
          watchedEpisodes < maxAired
        ) {
          sortWeight = 10; // Watching with new aired episodes (priority 1)
        } else {
          sortWeight = 20; // Active Watching - behind or no schedule info
        }
      }

      item.sortWeight = sortWeight;
      item.watched = watchedEpisodes;
      item.totalEpisodes = totalEpisodes;
      item.nextEpisodeIn = nextEpisodeIn;
      item.isCompleted = isCompleted;
      item.status = isCompleted ? "completed" : malStatus || item.status;
    });

    // Sort storedMetadata by weight groups, watched progress, and finally recency
    groupedMetadata.sort((a, b) => {
      if (a.sortWeight !== b.sortWeight) {
        return a.sortWeight - b.sortWeight;
      }
      if (
        a.sortWeight === 10 ||
        a.sortWeight === 20 ||
        a.sortWeight === 30 ||
        a.sortWeight === 40
      ) {
        if (b.watched !== a.watched) {
          return b.watched - a.watched;
        }
      }
      const timeA = a.last_updated ? new Date(a.last_updated).getTime() : 0;
      const timeB = b.last_updated ? new Date(b.last_updated).getTime() : 0;
      return timeB - timeA;
    });

    storedMetadata = groupedMetadata;

    if (keyword && typeof keyword === "string" && keyword.trim()) {
      const cleanKw = keyword.trim().toLowerCase();
      storedMetadata = storedMetadata.filter((item) =>
        (item.title || "").toLowerCase().includes(cleanKw),
      );
    }

    if (filters && typeof filters === "object") {
      if (filters.genre && filters.genre !== "All" && filters.genre !== "") {
        if (type === "Movies") {
          storedMetadata = storedMetadata.filter((item) =>
            matchesMovieGenre(item.genres, filters.genre),
          );
        } else {
          const targetGenre = String(filters.genre).toLowerCase();
          storedMetadata = storedMetadata.filter((item) =>
            (item.genres || "").toLowerCase().includes(targetGenre),
          );
        }
      }

      if (
        filters.mapping &&
        filters.mapping !== "All" &&
        filters.mapping !== ""
      ) {
        if (filters.mapping === "mapped") {
          storedMetadata = storedMetadata.filter((item) =>
            Boolean(item.MalID && String(item.MalID).trim() !== ""),
          );
        } else if (filters.mapping === "unmapped") {
          storedMetadata = storedMetadata.filter(
            (item) => !item.MalID || String(item.MalID).trim() === "",
          );
        }
      }

      if (filters.source && filters.source !== "All" && filters.source !== "") {
        const targetSource = String(filters.source).toLowerCase();
        storedMetadata = storedMetadata.filter((item) =>
          (item.provider || "").toLowerCase().includes(targetSource),
        );
      }

      if (filters.format && filters.format !== "All" && filters.format !== "") {
        const targetFormat = String(filters.format).toLowerCase();
        if (type === "Movies") {
          const targetKind = normalizeMediaKind(filters.format);
          storedMetadata = storedMetadata.filter((item) => {
            if (targetKind) {
              return resolveMovieKind(item) === targetKind;
            }
            return (item.type || "").toLowerCase() === targetFormat;
          });
        } else {
          storedMetadata = storedMetadata.filter(
            (item) => (item.type || "").toLowerCase() === targetFormat,
          );
        }
      }

      if (filters.status && filters.status !== "All" && filters.status !== "") {
        if (type === "Movies") {
          storedMetadata = storedMetadata.filter((item) =>
            matchesMovieStatus(item.status, filters.status),
          );
        } else {
          const targetStatus = String(filters.status).toLowerCase();
          storedMetadata = storedMetadata.filter((item) => {
            const itemStatus = (item.status || "").toLowerCase();
            if (targetStatus === "airing" || targetStatus === "ongoing") {
              return (
                itemStatus.includes("airing") || itemStatus.includes("ongoing")
              );
            }
            if (targetStatus === "completed" || targetStatus === "finished") {
              return (
                itemStatus.includes("completed") ||
                itemStatus.includes("finished")
              );
            }
            return itemStatus.includes(targetStatus);
          });
        }
      }

      if (
        filters.malStatus &&
        filters.malStatus !== "All" &&
        filters.malStatus !== ""
      ) {
        const targetMalStatus = String(filters.malStatus).toLowerCase();
        storedMetadata = storedMetadata.filter((item) => {
          const mStatus = (item.malStatus || "").toLowerCase();
          if (targetMalStatus === "watching" || targetMalStatus === "reading") {
            return mStatus === "watching" || mStatus === "reading";
          }
          return mStatus === targetMalStatus;
        });
      }

      if (filters.season || filters.year) {
        if (type === "Movies") {
          storedMetadata = storedMetadata.filter((item) => {
            if (
              filters.year &&
              filters.year !== "All" &&
              filters.year !== ""
            ) {
              const itemYear = extractItemYear(item);
              if (itemYear !== null) {
                if (!matchesMovieYear(itemYear, filters.year)) {
                  return false;
                }
                if (
                  filters.season &&
                  filters.season !== "All" &&
                  filters.season !== ""
                ) {
                  return matchSeasonYearHelper(item.aired, filters.season, null);
                }
                return true;
              }
              return matchSeasonYearHelper(
                item.aired,
                filters.season,
                filters.year,
              );
            }
            return matchSeasonYearHelper(
              item.aired,
              filters.season,
              filters.year,
            );
          });
        } else {
          storedMetadata = storedMetadata.filter((item) =>
            matchSeasonYearHelper(item.aired, filters.season, filters.year),
          );
        }
      }

      if (type === "Movies" && filters.sort) {
        storedMetadata = sortMovieResults(storedMetadata, filters.sort);
      }
    }

    // Pagination logic
    const limit = 15;
    const totalPages = Math.ceil(storedMetadata?.length / limit);
    const startIndex = (page - 1) * limit;
    const paginatedMetadata = storedMetadata.slice(
      startIndex,
      startIndex + limit,
    );
    const hasNextPage = page < totalPages;

    const updatedMetadata = await Promise.all(
      paginatedMetadata.map(async (metadata) => {
        await migrateLegacyFolderIfNeeded(type, metadata, baseDir);
        let resolvedFolder = metadata.folder_name || "";
        let folderPath = null;

        const checkFolderExists = async (folderName) => {
          if (!folderName) return null;
          for (const cDir of candidateDirs) {
            const p = path.join(cDir, folderName);
            try {
              await fs.promises.access(p);
              return p;
            } catch (_) {}
          }
          return null;
        };

        if (resolvedFolder) {
          folderPath = await checkFolderExists(resolvedFolder);
          if (!folderPath) {
            const suffixes = ["_sub", "_dub", "_hsub"];
            for (const suffix of suffixes) {
              const checkFolder = `${resolvedFolder}${suffix}`;
              folderPath = await checkFolderExists(checkFolder);
              if (folderPath) {
                resolvedFolder = checkFolder;
                break;
              }
            }
          }
        }

        if (!folderPath && metadata.id) {
          folderPath = await checkFolderExists(metadata.id);
          if (folderPath) {
            resolvedFolder = metadata.id;
          }
        }

        if (!folderPath && metadata.title) {
          const baseName = sanitizeFolderName(metadata.title);
          const nameCandidates = [
            baseName,
            `${baseName}_sub`,
            `${baseName}_dub`,
            `${baseName}_hsub`,
          ];
          for (const cand of nameCandidates) {
            folderPath = await checkFolderExists(cand);
            if (folderPath) {
              resolvedFolder = cand;
              break;
            }
          }
        }

        if (!folderPath && metadata.linkedProviders) {
          for (const lp of metadata.linkedProviders) {
            const lpName = lp.folder_name || sanitizeFolderName(lp.title);
            if (lpName) {
              const lpCandidates = [
                lpName,
                lp.id,
                `${lpName}_sub`,
                `${lpName}_dub`,
                `${lpName}_hsub`,
              ];
              for (const cand of lpCandidates) {
                folderPath = await checkFolderExists(cand);
                if (folderPath) {
                  resolvedFolder = cand;
                  break;
                }
              }
            }
            if (folderPath) break;
          }
        }

        const folderExists = Boolean(folderPath);

        if (
          !folderExists &&
          (!metadata.CustomTag || metadata.CustomTag === "") &&
          (!metadata.MalID || metadata.MalID === "")
        ) {
          run(`DELETE FROM ${type} WHERE id = ?`, [metadata.id]);
          return null;
        }

        let content = [];
        if (folderExists && folderPath) {
          try {
            const filesAndFolders = await fs.promises.readdir(folderPath, {
              withFileTypes: true,
            });

            if (type === "Anime" || type === "Movies") {
              content = filesAndFolders
                .filter((file) => file.isFile() && isVideoFile(file.name))
                .map((file) => getEpisodeNumberFromFilename(file.name))
                .filter((num) => num !== null && !isNaN(num))
                .sort((a, b) => a - b);

              const seasonDirs = filesAndFolders.filter(
                (f) => f.isDirectory() && SEASON_FOLDER_RE.test(f.name),
              );
              for (const sDir of seasonDirs) {
                try {
                  const seasonNum = parseSeasonFolderNumber(sDir.name) ?? 1;
                  const sFiles = await fs.promises.readdir(
                    path.join(folderPath, sDir.name),
                    { withFileTypes: true },
                  );
                  for (const sFile of sFiles) {
                    if (
                      sFile.isFile() &&
                      isVideoFile(sFile.name) &&
                      !sFile.name.startsWith(".") &&
                      !sFile.name.includes(".temp")
                    ) {
                      const epNum = getEpisodeNumberFromFilename(sFile.name);
                      if (epNum !== null && !isNaN(epNum)) {
                        content.push(`s${seasonNum}_e${epNum}`);
                      }
                    }
                  }
                } catch (_) {}
              }
              content = Array.from(new Set(content));

              if (
                type === "Movies" &&
                content.length === 0 &&
                filesAndFolders.some(
                  (file) =>
                    file.isFile() &&
                    isVideoFile(file.name) &&
                    !file.name.startsWith(".") &&
                    !file.name.includes(".temp"),
                )
              ) {
                content = [1];
              }
            } else if (type === "Manga") {
              content = filesAndFolders
                .filter((file) => file.isFile() && isMangaFile(file.name))
                .map((file) => getChapterNumberFromFilename(file.name))
                .filter((num) => num !== null && !isNaN(num))
                .sort((a, b) => a - b);
            }
          } catch (readdirErr) {
            logger.error(
              `Error reading directory ${folderPath}: ${readdirErr.message}`,
            );
          }
        }

        let totalEpisodes = metadata.totalEpisodes || 0;
        let watchedEpisodes = metadata.watched || 0;
        let nextEpisodeIn = metadata.nextEpisodeIn || null;

        return {
          ...metadata,
          folder_name: resolvedFolder,
          Downloaded: content,
          totalEpisodes: totalEpisodes,
          watched: watchedEpisodes,
          nextEpisodeIn: nextEpisodeIn,
          ...(type === "Movies"
            ? {
                releaseYear: extractItemYear(metadata),
                isSingleMovie: detectIsSingleMovie({
                  mediaType: "Movies",
                  type: metadata.type,
                  id: metadata.id,
                  episodesJson: metadata.episodes_json,
                }),
              }
            : {}),
        };
      }),
    );

    let finalResults = updatedMetadata.filter(Boolean);

    if (tag && tag.toLowerCase() === "downloads") {
      const validResults = [];
      for (const item of updatedMetadata) {
        if (!item) continue;
        const hasFiles =
          Array.isArray(item.Downloaded) && item.Downloaded.length > 0;
        const inQueue =
          global.isEpisodeInQueue &&
          (global.isEpisodeInQueue(item.id) ||
            (item.title && global.isEpisodeInQueue(item.title)));

        if (hasFiles || inQueue) {
          validResults.push(item);
        }
      }
      finalResults = validResults;
    }

    return {
      totalPages,
      currentPage: page,
      hasNextPage,
      results: finalResults,
    };
  } catch (err) {
    throw new Error(`Error fetching metadata: ${err.message}`);
  }
}

// Get Local Provider And Info
async function FetchLocalProviderInfo(type, id) {
  if (!tables[type]) {
    throw new Error(`Invalid table: ${type}`);
  }

  try {
    const metadata = await queryOne(`SELECT * FROM ${type} WHERE id = ?`, [id]);
    if (!metadata) {
      throw new Error(`No metadata found for ID: ${id}`);
    }

    if (metadata?.genres) {
      try {
        metadata.genres = metadata?.genres?.split(",") ?? [];
      } catch (error) {
        metadata.genres = [];
      }
    }

    if (metadata?.EpisodesDataId) {
      metadata.dataId = metadata?.EpisodesDataId;
      delete metadata.EpisodesDataId;
    }

    return metadata;
  } catch (err) {
    throw new Error(`Error fetching metadata by ID: ${err.message}`);
  }
}

async function extractSubtitlesFromVideo(videoPath, epNum) {
  try {
    const parentDir = path.dirname(videoPath);
    const subsDir = path.join(parentDir, "subs");
    return await extractSubtitlesSinglePass(videoPath, subsDir, epNum);
  } catch (e) {
    logger.error(`Error in extractSubtitlesFromVideo: ${e.message}`);
    return [];
  }
}

// Get Local Source By id
async function getSourceById(type, baseDir, id, number, subdub, season = null) {
  const baseDirs = Array.isArray(baseDir)
    ? baseDir
        .map((d) => (typeof d === "string" ? d.trim() : ""))
        .filter(Boolean)
    : typeof baseDir === "string" && baseDir.trim()
      ? [baseDir.trim()]
      : [];
  if (baseDirs.length === 0) {
    baseDirs.push(getDownloadsFolder());
  }
  const primaryBase = baseDirs[0];
  if (!tables[type]) {
    throw new Error(`Invalid table: ${type}`);
  }

  if (number == null || String(number).trim() === "" || isNaN(Number(number))) {
    return null;
  }
  const targetNum = Number(number);
  const targetSeason =
    season !== null && season !== undefined && !isNaN(Number(season))
      ? Number(season)
      : null;

  let folder_name = id;
  let malId = null;
  try {
    const metadata = await queryOne(
      `SELECT * FROM ${type} WHERE id = ? OR title = ?`,
      [id, id],
    );
    if (metadata) {
      await migrateLegacyFolderIfNeeded(type, metadata, primaryBase);
      folder_name =
        metadata.folder_name ||
        (metadata.title ? sanitizeFolderName(metadata.title) : id);
      malId = metadata.MalID;
    }
  } catch (err) {
    // ignore
  }

  try {
    let folderPath = await resolveFolderInBases(
      type,
      [folder_name, sanitizeFolderName(folder_name)],
      baseDirs,
    );
    if (!folderPath) {
      folderPath = path.join(primaryBase, type, folder_name);
    }
    let finalPath = "";
    let fileFound = false;

    const searchInFolder = (fPath) => {
      if (!fs.existsSync(fPath)) return null;
      if (type === "Anime" || type === "Movies") {
        const files = fs.readdirSync(fPath);
        const match = files.find((f) => {
          if (
            f.startsWith(".") ||
            f.includes(".temp") ||
            f.endsWith(".tmp") ||
            f.endsWith(".part")
          ) {
            return false;
          }
          if (!isVideoFile(f)) return false;

          if (targetSeason !== null) {
            const sMatch = f.match(/[Ss](\d+)[Ee](\d+)/);
            if (sMatch) {
              if (Number(sMatch[1]) !== targetSeason) return false;
            } else {
              const folderSeason = parseSeasonFolderNumber(
                path.basename(fPath),
              );
              if (folderSeason !== null && folderSeason !== targetSeason) {
                return false;
              }
            }
          }

          const num = getEpisodeNumberFromFilename(f);
          return num !== null && num === targetNum;
        });
        if (
          !match &&
          type === "Movies" &&
          targetNum === 1 &&
          (targetSeason === null || targetSeason === 1)
        ) {
          const validVideos = files.filter(
            (f) =>
              !f.startsWith(".") &&
              !f.includes(".temp") &&
              !f.endsWith(".tmp") &&
              !f.endsWith(".part") &&
              isVideoFile(f) &&
              !f.match(/[Ss]\d+[Ee]\d+/i),
          );
          if (validVideos.length > 0) {
            const folderBase = path.basename(fPath).toLowerCase();
            const titleMatch = validVideos.find((v) =>
              v.toLowerCase().startsWith(folderBase),
            );
            return path.join(fPath, titleMatch || validVideos[0]);
          }
        }
        return match ? path.join(fPath, match) : null;
      } else if (type === "Manga") {
        const files = fs.readdirSync(fPath);
        const match = files.find((f) => {
          if (!isMangaFile(f)) return false;
          const num = getChapterNumberFromFilename(f);
          return num !== null && num === targetNum;
        });
        if (match) return path.join(fPath, match);
        const fallbackPath = path.join(fPath, `Chapter ${targetNum}.cbz`);
        return fs.existsSync(fallbackPath) ? fallbackPath : null;
      }
      return null;
    };

    let dirsToSearch = [];
    if (targetSeason !== null) {
      const sPadded = String(targetSeason).padStart(2, "0");
      dirsToSearch.push(path.join(folderPath, String(targetSeason)));
      dirsToSearch.push(path.join(folderPath, `Season ${sPadded}`));
      dirsToSearch.push(path.join(folderPath, `Season ${targetSeason}`));
      if (targetSeason === 1) {
        dirsToSearch.push(folderPath);
      }
    } else {
      dirsToSearch.push(folderPath);
      if (fs.existsSync(folderPath)) {
        try {
          const subs = fs.readdirSync(folderPath, { withFileTypes: true });
          for (const ent of subs) {
            if (ent.isDirectory() && SEASON_FOLDER_RE.test(ent.name)) {
              const sp = path.join(folderPath, ent.name);
              if (!dirsToSearch.includes(sp)) dirsToSearch.push(sp);
            }
          }
        } catch (_) {}
      }
    }

    if (malId) {
      try {
        const linked = await queryAll(
          `SELECT folder_name FROM ${type} WHERE MalID = ?`,
          [String(malId)],
        );

        for (const r of linked) {
          if (r.folder_name && r.folder_name !== folder_name) {
            const p =
              (await resolveFolderInBases(type, [r.folder_name], baseDirs)) ||
              path.join(primaryBase, type, r.folder_name);
            if (!dirsToSearch.includes(p)) {
              dirsToSearch.push(p);
            }
          }
        }
      } catch (err) {}
    } else {
      if (!dirsToSearch.includes(folderPath)) {
        dirsToSearch.push(folderPath);
      }
    }

    for (const searchPath of dirsToSearch) {
      const pathFound = searchInFolder(searchPath);
      if (pathFound) {
        finalPath = pathFound;
        fileFound = true;
        break;
      }
    }

    if (!fileFound) {
      let fileName = null;
      if (type === "Anime" || type === "Movies") {
        fileName = `${targetNum}Ep.mp4`;
      } else if (type === "Manga") {
        fileName = `Chapter ${targetNum}.cbz`;
      }
      finalPath = path.join(folderPath, fileName);
    }

    const parentDir = path.dirname(finalPath);
    const subtitlesDir = path.join(parentDir, `subs`);
    let subtitleFiles = [];
    // iOS converts ASS/SSA to WebVTT for its player (routes/media.js subs.vtt)
    const isSidecar = (file) =>
      isSubtitleFile(file) ||
      (process.platform === "ios" && /\.(ass|ssa)$/i.test(file));

    if (fs.existsSync(subtitlesDir)) {
      subtitleFiles = fs
        .readdirSync(subtitlesDir)
        .filter((file) => {
          const isSub = isSidecar(file);
          if (!isSub) return false;
          const match = file.match(/^(?:ep)?(\d+(?:\.\d+)?)/i);
          if (match) {
            return parseFloat(match[1]) === targetNum;
          }
          return false;
        })
        .map((subtitle) => {
          const parts = subtitle.split(".");
          let lang = "English";
          if (parts.length >= 3) {
            const rawLang = parts[parts.length - 2];
            if (rawLang && rawLang.length <= 4) {
              lang = rawLang;
            }
          }
          return {
            url: `/subtitles?file=${encodeURIComponent(
              path.join(subtitlesDir, subtitle),
            )}`,
            lang: lang,
          };
        });
    }

    if (fs.existsSync(parentDir)) {
      const videoBaseName = path.parse(finalPath).name;
      try {
        const siblingSubs = fs
          .readdirSync(parentDir)
          .filter((file) => {
            if (!isSidecar(file)) return false;
            return file.startsWith(videoBaseName);
          })
          .map((subtitle) => {
            const parts = subtitle.split(".");
            let lang = "English";
            if (parts.length >= 3) {
              const rawLang = parts[parts.length - 2];
              if (rawLang && rawLang.length <= 4) {
                lang = rawLang;
              }
            }
            return {
              url: `/subtitles?file=${encodeURIComponent(
                path.join(parentDir, subtitle),
              )}`,
              lang: lang,
            };
          });

        for (const s of siblingSubs) {
          if (!subtitleFiles.some((existing) => existing.url === s.url)) {
            subtitleFiles.push(s);
          }
        }
      } catch (e) {}
    }

    if (
      subtitleFiles.length === 0 &&
      type === "Anime" &&
      fs.existsSync(finalPath)
    ) {
      subtitleFiles = await extractSubtitlesFromVideo(finalPath, targetNum);
    }

    let skipTimes = [];
    if (id != null) {
      try {
        const rawNum = targetNum;
        const cleanNum = Number.isInteger(rawNum) ? Math.trunc(rawNum) : rawNum;
        const row = await queryOne(
          "SELECT skip_times FROM SkipTimes WHERE (anime_id = ? OR anime_id LIKE ?) AND (episode_number = ? OR episode_number = ?) LIMIT 1",
          [String(id), `${String(id)}-%`, cleanNum, rawNum],
        );
        if (row && row.skip_times) {
          skipTimes = JSON.parse(row.skip_times) || [];
        }
      } catch (e) {
        // ignore
      }
    }

    return {
      filepath: finalPath,
      subtitleFiles: subtitleFiles,
      skipTimes: skipTimes,
    };
  } catch (err) {
    throw new Error(`Error fetching file by ID: ${err.message}`);
  }
}

// find mapping ids
async function FindMapping(type, AnimeMangaid, malid, dir) {
  const dirs = Array.isArray(dir)
    ? dir.map((d) => (typeof d === "string" ? d.trim() : "")).filter(Boolean)
    : typeof dir === "string" && dir.trim()
      ? [dir.trim()]
      : [];
  if (dirs.length === 0) {
    dirs.push(getDownloadsFolder());
  }
  const primaryDir = dirs[0];
  try {
    let data = {};

    // if logged in mal && Anime or Movies
    if (type === "Anime" || type === "Movies") {
      const mainTable = type === "Movies" ? "Movies" : "Anime";
      data.DownloadedEpisodes = [];
      let FoundRow = null;

      try {
        if (malid && type === "Anime") {
          FoundRow = await queryOne(
            `SELECT * FROM ${mainTable} WHERE MalID = ? LIMIT 1`,
            [String(malid)],
          );
        }

        if (!FoundRow) {
          FoundRow = await queryOne(
            `SELECT * FROM ${mainTable} WHERE id = ? OR folder_name = ? OR LOWER(REPLACE(title, ' ', '-')) = LOWER(?) LIMIT 1`,
            [AnimeMangaid, AnimeMangaid, AnimeMangaid],
          );
        }

        if (!FoundRow) {
          try {
            const histRow = await queryOne(
              type === "Movies"
                ? `SELECT title AS media_title FROM SeriesMovieWatchHistory WHERE movie_id = ? LIMIT 1`
                : `SELECT anime_title AS media_title FROM WatchHistory WHERE anime_id = ? LIMIT 1`,
              [AnimeMangaid],
            );
            if (histRow && histRow.media_title) {
              FoundRow = await queryOne(
                `SELECT * FROM ${mainTable} WHERE LOWER(title) = LOWER(?) LIMIT 1`,
                [histRow.media_title],
              );
            }
          } catch (_) {}
        }

        if (!FoundRow && type === "Anime" && AnimeMangaid) {
          try {
            const customRow = await queryOne(
              "SELECT malid FROM unlinked_mal_ids WHERE id = ? LIMIT 1",
              [AnimeMangaid],
            );
            let resolvedMal = customRow?.malid ? String(customRow.malid) : null;
            if (!resolvedMal) {
              resolvedMal = await resolveMalIdFromMapping({
                id: AnimeMangaid,
                mediaType: type,
                installedOnly: true,
              });
            }
            if (resolvedMal) {
              FoundRow = await queryOne(
                `SELECT * FROM ${mainTable} WHERE MalID = ? LIMIT 1`,
                [String(resolvedMal)],
              );
              if (FoundRow && !malid) {
                data.malid = parseInt(resolvedMal);
              }
            }
          } catch (_) {}
        }

        if (!FoundRow && AnimeMangaid) {
          try {
            FoundRow = await queryOne(
              `SELECT * FROM ${mainTable} WHERE LOWER(title) = LOWER(?) LIMIT 1`,
              [AnimeMangaid],
            );
          } catch (_) {}
        }

        if (FoundRow) {
          await migrateLegacyFolderIfNeeded(type, FoundRow, primaryDir);
        }

        data.CustomTag = FoundRow?.CustomTag || "";

        if (!malid && type === "Anime") {
          data.malid = FoundRow?.MalID ? parseInt(FoundRow.MalID) : null;
          if (!data.malid && FoundRow?.id) {
            const resolvedMalId = await getMalIdFromMapping(
              type,
              FoundRow.provider,
              FoundRow.id,
            );
            if (resolvedMalId) {
              data.malid = parseInt(resolvedMalId);
              try {
                await run("UPDATE Anime SET MalID = ? WHERE id = ?", [
                  String(resolvedMalId),
                  FoundRow.id,
                ]);
              } catch (_) {}
            }
          }
        } else if (type === "Anime") {
          data.malid = malid;
        }

        // if mal id find in list if it exists
        if (data.malid && global.MalLoggedIn && type === "Anime") {
          let MalInfo = await queryOne(
            `SELECT * FROM MyAnimeList WHERE id = ?`,
            [String(data.malid)],
          );

          if (MalInfo) {
            data = {
              ...data,
              totalEpisodes:
                MalInfo.totalEpisodes > 0
                  ? MalInfo.totalEpisodes
                  : MalInfo.lastEpisode
                    ? MalInfo.lastEpisode
                    : 0,
              lastEpisode: MalInfo.lastEpisode ?? null,
              watched: MalInfo.watched ?? 0,
              status: MalInfo.status ?? "",
            };
          }
        }
      } catch (err) {
        logger.error(`[FindMapping DB Error] ${err.message}`);
      }

      // Finding If Its Downloaded
      try {
        let Downloads = [];
        if (data.malid && type === "Anime") {
          Downloads = await queryAll(
            `SELECT * FROM ${mainTable} WHERE MalID = ?`,
            [String(data.malid)],
          );
        }
        if (Downloads.length === 0) {
          Downloads = await queryAll(
            `SELECT * FROM ${mainTable} WHERE id = ? OR folder_name = ? OR LOWER(REPLACE(title, ' ', '-')) = LOWER(?)`,
            [AnimeMangaid, AnimeMangaid, AnimeMangaid],
          );
        }
        if (Downloads.length === 0 && FoundRow) {
          Downloads = [FoundRow];
        }
        if (Downloads.length === 0 && AnimeMangaid) {
          const idStr = String(AnimeMangaid);
          const sanitized = sanitizeFolderName(idStr);
          const matchedPath = await resolveFolderInBases(
            type,
            [idStr, sanitized],
            dirs,
          );
          if (matchedPath) {
            Downloads = [
              {
                id: idStr,
                title: idStr,
                folder_name: path.basename(matchedPath),
                provider: "local source",
              },
            ];
          }
        }

        if (Downloads?.length > 0) {
          const mainDownload =
            Downloads.find(
              (d) =>
                d.id === AnimeMangaid ||
                (d.folder_name && d.folder_name === AnimeMangaid),
            ) || Downloads[0];

          mainDownload.dataId = mainDownload?.EpisodesDataId;
          delete mainDownload.EpisodesDataId;

          const baseImage = mainDownload.image_url || null;
          const baseTitle =
            mainDownload.title && mainDownload.title.trim() !== ""
              ? mainDownload.title
              : formatFallbackTitle(
                  mainDownload.folder_name || mainDownload.id,
                );

          data = {
            ...mainDownload,
            title: baseTitle,
            image: baseImage,
            DownloadedEpisodes: [],
            ...data,
          };

          for (const SubDub of Downloads) {
            await migrateLegacyFolderIfNeeded(type, SubDub, primaryDir);
            let folderName =
              SubDub.folder_name || `${sanitizeFolderName(SubDub.title)}`;
            const cleanSeriesName = folderName
              .replace(/[/\\]Season\s*\d+.*$/i, "")
              .trim();
            const candidateNames =
              cleanSeriesName && cleanSeriesName !== folderName
                ? [cleanSeriesName, folderName]
                : [folderName];

            let folderPath = await resolveFolderInBases(
              type,
              candidateNames,
              dirs,
            );
            if (!folderPath) {
              folderPath = path.join(primaryDir, type, folderName);
            }
            const folderExists = fs.existsSync(folderPath);

            if (folderExists) {
              const filesAndFolders = await fs.promises.readdir(folderPath, {
                withFileTypes: true,
              });

              const scanned = [];
              for (const file of filesAndFolders) {
                if (
                  file.isFile() &&
                  isVideoFile(file.name) &&
                  !file.name.startsWith(".") &&
                  !file.name.includes(".temp")
                ) {
                  // Only multi-season Movies/Series entries use season-prefixed keys ("s1_e1").
                  // Anime seasons are separate entries whose episodes lack a season field, so
                  // S#EP# / S##E## filenames must resolve to plain numeric episode numbers.
                  const sMatch =
                    type === "Movies"
                      ? file.name.match(/\bS(\d{1,3})E(?:p)?(\d+(?:\.\d+)?)/i)
                      : null;
                  if (sMatch) {
                    const seasonNum = parseInt(sMatch[1], 10);
                    const epNum = parseFloat(sMatch[2]);
                    scanned.push(`s${seasonNum}_e${epNum}`);
                  } else {
                    const num = getEpisodeNumberFromFilename(file.name);
                    if (num !== null && !isNaN(num)) {
                      scanned.push(num);
                    }
                  }
                }
              }

              if (
                scanned.length === 0 &&
                filesAndFolders.some((f) => f.isFile() && isVideoFile(f.name))
              ) {
                scanned.push(1);
              }

              // Also scan Season NN subdirectories (Media Server format)
              const seasonDirs = filesAndFolders.filter(
                (f) => f.isDirectory() && SEASON_FOLDER_RE.test(f.name),
              );
              for (const sDir of seasonDirs) {
                try {
                  const sMatch = sDir.name.match(/\d+/);
                  const seasonNum = sMatch ? parseInt(sMatch[0], 10) : 1;
                  const sDirPath = path.join(folderPath, sDir.name);
                  const sFiles = await fs.promises.readdir(sDirPath, {
                    withFileTypes: true,
                  });
                  for (const sFile of sFiles) {
                    if (
                      sFile.isFile() &&
                      isVideoFile(sFile.name) &&
                      !sFile.name.startsWith(".") &&
                      !sFile.name.includes(".temp")
                    ) {
                      const epNum = getEpisodeNumberFromFilename(sFile.name);
                      if (epNum !== null && !isNaN(epNum)) {
                        scanned.push(`s${seasonNum}_e${epNum}`);
                      }
                    }
                  }
                } catch (_) {}
              }

              data.DownloadedEpisodes = Array.from(
                new Set([
                  ...(Array.isArray(data.DownloadedEpisodes)
                    ? data.DownloadedEpisodes
                    : []),
                  ...scanned,
                ]),
              );
            }
          }
        }
      } catch (err) {
        logger.error(`[FindMapping FS Error] ${err.message}`);
      }
    } else {
      try {
        let downloadsList = [];
        let malIdToUse = malid;

        let mainRecord = null;
        if (malIdToUse) {
          mainRecord = await queryOne(
            "SELECT * FROM Manga WHERE MalID = ? LIMIT 1",
            [String(malIdToUse)],
          );
        }
        if (!mainRecord) {
          const querySql = `
            SELECT * FROM Manga 
            WHERE id = ? 
               OR id LIKE ? 
               OR folder_name = ? 
               OR LOWER(REPLACE(folder_name, ' ', '-')) = LOWER(?) 
               OR LOWER(REPLACE(title, ' ', '-')) LIKE LOWER(?)
            LIMIT 1
          `;
          mainRecord = await queryOne(querySql, [
            AnimeMangaid,
            `${AnimeMangaid}%`,
            AnimeMangaid,
            AnimeMangaid,
            `${AnimeMangaid}%`,
          ]);
        }
        if (!mainRecord) {
          try {
            const histRow = await queryOne(
              `SELECT manga_title FROM ReadHistory WHERE manga_id = ? LIMIT 1`,
              [AnimeMangaid],
            );
            if (histRow && histRow.manga_title) {
              const querySql = `
                SELECT * FROM Manga 
                WHERE LOWER(title) = LOWER(?)
                LIMIT 1
              `;
              mainRecord = await queryOne(querySql, [histRow.manga_title]);
            }
          } catch (_) {}
        }
        if (mainRecord) {
          await migrateLegacyFolderIfNeeded("Manga", mainRecord, primaryDir);
          malIdToUse = mainRecord.MalID || malIdToUse;
        }

        if (malIdToUse) {
          downloadsList = await queryAll(
            "SELECT * FROM Manga WHERE MalID = ?",
            [String(malIdToUse)],
          );
        }
        if (downloadsList.length === 0 && mainRecord) {
          downloadsList = [mainRecord];
        }
        if (downloadsList.length === 0 && AnimeMangaid) {
          const sanitized = sanitizeFolderName(AnimeMangaid);
          const candidateDirs = [];
          for (const d of dirs) {
            candidateDirs.push(
              { path: path.join(d, type, AnimeMangaid), folder: AnimeMangaid },
              { path: path.join(d, type, sanitized), folder: sanitized },
              { path: path.join(d, AnimeMangaid), folder: AnimeMangaid },
              { path: path.join(d, sanitized), folder: sanitized },
            );
          }
          const matchedDir = candidateDirs.find((c) => fs.existsSync(c.path));
          if (matchedDir) {
            downloadsList = [
              {
                id: AnimeMangaid,
                title: AnimeMangaid,
                folder_name: matchedDir.folder,
                provider: "local source",
              },
            ];
          }
        }

        if (downloadsList.length > 0) {
          const firstRecord =
            downloadsList.find(
              (d) => d.id === AnimeMangaid || d.folder_name === AnimeMangaid,
            ) || downloadsList[0];
          const baseImage = firstRecord.image_url || null;
          const baseTitle =
            firstRecord.title && firstRecord.title.trim() !== ""
              ? firstRecord.title
              : formatFallbackTitle(firstRecord.folder_name || firstRecord.id);

          data = {
            ...firstRecord,
            title: baseTitle,
            image: baseImage,
            malid: firstRecord.MalID ? parseInt(firstRecord.MalID) : null,
            CustomTag: firstRecord.CustomTag || "",
            DownloadedChapters: [],
          };

          if (data.malid && global.MalLoggedIn) {
            try {
              let MalInfo = await queryOne(
                `SELECT * FROM MyMangaList WHERE id = ?`,
                [String(data.malid)],
              );
              if (MalInfo) {
                data = {
                  ...data,
                  totalChapters:
                    MalInfo.totalChapters > 0
                      ? MalInfo.totalChapters
                      : MalInfo.lastChapter
                        ? MalInfo.lastChapter
                        : 0,
                  lastChapter: MalInfo.lastChapter ?? null,
                  watched: MalInfo.read ?? 0,
                  status: MalInfo.status ?? "",
                };
              }
            } catch (err) {
              // ignore
            }
          }

          const uniqueChapters = new Set();
          for (const dRecord of downloadsList) {
            let folderPath = await resolveFolderInBases(
              type,
              [dRecord.folder_name, sanitizeFolderName(dRecord.folder_name)],
              dirs,
            );
            if (!folderPath) {
              folderPath = path.join(primaryDir, type, dRecord.folder_name);
            }
            if (fs.existsSync(folderPath)) {
              const filesAndFolders = await fs.promises.readdir(folderPath, {
                withFileTypes: true,
              });

              filesAndFolders
                .filter(
                  (entry) =>
                    (entry.isFile() && isMangaFile(entry.name)) ||
                    (entry.isDirectory() && !entry.name.startsWith(".")),
                )
                .map((entry) => getChapterNumberFromFilename(entry.name))
                .filter((num) => num !== null && !isNaN(num))
                .forEach((chNum) => uniqueChapters.add(chNum));
            }
          }
          data.DownloadedChapters = Array.from(uniqueChapters).sort(
            (a, b) => a - b,
          );
        }
      } catch (err) {
        // ignore error
      }
    }

    return data;
  } catch (err) {
    logger.error(`Error Fetching Mapping`);
    logger.error(`Error message: ${err.message}`);
    logger.error(`Stack trace: ${err.stack}`);
    return null;
  }
}

// Shared MAL cache sync for Anime and Manga
async function syncMalCache(mediaType, data = []) {
  try {
    if (!data.length) return true;
    const isAnime = mediaType === "Anime";
    const tableName = isAnime ? "MyAnimeList" : "MyMangaList";
    const totalCol = isAnime ? "totalEpisodes" : "totalChapters";
    const progCol = isAnime ? "watched" : "read";

    const ids = data.map((entry) => entry.id.toString());

    const existingEntries = await queryAll(
      `SELECT * FROM ${tableName} WHERE id IN (${ids.map(() => "?").join(",")})`,
      ids,
    );

    const existingMap = new Map(
      existingEntries.map((entry) => [entry.id, entry]),
    );

    let notChanged = false;

    const operations = [];
    for (const entry of data) {
      const existing = existingMap.get(entry.id.toString());
      const totalVal = parseInt(entry[totalCol] ?? 0);
      const progVal = parseInt(entry[progCol] ?? 0);

      if (
        existing &&
        existing.title === entry.title &&
        existing.image === entry.image &&
        existing[totalCol] === totalVal &&
        existing[progCol] === progVal &&
        existing.status === entry.status &&
        existing.updated_at === entry.updated_at
      ) {
        notChanged = true;
        continue;
      }

      operations.push({
        sql: `
          INSERT INTO ${tableName} (id, title, image, ${totalCol}, ${progCol}, status, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET 
            title = excluded.title,
            image = excluded.image,
            ${totalCol} = excluded.${totalCol},
            ${progCol} = excluded.${progCol},
            status = excluded.status,
            updated_at = excluded.updated_at
        `,
        params: [
          entry.id.toString(),
          entry.title,
          entry.image,
          totalVal,
          progVal,
          entry.status,
          entry.updated_at,
        ],
      });
    }

    if (operations.length > 0) {
      await batchRun("main", operations);
    }

    return notChanged;
  } catch (err) {
    logger.error(
      `Failed To Update ${mediaType === "Anime" ? "MyAnimeList" : "MyMangaList"}`,
    );
    logger.error(`Error message: ${err.message}`);
    logger.error(`Stack trace: ${err.stack}`);
    return true;
  }
}

const MalEpMap = (data = []) => syncMalCache("Anime", data);
const MalMangaMap = (data = []) => syncMalCache("Manga", data);

module.exports = {
  MetadataAdd,
  MetadataRemove,
  getAllMetadata,
  getSourceById,
  FindMapping,
  MalEpMap,
  FetchLocalProviderInfo,
  MalMangaMap,
  formatFallbackTitle,
  getMalIdFromMapping,
  matchSeasonYearHelper,
  getLibraryFolderSources,
};
