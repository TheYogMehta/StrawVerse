import { useState, useEffect, useRef } from "react";
import { X, ChevronDown, Loader2, Search } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToastSurface } from "@/components/ui/toast";

function scoreTitleMatch(candidateTitle, targetQuery) {
  const norm = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const a = norm(candidateTitle);
  const b = norm(targetQuery);
  if (!a || !b) return 0;
  if (a === b) return 100;
  if (a.startsWith(b) || b.startsWith(a)) return 85;
  if (a.includes(b) || b.includes(a)) return 70;
  const wordsA = new Set(a.split(" ").filter((w) => w.length > 1));
  const wordsB = b.split(" ").filter((w) => w.length > 1);
  if (wordsB.length === 0) return 0;
  let hits = 0;
  for (const w of wordsB) {
    if (wordsA.has(w)) hits++;
  }
  return Math.round((hits / wordsB.length) * 60);
}

/**
 * Modal for searching a title across user-selectable installed providers.
 * Used when clicking unmapped metadata items that have no direct provider ID.
 */
export default function ProviderSearchModal({
  open,
  initialTitle = "",
  mediaType = "Anime",
  onClose,
  onSelectResult,
}) {
  const [title, setTitle] = useState(initialTitle);
  const [loading, setLoading] = useState(false);
  const [completed, setCompleted] = useState(0);
  const [total, setTotal] = useState(0);
  const [allProviders, setAllProviders] = useState([]);
  const [selectedProviders, setSelectedProviders] = useState([]);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [errors, setErrors] = useState([]);
  const [results, setResults] = useState([]);
  const seqRef = useRef(0);

  const runSearch = async (query, itemMediaType, providersToSearch) => {
    if (
      !query ||
      !Array.isArray(providersToSearch) ||
      providersToSearch.length === 0
    ) {
      return;
    }
    const seq = ++seqRef.current;
    setLoading(true);
    setHasSearched(false);
    setErrors([]);
    setCompleted(0);
    setTotal(providersToSearch.length);
    setResults([]);

    const collected = [];
    const collectedErrors = [];
    let completedCount = 0;

    await Promise.allSettled(
      providersToSearch.map(async (prov) => {
        try {
          const res = await fetch(
            `/api/search-all/${itemMediaType}?query=${encodeURIComponent(query)}&provider=${encodeURIComponent(prov)}`,
          );
          const data = res.ok ? await res.json() : {};
          if (Array.isArray(data?.results)) {
            collected.push(...data.results);
          }
          if (Array.isArray(data?.errors)) {
            collectedErrors.push(...data.errors);
          }
        } catch (err) {
          collectedErrors.push({
            provider: prov,
            error: err?.message || "Failed",
          });
        } finally {
          completedCount += 1;
          if (seq === seqRef.current) {
            setCompleted(completedCount);
          }
        }
      }),
    );

    if (seq !== seqRef.current) return;

    const sorted = collected
      .map((r) => ({ ...r, _score: scoreTitleMatch(r.title, query) }))
      .sort((a, b) => b._score - a._score);

    setLoading(false);
    setHasSearched(true);
    setErrors(collectedErrors);
    setCompleted(providersToSearch.length);
    setResults(sorted);
  };

  useEffect(() => {
    if (!open) return;
    const seq = ++seqRef.current;
    setTitle(initialTitle);
    setDropdownOpen(false);
    setHasSearched(false);
    setErrors([]);
    setResults([]);
    setLoading(true);

    (async () => {
      try {
        const listRes = await fetch(`/api/search-all/${mediaType}?listOnly=1`);
        const listData = listRes.ok ? await listRes.json() : {};
        const all = Array.isArray(listData?.providers)
          ? listData.providers
          : [];
        const saved = Array.isArray(listData?.selectedProviders)
          ? listData.selectedProviders
          : [];
        if (seq !== seqRef.current) return;

        setAllProviders(all);
        setSelectedProviders(saved);

        const toSearch = saved.length > 0 ? saved : all.slice(0, 1);
        if (initialTitle.trim() && toSearch.length > 0) {
          await runSearch(initialTitle.trim(), mediaType, toSearch);
        } else {
          setLoading(false);
        }
      } catch (_) {
        if (seq === seqRef.current) {
          setLoading(false);
        }
      }
    })();
  }, [open, initialTitle, mediaType]);

  const toggleProvider = (prov) => {
    setSelectedProviders((prev) => {
      const exists = prev.includes(prov);
      const next = exists ? prev.filter((p) => p !== prov) : [...prev, prov];
      fetch(`/api/search-all/${mediaType}/prefs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ selectedProviders: next }),
      }).catch(() => {});
      return next;
    });
  };

  if (!open) return null;

  const triggerSearch = () => {
    const trimmed = title.trim();
    if (!trimmed) return;
    const targets =
      selectedProviders.length > 0 ? selectedProviders : allProviders;
    setDropdownOpen(false);
    runSearch(trimmed, mediaType, targets);
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <DialogContent className="max-w-3xl max-h-[85vh] flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <DialogTitle className="m3-title-large">
            Search {mediaType} Providers
          </DialogTitle>
          <button
            type="button"
            className="rounded-full p-1.5 text-[var(--lq-text-dim)] hover:bg-[var(--lq-highlight)] hover:text-[var(--lq-text)]"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        <div className="mal-modal-search-bar flex items-center gap-2" style={{ position: "relative" }}>
          <Input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") triggerSearch();
            }}
            className="flex-1"
            placeholder={`Search ${mediaType}...`}
          />

          <div style={{ position: "relative" }}>
            <Button
              type="button"
              variant="glass"
              size="sm"
              onClick={() => setDropdownOpen((o) => !o)}
              className="whitespace-nowrap"
            >
              <span>
                Providers ({selectedProviders.length}/{allProviders.length})
              </span>
              <ChevronDown size={14} />
            </Button>

            {dropdownOpen && (
              <div
                className="custom-dropdown-menu"
                style={{
                  right: 0,
                  left: "auto",
                  minWidth: "200px",
                  maxHeight: "240px",
                  overflowY: "auto",
                  zIndex: 50,
                }}
              >
                {allProviders.map((prov) => {
                  const checked = selectedProviders.includes(prov);
                  return (
                    <label
                      key={prov}
                      className="custom-dropdown-item"
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        cursor: "pointer",
                        padding: "7px 10px",
                      }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleProvider(prov)}
                      />
                      <span style={{ flex: 1 }}>{prov.split("/").pop()}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <Button
            type="button"
            variant="glass"
            size="sm"
            onClick={triggerSearch}
            disabled={loading}
            aria-label="Search"
            title="Search"
            className="shrink-0"
          >
            <Search size={16} />
          </Button>
        </div>

        <div className="mal-modal-results-container mt-3 max-h-[60vh] overflow-y-auto overflow-x-hidden pr-1">
          {loading ? (
            <div className="mal-modal-status">
              <Loader2 size={24} className="spin" />
              <span>
                Searching in {completed} / {total} installed {mediaType}{" "}
                extensions...
              </span>
            </div>
          ) : results.length > 0 ? (
            <ul className="mal-modal-results-list">
              {results.map((res, idx) => (
                <li
                  key={`${res.provider}-${res.id}-${idx}`}
                  onClick={() => {
                    onClose();
                    if (onSelectResult) onSelectResult(res);
                  }}
                >
                  <ToastSurface
                    glass={{ radius: 14, blur: 1, refraction: 45, bezel: 12 }}
                    className="w-full cursor-pointer transition-colors duration-150 hover:brightness-110"
                  >
                    <div className="flex w-full items-center gap-4 px-4 py-3">
                      <img
                        src={res.image || "/images/image-404.png"}
                        alt={res.title}
                        className="mal-modal-result-image"
                        onError={(e) => {
                          e.target.src = "/images/image-404.png";
                        }}
                      />
                      <div className="mal-modal-result-info">
                        <div className="mal-modal-result-title">{res.title}</div>
                        <div className="mal-modal-result-meta">
                          <span
                            style={{
                              padding: "2px 6px",
                              borderRadius: "4px",
                              background: "rgba(255,255,255,0.08)",
                              fontWeight: 600,
                            }}
                          >
                            {res.providerLabel || res.provider}
                          </span>
                          {res.type && <span>{res.type}</span>}
                        </div>
                      </div>
                    </div>
                  </ToastSurface>
                </li>
              ))}
            </ul>
          ) : hasSearched ? (
            <div
              className="mal-modal-status"
              style={{ flexDirection: "column", gap: "6px" }}
            >
              <span>
                No results found across selected {mediaType} providers.
              </span>
              {errors?.length > 0 && (
                <span style={{ fontSize: "0.75rem", opacity: 0.7 }}>
                  Failed:{" "}
                  {errors
                    .map((e) => `${e.provider.split("/").pop()} (${e.error})`)
                    .join(", ")}
                </span>
              )}
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
