const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { download } = require("../../backend/utils/downloader");

test("download() describes the finished file for subtitle generation", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "handoff-"));
  const video = Buffer.alloc(2 * 1024 * 1024, 1);
  const server = http.createServer((req, res) => {
    if (req.url === "/en.vtt") {
      res.end("WEBVTT\n\n00:00.000 --> 00:01.000\nHi\n");
      return;
    }
    res.setHeader("content-type", "video/mp4");
    res.setHeader("content-length", video.length);
    res.end(req.method === "HEAD" ? undefined : video);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const run = (Epnum, extra) =>
    download({
      directory,
      Epnum,
      EpID: `ep-${Epnum}`,
      caption: "Downloading",
      streamUrl: `${base}/video.mp4`,
      isM3U8: false,
      ...extra,
    });

  assert.deepStrictEqual(await run(1), {
    path: path.join(directory, "1Ep.mp4"),
    directory,
    epNum: 1,
    fileBase: null,
    hasSourceSubtitles: false,
  });
  const withSubs = await run(2, {
    fileBase: "Show - S01E02",
    subtitles: [{ url: `${base}/en.vtt`, lang: "English" }],
  });
  assert.strictEqual(withSubs.fileBase, "Show - S01E02");
  assert.strictEqual(withSubs.hasSourceSubtitles, true);
  assert.strictEqual((await run(3, { subdub: "hsub" })).hasSourceSubtitles, true);
});
