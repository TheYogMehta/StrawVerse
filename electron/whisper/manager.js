const { spawn, execFile } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const readline = require("readline");
const environment = require("./environment");
const { writeSubtitles } = require("./subtitles");

/** @typedef {import("./types").SidecarStatus} SidecarStatus */
/** @typedef {import("./types").DownloadItem} DownloadItem */

// Setup resolves packages as of this date, so new releases cannot break it.
const PACKAGES_AS_OF = "2026-12-20T00:00:00Z";
const MODELS = ["large-v3-turbo", "large-v3", "distil-large-v3"];
const PROVIDERS = ["SourceSubtitles", "LocalInference"];
const HEALTH_TIMEOUT_MS = 1500;
const START_TIMEOUT_MS = 90000;
const STOP_TIMEOUT_MS = 5000;
const STREAM_IDLE_TIMEOUT_MS = 120000;
const MONITOR_INTERVAL_MS = 3000;
const MAX_LOG_LINES = 500;
const MAX_FINISHED_ITEMS = 30;
// Below this, float16 large models run out of memory.
const FULL_PRECISION_VRAM_MB = 6000;
// Unified memory on Apple Silicon is shared with macOS; quantize on <= 12 GB Macs.
const MLX_FULL_PRECISION_MEM_MB = 12288;
const FINISHED_PHASES = new Set(["done", "fallback_used", "failed"]);

function readConfig(settings) {
  const model = MODELS.includes(settings?.subGenModel)
    ? settings.subGenModel
    : MODELS[0];
  return {
    model,
    autoTranslateToEn:
      model !== "distil-large-v3" && settings?.subGenAutoTranslate === true,
  };
}

function readPriority(settings) {
  const saved = settings?.subtitleProviderPriority;
  if (!Array.isArray(saved)) return ["SourceSubtitles"];
  return [...new Set(saved)].filter((name) => PROVIDERS.includes(name));
}

function errorMessage(err) {
  return err?.cause?.message || err?.message || String(err);
}

async function* readServerEvents(response, onActivity) {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of response.body) {
    onActivity();
    buffer += decoder.decode(chunk, { stream: true });
    const blocks = buffer.split("\n\n");
    buffer = blocks.pop();
    for (const block of blocks) {
      const name = block.match(/^event: (.+)$/m)?.[1];
      const data = block.match(/^data: (.+)$/m)?.[1];
      if (name && data) yield { name, data: JSON.parse(data) };
    }
  }
}

class WhisperSidecarManager {
  constructor({ userDataDir, getSettings, updateSettings, send, logger }) {
    this.rootDir = path.join(userDataDir, "whisper-sidecar");
    this.venvDir = path.join(this.rootDir, ".venv");
    this.markerPath = path.join(this.rootDir, ".installed-v1");
    this.getSettings = getSettings;
    this.updateSettings = updateSettings;
    this.send = send;
    this.logger = logger;

    this.marker = this.readMarker();
    this.state = this.marker ? "stopped" : "not_installed";
    this.error = null;
    this.environment = null;
    this.resources = null;
    this.logs = [];
    this.logId = 0;

    /** @type {Map<string, DownloadItem>} */
    this.items = new Map();
    this.pending = [];
    this.active = null;
    this.warningCounter = 0;
    this.warningRequest = null;

    this.readyPromise = null;
    this.startPromise = null;
    this.setupAbort = null;
    this.server = null;
    this.monitor = null;
    this.disposed = false;
  }

  readMarker() {
    try {
      return JSON.parse(fs.readFileSync(this.markerPath, "utf8"));
    } catch (_) {
      return null;
    }
  }

  // Status and logs

  async getStatus() {
    this.environment ||= await environment.detectEnvironment(this.rootDir);
    return this.snapshot();
  }

  /** @returns {Promise<SidecarStatus>} */
  async snapshot() {
    return {
      state: this.state,
      installed: Boolean(this.marker),
      error: this.error,
      device: this.device(),
      environment: this.environment,
      config: readConfig(await this.getSettings()),
      resources: this.resources,
      activeJobId: this.active?.jobId || null,
      queueDepth: this.pending.length,
      warningRequest: this.warningRequest,
      items: [...this.items.values()],
    };
  }

  async pushStatus() {
    if (this.disposed) return;
    this.send("subgen:onStatus", await this.snapshot());
  }

  setState(state, error = null) {
    this.state = state;
    this.error = error;
    this.pushStatus();
  }

  log(source, line) {
    if (!line.trim()) return;
    const entry = { id: ++this.logId, source, line };
    this.logs.push(entry);
    if (this.logs.length > MAX_LOG_LINES) this.logs.shift();
    if (!this.disposed) this.send("subgen:onLog", entry);
  }

  logOutput(source, child) {
    for (const input of [child.stdout, child.stderr]) {
      readline
        .createInterface({ input })
        .on("line", (line) => this.log(source, line));
    }
  }

  device() {
    const gpu = this.environment?.gpu;
    if (!gpu || (this.marker && !this.marker.gpu)) return "cpu";
    const backend =
      this.marker?.backend ||
      gpu.backend ||
      (process.platform === "darwin" ? "mlx" : "cuda");
    return backend === "mlx" ? "mlx" : "cuda";
  }

  computeType() {
    const device = this.device();
    if (device === "cpu") return "int8";
    const vram = this.environment?.gpu?.vramTotalMb;
    if (device === "mlx") {
      return vram && vram <= MLX_FULL_PRECISION_MEM_MB ? "4bit" : "fp16";
    }
    return vram && vram < FULL_PRECISION_VRAM_MB ? "int8" : "auto";
  }

  // Setup

  install({ repair = false } = {}) {
    if (this.readyPromise) return this.readyPromise;
    if (this.marker && !repair) return Promise.resolve();
    this.readyPromise = this.runInstall().finally(() => {
      this.readyPromise = null;
      this.setupAbort = null;
    });
    return this.readyPromise;
  }

  async runInstall() {
    this.setupAbort = new AbortController();
    const { signal } = this.setupAbort;
    try {
      await this.stop();
      this.setState("installing");
      this.environment = await environment.detectEnvironment(this.rootDir);
      if (!this.environment.supported) {
        throw new Error(
          "Local subtitles need 64-bit Windows, Linux, or Apple Silicon macOS",
        );
      }
      await fs.promises.mkdir(this.rootDir, { recursive: true });
      await fs.promises.rm(this.markerPath, { force: true });
      this.marker = null;
      await fs.promises.rm(this.venvDir, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 300,
      });

      let uv = (await environment.findUv(this.rootDir))?.command;
      if (!uv) {
        this.log("setup", "Downloading uv...");
        uv = await environment.downloadUv(this.rootDir, signal);
      }

      const python = environment.venvPython(this.venvDir);
      const useGpu = Boolean(this.environment.gpu);
      const backend = useGpu
        ? this.environment.gpu.backend ||
          (process.platform === "darwin" ? "mlx" : "cuda")
        : "cpu";
      const useMlx = backend === "mlx";
      const useCuda = backend === "cuda";
      this.log("setup", "Creating the Python 3.12 environment...");
      await this.runUv(uv, ["venv", "--python", "3.12", this.venvDir], signal);
      this.log("setup", "Installing packages...");
      await this.runUv(
        uv,
        [
          "pip",
          "install",
          "--exclude-newer",
          PACKAGES_AS_OF,
          "--python",
          python,
          "faster-whisper>=1.1.1,<2",
          // faster-whisper 1.2 passes an argument that newer PyAV removed.
          "av>=11,<16",
          "fastapi>=0.115,<1",
          "uvicorn>=0.30,<1",
          // CTranslate2 imports pkg_resources, which setuptools 81 removed.
          "setuptools<81",
          ...(useMlx ? ["mlx-whisper>=0.4.0,<1"] : []),
          ...(useCuda ? ["nvidia-cublas-cu12", "nvidia-cudnn-cu12>=9,<10"] : []),
        ],
        signal,
      );
      this.log("setup", "Checking the installation...");
      await this.runSetupCommand(
        python,
        [
          "-c",
          useMlx
            ? "import faster_whisper, mlx_whisper, fastapi, uvicorn"
            : "import faster_whisper, fastapi, uvicorn",
        ],
        signal,
      );

      this.marker = {
        gpu: useGpu,
        backend,
        installedAt: new Date().toISOString(),
      };
      await fs.promises.writeFile(this.markerPath, JSON.stringify(this.marker));
      await fs.promises
        .rm(path.join(this.rootDir, "cache"), { recursive: true, force: true })
        .catch(() => {});
      this.environment = await environment.detectEnvironment(this.rootDir);
      this.log("setup", "Setup finished.");
      this.setState("stopped");
    } catch (err) {
      const message = errorMessage(err);
      this.log("setup", `Setup failed: ${message}`);
      this.logger.error(`[SubGenerator] Setup failed: ${message}`);
      this.setState("not_installed", message);
      throw new Error(message);
    }
  }

  runUv(uv, args, signal) {
    return this.runSetupCommand(uv, args, signal, {
      UV_CACHE_DIR: path.join(this.rootDir, "cache"),
      UV_PYTHON_INSTALL_DIR: path.join(this.rootDir, "python"),
      UV_NO_CONFIG: "1",
    });
  }

  runSetupCommand(command, args, signal, env = {}) {
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, {
        cwd: this.rootDir,
        env: { ...process.env, ...env },
        signal,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
      this.logOutput("setup", child);
      child.once("error", reject);
      child.once("close", (code) => {
        if (code === 0) resolve();
        else {
          reject(
            new Error(`${path.basename(command)} exited with code ${code}`),
          );
        }
      });
    });
  }

  // Server lifecycle

  start() {
    if (this.startPromise) return this.startPromise;
    if (this.state === "ready") return Promise.resolve();
    if (!this.marker || this.readyPromise) {
      return Promise.reject(new Error("Finish the setup first"));
    }
    this.startPromise = this.runStart().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  async runStart() {
    this.setState("starting");
    let server = null;
    try {
      this.environment ||= await environment.detectEnvironment(this.rootDir);
      // Python cannot read files inside app.asar, so it runs a copy.
      const script = path.join(this.rootDir, "server.py");
      await fs.promises.writeFile(
        script,
        await fs.promises.readFile(
          path.join(__dirname, "..", "sidecar", "server.py"),
        ),
      );
      const port = await environment.findFreePort();
      if (this.state !== "starting" || this.disposed) return;

      const token = crypto.randomBytes(24).toString("hex");
      const child = spawn(
        environment.venvPython(this.venvDir),
        [script, "--port", String(port), "--parent-pid", String(process.pid)],
        {
          cwd: this.rootDir,
          env: environment.buildServerEnv({
            rootDir: this.rootDir,
            venvDir: this.venvDir,
            useGpu: this.device() === "cuda",
            token,
          }),
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        },
      );
      server = { child, port, token, exited: false, stopping: false };
      server.exit = new Promise((resolve) => {
        const finish = (reason) => {
          if (server.exited) return;
          server.exited = true;
          resolve();
          this.onServerExit(server, reason);
        };
        child.once("error", (err) => finish(err.message));
        child.once("exit", (code, signal) =>
          finish(`Server exited (${signal || `code ${code}`})`),
        );
      });
      this.logOutput("server", child);
      this.server = server;

      const deadline = Date.now() + START_TIMEOUT_MS;
      while (!server.exited && !server.stopping) {
        if (await this.isHealthy(server)) break;
        if (Date.now() > deadline)
          throw new Error("The server did not respond");
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      if (server.stopping) return;
      if (server.exited) throw new Error(this.error || "The server stopped");

      this.log("server", `Listening on 127.0.0.1:${port}`);
      this.setState("ready");
      this.startMonitor();
      this.pump();
    } catch (err) {
      const message = errorMessage(err);
      if (server) await this.killServer(server);
      this.setState("error", message);
      throw new Error(message);
    }
  }

  onServerExit(server, reason) {
    if (this.server !== server) return;
    this.server = null;
    this.stopMonitor();
    this.active?.abort.abort();
    if (!server.stopping) {
      this.logger.error(`[SubGenerator] ${reason}`);
      this.log("server", reason);
      this.setState("error", reason);
    }
  }

  async stop() {
    const server = this.server;
    if (server) await this.killServer(server);
    if (this.marker && !["stopped", "installing"].includes(this.state)) {
      this.setState("stopped");
    }
  }

  async killServer(server) {
    server.stopping = true;
    this.active?.abort.abort();
    if (server.exited) return;
    server.child.kill("SIGTERM");
    const timer = setTimeout(() => {
      if (process.platform === "win32") {
        execFile("taskkill", ["/pid", String(server.child.pid), "/T", "/F"], {
          windowsHide: true,
        }).on("error", () => {});
      } else {
        server.child.kill("SIGKILL");
      }
    }, STOP_TIMEOUT_MS);
    await server.exit;
    clearTimeout(timer);
  }

  dispose() {
    this.disposed = true;
    this.stopMonitor();
    this.setupAbort?.abort();
    this.active?.abort.abort();
    this.pending = [];
    if (this.server) {
      this.server.stopping = true;
      this.server.child.kill("SIGTERM");
    }
  }

  request(server, route, { method = "GET", body, signal } = {}) {
    return fetch(`http://127.0.0.1:${server.port}${route}`, {
      method,
      signal,
      headers: {
        "x-sidecar-token": server.token,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body && JSON.stringify(body),
    });
  }

  async isHealthy(server) {
    try {
      const res = await this.request(server, "/health", {
        signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
      });
      return res.ok;
    } catch (_) {
      return false;
    }
  }

  // Resource monitor

  startMonitor() {
    this.stopMonitor();
    let lastCpu = null;
    let running = false;
    const tick = async () => {
      if (running) return;
      running = true;
      try {
        const settings = await this.getSettings();
        if (!settings?.enableSubGenerator) {
          await this.stop();
          return;
        }
        const cpu = os.cpus().reduce(
          (sum, { times }) => ({
            idle: sum.idle + times.idle,
            total: sum.total + Object.values(times).reduce((a, b) => a + b, 0),
          }),
          { idle: 0, total: 0 },
        );
        const elapsed = lastCpu ? cpu.total - lastCpu.total : 0;
        const cpuPct = elapsed
          ? Math.round((1 - (cpu.idle - lastCpu.idle) / elapsed) * 100)
          : null;
        lastCpu = cpu;
        const gpu = this.environment?.gpu
          ? process.platform === "darwin"
            ? {
                ...this.environment.gpu,
                vramUsedMb: null,
                utilizationPct: null,
              }
            : await environment.queryGpu()
          : null;
        if (!this.monitor) return;
        this.resources = { cpuPct, gpu };
        await this.pushStatus();
      } catch (err) {
        this.logger.warn(`[SubGenerator] Monitor failed: ${err.message}`);
      } finally {
        running = false;
      }
    };
    this.monitor = setInterval(tick, MONITOR_INTERVAL_MS);
    tick();
  }

  stopMonitor() {
    clearInterval(this.monitor);
    this.monitor = null;
    this.resources = null;
  }

  // Configuration

  async setConfig({ model, autoTranslateToEn } = {}) {
    const next = readConfig({
      subGenModel: model ?? (await this.getSettings())?.subGenModel,
      subGenAutoTranslate:
        autoTranslateToEn ?? (await this.getSettings())?.subGenAutoTranslate,
    });
    await this.updateSettings({
      subGenModel: next.model,
      subGenAutoTranslate: next.autoTranslateToEn,
    });
    for (const { item } of this.pending) {
      this.updateItem(item, this.jobOptions(next));
    }
    await this.pushStatus();
  }

  async acknowledgeWarning() {
    await this.updateSettings({ hasSeenLocalSubWarning: true });
    this.warningRequest = null;
    await this.pushStatus();
    this.pump();
  }

  // Download hooks, called by the backend queue

  async mediaStarted(task) {
    const settings = await this.getSettings();
    if (
      !settings?.enableSubGenerator ||
      !this.marker ||
      !readPriority(settings).includes("LocalInference")
    ) {
      return;
    }
    const existing = this.items.get(String(task.epid));
    if (existing && !FINISHED_PHASES.has(existing.subGen.phase)) return;
    this.addItem(task, settings, "waiting_media");
  }

  mediaProgress(epid, pct) {
    const item = this.items.get(String(epid));
    if (item?.downloadState === "downloading") item.downloadPct = pct;
  }

  mediaRemoved(epid = null) {
    for (const item of [...this.items.values()]) {
      if (item.subGen.phase !== "waiting_media") continue;
      if (epid === null || item.epid === String(epid)) this.removeItem(item);
    }
  }

  async mediaReady(task, media) {
    const settings = await this.getSettings();
    const existing = this.items.get(String(task.epid));
    if (!settings?.enableSubGenerator) {
      if (existing) this.removeItem(existing);
      return;
    }

    let localFailure = null;
    for (const provider of readPriority(settings)) {
      if (provider === "SourceSubtitles" && media.hasSourceSubtitles) {
        if (localFailure) {
          this.markFallback(
            task,
            settings,
            `${localFailure} Using the source subtitles.`,
          );
        } else if (existing) this.removeItem(existing);
        return;
      }
      if (provider === "LocalInference") {
        const item =
          existing || this.addItem(task, settings, "queued_provider");
        this.updateItem(
          item,
          { phase: "queued_provider" },
          { downloadState: "completed", downloadPct: 100 },
        );
        localFailure = await this.localFailureReason();
        if (!localFailure) {
          this.enqueue(item, media, settings);
          return;
        }
      }
    }
    if (localFailure) {
      this.markFallback(
        task,
        settings,
        `${localFailure} No source subtitles were found.`,
      );
    } else if (existing) this.removeItem(existing);
  }

  async localFailureReason() {
    if (!this.marker) return "Local subtitle models are not installed.";
    if (!this.server || this.state !== "ready") {
      return "The local subtitle server is not running.";
    }
    return (await this.isHealthy(this.server))
      ? null
      : "The local subtitle server did not respond.";
  }

  markFallback(task, settings, message) {
    const item =
      this.items.get(String(task.epid)) ||
      this.addItem(task, settings, "fallback_used");
    this.updateItem(
      item,
      { phase: "fallback_used", message },
      { downloadState: "completed", downloadPct: 100 },
    );
  }

  // Items

  jobOptions({ model, autoTranslateToEn }) {
    return { model, task: autoTranslateToEn ? "translate" : "transcribe" };
  }

  addItem(task, settings, phase) {
    /** @type {DownloadItem} */
    const item = {
      epid: String(task.epid),
      title: task.Title || "",
      epNum: task.EpNum ?? "",
      season: task.season ?? task.config?.season ?? null,
      type: task.Type,
      downloadState: "downloading",
      downloadPct: 0,
      subGen: {
        phase,
        pct: 0,
        jobId: null,
        stage: null,
        message: null,
        ...this.jobOptions(readConfig(settings)),
      },
    };
    this.items.delete(item.epid);
    this.items.set(item.epid, item);
    const finished = [...this.items.values()].filter(({ subGen }) =>
      FINISHED_PHASES.has(subGen.phase),
    );
    for (const old of finished.slice(0, -MAX_FINISHED_ITEMS)) {
      this.removeItem(old);
    }
    this.send("downloads:onUpdate", item);
    return item;
  }

  updateItem(item, subGen, download = {}) {
    Object.assign(item, download);
    Object.assign(item.subGen, subGen);
    if (!this.disposed) this.send("downloads:onUpdate", item);
  }

  removeItem(item) {
    if (this.items.get(item.epid) === item) this.items.delete(item.epid);
    this.updateItem(item, { phase: "idle", pct: 0, stage: null, jobId: null });
  }

  // Job queue

  enqueue(item, media, settings) {
    const jobId = crypto.randomUUID();
    this.updateItem(item, { jobId, pct: 0, message: null });
    this.pending.push({ jobId, item, media });
    if (settings.hasSeenLocalSubWarning !== true) {
      this.warningRequest = ++this.warningCounter;
    }
    this.pushStatus();
    this.pump();
  }

  async pump() {
    if (this.active || this.disposed || this.warningRequest !== null) return;
    if (this.state !== "ready" || !this.server || this.server.stopping) return;
    const job = this.pending.shift();
    if (!job) return;
    // Claimed before the first await so concurrent calls cannot start two jobs.
    const active = { jobId: job.jobId, abort: new AbortController() };
    this.active = active;
    try {
      await this.runJob(job, active, await this.getSettings());
    } catch (err) {
      if (active.cancelled) this.removeItem(job.item);
      else {
        const message = errorMessage(err);
        this.logger.error(`[SubGenerator] ${job.item.title}: ${message}`);
        this.updateItem(job.item, { phase: "failed", stage: null, message });
      }
    } finally {
      this.active = null;
      this.pushStatus();
      this.pump();
    }
  }

  async runJob({ item, media }, active, settings) {
    const server = this.server;
    if (!server) throw new Error("The server stopped before this finished");
    const options = this.jobOptions(readConfig(settings));
    const { signal } = active.abort;
    this.updateItem(item, {
      ...options,
      phase: "transcribing",
      stage: "loading_model",
      pct: 0,
    });
    this.pushStatus();

    let idleTimer = null;
    let timedOut = false;
    const touch = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        timedOut = true;
        active.abort.abort();
      }, STREAM_IDLE_TIMEOUT_MS);
    };

    let remoteId = null;
    let finished = false;
    try {
      touch();
      const created = await this.request(server, "/jobs", {
        method: "POST",
        signal,
        body: {
          audio_path: media.path,
          device: this.device(),
          compute_type: this.computeType(),
          ...options,
        },
      });
      const body = await created.json();
      if (!created.ok) {
        throw new Error(
          typeof body.detail === "string" ? body.detail : "Job was rejected",
        );
      }
      remoteId = body.job_id;

      const events = await this.request(server, `/jobs/${remoteId}/events`, {
        signal,
      });
      if (!events.ok) throw new Error(`Event stream: HTTP ${events.status}`);
      for await (const { name, data } of readServerEvents(events, touch)) {
        if (name === "progress") {
          this.updateItem(item, { pct: data.pct, stage: data.stage });
        } else if (name === "error") {
          finished = true;
          throw new Error(data.message);
        } else if (name === "done") {
          finished = true;
          if (!data.segments.length) throw new Error("No speech was found");
          await writeSubtitles({
            media,
            segments: data.segments,
            language: data.language,
            format: settings.subtitleFormat === "srt" ? "srt" : "vtt",
          });
          this.updateItem(item, { phase: "done", pct: 100, stage: null });
          return;
        }
      }
      throw new Error("The server closed the connection");
    } catch (err) {
      if (timedOut) throw new Error("The server stopped responding");
      if (signal.aborted && !active.cancelled) {
        throw new Error("The server stopped before this finished");
      }
      throw err;
    } finally {
      clearTimeout(idleTimer);
      if (remoteId && !finished && !server.exited) {
        this.request(server, `/jobs/${remoteId}/cancel`, {
          method: "POST",
          signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
        }).catch(() => {});
      }
    }
  }

  cancelJob(jobId) {
    const index = this.pending.findIndex((job) => job.jobId === jobId);
    if (index !== -1) {
      const [job] = this.pending.splice(index, 1);
      this.removeItem(job.item);
      if (!this.pending.length) this.warningRequest = null;
      this.pushStatus();
      return true;
    }
    if (this.active?.jobId === jobId) {
      this.active.cancelled = true;
      this.active.abort.abort();
      return true;
    }
    return false;
  }
}

module.exports = { WhisperSidecarManager, readConfig, readPriority };
