import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.window = {};
const { startView } = await import("./common.js");
const settings = { view: "settings", params: { tab: "appearance" } };
const home = { view: "home", params: {} };

test("desktop and Android start at Home even with the UI test view set", () => {
  window.__STRAWVERSE_UITEST_VIEW__ = settings;
  delete window.Capacitor;
  assert.deepEqual(startView(), home);
  window.Capacitor = { getPlatform: () => "android" };
  assert.deepEqual(startView(), home);
});

test("iOS starts at the UI test view when the Debug hook set one, else at Home", () => {
  window.Capacitor = { getPlatform: () => "ios" };
  window.__STRAWVERSE_UITEST_VIEW__ = settings;
  assert.deepEqual(startView(), settings);
  delete window.__STRAWVERSE_UITEST_VIEW__;
  assert.deepEqual(startView(), home);
});
