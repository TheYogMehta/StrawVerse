const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createJsRemuxHook, selfTest } = require(path.join(__dirname, "js-remux-worker.js"));

const workerPath = path.join(__dirname, "js-remux-worker.js");
const fx = (name) => path.join(__dirname, "..", "..", "test-fixtures", "js-remux", name);

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "js-remux-worker-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// 30 chunks of 10 s with a splice between each: long enough that an inline remux holds the loop.
function longInput(dir) {
  const file = path.join(dir, "long.ts");
  const a = fs.readFileSync(fx("bbb-a.ts"));
  const b = fs.readFileSync(fx("bbb-b.ts"));
  fs.writeFileSync(file, Buffer.concat(Array.from({ length: 15 }, () => [a, b]).flat()));
  return file;
}

test("the worker keeps the event loop free", async (t) => {
  const dir = tmpDir(t);
  const input = longInput(dir);
  const lines = [];
  const hook = createJsRemuxHook(workerPath, (line) => lines.push(line));

  const res = await selfTest(hook, input, (line) => lines.push(line));

  assert.equal(res.ok, true, lines.join("\n"));
  assert.equal(res.mode, "worker");
  assert.ok(res.maxLagMs < 200, `max event-loop lag ${res.maxLagMs} ms`);
  assert.ok(res.durationSec > 290, `duration ${res.durationSec}`);
  assert.ok(fs.statSync(`${input}.selftest.mp4`).size > 1024 * 1024);
  assert.equal(lines.filter((l) => l === "[ios] js-remux worker ready").length, 1);
  assert.match(lines.at(-1), /^\[ios\] js-remux self-test ok \(worker\): \d+ video \+ \d+ audio packets, [\d.]+ s, \d+ ms, max event-loop lag \d+ ms$/);
  assert.ok(!lines.join("\n").includes(dir), "no paths in the log");
});

test("the worker reports progress and passes abort through", async (t) => {
  const dir = tmpDir(t);
  const input = longInput(dir);
  const outputPath = path.join(dir, "out.mp4");
  const hook = createJsRemuxHook(workerPath, () => {});
  const controller = new AbortController();
  const progress = [];

  await assert.rejects(
    hook.remux({
      videoInput: input,
      outputPath,
      signal: controller.signal,
      onProgress: (p) => {
        progress.push(p.percent);
        if (p.percent >= 5) controller.abort();
      },
    }),
    (err) => err.code === "ABORTED",
  );
  assert.ok(progress.includes(5), `progress ${progress}`);
  assert.deepEqual(fs.readdirSync(dir), ["long.ts"], "no output and no .part left behind");
});

test("worker failures reject with the remuxer's message", async (t) => {
  const dir = tmpDir(t);
  const input = path.join(dir, "not-media.ts");
  fs.writeFileSync(input, "not media");
  const hook = createJsRemuxHook(workerPath, () => {});

  await assert.rejects(hook.remux({ videoInput: input, outputPath: path.join(dir, "out.mp4") }), (err) => {
    assert.ok(!err.message.includes(dir), err.message);
    return true;
  });
  assert.deepEqual(fs.readdirSync(dir), ["not-media.ts"]);
});

test("the remux runs inline when the worker can't start", async (t) => {
  const dir = tmpDir(t);
  const outputPath = path.join(dir, "out.mp4");
  const lines = [];
  const hook = createJsRemuxHook(path.join(dir, "missing-worker.js"), (line) => lines.push(line));

  const res = await hook.remux({ videoInput: fx("bbb-a.ts"), outputPath });

  assert.equal(res.mode, "inline");
  assert.ok(res.videoPackets > 0 && res.audioPackets > 0);
  assert.ok(fs.statSync(outputPath).size > 0);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^\[ios\] js-remux runs inline \(worker unavailable: [\w-]+\)$/);
  assert.ok(Math.abs((await hook.probeDuration(fx("bbb-a.ts"))) - 10) < 0.5);
});
