import { X } from "lucide-react";
import "../css/SubGenerator.css";

function phaseLabel({ phase, stage, message }) {
  switch (phase) {
    case "waiting_media":
      return "Subtitles start after the download";
    case "queued_provider":
      return "Subtitles queued";
    case "transcribing":
      return stage === "loading_model"
        ? "Loading model (the first use downloads it)"
        : "Transcribing";
    case "done":
      return "Subtitles ready";
    case "fallback_used":
      return message || "Another subtitle provider was used";
    default:
      return `Subtitles failed: ${message || "unknown error"}`;
  }
}

export default function SubtitleProgress({ item }) {
  if (!item) return null;
  const { phase, pct, model, task, jobId } = item.subGen;
  if (phase === "fallback_used") return null;
  const label = phaseLabel(item.subGen);
  const canCancel = ["queued_provider", "transcribing"].includes(phase) && jobId;

  return (
    <div className={`subgen-progress ${phase}`}>
      <div className="subgen-progress-row">
        <span>{label}</span>
        {phase !== "fallback_used" && (
          <span className="subgen-badge">
            {task === "translate" ? `${model} · EN (translated)` : model}
          </span>
        )}
        {phase === "transcribing" && <strong>{pct}%</strong>}
        {canCancel && (
          <button
            type="button"
            className="subgen-icon-btn"
            aria-label={`Cancel subtitles for ${item.title}`}
            onClick={() => window.subgenAPI.cancelJob(jobId)}
          >
            <X size={14} />
          </button>
        )}
      </div>
      {!["fallback_used", "failed"].includes(phase) && (
        <div
          className="progress-bg subgen-bar"
          role="progressbar"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
        >
          <div className="progress-fill" style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}
