const { execFile } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");

const UV_VERSION = "0.14.0";
const UV_TARGETS = {
  "win32-x64": "uv-x86_64-pc-windows-msvc.zip",
  "linux-x64": "uv-x86_64-unknown-linux-gnu.tar.gz",
  "linux-arm64": "uv-aarch64-unknown-linux-gnu.tar.gz",
  "darwin-arm64": "uv-aarch64-apple-darwin.tar.gz",
};

function tryExec(command, args, timeout = 5000) {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { timeout, windowsHide: true },
      (err, stdout, stderr) => {
        resolve(err ? null : (stdout || stderr || "").trim());
      },
    );
  });
}

function parseGpuQuery(output) {
  const line = output?.split("\n")[0];
  if (!line) return null;
  const [name, totalMb, usedMb, utilization] = line
    .split(",")
    .map((part) => part.trim());
  const toNumber = (value) => {
    const parsed = parseFloat(value);
    return Number.isFinite(parsed) ? parsed : null;
  };
  return {
    name,
    vramTotalMb: toNumber(totalMb),
    vramUsedMb: toNumber(usedMb),
    utilizationPct: toNumber(utilization),
  };
}

function isMlxSupportedMacOs(release = os.release()) {
  const parts = String(release).split(".").map((part) => parseInt(part, 10));
  const major = parts[0] || 0;
  const minor = parts[1] || 0;
  // Darwin 22.5 corresponds to macOS 13.5, the minimum MLX requirement.
  return major > 22 || (major === 22 && minor >= 5);
}

async function queryAppleGpu() {
  if (!isMlxSupportedMacOs()) return null;
  const chip =
    (await tryExec("sysctl", ["-n", "machdep.cpu.brand_string"])) ||
    os.cpus()[0]?.model ||
    "Apple Silicon";
  const totalMb = Math.round(os.totalmem() / (1024 * 1024));
  return {
    name: `${chip} (Unified Memory)`,
    vramTotalMb: Number.isFinite(totalMb) ? totalMb : null,
    vramUsedMb: null,
    utilizationPct: null,
    backend: "mlx",
  };
}

async function queryGpu() {
  if (process.platform === "darwin") {
    return process.arch === "arm64" ? queryAppleGpu() : null;
  }
  const gpu = parseGpuQuery(
    await tryExec("nvidia-smi", [
      "--query-gpu=name,memory.total,memory.used,utilization.gpu",
      "--format=csv,noheader,nounits",
    ]),
  );
  return gpu ? { ...gpu, backend: "cuda" } : null;
}

async function detectPython() {
  const candidates =
    process.platform === "win32" ? ["python", "python3"] : ["python3", "python"];
  for (const command of candidates) {
    const version = await tryExec(command, ["--version"]);
    if (!version) continue;
    const pip = await tryExec(command, ["-m", "pip", "--version"]);
    return {
      python: version.replace(/^Python\s+/i, ""),
      pip: pip ? pip.split(" ")[1] : null,
    };
  }
  return { python: null, pip: null };
}

function localUvPath(rootDir) {
  return path.join(
    rootDir,
    "bin",
    process.platform === "win32" ? "uv.exe" : "uv",
  );
}

async function findUv(rootDir) {
  for (const command of ["uv", localUvPath(rootDir)]) {
    const version = await tryExec(command, ["--version"]);
    if (version) return { command, version: version.split(" ")[1] };
  }
  return null;
}

async function detectEnvironment(rootDir) {
  const [gpu, python, uv] = await Promise.all([
    queryGpu(),
    detectPython(),
    findUv(rootDir),
  ]);
  return {
    platform: process.platform,
    supported: `${process.platform}-${process.arch}` in UV_TARGETS,
    gpu: gpu && {
      name: gpu.name,
      vramTotalMb: gpu.vramTotalMb,
      ...(gpu.backend ? { backend: gpu.backend } : {}),
    },
    ...python,
    uv: uv?.version || null,
  };
}

async function downloadUv(rootDir, signal) {
  const asset = UV_TARGETS[`${process.platform}-${process.arch}`];
  if (!asset) throw new Error("uv is not available for this system");
  const url = `https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${asset}`;
  const get = async (target) => {
    const res = await fetch(target, { signal });
    if (!res.ok) throw new Error(`Downloading uv failed: HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  };
  const [archive, checksum] = await Promise.all([get(url), get(`${url}.sha256`)]);
  const expected = checksum.toString("utf8").trim().split(/\s+/)[0];
  const actual = crypto.createHash("sha256").update(archive).digest("hex");
  if (actual !== expected) throw new Error("uv download failed its checksum");

  const binDir = path.join(rootDir, "bin");
  await fs.promises.mkdir(binDir, { recursive: true });
  const archivePath = path.join(binDir, asset);
  await fs.promises.writeFile(archivePath, archive);
  const isZip = asset.endsWith(".zip");
  // Git for Windows can put a GNU tar without zip support first on PATH.
  const tar = isZip
    ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe")
    : "tar";
  const extracted = await tryExec(
    tar,
    ["-xf", archivePath, "-C", binDir, ...(isZip ? [] : ["--strip-components=1"])],
    60000,
  );
  await fs.promises.rm(archivePath, { force: true });
  if (extracted === null || !fs.existsSync(localUvPath(rootDir))) {
    throw new Error("Could not unpack uv");
  }
  return localUvPath(rootDir);
}

function sitePackagesDir(venvDir) {
  return process.platform === "win32"
    ? path.join(venvDir, "Lib", "site-packages")
    : path.join(venvDir, "lib", "python3.12", "site-packages");
}

function venvPython(venvDir) {
  return process.platform === "win32"
    ? path.join(venvDir, "Scripts", "python.exe")
    : path.join(venvDir, "bin", "python");
}

function buildServerEnv({ rootDir, venvDir, useGpu, token }) {
  const env = {
    ...process.env,
    HF_HOME: path.join(rootDir, "models"),
    HF_HUB_DISABLE_SYMLINKS_WARNING: "1",
    PYTHONNOUSERSITE: "1",
    PYTHONUNBUFFERED: "1",
    PYTHONUTF8: "1",
    WHISPER_SIDECAR_TOKEN: token,
  };
  delete env.PYTHONHOME;
  delete env.PYTHONPATH;

  if (process.platform === "darwin") {
    const bundledFfmpegDir = path.join(__dirname, "..", "ffmpeg", "darwin");
    if (fs.existsSync(bundledFfmpegDir)) {
      env.PATH = [bundledFfmpegDir, env.PATH].filter(Boolean).join(path.delimiter);
    }
  } else if (useGpu) {
    const isWindows = process.platform === "win32";
    const libs = ["cublas", "cudnn"].map((name) =>
      path.join(
        sitePackagesDir(venvDir),
        "nvidia",
        name,
        isWindows ? "bin" : "lib",
      ),
    );
    // Windows spells the variable "Path"; a second "PATH" key would shadow it.
    const key = isWindows
      ? Object.keys(env).find((name) => name.toUpperCase() === "PATH") || "PATH"
      : "LD_LIBRARY_PATH";
    env[key] = [...libs, env[key]].filter(Boolean).join(path.delimiter);
  }
  return env;
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

module.exports = {
  buildServerEnv,
  detectEnvironment,
  downloadUv,
  findFreePort,
  findUv,
  isMlxSupportedMacOs,
  parseGpuQuery,
  queryAppleGpu,
  queryGpu,
  venvPython,
};
