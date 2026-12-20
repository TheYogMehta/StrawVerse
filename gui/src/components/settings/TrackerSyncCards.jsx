import { useState, useEffect } from "react";
import { CheckCircle, Link as LinkIcon, LogOut, RefreshCw } from "lucide-react";
import { swalSuccess, swalError, swalConfirm } from "../../utils/swal";

function openOAuthUrl(url) {
  if (!url) return;
  if (
    window.Capacitor &&
    window.Capacitor.Plugins &&
    window.Capacitor.Plugins.CloudflareBypass
  ) {
    window.Capacitor.Plugins.CloudflareBypass.openSystemBrowser({ url }).catch(
      () => window.open(url, "_blank"),
    );
  } else {
    window.open(url, "_blank");
  }
}

export default function TrackerSyncCards({
  malLoggedIn = false,
  malAuthUrl = "",
  onMalLogout,
}) {
  const [anilistStatus, setAnilistStatus] = useState({
    loggedIn: false,
    username: null,
    authUrl: null,
  });
  const [mangabakaStatus, setMangabakaStatus] = useState({
    loggedIn: false,
    username: null,
    authUrl: null,
  });
  const [anilistClientInput, setAnilistClientInput] = useState("");
  const [mangabakaClientInput, setMangabakaClientInput] = useState("");
  const [busyKey, setBusyKey] = useState("");

  const fetchTrackerStatus = async (apiBase, setter) => {
    try {
      const res = await fetch(`/api/${apiBase}/status`);
      if (res.ok) {
        const data = await res.json();
        setter(data);
      }
    } catch (_) {}
  };

  useEffect(() => {
    fetchTrackerStatus("anilist", setAnilistStatus);
    fetchTrackerStatus("mangabaka", setMangabakaStatus);

    const unsubs = [];
    if (window.sharedStateAPI?.on) {
      const u1 = window.sharedStateAPI.on("anilist", () =>
        fetchTrackerStatus("anilist", setAnilistStatus),
      );
      const u2 = window.sharedStateAPI.on("mangabaka", () =>
        fetchTrackerStatus("mangabaka", setMangabakaStatus),
      );
      if (typeof u1 === "function") unsubs.push(u1);
      if (typeof u2 === "function") unsubs.push(u2);
    }
    return () => unsubs.forEach((fn) => fn());
  }, []);

  const handleSaveClientId = async (apiBase, clientId, setter) => {
    const trimmed = clientId.trim();
    if (!trimmed) return;
    setBusyKey(apiBase);
    try {
      const res = await fetch(`/api/${apiBase}/client-id`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save Client ID");
      await fetchTrackerStatus(apiBase, setter);
      if (data.authUrl) openOAuthUrl(data.authUrl);
    } catch (e) {
      swalError("Tracker Error", e.message);
    } finally {
      setBusyKey("");
    }
  };

  const handleSync = async (name, apiBase) => {
    setBusyKey(apiBase);
    try {
      const res = await fetch(`/api/${apiBase}/sync`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Sync failed");
      swalSuccess(
        `${name} Synced`,
        apiBase === "anilist"
          ? `Synced ${data.anime || 0} anime and ${data.manga || 0} manga entries.`
          : `Synced ${data.count || 0} manga entries.`,
      );
    } catch (e) {
      swalError(`${name} Sync Failed`, e.message);
    } finally {
      setBusyKey("");
    }
  };

  const handleLogout = async (name, apiBase, setter) => {
    const confirmResult = await swalConfirm(
      "Are you sure?",
      `Are you sure you want to logout from ${name}?`,
      "Yes, logout",
    );
    if (!confirmResult.isConfirmed) return;
    setBusyKey(apiBase);
    try {
      const res = await fetch(`/${apiBase}/logout`);
      if (res.ok) {
        swalSuccess("Logged Out", `Logged out from ${name} successfully!`);
        await fetchTrackerStatus(apiBase, setter);
      }
    } catch (e) {
      swalError(`${name} Logout Failed`, e.message);
    } finally {
      setBusyKey("");
    }
  };

  const handleCrossSync = async () => {
    setBusyKey("cross");
    try {
      const res = await fetch("/api/trackers/cross-sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Cross-sync failed");
      const total =
        (data.animePushedToMal || 0) +
        (data.animePushedToAniList || 0) +
        (data.mangaPushedToMal || 0) +
        (data.mangaPushedToAniList || 0) +
        (data.mangaPushedToMangaBaka || 0);
      swalSuccess(
        "Trackers Synced Together",
        total > 0
          ? `Synced ${total} missing/outdated entries across your connected trackers.`
          : "All connected tracker lists are already in sync!",
      );
    } catch (e) {
      swalError("Cross-Sync Failed", e.message);
    } finally {
      setBusyKey("");
    }
  };

  const connectedCount = [
    malLoggedIn,
    anilistStatus.loggedIn,
    mangabakaStatus.loggedIn,
  ].filter(Boolean).length;

  return (
    <div className="settings-section glass-panel">
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
          marginBottom: 8,
        }}
      >
        <h2 className="settings-section-title" style={{ margin: 0, flex: 1 }}>
          Tracker Integrations
        </h2>
        {connectedCount >= 2 && (
          <button
            type="button"
            disabled={busyKey === "cross"}
            onClick={handleCrossSync}
            className="settings-market-btn"
            title="Sync missing/outdated entries across all connected trackers"
          >
            <RefreshCw size={14} />
            <span>
              {busyKey === "cross" ? "Syncing..." : "Sync All Trackers"}
            </span>
          </button>
        )}
      </div>

      {/* MyAnimeList */}
      <div className="settings-row-item">
        <div className="settings-row-info">
          <div className="settings-row-label">MyAnimeList</div>
          <div className="settings-row-hint">
            Syncs Anime &amp; Manga progress to your MAL profile.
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
          {malLoggedIn ? (
            <>
              <div className="u-style-78" style={{ marginRight: 4 }}>
                <CheckCircle size={16} />
                <span>Connected</span>
              </div>
              <button
                type="button"
                onClick={onMalLogout}
                className="settings-logout-btn u-style-11"
              >
                <LogOut size={15} />
                <span>Disconnect</span>
              </button>
            </>
          ) : malAuthUrl ? (
            <a
              href={malAuthUrl}
              onClick={(e) => {
                e.preventDefault();
                openOAuthUrl(malAuthUrl);
              }}
              target="_blank"
              rel="noreferrer"
              className="settings-connect-link u-style-81"
            >
              <LinkIcon size={15} />
              <span>Authenticate</span>
            </a>
          ) : (
            <span className="u-style-82">OAuth URL Error</span>
          )}
        </div>
      </div>

      {/* AniList */}
      <div className="settings-row-item">
        <div className="settings-row-info">
          <div className="settings-row-label">AniList</div>
          <div className="settings-row-hint">
            Syncs Anime &amp; Manga progress to your AniList profile
            {anilistStatus.username ? ` (${anilistStatus.username})` : ""}.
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
          {anilistStatus.loggedIn ? (
            <>
              <div className="u-style-78" style={{ marginRight: 4 }}>
                <CheckCircle size={16} />
                <span>Connected</span>
              </div>
              <button
                type="button"
                disabled={busyKey === "anilist"}
                onClick={() => handleSync("AniList", "anilist")}
                className="settings-market-btn"
              >
                <RefreshCw size={14} />
                <span>Sync</span>
              </button>
              <button
                type="button"
                disabled={busyKey === "anilist"}
                onClick={() =>
                  handleLogout("AniList", "anilist", setAnilistStatus)
                }
                className="settings-logout-btn u-style-11"
              >
                <LogOut size={15} />
                <span>Disconnect</span>
              </button>
            </>
          ) : anilistStatus.authUrl ? (
            <a
              href={anilistStatus.authUrl}
              onClick={(e) => {
                e.preventDefault();
                openOAuthUrl(anilistStatus.authUrl);
              }}
              target="_blank"
              rel="noreferrer"
              className="settings-connect-link u-style-81"
            >
              <LinkIcon size={15} />
              <span>Authenticate</span>
            </a>
          ) : (
            <>
              <input
                type="text"
                className="settings-text-input"
                value={anilistClientInput}
                onChange={(e) => setAnilistClientInput(e.target.value)}
                placeholder="AniList Client ID"
                style={{ width: 160 }}
              />
              <button
                type="button"
                disabled={busyKey === "anilist" || !anilistClientInput.trim()}
                onClick={() =>
                  handleSaveClientId(
                    "anilist",
                    anilistClientInput,
                    setAnilistStatus,
                  )
                }
                className="settings-connect-link u-style-81"
                style={{ border: "none", cursor: "pointer" }}
              >
                <LinkIcon size={15} />
                <span>Connect</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* MangaBaka */}
      <div className="settings-row-item">
        <div className="settings-row-info">
          <div className="settings-row-label">MangaBaka</div>
          <div className="settings-row-hint">
            Syncs Manga progress to your MangaBaka library
            {mangabakaStatus.username ? ` (${mangabakaStatus.username})` : ""}.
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
          {mangabakaStatus.loggedIn ? (
            <>
              <div className="u-style-78" style={{ marginRight: 4 }}>
                <CheckCircle size={16} />
                <span>Connected</span>
              </div>
              <button
                type="button"
                disabled={busyKey === "mangabaka"}
                onClick={() => handleSync("MangaBaka", "mangabaka")}
                className="settings-market-btn"
              >
                <RefreshCw size={14} />
                <span>Sync</span>
              </button>
              <button
                type="button"
                disabled={busyKey === "mangabaka"}
                onClick={() =>
                  handleLogout("MangaBaka", "mangabaka", setMangabakaStatus)
                }
                className="settings-logout-btn u-style-11"
              >
                <LogOut size={15} />
                <span>Disconnect</span>
              </button>
            </>
          ) : mangabakaStatus.authUrl ? (
            <a
              href={mangabakaStatus.authUrl}
              onClick={(e) => {
                e.preventDefault();
                openOAuthUrl(mangabakaStatus.authUrl);
              }}
              target="_blank"
              rel="noreferrer"
              className="settings-connect-link u-style-81"
            >
              <LinkIcon size={15} />
              <span>Authenticate</span>
            </a>
          ) : (
            <>
              <input
                type="text"
                className="settings-text-input"
                value={mangabakaClientInput}
                onChange={(e) => setMangabakaClientInput(e.target.value)}
                placeholder="MangaBaka Client ID"
                style={{ width: 160 }}
              />
              <button
                type="button"
                disabled={
                  busyKey === "mangabaka" || !mangabakaClientInput.trim()
                }
                onClick={() =>
                  handleSaveClientId(
                    "mangabaka",
                    mangabakaClientInput,
                    setMangabakaStatus,
                  )
                }
                className="settings-connect-link u-style-81"
                style={{ border: "none", cursor: "pointer" }}
              >
                <LinkIcon size={15} />
                <span>Connect</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
