const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// remux.js takes getFfmpegPath when it loads, so the stub has to be in place first.
const binary = require("./binary");
let ffmpegResolved = 0;
binary.getFfmpegPath = async () => {
  ffmpegResolved++;
  throw new Error("ffmpeg must not be resolved on iOS");
};
const { remuxMedia } = require("./remux");
const { downloadContainerFor } = require("../downloader");

const platform = Object.getOwnPropertyDescriptor(process, "platform");

function onIos(t, remux) {
  Object.defineProperty(process, "platform", { ...platform, value: "ios" });
  const calls = [];
  global.__strawverseJsRemux = {
    remux: async (opts) => {
      calls.push(opts);
      return remux(opts, calls.length);
    },
    probeDuration: async () => null,
  };
  t.after(() => {
    Object.defineProperty(process, "platform", platform);
    delete global.__strawverseJsRemux;
  });
  return calls;
}

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sv-remux-ios-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ts = path.join(dir, "1Ep.ts");
  fs.writeFileSync(ts, Buffer.alloc(1024));
  return { dir, ts, out: path.join(dir, "1Ep.mp4") };
}

const leftovers = (out) =>
  [out, `${out}.remux.mp4`, `${out}.remux.mp4.part`].filter((f) => fs.existsSync(f)).map((f) => path.basename(f));

test("remuxMedia on ios uses the JS remuxer", async (t) => {
  const { dir, ts, out } = tmpDir(t);
  // Left behind by an app kill in the middle of an earlier remux
  fs.writeFileSync(`${out}.remux.mp4`, "stale");
  fs.writeFileSync(`${out}.remux.mp4.part`, "stale");
  const sub = { path: path.join(dir, "1Ep.en.vtt"), lang: "en" };
  const calls = onIos(t, async (opts) => {
    assert.deepEqual(leftovers(out), [], "stale remux files are removed before the remux");
    opts.onProgress({ percent: null, outTimeSec: 0, speed: null, bitrate: null, end: false });
    opts.onProgress({ percent: 100, outTimeSec: 1, speed: null, bitrate: null, end: true });
    fs.writeFileSync(opts.outputPath, "mp4 data");
    return { durationSec: 1, videoPackets: 1, audioPackets: 1 };
  });
  const progress = [];
  const signal = new AbortController().signal;

  const res = await remuxMedia({
    videoInput: ts,
    subtitles: [sub],
    outputPath: out,
    container: "mp4",
    concurrencyLimit: 1,
    signal,
    onProgress: (p) => progress.push(p.percent),
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].videoInput, ts);
  assert.equal(calls[0].audioInput, null);
  assert.deepEqual(calls[0].subtitles, [sub]);
  assert.equal(calls[0].outputPath, `${out}.remux.mp4`);
  assert.equal(calls[0].signal, signal);
  assert.deepEqual(progress, [null, 100]);
  assert.equal(res.outputPath, out);
  assert.equal(res.sizeBytes, 8);
  assert.equal(fs.readFileSync(out, "utf8"), "mp4 data");
  assert.deepEqual(leftovers(out), ["1Ep.mp4"]);
  assert.equal(ffmpegResolved, 0);
});

test("remuxMedia on ios rethrows failures", async (t) => {
  const { ts, out } = tmpDir(t);
  const calls = onIos(t, async (opts) => {
    fs.writeFileSync(`${opts.outputPath}.part`, "half");
    throw new Error("Unsupported codec");
  });

  await assert.rejects(
    remuxMedia({ videoInput: ts, outputPath: out, container: "mp4", concurrencyLimit: 1 }),
    /Unsupported codec/,
  );
  assert.equal(calls.length, 1, "no ffmpeg-only fallbacks (audio transcode) are tried");
  assert.deepEqual(leftovers(out), []);
  assert.equal(ffmpegResolved, 0);
});

test("remuxMedia on ios retries without subtitles when they fail", async (t) => {
  const { dir, ts, out } = tmpDir(t);
  const calls = onIos(t, async (opts, n) => {
    if (n === 1) throw new Error("Unsupported subtitle format (.xyz)");
    fs.writeFileSync(opts.outputPath, "mp4 data");
    return { durationSec: 1, videoPackets: 1, audioPackets: 0 };
  });

  const res = await remuxMedia({
    videoInput: ts,
    subtitles: [{ path: path.join(dir, "1Ep.en.xyz"), lang: "en" }],
    outputPath: out,
    container: "mp4",
    concurrencyLimit: 1,
  });

  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].subtitles, []);
  assert.equal(res.strategy, "video/audio only (no subtitles)");
  assert.deepEqual(leftovers(out), ["1Ep.mp4"]);
});

test("remuxMedia on ios passes abort through", async (t) => {
  const { ts, out } = tmpDir(t);
  const controller = new AbortController();
  const calls = onIos(t, async (opts) => {
    // A worker that died mid-write would leave its .part behind; remuxMedia removes it.
    fs.writeFileSync(`${opts.outputPath}.part`, "half");
    setImmediate(() => controller.abort());
    await new Promise((resolve) => opts.signal.addEventListener("abort", resolve));
    throw Object.assign(new Error("Remux aborted"), { code: "ABORTED" });
  });

  await assert.rejects(
    remuxMedia({ videoInput: ts, outputPath: out, container: "mp4", concurrencyLimit: 1, signal: controller.signal }),
    (err) => err.code === "ABORTED",
  );
  assert.equal(calls.length, 1);
  assert.deepEqual(leftovers(out), []);

  await assert.rejects(
    remuxMedia({ videoInput: ts, outputPath: out, container: "mp4", concurrencyLimit: 1, signal: controller.signal }),
    (err) => err.code === "ABORTED",
  );
  assert.equal(calls.length, 1, "an aborted signal never starts the remuxer");
});

test("ios container is always mp4", (t) => {
  assert.equal(downloadContainerFor({ downloadContainer: "mkv" }), "mkv");
  assert.equal(downloadContainerFor(null), "mp4");
  Object.defineProperty(process, "platform", { ...platform, value: "ios" });
  t.after(() => Object.defineProperty(process, "platform", platform));
  assert.equal(downloadContainerFor({ downloadContainer: "mkv" }), "mp4");
  assert.equal(downloadContainerFor({ downloadContainer: "mp4" }), "mp4");
});

test("ios remuxes one at a time, whatever the setting", async (t) => {
  const { getRemuxConcurrencyLimit } = require("./remux");
  assert.equal(getRemuxConcurrencyLimit({ remuxConcurrency: 2 }, false), 2, "desktop keeps the setting");
  const a = tmpDir(t);
  const b = tmpDir(t);
  let running = 0;
  let most = 0;
  onIos(t, async (opts) => {
    most = Math.max(most, ++running);
    await new Promise((resolve) => setTimeout(resolve, 50));
    fs.writeFileSync(opts.outputPath, "mp4 data");
    running--;
    return { durationSec: 1, videoPackets: 1, audioPackets: 1 };
  });
  assert.equal(getRemuxConcurrencyLimit({ remuxConcurrency: 2 }, false), 1);
  // Two workers at ~120 MB each risk iOS killing the app for memory
  const settingsLoader = async () => ({ remuxConcurrency: 2 });
  await Promise.all(
    [a, b].map(({ ts, out }) => remuxMedia({ videoInput: ts, outputPath: out, container: "mp4", settingsLoader })),
  );
  assert.equal(most, 1);
});

test("the status the GUI reads reports mp4 on ios, whatever the setting", async (t) => {
  const settingsLoader = async () => ({ downloadContainer: "mkv" });
  onIos(t, async () => ({}));
  const status = await binary.getFfmpegDiagnostics({ settingsLoader });
  assert.equal(status.settings.downloadContainer, "mp4");
});
