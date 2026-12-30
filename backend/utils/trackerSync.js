const { logger } = require("./AppLogger");
const { queryAll } = require("./db");
const { MalAddToList, MalSyncType } = require("./mal");
const { AniListSyncAll, AniListUpdateEntry } = require("./anilist");
const { MangaBakaGetUserList, MangaBakaUpdateEntry } = require("./mangabaka");

let crossSyncRunning = false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TRACKER_MIN_INTERVAL_MS = {
  mal: 450,
  anilist: 800,
  mangabaka: 500,
};
const lastTrackerCallAt = {
  mal: 0,
  anilist: 0,
  mangabaka: 0,
};

async function callWithRateLimit(tracker, fn) {
  const minInterval = TRACKER_MIN_INTERVAL_MS[tracker] || 500;
  for (let attempt = 0; attempt < 4; attempt++) {
    const waitMs =
      minInterval - (Date.now() - (lastTrackerCallAt[tracker] || 0));
    if (waitMs > 0) await sleep(waitMs);
    lastTrackerCallAt[tracker] = Date.now();
    try {
      return await fn();
    } catch (err) {
      const status = err?.response?.status;
      if ((status === 429 || status === 503) && attempt < 3) {
        const retryAfterSec = parseInt(
          err.response?.headers?.["retry-after"] || "0",
          10,
        );
        const backoffMs =
          retryAfterSec > 0 ? retryAfterSec * 1000 : (attempt + 1) * 3000;
        logger.warn(
          `[TrackerCrossSync] ${tracker} HTTP ${status}, backing off ${backoffMs}ms...`,
        );
        await sleep(backoffMs);
        continue;
      }
      throw err;
    }
  }
}

async function resolveAnilistIdFromDb(mediaType, malid) {
  if (!global.mappingDb || !malid) return null;
  try {
    const row = await global.mappingDb
      .prepare(
        "SELECT anilist_id FROM anilist_map WHERE media_type = ? AND malid = ? LIMIT 1",
      )
      .get(mediaType, Number(malid));
    return row?.anilist_id || null;
  } catch (_) {
    return null;
  }
}

async function resolveMalIdFromAnilistDb(mediaType, anilistId) {
  if (!global.mappingDb || !anilistId) return null;
  try {
    const row = await global.mappingDb
      .prepare(
        "SELECT malid FROM anilist_map WHERE media_type = ? AND anilist_id = ? LIMIT 1",
      )
      .get(mediaType, Number(anilistId));
    return row?.malid || null;
  } catch (_) {
    return null;
  }
}

async function resolveMangaBakaIdFromDb(malid, anilistId = null) {
  if (!global.mappingDb) return null;
  try {
    if (malid) {
      const row = await global.mappingDb
        .prepare(
          "SELECT mangabaka_id FROM mangabaka_map WHERE malid = ? LIMIT 1",
        )
        .get(Number(malid));
      if (row?.mangabaka_id) return row.mangabaka_id;
    }
    if (anilistId) {
      const row = await global.mappingDb
        .prepare(
          "SELECT mangabaka_id FROM mangabaka_map WHERE anilist_id = ? LIMIT 1",
        )
        .get(Number(anilistId));
      if (row?.mangabaka_id) return row.mangabaka_id;
    }
  } catch (_) {}
  return null;
}

async function resolveMalIdFromMangaBakaDb(mbId) {
  if (!global.mappingDb || !mbId) return null;
  try {
    const row = await global.mappingDb
      .prepare("SELECT malid FROM mangabaka_map WHERE mangabaka_id = ? LIMIT 1")
      .get(Number(mbId));
    return row?.malid || null;
  } catch (_) {
    return null;
  }
}

async function crossSyncTrackers({ refreshRemote = true } = {}) {
  if (crossSyncRunning) {
    return { ok: true, skipped: true, reason: "Already syncing" };
  }
  crossSyncRunning = true;
  const stats = {
    animePushedToMal: 0,
    animePushedToAniList: 0,
    mangaPushedToMal: 0,
    mangaPushedToAniList: 0,
    mangaPushedToMangaBaka: 0,
  };

  try {
    if (refreshRemote) {
      if (global.AniListLoggedIn) await AniListSyncAll().catch(() => {});
      if (global.MangaBakaLoggedIn)
        await MangaBakaGetUserList().catch(() => {});
    }

    // 1. Anime Cross-Sync (MAL <-> AniList)
    if (global.MalLoggedIn && global.AniListLoggedIn) {
      const malAnime = await queryAll("SELECT * FROM MyAnimeList").catch(
        () => [],
      );
      const alAnime = await queryAll("SELECT * FROM AniListAnime").catch(
        () => [],
      );

      const byMal = new Map();
      for (const r of malAnime) {
        const malid = parseInt(r.id, 10);
        if (!malid) continue;
        byMal.set(malid, { mal: r, al: null });
      }
      for (const r of alAnime) {
        const malid =
          parseInt(r.malid, 10) ||
          (await resolveMalIdFromAnilistDb("Anime", r.id));
        if (!malid) continue;
        const entry = byMal.get(malid) || { mal: null, al: null };
        entry.al = r;
        byMal.set(malid, entry);
      }

      for (const [malid, { mal, al }] of byMal.entries()) {
        const malProg = Number(mal?.watched) || 0;
        const alProg = Number(al?.watched) || 0;
        const targetProg = Math.max(malProg, alProg);
        const isComp =
          mal?.status === "completed" || al?.status === "completed";

        if (
          !mal ||
          malProg < targetProg ||
          (isComp && mal.status !== "completed")
        ) {
          try {
            const nextStatus = isComp
              ? "completed"
              : mal?.status ||
                (al?.status === "planning" ? "plan_to_watch" : "watching");
            await callWithRateLimit("mal", () =>
              MalAddToList("anime", malid, nextStatus, targetProg, {
                skipSync: true,
              }),
            );
            stats.animePushedToMal++;
          } catch (_) {}
        }

        if (
          !al ||
          alProg < targetProg ||
          (isComp && al.status !== "completed")
        ) {
          const alId =
            (al?.id ? parseInt(al.id, 10) : null) ||
            (await resolveAnilistIdFromDb("Anime", malid));
          if (alId) {
            try {
              const nextStatus = isComp
                ? "completed"
                : al?.status ||
                  (mal?.status === "plan_to_watch" ? "planning" : "current");
              await callWithRateLimit("anilist", () =>
                AniListUpdateEntry("Anime", alId, nextStatus, targetProg),
              );
              stats.animePushedToAniList++;
            } catch (_) {}
          }
        }
      }
    }

    // 2. Manga Cross-Sync (MAL <-> AniList <-> MangaBaka)
    const activeMangaTrackers = [
      global.MalLoggedIn,
      global.AniListLoggedIn,
      global.MangaBakaLoggedIn,
    ].filter(Boolean).length;

    if (activeMangaTrackers >= 2) {
      const malManga = global.MalLoggedIn
        ? await queryAll("SELECT * FROM MyMangaList").catch(() => [])
        : [];
      const alManga = global.AniListLoggedIn
        ? await queryAll("SELECT * FROM AniListManga").catch(() => [])
        : [];
      const mbManga = global.MangaBakaLoggedIn
        ? await queryAll("SELECT * FROM MangaBakaList").catch(() => [])
        : [];

      const byMal = new Map();
      for (const r of malManga) {
        const malid = parseInt(r.id, 10);
        if (!malid) continue;
        byMal.set(malid, { mal: r, al: null, mb: null });
      }
      for (const r of alManga) {
        const malid =
          parseInt(r.malid, 10) ||
          (await resolveMalIdFromAnilistDb("Manga", r.id));
        if (!malid) continue;
        const entry = byMal.get(malid) || { mal: null, al: null, mb: null };
        entry.al = r;
        byMal.set(malid, entry);
      }
      for (const r of mbManga) {
        const malid =
          parseInt(r.malid, 10) || (await resolveMalIdFromMangaBakaDb(r.id));
        if (!malid) continue;
        const entry = byMal.get(malid) || { mal: null, al: null, mb: null };
        entry.mb = r;
        byMal.set(malid, entry);
      }

      for (const [malid, { mal, al, mb }] of byMal.entries()) {
        const malProg = Number(mal?.read) || 0;
        const alProg = Number(al?.read) || 0;
        const mbProg = Number(mb?.read) || 0;
        const targetProg = Math.max(malProg, alProg, mbProg);
        const isComp =
          mal?.status === "completed" ||
          al?.status === "completed" ||
          mb?.status === "completed";

        if (
          global.MalLoggedIn &&
          (!mal ||
            malProg < targetProg ||
            (isComp && mal.status !== "completed"))
        ) {
          try {
            const nextStatus = isComp ? "completed" : mal?.status || "reading";
            await callWithRateLimit("mal", () =>
              MalAddToList("manga", malid, nextStatus, targetProg, {
                skipSync: true,
              }),
            );
            stats.mangaPushedToMal++;
          } catch (_) {}
        }

        if (
          global.AniListLoggedIn &&
          (!al || alProg < targetProg || (isComp && al.status !== "completed"))
        ) {
          const alId =
            (al?.id ? parseInt(al.id, 10) : null) ||
            (await resolveAnilistIdFromDb("Manga", malid));
          if (alId) {
            try {
              const nextStatus = isComp ? "completed" : al?.status || "current";
              await callWithRateLimit("anilist", () =>
                AniListUpdateEntry("Manga", alId, nextStatus, targetProg),
              );
              stats.mangaPushedToAniList++;
            } catch (_) {}
          }
        }

        if (
          global.MangaBakaLoggedIn &&
          (!mb || mbProg < targetProg || (isComp && mb.status !== "completed"))
        ) {
          const mbId =
            (mb?.id ? parseInt(mb.id, 10) : null) ||
            (await resolveMangaBakaIdFromDb(malid, al?.id || null));
          if (mbId) {
            try {
              const nextStatus = isComp ? "completed" : mb?.status || "reading";
              await callWithRateLimit("mangabaka", () =>
                MangaBakaUpdateEntry(mbId, nextStatus, targetProg),
              );
              stats.mangaPushedToMangaBaka++;
            } catch (_) {}
          }
        }
      }
    }

    if (stats.animePushedToMal > 0) {
      await MalSyncType("anime", true).catch(() => {});
    }
    if (stats.mangaPushedToMal > 0) {
      await MalSyncType("manga", true).catch(() => {});
    }

    logger.info(`[TrackerCrossSync] Completed: ${JSON.stringify(stats)}`);
    return { ok: true, ...stats };
  } finally {
    crossSyncRunning = false;
  }
}

module.exports = {
  crossSyncTrackers,
  resolveAnilistIdFromDb,
  resolveMalIdFromAnilistDb,
  resolveMangaBakaIdFromDb,
  resolveMalIdFromMangaBakaDb,
};
