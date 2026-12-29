import { test } from "node:test";
import assert from "node:assert/strict";
import { createAndroidWatchTogether } from "./androidBridge.js";

function fakePlugin() {
  const calls = [];
  let listener = null;
  return {
    calls,
    fire: (e) => listener(e),
    addListener: (name, cb) => {
      calls.push(["addListener", name]);
      listener = cb;
    },
    takeLink: async () => (
      calls.push(["takeLink"]),
      { link: "strawverse://x" }
    ),
    setInRoom: async (o) => calls.push(["setInRoom", o]),
    player: async (o) => (calls.push(["player", o]), { success: true }),
  };
}

function setup() {
  const plugin = fakePlugin();
  const emitted = [];
  const loads = [];
  const wt = createAndroidWatchTogether(plugin, {
    emit: (channel, data) => emitted.push([channel, data]),
    localLoad: (options) => loads.push(options),
  });
  return { plugin, wt, emitted, loads };
}

test("android bridge: player events reach the app's listeners", () => {
  const { plugin, emitted } = setup();
  plugin.fire({
    channel: "mpv-progress",
    data: { currentTime: 5, paused: false },
  });
  plugin.fire({ channel: "mpv-file-loaded" });
  plugin.fire({ channel: "mpv-talk", data: "press" });
  plugin.fire({ channel: "mpv-chat-send", data: "hi" });
  plugin.fire({ channel: "watch-together-hidden" });
  assert.deepEqual(emitted, [
    ["mpv-progress", { currentTime: 5, paused: false }],
    ["mpv-file-loaded", undefined],
    ["mpv-talk", "press"],
    ["mpv-chat-send", "hi"],
    ["watch-together-hidden", undefined],
  ]);
});

test("android bridge: unknown channels are dropped", () => {
  const { plugin, emitted, loads } = setup();
  plugin.fire({ channel: "open-external", data: { url: "https://x" } });
  plugin.fire({ channel: "__proto__" });
  plugin.fire(null);
  plugin.fire({});
  assert.deepEqual(emitted, []);
  assert.deepEqual(loads, []);
});

test("android bridge: an episode the native player opened is a local load", () => {
  const { plugin, emitted, loads } = setup();
  const options = { mediaId: "show", episodeId: "show|2", episode: 2 };
  plugin.fire({ channel: "native-local-load", data: options });
  assert.deepEqual(loads, [options]);
  assert.deepEqual(emitted, []);
});

test("android bridge: room actions go to the native player", async () => {
  const { plugin, wt } = setup();
  assert.deepEqual(await wt.mpv({ op: "pause" }), { success: true });
  assert.equal(await wt.takeLink(), "strawverse://x");
  wt.setInRoom(true);
  wt.setInRoom("yes");
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(plugin.calls.slice(1), [
    ["player", { action: { op: "pause" } }],
    ["takeLink"],
    ["setInRoom", { inRoom: true }],
    ["setInRoom", { inRoom: false }],
  ]);
});

test("android bridge: no pending link is null", async () => {
  const plugin = fakePlugin();
  plugin.takeLink = async () => ({});
  const wt = createAndroidWatchTogether(plugin, { emit() {}, localLoad() {} });
  assert.equal(await wt.takeLink(), null);
});
