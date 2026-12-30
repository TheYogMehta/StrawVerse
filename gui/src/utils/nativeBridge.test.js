import { test } from "node:test";
import assert from "node:assert/strict";

// A set sharedStateAPI keeps nativeBridge.js from installing its REST polyfill
globalThis.window = { sharedStateAPI: {} };
const { isIOSApp } = await import("./nativeBridge.js");

test("isIOSApp is true only when Capacitor's platform is ios", () => {
  delete window.Capacitor;
  assert.equal(isIOSApp(), false);
  window.Capacitor = {};
  assert.equal(isIOSApp(), false);
  for (const platform of ["android", "web", "IOS"]) {
    window.Capacitor = { getPlatform: () => platform };
    assert.equal(isIOSApp(), false, platform);
  }
  window.Capacitor = { getPlatform: () => "ios" };
  assert.equal(isIOSApp(), true);
});
