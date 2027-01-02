/* eslint-disable react-hooks/set-state-in-effect, react-hooks/exhaustive-deps, no-unused-vars */
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { playOnAndroid } from "../utils/nativePlayer";
import {
  Loader2,
  ArrowLeft,
  Download,
  Play,
  BookOpen,
  Trash2,
  Search,
  X,
  Film,
  ChevronDown,
  Plus,
  FolderOpen,
  Folder,
  CheckCircle2,
  RotateCcw,
  Copy,
  Check,
  Cast,
  Tv,
  RefreshCw,
  Pause,
  CalendarClock,
} from "lucide-react";
import Swal from "sweetalert2";
import { swalSuccess, swalError, swalConfirm, swalInfo } from "../utils/swal";
import {
  apiPost,
  parseTags,
  getMalStatusOptions,
  getMalStatusLabel,
  formatProviderLabel,
  isSingleMovieDetails,
  scoreTitleMatch,
} from "../utils/common";
import Dropdown from "./common/Dropdown";
import { useUIStore } from "../state/uiStore";
import MediaEnrichmentMeta, {
  MediaEnrichmentBadges,
} from "./info/MediaEnrichmentMeta";
import TrailerSection from "./info/TrailerSection";
import CastSection from "./info/CastSection";
import { Button } from "@/components/ui/button";
import { Field, FieldControl } from "@/components/ui/field";
import { ToastSurface } from "@/components/ui/toast";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Listbox,
  ListboxGroup,
  ListboxGroupLabel,
  ListboxList,
  ListboxItem,
} from "@/components/ui/listbox";
import { openConfirmDialog } from "./custom/confirmDialogStore";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  SelectSeparator,
} from "@/components/ui/select";
import "./css/InfoView.css";
import "./css/InfoEnrichment.css";

// Dub language names as extensions list them, to the codes they tag their sources with
const DUB_LANGUAGE_CODES = {
  hindi: "hi",
  tamil: "ta",
  telugu: "te",
  english: "en",
  bengali: "bn",
  malayalam: "ml",
  kannada: "kn",
  marathi: "mr",
};

const getItemLangs = (item, details, dubSelect) => {
  let langs = [];
  if (Array.isArray(item.langs) && item.langs.length > 0) {
    langs = item.langs.map((l) => String(l).toLowerCase());
  } else if (item.lang) {
    if (item.lang === "both") {
      langs = ["sub", "dub"];
    } else {
      langs = [String(item.lang).toLowerCase()];
    }
  } else {
    const hasSub =
      item.hasSub !== undefined
        ? item.hasSub
        : details?.hasSub !== undefined
          ? details.hasSub
          : true;
    const hasDub =
      item.hasDub !== undefined
        ? item.hasDub
        : details?.hasDub ||
          details?.subOrDub === "both" ||
          details?.subOrDub === "dub";
    const hasHsub = item.hasHsub || details?.hasHsub;
    const hasSoftsub =
      item.hasSoftsub || item.hasSoftSub || details?.hasSoftsub;
    const hasSoftdub =
      item.hasSoftdub || item.hasSoftDub || details?.hasSoftdub;

    if (hasSub) langs.push("sub");
    if (hasDub) langs.push("dub");
    if (hasHsub) langs.push("hsub");
    if (hasSoftsub) langs.push("softsub");
    if (hasSoftdub) langs.push("softdub");

    if (langs.length === 0) {
      langs = ["sub"];
      if (
        details?.subOrDub === "both" ||
        details?.subOrDub === "dub" ||
        dubSelect === "dub"
      ) {
        langs.push("dub");
      }
    }
  }
  return [...new Set(langs)];
};

export default function InfoView({
  id: propId,
  type: rawType,
  localMalProvider: propLocalMalProvider,
  backText,
  autoPlay,
  targetNum: propTargetNum,
  targetSeason: propTargetSeason,
  sortOrder,
  setSortOrder,
  onBack,
  onWatch: propOnWatch,
  onRead: propOnRead,
  title: propTitle,
  onIdChange,
  onSearchFallback,
  onOpenMedia,
}) {
  const type =
    typeof propId === "string" &&
    (propId.startsWith("tv:") || propId.startsWith("movie:"))
      ? "Movies"
      : rawType === "Movies"
        ? "Movies"
        : rawType === "Manga"
          ? "Manga"
          : "Anime";

  const [id, setId] = useState(propId);
  const infoStateKey = `${type}:${id}`;
  const infoWrapperRef = useRef(null);
  const infoScrollRestoredRef = useRef(false);
  const infoScrollTimerRef = useRef(null);
  const setInfoViewState = useUIStore((s) => s.setInfoViewState);
  const invalidateCatalogCache = useUIStore((s) => s.invalidateCatalogCache);

  const [localMalProvider, setLocalMalProvider] =
    useState(propLocalMalProvider);
  const [details, setDetails] = useState(null);
  const [enrichmentState, setEnrichmentState] = useState(null);

  const enrichmentRequestKey =
    (type === "Anime" || type === "Movies") && details?.title && !details?.error
      ? `${type}::${details.id || id || ""}::${details.malid || details.MalID || ""}::${details.title}`
      : null;

  useEffect(() => {
    if (!enrichmentRequestKey || !details?.title) return;
    const controller = new AbortController();
    const params = new URLSearchParams({
      type,
      title: details.title,
    });
    if (details.id || id) params.set("id", String(details.id || id));
    const malIdVal = details.malid || details.MalID;
    if (malIdVal) params.set("malId", String(malIdVal));
    const yearVal = details.released || details.aired;
    if (yearVal) params.set("year", String(yearVal));
    if (details.type) params.set("mediaType", String(details.type));

    fetch(`/api/media/enrichment?${params.toString()}`, {
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!controller.signal.aborted && data) {
          setEnrichmentState({ key: enrichmentRequestKey, data });
        }
      })
      .catch((err) => {
        if (err?.name !== "AbortError") {
          console.warn("[InfoView] Enrichment fetch skipped:", err?.message);
        }
      });

    return () => controller.abort();
  }, [
    enrichmentRequestKey,
    type,
    id,
    details?.id,
    details?.title,
    details?.malid,
    details?.MalID,
    details?.released,
    details?.aired,
    details?.type,
  ]);

  const enrichment =
    enrichmentRequestKey && enrichmentState?.key === enrichmentRequestKey
      ? enrichmentState.data
      : null;

  const isOpaqueId = (val) => {
    const s = String(val || "").trim();
    if (!s) return true;
    if (!isNaN(Number(s))) return true;
    if (
      /^(?:[a-z]{1,6}-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        s,
      )
    )
      return true;
    if (/^[0-9a-f]{16,}$/i.test(s)) return true;
    return false;
  };

  const [mappingSearchQuery, setMappingSearchQuery] = useState(
    propTitle || (!isOpaqueId(propId) ? propId : "") || "",
  );
  const [mappingResults, setMappingResults] = useState([]);
  const [isSearchingMapping, setIsSearchingMapping] = useState(false);
  const [isLinkingMapping, setIsLinkingMapping] = useState(false);
  const [probingDownloadId, setProbingDownloadId] = useState(null);

  const [notFoundMode, setNotFoundMode] = useState(
    propLocalMalProvider === "providers" || !propId ? "providers" : "mapping",
  );
  const [providerSearchResults, setProviderSearchResults] = useState([]);
  const [isSearchingProviders, setIsSearchingProviders] = useState(false);

  const handleProviderSearch = async (overrideQuery) => {
    if (type === "Movies") return;
    const q = (
      overrideQuery !== undefined ? overrideQuery : mappingSearchQuery
    ).trim();
    if (!q) return;
    setIsSearchingProviders(true);
    try {
      const res = await fetch(
        `/api/search-all/${type}?query=${encodeURIComponent(q)}`,
      );
      const data = res.ok ? await res.json() : {};
      setProviderSearchResults(
        Array.isArray(data?.results) ? data.results : [],
      );
    } catch {
      setProviderSearchResults([]);
    } finally {
      setIsSearchingProviders(false);
    }
  };

  const handleMappingSearch = async (overrideQuery) => {
    if (type === "Movies") return;
    const q = (
      overrideQuery !== undefined ? overrideQuery : mappingSearchQuery
    ).trim();
    if (!q) return;
    setIsSearchingMapping(true);
    try {
      const apiType = type ? type.toLowerCase() : "anime";
      const res = await fetch(
        `/api/mapping/search/${apiType}?q=${encodeURIComponent(q)}&limit=15`,
      );
      const data = await res.json();
      if (data && Array.isArray(data.results)) {
        setMappingResults(data.results);
      } else {
        setMappingResults([]);
      }
    } catch (err) {
      console.error("Error searching mapping:", err);
      setMappingResults([]);
    } finally {
      setIsSearchingMapping(false);
    }
  };

  const handleLinkMappingItem = async (item) => {
    if (type === "Movies") return;
    setIsLinkingMapping(true);
    try {
      const res = await fetch("/api/local/link-mapping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          oldId: id,
          malId: item.malid,
          type,
          title: item.title,
          image: item.image || item.image_url,
        }),
      });
      const data = await res.json();

      if (data && data.success && data.newId) {
        swalSuccess(
          "Successfully Linked!",
          "Media linked to database mapping.",
        );
        const newId = data.newId;
        setId(newId);
        setLoading(true);
        setDetails(null);

        const currentKey = `${newId}_${type}_${localMalProvider}`;
        lastFetchedKeyRef.current = currentKey;
        const response = await fetch(`/api/info/${type}/${localMalProvider}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: newId }),
        });
        if (!response.ok)
          throw new Error(
            `HTTP ${response.status}: Failed to fetch media info`,
          );
        const detailsData = await response.json();
        setDetails(detailsData);
        setLoading(false);
      } else {
        swalError("Error", data?.error || "Failed to link entry");
      }
    } catch (err) {
      swalError("Error", "Error linking entry: " + err.message);
    } finally {
      setIsLinkingMapping(false);
    }
  };

  useEffect(() => {
    if (type === "Movies") return;
    if (details && details.error) {
      const initialQ =
        details?.title ||
        propTitle ||
        (!isOpaqueId(id) ? String(id) : "") ||
        "";
      setMappingSearchQuery(initialQ);
      if (initialQ) {
        if (notFoundMode === "providers") {
          handleProviderSearch(initialQ);
        } else {
          handleMappingSearch(initialQ);
        }
      }
    }
  }, [details, type]);

  const onWatch = async (...args) => {
    const isNotInLibrary =
      !currentTags || currentTags.length === 0 || !currentTags[0];
    if (isNotInLibrary) {
      await saveTags("Watching");
      triggerPulse();
    }

    if (window.Capacitor?.Plugins?.CloudflareBypass) {
      const animeId = args[0];
      const epIdOrNum = args[1];
      const isDownloaded = args[2];
      const subdub = args[3];
      const requestedSeason =
        args[10] !== undefined && args[10] !== null ? Number(args[10]) : null;
      const animeTitle = details?.title || "Anime Stream";
      const provider = details?.provider;

      const targetItem =
        (episodesOrChapters || []).find(
          (item) =>
            (item.id === epIdOrNum ||
              Number(item.number) === Number(epIdOrNum)) &&
            (requestedSeason === null ||
              Number(item.season || 1) === requestedSeason),
        ) ||
        (episodesOrChapters || []).find(
          (item) =>
            item.id === epIdOrNum || Number(item.number) === Number(epIdOrNum),
        );
      const finalEpNum = targetItem
        ? Number(targetItem.number ?? targetItem.episode ?? 1)
        : typeof epIdOrNum === "number"
          ? epIdOrNum
          : isSingleMovie ||
              (typeof epIdOrNum === "string" && epIdOrNum.startsWith("movie:"))
            ? 1
            : parseFloat(epIdOrNum) || 1;
      const finalSeason = isSingleMovie
        ? 1
        : Number(targetItem?.season) || requestedSeason || 1;

      console.log(
        "[NATIVE VIDEO PLAYBACK] Initiating native PlayerActivity from InfoView",
      );

      const isMovieStream =
        type === "Movies" ||
        (typeof animeId === "string" &&
          (animeId.startsWith("tv:") || animeId.startsWith("movie:"))) ||
        (typeof epIdOrNum === "string" &&
          (epIdOrNum.startsWith("tv:") || epIdOrNum.startsWith("movie:")));
      const finalType = isMovieStream
        ? "Movies"
        : type === "Movies"
          ? "Movies"
          : "Anime";

      playOnAndroid({
        type: finalType,
        animeId: animeId,
        episodeId:
          typeof epIdOrNum === "string"
            ? epIdOrNum
            : epIdOrNum !== undefined && epIdOrNum !== null
              ? String(epIdOrNum)
              : undefined,
        episodeNumber: finalEpNum,
        season: finalSeason,
        downloaded: !!isDownloaded,
        subdub: subdub || "sub",
        provider: provider,
        animeTitle: animeTitle,
        malid: String(details?.malid || details?.MalID || ""),
        image: details?.image || "",
        episodesList: episodesOrChapters || [],
      });
      return;
    }

    const newArgs = [...args];
    while (newArgs.length < 11) {
      newArgs.push(undefined);
    }
    newArgs[9] = details?.malid || details?.MalID;
    if (newArgs[11] === undefined) {
      newArgs[11] = isSingleMovie;
    }
    propOnWatch(...newArgs);
  };

  const onRead = async (...args) => {
    const isNotInLibrary =
      !currentTags || currentTags.length === 0 || !currentTags[0];
    if (isNotInLibrary) {
      await saveTags("Reading");
      triggerPulse();
    }
    const newArgs = [...args];
    while (newArgs.length < 8) {
      newArgs.push(undefined);
    }
    newArgs[8] = details?.malid;
    propOnRead(...newArgs);
  };

  const [loading, setLoading] = useState(true);
  const [loadingStatusText, setLoadingStatusText] = useState("");

  useEffect(() => {
    if (window.sharedStateAPI && window.sharedStateAPI.on) {
      const unsub = window.sharedStateAPI.on(
        "info-loading-status",
        (payload) => {
          setLoadingStatusText(payload?.text || "");
        },
      );
      return () => {
        if (typeof unsub === "function") unsub();
      };
    }
  }, []);
  const [episodesOrChapters, setEpisodesOrChapters] = useState([]);
  const [itemsPage, setItemsPage] = useState(1);
  const [itemsHasNext, setItemsHasNext] = useState(false);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [episodeSearchQuery, setEpisodeSearchQuery] = useState("");
  const [totalPages, setTotalPages] = useState(1);
  const [totalItemsCount, setTotalItemsCount] = useState(0);
  const [pendingPlayEpisodeNum, setPendingPlayEpisodeNum] = useState(null);
  const [detectedPageSize, setDetectedPageSize] = useState(30);

  const [selectedItems, setSelectedItems] = useState(new Set());
  const [isDescExpanded, setIsDescExpanded] = useState(false);
  const [dubSelect, setDubSelectState] = useState(
    () => useUIStore.getState().infoView[`${type}:${propId}`]?.dubSelect || "sub",
  );
  const setDubSelect = useCallback(
    (val) => {
      setDubSelectState(val);
      setInfoViewState(`${type}:${id}`, { dubSelect: val });
    },
    [type, id, setInfoViewState],
  );
  // The dub language picked here for this title's episodes ("" = the Settings order)
  const [dubChoice, setDubChoice] = useState("");
  // Offered when the extension lists the title's dub languages (hasOtherLanguages / otherLanguages)
  const dubLanguageOptions = useMemo(() => {
    if (!details?.hasOtherLanguages) return [];
    const names = [
      ...(details?.hasDub ? ["English"] : []),
      ...(Array.isArray(details?.otherLanguages) ? details.otherLanguages : []),
    ];
    const options = [{ value: "", label: "Default language" }];
    for (const name of names) {
      const code = DUB_LANGUAGE_CODES[String(name).trim().toLowerCase()];
      if (code && !options.some((o) => o.value === code)) {
        options.push({ value: code, label: String(name).trim() });
      }
    }
    return options.length > 1 ? options : [];
  }, [details?.hasOtherLanguages, details?.hasDub, details?.otherLanguages]);
  const episodeIdsKey = episodesOrChapters
    .map((ep) => ep?.id)
    .filter(Boolean)
    .join("\n");
  const firstEpisodeId = episodeIdsKey.split("\n")[0];
  // The backend keeps the choice (every player and download asks it): show what it has when the page opens
  useEffect(() => {
    if (!dubLanguageOptions.length || !details?.provider || !firstEpisodeId)
      return;
    const query = new URLSearchParams({
      provider: details.provider,
      episodeId: firstEpisodeId,
    });
    fetch(`/api/dub-language/choice?${query}`)
      .then((r) => r.json())
      .then((d) => setDubChoice(d?.language || ""))
      .catch(() => {});
  }, [dubLanguageOptions.length, details?.provider, firstEpisodeId]);
  const postDubChoice = (language) =>
    apiPost("/api/dub-language/choice", {
      provider: details?.provider,
      episodeIds: episodeIdsKey.split("\n"),
      language,
    }).catch(() => {});
  // A picked language also covers episodes loaded later (next page, another season)
  useEffect(() => {
    if (!dubChoice || !details?.provider || !episodeIdsKey) return;
    postDubChoice(dubChoice);
  }, [dubChoice, details?.provider, episodeIdsKey]);
  const [rangeInput, setRangeInput] = useState("");
  const [lastClickedId, setLastClickedId] = useState(null);
  const [isRangeInputInvalid, setIsRangeInputInvalid] = useState(false);

  const formatTime = (seconds) => {
    if (isNaN(seconds) || seconds === null || seconds <= 0 || seconds > 86400)
      return "0:00";
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    const pad = (n) => String(n).padStart(2, "0");
    if (h > 0) {
      return `${h}:${pad(m)}:${pad(s)}`;
    }
    return `${m}:${pad(s)}`;
  };

  const isDownloaded = (itemNum, subdub = null, season = null) => {
    const num = parseFloat(itemNum);
    if (isNaN(num)) return false;
    if (type === "Anime" || type === "Movies") {
      const episodes = details?.DownloadedEpisodes;
      const checkList = (list) => {
        if (!Array.isArray(list)) return false;
        if (season !== null && season !== undefined) {
          const sKey = `s${season}_e${num}`;
          if (list.includes(sKey)) return true;
          const hasSeasonTags = list.some(
            (x) => typeof x === "string" && /^s\d+_e/i.test(x),
          );
          if (hasSeasonTags) return false;
          if (Number(season) > 1) return false;
        }
        return list.map(Number).includes(num);
      };

      if (Array.isArray(episodes)) {
        return checkList(episodes);
      }
      if (subdub && episodes?.[subdub]) {
        return checkList(episodes[subdub]);
      }
      const list =
        episodes && typeof episodes === "object"
          ? Object.values(episodes).flat()
          : [];
      return checkList(list);
    } else {
      const list = details?.DownloadedChapters || [];
      return list.map(Number).includes(num);
    }
  };

  const isItemFullyDownloaded = (item) => {
    return isDownloaded(item.number, null, item.season);
  };

  const hasDownloads =
    type === "Anime" || type === "Movies"
      ? Array.isArray(details?.DownloadedEpisodes)
        ? details.DownloadedEpisodes.length > 0
        : (details?.DownloadedEpisodes?.sub?.length || 0) +
            (details?.DownloadedEpisodes?.dub?.length || 0) >
          0
      : details?.DownloadedChapters?.length > 0;

  // MAL Status Sync form states
  const [malSyncing, setMalSyncing] = useState(false);
  const [malStatus, setMalStatus] = useState("not_in_list");
  const [malWatched, setMalWatched] = useState(0);
  const [customTags, setCustomTags] = useState([]);
  const [currentTags, setCurrentTags] = useState([]);
  const [pulseDropdown, setPulseDropdown] = useState(false);

  const triggerPulse = () => {
    setPulseDropdown(true);
    setTimeout(() => setPulseDropdown(false), 1500);
  };

  const malStatusOptions = getMalStatusOptions(type);

  // Inline MAL Search states
  const [malSearchQuery, setMalSearchQuery] = useState("");
  const [malSearchResults, setMalSearchResults] = useState(null);
  const [malSearchLoading, setMalSearchLoading] = useState(false);
  const [isLinkingMal, setIsLinkingMal] = useState(false);
  const [relationsData, setRelationsData] = useState({
    watchOrder: [],
    adaptations: [],
    otherRelations: [],
  });
  const [relationsExpanded, setRelationsExpanded] = useState(false);
  const [aggSearchModal, setAggSearchModal] = useState({
    open: false,
    loading: false,
    title: "",
    image: null,
    mediaType: "Anime",
    completed: 0,
    total: 0,
    mappedProviders: [],
    allProviders: [],
    selectedProviders: [],
    dropdownOpen: false,
    hasSearched: false,
    errors: [],
    results: [],
  });
  const aggSearchSeqRef = useRef(0);

  const toggleAggSearchProvider = (prov) => {
    setAggSearchModal((prev) => {
      const exists = prev.selectedProviders.includes(prov);
      const nextSelected = exists
        ? prev.selectedProviders.filter((p) => p !== prov)
        : [...prev.selectedProviders, prov];
      fetch(`/api/search-all/${prev.mediaType}/prefs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ selectedProviders: nextSelected }),
      }).catch(() => {});
      return { ...prev, selectedProviders: nextSelected };
    });
  };

  const runAggregatedSearch = async (
    query,
    itemMediaType,
    providersToSearch,
  ) => {
    if (
      !query ||
      !Array.isArray(providersToSearch) ||
      providersToSearch.length === 0
    ) {
      return;
    }
    const seq = ++aggSearchSeqRef.current;
    setAggSearchModal((prev) => ({
      ...prev,
      loading: true,
      hasSearched: false,
      errors: [],
      completed: 0,
      total: providersToSearch.length,
      results: [],
    }));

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
          if (seq === aggSearchSeqRef.current) {
            setAggSearchModal((prev) => ({
              ...prev,
              completed: completedCount,
            }));
          }
        }
      }),
    );

    if (seq !== aggSearchSeqRef.current) return;

    const sorted = collected
      .map((r) => ({ ...r, _score: scoreTitleMatch(r.title, query) }))
      .sort((a, b) => b._score - a._score);

    setAggSearchModal((prev) => ({
      ...prev,
      loading: false,
      hasSearched: true,
      errors: collectedErrors,
      completed: providersToSearch.length,
      results: sorted,
    }));
  };

  const handleOpenRelatedItem = async (item, itemMediaType = type) => {
    if (!item) return;
    const query = item.title || "";
    if (!query) return;
    const seq = ++aggSearchSeqRef.current;

    const mappedList = Array.isArray(item.mappedProviders)
      ? item.mappedProviders
      : item.mappedProvider
        ? [item.mappedProvider]
        : [];

    setAggSearchModal({
      open: true,
      loading: mappedList.length === 0,
      title: query,
      image: item.image || null,
      mediaType: itemMediaType,
      completed: 0,
      total: 0,
      mappedProviders: mappedList,
      allProviders: [],
      selectedProviders: [],
      dropdownOpen: false,
      hasSearched: false,
      errors: [],
      results: [],
    });

    try {
      const listRes = await fetch(
        `/api/search-all/${itemMediaType}?listOnly=1`,
      );
      const listData = listRes.ok ? await listRes.json() : {};
      const allProviders = Array.isArray(listData?.providers)
        ? listData.providers
        : [];
      const savedSelected = Array.isArray(listData?.selectedProviders)
        ? listData.selectedProviders
        : [];
      if (seq !== aggSearchSeqRef.current) return;

      setAggSearchModal((prev) => ({
        ...prev,
        allProviders,
        selectedProviders: savedSelected,
      }));

      const toSearch =
        savedSelected.length > 0 ? savedSelected : allProviders.slice(0, 1);

      if (mappedList.length === 0 && toSearch.length > 0) {
        await runAggregatedSearch(query, itemMediaType, toSearch);
      } else if (mappedList.length === 0) {
        setAggSearchModal((prev) => ({ ...prev, loading: false }));
      }
    } catch (_) {
      if (seq === aggSearchSeqRef.current) {
        setAggSearchModal((prev) => ({ ...prev, loading: false }));
      }
    }
  };

  const handleUnlinkAdaptation = async (e) => {
    e.stopPropagation();
    const effectiveId = details?.id || id;
    if (!effectiveId) return;
    try {
      const res = await fetch("/api/adaptation/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceType: type,
          sourceId: effectiveId,
          unlink: true,
        }),
      });
      if (res.ok) {
        const effectiveMalId =
          details?.malid || details?.MalID || details?.mal_id || null;
        const malParam = effectiveMalId
          ? `?malid=${encodeURIComponent(effectiveMalId)}`
          : "";
        const relRes = await fetch(
          `/api/relations/${type}/${encodeURIComponent(effectiveId)}${malParam}`,
        );
        const rel = relRes.ok ? await relRes.json() : null;
        if (rel) {
          setRelationsData({
            watchOrder: Array.isArray(rel.watchOrder) ? rel.watchOrder : [],
            adaptations: Array.isArray(rel.adaptations) ? rel.adaptations : [],
            otherRelations: Array.isArray(rel.otherRelations)
              ? rel.otherRelations
              : [],
          });
        } else {
          setRelationsData((prev) => ({ ...prev, adaptations: [] }));
        }
      }
    } catch (_) {}
  };

  useEffect(() => {
    setRelationsExpanded(false);
    const effectiveId = details?.id || id;
    if (!effectiveId || !details || type === "Movies") {
      setRelationsData({ watchOrder: [], adaptations: [], otherRelations: [] });
      return;
    }
    let cancelled = false;
    const effectiveMalId =
      details?.malid || details?.MalID || details?.mal_id || null;
    const malParam = effectiveMalId
      ? `?malid=${encodeURIComponent(effectiveMalId)}`
      : "";
    fetch(
      `/api/relations/${type}/${encodeURIComponent(effectiveId)}${malParam}`,
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data) {
          setRelationsData({
            watchOrder: Array.isArray(data.watchOrder) ? data.watchOrder : [],
            adaptations: Array.isArray(data.adaptations)
              ? data.adaptations
              : [],
            otherRelations: Array.isArray(data.otherRelations)
              ? data.otherRelations
              : [],
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [details?.id, details?.malid, details?.MalID, details?.mal_id, type]);

  const [historyProgress, setHistoryProgress] = useState(null);

  // Title copy state
  const [copiedTitle, setCopiedTitle] = useState(false);

  const handleCopyTitle = useCallback(
    (e) => {
      if (e && typeof e.stopPropagation === "function") {
        e.stopPropagation();
      }
      const titleText = details?.title;
      if (!titleText) return;

      const performCopy = async () => {
        let success = false;
        if (navigator?.clipboard?.writeText) {
          try {
            await navigator.clipboard.writeText(titleText);
            success = true;
          } catch (_) {
            success = false;
          }
        }
        if (!success) {
          try {
            const ta = document.createElement("textarea");
            ta.value = titleText;
            ta.setAttribute("readonly", "");
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            document.body.appendChild(ta);
            ta.select();
            success = document.execCommand("copy");
            document.body.removeChild(ta);
          } catch (err) {
            console.error("Failed to copy title", err);
          }
        }
        if (success) {
          setCopiedTitle(true);
          if (typeof navigator !== "undefined" && navigator.vibrate) {
            try {
              navigator.vibrate(50);
            } catch (_) {}
          }
          setTimeout(() => setCopiedTitle(false), 2200);
        }
      };

      performCopy();
    },
    [details?.title],
  );

  const [downloadsState, setDownloadsState] = useState({
    activeTask: null,
    queue: [],
  });

  const pollingIntervalRef = useRef(null);

  const stopPollingDownloads = useCallback(() => {
    if (pollingIntervalRef.current) {
      clearInterval(pollingIntervalRef.current);
      pollingIntervalRef.current = null;
    }
  }, []);

  const parseActiveTasksData = useCallback((data) => {
    let activeList = [];
    if (Array.isArray(data.activeTasks) && data.activeTasks.length > 0) {
      activeList = data.activeTasks;
    } else if (data.totalSegments && data.totalSegments > 0) {
      activeList = [
        {
          caption: data.caption,
          totalSegments: data.totalSegments,
          currentSegments: data.currentSegments,
          epid: data.epid,
          id: data.id,
          malid: data.malid,
          EpNum: data.EpNum,
          Title: data.Title,
          Type: data.Type,
          season: data.season,
        },
      ];
    }
    return activeList;
  }, []);

  const fetchDownloadsState = useCallback(async () => {
    try {
      const res = await fetch("/downloads", { method: "POST" });
      const data = await res.json();
      const activeList = parseActiveTasksData(data);
      const queueList = data.queue || [];

      setDownloadsState({
        activeTask: activeList[0] || null,
        activeTasks: activeList,
        queue: queueList,
      });

      const isDownloadingOrQueued = !!(
        activeList.length > 0 || queueList.length > 0
      );
      if (isDownloadingOrQueued) {
        if (!pollingIntervalRef.current) {
          pollingIntervalRef.current = setInterval(() => {
            fetchDownloadsState();
          }, 1500);
        }
      } else {
        stopPollingDownloads();
      }
    } catch (err) {
      stopPollingDownloads();
    }
  }, [parseActiveTasksData, stopPollingDownloads]);

  const detailsRef = useRef(details);
  useEffect(() => {
    detailsRef.current = details;
  }, [details]);

  useEffect(() => {
    fetchDownloadsState();

    const isTaskForCurrent = (t) => {
      if (!t) return false;
      const curDetails = detailsRef.current;
      const tTitle = t.Title || t.title;
      const matchesTitle =
        tTitle &&
        curDetails?.title &&
        tTitle.trim().toLowerCase() === curDetails.title.trim().toLowerCase();
      const matchesId = t.id && id && String(t.id) === String(id);
      const matchesMalid =
        t.malid &&
        curDetails?.malid &&
        String(t.malid) === String(curDetails.malid);
      const matchesEpid =
        t.epid &&
        (String(t.epid).includes(String(id)) ||
          (curDetails?.id && String(t.epid).includes(String(curDetails.id))));
      return !!(matchesId || matchesMalid || matchesTitle || matchesEpid);
    };

    let unsubDownloadLogger = null;
    if (window.sharedStateAPI && window.sharedStateAPI.on) {
      unsubDownloadLogger = window.sharedStateAPI.on(
        "download-logger",
        (data) => {
          const activeList = parseActiveTasksData(data);
          const queueList = data.queue || [];

          setDownloadsState((prevState) => {
            const hasRelevantActive = activeList.some(isTaskForCurrent);
            const hasRelevantQueue = queueList.some(isTaskForCurrent);
            const hadRelevantActive =
              prevState.activeTasks?.some(isTaskForCurrent);
            const hadRelevantQueue = prevState.queue?.some(isTaskForCurrent);

            if (
              hasRelevantActive ||
              hasRelevantQueue ||
              hadRelevantActive ||
              hadRelevantQueue
            ) {
              return {
                activeTask: activeList[0] || null,
                activeTasks: activeList,
                queue: queueList,
              };
            }
            return prevState;
          });

          const isDownloadingOrQueued = !!(
            activeList.length > 0 || queueList.length > 0
          );
          if (isDownloadingOrQueued) {
            if (!pollingIntervalRef.current) {
              pollingIntervalRef.current = setInterval(() => {
                fetchDownloadsState();
              }, 1500);
            }
          } else {
            stopPollingDownloads();
          }
        },
      );
    }

    return () => {
      if (typeof unsubDownloadLogger === "function") {
        unsubDownloadLogger();
      }
      stopPollingDownloads();
    };
  }, [fetchDownloadsState, parseActiveTasksData, stopPollingDownloads]);

  const getItemQueueStatus = useCallback(
    (itemNum, itemSeason = null, itemId = null) => {
      const activeList =
        Array.isArray(downloadsState.activeTasks) &&
        downloadsState.activeTasks.length > 0
          ? downloadsState.activeTasks
          : downloadsState.activeTask
            ? [downloadsState.activeTask]
            : [];
      const queueList = downloadsState.queue || [];

      for (const active of activeList) {
        if (!active) continue;
        let activeNum =
          active.EpNum !== undefined ? active.EpNum : active.episodeNumber;
        if (activeNum === undefined && active.caption) {
          const capMatch = active.caption.match(/(?:EP|CHP)\s+([\d.]+)/i);
          if (capMatch) activeNum = capMatch[1];
        }

        const activeTitle = active.Title || active.title;
        const matchesTitle =
          activeTitle &&
          details?.title &&
          activeTitle.trim().toLowerCase() ===
            details.title.trim().toLowerCase();
        const matchesId = active.id && id && String(active.id) === String(id);
        const matchesMalid =
          active.malid &&
          details?.malid &&
          String(active.malid) === String(details.malid);
        const matchesEpid =
          active.epid &&
          (String(active.epid).includes(String(id)) ||
            String(active.epid).includes(String(details?.id)));

        const epidMatchesExact =
          itemId && active.epid && String(active.epid) === String(itemId);

        const activeSeason =
          active.season !== undefined && active.season !== null
            ? Number(active.season)
            : (() => {
                if (active.epid) {
                  const sMatch = String(active.epid).match(
                    /tv:[^:]+:(\d+):\d+/,
                  );
                  if (sMatch) return Number(sMatch[1]);
                }
                if (active.caption) {
                  const capSMatch = String(active.caption).match(/\bS(\d+)\b/i);
                  if (capSMatch) return Number(capSMatch[1]);
                }
                return null;
              })();

        let seasonMatches = true;
        if (itemSeason !== null && itemSeason !== undefined) {
          if (activeSeason !== null) {
            seasonMatches = activeSeason === Number(itemSeason);
          } else if (Number(itemSeason) > 1) {
            seasonMatches = false;
          }
        } else if (activeSeason !== null && activeSeason > 1) {
          seasonMatches = false;
        }

        if (
          epidMatchesExact ||
          ((matchesId || matchesMalid || matchesTitle || matchesEpid) &&
            Number(activeNum) === Number(itemNum) &&
            seasonMatches)
        ) {
          const total = active.totalSegments || 1;
          const current = active.currentSegments || 0;
          const pct = Math.min(100, Math.floor((current / total) * 100));
          return { inProgress: true, pct, isQueued: false };
        }
      }

      const queuedItem = queueList.find((q) => {
        let qNum =
          q.EpNum !== undefined ? q.EpNum : q.episodeNumber || q.number;
        if (qNum === undefined && q.caption) {
          const capMatch = q.caption.match(/(?:EP|CHP)\s+([\d.]+)/i);
          if (capMatch) qNum = capMatch[1];
        }
        const qTitle = q.Title || q.title;
        const matchesTitle =
          qTitle &&
          details?.title &&
          qTitle.trim().toLowerCase() === details.title.trim().toLowerCase();
        const matchesId = q.id && id && String(q.id) === String(id);
        const matchesMalid =
          q.malid &&
          details?.malid &&
          String(q.malid) === String(details.malid);
        const matchesEpid =
          q.epid &&
          (String(q.epid).includes(String(id)) ||
            String(q.epid).includes(String(details?.id)));

        const epidMatchesExact =
          itemId && q.epid && String(q.epid) === String(itemId);

        const qSeason =
          q.season !== undefined && q.season !== null
            ? Number(q.season)
            : (() => {
                if (q.epid) {
                  const sMatch = String(q.epid).match(/tv:[^:]+:(\d+):\d+/);
                  if (sMatch) return Number(sMatch[1]);
                }
                if (q.caption) {
                  const capSMatch = String(q.caption).match(/\bS(\d+)\b/i);
                  if (capSMatch) return Number(capSMatch[1]);
                }
                return null;
              })();

        let seasonMatches = true;
        if (itemSeason !== null && itemSeason !== undefined) {
          if (qSeason !== null) {
            seasonMatches = qSeason === Number(itemSeason);
          } else if (Number(itemSeason) > 1) {
            seasonMatches = false;
          }
        } else if (qSeason !== null && qSeason > 1) {
          seasonMatches = false;
        }

        return (
          epidMatchesExact ||
          ((matchesId || matchesMalid || matchesTitle || matchesEpid) &&
            Number(qNum) === Number(itemNum) &&
            seasonMatches)
        );
      });

      if (queuedItem) {
        return { inProgress: true, pct: 0, isQueued: true };
      }

      return { inProgress: false, pct: 0, isQueued: false };
    },
    [downloadsState, id, details?.title, details?.malid, details?.id],
  );

  // Custom dropdown states
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const dropdownRef = useRef(null);
  const [isProviderDropdownOpen, setIsProviderDropdownOpen] = useState(false);
  const providerDropdownRef = useRef(null);
  const [isSwitchingProvider, setIsSwitchingProvider] = useState(false);
  const [moviePickerState, setMoviePickerState] = useState(null);
  const [moviePickerQuery, setMoviePickerQuery] = useState("");
  const [moviePickerLoading, setMoviePickerLoading] = useState(false);
  const [isMalStatusDropdownOpen, setIsMalStatusDropdownOpen] = useState(false);
  const malStatusDropdownRef = useRef(null);
  const [isImageExpanded, setIsImageExpanded] = useState(false);
  const [zoomScale, setZoomScale] = useState(1);
  const [zoomPos, setZoomPos] = useState({ x: 0, y: 0 });
  const isDraggingRef = useRef(false);
  const hasDraggedRef = useRef(false);
  const dragStartRef = useRef({ x: 0, y: 0 });
  const touchDistRef = useRef(0);

  useEffect(() => {
    if (!isLinkingMal) return;

    const handleKeyDown = (e) => {
      if (e.key === "Escape" || e.key === "Esc") {
        e.preventDefault();
        e.stopPropagation();
        setIsLinkingMal(false);
        setMalSearchResults(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [isLinkingMal]);

  useEffect(() => {
    if (!isImageExpanded) return;

    const handleKeyDown = (e) => {
      if (e.key === "Escape" || e.key === "Esc") {
        e.preventDefault();
        e.stopPropagation();
        setIsImageExpanded(false);
        setZoomScale(1);
        setZoomPos({ x: 0, y: 0 });
      }
    };
    window.addEventListener("keydown", handleKeyDown);

    let backListener = null;
    const bindAndroidBack = async () => {
      try {
        if (window.Capacitor && window.Capacitor.isNativePlatform()) {
          const CapApp = window.Capacitor?.Plugins?.App;
          if (CapApp) {
            backListener = await CapApp.addListener("backButton", () => {
              setIsImageExpanded(false);
              setZoomScale(1);
              setZoomPos({ x: 0, y: 0 });
            });
          }
        }
      } catch (err) {
        // ignore
      }
    };
    bindAndroidBack();

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      if (backListener && backListener.remove) {
        backListener.remove();
      }
    };
  }, [isImageExpanded]);

  const handleWheelZoom = (e) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.25 : -0.25;
    setZoomScale((prev) => {
      const next = Math.min(4, Math.max(1, prev + delta));
      if (next === 1) setZoomPos({ x: 0, y: 0 });
      return next;
    });
  };

  const handleMouseDown = (e) => {
    if (zoomScale <= 1) return;
    e.preventDefault();
    isDraggingRef.current = true;
    hasDraggedRef.current = false;
    dragStartRef.current = {
      x: e.clientX - zoomPos.x,
      y: e.clientY - zoomPos.y,
    };
  };

  const handleMouseMove = (e) => {
    if (!isDraggingRef.current || zoomScale <= 1) return;
    e.preventDefault();
    const dx = Math.abs(e.clientX - (dragStartRef.current.x + zoomPos.x));
    const dy = Math.abs(e.clientY - (dragStartRef.current.y + zoomPos.y));
    if (dx > 3 || dy > 3) {
      hasDraggedRef.current = true;
    }
    setZoomPos({
      x: e.clientX - dragStartRef.current.x,
      y: e.clientY - dragStartRef.current.y,
    });
  };

  const handleMouseUp = () => {
    isDraggingRef.current = false;
  };

  const handleTouchStart = (e) => {
    hasDraggedRef.current = false;
    if (e.touches.length === 2) {
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY,
      );
      touchDistRef.current = dist;
    } else if (e.touches.length === 1 && zoomScale > 1) {
      isDraggingRef.current = true;
      dragStartRef.current = {
        x: e.touches[0].clientX - zoomPos.x,
        y: e.touches[0].clientY - zoomPos.y,
      };
    }
  };

  const handleTouchMove = (e) => {
    if (e.touches.length === 2 && touchDistRef.current > 0) {
      hasDraggedRef.current = true;
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY,
      );
      const factor = dist / touchDistRef.current;
      touchDistRef.current = dist;
      setZoomScale((prev) => {
        const next = Math.min(4, Math.max(1, prev * factor));
        if (next === 1) setZoomPos({ x: 0, y: 0 });
        return next;
      });
    } else if (
      e.touches.length === 1 &&
      isDraggingRef.current &&
      zoomScale > 1
    ) {
      hasDraggedRef.current = true;
      setZoomPos({
        x: e.touches[0].clientX - dragStartRef.current.x,
        y: e.touches[0].clientY - dragStartRef.current.y,
      });
    }
  };

  const handleTouchEnd = () => {
    isDraggingRef.current = false;
    touchDistRef.current = 0;
  };
  const [installedExtensions, setInstalledExtensions] = useState(null);
  const [enableCast, setEnableCast] = useState(false);
  const [sortDirection, setSortDirection] = useState(() => {
    const saved = useUIStore.getState().infoView[`${type}:${propId}`]?.sortOrder;
    if (saved === "asc" || saved === "desc") return saved;
    return sortOrder === "desc" ? "desc" : "asc";
  });
  const [selectedSeason, setSelectedSeason] = useState(() => {
    const saved =
      useUIStore.getState().infoView[`${type}:${propId}`]?.selectedSeason;
    return saved || "all";
  });

  useEffect(() => {
    if (sortOrder === "asc" || sortOrder === "desc") {
      setSortDirection(sortOrder);
    }
  }, [sortOrder]);

  const isItemWatched = useCallback(
    (item) => {
      const isVideo = type === "Anime" || type === "Movies";
      const itemSeason = item.season ? Number(item.season) : null;
      const epStatus = isVideo
        ? (historyProgress?.episodesStatus || []).find(
            (h) =>
              Number(h.number) === Number(item.number) &&
              (itemSeason === null ||
                (h.season ? Number(h.season) === itemSeason : itemSeason <= 1)),
          )
        : (historyProgress?.chaptersStatus || []).find(
            (h) => Number(h.number) === Number(item.number),
          );
      // Only apply MAL-based completion for Anime (not Movies/Series)
      const isMalCompleted =
        type === "Anime" &&
        malWatched &&
        Number(item.number) <= Number(malWatched);
      return Boolean((epStatus && epStatus.isCompleted) || isMalCompleted);
    },
    [historyProgress, malWatched, type],
  );

  const isSingleMovie = useMemo(
    () => isSingleMovieDetails(details, episodesOrChapters, type),
    [details, episodesOrChapters, type],
  );

  const movieItem = useMemo(() => {
    if (!isSingleMovie) return null;
    return (
      episodesOrChapters[0] || {
        id: details?.id || id,
        number: 1,
        season: null,
        title: details?.title || "Movie",
      }
    );
  }, [isSingleMovie, episodesOrChapters, details?.id, details?.title, id]);

  // Compute available seasons for Movies/Series season filter
  const availableSeasons = useMemo(() => {
    if ((type !== "Movies" && type !== "Anime") || isSingleMovie) return [];
    const seasonSet = new Set();
    episodesOrChapters.forEach((item) => {
      if (item.season !== undefined && item.season !== null) {
        seasonSet.add(Number(item.season));
      }
    });
    const seasons = Array.from(seasonSet)
      .filter((s) => !isNaN(s))
      .sort((a, b) => a - b);
    return seasons.length > 1 ? seasons : [];
  }, [episodesOrChapters, type]);

  // Scope items to the currently selected season when a season filter is active
  const seasonScopedItems = useMemo(() => {
    if (availableSeasons.length > 0) {
      const targetS =
        selectedSeason !== "all"
          ? Number(selectedSeason)
          : Number(availableSeasons[0]);
      return episodesOrChapters.filter(
        (item) =>
          item.season !== undefined &&
          item.season !== null &&
          Number(item.season) === targetS,
      );
    }
    return episodesOrChapters;
  }, [episodesOrChapters, availableSeasons, selectedSeason]);

  const watchedCount = useMemo(() => {
    if (!seasonScopedItems || seasonScopedItems.length === 0) return 0;
    return seasonScopedItems.filter((item) => isItemWatched(item)).length;
  }, [seasonScopedItems, isItemWatched]);

  const showWatchedSort =
    watchedCount > 0 && watchedCount < (seasonScopedItems?.length || 0);

  // List header overview: "Watched 5/11 · Downloaded 9/11 · Missing: 4, 7".
  const progressSummary = useMemo(() => {
    const isVideo = type === "Anime" || type === "Movies";
    const raw = isVideo
      ? details?.DownloadedEpisodes
      : details?.DownloadedChapters;
    const list = Array.isArray(raw)
      ? raw
      : [...(raw?.sub || []), ...(raw?.dub || []), ...(raw?.hsub || [])];
    // Season-tagged downloads ("s2_e5") count for the season on screen (the first one when showing all).
    const season =
      availableSeasons.length > 0
        ? selectedSeason !== "all"
          ? Number(selectedSeason)
          : Number(availableSeasons[0])
        : 1;
    const downloaded = new Set();
    for (const entry of list) {
      const tagged = /^s(\d+)_e([\d.]+)$/i.exec(String(entry));
      if (tagged) {
        if (Number(tagged[1]) === season) downloaded.add(Number(tagged[2]));
      } else if (!isNaN(parseFloat(entry))) {
        downloaded.add(parseFloat(entry));
      }
    }

    const statuses =
      (isVideo
        ? historyProgress?.episodesStatus
        : historyProgress?.chaptersStatus) || [];
    const watchedInHistory = new Set(
      statuses
        .filter(
          (h) =>
            h.isCompleted &&
            (availableSeasons.length === 0 ||
              (h.season ? Number(h.season) === season : season <= 1)),
        )
        .map((h) => Number(h.number)),
    ).size;
    const watched = Math.max(
      watchedCount,
      watchedInHistory,
      type === "Anime" ? Number(malWatched) || 0 : 0,
    );

    const total =
      availableSeasons.length > 0
        ? seasonScopedItems.length
        : Number(totalItemsCount) || seasonScopedItems.length;
    // Gaps: whole numbers below the highest downloaded one that are not downloaded.
    const highest = Math.max(0, ...[...downloaded].filter(Number.isInteger));
    const missing = [];
    for (let n = 1; n < highest; n++) if (!downloaded.has(n)) missing.push(n);

    return { watched, downloaded: downloaded.size, total, missing };
  }, [
    availableSeasons,
    details,
    historyProgress,
    malWatched,
    seasonScopedItems,
    selectedSeason,
    totalItemsCount,
    type,
    watchedCount,
  ]);

  const userSelectedSeasonRef = useRef(false);

  // Automatically select the last playing season, or Season 1, when availableSeasons or historyProgress changes
  useEffect(() => {
    userSelectedSeasonRef.current = false;
    infoScrollRestoredRef.current = false;
  }, [id, type]);

  useEffect(() => {
    if (
      loading ||
      !details ||
      !infoWrapperRef.current ||
      infoScrollRestoredRef.current
    ) {
      return;
    }
    const savedScroll =
      useUIStore.getState().infoView[infoStateKey]?.scrollTop || 0;
    if (savedScroll > 0) {
      requestAnimationFrame(() => {
        if (infoWrapperRef.current) {
          infoWrapperRef.current.scrollTop = savedScroll;
        }
      });
    }
    infoScrollRestoredRef.current = true;
  }, [loading, details, infoStateKey]);

  const handleInfoScroll = useCallback(
    (e) => {
      const top = e.target.scrollTop;
      if (infoScrollTimerRef.current) clearTimeout(infoScrollTimerRef.current);
      infoScrollTimerRef.current = setTimeout(() => {
        setInfoViewState(infoStateKey, { scrollTop: top });
      }, 200);
    },
    [infoStateKey, setInfoViewState],
  );

  useEffect(() => {
    if (userSelectedSeasonRef.current) return;
    if (propTargetSeason !== undefined && propTargetSeason !== null) {
      if (availableSeasons.includes(Number(propTargetSeason))) {
        setSelectedSeason(String(propTargetSeason));
        return;
      }
    }
    const savedSeason =
      useUIStore.getState().infoView[`${type}:${id}`]?.selectedSeason;
    if (
      savedSeason &&
      (savedSeason === "all" || availableSeasons.includes(Number(savedSeason)))
    ) {
      if (availableSeasons.length > 0) {
        setSelectedSeason(savedSeason);
        return;
      }
    }
    if (availableSeasons.length > 0) {
      const last = historyProgress?.lastProgress;
      let targetSeason =
        last?.season !== undefined && last?.season !== null
          ? Number(last.season)
          : null;
      if (
        last?.isCompleted &&
        episodesOrChapters.length > 0 &&
        targetSeason !== null
      ) {
        // If last played episode is completed, check if it was the last ep of its season
        const epsOfThisSeason = episodesOrChapters.filter(
          (ep) => (ep.season ? Number(ep.season) : 1) === targetSeason,
        );
        const maxEpInSeason = Math.max(
          ...epsOfThisSeason.map((ep) => Number(ep.number) || 0),
        );
        if (Number(last.number) >= maxEpInSeason) {
          const nextS = targetSeason + 1;
          if (availableSeasons.includes(nextS)) {
            targetSeason = nextS;
          }
        }
      }
      if (targetSeason !== null && availableSeasons.includes(targetSeason)) {
        setSelectedSeason(String(targetSeason));
      } else {
        setSelectedSeason(String(availableSeasons[0]));
      }
    } else {
      setSelectedSeason("all");
    }
  }, [
    id,
    type,
    availableSeasons,
    historyProgress?.lastProgress,
    propTargetSeason,
    episodesOrChapters,
  ]);

  const sortedItems = useMemo(() => {
    // Apply season filter first (for Movies/Series with multiple seasons)
    const seasonFiltered = seasonScopedItems;

    // Season-aware sorter: by season ASC then by episode number
    const seasonAwareSort = (a, b) => {
      const sA =
        a.season !== undefined && a.season !== null ? Number(a.season) : 1;
      const sB =
        b.season !== undefined && b.season !== null ? Number(b.season) : 1;
      const nA = parseFloat(a.number) || 0;
      const nB = parseFloat(b.number) || 0;

      if (sortOrder === "desc" || sortDirection === "desc") {
        if (sA !== sB) return sB - sA;
        return nB - nA;
      } else {
        if (sA !== sB) return sA - sB;
        return nA - nB;
      }
    };

    if (sortOrder === "downloaded") {
      const matched = seasonFiltered.filter((item) =>
        isItemFullyDownloaded(item),
      );
      if (matched.length > 0 || seasonFiltered.length > 0) {
        return matched.sort(seasonAwareSort);
      }

      const rawList =
        type === "Anime" || type === "Movies"
          ? Array.isArray(details?.DownloadedEpisodes)
            ? details.DownloadedEpisodes
            : [
                ...(details?.DownloadedEpisodes?.sub || []),
                ...(details?.DownloadedEpisodes?.dub || []),
              ]
          : details?.DownloadedChapters || [];

      const activeSeasonFilter =
        availableSeasons.length > 0 && selectedSeason !== "all"
          ? Number(selectedSeason)
          : null;

      const fallbackEntries = [];
      const seenKeys = new Set();
      for (const entry of rawList) {
        const sMatch =
          typeof entry === "string"
            ? entry.match(/^s(\d+)_e(\d+(?:\.\d+)?)$/i)
            : null;
        const entrySeason = sMatch ? parseInt(sMatch[1], 10) : 1;
        const entryNum = sMatch ? parseFloat(sMatch[2]) : Number(entry);
        if (isNaN(entryNum)) continue;
        if (activeSeasonFilter !== null && entrySeason !== activeSeasonFilter) {
          continue;
        }
        const key = `${entrySeason}:${entryNum}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        fallbackEntries.push({ season: entrySeason, num: entryNum });
      }
      fallbackEntries.sort((a, b) =>
        a.season !== b.season ? a.season - b.season : a.num - b.num,
      );

      return fallbackEntries.map(({ season: s, num }) => {
        if (type === "Anime" || type === "Movies") {
          const subList = details?.DownloadedEpisodes?.sub || [];
          const dubList = details?.DownloadedEpisodes?.dub || [];
          const localLangs = [];
          if (subList.map(Number).includes(num)) localLangs.push("sub");
          if (dubList.map(Number).includes(num)) localLangs.push("dub");
          if (localLangs.length === 0) localLangs.push("sub");
          return {
            id: `local-ep-s${s}-${num}`,
            number: String(num),
            season: s,
            title: `Episode ${num}`,
            hasDub: dubList.map(Number).includes(num),
            langs: localLangs,
          };
        }
        return {
          id: `local-ch-${num}`,
          number: String(num),
          title: `Chapter ${num}`,
        };
      });
    }

    if (sortOrder === "watched") {
      const watchedList = seasonFiltered.filter((item) => isItemWatched(item));
      return watchedList.sort(seasonAwareSort);
    }

    if (sortOrder === "unwatched") {
      const unwatchedList = seasonFiltered.filter(
        (item) => !isItemWatched(item),
      );
      return unwatchedList.sort(seasonAwareSort);
    }

    return [...seasonFiltered].sort(seasonAwareSort);
  }, [
    seasonScopedItems,
    episodesOrChapters,
    sortOrder,
    sortDirection,
    selectedSeason,
    availableSeasons,
    details?.DownloadedEpisodes,
    details?.DownloadedChapters,
    dubSelect,
    isItemWatched,
  ]);

  const filteredItems = useMemo(() => {
    if (!episodeSearchQuery.trim()) return sortedItems;
    const query = episodeSearchQuery.toLowerCase().trim();
    return sortedItems.filter((item) => {
      const numStr = String(item.number || "");
      const titleStr = String(item.title || "").toLowerCase();
      return numStr.includes(query) || titleStr.includes(query);
    });
  }, [sortedItems, episodeSearchQuery]);

  useEffect(() => {
    if (window.sharedStateAPI && window.sharedStateAPI.getSettings) {
      window.sharedStateAPI
        .getSettings(["installedExtensions", "enableCast"])
        .then((settingsData) => {
          setInstalledExtensions(
            settingsData.settings?.installedExtensions || null,
          );
          setEnableCast(Boolean(settingsData.settings?.enableCast));
        })
        .catch((err) =>
          console.error("Failed to load extensions for icons:", err),
        );
    }
  }, []);

  const getProviderIcon = (name) => {
    if (!name || !installedExtensions) return null;
    const list = installedExtensions[type];
    const cleanName = String(name).toLowerCase().replace(/^@/, "");
    const ext = list?.find((e) => {
      const eName = String(e.name || "").toLowerCase();
      const eUnique = String(e.uniqueId || "")
        .toLowerCase()
        .replace(/^@/, "");
      return (
        eName === cleanName ||
        eUnique === cleanName ||
        cleanName.endsWith(`/${eName}`) ||
        cleanName === `${(e.repoOwner || "").toLowerCase()}/${eName}`
      );
    });
    return ext?.icon || null;
  };

  const hasAutoPlayed = useRef(false);
  const lastFetchedKeyRef = useRef(null);

  const fetchDetails = async (isInitial = false) => {
    if (localMalProvider === "providers" || !id) {
      setDetails({
        error: propTitle
          ? `"${propTitle}" is not linked to a MAL ID yet. Search all providers below.`
          : "This entry is not mapped to any provider yet.",
      });
      setLoading(false);
      return;
    }
    if (isInitial) {
      setLoading(true);
    }
    try {
      const currentKey = `${id}_${type}_${localMalProvider}`;
      lastFetchedKeyRef.current = currentKey;

      const response = await fetch(`/api/info/${type}/${localMalProvider}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!response.ok)
        throw new Error(`HTTP ${response.status}: Failed to fetch media info`);
      const data = await response.json();
      setDetails(data);
      if (data && data.id) {
        if (data.id !== id) {
          const oldId = id;
          setId(data.id);
          if (onIdChange) onIdChange(oldId, data.id);
        }
      }
      if (data && data.provider && data.provider !== localMalProvider) {
        lastFetchedKeyRef.current = `${id}_${type}_${data.provider}`;
        setLocalMalProvider(data.provider);
      }

      if (isInitial) {
        const persistedInfoSort =
          useUIStore.getState().infoView[`${type}:${id}`]?.sortOrder;
        let savedSort = persistedInfoSort || null;
        if (!savedSort && window.sharedStateAPI && window.sharedStateAPI.getSettings) {
          try {
            const res = await window.sharedStateAPI.getSettings([
              "infoSortOrder",
            ]);
            savedSort = res?.settings?.infoSortOrder;
          } catch (_) {}
        }
        if (
          savedSort &&
          (savedSort === "asc" ||
            savedSort === "desc" ||
            savedSort === "downloaded")
        ) {
          setSortOrder(savedSort);
        } else {
          const isAnimePahe =
            data?.provider?.toLowerCase() === "animepahe" ||
            data?.provider?.toLowerCase() === "pahe";
          if (isAnimePahe) {
            setSortOrder("desc");
          } else {
            setSortOrder("asc");
          }
        }
      }

      if (data?.watched !== undefined) setMalWatched(data.watched);
      setMalStatus(data?.malStatus || "not_in_list");

      if (data?.MalLoggedIn && !data?.malid && data?.title) {
        setMalSearchQuery(data.title);
      }

      // Parse CustomTag JSON array
      const parsedTags = parseTags(data?.CustomTag);
      setCurrentTags(parsedTags);

      // Fetch custom tags
      const tagsRes = await fetch(`/api/local/tags/view/${type}`);
      const tagsData = await tagsRes.json();
      setCustomTags(tagsData);

      // Fetch history progress
      try {
        await fetchHistoryProgress();
      } catch (err) {
        console.error("Failed to fetch history progress:", err);
      }

      // Load first page of episodes/chapters
      await fetchItems(isInitial ? 1 : itemsPage, data?.provider, data);
    } catch (err) {
      console.error(err);
    } finally {
      if (isInitial) {
        setLoading(false);
      }
    }
  };

  const fetchItems = async (
    page = 1,
    providerName = details?.provider,
    fetchedDetails = details,
    append = false,
  ) => {
    setItemsLoading(true);
    try {
      const isAnime = type === "Anime" || type === "Movies";
      const response = await fetch("/api/info/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: fetchedDetails?.id || id,
          page: page,
          provider: providerName || fetchedDetails?.provider || "local source",
          type: type,
        }),
      });
      const data = await response.json();

      if (data?.DownloadedEpisodes || data?.DownloadedChapters) {
        setDetails((prev) => ({
          ...prev,
          DownloadedEpisodes:
            data.DownloadedEpisodes || prev?.DownloadedEpisodes,
          DownloadedChapters:
            data.DownloadedChapters || prev?.DownloadedChapters,
        }));
      }

      const resList = isAnime ? data?.episodes : data?.Chapters;

      if (resList && resList.length > 0) {
        if (append) {
          setEpisodesOrChapters((prev) => [...prev, ...resList]);
        } else {
          setEpisodesOrChapters(resList);
        }
        const hasNext = !!(
          data.hasNextPage ||
          (data.totalPages && data.currentPage
            ? data.currentPage < data.totalPages
            : false)
        );
        setItemsHasNext(hasNext);
        setItemsPage(page);
        if (data.totalPages) {
          setTotalPages(data.totalPages);
        } else {
          setTotalPages(1);
        }
        if (data.total) {
          setTotalItemsCount(data.total);
        } else if (data.totalItems) {
          setTotalItemsCount(data.totalItems);
        } else {
          setTotalItemsCount(resList.length);
        }
        if (hasNext && resList.length > 0) {
          setDetectedPageSize(resList.length);
        }
      } else {
        fallbackToDownloaded(fetchedDetails);
        setTotalPages(1);
      }
    } catch (err) {
      console.error(err);
      fallbackToDownloaded(fetchedDetails);
    } finally {
      setItemsLoading(false);
    }
  };

  const fallbackToDownloaded = (targetDetails = details) => {
    if (type === "Anime" || type === "Movies") {
      const dl = targetDetails?.DownloadedEpisodes;
      const subList = Array.isArray(dl) ? dl : dl?.sub || [];
      const dubList = Array.isArray(dl) ? dl : dl?.dub || [];
      const rawEntries = [...subList, ...dubList];
      const entryMap = new Map();
      for (const raw of rawEntries) {
        const sMatch =
          typeof raw === "string"
            ? raw.match(/^s(\d+)_e(\d+(?:\.\d+)?)$/i)
            : null;
        const epSeason = sMatch ? parseInt(sMatch[1], 10) : 1;
        const epNum = sMatch ? parseFloat(sMatch[2]) : Number(raw);
        if (isNaN(epNum)) continue;
        const key = `${epSeason}:${epNum}`;
        if (!entryMap.has(key)) {
          entryMap.set(key, {
            id: `local-ep-s${epSeason}-${epNum}`,
            number: epNum,
            season: epSeason,
            title: `Episode ${epNum}`,
            hasDub:
              dubList.includes(raw) || dubList.map(Number).includes(epNum),
          });
        }
      }
      const localEps = Array.from(entryMap.values()).sort((a, b) =>
        a.season !== b.season ? a.season - b.season : a.number - b.number,
      );
      if (localEps.length > 0) {
        setEpisodesOrChapters(localEps);
        setItemsHasNext(false);
        setTotalItemsCount(localEps.length);
      } else {
        setEpisodesOrChapters([]);
        setItemsHasNext(false);
        setTotalItemsCount(0);
      }
    } else {
      const chList = targetDetails?.DownloadedChapters || [];
      const allNums = [...chList].sort((a, b) => a - b);
      if (allNums.length > 0) {
        const localChs = allNums.map((num) => ({
          id: `local-ch-${num}`,
          number: num,
          title: `Chapter ${num}`,
        }));
        setEpisodesOrChapters(localChs);
        setItemsHasNext(false);
        setTotalItemsCount(allNums.length);
      } else {
        setEpisodesOrChapters([]);
        setItemsHasNext(false);
        setTotalItemsCount(0);
      }
    }
  };

  const getEpsPerPage = () => {
    const isAnimePahe = details?.provider?.toLowerCase() === "pahe";
    if (isAnimePahe) return detectedPageSize;
    return 30;
  };

  const [historyLoading, setHistoryLoading] = useState(true);

  // Cast to TV states
  const [showCastModal, setShowCastModal] = useState(false);
  const [castTargetEp, setCastTargetEp] = useState(null);
  const [castDevices, setCastDevices] = useState([]);
  const [isScanningCast, setIsScanningCast] = useState(false);
  const [isCasting, setIsCasting] = useState(false);
  const [activeCastDevice, setActiveCastDevice] = useState(null);
  const [activeCastTitle, setActiveCastTitle] = useState("");
  const [isCastConnecting, setIsCastConnecting] = useState(false);
  const [castConnectingStep, setCastConnectingStep] = useState("");
  const [isCastPlaying, setIsCastPlaying] = useState(true);

  // Cast configuration states: Quality and Subtitles
  const [castSources, setCastSources] = useState([]);
  const [castSubtitles, setCastSubtitles] = useState([]);
  const [isLoadingCastOptions, setIsLoadingCastOptions] = useState(false);
  const [castSelectedDevice, setCastSelectedDevice] = useState(null);
  const [castSelectedSource, setCastSelectedSource] = useState(null);
  const [castSelectedSubtitleUrl, setCastSelectedSubtitleUrl] =
    useState("none");

  const scanCastDevices = async (timeout = 3500) => {
    setIsScanningCast(true);
    try {
      const res = await fetch(`/api/cast/devices?timeout=${timeout}`);
      const data = await res.json();
      if (data.success && Array.isArray(data.devices)) {
        setCastDevices(data.devices);
        if (data.devices.length === 1 && !castSelectedDevice) {
          setCastSelectedDevice(data.devices[0]);
        }
      }
    } catch (e) {
      console.error("[InfoView] Error scanning cast devices:", e);
    } finally {
      setIsScanningCast(false);
    }
  };

  useEffect(() => {
    if (showCastModal) {
      scanCastDevices(3500);
    }
  }, [showCastModal]);

  const loadCastOptions = async (epItem) => {
    if (!epItem) return;
    setIsLoadingCastOptions(true);
    setCastSources([]);
    setCastSubtitles([]);
    setCastSelectedSource(null);
    setCastSelectedSubtitleUrl("none");

    try {
      const activeSubDub = historyProgress?.lastSubDub || dubSelect || "sub";
      const isDownloadedLocalCast = isDownloaded(
        epItem.number,
        activeSubDub,
        epItem.season ?? null,
      );

      if (isDownloadedLocalCast) {
        const watchRes = await apiPost("/api/watch", {
          ep: details?.id || id,
          epNum: epItem.number,
          Downloaded: true,
          subdub: activeSubDub,
          type: type || "Anime",
          season: epItem.season || 1,
        });
        const srcs =
          watchRes?.sources ||
          watchRes?.[activeSubDub]?.sources ||
          (Array.isArray(watchRes?.[activeSubDub])
            ? watchRes[activeSubDub]
            : []) ||
          [];
        const subs =
          watchRes?.subtitles ||
          watchRes?.[activeSubDub]?.subtitles ||
          watchRes?.sub?.subtitles ||
          [];

        const formattedSrcs = srcs.map((s, idx) => ({
          ...s,
          label: s.quality || s.name || `Downloaded Video ${idx + 1}`,
          isDownloaded: true,
        }));

        setCastSources(formattedSrcs);
        setCastSubtitles(subs);
        setCastSelectedSource(formattedSrcs[0] || null);

        const defaultSub =
          subs.find((s) => s.default) ||
          subs.find((s) =>
            (s.lang || s.label || "").toLowerCase().includes("english"),
          ) ||
          subs[0];
        setCastSelectedSubtitleUrl(defaultSub?.url || "none");
      } else {
        const watchRes = await apiPost("/api/watch", {
          ep: epItem.id || epItem.number,
          epNum: epItem.number,
          animeId: details?.id || id,
          Downloaded: false,
          subdub: activeSubDub,
          provider: details?.provider || "",
          type: type || "Anime",
        });

        const subs =
          watchRes?.subtitles ||
          watchRes?.[activeSubDub]?.subtitles ||
          watchRes?.sub?.subtitles ||
          [];

        let srcs = [];
        if (activeSubDub && Array.isArray(watchRes?.[activeSubDub]?.sources)) {
          srcs = watchRes[activeSubDub].sources;
        } else if (activeSubDub && Array.isArray(watchRes?.[activeSubDub])) {
          srcs = watchRes[activeSubDub];
        } else if (Array.isArray(watchRes?.sources)) {
          srcs = watchRes.sources;
        } else if (Array.isArray(watchRes?.sub?.sources)) {
          srcs = watchRes.sub.sources;
        }

        const formattedSrcs = srcs.map((s, idx) => {
          const q = s.quality || s.name || `Source ${idx + 1}`;
          const srv = s.name && s.name !== s.quality ? ` (${s.name})` : "";
          return {
            ...s,
            label: `${q}${srv}`,
          };
        });

        setCastSources(formattedSrcs);
        setCastSubtitles(subs);

        const preferredSrc =
          formattedSrcs.find(
            (s) => s.quality === "1080p" || s.label?.includes("1080p"),
          ) ||
          formattedSrcs.find(
            (s) => s.quality === "720p" || s.label?.includes("720p"),
          ) ||
          formattedSrcs[0] ||
          null;
        setCastSelectedSource(preferredSrc);

        const defaultSub =
          subs.find((s) => s.default) ||
          subs.find((s) =>
            (s.lang || s.label || "").toLowerCase().includes("english"),
          ) ||
          subs[0];
        setCastSelectedSubtitleUrl(defaultSub?.url || "none");
      }
    } catch (err) {
      console.error("[InfoView] Error loading cast options:", err);
    } finally {
      setIsLoadingCastOptions(false);
    }
  };

  const handleOpenCastModal = (targetItem) => {
    const item =
      targetItem ||
      (isSingleMovie ? movieItem : null) ||
      nextToPlayItem ||
      allSortedEpisodes[0];
    if (!item) {
      swalInfo(
        isSingleMovie ? "Movie Unavailable" : "No Episode Available",
        isSingleMovie
          ? "Movie source is not available to cast."
          : "Please select an episode to cast.",
      );
      return;
    }
    setCastTargetEp(item);
    setShowCastModal(true);
    loadCastOptions(item);
  };

  const handleStartCast = async (targetDevice = null) => {
    const device = targetDevice || castSelectedDevice;
    if (!castTargetEp || !device || !castSelectedSource) return;
    setIsCastConnecting(true);
    setCastConnectingStep("Resolving video stream...");

    try {
      const activeSubDub = historyProgress?.lastSubDub || dubSelect || "sub";
      let chosen = castSelectedSource;
      let rawUrl =
        typeof chosen.url === "string" ? chosen.url : chosen.url?.url || "";
      let streamHeaders = chosen.headers || {};
      let streamSubtitles = castSubtitles;

      if (chosen.isUnresolved || !rawUrl) {
        setCastConnectingStep("Resolving video server...");
        const srvRes = await apiPost("/api/watch/server", {
          animeId: details?.id || id,
          episodeId: castTargetEp.id || castTargetEp.number,
          serverId: chosen.id,
          serverName: chosen.name,
          subdub: activeSubDub,
          type: type || "Anime",
          provider: details?.provider || "",
        });
        if (srvRes?.url) {
          rawUrl = typeof srvRes.url === "string" ? srvRes.url : srvRes.url.url;
          streamHeaders = srvRes.headers || streamHeaders;
        }
        if (Array.isArray(srvRes?.subtitles) && srvRes.subtitles.length > 0) {
          streamSubtitles = srvRes.subtitles;
        }
      }

      if (!rawUrl) {
        throw new Error("Could not resolve video stream URL for casting.");
      }

      setCastConnectingStep(`Connecting to ${device.name || "TV"}...`);
      const epLabel = isSingleMovie
        ? "Movie"
        : `Episode ${castTargetEp.number}`;
      const castTitle = isSingleMovie
        ? details?.title || "Movie"
        : `${details?.title || "Stream"} - ${epLabel}`;

      const castRes = await fetch("/api/cast/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId: device.id,
          device: device,
          url: rawUrl,
          headers: streamHeaders,
          filePath: chosen.isDownloaded ? rawUrl : undefined,
          subtitles: streamSubtitles,
          selectedSubtitleUrl: castSelectedSubtitleUrl,
          subtitlesDisabled: castSelectedSubtitleUrl === "none",
          title: castTitle,
          position: 0,
          poster: details?.image || "",
        }),
      });

      const castData = await castRes.json();
      if (!castData.success) {
        throw new Error(castData.error || "Failed to start TV stream.");
      }

      setIsCasting(true);
      setActiveCastDevice(device);
      setActiveCastTitle(castTitle);
      setShowCastModal(false);
      setIsCastPlaying(true);
      swalSuccess(
        "Casting Started",
        isSingleMovie
          ? `Streaming ${details?.title || "movie"} to ${device.name || "TV"}`
          : `Streaming ${epLabel} to ${device.name || "TV"}`,
      );
    } catch (err) {
      console.error("[InfoView] Cast start error:", err);
      swalError(
        "Casting Failed",
        err.message || "Failed to start casting to device.",
      );
    } finally {
      setIsCastConnecting(false);
      setCastConnectingStep("");
    }
  };

  const handleStopCast = async () => {
    try {
      await fetch("/api/cast/stop", { method: "POST" });
    } catch (_) {}
    setIsCasting(false);
    setActiveCastDevice(null);
  };

  const handleToggleCastPlayPause = async () => {
    try {
      if (isCastPlaying) {
        await fetch("/api/cast/pause", { method: "POST" });
        setIsCastPlaying(false);
      } else {
        await fetch("/api/cast/play", { method: "POST" });
        setIsCastPlaying(true);
      }
    } catch (_) {}
  };

  const handleCastSeekRelative = async (deltaSecs) => {
    try {
      const res = await fetch("/api/cast/status");
      const st = await res.json();
      const currentPos = (st?.positionMs ? st.positionMs / 1000 : 0) || 0;
      const target = Math.max(0, currentPos + deltaSecs);
      await fetch("/api/cast/seek", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seconds: target }),
      });
    } catch (_) {}
  };

  useEffect(() => {
    if (!isCasting) return;
    const interval = setInterval(async () => {
      try {
        const res = await fetch("/api/cast/status");
        const status = await res.json();
        if (!status.isCasting) {
          setIsCasting(false);
          setActiveCastDevice(null);
        } else if (status.state === "PLAYING") {
          setIsCastPlaying(true);
        } else if (
          status.state === "PAUSED_PLAYBACK" ||
          status.state === "PAUSED"
        ) {
          setIsCastPlaying(false);
        }
      } catch (_) {}
    }, 3000);
    return () => clearInterval(interval);
  }, [isCasting]);

  const playItem = (targetItem, overrideSubDub = null) => {
    const activeSubDub = overrideSubDub || dubSelect;
    if (type === "Anime" || type === "Movies") {
      const targetSeason = isSingleMovie ? null : (targetItem.season ?? null);
      const resolvedSubDub =
        overrideSubDub ||
        ["sub", "dub", "hsub"].find((langKey) =>
          isDownloaded(targetItem.number, langKey, targetSeason),
        ) ||
        activeSubDub;
      const isDownloadedLocal = isDownloaded(
        targetItem.number,
        resolvedSubDub,
        targetSeason,
      );

      onWatch(
        details?.id || id,
        isDownloadedLocal ? targetItem.id || targetItem.number : targetItem.id,
        isDownloadedLocal,
        isDownloadedLocal ? resolvedSubDub : activeSubDub,
        episodesOrChapters,
        details?.DownloadedEpisodes,
        details?.title,
        details?.provider,
        details?.image,
        undefined, // malid passed by InfoView's onWatch wrapper
        isSingleMovie ? null : targetItem.season || 1,
        isSingleMovie,
      );
    } else {
      const isDownloadedLocal = (details?.DownloadedChapters || [])
        .map(Number)
        .includes(Number(targetItem.number));

      onRead(
        id,
        isDownloadedLocal ? targetItem.number : targetItem.id,
        isDownloadedLocal,
        episodesOrChapters,
        details?.DownloadedChapters,
        details?.title,
        details?.provider,
        details?.image,
      );
    }
  };

  const fetchHistoryProgress = useCallback(async () => {
    if (!id || !type) return;
    try {
      const progressRes = await fetch(
        `/api/history/progress?mediaId=${encodeURIComponent(id)}&type=${type}`,
      );
      if (progressRes.ok) {
        const progressData = await progressRes.json();
        setHistoryProgress(progressData);
        if (type === "Anime" && progressData.lastSubDub) {
          setDubSelect(progressData.lastSubDub);
        }
      }
    } catch (err) {
      console.error("Failed to fetch history progress:", err);
    } finally {
      setHistoryLoading(false);
    }
  }, [id, type]);

  useEffect(() => {
    fetchHistoryProgress();
    window.refreshInfoViewProgress = fetchHistoryProgress;

    const handleFocus = () => fetchHistoryProgress();
    const handleVisibility = () => {
      if (!document.hidden) fetchHistoryProgress();
    };

    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);
    const timer = setInterval(fetchHistoryProgress, 3000);

    return () => {
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
      clearInterval(timer);
      if (window.refreshInfoViewProgress === fetchHistoryProgress) {
        delete window.refreshInfoViewProgress;
      }
    };
  }, [fetchHistoryProgress]);

  useEffect(() => {
    setId(propId);
    setLocalMalProvider(propLocalMalProvider);
    hasAutoPlayed.current = false;
  }, [propId, propLocalMalProvider]);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsDropdownOpen(false);
      }
      if (
        providerDropdownRef.current &&
        !providerDropdownRef.current.contains(event.target)
      ) {
        setIsProviderDropdownOpen(false);
      }
      if (
        malStatusDropdownRef.current &&
        !malStatusDropdownRef.current.contains(event.target)
      ) {
        setIsMalStatusDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    const currentKey = `${id}_${type}_${localMalProvider}`;
    if (lastFetchedKeyRef.current === currentKey) {
      return;
    }
    fetchDetails(true);
  }, [id, type, localMalProvider]);

  useEffect(() => {
    if (window.sharedStateAPI && window.sharedStateAPI.on) {
      const handleDownloadComplete = (data) => {
        if (data.Type && type && data.Type.toLowerCase() !== type.toLowerCase())
          return;

        setDetails((prevDetails) => {
          if (!prevDetails) return prevDetails;

          const matchesId =
            data.id &&
            (String(data.id) === String(id) ||
              String(data.id) === String(prevDetails.id));
          const matchesMalid =
            data.malid &&
            prevDetails.malid &&
            String(data.malid) === String(prevDetails.malid);
          const matchesEpid =
            data.epid &&
            (String(data.epid).includes(String(id)) ||
              String(data.epid).includes(String(prevDetails.id)));

          if (matchesId || matchesMalid || matchesEpid) {
            const epNum = parseFloat(data.EpNum);
            if (isNaN(epNum)) return prevDetails;

            const updated = { ...prevDetails };
            if (type === "Anime" || type === "Movies") {
              const subdub = data.SubDub || "sub";
              const sKey =
                type === "Movies" &&
                data.season !== undefined &&
                data.season !== null
                  ? `s${data.season}_e${epNum}`
                  : null;
              if (Array.isArray(updated.DownloadedEpisodes)) {
                const current = updated.DownloadedEpisodes;
                const entryToAdd = sKey || epNum;
                if (!current.includes(entryToAdd)) {
                  updated.DownloadedEpisodes = [...current, entryToAdd];
                }
              } else if (
                updated.DownloadedEpisodes &&
                typeof updated.DownloadedEpisodes === "object"
              ) {
                const currentList = updated.DownloadedEpisodes[subdub] || [];
                const entryToAdd = sKey || epNum;
                if (!currentList.includes(entryToAdd)) {
                  updated.DownloadedEpisodes = {
                    ...updated.DownloadedEpisodes,
                    [subdub]: [...currentList, entryToAdd],
                  };
                }
              } else {
                updated.DownloadedEpisodes = sKey ? [sKey] : [epNum];
              }
            } else {
              const currentList = (updated.DownloadedChapters || []).map(
                Number,
              );
              if (!currentList.includes(epNum)) {
                updated.DownloadedChapters = [...currentList, epNum].sort(
                  (a, b) => a - b,
                );
              }
            }
            return updated;
          }
          return prevDetails;
        });

        fetchDetails(false);
      };

      const unsubscribe = window.sharedStateAPI.on(
        "download-complete",
        handleDownloadComplete,
      );
      const unsubscribeMigration = window.sharedStateAPI.on(
        "anime-id-updated",
        (data) => {
          if (data?.oldId && String(data.oldId) === String(id) && data?.newId) {
            setId(data.newId);
            setDetails((prev) => (prev ? { ...prev, id: data.newId } : prev));
            if (onIdChange) onIdChange(data.oldId, data.newId);
          }
        },
      );
      return () => {
        if (unsubscribe) unsubscribe();
        if (unsubscribeMigration) unsubscribeMigration();
      };
    }
  }, [id, type]);

  // Reset selection when switching dubSelect
  useEffect(() => {
    setSelectedItems(new Set());
  }, [dubSelect]);

  useEffect(() => {
    if (pendingPlayEpisodeNum && !itemsLoading) {
      const targetItem = episodesOrChapters.find(
        (item) => Number(item.number) === Number(pendingPlayEpisodeNum),
      );
      if (targetItem) {
        setPendingPlayEpisodeNum(null);
        playItem(targetItem);
      } else {
        setPendingPlayEpisodeNum(null);
      }
    }
  }, [episodesOrChapters, pendingPlayEpisodeNum, itemsLoading]);

  // Debounced search page auto-navigation
  useEffect(() => {
    const timer = setTimeout(() => {
      const num = parseInt(episodeSearchQuery);
      if (!isNaN(num) && num > 0) {
        const isAnimePahe =
          details?.provider?.toLowerCase() === "animepahe" ||
          details?.provider?.toLowerCase() === "pahe";
        if (isAnimePahe && totalPages > 1 && totalItemsCount > 0) {
          const epsPerPage = getEpsPerPage();
          const targetPage =
            1 + Math.floor((totalItemsCount - num) / epsPerPage);
          const safePage = Math.max(1, Math.min(totalPages, targetPage));
          if (safePage !== itemsPage) {
            fetchItems(safePage);
          }
        }
      }
    }, 500);

    return () => clearTimeout(timer);
  }, [
    episodeSearchQuery,
    totalPages,
    totalItemsCount,
    details,
    detectedPageSize,
    itemsPage,
  ]);

  const hasAnyDownloads = useMemo(() => {
    if (!details) return false;
    if (type === "Anime" || type === "Movies") {
      const dl = details.DownloadedEpisodes;
      if (Array.isArray(dl)) return dl.length > 0;
      const subList = dl?.sub || [];
      const dubList = dl?.dub || [];
      return subList.length > 0 || dubList.length > 0;
    } else {
      const chList = details.DownloadedChapters || [];
      return chList.length > 0;
    }
  }, [details, type]);

  const allSortedEpisodes = useMemo(() => {
    return [...episodesOrChapters].sort((a, b) => {
      const sA =
        a.season !== undefined && a.season !== null ? Number(a.season) : 1;
      const sB =
        b.season !== undefined && b.season !== null ? Number(b.season) : 1;
      if (sA !== sB) return sA - sB;
      return (parseFloat(a.number) || 0) - (parseFloat(b.number) || 0);
    });
  }, [episodesOrChapters]);

  const { nextToPlayItem, isCaughtUp, hasAnyProgress } = useMemo(() => {
    if (!allSortedEpisodes || allSortedEpisodes.length === 0) {
      return { nextToPlayItem: null, isCaughtUp: false, hasAnyProgress: false };
    }

    // 1. If targetNum (and targetSeason) is passed via props:
    if (propTargetNum) {
      const tNum = Number(propTargetNum);
      const tSeason = propTargetSeason ? Number(propTargetSeason) : null;
      const matched = allSortedEpisodes.find((ep) => {
        const epSeason = ep.season ? Number(ep.season) : 1;
        if (tSeason !== null && epSeason !== tSeason) return false;
        return Number(ep.number) === tNum;
      });
      if (matched) {
        return {
          nextToPlayItem: matched,
          isCaughtUp: false,
          hasAnyProgress: true,
        };
      }
    }

    // 2. Check history progress:
    const last = historyProgress?.lastProgress;
    if (last && (last.number !== undefined || last.season !== undefined)) {
      const lastSeason = last.season ? Number(last.season) : 1;
      const lastNum = Number(last.number);
      const curIdx = allSortedEpisodes.findIndex((ep) => {
        const epSeason = ep.season ? Number(ep.season) : 1;
        return epSeason === lastSeason && Number(ep.number) === lastNum;
      });

      if (curIdx >= 0) {
        if (last.isCompleted) {
          if (curIdx + 1 < allSortedEpisodes.length) {
            return {
              nextToPlayItem: allSortedEpisodes[curIdx + 1],
              isCaughtUp: false,
              hasAnyProgress: true,
            };
          } else {
            return {
              nextToPlayItem: null,
              isCaughtUp: true,
              hasAnyProgress: true,
            };
          }
        } else {
          return {
            nextToPlayItem: allSortedEpisodes[curIdx],
            isCaughtUp: false,
            hasAnyProgress: true,
          };
        }
      }
    }

    // 3. MAL watched (for Anime):
    if (type === "Anime" && malWatched && Number(malWatched) > 0) {
      const nextNum = Number(malWatched) + 1;
      const matched = allSortedEpisodes.find(
        (ep) => Number(ep.number) === nextNum,
      );
      if (matched) {
        return {
          nextToPlayItem: matched,
          isCaughtUp: false,
          hasAnyProgress: true,
        };
      } else if (Number(malWatched) >= allSortedEpisodes.length) {
        return { nextToPlayItem: null, isCaughtUp: true, hasAnyProgress: true };
      }
    }

    // 4. Default: first episode of the series
    return {
      nextToPlayItem: allSortedEpisodes[0],
      isCaughtUp: false,
      hasAnyProgress: false,
    };
  }, [
    allSortedEpisodes,
    historyProgress?.lastProgress,
    propTargetNum,
    propTargetSeason,
    malWatched,
    type,
  ]);

  const nextToPlay = nextToPlayItem ? Number(nextToPlayItem.number) : 1;
  const nextToPlaySeason = nextToPlayItem?.season
    ? Number(nextToPlayItem.season)
    : 1;

  const showContinueBtn =
    !historyLoading &&
    !itemsLoading &&
    !isCaughtUp &&
    episodesOrChapters.length > 0;

  const isNumberInRange = (num, rangeStr) => {
    const parts = rangeStr.split(",");
    for (let part of parts) {
      part = part.trim();
      if (!part) continue;
      if (part.includes("-")) {
        const [startStr, endStr] = part.split("-");
        const start = parseFloat(startStr);
        const end = parseFloat(endStr);
        if (!isNaN(start) && !isNaN(end)) {
          const min = Math.min(start, end);
          const max = Math.max(start, end);
          if (num >= min && num <= max) return true;
        }
      } else {
        const single = parseFloat(part);
        if (!isNaN(single) && num === single) return true;
      }
    }
    return false;
  };

  const validateRangeInput = (str) => {
    if (!str.trim()) return true;
    const parts = str.split(",");
    const partRegex = /^\s*\d+(?:\.\d+)?\s*(?:-\s*\d+(?:\.\d+)?\s*)?$/;
    return parts.every((part) => {
      const trimmed = part.trim();
      if (!trimmed) return false;
      return partRegex.test(trimmed);
    });
  };

  const handleSelectRange = (rangeStr, isSelect = true) => {
    if (!rangeStr.trim() || !validateRangeInput(rangeStr)) return;
    const nextSelected = new Set(selectedItems);

    const parts = rangeStr.split(",");
    for (let part of parts) {
      part = part.trim();
      if (!part) continue;
      if (part.includes("-")) {
        const [startStr, endStr] = part.split("-");
        const start = parseFloat(startStr);
        const end = parseFloat(endStr);
        if (!isNaN(start) && !isNaN(end)) {
          const min = Math.min(start, end);
          const max = Math.max(start, end);
          for (let i = Math.ceil(min); i <= Math.floor(max); i++) {
            if (isSelect) {
              nextSelected.add(i);
            } else {
              nextSelected.delete(i);
            }
          }
          if (isSelect) {
            nextSelected.add(start);
            nextSelected.add(end);
          } else {
            nextSelected.delete(start);
            nextSelected.delete(end);
          }
        }
      } else {
        const single = parseFloat(part);
        if (!isNaN(single)) {
          if (isSelect) {
            nextSelected.add(single);
          } else {
            nextSelected.delete(single);
          }
        }
      }
    }

    seasonScopedItems.forEach((item) => {
      if (!isItemUnavailable(item)) {
        const num = parseFloat(item.number);
        if (!isNaN(num) && isNumberInRange(num, rangeStr)) {
          if (isSelect) {
            nextSelected.add(num);
          } else {
            nextSelected.delete(num);
          }
        }
      }
    });

    setSelectedItems(nextSelected);
  };

  const handleItemClick = (e, item) => {
    if (isItemUnavailable(item)) return;

    if (
      e.target.closest("button") ||
      e.target.closest("select") ||
      e.target.closest("a")
    ) {
      return;
    }

    if (e.shiftKey) {
      return;
    }

    const nextSelected = new Set(selectedItems);
    const visibleNumbers = filteredItems.map((x) => Number(x.number));
    const currentNum = Number(item.number);
    const currentIndex = visibleNumbers.indexOf(currentNum);

    const isCtrl = e.ctrlKey || e.metaKey;

    if (isCtrl && lastClickedId !== null) {
      const lastIndex = visibleNumbers.indexOf(lastClickedId);
      if (lastIndex !== -1) {
        const start = Math.min(lastIndex, currentIndex);
        const end = Math.max(lastIndex, currentIndex);

        for (let i = start; i <= end; i++) {
          const targetItem = filteredItems[i];
          if (!isItemUnavailable(targetItem)) {
            nextSelected.add(Number(targetItem.number));
          }
        }
      }
    } else {
      if (nextSelected.has(currentNum)) {
        nextSelected.delete(currentNum);
      } else {
        nextSelected.add(currentNum);
      }
      setLastClickedId(currentNum);
    }
    setSelectedItems(nextSelected);
  };

  const handleSelectAll = () => {
    const nextSelected = new Set(selectedItems);
    const allSelected =
      selectableItems.length > 0 &&
      selectableItems.every((item) => selectedItems.has(Number(item.number)));

    if (allSelected) {
      selectableItems.forEach((item) => {
        nextSelected.delete(Number(item.number));
      });
    } else {
      selectableItems.forEach((item) => {
        nextSelected.add(Number(item.number));
      });
    }
    setSelectedItems(nextSelected);
  };

  const handleContinueWatchRead = async () => {
    if (!isSingleMovie && isCaughtUp) {
      return;
    }
    const targetItem =
      (isSingleMovie ? movieItem : null) ||
      nextToPlayItem ||
      allSortedEpisodes[0];
    const activeSubDub = historyProgress?.lastSubDub || dubSelect;

    if (targetItem) {
      if (!isSingleMovie && targetItem.season && availableSeasons.length > 0) {
        userSelectedSeasonRef.current = true;
        setSelectedSeason(String(targetItem.season));
      }
      playItem(targetItem, activeSubDub);
    } else {
      const isAnimePahe =
        details?.provider?.toLowerCase() === "animepahe" ||
        details?.provider?.toLowerCase() === "pahe";
      if (isAnimePahe && totalPages > 1 && totalItemsCount > 0) {
        const epsPerPage = getEpsPerPage();
        const targetPage =
          1 + Math.floor((totalItemsCount - nextToPlay) / epsPerPage);
        const safePage = Math.max(1, Math.min(totalPages, targetPage));
        setPendingPlayEpisodeNum(nextToPlay);
        await fetchItems(safePage);
      } else if (!hasAnyProgress && allSortedEpisodes.length > 0) {
        playItem(allSortedEpisodes[0], activeSubDub);
      }
    }
  };

  useEffect(() => {
    if (
      autoPlay &&
      !loading &&
      !itemsLoading &&
      !historyLoading &&
      !hasAutoPlayed.current
    ) {
      hasAutoPlayed.current = true;
      if (!isCaughtUp) {
        handleContinueWatchRead();
      }
    }
  }, [autoPlay, loading, itemsLoading, historyLoading, isCaughtUp]);

  const [downloadOptionsModal, setDownloadOptionsModal] = useState(null);

  const submitDownloadRequest = async ({
    singleItem = null,
    chosenLang = "sub",
    chosenQuality = "1080p",
    chosenSubtitles = null,
    useAudioTrackPills = false,
    probedSubtitleTracks = [],
    trackDownloadPref = null,
    dubLanguage = null,
  }) => {
    const isAnime = type === "Anime" || type === "Movies";
    const singleMulti = singleItem ? "Single" : "Multi";
    const endpoint = `/api/download/${type}/${singleMulti}`;

    try {
      if (isAnime && (useAudioTrackPills || probedSubtitleTracks.length > 0)) {
        const nextPref = {
          audio: useAudioTrackPills
            ? Array.isArray(chosenLang)
              ? chosenLang
              : chosenLang
                ? [chosenLang]
                : []
            : trackDownloadPref?.audio || [],
          subtitles: Array.isArray(chosenSubtitles) ? chosenSubtitles : [],
        };
        try {
          if (window.sharedStateAPI?.updateSetting) {
            await window.sharedStateAPI.updateSetting(
              "track_download_pref",
              nextPref,
            );
          } else {
            await fetch("/api/settings/update", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ track_download_pref: nextPref }),
            });
          }
        } catch (_) {}
      }

      const effectiveLang = dubLanguage ? "dub" : chosenLang;
      let bodyData = {};
      if (singleItem) {
        bodyData = {
          id: id,
          ep: { id: singleItem.id, number: singleItem.number },
          Title: details?.title,
          number: singleItem.number,
          provider: details?.provider,
          malid: details?.malid || details?.MalID,
          ...(isAnime
            ? {
                subdub: effectiveLang,
                quality: chosenQuality,
                selectedSubtitles: chosenSubtitles,
                ...(dubLanguage ? { dubLanguage } : {}),
              }
            : {}),
          season:
            singleItem.season !== undefined && singleItem.season !== null
              ? singleItem.season
              : selectedSeason !== "all"
                ? Number(selectedSeason)
                : type === "Movies" &&
                    (details?.type === "Movie" ||
                      (!availableSeasons.length &&
                        episodesOrChapters.length <= 1))
                  ? null
                  : 1,
        };
      } else {
        const itemsToDownload = [];
        selectedItems.forEach((num) => {
          const loadedItem =
            (selectedSeason !== "all" && availableSeasons.length > 0
              ? episodesOrChapters.find(
                  (item) =>
                    Number(item.number) === num &&
                    Number(item.season || 1) === Number(selectedSeason),
                )
              : null) ||
            episodesOrChapters.find((item) => Number(item.number) === num);
          if (loadedItem) {
            if (
              !isItemFullyDownloaded(loadedItem) &&
              !isItemUnavailable(loadedItem)
            ) {
              itemsToDownload.push({
                id: loadedItem.id,
                number: loadedItem.number,
                season:
                  loadedItem.season !== undefined && loadedItem.season !== null
                    ? loadedItem.season
                    : selectedSeason !== "all"
                      ? Number(selectedSeason)
                      : 1,
              });
            }
          } else {
            itemsToDownload.push({
              id: null,
              number: num,
              season: selectedSeason !== "all" ? Number(selectedSeason) : 1,
            });
          }
        });
        bodyData = {
          id: id,
          [isAnime ? "Episodes" : "Chapters"]: itemsToDownload,
          Title: details?.title,
          provider: details?.provider,
          malid: details?.malid || details?.MalID,
          ...(isAnime
            ? {
                SubDub: effectiveLang,
                quality: chosenQuality,
                selectedSubtitles: chosenSubtitles,
                ...(dubLanguage ? { dubLanguage } : {}),
              }
            : {}),
        };
      }

      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyData),
      });
      const data = await response.json();

      const isPartialOrFullSuccess =
        Boolean(data?.successCount && data.successCount > 0) ||
        (data?.message && /added\s+\d+\s+other/i.test(data.message));

      if (data?.error && !isPartialOrFullSuccess) {
        openConfirmDialog({
          title: "Download Error",
          text: data.message || "Failed to add to download queue.",
          confirmText: "OK",
          cancelText: null,
          variant: "danger",
        });
        return;
      }

      const isNotInLibrary =
        !currentTags || currentTags.length === 0 || !currentTags[0];
      if (isNotInLibrary) {
        await saveTags("Downloads", false);
        triggerPulse();
      }

      openConfirmDialog({
        title: "Queue Updated",
        text: data.message || "Added to download queue!",
        confirmText: "OK",
        cancelText: null,
        variant: "glass",
      });
      setSelectedItems(new Set());
      fetchDownloadsState();
    } catch (err) {
      console.error(err);
      openConfirmDialog({
        title: "Download Error",
        text: err?.message || "Failed to add to download queue.",
        confirmText: "OK",
        cancelText: null,
        variant: "danger",
      });
    }
  };

  // Download Trigger
  const handleDownload = async (singleItem = null) => {
    const probeId = singleItem ? singleItem.id || singleItem.number : "bulk";
    setProbingDownloadId(probeId);
    try {
      const isAnime = type === "Anime" || type === "Movies";

      if (!isAnime) {
        await submitDownloadRequest({ singleItem });
        return;
      }

      const targetEpisodes = singleItem
        ? [singleItem]
        : episodesOrChapters.filter((item) => {
            if (!selectedItems.has(Number(item.number))) return false;
            if (selectedSeason !== "all" && availableSeasons.length > 0) {
              return Number(item.season || 1) === Number(selectedSeason);
            }
            return true;
          });

      if (!targetEpisodes || targetEpisodes.length === 0) {
        openConfirmDialog({
          title: "No Items",
          text: "No episodes selected to download.",
          confirmText: "OK",
          cancelText: null,
          variant: "danger",
        });
        return;
      }

      let hasSub = false;
      let hasDub = false;
      let hasHsub = false;

      targetEpisodes.forEach((ep) => {
        const langs =
          ep.langs && Array.isArray(ep.langs) && ep.langs.length > 0
            ? ep.langs
            : ["sub"];

        if (langs.includes("sub")) hasSub = true;
        if (langs.includes("dub")) hasDub = true;
        if (langs.includes("hsub")) hasHsub = true;
      });

      const availableLangs = [];
      if (hasSub) availableLangs.push("sub");
      if (hasDub) availableLangs.push("dub");
      if (hasHsub) availableLangs.push("hsub");
      if (availableLangs.length === 0) availableLangs.push("sub");

      let defaultQuality = "1080p";
      let trackDownloadPref = null;
      try {
        if (window.sharedStateAPI?.getSettings) {
          const sRes = await window.sharedStateAPI.getSettings([
            "quality",
            "track_download_pref",
            "miruro_download_pref",
          ]);
          if (sRes?.settings?.quality) defaultQuality = sRes.settings.quality;
          trackDownloadPref =
            sRes?.settings?.track_download_pref ||
            sRes?.settings?.miruro_download_pref ||
            null;
        }
      } catch (_) {}

      const probeEp = singleItem || targetEpisodes[0];
      let availableQualities = [];
      let probedAudioTracks = [];
      let probedSubtitleTracks = [];

      if (probeEp?.id) {
        try {
          const probeController = new AbortController();
          const probeTimer = setTimeout(() => probeController.abort(), 8000);
          const probeAudioData = await apiPost(
            "/api/download/probe-audio",
            {
              ep: probeEp.id,
              provider: details?.provider,
              type: type || "Anime",
            },
            { signal: probeController.signal },
          );
          clearTimeout(probeTimer);

          if (Array.isArray(probeAudioData?.audioTracks)) {
            probedAudioTracks = probeAudioData.audioTracks;
          }
          if (Array.isArray(probeAudioData?.subtitleTracks)) {
            probedSubtitleTracks = probeAudioData.subtitleTracks;
          }
          if (
            Array.isArray(probeAudioData?.qualities) &&
            probeAudioData.qualities.length > 0
          ) {
            availableQualities = probeAudioData.qualities;
          }
        } catch (_) {}

        if (availableQualities.length === 0) {
          try {
            const probeController = new AbortController();
            const probeTimer = setTimeout(() => probeController.abort(), 4000);
            const probeData = await apiPost(
              "/api/watch",
              {
                ep: probeEp.id,
                epNum: probeEp.number,
                animeId: id,
                Downloaded: false,
                provider: details?.provider,
                type: type || "Anime",
              },
              { signal: probeController.signal },
            );
            clearTimeout(probeTimer);

            const rawSources = [
              ...(Array.isArray(probeData?.sources) ? probeData.sources : []),
              ...(Array.isArray(probeData?.sub?.sources)
                ? probeData.sub.sources
                : []),
              ...(Array.isArray(probeData?.dub?.sources)
                ? probeData.dub.sources
                : []),
              ...(Array.isArray(probeData?.hsub?.sources)
                ? probeData.hsub.sources
                : []),
            ];

            const foundQuals = new Set();
            rawSources.forEach((s) => {
              const qStr = String(s?.quality || s?.name || "").toLowerCase();
              const match = qStr.match(/(\d+)p/);
              if (match) foundQuals.add(`${match[1]}p`);
              else if (qStr.includes("1080")) foundQuals.add("1080p");
              else if (qStr.includes("720")) foundQuals.add("720p");
              else if (qStr.includes("480")) foundQuals.add("480p");
              else if (qStr.includes("360")) foundQuals.add("360p");
            });

            if (foundQuals.size > 0) {
              const standardOrder = ["1080p", "720p", "480p", "360p"];
              availableQualities = standardOrder.filter((q) =>
                foundQuals.has(q),
              );
              foundQuals.forEach((q) => {
                if (!availableQualities.includes(q)) availableQualities.push(q);
              });
            }
          } catch (_) {}
        }
      }

      if (availableQualities.length === 0) {
        availableQualities = ["1080p", "720p", "480p", "360p"];
      }

      const selectedQualityDefault = availableQualities.includes(defaultQuality)
        ? defaultQuality
        : availableQualities[0] || "1080p";

      const useAudioTrackPills = probedAudioTracks.length > 0;
      let langOptions = [];
      let selectedLangDefault = "sub";

      if (useAudioTrackPills) {
        langOptions = probedAudioTracks.map((t) => ({
          value: t.label,
          label: t.label,
          lang: (t.lang || "").toLowerCase(),
          isDubSource: Boolean(t.isDubSource),
        }));
        const savedAudios = Array.isArray(trackDownloadPref?.audio)
          ? trackDownloadPref.audio.map((a) => String(a).trim().toLowerCase())
          : [];
        const matchedSaved =
          savedAudios.length > 0
            ? langOptions.find((o) =>
                savedAudios.some(
                  (s) =>
                    o.label.toLowerCase() === s ||
                    o.label.toLowerCase().includes(s) ||
                    o.lang === s,
                ),
              )
            : null;
        const jpMatch = langOptions.find(
          (o) =>
            o.label.toLowerCase().includes("japanese") ||
            ["ja", "jp", "jpn"].includes(o.lang),
        );
        selectedLangDefault =
          matchedSaved?.value || jpMatch?.value || langOptions[0].value;
      } else {
        const cleanLangs = availableLangs.filter((l) => l !== "play");
        if (cleanLangs.length === 0) cleanLangs.push("sub");
        langOptions = cleanLangs.map((l) => ({
          value: l,
          label: l.toUpperCase(),
        }));
        selectedLangDefault = langOptions[0].value;
      }

      const savedSubs = Array.isArray(trackDownloadPref?.subtitles)
        ? trackDownloadPref.subtitles.map((s) => String(s).trim().toLowerCase())
        : null;
      const matchedSavedSub =
        savedSubs !== null
          ? probedSubtitleTracks.find((sub) =>
              savedSubs.some(
                (s) =>
                  sub.label.toLowerCase() === s ||
                  (sub.lang || "").toLowerCase() === s,
              ),
            )
          : null;
      const firstEnglishSub =
        probedSubtitleTracks.find(
          (sub) => sub.label.toLowerCase() === "english",
        ) ||
        probedSubtitleTracks.find((sub) =>
          ["en", "eng"].includes((sub.lang || "").toLowerCase()),
        );
      const selectedSubDefault =
        matchedSavedSub?.label ||
        firstEnglishSub?.label ||
        (probedSubtitleTracks[0]?.label ?? "");

      setDownloadOptionsModal({
        singleItem,
        description: isSingleMovie
          ? `Choose download options for ${details?.title || "this movie"}:`
          : singleItem
            ? `Choose download options for Episode ${singleItem.number}:`
            : `Choose download options for ${targetEpisodes.length} selected episodes:`,
        useAudioTrackPills,
        langOptions,
        subtitleOptions: probedSubtitleTracks.map((sub) => ({
          value: sub.label,
          label: sub.label,
        })),
        qualityOptions: availableQualities.map((q) => ({ value: q, label: q })),
        selectedLang: selectedLangDefault,
        selectedSub: selectedSubDefault,
        selectedQuality: selectedQualityDefault,
        probedSubtitleTracks,
        trackDownloadPref,
      });
    } catch (err) {
      console.error(err);
      openConfirmDialog({
        title: "Download Error",
        text: err?.message || "Failed to load download options.",
        confirmText: "OK",
        cancelText: null,
        variant: "danger",
      });
    } finally {
      setProbingDownloadId(null);
    }
  };

  const invalidateAllCatalogCaches = () => {
    invalidateCatalogCache([
      "Anime_mal",
      "Manga_mal",
      "Anime_local",
      "Manga_local",
      "Anime_provider",
      "Manga_provider",
    ]);
  };

  // MAL Status sync
  const handleMalSync = async () => {
    if (type === "Movies" || !details?.malid) return;
    if (malStatus === "not_in_list") {
      swalInfo(
        "Status Required",
        "Please select a watch status (e.g., Watching, Plan to Watch) to add this title to MyAnimeList.",
      );
      return;
    }
    setMalSyncing(true);
    try {
      const data = await apiPost("/api/mal/update", {
        malid: details.malid,
        episodes: malWatched,
        status: malStatus,
        type: type,
      });
      invalidateAllCatalogCaches();
      swalSuccess(
        "MAL Synced",
        data.text || data.title || "Updated MyAnimeList successfully!",
      );
    } catch (err) {
      console.error(err);
      swalError("Sync Failed", "MAL update failed.");
    } finally {
      setMalSyncing(false);
    }
  };

  const handleMalRemove = async () => {
    if (type === "Movies" || !details?.malid) return;

    const result = await swalConfirm(
      "Remove from MyAnimeList?",
      "Are you sure you want to remove this title from your MyAnimeList list?",
      "Yes, Remove",
    );

    if (!result.isConfirmed) return;

    setMalSyncing(true);
    try {
      const data = await apiPost("/api/mal/remove", {
        malid: details.malid,
        type: type,
      });

      if (data.icon === "success") {
        setMalStatus("not_in_list");
        invalidateAllCatalogCaches();
        swalSuccess(
          "Removed",
          data.title || "Successfully removed from MyAnimeList!",
        );
      } else {
        swalError("Failed", data.text || "Failed to remove entry.");
      }
    } catch (err) {
      console.error(err);
      swalError("Remove Failed", "MyAnimeList removal request failed.");
    } finally {
      setMalSyncing(false);
    }
  };

  const handleSetSingleTag = async (tagText) => {
    const trimmed = tagText ? tagText.trim() : "";
    await saveTags(trimmed);
  };

  const handleCreateCustomTag = async () => {
    const { value: customTagName } = await Swal.fire({
      title: "Create Custom Tag",
      input: "text",
      inputPlaceholder: "Enter tag name...",
      showCancelButton: true,
      background: "var(--bg-secondary)",
      color: "var(--text-main)",
      confirmButtonColor: "var(--accent)",
      cancelButtonColor: "var(--bg-tertiary)",
    });
    if (customTagName) {
      const trimmed = customTagName.trim();
      if (trimmed) {
        handleSetSingleTag(trimmed);
      }
    }
  };

  const saveTags = async (updatedTag, showSwal = true) => {
    try {
      const activeProvider =
        details?.provider &&
        details.provider !== "provider" &&
        details.provider !== "local source"
          ? details.provider
          : localMalProvider !== "provider" && localMalProvider !== "local"
            ? localMalProvider
            : undefined;

      const response = await fetch("/api/local/tags/add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: type,
          id: details?.id || id,
          provider: activeProvider,
          MalID: type === "Movies" ? null : details?.malid || details?.MalID,
          CustomTag: updatedTag,
        }),
      });
      const data = await response.json();
      if (!data.error) {
        invalidateAllCatalogCaches();
        setCurrentTags(updatedTag ? [updatedTag] : []);

        // Refresh custom tag list
        fetch(`/api/local/tags/view/${type}`)
          .then((res) => res.json())
          .then((tags) => setCustomTags(tags))
          .catch((err) => console.error(err));

        if (showSwal) {
          Swal.fire({
            title: "Library Updated",
            text: updatedTag
              ? `Status set to "${updatedTag}"`
              : "Removed from Library",
            icon: "success",
            toast: true,
            position: "top-end",
            showConfirmButton: false,
            timer: 2000,
            background: "var(--bg-secondary)",
            color: "var(--text-main)",
          });
        }
      }
    } catch (err) {
      console.error(err);
    }
  };

  const [linkTracker, setLinkTracker] = useState("mal");
  const [linkMode, setLinkMode] = useState("tracker");

  const startMalLink = (tracker = "mal", mode = "tracker") => {
    if (type === "Movies") return;
    setLinkTracker(tracker);
    setLinkMode(mode);
    setIsLinkingMal(true);
    const initialQuery = details?.title || "";
    setMalSearchQuery(initialQuery);
    if (initialQuery) {
      performMalSearch(initialQuery, tracker, mode);
    }
  };

  const performMalSearch = async (
    query,
    trackerOverride = null,
    modeOverride = null,
  ) => {
    const activeTracker = trackerOverride || linkTracker || "mal";
    const activeMode = modeOverride || linkMode || "tracker";
    const targetType =
      activeMode === "adaptation"
        ? type === "Manga"
          ? "Anime"
          : "Manga"
        : type;
    if (type === "Movies" || !query) return;
    setMalSearchLoading(true);
    try {
      let url = "";
      if (activeTracker === "anilist") {
        url = `/api/anilist/search?query=${encodeURIComponent(query)}&type=${encodeURIComponent(targetType)}`;
      } else if (activeTracker === "mangabaka") {
        url = `/api/mangabaka/search?query=${encodeURIComponent(query)}`;
      } else {
        const searchType = targetType === "Anime" ? "anime" : "manga";
        url = `/api/mal/search?query=${encodeURIComponent(query)}&type=${searchType}`;
      }
      const response = await fetch(url);
      const results = await response.json();
      setMalSearchResults(Array.isArray(results) ? results : []);
    } catch (err) {
      console.error(err);
      setMalSearchResults([]);
    } finally {
      setMalSearchLoading(false);
    }
  };

  const handleUnlinkTracker = async (tracker) => {
    try {
      const res = await fetch("/api/tracker/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type,
          id: details?.id,
          tracker,
          trackerId: null,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        invalidateAllCatalogCaches();
        setDetails((prev) =>
          prev
            ? {
                ...prev,
                malid: data.malid,
                anilistId: data.anilistId,
                mangabakaId: data.mangabakaId,
              }
            : prev,
        );
      }
    } catch (_) {}
  };

  const updateLinkedState = async (newMalId) => {
    try {
      const response = await fetch(`/api/info/${type}/${localMalProvider}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!response.ok)
        throw new Error(`HTTP ${response.status}: Failed to fetch media info`);
      const data = await response.json();
      setDetails(data);
      if (data?.malid) {
        setMalWatched(data.watched !== undefined ? data.watched : 0);
        setMalStatus(data.malStatus || "not_in_list");
      } else {
        setMalWatched(0);
        setMalStatus("not_in_list");
      }
    } catch (err) {
      console.error(err);
      setDetails((prev) => ({ ...prev, malid: newMalId }));
      if (!newMalId) {
        setMalWatched(0);
        setMalStatus("");
      }
    }
  };

  const handleProviderSwitch = async (newId, newProvider) => {
    const oldId = id;
    try {
      const res = await fetch("/api/metadata/switch-provider", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: type,
          oldId: oldId,
          newId: newId,
          newProvider: newProvider,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        swalError(
          res.status === 409 ? "Download in Queue" : "Switch Failed",
          data?.error || "Failed to switch extension.",
        );
        return false;
      }
      if (type === "Movies") {
        invalidateCatalogCache((k) => k.startsWith("Movies_"));
      }
    } catch (err) {
      console.error("Failed to migrate provider in database:", err);
      swalError("Switch Failed", err?.message || "Failed to switch extension.");
      return false;
    }
    setId(newId);
    setLocalMalProvider(newProvider);
    return true;
  };

  const handleMovieProviderSelect = async (
    targetProvider,
    forcePicker = false,
  ) => {
    if (!targetProvider || isSwitchingProvider) return;
    if (
      !forcePicker &&
      details?.provider &&
      details.provider.toLowerCase() === targetProvider.toLowerCase()
    ) {
      return;
    }

    const searchTitle = details?.title || id;
    setIsSwitchingProvider(true);
    try {
      const res = await fetch("/api/movies/resolve-provider", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetProvider,
          title: searchTitle,
          year: details?.aired || details?.released || null,
          mediaType: details?.type || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        swalError(
          "Extension Error",
          data?.error || `Could not search ${targetProvider}.`,
        );
        return;
      }

      if (!forcePicker && data.confidence === "high" && data.match?.id) {
        await handleProviderSwitch(data.match.id, data.targetProvider);
      } else {
        setMoviePickerQuery(searchTitle);
        setMoviePickerState({
          targetProvider: data.targetProvider,
          candidates: data.candidates || [],
        });
      }
    } catch (err) {
      swalError(
        "Extension Error",
        err?.message || `Failed to reach ${targetProvider}.`,
      );
    } finally {
      setIsSwitchingProvider(false);
    }
  };

  const performMoviePickerSearch = async (queryText) => {
    if (!moviePickerState?.targetProvider) return;
    const trimmed = String(queryText || "").trim();
    if (!trimmed) return;
    setMoviePickerLoading(true);
    try {
      const res = await fetch("/api/movies/resolve-provider", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetProvider: moviePickerState.targetProvider,
          title: details?.title || trimmed,
          year: details?.aired || details?.released || null,
          mediaType: details?.type || null,
          query: trimmed,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        swalError("Search Failed", data?.error || "Extension search failed.");
        return;
      }
      setMoviePickerState((prev) =>
        prev ? { ...prev, candidates: data.candidates || [] } : prev,
      );
    } catch (err) {
      swalError("Search Failed", err?.message || "Extension search failed.");
    } finally {
      setMoviePickerLoading(false);
    }
  };

  const selectMalTitle = async (selectedId, selectedItem = null) => {
    if (linkMode === "adaptation") {
      try {
        const effectiveId = details?.id || id;
        const res = await fetch("/api/adaptation/link", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sourceType: type,
            sourceId: effectiveId,
            sourceMalid: details?.malid || null,
            sourceTitle: details?.title || "",
            tracker: linkTracker,
            trackerId: selectedId,
            targetTitle: selectedItem?.title || "",
            targetImage: selectedItem?.image || null,
            targetMalid:
              linkTracker === "mal"
                ? selectedId
                : selectedItem?.malid || selectedItem?.idMal || null,
            targetAnilistId:
              linkTracker === "anilist"
                ? selectedId
                : selectedItem?.anilistId || null,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) {
          invalidateAllCatalogCaches();
          setIsLinkingMal(false);
          setMalSearchResults(null);
          const effectiveMalId =
            details?.malid || details?.MalID || details?.mal_id || null;
          const malParam = effectiveMalId
            ? `?malid=${encodeURIComponent(effectiveMalId)}`
            : "";
          fetch(
            `/api/relations/${type}/${encodeURIComponent(effectiveId)}${malParam}`,
          )
            .then((r) => (r.ok ? r.json() : null))
            .then((rel) => {
              if (rel) {
                setRelationsData({
                  watchOrder: Array.isArray(rel.watchOrder)
                    ? rel.watchOrder
                    : [],
                  adaptations: Array.isArray(rel.adaptations)
                    ? rel.adaptations
                    : [],
                  otherRelations: Array.isArray(rel.otherRelations)
                    ? rel.otherRelations
                    : [],
                });
              }
            })
            .catch(() => {});
          Swal.fire({
            title: "Adaptation Linked!",
            text: `Linked ${selectedItem?.title || "adaptation"} (${linkTracker.toUpperCase()}).`,
            icon: "success",
            background: "var(--bg-secondary)",
            color: "var(--text-main)",
            toast: true,
            position: "top-end",
            showConfirmButton: false,
            timer: 3000,
          });
        } else {
          swalError("Link Failed", data?.error || "Failed to link adaptation.");
        }
      } catch (err) {
        swalError("Link Failed", err.message);
      }
      return;
    }

    if (linkTracker === "anilist" || linkTracker === "mangabaka") {
      try {
        const res = await fetch("/api/tracker/link", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type,
            id: details.id,
            provider: details.provider || null,
            tracker: linkTracker,
            trackerId: selectedId,
            title: details.title,
            image: details.image || details.image_url || details.cover || null,
          }),
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          invalidateAllCatalogCaches();
          setIsLinkingMal(false);
          setMalSearchResults(null);
          setDetails((prev) =>
            prev
              ? {
                  ...prev,
                  malid: data.malid || prev.malid,
                  anilistId: data.anilistId || prev.anilistId,
                  mangabakaId: data.mangabakaId || prev.mangabakaId,
                }
              : prev,
          );
          Swal.fire({
            title: "Linked!",
            text: `Successfully linked to ${linkTracker === "anilist" ? "AniList" : "MangaBaka"}!`,
            icon: "success",
            background: "var(--bg-secondary)",
            color: "var(--text-main)",
            toast: true,
            position: "top-end",
            showConfirmButton: false,
            timer: 3000,
          });
        }
      } catch (err) {
        swalError("Link Failed", err.message);
      }
      return;
    }

    try {
      const epCount = Array.isArray(details.episodes)
        ? details.episodes.length
        : details.total_episodes ||
          details.totalEpisodes ||
          (typeof details.episodes === "number" ? details.episodes : null);
      const chapCount = Array.isArray(details.chapters)
        ? details.chapters.length
        : details.total_chapters ||
          details.totalChapters ||
          (typeof details.chapters === "number" ? details.chapters : null);

      const linkRes = await fetch("/api/mal/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: type,
          id: details.id,
          provider: details.provider,
          MalID: selectedId,
          title: details.title,
          image: details.image || details.image_url || details.cover || null,
          episodes: epCount,
          chapters: chapCount,
          metadata: {
            title: details.title,
            image: details.image || details.image_url || details.cover || null,
            type: details.type || type || null,
            episodes: epCount,
            chapters: chapCount,
            status: details.status || null,
          },
        }),
      });
      const linkData = await linkRes.json();
      if (!linkData.error) {
        invalidateAllCatalogCaches();
        setIsLinkingMal(false);
        setMalSearchResults(null);
        Swal.fire({
          title: "Linked!",
          text: "Successfully linked to MyAnimeList!",
          icon: "success",
          background: "var(--bg-secondary)",
          color: "var(--text-main)",
          confirmButtonColor: "var(--accent)",
          toast: true,
          position: "top-end",
          showConfirmButton: false,
          timer: 3000,
        });
        updateLinkedState(selectedId);
      } else {
        Swal.fire({
          title: "Error",
          text: linkData.message || "Failed to link.",
          icon: "error",
        });
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleUnlinkMal = async () => {
    if (type === "Movies") return;
    const confirmResult = await swalConfirm(
      "Unlink MyAnimeList?",
      "Are you sure you want to unlink this item from MyAnimeList?",
      "Yes, unlink",
    );
    if (!confirmResult.isConfirmed) return;

    try {
      const response = await fetch("/api/mal/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: type,
          id: details.id,
          provider: details.provider,
          MalID: "",
          title: details.title,
        }),
      });
      const data = await response.json();
      if (!data.error) {
        invalidateAllCatalogCaches();
        Swal.fire({
          title: "Unlinked",
          text: "MyAnimeList link removed.",
          icon: "success",
          background: "var(--bg-secondary)",
          color: "var(--text-main)",
          confirmButtonColor: "var(--accent)",
        }).then(() => {
          updateLinkedState(null);
        });
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Delete local catalog entry
  const currentMalId = details?.malid || details?.MalID || null;
  const [isAutoScheduled, setIsAutoScheduled] = useState(false);

  useEffect(() => {
    if (type !== "Anime" || (!id && !currentMalId)) return;
    fetch(
      `/api/schedule/status-item?id=${encodeURIComponent(id || "")}&malid=${encodeURIComponent(currentMalId || "")}`,
    )
      .then((r) => r.json())
      .then((res) => setIsAutoScheduled(Boolean(res?.scheduled)))
      .catch(() => {});
  }, [type, id, currentMalId]);

  const handleToggleAutoSchedule = async () => {
    try {
      if (isAutoScheduled) {
        await apiPost("/api/schedule/remove", { id, malid: currentMalId });
        setIsAutoScheduled(false);
        openConfirmDialog({
          title: "Removed",
          text: "Removed from Auto-Check Schedule.",
          confirmText: "OK",
          cancelText: null,
          variant: "glass",
        });
      } else {
        const dlEps = Array.isArray(details?.DownloadedEpisodes)
          ? details.DownloadedEpisodes.map(Number).filter((n) => !isNaN(n))
          : [];
        const maxDl = dlEps.length > 0 ? Math.max(...dlEps) : 0;
        const res = await apiPost("/api/schedule/add", {
          id,
          malid: currentMalId,
          title: details?.title || "Anime",
          image:
            details?.mal_image ||
            details?.image ||
            details?.scraper_image ||
            null,
          provider: details?.provider || "pahe",
          providerId: details?.provider_id || id,
          totalEpisodes:
            details?.totalEpisodes || details?.episodes?.length || null,
          lastDownloadedEpisode: maxDl,
        });
        if (res?.ok) {
          setIsAutoScheduled(true);
          openConfirmDialog({
            title: "Auto-Check Enabled",
            text: "Episodes will auto-download when available on your selected provider.",
            confirmText: "OK",
            cancelText: null,
            variant: "glass",
          });
        }
      }
    } catch (err) {
      openConfirmDialog({
        title: "Schedule Error",
        text: err.message || "Could not update schedule.",
        confirmText: "OK",
        cancelText: null,
        variant: "danger",
      });
    }
  };

  const handleDeleteLocal = async () => {
    const isAnime = type === "Anime" || type === "Movies";
    const allDownloaded = [];
    if (isAnime) {
      const dl = details?.DownloadedEpisodes;
      const subs = Array.isArray(dl) ? dl : dl?.sub || [];
      const dubs = Array.isArray(dl) ? [] : dl?.dub || [];
      const hsubs = Array.isArray(dl) ? [] : dl?.hsub || [];
      const uniqueNums = new Set([...subs, ...dubs, ...hsubs].map(Number));
      allDownloaded.push(...uniqueNums);
    } else {
      const chapters = details?.DownloadedChapters || [];
      allDownloaded.push(...chapters.map(Number));
    }

    if (allDownloaded.length === 0) return;

    await handleLocalDeleteFlow({
      numbers: allDownloaded,
      confirmTitle: isSingleMovie ? "Delete Movie?" : "Are you sure?",
      confirmText: isSingleMovie
        ? `Are you sure you want to delete the downloaded movie file for ${details?.title}?`
        : `Are you sure you want to delete all downloaded files for ${details?.title}?`,
      confirmBtn: isSingleMovie ? "Yes, delete movie" : "Yes, delete all",
      successTitle: "Deleted",
      successText: "Deleted successfully.",
      onComplete: () => fetchDetails(false),
    });
  };

  const handleLocalDeleteFlow = async ({
    numbers,
    items,
    season,
    subdub,
    confirmTitle,
    confirmText,
    confirmBtn,
    successTitle,
    successText,
    onComplete,
  }) => {
    const confirmResult = await swalConfirm(
      confirmTitle,
      confirmText,
      confirmBtn,
    );
    if (!confirmResult.isConfirmed) return;
    try {
      const data = await apiPost("/api/local/delete", {
        id,
        type,
        numbers,
        items,
        season,
        subdub,
      });
      if (!data.error) {
        swalSuccess(successTitle, successText);
        if (onComplete) onComplete();
      } else {
        swalError("Error", data.message);
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Delete single local episode file
  const handleDeleteEpisode = async (epNum, subdub = null, epSeason = null) => {
    const resolvedSeason = epSeason ?? activeSeasonNum;
    await handleLocalDeleteFlow({
      numbers: [epNum],
      items: [{ number: epNum, season: resolvedSeason }],
      season: resolvedSeason,
      subdub,
      confirmTitle: isSingleMovie ? "Delete Movie?" : "Delete Episode?",
      confirmText: isSingleMovie
        ? `Delete downloaded file for "${details?.title || id}"?`
        : `Delete downloaded file for Episode ${epNum}${resolvedSeason ? ` (Season ${resolvedSeason})` : ""}${subdub ? ` (${subdub})` : ""}?`,
      confirmBtn: "Yes, delete it",
      successTitle: "Deleted",
      successText: isSingleMovie
        ? "Movie file deleted."
        : "Episode file deleted.",
      onComplete: () => fetchDetails(),
    });
  };

  // Delete single local manga chapter file
  const handleDeleteChapter = async (chapNum) => {
    await handleLocalDeleteFlow({
      numbers: [chapNum],
      confirmTitle: "Delete Chapter?",
      confirmText: `Delete downloaded file for Chapter ${chapNum}?`,
      confirmBtn: "Yes, delete it",
      successTitle: "Deleted",
      successText: "Chapter file deleted.",
      onComplete: () => fetchDetails(),
    });
  };

  // Open file or folder in File Explorer / file manager
  const handleOpenFile = async (
    number = null,
    subdub = null,
    action = "open_folder",
    season = null,
  ) => {
    try {
      const res = await apiPost("/api/local/open", {
        type,
        id,
        number,
        subdub,
        action,
        season,
      });
      if (res.error) {
        swalError(
          "Error Opening File Location",
          res.message || "Failed to open directory.",
        );
      }
    } catch (err) {
      console.error(err);
      swalError("Error", "Failed to open directory.");
    }
  };

  // Bulk Delete Trigger
  const handleBulkDelete = async () => {
    const isAnime = type === "Anime" || type === "Movies";
    const selectedDownloaded = Array.from(selectedItems).filter((num) => {
      if (isAnime) {
        return (
          isDownloaded(num, "sub", activeSeasonNum) ||
          isDownloaded(num, "dub", activeSeasonNum)
        );
      } else {
        return isDownloaded(num);
      }
    });
    if (selectedDownloaded.length === 0) return;

    const itemsToDelete = selectedDownloaded.map((num) => {
      const match = (filteredItems || []).find(
        (it) => Number(it.number) === Number(num),
      );
      return {
        number: num,
        season: match?.season ?? activeSeasonNum ?? 1,
      };
    });

    const numbersToDelete = selectedDownloaded;
    await handleLocalDeleteFlow({
      numbers: numbersToDelete,
      items: itemsToDelete,
      season: activeSeasonNum,
      subdub: isAnime ? dubSelect : undefined,
      confirmTitle: `Delete Selected ${isAnime ? "Episode(s)" : "Chapter(s)"}?`,
      confirmText: `Are you sure you want to delete ${numbersToDelete.length} downloaded ${isAnime ? "episode(s)" : "chapter(s)"}?`,
      confirmBtn: "Yes, delete",
      successTitle: "Deleted",
      successText: `Successfully deleted ${numbersToDelete.length} ${isAnime ? "episode(s)" : "chapter(s)"}.`,
      onComplete: () => {
        setSelectedItems(new Set());
        fetchDetails();
      },
    });
  };

  // Mark items as read/completed or unread/unwatched
  const handleMarkRead = async (
    isCompleted,
    numbersList = null,
    itemsWithSeason = null,
  ) => {
    const targets = numbersList || Array.from(selectedItems);
    if (!targets || targets.length === 0) return;
    const numbers = [...targets].sort((a, b) => a - b);

    // Build items array with season info when available
    const items =
      itemsWithSeason ||
      numbers.map((num) => {
        const matchingEp =
          type === "Movies" || type === "Anime"
            ? filteredItems.find((it) => Number(it.number) === Number(num))
            : null;
        return {
          number: num,
          season: matchingEp?.season || 1,
        };
      });

    try {
      const res = await apiPost("/api/history/mark-read", {
        mediaId: id,
        type,
        items,
        numbers,
        isCompleted: Boolean(isCompleted),
        title: details?.title || "",
        provider: details?.provider || "",
        image: details?.image || "",
        malid: details?.malid || details?.id,
      });
      if (res?.success) {
        await fetchHistoryProgress();
        const actionLabel = isCompleted
          ? type === "Manga"
            ? "Read"
            : "Watched"
          : type === "Manga"
            ? "Unread"
            : "Unwatched";
        swalSuccess(`Marked ${numbers.length} item(s) as ${actionLabel}!`);
      } else {
        throw new Error(res?.error || "Failed to update history");
      }
    } catch (err) {
      console.error("Failed to update history:", err);
      swalError(err.message || "Failed to update history");
    }
  };

  const isItemUnavailable = (item) => {
    if (type !== "Anime") return false;
    const langs = getItemLangs(item, details, dubSelect);
    if (langs.includes("play")) return false;
    if (dubSelect === "sub") return !langs.includes("sub");
    if (dubSelect === "dub") return !langs.includes("dub");
    if (dubSelect === "hsub") return !langs.includes("hsub");
    return false;
  };

  if (loading) {
    return (
      <div className="loading-center-spinner">
        <img src="/images/loading.gif" alt="loading" className="u-style-17" />
        <p className="u-style-18">
          {loadingStatusText || "Loading details..."}
        </p>
      </div>
    );
  }

  if (!details || details.error) {
    return (
      <div className="info-wrapper">
        <div className="back-header">
          <button onClick={onBack} className="btn-back">
            <ArrowLeft size={20} />
            <span>{backText || "Back to Collection"}</span>
          </button>
        </div>
        <div
          className="glass-panel u-style-30"
          style={{ maxWidth: "850px", margin: "0 auto", width: "100%" }}
        >
          <img
            src="/images/image-404.png"
            alt="404 Not Found"
            className="u-style-31"
          />
          <h2 className="u-style-32">
            {type === "Manga"
              ? "Manga"
              : type === "Movies"
                ? "Movie / Series"
                : "Anime"}{" "}
            Data Not Found
          </h2>
          <p className="u-style-33">
            {details?.message ||
              `The requested ${type.toLowerCase()} could not be found or failed to load.`}
          </p>
          <div
            style={{
              display: "flex",
              gap: "10px",
              marginTop: "15px",
              flexWrap: "wrap",
              justifyContent: "center",
            }}
          >
            <button
              onClick={onBack}
              className="btn-back u-style-34"
              style={{ margin: 0 }}
            >
              <span>Go Back</span>
            </button>
            {currentTags && currentTags.length > 0 && (
              <button
                onClick={async () => {
                  const promptTitle = hasDownloads
                    ? "Delete & Remove from Library?"
                    : "Remove from Library";
                  const promptMessage = hasDownloads
                    ? `Are you sure you want to remove "${details?.title || id}"? This will delete all downloaded episodes/chapters and folder as well as remove the entry from your database.`
                    : `Are you sure you want to remove "${details?.title || id}" from your library?`;
                  const confirmBtn = hasDownloads
                    ? "Delete & Remove"
                    : "Remove";

                  const confirmed = await swalConfirm(
                    promptTitle,
                    promptMessage,
                    confirmBtn,
                  );
                  if (confirmed) {
                    await apiPost("/api/local/tags/add", {
                      type,
                      id,
                      MalID: details?.malid || details?.MalID,
                      CustomTag: "",
                      deleteFiles: hasDownloads,
                    });
                    if (onBack) onBack();
                  }
                }}
                className="btn-back u-style-34"
                style={{
                  backgroundColor: "var(--accent-red, #ef4444)",
                  border: "none",
                  margin: 0,
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                <Trash2 size={16} />
                <span>Remove from Library</span>
              </button>
            )}
          </div>

          {/* SIMILAR MAPPING SEARCH & MAL LINKING SECTION */}
          {type !== "Movies" && (
            <div
              style={{
                marginTop: "30px",
                borderTop: "1px solid rgba(255, 255, 255, 0.1)",
                paddingTop: "20px",
                width: "100%",
                textAlign: "left",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: "10px",
                  marginBottom: "10px",
                }}
              >
                <h3
                  style={{
                    fontSize: "1.1rem",
                    fontWeight: "600",
                    margin: 0,
                    color: "#fff",
                  }}
                >
                  {notFoundMode === "providers"
                    ? "Search Installed Providers"
                    : "Link to Database Mapping"}
                </h3>
                <div className="discover-sub-tabs">
                  <button
                    type="button"
                    className={`discover-sub-tab ${notFoundMode === "providers" ? "active" : ""}`}
                    onClick={() => {
                      setNotFoundMode("providers");
                      if (
                        providerSearchResults.length === 0 &&
                        mappingSearchQuery.trim()
                      ) {
                        handleProviderSearch(mappingSearchQuery);
                      }
                    }}
                  >
                    Search Providers
                  </button>
                  <button
                    type="button"
                    className={`discover-sub-tab ${notFoundMode === "mapping" ? "active" : ""}`}
                    onClick={() => {
                      setNotFoundMode("mapping");
                      if (
                        mappingResults.length === 0 &&
                        mappingSearchQuery.trim()
                      ) {
                        handleMappingSearch(mappingSearchQuery);
                      }
                    }}
                  >
                    Database Mapping
                  </button>
                </div>
              </div>
              <p
                style={{
                  fontSize: "0.85rem",
                  color: "#aaa",
                  marginBottom: "15px",
                }}
              >
                {notFoundMode === "providers"
                  ? "Search directly across all installed providers and open or link an entry."
                  : "Search for similar titles in mapping.db to link this entry and restore metadata."}
              </p>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (notFoundMode === "providers") {
                    handleProviderSearch();
                  } else {
                    handleMappingSearch();
                  }
                }}
                style={{ display: "flex", gap: "10px", marginBottom: "20px" }}
              >
                <input
                  type="text"
                  value={mappingSearchQuery}
                  onChange={(e) => setMappingSearchQuery(e.target.value)}
                  placeholder="Edit title to search..."
                  style={{
                    flex: 1,
                    padding: "10px 14px",
                    borderRadius: "8px",
                    border: "1px solid rgba(255, 255, 255, 0.2)",
                    background: "rgba(0, 0, 0, 0.4)",
                    color: "#fff",
                    outline: "none",
                  }}
                />
                <button
                  type="submit"
                  disabled={
                    notFoundMode === "providers"
                      ? isSearchingProviders
                      : isSearchingMapping
                  }
                  className="btn-back"
                  style={{
                    backgroundColor: "var(--accent-blue, #3b82f6)",
                    border: "none",
                    margin: 0,
                    display: "flex",
                    alignItems: "center",
                    gap: "6px",
                    padding: "0 18px",
                    cursor: "pointer",
                  }}
                >
                  <Search size={16} />
                  <span>
                    {(
                      notFoundMode === "providers"
                        ? isSearchingProviders
                        : isSearchingMapping
                    )
                      ? "Searching..."
                      : "Search"}
                  </span>
                </button>
              </form>

              {notFoundMode === "providers" ? (
                isSearchingProviders ? (
                  <div
                    style={{
                      textAlign: "center",
                      padding: "20px",
                      color: "#888",
                    }}
                  >
                    Searching installed providers...
                  </div>
                ) : providerSearchResults.length === 0 ? (
                  <div
                    style={{
                      textAlign: "center",
                      padding: "15px",
                      color: "#666",
                      fontSize: "0.9rem",
                    }}
                  >
                    No provider results found for "{mappingSearchQuery}".
                  </div>
                ) : (
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns:
                        "repeat(auto-fill, minmax(150px, 1fr))",
                      gap: "15px",
                      maxHeight: "360px",
                      overflowY: "auto",
                      paddingRight: "5px",
                    }}
                  >
                    {providerSearchResults.map((item, idx) => (
                      <div
                        key={`${item.provider}-${item.id}-${idx}`}
                        style={{
                          background: "rgba(255, 255, 255, 0.05)",
                          borderRadius: "8px",
                          padding: "10px",
                          display: "flex",
                          flexDirection: "column",
                          justifyContent: "space-between",
                          border: "1px solid rgba(255, 255, 255, 0.1)",
                        }}
                      >
                        <div
                          style={{
                            width: "100%",
                            height: "160px",
                            borderRadius: "6px",
                            overflow: "hidden",
                            marginBottom: "8px",
                            background: "#111",
                            position: "relative",
                          }}
                        >
                          <img
                            src={
                              item.image || item.image_url
                                ? `/api/image?url=${encodeURIComponent(item.image || item.image_url)}`
                                : "/images/image-404.png"
                            }
                            alt={item.title}
                            style={{
                              width: "100%",
                              height: "100%",
                              objectFit: "cover",
                            }}
                          />
                          <span
                            style={{
                              position: "absolute",
                              top: 6,
                              left: 6,
                              background: "rgba(0,0,0,0.78)",
                              color: "#c084fc",
                              padding: "2px 6px",
                              borderRadius: "4px",
                              fontSize: "0.7rem",
                              fontWeight: 600,
                            }}
                          >
                            {item.provider}
                          </span>
                        </div>
                        <div
                          style={{
                            fontSize: "0.85rem",
                            fontWeight: 600,
                            color: "#fff",
                            marginBottom: "8px",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            display: "-webkit-box",
                            WebkitLineClamp: 2,
                            WebkitBoxOrient: "vertical",
                          }}
                          title={item.title}
                        >
                          {item.title}
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            const knownMalId =
                              details?.malid ||
                              details?.MalID ||
                              (!isNaN(Number(id)) && Number(id) > 0
                                ? Number(id)
                                : null);
                            if (knownMalId) {
                              try {
                                await apiPost("/api/mal/link", {
                                  id: item.id,
                                  MalID: knownMalId,
                                  type,
                                  provider: item.provider,
                                  title: item.title,
                                  image: item.image || item.image_url || null,
                                });
                              } catch (_) {}
                            }
                            setId(item.id);
                            setLocalMalProvider(item.provider);
                            setDetails(null);
                          }}
                          style={{
                            width: "100%",
                            padding: "6px 10px",
                            borderRadius: "6px",
                            border: "none",
                            background: "var(--accent)",
                            color: "#fff",
                            fontSize: "0.8rem",
                            fontWeight: 600,
                            cursor: "pointer",
                          }}
                        >
                          {details?.malid ||
                          details?.MalID ||
                          (!isNaN(Number(id)) && Number(id) > 0)
                            ? "Link & Open"
                            : "Open"}
                        </button>
                      </div>
                    ))}
                  </div>
                )
              ) : isSearchingMapping ? (
                <div
                  style={{
                    textAlign: "center",
                    padding: "20px",
                    color: "#888",
                  }}
                >
                  Searching database mappings...
                </div>
              ) : mappingResults.length === 0 ? (
                <div
                  style={{
                    textAlign: "center",
                    padding: "15px",
                    color: "#666",
                    fontSize: "0.9rem",
                  }}
                >
                  No similar mapping results found for "{mappingSearchQuery}".
                </div>
              ) : (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns:
                      "repeat(auto-fill, minmax(150px, 1fr))",
                    gap: "15px",
                    maxHeight: "360px",
                    overflowY: "auto",
                    paddingRight: "5px",
                  }}
                >
                  {mappingResults.map((item, idx) => (
                    <div
                      key={item.malid || item.id || idx}
                      style={{
                        background: "rgba(255, 255, 255, 0.05)",
                        borderRadius: "8px",
                        padding: "10px",
                        display: "flex",
                        flexDirection: "column",
                        justifyContent: "space-between",
                        border: "1px solid rgba(255, 255, 255, 0.1)",
                      }}
                    >
                      <div
                        style={{
                          width: "100%",
                          height: "160px",
                          borderRadius: "6px",
                          overflow: "hidden",
                          marginBottom: "8px",
                          background: "#111",
                        }}
                      >
                        <img
                          src={
                            item.image || item.image_url
                              ? `/api/image?url=${encodeURIComponent(item.image || item.image_url)}`
                              : "/images/image-404.png"
                          }
                          alt={item.title}
                          style={{
                            width: "100%",
                            height: "100%",
                            objectFit: "cover",
                          }}
                          onError={(e) => {
                            e.target.onerror = null;
                            e.target.src = "/images/image-404.png";
                          }}
                        />
                      </div>
                      <div
                        style={{
                          fontSize: "0.8rem",
                          fontWeight: "600",
                          color: "#fff",
                          marginBottom: "4px",
                          display: "-webkit-box",
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: "vertical",
                          overflow: "hidden",
                        }}
                      >
                        {item.title || item.id}
                      </div>
                      {item.malid && (
                        <div
                          style={{
                            fontSize: "0.7rem",
                            color: "#3b82f6",
                            marginBottom: "8px",
                          }}
                        >
                          MAL ID: {item.malid}
                        </div>
                      )}
                      <button
                        onClick={() => handleLinkMappingItem(item)}
                        disabled={isLinkingMapping}
                        style={{
                          width: "100%",
                          padding: "8px",
                          borderRadius: "6px",
                          border: "none",
                          backgroundColor: "var(--accent-green, #10b981)",
                          color: "#fff",
                          fontSize: "0.75rem",
                          fontWeight: "600",
                          cursor: "pointer",
                        }}
                      >
                        {isLinkingMapping ? "Linking..." : "Link & Open"}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  const selectableItems = seasonScopedItems.filter(
    (item) => !isItemUnavailable(item),
  );
  const allSelectableSelected =
    selectableItems.length > 0 &&
    selectableItems.every((item) => selectedItems.has(Number(item.number)));

  const activeSeasonNum =
    availableSeasons.length > 0
      ? selectedSeason !== "all"
        ? Number(selectedSeason)
        : Number(availableSeasons[0])
      : null;
  const numToDownload = Array.from(selectedItems).filter((num) => {
    const downloaded =
      type === "Anime" || type === "Movies"
        ? isDownloaded(num, "sub", activeSeasonNum) ||
          isDownloaded(num, "dub", activeSeasonNum)
        : isDownloaded(num);
    return !downloaded;
  }).length;

  const numToDelete = Array.from(selectedItems).filter((num) => {
    const downloaded =
      type === "Anime" || type === "Movies"
        ? isDownloaded(num, "sub", activeSeasonNum) ||
          isDownloaded(num, "dub", activeSeasonNum)
        : isDownloaded(num);
    return downloaded;
  }).length;

  return (
    <div
      ref={infoWrapperRef}
      onScroll={handleInfoScroll}
      className="info-wrapper"
    >
      {details?.image && (
        <div
          className="info-blur-bg"
          style={{ backgroundImage: `url(${details.image})` }}
        />
      )}
      {/* Back Header */}
      <div className="back-header">
        <button onClick={onBack} className="btn-back">
          <ArrowLeft size={20} />
          <span>{backText || "Back to Collection"}</span>
        </button>
      </div>

      {/* Main Details Panel */}
      <div className="details-grid glass-panel">
        <div
          className="cover-wrapper"
          onClick={() => details?.image && setIsImageExpanded(true)}
          style={{ cursor: details?.image ? "pointer" : "default" }}
        >
          <img
            src={details?.image}
            alt={details?.title}
            className="cover-img"
            onError={(e) => {
              e.target.src = "/images/image-404.png";
            }}
          />
        </div>

        <div className="info-content">
          <div className="info-title-row">
            <h1 className="info-title">{details?.title}</h1>
            <button
              type="button"
              className={`btn-copy-title ${copiedTitle ? "copied" : ""}`}
              onClick={handleCopyTitle}
              title={copiedTitle ? "Copied!" : "Copy title"}
              aria-label="Copy title"
            >
              {copiedTitle ? <Check size={16} /> : <Copy size={16} />}
              <span className={`copy-badge ${copiedTitle ? "visible" : ""}`}>
                Copied!
              </span>
            </button>
          </div>

          <div className="tag-list">
            {(Array.isArray(details?.genres)
              ? details.genres
              : (details?.genres || "")
                  .split(",")
                  .map((g) => g.trim())
                  .filter(Boolean)
            ).map((genre) => (
              <span key={genre} className="info-tag">
                {genre}
              </span>
            ))}
            {details?.type && (
              <span className="info-tag-meta">
                {details.type.toUpperCase()}
              </span>
            )}
            {type === "Movies" &&
              (() => {
                const rawYear =
                  details?.releaseYear ||
                  details?.released ||
                  details?.aired ||
                  details?.year ||
                  enrichment?.releaseYear;
                const yrMatch = rawYear
                  ? String(rawYear).match(/\b(19\d{2}|20\d{2})\b/)
                  : null;
                const movieReleaseYear = yrMatch ? yrMatch[1] : null;
                if (!movieReleaseYear) return null;
                return (
                  <span className="info-tag-meta" title="Release Year">
                    {movieReleaseYear}
                  </span>
                );
              })()}
            {details?.nextEpisodeIn && (
              <span
                className="info-tag-schedule"
                title="Next release countdown"
              >
                <Film size={12} className="u-style-16" />
                {details.nextEpisodeIn}
              </span>
            )}
          </div>

          <MediaEnrichmentBadges enrichment={enrichment} />

          {(() => {
            const rawDescription = (details?.description || "")
              .replace(/\s*\[\s*more\s*\]\s*$/i, "")
              .trim();
            const isLongDesc = rawDescription.length > 200;
            const displayDesc =
              isLongDesc && !isDescExpanded
                ? rawDescription.slice(0, 200) + "..."
                : rawDescription || "No description available for this title.";
            return (
              <p className="info-description">
                {displayDesc}
                {isLongDesc && (
                  <button
                    type="button"
                    onClick={() => setIsDescExpanded(!isDescExpanded)}
                    style={{
                      background: "none",
                      border: "none",
                      color: "var(--accent-blue, #60a5fa)",
                      cursor: "pointer",
                      fontWeight: 600,
                      marginLeft: "6px",
                      padding: 0,
                      fontSize: "13px",
                      userSelect: "none",
                      WebkitUserSelect: "none",
                    }}
                  >
                    {isDescExpanded ? "Show Less" : "Show More"}
                  </button>
                )}
              </p>
            );
          })()}

          {details?.released && (
            <div className="meta-item">
              <strong>Released:</strong> {details.released}
            </div>
          )}
          {details?.author && (
            <div className="meta-item">
              <strong>Author:</strong> {details.author}
            </div>
          )}
          <MediaEnrichmentMeta enrichment={enrichment} />

          {/* Action Row containing Play Actions & Library/Tracking Controls */}
          <div className="actions-row">
            {/* Quick Resumption / Play Actions */}
            {isSingleMovie
              ? (() => {
                  const targetMovie = movieItem || {
                    id: details?.id || id,
                    number: 1,
                    season: null,
                    title: details?.title || "Movie",
                  };
                  const movieNum = Number(targetMovie.number || 1);
                  const movieDownloaded = isDownloaded(movieNum, null, null);
                  const movieDownloadedLang =
                    ["sub", "dub", "hsub"].find((langKey) =>
                      isDownloaded(movieNum, langKey, null),
                    ) ||
                    dubSelect ||
                    "sub";
                  const movieStatus = (
                    historyProgress?.episodesStatus || []
                  ).find(
                    (h) =>
                      Number(h.number) === movieNum &&
                      (!h.season || Number(h.season) === 1),
                  );
                  const movieCompleted = Boolean(movieStatus?.isCompleted);
                  const movieHasProgress = Boolean(
                    movieStatus &&
                    Number(movieStatus.currentTime) > 0 &&
                    !movieCompleted,
                  );
                  const movieQStatus = getItemQueueStatus(
                    movieNum,
                    null,
                    targetMovie.id,
                  );
                  const canPlayMovie =
                    !historyLoading &&
                    !itemsLoading &&
                    (episodesOrChapters.length > 0 || movieDownloaded);

                  return (
                    <>
                      <div className="quick-actions-wrapper">
                        {canPlayMovie && (
                          <Button
                            variant="glass"
                            size="md"
                            onClick={() =>
                              playItem(
                                targetMovie,
                                movieDownloaded ? movieDownloadedLang : null,
                              )
                            }
                            className="bg-transparent border-0 p-0 shadow-none"
                          >
                            <Play size={16} className="u-style-35" />
                            <span>
                              {movieHasProgress
                                ? `Resume Movie (${formatTime(movieStatus.currentTime)})`
                                : movieCompleted
                                  ? "Watch Movie Again"
                                  : movieDownloaded
                                    ? "Play Movie"
                                    : "Watch Movie"}
                            </span>
                          </Button>
                        )}

                        {movieDownloaded ? (
                          <>
                            <button
                              onClick={() =>
                                handleOpenFile(
                                  movieNum,
                                  movieDownloadedLang,
                                  "open_folder",
                                  null,
                                )
                              }
                              className="btn-action-base btn-watch-latest"
                              title="Open movie folder in File Manager"
                            >
                              <FolderOpen size={16} className="u-style-35" />
                              <span>Open Folder</span>
                            </button>
                            <button
                              onClick={handleDeleteLocal}
                              className="btn-action-base u-style-36"
                              title="Delete downloaded movie"
                            >
                              <Trash2 size={16} className="u-style-35" />
                              <span>Delete Download</span>
                            </button>
                          </>
                        ) : movieQStatus.inProgress ? (
                          <div
                            className="btn-action-base btn-watch-latest"
                            style={{ cursor: "default", gap: "8px" }}
                          >
                            <Loader2 size={15} className="spin" />
                            <span>
                              {movieQStatus.isQueued
                                ? "Queued for Download"
                                : `Downloading ${movieQStatus.pct}%`}
                            </span>
                          </div>
                        ) : (
                          localMalProvider !== "local" &&
                          episodesOrChapters.length > 0 && (
                            <button
                              onClick={() => handleDownload(targetMovie)}
                              className="btn-action-base btn-watch-latest"
                              disabled={probingDownloadId !== null}
                              title="Download movie for offline playback"
                            >
                              <Download size={16} className="u-style-35" />
                              <span>
                                {probingDownloadId ===
                                (targetMovie.id || targetMovie.number)
                                  ? "Checking Sources..."
                                  : "Download Movie"}
                              </span>
                            </button>
                          )
                        )}

                        {enableCast && (
                          <button
                            onClick={() => handleOpenCastModal(targetMovie)}
                            className={`btn-action-base btn-cast ${isCasting ? "active" : ""}`}
                            title="Cast movie to Smart TV (Samsung, LG, Sony, Roku, Chromecast)"
                          >
                            <Cast size={16} className="u-style-35" />
                            <span>
                              {isCasting
                                ? `Casting to ${activeCastDevice?.name || "TV"}`
                                : "Cast to TV"}
                            </span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            handleMarkRead(
                              !movieCompleted,
                              [movieNum],
                              [{ number: movieNum, season: 1 }],
                            )
                          }
                          className={`btn-action-base ${movieCompleted ? "btn-cast active" : "btn-watch-latest"}`}
                          title={
                            movieCompleted
                              ? "Mark movie as unwatched"
                              : "Mark movie as watched"
                          }
                        >
                          <CheckCircle2 size={16} className="u-style-35" />
                          <span>
                            {movieCompleted ? "Watched" : "Mark as Watched"}
                          </span>
                        </button>
                      </div>

                      {movieHasProgress && Number(movieStatus.duration) > 0 && (
                        <div
                          className="item-progress-bar-wrap"
                          style={{ marginTop: "10px", maxWidth: "360px" }}
                        >
                          <div className="item-progress-bar-bg">
                            <div
                              style={{
                                width: `${Math.min(100, Math.max(0, (Number(movieStatus.currentTime) / Number(movieStatus.duration)) * 100))}%`,
                                height: "100%",
                                backgroundColor: "var(--accent)",
                                borderRadius: "2px",
                              }}
                            />
                          </div>
                          <span className="item-progress-text">
                            {formatTime(movieStatus.currentTime)} /{" "}
                            {formatTime(movieStatus.duration)}
                          </span>
                        </div>
                      )}
                    </>
                  );
                })()
              : (showContinueBtn || hasAnyDownloads) && (
                  <div className="quick-actions-wrapper">
                    {showContinueBtn && (
                      <Button
                        variant="glass"
                        size="md"
                        onClick={handleContinueWatchRead}
                        className="bg-transparent border-0 p-0 shadow-none"
                      >
                        {type === "Manga" ? (
                          <BookOpen size={16} className="u-style-35" />
                        ) : (
                          <Play size={16} className="u-style-35" />
                        )}
                        {type === "Manga"
                          ? !hasAnyProgress
                            ? "Start reading Chapter 1"
                            : `Continue Reading Chapter ${nextToPlay}`
                          : !hasAnyProgress
                            ? "Start watching Episode 1"
                            : nextToPlayItem?.season &&
                                (type === "Movies" ||
                                  availableSeasons.length > 0)
                              ? `Continue Watching Season ${nextToPlaySeason} Episode ${nextToPlay}`
                              : `Continue Watching Episode ${nextToPlay}`}
                      </Button>
                    )}

                    {enableCast && type !== "Manga" && (
                      <button
                        onClick={() =>
                          handleOpenCastModal(
                            nextToPlayItem || allSortedEpisodes[0],
                          )
                        }
                        className={`btn-action-base btn-cast ${isCasting ? "active" : ""}`}
                        title="Cast episode to Smart TV (Samsung, LG, Sony, Roku, Chromecast)"
                      >
                        <Cast size={16} className="u-style-35" />
                        <span>
                          {isCasting
                            ? `Casting to ${activeCastDevice?.name || "TV"}`
                            : "Cast to TV"}
                        </span>
                      </button>
                    )}

                    {type === "Anime" &&
                      (isAutoScheduled ||
                        !(
                          String(details?.status || "")
                            .toLowerCase()
                            .includes("completed") ||
                          String(details?.status || "")
                            .toLowerCase()
                            .includes("finished")
                        )) && (
                        <Button
                          type="button"
                          variant="glass"
                          size="md"
                          onClick={handleToggleAutoSchedule}
                          className={`bg-transparent border-0 p-0 shadow-none ${isAutoScheduled ? "ring-1 ring-[var(--lq-accent)]/60" : ""}`}
                          title="Automatically check & download new episodes 1h after airing"
                        >
                          <CalendarClock size={16} />
                          <span>
                            {isAutoScheduled ? "Auto-Check On" : "Auto-Check"}
                          </span>
                        </Button>
                      )}

                    {hasAnyDownloads && (
                      <button
                        onClick={handleDeleteLocal}
                        className="btn-action-base u-style-36"
                      >
                        <Trash2 size={16} className="u-style-35" />
                        <span>Delete All Downloads</span>
                      </button>
                    )}
                  </div>
                )}

            {/* Mobile combined Listbox for Library Tags & Source Provider */}
            <div className="md:hidden w-full mt-2">
              {(() => {
                const activeProv =
                  details?.provider ||
                  (details?.linkedProviders &&
                    details.linkedProviders[0]?.provider);
                const installedMovies =
                  type === "Movies"
                    ? (details?.availableProviders || []).filter(
                        (p, index, self) =>
                          p.provider &&
                          self.findIndex((t) => t.provider === p.provider) ===
                            index,
                      )
                    : [];
                const canSwitchMovie =
                  type === "Movies" &&
                  (installedMovies.length > 1 ||
                    (installedMovies.length >= 1 &&
                      (!activeProv || activeProv === "local source")));
                const validLinked = (details?.linkedProviders || []).filter(
                  (p, index, self) =>
                    p.provider &&
                    p.provider !== "provider" &&
                    p.provider !== "local source" &&
                    self.findIndex((t) => t.provider === p.provider) === index,
                );
                const selectedValues = [
                  `tag:${currentTags[0] || ""}`,
                  ...(activeProv ? [`prov:${activeProv}`] : []),
                ];

                return (
                  <Listbox multiple value={selectedValues}>
                    <ListboxList className="max-h-56">
                      <ListboxGroup>
                        <ListboxGroupLabel>Library Tags</ListboxGroupLabel>
                        <ListboxItem
                          value="tag:"
                          onClick={() => handleSetSingleTag("")}
                        >
                          None (Not in Library)
                        </ListboxItem>
                        {customTags
                          .filter((tag) => tag !== "Downloads")
                          .map((tag) => (
                            <ListboxItem
                              key={`tag:${tag}`}
                              value={`tag:${tag}`}
                              onClick={() => handleSetSingleTag(tag)}
                            >
                              {tag}
                            </ListboxItem>
                          ))}
                        <ListboxItem
                          value="tag:__create_new__"
                          onClick={() => handleCreateCustomTag()}
                        >
                          <span className="flex items-center gap-1.5 text-[var(--lq-accent)] font-semibold">
                            <Plus size={13} />
                            Create Custom Tag...
                          </span>
                        </ListboxItem>
                      </ListboxGroup>

                      {(canSwitchMovie ||
                        validLinked.length > 1 ||
                        activeProv) && (
                        <ListboxGroup>
                          <ListboxGroupLabel>Source Provider</ListboxGroupLabel>
                          {canSwitchMovie
                            ? installedMovies.map((p) => (
                                <ListboxItem
                                  key={`prov:${p.provider}`}
                                  value={`prov:${p.provider}`}
                                  onClick={() => {
                                    if (p.provider !== activeProv) {
                                      handleMovieProviderSelect(p.provider);
                                    }
                                  }}
                                >
                                  {formatProviderLabel(
                                    p.provider,
                                    installedMovies,
                                  )}
                                </ListboxItem>
                              ))
                            : validLinked.length > 1
                              ? validLinked.map((p) => (
                                  <ListboxItem
                                    key={`prov:${p.provider}`}
                                    value={`prov:${p.provider}`}
                                    onClick={() => {
                                      if (p.provider !== activeProv) {
                                        handleProviderSwitch(p.id, p.provider);
                                      }
                                    }}
                                  >
                                    {formatProviderLabel(
                                      p.provider,
                                      validLinked,
                                    )}
                                  </ListboxItem>
                                ))
                              : activeProv && (
                                  <ListboxItem
                                    value={`prov:${activeProv}`}
                                    disabled
                                  >
                                    {activeProv === "local source"
                                      ? "Local Source"
                                      : formatProviderLabel(activeProv, [])}
                                  </ListboxItem>
                                )}
                        </ListboxGroup>
                      )}
                    </ListboxList>
                  </Listbox>
                );
              })()}
            </div>

            {/* Library Tags & Source Provider Selection */}
            <div className="tracking-group hidden md:flex">
              <div className="input-group u-style-37" ref={dropdownRef}>
                <label className="input-label">Library Tags</label>
                <Select
                  value={currentTags[0] || ""}
                  onValueChange={(nextVal) => {
                    if (nextVal === "__create_new__") {
                      handleCreateCustomTag();
                      return;
                    }
                    if (nextVal !== undefined) {
                      handleSetSingleTag(nextVal);
                    }
                  }}
                >
                  <SelectTrigger
                    className={`w-full justify-between gap-2 ${pulseDropdown ? "pulse-highlight" : ""}`}
                  >
                    <SelectValue>
                      {currentTags[0] || "None (Not in Library)"}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent className="z-[9999]">
                    <SelectItem value="">None (Not in Library)</SelectItem>
                    {customTags
                      .filter((tag) => tag !== "Downloads")
                      .map((tag) => (
                        <SelectItem key={tag} value={tag}>
                          {tag}
                        </SelectItem>
                      ))}
                    <SelectSeparator />
                    <SelectItem value="__create_new__">
                      <span className="flex items-center gap-1.5 text-[var(--lq-accent)] font-semibold">
                        <Plus size={14} />
                        Create Custom Tag...
                      </span>
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Source Provider selector */}
              <div className="input-group u-style-38" ref={providerDropdownRef}>
                <label className="input-label">Source Provider</label>
                {(() => {
                  const activeProv =
                    details?.provider ||
                    (details?.linkedProviders &&
                      details.linkedProviders[0]?.provider);

                  if (type === "Movies") {
                    const installedMovies = (
                      details?.availableProviders || []
                    ).filter(
                      (p, index, self) =>
                        p.provider &&
                        self.findIndex((t) => t.provider === p.provider) ===
                          index,
                    );
                    const canSwitchMovie =
                      installedMovies.length > 1 ||
                      (installedMovies.length >= 1 &&
                        (!activeProv || activeProv === "local source"));

                    if (canSwitchMovie) {
                      return (
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "8px",
                            position: "relative",
                          }}
                        >
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <Select
                              value={activeProv || ""}
                              disabled={isSwitchingProvider}
                              onValueChange={(nextProv) => {
                                if (nextProv && nextProv !== activeProv) {
                                  handleMovieProviderSelect(nextProv);
                                }
                              }}
                            >
                              <SelectTrigger className="w-full justify-between gap-2">
                                <span className="flex min-w-0 flex-1 items-center gap-2 truncate">
                                  {isSwitchingProvider ? (
                                    <Loader2
                                      size={15}
                                      className="spin shrink-0"
                                    />
                                  ) : (
                                    getProviderIcon(activeProv) && (
                                      <img
                                        src={getProviderIcon(activeProv)}
                                        alt=""
                                        style={{
                                          width: "16px",
                                          height: "16px",
                                          borderRadius: "3px",
                                          objectFit: "contain",
                                          flexShrink: 0,
                                        }}
                                      />
                                    )
                                  )}
                                  <SelectValue>
                                    {isSwitchingProvider
                                      ? "Matching..."
                                      : activeProv === "local source"
                                        ? "Local Source"
                                        : formatProviderLabel(
                                            activeProv,
                                            installedMovies,
                                          ) || "Select Extension"}
                                  </SelectValue>
                                </span>
                              </SelectTrigger>
                              <SelectContent className="z-[9999]">
                                {installedMovies.map((p) => (
                                  <SelectItem
                                    key={p.provider}
                                    value={p.provider}
                                  >
                                    <span className="flex items-center gap-2">
                                      {getProviderIcon(p.provider) && (
                                        <img
                                          src={getProviderIcon(p.provider)}
                                          alt=""
                                          style={{
                                            width: "16px",
                                            height: "16px",
                                            borderRadius: "3px",
                                            objectFit: "contain",
                                          }}
                                        />
                                      )}
                                      <span>
                                        {formatProviderLabel(
                                          p.provider,
                                          installedMovies,
                                        )}
                                      </span>
                                    </span>
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>

                          {activeProv &&
                            activeProv !== "local source" &&
                            installedMovies.some(
                              (p) => p.provider === activeProv,
                            ) && (
                              <button
                                type="button"
                                className="btn-watch-latest"
                                style={{
                                  height: "38px",
                                  padding: "0 10px",
                                  fontSize: "12px",
                                  flexShrink: 0,
                                }}
                                title="Re-match this title on the current extension"
                                disabled={isSwitchingProvider}
                                onClick={() =>
                                  handleMovieProviderSelect(activeProv, true)
                                }
                              >
                                <Search size={13} />
                              </button>
                            )}
                        </div>
                      );
                    }
                  }

                  const validLinked = (details?.linkedProviders || []).filter(
                    (p, index, self) =>
                      p.provider &&
                      p.provider !== "provider" &&
                      p.provider !== "local source" &&
                      self.findIndex((t) => t.provider === p.provider) ===
                        index,
                  );

                  if (validLinked.length > 1) {
                    return (
                      <Select
                        value={activeProv || ""}
                        onValueChange={(nextProv) => {
                          const target = validLinked.find(
                            (p) => p.provider === nextProv,
                          );
                          if (target) {
                            handleProviderSwitch(target.id, target.provider);
                          }
                        }}
                      >
                        <SelectTrigger className="w-full justify-between gap-2">
                          <span className="flex min-w-0 flex-1 items-center gap-2 truncate">
                            {getProviderIcon(activeProv) && (
                              <img
                                src={getProviderIcon(activeProv)}
                                alt=""
                                style={{
                                  width: "16px",
                                  height: "16px",
                                  borderRadius: "3px",
                                  objectFit: "contain",
                                  flexShrink: 0,
                                }}
                              />
                            )}
                            <SelectValue>
                              {formatProviderLabel(activeProv, validLinked)}
                            </SelectValue>
                          </span>
                        </SelectTrigger>
                        <SelectContent className="z-[9999]">
                          {validLinked.map((p) => (
                            <SelectItem key={p.provider} value={p.provider}>
                              <span className="flex items-center gap-2">
                                {getProviderIcon(p.provider) && (
                                  <img
                                    src={getProviderIcon(p.provider)}
                                    alt=""
                                    style={{
                                      width: "16px",
                                      height: "16px",
                                      borderRadius: "3px",
                                      objectFit: "contain",
                                    }}
                                  />
                                )}
                                <span>
                                  {formatProviderLabel(p.provider, validLinked)}
                                </span>
                              </span>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    );
                  } else if (activeProv) {
                    return (
                      <div className="provider-static-badge">
                        {activeProv === "local source" ? (
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "4px",
                            }}
                          >
                            <Folder size={12} /> Local Source
                          </span>
                        ) : (
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "6px",
                            }}
                          >
                            {getProviderIcon(activeProv) && (
                              <img
                                src={getProviderIcon(activeProv)}
                                alt=""
                                style={{
                                  width: "14px",
                                  height: "14px",
                                  borderRadius: "3px",
                                  objectFit: "contain",
                                }}
                              />
                            )}
                            {formatProviderLabel(activeProv)}
                          </span>
                        )}
                      </div>
                    );
                  } else {
                    return (
                      <div
                        className="provider-static-badge"
                        style={{ opacity: 0.8, color: "var(--text-muted)" }}
                      >
                        No provider has this aired yet
                      </div>
                    );
                  }
                })()}
              </div>
            </div>
            {type !== "Movies" && (details?.id || id) && (
              <div className="input-group">
                <label className="input-label">
                  {type === "Manga" ? "Anime Adaptation" : "Source Manga"}
                </label>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "6px",
                    flexWrap: "wrap",
                    minHeight: "38px",
                  }}
                >
                  {relationsData.adaptations.length > 0 ? (
                    relationsData.adaptations
                      .slice(0, 1)
                      .flatMap((adapt, idx) => {
                        const adaptType = type === "Manga" ? "Anime" : "Manga";
                        const chips = [];
                        if (adapt.malid) {
                          chips.push({
                            key: `mal-${adapt.malid}-${idx}`,
                            label: `MAL · ${adapt.malid}`,
                          });
                        }
                        if (adapt.anilistId) {
                          chips.push({
                            key: `al-${adapt.anilistId}-${idx}`,
                            label: `AniList · ${adapt.anilistId}`,
                          });
                        }
                        if (adapt.mangabakaId) {
                          chips.push({
                            key: `mb-${adapt.mangabakaId}-${idx}`,
                            label: `MangaBaka · ${adapt.mangabakaId}`,
                          });
                        }
                        if (chips.length === 0) {
                          chips.push({
                            key: `linked-${idx}`,
                            label: "Linked",
                          });
                        }
                        return chips.map((chip) => (
                          <span
                            key={chip.key}
                            className="mal-chip mal-chip-linked"
                            style={{
                              height: "34px",
                              padding: "0 10px",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "6px",
                              cursor: "pointer",
                              borderRadius: "8px",
                              background: "rgba(16, 185, 129, 0.14)",
                              border: "1px solid rgba(16, 185, 129, 0.4)",
                              color: "#34d399",
                              fontSize: "0.8rem",
                              fontWeight: 600,
                            }}
                            onClick={() =>
                              handleOpenRelatedItem(adapt, adaptType)
                            }
                            title={adapt.title || "Open adaptation"}
                          >
                            <span>{chip.label}</span>
                            <button
                              type="button"
                              onClick={handleUnlinkAdaptation}
                              title="Unlink adaptation"
                              style={{
                                background: "none",
                                border: "none",
                                color: "inherit",
                                cursor: "pointer",
                                padding: "0 0 0 2px",
                                display: "inline-flex",
                                alignItems: "center",
                                opacity: 0.75,
                              }}
                            >
                              <X size={13} />
                            </button>
                          </span>
                        ));
                      })
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => startMalLink("mal", "adaptation")}
                        className="btn-link-mal"
                        title={`Link ${type === "Manga" ? "Anime" : "Manga"} via MyAnimeList`}
                      >
                        + MAL
                      </button>
                      <button
                        type="button"
                        onClick={() => startMalLink("anilist", "adaptation")}
                        className="btn-link-mal"
                        title={`Link ${type === "Manga" ? "Anime" : "Manga"} via AniList`}
                      >
                        + AniList
                      </button>
                      <button
                        type="button"
                        onClick={() => startMalLink("mangabaka", "adaptation")}
                        className="btn-link-mal"
                        title={`Link ${type === "Manga" ? "Anime" : "Manga"} via MangaBaka`}
                      >
                        + MangaBaka
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Consolidated MyAnimeList Integration Box */}
          {type !== "Movies" && (
            <div className="mal-box glass-panel">
              <div className="mal-box-header u-style-39">
                <h3 className="mal-title u-style-11">Tracker Integrations</h3>
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 8,
                    alignItems: "center",
                  }}
                >
                  {details?.malid ? (
                    <span
                      className="mal-link-badge"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        padding: "5px 10px",
                      }}
                    >
                      <span>MAL · {details.malid}</span>
                      <button
                        type="button"
                        onClick={handleUnlinkMal}
                        title="Unlink MyAnimeList"
                        style={{
                          background: "transparent",
                          border: "none",
                          color: "inherit",
                          cursor: "pointer",
                          padding: 0,
                          display: "inline-flex",
                          alignItems: "center",
                          opacity: 0.8,
                        }}
                      >
                        <X size={13} />
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => startMalLink("mal")}
                      className="btn-link-mal"
                    >
                      + MAL
                    </button>
                  )}

                  {details?.anilistId ? (
                    <span
                      className="mal-link-badge"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        padding: "5px 10px",
                      }}
                    >
                      <span>AniList · {details.anilistId}</span>
                      <button
                        type="button"
                        onClick={() => handleUnlinkTracker("anilist")}
                        title="Unlink AniList"
                        style={{
                          background: "transparent",
                          border: "none",
                          color: "inherit",
                          cursor: "pointer",
                          padding: 0,
                          display: "inline-flex",
                          alignItems: "center",
                          opacity: 0.8,
                        }}
                      >
                        <X size={13} />
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => startMalLink("anilist")}
                      className="btn-link-mal"
                    >
                      + AniList
                    </button>
                  )}

                  {type === "Manga" &&
                    (details?.mangabakaId ? (
                      <span
                        className="mal-link-badge"
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                          padding: "5px 10px",
                        }}
                      >
                        <span>MangaBaka · {details.mangabakaId}</span>
                        <button
                          type="button"
                          onClick={() => handleUnlinkTracker("mangabaka")}
                          title="Unlink MangaBaka"
                          style={{
                            background: "transparent",
                            border: "none",
                            color: "inherit",
                            cursor: "pointer",
                            padding: 0,
                            display: "inline-flex",
                            alignItems: "center",
                            opacity: 0.8,
                          }}
                        >
                          <X size={13} />
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => startMalLink("mangabaka")}
                        className="btn-link-mal"
                      >
                        + MangaBaka
                      </button>
                    ))}
                </div>
              </div>

              {details?.malid ? (
                details?.MalLoggedIn ? (
                  <div className="mal-row">
                    <div className="input-group">
                      <label className="input-label">
                        {type === "Manga"
                          ? "Read Chapters"
                          : "Watched Episodes"}
                      </label>
                      <input
                        type="number"
                        value={malWatched}
                        onChange={(e) =>
                          setMalWatched(parseInt(e.target.value) || 0)
                        }
                        className="input-val"
                      />
                    </div>
                    <div
                      className="input-group u-style-40"
                      ref={malStatusDropdownRef}
                    >
                      <label className="input-label">Status</label>
                      <div
                        className={`custom-dropdown-trigger ${isMalStatusDropdownOpen ? "open" : ""}`}
                        onClick={() =>
                          setIsMalStatusDropdownOpen(!isMalStatusDropdownOpen)
                        }
                      >
                        <span className="custom-dropdown-trigger-text">
                          {getMalStatusLabel(malStatus)}
                        </span>
                        <ChevronDown
                          className="custom-dropdown-chevron"
                          size={16}
                        />
                      </div>

                      {isMalStatusDropdownOpen && (
                        <div className="custom-dropdown-menu">
                          {malStatusOptions.map((statusOption) => (
                            <div
                              key={statusOption}
                              className={`custom-dropdown-item ${malStatus === statusOption ? "selected" : ""}`}
                              onClick={() => {
                                setMalStatus(statusOption);
                                setIsMalStatusDropdownOpen(false);
                              }}
                            >
                              {getMalStatusLabel(statusOption)}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    <button
                      onClick={handleMalSync}
                      disabled={malSyncing}
                      className="btn-sync glow-button"
                    >
                      {malSyncing ? (
                        <Loader2 size={16} className="spin" />
                      ) : (
                        "Save Status"
                      )}
                    </button>
                    {malStatus !== "not_in_list" && (
                      <button
                        onClick={handleMalRemove}
                        disabled={malSyncing}
                        className="btn-unlink u-style-41"
                      >
                        {malSyncing ? (
                          <Loader2 size={16} className="spin" />
                        ) : (
                          "Remove from List"
                        )}
                      </button>
                    )}
                  </div>
                ) : (
                  <p className="mal-unlinked-placeholder u-style-42">
                    Log in to MyAnimeList in Settings to synchronize your status
                    and progress automatically.
                  </p>
                )
              ) : (
                <p className="mal-unlinked-placeholder u-style-42">
                  This title is not linked to a MyAnimeList entry. Link it to
                  synchronize your status and watch history automatically.
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Inline Trailer & Cast Enrichment */}
      {enrichment?.found && (
        <>
          <TrailerSection
            key={`trailer-${details?.id || id}`}
            trailers={enrichment.trailers}
          />
          <CastSection
            key={`cast-${details?.id || id}`}
            cast={enrichment.cast}
            mediaType={type}
          />
        </>
      )}

      {/* Collapsible Relations & Watch Order */}
      {type !== "Movies" &&
        (() => {
          const wo = relationsData.watchOrder || [];
          const showWatchOrder = wo.length > 1;
          const woMalIds = new Set(
            showWatchOrder
              ? wo.map((w) => Number(w.malid)).filter(Boolean)
              : [],
          );
          const dedupeByMal = (arr) => {
            const seen = new Set();
            return arr.filter((item) => {
              const key = item.malid ? `m:${item.malid}` : `t:${item.title}`;
              if (seen.has(key)) return false;
              seen.add(key);
              return true;
            });
          };
          const sameTypeRelated = dedupeByMal(
            (relationsData.otherRelations || [])
              .filter(
                (r) =>
                  (r.mediaType || type) === type &&
                  (!r.malid || !woMalIds.has(Number(r.malid))),
              )
              .map((r) => ({ ...r, targetType: type })),
          );
          const oppositeType = type === "Manga" ? "Anime" : "Manga";
          const oppositeRelated = dedupeByMal([
            ...(relationsData.adaptations || [])
              .filter((a) => (a.mediaType || oppositeType) === oppositeType)
              .map((a) => ({
                ...a,
                targetType: oppositeType,
              })),
            ...(relationsData.otherRelations || [])
              .filter((r) => (r.mediaType || type) === oppositeType)
              .map((r) => ({ ...r, targetType: oppositeType })),
          ]);

          const showSameRelated = sameTypeRelated.length > 0;
          const showOppositeRelated = oppositeRelated.length > 0;

          if (!showWatchOrder && !showSameRelated && !showOppositeRelated) {
            return null;
          }

          const titleParts = [];
          if (showWatchOrder) titleParts.push("Watch Order");
          if (showSameRelated) titleParts.push(`Related ${type}`);
          if (showOppositeRelated) titleParts.push(`Related ${oppositeType}`);
          const barTitle =
            titleParts.length === 1
              ? titleParts[0]
              : showWatchOrder
                ? "Watch Order & Relations"
                : "Related";

          const renderProgressLabel = (item, itemType) => {
            const total = item.episodes || item.chapters || null;
            const count = Number(item.watchedCount) || 0;
            const verb = itemType === "Manga" ? "read" : "watched";
            if (count > 0) {
              return (
                <span
                  style={{
                    color:
                      total && count >= total ? "#22c55e" : "var(--text-main)",
                    fontWeight: 600,
                  }}
                >
                  {count} / {total || "?"} {verb}
                </span>
              );
            }
            if (total) {
              return (
                <span>
                  0 / {total} {verb}
                </span>
              );
            }
            return null;
          };

          const renderRelationCard = (rel, idx) => (
            <ToastSurface
              key={`rel-${rel.targetType}-${rel.malid || idx}-${rel.relationType || ""}`}
              glass={{ radius: 14, blur: 1, refraction: 70, bezel: 16 }}
              onClick={() => handleOpenRelatedItem(rel, rel.targetType)}
              className={`relation-card-liqui ${rel.watched ? "is-watched" : ""}`}
              contentClassName="flex items-center gap-3 p-2.5"
            >
              <img
                src={rel.image || "/images/image-404.png"}
                alt={rel.title}
                className="relation-card-img"
                onError={(e) => {
                  e.target.src = "/images/image-404.png";
                }}
              />
              <div className="relation-card-info">
                <div className="relation-card-title">{rel.title}</div>
                <div className="relation-card-meta">
                  {renderProgressLabel(rel, rel.targetType)}
                </div>
              </div>
            </ToastSurface>
          );

          return (
            <div className="relations-section">
              <div className="relations-bar glass-panel">
                <button
                  type="button"
                  onClick={() => setRelationsExpanded((v) => !v)}
                  className="relations-toggle-btn"
                >
                  <ChevronDown
                    size={16}
                    style={{
                      transform: relationsExpanded
                        ? "rotate(0deg)"
                        : "rotate(-90deg)",
                      transition: "transform 0.15s ease",
                    }}
                  />
                  <span>{barTitle}</span>
                  {showWatchOrder && (
                    <span className="relations-count-pill">
                      {wo.length} in order
                    </span>
                  )}
                  {showSameRelated && (
                    <span className="relations-count-pill">
                      {sameTypeRelated.length} {type.toLowerCase()}
                    </span>
                  )}
                  {showOppositeRelated && (
                    <span className="relations-count-pill">
                      {oppositeRelated.length} {oppositeType.toLowerCase()}
                    </span>
                  )}
                </button>
              </div>

              {relationsExpanded && (
                <div className="relations-expanded-body">
                  {showWatchOrder && (
                    <div className="relations-group-panel glass-panel">
                      <div className="relations-group-title">
                        Full Watch Order
                      </div>
                      <div className="relations-grid">
                        {wo.map((entry, idx) => {
                          const isCurrent =
                            details?.malid &&
                            Number(entry.malid) === Number(details.malid);
                          return (
                            <ToastSurface
                              key={`wo-${entry.malid}-${idx}`}
                              glass={{
                                radius: 14,
                                blur: 1,
                                refraction: 70,
                                bezel: 16,
                              }}
                              onClick={() => {
                                if (!isCurrent)
                                  handleOpenRelatedItem(entry, type);
                              }}
                              className={`relation-card-liqui ${
                                isCurrent
                                  ? "is-current"
                                  : entry.watched
                                    ? "is-watched"
                                    : ""
                              }`}
                              contentClassName="flex items-center gap-3 p-2.5"
                            >
                              <img
                                src={entry.image || "/images/image-404.png"}
                                alt={entry.title}
                                className="relation-card-img"
                                onError={(e) => {
                                  e.target.src = "/images/image-404.png";
                                }}
                              />
                              <div className="relation-card-info">
                                <div className="relation-card-title">
                                  {idx + 1}. {entry.title}
                                </div>
                                <div className="relation-card-meta">
                                  {renderProgressLabel(entry, type)}
                                </div>
                              </div>
                            </ToastSurface>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {showSameRelated && (
                    <div className="relations-group-panel glass-panel">
                      <div className="relations-group-title">
                        Related {type}
                      </div>
                      <div className="relations-grid">
                        {sameTypeRelated.map(renderRelationCard)}
                      </div>
                    </div>
                  )}

                  {showOppositeRelated && (
                    <div className="relations-group-panel glass-panel">
                      <div className="relations-group-title">
                        Related {oppositeType}
                      </div>
                      <div className="relations-grid">
                        {oppositeRelated.map(renderRelationCard)}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })()}

      {/* Episodes / Chapters List (hidden for single standalone movies) */}
      {!isSingleMovie && (
        <div className="items-section">
          <div className="section-header">
            <h2>
              {type === "Manga"
                ? "Chapters List"
                : availableSeasons.length > 0 && selectedSeason !== "all"
                  ? `Season ${selectedSeason} Episodes`
                  : "Episodes List"}
            </h2>
          </div>
          {episodesOrChapters.length > 0 && (
            <div className="bulk-actions">
              {/* In-Page Search Input */}
              <div className="search-wrapper">
                <Search size={14} className="search-icon" />
                <input
                  type="text"
                  placeholder={
                    type === "Manga" ? "Search chapter..." : "Search episode..."
                  }
                  value={episodeSearchQuery}
                  onChange={(e) => setEpisodeSearchQuery(e.target.value)}
                  className="search-input-box"
                />
                {episodeSearchQuery && (
                  <button
                    onClick={() => setEpisodeSearchQuery("")}
                    className="btn-search-clear"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
              {/* Sort & Sub/Dub Controls Row */}
              <div className="sort-subdub-row">
                {/* Sort Selector */}
                <Dropdown
                  label="Sort:"
                  value={sortOrder}
                  onChange={(newOrder) => {
                    setSortOrder(newOrder);
                    if (newOrder === "asc" || newOrder === "desc") {
                      setSortDirection(newOrder);
                      setInfoViewState(infoStateKey, { sortOrder: newOrder });
                      if (
                        window.sharedStateAPI &&
                        window.sharedStateAPI.updateSetting
                      ) {
                        window.sharedStateAPI
                          .updateSetting("infoSortOrder", newOrder)
                          .catch((e) => console.error(e));
                      }

                      const isAnimePahe =
                        details?.provider?.toLowerCase() === "animepahe" ||
                        details?.provider?.toLowerCase() === "pahe";
                      if (isAnimePahe) {
                        fetchItems(newOrder === "asc" ? totalPages : 1);
                      }
                    }
                  }}
                options={[
                  { value: "asc", label: "ASC" },
                  { value: "desc", label: "DESC" },
                  ...(showWatchedSort
                    ? [
                        {
                          value: "watched",
                          label: type === "Manga" ? "READ" : "WATCHED",
                        },
                        {
                          value: "unwatched",
                          label: type === "Manga" ? "UNREAD" : "UNWATCHED",
                        },
                      ]
                    : []),
                  ...(hasDownloads
                    ? [{ value: "downloaded", label: "DOWNLOADED" }]
                    : []),
                ]}
                className="u-style-43"
                triggerClassName="u-style-44"
                menuClassName="u-style-45"
              />

              {/* Season filter — only shown for Movies/Series or Anime with multiple seasons */}
              {availableSeasons.length > 0 && (
                <Dropdown
                  label="Season:"
                  value={selectedSeason}
                  onChange={(v) => {
                    userSelectedSeasonRef.current = true;
                    setSelectedItems(new Set());
                    setSelectedSeason(v);
                  }}
                  options={[
                    ...availableSeasons.map((s) => ({
                      value: String(s),
                      label: `Season ${s}`,
                    })),
                    { value: "all", label: "All Seasons" },
                  ]}
                  className="u-style-43"
                  triggerClassName="u-style-44"
                  menuClassName="u-style-45"
                />
              )}

              {details?.provider &&
                details?.provider !== "local source" &&
                type === "Anime" && (
                  <Dropdown
                    value={dubSelect}
                    onChange={setDubSelect}
                    options={(() => {
                      const opts = [
                        { value: "sub", label: "SUB" },
                        { value: "dub", label: "DUB" },
                      ];
                      if (
                        episodesOrChapters.some(
                          (ep) =>
                            (ep.langs && ep.langs.includes("hsub")) ||
                            ep.hasHsub,
                        )
                      ) {
                        opts.push({ value: "hsub", label: "HSUB" });
                      }
                      return opts;
                    })()}
                    className="u-style-46"
                    triggerClassName="u-style-44"
                    menuClassName="u-style-45"
                  />
                )}

              {dubSelect === "dub" && dubLanguageOptions.length > 0 && (
                <Dropdown
                  value={dubChoice}
                  onChange={(language) => {
                    setDubChoice(language);
                    // Back to Default: clear it (the effect above only sends a picked language)
                    if (!language) postDubChoice("");
                  }}
                  options={dubLanguageOptions}
                  className="u-style-46"
                  triggerClassName="u-style-44"
                  menuClassName="u-style-45"
                />
              )}
            </div>

            {/* Action buttons if online provider is available */}
            {details?.provider && details?.provider !== "local source" && (
              <>
                <button
                  onClick={handleSelectAll}
                  style={{
                    opacity: selectableItems.length === 0 ? 0.5 : 1,
                    cursor:
                      selectableItems.length === 0 ? "not-allowed" : "pointer",
                  }}
                  className="btn-bulk"
                  disabled={selectableItems.length === 0}
                >
                  {allSelectableSelected ? "Deselect All" : "Select All"}
                </button>
                {selectedItems.size > 0 && (
                  <button
                    onClick={() => setSelectedItems(new Set())}
                    className="btn-bulk u-style-47"
                  >
                    Clear Selected
                  </button>
                )}

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "6px",
                    background: "var(--bg-tertiary)",
                    padding: "0 8px 0 12px",
                    borderRadius: "6px",
                    height: "38px",
                    boxSizing: "border-box",
                    border: isRangeInputInvalid
                      ? "1.5px solid var(--danger)"
                      : "1px solid var(--border)",
                    boxShadow: isRangeInputInvalid
                      ? "0 0 4px rgba(239, 68, 68, 0.25)"
                      : "none",
                    transition: "border-color 0.2s ease, box-shadow 0.2s ease",
                  }}
                >
                  <input
                    type="text"
                    placeholder="Range 1-10 / 5"
                    value={rangeInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setRangeInput(val);
                      setIsRangeInputInvalid(!validateRangeInput(val));
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleSelectRange(rangeInput, true);
                      }
                    }}
                    className="input-val u-style-48"
                  />
                  <button
                    onClick={() => handleSelectRange(rangeInput, true)}
                    className="btn-bulk u-style-49"
                    title="Select range of episodes"
                  >
                    Select
                  </button>
                </div>
                {selectedItems.size > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleMarkRead(true)}
                      className="btn-bulk btn-mark-read-all"
                      title={`Mark ${selectedItems.size} selected as ${type === "Manga" ? "read" : "watched"}`}
                    >
                      <CheckCircle2 size={15} />
                      <span>
                        Mark {type === "Manga" ? "Read" : "Watched"} (
                        {selectedItems.size})
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleMarkRead(false)}
                      className="btn-bulk btn-mark-unread-all"
                      title={`Mark ${selectedItems.size} selected as un${type === "Manga" ? "read" : "watched"}`}
                    >
                      <RotateCcw size={15} />
                      <span>
                        Mark Un{type === "Manga" ? "read" : "watched"} (
                        {selectedItems.size})
                      </span>
                    </button>
                  </>
                )}
                {numToDownload > 0 && (
                  <Button
                    variant="accent"
                    size="sm"
                    onClick={() => handleDownload()}
                    disabled={probingDownloadId !== null}
                  >
                    <Download size={16} />
                    <span>
                      {probingDownloadId === "bulk"
                        ? "Checking sources..."
                        : `Download Checked (${numToDownload})`}
                    </span>
                  </Button>
                )}
                {numToDelete > 0 && (
                  <button
                    onClick={handleBulkDelete}
                    className="btn-delete-show"
                  >
                    <Trash2 size={16} />
                    <span>Delete Checked ({numToDelete})</span>
                  </button>
                )}
              </>
            )}
          </div>
        )}

        <div className="items-list" key={`season-${selectedSeason}`}>
          {filteredItems.length === 0 && !itemsLoading && (
            <div
              className="empty-items-state"
              style={{
                padding: "40px 20px",
                textAlign: "center",
                color: "var(--text-secondary, #888)",
                width: "100%",
              }}
            >
              <p style={{ fontSize: "1.05em", marginBottom: "8px" }}>
                No {type === "Manga" ? "chapters" : "episodes"} available from{" "}
                {details?.provider || "this provider"}.
              </p>
              {details?.linkedProviders &&
                details.linkedProviders.length > 1 && (
                  <p
                    style={{
                      fontSize: "0.9em",
                      color: "var(--text-muted, #666)",
                    }}
                  >
                    Try switching to another source provider from the dropdown
                    above.
                  </p>
                )}
            </div>
          )}
          {filteredItems.map((item) => {
            const hasSub = isDownloaded(item.number, "sub", item.season);
            const isLocal = localMalProvider === "local";

            const itemSeason = item.season ? Number(item.season) : null;
            const epStatus =
              type === "Anime" || type === "Movies"
                ? (historyProgress?.episodesStatus || []).find(
                    (h) =>
                      Number(h.number) === Number(item.number) &&
                      (itemSeason === null ||
                        (h.season
                          ? Number(h.season) === itemSeason
                          : itemSeason <= 1)),
                  )
                : (historyProgress?.chaptersStatus || []).find(
                    (h) => Number(h.number) === Number(item.number),
                  );

            const isMalCompleted =
              type === "Anime" &&
              malWatched &&
              Number(item.number) <= Number(malWatched);
            const isCompleted =
              (epStatus && epStatus.isCompleted) || isMalCompleted;
            const isStarted = epStatus && !epStatus.isCompleted;

            let customBorderClass = "";
            if (isCompleted) {
              customBorderClass = "completed";
            } else if (isStarted) {
              customBorderClass = "started";
            }
            const itemLangs = getItemLangs(item, details, dubSelect);
            const showOnlineActions =
              details?.provider && details?.provider !== "local source";

            const isSelected = selectedItems.has(Number(item.number));
            return (
              <div
                key={`${item.season ?? "all"}-${item.id ?? item.number}`}
                className={`item-card glass-panel ${customBorderClass} ${isSelected ? "selected" : ""}`}
                onClick={(e) => handleItemClick(e, item)}
              >
                {/* LINE 1: Episode Number, Title (if exists), Progress Bar */}
                <div className="item-card-row-top">
                  <div className="item-card-title-group">
                    {showOnlineActions && (
                      <input
                        type="checkbox"
                        checked={isSelected}
                        disabled={isItemUnavailable(item)}
                        readOnly
                        style={{
                          cursor: isItemUnavailable(item)
                            ? "not-allowed"
                            : "pointer",
                          width: "18px",
                          height: "18px",
                          opacity: isItemUnavailable(item) ? 0.4 : 1,
                          flexShrink: 0,
                        }}
                      />
                    )}
                    <span className="item-num">
                      {type === "Manga"
                        ? `Chapter ${item.number}`
                        : `Episode ${item.number}`}
                    </span>
                    {type !== "Manga" &&
                      item.title &&
                      item.title !== `Episode ${item.number}` && (
                        <span title={item.title} className="item-title-sub">
                          {item.title}
                        </span>
                      )}
                    {type === "Manga" &&
                      item.title &&
                      item.title !== `Chapter ${item.number}` && (
                        <span title={item.title} className="item-title-sub">
                          {item.title}
                        </span>
                      )}
                  </div>

                  <div className="item-card-top-actions">
                    {(() => {
                      if (!epStatus) return null;
                      const curVal =
                        type === "Manga"
                          ? epStatus.currentPage
                          : epStatus.currentTime;
                      const totVal =
                        type === "Manga"
                          ? epStatus.totalPages
                          : epStatus.duration;
                      if (
                        curVal === undefined ||
                        curVal === null ||
                        totVal === undefined ||
                        totVal === null
                      )
                        return null;

                      return (
                        <div className="item-progress-bar-wrap">
                          <div className="item-progress-bar-bg">
                            <div
                              style={{
                                width: `${Math.min(100, Math.max(0, (curVal / (totVal || 1)) * 100))}%`,
                                height: "100%",
                                backgroundColor: epStatus.isCompleted
                                  ? "#34d399"
                                  : "var(--accent)",
                                borderRadius: "2px",
                              }}
                            />
                          </div>
                          <span className="item-progress-text">
                            {type === "Manga"
                              ? `Page ${curVal}/${totVal}`
                              : `${formatTime(curVal)} / ${formatTime(totVal)}`}
                          </span>
                        </div>
                      );
                    })()}

                    <button
                      type="button"
                      className={`btn-item-history-mark ${isCompleted ? "completed" : ""}`}
                      title={
                        isCompleted
                          ? `Mark as un${type === "Manga" ? "read" : "watched"}`
                          : `Mark as ${type === "Manga" ? "read" : "watched"}`
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        handleMarkRead(
                          !isCompleted,
                          [Number(item.number)],
                          [
                            {
                              number: Number(item.number),
                              season: item.season || 1,
                            },
                          ],
                        );
                      }}
                    >
                      <CheckCircle2 size={14} />
                    </button>
                  </div>
                </div>

                {/* LINE 2: All sub, dub, hsub, download button */}
                <div className="item-card-row-bottom">
                  {type === "Anime" || type === "Movies" ? (
                    <>
                      {isDownloaded(item.number, null, item.season) ? (
                        <div className="badge-and-action">
                          <Button
                            variant="accent"
                            size="sm"
                            glass={{
                              radius: 10,
                              blur: 1,
                              refraction: 45,
                              bezel: 10,
                              contentClassName:
                                "!px-2.5 !py-1.5 !text-[11px] !font-bold",
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              const downloadedLang =
                                itemLangs.find((langKey) =>
                                  isDownloaded(
                                    item.number,
                                    langKey,
                                    item.season,
                                  ),
                                ) ||
                                dubSelect ||
                                "sub";
                              onWatch(
                                details?.id || id,
                                item.id || item.number,
                                true,
                                downloadedLang,
                                episodesOrChapters,
                                details?.DownloadedEpisodes,
                                details?.title,
                                details?.provider,
                                details?.image,
                                undefined,
                                item.season || 1,
                              );
                            }}
                            title="Play Downloaded Episode"
                          >
                            <Play size={11} fill="currentColor" />
                            <span>PLAY</span>
                          </Button>
                          {enableCast && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenCastModal(item);
                              }}
                              className="badge-cast-btn"
                              title={`Cast Episode ${item.number} to Smart TV`}
                            >
                              <Cast size={11} />
                              <span>CAST</span>
                            </button>
                          )}
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              const downloadedLang =
                                itemLangs.find((langKey) =>
                                  isDownloaded(
                                    item.number,
                                    langKey,
                                    item.season,
                                  ),
                                ) ||
                                dubSelect ||
                                "sub";
                              handleOpenFile(
                                item.number,
                                downloadedLang,
                                "open_folder",
                                item.season,
                              );
                            }}
                            className="btn-action-open"
                            title="Open in File Manager"
                          >
                            <FolderOpen size={16} />
                          </button>
                          {isLocal && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteEpisode(
                                  item.number,
                                  null,
                                  item.season,
                                );
                              }}
                              className="btn-action-trash"
                              title="Delete Download"
                            >
                              <Trash2 size={16} />
                            </button>
                          )}
                        </div>
                      ) : (
                        (() => {
                          const qStatus = getItemQueueStatus(
                            item.number,
                            item.season,
                            item.id,
                          );
                          if (qStatus.inProgress) {
                            return (
                              <div
                                className="badge-and-action"
                                style={{ width: "100%", padding: "4px 0" }}
                              >
                                <div
                                  style={{
                                    flex: 1,
                                    display: "flex",
                                    alignItems: "center",
                                    gap: "8px",
                                  }}
                                >
                                  <div
                                    style={{
                                      flex: 1,
                                      height: "6px",
                                      background: "rgba(255,255,255,0.1)",
                                      borderRadius: "3px",
                                      overflow: "hidden",
                                    }}
                                  >
                                    <div
                                      style={{
                                        height: "100%",
                                        width: `${qStatus.pct}%`,
                                        background:
                                          "var(--accent-color, #3b82f6)",
                                        transition: "width 0.3s ease",
                                      }}
                                    />
                                  </div>
                                  <span
                                    style={{
                                      fontSize: "11px",
                                      fontWeight: "600",
                                      color: "var(--accent-color, #3b82f6)",
                                      minWidth: "32px",
                                    }}
                                  >
                                    {qStatus.pct}%
                                  </span>
                                </div>
                              </div>
                            );
                          }
                          return (
                            showOnlineActions && (
                              <div className="badge-and-action">
                                {type === "Movies" ? (
                                  <Button
                                    variant="accent"
                                    size="sm"
                                    glass={{
                                      radius: 10,
                                      blur: 1,
                                      refraction: 45,
                                      bezel: 10,
                                      contentClassName:
                                        "!px-2.5 !py-1.5 !text-[11px] !font-bold",
                                    }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onWatch(
                                        details?.id || id,
                                        item.id,
                                        false,
                                        "sub",
                                        episodesOrChapters,
                                        details?.DownloadedEpisodes,
                                        details?.title,
                                        details?.provider,
                                        details?.image,
                                        undefined,
                                        item.season || 1,
                                      );
                                    }}
                                    title="Play Episode"
                                  >
                                    <Play size={11} fill="currentColor" />
                                    <span>PLAY</span>
                                  </Button>
                                ) : (
                                  itemLangs.map((langKey) => {
                                    let label = langKey.toUpperCase();
                                    if (
                                      langKey === "softsub" ||
                                      langKey === "soft_sub"
                                    )
                                      label = "SOFT SUB";
                                    else if (
                                      langKey === "softdub" ||
                                      langKey === "soft_dub"
                                    )
                                      label = "SOFT DUB";
                                    else if (langKey === "hsub") label = "HSUB";
                                    else if (langKey === "sub") label = "SUB";
                                    else if (langKey === "dub") label = "DUB";
                                    else if (langKey === "play") label = "PLAY";

                                    return (
                                      <Button
                                        key={langKey}
                                        variant={
                                          langKey === "dub" ||
                                          langKey === "softdub" ||
                                          langKey === "soft_dub"
                                            ? "glass"
                                            : "accent"
                                        }
                                        size="sm"
                                        glass={{
                                          radius: 10,
                                          blur: 1,
                                          refraction: 45,
                                          bezel: 10,
                                          contentClassName:
                                            "!px-2.5 !py-1.5 !text-[11px] !font-bold",
                                        }}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          onWatch(
                                            details?.id || id,
                                            item.id,
                                            false,
                                            langKey,
                                            episodesOrChapters,
                                            details?.DownloadedEpisodes,
                                            details?.title,
                                            details?.provider,
                                            details?.image,
                                            undefined,
                                            item.season || 1,
                                          );
                                        }}
                                        title={`Play ${label}`}
                                      >
                                        <Play size={11} fill="currentColor" />
                                        <span>{label}</span>
                                      </Button>
                                    );
                                  })
                                )}
                                <Button
                                  variant="glass"
                                  size="sm"
                                  glass={{
                                    radius: 10,
                                    blur: 1,
                                    refraction: 45,
                                    bezel: 10,
                                    contentClassName:
                                      "!px-2.5 !py-1.5 !text-[11px] !font-bold",
                                  }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDownload(item);
                                  }}
                                  title="Download Episode"
                                  disabled={probingDownloadId !== null}
                                >
                                  <Download size={11} />
                                  <span>
                                    {probingDownloadId ===
                                    (item.id || item.number)
                                      ? "CHECKING..."
                                      : "DOWNLOAD"}
                                  </span>
                                </Button>
                                {enableCast && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleOpenCastModal(item);
                                    }}
                                    className="badge-cast-btn"
                                    title={`Cast Episode ${item.number} to Smart TV`}
                                  >
                                    <Cast size={11} />
                                    <span>CAST</span>
                                  </button>
                                )}
                              </div>
                            )
                          );
                        })()
                      )}
                    </>
                  ) : (
                    /* Manga reader buttons */
                    <>
                      {hasSub ? (
                        <div className="badge-and-action">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onRead(
                                id,
                                item.number,
                                true,
                                sortedItems,
                                details?.DownloadedChapters,
                                details?.title,
                                details?.provider,
                                details?.image,
                              );
                            }}
                            className="btn-read"
                            title="Read Downloaded Chapter"
                          >
                            <BookOpen size={11} />
                            <span>READ</span>
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenFile(item.number, null, "open_folder");
                            }}
                            className="btn-action-open"
                            title="Open in File Manager"
                          >
                            <FolderOpen size={16} />
                          </button>
                          {isLocal && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteChapter(item.number);
                              }}
                              className="btn-action-trash"
                              title="Delete Download"
                            >
                              <Trash2 size={16} />
                            </button>
                          )}
                        </div>
                      ) : (
                        (() => {
                          const qStatus = getItemQueueStatus(
                            item.number,
                            null,
                            item.id,
                          );
                          if (qStatus.inProgress) {
                            return (
                              <div
                                className="badge-and-action"
                                style={{ width: "100%", padding: "4px 0" }}
                              >
                                <div
                                  style={{
                                    flex: 1,
                                    display: "flex",
                                    alignItems: "center",
                                    gap: "8px",
                                  }}
                                >
                                  <div
                                    style={{
                                      flex: 1,
                                      height: "6px",
                                      background: "rgba(255,255,255,0.1)",
                                      borderRadius: "3px",
                                      overflow: "hidden",
                                    }}
                                  >
                                    <div
                                      style={{
                                        height: "100%",
                                        width: `${qStatus.pct}%`,
                                        background:
                                          "var(--accent-color, #3b82f6)",
                                        transition: "width 0.3s ease",
                                      }}
                                    />
                                  </div>
                                  <span
                                    style={{
                                      fontSize: "11px",
                                      fontWeight: "600",
                                      color: "var(--accent-color, #3b82f6)",
                                      minWidth: "32px",
                                    }}
                                  >
                                    {qStatus.pct}%
                                  </span>
                                </div>
                              </div>
                            );
                          }
                          return (
                            showOnlineActions && (
                              <div className="badge-and-action">
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onRead(
                                      id,
                                      item.id,
                                      false,
                                      sortedItems,
                                      details?.DownloadedChapters,
                                      details?.title,
                                      details?.provider,
                                      details?.image,
                                    );
                                  }}
                                  className="btn-read"
                                  title="Read Online"
                                >
                                  <BookOpen size={11} />
                                  <span>READ</span>
                                </button>
                                <Button
                                  variant="glass"
                                  size="sm"
                                  glass={{
                                    radius: 10,
                                    blur: 1,
                                    refraction: 45,
                                    bezel: 10,
                                    contentClassName:
                                      "!px-2.5 !py-1.5 !text-[11px] !font-bold",
                                  }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDownload(item);
                                  }}
                                  title="Download Chapter"
                                >
                                  <Download size={11} />
                                  <span>DOWNLOAD</span>
                                </Button>
                              </div>
                            )
                          );
                        })()
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {(() => {
          if (
            sortOrder === "downloaded" ||
            sortOrder === "watched" ||
            sortOrder === "unwatched"
          )
            return null;
          const isAnimePahe =
            details?.provider?.toLowerCase() === "animepahe" ||
            details?.provider?.toLowerCase() === "pahe";
          const disableFirstPrev =
            isAnimePahe && sortOrder === "asc"
              ? itemsPage === totalPages
              : itemsPage === 1;
          const disableNextLast =
            isAnimePahe && sortOrder === "asc"
              ? itemsPage === 1
              : itemsPage === totalPages;
          const firstPageTarget =
            isAnimePahe && sortOrder === "asc" ? totalPages : 1;
          const lastPageTarget =
            isAnimePahe && sortOrder === "asc" ? 1 : totalPages;
          const prevPageTarget =
            isAnimePahe && sortOrder === "asc" ? itemsPage + 1 : itemsPage - 1;
          const nextPageTarget =
            isAnimePahe && sortOrder === "asc" ? itemsPage - 1 : itemsPage + 1;

          const logicalPage =
            isAnimePahe && sortOrder === "asc"
              ? totalPages - itemsPage + 1
              : itemsPage;

          return totalPages > 1 ? (
            <div className="pagination-controls">
              <button
                onClick={() => fetchItems(firstPageTarget)}
                disabled={itemsLoading || disableFirstPrev}
                className="btn-pagination"
              >
                First
              </button>
              <button
                onClick={() => fetchItems(prevPageTarget)}
                disabled={itemsLoading || disableFirstPrev}
                className="btn-pagination"
              >
                Prev
              </button>

              <span className="pagination-label">
                Page {logicalPage} of {totalPages}
              </span>

              <select
                value={logicalPage}
                onChange={(e) => {
                  const targetLogical = Number(e.target.value);
                  const targetBackend =
                    isAnimePahe && sortOrder === "asc"
                      ? totalPages - targetLogical + 1
                      : targetLogical;
                  fetchItems(targetBackend);
                }}
                disabled={itemsLoading}
                className="pagination-select"
              >
                {Array.from({ length: totalPages }, (_, i) => i + 1).map(
                  (p) => (
                    <option key={p} value={p}>
                      Page {p}
                    </option>
                  ),
                )}
              </select>

              <button
                onClick={() => fetchItems(nextPageTarget)}
                disabled={itemsLoading || disableNextLast}
                className="btn-pagination"
              >
                Next
              </button>
              <button
                onClick={() => fetchItems(lastPageTarget)}
                disabled={itemsLoading || disableNextLast}
                className="btn-pagination"
              >
                Last
              </button>
            </div>
          ) : (
            itemsHasNext && (
              <button
                onClick={() =>
                  fetchItems(itemsPage + 1, details?.provider, details, true)
                }
                disabled={itemsLoading}
                className="btn-load-more"
              >
                {itemsLoading ? (
                  <Loader2 size={18} className="spin" />
                ) : (
                  "Load More"
                )}
              </button>
            )
          );
        })()}
        </div>
      )}

      {/* MAL Link Modal Overlay */}
      {type !== "Movies" && isLinkingMal && (
        <div className="mal-modal-overlay">
          <div className="mal-modal-card">
            <div className="mal-modal-header">
              <h2 className="mal-modal-title">
                {linkMode === "adaptation"
                  ? `Link ${type === "Manga" ? "Anime Adaptation" : "Source Manga"} (${
                      linkTracker === "anilist"
                        ? "AniList"
                        : linkTracker === "mangabaka"
                          ? "MangaBaka"
                          : "MyAnimeList"
                    })`
                  : `Link ${
                      linkTracker === "anilist"
                        ? "AniList"
                        : linkTracker === "mangabaka"
                          ? "MangaBaka"
                          : "MyAnimeList"
                    } Title`}
              </h2>
              <button
                className="mal-modal-close"
                onClick={() => {
                  setIsLinkingMal(false);
                  setMalSearchResults(null);
                }}
              >
                <X size={18} />
              </button>
            </div>

            <div className="mal-modal-search-bar">
              <input
                type="text"
                value={malSearchQuery}
                onChange={(e) => setMalSearchQuery(e.target.value)}
                onKeyDown={(e) =>
                  e.key === "Enter" && performMalSearch(malSearchQuery)
                }
                className="mal-modal-search-input"
                placeholder={
                  linkTracker === "anilist"
                    ? "Search AniList..."
                    : linkTracker === "mangabaka"
                      ? "Search MangaBaka..."
                      : "Search MyAnimeList..."
                }
                autoFocus
              />
              <button
                onClick={() => performMalSearch(malSearchQuery)}
                className="mal-modal-search-btn"
              >
                <Search size={16} />
                <span>Search</span>
              </button>
            </div>

            <div className="mal-modal-results-container">
              {malSearchLoading ? (
                <div className="mal-modal-status">
                  <Loader2 size={24} className="spin" />
                  <span>
                    Searching{" "}
                    {linkTracker === "anilist"
                      ? "AniList"
                      : linkTracker === "mangabaka"
                        ? "MangaBaka"
                        : "MyAnimeList"}
                    ...
                  </span>
                </div>
              ) : malSearchResults ? (
                malSearchResults.length > 0 ? (
                  <ul className="mal-modal-results-list">
                    {malSearchResults.map((res) => (
                      <li
                        key={res.id}
                        className="mal-modal-result-item"
                        onClick={() => selectMalTitle(res.id, res)}
                      >
                        {res.image && (
                          <img
                            src={res.image}
                            alt={res.title}
                            className="mal-modal-result-image"
                            onError={(e) => {
                              e.target.src = "/images/image-404.png";
                            }}
                          />
                        )}
                        <div className="mal-modal-result-info">
                          <div className="mal-modal-result-title">
                            {res.title}
                          </div>
                          <div className="mal-modal-result-meta">
                            {(
                              linkMode === "adaptation"
                                ? type === "Manga"
                                : type === "Anime"
                            ) ? (
                              <span>
                                {res.totalEpisodes || res.total
                                  ? `${res.totalEpisodes || res.total} Episodes`
                                  : "Unknown Episodes"}
                              </span>
                            ) : (
                              <span>
                                {res.totalChapters || res.total
                                  ? `${res.totalChapters || res.total} Chapters`
                                  : "Unknown Chapters"}
                              </span>
                            )}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="mal-modal-status">
                    No results found. Try a different query.
                  </div>
                )
              ) : (
                <div className="mal-modal-status-initial">
                  Ready to search. Adjust title above if needed and click
                  Search.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      {/* Aggregated Installed-Provider Search Modal */}
      {aggSearchModal.open && (
        <div
          className="mal-modal-overlay"
          onClick={() =>
            setAggSearchModal((prev) => ({ ...prev, open: false }))
          }
        >
          <div className="mal-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="mal-modal-header">
              <h2 className="mal-modal-title">
                Search All {aggSearchModal.mediaType} Providers
              </h2>
              <button
                className="mal-modal-close"
                onClick={() =>
                  setAggSearchModal((prev) => ({ ...prev, open: false }))
                }
              >
                <X size={18} />
              </button>
            </div>
            <div
              className="mal-modal-search-bar"
              style={{ position: "relative" }}
            >
              <input
                type="text"
                value={aggSearchModal.title}
                onChange={(e) =>
                  setAggSearchModal((prev) => ({
                    ...prev,
                    title: e.target.value,
                  }))
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter" && aggSearchModal.title.trim()) {
                    const targets =
                      aggSearchModal.selectedProviders.length > 0
                        ? aggSearchModal.selectedProviders
                        : aggSearchModal.allProviders;
                    runAggregatedSearch(
                      aggSearchModal.title.trim(),
                      aggSearchModal.mediaType,
                      targets,
                    );
                  }
                }}
                className="mal-modal-search-input"
                placeholder={`Search ${aggSearchModal.mediaType}...`}
              />

              {/* Multi-select Provider Dropdown */}
              <div style={{ position: "relative" }}>
                <button
                  type="button"
                  onClick={() =>
                    setAggSearchModal((prev) => ({
                      ...prev,
                      dropdownOpen: !prev.dropdownOpen,
                    }))
                  }
                  className="btn-link-mal"
                  style={{
                    height: "38px",
                    padding: "0 12px",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    whiteSpace: "nowrap",
                  }}
                >
                  <span>
                    Providers ({aggSearchModal.selectedProviders.length}/
                    {aggSearchModal.allProviders.length})
                  </span>
                  <ChevronDown size={14} />
                </button>
                {aggSearchModal.dropdownOpen && (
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
                    {aggSearchModal.allProviders.map((prov) => {
                      const checked =
                        aggSearchModal.selectedProviders.includes(prov);
                      const isMapped = aggSearchModal.mappedProviders.some(
                        (m) => m.provider === prov,
                      );
                      return (
                        <label
                          key={prov}
                          className="custom-dropdown-item"
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "8px",
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleAggSearchProvider(prov)}
                          />
                          <span style={{ flex: 1 }}>
                            {prov.split("/").pop()}
                          </span>
                          {isMapped && (
                            <span
                              style={{
                                fontSize: "0.68rem",
                                color: "#34d399",
                                fontWeight: 600,
                              }}
                            >
                              Mapped
                            </span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              <button
                onClick={() => {
                  if (aggSearchModal.title.trim()) {
                    const targets =
                      aggSearchModal.selectedProviders.length > 0
                        ? aggSearchModal.selectedProviders
                        : aggSearchModal.allProviders;
                    setAggSearchModal((prev) => ({
                      ...prev,
                      dropdownOpen: false,
                    }));
                    runAggregatedSearch(
                      aggSearchModal.title.trim(),
                      aggSearchModal.mediaType,
                      targets,
                    );
                  }
                }}
                className="mal-modal-search-btn"
              >
                <Search size={16} />
                <span>Search</span>
              </button>
            </div>
            <div className="mal-modal-results-container">
              {aggSearchModal.mappedProviders.length > 0 && (
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: "8px",
                    marginBottom: "14px",
                  }}
                >
                  {aggSearchModal.mappedProviders.map((mp) => (
                    <button
                      key={mp.provider}
                      type="button"
                      onClick={() => {
                        setAggSearchModal((prev) => ({
                          ...prev,
                          open: false,
                        }));
                        if (onOpenMedia) {
                          onOpenMedia({
                            id: mp.id,
                            type: aggSearchModal.mediaType,
                            provider: mp.provider,
                            backText: details?.title || "Back",
                            title: aggSearchModal.title,
                          });
                        }
                      }}
                      className="mal-chip mal-chip-linked"
                      style={{
                        height: "36px",
                        padding: "0 14px",
                        cursor: "pointer",
                        fontWeight: 600,
                        borderRadius: "8px",
                        background: "rgba(16, 185, 129, 0.14)",
                        border: "1px solid rgba(16, 185, 129, 0.4)",
                        color: "#34d399",
                      }}
                    >
                      {mp.provider.split("/").pop()}
                    </button>
                  ))}
                </div>
              )}

              {aggSearchModal.loading ? (
                <div className="mal-modal-status">
                  <Loader2 size={24} className="spin" />
                  <span>
                    Searching in {aggSearchModal.completed} /{" "}
                    {aggSearchModal.total} installed {aggSearchModal.mediaType}{" "}
                    extensions...
                  </span>
                </div>
              ) : aggSearchModal.results.length > 0 ? (
                <ul className="mal-modal-results-list">
                  {aggSearchModal.results.map((res, idx) => (
                    <li
                      key={`${res.provider}-${res.id}-${idx}`}
                      className="mal-modal-result-item"
                      onClick={() => {
                        setAggSearchModal((prev) => ({ ...prev, open: false }));
                        if (onOpenMedia) {
                          onOpenMedia({
                            id: res.id,
                            type: aggSearchModal.mediaType,
                            provider: res.provider,
                            backText: details?.title || "Back",
                            title: res.title,
                          });
                        }
                      }}
                    >
                      <img
                        src={res.image || "/images/image-404.png"}
                        alt={res.title}
                        className="mal-modal-result-image"
                        onError={(e) => {
                          e.target.src = "/images/image-404.png";
                        }}
                      />
                      <div className="mal-modal-result-info">
                        <div className="mal-modal-result-title">
                          {res.title}
                        </div>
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
                    </li>
                  ))}
                </ul>
              ) : aggSearchModal.hasSearched ||
                aggSearchModal.mappedProviders.length === 0 ? (
                <div
                  className="mal-modal-status"
                  style={{ flexDirection: "column", gap: "6px" }}
                >
                  <span>
                    No results found across selected {aggSearchModal.mediaType}{" "}
                    providers.
                  </span>
                  {aggSearchModal.errors?.length > 0 && (
                    <span style={{ fontSize: "0.75rem", opacity: 0.7 }}>
                      Failed:{" "}
                      {aggSearchModal.errors
                        .map(
                          (e) => `${e.provider.split("/").pop()} (${e.error})`,
                        )
                        .join(", ")}
                    </span>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      )}
      {/* Movie/Series Extension Match Picker Modal */}
      {moviePickerState && (
        <div
          className="mal-modal-overlay"
          onClick={() => setMoviePickerState(null)}
        >
          <div className="mal-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="mal-modal-header">
              <div className="mal-modal-title-group">
                <h2 className="mal-modal-title">
                  Match on {moviePickerState.targetProvider}
                </h2>
                <span className="mal-modal-subtitle">
                  Select the matching movie or series for "{details?.title}"
                </span>
              </div>
              <button
                className="mal-modal-close"
                onClick={() => setMoviePickerState(null)}
              >
                <X size={18} />
              </button>
            </div>

            <div className="mal-modal-search-bar">
              <input
                type="text"
                value={moviePickerQuery}
                onChange={(e) => setMoviePickerQuery(e.target.value)}
                onKeyDown={(e) =>
                  e.key === "Enter" &&
                  performMoviePickerSearch(moviePickerQuery)
                }
                className="mal-modal-search-input"
                placeholder={`Search ${moviePickerState.targetProvider}...`}
                autoFocus
              />
              <button
                onClick={() => performMoviePickerSearch(moviePickerQuery)}
                className="mal-modal-search-btn"
                disabled={moviePickerLoading}
              >
                <Search size={16} />
                <span>Search</span>
              </button>
            </div>

            <div className="mal-modal-results-container">
              {moviePickerLoading ? (
                <div className="mal-modal-status">
                  <Loader2 size={24} className="spin" />
                  <span>Searching {moviePickerState.targetProvider}...</span>
                </div>
              ) : moviePickerState.candidates.length > 0 ? (
                <ul className="mal-modal-results-list">
                  {moviePickerState.candidates.map((cand) => (
                    <li
                      key={cand.id}
                      className="mal-modal-result-item"
                      onClick={async () => {
                        const targetProv = moviePickerState.targetProvider;
                        setMoviePickerState(null);
                        setIsSwitchingProvider(true);
                        try {
                          await handleProviderSwitch(cand.id, targetProv);
                        } finally {
                          setIsSwitchingProvider(false);
                        }
                      }}
                    >
                      {cand.image && (
                        <img
                          src={cand.image}
                          alt={cand.title}
                          className="mal-modal-result-image"
                          onError={(e) => {
                            e.target.src = "/images/image-404.png";
                          }}
                        />
                      )}
                      <div className="mal-modal-result-info">
                        <div className="mal-modal-result-title">
                          {cand.title}
                        </div>
                        <div className="mal-modal-result-meta">
                          <span>
                            {[cand.type, cand.year]
                              .filter(Boolean)
                              .join(" • ") || "Match"}
                          </span>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="mal-modal-status">
                  No results found on {moviePickerState.targetProvider}. Try
                  adjusting the search title above.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      {/* Image Expansion Modal */}
      {isImageExpanded && details?.image && (
        <div
          className="image-expand-modal-overlay"
          onClick={(e) => {
            if (hasDraggedRef.current) {
              hasDraggedRef.current = false;
              return;
            }
            if (e.target === e.currentTarget) {
              setIsImageExpanded(false);
              setZoomScale(1);
              setZoomPos({ x: 0, y: 0 });
            }
          }}
        >
          <button
            type="button"
            className="image-expand-close-btn"
            onClick={(e) => {
              e.stopPropagation();
              setIsImageExpanded(false);
              setZoomScale(1);
              setZoomPos({ x: 0, y: 0 });
            }}
            aria-label="Close image view"
          >
            <X size={22} />
          </button>

          <div
            className="image-expand-viewport"
            onWheel={handleWheelZoom}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseUp}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            onClick={(e) => {
              e.stopPropagation();
              if (hasDraggedRef.current) {
                hasDraggedRef.current = false;
                return;
              }
              if (zoomScale === 1) {
                setZoomScale(2.2);
              } else {
                setZoomScale(1);
                setZoomPos({ x: 0, y: 0 });
              }
            }}
            style={{
              cursor: zoomScale > 1 ? "grab" : "zoom-in",
            }}
          >
            <img
              src={details.image}
              alt={details?.title || "Expanded Cover"}
              className="image-expand-modal-content"
              style={{
                transform: `translate(${zoomPos.x}px, ${zoomPos.y}px) scale(${zoomScale})`,
                transition: isDraggingRef.current
                  ? "none"
                  : "transform 0.2s ease-out",
              }}
            />
          </div>
        </div>
      )}

      {/* Smart TV Cast Modal */}
      {showCastModal && (
        <div
          className="infoview-cast-backdrop"
          onClick={() => !isCastConnecting && setShowCastModal(false)}
        >
          <div
            className="infoview-cast-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="infoview-cast-header">
              <div className="infoview-cast-header-title">
                <Cast size={20} className="infoview-cast-header-icon" />
                <span>Cast to Smart TV</span>
              </div>
              <div className="infoview-cast-header-actions">
                <button
                  className="infoview-cast-btn-icon"
                  title="Refresh device list"
                  onClick={() => scanCastDevices(3500)}
                  disabled={isScanningCast || isCastConnecting}
                >
                  <RefreshCw
                    size={16}
                    className={isScanningCast ? "animate-spin" : ""}
                  />
                </button>
                <button
                  className="infoview-cast-btn-icon"
                  title="Close"
                  onClick={() => setShowCastModal(false)}
                  disabled={isCastConnecting}
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            <div className="infoview-cast-body">
              {/* Section 1: Device Selection */}
              <div className="infoview-cast-section">
                <div className="infoview-cast-list-header">
                  <span>1. Select Device</span>
                  {isScanningCast && (
                    <span style={{ fontSize: "11px", color: "#60a5fa" }}>
                      Scanning...
                    </span>
                  )}
                </div>
                {isScanningCast && castDevices.length === 0 ? (
                  <div className="infoview-cast-loading">
                    <div className="infoview-cast-spinner" />
                    <p>Searching for Smart TVs and streaming devices...</p>
                    <span
                      style={{
                        fontSize: "12px",
                        color: "rgba(255,255,255,0.5)",
                      }}
                    >
                      Make sure your TV is on and connected to the same Wi-Fi.
                    </span>
                  </div>
                ) : castDevices.length === 0 ? (
                  <div className="infoview-cast-empty">
                    <Tv size={42} style={{ color: "rgba(255,255,255,0.3)" }} />
                    <p>No Smart TVs found on local network</p>
                    <span
                      style={{
                        fontSize: "12px",
                        color: "rgba(255,255,255,0.5)",
                      }}
                    >
                      Ensure your TV is powered on and connected to the same
                      Wi-Fi router.
                    </span>
                    <button
                      className="infoview-cast-rescan-btn"
                      onClick={() => scanCastDevices(4000)}
                    >
                      <RefreshCw size={14} />
                      <span>Scan Again</span>
                    </button>
                  </div>
                ) : (
                  <div className="infoview-cast-list">
                    {castDevices.map((dev) => {
                      const isSelected = castSelectedDevice?.id === dev.id;
                      const isCurrent =
                        activeCastDevice?.id === dev.id && isCasting;
                      return (
                        <div
                          key={dev.id}
                          className={`infoview-cast-item ${isSelected ? "active" : ""}`}
                          onClick={() => setCastSelectedDevice(dev)}
                          style={{ cursor: "pointer" }}
                        >
                          <Tv
                            size={22}
                            style={{
                              color: isSelected ? "#3b82f6" : "#94a3b8",
                            }}
                          />
                          <div className="infoview-cast-item-info">
                            <span className="infoview-cast-item-name">
                              {dev.name || "Smart TV"}
                              {isCurrent ? " (Active)" : ""}
                            </span>
                            <div className="infoview-cast-item-details">
                              <span className="infoview-cast-badge">
                                {dev.type?.toUpperCase() || "DLNA"}
                              </span>
                              <span>{dev.host || dev.address}</span>
                            </div>
                          </div>
                          <input
                            type="radio"
                            name="cast-device-select"
                            checked={isSelected}
                            onChange={() => setCastSelectedDevice(dev)}
                            style={{
                              cursor: "pointer",
                              accentColor: "#3b82f6",
                            }}
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Section 2: Quality & Subtitles */}
              <div
                className="infoview-cast-section"
                style={{ marginTop: "16px" }}
              >
                <div className="infoview-cast-list-header">
                  <span>2. Stream Quality & Subtitles</span>
                  {castTargetEp && !isSingleMovie && (
                    <span
                      style={{
                        fontSize: "11px",
                        color: "rgba(255,255,255,0.6)",
                      }}
                    >
                      Ep {castTargetEp.number}
                    </span>
                  )}
                </div>

                {isLoadingCastOptions ? (
                  <div
                    style={{
                      padding: "16px",
                      borderRadius: "8px",
                      background: "rgba(255,255,255,0.03)",
                      display: "flex",
                      alignItems: "center",
                      gap: "10px",
                      color: "rgba(255,255,255,0.7)",
                      fontSize: "13px",
                    }}
                  >
                    <div
                      className="infoview-cast-spinner"
                      style={{ width: 16, height: 16, borderWidth: 2 }}
                    />
                    <span>
                      Loading available qualities and subtitle tracks...
                    </span>
                  </div>
                ) : (
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "12px",
                    }}
                  >
                    {/* Quality Selector */}
                    <div>
                      <label
                        style={{
                          display: "block",
                          fontSize: "12px",
                          color: "rgba(255,255,255,0.7)",
                          marginBottom: "4px",
                        }}
                      >
                        Video Quality / Server
                      </label>
                      <select
                        className="infoview-cast-select"
                        value={
                          castSelectedSource
                            ? castSelectedSource.id ||
                              castSelectedSource.url ||
                              castSelectedSource.label
                            : ""
                        }
                        onChange={(e) => {
                          const val = e.target.value;
                          const found = castSources.find(
                            (s) => (s.id || s.url || s.label) === val,
                          );
                          if (found) setCastSelectedSource(found);
                        }}
                        disabled={isCastConnecting || castSources.length === 0}
                      >
                        {castSources.length === 0 ? (
                          <option value="">No sources available</option>
                        ) : (
                          castSources.map((s, idx) => (
                            <option
                              key={s.id || s.url || idx}
                              value={s.id || s.url || s.label}
                            >
                              {s.label || s.quality || `Source ${idx + 1}`}
                            </option>
                          ))
                        )}
                      </select>
                    </div>

                    {/* Subtitle Selector */}
                    <div>
                      <label
                        style={{
                          display: "block",
                          fontSize: "12px",
                          color: "rgba(255,255,255,0.7)",
                          marginBottom: "4px",
                        }}
                      >
                        Subtitle Track
                      </label>
                      <select
                        className="infoview-cast-select"
                        value={castSelectedSubtitleUrl}
                        onChange={(e) =>
                          setCastSelectedSubtitleUrl(e.target.value)
                        }
                        disabled={isCastConnecting}
                      >
                        <option value="none">Off (No Subtitles)</option>
                        {castSubtitles.map((sub, idx) => {
                          const lang =
                            sub.lang ||
                            sub.label ||
                            sub.name ||
                            `Track ${idx + 1}`;
                          const isDef = sub.default ? " [Default]" : "";
                          return (
                            <option key={sub.url || idx} value={sub.url}>
                              {lang}
                              {isDef}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  </div>
                )}
              </div>

              {/* Section 3: Cast Action Button */}
              <div style={{ marginTop: "20px" }}>
                {isCastConnecting && castConnectingStep && (
                  <div
                    style={{
                      padding: "8px 12px",
                      marginBottom: "12px",
                      borderRadius: "6px",
                      background: "rgba(59, 130, 246, 0.15)",
                      border: "1px solid rgba(59, 130, 246, 0.3)",
                      color: "#93c5fd",
                      fontSize: "12px",
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                    }}
                  >
                    <div
                      className="infoview-cast-spinner"
                      style={{ width: 14, height: 14, borderWidth: 2 }}
                    />
                    <span>{castConnectingStep}</span>
                  </div>
                )}
                <button
                  className="infoview-cast-start-btn"
                  disabled={
                    !castSelectedDevice ||
                    !castSelectedSource ||
                    isCastConnecting ||
                    isLoadingCastOptions
                  }
                  onClick={() => handleStartCast()}
                >
                  <Tv size={16} />
                  <span>
                    {isCastConnecting
                      ? castConnectingStep || "Connecting..."
                      : castSelectedDevice
                        ? `Cast to ${castSelectedDevice.name || "Smart TV"}`
                        : "Select a Device to Cast"}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Floating Active Cast Dock */}
      {isCasting && (
        <div className="infoview-cast-dock">
          <div className="infoview-cast-dock-info">
            <Cast size={22} className="infoview-cast-dock-icon" />
            <div className="infoview-cast-dock-text">
              <h4>{activeCastDevice?.name || "Smart TV"}</h4>
              <p>{activeCastTitle || "Now Streaming"}</p>
            </div>
          </div>
          <div className="infoview-cast-dock-controls">
            <button
              className="infoview-cast-dock-btn"
              title="Seek -10s"
              onClick={() => handleCastSeekRelative(-10)}
            >
              -10s
            </button>
            <button
              className="infoview-cast-dock-btn"
              title={isCastPlaying ? "Pause" : "Play"}
              onClick={handleToggleCastPlayPause}
            >
              {isCastPlaying ? (
                <Pause size={14} />
              ) : (
                <Play size={14} fill="currentColor" />
              )}
            </button>
            <button
              className="infoview-cast-dock-btn"
              title="Seek +10s"
              onClick={() => handleCastSeekRelative(10)}
            >
              +10s
            </button>
            <button
              className="infoview-cast-dock-disconnect"
              title="Stop casting"
              onClick={handleStopCast}
            >
              Disconnect
            </button>
          </div>
        </div>
      )}

      <Dialog
        open={Boolean(downloadOptionsModal)}
        onOpenChange={(open) => {
          if (!open) setDownloadOptionsModal(null);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogTitle>Download Options</DialogTitle>
          {downloadOptionsModal?.description && (
            <DialogDescription>
              {downloadOptionsModal.description}
            </DialogDescription>
          )}
          {downloadOptionsModal && (
            <div className="mt-4 flex max-h-[60vh] flex-col gap-3 overflow-y-auto pr-0.5">
              {(downloadOptionsModal.langOptions.length > 1 ||
                downloadOptionsModal.useAudioTrackPills) && (
                <Listbox
                  value={downloadOptionsModal.selectedLang}
                  onValueChange={(nextVal) => {
                    if (nextVal !== undefined) {
                      setDownloadOptionsModal((prev) =>
                        prev ? { ...prev, selectedLang: nextVal } : prev,
                      );
                    }
                  }}
                >
                  <ListboxList>
                    <ListboxGroup>
                      <ListboxGroupLabel>
                        {downloadOptionsModal.useAudioTrackPills
                          ? "Audio Track"
                          : "Language Version"}
                      </ListboxGroupLabel>
                      {downloadOptionsModal.langOptions.map((opt) => (
                        <ListboxItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </ListboxItem>
                      ))}
                    </ListboxGroup>
                  </ListboxList>
                </Listbox>
              )}

              {downloadOptionsModal.subtitleOptions.length > 0 && (
                <Listbox
                  value={downloadOptionsModal.selectedSub}
                  onValueChange={(nextVal) => {
                    if (nextVal !== undefined) {
                      setDownloadOptionsModal((prev) =>
                        prev ? { ...prev, selectedSub: nextVal } : prev,
                      );
                    }
                  }}
                >
                  <ListboxList>
                    <ListboxGroup>
                      <ListboxGroupLabel>Subtitles</ListboxGroupLabel>
                      {downloadOptionsModal.subtitleOptions.map((opt) => (
                        <ListboxItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </ListboxItem>
                      ))}
                    </ListboxGroup>
                  </ListboxList>
                </Listbox>
              )}

              <Listbox
                value={downloadOptionsModal.selectedQuality}
                onValueChange={(nextVal) => {
                  if (nextVal !== undefined) {
                    setDownloadOptionsModal((prev) =>
                      prev ? { ...prev, selectedQuality: nextVal } : prev,
                    );
                  }
                }}
              >
                <ListboxList>
                  <ListboxGroup>
                    <ListboxGroupLabel>Video Quality</ListboxGroupLabel>
                    {downloadOptionsModal.qualityOptions.map((opt) => (
                      <ListboxItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </ListboxItem>
                    ))}
                  </ListboxGroup>
                </ListboxList>
              </Listbox>

              <Listbox
                value=""
                onValueChange={() => {
                  const modal = downloadOptionsModal;
                  setDownloadOptionsModal(null);
                  const selectedOpt = (modal.langOptions || []).find(
                    (o) => o.value === modal.selectedLang,
                  );
                  submitDownloadRequest({
                    singleItem: modal.singleItem,
                    chosenLang: modal.useAudioTrackPills
                      ? [modal.selectedLang]
                      : modal.selectedLang,
                    chosenQuality: modal.selectedQuality,
                    chosenSubtitles:
                      modal.subtitleOptions.length > 0 && modal.selectedSub
                        ? [modal.selectedSub]
                        : null,
                    useAudioTrackPills: modal.useAudioTrackPills,
                    probedSubtitleTracks: modal.probedSubtitleTracks,
                    trackDownloadPref: modal.trackDownloadPref,
                    dubLanguage: selectedOpt?.isDubSource
                      ? selectedOpt.lang || selectedOpt.value
                      : null,
                  });
                }}
              >
                <ListboxList>
                  <ListboxItem
                    value="__confirm_download__"
                    className="font-semibold text-emerald-400 hover:text-emerald-300"
                  >
                    Download
                  </ListboxItem>
                </ListboxList>
              </Listbox>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
