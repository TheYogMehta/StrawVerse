/* eslint-disable react-hooks/exhaustive-deps, no-unused-vars */
import { useState, useEffect, useRef } from "react";
import {
  Loader2,
  Trash2,
  X,
  HardDrive,
  RefreshCw,
  Pause,
  Play,
  Zap,
  AlertTriangle,
  Gauge,
  Clock,
} from "lucide-react";
import { apiPost } from "../utils/common";
import { useSubgenItems } from "../utils/subgen";
import SubtitleProgress from "./subgenerator/SubtitleProgress";
import { Button } from "@/components/ui/button";
import "./css/DownloadsTracker.css";

function extractTasks(data) {
  if (!data) return [];
  if (Array.isArray(data.activeTasks) && data.activeTasks.length > 0) {
    return data.activeTasks;
  }
  if (
    data.epid ||
    (data.caption &&
      data.caption !== "Nothing in progress" &&
      data.caption !== "Preparing next episode...")
  ) {
    return [
      {
        caption: data.caption,
        totalSegments: data.totalSegments || 0,
        currentSegments: data.currentSegments || 0,
        epid: data.epid,
        id: data.id,
        malid: data.malid,
        EpNum: data.EpNum,
        Title: data.Title,
        Type: data.Type,
        concurrency: data.concurrency,
        lastTestedConcurrency: data.lastTestedConcurrency,
        downloadSpeed: data.downloadSpeed,
        eta: data.eta,
      },
    ];
  }
  return [];
}

export default function DownloadsTracker() {
  const [activeTasks, setActiveTasks] = useState([]);
  const subgenItems = useSubgenItems();
  const QUEUE_PAGE_SIZE = 30;
  const [queue, setQueue] = useState([]);
  const [visibleLimit, setVisibleLimit] = useState(QUEUE_PAGE_SIZE);
  const loadMoreRef = useRef(null);
  const [loading, setLoading] = useState(true);
  const [isPaused, setIsPaused] = useState(false);
  const [retryCountdown, setRetryCountdown] = useState(null);

  const fetchDownloads = async () => {
    try {
      const data = await apiPost("/downloads");
      updateStates(data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const updateStates = (data) => {
    setActiveTasks(extractTasks(data));
    setQueue(data.queue || []);
    if (data.isPaused !== undefined) {
      setIsPaused(!!data.isPaused);
    }
  };

  useEffect(() => {
    fetchDownloads();

    // Listen to real-time Capacitor IPC download events
    let unsubDownloadLogger = null;
    if (window.sharedStateAPI && window.sharedStateAPI.on) {
      unsubDownloadLogger = window.sharedStateAPI.on(
        "download-logger",
        (data) => {
          const incomingTasks = extractTasks(data);

          setActiveTasks((prevTasks) => {
            return incomingTasks.map((task) => {
              const prev = prevTasks.find((t) => t.epid === task.epid);
              return {
                ...task,
                id: task.id ?? prev?.id,
                malid: task.malid ?? prev?.malid,
                EpNum: task.EpNum ?? prev?.EpNum,
                Title: task.Title ?? prev?.Title,
                Type: task.Type ?? prev?.Type,
                concurrency: task.concurrency ?? prev?.concurrency,
                lastTestedConcurrency:
                  task.lastTestedConcurrency ?? prev?.lastTestedConcurrency,
                downloadSpeed: task.downloadSpeed ?? prev?.downloadSpeed,
                eta: task.eta ?? prev?.eta,
              };
            });
          });

          if (data.queue) {
            const activeEpids = new Set(incomingTasks.map((t) => t.epid));
            setQueue(
              data.queue.filter((item) => item && !activeEpids.has(item.epid)),
            );
          }
          if (data.isPaused !== undefined) {
            setIsPaused(!!data.isPaused);
          }
        },
      );
    }
    return () => {
      if (typeof unsubDownloadLogger === "function") {
        unsubDownloadLogger();
      }
    };
  }, []);

  useEffect(() => {
    if (queue.length <= visibleLimit) return;
    const el = loadMoreRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleLimit((prev) =>
            Math.min(prev + QUEUE_PAGE_SIZE, queue.length),
          );
        }
      },
      { rootMargin: "200px" },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [queue.length, visibleLimit]);

  useEffect(() => {
    const rawCaption = activeTasks[0]?.caption || "";
    const retryMatch = rawCaption.match(/Retrying in (\d+)s/i);

    if (retryMatch) {
      const initialSeconds = parseInt(retryMatch[1], 10);
      setRetryCountdown(initialSeconds);

      const interval = setInterval(() => {
        setRetryCountdown((prev) => {
          if (prev === null || prev <= 1) {
            clearInterval(interval);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);

      return () => clearInterval(interval);
    } else {
      setRetryCountdown(null);
    }
  }, [activeTasks[0]?.caption]);

  const handleTogglePause = async () => {
    try {
      const endpoint = isPaused
        ? "/api/download/resume"
        : "/api/download/pause";
      const data = await apiPost(endpoint);
      if (data.isPaused !== undefined) {
        setIsPaused(data.isPaused);
      }
      fetchDownloads();
    } catch (err) {
      console.error(err);
    }
  };

  const handleRemoveItem = async (epid) => {
    try {
      await apiPost("/api/download/remove", { AnimeEpId: epid });
      fetchDownloads();
    } catch (err) {
      console.error(err);
    }
  };

  const handleClearQueue = async () => {
    try {
      await apiPost("/api/download/remove", {});
      fetchDownloads();
    } catch (err) {
      console.error(err);
    }
  };

  const activeEpids = new Set(activeTasks.map((task) => String(task.epid)));
  const completedDownloadItems = subgenItems.filter(
    (item) =>
      item.downloadState === "completed" && !activeEpids.has(item.epid),
  );
  const activeSubtitleItems = completedDownloadItems.filter(
    (item) =>
      !["done", "fallback_used", "failed"].includes(item.subGen?.phase),
  );
  const historySubtitleItems = completedDownloadItems.filter((item) =>
    ["done", "failed"].includes(item.subGen?.phase),
  );

  return (
    <div className="downloads-tracker-container">
      <div className="catalog-sticky-top">
        <header className="tracker-header">
          <div className="tracker-title-group">
            <h1 className="u-style-26 tracker-main-title">Downloads</h1>
          </div>

          <div className="header-actions">
            <Button
              type="button"
              variant={isPaused ? "accent" : "glass"}
              size="sm"
              onClick={handleTogglePause}
            >
              {isPaused ? <Play size={15} /> : <Pause size={15} />}
              <span>{isPaused ? "Resume Queue" : "Pause Queue"}</span>
            </Button>

            <Button
              type="button"
              variant="glass"
              size="sm"
              onClick={fetchDownloads}
            >
              <RefreshCw size={15} />
              <span>Refresh</span>
            </Button>

            {(activeTasks.length > 0 || queue.length > 0) && (
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={handleClearQueue}
              >
                <Trash2 size={15} />
                <span>Clear Queue</span>
              </Button>
            )}
          </div>
        </header>
      </div>

      {/* Active Downloading Progress */}
      {activeTasks.length > 0 ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          {activeTasks.map((activeTask) => {
            const progressPct = activeTask.totalSegments
              ? Math.floor(
                  (activeTask.currentSegments / activeTask.totalSegments) * 100,
                )
              : 0;
            const rawCaption = activeTask.caption || "";
            let mainTitle;
            let subStatus = null;

            const errorMatch = rawCaption.match(
              /(Download error on segment[\s\S]+|Error downloading[\s\S]+|Retrying in[\s\S]+|Rate limit[\s\S]+)/i,
            );
            if (errorMatch && errorMatch.index > 0) {
              mainTitle = rawCaption.substring(0, errorMatch.index).trim();
              subStatus = errorMatch[0].trim();
            } else {
              mainTitle = rawCaption.trim();
            }

            if (subStatus && /^[^\w]+$/.test(subStatus)) {
              subStatus = null;
            }

            mainTitle = mainTitle
              .replace(/\(\s*(\d+p)\s*\(([^)]+)\)\s*\)/i, "($1 • $2)")
              .replace(/\s+\)/g, ")")
              .replace(/\(\s+/g, "(");

            const activeSeason =
              activeTask.season !== undefined && activeTask.season !== null
                ? activeTask.season
                : (() => {
                    const sMatch = String(activeTask.epid || "").match(
                      /tv:[^:]+:(\d+):\d+/,
                    );
                    return sMatch ? sMatch[1] : null;
                  })();

            if (
              activeSeason !== null &&
              activeSeason !== undefined &&
              !mainTitle.includes(`S${activeSeason}`) &&
              !mainTitle.includes(`Season ${activeSeason}`)
            ) {
              mainTitle = mainTitle.replace(
                /(Downloading\s+)(EP\s+\d+|Episode\s+\d+|CHP\s+\d+)/i,
                `$1S${activeSeason} $2`,
              );
            }

            return (
              <div key={activeTask.epid} className="active-panel glass-panel">
                <div className="active-header">
                  <div className="active-title-block">
                    <div className="active-title-row">
                      {isPaused ? (
                        <Pause size={16} color="var(--warning, #f59e0b)" />
                      ) : (
                        <Loader2
                          size={16}
                          className="spin"
                          color="var(--accent)"
                        />
                      )}
                      <span className="active-caption">
                        {isPaused ? `[PAUSED] ${mainTitle}` : mainTitle}
                      </span>
                    </div>
                    {subStatus && (
                      <div className="active-substatus">
                        {retryCountdown !== null
                          ? subStatus.replace(
                              /Retrying in \d+s/i,
                              `Retrying in ${retryCountdown}s`,
                            )
                          : subStatus}
                      </div>
                    )}
                  </div>
                  <span className="active-percentage">{progressPct}%</span>
                </div>

                <div className="progress-bg">
                  <div
                    className={`progress-fill ${isPaused ? "paused-fill" : ""}`}
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <SubtitleProgress
                  item={subgenItems.find(
                    (item) => item.epid === String(activeTask.epid),
                  )}
                />

                <div className="active-footer">
                  <div className="active-footer-left">
                    <span>
                      {activeTask.totalSegments > 1
                        ? `Downloaded ${activeTask.currentSegments} of ${activeTask.totalSegments} segments`
                        : "Resolving stream links..."}
                    </span>
                    {activeTask.concurrency && (
                      <span className="badge-concurrent">
                        <Zap size={11} /> {activeTask.concurrency} Threads
                      </span>
                    )}
                    {activeTask.downloadSpeed && (
                      <span className="badge-speed">
                        <Gauge size={11} /> {activeTask.downloadSpeed}
                      </span>
                    )}
                    {activeTask.eta && (
                      <span className="badge-eta">
                        <Clock size={11} /> {activeTask.eta}
                      </span>
                    )}
                    {subStatus && activeTask.lastTestedConcurrency && (
                      <span className="badge-warning">
                        <AlertTriangle size={11} /> Last tested:{" "}
                        {activeTask.lastTestedConcurrency} concurrent
                      </span>
                    )}
                  </div>
                  <button
                    onClick={() => handleRemoveItem(activeTask.epid)}
                    className="btn-cancel-dl"
                  >
                    Cancel Download
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="idle-panel glass-panel">
          <div className="idle-icon-box">
            <HardDrive size={28} />
          </div>
          <h3 className="idle-title">
            {isPaused ? "Queue is Paused" : "No Active Downloads"}
          </h3>
          <p className="idle-subtitle">
            {isPaused
              ? "Click Resume Queue to continue downloading."
              : "Downloads added from Discovery will appear here."}
          </p>
        </div>
      )}

      {activeSubtitleItems.length > 0 && (
        <section className="queue-section">
          <h2 className="queue-title">
            Subtitles ({activeSubtitleItems.length})
          </h2>
          <div className="queue-list">
            {activeSubtitleItems.map((item) => (
              <div key={item.epid} className="active-panel glass-panel">
                <div className="active-header">
                  <span className="active-caption">
                    {item.season != null ? `S${item.season} ` : ""}
                    {item.epNum !== "" ? `EP ${item.epNum} ` : ""}
                    {item.title}
                  </span>
                  <span className="active-percentage">{item.downloadPct}%</span>
                </div>
                <div className="progress-bg">
                  <div
                    className="progress-fill"
                    style={{ width: `${item.downloadPct}%` }}
                  />
                </div>
                <SubtitleProgress item={item} />
              </div>
            ))}
          </div>
        </section>
      )}

      {historySubtitleItems.length > 0 && (
        <section className="queue-section">
          <h2 className="queue-title">
            History ({historySubtitleItems.length})
          </h2>
          <div className="queue-list">
            {historySubtitleItems.map((item) => (
              <div key={item.epid} className="active-panel glass-panel">
                <div className="active-header">
                  <span className="active-caption">
                    {item.season != null ? `S${item.season} ` : ""}
                    {item.epNum !== "" ? `EP ${item.epNum} ` : ""}
                    {item.title}
                  </span>
                  <span className="active-percentage">{item.downloadPct}%</span>
                </div>
                <div className="progress-bg">
                  <div
                    className="progress-fill"
                    style={{ width: `${item.downloadPct}%` }}
                  />
                </div>
                <SubtitleProgress item={item} />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Queue items list */}
      {!loading && queue.length === 0 ? null : (
        <div className="queue-section">
          <h2 className="queue-title">Upcoming Queue ({queue.length})</h2>

          {loading ? (
            <div className="loading-center">
              <Loader2 size={36} className="spin" color="var(--accent)" />
            </div>
          ) : (
            <div className="queue-list">
              {queue
                .filter(Boolean)
                .slice(0, visibleLimit)
                .map((item, idx) => {
                  const qualStr = item.config?.quality
                    ? ` ( ${item.config.quality} )`
                    : "";
                  const itemSeason =
                    item.season !== undefined && item.season !== null
                      ? item.season
                      : item.config?.season !== undefined &&
                          item.config?.season !== null
                        ? item.config.season
                        : (() => {
                            const sMatch = String(item.epid || "").match(
                              /tv:[^:]+:(\d+):\d+/,
                            );
                            return sMatch ? sMatch[1] : null;
                          })();
                  const seasonPrefix =
                    itemSeason !== null && itemSeason !== undefined
                      ? `S${itemSeason} `
                      : "";
                  const isItemSingleMovie = Boolean(
                    item.isSingleMovie || item.config?.isSingleMovie,
                  );
                  const displayTitle = isItemSingleMovie
                    ? `Movie ${item.Title}${qualStr}`
                    : item.Type === "Anime" || item.Type === "Movies"
                      ? `${seasonPrefix}EP ${item.EpNum} ${item.Title}${qualStr}`
                      : `CHP ${item.EpNum} ${item.Title}${qualStr}`;
                  const isItemCooling =
                    item.caption &&
                    (item.caption.includes("Retrying in") ||
                      item.caption.includes("Rate limited"));
                  return (
                    <div
                      key={item.epid || idx}
                      className="queue-card glass-panel"
                    >
                      <div className="queue-item-info">
                        <span className="queue-title-text">{displayTitle}</span>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "8px",
                            marginTop: "2px",
                          }}
                        >
                          <span className="queue-meta">
                            {isItemSingleMovie
                              ? "MOVIE"
                              : String(item.Type || "Media").toUpperCase()}
                          </span>
                          {isItemCooling && (
                            <span
                              className="badge-warning"
                              style={{ fontSize: "10px", padding: "1px 6px" }}
                            >
                              <AlertTriangle size={10} /> Cooldown (Retrying
                              soon)
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        onClick={() => handleRemoveItem(item.epid)}
                        className="btn-remove-item"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  );
                })}
              {queue.length > visibleLimit && (
                <div
                  ref={loadMoreRef}
                  style={{
                    height: "24px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: "12px",
                    opacity: 0.6,
                  }}
                >
                  Loading more ({queue.length - visibleLimit} remaining)...
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
