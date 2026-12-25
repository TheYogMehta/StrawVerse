import { test } from "node:test";
import assert from "node:assert/strict";

function fakeRoot() {
  const attrs = {};
  return {
    attrs,
    style: { setProperty() {}, removeProperty() {} },
    setAttribute: (k, v) => (attrs[k] = String(v)),
    removeAttribute: (k) => delete attrs[k],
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
