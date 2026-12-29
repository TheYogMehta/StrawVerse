/* eslint-disable react-hooks/set-state-in-effect, react-hooks/exhaustive-deps, no-unused-vars */
import {
  Fragment,
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
  useMemo,
} from "react";
import "./css/Catalog.css";
import {
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  SlidersHorizontal,
  RotateCcw,
  Clock,
  LogIn,
} from "lucide-react";
import Swal from "sweetalert2";
import { swalSuccess, swalError, swalConfirm } from "../utils/swal";
import { apiPost, parseTags } from "../utils/common";

import CatalogHeader from "./catalog/CatalogHeader";
import LibraryStats from "./catalog/LibraryStats";
import RecentHistory from "./catalog/RecentHistory";
import AiringCalendar from "./catalog/AiringCalendar";
import CatalogGrid from "./catalog/CatalogGrid";
import TagPickerModal from "./catalog/TagPickerModal";
import { useUIStore } from "../state/uiStore";
import Dropdown from "./common/Dropdown";
import ProviderSearchModal from "./ProviderSearchModal";

const UNIVERSAL_GENRES = [
  "Action",
  "Adventure",
  "Comedy",
  "Demons",
  "Drama",
  "Ecchi",
  "Fantasy",
  "Game",
  "Harem",
  "Historical",
  "Horror",
  "Isekai",
  "Josei",
  "Kids",
  "Magic",
  "Martial Arts",
  "Mecha",
  "Military",
  "Music",
  "Mystery",
  "Parody",
  "Psychological",
  "Romance",
  "Samurai",
  "School",
  "Sci-Fi",
  "Seinen",
  "Shoujo",
  "Shounen",
  "Slice of Life",
  "Space",
  "Sports",
  "Supernatural",
  "Suspense",
  "Thriller",
  "Vampire",
];

const SEASONS_LIST = ["Winter", "Spring", "Summer", "Fall"];

const YEARS_LIST = [
  2027,
  2026,
  2025,
  2024,
  2023,
  2022,
  2021,
  2020,
  2019,
  2018,
  2017,
  2016,
  2015,
  2010,
  "Older",
];

const getMalStatusOptions = (type) => {
  const isManga = type === "Manga";
  return [
    { label: "All", value: "" },
    {
      label: isManga ? "Reading" : "Watching",
      value: isManga ? "reading" : "watching",
    },
    { label: "Completed", value: "completed" },
    {
      label: isManga ? "Plan to Read" : "Plan to Watch",
      value: isManga ? "plan_to_read" : "plan_to_watch",
    },
    { label: "On Hold", value: "on_hold" },
    { label: "Dropped", value: "dropped" },
    { label: "Not in List", value: "not_in_list" },
    { label: "New Series Only", value: "new_series_only" },
    { label: "Unwatched Sequels / Related", value: "unwatched_related" },
  ];
};

const STATUS_OPTIONS = [
  { label: "All", value: "" },
  { label: "Currently Airing / Ongoing", value: "airing" },
  { label: "Finished / Completed", value: "completed" },
  { label: "Upcoming", value: "upcoming" },
];

const FORMAT_OPTIONS = [
  { label: "All", value: "" },
  { label: "TV", value: "TV" },
  { label: "Movie", value: "Movie" },
  { label: "OVA", value: "OVA" },
  { label: "ONA", value: "ONA" },
  { label: "Special", value: "Special" },
  { label: "Manga", value: "Manga" },
  { label: "Manhwa", value: "Manhwa" },
  { label: "Manhua", value: "Manhua" },
];

const MOVIE_GENRES = [
  "Action",
  "Adventure",
  "Animation",
  "Comedy",
  "Crime",
  "Documentary",
  "Drama",
  "Family",
  "Fantasy",
  "History",
  "Horror",
  "Music",
  "Mystery",
  "Romance",
  "Sci-Fi",
  "Thriller",
  "War",
  "Western",
];

const MOVIE_FORMAT_OPTIONS = [
  { label: "All", value: "" },
  { label: "Movie", value: "movie" },
  { label: "TV Series", value: "tv" },
];

const MOVIE_STATUS_OPTIONS = [
  { label: "All", value: "" },
  { label: "Ongoing / Returning", value: "airing" },
  { label: "Released / Ended", value: "completed" },
  { label: "Upcoming", value: "upcoming" },
];

const MOVIE_SORT_OPTIONS = [
  { label: "Default", value: "" },
  { label: "Title A-Z", value: "title_asc" },
  { label: "Title Z-A", value: "title_desc" },
  { label: "Year (Newest)", value: "year_desc" },
  { label: "Year (Oldest)", value: "year_asc" },
  { label: "Rating (Highest)", value: "rating_desc" },
];

const MOVIE_YEARS_OPTIONS = [
  ...[
    2027, 2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017, 2016,
    2015, 2014, 2013, 2012, 2011, 2010,
  ].map((y) => ({ label: String(y), value: String(y) })),
  { label: "2000s", value: "2000s" },
  { label: "1990s", value: "1990s" },
  { label: "1980s", value: "1980s" },
  { label: "Before 1980", value: "pre_1980" },
];

const MOVIE_BUILTIN_FILTER_KEYS = new Set([
  "format",
  "genre",
  "year",
  "status",
  "downloadStatus",
  "sort",
  "tag",
]);

function normalizeMovieKindClient(val) {
  const norm = String(val || "").toLowerCase().trim();
  if (!norm) return null;
  if (norm === "movie" || norm === "movies" || norm === "film") return "movie";
  if (
    norm === "tv" ||
    norm === "series" ||
    norm === "tv series" ||
    norm === "tv-series" ||
    norm === "show" ||
    norm === "tv show" ||
    norm === "mini-series" ||
    norm === "miniseries"
  ) {
    return "tv";
  }
  return null;
}

function resolveMovieKindClient(item) {
  if (!item || typeof item !== "object") return null;
  const byType = normalizeMovieKindClient(item.type);
  if (byType) return byType;
  if (item.id !== null && item.id !== undefined) {
    const idStr = String(item.id).trim();
    if (/^movie:/i.test(idStr)) return "movie";
    if (/^tv:/i.test(idStr)) return "tv";
  }
  if (typeof item.isSingleMovie === "boolean") {
    return item.isSingleMovie ? "movie" : "tv";
  }
  return null;
}

function extractMovieYearClient(item) {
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
    const m = String(val).match(/\b(19\d{2}|20\d{2})\b/);
    if (m) {
      const yr = parseInt(m[1], 10);
      if (Number.isFinite(yr)) return yr;
    }
  }
  if (typeof item.title === "string") {
    const titleMatch = item.title.match(/\(\s*(19\d{2}|20\d{2})\s*\)\s*$/);
    if (titleMatch) {
      const yr = parseInt(titleMatch[1], 10);
      if (Number.isFinite(yr)) return yr;
    }
  }
  return null;
}

function matchesMovieYearClient(itemYear, filterYear) {
  if (filterYear === null || filterYear === undefined) return true;
  const target = String(filterYear).trim();
  if (!target || target.toLowerCase() === "all") return true;
  if (itemYear === null || itemYear === undefined) return false;

  const yearNum = Number(itemYear);
  if (!Number.isFinite(yearNum)) return false;

  if (target === "Older") return yearNum < 2010;
  if (target === "pre_1980") return yearNum < 1980;

  const decadeMatch = target.match(/^(\d{4})s$/i);
  if (decadeMatch) {
    const decadeStart = parseInt(decadeMatch[1], 10);
    return yearNum >= decadeStart && yearNum <= decadeStart + 9;
  }

  const targetNum = Number(target);
  if (Number.isFinite(targetNum)) {
    return yearNum === targetNum;
  }

  return false;
}

function normalizeGenresClient(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw
      .map((g) => {
        if (typeof g === "string") return g.trim().toLowerCase();
        if (g && typeof g === "object" && g.name) {
          return String(g.name).trim().toLowerCase();
        }
        return "";
      })
      .filter(Boolean);
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return normalizeGenresClient(parsed);
      } catch (_) {}
    }
    return trimmed
      .split(",")
      .map((g) => g.trim().toLowerCase())
      .filter(Boolean);
  }
  return [];
}

function sortMovieItemsClient(items, sortKey) {
  if (!Array.isArray(items)) return [];
  const list = items.slice();
  if (!sortKey) return list;

  const parseRating = (item) => {
    const raw =
      item?.rating !== undefined && item?.rating !== null
        ? item.rating
        : item?.score;
    if (raw === null || raw === undefined || raw === "") return null;
    const num = Number(raw);
    return Number.isFinite(num) ? num : null;
  };

  switch (sortKey) {
    case "title_asc":
      return list.sort((a, b) =>
        String(a?.title || "").localeCompare(String(b?.title || ""), undefined, {
          sensitivity: "base",
        }),
      );
    case "title_desc":
      return list.sort((a, b) =>
        String(b?.title || "").localeCompare(String(a?.title || ""), undefined, {
          sensitivity: "base",
        }),
      );
    case "year_desc":
      return list.sort((a, b) => {
        const ya = extractMovieYearClient(a);
        const yb = extractMovieYearClient(b);
        if (ya === null && yb === null) return 0;
        if (ya === null) return 1;
        if (yb === null) return -1;
        return yb - ya;
      });
    case "year_asc":
      return list.sort((a, b) => {
        const ya = extractMovieYearClient(a);
        const yb = extractMovieYearClient(b);
        if (ya === null && yb === null) return 0;
        if (ya === null) return 1;
        if (yb === null) return -1;
        return ya - yb;
      });
    case "rating_desc":
      return list.sort((a, b) => {
        const ra = parseRating(a);
        const rb = parseRating(b);
        if (ra === null && rb === null) return 0;
        if (ra === null) return 1;
        if (rb === null) return -1;
        return rb - ra;
      });
    default:
      return list;
  }
}

function matchSeasonYearClient(airedStr, season, year) {
  if (!airedStr && (season || year)) return false;
  if (!season && !year) return true;
  const s = String(airedStr).toLowerCase();

  if (year && year !== "All" && year !== "") {
    if (year === "Older") {
      const match = s.match(/\b(19\d\d|200\d)\b/);
      if (!match) return false;
    } else if (!s.includes(String(year).toLowerCase())) {
      return false;
    }
  }

  if (season && season !== "All" && season !== "") {
    const sLower = season.toLowerCase();
    if (s.includes(sLower)) return true;

    const winterMonths = ["jan", "feb", "mar", "-01-", "-02-", "-03-"];
    const springMonths = ["apr", "may", "jun", "-04-", "-05-", "-06-"];
    const summerMonths = ["jul", "aug", "sep", "-07-", "-08-", "-09-"];
    const fallMonths = ["oct", "nov", "dec", "-10-", "-11-", "-12-"];

    let months = [];
    if (sLower === "winter") months = winterMonths;
    else if (sLower === "spring") months = springMonths;
    else if (sLower === "summer") months = summerMonths;
    else if (sLower === "fall") months = fallMonths;

    return months.some((m) => s.includes(m));
  }

  return true;
}

function matchItemFilters(item, filters, mediaType = "", options = {}) {
  if (!item || !filters || Object.keys(filters).length === 0) return true;
  const isMovies = mediaType === "Movies";

  // 1. Tag filter
  if (filters.tag && filters.tag !== "All" && filters.tag !== "") {
    const targetTag = String(filters.tag).toLowerCase().trim();
    if (targetTag === "downloads") {
      const hasDl =
        (Array.isArray(item.Downloaded) && item.Downloaded.length > 0) ||
        (Array.isArray(item.DownloadedChapters) &&
          item.DownloadedChapters.length > 0) ||
        (Array.isArray(item.DownloadedEpisodes) &&
          item.DownloadedEpisodes.length > 0) ||
        (item.DownloadedEpisodes?.sub?.length || 0) +
          (item.DownloadedEpisodes?.dub?.length || 0) >
          0;
      if (hasDl) return true;
      if (!item.CustomTag) return false;
      const tags = parseTags(item.CustomTag);
      return tags.some(
        (t) => t && String(t).toLowerCase().trim() === targetTag,
      );
    } else {
      if (!item.CustomTag) return false;
      const tags = parseTags(item.CustomTag);
      const hasTag = tags.some(
        (t) => t && String(t).toLowerCase().trim() === targetTag,
      );
      if (!hasTag) return false;
    }
  }

  if (
    filters.downloadStatus &&
    filters.downloadStatus !== "all" &&
    filters.downloadStatus !== "" &&
    filters.downloadStatus !== "All"
  ) {
    const isDownloaded =
      (Array.isArray(item.Downloaded) && item.Downloaded.length > 0) ||
      (Array.isArray(item.DownloadedChapters) &&
        item.DownloadedChapters.length > 0) ||
      (Array.isArray(item.DownloadedEpisodes) &&
        item.DownloadedEpisodes.length > 0) ||
      (item.DownloadedEpisodes?.sub?.length || 0) +
        (item.DownloadedEpisodes?.dub?.length || 0) >
        0;

    const targetDl = String(filters.downloadStatus).toLowerCase().trim();
    if (targetDl === "downloaded" && !isDownloaded) {
      return false;
    }
    if (
      (targetDl === "not_downloaded" ||
        targetDl === "nondownloaded" ||
        targetDl === "not downloaded") &&
      isDownloaded
    ) {
      return false;
    }
  }

  // 2. Mapping filter (mapped vs unmapped aka unique to extension)
  if (filters.mapping && filters.mapping !== "All" && filters.mapping !== "") {
    const isMapped = Boolean(item.malid || item.MalID);
    if (filters.mapping === "mapped" && !isMapped) return false;
    if (filters.mapping === "unmapped" && isMapped) return false;
  }

  // 3. Watch / Reading Status filter (MAL + AniList + MangaBaka + Local)
  if (
    filters.malStatus &&
    filters.malStatus !== "All" &&
    filters.malStatus !== ""
  ) {
    const targetStatus = String(filters.malStatus).toLowerCase();
    const itemStatus = String(item.malStatus || "").toLowerCase();
    if (
      targetStatus === "not_in_list" ||
      targetStatus === "new_series_only" ||
      targetStatus === "unwatched_related"
    ) {
      if (itemStatus) return false;
    } else if (targetStatus === "watching" || targetStatus === "reading") {
      if (itemStatus !== "watching" && itemStatus !== "reading") {
        return false;
      }
    } else if (
      targetStatus === "plan_to_watch" ||
      targetStatus === "plan_to_read"
    ) {
      if (itemStatus !== "plan_to_watch" && itemStatus !== "plan_to_read") {
        return false;
      }
    } else if (targetStatus === "completed") {
      if (itemStatus !== "completed") return false;
    } else if (itemStatus !== targetStatus) {
      return false;
    }
  }

  // 4. Genre filter (supports single string or multi-select array)
  if (filters.genre && filters.genre !== "All" && filters.genre !== "") {
    const selectedGenres = (
      Array.isArray(filters.genre)
        ? filters.genre
        : String(filters.genre)
            .split(",")
            .map((g) => g.trim())
    ).filter((g) => g && g.toLowerCase() !== "all");
    if (selectedGenres.length > 0 && item.genres) {
      const itemGenresLower = String(item.genres).toLowerCase();
      if (
        !selectedGenres.every((g) => itemGenresLower.includes(g.toLowerCase()))
      )
        return false;
    }
  }

  // 4b. Exclude Genres (blacklist)
  if (filters.excludeGenre && filters.excludeGenre !== "") {
    const excludedGenres = (
      Array.isArray(filters.excludeGenre)
        ? filters.excludeGenre
        : String(filters.excludeGenre)
            .split(",")
            .map((g) => g.trim())
    ).filter((g) => g && g.toLowerCase() !== "all");
    if (excludedGenres.length > 0 && item.genres) {
      const itemGenresLower = String(item.genres).toLowerCase();
      if (excludedGenres.some((g) => itemGenresLower.includes(g.toLowerCase())))
        return false;
    }
  }

  // 5. Season & Year
  if (filters.season || filters.year) {
    if (isMovies && filters.year && filters.year !== "All" && filters.year !== "") {
      if (options.anyMovieHasYear) {
        const itemYear = extractMovieYearClient(item);
        if (!matchesMovieYearClient(itemYear, filters.year)) {
          return false;
        }
      }
    } else if (item.aired) {
      if (!matchSeasonYearClient(item.aired, filters.season, filters.year)) {
        return false;
      }
    }
  }

  // 6. Source / Extension filter
  if (filters.source && filters.source !== "All" && filters.source !== "") {
    const targetSource = String(filters.source).toLowerCase();
    const itemSource = String(item.provider || "").toLowerCase();
    if (!itemSource.includes(targetSource)) return false;
  }

  // 7. Format / Type filter
  if (filters.format && filters.format !== "All" && filters.format !== "") {
    if (isMovies) {
      const targetKind = normalizeMovieKindClient(filters.format);
      const itemKind = resolveMovieKindClient(item);
      if (targetKind && itemKind && itemKind !== targetKind) {
        return false;
      }
    } else if (item.type) {
      if (
        String(item.type).toLowerCase() !== String(filters.format).toLowerCase()
      ) {
        return false;
      }
    }
  }

  // 8. Airing / Publishing Status filter
  if (filters.status && filters.status !== "All" && filters.status !== "") {
    if (item.status) {
      const targetStatus = String(filters.status).toLowerCase();
      const itemStatus = String(item.status).toLowerCase();
      if (targetStatus === "airing" || targetStatus === "ongoing") {
        const matchesAiring = isMovies
          ? itemStatus.includes("airing") ||
            itemStatus.includes("ongoing") ||
            itemStatus.includes("returning") ||
            itemStatus.includes("in production") ||
            itemStatus.includes("continuing")
          : itemStatus.includes("airing") || itemStatus.includes("ongoing");
        if (!matchesAiring) {
          return false;
        }
      } else if (targetStatus === "completed" || targetStatus === "finished") {
        const matchesCompleted = isMovies
          ? itemStatus.includes("completed") ||
            itemStatus.includes("finished") ||
            itemStatus.includes("released") ||
            itemStatus.includes("ended")
          : itemStatus.includes("completed") || itemStatus.includes("finished");
        if (!matchesCompleted) {
          return false;
        }
      } else if (isMovies && targetStatus === "upcoming") {
        if (
          !itemStatus.includes("upcoming") &&
          !itemStatus.includes("planned") &&
          !itemStatus.includes("post production") &&
          !itemStatus.includes("not yet")
        ) {
          return false;
        }
      } else if (!itemStatus.includes(targetStatus)) {
        return false;
      }
    }
  }

  return true;
}

export default function Catalog({
  viewName: propViewName,
  type,
  provider,
  onSelectMedia,
  onTypeChange,
  initialSearchQuery = "",
  malLoggedIn = false,
  onNavigate,
}) {
  const viewName =
    propViewName ||
    (provider === "local"
      ? "home"
      : provider === "provider"
        ? "discover"
        : "filters");
  const persistedKey = `${viewName}:${type}`;
  const setCatalogState = useUIStore((s) => s.setCatalogState);
  const setCatalogCache = useUIStore((s) => s.setCatalogCache);
  const invalidateCatalogCache = useUIStore((s) => s.invalidateCatalogCache);

  const lastRequestRef = useRef(null);
  const sentinelRef = useRef(null);
  const infiniteObserverRef = useRef(null);
  const isFetchingMoreRef = useRef(false);

  const wrapperRef = useRef(null);
  const topSentinelRef = useRef(null);
  const topObserverRef = useRef(null);
  const isFetchingPrevRef = useRef(false);
  const lastScrollHeightRef = useRef(0);
  const pendingScrollAdjustRef = useRef(null);
  const isRestoredRef = useRef(false);
  const didFetchRef = useRef(false);
  const lastTypeRef = useRef(type);
  const lastProviderRef = useRef(provider);

  if (lastTypeRef.current !== type || lastProviderRef.current !== provider) {
    lastTypeRef.current = type;
    lastProviderRef.current = provider;
    didFetchRef.current = false;
  }

  const cacheKey = `${type}_${provider}`;
  const cache = useUIStore.getState().catalogCache[cacheKey];
  const persistedCatalog = useUIStore.getState().catalog[persistedKey];

  const [data, setData] = useState(
    () =>
      cache?.data || {
        results: [],
        totalPages: 0,
        currentPage: 1,
        hasNextPage: false,
      },
  );
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState(
    () => cache?.searchQuery ?? persistedCatalog?.searchQuery ?? "",
  );
  const [currentPage, setCurrentPage] = useState(
    () => cache?.currentPage || persistedCatalog?.currentPage || 1,
  );
  const [activeFilters, setActiveFilters] = useState(() => {
    if (cache?.activeFilters && Object.keys(cache.activeFilters).length > 0) {
      return cache.activeFilters;
    }
    if (
      persistedCatalog?.filters &&
      Object.keys(persistedCatalog.filters).length > 0
    ) {
      return persistedCatalog.filters;
    }
    if (provider === "local") {
      const defaultTag = type === "Manga" ? "Reading" : "Watching";
      return { tag: defaultTag };
    }
    return {};
  });
  const [availableFilters, setAvailableFilters] = useState(
    () => cache?.availableFilters || null,
  );
  const [errorMsg, setErrorMsg] = useState(() => cache?.errorMsg || "");
  const [localTags, setLocalTags] = useState([]);
  const [tagModalMedia, setTagModalMedia] = useState(null);
  const [providerSearchItem, setProviderSearchItem] = useState(null);
  const [isFilterPanelOpen, setIsFilterPanelOpen] = useState(() => {
    if (persistedCatalog?.isFilterPanelOpen !== undefined) {
      return persistedCatalog.isFilterPanelOpen;
    }
    return provider === "mal";
  });
  const [providerMetadataList, setProviderMetadataList] = useState([]);
  const [catalogSource, setCatalogSource] = useState(() => {
    return persistedCatalog?.source || "mal";
  });
  const [totalCount, setTotalCount] = useState(null);
  const [enableDownloadAll, setEnableDownloadAll] = useState(false);
  useEffect(() => {
    window.sharedStateAPI
      ?.getSettings?.(["enableDownloadAll"])
      .then((res) =>
        setEnableDownloadAll(Boolean(res?.settings?.enableDownloadAll)),
      )
      .catch(() => {});
  }, []);
  const tagChipsRef = useRef(null);

  const filteredProviders = useMemo(() => {
    return providerMetadataList.filter(
      (p) => p.media_type === type && p.table_name !== "anineko",
    );
  }, [providerMetadataList, type]);

  useEffect(() => {
    const fetchProviderMetadata = async () => {
      try {
        const res = await fetch("/api/providers/metadata").then((r) =>
          r.json(),
        );
        if (res?.providers && Array.isArray(res.providers)) {
          setProviderMetadataList(res.providers);
          if (type === "Movies") {
            const isValidMovieSource =
              catalogSource === "mal" ||
              catalogSource === "local" ||
              (catalogSource &&
                catalogSource.startsWith("ext:") &&
                res.providers.some(
                  (p) =>
                    p.media_type === "Movies" &&
                    `ext:${p.table_name}` === catalogSource,
                ));
            if (catalogSource && !isValidMovieSource) {
              setCatalogSource("mal");
              setCatalogState(persistedKey, { source: "mal" });
            }
          } else if (
            catalogSource &&
            (catalogSource.startsWith("unique:") ||
              catalogSource.startsWith("mapped:") ||
              catalogSource.startsWith("ext:"))
          ) {
            const targetName = catalogSource.split(":")[1];
            const isMapped = catalogSource.startsWith("mapped:");
            const isExt = catalogSource.startsWith("ext:");
            const match = res.providers.find(
              (p) =>
                p.media_type === type &&
                p.table_name === targetName &&
                (isExt
                  ? p.has_mapped || p.has_unmapped
                  : isMapped
                    ? p.has_mapped
                    : p.has_unmapped !== false),
            );
            if (!match && !(targetName === "mangabaka" && type === "Manga")) {
              setCatalogSource("mal");
              setCatalogState(persistedKey, { source: "mal" });
            }
          }
        }
      } catch (_) {}
    };
    fetchProviderMetadata();
  }, [type]);

  const activeFilterCount = useMemo(() => {
    return Object.entries(activeFilters).filter(([k, v]) => {
      if (k === "page") return false;
      if (v === "" || v === "All" || v === "all" || v == null) return false;
      return true;
    }).length;
  }, [activeFilters]);

  const rawResults = data?.results;
  const displayResults = useMemo(() => {
    if (!Array.isArray(rawResults)) return [];
    const anyMovieHasYear =
      type === "Movies" &&
      Boolean(activeFilters.year) &&
      rawResults.some((i) => extractMovieYearClient(i) !== null);
    const filtered = rawResults.filter((item) =>
      matchItemFilters(item, activeFilters, type, { anyMovieHasYear }),
    );
    if (type === "Movies" && activeFilters.sort) {
      return sortMovieItemsClient(filtered, activeFilters.sort);
    }
    return filtered;
  }, [rawResults, activeFilters, type]);

  const displayData = useMemo(
    () => ({
      ...data,
      results: displayResults,
    }),
    [data, displayResults],
  );

  const persistDiscoverFilters = (
    nextFilters,
    siteOverride,
    sourceOverride,
  ) => {
    if (type === "Movies") return;
    if (provider === "provider") {
      fetch(`/api/discover-filters/${type}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filters: nextFilters || {},
          site: siteOverride || data?.site || undefined,
        }),
      }).catch(() => {});
    } else if (provider === "mal") {
      try {
        localStorage.setItem(
          `catalog_filters_${type}`,
          JSON.stringify({
            source:
              sourceOverride !== undefined
                ? sourceOverride
                : catalogSource || "mal",
            filters: nextFilters || {},
          }),
        );
      } catch (_) {}
      fetch(`/api/catalog-filters/${type}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source:
            sourceOverride !== undefined
              ? sourceOverride
              : catalogSource || "mal",
          filters: nextFilters || {},
        }),
      }).catch(() => {});
    }
  };

  const invalidateCatalogCaches = useCallback(
    (targetType = type) => {
      didFetchRef.current = false;
      if (!window.catalogCache) return;
      const prefix = `${targetType}_`;
      Object.keys(window.catalogCache).forEach((k) => {
        if (
          k.startsWith(prefix) ||
          k.startsWith("Anime_") ||
          k.startsWith("Manga_")
        ) {
          if (
            window.catalogCache[k] &&
            typeof window.catalogCache[k] === "object"
          ) {
            window.catalogCache[k] = {
              ...window.catalogCache[k],
              data: null,
              fetchedPages: {},
            };
          } else {
            delete window.catalogCache[k];
          }
        }
      });
    },
    [type],
  );

  const handleToggleHidden = async (item) => {
    if (!item) return;
    try {
      const res = await apiPost(`/api/catalog-hidden/${type}/toggle`, {
        malid: item.malid || item.MalID || null,
        anilistId: item.anilistId || item.anilist_id || null,
        mangabakaId: item.mangabakaId || item.mangabaka_id || null,
        id: item.id || null,
        title: item.title || null,
      });
      if (res?.ok) {
        const shouldRemoveFromList = activeFilters.hiddenFilter !== "all";
        if (shouldRemoveFromList) {
          const isSame = (x) =>
            (item.malid && x.malid && String(item.malid) === String(x.malid)) ||
            (item.id && x.id && String(item.id) === String(x.id));
          setData((prev) =>
            prev?.results
              ? { ...prev, results: prev.results.filter((x) => !isSame(x)) }
              : prev,
          );
          setFetchedPages((prev) => {
            const next = {};
            for (const [p, arr] of Object.entries(prev || {})) {
              next[p] = Array.isArray(arr)
                ? arr.filter((x) => !isSame(x))
                : arr;
            }
            return next;
          });
        }
        invalidateCatalogCaches(type);
      }
    } catch (_) {}
  };

  const handleResetFilters = () => {
    setActiveFilters({});
    setCatalogState(persistedKey, { filters: {}, currentPage: 1 });
    setCurrentPage(1);
    persistDiscoverFilters({});
    fetchData(1, {});
  };

  const getItemTagInfo = useCallback((item) => {
    if (!item || !item.CustomTag) return null;
    const tags = parseTags(item.CustomTag);
    if (tags.length === 0) return null;
    return { tags };
  }, []);

  const handleOpenTagModal = (e, item) => {
    if (e && e.stopPropagation) e.stopPropagation();
    setTagModalMedia(item);
    if (!localTags || localTags.length === 0) {
      fetch(`/api/local/tags/view/${type}`)
        .then((res) => res.json())
        .then((tags) => {
          if (Array.isArray(tags)) setLocalTags(tags);
        })
        .catch((err) => console.error("Failed to fetch tags on demand:", err));
    }
  };

  const handleSelectTagInModal = async (selectedTag) => {
    if (!tagModalMedia) return;
    try {
      const activeProvider =
        tagModalMedia.provider &&
        tagModalMedia.provider !== "provider" &&
        tagModalMedia.provider !== "local source"
          ? tagModalMedia.provider
          : provider !== "provider" && provider !== "local"
            ? provider
            : undefined;

      const response = await apiPost("/api/local/tags/add", {
        type: type,
        id: tagModalMedia.id,
        provider: activeProvider,
        MalID: tagModalMedia.malid || tagModalMedia.MalID || tagModalMedia.id,
        CustomTag: selectedTag,
      });

      if (!response?.error) {
        invalidateCatalogCache([
          "Anime_local",
          "Manga_local",
          "Movies_local",
        ]);
        if (provider === "local") {
          setData((prev) => {
            if (!prev || !prev.results) return prev;
            return {
              ...prev,
              results: prev.results.filter(
                (i) =>
                  i.id !== tagModalMedia.id &&
                  (!i.malid ||
                    !tagModalMedia.malid ||
                    i.malid !== tagModalMedia.malid),
              ),
            };
          });
        } else {
          setData((prev) => {
            if (!prev || !prev.results) return prev;
            const updated = prev.results.map((i) =>
              i.id === tagModalMedia.id ||
              (i.malid &&
                tagModalMedia.malid &&
                i.malid === tagModalMedia.malid)
                ? { ...i, CustomTag: JSON.stringify([selectedTag]) }
                : i,
            );
            return { ...prev, results: updated };
          });
        }
        swalSuccess(
          "Tag Updated",
          `Set tag to "${selectedTag}" for ${tagModalMedia.title || "media"}.`,
        );
      } else {
        swalError("Error", response?.message || "Failed to update tag.");
      }
    } catch (err) {
      console.error("Error setting tag:", err);
    } finally {
      setTagModalMedia(null);
    }
  };

  const handleRemoveTagInModal = async () => {
    if (!tagModalMedia) return;
    try {
      const response = await apiPost("/api/local/tags/add", {
        type: type,
        id: tagModalMedia.id,
        provider:
          tagModalMedia.provider !== "provider" &&
          tagModalMedia.provider !== "local source"
            ? tagModalMedia.provider
            : undefined,
        MalID: tagModalMedia.malid || tagModalMedia.MalID || tagModalMedia.id,
        CustomTag: "",
      });

      if (!response?.error) {
        invalidateCatalogCache([
          "Anime_local",
          "Manga_local",
          "Movies_local",
        ]);
        if (provider === "local") {
          setData((prev) => {
            if (!prev || !prev.results) return prev;
            return {
              ...prev,
              results: prev.results.filter(
                (i) =>
                  i.id !== tagModalMedia.id &&
                  (!i.malid ||
                    !tagModalMedia.malid ||
                    i.malid !== tagModalMedia.malid),
              ),
            };
          });
        } else {
          setData((prev) => {
            if (!prev || !prev.results) return prev;
            const updated = prev.results.map((i) =>
              i.id === tagModalMedia.id ||
              (i.malid &&
                tagModalMedia.malid &&
                i.malid === tagModalMedia.malid)
                ? { ...i, CustomTag: "" }
                : i,
            );
            return { ...prev, results: updated };
          });
        }
        swalSuccess(
          "Tag Removed",
          `Removed tag from ${tagModalMedia.title || "media"}.`,
        );
      }
    } catch (err) {
      console.error("Error removing tag:", err);
    } finally {
      setTagModalMedia(null);
    }
  };

  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const checkTagScroll = useCallback(() => {
    const el = tagChipsRef.current;
    if (!el) return;
    const { scrollLeft, scrollWidth, clientWidth } = el;
    setCanScrollLeft(scrollLeft > 10);
    setCanScrollRight(scrollWidth - (scrollLeft + clientWidth) > 10);
  }, []);

  const isMouseDownRef = useRef(false);
  const startXRef = useRef(0);
  const scrollLeftRef = useRef(0);
  const isDraggingRef = useRef(false);

  useEffect(() => {
    checkTagScroll();
    const el = tagChipsRef.current;
    if (!el) return;

    const animId = requestAnimationFrame(checkTagScroll);
    el.addEventListener("scroll", checkTagScroll, { passive: true });
    window.addEventListener("resize", checkTagScroll);

    const handleWheel = (e) => {
      if (e.deltaY !== 0) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };

    const handleMouseDown = (e) => {
      if (e.button !== 0 && e.button !== 2) return;
      isMouseDownRef.current = true;
      isDraggingRef.current = false;
      startXRef.current = e.pageX - el.offsetLeft;
      scrollLeftRef.current = el.scrollLeft;
      el.classList.add("is-dragging");
    };

    const handleMouseMove = (e) => {
      if (!isMouseDownRef.current) return;
      const x = e.pageX - el.offsetLeft;
      const walk = x - startXRef.current;
      if (Math.abs(walk) > 5) {
        isDraggingRef.current = true;
      }
      el.scrollLeft = scrollLeftRef.current - walk;
    };

    const handleMouseUp = () => {
      if (isMouseDownRef.current) {
        isMouseDownRef.current = false;
        el.classList.remove("is-dragging");
        setTimeout(() => {
          isDraggingRef.current = false;
        }, 50);
      }
    };

    const handleContextMenu = (e) => {
      if (isDraggingRef.current) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    el.addEventListener("wheel", handleWheel, { passive: false });
    el.addEventListener("mousedown", handleMouseDown);
    el.addEventListener("contextmenu", handleContextMenu);
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);

    const ro = new ResizeObserver(() => checkTagScroll());
    ro.observe(el);

    return () => {
      cancelAnimationFrame(animId);
      el.removeEventListener("scroll", checkTagScroll);
      el.removeEventListener("wheel", handleWheel);
      el.removeEventListener("mousedown", handleMouseDown);
      el.removeEventListener("contextmenu", handleContextMenu);
      window.removeEventListener("resize", checkTagScroll);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      ro.disconnect();
    };
  }, [localTags, checkTagScroll]);

  const scrollTags = (direction) => {
    if (tagChipsRef.current) {
      const scrollAmount = tagChipsRef.current.clientWidth * 0.75;
      tagChipsRef.current.scrollBy({
        left: direction === "left" ? -scrollAmount : scrollAmount,
        behavior: "smooth",
      });
      setTimeout(checkTagScroll, 350);
    }
  };

  const [linkingMalItem, setLinkingMalItem] = useState(null);
  const [stats, setStats] = useState(null);
  const [recentHistory, setRecentHistory] = useState([]);
  const [infiniteScroll, setInfiniteScroll] = useState(() =>
    cache?.infiniteScroll !== undefined ? cache.infiniteScroll : true,
  );
  const [infiniteLoading, setInfiniteLoading] = useState(false);

  const [draggedIndex, setDraggedIndex] = useState(null);
  const [dragOverIndex, setDragOverIndex] = useState(null);

  const [discoverTab, setDiscoverTab] = useState(
    () => cache?.discoverTab || persistedCatalog?.discoverTab || "latest",
  );

  const [fetchedPages, setFetchedPages] = useState(
    () => cache?.fetchedPages || {},
  );
  const [loadedPageStart, setLoadedPageStart] = useState(
    () => cache?.loadedPageStart || 1,
  );
  const [loadedPageEnd, setLoadedPageEnd] = useState(
    () => cache?.loadedPageEnd || 1,
  );
  const [scheduleData, setScheduleData] = useState([]);
  const [calendarDayFilter, setCalendarDayFilter] = useState("Today");
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [scheduleUpdating, setScheduleUpdating] = useState(false);
  const [timeTicker, setTimeTicker] = useState(Date.now());

  const lastLoadedKeyRef = useRef(`${type}_${provider}`);
  const scrollDebounceRef = useRef(null);
  const persistedScrollTimerRef = useRef(null);

  const handleScroll = (e) => {
    const scrollTop = e.target.scrollTop;
    const activeCacheKey = `${type}_${provider}`;
    const currentCacheEntry =
      useUIStore.getState().catalogCache[activeCacheKey] || {};

    if (discoverTab === "calendar") {
      setCatalogCache(activeCacheKey, { calendarScrollPosition: scrollTop });
      if (persistedScrollTimerRef.current) {
        clearTimeout(persistedScrollTimerRef.current);
      }
      persistedScrollTimerRef.current = setTimeout(() => {
        setCatalogState(persistedKey, { calendarScrollTop: scrollTop });
      }, 200);
      return;
    }

    // CRITICAL: If the view was just mounted and scroll restoration hasn't completed,
    // do not allow an initial mount event (scrollTop = 0) to wipe out the saved scroll position!
    const savedPersistedScroll =
      useUIStore.getState().catalog[persistedKey]?.scrollTop || 0;
    if (
      !isRestoredRef.current &&
      ((currentCacheEntry?.scrollPosition || 0) > 10 ||
        (currentCacheEntry?.lastActivePage || 1) > 1 ||
        savedPersistedScroll > 10)
    ) {
      return;
    }

    if (scrollTop <= 10) {
      setCatalogCache(activeCacheKey, {
        scrollPosition: scrollTop,
        lastActivePage: 1,
        cardIndexInPage: 0,
        cardTopOffset: 0,
      });
      if (persistedScrollTimerRef.current) {
        clearTimeout(persistedScrollTimerRef.current);
      }
      persistedScrollTimerRef.current = setTimeout(() => {
        setCatalogState(persistedKey, { scrollTop: 0 });
      }, 200);
      return;
    }

    setCatalogCache(activeCacheKey, { scrollPosition: scrollTop });
    if (persistedScrollTimerRef.current) {
      clearTimeout(persistedScrollTimerRef.current);
    }
    persistedScrollTimerRef.current = setTimeout(() => {
      setCatalogState(persistedKey, { scrollTop });
    }, 200);

    // Debounce layout-thrashing DOM queries and offset measurements during fast scrolling
    if (scrollDebounceRef.current) {
      clearTimeout(scrollDebounceRef.current);
    }
    scrollDebounceRef.current = setTimeout(() => {
      if (wrapperRef.current) {
        const cards = wrapperRef.current.querySelectorAll(".media-card");
        const headerEl =
          wrapperRef.current.querySelector(".catalog-sticky-top") ||
          wrapperRef.current.querySelector(".catalog-header");
        const headerHeight = headerEl ? headerEl.offsetHeight : 80;
        const visibleTop =
          (wrapperRef.current ? wrapperRef.current.scrollTop : scrollTop) +
          headerHeight;

        if (cards && cards.length > 0) {
          let topCardIdx = 0;
          for (let i = 0; i < cards.length; i++) {
            if (cards[i].offsetTop + cards[i].offsetHeight > visibleTop + 10) {
              topCardIdx = i;
              break;
            }
          }

          let accumulated = 0;
          let activePage = loadedPageStart;
          let cardInPage = 0;

          for (let p = loadedPageStart; p <= loadedPageEnd; p++) {
            const pLen = fetchedPages[p]?.length || 0;
            if (topCardIdx < accumulated + pLen) {
              activePage = p;
              cardInPage = topCardIdx - accumulated;
              break;
            }
            accumulated += pLen;
          }

          const cardEl = cards[topCardIdx];
          const cardOffset = cardEl ? visibleTop - cardEl.offsetTop : 0;

          setCatalogCache(activeCacheKey, {
            lastActivePage: activePage,
            cardIndexInPage: cardInPage,
            cardTopOffset: cardOffset,
          });
        }
      }
    }, 150);
  };

  useEffect(() => {
    const activeKey = lastLoadedKeyRef.current;
    if (!activeKey) return;
    if (!didFetchRef.current) return;
    const prevCache = useUIStore.getState().catalogCache[activeKey] || {};
    const existingScroll = prevCache.scrollPosition || 0;
    const existingLastActivePage = prevCache.lastActivePage || currentPage;
    const existingCardIndexInPage = prevCache.cardIndexInPage || 0;
    const existingCardTopOffset = prevCache.cardTopOffset || 0;
    const existingCalendarScroll = prevCache.calendarScrollPosition || 0;

    setCatalogCache(activeKey, {
      data,
      searchQuery,
      currentPage,
      activeFilters,
      availableFilters,
      errorMsg,
      discoverTab,
      infiniteScroll,
      fetchedPages,
      loadedPageStart,
      loadedPageEnd,
      scrollPosition: existingScroll,
      lastActivePage: existingLastActivePage,
      cardIndexInPage: existingCardIndexInPage,
      cardTopOffset: existingCardTopOffset,
      calendarScrollPosition: existingCalendarScroll,
    });
    setCatalogState(persistedKey, {
      source: catalogSource,
      filters: activeFilters,
      searchQuery,
      currentPage,
      discoverTab,
      isFilterPanelOpen,
    });
  }, [
    data,
    searchQuery,
    currentPage,
    activeFilters,
    availableFilters,
    errorMsg,
    discoverTab,
    infiniteScroll,
    fetchedPages,
    loadedPageStart,
    loadedPageEnd,
    catalogSource,
    isFilterPanelOpen,
  ]);

  useEffect(() => {
    const activeCacheKey = `${type}_${provider}`;
    const currentCache = useUIStore.getState().catalogCache[activeCacheKey];
    const currentPersisted = useUIStore.getState().catalog[persistedKey];
    if (
      (currentCache || (currentPersisted?.scrollTop || 0) > 0 || (currentPersisted?.calendarScrollTop || 0) > 0) &&
      wrapperRef.current &&
      data?.results &&
      data.results.length > 0 &&
      !isRestoredRef.current
    ) {
      if (discoverTab === "calendar") {
        wrapperRef.current.scrollTop =
          currentCache?.calendarScrollPosition ??
          currentPersisted?.calendarScrollTop ??
          0;
        isRestoredRef.current = true;
        return;
      }

      const applyScroll = () => {
        if (!wrapperRef.current) return;
        let restoredScroll =
          currentCache?.scrollPosition ?? currentPersisted?.scrollTop ?? 0;
        const headerEl = wrapperRef.current.querySelector(".catalog-header");
        const headerHeight = headerEl ? headerEl.offsetHeight : 80;

        if (
          currentCache?.lastActivePage &&
          currentCache?.cardIndexInPage !== undefined
        ) {
          const cards = wrapperRef.current.querySelectorAll(".media-card");
          let targetCardIdx = 0;
          for (let p = loadedPageStart; p < currentCache.lastActivePage; p++) {
            targetCardIdx += fetchedPages[p]?.length || 0;
          }
          targetCardIdx += currentCache.cardIndexInPage || 0;

          if (cards && cards[targetCardIdx]) {
            restoredScroll = Math.max(
              0,
              cards[targetCardIdx].offsetTop -
                headerHeight +
                (currentCache.cardTopOffset || 0),
            );
          }
        }
        wrapperRef.current.scrollTop = restoredScroll;
      };

      applyScroll();
      const raf = requestAnimationFrame(applyScroll);
      const timer = setTimeout(() => {
        applyScroll();
        isRestoredRef.current = true;
      }, 60);

      return () => {
        cancelAnimationFrame(raf);
        clearTimeout(timer);
      };
    }
  }, [data?.results, discoverTab]);

  useLayoutEffect(() => {
    if (pendingScrollAdjustRef.current && wrapperRef.current) {
      const adjust = pendingScrollAdjustRef.current;
      if (typeof adjust === "number") {
        wrapperRef.current.scrollTop += adjust;
      } else if (adjust.type === "prepend") {
        const { pageSize } = adjust;
        const cards = wrapperRef.current.querySelectorAll(".media-card");
        if (cards && cards[0] && cards[pageSize]) {
          const h = cards[pageSize].offsetTop - cards[0].offsetTop;
          wrapperRef.current.scrollTop += h;
        }
      }
      pendingScrollAdjustRef.current = null;
    }
  });

  const canReorder =
    provider === "local" &&
    (!searchQuery || searchQuery.trim().length === 0) &&
    !linkingMalItem;

  const getCustomOrderKey = (currentTag = activeFilters.tag) => {
    return `${type}_local_${currentTag || "all"}`;
  };

  const applyCustomOrder = (resultsList) => {
    if (!resultsList || resultsList.length === 0) return resultsList;
    return resultsList;
  };

  const handleDragStart = (e, index) => {
    if (!canReorder) return;
    setDraggedIndex(index);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", index);
  };

  const handleDragOver = (e, index) => {
    if (!canReorder) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dragOverIndex !== index) {
      setDragOverIndex(index);
    }
  };

  const handleDragLeave = (_e, index) => {
    if (!canReorder) return;
    if (dragOverIndex === index) {
      setDragOverIndex(null);
    }
  };

  const handleDrop = async (e, dropIndex) => {
    if (!canReorder) return;
    e.preventDefault();
    if (draggedIndex === null || draggedIndex === dropIndex || !data?.results) {
      setDraggedIndex(null);
      setDragOverIndex(null);
      return;
    }

    const updated = [...data.results];
    const [movedItem] = updated.splice(draggedIndex, 1);
    updated.splice(dropIndex, 0, movedItem);

    setData((prev) => ({
      ...prev,
      results: updated,
    }));

    const orderIds = updated.map((item) => item.id);
    const key = getCustomOrderKey();

    if (window.sharedStateAPI && window.sharedStateAPI.updateSetting) {
      window.sharedStateAPI
        .updateSetting(`custom_order_${key}`, orderIds)
        .catch(() => {});
    }

    try {
      await fetch("/api/local/reorder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, order: orderIds }),
      });
    } catch (err) {
      console.error("Failed to persist title reorder:", err);
    }

    setDraggedIndex(null);
    setDragOverIndex(null);
  };

  const handleDragEnd = () => {
    setDraggedIndex(null);
    setDragOverIndex(null);
  };

  const handleTouchStart = (_e, index) => {
    if (!canReorder) return;
    setDraggedIndex(index);
  };

  const handleTouchMove = (e) => {
    if (!canReorder || draggedIndex === null) return;
    const touch = e.touches[0];
    const element = document.elementFromPoint(touch.clientX, touch.clientY);
    if (!element) return;
    const card = element.closest(".media-card");
    if (card) {
      const indexAttr = card.getAttribute("data-index");
      if (indexAttr !== null) {
        const index = parseInt(indexAttr, 10);
        if (dragOverIndex !== index) {
          setDragOverIndex(index);
        }
      }
    }
  };

  const handleTouchEnd = async () => {
    if (!canReorder || draggedIndex === null) return;
    const dropIndex = dragOverIndex;
    if (dropIndex !== null && draggedIndex !== dropIndex && data?.results) {
      const updated = [...data.results];
      const [movedItem] = updated.splice(draggedIndex, 1);
      updated.splice(dropIndex, 0, movedItem);

      setData((prev) => ({
        ...prev,
        results: updated,
      }));

      const orderIds = updated.map((item) => item.id);
      const key = getCustomOrderKey();

      if (window.sharedStateAPI && window.sharedStateAPI.updateSetting) {
        window.sharedStateAPI
          .updateSetting(`custom_order_${key}`, orderIds)
          .catch(() => {});
      }

      try {
        await fetch("/api/local/reorder", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key, order: orderIds }),
        });
      } catch (err) {
        console.error("Failed to persist title reorder:", err);
      }
    }
    setDraggedIndex(null);
    setDragOverIndex(null);
  };

  // Built-in local MAL catalog filters; extension providers supply their own `filters` object.
  const siteFilterDefs = {
    mal: {
      sort: {
        label: "Sort",
        options: {
          Latest: "",
          Oldest: "oldest",
          "Top Rated": "score",
          "Most Popular": "popularity",
          "Least Popular": "least_popular",
          "Title A-Z": "title-az",
        },
      },
    },
  };

  const getApiEndpoint = (source = catalogSource) => {
    if (provider === "local") {
      return `/api/list/${type}/local`;
    }
    if (provider === "provider") {
      return `/api/list/${type}/provider`;
    }
    if (type === "Movies") {
      if (source === "local") {
        return "/api/list/Movies/local";
      }
      if (source && source.startsWith("ext:")) {
        return `/api/list/Movies/${encodeURIComponent(source.slice(4))}`;
      }
      return "/api/list/Movies/provider";
    }
    if (source && source.startsWith("unique:")) {
      const p = source.split(":")[1];
      return `/api/list/${type}/unique_${p}`;
    }
    if (
      source &&
      (source.startsWith("on:") ||
        source.startsWith("mapped:") ||
        source.startsWith("ext:"))
    ) {
      return `/api/list/${type}/${source}`;
    }
    return `/api/list/${type}/mal`;
  };

  const preloadPagesAround = async (targetPage, currentFilters) => {
    const startP = Math.max(1, targetPage - 1);
    const endP = targetPage + 1;
    const endpoint = getApiEndpoint(catalogSource);

    let updatedPages = {};
    setFetchedPages((prev) => {
      updatedPages = { ...prev };
      return prev;
    });

    const pagesToFetch = [];
    for (let p = startP; p <= endP; p++) {
      if (!updatedPages[p]) {
        pagesToFetch.push(p);
      }
    }

    if (pagesToFetch.length > 0) {
      await Promise.all(
        pagesToFetch.map(async (p) => {
          try {
            const response = await fetch(endpoint, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                filters: { ...currentFilters, page: p },
              }),
            });
            if (response.ok) {
              const resData = await response.json();
              if (resData?.results) {
                updatedPages[p] = applyCustomOrder(
                  resData.results,
                  currentFilters,
                );
              }
            }
          } catch (e) {
            console.error(`Failed to preload page ${p}:`, e);
          }
        }),
      );
    }

    setFetchedPages(updatedPages);

    let actualEnd = endP;
    const windowResults = [];
    for (let p = startP; p <= endP; p++) {
      if (updatedPages[p]) {
        windowResults.push(...updatedPages[p]);
      } else if (p > targetPage) {
        actualEnd = p - 1;
      }
    }

    setLoadedPageStart(startP);
    setLoadedPageEnd(actualEnd);
    setData((prev) => ({
      ...prev,
      currentPage: targetPage,
      results: windowResults,
    }));
    didFetchRef.current = true;
  };

  const handleCatalogSourceChange = (newSource) => {
    setCatalogSource(newSource);
    setCatalogState(persistedKey, { source: newSource, currentPage: 1 });
    setCurrentPage(1);
    setData(null);
    setFetchedPages({});
    setLoadedPageStart(1);
    setLoadedPageEnd(1);
    persistDiscoverFilters(activeFilters, undefined, newSource);
    fetchData(1, activeFilters, null, undefined, false, newSource);
  };

  // Request body for one catalog page, with provider filter values mapped.
  const buildListBody = (page, currentFilters, activeSearch) => {
    const mappedFilters = {
      ...currentFilters,
      page: page,
    };
    if (activeSearch) {
      mappedFilters.keyword = activeSearch;
    }
    const activeSite = data?.site || provider;
    const defs =
      availableFilters ||
      siteFilterDefs[activeSite] ||
      siteFilterDefs[provider];
    if (defs) {
      for (const [fKey, fDef] of Object.entries(defs)) {
        if (currentFilters[fKey] && fDef?.options?.[currentFilters[fKey]]) {
          mappedFilters[fKey] = fDef.options[currentFilters[fKey]];
        }
      }
    }
    return { filters: mappedFilters, keyword: activeSearch || undefined };
  };

  const fetchData = async (
    page = 1,
    currentFilters = activeFilters,
    searchOverride = null,
    linkingOverride = undefined,
    isAppend = false,
    sourceOverride = null,
  ) => {
    const currentRequestId = Math.random();
    lastRequestRef.current = currentRequestId;

    if (!isAppend) {
      setLoading(true);
      setErrorMsg("");
    } else {
      setInfiniteLoading(true);
    }
    try {
      const activeSearch =
        searchOverride !== null ? searchOverride : searchQuery;
      const isLinking =
        linkingOverride !== undefined ? linkingOverride : linkingMalItem;
      const activeSource = sourceOverride || catalogSource;

      let endpoint;
      if (isLinking) {
        endpoint = `/api/list/${type}/search?query=${encodeURIComponent(activeSearch)}`;
      } else {
        endpoint = getApiEndpoint(activeSource);
      }

      if (provider === "mal" && type !== "Movies" && !isAppend && page === 1) {
        const countEndpoint = `/api/count/${type}/${activeSource || "mal"}`;
        fetch(countEndpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            filters: currentFilters,
            keyword: activeSearch,
          }),
        })
          .then((r) => r.json())
          .then((cRes) => {
            if (cRes && typeof cRes.count === "number") {
              setTotalCount(cRes.count);
            }
          })
          .catch(() => {});
      }

      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildListBody(page, currentFilters, activeSearch)),
      });

      if (!response.ok) throw new Error("Network error fetching catalog data.");
      const resData = await response.json();

      if (lastRequestRef.current !== currentRequestId) {
        return;
      }

      if (resData?.extension_missing) {
        if (!isAppend) {
          setErrorMsg(
            `Extension missing. Please install a provider for ${type} in Settings.`,
          );
          setFetchedPages({});
          setLoadedPageStart(1);
          setLoadedPageEnd(1);
          setData({
            results: [],
            totalPages: 0,
            currentPage: 1,
            hasNextPage: false,
          });
        }
      } else if (resData?.error) {
        const lowerMsg = (resData.message || "").toLowerCase();
        const isNoResultsError =
          lowerMsg.includes("no anime found") ||
          lowerMsg.includes("no manga found") ||
          lowerMsg.includes("no results found");

        if (!isAppend) {
          if (!isNoResultsError) {
            setErrorMsg(resData.message || "Failed to fetch catalog.");
          } else {
            setErrorMsg("");
          }
          setFetchedPages({});
          setLoadedPageStart(1);
          setLoadedPageEnd(1);
          setData({
            results: [],
            totalPages: 0,
            currentPage: 1,
            hasNextPage: false,
          });
        }
      } else {
        lastLoadedKeyRef.current = `${type}_${provider}`;
        const sortedResults = applyCustomOrder(
          resData?.results || [],
          currentFilters,
        );
        if (isAppend) {
          setFetchedPages((prev) => ({ ...prev, [page]: sortedResults }));
          setLoadedPageEnd(page);

          setData((prevData) => ({
            ...resData,
            currentPage: page,
            results: [...(prevData?.results || []), ...sortedResults],
          }));
        } else {
          if (
            page > 1 &&
            sortedResults.length === 0 &&
            resData?.totalPages > 0 &&
            page > resData.totalPages
          ) {
            const clampedPage = resData.totalPages;
            setCurrentPage(clampedPage);
            fetchData(clampedPage, currentFilters, activeSearch || null, null);
            return;
          }
          setFetchedPages({ [page]: sortedResults });
          setLoadedPageStart(page);
          setLoadedPageEnd(page);

          setData({
            ...resData,
            currentPage: page,
            results: sortedResults,
          });

          if (
            infiniteScroll &&
            page > 1 &&
            catalogSource !== "unique:anilist" &&
            catalogSource !== "unique:mangabaka"
          ) {
            preloadPagesAround(page, currentFilters);
          }
        }
        if (
          resData?.availableFilters &&
          typeof resData.availableFilters === "object" &&
          !Array.isArray(resData.availableFilters)
        ) {
          setAvailableFilters(resData.availableFilters);
        } else if (resData?.site && siteFilterDefs[resData.site]) {
          setAvailableFilters(siteFilterDefs[resData.site]);
        } else if (provider === "mal" && siteFilterDefs.mal) {
          setAvailableFilters(siteFilterDefs.mal);
        } else {
          setAvailableFilters(null);
        }
        didFetchRef.current = true;
      }
    } catch (err) {
      if (lastRequestRef.current !== currentRequestId) {
        return;
      }
      console.error(err);
      if (!isAppend) {
        setErrorMsg(
          "Failed to load data. Please verify your settings or server connection.",
        );
        setFetchedPages({});
        setLoadedPageStart(1);
        setLoadedPageEnd(1);
        setData({
          results: [],
          totalPages: 0,
          currentPage: 1,
          hasNextPage: false,
        });
      }
    } finally {
      if (lastRequestRef.current === currentRequestId) {
        setLoading(false);
        setInfiniteLoading(false);
        isFetchingMoreRef.current = false;
      }
    }
  };

  const handleCancelLinking = () => {
    setLinkingMalItem(null);
    setSearchQuery("");
    fetchData(1, activeFilters, "", null);
  };

  const lastStatsJsonRef = useRef("");
  const lastHistoryJsonRef = useRef("");

  const fetchHistoryData = useCallback(async () => {
    if (provider !== "local") return;
    try {
      const statsRes = await fetch("/api/history/stats");
      if (statsRes.ok) {
        const sData = await statsRes.json();
        const serialized = JSON.stringify(sData);
        if (serialized !== lastStatsJsonRef.current) {
          lastStatsJsonRef.current = serialized;
          setStats(sData);
        }
      }
    } catch (err) {
      console.error("Failed to fetch history stats:", err);
    }

    try {
      const listRes = await fetch("/api/history/list?shelf=true&limit=15");
      if (listRes.ok) {
        const hData = await listRes.json();
        const filtered = (hData || []).filter((item) => item.type === type);
        const getGroupKey = (item) => {
          if (item.mal_id) {
            return `mal_${item.mal_id}`;
          }
          const cleanTitle = (item.title || "")
            .toLowerCase()
            .replace(/[^a-z0-9]/g, "");
          return `title_${cleanTitle}`;
        };

        const grouped = {};
        for (const item of filtered) {
          const key = getGroupKey(item);
          if (!grouped[key]) {
            grouped[key] = item;
          } else {
            const curTime = new Date(item.date).getTime() || 0;
            const existingTime = new Date(grouped[key].date).getTime() || 0;
            if (curTime > existingTime) {
              grouped[key] = item;
            }
          }
        }
        const unique = [];
        const added = new Set();
        for (const item of filtered) {
          const key = getGroupKey(item);
          if (!added.has(key)) {
            added.add(key);
            unique.push(grouped[key]);
          }
        }
        const serialized = JSON.stringify(unique);
        if (serialized !== lastHistoryJsonRef.current) {
          lastHistoryJsonRef.current = serialized;
          setRecentHistory(unique);
        }
      }
    } catch (err) {
      console.error("Failed to fetch history list:", err);
    }
  }, [type, provider]);

  useEffect(() => {
    const activeCacheKey = `${type}_${provider}`;
    const currentCache = useUIStore.getState().catalogCache[activeCacheKey];
    const savedCatalog = useUIStore.getState().catalog[persistedKey];

    if (
      currentCache &&
      (!initialSearchQuery || currentCache.searchQuery === initialSearchQuery)
    ) {
      lastLoadedKeyRef.current = activeCacheKey;
      setSearchQuery(currentCache.searchQuery || "");
      setCurrentPage(
        currentCache.currentPage || currentCache.lastActivePage || 1,
      );
      setActiveFilters(currentCache.activeFilters || {});
      setAvailableFilters(currentCache.availableFilters || null);
      setErrorMsg(currentCache.errorMsg || "");
      if (currentCache.discoverTab) setDiscoverTab(currentCache.discoverTab);
      if (currentCache.infiniteScroll !== undefined)
        setInfiniteScroll(currentCache.infiniteScroll);

      if (currentCache.data?.results && currentCache.data.results.length > 0) {
        setData(currentCache.data);
        setFetchedPages(currentCache.fetchedPages || {});
        setLoadedPageStart(currentCache.loadedPageStart || 1);
        setLoadedPageEnd(
          currentCache.loadedPageEnd || currentCache.currentPage || 1,
        );
        isRestoredRef.current = false;
        didFetchRef.current = true;
      } else {
        isRestoredRef.current = false;
        didFetchRef.current = true;
        fetchData(
          currentCache.currentPage || 1,
          currentCache.activeFilters || {},
        );
      }
    } else {
      if ((provider !== "provider" && provider !== "mal") || type !== "Anime") {
        setDiscoverTab("latest");
        setCatalogState(persistedKey, { discoverTab: "latest" });
      } else if (savedCatalog?.discoverTab) {
        setDiscoverTab(savedCatalog.discoverTab);
      }

      const restoredPage =
        !initialSearchQuery && savedCatalog?.currentPage
          ? savedCatalog.currentPage
          : 1;
      setCurrentPage(restoredPage);
      setLinkingMalItem(null);
      const startQuery = initialSearchQuery || savedCatalog?.searchQuery || "";
      setSearchQuery(startQuery);
      setFetchedPages({});
      setLoadedPageStart(1);
      setLoadedPageEnd(1);
      isRestoredRef.current = false;
      didFetchRef.current = false;

      let initFilters = {};
      if (
        savedCatalog?.filters &&
        Object.keys(savedCatalog.filters).length > 0
      ) {
        initFilters = savedCatalog.filters;
      } else if (provider === "local") {
        const defaultTag = type === "Manga" ? "Reading" : "Watching";
        initFilters = { tag: defaultTag };
      }
      setActiveFilters(initFilters);
      fetchData(
        restoredPage,
        initFilters,
        startQuery,
        null,
        false,
        savedCatalog?.source || null,
      );
    }

    if (provider === "local") {
      fetch(`/api/local/tags/view/${type || "Anime"}`)
        .then((res) => res.json())
        .then((tData) => {
          if (Array.isArray(tData)) setLocalTags(tData);
        })
        .catch((err) => console.error("Failed to fetch local tags:", err));

      fetchHistoryData();
      window.refreshCatalogHistory = fetchHistoryData;

      const handleFocus = () => fetchHistoryData();
      const handleVisibility = () => {
        if (!document.hidden) fetchHistoryData();
      };

      window.addEventListener("focus", handleFocus);
      document.addEventListener("visibilitychange", handleVisibility);
      const timer = setInterval(() => {
        if (!document.hidden) fetchHistoryData();
      }, 4000);

      return () => {
        window.removeEventListener("focus", handleFocus);
        document.removeEventListener("visibilitychange", handleVisibility);
        clearInterval(timer);
        if (window.refreshCatalogHistory === fetchHistoryData) {
          delete window.refreshCatalogHistory;
        }
      };
    } else {
      if (provider === "mal" && type === "Movies") {
        fetch(`/api/local/tags/view/Movies`)
          .then((res) => res.json())
          .then((tData) => {
            if (Array.isArray(tData)) setLocalTags(tData);
          })
          .catch(() => setLocalTags([]));
      } else {
        setLocalTags([]);
      }
      setStats(null);
      setRecentHistory([]);
    }
  }, [type, provider, fetchHistoryData]);

  const handleDismissHistory = async (item) => {
    setRecentHistory((prev) =>
      prev.filter((x) => {
        if (x.media_id === item.media_id && x.type === item.type) return false;
        if (item.mal_id && x.mal_id === item.mal_id && x.type === item.type)
          return false;
        if (!item.mal_id && !x.mal_id && x.type === item.type) {
          const clean1 = (item.title || "")
            .toLowerCase()
            .replace(/[^a-z0-9]/g, "");
          const clean2 = (x.title || "")
            .toLowerCase()
            .replace(/[^a-z0-9]/g, "");
          if (clean1 === clean2) return false;
        }
        return true;
      }),
    );

    try {
      await fetch("/api/history/hide", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          mediaId: item.media_id,
          type: item.type,
          malId: item.mal_id,
          title: item.title,
        }),
      });
    } catch (err) {
      console.error("Failed to hide entry:", err);
    }
  };

  useEffect(() => {
    if (
      (provider === "provider" || provider === "mal") &&
      type === "Anime" &&
      discoverTab === "calendar"
    ) {
      const fetchCalendar = async () => {
        setCalendarLoading(true);
        try {
          const schedRes = await fetch("/api/schedule/weekly");

          if (schedRes.ok) {
            const sched = await schedRes.json();

            if (sched && typeof sched === "object" && !Array.isArray(sched)) {
              setScheduleData(sched.results || []);
              setScheduleUpdating(!!sched.updating);
            } else {
              setScheduleData(Array.isArray(sched) ? sched : []);
              setScheduleUpdating(false);
            }
          }
        } catch (err) {
          console.error("Failed to load schedule/seasonal calendar:", err);
        } finally {
          setCalendarLoading(false);
        }
      };

      fetchCalendar();
    }
  }, [provider, type, discoverTab]);

  useEffect(() => {
    if (discoverTab !== "calendar") return;
    const ticker = setInterval(() => {
      setTimeTicker(Date.now());
    }, 30000);
    return () => clearInterval(ticker);
  }, [discoverTab]);

  const triggerScrapeSearch = (title) => {
    setDiscoverTab("latest");
    setCatalogState(persistedKey, { discoverTab: "latest" });
    isRestoredRef.current = false;
    const cleanTitle = title.replace(/LiveChart\s+\d+/i, "").trim();
    setSearchQuery(cleanTitle);
    fetchData(1, activeFilters, cleanTitle);
  };

  useEffect(() => {
    const loadPaginationSettings = async () => {
      try {
        if (window.sharedStateAPI && window.sharedStateAPI.getSettings) {
          const resData = await window.sharedStateAPI.getSettings([
            "Pagination",
          ]);
          setInfiniteScroll(resData?.settings?.Pagination === false);
        }
      } catch (err) {
        console.error("Failed to load settings:", err);
      }
    };
    loadPaginationSettings();
  }, []);

  useEffect(() => {
    if (window.sharedStateAPI && window.sharedStateAPI.on) {
      const handleDownloadComplete = (downloadData) => {
        if (downloadData.Type !== type) return;

        setData((prevData) => {
          if (!prevData || !prevData.results) return prevData;
          const updatedResults = prevData.results.map((item) => {
            const itemBaseId = item.id.replace(/-(sub|dub|both)$/, "");
            const dlBaseId = downloadData.id.replace(/-(sub|dub|both)$/, "");

            if (itemBaseId === dlBaseId) {
              const epNum = parseFloat(downloadData.EpNum);
              if (isNaN(epNum)) return item;

              const currentDownloaded = item.Downloaded || [];
              if (!currentDownloaded.includes(epNum)) {
                return {
                  ...item,
                  Downloaded: [...currentDownloaded, epNum].sort(
                    (a, b) => a - b,
                  ),
                };
              }
            }
            return item;
          });
          return {
            ...prevData,
            results: updatedResults,
          };
        });
      };

      const unsubscribe = window.sharedStateAPI.on(
        "download-complete",
        handleDownloadComplete,
      );
      const unsubscribeMigration = window.sharedStateAPI.on(
        "anime-id-updated",
        (data) => {
          if (!data?.oldId || !data?.newId) return;
          setRecentHistory((prev) =>
            (Array.isArray(prev) ? prev : []).map((item) => {
              if (
                String(item.id) === String(data.oldId) ||
                String(item.anime_id) === String(data.oldId) ||
                String(item.media_id) === String(data.oldId)
              ) {
                return {
                  ...item,
                  id: data.newId,
                  anime_id: data.newId,
                  media_id: data.newId,
                };
              }
              return item;
            }),
          );
          setData((prevData) => {
            if (!prevData?.results || !Array.isArray(prevData.results)) {
              return prevData;
            }
            return {
              ...prevData,
              results: prevData.results.map((item) => {
                if (
                  String(item.id) === String(data.oldId) ||
                  String(item.media_id) === String(data.oldId)
                ) {
                  return {
                    ...item,
                    id: data.newId,
                    media_id: data.newId,
                  };
                }
                return item;
              }),
            };
          });
        },
      );
      return () => {
        if (unsubscribe) unsubscribe();
        if (unsubscribeMigration) unsubscribeMigration();
      };
    }
  }, [type]);

  const handleRemoveFromLibrary = async (item) => {
    const isDownloaded =
      item.provider === "local source" ||
      provider === "local source" ||
      activeFilters?.tag?.toLowerCase() === "downloads" ||
      activeFilters?.provider?.toLowerCase() === "local source" ||
      (Array.isArray(item.DownloadedEpisodes) &&
        item.DownloadedEpisodes.length > 0) ||
      (item.DownloadedEpisodes?.sub?.length || 0) +
        (item.DownloadedEpisodes?.dub?.length || 0) >
        0 ||
      (Array.isArray(item.DownloadedChapters) &&
        item.DownloadedChapters.length > 0);

    const promptTitle = isDownloaded
      ? "Delete & Remove from Library?"
      : "Remove from Library";
    const promptMessage = isDownloaded
      ? `Are you sure you want to remove "${item.title}"? This will delete all downloaded episodes/chapters and folder as well as remove the entry from your database.`
      : `Are you sure you want to remove "${item.title}" from your library?`;
    const confirmButtonText = isDownloaded ? "Delete & Remove" : "Remove";

    const confirmed = await swalConfirm(
      promptTitle,
      promptMessage,
      confirmButtonText,
    );

    if (confirmed?.isConfirmed) {
      setData((prev) => ({
        ...prev,
        results: (prev?.results || []).filter((x) => x.id !== item.id),
      }));
      setFetchedPages((prev) => {
        const next = { ...prev };
        for (const page in next) {
          if (Array.isArray(next[page])) {
            next[page] = next[page].filter((x) => x.id !== item.id);
          }
        }
        return next;
      });

      try {
        const response = await apiPost("/api/local/tags/add", {
          type: type,
          id: item.id,
          provider:
            item.provider !== "provider" && item.provider !== "local source"
              ? item.provider
              : undefined,
          MalID: item.MalID || item.malid || item.id,
          CustomTag: "",
          deleteFiles: isDownloaded,
        });

        if (!response?.error) {
          invalidateCatalogCache([
            "Anime_local",
            "Manga_local",
            "Movies_local",
          ]);
          swalSuccess(
            "Removed",
            isDownloaded
              ? `"${item.title}" and its downloaded files have been deleted.`
              : `"${item.title}" has been removed from your library.`,
          );
        } else {
          swalError(
            "Error",
            response?.message || "Failed to remove item from library.",
          );
          fetchData(currentPage, activeFilters, searchQuery, null);
        }
      } catch (err) {
        swalError(
          "Error",
          err.message || "Failed to remove item from library.",
        );
        fetchData(currentPage, activeFilters, searchQuery, null);
      }
    }
  };

  const handleMediaClick = (item) => {
    if (linkingMalItem) {
      Swal.fire({
        title: "Link Title",
        text: `Link "${item.title}" to MyAnimeList entry "${linkingMalItem.title}"?`,
        icon: "question",
        showCancelButton: true,
        confirmButtonText: "Yes, link it",
        cancelButtonText: "Cancel",
        background: "var(--bg-secondary)",
        color: "var(--text-main)",
        confirmButtonColor: "var(--accent)",
        cancelButtonColor: "var(--bg-tertiary)",
      }).then((result) => {
        if (result.isConfirmed) {
          Swal.fire({
            title: "Linking...",
            allowOutsideClick: false,
            didOpen: () => {
              Swal.showLoading();
            },
          });

          apiPost("/api/local/tags/add", {
            type: type,
            id: item.id,
            provider:
              item.provider !== "provider" && item.provider !== "local source"
                ? item.provider
                : undefined,
            MalID: linkingMalItem.MalID || linkingMalItem.id,
          }).then((linkRes) => {
            if (!linkRes.error) {
              swalSuccess(
                "Linked!",
                `Successfully linked to "${item.title}"!`,
              ).then(() => {
                setLinkingMalItem(null);
                setSearchQuery("");
                fetchData(1, activeFilters, "", null);
              });
            } else {
              swalError("Error", linkRes.message || "Failed to link title.");
            }
          });
        }
      });
      return;
    }

    let backText;
    if (searchQuery.trim().length > 0) {
      backText = "Back to Search";
    } else if (provider === "local") {
      if (activeFilters.tag) {
        backText = `Back to ${activeFilters.tag}`;
      } else {
        backText = "Back to Collection";
      }
    } else if (provider === "mal") {
      backText = "Back to Filters";
    } else {
      backText = "Back to Discover";
    }

    const { itemType, prov, needsMapping } = resolveCardTarget(item);

    if (needsMapping) {
      setProviderSearchItem({
        title: item.title || "",
        mediaType: itemType,
        backText,
      });
      return;
    }

    handleSelectMediaWithCache(
      item.id,
      prov,
      backText,
      false,
      undefined,
      undefined,
      itemType,
    );
  };

  // Which type and provider a catalog card opens with.
  const resolveCardTarget = (item) => {
    const itemType =
      typeof item.id === "string" &&
      (item.id.startsWith("tv:") || item.id.startsWith("movie:"))
        ? "Movies"
        : item.type === "Movies" ||
            item.type === "Manga" ||
            item.type === "Anime"
          ? item.type
          : type;
    const resolvedProv =
      item.provider && item.provider !== "mal"
        ? item.provider
        : catalogSource?.startsWith("unique:")
          ? catalogSource.replace(/^unique[:_]/, "")
          : null;
    const defaultProv =
      itemType === "Movies"
        ? provider !== "local"
          ? "provider"
          : "local"
        : "mal";
    return {
      itemType,
      prov: resolvedProv || defaultProv,
      needsMapping:
        item.isMapped === false && !item.isUnmapped && itemType !== "Movies",
    };
  };

  // Every title of the current source/search/filters, across all catalog pages.
  const collectAllCatalogTitles = async (isStopped, onPage) => {
    const endpoint = getApiEndpoint(catalogSource);
    const isLocalDb = /\/(mal|on:|mapped:)/.test(endpoint);
    // Local database catalogs accept big pages; website sources keep their own page size.
    const pageSize = isLocalDb ? 500 : undefined;
    // Websites rate-limit: AnimePahe answers 429 and the backend then returns an empty page.
    const parallel = isLocalDb ? 4 : 2;
    const retryWaits = [10, 20, 40, 60];
    const seen = new Set();
    const all = [];
    const fetchPage = (page) => {
      const body = buildListBody(page, activeFilters, searchQuery);
      if (pageSize) body.filters.limit = pageSize;
      return apiPost(endpoint, body);
    };
    const pageResults = (res) =>
      Array.isArray(res?.results) ? res.results : [];
    // One timer per wait: background windows throttle chains of short timers to once a minute.
    const waitBeforeRetry = async (secs, page) => {
      onPage(page, all.length, `source is busy, retrying in ${secs}s`);
      await new Promise((resolve) => setTimeout(resolve, secs * 1000));
    };

    let knownTotal = 0;
    let skippedPages = 0;
    let failedInRow = 0;
    let gaveUp = false;
    let done = false;
    let prevPageKeys = null;
    for (let start = 1; !done && !isStopped(); start += parallel) {
      onPage(start, all.length);
      const pages = Array.from({ length: parallel }, (_, i) => start + i);
      const responses = await Promise.all(pages.map(fetchPage));
      for (let i = 0; i < responses.length && !done && !isStopped(); i++) {
        const page = pages[i];
        let res = responses[i];
        let results = pageResults(res);
        // An empty page before the known last page is a failed fetch: wait and retry.
        for (
          let r = 0;
          results.length === 0 && page < knownTotal && r < retryWaits.length;
          r++
        ) {
          await waitBeforeRetry(retryWaits[r], page);
          if (isStopped()) break;
          res = await fetchPage(page);
          results = pageResults(res);
        }
        if (res?.totalPages) knownTotal = Math.max(knownTotal, res.totalPages);

        if (results.length === 0) {
          if (page < knownTotal && !isStopped()) {
            skippedPages++;
            if (++failedInRow < 5) continue;
            gaveUp = true;
          }
          done = true;
          break;
        }
        failedInRow = 0;

        const keys = results.map((item) => `${item.provider || ""}:${item.id}`);
        results.forEach((item, k) => {
          if (seen.has(keys[k])) return; // episode feeds list a show again for every new episode
          seen.add(keys[k]);
          all.push(item);
        });
        // Stop on the last page, or when a source ignores the page number and sends the same page again.
        const pageKeys = keys.join("|");
        const isLast = knownTotal ? page >= knownTotal : !res?.hasNextPage;
        if (isLast || pageKeys === prevPageKeys) done = true;
        prevPageKeys = pageKeys;
      }
    }
    return {
      titles: all.filter(
        (item) => resolveCardTarget(item).itemType !== "Manga",
      ),
      skippedPages,
      gaveUp,
    };
  };

  // Rough download size of every episode of these titles at the given quality.
  // shortcut: fixed MB per 24-min episode and 12 episodes for unknown counts; real sizes vary by source.
  const estimateDownloadSize = (titles, quality) => {
    const mbPerEpisode =
      { "1080p": 350, "720p": 180, "480p": 100, "360p": 60 }[quality] || 350;
    let episodes = 0;
    let unknown = 0;
    for (const item of titles) {
      const count = parseInt(item.episodes, 10);
      if (!(count > 0)) unknown++;
      const isMovie = /movie/i.test(String(item.type || ""));
      episodes += (count > 0 ? count : 12) * (isMovie ? 4 : 1);
    }
    const gb = (episodes * mbPerEpisode) / 1024;
    const text =
      gb >= 1024 ? `${(gb / 1024).toFixed(1)} TB` : `${Math.ceil(gb)} GB`;
    return { text, episodes, unknown, mbPerEpisode };
  };

  // Queues every episode of every title in the source; downloaded/queued episodes are skipped by the backend.
  const handleDownloadAll = async () => {
    const swalTheme = {
      background: "var(--bg-secondary)",
      color: "var(--text-main)",
      confirmButtonColor: "var(--accent)",
      cancelButtonColor: "var(--bg-tertiary)",
    };

    let scanStopped = false;
    Swal.fire({
      ...swalTheme,
      title: "Finding every title...",
      html: '<span id="download-all-scan"></span>',
      allowOutsideClick: false,
      showConfirmButton: false,
      showCancelButton: true,
      cancelButtonText: "Stop",
    }).then((r) => {
      if (r.dismiss === Swal.DismissReason.cancel) scanStopped = true;
    });
    const scan = await collectAllCatalogTitles(
      () => scanStopped,
      (page, found, note) => {
        const el = document.getElementById("download-all-scan");
        if (el)
          el.textContent = `Page ${page}, ${found} titles so far${note ? ` (${note})` : ""}`;
      },
    );
    const shows = scan.titles;
    if (scanStopped) return;
    Swal.close();
    if (shows.length === 0) {
      swalError("Download All", "No titles found in this source.");
      return;
    }

    const isAnime = type === "Anime";
    let quality = "1080p";
    try {
      const sRes = await window.sharedStateAPI?.getSettings?.(["quality"]);
      if (sRes?.settings?.quality) quality = sRes.settings.quality;
    } catch (_) {}
    const size = estimateDownloadSize(shows, quality);
    const answer = await Swal.fire({
      ...swalTheme,
      title: `Download all ${shows.length} titles?`,
      html:
        "This queues <b>every episode</b> of every title in this source" +
        (searchQuery.trim() || activeFilterCount > 0
          ? " (matching your search and filters)"
          : "") +
        ". " +
        `Estimated size: <b>about ${size.text}</b> ` +
        `(${size.episodes.toLocaleString()} episodes at ${quality}, roughly ${size.mbPerEpisode} MB each` +
        (size.unknown > 0
          ? `; ${size.unknown} titles without an episode count were counted as 12`
          : "") +
        "). Check your free disk space first." +
        "<br><br>Episodes you already downloaded or queued are skipped." +
        (scan.gaveUp
          ? "<br><br><b>The source stopped answering partway</b>, so this is not the whole list. Try again later for the rest."
          : scan.skippedPages > 0
            ? `<br><br>${scan.skippedPages} page(s) could not be loaded and were skipped.`
            : ""),
      icon: "warning",
      ...(isAnime
        ? {
            input: "select",
            inputOptions: { sub: "SUB", dub: "DUB" },
            inputValue: "sub",
          }
        : {}),
      showCancelButton: true,
      confirmButtonText: "Download everything",
      cancelButtonText: "Cancel",
      confirmButtonColor: "var(--danger)",
    });
    if (!answer.isConfirmed) return;
    const subDub = isAnime ? answer.value : "sub";

    let stopped = false;
    Swal.fire({
      ...swalTheme,
      title: "Queuing downloads...",
      html: '<span id="download-all-progress"></span>',
      allowOutsideClick: false,
      showConfirmButton: false,
      showCancelButton: true,
      cancelButtonText: "Stop",
    }).then((r) => {
      if (r.dismiss === Swal.DismissReason.cancel) stopped = true;
    });

    let queued = 0;
    const failed = [];
    for (let i = 0; i < shows.length && !stopped; i++) {
      const item = shows[i];
      const label = item.title || String(item.id);
      const progress = document.getElementById("download-all-progress");
      if (progress)
        progress.textContent = `${i + 1} / ${shows.length}: ${label}`;

      const { itemType, prov, needsMapping } = resolveCardTarget(item);
      if (needsMapping) {
        failed.push(label);
        continue;
      }
      let info = await apiPost(`/api/info/${itemType}/${prov}`, {
        id: item.id,
      });
      // A stale provider id fails directly but still resolves through its MAL id.
      if (!info?.id && item.malid && prov !== "mal") {
        info = await apiPost(`/api/info/${itemType}/mal`, {
          id: String(item.malid),
        });
      }
      if (!info?.id || !info.provider || info.provider === "local source") {
        failed.push(label);
        continue;
      }
      const res = await apiPost(`/api/download/${itemType}/Multi`, {
        id: info.id,
        Episodes: "all",
        Title: info.title || item.title,
        provider: info.provider,
        malid: info.malid || info.MalID || null,
        SubDub: subDub,
      });
      queued += res?.successCount || 0;
      const nothingQueued = res?.error && !res?.successCount;
      if (nothingQueued && !/already/i.test(res?.message || ""))
        failed.push(label);
    }

    const summary = `${queued} episode${queued === 1 ? "" : "s"} added to the queue${stopped ? " (stopped early)" : ""}.`;
    if (failed.length > 0) {
      swalError(
        "Download All finished with problems",
        `${summary} Could not queue: ${failed.join(", ")}. Open these titles to pick a source.`,
      );
    } else {
      swalSuccess("Download All", summary);
    }
  };

  const handleSelectMediaWithCache = (
    id,
    prov,
    backText,
    autoPlay,
    targetNum,
    targetSeason,
    mediaItemType,
  ) => {
    const effectiveType =
      mediaItemType === "Movies" ||
      mediaItemType === "Manga" ||
      mediaItemType === "Anime"
        ? mediaItemType
        : type;
    const activeCacheKey = `${type}_${provider}`;
    const currentScroll = wrapperRef.current ? wrapperRef.current.scrollTop : 0;
    setCatalogCache(activeCacheKey, {
      data,
      searchQuery,
      currentPage,
      activeFilters,
      availableFilters,
      errorMsg,
      discoverTab,
      infiniteScroll,
      fetchedPages,
      loadedPageStart: loadedPageStart || 1,
      loadedPageEnd: loadedPageEnd || currentPage,
      scrollPosition: currentScroll,
      lastActivePage: currentPage,
    });
    setCatalogState(persistedKey, {
      source: catalogSource,
      filters: activeFilters,
      searchQuery,
      currentPage,
      scrollTop: currentScroll,
      discoverTab,
      isFilterPanelOpen,
    });
    onSelectMedia(
      id,
      prov,
      backText,
      autoPlay,
      targetNum,
      targetSeason,
      effectiveType,
    );
  };

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    setCurrentPage(1);
    fetchData(1);
  };

  const handleFilterChange = (filterName, val) => {
    const nextFilters = { ...activeFilters };
    if (val === "") {
      delete nextFilters[filterName];
    } else {
      nextFilters[filterName] = val;
    }
    setActiveFilters(nextFilters);
    setCatalogState(persistedKey, { filters: nextFilters, currentPage: 1 });
    setCurrentPage(1);
    persistDiscoverFilters(nextFilters);
    fetchData(1, nextFilters);
  };

  const handlePageChange = (page) => {
    if (page < 1) return;
    if (data?.totalPages && page > data.totalPages) return;
    setCurrentPage(page);
    if (wrapperRef.current) {
      wrapperRef.current.scrollTop = 0;
    }
    fetchData(page);
  };

  const handleLoadPrevPage = async (prevPage) => {
    if (fetchedPages[prevPage]) {
      if (wrapperRef.current) {
        lastScrollHeightRef.current = wrapperRef.current.scrollHeight;
        pendingScrollAdjustRef.current = {
          type: "prepend",
          pageSize: fetchedPages[prevPage].length,
        };
      }

      setFetchedPages((prev) => {
        let newStart = prevPage;
        let newEnd = loadedPageEnd;
        if (newEnd - newStart + 1 > 3) {
          newEnd -= 1;
        }

        const newResults = [];
        for (let p = newStart; p <= newEnd; p++) {
          const pageData = prev[p];
          if (pageData) {
            newResults.push(...pageData);
          }
        }

        setLoadedPageStart(newStart);
        setLoadedPageEnd(newEnd);
        setData((prevData) => ({
          ...prevData,
          currentPage: prevPage,
          results: newResults,
        }));

        return prev;
      });
      isFetchingPrevRef.current = false;
      return;
    }

    if (wrapperRef.current) {
      lastScrollHeightRef.current = wrapperRef.current.scrollHeight;
      pendingScrollAdjustRef.current = "prepend";
    }
    setInfiniteLoading(true);
    try {
      let endpoint = getApiEndpoint();
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filters: {
            ...activeFilters,
            page: prevPage,
          },
        }),
      });
      if (response.ok) {
        const resData = await response.json();
        const sortedResults = applyCustomOrder(
          resData?.results || [],
          activeFilters,
        );

        if (wrapperRef.current) {
          pendingScrollAdjustRef.current = {
            type: "prepend",
            pageSize: sortedResults.length,
          };
        }

        setFetchedPages((prev) => {
          const nextPages = { ...prev, [prevPage]: sortedResults };
          let newStart = prevPage;
          let newEnd = loadedPageEnd;

          const newResults = [];
          for (let p = newStart; p <= newEnd; p++) {
            const pageData = p === prevPage ? sortedResults : prev[p];
            if (pageData) {
              newResults.push(...pageData);
            }
          }

          setLoadedPageStart(newStart);
          setLoadedPageEnd(newEnd);
          setData((prevData) => ({
            ...prevData,
            currentPage: prevPage,
            results: newResults,
          }));

          return nextPages;
        });
      }
    } catch (err) {
      console.error("Failed to fetch prev page:", err);
    } finally {
      setInfiniteLoading(false);
      isFetchingPrevRef.current = false;
    }
  };

  useEffect(() => {
    if (infiniteObserverRef.current) {
      infiniteObserverRef.current.disconnect();
      infiniteObserverRef.current = null;
    }
    if (!infiniteScroll || !sentinelRef.current) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (
          entry.isIntersecting &&
          !loading &&
          !infiniteLoading &&
          !isFetchingMoreRef.current &&
          (data?.hasNextPage || loadedPageEnd < (data?.totalPages || 0))
        ) {
          const nextPage = loadedPageEnd + 1;
          isFetchingMoreRef.current = true;
          fetchData(nextPage, activeFilters, searchQuery, undefined, true);
        }
      },
      { root: wrapperRef.current, threshold: 0.1 },
    );

    observer.observe(sentinelRef.current);
    infiniteObserverRef.current = observer;

    return () => observer.disconnect();
  }, [
    infiniteScroll,
    loading,
    infiniteLoading,
    data?.hasNextPage,
    data?.totalPages,
    loadedPageEnd,
    activeFilters,
    searchQuery,
    discoverTab,
  ]);

  useEffect(() => {
    if (topObserverRef.current) {
      topObserverRef.current.disconnect();
      topObserverRef.current = null;
    }
    if (!infiniteScroll || !topSentinelRef.current || loadedPageStart <= 1)
      return;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (
          entry.isIntersecting &&
          !loading &&
          !infiniteLoading &&
          !isFetchingPrevRef.current
        ) {
          const prevPage = loadedPageStart - 1;
          isFetchingPrevRef.current = true;
          handleLoadPrevPage(prevPage);
        }
      },
      { root: wrapperRef.current, threshold: 0.1 },
    );

    observer.observe(topSentinelRef.current);
    topObserverRef.current = observer;

    return () => observer.disconnect();
  }, [
    infiniteScroll,
    loading,
    infiniteLoading,
    loadedPageStart,
    loadedPageEnd,
    fetchedPages,
    activeFilters,
    searchQuery,
    discoverTab,
  ]);

  return (
    <div ref={wrapperRef} onScroll={handleScroll} className="catalog-wrapper">
      <CatalogHeader
        viewName={viewName}
        provider={provider}
        type={type}
        discoverTab={discoverTab}
        onSubTabChange={(tab) => {
          setDiscoverTab(tab);
          setCatalogState(persistedKey, { discoverTab: tab });
          isRestoredRef.current = false;
        }}
        linkingMalItem={linkingMalItem}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        onSearchSubmit={handleSearchSubmit}
        onTypeChange={onTypeChange}
        isFilterOpen={isFilterPanelOpen}
        onToggleFilter={() =>
          setIsFilterPanelOpen((prev) => {
            const next = !prev;
            setCatalogState(persistedKey, { isFilterPanelOpen: next });
            return next;
          })
        }
        activeFilterCount={activeFilterCount}
        showFilterToggle={provider === "mal" || provider === "provider"}
        catalogSource={catalogSource}
        onCatalogSourceChange={handleCatalogSourceChange}
        availableProviders={providerMetadataList}
      />

      <LibraryStats
        type={type}
        stats={stats}
        provider={provider}
        linkingMalItem={linkingMalItem}
      />

      <RecentHistory
        type={type}
        provider={provider}
        linkingMalItem={linkingMalItem}
        recentHistory={recentHistory}
        onSelectMedia={handleSelectMediaWithCache}
        onDismissHistory={handleDismissHistory}
      />

      {/* Universal Filter panel */}
      {provider === "mal" && type !== "Movies" && isFilterPanelOpen && (
        <div className="filter-panel">
          <div className="filter-panel-header">
            <div className="filter-panel-left">
              <div className="filter-panel-title">
                <SlidersHorizontal size={15} />
                <span>Filters</span>
                {activeFilterCount > 0 && (
                  <span className="filter-count-label">
                    ({activeFilterCount} active)
                  </span>
                )}
              </div>
              <div className="filter-source-wrapper">
                <span className="filter-source-label">Source</span>
                <div className="catalog-source-dropdown-wrapper">
                  <select
                    value={catalogSource || "mal"}
                    onChange={(e) => handleCatalogSourceChange(e.target.value)}
                    className="catalog-source-select"
                    aria-label="Select Catalog Source"
                  >
                    <option value="mal">On MAL (Default)</option>
                    {filteredProviders.map((p) => (
                      <option
                        key={p.table_name}
                        value={`unique:${p.table_name}`}
                      >
                        Unique to {p.display_name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={14} className="catalog-source-chevron" />
                </div>
              </div>
            </div>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="filter-reset-btn"
                title="Clear all filters"
              >
                <RotateCcw size={13} />
                <span>Reset All</span>
              </button>
            )}
          </div>

          <div className="filter-grid">
            {/* 1. User Tags */}
            {localTags.length > 0 && (
              <div className="filter-group">
                <label className="filter-label">Tag</label>
                <select
                  value={activeFilters.tag || ""}
                  onChange={(e) => handleFilterChange("tag", e.target.value)}
                  className={`filter-select ${activeFilters.tag ? "is-active" : ""}`}
                >
                  <option value="">All Tags</option>
                  {localTags.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* 2. Genre */}
            <div className="filter-group">
              <label className="filter-label">Genre</label>
              <select
                value={activeFilters.genre || ""}
                onChange={(e) => handleFilterChange("genre", e.target.value)}
                className={`filter-select ${activeFilters.genre ? "is-active" : ""}`}
              >
                <option value="">All Genres</option>
                {UNIVERSAL_GENRES.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>

            {/* 3. Season */}
            <div className="filter-group">
              <label className="filter-label">Season</label>
              <select
                value={activeFilters.season || ""}
                onChange={(e) => handleFilterChange("season", e.target.value)}
                className={`filter-select ${activeFilters.season ? "is-active" : ""}`}
              >
                <option value="">All Seasons</option>
                {SEASONS_LIST.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            {/* 4. Year */}
            <div className="filter-group">
              <label className="filter-label">Year</label>
              <select
                value={activeFilters.year || ""}
                onChange={(e) => handleFilterChange("year", e.target.value)}
                className={`filter-select ${activeFilters.year ? "is-active" : ""}`}
              >
                <option value="">All Years</option>
                {YEARS_LIST.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            {/* MAL Watch / Reading Status */}
            <div className="filter-group">
              <label className="filter-label">
                {type === "Manga" ? "MAL Reading Status" : "MAL Watch Status"}
              </label>
              <select
                value={activeFilters.malStatus || ""}
                onChange={(e) =>
                  handleFilterChange("malStatus", e.target.value)
                }
                className={`filter-select ${activeFilters.malStatus ? "is-active" : ""}`}
              >
                {getMalStatusOptions(type).map((opt) => (
                  <option key={opt.label} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* 8. Format / Type */}
            <div className="filter-group">
              <label className="filter-label">Format</label>
              <select
                value={activeFilters.format || ""}
                onChange={(e) => handleFilterChange("format", e.target.value)}
                className={`filter-select ${activeFilters.format ? "is-active" : ""}`}
              >
                {FORMAT_OPTIONS.map((opt) => (
                  <option key={opt.label} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* 9. Airing / Status */}
            <div className="filter-group">
              <label className="filter-label">Status</label>
              <select
                value={activeFilters.status || ""}
                onChange={(e) => handleFilterChange("status", e.target.value)}
                className={`filter-select ${activeFilters.status ? "is-active" : ""}`}
              >
                {STATUS_OPTIONS.map((opt) => (
                  <option key={opt.label} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* 10. Provider-native Sort (e.g. Anikoto / MangaFire sort) */}
            {availableFilters?.sort && (
              <div className="filter-group">
                <label className="filter-label">Sort</label>
                <select
                  value={activeFilters.sort || ""}
                  onChange={(e) => handleFilterChange("sort", e.target.value)}
                  className={`filter-select ${activeFilters.sort ? "is-active" : ""}`}
                >
                  {Object.entries(availableFilters.sort.options).map(
                    ([optLabel, optVal]) => (
                      <option key={optLabel} value={optVal}>
                        {optLabel}
                      </option>
                    ),
                  )}
                </select>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Discover Provider-native Filter panel */}
      {provider === "provider" && type !== "Movies" && isFilterPanelOpen && (
        <div className="filter-panel">
          <div className="filter-panel-header">
            <div className="filter-panel-left">
              <div className="filter-panel-title">
                <SlidersHorizontal size={15} />
                <span>Filters</span>
                {activeFilterCount > 0 && (
                  <span className="filter-count-label">
                    ({activeFilterCount} active)
                  </span>
                )}
              </div>
            </div>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="filter-reset-btn"
                title="Clear all filters"
              >
                <RotateCcw size={13} />
                <span>Reset All</span>
              </button>
            )}
          </div>
          <div className="filter-grid">
            <div className="filter-group">
              <label className="filter-label">Downloads</label>
              <select
                value={activeFilters.downloadStatus || ""}
                onChange={(e) =>
                  handleFilterChange("downloadStatus", e.target.value)
                }
                className={`filter-select ${activeFilters.downloadStatus ? "is-active" : ""}`}
              >
                <option value="">All</option>
                <option value="downloaded">Downloaded Only</option>
                <option value="not_downloaded">Not Downloaded</option>
              </select>
            </div>
            {availableFilters &&
              Object.entries(availableFilters).map(([key, filter]) => (
                <div key={key} className="filter-group">
                  <label className="filter-label">{filter.label}</label>
                  <select
                    value={activeFilters[key] || ""}
                    onChange={(e) => handleFilterChange(key, e.target.value)}
                    className={`filter-select ${activeFilters[key] ? "is-active" : ""}`}
                  >
                    {Object.entries(filter.options).map(
                      ([optLabel, optVal]) => (
                        <option key={optLabel} value={optVal}>
                          {optLabel}
                        </option>
                      ),
                    )}
                  </select>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* Movies & Series Filter panel */}
      {type === "Movies" &&
        (provider === "mal" || provider === "provider") &&
        isFilterPanelOpen && (
          <div className="filter-panel">
            <div className="filter-panel-header">
              <div className="filter-panel-left">
                <div className="filter-panel-title">
                  <SlidersHorizontal size={15} />
                  <span>Filters</span>
                  {activeFilterCount > 0 && (
                    <span className="filter-count-label">
                      ({activeFilterCount} active)
                    </span>
                  )}
                </div>
                {provider === "mal" && (
                  <div className="filter-source-wrapper">
                    <span className="filter-source-label">Source</span>
                    <div className="catalog-source-dropdown-wrapper">
                      <select
                        value={catalogSource || "mal"}
                        onChange={(e) =>
                          handleCatalogSourceChange(e.target.value)
                        }
                        className="catalog-source-select"
                        aria-label="Select Movies Catalog Source"
                      >
                        <option value="mal">Active Extension (Default)</option>
                        <option value="local">My Library</option>
                        {filteredProviders.map((p) => (
                          <option
                            key={p.table_name}
                            value={`ext:${p.table_name}`}
                          >
                            {p.display_name}
                          </option>
                        ))}
                      </select>
                      <ChevronDown
                        size={14}
                        className="catalog-source-chevron"
                      />
                    </div>
                  </div>
                )}
              </div>
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="filter-reset-btn"
                  title="Clear all filters"
                >
                  <RotateCcw size={13} />
                  <span>Reset All</span>
                </button>
              )}
            </div>

            <div className="filter-grid">
              <div className="filter-group">
                <label className="filter-label">Type</label>
                <select
                  value={activeFilters.format || ""}
                  onChange={(e) => handleFilterChange("format", e.target.value)}
                  className={`filter-select ${activeFilters.format ? "is-active" : ""}`}
                >
                  {MOVIE_FORMAT_OPTIONS.map((opt) => (
                    <option key={opt.label} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="filter-group">
                <label className="filter-label">Genre</label>
                <select
                  value={activeFilters.genre || ""}
                  onChange={(e) => handleFilterChange("genre", e.target.value)}
                  className={`filter-select ${activeFilters.genre ? "is-active" : ""}`}
                >
                  <option value="">All Genres</option>
                  {MOVIE_GENRES.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </div>

              <div className="filter-group">
                <label className="filter-label">Release Year</label>
                <select
                  value={activeFilters.year || ""}
                  onChange={(e) => handleFilterChange("year", e.target.value)}
                  className={`filter-select ${activeFilters.year ? "is-active" : ""}`}
                >
                  <option value="">All Years</option>
                  {MOVIE_YEARS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="filter-group">
                <label className="filter-label">Status</label>
                <select
                  value={activeFilters.status || ""}
                  onChange={(e) => handleFilterChange("status", e.target.value)}
                  className={`filter-select ${activeFilters.status ? "is-active" : ""}`}
                >
                  {MOVIE_STATUS_OPTIONS.map((opt) => (
                    <option key={opt.label} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="filter-group">
                <label className="filter-label">Downloads</label>
                <select
                  value={activeFilters.downloadStatus || ""}
                  onChange={(e) =>
                    handleFilterChange("downloadStatus", e.target.value)
                  }
                  className={`filter-select ${activeFilters.downloadStatus ? "is-active" : ""}`}
                >
                  <option value="">All</option>
                  <option value="downloaded">Downloaded Only</option>
                  <option value="not_downloaded">Not Downloaded</option>
                </select>
              </div>

              <div className="filter-group">
                <label className="filter-label">Sort</label>
                <select
                  value={activeFilters.sort || ""}
                  onChange={(e) => handleFilterChange("sort", e.target.value)}
                  className={`filter-select ${activeFilters.sort ? "is-active" : ""}`}
                >
                  {MOVIE_SORT_OPTIONS.map((opt) => (
                    <option key={opt.label} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {localTags.length > 0 && (
                <div className="filter-group">
                  <label className="filter-label">Tag</label>
                  <select
                    value={activeFilters.tag || ""}
                    onChange={(e) => handleFilterChange("tag", e.target.value)}
                    className={`filter-select ${activeFilters.tag ? "is-active" : ""}`}
                  >
                    <option value="">All Tags</option>
                    {localTags.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {availableFilters &&
                Object.entries(availableFilters)
                  .filter(([key]) => !MOVIE_BUILTIN_FILTER_KEYS.has(key))
                  .map(([key, filter]) => (
                    <div key={key} className="filter-group">
                      <label className="filter-label">{filter.label}</label>
                      <select
                        value={activeFilters[key] || ""}
                        onChange={(e) =>
                          handleFilterChange(key, e.target.value)
                        }
                        className={`filter-select ${activeFilters[key] ? "is-active" : ""}`}
                      >
                        {Object.entries(filter.options || {}).map(
                          ([optLabel, optVal]) => (
                            <option key={optLabel} value={optVal}>
                              {optLabel}
                            </option>
                          ),
                        )}
                      </select>
                    </div>
                  ))}
            </div>
            {/* 1. User Tags */}
            {localTags.length > 0 && (
              <div className="filter-group">
                <label className="filter-label">Tag</label>
                <Dropdown
                  value={activeFilters.tag || ""}
                  onChange={(val) => handleFilterChange("tag", val)}
                  options={[
                    { value: "", label: "All Tags" },
                    ...localTags.map((t) => ({ value: t, label: t })),
                  ]}
                />
              </div>
            )}

      {/* Local Tag Filter panel */}
      {provider === "local" && !linkingMalItem && (
        <div className="tag-chips-wrapper">
          {canScrollLeft && (
            <button
              type="button"
              onClick={() => scrollTags("left")}
              className="tag-scroll-btn scroll-left-btn"
              title="Scroll left"
            >
              <ChevronLeft size={16} />
            </button>
          )}

          <div className="tag-chips-container" ref={tagChipsRef}>
            {localTags.map((tag) => (
              <button
                key={tag}
                onClick={() =>
                  !isDraggingRef.current && handleFilterChange("tag", tag)
                }
                className={`tag-chip ${activeFilters.tag === tag ? "active" : ""}`}
              >
                {tag}
              </button>
            ))}
          </div>

          {canScrollRight && (
            <button
              type="button"
              onClick={() => scrollTags("right")}
              className="tag-scroll-btn scroll-right-btn"
              title="Scroll right"
            >
              <ChevronRight size={16} />
            </button>
          )}
        </div>
      )}

      {/* Linking Banner */}
      {linkingMalItem && (
        <div className="linking-banner">
          <span className="linking-banner-text">
            Linking MyAnimeList title: <strong>{linkingMalItem.title}</strong>.
            Select the matching card below to link it.
          </span>
          <button onClick={handleCancelLinking} className="btn-cancel-link">
            Cancel Link
          </button>
        </div>
      )}

      {errorMsg && <div className="error-banner">{errorMsg}</div>}

      {discoverTab === "calendar" ? (
        <AiringCalendar
          calendarLoading={calendarLoading}
          scheduleUpdating={scheduleUpdating}
          scheduleData={scheduleData}
          calendarDayFilter={calendarDayFilter}
          setCalendarDayFilter={setCalendarDayFilter}
          timeTicker={timeTicker}
          onSelectMedia={handleSelectMediaWithCache}
          triggerScrapeSearch={triggerScrapeSearch}
        />
      ) : (
        <>
          {provider === "mal" && type !== "Movies" && (
            <div className="unique-provider-banner">
              <div className="banner-left">
                <Clock size={14} className="banner-icon" />
                <span>
                  Last updated on{" "}
                  <strong>
                    {data?.lastFetched
                      ? new Date(data.lastFetched).toLocaleDateString(
                          undefined,
                          {
                            year: "numeric",
                            month: "short",
                            day: "numeric",
                          },
                        )
                      : "Recently"}
                  </strong>
                </span>
              </div>
              {totalCount != null && (
                <div className="banner-right">
                  <span>{totalCount.toLocaleString()} results found</span>
                </div>
              )}
            </div>
          )}
          {activeFilters.malStatus &&
          !(data?.malLoggedIn ?? malLoggedIn ?? false) ? (
            <div
              className="empty-center-panel"
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                padding: "80px 20px",
                textAlign: "center",
              }}
            >
              <LogIn
                size={44}
                style={{ color: "var(--accent)", marginBottom: "14px" }}
              />
              <h3
                style={{
                  fontSize: "18px",
                  fontWeight: "600",
                  marginBottom: "8px",
                  color: "#fff",
                }}
              >
                Not connected to MyAnimeList
              </h3>
              <p
                style={{
                  maxWidth: "440px",
                  marginBottom: "18px",
                  color: "rgba(255, 255, 255, 0.7)",
                  fontSize: "14px",
                  lineHeight: "1.5",
                }}
              >
                Log in to your MyAnimeList account in Settings to view and
                filter your personal {type === "Manga" ? "reading" : "watch"}{" "}
                list.
              </p>
              <button
                type="button"
                onClick={() =>
                  onNavigate
                    ? onNavigate("settings")
                    : (window.location.hash = "#settings")
                }
                className="primary-btn"
                style={{
                  padding: "10px 24px",
                  borderRadius: "8px",
                  fontWeight: "500",
                  cursor: "pointer",
                }}
              >
                Go to Settings
              </button>
            </div>
          ) : (
            <CatalogGrid
              loading={loading}
              data={displayData}
              type={type}
              provider={provider}
              activeFilters={activeFilters}
              searchQuery={searchQuery}
              canReorder={canReorder}
              infiniteScroll={infiniteScroll}
              infiniteLoading={infiniteLoading}
              currentPage={currentPage}
              loadedPageStart={loadedPageStart}
              topSentinelRef={topSentinelRef}
              sentinelRef={sentinelRef}
              draggedIndex={draggedIndex}
              dragOverIndex={dragOverIndex}
              handleDragStart={handleDragStart}
              handleDragOver={handleDragOver}
              handleDragLeave={handleDragLeave}
              handleDrop={handleDrop}
              handleDragEnd={handleDragEnd}
              handleTouchStart={handleTouchStart}
              handleTouchMove={handleTouchMove}
              handleTouchEnd={handleTouchEnd}
              handleMediaClick={handleMediaClick}
              handlePageChange={handlePageChange}
              handleRemoveFromLibrary={handleRemoveFromLibrary}
              getItemTagInfo={getItemTagInfo}
              onOpenTagModal={handleOpenTagModal}
              onToggleHidden={provider === "mal" ? handleToggleHidden : null}
              isHiddenView={activeFilters.hiddenFilter === "hidden_only"}
            />
          )}
        </>
      )}

      {tagModalMedia && (
        <TagPickerModal
          item={tagModalMedia}
          type={type}
          availableTags={localTags}
          currentTags={getItemTagInfo(tagModalMedia)?.tags || []}
          onSelectTag={handleSelectTagInModal}
          onRemoveTag={handleRemoveTagInModal}
          onClose={() => setTagModalMedia(null)}
        />
      )}

      <ProviderSearchModal
        open={!!providerSearchItem}
        initialTitle={providerSearchItem?.title || ""}
        mediaType={providerSearchItem?.mediaType || type}
        onClose={() => setProviderSearchItem(null)}
        onSelectResult={(res) => {
          const backText = providerSearchItem?.backText || "Back to Filters";
          const mediaType = providerSearchItem?.mediaType || type;
          handleSelectMediaWithCache(
            res.id,
            res.provider,
            backText,
            false,
            undefined,
            undefined,
            mediaType,
          );
        }}
      />
    </div>
  );
}
