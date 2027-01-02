const express = require("express");
const fs = require("fs");
const path = require("path");
const axios = require("axios");
const JSZip = require("jszip");
const { logger } = require("../utils/AppLogger");
const {
  settingfetch,
  providerFetch,
  reconcileActiveProvider,
} = require("../utils/settings");
const {
  latestMangas,
  MangaSearch,
  MangaInfo,
  latestAnime,
  animeinfo,
  animesearch,
  latestMovies,
  movieSearch,
  movieInfo,
  fetchMovieSources,
  fetchEpisode,
  fetchEpisodeSources,
  MangaChapterFetch,
  fetchChapters,
  getProviderOrThrow,
  processServer,
} = require("../utils/AnimeManga");
const {
  getAllMetadata,
  getSourceById,
  FindMapping,
} = require("../utils/Metadata");
const {
  getKeyValue,
  setKeyValue,
  queryOne,
  queryAll,
  run,
  mappingQueryAll,
  lookupLocalMediaMeta,
} = require("../utils/db");
const ImageCacheManager = require("../utils/ImageCacheManager");
const { getHeaders } = require("../utils/proxyHeaders");
const { tmdbList, tmdbInfo, isTmdbId } = require("../utils/tmdb");
const { setEpisodeChoice, getEpisodeChoice } = require("../utils/dubLanguage");
const {
  addSubtitleRenditions,
  subtitlePlaylist,
  toWebVtt,
} = require("../utils/ios/hlsSubtitles");
const {
  resolveMalIdFromMapping,
  getLinkedProvidersForMalId,
  getBestProviderForMalId,
  getBestProvidersForMalIds,
  getBestProvidersForUids,
} = require("../utils/mappingResolver");
const {
  sanitizeFolderName,
  getUserDataPath,
  getEpisodeNumberFromFilename,
  getChapterNumberFromFilename,
  isVideoFile,
  isMangaFile,
  hasLocalMediaFiles,
  parseSeasonFolderNumber,
  SEASON_FOLDER_RE,
  rankMovieCandidates,
  detectIsSingleMovie,
} = require("../utils/constants");
const {
  extractItemYear,
  filterMovieResults,
  sortMovieResults,
} = require("../utils/movieFilter");
const {
  getDownloadsFolder,
  getEffectiveDownloadLocation,
  getEffectiveLibraryPaths,
} = require("../utils/DirectoryMaker");
const { getMediaEnrichment } = require("../utils/mediaEnrichment");

const router = express.Router();

function isMovieProvider(prov) {
  if (!prov) return false;
  const pStr = String(prov).toLowerCase().trim();
  const clean = pStr.split("/").pop().replace(/^@/, "");
  if (
    clean === "movies" ||
    clean === "movie" ||
    clean === "bingr" ||
    clean === "cinejoy" ||
    clean === "hdhub4u" ||
    clean === "dramacool" ||
    clean === "kaidrama"
  ) {
    return true;
  }
  if (global.Movies_providers) {
    if (
      global.Movies_providers[pStr] ||
      global.Movies_providers[clean] ||
      global.Movies_providers[`@${clean}`]
    ) {
      return true;
    }
    for (const [k, p] of Object.entries(global.Movies_providers)) {
      const kClean = k.toLowerCase().split("/").pop().replace(/^@/, "");
      const pName = (p?.name || "").toLowerCase().replace(/^@/, "");
      if (kClean === clean || pName === clean || k.toLowerCase() === pStr) {
        return true;
      }
    }
  }
  return false;
}

function generateNormalizedTitleCandidates(rawTitle) {
  if (!rawTitle || typeof rawTitle !== "string") return [];
  const candidates = new Set();
  const trimmed = rawTitle.trim();
  if (!trimmed) return [];

  candidates.add(trimmed);

  const noDots = trimmed.replace(/[\.…]+\s*$/, "").trim();
  if (noDots && noDots !== trimmed) candidates.add(noDots);

  const noParen = trimmed
    .replace(/\s*\((?:tv|ona|ova|movie|special|dub|sub|\d{4})\)\s*$/i, "")
    .trim();
  if (noParen && noParen !== trimmed) candidates.add(noParen);

  let stripped = trimmed.replace(/[\.…]+\s*$/, "");
  const patterns = [
    /\s+(?:part|cour)\s+\d+.*$/i,
    /\s*-\s*(?:part|cour)\s+\d+.*$/i,
    /\s+(?:season|\b\d+(?:st|nd|rd|th)\s+season)\s*.*$/i,
    /\s*-\s*(?:season|\b\d+(?:st|nd|rd|th)\s+season)\s*.*$/i,
    /\s*\((?:season|\b\d+(?:st|nd|rd|th)\s+season)\s*.*\)$/i,
    /\s*-\s*[^:]+$/i,
  ];

  for (const pat of patterns) {
    const next = stripped.replace(pat, "").trim();
    if (next && next.length >= 2 && next !== stripped) {
      candidates.add(next);
      stripped = next;
    }
  }

  if (trimmed.includes(":")) {
    const beforeColon = trimmed.split(":")[0].trim();
    if (beforeColon && beforeColon.length >= 3) {
      candidates.add(beforeColon);
    }
  }

  return Array.from(candidates);
}

function cleanBaseTitle(title) {
  if (!title || typeof title !== "string") return "";
  return title
    .replace(/[\.…]+\s*$/, "")
    .replace(/\s+(?:season|\b\d+(?:st|nd|rd|th)\s+season|part|cour)\s*.*$/i, "")
    .replace(
      /\s*-\s*(?:season|\b\d+(?:st|nd|rd|th)\s+season|part|cour)\s*.*$/i,
      "",
    )
    .replace(
      /\s*\((?:season|\b\d+(?:st|nd|rd|th)\s+season|tv|part|cour)\s*.*\)$/i,
      "",
    )
    .trim();
}

async function enrichResultsWithMappingImages(results, AnimeManga) {
  if (!results || !Array.isArray(results) || results.length === 0) {
    return results;
  }

  if (AnimeManga === "Movies") {
    return results;
  }

  const isAnime = AnimeManga === "Anime";

  for (const item of results) {
    if (!item) continue;

    item.scraper_image = item.image || null;

    let malid =
      item.MalID || item.malid ? Number(item.MalID || item.malid) : null;

    if (!malid && item.id && global.db) {
      try {
        const table = isAnime ? "Anime" : "Manga";
        const row = await global.db
          .prepare(`SELECT MalID FROM ${table} WHERE id = ?`)
          .get(String(item.id));
        if (row && row.MalID) {
          malid = parseInt(row.MalID);
        }
      } catch (_) {}
    }

    if (!malid && item.id && global.mappingDb) {
      try {
        const resolved = await resolveMalIdFromMapping({
          id: item.id,
          mediaType: isAnime ? "Anime" : "Manga",
        });
        if (resolved) malid = resolved;
      } catch (_) {}
    }

    if (!malid && item.title) {
      const candidates = generateNormalizedTitleCandidates(item.title);
      for (const cand of candidates) {
        const cleanTitle = cand.trim().toLowerCase();
        if (!malid && global.db) {
          try {
            const table = isAnime ? "Anime" : "Manga";
            const row = await global.db
              .prepare(
                `SELECT MalID FROM ${table} WHERE LOWER(TRIM(title)) = ? LIMIT 1`,
              )
              .get(cleanTitle);
            if (row && row.MalID) {
              malid = parseInt(row.MalID);
            }
          } catch (_) {}
        }
        if (!malid && global.db) {
          try {
            const listTable = isAnime ? "MyAnimeList" : "MyMangaList";
            const row = await global.db
              .prepare(
                `SELECT id FROM ${listTable} WHERE LOWER(TRIM(title)) = ? LIMIT 1`,
              )
              .get(cleanTitle);
            if (row && row.id) {
              malid = parseInt(row.id);
            }
          } catch (_) {}
        }
        if (!malid && global.mappingDb) {
          try {
            const malTable = isAnime ? "anime" : "manga";
            const row = await global.mappingDb
              .prepare(
                `SELECT malid, image_url FROM ${malTable} WHERE LOWER(TRIM(title)) = ? LIMIT 1`,
              )
              .get(cleanTitle);
            if (row && row.malid) {
              malid = parseInt(row.malid);
            }
          } catch (_) {}
        }
        if (malid) break;
      }

      if (!malid && global.mappingDb) {
        try {
          const malTable = isAnime ? "anime" : "manga";
          const baseClean = cleanBaseTitle(item.title);
          if (baseClean && baseClean.length >= 4) {
            let orderSql = "ORDER BY LENGTH(title) ASC";
            if (/\b(?:season\s*2|2nd\s*season)\b/i.test(item.title)) {
              orderSql =
                "ORDER BY CASE WHEN title LIKE '%2%' OR title LIKE '%Season 2%' THEN 0 ELSE 1 END, LENGTH(title) ASC";
            }
            const row = await global.mappingDb
              .prepare(
                `SELECT malid, image_url FROM ${malTable} WHERE title LIKE ? ${orderSql} LIMIT 1`,
              )
              .get(`${baseClean}%`);
            if (row && row.malid) {
              malid = parseInt(row.malid);
            }
          }
        } catch (_) {}
      }
    }

    if (malid) {
      item.malid = malid;
      let remoteImg = null;
      if (global.mappingDb) {
        try {
          const imgRow = await global.mappingDb
            .prepare(
              isAnime
                ? "SELECT image_url, genres FROM anime WHERE malid = ? LIMIT 1"
                : "SELECT image_url, genres FROM manga WHERE malid = ? LIMIT 1",
            )
            .get(malid);
          if (imgRow && imgRow.image_url) {
            remoteImg = imgRow.image_url;
          }
          if (imgRow && imgRow.genres && !item.genres) {
            item.genres = imgRow.genres;
          }
        } catch (_) {}
      }
      if (!remoteImg && global.db) {
        try {
          const listTable = isAnime ? "MyAnimeList" : "MyMangaList";
          const malRow = await global.db
            .prepare(`SELECT image FROM ${listTable} WHERE id = ? LIMIT 1`)
            .get(String(malid));
          if (malRow && malRow.image) {
            remoteImg = malRow.image;
          }
        } catch (_) {}
      }
      if (remoteImg) {
        item.mal_image = remoteImg;
        item.image_url = remoteImg;
        item.image = remoteImg;
        if (item.id && global.db) {
          try {
            const table = isAnime ? "Anime" : "Manga";
            await global.db
              .prepare(`UPDATE ${table} SET image_url = ? WHERE id = ?`)
              .run(remoteImg, item.id);
          } catch (_) {}
        }
      }
    }

    if (!item.mal_image && global.mappingDb && (item.id || item.title)) {
      try {
        const uRow = await global.mappingDb
          .prepare(
            "SELECT image_url FROM unmapped_items WHERE (id = ? OR name = ?) AND image_url IS NOT NULL AND image_url != '' LIMIT 1",
          )
          .get(String(item.id || ""), String(item.title || ""));
        if (uRow && uRow.image_url) {
          item.image = uRow.image_url;
          item.image_url = uRow.image_url;
        }
      } catch (_) {}
    }

    if (!item.image && !item.scraper_image) {
      item.image = "/images/image-404.png";
    }
  }

  return results;
}

async function enrichResultsWithWatchProgress(results, AnimeManga) {
  if (!results || !Array.isArray(results) || results.length === 0) {
    return results;
  }

  const isVideo = AnimeManga === "Anime" || AnimeManga === "Movies";
  const isAnime = AnimeManga === "Anime";
  const isMovies = AnimeManga === "Movies";
  const listTable = AnimeManga === "Manga" ? "MyMangaList" : "MyAnimeList";
  const histTable = isMovies
    ? "SeriesMovieWatchHistory"
    : isAnime
      ? "WatchHistory"
      : "ReadHistory";
  const mediaTable = isMovies
    ? "Movies"
    : AnimeManga === "Manga"
      ? "Manga"
      : "Anime";
  const idCol = isMovies ? "movie_id" : isAnime ? "anime_id" : "manga_id";
  const titleCol = isMovies ? "title" : isAnime ? "anime_title" : "manga_title";
  const epCol = isVideo ? "episode_number" : "chapter_number";

  try {
    const itemIds = new Set();
    const itemTitles = new Set();
    const malIdSet = new Set();
    const mediaMetaMap = new Map();

    for (const item of results) {
      if (!item) continue;
      if (item.id) itemIds.add(String(item.id));
      if (!isMovies && (item.malid || item.MalID)) {
        malIdSet.add(String(item.malid || item.MalID));
      }
      if (isMovies) {
        delete item.MalID;
        item.malid = null;
      }
      if (item.title) {
        itemTitles.add(String(item.title).toLowerCase().trim());
      }
    }

    // 1. Resolve any additional MalIDs and metadata from Anime/Manga/Movies table
    if (global.db && (itemIds.size > 0 || itemTitles.size > 0)) {
      try {
        const idArr = Array.from(itemIds);
        const titleArr = Array.from(itemTitles);
        const idPlaceholders = idArr.map(() => "?").join(",");
        const titlePlaceholders = titleArr.map(() => "?").join(",");

        let whereClause = "";
        let params = [];
        if (idArr.length > 0 && titleArr.length > 0) {
          whereClause = `id IN (${idPlaceholders}) OR LOWER(title) IN (${titlePlaceholders})`;
          params = [...idArr, ...titleArr];
        } else if (idArr.length > 0) {
          whereClause = `id IN (${idPlaceholders})`;
          params = idArr;
        } else if (titleArr.length > 0) {
          whereClause = `LOWER(title) IN (${titlePlaceholders})`;
          params = titleArr;
        }

        if (whereClause) {
          const selectCols =
            AnimeManga === "Manga"
              ? "id, title, MalID, genres, released as aired, status, type, provider, CustomTag"
              : isMovies
                ? "id, title, genres, aired, status, type, provider, CustomTag"
                : "id, title, MalID, genres, aired, status, type, provider, CustomTag";
          const mediaRows = await global.db
            .prepare(
              `SELECT ${selectCols} FROM ${mediaTable} WHERE ${whereClause}`,
            )
            .all(...params);
          mediaRows?.forEach((r) => {
            if (!isMovies && r.MalID) malIdSet.add(String(r.MalID));
            if (r.id) mediaMetaMap.set(String(r.id), r);
            if (r.title) {
              mediaMetaMap.set(
                "title:" + String(r.title).toLowerCase().trim(),
                r,
              );
            }
          });
        }
      } catch (_) {}
    }

    // 2. Batch query MyAnimeList / MyMangaList (never for Movies)
    const malMap = new Map();
    if (!isMovies && global.db && global.MalLoggedIn) {
      try {
        const malIdArr = Array.from(malIdSet);
        const titleArr = Array.from(itemTitles);
        const malPlaceholders = malIdArr.map(() => "?").join(",");
        const titlePlaceholders = titleArr.map(() => "?").join(",");

        let malWhere = "";
        let malParams = [];
        if (malIdArr.length > 0 && titleArr.length > 0) {
          malWhere = `id IN (${malPlaceholders}) OR LOWER(title) IN (${titlePlaceholders})`;
          malParams = [...malIdArr, ...titleArr];
        } else if (malIdArr.length > 0) {
          malWhere = `id IN (${malPlaceholders})`;
          malParams = malIdArr;
        } else if (titleArr.length > 0) {
          malWhere = `LOWER(title) IN (${titlePlaceholders})`;
          malParams = titleArr;
        }

        if (malWhere) {
          const selectCols = isAnime
            ? "id, title, totalEpisodes, watched, status"
            : "id, title, totalChapters AS totalEpisodes, read AS watched, status";
          const malRows = await global.db
            .prepare(`SELECT ${selectCols} FROM ${listTable} WHERE ${malWhere}`)
            .all(...malParams);

          malRows?.forEach((r) => {
            if (r.id) {
              malMap.set(String(r.id), r);
              malIdSet.add(String(r.id));
            }
            if (r.title) {
              malMap.set("title:" + String(r.title).toLowerCase().trim(), r);
            }
          });
        }
      } catch (_) {}
    }

    // Also look up sibling IDs in Anime/Manga table for all resolved MalIDs so WatchHistory matches
    if (!isMovies && global.db && malIdSet.size > 0) {
      try {
        const malIdArr = Array.from(malIdSet);
        const placeholders = malIdArr.map(() => "?").join(",");
        const siblingRows = await global.db
          .prepare(
            `SELECT id FROM ${mediaTable} WHERE MalID IN (${placeholders})`,
          )
          .all(...malIdArr);
        siblingRows?.forEach((r) => {
          if (r.id) itemIds.add(String(r.id));
        });
      } catch (_) {}
    }

    // 3. Batch query WatchHistory / ReadHistory
    const histMap = new Map();
    if (global.db && (itemIds.size > 0 || itemTitles.size > 0)) {
      try {
        const idArr = Array.from(itemIds);
        const titleArr = Array.from(itemTitles);
        const idPlaceholders = idArr.map(() => "?").join(",");
        const titlePlaceholders = titleArr.map(() => "?").join(",");

        let histWhere = "";
        let histParams = [];
        if (idArr.length > 0 && titleArr.length > 0) {
          histWhere = `${idCol} IN (${idPlaceholders}) OR LOWER(${titleCol}) IN (${titlePlaceholders})`;
          histParams = [...idArr, ...titleArr];
        } else if (idArr.length > 0) {
          histWhere = `${idCol} IN (${idPlaceholders})`;
          histParams = idArr;
        } else if (titleArr.length > 0) {
          histWhere = `LOWER(${titleCol}) IN (${titlePlaceholders})`;
          histParams = titleArr;
        }

        if (histWhere) {
          const histQuery = `
            SELECT ${idCol} AS id, ${titleCol} AS title,
                   COUNT(DISTINCT CASE WHEN is_completed = 1 THEN ${epCol} END) AS completed_count,
                   COUNT(DISTINCT ${epCol}) AS watched_count,
                   MAX(${epCol}) AS max_ep,
                   MAX(is_completed) AS any_completed
            FROM ${histTable}
            WHERE ${histWhere}
            GROUP BY ${idCol}, LOWER(${titleCol})
          `;
          const histRows = await global.db
            .prepare(histQuery)
            .all(...histParams);
          histRows?.forEach((r) => {
            if (r.id) histMap.set(String(r.id), r);
            if (r.title) {
              histMap.set("title:" + String(r.title).toLowerCase().trim(), r);
            }
          });
        }
      } catch (_) {}
    }

    // 4. Batch query upcoming episodes if Anime
    const upcomingMap = new Map();
    if (isAnime && global.mappingDb && malIdSet.size > 0) {
      try {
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

        const malIdArr = Array.from(malIdSet);
        const placeholders = malIdArr.map(() => "?").join(",");
        const animeMapRows = await global.mappingDb
          .prepare(
            `SELECT malid, livechart_id FROM anime WHERE malid IN (${placeholders}) AND livechart_id IS NOT NULL`,
          )
          .all(...malIdArr);

        if (animeMapRows && animeMapRows.length > 0) {
          const lcToMal = new Map();
          const lcIds = [];
          for (const row of animeMapRows) {
            lcToMal.set(row.livechart_id, Number(row.malid));
            lcIds.push(row.livechart_id);
          }

          const lcPlaceholders = lcIds.map(() => "?").join(",");
          const epRows = await global.mappingDb
            .prepare(
              `SELECT livechart_id, episode, date FROM next_episodes WHERE livechart_id IN (${lcPlaceholders}) AND CAST(date AS REAL) >= ? ORDER BY CAST(date AS REAL) ASC`,
            )
            .all(...lcIds, localYesterdayStart);

          for (const ep of epRows || []) {
            const malId = lcToMal.get(ep.livechart_id);
            if (malId && !upcomingMap.has(malId)) {
              upcomingMap.set(malId, ep);
            }
          }
        }
      } catch (_) {}
    }

    // 5. Enrich results
    const now = Math.floor(Date.now() / 1000);
    for (const item of results) {
      if (!item) continue;

      const cleanTitle = item.title
        ? String(item.title).toLowerCase().trim()
        : "";
      const itemMalId =
        item.malid || item.MalID ? String(item.malid || item.MalID) : null;

      let malRec = null;
      if (itemMalId && malMap.has(itemMalId)) {
        malRec = malMap.get(itemMalId);
      }

      let mediaMeta = null;
      if (item.id && mediaMetaMap.has(String(item.id))) {
        mediaMeta = mediaMetaMap.get(String(item.id));
      }

      if (mediaMeta) {
        if (!item.genres && mediaMeta.genres) item.genres = mediaMeta.genres;
        if (!item.aired && mediaMeta.aired) item.aired = mediaMeta.aired;
        if (!item.status && mediaMeta.status) item.status = mediaMeta.status;
        if (!item.type && mediaMeta.type) item.type = mediaMeta.type;
        if (!item.provider && mediaMeta.provider) {
          item.provider = mediaMeta.provider;
        }
        if (!item.CustomTag && mediaMeta.CustomTag) {
          item.CustomTag = mediaMeta.CustomTag;
        }
        if (!item.malid && mediaMeta.MalID) {
          item.malid = Number(mediaMeta.MalID);
          item.MalID = item.malid;
        }
      }

      let histRec = null;
      if (item.id && histMap.has(String(item.id))) {
        histRec = histMap.get(String(item.id));
      }

      let watched = 0;
      let totalEpisodes = item.totalEpisodes || item.totalChapters || 0;
      let isCompleted = false;
      let malStatus = "";

      if (malRec) {
        const malWatched = Number(malRec.watched || 0);
        const malTotal = Number(malRec.totalEpisodes || 0);
        malStatus = malRec.status || "";
        if (malWatched > 0) watched = Math.max(watched, malWatched);
        if (malTotal > 0) totalEpisodes = Math.max(totalEpisodes, malTotal);
        if (
          malStatus === "completed" ||
          (malTotal > 0 && malWatched >= malTotal)
        ) {
          isCompleted = true;
        }
      }

      if (histRec) {
        const histWatched = Number(
          histRec.max_ep || histRec.watched_count || 0,
        );
        const completedCount = Number(histRec.completed_count || 0);
        if (histWatched > 0) watched = Math.max(watched, histWatched);
        if (totalEpisodes > 0 && completedCount >= totalEpisodes) {
          isCompleted = true;
        }
      }

      if (totalEpisodes > 0 && watched >= totalEpisodes) {
        isCompleted = true;
      }

      if (watched > 0 || isCompleted || malStatus) {
        item.watched = watched;
        item.totalEpisodes = totalEpisodes || 0;
        item.isCompleted = isCompleted;
        item.malStatus = malStatus;
      }

      const resolvedMalId =
        item.malid || item.MalID ? Number(item.malid || item.MalID) : null;
      // Without a MAL list entry the card has no episode total; the mapping DB knows it.
      if (
        isAnime &&
        resolvedMalId &&
        !(Number(item.totalEpisodes) > 0) &&
        global.mappingDb
      ) {
        try {
          const row = await global.mappingDb
            .prepare("SELECT episodes FROM anime WHERE malid = ? LIMIT 1")
            .get(resolvedMalId);
          if (Number(row?.episodes) > 0)
            item.totalEpisodes = Number(row.episodes);
        } catch (_) {}
      }
      if (isAnime && resolvedMalId && upcomingMap.has(resolvedMalId)) {
        const nextEp = upcomingMap.get(resolvedMalId);
        if (nextEp) {
          if (nextEp.date < now) {
            item.nextEpisodeIn = `Ep ${nextEp.episode}: Aired`;
          } else {
            const diff = nextEp.date - now;
            const minutes = Math.ceil(diff / 60);
            const hours = Math.ceil(diff / 3600);
            const days = Math.ceil(diff / (24 * 3600));

            if (days > 0) {
              item.nextEpisodeIn = `Ep ${nextEp.episode}: ${days} day${days > 1 ? "s" : ""}`;
            } else if (hours > 0) {
              item.nextEpisodeIn = `Ep ${nextEp.episode}: ${hours} hr${hours > 1 ? "s" : ""}`;
            } else if (minutes > 0) {
              item.nextEpisodeIn = `Ep ${nextEp.episode}: ${minutes} min${minutes > 1 ? "s" : ""}`;
            } else {
              item.nextEpisodeIn = `Ep ${nextEp.episode}: soon`;
            }
          }
        }
      }
    }
  } catch (err) {
    logger.error(`Error in enrichResultsWithWatchProgress: ${err.message}`);
  }

  return results;
}

async function enrichResultsWithDownloads(results, AnimeManga) {
  if (!results || !Array.isArray(results) || results.length === 0) {
    return results;
  }
  const isAnime = AnimeManga === "Anime";
  const isMovies = AnimeManga === "Movies";
  const mediaTable = isAnime ? "Anime" : isMovies ? "Movies" : "Manga";

  try {
    const config = await settingfetch();
    const { paths: libPaths } = getEffectiveLibraryPaths(AnimeManga, config);
    const dlLocation = getEffectiveDownloadLocation(AnimeManga, config);

    const candidateDirs = [];
    const addDir = (d) => {
      if (d && fs.existsSync(d)) {
        const resolved = path.resolve(d);
        if (!candidateDirs.includes(resolved)) {
          candidateDirs.push(resolved);
        }
      }
    };
    const baseRoots = [...libPaths];
    if (dlLocation && !baseRoots.includes(dlLocation)) {
      baseRoots.push(dlLocation);
    }
    const downloadsRoot = await getDownloadsFolder();
    if (downloadsRoot && !baseRoots.includes(downloadsRoot)) {
      baseRoots.push(downloadsRoot);
    }
    try {
      const extraSources =
        await require("../utils/Metadata").getLibraryFolderSources(AnimeManga);
      for (const src of extraSources || []) {
        if (src?.path && !baseRoots.includes(src.path)) {
          baseRoots.push(src.path);
        }
      }
    } catch (_) {}
    for (const baseDir of baseRoots) {
      if (isMovies) {
        addDir(path.join(baseDir, "MoviesSeries"));
        addDir(path.join(baseDir, "Movies"));
      } else {
        addDir(path.join(baseDir, AnimeManga));
      }
      addDir(baseDir);
    }

    if (candidateDirs.length === 0) return results;

    const diskFolders = new Set();
    const diskFolderPaths = new Map();
    for (const cDir of candidateDirs) {
      try {
        const dirs = await fs.promises.readdir(cDir, { withFileTypes: true });
        for (const d of dirs) {
          if (d.isDirectory()) {
            const lower = d.name.toLowerCase();
            diskFolders.add(lower);
            const fullPath = path.join(cDir, d.name);
            if (!diskFolderPaths.has(lower)) {
              diskFolderPaths.set(lower, [fullPath]);
            } else {
              diskFolderPaths.get(lower).push(fullPath);
            }
          }
        }
      } catch (_) {}
    }

    if (diskFolders.size === 0) return results;

    const itemIds = new Set();
    const itemTitles = new Set();
    const malIdSet = new Set();
    const anilistIdSet = new Set();
    const mangabakaIdSet = new Set();

    for (const item of results) {
      if (!item) continue;
      if (item.id) itemIds.add(String(item.id));
      if (item.malid || item.MalID) {
        malIdSet.add(String(item.malid || item.MalID));
      }
      if (item.anilistId || item.anilist_id || item.AnilistID) {
        anilistIdSet.add(
          String(item.anilistId || item.anilist_id || item.AnilistID),
        );
      }
      if (item.mangabakaId || item.mangabaka_id || item.MangaBakaID) {
        mangabakaIdSet.add(
          String(item.mangabakaId || item.mangabaka_id || item.MangaBakaID),
        );
      }
      if (item.title) {
        itemTitles.add(String(item.title).toLowerCase().trim());
      }
    }

    const dbRows = new Map();
    if (
      global.db &&
      (itemIds.size > 0 ||
        itemTitles.size > 0 ||
        malIdSet.size > 0 ||
        anilistIdSet.size > 0 ||
        mangabakaIdSet.size > 0)
    ) {
      try {
        const idArr = Array.from(itemIds);
        const titleArr = Array.from(itemTitles);
        const malArr = Array.from(malIdSet);
        const aniArr = Array.from(anilistIdSet);
        const mbArr = Array.from(mangabakaIdSet);

        const conditions = [];
        const params = [];
        if (idArr.length > 0) {
          conditions.push(`id IN (${idArr.map(() => "?").join(",")})`);
          params.push(...idArr);
        }
        if (titleArr.length > 0) {
          conditions.push(
            `LOWER(title) IN (${titleArr.map(() => "?").join(",")})`,
          );
          params.push(...titleArr);
        }
        if (!isMovies && malArr.length > 0) {
          conditions.push(`MalID IN (${malArr.map(() => "?").join(",")})`);
          params.push(...malArr);
        }
        if (!isMovies && aniArr.length > 0) {
          conditions.push(`AnilistID IN (${aniArr.map(() => "?").join(",")})`);
          params.push(...aniArr);
        }
        if (!isMovies && mbArr.length > 0) {
          conditions.push(`MangaBakaID IN (${mbArr.map(() => "?").join(",")})`);
          params.push(...mbArr);
        }

        if (conditions.length > 0) {
          const selectCols = isMovies
            ? "id, title, folder_name"
            : "id, title, MalID, AnilistID, MangaBakaID, folder_name";
          const rows = await global.db
            .prepare(
              `SELECT ${selectCols} FROM ${mediaTable} WHERE ${conditions.join(" OR ")}`,
            )
            .all(...params);
          const addDbRow = (key, row) => {
            if (!dbRows.has(key)) {
              dbRows.set(key, [row]);
            } else {
              dbRows.get(key).push(row);
            }
          };
          for (const r of rows) {
            if (r.id) addDbRow(String(r.id), r);
            if (r.MalID) addDbRow(`mal:${r.MalID}`, r);
            if (r.AnilistID) addDbRow(`ani:${r.AnilistID}`, r);
            if (r.MangaBakaID) addDbRow(`mb:${r.MangaBakaID}`, r);
            if (r.title)
              addDbRow(`title:${String(r.title).toLowerCase().trim()}`, r);
          }
        }
      } catch (_) {}
    }

    const findFoldersOnDisk = (folderName) => {
      if (!folderName) return [];
      const lower = folderName.toLowerCase();
      return diskFolderPaths.get(lower) || [];
    };

    const folderEpisodesCache = new Map();
    const getFolderEpisodes = async (fPath) => {
      if (!fPath) return [];
      if (folderEpisodesCache.has(fPath)) return folderEpisodesCache.get(fPath);
      try {
        const files = await fs.promises.readdir(fPath, { withFileTypes: true });
        let eps = [];
        if (isAnime || isMovies) {
          eps = files
            .filter((f) => f.isFile() && isVideoFile(f.name))
            .map((f) => getEpisodeNumberFromFilename(f.name))
            .filter((n) => n !== null && !isNaN(n));

          const seasonDirs = files.filter(
            (f) => f.isDirectory() && SEASON_FOLDER_RE.test(f.name),
          );
          for (const sDir of seasonDirs) {
            try {
              const sMatch = sDir.name.match(/\d+/);
              const seasonNum = sMatch ? parseInt(sMatch[0], 10) : 1;
              const sFiles = await fs.promises.readdir(
                path.join(fPath, sDir.name),
                { withFileTypes: true },
              );
              for (const sf of sFiles) {
                if (
                  sf.isFile() &&
                  isVideoFile(sf.name) &&
                  !sf.name.startsWith(".") &&
                  !sf.name.includes(".temp")
                ) {
                  const num = getEpisodeNumberFromFilename(sf.name);
                  if (num !== null && !isNaN(num)) {
                    if (!isMovies) {
                      eps.push(num);
                    }
                    eps.push(`s${seasonNum}_e${num}`);
                  }
                }
              }
            } catch (_) {}
          }
          if (eps.length === 0 && hasLocalMediaFiles(fPath, AnimeManga, true)) {
            const foundFiles = [];
            const walkMedia = async (dir) => {
              try {
                const entries = await fs.promises.readdir(dir, {
                  withFileTypes: true,
                });
                for (const ent of entries) {
                  if (ent.name.startsWith(".") || ent.name.includes(".temp"))
                    continue;
                  const full = path.join(dir, ent.name);
                  if (ent.isDirectory()) {
                    await walkMedia(full);
                  } else if (ent.isFile() && isVideoFile(ent.name)) {
                    foundFiles.push(ent.name);
                  }
                }
              } catch (_) {}
            };
            await walkMedia(fPath);
            const parsed = foundFiles
              .map((n) => getEpisodeNumberFromFilename(n))
              .filter((n) => n !== null && !isNaN(n));
            if (parsed.length > 0) {
              eps = parsed;
            } else if (foundFiles.length > 0) {
              eps = foundFiles.map((_, idx) => idx + 1);
            } else {
              eps.push(1);
            }
          }
          eps = Array.from(new Set(eps));
        } else {
          eps = files
            .filter((f) => f.isFile() && isMangaFile(f.name))
            .map((f) => getChapterNumberFromFilename(f.name))
            .filter((n) => n !== null && !isNaN(n))
            .sort((a, b) => a - b);
          if (eps.length === 0 && hasLocalMediaFiles(fPath, "Manga", true)) {
            const foundFiles = [];
            const walkManga = async (dir) => {
              try {
                const entries = await fs.promises.readdir(dir, {
                  withFileTypes: true,
                });
                for (const ent of entries) {
                  if (ent.name.startsWith(".") || ent.name.includes(".temp"))
                    continue;
                  const full = path.join(dir, ent.name);
                  if (ent.isDirectory()) {
                    await walkManga(full);
                  } else if (ent.isFile() && isMangaFile(ent.name)) {
                    foundFiles.push(ent.name);
                  }
                }
              } catch (_) {}
            };
            await walkManga(fPath);
            eps =
              foundFiles.length > 0 ? foundFiles.map((_, idx) => idx + 1) : [1];
          }
        }
        folderEpisodesCache.set(fPath, eps);
        return eps;
      } catch (_) {
        folderEpisodesCache.set(fPath, []);
        return [];
      }
    };

    for (const item of results) {
      if (!item) continue;
      const cleanTitle = item.title
        ? String(item.title).toLowerCase().trim()
        : "";
      const itemMalId =
        item.malid || item.MalID ? String(item.malid || item.MalID) : null;
      const itemAnilistId =
        item.anilistId || item.anilist_id || item.AnilistID
          ? String(item.anilistId || item.anilist_id || item.AnilistID)
          : null;
      const itemMangabakaId =
        item.mangabakaId || item.mangabaka_id || item.MangaBakaID
          ? String(item.mangabakaId || item.mangabaka_id || item.MangaBakaID)
          : null;

      const matchedRows = [];
      const seenRowIds = new Set();
      const collectMatches = (key) => {
        const list = dbRows.get(key);
        if (!list) return;
        for (const r of list) {
          const rKey = r.id
            ? String(r.id)
            : `${r.folder_name || ""}:${r.title || ""}`;
          if (!seenRowIds.has(rKey)) {
            seenRowIds.add(rKey);
            matchedRows.push(r);
          }
        }
      };
      if (item.id) collectMatches(String(item.id));
      if (itemMalId) collectMatches(`mal:${itemMalId}`);
      if (itemAnilistId) collectMatches(`ani:${itemAnilistId}`);
      if (itemMangabakaId) collectMatches(`mb:${itemMangabakaId}`);
      if (cleanTitle) collectMatches(`title:${cleanTitle}`);

      const folderCandidates = [];
      for (const dbMatch of matchedRows) {
        if (dbMatch?.folder_name) folderCandidates.push(dbMatch.folder_name);
        if (dbMatch?.title && dbMatch.title !== item.title) {
          folderCandidates.push(sanitizeFolderName(dbMatch.title));
        }
      }
      if (item.id) folderCandidates.push(String(item.id));
      if (item.title) {
        folderCandidates.push(sanitizeFolderName(item.title));
      }

      let allDownloaded = [];
      for (const cand of folderCandidates) {
        for (const fPath of findFoldersOnDisk(cand)) {
          const eps = await getFolderEpisodes(fPath);
          if (eps.length > 0) {
            allDownloaded = Array.from(
              new Set([...allDownloaded, ...eps]),
            ).sort((a, b) => a - b);
          }
        }
      }

      // Season-subfolder fallback: e.g. "Show Name Season 2" stored under "Show Name/Season 02"
      if (allDownloaded.length === 0 && (isAnime || isMovies) && item.title) {
        const seasonTitleMatch = String(item.title).match(
          /^(.+?)\s+(?:season\s*(\d+)|(\d+)(?:st|nd|rd|th)\s+season|s(\d+))$/i,
        );
        if (seasonTitleMatch) {
          const baseTitle = seasonTitleMatch[1].trim();
          const targetSeason = parseInt(
            seasonTitleMatch[2] || seasonTitleMatch[3] || seasonTitleMatch[4],
            10,
          );
          if (baseTitle && targetSeason > 0) {
            for (const fPath of findFoldersOnDisk(
              sanitizeFolderName(baseTitle),
            )) {
              try {
                const subEntries = await fs.promises.readdir(fPath, {
                  withFileTypes: true,
                });
                for (const sub of subEntries) {
                  if (!sub.isDirectory()) continue;
                  if (parseSeasonFolderNumber(sub.name) === targetSeason) {
                    const seasonPath = path.join(fPath, sub.name);
                    const sFiles = await fs.promises.readdir(seasonPath, {
                      withFileTypes: true,
                    });
                    const sEps = sFiles
                      .filter(
                        (sf) =>
                          sf.isFile() &&
                          isVideoFile(sf.name) &&
                          !sf.name.startsWith(".") &&
                          !sf.name.includes(".temp"),
                      )
                      .map((sf) => getEpisodeNumberFromFilename(sf.name))
                      .filter((n) => n !== null && !isNaN(n));
                    if (sEps.length > 0) {
                      allDownloaded = Array.from(
                        new Set([...allDownloaded, ...sEps]),
                      ).sort((a, b) => a - b);
                    } else if (
                      hasLocalMediaFiles(seasonPath, AnimeManga, true)
                    ) {
                      allDownloaded = [1];
                    }
                  }
                }
              } catch (_) {}
            }
          }
        }
      }

      if (allDownloaded.length > 0) {
        item.Downloaded = allDownloaded;
        if (isAnime || isMovies) {
          item.DownloadedEpisodes = allDownloaded;
        } else {
          item.DownloadedChapters = allDownloaded;
        }
      }
    }
  } catch (err) {
    logger.error(`Error in enrichResultsWithDownloads: ${err.message}`);
  }

  return results;
}

async function getDownloadedTrackerFilterIds(AnimeManga) {
  const isAnime = AnimeManga === "Anime";
  const dbTable = isAnime ? "Anime" : "Manga";
  const malIds = new Set();
  const aniIds = new Set();
  const mbIds = new Set();
  const titles = new Set();

  try {
    const config = await settingfetch();
    const { paths: libPaths } = getEffectiveLibraryPaths(AnimeManga, config);
    const dlLocation = getEffectiveDownloadLocation(AnimeManga, config);
    const baseRoots = [...libPaths];
    if (dlLocation && !baseRoots.includes(dlLocation)) {
      baseRoots.push(dlLocation);
    }
    const downloadsRoot = await getDownloadsFolder();
    if (downloadsRoot && !baseRoots.includes(downloadsRoot)) {
      baseRoots.push(downloadsRoot);
    }
    try {
      const extraSources =
        await require("../utils/Metadata").getLibraryFolderSources(AnimeManga);
      for (const src of extraSources || []) {
        if (src?.path && !baseRoots.includes(src.path)) {
          baseRoots.push(src.path);
        }
      }
    } catch (_) {}

    const diskFolders = new Set();
    for (const baseDir of baseRoots) {
      for (const cDir of [path.join(baseDir, AnimeManga), baseDir]) {
        if (!cDir || !fs.existsSync(cDir)) continue;
        try {
          const entries = await fs.promises.readdir(cDir, {
            withFileTypes: true,
          });
          for (const d of entries) {
            if (
              d.isDirectory() &&
              d.name !== "Anime" &&
              d.name !== "Manga" &&
              d.name !== "Movies" &&
              d.name !== "MoviesSeries" &&
              !d.name.startsWith(".")
            ) {
              diskFolders.add(d.name.toLowerCase());
            }
          }
        } catch (_) {}
      }
    }

    if (diskFolders.size === 0) {
      return { malIds, aniIds, mbIds, titles };
    }

    const dbMatchedFolders = new Set();
    if (global.db) {
      const rows =
        (await global.db
          .prepare(
            `SELECT id, title, folder_name, MalID, AnilistID, MangaBakaID FROM ${dbTable}`,
          )
          .all()) || [];
      for (const r of rows) {
        const candidates = [
          r.folder_name,
          r.id,
          r.title ? sanitizeFolderName(r.title) : null,
        ].filter(Boolean);
        const onDisk = candidates.some((c) =>
          diskFolders.has(String(c).toLowerCase()),
        );
        if (!onDisk) continue;
        for (const c of candidates) {
          dbMatchedFolders.add(String(c).toLowerCase());
        }
        const mNum = r.MalID ? parseInt(r.MalID, 10) : NaN;
        if (Number.isInteger(mNum) && mNum > 0) malIds.add(mNum);
        const aNum = r.AnilistID ? parseInt(r.AnilistID, 10) : NaN;
        if (Number.isInteger(aNum) && aNum > 0) aniIds.add(aNum);
        const mbNum = r.MangaBakaID ? parseInt(r.MangaBakaID, 10) : NaN;
        if (Number.isInteger(mbNum) && mbNum > 0) mbIds.add(mbNum);
        if (r.title) titles.add(String(r.title).toLowerCase().trim());
      }
    }

    for (const df of diskFolders) {
      if (!dbMatchedFolders.has(df)) {
        titles.add(df);
      }
    }
  } catch (err) {
    logger.warn(
      `[getDownloadedTrackerFilterIds] Error collecting downloaded IDs: ${err.message}`,
    );
  }

  return { malIds, aniIds, mbIds, titles };
}

async function buildLocalCatalogWhere(AnimeManga, filters = {}, keyword = "") {
  const isAnime = AnimeManga === "Anime";
  const table = isAnime ? "anime" : "manga";

  let conditions = [];
  if (filters?.mapped === "no") {
    conditions.push("has_mapping = 0");
  } else if (filters?.mapped === "yes") {
    conditions.push("has_mapping = 1");
  } else if (!String(filters?.catalogSource || "").startsWith("mapped:")) {
    conditions.push("has_mapping = 1");
  } else {
    conditions.push("1 = 1");
  }
  let params = [];

  const catalogSource = String(filters?.catalogSource || "mal");
  let tableColNames = [];
  try {
    if (global.mappingDb) {
      tableColNames = global.mappingDb
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .map((c) => c.name);
    }
  } catch (_) {}

  if (catalogSource === "mal") {
    conditions.push("malid IS NOT NULL");
  } else if (catalogSource === "on:anilist") {
    if (tableColNames.includes("anilist_id")) {
      conditions.push("anilist_id IS NOT NULL");
    } else {
      conditions.push(
        `EXISTS (SELECT 1 FROM anilist_map am WHERE am.media_type = ? AND am.malid = ${table}.malid)`,
      );
      params.push(isAnime ? "Anime" : "Manga");
    }
  } else if (catalogSource === "on:mangabaka") {
    if (isAnime) {
      conditions.push("1 = 0");
    } else if (tableColNames.includes("mangabaka_id")) {
      conditions.push("mangabaka_id IS NOT NULL");
    } else {
      conditions.push(
        `EXISTS (SELECT 1 FROM mangabaka_map mb WHERE mb.malid = ${table}.malid)`,
      );
    }
  } else if (catalogSource.startsWith("mapped:")) {
    const extTable = catalogSource.slice(7).replace(/[^a-z0-9_]/gi, "");
    let tableExists = false;
    if (extTable && global.mappingDb) {
      try {
        tableExists = !!global.mappingDb
          .prepare(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?",
          )
          .get(extTable);
      } catch (_) {}
    }
    if (tableExists) {
      conditions.push(
        `EXISTS (SELECT 1 FROM "${extTable}" p WHERE p.malid = ${table}.malid)`,
      );
    } else {
      conditions.push("1 = 0");
    }
  }

  if (isAnime) {
    conditions.push(
      "status NOT IN ('UPCOMING', 'NOT_YET_AIRED', 'Not yet aired', 'not_yet_aired', 'upcoming')",
    );
  } else {
    conditions.push(
      "status NOT IN ('UPCOMING', 'NOT_YET_PUBLISHED', 'not_yet_published', 'upcoming')",
    );
  }

  /**
   * Expand user-listed MAL & AniList IDs to include all related franchise entries
   * using local mapping.db `anime_relations` (zero external API calls).
   */
  async function expandFranchiseIds(
    seedMalIds,
    seedAlIds,
    mediaType = "Anime",
  ) {
    const expandedMal = new Set(seedMalIds);
    const expandedAl = new Set(seedAlIds);
    if (expandedMal.size === 0 && expandedAl.size === 0) {
      return { malIds: expandedMal, alIds: expandedAl };
    }

    if (mediaType === "Anime" && global.mappingDb) {
      try {
        const hasTable = global.mappingDb
          .prepare(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='anime_relations'",
          )
          .get();
        if (hasTable) {
          const countRow = global.mappingDb
            .prepare("SELECT COUNT(*) as c FROM anime_relations")
            .get();
          if ((countRow?.c || 0) > 0) {
            let frontierMal = Array.from(expandedMal);
            let frontierAl = Array.from(expandedAl);
            for (
              let hop = 0;
              hop < 5 && (frontierMal.length > 0 || frontierAl.length > 0);
              hop++
            ) {
              const nextMal = new Set();
              const nextAl = new Set();
              for (let i = 0; i < frontierMal.length; i += 200) {
                const chunk = frontierMal.slice(i, i + 200);
                const rows = global.mappingDb
                  .prepare(
                    `SELECT related_malid, related_anilist_id FROM anime_relations WHERE malid IN (${chunk.map(() => "?").join(",")})`,
                  )
                  .all(...chunk);
                for (const r of rows) {
                  if (
                    r.related_malid &&
                    !expandedMal.has(Number(r.related_malid))
                  ) {
                    const id = Number(r.related_malid);
                    expandedMal.add(id);
                    nextMal.add(id);
                  }
                  if (
                    r.related_anilist_id &&
                    !expandedAl.has(Number(r.related_anilist_id))
                  ) {
                    const aid = Number(r.related_anilist_id);
                    expandedAl.add(aid);
                    nextAl.add(aid);
                  }
                }
              }
              for (let i = 0; i < frontierAl.length; i += 200) {
                const chunk = frontierAl.slice(i, i + 200);
                const rows = global.mappingDb
                  .prepare(
                    `SELECT related_malid, related_anilist_id FROM anime_relations WHERE anilist_id IN (${chunk.map(() => "?").join(",")})`,
                  )
                  .all(...chunk);
                for (const r of rows) {
                  if (
                    r.related_malid &&
                    !expandedMal.has(Number(r.related_malid))
                  ) {
                    const id = Number(r.related_malid);
                    expandedMal.add(id);
                    nextMal.add(id);
                  }
                  if (
                    r.related_anilist_id &&
                    !expandedAl.has(Number(r.related_anilist_id))
                  ) {
                    const aid = Number(r.related_anilist_id);
                    expandedAl.add(aid);
                    nextAl.add(aid);
                  }
                }
              }
              frontierMal = Array.from(nextMal);
              frontierAl = Array.from(nextAl);
            }
            return { malIds: expandedMal, alIds: expandedAl };
          }
        }
      } catch (_) {}
    }

    return { malIds: expandedMal, alIds: expandedAl };
  }

  // Unified List Status Filter (MAL + AniList + MangaBaka + Local Library + Not in List)
  if (
    filters?.malStatus &&
    filters.malStatus !== "All" &&
    filters.malStatus !== ""
  ) {
    const rawTarget = String(filters.malStatus).toLowerCase().trim();
    const isNewSeriesOnly = rawTarget === "new_series_only";
    const isUnwatchedRelated = rawTarget === "unwatched_related";
    const isNotInList =
      rawTarget === "not_in_list" || isNewSeriesOnly || isUnwatchedRelated;

    const normalizeListStatus = (s) => {
      const v = String(s || "")
        .toLowerCase()
        .trim()
        .replace(/[\s-]+/g, "_");
      if (!v) return "";
      if (
        v === "watching" ||
        v === "reading" ||
        v === "current" ||
        v === "repeating" ||
        v === "rereading"
      )
        return "watching";
      if (v === "completed") return "completed";
      if (v === "plan_to_watch" || v === "plan_to_read" || v === "planning")
        return "plan_to_watch";
      if (v === "on_hold" || v === "paused") return "on_hold";
      if (v === "dropped") return "dropped";
      return v;
    };

    const targetNorm = normalizeListStatus(rawTarget);
    const malIds = new Set();
    const alIds = new Set();
    const mbIds = new Set();

    const matchesStatus = (statusVal) => {
      if (isNotInList) return Boolean(normalizeListStatus(statusVal));
      return normalizeListStatus(statusVal) === targetNorm;
    };

    try {
      const malTable = isAnime ? "MyAnimeList" : "MyMangaList";
      const malRows =
        (await queryAll(`SELECT id, status FROM ${malTable}`)) || [];
      for (const r of malRows) {
        if (!matchesStatus(r.status)) continue;
        const n = parseInt(r.id, 10);
        if (n > 0) malIds.add(n);
      }
    } catch (_) {}

    try {
      const alTable = isAnime ? "AniListAnime" : "AniListManga";
      const alRows =
        (await queryAll(`SELECT id, malid, status FROM ${alTable}`)) || [];
      for (const r of alRows) {
        if (!matchesStatus(r.status)) continue;
        const m = parseInt(r.malid, 10);
        if (m > 0) malIds.add(m);
        const a = parseInt(r.id, 10);
        if (a > 0) alIds.add(a);
      }
    } catch (_) {}

    if (!isAnime) {
      try {
        const mbRows =
          (await queryAll("SELECT id, malid, status FROM MangaBakaList")) || [];
        for (const r of mbRows) {
          if (!matchesStatus(r.status)) continue;
          const m = parseInt(r.malid, 10);
          if (m > 0) malIds.add(m);
          const b = parseInt(r.id, 10);
          if (b > 0) mbIds.add(b);
        }
      } catch (_) {}
    }

    try {
      const localTable = isAnime ? "Anime" : "Manga";
      const localRows =
        (await queryAll(
          `SELECT MalID, AnilistID, MangaBakaID, CustomTag FROM ${localTable} WHERE CustomTag IS NOT NULL AND CustomTag != ''`,
        )) || [];
      for (const r of localRows) {
        let tags = [];
        try {
          const parsed = JSON.parse(r.CustomTag);
          if (Array.isArray(parsed)) tags = parsed;
        } catch {
          tags = String(r.CustomTag)
            .split(",")
            .map((t) => t.trim());
        }
        const matched = tags.some((t) => {
          const norm = normalizeListStatus(t);
          if (!norm || norm === "downloads") return false;
          return isNotInList ? true : norm === targetNorm;
        });
        if (!matched) continue;
        const m = parseInt(r.MalID, 10);
        if (m > 0) malIds.add(m);
        const a = parseInt(r.AnilistID, 10);
        if (a > 0) alIds.add(a);
        const b = parseInt(r.MangaBakaID, 10);
        if (b > 0) mbIds.add(b);
      }
    } catch (_) {}

    if (isUnwatchedRelated) {
      if (malIds.size === 0 && alIds.size === 0) {
        conditions.push("1 = 0");
      } else {
        const listedMal = new Set(malIds);
        const listedAl = new Set(alIds);
        const expanded = await expandFranchiseIds(
          listedMal,
          listedAl,
          isAnime ? "Anime" : "Manga",
        );
        const unwatchedMal = Array.from(expanded.malIds).filter(
          (id) => !listedMal.has(id),
        );
        const unwatchedAl = Array.from(expanded.alIds).filter(
          (id) => !listedAl.has(id),
        );
        const includeClauses = [];
        if (unwatchedMal.length > 0) {
          includeClauses.push(`malid IN (${unwatchedMal.join(",")})`);
        }
        if (unwatchedAl.length > 0 && tableColNames.includes("anilist_id")) {
          includeClauses.push(`anilist_id IN (${unwatchedAl.join(",")})`);
        }
        if (includeClauses.length === 0) {
          conditions.push("1 = 0");
        } else {
          conditions.push(`(${includeClauses.join(" OR ")})`);
          const excludeClauses = [];
          if (listedMal.size > 0) {
            excludeClauses.push(
              `malid IN (${Array.from(listedMal).join(",")})`,
            );
          }
          if (listedAl.size > 0 && tableColNames.includes("anilist_id")) {
            excludeClauses.push(
              `anilist_id IN (${Array.from(listedAl).join(",")})`,
            );
          }
          if (mbIds.size > 0 && tableColNames.includes("mangabaka_id")) {
            excludeClauses.push(
              `mangabaka_id IN (${Array.from(mbIds).join(",")})`,
            );
          }
          if (excludeClauses.length > 0) {
            conditions.push(`NOT (${excludeClauses.join(" OR ")})`);
          }
        }
      }
    } else {
      if (isNewSeriesOnly && (malIds.size > 0 || alIds.size > 0)) {
        const expanded = await expandFranchiseIds(
          malIds,
          alIds,
          isAnime ? "Anime" : "Manga",
        );
        for (const relId of expanded.malIds) malIds.add(relId);
        for (const relAlId of expanded.alIds) alIds.add(relAlId);
      }

      const idClauses = [];
      if (malIds.size > 0) {
        idClauses.push(`malid IN (${Array.from(malIds).join(",")})`);
      }
      if (alIds.size > 0 && tableColNames.includes("anilist_id")) {
        idClauses.push(`anilist_id IN (${Array.from(alIds).join(",")})`);
      }
      if (mbIds.size > 0 && tableColNames.includes("mangabaka_id")) {
        idClauses.push(`mangabaka_id IN (${Array.from(mbIds).join(",")})`);
      }

      if (isNotInList) {
        if (idClauses.length > 0) {
          conditions.push(`NOT (${idClauses.join(" OR ")})`);
        }
        if (isNewSeriesOnly && isAnime && global.mappingDb) {
          try {
            const hasRel = global.mappingDb
              .prepare(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='anime_relations'",
              )
              .get();
            const relCount = hasRel
              ? global.mappingDb
                  .prepare("SELECT COUNT(*) as c FROM anime_relations")
                  .get()?.c || 0
              : 0;
            if (relCount > 0) {
              const sortExpr =
                "(CASE WHEN COALESCE(anime.year, 0) > 0 THEN anime.year * 10 + (CASE UPPER(COALESCE(anime.season, '')) WHEN 'WINTER' THEN 1 WHEN 'SPRING' THEN 2 WHEN 'SUMMER' THEN 3 WHEN 'FALL' THEN 4 ELSE 9 END) ELSE 99999 END)";
              const mainExpr =
                "(CASE WHEN UPPER(COALESCE(anime.type, '')) IN ('TV', 'ONA') THEN 1 ELSE 0 END)";
              conditions.push(`NOT EXISTS (
                SELECT 1 FROM anime_relations r
                WHERE (r.malid = anime.malid OR (anime.anilist_id IS NOT NULL AND r.anilist_id = anime.anilist_id))
                  AND (
                    (r.is_main = 1 AND UPPER(COALESCE(anime.type, '')) NOT IN ('TV', 'ONA'))
                    OR (
                      r.is_main = ${mainExpr}
                      AND (
                        r.sort_key < ${sortExpr}
                        OR (r.sort_key = ${sortExpr} AND COALESCE(r.related_malid, 999999999) < COALESCE(anime.malid, 999999999))
                      )
                    )
                  )
              )`);
            }
          } catch (_) {}
        }
      } else {
        if (idClauses.length > 0) {
          conditions.push(`(${idClauses.join(" OR ")})`);
        } else {
          conditions.push("1 = 0");
        }
      }
    }
  }

  const searchKeyword = (
    keyword ||
    filters?.keyword ||
    filters?.query ||
    ""
  ).trim();
  if (searchKeyword) {
    conditions.push("(LOWER(title) LIKE ? OR CAST(malid AS TEXT) = ?)");
    params.push(`%${searchKeyword.toLowerCase()}%`, searchKeyword);
  }

  if (
    isAnime &&
    filters?.season &&
    filters.season !== "All" &&
    filters.season !== ""
  ) {
    conditions.push("LOWER(season) = ?");
    params.push(String(filters.season).toLowerCase());
  }

  if (
    isAnime &&
    filters?.year &&
    filters.year !== "All" &&
    filters.year !== ""
  ) {
    if (filters.year === "Older") {
      conditions.push("year < 2010");
    } else {
      const yrNum = Number(filters.year);
      if (!isNaN(yrNum)) {
        conditions.push("year = ?");
        params.push(yrNum);
      }
    }
  }

  if (filters?.format && filters.format !== "All" && filters.format !== "") {
    conditions.push("LOWER(type) = ?");
    params.push(String(filters.format).toLowerCase());
  }

  if (filters?.genre && filters.genre !== "All" && filters.genre !== "") {
    const selectedGenres = (
      Array.isArray(filters.genre)
        ? filters.genre
        : String(filters.genre)
            .split(",")
            .map((g) => g.trim())
    ).filter((g) => g && g.toLowerCase() !== "all");
    for (const g of selectedGenres) {
      conditions.push("LOWER(genres) LIKE ?");
      params.push(`%${g.toLowerCase()}%`);
    }
  }

  if (filters?.excludeGenre && filters.excludeGenre !== "") {
    const excludedGenres = (
      Array.isArray(filters.excludeGenre)
        ? filters.excludeGenre
        : String(filters.excludeGenre)
            .split(",")
            .map((g) => g.trim())
    ).filter((g) => g && g.toLowerCase() !== "all");
    for (const g of excludedGenres) {
      conditions.push("COALESCE(LOWER(genres), '') NOT LIKE ?");
      params.push(`%${g.toLowerCase()}%`);
    }
  }

  if (filters?.status && filters.status !== "All" && filters.status !== "") {
    const s = String(filters.status).toLowerCase();
    if (s === "airing" || s === "ongoing") {
      conditions.push(
        "LOWER(status) IN ('ongoing', 'currently_airing', 'currently airing', 'publishing', 'currently publishing')",
      );
    } else if (s === "completed" || s === "finished") {
      conditions.push(
        "LOWER(status) IN ('finished', 'finished_airing', 'finished airing', 'completed')",
      );
    } else {
      conditions.push("LOWER(status) = ?");
      params.push(s);
    }
  }

  if (filters?.downloadStatus) {
    const dlStatus = String(filters.downloadStatus).toLowerCase().trim();
    if (
      dlStatus === "downloaded" ||
      dlStatus === "not_downloaded" ||
      dlStatus === "nondownloaded"
    ) {
      const { malIds, aniIds, mbIds } =
        await getDownloadedTrackerFilterIds(AnimeManga);

      const idClauses = [];
      if (malIds.size > 0) {
        idClauses.push(`malid IN (${Array.from(malIds).join(",")})`);
      }
      if (aniIds.size > 0 && tableColNames.includes("anilist_id")) {
        idClauses.push(`anilist_id IN (${Array.from(aniIds).join(",")})`);
      }
      if (mbIds.size > 0 && tableColNames.includes("mangabaka_id")) {
        idClauses.push(`mangabaka_id IN (${Array.from(mbIds).join(",")})`);
      }

      if (dlStatus === "downloaded") {
        if (idClauses.length > 0) {
          conditions.push(`(${idClauses.join(" OR ")})`);
        } else {
          conditions.push("1 = 0");
        }
      } else if (idClauses.length > 0) {
        const negClauses = [];
        if (malIds.size > 0) {
          negClauses.push(
            `(malid IS NULL OR malid NOT IN (${Array.from(malIds).join(",")}))`,
          );
        }
        if (aniIds.size > 0 && tableColNames.includes("anilist_id")) {
          negClauses.push(
            `(anilist_id IS NULL OR anilist_id NOT IN (${Array.from(aniIds).join(",")}))`,
          );
        }
        if (mbIds.size > 0 && tableColNames.includes("mangabaka_id")) {
          negClauses.push(
            `(mangabaka_id IS NULL OR mangabaka_id NOT IN (${Array.from(mbIds).join(",")}))`,
          );
        }
        conditions.push(`(${negClauses.join(" AND ")})`);
      }
    }
  }

  if (filters?.hiddenFilter !== "all") {
    try {
      const hiddenList =
        (await getKeyValue("Settings", `hidden_catalog_items_${AnimeManga}`)) ||
        [];
      if (Array.isArray(hiddenList) && hiddenList.length > 0) {
        const hMal = new Set();
        const hAni = new Set();
        const hMb = new Set();
        for (const h of hiddenList) {
          const m = h?.malid ? parseInt(h.malid, 10) : NaN;
          if (Number.isInteger(m) && m > 0) hMal.add(m);
          const a = h?.anilistId ? parseInt(h.anilistId, 10) : NaN;
          if (Number.isInteger(a) && a > 0) hAni.add(a);
          const mb = h?.mangabakaId ? parseInt(h.mangabakaId, 10) : NaN;
          if (Number.isInteger(mb) && mb > 0) hMb.add(mb);
        }
        const hClauses = [];
        if (hMal.size > 0) {
          hClauses.push(`malid IN (${Array.from(hMal).join(",")})`);
        }
        if (hAni.size > 0 && tableColNames.includes("anilist_id")) {
          hClauses.push(`anilist_id IN (${Array.from(hAni).join(",")})`);
        }
        if (hMb.size > 0 && tableColNames.includes("mangabaka_id")) {
          hClauses.push(`mangabaka_id IN (${Array.from(hMb).join(",")})`);
        }
        if (filters?.hiddenFilter === "hidden_only") {
          if (hClauses.length > 0) {
            conditions.push(`(${hClauses.join(" OR ")})`);
          } else {
            conditions.push("1 = 0");
          }
        } else if (hClauses.length > 0) {
          const negH = [];
          if (hMal.size > 0) {
            negH.push(
              `(malid IS NULL OR malid NOT IN (${Array.from(hMal).join(",")}))`,
            );
          }
          if (hAni.size > 0 && tableColNames.includes("anilist_id")) {
            negH.push(
              `(anilist_id IS NULL OR anilist_id NOT IN (${Array.from(hAni).join(",")}))`,
            );
          }
          if (hMb.size > 0 && tableColNames.includes("mangabaka_id")) {
            negH.push(
              `(mangabaka_id IS NULL OR mangabaka_id NOT IN (${Array.from(hMb).join(",")}))`,
            );
          }
          conditions.push(`(${negH.join(" AND ")})`);
        }
      } else if (filters?.hiddenFilter === "hidden_only") {
        conditions.push("1 = 0");
      }
    } catch (_) {}
  }

  if (filters?.excludeGenre && filters.excludeGenre !== "") {
    const excludedGenres = (
      Array.isArray(filters.excludeGenre)
        ? filters.excludeGenre
        : String(filters.excludeGenre)
            .split(",")
            .map((g) => g.trim())
    ).filter((g) => g && g.toLowerCase() !== "all");
    for (const g of excludedGenres) {
      conditions.push("COALESCE(LOWER(genres), '') NOT LIKE ?");
      params.push(`%${g.toLowerCase()}%`);
    }
  }

  const whereClause = conditions.join(" AND ");
  const sortKey = String(filters?.sort || "").toLowerCase();
  let orderClause;
  if (sortKey === "score" || sortKey === "top_rated" || sortKey === "rating") {
    orderClause =
      "ORDER BY COALESCE(score, 0) DESC, COALESCE(popularity, 0) DESC, malid DESC";
  } else if (
    sortKey === "popularity" ||
    sortKey === "most_popular" ||
    sortKey === "most-viewed" ||
    sortKey === "most-followed"
  ) {
    orderClause =
      "ORDER BY COALESCE(popularity, 0) DESC, COALESCE(score, 0) DESC, malid DESC";
  } else if (sortKey === "least_popular" || sortKey === "least-popular") {
    orderClause =
      "ORDER BY COALESCE(NULLIF(popularity, 0), 999999999) ASC, COALESCE(score, 0) ASC, malid ASC";
  } else if (sortKey === "oldest") {
    orderClause = isAnime
      ? "ORDER BY (CASE WHEN year IS NULL OR year = 0 THEN 99999 ELSE year END) ASC, (CASE season WHEN 'WINTER' THEN 1 WHEN 'SPRING' THEN 2 WHEN 'SUMMER' THEN 3 WHEN 'FALL' THEN 4 ELSE 9 END) ASC, malid ASC"
      : "ORDER BY malid ASC";
  } else if (sortKey === "title-az" || sortKey === "name-az") {
    orderClause = "ORDER BY title COLLATE NOCASE ASC";
  } else {
    orderClause = isAnime
      ? "ORDER BY (CASE WHEN year IS NULL THEN 0 ELSE year END) DESC, (CASE season WHEN 'FALL' THEN 4 WHEN 'SUMMER' THEN 3 WHEN 'SPRING' THEN 2 WHEN 'WINTER' THEN 1 ELSE 0 END) DESC, malid DESC"
      : "ORDER BY malid DESC";
  }

  return { table, whereClause, orderClause, params };
}

function buildUniqueProviderWhere(
  AnimeManga,
  rawProvider,
  filters = {},
  keyword = "",
) {
  const provider = (rawProvider || "")
    .split("/")
    .pop()
    .toLowerCase()
    .replace(/^unique[:-]/, "")
    .replace(/^unique_/, "");

  let conditions = [
    "(provider = ? OR provider = ? OR provider LIKE ?)",
    "media_type = ?",
  ];
  let params = [provider, `@%/${provider}`, `%/${provider}`, AnimeManga];

  // Exclude any items that are already mapped in the provider's mapping table (by ID/UUID or canonical title)
  const metaTable = AnimeManga === "Manga" ? "manga" : "anime";
  if (provider === "pahe") {
    conditions.push(
      `NOT EXISTS (SELECT 1 FROM pahe p WHERE p.malid IS NOT NULL AND (p.id = unmapped_items.id OR p.uuid = unmapped_items.id))`,
    );
    conditions.push(
      `LOWER(TRIM(unmapped_items.name)) NOT IN (SELECT LOWER(TRIM(a.title)) FROM pahe p JOIN anime a ON a.malid = p.malid WHERE p.malid IS NOT NULL AND a.title IS NOT NULL)`,
    );
  } else if (global.mappingDb) {
    try {
      const tableCheck = global.mappingDb
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?")
        .get(provider);
      if (tableCheck) {
        const pCols = new Set(
          (
            global.mappingDb
              .prepare(`PRAGMA table_info("${provider}")`)
              .all() || []
          ).map((c) => c.name),
        );
        const mappedConds = ["p.malid IS NOT NULL"];
        if (pCols.has("uid")) mappedConds.push("p.uid IS NOT NULL");
        if (pCols.has("anilist_id"))
          mappedConds.push("p.anilist_id IS NOT NULL");
        if (pCols.has("mangabaka_id"))
          mappedConds.push("p.mangabaka_id IS NOT NULL");
        const isMappedSql = `(${mappedConds.join(" OR ")})`;
        conditions.push(
          `NOT EXISTS (SELECT 1 FROM "${provider}" p WHERE ${isMappedSql} AND p.id = unmapped_items.id)`,
        );
        conditions.push(
          `LOWER(TRIM(unmapped_items.name)) NOT IN (SELECT LOWER(TRIM(m.title)) FROM "${provider}" p JOIN ${metaTable} m ON m.malid = p.malid WHERE p.malid IS NOT NULL AND m.title IS NOT NULL)`,
        );
      }
    } catch (_) {}
  }

  // Also exclude any items that the user has linked locally in unlinked_mal_ids
  if (global.db) {
    try {
      const customMapped = global.db
        .prepare("SELECT id FROM unlinked_mal_ids WHERE malid IS NOT NULL")
        .all();
      if (customMapped && customMapped.length > 0) {
        const ids = customMapped.map((c) => String(c.id)).filter(Boolean);
        if (ids.length > 0) {
          conditions.push(`id NOT IN (${ids.map(() => "?").join(",")})`);
          params.push(...ids);
        }
      }
    } catch (_) {}
  }

  const searchKeyword = (
    keyword ||
    filters?.keyword ||
    filters?.query ||
    ""
  ).trim();
  if (searchKeyword) {
    conditions.push("(LOWER(name) LIKE ? OR id LIKE ?)");
    params.push(`%${searchKeyword.toLowerCase()}%`, `%${searchKeyword}%`);
  }

  if (filters?.format && filters.format !== "All" && filters.format !== "") {
    conditions.push("LOWER(type) = ?");
    params.push(String(filters.format).toLowerCase());
  }

  if (filters?.genre && filters.genre !== "All" && filters.genre !== "") {
    const selectedGenres = (
      Array.isArray(filters.genre)
        ? filters.genre
        : String(filters.genre)
            .split(",")
            .map((g) => g.trim())
    ).filter((g) => g && g.toLowerCase() !== "all");
    for (const g of selectedGenres) {
      conditions.push("LOWER(genres) LIKE ?");
      params.push(`%${g.toLowerCase()}%`);
    }
  }

  if (filters?.excludeGenre && filters.excludeGenre !== "") {
    const excludedGenres = (
      Array.isArray(filters.excludeGenre)
        ? filters.excludeGenre
        : String(filters.excludeGenre)
            .split(",")
            .map((g) => g.trim())
    ).filter((g) => g && g.toLowerCase() !== "all");
    for (const g of excludedGenres) {
      conditions.push("COALESCE(LOWER(genres), '') NOT LIKE ?");
      params.push(`%${g.toLowerCase()}%`);
    }
  }

  const whereClause = conditions.join(" AND ");
  return { provider, whereClause, params };
}

// Local MyAnimeList catalog provider querying mapping.db
async function getLocalCatalogList(AnimeManga, filters = {}, keyword = "") {
  const isAnime = AnimeManga === "Anime";
  const table = isAnime ? "anime" : "manga";
  const page = Math.max(1, parseInt(filters?.page || 1, 10));
  // Catalog grid uses 24; Download All asks for bigger pages to scan faster.
  const limit = Math.min(Math.max(parseInt(filters?.limit, 10) || 24, 1), 500);
  const offset = (page - 1) * limit;

  if (!global.mappingDb) {
    return {
      currentPage: page,
      hasNextPage: false,
      results: [],
      site: filters?.catalogSource || "mal",
      lastFetched: null,
    };
  }

  const { whereClause, orderClause, params } = await buildLocalCatalogWhere(
    AnimeManga,
    filters,
    keyword,
  );

  let rows = [];
  try {
    rows = await global.mappingDb
      .prepare(
        `SELECT * FROM ${table} WHERE ${whereClause} ${orderClause} LIMIT ? OFFSET ?`,
      )
      .all(...params, limit + 1, offset);
  } catch (err) {
    logger.error(`Error querying ${table} catalog: ${err.message}`);
  }

  const hasNextPage = rows.length > limit;
  const pageRows = hasNextPage ? rows.slice(0, limit) : rows;

  // Upcoming episode lookup (if Anime)
  const nextEpMap = new Map();
  if (isAnime && global.mappingDb && pageRows.length > 0) {
    try {
      const lcIds = pageRows.map((r) => r.livechart_id).filter(Boolean);
      if (lcIds.length > 0) {
        const placeholders = lcIds.map(() => "?").join(",");
        const now = Math.floor(Date.now() / 1000);
        const epRows = await global.mappingDb
          .prepare(
            `SELECT livechart_id, episode, date FROM next_episodes WHERE livechart_id IN (${placeholders}) AND CAST(date AS REAL) > ?`,
          )
          .all(...lcIds, now);
        epRows?.forEach((ep) => {
          if (
            !nextEpMap.has(ep.livechart_id) ||
            ep.date < nextEpMap.get(ep.livechart_id).date
          ) {
            nextEpMap.set(ep.livechart_id, ep);
          }
        });
      }
    } catch (_) {}
  }

  const setting = await settingfetch();
  const preferred = (
    isAnime
      ? setting?.Animeprovider || "pahe"
      : setting?.Mangaprovider || "weebcentral"
  ).toLowerCase();

  const bestProviderMap = await getBestProvidersForMalIds(
    (pageRows || []).map((r) => r.malid),
    AnimeManga,
    preferred,
  );
  const bestUidProviderMap = await getBestProvidersForUids(
    (pageRows || []).filter((r) => !r.malid && r.uid).map((r) => r.uid),
    AnimeManga,
    preferred,
  );

  const results = (pageRows || []).map((r) => {
    let nextEpisodeIn = null;
    if (r.livechart_id && nextEpMap.has(r.livechart_id)) {
      const nextEp = nextEpMap.get(r.livechart_id);
      const now = Math.floor(Date.now() / 1000);
      const diff = nextEp.date - now;
      const days = Math.ceil(diff / (24 * 3600));
      const hours = Math.ceil(diff / 3600);
      if (days > 0) {
        nextEpisodeIn = `Ep ${nextEp.episode}: ${days} day${days > 1 ? "s" : ""}`;
      } else if (hours > 0) {
        nextEpisodeIn = `Ep ${nextEp.episode}: ${hours} hr${hours > 1 ? "s" : ""}`;
      } else {
        nextEpisodeIn = `Ep ${nextEp.episode}: soon`;
      }
    }

    const numericMalId = r.malid ? Number(r.malid) : null;
    const numericAlId = r.anilist_id ? Number(r.anilist_id) : null;
    const numericMbId = r.mangabaka_id ? Number(r.mangabaka_id) : null;
    const best =
      (numericMalId ? bestProviderMap.get(numericMalId) : null) ||
      (r.uid ? bestUidProviderMap.get(String(r.uid)) : null) ||
      null;
    const resolvedProvider = best ? best.provider : null;
    const resolvedId = best ? best.id : null;

    let fallbackId = numericMalId ? String(numericMalId) : String(r.uid || "");
    let fallbackProvider = preferred;
    if (!resolvedId && !numericMalId) {
      if (
        numericMbId &&
        (filters?.catalogSource === "on:mangabaka" || !numericAlId)
      ) {
        fallbackId = String(numericMbId);
        fallbackProvider = "mangabaka";
      } else if (numericAlId) {
        fallbackId = String(numericAlId);
        fallbackProvider = "anilist";
      }
    }

    return {
      id: resolvedId ? String(resolvedId) : fallbackId,
      malid: numericMalId,
      MalID: numericMalId,
      anilistId: numericAlId,
      mangabakaId: numericMbId,
      title: r.title,
      image: r.image_url,
      type: r.type,
      episodes: r.episodes,
      chapters: r.chapters,
      volumes: r.volumes,
      status: r.status,
      season: r.season,
      year: r.year,
      genres: r.genres,
      aired: r.year ? `${r.season ? r.season + " " : ""}${r.year}` : null,
      nextEpisodeIn,
      provider: resolvedProvider || fallbackProvider,
      isMapped: !!resolvedProvider,
    };
  });

  let lastFetched = null;
  if (global.mappingDb) {
    try {
      const syncRow = await global.mappingDb
        .prepare(
          "SELECT last_run FROM sync_history WHERE task_name = 'updateMALSeasons' ORDER BY last_run DESC LIMIT 1",
        )
        .get();
      lastFetched = syncRow?.last_run || null;
    } catch (_) {}
  }

  return {
    currentPage: page,
    hasNextPage,
    results,
    site: filters?.catalogSource || "mal",
    lastFetched,
    malLoggedIn: !!global.MalLoggedIn,
  };
}

// Unique unmapped provider catalog list
async function getUniqueProviderList(
  AnimeManga,
  rawProvider,
  filters = {},
  keyword = "",
) {
  const page = Math.max(1, parseInt(filters?.page || 1, 10));
  const limit = 24;
  const offset = (page - 1) * limit;

  if (rawProvider === "unique:anilist" || rawProvider === "unique_anilist") {
    try {
      const mediaType = AnimeManga === "Manga" ? "MANGA" : "ANIME";
      const variables = {
        page,
        perPage: limit,
        type: mediaType,
      };
      if (keyword && keyword.trim()) {
        variables.search = keyword.trim();
        variables.sort = ["SEARCH_MATCH"];
      } else {
        variables.sort = ["TRENDING_DESC", "POPULARITY_DESC"];
      }
      const selectedGenres = (
        Array.isArray(filters?.genre)
          ? filters.genre
          : filters?.genre
            ? String(filters.genre)
                .split(",")
                .map((g) => g.trim())
            : []
      ).filter((g) => g && g.toLowerCase() !== "all");
      if (selectedGenres.length > 0) {
        variables.genre_in = selectedGenres;
      }
      const gqlRes = await axios.post(
        "https://graphql.anilist.co",
        {
          query: `query ($page: Int, $perPage: Int, $type: MediaType, $search: String, $genre_in: [String], $sort: [MediaSort]) {
            Page(page: $page, perPage: $perPage) {
              pageInfo { hasNextPage }
              media(type: $type, search: $search, genre_in: $genre_in, sort: $sort) {
                id
                idMal
                title { english romaji native }
                coverImage { large medium }
                episodes
                chapters
                status
                format
                genres
              }
            }
          }`,
          variables,
        },
        { timeout: 12000 },
      );
      const pageData = gqlRes.data?.data?.Page;
      const results = (pageData?.media || []).map((m) => ({
        id: String(m.id),
        malid: m.idMal || null,
        anilistId: m.id,
        title:
          m.title?.english ||
          m.title?.romaji ||
          m.title?.native ||
          `AniList ${m.id}`,
        image: m.coverImage?.large || m.coverImage?.medium || null,
        totalEpisodes: m.episodes || null,
        totalChapters: m.chapters || null,
        status: m.status || null,
        type: m.format || AnimeManga,
        genres: Array.isArray(m.genres) ? m.genres.join(", ") : "",
        provider: "anilist",
      }));
      return {
        currentPage: page,
        hasNextPage: Boolean(pageData?.pageInfo?.hasNextPage),
        results,
        site: "AniList",
        lastFetched: null,
      };
    } catch (err) {
      logger.error(`[AniList Catalog] Error: ${err.message}`);
      return {
        currentPage: page,
        hasNextPage: false,
        results: [],
        site: "AniList",
        lastFetched: null,
      };
    }
  }

  if (
    rawProvider === "unique:mangabaka" ||
    rawProvider === "unique_mangabaka"
  ) {
    if (AnimeManga !== "Manga") {
      return {
        currentPage: page,
        hasNextPage: false,
        results: [],
        site: "MangaBaka",
        lastFetched: null,
      };
    }
    try {
      const mbRes = await axios.get(
        "https://api.mangabaka.org/v1/series/search",
        {
          params: {
            q: keyword && keyword.trim() ? keyword.trim() : "a",
            page,
            limit,
          },
          timeout: 12000,
        },
      );
      const rows = Array.isArray(mbRes.data?.data) ? mbRes.data.data : [];
      const results = rows.map((m) => ({
        id: String(m.id),
        malid: m.source?.my_anime_list?.id || null,
        anilistId: m.source?.anilist?.id || null,
        mangabakaId: m.id,
        title: m.title || m.romanized_title || `MangaBaka ${m.id}`,
        image: m.cover?.raw?.url || null,
        totalChapters: m.total_chapters || null,
        status: m.status || null,
        type: m.type || "Manga",
        provider: "mangabaka",
      }));
      return {
        currentPage: page,
        hasNextPage: Boolean(mbRes.data?.pagination?.next),
        results,
        site: "MangaBaka",
        lastFetched: null,
      };
    } catch (err) {
      logger.error(`[MangaBaka Catalog] Error: ${err.message}`);
      return {
        currentPage: page,
        hasNextPage: false,
        results: [],
        site: "MangaBaka",
        lastFetched: null,
      };
    }
  }

  if (!global.mappingDb) {
    return {
      currentPage: page,
      hasNextPage: false,
      results: [],
      site: rawProvider,
      lastFetched: null,
    };
  }

  const { provider, whereClause, params } = buildUniqueProviderWhere(
    AnimeManga,
    rawProvider,
    filters,
    keyword,
  );

  // Get last_fetched from unmapped_items
  let lastFetched = null;
  try {
    const row = await global.mappingDb
      .prepare(
        "SELECT MAX(last_fetched) as last_fetched FROM unmapped_items WHERE provider = ?",
      )
      .get(provider);
    lastFetched = row?.last_fetched || null;
  } catch (_) {}

  let rows = [];
  try {
    rows = await global.mappingDb
      .prepare(
        `SELECT * FROM unmapped_items WHERE ${whereClause} GROUP BY LOWER(TRIM(name)) ORDER BY name ASC LIMIT ? OFFSET ?`,
      )
      .all(...params, limit + 1, offset);
  } catch (err) {
    logger.error(
      `Error querying unmapped items for ${provider}: ${err.message}`,
    );
  }

  const hasNextPage = rows.length > limit;
  const pageRows = hasNextPage ? rows.slice(0, limit) : rows;

  const results = (pageRows || []).map((r) => ({
    id: r.id,
    title: r.name,
    image: r.image_url,
    type: r.type,
    episodes: r.episodes,
    status: r.status,
    season: r.season,
    year: r.year,
    aired: r.year ? `${r.season ? r.season + " " : ""}${r.year}` : null,
    provider: r.provider,
    isUnmapped: true,
  }));

  // Fast batch enrich of missing images from local DB and MAL mapping table
  const titles = results
    .map((r) => (r.title || "").toLowerCase().trim())
    .filter(Boolean);

  if (titles.length > 0) {
    if (global.db) {
      try {
        const table = AnimeManga === "Anime" ? "Anime" : "Manga";
        const placeholders = titles.map(() => "?").join(",");
        const localRows = await global.db
          .prepare(
            `SELECT LOWER(TRIM(title)) as t, image_url FROM ${table} WHERE LOWER(TRIM(title)) IN (${placeholders}) AND image_url IS NOT NULL`,
          )
          .all(...titles);
        const map = new Map(localRows.map((r) => [r.t, r.image_url]));
        for (const item of results) {
          if (!item.image) {
            const t = (item.title || "").toLowerCase().trim();
            if (map.has(t)) item.image = map.get(t);
          }
        }
      } catch (_) {}
    }

    if (global.mappingDb) {
      try {
        const malTable = AnimeManga === "Anime" ? "anime" : "manga";
        const placeholders = titles.map(() => "?").join(",");
        const malRows = await global.mappingDb
          .prepare(
            `SELECT LOWER(TRIM(title)) as t, image_url FROM ${malTable} WHERE LOWER(TRIM(title)) IN (${placeholders}) AND image_url IS NOT NULL`,
          )
          .all(...titles);
        const map = new Map(malRows.map((r) => [r.t, r.image_url]));
        for (const item of results) {
          if (!item.image) {
            const t = (item.title || "").toLowerCase().trim();
            if (map.has(t)) item.image = map.get(t);
          }
        }
      } catch (_) {}
    }
  }

  for (const item of results) {
    if (!item.image) {
      item.image = "/images/image-404.png";
    }
  }

  const missingInDb =
    provider === "pahe"
      ? []
      : results.filter((it) => it.image === "/images/image-404.png");
  if (missingInDb.length > 0) {
    setImmediate(async () => {
      try {
        const pObj = await getProviderOrThrow(AnimeManga, provider);
        const searchFn =
          pObj?.provider?.SearchAnime ||
          pObj?.provider?.animesearch ||
          pObj?.provider?.MangaSearch ||
          pObj?.provider?.Search;
        if (typeof searchFn !== "function") return;

        for (const item of missingInDb.slice(0, 5)) {
          try {
            const sRes = await searchFn(item.title);
            const sResults = sRes?.results || (Array.isArray(sRes) ? sRes : []);
            if (sResults.length > 0) {
              const exact =
                sResults.find(
                  (s) =>
                    (s.title || "").toLowerCase().trim() ===
                    (item.title || "").toLowerCase().trim(),
                ) || sResults[0];
              const fetchedImg = exact?.image || exact?.image_url || null;
              const fetchedId =
                provider === "pahe" && exact?.id ? String(exact.id) : null;
              if (fetchedImg && global.mappingDb) {
                await global.mappingDb
                  .prepare(
                    "UPDATE unmapped_items SET image_url = ?, id = COALESCE(?, id) WHERE provider = ? AND (id = ? OR LOWER(TRIM(name)) = ?)",
                  )
                  .run(
                    fetchedImg,
                    fetchedId || null,
                    provider,
                    item.id,
                    (item.title || "").toLowerCase().trim(),
                  );
              }
            }
          } catch (_) {}
        }
      } catch (_) {}
    });
  }

  return {
    currentPage: page,
    hasNextPage,
    results,
    site: provider,
    lastFetched,
  };
}

function cleanEpCount(raw) {
  if (!raw) return null;
  if (Array.isArray(raw)) return String(raw.length);
  if (typeof raw === "number" && !isNaN(raw)) return String(raw);
  if (typeof raw === "string") {
    if (raw.includes("[object")) {
      const parts = raw.split(",").filter((s) => s.includes("[object"));
      return parts.length > 0 ? String(parts.length) : null;
    }
    const trimmed = raw.trim();
    if (!isNaN(parseInt(trimmed, 10))) return String(parseInt(trimmed, 10));
    return trimmed === "?" || trimmed.toLowerCase() === "unknown"
      ? null
      : trimmed;
  }
  return null;
}

router.get("/api/providers/metadata", async (_, res) => {
  try {
    const providerMap = new Map();

    // 1. Gather all installed extensions
    const installedAnime = new Map();
    const installedManga = new Map();

    for (const p of Object.values(global.Anime_providers || {})) {
      if (p?.name) {
        const cleanName = String(p.name)
          .toLowerCase()
          .split("/")
          .pop()
          .replace(/^@/, "");
        const displayName =
          p.displayName ||
          p.display_name ||
          cleanName.charAt(0).toUpperCase() + cleanName.slice(1);
        installedAnime.set(cleanName, { cleanName, displayName });
      }
    }

    for (const p of Object.values(global.Manga_providers || {})) {
      if (p?.name) {
        const cleanName = String(p.name)
          .toLowerCase()
          .split("/")
          .pop()
          .replace(/^@/, "");
        const displayName =
          p.displayName ||
          p.display_name ||
          cleanName.charAt(0).toUpperCase() + cleanName.slice(1);
        installedManga.set(cleanName, { cleanName, displayName });
      }
    }

    const hasMappedResults = (cleanName) => {
      if (!global.mappingDb) return false;
      try {
        const tbl = global.mappingDb
          .prepare(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?",
          )
          .get(cleanName);
        if (!tbl) return false;
        const row = global.mappingDb
          .prepare(
            `SELECT 1 FROM "${cleanName}" WHERE malid IS NOT NULL LIMIT 1`,
          )
          .get();
        return !!row;
      } catch (_) {
        return false;
      }
    };

    const hasUnmappedResults = (cleanName, mediaType) => {
      if (!global.mappingDb) return false;
      try {
        const { whereClause, params } = buildUniqueProviderWhere(
          mediaType,
          cleanName,
          {},
          "",
        );
        const row = global.mappingDb
          .prepare(`SELECT 1 FROM unmapped_items WHERE ${whereClause} LIMIT 1`)
          .get(...params);
        return !!row;
      } catch (_) {
        return false;
      }
    };

    // 2. Include installed Anime extensions that have mapped or unmapped results in mapping.db
    for (const [cleanName, info] of installedAnime.entries()) {
      if (cleanName === "anineko") continue;
      const has_mapped = hasMappedResults(cleanName);
      const has_unmapped = hasUnmappedResults(cleanName, "Anime");
      if (has_mapped || has_unmapped) {
        providerMap.set(`Anime:${cleanName}`, {
          table_name: cleanName,
          media_type: "Anime",
          primary_key_field: "id",
          display_name: info.displayName,
          has_mapped,
          has_unmapped,
          last_fetched: null,
        });
      }
    }

    // 3. Include installed Manga extensions that have mapped or unmapped results in mapping.db
    for (const [cleanName, info] of installedManga.entries()) {
      const has_mapped = hasMappedResults(cleanName);
      const has_unmapped = hasUnmappedResults(cleanName, "Manga");
      if (has_mapped || has_unmapped) {
        providerMap.set(`Manga:${cleanName}`, {
          table_name: cleanName,
          media_type: "Manga",
          primary_key_field: "id",
          display_name: info.displayName,
          has_mapped,
          has_unmapped,
          last_fetched: null,
        });
      }
    }

    // 4. Include installed Movies extensions
    for (const [key, p] of Object.entries(global.Movies_providers || {})) {
      if (!p?.name) continue;
      const cleanName = String(p.name)
        .toLowerCase()
        .split("/")
        .pop()
        .replace(/^@/, "");
      const mapKey = `Movies:${cleanName}`;
      const canonicalKey = p.uniqueId || p.name || key;
      const existing = providerMap.get(mapKey);
      if (existing && key !== canonicalKey) {
        continue;
      }
      const displayName =
        p.displayName ||
        p.display_name ||
        cleanName.charAt(0).toUpperCase() + cleanName.slice(1);
      providerMap.set(mapKey, {
        table_name: key,
        media_type: "Movies",
        primary_key_field: "id",
        display_name: displayName,
        last_fetched: null,
      });
    }

    const providers = Array.from(providerMap.values()).sort((a, b) =>
      a.display_name.localeCompare(b.display_name),
    );

    res.json({ providers });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Catalog listing endpoint
router.post(
  [
    "/api/list/:AnimeManga/:provider",
    "/api/list/:AnimeManga/:repoOwner/:provider",
  ],
  async (req, res) => {
    let { AnimeManga } = req.params;
    let provider = req.params.repoOwner
      ? `${req.params.repoOwner}/${req.params.provider}`
      : req.params.provider;

    if (AnimeManga === "Movies" || isMovieProvider(provider)) {
      AnimeManga = "Movies";
    } else if (AnimeManga === "Manga") {
      AnimeManga = "Manga";
    } else {
      AnimeManga = "Anime";
    }
    let filters = {};

    if (req?.body?.filters && typeof req.body.filters === "object") {
      for (const [key, value] of Object.entries(req.body.filters)) {
        if (value != null && value !== "") {
          const num = Number(value);
          filters[key] = !isNaN(num) ? num : value;
        }
      }
    }

    try {
      if (!AnimeManga || !provider) {
        return res.status(400).json({ error: "Missing parameters" });
      }

      const config = await settingfetch();
      let data = null;
      const searchKeyword = req?.body?.keyword || req?.query?.query || "";

      if (AnimeManga === "Anime") {
        if (provider === "local") {
          const lib = getEffectiveLibraryPaths("Anime", config);
          data = await getAllMetadata(
            "Anime",
            lib.isCustomLibrary
              ? lib.paths
              : config?.CustomDownloadLocationAnime,
            filters?.page,
            filters?.tag,
            filters,
            searchKeyword,
          );
        } else if (
          provider.startsWith("unique:") ||
          provider.startsWith("unique_")
        ) {
          data = await getUniqueProviderList(
            "Anime",
            provider,
            filters,
            searchKeyword,
          );
        } else if (provider.startsWith("ext:")) {
          const extName = provider.slice(4);
          if (filters?.mapped === "no") {
            data = await getUniqueProviderList(
              "Anime",
              `unique:${extName}`,
              filters,
              searchKeyword,
            );
          } else if (filters?.mapped === "yes") {
            data = await getLocalCatalogList(
              "Anime",
              { ...filters, catalogSource: `mapped:${extName}` },
              searchKeyword,
            );
          } else {
            const mappedData = await getLocalCatalogList(
              "Anime",
              { ...filters, catalogSource: `mapped:${extName}` },
              searchKeyword,
            );
            const unmappedData = await getUniqueProviderList(
              "Anime",
              `unique:${extName}`,
              filters,
              searchKeyword,
            );
            data = {
              currentPage: mappedData.currentPage,
              hasNextPage: Boolean(
                mappedData.hasNextPage || unmappedData.hasNextPage,
              ),
              results: [
                ...(mappedData.results || []),
                ...(unmappedData.results || []),
              ],
              site: provider,
              lastFetched:
                mappedData.lastFetched || unmappedData.lastFetched || null,
              malLoggedIn: mappedData.malLoggedIn,
            };
          }
        } else if (
          provider === "mal" ||
          provider.startsWith("on:") ||
          provider.startsWith("mapped:")
        ) {
          data = await getLocalCatalogList(
            "Anime",
            { ...filters, catalogSource: provider },
            searchKeyword,
          );
        } else if (provider === "search") {
          if (global.mappingDb) {
            data = await getLocalCatalogList("Anime", filters, searchKeyword);
          } else {
            const pObj = await getProviderOrThrow("Anime");
            data = await animesearch(pObj, searchKeyword, filters);
            data = {
              ...data,
              site: config?.Animeprovider,
              providerFilters: pObj?.provider?.filters || null,
            };
          }
        } else {
          const activeProvName =
            provider === "provider"
              ? config?.Animeprovider ||
                (await reconcileActiveProvider("Anime"))
              : provider;
          const pObj = await getProviderOrThrow("Anime", activeProvName);
          if (searchKeyword) {
            data = await animesearch(pObj, searchKeyword, filters);
          } else {
            data = await latestAnime(pObj, filters);
          }
          const siteName =
            pObj?.provider_name ||
            pObj?.provider?.name ||
            activeProvName ||
            provider;
          if (data?.results && Array.isArray(data.results)) {
            for (const item of data.results) {
              if (item) {
                item.provider = siteName;
              }
            }
          }
          data = {
            ...data,
            site: siteName,
            providerFilters: pObj?.provider?.filters || null,
          };
        }
      } else if (AnimeManga === "Manga") {
        if (provider === "local") {
          const lib = getEffectiveLibraryPaths("Manga", config);
          data = await getAllMetadata(
            "Manga",
            lib.isCustomLibrary
              ? lib.paths
              : config?.CustomDownloadLocationManga,
            filters?.page,
            filters?.tag,
            filters,
            searchKeyword,
          );
        } else if (
          provider.startsWith("unique:") ||
          provider.startsWith("unique_")
        ) {
          data = await getUniqueProviderList(
            "Manga",
            provider,
            filters,
            searchKeyword,
          );
        } else if (provider.startsWith("ext:")) {
          const extName = provider.slice(4);
          if (filters?.mapped === "no") {
            data = await getUniqueProviderList(
              "Manga",
              `unique:${extName}`,
              filters,
              searchKeyword,
            );
          } else if (filters?.mapped === "yes") {
            data = await getLocalCatalogList(
              "Manga",
              { ...filters, catalogSource: `mapped:${extName}` },
              searchKeyword,
            );
          } else {
            const mappedData = await getLocalCatalogList(
              "Manga",
              { ...filters, catalogSource: `mapped:${extName}` },
              searchKeyword,
            );
            const unmappedData = await getUniqueProviderList(
              "Manga",
              `unique:${extName}`,
              filters,
              searchKeyword,
            );
            data = {
              currentPage: mappedData.currentPage,
              hasNextPage: Boolean(
                mappedData.hasNextPage || unmappedData.hasNextPage,
              ),
              results: [
                ...(mappedData.results || []),
                ...(unmappedData.results || []),
              ],
              site: provider,
              lastFetched:
                mappedData.lastFetched || unmappedData.lastFetched || null,
              malLoggedIn: mappedData.malLoggedIn,
            };
          }
        } else if (
          provider === "mal" ||
          provider.startsWith("on:") ||
          provider.startsWith("mapped:")
        ) {
          data = await getLocalCatalogList(
            "Manga",
            { ...filters, catalogSource: provider },
            searchKeyword,
          );
        } else if (provider === "search") {
          if (global.mappingDb) {
            data = await getLocalCatalogList("Manga", filters, searchKeyword);
          } else {
            const pObj = await getProviderOrThrow("Manga");
            data = await MangaSearch(
              pObj,
              searchKeyword,
              filters?.page,
              filters,
            );
            data = {
              ...data,
              site: config?.Mangaprovider,
              providerFilters: pObj?.provider?.filters || null,
            };
          }
        } else {
          const activeProvName =
            provider === "provider"
              ? config?.Mangaprovider ||
                (await reconcileActiveProvider("Manga"))
              : provider;
          const pObj = await getProviderOrThrow("Manga", activeProvName);
          if (searchKeyword) {
            data = await MangaSearch(
              pObj,
              searchKeyword,
              filters?.page,
              filters,
            );
          } else {
            data = await latestMangas(pObj, filters?.page, filters);
          }
          const siteName =
            pObj?.provider_name ||
            pObj?.provider?.name ||
            activeProvName ||
            provider;
          if (data?.results && Array.isArray(data.results)) {
            for (const item of data.results) {
              if (item) {
                item.provider = siteName;
              }
            }
          }
          data = {
            ...data,
            site: siteName,
            providerFilters: pObj?.provider?.filters || null,
          };
        }
      } else if (AnimeManga === "Movies") {
        if (provider === "local") {
          const lib = getEffectiveLibraryPaths("Movies", config);
          data = await getAllMetadata(
            "Movies",
            lib.isCustomLibrary
              ? lib.paths
              : config?.CustomDownloadLocationMovies,
            filters?.page,
            filters?.tag,
            filters,
            searchKeyword,
          );
        } else if (
          provider.startsWith("unique:") ||
          provider.startsWith("unique_")
        ) {
          data = await getUniqueProviderList(
            "Movies",
            provider,
            filters,
            searchKeyword,
          );
        } else if (provider === "search") {
          data = await tmdbList(filters, searchKeyword);
        } else if (provider === "mal" || provider === "tmdb") {
          data = await tmdbList(filters, searchKeyword);
        } else {
          const activeProvName =
            provider === "provider"
              ? config?.Moviesprovider ||
                (await reconcileActiveProvider("Movies"))
              : provider;
          const pObj = await getProviderOrThrow("Movies", activeProvName);
          if (searchKeyword) {
            data = await movieSearch(pObj, searchKeyword, filters);
          } else {
            data = await latestMovies(pObj, filters);
          }
          const siteName =
            pObj?.provider_name ||
            pObj?.provider?.name ||
            activeProvName ||
            provider;
          if (data?.results && Array.isArray(data.results)) {
            for (const item of data.results) {
              if (item) {
                item.provider = siteName;
              }
            }
          }
          data = { ...data, site: siteName };
          const extFilters =
            pObj?.provider?.availableFilters || pObj?.provider?.filters;
          if (
            extFilters &&
            typeof extFilters === "object" &&
            !Array.isArray(extFilters)
          ) {
            data.availableFilters = extFilters;
          }
        }
      }

      if (!data) throw new Error(`No ${AnimeManga} Found in ${provider}`);

      if (data?.results && data.results.length > 0) {
        try {
          await enrichResultsWithMappingImages(data.results, AnimeManga);
        } catch (_) {}

        try {
          if (provider !== "local") {
            await enrichResultsWithWatchProgress(data.results, AnimeManga);
          }
        } catch (_) {}

        try {
          if (provider !== "local") {
            await enrichResultsWithDownloads(data.results, AnimeManga);
          }
        } catch (_) {}

        if (AnimeManga === "Movies" && Array.isArray(data.results)) {
          if (provider !== "local") {
            data.results = filterMovieResults(data.results, filters);
            data.results = sortMovieResults(data.results, filters?.sort);
          } else if (filters?.downloadStatus) {
            data.results = filterMovieResults(data.results, {
              downloadStatus: filters.downloadStatus,
            });
          }
        } else if (filters?.downloadStatus && Array.isArray(data.results)) {
          const dlStatus = String(filters.downloadStatus).toLowerCase();
          if (dlStatus === "downloaded") {
            data.results = data.results.filter(
              (item) =>
                Array.isArray(item.Downloaded) && item.Downloaded.length > 0,
            );
          } else if (
            dlStatus === "not_downloaded" ||
            dlStatus === "nondownloaded"
          ) {
            data.results = data.results.filter(
              (item) => !item.Downloaded || item.Downloaded.length === 0,
            );
          }
        }

        try {
          if (provider === "local") {
            const orderKey = `custom_order_${AnimeManga}_local_${filters?.tag || "all"}`;
            const savedOrder = await getKeyValue("Settings", orderKey);
            if (
              savedOrder &&
              Array.isArray(savedOrder) &&
              savedOrder.length > 0
            ) {
              const orderMap = new Map();
              savedOrder.forEach((id, idx) => orderMap.set(id, idx));
              data.results.sort((a, b) => {
                const indexA = orderMap.has(a.id) ? orderMap.get(a.id) : 9999;
                const indexB = orderMap.has(b.id) ? orderMap.get(b.id) : 9999;
                return indexA - indexB;
              });
            }
          }
        } catch (_) {}
      }

      if (
        AnimeManga === "Movies" &&
        data?.results &&
        Array.isArray(data.results)
      ) {
        for (const item of data.results) {
          if (item) {
            delete item.MalID;
            item.malid = null;
            if (item.releaseYear == null) {
              const yr = extractItemYear(item);
              if (yr !== null) item.releaseYear = yr;
            }
          }
        }
      }

      return res.json(data);
    } catch (err) {
      logger.error(
        `Failed To Fetch ${provider} ${AnimeManga} page ${filters?.page}`,
      );
      logger.error(`Error message: ${err.message}`);
      logger.error(`Stack trace: ${err.stack}`);
      res.json({
        totalPages: 0,
        currentPage: 1,
        hasNextPage: false,
        totalItems: 0,
        results: [],
        error: true,
        message: err.message,
        extension_missing:
          err?.message?.includes("Missing Provider!") ||
          err?.message?.includes("not found") ||
          err?.message?.includes("Provider "),
      });
    }
  },
);

router.get("/api/discover-filters/:type", async (req, res) => {
  try {
    const type = req.params.type === "Manga" ? "Manga" : "Anime";
    const config = await settingfetch();
    const rawSite =
      config?.[`${type}provider`] || (await reconcileActiveProvider(type));
    const cleanSite = String(rawSite || "")
      .toLowerCase()
      .trim()
      .split("/")
      .pop();
    if (!cleanSite) {
      return res.json({ site: null, filters: {} });
    }
    const saved = await getKeyValue(
      "Settings",
      `discover_filters_${type}_${cleanSite}`,
    );
    res.json({
      site: cleanSite,
      filters: saved && typeof saved === "object" ? saved : {},
    });
  } catch (err) {
    res.status(500).json({ error: err.message, filters: {} });
  }
});

router.post("/api/discover-filters/:type", async (req, res) => {
  try {
    const type = req.params.type === "Manga" ? "Manga" : "Anime";
    const config = await settingfetch();
    const rawSite =
      req.body?.site ||
      config?.[`${type}provider`] ||
      (await reconcileActiveProvider(type));
    const cleanSite = String(rawSite || "")
      .toLowerCase()
      .trim()
      .split("/")
      .pop();
    if (!cleanSite) {
      return res.json({ success: false, filters: {} });
    }
    const filters =
      req.body?.filters && typeof req.body.filters === "object"
        ? req.body.filters
        : {};
    await setKeyValue(
      "Settings",
      `discover_filters_${type}_${cleanSite}`,
      filters,
    );
    res.json({ success: true, site: cleanSite, filters });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/api/catalog-filters/:type", async (req, res) => {
  try {
    const type = req.params.type === "Manga" ? "Manga" : "Anime";
    const saved = await getKeyValue("Settings", `catalog_filters_${type}`);
    res.json({
      source: saved?.source || "mal",
      filters:
        saved?.filters && typeof saved.filters === "object"
          ? saved.filters
          : {},
    });
  } catch (err) {
    res.status(500).json({ error: err.message, source: "mal", filters: {} });
  }
});

router.post("/api/catalog-filters/:type", async (req, res) => {
  try {
    const type = req.params.type === "Manga" ? "Manga" : "Anime";
    const source = String(req.body?.source || "mal");
    const filters =
      req.body?.filters && typeof req.body.filters === "object"
        ? req.body.filters
        : {};
    await setKeyValue("Settings", `catalog_filters_${type}`, {
      source,
      filters,
    });
    res.json({ success: true, source, filters });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/api/catalog-hidden/:type", async (req, res) => {
  try {
    const type =
      req.params.type === "Manga"
        ? "Manga"
        : req.params.type === "Movies"
          ? "Movies"
          : "Anime";
    const items =
      (await getKeyValue("Settings", `hidden_catalog_items_${type}`)) || [];
    res.json({ items: Array.isArray(items) ? items : [] });
  } catch (err) {
    res.status(500).json({ error: err.message, items: [] });
  }
});

router.post("/api/catalog-hidden/:type/toggle", async (req, res) => {
  try {
    const type =
      req.params.type === "Manga"
        ? "Manga"
        : req.params.type === "Movies"
          ? "Movies"
          : "Anime";
    const { malid, anilistId, mangabakaId, id, title } = req.body || {};
    const key = `hidden_catalog_items_${type}`;
    const existing = (await getKeyValue("Settings", key)) || [];
    const list = Array.isArray(existing) ? [...existing] : [];

    const matches = (entry) => {
      if (!entry) return false;
      if (malid && entry.malid && String(entry.malid) === String(malid))
        return true;
      if (
        anilistId &&
        entry.anilistId &&
        String(entry.anilistId) === String(anilistId)
      )
        return true;
      if (
        mangabakaId &&
        entry.mangabakaId &&
        String(entry.mangabakaId) === String(mangabakaId)
      )
        return true;
      if (id && entry.id && String(entry.id) === String(id)) return true;
      return false;
    };

    const idx = list.findIndex(matches);
    let hidden = false;
    if (idx !== -1) {
      list.splice(idx, 1);
      hidden = false;
    } else {
      list.push({
        malid: malid || null,
        anilistId: anilistId || null,
        mangabakaId: mangabakaId || null,
        id: id || null,
        title: title || null,
      });
      hidden = true;
    }
    await setKeyValue("Settings", key, list);
    res.json({ ok: true, hidden, items: list });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post(
  [
    "/api/count/:AnimeManga/:provider",
    "/api/count/:AnimeManga/:repoOwner/:provider",
    "/api/list/:AnimeManga/:provider/count",
    "/api/list/:AnimeManga/:repoOwner/:provider/count",
  ],
  async (req, res) => {
    let { AnimeManga } = req.params;
    let provider = req.params.repoOwner
      ? `${req.params.repoOwner}/${req.params.provider}`
      : req.params.provider;

    if (AnimeManga === "Movies" || isMovieProvider(provider)) {
      AnimeManga = "Movies";
    } else if (AnimeManga === "Manga") {
      AnimeManga = "Manga";
    } else {
      AnimeManga = "Anime";
    }

    let filters = {};
    if (req?.body?.filters && typeof req.body.filters === "object") {
      for (const [key, value] of Object.entries(req.body.filters)) {
        if (value != null && value !== "") {
          const num = Number(value);
          filters[key] = !isNaN(num) ? num : value;
        }
      }
    }
    const searchKeyword = req?.body?.keyword || req?.query?.query || "";

    if (AnimeManga === "Movies" || !global.mappingDb) {
      return res.json({ count: 0 });
    }

    try {
      let count = 0;
      if (
        provider === "unique:anilist" ||
        provider === "unique_anilist" ||
        provider === "unique:mangabaka" ||
        provider === "unique_mangabaka"
      ) {
        return res.json({ count: null });
      } else if (provider.startsWith("ext:")) {
        const extName = provider.slice(4);
        let mappedCount = 0;
        let unmappedCount = 0;
        if (filters?.mapped !== "no") {
          const { table, whereClause, params } = await buildLocalCatalogWhere(
            AnimeManga,
            { ...filters, catalogSource: `mapped:${extName}` },
            searchKeyword,
          );
          const row = await global.mappingDb
            .prepare(
              `SELECT COUNT(*) as count FROM ${table} WHERE ${whereClause}`,
            )
            .get(...params);
          mappedCount = row?.count || 0;
        }
        if (filters?.mapped !== "yes") {
          const { whereClause, params } = buildUniqueProviderWhere(
            AnimeManga,
            `unique:${extName}`,
            filters,
            searchKeyword,
          );
          const row = await global.mappingDb
            .prepare(
              `SELECT COUNT(DISTINCT LOWER(TRIM(name))) as count FROM unmapped_items WHERE ${whereClause}`,
            )
            .get(...params);
          unmappedCount = row?.count || 0;
        }
        count = mappedCount + unmappedCount;
      } else if (
        provider.startsWith("unique:") ||
        provider.startsWith("unique_")
      ) {
        const { whereClause, params } = buildUniqueProviderWhere(
          AnimeManga,
          provider,
          filters,
          searchKeyword,
        );
        const row = await global.mappingDb
          .prepare(
            `SELECT COUNT(DISTINCT LOWER(TRIM(name))) as count FROM unmapped_items WHERE ${whereClause}`,
          )
          .get(...params);
        count = row?.count || 0;
      } else {
        const { table, whereClause, params } = await buildLocalCatalogWhere(
          AnimeManga,
          { ...filters, catalogSource: provider },
          searchKeyword,
        );
        const row = await global.mappingDb
          .prepare(
            `SELECT COUNT(*) as count FROM ${table} WHERE ${whereClause}`,
          )
          .get(...params);
        count = row?.count || 0;
      }
      return res.json({ count });
    } catch (err) {
      logger.error(`Error in count endpoint for ${provider}: ${err.message}`);
      return res.json({ count: 0 });
    }
  },
);

// Weekly episode schedule
router.get("/api/schedule/weekly", async (_, res) => {
  try {
    const localToday = new Date();
    const todayStart =
      new Date(
        localToday.getFullYear(),
        localToday.getMonth(),
        localToday.getDate(),
        0,
        0,
        0,
      ).getTime() / 1000;
    const yesterdayStart = todayStart - 24 * 3600;
    const limitEnd = todayStart + 7 * 24 * 3600;

    const episodes = await global.mappingDb
      .prepare(
        `
        SELECT ne.livechart_id, ne.episode, ne.date, ne.title, COALESCE(a.image_url, ne.image, '/images/image-404.png') AS image, ne.image AS scraper_image, a.malid
        FROM next_episodes ne
        LEFT JOIN anime a ON ne.livechart_id = a.livechart_id
        WHERE CAST(ne.date AS REAL) >= ? AND CAST(ne.date AS REAL) <= ?
        GROUP BY ne.livechart_id, DATE(CAST(ne.date AS REAL), 'unixepoch')
        ORDER BY CAST(ne.date AS REAL) ASC
      `,
      )
      .all(yesterdayStart, limitEnd);

    res.json({
      results: episodes,
      updating: !!global.livechart_updating,
    });
  } catch (err) {
    logger.error(`Error in /api/schedule/weekly: ${err.message}`);
    res.status(500).json({ error: true, message: err.message });
  }
});

async function healProviderId(
  providerObj,
  { oldId, malid, title, folderName },
) {
  if (!providerObj || !oldId) return null;
  const cleanOldId = String(oldId).trim();
  let newId = null;

  if (typeof providerObj.healId === "function") {
    try {
      newId = await providerObj.healId({
        oldId: cleanOldId,
        malid,
        title,
        folderName,
      });
    } catch (err) {
      logger.error(
        `[healProviderId] Error healing ID for ${providerObj.name || "provider"}: ${err.message}`,
      );
    }
  }

  if (newId && newId !== cleanOldId) {
    try {
      if (global.db) {
        await global.db
          .prepare(
            "UPDATE OR REPLACE Anime SET id = REPLACE(id, ?, ?) WHERE id = ? OR id LIKE ?",
          )
          .run(cleanOldId, newId, cleanOldId, `${cleanOldId}-%`);

        await global.db
          .prepare(
            "UPDATE WatchHistory SET anime_id = REPLACE(anime_id, ?, ?) WHERE anime_id = ? OR anime_id LIKE ?",
          )
          .run(cleanOldId, newId, cleanOldId, `${cleanOldId}-%`);

        await global.db
          .prepare(
            "UPDATE SkipTimes SET anime_id = REPLACE(anime_id, ?, ?) WHERE anime_id = ? OR anime_id LIKE ?",
          )
          .run(cleanOldId, newId, cleanOldId, `${cleanOldId}-%`);

        try {
          await global.db
            .prepare(
              "UPDATE unlinked_mal_ids SET id = REPLACE(id, ?, ?) WHERE id = ? OR id LIKE ?",
            )
            .run(cleanOldId, newId, cleanOldId, `${cleanOldId}-%`);
        } catch (_) {}
      }

      if (typeof global.sendToRenderer === "function") {
        global.sendToRenderer("anime-id-updated", {
          oldId: cleanOldId,
          newId: newId,
          provider: providerObj.name || "Anime",
          mediaType: "Anime",
        });
      }

      logger.info(
        `[healProviderId] Successfully updated Anime ID from ${cleanOldId} to ${newId}`,
      );
      return newId;
    } catch (dbErr) {
      logger.error(
        `[healProviderId] Failed to update resolved ID in database: ${dbErr.message}`,
      );
    }
  }

  return null;
}

// Fetches Anime / Manga Info
router.post(
  [
    "/api/info/:AnimeManga/:LocalMalProvider",
    "/api/info/:AnimeManga/:repoOwner/:LocalMalProvider",
  ],
  async (req, res) => {
    let { AnimeManga } = req.params;
    let LocalMalProvider = req.params.repoOwner
      ? `${req.params.repoOwner}/${req.params.LocalMalProvider}`
      : req.params.LocalMalProvider;
    let { id } = req.body;

    if (
      AnimeManga === "Movies" ||
      isMovieProvider(LocalMalProvider) ||
      (typeof id === "string" &&
        (id.startsWith("tv:") ||
          id.startsWith("movie:") ||
          id.startsWith("tmdb:")))
    ) {
      AnimeManga = "Movies";
    } else if (AnimeManga === "Manga") {
      AnimeManga = "Manga";
    } else {
      AnimeManga = "Anime";
    }

    const data = {
      MalLoggedIn: !!global?.MalLoggedIn,
    };
    let provider = null;

    const setting = await settingfetch();

    try {
      if (!id) throw new Error("ID IS Missing");

      try {
        const AnimeLocalInfo = await FindMapping(
          AnimeManga,
          id,
          null,
          getEffectiveLibraryPaths(AnimeManga, setting).paths,
        );
        if (AnimeLocalInfo && AnimeLocalInfo.id) {
          Object.assign(data, AnimeLocalInfo);
          data.genres = AnimeLocalInfo?.genres
            ? AnimeLocalInfo.genres.split(",")
            : [];
          provider = AnimeLocalInfo?.provider;
        } else {
          throw new Error("Metadata not found locally");
        }
      } catch (err) {
        if (LocalMalProvider === "local") {
          let resolvedId = null;
          let resolvedProvider = null;
          let resolvedMalId = null;
          let fallbackTitle = null;

          if (global.db && id) {
            try {
              const unlinkedRow = await global.db
                .prepare("SELECT malid FROM unlinked_mal_ids WHERE id = ?")
                .get(id);
              if (unlinkedRow && unlinkedRow.malid) {
                resolvedMalId = parseInt(unlinkedRow.malid);
              }
            } catch (_) {}

            if (!resolvedMalId) {
              try {
                let localRow = await global.db
                  .prepare(
                    AnimeManga === "Movies"
                      ? `SELECT id, provider FROM Movies WHERE id = ? OR folder_name = ? OR LOWER(title) = LOWER(?) LIMIT 1`
                      : `SELECT MalID, id, provider FROM ${AnimeManga} WHERE id = ? OR folder_name = ? OR LOWER(title) = LOWER(?) LIMIT 1`,
                  )
                  .get(id, id, id);
                if (!localRow) {
                  const histTable =
                    AnimeManga === "Movies"
                      ? "SeriesMovieWatchHistory"
                      : AnimeManga === "Anime"
                        ? "WatchHistory"
                        : "ReadHistory";
                  const idCol =
                    AnimeManga === "Movies"
                      ? "movie_id"
                      : AnimeManga === "Anime"
                        ? "anime_id"
                        : "manga_id";
                  const titleCol =
                    AnimeManga === "Movies"
                      ? "title"
                      : AnimeManga === "Anime"
                        ? "anime_title"
                        : "manga_title";
                  const histRow = await global.db
                    .prepare(
                      `SELECT ${titleCol} FROM ${histTable} WHERE ${idCol} = ? LIMIT 1`,
                    )
                    .get(id);
                  if (histRow && histRow[titleCol]) {
                    fallbackTitle = histRow[titleCol];
                    localRow = await global.db
                      .prepare(
                        AnimeManga === "Movies"
                          ? `SELECT id, provider FROM Movies WHERE LOWER(title) = LOWER(?) LIMIT 1`
                          : `SELECT MalID, id, provider FROM ${AnimeManga} WHERE LOWER(title) = LOWER(?) LIMIT 1`,
                      )
                      .get(fallbackTitle);
                  }
                }
                if (localRow) {
                  if (localRow.MalID) {
                    resolvedMalId = parseInt(localRow.MalID);
                  }
                  resolvedId = localRow.id;
                  resolvedProvider =
                    localRow.provider ||
                    (AnimeManga === "Movies"
                      ? setting.Moviesprovider || "provider"
                      : "pahe");
                }
              } catch (_) {}
            }
          }

          if (!resolvedMalId && global.mappingDb && id) {
            try {
              const foundMalId = await resolveMalIdFromMapping({
                id,
                mediaType: AnimeManga,
                installedOnly: true,
              });
              if (foundMalId) {
                resolvedMalId = foundMalId;
                const preferred = (
                  AnimeManga === "Anime"
                    ? setting.Animeprovider || "pahe"
                    : AnimeManga === "Movies"
                      ? setting.Moviesprovider || "provider"
                      : setting.Mangaprovider || "weebcentral"
                ).toLowerCase();
                const best = await getBestProviderForMalId(
                  resolvedMalId,
                  AnimeManga,
                  preferred,
                );
                if (best) {
                  resolvedId = best.id;
                  resolvedProvider = best.provider;
                }
              }
            } catch (_) {}
          }

          if (!resolvedId && AnimeManga === "Anime" && id) {
            try {
              const preferred = (setting.Animeprovider || "").toLowerCase();
              const providerToHeal =
                (global.Anime_providers &&
                  (global.Anime_providers[preferred] ||
                    global.Anime_providers[setting.Animeprovider])) ||
                (global.Anime_providers &&
                  Object.values(global.Anime_providers)[0]) ||
                null;
              const healedId = await healProviderId(providerToHeal, {
                oldId: id,
                title: fallbackTitle || data?.title,
                malid: resolvedMalId,
              });
              if (healedId) {
                resolvedId = healedId;
                resolvedProvider = providerToHeal?.name || preferred;
                if (global.db) {
                  const healedRow = await global.db
                    .prepare(
                      "SELECT MalID, id, provider FROM Anime WHERE id = ? LIMIT 1",
                    )
                    .get(healedId);
                  if (healedRow) {
                    if (healedRow.MalID)
                      resolvedMalId = parseInt(healedRow.MalID);
                    resolvedProvider = healedRow.provider || resolvedProvider;
                  }
                }
              }
            } catch (_) {}
          }

          if (!resolvedId && AnimeManga === "Movies" && id) {
            resolvedId = id;
            resolvedProvider =
              setting?.Moviesprovider ||
              (await reconcileActiveProvider("Movies"));
          }

          if (resolvedId && resolvedProvider) {
            resolvedId = String(resolvedId);
            id = resolvedId;
            LocalMalProvider = resolvedProvider;
            provider = resolvedProvider;
            data.id = resolvedId;
            data.provider = resolvedProvider;
            data.malid = resolvedMalId;
          } else {
            throw new Error(`No ${AnimeManga} Found with id '${id}'`);
          }
        } else if (LocalMalProvider === "mal") {
          if (AnimeManga === "Movies") {
            const activeProvName =
              setting?.Moviesprovider ||
              (await reconcileActiveProvider("Movies"));
            const resolvedProvider = activeProvName || "provider";
            LocalMalProvider = resolvedProvider;
            provider = resolvedProvider;
            data.id = String(id);
            data.provider = resolvedProvider;
            data.malid = null;
          } else {
            let resolvedId = null;
            let resolvedProvider = null;
            let targetMalId = Number(id);

            if (isNaN(targetMalId)) {
              try {
                const found = await resolveMalIdFromMapping({
                  id,
                  mediaType: AnimeManga,
                });
                if (found) {
                  targetMalId = Number(found);
                }
              } catch (_) {}
            }

            const preferred = (
              AnimeManga === "Anime"
                ? setting.Animeprovider || "pahe"
                : setting.Mangaprovider || "weebcentral"
            ).toLowerCase();

            if (targetMalId && !isNaN(targetMalId)) {
              const best = await getBestProviderForMalId(
                targetMalId,
                AnimeManga,
                preferred,
              );
              if (best) {
                resolvedId = best.id;
                resolvedProvider = best.provider;
              }
            }

            if (!resolvedId && global.mappingDb && id) {
              try {
                const unmapped = await global.mappingDb
                  .prepare(
                    "SELECT provider FROM unmapped_items WHERE id = ? LIMIT 1",
                  )
                  .get(id);
                if (unmapped?.provider) {
                  resolvedId = id;
                  resolvedProvider = unmapped.provider;
                }
              } catch (_) {}
            }

            if (resolvedId && resolvedProvider) {
              resolvedId = String(resolvedId);
              id = resolvedId;
              LocalMalProvider = resolvedProvider;
              provider = resolvedProvider;
              data.id = resolvedId;
              data.provider = resolvedProvider;
              data.malid =
                targetMalId && !isNaN(targetMalId) ? targetMalId : null;
            } else {
              throw new Error(
                `This ${AnimeManga.toLowerCase()} is not mapped to any provider yet.`,
              );
            }
          }
        }
      }

      if (
        (LocalMalProvider !== "local" && LocalMalProvider !== "local source") ||
        (provider && provider !== "local source")
      ) {
        try {
          if (AnimeManga === "Anime") {
            const Animeprovider = await providerFetch(
              "Anime",
              (LocalMalProvider !== "local" && LocalMalProvider !== "provider"
                ? LocalMalProvider
                : provider) ?? null,
            );
            const lookupId = id;
            let AnimeInfo = null;
            try {
              AnimeInfo = await animeinfo(
                Animeprovider,
                setting?.CustomDownloadLocationAnime,
                lookupId,
                data?.provider ? false : true,
              );
            } catch (fetchErr) {
              logger.warn(
                `Failed to fetch initial online metadata for ${lookupId}: ${fetchErr.message}`,
              );
            }

            if (
              typeof Animeprovider.healId === "function" &&
              (!AnimeInfo ||
                !AnimeInfo.title ||
                AnimeInfo.results ||
                AnimeInfo.needsMappingSync)
            ) {
              let newId =
                AnimeInfo?.newUuid && AnimeInfo.newUuid !== lookupId
                  ? AnimeInfo.newUuid
                  : null;
              if (!newId || newId === lookupId) {
                let healTitle = data.title || req.body?.title || req.query?.title || null;
                let healMalId = data.malid || null;
                if ((!healTitle || !healMalId) && global.mappingDb) {
                  try {
                    if (healMalId) {
                      const mRow = await global.mappingDb
                        .prepare("SELECT title FROM anime WHERE malid = ? LIMIT 1")
                        .get(healMalId);
                      if (mRow?.title) healTitle = healTitle || mRow.title;
                    } else {
                      const pRow = await global.mappingDb
                        .prepare(
                          "SELECT a.title, a.malid FROM pahe p JOIN anime a ON a.malid = p.malid WHERE p.id = ? OR p.uuid = ? LIMIT 1",
                        )
                        .get(lookupId, lookupId);
                      if (pRow) {
                        healTitle = healTitle || pRow.title;
                        healMalId = healMalId || pRow.malid;
                      }
                    }
                  } catch (_) {}
                }
                newId = await healProviderId(Animeprovider, {
                  oldId: lookupId,
                  title: healTitle,
                  malid: healMalId,
                });
              }
              if (newId && newId !== lookupId) {
                AnimeInfo = await animeinfo(
                  Animeprovider,
                  setting?.CustomDownloadLocationAnime,
                  newId,
                  false,
                );
                id = newId;
                data.id = newId;
              }

              if (typeof global.sendToRenderer === "function") {
                global.sendToRenderer("info-loading-status", {
                  text: "",
                });
              }
            }

            if (AnimeInfo) {
              Object.assign(data, AnimeInfo);

              try {
                await global.db
                  .prepare(
                    `UPDATE Anime SET description = ?, status = ?, genres = ?, aired = ?, image_url = ?, provider = ?, last_updated = CURRENT_TIMESTAMP WHERE id = ?`,
                  )
                  .run(
                    AnimeInfo.description || "",
                    AnimeInfo.status || "",
                    Array.isArray(AnimeInfo.genres)
                      ? AnimeInfo.genres.join(",")
                      : AnimeInfo.genres || "",
                    AnimeInfo.aired || "",
                    AnimeInfo.image_url || AnimeInfo.image || "",
                    Animeprovider.provider_name,
                    id,
                  );
              } catch (dbErr) {
                logger.error(
                  `Failed to update local metadata for Anime ${id}: ${dbErr.message}`,
                );
              }
            }
            data.provider = Animeprovider.provider_name;

            if (
              !data.malid &&
              Array.isArray(Animeprovider?.provider?.MappingRules)
            ) {
              for (const rule of Animeprovider.provider.MappingRules) {
                if (typeof rule?.extractMalId === "function") {
                  try {
                    const m = rule.extractMalId(AnimeInfo);
                    if (m) {
                      data.malid = Number(m);
                      break;
                    }
                  } catch (_) {}
                }
              }
            }

            const provName = Animeprovider.provider_name;
            const cleanProv = (provName || "").toLowerCase().split("/").pop();
            const targetProvider =
              provName && (provName.startsWith("@") || provName.includes("/"))
                ? provName.toLowerCase().startsWith("theyogmehta/")
                  ? cleanProv
                  : provName.startsWith("@")
                    ? provName.trim()
                    : `@${provName.trim()}`
                : cleanProv;

            const safeAnimeApi = {
              isMapped: async (itemId) => {
                if (!global.mappingDb) return false;
                const tid = String(itemId || id);
                try {
                  let row = null;
                  if (cleanProv === "pahe") {
                    row = await global.mappingDb
                      .prepare(
                        "SELECT malid FROM pahe WHERE (id = ? OR uuid = ?) AND malid IS NOT NULL LIMIT 1",
                      )
                      .get(tid, tid);
                  } else {
                    row = await global.mappingDb
                      .prepare(
                        `SELECT malid FROM "${cleanProv}" WHERE id = ? AND malid IS NOT NULL LIMIT 1`,
                      )
                      .get(tid);
                  }
                  return !!(row && row.malid);
                } catch (_) {
                  return false;
                }
              },
              getMappedMalId: async (itemId) => {
                if (!global.mappingDb) return null;
                const tid = String(itemId || id);
                try {
                  let row = null;
                  if (cleanProv === "pahe") {
                    row = await global.mappingDb
                      .prepare(
                        "SELECT malid FROM pahe WHERE (id = ? OR uuid = ?) AND malid IS NOT NULL LIMIT 1",
                      )
                      .get(tid, tid);
                  } else {
                    row = await global.mappingDb
                      .prepare(
                        `SELECT malid FROM "${cleanProv}" WHERE id = ? AND malid IS NOT NULL LIMIT 1`,
                      )
                      .get(tid);
                  }
                  return row && row.malid ? Number(row.malid) : null;
                } catch (_) {
                  return null;
                }
              },
              saveUnmapped: async (unmappedData) => {
                if (!unmappedData || !global.mappingDb) return;
                const targetId = String(unmappedData.id || id);

                try {
                  if (global.db) {
                    const customRow = await global.db
                      .prepare(
                        "SELECT malid FROM unlinked_mal_ids WHERE id = ? AND malid IS NOT NULL LIMIT 1",
                      )
                      .get(targetId);
                    if (customRow && customRow.malid) {
                      await global.mappingDb
                        .prepare(
                          "DELETE FROM unmapped_items WHERE (provider = ? OR provider = ? OR provider = ?) AND (id = ? OR id = ?)",
                        )
                        .run(
                          targetProvider,
                          cleanProv,
                          provName,
                          targetId,
                          targetId,
                        );
                      return;
                    }
                  }

                  let mappedRow = null;
                  if (cleanProv === "pahe") {
                    mappedRow = await global.mappingDb
                      .prepare(
                        "SELECT malid FROM pahe WHERE (id = ? OR uuid = ?) AND malid IS NOT NULL LIMIT 1",
                      )
                      .get(targetId, targetId);
                  } else {
                    mappedRow = await global.mappingDb
                      .prepare(
                        `SELECT malid FROM "${cleanProv}" WHERE id = ? AND malid IS NOT NULL LIMIT 1`,
                      )
                      .get(targetId);
                  }
                  if (mappedRow && mappedRow.malid) {
                    await global.mappingDb
                      .prepare(
                        "DELETE FROM unmapped_items WHERE (provider = ? OR provider = ? OR provider = ?) AND (id = ? OR id = ?)",
                      )
                      .run(
                        targetProvider,
                        cleanProv,
                        provName,
                        targetId,
                        targetId,
                      );
                    return;
                  }

                  // Guard: Check if series title matches canonical anime in mapping.db
                  const checkTitle = (
                    unmappedData.name ||
                    unmappedData.title ||
                    data.title ||
                    ""
                  ).trim();
                  if (checkTitle) {
                    const matchAnime = await global.mappingDb
                      .prepare(
                        "SELECT malid FROM anime WHERE LOWER(TRIM(title)) = LOWER(TRIM(?)) LIMIT 1",
                      )
                      .get(checkTitle);
                    if (matchAnime && matchAnime.malid) {
                      if (cleanProv === "pahe") {
                        await global.mappingDb
                          .prepare(
                            "INSERT OR REPLACE INTO pahe (id, uuid, malid) VALUES (?, ?, ?)",
                          )
                          .run(targetId, targetId, matchAnime.malid);
                      } else {
                        await global.mappingDb
                          .prepare(
                            `INSERT OR REPLACE INTO "${cleanProv}" (id, malid) VALUES (?, ?)`,
                          )
                          .run(targetId, matchAnime.malid);
                      }
                      await global.mappingDb
                        .prepare(
                          "DELETE FROM unmapped_items WHERE (provider = ? OR provider = ? OR provider = ?) AND (id = ? OR id = ?)",
                        )
                        .run(
                          targetProvider,
                          cleanProv,
                          provName,
                          targetId,
                          targetId,
                        );
                      return;
                    }
                  }
                } catch (_) {}

                const validAnimeTitle = (
                  unmappedData.name ||
                  unmappedData.title ||
                  data.title ||
                  ""
                ).trim();

                if (
                  validAnimeTitle &&
                  validAnimeTitle.toLowerCase() !== "unknown"
                ) {
                  try {
                    await global.mappingDb
                      .prepare(
                        `INSERT OR REPLACE INTO unmapped_items (
                        id, provider, media_type, name, image_url, type, episodes, status, season, year, last_fetched
                      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
                      )
                      .run(
                        targetId,
                        targetProvider,
                        "Anime",
                        validAnimeTitle,
                        unmappedData.image_url ||
                          unmappedData.image ||
                          data.image_url ||
                          null,
                        unmappedData.type || data.type || "TV",
                        cleanEpCount(unmappedData.episodes) ||
                          cleanEpCount(data.episodes) ||
                          (data.totalEpisodes
                            ? String(data.totalEpisodes)
                            : null),
                        unmappedData.status || data.status || "Unknown",
                        unmappedData.season || data.season || null,
                        unmappedData.year
                          ? parseInt(unmappedData.year, 10)
                          : data.year
                            ? parseInt(data.year, 10)
                            : null,
                      );
                  } catch (_) {}

                  try {
                    const {
                      isTrustedProvider,
                    } = require("../utils/mappingUpdater");
                    if (await isTrustedProvider(targetProvider)) {
                      const { sendWsRpc } = require("../utils/wsClient");
                      sendWsRpc(
                        "unmapped_report",
                        {
                          id: targetId,
                          provider: targetProvider,
                          media_type: "Anime",
                          name: validAnimeTitle,
                          image_url:
                            unmappedData.image_url ||
                            unmappedData.image ||
                            data.image_url ||
                            null,
                          type: unmappedData.type || data.type || "TV",
                          episodes:
                            cleanEpCount(unmappedData.episodes) ||
                            cleanEpCount(data.episodes) ||
                            (data.totalEpisodes
                              ? String(data.totalEpisodes)
                              : null),
                          status:
                            unmappedData.status || data.status || "Unknown",
                          season: unmappedData.season || data.season || null,
                          year: unmappedData.year
                            ? parseInt(unmappedData.year, 10)
                            : data.year
                              ? parseInt(data.year, 10)
                              : null,
                        },
                        5000,
                      ).catch(() => {});
                    }
                  } catch (_) {}
                }
              },
              deleteUnmapped: async (itemId) => {
                if (!global.mappingDb) return;
                try {
                  await global.mappingDb
                    .prepare(
                      "DELETE FROM unmapped_items WHERE (provider = ? OR provider = ? OR provider = ?) AND (id = ? OR id = ?)",
                    )
                    .run(
                      targetProvider,
                      cleanProv,
                      provName,
                      String(itemId || id),
                      String(itemId || id),
                    );
                } catch (_) {}
              },
              reportMapping: async (mappingReport) => {
                if (!mappingReport) return;
                try {
                  const {
                    isTrustedProvider,
                  } = require("../utils/mappingUpdater");
                  if (!(await isTrustedProvider(targetProvider))) return;
                  const { sendWsRpc } = require("../utils/wsClient");
                  await sendWsRpc("pahe_report", mappingReport, 5000);
                } catch (_) {}
              },
            };

            if (typeof Animeprovider?.provider?.onInfoFetched === "function") {
              try {
                await Animeprovider.provider.onInfoFetched({
                  id,
                  info: AnimeInfo,
                  api: safeAnimeApi,
                });
              } catch (extErr) {
                logger.error(
                  `[onInfoFetched] Anime provider hook error: ${extErr.message}`,
                );
              }
            }
          } else if (AnimeManga === "Manga") {
            const Mangaprovider = await providerFetch(
              "Manga",
              (LocalMalProvider !== "local" && LocalMalProvider !== "provider"
                ? LocalMalProvider
                : provider) ?? null,
            );
            const MangaInfoData = await MangaInfo(Mangaprovider, id);
            if (MangaInfoData) {
              Object.assign(data, MangaInfoData);

              try {
                await global.db
                  .prepare(
                    `UPDATE Manga SET description = ?, status = ?, genres = ?, released = ?, author = ?, image_url = ?, provider = ?, last_updated = CURRENT_TIMESTAMP WHERE id = ?`,
                  )
                  .run(
                    MangaInfoData.description || "",
                    MangaInfoData.status || "",
                    Array.isArray(MangaInfoData.genres)
                      ? MangaInfoData.genres.join(",")
                      : MangaInfoData.genres || "",
                    MangaInfoData.released || "",
                    MangaInfoData.author || "",
                    MangaInfoData.image_url || MangaInfoData.image || "",
                    Mangaprovider.provider_name,
                    id,
                  );
              } catch (dbErr) {
                logger.error(
                  `Failed to update local metadata for Manga ${id}: ${dbErr.message}`,
                );
              }
            }
            data.provider = Mangaprovider.provider_name;

            if (
              !data.malid &&
              Array.isArray(Mangaprovider?.provider?.MappingRules)
            ) {
              for (const rule of Mangaprovider.provider.MappingRules) {
                if (typeof rule?.extractMalId === "function") {
                  try {
                    const m = rule.extractMalId(MangaInfoData);
                    if (m) {
                      data.malid = Number(m);
                      break;
                    }
                  } catch (_) {}
                }
              }
            }

            if (typeof Mangaprovider?.provider?.onInfoFetched === "function") {
              try {
                const provName = Mangaprovider.provider_name;
                const cleanProv = (provName || "")
                  .toLowerCase()
                  .split("/")
                  .pop();
                const targetProvider =
                  provName &&
                  (provName.startsWith("@") || provName.includes("/"))
                    ? provName.toLowerCase().startsWith("theyogmehta/")
                      ? cleanProv
                      : provName.startsWith("@")
                        ? provName.trim()
                        : `@${provName.trim()}`
                    : cleanProv;

                const safeMangaApi = {
                  isMapped: async (itemId) => {
                    if (!global.mappingDb) return false;
                    const tid = String(itemId || id);
                    try {
                      const row = await global.mappingDb
                        .prepare(
                          `SELECT malid FROM "${cleanProv}" WHERE id = ? AND malid IS NOT NULL LIMIT 1`,
                        )
                        .get(tid);
                      return !!(row && row.malid);
                    } catch (_) {
                      return false;
                    }
                  },
                  getMappedMalId: async (itemId) => {
                    if (!global.mappingDb) return null;
                    const tid = String(itemId || id);
                    try {
                      const row = await global.mappingDb
                        .prepare(
                          `SELECT malid FROM "${cleanProv}" WHERE id = ? AND malid IS NOT NULL LIMIT 1`,
                        )
                        .get(tid);
                      return row && row.malid ? Number(row.malid) : null;
                    } catch (_) {
                      return null;
                    }
                  },
                  saveUnmapped: async (unmappedData) => {
                    if (!unmappedData || !global.mappingDb) return;
                    const targetId = String(unmappedData.id || id);

                    // Guard: If already mapped in provider table or locally linked, NEVER save to unmapped_items!
                    try {
                      if (global.db) {
                        const customRow = await global.db
                          .prepare(
                            "SELECT malid FROM unlinked_mal_ids WHERE id = ? AND malid IS NOT NULL LIMIT 1",
                          )
                          .get(targetId);
                        if (customRow && customRow.malid) {
                          await global.mappingDb
                            .prepare(
                              "DELETE FROM unmapped_items WHERE (provider = ? OR provider = ? OR provider = ?) AND (id = ? OR id = ?)",
                            )
                            .run(
                              targetProvider,
                              cleanProv,
                              provName,
                              targetId,
                              targetId,
                            );
                          return;
                        }
                      }

                      const mappedRow = await global.mappingDb
                        .prepare(
                          `SELECT malid FROM "${cleanProv}" WHERE id = ? AND malid IS NOT NULL LIMIT 1`,
                        )
                        .get(targetId);
                      if (mappedRow && mappedRow.malid) {
                        await global.mappingDb
                          .prepare(
                            "DELETE FROM unmapped_items WHERE (provider = ? OR provider = ? OR provider = ?) AND (id = ? OR id = ?)",
                          )
                          .run(
                            targetProvider,
                            cleanProv,
                            provName,
                            targetId,
                            targetId,
                          );
                        return;
                      }

                      // Guard: Check if series title matches canonical manga in mapping.db
                      const checkTitle = (
                        unmappedData.name ||
                        unmappedData.title ||
                        data.title ||
                        ""
                      ).trim();
                      if (checkTitle) {
                        const matchManga = await global.mappingDb
                          .prepare(
                            "SELECT malid FROM manga WHERE LOWER(TRIM(title)) = LOWER(TRIM(?)) LIMIT 1",
                          )
                          .get(checkTitle);
                        if (matchManga && matchManga.malid) {
                          const hasTbl = await global.mappingDb
                            .prepare(
                              "SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?",
                            )
                            .get(cleanProv);
                          if (hasTbl) {
                            await global.mappingDb
                              .prepare(
                                `INSERT OR REPLACE INTO "${cleanProv}" (id, malid) VALUES (?, ?)`,
                              )
                              .run(targetId, matchManga.malid);
                          }
                          await global.mappingDb
                            .prepare(
                              "DELETE FROM unmapped_items WHERE (provider = ? OR provider = ? OR provider = ?) AND (id = ? OR id = ?)",
                            )
                            .run(
                              targetProvider,
                              cleanProv,
                              provName,
                              targetId,
                              targetId,
                            );
                          return;
                        }
                      }
                    } catch (_) {}

                    const validMangaTitle = (
                      unmappedData.name ||
                      unmappedData.title ||
                      data.title ||
                      ""
                    ).trim();

                    if (
                      validMangaTitle &&
                      validMangaTitle.toLowerCase() !== "unknown"
                    ) {
                      try {
                        await global.mappingDb
                          .prepare(
                            `INSERT OR REPLACE INTO unmapped_items (
                            id, provider, media_type, name, image_url, type, episodes, status, season, year, last_fetched
                          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
                          )
                          .run(
                            targetId,
                            targetProvider,
                            "Manga",
                            validMangaTitle,
                            unmappedData.image_url ||
                              unmappedData.image ||
                              data.image_url ||
                              null,
                            unmappedData.type || data.type || "Manga",
                            cleanEpCount(unmappedData.episodes) ||
                              cleanEpCount(unmappedData.chapters) ||
                              cleanEpCount(data.chapters) ||
                              (data.totalChapters
                                ? String(data.totalChapters)
                                : null),
                            unmappedData.status || data.status || "Unknown",
                            unmappedData.season || null,
                            unmappedData.year
                              ? parseInt(unmappedData.year, 10)
                              : data.year
                                ? parseInt(data.year, 10)
                                : null,
                          );
                      } catch (_) {}

                      try {
                        const {
                          isTrustedProvider,
                        } = require("../utils/mappingUpdater");
                        if (await isTrustedProvider(targetProvider)) {
                          const { sendWsRpc } = require("../utils/wsClient");
                          sendWsRpc(
                            "unmapped_report",
                            {
                              id: targetId,
                              provider: targetProvider,
                              media_type: "Manga",
                              name: validMangaTitle,
                              image_url:
                                unmappedData.image_url ||
                                unmappedData.image ||
                                data.image_url ||
                                null,
                              type: unmappedData.type || data.type || "Manga",
                              episodes:
                                cleanEpCount(unmappedData.episodes) ||
                                cleanEpCount(unmappedData.chapters) ||
                                cleanEpCount(data.chapters) ||
                                (data.totalChapters
                                  ? String(data.totalChapters)
                                  : null),
                              status:
                                unmappedData.status || data.status || "Unknown",
                              season: unmappedData.season || null,
                              year: unmappedData.year
                                ? parseInt(unmappedData.year, 10)
                                : data.year
                                  ? parseInt(data.year, 10)
                                  : null,
                            },
                            5000,
                          ).catch(() => {});
                        }
                      } catch (_) {}
                    }
                  },
                  deleteUnmapped: async (itemId) => {
                    if (!global.mappingDb) return;
                    try {
                      await global.mappingDb
                        .prepare(
                          "DELETE FROM unmapped_items WHERE (provider = ? OR provider = ? OR provider = ?) AND (id = ? OR id = ?)",
                        )
                        .run(
                          targetProvider,
                          cleanProv,
                          provName,
                          String(itemId || id),
                          String(itemId || id),
                        );
                    } catch (_) {}
                  },
                };

                await Mangaprovider.provider.onInfoFetched({
                  id,
                  info: MangaInfoData,
                  api: safeMangaApi,
                });
              } catch (extErr) {
                logger.error(
                  `[onInfoFetched] Manga provider hook error: ${extErr.message}`,
                );
              }
            }
          } else if (AnimeManga === "Movies") {
            if (isTmdbId(id) || LocalMalProvider === "tmdb") {
              const tmdbData = await tmdbInfo(id);
              if (tmdbData) {
                Object.assign(data, tmdbData);
              }
              data.provider = "tmdb";
            } else {
              const explicitProvider =
                LocalMalProvider !== "local" &&
                LocalMalProvider !== "provider" &&
                LocalMalProvider !== "mal"
                  ? LocalMalProvider
                  : null;
              const targetProviderName = explicitProvider || provider || null;
              if (!targetProviderName && data && data.id) {
                logger.info(
                  `Skipping online metadata refresh for cached local movie ${id} (no provider recorded)`,
                );
              } else {
                const Moviesprovider = await providerFetch(
                  "Movies",
                  targetProviderName,
                );
              const MovieInfoData = await movieInfo(
                Moviesprovider,
                setting?.CustomDownloadLocationMovies,
                id,
              );
              if (MovieInfoData) {
                Object.assign(data, MovieInfoData);

                try {
                  let seasonCounts = null;
                  if (
                    Array.isArray(MovieInfoData.episodes) &&
                    MovieInfoData.episodes.length > 0
                  ) {
                    seasonCounts = {};
                    for (const ep of MovieInfoData.episodes) {
                      const s =
                        ep.season !== undefined && ep.season !== null
                          ? Number(ep.season)
                          : 1;
                      const epNum = Number(ep.number || ep.episode || 1);
                      if (!seasonCounts[s] || epNum > seasonCounts[s]) {
                        seasonCounts[s] = epNum;
                      }
                    }
                  }

                  await global.db
                    .prepare(
                      `UPDATE Movies SET description = ?, status = ?, genres = ?, aired = ?, image_url = ?, provider = ?, episodes_json = ?, last_updated = CURRENT_TIMESTAMP WHERE id = ?`,
                    )
                    .run(
                      MovieInfoData.description || "",
                      MovieInfoData.status || "",
                      Array.isArray(MovieInfoData.genres)
                        ? MovieInfoData.genres.join(",")
                        : MovieInfoData.genres || "",
                      MovieInfoData.aired || MovieInfoData.released || "",
                      MovieInfoData.image_url || MovieInfoData.image || "",
                      Moviesprovider.provider_name,
                      seasonCounts ? JSON.stringify(seasonCounts) : null,
                      id,
                    );
                } catch (dbErr) {
                  logger.error(
                    `Failed to update local metadata for Movies ${id}: ${dbErr.message}`,
                  );
                }
              }
              data.provider = Moviesprovider.provider_name;
              }
            }
          }
        } catch (err) {
          if (data && data.id) {
            logger.warn(
              `Failed to fetch online metadata for ${id} (using cached local data): ${err.message}`,
            );
          } else {
            throw err;
          }
        }
      }

      if (AnimeManga === "Movies" && data) {
        data.malid = null;
        delete data.MalID;
        data.availableProviders = Object.keys(
          global.Movies_providers || {},
        ).map((p) => ({ provider: p }));
        data.isSingleMovie = detectIsSingleMovie({
          mediaType: "Movies",
          type: data.type,
          id: data.id || id,
          episodes: Array.isArray(data.episodes) ? data.episodes : null,
          episodesJson: data.episodes_json || null,
        });
      }

      if (AnimeManga !== "Movies" && data && global.mappingDb) {
        try {
          const customMappingRow = await global.db
            .prepare("SELECT malid FROM unlinked_mal_ids WHERE id = ?")
            .get(id);

          let resolvedMalId = undefined;
          let isCustom = false;

          if (customMappingRow) {
            isCustom = true;
            if (customMappingRow.malid) {
              resolvedMalId = parseInt(customMappingRow.malid);
            } else {
              resolvedMalId = null;
            }
          } else if (data.malid) {
            resolvedMalId = parseInt(data.malid);
          }

          if (resolvedMalId !== undefined) {
            if (resolvedMalId !== null) {
              data.malid = resolvedMalId;
              if (isCustom) {
                try {
                  await global.db
                    .prepare(`UPDATE ${AnimeManga} SET MalID = ? WHERE id = ?`)
                    .run(String(resolvedMalId), id);
                } catch (_) {}
              }
            } else {
              data.malid = null;
              if (isCustom) {
                try {
                  await global.db
                    .prepare(
                      `UPDATE ${AnimeManga} SET MalID = NULL WHERE id = ?`,
                    )
                    .run(id);
                } catch (_) {}
              }
            }
          } else {
            if (!data.malid && global.mappingDb && id) {
              const foundMalId = await resolveMalIdFromMapping({
                id,
                mediaType: AnimeManga,
                installedOnly: true,
              });
              if (foundMalId) {
                data.malid = foundMalId;
                try {
                  await global.db
                    .prepare(`UPDATE ${AnimeManga} SET MalID = ? WHERE id = ?`)
                    .run(String(data.malid), id);
                } catch (_) {}
              }
            }
          }

          if (data.malid) {
            if (global.mappingDb) {
              try {
                const prov = data.provider || LocalMalProvider || "";
                const clean = (prov || "").toLowerCase().split("/").pop();
                global.mappingDb
                  .prepare(
                    "DELETE FROM unmapped_items WHERE (provider = ? OR provider = ? OR provider LIKE ?) AND (id = ? OR id = ?)",
                  )
                  .run(
                    clean,
                    prov,
                    `%/${clean}`,
                    String(id),
                    String(data.id || id),
                  );
              } catch (_) {}
            }
            try {
              const linkedRecords = await global.db
                .prepare(
                  `SELECT id, provider, title, folder_name FROM ${AnimeManga} WHERE MalID = ?`,
                )
                .all(String(data.malid));

              const linkedProvidersMap = {};
              linkedRecords.forEach((r) => {
                linkedProvidersMap[r.provider] = {
                  id: r.id,
                  provider: r.provider,
                  title: r.title,
                  folder_name: r.folder_name,
                };
              });

              const mappedLinked = await getLinkedProvidersForMalId(
                data.malid,
                AnimeManga,
                {
                  currentProvider: data.provider,
                  currentId: data.id || id,
                  title: data.title || "",
                  installedOnly: true,
                },
              );

              mappedLinked.forEach((p) => {
                if (!linkedProvidersMap[p.provider]) {
                  linkedProvidersMap[p.provider] = p;
                }
              });

              if (
                data.provider &&
                !linkedProvidersMap[data.provider] &&
                data.provider !== "provider" &&
                data.provider !== "local source"
              ) {
                linkedProvidersMap[data.provider] = {
                  id: data.id || id,
                  provider: data.provider,
                  title: data.title || "",
                  folder_name: data.folder_name || null,
                };
              }

              data.linkedProviders = Object.values(linkedProvidersMap);
              if (
                (!data.provider || data.provider === "local source") &&
                data.linkedProviders.length > 0
              ) {
                const activep =
                  data.linkedProviders.find(
                    (p) => p.provider && p.provider !== "local source",
                  ) || data.linkedProviders[0];
                if (activep) {
                  data.provider = activep.provider;
                  data.id = activep.id;
                }
              }
            } catch (e) {}

            if (AnimeManga === "Anime") {
              try {
                let livechartId = null;
                if (global.mappingDb) {
                  try {
                    const lcRow = await global.mappingDb
                      .prepare(
                        "SELECT livechart_id FROM anime WHERE malid = ? LIMIT 1",
                      )
                      .get(data.malid);
                    if (lcRow?.livechart_id) {
                      livechartId = lcRow.livechart_id;
                    }
                  } catch (_) {}
                }

                if (livechartId) {
                  const now = Math.floor(Date.now() / 1000);

                  let watchedEpisodes = 0;
                  try {
                    const watchedRow = await global.db
                      .prepare(
                        "SELECT MAX(episode_number) AS watched_episodes FROM WatchHistory WHERE anime_id = ?",
                      )
                      .get(id);
                    if (watchedRow && watchedRow.watched_episodes) {
                      watchedEpisodes = watchedRow.watched_episodes;
                    }
                  } catch (_) {}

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

                  const airedEp = await global.mappingDb
                    .prepare(
                      `
                    SELECT episode, date FROM next_episodes 
                    WHERE livechart_id = ? AND CAST(date AS REAL) <= ? 
                    ORDER BY CAST(date AS REAL) DESC LIMIT 1
                  `,
                    )
                    .get(livechartId, now);

                  const upcomingEp = await global.mappingDb
                    .prepare(
                      `
                    SELECT episode, date FROM next_episodes 
                    WHERE livechart_id = ? AND CAST(date AS REAL) > ? 
                    ORDER BY CAST(date AS REAL) ASC LIMIT 1
                  `,
                    )
                    .get(livechartId, now);

                  let nextEp = upcomingEp;
                  let showAired = false;
                  if (
                    airedEp &&
                    airedEp.date >= localYesterdayStart &&
                    watchedEpisodes < airedEp.episode
                  ) {
                    nextEp = airedEp;
                    showAired = true;
                  }

                  if (nextEp) {
                    if (showAired) {
                      data.nextEpisodeIn = `Ep ${nextEp.episode}: Aired`;
                    } else {
                      const diff = nextEp.date - now;
                      const minutes = Math.ceil(diff / 60);
                      const hours = Math.ceil(diff / 3600);
                      const days = Math.ceil(diff / (24 * 3600));

                      if (days > 0) {
                        data.nextEpisodeIn = `Ep ${nextEp.episode}: ${days} day${days > 1 ? "s" : ""}`;
                      } else if (hours > 0) {
                        data.nextEpisodeIn = `Ep ${nextEp.episode}: ${hours} hr${hours > 1 ? "s" : ""}`;
                      } else if (minutes > 0) {
                        data.nextEpisodeIn = `Ep ${nextEp.episode}: ${minutes} min${minutes > 1 ? "s" : ""}`;
                      } else {
                        data.nextEpisodeIn = `Ep ${nextEp.episode}: soon`;
                      }
                    }
                  }
                }
              } catch (_) {}
            }
          }

          if (!data.malid && !customMappingRow && global.mappingDb && id) {
            try {
              const prov = data.provider || LocalMalProvider || "";
              const clean = (prov || "").toLowerCase().split("/").pop();
              const targetProvider =
                prov && (prov.startsWith("@") || prov.includes("/"))
                  ? prov.toLowerCase().startsWith("theyogmehta/")
                    ? clean
                    : prov.startsWith("@")
                      ? prov.trim()
                      : `@${prov.trim()}`
                  : clean;
              const reportTitle = (data.title || data.name || "").trim();

              const isLocalProv =
                data.isLocal === true ||
                clean === "local" ||
                clean === "local source" ||
                targetProvider === "local" ||
                targetProvider === "local source" ||
                String(id).includes("/Season ");

              if (
                !isLocalProv &&
                targetProvider &&
                reportTitle &&
                reportTitle.toLowerCase() !== "unknown"
              ) {
                const existingUnmapped = global.mappingDb
                  .prepare(
                    "SELECT 1 FROM unmapped_items WHERE (provider = ? OR provider = ? OR provider LIKE ?) AND (id = ? OR LOWER(TRIM(name)) = LOWER(TRIM(?))) LIMIT 1",
                  )
                  .get(
                    targetProvider,
                    clean,
                    `%/${clean}`,
                    String(id),
                    reportTitle,
                  );

                if (!existingUnmapped) {
                  global.mappingDb
                    .prepare(
                      `INSERT OR REPLACE INTO unmapped_items (
                        id, provider, media_type, name, image_url, type, episodes, status, season, year, last_fetched
                      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
                    )
                    .run(
                      String(id),
                      targetProvider,
                      AnimeManga,
                      reportTitle,
                      data.image_url || data.image || null,
                      data.type || (AnimeManga === "Anime" ? "TV" : "Manga"),
                      cleanEpCount(data.episodes) ||
                        cleanEpCount(data.chapters) ||
                        (data.totalEpisodes
                          ? String(data.totalEpisodes)
                          : null) ||
                        (data.totalChapters
                          ? String(data.totalChapters)
                          : null),
                      data.status || "Unknown",
                      data.season || null,
                      data.year ? parseInt(data.year, 10) : null,
                    );

                  const {
                    isTrustedProvider,
                  } = require("../utils/mappingUpdater");
                  if (await isTrustedProvider(targetProvider)) {
                    const { sendWsRpc } = require("../utils/wsClient");
                    sendWsRpc(
                      "unmapped_report",
                      {
                        id: String(id),
                        provider: targetProvider,
                        media_type: AnimeManga,
                        name: reportTitle,
                        image_url: data.image_url || data.image || null,
                        type:
                          data.type ||
                          (AnimeManga === "Anime" ? "TV" : "Manga"),
                        episodes:
                          cleanEpCount(data.episodes) ||
                          cleanEpCount(data.chapters) ||
                          (data.totalEpisodes
                            ? String(data.totalEpisodes)
                            : null) ||
                          (data.totalChapters
                            ? String(data.totalChapters)
                            : null),
                        status: data.status || "Unknown",
                        season: data.season || null,
                        year: data.year ? parseInt(data.year, 10) : null,
                      },
                      5000,
                    ).catch(() => {});
                  }
                }
              }
            } catch (_) {}
          }
        } catch (mappingErr) {
          logger.error(`Error querying mappingDb: ${mappingErr.message}`);
        }
      }

      if (AnimeManga !== "Movies" && data.malid && global.MalLoggedIn) {
        try {
          if (AnimeManga === "Anime") {
            const MalInfo = await global.db
              .prepare("SELECT * FROM MyAnimeList WHERE id = ?")
              .get(String(data.malid));
            if (MalInfo) {
              data.watched = MalInfo.watched ?? 0;
              data.malStatus = MalInfo.status ?? "watching";
              if (MalInfo.totalEpisodes > 0) {
                data.totalEpisodes = MalInfo.totalEpisodes;
              }
            }
          } else if (AnimeManga === "Manga") {
            const MalInfo = await global.db
              .prepare("SELECT * FROM MyMangaList WHERE id = ?")
              .get(String(data.malid));
            if (MalInfo) {
              data.watched = MalInfo.read ?? 0;
              data.malStatus = MalInfo.status ?? "plan_to_read";
              if (MalInfo.totalChapters > 0) {
                data.totalChapters = MalInfo.totalChapters;
              }
            }
          }
        } catch (malDbErr) {
          logger.error(
            `Failed to load MAL list stats for resolved malid ${data.malid}: ${malDbErr.message}`,
          );
        }
      }

      try {
        let trackerRow = null;
        if (AnimeManga === "Anime") {
          trackerRow = await global.db
            .prepare("SELECT AnilistID FROM Anime WHERE id = ? LIMIT 1")
            .get(data.id || id);
        } else if (AnimeManga === "Manga") {
          trackerRow = await global.db
            .prepare(
              "SELECT AnilistID, MangaBakaID FROM Manga WHERE id = ? LIMIT 1",
            )
            .get(data.id || id);
        }
        if (trackerRow?.AnilistID) data.anilistId = trackerRow.AnilistID;
        if (trackerRow?.MangaBakaID) data.mangabakaId = trackerRow.MangaBakaID;

        if (data.malid && AnimeManga !== "Movies") {
          if (!data.anilistId) {
            try {
              const alTable =
                AnimeManga === "Manga" ? "AniListManga" : "AniListAnime";
              const alLocal = await global.db
                .prepare(`SELECT id FROM ${alTable} WHERE malid = ? LIMIT 1`)
                .get(parseInt(data.malid, 10));
              if (alLocal?.id) data.anilistId = String(alLocal.id);
            } catch (_) {}
          }
          if (!data.anilistId && global.mappingDb) {
            try {
              const alMap = global.mappingDb
                .prepare(
                  "SELECT anilist_id FROM anilist_map WHERE media_type = ? AND malid = ? LIMIT 1",
                )
                .get(AnimeManga, parseInt(data.malid, 10));
              if (alMap?.anilist_id) data.anilistId = String(alMap.anilist_id);
            } catch (_) {}
          }
          if (AnimeManga === "Manga" && !data.mangabakaId) {
            try {
              const mbLocal = await global.db
                .prepare("SELECT id FROM MangaBakaList WHERE malid = ? LIMIT 1")
                .get(parseInt(data.malid, 10));
              if (mbLocal?.id) data.mangabakaId = String(mbLocal.id);
            } catch (_) {}
          }
          if (AnimeManga === "Manga" && !data.mangabakaId && global.mappingDb) {
            try {
              const mbMap = global.mappingDb
                .prepare(
                  "SELECT mangabaka_id FROM mangabaka_map WHERE malid = ? LIMIT 1",
                )
                .get(parseInt(data.malid, 10));
              if (mbMap?.mangabaka_id) {
                data.mangabakaId = String(mbMap.mangabaka_id);
              }
            } catch (_) {}
          }
        }
      } catch (_) {}

      try {
        let tagRow = null;
        if (AnimeManga === "Anime") {
          tagRow = await global.db
            .prepare(
              `SELECT CustomTag FROM Anime WHERE id = ? OR folder_name = ?`,
            )
            .get(id, id);
        } else if (AnimeManga === "Movies") {
          tagRow = await global.db
            .prepare(
              `SELECT CustomTag FROM Movies WHERE id = ? OR folder_name = ?`,
            )
            .get(id, id);
        } else {
          tagRow = await global.db
            .prepare(
              `SELECT CustomTag FROM Manga WHERE id = ? OR folder_name = ?`,
            )
            .get(id, id);
        }

        const targetMalId = AnimeManga !== "Movies" ? data?.malid : null;
        if (!tagRow?.CustomTag && targetMalId) {
          const malTable = AnimeManga === "Manga" ? "Manga" : "Anime";
          const malRow = await global.db
            .prepare(
              `SELECT CustomTag FROM ${malTable} WHERE MalID = ? AND CustomTag IS NOT NULL AND CustomTag != ''`,
            )
            .get(String(targetMalId));
          if (malRow && malRow.CustomTag) {
            tagRow = malRow;
          }
        }

        if (tagRow && tagRow.CustomTag) {
          data.CustomTag = tagRow.CustomTag;
        }
      } catch (tagDbErr) {
        logger.error(`Failed to load CustomTag for ${id}: ${tagDbErr.message}`);
      }

      if (data) {
        data.scraper_image = data.image || null;

        if (AnimeManga !== "Movies" && data.malid) {
          try {
            let remoteImg = null;
            if (global.mappingDb && AnimeManga === "Anime") {
              const imgRow = await global.mappingDb
                .prepare("SELECT image_url FROM anime WHERE malid = ?")
                .get(Number(data.malid));
              if (imgRow && imgRow.image_url) {
                remoteImg = imgRow.image_url;
              }
            }
            if (!remoteImg) {
              const listTable =
                AnimeManga === "Anime" ? "MyAnimeList" : "MyMangaList";
              const malRow = await global.db
                .prepare(
                  `SELECT image, main_picture FROM ${listTable} WHERE id = ?`,
                )
                .get(String(data.malid));
              if (malRow) {
                remoteImg = malRow.image || malRow.main_picture;
              }
            }
            if (remoteImg) {
              data.image_url = remoteImg;
              data.image = remoteImg;
              try {
                await global.db
                  .prepare(
                    `UPDATE ${AnimeManga} SET image_url = ? WHERE id = ?`,
                  )
                  .run(remoteImg, id);
              } catch (_) {}
            }
          } catch (_) {}

          const isCjkTitle = (t) => t && !/[a-zA-Z]/.test(t);
          if (
            !data.title ||
            data.title.startsWith("MAL ") ||
            isCjkTitle(data.title)
          ) {
            try {
              const tData = await lookupLocalMediaMeta(AnimeManga, data.malid);
              if (tData && tData.title) {
                data.title = tData.title;
                try {
                  await global.db
                    .prepare(`UPDATE ${AnimeManga} SET title = ? WHERE id = ?`)
                    .run(data.title, id);
                } catch (_) {}
              }
            } catch (_) {}
          }
        }
      }

      if (
        AnimeManga === "Movies" &&
        (!Array.isArray(data.DownloadedEpisodes) ||
          data.DownloadedEpisodes.length === 0 ||
          !data.DownloadedEpisodes.some(
            (x) => typeof x === "string" && x.startsWith("s"),
          ))
      ) {
        try {
          const cfg = await settingfetch();
          const { paths: libPaths } = getEffectiveLibraryPaths(AnimeManga, cfg);
          const candidates = [];
          if (data.folder_name) {
            const cleanFolder = String(data.folder_name)
              .replace(/[/\\]Season\s*\d+.*$/i, "")
              .trim();
            if (cleanFolder && cleanFolder !== data.folder_name)
              candidates.push(cleanFolder);
            candidates.push(data.folder_name);
          }
          if (data.title) candidates.push(sanitizeFolderName(data.title));
          if (data.id) {
            candidates.push(String(data.id));
            candidates.push(sanitizeFolderName(String(data.id)));
          }
          if (id) {
            candidates.push(String(id));
            candidates.push(sanitizeFolderName(String(id)));
          }

          let matchedFolderPath = null;
          for (const baseDir of libPaths) {
            for (const cand of candidates) {
              if (!cand) continue;
              let fp = path.join(baseDir, AnimeManga, cand);
              if (
                AnimeManga === "Movies" &&
                !fs.existsSync(fp) &&
                fs.existsSync(path.join(baseDir, "MoviesSeries", cand))
              ) {
                fp = path.join(baseDir, "MoviesSeries", cand);
              }
              if (
                !fs.existsSync(fp) &&
                fs.existsSync(path.join(baseDir, cand))
              ) {
                fp = path.join(baseDir, cand);
              }
              if (fs.existsSync(fp)) {
                matchedFolderPath = fp;
                break;
              }
            }
            if (matchedFolderPath) break;
          }

          if (matchedFolderPath) {
            const filesAndFolders = await fs.promises.readdir(
              matchedFolderPath,
              { withFileTypes: true },
            );
            const scanned = [];
            for (const f of filesAndFolders) {
              if (
                f.isFile() &&
                isVideoFile(f.name) &&
                !f.name.startsWith(".") &&
                !f.name.includes(".temp")
              ) {
                const sMatch = f.name.match(
                  /\bS(\d{1,3})E(?:p)?(\d+(?:\.\d+)?)/i,
                );
                if (sMatch) {
                  scanned.push(
                    `s${parseInt(sMatch[1], 10)}_e${parseFloat(sMatch[2])}`,
                  );
                } else {
                  const num = getEpisodeNumberFromFilename(f.name);
                  if (num !== null && !isNaN(num)) scanned.push(num);
                }
              }
            }

            const seasonDirs = filesAndFolders.filter(
              (f) => f.isDirectory() && SEASON_FOLDER_RE.test(f.name),
            );
            for (const sDir of seasonDirs) {
              try {
                const sMatch = sDir.name.match(/\d+/);
                const seasonNum = sMatch ? parseInt(sMatch[0], 10) : 1;
                const sDirPath = path.join(matchedFolderPath, sDir.name);
                const sFiles = await fs.promises.readdir(sDirPath, {
                  withFileTypes: true,
                });
                for (const sf of sFiles) {
                  if (
                    sf.isFile() &&
                    isVideoFile(sf.name) &&
                    !sf.name.startsWith(".") &&
                    !sf.name.includes(".temp")
                  ) {
                    const epNum = getEpisodeNumberFromFilename(sf.name);
                    if (epNum !== null && !isNaN(epNum)) {
                      scanned.push(`s${seasonNum}_e${epNum}`);
                    }
                  }
                }
              } catch (_) {}
            }

            if (
              scanned.length === 0 &&
              filesAndFolders.some(
                (f) =>
                  f.isFile() &&
                  isVideoFile(f.name) &&
                  !f.name.startsWith(".") &&
                  !f.name.includes(".temp"),
              )
            ) {
              scanned.push(1);
            }

            if (scanned.length > 0) {
              data.DownloadedEpisodes = Array.from(new Set(scanned));
            }
          }
        } catch (_) {}
      }

      if (
        (!Array.isArray(data.DownloadedEpisodes) ||
          data.DownloadedEpisodes.length === 0) &&
        (AnimeManga === "Anime" || AnimeManga === "Movies")
      ) {
        try {
          const dlCheck = await FindMapping(
            AnimeManga,
            data.id || id,
            data.malid || null,
            getEffectiveLibraryPaths(AnimeManga, setting).paths,
          );
          if (
            dlCheck &&
            Array.isArray(dlCheck.DownloadedEpisodes) &&
            dlCheck.DownloadedEpisodes.length > 0
          ) {
            data.DownloadedEpisodes = dlCheck.DownloadedEpisodes;
          }
        } catch (_) {}
      } else if (
        (!Array.isArray(data.DownloadedChapters) ||
          data.DownloadedChapters.length === 0) &&
        AnimeManga === "Manga"
      ) {
        try {
          const dlCheck = await FindMapping(
            AnimeManga,
            data.id || id,
            data.malid || null,
            getEffectiveLibraryPaths("Manga", setting).paths,
          );
          if (
            dlCheck &&
            Array.isArray(dlCheck.DownloadedChapters) &&
            dlCheck.DownloadedChapters.length > 0
          ) {
            data.DownloadedChapters = dlCheck.DownloadedChapters;
          }
        } catch (_) {}
      }

      if (!data?.id) throw new Error(`No ${AnimeManga} Found with id '${id}'`);
      return res.json(data);
    } catch (err) {
      logger.error(
        `Failed To Fetch ${LocalMalProvider} ${AnimeManga} with AnimeID : '${id}'`,
      );
      logger.error(`Error message: ${err.message}`);
      logger.error(`Stack trace: ${err.stack}`);
      let localTag = data?.CustomTag || "";
      if (!localTag) {
        try {
          const validTable =
            AnimeManga === "Movies"
              ? "Movies"
              : AnimeManga === "Manga"
                ? "Manga"
                : "Anime";
          const row = await global.db
            .prepare(`SELECT CustomTag FROM ${validTable} WHERE id = ?`)
            .get(id);
          if (row) localTag = row.CustomTag || "";
        } catch (_) {}
      }
      return res.json({
        error: true,
        message: err?.message,
        CustomTag: localTag,
      });
    }
  },
);

// Fetches Anime Episodes, Movies/Series Episodes, or Manga Chapters
router.post("/api/info/items", async (req, res) => {
  let { id, page, provider, type } = req.body;
  page = parseInt(page ?? 1);
  const isVideo = type === "Anime" || type === "Movies";
  const isAnime = type === "Anime";
  const fetchFunction =
    type === "Movies"
      ? async (providerObj, itemId) => {
          const info = await movieInfo(providerObj, null, itemId);
          return {
            episodes: info?.episodes || [],
            isSingleMovie: Boolean(info?.isSingleMovie),
          };
        }
      : isAnime
        ? fetchEpisode
        : fetchChapters;
  const errorName = isVideo ? "Episodes" : "Chapters";

  if (global.db && id) {
    try {
      const table = type === "Movies" ? "Movies" : isAnime ? "Anime" : "Manga";
      const exists = await global.db
        .prepare(`SELECT id FROM ${table} WHERE id = ?`)
        .get(id);
      if (!exists) {
        const histTable =
          type === "Movies"
            ? "SeriesMovieWatchHistory"
            : isAnime
              ? "WatchHistory"
              : "ReadHistory";
        const idCol =
          type === "Movies" ? "movie_id" : isAnime ? "anime_id" : "manga_id";
        const titleCol =
          type === "Movies" ? "title" : isAnime ? "anime_title" : "manga_title";
        const hist = await global.db
          .prepare(
            `SELECT ${titleCol} FROM ${histTable} WHERE ${idCol} = ? LIMIT 1`,
          )
          .get(id);
        if (hist && hist[titleCol]) {
          const actual = await global.db
            .prepare(
              `SELECT id FROM ${table} WHERE LOWER(title) = LOWER(?) LIMIT 1`,
            )
            .get(hist[titleCol]);
          if (actual && actual.id) id = actual.id;
        }
      }
    } catch (_) {}
  }

  try {
    if (isNaN(page)) throw new Error(`invalid Page '${page}'`);
    if (!id) throw new Error("ID is Missing");

    if (provider !== "local source") {
      const providerObj = await providerFetch(type, provider ?? null);
      let data = null;
      try {
        data = await fetchFunction(providerObj, id, page);
        if (
          isAnime &&
          typeof providerObj?.healId === "function" &&
          page === 1 &&
          (!data?.episodes || data.episodes.length === 0)
        ) {
          const emptyErr = new Error(
            `${providerObj.name || "Provider"} returned 404 or empty episodes`,
          );
          emptyErr.status = 404;
          throw emptyErr;
        }
      } catch (fetchErr) {
        if (
          isAnime &&
          typeof providerObj?.healId === "function" &&
          (fetchErr?.response?.status === 404 ||
            fetchErr?.status === 404 ||
            fetchErr?.message?.includes("404"))
        ) {
          let animeTitle = null;
          let animeFolderName = null;
          let animeMalId = null;
          if (global.db) {
            try {
              const aRow = await global.db
                .prepare(
                  "SELECT title, folder_name, MalID FROM Anime WHERE id = ? OR id LIKE ?",
                )
                .get(id, `${id}-%`);
              if (aRow) {
                animeTitle = aRow.title;
                animeFolderName = aRow.folder_name;
                animeMalId = aRow.MalID;
              }
            } catch (_) {}
          }
          if (!animeTitle && global.db) {
            try {
              const whRow = await global.db
                .prepare(
                  "SELECT anime_title FROM WatchHistory WHERE anime_id = ? OR anime_id LIKE ? LIMIT 1",
                )
                .get(id, `${id}-%`);
              if (whRow?.anime_title) {
                animeTitle = whRow.anime_title;
              }
            } catch (_) {}
          }
          const healedId = await healProviderId(providerObj, {
            oldId: id,
            title: animeTitle,
            folderName: animeFolderName,
            malid: animeMalId,
          });
          if (healedId) {
            logger.info(
              `[api/info/items] Retrying episode fetch with healed id: ${id} -> ${healedId}`,
            );
            data = await fetchFunction(providerObj, healedId, page);
          } else {
            throw fetchErr;
          }
        } else {
          throw fetchErr;
        }
      }
      if (!data) throw new Error(`No ${errorName} Found`);
      if (data.hasNextPage === undefined && data.totalPages !== undefined) {
        data.hasNextPage = page < data.totalPages;
      }

      try {
        const setting = await settingfetch();
        const dlCheck = await FindMapping(
          type,
          id,
          null,
          getEffectiveLibraryPaths(type, setting).paths,
        );
        if (isVideo && dlCheck && Array.isArray(dlCheck.DownloadedEpisodes)) {
          data.DownloadedEpisodes = dlCheck.DownloadedEpisodes;
        } else if (
          !isVideo &&
          dlCheck &&
          Array.isArray(dlCheck.DownloadedChapters)
        ) {
          data.DownloadedChapters = dlCheck.DownloadedChapters;
        }
      } catch (_) {}

      return res.json(data);
    } else {
      return res.json({});
    }
  } catch (err) {
    logger.error(`Error Fetching '${id}' ${errorName} page : ${page}:`);
    logger.error(`Error message: ${err.message}`);
    logger.error(`Stack trace: ${err.stack}`);
    return res.json({ error: true, message: err?.message });
  }
});

// Play Video From m3u8 url
router.post("/api/watch", async (req, res) => {
  let { ep, epNum, Downloaded, provider = null, subdub, type } = req.body;
  try {
    if (!Downloaded) {
      if (!ep) throw new Error("Episode ID Not Found");
      const isMovieEp =
        typeof ep === "string" &&
        (ep.startsWith("tv:") || ep.startsWith("movie:"));
      const isMovieProv = isMovieProvider(provider);
      const isMovie = type === "Movies" || isMovieEp || isMovieProv;
      const mediaType = isMovie
        ? "Movies"
        : type === "Manga"
          ? "Manga"
          : "Anime";
      const safeProvider =
        mediaType === "Movies" && !isMovieProv ? null : provider;
      const Animeprovider = await providerFetch(mediaType, safeProvider);
      let sourcesArray =
        mediaType === "Movies"
          ? await fetchMovieSources(Animeprovider, ep, subdub)
          : await fetchEpisodeSources(Animeprovider, ep, subdub);

      if (sourcesArray) {
        const prefSubDub = subdub || "sub";
        let rawSources = [];
        if (
          prefSubDub &&
          Array.isArray(sourcesArray[prefSubDub]?.sources) &&
          sourcesArray[prefSubDub].sources.length > 0
        ) {
          rawSources = sourcesArray[prefSubDub].sources;
        } else if (
          prefSubDub &&
          Array.isArray(sourcesArray[prefSubDub]) &&
          sourcesArray[prefSubDub].length > 0
        ) {
          rawSources = sourcesArray[prefSubDub];
        } else if (
          Array.isArray(sourcesArray.sources) &&
          sourcesArray.sources.length > 0
        ) {
          rawSources = sourcesArray.sources;
        } else {
          const subSrcs = Array.isArray(sourcesArray.sub?.sources)
            ? sourcesArray.sub.sources
            : Array.isArray(sourcesArray.sub)
              ? sourcesArray.sub
              : [];
          const dubSrcs = Array.isArray(sourcesArray.dub?.sources)
            ? sourcesArray.dub.sources
            : Array.isArray(sourcesArray.dub)
              ? sourcesArray.dub
              : [];
          const hsubSrcs = Array.isArray(sourcesArray.hsub?.sources)
            ? sourcesArray.hsub.sources
            : Array.isArray(sourcesArray.hsub)
              ? sourcesArray.hsub
              : [];

          rawSources = [...subSrcs, ...dubSrcs, ...hsubSrcs];
        }

        // The episode has none of the user's dub languages: nothing, rather than another language
        if (Array.isArray(sourcesArray.dubLanguages) && !sourcesArray.dubLanguage) {
          rawSources = [];
        }

        const isHSub = (s) =>
          s.isHsub ||
          s.type === "hsub" ||
          s.quality?.toLowerCase().includes("hsub");
        const isDub = (s) =>
          s.isDub ||
          s.type === "dub" ||
          s.quality?.toLowerCase().includes("dub");

        let mainSources = rawSources;
        if (prefSubDub === "sub") {
          const cleanSub = rawSources.filter((s) => !isHSub(s) && !isDub(s));
          if (cleanSub.length > 0) mainSources = cleanSub;
        } else if (prefSubDub === "hsub") {
          const cleanHsub = rawSources.filter((s) => isHSub(s));
          if (cleanHsub.length > 0) mainSources = cleanHsub;
        } else if (prefSubDub === "dub") {
          const cleanDub = rawSources.filter((s) => isDub(s));
          if (cleanDub.length > 0) mainSources = cleanDub;
        }

        const rawSubtitles =
          prefSubDub === "hsub"
            ? []
            : Array.isArray(sourcesArray.subtitles)
              ? sourcesArray.subtitles
              : [];

        const formattedSubtitles = rawSubtitles.map((s) => {
          const label = s?.lang || s?.label || s?.name || "";
          return {
            ...s,
            lang: label,
            label,
          };
        });

        sourcesArray = {
          ...sourcesArray,
          sources: mainSources,
          subtitles: formattedSubtitles,
        };
      }

      res.status(200).json(sourcesArray || { sources: [] });
    } else {
      if (!epNum) throw new Error("Episode Number Not Found");
      if (!ep) throw new Error("Anime ID Not Found");

      const config = await settingfetch();

      let videoData = {
        sources: [],
        subtitles: [],
        intro: null,
      };

      const mediaType = req.body.type === "Movies" ? "Movies" : "Anime";
      const { paths: libPaths } = getEffectiveLibraryPaths(mediaType, config);

      const SourcesData = await getSourceById(
        mediaType,
        libPaths,
        ep,
        epNum,
        subdub,
      );

      if (SourcesData?.filepath) {
        videoData.sources.push({
          url: `/video?path=${encodeURIComponent(SourcesData?.filepath)}`,
          quality: "HD",
          server: "Local",
          provider: "Local",
        });
      }

      if (SourcesData?.subtitleFiles?.length > 0) {
        videoData.subtitles = SourcesData?.subtitleFiles;
      }

      if (SourcesData?.skipTimes) {
        videoData.skipTimes = SourcesData.skipTimes;
      }

      res.status(200).json(videoData);
    }
  } catch (err) {
    logger.error(`Error Fetching M3U8 Playlist`);
    logger.error(`Error message: ${err.message}`);
    logger.error(`Stack trace: ${err.stack}`);
    res.status(200).json({
      sources: [],
    });
  }
});

// The dub language picked on the episode page for these episodes; an empty language goes back to the Settings order
router.post("/api/dub-language/choice", async (req, res) => {
  try {
    const { provider = null, episodeIds = [], language = "" } = req.body || {};
    const Animeprovider = await providerFetch("Anime", provider);
    const name = Animeprovider?.provider_name;
    if (!name) return res.status(400).json({ error: true, message: "Unknown provider" });
    // The same id fetchEpisodeSources looks up: without a -sub/-dub suffix
    for (const id of [].concat(episodeIds).slice(0, 5000)) {
      setEpisodeChoice(name, String(id ?? "").replace(/-(sub|dub|hsub|both)$/, ""), language);
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: true, message: err.message });
  }
});

// The dub language picked for an episode ("" when none), so the episode page shows the real choice
router.get("/api/dub-language/choice", async (req, res) => {
  try {
    const Animeprovider = await providerFetch("Anime", req.query.provider || null);
    const name = Animeprovider?.provider_name;
    const id = String(req.query.episodeId || "").replace(/-(sub|dub|hsub|both)$/, "");
    res.json({ language: name && id ? getEpisodeChoice(name, id) : "" });
  } catch (err) {
    res.status(500).json({ error: true, message: err.message });
  }
});

// Resolve specific server stream on demand (lazy loading)
router.post("/api/watch/server", async (req, res) => {
  let { provider = null, server, type } = req.body;
  try {
    if (!server) throw new Error("Server payload missing");
    const isMovieProv = isMovieProvider(provider);
    const mediaType = type === "Movies" || isMovieProv ? "Movies" : "Anime";
    const safeProvider =
      mediaType === "Movies" && !isMovieProv ? null : provider;
    const Animeprovider = await providerFetch(mediaType, safeProvider);
    const resolved = await processServer(Animeprovider, server);
    if (!resolved) {
      return res.json({ error: true, message: "Failed to resolve server" });
    }
    res.status(200).json(resolved);
  } catch (err) {
    logger.error(`Error resolving server stream: ${err.message}`);
    res.status(500).json({ error: true, message: err.message });
  }
});

const ALLOWED_SUBTITLE_EXTENSIONS = new Set([
  ".vtt",
  ".srt",
  ".ass",
  ".ssa",
  ".sub",
]);

const ALLOWED_VIDEO_EXTENSIONS = new Set([
  ".mp4",
  ".mkv",
  ".webm",
  ".avi",
  ".mov",
  ".ts",
  ".m4v",
  ".flv",
]);

async function getAllowedMediaBases() {
  const allowedBases = new Set();

  try {
    const userData = getUserDataPath();
    if (userData) {
      allowedBases.add(path.resolve(userData));
      try {
        allowedBases.add(fs.realpathSync(userData));
      } catch (_) {}
    }
  } catch (_) {}

  try {
    const dlFolder = getDownloadsFolder();
    if (dlFolder) {
      allowedBases.add(path.resolve(dlFolder));
      try {
        allowedBases.add(fs.realpathSync(dlFolder));
      } catch (_) {}
    }
  } catch (_) {}

  try {
    const config = await settingfetch();
    const extraSources = await require("../utils/Metadata")
      .getLibraryFolderSources()
      .catch(() => []);
    for (const loc of [
      config?.CustomDownloadLocationAnime,
      config?.CustomDownloadLocationManga,
      config?.CustomDownloadLocationMovies,
      ...(Array.isArray(config?.LibraryPathsAnime)
        ? config.LibraryPathsAnime
        : []),
      ...(Array.isArray(config?.LibraryPathsManga)
        ? config.LibraryPathsManga
        : []),
      ...(Array.isArray(config?.LibraryPathsMovies)
        ? config.LibraryPathsMovies
        : []),
      ...extraSources.map((s) => s.path),
    ]) {
      if (loc && typeof loc === "string") {
        allowedBases.add(path.resolve(loc));
        try {
          allowedBases.add(fs.realpathSync(loc));
        } catch (_) {}
      }
    }
  } catch (_) {}

  return Array.from(allowedBases);
}

function isPathInsideBases(targetPath, allowedBases) {
  return allowedBases.some(
    (base) => targetPath === base || targetPath.startsWith(base + path.sep),
  );
}

// Play Video From Local Source
router.get("/video", async (req, res) => {
  try {
    let filePath = req.query.path;
    if (!filePath) return res.status(400).send("No file path provided");

    filePath = decodeURIComponent(filePath);

    const ext = path.extname(filePath).toLowerCase();
    if (!ALLOWED_VIDEO_EXTENSIONS.has(ext)) {
      return res.status(400).send("Invalid video file format");
    }

    let resolvedPath;
    try {
      resolvedPath = fs.realpathSync(path.resolve(filePath));
    } catch (_) {
      return res.status(404).send("File not found");
    }

    const allowedBases = await getAllowedMediaBases();
    if (!isPathInsideBases(resolvedPath, allowedBases)) {
      return res.status(403).send("Access denied");
    }

    if (!fs.existsSync(resolvedPath)) {
      return res.status(404).send("File not found");
    }

    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Accept-Ranges", "bytes");

    const stat = fs.statSync(resolvedPath);
    const fileSize = stat.size;
    const range = req.headers.range;

    const contentType = ext === ".ts" ? "video/mp2t" : "video/mp4";

    if (range) {
      const parts = range.replace(/bytes=/, "").split("-");
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;

      if (start >= fileSize || end >= fileSize) {
        res.status(416).send("Requested range not satisfiable");
        return;
      }

      const chunkSize = end - start + 1;
      const fileStream = fs.createReadStream(resolvedPath, { start, end });

      res.writeHead(206, {
        "Content-Range": `bytes ${start}-${end}/${fileSize}`,
        "Accept-Ranges": "bytes",
        "Content-Length": chunkSize,
        "Content-Type": contentType,
      });

      if (req.method === "HEAD") {
        return res.end();
      }
      fileStream.pipe(res);
    } else {
      res.writeHead(200, {
        "Content-Length": fileSize,
        "Content-Type": contentType,
        "Accept-Ranges": "bytes",
      });

      if (req.method === "HEAD") {
        return res.end();
      }
      fs.createReadStream(resolvedPath).pipe(res);
    }
  } catch (err) {
    console.error("Error streaming video:", err);
    res.status(500).send("Internal Server Error");
  }
});

// Serve Local Subtitles
router.get("/subtitles", async (req, res) => {
  try {
    let subtitlePath = req.query.file;
    if (!subtitlePath) {
      return res.status(400).json({ error: "Subtitle file path required" });
    }

    subtitlePath = decodeURIComponent(subtitlePath);

    const ext = path.extname(subtitlePath).toLowerCase();
    if (!ALLOWED_SUBTITLE_EXTENSIONS.has(ext)) {
      return res.status(400).json({ error: "Invalid subtitle file format" });
    }

    let resolvedPath;
    try {
      resolvedPath = fs.realpathSync(path.resolve(subtitlePath));
    } catch (_) {
      return res.status(404).json({ error: "Subtitle file not found" });
    }

    const allowedBases = await getAllowedMediaBases();
    if (!isPathInsideBases(resolvedPath, allowedBases)) {
      return res.status(403).json({ error: "Access denied" });
    }

    if (!fs.existsSync(resolvedPath)) {
      return res.status(404).json({ error: "Subtitle file not found" });
    }

    const mimeType = ext === ".srt" ? "application/x-subrip" : "text/vtt";
    res.setHeader("Content-Type", mimeType);
    return res.sendFile(resolvedPath, { dotfiles: "deny" });
  } catch (err) {
    console.error("Error serving subtitle:", err);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

// Fetch Manga Chapter
router.post("/api/read", async (req, res) => {
  const { chapterID, Downloaded = false, MangaID, provider = null } = req.body;
  try {
    if (!chapterID) throw new Error("Chapter ID is missing");

    let isLocal = Downloaded === true || Downloaded === "true";
    let SourcesData = null;
    const config = await settingfetch();

    if (isLocal && MangaID) {
      try {
        SourcesData = await getSourceById(
          "Manga",
          getEffectiveLibraryPaths("Manga", config).paths,
          MangaID,
          chapterID,
        );
      } catch (e) {}
    }

    if (isLocal) {
      if (SourcesData?.filepath && fs.existsSync(SourcesData.filepath)) {
        const zipData = await fs.promises.readFile(SourcesData.filepath);
        const zip = await JSZip.loadAsync(zipData);

        const pages = await Promise.all(
          Object.keys(zip.files)
            .filter((file) => file.match(/^\d+\./))
            .sort((a, b) => parseInt(a) - parseInt(b))
            .map(async (file) => ({
              page: parseInt(file),
              img: `data:image/jpeg;base64,${await zip
                .file(file)
                .async("base64")}`,
            })),
        );
        return res.json(pages);
      } else {
        throw new Error("Chapter Not Found In Downloads!");
      }
    } else {
      const providerObj = await providerFetch("Manga", provider);
      const chapters = await MangaChapterFetch(providerObj, chapterID);
      return res.status(200).json(chapters);
    }
  } catch (err) {
    logger.error(`Failed To Fetch Manga Chapters`);
    logger.error(`Error message: ${err.message}`);
    logger.error(`Stack trace: ${err.stack}`);
    res.status(200).json([]);
  }
});

const inFlightImageFetches = new Map();
const failedImageUrls = new Map();
const reportedBrokenImages = new Set();

function get404PlaceholderPath() {
  const candidates = [
    path.join(__dirname, "../../gui/public/images/image-404.png"),
    path.join(__dirname, "../../gui/dist/images/image-404.png"),
    path.join(process.cwd(), "gui/public/images/image-404.png"),
    path.join(process.cwd(), "gui/dist/images/image-404.png"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

// Proxy for Images
router.get("/api/image", async (req, res) => {
  let decodedUrl = "";
  try {
    const imageUrl = req.query.url;
    if (!imageUrl) {
      return res.status(400).send("Missing image url");
    }

    decodedUrl = decodeURIComponent(imageUrl).trim();
    if (decodedUrl.startsWith("//")) {
      decodedUrl = "https:" + decodedUrl;
    }

    const failedTime = failedImageUrls.get(decodedUrl);
    if (failedTime && Date.now() - failedTime < 86400000) {
      const p404 = get404PlaceholderPath();
      if (p404) {
        res.setHeader("Content-Type", "image/png");
        res.setHeader("Cache-Control", "public, max-age=86400");
        return res.sendFile(p404);
      }
      return res.status(404).send("Image not found");
    }

    if (decodedUrl.startsWith("file://") || decodedUrl.startsWith("/")) {
      const filePath = decodedUrl.startsWith("file://")
        ? decodedUrl.slice(7)
        : decodedUrl;
      if (fs.existsSync(filePath)) {
        res.setHeader("Content-Type", "image/jpeg");
        res.setHeader("Cache-Control", "public, max-age=86400");
        return res.sendFile(filePath, { dotfiles: "allow" });
      } else {
        return res.status(404).send("Local file not found");
      }
    }

    try {
      const libPath = ImageCacheManager.getLibraryImagePath(decodedUrl);
      if (libPath) {
        let contentType = "image/jpeg";
        if (libPath.endsWith(".png")) contentType = "image/png";
        else if (libPath.endsWith(".gif")) contentType = "image/gif";
        else if (libPath.endsWith(".webp")) contentType = "image/webp";

        res.setHeader("Content-Type", contentType);
        res.setHeader("Cache-Control", "public, max-age=86400");
        return res.sendFile(libPath, { dotfiles: "allow" });
      }

      const cached = queryOne("SELECT filename FROM ImageCache WHERE url = ?", [
        decodedUrl,
      ]);
      const cacheDir = ImageCacheManager.getImageCacheDir();
      if (
        cached &&
        cached.filename &&
        fs.existsSync(path.join(cacheDir, cached.filename))
      ) {
        run("UPDATE ImageCache SET last_accessed = ? WHERE url = ?", [
          Date.now(),
          decodedUrl,
        ]);

        let contentType = "image/jpeg";
        if (cached.filename.endsWith(".png")) contentType = "image/png";
        else if (cached.filename.endsWith(".gif")) contentType = "image/gif";
        else if (cached.filename.endsWith(".webp")) contentType = "image/webp";

        res.setHeader("Content-Type", contentType);
        res.setHeader("Cache-Control", "public, max-age=86400");
        return res.sendFile(path.join(cacheDir, cached.filename), {
          dotfiles: "allow",
        });
      }
    } catch (cacheErr) {
      logger.error("Error reading from image cache: " + cacheErr.message);
    }

    async function fetchImageBuffer(url) {
      const resolvedHeaders = getHeaders(url);
      const hubHeaders = String(url || "").includes(
        "strawverse.theyogmehta.online/api/extensions/",
      )
        ? { "x-strawverse-client": "StrawVerse-App" }
        : {};
      const options = {
        responseType: "arraybuffer",
        skipBypass: true,
        timeout: 12000,
        headers: {
          ...resolvedHeaders,
          ...hubHeaders,
          Accept:
            resolvedHeaders.Accept ||
            "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
        },
      };

      try {
        const response = await global.axios.get(url, options);
        const buf = Buffer.isBuffer(response.data)
          ? response.data
          : Buffer.from(response.data);
        const ct = response.headers["content-type"] || "image/jpeg";
        return { buffer: buf, contentType: ct };
      } catch (err) {
        const isCfChallenge =
          err?.response &&
          (err.response.status === 403 || err.response.status === 503);
        if (isCfChallenge && global.scrapperFetchDataUrl) {
          try {
            const dataUrl = await global.scrapperFetchDataUrl(url);
            if (dataUrl && dataUrl.startsWith("data:")) {
              const matches = dataUrl.match(
                /^data:(image\/[a-zA-Z0-9+-]+);base64,(.+)$/,
              );
              if (matches) {
                return {
                  contentType: matches[1],
                  buffer: Buffer.from(matches[2], "base64"),
                };
              }
            }
          } catch (scrapperErr) {
            console.error(
              "scrapperFetchDataUrl failed for image:",
              scrapperErr.message,
            );
          }
        }
        throw err;
      }
    }

    let fetchPromise = inFlightImageFetches.get(decodedUrl);
    if (!fetchPromise) {
      fetchPromise = fetchImageBuffer(decodedUrl).finally(() => {
        inFlightImageFetches.delete(decodedUrl);
      });
      inFlightImageFetches.set(decodedUrl, fetchPromise);
    }

    const { buffer: imageBuffer, contentType } = await fetchPromise;

    if (imageBuffer) {
      try {
        ImageCacheManager.cacheImage(decodedUrl, imageBuffer).catch(() => {});
      } catch (_) {}

      res.setHeader("Content-Type", contentType);
      res.setHeader("Cache-Control", "public, max-age=86400");
      return res.send(imageBuffer);
    }
    res.status(500).send("Failed to load image");
  } catch (err) {
    const is404 =
      err?.response &&
      (err.response.status === 404 || err.response.status === 410);

    if (is404) {
      failedImageUrls.set(decodedUrl, Date.now());

      if (
        decodedUrl.includes("myanimelist.net") &&
        !reportedBrokenImages.has(decodedUrl)
      ) {
        reportedBrokenImages.add(decodedUrl);

        let malid = req.query.malid ? parseInt(req.query.malid, 10) : null;
        let title = req.query.title ? String(req.query.title) : null;
        let mediaType = req.query.type;
        if (!mediaType) {
          if (
            decodedUrl.includes("/images/manga/") ||
            decodedUrl.includes("/manga/")
          ) {
            mediaType = "manga";
          } else if (
            decodedUrl.includes("/images/anime/") ||
            decodedUrl.includes("/anime/")
          ) {
            mediaType = "anime";
          } else {
            mediaType = "anime";
          }
        }

        if (!malid && global.mappingDb) {
          try {
            const aRow = global.mappingDb
              .prepare(
                "SELECT malid, title FROM anime WHERE image_url = ? LIMIT 1",
              )
              .get(decodedUrl);
            if (aRow) {
              malid = aRow.malid;
              title = title || aRow.title;
              mediaType = "anime";
            } else {
              const mRow = global.mappingDb
                .prepare(
                  "SELECT malid, title FROM manga WHERE image_url = ? LIMIT 1",
                )
                .get(decodedUrl);
              if (mRow) {
                malid = mRow.malid;
                title = title || mRow.title;
                mediaType = "manga";
              }
            }
          } catch (_) {}
        }

        // Ask server for updated image URL (returns immediately if DB already has a newer URL, or auto-heals)
        try {
          const { sendWsRpc } = require("../utils/wsClient");
          const rpcRes = await sendWsRpc(
            "mal_broken_image",
            {
              malid,
              url: decodedUrl,
              title,
              type: mediaType,
            },
            5000,
          );
          const healedUrl = rpcRes?.data?.image_url;
          if (
            healedUrl &&
            typeof healedUrl === "string" &&
            healedUrl !== decodedUrl
          ) {
            if (global.mappingDb && malid) {
              try {
                const tbl = mediaType === "manga" ? "manga" : "anime";
                await global.mappingDb
                  .prepare(`UPDATE ${tbl} SET image_url = ? WHERE malid = ?`)
                  .run(healedUrl, malid);
              } catch (_) {}
            }
            return res.redirect(302, healedUrl);
          }
        } catch (rErr) {
          logger.debug(`Failed to report broken MAL image: ${rErr.message}`);
        }
      }

      const p404 = get404PlaceholderPath();
      if (p404) {
        res.setHeader("Content-Type", "image/png");
        res.setHeader("Cache-Control", "public, max-age=86400");
        return res.sendFile(p404);
      }
    }

    console.error("Image proxy fetch failed:", err.message);
    res.status(500).send("Failed to load image");
  }
});

function fetchViaHttp2(
  targetUrl,
  reqHeaders = {},
  responseType = "text",
  timeoutMs = 15000,
) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(val);
    };

    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch (e) {
      return reject(e);
    }
    if (parsed.protocol !== "https:") {
      return reject(new Error("HTTP/2 fallback requires HTTPS"));
    }

    const http2 = require("http2");
    const client = http2.connect(parsed.origin);
    const timer = setTimeout(() => {
      try {
        client.close();
      } catch (_) {}
      finish(new Error("HTTP/2 request timeout"));
    }, timeoutMs);

    client.on("error", (err) => {
      try {
        client.close();
      } catch (_) {}
      finish(err);
    });

    const h2Headers = {
      ":method": "GET",
      ":path": `${parsed.pathname}${parsed.search || ""}`,
      accept: "*/*",
      "accept-language": "en-US,en;q=0.9",
    };
    for (const [k, v] of Object.entries(reqHeaders || {})) {
      const kl = k.toLowerCase();
      if (
        v &&
        kl !== "host" &&
        kl !== "connection" &&
        kl !== "keep-alive" &&
        kl !== "transfer-encoding" &&
        kl !== "accept-encoding" &&
        !kl.startsWith("sec-")
      ) {
        h2Headers[kl] = String(v);
      }
    }

    const req = client.request(h2Headers);
    let status = 0;
    const resHeaders = {};
    const chunks = [];

    req.on("response", (headers) => {
      status = Number(headers[":status"] || 0);
      for (const [k, v] of Object.entries(headers)) {
        if (!k.startsWith(":")) resHeaders[k.toLowerCase()] = v;
      }
    });
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      try {
        client.close();
      } catch (_) {}
      const buf = Buffer.concat(chunks);
      if (status >= 400 || status === 0) {
        const err = new Error(
          `Request failed with status code ${status || 502}`,
        );
        err.response = {
          status: status || 502,
          headers: resHeaders,
          data: buf.toString("utf8"),
        };
        return finish(err);
      }
      finish(null, {
        status,
        headers: resHeaders,
        data: responseType === "arraybuffer" ? buf : buf.toString("utf8"),
      });
    });
    req.on("error", (err) => {
      try {
        client.close();
      } catch (_) {}
      finish(err);
    });
    req.end();
  });
}

// iOS: an AES-128 key with no IV gets an explicit IV before each segment, as Android's KwikDataSource
// does: the number in a segment-N name, else the segment's media sequence number. Fixes hangs on seek.
function rewriteKwikIv(m3u8Text) {
  const lines = String(m3u8Text).split("\n");
  const out = [];
  let sequence = 0;
  let key = null;
  lines.forEach((line, i) => {
    const t = line.trim();
    const seq = /^#EXT-X-MEDIA-SEQUENCE:(\d+)/.exec(t);
    if (seq) sequence = Number(seq[1]);
    if (t.startsWith("#EXT-X-KEY:")) {
      key = /METHOD=AES-128/.test(t) && !/[:,]IV=/i.test(t) ? t : null;
      if (key) return; // written again before each segment
    } else if (key && t.startsWith("#EXTINF")) {
      let uri = "";
      for (let j = i + 1; j < lines.length && !uri; j++) {
        const next = lines[j].trim();
        if (next && !next.startsWith("#")) uri = next;
      }
      const named = /segment-(\d+)/.exec(uri);
      const iv = Number(named ? named[1] : sequence)
        .toString(16)
        .padStart(32, "0");
      out.push(`${key},IV=0x${iv}`);
    } else if (t && !t.startsWith("#")) {
      sequence++;
    }
    out.push(line);
  });
  return out.join("\n");
}

const jsonList = (text) => {
  try {
    const list = JSON.parse(text);
    return Array.isArray(list) ? list : [];
  } catch (_) {
    return [];
  }
};

// Proxy for m3u8 playlist
router.get("/api/stream/m3u8", async (req, res) => {
  const url = req.query.url;
  const customReferer = req.query.referer;
  if (!url) return res.status(400).send("No URL");
  try {
    if (customReferer && global.setDynamicReferer) {
      global.setDynamicReferer(url, customReferer);
    }
    const reqHeaders = getHeaders(url);
    if (customReferer) {
      reqHeaders.Referer = customReferer;
    }
    let data;
    try {
      const resp = await global.axios.get(url, {
        headers: reqHeaders,
        responseType: "text",
        timeout: 15000,
      });
      data = resp.data;
    } catch (fetchErr) {
      if (
        fetchErr.response &&
        (fetchErr.response.status === 403 || fetchErr.response.status === 503)
      ) {
        let h2Ok = false;
        try {
          const h2Res = await fetchViaHttp2(url, reqHeaders, "text", 15000);
          data = h2Res.data;
          h2Ok = true;
        } catch (_) {}

        if (!h2Ok && global.cloudflarebypass) {
          await global.cloudflarebypass(url, true, customReferer);
          const freshHeaders = getHeaders(url);
          if (customReferer) freshHeaders.Referer = customReferer;
          const retry = await global.axios.get(url, {
            headers: freshHeaders,
            responseType: "text",
            timeout: 15000,
          });
          data = retry.data;
        } else if (!h2Ok) {
          throw fetchErr;
        }
      } else {
        throw fetchErr;
      }
    }
    if (typeof data !== "string" || !data.includes("#EXTM3U")) {
      logger.warn(
        `[Stream Proxy] Upstream returned invalid m3u8 playlist for ${url}`,
      );
      return res
        .status(502)
        .send("Upstream returned invalid playlist manifest");
    }
    // iOS: AVPlayer gets Kwik's IVs spelled out, and side-loaded subtitles (?subs=) as renditions
    const ios = process.platform === "ios";
    if (ios) data = rewriteKwikIv(data);
    const iosSubs = ios ? jsonList(req.query.subs) : [];
    const subOptions = {
      referer: customReferer,
      preferredLanguages: jsonList(req.query.subLangs),
    };
    const base = url.substring(0, url.lastIndexOf("/") + 1);
    const resolveM3u8Uri = (rawUri) => {
      if (!rawUri) return rawUri;
      if (/^https?:\/\//i.test(rawUri)) return rawUri;
      try {
        return new URL(rawUri, url).toString();
      } catch (_) {
        return base + rawUri;
      }
    };
    const refParam = customReferer
      ? `&referer=${encodeURIComponent(customReferer)}`
      : "";
    const segProxy = `http://127.0.0.1:${global.PORT}/api/stream/segment.ts?url=`;
    const m3u8Proxy = `http://127.0.0.1:${global.PORT}/api/stream/m3u8?url=`;

    if (iosSubs.length && !/^\s*#EXT-X-STREAM-INF:/m.test(data)) {
      res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
      return res.send(
        addSubtitleRenditions(
          data,
          iosSubs,
          `http://127.0.0.1:${global.PORT}`,
          {
            ...subOptions,
            variantUri: `${m3u8Proxy}${encodeURIComponent(url)}${refParam}`,
          },
        ),
      );
    }

    const regHost = (targetAbs) => {
      if (
        customReferer &&
        global.setDynamicReferer &&
        targetAbs.startsWith("http")
      ) {
        try {
          global.setDynamicReferer(new URL(targetAbs).hostname, customReferer);
        } catch (_) {}
      }
    };

    let nextIsVariantPlaylist = false;
    const manifest = String(data)
      .split("\n")
      .map((line) => {
        const t = line.trim();
        if (!t) return line;
        if (t.startsWith("#")) {
          if (t.startsWith("#EXT-X-STREAM-INF:")) {
            nextIsVariantPlaylist = true;
          }
          return t.includes('URI="')
            ? t.replace(/URI="([^"]+)"/, (_, u) => {
                const abs = resolveM3u8Uri(u);
                regHost(abs);
                const isSubOrAudio =
                  t.includes("TYPE=SUBTITLES") || t.includes("TYPE=AUDIO");
                const proxy =
                  abs.includes(".m3u8") || isSubOrAudio ? m3u8Proxy : segProxy;
                return `URI="${proxy}${encodeURIComponent(abs)}${refParam}"`;
              })
            : line;
        }

        const isVariant = nextIsVariantPlaylist;
        nextIsVariantPlaylist = false;

        const abs = resolveM3u8Uri(t);
        regHost(abs);
        const proxy = isVariant || abs.includes(".m3u8") ? m3u8Proxy : segProxy;
        return `${proxy}${encodeURIComponent(abs)}${refParam}`;
      })
      .join("\n");

    res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
    res.send(
      iosSubs.length
        ? addSubtitleRenditions(
            manifest,
            iosSubs,
            `http://127.0.0.1:${global.PORT}`,
            subOptions,
          )
        : manifest,
    );
  } catch (err) {
    logger.error(`[StreamProxy] m3u8 error: ${err.message}`);
    res.status(502).send(err.message);
  }
});

// iOS: a side-loaded subtitle as WebVTT (subs.vtt), and as the one-segment playlist an HLS rendition
// needs (subs.m3u8). A subtitle that can't be fetched is an empty track, so it never stops playback.
const subtitleCache = new Map();
function fetchSubtitle(src, referer) {
  const key = `${src}\n${referer || ""}`;
  if (!subtitleCache.has(key)) {
    if (subtitleCache.size >= 8)
      subtitleCache.delete(subtitleCache.keys().next().value);
    const headers = getHeaders(src);
    if (referer) headers.Referer = referer;
    const vtt = global.axios
      .get(src, { headers, responseType: "text", timeout: 15000 })
      .then((resp) => {
        const text = toWebVtt(String(resp.data ?? ""));
        if (!text) throw new Error("not a subtitle file");
        return text;
      });
    vtt.catch(() => subtitleCache.delete(key));
    subtitleCache.set(key, vtt);
  }
  return subtitleCache.get(key);
}

router.get(
  ["/api/stream/subs.m3u8", "/api/stream/subs.vtt"],
  async (req, res) => {
    if (process.platform !== "ios") return res.status(404).send("Not found");
    const { src, referer } = req.query;
    if (typeof src !== "string" || !/^https?:\/\//i.test(src)) {
      return res.status(400).send("No subtitle URL");
    }
    let vtt;
    try {
      vtt = await fetchSubtitle(
        src,
        typeof referer === "string" ? referer : "",
      );
    } catch (err) {
      logger.warn(
        `[StreamProxy] subtitle unavailable: ${err.response?.status || err.code || "not a subtitle"}`,
      );
      vtt = "WEBVTT\n";
    }
    if (req.path.endsWith(".vtt")) {
      res.setHeader("Content-Type", "text/vtt; charset=utf-8");
      return res.send(vtt);
    }
    const refParam =
      typeof referer === "string" && referer
        ? `&referer=${encodeURIComponent(referer)}`
        : "";
    const vttUri = `http://127.0.0.1:${global.PORT}/api/stream/subs.vtt?src=${encodeURIComponent(src)}${refParam}`;
    res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
    res.send(subtitlePlaylist(vttUri, vtt));
  },
);

// Proxy for m3u8 video segment
router.get(
  ["/api/stream/segment", "/api/stream/segment.ts"],
  async (req, res) => {
    const url = req.query.url;
    const customReferer = req.query.referer;
    if (!url) return res.status(400).send("No URL");
    try {
      if (customReferer && global.setDynamicReferer) {
        global.setDynamicReferer(url, customReferer);
      }
      const reqHeaders = getHeaders(url);
      if (customReferer) {
        reqHeaders.Referer = customReferer;
      }

      const isDirectVideo = Boolean(
        url.split("?")[0].match(/\.(mp4|mkv|webm|mov|avi)$/i),
      );

      if (isDirectVideo) {
        if (req.headers.range) {
          reqHeaders.Range = req.headers.range;
        }
        let attempts = 0;
        let resp;
        while (attempts < 2) {
          try {
            resp = await global.axios.get(url, {
              headers: reqHeaders,
              responseType: "stream",
              timeout: 30000,
              validateStatus: (s) => s < 400,
            });
            break;
          } catch (err) {
            attempts++;
            const status = err.response?.status;
            if (
              (status === 403 || status === 503) &&
              attempts < 2 &&
              global.cloudflarebypass
            ) {
              try {
                await global.cloudflarebypass(url, true, customReferer);
                const fresh = getHeaders(url);
                if (customReferer) fresh.Referer = customReferer;
                if (req.headers.range) fresh.Range = req.headers.range;
                Object.assign(reqHeaders, fresh);
              } catch (_) {}
            } else if (attempts >= 2) {
              throw err;
            }
          }
        }

        const status = resp.status || (req.headers.range ? 206 : 200);
        res.status(status);
        const copyHeaders = [
          "content-type",
          "content-length",
          "content-range",
          "accept-ranges",
          "last-modified",
          "etag",
        ];
        copyHeaders.forEach((h) => {
          const val = resp.headers?.[h];
          if (val) res.setHeader(h, val);
        });
        if (!res.getHeader("accept-ranges")) {
          res.setHeader("Accept-Ranges", "bytes");
        }
        if (req.method === "HEAD") {
          return res.end();
        }
        resp.data.pipe(res);
        return;
      }

      let attempts = 0;
      let data, headers;
      while (attempts < 2) {
        try {
          const resp = await global.axios.get(url, {
            headers: reqHeaders,
            responseType: "arraybuffer",
            timeout: 25000,
          });
          data = resp.data;
          headers = resp.headers;
          break;
        } catch (err) {
          attempts++;
          const status = err.response?.status;
          if (status === 429 && attempts < 2) {
            await new Promise((r) => setTimeout(r, 1000));
          } else if ((status === 403 || status === 503) && attempts < 2) {
            let h2Ok = false;
            try {
              const h2Res = await fetchViaHttp2(
                url,
                reqHeaders,
                "arraybuffer",
                10000,
              );
              data = h2Res.data;
              headers = h2Res.headers;
              h2Ok = true;
              break;
            } catch (_) {}
            if (!h2Ok && global.cloudflarebypass) {
              try {
                await global.cloudflarebypass(url, true, customReferer);
                const fresh = getHeaders(url);
                if (customReferer) fresh.Referer = customReferer;
                Object.assign(reqHeaders, fresh);
              } catch (_) {}
            } else if (!h2Ok) {
              throw err;
            }
          } else if (attempts >= 2) {
            throw err;
          }
        }
      }

      if (
        !Buffer.isBuffer(data) &&
        !(data instanceof ArrayBuffer) &&
        !ArrayBuffer.isView(data) &&
        typeof data !== "string"
      ) {
        throw new Error("Invalid binary/stream payload from upstream");
      }
      let buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);

      if (
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
      ) {
        for (let i = 0; i < Math.min(buffer.length - 3, 1024); i++) {
          if (
            buffer[i] === 0x49 &&
            buffer[i + 1] === 0x45 &&
            buffer[i + 2] === 0x4e &&
            buffer[i + 3] === 0x44
          ) {
            buffer = buffer.subarray(i + 8);
            break;
          }
        }
      }

      const ct = headers?.["content-type"] || "application/octet-stream";
      res.setHeader("Content-Type", ct.includes("image") ? "video/mp2t" : ct);

      if (req.headers.range) {
        const match = req.headers.range.match(/bytes=(\d+)-(\d*)/);
        if (match) {
          const start = parseInt(match[1], 10);
          const end = match[2] ? parseInt(match[2], 10) : buffer.length - 1;
          if (start < buffer.length && end >= start) {
            const chunk = buffer.subarray(start, end + 1);
            res.status(206);
            res.setHeader(
              "Content-Range",
              `bytes ${start}-${end}/${buffer.length}`,
            );
            res.setHeader("Content-Length", chunk.length);
            res.setHeader("Accept-Ranges", "bytes");
            return res.send(chunk);
          }
        }
      }

      res.send(buffer);
    } catch (err) {
      logger.error(`[StreamProxy] segment error: ${err.message}`);
      res.status(502).send(err.message);
    }
  },
);

async function linkMediaItem({ oldId, malId, type, title, image }) {
  if (type === "Movies") {
    throw new Error("Movies do not support database mapping or MAL linking");
  }
  const itemType = type || "Anime";
  const malIdStr = malId ? String(malId) : null;

  if (!malIdStr && !oldId) {
    throw new Error("Missing malId or oldId");
  }

  const numMalId = Number(malIdStr);
  let selectedProvider = null;
  let resolvedProviderId = null;

  if (global.mappingDb && numMalId) {
    try {
      const best = await getBestProviderForMalId(numMalId, itemType);
      if (best) {
        selectedProvider = best.provider;
        resolvedProviderId = best.id;
      }
    } catch (err) {
      logger.error(`Error querying mappingDb for link-mapping: ${err.message}`);
    }
  }
  if (!selectedProvider) {
    const setting = await settingfetch().catch(() => ({}));
    selectedProvider =
      itemType === "Anime"
        ? setting?.Animeprovider ||
          Object.keys(global.Anime_providers || {})[0] ||
          "pahe"
        : setting?.Mangaprovider ||
          Object.keys(global.Manga_providers || {})[0] ||
          "weebcentral";
  }

  const finalId = resolvedProviderId || oldId || malIdStr;

  if (numMalId) {
    if (!title) {
      try {
        const tData = await lookupLocalMediaMeta(itemType, numMalId);
        if (tData && tData.title) {
          title = tData.title;
        }
      } catch (_) {}
    }

    if (!image && global.mappingDb) {
      try {
        const imgRow = await global.mappingDb
          .prepare(
            itemType === "Anime"
              ? "SELECT image_url FROM anime WHERE malid = ?"
              : "SELECT image_url FROM manga WHERE malid = ?",
          )
          .get(numMalId);
        if (imgRow && imgRow.image_url) {
          image = imgRow.image_url;
        }
      } catch (_) {}
    }
  }

  const cleanFolder = sanitizeFolderName(title || oldId || finalId);

  if (global.db) {
    try {
      const stmt = global.db.prepare(
        "INSERT OR REPLACE INTO unlinked_mal_ids (id, malid) VALUES (?, ?)",
      );
      if (oldId) await stmt.run(oldId, String(numMalId));
      if (finalId) await stmt.run(finalId, String(numMalId));
      if (cleanFolder) await stmt.run(cleanFolder, String(numMalId));

      const existing = await queryOne(
        `SELECT * FROM ${itemType} WHERE id = ? OR id = ? OR folder_name = ?`,
        [finalId, oldId, cleanFolder],
      );

      if (existing) {
        await run(
          `UPDATE ${itemType} SET id = ?, MalID = ?, provider = ?, title = COALESCE(NULLIF(?, ''), title), image_url = COALESCE(NULLIF(?, ''), image_url), folder_name = COALESCE(NULLIF(folder_name, ''), ?) WHERE id = ? OR id = ? OR folder_name = ?`,
          [
            finalId,
            String(numMalId),
            selectedProvider,
            title || existing.title || "",
            image || existing.image_url || "",
            cleanFolder,
            oldId || finalId,
            finalId,
            cleanFolder,
          ],
        );
      } else {
        await run(
          `INSERT OR REPLACE INTO ${itemType} (id, title, image_url, folder_name, MalID, provider, CustomTag) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            finalId,
            title || finalId,
            image || "",
            cleanFolder,
            String(numMalId),
            selectedProvider,
            JSON.stringify(["downloads"]),
          ],
        );
      }
    } catch (err) {
      logger.error(`Error updating local db in link-mapping: ${err.message}`);
    }
  }

  if (oldId && oldId !== finalId && global.db) {
    try {
      if (itemType === "Anime") {
        await run("UPDATE WatchHistory SET anime_id = ? WHERE anime_id = ?", [
          finalId,
          oldId,
        ]);
        await run("UPDATE SkipTimes SET anime_id = ? WHERE anime_id = ?", [
          finalId,
          oldId,
        ]);
      } else {
        await run("UPDATE ReadHistory SET manga_id = ? WHERE manga_id = ?", [
          finalId,
          oldId,
        ]);
      }
    } catch (_) {}
  }

  if (global.mappingDb && (oldId || finalId)) {
    try {
      const cleanProv = (selectedProvider || "").toLowerCase().split("/").pop();
      await global.mappingDb
        .prepare(
          "DELETE FROM unmapped_items WHERE (id = ? OR id = ?) OR (provider = ? AND id = ?)",
        )
        .run(oldId || "", finalId || "", cleanProv, oldId || finalId);

      if (cleanProv && numMalId) {
        if (cleanProv === "pahe") {
          const isUuid =
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
              String(finalId),
            );
          if (isUuid) {
            await global.mappingDb
              .prepare(
                "INSERT OR REPLACE INTO pahe (id, uuid, malid) VALUES (?, ?, ?)",
              )
              .run(finalId, finalId, numMalId);
          } else {
            await global.mappingDb
              .prepare("INSERT OR REPLACE INTO pahe (id, malid) VALUES (?, ?)")
              .run(finalId, numMalId);
          }
        } else {
          try {
            await global.mappingDb.exec(`
              CREATE TABLE IF NOT EXISTS "${cleanProv}" (
                id TEXT PRIMARY KEY,
                malid INTEGER
              );
            `);
          } catch (_) {}
          await global.mappingDb
            .prepare(
              `INSERT OR REPLACE INTO "${cleanProv}" (id, malid) VALUES (?, ?)`,
            )
            .run(finalId, numMalId);
        }
        const malTable = itemType === "Anime" ? "anime" : "manga";
        await global.mappingDb
          .prepare(`UPDATE ${malTable} SET has_mapping = 1 WHERE malid = ?`)
          .run(numMalId);
      }
    } catch (_) {}
  }

  const linkedProviders = await getLinkedProvidersForMalId(numMalId, itemType, {
    currentProvider: selectedProvider,
    currentId: finalId,
    title: title || "",
    installedOnly: true,
  });

  const details = {
    id: finalId,
    dataId: oldId,
    malid: numMalId,
    title: title || finalId,
    image: image || "",
    image_url: image || "",
    provider: selectedProvider,
    linkedProviders,
    CustomTag: JSON.stringify(["downloads"]),
  };

  return {
    success: true,
    newId: finalId,
    provider: selectedProvider,
    details,
  };
}

// Handles linking local downloaded entries to provider mappings
router.post(
  ["/api/local/link-mapping", "/api/mapping/link-item"],
  async (req, res) => {
    try {
      const result = await linkMediaItem(req.body);
      return res.json(result);
    } catch (err) {
      logger.error(`Failed to link item: ${err.message}`);
      const isClientError = err.message && err.message.startsWith("Missing");
      return res.status(isClientError ? 400 : 500).json({ error: err.message });
    }
  },
);

// Resolve a Movie/Series on a target installed Movies extension
router.post("/api/movies/resolve-provider", async (req, res) => {
  try {
    const {
      targetProvider,
      title,
      year = null,
      mediaType = null,
      query = null,
    } = req.body || {};

    if (
      typeof targetProvider !== "string" ||
      !targetProvider.trim() ||
      targetProvider.length > 512
    ) {
      return res.status(400).json({ error: "Invalid targetProvider" });
    }

    const searchTitle =
      typeof query === "string" && query.trim()
        ? query.trim()
        : typeof title === "string"
          ? title.trim()
          : "";
    if (!searchTitle || searchTitle.length > 200) {
      return res
        .status(400)
        .json({ error: "Missing or invalid title/query (1-200 chars)" });
    }

    const installed = global.Movies_providers || {};
    const canonicalName = Object.keys(installed).find(
      (k) =>
        k === targetProvider.trim() ||
        k.toLowerCase() === targetProvider.trim().toLowerCase(),
    );
    if (!canonicalName) {
      return res.status(400).json({
        error: `Movies extension '${targetProvider}' is not installed`,
      });
    }

    const provObj = await providerFetch("Movies", canonicalName);
    const searchPromise = movieSearch(provObj, searchTitle, {});
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(
        () => reject(new Error(`Timed out searching ${canonicalName}`)),
        15000,
      ),
    );
    const raw = await Promise.race([searchPromise, timeoutPromise]);
    const rawResults = Array.isArray(raw?.results)
      ? raw.results
      : Array.isArray(raw)
        ? raw
        : [];

    const isManualQuery = typeof query === "string" && query.trim().length > 0;
    const ranked = rankMovieCandidates(
      {
        title:
          typeof title === "string" && title.trim()
            ? title.trim()
            : searchTitle,
        year,
        mediaType,
      },
      rawResults,
      isManualQuery,
    );

    return res.json({
      success: true,
      targetProvider: canonicalName,
      ...ranked,
    });
  } catch (err) {
    const errMsg = err?.message || "";
    if (/no (movies|series|results).*found/i.test(errMsg)) {
      logger.info(
        `[/api/movies/resolve-provider] No matches found: ${errMsg}`,
      );
      return res.json({
        success: true,
        targetProvider: req.body?.targetProvider || null,
        confidence: "none",
        match: null,
        candidates: [],
      });
    }
    logger.error(`Error in /api/movies/resolve-provider: ${errMsg}`);
    return res.status(502).json({
      success: false,
      error: errMsg || "Failed to search target extension",
    });
  }
});

// Asynchronous rich metadata & trailer enrichment for Anime and Movies/Series
router.get("/api/media/enrichment", async (req, res) => {
  try {
    const rawType = typeof req.query.type === "string" ? req.query.type.trim() : "";
    if (rawType !== "Anime" && rawType !== "Movies") {
      return res.status(400).json({ error: "Invalid type; must be 'Anime' or 'Movies'" });
    }

    const rawTitle = typeof req.query.title === "string" ? req.query.title.trim() : "";
    if (!rawTitle || rawTitle.length > 200) {
      return res.status(400).json({ error: "Missing or invalid title (1-200 chars)" });
    }

    const rawId = typeof req.query.id === "string" ? req.query.id.trim() : "";
    if (rawId.length > 512) {
      return res.status(400).json({ error: "Invalid id parameter" });
    }

    const rawMalId = req.query.malId;
    if (rawMalId !== undefined && rawMalId !== "") {
      const parsedMal = Number(rawMalId);
      if (!Number.isInteger(parsedMal) || parsedMal <= 0 || parsedMal > 99999999) {
        return res.status(400).json({ error: "Invalid malId parameter" });
      }
    }

    const rawMediaType =
      typeof req.query.mediaType === "string" ? req.query.mediaType.trim().toLowerCase() : "";
    if (rawMediaType && !["movie", "tv", "series", "film", "show"].includes(rawMediaType)) {
      return res.status(400).json({ error: "Invalid mediaType parameter" });
    }

    const result = await getMediaEnrichment({
      type: rawType,
      title: rawTitle,
      id: rawId,
      malId: rawMalId,
      year: typeof req.query.year === "string" ? req.query.year.trim() : undefined,
      mediaType: rawMediaType || undefined,
      forceRefresh: req.query.forceRefresh === "1" || req.query.forceRefresh === "true",
    });

    return res.json(result);
  } catch (err) {
    logger.warn(`[api/media/enrichment] Unexpected error: ${err.message}`);
    return res.json({
      found: false,
      cached: false,
      source: "none",
      rating: null,
      runtime: null,
      status: null,
      releaseYear: null,
      directors: [],
      studios: [],
      cast: [],
      trailers: [],
      externalUrls: {},
    });
  }
});

router.get("/api/mapping/search/:type", async (req, res) => {
  try {
    const isManga = String(req.params.type || "").toLowerCase() === "manga";
    const cleanQ = String(req.query.q || req.query.query || "").trim();
    if (!cleanQ) {
      return res.json({ results: [] });
    }
    const limit = Math.max(
      1,
      Math.min(100, parseInt(req.query.limit, 10) || 15),
    );
    const likeQ = `%${cleanQ}%`;
    const prefixQ = `${cleanQ.toLowerCase()}%`;

    if (!isManga && global.mappingDb) {
      const rows =
        (await mappingQueryAll(
          `SELECT DISTINCT a.malid, a.image_url, COALESCE(a.title, t.title) AS title
           FROM anime a
           LEFT JOIN titles t ON a.malid = t.malid
           WHERE a.title LIKE ? OR t.title LIKE ?
           ORDER BY (CASE WHEN LOWER(a.title) = LOWER(?) THEN 0 WHEN LOWER(a.title) LIKE ? THEN 1 ELSE 2 END), a.malid DESC
           LIMIT ?`,
          [likeQ, likeQ, cleanQ, prefixQ, limit],
        )) || [];
      return res.json({ results: rows });
    }

    if (isManga && global.mappingDb) {
      const rows =
        (await mappingQueryAll(
          `SELECT malid, image_url, title
           FROM manga
           WHERE title LIKE ?
           ORDER BY (CASE WHEN LOWER(title) = LOWER(?) THEN 0 WHEN LOWER(title) LIKE ? THEN 1 ELSE 2 END), malid DESC
           LIMIT ?`,
          [likeQ, cleanQ, prefixQ, limit],
        )) || [];
      return res.json({ results: rows });
    }

    return res.json({ results: [] });
  } catch (err) {
    logger.error(`Error in /api/mapping/search: ${err.message}`);
    return res.status(500).json({ results: [] });
  }
});

router.getAllowedMediaBases = getAllowedMediaBases;
router.isPathInsideBases = isPathInsideBases;
module.exports = router;
