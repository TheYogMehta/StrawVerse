const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { addSubtitleRenditions, subtitlePlaylist, toWebVtt } = require("./hlsSubtitles");

const fx = (name) => path.join(__dirname, "..", "..", "..", "capacitor", "test-fixtures", "js-remux", name);
const proxy = "http://127.0.0.1:9545";
const subsUri = (src, ref = "") =>
  `${proxy}/api/stream/subs.m3u8?src=${encodeURIComponent(src)}${ref && `&referer=${encodeURIComponent(ref)}`}`;
const subs = [
  { url: "https://cdn.test/en.srt", lang: "English", label: "English" },
  { url: "https://cdn.test/es.vtt", lang: "Spanish", label: "Spanish" },
];

test("addSubtitleRenditions adds a rendition per sub and puts every variant in the subs group", () => {
  const master = [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    "#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360",
    "http://p/360.m3u8",
    '#EXT-X-STREAM-INF:BANDWIDTH=2000000,SUBTITLES="old"',
    "http://p/720.m3u8",
    "",
  ].join("\n");
  const out = addSubtitleRenditions(master, subs, proxy, {
    referer: "https://site.test/",
    preferredLanguages: ["Spanish", "English"],
  });
  assert.equal(
    out,
    [
      "#EXTM3U",
      "#EXT-X-VERSION:3",
      `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",DEFAULT=NO,AUTOSELECT=NO,URI="${subsUri("https://cdn.test/en.srt", "https://site.test/")}"`,
      `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Spanish",LANGUAGE="es",DEFAULT=YES,AUTOSELECT=YES,URI="${subsUri("https://cdn.test/es.vtt", "https://site.test/")}"`,
      '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,SUBTITLES="subs"',
      "http://p/360.m3u8",
      '#EXT-X-STREAM-INF:BANDWIDTH=2000000,SUBTITLES="subs"',
      "http://p/720.m3u8",
      "",
    ].join("\n"),
  );
});

test("the preferred language also matches language codes, and with no match nothing is default", () => {
  const coded = [
    { url: "https://cdn.test/a.vtt", lang: "Português" },
    { url: "https://cdn.test/b.vtt", label: "eng-2" },
  ];
  const master = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8\n";
  const english = addSubtitleRenditions(master, coded, proxy, { preferredLanguages: ["English"] });
  assert.match(english, /NAME="eng-2",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES/);
  assert.match(english, /NAME="Português",DEFAULT=NO,AUTOSELECT=NO/);
  const none = addSubtitleRenditions(master, coded, proxy, { preferredLanguages: [] });
  assert.doesNotMatch(none, /DEFAULT=YES/);
});

test("a media playlist is wrapped in a one-variant master", () => {
  const media = "#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:10.0,\nseg0.ts\n#EXT-X-ENDLIST\n";
  const variant = "http://127.0.0.1:9545/api/stream/m3u8?url=x";
  assert.equal(
    addSubtitleRenditions(media, subs.slice(0, 1), proxy, { variantUri: variant, preferredLanguages: ["English"] }),
    [
      "#EXTM3U",
      `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,URI="${subsUri("https://cdn.test/en.srt")}"`,
      '#EXT-X-STREAM-INF:BANDWIDTH=1000000,SUBTITLES="subs"',
      variant,
      "",
    ].join("\n"),
  );
});

test("no usable subs leaves the playlist alone; names are unique and safe", () => {
  const master = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8\n";
  assert.equal(addSubtitleRenditions(master, [], proxy), master);
  const thumbs = [{ url: "https://cdn.test/thumbs.vtt", kind: "thumbnails" }, { url: "file:///etc/passwd", lang: "English" }];
  assert.equal(addSubtitleRenditions(master, thumbs, proxy), master);
  const out = addSubtitleRenditions(
    master,
    [{ url: "https://cdn.test/1.vtt", lang: 'Eng"lish' }, { url: "https://cdn.test/2.vtt", lang: "English" }, { url: "https://cdn.test/3.vtt" }],
    proxy,
  );
  assert.deepEqual(
    [...out.matchAll(/NAME="([^"]*)"/g)].map((m) => m[1]),
    ["English", "English 2", "Subtitle 3"],
  );
});

test("SRT and ASS become exactly this WebVTT", () => {
  assert.equal(
    toWebVtt(fs.readFileSync(fx("sample.srt"), "utf8")),
    "WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.500\nHello from <i>SRT</i>\n\n2\n00:00:03.000 --> 00:00:04.000\nSecond SRT line\n",
  );
  assert.equal(
    toWebVtt(fs.readFileSync(fx("sample.ass"), "utf8")),
    "WEBVTT\n\n00:00:01.000 --> 00:00:02.500\nHello from ASS\nSecond row\n\n00:00:03.000 --> 00:00:04.000\nLater line, with a comma\n",
  );
  const vtt = fs.readFileSync(fx("sample.vtt"), "utf8");
  assert.equal(toWebVtt(vtt), vtt.replace(/\r\n?/g, "\n"));
  assert.equal(toWebVtt("<html>not a subtitle</html>"), null);
});

test("subtitlePlaylist is one VOD segment that lasts until the last cue ends", () => {
  const vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:02.500\na\n\n01:02:03.400 --> 01:02:04.200\nb\n";
  assert.equal(
    subtitlePlaylist("http://127.0.0.1:9545/api/stream/subs.vtt?src=x", vtt),
    [
      "#EXTM3U",
      "#EXT-X-VERSION:3",
      "#EXT-X-TARGETDURATION:3725",
      "#EXT-X-MEDIA-SEQUENCE:0",
      "#EXT-X-PLAYLIST-TYPE:VOD",
      "#EXTINF:3725.000,",
      "http://127.0.0.1:9545/api/stream/subs.vtt?src=x",
      "#EXT-X-ENDLIST",
      "",
    ].join("\n"),
  );
  assert.match(subtitlePlaylist("u", "WEBVTT\n"), /#EXTINF:1\.000,/);
});
