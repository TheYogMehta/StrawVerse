const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const http = require("node:http");

function withTempServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test("POST /api/history/unhide dispatches to /api/history/hide without infinite recursion", async () => {
  const libraryRouter = require("../routes/library");
  let capturedParams = null;
  const origDb = global.db;
  global.db = {
    prepare: () => ({
      run: async (...args) => {
        capturedParams = args;
        return { changes: 1 };
      },
    }),
  };

  const app = express();
  app.use(express.json());
  app.use(libraryRouter);
  const srv = await withTempServer(app);

  try {
    const res = await fetch(`${srv.baseUrl}/api/history/unhide`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mediaId: "123", type: "Anime" }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.hidden, 0);
    assert.deepEqual(capturedParams, [0, "123"]);
  } finally {
    global.db = origDb;
    await srv.close();
  }
});

test("GET /api/cache/stats awaits getCacheStats and returns numeric fields", async () => {
  const ImageCacheManager = require("./ImageCacheManager");
  const origGetStats = ImageCacheManager.getCacheStats;
  ImageCacheManager.getCacheStats = async () => ({
    filesCount: 42,
    sizeInBytes: 1024,
  });

  const systemRouter = require("../routes/system");
  const app = express();
  app.use(systemRouter);
  const srv = await withTempServer(app);

  try {
    const res = await fetch(`${srv.baseUrl}/api/cache/stats`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { filesCount: 42, sizeInBytes: 1024 });
  } finally {
    ImageCacheManager.getCacheStats = origGetStats;
    await srv.close();
  }
});

test("GET /api/cast/stream blocks localPath outside allowed media directories", async () => {
  const tmpFile = path.join(
    os.tmpdir(),
    `strawverse-cast-sec-${Date.now()}.mp4`,
  );
  fs.writeFileSync(tmpFile, "secret");

  const castRouter = require("../routes/cast");
  const app = express();
  app.use(castRouter);
  const srv = await withTempServer(app);

  try {
    const res = await fetch(
      `${srv.baseUrl}/api/cast/stream?path=${encodeURIComponent(tmpFile)}`,
    );
    assert.equal(res.status, 403);
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch (_) {}
    await srv.close();
  }
});

test("trackerSync DB resolvers await async mappingDb adapters (Android)", async () => {
  const origMappingDb = global.mappingDb;
  global.mappingDb = {
    prepare: (sql) => ({
      get: async (...args) => {
        if (sql.includes("SELECT anilist_id")) {
          return { anilist_id: 9991 + Number(args[1] === 10) };
        }
        if (sql.includes("SELECT malid FROM anilist_map")) {
          return { malid: 777 };
        }
        if (sql.includes("SELECT mangabaka_id")) {
          return { mangabaka_id: 555 };
        }
        if (sql.includes("SELECT malid FROM mangabaka_map")) {
          return { malid: 888 };
        }
        return null;
      },
    }),
  };

  try {
    const tsPath = require.resolve("./trackerSync");
    delete require.cache[tsPath];
    const trackerSync = require("./trackerSync");
    assert.equal(await trackerSync.resolveAnilistIdFromDb("Anime", 10), 9992);
    assert.equal(
      await trackerSync.resolveMalIdFromAnilistDb("Anime", 9992),
      777,
    );
    assert.equal(await trackerSync.resolveMangaBakaIdFromDb(10, null), 555);
    assert.equal(await trackerSync.resolveMalIdFromMangaBakaDb(555), 888);
  } finally {
    global.mappingDb = origMappingDb;
  }
});
