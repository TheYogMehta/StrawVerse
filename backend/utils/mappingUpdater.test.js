const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

test("ensureMappingTablesExist drops leftover *_old backup tables and repairs child FK references", async (t) => {
  const prevDataDir = process.env.STRAWVERSE_DATA_DIR;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sv-map-"));
  process.env.STRAWVERSE_DATA_DIR = tmpDir;

  t.after(() => {
    if (prevDataDir === undefined) {
      delete process.env.STRAWVERSE_DATA_DIR;
    } else {
      process.env.STRAWVERSE_DATA_DIR = prevDataDir;
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {}
  });

  const db = require("./db");
  const { ensureMappingTablesExist } = require("./mappingUpdater");

  await ensureMappingTablesExist();
  await db.mappingExec(`
    INSERT INTO anime (uid, malid, title) VALUES ('mal:123', 123, 'Test Anime');
    CREATE TABLE anime_old (malid INTEGER PRIMARY KEY, title TEXT);
    INSERT INTO anime_old VALUES (123, 'Test Anime');
    CREATE TABLE child_ext (id TEXT PRIMARY KEY, malid INTEGER REFERENCES anime_old(malid));
    INSERT INTO child_ext VALUES ('c1', 123);
  `);

  await ensureMappingTablesExist();

  const tables = await db.mappingQueryAll(
    "SELECT name, sql FROM sqlite_master WHERE type='table'",
  );
  const names = tables.map((r) => r.name);
  assert.strictEqual(names.includes("anime_old"), false);
  assert.strictEqual(names.includes("anime"), true);
  const child = tables.find((r) => r.name === "child_ext");
  assert.ok(child);
  assert.ok(!child.sql.includes("anime_old"));
  assert.ok(child.sql.includes("anime(malid)"));
  const rows = (await db.mappingQueryAll("SELECT * FROM child_ext")).map(
    (r) => ({ ...r }),
  );
  assert.deepStrictEqual(rows, [{ id: "c1", malid: 123 }]);
});
