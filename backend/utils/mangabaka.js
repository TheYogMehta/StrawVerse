const crypto = require("crypto");
const axios = require("axios");
const { logger } = require("./AppLogger");
const { getKeyValue, setKeyValue, queryOne, run } = require("./db");
const { resolveMalIdFromMapping } = require("./mappingResolver");

const MANGABAKA_AUTH_URL = "https://mangabaka.org/auth/oauth2/authorize";
const MANGABAKA_TOKEN_URL = "https://mangabaka.org/auth/oauth2/token";
const MANGABAKA_USERINFO_URL = "https://mangabaka.org/auth/oauth2/userinfo";
const MANGABAKA_API_BASE = "https://api.mangabaka.org/v1";
const MANGABAKA_DEFAULT_CLIENT_ID = "qfpNnhIadFmOhMhVZfCeBzFdCKWuJtMu";

global.MangaBakaLoggedIn = false;
global.mangabakaUsername = null;

const STATUS_TO_MANGABAKA = {
  reading: "reading",
  watching: "reading",
  current: "reading",
  completed: "completed",
  on_hold: "paused",
  paused: "paused",
  dropped: "dropped",
  plan_to_read: "plan_to_read",
  planning: "plan_to_read",
  rereading: "rereading",
};

const MANGABAKA_TO_STATUS = {
  reading: "reading",
  completed: "completed",
  paused: "on_hold",
  dropped: "dropped",
  plan_to_read: "plan_to_read",
  rereading: "reading",
  considering: "plan_to_read",
};

function base64UrlEncode(buf) {
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

async function getMangaBakaClientId() {
  if (MANGABAKA_DEFAULT_CLIENT_ID) return MANGABAKA_DEFAULT_CLIENT_ID;
  const saved = await getKeyValue("Settings", "mangabakaClientId").catch(
    () => null,
  );
  return saved ? String(saved).trim() : "";
}

function getRedirectUri() {
  return "strawverse://mangabaka/callback";
}

async function getMangaBakaTokenObj() {
  const raw = await getKeyValue("Settings", "mangabakaToken").catch(() => null);
  if (!raw) return null;
  try {
    return typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch (_) {
    return null;
  }
}

async function MangaBakaClearSession() {
  global.MangaBakaLoggedIn = false;
  global.mangabakaUsername = null;
  try {
    await setKeyValue("Settings", "mangabakaToken", null);
    await setKeyValue("Settings", "mangabakaUsername", null);
  } catch (_) {}
}

async function MangaBakaCreateUrl() {
  const clientId = await getMangaBakaClientId();
  if (!clientId) return null;

  const verifier = base64UrlEncode(crypto.randomBytes(48));
  const challenge = base64UrlEncode(
    crypto.createHash("sha256").update(verifier).digest(),
  );
  await setKeyValue("Settings", "mangabakaPkce", verifier);

  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: getRedirectUri(),
    code_challenge: challenge,
    code_challenge_method: "S256",
    scope: "openid profile offline_access library.read library.write",
  });
  return `${MANGABAKA_AUTH_URL}?${params.toString()}`;
}

async function getValidAccessToken() {
  let tokenObj = await getMangaBakaTokenObj();
  if (!tokenObj?.access_token) return null;

  if (
    tokenObj.expires_at &&
    Date.now() > tokenObj.expires_at - 60000 &&
    tokenObj.refresh_token
  ) {
    try {
      const clientId = await getMangaBakaClientId();
      if (clientId) {
        const { data } = await axios.post(
          MANGABAKA_TOKEN_URL,
          new URLSearchParams({
            grant_type: "refresh_token",
            client_id: clientId,
            refresh_token: tokenObj.refresh_token,
          }).toString(),
          {
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            timeout: 15000,
          },
        );
        if (data?.access_token) {
          tokenObj = {
            ...data,
            expires_at: data.expires_in
              ? Date.now() + data.expires_in * 1000
              : null,
          };
          await setKeyValue(
            "Settings",
            "mangabakaToken",
            JSON.stringify(tokenObj),
          );
        }
      }
    } catch (e) {
      logger.warn(`[MangaBaka] Token refresh failed: ${e.message}`);
    }
  }

  return tokenObj.access_token;
}

async function MangaBakaVerifyToken(code) {
  const clientId = await getMangaBakaClientId();
  const verifier = await getKeyValue("Settings", "mangabakaPkce").catch(
    () => null,
  );
  if (!clientId) throw new Error("MangaBaka Client ID is not configured");
  if (!verifier) throw new Error("Missing MangaBaka PKCE verifier");

  const { data } = await axios.post(
    MANGABAKA_TOKEN_URL,
    new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      code: String(code || "").trim(),
      redirect_uri: getRedirectUri(),
      code_verifier: verifier,
    }).toString(),
    {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      timeout: 15000,
    },
  );

  if (!data?.access_token) {
    throw new Error("Failed to obtain MangaBaka access token");
  }

  const tokenObj = {
    ...data,
    expires_at: data.expires_in ? Date.now() + data.expires_in * 1000 : null,
  };
  await setKeyValue("Settings", "mangabakaToken", JSON.stringify(tokenObj));

  let username = null;
  try {
    const uRes = await axios.get(MANGABAKA_USERINFO_URL, {
      headers: { Authorization: `Bearer ${data.access_token}` },
      timeout: 10000,
    });
    username =
      uRes.data?.preferred_username ||
      uRes.data?.name ||
      uRes.data?.sub ||
      null;
  } catch (_) {}

  if (username) {
    await setKeyValue("Settings", "mangabakaUsername", username);
  }

  global.MangaBakaLoggedIn = true;
  global.mangabakaUsername = username;

  MangaBakaGetUserList().catch((e) =>
    logger.warn(`[MangaBaka] Background library sync failed: ${e.message}`),
  );

  return { username };
}

async function MangaBakaLoadSession() {
  try {
    const token = await getValidAccessToken();
    if (!token) {
      global.MangaBakaLoggedIn = false;
      global.mangabakaUsername = null;
      return false;
    }
    const username = await getKeyValue("Settings", "mangabakaUsername").catch(
      () => null,
    );
    global.MangaBakaLoggedIn = true;
    global.mangabakaUsername = username || null;

    MangaBakaGetUserList().catch(async (err) => {
      if (err.response?.status === 401) {
        await MangaBakaClearSession();
      }
    });
    return true;
  } catch (e) {
    logger.warn(`[MangaBaka] Failed loading session: ${e.message}`);
    return false;
  }
}

async function MangaBakaGetUserList() {
  const token = await getValidAccessToken();
  if (!token) return [];

  const allEntries = [];
  let page = 1;
  let hasNext = true;

  while (hasNext && page <= 50) {
    const res = await axios.get(`${MANGABAKA_API_BASE}/my/library`, {
      params: { page, limit: 100 },
      headers: { Authorization: `Bearer ${token}` },
      timeout: 15000,
    });
    const rows = Array.isArray(res.data?.data) ? res.data.data : [];
    allEntries.push(...rows);
    hasNext = Boolean(res.data?.pagination?.next) && rows.length > 0;
    page++;
  }

  for (const entry of allEntries) {
    const series = entry.series || entry;
    const seriesId = entry.series_id || series?.id;
    if (!seriesId) continue;

    const malId = series?.source?.my_anime_list?.id || null;
    const title =
      series?.title || series?.romanized_title || `MangaBaka ${seriesId}`;
    const totalChapters = parseInt(series?.total_chapters, 10) || null;
    const read =
      parseInt(entry.progress_chapter ?? entry.read_chapter ?? 0, 10) || 0;
    const status = MANGABAKA_TO_STATUS[entry.state] || "reading";
    const score = Number(entry.rating) || 0;
    const image = series?.cover?.raw?.url || null;

    await run(
      `INSERT INTO MangaBakaList (id, malid, title, image, totalChapters, read, status, score, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(id) DO UPDATE SET
         malid = COALESCE(excluded.malid, MangaBakaList.malid),
         title = excluded.title,
         image = COALESCE(excluded.image, MangaBakaList.image),
         totalChapters = COALESCE(excluded.totalChapters, MangaBakaList.totalChapters),
         read = excluded.read,
         status = excluded.status,
         score = excluded.score,
         updated_at = CURRENT_TIMESTAMP`,
      [
        String(seriesId),
        malId,
        title,
        image,
        totalChapters,
        read,
        status,
        score,
      ],
    );
  }

  return allEntries;
}

async function resolveMangaBakaSeries(mediaId, explicitMalId = null) {
  let malid = explicitMalId ? parseInt(explicitMalId, 10) : null;
  let title = null;

  if (mediaId) {
    const localRec = await queryOne(
      `SELECT MalID, MangaBakaID, title FROM Manga WHERE id = ? OR folder_name = ?`,
      [mediaId, mediaId],
    ).catch(() => null);
    if (localRec?.MangaBakaID) {
      const explicitMbId = parseInt(localRec.MangaBakaID, 10);
      if (explicitMbId) {
        const cached = await queryOne(
          `SELECT * FROM MangaBakaList WHERE id = ? LIMIT 1`,
          [String(explicitMbId)],
        ).catch(() => null);
        return {
          seriesId: explicitMbId,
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
        mediaType: "Manga",
      }).catch(() => null);
    }
  }

  if (malid && global.mappingDb) {
    try {
      const mapped = global.mappingDb
        .prepare(
          `SELECT mangabaka_id, title FROM mangabaka_map WHERE malid = ? LIMIT 1`,
        )
        .get(malid);
      if (mapped?.mangabaka_id) {
        const cached = await queryOne(
          `SELECT * FROM MangaBakaList WHERE id = ? LIMIT 1`,
          [String(mapped.mangabaka_id)],
        ).catch(() => null);
        return {
          seriesId: mapped.mangabaka_id,
          malid,
          title: cached?.title || mapped.title || title,
          cached,
        };
      }
    } catch (_) {}
  }

  if (malid) {
    const cached = await queryOne(
      `SELECT * FROM MangaBakaList WHERE malid = ? LIMIT 1`,
      [malid],
    ).catch(() => null);
    if (cached?.id) {
      return {
        seriesId: parseInt(cached.id, 10),
        malid,
        title: cached.title || title,
        cached,
      };
    }

    try {
      const res = await axios.get(
        `${MANGABAKA_API_BASE}/source/my-anime-list/${malid}`,
        { timeout: 10000 },
      );
      const series = res.data?.data?.series?.[0];
      if (series?.id) {
        return {
          seriesId: series.id,
          malid,
          title: series.title || title,
          series,
        };
      }
    } catch (_) {}
  }

  if (title) {
    try {
      const res = await axios.get(`${MANGABAKA_API_BASE}/series/search`, {
        params: { q: title, limit: 5 },
        timeout: 10000,
      });
      const series = res.data?.data?.[0];
      if (series?.id) {
        return {
          seriesId: series.id,
          malid: series?.source?.my_anime_list?.id || malid,
          title: series.title || title,
          series,
        };
      }
    } catch (_) {}
  }

  return null;
}

async function MangaBakaUpdateEntry(seriesId, status, progressChapter) {
  const token = await getValidAccessToken();
  if (!token) throw new Error("Not logged into MangaBaka");

  const state =
    STATUS_TO_MANGABAKA[String(status || "reading").toLowerCase()] || "reading";
  const progress = Math.max(0, Math.floor(Number(progressChapter) || 0));

  const body = {
    state,
    progress_chapter: progress,
  };

  let res;
  try {
    res = await axios.patch(
      `${MANGABAKA_API_BASE}/my/library/${encodeURIComponent(seriesId)}`,
      body,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        timeout: 15000,
      },
    );
  } catch (err) {
    if (err.response?.status === 404) {
      res = await axios.post(
        `${MANGABAKA_API_BASE}/my/library/${encodeURIComponent(seriesId)}`,
        body,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          timeout: 15000,
        },
      );
    } else {
      throw err;
    }
  }

  await run(
    `INSERT INTO MangaBakaList (id, read, status, updated_at)
     VALUES (?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(id) DO UPDATE SET
       read = excluded.read,
       status = excluded.status,
       updated_at = CURRENT_TIMESTAMP`,
    [String(seriesId), progress, MANGABAKA_TO_STATUS[state] || "reading"],
  );

  return (
    res.data?.data || { series_id: seriesId, state, progress_chapter: progress }
  );
}

async function MangaBakaRemoveEntry(seriesId) {
  const token = await getValidAccessToken();
  if (!token) throw new Error("Not logged into MangaBaka");

  await axios.delete(
    `${MANGABAKA_API_BASE}/my/library/${encodeURIComponent(seriesId)}`,
    {
      headers: { Authorization: `Bearer ${token}` },
      timeout: 15000,
    },
  );
  await run(`DELETE FROM MangaBakaList WHERE id = ?`, [String(seriesId)]);
  return { deleted: true };
}

async function autoTrackMangaBaka(type, mediaId, number) {
  try {
    if (!global.MangaBakaLoggedIn) return false;
    if (type !== "Manga") return false;

    const resolved = await resolveMangaBakaSeries(mediaId);
    if (!resolved?.seriesId) return false;

    if (!resolved.cached) {
      logger.info(
        `[MangaBaka Auto-Tracking] Skipping Manga ${mediaId} (Series ID: ${resolved.seriesId}) because it is not in your MangaBaka list`,
      );
      return false;
    }

    const currentRead = parseInt(resolved.cached.read || 0, 10);
    if (number <= currentRead) return false;

    const total =
      resolved.cached?.totalChapters ||
      parseInt(resolved.series?.total_chapters, 10) ||
      null;
    let nextStatus = resolved.cached?.status || "reading";
    if (total && number >= total) {
      nextStatus = "completed";
    }

    await MangaBakaUpdateEntry(resolved.seriesId, nextStatus, number);

    global.sendToRenderer("mal-sync-notification", {
      title: "MangaBaka Auto-Tracking Sync",
      body: `Synced "${resolved.title || "Manga"}" Chapter ${number} (${nextStatus.toUpperCase()}) to MangaBaka.`,
      icon: "/assets/luffy.png",
    });
    return true;
  } catch (err) {
    logger.warn(`[MangaBaka Auto-Tracking] Error: ${err.message}`);
    return false;
  }
}

module.exports = {
  getMangaBakaClientId,
  MangaBakaCreateUrl,
  MangaBakaVerifyToken,
  MangaBakaLoadSession,
  MangaBakaClearSession,
  MangaBakaGetUserList,
  MangaBakaUpdateEntry,
  MangaBakaRemoveEntry,
  autoTrackMangaBaka,
};
