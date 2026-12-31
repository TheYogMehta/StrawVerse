const { logger } = require("./AppLogger");
const { mappingQueryAll, mappingQueryOne } = require("./db");

let cachedProviderMetadata = null;
let lastProviderMetadataFetch = 0;

function invalidateMappingMetadataCache() {
  cachedProviderMetadata = null;
  lastProviderMetadataFetch = 0;
}

/**
 * Universal Provider Discovery:
 * Dynamically aggregates providers from:
 * 1. Mapping database SQLite tables (discovering any table with an id & malid column)
 * 2. Live registered scraper extensions (global.Anime_providers, global.Manga_providers)
 */
async function getMappingProviders(
  mediaType = null,
  { installedOnly = false } = {},
) {
  const now = Date.now();
  if (!cachedProviderMetadata || now - lastProviderMetadataFetch > 30000) {
    try {
      const providersMap = new Map();

      // 1. Discover physical tables from mapping DB sqlite_master (only tables with a malid column)
      if (global.mappingDb) {
        try {
          const tableRows = await mappingQueryAll(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('unmapped_items', 'provider_metadata', 'anime', 'manga', 'titles', 'manga_titles', 'version_history', 'next_episodes', 'mapping_changelog', 'extension_settings', 'unlinked_mal_ids', 'custom_mappings', 'sync_history')",
          );
          if (tableRows && tableRows.length > 0) {
            for (const t of tableRows) {
              try {
                const cols = await mappingQueryAll(
                  `PRAGMA table_info("${t.name}")`,
                );
                const hasMalId = cols?.some(
                  (c) => (c.name || "").toLowerCase() === "malid",
                );
                if (!hasMalId) continue;
              } catch (_) {
                continue;
              }

              providersMap.set(t.name, {
                table_name: t.name,
                media_type: null,
                display_name: t.name,
              });
            }
          }
        } catch (_) {}
      }

      // 2. Associate with live registered scrapers (media_type and display_name)
      const matchScraper = (tblName) => {
        const cleanTbl = tblName.toLowerCase().replace(/[^a-z0-9]/g, "");
        const shortTbl = tblName
          .toLowerCase()
          .split("/")
          .pop()
          .replace(/[^a-z0-9]/g, "");

        if (global.Anime_providers) {
          for (const [key, scraper] of Object.entries(global.Anime_providers)) {
            const cleanKey = key.toLowerCase().replace(/[^a-z0-9]/g, "");
            const cleanName = (scraper?.name || "")
              .toLowerCase()
              .replace(/[^a-z0-9]/g, "");
            if (
              cleanKey === cleanTbl ||
              cleanName === cleanTbl ||
              cleanKey === shortTbl ||
              cleanName === shortTbl
            ) {
              return {
                media_type: "Anime",
                display_name: scraper?.name || key,
              };
            }
          }
        }
        if (global.Movies_providers) {
          for (const [key, scraper] of Object.entries(
            global.Movies_providers,
          )) {
            const cleanKey = key.toLowerCase().replace(/[^a-z0-9]/g, "");
            const cleanName = (scraper?.name || "")
              .toLowerCase()
              .replace(/[^a-z0-9]/g, "");
            if (
              cleanKey === cleanTbl ||
              cleanName === cleanTbl ||
              cleanKey === shortTbl ||
              cleanName === shortTbl
            ) {
              return {
                media_type: "Movies",
                display_name: scraper?.name || key,
              };
            }
          }
        }
        if (global.Manga_providers) {
          for (const [key, scraper] of Object.entries(global.Manga_providers)) {
            const cleanKey = key.toLowerCase().replace(/[^a-z0-9]/g, "");
            const cleanName = (scraper?.name || "")
              .toLowerCase()
              .replace(/[^a-z0-9]/g, "");
            if (
              cleanKey === cleanTbl ||
              cleanName === cleanTbl ||
              cleanKey === shortTbl ||
              cleanName === shortTbl
            ) {
              return {
                media_type: "Manga",
                display_name: scraper?.name || key,
              };
            }
          }
        }
        return null;
      };

      for (const [tblName, entry] of providersMap.entries()) {
        const matched = matchScraper(tblName);
        if (matched) {
          entry.media_type = matched.media_type;
          entry.display_name = matched.display_name;
        }
      }

      // 3. Fallback known media types if not matched to active scraper
      const knownAnime = new Set(["pahe", "anikoto", "animesalt"]);
      const knownManga = new Set([
        "weebcentral",
        "asurascans",
        "comix",
        "mangafire",
      ]);
      for (const entry of providersMap.values()) {
        if (!entry.media_type) {
          const short = entry.table_name.toLowerCase().split("/").pop();
          if (knownAnime.has(short)) entry.media_type = "Anime";
          else if (knownManga.has(short)) entry.media_type = "Manga";
        }
      }

      // 4. Also register live scrapers that might not have a table in mapping.db yet
      const addMissingScrapers = (scrapers, type) => {
        if (!scrapers) return;
        for (const [key, scraper] of Object.entries(scrapers)) {
          const cleanKey = key.toLowerCase().replace(/[^a-z0-9]/g, "");
          const cleanName = (scraper?.name || "")
            .toLowerCase()
            .replace(/[^a-z0-9]/g, "");
          const alreadyPresent = Array.from(providersMap.values()).some((p) => {
            const pClean = p.table_name.toLowerCase().replace(/[^a-z0-9]/g, "");
            const pShort = p.table_name
              .toLowerCase()
              .split("/")
              .pop()
              .replace(/[^a-z0-9]/g, "");
            return (
              pClean === cleanKey ||
              pClean === cleanName ||
              pShort === cleanKey ||
              pShort === cleanName
            );
          });
          if (!alreadyPresent) {
            const tblName = scraper?.name || key;
            providersMap.set(tblName, {
              table_name: tblName,
              media_type: type,
              display_name: scraper?.name || key,
            });
          }
        }
      };
      addMissingScrapers(global.Anime_providers, "Anime");
      addMissingScrapers(global.Manga_providers, "Manga");

      if (providersMap.size > 0) {
        cachedProviderMetadata = Array.from(providersMap.values());
        lastProviderMetadataFetch = now;
      }
    } catch (_) {}
  }

  let list = cachedProviderMetadata ? [...cachedProviderMetadata] : [];

  if (mediaType) {
    const targetType = String(mediaType).toLowerCase();
    list = list.filter(
      (p) => !p.media_type || (p.media_type || "").toLowerCase() === targetType,
    );
  }

  if (installedOnly) {
    const installedAnime = new Set(
      Object.keys(global.Anime_providers || {}).map((k) =>
        k.toLowerCase().replace(/[^a-z0-9]/g, ""),
      ),
    );
    const installedManga = new Set(
      Object.keys(global.Manga_providers || {}).map((k) =>
        k.toLowerCase().replace(/[^a-z0-9]/g, ""),
      ),
    );

    list = list.filter((p) => {
      const cleanTbl = (p.table_name || "")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");
      const shortTbl = (p.table_name || "")
        .toLowerCase()
        .split("/")
        .pop()
        .replace(/[^a-z0-9]/g, "");
      const isAnime = (p.media_type || "").toLowerCase() === "anime";
      const installedSet = isAnime ? installedAnime : installedManga;
      if (installedSet.has(cleanTbl) || installedSet.has(shortTbl)) return true;
      for (const inst of installedSet) {
        if (
          inst === cleanTbl ||
          inst === shortTbl ||
          inst.includes(cleanTbl) ||
          cleanTbl.includes(inst) ||
          inst.includes(shortTbl) ||
          shortTbl.includes(inst)
        ) {
          return true;
        }
      }
      return false;
    });
  }

  return list;
}

async function resolveMalIdFromMapping({
  id,
  provider = null,
  mediaType = null,
  installedOnly = false,
  title = null,
  year = null,
}) {
  if ((!id && !title) || !global.mappingDb || mediaType === "Movies")
    return null;
  const cleanId = id ? String(id).trim() : null;

  try {
    const providers = await getMappingProviders(mediaType, { installedOnly });
    const isManga = mediaType === "Manga";
    const metaTable = isManga ? "manga" : "anime";

    let matchedProviderTable = null;

    if (provider && provider !== "provider" && provider !== "local source") {
      const cleanProv = String(provider)
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");
      const shortProv = String(provider)
        .toLowerCase()
        .split("/")
        .pop()
        .replace(/[^a-z0-9]/g, "");

      const matchedList = (providers || []).filter((p) => {
        const tbl = (p.table_name || "")
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "");
        const shortTbl = (p.table_name || "")
          .toLowerCase()
          .split("/")
          .pop()
          .replace(/[^a-z0-9]/g, "");
        const dName = (p.display_name || "")
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "");
        return (
          tbl === cleanProv ||
          tbl === shortProv ||
          shortTbl === cleanProv ||
          shortTbl === shortProv ||
          tbl.includes(cleanProv) ||
          cleanProv.includes(tbl) ||
          dName === cleanProv ||
          dName === shortProv ||
          dName.includes(cleanProv) ||
          cleanProv.includes(dName)
        );
      });

      if (matchedList.length > 0) {
        matchedProviderTable = matchedList[0].table_name;
      }

      if (cleanId) {
        for (const matched of matchedList) {
          try {
            const tbl = matched.table_name;
            const sql =
              tbl === "pahe"
                ? `SELECT malid FROM "${tbl}" WHERE id = ? OR uuid = ? LIMIT 1`
                : `SELECT malid FROM "${tbl}" WHERE id = ? LIMIT 1`;
            const params = tbl === "pahe" ? [cleanId, cleanId] : [cleanId];
            const row = await mappingQueryOne(sql, params);
            if (row?.malid) return Number(row.malid);
          } catch (_) {}
        }
      }
    }

    if (cleanId && providers && providers.length > 0) {
      for (const p of providers) {
        try {
          const sql =
            p.table_name === "pahe"
              ? `SELECT malid FROM "${p.table_name}" WHERE id = ? OR uuid = ? LIMIT 1`
              : `SELECT malid FROM "${p.table_name}" WHERE id = ? LIMIT 1`;
          const params =
            p.table_name === "pahe" ? [cleanId, cleanId] : [cleanId];
          const row = await mappingQueryOne(sql, params);
          if (row?.malid) return Number(row.malid);
        } catch (_) {}
      }
    }

    if (title && typeof title === "string" && title.trim()) {
      const cleanTitle = title.trim();
      const norm = (s) => (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
      const normQuery = norm(cleanTitle);

      let parsedYear = year ? parseInt(year, 10) : null;
      if (!parsedYear) {
        const yMatch = cleanTitle.match(/\b(19\d\d|20\d\d)\b/);
        if (yMatch) parsedYear = parseInt(yMatch[1], 10);
      }

      try {
        const exactRows = await mappingQueryAll(
          `SELECT malid, title ${!isManga ? ", year" : ""} FROM "${metaTable}" WHERE LOWER(title) = LOWER(?)`,
          [cleanTitle],
        );
        if (exactRows && exactRows.length > 0) {
          let chosen = exactRows[0];
          if (exactRows.length > 1 && parsedYear && !isManga) {
            const byYear = exactRows.find(
              (r) => r.year && parseInt(r.year, 10) === parsedYear,
            );
            if (byYear) chosen = byYear;
          }
          if (chosen?.malid) {
            const resolvedMalId = Number(chosen.malid);
            if (matchedProviderTable && cleanId) {
              try {
                global.mappingDb
                  .prepare(
                    `INSERT OR REPLACE INTO "${matchedProviderTable}" (id, malid) VALUES (?, ?)`,
                  )
                  .run(cleanId, resolvedMalId);
              } catch (_) {}
            }
            return resolvedMalId;
          }
        }

        const firstWord = cleanTitle
          .replace(/[^a-zA-Z0-9 ]/g, " ")
          .trim()
          .split(" ")[0];
        if (firstWord && firstWord.length >= 3) {
          const allCandidates = await mappingQueryAll(
            `SELECT malid, title ${!isManga ? ", year" : ""} FROM "${metaTable}" WHERE LOWER(title) LIKE ? LIMIT 50`,
            [`%${firstWord}%`],
          );
          const normMatches = (allCandidates || []).filter(
            (c) => norm(c.title) === normQuery,
          );
          if (normMatches.length > 0) {
            let chosen = normMatches[0];
            if (normMatches.length > 1 && parsedYear && !isManga) {
              const byYear = normMatches.find(
                (r) => r.year && parseInt(r.year, 10) === parsedYear,
              );
              if (byYear) chosen = byYear;
            }
            if (chosen?.malid) {
              const resolvedMalId = Number(chosen.malid);
              if (matchedProviderTable && cleanId) {
                try {
                  global.mappingDb
                    .prepare(
                      `INSERT OR REPLACE INTO "${matchedProviderTable}" (id, malid) VALUES (?, ?)`,
                    )
                    .run(cleanId, resolvedMalId);
                } catch (_) {}
              }
              return resolvedMalId;
            }
          }
        }
      } catch (_) {}

      const targetProviders = installedOnly
        ? providers
        : await getMappingProviders(mediaType, { installedOnly: true });

      const siblingTables = [
        ...new Set(
          (targetProviders && targetProviders.length > 0
            ? targetProviders
            : providers || []
          )
            .map((p) => p.table_name)
            .filter((tbl) => Boolean(tbl) && tbl !== matchedProviderTable),
        ),
      ];

      for (const sib of siblingTables) {
        if (sib === matchedProviderTable) continue;
        try {
          const slug = cleanTitle
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-|-$/g, "");
          const rows = await mappingQueryAll(
            `SELECT malid FROM "${sib}" WHERE id LIKE ? OR id LIKE ? LIMIT 1`,
            [`%${slug}%`, `%${cleanId || slug}%`],
          );
          if (rows && rows.length > 0 && rows[0].malid) {
            const resolvedMalId = Number(rows[0].malid);
            if (matchedProviderTable && cleanId) {
              try {
                global.mappingDb
                  .prepare(
                    `INSERT OR REPLACE INTO "${matchedProviderTable}" (id, malid) VALUES (?, ?)`,
                  )
                  .run(cleanId, resolvedMalId);
              } catch (_) {}
            }
            return resolvedMalId;
          }
        } catch (_) {}
      }
    }
  } catch (err) {
    logger.error(`[mappingResolver] Error resolving MAL ID: ${err.message}`);
  }

  return null;
}

async function getLinkedProvidersForMalId(
  malid,
  mediaType,
  {
    currentProvider = null,
    currentId = null,
    title = "",
    installedOnly = true,
  } = {},
) {
  const linkedMap = {};

  if (
    currentProvider &&
    currentProvider !== "provider" &&
    currentProvider !== "local source" &&
    currentId
  ) {
    linkedMap[currentProvider.toLowerCase()] = {
      id: String(currentId),
      provider: currentProvider,
      title: title || "",
      folder_name: null,
    };
  }

  if (!malid || !global.mappingDb) {
    return Object.values(linkedMap);
  }

  const numMalId = Number(malid);
  if (isNaN(numMalId) || numMalId <= 0) {
    return Object.values(linkedMap);
  }

  try {
    const providers = await getMappingProviders(mediaType, { installedOnly });

    for (const p of providers) {
      const pNameLower = p.table_name.toLowerCase();
      if (linkedMap[pNameLower]) continue;

      const selectCol = p.table_name === "pahe" ? "id, uuid" : "id";
      try {
        const row = await mappingQueryOne(
          `SELECT ${selectCol} FROM "${p.table_name}" WHERE malid = ? LIMIT 1`,
          [numMalId],
        );

        if (row) {
          const resolvedId =
            p.table_name === "pahe" ? row.id || row.uuid : row.id;
          if (resolvedId) {
            linkedMap[pNameLower] = {
              id: String(resolvedId),
              provider: p.table_name,
              title: title || "",
              folder_name: null,
            };
          }
        }
      } catch (_) {}
    }
  } catch (err) {
    logger.error(
      `[mappingResolver] Error fetching linked providers: ${err.message}`,
    );
  }

  return Object.values(linkedMap);
}

async function getBestProviderForMalId(
  malid,
  mediaType,
  preferredProvider = null,
) {
  if (!malid || !global.mappingDb) return null;
  const numMalId = Number(malid);
  if (isNaN(numMalId) || numMalId <= 0) return null;

  try {
    const providers = await getMappingProviders(mediaType, {
      installedOnly: true,
    });
    if (providers.length === 0) return null;

    const prefLower = (preferredProvider || "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");

    if (prefLower) {
      const preferredMeta = providers.find((p) => {
        const tbl = (p.table_name || "")
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "");
        const shortTbl = (p.table_name || "")
          .toLowerCase()
          .split("/")
          .pop()
          .replace(/[^a-z0-9]/g, "");
        return (
          tbl === prefLower ||
          shortTbl === prefLower ||
          tbl.includes(prefLower) ||
          prefLower.includes(tbl)
        );
      });
      if (preferredMeta) {
        const selectCol =
          preferredMeta.table_name === "pahe" ? "id, uuid" : "id";
        try {
          const row = await mappingQueryOne(
            `SELECT ${selectCol} FROM "${preferredMeta.table_name}" WHERE malid = ? LIMIT 1`,
            [numMalId],
          );
          if (row) {
            const resolvedId =
              preferredMeta.table_name === "pahe" ? row.id || row.uuid : row.id;
            if (resolvedId) {
              return {
                id: String(resolvedId),
                provider: preferredMeta.table_name,
              };
            }
          }
        } catch (_) {}
      }
    }

    for (const p of providers) {
      const selectCol = p.table_name === "pahe" ? "id, uuid" : "id";
      try {
        const row = await mappingQueryOne(
          `SELECT ${selectCol} FROM "${p.table_name}" WHERE malid = ? LIMIT 1`,
          [numMalId],
        );
        if (row) {
          const resolvedId =
            p.table_name === "pahe" ? row.id || row.uuid : row.id;
          if (resolvedId) {
            return { id: String(resolvedId), provider: p.table_name };
          }
        }
      } catch (_) {}
    }
  } catch (err) {
    logger.error(
      `[mappingResolver] Error finding best provider: ${err.message}`,
    );
  }

  return null;
}

async function getBestProvidersForMalIds(
  malids = [],
  mediaType,
  preferredProvider = null,
) {
  const result = new Map();
  if (!Array.isArray(malids) || malids.length === 0 || !global.mappingDb) {
    return result;
  }
  const uniqueIds = [
    ...new Set(
      malids.map((id) => Number(id)).filter((id) => !isNaN(id) && id > 0),
    ),
  ];
  if (uniqueIds.length === 0) return result;

  try {
    const providers = await getMappingProviders(mediaType, {
      installedOnly: true,
    });
    if (providers.length === 0) return result;

    const prefLower = (preferredProvider || "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");

    const orderedProviders = [...providers];
    if (prefLower) {
      orderedProviders.sort((a, b) => {
        const matchScore = (p) => {
          const tbl = (p.table_name || "")
            .toLowerCase()
            .replace(/[^a-z0-9]/g, "");
          const shortTbl = (p.table_name || "")
            .toLowerCase()
            .split("/")
            .pop()
            .replace(/[^a-z0-9]/g, "");
          if (tbl === prefLower || shortTbl === prefLower) return 2;
          if (tbl.includes(prefLower) || prefLower.includes(tbl)) return 1;
          return 0;
        };
        return matchScore(b) - matchScore(a);
      });
    }

    for (const p of orderedProviders) {
      const remaining = uniqueIds.filter((id) => !result.has(id));
      if (remaining.length === 0) break;
      const placeholders = remaining.map(() => "?").join(",");
      const selectCol =
        p.table_name === "pahe" ? "malid, id, uuid" : "malid, id";
      try {
        const rows =
          (await mappingQueryAll(
            `SELECT ${selectCol} FROM "${p.table_name}" WHERE malid IN (${placeholders})`,
            remaining,
          )) || [];
        for (const row of rows) {
          const mId = Number(row.malid);
          if (result.has(mId)) continue;
          const resolvedId =
            p.table_name === "pahe" ? row.id || row.uuid : row.id;
          if (resolvedId) {
            result.set(mId, {
              id: String(resolvedId),
              provider: p.table_name,
            });
          }
        }
      } catch (_) {}
    }
  } catch (err) {
    logger.error(
      `[mappingResolver] Error batch-finding best providers: ${err.message}`,
    );
  }

  return result;
}

async function getBestProvidersForUids(
  uids = [],
  mediaType,
  preferredProvider = null,
) {
  const result = new Map();
  if (!Array.isArray(uids) || uids.length === 0 || !global.mappingDb) {
    return result;
  }
  const uniqueUids = [
    ...new Set(uids.map((u) => String(u || "").trim()).filter(Boolean)),
  ];
  if (uniqueUids.length === 0) return result;

  try {
    const providers = await getMappingProviders(mediaType, {
      installedOnly: true,
    });
    if (providers.length === 0) return result;

    const prefLower = (preferredProvider || "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");

    const orderedProviders = [...providers];
    if (prefLower) {
      orderedProviders.sort((a, b) => {
        const matchScore = (p) => {
          const tbl = (p.table_name || "")
            .toLowerCase()
            .replace(/[^a-z0-9]/g, "");
          const shortTbl = (p.table_name || "")
            .toLowerCase()
            .split("/")
            .pop()
            .replace(/[^a-z0-9]/g, "");
          if (tbl === prefLower || shortTbl === prefLower) return 2;
          if (tbl.includes(prefLower) || prefLower.includes(tbl)) return 1;
          return 0;
        };
        return matchScore(b) - matchScore(a);
      });
    }

    for (const p of orderedProviders) {
      const remaining = uniqueUids.filter((u) => !result.has(u));
      if (remaining.length === 0) break;
      const placeholders = remaining.map(() => "?").join(",");
      const selectCol = p.table_name === "pahe" ? "uid, id, uuid" : "uid, id";
      try {
        const rows =
          (await mappingQueryAll(
            `SELECT ${selectCol} FROM "${p.table_name}" WHERE uid IN (${placeholders})`,
            remaining,
          )) || [];
        for (const row of rows) {
          const uKey = String(row.uid || "").trim();
          if (!uKey || result.has(uKey)) continue;
          const resolvedId =
            p.table_name === "pahe" ? row.id || row.uuid : row.id;
          if (resolvedId) {
            result.set(uKey, {
              id: String(resolvedId),
              provider: p.table_name,
            });
          }
        }
      } catch (_) {}
    }
  } catch (err) {
    logger.error(
      `[mappingResolver] Error batch-finding best providers by uid: ${err.message}`,
    );
  }

  return result;
}

/**
 * Search local mapping.db metadata (anime / manga tables) for a given tracker.
 * Avoids unnecessary external API calls when metadata is already downloaded locally.
 */
async function searchLocalMetadata({
  query,
  mediaType = "anime",
  tracker = "mal",
  limit = 15,
} = {}) {
  const cleanQuery = String(query || "").trim();
  if (!cleanQuery || !global.mappingDb) return [];

  const normTracker = String(tracker || "mal").toLowerCase();
  const isManga =
    normTracker === "mangabaka" ||
    String(mediaType || "anime").toLowerCase() === "manga";
  const table = isManga ? "manga" : "anime";

  const idCol =
    normTracker === "anilist"
      ? "anilist_id"
      : normTracker === "mangabaka"
        ? "mangabaka_id"
        : "malid";

  const cols = isManga
    ? "malid, anilist_id, mangabaka_id, title, type, chapters, status, image_url"
    : "malid, anilist_id, title, type, episodes, status, year, image_url";

  const maxLimit = Math.max(1, Math.min(50, parseInt(limit, 10) || 15));
  const fetchLimit = maxLimit * 3; // Fetch extra before deduplicating by tracker ID

  const mapRows = (rows) => {
    const seen = new Set();
    const out = [];
    for (const r of rows || []) {
      const trackerId = r[idCol];
      if (!trackerId || seen.has(trackerId)) continue;
      seen.add(trackerId);
      out.push({
        id: trackerId,
        malid: r.malid || null,
        anilistId: r.anilist_id || null,
        mangabakaId: r.mangabaka_id || null,
        title: r.title || "",
        image: r.image_url || null,
        totalEpisodes: r.episodes || 0,
        totalChapters: r.chapters || 0,
        status: r.status || null,
        format: r.type || null,
        year: r.year || null,
      });
      if (out.length >= maxLimit) break;
    }
    return out;
  };

  try {
    // 1. Direct numeric ID or substring title match
    const lower = cleanQuery.toLowerCase();
    const isNumeric = /^\d+$/.test(cleanQuery);
    let rows = [];

    if (isNumeric) {
      rows =
        (await mappingQueryAll(
          `SELECT ${cols} FROM ${table}
           WHERE ${idCol} = ?
              OR (${idCol} IS NOT NULL AND LOWER(title) LIKE ?)
           ORDER BY (${idCol} = ?) DESC, malid IS NOT NULL DESC, popularity DESC, score DESC
           LIMIT ?`,
          [
            parseInt(cleanQuery, 10),
            `%${lower}%`,
            parseInt(cleanQuery, 10),
            fetchLimit,
          ],
        )) || [];
    } else {
      rows =
        (await mappingQueryAll(
          `SELECT ${cols} FROM ${table}
           WHERE ${idCol} IS NOT NULL AND LOWER(title) LIKE ?
           ORDER BY
             CASE
               WHEN LOWER(title) = ? THEN 0
               WHEN LOWER(title) LIKE ? THEN 1
               ELSE 2
             END,
             malid IS NOT NULL DESC,
             popularity DESC,
             score DESC
           LIMIT ?`,
          [`%${lower}%`, lower, `${lower}%`, fetchLimit],
        )) || [];
    }

    // 2. Search titles (all languages & synonyms) using indexed prefix lookup
    //    without an OR-join across 1.8M+ rows (which blocks the main thread).
    if (!isNumeric && rows.length < fetchLimit) {
      try {
        const hasTitlesTable = await mappingQueryOne(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='titles'",
        );
        if (hasTitlesTable) {
          const mediaLabel = isManga ? "Manga" : "Anime";
          const normQuery = lower.replace(/[^a-z0-9]/g, "");
          if (normQuery.length >= 2) {
            const titleMatches =
              (await mappingQueryAll(
                `SELECT malid, anilist_id, mangabaka_id
                 FROM titles
                 WHERE normalized_title GLOB ?
                   AND (media_type = ? OR media_type IS NULL)
                 LIMIT ?`,
                [`${normQuery}*`, mediaLabel, fetchLimit * 3],
              )) || [];

            const malIds = [];
            const aniIds = [];
            const mbIds = [];
            for (const tm of titleMatches) {
              if (tm.malid) malIds.push(tm.malid);
              if (tm.anilist_id) aniIds.push(tm.anilist_id);
              if (isManga && tm.mangabaka_id) mbIds.push(tm.mangabaka_id);
            }

            const fetchByIds = async (col, ids) => {
              const uniq = [...new Set(ids)].slice(0, fetchLimit * 2);
              if (uniq.length === 0) return [];
              const placeholders = uniq.map(() => "?").join(",");
              const jsonCol =
                col === "malid"
                  ? "mal_ids"
                  : col === "anilist_id"
                    ? "anilist_ids"
                    : "mangabaka_ids";
              return (
                (await mappingQueryAll(
                  `SELECT ${cols} FROM ${table}
                   WHERE ${idCol} IS NOT NULL AND (
                     ${col} IN (${placeholders})
                     OR EXISTS (SELECT 1 FROM json_each(COALESCE(${jsonCol}, '[]')) WHERE value IN (${placeholders}))
                   )
                   ORDER BY malid IS NOT NULL DESC, popularity DESC, score DESC
                   LIMIT ?`,
                  [...uniq, ...uniq, fetchLimit],
                )) || []
              );
            };

            const [byMal, byAni, byMb] = await Promise.all([
              fetchByIds("malid", malIds),
              fetchByIds("anilist_id", aniIds),
              isManga ? fetchByIds("mangabaka_id", mbIds) : Promise.resolve([]),
            ]);
            rows = [...rows, ...byMal, ...byAni, ...byMb];
          }
        }
      } catch (_) {}
    }

    // 3. Relaxed apostrophe-insensitive / token match if exact substring found nothing
    if (rows.length === 0 && !isNumeric) {
      const stripped = lower.replace(/['’`]/g, "");
      // Avoid \p{L}/\p{N} Unicode property escapes: nodejs-mobile builds without ICU
      const tokens = stripped
        .replace(
          /[\x00-\x1F\x21-\x2F\x3A-\x40\x5B-\x60\x7B-\x7F\u2000-\u206F\u2600-\u27BF\u2E00-\u2E7F\u3000-\u303F\uFF01-\uFF0F\uFF1A-\uFF20\uFF3B-\uFF40\uFF5B-\uFF65]/g,
          " ",
        )
        .split(/\s+/)
        .filter((w) => w.length >= 2)
        .slice(0, 6);

      if (tokens.length > 0) {
        const tokenConds = tokens
          .map(() => "LOWER(REPLACE(REPLACE(title, '''', ''), '’', '')) LIKE ?")
          .join(" AND ");
        const tokenParams = tokens.map((t) => `%${t}%`);
        rows =
          (await mappingQueryAll(
            `SELECT ${cols} FROM ${table}
             WHERE ${idCol} IS NOT NULL AND ${tokenConds}
             ORDER BY malid IS NOT NULL DESC, popularity DESC, score DESC
             LIMIT ?`,
            [...tokenParams, fetchLimit],
          )) || [];
      }
    }

    return mapRows(rows);
  } catch (err) {
    logger.error(
      `[mappingResolver] Error searching local ${table} (${normTracker}): ${err.message}`,
    );
    return [];
  }
}

module.exports = {
  getMappingProviders,
  resolveMalIdFromMapping,
  getLinkedProvidersForMalId,
  getBestProviderForMalId,
  getBestProvidersForMalIds,
  getBestProvidersForUids,
  invalidateMappingMetadataCache,
  searchLocalMetadata,
};
