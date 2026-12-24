import { useEffect, useRef, useState } from "react";
import { useSubgenStatus } from "../../utils/subgen";
import "../css/SubGenerator.css";

export default function LocalSubWarningModal({ onOpenSubSettings }) {
  const status = useSubgenStatus();
  const [dismissedRequest, setDismissedRequest] = useState(null);
  const dialogRef = useRef(null);
  const request = status?.warningRequest ?? null;
  const open = request !== null && request !== dismissedRequest;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="subgen-modal"
      aria-labelledby="subgen-warning-title"
      onCancel={(e) => e.preventDefault()}
    >
      <h2 id="subgen-warning-title">
        This can put a lot of stress on your{" "}
        {status?.device === "cuda" ? "GPU" : "CPU"}
      </h2>
      <p>
        LocalInference is about to generate subtitles for a finished download.
        It waits until you continue.
      </p>
      <div className="subgen-actions">
        <button
          type="button"
          className="subgen-btn primary"
          onClick={() => window.subgenAPI.acknowledgeWarning()}
        >
          Continue
        </button>
        <button
          type="button"
          className="subgen-btn"
          onClick={() => {
            setDismissedRequest(request);
            onOpenSubSettings();
          }}
        >
          Take me to SubSettings
        </button>
      </div>
    </dialog>
  );
}
