// Watch Together on Android: the room runs in this page, the episode plays in the
// native player (PlayerActivity). The WatchTogether plugin carries both ways.

// What the native side may send; same channel names as the desktop app's.
const CHANNELS = new Set([
  "mpv-progress",
  "mpv-file-loaded",
  "mpv-closed",
  "mpv-setting-changed",
  "mpv-talk",
  "mpv-chat-send",
  "watch-together-link",
  "watch-together-hidden",
]);

// emit(channel, data): the bridge's on() listeners; localLoad(options): the native
// player opened an episode (including its own next/previous).
export function createAndroidWatchTogether(plugin, { emit, localLoad }) {
  plugin.addListener("event", (e) => {
    if (!e || typeof e.channel !== "string") return;
    if (e.channel === "native-local-load") localLoad(e.data);
    else if (CHANNELS.has(e.channel)) emit(e.channel, e.data);
  });
  return {
    takeLink: async () => (await plugin.takeLink())?.link || null,
    setInRoom: (inRoom) => {
      plugin.setInRoom({ inRoom: inRoom === true }).catch(() => {});
    },
    mpv: (action) => plugin.player({ action }),
  };
}
