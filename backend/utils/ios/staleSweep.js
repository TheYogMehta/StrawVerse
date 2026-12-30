// iOS: an app killed in the middle of a download leaves its staging files in Documents, which the Files app shows.
// The sweep at start-up (capacitor/www/nodejs/main.js) removes them, except the ones of episodes still queued:
// the next run resumes from their .temp_ segments (downloader.js).
const fs = require("fs");
const path = require("path");

// downloader.js's .downloading, remuxMedia's .remux.mp4 and the JS remuxer's .part (ffmpeg/remux.js, js-remux.js)
const STAGING_FILE = /\.(downloading|remux\.mp4|mp4\.part)$/;
const STAGING_DIR = /^\.temp_/;

/** The staging paths of an episode whose files are `<stem>.mp4` and `<stem>.ts` (downloader.js). */
function stagingPathsFor(stem) {
  const dir = path.dirname(stem);
  const base = path.basename(stem);
  const mp4 = `${stem}.mp4`;
  return [
    `${mp4}.downloading`,
    `${mp4}.remux.mp4`,
    `${mp4}.remux.mp4.part`,
    `${mp4}.part`,
    path.join(dir, `.temp_${base}.ts`),
    path.join(dir, `.temp_${base}_audio.ts`),
  ];
}

/**
 * Removes the staging files and .temp_ folders under `root` that are not in `ownedPaths`. Links are never
 * followed or removed (lstat), so nothing outside `root` is touched. Only for iOS's Documents.
 */
async function sweepStaleStaging(root, ownedPaths) {
  let removed = 0;
  const walk = async (dir) => {
    let names;
    try {
      names = await fs.promises.readdir(dir);
    } catch (_) {
      return;
    }
    for (const name of names) {
      const full = path.join(dir, name);
      let stat;
      try {
        stat = await fs.promises.lstat(full);
      } catch (_) {
        continue;
      }
      if (stat.isSymbolicLink()) continue;
      const staging = stat.isDirectory() ? STAGING_DIR.test(name) : stat.isFile() && STAGING_FILE.test(name);
      if (!staging) {
        if (stat.isDirectory()) await walk(full);
        continue;
      }
      if (ownedPaths.has(full)) continue;
      try {
        // rm unlinks links inside the folder without following them
        await fs.promises.rm(full, { recursive: true });
        removed++;
      } catch (_) {}
    }
  };
  await walk(path.resolve(root));
  return { removed };
}

/**
 * Which queued episode's download made which staging, saved in `file` so it outlives the app. `ownedPaths`
 * returns one live Set: a download that starts while the sweep runs adds its paths before it makes them.
 */
function createStagingOwners(file) {
  let owners = null;
  const owned = new Set();
  const load = () => {
    if (!owners) {
      try {
        owners = JSON.parse(fs.readFileSync(file, "utf8"));
      } catch (_) {}
      if (!owners || typeof owners !== "object") owners = {};
    }
    return owners;
  };
  const save = () => {
    try {
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(owners));
      fs.renameSync(`${file}.tmp`, file);
    } catch (_) {}
  };
  return {
    own(epid, stem) {
      load()[String(epid)] = stem;
      for (const p of stagingPathsFor(stem)) owned.add(p);
      save();
    },
    /** The staging of the queued episodes; forgets the ones that left the queue. */
    ownedPaths(queuedEpids) {
      const queued = new Set(queuedEpids.map(String));
      const all = load();
      for (const [epid, stem] of Object.entries(all)) {
        if (!queued.has(epid) || typeof stem !== "string") delete all[epid];
        else for (const p of stagingPathsFor(stem)) owned.add(p);
      }
      save();
      return owned;
    },
  };
}

module.exports = { sweepStaleStaging, stagingPathsFor, createStagingOwners };
