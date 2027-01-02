const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const {
  WhisperSidecarManager,
  readConfig,
  readPriority,
} = require("./manager");
const {
  buildServerEnv,
  isMlxSupportedMacOs,
  parseGpuQuery,
} = require("./environment");
const { formatSubtitles } = require("./subtitles");

const EP = (n) => ({ epid: `ep-${n}`, Title: "Show", EpNum: n, Type: "Anime" });

async function waitFor(check) {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function setup(t, { installed = true, settings = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subgen-"));
  const root = path.join(dir, "whisper-sidecar");
  fs.mkdirSync(root);
  if (installed) {
    fs.writeFileSync(path.join(root, ".installed-v1"), '{"gpu":false}');
  }
  const config = {
    enableSubGenerator: true,
    hasSeenLocalSubWarning: true,
    ...settings,
  };
  const manager = new WhisperSidecarManager({
    userDataDir: dir,
    getSettings: async () => config,
    updateSettings: async (next) => Object.assign(config, next),
    send: () => {},
    logger: { error() {}, warn() {}, info() {} },
  });
  t.after(() => {
    manager.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const media = (n, hasSourceSubtitles = false) => ({
    path: path.join(dir, `${n}Ep.mp4`),
    directory: dir,
    epNum: n,
    fileBase: null,
    hasSourceSubtitles,
  });
  const phase = (n) => manager.items.get(`ep-${n}`)?.subGen.phase;
  return { dir, config, manager, media, phase };
}

async function connectFakeServer(t, manager, { healthy = true, events } = {}) {
  const jobs = [];
  const cancelled = [];
  const server = http.createServer((req, res) => {
    if (req.url === "/health") {
      if (healthy) res.end("{}");
      return;
    }
    if (req.url === "/jobs") {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        jobs.push(JSON.parse(body));
        res.end(JSON.stringify({ job_id: String(jobs.length) }));
      });
      return;
    }
    const [, , id, action] = req.url.split("/");
    if (action === "cancel") {
      cancelled.push(id);
      res.end("{}");
      return;
    }
    events(res, Number(id));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  manager.server = {
    port: server.address().port,
    token: "t",
    exited: false,
    stopping: false,
    child: { kill() {} },
  };
  manager.state = "ready";
  return { jobs, cancelled };
}

const sendEvent = (res, name, data) =>
  res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
const finish = (res, segments = [{ start: 0, end: 1.5, text: "Hi" }]) => {
  sendEvent(res, "done", { pct: 100, language: "ja", segments });
  res.end();
};

test("config forces transcription for the English-only model", () => {
  assert.deepStrictEqual(
    readConfig({ subGenModel: "distil-large-v3", subGenAutoTranslate: true }),
    { model: "distil-large-v3", autoTranslateToEn: false },
  );
  assert.strictEqual(readConfig({ subGenModel: "x" }).model, "large-v3-turbo");
  assert.deepStrictEqual(readPriority({}), ["SourceSubtitles"]);
  assert.deepStrictEqual(
    readPriority({ subtitleProviderPriority: ["LocalInference", "nope"] }),
    ["LocalInference"],
  );
});

test("gpu query and subtitle formats", () => {
  assert.deepStrictEqual(parseGpuQuery("RTX 4070, 12282, 900, [N/A]"), {
    name: "RTX 4070",
    vramTotalMb: 12282,
    vramUsedMb: 900,
    utilizationPct: null,
  });
  const segments = [{ start: 3661.25, end: 3662, text: "a --> b" }];
  assert.strictEqual(
    formatSubtitles(segments, "srt"),
    "1\n01:01:01,250 --> 01:01:02,000\na -> b\n",
  );
  assert.ok(
    formatSubtitles(segments, "vtt").startsWith("WEBVTT\n\n01:01:01.250"),
  );
});

test("SubGenerator disabled leaves downloads alone", async (t) => {
  const { manager, media } = setup(t, {
    settings: { enableSubGenerator: false },
  });
  await manager.mediaStarted(EP(1));
  await manager.mediaReady(EP(1), media(1));
  assert.strictEqual(manager.items.size, 0);
});

test("source subtitles win when they come first", async (t) => {
  const { manager, media } = setup(t, {
    settings: {
      subtitleProviderPriority: ["SourceSubtitles", "LocalInference"],
    },
  });
  await manager.mediaStarted(EP(1));
  assert.strictEqual(manager.items.size, 1);
  await manager.mediaReady(EP(1), media(1, true));
  assert.strictEqual(manager.items.size, 0);
});

test("falls back when not installed, stopped or unresponsive", async (t) => {
  const settings = {
    subtitleProviderPriority: ["LocalInference", "SourceSubtitles"],
  };
  const missing = setup(t, { installed: false, settings });
  await missing.manager.mediaReady(EP(1), missing.media(1, true));
  assert.strictEqual(missing.phase(1), "fallback_used");
  assert.strictEqual(missing.manager.state, "not_installed");

  const { manager, media, phase } = setup(t, { settings });
  await manager.mediaReady(EP(1), media(1, true));
  assert.strictEqual(phase(1), "fallback_used");

  await connectFakeServer(t, manager, { healthy: false });
  const before = Date.now();
  await manager.mediaReady(EP(2), media(2, true));
  assert.strictEqual(phase(2), "fallback_used");
  assert.ok(Date.now() - before < 3000);
});

test("jobs run one at a time and write subtitles", async (t) => {
  const { dir, manager, media, phase } = setup(t, {
    settings: {
      subtitleProviderPriority: ["SourceSubtitles", "LocalInference"],
    },
  });
  const streams = [];
  const { jobs } = await connectFakeServer(t, manager, {
    events: (res) => streams.push(res),
  });
  await manager.mediaReady(EP(1), media(1));
  await manager.mediaReady(EP(2), media(2));
  await waitFor(() => streams.length === 1);
  sendEvent(streams[0], "progress", { pct: 40, stage: "transcribing" });
  await waitFor(() => manager.items.get("ep-1").subGen.pct === 40);
  assert.strictEqual(jobs.length, 1);
  assert.strictEqual(phase(2), "queued_provider");
  finish(streams[0]);
  await waitFor(() => streams.length === 2);
  finish(streams[1]);
  await waitFor(() => phase(2) === "done");
  assert.strictEqual(phase(1), "done");
  assert.match(
    fs.readFileSync(path.join(dir, "subs", "1Ep.whisper.ja.vtt"), "utf8"),
    /00:00:00\.000 --> 00:00:01\.500\nHi/,
  );
});

test("jobs wait for the first-run warning", async (t) => {
  const { config, manager, media, phase } = setup(t, {
    settings: {
      hasSeenLocalSubWarning: false,
      subtitleProviderPriority: ["SourceSubtitles", "LocalInference"],
    },
  });
  const { jobs } = await connectFakeServer(t, manager, {
    events: (res) => finish(res),
  });
  await manager.mediaReady(EP(1), media(1));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.strictEqual(manager.warningRequest, 1);
  assert.strictEqual(jobs.length, 0);
  await manager.acknowledgeWarning();
  await waitFor(() => phase(1) === "done");
  assert.strictEqual(config.hasSeenLocalSubWarning, true);
});

test("cancelling a job stops it remotely and moves on", async (t) => {
  const { manager, media, phase } = setup(t, {
    settings: {
      subtitleProviderPriority: ["SourceSubtitles", "LocalInference"],
    },
  });
  const { cancelled } = await connectFakeServer(t, manager, {
    events: (res, id) => (id === 1 ? res.write(": hi\n\n") : finish(res)),
  });
  await manager.mediaReady(EP(1), media(1));
  await manager.mediaReady(EP(2), media(2));
  await waitFor(() => phase(1) === "transcribing");
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.strictEqual(manager.cancelJob(manager.active.jobId), true);
  await waitFor(() => phase(2) === "done");
  assert.strictEqual(phase(1), undefined);
  assert.deepStrictEqual(cancelled, ["1"]);
});

test("a server crash fails the active job and keeps the rest", async (t) => {
  const { manager, media, phase } = setup(t, {
    settings: {
      subtitleProviderPriority: ["SourceSubtitles", "LocalInference"],
    },
  });
  await connectFakeServer(t, manager, {
    events: (res) => res.write(": hi\n\n"),
  });
  await manager.mediaReady(EP(1), media(1));
  await manager.mediaReady(EP(2), media(2));
  await waitFor(() => phase(1) === "transcribing");
  const { server } = manager;
  server.exited = true;
  manager.onServerExit(server, "Server exited (code 1)");
  await waitFor(() => phase(1) === "failed");
  assert.strictEqual(manager.state, "error");
  assert.strictEqual(phase(2), "queued_provider");
  assert.strictEqual(manager.pending.length, 1);
});

test("removing a download only drops items still waiting for it", async (t) => {
  const { manager, phase } = setup(t, {
    settings: {
      subtitleProviderPriority: ["SourceSubtitles", "LocalInference"],
    },
  });
  await manager.mediaStarted(EP(1));
  await manager.mediaStarted(EP(2));
  manager.updateItem(manager.items.get("ep-2"), { phase: "transcribing" });
  manager.mediaRemoved(null);
  assert.strictEqual(phase(1), undefined);
  assert.strictEqual(phase(2), "transcribing");
});

test("Apple Silicon macOS MLX version check and computeType selection", (t) => {
  assert.strictEqual(isMlxSupportedMacOs("22.4.0"), false);
  assert.strictEqual(isMlxSupportedMacOs("22.5.0"), true);
  assert.strictEqual(isMlxSupportedMacOs("23.0.0"), true);
  assert.strictEqual(isMlxSupportedMacOs("24.3.0"), true);

  const { manager } = setup(t);
  manager.marker = { gpu: true, backend: "mlx" };
  manager.environment = {
    platform: "darwin",
    supported: true,
    gpu: { name: "Apple M1 (Unified Memory)", vramTotalMb: 8192, backend: "mlx" },
  };
  assert.strictEqual(manager.device(), "mlx");
  assert.strictEqual(manager.computeType(), "4bit");

  manager.environment.gpu.vramTotalMb = 12288;
  assert.strictEqual(manager.computeType(), "4bit");

  manager.environment.gpu.vramTotalMb = 16384;
  assert.strictEqual(manager.computeType(), "fp16");

  // Backward compatibility: legacy marker with gpu:false forces cpu even on MLX hardware.
  manager.marker = { gpu: false };
  assert.strictEqual(manager.device(), "cpu");
  assert.strictEqual(manager.computeType(), "int8");

  // Legacy marker with gpu:true on non-MLX backend resolves to cuda.
  manager.marker = { gpu: true };
  manager.environment.gpu = { name: "RTX 4070", vramTotalMb: 12282, backend: "cuda" };
  assert.strictEqual(manager.device(), "cuda");
  assert.strictEqual(manager.computeType(), "auto");
});

test("buildServerEnv skips LD_LIBRARY_PATH injection on darwin", () => {
  const original = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: "darwin" });
  try {
    const env = buildServerEnv({
      rootDir: "/tmp/root",
      venvDir: "/tmp/root/.venv",
      useGpu: true,
      token: "secret-token",
    });
    assert.strictEqual(env.WHISPER_SIDECAR_TOKEN, "secret-token");
    assert.strictEqual(env.LD_LIBRARY_PATH, undefined);
    assert.strictEqual(env.PYTHONHOME, undefined);
    assert.strictEqual(env.PYTHONPATH, undefined);
  } finally {
    if (original) Object.defineProperty(process, "platform", original);
  }
});
