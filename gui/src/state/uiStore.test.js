// Run: NODE_PATH=gui/node_modules node --test gui/src/state/uiStore.test.js
import test from "node:test";
import assert from "node:assert";
import { createUIStore } from "./uiStore.js";
import {
  UI_STATE_STORAGE_KEY,
  reconcilePersistedState,
} from "./uiStateSchema.js";

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, val) => map.set(key, String(val)),
    removeItem: (key) => map.delete(key),
    dump: (key) => (map.has(key) ? JSON.parse(map.get(key)) : null),
  };
}

test("createUIStore hydrates from storage safely and strips read/autoPlay", () => {
  const storage = createMemoryStorage({
    [UI_STATE_STORAGE_KEY]: JSON.stringify({
      version: 1,
      state: {
        version: 1,
        updatedAt: 100,
        contentType: "Movies",
        isSidebarCollapsed: true,
        settingsTab: "player",
        marketplaceType: "Manga",
        history: [
          { view: "home", params: {} },
          { view: "info", params: { id: "movie:1", autoPlay: true } },
          { view: "read", params: { id: "manga:2" } },
        ],
      },
    }),
  });

  const store = createUIStore({ storage });
  const state = store.getState();

  assert.strictEqual(state.hasHydratedLocal, true);
  assert.strictEqual(state.contentType, "Movies");
  assert.strictEqual(state.isSidebarCollapsed, true);
  assert.strictEqual(state.settingsTab, "player");
  assert.strictEqual(state.marketplaceType, "Manga");
  assert.strictEqual(state.history.length, 2);
  assert.strictEqual(state.history[1].view, "info");
  assert.strictEqual(state.history[1].params.autoPlay, undefined);
});

test("store actions update persisted slices and exclude ephemeral slices from storage", () => {
  const storage = createMemoryStorage();
  const store = createUIStore({ storage });

  store.getState().setContentType("Manga");
  store.getState().toggleSidebar();
  store.getState().setSettingsTab("tags");
  store.getState().setCatalogState("home:Manga", {
    source: "provider",
    filters: { tag: "Reading" },
    searchQuery: "berserk",
    currentPage: 2,
    scrollTop: 512,
  });
  store.getState().setInfoViewState("Manga:101", {
    selectedSeason: null,
    sortOrder: "desc",
    scrollTop: 240,
  });
  store.getState().setCatalogCache("Manga_local", {
    data: { results: [{ id: "101" }], totalPages: 1, currentPage: 1, hasNextPage: false },
  });
  store.getState().setActivePlayerParams({ id: "101" });
  store.getState().addToast("Hello", "World", "success");

  const persisted = storage.dump(UI_STATE_STORAGE_KEY);
  assert.ok(persisted?.state);
  assert.strictEqual(persisted.state.contentType, "Manga");
  assert.strictEqual(persisted.state.isSidebarCollapsed, true);
  assert.strictEqual(persisted.state.settingsTab, "tags");
  assert.strictEqual(persisted.state.catalog["home:Manga"].searchQuery, "berserk");
  assert.strictEqual(persisted.state.infoView["Manga:101"].scrollTop, 240);
  assert.strictEqual(persisted.state.catalogCache, undefined);
  assert.strictEqual(persisted.state.activePlayerParams, undefined);
  assert.strictEqual(persisted.state.toasts, undefined);
});

test("updateHistoryParamsByMediaId migrates history, activePlayerParams, and infoView keys", () => {
  const storage = createMemoryStorage();
  const store = createUIStore({ storage });

  store.getState().navigateTo("info", { id: "old-1", type: "Anime" });
  store.getState().setInfoViewState("Anime:old-1", { scrollTop: 333, dubSelect: "dub" });
  store.getState().setActivePlayerParams({ id: "old-1", ep: 1 });

  store.getState().updateHistoryParamsByMediaId("old-1", "new-2");

  const s = store.getState();
  assert.strictEqual(s.history[1].params.id, "new-2");
  assert.strictEqual(s.activePlayerParams.id, "new-2");
  assert.strictEqual(s.infoView["Anime:old-1"], undefined);
  assert.strictEqual(s.infoView["Anime:new-2"].dubSelect, "dub");
});

test("reconcilePersistedState honors dirtyBeforeBackendSync and timestamps", () => {
  const localNewer = { version: 1, updatedAt: 500, contentType: "Movies" };
  const backendOlder = { version: 1, updatedAt: 200, contentType: "Anime" };

  const keepLocal = reconcilePersistedState(localNewer, backendOlder, true);
  assert.strictEqual(keepLocal.winner, "local");
  assert.strictEqual(keepLocal.state.contentType, "Movies");
  assert.strictEqual(keepLocal.shouldPushToBackend, true);

  const takeBackend = reconcilePersistedState(
    { version: 1, updatedAt: 100, contentType: "Anime" },
    { version: 1, updatedAt: 900, contentType: "Manga" },
    false,
  );
  assert.strictEqual(takeBackend.winner, "backend");
  assert.strictEqual(takeBackend.state.contentType, "Manga");
  assert.strictEqual(takeBackend.shouldPushToBackend, false);
});
