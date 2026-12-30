const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { sweepStaleStaging, stagingPathsFor, createStagingOwners } = require("./staleSweep");

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sv-sweep-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function put(file, data = "x") {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
}

const exists = (file) => {
  try {
    fs.lstatSync(file);
    return true;
  } catch {
    return false;
  }
};

// A directory link: a junction on Windows, where a symlink needs extra rights
function linkDir(target, link) {
  fs.symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
}

test("sweepStaleStaging removes staging files and .temp_ folders anywhere under the root", async (t) => {
  const root = scratch(t);
  const show = path.join(root, "Anime", "Show");
  const stale = [
    path.join(show, "1Ep.mp4.downloading"),
    path.join(show, "1Ep.mp4.remux.mp4"),
    path.join(show, "1Ep.mp4.remux.mp4.part"),
    path.join(show, "2Ep.mp4.part"),
    path.join(root, "MoviesSeries", "Film", "1", "Movie.mp4.downloading"),
  ];
  stale.forEach((f) => put(f));
  put(path.join(show, ".temp_1Ep.ts", "0.ts"));
  put(path.join(show, ".temp_1Ep_audio.ts", "0.ts"));

  const { removed } = await sweepStaleStaging(root, new Set());

  assert.equal(removed, 7);
  for (const f of stale) assert.equal(exists(f), false, path.basename(f));
  assert.equal(exists(path.join(show, ".temp_1Ep.ts")), false);
  assert.equal(exists(path.join(show, ".temp_1Ep_audio.ts")), false);
  assert.equal(exists(show), true, "the show's folder stays");
});

test("sweepStaleStaging keeps finished episodes, segments, subtitles and the user's own files", async (t) => {
  const root = scratch(t);
  const show = path.join(root, "Anime", "Show");
  const kept = [
    path.join(show, "1Ep.mp4"),
    path.join(show, "1Ep.ts"),
    path.join(show, "subs", "1Ep.en.srt"),
    path.join(show, "1Ep.srt"),
    path.join(show, "poster.jpg"),
    path.join(root, "notes.txt"),
    path.join(root, "my.part.txt"),
    path.join(root, "temp_holiday", "clip.mp4"),
  ];
  kept.forEach((f) => put(f));

  const { removed } = await sweepStaleStaging(root, new Set());

  assert.equal(removed, 0);
  for (const f of kept) assert.equal(exists(f), true, path.relative(root, f));
});

test("sweepStaleStaging keeps the staging of downloads it is told about", async (t) => {
  const root = scratch(t);
  const show = path.join(root, "Anime", "Show");
  const owned = stagingPathsFor(path.join(show, "3Ep"));
  put(path.join(show, "3Ep.mp4.downloading"));
  put(path.join(show, "3Ep.mp4.remux.mp4.part"));
  put(path.join(show, ".temp_3Ep.ts", "0.ts"));
  put(path.join(show, ".temp_3Ep_audio.ts", "0.ts"));
  put(path.join(show, "4Ep.mp4.downloading"));

  const { removed } = await sweepStaleStaging(root, new Set(owned));

  assert.equal(removed, 1);
  assert.equal(exists(path.join(show, "4Ep.mp4.downloading")), false);
  assert.equal(exists(path.join(show, "3Ep.mp4.downloading")), true);
  assert.equal(exists(path.join(show, "3Ep.mp4.remux.mp4.part")), true);
  assert.equal(exists(path.join(show, ".temp_3Ep.ts", "0.ts")), true);
  assert.equal(exists(path.join(show, ".temp_3Ep_audio.ts", "0.ts")), true);
});

test("sweepStaleStaging never follows a link out of the root", async (t) => {
  const outside = scratch(t);
  const root = scratch(t);
  put(path.join(outside, "1Ep.mp4.downloading"));
  put(path.join(outside, ".temp_1Ep.ts", "0.ts"));
  put(path.join(outside, "keep", "0.ts"));
  linkDir(outside, path.join(root, "linked"));
  linkDir(path.join(outside, "keep"), path.join(root, ".temp_link.ts"));
  put(path.join(root, ".temp_2Ep.ts", "0.ts"));
  linkDir(path.join(outside, "keep"), path.join(root, ".temp_2Ep.ts", "inside"));

  const { removed } = await sweepStaleStaging(root, new Set());

  assert.equal(removed, 1, "only the real .temp_2Ep.ts folder");
  assert.equal(exists(path.join(outside, "1Ep.mp4.downloading")), true);
  assert.equal(exists(path.join(outside, ".temp_1Ep.ts", "0.ts")), true);
  assert.equal(exists(path.join(outside, "keep", "0.ts")), true, "a link inside a removed folder is not followed");
  assert.equal(exists(path.join(root, "linked")), true, "links are left alone");
  assert.equal(exists(path.join(root, ".temp_link.ts")), true);
});

test("sweepStaleStaging on a missing root removes nothing", async (t) => {
  const root = path.join(scratch(t), "missing");
  assert.deepEqual(await sweepStaleStaging(root, new Set()), { removed: 0 });
});

test("staging owners survive a restart and drop episodes that left the queue", (t) => {
  const file = path.join(scratch(t), "staging-owners.json");
  const show = path.join(os.tmpdir(), "Show");
  const before = createStagingOwners(file);
  before.own("ep-1", path.join(show, "1Ep"));
  before.own("ep-2", path.join(show, "2Ep"));

  const after = createStagingOwners(file);
  const owned = after.ownedPaths(["ep-2", "ep-3"]);

  assert.deepEqual([...owned].sort(), stagingPathsFor(path.join(show, "2Ep")).sort());
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, "utf8"))), ["ep-2"]);
  // A download that starts while the sweep runs joins the same set
  after.own("ep-3", path.join(show, "3Ep"));
  assert.equal(owned.has(path.join(show, ".temp_3Ep.ts")), true);
});

test("staging owners start empty without a saved file, or with a damaged one", (t) => {
  const dir = scratch(t);
  assert.equal(createStagingOwners(path.join(dir, "none.json")).ownedPaths(["ep-1"]).size, 0);
  fs.writeFileSync(path.join(dir, "bad.json"), "{not json");
  assert.equal(createStagingOwners(path.join(dir, "bad.json")).ownedPaths(["ep-1"]).size, 0);
});
