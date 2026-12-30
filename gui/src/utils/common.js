import { getPresetById, isValidPresetId } from "../design-system/themes/presets.js";

export async function apiPost(url, body = {}, options = {}) {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      ...options,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      return (
        data || {
          success: false,
          error: `Request failed with status ${response.status}`,
        }
      );
    }
    return data || { success: true };
  } catch (err) {
    return {
      success: false,
      error: err.message || "Network request failed",
    };
  }
}

function hexToRgba(hex, alpha = 1, fallback = null) {
  if (!hex || typeof hex !== "string") {
    return fallback || `rgba(124, 58, 237, ${alpha})`;
  }
  let clean = hex.replace(/[^0-9a-fA-F]/g, "").trim();
  if (clean.length === 3) {
    clean = clean
      .split("")
      .map((x) => x + x)
      .join("");
  }
  if (clean.length !== 6) {
    return fallback || `rgba(124, 58, 237, ${alpha})`;
  }
  const num = parseInt(clean, 16);
  if (isNaN(num)) {
    return fallback || `rgba(124, 58, 237, ${alpha})`;
  }
  return `rgba(${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}, ${alpha})`;
}

// The first view: Home, or on iOS the view the Debug build's UI test hook set (CloudflareBypassPlugin.swift)
export function startView() {
  return (
    (window.Capacitor?.getPlatform?.() === "ios" &&
      window.__STRAWVERSE_UITEST_VIEW__) || {
      view: "home",
      params: {},
    }
  );
}

export function applyThemeVars(s = {}) {
  const root = document.documentElement;
  if (!root) return;

  const cleanColor = (val) => {
    if (typeof val !== "string") return "";
    return val.replace(/["']/g, "").trim();
  };

  const getContrastColor = (hex) => {
    if (!hex || typeof hex !== "string") return "#ffffff";
    const clean = hex.replace(/["'#]/g, "").trim();
    let r = 255,
      g = 255,
      b = 255;
    if (clean.length === 3) {
      r = parseInt(clean[0] + clean[0], 16);
      g = parseInt(clean[1] + clean[1], 16);
      b = parseInt(clean[2] + clean[2], 16);
    } else if (clean.length >= 6) {
      r = parseInt(clean.substring(0, 2), 16);
      g = parseInt(clean.substring(2, 4), 16);
      b = parseInt(clean.substring(4, 6), 16);
    }
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return "#ffffff";
    const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    return luminance > 0.55 ? "#0a0a0f" : "#ffffff";
  };

  const accent = cleanColor(s.themeAccentColor);
  if (accent) {
    root.style.setProperty("--accent", accent);
    root.style.setProperty("--md-sys-color-primary", accent);
    root.style.setProperty("--lq-accent", accent);
    root.style.setProperty(
      "--md-sys-color-primary-container",
      hexToRgba(accent, 0.24, "rgba(139, 92, 246, 0.24)"),
    );
    root.style.setProperty(
      "--accent-hover",
      hexToRgba(accent, 0.85, "#9061f9"),
    );
    root.style.setProperty("--accent-contrast", getContrastColor(accent));
    root.style.setProperty("--dub-btn-color", accent);
    root.style.setProperty(
      "--dub-btn-bg",
      hexToRgba(accent, 0.15, "rgba(124, 58, 237, 0.15)"),
    );
    root.style.setProperty(
      "--dub-btn-border",
      hexToRgba(accent, 0.35, "rgba(124, 58, 237, 0.35)"),
    );
  }
  const secColor = cleanColor(s.themeSecondaryColor || s.themeSubColor);
  if (secColor) {
    root.style.setProperty("--accent-secondary", secColor);
    root.style.setProperty("--md-sys-color-secondary", secColor);
    root.style.setProperty(
      "--md-sys-color-secondary-container",
      hexToRgba(secColor, 0.22, "rgba(59, 130, 246, 0.22)"),
    );
    root.style.setProperty("--sub-btn-color", secColor);
    root.style.setProperty(
      "--sub-btn-bg",
      hexToRgba(secColor, 0.15, "rgba(59, 130, 246, 0.15)"),
    );
    root.style.setProperty(
      "--sub-btn-border",
      hexToRgba(secColor, 0.35, "rgba(59, 130, 246, 0.35)"),
    );
  }
  const sidebarColor =
    cleanColor(s.themeSidebarColor || s.themeAccentColor) || "#8b5cf6";
  root.style.setProperty("--sidebar-active-color", sidebarColor);
  root.style.setProperty("--md-sys-color-tertiary", sidebarColor);
  root.style.setProperty(
    "--sidebar-active-bg",
    hexToRgba(sidebarColor, 0.2, "rgba(139, 92, 246, 0.2)"),
  );
  root.style.setProperty(
    "--sidebar-active-bg-hover",
    hexToRgba(sidebarColor, 0.32, "rgba(139, 92, 246, 0.32)"),
  );
  root.style.setProperty(
    "--sidebar-active-glow",
    hexToRgba(sidebarColor, 0.3, "rgba(139, 92, 246, 0.3)"),
  );

  const bg = cleanColor(s.themeBgColor);
  const activePreset =
    s.themePreset !== undefined ? getPresetById(s.themePreset) : null;
  const presetSurface = activePreset?.surfaceTokens || null;
  const translucencyRaw =
    s.glassTranslucency !== undefined
      ? Number(s.glassTranslucency)
      : activePreset?.defaultTranslucency !== undefined
        ? activePreset.defaultTranslucency
        : 100;
  const translucency = Number.isFinite(translucencyRaw)
    ? Math.max(0, Math.min(100, translucencyRaw))
    : 100;
  // 0 = solid (alpha 1.0, blur 0px), 100 = full Liquid Glass (dark alpha 0.38 / light alpha 0.48, blur 26px)
  const t = translucency / 100;
  const blurPx = Math.round(26 * t);
  const satVal = (1 + 0.65 * t).toFixed(2);
  root.style.setProperty("--lq-blur", `${blurPx}px`);
  root.style.setProperty("--lq-saturate", satVal);
  if (translucency === 0 && !presetSurface) {
    root.setAttribute("data-glass-solid", "true");
  } else {
    root.removeAttribute("data-glass-solid");
  }

  let detectedMode = s.themeMode || activePreset?.mode;
  if (bg) {
    const bgLuminance = getContrastColor(bg) === "#0a0a0f";
    detectedMode = bgLuminance ? "light" : "dark";
    const tintAlpha = bgLuminance ? 1 - 0.52 * t : 1 - 0.62 * t;
    const deepAlpha = bgLuminance ? 1 - 0.7 * t : 1 - 0.76 * t;
    const secAlpha = bgLuminance ? 1 - 0.28 * t : 1 - 0.44 * t;
    const tertAlpha = bgLuminance ? 1 - 0.4 * t : 1 - 0.58 * t;
    root.style.setProperty("--bg-primary", bg);
    root.style.setProperty("--md-sys-color-background", bg);

    // Automatically ensure high-contrast text when background is light/white-ish
    const autoText = bgLuminance
      ? "#111827"
      : cleanColor(s.themeTextColor) || "#f3f4f6";

    if (presetSurface) {
      root.style.setProperty("--bg-secondary", presetSurface.bgSecondary);
      root.style.setProperty("--bg-tertiary", presetSurface.bgTertiary);
      root.style.setProperty("--glass", presetSurface.lqTint);
      root.style.setProperty("--lq-tint", presetSurface.lqTint);
      root.style.setProperty("--lq-tint-deep", presetSurface.lqTintDeep);
      root.style.setProperty("--lq-rim-hi", presetSurface.lqRimHi);
      root.style.setProperty("--lq-rim-lo", presetSurface.lqRimLo);
      root.style.setProperty("--border", presetSurface.border);
      root.style.setProperty("--glass-border", presetSurface.glassBorder);
      root.style.setProperty("--lq-shadow", presetSurface.shadow);
      root.style.setProperty("--text-main", autoText);
      root.style.setProperty("--md-sys-color-on-surface", autoText);
      root.style.setProperty("--lq-text", autoText);
      root.style.setProperty("--text-muted", presetSurface.textMuted);
      root.style.setProperty("--lq-text-dim", presetSurface.textMuted);
    } else if (translucency === 0) {
      // Solid mode: uniform border matching text color (white in dark mode, black in light mode)
      root.setAttribute("data-glass-solid", "true");
      root.style.setProperty("--lq-rim-hi", autoText);
      root.style.setProperty("--lq-rim-lo", autoText);
      root.style.setProperty("--border", autoText);
      root.style.setProperty("--glass-border", autoText);
    } else if (bgLuminance) {
      // Light/white mode: invert glass borders to subtle dark rims
      root.removeAttribute("data-glass-solid");
      root.style.setProperty("--lq-rim-hi", "rgba(28, 27, 31, 0.24)");
      root.style.setProperty("--lq-rim-lo", "rgba(28, 27, 31, 0.14)");
      root.style.setProperty("--border", "rgba(28, 27, 31, 0.16)");
      root.style.setProperty("--glass-border", "rgba(28, 27, 31, 0.12)");
    } else {
      root.style.removeProperty("--lq-shadow");
      root.style.setProperty(
        "--bg-secondary",
        hexToRgba(bg, secAlpha, bgLuminance ? "#ffffff" : "#16181f"),
      );
      root.style.setProperty(
        "--bg-tertiary",
        hexToRgba(bg, tertAlpha, bgLuminance ? "#f3f4f6" : "#1f222d"),
      );
      root.style.setProperty(
        "--glass",
        bgLuminance
          ? `rgba(255, 255, 255, ${tintAlpha.toFixed(2)})`
          : hexToRgba(bg, tintAlpha, "rgba(22, 24, 31, 0.38)"),
      );
      root.style.setProperty(
        "--lq-tint",
        bgLuminance
          ? `rgba(255, 255, 255, ${tintAlpha.toFixed(2)})`
          : hexToRgba(bg, tintAlpha, "rgba(26, 28, 42, 0.38)"),
      );
      root.style.setProperty(
        "--lq-tint-deep",
        bgLuminance
          ? `rgba(255, 255, 255, ${deepAlpha.toFixed(2)})`
          : hexToRgba(bg, deepAlpha, "rgba(14, 16, 26, 0.24)"),
      );

      if (translucency === 0) {
        // Solid mode: uniform border matching text color (white in dark mode, black in light mode)
        root.setAttribute("data-glass-solid", "true");
        root.style.setProperty("--lq-rim-hi", autoText);
        root.style.setProperty("--lq-rim-lo", autoText);
        root.style.setProperty("--border", autoText);
        root.style.setProperty("--glass-border", autoText);
      } else if (bgLuminance) {
        // Light/white mode: invert glass borders to subtle dark rims
        root.removeAttribute("data-glass-solid");
        root.style.setProperty("--lq-rim-hi", "rgba(28, 27, 31, 0.24)");
        root.style.setProperty("--lq-rim-lo", "rgba(28, 27, 31, 0.14)");
        root.style.setProperty("--border", "rgba(28, 27, 31, 0.16)");
        root.style.setProperty("--glass-border", "rgba(28, 27, 31, 0.12)");
      } else {
        // Dark mode: light specular glass rims
        root.removeAttribute("data-glass-solid");
        root.style.setProperty("--lq-rim-hi", "rgba(255, 255, 255, 0.52)");
        root.style.setProperty("--lq-rim-lo", "rgba(255, 255, 255, 0.22)");
        root.style.setProperty("--border", "rgba(255, 255, 255, 0.12)");
        root.style.setProperty("--glass-border", "rgba(255, 255, 255, 0.1)");
      }
      root.style.setProperty("--text-main", autoText);
      root.style.setProperty("--md-sys-color-on-surface", autoText);
      root.style.setProperty("--lq-text", autoText);
      root.style.setProperty(
        "--text-muted",
        hexToRgba(autoText, 0.68, bgLuminance ? "#4b5563" : "#9ca3af"),
      );
      root.style.setProperty(
        "--lq-text-dim",
        hexToRgba(
          autoText,
          0.65,
          bgLuminance ? "#4b5563" : "rgba(243, 244, 246, 0.62)",
        ),
      );
    }
    root.style.setProperty("--text-main", autoText);
    root.style.setProperty("--md-sys-color-on-surface", autoText);
    root.style.setProperty("--lq-text", autoText);
    root.style.setProperty(
      "--text-muted",
      hexToRgba(autoText, 0.68, bgLuminance ? "#4b5563" : "#9ca3af"),
    );
    root.style.setProperty(
      "--lq-text-dim",
      hexToRgba(
        autoText,
        0.65,
        bgLuminance ? "#4b5563" : "rgba(243, 244, 246, 0.62)",
      ),
    );
  } else {
    const text = cleanColor(s.themeTextColor);
    if (text) {
      root.style.setProperty("--text-main", text);
      root.style.setProperty("--md-sys-color-on-surface", text);
      root.style.setProperty("--lq-text", text);
      root.style.setProperty("--text-muted", hexToRgba(text, 0.7, "#9ca3af"));
      root.style.setProperty(
        "--lq-text-dim",
        hexToRgba(text, 0.65, "rgba(243, 244, 246, 0.62)"),
      );
    }
    if (presetSurface) {
      root.style.setProperty("--bg-secondary", presetSurface.bgSecondary);
      root.style.setProperty("--bg-tertiary", presetSurface.bgTertiary);
      root.style.setProperty("--border", presetSurface.border);
      root.style.setProperty("--glass-border", presetSurface.glassBorder);
      root.style.setProperty("--text-muted", presetSurface.textMuted);
      root.style.setProperty("--lq-tint", presetSurface.lqTint);
      root.style.setProperty("--lq-tint-deep", presetSurface.lqTintDeep);
      root.style.setProperty("--lq-rim-hi", presetSurface.lqRimHi);
      root.style.setProperty("--lq-rim-lo", presetSurface.lqRimLo);
      root.style.setProperty("--lq-shadow", presetSurface.shadow);
    } else if (s.themePreset !== undefined) {
      root.style.removeProperty("--lq-shadow");
    }
  }
  if (detectedMode || s.glassMaterial) {
    window.dispatchEvent(
      new CustomEvent("strawverse-theme-sync", {
        detail: {
          themeMode: detectedMode,
          glassMaterial: s.glassMaterial,
        },
      }),
    );
  }
  if (s.catalogTitleFontSize) {
    root.style.setProperty(
      "--catalog-title-font-size",
      `${s.catalogTitleFontSize}px`,
    );
  }
  if (s.catalogTitleLines) {
    root.style.setProperty("--catalog-title-lines", `${s.catalogTitleLines}`);
  }
  if (s.catalogColumns) {
    if (s.catalogColumns === "auto") {
      root.style.removeProperty("--catalog-columns");
    } else {
      root.style.setProperty("--catalog-columns", s.catalogColumns);
    }
  }
  if (s.compactLongSeriesNames !== undefined) {
    if (s.compactLongSeriesNames) {
      root.setAttribute("data-compact-long-titles", "true");
    } else {
      root.removeAttribute("data-compact-long-titles");
    }
    window.dispatchEvent(
      new CustomEvent("strawverse-compact-titles-change", {
        detail: { enabled: Boolean(s.compactLongSeriesNames) },
      }),
    );
  }
  if (s.themePreset !== undefined) {
    // Allowlist-checked preset marker so CSS skins in styles/themes.css apply safely.
    if (isValidPresetId(s.themePreset)) {
      root.setAttribute("data-theme-preset", s.themePreset);
    } else {
      root.removeAttribute("data-theme-preset");
    }
  }
  if (s.catalogCardMaxHeight !== undefined) {
    if (!s.catalogCardMaxHeight || s.catalogCardMaxHeight === "auto") {
      root.style.removeProperty("--catalog-card-max-height");
    } else {
      const val =
        typeof s.catalogCardMaxHeight === "number"
          ? `${s.catalogCardMaxHeight}px`
          : s.catalogCardMaxHeight;
      root.style.setProperty("--catalog-card-max-height", val);
    }
  }
}

export function parseTags(val) {
  if (!val) return [];
  if (Array.isArray(val)) {
    return val.map((t) => String(t).trim()).filter(Boolean);
  }
  const str = String(val).trim();
  if (!str || str === "[]") return [];
  try {
    const parsed = JSON.parse(str);
    if (Array.isArray(parsed)) {
      return parsed.map((t) => String(t).trim()).filter(Boolean);
    }
    if (typeof parsed === "string" && parsed.trim()) {
      return [parsed.trim()];
    }
  } catch {
    // Ignore JSON parse errors and fall back to comma-separated parsing
  }
  if (str.includes(",")) {
    return str
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
  }
  return [str];
}

const SYSTEM_TAGS = Object.freeze({
  Anime: Object.freeze(["Watching", "Plan to Watch", "Completed", "Downloads"]),
  Manga: Object.freeze(["Reading", "Plan to Read", "Completed", "Downloads"]),
  Movies: Object.freeze([
    "Watching",
    "Plan to Watch",
    "Completed",
    "Downloads",
  ]),
});

const RESERVED_TAGS = Object.freeze({
  Anime: Object.freeze(SYSTEM_TAGS.Anime.map((t) => t.toLowerCase())),
  Manga: Object.freeze(SYSTEM_TAGS.Manga.map((t) => t.toLowerCase())),
  Movies: Object.freeze(SYSTEM_TAGS.Movies.map((t) => t.toLowerCase())),
});

export function isReservedTag(tag, type = null) {
  if (!tag || typeof tag !== "string") return false;
  const lower = tag.trim().toLowerCase();
  if (type) {
    const norm = String(type || "").toLowerCase();
    const key =
      norm === "manga" ? "Manga" : norm === "movies" ? "Movies" : "Anime";
    return RESERVED_TAGS[key].includes(lower);
  }
  return (
    RESERVED_TAGS.Anime.includes(lower) ||
    RESERVED_TAGS.Manga.includes(lower) ||
    RESERVED_TAGS.Movies.includes(lower)
  );
}

const MAL_ANIME_STATUSES = Object.freeze([
  "plan_to_watch",
  "watching",
  "completed",
  "on_hold",
  "dropped",
]);

const MAL_MANGA_STATUSES = Object.freeze([
  "plan_to_read",
  "reading",
  "completed",
  "on_hold",
  "dropped",
]);

export const MAL_STATUSES = Object.freeze({
  Anime: MAL_ANIME_STATUSES,
  Manga: MAL_MANGA_STATUSES,
});

function getMalStatuses(type = "Anime") {
  const isManga = String(type).toLowerCase() === "manga";
  return isManga ? MAL_MANGA_STATUSES : MAL_ANIME_STATUSES;
}

export const getMalStatusOptions = getMalStatuses;

export function getMalStatusLabel(status) {
  if (!status || typeof status !== "string") return "";
  return status.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatProviderLabel(provider, allProviders = []) {
  if (!provider || typeof provider !== "string") return "";
  const shortName = provider.replace(/^@[^/]+\//, "");
  if (!shortName || shortName === provider || !Array.isArray(allProviders)) {
    return shortName || provider;
  }
  const collisions = allProviders.filter((p) => {
    const entry = typeof p === "string" ? p : p?.provider;
    return (
      entry &&
      String(entry)
        .replace(/^@[^/]+\//, "")
        .toLowerCase() === shortName.toLowerCase()
    );
  });
  return collisions.length > 1 ? provider : shortName;
}

/**
 * Determine whether a Movies/Series item represents a single standalone movie
 * rather than a multi-episode / multi-season series.
 */
export function isSingleMovieDetails(
  details = null,
  episodes = [],
  appType = "Movies",
) {
  if (appType !== "Movies") return false;
  if (details?.isSingleMovie === true) return true;
  if (details?.isSingleMovie === false) return false;

  const idStr = String(details?.id || "");
  if (/^tv:/i.test(idStr)) return false;

  const rawType = String(details?.type || "")
    .toLowerCase()
    .trim();
  if (
    rawType === "tv" ||
    rawType === "series" ||
    rawType === "tv series" ||
    rawType === "tv-series" ||
    rawType === "show" ||
    rawType === "tv show" ||
    rawType === "mini-series" ||
    rawType === "miniseries"
  ) {
    return false;
  }

  if (details?.episodes_json) {
    try {
      const counts =
        typeof details.episodes_json === "string"
          ? JSON.parse(details.episodes_json)
          : details.episodes_json;
      if (counts && typeof counts === "object" && !Array.isArray(counts)) {
        const seasons = Object.keys(counts).map(Number);
        const maxCount = Math.max(0, ...Object.values(counts).map(Number));
        const total = Object.values(counts).reduce(
          (acc, v) => acc + (Number(v) || 0),
          0,
        );
        if (seasons.some((s) => s > 1) || maxCount > 1 || total > 1) {
          return false;
        }
      }
    } catch (_) {}
  }

  if (Array.isArray(episodes) && episodes.length > 0) {
    if (episodes.length > 1) return false;
    const ep = episodes[0] || {};
    if (
      (ep.season !== undefined &&
        ep.season !== null &&
        Number(ep.season) > 1) ||
      (ep.number !== undefined &&
        ep.number !== null &&
        Number(ep.number) > 1) ||
      (ep.id &&
        (/tv:[^:]+:\d+:\d+/i.test(String(ep.id)) ||
          /^tv:/i.test(String(ep.id)) ||
          /[Ss]\d+[Ee]\d+/i.test(String(ep.id))))
    ) {
      return false;
    }
    if (ep.isMovie === true || ep.title === "Full Movie") return true;
  }

  if (rawType === "movie" || rawType === "movies" || rawType === "film") {
    return true;
  }
  if (/^movie:/i.test(idStr)) return true;

  if (!rawType && (!Array.isArray(episodes) || episodes.length <= 1)) {
    if (
      Array.isArray(episodes) &&
      episodes.length === 1 &&
      episodes[0]?.season !== undefined &&
      episodes[0]?.season !== null &&
      Number(episodes[0].season) >= 1 &&
      episodes[0]?.title !== "Full Movie"
    ) {
      return false;
    }
    return true;
  }

  return false;
}

export function scoreTitleMatch(candidateTitle, targetQuery) {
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

export function openExternalUrl(url) {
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
