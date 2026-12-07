const express = require("express");
const {
  createAccount,
  recoverAccount,
  rotateKey,
  disconnectLocal,
  deleteRemoteAccount,
  getStatus,
  pullDelta,
  pushAllLocal,
  getMissingExtensions,
  installMissingExtensions,
  dismissMissingExtensions,
  initCloudSync,
} = require("../utils/cloudSync");

const router = express.Router();

const initTimer = setTimeout(() => {
  initCloudSync().catch(() => {});
}, 1500);
if (typeof initTimer.unref === "function") initTimer.unref();

router.get("/api/cloud-sync/status", async (req, res) => {
  try {
    const fetchRemote =
      req.query?.remote === "1" || req.query?.remote === "true";
    const status = await getStatus(fetchRemote);
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/api/cloud-sync/create", async (req, res) => {
  try {
    const result = await createAccount();
    res.json({ ok: true, ...result });
  } catch (err) {
    res
      .status(err.response?.status || 500)
      .json({ error: err.response?.data?.error || err.message });
  }
});

router.post("/api/cloud-sync/recover", async (req, res) => {
  try {
    const { syncKey } = req.body || {};
    const result = await recoverAccount(syncKey);
    res.json({ ok: true, ...result });
  } catch (err) {
    res
      .status(err.response?.status || 400)
      .json({ error: err.response?.data?.error || err.message });
  }
});

router.post("/api/cloud-sync/sync-now", async (req, res) => {
  try {
    const pushed = await pushAllLocal();
    const pulled = await pullDelta();
    res.json({ ok: true, pushed, pulled });
  } catch (err) {
    res
      .status(err.response?.status || 500)
      .json({ error: err.response?.data?.error || err.message });
  }
});

router.post("/api/cloud-sync/rotate-key", async (req, res) => {
  try {
    const result = await rotateKey();
    res.json({ ok: true, ...result });
  } catch (err) {
    res
      .status(err.response?.status || 500)
      .json({ error: err.response?.data?.error || err.message });
  }
});

router.post("/api/cloud-sync/disconnect", async (req, res) => {
  try {
    const result = await disconnectLocal();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/api/cloud-sync/account", async (req, res) => {
  try {
    const result = await deleteRemoteAccount();
    res.json(result);
  } catch (err) {
    res
      .status(err.response?.status || 500)
      .json({ error: err.response?.data?.error || err.message });
  }
});

router.get("/api/cloud-sync/missing-extensions", async (req, res) => {
  try {
    const result = await getMissingExtensions();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/api/cloud-sync/install-missing", async (req, res) => {
  try {
    const selected = Array.isArray(req.body?.extensions)
      ? req.body.extensions
      : null;
    const result = await installMissingExtensions(selected);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/api/cloud-sync/dismiss-missing", async (req, res) => {
  try {
    const selected = Array.isArray(req.body?.extensions)
      ? req.body.extensions
      : null;
    const result = await dismissMissingExtensions(selected);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
