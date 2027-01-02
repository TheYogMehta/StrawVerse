import { Download, Loader2 } from "lucide-react";

const OS_NAMES = { win32: "Windows", linux: "Linux", darwin: "macOS" };

export default function SetupWizard({ status, onInstall }) {
  const env = status.environment;
  const installing = status.state === "installing";
  const isMac = env.platform === "darwin";
  const isMlx = env.gpu?.backend === "mlx";
  const gpuLabel = isMac ? "Apple Silicon GPU" : "NVIDIA GPU";
  const gpuValue = env.gpu
    ? `${env.gpu.name}${env.gpu.vramTotalMb ? `, ${(env.gpu.vramTotalMb / 1024).toFixed(1)} GB${isMac ? " unified memory" : ""}` : ""}`
    : isMac
      ? "MLX requires Apple Silicon on macOS 13.5 or newer. Subtitles will run on the CPU."
      : "Not found by nvidia-smi. Subtitles will run on the CPU, which is much slower.";
  const rows = [
    ["Operating system", `${OS_NAMES[env.platform] || env.platform} (${env.platform})`],
    [gpuLabel, gpuValue],
    ["Python", env.python || "Not found. Setup installs its own Python 3.12."],
    ["pip", env.pip || "Not found. Setup does not need it."],
    ["uv", env.uv || "Not found. Setup downloads it."],
  ];

  return (
    <section className="subgen-section glass-panel">
      <h2>Set up local subtitles</h2>
      <dl className="subgen-facts">
        {rows.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="subgen-hint">
        Setup creates an isolated Python environment in the app data folder and
        installs faster-whisper, FastAPI and Uvicorn
        {isMlx
          ? ", plus mlx-whisper for Apple Silicon GPU acceleration"
          : env.gpu
            ? ", plus the NVIDIA cuBLAS and cuDNN libraries"
            : ""}
        . Your system Python is not changed. The speech model is downloaded
        separately the first time it is used, and takes 1.5 to 3 GB.
      </p>
      {env.supported ? (
        <button
          type="button"
          className="subgen-btn primary"
          disabled={installing}
          onClick={onInstall}
        >
          {installing ? (
            <Loader2 size={16} className="spin" />
          ) : (
            <Download size={16} />
          )}
          {installing ? "Installing..." : "Install"}
        </button>
      ) : (
        <p className="subgen-error">
          Local subtitles need 64-bit Windows, Linux, or Apple Silicon macOS.
        </p>
      )}
    </section>
  );
}
