const express = require("express");
const { logger } = require("../utils/AppLogger");
const {
  downloadAnimeSingle,
  downloadAnimeMulti,
  downloadMangaSingle,
  downloadMangaMulti,
  downloadMovieSingle,
  downloadMovieMulti,
} = require("../download");
const {
  getQueue,
  removeQueue,
  removeMultipleFromQueue,
  pauseQueue,
  resumeQueue,
  isQueuePaused,
} = require("../utils/queue");
const { setKeyValue } = require("../utils/db");
const { fetchEpisodeSources } = require("../utils/AnimeManga");
const { providerFetch } = require("../utils/settings");
const { getHeaders } = require("../utils/proxyHeaders");
const { normalizeLanguage, setEpisodeChoice } = require("../utils/dubLanguage");
const { checkLowDiskSpace, invalidateScanCache } = require("../utils/storageSense");

const router = express.Router();

const SHORT_CODE_MAP = {
  japanese: "jp",
  ja: "jp",
  jpn: "jp",
  english: "en",
  eng: "en",
  hindi: "hi",
  hin: "hi",
  tamil: "ta",
  tam: "ta",
  telugu: "te",
  tel: "te",
  chinese: "zh",
  chi: "zh",
  zho: "zh",
  korean: "ko",
  kor: "ko",
  spanish: "es",
  spa: "es",
  portuguese: "pt",
  por: "pt",
  french: "fr",
  fre: "fr",
  fra: "fr",
  german: "de",
  ger: "de",
  deu: "de",
  italian: "it",
  ita: "it",
  russian: "ru",
  rus: "ru",
  arabic: "ar",
  ara: "ar",
  bengali: "bn",
  ben: "bn",
  malayalam: "ml",
  mal: "ml",
  kannada: "kn",
  kan: "kn",
  marathi: "mr",
  mar: "mr",
};

function shortLangCode(name, lang) {
  const cleaned = cleanAudioLabel(name, lang)
    .replace(/\s+(?:by|from)\s+.*$/i, "")
    .trim();
  const rawLang = String(lang || "")
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0];
  if (SHORT_CODE_MAP[rawLang]) return SHORT_CODE_MAP[rawLang];
  if (/^[a-z]{2}$/.test(rawLang)) return rawLang;
  const norm = normalizeLanguage(cleaned);
  if (norm) return SHORT_CODE_MAP[norm] || norm.slice(0, 2);
  const firstWord = cleaned.toLowerCase().replace(/[^a-z]/g, "");
  if (SHORT_CODE_MAP[firstWord]) return SHORT_CODE_MAP[firstWord];
  return firstWord.slice(0, 2) || rawLang.slice(0, 2) || "au";
}

function groupAndNumberTracks(tracks) {
  const groups = new Map();
  for (const t of tracks) {
    const code = shortLangCode(t.name || t.label, t.lang);
    if (!groups.has(code)) groups.set(code, []);
    groups.get(code).push({ ...t, lang: code });
  }
  const out = [];
  for (const [code, list] of groups.entries()) {
    list.forEach((t, idx) => {
      out.push({
        ...t,
        label: idx === 0 ? code : `${code} ${idx + 1}`,
      });
    });
  }
  return out;
}

function cleanAudioLabel(name, lang) {
  const cleaned = String(name || "")
    .replace(/\s*\([^)]*@[^)]*\)/g, "")
    .replace(/\s*\[[^\]]*\]/g, "")
    .trim();
  return cleaned || String(lang || "Audio").trim();
}

router.post("/api/download/probe-audio", async (req, res) => {
  try {
    const { ep, provider, type = "Anime" } = req.body || {};
    if (!ep) {
      return res.status(400).json({ error: "Missing episode id" });
    }
    const mediaType = type === "Movies" ? "Movies" : "Anime";
    const providerObj = await providerFetch(mediaType, provider);
    const data = await fetchEpisodeSources(providerObj, ep, null);

    const allSources = [
      ...(Array.isArray(data?.sources) ? data.sources : []),
      ...(Array.isArray(data?.sub?.sources) ? data.sub.sources : []),
      ...(Array.isArray(data?.dub?.sources) ? data.dub.sources : []),
      ...(Array.isArray(data?.hsub?.sources) ? data.hsub.sources : []),
    ];

    const qualitySet = new Set();
    for (const s of allSources) {
      const qStr = String(s?.quality || s?.name || "").toLowerCase();
      const match = qStr.match(/(\d+)p/);
      if (match) qualitySet.add(`${match[1]}p`);
    }

    const audioTracks = [];
    const subtitleTracks = [];
    const seenSubUrls = new Set();

    const addSubtitleTrack = (rawName, rawLang, url = "") => {
      const label = cleanAudioLabel(rawName, rawLang);
      const key = `${label.toLowerCase()}|${url || ""}`;
      if (
        label &&
        label.toLowerCase() !== "thumbnails" &&
        !seenSubUrls.has(key)
      ) {
        seenSubUrls.add(key);
        subtitleTracks.push({
          name: rawName || label,
          label,
          lang: String(rawLang || label).trim(),
          url: url || "",
        });
      }
    };

    const rawSubs = [
      ...(Array.isArray(data?.subtitles) ? data.subtitles : []),
      ...(Array.isArray(data?.sub?.subtitles) ? data.sub.subtitles : []),
    ];
    for (const s of rawSubs) {
      if (s && (s.lang || s.label || s.language)) {
        addSubtitleTrack(
          s.label || s.lang || s.language,
          s.lang || s.language,
          s.url,
        );
      }
    }

    const hlsSource = allSources.find(
      (s) => s?.url && (s.isM3U8 || String(s.url).includes(".m3u8")),
    );

    if (Array.isArray(hlsSource?.subtitles)) {
      for (const s of hlsSource.subtitles) {
        if (s && (s.lang || s.label || s.language)) {
          addSubtitleTrack(
            s.label || s.lang || s.language,
            s.lang || s.language,
            s.url,
          );
        }
      }
    }

    if (hlsSource?.url) {
      try {
        const headers = {
          ...getHeaders(hlsSource.url),
          ...(hlsSource.headers || {}),
        };
        const m3u8Res = await global.axios.get(hlsSource.url, {
          headers,
          timeout: 8000,
          responseType: "text",
        });
        const playlist = typeof m3u8Res.data === "string" ? m3u8Res.data : "";
        const lines = playlist.split("\n");

        for (const line of lines) {
          if (line.includes("#EXT-X-MEDIA:TYPE=AUDIO")) {
            const nameMatch = line.match(/NAME="([^"]+)"/i);
            const langMatch = line.match(/LANGUAGE="([^"]+)"/i);
            const name = nameMatch ? nameMatch[1] : "";
            const lang = langMatch ? langMatch[1] : "";
            const label = cleanAudioLabel(name, lang);
            if (label) {
              audioTracks.push({
                name: name || label,
                label,
                lang,
                isDefault: /DEFAULT=YES/i.test(line),
              });
            }
          } else if (line.includes("#EXT-X-MEDIA:TYPE=SUBTITLES")) {
            const nameMatch = line.match(/NAME="([^"]+)"/i);
            const langMatch = line.match(/LANGUAGE="([^"]+)"/i);
            const uriMatch = line.match(/URI="([^"]+)"/i);
            addSubtitleTrack(
              nameMatch ? nameMatch[1] : "",
              langMatch ? langMatch[1] : "",
              uriMatch ? uriMatch[1] : "",
            );
          } else if (line.includes("#EXT-X-STREAM-INF")) {
            const resMatch = line.match(/RESOLUTION=\d+x(\d+)/i);
            if (resMatch) {
              qualitySet.add(`${resMatch[1]}p`);
            }
          }
        }
      } catch (probeErr) {
        logger.warn(
          `[probe-audio] Failed to fetch m3u8 playlist: ${probeErr.message}`,
        );
      }
    }

    if (audioTracks.length === 0) {
      const seenCodes = new Set();
      for (const s of allSources) {
        const rawCode =
          normalizeLanguage(s?.language || s?.lang) ||
          String(s?.language || s?.lang || "")
            .trim()
            .toLowerCase();
        if (!rawCode) continue;
        const code = shortLangCode(rawCode, rawCode);
        if (!seenCodes.has(code)) {
          seenCodes.add(code);
          audioTracks.push({
            name: code,
            label: code,
            lang: code,
            isDefault: false,
            isDubSource: true,
          });
        }
      }
    }

    const groupedAudioTracks = groupAndNumberTracks(audioTracks);
    const groupedSubtitleTracks = groupAndNumberTracks(subtitleTracks);

    const standardOrder = ["1080p", "720p", "480p", "360p"];
    const qualities = standardOrder.filter((q) => qualitySet.has(q));
    for (const q of qualitySet) {
      if (!qualities.includes(q)) qualities.push(q);
    }

    return res.json({
      audioTracks: groupedAudioTracks,
      qualities,
      subtitleTracks: groupedSubtitleTracks,
    });
  } catch (err) {
    logger.warn(`[probe-audio] Error: ${err.message}`);
    return res.json({ audioTracks: [], qualities: [] });
  }
});

// Download API for anime & manga
router.post("/api/download/:AnimeManga/:singleMulti", async (req, res) => {
  let { AnimeManga, singleMulti } = req.params;

  try {
    let MessageData = null;

    if (AnimeManga === "Movies") {
      AnimeManga = "Movies";
    } else if (AnimeManga === "Manga") {
      AnimeManga = "Manga";
    } else {
      AnimeManga = "Anime";
    }

    const isAnime = AnimeManga === "Anime";
    const isMovies = AnimeManga === "Movies";

    const diskGuard = await checkLowDiskSpace();
    if (diskGuard.blocked) {
      return res.status(507).json({
        error: "Low disk space. Downloads paused by Storage Sense.",
        code: "LOW_DISK_SPACE",
        freeBytes: diskGuard.freeBytes,
        thresholdBytes: diskGuard.thresholdBytes,
      });
    }
    invalidateScanCache();

    if (singleMulti === "Single") {
      const {
        id,
        ep,
        Title,
        number,
        provider,
        malid = null,
        subdub = null,
        season = null,
        quality = null,
        selectedSubtitles = null,
        dubLanguage = null,
      } = req.body;
      const targetEpId = ep && typeof ep === "object" ? ep.id : ep;
      if (dubLanguage && (isAnime || isMovies) && targetEpId) {
        const providerObj = await providerFetch(AnimeManga, provider).catch(
          () => null,
        );
        const provName = providerObj?.provider_name || provider;
        const cleanEp = String(targetEpId).replace(/-(sub|dub|hsub|both)$/, "");
        if (provName) setEpisodeChoice(provName, cleanEp, dubLanguage);
      }
      if (isMovies) {
        MessageData = await downloadMovieSingle(
          provider,
          id,
          targetEpId,
          number,
          Title,
          true,
          null,
          null,
          false,
          malid,
          subdub,
          season,
          quality,
          selectedSubtitles,
        );
      } else if (isAnime) {
        MessageData = await downloadAnimeSingle(
          provider,
          id,
          targetEpId,
          number,
          Title,
          true,
          null,
          null,
          false,
          malid,
          subdub,
          quality,
          selectedSubtitles,
        );
      } else {
        MessageData = await downloadMangaSingle(
          provider,
          id,
          targetEpId,
          number,
          Title,
          true,
          null,
          null,
          false,
          malid,
        );
      }
    } else if (singleMulti === "Multi") {
      const {
        id,
        Episodes,
        Chapters,
        Title,
        SubDub,
        provider,
        malid = null,
        quality = null,
        selectedSubtitles = null,
        dubLanguage = null,
      } = req.body;
      if (dubLanguage && (isAnime || isMovies) && Array.isArray(Episodes)) {
        const providerObj = await providerFetch(AnimeManga, provider).catch(
          () => null,
        );
        const provName = providerObj?.provider_name || provider;
        if (provName) {
          for (const item of Episodes) {
            const rawEpId = item && typeof item === "object" ? item.id : item;
            if (!rawEpId) continue;
            const cleanEp = String(rawEpId).replace(
              /-(sub|dub|hsub|both)$/,
              "",
            );
            setEpisodeChoice(provName, cleanEp, dubLanguage);
          }
        }
      }
      if (isMovies) {
        MessageData = await downloadMovieMulti(
          provider,
          id,
          Episodes,
          Title,
          SubDub,
          malid,
          quality,
          selectedSubtitles,
        );
      } else if (isAnime) {
        MessageData = await downloadAnimeMulti(
          provider,
          id,
          Episodes,
          Title,
          SubDub,
          malid,
          quality,
          selectedSubtitles,
        );
      } else {
        MessageData = await downloadMangaMulti(
          provider,
          id,
          Chapters,
          Title,
          malid,
        );
      }
    }

    return res.json(MessageData);
  } catch (err) {
    logger.error(`Error in /api/download: ${err.message}`);
    return res.json({ error: true, message: err?.message });
  }
});

// Get current downloads state
router.post("/downloads", async (req, res) => {
  let queue = (await getQueue()) ?? [];

  let activeItem = queue.find(
    (item) =>
      item.totalSegments > 0 ||
      (item.caption && item.caption.includes("Downloading")),
  );
  let activeTasks = activeItem ? [activeItem] : [];
  let upcomingQueue = activeItem
    ? queue.filter((item) => item?.epid !== activeItem.epid)
    : queue;

  let Response = {
    caption:
      activeTasks.length > 0 ? activeTasks[0].caption : "Nothing in progress",
    activeTasks: activeTasks.map((task) => ({
      caption: task.caption,
      totalSegments: task.totalSegments,
      currentSegments: task.currentSegments,
      epid: task.epid,
      id: task.id,
      malid: task.malid,
      EpNum: task.EpNum,
      Title: task.Title,
      Type: task.Type,
      season:
        task.season !== undefined && task.season !== null
          ? task.season
          : task.config?.season !== undefined
            ? task.config.season
            : null,
      concurrency: task.concurrency,
      lastTestedConcurrency: task.lastTestedConcurrency,
    })),
    queue: upcomingQueue.map((item) => ({
      epid: item.epid,
      id: item.id,
      malid: item.malid,
      EpNum: item.EpNum,
      Title: item.Title,
      Type: item.Type,
      caption: item.caption,
      isSingleMovie: item.isSingleMovie,
      config: item.config
        ? {
            quality: item.config.quality,
            season: item.config.season,
            isSingleMovie: item.config.isSingleMovie,
          }
        : undefined,
      season:
        item.season !== undefined && item.season !== null
          ? item.season
          : item.config?.season !== undefined
            ? item.config.season
            : null,
    })),
    isPaused: isQueuePaused(),
  };

  if (activeTasks.length > 0) {
    const first = activeTasks[0];
    Response.totalSegments = first.totalSegments;
    Response.currentSegments = first.currentSegments;
    Response.epid = first.epid;
    Response.id = first.id;
    Response.malid = first.malid;
    Response.EpNum = first.EpNum;
    Response.Title = first.Title;
    Response.Type = first.Type;
    Response.season =
      first.season !== undefined && first.season !== null
        ? first.season
        : first.config?.season !== undefined
          ? first.config.season
          : null;
  }

  return res.json(Response);
});

// Pause queue
router.post("/api/download/pause", async (req, res) => {
  try {
    await pauseQueue();
    const queue = (await getQueue()) ?? [];
    global.sendToRenderer("download-logger", {
      queue,
      isPaused: true,
      message: "Queue paused",
    });
    return res.json({ message: "Queue paused successfully", isPaused: true });
  } catch (err) {
    return res.status(500).json({ error: true, message: err.message });
  }
});

// Resume queue
router.post("/api/download/resume", async (req, res) => {
  try {
    await resumeQueue();
    const queue = (await getQueue()) ?? [];
    global.sendToRenderer("download-logger", {
      queue,
      isPaused: false,
      message: "Queue resumed",
    });
    return res.json({ message: "Queue resumed successfully", isPaused: false });
  } catch (err) {
    return res.status(500).json({ error: true, message: err.message });
  }
});

// Save custom local card order
router.post("/api/local/reorder", async (req, res) => {
  try {
    const { key, order } = req.body;
    if (
      key &&
      Array.isArray(order) &&
      (key.startsWith("Anime_local_") || key.startsWith("Manga_local_"))
    ) {
      await setKeyValue("Settings", `custom_order_${key}`, order);
    }
    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ error: true, message: err.message });
  }
});

// Remove from queue or remove all
router.post("/api/download/remove", async (req, res) => {
  try {
    const { AnimeEpId } = req.body;

    if (AnimeEpId) {
      let queue = await removeQueue(AnimeEpId);

      const itemWithSegments = queue?.find((item) => item.totalSegments > 0);
      if (itemWithSegments) {
        let caption = itemWithSegments.caption;
        if (!caption) {
          const qualStr = itemWithSegments.config?.quality
            ? ` ( ${itemWithSegments.config.quality} )`
            : "";
          if (
            itemWithSegments.Type === "Anime" ||
            itemWithSegments.Type === "Movies"
          ) {
            caption = `Downloading EP ${itemWithSegments.EpNum} ${itemWithSegments.Title}${qualStr}`;
          } else if (itemWithSegments.Type === "Manga") {
            caption = `Downloading CHP ${itemWithSegments.EpNum || itemWithSegments.ChapterTitle} ${itemWithSegments.Title}${qualStr}`;
          } else {
            caption = "Downloading...";
          }
        }
        global.sendToRenderer("download-logger", {
          caption,
          totalSegments: itemWithSegments.totalSegments,
          currentSegments: itemWithSegments.currentSegments,
          epid: itemWithSegments.epid,
          queue,
          isPaused: isQueuePaused(),
        });
      } else {
        global.sendToRenderer("download-logger", {
          queue,
          message: "Queue is empty",
          isPaused: isQueuePaused(),
        });
      }

      return res.json({ message: `Item with ID ${AnimeEpId} removed` });
    }

    const queue = await getQueue();
    const epidsToRemove = queue
      .filter((item) => item.totalSegments <= 0)
      .map((item) => item.epid);
    const updatedQueue = await removeMultipleFromQueue(epidsToRemove);

    global.sendToRenderer("download-logger", {
      queue: updatedQueue,
      isPaused: isQueuePaused(),
    });

    res.json({ message: "All items removed" });
  } catch (err) {
    logger.error(`Error Removing ${req?.body?.AnimeEpId ? "Ep" : "Ep(s)"}`);
    logger.error(`Error message: ${err.message}`);
    logger.error(`Stack trace: ${err.stack}`);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

module.exports = router;
