import { M3_SHAPES } from "../tokens/m3Tokens";

/**
 * Standardized Liquid Glass optical presets mapped to Material 3 elevation roles.
 *
 * Rendering strategy (Section 5):
 * - Use 'auto' (SVG displacement refraction in Chromium/Electron, frost fallback elsewhere)
 *   for hero surfaces, floating bars, dialogs, and navigation rails.
 * - Use 'frost' for dense cards/panels to avoid excessive GPU filter work.
 * - Dispersion is kept at 0 by default for Electron performance.
 */
export const GLASS_MATERIAL_PRESETS = {
  /** Level 1: Subtle resting card surface */
  card: {
    material: "frost",
    profile: "squircle",
    finish: "classic",
    radius: M3_SHAPES.large,
    blur: 1,
    frost: 0.72,
    refraction: 24,
    bezel: 10,
    dispersion: 0,
    specular: 0.45,
    elevated: false,
  },
  /** Level 2: Elevated interactive surface / featured panel */
  elevatedCard: {
    material: "auto",
    profile: "squircle",
    finish: "classic",
    radius: M3_SHAPES.large + 4,
    blur: 1.5,
    frost: 0.65,
    refraction: 42,
    bezel: 14,
    dispersion: 0,
    specular: 0.65,
    elevated: true,
  },
  /** Level 3: Navigation rail, floating toolbar, tab bar */
  navigation: {
    material: "auto",
    profile: "squircle",
    finish: "classic",
    radius: M3_SHAPES.extraLarge,
    blur: 1.5,
    frost: 0.75,
    refraction: 38,
    bezel: 12,
    dispersion: 0,
    specular: 0.55,
    elevated: true,
  },
  /** Level 4: Dialogs, popovers, modal sheets */
  floating: {
    material: "auto",
    profile: "squircle",
    finish: "classic",
    radius: M3_SHAPES.extraLarge,
    blur: 2,
    frost: 0.85,
    refraction: 45,
    bezel: 14,
    dispersion: 0,
    specular: 0.6,
    elevated: true,
  },
  /** Cut-slab prism accent for hero badges / media overlays */
  prism: {
    material: "auto",
    profile: "squircle",
    finish: "prism",
    radius: M3_SHAPES.large,
    blur: 0.5,
    frost: 0.15,
    refraction: 32,
    bezel: 9,
    dispersion: 0,
    specular: 0.75,
    elevated: true,
  },
};
