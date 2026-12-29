// Opens an episode in the Android app's native player (PlayerActivity) with the
// user's player settings.
export async function playOnAndroid(options) {
  let autoSkipIntro = false;
  let autoPlayNextEpisode = true;
  let playerSpeed = 1.0;
  let preferredSubtitleLanguages = ["English"];
  if (window.sharedStateAPI && window.sharedStateAPI.getSettings) {
    try {
      const sRes = await window.sharedStateAPI.getSettings([
        "autoSkipIntro",
        "autoPlayNextEpisode",
        "playerSpeed",
        "preferredSubtitleLanguages",
      ]);
      if (sRes?.settings?.autoSkipIntro !== undefined) {
        autoSkipIntro = Boolean(sRes.settings.autoSkipIntro);
      }
      if (sRes?.settings?.autoPlayNextEpisode !== undefined) {
        autoPlayNextEpisode = Boolean(sRes.settings.autoPlayNextEpisode);
      }
      if (sRes?.settings?.playerSpeed !== undefined) {
        const spd = parseFloat(sRes.settings.playerSpeed);
        if (!isNaN(spd) && spd > 0) playerSpeed = spd;
      }
      if (Array.isArray(sRes?.settings?.preferredSubtitleLanguages)) {
        preferredSubtitleLanguages = sRes.settings.preferredSubtitleLanguages;
      }
    } catch (_) {}
  }
  return window.Capacitor.Plugins.CloudflareBypass.playVideo({
    ...options,
    episodesList: JSON.stringify(options.episodesList || []),
    autoSkipIntro,
    autoPlayNextEpisode,
    playerSpeed,
    preferredSubtitleLanguages,
  }).catch((err) => {
    console.error("Failed to start native player:", err);
  });
}
