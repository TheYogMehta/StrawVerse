// CI only, never shipped: ios.yml copies this into the Simulator app's extension folder, so the
// backend's own download API fetches the runner's local HLS stream of the js-remux fixtures
// (Big Buck Bunny, CC BY 3.0, see capacitor/test-fixtures/js-remux/README.md), and the native
// player streams it (AppUITests/PlayerUITests.swift).
const hls = { url: "http://127.0.0.1:18546/ci.m3u8", isM3U8: true, quality: "360p" };
// No URL: /api/watch/server asks processServer below, which finds nothing
const unresolved = { name: "Unresolvable", quality: "720p", isUnresolved: true, linkId: "ci-none" };

module.exports = {
  name: "citest",
  async AnimeInfo() {
    return null;
  },
  // Episode 1 is the downloaded one, with an SRT and a VTT of one English cue that the download saves as
  // subs/1Ep.en.srt and subs/1Ep.eng.vtt, as a provider's "English" and "English [CC]" tracks are saved;
  // 2 streams with an SRT and an intro; 3 has no working server.
  // PlayerUITests plays 2 and 3 with this list as the GUI's episodesList.
  async fetchEpisode() {
    return {
      episodes: [
        { id: "ci-local-1", number: 1, title: "Episode 1", langs: ["sub"] },
        { id: "ci-stream-2", number: 2, title: "Episode 2", langs: ["softsub"] },
        { id: "ci-fail-3", number: 3, title: "Episode 3", langs: ["softdub"] },
      ],
      hasNextPage: false,
    };
  },
  async fetchEpisodeSources(episodeId) {
    if (episodeId === "ci-stream-2") {
      return {
        sources: [unresolved, hls],
        subtitles: [{ url: "http://127.0.0.1:18546/ci.srt", lang: "English" }],
        skipTimes: [{ skip_type: "op", interval: { start_time: 0, end_time: 5 } }],
      };
    }
    if (episodeId === "ci-fail-3") {
      return {
        sources: [unresolved, { url: "http://127.0.0.1:18546/missing.m3u8", isM3U8: true, quality: "360p" }],
        subtitles: [],
      };
    }
    if (episodeId === "ci-local-1") {
      return {
        sources: [hls],
        subtitles: [
          { url: "http://127.0.0.1:18546/ci-sidecar.srt", lang: "English" },
          { url: "http://127.0.0.1:18546/ci-sidecar.vtt", lang: "English [CC]" },
        ],
      };
    }
    return { sources: [hls], subtitles: [] };
  },
  async processServer() {
    return null;
  },
};
