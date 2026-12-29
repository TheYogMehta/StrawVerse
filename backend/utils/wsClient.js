const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const axios = require("axios");
const { logger } = require("./AppLogger");
const { isAndroid } = require("./constants");
const { scrapeLiveChartScheduleUrl } = require("./livechartClient");

let APP_VERSION = process.env.npm_package_version || "";
try {
  const pkg = require("../../package.json");
  if (pkg?.version) APP_VERSION = String(pkg.version);
} catch {}

let WebSocketImpl;
let isNodeWs = false;
try {
  WebSocketImpl = require("ws");
  isNodeWs = true;
} catch {
  WebSocketImpl = typeof WebSocket !== "undefined" ? WebSocket : null;
}

const MAPPING_API_BASE =
  process.env.MAPPING_API_URL || "https://strawverse.theyogmehta.online";

let ws = null;
let stopped = false;
let wasConnected = false;
let reconnectTimer = null;
let pingTimer = null;
let syncDebounceTimer = null;
let reconnectAttempt = 0;
const pendingRpcs = new Map();

function getOrCreateClientId() {
  const baseDir = global.USER_DATA_PATH || os.homedir() || os.tmpdir();
  const idFile = path.join(baseDir, ".strawverse_ws_id");
  try {
    if (fs.existsSync(idFile)) {
      const existing = fs.readFileSync(idFile, "utf8").trim();
      if (existing) return existing;
    }
  } catch {}
  const fresh = crypto.randomUUID();
  try {
    fs.writeFileSync(idFile, fresh, "utf8");
  } catch {}
  return fresh;
}

function getWsUrl(clientId) {
  const base = MAPPING_API_BASE.replace(/^http/i, "ws").replace(/\/+$/, "");
  const params = new URLSearchParams({
    clientId,
    platform: isAndroid ? "android" : process.platform,
  });
  if (APP_VERSION) {
    params.set("version", APP_VERSION);
  }
  return `${base}/ws?${params.toString()}`;
}

function sendJson(payload) {
  if (!ws || ws.readyState !== 1) return false;
  try {
    ws.send(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

function triggerDebouncedSync() {
  if (syncDebounceTimer) return;
  syncDebounceTimer = setTimeout(async () => {
    syncDebounceTimer = null;
    try {
      const { checkForMappingUpdates } = require("./mappingUpdater");
      await checkForMappingUpdates();
    } catch (err) {
      logger.warn(`[wsClient] Sync trigger failed: ${err?.message || err}`);
    }
  }, 15000);
  if (typeof syncDebounceTimer.unref === "function") {
    syncDebounceTimer.unref();
  }
}

async function handleScrapeTask(msg) {
  const taskId = msg?.taskId;
  if (!taskId) return;

  try {
    if (msg.kind === "livechart_schedule" && msg.url) {
      const schedules = await scrapeLiveChartScheduleUrl(msg.url);
      sendJson({
        type: "task_result",
        taskId,
        ok: true,
        data: { date: msg.date || null, schedules },
      });
      return;
    }

    if (msg.kind === "fetch_html" && msg.url) {
      logger.info(`[wsClient] Fetching info page: ${msg.url}`);
      const res = await axios.get(msg.url, {
        timeout: 15000,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          ...(msg.headers || {}),
        },
        responseType: "text",
      });
      sendJson({
        type: "task_result",
        taskId,
        ok: true,
        data: {
          status: res.status,
          html:
            typeof res.data === "string" ? res.data : JSON.stringify(res.data),
        },
      });
      return;
    }

    sendJson({
      type: "task_result",
      taskId,
      ok: false,
      error: `Unsupported task kind: ${msg.kind || "unknown"}`,
    });
  } catch (err) {
    sendJson({
      type: "task_result",
      taskId,
      ok: false,
      error: err?.message || "Scrape task failed",
    });
  }
}

function scheduleReconnect() {
  if (stopped || reconnectTimer) return;
  const baseMs = Math.min(60000, 5000 * Math.pow(2, reconnectAttempt));
  const jitterMs = Math.floor(Math.random() * 5000);
  reconnectAttempt = Math.min(reconnectAttempt + 1, 5);

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, baseMs + jitterMs);
  if (typeof reconnectTimer.unref === "function") {
    reconnectTimer.unref();
  }
}

function connect() {
  if (stopped) return;
  if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;

  const clientId = getOrCreateClientId();
  const url = getWsUrl(clientId);

  let socket;
  try {
    socket = isNodeWs
      ? new WebSocketImpl(url, { maxPayload: 64 * 1024 * 1024 })
      : new WebSocketImpl(url);
    ws = socket;
  } catch (_) {
    scheduleReconnect();
    return;
  }

  socket.addEventListener("open", () => {
    if (ws !== socket) return;
    reconnectAttempt = 0;
    wasConnected = true;
    logger.info("[wsClient] Connected to StrawVerse sync/task WebSocket");
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      sendJson({ type: "ping", ts: Date.now() });
    }, 25000);
    if (typeof pingTimer.unref === "function") pingTimer.unref();
  });

  socket.addEventListener("message", async (event) => {
    if (ws !== socket) return;
    let msg;
    try {
      const raw =
        typeof event.data === "string" ? event.data : event.data?.toString();
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    if (msg?.type === "sync_available") {
      triggerDebouncedSync();
      return;
    }

    if (msg?.type === "scrape_task") {
      await handleScrapeTask(msg);
      return;
    }

    if (msg?.type === "rpc_response" && msg.requestId) {
      const entry = pendingRpcs.get(String(msg.requestId));
      if (!entry) return;
      clearTimeout(entry.timer);
      pendingRpcs.delete(String(msg.requestId));
      entry.resolve({
        ok: Boolean(msg.ok),
        status: msg.status || (msg.ok ? 200 : 500),
        data: msg.data ?? null,
        error: msg.error || null,
      });
    }
  });

  socket.addEventListener("close", (event) => {
    if (ws !== socket) return;
    if (wasConnected) {
      wasConnected = false;
      const codeInfo = event?.code
        ? ` (code=${event.code}${event.reason ? `, reason=${event.reason}` : ""})`
        : "";
      logger.info(
        `[wsClient] Disconnected from StrawVerse sync/task WebSocket${codeInfo}`,
      );
    }
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    for (const [reqId, entry] of pendingRpcs.entries()) {
      clearTimeout(entry.timer);
      pendingRpcs.delete(reqId);
      entry.resolve({ ok: false, status: 503, error: "WebSocket closed" });
    }
    ws = null;
    scheduleReconnect();
  });

  socket.addEventListener("error", () => {
    // close event handles reconnect
  });
}

function startWsClient() {
  stopped = false;
  if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
  connect();
}

function stopWsClient() {
  stopped = true;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
  if (syncDebounceTimer) {
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = null;
  }
  if (ws) {
    try {
      ws.close();
    } catch {}
    ws = null;
  }
}

async function sendWsRpc(action, payload = {}, timeoutMs = 10000) {
  if (!ws || ws.readyState === 3) {
    startWsClient();
  }
  if (ws && ws.readyState === 0) {
    await new Promise((resolve) => {
      const done = () => {
        clearTimeout(t);
        resolve();
      };
      const t = setTimeout(done, 12000);
      if (typeof t.unref === "function") t.unref();
      ws.addEventListener("open", done, { once: true });
      ws.addEventListener("close", done, { once: true });
      ws.addEventListener("error", done, { once: true });
    });
  }
  if (!ws || ws.readyState !== 1) {
    return {
      ok: false,
      status: 503,
      error: "WebSocket not connected",
    };
  }

  return new Promise((resolve) => {
    const requestId = crypto.randomUUID();
    const timer = setTimeout(() => {
      pendingRpcs.delete(requestId);
      resolve({ ok: false, status: 504, error: "WebSocket RPC timed out" });
    }, timeoutMs);
    if (typeof timer.unref === "function") timer.unref();

    pendingRpcs.set(requestId, { resolve, timer });
    const sent = sendJson({
      type: "rpc_request",
      requestId,
      action,
      payload,
    });
    if (!sent) {
      clearTimeout(timer);
      pendingRpcs.delete(requestId);
      resolve({ ok: false, status: 503, error: "Failed to send WS RPC" });
    }
  });
}

module.exports = {
  startWsClient,
  stopWsClient,
  sendWsRpc,
};
