/* eslint-disable react-hooks/set-state-in-effect, react-hooks/exhaustive-deps */
import { useState, useEffect, useRef } from "react";
import Swal from "sweetalert2";
import {
  Loader2,
  LogOut,
  CheckCircle,
  Trash2,
  Link as LinkIcon,
  RefreshCw,
  Tag,
  GripVertical,
  Plus,
  Eye,
  EyeOff,
  Check,
  FolderOpen,
  RotateCcw,
  Search,
  X,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { swalSuccess, swalError, swalConfirm } from "../../utils/swal";
import AppIconRows from "./AppIconRows";
import { isIOSApp, isMobileApp } from "../../utils/nativeBridge";
import {
  apiPost,
  applyThemeVars,
  isReservedTag,
  MAL_STATUSES,
  getMalStatusLabel,
  formatProviderLabel,
} from "../../utils/common";
import SettingsRow from "./SettingsRow";
import CloudSyncCard from "./CloudSyncCard";
import TrackerSyncCards from "./TrackerSyncCards";
import Dropdown from "../common/Dropdown";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { SnappedSlider } from "@/components/custom/SnappedSlider";
import "../css/SettingsView.css";

const DiscordIcon = ({ size = 16, className = "" }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="currentColor"
    className={className}
    style={{ display: "inline-block", verticalAlign: "middle" }}
  >
    <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.893.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
  </svg>
);

const ALL_SUBTITLE_LANGUAGES = [
  "English",
  "Japanese",
  "Spanish",
  "French",
  "German",
  "Italian",
  "Russian",
  "Portuguese",
  "Indonesian",
  "Thai",
  "Vietnamese",
  "Chinese",
  "Arabic",
  "Hindi",
];

const SETTINGS_GROUPS = [
  {
    id: "preferences",
    label: "Preferences",
    items: [
      { id: "general", label: "General" },
      { id: "appearance", label: "Appearance" },
      { id: "behaviour", label: "Behaviour" },
      { id: "player", label: "Player" },
    ],
  },
  {
    id: "content",
    label: "Content",
    items: [
      { id: "anime", label: "Anime" },
      { id: "manga", label: "Manga" },
      { id: "movies", label: "TV" },
    ],
  },
  {
    id: "library",
    label: "Library",
    items: [
      { id: "tags", label: "Tagging" },
      { id: "history", label: "Stats" },
    ],
  },
  {
    id: "news",
    label: "News",
    items: [
      { id: "changelog", label: "Updates" },
      { id: "about", label: "About" },
    ],
  },
];

const SETTINGS_TABS = SETTINGS_GROUPS.flatMap((g) => g.items.map((i) => i.id));

const PREVIEW_SAMPLE_CARDS = [
  {
    id: 1,
    title:
      "Backstabbed in a Backwater Dungeon: My Trusted Companions Tried to Kill Me, but Thanks to the Gift of an Unlimited Gacha I Got LVL 9999 Friends and Am Out for Revenge on My Former Party Members and the World",
  },
  { id: 2, title: "One Piece" },
  { id: 3, title: "Frieren: Beyond Journey's End" },
  { id: 4, title: "fullmetal alchemist: brotherhood" },
  { id: 5, title: "Demon Slayer: Kimetsu no Yaiba Hashira Training Arc" },
  { id: 6, title: "KochiKame: Tokyo Beat Cops" },
];

const PRESET_THEMES = [
  {
    id: "default",
    name: "Midnight Obsidian",
    primary: "#8b5cf6",
    secondary: "#3b82f6",
    sidebarActive: "#ec4899",
    text: "#f3f4f6",
    bg: "#0f0d19",
  },
  {
    id: "cyberpunk",
    name: "Cyberpunk Neon",
    primary: "#06b6d4",
    secondary: "#f43f5e",
    sidebarActive: "#eab308",
    text: "#e2f8ff",
    bg: "#070b19",
  },
  {
    id: "emerald",
    name: "Emerald Forest",
    primary: "#10b981",
    secondary: "#34d399",
    sidebarActive: "#fbbf24",
    text: "#e6f9f3",
    bg: "#051a14",
  },
  {
    id: "sunset",
    name: "Sunset Romance",
    primary: "#ff6b6b",
    secondary: "#ffa502",
    sidebarActive: "#ff4757",
    text: "#ffeef2",
    bg: "#1e0a1c",
  },
  {
    id: "crimson",
    name: "Crimson Blood",
    primary: "#e11d48",
    secondary: "#9333ea",
    sidebarActive: "#f43f5e",
    text: "#ffe8eb",
    bg: "#180509",
  },
  {
    id: "cosmic",
    name: "Cosmic",
    primary: "#22d3ee",
    secondary: "#8b5cf6",
    sidebarActive: "#f472b6",
    text: "#eef6ff",
    bg: "#02040c",
  },
  {
    id: "daylight",
    name: "Clean Daylight",
    primary: "#6750a4",
    secondary: "#2563eb",
    sidebarActive: "#7c3aed",
    text: "#111827",
    bg: "#f5f4f8",
  },
];

const DEFAULT_SUBTITLE_PROVIDERS = "SourceSubtitles";

// Dub languages (ISO 639-1 codes, as extensions tag their sources); the backend defaults the fallback to Hindi, English
const DUB_LANGUAGE_OPTIONS = [
  { value: "", label: "None" },
  { value: "hi", label: "Hindi" },
  { value: "ta", label: "Tamil" },
  { value: "te", label: "Telugu" },
  { value: "en", label: "English" },
];
const DEFAULT_DUB_FALLBACK = ["hi", "en"];

const joinProviders = (saved) =>
  Array.isArray(saved) ? saved.join(",") : DEFAULT_SUBTITLE_PROVIDERS;

export default function SettingsView({
  initialTab = "general",
  scrollToSection = null,
  onSelectMedia,
  onSettingsSaved,
}) {
  const [hiddenNavItems, setHiddenNavItems] = useState([
    "logs",
    "subgenerator",
  ]);
  const [mobileSubmenuOpen, setMobileSubmenuOpen] = useState(
    () => !scrollToSection && initialTab === "general",
  );
  const [glassTranslucency, setGlassTranslucency] = useState(100);
  const [settings, setSettings] = useState(null);
  const [url, setUrl] = useState("");
  const [malLoggedIn, setMalLoggedIn] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Form states
  const [animeProvider, setAnimeProvider] = useState("");
  const [quality, setQuality] = useState("1080p");
  const [minDownloadSpeed, setMinDownloadSpeed] = useState("300 KB/s");
  const [mangaProvider, setMangaProvider] = useState("");
  const [moviesProvider, setMoviesProvider] = useState("");
  const [autoLoadNextChapter, setAutoLoadNextChapter] = useState(true);
  const [pagination, setPagination] = useState(false);
  const [malStatus, setMalStatus] = useState("watching");
  const [mergeSubtitles, setMergeSubtitles] = useState(false);
  const [subtitleFormat, setSubtitleFormat] = useState("vtt");
  const [subtitleProviders, setSubtitleProviders] = useState(
    DEFAULT_SUBTITLE_PROVIDERS,
  );
  const [mediaServerNaming, setMediaServerNaming] = useState(false);
  const [preferredSubtitleLanguages, setPreferredSubtitleLanguages] = useState([
    "English",
  ]);
  const [dubLanguage, setDubLanguage] = useState("");
  const [dubFallback, setDubFallback] = useState(DEFAULT_DUB_FALLBACK);
  const [imageCacheSizeLimit, setImageCacheSizeLimit] = useState(5);
  const [developerMode, setDeveloperMode] = useState(false);
  const [enableSubGenerator, setEnableSubGenerator] = useState(false);
  const [enableCast, setEnableCast] = useState(false);
  const [enableDownloadAll, setEnableDownloadAll] = useState(false);
  const [enableDiscordRPC, setEnableDiscordRPC] = useState(false);
  const [backgroundMode, setBackgroundMode] = useState("off");
  const [downloadNotification, setDownloadNotification] = useState(true);
  const [animeDownloadLocation, setAnimeDownloadLocation] = useState("");
  const [mangaDownloadLocation, setMangaDownloadLocation] = useState("");
  const [moviesDownloadLocation, setMoviesDownloadLocation] = useState("");
  const [animeLibraryPaths, setAnimeLibraryPaths] = useState([]);
  const [mangaLibraryPaths, setMangaLibraryPaths] = useState([]);
  const [moviesLibraryPaths, setMoviesLibraryPaths] = useState([]);
  const [tagRescanState, setTagRescanState] = useState(null);
  const [missingScanState, setMissingScanState] = useState(null);
  const missingScanAbortRef = useRef(null);
  const [unmappedModal, setUnmappedModal] = useState({
    open: false,
    loading: false,
    items: [],
    activeItem: null,
    searchQuery: "",
    searching: false,
    results: [],
  });
  const [mangaAutoScrollSpeed, setMangaAutoScrollSpeed] = useState(2);
  const [browsingFolder, setBrowsingFolder] = useState(false);
  const [animeNamingScheme, setAnimeNamingScheme] = useState("default");
  const [mangaNamingScheme, setMangaNamingScheme] = useState("default");
  const [moviesNamingScheme, setMoviesNamingScheme] = useState("default");
  const [jellyfinCompatibility, setJellyfinCompatibility] = useState(false);
  const [externalLogEnabled, setExternalLogEnabled] = useState(true);
  const [maxLogFiles, setMaxLogFiles] = useState(5);
  const [logDirectory, setLogDirectory] = useState("");
  const [autoSkipIntro, setAutoSkipIntro] = useState(true);
  const [subFontSize, setSubFontSize] = useState(46);
  const [subColor, setSubColor] = useState("#FFFFFF");
  const [subBorderColor, setSubBorderColor] = useState("#000000");
  const [subBorderSize, setSubBorderSize] = useState(3.0);
  const [subBgColor, setSubBgColor] = useState("transparent");
  const [playerSpeed, setPlayerSpeed] = useState(1.0);
  const [downloadContainer, setDownloadContainer] = useState("mp4");
  const [remuxConcurrency, setRemuxConcurrency] = useState(1);
  const [castHwEncoder, setCastHwEncoder] = useState("auto");
  const [ffmpegCustomPath, setFfmpegCustomPath] = useState("");
  const [ffmpegCustomPathInput, setFfmpegCustomPathInput] = useState("");
  const [ffmpegDiagnostics, setFfmpegDiagnostics] = useState(null);
  const [ffmpegDiagLoading, setFfmpegDiagLoading] = useState(false);
  const [ffmpegDiagError, setFfmpegDiagError] = useState("");
  const [mangaReaderLayout, setMangaReaderLayout] = useState("long-strip");
  const [mangaReaderWidth, setMangaReaderWidth] = useState(800);
  const [catalogTitleFontSize, setCatalogTitleFontSize] = useState(14);
  const [catalogTitleLines, setCatalogTitleLines] = useState(2);
  const [compactLongSeriesNames, setCompactLongSeriesNames] = useState(false);
  const [catalogColumns, setCatalogColumns] = useState("auto");
  const [catalogCardMaxHeight, setCatalogCardMaxHeight] = useState("auto");
  const [themePreset, setThemePreset] = useState("default");
  const [themeAccentColor, setThemeAccentColor] = useState("#8b5cf6");
  const [themeSecondaryColor, setThemeSecondaryColor] = useState("#3b82f6");
  const [themeSidebarColor, setThemeSidebarColor] = useState("#ec4899");
  const [themeTextColor, setThemeTextColor] = useState("#f3f4f6");
  const [themeBgColor, setThemeBgColor] = useState("#0f0d19");

  const [cacheStats, setCacheStats] = useState(null);
  const [clearingCache, setClearingCache] = useState(false);
  const [appVersion, setAppVersion] = useState("");
  const [updateStatus, setUpdateStatus] = useState("idle");
  const [updateProgress, setUpdateProgress] = useState(null);
  const [updateErrorMsg, setUpdateErrorMsg] = useState("");

  const handleSelectThemePreset = (theme) => {
    setThemePreset(theme.id);
    setThemeAccentColor(theme.primary);
    setThemeSecondaryColor(theme.secondary);
    setThemeSidebarColor(theme.sidebarActive);
    setThemeTextColor(theme.text);
    setThemeBgColor(theme.bg);
    applyThemeVars({
      themePreset: theme.id,
      themeAccentColor: theme.primary,
      themeSecondaryColor: theme.secondary,
      themeSidebarColor: theme.sidebarActive,
      themeTextColor: theme.text,
      themeBgColor: theme.bg,
    });
  };

  const handleRestoreSubtitleDefaults = () => {
    setSubFontSize(46);
    setSubColor("#FFFFFF");
    setSubBorderColor("#000000");
    setSubBorderSize(3.0);
    setSubBgColor("transparent");
  };

  const handleColorChange = (key, value) => {
    setThemePreset("custom");
    applyThemeVars({ themePreset: "custom" });
    if (key === "primary") {
      setThemeAccentColor(value);
      applyThemeVars({ themeAccentColor: value });
    } else if (key === "secondary") {
      setThemeSecondaryColor(value);
      applyThemeVars({ themeSecondaryColor: value });
    } else if (key === "sidebar") {
      setThemeSidebarColor(value);
      applyThemeVars({ themeSidebarColor: value });
    } else if (key === "text") {
      setThemeTextColor(value);
      applyThemeVars({ themeTextColor: value });
    } else if (key === "bg") {
      setThemeBgColor(value);
      applyThemeVars({ themeBgColor: value });
    }
  };

  const handleCatalogTitleFontSizeChange = (val) => {
    const size = parseInt(val, 10) || 14;
    setCatalogTitleFontSize(size);
    applyThemeVars({ catalogTitleFontSize: size });
  };

  const handleCatalogTitleLinesChange = (val) => {
    const lines = parseInt(val, 10) || 2;
    setCatalogTitleLines(lines);
    applyThemeVars({ catalogTitleLines: lines });
  };

  const handleCompactLongSeriesNamesChange = (checked) => {
    const enabled = Boolean(checked);
    setCompactLongSeriesNames(enabled);
    applyThemeVars({ compactLongSeriesNames: enabled });
  };

  const handleCatalogColumnsChange = (val) => {
    setCatalogColumns(val);
    applyThemeVars({ catalogColumns: val });
  };

  const handleCatalogCardMaxHeightChange = (val) => {
    setCatalogCardMaxHeight(val);
    applyThemeVars({ catalogCardMaxHeight: val });
  };

  const handleBrowseLocation = async (type) => {
    const isAnime = type === "Anime";
    const isMovies = type === "Movies";
    const currentLoc = isMovies
      ? moviesDownloadLocation
      : isAnime
        ? animeDownloadLocation
        : mangaDownloadLocation;
    const defaultPlaceholder = isMobileApp()
      ? `/StrawVerse/${isMovies ? "MoviesSeries" : type}`
      : `Downloads/${isMovies ? "MoviesSeries" : type}`;

    if (window.sharedStateAPI?.selectDirectory && !isMobileApp()) {
      setBrowsingFolder(true);
      try {
        const result = await window.sharedStateAPI.selectDirectory(currentLoc);
        if (result?.success && result.path) {
          if (isMovies) setMoviesDownloadLocation(result.path);
          else if (isAnime) setAnimeDownloadLocation(result.path);
          else setMangaDownloadLocation(result.path);
        } else if (result && !result.canceled && result.error) {
          swalError("Could Not Pick Folder", result.error);
        }
      } catch (err) {
        console.error("Failed to pick folder:", err);
        swalError("Could Not Pick Folder", err.message);
      } finally {
        setBrowsingFolder(false);
      }
      return;
    }

    const { value: customPath } = await Swal.fire({
      background: "var(--bg-secondary)",
      color: "var(--text-main)",
      title: `${isMovies ? "Movies & Series" : type} Download Location`,
      input: "text",
      inputValue: currentLoc || "",
      inputPlaceholder: defaultPlaceholder,
      text: `Enter custom storage folder path on device for ${isMovies ? "movies and series" : type.toLowerCase()} downloads:`,
      showCancelButton: true,
      confirmButtonText: "Save",
      confirmButtonColor: "var(--primary-accent)",
    });
    if (customPath !== undefined && customPath !== null) {
      if (isMovies) setMoviesDownloadLocation(customPath.trim());
      else if (isAnime) setAnimeDownloadLocation(customPath.trim());
      else setMangaDownloadLocation(customPath.trim());
    }
  };

  const handleAddLibraryPath = async (type) => {
    const isMovies = type === "Movies";
    const isAnime = type === "Anime";
    const setter = isMovies
      ? setMoviesLibraryPaths
      : isAnime
        ? setAnimeLibraryPaths
        : setMangaLibraryPaths;

    let chosenPath = "";
    if (window.sharedStateAPI?.selectDirectory && !isMobileApp()) {
      setBrowsingFolder(true);
      try {
        const result = await window.sharedStateAPI.selectDirectory("");
        if (!result?.success || !result.path) return;
        chosenPath = result.path.trim();
      } catch (err) {
        swalError("Could Not Pick Folder", err.message);
        return;
      } finally {
        setBrowsingFolder(false);
      }
    } else {
      const { value: customPath } = await Swal.fire({
        background: "var(--bg-secondary)",
        color: "var(--text-main)",
        title: `Add ${isMovies ? "Movies & Series" : type} Library Path`,
        input: "text",
        inputPlaceholder: "/path/to/master/library",
        text: `Enter folder path to read ${isMovies ? "movies and series" : type.toLowerCase()} from:`,
        showCancelButton: true,
        confirmButtonText: "Add Path",
        confirmButtonColor: "var(--primary-accent)",
      });
      if (!customPath || !customPath.trim()) return;
      chosenPath = customPath.trim();
    }

    if (chosenPath) {
      setter((prev) =>
        prev.includes(chosenPath) ? prev : [...prev, chosenPath],
      );
    }
  };

  const handleRemoveLibraryPath = (type, index) => {
    const setter =
      type === "Movies"
        ? setMoviesLibraryPaths
        : type === "Anime"
          ? setAnimeLibraryPaths
          : setMangaLibraryPaths;
    setter((prev) => prev.filter((_, i) => i !== index));
  };

  const handleUnlinkAllLibrary = async () => {
    const confirmed = await swalConfirm(
      "Unlink All Library Mappings?",
      `This will remove all auto-linked ${tagType} tracker mappings so you can rescan or map them manually.`,
      "Unlink All",
    );
    if (!confirmed) return;
    try {
      const data = await apiPost("/api/library/unlink-all", { type: tagType });
      if (window.catalogCache) {
        delete window.catalogCache[`${tagType}_local`];
        delete window.catalogCache[`${tagType}_mal`];
        delete window.catalogCache[`${tagType}_provider`];
      }
      if (data?.ok) {
        swalSuccess(
          "Unlinked",
          `All auto-linked ${tagType} library mappings have been removed.`,
        );
      } else {
        swalError("Error", data?.error || "Failed to unlink mappings.");
      }
    } catch (err) {
      swalError("Error", err.message || "Failed to unlink mappings.");
    }
  };

  const openUnmappedModal = async () => {
    setUnmappedModal({
      open: true,
      loading: true,
      items: [],
      activeItem: null,
      searchQuery: "",
      searching: false,
      results: [],
    });
    try {
      const res = await fetch(
        `/api/library/unmapped?type=${encodeURIComponent(tagType)}`,
      );
      const data = await res.json();
      setUnmappedModal((prev) => ({
        ...prev,
        loading: false,
        items: Array.isArray(data?.items) ? data.items : [],
      }));
    } catch (err) {
      setUnmappedModal((prev) => ({ ...prev, loading: false }));
      swalError("Error", err.message || "Failed to load unmapped folders.");
    }
  };

  const searchUnmappedMatches = async (query) => {
    const q = String(query || "").trim();
    if (!q) return;
    setUnmappedModal((prev) => ({ ...prev, searching: true, results: [] }));
    try {
      const res = await fetch(
        `/api/library/unmapped-search?type=${encodeURIComponent(tagType)}&query=${encodeURIComponent(q)}`,
      );
      const data = await res.json();
      setUnmappedModal((prev) => ({
        ...prev,
        searching: false,
        results: Array.isArray(data?.results) ? data.results : [],
      }));
    } catch (_) {
      setUnmappedModal((prev) => ({ ...prev, searching: false }));
    }
  };

  const handleSelectUnmappedItem = (item) => {
    const cleanQ = String(item.folder_name || item.title || "")
      .replace(/\s*(\(\d{4}\)|\[[^\]]*\])\s*/g, " ")
      .replace(/["']/g, "")
      .trim();
    setUnmappedModal((prev) => ({
      ...prev,
      activeItem: item,
      searchQuery: cleanQ,
      results: [],
    }));
    if (cleanQ) {
      searchUnmappedMatches(cleanQ);
    }
  };

  const handleMapUnmappedItem = async (item, match) => {
    try {
      const data = await apiPost("/api/library/map-item", {
        type: tagType,
        id: item.id,
        malid: match.malid || match.MalID || null,
        anilistId: match.anilistId || match.anilist_id || null,
        mangabakaId: match.mangabakaId || match.mangabaka_id || null,
        title: match.title || null,
      });
      if (data?.ok) {
        if (window.catalogCache) {
          delete window.catalogCache[`${tagType}_local`];
          delete window.catalogCache[`${tagType}_mal`];
          delete window.catalogCache[`${tagType}_provider`];
        }
        setUnmappedModal((prev) => ({
          ...prev,
          items: prev.items.filter((i) => i.id !== item.id),
          activeItem: null,
          results: [],
        }));
      } else {
        swalError("Link Failed", data?.error || "Could not link folder.");
      }
    } catch (err) {
      swalError("Link Failed", err.message || "Could not link folder.");
    }
  };

  const handleRescanTagFolders = async (tagName, tagSources = []) => {
    if (tagRescanState) return;
    const folders = tagSources.map((s) => s?.path).filter(Boolean);
    setTagRescanState({
      tagName,
      current: 0,
      total: 0,
      folderName: "Starting scan...",
      linked: 0,
    });
    try {
      const response = await fetch("/api/library/rescan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: tagType,
          folders: folders.length > 0 ? folders : undefined,
          stream: true,
        }),
      });
      if (!response.ok || !response.body) {
        throw new Error(`HTTP ${response.status}`);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finalResult = null;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const msg = JSON.parse(line);
            if (msg.done) {
              finalResult = msg;
            } else {
              setTagRescanState({
                tagName,
                current: msg.current || 0,
                total: msg.total || 0,
                folderName: msg.folderName || "",
                linked: msg.linked || 0,
              });
            }
          } catch (_) {}
        }
      }
      if (window.catalogCache) {
        delete window.catalogCache[`${tagType}_local`];
        delete window.catalogCache[`${tagType}_mal`];
        delete window.catalogCache[`${tagType}_provider`];
      }
      if (finalResult?.ok !== false) {
        const linked = finalResult?.linked || 0;
        swalSuccess(
          "Library Scanned",
          `Checked ${tagType} folders (${linked} folder${linked === 1 ? "" : "s"} linked/updated).`,
        );
      } else {
        swalError(
          "Scan Failed",
          finalResult?.error || "Could not scan library.",
        );
      }
    } catch (err) {
      swalError("Scan Failed", err.message || "Could not scan library.");
    } finally {
      setTagRescanState(null);
    }
  };

  const streamScanMissing = async (queue = false) => {
    const controller = new AbortController();
    missingScanAbortRef.current = controller;
    setMissingScanState({
      current: 0,
      total: 0,
      title: queue ? "Queueing missing episodes..." : "Starting scan...",
      queueing: queue,
    });

    const response = await fetch("/api/library/scan-missing", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "Anime", queue }),
      signal: controller.signal,
    });
    if (!response.ok || !response.body) {
      throw new Error(`HTTP ${response.status}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finalResult = null;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.done) {
            finalResult = msg;
          } else if (msg.progress) {
            setMissingScanState({
              current: msg.current || 0,
              total: msg.total || 0,
              title: msg.title || "",
              queueing: queue,
            });
          }
        } catch (_) {}
      }
    }

    if (finalResult?.error) {
      throw new Error(finalResult.error);
    }
    return finalResult;
  };

  const handleScanMissingEpisodes = async () => {
    if (missingScanState) return;
    try {
      const scanResult = await streamScanMissing(false);
      setMissingScanState(null);
      if (!scanResult || scanResult.totalMissing === 0) {
        swalSuccess(
          "No Missing Episodes",
          `Scanned ${scanResult?.scanned || 0} anime in your local library. Everything is up to date.`,
        );
        return;
      }

      const results = Array.isArray(scanResult.results)
        ? scanResult.results
        : [];
      const preview = results
        .slice(0, 6)
        .map((r) => `${r.title || r.id} (${r.missingCount} missing)`)
        .join(", ");
      const extra =
        results.length > 6 ? `, and ${results.length - 6} more` : "";
      const confirm = await swalConfirm(
        `Found ${scanResult.totalMissing} Missing Episode${scanResult.totalMissing === 1 ? "" : "s"}`,
        `Across ${results.length} anime in your library: ${preview}${extra}. Queue all missing episodes for download?`,
        "Queue Missing",
      );
      if (!confirm.isConfirmed) return;

      const queueResult = await streamScanMissing(true);
      setMissingScanState(null);
      swalSuccess(
        "Queued Missing Episodes",
        `Queued ${queueResult?.queued || 0} episode${queueResult?.queued === 1 ? "" : "s"} for download.`,
      );
    } catch (err) {
      if (err?.name !== "AbortError") {
        swalError(
          "Scan Failed",
          err?.message || "Failed to scan library for missing episodes.",
        );
      }
    } finally {
      missingScanAbortRef.current = null;
      setMissingScanState(null);
    }
  };

  const renderLibraryPathsControl = (type, paths) => (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
        width: "100%",
        maxWidth: 460,
      }}
    >
      {paths.length === 0 ? (
        <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
          Reading from Download Location (default)
        </span>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {paths.map((p, idx) => (
            <div
              key={`${p}-${idx}`}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "6px 10px",
                borderRadius: 8,
                background: "rgba(255,255,255,0.04)",
                border: "1px solid var(--border, rgba(255,255,255,0.1))",
              }}
            >
              <FolderOpen size={14} style={{ flexShrink: 0, opacity: 0.7 }} />
              <span
                style={{
                  flex: 1,
                  fontSize: 12.5,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
                title={p}
              >
                {p}
              </span>
              <button
                type="button"
                className="tag-delete-btn"
                onClick={() => handleRemoveLibraryPath(type, idx)}
                title="Remove library path"
                aria-label="Remove library path"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
      <div>
        <Button
          type="button"
          variant="glass"
          size="sm"
          onClick={() => handleAddLibraryPath(type)}
          disabled={browsingFolder}
        >
          <Plus size={14} />
          {browsingFolder ? "Browsing..." : "Add Library Path"}
        </Button>
      </div>
    </div>
  );

  useEffect(() => {
    if (!window.sharedStateAPI || !window.sharedStateAPI.on) return;

    const u1 = window.sharedStateAPI.on("update-available", (data) => {
      setUpdateStatus("downloading");
      setUpdateProgress({ version: data?.version, percent: 0 });
      window.sharedStateAPI.downloadUpdate?.().catch(() => {});
    });

    const u2 = window.sharedStateAPI.on("update-download-progress", (prog) => {
      setUpdateStatus(prog.percent >= 100 ? "ready" : "downloading");
      setUpdateProgress(prog);
    });

    const u3 = window.sharedStateAPI.on("update-downloaded", (data) => {
      setUpdateStatus("ready");
      setUpdateProgress((prev) => ({
        ...(prev || {}),
        percent: 100,
        version: data?.version,
      }));
    });

    const u4 = window.sharedStateAPI.on("update-not-available", () => {
      setUpdateStatus("up-to-date");
    });

    const u5 = window.sharedStateAPI.on("update-error", (err) => {
      setUpdateStatus("error");
      setUpdateErrorMsg(err?.message || "Update error");
    });

    return () => {
      if (u1) u1();
      if (u2) u2();
      if (u3) u3();
      if (u4) u4();
      if (u5) u5();
    };
  }, []);
  const getProviderIcon = (name, type) => {
    if (!name || !settings?.installedExtensions) return null;
    const list =
      type === "Anime"
        ? settings.installedExtensions.Anime
        : type === "Movies"
          ? settings.installedExtensions.Movies
          : settings.installedExtensions.Manga;
    const cleanName = String(name || "")
      .toLowerCase()
      .replace(/^@/, "");
    let targetOwner = "theyogmehta";
    let targetName = cleanName;
    if (cleanName.includes("/")) {
      const parts = cleanName.split("/");
      targetOwner = parts[0];
      targetName = parts[1];
    }
    const ext = list?.find((e) => {
      const eName = String(e.name || "").toLowerCase();
      const eOwner = String(e.repoOwner || "theyogmehta")
        .toLowerCase()
        .replace(/^@/, "");
      return eName === targetName && eOwner === targetOwner;
    });
    return ext?.icon || null;
  };

  const [hasChanges, setHasChanges] = useState(false);
  const [activeTab, setActiveTab] = useState(() => {
    if (initialTab === "anime_manga") return "anime";
    return initialTab || "general";
  });

  useEffect(() => {
    setActiveTab(
      initialTab === "anime_manga" ? "anime" : initialTab || "general",
    );
  }, [initialTab]);

  useEffect(() => {
    if (scrollToSection) {
      const timer = setTimeout(() => {
        const el = document.getElementById(scrollToSection);
        if (el) {
          el.scrollIntoView({ behavior: "auto", block: "start" });
        }
      }, 250);
      return () => clearTimeout(timer);
    }
  }, [scrollToSection, activeTab]);

  const touchStartRef = useRef({ x: 0, y: 0, time: 0 });
  const tabsRowRef = useRef(null);

  useEffect(() => {
    if (tabsRowRef.current) {
      const activeBtn = tabsRowRef.current.querySelector(
        ".settings-tab-btn.active",
      );
      if (activeBtn) {
        activeBtn.scrollIntoView({
          behavior: "smooth",
          inline: "center",
          block: "nearest",
        });
      }
    }
  }, [activeTab]);

  const fetchFfmpegDiagnostics = async () => {
    setFfmpegDiagLoading(true);
    setFfmpegDiagError("");
    try {
      const res = await fetch("/api/system/ffmpeg");
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setFfmpegDiagError(data?.error || "Failed to read FFmpeg status");
        return;
      }
      setFfmpegDiagnostics(data);
    } catch (err) {
      setFfmpegDiagError(err.message || "Failed to read FFmpeg status");
    } finally {
      setFfmpegDiagLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === "player") {
      fetchFfmpegDiagnostics();
    }
  }, [activeTab]);

  const handleRecheckFfmpeg = async (overridePath) => {
    setFfmpegDiagLoading(true);
    setFfmpegDiagError("");
    const isAndroidPlatform =
      isMobileApp() || ffmpegDiagnostics?.platform === "android";
    const pathToCheck =
      overridePath !== undefined
        ? overridePath
        : isAndroidPlatform
          ? ""
          : ffmpegCustomPathInput.trim();
    try {
      const res = await fetch("/api/system/ffmpeg/recheck", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pathToCheck ? { customPath: pathToCheck } : {}),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setFfmpegDiagError(data?.error || "Invalid FFmpeg binary path");
        return false;
      }
      setFfmpegDiagnostics(data);
      return true;
    } catch (err) {
      setFfmpegDiagError(err.message || "Failed to verify FFmpeg binary");
      return false;
    } finally {
      setFfmpegDiagLoading(false);
    }
  };

  const handleApplyCustomFfmpegPath = async () => {
    const trimmed = ffmpegCustomPathInput.trim();
    if (!trimmed) {
      setFfmpegCustomPath("");
      await handleRecheckFfmpeg("");
      return;
    }
    const ok = await handleRecheckFfmpeg(trimmed);
    if (ok) {
      setFfmpegCustomPath(trimmed);
      swalSuccess(
        "FFmpeg Verified",
        "Custom FFmpeg binary path verified and saved.",
      );
    }
  };

  const handleClearCustomFfmpegPath = async () => {
    setFfmpegCustomPathInput("");
    setFfmpegCustomPath("");
    await handleRecheckFfmpeg("");
  };

  const handleTouchStart = (e) => {
    if (!e.touches || e.touches.length !== 1) return;
    if (e.target.closest("input, textarea, select")) return;

    touchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      time: Date.now(),
    };
  };

  const handleTouchEnd = (e) => {
    if (!e.changedTouches || e.changedTouches.length !== 1) return;
    if (!touchStartRef.current.time) return;

    const touchEndX = e.changedTouches[0].clientX;
    const touchEndY = e.changedTouches[0].clientY;
    const deltaX = touchEndX - touchStartRef.current.x;
    const deltaY = touchEndY - touchStartRef.current.y;
    const duration = Date.now() - touchStartRef.current.time;

    touchStartRef.current = { x: 0, y: 0, time: 0 };

    const minSwipeDistance = 50;
    const maxSwipeDuration = 800;

    if (
      duration <= maxSwipeDuration &&
      Math.abs(deltaX) >= minSwipeDistance &&
      Math.abs(deltaX) > Math.abs(deltaY) * 1.2
    ) {
      const currentIndex = SETTINGS_TABS.indexOf(activeTab);
      if (currentIndex === -1) return;

      if (deltaX > 0) {
        // Left to right swipe = prev settings if it exists
        if (currentIndex > 0) {
          setActiveTab(SETTINGS_TABS[currentIndex - 1]);
        }
      } else {
        // Right to left swipe = next settings if it exists
        if (currentIndex < SETTINGS_TABS.length - 1) {
          setActiveTab(SETTINGS_TABS[currentIndex + 1]);
        }
      }
    }
  };

  const handleTouchCancel = () => {
    touchStartRef.current = { x: 0, y: 0, time: 0 };
  };

  const [stats, setStats] = useState(null);
  const [historyList, setHistoryList] = useState([]);
  const [historyFilter, setHistoryFilter] = useState("All");
  const [statsLoading, setStatsLoading] = useState(false);

  const [changelog, setChangelog] = useState(
    typeof __APP_CHANGELOG__ !== "undefined" && __APP_CHANGELOG__
      ? __APP_CHANGELOG__
      : "",
  );
  const [changelogLoading, setChangelogLoading] = useState(false);

  useEffect(() => {
    if (activeTab === "history") {
      const loadHistoryData = async () => {
        setStatsLoading(true);
        try {
          const statsRes = await fetch("/api/history/stats");
          const statsData = await statsRes.json();
          setStats(statsData);

          const listRes = await fetch(
            "/api/history/list?include_hidden=true&limit=100",
          );
          const listData = await listRes.json();
          setHistoryList(listData);
        } catch (err) {
          console.error("Failed to fetch history:", err);
        } finally {
          setStatsLoading(false);
        }
      };
      loadHistoryData();
    }
  }, [activeTab]);

  useEffect(() => {
    if (activeTab === "changelog") {
      const fetchChangelogData = async () => {
        if (!changelog) setChangelogLoading(true);
        try {
          const res = await fetch("/api/changelog");
          const data = await res.json();
          if (data.changelog) {
            setChangelog(data.changelog);
          }
        } catch (err) {
          console.error("Failed to fetch changelog:", err);
        } finally {
          setChangelogLoading(false);
        }
      };
      fetchChangelogData();
    }
  }, [activeTab]);

  const fetchCacheStats = async () => {
    try {
      const response = await fetch("/api/cache/stats");
      const data = await response.json();
      setCacheStats(data);
    } catch (err) {
      console.error("Failed to fetch cache stats:", err);
    }
  };

  // Tag Management State & Handlers
  const [tagType, setTagType] = useState("Anime");
  const [tagsList, setTagsList] = useState([]);
  const [tagsLoading, setTagsLoading] = useState(false);
  const [newTagInput, setNewTagInput] = useState("");
  const [creatingTag, setCreatingTag] = useState(false);
  const [draggedTagIndex, setDraggedTagIndex] = useState(null);
  const [dragOverIndex, setDragOverIndex] = useState(null);
  const [folderSources, setFolderSources] = useState([]);

  const fetchFolderSources = async () => {
    try {
      const res = await fetch("/api/library/folder-sources");
      if (res.ok) {
        const data = await res.json();
        setFolderSources(Array.isArray(data.sources) ? data.sources : []);
      }
    } catch (_) {}
  };

  const handleAddTagFolder = async (tagName) => {
    let chosenPath = "";
    if (window.sharedStateAPI?.selectDirectory && !isMobileApp()) {
      try {
        const result = await window.sharedStateAPI.selectDirectory("");
        if (!result?.success || !result.path) return;
        chosenPath = result.path;
      } catch (e) {
        swalError("Browse Failed", e.message);
        return;
      }
    } else {
      const { value } = await Swal.fire({
        title: `Add Folder for "${tagName}"`,
        input: "text",
        inputPlaceholder: "/path/to/media/folder",
        showCancelButton: true,
        confirmButtonText: "Add Folder",
      });
      if (!value || !value.trim()) return;
      chosenPath = value.trim();
    }

    try {
      const res = await fetch("/api/library/folder-sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          path: chosenPath.trim(),
          mediaType: tagType,
          tag: tagName,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to add folder");
      setFolderSources(Array.isArray(data.sources) ? data.sources : []);
      swalSuccess(
        "Folder Added",
        `Items in this folder will appear under "${tagName}".`,
      );
    } catch (e) {
      swalError("Add Folder Failed", e.message);
    }
  };

  const handleRemoveTagFolder = async (sourceId) => {
    try {
      const res = await fetch(
        `/api/library/folder-sources/${encodeURIComponent(sourceId)}`,
        { method: "DELETE" },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to remove folder");
      setFolderSources(Array.isArray(data.sources) ? data.sources : []);
    } catch (e) {
      swalError("Remove Failed", e.message);
    }
  };

  const fetchTags = async (type = tagType) => {
    setTagsLoading(true);
    try {
      const res = await fetch(
        `/api/local/tags/view/${type}?includeHidden=true`,
      );
      const data = await res.json();
      if (data && Array.isArray(data.tags)) {
        setTagsList(data.tags);
      } else if (Array.isArray(data)) {
        setTagsList(data.map((t) => ({ name: t, hidden: false })));
      }
    } catch (err) {
      console.error("Failed to fetch tags:", err);
    } finally {
      setTagsLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === "tags") {
      fetchTags(tagType);
      fetchFolderSources();
    }
  }, [activeTab, tagType]);

  const handleToggleVisibility = async (tagName, currentHidden) => {
    const nextHidden = !currentHidden;
    try {
      const data = await apiPost("/api/local/tags/toggle-visibility", {
        type: tagType,
        tag: tagName,
        hidden: nextHidden,
      });
      if (data.error) {
        swalError("Error", data.error);
      } else {
        setTagsList((prev) =>
          prev.map((t) => {
            const name = typeof t === "string" ? t : t.name;
            return name === tagName ? { name: tagName, hidden: nextHidden } : t;
          }),
        );
      }
    } catch (err) {
      swalError("Error", err.message || "Failed to update tag visibility");
    }
  };

  const handleCreateTag = async () => {
    if (!newTagInput || !newTagInput.trim()) return;
    const trimmed = newTagInput.trim();
    if (isReservedTag(trimmed, tagType)) {
      swalError(
        "Reserved System Tag",
        `"${trimmed}" is a reserved system tag for ${tagType}.`,
      );
      return;
    }
    if (
      tagsList.some(
        (t) =>
          (typeof t === "string" ? t : t.name).trim().toLowerCase() ===
          trimmed.toLowerCase(),
      )
    ) {
      swalError(
        "Duplicate Tag Name",
        `A tag named "${trimmed}" already exists. Tag names must be unique.`,
      );
      return;
    }

    setCreatingTag(true);
    try {
      const data = await apiPost("/api/local/tags/create", {
        type: tagType,
        tag: trimmed,
      });
      if (data.error) {
        swalError("Error", data.error);
      } else {
        swalSuccess("Tag Created", `Tag "${trimmed}" created successfully!`);
        setNewTagInput("");
        fetchTags(tagType);
      }
    } catch (err) {
      swalError("Error", err.message || "Failed to create tag");
    } finally {
      setCreatingTag(false);
    }
  };

  const handleDeleteTag = async (tagToDelete) => {
    const tagName =
      typeof tagToDelete === "string" ? tagToDelete : tagToDelete.name;
    if (isReservedTag(tagName, tagType)) {
      swalError(
        "Cannot Delete Tag",
        `"${tagName}" is a system tag for ${tagType} and cannot be deleted.`,
      );
      return;
    }

    const confirmResult = await swalConfirm(
      `Delete Tag "${tagName}"?`,
      `This will remove "${tagName}" from your settings and from any library items assigned to it.`,
      "Yes, delete tag",
    );
    if (!confirmResult.isConfirmed) return;

    try {
      const data = await apiPost("/api/local/tags/delete-tag", {
        type: tagType,
        tag: tagName,
      });
      if (data.error) {
        swalError("Error", data.error);
      } else {
        swalSuccess("Tag Deleted", `Tag "${tagName}" deleted successfully.`);
        fetchTags(tagType);
      }
    } catch (err) {
      swalError("Error", err.message || "Failed to delete tag");
    }
  };

  const handleDragStart = (e, index) => {
    setDraggedTagIndex(index);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(index));
  };

  const handleDragOver = (e, index) => {
    e.preventDefault();
    if (draggedTagIndex === null) return;
    if (dragOverIndex !== index) {
      setDragOverIndex(index);
    }
  };

  const handleDrop = async (e, targetIndex) => {
    e.preventDefault();
    if (draggedTagIndex === null || draggedTagIndex === targetIndex) {
      setDraggedTagIndex(null);
      setDragOverIndex(null);
      return;
    }

    const updated = [...tagsList];
    const [movedItem] = updated.splice(draggedTagIndex, 1);
    updated.splice(targetIndex, 0, movedItem);

    setTagsList(updated);
    setDraggedTagIndex(null);
    setDragOverIndex(null);

    const tagNames = updated.map((t) => (typeof t === "string" ? t : t.name));

    try {
      const data = await apiPost("/api/local/tags/reorder", {
        type: tagType,
        tags: tagNames,
      });
      if (data.error) {
        swalError("Error", data.error);
        fetchTags(tagType);
      }
    } catch (err) {
      console.error("Failed to reorder tags:", err);
      fetchTags(tagType);
    }
  };

  const handleDragEnd = () => {
    setDraggedTagIndex(null);
    setDragOverIndex(null);
  };

  const fetchSettings = async () => {
    setLoading(true);
    try {
      if (window.sharedStateAPI && window.sharedStateAPI.getSettings) {
        const data = await window.sharedStateAPI.getSettings();
        setSettings(data.settings);
        setUrl(data.url);
        setLogDirectory(data.logDirectory || "");
        setMalLoggedIn(data.MalLoggedIn);

        // Load values into form states
        const s = data.settings;
        setAnimeProvider(s.Animeprovider || "");
        setQuality(s.quality || "1080p");
        setMinDownloadSpeed(s.minDownloadSpeed || "300 KB/s");
        setMangaProvider(s.Mangaprovider || "");
        setMoviesProvider(s.Moviesprovider || "");
        setAutoLoadNextChapter(s.autoLoadNextChapter);
        setPagination(s.Pagination);
        setMalStatus(s.status || "watching");
        setMergeSubtitles(s.mergeSubtitles);
        setSubtitleFormat(s.subtitleFormat || "vtt");
        setSubtitleProviders(joinProviders(s.subtitleProviderPriority));
        setMediaServerNaming(s.mediaServerNaming === true);
        setPreferredSubtitleLanguages(
          s.preferredSubtitleLanguages || ["English"],
        );
        setDubLanguage(s.DubLanguage || "");
        setDubFallback(s.DubFallback ?? DEFAULT_DUB_FALLBACK);
        setSubFontSize(
          s.subFontSize !== undefined ? parseInt(s.subFontSize, 10) : 46,
        );
        setSubColor(s.subColor || "#FFFFFF");
        setSubBorderColor(s.subBorderColor || "#000000");
        setSubBorderSize(
          s.subBorderSize !== undefined ? parseFloat(s.subBorderSize) : 3.0,
        );
        setSubBgColor(s.subBgColor || "transparent");
        setPlayerSpeed(
          s.playerSpeed !== undefined ? parseFloat(s.playerSpeed) : 1.0,
        );
        setDownloadContainer(s.downloadContainer === "mkv" ? "mkv" : "mp4");
        setRemuxConcurrency(
          s.remuxConcurrency === 2 || s.remuxConcurrency === "2" ? 2 : 1,
        );
        setCastHwEncoder(s.castHwEncoder || "auto");
        const customFfmpeg =
          typeof s.ffmpegCustomPath === "string" ? s.ffmpegCustomPath : "";
        setFfmpegCustomPath(customFfmpeg);
        setFfmpegCustomPathInput(customFfmpeg);
        setImageCacheSizeLimit(s.imageCacheSizeLimit || 5);
        setDeveloperMode(s.developerMode);
        setEnableSubGenerator(Boolean(s.enableSubGenerator));
        setEnableCast(Boolean(s.enableCast));
        setEnableDownloadAll(Boolean(s.enableDownloadAll));
        setEnableDiscordRPC(Boolean(s.enableDiscordRPC));
        setBackgroundMode(s.backgroundMode || "off");
        setDownloadNotification(
          s.downloadNotification !== undefined ? s.downloadNotification : true,
        );
        setAnimeDownloadLocation(s.CustomDownloadLocationAnime || "");
        setMangaDownloadLocation(s.CustomDownloadLocationManga || "");
        setMoviesDownloadLocation(s.CustomDownloadLocationMovies || "");
        setAnimeLibraryPaths(
          Array.isArray(s.LibraryPathsAnime) ? s.LibraryPathsAnime : [],
        );
        setMangaLibraryPaths(
          Array.isArray(s.LibraryPathsManga) ? s.LibraryPathsManga : [],
        );
        setMoviesLibraryPaths(
          Array.isArray(s.LibraryPathsMovies) ? s.LibraryPathsMovies : [],
        );
        setMangaAutoScrollSpeed(
          s.mangaAutoScrollSpeed !== undefined
            ? parseInt(s.mangaAutoScrollSpeed, 10) || 2
            : 2,
        );
        setAnimeNamingScheme(s.animeNamingScheme || "default");
        setMangaNamingScheme(s.mangaNamingScheme || "default");
        setMoviesNamingScheme(s.moviesNamingScheme || "default");
        setJellyfinCompatibility(Boolean(s.jellyfinCompatibility));
        setExternalLogEnabled(
          s.externalLogEnabled !== undefined ? s.externalLogEnabled : true,
        );
        setMaxLogFiles(
          s.maxLogFiles !== undefined ? parseInt(s.maxLogFiles, 10) || 5 : 5,
        );
        setAutoSkipIntro(s.autoSkipIntro);
        const layoutVal = s.mangaReaderLayout || "long-strip";
        setMangaReaderLayout(layoutVal);

        const widthVal = parseInt(s.mangaReaderWidth, 10) || 800;
        setMangaReaderWidth(widthVal);

        const fontSizeVal =
          s.catalogTitleFontSize !== undefined
            ? parseInt(s.catalogTitleFontSize, 10)
            : 14;
        const linesVal =
          s.catalogTitleLines !== undefined
            ? parseInt(s.catalogTitleLines, 10)
            : 2;
        const compactLongVal = Boolean(s.compactLongSeriesNames);
        const columnsVal = s.catalogColumns || "auto";
        const cardMaxHeightVal = s.catalogCardMaxHeight || "auto";
        const presetVal = s.themePreset || "default";
        const accentVal = s.themeAccentColor || "#8b5cf6";
        const secVal = s.themeSecondaryColor || s.themeSubColor || "#3b82f6";
        const sidebarVal = s.themeSidebarColor || "#ec4899";
        const textVal = s.themeTextColor || "#f3f4f6";
        const bgVal = s.themeBgColor || "#0f0d19";

        setCatalogTitleFontSize(fontSizeVal);
        setCatalogTitleLines(linesVal);
        setCompactLongSeriesNames(compactLongVal);
        setCatalogColumns(columnsVal);
        setCatalogCardMaxHeight(cardMaxHeightVal);
        setThemePreset(presetVal);
        setThemeAccentColor(accentVal);
        setThemeSecondaryColor(secVal);
        setThemeSidebarColor(sidebarVal);
        setThemeTextColor(textVal);
        setThemeBgColor(bgVal);
        const transVal =
          s.glassTranslucency !== undefined ? Number(s.glassTranslucency) : 100;
        setGlassTranslucency(transVal);
        setHiddenNavItems(
          Array.isArray(s.hiddenNavItems)
            ? s.hiddenNavItems
            : s.developerMode
              ? []
              : ["logs", "subgenerator"],
        );

        applyThemeVars({
          themePreset: presetVal,
          themeAccentColor: accentVal,
          themeSecondaryColor: secVal,
          themeSidebarColor: sidebarVal,
          themeTextColor: textVal,
          themeBgColor: bgVal,
          glassTranslucency: transVal,
          themeMode: s.themeMode || "dark",
          glassMaterial: s.glassMaterial || "auto",
          catalogTitleFontSize: fontSizeVal,
          catalogTitleLines: linesVal,
          catalogColumns: columnsVal,
          catalogCardMaxHeight: cardMaxHeightVal,
        });

        if (window.sharedStateAPI && window.sharedStateAPI.getAppVersion) {
          window.sharedStateAPI.getAppVersion().then(setAppVersion);
        }
      }

      setHasChanges(false);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSettings();
    fetchCacheStats();

    if (window.sharedStateAPI && window.sharedStateAPI.on) {
      window.sharedStateAPI.on("mal", (data) => {
        setMalLoggedIn(data?.LoggedIn || false);
        fetchSettings();
      });
    }
  }, []);

  const handleDeleteHistory = async (type, id, title, number) => {
    const result = await swalConfirm(
      "Delete History Entry?",
      `Are you sure you want to delete the tracking entry for "${title}" (${type === "Manga" ? "Chapter" : "Episode"} ${number})? This will update your watch/read statistics.`,
      "Yes, delete it!",
    );

    if (result.isConfirmed) {
      try {
        const res = await fetch(`/api/history/${type}/${id}`, {
          method: "DELETE",
        });
        const data = await res.json().catch(() => null);
        if (data?.success) {
          swalSuccess("Deleted!", "Your tracking entry has been deleted.");
          // Refresh statistics and history
          const statsRes = await fetch("/api/history/stats");
          const statsData = await statsRes.json();
          setStats(statsData);

          const listRes = await fetch(
            "/api/history/list?include_hidden=true&limit=100",
          );
          const listData = await listRes.json();
          setHistoryList(listData);
        } else {
          swalError("Error", data?.error || "Failed to delete tracking entry.");
        }
      } catch (err) {
        swalError("Error", err.message || "An error occurred while deleting.");
      }
    }
  };

  const handleUnhideHistory = async (item) => {
    try {
      const res = await fetch("/api/history/hide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mediaId: item.media_id,
          type: item.type,
          malId: item.mal_id,
          title: item.title,
          unhide: true,
        }),
      });
      const data = await res.json().catch(() => null);
      if (data?.success) {
        swalSuccess(
          "Restored!",
          `"${item.title}" will now show on your Home screen.`,
        );
        setHistoryList((prev) =>
          prev.map((h) =>
            h.id === item.id ||
            (h.media_id === item.media_id && h.type === item.type)
              ? { ...h, hidden: 0 }
              : h,
          ),
        );
      } else {
        swalError("Error", data?.error || "Failed to restore entry.");
      }
    } catch (err) {
      swalError("Error", err.message || "Failed to restore entry.");
    }
  };

  const handleClearHistory = async () => {
    const confirmResult = await swalConfirm(
      "Clear All History?",
      "Are you sure you want to permanently clear all watch and read history? This cannot be undone.",
      "Yes, clear all",
    );
    if (!confirmResult.isConfirmed) return;

    try {
      const data = await apiPost("/api/history/clear");
      if (data?.success) {
        swalSuccess("Cleared!", "All activity history has been cleared.");
        setStats({
          watchHours: 0,
          readHours: 0,
          completedEpisodes: 0,
          completedChapters: 0,
          distinctAnime: 0,
          distinctManga: 0,
        });
        setHistoryList([]);
      } else {
        swalError("Error", data?.error || "Failed to clear history.");
      }
    } catch (err) {
      console.error(err);
    }
  };

  const autoSaveSettings = async () => {
    const finalLimit = parseInt(imageCacheSizeLimit, 10);
    const isValidLimit = !isNaN(finalLimit) && finalLimit >= 5;

    const dirty = {};
    if (animeProvider !== (settings.Animeprovider || ""))
      dirty.Animeprovider = animeProvider;
    if (quality !== (settings.quality || "1080p")) dirty.quality = quality;
    if (minDownloadSpeed !== (settings.minDownloadSpeed || "300 KB/s"))
      dirty.minDownloadSpeed = minDownloadSpeed;
    if (mangaProvider !== (settings.Mangaprovider || ""))
      dirty.Mangaprovider = mangaProvider;
    if (moviesProvider !== (settings.Moviesprovider || ""))
      dirty.Moviesprovider = moviesProvider;
    if (autoLoadNextChapter !== settings.autoLoadNextChapter)
      dirty.autoLoadNextChapter = autoLoadNextChapter;
    if (pagination !== settings.Pagination) dirty.Pagination = pagination;
    if (malStatus !== (settings.status || "watching")) dirty.status = malStatus;
    if (mergeSubtitles !== settings.mergeSubtitles)
      dirty.mergeSubtitles = mergeSubtitles;
    if (subtitleFormat !== (settings.subtitleFormat || "vtt"))
      dirty.subtitleFormat = subtitleFormat;
    if (subtitleProviders !== joinProviders(settings.subtitleProviderPriority))
      dirty.subtitleProviderPriority = subtitleProviders.split(",");
    if (mediaServerNaming !== (settings.mediaServerNaming === true))
      dirty.mediaServerNaming = mediaServerNaming;
    if (
      JSON.stringify(preferredSubtitleLanguages) !==
      JSON.stringify(settings.preferredSubtitleLanguages || ["English"])
    )
      dirty.preferredSubtitleLanguages = preferredSubtitleLanguages;
    if (dubLanguage !== (settings.DubLanguage || ""))
      dirty.DubLanguage = dubLanguage;
    if (
      JSON.stringify(dubFallback) !==
      JSON.stringify(settings.DubFallback ?? DEFAULT_DUB_FALLBACK)
    )
      dirty.DubFallback = dubFallback;
    if (
      subFontSize !==
      (settings.subFontSize !== undefined
        ? parseInt(settings.subFontSize, 10)
        : 46)
    )
      dirty.subFontSize = subFontSize;
    if (subColor !== (settings.subColor || "#FFFFFF"))
      dirty.subColor = subColor;
    if (subBorderColor !== (settings.subBorderColor || "#000000"))
      dirty.subBorderColor = subBorderColor;
    if (
      subBorderSize !==
      (settings.subBorderSize !== undefined
        ? parseFloat(settings.subBorderSize)
        : 3.0)
    )
      dirty.subBorderSize = subBorderSize;
    if (subBgColor !== (settings.subBgColor || "transparent"))
      dirty.subBgColor = subBgColor;
    if (
      playerSpeed !==
      (settings.playerSpeed !== undefined
        ? parseFloat(settings.playerSpeed)
        : 1.0)
    )
      dirty.playerSpeed = playerSpeed;
    if (
      downloadContainer !==
      (settings.downloadContainer === "mkv" ? "mkv" : "mp4")
    )
      dirty.downloadContainer = downloadContainer;
    if (
      remuxConcurrency !==
      (settings.remuxConcurrency === 2 || settings.remuxConcurrency === "2"
        ? 2
        : 1)
    )
      dirty.remuxConcurrency = remuxConcurrency;
    if (castHwEncoder !== (settings.castHwEncoder || "auto"))
      dirty.castHwEncoder = castHwEncoder;
    if (
      ffmpegCustomPath !==
      (typeof settings.ffmpegCustomPath === "string"
        ? settings.ffmpegCustomPath
        : "")
    )
      dirty.ffmpegCustomPath = ffmpegCustomPath;
    if (developerMode !== settings.developerMode)
      dirty.developerMode = developerMode;
    if (enableSubGenerator !== Boolean(settings.enableSubGenerator))
      dirty.enableSubGenerator = enableSubGenerator;
    if (enableCast !== Boolean(settings.enableCast))
      dirty.enableCast = enableCast;
    if (enableDownloadAll !== Boolean(settings.enableDownloadAll))
      dirty.enableDownloadAll = enableDownloadAll;
    if (enableDiscordRPC !== Boolean(settings.enableDiscordRPC))
      dirty.enableDiscordRPC = enableDiscordRPC;
    if (backgroundMode !== (settings.backgroundMode || "off"))
      dirty.backgroundMode = backgroundMode;
    if (
      downloadNotification !==
      (settings.downloadNotification !== undefined
        ? settings.downloadNotification
        : true)
    )
      dirty.downloadNotification = downloadNotification;
    const arraysEqual = (a = [], b = []) =>
      a.length === b.length && a.every((v, i) => v === b[i]);
    if (animeDownloadLocation !== (settings.CustomDownloadLocationAnime || ""))
      dirty.CustomDownloadLocationAnime = animeDownloadLocation;
    if (mangaDownloadLocation !== (settings.CustomDownloadLocationManga || ""))
      dirty.CustomDownloadLocationManga = mangaDownloadLocation;
    if (
      moviesDownloadLocation !== (settings.CustomDownloadLocationMovies || "")
    )
      dirty.CustomDownloadLocationMovies = moviesDownloadLocation;
    if (!arraysEqual(animeLibraryPaths, settings.LibraryPathsAnime || []))
      dirty.LibraryPathsAnime = animeLibraryPaths;
    if (!arraysEqual(mangaLibraryPaths, settings.LibraryPathsManga || []))
      dirty.LibraryPathsManga = mangaLibraryPaths;
    if (!arraysEqual(moviesLibraryPaths, settings.LibraryPathsMovies || []))
      dirty.LibraryPathsMovies = moviesLibraryPaths;
    if (mangaAutoScrollSpeed !== (settings.mangaAutoScrollSpeed || 2))
      dirty.mangaAutoScrollSpeed = mangaAutoScrollSpeed;
    if (animeNamingScheme !== (settings.animeNamingScheme || "default"))
      dirty.animeNamingScheme = animeNamingScheme;
    if (mangaNamingScheme !== (settings.mangaNamingScheme || "default"))
      dirty.mangaNamingScheme = mangaNamingScheme;
    if (moviesNamingScheme !== (settings.moviesNamingScheme || "default"))
      dirty.moviesNamingScheme = moviesNamingScheme;
    if (jellyfinCompatibility !== (settings.jellyfinCompatibility || false))
      dirty.jellyfinCompatibility = jellyfinCompatibility;
    if (
      externalLogEnabled !==
      (settings.externalLogEnabled !== undefined
        ? settings.externalLogEnabled
        : true)
    )
      dirty.externalLogEnabled = externalLogEnabled;
    {
      const finalCount = parseInt(maxLogFiles, 10);
      if (!isNaN(finalCount) && finalCount !== (settings.maxLogFiles || 5))
        dirty.maxLogFiles = finalCount;
    }
    if (autoSkipIntro !== settings.autoSkipIntro)
      dirty.autoSkipIntro = autoSkipIntro;
    if (mangaReaderLayout !== (settings.mangaReaderLayout || "long-strip"))
      dirty.mangaReaderLayout = mangaReaderLayout;
    if (mangaReaderWidth !== (parseInt(settings.mangaReaderWidth, 10) || 800))
      dirty.mangaReaderWidth = mangaReaderWidth;
    if (
      catalogTitleFontSize !==
      (settings.catalogTitleFontSize !== undefined
        ? parseInt(settings.catalogTitleFontSize, 10)
        : 14)
    )
      dirty.catalogTitleFontSize = catalogTitleFontSize;
    if (
      catalogTitleLines !==
      (settings.catalogTitleLines !== undefined
        ? parseInt(settings.catalogTitleLines, 10)
        : 2)
    )
      dirty.catalogTitleLines = catalogTitleLines;
    if (
      Boolean(compactLongSeriesNames) !==
      Boolean(settings.compactLongSeriesNames)
    )
      dirty.compactLongSeriesNames = Boolean(compactLongSeriesNames);
    if (catalogColumns !== (settings.catalogColumns || "auto"))
      dirty.catalogColumns = catalogColumns;
    if (catalogCardMaxHeight !== (settings.catalogCardMaxHeight || "auto"))
      dirty.catalogCardMaxHeight = catalogCardMaxHeight;
    if (themePreset !== (settings.themePreset || "default"))
      dirty.themePreset = themePreset;
    if (themeAccentColor !== (settings.themeAccentColor || "#8b5cf6"))
      dirty.themeAccentColor = themeAccentColor;
    if (
      themeSecondaryColor !==
      (settings.themeSecondaryColor || settings.themeSubColor || "#3b82f6")
    )
      dirty.themeSecondaryColor = themeSecondaryColor;
    if (themeSidebarColor !== (settings.themeSidebarColor || "#ec4899"))
      dirty.themeSidebarColor = themeSidebarColor;
    if (themeTextColor !== (settings.themeTextColor || "#f3f4f6"))
      dirty.themeTextColor = themeTextColor;
    if (themeBgColor !== (settings.themeBgColor || "#0f0d19"))
      dirty.themeBgColor = themeBgColor;
    if (
      glassTranslucency !==
      (settings.glassTranslucency !== undefined
        ? Number(settings.glassTranslucency)
        : 100)
    )
      dirty.glassTranslucency = glassTranslucency;
    if (isValidLimit && finalLimit !== (settings.imageCacheSizeLimit || 5))
      dirty.imageCacheSizeLimit = finalLimit;

    if (Object.keys(dirty).length === 0) return;

    setSaving(true);
    try {
      if (window.sharedStateAPI) {
        const dirtyKeys = Object.keys(dirty);
        if (dirtyKeys.length === 1) {
          const key = dirtyKeys[0];
          await window.sharedStateAPI.updateSetting(key, dirty[key]);
        } else {
          await window.sharedStateAPI.updateSettings(dirty);
        }

        setSettings((prev) => ({ ...prev, ...dirty }));

        if (
          dirty.downloadNotification !== undefined &&
          window.Capacitor &&
          window.Capacitor.Plugins &&
          window.Capacitor.Plugins.CloudflareBypass &&
          window.Capacitor.Plugins.CloudflareBypass
            .setDownloadNotificationEnabled
        ) {
          window.Capacitor.Plugins.CloudflareBypass.setDownloadNotificationEnabled(
            {
              enabled: dirty.downloadNotification,
            },
          ).catch(() => {});
        }

        if (
          dirty.Animeprovider ||
          dirty.Mangaprovider ||
          dirty.Moviesprovider
        ) {
          if (window.catalogCache) {
            delete window.catalogCache[`Anime_provider`];
            delete window.catalogCache[`Manga_provider`];
            delete window.catalogCache[`Movies_provider`];
          }
        }

        if (onSettingsSaved) {
          onSettingsSaved(dirty);
        }
        if (
          dirty.castHwEncoder !== undefined ||
          dirty.ffmpegCustomPath !== undefined ||
          dirty.downloadContainer !== undefined ||
          dirty.remuxConcurrency !== undefined
        ) {
          fetchFfmpegDiagnostics();
        }
      }
    } catch (err) {
      console.error("Failed to save settings:", err);
      swalError("Error Saving Settings", err.message);
    } finally {
      setSaving(false);
      setHasChanges(false);
    }
  };

  // Monitor changes and trigger debounced auto-save
  useEffect(() => {
    if (!settings) return;
    const finalLimit = parseInt(imageCacheSizeLimit, 10);
    const isValidLimit = !isNaN(finalLimit) && finalLimit >= 5;

    const changed =
      animeProvider !== (settings.Animeprovider || "") ||
      quality !== (settings.quality || "1080p") ||
      minDownloadSpeed !== (settings.minDownloadSpeed || "300 KB/s") ||
      mangaProvider !== (settings.Mangaprovider || "") ||
      moviesProvider !== (settings.Moviesprovider || "") ||
      autoLoadNextChapter !== settings.autoLoadNextChapter ||
      pagination !== settings.Pagination ||
      malStatus !== (settings.status || "watching") ||
      mergeSubtitles !== settings.mergeSubtitles ||
      subtitleFormat !== (settings.subtitleFormat || "vtt") ||
      subtitleProviders !== joinProviders(settings.subtitleProviderPriority) ||
      mediaServerNaming !== (settings.mediaServerNaming === true) ||
      JSON.stringify(preferredSubtitleLanguages) !==
        JSON.stringify(settings.preferredSubtitleLanguages || ["English"]) ||
      dubLanguage !== (settings.DubLanguage || "") ||
      JSON.stringify(dubFallback) !==
        JSON.stringify(settings.DubFallback ?? DEFAULT_DUB_FALLBACK) ||
      subFontSize !==
        (settings.subFontSize !== undefined
          ? parseInt(settings.subFontSize, 10)
          : 46) ||
      subColor !== (settings.subColor || "#FFFFFF") ||
      subBorderColor !== (settings.subBorderColor || "#000000") ||
      subBorderSize !==
        (settings.subBorderSize !== undefined
          ? parseFloat(settings.subBorderSize)
          : 3.0) ||
      subBgColor !== (settings.subBgColor || "transparent") ||
      playerSpeed !==
        (settings.playerSpeed !== undefined
          ? parseFloat(settings.playerSpeed)
          : 1.0) ||
      downloadContainer !==
        (settings.downloadContainer === "mkv" ? "mkv" : "mp4") ||
      remuxConcurrency !==
        (settings.remuxConcurrency === 2 || settings.remuxConcurrency === "2"
          ? 2
          : 1) ||
      castHwEncoder !== (settings.castHwEncoder || "auto") ||
      ffmpegCustomPath !==
        (typeof settings.ffmpegCustomPath === "string"
          ? settings.ffmpegCustomPath
          : "") ||
      developerMode !== settings.developerMode ||
      enableSubGenerator !== Boolean(settings.enableSubGenerator) ||
      enableCast !== Boolean(settings.enableCast) ||
      enableDownloadAll !== Boolean(settings.enableDownloadAll) ||
      enableDiscordRPC !== Boolean(settings.enableDiscordRPC) ||
      backgroundMode !== (settings.backgroundMode || "off") ||
      downloadNotification !==
        (settings.downloadNotification !== undefined
          ? settings.downloadNotification
          : true) ||
      animeDownloadLocation !== (settings.CustomDownloadLocationAnime || "") ||
      mangaDownloadLocation !== (settings.CustomDownloadLocationManga || "") ||
      moviesDownloadLocation !==
        (settings.CustomDownloadLocationMovies || "") ||
      JSON.stringify(animeLibraryPaths) !==
        JSON.stringify(settings.LibraryPathsAnime || []) ||
      JSON.stringify(mangaLibraryPaths) !==
        JSON.stringify(settings.LibraryPathsManga || []) ||
      JSON.stringify(moviesLibraryPaths) !==
        JSON.stringify(settings.LibraryPathsMovies || []) ||
      mangaAutoScrollSpeed !== (settings.mangaAutoScrollSpeed || 2) ||
      animeNamingScheme !== (settings.animeNamingScheme || "default") ||
      mangaNamingScheme !== (settings.mangaNamingScheme || "default") ||
      moviesNamingScheme !== (settings.moviesNamingScheme || "default") ||
      jellyfinCompatibility !== (settings.jellyfinCompatibility || false) ||
      externalLogEnabled !==
        (settings.externalLogEnabled !== undefined
          ? settings.externalLogEnabled
          : true) ||
      (parseInt(maxLogFiles, 10) || 5) !== (settings.maxLogFiles || 5) ||
      autoSkipIntro !== settings.autoSkipIntro ||
      mangaReaderLayout !== (settings.mangaReaderLayout || "long-strip") ||
      mangaReaderWidth !== (parseInt(settings.mangaReaderWidth, 10) || 800) ||
      catalogTitleFontSize !==
        (settings.catalogTitleFontSize !== undefined
          ? parseInt(settings.catalogTitleFontSize, 10)
          : 14) ||
      catalogTitleLines !==
        (settings.catalogTitleLines !== undefined
          ? parseInt(settings.catalogTitleLines, 10)
          : 2) ||
      Boolean(compactLongSeriesNames) !==
        Boolean(settings.compactLongSeriesNames) ||
      catalogColumns !== (settings.catalogColumns || "auto") ||
      catalogCardMaxHeight !== (settings.catalogCardMaxHeight || "auto") ||
      themePreset !== (settings.themePreset || "default") ||
      themeAccentColor !== (settings.themeAccentColor || "#8b5cf6") ||
      themeSecondaryColor !==
        (settings.themeSecondaryColor || settings.themeSubColor || "#3b82f6") ||
      themeSidebarColor !== (settings.themeSidebarColor || "#ec4899") ||
      themeTextColor !== (settings.themeTextColor || "#f3f4f6") ||
      themeBgColor !== (settings.themeBgColor || "#0f0d19") ||
      glassTranslucency !==
        (settings.glassTranslucency !== undefined
          ? Number(settings.glassTranslucency)
          : 100) ||
      (isValidLimit && finalLimit !== (settings.imageCacheSizeLimit || 5));

    setHasChanges(changed);

    if (changed) {
      const timer = setTimeout(() => {
        autoSaveSettings();
      }, 500); // 500ms debounce
      return () => clearTimeout(timer);
    }
  }, [
    animeProvider,
    quality,
    minDownloadSpeed,
    mangaProvider,
    moviesProvider,
    autoLoadNextChapter,
    pagination,
    malStatus,
    mergeSubtitles,
    subtitleFormat,
    subtitleProviders,
    mediaServerNaming,
    preferredSubtitleLanguages,
    dubLanguage,
    dubFallback,
    subFontSize,
    subColor,
    subBorderColor,
    subBorderSize,
    subBgColor,
    playerSpeed,
    downloadContainer,
    remuxConcurrency,
    castHwEncoder,
    ffmpegCustomPath,
    developerMode,
    enableSubGenerator,
    enableCast,
    enableDownloadAll,
    enableDiscordRPC,
    backgroundMode,
    downloadNotification,
    animeDownloadLocation,
    mangaDownloadLocation,
    moviesDownloadLocation,
    animeLibraryPaths,
    mangaLibraryPaths,
    moviesLibraryPaths,
    mangaAutoScrollSpeed,
    animeNamingScheme,
    mangaNamingScheme,
    moviesNamingScheme,
    jellyfinCompatibility,
    externalLogEnabled,
    maxLogFiles,
    autoSkipIntro,
    mangaReaderLayout,
    mangaReaderWidth,
    catalogTitleFontSize,
    catalogTitleLines,
    compactLongSeriesNames,
    catalogColumns,
    catalogCardMaxHeight,
    themePreset,
    themeAccentColor,
    themeSecondaryColor,
    themeSidebarColor,
    themeTextColor,
    themeBgColor,
    glassTranslucency,
    imageCacheSizeLimit,
    settings,
  ]);

  const handleMalLogout = async () => {
    const confirmResult = await swalConfirm(
      "Are you sure?",
      "Are you sure you want to logout from MyAnimeList?",
      "Yes, logout",
    );
    if (!confirmResult.isConfirmed) return;
    try {
      const res = await fetch("/mal/logout");
      if (res.ok) {
        swalSuccess("Logged Out", "Logged out from MAL successfully!");
        fetchSettings();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleClearCache = async () => {
    const confirmResult = await swalConfirm(
      "Clear Image Cache?",
      "This will delete all cached cover and metadata images. They will be re-downloaded when needed.",
      "Yes, clear cache",
    );
    if (!confirmResult.isConfirmed) return;
    setClearingCache(true);
    try {
      const data = await apiPost("/api/cache/clear");
      if (data?.success) {
        swalSuccess("Cache Cleared", "Image cache cleared successfully!");
        fetchCacheStats();
      } else {
        swalError("Error", data?.error || "Failed to clear cache.");
      }
    } catch (err) {
      console.error(err);
      swalError("Error", err.message || "An error occurred.");
    } finally {
      setClearingCache(false);
    }
  };

  const handleCheckForUpdates = async () => {
    setUpdateStatus("checking");
    setUpdateErrorMsg("");
    try {
      const res = await window.sharedStateAPI.checkForUpdate();
      if (!res?.success) {
        setUpdateStatus("error");
        setUpdateErrorMsg(res?.error || "Failed to check for updates");
      }
    } catch (err) {
      setUpdateStatus("error");
      setUpdateErrorMsg(err.message || "Update check failed");
    }
  };

  if (loading) {
    return (
      <div className="settings-loading-center">
        <img src="/images/loading.gif" alt="loading" />
        <p>Loading configurations...</p>
      </div>
    );
  }

  return (
    <div
      className="settings-wrapper"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
    >
      <div className="settings-container-inner">
        <div className="settings-top-section">
          <header className="settings-header">
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              {!mobileSubmenuOpen && (
                <button
                  type="button"
                  className="settings-mobile-back"
                  onClick={() => setMobileSubmenuOpen(true)}
                  aria-label="Back to Settings menu"
                >
                  <ChevronLeft size={16} />
                  <span>Menu</span>
                </button>
              )}
              <h1 className="settings-title">App Settings</h1>
            </div>
            <div className="u-style-66">
              {saving ? (
                <>
                  <Loader2 size={14} className="spin" />
                  <span>Saving changes...</span>
                </>
              ) : hasChanges ? (
                <span>Unsaved changes...</span>
              ) : (
                <>
                  <Check
                    size={14}
                    className="u-style-67"
                    style={{
                      display: "inline-block",
                      verticalAlign: "-2px",
                      marginRight: "4px",
                    }}
                  />
                  <span>All changes saved</span>
                </>
              )}
            </div>
          </header>
        </div>

        <div
          className={`settings-shell ${mobileSubmenuOpen ? "mobile-viewing-menu" : "mobile-viewing-section"}`}
        >
          <aside
            className="settings-submenu-nav"
            aria-label="Settings categories"
          >
            {SETTINGS_GROUPS.map((group) => (
              <div key={group.id} className="settings-submenu-group">
                <div className="settings-submenu-group-label">
                  {group.label}
                </div>
                {group.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileSubmenuOpen(false);
                    }}
                    className={`settings-submenu-item ${activeTab === item.id ? "active" : ""}`}
                    aria-current={activeTab === item.id ? "page" : undefined}
                  >
                    <span>{item.label}</span>
                    <ChevronRight
                      size={16}
                      className="settings-submenu-item-chevron"
                    />
                  </button>
                ))}
              </div>
            ))}
          </aside>

          <div className="settings-content-pane">
            <form
              onSubmit={(e) => e.preventDefault()}
              className="settings-form"
            >
              {activeTab === "general" && (
                <div className="settings-column">
                  {/* General Settings */}
                  <div className="settings-section glass-panel">
                    <h2 className="settings-section-title">General Settings</h2>
                    {isMobileApp() && !isIOSApp() && (
                      <SettingsRow
                        label="Download Notifications"
                        desc="Show active download progress notification in the Android status bar."
                      >
                        <Switch
                          checked={Boolean(downloadNotification)}
                          onCheckedChange={setDownloadNotification}
                        />
                      </SettingsRow>
                    )}
                    {!isMobileApp() && (
                      <SettingsRow
                        label="Discord Rich Presence"
                        desc="Show your current StrawVerse watching/reading activity on Discord."
                      >
                        <Switch
                          checked={Boolean(enableDiscordRPC)}
                          onCheckedChange={setEnableDiscordRPC}
                        />
                      </SettingsRow>
                    )}
                    {!isMobileApp() && (
                      <SettingsRow
                        label="Keep Running in Background"
                        desc="Keep StrawVerse in the tray when closed so downloads and episode checks continue."
                      >
                        <Switch
                          checked={backgroundMode !== "off"}
                          onCheckedChange={(checked) =>
                            setBackgroundMode(checked ? "close" : "off")
                          }
                        />
                      </SettingsRow>
                    )}
                    {!isMobileApp() && backgroundMode !== "off" && (
                      <SettingsRow
                        label="Background Trigger"
                        desc="Choose when StrawVerse should minimize to the system tray."
                      >
                        <Dropdown
                          value={backgroundMode}
                          onChange={setBackgroundMode}
                          options={[
                            { value: "close", label: "When closed" },
                            { value: "minimize", label: "When minimized" },
                            {
                              value: "both",
                              label: "When closed or minimized",
                            },
                          ]}
                          minWidth={200}
                        />
                      </SettingsRow>
                    )}
                    <SettingsRow
                      label="Pagination Controls"
                      desc="Use numbered page buttons instead of infinite scroll loading."
                    >
                      <Switch
                        checked={Boolean(pagination)}
                        onCheckedChange={setPagination}
                      />
                    </SettingsRow>
                  </div>
                </div>
              )}
              {(activeTab === "appearance" ||
                activeTab === "behaviour" ||
                activeTab === "general" ||
                activeTab === "about") && (
                <div className="settings-column">
                  {activeTab === "appearance" && (
                    <>
                      {/* Catalog Layout & Appearance */}
                      <div className="settings-section glass-panel">
                        <h2 className="settings-section-title">
                          Catalog Layout & Title Customization
                        </h2>

                        <SettingsRow
                          label="Catalog Items Per Row"
                          desc="Control the density and number of cards displayed per row in the catalog grid."
                        >
                          <Dropdown
                            value={catalogColumns}
                            onChange={handleCatalogColumnsChange}
                            options={[
                              { value: "auto", label: "Auto" },
                              { value: "2", label: "2 per row" },
                              { value: "3", label: "3 per row" },
                              { value: "4", label: "4 per row" },
                              { value: "5", label: "5 per row" },
                              { value: "6", label: "6 per row" },
                              { value: "7", label: "7 per row" },
                              { value: "8", label: "8 per row" },
                              { value: "9", label: "9 per row" },
                              { value: "10", label: "10 per row" },
                              { value: "12", label: "12 per row" },
                            ]}
                            minWidth={200}
                          />
                        </SettingsRow>

                        <SettingsRow
                          label="Catalog Card Max Height"
                          desc="Limit maximum height of poster images to avoid oversized cards on large displays."
                        >
                          <Dropdown
                            value={catalogCardMaxHeight}
                            onChange={handleCatalogCardMaxHeightChange}
                            options={[
                              { value: "auto", label: "Auto (Uncapped)" },
                              {
                                value: "180px",
                                label: "180px (Extra Compact)",
                              },
                              { value: "200px", label: "200px (Compact)" },
                              { value: "240px", label: "240px" },
                              { value: "280px", label: "280px" },
                              { value: "320px", label: "320px (Default)" },
                              { value: "360px", label: "360px" },
                              { value: "400px", label: "400px" },
                              { value: "440px", label: "440px (Tall)" },
                              ...(![
                                "auto",
                                "180px",
                                "200px",
                                "240px",
                                "280px",
                                "320px",
                                "360px",
                                "400px",
                                "440px",
                              ].includes(catalogCardMaxHeight)
                                ? [
                                    {
                                      value: catalogCardMaxHeight,
                                      label: `${catalogCardMaxHeight} (Custom)`,
                                    },
                                  ]
                                : []),
                            ]}
                            minWidth={200}
                          />
                        </SettingsRow>

                        <SettingsRow
                          label="Catalog Title Font Size"
                          desc="Adjust the font size of media item titles below poster images."
                        >
                          <Dropdown
                            value={String(catalogTitleFontSize)}
                            onChange={handleCatalogTitleFontSizeChange}
                            options={[
                              { value: "11", label: "11px (Small)" },
                              { value: "12", label: "12px" },
                              { value: "13", label: "13px (Default)" },
                              { value: "14", label: "14px" },
                              { value: "15", label: "15px" },
                              { value: "16", label: "16px (Large)" },
                              { value: "18", label: "18px (Extra Large)" },
                              ...(![
                                "11",
                                "12",
                                "13",
                                "14",
                                "15",
                                "16",
                                "18",
                              ].includes(String(catalogTitleFontSize))
                                ? [
                                    {
                                      value: String(catalogTitleFontSize),
                                      label: `${catalogTitleFontSize}px (Custom)`,
                                    },
                                  ]
                                : []),
                            ]}
                            minWidth={200}
                          />
                        </SettingsRow>

                        <SettingsRow
                          label="Catalog Title Lines"
                          desc="Limit the maximum number of text lines shown for titles in the catalog."
                        >
                          <Dropdown
                            value={String(catalogTitleLines)}
                            onChange={handleCatalogTitleLinesChange}
                            options={[
                              { value: "1", label: "1 Line" },
                              { value: "2", label: "2 Lines (Default)" },
                              { value: "3", label: "3 Lines" },
                              { value: "4", label: "4 Lines" },
                            ]}
                            minWidth={200}
                          />
                        </SettingsRow>

                        <SettingsRow
                          label="BIG Discovery"
                          desc="Tries to shorten long titles and makes titles, the + button, and episode badges 2× the normal size"
                        >
                          <Switch
                            checked={Boolean(compactLongSeriesNames)}
                            onCheckedChange={handleCompactLongSeriesNamesChange}
                          />
                        </SettingsRow>

                        {/* Live Preview Box */}
                        <div className="catalog-preview-container">
                          <div className="catalog-preview-header">
                            <span className="catalog-preview-desc">
                              Visual preview of how catalog cards appear with
                              your current settings
                            </span>
                          </div>
                          <div
                            className="catalog-preview-grid"
                            style={{
                              gridTemplateColumns:
                                catalogColumns === "auto"
                                  ? "repeat(auto-fill, minmax(max(130px, calc((100% - 5 * 10px) / 6)), 1fr))"
                                  : `repeat(${catalogColumns}, 1fr)`,
                            }}
                          >
                            {PREVIEW_SAMPLE_CARDS.map((card) => (
                              <div
                                key={card.id}
                                className="catalog-preview-card"
                              >
                                <div
                                  className="catalog-preview-img-box"
                                  style={{
                                    maxHeight:
                                      catalogCardMaxHeight === "auto"
                                        ? undefined
                                        : catalogCardMaxHeight,
                                    height:
                                      catalogCardMaxHeight === "auto"
                                        ? undefined
                                        : catalogCardMaxHeight,
                                  }}
                                >
                                  <img
                                    src="/images/image-404.png"
                                    alt="Preview Poster"
                                    className="catalog-preview-img"
                                  />
                                </div>
                                <div className="catalog-preview-info">
                                  <div
                                    className="catalog-preview-title"
                                    style={{
                                      fontSize: `${catalogTitleFontSize}px`,
                                      WebkitLineClamp: catalogTitleLines,
                                      maxHeight: `calc(${catalogTitleFontSize * 1.4}px * ${catalogTitleLines})`,
                                    }}
                                  >
                                    {card.title}
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </>
                  )}

                  {activeTab === "behaviour" && (
                    /* Sidebar Menu Visibility */
                    <div className="settings-section glass-panel">
                      <h2 className="settings-section-title">
                        Sidebar Menu Visibility
                      </h2>
                      {[
                        {
                          id: "home",
                          label: "Home",
                          desc: "Show Home library tab in the sidebar.",
                        },
                        {
                          id: "discover",
                          label: "Discover",
                          desc: "Show Discover catalog tab in the sidebar.",
                        },
                        {
                          id: "filters",
                          label: "Filters",
                          desc: "Show Filters catalog tab in the sidebar.",
                        },
                        {
                          id: "downloads",
                          label: "Downloads",
                          desc: "Show Downloads queue tab in the sidebar.",
                        },
                        {
                          id: "schedule",
                          label: "Schedule",
                          desc: "Show Schedule & airing queue tab in the sidebar.",
                        },
                        {
                          id: "marketplace",
                          label: "Extensions",
                          desc: "Show Extensions marketplace tab in the sidebar.",
                        },
                        {
                          id: "watch-together",
                          label: "Watch Together",
                          desc: "Show Watch Together room button in the sidebar.",
                        },
                        {
                          id: "subgenerator",
                          label: "SubGenerator",
                          desc: "Show local subtitle generator tab (disabled by default).",
                        },
                        {
                          id: "logs",
                          label: "Logs",
                          desc: "Show application logs viewer tab (disabled by default).",
                        },
                      ].map((navItem) => {
                        const isVisible = !hiddenNavItems.includes(navItem.id);
                        return (
                          <SettingsRow
                            key={navItem.id}
                            label={navItem.label}
                            desc={navItem.desc}
                          >
                            <Switch
                              checked={isVisible}
                              onCheckedChange={(checked) => {
                                const nextHidden = checked
                                  ? hiddenNavItems.filter(
                                      (x) => x !== navItem.id,
                                    )
                                  : Array.from(
                                      new Set([...hiddenNavItems, navItem.id]),
                                    );
                                setHiddenNavItems(nextHidden);
                                if (navItem.id === "logs") {
                                  setDeveloperMode(
                                    !nextHidden.includes("logs"),
                                  );
                                } else if (navItem.id === "subgenerator") {
                                  setEnableSubGenerator(
                                    !nextHidden.includes("subgenerator"),
                                  );
                                }
                                window.dispatchEvent(
                                  new CustomEvent("strawverse-nav-visibility", {
                                    detail: nextHidden,
                                  }),
                                );
                                if (window.sharedStateAPI?.updateSetting) {
                                  window.sharedStateAPI
                                    .updateSetting("hiddenNavItems", nextHidden)
                                    .then(() => {
                                      setSettings((prev) =>
                                        prev
                                          ? {
                                              ...prev,
                                              hiddenNavItems: nextHidden,
                                            }
                                          : prev,
                                      );
                                    })
                                    .catch(() => {});
                                }
                              }}
                            />
                          </SettingsRow>
                        );
                      })}
                    </div>
                  )}

                  {activeTab === "appearance" && (
                    <div className="settings-section glass-panel">
                      <h2 className="settings-section-title">
                        Preset Themes &amp; Colors
                      </h2>

                      <SettingsRow
                        label="Glass Translucency"
                        desc="Slide from 0% (solid opaque panels) to 100% (full translucent Liquid Glass)."
                      >
                        <SnappedSlider
                          values={[0, 25, 50, 75, 100]}
                          value={glassTranslucency}
                          ariaLabel="Glass Translucency"
                          formatLabel={(v) => (v === 0 ? "Solid" : `${v}%`)}
                          onChange={(val) => {
                            setGlassTranslucency(val);
                            applyThemeVars({
                              themeBgColor,
                              themeTextColor,
                              glassTranslucency: val,
                            });
                            if (window.sharedStateAPI?.updateSetting) {
                              window.sharedStateAPI
                                .updateSetting("glassTranslucency", val)
                                .then(() => {
                                  setSettings((prev) =>
                                    prev
                                      ? { ...prev, glassTranslucency: val }
                                      : prev,
                                  );
                                })
                                .catch(() => {});
                            }
                          }}
                        />
                      </SettingsRow>

                      <div className="settings-preset-row-block">
                        <div className="settings-row-info">
                          <div className="settings-row-label">
                            Preset Themes
                          </div>
                          <div className="settings-row-hint">
                            Select a pre-designed dark theme to transform accent
                            highlights, secondary elements, sidebar icons, text,
                            and background.
                          </div>
                        </div>
                        <div className="theme-preset-grid">
                          {PRESET_THEMES.map((theme) => (
                            <button
                              key={theme.id}
                              type="button"
                              className={`theme-preset-card ${themePreset === theme.id ? "active" : ""}`}
                              onClick={() => handleSelectThemePreset(theme)}
                            >
                              <div className="theme-preset-swatches">
                                <span
                                  style={{ backgroundColor: theme.primary }}
                                  title="Primary Accent"
                                />
                                <span
                                  style={{ backgroundColor: theme.secondary }}
                                  title="Secondary Accent"
                                />
                                <span
                                  style={{
                                    backgroundColor: theme.sidebarActive,
                                  }}
                                  title="Sidebar Active"
                                />
                                <span
                                  style={{ backgroundColor: theme.text }}
                                  title="Text Color"
                                />
                                <span
                                  style={{ backgroundColor: theme.bg }}
                                  title="Background"
                                />
                              </div>
                              <span className="theme-preset-name">
                                {theme.name}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>

                      <SettingsRow
                        label="Primary Accent Color"
                        desc="Main highlight color used across buttons, active navigation, sliders, and badges."
                      >
                        <div className="color-picker-control">
                          <input
                            type="color"
                            value={themeAccentColor}
                            onChange={(e) =>
                              handleColorChange("primary", e.target.value)
                            }
                            className="settings-color-input"
                          />
                          <span className="color-code">{themeAccentColor}</span>
                        </div>
                      </SettingsRow>

                      <SettingsRow
                        label="Secondary Accent Color"
                        desc="Complementary color used for secondary tags, sub/dub indicators, and highlights."
                      >
                        <div className="color-picker-control">
                          <input
                            type="color"
                            value={themeSecondaryColor}
                            onChange={(e) =>
                              handleColorChange("secondary", e.target.value)
                            }
                            className="settings-color-input"
                          />
                          <span className="color-code">
                            {themeSecondaryColor}
                          </span>
                        </div>
                      </SettingsRow>

                      <SettingsRow
                        label="Sidebar Active Accent"
                        desc="Glowing highlight color for the active sidebar navigation item."
                      >
                        <div className="color-picker-control">
                          <input
                            type="color"
                            value={themeSidebarColor}
                            onChange={(e) =>
                              handleColorChange("sidebar", e.target.value)
                            }
                            className="settings-color-input"
                          />
                          <span className="color-code">
                            {themeSidebarColor}
                          </span>
                        </div>
                      </SettingsRow>

                      <SettingsRow
                        label="Main Text Color"
                        desc="Custom font color for application titles, labels, and text elements."
                      >
                        <div className="color-picker-control">
                          <input
                            type="color"
                            value={themeTextColor}
                            onChange={(e) =>
                              handleColorChange("text", e.target.value)
                            }
                            className="settings-color-input"
                          />
                          <span className="color-code">{themeTextColor}</span>
                        </div>
                      </SettingsRow>

                      <SettingsRow
                        label="App Background Color"
                        desc="Overall dark background color for the application window."
                      >
                        <div className="color-picker-control">
                          <input
                            type="color"
                            value={themeBgColor}
                            onChange={(e) =>
                              handleColorChange("bg", e.target.value)
                            }
                            className="settings-color-input"
                          />
                          <span className="color-code">{themeBgColor}</span>
                        </div>
                      </SettingsRow>

                      <div
                        className="settings-row-item"
                        style={{
                          justifyContent: "flex-end",
                          paddingTop: "8px",
                        }}
                      >
                        <button
                          type="button"
                          className="theme-reset-btn"
                          onClick={() =>
                            handleSelectThemePreset(PRESET_THEMES[0])
                          }
                          title="Reset Theme Colors"
                          aria-label="Reset Theme Colors"
                        >
                          <RefreshCw size={16} />
                        </button>
                      </div>

                      <AppIconRows />
                    </div>
                  )}
                  {activeTab === "general" && (
                    /* Storage & Cache */
                    <div className="settings-section glass-panel">
                      <h2 className="settings-section-title">
                        Storage & Cache
                      </h2>

                      <div className="settings-row-item">
                        <div className="settings-row-info">
                          <div className="settings-row-label">
                            Image Cache Size Limit
                          </div>
                          <div className="settings-row-hint">
                            Maximum storage space allowed for external poster
                            images. (Minimum 5 GB)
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
                          <div className="settings-row-label">
                            Current Cache Usage
                          </div>
                          <div className="settings-row-hint">
                            {cacheStats
                              ? `${((Number(cacheStats.sizeInBytes) || 0) / (1024 * 1024)).toFixed(1)} MB (${Number(cacheStats.filesCount) || 0} files)`
                              : "Calculating..."}
                          </div>
                        </div>
                        <div className="settings-row-control">
                          <Button
                            type="button"
                            variant="danger"
                            size="sm"
                            onClick={handleClearCache}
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
                      <SettingsRow
                        label="Save Log Files"
                        desc="Keep a log file per app session in a folder outside the app, useful for troubleshooting and sharing."
                      >
                        <Switch
                          checked={Boolean(externalLogEnabled)}
                          onCheckedChange={setExternalLogEnabled}
                        />
                      </SettingsRow>
                      {externalLogEnabled && (
                        <>
                          <SettingsRow
                            label="Kept Log Files"
                            desc="How many recent log files to keep (1–10, default 5). Older files are deleted automatically and the total is kept under 500 MB."
                          >
                            <Dropdown
                              value={String(maxLogFiles)}
                              onChange={(val) =>
                                setMaxLogFiles(parseInt(val, 10) || 5)
                              }
                              options={[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(
                                (n) => ({
                                  value: String(n),
                                  label: `${n} file${n > 1 ? "s" : ""}`,
                                }),
                              )}
                              minWidth={200}
                            />
                          </SettingsRow>
                          <SettingsRow
                            label="Log Folder"
                            desc="Where the log files are stored."
                          >
                            <input
                              type="text"
                              className="settings-text-input download-location-path"
                              value={logDirectory}
                              placeholder="Default log folder"
                              readOnly
                              title={logDirectory || "Default log folder"}
                            />
                          </SettingsRow>
                        </>
                      )}
                    </div>
                  )}
                  {activeTab === "about" && (
                    /* Community & Support */
                    <div className="settings-section glass-panel">
                      <h2 className="settings-section-title">
                        Community & Support
                      </h2>
                      <div className="settings-row-item">
                        <div className="settings-row-info">
                          <div className="settings-row-label">
                            Discord Community Server
                          </div>
                          <div className="settings-row-hint">
                            Join our Discord server to get help, request
                            features, and stay up to date.
                          </div>
                        </div>
                        <div className="settings-row-control">
                          <a
                            href="https://discord.gg/PzfUBgQ2gt"
                            onClick={(e) => {
                              e.preventDefault();
                              const targetUrl = "https://discord.gg/PzfUBgQ2gt";
                              if (
                                window.Capacitor &&
                                window.Capacitor.Plugins &&
                                window.Capacitor.Plugins.CloudflareBypass
                              ) {
                                window.Capacitor.Plugins.CloudflareBypass.openSystemBrowser(
                                  { url: targetUrl },
                                ).catch(() => {
                                  window.open(targetUrl, "_blank");
                                });
                              } else {
                                window.open(targetUrl, "_blank");
                              }
                            }}
                            target="_blank"
                            rel="noreferrer"
                            className="settings-connect-link u-style-76"
                          >
                            <DiscordIcon size={16} />
                            <span>Join Discord</span>
                          </a>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {activeTab === "anime" && (
                <div className="settings-column">
                  {/* Provider Settings */}
                  <div className="settings-section glass-panel">
                    <h2 className="settings-section-title">
                      Provider Settings
                    </h2>

                    <div className="settings-row-item">
                      <div className="settings-row-info">
                        <div className="settings-row-label">
                          Active Anime Provider
                        </div>
                        <div className="settings-row-hint">
                          Default scrapers used to search and stream anime
                          episodes.
                        </div>
                      </div>
                      <div className="settings-row-control">
                        <Dropdown
                          value={animeProvider || ""}
                          onChange={setAnimeProvider}
                          options={[
                            { value: "", label: "None selected" },
                            ...(settings?.providers?.Anime || []).map(
                              (name) => ({
                                value: name,
                                label: formatProviderLabel(
                                  name,
                                  settings?.providers?.Anime,
                                ),
                                icon: getProviderIcon(name, "Anime"),
                              }),
                            ),
                          ]}
                          minWidth={200}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Downloads & Media Server */}
                  <div className="settings-section glass-panel">
                    <h2 className="settings-section-title">
                      Downloads & Media Server
                    </h2>

                    <div className="settings-row-item">
                      <div className="settings-row-info">
                        <div className="settings-row-label">
                          Minimum Download Speed
                        </div>
                        <div className="settings-row-hint">
                          Automatically boost parallel connections and switch to
                          faster mirrors if download speed falls below this
                          floor.
                        </div>
                      </div>
                      <div className="settings-row-control">
                        <Dropdown
                          value={minDownloadSpeed}
                          onChange={setMinDownloadSpeed}
                          options={[
                            { value: "0", label: "Disabled" },
                            { value: "150 KB/s", label: "150 KB/s" },
                            { value: "300 KB/s", label: "300 KB/s (Default)" },
                            { value: "500 KB/s", label: "500 KB/s" },
                            { value: "1 MB/s", label: "1 MB/s" },
                            { value: "2 MB/s", label: "2 MB/s" },
                          ]}
                          minWidth={200}
                        />
                      </div>
                    </div>

                    <SettingsRow
                      label="Anime Download Location"
                      desc="Where new anime episodes are saved. Takes effect for new downloads. Custom paths download anime files directly inside without creating an extra Anime subfolder."
                    >
                      {isIOSApp() ? (
                        <span className="settings-row-hint">Files › StrawVerse</span>
                      ) : (
                        <div className="download-location-picker">
                          <input
                            type="text"
                            className="settings-text-input download-location-path"
                            value={animeDownloadLocation}
                            placeholder={
                              isMobileApp()
                                ? "Default (/StrawVerse/Anime)"
                                : "Default (Downloads/Anime)"
                            }
                            readOnly
                            title={
                              animeDownloadLocation ||
                              (isMobileApp()
                                ? "Default (/StrawVerse/Anime)"
                                : "Default (Downloads/Anime)")
                            }
                          />
                          <button
                            type="button"
                            className="settings-market-btn download-location-btn"
                            onClick={() => handleBrowseLocation("Anime")}
                            disabled={browsingFolder}
                          >
                            <FolderOpen size={14} />
                            {browsingFolder ? "Browsing..." : "Browse"}
                          </button>
                          {animeDownloadLocation && (
                            <button
                              type="button"
                              className="theme-reset-btn"
                              onClick={() => setAnimeDownloadLocation("")}
                              title="Reset to default Anime Downloads folder"
                              aria-label="Reset Anime download location"
                            >
                              <RotateCcw size={16} />
                            </button>
                          )}
                        </div>
                      )}
                    </SettingsRow>

                    <SettingsRow
                      label="Anime Download Naming"
                      desc="Format for downloaded anime video files. Plex / Jellyfin standard includes dynamic episode zero-padding (e.g. S01E0001 for 1000+ episode anime, S01E01 for standard series)."
                    >
                      <Dropdown
                        value={animeNamingScheme}
                        onChange={setAnimeNamingScheme}
                        options={[
                          {
                            value: "plex_jellyfin",
                            label: "Plex / Jellyfin Standard (Auto-padded)",
                          },
                          {
                            value: "default",
                            label: "Default / Compact (1Ep.mp4)",
                          },
                          {
                            value: "series_s_ep",
                            label: "Series S#EP# (One Piece S1EP1.mp4)",
                          },
                          {
                            value: "episode_only",
                            label: "Episode Only (Episode 01.mp4)",
                          },
                        ]}
                        minWidth={220}
                      />
                    </SettingsRow>

                    {!isMobileApp() && (
                      <SettingsRow
                        label="Jellyfin & Plex Compatibility"
                        desc="Automatically updates anime download file naming to Plex/Jellyfin format and generates .nfo metadata and poster.jpg for existing and new downloads. Disabling keeps existing NFO files."
                      >
                        <Switch
                          checked={Boolean(jellyfinCompatibility)}
                          onCheckedChange={(isEnabled) => {
                            setJellyfinCompatibility(isEnabled);
                            if (isEnabled) {
                              setAnimeNamingScheme("plex_jellyfin");
                            } else {
                              setAnimeNamingScheme("default");
                            }
                          }}
                        />
                      </SettingsRow>
                    )}

                    <div className="settings-row-item">
                      <div className="settings-row-info">
                        <div className="settings-row-label">
                          Media Server Integration (Jellyfin / Plex)
                        </div>
                        <div className="settings-row-hint">
                          Save episodes as "Show/Season 02/Show - S02E05
                          [1080p].mp4", align external subtitles, and
                          automatically generate .nfo metadata and poster
                          artwork for Jellyfin and Plex. Pick the season and
                          show folder on each show's page next to the download
                          buttons.
                        </div>
                      </div>
                      <div className="settings-row-control">
                        <Switch
                          checked={Boolean(mediaServerNaming)}
                          onCheckedChange={setMediaServerNaming}
                        />
                      </div>
                    </div>

                    <SettingsRow
                      label="Download All Button"
                      desc="Shows a Download All button on Anime and Movies & Series catalogs and search results. It queues every episode of every title in the current source (matching your search and filters), skips episodes you already have, and warns with a size estimate first, as this can reach several TB."
                    >
                      <Switch
                        checked={Boolean(enableDownloadAll)}
                        onCheckedChange={setEnableDownloadAll}
                      />
                    </SettingsRow>
                  </div>
                </div>
              )}

              {activeTab === "manga" && (
                <div className="settings-column">
                  {/* Provider Settings */}
                  <div className="settings-section glass-panel">
                    <h2 className="settings-section-title">
                      Provider Settings
                    </h2>

                    <div className="settings-row-item">
                      <div className="settings-row-info">
                        <div className="settings-row-label">
                          Active Manga Provider
                        </div>
                        <div className="settings-row-hint">
                          Default scrapers used to search and read manga
                          chapters.
                        </div>
                      </div>
                      <div className="settings-row-control">
                        <Dropdown
                          value={mangaProvider || ""}
                          onChange={setMangaProvider}
                          options={[
                            { value: "", label: "None selected" },
                            ...(settings?.providers?.Manga || []).map(
                              (name) => ({
                                value: name,
                                label: formatProviderLabel(
                                  name,
                                  settings?.providers?.Manga,
                                ),
                                icon: getProviderIcon(name, "Manga"),
                              }),
                            ),
                          ]}
                          minWidth={200}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Reader Settings */}
                  <div className="settings-section glass-panel">
                    <h2 className="settings-section-title">Reader Settings</h2>

                    <div className="settings-row-item">
                      <div className="settings-row-info">
                        <div className="settings-row-label">
                          Manga Reader Layout
                        </div>
                        <div className="settings-row-hint">
                          Choose how pages are laid out inside the manga reader.
                        </div>
                      </div>
                      <div className="settings-row-control">
                        <Dropdown
                          value={mangaReaderLayout}
                          onChange={setMangaReaderLayout}
                          options={[
                            {
                              value: "long-strip",
                              label: "Long Strip (Vertical Scroll)",
                            },
                            { value: "single", label: "Single Page" },
                            { value: "double", label: "Double Page" },
                          ]}
                          minWidth={200}
                        />
                      </div>
                    </div>

                    <SettingsRow
                      label="Manga Reader Width"
                      desc="Adjust the maximum page display width inside the manga reader."
                    >
                      <SnappedSlider
                        values={[
                          600, 700, 800, 900, 1000, 1100, 1200, 1400, 1600,
                        ]}
                        value={mangaReaderWidth}
                        ariaLabel="Manga Reader Width"
                        formatLabel={(v) => `${v}px`}
                        onChange={(val) => setMangaReaderWidth(val)}
                      />
                    </SettingsRow>

                    <SettingsRow
                      label="Auto-Scroll Speed"
                      desc="Default continuous vertical scrolling speed in Long Strip mode."
                    >
                      <SnappedSlider
                        values={[1, 2, 3, 4, 5, 6]}
                        value={mangaAutoScrollSpeed}
                        ariaLabel="Auto-Scroll Speed"
                        formatLabel={(v) => `${v}.0x`}
                        onChange={(val) => setMangaAutoScrollSpeed(val)}
                      />
                    </SettingsRow>

                    <div className="settings-row-item">
                      <div className="settings-row-info">
                        <div className="settings-row-label">
                          Auto Load Next Chapter
                        </div>
                        <div className="settings-row-hint">
                          Automatically fetch and display the next chapter when
                          scrolling to the end.
                        </div>
                      </div>
                      <div className="settings-row-control">
                        <Switch
                          checked={Boolean(autoLoadNextChapter)}
                          onCheckedChange={setAutoLoadNextChapter}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Downloads & Storage */}
                  <div className="settings-section glass-panel">
                    <h2 className="settings-section-title">
                      Downloads & Storage
                    </h2>

                    <SettingsRow
                      label="Manga Download Location"
                      desc="Where new manga chapters are saved (.cbz archives). Takes effect for new downloads. Custom paths download manga files directly inside without creating an extra Manga subfolder."
                    >
                      {isIOSApp() ? (
                        <span className="settings-row-hint">Files › StrawVerse</span>
                      ) : (
                        <div className="download-location-picker">
                          <input
                            type="text"
                            className="settings-text-input download-location-path"
                            value={mangaDownloadLocation}
                            placeholder={
                              isMobileApp()
                                ? "Default (/StrawVerse/Manga)"
                                : "Default (Downloads/Manga)"
                            }
                            readOnly
                            title={
                              mangaDownloadLocation ||
                              (isMobileApp()
                                ? "Default (/StrawVerse/Manga)"
                                : "Default (Downloads/Manga)")
                            }
                          />
                          <button
                            type="button"
                            className="settings-market-btn download-location-btn"
                            onClick={() => handleBrowseLocation("Manga")}
                            disabled={browsingFolder}
                          >
                            <FolderOpen size={14} />
                            {browsingFolder ? "Browsing..." : "Browse"}
                          </button>
                          {mangaDownloadLocation && (
                            <button
                              type="button"
                              className="theme-reset-btn"
                              onClick={() => setMangaDownloadLocation("")}
                              title="Reset to default Manga Downloads folder"
                              aria-label="Reset Manga download location"
                            >
                              <RotateCcw size={16} />
                            </button>
                          )}
                        </div>
                      )}
                    </SettingsRow>

                    <SettingsRow
                      label="Manga Download Naming"
                      desc="Naming format for downloaded manga chapter archives (.cbz files)."
                    >
                      <Dropdown
                        value={mangaNamingScheme}
                        onChange={setMangaNamingScheme}
                        options={[
                          {
                            value: "default",
                            label: "Default (Chapter 1052.cbz)",
                          },
                          {
                            value: "series_chapter",
                            label:
                              "Series - Chapter (One Piece - Chapter 1052.cbz)",
                          },
                          { value: "short", label: "Short (Ch. 1052.cbz)" },
                        ]}
                        minWidth={220}
                      />
                    </SettingsRow>
                  </div>
                </div>
              )}

              {activeTab === "movies" && (
                <div className="settings-column">
                  {/* Provider Settings */}
                  <div className="settings-section glass-panel">
                    <h2 className="settings-section-title">
                      Provider Settings
                    </h2>

                    <div className="settings-row-item">
                      <div className="settings-row-info">
                        <div className="settings-row-label">
                          Active Movies & Series Provider
                        </div>
                        <div className="settings-row-hint">
                          Default scraper used to browse, search, and stream
                          movies and TV series.
                        </div>
                      </div>
                      <div className="settings-row-control">
                        <Dropdown
                          value={moviesProvider || ""}
                          onChange={setMoviesProvider}
                          options={[
                            { value: "", label: "None selected" },
                            ...(settings?.providers?.Movies || []).map(
                              (name) => ({
                                value: name,
                                label: formatProviderLabel(
                                  name,
                                  settings?.providers?.Movies,
                                ),
                                icon: getProviderIcon(name, "Movies"),
                              }),
                            ),
                          ]}
                          minWidth={200}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Downloads & Storage */}
                  <div className="settings-section glass-panel">
                    <h2 className="settings-section-title">
                      Downloads & Storage
                    </h2>

                    <SettingsRow
                      label="Movies & Series Download Location"
                      desc="Where downloaded movies and series are saved. Custom paths download video files directly inside without creating an extra MoviesSeries subfolder."
                    >
                      {isIOSApp() ? (
                        <span className="settings-row-hint">Files › StrawVerse</span>
                      ) : (
                        <div className="download-location-picker">
                          <input
                            type="text"
                            className="settings-text-input download-location-path"
                            value={moviesDownloadLocation}
                            placeholder={
                              isMobileApp()
                                ? "Default (/StrawVerse/MoviesSeries)"
                                : "Default (Downloads/MoviesSeries)"
                            }
                            readOnly
                            title={
                              moviesDownloadLocation ||
                              (isMobileApp()
                                ? "Default (/StrawVerse/MoviesSeries)"
                                : "Default (Downloads/MoviesSeries)")
                            }
                          />
                          <button
                            type="button"
                            className="settings-market-btn download-location-btn"
                            onClick={() => handleBrowseLocation("Movies")}
                            disabled={browsingFolder}
                          >
                            <FolderOpen size={14} />
                            {browsingFolder ? "Browsing..." : "Browse"}
                          </button>
                          {moviesDownloadLocation && (
                            <button
                              type="button"
                              className="theme-reset-btn"
                              onClick={() => setMoviesDownloadLocation("")}
                              title="Reset to default Movies & Series Downloads folder"
                              aria-label="Reset Movies & Series download location"
                            >
                              <RotateCcw size={16} />
                            </button>
                          )}
                        </div>
                      )}
                    </SettingsRow>

                    <SettingsRow
                      label="Video Download Naming Scheme"
                      desc="Naming scheme for downloaded movie and series video files. Single movies are saved as Title.mp4 (or Title (Year) with Plex/Jellyfin)."
                    >
                      <Dropdown
                        value={moviesNamingScheme}
                        onChange={setMoviesNamingScheme}
                        options={[
                          {
                            value: "default",
                            label: "Default (Title.mp4 / Title - 01.mp4)",
                          },
                          {
                            value: "title_s01e01",
                            label:
                              "Plex / Jellyfin (Title.mp4 / Title - S01E01.mp4)",
                          },
                          {
                            value: "title_ep",
                            label:
                              "Standard (Title.mp4 / Title - Episode 1.mp4)",
                          },
                          {
                            value: "title_only",
                            label: "Title Only (Title.mp4)",
                          },
                        ]}
                        minWidth={240}
                      />
                    </SettingsRow>

                    <div className="settings-row-item">
                      <div className="settings-row-info">
                        <div className="settings-row-label">
                          Minimum Download Speed
                        </div>
                        <div className="settings-row-hint">
                          Automatically boost parallel connections and switch to
                          faster mirrors if download speed falls below this
                          floor.
                        </div>
                      </div>
                      <div className="settings-row-control">
                        <Dropdown
                          value={minDownloadSpeed}
                          onChange={setMinDownloadSpeed}
                          options={[
                            { value: "0", label: "Disabled" },
                            { value: "150 KB/s", label: "150 KB/s" },
                            { value: "300 KB/s", label: "300 KB/s (Default)" },
                            { value: "500 KB/s", label: "500 KB/s" },
                            { value: "1 MB/s", label: "1 MB/s" },
                            { value: "2 MB/s", label: "2 MB/s" },
                          ]}
                          minWidth={200}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "player" && (
                <div className="settings-column">
                  {/* Playback & Streaming */}
                  <div className="settings-section glass-panel">
                    <h2 className="settings-section-title">
                      Playback & Streaming
                    </h2>

                    <SettingsRow
                      label="Hide Casting"
                      desc="Hide Cast to TV buttons on media and episode lists."
                    >
                      <Switch
                        checked={!enableCast}
                        onCheckedChange={(checked) => setEnableCast(!checked)}
                      />
                    </SettingsRow>

                    <div className="settings-row-item">
                      <div className="settings-row-info">
                        <div className="settings-row-label">
                          Preferred Quality
                        </div>
                        <div className="settings-row-hint">
                          Streaming and downloading resolution defaults.
                        </div>
                      </div>
                      <div className="settings-row-control">
                        <Dropdown
                          value={quality}
                          onChange={setQuality}
                          options={[
                            { value: "1080p", label: "1080p (Full HD)" },
                            { value: "720p", label: "720p (HD)" },
                            { value: "480p", label: "480p (SD)" },
                            { value: "360p", label: "360p (Data Saver)" },
                          ]}
                          minWidth={200}
                        />
                      </div>
                    </div>

                    <SettingsRow
                      label="Default Playback Speed"
                      desc="Default playback speed when launching video player (MPV / Android)."
                    >
                      <Dropdown
                        value={String(playerSpeed)}
                        onChange={(val) => setPlayerSpeed(parseFloat(val))}
                        options={[
                          { value: "0.5", label: "0.5x" },
                          { value: "0.75", label: "0.75x" },
                          { value: "1", label: "1.0x (Normal)" },
                          { value: "1.25", label: "1.25x" },
                          { value: "1.5", label: "1.5x" },
                          { value: "1.75", label: "1.75x" },
                          { value: "2", label: "2.0x" },
                          { value: "2.5", label: "2.5x" },
                        ]}
                        minWidth={200}
                      />
                    </SettingsRow>

                    <div className="settings-row-item">
                      <div className="settings-row-info">
                        <div className="settings-row-label">
                          Auto-Skip Intro & Outro
                        </div>
                        <div className="settings-row-hint">
                          Automatically skip intro and outro segments during
                          playback when detected.
                        </div>
                      </div>
                      <div className="settings-row-control">
                        <Switch
                          checked={Boolean(autoSkipIntro)}
                          onCheckedChange={setAutoSkipIntro}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Subtitles & Audio */}
                  <div className="settings-section glass-panel">
                    <h2 className="settings-section-title">
                      Subtitles & Audio
                    </h2>

                    <div
                      className="settings-row-item vertical-layout"
                      style={{
                        flexDirection: "column",
                        alignItems: "flex-start",
                        padding: "16px 0",
                        borderBottom: "1px solid rgba(255, 255, 255, 0.05)",
                      }}
                    >
                      <div
                        className="settings-row-info"
                        style={{ marginBottom: "12px" }}
                      >
                        <div className="settings-row-label">
                          Preferred Subtitle Languages
                        </div>
                        <div className="settings-row-hint">
                          Select which subtitle languages to load in player and
                          download during batch downloads. Deselect all to
                          disable automatic subtitle downloads. (English
                          selected by default)
                        </div>
                      </div>
                      <div
                        className="settings-lang-actions"
                        style={{
                          display: "flex",
                          gap: "8px",
                          marginBottom: "12px",
                        }}
                      >
                        <Button
                          type="button"
                          variant="accent"
                          size="sm"
                          onClick={() =>
                            setPreferredSubtitleLanguages(
                              ALL_SUBTITLE_LANGUAGES,
                            )
                          }
                        >
                          Select All
                        </Button>
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          onClick={() => setPreferredSubtitleLanguages([])}
                        >
                          Deselect All
                        </Button>
                      </div>
                      <div
                        className="settings-lang-pills"
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          gap: "8px",
                          width: "100%",
                        }}
                      >
                        {ALL_SUBTITLE_LANGUAGES.map((lang) => {
                          const isSelected =
                            preferredSubtitleLanguages.includes(lang);
                          return (
                            <Button
                              key={lang}
                              type="button"
                              variant={isSelected ? "accent" : "glass"}
                              size="sm"
                              onClick={() => {
                                if (isSelected) {
                                  setPreferredSubtitleLanguages(
                                    preferredSubtitleLanguages.filter(
                                      (l) => l !== lang,
                                    ),
                                  );
                                } else {
                                  setPreferredSubtitleLanguages([
                                    ...preferredSubtitleLanguages,
                                    lang,
                                  ]);
                                }
                              }}
                            >
                              {isSelected ? (
                                <Check
                                  size={12}
                                  style={{
                                    display: "inline-block",
                                    verticalAlign: "-1px",
                                    marginRight: "3px",
                                  }}
                                />
                              ) : (
                                "+ "
                              )}
                              {lang}
                            </Button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="settings-row-item">
                      <div className="settings-row-info">
                        <div className="settings-row-label">Dub Language</div>
                        <div className="settings-row-hint">
                          For extensions that offer several dubs: the language
                          to play and download. You can change it per episode on
                          the episode page.
                        </div>
                      </div>
                      <div className="settings-row-control">
                        <Dropdown
                          value={dubLanguage}
                          onChange={setDubLanguage}
                          options={DUB_LANGUAGE_OPTIONS}
                          minWidth={160}
                        />
                      </div>
                    </div>

                    <div className="settings-row-item">
                      <div className="settings-row-info">
                        <div className="settings-row-label">
                          Dub Language Fallback
                        </div>
                        <div className="settings-row-hint">
                          Tried in this order when an episode is not available
                          in your dub language. With none of them, the episode
                          does not play in another language.
                        </div>
                      </div>
                      <div
                        className="settings-row-control"
                        style={{ display: "flex", gap: "8px" }}
                      >
                        {[0, 1].map((i) => (
                          <Dropdown
                            key={i}
                            value={dubFallback[i] || ""}
                            onChange={(value) => {
                              const next = [dubFallback[0] || "", dubFallback[1] || ""];
                              next[i] = value;
                              // Empty slots are kept so the other stays put (the backend skips them)
                              setDubFallback(next);
                            }}
                            options={DUB_LANGUAGE_OPTIONS}
                            minWidth={130}
                          />
                        ))}
                      </div>
                    </div>

                    <div className="settings-row-item">
                      <div className="settings-row-info">
                        <div className="settings-row-label">
                          Subtitle Format
                        </div>
                        <div className="settings-row-hint">
                          Subtitle file format used for download and merge
                          operations.
                        </div>
                      </div>
                      <div className="settings-row-control">
                        <Dropdown
                          value={subtitleFormat}
                          onChange={setSubtitleFormat}
                          options={[
                            { value: "srt", label: "SubRip (.srt)" },
                            { value: "vtt", label: "WebVTT (.vtt)" },
                            {
                              value: "ass",
                              label: "Advanced SubStation (.ass)",
                            },
                          ]}
                          minWidth={200}
                        />
                      </div>
                    </div>

                    <div className="settings-row-item">
                      <div className="settings-row-info">
                        <div className="settings-row-label">
                          Merge Soft Subtitles
                        </div>
                        <div className="settings-row-hint">
                          Automatically merge downloaded subtitles into the
                          video file container using FFmpeg.
                        </div>
                      </div>
                      <div className="settings-row-control">
                        <Switch
                          checked={Boolean(mergeSubtitles)}
                          onCheckedChange={setMergeSubtitles}
                        />
                      </div>
                    </div>

                    {window.subgenAPI && (
                      <div className="settings-row-item">
                        <div className="settings-row-info">
                          <div className="settings-row-label">
                            Enable SubGenerator (Local Subtitles)
                          </div>
                          <div className="settings-row-hint">
                            Optional local Whisper subtitle generation when
                            source subtitles are unavailable (disabled by
                            default).
                          </div>
                        </div>
                        <div className="settings-row-control">
                          <Switch
                            checked={Boolean(enableSubGenerator)}
                            onCheckedChange={(checked) => {
                              setEnableSubGenerator(checked);
                              const nextHidden = checked
                                ? hiddenNavItems.filter(
                                    (x) => x !== "subgenerator",
                                  )
                                : Array.from(
                                    new Set([
                                      ...hiddenNavItems,
                                      "subgenerator",
                                    ]),
                                  );
                              setHiddenNavItems(nextHidden);
                              window.dispatchEvent(
                                new CustomEvent("strawverse-nav-visibility", {
                                  detail: nextHidden,
                                }),
                              );
                              if (window.sharedStateAPI?.updateSetting) {
                                window.sharedStateAPI
                                  .updateSetting("hiddenNavItems", nextHidden)
                                  .catch(() => {});
                              }
                            }}
                          />
                        </div>
                      </div>
                    )}

                    {enableSubGenerator && window.subgenAPI && (
                      <div
                        id="subtitle-providers"
                        className="settings-row-item"
                      >
                        <div className="settings-row-info">
                          <div className="settings-row-label">
                            Subtitle Provider Priority
                          </div>
                          <div className="settings-row-hint">
                            Providers are tried in this order for each download.
                            LocalInference runs on this computer and is set up
                            in the SubGenerator tab.
                          </div>
                        </div>
                        <div className="settings-row-control">
                          <Dropdown
                            value={subtitleProviders}
                            onChange={setSubtitleProviders}
                            options={[
                              {
                                value: "SourceSubtitles,LocalInference",
                                label: "Source > LocalInference",
                              },
                              {
                                value: "LocalInference,SourceSubtitles",
                                label: "LocalInference > Source",
                              },
                              {
                                value: DEFAULT_SUBTITLE_PROVIDERS,
                                label: "Source only",
                              },
                            ]}
                            minWidth={200}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Subtitle Appearance & Customization */}
                  <div
                    id="subtitle-customization"
                    className="settings-section glass-panel"
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        marginBottom: "16px",
                      }}
                    >
                      <h2
                        className="settings-section-title"
                        style={{ margin: 0 }}
                      >
                        Subtitle Customization & Appearance
                      </h2>
                      <button
                        type="button"
                        className="theme-reset-btn"
                        onClick={handleRestoreSubtitleDefaults}
                        title="Restore Subtitle Defaults"
                        aria-label="Restore Subtitle Defaults"
                      >
                        <RefreshCw size={16} />
                      </button>
                    </div>

                    <SettingsRow
                      label="Subtitle Font Size"
                      desc="Adjust font size of subtitles in video player."
                    >
                      <Dropdown
                        value={String(subFontSize)}
                        onChange={(val) => setSubFontSize(parseInt(val, 10))}
                        options={[
                          { value: "28", label: "28px (Small)" },
                          { value: "34", label: "34px" },
                          { value: "40", label: "40px" },
                          { value: "46", label: "46px (Default)" },
                          { value: "52", label: "52px" },
                          { value: "58", label: "58px (Large)" },
                          { value: "66", label: "66px (Extra Large)" },
                          ...(![
                            "28",
                            "34",
                            "40",
                            "46",
                            "52",
                            "58",
                            "66",
                          ].includes(String(subFontSize))
                            ? [
                                {
                                  value: String(subFontSize),
                                  label: `${subFontSize}px (Custom)`,
                                },
                              ]
                            : []),
                        ]}
                        minWidth={200}
                      />
                    </SettingsRow>

                    <SettingsRow
                      label="Subtitle Text Color"
                      desc="Color of subtitle text characters."
                    >
                      <div className="color-picker-control">
                        <input
                          type="color"
                          value={
                            subColor.startsWith("#") ? subColor : "#FFFFFF"
                          }
                          onChange={(e) => setSubColor(e.target.value)}
                          className="settings-color-input"
                        />
                        <span className="color-code">{subColor}</span>
                      </div>
                    </SettingsRow>

                    <SettingsRow
                      label="Outline / Border Color"
                      desc="Outline border color around text characters (prevents text fading into white video frames)."
                    >
                      <div className="color-picker-control">
                        <input
                          type="color"
                          value={
                            subBorderColor.startsWith("#")
                              ? subBorderColor
                              : "#000000"
                          }
                          onChange={(e) => setSubBorderColor(e.target.value)}
                          className="settings-color-input"
                        />
                        <span className="color-code">{subBorderColor}</span>
                      </div>
                    </SettingsRow>

                    <SettingsRow
                      label="Outline / Border Thickness"
                      desc="Thickness of outline border around subtitle text."
                    >
                      <Dropdown
                        value={String(subBorderSize)}
                        onChange={(val) => setSubBorderSize(parseFloat(val))}
                        options={[
                          { value: "0", label: "0px (None)" },
                          { value: "1", label: "1.0px (Thin)" },
                          { value: "2", label: "2.0px" },
                          { value: "3", label: "3.0px (Default)" },
                          { value: "4", label: "4.0px" },
                          { value: "5", label: "5.0px (Thick)" },
                          { value: "6", label: "6.0px (Heavy)" },
                          ...(!["0", "1", "2", "3", "4", "5", "6"].includes(
                            String(subBorderSize),
                          )
                            ? [
                                {
                                  value: String(subBorderSize),
                                  label: `${subBorderSize}px (Custom)`,
                                },
                              ]
                            : []),
                        ]}
                        minWidth={200}
                      />
                    </SettingsRow>

                    <SettingsRow
                      label="Subtitle Background Box"
                      desc="Background fill behind subtitle text."
                    >
                      <SnappedSlider
                        values={[
                          "transparent",
                          "rgba(0, 0, 0, 0.5)",
                          "#000000",
                        ]}
                        value={subBgColor}
                        ariaLabel="Subtitle Background Box"
                        formatLabel={(v) =>
                          v === "transparent"
                            ? "None"
                            : v === "#000000"
                              ? "Solid"
                              : "50%"
                        }
                        onChange={(val) => setSubBgColor(val)}
                      />
                    </SettingsRow>

                    {/* Subtitle Live Preview */}
                    <div
                      className="catalog-preview-container"
                      style={{ marginTop: "16px" }}
                    >
                      <div className="catalog-preview-header">
                        Live Subtitle Appearance Preview
                      </div>
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(3, 1fr)",
                          gap: "12px",
                          marginTop: "8px",
                        }}
                      >
                        {[
                          { label: "Dark Scene", bg: "#111827" },
                          { label: "Medium Scene", bg: "#4b5563" },
                          { label: "White Scene", bg: "#ffffff" },
                        ].map((scene) => (
                          <div
                            key={scene.label}
                            style={{
                              height: "120px",
                              backgroundColor: scene.bg,
                              borderRadius: "8px",
                              border: "1px solid rgba(255, 255, 255, 0.1)",
                              display: "flex",
                              flexDirection: "column",
                              justifyContent: "space-between",
                              alignItems: "center",
                              padding: "8px",
                              position: "relative",
                              overflow: "hidden",
                            }}
                          >
                            <span
                              style={{
                                alignSelf: "flex-start",
                                fontSize: "11px",
                                fontWeight: "600",
                                color:
                                  scene.bg === "#ffffff"
                                    ? "#111827"
                                    : "#e5e7eb",
                                opacity: 0.7,
                              }}
                            >
                              {scene.label}
                            </span>
                            <div
                              style={{
                                display: "inline-block",
                                maxWidth: "92%",
                                textAlign: "center",
                                fontSize: `${Math.max(13, Math.min(20, subFontSize * 0.42))}px`,
                                fontWeight: "700",
                                fontFamily:
                                  '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
                                color: subColor,
                                backgroundColor:
                                  subBgColor === "transparent"
                                    ? "transparent"
                                    : subBgColor,
                                padding:
                                  subBgColor === "transparent"
                                    ? "2px 4px"
                                    : "4px 10px",
                                borderRadius: "4px",
                                paintOrder: "stroke fill",
                                WebkitPaintOrder: "stroke fill",
                                WebkitTextStroke:
                                  subBorderSize > 0
                                    ? `${Math.min(subBorderSize * 0.5, 1.8)}px ${subBorderColor}`
                                    : "none",
                                textShadow:
                                  subBorderSize > 0
                                    ? `-1px -1px 0 ${subBorderColor}, 1px -1px 0 ${subBorderColor}, -1px 1px 0 ${subBorderColor}, 1px 1px 0 ${subBorderColor}, 0 2px 4px rgba(0, 0, 0, 0.8)`
                                    : "0 2px 4px rgba(0, 0, 0, 0.8)",
                                marginBottom: "8px",
                                lineHeight: "1.25",
                                letterSpacing: "0.02em",
                              }}
                            >
                              Subtitle Preview Text
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Video Engine & FFmpeg: iOS has no FFmpeg (the JS remuxer writes MP4) and no Cast */}
                  {(() => {
                    if (isIOSApp()) return null;
                    const isAndroidFfmpeg =
                      isMobileApp() ||
                      ffmpegDiagnostics?.platform === "android";
                    const detectedEncoders = new Set(
                      ffmpegDiagnostics?.encoders?.detected || [],
                    );
                    const encoderChoices = [
                      { value: "auto", label: "Auto (Best Available)" },
                      { value: "videotoolbox", label: "Apple VideoToolbox" },
                      { value: "nvenc", label: "NVIDIA NVENC" },
                      { value: "qsv", label: "Intel QuickSync (QSV)" },
                      { value: "amf", label: "AMD AMF" },
                      { value: "vaapi", label: "Linux VA-API" },
                      { value: "software", label: "Software (libx264)" },
                    ].map((opt) => ({
                      value: opt.value,
                      label:
                        opt.value !== "auto" && detectedEncoders.has(opt.value)
                          ? `${opt.label} (Detected)`
                          : opt.label,
                    }));

                    return (
                      <div className="settings-section glass-panel">
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: "12px",
                            marginBottom: "16px",
                          }}
                        >
                          <h2
                            className="settings-section-title"
                            style={{ margin: 0 }}
                          >
                            Video Engine &amp; FFmpeg
                          </h2>
                          <button
                            type="button"
                            className="settings-market-btn"
                            style={{ marginTop: 0 }}
                            onClick={() => handleRecheckFfmpeg()}
                            disabled={ffmpegDiagLoading}
                          >
                            {ffmpegDiagLoading ? (
                              <Loader2 size={14} className="spin" />
                            ) : (
                              <RefreshCw size={14} />
                            )}
                            <span>
                              {ffmpegDiagLoading ? "Checking..." : "Recheck"}
                            </span>
                          </button>
                        </div>

                        <SettingsRow
                          label="Engine Diagnostics"
                          desc={
                            ffmpegDiagnostics
                              ? ffmpegDiagnostics.available
                                ? `FFmpeg ${ffmpegDiagnostics.version || "detected"} (${ffmpegDiagnostics.source}) · Active Cast Encoder: ${ffmpegDiagnostics.encoders?.active || "software"} · Path: ${ffmpegDiagnostics.path || "auto"}`
                                : ffmpegDiagnostics.error ||
                                  "FFmpeg binary unavailable"
                              : ffmpegDiagLoading
                                ? "Probing FFmpeg binary and hardware encoders..."
                                : "Diagnostics unavailable"
                          }
                        >
                          <span
                            style={{
                              fontSize: "12px",
                              fontWeight: 600,
                              padding: "4px 10px",
                              borderRadius: "999px",
                              background: ffmpegDiagnostics?.available
                                ? "rgba(34, 197, 94, 0.16)"
                                : "rgba(239, 68, 68, 0.16)",
                              color: ffmpegDiagnostics?.available
                                ? "#4ade80"
                                : "#f87171",
                            }}
                          >
                            {ffmpegDiagnostics?.available
                              ? `Ready (${ffmpegDiagnostics.encoders?.active || "software"})`
                              : "Unavailable"}
                          </span>
                        </SettingsRow>

                        <SettingsRow
                          label="Download Container"
                          desc="MP4 maximizes player compatibility (with faststart). Matroska (MKV) preserves native ASS/VTT subtitle styling."
                        >
                          <Dropdown
                            value={downloadContainer}
                            onChange={setDownloadContainer}
                            options={[
                              { value: "mp4", label: "MP4 (.mp4) — Default" },
                              {
                                value: "mkv",
                                label: "Matroska (.mkv) — Native Subs",
                              },
                            ]}
                            minWidth={220}
                          />
                        </SettingsRow>

                        <SettingsRow
                          label="Remux Concurrency"
                          desc={
                            isAndroidFfmpeg
                              ? "Locked to 1 concurrent remux job on Android to preserve battery and memory."
                              : "Maximum concurrent FFmpeg remux jobs when merging downloaded segments."
                          }
                        >
                          {isAndroidFfmpeg ? (
                            <span style={{ fontSize: "13px", opacity: 0.8 }}>
                              1 job (Android fixed)
                            </span>
                          ) : (
                            <Dropdown
                              value={String(remuxConcurrency)}
                              onChange={(val) =>
                                setRemuxConcurrency(
                                  parseInt(val, 10) === 2 ? 2 : 1,
                                )
                              }
                              options={[
                                { value: "1", label: "1 job (Default)" },
                                { value: "2", label: "2 jobs (Faster batch)" },
                              ]}
                              minWidth={200}
                            />
                          )}
                        </SettingsRow>

                        <SettingsRow
                          label="Cast Hardware Encoder"
                          desc="Preferred H.264 encoder for live Cast subtitle burn-in. Automatically falls back to software if unavailable."
                        >
                          <Dropdown
                            value={castHwEncoder}
                            onChange={setCastHwEncoder}
                            options={encoderChoices}
                            minWidth={220}
                          />
                        </SettingsRow>

                        {!isAndroidFfmpeg && (
                          <SettingsRow
                            label="Custom FFmpeg Binary Path"
                            desc="Optional absolute path to a custom Desktop FFmpeg executable. Leave empty to use bundled/system FFmpeg."
                          >
                            <div
                              style={{
                                display: "flex",
                                flexDirection: "column",
                                alignItems: "flex-end",
                                gap: "6px",
                                width: "100%",
                              }}
                            >
                              <div
                                style={{
                                  display: "flex",
                                  gap: "8px",
                                  alignItems: "center",
                                  flexWrap: "wrap",
                                  justifyContent: "flex-end",
                                }}
                              >
                                <input
                                  type="text"
                                  className="settings-text-input"
                                  style={{ minWidth: "240px" }}
                                  value={ffmpegCustomPathInput}
                                  onChange={(e) => {
                                    setFfmpegCustomPathInput(e.target.value);
                                    if (ffmpegDiagError) setFfmpegDiagError("");
                                  }}
                                  placeholder="/path/to/ffmpeg (optional)"
                                  aria-label="Custom FFmpeg Binary Path"
                                />
                                <button
                                  type="button"
                                  className="settings-market-btn"
                                  style={{ marginTop: 0 }}
                                  onClick={handleApplyCustomFfmpegPath}
                                  disabled={ffmpegDiagLoading}
                                >
                                  Test &amp; Save
                                </button>
                                {ffmpegCustomPath && (
                                  <button
                                    type="button"
                                    className="settings-logout-btn"
                                    style={{ marginTop: 0 }}
                                    onClick={handleClearCustomFfmpegPath}
                                    disabled={ffmpegDiagLoading}
                                  >
                                    <Trash2 size={14} />
                                    <span>Clear</span>
                                  </button>
                                )}
                              </div>
                              {ffmpegDiagError && (
                                <span
                                  style={{ color: "#f87171", fontSize: "12px" }}
                                >
                                  {ffmpegDiagError}
                                </span>
                              )}
                            </div>
                          </SettingsRow>
                        )}
                      </div>
                    );
                  })()}
                </div>
              )}
              {activeTab === "history" && (
                <div className="u-style-83">
                  {/* Unified Tracker Integrations (MAL, AniList, MangaBaka) */}
                  <TrackerSyncCards
                    malLoggedIn={malLoggedIn}
                    malAuthUrl={url}
                    onMalLogout={handleMalLogout}
                  />
                  {/* Instant Cross-Device Cloud Sync */}
                  <CloudSyncCard />
                  {statsLoading ? (
                    <div className="settings-loading-center">
                      <Loader2 size={32} className="spin" />
                      <p>Loading history data...</p>
                    </div>
                  ) : (
                    <>
                      {/* Stats Dashboard Grid */}
                      <div className="settings-stats-grid">
                        <div className="settings-stat-card glass-panel">
                          <span className="settings-stat-card-title">
                            Anime Watch Time
                          </span>
                          <h3 className="settings-stat-card-val">
                            {stats?.animeWatchHours ?? stats?.watchHours ?? 0}{" "}
                            <span className="settings-stat-unit">hrs</span>
                          </h3>
                          <p className="settings-stat-card-sub">
                            {stats?.completedAnimeEpisodes ??
                              stats?.completedEpisodes ??
                              0}{" "}
                            episodes watched ({stats?.distinctAnime || 0} Anime)
                          </p>
                        </div>
                        <div className="settings-stat-card glass-panel">
                          <span className="settings-stat-card-title">
                            Movies & Series Watch Time
                          </span>
                          <h3 className="settings-stat-card-val">
                            {stats?.movieWatchHours ?? 0}{" "}
                            <span className="settings-stat-unit">hrs</span>
                          </h3>
                          <p className="settings-stat-card-sub">
                            {stats?.completedMovieEpisodes ?? 0} episodes /
                            movies watched (
                            {stats?.distinctMoviesWatched ??
                              stats?.distinctMovies ??
                              0}{" "}
                            Movies & Series)
                          </p>
                        </div>
                        <div className="settings-stat-card glass-panel">
                          <span className="settings-stat-card-title">
                            Total Read Time
                          </span>
                          <h3 className="settings-stat-card-val">
                            {stats?.readHours || 0}{" "}
                            <span className="settings-stat-unit">hrs</span>
                          </h3>
                          <p className="settings-stat-card-sub">
                            {stats?.completedChapters || 0} chapters completed (
                            {stats?.distinctManga || 0} Manga)
                          </p>
                        </div>
                      </div>

                      {/* History Timeline */}
                      <div className="settings-panel glass-panel">
                        <div className="u-style-84">
                          <div className="u-style-85">
                            <h2 className="settings-panel-title u-style-86">
                              Recent Activity History
                            </h2>

                            {/* Segmented Toggle Control */}
                            <div className="segmented-toggle-wrapper">
                              {["All", "Anime", "Manga", "Movies"].map((t) => (
                                <button
                                  key={t}
                                  type="button"
                                  onClick={() => setHistoryFilter(t)}
                                  className={`segmented-toggle-btn ${historyFilter === t ? "active" : ""}`}
                                >
                                  {t === "Movies" ? "Movies & Series" : t}
                                </button>
                              ))}
                            </div>
                          </div>

                          {historyList.length > 0 && (
                            <button
                              type="button"
                              onClick={handleClearHistory}
                              className="settings-clear-history-btn u-style-88"
                            >
                              Clear History
                            </button>
                          )}
                        </div>
                        {(() => {
                          const filteredHistory = historyList.filter((item) => {
                            if (historyFilter === "All") return true;
                            return item.type === historyFilter;
                          });

                          if (filteredHistory.length === 0) {
                            return (
                              <p className="u-style-89">
                                {historyFilter === "All"
                                  ? "No history records found yet. Go watch some anime or read some manga!"
                                  : `No ${historyFilter.toLowerCase()} history records found.`}
                              </p>
                            );
                          }

                          return (
                            <div className="settings-history-list-container">
                              {filteredHistory.map((item, idx) => {
                                const formattedTime =
                                  item.time_spent > 3600
                                    ? `${(item.time_spent / 3600).toFixed(1)} hours`
                                    : item.time_spent > 60
                                      ? `${Math.round(item.time_spent / 60)} minutes`
                                      : `${Math.round(item.time_spent)} seconds`;

                                const formattedDate = new Date(
                                  item.date,
                                ).toLocaleString([], {
                                  month: "short",
                                  day: "numeric",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                });

                                return (
                                  <div
                                    key={idx}
                                    className="settings-history-item clickable"
                                    onClick={() => {
                                      if (onSelectMedia && item.media_id) {
                                        onSelectMedia(
                                          item.media_id,
                                          item.type,
                                          item.provider || "local",
                                          "Back to Settings",
                                        );
                                      }
                                    }}
                                  >
                                    <div className="settings-history-item-left">
                                      <span
                                        className={`settings-history-type-badge ${item.type === "Anime" ? "" : item.type === "Movies" ? "movies" : "manga"}`}
                                      >
                                        {item.type}
                                      </span>
                                      <div className="u-style-90">
                                        <div className="u-style-91">
                                          <strong className="settings-history-item-title">
                                            {item.title}
                                          </strong>
                                          {item.is_completed === 1 && (
                                            <span className="settings-completed-badge u-style-92">
                                              Completed
                                            </span>
                                          )}
                                          {item.hidden === 1 && (
                                            <span
                                              className="settings-hidden-badge"
                                              title="Dismissed from Continue Watching/Reading on Home screen"
                                            >
                                              Hidden from Home
                                            </span>
                                          )}
                                        </div>
                                        <span className="settings-history-item-meta">
                                          {item.type === "Manga"
                                            ? "Chapter"
                                            : "Episode"}{" "}
                                          {item.number} • Spent {formattedTime}
                                        </span>
                                      </div>
                                    </div>
                                    <div className="u-style-93">
                                      <span className="settings-history-item-date">
                                        {formattedDate}
                                      </span>
                                      {item.hidden === 1 && (
                                        <button
                                          type="button"
                                          className="history-unhide-btn"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleUnhideHistory(item);
                                          }}
                                          title="Restore to Home screen"
                                        >
                                          <Eye size={16} />
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        className="history-delete-btn"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleDeleteHistory(
                                            item.type,
                                            item.id,
                                            item.title,
                                            item.number,
                                          );
                                        }}
                                        title="Delete history entry"
                                      >
                                        <Trash2 size={16} />
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })()}
                      </div>
                    </>
                  )}
                </div>
              )}

              {activeTab === "tags" && (
                <div className="settings-panel glass-panel">
                  <div className="tags-management-header">
                    <div>
                      <h3 className="settings-section-title">
                        Library Tag Management
                      </h3>
                      <p
                        className="settings-row-hint"
                        style={{ marginTop: "4px" }}
                      >
                        Create, delete, and drag-and-drop reorder custom tags
                        for your local Anime and Manga library.
                      </p>
                    </div>

                    <Dropdown
                      value={tagType}
                      onChange={(val) => setTagType(val)}
                      options={[
                        { value: "Anime", label: "Anime Tags" },
                        { value: "Manga", label: "Manga Tags" },
                        { value: "Movies", label: "TV Tags" },
                      ]}
                      minWidth={180}
                    />
                  </div>

                  {/* Library-wide Anime missing episodes scan */}
                  {tagType === "Anime" && (
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "10px",
                        marginBottom: "14px",
                        padding: "12px 14px",
                        borderRadius: "10px",
                        background:
                          "var(--bg-tertiary, rgba(255,255,255,0.03))",
                        border:
                          "1px solid var(--border-color, rgba(255,255,255,0.08))",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: "12px",
                          flexWrap: "wrap",
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 600, fontSize: "0.9rem" }}>
                            Scan Missing Episodes
                          </div>
                          <div
                            className="settings-row-hint"
                            style={{ marginTop: "2px" }}
                          >
                            Checks your local Anime library against providers
                            for undownloaded episodes.
                          </div>
                        </div>
                        <div style={{ display: "flex", gap: "8px" }}>
                          {missingScanState && (
                            <button
                              type="button"
                              onClick={() =>
                                missingScanAbortRef.current?.abort()
                              }
                              className="btn-create-tag"
                              style={{
                                background: "var(--bg-secondary)",
                                color: "var(--text-main)",
                              }}
                            >
                              <X size={15} />
                              Cancel
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={handleScanMissingEpisodes}
                            disabled={
                              missingScanState !== null ||
                              tagRescanState !== null
                            }
                            className="btn-create-tag"
                          >
                            <Search
                              size={15}
                              className={missingScanState ? "spin" : ""}
                            />
                            {missingScanState
                              ? missingScanState.queueing
                                ? "Queueing..."
                                : "Scanning..."
                              : "Scan Missing Episodes"}
                          </button>
                        </div>
                      </div>
                      {missingScanState && (
                        <div style={{ width: "100%" }}>
                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              fontSize: "0.78rem",
                              color: "var(--text-muted)",
                              marginBottom: "4px",
                            }}
                          >
                            <span
                              style={{
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                                maxWidth: "75%",
                              }}
                            >
                              {missingScanState.title}
                            </span>
                            <span>
                              {missingScanState.total > 0
                                ? `${missingScanState.current} / ${missingScanState.total}`
                                : "Preparing..."}
                            </span>
                          </div>
                          <div
                            style={{
                              height: "6px",
                              width: "100%",
                              background: "rgba(255,255,255,0.08)",
                              borderRadius: "999px",
                              overflow: "hidden",
                            }}
                          >
                            <div
                              style={{
                                height: "100%",
                                width:
                                  missingScanState.total > 0
                                    ? `${Math.min(
                                        100,
                                        Math.round(
                                          (missingScanState.current /
                                            missingScanState.total) *
                                            100,
                                        ),
                                      )}%`
                                    : "20%",
                                background: "var(--accent-primary, #e5484d)",
                                transition: "width 0.15s ease",
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Create Tag Bar */}
                  <div className="create-tag-container">
                    <div className="create-tag-input-group">
                      <Tag size={16} className="create-tag-icon" />
                      <input
                        type="text"
                        value={newTagInput}
                        onChange={(e) => setNewTagInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleCreateTag();
                          }
                        }}
                        placeholder={`Enter new ${tagType} tag name...`}
                        className="settings-text-input create-tag-input"
                      />
                      <Button
                        type="button"
                        variant="accent"
                        size="sm"
                        onClick={handleCreateTag}
                        disabled={creatingTag || !newTagInput.trim()}
                      >
                        <Plus size={16} />
                        Create Tag
                      </Button>
                    </div>
                  </div>

                  {/* Draggable Tag List */}
                  {tagsLoading ? (
                    <div className="settings-loading-center">
                      <Loader2 size={32} className="spin" />
                      <p>Loading tags...</p>
                    </div>
                  ) : tagsList.length === 0 ? (
                    <div className="no-tags-notice">
                      No tags available. Create one above!
                    </div>
                  ) : (
                    <div className="tag-reorder-list">
                      {tagsList.map((tagObj, index) => {
                        const tagName =
                          typeof tagObj === "string" ? tagObj : tagObj.name;
                        const isHidden =
                          typeof tagObj === "object" ? !!tagObj.hidden : false;
                        const isReserved = isReservedTag(tagName, tagType);
                        const tagFolders = folderSources.filter(
                          (s) =>
                            s.mediaType === tagType &&
                            String(s.tag || "").toLowerCase() ===
                              tagName.toLowerCase(),
                        );

                        return (
                          <div
                            key={tagName}
                            draggable
                            onDragStart={(e) => handleDragStart(e, index)}
                            onDragOver={(e) => handleDragOver(e, index)}
                            onDrop={(e) => handleDrop(e, index)}
                            onDragEnd={handleDragEnd}
                            className={`tag-item-card ${
                              draggedTagIndex === index ? "dragging" : ""
                            } ${dragOverIndex === index ? "drag-over" : ""} ${
                              isHidden ? "tag-hidden-card" : ""
                            }`}
                            style={{ flexWrap: "wrap", rowGap: "8px" }}
                          >
                            <div
                              className="tag-item-left"
                              style={{ flexWrap: "wrap" }}
                            >
                              <span
                                className="tag-drag-handle"
                                title="Drag to reorder"
                              >
                                <GripVertical size={16} />
                              </span>
                              <span className="tag-item-name">{tagName}</span>
                              <span
                                className={`tag-item-badge ${
                                  isReserved ? "badge-system" : "badge-custom"
                                }`}
                              >
                                {isReserved ? "System Tag" : "Custom Tag"}
                              </span>
                              {isHidden && (
                                <span className="tag-item-badge badge-hidden">
                                  Hidden
                                </span>
                              )}
                              {tagFolders.map((src) => (
                                <span
                                  key={src.id}
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "6px",
                                    padding: "2px 8px",
                                    borderRadius: "6px",
                                    fontSize: "0.75rem",
                                    background: "rgba(255,255,255,0.06)",
                                    border: "1px solid rgba(255,255,255,0.12)",
                                    color: "var(--text-muted)",
                                    maxWidth: "360px",
                                  }}
                                  title={src.path}
                                >
                                  <FolderOpen
                                    size={12}
                                    style={{ flexShrink: 0 }}
                                  />
                                  <span
                                    style={{
                                      overflow: "hidden",
                                      textOverflow: "ellipsis",
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    {src.path}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleRemoveTagFolder(src.id);
                                    }}
                                    style={{
                                      background: "none",
                                      border: "none",
                                      color: "inherit",
                                      cursor: "pointer",
                                      padding: 0,
                                      display: "inline-flex",
                                      alignItems: "center",
                                    }}
                                    title="Remove folder"
                                  >
                                    <X size={12} />
                                  </button>
                                </span>
                              ))}
                            </div>

                            {tagRescanState?.tagName === tagName && (
                              <div
                                style={{
                                  width: "100%",
                                  marginTop: "6px",
                                  display: "flex",
                                  flexDirection: "column",
                                  gap: "4px",
                                }}
                              >
                                <div
                                  style={{
                                    display: "flex",
                                    justifyContent: "space-between",
                                    fontSize: "0.72rem",
                                    color: "var(--text-muted)",
                                  }}
                                >
                                  <span
                                    style={{
                                      overflow: "hidden",
                                      textOverflow: "ellipsis",
                                      whiteSpace: "nowrap",
                                      maxWidth: "75%",
                                    }}
                                  >
                                    Checking: {tagRescanState.folderName}
                                  </span>
                                  <span>
                                    {tagRescanState.total > 0
                                      ? `${tagRescanState.current} / ${tagRescanState.total}`
                                      : "..."}
                                  </span>
                                </div>
                                <div
                                  style={{
                                    width: "100%",
                                    height: "4px",
                                    borderRadius: "999px",
                                    background: "rgba(255,255,255,0.08)",
                                    overflow: "hidden",
                                  }}
                                >
                                  <div
                                    style={{
                                      height: "100%",
                                      width: `${
                                        tagRescanState.total > 0
                                          ? Math.min(
                                              100,
                                              Math.round(
                                                (tagRescanState.current /
                                                  tagRescanState.total) *
                                                  100,
                                              ),
                                            )
                                          : 15
                                      }%`,
                                      background:
                                        "var(--accent-primary, #e5484d)",
                                      transition: "width 0.15s ease",
                                    }}
                                  />
                                </div>
                              </div>
                            )}

                            <div className="tag-item-actions">
                              {!isReserved &&
                                (tagType === "Anime" ||
                                  tagType === "Manga") && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleRescanTagFolders(
                                          tagName,
                                          tagFolders,
                                        )
                                      }
                                      disabled={tagRescanState !== null}
                                      className="tag-action-btn"
                                      title={`Rescan folders in "${tagName}"`}
                                      aria-label={`Rescan folders in "${tagName}"`}
                                    >
                                      <RefreshCw
                                        size={14}
                                        className={
                                          tagRescanState?.tagName === tagName
                                            ? "spin"
                                            : ""
                                        }
                                      />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={openUnmappedModal}
                                      className="tag-action-btn"
                                      title="View & manually map unmapped folders"
                                      aria-label="View & manually map unmapped folders"
                                    >
                                      <LinkIcon size={14} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={handleUnlinkAllLibrary}
                                      disabled={tagRescanState !== null}
                                      className="tag-action-btn"
                                      title={`Unlink all mapped ${tagType} folders`}
                                      aria-label={`Unlink all mapped ${tagType} folders`}
                                    >
                                      <RotateCcw size={14} />
                                    </button>
                                  </>
                                )}
                              {!isReserved && (
                                <button
                                  type="button"
                                  onClick={() => handleAddTagFolder(tagName)}
                                  className="tag-action-btn"
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "5px",
                                    width: "auto",
                                    padding: "0 10px",
                                    fontSize: "0.76rem",
                                    fontWeight: 600,
                                  }}
                                  title={`Add local folder to "${tagName}"`}
                                >
                                  <FolderOpen size={14} />
                                  <span>+ Folder</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  handleToggleVisibility(tagName, isHidden)
                                }
                                className={`tag-action-btn ${
                                  isHidden ? "unhide-btn" : "hide-btn"
                                }`}
                                title={
                                  isHidden
                                    ? `Unhide tag "${tagName}" in UI`
                                    : `Hide tag "${tagName}" from UI`
                                }
                              >
                                {isHidden ? (
                                  <EyeOff size={16} />
                                ) : (
                                  <Eye size={16} />
                                )}
                              </button>

                              {!isReserved && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteTag(tagName)}
                                  className="tag-delete-btn"
                                  title={`Delete tag "${tagName}"`}
                                >
                                  <Trash2 size={15} />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {activeTab === "changelog" && (
                <div className="settings-panel glass-panel">
                  {changelogLoading ? (
                    <div className="settings-loading-center">
                      <Loader2 size={32} className="spin" />
                      <p>Loading release notes...</p>
                    </div>
                  ) : changelog ? (
                    <ChangelogRenderer markdown={changelog} />
                  ) : (
                    <p className="u-style-29">Failed to load release notes.</p>
                  )}
                </div>
              )}

              {activeTab === "about" && (
                <div className="settings-panel glass-panel">
                  <h3 className="settings-section-title">
                    About & Legal Disclaimer
                  </h3>
                  <div className="disclaimer-text u-style-94">
                    <p>
                      <strong>StrawVerse</strong> is an open-source local media
                      manager and indexing application designed for developers
                      and researchers.
                    </p>
                    <p>
                      <strong>Disclaimer:</strong> The developers of this
                      application do not host, store, stream, or distribute any
                      copyrighted video, audio, or image files. The application
                      functions solely as a client-side parser and downloader
                      wrapper utilizing publicly available web resource links.
                      We do not condone, promote, or encourage copyright
                      infringement of any kind.
                    </p>
                    <p>
                      By using this software, you agree that you are solely
                      responsible for ensuring that your access, downloading,
                      and usage of any media files complies with all applicable
                      local, national, and international copyright laws,
                      copyrights, and terms of service. The developers assume no
                      liability for misuse, copyright violations, or data
                      download charges.
                    </p>
                  </div>

                  <div className="settings-update-card">
                    <div className="settings-version-info">
                      <span className="settings-version-label">Version</span>
                      <span className="settings-version-value">
                        v{appVersion || "9.5.0"}
                      </span>
                    </div>

                    <div className="settings-update-action">
                      {updateStatus === "idle" && (
                        <Button
                          type="button"
                          variant="accent"
                          size="sm"
                          onClick={handleCheckForUpdates}
                        >
                          <RefreshCw size={13} />
                          <span>Check for Updates</span>
                        </Button>
                      )}

                      {updateStatus === "checking" && (
                        <div className="update-status-checking">
                          <RefreshCw size={14} className="update-spin-icon" />
                          <span>Checking for updates...</span>
                        </div>
                      )}

                      {updateStatus === "up-to-date" && (
                        <div className="update-status-uptodate">
                          <span className="update-uptodate-badge">
                            <Check size={14} /> Up to date
                          </span>
                          <Button
                            type="button"
                            variant="glass"
                            size="sm"
                            onClick={handleCheckForUpdates}
                          >
                            Check Again
                          </Button>
                        </div>
                      )}

                      {updateStatus === "ready" && (
                        <button
                          type="button"
                          onClick={() =>
                            window.sharedStateAPI.installUpdate?.()
                          }
                          className="update-btn-ready"
                        >
                          <CheckCircle size={14} />
                          <span>Update App</span>
                        </button>
                      )}

                      {updateStatus === "error" && (
                        <div className="update-status-error">
                          <span className="update-error-text">
                            Check failed
                          </span>
                          <button
                            type="button"
                            onClick={handleCheckForUpdates}
                            className="update-btn-secondary"
                          >
                            Retry
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Inline Loading Progress Bar inside Settings tab */}
                    {updateStatus === "downloading" && updateProgress && (
                      <div className="update-progress-container">
                        <div className="update-progress-header">
                          <span>
                            Downloading v{updateProgress.version || ""}...
                          </span>
                          <span>
                            {Math.min(
                              100,
                              Math.max(0, updateProgress.percent || 0),
                            ).toFixed(0)}
                            %
                            {updateProgress.bytesPerSecond > 0 &&
                              ` (${(
                                updateProgress.bytesPerSecond /
                                (1024 * 1024)
                              ).toFixed(2)} MB/s)`}
                          </span>
                        </div>
                        <div className="update-progress-bar-bg">
                          <div
                            className="update-progress-bar-fill"
                            style={{
                              width: `${Math.min(
                                100,
                                Math.max(0, updateProgress.percent || 0),
                              )}%`,
                            }}
                          />
                        </div>
                      </div>
                    )}
                    {updateStatus === "error" && updateErrorMsg && (
                      <div
                        style={{
                          color: "var(--danger)",
                          fontSize: "12px",
                          marginTop: "8px",
                        }}
                      >
                        {updateErrorMsg}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </form>
          </div>
        </div>
      </div>
      {unmappedModal.open && (
        <div
          className="modal-backdrop"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.7)",
            zIndex: 9999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
          onClick={() => setUnmappedModal((prev) => ({ ...prev, open: false }))}
        >
          <div
            className="glass-panel"
            style={{
              width: "100%",
              maxWidth: 720,
              maxHeight: "82vh",
              display: "flex",
              flexDirection: "column",
              gap: 12,
              padding: 20,
              borderRadius: 12,
              overflow: "hidden",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <h3 style={{ margin: 0, fontSize: "1.05rem" }}>
                Unmapped {tagType} Folders ({unmappedModal.items.length})
              </h3>
              <button
                type="button"
                className="tag-action-btn"
                onClick={() =>
                  setUnmappedModal((prev) => ({ ...prev, open: false }))
                }
              >
                <X size={16} />
              </button>
            </div>

            {unmappedModal.activeItem ? (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                  overflow: "hidden",
                  flex: 1,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    fontSize: "0.85rem",
                    color: "var(--text-muted)",
                  }}
                >
                  <span>
                    Mapping:{" "}
                    <strong style={{ color: "var(--text-primary)" }}>
                      {unmappedModal.activeItem.folder_name ||
                        unmappedModal.activeItem.title}
                    </strong>
                  </span>
                  <button
                    type="button"
                    className="settings-market-btn"
                    onClick={() =>
                      setUnmappedModal((prev) => ({
                        ...prev,
                        activeItem: null,
                        results: [],
                      }))
                    }
                  >
                    Back to list
                  </button>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    searchUnmappedMatches(unmappedModal.searchQuery);
                  }}
                  style={{ display: "flex", gap: 8 }}
                >
                  <input
                    type="text"
                    className="settings-text-input"
                    style={{ flex: 1 }}
                    value={unmappedModal.searchQuery}
                    onChange={(e) =>
                      setUnmappedModal((prev) => ({
                        ...prev,
                        searchQuery: e.target.value,
                      }))
                    }
                    placeholder="Search MAL / AniList / MangaBaka title..."
                  />
                  <button type="submit" className="btn-create-tag">
                    Search
                  </button>
                </form>

                <div
                  style={{
                    overflowY: "auto",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                    flex: 1,
                  }}
                >
                  {unmappedModal.searching ? (
                    <div style={{ padding: 16, textAlign: "center" }}>
                      Searching...
                    </div>
                  ) : unmappedModal.results.length === 0 ? (
                    <div
                      style={{
                        padding: 16,
                        textAlign: "center",
                        color: "var(--text-muted)",
                      }}
                    >
                      No matches found. Try editing the search query.
                    </div>
                  ) : (
                    unmappedModal.results.map((m, idx) => (
                      <div
                        key={`${m.malid || m.id || idx}`}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 10,
                          padding: "8px 10px",
                          borderRadius: 8,
                          background: "rgba(255,255,255,0.04)",
                          border: "1px solid rgba(255,255,255,0.08)",
                        }}
                      >
                        {m.image && (
                          <img
                            src={m.image}
                            alt=""
                            style={{
                              width: 38,
                              height: 52,
                              objectFit: "cover",
                              borderRadius: 4,
                              flexShrink: 0,
                            }}
                          />
                        )}
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div
                            style={{
                              fontWeight: 600,
                              fontSize: "0.86rem",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {m.title}
                          </div>
                          <div
                            style={{
                              fontSize: "0.75rem",
                              color: "var(--text-muted)",
                            }}
                          >
                            {[
                              m.year,
                              m.type,
                              m.malid ? `MAL ${m.malid}` : null,
                              m.anilistId ? `AL ${m.anilistId}` : null,
                            ]
                              .filter(Boolean)
                              .join(" • ")}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn-create-tag"
                          onClick={() =>
                            handleMapUnmappedItem(unmappedModal.activeItem, m)
                          }
                        >
                          Link
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : (
              <div
                style={{
                  overflowY: "auto",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                  flex: 1,
                }}
              >
                {unmappedModal.loading ? (
                  <div style={{ padding: 20, textAlign: "center" }}>
                    Loading unmapped folders...
                  </div>
                ) : unmappedModal.items.length === 0 ? (
                  <div
                    style={{
                      padding: 20,
                      textAlign: "center",
                      color: "var(--text-muted)",
                    }}
                  >
                    All scanned {tagType} folders are mapped!
                  </div>
                ) : (
                  unmappedModal.items.map((item) => (
                    <div
                      key={item.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 10,
                        padding: "8px 12px",
                        borderRadius: 8,
                        background: "rgba(255,255,255,0.04)",
                        border: "1px solid rgba(255,255,255,0.08)",
                      }}
                    >
                      <span
                        style={{
                          fontSize: "0.85rem",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                        title={item.folder_name || item.title}
                      >
                        {item.folder_name || item.title}
                      </span>
                      <button
                        type="button"
                        className="btn-create-tag"
                        style={{ flexShrink: 0 }}
                        onClick={() => handleSelectUnmappedItem(item)}
                      >
                        Map
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ChangelogRenderer({ markdown }) {
  if (!markdown) return null;

  const lines = markdown.split("\n");
  return (
    <div className="changelog-container">
      {lines.map((line, idx) => {
        if (line.startsWith("# ")) {
          const content = line.replace("# ", "").trim();
          if (content.startsWith("[") && content.includes("]")) {
            return (
              <h1 key={idx} className="changelog-h1">
                {content}
              </h1>
            );
          }
          return null;
        }
        if (line.startsWith("## ")) {
          return (
            <h2 key={idx} className="changelog-h2">
              {parseMarkdownLinks(line.replace("## ", ""))}
            </h2>
          );
        }
        if (line.startsWith("### ")) {
          return (
            <h3 key={idx} className="changelog-h3">
              {parseMarkdownLinks(line.replace("### ", ""))}
            </h3>
          );
        }
        if (line.startsWith("- ")) {
          return (
            <li key={idx} className="changelog-li">
              {parseChangelogContent(line.replace("- ", ""))}
            </li>
          );
        }
        if (line.trim() === "") {
          return <div key={idx} className="u-style-95" />;
        }
        return (
          <p key={idx} className="changelog-p">
            {parseChangelogContent(line)}
          </p>
        );
      })}
    </div>
  );
}

function parseChangelogContent(text) {
  // Check for keyboard shortcut pattern: "Key Name: Description"
  const shortcutRegex = /^([^:]+):\s*(.*)$/;
  const match = text.match(shortcutRegex);
  if (match) {
    const keysPart = match[1].trim();
    const descPart = match[2].trim();

    // Verify it is a shortcut (alphanumeric/arrow symbols, max 45 chars, no multiple spaces, not a standard word)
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
            <span key={index} className="kbd-separator">
              {token}
            </span>
          );
        }
        const cleanKey = token.replace(/`/g, "").trim();
        if (!cleanKey) return null;
        return (
          <kbd key={index} className="changelog-kbd">
            {cleanKey}
          </kbd>
        );
      });

      return (
        <span className="changelog-shortcut-row">
          <span className="changelog-keys-wrapper">{renderedKeys}</span>
          <span className="kbd-desc-separator">:</span>
          <span className="changelog-desc">{parseMarkdownLinks(descPart)}</span>
        </span>
      );
    }
  }

  return parseMarkdownLinks(text);
}

function parseMarkdownLinks(text) {
  if (typeof text !== "string") return text;
  const regex = /\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|`([^`]+)`/g;
  const parts = [];
  let lastIndex = 0;
  let match;

  while ((match = regex.exec(text)) !== null) {
    const matchIndex = match.index;

    if (matchIndex > lastIndex) {
      parts.push(text.substring(lastIndex, matchIndex));
    }

    if (match[1] && match[2]) {
      const linkText = match[1];
      const url = match[2];
      parts.push(
        <a
          key={`link-${matchIndex}`}
          href={url}
          onClick={(e) => {
            e.preventDefault();
            if (
              window.Capacitor &&
              window.Capacitor.Plugins &&
              window.Capacitor.Plugins.CloudflareBypass
            ) {
              window.Capacitor.Plugins.CloudflareBypass.openSystemBrowser({
                url,
              }).catch(() => {
                window.open(url, "_blank");
              });
            } else {
              window.open(url, "_blank");
            }
          }}
          target="_blank"
          rel="noreferrer"
          className="changelog-link"
        >
          {linkText}
        </a>,
      );
    } else if (match[3]) {
      parts.push(
        <strong key={`bold-${matchIndex}`} className="changelog-bold">
          {match[3]}
        </strong>,
      );
    } else if (match[4]) {
      parts.push(
        <code key={`code-${matchIndex}`} className="changelog-code">
          {match[4]}
        </code>,
      );
    }

    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.substring(lastIndex));
  }

  return parts.length > 0 ? parts : text;
}
