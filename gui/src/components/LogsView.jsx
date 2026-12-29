/* eslint-disable react-hooks/set-state-in-effect */
import { useState, useEffect } from "react";
import { Copy, Trash2, RefreshCw } from "lucide-react";
import { swalSuccess, swalError, swalConfirm } from "../utils/swal";
import { Button } from "@/components/ui/button";
import "./css/LogsView.css";

export default function LogsView() {
  const [logs, setLogs] = useState("");
  const [loading, setLoading] = useState(true);

  const fetchLogs = async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/logs");
      const data = await response.json();
      setLogs(data.logs || "No log messages available.");
    } catch (err) {
      console.error(err);
      setLogs("Error fetching logs from server.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLogs();
  }, []);

  const handleCopyLogs = () => {
    navigator.clipboard.writeText(logs);
    swalSuccess("Copied", "Logs copied to clipboard!");
  };

  const handleClearLogs = async () => {
    const confirmResult = await swalConfirm(
      "Clear Logs?",
      "Are you sure you want to clear the logs?",
      "Yes, clear",
    );
    if (!confirmResult.isConfirmed) return;

    try {
      const response = await fetch("/api/logs", {
        method: "DELETE",
      });
      if (response.ok) {
        setLogs("No log messages available.");
      } else {
        swalError("Error", "Failed to clear logs.");
      }
    } catch (err) {
      console.error(err);
      swalError("Error", "Error connecting to server to clear logs.");
    }
  };

  return (
    <div className="logs-wrapper">
      <div className="catalog-sticky-top">
        <header className="logs-header">
        <h1 className="logs-title">Logs</h1>
        <div className="logs-actions">
          <Button
            type="button"
            variant="glass"
            size="sm"
            onClick={fetchLogs}
            title="Refresh Logs"
          >
            <RefreshCw size={15} />
          </Button>
          <Button
            type="button"
            variant="glass"
            size="sm"
            onClick={handleCopyLogs}
            title="Copy to Clipboard"
          >
            <Copy size={15} />
          </Button>
        </div>
        </header>
      </div>

      {loading ? (
        <div className="loading-center-logs">
          <img src="/images/loading.gif" alt="loading" className="u-style-17" />
        </div>
      ) : (
        <div className="terminal-container glass-panel">
          <div className="terminal-header">
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={handleClearLogs}
              title="Clear Logs"
            >
              <Trash2 size={13} />
              <span>Clear Logs</span>
            </Button>
            <span className="terminal-title">logs.txt</span>
          </div>
          <pre className="terminal-pre">{logs}</pre>
        </div>
      )}
    </div>
  );
}
