const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");
const axios = require("axios");
const http = require("http");
const https = require("https");

const mappingClient = axios.create({
  httpAgent: new http.Agent({ family: 4, keepAlive: true }),
  httpsAgent: new https.Agent({ family: 4, keepAlive: true }),
  timeout: 180000,
});
const { logger } = require("./AppLogger");
const { syncDomainConcurrencyFromMappingDb } = require("./domainConcurrency");
const {
  mappingQueryAll,
  mappingQueryOne,
  mappingRun,
  mappingExec,
  batchRun,
  closeDb,
  openDb,
  queryAll,
  queryOne,
  run,
} = require("./db");
const {
  getOSName,
  getUserDataPath,
  sanitizeFolderName,
  hasLocalMediaFiles,
} = require("./constants");
const {
  getDownloadsFolder,
  getEffectiveDownloadLocation,
  getEffectiveLibraryPaths,
} = require("./DirectoryMaker");
const { settingfetch } = require("./settings");
const {
  getMappingProviders,
  resolveMalIdFromMapping,
} = require("./mappingResolver");

const MAPPING_API_BASE =
  process.env.MAPPING_API_URL || "https://strawverse.theyogmehta.online";

async function dropAllTriggers() {
  try {
    const triggers = await mappingQueryAll(
      "SELECT name FROM sqlite_master WHERE type='trigger'",
    );
    for (const trigger of triggers) {
      await mappingRun(`DROP TRIGGER IF EXISTS "${trigger.name}"`);
    }
  } catch (e) {
    logger.error(`[mappingUpdater] Failed to drop triggers: ${e.message}`);
  }
}

let mappingSchemaEnsured = false;

async function ensureMappingTablesExist() {
  if (mappingSchemaEnsured) return;
  try {
    await mappingExec(`
      DROP TABLE IF EXISTS mapping_changelog;
      DROP TABLE IF EXISTS provider_metadata;
      CREATE TABLE IF NOT EXISTS sync_versions (
        table_name TEXT PRIMARY KEY,
        timestamp INTEGER DEFAULT 0,
        row_count INTEGER DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS unmapped_items (
        id TEXT NOT NULL,
        provider TEXT NOT NULL,
        media_type TEXT,
        name TEXT,
        image_url TEXT,
        type TEXT,
        episodes TEXT,
        status TEXT,
        season TEXT,
        year INTEGER,
        last_fetched TEXT,
        PRIMARY KEY (provider, id)
      );
      CREATE TABLE IF NOT EXISTS next_episodes (
        livechart_id TEXT,
        episode INTEGER,
        date TEXT,
        title TEXT,
        image TEXT,
        PRIMARY KEY (livechart_id, episode)
      );
      CREATE TABLE IF NOT EXISTS anime_relations (
        malid INTEGER,
        anilist_id INTEGER,
        related_malid INTEGER,
        related_anilist_id INTEGER,
        is_main INTEGER NOT NULL DEFAULT 0,
        sort_key INTEGER NOT NULL DEFAULT 99999
      );
      CREATE TABLE IF NOT EXISTS anime (
        uid TEXT PRIMARY KEY,
        malid INTEGER UNIQUE,
        anilist_id INTEGER,
        mal_ids TEXT,
        anilist_ids TEXT,
        title TEXT,
        type TEXT,
        episodes INTEGER,
        status TEXT,
        season TEXT,
        year INTEGER,
        image_url TEXT,
        livechart_id TEXT UNIQUE,
        has_mapping INTEGER DEFAULT 0,
        genres TEXT,
        studios TEXT,
        source TEXT,
        score REAL DEFAULT 0,
        popularity INTEGER DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS manga (
        uid TEXT PRIMARY KEY,
        malid INTEGER UNIQUE,
        anilist_id INTEGER,
        mangabaka_id INTEGER,
        mal_ids TEXT,
        anilist_ids TEXT,
        mangabaka_ids TEXT,
        title TEXT,
        type TEXT,
        chapters INTEGER,
        volumes INTEGER,
        status TEXT,
        season TEXT,
        year INTEGER,
        image_url TEXT,
        has_mapping INTEGER DEFAULT 0,
        genres TEXT,
        authors TEXT,
        artists TEXT,
        demographic TEXT,
        score REAL DEFAULT 0,
        popularity INTEGER DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS manga_relations (
        malid INTEGER,
        anilist_id INTEGER,
        mangabaka_id INTEGER,
        related_malid INTEGER,
        related_anilist_id INTEGER,
        related_mangabaka_id INTEGER,
        relation_type TEXT,
        sort_key INTEGER NOT NULL DEFAULT 99999,
        edited_at INTEGER DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS titles (
        malid INTEGER,
        anilist_id INTEGER,
        mangabaka_id INTEGER,
        mangaupdates_id INTEGER,
        media_type TEXT DEFAULT 'Anime',
        title TEXT NOT NULL,
        normalized_title TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_titles_norm ON titles(normalized_title);
      CREATE INDEX IF NOT EXISTS idx_titles_mal ON titles(malid);
    `);

    try {
      const legacyAT = await mappingQueryOne(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='anime_titles'",
      );
      if (legacyAT) {
        const curCnt =
          (await mappingQueryOne("SELECT COUNT(*) AS c FROM titles"))?.c || 0;
        if (curCnt === 0) {
          await mappingExec("DROP TABLE IF EXISTS titles;");
          await mappingExec("ALTER TABLE anime_titles RENAME TO titles;");
          await mappingExec(
            "CREATE INDEX IF NOT EXISTS idx_titles_norm ON titles(normalized_title); CREATE INDEX IF NOT EXISTS idx_titles_mal ON titles(malid);",
          );
        } else {
          await mappingExec("DROP TABLE IF EXISTS anime_titles;");
        }
        await mappingRun(
          "UPDATE OR IGNORE sync_versions SET table_name = 'titles' WHERE table_name = 'anime_titles'",
        );
        await mappingRun(
          "DELETE FROM sync_versions WHERE table_name = 'anime_titles'",
        );
      }
    } catch (_) {}

    try {
      const idxRows =
        (await mappingQueryAll(
          "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='titles' AND name IN ('idx_titles_uniq', 'idx_titles_malid', 'idx_titles_normalized', 'idx_titles_anilist', 'idx_titles_mangabaka')",
        )) || [];
      if (idxRows.length > 0) {
        for (const r of idxRows) {
          await mappingExec(`DROP INDEX IF EXISTS "${r.name}";`);
        }
        logger.info(
          `[mappingUpdater] Dropped ${idxRows.length} redundant titles index(es).`,
        );
      }
      mappingSchemaEnsured = true;
    } catch (_) {}

    try {
      for (const tbl of ["anime", "manga"]) {
        const cols = new Set(
          ((await mappingQueryAll(`PRAGMA table_info("${tbl}")`)) || []).map((c) => c.name),
        );
        if (cols.size > 0) {
          if (!cols.has("mal_ids")) await mappingExec(`ALTER TABLE "${tbl}" ADD COLUMN mal_ids TEXT;`);
          if (!cols.has("anilist_ids")) await mappingExec(`ALTER TABLE "${tbl}" ADD COLUMN anilist_ids TEXT;`);
          if (tbl === "anime") {
            if (!cols.has("studios")) await mappingExec(`ALTER TABLE anime ADD COLUMN studios TEXT;`);
            if (!cols.has("source")) await mappingExec(`ALTER TABLE anime ADD COLUMN source TEXT;`);
          }
          if (tbl === "manga") {
            if (!cols.has("mangabaka_ids")) await mappingExec(`ALTER TABLE manga ADD COLUMN mangabaka_ids TEXT;`);
            if (!cols.has("season")) await mappingExec(`ALTER TABLE manga ADD COLUMN season TEXT;`);
            if (!cols.has("year")) await mappingExec(`ALTER TABLE manga ADD COLUMN year INTEGER;`);
            if (!cols.has("authors")) await mappingExec(`ALTER TABLE manga ADD COLUMN authors TEXT;`);
            if (!cols.has("artists")) await mappingExec(`ALTER TABLE manga ADD COLUMN artists TEXT;`);
            if (!cols.has("demographic")) await mappingExec(`ALTER TABLE manga ADD COLUMN demographic TEXT;`);
          }
        }
      }
    } catch (_) {}

    // Migrate existing anime/manga tables to uid PK if needed so malid=NULL entries can sync
    try {
      const aCols = (await mappingQueryAll("PRAGMA table_info(anime)")) || [];
      const aUidCol = aCols.find((c) => c.name === "uid");
      if (aCols.length > 0 && (!aUidCol || aUidCol.pk !== 1)) {
        await mappingExec(`
          PRAGMA foreign_keys = OFF;
          PRAGMA legacy_alter_table = ON;
          ALTER TABLE anime RENAME TO anime_old;
          CREATE TABLE anime (
            uid TEXT PRIMARY KEY,
            malid INTEGER UNIQUE,
            anilist_id INTEGER,
            title TEXT,
            type TEXT,
            episodes INTEGER,
            status TEXT,
            season TEXT,
            year INTEGER,
            image_url TEXT,
            livechart_id TEXT UNIQUE,
            has_mapping INTEGER DEFAULT 0,
            genres TEXT,
            score REAL DEFAULT 0,
            popularity INTEGER DEFAULT 0
          );
          INSERT OR IGNORE INTO anime (uid, malid, title, type, episodes, status, season, year, image_url, livechart_id, has_mapping, genres)
          SELECT COALESCE(NULLIF(uid, ''), 'mal:' || malid), malid, title, type, episodes, status, season, year, image_url, livechart_id, has_mapping, genres FROM anime_old WHERE malid IS NOT NULL OR uid IS NOT NULL;
          DROP TABLE anime_old;
          DELETE FROM sync_versions WHERE table_name = 'anime';
          PRAGMA foreign_keys = ON;
        `);
      }
      const mCols = (await mappingQueryAll("PRAGMA table_info(manga)")) || [];
      const mUidCol = mCols.find((c) => c.name === "uid");
      if (mCols.length > 0 && (!mUidCol || mUidCol.pk !== 1)) {
        await mappingExec(`
          PRAGMA foreign_keys = OFF;
          PRAGMA legacy_alter_table = ON;
          ALTER TABLE manga RENAME TO manga_old;
          CREATE TABLE manga (
            uid TEXT PRIMARY KEY,
            malid INTEGER UNIQUE,
            anilist_id INTEGER,
            mangabaka_id INTEGER,
            title TEXT,
            type TEXT,
            chapters INTEGER,
            volumes INTEGER,
            status TEXT,
            image_url TEXT,
            has_mapping INTEGER DEFAULT 0,
            genres TEXT,
            score REAL DEFAULT 0,
            popularity INTEGER DEFAULT 0
          );
          INSERT OR IGNORE INTO manga (uid, malid, title, type, chapters, volumes, status, image_url, has_mapping, genres, score, popularity)
          SELECT COALESCE(NULLIF(uid, ''), 'mal:' || malid), malid, title, type, chapters, volumes, status, image_url, has_mapping, genres,
            ${mCols.some((c) => c.name === "score") ? "COALESCE(score, 0)" : "0"},
            ${mCols.some((c) => c.name === "popularity") ? "COALESCE(popularity, 0)" : "0"}
          FROM manga_old WHERE malid IS NOT NULL OR uid IS NOT NULL;
          DROP TABLE manga_old;
          DELETE FROM sync_versions WHERE table_name = 'manga';
          PRAGMA foreign_keys = ON;
        `);
      }
      await mappingExec(`
        PRAGMA foreign_keys = OFF;
        DROP TABLE IF EXISTS anime_old;
        DROP TABLE IF EXISTS anime_old__repair;
        DROP TABLE IF EXISTS manga_old;
        DROP TABLE IF EXISTS manga_old__repair;
      `);
      const brokenChildren =
        (await mappingQueryAll(
          "SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT IN ('anime_old', 'manga_old', 'anime_old__repair', 'manga_old__repair') AND (sql LIKE '%anime_old%' OR sql LIKE '%manga_old%')",
        )) || [];
      for (const ct of brokenChildren) {
        if (!ct?.name || !ct?.sql) continue;
        // Rename CREATE TABLE target BEFORE replacing *_old references so the
        // repair table name is never overwritten by the table reference fix.
        const fixedSql = ct.sql
          .replace(
            new RegExp(`CREATE\\s+TABLE\\s+"?${ct.name}"?`, "i"),
            `CREATE TABLE "${ct.name}__repair"`,
          )
          .replace(/\banime_old\b/g, "anime")
          .replace(/\bmanga_old\b/g, "manga");
        await mappingExec(`
          PRAGMA foreign_keys = OFF;
          PRAGMA legacy_alter_table = ON;
          DROP TABLE IF EXISTS "${ct.name}__repair";
          ${fixedSql};
          INSERT INTO "${ct.name}__repair" SELECT * FROM "${ct.name}";
          DROP TABLE "${ct.name}";
          ALTER TABLE "${ct.name}__repair" RENAME TO "${ct.name}";
        `);
      }

      // Drop leftover *_old temp tables after child FKs are repaired so FK
      // constraints referencing *_old do not block cleanup.
      if (existingTables.has("anime_old") && existingTables.has("anime")) {
        await mappingExec("PRAGMA foreign_keys = OFF; DROP TABLE IF EXISTS anime_old;");
      }
      if (existingTables.has("manga_old") && existingTables.has("manga")) {
        await mappingExec("PRAGMA foreign_keys = OFF; DROP TABLE IF EXISTS manga_old;");
      }
      await mappingExec(
        "PRAGMA legacy_alter_table = OFF; PRAGMA foreign_keys = ON;",
      );
    } catch (_) {}

    try {
      await mappingExec(`
        CREATE INDEX IF NOT EXISTS idx_unmapped_provider ON unmapped_items(provider);
        CREATE INDEX IF NOT EXISTS idx_unmapped_media_type ON unmapped_items(media_type);
        CREATE INDEX IF NOT EXISTS idx_next_episodes_date ON next_episodes(date);
        CREATE INDEX IF NOT EXISTS idx_anime_relations_malid ON anime_relations(malid);
        CREATE INDEX IF NOT EXISTS idx_anime_relations_al ON anime_relations(anilist_id);
        CREATE INDEX IF NOT EXISTS idx_anime_relations_rel_malid ON anime_relations(related_malid);
        CREATE INDEX IF NOT EXISTS idx_anime_relations_rel_al ON anime_relations(related_anilist_id);
        CREATE INDEX IF NOT EXISTS idx_anime_genres ON anime(genres);
        CREATE INDEX IF NOT EXISTS idx_manga_genres ON manga(genres);
      `);
    } catch (_) {}

    // Ensure all required columns exist if tables were created with an earlier schema
    const coreTableSchemas = {
      anime: {
        title: "TEXT",
        type: "TEXT",
        episodes: "INTEGER",
        status: "TEXT",
        season: "TEXT",
        year: "INTEGER",
        image_url: "TEXT",
        livechart_id: "TEXT",
        has_mapping: "INTEGER DEFAULT 0",
        genres: "TEXT",
      },
      manga: {
        title: "TEXT",
        type: "TEXT",
        chapters: "INTEGER",
        volumes: "INTEGER",
        status: "TEXT",
        image_url: "TEXT",
        has_mapping: "INTEGER DEFAULT 0",
        genres: "TEXT",
      },
      next_episodes: {
        livechart_id: "TEXT",
        episode: "INTEGER",
        date: "TEXT",
        title: "TEXT",
        image: "TEXT",
      },
      anime_relations: {
        malid: "INTEGER",
        anilist_id: "INTEGER",
        related_malid: "INTEGER",
        related_anilist_id: "INTEGER",
        is_main: "INTEGER DEFAULT 0",
        sort_key: "INTEGER DEFAULT 99999",
      },
      unmapped_items: {
        id: "TEXT",
        provider: "TEXT",
        media_type: "TEXT",
        name: "TEXT",
        image_url: "TEXT",
        type: "TEXT",
        episodes: "TEXT",
        status: "TEXT",
        season: "TEXT",
        year: "INTEGER",
        last_fetched: "TEXT",
      },
    };

    for (const [tbl, cols] of Object.entries(coreTableSchemas)) {
      try {
        const pragmaCols = await mappingQueryAll(`PRAGMA table_info("${tbl}")`);
        if (pragmaCols && pragmaCols.length > 0) {
          const existingColNames = new Set(
            pragmaCols.map((c) => (c.name || "").toLowerCase()),
          );
          for (const [colName, colDef] of Object.entries(cols)) {
            if (!existingColNames.has(colName.toLowerCase())) {
              try {
                await mappingExec(
                  `ALTER TABLE "${tbl}" ADD COLUMN "${colName}" ${colDef};`,
                );
                logger.info(
                  `[mappingUpdater] Added column ${colName} to ${tbl}`,
                );
              } catch (alterErr) {
                logger.warn(
                  `[mappingUpdater] Could not add column ${colName} to ${tbl}: ${alterErr.message}`,
                );
              }
            }
          }
        }
      } catch (colErr) {
        logger.warn(
          `[mappingUpdater] Failed checking columns for ${tbl}: ${colErr.message}`,
        );
      }
    }
  } catch (e) {
    logger.error(
      `[mappingUpdater] Failed to ensure mapping tables exist: ${e.message}`,
    );
  }
}

async function ensureProviderTable(providerName) {
  const cleanProv = String(providerName).toLowerCase().trim().split("/").pop();
  if (!cleanProv) return;

  if (cleanProv === "anilist_map") {
    await mappingExec(`
      CREATE TABLE IF NOT EXISTS anilist_map (
        media_type TEXT NOT NULL,
        anilist_id INTEGER NOT NULL,
        malid INTEGER,
        PRIMARY KEY (media_type, anilist_id)
      );
      CREATE INDEX IF NOT EXISTS idx_anilist_map_mal ON anilist_map(media_type, malid);
    `);
  } else if (cleanProv === "mangabaka_map") {
    await mappingExec(`
      CREATE TABLE IF NOT EXISTS mangabaka_map (
        mangabaka_id INTEGER PRIMARY KEY,
        malid INTEGER,
        anilist_id INTEGER,
        title TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_mangabaka_map_mal ON mangabaka_map(malid);
      CREATE INDEX IF NOT EXISTS idx_mangabaka_map_al ON mangabaka_map(anilist_id);
    `);
  } else if (cleanProv === "pahe") {
    await mappingExec(`
      CREATE TABLE IF NOT EXISTS pahe (
        id TEXT PRIMARY KEY,
        uuid TEXT,
        uid TEXT,
        malid INTEGER,
        anilist_id INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_pahe_malid ON pahe(malid);
      CREATE INDEX IF NOT EXISTS idx_pahe_uid ON pahe(uid);
      CREATE INDEX IF NOT EXISTS idx_pahe_al ON pahe(anilist_id);
    `);
  } else {
    await mappingExec(`
      CREATE TABLE IF NOT EXISTS "${cleanProv}" (
        id TEXT PRIMARY KEY,
        uid TEXT,
        malid INTEGER,
        anilist_id INTEGER,
        mangabaka_id INTEGER
      );
      CREATE INDEX IF NOT EXISTS "idx_${cleanProv}_malid" ON "${cleanProv}"(malid);
      CREATE INDEX IF NOT EXISTS "idx_${cleanProv}_uid" ON "${cleanProv}"(uid);
      CREATE INDEX IF NOT EXISTS "idx_${cleanProv}_al" ON "${cleanProv}"(anilist_id);
    `);
  }
}

let applySyncQueue = Promise.resolve();

function applySyncResponse(data) {
  if (!data) return Promise.resolve(false);
  const run = applySyncQueue.then(() => applySyncResponseInternal(data));
  applySyncQueue = run.catch(() => {});
  return run;
}

async function applySyncResponseInternal(data) {
  if (!data) return false;
  const { tables, unmapped } = data;
  let hasChanges = false;
  const paheRotations = [];

  await ensureMappingTablesExist();
  await mappingExec("PRAGMA foreign_keys = OFF");

  const unlinkedIdsSet = new Set();
  if (global.db) {
    try {
      const unlinkedRows = await queryAll("SELECT id FROM unlinked_mal_ids");
      for (const u of unlinkedRows || []) {
        if (u?.id != null) unlinkedIdsSet.add(String(u.id));
      }
    } catch (_) {}
  }

  try {
    // 1. Process regular & core tables (anime, manga, next_episodes, pahe, etc.)
    if (tables && typeof tables === "object") {
      for (const [tbl, tableData] of Object.entries(tables)) {
        if (!tableData) continue;
        const { type, timestamp, count, rows } = tableData;

        // If snapshot, handle UUID rotation tracking for pahe before wiping
        if (type === "snapshot") {
          logger.info(
            `[mappingUpdater] Applying full snapshot for table: ${tbl} (${rows?.length || 0} rows)`,
          );
          if (tbl === "pahe") {
            try {
              const existingRows = await mappingQueryAll(
                "SELECT id, uuid FROM pahe WHERE uuid IS NOT NULL",
              );
              const existingMap = new Map();
              for (const r of existingRows || []) {
                if (r.id && r.uuid) existingMap.set(String(r.id), r.uuid);
              }
              if (existingMap.size > 0 && Array.isArray(rows)) {
                for (const r of rows) {
                  const oldUuid = existingMap.get(String(r.id));
                  if (
                    oldUuid &&
                    r.uuid &&
                    oldUuid.toLowerCase() !== r.uuid.toLowerCase()
                  ) {
                    paheRotations.push({
                      oldUuid,
                      newUuid: r.uuid,
                      malid: r.malid || null,
                    });
                  }
                }
              }
            } catch (_) {}
          }
          await mappingRun(`DELETE FROM "${tbl}"`);
          hasChanges = true;
        }

        if (rows && rows.length > 0) {
          hasChanges = true;
          logger.info(
            `[mappingUpdater] Applying ${rows.length} ${type} rows for table: ${tbl}`,
          );

          if (
            tbl !== "anime" &&
            tbl !== "manga" &&
            tbl !== "next_episodes" &&
            tbl !== "unmapped_items" &&
            tbl !== "sync_versions"
          ) {
            await ensureProviderTable(tbl);
          }

          // Dynamically ensure all columns present in incoming rows exist in target table
          const pragmaCols =
            (await mappingQueryAll(`PRAGMA table_info("${tbl}")`)) || [];
          const existingColSet = new Set(
            pragmaCols.map((c) => (c.name || "").toLowerCase()),
          );

          const sampleRow = rows.find((r) => r && typeof r === "object");
          if (sampleRow) {
            for (const key of Object.keys(sampleRow)) {
              if (!existingColSet.has(key.toLowerCase())) {
                try {
                  await mappingExec(
                    `ALTER TABLE "${tbl}" ADD COLUMN "${key}" TEXT;`,
                  );
                  existingColSet.add(key.toLowerCase());
                  logger.info(
                    `[mappingUpdater] Dynamically added column "${key}" to "${tbl}"`,
                  );
                } catch (addColErr) {
                  logger.warn(
                    `[mappingUpdater] Failed to add column "${key}" to "${tbl}": ${addColErr.message}`,
                  );
                }
              }
            }
          }

          // Pre-load existing pahe UUIDs in one query instead of N individual SELECTs
          let paheExistingMap = null;
          if (type !== "snapshot" && tbl === "pahe") {
            try {
              const allPahe = await mappingQueryAll(
                "SELECT id, uuid FROM pahe",
              );
              paheExistingMap = new Map();
              for (const p of allPahe || []) {
                if (p?.id && p?.uuid)
                  paheExistingMap.set(String(p.id), String(p.uuid));
              }
            } catch (_) {}
          }

          // Check once whether unmapped_items has any rows for this provider
          let unmappedIdSet = null;
          try {
            const umRows = await mappingQueryAll(
              "SELECT id FROM unmapped_items WHERE provider = ? OR provider LIKE ?",
              [tbl, `%/${tbl}`],
            );
            if (umRows && umRows.length > 0) {
              unmappedIdSet = new Set(umRows.map((u) => String(u.id)));
            }
          } catch (_) {}

          const CHUNK_SIZE = 1000;
          for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
            const chunk = rows.slice(i, i + CHUNK_SIZE);
            const ops = [];

            for (const row of chunk) {
              if (!row || typeof row !== "object") continue;

              // Delta Pahe UUID rotation check (O(1) Map lookup)
              if (paheExistingMap && row.id && row.uuid) {
                const prevUuid = paheExistingMap.get(String(row.id));
                if (
                  prevUuid &&
                  prevUuid.toLowerCase() !== String(row.uuid).toLowerCase()
                ) {
                  paheRotations.push({
                    oldUuid: prevUuid,
                    newUuid: row.uuid,
                    malid: row.malid || null,
                  });
                }
              }

              // Prune duplicate local mappings and unmapped items if malid, uid, anilist_id, or mangabaka_id provided
              if (row.malid || row.uid || row.anilist_id || row.mangabaka_id) {
                const targetIds = [row.id, row.uuid]
                  .filter(Boolean)
                  .map(String);
                if (
                  global.db &&
                  unlinkedIdsSet.size > 0 &&
                  targetIds.length > 0
                ) {
                  for (const tid of targetIds) {
                    if (!unlinkedIdsSet.has(tid)) continue;
                    try {
                      await run("DELETE FROM unlinked_mal_ids WHERE id = ?", [
                        tid,
                      ]);
                      unlinkedIdsSet.delete(tid);
                      logger.info(
                        `[mappingUpdater] Pruned duplicate local mapping for ${tid} (canonical MAL ID ${row.malid})`,
                      );
                    } catch (_) {}
                  }
                }
                if (unmappedIdSet) {
                  for (const tid of targetIds) {
                    if (unmappedIdSet.has(tid)) {
                      unmappedIdSet.delete(tid);
                      ops.push({
                        sql: "DELETE FROM unmapped_items WHERE (provider = ? OR provider LIKE ?) AND id = ?",
                        params: [tbl, `%/${tbl}`, tid],
                      });
                    }
                  }
                }
              }

              // Build INSERT OR REPLACE safely matching existing columns
              const colKeys = Object.keys(row).filter((k) =>
                existingColSet.has(k.toLowerCase()),
              );
              if (colKeys.length > 0) {
                const cols = colKeys.map((c) => `"${c}"`).join(", ");
                const placeholders = colKeys.map(() => "?").join(", ");
                const values = colKeys.map((k) => row[k] ?? null);
                ops.push({
                  sql: `INSERT OR REPLACE INTO "${tbl}" (${cols}) VALUES (${placeholders})`,
                  params: values,
                });
              }
            }

            if (ops.length > 0) {
              await batchRun("mapping", ops);
              await new Promise((r) => setTimeout(r, 20));
            }
          }
        }

        // Handle explicit deletions in delta responses (server-driven only)
        const deletedIds = Array.isArray(tableData.deleted)
          ? tableData.deleted
          : Array.isArray(tableData.deletedIds)
            ? tableData.deletedIds
            : [];
        if (deletedIds.length > 0 && type !== "snapshot") {
          hasChanges = true;
          const idCol =
            tbl === "anime" || tbl === "manga"
              ? "uid"
              : tbl === "next_episodes"
                ? "livechart_id"
                : "id";
          const CHUNK = 200;
          for (let i = 0; i < deletedIds.length; i += CHUNK) {
            const ops = deletedIds.slice(i, i + CHUNK).map((delId) => {
              if (tbl === "next_episodes" && String(delId).includes(":")) {
                const idx = String(delId).lastIndexOf(":");
                const lcId = String(delId).slice(0, idx);
                const ep = Number(String(delId).slice(idx + 1));
                return {
                  sql: 'DELETE FROM "next_episodes" WHERE "livechart_id" = ? AND "episode" = ?',
                  params: [lcId, ep],
                };
              }
              return {
                sql: `DELETE FROM "${tbl}" WHERE "${idCol}" = ?`,
                params: [delId],
              };
            });
            await batchRun("mapping", ops);
          }
        }

        // Prune expired next_episodes locally (36h UTC epoch cutoff matching LiveChart.js)
        if (tbl === "next_episodes") {
          try {
            const cutoffSec = Math.floor(Date.now() / 1000) - 36 * 3600;
            await mappingRun(
              "DELETE FROM next_episodes WHERE CAST(date AS INTEGER) > 0 AND CAST(date AS INTEGER) < ?",
              [cutoffSec],
            );
          } catch (_) {}
        }

        // Update sync_versions for this table only once all paginated chunks are applied
        if (timestamp != null && !tableData.hasMore) {
          const rowCountRes = await mappingQueryOne(
            `SELECT COUNT(*) as count FROM "${tbl}"`,
          );
          const currentCount = rowCountRes?.count ?? count ?? 0;
          await mappingRun(
            "INSERT OR REPLACE INTO sync_versions (table_name, timestamp, row_count) VALUES (?, ?, ?)",
            [tbl, timestamp, currentCount],
          );
        }
      }
    }

    // 2. Process unmapped_items per provider
    if (unmapped && typeof unmapped === "object") {
      for (const [provider, provData] of Object.entries(unmapped)) {
        if (!provData) continue;
        const { type, timestamp, count, rows } = provData;

        if (type === "snapshot") {
          logger.info(
            `[mappingUpdater] Applying full snapshot for unmapped_items of ${provider} (${rows?.length || 0} rows)`,
          );
          await mappingRun(
            "DELETE FROM unmapped_items WHERE provider = ? OR provider = ? OR provider LIKE ?",
            [provider, provider, `%/${provider}`],
          );
          hasChanges = true;
        }

        if (rows && rows.length > 0) {
          hasChanges = true;
          logger.info(
            `[mappingUpdater] Applying ${rows.length} ${type} rows for unmapped_items of ${provider}`,
          );

          // Dynamically ensure all columns present in incoming rows exist in unmapped_items
          const pragmaCols =
            (await mappingQueryAll('PRAGMA table_info("unmapped_items")')) ||
            [];
          const existingColSet = new Set(
            pragmaCols.map((c) => (c.name || "").toLowerCase()),
          );

          const sampleRow = rows.find((r) => r && typeof r === "object");
          if (sampleRow) {
            for (const key of Object.keys(sampleRow)) {
              if (!existingColSet.has(key.toLowerCase())) {
                try {
                  await mappingExec(
                    `ALTER TABLE "unmapped_items" ADD COLUMN "${key}" TEXT;`,
                  );
                  existingColSet.add(key.toLowerCase());
                  logger.info(
                    `[mappingUpdater] Dynamically added column "${key}" to "unmapped_items"`,
                  );
                } catch (addColErr) {
                  logger.warn(
                    `[mappingUpdater] Failed to add column "${key}" to "unmapped_items": ${addColErr.message}`,
                  );
                }
              }
            }
          }

          const CHUNK_SIZE = 200;
          for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
            const chunk = rows.slice(i, i + CHUNK_SIZE);
            const ops = [];

            for (const row of chunk) {
              if (!row || typeof row !== "object") continue;
              const colKeys = Object.keys(row).filter((k) =>
                existingColSet.has(k.toLowerCase()),
              );
              if (colKeys.length > 0) {
                const cols = colKeys.map((c) => `"${c}"`).join(", ");
                const placeholders = colKeys.map(() => "?").join(", ");
                const values = colKeys.map((k) => row[k] ?? null);
                ops.push({
                  sql: `INSERT OR REPLACE INTO unmapped_items (${cols}) VALUES (${placeholders})`,
                  params: values,
                });
              }
            }

            if (ops.length > 0) {
              await batchRun("mapping", ops);
              await new Promise((r) => setTimeout(r, 15));
            }
          }
        }

        // Handle explicit deletions in unmapped delta responses
        const deletedUnmapped = Array.isArray(provData.deleted)
          ? provData.deleted
          : Array.isArray(provData.deletedIds)
            ? provData.deletedIds
            : [];
        if (deletedUnmapped.length > 0 && type !== "snapshot") {
          hasChanges = true;
          const CHUNK = 200;
          for (let i = 0; i < deletedUnmapped.length; i += CHUNK) {
            const ops = deletedUnmapped.slice(i, i + CHUNK).map((delId) => ({
              sql: "DELETE FROM unmapped_items WHERE (provider = ? OR provider LIKE ?) AND id = ?",
              params: [provider, `%/${provider}`, String(delId)],
            }));
            await batchRun("mapping", ops);
          }
        }

        // Prune any unmapped_items that are already present in the mapped provider table
        if (
          rows?.length > 0 ||
          deletedUnmapped.length > 0 ||
          type === "snapshot"
        ) {
          try {
            const pruneSql =
              provider === "pahe"
                ? `DELETE FROM unmapped_items WHERE (provider = ? OR provider LIKE ?) AND (id IN (SELECT id FROM "pahe") OR id IN (SELECT uuid FROM "pahe" WHERE uuid IS NOT NULL))`
                : `DELETE FROM unmapped_items WHERE (provider = ? OR provider LIKE ?) AND id IN (SELECT id FROM "${provider}")`;
            await mappingRun(pruneSql, [provider, `%/${provider}`]);
          } catch (_) {}
        }

        if (timestamp != null) {
          const rowCountRes = await mappingQueryOne(
            "SELECT COUNT(*) as count FROM unmapped_items WHERE provider = ? OR provider = ? OR provider LIKE ?",
            [provider, provider, `%/${provider}`],
          );
          const currentCount = rowCountRes?.count ?? count ?? 0;
          await mappingRun(
            "INSERT OR REPLACE INTO sync_versions (table_name, timestamp, row_count) VALUES (?, ?, ?)",
            [`unmapped_${provider}`, timestamp, currentCount],
          );
        }
      }
    }

    // Apply Pahe UUID rotations if any
    if (paheRotations.length > 0) {
      for (const rot of paheRotations) {
        try {
          await run(
            "UPDATE OR REPLACE Anime SET id = REPLACE(id, ?, ?) WHERE id = ? OR id LIKE ?",
            [rot.oldUuid, rot.newUuid, rot.oldUuid, `${rot.oldUuid}-%`],
          );
          await run(
            "UPDATE WatchHistory SET anime_id = REPLACE(anime_id, ?, ?) WHERE anime_id = ? OR anime_id LIKE ?",
            [rot.oldUuid, rot.newUuid, rot.oldUuid, `${rot.oldUuid}-%`],
          );
          await run(
            "UPDATE OR REPLACE SkipTimes SET anime_id = REPLACE(anime_id, ?, ?) WHERE anime_id = ? OR anime_id LIKE ?",
            [rot.oldUuid, rot.newUuid, rot.oldUuid, `${rot.oldUuid}-%`],
          );
          await run(
            "UPDATE DownloadQueue SET id = REPLACE(id, ?, ?) WHERE id = ? OR id LIKE ?",
            [rot.oldUuid, rot.newUuid, rot.oldUuid, `${rot.oldUuid}-%`],
          );
          if (rot.malid) {
            await run(
              "UPDATE Anime SET MalID = ? WHERE (id = ? OR id LIKE ?) AND (MalID IS NULL OR MalID = '')",
              [String(rot.malid), rot.newUuid, `${rot.newUuid}-%`],
            );
          }
          if (typeof global.sendToRenderer === "function") {
            global.sendToRenderer("anime-id-updated", {
              oldId: rot.oldUuid,
              newId: rot.newUuid,
              provider: "pahe",
              mediaType: "Anime",
            });
          }
        } catch (rotErr) {
          logger.error(
            `[mappingUpdater] Error applying delta UUID rotation ${rot.oldUuid} -> ${rot.newUuid}: ${rotErr.message}`,
          );
        }
      }
    }
  } finally {
    await mappingExec("PRAGMA foreign_keys = ON");
  }

  return hasChanges;
}

async function fetchVersionViaWs(osName) {
  const { sendWsRpc } = require("./wsClient");
  const rpcRes = await sendWsRpc("mapping_version", { os: osName }, 10000);
  if (!rpcRes?.ok) {
    throw new Error(rpcRes?.error || "WebSocket mapping_version failed");
  }
  return { data: rpcRes.data };
}

async function fetchSyncViaWs(payload, osName, timeoutMs = 30000) {
  const { sendWsRpc } = require("./wsClient");
  const rpcRes = await sendWsRpc(
    "mapping_sync",
    { ...payload, os: osName },
    timeoutMs,
  );
  if (!rpcRes?.ok) {
    const err = new Error(rpcRes?.error || "WebSocket mapping_sync failed");
    err.response = { status: rpcRes?.status || 500 };
    throw err;
  }
  return { data: rpcRes.data };
}

async function checkCanaries(osName) {
  try {
    const vRes = await fetchVersionViaWs(osName);
    const canaryChecks =
      vRes.data?.canaryChecks ||
      (vRes.data?.paheCanaryCheck ? { pahe: vRes.data.paheCanaryCheck } : null);
    if (canaryChecks && typeof canaryChecks === "object") {
      let activeAnime = "";
      let activeManga = "";
      try {
        const { settingfetch } = require("./settings");
        const cfg = await settingfetch();
        activeAnime = (cfg?.Animeprovider || "").toLowerCase();
        activeManga = (cfg?.Mangaprovider || "").toLowerCase();
      } catch (_) {}

      for (const [providerName, canaryData] of Object.entries(canaryChecks)) {
        const pLower = providerName.toLowerCase();
        const isSelected =
          activeAnime === pLower ||
          activeAnime.endsWith(`/${pLower}`) ||
          activeManga === pLower ||
          activeManga.endsWith(`/${pLower}`);
        if (!isSelected) continue;

        const provider =
          (global.Anime_providers &&
            (global.Anime_providers[providerName] ||
              global.Anime_providers[`TheYogMehta/${providerName}`])) ||
          (global.Manga_providers &&
            (global.Manga_providers[providerName] ||
              global.Manga_providers[`TheYogMehta/${providerName}`])) ||
          null;
        if (provider && typeof provider.checkCanary === "function") {
          try {
            provider.checkCanary(canaryData).catch(() => {});
          } catch (_) {}
        }
      }
    }
  } catch (_) {}
}

let syncInFlightPromise = null;
let lastSyncCompletedAt = 0;

async function checkForMappingUpdates(force = false) {
  if (syncInFlightPromise) {
    return syncInFlightPromise;
  }
  if (!force && Date.now() - lastSyncCompletedAt < 15000) {
    return;
  }
  syncInFlightPromise = runCheckForMappingUpdates(force).finally(() => {
    syncInFlightPromise = null;
    lastSyncCompletedAt = Date.now();
  });
  return syncInFlightPromise;
}

async function bootstrapMappingSnapshotIfFresh(forceReplace = false) {
  if (process.env.NODEJS_MOBILE_DATA_DIR && !process.versions?.electron) {
    return false;
  }
  try {
    if (!forceReplace) {
      const aCount = (
        await mappingQueryOne("SELECT COUNT(*) as c FROM anime").catch(
          () => null,
        )
      )?.c;
      const mCount = (
        await mappingQueryOne("SELECT COUNT(*) as c FROM manga").catch(
          () => null,
        )
      )?.c;
      if ((Number(aCount) || 0) > 0 || (Number(mCount) || 0) > 0) {
        return false;
      }
    }

    const manifestRes = await mappingClient.get(
      `${MAPPING_API_BASE}/api/mapping/manifest`,
      { timeout: 10000 },
    );
    const manifest = manifestRes?.data;
    if (!manifest?.url || !manifest?.sha256) return false;

    const downloadUrl = String(manifest.url).startsWith("http")
      ? manifest.url
      : `${MAPPING_API_BASE}${manifest.url.startsWith("/") ? "" : "/"}${manifest.url}`;

    const userDataPath = getUserDataPath();
    const mappingPath = path.join(userDataPath, "mapping.db");
    const tmpDbPath = path.join(
      userDataPath,
      `mapping.snapshot.${Date.now()}.tmp`,
    );

    logger.info(
      `[mappingUpdater] Bootstrapping fresh mapping.db from CDN snapshot v${manifest.version}...`,
    );

    const gzRes = await mappingClient.get(downloadUrl, {
      responseType: "stream",
      timeout: 120000,
    });

    const isZstd =
      manifest.compression === "zstd" ||
      String(downloadUrl).toLowerCase().endsWith(".zst");
    if (isZstd && typeof zlib.createZstdDecompress !== "function") {
      logger.warn(
        "[mappingUpdater] Snapshot is zstd-compressed but runtime lacks zlib.createZstdDecompress; skipping snapshot.",
      );
      return false;
    }

    const hash = crypto.createHash("sha256");
    await new Promise((resolve, reject) => {
      const decompressor = isZstd
        ? zlib.createZstdDecompress()
        : zlib.createGunzip();
      const out = fs.createWriteStream(tmpDbPath);

      gzRes.data.on("data", (chunk) => hash.update(chunk));
      gzRes.data.on("error", reject);
      decompressor.on("error", reject);
      out.on("error", reject);
      out.on("finish", resolve);

      gzRes.data.pipe(decompressor).pipe(out);
    });

    const actualSha = hash.digest("hex");
    if (actualSha !== String(manifest.sha256).toLowerCase()) {
      try {
        fs.unlinkSync(tmpDbPath);
      } catch (_) {}
      throw new Error("Snapshot SHA-256 verification failed");
    }

    if (forceReplace) {
      // Preserve small local tables (provider tables, unmapped_items, mapping_meta) into the pre-built
      // snapshot DB before swapping files, avoiding a 2M+ row synchronous copy on the main thread.
      const CORE_SNAPSHOT_TABLES = new Set([
        "anime",
        "manga",
        "titles",
        "anime_relations",
        "sync_versions",
        "sqlite_sequence",
      ]);
      const escapedSnap = tmpDbPath.replace(/'/g, "''");
      await mappingExec(`ATTACH DATABASE '${escapedSnap}' AS snap_db;`);
      try {
        const localTables =
          (await mappingQueryAll(
            "SELECT name, sql FROM main.sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
          )) || [];
        const snapTableSet = new Set(
          (
            (await mappingQueryAll(
              "SELECT name FROM snap_db.sqlite_master WHERE type='table'",
            )) || []
          ).map((r) => r.name),
        );

        await mappingExec("BEGIN IMMEDIATE;");
        for (const tbl of localTables) {
          if (!tbl?.name || CORE_SNAPSHOT_TABLES.has(tbl.name)) continue;
          if (!/^[a-zA-Z0-9_@.-]+$/.test(tbl.name)) continue;
          if (!snapTableSet.has(tbl.name) && tbl.sql) {
            const createSql = tbl.sql.replace(
              /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["'`]?([^"'`\s(]+)["'`]?/i,
              `CREATE TABLE IF NOT EXISTS snap_db."${tbl.name.replace(/"/g, '""')}"`,
            );
            await mappingExec(createSql);
          }
          const localCols = (
            (await mappingQueryAll(`PRAGMA main.table_info("${tbl.name}")`)) ||
            []
          ).map((c) => c.name);
          const snapCols = new Set(
            (
              (await mappingQueryAll(
                `PRAGMA snap_db.table_info("${tbl.name}")`,
              )) || []
            ).map((c) => c.name),
          );
          const commonCols = localCols.filter((c) => snapCols.has(c));
          if (commonCols.length > 0) {
            const colList = commonCols.map((c) => `"${c}"`).join(", ");
            await mappingExec(
              `DELETE FROM snap_db."${tbl.name}"; INSERT INTO snap_db."${tbl.name}" (${colList}) SELECT ${colList} FROM main."${tbl.name}";`,
            );
          }
        }
        await mappingExec(`
          INSERT OR REPLACE INTO snap_db.sync_versions (table_name, timestamp, row_count)
          SELECT table_name, timestamp, row_count FROM main.sync_versions
          WHERE table_name NOT IN ('anime', 'manga', 'titles', 'anime_relations');
          COMMIT;
        `);
      } catch (mergeErr) {
        try {
          await mappingExec("ROLLBACK;");
        } catch (_) {}
        try {
          if (fs.existsSync(tmpDbPath)) fs.unlinkSync(tmpDbPath);
        } catch (_) {}
        throw mergeErr;
      } finally {
        try {
          await mappingExec("DETACH DATABASE snap_db;");
        } catch (_) {}
      }
    }

    await closeDb("mapping");
    try {
      for (const suffix of ["-wal", "-shm"]) {
        const aux = `${mappingPath}${suffix}`;
        if (fs.existsSync(aux)) fs.unlinkSync(aux);
      }
      fs.renameSync(tmpDbPath, mappingPath);
      mappingSchemaEnsured = false;
    } finally {
      await openDb("mapping");
    }

    try {
      const snapVer = Number(manifest.version) || Date.now();
      await mappingRun(
        "UPDATE sync_versions SET timestamp = MAX(COALESCE(timestamp, 0), ?) WHERE table_name IN ('anime', 'manga', 'titles', 'anime_relations')",
        [snapVer],
      );
    } catch (_) {}

    logger.info(
      `[mappingUpdater] Bootstrapped mapping.db from snapshot v${manifest.version}.`,
    );
    return true;
  } catch (err) {
    logger.warn(
      `[mappingUpdater] Snapshot bootstrap skipped (${err.message}); falling back to delta sync.`,
    );
    return false;
  }
}

async function runCheckForMappingUpdates(
  force = false,
  allowSnapshotRetry = true,
) {
  logger.info("[mappingUpdater] Checking for mapping database updates...");

  if (allowSnapshotRetry) {
    await bootstrapMappingSnapshotIfFresh();
  }
  await dropAllTriggers();
  await ensureMappingTablesExist();

  const installedProviders = new Set();
  if (global.Anime_providers) {
    for (const p of Object.values(global.Anime_providers)) {
      if (p?.name) {
        const clean = String(p.name).toLowerCase().trim().split("/").pop();
        if (clean) installedProviders.add(clean);
      }
    }
  }
  if (global.Manga_providers) {
    for (const p of Object.values(global.Manga_providers)) {
      if (p?.name) {
        const clean = String(p.name).toLowerCase().trim().split("/").pop();
        if (clean) installedProviders.add(clean);
      }
    }
  }

  for (const prov of installedProviders) {
    await ensureProviderTable(prov);
  }

  const tablesToSync = [
    "anime",
    "manga",
    "titles",
    "next_episodes",
    "anime_relations",
    ...Array.from(installedProviders),
  ];
  const reqTables = {};

  for (const tbl of tablesToSync) {
    let storedTs = 0;
    let actualCount = 0;
    try {
      const vRow = await mappingQueryOne(
        "SELECT timestamp, row_count FROM sync_versions WHERE table_name = ?",
        [tbl],
      );
      if (vRow?.timestamp) storedTs = Number(vRow.timestamp);
    } catch (_) {}

    try {
      const cRow = await mappingQueryOne(
        `SELECT COUNT(*) as count FROM "${tbl}"`,
      );
      if (cRow?.count != null) actualCount = Number(cRow.count);
    } catch (_) {}

    const isCoreTable =
      tbl === "anime" ||
      tbl === "manga" ||
      tbl === "titles" ||
      tbl === "next_episodes" ||
      tbl === "anime_relations";
    const effectiveTs =
      actualCount === 0 || (force && !isCoreTable) ? 0 : storedTs;
    reqTables[tbl] = {
      timestamp: effectiveTs,
      count: actualCount,
    };
  }

  const reqUnmapped = {};
  for (const prov of installedProviders) {
    let storedTs = 0;
    let actualCount = 0;
    try {
      const vRow = await mappingQueryOne(
        "SELECT timestamp, row_count FROM sync_versions WHERE table_name = ?",
        [`unmapped_${prov}`],
      );
      if (vRow?.timestamp) storedTs = Number(vRow.timestamp);
    } catch (_) {}

    try {
      const cRow = await mappingQueryOne(
        "SELECT COUNT(*) as count FROM unmapped_items WHERE provider = ? OR provider = ? OR provider LIKE ?",
        [prov, prov, `%/${prov}`],
      );
      if (cRow?.count != null) actualCount = Number(cRow.count);
    } catch (_) {}

    const effectiveTs = force || actualCount === 0 ? 0 : storedTs;
    reqUnmapped[prov] = {
      timestamp: effectiveTs,
      count: actualCount,
    };
  }

  const osName = getOSName();

  const syncHeaders = {
    os: osName,
    "Accept-Encoding": "gzip",
  };

  const mainTables = { ...reqTables };
  const animeTitlesReq = mainTables.titles;
  delete mainTables.titles;

  for (const tbl of Object.keys(mainTables)) {
    mainTables[tbl] = {
      ...mainTables[tbl],
      supportsPagination: true,
      supportsKeyset: true,
    };
  }

  // Collect installed extension versions (using higher of installed or already-notified version)
  const installedExtensions = {};
  try {
    const addProviders = (mapObj, mediaType) => {
      if (!mapObj || typeof mapObj !== "object") return;
      for (const p of Object.values(mapObj)) {
        if (!p || !p.name) continue;
        const key = `${mediaType}:${String(p.name).toLowerCase()}`;
        if (!installedExtensions[key]) {
          installedExtensions[key] = String(p.version || "1.0.0");
        }
      }
    };
    addProviders(global.Anime_providers, "anime");
    addProviders(global.Manga_providers, "manga");

    const { getAvailableExtensionUpdates } = require("./settings");
    const savedUpdates = await getAvailableExtensionUpdates();
    const isNewerVer = (aStr, bStr) => {
      const a = String(aStr || "0")
        .split(".")
        .map((n) => parseInt(n, 10) || 0);
      const b = String(bStr || "0")
        .split(".")
        .map((n) => parseInt(n, 10) || 0);
      for (let i = 0; i < Math.max(a.length, b.length); i++) {
        if ((a[i] || 0) > (b[i] || 0)) return true;
        if ((a[i] || 0) < (b[i] || 0)) return false;
      }
      return false;
    };
    for (const upd of savedUpdates) {
      const key = `${upd.mediaType}:${String(upd.extId || upd.extName || "").toLowerCase()}`;
      if (
        installedExtensions[key] &&
        isNewerVer(upd.version, installedExtensions[key])
      ) {
        installedExtensions[key] = String(upd.version);
      }
    }
  } catch (_) {}

  try {
    const res = await fetchSyncViaWs(
      {
        tables: mainTables,
        unmapped: reqUnmapped,
        installedExtensions,
      },
      osName,
      30000,
    );

    if (res.data) {
      if (res.data.snapshotRequired && allowSnapshotRetry) {
        logger.info(
          "[mappingUpdater] Local DB is older than server tombstone window; downloading latest CDN snapshot...",
        );
        const bootstrapped = await bootstrapMappingSnapshotIfFresh(true);
        if (bootstrapped) {
          return await runCheckForMappingUpdates(false, false);
        }
      }
      if (Array.isArray(res.data.approvedProviders)) {
        await saveApprovedProviders(res.data.approvedProviders);
      }
      if (
        Array.isArray(res.data.extensionUpdates) &&
        res.data.extensionUpdates.length > 0
      ) {
        try {
          const { saveAvailableExtensionUpdates } = require("./settings");
          await saveAvailableExtensionUpdates(res.data.extensionUpdates);
          logger.info(
            `[mappingUpdater] Stored ${res.data.extensionUpdates.length} available extension update(s) (no auto-install).`,
          );
        } catch (extErr) {
          logger.warn(
            `[mappingUpdater] Failed saving extension updates: ${extErr.message}`,
          );
        }
      }
      if (
        res.data.upToDate &&
        (!res.data.tables || Object.keys(res.data.tables).length === 0)
      ) {
        logger.info("[mappingUpdater] Mapping database is already up to date.");
      } else {
        const changed = await applySyncResponse(res.data);

        // Drain any remaining paginated snapshot/delta pages (keyset preferred, offset fallback)
        if (res.data.tables) {
          for (const [tbl, tData] of Object.entries(res.data.tables)) {
            let hasMore = Boolean(tData?.hasMore);
            let nextRowId = Number(tData?.nextRowId) || 0;
            let nextOffset = Number(tData?.nextOffset) || 0;
            while (hasMore) {
              const pageRes = await fetchSyncViaWs(
                {
                  tables: {
                    [tbl]: {
                      ...(mainTables[tbl] || { timestamp: 0, count: 0 }),
                      ...(tData?.nextRowId !== undefined
                        ? { lastRowId: nextRowId, supportsKeyset: true }
                        : { offset: nextOffset }),
                      supportsPagination: true,
                    },
                  },
                  unmapped: {},
                },
                osName,
                30000,
              );
              if (!pageRes?.data?.tables?.[tbl]) break;
              await applySyncResponse(pageRes.data);
              const pageData = pageRes.data.tables[tbl];
              hasMore = Boolean(pageData.hasMore);
              nextRowId = Number(pageData.nextRowId) || nextRowId;
              nextOffset = Number(pageData.nextOffset) || 0;
            }
          }
        }

        if (changed) {
          logger.info(
            "[mappingUpdater] Mapping database sync completed successfully.",
          );
        } else {
          logger.info("[mappingUpdater] Mapping database is up to date.");
        }
      }
    }
  } catch (err) {
    const st = err?.response?.status;
    const msgLower = String(err?.message || "").toLowerCase();
    const shouldFallbackPerTable =
      st === 500 ||
      st === 502 ||
      st === 504 ||
      err?.code === "ECONNABORTED" ||
      err?.code === "ECONNRESET" ||
      msgLower.includes("aborted") ||
      msgLower.includes("timeout");
    if (shouldFallbackPerTable) {
      // One unsupported/huge table on the server can fail or abort the whole batch;
      // fall back to per-table sync so all other supported tables still update.
      let anyChanged = false;
      for (const tbl of tablesToSync) {
        if (tbl === "titles") continue;
        try {
          const singlePayload = {
            tables: { [tbl]: reqTables[tbl] },
            unmapped: reqUnmapped[tbl] ? { [tbl]: reqUnmapped[tbl] } : {},
          };
          const singleRes = await fetchSyncViaWs(singlePayload, osName, 30000);
          if (
            singleRes.data &&
            !(
              singleRes.data.upToDate &&
              (!singleRes.data.tables ||
                Object.keys(singleRes.data.tables).length === 0)
            )
          ) {
            const changed = await applySyncResponse(singleRes.data);
            if (changed) anyChanged = true;
          }
        } catch (singleErr) {
          logger.warn(
            `[mappingUpdater] Skipping table '${tbl}' during sync fallback: ${singleErr.message}`,
          );
        }
      }
      if (anyChanged) {
        logger.info(
          "[mappingUpdater] Mapping database sync completed successfully (partial).",
        );
      } else {
        logger.info("[mappingUpdater] Mapping database is up to date.");
      }
    } else {
      logger.error(
        `[mappingUpdater] Failed to sync mapping database: ${err.message}`,
      );
    }
  }

  if (animeTitlesReq) {
    try {
      let hasMore = true;
      let nextRowId = 0;
      let nextOffset = 0;
      let useKeyset = true;
      while (hasMore) {
        const titlesRes = await fetchSyncViaWs(
          {
            tables: {
              titles: {
                ...animeTitlesReq,
                ...(useKeyset
                  ? { lastRowId: nextRowId, supportsKeyset: true }
                  : { offset: nextOffset }),
                supportsPagination: true,
              },
            },
            unmapped: {},
          },
          osName,
          30000,
        );
        const tData = titlesRes?.data?.tables?.titles;
        if (
          titlesRes?.data &&
          !(
            titlesRes.data.upToDate &&
            (!titlesRes.data.tables ||
              Object.keys(titlesRes.data.tables).length === 0)
          )
        ) {
          await applySyncResponse(titlesRes.data);
        }
        hasMore = Boolean(tData?.hasMore);
        if (tData?.nextRowId !== undefined) {
          useKeyset = true;
          nextRowId = Number(tData.nextRowId) || nextRowId;
        } else {
          useKeyset = false;
          nextOffset = Number(tData?.nextOffset) || 0;
        }
        if (!hasMore) break;
      }
    } catch (titlesErr) {
      logger.warn(
        `[mappingUpdater] Skipping titles sync: ${titlesErr.message}`,
      );
    }
  }

  try {
    await syncLibraryIdsWithMapping();
  } catch (syncErr) {
    logger.error(
      `[mappingUpdater] Failed to sync library IDs: ${syncErr.message}`,
    );
  }

  checkCanaries(osName).catch(() => {});
  try {
    const {
      checkAndContributeLiveChartSchedule,
    } = require("./livechartClient");
    checkAndContributeLiveChartSchedule().catch(() => {});
  } catch (_) {}
}

async function syncExtensionMapping(extensionName) {
  if (!extensionName || !global.mappingDb) return;
  const cleanProv = String(extensionName).toLowerCase().trim().split("/").pop();
  if (!cleanProv) return;

  try {
    await ensureMappingTablesExist();
    await ensureProviderTable(cleanProv);

    const osName = getOSName();
    const res = await fetchSyncViaWs(
      {
        tables: {
          [cleanProv]: { timestamp: 0, count: 0 },
        },
        unmapped: {
          [cleanProv]: { timestamp: 0, count: 0 },
        },
      },
      osName,
      30000,
    );

    if (res.data) {
      await applySyncResponse(res.data);
      logger.info(`[mappingUpdater] Initialized mappings for ${cleanProv}`);
    }
  } catch (err) {
    logger.warn(
      `[mappingUpdater] Could not fetch mappings for ${cleanProv}: ${err.message}`,
    );
  }
}

async function cleanupExtensionMapping(extensionName) {
  if (!extensionName || !global.mappingDb) return;
  const cleanProv = String(extensionName).toLowerCase().trim().split("/").pop();
  if (!cleanProv) return;

  try {
    await mappingExec(`DROP TABLE IF EXISTS "${cleanProv}"`);
    try {
      global.mappingDb
        .prepare(
          "DELETE FROM unmapped_items WHERE provider = ? OR provider = ? OR provider LIKE ?",
        )
        .run(cleanProv, extensionName, `%/${cleanProv}`);
    } catch (_) {}

    try {
      global.mappingDb
        .prepare(
          "DELETE FROM extension_settings WHERE provider = ? OR provider = ?",
        )
        .run(cleanProv, extensionName);
    } catch (_) {}

    try {
      global.mappingDb
        .prepare(
          "DELETE FROM sync_versions WHERE table_name = ? OR table_name = ?",
        )
        .run(cleanProv, `unmapped_${cleanProv}`);
    } catch (_) {}

    logger.info(
      `[mappingUpdater] Purged all mapping data for deleted extension: ${cleanProv}`,
    );
  } catch (err) {
    logger.error(
      `[mappingUpdater] Failed to cleanup mapping data for ${cleanProv}: ${err.message}`,
    );
  }
}

async function healProviderEntries(providerName, oldId, newId) {
  const cleanProv = String(providerName || "")
    .toLowerCase()
    .split("/")
    .pop()
    .trim();
  const oldVal = String(oldId || "").trim();
  const newVal = String(newId || "").trim();
  if (
    !cleanProv ||
    !oldVal ||
    !newVal ||
    oldVal.toLowerCase() === newVal.toLowerCase()
  ) {
    return { updated: 0 };
  }

  let updated = 0;
  try {
    const r1 = await run(
      "UPDATE Anime SET id = ? WHERE LOWER(provider) = ? AND LOWER(id) = LOWER(?)",
      [newVal, cleanProv, oldVal],
    );
    updated += r1?.changes || 0;
  } catch (_) {}
  try {
    const r2 = await run(
      // History tables have no provider column; skip ids another provider also uses.
      "UPDATE WatchHistory SET anime_id = ? WHERE LOWER(anime_id) = LOWER(?) AND NOT EXISTS (SELECT 1 FROM Anime WHERE LOWER(id) = LOWER(?) AND LOWER(provider) != ?)",
      [newVal, oldVal, oldVal, cleanProv],
    );
    updated += r2?.changes || 0;
  } catch (_) {}
  try {
    const r3 = await run(
      "UPDATE Manga SET id = ? WHERE LOWER(provider) = ? AND LOWER(id) = LOWER(?)",
      [newVal, cleanProv, oldVal],
    );
    updated += r3?.changes || 0;
  } catch (_) {}
  try {
    const r4 = await run(
      "UPDATE ReadHistory SET manga_id = ? WHERE LOWER(manga_id) = LOWER(?) AND NOT EXISTS (SELECT 1 FROM Manga WHERE LOWER(id) = LOWER(?) AND LOWER(provider) != ?)",
      [newVal, oldVal, oldVal, cleanProv],
    );
    updated += r4?.changes || 0;
  } catch (_) {}

  if (updated > 0) {
    logger.info(
      `[mappingUpdater] Healed ${updated} ${cleanProv} library/history row(s): ${oldVal} -> ${newVal}`,
    );
  }
  return { updated };
}

global.checkForMappingUpdates = checkForMappingUpdates;
global.syncExtensionMapping = syncExtensionMapping;
global.healProviderEntries = healProviderEntries;

function readFolderTrackerMetadata(folderPath) {
  const candidates = ["metadata.json", ".metadata.json", "info.json"];
  for (const name of candidates) {
    const filePath = path.join(folderPath, name);
    try {
      if (!fs.existsSync(filePath)) continue;
      const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (!raw || typeof raw !== "object") continue;
      const malid = raw.MalID || raw.malid || raw.mal_id || raw.malId || null;
      const anilist_id =
        raw.AnilistID || raw.anilistId || raw.anilist_id || null;
      const mangabaka_id =
        raw.MangaBakaID || raw.mangabakaId || raw.mangabaka_id || null;
      if (malid || anilist_id || mangabaka_id) {
        return {
          malid: malid && !isNaN(Number(malid)) ? Number(malid) : null,
          anilist_id:
            anilist_id && !isNaN(Number(anilist_id))
              ? Number(anilist_id)
              : null,
          mangabaka_id:
            mangabaka_id && !isNaN(Number(mangabaka_id))
              ? Number(mangabaka_id)
              : null,
          title: raw.title || null,
        };
      }
    } catch (_) {}
  }
  return null;
}

function isConfidentPrefixMatch(norm, matchedNorm) {
  if (!norm || !matchedNorm) return false;
  if (matchedNorm === norm) return true;
  if (!matchedNorm.startsWith(norm)) return false;
  const remainder = matchedNorm.slice(norm.length);
  if (
    /^(?:\d+(?:st|nd|rd|th)?season|season\d+|s\d+|part\d+|cour\d+|ii+|iii|iv)$/.test(
      remainder,
    )
  ) {
    return true;
  }
  return norm.length / matchedNorm.length >= 0.65;
}

async function resolveFolderTrackerIds(folderName, mediaType, hasTitlesTable) {
  const mappingTable = mediaType === "Manga" ? "manga" : "anime";
  const yearMatch = String(folderName || "").match(/\((\d{4})\)/);
  const folderYear = yearMatch ? parseInt(yearMatch[1], 10) : null;
  const cleaned = String(folderName || "")
    .replace(/\s*(\(\d{4}\)|\[[^\]]*\])\s*/g, " ")
    .trim();
  const candidates = Array.from(new Set([folderName, cleaned].filter(Boolean)));

  if (hasTitlesTable) {
    for (const cand of candidates) {
      const norm = cand.toLowerCase().replace(/[^a-z0-9]/g, "");
      // Avoid random matches on 1-char folder names like "C" or "K" unless a year is present
      if (!norm || (norm.length < 2 && !folderYear)) continue;
      try {
        if (folderYear) {
          // First try exact normalized_title with matching year
          const exactYearRow = await mappingQueryOne(
            `SELECT t.malid, t.anilist_id, t.mangabaka_id, COALESCE(m.title, t.title) AS title
             FROM titles t
             JOIN ${mappingTable} m ON (t.malid IS NOT NULL AND m.malid = t.malid)
             WHERE t.normalized_title = ?
               AND m.year = ?
               AND (t.media_type = ? OR t.media_type IS NULL)
             ORDER BY m.popularity DESC
             LIMIT 1`,
            [norm, folderYear, mediaType],
          );
          if (
            exactYearRow &&
            (exactYearRow.malid ||
              exactYearRow.anilist_id ||
              exactYearRow.mangabaka_id)
          ) {
            return exactYearRow;
          }

          // Prefix match for sequels like "Sousou no Frieren (2026)" -> "Sousou no Frieren 2nd Season"
          const prefixRows =
            norm.length >= 3
              ? (await mappingQueryAll(
                  `SELECT t.malid, t.anilist_id, t.mangabaka_id, t.normalized_title, COALESCE(m.title, t.title) AS title
                   FROM titles t
                   JOIN ${mappingTable} m ON (t.malid IS NOT NULL AND m.malid = t.malid)
                   WHERE t.normalized_title GLOB ?
                     AND m.year = ?
                     AND (t.media_type = ? OR t.media_type IS NULL)
                   ORDER BY LENGTH(t.normalized_title) ASC, m.popularity DESC
                   LIMIT 5`,
                  [`${norm}*`, folderYear, mediaType],
                )) || []
              : [];
          const confidentRow = prefixRows.find(
            (r) =>
              (r.malid || r.anilist_id || r.mangabaka_id) &&
              isConfidentPrefixMatch(norm, r.normalized_title),
          );
          if (confidentRow) {
            return confidentRow;
          }
        }

        const row = await mappingQueryOne(
          `SELECT t.malid, t.anilist_id, t.mangabaka_id, COALESCE(m.title, t.title) AS title
           FROM titles t
           LEFT JOIN ${mappingTable} m ON (t.malid IS NOT NULL AND m.malid = t.malid)
           WHERE t.normalized_title = ?
             AND (t.media_type = ? OR t.media_type IS NULL)
           ORDER BY t.malid IS NOT NULL DESC, t.anilist_id IS NOT NULL DESC, m.popularity DESC
           LIMIT 1`,
          [norm, mediaType],
        );
        if (row && (row.malid || row.anilist_id || row.mangabaka_id)) {
          return row;
        }
      } catch (_) {}
    }
  }

  for (const cand of candidates) {
    const norm = cand.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!norm || (norm.length < 2 && !folderYear)) continue;
    try {
      const orderClause = folderYear
        ? `ORDER BY (CASE WHEN year = ? THEN 0 ELSE 1 END), malid IS NOT NULL DESC, popularity DESC`
        : `ORDER BY malid IS NOT NULL DESC, popularity DESC`;
      const params = folderYear ? [cand, folderYear] : [cand];
      const row = await mappingQueryOne(
        `SELECT malid, anilist_id, ${mediaType === "Manga" ? "mangabaka_id" : "NULL AS mangabaka_id"}, title
         FROM ${mappingTable}
         WHERE LOWER(title) = LOWER(?)
         ${orderClause}
         LIMIT 1`,
        params,
      );
      if (row && (row.malid || row.anilist_id || row.mangabaka_id)) {
        return row;
      }
    } catch (_) {}
  }

  return null;
}

/**
 * Scan all configured library & download folders for Anime/Manga on startup,
 * link unmapped folders via local metadata or normalized *_titles lookup,
 * and insert/update rows in database.db so Hide Downloaded works for external libraries.
 */
async function syncLibraryFoldersWithMapping(options = {}) {
  if (!global.mappingDb) return { ok: false, linked: 0 };
  const targetType = options?.mediaType;
  const forceRelink = Boolean(options?.forceRelink);
  const customFolders = Array.isArray(options?.folders)
    ? options.folders.filter((p) => typeof p === "string" && p.trim())
    : [];
  const onProgress =
    typeof options?.onProgress === "function" ? options.onProgress : null;
  const mediaTypes =
    targetType === "Anime" || targetType === "Manga"
      ? [targetType]
      : ["Anime", "Manga"];
  let totalLinked = 0;

  try {
    const config = await settingfetch();
    const hasTitlesRow = await mappingQueryOne(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='titles'",
    );
    const hasTitlesTable = Boolean(hasTitlesRow);
    const downloadsRoot = await getDownloadsFolder();

    for (const mediaType of mediaTypes) {
      let baseRoots = [];
      if (customFolders.length > 0) {
        baseRoots = [...customFolders];
      } else {
        const { paths: libPaths } = getEffectiveLibraryPaths(mediaType, config);
        const dlLocation = getEffectiveDownloadLocation(mediaType, config);
        baseRoots = [...libPaths];
        if (dlLocation && !baseRoots.includes(dlLocation)) {
          baseRoots.push(dlLocation);
        }
        if (downloadsRoot && !baseRoots.includes(downloadsRoot)) {
          baseRoots.push(downloadsRoot);
        }
        try {
          const { getLibraryFolderSources } = require("./Metadata");
          const extraSources = await getLibraryFolderSources(mediaType);
          for (const src of extraSources || []) {
            if (src?.path && !baseRoots.includes(src.path)) {
              baseRoots.push(src.path);
            }
          }
        } catch (_) {}
      }

      const candidateDirs = [];
      const addDir = (d) => {
        if (d && fs.existsSync(d)) {
          const resolved = path.resolve(d);
          if (!candidateDirs.includes(resolved)) {
            candidateDirs.push(resolved);
          }
        }
      };
      for (const bDir of baseRoots) {
        addDir(path.join(bDir, mediaType));
        addDir(bDir);
      }
      if (candidateDirs.length === 0) continue;

      const existingRows =
        (await queryAll(
          `SELECT id, title, folder_name, provider, MalID, AnilistID, MangaBakaID FROM ${mediaType}`,
        )) || [];
      const byFolder = new Map();
      const byId = new Set();
      for (const r of existingRows) {
        if (r.id) byId.add(String(r.id));
        if (r.folder_name) {
          byFolder.set(String(r.folder_name).toLowerCase(), r);
        }
        if (r.title) {
          const san = sanitizeFolderName(r.title).toLowerCase();
          if (!byFolder.has(san)) byFolder.set(san, r);
        }
      }

      const seenFolderNames = new Set();
      const foldersToCheck = [];
      for (const cDir of candidateDirs) {
        let entries = [];
        try {
          entries = await fs.promises.readdir(cDir, { withFileTypes: true });
        } catch (_) {
          continue;
        }
        for (const dir of entries) {
          if (
            !dir.isDirectory() ||
            dir.name === "Anime" ||
            dir.name === "Manga" ||
            dir.name === "Movies" ||
            dir.name === "MoviesSeries" ||
            dir.name.startsWith(".")
          ) {
            continue;
          }
          const lowerName = dir.name.toLowerCase();
          if (seenFolderNames.has(lowerName)) continue;

          const folderPath = path.join(cDir, dir.name);
          if (!hasLocalMediaFiles(folderPath, mediaType, true)) continue;
          seenFolderNames.add(lowerName);
          foldersToCheck.push({ name: dir.name, lowerName, folderPath });
        }
      }

      let linkedCount = 0;
      const totalFolders = foldersToCheck.length;
      for (let i = 0; i < totalFolders; i++) {
        const { name: folderName, lowerName, folderPath } = foldersToCheck[i];
        if (onProgress) {
          onProgress({
            current: i + 1,
            total: totalFolders,
            folderName,
            linked: totalLinked + linkedCount,
          });
        }

        const existing = byFolder.get(lowerName);
        const hasTrackerId =
          existing &&
          (existing.MalID || existing.AnilistID || existing.MangaBakaID);
        const hasYearTag = /\(\d{4}\)/.test(folderName);
        const canRelink =
          existing &&
          existing.provider === "local" &&
          (forceRelink || hasYearTag);
        if (hasTrackerId && !canRelink) {
          continue;
        }

        const meta =
          readFolderTrackerMetadata(folderPath) ||
          (await resolveFolderTrackerIds(
            folderName,
            mediaType,
            hasTitlesTable,
          ));
        if (!meta || (!meta.malid && !meta.anilist_id && !meta.mangabaka_id)) {
          // Record unmapped local folder so user can map it manually in Unmapped UI
          if (!existing) {
            let newId = folderName;
            if (byId.has(newId)) {
              newId = `local:${mediaType.toLowerCase()}:${folderName}`;
            }
            byId.add(newId);
            await run(
              `INSERT INTO ${mediaType} (id, folder_name, title, type, provider, MalID, AnilistID, MangaBakaID, last_updated)
               VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, ?)`,
              [
                newId,
                folderName,
                folderName,
                mediaType,
                "local",
                new Date().toISOString(),
              ],
            );
          }
          continue;
        }

        const malStr = meta.malid ? String(meta.malid) : null;
        const aniStr = meta.anilist_id ? String(meta.anilist_id) : null;
        const mbStr = meta.mangabaka_id ? String(meta.mangabaka_id) : null;

        if (existing) {
          if (canRelink) {
            await run(
              `UPDATE ${mediaType}
               SET MalID = COALESCE(?, MalID),
                   AnilistID = COALESCE(?, AnilistID),
                   MangaBakaID = COALESCE(?, MangaBakaID),
                   title = COALESCE(?, title)
               WHERE id = ?`,
              [malStr, aniStr, mbStr, meta.title || null, existing.id],
            );
          } else {
            await run(
              `UPDATE ${mediaType}
               SET MalID = COALESCE(NULLIF(MalID, ''), ?),
                   AnilistID = COALESCE(NULLIF(AnilistID, ''), ?),
                   MangaBakaID = COALESCE(NULLIF(MangaBakaID, ''), ?)
               WHERE id = ?`,
              [malStr, aniStr, mbStr, existing.id],
            );
          }
        } else {
          let newId = folderName;
          if (byId.has(newId)) {
            newId = `local:${mediaType.toLowerCase()}:${folderName}`;
          }
          byId.add(newId);
          await run(
            `INSERT INTO ${mediaType} (id, folder_name, title, type, provider, MalID, AnilistID, MangaBakaID, last_updated)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              newId,
              folderName,
              meta.title || folderName,
              mediaType,
              "local",
              malStr,
              aniStr,
              mbStr,
              new Date().toISOString(),
            ],
          );
        }
        linkedCount++;
      }

      if (linkedCount > 0) {
        totalLinked += linkedCount;
        logger.info(
          `[mappingUpdater] Linked ${linkedCount} ${mediaType} library folder(s) to tracker IDs`,
        );
      }
    }
    return { ok: true, linked: totalLinked };
  } catch (err) {
    logger.warn(
      `[mappingUpdater] Failed to sync library folders with mapping: ${err.message}`,
    );
    return { ok: false, linked: totalLinked, error: err.message };
  }
}

async function unlinkAllLocalMappings(mediaType = null) {
  const mediaTypes =
    mediaType === "Anime" || mediaType === "Manga"
      ? [mediaType]
      : ["Anime", "Manga"];
  for (const mt of mediaTypes) {
    await run(
      `DELETE FROM ${mt} WHERE provider = 'local' AND (CustomTag IS NULL OR CustomTag = '' OR CustomTag = '[]')`,
    );
    await run(
      `UPDATE ${mt} SET MalID = NULL, AnilistID = NULL, MangaBakaID = NULL WHERE provider = 'local'`,
    );
  }
  return { ok: true };
}

async function syncLibraryIdsWithMapping() {
  await syncLibraryFoldersWithMapping();
  try {
    // 1. Sync Anime
    const animeProviders = await getMappingProviders("Anime");
    const localAnimeList = await queryAll(
      "SELECT id, MalID, malid, provider, title, folder_name FROM Anime",
    );
    for (const anime of localAnimeList || []) {
      let rawMalId = anime.MalID || anime.malid;
      let malid =
        rawMalId && !isNaN(Number(rawMalId)) && Number(rawMalId) > 0
          ? Number(rawMalId)
          : null;
      const provider = (anime.provider || "").toLowerCase();

      if (!malid) {
        try {
          const unlinkedRow = await queryOne(
            "SELECT malid FROM unlinked_mal_ids WHERE id = ? OR id LIKE ? LIMIT 1",
            [anime.id, `${anime.id}-%`],
          );
          if (unlinkedRow?.malid && !isNaN(Number(unlinkedRow.malid))) {
            malid = Number(unlinkedRow.malid);
          }
        } catch (_) {}
      }

      if (!malid && (anime.title || anime.folder_name)) {
        try {
          const candidates = [anime.title, anime.folder_name].filter(Boolean);
          for (const cand of candidates) {
            const malRow = await queryOne(
              "SELECT id FROM MyAnimeList WHERE LOWER(title) = LOWER(?) LIMIT 1",
              [cand],
            );
            if (malRow?.id && !isNaN(Number(malRow.id))) {
              malid = Number(malRow.id);
              break;
            }
          }
        } catch (_) {}
      }

      if (!malid) {
        try {
          const resolved = await resolveMalIdFromMapping({
            id: anime.id,
            provider,
            mediaType: "Anime",
          });
          if (resolved && !isNaN(Number(resolved))) {
            malid = Number(resolved);
          }
        } catch (_) {}
      }

      if (malid && !rawMalId) {
        try {
          await run("UPDATE Anime SET MalID = ? WHERE id = ? OR id LIKE ?", [
            String(malid),
            anime.id,
            `${anime.id}-%`,
          ]);
        } catch (_) {}
      }

      const cleanProv = provider.replace(/[^a-z0-9]/g, "");
      let matched = animeProviders.find((p) => {
        const tbl = p.table_name.toLowerCase().replace(/[^a-z0-9]/g, "");
        return (
          cleanProv &&
          (tbl === cleanProv ||
            tbl.includes(cleanProv) ||
            cleanProv.includes(tbl))
        );
      });

      const isUuid =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(
          anime.id,
        );
      if (!matched) {
        if (isUuid) {
          matched = animeProviders.find(
            (p) =>
              (p.primary_key_field || "").toLowerCase() === "uuid" ||
              p.table_name === "pahe",
          );
        } else if (!provider || provider === "local source") {
          matched = animeProviders.find((p) => p.table_name === "pahe");
        }
      }
      if (!matched) continue;

      const targetTable = matched.table_name;
      const isPahe = targetTable === "pahe";

      let targetRow = null;
      if (malid) {
        const query = isPahe
          ? `SELECT id, uuid, malid FROM "${targetTable}" WHERE malid = ? LIMIT 1`
          : `SELECT id, malid FROM "${targetTable}" WHERE malid = ? LIMIT 1`;
        targetRow = await mappingQueryOne(query, [malid]);
      }
      if (!targetRow) {
        const query = isPahe
          ? `SELECT id, uuid, malid FROM "${targetTable}" WHERE id = ? OR uuid = ? LIMIT 1`
          : `SELECT id, malid FROM "${targetTable}" WHERE id = ? LIMIT 1`;
        targetRow = isPahe
          ? await mappingQueryOne(query, [anime.id, anime.id])
          : await mappingQueryOne(query, [anime.id]);
      }

      if (targetRow) {
        const latestId = isPahe ? targetRow.id || targetRow.uuid : targetRow.id;
        if (latestId && latestId !== anime.id) {
          const existingFolder =
            anime.folder_name ||
            (anime.title ? sanitizeFolderName(anime.title) : anime.id);
          try {
            await run(
              "UPDATE Anime SET folder_name = COALESCE(NULLIF(folder_name, ''), ?) WHERE id = ? OR id LIKE ?",
              [existingFolder, anime.id, `${anime.id}-%`],
            );
          } catch (_) {}

          await run(
            "UPDATE OR REPLACE Anime SET id = REPLACE(id, ?, ?) WHERE id = ? OR id LIKE ?",
            [anime.id, latestId, anime.id, `${anime.id}-%`],
          );

          await run(
            "UPDATE WatchHistory SET anime_id = REPLACE(anime_id, ?, ?) WHERE anime_id = ? OR anime_id LIKE ?",
            [anime.id, latestId, anime.id, `${anime.id}-%`],
          );

          await run(
            "UPDATE OR REPLACE SkipTimes SET anime_id = REPLACE(anime_id, ?, ?) WHERE anime_id = ? OR anime_id LIKE ?",
            [anime.id, latestId, anime.id, `${anime.id}-%`],
          );

          try {
            await run(
              "UPDATE DownloadQueue SET id = REPLACE(id, ?, ?) WHERE id = ? OR id LIKE ?",
              [anime.id, latestId, anime.id, `${anime.id}-%`],
            );
          } catch (_) {}

          try {
            await run(
              "UPDATE OR REPLACE unlinked_mal_ids SET id = REPLACE(id, ?, ?) WHERE id = ? OR id LIKE ?",
              [anime.id, latestId, anime.id, `${anime.id}-%`],
            );
          } catch (_) {}

          if (targetRow.malid || malid) {
            const saveMalId = String(targetRow.malid || malid);
            await run("UPDATE Anime SET MalID = ? WHERE id = ? OR id LIKE ?", [
              saveMalId,
              latestId,
              `${latestId}-%`,
            ]);
          }

          try {
            if (typeof global.sendToRenderer === "function") {
              global.sendToRenderer("anime-id-updated", {
                oldId: anime.id,
                newId: latestId,
                provider: anime.provider || targetTable,
                mediaType: "Anime",
              });
            }
          } catch (_) {}
        }
      }
    }

    // 1.5 Sync standalone WatchHistory entries that are not in Anime table
    try {
      const standaloneHistory = await queryAll(
        "SELECT DISTINCT anime_id, anime_title FROM WatchHistory WHERE anime_id NOT IN (SELECT id FROM Anime)",
      );
      for (const hist of standaloneHistory || []) {
        if (!hist.anime_id) continue;
        const isUuid =
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(
            hist.anime_id,
          );
        if (!isUuid) continue;

        let targetRow = null;
        try {
          targetRow = await mappingQueryOne(
            "SELECT id, uuid, malid FROM pahe WHERE id = ? OR uuid = ? LIMIT 1",
            [hist.anime_id, hist.anime_id],
          );
        } catch (_) {}

        if (!targetRow && hist.anime_title) {
          try {
            const malRow = await queryOne(
              "SELECT id FROM MyAnimeList WHERE LOWER(title) = LOWER(?) LIMIT 1",
              [hist.anime_title],
            );
            if (malRow?.id) {
              targetRow = await mappingQueryOne(
                "SELECT id, uuid, malid FROM pahe WHERE malid = ? LIMIT 1",
                [Number(malRow.id)],
              );
            }
          } catch (_) {}
        }

        const targetId = targetRow ? targetRow.id || targetRow.uuid : null;
        if (targetId && targetId !== hist.anime_id) {
          await run(
            "UPDATE WatchHistory SET anime_id = REPLACE(anime_id, ?, ?) WHERE anime_id = ? OR anime_id LIKE ?",
            [hist.anime_id, targetId, hist.anime_id, `${hist.anime_id}-%`],
          );
          await run(
            "UPDATE OR REPLACE SkipTimes SET anime_id = REPLACE(anime_id, ?, ?) WHERE anime_id = ? OR anime_id LIKE ?",
            [hist.anime_id, targetId, hist.anime_id, `${hist.anime_id}-%`],
          );
        }
      }
    } catch (whErr) {
      logger.error(
        `[mappingUpdater] Failed to sync standalone WatchHistory: ${whErr.message}`,
      );
    }

    // 2. Sync Manga
    const mangaProviders = await getMappingProviders("Manga");
    const localMangaList = await queryAll(
      "SELECT id, MalID, malid, provider, title, folder_name FROM Manga",
    );
    for (const manga of localMangaList || []) {
      let rawMalId = manga.MalID || manga.malid;
      let malid =
        rawMalId && !isNaN(Number(rawMalId)) && Number(rawMalId) > 0
          ? Number(rawMalId)
          : null;
      const provider = (manga.provider || "").toLowerCase();

      if (!malid) {
        try {
          const unlinkedRow = await queryOne(
            "SELECT malid FROM unlinked_mal_ids WHERE id = ? LIMIT 1",
            [manga.id],
          );
          if (unlinkedRow?.malid && !isNaN(Number(unlinkedRow.malid))) {
            malid = Number(unlinkedRow.malid);
          }
        } catch (_) {}
      }

      if (!malid && (manga.title || manga.folder_name)) {
        try {
          const candidates = [manga.title, manga.folder_name].filter(Boolean);
          for (const cand of candidates) {
            const malRow = await queryOne(
              "SELECT id FROM MyMangaList WHERE LOWER(title) = LOWER(?) LIMIT 1",
              [cand],
            );
            if (malRow?.id && !isNaN(Number(malRow.id))) {
              malid = Number(malRow.id);
              break;
            }
          }
        } catch (_) {}
      }

      if (!malid) {
        try {
          const resolved = await resolveMalIdFromMapping({
            id: manga.id,
            provider,
            mediaType: "Manga",
          });
          if (resolved && !isNaN(Number(resolved))) {
            malid = Number(resolved);
          }
        } catch (_) {}
      }

      if (malid && !rawMalId) {
        try {
          await run("UPDATE Manga SET MalID = ? WHERE id = ?", [
            String(malid),
            manga.id,
          ]);
        } catch (_) {}
      }

      const cleanProv = provider.replace(/[^a-z0-9]/g, "");
      let matched = mangaProviders.find((p) => {
        const tbl = p.table_name.toLowerCase().replace(/[^a-z0-9]/g, "");
        return (
          cleanProv &&
          (tbl === cleanProv ||
            tbl.includes(cleanProv) ||
            cleanProv.includes(tbl))
        );
      });
      if (!matched) continue;

      const targetTable = matched.table_name;
      let targetRow = null;
      if (malid) {
        targetRow = await mappingQueryOne(
          `SELECT id, malid FROM "${targetTable}" WHERE malid = ? LIMIT 1`,
          [malid],
        );
      }
      if (!targetRow) {
        targetRow = await mappingQueryOne(
          `SELECT id, malid FROM "${targetTable}" WHERE id = ? LIMIT 1`,
          [manga.id],
        );
      }

      if (targetRow) {
        const latestId = targetRow.id;
        if (latestId && latestId !== manga.id) {
          const existingFolder =
            manga.folder_name ||
            (manga.title ? sanitizeFolderName(manga.title) : manga.id);
          try {
            await run(
              "UPDATE Manga SET folder_name = COALESCE(NULLIF(folder_name, ''), ?) WHERE id = ?",
              [existingFolder, manga.id],
            );
          } catch (_) {}

          await run(
            "UPDATE OR REPLACE Manga SET id = REPLACE(id, ?, ?) WHERE id = ?",
            [manga.id, latestId, manga.id],
          );

          await run(
            "UPDATE ReadHistory SET manga_id = REPLACE(manga_id, ?, ?) WHERE manga_id = ?",
            [manga.id, latestId, manga.id],
          );

          try {
            await run(
              "UPDATE DownloadQueue SET id = REPLACE(id, ?, ?) WHERE id = ?",
              [manga.id, latestId, manga.id],
            );
          } catch (_) {}

          try {
            await run(
              "UPDATE OR REPLACE unlinked_mal_ids SET id = REPLACE(id, ?, ?) WHERE id = ?",
              [manga.id, latestId, manga.id],
            );
          } catch (_) {}

          if (targetRow.malid || malid) {
            const saveMalId = String(targetRow.malid || malid);
            await run("UPDATE Manga SET MalID = ? WHERE id = ?", [
              saveMalId,
              latestId,
            ]);
          }

          try {
            if (typeof global.sendToRenderer === "function") {
              global.sendToRenderer("anime-id-updated", {
                oldId: manga.id,
                newId: latestId,
                provider: manga.provider || targetTable,
                mediaType: "Manga",
              });
            }
          } catch (_) {}
        }
      }
    }

    try {
      const orphanWatchList = await queryAll(
        "SELECT DISTINCT anime_id, anime_title FROM WatchHistory WHERE anime_id NOT IN (SELECT id FROM Anime)",
      );
      for (const item of orphanWatchList || []) {
        if (!item.anime_id) continue;
        let malid = null;
        if (item.anime_title) {
          const malRow = await queryOne(
            "SELECT id FROM MyAnimeList WHERE LOWER(title) = LOWER(?) LIMIT 1",
            [item.anime_title],
          );
          if (malRow?.id && !isNaN(Number(malRow.id))) {
            malid = Number(malRow.id);
          }
        }
        if (!malid) {
          try {
            const resolved = await resolveMalIdFromMapping({
              id: item.anime_id,
              mediaType: "Anime",
            });
            if (resolved && !isNaN(Number(resolved))) {
              malid = Number(resolved);
            }
          } catch (_) {}
        }
        if (malid) {
          const targetTable = "pahe";
          const targetRow = await mappingQueryOne(
            `SELECT id, uuid, malid FROM "${targetTable}" WHERE malid = ? LIMIT 1`,
            [malid],
          );
          if (targetRow) {
            const latestId = targetRow.id || targetRow.uuid;
            if (latestId && latestId !== item.anime_id) {
              await run(
                "UPDATE WatchHistory SET anime_id = REPLACE(anime_id, ?, ?) WHERE anime_id = ? OR anime_id LIKE ?",
                [item.anime_id, latestId, item.anime_id, `${item.anime_id}-%`],
              );
              await run(
                "UPDATE OR REPLACE SkipTimes SET anime_id = REPLACE(anime_id, ?, ?) WHERE anime_id = ? OR anime_id LIKE ?",
                [item.anime_id, latestId, item.anime_id, `${item.anime_id}-%`],
              );
              try {
                if (typeof global.sendToRenderer === "function") {
                  global.sendToRenderer("anime-id-updated", {
                    oldId: item.anime_id,
                    newId: latestId,
                    provider: targetTable,
                    mediaType: "Anime",
                  });
                }
              } catch (_) {}
            }
          }
        }
      }
    } catch (_) {}

    // 3. Prune duplicate local mappings in unlinked_mal_ids that now exist in mapping.db
    try {
      if (global.db && global.mappingDb) {
        const localOverrides = await queryAll(
          "SELECT id, malid FROM unlinked_mal_ids WHERE malid IS NOT NULL",
        );
        for (const row of localOverrides || []) {
          if (!row.id) continue;
          let resolvedMalId = await resolveMalIdFromMapping({ id: row.id });
          if (!resolvedMalId && row.id.includes("-")) {
            const stripped = row.id.replace(/-[^-]+$/, "");
            resolvedMalId = await resolveMalIdFromMapping({ id: stripped });
          }
          if (resolvedMalId) {
            await run("DELETE FROM unlinked_mal_ids WHERE id = ?", [row.id]);
            try {
              await mappingRun(
                "DELETE FROM unmapped_items WHERE id = ? OR id LIKE ?",
                [row.id, `%${row.id}%`],
              );
            } catch (_) {}
            logger.info(
              `[mappingUpdater] Pruned duplicate local mapping for ${row.id} as it is mapped in server mapping.db (MAL ID: ${resolvedMalId})`,
            );
          }
        }
      }
    } catch (pruneErr) {
      logger.error(
        `[mappingUpdater] Error pruning duplicate local mappings: ${pruneErr.message}`,
      );
    }

    if (typeof syncDomainConcurrencyFromMappingDb === "function") {
      await syncDomainConcurrencyFromMappingDb();
    }
  } catch (err) {
    logger.error(`[mappingUpdater] Failed to sync library IDs: ${err.message}`);
  }
}

async function saveApprovedProviders(list) {
  const normalized = new Set(
    (Array.isArray(list) ? list : [])
      .map((x) =>
        String(x || "")
          .toLowerCase()
          .trim(),
      )
      .filter(Boolean),
  );
  global.__approvedProvidersSet = normalized;
  try {
    if (global.mappingDb) {
      await global.mappingDb
        .prepare(
          "INSERT OR REPLACE INTO mapping_meta (key, value) VALUES (?, ?)",
        )
        .run("approved_providers", JSON.stringify(Array.from(normalized)));
    }
  } catch (_) {}
}

async function getApprovedProvidersSet() {
  if (global.__approvedProvidersSet instanceof Set) {
    return global.__approvedProvidersSet;
  }
  const set = new Set();
  try {
    if (global.mappingDb) {
      const row = await global.mappingDb
        .prepare("SELECT value FROM mapping_meta WHERE key = ?")
        .get("approved_providers");
      if (row?.value) {
        const arr = JSON.parse(row.value);
        if (Array.isArray(arr)) {
          for (const item of arr) {
            const s = String(item || "")
              .toLowerCase()
              .trim();
            if (s) set.add(s);
          }
        }
      }
    }
  } catch (_) {}
  global.__approvedProvidersSet = set;
  return set;
}

async function isTrustedProvider(providerName) {
  const raw = String(providerName || "").trim();
  if (!raw) return false;
  const lower = raw.toLowerCase();
  if (lower === "local" || lower === "local source") return false;

  const scraper =
    global.Anime_providers?.[raw] ||
    global.Manga_providers?.[raw] ||
    global.Movies_providers?.[raw] ||
    null;

  const hasSlash = raw.includes("/");
  const cleanName = (hasSlash ? raw.split("/").pop() : scraper?.name || raw)
    .toLowerCase()
    .trim();
  const owner = (
    hasSlash ? raw.split("/")[0].replace(/^@/, "") : scraper?.repoOwner || ""
  )
    .toLowerCase()
    .trim();

  if (!cleanName) return false;
  if (owner === "theyogmehta") return true;

  const approvedSet = await getApprovedProvidersSet();
  if (owner) {
    return approvedSet.has(`@${owner}/${cleanName}`);
  }
  // Legacy bare name: only trusted if an official TheYogMehta scraper is loaded under that name
  // or if it matches an approved provider
  if (
    global.Anime_providers?.[cleanName]?.repoOwner?.toLowerCase() ===
      "theyogmehta" ||
    global.Manga_providers?.[cleanName]?.repoOwner?.toLowerCase() ===
      "theyogmehta"
  ) {
    return true;
  }
  for (const entry of approvedSet) {
    if (entry.endsWith(`/${cleanName}`)) return true;
  }
  return false;
}

module.exports = {
  checkForMappingUpdates,
  applySyncResponse,
  syncExtensionMapping,
  healProviderEntries,
  cleanupExtensionMapping,
  ensureMappingTablesExist,
  syncLibraryFoldersWithMapping,
  unlinkAllLocalMappings,
  isTrustedProvider,
};
