const { contextBridge, ipcRenderer, webFrame } = require("electron");

try {
  webFrame.setVisualZoomLevelLimits(1, 1);
} catch (_) {}

const ALLOWED_IPC_CHANNELS = new Set([
  "download-logger",
  "mal",
  "anilist",
  "mangabaka",
  "cloud-sync-linked",
  "cloud-sync-update",
  "cloud-sync-missing-extensions",
  "shared-state-updated",
  "update-available",
  "update-downloaded",
  "mpv-started",
  "mpv-file-loaded",
  "mpv-talk",
  "mpv-chat-send",
  "watch-together-hidden",
  "mpv-loading",
  "mpv-closed",
  "mpv-error",
  "mpv-action",
  "mpv-setting-changed",
  "mpv-progress",
  "mal-sync-notification",
  "download-complete",
  "download-error",
  "extention-updated",
  "extension-updates-changed",
  "update-not-available",
  "update-download-progress",
  "update-error",
  "catalog-loading-status",
  "info-loading-status",
  "open-settings-tab",
  "anime-id-updated",
  "reader-zoom",
  "watch-together-link",
]);

contextBridge.exposeInMainWorld("sharedStateAPI", {
  get: () => ipcRenderer.invoke("get-shared-state"),
  set: (newState) => ipcRenderer.invoke("set-shared-state", newState),
  discordrpc: (AnimeName, Episode) =>
    ipcRenderer.invoke("update-discordrpc", AnimeName, Episode),
  on: (channel, callback) => {
    if (!ALLOWED_IPC_CHANNELS.has(channel)) {
      console.warn(
        `[Security Warning] Blocked subscription to unauthorized IPC channel: ${channel}`,
      );
      return () => {};
    }
    const listener = (_event, data) => callback(data);
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  },
  marketplace: (AnimeManga) => ipcRenderer.send("marketplace", AnimeManga),
  extensions: (
    TaskType,
    AnimeManga,
    ExtentionName,
    RepoOwner = "TheYogMehta",
    RepoBaseUrl,
    MinAppVersion,
  ) =>
    ipcRenderer.invoke(
      "extensions",
      TaskType,
      AnimeManga,
      ExtentionName,
      RepoOwner,
      RepoBaseUrl,
      MinAppVersion,
    ),
  getMarketplace: (activeType) =>
    ipcRenderer.invoke("get-marketplace", activeType),
  getExtensionRepos: () => ipcRenderer.invoke("get-extension-repos"),
  addExtensionRepo: (url) => ipcRenderer.invoke("add-extension-repo", url),
  removeExtensionRepo: (identifier) =>
    ipcRenderer.invoke("remove-extension-repo", identifier),
  restoreDefaultExtensionRepo: () =>
    ipcRenderer.invoke("restore-default-extension-repo"),
  checkWhatsNew: () => ipcRenderer.invoke("check-whats-new"),
  // null when the default icon is used; setAppIcon(null) goes back to it
  getAppIcon: () => ipcRenderer.invoke("get-app-icon"),
  setAppIcon: (dataUrl) => ipcRenderer.invoke("set-app-icon", dataUrl),
  disableWhatsNew: () => ipcRenderer.invoke("disable-whats-new"),
  ensureCfBypass: (url, referer) =>
    ipcRenderer.invoke("ensure-cf-bypass", url, referer),
  getSettings: (keys) => ipcRenderer.invoke("get-settings", keys),
  updateSetting: (key, value) =>
    ipcRenderer.invoke("update-setting", key, value),
  updateSettings: (settingsObj) =>
    ipcRenderer.invoke("update-settings", settingsObj),
  checkForUpdate: () => ipcRenderer.invoke("check-for-update"),
  downloadUpdate: () => ipcRenderer.invoke("download-update"),
  installUpdate: () => ipcRenderer.invoke("install-update"),
  getAppVersion: () => ipcRenderer.invoke("get-app-version"),
  openLocalPath: (targetPath, openFolder) =>
    ipcRenderer.invoke("open-local-path", targetPath, openFolder),
  selectDirectory: (currentPath) =>
    ipcRenderer.invoke("select-directory", currentPath),
  playInMpv: (options) => ipcRenderer.invoke("play-in-mpv", options),
  controlMpv: (command, args) =>
    ipcRenderer.invoke("control-mpv", command, args),
  watchTogether: {
    takeLink: () => ipcRenderer.invoke("watch-together-take-link"),
    setInRoom: (inRoom) =>
      ipcRenderer.send("watch-together-in-room", inRoom === true),
    mpv: (action) => ipcRenderer.invoke("watch-together-mpv", action),
    hasProvider: (type, provider) =>
      ipcRenderer.invoke("watch-together-has-provider", type, provider),
  },
});

function subscribe(channel, callback) {
  const listener = (_event, data) => callback(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

/** @type {import("./whisper/types").SubgenAPI} */
const subgenAPI = {
  getStatus: () => ipcRenderer.invoke("subgen:getStatus"),
  getLogs: () => ipcRenderer.invoke("subgen:getLogs"),
  install: (options) => ipcRenderer.invoke("subgen:install", options),
  start: () => ipcRenderer.invoke("subgen:start"),
  stop: () => ipcRenderer.invoke("subgen:stop"),
  setConfig: (config) => ipcRenderer.invoke("subgen:setConfig", config),
  cancelJob: (jobId) => ipcRenderer.invoke("subgen:cancelJob", jobId),
  acknowledgeWarning: () => ipcRenderer.invoke("subgen:acknowledgeWarning"),
  onStatus: (callback) => subscribe("subgen:onStatus", callback),
  onLog: (callback) => subscribe("subgen:onLog", callback),
};

/** @type {import("./whisper/types").DownloadsAPI} */
const downloadsAPI = {
  onUpdate: (callback) => subscribe("downloads:onUpdate", callback),
};

contextBridge.exposeInMainWorld("subgenAPI", subgenAPI);
contextBridge.exposeInMainWorld("downloadsAPI", downloadsAPI);
contextBridge.exposeInMainWorld("electron", true);
