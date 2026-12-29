// "strawverse --cli -- <command>" runs the command line instead of the app (see cli.js).
if (process.argv.includes("--cli")) {
  require("./cli.js");
  return;
}

// suppress node:sqlite experimental warning (intentional use)
process.removeAllListeners("warning");
process.on("warning", (w) => {
  if (w.name !== "ExperimentalWarning") console.warn(w);
});

try {
  const dns = require("node:dns");
  if (dns && typeof dns.setDefaultResultOrder === "function") {
    dns.setDefaultResultOrder("ipv4first");
  }
} catch (_) {}

function makeStreamSafe(stream) {
  if (!stream) return;
  if (typeof stream.on === "function") {
    stream.on("error", (err) => {
      if (err && (err.code === "EIO" || err.code === "EPIPE")) return;
    });
  }
  if (typeof stream.write === "function") {
    const originalWrite = stream.write.bind(stream);
    stream.write = function (chunk, encoding, callback) {
      try {
        return originalWrite(chunk, encoding, (err) => {
          if (err && (err.code === "EIO" || err.code === "EPIPE")) {
            if (typeof callback === "function") callback();
            return;
          }
          if (typeof callback === "function") callback(err);
        });
      } catch (err) {
        if (err && (err.code === "EIO" || err.code === "EPIPE")) {
          if (typeof callback === "function") callback();
          return false;
        }
        throw err;
      }
    };
  }
}

makeStreamSafe(process.stdout);
makeStreamSafe(process.stderr);
if (console && console._stdout) makeStreamSafe(console._stdout);
if (console && console._stderr) makeStreamSafe(console._stderr);

process.on("uncaughtException", (err) => {
  if (err && (err.code === "EIO" || err.code === "EPIPE")) return;
  console.error("Uncaught Exception:", err);
});

// electron
const {
  app,
  BrowserWindow,
  nativeTheme,
  Menu,
  globalShortcut,
  powerSaveBlocker,
  dialog,
  Notification,
  ipcMain,
  protocol,
  shell,
  session,
  screen,
  Tray,
} = require("electron");
const { autoUpdater } = require("electron-updater");
const { exec } = require("child_process");
const express = require("express");
const path = require("node:path");
const net = require("net");
const fs = require("fs");
const os = require("os");
const Module = require("module");
const electronNodeModules = path.join(__dirname, "node_modules");
if (!Module.globalPaths.includes(electronNodeModules)) {
  Module.globalPaths.push(electronNodeModules);
}
const origNodeModulePaths = Module._nodeModulePaths;
if (typeof origNodeModulePaths === "function") {
  Module._nodeModulePaths = function (from) {
    const paths = origNodeModulePaths.call(this, from);
    if (!paths.includes(electronNodeModules)) {
      paths.push(electronNodeModules);
    }
    return paths;
  };
}
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain) {
  try {
    return origResolve.call(this, request, parent, isMain);
  } catch (err) {
    if (
      err.code === "MODULE_NOT_FOUND" &&
      !path.isAbsolute(request) &&
      !request.startsWith(".")
    ) {
      try {
        return require.resolve(request, { paths: [__dirname] });
      } catch (_) {}
    }
    throw err;
  }
};

const lastStatusCache = new Map();

global.sendToRenderer = function (channel, payload) {
  if (channel === "download-logger") {
    global.__latestDownloadProgress = payload;
  }

  if (
    channel === "info-loading-status" ||
    channel === "catalog-loading-status" ||
    channel === "download-logger"
  ) {
    if (payload && payload.text) {
      lastStatusCache.set(channel, payload);
    } else {
      lastStatusCache.delete(channel);
    }
  }

  if (global.win && !global.win.isDestroyed() && global.win.webContents) {
    try {
      global.win.webContents.send(channel, payload);
    } catch (err) {
      console.error(`[IPC Send Error] Channel ${channel}:`, err.message);
    }
  }
};

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

app.on("second-instance", (event, commandLine) => {
  logger.info(
    "[Protocol] second-instance triggered. Command line: " +
      redactProtocolUrl(JSON.stringify(commandLine)),
  );
  // Not while starting up: that would open a second window.
  if (inBackground || (global.win && !global.win.isDestroyed())) {
    showMainWindow();
  }
  const url = commandLine.find((arg) => {
    const cleanArg = arg.replace(/^['"]|['"]$/g, "");
    return cleanArg.startsWith("strawverse://");
  });
  logger.info(
    "[Protocol] Found URL in second-instance args: " + redactProtocolUrl(url),
  );
  if (url) {
    handleCustomProtocolUrl(url);
  }
});

app.on("open-url", (event, url) => {
  event.preventDefault();
  logger.info("[Protocol] open-url triggered: " + redactProtocolUrl(url));
  handleCustomProtocolUrl(url);
});

try {
  app.commandLine.appendSwitch("force_high_performance_gpu");
  app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
} catch (e) {
  logger.error("[GPU] Failed to check forceHighPerformanceGpu: " + e.message);
}

// Load package.json config dynamically for the auto-updater to support fork updates
try {
  const pkg = require("./package.json");
  if (pkg.build && pkg.build.publish) {
    autoUpdater.setFeedURL({
      provider: "github",
      owner: pkg.build.publish.owner,
      repo: pkg.build.publish.repo,
    });
  } else {
    autoUpdater.setFeedURL({
      provider: "github",
      owner: "TheYogMehta",
      repo: "StrawVerse",
    });
  }
} catch (err) {
  autoUpdater.setFeedURL({
    provider: "github",
    owner: "TheYogMehta",
    repo: "StrawVerse",
  });
}

const backendDir = fs.existsSync(path.join(__dirname, "backend"))
  ? path.join(__dirname, "backend")
  : path.join(__dirname, "..", "backend");

const guiDistDir = fs.existsSync(path.join(__dirname, "gui", "dist"))
  ? path.join(__dirname, "gui", "dist")
  : path.join(__dirname, "..", "gui", "dist");

const preloadPath = fs.existsSync(path.join(__dirname, "preload.js"))
  ? path.join(__dirname, "preload.js")
  : path.join(__dirname, "backend", "preload.js");

//  functions
const { logger } = require(path.join(backendDir, "utils", "AppLogger"));
const { getKeyValue, setKeyValue } = require(
  path.join(backendDir, "utils", "db"),
);
const { runStartupCleanup } = require(
  path.join(backendDir, "utils", "ImageCacheManager"),
);
const { playInMpv, toProxyUrl } = require(
  path.join(backendDir, "utils", "mpvPlayer"),
);
const {
  SettingsLoad,
  patchModulePaths,
  loadAllScrapers,
  disableWhatsNew,
  settingupdate,
  settingfetch,
} = require(path.join(backendDir, "utils", "settings"));
const { loadQueue, continuousExecution } = require(
  path.join(backendDir, "utils", "queue"),
);
const { StopDiscordRPC } = require(path.join(backendDir, "utils", "discord"));
const { getUserDataPath } = require(
  path.join(backendDir, "utils", "constants"),
);
const appIcon = require("./appIcon");
const {
  redactProtocolUrl,
  mpvCommandsFor,
  hasProvider,
  mediaAllowed,
} = require("./watchTogether");
const { terminateAll: terminateFfmpeg } = require(
  path.join(backendDir, "utils", "ffmpeg"),
);
const { createScrapperWindow, ExitScrapperWindow } = require(
  path.join(backendDir, "utils", "scrapper"),
);
const { getHeaders } = require(path.join(backendDir, "utils", "proxyHeaders"));
const { isBypassableUrl } = require(
  path.join(backendDir, "utils", "extensionRegistry"),
);
const { registerSharedStateHandlers } = require("./sharedState");
const { registerSubGenerator } = require("./whisper/ipc");
const { checkForMappingUpdates } = require(
  path.join(backendDir, "utils", "mappingUpdater"),
);
const { validateWindowBounds } = require(
  path.join(backendDir, "utils", "uiState"),
);

// Express Server
const crypto = require("crypto");
const APP_ACCESS_TOKEN = crypto.randomBytes(24).toString("hex");
global.APP_ACCESS_TOKEN = APP_ACCESS_TOKEN;
const routes = require(path.join(backendDir, "routes", "index"));
const appExpress = express();
appExpress.set("trust proxy", false);

function isLoopbackIp(ip) {
  const clean = String(ip || "").trim();
  return (
    clean === "127.0.0.1" || clean === "::1" || clean === "::ffff:127.0.0.1"
  );
}

function isCastMediaPath(reqPath) {
  const p = String(reqPath || "");
  return (
    p === "/api/cast/stream" ||
    p === "/api/cast/stream.mp4" ||
    p === "/api/cast/segment" ||
    p === "/api/cast/subtitles.m3u8" ||
    p === "/api/cast/subtitle" ||
    p === "/api/cast/sub" ||
    p.startsWith("/api/cast/burn/")
  );
}

function isOAuthCallbackPath(reqPath) {
  const p = String(reqPath || "");
  return (
    p === "/mal/callback" ||
    p === "/anilist/callback" ||
    p === "/api/anilist/token-callback" ||
    p === "/mangabaka/callback"
  );
}

function isStreamMediaPath(reqPath) {
  const p = String(reqPath || "");
  return p.startsWith("/api/stream/");
}

appExpress.use((req, res, next) => {
  const remoteIp = req.socket?.remoteAddress || req.ip;
  if (!isCastMediaPath(req.path)) {
    if (isOAuthCallbackPath(req.path) || isStreamMediaPath(req.path)) {
      if (!isLoopbackIp(remoteIp)) {
        return res.status(403).json({
          error:
            "Access denied. StrawVerse is only accessible from the native app.",
        });
      }
    } else {
      const token = req.headers["x-strawverse-app-token"];
      if (!isLoopbackIp(remoteIp) || token !== APP_ACCESS_TOKEN) {
        return res.status(403).json({
          error:
            "Access denied. StrawVerse is only accessible from the native app.",
        });
      }
    }
  }

  const origin = req.headers.origin;
  if (
    origin &&
    (origin === `http://localhost:${global.PORT || 9545}` ||
      origin === `http://127.0.0.1:${global.PORT || 9545}`)
  ) {
    res.header("Access-Control-Allow-Origin", origin);
  }
  res.header(
    "Access-Control-Allow-Methods",
    "GET, POST, PUT, DELETE, OPTIONS, HEAD",
  );
  res.header(
    "Access-Control-Allow-Headers",
    "Origin, X-Requested-With, Content-Type, Accept, Authorization, Range, X-StrawVerse-App-Token",
  );
  res.header(
    "Access-Control-Expose-Headers",
    "Content-Length, Content-Range, Accept-Ranges",
  );
  if (req.method === "OPTIONS") {
    return res.sendStatus(200);
  }
  next();
});
appExpress.use(express.urlencoded({ limit: "50mb", extended: true }));
appExpress.use(express.json({ limit: "50mb" }));
appExpress.use(express.static(guiDistDir));
appExpress.set("views", guiDistDir);
appExpress.use((req, res, next) => {
  res.locals.MalLoggedIn = global.MalLoggedIn;
  next();
});
appExpress.use(routes);

registerSharedStateHandlers();
const subGenerator = registerSubGenerator({
  settingfetch,
  settingupdate,
  logger,
});

function stripElectronBrands(value = "") {
  return value
    .replace(/,?\s*"Electron";v="[^"]+"/g, "")
    .replace(/"Electron";v="[^"]+",?\s*/g, "");
}

function stripElectronFromUserAgent(ua = "") {
  return String(ua)
    .replace(/\s*StrawVerse\/[^\s]+/gi, "")
    .replace(/\s*Electron\/[^\s]+/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

const PASSTHROUGH_EMBED_DOMAINS = [
  "youtube.com",
  "youtube-nocookie.com",
  "youtu.be",
  "ytimg.com",
  "googlevideo.com",
  "ggpht.com",
  "gstatic.com",
  "googleapis.com",
  "google.com",
  "doubleclick.net",
];

function isPassthroughEmbedHost(hostname = "") {
  const host = String(hostname).toLowerCase();
  if (!host) return false;
  return PASSTHROUGH_EMBED_DOMAINS.some(
    (domain) => host === domain || host.endsWith("." + domain),
  );
}

function normalizeHttpOrigin(value) {
  if (!value) return "";
  try {
    const url = new URL(decodeURIComponent(value));
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.origin + "/";
  } catch (e) {
    return "";
  }
}

function setRefererHeaders(headers, referer) {
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === "referer") delete headers[k];
    if (k.toLowerCase() === "origin") delete headers[k];
  }
  const originReferer = normalizeHttpOrigin(referer);
  if (originReferer) {
    headers.Referer = originReferer;
    headers.Origin = originReferer.slice(0, -1);
  } else if (referer) {
    headers.Referer = referer;
  }
}

function mergeCookie(headers, dbCookieStr) {
  if (!dbCookieStr) return;
  let existingCookie = "";
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === "cookie") {
      existingCookie = headers[k];
      delete headers[k];
    }
  }
  if (!existingCookie) {
    headers.Cookie = dbCookieStr;
    return;
  }

  const cookieMap = {};
  existingCookie.split(";").forEach((pair) => {
    const idx = pair.indexOf("=");
    if (idx > 0) {
      const key = pair.slice(0, idx).trim();
      const val = pair.slice(idx + 1).trim();
      if (key) cookieMap[key] = val;
    }
  });

  dbCookieStr.split(";").forEach((pair) => {
    const idx = pair.indexOf("=");
    if (idx > 0) {
      const key = pair.slice(0, idx).trim();
      const val = pair.slice(idx + 1).trim();
      if (key) cookieMap[key] = val;
    }
  });

  headers.Cookie = Object.entries(cookieMap)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

let cachedWindowBounds = null;
let windowBoundsTimer = null;

async function loadSavedWindowBounds() {
  try {
    const raw = await getKeyValue("Settings", "windowBounds");
    const validated = validateWindowBounds(raw, (rect) =>
      screen.getDisplayMatching(rect),
    );
    if (validated) {
      cachedWindowBounds = validated;
    }
  } catch (err) {
    logger.warn(`[WindowBounds] Failed to load saved bounds: ${err.message}`);
  }
}

function captureWindowBounds(win) {
  if (!win || win.isDestroyed()) return null;
  const isMaximized = win.isMaximized();
  const rect = isMaximized ? win.getNormalBounds() : win.getBounds();
  return validateWindowBounds(
    {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      isMaximized,
    },
    (candidate) => screen.getDisplayMatching(candidate),
  );
}

function scheduleSaveWindowBounds(win, immediate = false) {
  const next = captureWindowBounds(win);
  if (!next) return;
  cachedWindowBounds = next;
  if (windowBoundsTimer) {
    clearTimeout(windowBoundsTimer);
    windowBoundsTimer = null;
  }
  if (immediate) {
    setKeyValue("Settings", "windowBounds", next).catch(() => {});
    return;
  }
  windowBoundsTimer = setTimeout(() => {
    windowBoundsTimer = null;
    if (cachedWindowBounds) {
      setKeyValue("Settings", "windowBounds", cachedWindowBounds).catch(
        () => {},
      );
    }
  }, 300);
}

// Background mode (Settings > General): closing and/or minimizing closes the window but keeps
// the app running in the tray. Downloads and episode checks run in this process, and the
// interface's memory is freed until the window is opened again.
let tray = null;
let trayMenu = null;
let inBackground = false;
let watchTogetherInRoom = false;
let pendingWatchTogetherLink = null;
let quitting = false;
let toldAboutTray = false;
app.on("before-quit", () => {
  quitting = true;
});

async function backgroundModeAllows(trigger) {
  try {
    const mode = (await settingfetch())?.backgroundMode;
    return mode === trigger || mode === "both";
  } catch (_) {
    return false;
  }
}

function showMainWindow() {
  if (global.win && !global.win.isDestroyed()) {
    if (inBackground) {
      // The window was only hidden (Watch Together room): leave background mode.
      inBackground = false;
      if (tray) {
        tray.destroy();
        tray = null;
        trayMenu = null;
      }
    }
    if (global.win.isMinimized()) global.win.restore();
    global.win.show();
    global.win.focus();
    return;
  }
  inBackground = false;
  if (tray) {
    tray.destroy();
    tray = null;
    trayMenu = null;
  }
  createWindow();
}

function goToBackground(win) {
  if (!win || win.isDestroyed() || quitting) return;
  inBackground = true;
  if (!tray) {
    const img = appIcon.trayImage();
    tray = new Tray(img);
    tray.setToolTip("StrawVerse (running in the background)");
    trayMenu = Menu.buildFromTemplate([
      { label: "Open StrawVerse", click: showMainWindow },
      { type: "separator" },
      { label: "Quit", click: () => app.quit() },
    ]);
    tray.setContextMenu(trayMenu);
    if (process.platform === "linux") {
      // Re-apply after GLib/D-Bus StatusNotifierItem finishes registering
      setTimeout(() => {
        if (tray && !tray.isDestroyed() && trayMenu) {
          tray.setContextMenu(trayMenu);
        }
      }, 200);
    }
    tray.on("click", showMainWindow);
  }
  // A Watch Together room lives in the window, so it only hides (with the mic off).
  if (watchTogetherInRoom) {
    win.hide();
    win.webContents.send("watch-together-hidden");
  } else win.destroy();
  if (!toldAboutTray && Notification.isSupported()) {
    toldAboutTray = true;
    new Notification({
      title: "StrawVerse is still running",
      body: "Downloads continue in the background. Open it again from the tray icon.",
      icon: appIcon.pngPath(),
    }).show();
  }
}

const createWindow = () => {
  const savedBounds = cachedWindowBounds
    ? validateWindowBounds(cachedWindowBounds, (rect) =>
        screen.getDisplayMatching(rect),
      )
    : null;

  const browserOpts = {
    resizable: true,
    webPreferences: {
      nodeIntegration: true,
      backgroundThrottling: true,
      contextIsolation: true,
      webSecurity: false,
      preload: preloadPath,
    },
    icon: appIcon.iconPath(),
    minWidth: 1000,
    minHeight: 750,
  };

  if (savedBounds) {
    browserOpts.width = savedBounds.width;
    browserOpts.height = savedBounds.height;
    if (savedBounds.x !== undefined && savedBounds.y !== undefined) {
      browserOpts.x = savedBounds.x;
      browserOpts.y = savedBounds.y;
    }
  }

  global.win = new BrowserWindow(browserOpts);

  if (!savedBounds || savedBounds.isMaximized) {
    global.win.maximize();
  }
  nativeTheme.themeSource = "dark";

  global.win.on("resize", () => scheduleSaveWindowBounds(global.win, false));
  global.win.on("move", () => scheduleSaveWindowBounds(global.win, false));
  global.win.on("maximize", () => scheduleSaveWindowBounds(global.win, false));
  global.win.on("unmaximize", () =>
    scheduleSaveWindowBounds(global.win, false),
  );
  global.win.on("close", () => scheduleSaveWindowBounds(global.win, true));

  const win = global.win;
  let closeConfirmed = false;
  win.on("session-end", () => {
    quitting = true; // Windows is shutting down: close for real
  });
  win.on("close", (event) => {
    if (quitting || closeConfirmed) return;
    event.preventDefault();
    backgroundModeAllows("close").then((toBackground) => {
      if (toBackground) return goToBackground(win);
      closeConfirmed = true;
      if (!win.isDestroyed()) win.close();
    });
  });
  win.on("minimize", () => {
    backgroundModeAllows("minimize").then((toBackground) => {
      // Destroying the window while Windows is still minimizing it crashes the app.
      if (toBackground) setTimeout(() => goToBackground(win), 300);
    });
  });

  global.win.webContents.on("did-finish-load", () => {
    global.win.webContents.setVisualZoomLevelLimits(1, 1);
    for (const [channel, data] of lastStatusCache.entries()) {
      try {
        global.win.webContents.send(channel, data);
      } catch (_) {}
    }
  });

  global.win.webContents.on("before-input-event", (event, input) => {
    if (input.type === "keyDown" && (input.control || input.meta)) {
      if (
        input.key === "+" ||
        input.key === "=" ||
        input.code === "Equal" ||
        input.code === "NumpadAdd"
      ) {
        event.preventDefault();
        try {
          global.win.webContents.send("reader-zoom", "in");
        } catch (_) {}
        return;
      }
      if (
        input.key === "-" ||
        input.key === "_" ||
        input.code === "Minus" ||
        input.code === "NumpadSubtract"
      ) {
        event.preventDefault();
        try {
          global.win.webContents.send("reader-zoom", "out");
        } catch (_) {}
        return;
      }
    }
  });

  global.win.loadURL(`http://localhost:${global.PORT}`);

  session.defaultSession.webRequest.onBeforeSendHeaders(
    {
      urls: ["*://*/*"],
    },
    (details, callback) => {
      try {
        const requestUrl = new URL(details.url);
        if (
          (requestUrl.hostname === "localhost" ||
            requestUrl.hostname === "127.0.0.1") &&
          requestUrl.port === String(global.PORT)
        ) {
          details.requestHeaders["x-strawverse-app-token"] = APP_ACCESS_TOKEN;
          callback({ requestHeaders: details.requestHeaders });
          return;
        }
        if (isPassthroughEmbedHost(requestUrl.hostname)) {
          for (const key of Object.keys(details.requestHeaders)) {
            const lower = key.toLowerCase();
            if (lower === "user-agent") {
              details.requestHeaders[key] = stripElectronFromUserAgent(
                details.requestHeaders[key],
              );
            } else if (
              lower === "sec-ch-ua" ||
              lower === "sec-ch-ua-full-version-list"
            ) {
              details.requestHeaders[key] = stripElectronBrands(
                details.requestHeaders[key],
              );
            }
          }
          callback({ requestHeaders: details.requestHeaders });
          return;
        }
      } catch (e) {}

      const resolvedHeaders = getHeaders(details.url);
      const referer = resolvedHeaders.Referer;
      const userAgent = resolvedHeaders["User-Agent"];
      const Cookie = resolvedHeaders.Cookie;
      const secChUa = resolvedHeaders["Sec-CH-UA"];
      const secChMobile = resolvedHeaders["Sec-CH-UA-Mobile"];
      const secChPlatform = resolvedHeaders["Sec-CH-UA-Platform"];
      const stripHeaders = resolvedHeaders._strip;

      if (referer) setRefererHeaders(details.requestHeaders, referer);
      if (userAgent) details.requestHeaders["User-Agent"] = userAgent;
      if (secChUa) details.requestHeaders["sec-ch-ua"] = secChUa;
      if (secChMobile) details.requestHeaders["sec-ch-ua-mobile"] = secChMobile;
      if (secChPlatform)
        details.requestHeaders["sec-ch-ua-platform"] = secChPlatform;
      mergeCookie(details.requestHeaders, Cookie);

      if (details.requestHeaders["sec-ch-ua"]) {
        details.requestHeaders["sec-ch-ua"] = stripElectronBrands(
          details.requestHeaders["sec-ch-ua"],
        );
      }
      if (details.requestHeaders["sec-ch-ua-full-version-list"]) {
        details.requestHeaders["sec-ch-ua-full-version-list"] =
          stripElectronBrands(
            details.requestHeaders["sec-ch-ua-full-version-list"],
          );
      }

      if (Array.isArray(stripHeaders)) {
        for (const h of stripHeaders) {
          delete details.requestHeaders[h];
          delete details.requestHeaders[h.toLowerCase()];
        }
      }

      callback({ requestHeaders: details.requestHeaders });
    },
  );

  const bypassingDomains = new Set();
  const bypassQueue = [];
  let bypassRunning = false;

  const getParentDomain = (hostname) => {
    const parts = hostname.replace("www.", "").split(".");
    return parts.length > 2 ? parts.slice(-2).join(".") : parts.join(".");
  };

  const runBypassQueue = async () => {
    if (bypassRunning || bypassQueue.length === 0) return;
    bypassRunning = true;
    const { url, domain, referer, resolve } = bypassQueue.shift();
    try {
      console.log(`[WebRequest] Running CF bypass for ${domain}...`);
      await global.cloudflarebypass(url, true, referer);
      console.log(`[WebRequest] CF bypass completed for ${domain}`);
    } catch (err) {
      console.error(
        `[WebRequest] CF bypass failed for ${domain}:`,
        err.message,
      );
    } finally {
      setTimeout(() => bypassingDomains.delete(domain), 30000);
      bypassRunning = false;
      if (resolve) resolve();
      runBypassQueue();
    }
  };

  const queueBypass = (url, domain, referer) => {
    return new Promise((resolve) => {
      bypassQueue.push({ url, domain, referer, resolve });
      runBypassQueue();
    });
  };

  ipcMain.removeHandler("ensure-cf-bypass");
  ipcMain.handle(
    "ensure-cf-bypass",
    async (event, targetUrl, sourceReferer) => {
      try {
        if (!targetUrl) return { ok: true };
        if (
          targetUrl.startsWith("file:") ||
          targetUrl.startsWith("data:") ||
          targetUrl.startsWith("/")
        ) {
          return { ok: true };
        }
        const urlObj = new URL(targetUrl);
        const hostname = urlObj.hostname.toLowerCase();
        if (
          hostname === "localhost" ||
          hostname === "127.0.0.1" ||
          !isBypassableUrl(targetUrl, sourceReferer)
        ) {
          return { ok: true };
        }
        const domain = getParentDomain(urlObj.hostname);
        const explicitReferer = normalizeHttpOrigin(sourceReferer);
        if (explicitReferer && global.setDynamicReferer) {
          global.setDynamicReferer(urlObj.hostname, explicitReferer);
          global.setFallbackReferer(explicitReferer);
        }
        const headers = getHeaders(targetUrl);
        if (headers.Cookie && headers.Cookie.includes("cf_clearance")) {
          return { ok: true };
        }

        const testOptions = {
          method: "HEAD",
          headers: { "User-Agent": headers["User-Agent"] || "" },
        };
        if (explicitReferer) {
          testOptions.referrer = explicitReferer;
          testOptions.referrerPolicy = "unsafe-url";
        }
        const testRes = await session.defaultSession
          .fetch(targetUrl, testOptions)
          .catch(() => null);
        if (testRes && testRes.status !== 403 && testRes.status !== 503) {
          return { ok: true };
        }
        if (!bypassingDomains.has(domain) && global.cloudflarebypass) {
          bypassingDomains.add(domain);
          await queueBypass(urlObj.origin + "/", domain, explicitReferer);
        } else if (bypassingDomains.has(domain)) {
          // Wait for existing bypass to finish
          await new Promise((resolve) => {
            const check = () => {
              if (!bypassingDomains.has(domain) || !bypassRunning) resolve();
              else setTimeout(check, 500);
            };
            setTimeout(check, 1000);
          });
        }
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },
  );

  global.win.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith(`http://localhost:${global.PORT}`)) {
      return;
    }
    event.preventDefault();
    if (url.startsWith("http://") || url.startsWith("https://")) {
      shell.openExternal(url);
    }
  });

  global.win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(`http://localhost:${global.PORT}`)) {
      return { action: "allow" };
    }
    if (url.startsWith("http://") || url.startsWith("https://")) {
      shell.openExternal(url);
      return { action: "deny" };
    }
    return { action: "allow" };
  });

  global.win.webContents.on("context-menu", (event) => {
    event.preventDefault();
  });

  global.win.webContents.on("before-input-event", (event, input) => {
    if (input.control && input.key.toLowerCase() === "i") {
      event.preventDefault();
    }
  });

  ipcMain.removeHandler("check-whats-new");
  ipcMain.handle("check-whats-new", async () => {
    try {
      const showWhatsNew = !!(await getKeyValue("Settings", "showWhatsNew"));

      let changelogContent = "";
      if (showWhatsNew) {
        const changelogPath = path.resolve(__dirname, "..", "changelog.md");
        if (fs.existsSync(changelogPath)) {
          changelogContent = fs.readFileSync(changelogPath, "utf8");
          const parts = changelogContent.split(
            /(?:^|\n)#+\s*\[\d+\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?\][^\n]*/,
          );
          if (parts.length > 1) {
            const match = changelogContent.match(
              /(?:^|\n)(#+\s*\[\d+\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?\]\s*-\s*\d{4}-\d{2}-\d{2})/,
            );
            const versionHeader = match ? match[1].trim() : "# What's New";
            changelogContent = `${versionHeader}\n\n${parts[1].trim()}`;
          }
        }
        disableWhatsNew();
      }

      return {
        showWhatsNew,
        changelog: changelogContent,
      };
    } catch (err) {
      logger.error("Failed to check whats new: " + err.message);
      return { showWhatsNew: false, changelog: "" };
    }
  });

  ipcMain.removeHandler("disable-whats-new");
  ipcMain.handle("disable-whats-new", async () => {
    try {
      disableWhatsNew();
      logger.info("IPC: disabled whats new pop up successfully");
    } catch (err) {
      logger.error("Failed to disable whats new: " + err.message);
    }
  });

  ipcMain.removeAllListeners("marketplace");
  ipcMain.on("marketplace", (event, AnimeManga) => {
    if (global.marketplaceWin && !global.marketplaceWin.isDestroyed()) {
      global.marketplaceWin.focus();
      return;
    }

    global.marketplaceWin = new BrowserWindow({
      width: 900,
      height: 500,
      parent: global.win,
      modal: process.platform !== "linux",
      title: "MarketPlace",
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    global.marketplaceWin.on("closed", () => {
      global.marketplaceWin = null;
    });

    global.marketplaceWin.loadURL(
      `http://localhost:${global.PORT}/marketplace?type=${AnimeManga}`,
    );
  });

  global.win.on("closed", async () => {
    const background = inBackground; // read now: the window may be reopened while this runs
    if (global.win === win) global.win = null;
    if (global.ScrapperWindow && !global.ScrapperWindow.isDestroyed()) {
      await ExitScrapperWindow();
    }

    if (global.marketplaceWin && !global.marketplaceWin.isDestroyed()) {
      global.marketplaceWin.close();
      global.marketplaceWin = null;
    }

    await StopDiscordRPC();

    if (process.platform !== "darwin" && !background) {
      app.quit();
    }
  });

  if (process.platform === "darwin") {
    const template = [
      {
        label: app.name || "StrawVerse",
        submenu: [
          { role: "about" },
          { type: "separator" },
          { role: "services" },
          { type: "separator" },
          { role: "hide" },
          { role: "hideOthers" },
          { role: "unhide" },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      {
        label: "Edit",
        submenu: [
          { role: "undo" },
          { role: "redo" },
          { type: "separator" },
          { role: "cut" },
          { role: "copy" },
          { role: "paste" },
          { role: "selectAll" },
        ],
      },
      {
        label: "View",
        submenu: [
          { role: "reload" },
          { role: "forceReload" },
          { role: "toggleDevTools" },
          { type: "separator" },
          { role: "resetZoom" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          { type: "separator" },
          { role: "togglefullscreen" },
        ],
      },
      {
        label: "Window",
        submenu: [
          { role: "minimize" },
          { role: "zoom" },
          { type: "separator" },
          { role: "front" },
          { type: "separator" },
          { role: "window" },
        ],
      },
      {
        role: "help",
        submenu: [
          {
            label: "StrawVerse GitHub",
            click: async () => {
              await shell.openExternal(
                "https://github.com/TheYogMehta/StrawVerse",
              );
            },
          },
          {
            label: "Discord Community",
            click: async () => {
              await shell.openExternal("https://discord.gg/PzfUBgQ2gt");
            },
          },
        ],
      },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  } else if (app.isPackaged) {
    Menu.setApplicationMenu(null);
  }

  global.updatePowerSaveBlocker();
};

let powerSaveBlockerId = null;

global.updatePowerSaveBlocker = () => {
  try {
    const queueLength = global.getQueueNumber ? global.getQueueNumber() : 0;
    if (queueLength > 0) {
      if (
        powerSaveBlockerId === null ||
        !powerSaveBlocker.isStarted(powerSaveBlockerId)
      ) {
        powerSaveBlockerId = powerSaveBlocker.start("prevent-app-suspension");
        logger.info(
          `Power save blocker active: ${powerSaveBlocker.isStarted(powerSaveBlockerId)}`,
        );
      }
    } else {
      if (
        powerSaveBlockerId !== null &&
        powerSaveBlocker.isStarted(powerSaveBlockerId)
      ) {
        powerSaveBlocker.stop(powerSaveBlockerId);
        logger.info("Power save blocker stopped.");
        powerSaveBlockerId = null;
      }
    }
  } catch (err) {
    logger.error("Failed to update power save blocker: " + err.message);
  }
};

// Electron grants every permission by default; keep that, except the microphone and camera.
function limitMediaPermissions(ses) {
  ses.setPermissionRequestHandler((wc, permission, callback, details) =>
    callback(
      permission !== "media" ||
        mediaAllowed(details.requestingUrl, details.mediaTypes, global.PORT),
    ),
  );
  ses.setPermissionCheckHandler(
    (wc, permission, requestingOrigin, details) =>
      permission !== "media" ||
      mediaAllowed(requestingOrigin, [details.mediaType], global.PORT),
  );
}

app.whenReady().then(async () => {
  appIcon.init(getUserDataPath());
  const PORT = 9545;
  global.PORT = PORT;
  limitMediaPermissions(session.defaultSession);
  limitMediaPermissions(session.fromPartition("persist:scrapper"));
  await new Promise((resolve) => {
    const server = appExpress.listen(PORT, "0.0.0.0", () => {
      resolve();
    });
    server.keepAliveTimeout = 65000;
    server.headersTimeout = 66000;
    server.on("error", (err) => {
      logger.error(
        `Express server failed to listen on port ${PORT}: ${err.message}`,
      );
      resolve();
    });
  });

  await patchModulePaths();
  await SettingsLoad();
  await loadSavedWindowBounds();
  try {
    const { AniListLoadSession } = require(
      path.join(backendDir, "utils", "anilist"),
    );
    const { MangaBakaLoadSession } = require(
      path.join(backendDir, "utils", "mangabaka"),
    );
    AniListLoadSession().catch(() => {});
    MangaBakaLoadSession().catch(() => {});
  } catch (_) {}
  runStartupCleanup();
  createWindow();
  await loadQueue();
  global.updatePowerSaveBlocker();

  await loadAllScrapers();

  setTimeout(() => {
    checkForMappingUpdates().catch((err) => {
      logger.error(
        `[databaseUpdater] Error during startup database updates: ${err.message}`,
      );
    });
  }, 1500);
  globalShortcut.register("CommandOrControl+Shift+I", () => {});
  app.on("activate", showMainWindow);

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin" && !inBackground) {
      app.quit();
    }
  });

  registerLinuxProtocol();
  app.setAsDefaultProtocolClient("strawverse");

  const urlArg = process.argv.find((arg) => {
    const cleanArg = arg.replace(/^['"]|['"]$/g, "");
    return cleanArg.startsWith("strawverse://");
  });
  if (urlArg) {
    handleCustomProtocolUrl(urlArg);
  }

  protocol.handle("strawverse", async (request) => {
    handleCustomProtocolUrl(request.url);
  });

  if (app.isPackaged) {
    autoUpdater.checkForUpdatesAndNotify().catch((err) => {
      logger.warn(
        `[AutoUpdater] Startup update check failed: ${err?.message || err}`,
      );
    });
  }

  try {
    continuousExecution();
  } catch (err) {
    logger.error(`Error message: ${err.message}`);
    logger.error(`Stack trace: ${err.stack}`);
  }
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  terminateFfmpeg().catch(() => {});
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.once(sig, () => {
    subGenerator.dispose();
    terminateFfmpeg().catch(() => {});
  });
}

// AutoUpdater
autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = true;

autoUpdater.on("checking-for-update", () => {
  logger.info("Checking for updates...");
});

autoUpdater.on("update-not-available", () => {
  logger.info("No updates available");
  if (global.win) {
    global.win.webContents.send("update-not-available");
  }
});

autoUpdater.on("update-available", (info) => {
  logger.info("Update available: " + (info?.version || "unknown"));
  if (global.win) {
    global.win.webContents.send("update-available", {
      version: info?.version,
      releaseNotes: info?.releaseNotes,
    });
  }
});

autoUpdater.on("download-progress", (progress) => {
  if (global.win) {
    global.win.webContents.send("update-download-progress", {
      percent: Math.round(progress.percent),
      transferred: progress.transferred,
      total: progress.total,
      bytesPerSecond: progress.bytesPerSecond,
    });
  }
});

autoUpdater.on("error", (err) => {
  const errMsg = err?.message || String(err || "Unknown error");
  const isCodeSignError =
    process.platform === "darwin" &&
    (errMsg.includes("Code signature") ||
      err?.domain === "SQRLCodeSignatureErrorDomain" ||
      errMsg.includes("SQRLCodeSignatureErrorDomain"));
  const isOfflineError =
    errMsg.includes("ERR_INTERNET_DISCONNECTED") ||
    errMsg.includes("ERR_NETWORK_CHANGED") ||
    errMsg.includes("ERR_NAME_NOT_RESOLVED") ||
    errMsg.includes("ENOTFOUND") ||
    errMsg.includes("ETIMEDOUT");

  if (isCodeSignError) {
    logger.warn(
      "[AutoUpdater] macOS code signature verification failed (application is distributed unsigned). Direct download is recommended.",
    );
  } else if (isOfflineError) {
    logger.warn(`[AutoUpdater] Update check skipped (offline/network error): ${errMsg}`);
  } else {
    logger.error("Error checking for updates:", err);
  }

  if (global.win) {
    global.win.webContents.send("update-error", {
      message: isCodeSignError
        ? "Auto-update failed due to macOS code signature verification (unsigned build). Please download the latest DMG release from GitHub."
        : errMsg,
      isCodeSignError: Boolean(isCodeSignError),
      releaseUrl: "https://github.com/TheYogMehta/StrawVerse/releases/latest",
    });
  }
});

autoUpdater.on("update-downloaded", () => {
  logger.info("Update downloaded.");
  if (global.win) {
    global.win.webContents.send("update-downloaded");
  }
});

ipcMain.handle("check-for-update", async () => {
  if (!app.isPackaged) {
    return new Promise((resolve) => {
      setTimeout(() => {
        if (global.win) {
          global.win.webContents.send("update-not-available");
        }
        resolve({ success: true });
      }, 1500);
    });
  }
  try {
    const result = await autoUpdater.checkForUpdates();
    if (!result) {
      // e.g. Linux non-AppImage build where electron-updater returns null without emitting events
      try {
        const axios = require("axios");
        const relRes = await axios.get(
          "https://api.github.com/repos/TheYogMehta/StrawVerse/releases/latest",
          { timeout: 8000 },
        );
        const latestTag = (relRes.data?.tag_name || "").replace(/^v/, "");
        const currentVer = app.getVersion();
        const isNewer =
          latestTag &&
          latestTag !== currentVer &&
          latestTag.localeCompare(currentVer, undefined, { numeric: true }) > 0;
        if (global.win) {
          if (isNewer) {
            global.win.webContents.send("update-available", {
              version: latestTag,
            });
          } else {
            global.win.webContents.send("update-not-available");
          }
        }
        return {
          success: true,
          version: latestTag || currentVer,
          fallback: true,
        };
      } catch (fbErr) {
        if (global.win) {
          global.win.webContents.send("update-error", {
            message:
              fbErr.message || "Update check unavailable for this build.",
          });
        }
        return { success: false, error: fbErr.message };
      }
    }
    return { success: true, version: result?.updateInfo?.version };
  } catch (err) {
    if (global.win) {
      global.win.webContents.send("update-error", {
        message: err.message,
      });
    }
    return { success: false, error: err.message };
  }
});

ipcMain.handle("download-update", async () => {
  try {
    await autoUpdater.downloadUpdate();
    return { success: true };
  } catch (err) {
    if (process.platform === "linux" && !process.env.APPIMAGE) {
      shell.openExternal(
        "https://github.com/TheYogMehta/StrawVerse/releases/latest",
      );
    }
    return { success: false, error: err.message };
  }
});

ipcMain.handle("get-app-icon", () => appIcon.customDataUrl());

ipcMain.handle("set-app-icon", (event, dataUrl) => {
  try {
    if (dataUrl) appIcon.saveCustom(dataUrl);
    else appIcon.removeCustom();
    appIcon.applyEverywhere({ win: global.win, tray });
    return { ok: true };
  } catch (err) {
    logger.error(`Failed to set the app icon: ${err.message}`);
    return { ok: false, error: err.message };
  }
});

ipcMain.handle("install-update", () => {
  quitting = true; // the updater closes the windows before it quits
  autoUpdater.quitAndInstall();
});

ipcMain.handle("get-app-version", () => {
  return app.getVersion();
});

ipcMain.handle(
  "open-local-path",
  async (event, targetPath, openFolder = false) => {
    try {
      if (!targetPath || !fs.existsSync(targetPath)) {
        return { success: false, error: "Path does not exist" };
      }
      const isDir = fs.statSync(targetPath).isDirectory();
      if (openFolder || isDir) {
        if (isDir) {
          const err = await shell.openPath(targetPath);
          return { success: !err, error: err };
        } else {
          try {
            const shown = shell.showItemInFolder(targetPath);
            if (!shown && process.platform === "linux") {
              const dir = path.dirname(targetPath);
              await shell.openPath(dir);
            }
          } catch (_) {
            const dir = path.dirname(targetPath);
            await shell.openPath(dir);
          }
          return { success: true };
        }
      } else {
        const err = await shell.openPath(targetPath);
        return { success: !err, error: err };
      }
    } catch (err) {
      return { success: false, error: err.message };
    }
  },
);

ipcMain.handle("play-in-mpv", async (event, options) => {
  const win = BrowserWindow.getFocusedWindow() || global.win;
  if (!win) return { success: false, error: "No focused window found." };
  try {
    await playInMpv(win, options);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle("watch-together-take-link", () => {
  const link = pendingWatchTogetherLink;
  pendingWatchTogetherLink = null;
  return link;
});

ipcMain.handle("watch-together-has-provider", (event, type, provider) =>
  hasProvider(
    type === "Movies" ? global.Movies_providers : global.Anime_providers,
    provider,
  ),
);

ipcMain.on("watch-together-in-room", (event, inRoom) => {
  watchTogetherInRoom = inRoom === true;
  global.watchTogetherInRoom = watchTogetherInRoom;
  if (!watchTogetherInRoom) global.watchTogetherSpeed = null;
});

// Not logged: these carry chat text and playback times.
ipcMain.handle("watch-together-mpv", (event, action) => {
  const client = global.activeMpvClient;
  if (!client || client.destroyed) return { success: false };
  const commands = mpvCommandsFor(action);
  // The host's speed isn't saved as this person's own default speed.
  if (commands.length && action.op === "speed")
    global.watchTogetherSpeed = action.value;
  for (const command of commands) {
    client.write(JSON.stringify({ command }) + "\n");
  }
  return { success: true };
});

ipcMain.handle("control-mpv", (event, command, args) => {
  if (command === "quit") {
    const procToKill = global.activeMpvProcess;
    const clientToDestroy = global.activeMpvClient;
    if (clientToDestroy && !clientToDestroy.destroyed) {
      try {
        clientToDestroy.write(JSON.stringify({ command: ["quit"] }) + "\n");
      } catch (err) {}
    }
    setTimeout(() => {
      if (procToKill && !procToKill.killed) {
        try {
          procToKill.kill("SIGKILL");
        } catch (_) {}
      }
      if (clientToDestroy && !clientToDestroy.destroyed) {
        try {
          clientToDestroy.destroy();
        } catch (_) {}
      }
      if (global.activeMpvProcess === procToKill) {
        global.activeMpvProcess = null;
      }
      if (global.activeMpvClient === clientToDestroy) {
        global.activeMpvClient = null;
      }
      if (global.activeMpvSession) {
        global.activeMpvSession = null;
      }
    }, 150);
    return { success: true };
  }

  if (global.activeMpvClient && !global.activeMpvClient.destroyed) {
    try {
      let finalArgs = [...args];
      if (
        command === "loadfile" &&
        finalArgs[0] &&
        typeof finalArgs[0] === "string" &&
        finalArgs[0].startsWith("http")
      ) {
        finalArgs[0] = toProxyUrl(finalArgs[0]);
      }
      logger.info(
        `[MPV Control IPC] Writing command: ${command} with args: ${JSON.stringify(finalArgs)}`,
      );
      const payload =
        JSON.stringify({ command: [command, ...finalArgs] }) + "\n";
      global.activeMpvClient.write(payload);
      return { success: true };
    } catch (err) {
      logger.error(
        `[MPV Control IPC] Failed to write command ${command}: ${err.message}`,
      );
      return { success: false, error: err.message };
    }
  }
  return { success: false, error: "MPV player is not active." };
});

// Register Linux protocol handler dynamically (for AppImage and system integration)
function registerLinuxProtocol() {
  if (process.platform !== "linux") return;
  // We only register the custom protocol handler desktop file if the app is packaged
  if (!app.isPackaged) return;

  try {
    const desktopDir = path.join(os.homedir(), ".local/share/applications");
    if (!fs.existsSync(desktopDir)) {
      fs.mkdirSync(desktopDir, { recursive: true });
    }

    const desktopFilePath = path.join(desktopDir, "strawverse.desktop");

    // Use the AppImage path if available, fallback to execPath
    const execPath = process.env.APPIMAGE || process.execPath;

    // Copy icon to user local icons path for persistence
    const localIconDir = path.join(
      os.homedir(),
      ".local/share/icons/hicolor/256x256/apps",
    );
    const localIconPath = path.join(localIconDir, "strawverse.png");
    const sourceIconPath = appIcon.pngPath();

    let useIconName = "strawverse";
    if (fs.existsSync(sourceIconPath)) {
      try {
        if (!fs.existsSync(localIconDir)) {
          fs.mkdirSync(localIconDir, { recursive: true });
        }
        fs.copyFileSync(sourceIconPath, localIconPath);
      } catch (iconErr) {
        logger.error(`[Protocol] Failed to copy icon: ${iconErr.message}`);
        useIconName = sourceIconPath;
      }
    }

    const desktopContent = `[Desktop Entry]
Name=strawverse
Exec="${execPath}" --no-sandbox %U
Terminal=false
Type=Application
Icon=${useIconName}
StartupWMClass=strawverse
X-AppImage-Version=${app.getVersion()}
Comment=Download anime in batches & its fast :3
MimeType=x-scheme-handler/strawverse;
Categories=Utility;
`;

    let shouldWrite = true;
    if (fs.existsSync(desktopFilePath)) {
      const existingContent = fs.readFileSync(desktopFilePath, "utf8");
      if (existingContent === desktopContent) {
        shouldWrite = false;
      }
    }

    if (shouldWrite) {
      fs.writeFileSync(desktopFilePath, desktopContent, "utf8");
      fs.chmodSync(desktopFilePath, "755");
      logger.info(`[Protocol] Registered desktop entry at ${desktopFilePath}`);

      exec(
        `xdg-mime default strawverse.desktop x-scheme-handler/strawverse`,
        (error, stdout, stderr) => {
          if (error) {
            logger.error(`[Protocol] xdg-mime failed: ${error.message}`);
          } else {
            logger.info(
              `[Protocol] Registered strawverse scheme handler via xdg-mime`,
            );
          }
        },
      );
    }
  } catch (err) {
    logger.error(
      `[Protocol] Failed to register custom protocol on Linux: ${err.message}`,
    );
  }
}

// Cache of recently processed protocol codes to prevent duplicate invocations (e.g. on macOS)
const processedProtocolCodes = new Map();

// handle custom protocol - only works in packaged version
function handleCustomProtocolUrl(urlStr) {
  const cleanUrlStr = urlStr.replace(/^['"]|['"]$/g, "");
  logger.info(
    "[Protocol] handleCustomProtocolUrl called with: " +
      redactProtocolUrl(cleanUrlStr),
  );
  try {
    const url = new URL(cleanUrlStr);
    if (url.hostname === "watch-together") {
      // The renderer reads and checks the link; it can be waiting for the window to load.
      pendingWatchTogetherLink = cleanUrlStr;
      if (inBackground || (global.win && !global.win.isDestroyed())) {
        showMainWindow();
      }
      if (global.win && !global.win.isDestroyed()) {
        global.win.webContents.send("watch-together-link");
      }
      return;
    }
    if (url.hostname === "sync") {
      const syncKey = (url.searchParams.get("key") || "").trim();
      if (syncKey) {
        fetch(`http://localhost:${global.PORT}/api/cloud-sync/recover`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-strawverse-app-token": APP_ACCESS_TOKEN,
          },
          body: JSON.stringify({ syncKey }),
        })
          .then((res) => {
            logger.info(`[Protocol] Cloud sync link status: ${res.status}`);
            if (res.ok && global.win) {
              global.win.webContents.send("cloud-sync-linked", { ok: true });
            }
          })
          .catch((err) => {
            logger.error(`[Protocol] Cloud sync link failed: ${err.message}`);
          });
        if (global.win) {
          if (global.win.isMinimized()) global.win.restore();
          global.win.focus();
        }
      }
      return;
    }
    if (url.hostname === "anilist") {
      const hashParams = new URLSearchParams(
        String(url.hash || "").replace(/^#/, ""),
      );
      const token =
        hashParams.get("access_token") ||
        url.searchParams.get("access_token") ||
        url.searchParams.get("token");
      if (token) {
        fetch(`http://localhost:${global.PORT}/api/anilist/token-callback`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-strawverse-app-token": APP_ACCESS_TOKEN,
          },
          body: JSON.stringify({ access_token: token }),
        })
          .then((res) => {
            logger.info(`[Protocol] AniList callback status: ${res.status}`);
          })
          .catch((err) => {
            logger.error(`[Protocol] AniList callback failed: ${err.message}`);
          });
        if (global.win) {
          if (global.win.isMinimized()) global.win.restore();
          global.win.focus();
        }
      }
      return;
    }

    if (url.hostname === "mangabaka") {
      const code = url.searchParams.get("code");
      if (code) {
        const now = Date.now();
        for (const [c, timestamp] of processedProtocolCodes.entries()) {
          if (now - timestamp > 30000) processedProtocolCodes.delete(c);
        }
        if (processedProtocolCodes.has(`mb:${code}`)) return;
        processedProtocolCodes.set(`mb:${code}`, now);

        const cbUrl = `http://localhost:${global.PORT}/mangabaka/callback?code=${encodeURIComponent(code)}`;
        fetch(cbUrl)
          .then((res) => {
            logger.info(`[Protocol] MangaBaka callback status: ${res.status}`);
          })
          .catch((err) => {
            logger.error(
              `[Protocol] MangaBaka callback failed: ${err.message}`,
            );
          });
        if (global.win) {
          if (global.win.isMinimized()) global.win.restore();
          global.win.focus();
        }
      }
      return;
    }

    const code = url.searchParams.get("code");
    logger.info("[Protocol] Parsed code: " + code);
    if (code) {
      const now = Date.now();
      for (const [c, timestamp] of processedProtocolCodes.entries()) {
        if (now - timestamp > 30000) processedProtocolCodes.delete(c);
      }
      if (processedProtocolCodes.has(code)) {
        logger.info(
          "[Protocol] Skipping duplicate callback request for code: " +
            code.substring(0, 10) +
            "...",
        );
        return;
      }
      processedProtocolCodes.set(code, now);

      const callbackUrl = `http://localhost:${global.PORT}/mal/callback?code=${code}`;
      logger.info(
        "[Protocol] Triggering background callback request: " + callbackUrl,
      );

      fetch(callbackUrl)
        .then((res) => {
          logger.info(
            "[Protocol] Background MAL callback request completed with status: " +
              res.status,
          );
        })
        .catch((err) => {
          logger.error(
            "[Protocol] Background MAL callback request failed: " + err.message,
          );
        });

      if (global.win) {
        if (global.win.isMinimized()) global.win.restore();
        global.win.focus();
      }
    } else {
      logger.warn("[Protocol] No code parameter found in URL!");
    }
  } catch (e) {
    logger.error(
      "[Protocol] Failed to parse custom protocol URL: " +
        redactProtocolUrl(cleanUrlStr) +
        " Error: " +
        e.message,
    );
  }
}
