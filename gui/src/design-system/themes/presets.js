/**
 * Single source of truth for StrawVerse theme presets.
 *
 * Existing Liquid Glass presets preserve their exact legacy color values.
 * Full visual skins (legacy, obsidian-studio, paper-print, amoled-pure) supply
 * `surfaceTokens` and `defaultTranslucency: 0` so applyThemeVars can apply
 * crisp matte/paper/OLED surfaces without relying on CSS !important wars.
 */

export const PRESET_THEMES = [
  {
    id: "default",
    name: "Midnight Obsidian",
    tagline: "Liquid Glass default",
    mode: "dark",
    surface: "glass",
    primary: "#8b5cf6",
    secondary: "#3b82f6",
    sidebarActive: "#ec4899",
    text: "#f3f4f6",
    bg: "#0f0d19",
    defaultTranslucency: 100,
  },
  {
    id: "legacy",
    name: "Legacy Classic",
    tagline: "Pre-Liquid Glass v13 UI",
    mode: "dark",
    surface: "matte",
    primary: "#7c3aed",
    secondary: "#60a5fa",
    sidebarActive: "#7c3aed",
    text: "#f3f4f6",
    bg: "#0e0f12",
    defaultTranslucency: 0,
    surfaceTokens: {
      bgSecondary: "#16181f",
      bgTertiary: "#1f222d",
      border: "#262936",
      glassBorder: "rgba(255, 255, 255, 0.05)",
      textMuted: "#9ca3af",
      lqTint: "#16181f",
      lqTintDeep: "#111319",
      lqRimHi: "rgba(255, 255, 255, 0.07)",
      lqRimLo: "rgba(255, 255, 255, 0.04)",
      shadow: "0 6px 20px rgba(0, 0, 0, 0.45)",
    },
  },
  {
    id: "obsidian-studio",
    name: "Obsidian Studio",
    tagline: "Neutral charcoal & emerald",
    mode: "dark",
    surface: "matte",
    primary: "#10b981",
    secondary: "#38bdf8",
    sidebarActive: "#10b981",
    text: "#f4f4f5",
    bg: "#0b0c0e",
    defaultTranslucency: 0,
    surfaceTokens: {
      bgSecondary: "#121418",
      bgTertiary: "#1a1d24",
      border: "rgba(255, 255, 255, 0.08)",
      glassBorder: "rgba(255, 255, 255, 0.06)",
      textMuted: "#a1a1aa",
      lqTint: "#121418",
      lqTintDeep: "#0e1014",
      lqRimHi: "rgba(255, 255, 255, 0.09)",
      lqRimLo: "rgba(255, 255, 255, 0.04)",
      shadow: "0 8px 24px rgba(0, 0, 0, 0.42)",
    },
  },
  {
    id: "paper-print",
    name: "Paper Print",
    tagline: "Warm archival manga light",
    mode: "light",
    surface: "paper",
    primary: "#c2410c",
    secondary: "#3730a3",
    sidebarActive: "#c2410c",
    text: "#181715",
    bg: "#f7f5f0",
    defaultTranslucency: 0,
    surfaceTokens: {
      bgSecondary: "#ffffff",
      bgTertiary: "#efece4",
      border: "#ddd8ce",
      glassBorder: "rgba(24, 23, 21, 0.09)",
      textMuted: "#57534e",
      lqTint: "#ffffff",
      lqTintDeep: "#f2efe8",
      lqRimHi: "rgba(255, 255, 255, 0.9)",
      lqRimLo: "rgba(24, 23, 21, 0.12)",
      shadow: "0 2px 10px rgba(24, 23, 21, 0.06)",
    },
  },
  {
    id: "amoled-pure",
    name: "AMOLED Pure",
    tagline: "Deep OLED near-black",
    mode: "dark",
    surface: "oled",
    primary: "#e11d48",
    secondary: "#f59e0b",
    sidebarActive: "#e11d48",
    text: "#f4f4f6",
    bg: "#050507",
    defaultTranslucency: 0,
    surfaceTokens: {
      bgSecondary: "#0b0b0f",
      bgTertiary: "#14141b",
      border: "rgba(255, 255, 255, 0.09)",
      glassBorder: "rgba(255, 255, 255, 0.07)",
      textMuted: "#9494a3",
      lqTint: "#0b0b0f",
      lqTintDeep: "#07070a",
      lqRimHi: "rgba(255, 255, 255, 0.1)",
      lqRimLo: "rgba(255, 255, 255, 0.05)",
      shadow: "0 4px 16px rgba(0, 0, 0, 0.7)",
    },
  },
  {
    id: "cyberpunk",
    name: "Cyberpunk Neon",
    tagline: "Electric cyan & rose",
    mode: "dark",
    surface: "glass",
    primary: "#06b6d4",
    secondary: "#f43f5e",
    sidebarActive: "#eab308",
    text: "#e2f8ff",
    bg: "#070b19",
    defaultTranslucency: 100,
  },
  {
    id: "emerald",
    name: "Emerald Forest",
    tagline: "Deep forest glass",
    mode: "dark",
    surface: "glass",
    primary: "#10b981",
    secondary: "#34d399",
    sidebarActive: "#fbbf24",
    text: "#e6f9f3",
    bg: "#051a14",
    defaultTranslucency: 100,
  },
  {
    id: "sunset",
    name: "Sunset Romance",
    tagline: "Warm coral & amber",
    mode: "dark",
    surface: "glass",
    primary: "#ff6b6b",
    secondary: "#ffa502",
    sidebarActive: "#ff4757",
    text: "#ffeef2",
    bg: "#1e0a1c",
    defaultTranslucency: 100,
  },
  {
    id: "crimson",
    name: "Crimson Blood",
    tagline: "Ruby & deep plum",
    mode: "dark",
    surface: "glass",
    primary: "#e11d48",
    secondary: "#9333ea",
    sidebarActive: "#f43f5e",
    text: "#ffe8eb",
    bg: "#180509",
    defaultTranslucency: 100,
  },
  {
    id: "cosmic",
    name: "Cosmic",
    tagline: "Gradient cyan & violet",
    mode: "dark",
    surface: "glass",
    primary: "#22d3ee",
    secondary: "#8b5cf6",
    sidebarActive: "#f472b6",
    text: "#eef6ff",
    bg: "#02040c",
    defaultTranslucency: 100,
  },
  {
    id: "daylight",
    name: "Clean Daylight",
    tagline: "Frosted light glass",
    mode: "light",
    surface: "glass",
    primary: "#6750a4",
    secondary: "#2563eb",
    sidebarActive: "#7c3aed",
    text: "#111827",
    bg: "#f5f4f8",
    defaultTranslucency: 100,
  },
];

const PRESET_MAP = new Map(PRESET_THEMES.map((preset) => [preset.id, preset]));

/**
 * Look up a preset definition by its ID.
 * Returns null for unknown IDs or "custom".
 */
export function getPresetById(id) {
  if (typeof id !== "string" || !id || id === "custom") return null;
  return PRESET_MAP.get(id) || null;
}

/**
 * Strict allowlist check before reflecting a preset ID into data-theme-preset.
 */
export function isValidPresetId(id) {
  return getPresetById(id) !== null;
}
