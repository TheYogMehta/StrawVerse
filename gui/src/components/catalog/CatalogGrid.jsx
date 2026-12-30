import { useState, useEffect } from "react";
import {
  Download,
  Film,
  Eye,
  CheckCircle,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Loader2,
  X,
  Bookmark,
  SearchX,
  EyeOff,
} from "lucide-react";
import { ToastSurface } from "../ui/toast";
import { Button } from "../ui/button";

const getProxiedImageUrl = (url, item) => {
  if (!url) return "/images/image-404.png";
  if (
    url.startsWith("/api/image") ||
    url.startsWith("data:") ||
    url.startsWith("file://") ||
    url.startsWith("/images/")
  ) {
    return url;
  }
  let query = `url=${encodeURIComponent(url)}`;
  const malid = item?.malid || item?.MalID || item?.id;
  if (malid && !isNaN(parseInt(malid, 10))) {
    query += `&malid=${malid}`;
  }
  if (item?.title) {
    query += `&title=${encodeURIComponent(item.title)}`;
  }
  return `/api/image?${query}`;
};

const getCardReleaseYear = (item) => {
  if (!item || typeof item !== "object") return null;
  const candidates = [
    item.releaseYear,
    item.year,
    item.released,
    item.releaseDate,
    item.release_date,
    item.first_air_date,
    item.aired,
  ];
  for (const val of candidates) {
    if (val === null || val === undefined) continue;
    const match = String(val).match(/\b(19\d{2}|20\d{2})\b/);
    if (match) return match[1];
  }
  if (typeof item.title === "string") {
    const titleMatch = item.title.match(/\(\s*(19\d{2}|20\d{2})\s*\)\s*$/);
    if (titleMatch) return titleMatch[1];
  }
  return null;
};

export default function CatalogGrid({
  loading,
  data,
  type,
  provider,
  activeFilters,
  searchQuery,
  infiniteScroll,
  infiniteLoading,
  currentPage,
  loadedPageStart,
  topSentinelRef,
  sentinelRef,
  canReorder: propCanReorder,
  draggedIndex,
  dragOverIndex,
  handleDragStart,
  handleDragOver,
  handleDragLeave,
  handleDrop,
  handleDragEnd,
  handleTouchStart,
  handleTouchMove,
  handleTouchEnd,
  handleMediaClick,
  handlePageChange,
  handleRemoveFromLibrary,
  getItemTagInfo,
  onOpenTagModal,
  onToggleHidden,
  isHiddenView = false,
}) {
  const [loadingStatusText, setLoadingStatusText] = useState("");
  const [pageInput, setPageInput] = useState(String(currentPage || 1));
  const [compactLongTitles, setCompactLongTitles] = useState(() =>
    typeof document !== "undefined"
      ? document.documentElement.getAttribute("data-compact-long-titles") ===
        "true"
      : false,
  );

  useEffect(() => {
    const onCompactChange = (e) => {
      if (typeof e?.detail?.enabled === "boolean") {
        setCompactLongTitles(e.detail.enabled);
      } else {
        setCompactLongTitles(
          document.documentElement.getAttribute("data-compact-long-titles") ===
            "true",
        );
      }
    };
    window.addEventListener(
      "strawverse-compact-titles-change",
      onCompactChange,
    );
    return () =>
      window.removeEventListener(
        "strawverse-compact-titles-change",
        onCompactChange,
      );
  }, []);

  const getDisplayTitle = (rawTitle) => {
    const t = String(rawTitle || "");
    if (!compactLongTitles || t.length <= 32) return t;
    const colonIdx = t.indexOf(":");
    if (colonIdx > 0) {
      return t.slice(0, colonIdx).trim();
    }
    return t;
  };

  useEffect(() => {
    setPageInput(String(currentPage || 1));
  }, [currentPage]);

  const handleJumpSubmit = (e) => {
    e.preventDefault();
    const pageNum = parseInt(pageInput, 10);
    if (!isNaN(pageNum) && handlePageChange) {
      const maxPages = data?.totalPages || 9999;
      const targetPage = Math.max(1, Math.min(maxPages, pageNum));
      setPageInput(String(targetPage));
      if (targetPage !== currentPage) {
        handlePageChange(targetPage);
      }
    } else {
      setPageInput(String(currentPage || 1));
    }
  };

  const canReorder =
    propCanReorder !== undefined
      ? propCanReorder
      : provider === "local" && (!searchQuery || !searchQuery.trim());

  useEffect(() => {
    if (window.sharedStateAPI && window.sharedStateAPI.on) {
      const unsub = window.sharedStateAPI.on(
        "catalog-loading-status",
        (payload) => {
          setLoadingStatusText(payload?.text || "");
        },
      );
      return () => {
        if (typeof unsub === "function") unsub();
      };
    }
  }, []);

  if (loading) {
    return (
      <div className="loading-center-panel">
        <img src="/images/loading.gif" alt="loading" className="u-style-17" />
        <p className="u-style-18">
          {loadingStatusText || "Fetching collection..."}
        </p>
      </div>
    );
  }

  if (data?.results?.length === 0) {
    return (
      <div className="empty-center-panel">
        <SearchX size={36} className="u-style-24" />
        <h3>
          {provider === "local" ? "Empty Collection" : "No results found"}
        </h3>
        <p className="u-style-25">
          {provider === "local"
            ? activeFilters.tag
              ? `No items found tagged with "${activeFilters.tag}".`
              : `Your local ${type.toLowerCase()} library is empty.`
            : activeFilters?.downloadStatus === "downloaded"
              ? `No downloaded ${type.toLowerCase()} found on this page.`
              : activeFilters?.downloadStatus === "not_downloaded" ||
                  activeFilters?.downloadStatus === "nondownloaded"
                ? `All ${type.toLowerCase()} on this page are already downloaded.`
                : searchQuery.trim().length > 0
                  ? "Try checking your spelling or using different search terms."
                  : "Try changing your selected filters."}
        </p>
      </div>
    );
  }

  const renderCardImage = (item) => (
    <div className="img-container discover-toast-image">
      <img
        src={getProxiedImageUrl(
          item.mal_image || item.image || item.scraper_image,
          item,
        )}
        alt={item.title}
        className="media-img"
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={(e) => {
          e.target.onerror = null;
          e.target.src = "/images/image-404.png";
        }}
      />

      <div className="card-top-actions">
        {(() => {
          const tagInfo = getItemTagInfo ? getItemTagInfo(item) : null;
          const tags = tagInfo?.tags || [];
          const isTagged = tags.length > 0;

          return (
            <Button
              variant="glass"
              size="sm"
              glass={{
                radius: 10,
                blur: 1,
                refraction: 45,
                bezel: 10,
                contentClassName:
                  "!px-2 !py-0 !gap-0 h-full flex items-center justify-center",
              }}
              className={`card-tag-btn card-liqui-btn ${isTagged ? "is-tagged" : ""}`}
              title={
                isTagged
                  ? `Tagged: ${tags.join(", ")} (Click to edit tag)`
                  : "Add tag to Library"
              }
              onClick={(e) => {
                e.stopPropagation();
                if (onOpenTagModal) onOpenTagModal(e, item);
              }}
            >
              <Bookmark className="bookmark-icon" />
            </Button>
          );
        })()}

        {provider !== "local" && onToggleHidden && (
          <Button
            variant="glass"
            size="sm"
            glass={{
              radius: 10,
              blur: 1,
              refraction: 45,
              bezel: 10,
              contentClassName:
                "!px-2 !py-0 !gap-0 h-full flex items-center justify-center",
            }}
            className="card-tag-btn card-liqui-btn"
            title={isHiddenView ? "Unhide from Filters" : "Hide from Filters"}
            onClick={(e) => {
              e.stopPropagation();
              onToggleHidden(item);
            }}
          >
            {isHiddenView ? <Eye /> : <EyeOff />}
          </Button>
        )}

        {provider === "local" && handleRemoveFromLibrary && (
          <Button
            variant="glass"
            size="sm"
            glass={{
              radius: 10,
              blur: 1,
              refraction: 45,
              bezel: 10,
              contentClassName:
                "!px-2 !py-0 !gap-0 h-full flex items-center justify-center",
            }}
            className="card-remove-btn card-liqui-btn"
            title="Remove from Library"
            onClick={(e) => {
              e.stopPropagation();
              handleRemoveFromLibrary(item);
            }}
          >
            <X />
          </Button>
        )}
      </div>

      {/* Indicator badges for downloaded, schedule, watched progress, or completed */}
      <div className="card-badges-container">
        {item.Downloaded &&
          item.Downloaded.length > 0 &&
          (() => {
            const isSingleMovieCard =
              type === "Movies" &&
              (item.isSingleMovie === true ||
                (item.isSingleMovie !== false &&
                  String(item.type || "").toLowerCase() === "movie" &&
                  item.Downloaded.length === 1));
            const unit = type === "Manga" ? "Chs" : "Eps";
            const have = item.Downloaded.length;
            const total = Number(item.totalEpisodes) || 0;
            const allDownloaded = total > 0 && have >= total;
            return (
              <div
                className="indicator-badge"
                title={
                  allDownloaded
                    ? `All ${total} ${unit.toLowerCase()} downloaded`
                    : total > 0
                      ? `${have} of ${total} ${unit.toLowerCase()} downloaded`
                      : `${have} ${unit.toLowerCase()} downloaded`
                }
              >
                {allDownloaded ? (
                  <CheckCircle size={12} className="u-style-16" />
                ) : (
                  <Download size={12} className="u-style-16" />
                )}
                {isSingleMovieCard
                  ? "Movie"
                  : total > 0
                    ? `${Math.min(have, total)}/${total} ${unit}`
                    : `${have} ${unit}`}
              </div>
            );
          })()}

        {item.nextEpisodeIn && (
          <div
            className="indicator-badge schedule-badge"
            title="Next release countdown"
          >
            <Film size={12} className="u-style-16" />
            {item.nextEpisodeIn}
          </div>
        )}

        {(() => {
          const isSingleMovieCard =
            type === "Movies" &&
            (item.isSingleMovie === true ||
              String(item.type || "").toLowerCase() === "movie");

          if (item.isCompleted || item.malStatus === "completed") {
            return (
              <div
                className="indicator-badge completed-badge"
                title={
                  isSingleMovieCard
                    ? "Watched"
                    : `Completed${
                        item.watched
                          ? ` (${type === "Manga" ? "Ch " : "Ep "}${item.watched}${item.totalEpisodes ? `/${item.totalEpisodes}` : ""})`
                          : ""
                      }`
                }
              >
                <CheckCircle size={12} className="u-style-16" />
                {isSingleMovieCard
                  ? "Watched"
                  : `Completed${
                      item.watched > 0
                        ? ` (${item.totalEpisodes > 0 ? `${item.watched}/${item.totalEpisodes}` : `${type === "Manga" ? "Ch " : "Ep "}${item.watched}`})`
                        : ""
                    }`}
              </div>
            );
          }
          if (
            item.watched !== undefined &&
            item.watched !== null &&
            item.watched > 0
          ) {
            return (
              <div
                className="indicator-badge watched-badge"
                title={
                  isSingleMovieCard
                    ? "In Progress"
                    : `${type === "Manga" ? "Read" : "Watched"}: ${type === "Manga" ? "Ch " : "Ep "}${item.watched}${item.totalEpisodes ? `/${item.totalEpisodes}` : ""}`
                }
              >
                {type === "Manga" ? (
                  <BookOpen size={12} className="u-style-16" />
                ) : (
                  <Eye size={12} className="u-style-16" />
                )}
                {isSingleMovieCard
                  ? "In Progress"
                  : item.totalEpisodes > 0
                    ? `${item.watched}/${item.totalEpisodes}`
                    : `${type === "Manga" ? "Ch " : "Ep "}${item.watched}`}
              </div>
            );
          }
          return null;
        })()}
      </div>
    </div>
  );

  return (
    <div className="content-container">
      {infiniteScroll && loadedPageStart > 1 && (
        <div
          ref={topSentinelRef}
          className="infinite-sentinel-top"
          style={{ height: "1px" }}
        />
      )}
      <div className="content-grid">
        {data.results.map((item, index) => (
          <div
            key={item.id}
            data-index={index}
            draggable={canReorder}
            onDragStart={
              canReorder
                ? (e) => handleDragStart && handleDragStart(e, index)
                : undefined
            }
            onDragOver={
              canReorder
                ? (e) => handleDragOver && handleDragOver(e, index)
                : undefined
            }
            onDragLeave={
              canReorder
                ? (e) => handleDragLeave && handleDragLeave(e, index)
                : undefined
            }
            onDrop={
              canReorder ? (e) => handleDrop && handleDrop(e, index) : undefined
            }
            onDragEnd={canReorder ? handleDragEnd : undefined}
            onTouchStart={
              canReorder
                ? (e) => handleTouchStart && handleTouchStart(e, index)
                : undefined
            }
            onTouchMove={canReorder ? handleTouchMove : undefined}
            onTouchEnd={canReorder ? handleTouchEnd : undefined}
            onClick={() => handleMediaClick(item)}
            className={`media-card discover-toast-card ${canReorder ? "is-reorderable" : ""} ${canReorder && draggedIndex === index ? "is-dragging" : ""} ${canReorder && dragOverIndex === index ? "is-drag-over" : ""}`}
            title={
              canReorder
                ? "Hold & drag to reorder title"
                : compactLongTitles
                  ? item.title
                  : undefined
            }
          >
            <ToastSurface className="discover-toast-surface">
              {renderCardImage(item)}
              <div className="discover-toast-header">
                <h4
                  className="card-title discover-toast-title"
                  title={item.title}
                >
                  {getDisplayTitle(item.title)}
                </h4>
              </div>
            </ToastSurface>
          </div>
        ))}
      </div>

      {/* Infinite scroll sentinel */}
      {infiniteScroll && (
        <div ref={sentinelRef} className="infinite-sentinel">
          {infiniteLoading && (
            <div className="infinite-loading-indicator">
              <Loader2 size={22} className="infinite-spin" />
              <span>{loadingStatusText || "Loading more..."}</span>
            </div>
          )}
          {!infiniteLoading &&
            !data.hasNextPage &&
            currentPage >= (data.totalPages || 1) &&
            data.results.length > 0 && (
              <div className="infinite-end-label">You've reached the end</div>
            )}
        </div>
      )}

      {/* Pagination */}
      {!infiniteScroll &&
        (data.totalPages > 1 || data.hasNextPage || currentPage > 1) && (
          <div className="pagination-container">
            <button
              onClick={() => handlePageChange(1)}
              disabled={currentPage <= 1}
              className="btn-page"
              title="First Page"
            >
              <ChevronsLeft size={16} />
            </button>
            <button
              onClick={() => handlePageChange(currentPage - 1)}
              disabled={currentPage <= 1}
              className="btn-page"
              title="Previous Page"
            >
              <ChevronLeft size={16} />
            </button>

            <form onSubmit={handleJumpSubmit} className="pagination-jump-form">
              <span className="pagination-label">Page</span>
              <input
                type="number"
                min="1"
                max={data.totalPages || 9999}
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                onBlur={() => setPageInput(String(currentPage || 1))}
                className="pagination-jump-input"
                aria-label="Jump to page number"
              />
              {data.totalPages > 0 && (
                <span className="pagination-total">of {data.totalPages}</span>
              )}
              <button
                type="submit"
                className="btn-page-go"
                title="Jump to page"
              >
                Go
              </button>
            </form>

            <button
              onClick={() => handlePageChange(currentPage + 1)}
              disabled={
                data.totalPages > 0
                  ? !data.hasNextPage && currentPage >= data.totalPages
                  : !data.hasNextPage
              }
              className="btn-page"
              title="Next Page"
            >
              <ChevronRight size={16} />
            </button>
            {data.totalPages > 1 && (
              <button
                onClick={() => handlePageChange(data.totalPages)}
                disabled={currentPage >= data.totalPages}
                className="btn-page"
                title="Last Page"
              >
                <ChevronsRight size={16} />
              </button>
            )}
          </div>
        )}
    </div>
  );
}
