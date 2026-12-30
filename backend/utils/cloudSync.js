const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const http = require("http");
const https = require("https");
const axios = require("axios");
const { queryOne, queryAll, run, lookupLocalMediaMeta } = require("./db");
const { logger } = require("./AppLogger");

const SYNC_BASE_URL = (
  process.env.MAPPING_API_URL || "https://strawverse.theyogmehta.online"
).replace(/\/+$/, "");

const SETTINGS_KEY = "cloudSyncKey";
const SETTINGS_UID = "cloudSyncUserId";
const SETTINGS_LAST_PULL = "cloudSyncLastPull";
const SETTINGS_MISSING_EXT = "cloudSyncMissingExtensions";

let activeKey = "";
let activeUserId = "";
let lastPullTs = 0;
let sseReq = null;
let sseConnected = false;
let sseReconnectTimer = null;
let sseBackoffMs = 3000;
let isInitialized = false;

const pendingWatchedTimers = new Map();

function hasLeadingZeroBits(buf, bits) {
  const fullBytes = Math.floor(bits / 8);
  const remBits = bits % 8;
  for (let i = 0; i < fullBytes; i++) {
    if (buf[i] !== 0) return false;
  }
  if (remBits > 0) {
    const mask = 0xff << (8 - remBits);
    if ((buf[fullBytes] & mask) !== 0) return false;
  }
  return true;
}

async function solvePow(nonce, difficulty) {
  let counter = 0;
  while (true) {
    const sol = counter.toString(36);
    const digest = crypto
      .createHash("sha256")
      .update(`${nonce}:${sol}`)
      .digest();
    if (hasLeadingZeroBits(digest, difficulty)) {
      return sol;
    }
    counter++;
    if (counter % 2000 === 0) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
}

function unwrapSettingValue(raw) {
  if (raw === null || raw === undefined) return "";
  let s = String(raw).trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    try {
      const parsed = JSON.parse(s);
      if (typeof parsed === "string") s = parsed.trim();
    } catch (_) {
      s = s.replace(/^"+|"+$/g, "").trim();
    }
  }
  return s;
}

async function getSetting(key) {
  try {
    const row = await queryOne("SELECT value FROM Settings WHERE key = ?", [
      key,
    ]);
    return unwrapSettingValue(row?.value);
  } catch (_) {
    return "";
  }
}

async function setSetting(key, value) {
  if (value === null || value === undefined || value === "") {
    await run("DELETE FROM Settings WHERE key = ?", [key]);
  } else {
    await run("INSERT OR REPLACE INTO Settings (key, value) VALUES (?, ?)", [
      key,
      String(value),
    ]);
  }
}

async function loadCredentials() {
  activeKey = await getSetting(SETTINGS_KEY);
  activeUserId = await getSetting(SETTINGS_UID);
  const rawPull = await getSetting(SETTINGS_LAST_PULL);
  lastPullTs = parseInt(rawPull, 10) || 0;
  return { key: activeKey, userId: activeUserId, lastPull: lastPullTs };
}

function authHeaders(key = activeKey) {
  return {
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
  };
}

async function createAccount() {
  const challengeRes = await axios.get(`${SYNC_BASE_URL}/api/sync/challenge`, {
    timeout: 15000,
  });
  const { nonce, difficulty } = challengeRes.data || {};
  if (!nonce || !difficulty) {
    throw new Error("Invalid PoW challenge from sync server.");
  }

  const solution = await solvePow(nonce, difficulty);
  const regRes = await axios.post(
    `${SYNC_BASE_URL}/api/sync/register`,
    { nonce, solution },
    { timeout: 15000 },
  );

  const { userId, syncKey } = regRes.data || {};
  if (!userId || !syncKey) {
    throw new Error("Failed to create sync account.");
  }

  activeKey = syncKey;
  activeUserId = userId;
  lastPullTs = 0;

  await setSetting(SETTINGS_KEY, syncKey);
  await setSetting(SETTINGS_UID, userId);
  await setSetting(SETTINGS_LAST_PULL, "0");

  await pushAllLocal().catch((e) =>
    logger.warn(`[CloudSync] Initial push warning: ${e.message}`),
  );
  await pullDelta(0).catch(() => {});
  startSseListener();

  return { userId, syncKey };
}

async function recoverAccount(syncKey) {
  const cleanKey = String(syncKey || "").trim();
  if (!cleanKey) {
    throw new Error("Sync key is required.");
  }

  const res = await axios.post(
    `${SYNC_BASE_URL}/api/sync/recover`,
    {},
    { headers: authHeaders(cleanKey), timeout: 15000 },
  );

  const { userId } = res.data || {};
  if (!userId) {
    throw new Error("Invalid sync key or expired account.");
  }

  activeKey = cleanKey;
  activeUserId = userId;
  lastPullTs = 0;

  await setSetting(SETTINGS_KEY, cleanKey);
  await setSetting(SETTINGS_UID, userId);
  await setSetting(SETTINGS_LAST_PULL, "0");

  await pullDelta(0).catch((e) =>
    logger.warn(`[CloudSync] Recovery pull warning: ${e.message}`),
  );
  await pushAllLocal().catch((e) =>
    logger.warn(`[CloudSync] Recovery push warning: ${e.message}`),
  );
  startSseListener();

  return { userId, syncKey: cleanKey };
}

async function rotateKey() {
  if (!activeKey) throw new Error("Not connected to Cloud Sync.");
  const res = await axios.post(
    `${SYNC_BASE_URL}/api/sync/rotate-key`,
    {},
    { headers: authHeaders(), timeout: 15000 },
  );
  const { syncKey } = res.data || {};
  if (!syncKey) throw new Error("Failed to rotate sync key.");

  activeKey = syncKey;
  await setSetting(SETTINGS_KEY, syncKey);
  stopSseListener();
  startSseListener();
  return { userId: activeUserId, syncKey };
}

async function disconnectLocal() {
  stopSseListener();
  activeKey = "";
  activeUserId = "";
  lastPullTs = 0;
  await setSetting(SETTINGS_KEY, "");
  await setSetting(SETTINGS_UID, "");
  await setSetting(SETTINGS_LAST_PULL, "");
  return { ok: true };
}

async function deleteRemoteAccount() {
  if (!activeKey) throw new Error("Not connected to Cloud Sync.");
  await axios.delete(`${SYNC_BASE_URL}/api/sync/account`, {
    headers: authHeaders(),
    timeout: 15000,
  });
  await disconnectLocal();
  return { ok: true, deleted: true };
}

async function getStatus(fetchRemote = false) {
  if (!activeKey) {
    await loadCredentials();
  }
  const base = {
    connected: Boolean(activeKey),
    userId: activeUserId || null,
    syncKey: activeKey || null,
    lastPull: lastPullTs || 0,
    sseConnected,
    serverUrl: SYNC_BASE_URL,
  };
  if (fetchRemote && activeKey) {
    try {
      const res = await axios.get(`${SYNC_BASE_URL}/api/sync/me`, {
        headers: authHeaders(),
        timeout: 8000,
      });
      return { ...base, remote: res.data };
    } catch (e) {
      if (e.response?.status === 401) {
        return { ...base, authError: true };
      }
    }
  }
  return base;
}

function isLocalOnly(provider, id) {
  const p = String(provider || "")
    .trim()
    .toLowerCase();
  const itemId = String(id || "")
    .trim()
    .toLowerCase();
  return (
    !p || p === "local" || p === "local source" || itemId.startsWith("local:")
  );
}

function parseIsoMs(val) {
  if (!val) return 0;
  if (typeof val === "number") return val;
  const ms = Date.parse(val);
  return isNaN(ms) ? 0 : ms;
}

async function resolveStubMetadata(
  mediaType,
  provider,
  providerId,
  explicitMalId,
) {
  let malid = explicitMalId ? parseInt(explicitMalId, 10) : null;
  if (isNaN(malid) || malid <= 0) malid = null;

  let title = null;
  let imageUrl = null;
  let itemType =
    mediaType === "Movies" ? "Movies" : mediaType === "Manga" ? "Manga" : "TV";

  const cleanProv = String(provider || "")
    .trim()
    .toLowerCase()
    .split("/")
    .pop();
  const mTable = mediaType === "Manga" ? "manga" : "anime";

  if (global.mappingDb && mediaType !== "Movies") {
    try {
      if (!malid && cleanProv && providerId) {
        if (cleanProv === "pahe") {
          const pRow = await global.mappingDb
            .prepare("SELECT malid FROM pahe WHERE id = ? OR uuid = ? LIMIT 1")
            .get(String(providerId), String(providerId));
          if (pRow?.malid) malid = Number(pRow.malid);
        } else {
          const tbl = await global.mappingDb
            .prepare(
              "SELECT name FROM sqlite_master WHERE type='table' AND (name = ? OR name = ?)",
            )
            .get(provider, cleanProv);
          if (tbl?.name) {
            const pRow = await global.mappingDb
              .prepare(`SELECT malid FROM "${tbl.name}" WHERE id = ? LIMIT 1`)
              .get(String(providerId));
            if (pRow?.malid) malid = Number(pRow.malid);
          }
        }
      }

      if (malid) {
        const metaRow = await global.mappingDb
          .prepare(
            `SELECT title, image_url, type FROM ${mTable} WHERE malid = ? LIMIT 1`,
          )
          .get(malid);
        if (metaRow) {
          if (metaRow.title) title = metaRow.title;
          if (metaRow.image_url) imageUrl = metaRow.image_url;
          if (metaRow.type) itemType = metaRow.type;
        }
      }

      if (!title && cleanProv && providerId) {
        const unmapped = await global.mappingDb
          .prepare(
            "SELECT name, image_url, type FROM unmapped_items WHERE (provider = ? OR provider = ?) AND id = ? LIMIT 1",
          )
          .get(provider, cleanProv, String(providerId));
        if (unmapped) {
          if (unmapped.name) title = unmapped.name;
          if (unmapped.image_url) imageUrl = unmapped.image_url;
          if (unmapped.type) itemType = unmapped.type;
        }
      }
    } catch (_) {}
  }

  if ((!title || !imageUrl) && malid && mediaType !== "Movies") {
    try {
      const localMeta = await lookupLocalMediaMeta(mediaType, malid);
      if (localMeta?.title && !title) title = localMeta.title;
      if (localMeta?.image_url && !imageUrl) imageUrl = localMeta.image_url;
    } catch (_) {}
  }

  return { malid, title, imageUrl, itemType };
}

async function applyRemoteWatched(rec) {
  if (!rec || !rec.provider_id) return;
  const mediaType = rec.media_type || "Anime";
  const mediaId = rec.provider_id;
  const epNum = isNaN(Number(rec.episode)) ? rec.episode : Number(rec.episode);
  const season = Number(rec.season) || 1;
  const remoteTs = Number(rec.updated_at) || Date.now();
  const remoteIso = new Date(remoteTs).toISOString();

  try {
    if (mediaType === "Manga") {
      const existing = await queryOne(
        "SELECT id, last_read, is_completed, time_spent FROM ReadHistory WHERE manga_id = ? AND chapter_number = ?",
        [mediaId, epNum],
      );
      const mergedTimeSpent = Math.max(
        Number(existing?.time_spent) || 0,
        Number(rec.time_spent) || 0,
      );
      if (existing && parseIsoMs(existing.last_read) >= remoteTs) {
        if (mergedTimeSpent > (Number(existing.time_spent) || 0)) {
          await run("UPDATE ReadHistory SET time_spent = ? WHERE id = ?", [
            mergedTimeSpent,
            existing.id,
          ]);
        }
        return;
      }

      if (rec.deleted_at) {
        if (existing) {
          await run("DELETE FROM ReadHistory WHERE id = ?", [existing.id]);
        }
        return;
      }

      const mergedCompleted =
        existing?.is_completed === 1 || rec.is_completed ? 1 : 0;

      if (existing) {
        await run(
          `UPDATE ReadHistory
           SET current_page = ?, total_pages = ?, time_spent = ?, is_completed = ?, hidden = ?, last_read = ?
           WHERE id = ?`,
          [
            rec.progress || 0,
            rec.duration || 0,
            mergedTimeSpent,
            mergedCompleted,
            rec.hidden ? 1 : 0,
            remoteIso,
            existing.id,
          ],
        );
      } else {
        const manga = await queryOne("SELECT title FROM Manga WHERE id = ?", [
          mediaId,
        ]);
        let resolvedTitle = manga?.title;
        if (!resolvedTitle || resolvedTitle === mediaId) {
          const meta = await resolveStubMetadata(
            "Manga",
            rec.provider,
            mediaId,
            rec.malid,
          );
          if (meta.title) resolvedTitle = meta.title;
        }
        await run(
          `INSERT INTO ReadHistory (manga_id, manga_title, chapter_number, current_page, total_pages, time_spent, is_completed, last_read, hidden)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            mediaId,
            resolvedTitle || mediaId,
            epNum,
            rec.progress || 0,
            rec.duration || 0,
            mergedTimeSpent,
            mergedCompleted,
            remoteIso,
            rec.hidden ? 1 : 0,
          ],
        );
      }
      return;
    }

    const isMovies = mediaType === "Movies";
    const histTable = isMovies ? "SeriesMovieWatchHistory" : "WatchHistory";
    const idCol = isMovies ? "movie_id" : "anime_id";
    const titleCol = isMovies ? "title" : "anime_title";
    const mainTable = isMovies ? "Movies" : "Anime";

    const existing = isMovies
      ? await queryOne(
          `SELECT id, last_watched, is_completed, time_spent FROM ${histTable} WHERE ${idCol} = ? AND episode_number = ? AND (season = ? OR (? = 1 AND season IS NULL))`,
          [mediaId, epNum, season, season],
        )
      : await queryOne(
          `SELECT id, last_watched, is_completed, time_spent FROM ${histTable} WHERE ${idCol} = ? AND episode_number = ?`,
          [mediaId, epNum],
        );

    const mergedTimeSpent = Math.max(
      Number(existing?.time_spent) || 0,
      Number(rec.time_spent) || 0,
    );
    if (existing && parseIsoMs(existing.last_watched) >= remoteTs) {
      if (mergedTimeSpent > (Number(existing.time_spent) || 0)) {
        await run(`UPDATE ${histTable} SET time_spent = ? WHERE id = ?`, [
          mergedTimeSpent,
          existing.id,
        ]);
      }
      return;
    }

    if (rec.deleted_at) {
      if (existing) {
        await run(`DELETE FROM ${histTable} WHERE id = ?`, [existing.id]);
      }
      return;
    }

    const mergedCompleted =
      existing?.is_completed === 1 || rec.is_completed ? 1 : 0;

    if (existing) {
      await run(
        `UPDATE ${histTable}
         SET current_time = ?, duration = ?, time_spent = ?, is_completed = ?, hidden = ?, sub_dub = ?, last_watched = ?
         WHERE id = ?`,
        [
          rec.progress || 0,
          rec.duration || 0,
          mergedTimeSpent,
          mergedCompleted,
          rec.hidden ? 1 : 0,
          rec.sub_dub || "sub",
          remoteIso,
          existing.id,
        ],
      );
    } else {
      const parent = await queryOne(
        `SELECT title FROM ${mainTable} WHERE id = ?`,
        [mediaId],
      );
      let resolvedTitle = parent?.title;
      if (!resolvedTitle || resolvedTitle === mediaId) {
        const meta = await resolveStubMetadata(
          mediaType,
          rec.provider,
          mediaId,
          rec.malid,
        );
        if (meta.title) resolvedTitle = meta.title;
      }
      if (isMovies) {
        await run(
          `INSERT INTO ${histTable} (${idCol}, ${titleCol}, episode_number, season, current_time, duration, time_spent, is_completed, last_watched, hidden, sub_dub)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            mediaId,
            resolvedTitle || mediaId,
            epNum,
            season,
            rec.progress || 0,
            rec.duration || 0,
            mergedTimeSpent,
            mergedCompleted,
            remoteIso,
            rec.hidden ? 1 : 0,
            rec.sub_dub || "sub",
          ],
        );
      } else {
        await run(
          `INSERT INTO ${histTable} (${idCol}, ${titleCol}, episode_number, current_time, duration, time_spent, is_completed, last_watched, hidden, sub_dub)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            mediaId,
            resolvedTitle || mediaId,
            epNum,
            rec.progress || 0,
            rec.duration || 0,
            mergedTimeSpent,
            mergedCompleted,
            remoteIso,
            rec.hidden ? 1 : 0,
            rec.sub_dub || "sub",
          ],
        );
      }
    }
  } catch (e) {
    logger.warn(`[CloudSync] Failed applying watched record: ${e.message}`);
  }
}

async function applyRemoteLibrary(rec) {
  if (!rec || !rec.provider_id) return;
  const mediaType = rec.media_type || "Anime";
  const table =
    mediaType === "Movies"
      ? "Movies"
      : mediaType === "Manga"
        ? "Manga"
        : "Anime";
  const mediaId = rec.provider_id;

  try {
    if (rec.deleted_at) {
      await run(`UPDATE ${table} SET CustomTag = '' WHERE id = ?`, [mediaId]);
      return;
    }

    const selectCols =
      table === "Movies"
        ? "id, title, image_url"
        : "id, title, image_url, MalID";
    const existing = await queryOne(
      `SELECT ${selectCols} FROM ${table} WHERE id = ?`,
      [mediaId],
    );
    const needsEnrichment =
      !existing ||
      !existing.title ||
      existing.title === mediaId ||
      !existing.image_url;

    const meta = needsEnrichment
      ? await resolveStubMetadata(
          mediaType,
          rec.provider,
          mediaId,
          rec.malid || existing?.MalID,
        )
      : {
          malid: rec.malid || null,
          title: null,
          imageUrl: null,
          itemType: mediaType,
        };

    if (existing) {
      if (table === "Movies") {
        await run(
          `UPDATE ${table}
           SET CustomTag = ?,
               provider = COALESCE(provider, ?),
               title = CASE WHEN title IS NULL OR title = '' OR title = id THEN COALESCE(?, title) ELSE title END,
               image_url = COALESCE(NULLIF(image_url, ''), ?),
               last_updated = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [
            rec.tags || "",
            rec.provider || null,
            meta.title,
            meta.imageUrl,
            mediaId,
          ],
        );
      } else {
        await run(
          `UPDATE ${table}
           SET CustomTag = ?,
               MalID = COALESCE(MalID, ?),
               provider = COALESCE(provider, ?),
               title = CASE WHEN title IS NULL OR title = '' OR title = id THEN COALESCE(?, title) ELSE title END,
               image_url = COALESCE(NULLIF(image_url, ''), ?),
               last_updated = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [
            rec.tags || "",
            meta.malid ? String(meta.malid) : null,
            rec.provider || null,
            meta.title,
            meta.imageUrl,
            mediaId,
          ],
        );
      }
    } else {
      if (table === "Movies") {
        await run(
          `INSERT OR IGNORE INTO Movies (id, title, type, provider, image_url, CustomTag, last_updated)
           VALUES (?, ?, 'Movies', ?, ?, ?, CURRENT_TIMESTAMP)`,
          [
            mediaId,
            meta.title || mediaId,
            rec.provider || "",
            meta.imageUrl || null,
            rec.tags || "",
          ],
        );
      } else {
        await run(
          `INSERT OR IGNORE INTO ${table} (id, title, type, provider, MalID, image_url, CustomTag, last_updated)
           VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
          [
            mediaId,
            meta.title || mediaId,
            meta.itemType || mediaType,
            rec.provider || "",
            meta.malid ? String(meta.malid) : null,
            meta.imageUrl || null,
            rec.tags || "",
          ],
        );
      }
    }
  } catch (e) {
    logger.warn(`[CloudSync] Failed applying library record: ${e.message}`);
  }
}

async function applyRemoteList(rec) {
  if (!rec || !rec.list_key) return;
  try {
    if (rec.deleted_at) {
      await run("DELETE FROM Settings WHERE key = ?", [rec.list_key]);
    } else {
      await run("INSERT OR REPLACE INTO Settings (key, value) VALUES (?, ?)", [
        rec.list_key,
        rec.value || "",
      ]);
    }
  } catch (e) {
    logger.warn(`[CloudSync] Failed applying list record: ${e.message}`);
  }
}

async function applyRemoteRepo(rec) {
  if (!rec || !rec.repo_url) return;
  try {
    const {
      getExtensionRepos,
      addExtensionRepo,
      removeExtensionRepo,
    } = require("./settings");
    const urlLower = rec.repo_url.toLowerCase();
    const current = getExtensionRepos();
    const existing = current.find(
      (r) =>
        (r.url || "").toLowerCase() === urlLower ||
        (r.marketplaceUrl || "").toLowerCase() === urlLower ||
        (r.rawBaseUrl || "").toLowerCase() === urlLower,
    );

    if (rec.deleted_at) {
      if (existing && !existing.isDefault) {
        await removeExtensionRepo(existing.id || existing.url).catch(() => {});
      }
      return;
    }

    if (!existing) {
      await addExtensionRepo(rec.repo_url).catch((e) =>
        logger.warn(
          `[CloudSync] Failed adding repo ${rec.repo_url}: ${e.message}`,
        ),
      );
    }
  } catch (e) {
    logger.warn(`[CloudSync] Failed applying repo record: ${e.message}`);
  }
}

function normalizeExtMediaType(mediaType) {
  const norm = String(mediaType || "").toLowerCase();
  if (norm === "movies" || norm === "movies-tvshows") return "Movies";
  if (norm === "manga") return "Manga";
  return "Anime";
}

function getExtFolderName(mediaType) {
  const norm = normalizeExtMediaType(mediaType);
  if (norm === "Movies") return "movies-tvshows";
  if (norm === "Manga") return "Manga";
  return "Anime";
}

function getExtDiskPath(mediaType, repoOwner, extName) {
  const { getScraperRoot } = require("./settings");
  return path.join(
    getScraperRoot(),
    getExtFolderName(mediaType),
    repoOwner,
    `${extName}.js`,
  );
}

function isExtensionInstalled(mediaType, repoOwner, extName) {
  if (!extName) return false;
  const { getScraperRoot } = require("./settings");
  const normType = normalizeExtMediaType(mediaType);
  const owner = repoOwner || "TheYogMehta";
  const targetOwnerLower = owner.toLowerCase();
  const targetExtLower = String(extName).toLowerCase();
  const targetFileLower = `${targetExtLower}.js`;

  // 1. Fast exact disk check (and legacy "Movies" folder fallback)
  if (fs.existsSync(getExtDiskPath(normType, owner, extName))) {
    return true;
  }
  const scraperRoot = getScraperRoot();
  const folderCandidates =
    normType === "Movies"
      ? ["movies-tvshows", "Movies"]
      : [getExtFolderName(normType)];

  // 2. Case-insensitive disk check (handles Linux/Android case-sensitive FS)
  for (const folder of folderCandidates) {
    const typeDir = path.join(scraperRoot, folder);
    if (!fs.existsSync(typeDir)) continue;
    try {
      const owners = fs.readdirSync(typeDir);
      for (const dirOwner of owners) {
        if (dirOwner.toLowerCase() !== targetOwnerLower) continue;
        const ownerDir = path.join(typeDir, dirOwner);
        try {
          if (!fs.statSync(ownerDir).isDirectory()) continue;
          const files = fs.readdirSync(ownerDir);
          if (files.some((f) => f.toLowerCase() === targetFileLower)) {
            return true;
          }
        } catch (_) {}
      }
    } catch (_) {}
  }

  // 3. In-memory loaded provider check (handles filename vs scraper.name differences)
  const providerMap =
    normType === "Movies"
      ? global.Movies_providers
      : normType === "Manga"
        ? global.Manga_providers
        : global.Anime_providers;
  if (providerMap && typeof providerMap === "object") {
    for (const scraper of Object.values(providerMap)) {
      if (!scraper || typeof scraper !== "object") continue;
      const sOwner = String(scraper.repoOwner || "").toLowerCase();
      if (sOwner && sOwner !== targetOwnerLower) continue;
      const sName = String(scraper.name || "").toLowerCase();
      const sFile = scraper.filePath
        ? path.basename(scraper.filePath, ".js").toLowerCase()
        : "";
      if (
        (sName && sName === targetExtLower) ||
        (sFile && sFile === targetExtLower)
      ) {
        return true;
      }
    }
  }

  return false;
}

async function loadMissingList() {
  try {
    const raw = await getSetting(SETTINGS_MISSING_EXT);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

async function saveMissingList(list) {
  if (!list || list.length === 0) {
    await setSetting(SETTINGS_MISSING_EXT, "");
  } else {
    await setSetting(SETTINGS_MISSING_EXT, JSON.stringify(list));
  }
}

async function getMissingExtensions() {
  const list = await loadMissingList();
  const remaining = [];
  for (const item of list) {
    if (!item?.ext_name) continue;
    const mType = normalizeExtMediaType(item.media_type);
    const owner = item.repo_owner || "TheYogMehta";
    if (!isExtensionInstalled(mType, owner, item.ext_name)) {
      remaining.push({
        media_type: mType,
        repo_owner: owner,
        ext_name: item.ext_name,
        repo_url: item.repo_url || null,
      });
    }
  }
  if (remaining.length !== list.length) {
    await saveMissingList(remaining);
  }
  return { count: remaining.length, extensions: remaining };
}

async function installMissingExtensions(selectedList) {
  const {
    getExtensionRepos,
    addExtensionRepo,
    HandleExtensions,
  } = require("./settings");
  const current = await loadMissingList();
  const targets =
    Array.isArray(selectedList) && selectedList.length > 0
      ? selectedList
      : current;

  const installed = [];
  const failed = [];
  const installedKeys = new Set();

  for (const item of targets) {
    if (!item?.ext_name) continue;
    const mediaType = normalizeExtMediaType(item.media_type);
    const repoOwner = item.repo_owner || "TheYogMehta";
    const extName = item.ext_name;

    if (isExtensionInstalled(mediaType, repoOwner, extName)) {
      installed.push(item);
      installedKeys.add(
        `${mediaType}:${repoOwner.toLowerCase()}:${extName.toLowerCase()}`,
      );
      continue;
    }

    try {
      let repoBaseUrl = null;
      const repos = getExtensionRepos();
      let matched = repos.find(
        (r) =>
          (item.repo_url &&
            (r.url || "").toLowerCase() === item.repo_url.toLowerCase()) ||
          (r.owner || "").toLowerCase() === repoOwner.toLowerCase(),
      );
      if (!matched && item.repo_url) {
        await addExtensionRepo(item.repo_url).catch(() => {});
        matched = getExtensionRepos().find(
          (r) =>
            (r.url || "").toLowerCase() === item.repo_url.toLowerCase() ||
            (r.owner || "").toLowerCase() === repoOwner.toLowerCase(),
        );
      }
      if (matched?.rawBaseUrl) {
        repoBaseUrl = matched.rawBaseUrl;
      }

      const res = await HandleExtensions(
        "add",
        mediaType,
        extName,
        repoOwner,
        repoBaseUrl,
      );
      if (res?.type === "error") {
        failed.push({ ...item, error: res.message || "Install failed" });
      } else {
        installed.push(item);
        installedKeys.add(
          `${mediaType}:${repoOwner.toLowerCase()}:${extName.toLowerCase()}`,
        );
      }
    } catch (e) {
      failed.push({ ...item, error: e.message });
    }
  }

  const remaining = current.filter(
    (x) =>
      !installedKeys.has(
        `${normalizeExtMediaType(x.media_type)}:${(x.repo_owner || "TheYogMehta").toLowerCase()}:${String(x.ext_name || "").toLowerCase()}`,
      ),
  );
  await saveMissingList(remaining);

  return {
    ok: true,
    installed,
    failed,
    remaining,
    count: remaining.length,
  };
}

async function dismissMissingExtensions(selectedList) {
  if (!Array.isArray(selectedList) || selectedList.length === 0) {
    await saveMissingList([]);
    return { ok: true, count: 0, extensions: [] };
  }
  const drop = new Set(
    selectedList.map(
      (x) =>
        `${x.media_type || "Anime"}:${x.repo_owner || "TheYogMehta"}:${x.ext_name}`,
    ),
  );
  const current = await loadMissingList();
  const remaining = current.filter(
    (x) =>
      !drop.has(
        `${x.media_type || "Anime"}:${x.repo_owner || "TheYogMehta"}:${x.ext_name}`,
      ),
  );
  await saveMissingList(remaining);
  return { ok: true, count: remaining.length, extensions: remaining };
}

async function applyRemoteExtension(rec) {
  if (!rec || !rec.ext_name) return;
  try {
    const mediaType = normalizeExtMediaType(rec.media_type);
    const repoOwner = rec.repo_owner || "TheYogMehta";
    const extName = rec.ext_name;

    const current = await loadMissingList();
    const key = `${mediaType}:${repoOwner.toLowerCase()}:${extName.toLowerCase()}`;

    if (rec.deleted_at) {
      const filtered = current.filter(
        (x) =>
          `${normalizeExtMediaType(x.media_type)}:${(x.repo_owner || "TheYogMehta").toLowerCase()}:${String(x.ext_name || "").toLowerCase()}` !==
          key,
      );
      if (filtered.length !== current.length) {
        await saveMissingList(filtered);
      }
      return;
    }

    if (isExtensionInstalled(mediaType, repoOwner, extName)) {
      return;
    }

    const existsInList = current.some(
      (x) =>
        `${normalizeExtMediaType(x.media_type)}:${(x.repo_owner || "TheYogMehta").toLowerCase()}:${String(x.ext_name || "").toLowerCase()}` ===
        key,
    );
    if (!existsInList) {
      current.push({
        media_type: mediaType,
        repo_owner: repoOwner,
        ext_name: extName,
        repo_url: rec.repo_url || null,
      });
      await saveMissingList(current);
      if (typeof global.sendToRenderer === "function") {
        global.sendToRenderer("cloud-sync-missing-extensions", {
          count: current.length,
          extensions: current,
        });
      }
    }
  } catch (e) {
    logger.warn(`[CloudSync] Failed applying extension record: ${e.message}`);
  }
}

async function pullDelta(since = lastPullTs) {
  if (!activeKey) return null;
  const res = await axios.get(`${SYNC_BASE_URL}/api/sync/pull`, {
    params: { since },
    headers: authHeaders(),
    timeout: 20000,
  });

  const {
    serverTime,
    watched = [],
    library = [],
    lists = [],
    repos = [],
    extensions = [],
  } = res.data || {};
  const hasDesktopTx = Boolean(
    global.db && typeof global.db.exec === "function" && !isMobileEnv,
  );
  if (hasDesktopTx) {
    try {
      global.db.exec("BEGIN IMMEDIATE");
    } catch (_) {}
  }
  try {
    for (const r of repos) await applyRemoteRepo(r);
    for (const ext of extensions) await applyRemoteExtension(ext);
    for (const l of lists) await applyRemoteList(l);
    for (const lib of library) await applyRemoteLibrary(lib);
    for (const w of watched) await applyRemoteWatched(w);

    if (serverTime) {
      lastPullTs = serverTime;
      await setSetting(SETTINGS_LAST_PULL, String(serverTime));
    }
    if (hasDesktopTx) {
      try {
        global.db.exec("COMMIT");
      } catch (_) {}
    }
  } catch (err) {
    if (hasDesktopTx) {
      try {
        global.db.exec("ROLLBACK");
      } catch (_) {}
    }
    throw err;
  }

  if (
    (watched.length ||
      library.length ||
      lists.length ||
      repos.length ||
      extensions.length) &&
    typeof global.sendToRenderer === "function"
  ) {
    global.sendToRenderer("cloud-sync-update", {
      watched: watched.length,
      library: library.length,
      lists: lists.length,
      repos: repos.length,
      extensions: extensions.length,
    });
  }

  return {
    watched: watched.length,
    library: library.length,
    lists: lists.length,
    repos: repos.length,
    extensions: extensions.length,
    serverTime,
  };
}

async function pushAllLocal() {
  if (!activeKey) return { ok: false };

  const watched = [];
  const library = [];
  const lists = [];
  const repos = [];
  const extensions = [];

  try {
    const animeRows = await queryAll(
      "SELECT id, provider, MalID, CustomTag, last_updated FROM Anime WHERE CustomTag IS NOT NULL AND CustomTag != '' AND CustomTag != '[]'",
    );
    for (const r of animeRows) {
      if (isLocalOnly(r.provider, r.id)) continue;
      library.push({
        media_type: "Anime",
        provider: r.provider,
        id: r.id,
        malid: r.MalID ? parseInt(r.MalID, 10) : null,
        status: "saved",
        tags: r.CustomTag,
        updated_at: parseIsoMs(r.last_updated) || Date.now(),
      });
    }

    const mangaRows = await queryAll(
      "SELECT id, provider, MalID, CustomTag, last_updated FROM Manga WHERE CustomTag IS NOT NULL AND CustomTag != '' AND CustomTag != '[]'",
    );
    for (const r of mangaRows) {
      if (isLocalOnly(r.provider, r.id)) continue;
      library.push({
        media_type: "Manga",
        provider: r.provider,
        id: r.id,
        malid: r.MalID ? parseInt(r.MalID, 10) : null,
        status: "saved",
        tags: r.CustomTag,
        updated_at: parseIsoMs(r.last_updated) || Date.now(),
      });
    }

    const movieRows = await queryAll(
      "SELECT id, provider, CustomTag, last_updated FROM Movies WHERE CustomTag IS NOT NULL AND CustomTag != '' AND CustomTag != '[]'",
    );
    for (const r of movieRows) {
      if (isLocalOnly(r.provider, r.id)) continue;
      library.push({
        media_type: "Movies",
        provider: r.provider,
        id: r.id,
        status: "saved",
        tags: r.CustomTag,
        updated_at: parseIsoMs(r.last_updated) || Date.now(),
      });
    }

    const animeHist = await queryAll(
      `SELECT w.anime_id, w.episode_number, w.current_time, w.duration, w.time_spent, w.is_completed, w.hidden, w.sub_dub, w.last_watched, a.provider, a.MalID
       FROM WatchHistory w LEFT JOIN Anime a ON w.anime_id = a.id`,
    );
    for (const h of animeHist) {
      if (isLocalOnly(h.provider, h.anime_id)) continue;
      watched.push({
        media_type: "Anime",
        provider: h.provider,
        id: h.anime_id,
        malid: h.MalID ? parseInt(h.MalID, 10) : null,
        ep: String(h.episode_number),
        season: 1,
        t: h.current_time || 0,
        dur: h.duration || 0,
        time_spent: Number(h.time_spent) || 0,
        subdub: h.sub_dub || "sub",
        completed: Boolean(h.is_completed),
        hidden: Boolean(h.hidden),
        updated_at: parseIsoMs(h.last_watched) || Date.now(),
      });
    }

    const movieHist = await queryAll(
      `SELECT w.movie_id, w.episode_number, w.season, w.current_time, w.duration, w.time_spent, w.is_completed, w.hidden, w.sub_dub, w.last_watched, m.provider
       FROM SeriesMovieWatchHistory w LEFT JOIN Movies m ON w.movie_id = m.id`,
    );
    for (const h of movieHist) {
      if (isLocalOnly(h.provider, h.movie_id)) continue;
      watched.push({
        media_type: "Movies",
        provider: h.provider,
        id: h.movie_id,
        ep: String(h.episode_number),
        season: h.season || 1,
        t: h.current_time || 0,
        dur: h.duration || 0,
        time_spent: Number(h.time_spent) || 0,
        subdub: h.sub_dub || "sub",
        completed: Boolean(h.is_completed),
        hidden: Boolean(h.hidden),
        updated_at: parseIsoMs(h.last_watched) || Date.now(),
      });
    }

    const readHist = await queryAll(
      `SELECT r.manga_id, r.chapter_number, r.current_page, r.total_pages, r.time_spent, r.is_completed, r.hidden, r.last_read, m.provider, m.MalID
       FROM ReadHistory r LEFT JOIN Manga m ON r.manga_id = m.id`,
    );
    for (const h of readHist) {
      if (isLocalOnly(h.provider, h.manga_id)) continue;
      watched.push({
        media_type: "Manga",
        provider: h.provider,
        id: h.manga_id,
        malid: h.MalID ? parseInt(h.MalID, 10) : null,
        ep: String(h.chapter_number),
        season: 1,
        t: h.current_page || 0,
        dur: h.total_pages || 0,
        time_spent: Number(h.time_spent) || 0,
        completed: Boolean(h.is_completed),
        hidden: Boolean(h.hidden),
        updated_at: parseIsoMs(h.last_read) || Date.now(),
      });
    }

    const listRows = await queryAll(
      "SELECT key, value FROM Settings WHERE key LIKE 'custom_order_%' OR key LIKE 'tag_order_%' OR key LIKE 'hidden_tags_%' OR key LIKE 'custom_tags_%'",
    );
    for (const s of listRows) {
      lists.push({
        key: s.key,
        value: s.value,
        updated_at: Date.now(),
      });
    }

    // Gather custom GitHub extension repos & installed extensions
    try {
      const { getExtensionRepos, getScraperRoot } = require("./settings");
      const allRepos = getExtensionRepos();
      for (const r of allRepos) {
        if (!r.isDefault && (r.url || r.marketplaceUrl)) {
          repos.push({
            repo_url: r.url || r.marketplaceUrl,
            updated_at: Date.now(),
          });
        }
      }

      const scraperRoot = getScraperRoot();
      for (const [folderName, mType] of [
        ["Anime", "Anime"],
        ["Manga", "Manga"],
        ["movies-tvshows", "Movies"],
      ]) {
        const typeDir = path.join(scraperRoot, folderName);
        if (!fs.existsSync(typeDir)) continue;
        for (const owner of fs.readdirSync(typeDir)) {
          const ownerDir = path.join(typeDir, owner);
          try {
            if (!fs.statSync(ownerDir).isDirectory()) continue;
          } catch (_) {
            continue;
          }
          const matchedRepo = allRepos.find(
            (r) => (r.owner || "").toLowerCase() === owner.toLowerCase(),
          );
          for (const file of fs.readdirSync(ownerDir)) {
            if (!file.endsWith(".js")) continue;
            extensions.push({
              media_type: mType,
              repo_owner: owner,
              ext_name: file.slice(0, -3),
              repo_url: matchedRepo?.url || matchedRepo?.marketplaceUrl || null,
              updated_at: Date.now(),
            });
          }
        }
      }
    } catch (_) {}
  } catch (e) {
    logger.warn(`[CloudSync] Error gathering local data: ${e.message}`);
  }

  // Send in chunks of 100 items total per batch
  const sendBatch = async (batch) => {
    await axios.post(`${SYNC_BASE_URL}/api/sync/push`, batch, {
      headers: authHeaders(),
      timeout: 20000,
    });
  };

  let idxW = 0,
    idxL = 0,
    idxK = 0,
    idxR = 0,
    idxE = 0;
  while (
    idxW < watched.length ||
    idxL < library.length ||
    idxK < lists.length ||
    idxR < repos.length ||
    idxE < extensions.length
  ) {
    const batch = {
      watched: [],
      library: [],
      lists: [],
      repos: [],
      extensions: [],
    };
    let cap = 100;
    while (cap > 0 && idxR < repos.length) {
      batch.repos.push(repos[idxR++]);
      cap--;
    }
    while (cap > 0 && idxE < extensions.length) {
      batch.extensions.push(extensions[idxE++]);
      cap--;
    }
    while (cap > 0 && idxK < lists.length) {
      batch.lists.push(lists[idxK++]);
      cap--;
    }
    while (cap > 0 && idxL < library.length) {
      batch.library.push(library[idxL++]);
      cap--;
    }
    while (cap > 0 && idxW < watched.length) {
      batch.watched.push(watched[idxW++]);
      cap--;
    }
    await sendBatch(batch);
  }

  return {
    ok: true,
    pushed: {
      watched: watched.length,
      library: library.length,
      lists: lists.length,
      repos: repos.length,
      extensions: extensions.length,
    },
  };
}

function queueWatchedSync(payload) {
  if (!activeKey || !payload?.id || isLocalOnly(payload.provider, payload.id))
    return;
  const prov = payload.provider;
  const key = `${payload.mediaType || "Anime"}:${prov}:${payload.id}:${payload.season || 1}:${payload.episode}`;

  if (pendingWatchedTimers.has(key)) {
    clearTimeout(pendingWatchedTimers.get(key));
  }

  const delay = payload.isCompleted || payload.hidden ? 0 : 4000;
  const timer = setTimeout(async () => {
    pendingWatchedTimers.delete(key);
    try {
      await axios.post(
        `${SYNC_BASE_URL}/api/sync/watched/${encodeURIComponent(prov)}`,
        {
          id: payload.id,
          malid: payload.malid || null,
          media_type: payload.mediaType || "Anime",
          ep: String(payload.episode ?? 1),
          season: payload.season || 1,
          t: payload.progress || 0,
          dur: payload.duration || 0,
          time_spent: Number(payload.timeSpent) || 0,
          subdub: payload.subDub || "sub",
          completed: Boolean(payload.isCompleted),
          hidden: Boolean(payload.hidden),
          updated_at: Date.now(),
        },
        { headers: authHeaders(), timeout: 8000 },
      );
    } catch (_) {}
  }, delay);
  if (typeof timer.unref === "function") timer.unref();
  pendingWatchedTimers.set(key, timer);
}

function queueLibrarySync(payload) {
  if (!activeKey || !payload?.id || isLocalOnly(payload.provider, payload.id))
    return;
  const prov = payload.provider;
  axios
    .post(
      `${SYNC_BASE_URL}/api/sync/library/${encodeURIComponent(prov)}`,
      {
        id: payload.id,
        malid: payload.malid || null,
        media_type: payload.mediaType || "Anime",
        status: payload.status || "saved",
        tags: payload.tags || "",
        deleted: Boolean(payload.deleted),
        updated_at: Date.now(),
      },
      { headers: authHeaders(), timeout: 8000 },
    )
    .catch(() => {});
}

function queueListSync(key, value, deleted = false) {
  if (!activeKey || !key) return;
  axios
    .post(
      `${SYNC_BASE_URL}/api/sync/lists`,
      { key, value, deleted, updated_at: Date.now() },
      { headers: authHeaders(), timeout: 8000 },
    )
    .catch(() => {});
}

function queueRepoSync(repoUrl, deleted = false) {
  if (!activeKey || !repoUrl) return;
  axios
    .post(
      `${SYNC_BASE_URL}/api/sync/repos`,
      { repo_url: repoUrl, deleted: Boolean(deleted), updated_at: Date.now() },
      { headers: authHeaders(), timeout: 8000 },
    )
    .catch(() => {});
}

function queueExtensionSync(payload) {
  if (!activeKey || !payload?.extName) return;
  axios
    .post(
      `${SYNC_BASE_URL}/api/sync/extensions`,
      {
        media_type: payload.mediaType || "Anime",
        repo_owner: payload.repoOwner || "TheYogMehta",
        ext_name: payload.extName,
        repo_url: payload.repoUrl || null,
        deleted: Boolean(payload.deleted),
        updated_at: Date.now(),
      },
      { headers: authHeaders(), timeout: 8000 },
    )
    .catch(() => {});
}

function stopSseListener() {
  if (sseReconnectTimer) {
    clearTimeout(sseReconnectTimer);
    sseReconnectTimer = null;
  }
  if (sseReq) {
    try {
      sseReq.destroy();
    } catch (_) {}
    sseReq = null;
  }
  sseConnected = false;
}

function startSseListener() {
  stopSseListener();
  if (!activeKey) return;

  try {
    const urlObj = new URL(`${SYNC_BASE_URL}/api/sync/events`);
    const transport = urlObj.protocol === "https:" ? https : http;

    sseReq = transport.request(
      urlObj,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${activeKey}`,
          Accept: "text/event-stream",
        },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          scheduleSseReconnect();
          return;
        }
        sseConnected = true;
        sseBackoffMs = 3000;

        let buffer = "";
        let currentEvent = "message";
        res.on("data", (chunk) => {
          buffer += chunk.toString("utf8");
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || "";

          for (const line of lines) {
            if (!line) {
              currentEvent = "message";
              continue;
            }
            if (line.startsWith(":")) continue;
            if (line.startsWith("event:")) {
              currentEvent = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              const raw = line.slice(5).trim();
              try {
                const data = JSON.parse(raw);
                if (currentEvent === "watched") {
                  applyRemoteWatched(data);
                } else if (currentEvent === "library") {
                  applyRemoteLibrary(data);
                } else if (currentEvent === "list") {
                  applyRemoteList(data);
                } else if (currentEvent === "repo") {
                  applyRemoteRepo(data);
                } else if (currentEvent === "extension") {
                  applyRemoteExtension(data);
                } else if (currentEvent === "batch") {
                  (data.repos || []).forEach(applyRemoteRepo);
                  (data.extensions || []).forEach(applyRemoteExtension);
                  (data.lists || []).forEach(applyRemoteList);
                  (data.library || []).forEach(applyRemoteLibrary);
                  (data.watched || []).forEach(applyRemoteWatched);
                }
                if (
                  currentEvent !== "connected" &&
                  typeof global.sendToRenderer === "function"
                ) {
                  global.sendToRenderer("cloud-sync-update", {
                    event: currentEvent,
                  });
                }
              } catch (_) {}
            }
          }
        });

        res.on("end", () => {
          sseConnected = false;
          scheduleSseReconnect();
        });
        res.on("error", () => {
          sseConnected = false;
          scheduleSseReconnect();
        });
      },
    );

    sseReq.on("error", () => {
      sseConnected = false;
      scheduleSseReconnect();
    });
    sseReq.end();
  } catch (_) {
    scheduleSseReconnect();
  }
}

function scheduleSseReconnect() {
  if (!activeKey || sseReconnectTimer) return;
  const delay = sseBackoffMs;
  sseBackoffMs = Math.min(60000, sseBackoffMs * 2);
  sseReconnectTimer = setTimeout(() => {
    sseReconnectTimer = null;
    if (activeKey) startSseListener();
  }, delay);
  if (typeof sseReconnectTimer.unref === "function") sseReconnectTimer.unref();
}

async function initCloudSync() {
  if (isInitialized) return;
  isInitialized = true;
  await loadCredentials();
  if (activeKey) {
    logger.info(
      "[CloudSync] Sync key found, pulling latest delta and connecting SSE...",
    );
    pullDelta().catch(() => {});
    startSseListener();
  }
}

module.exports = {
  createAccount,
  recoverAccount,
  rotateKey,
  disconnectLocal,
  deleteRemoteAccount,
  getStatus,
  pullDelta,
  pushAllLocal,
  queueWatchedSync,
  queueLibrarySync,
  queueListSync,
  queueRepoSync,
  queueExtensionSync,
  getMissingExtensions,
  installMissingExtensions,
  dismissMissingExtensions,
  initCloudSync,
};
