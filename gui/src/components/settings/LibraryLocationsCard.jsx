import { useState, useEffect } from "react";
import { FolderOpen, Plus, Trash2 } from "lucide-react";
import Dropdown from "../common/Dropdown";
import { isMobileApp } from "../../utils/nativeBridge";
import { isReservedTag } from "../../utils/common";
import { swalSuccess, swalError } from "../../utils/swal";

export default function LibraryLocationsCard({ onTagsUpdated }) {
  const [sources, setSources] = useState([]);
  const [mediaType, setMediaType] = useState("Anime");
  const [folderPath, setFolderPath] = useState("");
  const [availableTags, setAvailableTags] = useState([]);
  const [selectedTag, setSelectedTag] = useState("");
  const [customTagInput, setCustomTagInput] = useState("");
  const [busy, setBusy] = useState(false);

  const fetchSources = async () => {
    try {
      const res = await fetch("/api/library/folder-sources");
      if (res.ok) {
        const data = await res.json();
        setSources(Array.isArray(data.sources) ? data.sources : []);
      }
    } catch (_) {}
  };

  const fetchTagsForType = async (type) => {
    try {
      const res = await fetch(
        `/api/local/tags?type=${encodeURIComponent(type)}`,
      );
      if (res.ok) {
        const data = await res.json();
        const raw = Array.isArray(data.tags) ? data.tags : data;
        const names = (Array.isArray(raw) ? raw : [])
          .map((t) => (typeof t === "string" ? t : t?.name))
          .filter((name) => name && !isReservedTag(name, type));
        setAvailableTags(names);
        setSelectedTag((prev) =>
          names.includes(prev) ? prev : names[0] || "",
        );
      }
    } catch (_) {
      setAvailableTags([]);
    }
  };

  useEffect(() => {
    fetchSources();
  }, []);

  useEffect(() => {
    fetchTagsForType(mediaType);
  }, [mediaType]);

  const handleBrowse = async () => {
    if (window.sharedStateAPI?.selectDirectory && !isMobileApp()) {
      try {
        const result = await window.sharedStateAPI.selectDirectory(folderPath);
        if (result?.success && result.path) {
          setFolderPath(result.path);
        }
      } catch (e) {
        swalError("Browse Failed", e.message);
      }
    }
  };

  const handleAdd = async () => {
    const finalTag = (
      selectedTag === "__custom__" || availableTags.length === 0
        ? customTagInput
        : selectedTag
    ).trim();
    if (!folderPath.trim()) {
      swalError("Missing Path", "Please enter or browse a folder path.");
      return;
    }
    if (!finalTag) {
      swalError("Missing Tag", "Please select or enter a custom tag.");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/library/folder-sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          path: folderPath.trim(),
          mediaType,
          tag: finalTag,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to add location");
      setSources(Array.isArray(data.sources) ? data.sources : []);
      setFolderPath("");
      setCustomTagInput("");
      await fetchTagsForType(mediaType);
      onTagsUpdated?.();
      swalSuccess(
        "Location Added",
        `Items in this folder will now appear under "${finalTag}".`,
      );
    } catch (e) {
      swalError("Add Location Failed", e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id) => {
    setBusy(true);
    try {
      const res = await fetch(
        `/api/library/folder-sources/${encodeURIComponent(id)}`,
        { method: "DELETE" },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to remove location");
      setSources(Array.isArray(data.sources) ? data.sources : []);
    } catch (e) {
      swalError("Remove Failed", e.message);
    } finally {
      setBusy(false);
    }
  };

  const showCustomTagInput =
    availableTags.length === 0 || selectedTag === "__custom__";

  return (
    <div
      className="settings-section glass-panel"
      style={{ marginTop: 20, padding: 20 }}
    >
      <h2 className="settings-section-title" style={{ marginBottom: 6 }}>
        Custom Library Locations
      </h2>
      <p className="settings-row-hint" style={{ marginBottom: 16 }}>
        Add extra folders (like Jellyfin) and map each folder to a custom tag.
        Items inside will only appear under that selected tag.
      </p>

      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 10,
          alignItems: "center",
          marginBottom: 16,
        }}
      >
        <Dropdown
          value={mediaType}
          onChange={setMediaType}
          options={[
            { value: "Anime", label: "Anime" },
            { value: "Manga", label: "Manga" },
            { value: "Movies", label: "Movies & Series" },
          ]}
          minWidth={155}
        />

        <div
          style={{
            display: "flex",
            flex: 1,
            minWidth: 220,
            gap: 6,
            alignItems: "center",
          }}
        >
          <input
            type="text"
            className="settings-text-input"
            value={folderPath}
            onChange={(e) => setFolderPath(e.target.value)}
            placeholder="Folder path (e.g. /mnt/media/Anime)"
            style={{ flex: 1 }}
          />
          {!isMobileApp() && (
            <button
              type="button"
              onClick={handleBrowse}
              className="settings-market-btn"
              title="Browse folder"
            >
              <FolderOpen size={14} />
              <span>Browse</span>
            </button>
          )}
        </div>

        {availableTags.length > 0 && (
          <Dropdown
            value={selectedTag || "__custom__"}
            onChange={setSelectedTag}
            options={[
              ...availableTags.map((t) => ({ value: t, label: t })),
              { value: "__custom__", label: "+ New Custom Tag..." },
            ]}
            minWidth={170}
          />
        )}

        {showCustomTagInput && (
          <input
            type="text"
            className="settings-text-input"
            value={customTagInput}
            onChange={(e) => setCustomTagInput(e.target.value)}
            placeholder="Target custom tag"
            style={{ width: 170 }}
          />
        )}

        <button
          type="button"
          disabled={busy}
          onClick={handleAdd}
          className="settings-connect-link u-style-81"
          style={{ border: "none", cursor: "pointer", padding: "8px 14px" }}
        >
          <Plus size={15} />
          <span>Add Location</span>
        </button>
      </div>

      {sources.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {sources.map((src) => (
            <div
              key={src.id}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                padding: "10px 12px",
                borderRadius: 8,
                background: "rgba(255,255,255,0.04)",
                border: "1px solid var(--border, rgba(255,255,255,0.1))",
              }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div
                  style={{
                    fontWeight: 600,
                    fontSize: 13,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {src.path}
                </div>
                <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  {src.mediaType === "Movies"
                    ? "Movies & Series"
                    : src.mediaType}{" "}
                  &bull; Tag: <strong>{src.tag}</strong>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleDelete(src.id)}
                className="tag-delete-btn"
                title="Remove library location"
              >
                <Trash2 size={15} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
