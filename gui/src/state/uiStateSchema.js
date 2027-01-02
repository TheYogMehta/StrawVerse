export const UI_STATE_VERSION = 1;
export const UI_STATE_STORAGE_KEY = "strawverse.uiState.v1";
export const MAX_HISTORY_ENTRIES = 20;
export const MAX_INFOVIEW_ENTRIES = 30;
export const MAX_CATALOG_ENTRIES = 24;

export const ALLOWED_VIEWS = new Set([
  "home",
  "discover",
  "filters",
  "info",
  "downloads",
  "logs",
  "settings",
  "marketplace",
  "subgenerator",
]);

export const ALLOWED_MEDIA_TYPES = new Set(["Anime", "Movies", "Manga"]);

export const ALLOWED_SETTINGS_TABS = new Set([
  "general",
  "anime",
  "manga",
  "movies",
  "player",
  "tags",
  "history",
  "changelog",
  "about",
]);

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isPlainObject(val) {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

function clampNonNegativeNumber(val, fallback = 0, max = 1e7) {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(n, max);
}

function clampPositiveInt(val, fallback = 1, max = 100000) {
  const n = parseInt(val, 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, max);
}

function sanitizeShallowValue(val, depth = 0) {
  if (val === null || val === undefined) return val === null ? null : undefined;
  if (typeof val === "boolean") return val;
  if (typeof val === "number") return Number.isFinite(val) ? val : undefined;
  if (typeof val === "string") return val.slice(0, 1024);
  if (depth >= 2) return undefined;
  if (Array.isArray(val)) {
    return val
      .slice(0, 50)
      .map((item) => sanitizeShallowValue(item, depth + 1))
      .filter((item) => item !== undefined);
  }
  if (isPlainObject(val)) {
    const out = {};
    for (const [k, v] of Object.entries(val).slice(0, 40)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      const clean = sanitizeShallowValue(v, depth + 1);
      if (clean !== undefined) out[k] = clean;
    }
    return out;
  }
  return undefined;
}

export function sanitizeNavParams(params) {
  if (!isPlainObject(params)) return {};
  const clean = {};
  for (const [k, v] of Object.entries(params).slice(0, 30)) {
    if (FORBIDDEN_KEYS.has(k) || k === "autoPlay") continue;
    const sanitized = sanitizeShallowValue(v, 0);
    if (sanitized !== undefined) {
      clean[k] = sanitized;
    }
  }
  return clean;
}

export function sanitizeHistoryForPersistence(rawHistory) {
  if (!Array.isArray(rawHistory)) {
    return [{ view: "home", params: {} }];
  }
  const filtered = [];
  for (const entry of rawHistory) {
    if (!isPlainObject(entry)) continue;
    if (entry.view === "read") continue;
    if (!ALLOWED_VIEWS.has(entry.view)) continue;
    filtered.push({
      view: entry.view,
      params: sanitizeNavParams(entry.params),
    });
  }
  if (filtered.length === 0) {
    return [{ view: "home", params: {} }];
  }
  return filtered.slice(-MAX_HISTORY_ENTRIES);
}

export function sanitizeCatalogMap(rawCatalog) {
  if (!isPlainObject(rawCatalog)) return {};
  const out = {};
  for (const [key, entry] of Object.entries(rawCatalog).slice(
    0,
    MAX_CATALOG_ENTRIES,
  )) {
    if (FORBIDDEN_KEYS.has(key) || !isPlainObject(entry)) continue;
    const filters = isPlainObject(entry.filters)
      ? sanitizeShallowValue(entry.filters, 0) || {}
      : {};
    const source =
      typeof entry.source === "string" && entry.source.length <= 128
        ? entry.source
        : "mal";
    const discoverTab =
      typeof entry.discoverTab === "string" && entry.discoverTab.length <= 64
        ? entry.discoverTab
        : "latest";
    out[key] = {
      source,
      filters,
      searchQuery:
        typeof entry.searchQuery === "string"
          ? entry.searchQuery.slice(0, 512)
          : "",
      currentPage: clampPositiveInt(entry.currentPage, 1),
      scrollTop: clampNonNegativeNumber(entry.scrollTop, 0),
      calendarScrollTop: clampNonNegativeNumber(entry.calendarScrollTop, 0),
      discoverTab,
      isFilterPanelOpen: Boolean(entry.isFilterPanelOpen),
    };
  }
  return out;
}

export function trimInfoViewLru(rawInfoView) {
  if (!isPlainObject(rawInfoView)) return {};
  const entries = [];
  for (const [key, entry] of Object.entries(rawInfoView)) {
    if (FORBIDDEN_KEYS.has(key) || !isPlainObject(entry)) continue;
    let selectedSeason = null;
    if (entry.selectedSeason === "all") {
      selectedSeason = "all";
    } else if (
      entry.selectedSeason !== null &&
      entry.selectedSeason !== undefined &&
      entry.selectedSeason !== ""
    ) {
      const sNum = parseInt(entry.selectedSeason, 10);
      if (Number.isInteger(sNum) && sNum >= 0 && sNum <= 9999) {
        selectedSeason = String(sNum);
      }
    }
    const dubSelect =
      entry.dubSelect === "sub" ||
      entry.dubSelect === "dub" ||
      entry.dubSelect === "hsub"
        ? entry.dubSelect
        : null;
    const sortOrder =
      entry.sortOrder === "asc" || entry.sortOrder === "desc"
        ? entry.sortOrder
        : null;
    entries.push([
      key.slice(0, 256),
      {
        selectedSeason,
        dubSelect,
        sortOrder,
        scrollTop: clampNonNegativeNumber(entry.scrollTop, 0),
        lastAccessedAt: clampNonNegativeNumber(
          entry.lastAccessedAt,
          0,
          Number.MAX_SAFE_INTEGER,
        ),
      },
    ]);
  }
  entries.sort((a, b) => b[1].lastAccessedAt - a[1].lastAccessedAt);
  const out = {};
  for (const [k, v] of entries.slice(0, MAX_INFOVIEW_ENTRIES)) {
    out[k] = v;
  }
  return out;
}

export function getDefaultPersistedUIState() {
  return {
    version: UI_STATE_VERSION,
    updatedAt: 0,
    history: [{ view: "home", params: {} }],
    contentType: "Anime",
    isSidebarCollapsed: false,
    settingsTab: "general",
    marketplaceType: "Anime",
    catalog: {},
    infoView: {},
  };
}

export function sanitizePersistedUIState(raw) {
  if (!isPlainObject(raw)) return getDefaultPersistedUIState();
  if (raw.version !== undefined && raw.version !== UI_STATE_VERSION) {
    return getDefaultPersistedUIState();
  }
  return {
    version: UI_STATE_VERSION,
    updatedAt: clampNonNegativeNumber(
      raw.updatedAt,
      0,
      Number.MAX_SAFE_INTEGER,
    ),
    history: sanitizeHistoryForPersistence(raw.history),
    contentType: ALLOWED_MEDIA_TYPES.has(raw.contentType)
      ? raw.contentType
      : "Anime",
    isSidebarCollapsed: Boolean(raw.isSidebarCollapsed),
    settingsTab: ALLOWED_SETTINGS_TABS.has(raw.settingsTab)
      ? raw.settingsTab
      : "general",
    marketplaceType: ALLOWED_MEDIA_TYPES.has(raw.marketplaceType)
      ? raw.marketplaceType
      : "Anime",
    catalog: sanitizeCatalogMap(raw.catalog),
    infoView: trimInfoViewLru(raw.infoView),
  };
}

export function pickPersistedUIState(state) {
  return {
    version: UI_STATE_VERSION,
    updatedAt: state?.updatedAt || 0,
    history: sanitizeHistoryForPersistence(state?.history),
    contentType: ALLOWED_MEDIA_TYPES.has(state?.contentType)
      ? state.contentType
      : "Anime",
    isSidebarCollapsed: Boolean(state?.isSidebarCollapsed),
    settingsTab: ALLOWED_SETTINGS_TABS.has(state?.settingsTab)
      ? state.settingsTab
      : "general",
    marketplaceType: ALLOWED_MEDIA_TYPES.has(state?.marketplaceType)
      ? state.marketplaceType
      : "Anime",
    catalog: sanitizeCatalogMap(state?.catalog),
    infoView: trimInfoViewLru(state?.infoView),
  };
}

/**
 * Reconcile localStorage-hydrated state with authoritative backend SQLite state.
 */
export function reconcilePersistedState(
  localState,
  backendState,
  dirtyBeforeBackendSync = false,
) {
  const cleanLocal = sanitizePersistedUIState(localState);
  if (!backendState || !isPlainObject(backendState)) {
    return {
      winner: "local",
      state: cleanLocal,
      shouldPushToBackend: Boolean(dirtyBeforeBackendSync || cleanLocal.updatedAt > 0),
    };
  }

  const cleanBackend = sanitizePersistedUIState(backendState);
  if (dirtyBeforeBackendSync && cleanLocal.updatedAt >= cleanBackend.updatedAt) {
    return {
      winner: "local",
      state: cleanLocal,
      shouldPushToBackend: true,
    };
  }

  if (cleanBackend.updatedAt > cleanLocal.updatedAt || !dirtyBeforeBackendSync) {
    return {
      winner: "backend",
      state: cleanBackend,
      shouldPushToBackend: false,
    };
  }

  return {
    winner: "local",
    state: cleanLocal,
    shouldPushToBackend: false,
  };
}
