import { createAndroidWatchTogether } from "./watchTogether/androidBridge.js";
const routeMap = {
  "get-shared-state": { path: "/api/state/history", method: "GET" },
  "set-shared-state": { path: "/api/state/history", method: "POST" },
  extensions: { path: "/api/extensions", method: "POST" },
  "check-whats-new": { path: "/api/whats-new", method: "GET" },
  "disable-whats-new": { path: "/api/whats-new/disable", method: "POST" },
  "check-for-update": { path: "/api/update/check", method: "GET" },
  "download-update": { path: "/api/update/download", method: "POST" },
  "install-update": { path: "/api/update/install", method: "POST" },
  "set-device-user-agent": { path: "/api/device/user-agent", method: "POST" },
  "ensure-cf-bypass": { path: "/api/cf-bypass", method: "POST" },
  "save-cf-cookies": { path: "/api/cf-bypass/save", method: "POST" },
  "get-settings": { path: "/api/settings/get", method: "POST" },
  "update-setting": { path: "/api/settings/update", method: "POST" },
  "update-settings": { path: "/api/settings/update-multiple", method: "POST" },
  "native-response": { path: "/api/ipc/native-response", method: "POST" },
  "native-cancel": { path: "/api/ipc/native-cancel", method: "POST" },
  "get-app-version": { path: "/api/version", method: "GET" },
  "open-local-path": { path: "/api/local/open", method: "POST" },
};

function invoke(channel, ...args) {
  const route = routeMap[channel];
  if (!route) {
    return Promise.reject(new Error(`Unknown REST action: ${channel}`));
  }

  const fetchOptions = {
    method: route.method,
    headers: { "Content-Type": "application/json" },
  };

  let url = route.path;
  if (route.method === "POST") {
    fetchOptions.body = JSON.stringify({ args });
  } else if (args.length > 0) {
    url +=
      "?" +
      new URLSearchParams(
        args.map((a, i) => [
          `arg${i}`,
          typeof a === "object" ? JSON.stringify(a) : a,
        ]),
      ).toString();
  }

  return fetch(url, fetchOptions).then(async (res) => {
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.ok === false) {
      throw new Error(body.error || `REST request to "${route.path}" failed`);
    }
    return body.result;
  });
}

let eventSource = null;
const eventListeners = new Map(); // channel -> Set<callback>
const activeCaptchaDialogs = new Map();
const inFlightNativeRequests = new Map();
const NATIVE_REQUEST_TIMEOUT_MS = 30000;

function getRequestDomain(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return url;
  }
}

async function dispatchNativeRequest(data) {
  const plugin = window.Capacitor?.Plugins?.CloudflareBypass;
  let completed = false;
  const complete = async (success, response, error) => {
    if (completed) return;
    completed = true;
    const active = inFlightNativeRequests.get(data.requestId);
    if (active) clearTimeout(active.timeout);
    inFlightNativeRequests.delete(data.requestId);
    await invoke(
      "native-response",
      data.requestId,
      success,
      response,
      error,
    ).catch(() => {});
  };

  if (!plugin) {
    await complete(false, null, "CloudflareBypass plugin is unavailable");
    return;
  }

  const timeout = setTimeout(() => {
    plugin
      .cancelNativeRequests?.({ requestIds: [String(data.requestId)] })
      .catch(() => {});
    complete(
      false,
      null,
      // iOS: the URL may hold the user's search
      window.Capacitor?.getPlatform?.() === "ios"
        ? "Native request timeout"
        : `Native request timeout for ${data.url}`,
    );
  }, NATIVE_REQUEST_TIMEOUT_MS);
  inFlightNativeRequests.set(data.requestId, { timeout, complete });

  try {
    const response = await plugin.nativeRequest({
      requestId: String(data.requestId),
      url: data.url,
      method: data.method || "GET",
      headers: data.headers || {},
      body: data.body ?? null,
    });
    await complete(true, response, null);
  } catch (error) {
    await complete(false, null, error?.message || String(error));
  }
}

function cancelInFlightNativeRequests(requestIds = []) {
  const ids = requestIds.map(String);
  const plugin = window.Capacitor?.Plugins?.CloudflareBypass;
  plugin?.cancelNativeRequests?.({ requestIds: ids }).catch(() => {});
  for (const requestId of requestIds) {
    const active = inFlightNativeRequests.get(requestId);
    active?.complete(false, null, "Native request cancelled");
  }
}

function ensureEventSource() {
  if (eventSource) return;
  eventSource = new EventSource("/api/ipc/events");

  eventSource.onmessage = (event) => {
    try {
      const { channel, data } = JSON.parse(event.data);

      const listeners = eventListeners.get(channel);
      if (listeners) {
        for (const cb of listeners) cb(data);
      }

      if (channel === "open-external" && data?.url) {
        console.log("[nativeBridge] Handling open-external for URL:", data.url);
        window.open(data.url, "_blank", "noopener");
      }

      if (channel === "open-file" && data?.path) {
        console.log("[nativeBridge] Handling open-file for path:", data.path);
        const plugin = window.Capacitor?.Plugins?.CloudflareBypass;
        if (plugin && plugin.openFile) {
          plugin
            .openFile({ path: data.path, openFolder: !!data.openFolder })
            .catch((err) => {
              console.error("[nativeBridge] openFile plugin error:", err);
            });
        }
      }

      if (channel === "native-request" && data?.requestId && data?.url) {
        dispatchNativeRequest(data);
      }

      if (channel === "request-battery-optimization") {
        const CloudflareBypass = window.Capacitor?.Plugins?.CloudflareBypass;
        if (CloudflareBypass?.requestBatteryOptimizationExclusion) {
          CloudflareBypass.requestBatteryOptimizationExclusion().catch(
            () => {},
          );
        }
      }

      if (channel === "native-cancel" && Array.isArray(data?.requestIds)) {
        cancelInFlightNativeRequests(data.requestIds);
      }

      if (channel === "cf-bypass-request" && data?.url) {
        console.log(
          "[nativeBridge] Handling cf-bypass-request for URL:",
          data.url,
        );
        const CloudflareBypass = window.Capacitor?.Plugins?.CloudflareBypass;
        if (CloudflareBypass) {
          const domain = getRequestDomain(data.url);
          if (activeCaptchaDialogs.has(domain)) return;

          console.log(
            "[nativeBridge] Found CloudflareBypass plugin, invoking bypass()",
          );
          const solvePromise = CloudflareBypass.bypass({
            url: data.url,
            userAgent: data.userAgent,
            referer: data.referer,
          })
            .then(async (res) => {
              console.log(
                "[nativeBridge] CloudflareBypass resolved, cookies length:",
                res.cookies ? res.cookies.length : 0,
              );
              if (res.cookies && res.userAgent) {
                await invoke(
                  "save-cf-cookies",
                  data.url,
                  res.cookies,
                  res.userAgent,
                  res.clientHints || {},
                );
                console.log(
                  "[nativeBridge] cookies saved to backend successfully",
                );
              }
            })
            .catch((err) => {
              console.error(
                "[nativeBridge] Cloudflare bypass plugin invocation rejected:",
                err,
              );
            })
            .finally(() => {
              if (activeCaptchaDialogs.get(domain) === solvePromise) {
                activeCaptchaDialogs.delete(domain);
              }
            });
          activeCaptchaDialogs.set(domain, solvePromise);
        } else {
          console.error(
            "[nativeBridge] window.Capacitor.Plugins.CloudflareBypass is UNDEFINED!",
          );
        }
      }

      if (channel === "trigger-install" && data?.path) {
        console.log(
          "[nativeBridge] Handling trigger-install for path:",
          data.path,
        );
        const CloudflareBypass = window.Capacitor?.Plugins?.CloudflareBypass;
        if (CloudflareBypass) {
          CloudflareBypass.installApk({ path: data.path }).catch((err) => {
            console.error("[nativeBridge] Install APK plugin error:", err);
          });
        } else {
          console.error(
            "[nativeBridge] window.Capacitor.Plugins.CloudflareBypass is UNDEFINED for installApk!",
          );
        }
      }

      if (channel === "update-download-progress" && data) {
        const CloudflareBypass = window.Capacitor?.Plugins?.CloudflareBypass;
        if (CloudflareBypass?.updateApkDownloadProgress) {
          CloudflareBypass.updateApkDownloadProgress({
            percent: Math.round(data.percent || 0),
            version: data.version || "",
            apkName: data.apkName || "",
          }).catch(() => {});
        }
      }

      if (channel === "update-downloaded" && data?.path) {
        const CloudflareBypass = window.Capacitor?.Plugins?.CloudflareBypass;
        if (CloudflareBypass?.showApkDownloadedNotification) {
          CloudflareBypass.showApkDownloadedNotification({
            path: data.path,
            version: data.version || "",
            apkName: data.apkName || "",
          }).catch(() => {});
        }
      }
    } catch (e) {
      console.error("[nativeBridge] Error handling EventSource message:", e);
    }
  };

  eventSource.onerror = (err) => {
    console.error(
      "[nativeBridge] EventSource encountered error. ReadyState:",
      eventSource.readyState,
      err,
    );
  };
}

let androidWatchTogether = null;
function getAndroidWatchTogether() {
  const plugin = window.Capacitor?.Plugins?.WatchTogether;
  if (!plugin) return undefined; // an app build without Watch Together
  androidWatchTogether ||= createAndroidWatchTogether(plugin, {
    emit: (channel, data) => {
      for (const cb of eventListeners.get(channel) || []) cb(data);
    },
    localLoad: (options) =>
      window.dispatchEvent(
        new CustomEvent("watch-together-local-load", { detail: options }),
      ),
  });
  return androidWatchTogether;
}

function createPolyfill() {
  return {
    get watchTogether() {
      return getAndroidWatchTogether();
    },
    get: () => invoke("get-shared-state"),
    set: (newState) => invoke("set-shared-state", newState),
    discordrpc: () => Promise.resolve(),
    playInMpv: (options) => invoke("play-in-mpv", options).catch(() => {}),
    controlMpv: (command, args) =>
      invoke("control-mpv", command, args).catch(() => {}),
    on: (channel, callback) => {
      ensureEventSource();
      if (!eventListeners.has(channel)) eventListeners.set(channel, new Set());
      eventListeners.get(channel).add(callback);
      return () => {
        eventListeners.get(channel)?.delete(callback);
      };
    },
    marketplace: (AnimeManga) => {
      invoke("marketplace", AnimeManga).catch(() => {});
    },
    getMarketplace: async (activeType = "Anime") => {
      const res = await fetch(
        `/api/marketplace?type=${encodeURIComponent(activeType)}`,
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Failed to fetch marketplace");
      return body;
    },
    getExtensionRepos: async () => {
      const res = await fetch("/api/marketplace/repos");
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Failed to fetch repos");
      return body.repos || [];
    },
    addExtensionRepo: async (url) => {
      const res = await fetch("/api/marketplace/repos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Failed to add repository");
      return body;
    },
    removeExtensionRepo: async (owner) => {
      const res = await fetch(
        `/api/marketplace/repos/${encodeURIComponent(owner)}`,
        {
          method: "DELETE",
        },
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Failed to remove repository");
      return body;
    },
    extensions: (...args) => invoke("extensions", ...args),
    checkWhatsNew: () => invoke("check-whats-new"),
    disableWhatsNew: () => invoke("disable-whats-new"),
    ensureCfBypass: (url, referer) => invoke("ensure-cf-bypass", url, referer),
    getSettings: (keys) => invoke("get-settings", keys),
    updateSetting: (key, value) => invoke("update-setting", key, value),
    updateSettings: (settingsObj) => invoke("update-settings", settingsObj),
    checkForUpdate: () => invoke("check-for-update"),
    downloadUpdate: () => invoke("download-update"),
    installUpdate: () => invoke("install-update"),
    getAppVersion: async () => {
      try {
        const res = await invoke("get-app-version");
        if (typeof res === "string" && res) return res;
        if (res?.version) return res.version;
        if (res?.result) return res.result;
      } catch (_) {}
      try {
        const resp = await fetch("/api/version");
        if (resp.ok) {
          const body = await resp.json();
          return body?.version || body?.result || "11.0.4";
        }
      } catch (_) {}
      return "11.0.4";
    },
    openLocalPath: (targetPath, openFolder = true) =>
      invoke("open-local-path", {
        customPath: targetPath,
        action: openFolder ? "open_folder" : "open_file",
      }),
    selectDirectory: () =>
      Promise.resolve({
        success: false,
        error: "Folder picker is not supported on mobile",
      }),
    checkWtHealth: (url) => invoke("check-wt-health", url),
    cancelNativeRequests: () => invoke("native-cancel"),
  };
}

// Only install the polyfill when Electron's preload didn't provide the API.
if (typeof window !== "undefined" && !window.sharedStateAPI) {
  window.sharedStateAPI = createPolyfill();
  window.__STRAWVERSE_MOBILE__ = true;
  setTimeout(() => {
    ensureEventSource();
    invoke("set-device-user-agent", navigator.userAgent).catch((err) => {
      console.error("[nativeBridge] Failed to set device User-Agent:", err);
    });
  }, 1000);
}

export const isMobileApp = () =>
  typeof window !== "undefined" && window.__STRAWVERSE_MOBILE__ === true;

export const isIOSApp = () =>
  typeof window !== "undefined" && window.Capacitor?.getPlatform?.() === "ios";
