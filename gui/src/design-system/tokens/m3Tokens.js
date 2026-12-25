/**
 * Centralized Material Design 3 Tokens
 * Aligned with https://m3.material.io/styles
 */

export const M3_SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
};

export const M3_SHAPES = {
  extraSmall: 4,   // Badges, small indicators
  small: 8,        // Filter chips, compact inputs
  medium: 12,      // Text fields, list items, small cards
  large: 16,       // Standard cards, navigation rail items
  extraLarge: 28,  // Dialogs, bottom sheets, floating hero panels
  full: 9999,      // Pill buttons, switches, FAB pills
};

export const M3_TYPOGRAPHY = {
  displaySmall: { size: "36px", lineHeight: "44px", weight: 700, tracking: "-0.02em" },
  headlineMedium: { size: "28px", lineHeight: "36px", weight: 600, tracking: "-0.015em" },
  headlineSmall: { size: "24px", lineHeight: "32px", weight: 600, tracking: "-0.01em" },
  titleLarge: { size: "22px", lineHeight: "28px", weight: 600, tracking: "0em" },
  titleMedium: { size: "16px", lineHeight: "24px", weight: 600, tracking: "0.009em" },
  titleSmall: { size: "14px", lineHeight: "20px", weight: 600, tracking: "0.007em" },
  bodyLarge: { size: "16px", lineHeight: "24px", weight: 400, tracking: "0.015em" },
  bodyMedium: { size: "14px", lineHeight: "20px", weight: 400, tracking: "0.015em" },
  bodySmall: { size: "12px", lineHeight: "16px", weight: 400, tracking: "0.025em" },
  labelLarge: { size: "14px", lineHeight: "20px", weight: 600, tracking: "0.007em" },
  labelMedium: { size: "12px", lineHeight: "16px", weight: 600, tracking: "0.03em" },
  labelSmall: { size: "11px", lineHeight: "16px", weight: 600, tracking: "0.04em" },
};

export const M3_COLOR_ROLES = {
  light: {
    primary: "#6750a4",
    secondary: "#625b71",
    tertiary: "#7d5260",
    error: "#b3261e",
    background: "#f6f4fb",
    onBackground: "#1c1b1f",
  },
  dark: {
    primary: "#8b5cf6",
    secondary: "#3b82f6",
    tertiary: "#ec4899",
    error: "#ff4245",
    background: "#0e0f12",
    onBackground: "#f3f4f6",
  },
};
