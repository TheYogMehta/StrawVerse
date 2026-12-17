import { useState, useEffect } from "react";
import { Download, Loader2, Package, X } from "lucide-react";
import { swalSuccess, swalError } from "../../utils/swal";

export default function MissingExtensionsModal({
  extensions = [],
  onClose,
  onUpdated,
}) {
  const [selected, setSelected] = useState(new Set());
  const [busy, setBusy] = useState(false);

  const makeKey = (x) =>
    `${x.media_type || "Anime"}:${(x.repo_owner || "TheYogMehta").toLowerCase()}:${String(x.ext_name || "").toLowerCase()}`;

  const extSignature = extensions.map(makeKey).sort().join("|");

  useEffect(() => {
    setSelected(new Set(extensions.map(makeKey)));
  }, [extSignature]);

  const toggleItem = (item) => {
    const k = makeKey(item);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  };

  const handleInstall = async () => {
    const chosen = extensions.filter((x) => selected.has(makeKey(x)));
    if (chosen.length === 0) return;
    setBusy(true);
    try {
      const res = await fetch("/api/cloud-sync/install-missing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ extensions: chosen }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || "Failed to install extensions");
      }
      if (data.failed?.length) {
        if (onUpdated) onUpdated(data.remaining || []);
        const firstErr = data.failed[0]?.error
          ? ` (${data.failed[0].ext_name}: ${data.failed[0].error})`
          : "";
        swalError(
          "Partial Install",
          `Installed ${data.installed?.length || 0}, failed ${data.failed.length}.${firstErr}`,
        );
      } else {
        if (onClose) onClose();
        if (onUpdated) onUpdated(data.remaining || []);
        swalSuccess(
          "Installed",
          `Downloaded ${data.installed?.length || 0} extension(s).`,
        );
      }
    } catch (e) {
      swalError("Install Error", e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDismiss = async () => {
    setBusy(true);
    try {
      await fetch("/api/cloud-sync/dismiss-missing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (onClose) onClose();
      if (onUpdated) onUpdated([]);
    } catch (e) {
      swalError("Dismiss Error", e.message || "Failed to dismiss");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        background: "rgba(0, 0, 0, 0.78)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
      onClick={() => onClose?.()}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 520,
          maxHeight: "80vh",
          display: "flex",
          flexDirection: "column",
          borderRadius: 14,
          padding: 20,
          border: "1px solid var(--border, rgba(255,255,255,0.12))",
          background: "var(--bg-secondary, #18181b)",
          boxShadow: "0 18px 48px rgba(0, 0, 0, 0.55)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Package size={18} />
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
              Missing Extensions ({extensions.length})
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: "transparent",
              border: "none",
              color: "var(--text-muted)",
              cursor: "pointer",
              padding: 4,
            }}
          >
            <X size={18} />
          </button>
        </div>

        <p
          style={{
            margin: "0 0 12px 0",
            fontSize: 13,
            color: "var(--text-muted)",
          }}
        >
          These extensions are installed on your other synced device. Select the
          ones you want to download here:
        </p>

        <div
          style={{
            overflowY: "auto",
            flex: 1,
            display: "flex",
            flexDirection: "column",
            gap: 8,
            marginBottom: 16,
          }}
        >
          {extensions.map((ext) => {
            const k = makeKey(ext);
            const checked = selected.has(k);
            return (
              <label
                key={k}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "10px 12px",
                  borderRadius: 8,
                  background: "var(--bg-tertiary, rgba(255,255,255,0.04))",
                  border: "1px solid var(--border)",
                  cursor: "pointer",
                  gap: 10,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={busy}
                    onChange={() => toggleItem(ext)}
                  />
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>
                      {ext.ext_name}
                    </div>
                    <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      @{ext.repo_owner}
                    </div>
                  </div>
                </div>
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    padding: "3px 8px",
                    borderRadius: 6,
                    background: "rgba(255,255,255,0.08)",
                  }}
                >
                  {ext.media_type}
                </span>
              </label>
            );
          })}
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <button
            type="button"
            disabled={busy}
            onClick={handleDismiss}
            className="update-btn-secondary"
            style={{ minHeight: 38, padding: "8px 14px" }}
          >
            Dismiss
          </button>
          <button
            type="button"
            disabled={busy || selected.size === 0}
            onClick={handleInstall}
            className="settings-connect-link u-style-81"
            style={{
              border: "none",
              cursor: busy || selected.size === 0 ? "not-allowed" : "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              padding: "10px 16px",
            }}
          >
            {busy ? (
              <Loader2 size={16} className="spin" />
            ) : (
              <Download size={16} />
            )}
            <span>
              {busy ? "Downloading..." : `Download (${selected.size})`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
