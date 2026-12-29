const test = require("node:test");
const assert = require("node:assert");
const { pickAudioLine } = require("./hlsAudio");

// Taken from a real anikoto master playlist: the same stream for sub and dub.
const JA = `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="Japanese",DEFAULT=YES,AUTOSELECT=YES,LANGUAGE="ja",CHANNELS="2",URI="audio/ja/index.m3u8"`;
const EN = `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="English",DEFAULT=NO,AUTOSELECT=NO,LANGUAGE="en",CHANNELS="2",URI="audio/en/index.m3u8"`;

test("sub and hsub take the original Japanese audio", () => {
  assert.strictEqual(pickAudioLine([EN, JA], "sub"), JA);
  assert.strictEqual(pickAudioLine([JA, EN], "hsub"), JA);
});

test("dub takes the preferred dub language", () => {
  assert.strictEqual(pickAudioLine([JA, EN], "dub"), EN);
  assert.strictEqual(pickAudioLine([JA, EN], "dub", "Japanese"), JA);
});

test("no sub/dub choice keeps the old behavior (preferred dub first)", () => {
  assert.strictEqual(pickAudioLine([JA, EN], null), EN);
});

test("sub without a Japanese track takes the default non-dub track", () => {
  const ko = `#EXT-X-MEDIA:TYPE=AUDIO,NAME="Korean",DEFAULT=YES,LANGUAGE="ko",URI="ko.m3u8"`;
  const zh = `#EXT-X-MEDIA:TYPE=AUDIO,NAME="Chinese",DEFAULT=NO,LANGUAGE="zh",URI="zh.m3u8"`;
  assert.strictEqual(pickAudioLine([EN, zh, ko], "sub"), ko);
  assert.strictEqual(pickAudioLine([EN, zh], "sub"), zh);
});

test("only a dub track, or tracks without a URI", () => {
  assert.strictEqual(pickAudioLine([EN], "sub"), EN);
  const noUri = `#EXT-X-MEDIA:TYPE=AUDIO,NAME="Japanese",DEFAULT=YES,LANGUAGE="ja"`;
  assert.strictEqual(pickAudioLine([noUri, EN], "sub"), EN);
  assert.strictEqual(pickAudioLine([noUri], "sub"), null);
  assert.strictEqual(pickAudioLine([], "dub"), null);
});
