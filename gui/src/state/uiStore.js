import { create } from "zustand";
import { createJSONStorage, persist, subscribeWithSelector } from "zustand/middleware";
import {
  ALLOWED_MEDIA_TYPES,
  ALLOWED_SETTINGS_TABS,
  MAX_HISTORY_ENTRIES,
  UI_STATE_STORAGE_KEY,
  UI_STATE_VERSION,
  getDefaultPersistedUIState,
  pickPersistedUIState,
  sanitizeNavParams,
  sanitizePersistedUIState,
  trimInfoViewLru,
} from "./uiStateSchema.js";
import {
  hydrateUIStateFromBackend,
  isApplyingBackendUIState,
  localUIStateStorage,
  scheduleBackendUIStateSync,
} from "./uiStorage.js";

function withPersistedUpdate(state, updater) {
  const partial = typeof updater === "function" ? updater(state) : updater;
  return {
    ...partial,
    updatedAt: Date.now(),
    dirtyBeforeBackendSync: state.hasSyncedBackend
      ? state.dirtyBeforeBackendSync
      : true,
  };
}

export function createUIStore(options = {}) {
  const { storage = localUIStateStorage } = options;
  const defaults = getDefaultPersistedUIState();

  const store = create(
    subscribeWithSelector(
      persist(
        (set) => ({
          ...defaults,

          // Hydration & sync tracking (ephemeral)
          hasHydratedLocal: false,
          hasSyncedBackend: false,
          dirtyBeforeBackendSync: false,

          // Ephemeral cache & transient UI state (excluded from persist)
          catalogCache: {},
          activePlayerParams: null,
          playerKey: 0,
          reloadCounter: 0,
          whatsNew: null,
          toasts: [],

          navigateTo: (view, params = {}) =>
            set((state) => {
              const safeView =
                view === "read"
                  ? "read"
                  : sanitizePersistedUIState({ history: [{ view, params }] })
                      .history[0].view;
              const safeParams =
                safeView === "read"
                  ? { ...(params || {}) }
                  : sanitizeNavParams(params);
              const nextHistory = [
                ...state.history,
                { view: safeView, params: safeParams },
              ].slice(-MAX_HISTORY_ENTRIES);
              return withPersistedUpdate(state, { history: nextHistory });
            }),

          navigateBack: () =>
            set((state) => {
              if (state.history.length <= 1) return state;
              return withPersistedUpdate(state, {
                history: state.history.slice(0, state.history.length - 1),
              });
            }),

          setRootView: (view, params = {}) =>
            set((state) => {
              const sanitized = sanitizePersistedUIState({
                history: [{ view, params }],
              });
              return withPersistedUpdate(state, { history: sanitized.history });
            }),

          setHistory: (updater) =>
            set((state) => {
              const nextRaw =
                typeof updater === "function" ? updater(state.history) : updater;
              const nextHistory = Array.isArray(nextRaw) && nextRaw.length > 0
                ? nextRaw.slice(-MAX_HISTORY_ENTRIES)
                : [{ view: "home", params: {} }];
              return withPersistedUpdate(state, { history: nextHistory });
            }),

          updateHistoryParamsByMediaId: (oldId, newId) =>
            set((state) => {
              if (!oldId || !newId) return state;
              const oldStr = String(oldId);
              const nextHistory = state.history.map((item) => {
                if (item.params && String(item.params.id) === oldStr) {
                  return {
                    ...item,
                    params: {
                      ...item.params,
                      id: newId,
                    },
                  };
                }
                return item;
              });
              const nextPlayer =
                state.activePlayerParams &&
                String(state.activePlayerParams.id) === oldStr
                  ? { ...state.activePlayerParams, id: newId }
                  : state.activePlayerParams;

              const nextInfoView = { ...state.infoView };
              for (const key of Object.keys(nextInfoView)) {
                const sepIdx = key.indexOf(":");
                if (sepIdx > 0 && key.slice(sepIdx + 1) === oldStr) {
                  const mediaPrefix = key.slice(0, sepIdx);
                  const newKey = `${mediaPrefix}:${newId}`;
                  if (!nextInfoView[newKey]) {
                    nextInfoView[newKey] = {
                      ...nextInfoView[key],
                      lastAccessedAt: Date.now(),
                    };
                  }
                  delete nextInfoView[key];
                }
              }

              return withPersistedUpdate(state, {
                history: nextHistory,
                activePlayerParams: nextPlayer,
                infoView: trimInfoViewLru(nextInfoView),
              });
            }),

          setContentType: (type) =>
            set((state) => {
              const safeType = ALLOWED_MEDIA_TYPES.has(type) ? type : "Anime";
              if (state.contentType === safeType) return state;
              return withPersistedUpdate(state, { contentType: safeType });
            }),

          toggleSidebar: () =>
            set((state) =>
              withPersistedUpdate(state, {
                isSidebarCollapsed: !state.isSidebarCollapsed,
              }),
            ),

          setSidebarCollapsed: (collapsed) =>
            set((state) =>
              withPersistedUpdate(state, {
                isSidebarCollapsed: Boolean(collapsed),
              }),
            ),

          setSettingsTab: (tab) =>
            set((state) => {
              const safeTab = ALLOWED_SETTINGS_TABS.has(tab) ? tab : "general";
              if (state.settingsTab === safeTab) return state;
              return withPersistedUpdate(state, { settingsTab: safeTab });
            }),

          setMarketplaceType: (type) =>
            set((state) => {
              const safeType = ALLOWED_MEDIA_TYPES.has(type) ? type : "Anime";
              if (state.marketplaceType === safeType) return state;
              return withPersistedUpdate(state, { marketplaceType: safeType });
            }),

          setCatalogState: (key, patch) =>
            set((state) => {
              if (!key || !patch || typeof patch !== "object") return state;
              const prevEntry = state.catalog[key] || {};
              const nextEntry = {
                ...prevEntry,
                ...patch,
              };
              return withPersistedUpdate(state, {
                catalog: {
                  ...state.catalog,
                  [key]: nextEntry,
                },
              });
            }),

          setInfoViewState: (key, patch) =>
            set((state) => {
              if (!key || !patch || typeof patch !== "object") return state;
              const prevEntry = state.infoView[key] || {};
              const nextMap = trimInfoViewLru({
                ...state.infoView,
                [key]: {
                  ...prevEntry,
                  ...patch,
                  lastAccessedAt: Date.now(),
                },
              });
              return withPersistedUpdate(state, { infoView: nextMap });
            }),

          setCatalogCache: (cacheKey, entry) =>
            set((state) => {
              if (!cacheKey) return state;
              const prevEntry = state.catalogCache[cacheKey] || {};
              const nextEntry =
                typeof entry === "function"
                  ? entry(prevEntry)
                  : { ...prevEntry, ...entry };
              return {
                catalogCache: {
                  ...state.catalogCache,
                  [cacheKey]: nextEntry,
                },
              };
            }),

          invalidateCatalogCache: (keys) =>
            set((state) => {
              if (!keys) return { catalogCache: {} };
              const next = { ...state.catalogCache };
              if (typeof keys === "function") {
                for (const k of Object.keys(next)) {
                  if (keys(k)) delete next[k];
                }
              } else if (Array.isArray(keys)) {
                for (const k of keys) {
                  delete next[k];
                }
              }
              return { catalogCache: next };
            }),

          setActivePlayerParams: (updater) =>
            set((state) => ({
              activePlayerParams:
                typeof updater === "function"
                  ? updater(state.activePlayerParams)
                  : updater,
            })),

          bumpPlayerKey: () =>
            set((state) => ({ playerKey: state.playerKey + 1 })),

          bumpReloadCounter: () =>
            set((state) => ({ reloadCounter: state.reloadCounter + 1 })),

          setWhatsNew: (whatsNew) => set({ whatsNew }),

          addToast: (title, body, icon) => {
            const id = `${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
            set((state) => {
              const trimmed =
                state.toasts.length >= 4
                  ? state.toasts.slice(state.toasts.length - 3)
                  : state.toasts;
              return {
                toasts: [
                  ...trimmed,
                  { id, title, body, icon, fadeOut: false },
                ],
              };
            });
            return id;
          },

          markToastFadeOut: (id) =>
            set((state) => ({
              toasts: state.toasts.map((t) =>
                t.id === id ? { ...t, fadeOut: true } : t,
              ),
            })),

          removeToast: (id) =>
            set((state) => ({
              toasts: state.toasts.filter((t) => t.id !== id),
            })),
        }),
        {
          name: UI_STATE_STORAGE_KEY,
          version: UI_STATE_VERSION,
          storage: createJSONStorage(() => storage),
          partialize: (state) => pickPersistedUIState(state),
          merge: (persistedState, currentState) => {
            const clean = sanitizePersistedUIState(persistedState);
            return {
              ...currentState,
              ...clean,
              hasHydratedLocal: true,
            };
          },
        },
      ),
    ),
  );

  return store;
}

export const useUIStore = createUIStore();

// Sync persisted slice mutations to backend SQLite (debounced).
useUIStore.subscribe(
  (state) => state.updatedAt,
  (updatedAt, prevUpdatedAt) => {
    if (!updatedAt || updatedAt === prevUpdatedAt) return;
    if (isApplyingBackendUIState()) return;
    scheduleBackendUIStateSync(useUIStore.getState());
  },
);

export function initUIStatePersistence() {
  return hydrateUIStateFromBackend(useUIStore);
}
