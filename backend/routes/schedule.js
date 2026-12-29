const express = require("express");
const { queryAll, queryOne, run, mappingQueryAll } = require("../utils/db");
const {
  checkScheduleItem,
  refreshAiringInfoForItem,
} = require("../utils/autoSchedule");

const router = express.Router();

router.get("/api/schedule", async (_req, res) => {
  try {
    const autoCheck =
      (await queryAll(
        "SELECT * FROM AutoCheckSchedule ORDER BY COALESCE(next_check_at, 0) ASC, created_at DESC",
      )) || [];

    let upcoming = [];
    if (global.mappingDb) {
      try {
        const nowSec = Math.floor(Date.now() / 1000);
        upcoming =
          (await mappingQueryAll(
            `SELECT n.livechart_id, n.episode, n.date,
                    COALESCE(NULLIF(n.title, ''), a.title) AS title,
                    COALESCE(NULLIF(n.image, ''), a.image_url) AS image,
                    a.malid, a.episodes AS total_episodes, a.status
             FROM next_episodes n
             LEFT JOIN anime a ON a.livechart_id = n.livechart_id
             WHERE n.date >= ?
             ORDER BY n.date ASC
             LIMIT 120`,
            [nowSec - 12 * 3600],
          )) || [];
      } catch (_) {}
    }

    res.json({ ok: true, autoCheck, upcoming });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.get("/api/schedule/status-item", async (req, res) => {
  try {
    const { id, malid } = req.query || {};
    let row = null;
    if (id) {
      row = await queryOne(
        "SELECT * FROM AutoCheckSchedule WHERE id = ? OR provider_id = ? LIMIT 1",
        [String(id), String(id)],
      );
    }
    if (!row && malid) {
      row = await queryOne(
        "SELECT * FROM AutoCheckSchedule WHERE malid = ? LIMIT 1",
        [String(malid)],
      );
    }
    res.json({ ok: true, scheduled: Boolean(row), item: row || null });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post("/api/schedule/add", async (req, res) => {
  try {
    const {
      id,
      malid,
      title,
      image,
      provider,
      providerId,
      totalEpisodes,
      lastDownloadedEpisode,
    } = req.body || {};

    const itemId = String(malid || providerId || id || "");
    if (!itemId || !title) {
      return res
        .status(400)
        .json({ ok: false, error: "id/malid and title are required" });
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const meta = await refreshAiringInfoForItem({ malid: malid || null });
    const nextAir = meta?.next_air_date || null;
    const nextEp =
      meta?.next_episode ||
      (lastDownloadedEpisode ? Number(lastDownloadedEpisode) + 1 : 1);
    const nextCheckAt =
      nextAir && nextAir + 3600 > nowSec ? nextAir + 3600 : nowSec;

    await run(
      `INSERT OR REPLACE INTO AutoCheckSchedule
       (id, malid, title, image, provider, provider_id, livechart_id, total_episodes, next_episode, next_air_date, last_checked_at, next_check_at, last_found_episode, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        itemId,
        malid ? String(malid) : null,
        String(title),
        image || null,
        provider || null,
        String(providerId || id || itemId),
        meta?.livechart_id || null,
        meta?.total_episodes || (totalEpisodes ? Number(totalEpisodes) : null),
        nextEp,
        nextAir,
        null,
        nextCheckAt,
        lastDownloadedEpisode ? Number(lastDownloadedEpisode) : 0,
        nextAir && nextAir + 3600 > nowSec
          ? "Waiting for air + 1h"
          : "Scheduled",
        new Date().toISOString(),
      ],
    );

    const saved = await queryOne(
      "SELECT * FROM AutoCheckSchedule WHERE id = ? LIMIT 1",
      [itemId],
    );
    res.json({ ok: true, item: saved });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post("/api/schedule/remove", async (req, res) => {
  try {
    const { id, malid } = req.body || {};
    if (id) {
      await run(
        "DELETE FROM AutoCheckSchedule WHERE id = ? OR provider_id = ?",
        [String(id), String(id)],
      );
    }
    if (malid) {
      await run("DELETE FROM AutoCheckSchedule WHERE malid = ?", [
        String(malid),
      ]);
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post("/api/schedule/check-now", async (req, res) => {
  try {
    const { id } = req.body || {};
    if (!id) return res.status(400).json({ ok: false, error: "id required" });
    const result = await checkScheduleItem(id);
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

module.exports = router;
