const { logger } = require("./AppLogger");
const { queryAll, queryOne, run, mappingQueryOne } = require("./db");
const { settingfetch, providerFetch } = require("./settings");
const { animeinfo } = require("./AnimeManga");
const { downloadAnimeSingle, fetchAllEpisodes } = require("../download");
const {
  getEffectiveLibraryPaths,
  getEffectiveDownloadLocation,
} = require("./DirectoryMaker");
const { FindMapping } = require("./Metadata");

let workerTimer = null;
let isTickRunning = false;
const HOUR_SEC = 3600;

async function refreshAiringInfoForItem(item, minEpisode = 1) {
  if (!global.mappingDb || !item.malid) return null;
  try {
    const animeRow = await mappingQueryOne(
      "SELECT livechart_id, episodes, status FROM anime WHERE malid = ? LIMIT 1",
      [Number(item.malid)],
    );
    const lcId = item.livechart_id || animeRow?.livechart_id || null;
    let nextEp = null;
    if (lcId) {
      const nowSec = Math.floor(Date.now() / 1000);
      nextEp = await mappingQueryOne(
        "SELECT episode, date FROM next_episodes WHERE livechart_id = ? AND episode >= ? AND date >= ? ORDER BY episode ASC, date ASC LIMIT 1",
        [String(lcId), Number(minEpisode || 1), nowSec - 24 * HOUR_SEC],
      );
    }
    return {
      livechart_id: lcId,
      total_episodes: animeRow?.episodes ? Number(animeRow.episodes) : null,
      anime_status: animeRow?.status || null,
      next_episode: nextEp?.episode ? Number(nextEp.episode) : null,
      next_air_date: nextEp?.date ? Number(nextEp.date) : null,
    };
  } catch (_) {
    return null;
  }
}

/**
 * Checks one AutoCheckSchedule item on its selected provider,
 * queues any newly aired episode(s), and removes the item if the season is complete.
 */
async function checkScheduleItem(id) {
  const item = await queryOne(
    "SELECT * FROM AutoCheckSchedule WHERE id = ? LIMIT 1",
    [String(id)],
  );
  if (!item) return { ok: false, error: "Item not found" };

  const nowSec = Math.floor(Date.now() / 1000);
  const config = await settingfetch();
  let providerName = item.provider || config?.Animeprovider || "pahe";
  let targetProviderId = item.provider_id;

  if (
    item.malid &&
    global.mappingDb &&
    (!item.provider ||
      !targetProviderId ||
      targetProviderId === String(item.malid))
  ) {
    try {
      const cleanPref = String(providerName).toLowerCase().split("/").pop();
      const installed = Object.keys(global.Anime_providers || {}).map((k) =>
        k.toLowerCase().split("/").pop(),
      );
      const tryList = [
        cleanPref,
        ...installed.filter((p) => p && p !== cleanPref),
      ].filter(Boolean);
      for (const prov of tryList) {
        if (!/^[a-z0-9_\-]+$/.test(prov)) continue;
        const row = await mappingQueryOne(
          `SELECT id FROM "${prov}" WHERE malid = ? LIMIT 1`,
          [Number(item.malid)],
        ).catch(() => null);
        if (row?.id) {
          providerName = prov;
          targetProviderId = String(row.id);
          await run(
            "UPDATE AutoCheckSchedule SET provider = ?, provider_id = ? WHERE id = ?",
            [providerName, targetProviderId, item.id],
          ).catch(() => {});
          break;
        }
      }
    } catch (_) {}
  }

  if (
    item.malid &&
    (!targetProviderId || targetProviderId === String(item.malid))
  ) {
    await run(
      "UPDATE AutoCheckSchedule SET last_checked_at = ?, next_check_at = ?, status = ? WHERE id = ?",
      [
        nowSec,
        nowSec + HOUR_SEC,
        "Not mapped to any installed provider",
        item.id,
      ],
    ).catch(() => {});
    return { ok: false, error: "Not mapped to any installed provider yet" };
  }

  try {
    const pObj = await providerFetch("Anime", providerName);
    const info = await animeinfo(
      pObj,
      config?.CustomDownloadLocationAnime,
      targetProviderId,
      false,
    );

    let epList = Array.isArray(info?.episodes)
      ? info.episodes
      : Array.isArray(info?.ep)
        ? info.ep
        : [];
    if (epList.length === 0) {
      epList = (await fetchAllEpisodes(pObj, targetProviderId)) || [];
    }

    // Collect already downloaded episodes on disk
    const checkPaths = [
      ...getEffectiveLibraryPaths("Anime", config).paths,
      ...(getEffectiveDownloadLocation("Anime", config)
        ? [getEffectiveDownloadLocation("Anime", config)]
        : []),
    ];
    let downloadedEps = new Set();
    try {
      const localInfo = await FindMapping(
        "Anime",
        targetProviderId,
        item.malid || null,
        checkPaths,
      );
      if (Array.isArray(localInfo?.DownloadedEpisodes)) {
        downloadedEps = new Set(
          localInfo.DownloadedEpisodes.map((n) => Number(n)),
        );
      }
    } catch (_) {}

    const lastFound = Number(item.last_found_episode || 0);
    const targetMinEp = Math.max(lastFound + 1, Number(item.next_episode || 1));

    const parsedEps = epList
      .map((e) => {
        const num = Number(e.number ?? e.epNum ?? e.episode);
        const epId = e.id || e.epid || e.url;
        return { raw: e, num, epId };
      })
      .filter((e) => Number.isFinite(e.num) && e.epId)
      .sort((a, b) => a.num - b.num);

    const newEps = parsedEps.filter(
      (e) => e.num >= targetMinEp && !downloadedEps.has(e.num),
    );

    let queuedCount = 0;
    let highestQueued = lastFound;
    for (const ep of newEps) {
      const res = await downloadAnimeSingle(
        providerName,
        targetProviderId,
        ep.epId,
        ep.num,
        item.title,
        true,
        config,
        pObj,
        false,
        item.malid || null,
        config?.SubDub || "sub",
        config?.PreferredQuality || "1080p",
      );
      if (!res?.error) {
        queuedCount++;
        if (ep.num > highestQueued) highestQueued = ep.num;
      }
      // Gentle delay between queueing multiple episodes
      await new Promise((r) => setTimeout(r, 800));
    }

    const totalEps = Number(item.total_episodes || info?.totalEpisodes || 0);
    const airingMeta = await refreshAiringInfoForItem(item, highestQueued + 1);
    const resolvedTotal = airingMeta?.total_episodes || totalEps;
    const statusStr = String(
      airingMeta?.anime_status || info?.status || "",
    ).trim();
    const isCompletedStatus = /finished|completed/i.test(statusStr);
    const isFinished =
      isCompletedStatus &&
      (resolvedTotal === 0 || highestQueued >= resolvedTotal);

    if (isFinished) {
      await run("DELETE FROM AutoCheckSchedule WHERE id = ?", [item.id]);
      logger.info(
        `[autoSchedule] Series completed for "${item.title}" (${highestQueued}/${resolvedTotal || "?"}) — removed from Auto-Check.`,
      );
      return {
        ok: true,
        completed: true,
        queuedCount,
        highestEpisode: highestQueued,
      };
    }

    const hasFutureNextEp =
      airingMeta?.next_episode && airingMeta.next_episode > highestQueued;
    const nextEp = hasFutureNextEp
      ? airingMeta.next_episode
      : highestQueued > 0
        ? highestQueued + 1
        : item.next_episode || 1;
    const nextAir = hasFutureNextEp ? airingMeta?.next_air_date || null : null;
    const WEEK_SEC = 7 * 24 * HOUR_SEC;
    // After downloading: wait until next episode airs (+1h) if known, otherwise 1 week.
    // If not found yet on provider: always retry in 1h.
    const nextCheckAt =
      queuedCount > 0
        ? nextAir && nextAir + HOUR_SEC > nowSec
          ? nextAir + HOUR_SEC
          : nowSec + WEEK_SEC
        : nowSec + HOUR_SEC;

    await run(
      `UPDATE AutoCheckSchedule
       SET last_checked_at = ?,
           next_check_at = ?,
           last_found_episode = ?,
           next_episode = ?,
           next_air_date = ?,
           total_episodes = COALESCE(?, total_episodes),
           status = ?
       WHERE id = ?`,
      [
        nowSec,
        nextCheckAt,
        highestQueued,
        nextEp,
        nextAir,
        resolvedTotal || null,
        queuedCount > 0 ? `Queued Ep ${highestQueued}` : "Waiting (1h retry)",
        item.id,
      ],
    );

    return {
      ok: true,
      completed: false,
      queuedCount,
      highestEpisode: highestQueued,
      nextCheckAt,
    };
  } catch (err) {
    logger.warn(
      `[autoSchedule] Check failed for "${item.title}": ${err.message}`,
    );
    await run(
      "UPDATE AutoCheckSchedule SET last_checked_at = ?, next_check_at = ?, status = ? WHERE id = ?",
      [nowSec, nowSec + HOUR_SEC, `Error: ${err.message}`, item.id],
    ).catch(() => {});
    return { ok: false, error: err.message };
  }
}

async function runAutoScheduleTick() {
  if (isTickRunning || !global.db) return;
  isTickRunning = true;
  try {
    // Rate-limit: skip auto-check if download queue already has many pending items
    const qRow = await queryOne(
      "SELECT COUNT(*) AS cnt FROM DownloadQueue WHERE status IN ('downloading', 'queued', 'pending')",
    ).catch(() => ({ cnt: 0 }));
    if ((qRow?.cnt || 0) > 5) {
      return;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const dueItems =
      (await queryAll(
        `SELECT id FROM AutoCheckSchedule
         WHERE (next_check_at IS NULL OR next_check_at <= ?)
           AND (next_air_date IS NULL OR next_air_date + 3600 <= ?)
         ORDER BY COALESCE(next_check_at, 0) ASC
         LIMIT 2`,
        [nowSec, nowSec],
      )) || [];

    for (let i = 0; i < dueItems.length; i++) {
      await checkScheduleItem(dueItems[i].id);
      if (i + 1 < dueItems.length) {
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  } catch (err) {
    logger.warn(`[autoSchedule] Tick error: ${err.message}`);
  } finally {
    isTickRunning = false;
  }
}

let firstTickTimer = null;

function startAutoScheduleWorker() {
  if (workerTimer) return;
  workerTimer = setInterval(runAutoScheduleTick, 60 * 1000);
  firstTickTimer = setTimeout(runAutoScheduleTick, 15 * 1000);
}

function stopAutoScheduleWorker() {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
  if (firstTickTimer) {
    clearTimeout(firstTickTimer);
    firstTickTimer = null;
  }
}

module.exports = {
  checkScheduleItem,
  refreshAiringInfoForItem,
  startAutoScheduleWorker,
  stopAutoScheduleWorker,
};
