// CI: remuxes each js-remux fixture with jsRemux into <outDir>, one line per output on stdout:
// "<file> <expected seconds> <video+audio|video>", the input for check-mp4.swift. Run with node --jitless.
const fs = require("node:fs");
const path = require("node:path");
const { jsRemux } = require("../../www/nodejs-ios/js-remux");

const fixtures = path.join(__dirname, "..", "..", "test-fixtures", "js-remux");
const f = (name) => path.join(fixtures, name);
const outDir = process.argv[2];

// Expected durations come from the fixture README: 10 s segments, the short ones cut at 15 s of the 10-20 s segment.
const cases = [
  { name: "segment", video: f("bbb-a.ts"), seconds: 10, tracks: "video+audio" },
  { name: "splice", video: [f("bbb-a.ts"), f("bbb-b.ts")], seconds: 20, tracks: "video+audio" },
  { name: "separate-audio", video: f("bbb-video-only.ts"), audio: f("bbb-audio-only.ts"), seconds: 5, tracks: "video+audio" },
  { name: "video-only", video: f("bbb-video-only.ts"), seconds: 5, tracks: "video" },
  { name: "fmp4-as-ts", video: f("bbb-fmp4.ts"), seconds: 5, tracks: "video+audio" },
  { name: "subtitles", video: f("bbb-a.ts"), subs: ["sample.srt"], seconds: 10, tracks: "video+audio" },
];

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  for (const c of cases) {
    let videoInput = c.video;
    if (Array.isArray(c.video)) {
      videoInput = path.join(outDir, `${c.name}.ts`);
      fs.writeFileSync(videoInput, Buffer.concat(c.video.map((p) => fs.readFileSync(p))));
    }
    const outputPath = path.join(outDir, `${c.name}.mp4`);
    await jsRemux({
      videoInput,
      audioInput: c.audio || null,
      subtitles: (c.subs || []).map((s) => ({ path: f(s), lang: "en" })),
      outputPath,
    });
    console.log(`${outputPath} ${c.seconds} ${c.tracks}`);
  }
})().catch((err) => {
  console.error(`remux failed: ${err.message}`);
  process.exit(1);
});
