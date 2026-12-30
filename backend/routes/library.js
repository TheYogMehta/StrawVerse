const express = require("express");
const fs = require("fs");
const path = require("path");
const { logger } = require("../utils/AppLogger");
const { settingfetch, providerFetch } = require("../utils/settings");
const {
  animeinfo,
  MangaInfo,
  movieInfo,
  invalidateCache,
  resolveDownloadFolder,
} = require("../utils/AnimeManga");
const {
  MetadataRemove,
  MetadataAdd,
  FindMapping,
} = require("../utils/Metadata");
const {
  getBaseDownloadDir,
  cleanupEmptyDownloadFolder,
  fetchAllEpisodes,
  downloadAnimeMulti,
} = require("../download");
const {
  isVideoFile,
  isSubtitleFile,
  isMangaFile,
  isWindows,
  isMac,
  isLinux,
  getEpisodeNumberFromFilename,
  getChapterNumberFromFilename,
  parseTags,
  isReservedTag,
  getReservedTags,
  SEASON_FOLDER_RE,
  parseSeasonFolderNumber,
  detectIsSingleMovie,
} = require("../utils/constants");
const { updateHistory } = require("../utils/history");
const { autoTrackMAL } = require("../utils/mal");
const { autoTrackAniList } = require("../utils/anilist");
const { autoTrackMangaBaka } = require("../utils/mangabaka");
const {
  getKeyValue,
  setKeyValue,
  queryAll,
  queryOne,
  run,
  batchRun,
} = require("../utils/db");
const { switchProviderMetadata } = require("../utils/providerSwitch");
const { execFile } = require("child_process");
const { GetDir, getEffectiveLibraryPaths } = require("../utils/DirectoryMaker");
const ImageCacheManager = require("../utils/ImageCacheManager");
const { resolveMalIdFromMapping } = require("../utils/mappingResolver");

const router = express.Router();

function normalizeLibraryType(rawType, id = null) {
  if (
    typeof id === "string" &&
    (id.startsWith("tv:") || id.startsWith("movie:"))
  ) {
    return "Movies";
  }
  if (!rawType) return "Anime";
  const s = String(rawType).trim();
  if (
    s === "Movies" ||
    s.toLowerCase() === "movies" ||
    s.toLowerCase() === "movie"
  ) {
    return "Movies";
  }
  if (s === "Manga" || s.toLowerCase() === "manga") {
    return "Manga";
  }
  return "Anime";
}

async function resolveFolderAcrossBases(type, id, subdub = null) {
  const config = await settingfetch();
  const { paths: libPaths } = getEffectiveLibraryPaths(type, config);
  const dlDir = await getBaseDownloadDir(type);
  const bases = [];
  for (const b of [...libPaths, dlDir]) {
    if (typeof b === "string" && b.trim() && !bases.includes(b.trim())) {
      bases.push(b.trim());
    }
  }
  try {
    const { getLibraryFolderSources } = require("../utils/Metadata");
    const extraSources = await getLibraryFolderSources(type);
    for (const src of extraSources || []) {
      if (src?.path && !bases.includes(src.path.trim())) {
        bases.push(src.path.trim());
      }
    }
  } catch (_) {}
  let fallback = null;
  for (const base of bases) {
    const candidate = await resolveDownloadFolder(type, id, subdub, base);
    if (!fallback) fallback = candidate;
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return fallback;
}

// View tags for Anime/Manga/Movies in custom user order
router.get("/api/local/tags", (req, res) => {
  const type = normalizeLibraryType(req.query.type);
  res.redirect(
    `/api/local/tags/view/${type}${req.query.includeHidden ? "?includeHidden=true" : ""}`,
  );
});

router.get("/api/local/tags/view/:type", async (req, res) => {
  try {
    const type = normalizeLibraryType(req.params.type);
    const includeHidden = req.query.includeHidden === "true";
    const defaultTags = getReservedTags(type);
    let savedOrder = (await getKeyValue("Settings", `tag_order_${type}`)) || [
      ...defaultTags,
    ];
    const hiddenTags =
      (await getKeyValue("Settings", `hidden_tags_${type}`)) || [];

    for (const dt of defaultTags) {
      if (!savedOrder.includes(dt)) {
        if (dt === "Completed") {
          const planIdx = savedOrder.findIndex((t) =>
            /plan to (watch|read)/i.test(t),
          );
          if (planIdx !== -1) {
            savedOrder.splice(planIdx + 1, 0, "Completed");
          } else {
            savedOrder.push("Completed");
          }
        } else {
          savedOrder.push(dt);
        }
      }
    }

    const rows = await queryAll(
      `SELECT CustomTag FROM ${type} WHERE CustomTag IS NOT NULL AND CustomTag != ''`,
    );
    const allTagsByLower = new Map();
    const addCanonicalTag = (t) => {
      const s = String(t || "").trim();
      if (!s) return;
      const lower = s.toLowerCase();
      if (!allTagsByLower.has(lower)) {
        allTagsByLower.set(lower, s);
      }
    };
    for (const t of defaultTags) addCanonicalTag(t);
    for (const t of savedOrder) addCanonicalTag(t);
    for (const r of rows) {
      for (const t of parseTags(r.CustomTag)) {
        addCanonicalTag(t);
      }
    }

    const orderedList = [];
    const seenLower = new Set();

    for (const tag of savedOrder) {
      const lower = String(tag || "")
        .trim()
        .toLowerCase();
      if (lower && allTagsByLower.has(lower) && !seenLower.has(lower)) {
        orderedList.push(allTagsByLower.get(lower));
        seenLower.add(lower);
        allTagsByLower.delete(lower);
      }
    }

    for (const [lower, tag] of allTagsByLower.entries()) {
      if (!seenLower.has(lower)) {
        orderedList.push(tag);
        seenLower.add(lower);
      }
    }

    if (includeHidden) {
      const tagsWithState = orderedList.map((tag) => ({
        name: tag,
        hidden: hiddenTags.includes(tag),
      }));
      return res.json({ tags: tagsWithState, hiddenTags });
    }

    const visibleTags = orderedList.filter((t) => !hiddenTags.includes(t));
    res.json(visibleTags);
  } catch (err) {
    logger.error(`Error fetching tags for ${req.params.type}: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

// Create custom tag in settings
router.post("/api/local/tags/create", async (req, res) => {
  try {
    let { type, tag } = req.body;
    type = normalizeLibraryType(type);
    if (!type || !tag) {
      return res.status(400).json({ error: "Invalid parameters" });
    }

    const trimmed = tag.trim();
    if (!trimmed) {
      return res.status(400).json({ error: "Tag name cannot be empty" });
    }

    if (isReservedTag(trimmed, type)) {
      return res.status(400).json({
        error: `"${trimmed}" is a reserved system tag and cannot be created manually.`,
      });
    }

    const defaultTags = getReservedTags(type);
    const savedOrder = (await getKeyValue("Settings", `tag_order_${type}`)) || [
      ...defaultTags,
    ];
    if (
      savedOrder.some((t) => t.trim().toLowerCase() === trimmed.toLowerCase())
    ) {
      return res.status(400).json({
        error: `A tag named "${trimmed}" already exists. Tag names must be unique.`,
      });
    }

    savedOrder.push(trimmed);
    await setKeyValue("Settings", `tag_order_${type}`, savedOrder);

    return res.json({
      error: false,
      message: "Tag created successfully",
      tags: savedOrder,
    });
  } catch (err) {
    logger.error(`Error in /api/local/tags/create: ${err.message}`);
    return res.status(500).json({ error: err.message });
  }
});

// Reorder tags in settings
router.post("/api/local/tags/reorder", async (req, res) => {
  try {
    let { type, tags } = req.body;
    type = normalizeLibraryType(type);
    if (!type || !Array.isArray(tags)) {
      return res.status(400).json({ error: "Invalid parameters" });
    }

    await setKeyValue("Settings", `tag_order_${type}`, tags);
    try {
      require("../utils/cloudSync").queueListSync(
        `tag_order_${type}`,
        JSON.stringify(tags),
      );
    } catch (_) {}
    return res.json({
      error: false,
      message: "Tag order saved successfully",
      tags,
    });
  } catch (err) {
    logger.error(`Error in /api/local/tags/reorder: ${err.message}`);
    return res.status(500).json({ error: err.message });
  }
});

// Toggle tag visibility (hide / unhide)
router.post("/api/local/tags/toggle-visibility", async (req, res) => {
  try {
    let { type, tag, hidden } = req.body;
    type = normalizeLibraryType(type);
    if (!type || !tag) {
      return res.status(400).json({ error: "Invalid parameters" });
    }

    const trimmed = tag.trim();
    let hiddenTags =
      (await getKeyValue("Settings", `hidden_tags_${type}`)) || [];

    if (hidden) {
      if (!hiddenTags.includes(trimmed)) {
        hiddenTags.push(trimmed);
      }
    } else {
      hiddenTags = hiddenTags.filter((t) => t !== trimmed);
    }

    await setKeyValue("Settings", `hidden_tags_${type}`, hiddenTags);
    try {
      require("../utils/cloudSync").queueListSync(
        `hidden_tags_${type}`,
        JSON.stringify(hiddenTags),
      );
    } catch (_) {}
    return res.json({
      error: false,
      message: `Tag "${trimmed}" ${hidden ? "hidden" : "unhidden"} successfully`,
      hiddenTags,
    });
  } catch (err) {
    logger.error(`Error in /api/local/tags/toggle-visibility: ${err.message}`);
    return res.status(500).json({ error: err.message });
  }
});

// Delete custom tag from settings and library items
router.post("/api/local/tags/delete-tag", async (req, res) => {
  try {
    let { type, tag } = req.body;
    type = normalizeLibraryType(type);
    if (!type || !tag) {
      return res.status(400).json({ error: "Invalid parameters" });
    }

    const trimmed = tag.trim();
    if (isReservedTag(trimmed, type)) {
      return res
        .status(400)
        .json({ error: `System tag "${trimmed}" cannot be deleted.` });
    }

    // 1. Remove from saved order & hidden list
    const defaultTags = getReservedTags(type);
    let savedOrder =
      (await getKeyValue("Settings", `tag_order_${type}`)) || defaultTags;
    savedOrder = savedOrder.filter((t) => t !== trimmed);
    await setKeyValue("Settings", `tag_order_${type}`, savedOrder);

    let hiddenTags =
      (await getKeyValue("Settings", `hidden_tags_${type}`)) || [];
    if (hiddenTags.includes(trimmed)) {
      hiddenTags = hiddenTags.filter((t) => t !== trimmed);
      await setKeyValue("Settings", `hidden_tags_${type}`, hiddenTags);
    }

    // 2. Remove from database items
    const rows = await global.db
      .prepare(
        `SELECT id, CustomTag FROM ${type} WHERE CustomTag IS NOT NULL AND CustomTag != ''`,
      )
      .all();

    for (const r of rows) {
      const tagsArr = parseTags(r.CustomTag);
      if (tagsArr.includes(trimmed)) {
        const updatedTags = tagsArr.filter((t) => t !== trimmed);
        const newCustomTag =
          updatedTags.length > 0 ? JSON.stringify(updatedTags) : null;
        await global.db
          .prepare(`UPDATE ${type} SET CustomTag = ? WHERE id = ?`)
          .run(newCustomTag, r.id);
      }
    }

    return res.json({
      error: false,
      message: `Tag "${trimmed}" deleted successfully`,
      tags: savedOrder,
    });
  } catch (err) {
    logger.error(`Error in /api/local/tags/delete-tag: ${err.message}`);
    return res.status(500).json({ error: err.message });
  }
});

// Add/Update local library tags or entry
router.post("/api/local/tags/add", async (req, res) => {
  try {
    let { type, id, provider, MalID, CustomTag } = req.body;
    if (!type || !id) {
      throw new Error("Missing type or id");
    }
    type = normalizeLibraryType(type, id);

    if (provider === "provider" || provider === "local source") {
      provider = null;
    }

    let resolvedMalID = type !== "Movies" && MalID ? String(MalID) : null;

    if (!resolvedMalID && type !== "Movies") {
      if (global.mappingDb && id) {
        try {
          const mal = await resolveMalIdFromMapping({
            id,
            provider,
            mediaType: type,
          });
          if (mal) {
            resolvedMalID = String(mal);
          }
        } catch (err) {
          logger.error(
            `Error resolving MAL ID from mapping DB: ${err.message}`,
          );
        }
      }
    }

    let tagValue = "";
    if (CustomTag !== undefined) {
      const cleanArr = parseTags(CustomTag);
      tagValue = cleanArr.length > 0 ? JSON.stringify(cleanArr) : "[]";
    }

    const targetTable =
      type === "Anime" ? "Anime" : type === "Movies" ? "Movies" : "Manga";
    const existing = await global.db
      .prepare(`SELECT * FROM ${targetTable} WHERE id = ? OR folder_name = ?`)
      .get(id, id);

    if (existing) {
      const updates = [];
      const params = [];
      if (type !== "Movies") {
        if (resolvedMalID) {
          updates.push("MalID = ?");
          params.push(resolvedMalID);
        } else if (existing.MalID) {
          resolvedMalID = existing.MalID;
        } else if (MalID !== undefined) {
          updates.push("MalID = ?");
          params.push(null);
        }
      }
      if (CustomTag !== undefined) {
        updates.push("CustomTag = ?");
        params.push(tagValue);
      }
      if (updates.length > 0) {
        params.push(existing.id);
        await global.db
          .prepare(
            `UPDATE ${targetTable} SET ${updates.join(", ")}, last_updated = CURRENT_TIMESTAMP WHERE id = ?`,
          )
          .run(...params);

        const targetMalID = resolvedMalID || existing.MalID;
        if (
          type !== "Movies" &&
          CustomTag !== undefined &&
          targetMalID &&
          targetMalID !== ""
        ) {
          await global.db
            .prepare(`UPDATE ${type} SET CustomTag = ? WHERE MalID = ?`)
            .run(tagValue, targetMalID);
        }
      }
    } else {
      let values = {
        id,
        provider: provider || "",
        type,
        MalID: resolvedMalID,
        CustomTag: tagValue,
      };

      try {
        const resolvedProvider = await providerFetch(type, provider);
        const config = await settingfetch();
        if (resolvedProvider && resolvedProvider.provider) {
          if (type === "Anime") {
            const lookupId = id;
            const animedata = await animeinfo(
              resolvedProvider,
              config?.CustomDownloadLocationAnime,
              lookupId,
            );
            if (animedata) {
              if (animedata.malid && !resolvedMalID) {
                resolvedMalID = String(animedata.malid);
              }
              values = {
                ...values,
                title: animedata.title ? animedata.title : "",
                provider: resolvedProvider.provider_name,
                type: animedata.type ?? null,
                description: animedata.description ?? null,
                status: animedata.status ?? null,
                genres:
                  animedata?.genres?.length > 0
                    ? animedata.genres.join(",")
                    : "",
                aired: animedata?.aired ?? null,
                ImageUrl: animedata?.image,
                EpisodesDataId: animedata?.dataId,
                MalID: resolvedMalID,
              };
            }
          } else if (type === "Movies") {
            const movieData = await movieInfo(
              resolvedProvider,
              config?.CustomDownloadLocationMovies,
              id,
            );
            if (movieData) {
              values = {
                ...values,
                title: movieData.title || "",
                provider: resolvedProvider.provider_name,
                type: movieData.type ?? "Movie",
                description: movieData.description ?? null,
                status: movieData.status ?? null,
                genres:
                  movieData?.genres?.length > 0
                    ? Array.isArray(movieData.genres)
                      ? movieData.genres.join(",")
                      : movieData.genres
                    : "",
                aired: movieData?.aired || movieData?.released || null,
                ImageUrl: movieData?.image_url || movieData?.image,
                MalID: null,
              };
            }
          } else if (type === "Manga") {
            const mangainfo = await MangaInfo(resolvedProvider, id);
            if (mangainfo) {
              if (mangainfo.malid && !resolvedMalID) {
                resolvedMalID = String(mangainfo.malid);
              }
              values = {
                ...values,
                title: mangainfo.title || "",
                provider: resolvedProvider.provider_name,
                description: mangainfo.description ?? null,
                genres:
                  mangainfo?.genres?.length > 0
                    ? mangainfo.genres.join(",")
                    : "",
                type: mangainfo.type ?? null,
                author: mangainfo?.author ?? null,
                released: mangainfo?.released ?? null,
                ImageUrl: mangainfo?.image,
                MalID: resolvedMalID,
              };
            }
          }
        }
      } catch (fetchErr) {
        logger.error(
          `Failed to fetch online metadata in /api/local/tags/add for ${id}: ${fetchErr.message}`,
        );
      }

      await MetadataAdd(type, values);
      if (type === "Movies") {
        await global.db
          .prepare(`UPDATE Movies SET CustomTag = ? WHERE id = ?`)
          .run(tagValue, id);
      } else {
        await global.db
          .prepare(`UPDATE ${type} SET MalID = ?, CustomTag = ? WHERE id = ?`)
          .run(resolvedMalID, tagValue, id);

        if (resolvedMalID && resolvedMalID !== "") {
          await global.db
            .prepare(`UPDATE ${type} SET CustomTag = ? WHERE MalID = ?`)
            .run(tagValue, resolvedMalID);
        }
      }
    }

    const targetMalID =
      type !== "Movies" ? (MalID ? String(MalID) : existing?.MalID) : null;
    if (
      type !== "Movies" &&
      CustomTag !== undefined &&
      (tagValue === "" || tagValue === "[]") &&
      targetMalID &&
      targetMalID !== ""
    ) {
      try {
        const rowsToClean = await global.db
          .prepare(`SELECT id, folder_name FROM ${type} WHERE MalID = ?`)
          .all(targetMalID);

        const baseDir = await getBaseDownloadDir(type);

        for (const row of rowsToClean) {
          const folderName = row.folder_name || "";
          let folderPath = path.join(baseDir, type, folderName);
          if (
            !fs.existsSync(folderPath) &&
            fs.existsSync(path.join(baseDir, folderName))
          ) {
            folderPath = path.join(baseDir, folderName);
          }
          const folderExists = folderName && fs.existsSync(folderPath);

          if (!folderExists) {
            await run(`DELETE FROM ${type} WHERE id = ?`, [row.id]);
          }
        }
      } catch (err) {
        logger.error(
          `Error cleaning up duplicate MalID entries: ${err.message}`,
        );
      }
    }

    if (
      req.body.deleteFiles ||
      (CustomTag !== undefined && (tagValue === "" || tagValue === "[]"))
    ) {
      try {
        const typeDir = await resolveFolderAcrossBases(type, id, null);
        if (typeDir && fs.existsSync(typeDir)) {
          await fs.promises.rm(typeDir, { recursive: true, force: true });
          logger.info(`[tags/add] Deleted download folder: ${typeDir}`);
        }
      } catch (errDir) {
        logger.warn(
          `[tags/add] Could not delete folder for ${id}: ${errDir.message}`,
        );
      }

      if (req.body.deleteFiles && global.db) {
        try {
          const malIdStr =
            type !== "Movies" && resolvedMalID ? String(resolvedMalID) : null;
          await run(
            `DELETE FROM ${type} WHERE id = ? OR folder_name = ?${malIdStr ? " OR MalID = ?" : ""}`,
            malIdStr ? [id, id, malIdStr] : [id, id],
          );

          if (type !== "Movies") {
            await run(
              `DELETE FROM unlinked_mal_ids WHERE id = ?${malIdStr ? " OR malid = ?" : ""}`,
              malIdStr ? [id, malIdStr] : [id],
            );
          }

          if (type === "Anime") {
            await run(
              "DELETE FROM SkipTimes WHERE anime_id = ? OR anime_id LIKE ?",
              [id, `${id}-%`],
            );
          }
        } catch (errDb) {
          logger.warn(
            `[tags/add] Could not delete DB entry for ${id}: ${errDb.message}`,
          );
        }
      }
    }

    try {
      const resolvedProvider = await providerFetch(
        type,
        provider || existing?.provider,
      );
      const actualProviderName =
        resolvedProvider?.provider_name || provider || existing?.provider;
      invalidateCache(type, actualProviderName, id);
    } catch (e) {
      logger.error(`Error invalidating cache for ${type} ${id}: ${e.message}`);
    }

    try {
      const updatedRec = await global.db
        .prepare(`SELECT * FROM ${type} WHERE id = ?`)
        .get(id);
      if (updatedRec) {
        require("../utils/cloudSync").queueLibrarySync({
          mediaType: type,
          provider: updatedRec.provider || "local",
          id: updatedRec.id,
          malid: updatedRec.MalID ? parseInt(updatedRec.MalID, 10) : null,
          status: "saved",
          tags: updatedRec.CustomTag || "",
        });
      }
    } catch (_) {}

    if (type === "Anime" || type === "Manga") {
      const targetWatchTag = type === "Manga" ? "reading" : "watching";
      const parsedTags = parseTags(tagValue);
      if (parsedTags.some((t) => String(t).toLowerCase() === targetWatchTag)) {
        const { clearWatchPromptDecline } = require("../utils/watchPrompt");
        clearWatchPromptDecline({
          type,
          id,
          malid: resolvedMalID,
        }).catch(() => {});
      }
    }

    return res.json({
      error: false,
      message: "Successfully updated library item",
    });
  } catch (err) {
    logger.error(`Error in /api/local/tags/add: ${err.message}`);
    return res.json({ error: true, message: err.message });
  }
});

// Delete Local Tag / Library Entry
router.post("/api/local/tags/remove", async (req, res) => {
  try {
    let { id, type } = req.body;
    if (!id || !type) throw new Error("ID or Type is missing");
    type = normalizeLibraryType(type, id);

    let typeDir = await resolveFolderAcrossBases(type, id, null);

    let dbRecord = null;
    try {
      dbRecord = await global.db
        .prepare(`SELECT * FROM ${type} WHERE id = ?`)
        .get(id);
    } catch (e) {}

    if (typeDir && fs.existsSync(typeDir)) {
      await fs.promises.rm(typeDir, { recursive: true, force: true });
    }

    if (
      !(
        dbRecord &&
        dbRecord?.CustomTag &&
        dbRecord?.CustomTag !== "" &&
        dbRecord?.CustomTag !== "[]"
      ) &&
      !(dbRecord && dbRecord?.MalID && dbRecord?.MalID !== "")
    ) {
      await MetadataRemove(type, id);
      try {
        require("../utils/cloudSync").queueLibrarySync({
          mediaType: type,
          provider: dbRecord?.provider || "local",
          id,
          deleted: true,
        });
      } catch (_) {}
    }

    return res.json({ error: false, message: "Deleted successfully" });
  } catch (err) {
    logger.error(`Error in /api/local/tags/remove: ${err.message}`);
    return res.json({ error: true, message: err.message });
  }
});

// Switch Provider Metadata Migration
router.post("/api/metadata/switch-provider", async (req, res) => {
  try {
    const { type, oldId, newId, newProvider } = req.body || {};
    if (
      typeof type !== "string" ||
      typeof oldId !== "string" ||
      typeof newId !== "string" ||
      typeof newProvider !== "string" ||
      !oldId.trim() ||
      !newId.trim() ||
      !newProvider.trim() ||
      oldId.length > 512 ||
      newId.length > 512 ||
      newProvider.length > 512
    ) {
      return res.status(400).json({ error: "Missing or invalid parameters" });
    }

    const result = await switchProviderMetadata(
      {
        type: normalizeLibraryType(type, oldId),
        oldId: oldId.trim(),
        newId: newId.trim(),
        newProvider: newProvider.trim(),
      },
      {
        queryOne,
        queryAll,
        batchRun,
        installedMovieProviders: global.Movies_providers || {},
      },
    );
    return res.json(result);
  } catch (err) {
    logger.error(`Error in /api/metadata/switch-provider: ${err.message}`);
    return res.status(err.statusCode || 500).json({
      success: false,
      error: err.message,
      ...(err.code ? { code: err.code } : {}),
    });
  }
});

// Delete Local Files
router.post("/api/local/delete", async (req, res) => {
  try {
    let { id, type = "Anime", numbers, items, season, subdub } = req.body;
    type = normalizeLibraryType(type, id);
    if (
      !id ||
      ((!numbers || !Array.isArray(numbers) || numbers.length === 0) &&
        (!items || !Array.isArray(items) || items.length === 0))
    ) {
      throw new Error("Missing or invalid parameters");
    }

    let typeDir = await resolveFolderAcrossBases(type, id, subdub);

    if (!fs.existsSync(typeDir)) {
      throw new Error(`${type} folder not found on disk`);
    }

    // Normalize targets to delete: [{ number, season }]
    const targets = [];
    if (Array.isArray(items) && items.length > 0) {
      for (const it of items) {
        if (!it) continue;
        const n = parseFloat(it.number);
        if (!isNaN(n)) {
          const s =
            it.season != null
              ? parseInt(it.season, 10)
              : season != null
                ? parseInt(season, 10)
                : null;
          targets.push({ number: n, season: !isNaN(s) ? s : null });
        }
      }
    }
    if (Array.isArray(numbers) && numbers.length > 0) {
      for (const num of numbers) {
        if (num == null) continue;
        const strNum = String(num).trim();
        const sKeyMatch = strNum.match(/^s(\d+)_e(\d+(?:\.\d+)?)$/i);
        if (sKeyMatch) {
          targets.push({
            season: parseInt(sKeyMatch[1], 10),
            number: parseFloat(sKeyMatch[2]),
          });
        } else {
          const n = parseFloat(strNum);
          if (!isNaN(n)) {
            const s = season != null ? parseInt(season, 10) : null;
            // Only push if not already in targets
            if (!targets.some((t) => t.number === n && t.season === s)) {
              targets.push({ number: n, season: s });
            }
          }
        }
      }
    }

    if (targets.length === 0) {
      throw new Error("No valid episode or chapter targets specified");
    }

    // Collect all candidate files: directly in typeDir and in immediate Season subdirectories
    const candidateFiles = [];
    const rootEntries = await fs.promises.readdir(typeDir, {
      withFileTypes: true,
    });

    for (const entry of rootEntries) {
      const fullPath = path.join(typeDir, entry.name);
      if (entry.isDirectory()) {
        const folderSeason = parseSeasonFolderNumber(entry.name);
        try {
          const subEntries = await fs.promises.readdir(fullPath, {
            withFileTypes: true,
          });
          for (const sub of subEntries) {
            if (sub.isFile()) {
              candidateFiles.push({
                name: sub.name,
                fullPath: path.join(fullPath, sub.name),
                folderSeason,
                dirPath: fullPath,
              });
            }
          }
        } catch (_) {}
      } else if (entry.isFile()) {
        candidateFiles.push({
          name: entry.name,
          fullPath,
          folderSeason: null,
          dirPath: typeDir,
        });
      }
    }

    let deletedCount = 0;
    const modifiedDirs = new Set();

    for (const target of targets) {
      const filesToDelete = candidateFiles.filter((cand) => {
        if (type === "Anime" || type === "Movies") {
          if (!isVideoFile(cand.name) && !isSubtitleFile(cand.name)) {
            return false;
          }
          let epNum = getEpisodeNumberFromFilename(cand.name);
          if (
            epNum === null &&
            type === "Movies" &&
            target.number === 1 &&
            !cand.name.match(/[Ss]\d+[Ee]\d+/i)
          ) {
            epNum = 1;
          }
          if (epNum !== target.number) return false;

          // If season is known for target, match against filename or folder season
          if (target.season !== null && target.season !== undefined) {
            const sMatch = cand.name.match(/\bS(\d{1,3})E(?:p)?(\d+)\b/i);
            const fileSeason = sMatch
              ? parseInt(sMatch[1], 10)
              : cand.folderSeason;
            if (fileSeason !== null && fileSeason !== target.season) {
              return false;
            }
          }
          return true;
        } else {
          return (
            isMangaFile(cand.name) &&
            getChapterNumberFromFilename(cand.name) === target.number
          );
        }
      });

      for (const fileToDelete of filesToDelete) {
        try {
          if (fs.existsSync(fileToDelete.fullPath)) {
            await fs.promises.unlink(fileToDelete.fullPath);
            deletedCount++;
            if (fileToDelete.dirPath !== typeDir) {
              modifiedDirs.add(fileToDelete.dirPath);
            }
          }
        } catch (e) {
          if (e.code !== "ENOENT") {
            logger.warn(
              `Failed to delete file ${fileToDelete.fullPath}: ${e.message}`,
            );
          }
        }
      }

      if (type === "Anime") {
        const cleanNum = Number.isInteger(target.number)
          ? Math.trunc(target.number)
          : target.number;
        try {
          await run(
            "DELETE FROM SkipTimes WHERE (anime_id = ? OR anime_id LIKE ?) AND (episode_number = ? OR episode_number = ?)",
            [id, `${id}-%`, cleanNum, target.number],
          );
        } catch (_) {}
      }
    }

    // Clean up empty season subdirectories if all their files were deleted
    for (const dir of modifiedDirs) {
      try {
        const remaining = await fs.promises.readdir(dir);
        if (remaining.length === 0) {
          await fs.promises.rmdir(dir);
          logger.info(`Removed empty season subfolder: ${dir}`);
        }
      } catch (_) {}
    }

    if (type === "Anime") {
      try {
        const remainingFiles = await fs.promises
          .readdir(typeDir)
          .catch(() => []);
        const remainingVideos = remainingFiles.filter(isVideoFile);
        if (remainingVideos.length === 0) {
          await run(
            "DELETE FROM SkipTimes WHERE anime_id = ? OR anime_id LIKE ?",
            [id, `${id}-%`],
          );
        }
      } catch (_) {}
    }

    await cleanupEmptyDownloadFolder(typeDir, type, id);

    const label =
      type === "Manga"
        ? "chapter(s)"
        : type === "Movies"
          ? "movie/episode(s)"
          : "episode(s)";
    return res.json({
      error: false,
      message: `Successfully deleted ${deletedCount} ${label}`,
    });
  } catch (err) {
    logger.error(`Error in /api/local/delete: ${err.message}`);
    return res.json({ error: true, message: err.message });
  }
});

async function openPathInSystem(targetPath, openFolder = false) {
  let electron;
  try {
    electron = require("electron");
  } catch (e) {}

  if (electron && electron.shell) {
    if (openFolder) {
      const isDir =
        fs.existsSync(targetPath) && fs.statSync(targetPath).isDirectory();
      if (isDir) {
        await electron.shell.openPath(targetPath);
      } else {
        try {
          const shown = electron.shell.showItemInFolder(targetPath);
          if (!shown && isLinux) {
            const dir = path.dirname(targetPath);
            await electron.shell.openPath(dir);
          }
        } catch (_) {
          const dir = path.dirname(targetPath);
          await electron.shell.openPath(dir);
        }
      }
    } else {
      await electron.shell.openPath(targetPath);
    }
    return true;
  }

  global.sendToRenderer("open-file", { path: targetPath, openFolder });

  if (fs.existsSync(targetPath)) {
    const isDir = fs.statSync(targetPath).isDirectory();
    if (isWindows) {
      if (openFolder && !isDir) {
        execFile("explorer.exe", [`/select,${targetPath}`]);
      } else {
        execFile("explorer.exe", [targetPath]);
      }
    } else if (isMac) {
      if (openFolder && !isDir) {
        execFile("open", ["-R", targetPath]);
      } else {
        execFile("open", [targetPath]);
      }
    } else if (isLinux) {
      if (openFolder && !isDir) {
        const dir = path.dirname(targetPath);
        execFile("xdg-open", [dir]);
      } else {
        execFile("xdg-open", [targetPath]);
      }
    }
  }

  return true;
}

// Open Local File or Folder in File Explorer / OS viewer
router.post("/api/local/open", async (req, res) => {
  try {
    let {
      type = "Anime",
      id,
      number,
      subdub,
      action = "open_folder",
      customPath,
      season = null,
    } = req.body;
    type = normalizeLibraryType(type, id);
    let targetPath = customPath || "";

    if (!targetPath) {
      const config = await settingfetch();
      const { paths: libPaths } = getEffectiveLibraryPaths(type, config);
      const baseDir = libPaths[0] || (await getBaseDownloadDir(type));
      if (!id) {
        targetPath = baseDir;
      } else {
        targetPath = await resolveFolderAcrossBases(type, id, subdub);
        let searchDir = targetPath;
        if (season) {
          const sPad = String(season).padStart(2, "0");
          const sNum = parseInt(season, 10);
          const cand0 = Number.isInteger(sNum)
            ? path.join(targetPath, String(sNum))
            : null;
          const cand1 = path.join(targetPath, `Season ${sPad}`);
          const cand2 = path.join(targetPath, `Season ${season}`);
          if (cand0 && fs.existsSync(cand0)) {
            searchDir = cand0;
            targetPath = cand0;
          } else if (fs.existsSync(cand1)) {
            searchDir = cand1;
            targetPath = cand1;
          } else if (fs.existsSync(cand2)) {
            searchDir = cand2;
            targetPath = cand2;
          } else if (fs.existsSync(targetPath)) {
            try {
              const subs = fs.readdirSync(targetPath, { withFileTypes: true });
              const found = subs.find((d) => {
                if (!d.isDirectory() || !SEASON_FOLDER_RE.test(d.name))
                  return false;
                const m = d.name.match(/\d+/);
                return m && parseInt(m[0], 10) === Number(season);
              });
              if (found) {
                const sFound = path.join(targetPath, found.name);
                searchDir = sFound;
                targetPath = sFound;
              }
            } catch (_) {}
          }
        }
        if (number != null && fs.existsSync(searchDir)) {
          const files = await fs.promises.readdir(searchDir);
          const targetNum = parseFloat(number);
          if (!isNaN(targetNum)) {
            let matchedFile = files.find((file) => {
              if (type === "Anime" || type === "Movies") {
                return getEpisodeNumberFromFilename(file) === targetNum;
              } else {
                return getChapterNumberFromFilename(file) === targetNum;
              }
            });
            if (!matchedFile && type === "Movies" && targetNum === 1) {
              matchedFile = files.find(
                (file) =>
                  !file.startsWith(".") &&
                  !file.includes(".temp") &&
                  isVideoFile(file) &&
                  !file.match(/[Ss]\d+[Ee]\d+/i),
              );
            }
            if (matchedFile) {
              targetPath = path.join(searchDir, matchedFile);
            }
          }
        }
      }
    }

    if (!targetPath || !fs.existsSync(targetPath)) {
      throw new Error(
        `File or directory does not exist: ${targetPath || "Unknown path"}`,
      );
    }

    await openPathInSystem(targetPath, action === "open_folder");
    return res.json({
      error: false,
      path: targetPath,
      message: "Opened successfully",
    });
  } catch (err) {
    logger.error(`Error in /api/local/open: ${err.message}`);
    return res.json({ error: true, message: err.message });
  }
});

// Update history progress
router.post("/api/history/update", async (req, res) => {
  try {
    let { mediaId, type, number } = req.body;
    if (!mediaId || !type || number === undefined || number === null) {
      throw new Error("Missing parameters for history update");
    }
    req.body.type = normalizeLibraryType(type, mediaId);
    await updateHistory(req.body);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Bulk mark items as read or unread
router.post("/api/history/mark-read", async (req, res) => {
  try {
    let {
      mediaId,
      type,
      numbers,
      items,
      season,
      isCompleted,
      title,
      provider,
      image,
      malid,
      timestamp,
    } = req.body;

    type = normalizeLibraryType(type, mediaId);

    const targetItems =
      Array.isArray(items) && items.length > 0
        ? items
        : Array.isArray(numbers)
          ? numbers.map((n) =>
              typeof n === "object" && n !== null
                ? n
                : { number: n, season: season || 1 },
            )
          : [];

    if (!mediaId || !type || targetItems.length === 0) {
      throw new Error("Missing parameters for bulk history update");
    }

    const nowIso = timestamp
      ? new Date(timestamp).toISOString()
      : new Date().toISOString();

    for (const it of targetItems) {
      await updateHistory({
        mediaId,
        type,
        number: it.number,
        season: it.season !== undefined ? it.season : season || 1,
        title,
        provider,
        image,
        malid,
        isCompleted: Boolean(isCompleted),
        currentTime: isCompleted ? 1 : 0,
        duration: 1,
        timeSpent: isCompleted ? 10 : 0,
        timestamp: nowIso,
        skipNotification: true,
        skipRpc: true,
      });
    }

    // Resolve display title for single summary notification
    let resolvedTitle = title;
    const isVideo = type === "Anime" || type === "Movies";
    const mainTable =
      type === "Manga" ? "Manga" : type === "Movies" ? "Movies" : "Anime";
    if (!resolvedTitle || resolvedTitle === type) {
      try {
        const localRec = await queryOne(
          `SELECT title FROM ${mainTable} WHERE id = ?`,
          [mediaId],
        );
        if (localRec && localRec.title) {
          resolvedTitle = localRec.title;
        }
      } catch (_) {}
    }
    if (!resolvedTitle || resolvedTitle === type) {
      if (mediaId && mediaId.includes(":")) {
        const parts = mediaId.split(":");
        const slug = parts[parts.length - 1];
        resolvedTitle = slug
          .split("-")
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join(" ");
      }
    }

    const displayTitle = resolvedTitle || type;
    const count = targetItems.length;
    const itemNoun = isVideo ? "Episode" : "Chapter";
    const itemsNoun = isVideo ? "Episodes" : "Chapters";
    const itemNounLower = isVideo ? "episode" : "chapter";
    const itemsNounLower = isVideo ? "episodes" : "chapters";
    const actionVerb = isVideo ? "watching" : "reading";

    // Send single summary notification and sync MAL
    if (isCompleted) {
      let synced = false;
      const validNumbers = targetItems
        .map((it) => parseFloat(it.number))
        .filter((n) => !isNaN(n));
      const maxNum = validNumbers.length > 0 ? Math.max(...validNumbers) : null;

      if ((type === "Anime" || type === "Manga") && maxNum !== null) {
        try {
          const [malOk, alOk, mbOk] = await Promise.all([
            autoTrackMAL(type, mediaId, maxNum).catch(() => false),
            autoTrackAniList(type, mediaId, maxNum).catch(() => false),
            autoTrackMangaBaka(type, mediaId, maxNum).catch(() => false),
          ]);
          synced = Boolean(malOk || alOk || mbOk);
        } catch (_) {}
      }

      if (!synced && typeof global.sendToRenderer === "function") {
        if (count === 1) {
          global.sendToRenderer("mal-sync-notification", {
            title: `${itemNoun} Completed`,
            body: `Finished ${actionVerb} "${displayTitle}" ${itemNoun} ${targetItems[0].number}.`,
            icon: "/assets/luffy.png",
          });
        } else {
          global.sendToRenderer("mal-sync-notification", {
            title: `${itemsNoun} Completed`,
            body: `Finished ${actionVerb} ${count} ${itemsNounLower} of "${displayTitle}".`,
            icon: "/assets/luffy.png",
          });
        }
      }

      // Single Discord RPC update with max completed number
      if (process.versions?.electron && maxNum !== null) {
        try {
          const { UpdateDiscordRPC } = require("../utils/discord");
          if (typeof UpdateDiscordRPC === "function") {
            const firstSeason = targetItems[0]?.season || season || 1;
            UpdateDiscordRPC(
              displayTitle,
              maxNum,
              type,
              image,
              mediaId,
              1,
              1,
              firstSeason,
            ).catch(() => {});
          }
        } catch (_) {}
      }
    } else {
      // Mark as unread / unwatched single notification
      if (typeof global.sendToRenderer === "function") {
        const unreadLabel = isVideo ? "Unwatched" : "Unread";
        const unreadVerb = isVideo ? "unwatched" : "unread";
        if (count === 1) {
          global.sendToRenderer("mal-sync-notification", {
            title: `${itemNoun} Marked as ${unreadLabel}`,
            body: `Marked ${itemNoun} ${targetItems[0].number} of "${displayTitle}" as ${unreadVerb}.`,
            icon: "/assets/luffy.png",
          });
        } else {
          global.sendToRenderer("mal-sync-notification", {
            title: `${itemsNoun} Marked as ${unreadLabel}`,
            body: `Marked ${count} ${itemsNounLower} of "${displayTitle}" as ${unreadVerb}.`,
            icon: "/assets/luffy.png",
          });
        }
      }
    }

    res.json({ success: true, count: targetItems.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Edit specific history entry (timestamp, progress, completion)
router.post("/api/history/edit-entry", async (req, res) => {
  try {
    let {
      mediaId,
      type,
      number,
      isCompleted,
      currentPageOrTime,
      totalPagesOrTime,
      timestamp,
      title,
      provider,
      image,
      malid,
    } = req.body;
    if (!mediaId || !type || number === undefined) {
      throw new Error("Missing parameters for history edit");
    }
    type = normalizeLibraryType(type, mediaId);

    const isVideo = type === "Anime" || type === "Movies";
    const isMovies = type === "Movies";
    const historyTable = isMovies
      ? "SeriesMovieWatchHistory"
      : isVideo
        ? "WatchHistory"
        : "ReadHistory";
    const idField = isMovies ? "movie_id" : isVideo ? "anime_id" : "manga_id";
    const numberField = isVideo ? "episode_number" : "chapter_number";
    const currentField = isVideo ? "current_time" : "current_page";
    const totalField = isVideo ? "duration" : "total_pages";
    const timeField = isVideo ? "last_watched" : "last_read";

    const cur = parseFloat(currentPageOrTime) || (isCompleted ? 1 : 0);
    const tot = parseFloat(totalPagesOrTime) || 1;
    const comp = isCompleted ? 1 : 0;
    const timeIso = timestamp
      ? new Date(timestamp).toISOString()
      : new Date().toISOString();
    const compAt = isCompleted ? timeIso : null;

    const parsedSeason = isMovies
      ? req.body.season
        ? parseInt(req.body.season, 10)
        : 1
      : null;
    const seasonClause = isMovies
      ? ` AND (season = ? OR (? = 1 AND season IS NULL))`
      : ``;
    const seasonParams = isMovies ? [parsedSeason, parsedSeason] : [];

    const existing = await queryOne(
      `SELECT id FROM ${historyTable} WHERE ${idField} = ? AND (${numberField} = ? OR CAST(${numberField} AS REAL) = ?)${seasonClause} LIMIT 1`,
      [mediaId, number, number, ...seasonParams],
    );

    if (existing) {
      await run(
        `UPDATE ${historyTable} 
         SET ${currentField} = ?, ${totalField} = ?, is_completed = ?, ${timeField} = ?, completed_at = ?, hidden = 0 
         WHERE id = ?`,
        [cur, tot, comp, timeIso, compAt, existing.id],
      );
    } else {
      await updateHistory({
        mediaId,
        type,
        number,
        title,
        provider,
        image,
        malid,
        isCompleted: Boolean(isCompleted),
        currentTime: cur,
        duration: tot,
        timeSpent: isCompleted ? 10 : 0,
        timestamp: timeIso,
        season: parsedSeason,
      });
    }

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Clear all history records
router.post("/api/history/clear", async (req, res) => {
  try {
    const { type } = req.body || {};
    if (type === "Movies") {
      await run(`DELETE FROM SeriesMovieWatchHistory`);
    } else if (type === "Anime") {
      await run(`DELETE FROM WatchHistory`);
    } else if (type === "Manga") {
      await run(`DELETE FROM ReadHistory`);
    } else {
      await run(`DELETE FROM WatchHistory`);
      await run(`DELETE FROM ReadHistory`);
      await run(`DELETE FROM SeriesMovieWatchHistory`);
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete specific tracking history record
router.delete("/api/history/:type/:id", async (req, res) => {
  try {
    let { type, id } = req.params;
    type = normalizeLibraryType(type, id);
    const historyTable =
      type === "Movies"
        ? "SeriesMovieWatchHistory"
        : type === "Anime"
          ? "WatchHistory"
          : "ReadHistory";
    await run(`DELETE FROM ${historyTable} WHERE id = ?`, [id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Hide tracking record from shelf
async function handleHistoryHide(req, res) {
  try {
    let { mediaId, type, malId, title, unhide } = req.body;
    if (!mediaId || !type) {
      throw new Error("Missing parameters");
    }
    type = normalizeLibraryType(type, mediaId);

    const isVideo = type === "Anime" || type === "Movies";
    const isMovies = type === "Movies";
    const historyTable = isMovies
      ? "SeriesMovieWatchHistory"
      : isVideo
        ? "WatchHistory"
        : "ReadHistory";
    const idField = isMovies ? "movie_id" : isVideo ? "anime_id" : "manga_id";
    const titleField = isMovies
      ? "title"
      : isVideo
        ? "anime_title"
        : "manga_title";
    const mainTable =
      type === "Anime" ? "Anime" : isMovies ? "Movies" : "Manga";
    const hiddenVal = unhide ? 0 : 1;

    let queryIds = [mediaId];

    if (malId) {
      const siblings = await global.db
        .prepare(`SELECT id FROM ${mainTable} WHERE MalID = ?`)
        .all(String(malId));
      siblings.forEach((s) => {
        if (s.id) queryIds.push(s.id);
      });
    }

    if (isVideo) {
      queryIds = Array.from(new Set(queryIds));
    }

    const placeholders = queryIds.map(() => "?").join(",");
    await global.db
      .prepare(
        `UPDATE ${historyTable} SET hidden = ? WHERE ${idField} IN (${placeholders})`,
      )
      .run(hiddenVal, ...queryIds);

    if (title) {
      await global.db
        .prepare(
          `UPDATE ${historyTable} SET hidden = ? WHERE LOWER(${titleField}) = LOWER(?)`,
        )
        .run(hiddenVal, title);
    }

    res.json({ success: true, hidden: hiddenVal });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

router.post("/api/history/hide", handleHistoryHide);

// Explicit unhide tracking record route
router.post("/api/history/unhide", async (req, res) => {
  req.body = req.body || {};
  req.body.unhide = true;
  return handleHistoryHide(req, res);
});

// Fetch progress history for specific title
router.get("/api/history/progress", async (req, res) => {
  try {
    let { mediaId, type } = req.query;
    if (!mediaId || !type) throw new Error("Missing parameters");
    type = normalizeLibraryType(type, mediaId);

    const isVideo = type === "Anime" || type === "Movies";
    const isMovies = type === "Movies";
    const mainTable =
      type === "Anime" ? "Anime" : isMovies ? "Movies" : "Manga";
    const historyTable = isMovies
      ? "SeriesMovieWatchHistory"
      : isVideo
        ? "WatchHistory"
        : "ReadHistory";
    const idCol = isMovies ? "movie_id" : isVideo ? "anime_id" : "manga_id";
    const titleCol = isMovies
      ? "title"
      : isVideo
        ? "anime_title"
        : "manga_title";
    const numCol = isVideo ? "episode_number" : "chapter_number";
    const currentCol = isVideo ? "current_time" : "current_page";
    const dateCol = isVideo ? "last_watched" : "last_read";

    let suggestedNumber = null;
    let lastProgress = null;
    let hasBefore = false;
    let episodesStatus = [];
    let chaptersStatus = [];

    let queryIds = [mediaId];
    let resolvedTitle = null;
    try {
      const localRec =
        type === "Movies"
          ? await queryOne(`SELECT title FROM Movies WHERE id = ?`, [mediaId])
          : await queryOne(
              `SELECT MalID, title FROM ${mainTable} WHERE id = ?`,
              [mediaId],
            );
      if (localRec) {
        if (localRec.MalID) {
          const siblings = await queryAll(
            `SELECT id FROM ${mainTable} WHERE MalID = ?`,
            [localRec.MalID],
          );
          siblings.forEach((s) => {
            if (s.id) queryIds.push(s.id);
          });
        }
        if (localRec.title) {
          resolvedTitle = localRec.title;
        }
      }
    } catch (err) {}
    queryIds = Array.from(new Set(queryIds));

    const placeholders = queryIds.map(() => "?").join(",");
    let sql = `SELECT * FROM ${historyTable} WHERE ${idCol} IN (${placeholders})`;
    let params = [...queryIds];
    if (resolvedTitle && resolvedTitle !== type) {
      sql += ` OR LOWER(${titleCol}) = LOWER(?)`;
      params.push(resolvedTitle);
    }

    // Downloads add a history row with no progress; it is not a started episode.
    const history = (await queryAll(sql, params)).filter(
      (h) =>
        !isVideo ||
        h.is_completed === 1 ||
        Number(h.duration) > 0 ||
        Number(h.time_spent) > 0 ||
        Number(h[currentCol]) > 0,
    );

    if (history.length > 0) {
      hasBefore = true;

      // Group records by chapter/episode number, keeping the newest entry per number
      const numMap = new Map();
      for (const h of history) {
        const num = Number(h[numCol]);
        if (!isNaN(num)) {
          const key =
            isVideo && type === "Movies" ? `s${h.season || 1}_e${num}` : num;
          if (!numMap.has(key)) {
            numMap.set(key, h);
          } else {
            const existing = numMap.get(key);
            if (
              new Date(h[dateCol]).getTime() >
              new Date(existing[dateCol]).getTime()
            ) {
              numMap.set(key, h);
            }
          }
        }
      }

      const uniqueRecords = Array.from(numMap.values());

      // In-progress records (started reading/watching, not completed)
      const inProgressRecords = uniqueRecords.filter(
        (h) =>
          h.is_completed === 0 &&
          (Number(h[currentCol]) > 0 || Number(h.time_spent) > 0),
      );

      // Completed records
      const completedRecords = uniqueRecords.filter(
        (h) => h.is_completed === 1,
      );

      let targetRecord = null;
      let targetSuggestedNum = null;

      if (inProgressRecords.length > 0) {
        // Sort in-progress by number descending
        inProgressRecords.sort((a, b) => Number(b[numCol]) - Number(a[numCol]));
        const highestInProgress = inProgressRecords[0];

        const maxCompletedNum =
          completedRecords.length > 0
            ? Math.max(...completedRecords.map((h) => Number(h[numCol])))
            : -1;

        if (Number(highestInProgress[numCol]) >= maxCompletedNum) {
          // Normal forward reading: user is currently inside this chapter/episode
          targetRecord = highestInProgress;
          targetSuggestedNum = Number(highestInProgress[numCol]);
        } else {
          // In-progress number is lower than max completed number:
          // Check if user is actively re-reading (timestamp is much newer than completed)
          const highestCompRec = completedRecords.find(
            (h) => Number(h[numCol]) === maxCompletedNum,
          );
          const inProgTime = new Date(highestInProgress[dateCol]).getTime();
          const compTime = highestCompRec
            ? new Date(highestCompRec[dateCol]).getTime()
            : 0;
          if (inProgTime > compTime + 120000) {
            targetRecord = highestInProgress;
            targetSuggestedNum = Number(highestInProgress[numCol]);
          } else {
            // User already completed higher chapters; resume next after highest completed
            targetRecord = highestCompRec;
            targetSuggestedNum = maxCompletedNum + 1;
          }
        }
      } else if (completedRecords.length > 0) {
        // All read records are completed: continue with next chapter/episode after highest completed
        completedRecords.sort((a, b) => Number(b[numCol]) - Number(a[numCol]));
        targetRecord = completedRecords[0];
        targetSuggestedNum = Number(targetRecord[numCol]) + 1;
      } else {
        // Fallback to most recently updated record
        history.sort(
          (a, b) =>
            new Date(b[dateCol]).getTime() - new Date(a[dateCol]).getTime(),
        );
        targetRecord = history[0];
        targetSuggestedNum =
          targetRecord.is_completed === 1
            ? Number(targetRecord[numCol]) + 1
            : Number(targetRecord[numCol]);
      }

      const latest = targetRecord || history[0];
      lastProgress = isVideo
        ? {
            number: latest.episode_number,
            season:
              latest.season !== undefined && latest.season !== null
                ? Number(latest.season)
                : 1,
            currentTime: latest.current_time,
            duration: latest.duration,
            isCompleted: latest.is_completed === 1,
            subdub: latest.sub_dub || "sub",
          }
        : {
            number: latest.chapter_number,
            currentPage: latest.current_page,
            totalPages: latest.total_pages,
            isCompleted: latest.is_completed === 1,
          };

      suggestedNumber =
        targetSuggestedNum !== null
          ? targetSuggestedNum
          : latest.is_completed === 1
            ? latest[numCol] + 1
            : latest[numCol];
    }

    const mappedStatus = history.map((h) =>
      isVideo
        ? {
            id: h.id,
            number: h.episode_number,
            season:
              h.season !== undefined && h.season !== null
                ? Number(h.season)
                : 1,
            isCompleted: h.is_completed === 1,
            currentTime: h.current_time,
            duration: h.duration,
            subdub: h.sub_dub || "sub",
            lastWatched: h.last_watched,
            completedAt: h.completed_at,
            timeSpent: h.time_spent,
          }
        : {
            id: h.id,
            number: h.chapter_number,
            isCompleted: h.is_completed === 1,
            currentPage: h.current_page,
            totalPages: h.total_pages,
            lastRead: h.last_read,
            completedAt: h.completed_at,
            timeSpent: h.time_spent,
          },
    );

    if (isVideo) {
      episodesStatus = mappedStatus;
    } else {
      chaptersStatus = mappedStatus;
    }

    res.json({
      hasProgress: hasBefore,
      lastProgress,
      suggestedNumber,
      episodesStatus,
      chaptersStatus,
      lastSubDub: lastProgress?.subdub || "sub",
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Fetch history statistics
router.get("/api/history/stats", async (req, res) => {
  try {
    const watchStats = (await global.db
      .prepare(
        `
      SELECT 
        COALESCE(SUM(time_spent), 0) AS total_seconds,
        COUNT(DISTINCT anime_id) AS distinct_anime,
        COUNT(CASE WHEN is_completed = 1 THEN 1 END) AS completed_anime_episodes
      FROM WatchHistory
    `,
      )
      .get()) || {
      total_seconds: 0,
      distinct_anime: 0,
      completed_anime_episodes: 0,
    };

    const movieStats = (await global.db
      .prepare(
        `
      SELECT 
        COALESCE(SUM(time_spent), 0) AS total_seconds,
        COUNT(DISTINCT movie_id) AS distinct_movies_watched,
        COUNT(CASE WHEN is_completed = 1 THEN 1 END) AS completed_movie_episodes
      FROM SeriesMovieWatchHistory
    `,
      )
      .get()) || {
      total_seconds: 0,
      distinct_movies_watched: 0,
      completed_movie_episodes: 0,
    };

    const readStats = (await global.db
      .prepare(
        `
      SELECT 
        COALESCE(SUM(time_spent), 0) AS total_seconds,
        COUNT(DISTINCT manga_id) AS distinct_manga,
        COUNT(CASE WHEN is_completed = 1 THEN 1 END) AS completed_chapters
      FROM ReadHistory
    `,
      )
      .get()) || { total_seconds: 0, distinct_manga: 0, completed_chapters: 0 };

    let distinctMovies = 0;
    try {
      const movieStatsRow = await global.db
        .prepare(`SELECT COUNT(DISTINCT id) AS distinct_movies FROM Movies`)
        .get();
      distinctMovies = movieStatsRow?.distinct_movies || 0;
    } catch (_) {}

    const animeSeconds = watchStats?.total_seconds || 0;
    const movieSeconds = movieStats?.total_seconds || 0;
    const completedAnime = watchStats?.completed_anime_episodes || 0;
    const completedMovie = movieStats?.completed_movie_episodes || 0;

    res.json({
      watchHours: parseFloat(((animeSeconds + movieSeconds) / 3600).toFixed(2)),
      animeWatchHours: parseFloat((animeSeconds / 3600).toFixed(2)),
      movieWatchHours: parseFloat((movieSeconds / 3600).toFixed(2)),
      readHours: parseFloat(
        ((readStats?.total_seconds || 0) / 3600).toFixed(2),
      ),
      completedEpisodes: completedAnime + completedMovie,
      completedAnimeEpisodes: completedAnime,
      completedMovieEpisodes: completedMovie,
      completedChapters: readStats?.completed_chapters || 0,
      distinctAnime: watchStats?.distinct_anime || 0,
      distinctManga: readStats?.distinct_manga || 0,
      distinctMovies:
        distinctMovies || movieStats?.distinct_movies_watched || 0,
      distinctMoviesWatched: movieStats?.distinct_movies_watched || 0,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

async function resolveHistoryCoverImage(
  mediaId,
  title,
  type = "Anime",
  _malId = null,
  rawScraperImg = null,
  rawMalImg = null,
) {
  let localSrc = null;

  const urlsToCheck = [rawMalImg, rawScraperImg].filter(Boolean);
  for (const url of urlsToCheck) {
    try {
      if (ImageCacheManager.getLibraryImagePath(url)) {
        localSrc = `/api/image?url=${encodeURIComponent(url)}`;
        break;
      }
      const cached = await queryOne(
        "SELECT filename FROM ImageCache WHERE url = ?",
        [url],
      );
      if (cached) {
        const cacheDir = ImageCacheManager.getImageCacheDir();
        if (fs.existsSync(path.join(cacheDir, cached.filename))) {
          localSrc = `/api/image?url=${encodeURIComponent(url)}`;
          break;
        }
      }
    } catch (_) {}
  }

  if (!localSrc && title) {
    try {
      const dirPath = await GetDir(title, null, type, mediaId);
      if (fs.existsSync(dirPath)) {
        const files = fs.readdirSync(dirPath);
        const coverFile = files.find((f) =>
          /^(cover|poster|folder)\.(jpg|jpeg|png|webp)$/i.test(f),
        );
        if (coverFile) {
          const p = path.join(dirPath, coverFile);
          localSrc = `/api/image?url=${encodeURIComponent("file://" + p)}`;
        }
      }
    } catch (_) {}
  }

  const malSrc = rawMalImg
    ? `/api/image?url=${encodeURIComponent(rawMalImg)}`
    : null;

  const scraperSrc = rawScraperImg
    ? `/api/image?url=${encodeURIComponent(rawScraperImg)}`
    : null;

  return {
    image: localSrc || malSrc || scraperSrc || "/images/image-404.png",
    local_image: localSrc,
    mal_image: malSrc,
    scraper_image: scraperSrc,
    fallback_image: "/images/image-404.png",
  };
}

// Fetch history list
router.get("/api/history/list", async (req, res) => {
  try {
    const limit = parseInt(req.query.limit || 50);
    const shelfOnly =
      req.query.shelf === "true" ||
      req.query.shelf_only === "true" ||
      req.query.include_hidden === "false";
    // Downloads add a history row with no progress; keep those off the Continue Watching shelf.
    const watchWhereClause = shelfOnly
      ? "WHERE (w.hidden IS NULL OR w.hidden = 0) AND (w.is_completed = 1 OR w.duration > 0 OR w.time_spent > 0)"
      : "";
    const movieWhereClause = shelfOnly
      ? "WHERE (m.hidden IS NULL OR m.hidden = 0)"
      : "";
    const readWhereClause = shelfOnly
      ? "WHERE (r.hidden IS NULL OR r.hidden = 0)"
      : "";

    const watchLogs =
      (await global.db
        .prepare(
          `
        SELECT 
          w.id,
          'Anime' AS type,
          w.anime_id AS media_id,
          w.anime_title AS title,
          w.episode_number AS number,
          1 AS season,
          w.current_time,
          w.duration,
          w.time_spent,
          w.is_completed,
          w.last_watched AS date,
          w.sub_dub AS subdub,
          COALESCE(w.hidden, 0) AS hidden,
          a.image_url,
          a.provider,
          NULL AS episodes_json,
          a.MalID AS mal_id,
          CASE WHEN a.id IS NOT NULL THEN 1 ELSE 0 END AS exists_in_catalog,
          mal.totalEpisodes AS total_count,
          mal.image AS mal_image
        FROM WatchHistory w
        LEFT JOIN Anime a ON a.id = w.anime_id
        LEFT JOIN MyAnimeList mal ON mal.id = a.MalID
        ${watchWhereClause}
        ORDER BY w.last_watched DESC
        LIMIT ?
      `,
        )
        .all(limit)) || [];

    const movieLogs =
      (await global.db
        .prepare(
          `
        SELECT 
          m.id,
          'Movies' AS type,
          m.movie_id AS media_id,
          m.title AS title,
          m.episode_number AS number,
          COALESCE(m.season, 1) AS season,
          m.current_time,
          m.duration,
          m.time_spent,
          m.is_completed,
          m.last_watched AS date,
          m.sub_dub AS subdub,
          COALESCE(m.hidden, 0) AS hidden,
          mov.image_url,
          mov.provider,
          mov.type AS mov_type,
          mov.episodes_json,
          NULL AS mal_id,
          CASE WHEN mov.id IS NOT NULL THEN 1 ELSE 0 END AS exists_in_catalog,
          NULL AS total_count,
          NULL AS mal_image
        FROM SeriesMovieWatchHistory m
        LEFT JOIN Movies mov ON mov.id = m.movie_id
        ${movieWhereClause}
        ORDER BY m.last_watched DESC
        LIMIT ?
      `,
        )
        .all(limit)) || [];

    const readLogs =
      (await global.db
        .prepare(
          `
        SELECT 
          r.id,
          'Manga' AS type,
          r.manga_id AS media_id,
          r.manga_title AS title,
          r.chapter_number AS number,
          1 AS season,
          r.current_page AS current_time,
          r.total_pages AS duration,
          r.time_spent,
          r.is_completed,
          r.last_read AS date,
          NULL AS subdub,
          COALESCE(r.hidden, 0) AS hidden,
          m.image_url,
          m.provider,
          NULL AS episodes_json,
          m.MalID AS mal_id,
          CASE WHEN m.id IS NOT NULL THEN 1 ELSE 0 END AS exists_in_catalog,
          mml.totalChapters AS total_count,
          mml.image AS mal_image
        FROM ReadHistory r
        LEFT JOIN Manga m ON m.id = r.manga_id
        LEFT JOIN MyMangaList mml ON mml.id = m.MalID
        ${readWhereClause}
        ORDER BY r.last_read DESC
        LIMIT ?
      `,
        )
        .all(limit)) || [];

    const combined = [...watchLogs, ...movieLogs, ...readLogs]
      .sort((a, b) => new Date(b.date) - new Date(a.date))
      .slice(0, limit);

    for (const log of combined) {
      const coverRes = await resolveHistoryCoverImage(
        log.media_id,
        log.title,
        log.type,
        log.mal_id,
        log.image_url,
        log.mal_image,
      );
      delete log.image_url;
      Object.assign(log, coverRes);

      if (log.type === "Movies") {
        let episodes = null;
        if (log.episodes_json) {
          try {
            episodes = JSON.parse(log.episodes_json);
          } catch (_) {}
        }

        const isSingleMovie = detectIsSingleMovie({
          mediaType: "Movies",
          type: log.mov_type || null,
          id: log.media_id,
          episodesJson: log.episodes_json || null,
          season: log.season,
          epNum: log.number,
        });
        log.is_single_movie = isSingleMovie;
        delete log.mov_type;

        if (isSingleMovie) {
          if (log.is_completed === 1) {
            log.has_next = false;
          } else {
            log.next_season = null;
            log.next_number = 1;
            log.has_next = true;
          }
        } else if (
          episodes &&
          typeof episodes === "object" &&
          !Array.isArray(episodes)
        ) {
          const currentSeason = log.season ? Number(log.season) : 1;
          const currentNum = Number(log.number) || 1;

          // Season count map: { "1": 22, "2": 22 }
          const seasons = Object.keys(episodes)
            .map(Number)
            .filter((n) => !isNaN(n))
            .sort((a, b) => a - b);
          const totalForCurrentSeason = Number(episodes[currentSeason]) || 0;

          if (log.is_completed === 1) {
            if (
              totalForCurrentSeason > 0 &&
              currentNum < totalForCurrentSeason
            ) {
              log.next_season = currentSeason;
              log.next_number = currentNum + 1;
              log.has_next = true;
            } else {
              const nextS = seasons.find((s) => s > currentSeason);
              if (nextS) {
                log.next_season = nextS;
                log.next_number = 1;
                log.has_next = true;
              } else {
                log.has_next = false;
              }
            }
          } else {
            log.next_season = currentSeason;
            log.next_number = currentNum;
            log.has_next = true;
          }
        }
      }
      delete log.episodes_json;
    }

    res.json(combined);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== Quick Add to Watching / Reading Prompt ====================

router.get("/api/library/prompt-watch-status", async (req, res) => {
  try {
    const { checkWatchPrompt } = require("../utils/watchPrompt");
    const result = await checkWatchPrompt({
      type: req.query?.type || "Anime",
      id: req.query?.id,
      malid: req.query?.malid,
      anilistId: req.query?.anilistId,
      mangabakaId: req.query?.mangabakaId,
    });
    res.json(result);
  } catch (err) {
    res.json({ shouldPrompt: false });
  }
});

router.post("/api/library/quick-add-watching", async (req, res) => {
  try {
    const { acceptWatchPrompt } = require("../utils/watchPrompt");
    const result = await acceptWatchPrompt(req.body || {});
    res.json(result);
  } catch (err) {
    const status = err.message === "id is required" ? 400 : 500;
    res.status(status).json({ error: err.message });
  }
});

router.post("/api/library/decline-watch-prompt", async (req, res) => {
  try {
    const { declineWatchPrompt } = require("../utils/watchPrompt");
    const result = await declineWatchPrompt(req.body || {});
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== Custom Library Folder Sources (Jellyfin-style) ====================

router.get("/api/library/folder-sources", async (req, res) => {
  try {
    const raw = await getKeyValue("Settings", "library_folder_sources");
    let sources = [];
    if (raw) {
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (Array.isArray(parsed)) sources = parsed;
    }
    res.json({ sources });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/api/library/folder-sources", async (req, res) => {
  try {
    const folderPath = String(req.body?.path || "").trim();
    const rawType = String(req.body?.mediaType || "Anime").trim();
    const mediaType =
      rawType === "Movies" ? "Movies" : rawType === "Manga" ? "Manga" : "Anime";
    const tag = String(req.body?.tag || "").trim();

    if (!folderPath) {
      return res.status(400).json({ error: "Folder path is required" });
    }
    if (!tag) {
      return res.status(400).json({ error: "Custom tag is required" });
    }
    if (!fs.existsSync(folderPath)) {
      return res
        .status(400)
        .json({ error: "Folder path does not exist on disk" });
    }

    const raw = await getKeyValue("Settings", "library_folder_sources");
    let sources = [];
    if (raw) {
      try {
        const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (Array.isArray(parsed)) sources = parsed;
      } catch (_) {}
    }

    const dup = sources.some(
      (s) =>
        path.resolve(s.path) === path.resolve(folderPath) &&
        s.mediaType === mediaType &&
        String(s.tag || "").toLowerCase() === tag.toLowerCase(),
    );
    if (dup) {
      return res
        .status(409)
        .json({ error: "This location and tag mapping already exists" });
    }

    const newSource = {
      id: `src_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      path: path.resolve(folderPath),
      mediaType,
      tag,
    };
    sources.push(newSource);
    await setKeyValue(
      "Settings",
      "library_folder_sources",
      JSON.stringify(sources),
    );

    // Ensure the tag exists in custom_tags_<mediaType> so it shows up in the UI tabs
    const tagsKey = `custom_tags_${mediaType}`;
    try {
      const rawTags = await getKeyValue("Settings", tagsKey);
      let tagList = [];
      if (rawTags) {
        const parsedTags =
          typeof rawTags === "string" ? JSON.parse(rawTags) : rawTags;
        if (Array.isArray(parsedTags)) tagList = parsedTags;
      }
      if (!tagList.some((t) => String(t).toLowerCase() === tag.toLowerCase())) {
        tagList.push(tag);
        await setKeyValue("Settings", tagsKey, JSON.stringify(tagList));
      }
    } catch (_) {}

    res.json({ ok: true, source: newSource, sources });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/api/library/folder-sources/:id", async (req, res) => {
  try {
    const targetId = String(req.params.id || "").trim();
    const raw = await getKeyValue("Settings", "library_folder_sources");
    let sources = [];
    if (raw) {
      try {
        const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (Array.isArray(parsed)) sources = parsed;
      } catch (_) {}
    }
    const next = sources.filter((s) => s.id !== targetId);
    await setKeyValue(
      "Settings",
      "library_folder_sources",
      JSON.stringify(next),
    );
    res.json({ ok: true, sources: next });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/api/library/rescan", async (req, res) => {
  const { type, folders, stream } = req.body || {};
  const { syncLibraryFoldersWithMapping } = require("../utils/mappingUpdater");

  if (stream) {
    res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("X-Accel-Buffering", "no");
    if (typeof res.flushHeaders === "function") res.flushHeaders();

    let lastSent = 0;
    try {
      const result = await syncLibraryFoldersWithMapping({
        mediaType: type === "Anime" || type === "Manga" ? type : undefined,
        folders: Array.isArray(folders) ? folders : undefined,
        forceRelink: true,
        onProgress: (prog) => {
          const now = Date.now();
          if (
            prog.current === 1 ||
            prog.current === prog.total ||
            now - lastSent >= 50
          ) {
            lastSent = now;
            try {
              res.write(JSON.stringify(prog) + "\n");
            } catch (_) {}
          }
        },
      });
      res.write(JSON.stringify({ done: true, ...result }) + "\n");
      res.end();
    } catch (err) {
      try {
        res.write(
          JSON.stringify({ done: true, ok: false, error: err.message }) + "\n",
        );
      } catch (_) {}
      res.end();
    }
    return;
  }

  try {
    const result = await syncLibraryFoldersWithMapping({
      mediaType: type === "Anime" || type === "Manga" ? type : undefined,
      folders: Array.isArray(folders) ? folders : undefined,
      forceRelink: true,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post("/api/library/unlink-all", async (req, res) => {
  try {
    const { type } = req.body || {};
    const { unlinkAllLocalMappings } = require("../utils/mappingUpdater");
    const result = await unlinkAllLocalMappings(
      type === "Anime" || type === "Manga" ? type : null,
    );
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.get("/api/library/unmapped", async (req, res) => {
  try {
    const type = normalizeLibraryType(req.query.type || "Anime");
    if (type !== "Anime" && type !== "Manga") {
      return res.json({ items: [] });
    }
    const items =
      (await queryAll(
        `SELECT id, folder_name, title, provider FROM ${type}
         WHERE (MalID IS NULL OR MalID = '')
           AND (AnilistID IS NULL OR AnilistID = '')
           AND (MangaBakaID IS NULL OR MangaBakaID = '')
         ORDER BY COALESCE(folder_name, title) ASC`,
      )) || [];
    res.json({ items });
  } catch (err) {
    res.status(500).json({ error: err.message, items: [] });
  }
});

router.get("/api/library/unmapped-search", async (req, res) => {
  try {
    const type = normalizeLibraryType(req.query.type || "Anime");
    const query = String(req.query.query || "").trim();
    if (!query) return res.json({ results: [] });
    const { searchLocalMetadata } = require("../utils/mappingResolver");
    const results = await searchLocalMetadata({
      query,
      mediaType: type === "Manga" ? "manga" : "anime",
      tracker: "mal",
      limit: 15,
    });
    res.json({ results: results || [] });
  } catch (err) {
    res.status(500).json({ error: err.message, results: [] });
  }
});

router.post("/api/library/map-item", async (req, res) => {
  try {
    const { type, id, malid, anilistId, mangabakaId, title } = req.body || {};
    const normType = normalizeLibraryType(type || "Anime");
    if (!id || (normType !== "Anime" && normType !== "Manga")) {
      return res.status(400).json({ ok: false, error: "Invalid parameters" });
    }
    await run(
      `UPDATE ${normType}
       SET MalID = COALESCE(?, MalID),
           AnilistID = COALESCE(?, AnilistID),
           MangaBakaID = COALESCE(?, MangaBakaID),
           title = COALESCE(?, title)
       WHERE id = ?`,
      [
        malid ? String(malid) : null,
        anilistId ? String(anilistId) : null,
        mangabakaId ? String(mangabakaId) : null,
        title || null,
        id,
      ],
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ─── Scan library for missing episodes and optionally queue them ───
router.post("/api/library/scan-missing", async (req, res) => {
  const { type: rawType, queue: shouldQueue, id: singleId } = req.body || {};
  const type = normalizeLibraryType(rawType || "Anime");

  if (type !== "Anime") {
    return res.status(400).json({
      error: "Missing-episode scanning is currently supported for Anime only.",
    });
  }

  // Stream progress back as NDJSON so the frontend can show a progress bar
  res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("X-Accel-Buffering", "no");
  if (typeof res.flushHeaders === "function") res.flushHeaders();

  try {
    const config = await settingfetch();
    const dlDir =
      config?.CustomDownloadLocationAnime ||
      (await getBaseDownloadDir("Anime"));
    const { paths: libPaths } = getEffectiveLibraryPaths("Anime", config);
    const checkPaths = [...new Set([...libPaths, dlDir].filter(Boolean))];

    // If a single id was given, scan just that entry; otherwise scan all
    let libraryEntries;
    if (singleId) {
      const row = await queryOne(
        "SELECT id, title, provider, MalID, folder_name FROM Anime WHERE id = ?",
        [singleId],
      );
      libraryEntries = row ? [row] : [];
    } else {
      libraryEntries = await queryAll(
        `SELECT id, title, provider, MalID, folder_name FROM Anime
         WHERE (folder_name IS NOT NULL AND folder_name != '')
            OR LOWER(COALESCE(CustomTag, '')) LIKE '%downloads%'`,
      );
    }

    if (!libraryEntries || libraryEntries.length === 0) {
      res.write(
        JSON.stringify({
          done: true,
          scanned: 0,
          totalMissing: 0,
          results: [],
        }) + "\n",
      );
      return res.end();
    }

    const allResults = [];
    let totalMissing = 0;
    let scannedCount = 0;

    for (let i = 0; i < libraryEntries.length; i++) {
      const entry = libraryEntries[i];

      // Report progress
      try {
        res.write(
          JSON.stringify({
            progress: true,
            current: i + 1,
            total: libraryEntries.length,
            title: entry.title || entry.id,
          }) + "\n",
        );
      } catch (_) {}

      // Skip entries with no provider — we can't fetch episodes without one
      if (!entry.provider) continue;

      try {
        const providerObj = await providerFetch("Anime", entry.provider);
        if (!providerObj?.provider) continue;

        // Find what's already downloaded before hitting the provider
        const mapping = await FindMapping(
          "Anime",
          entry.id,
          entry.MalID ? String(entry.MalID) : null,
          checkPaths,
        );
        const downloaded = Array.isArray(mapping?.DownloadedEpisodes)
          ? mapping.DownloadedEpisodes
          : [];
        if (downloaded.length === 0) continue;
        scannedCount++;

        // Fetch all available episodes from the provider
        const allEpisodes = await fetchAllEpisodes(providerObj, entry.id);
        if (!allEpisodes || allEpisodes.length === 0) continue;

        // Convert downloaded list to comparable numbers/strings
        const downloadedSet = new Set(
          downloaded.map((ep) => {
            if (typeof ep === "string" && ep.startsWith("s")) return ep;
            return Number(ep);
          }),
        );

        // Find episodes that exist on the provider but aren't downloaded
        const missing = allEpisodes.filter((ep) => {
          const num = Number(ep.number);
          if (isNaN(num)) return false;
          // Check both plain number and season-prefixed format
          if (downloadedSet.has(num)) return false;
          if (ep.season !== undefined && ep.season !== null) {
            if (downloadedSet.has(`s${Number(ep.season)}_e${num}`))
              return false;
          }
          return true;
        });

        if (missing.length > 0) {
          totalMissing += missing.length;
          allResults.push({
            id: entry.id,
            title: entry.title,
            provider: entry.provider,
            malid: entry.MalID || null,
            totalAvailable: allEpisodes.length,
            totalDownloaded: downloaded.length,
            missingCount: missing.length,
            missingEpisodes: missing.map((ep) => ({
              id: ep.id,
              number: ep.number,
              season: ep.season ?? null,
              title: ep.title ?? null,
            })),
          });
        }
      } catch (err) {
        logger.warn(
          `[scan-missing] Failed to scan "${entry.title || entry.id}": ${err.message}`,
        );
      }
    }

    // If requested, queue all missing episodes for download
    let queued = 0;
    if (shouldQueue && allResults.length > 0) {
      for (const result of allResults) {
        try {
          const episodes = result.missingEpisodes.map((ep) => ({
            id: ep.id,
            number: ep.number,
            season: ep.season,
          }));

          await downloadAnimeMulti(
            result.provider,
            result.id,
            episodes,
            result.title,
            "sub",
            result.malid ? parseInt(result.malid) : null,
          );
          queued += episodes.length;
        } catch (err) {
          logger.warn(
            `[scan-missing] Failed to queue "${result.title}": ${err.message}`,
          );
        }
      }
    }

    res.write(
      JSON.stringify({
        done: true,
        scanned: scannedCount,
        totalMissing,
        queued: shouldQueue ? queued : 0,
        results: allResults,
      }) + "\n",
    );
    res.end();
  } catch (err) {
    logger.error(`[scan-missing] ${err.message}`);
    try {
      res.write(JSON.stringify({ done: true, error: err.message }) + "\n");
    } catch (_) {}
    res.end();
  }
});

module.exports = router;
