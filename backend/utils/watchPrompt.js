const { parseTags } = require("./constants");

/**
 * Check whether the user should be prompted to add a title to their
 * connected & mapped trackers (MAL, AniList, MangaBaka).
 */
async function checkWatchPrompt({
  type = "Anime",
  id,
  malid = null,
  anilistId = null,
  mangabakaId = null,
} = {}) {
  const normType = type === "Manga" ? "Manga" : type === "Anime" ? "Anime" : null;
  const cleanId = String(id || "").trim();
  if (!normType || !cleanId) {
    return { shouldPrompt: false };
  }

  const targetTag = normType === "Manga" ? "Reading" : "Watching";
  const cols =
    normType === "Manga"
      ? "id, title, CustomTag, MalID, AnilistID, MangaBakaID"
      : "id, title, CustomTag, MalID, AnilistID";
  const row = await global.db
    .prepare(`SELECT ${cols} FROM ${normType} WHERE id = ? LIMIT 1`)
    .get(cleanId);

  let effMalId =
    malid && String(malid).trim()
      ? String(malid).trim()
      : row?.MalID
        ? String(row.MalID).trim()
        : null;
  let effAnilistId =
    anilistId && String(anilistId).trim()
      ? String(anilistId).trim()
      : row?.AnilistID
        ? String(row.AnilistID).trim()
        : null;
  let effMbId =
    normType === "Manga"
      ? mangabakaId && String(mangabakaId).trim()
        ? String(mangabakaId).trim()
        : row?.MangaBakaID
          ? String(row.MangaBakaID).trim()
          : null
      : null;

  if (
    effMalId &&
    global.mappingDb &&
    (!effAnilistId || (normType === "Manga" && !effMbId))
  ) {
    try {
      const mSql =
        normType === "Manga"
          ? "SELECT anilist_id, mangabaka_id FROM manga WHERE malid = ? LIMIT 1"
          : "SELECT anilist_id FROM anime WHERE malid = ? LIMIT 1";
      const mRow = global.mappingDb.prepare(mSql).get(parseInt(effMalId, 10));
      if (mRow) {
        if (!effAnilistId && mRow.anilist_id) {
          effAnilistId = String(mRow.anilist_id);
        }
        if (normType === "Manga" && !effMbId && mRow.mangabaka_id) {
          effMbId = String(mRow.mangabaka_id);
        }
      }
    } catch (_) {}
  }

  const trackersToAdd = [];

  if (global.MalLoggedIn && effMalId) {
    try {
      const malTable = normType === "Manga" ? "MyMangaList" : "MyAnimeList";
      const inMal = await global.db
        .prepare(`SELECT 1 FROM ${malTable} WHERE id = ? LIMIT 1`)
        .get(String(effMalId));
      if (!inMal) trackersToAdd.push("mal");
    } catch (_) {}
  }

  if (global.AniListLoggedIn && (effAnilistId || effMalId)) {
    try {
      const alTable = normType === "Manga" ? "AniListManga" : "AniListAnime";
      const inAl = effAnilistId
        ? await global.db
            .prepare(`SELECT 1 FROM ${alTable} WHERE id = ? LIMIT 1`)
            .get(String(effAnilistId))
        : await global.db
            .prepare(`SELECT 1 FROM ${alTable} WHERE malid = ? LIMIT 1`)
            .get(parseInt(effMalId, 10));
      if (!inAl && effAnilistId) trackersToAdd.push("anilist");
    } catch (_) {}
  }

  if (
    normType === "Manga" &&
    global.MangaBakaLoggedIn &&
    (effMbId || effMalId)
  ) {
    try {
      const inMb = effMbId
        ? await global.db
            .prepare("SELECT 1 FROM MangaBakaList WHERE id = ? LIMIT 1")
            .get(String(effMbId))
        : await global.db
            .prepare("SELECT 1 FROM MangaBakaList WHERE malid = ? LIMIT 1")
            .get(parseInt(effMalId, 10));
      if (!inMb && effMbId) trackersToAdd.push("mangabaka");
    } catch (_) {}
  }

  return {
    shouldPrompt: trackersToAdd.length > 0,
    targetTag,
    title: row?.title || "",
    trackersToAdd,
    malid: effMalId || null,
    anilistId: effAnilistId || null,
    mangabakaId: effMbId || null,
  };
}

/**
 * Add a title to Watching/Reading locally and on the specified connected trackers.
 */
async function acceptWatchPrompt({
  type = "Anime",
  id,
  title = "",
  provider = null,
  malid = null,
  anilistId = null,
  mangabakaId = null,
  trackersToAdd = [],
} = {}) {
  const normType = type === "Manga" ? "Manga" : "Anime";
  const cleanId = String(id || "").trim();
  if (!cleanId) throw new Error("id is required");

  const targetTag = normType === "Manga" ? "Reading" : "Watching";
  const existing = await global.db
    .prepare(
      `SELECT id, title, CustomTag, MalID, AnilistID${normType === "Manga" ? ", MangaBakaID" : ""} FROM ${normType} WHERE id = ? LIMIT 1`,
    )
    .get(cleanId);

  const existingTags = parseTags(existing?.CustomTag || "");
  if (
    !existingTags.some(
      (t) => String(t || "").toLowerCase() === targetTag.toLowerCase(),
    )
  ) {
    existingTags.push(targetTag);
  }
  const nextTagsJson = JSON.stringify(existingTags);

  if (existing) {
    await global.db
      .prepare(
        `UPDATE ${normType} SET CustomTag = ?, last_updated = CURRENT_TIMESTAMP WHERE id = ?`,
      )
      .run(nextTagsJson, cleanId);
  } else {
    await global.db
      .prepare(
        `INSERT INTO ${normType} (id, title, provider, MalID, CustomTag, last_updated)
         VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
      )
      .run(
        cleanId,
        String(title || "").trim() || cleanId,
        provider ? String(provider) : null,
        malid ? String(malid).trim() : null,
        nextTagsJson,
      );
  }

  const effMalId =
    (malid && String(malid).trim()) ||
    (existing?.MalID ? String(existing.MalID) : null);
  const effAnilistId =
    (anilistId && String(anilistId).trim()) ||
    (existing?.AnilistID ? String(existing.AnilistID) : null);
  const effMbId =
    (mangabakaId && String(mangabakaId).trim()) ||
    (existing?.MangaBakaID ? String(existing.MangaBakaID) : null);
  const listFilter = Array.isArray(trackersToAdd) ? trackersToAdd : [];
  const trackerErrors = [];

  if (
    global.MalLoggedIn &&
    effMalId &&
    (listFilter.length === 0 || listFilter.includes("mal"))
  ) {
    try {
      const { MalAddToList } = require("./mal");
      await MalAddToList(
        normType.toLowerCase(),
        effMalId,
        normType === "Manga" ? "reading" : "watching",
        0,
      );
    } catch (e) {
      trackerErrors.push(`MAL: ${e.message}`);
    }
  }

  if (
    global.AniListLoggedIn &&
    effAnilistId &&
    (listFilter.length === 0 || listFilter.includes("anilist"))
  ) {
    try {
      const { AniListUpdateEntry } = require("./anilist");
      await AniListUpdateEntry(normType, effAnilistId, "current", 0);
    } catch (e) {
      trackerErrors.push(`AniList: ${e.message}`);
    }
  }

  if (
    normType === "Manga" &&
    global.MangaBakaLoggedIn &&
    effMbId &&
    (listFilter.length === 0 || listFilter.includes("mangabaka"))
  ) {
    try {
      const { MangaBakaUpdateEntry } = require("./mangabaka");
      await MangaBakaUpdateEntry(effMbId, "reading", 0);
    } catch (e) {
      trackerErrors.push(`MangaBaka: ${e.message}`);
    }
  }

  try {
    const { queueLibrarySync } = require("./cloudSync");
    queueLibrarySync({
      mediaType: normType,
      provider: provider ? String(provider) : "local",
      id: cleanId,
      malid: effMalId || null,
      status: "saved",
      tags: nextTagsJson,
    });
  } catch (_) {}

  return { ok: true, targetTag, tags: existingTags, trackerErrors };
}

module.exports = {
  checkWatchPrompt,
  acceptWatchPrompt,
};
