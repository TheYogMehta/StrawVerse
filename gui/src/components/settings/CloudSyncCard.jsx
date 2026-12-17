import { useState, useEffect } from "react";
import QRCode from "qrcode";
import {
  Cloud,
  CheckCircle,
  Copy,
  Download,
  Eye,
  EyeOff,
  LogIn,
  LogOut,
  QrCode,
  RefreshCw,
  UserPlus,
  Loader2,
} from "lucide-react";
import { swalSuccess, swalError, swalConfirm } from "../../utils/swal";
import MissingExtensionsModal from "./MissingExtensionsModal";

export default function CloudSyncCard() {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [loginKey, setLoginKey] = useState("");
  const [missingExts, setMissingExts] = useState([]);
  const [showMissingModal, setShowMissingModal] = useState(false);

  const fetchMissing = async () => {
    try {
      const res = await fetch("/api/cloud-sync/missing-extensions");
      if (res.ok) {
        const data = await res.json();
        setMissingExts(data.extensions || []);
      }
    } catch (_) {}
  };

  const fetchStatus = async () => {
    try {
      const res = await fetch("/api/cloud-sync/status");
      if (res.ok) {
        const data = await res.json();
        setStatus(data);
        if (data?.connected) {
          fetchMissing();
        } else {
          setMissingExts([]);
        }
      }
    } catch (_) {
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStatus();
    const onLinked = () => fetchStatus();
    window.addEventListener("cloud-sync-linked", onLinked);
    let unsub = null;
    if (window.sharedStateAPI?.on) {
      unsub = window.sharedStateAPI.on("cloud-sync-linked", onLinked);
    }
    return () => {
      window.removeEventListener("cloud-sync-linked", onLinked);
      if (typeof unsub === "function") unsub();
    };
  }, []);

  useEffect(() => {
    if (!showQr || !status?.syncKey) {
      setQrDataUrl("");
      return;
    }
    const qrPayload = `strawverse://sync?key=${encodeURIComponent(status.syncKey)}`;
    QRCode.toDataURL(qrPayload, {
      width: 140,
      margin: 2,
      color: { dark: "#000000", light: "#ffffff" },
    })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(""));
  }, [showQr, status?.syncKey]);

  const handleCreateAccount = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/cloud-sync/create", { method: "POST" });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || "Failed to create account");
      }
      setShowKey(true);
      await fetchStatus();
      swalSuccess(
        "Account Created",
        "Copy and save your Sync Key to log in on your other devices.",
      );
    } catch (e) {
      swalError("Error", e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async () => {
    let key = loginKey.trim();
    if (key.startsWith("strawverse://")) {
      try {
        const parsed = new URL(key);
        key = (parsed.searchParams.get("key") || "").trim();
      } catch (_) {}
    }
    if (!key) {
      return swalError("Missing Key", "Enter your Sync Key to log in.");
    }
    setBusy(true);
    try {
      const res = await fetch("/api/cloud-sync/recover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ syncKey: key }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || "Invalid Sync Key");
      }
      setLoginKey("");
      await fetchStatus();
      swalSuccess(
        "Logged In",
        "Your list and watch/read history are now syncing.",
      );
    } catch (e) {
      swalError("Login Failed", e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSyncNow = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/cloud-sync/sync-now", { method: "POST" });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || "Sync failed");
      }
      await fetchStatus();
      swalSuccess("Synced", "Your list and history are up to date.");
    } catch (e) {
      swalError("Sync Failed", e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    const confirmed = await swalConfirm(
      "Logout?",
      "Logs out of sync on this device. Your saved data stays safe for your other devices.",
    );
    if (!confirmed) return;
    setBusy(true);
    try {
      await fetch("/api/cloud-sync/disconnect", { method: "POST" });
      setShowKey(false);
      await fetchStatus();
    } catch (e) {
      swalError("Error", e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleCopyKey = async () => {
    if (!status?.syncKey) return;
    try {
      await navigator.clipboard.writeText(status.syncKey);
      swalSuccess("Copied", "Sync Key copied to clipboard.");
    } catch (_) {
      swalError("Copy Failed", "Could not access clipboard.");
    }
  };

  return (
    <div className="settings-section glass-panel">
      <h2 className="settings-section-title">
        <Cloud
          size={18}
          style={{ marginRight: 8, verticalAlign: "text-bottom" }}
        />
        Sync List & History
      </h2>

      {loading ? (
        <div className="settings-row-item">
          <div className="settings-row-info">
            <div className="settings-row-label">
              Sync list and history in all devices
            </div>
          </div>
          <div className="settings-row-control">
            <Loader2 size={18} className="spin" />
          </div>
        </div>
      ) : status?.connected ? (
        <>
          <div className="settings-row-item">
            <div className="settings-row-info">
              <div className="settings-row-label">
                Sync list and history in all devices
              </div>
              <div className="settings-row-hint">
                Logged in. Use your Sync Key on any other device to keep
                everything in sync.
              </div>
            </div>
            <div className="settings-row-control">
              <div className="u-style-78">
                <CheckCircle size={18} />
                <span>Logged In</span>
              </div>
            </div>
          </div>

          <div className="settings-row-item">
            <div className="settings-row-info">
              <div className="settings-row-label">Sync Key</div>
              <div className="settings-row-hint">
                Save this key to log into your existing account on other
                devices.
              </div>
            </div>
            <div
              className="settings-row-control"
              style={{
                display: "flex",
                gap: 8,
                alignItems: "center",
                flexWrap: "wrap",
              }}
            >
              <code
                style={{
                  padding: "7px 12px",
                  borderRadius: 8,
                  background: "var(--bg-tertiary)",
                  border: "1px solid var(--border)",
                  color: "var(--text-main)",
                  fontSize: 12,
                  maxWidth: 220,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {showKey
                  ? status.syncKey
                  : `${status.syncKey?.slice(0, 8)}••••••••••••••••`}
              </code>
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                className="update-btn-secondary"
                style={{ minHeight: 34, padding: "6px 10px" }}
                title={showKey ? "Hide Key" : "Show Key"}
              >
                {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
              <button
                type="button"
                onClick={handleCopyKey}
                className="update-btn-secondary"
                style={{ minHeight: 34, padding: "6px 10px" }}
                title="Copy Key"
              >
                <Copy size={15} />
              </button>
              <button
                type="button"
                onClick={() => setShowQr((v) => !v)}
                className="update-btn-secondary"
                style={{ minHeight: 34, padding: "6px 10px" }}
                title={showQr ? "Hide QR Code" : "Show QR Code"}
              >
                <QrCode size={15} />
              </button>
              {showQr && qrDataUrl && (
                <div
                  style={{
                    padding: 6,
                    background: "#ffffff",
                    borderRadius: 8,
                    lineHeight: 0,
                  }}
                >
                  <img
                    src={qrDataUrl}
                    alt="Sync Key QR Code"
                    style={{ width: 120, height: 120, display: "block" }}
                  />
                </div>
              )}
            </div>
          </div>

          <div className="settings-row-item">
            <div className="settings-row-info">
              <div className="settings-row-label">Account</div>
              <div className="settings-row-hint">
                Manually sync now or logout from this device.
              </div>
            </div>
            <div
              className="settings-row-control"
              style={{
                display: "flex",
                gap: 10,
                alignItems: "center",
                flexWrap: "wrap",
              }}
            >
              {missingExts.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowMissingModal(true)}
                  className="update-btn-secondary"
                  style={{ minHeight: 38, padding: "8px 14px", gap: 6 }}
                >
                  <Download size={15} />
                  <span>Missing Extensions ({missingExts.length})</span>
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={handleSyncNow}
                className="update-btn-secondary"
                style={{ minHeight: 38, padding: "8px 14px", gap: 6 }}
              >
                <RefreshCw size={15} />
                <span>Sync Now</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleLogout}
                className="settings-logout-btn u-style-11"
                style={{ marginTop: 0 }}
              >
                <LogOut size={15} />
                <span>Logout</span>
              </button>
            </div>
          </div>
          {showMissingModal && missingExts.length > 0 && (
            <MissingExtensionsModal
              extensions={missingExts}
              onClose={() => setShowMissingModal(false)}
              onUpdated={(rem) => setMissingExts(rem)}
            />
          )}
        </>
      ) : (
        <>
          <div className="settings-row-item">
            <div className="settings-row-info">
              <div className="settings-row-label">Create Account</div>
              <div className="settings-row-hint">
                Sync list and history in all devices.
              </div>
            </div>
            <div className="settings-row-control">
              <button
                type="button"
                disabled={busy}
                onClick={handleCreateAccount}
                className="settings-connect-link u-style-81"
                style={{
                  border: "none",
                  cursor: busy ? "not-allowed" : "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                {busy ? (
                  <Loader2 size={16} className="spin" />
                ) : (
                  <UserPlus size={16} />
                )}
                <span>Create Account</span>
              </button>
            </div>
          </div>

          <div className="settings-row-item">
            <div className="settings-row-info">
              <div className="settings-row-label">
                Login into Existing Account
              </div>
              <div className="settings-row-hint">
                Paste your Sync Key from another device.
              </div>
            </div>
            <div
              className="settings-row-control"
              style={{
                display: "flex",
                gap: 8,
                alignItems: "center",
                flexWrap: "wrap",
              }}
            >
              <input
                type="password"
                value={loginKey}
                onChange={(e) => setLoginKey(e.target.value)}
                placeholder="sv_..."
                className="settings-text-input"
                style={{ width: 200 }}
              />
              <button
                type="button"
                disabled={busy}
                onClick={handleLogin}
                className="update-btn-secondary"
                style={{ minHeight: 38, padding: "8px 14px", gap: 6 }}
              >
                <LogIn size={15} />
                <span>Login</span>
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
