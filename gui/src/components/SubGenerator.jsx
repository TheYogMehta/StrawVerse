import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import RuntimePanel from "./subgenerator/RuntimePanel";
import SetupWizard from "./subgenerator/SetupWizard";
import {
  ipcErrorMessage,
  useSubgenItems,
  useSubgenLogs,
  useSubgenStatus,
} from "../utils/subgen";
import "./css/DownloadsTracker.css";
import "./css/SettingsView.css";
import "./css/SubGenerator.css";

function LogPanel() {
  const logs = useSubgenLogs();
  const logRef = useRef(null);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [logs]);

  if (!logs.length) return null;
  return (
    <section className="subgen-section glass-panel">
      <h2>Log</h2>
      <pre ref={logRef} className="subgen-log" tabIndex={0}>
        {logs.map((entry) => entry.line).join("\n")}
      </pre>
    </section>
  );
}

export default function SubGenerator({ onOpenSubSettings }) {
  const status = useSubgenStatus();
  const items = useSubgenItems();
  const [actionError, setActionError] = useState(null);

  const runAction = async (action) => {
    setActionError(null);
    try {
      await action();
    } catch (err) {
      setActionError(ipcErrorMessage(err));
    }
  };

  const error = status?.error || actionError;
  const needsSetup =
    status && ["not_installed", "installing"].includes(status.state);

  return (
    <div className="subgen-wrapper">
      <header>
        <h1 className="u-style-26">SubGenerator</h1>
        <p className="subgen-hint">
          Generate subtitles for downloads on this computer.
        </p>
      </header>

      {error && (
        <p className="subgen-error" role="alert">
          {error}
        </p>
      )}

      {!status?.environment ? (
        <Loader2 size={32} className="spin" aria-label="Loading" />
      ) : needsSetup ? (
        <SetupWizard
          status={status}
          onInstall={() => runAction(() => window.subgenAPI.install())}
        />
      ) : (
        <RuntimePanel
          status={status}
          items={items}
          onAction={runAction}
          onRepair={() =>
            runAction(() => window.subgenAPI.install({ repair: true }))
          }
          onOpenSubSettings={onOpenSubSettings}
        />
      )}
      <LogPanel />
    </div>
  );
}
