const { queryOne, queryAll, run } = require("./db");
const { logger } = require("./AppLogger");
const { autoTrackMAL } = require("./mal");
const { autoTrackAniList } = require("./anilist");
const { autoTrackMangaBaka } = require("./mangabaka");

const MAX_VIDEO_DURATION_SECONDS = 86400;

function parseSeconds(val) {
  if (val === null || val === undefined) return 0;
  if (typeof val === "number") {
    return isNaN(val) || val > MAX_VIDEO_DURATION_SECONDS ? 0 : val;
  }
  const str = String(val).trim();
  if (!str) return 0;
  if (
    str.includes(" ") ||
    str.includes("-") ||
    str.includes("T") ||
    str.includes("Z") ||
    str.length > 12
  ) {
    return 0;
  }

  if (str.includes(":")) {
    const parts = str.split(":").map((p) => parseFloat(p));
    if (parts.some(isNaN)) return 0;
    if (parts.length === 3) {
      const totalSec = parts[0] * 3600 + parts[1] * 60 + parts[2];
      return totalSec > MAX_VIDEO_DURATION_SECONDS ? 0 : totalSec;
    } else if (parts.length === 2) {
      const totalSec = parts[0] * 60 + parts[1];
      return totalSec > MAX_VIDEO_DURATION_SECONDS ? 0 : totalSec;
    }
    return 0;
  }

  const num = parseFloat(str);
  return isNaN(num) || num > MAX_VIDEO_DURATION_SECONDS ? 0 : num;
}

/**
 * Compute resume timestamp in seconds for a saved video record.
 * Uses near-end threshold when duration is known so 75%-completed items still resume.
 */
function computeResumeTime({
  currentTime,
  duration = 0,
  isCompleted = false,
  rewindSeconds = 5,
  endThresholdSeconds = 15,
} = {}) {
  let rawSec = parseSeconds(currentTime);
  const recDur = parseSeconds(duration);

  if (rawSec <= 0 || rawSec >= MAX_VIDEO_DURATION_SECONDS) {
    return 0;
  }

  if (recDur > 0) {
    if (rawSec >= recDur - endThresholdSeconds) {
      return 0;
    }
    if (rawSec > recDur) {
      rawSec = Math.max(0, recDur - rewindSeconds);
    }
    return Math.max(0, rawSec - rewindSeconds);
  }

  if (isCompleted) {
    return 0;
  }
  return Math.max(0, rawSec - rewindSeconds);
}

/**
 * Select the primary resume/continue record from grouped watch/read history.
 * Compares (season, number) tuples when tracking multi-season series.
 */
function selectLatestProgressRecord(
  uniqueRecords,
  history,
  { isVideo, isMovies, numCol, currentCol, dateCol },
) {
  const getSeason = (rec) =>
    isVideo && isMovies && rec?.season !== undefined && rec?.season !== null
      ? Number(rec.season) || 1
      : 1;
  const getNum = (rec) => Number(rec?.[numCol]) || 0;
  const compareTuplesDesc = (a, b) => {
    const sDiff = getSeason(b) - getSeason(a);
    if (sDiff !== 0) return sDiff;
    return getNum(b) - getNum(a);
  };
  const compareTuple = (a, b) => {
    const sDiff = getSeason(a) - getSeason(b);
    if (sDiff !== 0) return sDiff;
    return getNum(a) - getNum(b);
  };

  const inProgressRecords = uniqueRecords.filter(
    (h) =>
      h.is_completed === 0 &&
      (Number(h[currentCol]) > 0 || Number(h.time_spent) > 0),
  );
  const completedRecords = uniqueRecords.filter((h) => h.is_completed === 1);

  let targetRecord = null;
  let targetSuggestedNum = null;

  if (inProgressRecords.length > 0) {
    inProgressRecords.sort(compareTuplesDesc);
    const highestInProgress = inProgressRecords[0];

    let highestCompRec = null;
    if (completedRecords.length > 0) {
      completedRecords.sort(compareTuplesDesc);
      highestCompRec = completedRecords[0];
    }

    if (!highestCompRec || compareTuple(highestInProgress, highestCompRec) >= 0) {
      targetRecord = highestInProgress;
      targetSuggestedNum = getNum(highestInProgress);
    } else {
      const inProgTime = new Date(highestInProgress[dateCol]).getTime();
      const compTime = new Date(highestCompRec[dateCol]).getTime();
      if (inProgTime > compTime + 120000) {
        targetRecord = highestInProgress;
        targetSuggestedNum = getNum(highestInProgress);
      } else {
        targetRecord = highestCompRec;
        targetSuggestedNum = getNum(highestCompRec) + 1;
      }
    }
  } else if (completedRecords.length > 0) {
    completedRecords.sort(compareTuplesDesc);
    targetRecord = completedRecords[0];
    targetSuggestedNum = getNum(targetRecord) + 1;
  } else {
    const sortedHistory = [...history].sort(
      (a, b) => new Date(b[dateCol]).getTime() - new Date(a[dateCol]).getTime(),
    );
    targetRecord = sortedHistory[0] || null;
    targetSuggestedNum = targetRecord
      ? targetRecord.is_completed === 1
        ? getNum(targetRecord) + 1
        : getNum(targetRecord)
      : null;
  }

  return { targetRecord, targetSuggestedNum };
}

async function updateHistory({
  mediaId,
  type,
  title,
  number,
  season: rawSeason,
  currentTime,
  duration,
  timeSpent,
  image,
  provider,
  malid,
  subdub,
  sub_dub,
  isCompleted,
  timestamp,
  skipNotification = false,
  skipRpc = false,
}) {
  const tSpent = parseFloat(timeSpent || 0);
  const rawNum = parseFloat(number);
  const parsedNum =
    !isNaN(rawNum) && Number.isInteger(rawNum) ? Math.trunc(rawNum) : rawNum;

  const normalizedType =
    typeof mediaId === "string" &&
    (mediaId.startsWith("tv:") || mediaId.startsWith("movie:"))
      ? "Movies"
      : type === "Movies"
        ? "Movies"
        : type === "Manga"
          ? "Manga"
          : "Anime";
  type = normalizedType;

  const isVideo = type === "Anime" || type === "Movies";
  const isAnime = type === "Anime";
  const isMovies = type === "Movies";
  const parsedSeason =
    isMovies && rawSeason !== undefined && rawSeason !== null
      ? parseInt(rawSeason, 10) || 1
      : 1;
  const langSubDub = subdub || sub_dub || null;
  if (type === "Movies") {
    malid = null;
  }

  // Resolve title
  let resolvedTitle = title;
  const mainTable = type === "Manga" ? "Manga" : isMovies ? "Movies" : "Anime";
  const historyTable = isMovies
    ? "SeriesMovieWatchHistory"
    : isAnime
      ? "WatchHistory"
      : "ReadHistory";
  const idField = isMovies ? "movie_id" : isAnime ? "anime_id" : "manga_id";
  const titleField = isMovies
    ? "title"
    : isAnime
      ? "anime_title"
      : "manga_title";
  const numberField = isVideo ? "episode_number" : "chapter_number";
  const currentField = isVideo ? "current_time" : "current_page";
  const totalField = isVideo ? "duration" : "total_pages";
  const timeField = isVideo ? "last_watched" : "last_read";

  if (!resolvedTitle || resolvedTitle === type) {
    try {
      const localRec = await queryOne(
        `SELECT title FROM ${mainTable} WHERE id = ?`,
        [mediaId],
      );
      if (localRec && localRec.title) {
        resolvedTitle = localRec.title;
      }
    } catch (e) {}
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

  // Update main table cache entry
  if (provider) {
    try {
      let exists = await queryOne(`SELECT id FROM ${mainTable} WHERE id = ?`, [
        mediaId,
      ]);
      if (type !== "Movies" && !exists && malid) {
        const byMal = await queryOne(
          `SELECT id FROM ${mainTable} WHERE MalID = ? LIMIT 1`,
          [String(malid)],
        );
        if (byMal && byMal.id) {
          mediaId = byMal.id;
          exists = byMal;
        }
      }
      if (!exists) {
        if (type === "Movies") {
          await run(
            `
            INSERT OR IGNORE INTO Movies (id, title, provider, image_url, last_updated)
            VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
          `,
            [mediaId, resolvedTitle || type, provider, image || null],
          );
        } else {
          await run(
            `
            INSERT OR IGNORE INTO ${mainTable} (id, title, provider, MalID, image_url, last_updated)
            VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
          `,
            [
              mediaId,
              resolvedTitle || type,
              provider,
              malid ? String(malid) : null,
              image || null,
            ],
          );
        }
      } else {
        if (type === "Movies") {
          await run(
            `
            UPDATE Movies 
            SET provider = COALESCE(provider, ?), 
                image_url = COALESCE(image_url, ?)
            WHERE id = ?
          `,
            [provider, image || null, mediaId],
          );
        } else {
          await run(
            `
            UPDATE ${mainTable} 
            SET provider = COALESCE(provider, ?), 
                MalID = COALESCE(MalID, ?), 
                image_url = COALESCE(image_url, ?)
            WHERE id = ?
          `,
            [provider, malid ? String(malid) : null, image || null, mediaId],
          );
        }
      }
    } catch (cacheErr) {
      logger.error(`Error saving ${type} history cache: ${cacheErr.message}`);
    }
  }

  // Sync across all sibling provider IDs linked to same MAL ID (Anime/Manga only)
  let queryIds = [mediaId];
  if (type !== "Movies") {
    try {
      const localRec = await queryOne(
        `SELECT MalID FROM ${mainTable} WHERE id = ?`,
        [mediaId],
      );
      if (localRec && localRec.MalID) {
        const siblings = await queryAll(
          `SELECT id FROM ${mainTable} WHERE MalID = ?`,
          [localRec.MalID],
        );
        siblings.forEach((s) => {
          if (s.id) queryIds.push(s.id);
        });
      }
    } catch (err) {}
  }
  queryIds = Array.from(new Set(queryIds));

  const placeholders = queryIds.map(() => "?").join(",");
  const strNum = String(number);
  const seasonCondition = isMovies
    ? ` AND (season = ? OR (? = 1 AND season IS NULL))`
    : ``;
  const seasonParams = isMovies ? [parsedSeason, parsedSeason] : [];
  let record = null;

  if (queryIds.length > 0) {
    if (resolvedTitle && resolvedTitle !== type) {
      record = await queryOne(
        `SELECT * FROM ${historyTable} WHERE (${idField} IN (${placeholders}) OR LOWER(${titleField}) = LOWER(?)) AND (${numberField} = ? OR CAST(${numberField} AS REAL) = ? OR ${numberField} = ?)${seasonCondition} ORDER BY id DESC LIMIT 1`,
        [
          ...queryIds,
          resolvedTitle,
          parsedNum,
          parsedNum,
          strNum,
          ...seasonParams,
        ],
      );
    } else {
      record = await queryOne(
        `SELECT * FROM ${historyTable} WHERE ${idField} IN (${placeholders}) AND (${numberField} = ? OR CAST(${numberField} AS REAL) = ? OR ${numberField} = ?)${seasonCondition} ORDER BY id DESC LIMIT 1`,
        [...queryIds, parsedNum, parsedNum, strNum, ...seasonParams],
      );
    }
  } else if (resolvedTitle && resolvedTitle !== type) {
    record = await queryOne(
      `SELECT * FROM ${historyTable} WHERE LOWER(${titleField}) = LOWER(?) AND (${numberField} = ? OR CAST(${numberField} AS REAL) = ? OR ${numberField} = ?)${seasonCondition} ORDER BY id DESC LIMIT 1`,
      [resolvedTitle, parsedNum, parsedNum, strNum, ...seasonParams],
    );
  }

  let curVal = isVideo ? parseSeconds(currentTime) : parseInt(currentTime || 1);
  const totVal = isVideo ? parseFloat(duration || 0) : parseInt(duration || 1);
  if (isVideo && totVal > 0 && curVal > totVal) {
    curVal = totVal;
  }
  let isComp;
  if (isCompleted !== undefined && isCompleted !== null) {
    isComp = isCompleted ? 1 : 0;
  } else {
    if (isVideo) {
      isComp = totVal > 0 && curVal / totVal >= 0.75 ? 1 : 0;
    } else {
      const cumulativeTime = (record?.time_spent || 0) + tSpent;
      const isNearEnd = totVal > 0 && curVal / totVal >= 0.85;
      isComp = isNearEnd && cumulativeTime >= 8 ? 1 : 0;
    }
  }

  const nowIso = timestamp
    ? new Date(timestamp).toISOString()
    : new Date().toISOString();

  const cleanDuplicates = async (excludeId) => {
    try {
      if (queryIds.length > 0) {
        await run(
          `DELETE FROM ${historyTable} WHERE (LOWER(${titleField}) = LOWER(?) OR ${idField} IN (${placeholders})) AND (${numberField} = ? OR CAST(${numberField} AS REAL) = ? OR ${numberField} = ?)${seasonCondition} AND id != ?`,
          [
            resolvedTitle || type,
            ...queryIds,
            parsedNum,
            parsedNum,
            strNum,
            ...seasonParams,
            excludeId,
          ],
        );
      } else {
        await run(
          `DELETE FROM ${historyTable} WHERE LOWER(${titleField}) = LOWER(?) AND (${numberField} = ? OR CAST(${numberField} AS REAL) = ? OR ${numberField} = ?)${seasonCondition} AND id != ?`,
          [
            resolvedTitle || type,
            parsedNum,
            parsedNum,
            strNum,
            ...seasonParams,
            excludeId,
          ],
        );
      }
    } catch (e) {}
  };

  const notifyCompletion = async () => {
    let synced = false;
    if (type === "Anime" || type === "Manga") {
      const [malOk, alOk, mbOk] = await Promise.all([
        autoTrackMAL(type, mediaId, parsedNum).catch(() => false),
        autoTrackAniList(type, mediaId, parsedNum).catch(() => false),
        autoTrackMangaBaka(type, mediaId, parsedNum).catch(() => false),
      ]);
      synced = Boolean(malOk || alOk || mbOk);
    }
    if (!synced) {
      const seasonInfo =
        isVideo && type === "Movies" && parsedSeason > 1
          ? ` Season ${parsedSeason}`
          : "";
      global.sendToRenderer("mal-sync-notification", {
        title: `${isVideo ? "Episode" : "Chapter"} Completed`,
        body: `Finished ${isVideo ? "watching" : "reading"} "${resolvedTitle || type}"${seasonInfo} ${isVideo ? "Episode" : "Chapter"} ${parsedNum}.`,
        icon: "/assets/luffy.png",
      });
    }
  };

  let cumulativeTimeSpent = tSpent;
  if (record) {
    cumulativeTimeSpent = (Number(record.time_spent) || 0) + tSpent;
    const nextComp =
      isCompleted === false ? 0 : record.is_completed === 1 ? 1 : isComp;
    const compAt =
      record.is_completed === 0 && nextComp === 1
        ? nowIso
        : nextComp === 0
          ? null
          : record.completed_at;

    const seasonUpdate = isMovies ? `, season = ?` : ``;
    const subDubUpdate = isVideo && langSubDub ? `, sub_dub = ?` : ``;
    const updateParams = [
      mediaId,
      resolvedTitle || type,
      curVal,
      totVal,
      tSpent,
      nextComp,
      nowIso,
      compAt,
    ];
    if (isMovies) updateParams.push(parsedSeason);
    if (isVideo && langSubDub) updateParams.push(langSubDub);
    updateParams.push(record.id);

    await run(
      `
      UPDATE ${historyTable} 
      SET ${idField} = ?, ${titleField} = ?, ${currentField} = ?, ${totalField} = ?, time_spent = time_spent + ?, is_completed = ?, ${timeField} = ?, completed_at = ?${seasonUpdate}, hidden = 0${subDubUpdate}
      WHERE id = ?
    `,
      updateParams,
    );

    await cleanDuplicates(record.id);

    if (record.is_completed === 0 && nextComp === 1) {
      if (!skipNotification) {
        await notifyCompletion();
      }
    }
  } else {
    const compAt = isComp === 1 ? nowIso : null;
    const insertCols = [
      idField,
      titleField,
      numberField,
      currentField,
      totalField,
      "time_spent",
      "is_completed",
      timeField,
      "completed_at",
    ];
    const insertVals = [
      mediaId,
      resolvedTitle || type,
      parsedNum,
      curVal,
      totVal,
      tSpent,
      isComp,
      nowIso,
      compAt,
    ];
    if (isMovies) {
      insertCols.push("season");
      insertVals.push(parsedSeason);
    }
    if (isVideo) {
      insertCols.push("sub_dub");
      insertVals.push(langSubDub || "sub");
    }

    const res = await run(
      `INSERT INTO ${historyTable} (${insertCols.join(", ")}) VALUES (${insertCols.map(() => "?").join(", ")})`,
      insertVals,
    );
    const newId = res?.lastInsertRowid || 0;

    if (newId > 0) {
      await cleanDuplicates(newId);
    }

    if (isComp === 1) {
      if (!skipNotification) {
        await notifyCompletion();
      }
    }
  }

  try {
    const { queueWatchedSync } = require("./cloudSync");
    queueWatchedSync({
      mediaType: type,
      provider: provider || "local",
      id: mediaId,
      malid: malid || null,
      episode: parsedNum,
      season: parsedSeason,
      progress: curVal,
      duration: totVal,
      timeSpent: cumulativeTimeSpent,
      subDub: langSubDub || "sub",
      isCompleted: isComp === 1,
      hidden: false,
    });
  } catch (_) {}

  if (process.versions?.electron && !skipRpc) {
    try {
      const { UpdateDiscordRPC } = require("./discord");
      if (typeof UpdateDiscordRPC === "function") {
        UpdateDiscordRPC(
          resolvedTitle || type,
          parsedNum,
          type,
          image,
          mediaId,
          currentTime,
          duration,
          parsedSeason,
        ).catch(() => {});
      }
    } catch (rpcErr) {}
  }
}

module.exports = {
  MAX_VIDEO_DURATION_SECONDS,
  updateHistory,
  parseSeconds,
  computeResumeTime,
  selectLatestProgressRecord,
};
