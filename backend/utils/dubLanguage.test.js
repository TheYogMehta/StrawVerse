const test = require("node:test");
const assert = require("node:assert");
const {
  normalizeLanguage,
  languageOrder,
  pickDubLanguage,
  setEpisodeChoice,
  getEpisodeChoice,
  applyDubLanguage,
} = require("./dubLanguage");

const src = (language, quality = "1080p") => ({
  url: `https://cdn.example/${language}/${quality}.m3u8`,
  quality,
  type: "dub",
  language,
});

test("the order is the episode's choice, then the default, then the fallbacks, once each", () => {
  assert.deepStrictEqual(languageOrder({ choice: "ta", preferred: "", fallback: ["hi", "en"] }), ["ta", "hi", "en"]);
  assert.deepStrictEqual(languageOrder({ choice: "", preferred: "hi", fallback: ["hi", "en"] }), ["hi", "en"]);
  assert.deepStrictEqual(languageOrder({ choice: "Tamil", preferred: "x!", fallback: "en" }), ["ta", "en"]);
});

test("names and codes in any case mean the same language", () => {
  assert.strictEqual(normalizeLanguage("Hindi"), "hi");
  assert.strictEqual(normalizeLanguage("HI"), "hi");
  assert.strictEqual(normalizeLanguage(" telugu "), "te");
  assert.strictEqual(normalizeLanguage(""), "");
  assert.strictEqual(normalizeLanguage("not a language"), "");
});

test("sources without language tags pass through untouched", () => {
  const sources = [{ url: "a" }, { url: "b" }];
  const picked = pickDubLanguage(sources, ["ta", "hi"]);
  assert.strictEqual(picked.sources, sources);
  assert.strictEqual(picked.language, null);
  assert.strictEqual(picked.message, undefined);
});

test("the first language in the order that the episode has wins, and only its sources are kept", () => {
  const sources = [src("hi"), src("ta"), src("ta", "720p"), src("en")];
  const picked = pickDubLanguage(sources, ["ta", "hi", "en"]);
  assert.deepStrictEqual(picked.sources.map((s) => `${s.language} ${s.quality}`), ["ta 1080p", "ta 720p"]);
  assert.strictEqual(picked.language, "ta");
  assert.deepStrictEqual(picked.available, ["hi", "ta", "en"]);
});

test("a missing language falls back down the order", () => {
  const picked = pickDubLanguage([src("en"), src("Hindi")], ["ta", "hi", "en"]);
  assert.strictEqual(picked.language, "hi");
  assert.deepStrictEqual(picked.sources.map((s) => s.language), ["Hindi"]);
});

test("when none of the languages is there, nothing plays and the message says what was looked for", () => {
  const picked = pickDubLanguage([src("ja")], ["ta", "hi", "en"]);
  assert.deepStrictEqual(picked.sources, []);
  assert.strictEqual(picked.language, null);
  assert.strictEqual(picked.message, "Not available in Tamil, Hindi or English");
});

test("the per-episode choice is kept per provider and episode, and the oldest goes past 5000", () => {
  setEpisodeChoice("piratexplay", "show-1x1", "ta");
  assert.strictEqual(getEpisodeChoice("piratexplay", "show-1x1"), "ta");
  assert.strictEqual(getEpisodeChoice("other", "show-1x1"), "");
  setEpisodeChoice("piratexplay", "show-1x1", "");
  assert.strictEqual(getEpisodeChoice("piratexplay", "show-1x1"), "");
  for (let i = 0; i <= 5000; i++) setEpisodeChoice("p", `ep-${i}`, "hi");
  assert.strictEqual(getEpisodeChoice("p", "ep-0"), "");
  assert.strictEqual(getEpisodeChoice("p", "ep-5000"), "hi");
});

test("an extension's result gets the chosen language's sources, in a copy, with what was available", () => {
  const result = { sources: [src("hi"), src("ta")], subtitles: [{ url: "s.vtt" }], intro: { start: 0, end: 5 } };
  const out = applyDubLanguage(result, ["ta", "hi"]);
  assert.deepStrictEqual(out.sources.map((s) => s.language), ["ta"]);
  assert.strictEqual(out.dubLanguage, "ta");
  assert.deepStrictEqual(out.dubLanguages, ["hi", "ta"]);
  assert.strictEqual(out.subtitles, result.subtitles);
  assert.deepStrictEqual(out.intro, result.intro);
  assert.strictEqual(result.sources.length, 2, "the cached result is not changed");
});

test("sources under dub are picked too", () => {
  const out = applyDubLanguage({ dub: { sources: [src("en"), src("hi")] }, sub: { sources: [src("ja")] } }, ["hi"]);
  assert.deepStrictEqual(out.dub.sources.map((s) => s.language), ["hi"]);
  assert.deepStrictEqual(out.sub.sources.map((s) => s.language), ["ja"]);
});

test("a result without language tags comes back as it was", () => {
  const result = { sources: [{ url: "a" }] };
  assert.strictEqual(applyDubLanguage(result, ["hi"]), result);
  assert.strictEqual(applyDubLanguage(null, ["hi"]), null);
});

test("no wanted language: no sources and the message", () => {
  const out = applyDubLanguage({ sources: [src("ja")] }, ["ta", "hi", "en"]);
  assert.deepStrictEqual(out.sources, []);
  assert.strictEqual(out.message, "Not available in Tamil, Hindi or English");
});

test("with no languages chosen at all, nothing is filtered", () => {
  const sources = [src("hi"), src("ta")];
  const picked = pickDubLanguage(sources, []);
  assert.strictEqual(picked.sources, sources);
  assert.strictEqual(picked.message, undefined);
  const result = { sources };
  assert.strictEqual(applyDubLanguage(result, []), result);
});

test("a language the app has no name for still counts as a language, so it is not played instead", () => {
  const picked = pickDubLanguage([src("ko")], ["ta", "hi", "en"]);
  assert.deepStrictEqual(picked.sources, []);
  assert.deepStrictEqual(picked.available, ["ko"]);
  assert.strictEqual(picked.message, "Not available in Tamil, Hindi or English");
  // A multi-audio master names no single language: it stays untagged
  const multi = [src("multi")];
  assert.strictEqual(pickDubLanguage(multi, ["hi"]).sources, multi);
});

test("a dub list given as a plain array is picked too", () => {
  const out = applyDubLanguage({ dub: [src("en"), src("hi")] }, ["hi"]);
  assert.deepStrictEqual(out.dub.map((s) => s.language), ["hi"]);
  assert.strictEqual(out.dubLanguage, "hi");
});
