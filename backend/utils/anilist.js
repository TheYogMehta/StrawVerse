const axios = require("axios");
const { logger } = require("./AppLogger");
const { getKeyValue, setKeyValue, queryOne, run } = require("./db");
const { resolveMalIdFromMapping } = require("./mappingResolver");

const ANILIST_GRAPHQL_URL = "https://graphql.anilist.co";
const ANILIST_DEFAULT_CLIENT_ID = "59677";

global.AniListLoggedIn = false;
global.anilistUsername = null;

const STATUS_TO_ANILIST = {
  watching: "CURRENT",
  reading: "CURRENT",
  current: "CURRENT",
  completed: "COMPLETED",
  on_hold: "PAUSED",
  paused: "PAUSED",
  dropped: "DROPPED",
  plan_to_watch: "PLANNING",
  plan_to_read: "PLANNING",
  planning: "PLANNING",
};

const ANILIST_TO_STATUS = {
  CURRENT: "current",
  COMPLETED: "completed",
  PAUSED: "on_hold",
  DROPPED: "dropped",
  PLANNING: "planning",
  REPEATING: "current",
};

async function getAniListClientId() {
  if (ANILIST_DEFAULT_CLIENT_ID) return ANILIST_DEFAULT_CLIENT_ID;
  const saved = await getKeyValue("Settings", "anilistClientId").catch(
    () => null,
  );
  return saved ? String(saved).trim() : "";
}

async function getAniListToken() {
  const raw = await getKeyValue("Settings", "anilistToken").catch(() => null);
  if (!raw) return null;
  if (typeof raw === "object") return raw?.access_token || null;
  try {
    const parsed = JSON.parse(raw);
    return parsed?.access_token || null;
  } catch (_) {
    return typeof raw === "string" && raw.trim() ? raw.trim() : null;
  }
}

async function anilistGraphQL(query, variables = {}, token = null) {
  const authToken = token || (await getAniListToken());
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }
  const res = await axios.post(
    ANILIST_GRAPHQL_URL,
    { query, variables },
    { headers, timeout: 15000 },
  );
  if (res.data?.errors?.length) {
    throw new Error(res.data.errors[0]?.message || "AniList GraphQL error");
  }
  return res.data?.data;
}

async function AniListCreateUrl() {
  const clientId = await getAniListClientId();
  if (!clientId) return null;
  return `https://anilist.co/api/v2/oauth/authorize?client_id=${encodeURIComponent(clientId)}&response_type=token`;
}

async function AniListClearSession() {
  global.AniListLoggedIn = false;
  global.anilistUsername = null;
  try {
    await setKeyValue("Settings", "anilistToken", null);
    await setKeyValue("Settings", "anilistUserId", null);
    await setKeyValue("Settings", "anilistUsername", null);
  } catch (_) {}
}

async function AniListVerifyToken(accessToken) {
  const cleanToken = String(accessToken || "").trim();
  if (!cleanToken) throw new Error("Missing AniList access token");

  const data = await anilistGraphQL(
    `query { Viewer { id name } }`,
    {},
    cleanToken,
  );
  const viewer = data?.Viewer;
  if (!viewer?.id) throw new Error("Invalid AniList token");

  await setKeyValue(
    "Settings",
    "anilistToken",
    JSON.stringify({ access_token: cleanToken }),
  );
  await setKeyValue("Settings", "anilistUserId", String(viewer.id));
  await setKeyValue("Settings", "anilistUsername", viewer.name || "");

  global.AniListLoggedIn = true;
  global.anilistUsername = viewer.name || null;

  AniListSyncAll().catch((e) =>
    logger.warn(`[AniList] Background list sync failed: ${e.message}`),
  );

  return {
    userId: viewer.id,
    username: viewer.name,
  };
}

async function AniListLoadSession() {
  try {
    const token = await getAniListToken();
    if (!token) {
      global.AniListLoggedIn = false;
      global.anilistUsername = null;
      return false;
    }
    const username = await getKeyValue("Settings", "anilistUsername").catch(
      () => null,
    );
    global.AniListLoggedIn = true;
    global.anilistUsername = username || null;

    // Refresh viewer & lists in background
    anilistGraphQL(`query { Viewer { id name } }`, {}, token)
      .then(async (data) => {
        if (data?.Viewer?.id) {
          global.anilistUsername = data.Viewer.name || username || null;
          await setKeyValue(
            "Settings",
            "anilistUserId",
            String(data.Viewer.id),
          );
          await setKeyValue(
            "Settings",
            "anilistUsername",
            data.Viewer.name || "",
          );
          await AniListSyncAll();
        }
      })
      .catch(async (err) => {
        if (
          err.response?.status === 401 ||
          /invalid token/i.test(err.message)
        ) {
          await AniListClearSession();
        }
      });

    return true;
  } catch (e) {
    logger.warn(`[AniList] Failed loading session: ${e.message}`);
    return false;
  }
}

async function AniListGetUserList(mediaType = "ANIME") {
  const token = await getAniListToken();
  const userIdRaw = await getKeyValue("Settings", "anilistUserId").catch(
    () => null,
  );
  const userId = parseInt(userIdRaw, 10);
  if (!token || !userId) return [];

  const normType =
    String(mediaType).toUpperCase() === "MANGA" ? "MANGA" : "ANIME";
  const data = await anilistGraphQL(
    `query ($userId: Int, $type: MediaType) {
      MediaListCollection(userId: $userId, type: $type) {
        lists {
          entries {
            id
            status
            progress
            score(format: POINT_10_DECIMAL)
            updatedAt
            media {
              id
              idMal
              episodes
              chapters
              title { english romaji native }
              coverImage { large medium }
            }
          }
        }
      }
    }`,
    { userId, type: normType },
    token,
  );

  const table = normType === "MANGA" ? "AniListManga" : "AniListAnime";
  const progressCol = normType === "MANGA" ? "read" : "watched";
  const totalCol = normType === "MANGA" ? "totalChapters" : "totalEpisodes";

  const entries = [];
  for (const list of data?.MediaListCollection?.lists || []) {
    for (const entry of list.entries || []) {
      entries.push(entry);
    }
  }

  for (const entry of entries) {
    const m = entry.media;
    if (!m?.id) continue;
    const title =
      m.title?.english ||
      m.title?.romaji ||
      m.title?.native ||
      `AniList ${m.id}`;
    const total =
      normType === "MANGA" ? m.chapters || null : m.episodes || null;
    const status = ANILIST_TO_STATUS[entry.status] || "current";
    const updatedIso = entry.updatedAt
      ? new Date(entry.updatedAt * 1000).toISOString()
      : new Date().toISOString();

    await run(
      `INSERT INTO ${table} (id, malid, title, image, ${totalCol}, ${progressCol}, status, score, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         malid = excluded.malid,
         title = excluded.title,
         image = excluded.image,
         ${totalCol} = excluded.${totalCol},
         ${progressCol} = excluded.${progressCol},
         status = excluded.status,
         score = excluded.score,
         updated_at = excluded.updated_at`,
      [
        String(m.id),
        m.idMal || null,
        title,
        m.coverImage?.large || m.coverImage?.medium || null,
        total,
        entry.progress || 0,
        status,
        entry.score || 0,
        updatedIso,
      ],
    );
  }

  return entries;
}

async function AniListSyncAll() {
  if (!global.AniListLoggedIn) return { anime: 0, manga: 0 };
  const [anime, manga] = await Promise.all([
    AniListGetUserList("ANIME").catch(() => []),
    AniListGetUserList("MANGA").catch(() => []),
  ]);
  return { anime: anime.length, manga: manga.length };
}

async function resolveAniListMedia(mediaType, mediaId, explicitMalId = null) {
  const normType =
    String(mediaType).toLowerCase() === "manga" ? "MANGA" : "ANIME";
  const table = normType === "MANGA" ? "AniListManga" : "AniListAnime";
  const mainTable = normType === "MANGA" ? "Manga" : "Anime";

  let malid = explicitMalId ? parseInt(explicitMalId, 10) : null;
  let title = null;

  if (mediaId) {
    const localRec = await queryOne(
      `SELECT MalID, AnilistID, title FROM ${mainTable} WHERE id = ? OR folder_name = ?`,
      [mediaId, mediaId],
    ).catch(() => null);
    if (localRec?.AnilistID) {
      const explicitAlId = parseInt(localRec.AnilistID, 10);
      if (explicitAlId) {
        const cached = await queryOne(
          `SELECT * FROM ${table} WHERE id = ? LIMIT 1`,
          [String(explicitAlId)],
        ).catch(() => null);
        return {
          anilistId: explicitAlId,
          malid: localRec?.MalID ? parseInt(localRec.MalID, 10) : malid,
          title: cached?.title || localRec.title,
          cached,
        };
      }
    }
    if (!malid && localRec?.MalID) malid = parseInt(localRec.MalID, 10);
    if (localRec?.title) title = localRec.title;

    if (!malid && global.mappingDb) {
      malid = await resolveMalIdFromMapping({
        id: mediaId,
        mediaType: normType === "MANGA" ? "Manga" : "Anime",
      }).catch(() => null);
    }
  }

  if (malid && global.mappingDb) {
    try {
      const mapped = global.mappingDb
        .prepare(
          `SELECT anilist_id FROM anilist_map WHERE media_type = ? AND malid = ? LIMIT 1`,
        )
        .get(normType === "MANGA" ? "Manga" : "Anime", malid);
      if (mapped?.anilist_id) {
        const cached = await queryOne(
          `SELECT * FROM ${table} WHERE id = ? LIMIT 1`,
          [String(mapped.anilist_id)],
        ).catch(() => null);
        return {
          anilistId: mapped.anilist_id,
          malid,
          title: cached?.title || title,
          cached,
        };
      }
    } catch (_) {}
  }

  if (malid) {
    const cached = await queryOne(
      `SELECT * FROM ${table} WHERE malid = ? LIMIT 1`,
      [malid],
    ).catch(() => null);
    if (cached?.id) {
      return {
        anilistId: parseInt(cached.id, 10),
        malid,
        title: cached.title || title,
        cached,
      };
    }

    const data = await anilistGraphQL(
      `query ($idMal: Int, $type: MediaType) {
        Media(idMal: $idMal, type: $type) {
          id
          idMal
          episodes
          chapters
          title { english romaji native }
          coverImage { large medium }
          mediaListEntry { id status progress }
        }
      }`,
      { idMal: malid, type: normType },
    ).catch(() => null);

    if (data?.Media?.id) {
      return {
        anilistId: data.Media.id,
        malid: data.Media.idMal || malid,
        title: data.Media.title?.english || data.Media.title?.romaji || title,
        media: data.Media,
      };
    }
  }

  if (title) {
    const data = await anilistGraphQL(
      `query ($search: String, $type: MediaType) {
        Media(search: $search, type: $type) {
          id
          idMal
          episodes
          chapters
          title { english romaji native }
          coverImage { large medium }
          mediaListEntry { id status progress }
        }
      }`,
      { search: title, type: normType },
    ).catch(() => null);

    if (data?.Media?.id) {
      return {
        anilistId: data.Media.id,
        malid: data.Media.idMal || malid,
        title: data.Media.title?.english || data.Media.title?.romaji || title,
        media: data.Media,
      };
    }
  }

  return null;
}

async function AniListUpdateEntry(mediaType, anilistId, status, progress) {
  const token = await getAniListToken();
  if (!token) throw new Error("Not logged into AniList");

  const normType =
    String(mediaType).toLowerCase() === "manga" ? "MANGA" : "ANIME";
  const mappedStatus =
    STATUS_TO_ANILIST[String(status || "current").toLowerCase()] || "CURRENT";
  const progNum = Math.max(0, Math.floor(Number(progress) || 0));

  const data = await anilistGraphQL(
    `mutation ($mediaId: Int, $status: MediaListStatus, $progress: Int) {
      SaveMediaListEntry(mediaId: $mediaId, status: $status, progress: $progress) {
        id
        status
        progress
        media {
          id
          idMal
          episodes
          chapters
          title { english romaji native }
          coverImage { large medium }
        }
      }
    }`,
    {
      mediaId: parseInt(anilistId, 10),
      status: mappedStatus,
      progress: progNum,
    },
    token,
  );

  const saved = data?.SaveMediaListEntry;
  const m = saved?.media;
  if (m?.id) {
    const table = normType === "MANGA" ? "AniListManga" : "AniListAnime";
    const progressCol = normType === "MANGA" ? "read" : "watched";
    const totalCol = normType === "MANGA" ? "totalChapters" : "totalEpisodes";
    const total =
      normType === "MANGA" ? m.chapters || null : m.episodes || null;
    const title =
      m.title?.english ||
      m.title?.romaji ||
      m.title?.native ||
      `AniList ${m.id}`;

    await run(
      `INSERT INTO ${table} (id, malid, title, image, ${totalCol}, ${progressCol}, status, score, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, CURRENT_TIMESTAMP)
       ON CONFLICT(id) DO UPDATE SET
         malid = excluded.malid,
         title = excluded.title,
         image = excluded.image,
         ${totalCol} = excluded.${totalCol},
         ${progressCol} = excluded.${progressCol},
         status = excluded.status,
         updated_at = CURRENT_TIMESTAMP`,
      [
        String(m.id),
        m.idMal || null,
        title,
        m.coverImage?.large || m.coverImage?.medium || null,
        total,
        saved.progress || progNum,
        ANILIST_TO_STATUS[saved.status] || "current",
      ],
    );
  }

  return saved;
}

async function AniListRemoveEntry(mediaType, anilistId) {
  const token = await getAniListToken();
  if (!token) throw new Error("Not logged into AniList");
  const normType =
    String(mediaType).toLowerCase() === "manga" ? "MANGA" : "ANIME";
  const table = normType === "MANGA" ? "AniListManga" : "AniListAnime";

  const lookup = await anilistGraphQL(
    `query ($id: Int) { Media(id: $id) { mediaListEntry { id } } }`,
    { id: parseInt(anilistId, 10) },
    token,
  );
  const entryId = lookup?.Media?.mediaListEntry?.id;
  if (entryId) {
    await anilistGraphQL(
      `mutation ($id: Int) { DeleteMediaListEntry(id: $id) { deleted } }`,
      { id: entryId },
      token,
    );
  }
  await run(`DELETE FROM ${table} WHERE id = ?`, [String(anilistId)]);
  return { deleted: true };
}

async function autoTrackAniList(type, mediaId, number) {
  try {
    if (!global.AniListLoggedIn) return false;
    if (type !== "Anime" && type !== "Manga") return false;

    const resolved = await resolveAniListMedia(type, mediaId);
    if (!resolved?.anilistId) return false;

    if (!resolved.cached && !resolved.media?.mediaListEntry) {
      logger.info(
        `[AniList Auto-Tracking] Skipping ${type} ${mediaId} (AniList ID: ${resolved.anilistId}) because it is not in your AniList`,
      );
      return false;
    }

    const isManga = type === "Manga";
    const currentProg = resolved.cached
      ? parseInt(
          isManga ? resolved.cached.read : resolved.cached.watched,
          10,
        ) || 0
      : resolved.media?.mediaListEntry?.progress || 0;

    if (number <= currentProg) return false;

    const total = resolved.cached
      ? isManga
        ? resolved.cached.totalChapters
        : resolved.cached.totalEpisodes
      : isManga
        ? resolved.media?.chapters
        : resolved.media?.episodes;

    let nextStatus =
      resolved.cached?.status ||
      ANILIST_TO_STATUS[resolved.media?.mediaListEntry?.status] ||
      "current";
    if (total && number >= total) {
      nextStatus = "completed";
    }

    await AniListUpdateEntry(type, resolved.anilistId, nextStatus, number);

    global.sendToRenderer("mal-sync-notification", {
      title: "AniList Auto-Tracking Sync",
      body: `Synced "${resolved.title || type}" ${isManga ? "Chapter" : "Episode"} ${number} (${nextStatus.toUpperCase()}) to AniList.`,
      icon: "/assets/luffy.png",
    });
    return true;
  } catch (err) {
    logger.warn(`[AniList Auto-Tracking] Error: ${err.message}`);
    return false;
  }
}

module.exports = {
  getAniListClientId,
  AniListCreateUrl,
  AniListVerifyToken,
  AniListLoadSession,
  AniListClearSession,
  AniListGetUserList,
  AniListSyncAll,
  AniListUpdateEntry,
  AniListRemoveEntry,
  autoTrackAniList,
};
