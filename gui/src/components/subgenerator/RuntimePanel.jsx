import { Play, Square, Wrench } from "lucide-react";
import Dropdown from "../common/Dropdown";
import SettingsRow from "../settings/SettingsRow";
import SubtitleProgress from "./SubtitleProgress";
import { SUBGEN_MODELS } from "../../utils/subgen";

const STATE_LABELS = {
  stopped: "Stopped",
  starting: "Starting",
  ready: "Ready",
  error: "Error",
};

function Meter({ label, pct, text }) {
  return (
    <div className="subgen-meter">
      <div className="subgen-progress-row">
        <span>{label}</span>
        <strong>{text}</strong>
      </div>
      <div
        className="progress-bg subgen-bar"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct ?? 0}
        aria-valuetext={text}
      >
        <div className="progress-fill" style={{ width: `${pct ?? 0}%` }} />
      </div>
    </div>
  );
}

function Resources({ status }) {
  const { resources } = status;
  if (!resources) {
    return <p className="subgen-hint">Start the server to see live usage.</p>;
  }
  const { cpuPct, gpu } = resources;
  const percent = (value) => (value === null ? "Unavailable" : `${value}%`);
  const hasVram = Boolean(gpu?.vramTotalMb && gpu.vramUsedMb !== null);
  const showGpuUtil = Boolean(gpu && gpu.utilizationPct !== null);
  return (
    <div className="subgen-meters">
      <Meter label="CPU" pct={cpuPct} text={percent(cpuPct)} />
      {showGpuUtil && (
        <Meter
          label="GPU"
          pct={gpu.utilizationPct}
          text={percent(gpu.utilizationPct)}
        />
      )}
      {hasVram && (
        <Meter
          label="VRAM"
          pct={Math.round((gpu.vramUsedMb / gpu.vramTotalMb) * 100)}
          text={`${(gpu.vramUsedMb / 1024).toFixed(1)} of ${(gpu.vramTotalMb / 1024).toFixed(1)} GB`}
        />
      )}
    </div>
  );
}

export default function RuntimePanel({
  status,
  items,
  onAction,
  onRepair,
  onOpenSubSettings,
}) {
  const { state, config } = status;
  const englishOnly = config.model === "distil-large-v3";
  const running = state === "ready" || state === "starting";
  const activeItem = items.find(
    (item) => item.subGen.jobId && item.subGen.jobId === status.activeJobId,
  );

  return (
    <>
      <section className="subgen-section glass-panel">
        <div className="subgen-server-row">
          <div>
            <h2>Server</h2>
            <p className="subgen-state" role="status">
              <span className={`subgen-dot ${state}`} />
              {STATE_LABELS[state]} ·{" "}
              {status.device === "mlx"
                ? "GPU (MLX)"
                : status.device === "cuda"
                  ? "GPU"
                  : "CPU"}
            </p>
          </div>
          <button
            type="button"
            className={`subgen-btn ${running ? "" : "primary"}`}
            onClick={() =>
              onAction(() =>
                running ? window.subgenAPI.stop() : window.subgenAPI.start(),
              )
            }
          >
            {running ? <Square size={16} /> : <Play size={16} />}
            {running ? "Stop" : "Start"}
          </button>
        </div>
        <p className="subgen-hint">
          Downloads use LocalInference only while the server is running.{" "}
          <button
            type="button"
            className="subgen-link"
            onClick={onOpenSubSettings}
          >
            Change provider priority
          </button>
        </p>
      </section>

      <section className="subgen-section glass-panel">
        <h2>Model</h2>
        <SettingsRow
          label="Whisper model"
          desc={
            englishOnly
              ? "Transcribes English audio only."
              : "Changes apply to the next job. A new model is downloaded on first use."
          }
        >
          <Dropdown
            value={config.model}
            options={SUBGEN_MODELS}
            minWidth={240}
            onChange={(model) =>
              onAction(() => window.subgenAPI.setConfig({ model }))
            }
          />
        </SettingsRow>
        <SettingsRow
          label="Auto-translate to English"
          desc={
            englishOnly
              ? "Not available with distil-large-v3."
              : config.model === "large-v3-turbo"
                ? "Whisper translation is unreliable on large-v3-turbo. Use large-v3 for translation."
                : "Whisper can only translate to English."
          }
        >
          <input
            type="checkbox"
            role="switch"
            className="subgen-switch"
            aria-label="Auto-translate to English"
            checked={config.autoTranslateToEn}
            disabled={englishOnly}
            onChange={(e) => {
              const autoTranslateToEn = e.target.checked;
              onAction(() => window.subgenAPI.setConfig({ autoTranslateToEn }));
            }}
          />
        </SettingsRow>
      </section>

      <section className="subgen-section glass-panel">
        <h2>Usage and queue</h2>
        <Resources status={status} />
        {activeItem ? (
          <div className="subgen-active-job">
            <strong>
              {activeItem.epNum !== "" ? `EP ${activeItem.epNum} ` : ""}
              {activeItem.title}
            </strong>
            <SubtitleProgress item={activeItem} />
          </div>
        ) : (
          <p className="subgen-hint">No active job.</p>
        )}
        <p className="subgen-hint">Jobs waiting: {status.queueDepth}</p>
        {status.warningRequest !== null && (
          <div className="subgen-server-row">
            <p className="subgen-hint">
              Waiting for you to confirm. This can put a lot of stress on your{" "}
              {status.device !== "cpu" ? "GPU" : "CPU"}.
            </p>
            <button
              type="button"
              className="subgen-btn"
              onClick={() => onAction(() => window.subgenAPI.acknowledgeWarning())}
            >
              Continue
            </button>
          </div>
        )}
      </section>

      <section className="subgen-section glass-panel subgen-server-row">
        <div>
          <h2>Repair</h2>
          <p className="subgen-hint">
            Stops the server and reinstalls the Python environment. Downloaded
            models are kept.
          </p>
        </div>
        <button type="button" className="subgen-btn" onClick={onRepair}>
          <Wrench size={16} />
          Reinstall
        </button>
      </section>
    </>
  );
}
