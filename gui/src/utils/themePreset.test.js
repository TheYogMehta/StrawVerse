import { test } from "node:test";
import assert from "node:assert/strict";

function fakeRoot() {
  const attrs = {};
  const vars = {};
  return {
    attrs,
    vars,
    style: {
      setProperty: (k, v) => {
        vars[k] = String(v);
      },
      removeProperty: (k) => {
        delete vars[k];
      },
    },
    setAttribute: (k, v) => {
      attrs[k] = String(v);
    },
    removeAttribute: (k) => {
      delete attrs[k];
    },
    classList: { add() {}, remove() {} },
  };
}
const root = fakeRoot();
globalThis.document = { documentElement: root };
globalThis.window = { dispatchEvent() {} };
globalThis.CustomEvent ??= class {
  constructor(t, o) {
    this.type = t;
    this.detail = o?.detail;
  }
};
const { applyThemeVars } = await import("./common.js");
const { PRESET_THEMES, getPresetById, isValidPresetId } = await import(
  "../design-system/themes/presets.js"
);

test("picking a preset marks the page with it", () => {
  applyThemeVars({ themePreset: "cosmic" });
  assert.equal(root.attrs["data-theme-preset"], "cosmic");
});

test("custom colours clear the mark", () => {
  applyThemeVars({ themePreset: "cosmic" });
  applyThemeVars({ themePreset: "custom" });
  assert.equal(root.attrs["data-theme-preset"], undefined);
});

test("calls without themePreset leave the mark alone", () => {
  applyThemeVars({ themePreset: "cosmic" });
  applyThemeVars({ themeAccentColor: "#22d3ee" });
  assert.equal(root.attrs["data-theme-preset"], "cosmic");
});

test("preset registry contains unique valid entries and rejects unknown IDs", () => {
  const ids = new Set();
  for (const preset of PRESET_THEMES) {
    assert.match(preset.id, /^[a-z0-9-]+$/);
    assert.equal(ids.has(preset.id), false, `duplicate id: ${preset.id}`);
    ids.add(preset.id);
    assert.equal(isValidPresetId(preset.id), true);
    assert.ok(preset.name && preset.primary && preset.secondary && preset.bg);
    assert.ok(preset.mode === "dark" || preset.mode === "light");
    assert.ok(
      ["glass", "matte", "paper", "oled"].includes(preset.surface),
      `invalid surface: ${preset.surface}`,
    );
  }
  assert.equal(isValidPresetId("custom"), false);
  assert.equal(isValidPresetId("unknown-theme"), false);
  assert.equal(isValidPresetId('legacy"][onclick="alert(1)'), false);
  assert.equal(getPresetById("missing"), null);
});

test("unknown preset IDs are stripped from data-theme-preset", () => {
  applyThemeVars({ themePreset: "legacy" });
  assert.equal(root.attrs["data-theme-preset"], "legacy");

  applyThemeVars({ themePreset: "not-a-real-preset" });
  assert.equal(root.attrs["data-theme-preset"], undefined);
});

test("full skin presets apply exact surface tokens without solid-mode border clobbering", () => {
  for (const id of ["legacy", "obsidian-studio", "paper-print", "amoled-pure"]) {
    const preset = getPresetById(id);
    assert.ok(preset?.surfaceTokens, `${id} should define surfaceTokens`);
    applyThemeVars({
      themePreset: id,
      themeBgColor: preset.bg,
      themeTextColor: preset.text,
      themeAccentColor: preset.primary,
      themeSecondaryColor: preset.secondary,
      themeSidebarColor: preset.sidebarActive,
      glassTranslucency: preset.defaultTranslucency,
    });
    assert.equal(root.attrs["data-theme-preset"], id);
    assert.equal(root.attrs["data-glass-solid"], undefined);
    assert.equal(root.vars["--bg-secondary"], preset.surfaceTokens.bgSecondary);
    assert.equal(root.vars["--bg-tertiary"], preset.surfaceTokens.bgTertiary);
    assert.equal(root.vars["--border"], preset.surfaceTokens.border);
    assert.equal(root.vars["--text-muted"], preset.surfaceTokens.textMuted);
    assert.equal(root.vars["--lq-blur"], "0px");
  }
});

test("switching from a full skin back to custom removes preset shadow override", () => {
  const legacy = getPresetById("legacy");
  applyThemeVars({
    themePreset: "legacy",
    themeBgColor: legacy.bg,
    glassTranslucency: 0,
  });
  assert.equal(root.vars["--lq-shadow"], legacy.surfaceTokens.shadow);

  applyThemeVars({
    themePreset: "custom",
    themeBgColor: "#0f0d19",
    glassTranslucency: 100,
  });
  assert.equal(root.attrs["data-theme-preset"], undefined);
  assert.equal(root.vars["--lq-shadow"], undefined);
});
