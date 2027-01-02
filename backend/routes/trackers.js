const express = require("express");
const axios = require("axios");
const { logger } = require("../utils/AppLogger");
const {
  getKeyValue,
  setKeyValue,
  queryOne,
  queryAll,
  run,
} = require("../utils/db");
const { searchLocalMetadata } = require("../utils/mappingResolver");

function getDeduplicatedProviders(pMap) {
  const byShort = new Map();
  for (const key of Object.keys(pMap || {})) {
    const shortName = key
      .split("/")
      .pop()
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, "");
    if (!shortName) continue;
    const existing = byShort.get(shortName);
    // Prefer canonical @author/provider over bare alias
    if (!existing || (key.startsWith("@") && !existing.startsWith("@"))) {
      byShort.set(shortName, key);
    }
  }
  return Array.from(byShort.values());
}
const {
  getProviderOrThrow,
  animesearch,
  MangaSearch,
  movieSearch,
} = require("../utils/AnimeManga");
const {
  getAniListClientId,
  AniListCreateUrl,
  AniListVerifyToken,
  AniListClearSession,
  AniListSyncAll,
  AniListUpdateEntry,
  AniListRemoveEntry,
} = require("../utils/anilist");
const {
  getMangaBakaClientId,
  MangaBakaCreateUrl,
  MangaBakaVerifyToken,
  MangaBakaClearSession,
  MangaBakaGetUserList,
  MangaBakaUpdateEntry,
  MangaBakaRemoveEntry,
} = require("../utils/mangabaka");

const router = express.Router();

// ==================== AniList Routes ====================

router.get("/api/anilist/status", async (req, res) => {
  try {
    const clientId = await getAniListClientId();
    const authUrl = clientId ? await AniListCreateUrl() : null;
    res.json({
      loggedIn: Boolean(global.AniListLoggedIn),
      username: global.anilistUsername || null,
      clientConfigured: Boolean(clientId),
      authUrl,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/api/anilist/client-id", async (req, res) => {
  try {
    const clientId = String(req.body?.clientId || "").trim();
    await setKeyValue("Settings", "anilistClientId", clientId || null);
    const authUrl = clientId ? await AniListCreateUrl() : null;
    res.json({ ok: true, clientConfigured: Boolean(clientId), authUrl });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/anilist/callback", async (req, res) => {
  const queryToken = req.query.access_token || req.query.token;
  if (queryToken) {
    try {
      const info = await AniListVerifyToken(queryToken);
      global.sendToRenderer("anilist", {
        LoggedIn: true,
        username: info.username,
      });
      return res.send(
        "<p>AniList authentication successful! You can close this window.</p>",
      );
    } catch (err) {
      logger.error(`[AniList] Callback error: ${err.message}`);
      return res.status(500).send("AniList authentication failed.");
    }
  }

  // Implicit OAuth returns access_token in URL fragment (#access_token=...)
  res.send(`<!doctype html>
<html>
<head><meta charset="utf-8"><title>AniList Auth</title></head>
<body style="font-family:sans-serif;background:#111;color:#eee;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
  <div id="msg">Completing AniList authentication...</div>
  <script>
    (async function() {
      try {
        const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
        const token = hash.get('access_token');
        if (!token) {
          document.getElementById('msg').textContent = 'Missing AniList access token.';
          return;
        }
        const res = await fetch('/api/anilist/token-callback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ access_token: token })
        });
        if (!res.ok) throw new Error('Failed to verify token');
        document.getElementById('msg').textContent = 'AniList authentication successful! You can close this window.';
      } catch (e) {
        document.getElementById('msg').textContent = 'AniList authentication failed: ' + e.message;
      }
    })();
  </script>
</body>
</html>`);
});

router.post("/api/anilist/token-callback", async (req, res) => {
  try {
    const token = req.body?.access_token || req.body?.token;
    const info = await AniListVerifyToken(token);
    global.sendToRenderer("anilist", {
      LoggedIn: true,
      username: info.username,
    });
    res.json({ ok: true, ...info });
  } catch (err) {
    logger.error(`[AniList] Token callback error: ${err.message}`);
    res.status(400).json({ error: err.message });
  }
});

router.get("/anilist/logout", async (req, res) => {
  try {
    await AniListClearSession();
    global.sendToRenderer("anilist", { LoggedIn: false, username: null });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/api/anilist/sync", async (req, res) => {
  try {
    if (!global.AniListLoggedIn) {
      return res.status(401).json({ error: "Not logged into AniList" });
    }
    const counts = await AniListSyncAll();
    res.json({ ok: true, ...counts });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/api/anilist/update", async (req, res) => {
  try {
    const { anilistId, status, progress, type } = req.body || {};
    if (!anilistId) {
      return res.status(400).json({ error: "anilistId is required" });
    }
    const data = await AniListUpdateEntry(
      type || "Anime",
      anilistId,
      status || "current",
      progress || 0,
    );
    const { clearWatchPromptDecline } = require("../utils/watchPrompt");
    clearWatchPromptDecline({
      type: type || "Anime",
      anilistId,
    }).catch(() => {});
    res.json({ ok: true, data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/api/anilist/remove", async (req, res) => {
  try {
    const { anilistId, type } = req.body || {};
    if (!anilistId) {
      return res.status(400).json({ error: "anilistId is required" });
    }
    const data = await AniListRemoveEntry(type || "Anime", anilistId);
    res.json({ ok: true, data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== MangaBaka Routes ====================

router.get("/api/mangabaka/status", async (req, res) => {
  try {
    const clientId = await getMangaBakaClientId();
    const authUrl = clientId ? await MangaBakaCreateUrl() : null;
    res.json({
      loggedIn: Boolean(global.MangaBakaLoggedIn),
      username: global.mangabakaUsername || null,
      clientConfigured: Boolean(clientId),
      authUrl,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/api/mangabaka/client-id", async (req, res) => {
  try {
    const clientId = String(req.body?.clientId || "").trim();
    await setKeyValue("Settings", "mangabakaClientId", clientId || null);
    const authUrl = clientId ? await MangaBakaCreateUrl() : null;
    res.json({ ok: true, clientConfigured: Boolean(clientId), authUrl });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/mangabaka/callback", async (req, res) => {
  try {
    if (req.query.error) {
      const msg = req.query.error_description || req.query.error;
      return res.status(400).send(`MangaBaka authentication error: ${msg}`);
    }
    const code = req.query.code;
    if (!code) {
      return res.status(400).send("Missing MangaBaka authorization code.");
    }
    const info = await MangaBakaVerifyToken(code);
    global.sendToRenderer("mangabaka", {
      LoggedIn: true,
      username: info.username,
    });
    return res.send(
      "<p>MangaBaka authentication successful! You can close this window.</p>",
    );
  } catch (err) {
    logger.error(`[MangaBaka] Callback error: ${err.message}`);
    return res.status(500).send("MangaBaka authentication failed.");
  }
});

router.get("/mangabaka/logout", async (req, res) => {
  try {
    await MangaBakaClearSession();
    global.sendToRenderer("mangabaka", { LoggedIn: false, username: null });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/api/mangabaka/sync", async (req, res) => {
  try {
    if (!global.MangaBakaLoggedIn) {
      return res.status(401).json({ error: "Not logged into MangaBaka" });
    }
    const entries = await MangaBakaGetUserList();
    res.json({ ok: true, count: entries.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/api/mangabaka/update", async (req, res) => {
  try {
    const { seriesId, status, progress } = req.body || {};
    if (!seriesId) {
      return res.status(400).json({ error: "seriesId is required" });
    }
    const data = await MangaBakaUpdateEntry(
      seriesId,
      status || "reading",
      progress || 0,
    );
    const { clearWatchPromptDecline } = require("../utils/watchPrompt");
    clearWatchPromptDecline({
      type: "Manga",
      mangabakaId: seriesId,
    }).catch(() => {});
    res.json({ ok: true, data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/api/mangabaka/remove", async (req, res) => {
  try {
    const { seriesId } = req.body || {};
    if (!seriesId) {
      return res.status(400).json({ error: "seriesId is required" });
    }
    const data = await MangaBakaRemoveEntry(seriesId);
    res.json({ ok: true, data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== Tracker Search & Linking ====================

router.get("/api/anilist/search", async (req, res) => {
  try {
    const query = String(req.query?.query || "").trim();
    const mediaType =
      String(req.query?.type || "Anime").toLowerCase() === "manga"
        ? "MANGA"
        : "ANIME";
    if (!query) return res.json([]);

    const localResults = await searchLocalMetadata({
      query,
      mediaType: mediaType === "MANGA" ? "manga" : "anime",
      tracker: "anilist",
      limit: 15,
    });
    res.json(
      localResults.map((m) => ({
        id: m.id,
        malid: m.malid,
        title: m.title || `AniList ${m.id}`,
        image: m.image,
        total:
          mediaType === "MANGA"
            ? m.totalChapters || null
            : m.totalEpisodes || null,
        status: m.status,
        format: m.format,
        year: m.year,
      })),
    );
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/api/mangabaka/search", async (req, res) => {
  try {
    const query = String(req.query?.query || "").trim();
    if (!query) return res.json([]);

    const localResults = await searchLocalMetadata({
      query,
      mediaType: "manga",
      tracker: "mangabaka",
      limit: 15,
    });
    const mapped = localResults.map((m) => ({
      id: m.id,
      malid: m.malid,
      anilistId: m.anilistId,
      title: m.title || `MangaBaka ${m.id}`,
      image: m.image,
      total: m.totalChapters || null,
      status: m.status,
      year: m.year,
    }));

    if (mapped.length < 5) {
      try {
        const apiRes = await axios.get(
          "https://api.mangabaka.org/v1/series/search",
          {
            params: { q: query, limit: 15 },
            timeout: 6000,
          },
        );
        const seen = new Set(mapped.map((m) => String(m.id)));
        for (const s of apiRes.data?.data || []) {
          if (!s?.id || seen.has(String(s.id))) continue;
          seen.add(String(s.id));
          const startDate = s.published?.start_date || "";
          const year = /^\d{4}/.test(startDate)
            ? parseInt(startDate.slice(0, 4), 10)
            : null;
          mapped.push({
            id: s.id,
            malid: s.source?.my_anime_list?.id || null,
            anilistId: s.source?.anilist?.id || null,
            title: s.title || s.romanized_title || `MangaBaka ${s.id}`,
            image:
              s.cover?.x250?.x1 ||
              s.cover?.x150?.x1 ||
              s.cover?.raw?.url ||
              null,
            total: s.total_chapters ? parseInt(s.total_chapters, 10) : null,
            status: s.status || null,
            year,
          });
          if (mapped.length >= 15) break;
        }
      } catch (_) {}
    }

    res.json(mapped);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/api/tracker/link", async (req, res) => {
  try {
    const { type = "Anime", id, tracker, trackerId, title } = req.body || {};
    const table =
      type === "Manga" ? "Manga" : type === "Anime" ? "Anime" : null;
    if (!table || !id) {
      return res.status(400).json({ error: "Valid type and id are required" });
    }
    const normTracker = String(tracker || "").toLowerCase();
    const col =
      normTracker === "anilist"
        ? "AnilistID"
        : normTracker === "mangabaka"
          ? "MangaBakaID"
          : normTracker === "mal"
            ? "MalID"
            : null;
    if (!col) return res.status(400).json({ error: "Invalid tracker" });
    if (normTracker === "mangabaka" && table !== "Manga") {
      return res.status(400).json({ error: "MangaBaka only supports Manga" });
    }

    const val = trackerId ? String(trackerId).trim() : null;
    const existing = await queryOne(`SELECT id FROM ${table} WHERE id = ?`, [
      id,
    ]);
    if (existing) {
      await run(`UPDATE ${table} SET ${col} = ? WHERE id = ?`, [val, id]);
    } else {
      await run(
        `INSERT INTO ${table} (id, title, ${col}, last_updated) VALUES (?, ?, ?, CURRENT_TIMESTAMP)`,
        [id, title || id, val],
      );
    }

    // Cross-resolve complementary tracker IDs from mappingDb (anime/manga tables) if available
    if (val && global.mappingDb) {
      try {
        const metaTbl = table === "Manga" ? "manga" : "anime";
        const valNum = parseInt(val, 10);
        if (normTracker === "anilist" && !isNaN(valNum)) {
          const row = global.mappingDb
            .prepare(
              table === "Manga"
                ? "SELECT malid, mangabaka_id FROM manga WHERE anilist_id = ? LIMIT 1"
                : "SELECT malid FROM anime WHERE anilist_id = ? LIMIT 1",
            )
            .get(valNum);
          if (row?.malid) {
            await run(
              `UPDATE ${table} SET MalID = COALESCE(MalID, ?) WHERE id = ?`,
              [String(row.malid), id],
            );
          }
          if (table === "Manga" && row?.mangabaka_id) {
            await run(
              `UPDATE Manga SET MangaBakaID = COALESCE(MangaBakaID, ?) WHERE id = ?`,
              [String(row.mangabaka_id), id],
            );
          }
        } else if (
          normTracker === "mangabaka" &&
          table === "Manga" &&
          !isNaN(valNum)
        ) {
          const mbRow = global.mappingDb
            .prepare(
              "SELECT malid, anilist_id FROM manga WHERE mangabaka_id = ? LIMIT 1",
            )
            .get(valNum);
          if (mbRow?.malid) {
            await run(
              `UPDATE Manga SET MalID = COALESCE(MalID, ?) WHERE id = ?`,
              [String(mbRow.malid), id],
            );
          }
          if (mbRow?.anilist_id) {
            await run(
              `UPDATE Manga SET AnilistID = COALESCE(AnilistID, ?) WHERE id = ?`,
              [String(mbRow.anilist_id), id],
            );
          }
        }
      } catch (_) {}
    }

    const updated = await queryOne(
      `SELECT MalID, AnilistID, MangaBakaID, provider, title, image_url FROM ${table} WHERE id = ?`,
      [id],
    );

    if (val && (normTracker === "anilist" || normTracker === "mangabaka")) {
      const cleanProv = String(req.body?.provider || updated?.provider || "")
        .toLowerCase()
        .split("/")
        .pop();
      let resolvedMal = updated?.MalID
        ? parseInt(updated.MalID, 10)
        : req.body?.malid
          ? parseInt(req.body.malid, 10)
          : null;
      if (!resolvedMal && cleanProv && global.mappingDb) {
        try {
          const {
            resolveMalIdFromMapping,
          } = require("../utils/mappingResolver");
          resolvedMal = await resolveMalIdFromMapping({
            id,
            provider: cleanProv,
            mediaType: table,
          });
        } catch (_) {}
      }
      if (cleanProv && global.mappingDb) {
        try {
          global.mappingDb
            .prepare(
              "DELETE FROM unmapped_items WHERE (provider = ? OR provider = ? OR provider LIKE ?) AND (id = ? OR id = ?)",
            )
            .run(
              cleanProv,
              req.body?.provider || cleanProv,
              `%/${cleanProv}`,
              id,
              String(id),
            );

          // Persist provider -> tracker/malid mapping locally so UI reflects it immediately
          const alNum = updated?.AnilistID
            ? parseInt(updated.AnilistID, 10)
            : normTracker === "anilist"
              ? parseInt(val, 10)
              : null;
          const mbNum = updated?.MangaBakaID
            ? parseInt(updated.MangaBakaID, 10)
            : normTracker === "mangabaka"
              ? parseInt(val, 10)
              : null;
          const resolvedUid = resolvedMal
            ? `mal:${resolvedMal}`
            : alNum
              ? `al:${alNum}`
              : mbNum
                ? `mb:${mbNum}`
                : null;
          if (cleanProv === "pahe") {
            const isUuid =
              /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
                String(id),
              );
            if (isUuid) {
              global.mappingDb
                .prepare(
                  "INSERT OR REPLACE INTO pahe (id, uuid, uid, malid, anilist_id) VALUES (?, ?, ?, ?, ?)",
                )
                .run(
                  String(id),
                  String(id),
                  resolvedUid,
                  resolvedMal || null,
                  alNum || null,
                );
            } else {
              global.mappingDb
                .prepare(
                  "INSERT OR REPLACE INTO pahe (id, uid, malid, anilist_id) VALUES (?, ?, ?, ?)",
                )
                .run(
                  String(id),
                  resolvedUid,
                  resolvedMal || null,
                  alNum || null,
                );
            }
          } else if (
            cleanProv !== "local" &&
            cleanProv !== "local source" &&
            /^[a-z0-9_]+$/i.test(cleanProv)
          ) {
            const pCols = new Set(
              (
                global.mappingDb
                  .prepare(`PRAGMA table_info("${cleanProv}")`)
                  .all() || []
              ).map((c) => c.name),
            );
            if (pCols.size > 0) {
              const insCols = ["id", "malid"];
              const insVals = [String(id), resolvedMal || null];
              if (pCols.has("uid")) {
                insCols.push("uid");
                insVals.push(resolvedUid);
              }
              if (pCols.has("anilist_id")) {
                insCols.push("anilist_id");
                insVals.push(alNum || null);
              }
              if (pCols.has("mangabaka_id")) {
                insCols.push("mangabaka_id");
                insVals.push(mbNum || null);
              }
              global.mappingDb
                .prepare(
                  `INSERT OR REPLACE INTO "${cleanProv}" (${insCols.join(", ")}) VALUES (${insCols.map(() => "?").join(", ")})`,
                )
                .run(...insVals);
            }
          }
        } catch (_) {}
      }

      // Report provider mapping to server when we have both provider + MAL ID
      const { isTrustedProvider } = require("../utils/mappingUpdater");
      const { sendWsRpc } = require("../utils/wsClient");
      if (
        resolvedMal &&
        cleanProv &&
        cleanProv !== "local" &&
        cleanProv !== "local source" &&
        (await isTrustedProvider(cleanProv))
      ) {
        sendWsRpc("create_mapping", {
          malid: resolvedMal,
          provider: cleanProv,
          id,
          mediaType: table,
          title: title || updated?.title || null,
          image: req.body?.image || updated?.image_url || null,
          type: table,
        })
          .then((r) => {
            if (r?.ok) {
              logger.info(
                `[Mapper] Reported ${cleanProv} mapping for MAL ID ${resolvedMal} via ${normTracker} link (server: ${r?.data?.status || "ok"})`,
              );
            }
          })
          .catch((err) =>
            logger.warn(
              `[Mapper] Failed to report ${cleanProv} mapping via ${normTracker} link: ${err.message}`,
            ),
          );
      }

      sendWsRpc(
        "tracker_report",
        {
          tracker: normTracker,
          trackerId: val,
          mediaType: table,
          malid: resolvedMal,
          anilistId: updated?.AnilistID
            ? parseInt(updated.AnilistID, 10)
            : null,
          mangabakaId: updated?.MangaBakaID
            ? parseInt(updated.MangaBakaID, 10)
            : null,
          provider: cleanProv || null,
          id,
          title: title || updated?.title || null,
          image: req.body?.image || updated?.image_url || null,
        },
        { timeout: 8000 },
      )
        .then((r) =>
          logger.info(
            `[TrackerReport] Reported ${normTracker} ${val} (malid: ${resolvedMal || "none"}, server: ${r?.data?.status || "ok"})`,
          ),
        )
        .catch((err) =>
          logger.warn(
            `[TrackerReport] Failed sending ${normTracker} report: ${err.message}`,
          ),
        );
    }

    res.json({
      ok: true,
      malid: updated?.MalID || null,
      anilistId: updated?.AnilistID || null,
      mangabakaId: updated?.MangaBakaID || null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/api/trackers/cross-sync", async (req, res) => {
  try {
    const { crossSyncTrackers } = require("../utils/trackerSync");
    const result = await crossSyncTrackers({ refreshRemote: true });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== Relations, Watch Order & Adaptations ====================

router.get("/api/relations/:type/:id", async (req, res) => {
  try {
    const type = req.params.type === "Manga" ? "Manga" : "Anime";
    const id = decodeURIComponent(req.params.id || "");
    let malid = req.query?.malid ? parseInt(req.query.malid, 10) : null;

    if (!malid && id) {
      const row = await queryOne(
        `SELECT MalID FROM ${type} WHERE id = ? LIMIT 1`,
        [id],
      ).catch(() => null);
      if (row?.MalID) malid = parseInt(row.MalID, 10);
    }

    if (!malid && id && global.mappingDb) {
      try {
        const candidates = getDeduplicatedProviders(
          type === "Manga" ? global.Manga_providers : global.Anime_providers,
        );
        const existingTables = new Set(
          global.mappingDb
            .prepare("SELECT name FROM sqlite_master WHERE type='table'")
            .all()
            .map((t) => t.name),
        );
        for (const prov of candidates) {
          const shortName = prov
            .split("/")
            .pop()
            .toLowerCase()
            .replace(/[^a-z0-9_]/g, "");
          if (!shortName || !existingTables.has(shortName)) continue;
          const mapRow = global.mappingDb
            .prepare(`SELECT malid FROM "${shortName}" WHERE id = ? LIMIT 1`)
            .get(id);
          if (mapRow?.malid) {
            malid = parseInt(mapRow.malid, 10);
            break;
          }
        }
      } catch (_) {}
    }

    let watchOrder = [];
    let adaptations = [];
    let otherRelations = [];
    let resolvedOffline = false;

    if (type === "Anime" && malid && global.mappingDb) {
      try {
        const hasRelTable = global.mappingDb
          .prepare(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='anime_relations'",
          )
          .get();
        if (hasRelTable) {
          const relRows = global.mappingDb
            .prepare(
              `SELECT related_malid, related_anilist_id, is_main, sort_key
               FROM anime_relations
               WHERE malid = ?
               ORDER BY sort_key ASC, related_malid ASC`,
            )
            .all(Number(malid));

          if (relRows && relRows.length > 0) {
            const lookupAnime = (mId, aId) => {
              if (mId) {
                const r = global.mappingDb
                  .prepare(
                    "SELECT malid, anilist_id, title, type, episodes, image_url, year, season FROM anime WHERE malid = ? LIMIT 1",
                  )
                  .get(Number(mId));
                if (r) return r;
              }
              if (aId) {
                const r = global.mappingDb
                  .prepare(
                    "SELECT malid, anilist_id, title, type, episodes, image_url, year, season FROM anime WHERE anilist_id = ? LIMIT 1",
                  )
                  .get(Number(aId));
                if (r) return r;
              }
              return null;
            };

            const seasonOrder = { WINTER: 1, SPRING: 2, SUMMER: 3, FALL: 4 };
            const selfRow = lookupAnime(malid, null);
            const selfSortKey =
              selfRow?.year > 0
                ? Number(selfRow.year) * 10 +
                  (seasonOrder[String(selfRow.season || "").toUpperCase()] || 9)
                : 99999;

            const woList = [];
            const otherList = [];
            const seen = new Set();

            if (selfRow) {
              const selfType = String(selfRow.type || "").toUpperCase();
              if (selfType === "TV" || selfType === "ONA" || selfType === "") {
                woList.push({
                  malid: Number(selfRow.malid) || Number(malid),
                  anilistId: selfRow.anilist_id
                    ? Number(selfRow.anilist_id)
                    : null,
                  mediaType: "Anime",
                  title: selfRow.title || "Unknown",
                  image: selfRow.image_url || null,
                  relationType: null,
                  format: selfRow.type || null,
                  episodes: selfRow.episodes ?? null,
                  chapters: null,
                  _sortKey: selfSortKey,
                });
              }
            }

            for (const r of relRows) {
              const key = r.related_malid
                ? `m:${r.related_malid}`
                : `a:${r.related_anilist_id}`;
              if (seen.has(key)) continue;
              seen.add(key);

              const info = lookupAnime(r.related_malid, r.related_anilist_id);
              const item = {
                malid: r.related_malid
                  ? Number(r.related_malid)
                  : info?.malid || null,
                anilistId: r.related_anilist_id
                  ? Number(r.related_anilist_id)
                  : info?.anilist_id || null,
                mediaType: "Anime",
                title:
                  info?.title ||
                  `MAL #${r.related_malid || r.related_anilist_id}`,
                image: info?.image_url || null,
                relationType: r.is_main ? "SEQUEL" : info?.type || "RELATED",
                format: info?.type || null,
                episodes: info?.episodes ?? null,
                chapters: null,
                _sortKey: Number(r.sort_key) || 99999,
              };

              if (r.is_main) {
                woList.push(item);
              } else {
                otherList.push(item);
              }
            }

            woList.sort((a, b) => a._sortKey - b._sortKey);
            otherList.sort((a, b) => a._sortKey - b._sortKey);

            watchOrder =
              woList.length > 1
                ? woList.map(({ _sortKey, ...rest }) => rest)
                : [];
            otherRelations = otherList.map(({ _sortKey, ...rest }) => rest);
            resolvedOffline = true;
          }
        }
      } catch (_) {}
    }

    if (!resolvedOffline && malid) {
      try {
        const relRes = await axios.get(
          `https://strawverse.theyogmehta.online/api/relations/${type}/${malid}`,
          { timeout: 10000 },
        );
        if (relRes.data?.ok) {
          watchOrder = Array.isArray(relRes.data.watchOrder)
            ? relRes.data.watchOrder
            : [];
          adaptations = Array.isArray(relRes.data.adaptations)
            ? relRes.data.adaptations
            : [];
          otherRelations = Array.isArray(relRes.data.otherRelations)
            ? relRes.data.otherRelations
            : [];
        }
      } catch (_) {}
    }

    // Merge local AdaptationMap override if any
    const targetType = type === "Manga" ? "Anime" : "Manga";
    const localAdapt = await queryOne(
      `SELECT * FROM AdaptationMap WHERE source_type = ? AND source_id = ? AND target_type = ? LIMIT 1`,
      [type, id, targetType],
    ).catch(() => null);
    if (localAdapt) {
      const exists = adaptations.some(
        (a) =>
          localAdapt.target_malid &&
          Number(a.malid) === Number(localAdapt.target_malid),
      );
      if (!exists) {
        adaptations.unshift({
          mediaType: targetType,
          malid: localAdapt.target_malid
            ? Number(localAdapt.target_malid)
            : null,
          anilistId: localAdapt.target_anilist_id
            ? Number(localAdapt.target_anilist_id)
            : null,
          mangabakaId: localAdapt.target_mangabaka_id
            ? Number(localAdapt.target_mangabaka_id)
            : null,
          title: localAdapt.target_title || targetType,
          image: localAdapt.target_image || null,
          relationType: "ADAPTATION",
        });
      }
    }

    // Mark watched/read progress on watchOrder, adaptations, and otherRelations
    {
      const animeProgressByMal = new Map();
      const mangaProgressByMal = new Map();
      const mergeProgress = (map, malKey, status, count) => {
        if (!malKey) return;
        const k = Number(malKey);
        const prev = map.get(k) || { watched: false, count: 0 };
        const num = Number(count) || 0;
        map.set(k, {
          watched: prev.watched || status === "completed" || num > 0,
          count: Math.max(prev.count, num),
        });
      };

      try {
        const malAnime =
          (await queryAll("SELECT id, status, watched FROM MyAnimeList")) || [];
        for (const r of malAnime)
          mergeProgress(animeProgressByMal, r.id, r.status, r.watched);
      } catch (_) {}
      try {
        const alAnime =
          (await queryAll(
            "SELECT malid, status, watched FROM AniListAnime WHERE malid IS NOT NULL",
          )) || [];
        for (const r of alAnime)
          mergeProgress(animeProgressByMal, r.malid, r.status, r.watched);
      } catch (_) {}
      try {
        const malManga =
          (await queryAll("SELECT id, status, read FROM MyMangaList")) || [];
        for (const r of malManga)
          mergeProgress(mangaProgressByMal, r.id, r.status, r.read);
      } catch (_) {}
      try {
        const alManga =
          (await queryAll(
            "SELECT malid, status, read FROM AniListManga WHERE malid IS NOT NULL",
          )) || [];
        for (const r of alManga)
          mergeProgress(mangaProgressByMal, r.malid, r.status, r.read);
      } catch (_) {}
      try {
        const mbManga =
          (await queryAll(
            "SELECT malid, status, read FROM MangaBakaList WHERE malid IS NOT NULL",
          )) || [];
        for (const r of mbManga)
          mergeProgress(mangaProgressByMal, r.malid, r.status, r.read);
      } catch (_) {}

      const attachProgress = (item, itemType) => {
        const map =
          itemType === "Manga" ? mangaProgressByMal : animeProgressByMal;
        const p = item.malid ? map.get(Number(item.malid)) : null;
        return {
          ...item,
          watched: Boolean(p?.watched),
          watchedCount: p?.count || 0,
        };
      };

      watchOrder = watchOrder.map((w) => attachProgress(w, type));
      adaptations = adaptations.map((a) =>
        attachProgress(a, a.mediaType || targetType),
      );
      otherRelations = otherRelations.map((r) =>
        attachProgress(r, r.mediaType || type),
      );
    }

    // Enrich watchOrder, adaptations, and otherRelations with local mapping.db provider IDs
    if (global.mappingDb) {
      const existingTables = new Set();
      try {
        const tblRows = global.mappingDb
          .prepare("SELECT name FROM sqlite_master WHERE type='table'")
          .all();
        for (const t of tblRows) existingTables.add(t.name);
      } catch (_) {}

      const animeInstalled = getDeduplicatedProviders(global.Anime_providers);
      const mangaInstalled = getDeduplicatedProviders(global.Manga_providers);
      const activeAnime = global.config?.Animeprovider || null;
      const activeManga = global.config?.Mangaprovider || null;

      const lookupProviderMaps = (malId, itemMediaType) => {
        if (!malId) return { mappedProvider: null, mappedProviders: [] };
        const isMangaItem = itemMediaType === "Manga";
        const candidates = isMangaItem ? mangaInstalled : animeInstalled;
        const preferred = isMangaItem ? activeManga : activeAnime;
        const preferredShort = preferred
          ? preferred
              .split("/")
              .pop()
              .toLowerCase()
              .replace(/[^a-z0-9_]/g, "")
          : null;
        const found = [];
        for (const prov of candidates) {
          const shortName = prov
            .split("/")
            .pop()
            .toLowerCase()
            .replace(/[^a-z0-9_]/g, "");
          if (!shortName || !existingTables.has(shortName)) continue;
          try {
            const row = global.mappingDb
              .prepare(`SELECT id FROM "${shortName}" WHERE malid = ? LIMIT 1`)
              .get(Number(malId));
            if (row?.id) {
              found.push({ id: String(row.id), provider: prov });
            }
          } catch (_) {}
        }
        const preferredMatch = preferredShort
          ? found.find(
              (f) =>
                f.provider
                  .split("/")
                  .pop()
                  .toLowerCase()
                  .replace(/[^a-z0-9_]/g, "") === preferredShort,
            )
          : null;
        return {
          mappedProvider: preferredMatch || found[0] || null,
          mappedProviders: found,
        };
      };

      watchOrder = watchOrder.map((w) => ({
        ...w,
        ...lookupProviderMaps(w.malid, type),
      }));
      adaptations = adaptations.map((a) => {
        const adaptType = a.mediaType || targetType;
        let anilistId = a.anilistId || null;
        let mangabakaId = a.mangabakaId || null;
        if (a.malid) {
          try {
            if (!anilistId && existingTables.has("anilist_map")) {
              const alRow = global.mappingDb
                .prepare(
                  "SELECT anilist_id FROM anilist_map WHERE media_type = ? AND malid = ? LIMIT 1",
                )
                .get(adaptType, Number(a.malid));
              if (alRow?.anilist_id) anilistId = Number(alRow.anilist_id);
            }
            if (
              !mangabakaId &&
              adaptType === "Manga" &&
              existingTables.has("mangabaka_map")
            ) {
              const mbRow = global.mappingDb
                .prepare(
                  "SELECT mangabaka_id FROM mangabaka_map WHERE malid = ? LIMIT 1",
                )
                .get(Number(a.malid));
              if (mbRow?.mangabaka_id) mangabakaId = Number(mbRow.mangabaka_id);
            }
          } catch (_) {}
        }
        return {
          ...a,
          anilistId,
          mangabakaId,
          ...lookupProviderMaps(a.malid, adaptType),
        };
      });
      otherRelations = otherRelations.map((r) => ({
        ...r,
        ...lookupProviderMaps(r.malid, r.mediaType || type),
      }));
    }

    res.json({ ok: true, watchOrder, adaptations, otherRelations });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Aggregated search across installed providers for Anime, Manga, or Movies
router.get("/api/search-all/:type", async (req, res) => {
  try {
    const type =
      req.params.type === "Manga"
        ? "Manga"
        : req.params.type === "Movies"
          ? "Movies"
          : "Anime";
    const pMap =
      type === "Manga"
        ? global.Manga_providers
        : type === "Movies"
          ? global.Movies_providers
          : global.Anime_providers;
    const allProviders = getDeduplicatedProviders(pMap);

    if (req.query?.listOnly === "1") {
      const prefKey = `search_all_providers_${type}`;
      let saved = null;
      try {
        const raw = await getKeyValue("Settings", prefKey);
        if (Array.isArray(raw)) {
          saved = raw;
        } else if (typeof raw === "string" && raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) saved = parsed;
        }
      } catch (_) {}

      const installedSet = new Set(allProviders);
      let selectedProviders = [];
      if (Array.isArray(saved)) {
        // Auto-clean any deleted extensions from saved preferences
        const cleaned = saved.filter((p) => installedSet.has(p));
        if (cleaned.length !== saved.length) {
          await setKeyValue("Settings", prefKey, cleaned).catch(() => {});
        }
        selectedProviders = cleaned;
      }

      if (selectedProviders.length === 0 && allProviders.length > 0) {
        const activeProv =
          type === "Manga"
            ? global.config?.Mangaprovider
            : type === "Movies"
              ? global.config?.Moviesprovider
              : global.config?.Animeprovider;
        const activeShort = activeProv
          ? activeProv
              .split("/")
              .pop()
              .toLowerCase()
              .replace(/[^a-z0-9_]/g, "")
          : null;
        const matchedActive = activeShort
          ? allProviders.find(
              (p) =>
                p
                  .split("/")
                  .pop()
                  .toLowerCase()
                  .replace(/[^a-z0-9_]/g, "") === activeShort,
            )
          : null;
        selectedProviders = [matchedActive || allProviders[0]];
      }

      return res.json({
        ok: true,
        type,
        providers: allProviders,
        selectedProviders,
      });
    }

    const query = String(req.query?.query || "").trim();
    if (!query || allProviders.length === 0) {
      return res.json({
        ok: true,
        query,
        type,
        providersSearched: [],
        results: [],
      });
    }

    const singleProvider = req.query?.provider
      ? String(req.query.provider)
      : null;
    const providers = singleProvider
      ? allProviders.filter((p) => p === singleProvider)
      : allProviders;

    const perProvider = await Promise.allSettled(
      providers.map(async (prov) => {
        const pObj = await getProviderOrThrow(type, prov);
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error("Search timeout")), 12000),
        );
        const searchPromise =
          type === "Movies"
            ? movieSearch(pObj, query, {})
            : (type === "Manga" ? MangaSearch : animesearch)(
                pObj,
                query,
                1,
                {},
              );
        const data = await Promise.race([searchPromise, timeoutPromise]);
        const list = Array.isArray(data?.results)
          ? data.results
          : Array.isArray(data)
            ? data
            : [];
        return {
          provider: prov,
          items: list.slice(0, 10).map((item) => ({
            id: String(item.id),
            title: item.title || item.name || "Untitled",
            image: item.image || item.image_url || "/images/image-404.png",
            type: item.type || type,
            provider: prov,
            providerLabel: prov.split("/").pop(),
          })),
        };
      }),
    );

    const results = [];
    const errors = [];
    for (let i = 0; i < perProvider.length; i++) {
      const r = perProvider[i];
      if (r.status === "fulfilled" && Array.isArray(r.value?.items)) {
        results.push(...r.value.items);
      } else if (r.status === "rejected") {
        errors.push({
          provider: providers[i],
          error: r.reason?.message || "Search failed",
        });
      }
    }

    res.json({
      ok: true,
      query,
      type,
      providersSearched: providers,
      results,
      errors,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/api/search-all/:type/prefs", async (req, res) => {
  try {
    const type =
      req.params.type === "Manga"
        ? "Manga"
        : req.params.type === "Movies"
          ? "Movies"
          : "Anime";
    const pMap =
      type === "Manga"
        ? global.Manga_providers
        : type === "Movies"
          ? global.Movies_providers
          : global.Anime_providers;
    const installedSet = new Set(getDeduplicatedProviders(pMap));
    const incoming = Array.isArray(req.body?.selectedProviders)
      ? req.body.selectedProviders
      : [];
    const valid = incoming.filter((p) => installedSet.has(p));
    await setKeyValue("Settings", `search_all_providers_${type}`, valid);
    res.json({ ok: true, type, selectedProviders: valid });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/api/adaptation/link", async (req, res) => {
  try {
    const {
      sourceType = "Anime",
      sourceId,
      sourceMalid,
      sourceTitle,
      tracker = "mal",
      trackerId,
      targetTitle,
      targetImage,
      targetMalid: explicitTargetMal,
      targetAnilistId: explicitTargetAl,
      targetMangabakaId: explicitTargetMb,
      unlink,
    } = req.body || {};

    const sType = sourceType === "Manga" ? "Manga" : "Anime";
    const tType = sType === "Manga" ? "Anime" : "Manga";
    if (unlink && sourceId) {
      await run(
        `DELETE FROM AdaptationMap WHERE source_type = ? AND source_id = ? AND target_type = ?`,
        [sType, String(sourceId), tType],
      );
      return res.json({ ok: true, unlinked: true });
    }
    if (!sourceId || !trackerId) {
      return res
        .status(400)
        .json({ error: "sourceId and trackerId are required" });
    }

    let tMal = explicitTargetMal ? String(explicitTargetMal) : null;
    let tAl = explicitTargetAl ? String(explicitTargetAl) : null;
    let tMb = explicitTargetMb ? String(explicitTargetMb) : null;

    if (tracker === "mal") tMal = String(trackerId);
    else if (tracker === "anilist") tAl = String(trackerId);
    else if (tracker === "mangabaka") tMb = String(trackerId);

    if (global.mappingDb) {
      try {
        if (!tMal && tAl) {
          const r = global.mappingDb
            .prepare(
              "SELECT malid FROM anilist_map WHERE media_type = ? AND anilist_id = ? LIMIT 1",
            )
            .get(tType, parseInt(tAl, 10));
          if (r?.malid) tMal = String(r.malid);
        }
        if (!tMal && tMb && tType === "Manga") {
          const r = global.mappingDb
            .prepare(
              "SELECT malid, anilist_id FROM mangabaka_map WHERE mangabaka_id = ? LIMIT 1",
            )
            .get(parseInt(tMb, 10));
          if (r?.malid) tMal = String(r.malid);
          if (!tAl && r?.anilist_id) tAl = String(r.anilist_id);
        }
      } catch (_) {}
    }

    const adaptKey = `${sType}:${String(sourceId)}:${tType}`;
    await run(
      `CREATE TABLE IF NOT EXISTS AdaptationMap (
        id TEXT PRIMARY KEY,
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_malid TEXT,
        target_anilist_id TEXT,
        target_mangabaka_id TEXT,
        target_title TEXT,
        target_image TEXT
      )`,
    );
    await run(
      `INSERT OR REPLACE INTO AdaptationMap
       (id, source_type, source_id, target_type, target_malid, target_anilist_id, target_mangabaka_id, target_title, target_image)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        adaptKey,
        sType,
        String(sourceId),
        tType,
        tMal,
        tAl,
        tMb,
        targetTitle || null,
        targetImage || null,
      ],
    );

    const { sendWsRpc } = require("../utils/wsClient");
    sendWsRpc(
      "adaptation_report",
      {
        sourceType: sType,
        sourceMalid: sourceMalid ? parseInt(sourceMalid, 10) : null,
        sourceTitle: sourceTitle || null,
        targetType: tType,
        tracker,
        trackerId,
        targetMalid: tMal ? parseInt(tMal, 10) : null,
        targetAnilistId: tAl ? parseInt(tAl, 10) : null,
        targetMangabakaId: tMb ? parseInt(tMb, 10) : null,
        targetTitle: targetTitle || null,
        image: targetImage || null,
      },
      { timeout: 8000 },
    ).catch(() => {});

    res.json({
      ok: true,
      adaptation: {
        mediaType: tType,
        malid: tMal ? Number(tMal) : null,
        anilistId: tAl ? Number(tAl) : null,
        mangabakaId: tMb ? Number(tMb) : null,
        title: targetTitle || tType,
        image: targetImage || null,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
