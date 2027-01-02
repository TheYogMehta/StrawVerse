"use strict";

const express = require("express");
const { settingfetch, settingupdate } = require("../utils/settings");
const { logger } = require("../utils/AppLogger");
const {
  VALID_MEDIA_TYPES,
  sanitizeStorageSenseSettings,
  makeProtectedKey,
  getStorageOverview,
  resolveCleanupCandidates,
  executeCleanup,
  invalidateScanCache,
} = require("../utils/storageSense");

const router = express.Router();

// GET /api/storage/overview?refresh=0|1
router.get("/api/storage/overview", async (req, res) => {
  try {
    const refresh = req.query.refresh === "1" || req.query.refresh === "true";
    const overview = await getStorageOverview({ refresh });
    return res.json(overview);
  } catch (err) {
    logger.error(`[StorageSense] overview failed: ${err.message}`);
    return res.status(500).json({ error: "Failed to scan storage usage." });
  }
});

// POST /api/storage/settings
router.post("/api/storage/settings", async (req, res) => {
  try {
    const current = await settingfetch();
    const sanitized = sanitizeStorageSenseSettings(
      req.body,
      current?.storageSense,
    );
    await settingupdate({ storageSense: sanitized });
    invalidateScanCache();
    return res.json({ success: true, settings: sanitized });
  } catch (err) {
    logger.error(`[StorageSense] settings update failed: ${err.message}`);
    return res
      .status(500)
      .json({ error: "Failed to save Storage Sense settings." });
  }
});

// POST /api/storage/pin
router.post("/api/storage/pin", async (req, res) => {
  try {
    const { type, id, protected: isProtected } = req.body || {};
    if (!VALID_MEDIA_TYPES.includes(type)) {
      return res.status(400).json({ error: "Invalid media type." });
    }
    if (id === undefined || id === null || String(id).trim() === "") {
      return res.status(400).json({ error: "Valid media id is required." });
    }
    if (typeof isProtected !== "boolean") {
      return res
        .status(400)
        .json({ error: '"protected" boolean is required.' });
    }

    const current = await settingfetch();
    const rules = sanitizeStorageSenseSettings(current?.storageSense);
    const key = makeProtectedKey(type, id);
    const nextSet = new Set(rules.protectedTitles);
    if (isProtected) {
      nextSet.add(key);
    } else {
      nextSet.delete(key);
    }

    const updated = sanitizeStorageSenseSettings({
      ...rules,
      protectedTitles: Array.from(nextSet),
    });
    await settingupdate({ storageSense: updated });
    invalidateScanCache();

    return res.json({
      success: true,
      key,
      protected: isProtected,
      protectedTitles: updated.protectedTitles,
    });
  } catch (err) {
    logger.error(`[StorageSense] pin failed: ${err.message}`);
    return res
      .status(500)
      .json({ error: "Failed to update title protection." });
  }
});

// POST /api/storage/preview
router.post("/api/storage/preview", async (req, res) => {
  try {
    const plan = await resolveCleanupCandidates(req.body || {});
    return res.json(plan);
  } catch (err) {
    const status = Number(err?.status) || 500;
    if (status >= 500) {
      logger.error(`[StorageSense] preview failed: ${err.message}`);
    }
    return res.status(status).json({
      error:
        status >= 500
          ? "Failed to preview cleanup plan."
          : err.message || "Invalid preview request.",
      code: err?.code,
    });
  }
});

// POST /api/storage/clean
router.post("/api/storage/clean", async (req, res) => {
  try {
    const body = req.body || {};
    if (body.confirm !== true) {
      return res.status(400).json({
        error: 'Explicit confirmation ("confirm": true) is required.',
      });
    }
    const result = await executeCleanup(body);
    return res.json(result);
  } catch (err) {
    const status = Number(err?.status) || 500;
    if (status >= 500) {
      logger.error(`[StorageSense] clean failed: ${err.message}`);
    }
    return res.status(status).json({
      error:
        status >= 500
          ? "Failed to execute cleanup."
          : err.message || "Cleanup request rejected.",
      code: err?.code,
    });
  }
});

module.exports = router;
