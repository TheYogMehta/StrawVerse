const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const platform = Object.getOwnPropertyDescriptor(process, "platform");

// The sidecar subtitles of a downloaded episode, laid out as a download leaves them
// (downloader.CheckSubtitles: subs/<n>Ep.<lang>.<ext>), are what /api/watch lists for it.
// The iOS player reads this list (PlaybackItem.downloaded, SidecarSubtitle.tracks).
test("getSourceById lists the episode's sidecar subtitles in subs/", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sv-local-subs-"));
  const showDir = path.join(tmpDir, "Anime", "CI Show");
  fs.mkdirSync(path.join(showDir, "subs"), { recursive: true });
  fs.writeFileSync(path.join(showDir, "1Ep.mp4"), "video");
  for (const name of ["1Ep.en.vtt", "1Ep.eng.vtt", "1Ep.jpn.ass", "2Ep.en.vtt", "10Ep.en.srt", "1Ep.en.txt"]) {
    fs.writeFileSync(path.join(showDir, "subs", name), "WEBVTT\n");
  }

  // No library row: the folder is the id, as for a title the library has not scanned yet
  const prevDb = global.db;
  global.db = undefined;

  try {
    const { getSourceById } = require("./Metadata");
    const sidecars = async () => {
      const source = await getSourceById("Anime", tmpDir, "CI Show", 1, "sub");
      assert.strictEqual(source?.filepath, path.join(showDir, "1Ep.mp4"));
      assert.ok(source.subtitleFiles.every((s) => s.url.startsWith("/subtitles?file=")));
      return source.subtitleFiles
        .map((s) => ({ file: path.basename(decodeURIComponent(s.url.replace("/subtitles?file=", ""))), lang: s.lang }))
        .sort((a, b) => a.file.localeCompare(b.file));
    };
    const vtt = [
      { file: "1Ep.en.vtt", lang: "en" },
      { file: "1Ep.eng.vtt", lang: "eng" },
    ];
    assert.deepStrictEqual(await sidecars(), vtt);
    // iOS converts ASS to WebVTT for its player (routes/media.js subs.vtt), so it lists those too
    Object.defineProperty(process, "platform", { ...platform, value: "ios" });
    try {
      assert.deepStrictEqual(await sidecars(), [...vtt, { file: "1Ep.jpn.ass", lang: "jpn" }]);
    } finally {
      Object.defineProperty(process, "platform", platform);
    }
  } finally {
    global.db = prevDb;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
