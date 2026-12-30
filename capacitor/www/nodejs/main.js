if (typeof globalThis.Intl === "undefined" || typeof Intl === "undefined") {
  const _LF = class {
    constructor() {}
    format(l = []) {
      return Array.isArray(l) ? l.join(", ") : String(l);
    }
    formatToParts(l = []) {
      return (Array.isArray(l) ? l : [l]).map((v) => ({
        type: "element",
        value: String(v),
      }));
    }
  };
  const _DTF = class {
    constructor() {}
    format(d = new Date()) {
      return new Date(d).toISOString();
    }
  };
  const _NF = class {
    constructor() {}
    format(n = 0) {
      return String(n);
    }
  };
  const _PR = class {
    constructor() {}
    select(n = 0) {
      return n === 1 ? "one" : "other";
    }
  };
  const _RTF = class {
    constructor() {}
    format(v, u) {
      return `${v} ${u}`;
    }
  };
  const _Col = class {
    constructor() {}
    compare(a, b) {
      return String(a).localeCompare(String(b));
    }
  };
  const _Intl = {
    ListFormat: _LF,
    DateTimeFormat: _DTF,
    NumberFormat: _NF,
    PluralRules: _PR,
    RelativeTimeFormat: _RTF,
    Collator: _Col,
    getCanonicalLocales: (l) => (Array.isArray(l) ? l : [l].filter(Boolean)),
  };
  globalThis.Intl = _Intl;
  if (typeof global !== "undefined") global.Intl = _Intl;
}

const isIOS = process.platform === "ios";
let iosServerReady = false;
// nodejs-mobile on iOS has no WebAssembly, which Node's own fetch (undici) needs.
if (isIOS && typeof WebAssembly === "undefined") {
  require("../nodejs-ios/fetch-shim").installFetch(globalThis);
}

// iOS: until the server is up, a crash goes to the start page as boot-error. The bridge is
// required here rather than read from `channel`, so this works even if main.js threw before that.
function sendIosBootError(err) {
  try {
    require("bridge").channel.send("boot-error", {
      message: String(err?.message || err),
    });
  } catch (_) {}
}

if (!process.env.NODEJS_MOBILE_DATA_DIR && process.env.DATADIR) {
  process.env.NODEJS_MOBILE_DATA_DIR = process.env.DATADIR;
}

if (typeof global.File === "undefined") {
  const { Blob } = require("buffer");
  global.File = class File extends Blob {
    constructor(parts, filename, options = {}) {
      super(parts, options);
      this.name = filename;
      this.lastModified = options.lastModified || Date.now();
    }
  };
}

const Module = require("module");
const path = require("path");
const fs = require("fs");
const os = require("os");
if (!isIOS) os.homedir = () => "/data/data/app.strawverse.android/files";
// iOS has no ffmpeg: downloads remux in JS (backend/utils/ffmpeg/remux.js), in a worker thread.
// bundle-backend.mjs --ios writes the worker's bundle next to main.bundle.js.
if (isIOS) {
  global.__strawverseJsRemux =
    require("../nodejs-ios/js-remux-worker").createJsRemuxHook(
      path.join(__dirname, "js-remux-worker.bundle.js"),
    );
}

process.on("uncaughtException", (err) => {
  if (err && (err.code === "EIO" || err.code === "EPIPE")) return;
  console.error(
    "[android-node fatal] UncaughtException:",
    err?.stack || err?.message || err,
  );
  if (isIOS && !iosServerReady) sendIosBootError(err);
});

process.on("unhandledRejection", (reason) => {
  console.error(
    "[android-node fatal] UnhandledRejection:",
    reason?.stack || reason?.message || reason,
  );
});
const cheerio = require("cheerio");
const axios = require("axios");
const got = require("got");
const PORT = 9545;
global.PORT = PORT;
// iOS: 127.0.0.1 only; Android: 0.0.0.0 (nodejs-ios/listen-host.js)
const LISTEN_HOST = require("../nodejs-ios/listen-host").listenHost();

const sseClients = new Set();
let pendingBypassRequest = null;
// iOS: when each domain's verification sheet was last closed; the waits for its cookie end then
const cfCancelledAt = new Map();
const activeBypasses = new Map();
let PageHistory = [];
global.pendingRequests = new Map();

function broadcast(channel, data) {
  const payload = `data: ${JSON.stringify({ channel, data })}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch (_) {
      sseClients.delete(res);
    }
  }
}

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

  try {
    broadcast(channel, payload);
  } catch (err) {
    console.error(
      `[Android IPC Broadcast Error] Channel ${channel}:`,
      err.message,
    );
  }

  if (typeof global.__sendToNative === "function") {
    try {
      global.__sendToNative(channel, payload);
    } catch (_) {}
  }
};

function normalizeHostname(value) {
  if (!value) return "";
  return value.startsWith("www.") ? value.slice(4) : value;
}

// iOS: within a minute of a domain's passed check, a challenged request opens no new sheet: it is retried once
// with the new clearance, or fails with a clear error (nodejs-ios/cf-route.js). The first error per check shows
// as a toast in the GUI (App.jsx).
const cfRoute = isIOS ? require("../nodejs-ios/cf-route") : null;
const cfGuard = isIOS ? cfRoute.createVerificationGuard() : null;
function cfVerdict(config) {
  let domain;
  try {
    domain = normalizeHostname(new URL(config.url).hostname).toLowerCase();
  } catch (_) {
    return "sheet";
  }
  const error = cfGuard.decide(domain, {
    retried: !!config._retry,
    cookie: cfRoute.cookieHeader(config.headers),
  });
  if (!(error instanceof Error)) return error;
  console.log("[ios] Cloudflare: still blocked after the check");
  if (error.notify)
    broadcast("mal-sync-notification", {
      title: "Verification",
      body: error.message,
      icon: "error",
    });
  return error;
}

const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === "cheerio" || request === "axios" || request === "got") {
    return request;
  }
  return originalResolve.call(this, request, ...rest);
};

const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "cheerio") return cheerio;
  if (request === "axios") return axios;
  if (request === "got") return got;
  return originalLoad.call(this, request, ...rest);
};

let channel = null;
let getDataPath = null;
try {
  ({ channel, getDataPath } = require("bridge"));
} catch (_) {
  channel = null;
}
// iOS: the app container's home isn't writable; the data folder is.
if (isIOS && getDataPath) os.homedir = getDataPath;

function applyDefaultPaths() {
  let base = null;
  if (getDataPath) {
    try {
      base = getDataPath();
    } catch (_) {}
  }
  if (!base || base === "/" || base === "/data") {
    base = path.resolve(__dirname, "..", "..");
  }

  if (!process.env.STRAWVERSE_DATA_DIR) {
    process.env.STRAWVERSE_DATA_DIR = path.join(base, "userData");
  }
  if (!process.env.STRAWVERSE_DOWNLOADS_DIR) {
    process.env.STRAWVERSE_DOWNLOADS_DIR = path.join(base, "Downloads");
  }
  if (!process.env.STRAWVERSE_TEMP_DIR) {
    process.env.STRAWVERSE_TEMP_DIR = os.tmpdir() || path.join(base, "tmp");
  }
  if (!process.env.STRAWVERSE_APP_VERSION) {
    process.env.STRAWVERSE_APP_VERSION = readOwnVersion();
  }

  const defaultDownloads = path.join(base, "Downloads");
  try {
    fs.mkdirSync(defaultDownloads, { recursive: true });
  } catch (_) {}

  try {
    fs.mkdirSync(process.env.STRAWVERSE_DATA_DIR, { recursive: true });
    fs.mkdirSync(process.env.STRAWVERSE_DOWNLOADS_DIR, { recursive: true });
  } catch (_) {}
}

function readOwnVersion() {
  // The app's own package.json is the one a release bumps; the backend's helper reads the repo root's, which lags
  try {
    const pkg = require("./package.json");
    if (pkg?.version) return pkg.version;
  } catch (_) {}
  try {
    const {
      getCurrentAppVersion,
    } = require("../../../backend/utils/constants");
    const v = getCurrentAppVersion();
    if (v && v !== "0.0.0" && v !== "1.0.0") return v;
  } catch (_) {}
  try {
    const rootPkg = require("../../../package.json");
    if (rootPkg?.version) return rootPkg.version;
  } catch (_) {}
  return "11.0.4";
}

let booted = false;

async function boot() {
  if (booted) return;
  booted = true;

  applyDefaultPaths();
  process.env.PLATFORM = isIOS ? "ios" : "android";

  // Android's native side follows these events (download foreground service); iOS has no use for them.
  if (!isIOS) {
    global.__sendToNative = (channelName, data) => {
      broadcast(channelName, data);
      if (channel) channel.send(channelName, data);
    };
  }

  global.PORT = PORT;

  const bundledModules = {};
  try {
    const cheerio = require("cheerio");
    bundledModules["cheerio"] = cheerio.default || cheerio;
  } catch (_) {}
  try {
    const axios = require("axios");
    bundledModules["axios"] = axios.default || axios;
  } catch (_) {}

  if (Object.keys(bundledModules).length > 0) {
    const origLoad = Module._load;
    Module._load = function (request, parent, isMain) {
      if (bundledModules[request]) return bundledModules[request];
      return origLoad.call(this, request, parent, isMain);
    };
  }

  const { logger } = require("../../../backend/utils/AppLogger");
  logger.info(
    isIOS
      ? "[ios] Booting StrawVerse backend (sqlite backend: Swift bridge)"
      : "[android] Booting StrawVerse backend (sqlite backend: native Java bridge)",
  );

  const { initDatabase, run } = require("../../../backend/utils/db");
  await initDatabase();
  logger.info(
    isIOS
      ? "[ios] Database initialized via Swift bridge"
      : "[android] Database initialized via Java bridge",
  );

  try {
    await run(
      "DELETE FROM cookie WHERE name = 'user_agent' OR name = 'client_hints'",
    );
    logger.info(
      "[android] Cleared stale User-Agent and Client Hints from database",
    );
  } catch (dbCleanupErr) {
    logger.error(
      "[android] Failed to clear stale cookies on startup: " +
        dbCleanupErr.message,
    );
  }

  try {
    const proxyHeaders = require("../../../backend/utils/proxyHeaders");
    await proxyHeaders.initCache();
  } catch (cacheInitErr) {
    logger.error(
      "[android] Failed to initialize proxy headers cache: " +
        cacheInitErr.message,
    );
  }

  try {
    const axios = require("axios");
    // axios v1 exposes defaults.adapter as a list of adapter names, not a
    // callable function. Resolve it to a real adapter function so we can
    // invoke it directly for requests that bypass the native bridge.
    const defaultAdapter =
      typeof axios.getAdapter === "function"
        ? axios.getAdapter(axios.defaults.adapter)
        : axios.defaults.adapter;

    global.pendingRequests = new Map();
    let nativeRequestCounter = 0;
    const cancellationError = () => {
      const error = new Error(
        "Native request cancelled because the active view changed",
      );
      error.code = "NATIVE_REQUEST_CANCELLED";
      return error;
    };

    global.cancelNativeRequests = () => {
      const error = cancellationError();
      const cancelableIds = [];
      for (const [requestId, entry] of global.pendingRequests.entries()) {
        if (entry.background) continue;
        cancelableIds.push(requestId);
      }
      if (cancelableIds.length > 0) {
        broadcast("native-cancel", { requestIds: cancelableIds });
      }
      for (const requestId of cancelableIds) {
        global.pendingRequests.get(requestId)?.reject(error);
      }
      return cancelableIds.length;
    };

    global.sendNativeRequest = (config) =>
      new Promise((resolve, reject) => {
        if (sseClients.size === 0) {
          return reject(new Error("SSE bridge unattached"));
        }
        const requestId = ++nativeRequestCounter;
        let settled = false;
        const finish = (callback, value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          global.pendingRequests.delete(requestId);
          callback(value);
        };
        const reqTimeout = config.bridgeTimeout || 10000;
        const timeout = setTimeout(() => {
          broadcast("native-cancel", { requestIds: [requestId] });
          finish(
            reject,
            new Error(
              // iOS: the URL may hold the user's search
              isIOS
                ? "Native request timeout"
                : `Native request timeout for ${config.url}`,
            ),
          );
        }, reqTimeout);

        global.pendingRequests.set(requestId, {
          resolve: (response) => finish(resolve, response),
          reject: (error) => finish(reject, error),
          background: !!config._background,
        });

        broadcast("native-request", {
          requestId,
          url: config.url,
          method: config.method || "GET",
          headers: config.headers || {},
          body: config.data || null,
        });
      });

    // iOS: only Cloudflare hosts take this path (nativeAxiosAdapter, nodejs-ios/cf-route.js)

    if (channel) {
      channel.addListener("native-response", (data) => {
        if (!data || typeof data.requestId === "undefined") return;
        const reqIdNum = Number(data.requestId);
        const pending =
          global.pendingRequests.get(data.requestId) ||
          global.pendingRequests.get(reqIdNum);
        if (pending) {
          if (data.success) {
            pending.resolve(data.response);
          } else {
            pending.reject(new Error(data.error || "Unknown bridge error"));
          }
        }
      });
    }

    const nativeAxiosAdapter = async (config) => {
      if (
        !config.url ||
        (!config.url.startsWith("http://") &&
          !config.url.startsWith("https://"))
      ) {
        return defaultAdapter(config);
      }
      // iOS: through the app with the verification sheet's cookies, or from Node; the app gets the whole URL
      if (isIOS) {
        const url = axios.getUri(config);
        const decision = cfRoute.iosDecision(
          { ...config, url },
          {
            bridgeAttached: sseClients.size > 0,
            background: !!global.__isBackgroundDownload?.(),
          },
        );
        const routeLine = cfRoute.routeLine({ ...config, url }, decision);
        if (routeLine) console.log(routeLine);
        if (decision.route !== "native") return defaultAdapter(config);
        config.url = url;
        config.params = undefined;
      }
      if (
        (config.strawverseDirectHttp === true ||
          global.__isBackgroundDownload?.() ||
          config.responseType === "stream") &&
        config._forceNativeBridge !== true
      ) {
        return defaultAdapter(config);
      }
      if (global.sendNativeRequest) {
        try {
          if (global.__isBackgroundDownload?.()) {
            config._background = true;
          }
          const res = await global.sendNativeRequest(config);

          const parsedHeaders = {};
          if (res.headers) {
            for (const [key, val] of Object.entries(res.headers)) {
              parsedHeaders[key.toLowerCase()] = val;
            }
          }

          let responseData = res.data;
          if (res.isBase64) {
            const buf = Buffer.from(responseData, "base64");
            if (config.responseType === "arraybuffer") {
              responseData = buf;
            } else {
              responseData = buf.toString("utf-8");
              if (typeof responseData === "string") {
                try {
                  responseData = JSON.parse(responseData);
                } catch (e) {}
              }
            }
          } else if (typeof responseData === "string") {
            try {
              responseData = JSON.parse(responseData);
            } catch (e) {}
          }

          const axiosResponse = {
            data: responseData,
            status: res.status,
            statusText: "",
            headers: parsedHeaders,
            config: config,
            request: {},
          };
          if (isIOS) {
            axiosResponse.strawverseNative = true;
            axiosResponse.strawverseVia = res.via;
            const answerLine = cfRoute.answerLine(
              config,
              {
                status: res.status,
                headers: parsedHeaders,
                protocol: res.protocol,
                clearanceFromSheet: res.clearanceFromSheet,
                via: res.via,
                browser: res.browser,
              },
              isCloudflareChallenge(axiosResponse),
            );
            if (answerLine) console.log(answerLine);
          }

          if (res.status >= 200 && res.status < 300) {
            return axiosResponse;
          } else {
            const error = new Error(
              `Request failed with status code ${res.status}`,
            );
            error.response = axiosResponse;
            error.config = config;
            throw error;
          }
        } catch (err) {
          if (isIOS) {
            if (!err.response)
              console.warn("[ios] Native request failed, sending it from Node");
            return cfRoute.afterNativeFailure(err, () =>
              defaultAdapter(config),
            );
          }
          console.warn(
            `[nativeAxiosAdapter] Native request failed for ${config.url} (${err.message}). Falling back to Node default HTTP adapter...`,
          );
          try {
            return await defaultAdapter(config);
          } catch (fallbackErr) {
            throw err;
          }
        }
      }
      return defaultAdapter(config);
    };

    global.axios = axios.create({
      timeout: 20000,
      adapter: nativeAxiosAdapter,
    });
    const { getHeaders } = require("../../../backend/utils/proxyHeaders");
    global.axios.interceptors.request.use(
      async (config) => {
        const headers = getHeaders(config.url, config.method);
        if (config.headers) {
          if (headers["User-Agent"]) {
            delete config.headers["user-agent"];
            delete config.headers["User-Agent"];
          }
          if (headers["Referer"]) {
            delete config.headers["referer"];
            delete config.headers["Referer"];
          }
          if (headers["Cookie"]) {
            const existingCookie =
              config.headers["cookie"] || config.headers["Cookie"];
            delete config.headers["cookie"];
            delete config.headers["Cookie"];
            if (existingCookie) {
              const existingCookieClean = existingCookie || "";
              if (!existingCookieClean.includes("cf_clearance=")) {
                headers.Cookie = existingCookieClean + "; " + headers.Cookie;
              } else {
                headers.Cookie = existingCookieClean.replace(
                  /cf_clearance=[^;]+/g,
                  headers.Cookie.trim().replace(/;$/, ""),
                );
              }
            }
          }
        }
        config.headers = {
          ...config.headers,
          ...headers,
        };
        return config;
      },
      (error) => Promise.reject(error),
    );

    const {
      isBypassableUrl,
    } = require("../../../backend/utils/extensionRegistry");

    const isCloudflareChallenge = (res) => {
      if (!res) return false;
      const status = res.status;
      if (status !== 403 && status !== 503) return false;
      const server = String(
        res.headers?.["server"] || res.headers?.server || "",
      ).toLowerCase();
      const cfRay = res.headers?.["cf-ray"] || res.headers?.["cf-mitigated"];
      const body = typeof res.data === "string" ? res.data : "";
      if (cfRay || server.includes("cloudflare")) return true;
      if (
        body.includes("cf-browser-verification") ||
        body.includes("challenge-platform") ||
        body.includes("Just a moment...") ||
        body.includes("Cloudflare")
      ) {
        return true;
      }
      return false;
    };

    const shouldBypassUrl = (urlStr, refererStr, res) => {
      if (!urlStr && !refererStr) return false;
      if (isCloudflareChallenge(res)) return true;
      if (
        typeof isBypassableUrl === "function" &&
        isBypassableUrl(urlStr, refererStr)
      ) {
        return true;
      }
      const url = (urlStr || "").toLowerCase();
      const ref = (refererStr || "").toLowerCase();
      return (
        url.includes("animepahe") ||
        url.includes("kwik.cx") ||
        url.includes("anikoto") ||
        url.includes("anineko") ||
        url.includes("allmanga") ||
        url.includes("weebcentral") ||
        url.includes("megaplay") ||
        url.includes("vidplay") ||
        url.includes("vidstream") ||
        url.includes("vidtub") ||
        url.includes("megap.") ||
        ref.includes("anikoto") ||
        ref.includes("animepahe")
      );
    };

    global.axios.interceptors.response.use(
      (response) => response,
      async (error) => {
        const { config, response } = error;
        const reqReferer =
          config?.headers?.Referer ||
          config?.headers?.referer ||
          (config?.headers?.get && config.headers.get("referer")) ||
          "";

        // iOS: challenged within a minute of its check: no new sheet, which would only pass and close again
        if (isIOS && config && isCloudflareChallenge(response)) {
          const verdict = cfVerdict(config);
          if (verdict instanceof Error) return Promise.reject(verdict);
          if (verdict === "retry") {
            // Sent before it had the new clearance: once more with it
            config._retry = true;
            const headers =
              typeof config.headers?.toJSON === "function"
                ? config.headers.toJSON()
                : { ...(config.headers || {}) };
            for (const key of Object.keys(headers)) {
              if (/^(cookie|user-agent)$/i.test(key)) delete headers[key];
            }
            config.headers = {
              ...headers,
              ...getHeaders(config.url, config.method),
            };
            return global.axios(config);
          }
        }

        if (
          response &&
          (response.status === 403 || response.status === 503) &&
          config &&
          !config._retry &&
          global?.cloudflarebypass &&
          shouldBypassUrl(config.url, reqReferer, response)
        ) {
          config._retry = true;
          // iOS: no URLs with queries or cookie headers in the log
          if (isIOS)
            console.log("[ios] Cloudflare challenge: asking for the check");
          if (!isIOS)
            console.log(
              `[android] Cloudflare challenge (status: ${response.status}) for ${config.url}. Retrying with bypass...`,
            );
          if (!isIOS)
            console.log(
              `[android] Initial request headers:`,
              JSON.stringify(config.headers || {}),
            );
          try {
            const referer =
              config.headers?.Referer || config.headers?.referer || "";
            const ua =
              config.headers["User-Agent"] ||
              config.headers["user-agent"] ||
              "";
            await global.cloudflarebypass(config.url, true, referer, ua);
            const newHeaders = getHeaders(config.url, config.method);
            if (!isIOS)
              console.log(
                `[android] Freshly fetched bypass headers:`,
                JSON.stringify(newHeaders),
              );
            const retryHeaders =
              typeof config.headers?.toJSON === "function"
                ? config.headers.toJSON()
                : { ...(config.headers || {}) };
            for (const key of Object.keys(retryHeaders)) {
              const lowerKey = key.toLowerCase();
              if (lowerKey === "cookie" || lowerKey === "user-agent") {
                delete retryHeaders[key];
              }
            }
            config.headers = {
              ...retryHeaders,
              ...newHeaders,
            };
            if (!isIOS)
              console.log(
                `[android] Final retry request headers:`,
                JSON.stringify(config.headers),
              );
            return global.axios(config);
          } catch (bypassErr) {
            return Promise.reject(bypassErr);
          }
        }
        return Promise.reject(error);
      },
    );
  } catch (err) {
    logger.error("[android] failed to initialize global.axios: " + err.message);
  }

  const {
    patchModulePaths,
    SettingsLoad,
    settingfetch,
    loadAllScrapers,
  } = require("../../../backend/utils/settings");

  try {
    await patchModulePaths();
    await SettingsLoad();
    await loadAllScrapers();
    await settingfetch();
  } catch (e) {
    logger.error("[android] settings initialization failed: " + e.message);
  }

  const { queryOne, run: dbRun } = require("../../../backend/utils/db");

  global.cloudflarebypass = async (targetUrl, silent, referer, userAgent) => {
    if (!targetUrl) return;
    const domain = normalizeHostname(new URL(targetUrl).hostname).toLowerCase();
    // iOS: its check passed within the minute; the caller retries with the new clearance (the interceptor decides then)
    if (isIOS && cfGuard.recentlyPassed(domain)) return true;
    if (activeBypasses.has(domain)) return activeBypasses.get(domain);

    const bypassPromise = (async () => {
      const started = Date.now();
      try {
        await dbRun(
          "DELETE FROM cookie WHERE id IN (?, ?) OR ((name IN ('cf_clearance', 'cf_user_agent', 'user_agent') OR name LIKE 'sec-ch-ua%') AND LTRIM(?, '.') = LTRIM(domain, '.'))",
          [`${domain}-cf_clearance`, `${domain}-cf_user_agent`, domain],
        );
        if (global.clearCookieCache) global.clearCookieCache(domain);
      } catch (e) {
        console.error("[main] Failed to clear stale cookies:", e.message);
      }

      const request = { url: targetUrl, userAgent, referer };
      pendingBypassRequest = request;
      broadcast("cf-bypass-request", request);

      try {
        for (let i = 0; i < 120; i++) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          if (isIOS && (cfCancelledAt.get(domain) || 0) >= started)
            throw new Error("Cloudflare verification cancelled");
          const row = await queryOne(
            "SELECT value FROM cookie WHERE id = ? OR (name = 'cf_clearance' AND LTRIM(?, '.') = LTRIM(domain, '.')) ORDER BY CAST(expirationDate AS REAL) DESC LIMIT 1",
            [`${domain}-cf_clearance`, domain],
          );
          if (row?.value) {
            try {
              const proxyHeaders = require("../../../backend/utils/proxyHeaders");
              if (
                proxyHeaders &&
                typeof proxyHeaders.initCache === "function"
              ) {
                await proxyHeaders.initCache().catch(() => {});
              }
            } catch (_) {}
            return true;
          }
        }
        throw new Error("Cloudflare bypass timeout");
      } finally {
        if (pendingBypassRequest === request) pendingBypassRequest = null;
      }
    })();

    activeBypasses.set(domain, bypassPromise);
    try {
      return await bypassPromise;
    } finally {
      if (activeBypasses.get(domain) === bypassPromise)
        activeBypasses.delete(domain);
    }
  };
  const express = require("express");
  const appExpress = express();

  const isLoopbackIp = (ip) => {
    const clean = String(ip || "").trim();
    return (
      clean === "127.0.0.1" || clean === "::1" || clean === "::ffff:127.0.0.1"
    );
  };

  const isCastMediaPath = (reqPath) => {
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
  };

  const isOAuthCallbackPath = (reqPath) => {
    const p = String(reqPath || "");
    return (
      p === "/mal/callback" ||
      p === "/anilist/callback" ||
      p === "/api/anilist/token-callback" ||
      p === "/mangabaka/callback"
    );
  };

  const isAllowedOrigin = (origin) => {
    if (!origin) return true;
    return (
      (isIOS && origin === "capacitor://localhost") ||
      origin === "http://localhost" ||
      origin === "http://127.0.0.1" ||
      origin === `http://localhost:${PORT}` ||
      origin === `http://127.0.0.1:${PORT}`
    );
  };

  appExpress.use((req, res, next) => {
    const remoteIp = req.socket?.remoteAddress || req.ip;
    if (!isCastMediaPath(req.path)) {
      if (!isLoopbackIp(remoteIp)) {
        return res.status(403).json({
          error:
            "Access denied. StrawVerse is only accessible from the native app.",
        });
      }
      if (!isOAuthCallbackPath(req.path)) {
        const origin = req.headers.origin;
        if (!isAllowedOrigin(origin)) {
          return res.status(403).json({
            error:
              "Access denied. StrawVerse is only accessible from the native app.",
          });
        }
      }
    }

    const origin = req.headers.origin;
    if (origin && isAllowedOrigin(origin)) {
      res.header("Access-Control-Allow-Origin", origin);
    }
    res.header(
      "Access-Control-Allow-Methods",
      "GET,POST,PUT,DELETE,PATCH,OPTIONS",
    );
    res.header(
      "Access-Control-Allow-Headers",
      "Origin, X-Requested-With, Content-Type, Accept, Authorization, Range",
    );
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });

  appExpress.use(express.urlencoded({ limit: "50mb", extended: true }));
  appExpress.use(express.json({ limit: "50mb" }));
  const router = express.Router();

  router.get("/api/proxy-headers", (req, res) => {
    const { url } = req.query;
    if (!url) return res.status(400).json({ error: "URL is required" });
    try {
      const proxyHeaders = require("../../../backend/utils/proxyHeaders");
      const headers = proxyHeaders.getHeaders(url);
      res.json(headers || {});
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get("/api/ipc/events", (req, res) => {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.write(": connected\n\n");

    if (pendingBypassRequest) {
      res.write(
        `data: ${JSON.stringify({ channel: "cf-bypass-request", data: pendingBypassRequest })}\n\n`,
      );
    }

    try {
      const activeInfoStatus = lastStatusCache.get("info-loading-status");
      if (activeInfoStatus) {
        res.write(
          `data: ${JSON.stringify({ channel: "info-loading-status", data: activeInfoStatus })}\n\n`,
        );
      }
      const activeCatalogStatus = lastStatusCache.get("catalog-loading-status");
      if (activeCatalogStatus) {
        res.write(
          `data: ${JSON.stringify({ channel: "catalog-loading-status", data: activeCatalogStatus })}\n\n`,
        );
      }
    } catch (_) {}

    sseClients.add(res);
    const keepAlive = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch (_) {}
    }, 25000);

    req.on("close", () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  router.get("/api/version", (req, res) => {
    let version = process.env.STRAWVERSE_APP_VERSION || readOwnVersion();
    if (!version || version === "0.0.0" || version === "1.0.0") {
      version = "11.0.4";
    }
    res.json({
      ok: true,
      result: version,
      version: version,
    });
  });

  router.get("/api/state/history", (req, res) => {
    res.json({ ok: true, result: PageHistory });
  });

  router.post("/api/state/history", (req, res) => {
    PageHistory = req.body.args?.[0] || [];
    res.json({ ok: true, result: PageHistory });
  });

  router.post("/api/extensions", async (req, res) => {
    try {
      const args = req.body.args || [];
      const { HandleExtensions } = require("../../../backend/utils/settings");
      const result = await HandleExtensions(...args);
      res.json({ ok: true, result });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  router.get("/api/whats-new", async (req, res) => {
    try {
      const appVersion = process.env.STRAWVERSE_APP_VERSION || "1.0.0";
      const { getKeyValue, setKeyValue } = require("../../../backend/utils/db");
      const lastSeen = await getKeyValue("Settings", "whatsNewSeenVersion");
      const disabled = await getKeyValue("Settings", "whatsNewDisabled");
      if (disabled === true || lastSeen === appVersion) {
        return res.json({ ok: true, result: null });
      }

      const { getChangelog } = require("../../../backend/utils/changelog");
      let changelog = "";
      const fullChangelog = getChangelog();
      if (fullChangelog) {
        const parts = fullChangelog.split(
          /(?:^|\n)#+\s*\[\d+\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?\][^\n]*/,
        );
        if (parts.length > 1) {
          const match = fullChangelog.match(
            /(?:^|\n)(#+\s*\[\d+\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?\]\s*-\s*\d{4}-\d{2}-\d{2})/,
          );
          const versionHeader = match ? match[1].trim() : "# What's New";
          changelog = `${versionHeader}\n\n${parts[1].trim()}`;
        } else {
          changelog = fullChangelog;
        }
      } else {
        return res.json({ ok: true, result: null });
      }

      await setKeyValue("Settings", "whatsNewSeenVersion", appVersion);
      res.json({ ok: true, result: { version: appVersion, changelog } });
    } catch (e) {
      res.json({ ok: true, result: null });
    }
  });

  router.post("/api/whats-new/disable", async (req, res) => {
    try {
      const { setKeyValue } = require("../../../backend/utils/db");
      await setKeyValue("Settings", "whatsNewDisabled", true);
      res.json({ ok: true, result: { success: true } });
    } catch (e) {
      res.json({ ok: true, result: { success: false } });
    }
  });

  let latestUpdateInfo = null;
  let isDownloadingUpdate = false;
  let downloadedApkPath = null;

  function parseSemver(v) {
    if (!v) return [0, 0, 0];
    const cleaned = String(v).replace(/^v/i, "").trim();
    const parts = cleaned.split(".").map((p) => parseInt(p, 10) || 0);
    while (parts.length < 3) parts.push(0);
    return parts;
  }

  function isNewerVersion(latest, current) {
    const l = parseSemver(latest);
    const c = parseSemver(current);
    for (let i = 0; i < Math.max(l.length, c.length); i++) {
      const numL = l[i] || 0;
      const numC = c[i] || 0;
      if (numL > numC) return true;
      if (numL < numC) return false;
    }
    return false;
  }

  if (isIOS) {
    // APK updates are Android only.
    router.use(
      ["/api/update/check", "/api/update/download", "/api/update/install"],
      (_req, res) =>
        res.json({
          ok: true,
          result: { success: false, error: "Updates are not available on iOS" },
        }),
    );
  }

  router.get("/api/update/check", async (req, res) => {
    try {
      const currentVersion =
        process.env.STRAWVERSE_APP_VERSION || readOwnVersion() || "1.0.0";

      const response = await axios.get(
        "https://api.github.com/repos/TheYogMehta/StrawVerse/releases/latest",
        {
          headers: {
            "User-Agent": "StrawVerse-App",
            Accept: "application/vnd.github.v3+json",
          },
          timeout: 10000,
        },
      );

      const release = response.data;
      const latestVersion = (release.tag_name || "").replace(/^v/i, "").trim();

      const apkAsset = release.assets?.find(
        (a) => a.name && a.name.endsWith(".apk"),
      );
      const downloadUrl =
        apkAsset?.browser_download_url ||
        `https://github.com/TheYogMehta/StrawVerse/releases/download/${release.tag_name}/StrawVerse-${latestVersion}.apk`;

      latestUpdateInfo = {
        version: latestVersion,
        tagName: release.tag_name,
        downloadUrl,
        size: apkAsset?.size || 0,
        releaseNotes: release.body || "",
      };

      if (isNewerVersion(latestVersion, currentVersion)) {
        setTimeout(() => {
          broadcast("update-available", {
            version: latestVersion,
            downloadUrl,
            releaseNotes: release.body,
          });
        }, 100);
        return res.json({
          ok: true,
          result: {
            success: true,
            updateAvailable: true,
            version: latestVersion,
          },
        });
      } else {
        setTimeout(() => {
          broadcast("update-not-available", { version: currentVersion });
        }, 100);
        return res.json({
          ok: true,
          result: {
            success: true,
            updateAvailable: false,
            version: currentVersion,
          },
        });
      }
    } catch (err) {
      console.error("[main.js] Error checking for update:", err.message);
      const errorMsg =
        err.response?.status === 404
          ? "No release found on GitHub."
          : err.message || "Failed to check for updates.";
      setTimeout(() => {
        broadcast("update-error", { message: errorMsg });
      }, 100);
      return res.json({
        ok: true,
        result: { success: false, error: errorMsg },
      });
    }
  });

  router.post("/api/update/download", async (req, res) => {
    if (isDownloadingUpdate) {
      return res.json({
        ok: true,
        result: { success: false, error: "Download already in progress" },
      });
    }

    const downloadUrl =
      req.body?.args?.[0] ||
      req.body?.downloadUrl ||
      latestUpdateInfo?.downloadUrl;
    if (!downloadUrl) {
      return res.json({
        ok: true,
        result: { success: false, error: "No update download URL available" },
      });
    }

    isDownloadingUpdate = true;
    try {
      const targetPath = path.join(os.homedir(), "StrawVerse-update.apk");
      if (!fs.existsSync(path.dirname(targetPath))) {
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      }
      if (fs.existsSync(targetPath)) {
        try {
          fs.unlinkSync(targetPath);
        } catch (_) {}
      }

      const response = await axios({
        method: "GET",
        url: downloadUrl,
        responseType: "stream",
        headers: {
          "User-Agent": "StrawVerse-App",
        },
        maxRedirects: 5,
      });

      const totalBytes =
        parseInt(response.headers["content-length"] || "0", 10) ||
        latestUpdateInfo?.size ||
        0;
      let downloadedBytes = 0;
      let lastProgressTime = 0;
      let bytesSinceLastCheck = 0;
      let lastCheckTime = Date.now();
      let bytesPerSecond = 0;

      const writer = fs.createWriteStream(targetPath);

      response.data.on("data", (chunk) => {
        downloadedBytes += chunk.length;
        bytesSinceLastCheck += chunk.length;
        const now = Date.now();
        const timeDiff = (now - lastCheckTime) / 1000;
        if (timeDiff >= 0.5) {
          bytesPerSecond = Math.round(bytesSinceLastCheck / timeDiff);
          bytesSinceLastCheck = 0;
          lastCheckTime = now;
        }

        if (now - lastProgressTime > 250) {
          lastProgressTime = now;
          const percent =
            totalBytes > 0
              ? Math.min(99, Math.floor((downloadedBytes / totalBytes) * 100))
              : 0;
          broadcast("update-download-progress", {
            percent,
            bytesPerSecond,
            transferred: downloadedBytes,
            total: totalBytes,
          });
        }
      });

      response.data.pipe(writer);

      await new Promise((resolve, reject) => {
        writer.on("finish", resolve);
        writer.on("error", reject);
        response.data.on("error", reject);
      });

      downloadedApkPath = targetPath;
      isDownloadingUpdate = false;

      broadcast("update-download-progress", {
        percent: 100,
        bytesPerSecond: 0,
        transferred: downloadedBytes,
        total: downloadedBytes,
      });

      setTimeout(() => {
        broadcast("update-downloaded", { path: targetPath });
      }, 100);

      return res.json({
        ok: true,
        result: { success: true, path: targetPath },
      });
    } catch (err) {
      isDownloadingUpdate = false;
      console.error("[main.js] Error downloading update:", err.message);
      setTimeout(() => {
        broadcast("update-error", {
          message: err.message || "Failed to download update",
        });
      }, 100);
      return res.json({
        ok: true,
        result: {
          success: false,
          error: err.message || "Failed to download update",
        },
      });
    }
  });

  router.post("/api/update/install", (req, res) => {
    let apkPath = req.body?.args?.[0] || req.body?.path || downloadedApkPath;

    if (!apkPath || !fs.existsSync(apkPath)) {
      const targetDir = "/storage/emulated/0/Strawverse/apk";
      if (fs.existsSync(targetDir)) {
        const apks = fs
          .readdirSync(targetDir)
          .filter((f) => f.endsWith(".apk"));
        if (apks.length > 0) {
          apkPath = path.join(targetDir, apks[0]);
        }
      }
    }

    if (!apkPath || !fs.existsSync(apkPath)) {
      return res.json({
        ok: true,
        result: { success: false, error: "Installer APK file not found." },
      });
    }

    broadcast("trigger-install", { path: apkPath });
    return res.json({ ok: true, result: { success: true } });
  });

  router.post("/api/device/user-agent", (req, res) => {
    let ua = req.body.args?.[0];
    if (ua) {
      ua = ua
        .replace(/\s*;?\s*wv\b/gi, "")
        .replace(/Version\/[0-9.]+\s+/gi, "");
    }
    global.deviceUserAgent = ua;
    res.json({ ok: true, result: { ok: true } });
  });

  router.post("/api/cf-bypass", async (req, res) => {
    const started = Date.now();
    try {
      const [targetUrl, referer, userAgent] = req.body.args || [];
      if (!targetUrl)
        return res.json({ ok: true, result: { ok: true, success: true } });
      const domain = normalizeHostname(
        new URL(targetUrl).hostname,
      ).toLowerCase();
      broadcast("cf-bypass-request", { url: targetUrl, referer, userAgent });

      for (let i = 0; i < 15; i++) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        if (isIOS && (cfCancelledAt.get(domain) || 0) >= started) {
          return res.json({
            ok: true,
            result: { ok: false, success: false, reason: "cancelled" },
          });
        }
        const row = await queryOne(
          "SELECT value, expirationDate, local_saved_at FROM cookie WHERE id = ? OR (name = 'cf_clearance' AND LTRIM(?, '.') = LTRIM(domain, '.')) ORDER BY CAST(expirationDate AS REAL) DESC LIMIT 1",
          [`${domain}-cf_clearance`, domain],
        );
        const now = Date.now();
        const isCurrent =
          row?.value &&
          (Number(row.expirationDate) > now ||
            (Number(row.local_saved_at) > 0 &&
              now - Number(row.local_saved_at) < 2 * 60 * 60 * 1000));
        if (isCurrent) {
          return res.json({ ok: true, result: { ok: true, success: true } });
        }
      }
      res.json({
        ok: true,
        result: { ok: false, success: false, reason: "timeout" },
      });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  if (isIOS) {
    // The verification sheet was closed (CloudflareBypassPlugin.swift)
    router.post("/api/cf-bypass/cancel", (req, res) => {
      try {
        const domain = normalizeHostname(
          new URL(req.body.args?.[0]).hostname,
        ).toLowerCase();
        cfCancelledAt.set(domain, Date.now());
        res.json({ ok: true, result: { ok: true } });
      } catch (_) {
        res.status(400).json({ ok: false, error: "A URL is required" });
      }
    });
  }

  // CI only (VerificationUITests): the backend's own GET of a URL, answered with its status, whether it went
  // through the app and how (via), or its error. A second argument is a stream Referer to store for the URL's host
  // for this request only (memory only; removed afterwards). Only Debug builds set STRAWVERSE_SELFTEST_ALLOWED (NodeJSPlugin.swift).
  if (isIOS && process.env.STRAWVERSE_SELFTEST_ALLOWED === "1") {
    router.post("/api/cf-bypass/probe", async (req, res) => {
      try {
        const url = String(req.body.args?.[0]);
        // PlayerUITests' stream on 127.0.0.1 left a stream Referer for the host (PlayerController's default);
        // without it (in memory and in the database, which the check reloads) the probe goes out with the page's own
        // origin, as a provider's API request does
        const parts = new URL(url).hostname.split(".");
        const domains = parts.map((_, i) => parts.slice(i).join("."));
        domains.forEach((domain) => delete global.proxyRefererCache?.[domain]);
        await dbRun(
          `DELETE FROM StreamReferer WHERE domain IN (${domains.map(() => "?").join(", ")})`,
          domains,
        );
        const referer = req.body.args?.[1];
        if (referer) global.proxyRefererCache[domains[0]] = String(referer);
        let response;
        try {
          response = await global.axios.get(url);
        } finally {
          if (referer) delete global.proxyRefererCache[domains[0]];
        }
        res.json({
          ok: true,
          result: {
            status: response.status,
            native: response.strawverseNative === true,
            via: response.strawverseVia,
          },
        });
      } catch (e) {
        res.json({
          ok: true,
          result: { status: e.response?.status || 0, error: e.message },
        });
      }
    });
  }

  router.post("/api/cf-bypass/save", async (req, res) => {
    try {
      const [targetUrl, cookieString, userAgent, clientHints] =
        req.body.args || [];
      if (!cookieString || !targetUrl)
        return res.json({ ok: true, result: { ok: false } });
      const domain = normalizeHostname(
        new URL(targetUrl).hostname,
      ).toLowerCase();
      const pairs = cookieString.split(";");
      let savedClearance = false;
      let clearance = "";

      const expiry = Date.now() + 1000 * 60 * 60 * 24 * 30; // 30 days
      const upsertSql = `
        INSERT INTO cookie (id, value, name, domain, url, path, secure, httpOnly, expirationDate, local_saved_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          value = excluded.value,
          expirationDate = excluded.expirationDate,
          local_saved_at = excluded.local_saved_at
      `;

      for (const pair of pairs) {
        const idx = pair.indexOf("=");
        if (idx === -1) continue;
        const name = pair.substring(0, idx).trim();
        const value = pair.substring(idx + 1).trim();

        if (name === "cf_clearance") {
          await dbRun(upsertSql, [
            `${domain}-cf_clearance`,
            value,
            name,
            domain,
            targetUrl,
            "/",
            1,
            1,
            expiry.toString(),
            Date.now().toString(),
          ]);
          savedClearance = true;
          clearance = value;
          try {
            const proxyHeaders = require("../../../backend/utils/proxyHeaders");
            proxyHeaders.updateCache(
              domain,
              "cf_clearance",
              value,
              expiry.toString(),
              Date.now().toString(),
            );
          } catch (e) {}
        }
        // Cloudflare bot-fight often requires __cf_bm / _cfuvid alongside
        // cf_clearance. They were discarded, so retries went out with
        // clearance but no bot-manager cookie and kept 403ing.
        if (name === "__cf_bm" || name === "_cfuvid") {
          await dbRun(upsertSql, [
            `${domain}-${name}`,
            value,
            name,
            domain,
            targetUrl,
            "/",
            1,
            1,
            expiry.toString(),
            Date.now().toString(),
          ]);
          try {
            const proxyHeaders = require("../../../backend/utils/proxyHeaders");
            proxyHeaders.updateCache(
              domain,
              name,
              value,
              expiry.toString(),
              Date.now().toString(),
            );
          } catch (e) {}
        }
        if (name === "cf_user_agent" || name === "user_agent") {
          await dbRun(upsertSql, [
            `${domain}-cf_user_agent`,
            value,
            "user_agent",
            domain,
            targetUrl,
            "/",
            1,
            1,
            expiry.toString(),
            Date.now().toString(),
          ]);
        }
        if (name.startsWith("sec-ch-ua")) {
          await dbRun(upsertSql, [
            `${domain}-${name}`,
            value,
            name,
            domain,
            targetUrl,
            "/",
            1,
            1,
            expiry.toString(),
            Date.now().toString(),
          ]);
        }
      }

      if (userAgent) {
        await dbRun(upsertSql, [
          `${domain}-cf_user_agent`,
          userAgent,
          "user_agent",
          domain,
          targetUrl,
          "/",
          1,
          1,
          expiry.toString(),
          Date.now().toString(),
        ]);
        try {
          const proxyHeaders = require("../../../backend/utils/proxyHeaders");
          proxyHeaders.updateCache(domain, "user_agent", userAgent);
        } catch (e) {}
      }

      if (clientHints) {
        await dbRun(upsertSql, [
          `${domain}-client_hints`,
          typeof clientHints === "string"
            ? clientHints
            : JSON.stringify(clientHints),
          "client_hints",
          domain,
          targetUrl,
          "/",
          1,
          1,
          expiry.toString(),
          Date.now().toString(),
        ]);
        try {
          const proxyHeaders = require("../../../backend/utils/proxyHeaders");
          proxyHeaders.updateCache(domain, "client_hints", clientHints);
        } catch (e) {}
      }

      if (isIOS && savedClearance) cfGuard.passed(domain, clearance);
      res.json({ ok: true, result: { ok: savedClearance } });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  router.post("/api/settings/get", async (req, res) => {
    try {
      const [keys] = req.body.args || [];
      const {
        settingfetch,
        getScraperIconsPath,
      } = require("../../../backend/utils/settings");
      const { MalCreateUrl } = require("../../../backend/utils/mal");

      const setting = await settingfetch();
      let settingsObj = {};

      const getProviders = () => ({
        Anime: Array.from(
          new Set(
            Object.values(global.Anime_providers || {}).map(
              (p) => p.uniqueId || p.name,
            ),
          ),
        ),
        Manga: Array.from(
          new Set(
            Object.values(global.Manga_providers || {}).map(
              (p) => p.uniqueId || p.name,
            ),
          ),
        ),
        Movies: Array.from(
          new Set(
            Object.values(global.Movies_providers || {}).map(
              (p) => p.uniqueId || p.name,
            ),
          ),
        ),
      });

      const getIconUrl = (name, valScraper) => {
        if (valScraper?.logo) return valScraper.logo;
        const iconsDir = getScraperIconsPath();
        if (iconsDir) {
          const repo = valScraper?.repoOwner || "TheYogMehta";
          const scopedIconPath = path.join(iconsDir, repo, `${name}.ico`);
          if (fs.existsSync(scopedIconPath)) {
            return `/api/image?url=${encodeURIComponent(`file://${scopedIconPath}`)}`;
          }
          const iconPath = path.join(iconsDir, `${name}.ico`);
          if (fs.existsSync(iconPath)) {
            return `/api/image?url=${encodeURIComponent(`file://${iconPath}`)}`;
          }
        }
        return null;
      };

      const getInstalledExtensions = () => ({
        Anime: Array.from(
          new Map(
            Object.values(global.Anime_providers || {}).map((val) => [
              val.uniqueId || val.name,
              {
                name: val.name,
                repoOwner: val.repoOwner || "TheYogMehta",
                uniqueId:
                  val.uniqueId ||
                  `${val.repoOwner || "TheYogMehta"}/${val.name}`,
                version: val.version || "1.0.0",
                icon: getIconUrl(val.name, val),
              },
            ]),
          ).values(),
        ),
        Manga: Array.from(
          new Map(
            Object.values(global.Manga_providers || {}).map((val) => [
              val.uniqueId || val.name,
              {
                name: val.name,
                repoOwner: val.repoOwner || "TheYogMehta",
                uniqueId:
                  val.uniqueId ||
                  `${val.repoOwner || "TheYogMehta"}/${val.name}`,
                version: val.version || "1.0.0",
                icon: getIconUrl(val.name, val),
              },
            ]),
          ).values(),
        ),
        Movies: Array.from(
          new Map(
            Object.values(global.Movies_providers || {}).map((val) => [
              val.uniqueId || val.name,
              {
                name: val.name,
                repoOwner: val.repoOwner || "TheYogMehta",
                uniqueId:
                  val.uniqueId ||
                  `${val.repoOwner || "TheYogMehta"}/${val.name}`,
                version: val.version || "1.0.0",
                icon: getIconUrl(val.name, val),
              },
            ]),
          ).values(),
        ),
      });

      if (Array.isArray(keys)) {
        for (const k of keys) {
          if (k === "malUsername") {
            settingsObj[k] = setting?.malUsername || global.malUsername || null;
          } else if (k === "providers") {
            settingsObj[k] = getProviders();
          } else if (k === "installedExtensions") {
            settingsObj[k] = getInstalledExtensions();
          } else {
            settingsObj[k] = setting[k];
          }
        }
      } else {
        settingsObj = {
          ...setting,
          providers: getProviders(),
          installedExtensions: getInstalledExtensions(),
        };
      }

      let url = null;
      if (!Array.isArray(keys) && !global.MalLoggedIn) {
        url = await MalCreateUrl();
      }

      let mobileLogDirectory = null;
      try {
        mobileLogDirectory =
          require("../../../backend/utils/settings").getEffectiveLogDir();
      } catch (_) {}
      res.json({
        ok: true,
        result: {
          settings: settingsObj,
          url: url,
          MalLoggedIn: global.MalLoggedIn || false,
          malUsername: setting?.malUsername || global.malUsername || null,
          logDirectory: mobileLogDirectory,
        },
      });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  router.post("/api/settings/update", async (req, res) => {
    try {
      let updatePayload = {};
      if (Array.isArray(req.body.args) && req.body.args.length >= 2) {
        updatePayload = { [req.body.args[0]]: req.body.args[1] };
      } else if (req.body.key !== undefined && req.body.value !== undefined) {
        updatePayload = { [req.body.key]: req.body.value };
      } else if (req.body && typeof req.body === "object") {
        updatePayload = req.body;
      }
      delete updatePayload.CustomDownloadLocation;
      const { settingupdate } = require("../../../backend/utils/settings");
      await settingupdate(updatePayload);
      res.json({ ok: true, result: { success: true } });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  router.post("/api/settings/update-multiple", async (req, res) => {
    try {
      const settingsObj =
        (Array.isArray(req.body.args) ? req.body.args[0] : req.body) || {};
      delete settingsObj.CustomDownloadLocation;
      const { settingupdate } = require("../../../backend/utils/settings");
      await settingupdate(settingsObj);
      res.json({ ok: true, result: { success: true } });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  router.post("/api/ipc/native-response", (req, res) => {
    const [requestId, success, response, error] = req.body.args || [];
    const pending =
      global.pendingRequests.get(requestId) ||
      global.pendingRequests.get(Number(requestId)) ||
      global.pendingRequests.get(String(requestId));
    if (pending) {
      if (success) {
        pending.resolve(response);
      } else {
        pending.reject(new Error(error));
      }
    }
    res.json({ ok: true, result: { ok: true } });
  });

  router.post("/api/ipc/native-cancel", (_req, res) => {
    const cancelled = global.cancelNativeRequests?.() || 0;
    res.json({ ok: true, result: { cancelled } });
  });

  router.get("/api/update/health", (req, res) =>
    res.json({ ok: true, result: { ok: true } }),
  );

  appExpress.use(router);
  appExpress.get("/health", (_req, res) => res.json({ ok: true }));
  appExpress.get("/api/internal/download-progress", (_req, res) => {
    res.json(
      global.__latestDownloadProgress || {
        caption: "Nothing in progress",
        totalSegments: 0,
        currentSegments: 0,
        epid: null,
        isPaused: false,
      },
    );
  });
  appExpress.get("/capacitor.js", (_req, res) => {
    res
      .type("application/javascript")
      .send("// Capacitor bridge injected natively by WebView\n");
  });
  const guiDistPath = fs.existsSync(path.join(__dirname, "gui", "dist"))
    ? path.join(__dirname, "gui", "dist")
    : path.resolve(__dirname, "../../../gui/dist");
  appExpress.use(
    express.static(
      guiDistPath,
      isIOS ? require("../nodejs-ios/static-options") : undefined,
    ),
  );

  const routes = require("../../../backend/routes/index");
  appExpress.use(routes);

  const expressServer = appExpress.listen(PORT, LISTEN_HOST, () => {
    logger.info(
      `[${isIOS ? "ios" : "android"}] Express listening on port ${PORT} (${LISTEN_HOST})`,
    );
    iosServerReady = true;
    if (channel) channel.send("server-ready", { port: PORT });
    // CI only: the iOS job sets this to prove the worker and Mediabunny run inside the app.
    // Only Debug builds set STRAWVERSE_SELFTEST_ALLOWED (NodeJSPlugin.swift), so Release never runs it.
    if (
      isIOS &&
      process.env.STRAWVERSE_JS_REMUX_SELFTEST &&
      process.env.STRAWVERSE_SELFTEST_ALLOWED === "1"
    ) {
      setTimeout(() => {
        require("../nodejs-ios/js-remux-worker").selfTest(
          global.__strawverseJsRemux,
          process.env.STRAWVERSE_JS_REMUX_SELFTEST,
        );
      }, 5000);
    }
  });
  if (isIOS) {
    require("../nodejs-ios/keep-listening").keepListening(
      expressServer,
      () => appExpress.listen(PORT, LISTEN_HOST),
      { port: PORT },
    );
  }

  try {
    const { AniListLoadSession } = require("../../../backend/utils/anilist");
    const {
      MangaBakaLoadSession,
    } = require("../../../backend/utils/mangabaka");
    AniListLoadSession().catch(() => {});
    MangaBakaLoadSession().catch(() => {});
  } catch (_) {}

  if (isIOS && getDataPath) {
    const {
      createStagingOwners,
    } = require("../../../backend/utils/ios/staleSweep");
    global.__iosStagingOwners = createStagingOwners(
      path.join(getDataPath(), "staging-owners.json"),
    );
  }
  try {
    const { loadQueue, getQueue } = require("../../../backend/utils/queue");
    await loadQueue();
    // iOS: staging files an app kill left in Documents; queued episodes keep theirs
    if (global.__iosStagingOwners) {
      const {
        sweepStaleStaging,
      } = require("../../../backend/utils/ios/staleSweep");
      const {
        getDownloadsFolder,
      } = require("../../../backend/utils/DirectoryMaker");
      const queued = (await getQueue()).map((item) => item.epid);
      sweepStaleStaging(
        getDownloadsFolder(),
        global.__iosStagingOwners.ownedPaths(queued),
      )
        .then(({ removed }) =>
          console.log(`[ios] stale sweep: ${removed} removed`),
        )
        .catch((e) =>
          console.log(`[ios] stale sweep failed: ${e.code || "error"}`),
        );
    }
  } catch (queueErr) {
    logger.error(
      "[android] Failed to load download queue: " + queueErr.message,
    );
  }

  try {
    const {
      checkForMappingUpdates,
    } = require("../../../backend/utils/mappingUpdater");
    checkForMappingUpdates().catch((e) =>
      logger.error("[android] mapping update failed: " + e.message),
    );
  } catch (e) {
    logger.error("[android] mapping updater unavailable: " + e.message);
  }
}

boot().catch((e) => {
  console.error("[android] boot failed:", e);
  if (channel) channel.send("boot-error", { message: e.message });
  else process.exit(1);
});
