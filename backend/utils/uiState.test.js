// Run: NODE_PATH=electron/node_modules node --test backend/utils/uiState.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sv-uistate-"));
const prevDataDir = process.env.STRAWVERSE_DATA_DIR;
process.env.STRAWVERSE_DATA_DIR = tmpDir;

const {
  UI_STATE_VERSION,
  UI_STATE_MAX_BYTES,
  MAX_HISTORY_ENTRIES,
  MAX_INFOVIEW_ENTRIES,
  sanitizeUIState,
  validateWindowBounds,
} = require("./uiState");
const { initDatabase } = require("./db");
const systemRouter = require("../routes/system");

test.after(() => {
  if (prevDataDir === undefined) {
    delete process.env.STRAWVERSE_DATA_DIR;
  } else {
    process.env.STRAWVERSE_DATA_DIR = prevDataDir;
  }
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch (_) {}
});

function invokeRoute(router, method, routePath, body = {}) {
  const layer = router.stack.find(
    (item) =>
      item.route &&
      item.route.path === routePath &&
      item.route.methods[method.toLowerCase()],
  );
  if (!layer) {
    throw new Error(`Route ${method} ${routePath} not found`);
  }
  const handler = layer.route.stack[layer.route.stack.length - 1].handle;
  return new Promise((resolve, reject) => {
    let statusCode = 200;
    const req = { method: method.toUpperCase(), path: routePath, body };
    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(payload) {
        resolve({ status: statusCode, body: payload });
        return this;
      },
    };
    Promise.resolve(handler(req, res)).catch(reject);
  });
}

test("sanitizeUIState strips read views, autoPlay, prototype keys, and enforces caps", () => {
  const rawHistory = [];
  for (let i = 0; i < 25; i++) {
    rawHistory.push({
      view: "info",
      params: { id: `id-${i}`, type: "Anime", autoPlay: true },
    });
  }
  rawHistory.push({
    view: "read",
    params: { id: "manga-1", chapter: 5 },
  });

  const rawInfoView = {};
  for (let i = 0; i < 35; i++) {
    rawInfoView[`Anime:item-${i}`] = {
      selectedSeason: String(i),
      dubSelect: i % 2 === 0 ? "dub" : "sub",
      sortOrder: "desc",
      scrollTop: i * 10,
      lastAccessedAt: 1000 + i,
    };
  }

  const malicious = JSON.parse(
    '{"version":1,"updatedAt":12345,"contentType":"Invalid","settingsTab":"bad","isSidebarCollapsed":true,"catalog":{"__proto__":{"polluted":true},"home:Anime":{"source":"mal","filters":{"tag":"Watching"},"searchQuery":"one piece","currentPage":2,"scrollTop":420}}}'
  );
  malicious.history = rawHistory;
  malicious.infoView = rawInfoView;

  const clean = sanitizeUIState(malicious);
  assert.ok(clean);
  assert.strictEqual(clean.version, UI_STATE_VERSION);
  assert.strictEqual(clean.contentType, "Anime");
  assert.strictEqual(clean.settingsTab, "general");
  assert.strictEqual(clean.isSidebarCollapsed, true);
  assert.strictEqual(clean.history.length, MAX_HISTORY_ENTRIES);
  assert.ok(clean.history.every((h) => h.view !== "read"));
  assert.ok(clean.history.every((h) => h.params.autoPlay === undefined));
  assert.strictEqual(Object.keys(clean.infoView).length, MAX_INFOVIEW_ENTRIES);
  assert.strictEqual(clean.infoView["Anime:item-0"], undefined);
  assert.ok(clean.infoView["Anime:item-34"]);
  assert.strictEqual(({}).polluted, undefined);
  assert.strictEqual(clean.catalog["home:Anime"].scrollTop, 420);

  assert.strictEqual(sanitizeUIState({ version: 999 }), null);
});

test("validateWindowBounds clamps minimum size and drops off-screen coordinates", () => {
  const displayLookup = () => ({
    workArea: { x: 0, y: 0, width: 1920, height: 1080 },
  });

  const valid = validateWindowBounds(
    { x: 100, y: 120, width: 1280, height: 800, isMaximized: false },
    displayLookup,
  );
  assert.deepStrictEqual(valid, {
    x: 100,
    y: 120,
    width: 1280,
    height: 800,
    isMaximized: false,
  });

  const offscreen = validateWindowBounds(
    { x: 5000, y: 5000, width: 800, height: 600, isMaximized: true },
    displayLookup,
  );
  assert.deepStrictEqual(offscreen, {
    width: 1000,
    height: 750,
    isMaximized: true,
  });
});

test("GET and PUT /api/state/ui validate size/schema and persist to SQLite", async () => {
  await initDatabase();

  const initialRes = await invokeRoute(systemRouter, "GET", "/api/state/ui");
  assert.strictEqual(initialRes.status, 200);
  assert.deepStrictEqual(initialRes.body, { ok: true, state: null });

  const badRes = await invokeRoute(systemRouter, "PUT", "/api/state/ui", {
    state: "invalid",
  });
  assert.strictEqual(badRes.status, 400);

  const oversizedRes = await invokeRoute(systemRouter, "PUT", "/api/state/ui", {
    state: {
      version: 1,
      catalog: {
        "home:Anime": {
          filters: { blob: "a".repeat(UI_STATE_MAX_BYTES + 100) },
        },
      },
    },
  });
  assert.strictEqual(oversizedRes.status, 413);

  const putRes = await invokeRoute(systemRouter, "PUT", "/api/state/ui", {
    state: {
      version: 1,
      updatedAt: 55555,
      contentType: "Movies",
      isSidebarCollapsed: true,
      settingsTab: "player",
      marketplaceType: "Movies",
      history: [
        { view: "home", params: {} },
        { view: "info", params: { id: "movie:123", type: "Movies", autoPlay: true } },
        { view: "read", params: { id: "manga:1" } },
      ],
      catalog: {
        "home:Movies": {
          source: "provider",
          filters: { tag: "Plan to Watch" },
          searchQuery: "dune",
          currentPage: 3,
          scrollTop: 810,
        },
      },
      infoView: {
        "Movies:movie:123": {
          selectedSeason: "2",
          dubSelect: "sub",
          sortOrder: "desc",
          scrollTop: 320,
          lastAccessedAt: 55555,
        },
      },
    },
  });
  assert.strictEqual(putRes.status, 200);
  assert.strictEqual(putRes.body.ok, true);
  assert.strictEqual(putRes.body.state.history.length, 2);
  assert.strictEqual(putRes.body.state.history[1].params.autoPlay, undefined);

  const getRes = await invokeRoute(systemRouter, "GET", "/api/state/ui");
  assert.strictEqual(getRes.status, 200);
  assert.strictEqual(getRes.body.ok, true);
  assert.strictEqual(getRes.body.state.contentType, "Movies");
  assert.strictEqual(getRes.body.state.settingsTab, "player");
  assert.strictEqual(getRes.body.state.catalog["home:Movies"].searchQuery, "dune");
  assert.strictEqual(getRes.body.state.infoView["Movies:movie:123"].selectedSeason, "2");
});
