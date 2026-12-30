import { useState, useEffect, useRef, lazy, Suspense } from "react";
import { Loader2 } from "lucide-react";
import Sidebar from "./components/Sidebar";
import Catalog from "./components/Catalog";
import WatchTogether from "./components/WatchTogether";
import LocalSubWarningModal from "./components/subgenerator/LocalSubWarningModal";
import { playOnAndroid } from "./utils/nativePlayer";

import { DesignSystemProvider } from "./design-system/themes/ThemeProvider";
import { Button } from "./components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogActions,
} from "./components/ui/dialog";
import { GlassCard } from "./components/custom/GlassCard";
const InfoView = lazy(() => import("./components/InfoView"));
const VideoPlayer = lazy(() => import("./components/VideoPlayer"));
const MangaReader = lazy(() => import("./components/MangaReader"));
const DownloadsTracker = lazy(() => import("./components/DownloadsTracker"));
const ScheduleView = lazy(() => import("./components/ScheduleView"));
const LogsView = lazy(() => import("./components/LogsView"));
const SettingsView = lazy(() => import("./components/settings/SettingsView"));
const Marketplace = lazy(() => import("./components/Marketplace"));
const SubGenerator = lazy(() => import("./components/SubGenerator"));
const MissingExtensionsModal = lazy(
  () => import("./components/settings/MissingExtensionsModal"),
);

const ViewLoading = () => (
  <div
    style={{
      display: "flex",
      justifyContent: "center",
      alignItems: "center",
      height: "100%",
      width: "100%",
      minHeight: "50vh",
    }}
  >
    <Loader2
      size={36}
      className="spin"
      style={{ color: "var(--accent, #6366f1)" }}
    />
  </div>
);

import { applyThemeVars, startView } from "./utils/common";

export default function App() {
  const [history, setHistory] = useState(() => [startView()]);
  const [contentType, setContentType] = useState("Anime");
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [malLoggedIn, setMalLoggedIn] = useState(false);
  const [developerMode, setDeveloperMode] = useState(false);
  const [whatsNewData, setWhatsNewData] = useState(null);
  const [whatsNewVersion, setWhatsNewVersion] = useState("");
  const [whatsNewDate, setWhatsNewDate] = useState("");
  const [toasts, setToasts] = useState([]);
  const [infoSortOrder, setInfoSortOrder] = useState(null);
  const [activePlayerParams, setActivePlayerParams] = useState(null);
  const [showWatchTogether, setShowWatchTogether] = useState(false);
  const [playerKey, setPlayerKey] = useState(0);
  const [reloadCounter, setReloadCounter] = useState(0);

  const showToast = (title, body, icon) => {
    const id = `${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    setToasts((prev) => {
      const trimmed = prev.length >= 4 ? prev.slice(prev.length - 3) : prev;
      return [...trimmed, { id, title, body, icon, fadeOut: false }];
    });
    setTimeout(() => {
      setToasts((prev) =>
        prev.map((t) => (t.id === id ? { ...t, fadeOut: true } : t)),
      );
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 300);
    }, 5000);
  };

  const removeToast = (id) => {
    setToasts((prev) =>
      prev.map((t) => (t.id === id ? { ...t, fadeOut: true } : t)),
    );
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 300);
  };

  const [missingExtensions, setMissingExtensions] = useState([]);
  const [extensionUpdateCount, setExtensionUpdateCount] = useState(0);
  const [missingBannerDismissed, setMissingBannerDismissed] = useState(false);
  const [showMissingExtsModal, setShowMissingExtsModal] = useState(false);
  const [watchPrompt, setWatchPrompt] = useState(null);
  const promptedWatchRef = useRef(new Set());
  const watchPromptTimerRef = useRef(null);

  const current = history[history.length - 1] || {
    view: "home",
    params: {},
  };

  const cancelObsoleteNativeRequests = () => {
    window.sharedStateAPI?.cancelNativeRequests?.().catch(() => {});
  };

  const navigateTo = (view, params = {}) => {
    cancelObsoleteNativeRequests();
    setHistory((prev) => [...prev, { view, params }]);
  };

  const navigateBack = () => {
    if (history.length > 1) {
      cancelObsoleteNativeRequests();
      setHistory((prev) => prev.slice(0, prev.length - 1));
    }
  };

  const handleCloseWhatsNew = () => {
    setWhatsNewData(null);
  };

  const parseInlineMarkdown = (text) => {
    if (!text) return "";

    // Check for keyboard shortcut pattern: "Key Name: Description"
    const shortcutRegex = /^([^:]+):\s*(.*)$/;
    const shortcutMatch = text.match(shortcutRegex);
    if (shortcutMatch) {
      const keysPart = shortcutMatch[1].trim();
      const descPart = shortcutMatch[2].trim();

      const isShortcut =
        /^[a-zA-Z0-9\s+/→←↑↓`&,|-]+$/.test(keysPart) &&
        keysPart.length < 45 &&
        !keysPart.includes("  ") &&
        !/^(http|https|fix|add|implement|split|update|remove|rebranded|re-added|select|choose|join|join\s+our)/i.test(
          keysPart,
        );

      if (isShortcut) {
        const tokens = keysPart.split(/(\s*\/\s*|\s+or\s+|\s*\+\s*|\s*,\s*)/g);
        const renderedKeys = tokens.map((token, index) => {
          const isSeparator = /^\s*(\/|or|\+|,)\s*$/.test(token);
          if (isSeparator) {
            return (
              <span key={index} className="kbd-separator u-style-1">
                {token}
              </span>
            );
          }
          const cleanKey = token.replace(/`/g, "").trim();
          if (!cleanKey) return null;
          return (
            <kbd key={index} className="changelog-kbd u-style-2">
              {cleanKey}
            </kbd>
          );
        });

        return (
          <span className="changelog-shortcut-row u-style-3">
            <span className="changelog-keys-wrapper">{renderedKeys}</span>
            <span className="kbd-desc-separator u-style-4">:</span>
            <span className="changelog-desc">
              {parseInlineMarkdown(descPart)}
            </span>
          </span>
        );
      }
    }

    const emojiRegex =
      /[\u2700-\u27BF]|[\uE000-\uF8FF]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|[\u2011-\u26FF]|\uD83E[\uDC00-\uDFFF]/g;
    const clean = text.replace(emojiRegex, "").trim();

    const parts = [];
    let lastIndex = 0;
    const regex = /\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|`([^`]+)`/g;

    let match;
    while ((match = regex.exec(clean)) !== null) {
      const matchIndex = match.index;
      if (matchIndex > lastIndex) {
        parts.push(clean.substring(lastIndex, matchIndex));
      }

      if (match[1] && match[2]) {
        parts.push(
          <a
            key={`link-${matchIndex}`}
            href={match[2]}
            onClick={(e) => {
              e.preventDefault();
              const targetUrl = match[2];
              if (
                window.Capacitor &&
                window.Capacitor.Plugins &&
                window.Capacitor.Plugins.CloudflareBypass
              ) {
                window.Capacitor.Plugins.CloudflareBypass.openSystemBrowser({
                  url: targetUrl,
                }).catch(() => {
                  window.open(targetUrl, "_blank");
                });
              } else {
                window.open(targetUrl, "_blank");
              }
            }}
            target="_blank"
            rel="noopener noreferrer"
            className="u-style-5"
          >
            {match[1]}
          </a>,
        );
      } else if (match[3]) {
        parts.push(
          <strong key={`bold-${matchIndex}`} className="u-style-6">
            {match[3]}
          </strong>,
        );
      } else if (match[4]) {
        parts.push(
          <code key={`code-${matchIndex}`} className="u-style-7">
            {match[4]}
          </code>,
        );
      }

      lastIndex = regex.lastIndex;
    }

    if (lastIndex < clean.length) {
      parts.push(clean.substring(lastIndex));
    }

    return parts.length > 0 ? parts : clean;
  };

  const renderMarkdown = (md) => {
    if (!md) return null;
    const lines = md.split("\n");
    const elements = [];
    let currentList = [];
    let listKey = 0;
    const emojiRegex =
      /[\u2700-\u27BF]|[\uE000-\uF8FF]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|[\u2011-\u26FF]|\uD83E[\uDC00-\uDFFF]/g;

    lines.forEach((line, index) => {
      const trimmed = line.trim();
      if (trimmed.startsWith("###")) {
        if (currentList.length > 0) {
          elements.push(<ul key={`list-${listKey++}`}>{currentList}</ul>);
          currentList = [];
        }
        const title = trimmed.replace("###", "").trim();
        elements.push(
          <h3 key={index}>{title.replace(emojiRegex, "").trim()}</h3>,
        );
      } else if (trimmed.startsWith("##")) {
        if (currentList.length > 0) {
          elements.push(<ul key={`list-${listKey++}`}>{currentList}</ul>);
          currentList = [];
        }
        const title = trimmed.replace("##", "").trim();
        elements.push(
          <h2 key={index}>{title.replace(emojiRegex, "").trim()}</h2>,
        );
      } else if (trimmed.startsWith("-") || trimmed.startsWith("*")) {
        const cleanLine = trimmed.replace(/^[-*]\s*/, "");
        const isIndented = line.startsWith("  ") || line.startsWith("\t");
        currentList.push(
          <li key={index} className={isIndented ? "nested-li" : ""}>
            {parseInlineMarkdown(cleanLine)}
          </li>,
        );
      } else if (trimmed === "") {
        // ignore
      } else {
        if (currentList.length > 0) {
          elements.push(<ul key={`list-${listKey++}`}>{currentList}</ul>);
          currentList = [];
        }
        elements.push(<p key={index}>{parseInlineMarkdown(trimmed)}</p>);
      }
    });

    if (currentList.length > 0) {
      elements.push(<ul key={`list-${listKey++}`}>{currentList}</ul>);
    }

    return elements;
  };

  // Sync basic configurations and MAL connections from server
  const syncSettings = async () => {
    try {
      if (window.sharedStateAPI && window.sharedStateAPI.getSettings) {
        const settingsData = await window.sharedStateAPI.getSettings();
        setMalLoggedIn(settingsData.MalLoggedIn || false);
        setDeveloperMode(settingsData.settings?.developerMode);
        setInfoSortOrder(settingsData.settings?.infoSortOrder || null);
        if (settingsData.settings) {
          applyThemeVars(settingsData.settings);
        }
      }
    } catch (err) {
      console.error("Failed to sync app info:", err);
    }
  };

  useEffect(() => {
    syncSettings();
  }, [current.view]);

  useEffect(() => {
    if (window.sharedStateAPI && window.sharedStateAPI.checkWhatsNew) {
      window.sharedStateAPI
        .checkWhatsNew()
        .then((data) => {
          if (data && data.showWhatsNew) {
            setWhatsNewVersion(data.version || "");
            setWhatsNewDate(data.date || "");
            setWhatsNewData(data.changelog || "");
          }
        })
        .catch((err) => {
          console.error("Failed to check whats new info via IPC:", err);
        });
    }

    // Check for missing synced extensions on startup & after sync updates
    const checkMissingExtensions = () => {
      fetch("/api/cloud-sync/missing-extensions")
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (Array.isArray(data?.extensions)) {
            setMissingExtensions(data.extensions);
            if (data.extensions.length > 0) {
              setMissingBannerDismissed(false);
            }
          }
        })
        .catch(() => {});
    };

    const missingTimer = setTimeout(checkMissingExtensions, 3000);

    fetch("/api/extensions/available-updates")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (typeof data?.count === "number") {
          setExtensionUpdateCount(data.count);
        }
      })
      .catch(() => {});

    // Listen to MAL connection events from main thread
    const ipcUnsubs = [];
    if (window.sharedStateAPI && window.sharedStateAPI.on) {
      ipcUnsubs.push(
        window.sharedStateAPI.on("extension-updates-changed", (data) => {
          if (typeof data?.count === "number") {
            setExtensionUpdateCount(data.count);
          }
        }),
      );
      ipcUnsubs.push(
        window.sharedStateAPI.on("cloud-sync-missing-extensions", (data) => {
          if (Array.isArray(data?.extensions) && data.extensions.length > 0) {
            setMissingExtensions(data.extensions);
            setMissingBannerDismissed(false);
          }
        }),
      );
      ipcUnsubs.push(
        window.sharedStateAPI.on("cloud-sync-update", () => {
          checkMissingExtensions();
        }),
      );
      ipcUnsubs.push(
        window.sharedStateAPI.on("mal", (data) => {
          setMalLoggedIn(data?.LoggedIn || false);
        }),
      );
      ipcUnsubs.push(
        window.sharedStateAPI.on("mal-sync-notification", (data) => {
          showToast(data.title, data.body, data.icon);
        }),
      );
      ipcUnsubs.push(
        window.sharedStateAPI.on("download-error", (data) => {
          showToast(
            data.title || "Download Error",
            data.message || "Download failed",
            "error",
          );
        }),
      );
      ipcUnsubs.push(
        window.sharedStateAPI.on("download-logger", (data) => {
          if (
            window.Capacitor &&
            window.Capacitor.Plugins &&
            window.Capacitor.Plugins.CloudflareBypass &&
            window.Capacitor.Plugins.CloudflareBypass.updateDownloadNotification
          ) {
            window.Capacitor.Plugins.CloudflareBypass.updateDownloadNotification(
              {
                caption: data.caption || "",
                currentSegments: data.currentSegments || 0,
                totalSegments: data.totalSegments || 0,
                epid: data.epid || "",
                isPaused: !!data.isPaused,
              },
            ).catch(() => {});
          }
        }),
      );
      ipcUnsubs.push(
        window.sharedStateAPI.on("open-settings-tab", (data) => {
          const rawTab = data?.tab;
          const tab =
            rawTab === "subtitles" ||
            rawTab === "anime_manga" ||
            rawTab === "anime"
              ? "anime"
              : rawTab === "manga"
                ? "manga"
                : rawTab === "movies"
                  ? "movies"
                  : rawTab || "general";
          const scrollTo =
            data?.tab === "subtitles" || data?.scrollTo === "subtitles"
              ? "subtitle-customization"
              : data?.scrollTo || null;
          navigateTo("settings", { tab, scrollTo });
        }),
      );
      ipcUnsubs.push(
        window.sharedStateAPI.on("anime-id-updated", (data) => {
          if (!data?.oldId || !data?.newId) return;
          if (window.catalogCache) {
            delete window.catalogCache["Anime_local"];
            delete window.catalogCache["Manga_local"];
            delete window.catalogCache["Movies_local"];
            delete window.catalogCache["Anime_provider"];
            delete window.catalogCache["Manga_provider"];
            delete window.catalogCache["Movies_provider"];
            delete window.catalogCache["Anime_mal"];
            delete window.catalogCache["Manga_mal"];
            delete window.catalogCache["Movies_mal"];
          }
          setHistory((prev) =>
            prev.map((item) => {
              if (
                item.params &&
                String(item.params.id) === String(data.oldId)
              ) {
                return {
                  ...item,
                  params: {
                    ...item.params,
                    id: data.newId,
                  },
                };
              }
              return item;
            }),
          );
          setActivePlayerParams((prev) => {
            if (prev && String(prev.id) === String(data.oldId)) {
              return {
                ...prev,
                id: data.newId,
              };
            }
            return prev;
          });
        }),
      );
    }

    const onWatchPrompt = (ev) => {
      const detail = ev?.detail || {};
      const mType =
        detail.type === "Manga"
          ? "Manga"
          : detail.type === "Anime"
            ? "Anime"
            : null;
      const mId = detail.id ? String(detail.id) : "";
      if (!mType || !mId) return;
      const key = `${mType}:${mId}`;
      if (promptedWatchRef.current.has(key)) return;
      promptedWatchRef.current.add(key);

      const malidParam = detail.malid
        ? `&malid=${encodeURIComponent(String(detail.malid))}`
        : "";
      fetch(
        `/api/library/prompt-watch-status?type=${encodeURIComponent(mType)}&id=${encodeURIComponent(mId)}${malidParam}`,
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!data?.shouldPrompt) return;
          if (watchPromptTimerRef.current) {
            clearTimeout(watchPromptTimerRef.current);
          }
          setWatchPrompt({
            type: mType,
            id: mId,
            title: detail.title || data.title || mType,
            provider: detail.provider || "",
            malid: data.malid || detail.malid || "",
            anilistId: data.anilistId || detail.anilistId || "",
            mangabakaId: data.mangabakaId || detail.mangabakaId || "",
            trackersToAdd: Array.isArray(data.trackersToAdd)
              ? data.trackersToAdd
              : [],
            targetTag:
              data.targetTag || (mType === "Manga" ? "Reading" : "Watching"),
          });
          watchPromptTimerRef.current = setTimeout(() => {
            setWatchPrompt(null);
          }, 8000);
        })
        .catch(() => {});
    };

    window.addEventListener("strawverse-watch-prompt", onWatchPrompt);
    return () => {
      clearTimeout(missingTimer);
      if (watchPromptTimerRef.current)
        clearTimeout(watchPromptTimerRef.current);
      window.removeEventListener("strawverse-watch-prompt", onWatchPrompt);
      for (const unsub of ipcUnsubs) {
        if (typeof unsub === "function") unsub();
      }
    };
  }, []);

  useEffect(() => {
    if (!whatsNewData) return;

    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        handleCloseWhatsNew();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [whatsNewData]);

  // Android hardware back button handling
  const historyRef = useRef(history);
  const lastBackPressRef = useRef(0);
  const activePlayerRef = useRef(activePlayerParams);

  useEffect(() => {
    historyRef.current = history;
  }, [history]);

  useEffect(() => {
    activePlayerRef.current = activePlayerParams;
  }, [activePlayerParams]);

  useEffect(() => {
    let backListener = null;
    let appStateListener = null;

    const setupBackButton = async () => {
      try {
        const CapApp = window.Capacitor?.Plugins?.App;
        if (!CapApp) return;
        const appListener = await CapApp.addListener(
          "appStateChange",
          ({ isActive }) => {
            if (isActive) {
              window.refreshInfoViewProgress?.();
              window.refreshCatalogHistory?.();
            }
          },
        );
        if (cancelled) {
          appListener?.remove();
          return;
        }
        appStateListener = appListener;

        const bListener = await CapApp.addListener("backButton", () => {
          // If video player is open, close it first
          if (activePlayerRef.current) {
            setActivePlayerParams(null);
            window.refreshInfoViewProgress?.();
            window.refreshCatalogHistory?.();
            return;
          }

          if (historyRef.current.length > 1) {
            cancelObsoleteNativeRequests();
            setHistory((prev) => prev.slice(0, prev.length - 1));
          } else {
            const now = Date.now();
            if (now - lastBackPressRef.current < 2000) {
              CapApp.exitApp();
            } else {
              lastBackPressRef.current = now;
              showToast("Exit", "Press back again to exit");
            }
          }
        });
        if (cancelled) {
          bListener?.remove();
          return;
        }
        backListener = bListener;
      } catch (err) {
        console.error("Failed to setup back button handler:", err);
      }
    };

    let cancelled = false;
    setupBackButton();

    return () => {
      cancelled = true;
      if (backListener) {
        backListener.remove();
      }
      if (appStateListener) {
        appStateListener.remove();
      }
    };
  }, []);

  const renderActiveView = () => {
    switch (current.view) {
      case "home":
        return (
          <Catalog
            key={`home-${contentType}-${reloadCounter}`}
            type={contentType}
            provider="local"
            onTypeChange={setContentType}
            onSelectMedia={(
              id,
              prov,
              backText,
              autoPlay,
              targetNum,
              targetSeason,
              mediaItemType,
            ) => {
              const itemType =
                typeof id === "string" &&
                (id.startsWith("tv:") || id.startsWith("movie:"))
                  ? "Movies"
                  : mediaItemType === "Movies" ||
                      mediaItemType === "Manga" ||
                      mediaItemType === "Anime"
                    ? mediaItemType
                    : contentType;
              navigateTo("info", {
                id,
                type: itemType,
                provider:
                  prov || (itemType === "Movies" ? "provider" : "local"),
                backText,
                autoPlay,
                targetNum,
                targetSeason,
              });
            }}
          />
        );

      case "discover":
        return (
          <Catalog
            key={`discover-${contentType}-${reloadCounter}`}
            type={contentType}
            provider="provider"
            onTypeChange={setContentType}
            initialSearchQuery={current.params?.searchQuery || ""}
            onSelectMedia={(id, prov, backText, autoPlay) =>
              navigateTo("info", {
                id,
                type: contentType,
                provider: prov,
                backText,
                autoPlay,
              })
            }
          />
        );

      case "filters": {
        const isMovies = contentType === "Movies";
        return (
          <Catalog
            key={`filters-${contentType}-${reloadCounter}`}
            type={contentType}
            provider="mal"
            onTypeChange={setContentType}
            initialSearchQuery={current.params?.searchQuery || ""}
            malLoggedIn={malLoggedIn}
            onNavigate={navigateTo}
            onSelectMedia={(id, prov, backText, autoPlay) =>
              navigateTo("info", {
                id,
                type: contentType,
                provider: prov || (isMovies ? "tmdb" : "mal"),
                backText,
                autoPlay,
              })
            }
          />
        );
      }
      case "info":
        return (
          <InfoView
            key={`${current.params.id}-${playerKey}`}
            id={current.params.id}
            type={current.params.type}
            localMalProvider={current.params.provider}
            backText={current.params.backText}
            autoPlay={current.params.autoPlay}
            targetNum={current.params.targetNum}
            targetSeason={current.params.targetSeason}
            sortOrder={infoSortOrder}
            setSortOrder={setInfoSortOrder}
            onBack={navigateBack}
            title={current.params.title}
            onSearchFallback={(title) => {
              setHistory([
                { view: "discover", params: { searchQuery: title } },
              ]);
            }}
            onOpenMedia={(mediaParams) => {
              navigateTo("info", mediaParams);
            }}
            onIdChange={(oldId, newId) => {
              if (!oldId || !newId) return;
              setHistory((prev) =>
                prev.map((item) => {
                  if (item.params && String(item.params.id) === String(oldId)) {
                    return {
                      ...item,
                      params: {
                        ...item.params,
                        id: newId,
                      },
                    };
                  }
                  return item;
                }),
              );
              setActivePlayerParams((prev) => {
                if (prev && String(prev.id) === String(oldId)) {
                  return {
                    ...prev,
                    id: newId,
                  };
                }
                return prev;
              });
            }}
            onWatch={(
              animeId,
              epIdOrNum,
              isDownloaded,
              subdub,
              episodesList,
              downloadedEpisodes,
              animeTitle,
              provider,
              image,
              malid,
              season,
              isSingleMovie = false,
            ) => {
              setHistory((prev) =>
                prev.map((item, idx) => {
                  if (
                    idx === prev.length - 1 &&
                    item.view === "info" &&
                    item.params
                  ) {
                    return {
                      ...item,
                      params: {
                        ...item.params,
                        id: animeId,
                        autoPlay: false,
                      },
                    };
                  }
                  return item;
                }),
              );

              const isMovieItem =
                current.params.type === "Movies" ||
                (typeof animeId === "string" &&
                  (animeId.startsWith("tv:") ||
                    animeId.startsWith("movie:"))) ||
                (typeof epIdOrNum === "string" &&
                  (epIdOrNum.startsWith("tv:") ||
                    epIdOrNum.startsWith("movie:")));
              const detectedType = isMovieItem
                ? "Movies"
                : current.params.type || contentType;

              setActivePlayerParams({
                id: animeId,
                ep: epIdOrNum,
                isDownloaded,
                subdub,
                episodesList,
                downloadedEpisodes,
                animeTitle,
                provider,
                image,
                malid,
                type: detectedType,
                season: isSingleMovie ? null : season || 1,
                isSingleMovie: Boolean(isSingleMovie),
              });
            }}
            onRead={(
              mangaId,
              chapterIdOrNum,
              isDownloaded,
              chaptersList,
              downloadedChapters,
              mangaTitle,
              provider,
              image,
              malid,
            ) => {
              setHistory((prev) => {
                const next = [...prev];
                if (next.length > 0) {
                  const last = next[next.length - 1];
                  if (last.view === "info" && last.params) {
                    last.params = { ...last.params, autoPlay: false };
                  }
                }
                return [
                  ...next,
                  {
                    view: "read",
                    params: {
                      id: mangaId,
                      chapter: chapterIdOrNum,
                      isDownloaded,
                      chaptersList,
                      downloadedChapters,
                      mangaTitle,
                      provider,
                      image,
                      malid,
                    },
                  },
                ];
              });
            }}
          />
        );

      case "read":
        return (
          <MangaReader
            id={current.params.id}
            mangaTitle={current.params.mangaTitle || ""}
            chapterNumOrId={current.params.chapter}
            isDownloaded={current.params.isDownloaded}
            chaptersList={current.params.chaptersList || []}
            downloadedChapters={current.params.downloadedChapters || []}
            provider={current.params.provider}
            image={current.params.image || ""}
            onBack={navigateBack}
            malid={current.params.malid}
          />
        );
      case "downloads":
        return <DownloadsTracker />;
      case "schedule":
        return (
          <ScheduleView
            onSelectMedia={(media) =>
              navigateTo("info", {
                id: media.id,
                malid: media.malid,
                type: media.type || "Anime",
                provider: media.provider || "mal",
                title: media.title || null,
                backLabel: "Back to Schedule",
              })
            }
          />
        );
      case "logs":
        return <LogsView />;
      case "settings":
        return (
          <SettingsView
            initialTab={current.params?.tab || "general"}
            scrollToSection={current.params?.scrollTo || null}
            onMarketplaceOpen={(initialType) =>
              navigateTo("marketplace", { type: initialType })
            }
            onSelectMedia={(id, type, prov, backText) => {
              const safeType =
                typeof id === "string" &&
                (id.startsWith("tv:") || id.startsWith("movie:"))
                  ? "Movies"
                  : type === "Movies" || type === "Manga" || type === "Anime"
                    ? type
                    : "Anime";
              navigateTo("info", {
                id,
                type: safeType,
                provider: prov,
                backText,
              });
            }}
            onSettingsSaved={() => syncSettings()}
          />
        );
      case "marketplace":
        return <Marketplace initialType={current.params.type || "Anime"} />;
      case "subgenerator":
        return (
          <SubGenerator
            onOpenSubSettings={() =>
              navigateTo("settings", {
                tab: "player",
                scrollTo: "subtitle-providers",
              })
            }
          />
        );
      default:
        return <div>View not implemented: {current.view}</div>;
    }
  };

  const isReading = current.view === "read";

  return (
    <DesignSystemProvider>
      <div className={`app-layout ${isReading ? "is-reading" : ""}`}>
        {!isReading && (
          <Sidebar
            currentView={current.view}
            extensionUpdateCount={extensionUpdateCount}
            setView={(view) => {
              if (view === "watch-together") {
                setShowWatchTogether((prev) => !prev);
                return;
              }
              if (view === "marketplace") {
                cancelObsoleteNativeRequests();
                navigateTo("marketplace", { type: contentType || "Anime" });
                return;
              }
              cancelObsoleteNativeRequests();
              if (window.catalogCache) {
                if (view === "home") {
                  delete window.catalogCache[`Anime_local`];
                  delete window.catalogCache[`Manga_local`];
                  delete window.catalogCache[`Movies_local`];
                } else if (view === "discover") {
                  delete window.catalogCache[`Anime_provider`];
                  delete window.catalogCache[`Manga_provider`];
                  delete window.catalogCache[`Movies_provider`];
                } else if (view === "filters") {
                  delete window.catalogCache[`Anime_mal`];
                  delete window.catalogCache[`Manga_mal`];
                  delete window.catalogCache[`Movies_mal`];
                }
              }
              if (view === current.view) {
                setReloadCounter((prev) => prev + 1);
              }
              setHistory([{ view, params: {} }]);
            }}
            isCollapsed={isSidebarCollapsed}
            toggleCollapse={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
            malLoggedIn={malLoggedIn}
            developerMode={developerMode}
          />
        )}
        <main className="u-style-8">
          <Suspense fallback={<ViewLoading />}>{renderActiveView()}</Suspense>
        </main>

        {activePlayerParams && (
          <Suspense fallback={<ViewLoading />}>
            <VideoPlayer
              id={activePlayerParams.id}
              type={activePlayerParams.type}
              episodeNumOrId={activePlayerParams.ep}
              season={activePlayerParams.season}
              isSingleMovie={Boolean(activePlayerParams.isSingleMovie)}
              isDownloaded={activePlayerParams.isDownloaded}
              subdub={activePlayerParams.subdub}
              episodesList={activePlayerParams.episodesList || []}
              downloadedEpisodes={activePlayerParams.downloadedEpisodes}
              animeTitle={activePlayerParams.animeTitle || ""}
              provider={activePlayerParams.provider}
              image={activePlayerParams.image || ""}
              onBack={() => {
                setHistory((prev) =>
                  prev.map((item, idx) => {
                    if (
                      idx === prev.length - 1 &&
                      item.view === "info" &&
                      item.params
                    ) {
                      return {
                        ...item,
                        params: {
                          ...item.params,
                          autoPlay: false,
                        },
                      };
                    }
                    return item;
                  }),
                );
                setActivePlayerParams(null);
                setPlayerKey((prev) => prev + 1);
              }}
              malid={activePlayerParams.malid}
            />
          </Suspense>
        )}

        {developerMode && window.subgenAPI && (
          <LocalSubWarningModal
            onOpenSubSettings={() =>
              navigateTo("settings", {
                tab: "player",
                scrollTo: "subtitle-providers",
              })
            }
          />
        )}

        {window.sharedStateAPI?.watchTogether && (
          <WatchTogether
            open={showWatchTogether}
            onOpen={() => setShowWatchTogether(true)}
            onClose={() => setShowWatchTogether(false)}
            onLoadMedia={(media) => {
              // The host opened an episode: open the same one here.
              if (window.Capacitor?.Plugins?.CloudflareBypass) {
                playOnAndroid({
                  type: media.type,
                  animeId: media.id,
                  episodeId: media.ep,
                  episodeNumber: media.epNum,
                  downloaded: false,
                  subdub: media.subdub,
                  provider: media.provider,
                  animeTitle: media.title,
                  malid: media.malid,
                  image: media.image,
                  episodesList: [
                    { id: media.ep, number: media.epNum, season: media.season },
                  ],
                });
                return;
              }
              setActivePlayerParams({
                id: media.id,
                ep: media.ep,
                isDownloaded: false,
                subdub: media.subdub,
                episodesList: [
                  { id: media.ep, number: media.epNum, season: media.season },
                ],
                downloadedEpisodes: [],
                animeTitle: media.title,
                provider: media.provider,
                image: media.image,
                malid: media.malid,
                type: media.type,
                season: media.isSingleMovie ? null : media.season || 1,
                isSingleMovie: media.isSingleMovie,
              });
            }}
          />
        )}

        {whatsNewData && (
          <Dialog
            open={Boolean(whatsNewData)}
            onOpenChange={(open) => !open && handleCloseWhatsNew()}
          >
            <DialogContent className="max-w-2xl max-h-[82vh] flex flex-col">
              <div className="flex items-start justify-between gap-4 pb-2">
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2.5">
                    <DialogTitle className="m3-headline-small">
                      What&apos;s New
                    </DialogTitle>
                    {whatsNewVersion && (
                      <span className="m3-label-medium rounded-full bg-[var(--md-sys-color-primary-container)] px-2.5 py-0.5 text-[var(--md-sys-color-on-primary-container)]">
                        v{whatsNewVersion}
                      </span>
                    )}
                  </div>
                  {whatsNewDate && (
                    <span className="m3-body-small text-[var(--lq-text-dim)]">
                      {whatsNewDate}
                    </span>
                  )}
                </div>
              </div>
              <div className="whats-new-body overflow-y-auto pr-1">
                {renderMarkdown(whatsNewData)}
              </div>
              <DialogActions>
                <Button variant="accent" onClick={handleCloseWhatsNew}>
                  Got it!
                </Button>
              </DialogActions>
            </DialogContent>
          </Dialog>
        )}

        {/* toast notifications */}
        {toasts.length > 0 && (
          <div className="toast-container">
            {toasts.map((toast) => (
              <GlassCard
                key={toast.id}
                variant="elevatedCard"
                className={`toast-card border-none bg-transparent shadow-none ${toast.fadeOut ? "fade-out" : ""}`}
                contentClassName="flex-row items-center gap-3 p-3.5"
              >
                <div
                  className={`toast-icon-container ${toast.icon === "error" ? "error" : "success"}`}
                >
                  {toast.icon === "error" ? (
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="toast-check-svg"
                    >
                      <circle cx="12" cy="12" r="10" />
                      <line x1="15" y1="9" x2="9" y2="15" />
                      <line x1="9" y1="9" x2="15" y2="15" />
                    </svg>
                  ) : (
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="toast-check-svg"
                    >
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  )}
                </div>
                <div className="toast-content min-w-0 flex-1">
                  <div className="toast-title m3-title-small">
                    {toast.title}
                  </div>
                  <div className="toast-body m3-body-small">{toast.body}</div>
                </div>
                <button
                  type="button"
                  className="toast-close-btn"
                  onClick={() => removeToast(toast.id)}
                  aria-label="Close notification"
                >
                  &times;
                </button>
              </GlassCard>
            ))}
          </div>
        )}
        {watchPrompt && (
          <div
            style={{
              position: "fixed",
              right: 16,
              bottom:
                missingExtensions.length > 0 && !missingBannerDismissed
                  ? 156
                  : 84,
              zIndex: 9600,
              maxWidth: "min(380px, calc(100vw - 32px))",
            }}
          >
            <GlassCard variant="elevatedCard" contentClassName="gap-3 p-4">
              <div className="m3-body-medium leading-snug text-[var(--lq-text)]">
                Add <strong>{watchPrompt.title}</strong> to{" "}
                <strong>{watchPrompt.targetTag}</strong>
                {Array.isArray(watchPrompt.trackersToAdd) &&
                watchPrompt.trackersToAdd.length > 0 ? (
                  <>
                    {" "}
                    on{" "}
                    <strong>
                      {watchPrompt.trackersToAdd
                        .map((t) =>
                          t === "mal"
                            ? "MAL"
                            : t === "anilist"
                              ? "AniList"
                              : t === "mangabaka"
                                ? "MangaBaka"
                                : t,
                        )
                        .join(", ")}
                    </strong>
                  </>
                ) : (
                  " list"
                )}
                ?
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  variant="glass"
                  size="sm"
                  onClick={() => {
                    const payload = watchPrompt;
                    if (watchPromptTimerRef.current) {
                      clearTimeout(watchPromptTimerRef.current);
                    }
                    setWatchPrompt(null);
                    if (payload) {
                      fetch("/api/library/decline-watch-prompt", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(payload),
                      }).catch(() => {});
                    }
                  }}
                >
                  No
                </Button>
                <Button
                  variant="accent"
                  size="sm"
                  onClick={async () => {
                    const payload = watchPrompt;
                    if (watchPromptTimerRef.current) {
                      clearTimeout(watchPromptTimerRef.current);
                    }
                    setWatchPrompt(null);
                    try {
                      await fetch("/api/library/quick-add-watching", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(payload),
                      });
                      window.refreshCatalogHistory?.();
                    } catch (_) {}
                  }}
                >
                  Yes
                </Button>
              </div>
            </GlassCard>
          </div>
        )}
        {missingExtensions.length > 0 && !missingBannerDismissed && (
          <div
            style={{
              position: "fixed",
              right: 16,
              bottom: 84,
              zIndex: 9500,
              maxWidth: "calc(100vw - 32px)",
            }}
          >
            <GlassCard
              variant="elevatedCard"
              contentClassName="flex-row items-center gap-3 p-3.5"
            >
              <div className="min-w-0 flex-1">
                <div className="m3-title-small text-[var(--lq-text)]">
                  Missing Synced Extensions
                </div>
                <div className="m3-body-small text-[var(--lq-text-dim)]">
                  {missingExtensions.length} extension
                  {missingExtensions.length === 1 ? "" : "s"} missing from your
                  device
                </div>
              </div>
              <Button
                variant="accent"
                size="sm"
                onClick={() => setShowMissingExtsModal(true)}
              >
                View
              </Button>
              <button
                type="button"
                onClick={() => setMissingBannerDismissed(true)}
                aria-label="Dismiss missing extensions notice"
                className="cursor-pointer rounded-full px-2 py-1 text-lg leading-none text-[var(--lq-text-dim)] hover:bg-[var(--lq-highlight)] hover:text-[var(--lq-text)]"
              >
                &times;
              </button>
            </GlassCard>
          </div>
        )}
        {showMissingExtsModal && missingExtensions.length > 0 && (
          <Suspense fallback={null}>
            <MissingExtensionsModal
              extensions={missingExtensions}
              onClose={() => setShowMissingExtsModal(false)}
              onUpdated={(rem) => setMissingExtensions(rem)}
            />
          </Suspense>
        )}
      </div>
    </DesignSystemProvider>
  );
}
