// The m3u8 proxy on iOS (media.js): explicit AES-128 IVs, side-loaded subtitle renditions and the subtitle
// routes. Upstream is a stub of global.axios; nothing leaves the machine.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const express = require("express");
const router = require("./media");

global.PORT = 9545;
const upstream = {};
global.axios = {
  get: async (url) => {
    if (!(url in upstream)) {
      const err = new Error("Request failed with status code 404");
      err.response = { status: 404 };
      throw err;
    }
    return { status: 200, headers: {}, data: upstream[url] };
  },
};

const platform = Object.getOwnPropertyDescriptor(process, "platform");
const seg = (u) => `http://127.0.0.1:9545/api/stream/segment.ts?url=${encodeURIComponent(u)}`;
const iv = (n) => `IV=0x${n.toString(16).padStart(32, "0")}`;

// One request to the router, with process.platform "ios" for its duration when `ios` is set.
async function get(t, ios, pathAndQuery) {
  const app = express();
  app.use(router);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  if (ios) Object.defineProperty(process, "platform", { ...platform, value: "ios" });
  try {
    // node:http, not fetch: fetch needs WebAssembly, which --jitless (as in the app) leaves out
    const res = await new Promise((resolve, reject) =>
      http.get(`http://127.0.0.1:${server.address().port}${pathAndQuery}`, resolve).on("error", reject),
    );
    let text = "";
    for await (const chunk of res) text += chunk;
    return { status: res.statusCode, text };
  } finally {
    Object.defineProperty(process, "platform", platform);
  }
}
const m3u8 = (u, extra = "") => `/api/stream/m3u8?url=${encodeURIComponent(u)}${extra}`;

upstream["https://cdn.test/v/plain.m3u8"] = [
  "#EXTM3U",
  "#EXT-X-TARGETDURATION:10",
  "#EXT-X-MEDIA-SEQUENCE:7",
  '#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.test/key.bin"',
  "#EXTINF:10.0,",
  "a.ts",
  "#EXTINF:10.0,",
  "b.ts",
  "#EXT-X-ENDLIST",
].join("\n");

test("on iOS a key line with no IV gets the media sequence of each segment as its IV", async (t) => {
  const { status, text } = await get(t, true, m3u8("https://cdn.test/v/plain.m3u8"));
  assert.equal(status, 200);
  const key = `#EXT-X-KEY:METHOD=AES-128,URI="${seg("https://cdn.test/key.bin")}"`;
  assert.equal(
    text,
    [
      "#EXTM3U",
      "#EXT-X-TARGETDURATION:10",
      "#EXT-X-MEDIA-SEQUENCE:7",
      `${key},${iv(7)}`,
      "#EXTINF:10.0,",
      seg("https://cdn.test/v/a.ts"),
      `${key},${iv(8)}`,
      "#EXTINF:10.0,",
      seg("https://cdn.test/v/b.ts"),
      "#EXT-X-ENDLIST",
    ].join("\n"),
  );
});

test("on iOS a segment-N name gives the IV, as Android's KwikDataSource reads it", async (t) => {
  upstream["https://cdn.test/v/kwik.m3u8"] = [
    "#EXTM3U",
    '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"',
    "#EXTINF:5.0,",
    "segment-12-v1-a1.jpg",
    "#EXT-X-ENDLIST",
  ].join("\n");
  const { text } = await get(t, true, m3u8("https://cdn.test/v/kwik.m3u8"));
  assert.ok(text.includes(`${seg("https://cdn.test/v/key.bin")}",${iv(12)}\n#EXTINF:5.0,`), text);
  assert.equal(text.match(/#EXT-X-KEY/g).length, 1);
});

test("a key line that has an IV, and every playlist off iOS, is left as it was", async (t) => {
  upstream["https://cdn.test/v/withiv.m3u8"] = [
    "#EXTM3U",
    '#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.test/key.bin",IV=0x0000000000000000000000000000abcd',
    "#EXTINF:10.0,",
    "a.ts",
    "#EXT-X-ENDLIST",
  ].join("\n");
  const withIv = await get(t, true, m3u8("https://cdn.test/v/withiv.m3u8"));
  assert.equal(withIv.text.match(/IV=/g).length, 1);
  assert.match(withIv.text, /IV=0x0000000000000000000000000000abcd/);
  const desktop = await get(t, false, m3u8("https://cdn.test/v/plain.m3u8", "&subs=%5B%5D"));
  assert.doesNotMatch(desktop.text, /IV=/);
  assert.equal(desktop.text.match(/#EXT-X-KEY/g).length, 1);
});

test("on iOS the subs parameter adds renditions; a media playlist is wrapped in a master", async (t) => {
  const subs = encodeURIComponent(JSON.stringify([{ url: "https://cdn.test/en.srt", lang: "English" }]));
  const langs = encodeURIComponent(JSON.stringify(["English"]));
  const extra = `&referer=${encodeURIComponent("https://site.test/")}&subs=${subs}&subLangs=${langs}`;
  const { text } = await get(t, true, m3u8("https://cdn.test/v/plain.m3u8", extra));
  const lines = text.split("\n");
  assert.equal(lines[0], "#EXTM3U");
  assert.match(lines[1], /^#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,URI="http:\/\/127\.0\.0\.1:9545\/api\/stream\/subs\.m3u8\?src=https%3A%2F%2Fcdn\.test%2Fen\.srt&referer=https%3A%2F%2Fsite\.test%2F"$/);
  assert.equal(lines[2], '#EXT-X-STREAM-INF:BANDWIDTH=1000000,SUBTITLES="subs"');
  assert.equal(
    lines[3],
    `http://127.0.0.1:9545/api/stream/m3u8?url=${encodeURIComponent("https://cdn.test/v/plain.m3u8")}&referer=${encodeURIComponent("https://site.test/")}`,
  );
  const desktop = await get(t, false, m3u8("https://cdn.test/v/plain.m3u8", extra));
  assert.doesNotMatch(desktop.text, /SUBTITLES/);
});

test("subs.m3u8 and subs.vtt serve the converted subtitle on iOS only; a missing one is an empty track", async (t) => {
  upstream["https://cdn.test/en.srt"] = "1\r\n00:00:01,000 --> 00:00:02,500\r\nHello\r\n";
  const src = `?src=${encodeURIComponent("https://cdn.test/en.srt")}`;
  const vtt = await get(t, true, `/api/stream/subs.vtt${src}`);
  assert.equal(vtt.status, 200);
  assert.equal(vtt.text, "WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.500\nHello\n");
  const playlist = await get(t, true, `/api/stream/subs.m3u8${src}`);
  assert.match(playlist.text, /#EXTINF:3\.000,\nhttp:\/\/127\.0\.0\.1:9545\/api\/stream\/subs\.vtt\?src=https%3A%2F%2Fcdn\.test%2Fen\.srt\n/);
  const missing = await get(t, true, `/api/stream/subs.vtt?src=${encodeURIComponent("https://cdn.test/gone.srt")}`);
  assert.equal(missing.status, 200);
  assert.equal(missing.text, "WEBVTT\n");
  assert.equal((await get(t, true, "/api/stream/subs.vtt?src=file%3A%2F%2F%2Fetc%2Fpasswd")).status, 400);
  assert.equal((await get(t, false, `/api/stream/subs.vtt${src}`)).status, 404);
});
