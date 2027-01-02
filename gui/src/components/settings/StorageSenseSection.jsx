import { useState, useEffect, useMemo, useCallback } from "react";
import {
  HardDrive,
  RefreshCw,
  Trash2,
  Loader2,
  Pin,
  PinOff,
  Search,
  ChevronDown,
  ChevronUp,
  Database,
  FileText,
  Sparkles,
  Mic,
  ShieldAlert,
  PlayCircle,
  AlertTriangle,
} from "lucide-react";
import { apiPost } from "../../utils/common";
import { swalSuccess, swalError, swalConfirm } from "../../utils/swal";
import SettingsRow from "./SettingsRow";
import Dropdown from "../common/Dropdown";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

const CATEGORY_META = [
  { key: "anime", label: "Anime", color: "#6366f1" },
  { key: "movies", label: "Movies & TV", color: "#0ea5e9" },
  { key: "manga", label: "Manga", color: "#ec4899" },
  { key: "imageCache", label: "Image Cache", color: "#f59e0b" },
  { key: "temp", label: "Temp & Partial", color: "#ef4444" },
  { key: "whisperModels", label: "Whisper Models", color: "#8b5cf6", dev: true },
  {
    key: "enrichmentCache",
    label: "Enrichment Cache",
    color: "#14b8a6",
    dev: true,
  },
  { key: "logs", label: "Logs", color: "#64748b", dev: true },
  { key: "database", label: "Database", color: "#475569", dev: true },
];

function formatBytes(bytes) {
  const num = Number(bytes) || 0;
  if (num <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(
    Math.floor(Math.log(num) / Math.log(1024)),
    units.length - 1,
  );
  const val = num / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export default function StorageSenseSection({
  developerMode,
  imageCacheSizeLimit,
  setImageCacheSizeLimit,
  cacheStats,
  clearingCache,
  onClearCache,
  onRefreshCacheStats,
}) {
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [rules, setRules] = useState(null);
  const [savingRules, setSavingRules] = useState(false);

  const [showTitles, setShowTitles] = useState(false);
  const [titleQuery, setTitleQuery] = useState("");
  const [titleTypeFilter, setTitleTypeFilter] = useState("All");
  const [pinBusyKey, setPinBusyKey] = useState(null);

  const [busyCategory, setBusyCategory] = useState(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewData, setPreviewData] = useState(null);
  const [previewRequest, setPreviewRequest] = useState(null);
  const [executingClean, setExecutingClean] = useState(false);

  const fetchOverview = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/storage/overview${forceRefresh ? "?refresh=1" : ""}`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setOverview(data);
      if (data?.settings) {
        setRules(data.settings);
      }
    } catch (err) {
      console.error("[StorageSense] Failed to load overview:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/storage/overview")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data) => {
        if (cancelled) return;
        setOverview(data);
        if (data?.settings) setRules(data.settings);
      })
      .catch((err) => {
        if (!cancelled) {
          console.error("[StorageSense] Failed to load overview:", err);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [developerMode]);

  const handleSaveRules = async (patch) => {
    if (!rules) return;
    const nextRules = { ...rules, ...patch };
    setRules(nextRules);
    setSavingRules(true);
    try {
      const data = await apiPost("/api/storage/settings", nextRules);
      if (data?.settings) setRules(data.settings);
    } catch (err) {
      swalError("Error", err?.message || "Failed to save Storage Sense rules.");
    } finally {
      setSavingRules(false);
    }
  };

  const openPreview = async (request) => {
    setPreviewRequest(request);
    setPreviewData(null);
    setPreviewLoading(true);
    setPreviewOpen(true);
    try {
      const data = await apiPost("/api/storage/preview", request);
      if (data?.error) {
        throw new Error(data.error);
      }
      setPreviewData(data);
    } catch (err) {
      setPreviewOpen(false);
      swalError("Preview Failed", err?.message || "Could not preview cleanup.");
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleConfirmClean = async () => {
    if (!previewRequest) return;
    setExecutingClean(true);
    try {
      const data = await apiPost("/api/storage/clean", {
        ...previewRequest,
        confirm: true,
      });
      if (data?.error) throw new Error(data.error);
      setPreviewOpen(false);
      const freedLabel = formatBytes(data?.freedBytes || 0);
      if (Array.isArray(data?.errors) && data.errors.length > 0) {
        swalError(
          "Cleanup Completed with Warnings",
          `Freed ${freedLabel} (${data.deletedCount || 0} items), ${data.errors.length} item(s) could not be removed.`,
        );
      } else {
        swalSuccess(
          "Cleanup Complete",
          `Freed ${freedLabel} (${data?.deletedCount || 0} item(s) removed).`,
        );
      }
      fetchOverview(true);
      if (typeof onRefreshCacheStats === "function") onRefreshCacheStats();
    } catch (err) {
      swalError("Cleanup Failed", err?.message || "Failed to clean storage.");
    } finally {
      setExecutingClean(false);
    }
  };

  const handleQuickCategoryClean = async (category, label, desc) => {
    if (category === "vacuumDb") {
      const ok = await swalConfirm(
        "Compact SQLite Database?",
        "Rebuilds database.db to reclaim unused pages. Blocked if downloads are active.",
        "Compact Now",
      );
      if (!ok) return;
      setBusyCategory(category);
      try {
        const data = await apiPost("/api/storage/clean", {
          mode: "category",
          categories: ["vacuumDb"],
          confirm: true,
        });
        if (data?.error) throw new Error(data.error);
        swalSuccess("Database Compacted", "SQLite VACUUM finished cleanly.");
        fetchOverview(true);
      } catch (err) {
        swalError("VACUUM Failed", err?.message || "Database busy or locked.");
      } finally {
        setBusyCategory(null);
      }
      return;
    }

    await openPreview({
      mode: "category",
      categories: [category],
      _label: label,
      _desc: desc,
    });
  };

  const handleTogglePin = async (item) => {
    const key = `${item.type}:${item.id}`;
    setPinBusyKey(key);
    try {
      const nextProtected = !item.protected;
      const data = await apiPost("/api/storage/pin", {
        type: item.type,
        id: item.id,
        protected: nextProtected,
      });
      if (data?.error) throw new Error(data.error);
      setOverview((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          titles: (prev.titles || []).map((t) =>
            t.type === item.type && t.id === item.id
              ? { ...t, protected: nextProtected }
              : t,
          ),
        };
      });
    } catch (err) {
      swalError("Error", err?.message || "Failed to update protection pin.");
    } finally {
      setPinBusyKey(null);
    }
  };

  const visibleCategories = useMemo(() => {
    const cats = overview?.categories || {};
    return CATEGORY_META.filter((m) => {
      if (m.dev && !developerMode) return false;
      const entry = cats[m.key];
      if (!entry) return false;
      if (m.key === "whisperModels" && entry.supported === false) return false;
      return true;
    }).map((m) => ({
      ...m,
      ...cats[m.key],
    }));
  }, [overview, developerMode]);

  const totalManagedBytes = overview?.totalManagedBytes || 0;

  const filteredTitles = useMemo(() => {
    const list = overview?.titles || [];
    const q = titleQuery.trim().toLowerCase();
    return list.filter((t) => {
      if (titleTypeFilter !== "All" && t.type !== titleTypeFilter) return false;
      if (!q) return true;
      return (
        String(t.title || "").toLowerCase().includes(q) ||
        String(t.folderName || "").toLowerCase().includes(q)
      );
    });
  }, [overview, titleQuery, titleTypeFilter]);

  const cats = overview?.categories || {};

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      {/* Header & Refresh */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "0.75rem",
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <HardDrive size={16} />
          <span style={{ fontWeight: 600 }}>
            Storage Sense{" "}
            <span style={{ fontWeight: 400, opacity: 0.7 }}>
              — {overview ? formatBytes(totalManagedBytes) : "Scanning..."} used
              by StrawVerse
            </span>
          </span>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => fetchOverview(true)}
          disabled={loading}
        >
          {loading ? (
            <Loader2 size={14} className="spin" />
          ) : (
            <RefreshCw size={14} />
          )}
          <span>Refresh</span>
        </Button>
      </div>

      {/* Volume Free Space */}
      {overview?.volumes?.length > 0 && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "0.5rem",
            fontSize: "0.8rem",
            opacity: 0.85,
          }}
        >
          {overview.volumes.map((vol) => (
            <div
              key={`${vol.mount}-${vol.roots?.[0] || ""}`}
              style={{
                padding: "0.3rem 0.65rem",
                borderRadius: "999px",
                background: "rgba(255,255,255,0.06)",
                border: "1px solid rgba(255,255,255,0.08)",
              }}
            >
              <strong>{vol.mount || "Disk"}:</strong>{" "}
              {vol.available && vol.freeBytes !== null && vol.totalBytes !== null
                ? `${formatBytes(vol.freeBytes)} free of ${formatBytes(vol.totalBytes)}`
                : "Space info unavailable"}
            </div>
          ))}
        </div>
      )}

      {/* Segmented Category Usage Bar */}
      {visibleCategories.length > 0 && (
        <div>
          <div
            style={{
              display: "flex",
              height: "10px",
              width: "100%",
              borderRadius: "999px",
              overflow: "hidden",
              background: "rgba(255,255,255,0.08)",
            }}
          >
            {visibleCategories.map((c) => {
              const pct =
                totalManagedBytes > 0
                  ? ((c.bytes || 0) / totalManagedBytes) * 100
                  : 0;
              if (pct <= 0) return null;
              return (
                <div
                  key={c.key}
                  title={`${c.label}: ${formatBytes(c.bytes)}`}
                  style={{
                    width: `${Math.max(pct, 1.2)}%`,
                    background: c.color,
                    transition: "width 200ms ease",
                  }}
                />
              );
            })}
          </div>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "0.6rem 1rem",
              marginTop: "0.55rem",
              fontSize: "0.78rem",
            }}
          >
            {visibleCategories.map((c) => (
              <div
                key={c.key}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.35rem",
                  opacity: 0.9,
                }}
              >
                <span
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: "50%",
                    background: c.color,
                    display: "inline-block",
                  }}
                />
                <span>{c.label}:</span>
                <strong>{formatBytes(c.bytes)}</strong>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Image Cache Limit & Quick Cleanup */}
      <div className="settings-row-item">
        <div className="settings-row-info">
          <div className="settings-row-label">Image Cache Size Limit</div>
          <div className="settings-row-hint">
            Maximum storage space allowed for external poster images. (Minimum 5
            GB)
          </div>
        </div>
        <div className="settings-row-control u-style-72">
          <input
            type="number"
            min={5}
            value={imageCacheSizeLimit}
            onChange={(e) => {
              const val = parseInt(e.target.value, 10);
              setImageCacheSizeLimit(isNaN(val) ? "" : val);
            }}
            onBlur={(e) => {
              const val = parseInt(e.target.value, 10);
              if (isNaN(val) || val < 5) {
                setImageCacheSizeLimit(5);
              }
            }}
            className="settings-text-input settings-number-input u-style-73"
          />
          <span className="u-style-74">GB</span>
        </div>
      </div>

      <div className="settings-row-item">
        <div className="settings-row-info">
          <div className="settings-row-label">Current Cache Usage</div>
          <div className="settings-row-hint">
            {cacheStats
              ? `${((Number(cacheStats.sizeInBytes) || 0) / (1024 * 1024)).toFixed(1)} MB (${Number(cacheStats.filesCount) || 0} files)`
              : cats.imageCache
                ? `${formatBytes(cats.imageCache.bytes)} (${cats.imageCache.fileCount || 0} files)`
                : "Calculating..."}
          </div>
        </div>
        <div className="settings-row-control">
          <Button
            type="button"
            variant="danger"
            size="sm"
            onClick={onClearCache}
            disabled={clearingCache}
          >
            {clearingCache ? (
              <Loader2 size={14} className="spin" />
            ) : (
              <Trash2 size={14} />
            )}
            <span>Clear Image Cache</span>
          </Button>
        </div>
      </div>

      <div className="settings-row-item">
        <div className="settings-row-info">
          <div className="settings-row-label">Temp & Partial Downloads</div>
          <div className="settings-row-hint">
            {cats.temp
              ? `${formatBytes(cats.temp.bytes)} (${cats.temp.fileCount || 0} files) — active queue items are skipped`
              : "Calculating..."}
          </div>
        </div>
        <div className="settings-row-control">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!cats.temp || cats.temp.fileCount === 0}
            onClick={() =>
              handleQuickCategoryClean(
                "temp",
                "Clear Temp & Partial Downloads",
                "Remove leftover .tmp/.part and staging files.",
              )
            }
          >
            <Trash2 size={14} />
            <span>Clean Temp</span>
          </Button>
        </div>
      </div>

      {/* Developer-Only Storage Tools */}
      {developerMode && (
        <div
          style={{
            marginTop: "0.25rem",
            padding: "0.85rem",
            borderRadius: "12px",
            background: "rgba(255,255,255,0.03)",
            border: "1px solid rgba(255,255,255,0.08)",
            display: "flex",
            flexDirection: "column",
            gap: "0.65rem",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.4rem",
              fontSize: "0.82rem",
              fontWeight: 600,
              opacity: 0.9,
            }}
          >
            <ShieldAlert size={14} />
            <span>Developer Storage Tools</span>
          </div>

          {cats.whisperModels?.supported && (
            <div className="settings-row-item" style={{ padding: "0.35rem 0" }}>
              <div className="settings-row-info">
                <div
                  className="settings-row-label"
                  style={{ display: "flex", alignItems: "center", gap: 6 }}
                >
                  <Mic size={13} /> Whisper / SubGenerator Models
                </div>
                <div className="settings-row-hint">
                  {formatBytes(cats.whisperModels.bytes)} (
                  {cats.whisperModels.fileCount || 0} files)
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={cats.whisperModels.fileCount === 0}
                onClick={() =>
                  handleQuickCategoryClean(
                    "whisperModels",
                    "Remove Whisper Models",
                    "Downloaded models will be re-fetched when needed.",
                  )
                }
              >
                <Trash2 size={13} /> <span>Remove</span>
              </Button>
            </div>
          )}

          {cats.enrichmentCache && (
            <div className="settings-row-item" style={{ padding: "0.35rem 0" }}>
              <div className="settings-row-info">
                <div
                  className="settings-row-label"
                  style={{ display: "flex", alignItems: "center", gap: 6 }}
                >
                  <Sparkles size={13} /> Enrichment Cache
                </div>
                <div className="settings-row-hint">
                  {formatBytes(cats.enrichmentCache.bytes)} (
                  {cats.enrichmentCache.fileCount || 0} entries)
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={cats.enrichmentCache.fileCount === 0}
                onClick={() =>
                  handleQuickCategoryClean(
                    "enrichmentCache",
                    "Clear Enrichment Cache",
                    "Clears cached trailers, credits, and metadata payloads.",
                  )
                }
              >
                <Trash2 size={13} /> <span>Clear</span>
              </Button>
            </div>
          )}

          {cats.logs && (
            <div className="settings-row-item" style={{ padding: "0.35rem 0" }}>
              <div className="settings-row-info">
                <div
                  className="settings-row-label"
                  style={{ display: "flex", alignItems: "center", gap: 6 }}
                >
                  <FileText size={13} /> App Logs
                </div>
                <div className="settings-row-hint">
                  {formatBytes(cats.logs.bytes)} ({cats.logs.fileCount || 0}{" "}
                  files) — active app.log is preserved
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={cats.logs.fileCount === 0}
                onClick={() =>
                  handleQuickCategoryClean(
                    "logs",
                    "Clear Archived Logs",
                    "Removes old and crash log files.",
                  )
                }
              >
                <Trash2 size={13} /> <span>Clear</span>
              </Button>
            </div>
          )}

          {cats.database && (
            <div className="settings-row-item" style={{ padding: "0.35rem 0" }}>
              <div className="settings-row-info">
                <div
                  className="settings-row-label"
                  style={{ display: "flex", alignItems: "center", gap: 6 }}
                >
                  <Database size={13} /> SQLite Database
                </div>
                <div className="settings-row-hint">
                  {formatBytes(cats.database.bytes)} (database.db + WAL)
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busyCategory === "vacuumDb"}
                onClick={() =>
                  handleQuickCategoryClean("vacuumDb", "Compact Database")
                }
              >
                {busyCategory === "vacuumDb" ? (
                  <Loader2 size={13} className="spin" />
                ) : (
                  <Database size={13} />
                )}
                <span>VACUUM</span>
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Expandable Per-Title Drill-Down */}
      <div
        style={{
          borderTop: "1px solid rgba(255,255,255,0.08)",
          paddingTop: "0.75rem",
        }}
      >
        <button
          type="button"
          onClick={() => setShowTitles((v) => !v)}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            width: "100%",
            background: "transparent",
            border: "none",
            color: "inherit",
            cursor: "pointer",
            padding: "0.25rem 0",
            fontSize: "0.9rem",
            fontWeight: 600,
          }}
        >
          <span>
            Downloaded Media ({overview?.titles?.length || 0} titles)
          </span>
          {showTitles ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {showTitles && (
          <div
            style={{
              marginTop: "0.65rem",
              display: "flex",
              flexDirection: "column",
              gap: "0.65rem",
            }}
          >
            <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
              <div
                style={{
                  position: "relative",
                  flex: "1 1 180px",
                  display: "flex",
                  alignItems: "center",
                }}
              >
                <Search
                  size={14}
                  style={{ position: "absolute", left: 10, opacity: 0.6 }}
                />
                <input
                  type="text"
                  value={titleQuery}
                  onChange={(e) => setTitleQuery(e.target.value)}
                  placeholder="Search downloaded titles..."
                  className="settings-text-input"
                  style={{ width: "100%", paddingLeft: "2rem" }}
                />
              </div>
              <Dropdown
                value={titleTypeFilter}
                onChange={setTitleTypeFilter}
                options={[
                  { value: "All", label: "All Types" },
                  { value: "Anime", label: "Anime" },
                  { value: "Movies", label: "Movies & TV" },
                  { value: "Manga", label: "Manga" },
                ]}
              />
            </div>

            {filteredTitles.length === 0 ? (
              <div style={{ fontSize: "0.82rem", opacity: 0.65 }}>
                No downloaded titles match the current filter.
              </div>
            ) : (
              <div
                style={{
                  maxHeight: "300px",
                  overflowY: "auto",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.4rem",
                }}
              >
                {filteredTitles.map((item) => {
                  const key = `${item.type}:${item.id}`;
                  return (
                    <div
                      key={key}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "0.5rem",
                        padding: "0.5rem 0.65rem",
                        borderRadius: "8px",
                        background: "rgba(255,255,255,0.04)",
                        border: "1px solid rgba(255,255,255,0.06)",
                      }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div
                          style={{
                            fontWeight: 500,
                            fontSize: "0.86rem",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {item.title}
                        </div>
                        <div style={{ fontSize: "0.75rem", opacity: 0.7 }}>
                          {item.type} · {formatBytes(item.bytes)} ·{" "}
                          {item.itemCount}{" "}
                          {item.type === "Manga" ? "ch." : "ep."}
                          {item.watchedItemCount > 0
                            ? ` (${item.watchedItemCount} done)`
                            : ""}
                        </div>
                      </div>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "0.35rem",
                        }}
                      >
                        <Button
                          type="button"
                          variant={item.protected ? "secondary" : "ghost"}
                          size="sm"
                          disabled={pinBusyKey === key}
                          title={
                            item.protected
                              ? "Protected from auto-cleanup (click to unpin)"
                              : "Protect from auto-cleanup"
                          }
                          onClick={() => handleTogglePin(item)}
                        >
                          {item.protected ? (
                            <Pin size={13} />
                          ) : (
                            <PinOff size={13} />
                          )}
                        </Button>
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          title="Delete local files"
                          onClick={() =>
                            openPreview({
                              mode: "titles",
                              titles: [{ type: item.type, id: item.id }],
                            })
                          }
                        >
                          <Trash2 size={13} />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Automatic Cleanup Rules */}
      {rules && (
        <div
          style={{
            borderTop: "1px solid rgba(255,255,255,0.08)",
            paddingTop: "0.75rem",
            display: "flex",
            flexDirection: "column",
            gap: "0.25rem",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "0.5rem",
              marginBottom: "0.25rem",
              flexWrap: "wrap",
            }}
          >
            <span style={{ fontSize: "0.9rem", fontWeight: 600 }}>
              Automatic Cleanup Rules
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={savingRules}
              onClick={() => openPreview({ mode: "rules" })}
            >
              <PlayCircle size={14} />
              <span>Preview & Run Now</span>
            </Button>
          </div>

          <SettingsRow
            label="Auto-Purge Stale Temp Files"
            desc="Automatically remove abandoned .tmp/.part and staging files older than the age limit."
          >
            <Switch
              checked={Boolean(rules.autoPurgeTemp)}
              onCheckedChange={(v) => handleSaveRules({ autoPurgeTemp: v })}
            />
          </SettingsRow>
          {rules.autoPurgeTemp && (
            <SettingsRow
              label="Temp File Max Age"
              desc="Wait this many hours before purging temp files (1–720)."
            >
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={rules.tempMaxAgeHours}
                  onChange={(e) =>
                    setRules((r) => ({
                      ...r,
                      tempMaxAgeHours: e.target.value,
                    }))
                  }
                  onBlur={(e) =>
                    handleSaveRules({
                      tempMaxAgeHours: parseInt(e.target.value, 10) || 24,
                    })
                  }
                  className="settings-text-input settings-number-input u-style-73"
                />
                <span className="u-style-74">hours</span>
              </div>
            </SettingsRow>
          )}

          <SettingsRow
            label="Auto-Delete Watched / Read Media"
            desc="Automatically remove local episodes/chapters marked completed after N days. Pinned titles are skipped."
          >
            <Switch
              checked={Boolean(rules.autoDeleteWatched)}
              onCheckedChange={(v) => handleSaveRules({ autoDeleteWatched: v })}
            />
          </SettingsRow>
          {rules.autoDeleteWatched && (
            <>
              <SettingsRow
                label="Delete After"
                desc="Days after completion before local file is eligible (1–365)."
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={rules.watchedMaxAgeDays}
                    onChange={(e) =>
                      setRules((r) => ({
                        ...r,
                        watchedMaxAgeDays: e.target.value,
                      }))
                    }
                    onBlur={(e) =>
                      handleSaveRules({
                        watchedMaxAgeDays: parseInt(e.target.value, 10) || 14,
                      })
                    }
                    className="settings-text-input settings-number-input u-style-73"
                  />
                  <span className="u-style-74">days</span>
                </div>
              </SettingsRow>
              <SettingsRow
                label="Keep Latest Completed"
                desc="Always keep the most recent N completed episodes/chapters per title (0–100)."
              >
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={rules.keepLatestWatched}
                  onChange={(e) =>
                    setRules((r) => ({
                      ...r,
                      keepLatestWatched: e.target.value,
                    }))
                  }
                  onBlur={(e) =>
                    handleSaveRules({
                      keepLatestWatched: parseInt(e.target.value, 10) || 0,
                    })
                  }
                  className="settings-text-input settings-number-input u-style-73"
                />
              </SettingsRow>
            </>
          )}

          <SettingsRow
            label="Low-Disk-Space Guard"
            desc="Monitor free disk space before downloads and trigger an alert or safe cleanup."
          >
            <Switch
              checked={Boolean(rules.lowDiskGuardEnabled)}
              onCheckedChange={(v) =>
                handleSaveRules({ lowDiskGuardEnabled: v })
              }
            />
          </SettingsRow>
          {rules.lowDiskGuardEnabled && (
            <>
              <SettingsRow
                label="Low-Space Threshold"
                desc="Trigger guard when free disk space drops below this value (1–500 GB)."
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={rules.lowDiskThresholdGb}
                    onChange={(e) =>
                      setRules((r) => ({
                        ...r,
                        lowDiskThresholdGb: e.target.value,
                      }))
                    }
                    onBlur={(e) =>
                      handleSaveRules({
                        lowDiskThresholdGb: parseInt(e.target.value, 10) || 5,
                      })
                    }
                    className="settings-text-input settings-number-input u-style-73"
                  />
                  <span className="u-style-74">GB</span>
                </div>
              </SettingsRow>
              <SettingsRow
                label="Low-Space Action"
                desc="Choose how StrawVerse responds when disk space is below the threshold."
              >
                <Dropdown
                  value={rules.lowDiskAction}
                  onChange={(v) => handleSaveRules({ lowDiskAction: v })}
                  options={[
                    { value: "warn_only", label: "Warn only" },
                    {
                      value: "warn_and_clean_safe",
                      label: "Warn & clean safe caches",
                    },
                    {
                      value: "warn_and_pause_downloads",
                      label: "Warn & pause downloads",
                    },
                  ]}
                />
              </SettingsRow>
            </>
          )}

          {rules.lastAutoRunAt && (
            <div style={{ fontSize: "0.75rem", opacity: 0.65, marginTop: 4 }}>
              Last auto-run: {new Date(rules.lastAutoRunAt).toLocaleString()} —{" "}
              {formatBytes(rules.lastAutoRunFreedBytes)} freed
            </div>
          )}
        </div>
      )}

      {/* Dry-Run Preview Modal */}
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent style={{ maxWidth: "560px" }}>
          <DialogTitle>Cleanup Preview</DialogTitle>
          <DialogDescription>
            Review the exact items that will be permanently deleted. Active
            downloads and pinned titles are skipped.
          </DialogDescription>

          {previewLoading ? (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "1.25rem 0",
              }}
            >
              <Loader2 size={16} className="spin" />
              <span>Calculating reclaimable space...</span>
            </div>
          ) : previewData ? (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "0.75rem",
                marginTop: "0.5rem",
              }}
            >
              <div style={{ fontSize: "0.9rem" }}>
                <strong>{previewData.itemCount}</strong> item(s) ·{" "}
                <strong>{formatBytes(previewData.totalBytes)}</strong> to free
                {previewData.skippedActiveCount > 0 && (
                  <span style={{ opacity: 0.75 }}>
                    {" "}
                    ({previewData.skippedActiveCount} skipped — active)
                  </span>
                )}
              </div>

              {previewData.warnings?.length > 0 && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 6,
                    fontSize: "0.8rem",
                    color: "#f59e0b",
                  }}
                >
                  <AlertTriangle size={14} style={{ marginTop: 2 }} />
                  <span>{previewData.warnings.join(" ")}</span>
                </div>
              )}

              {previewData.items?.length > 0 ? (
                <div
                  style={{
                    maxHeight: "240px",
                    overflowY: "auto",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.35rem",
                    paddingRight: "0.25rem",
                  }}
                >
                  {previewData.items.map((it, idx) => (
                    <div
                      key={`${it.path}-${idx}`}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        gap: "0.75rem",
                        fontSize: "0.8rem",
                        padding: "0.35rem 0.5rem",
                        borderRadius: "6px",
                        background: "rgba(255,255,255,0.04)",
                      }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div
                          style={{
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                            fontWeight: 500,
                          }}
                        >
                          {it.label}
                        </div>
                        <div style={{ opacity: 0.65, fontSize: "0.72rem" }}>
                          {it.reason}
                        </div>
                      </div>
                      <span style={{ whiteSpace: "nowrap", opacity: 0.9 }}>
                        {formatBytes(it.bytes)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ fontSize: "0.85rem", opacity: 0.7 }}>
                  Nothing eligible for cleanup right now.
                </div>
              )}

              <div
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                  gap: "0.5rem",
                  marginTop: "0.5rem",
                }}
              >
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setPreviewOpen(false)}
                  disabled={executingClean}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  disabled={
                    executingClean || (previewData.items?.length || 0) === 0
                  }
                  onClick={handleConfirmClean}
                >
                  {executingClean ? (
                    <Loader2 size={14} className="spin" />
                  ) : (
                    <Trash2 size={14} />
                  )}
                  <span>Delete Permanently</span>
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
