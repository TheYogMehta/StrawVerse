const axios = require("axios");
const cheerio = require("cheerio");
const { logger } = require("./AppLogger");
const { mappingRun, mappingQueryOne } = require("./db");
const { isAndroid } = require("./constants");

const MAPPING_API_BASE =
  process.env.MAPPING_API_URL || "https://strawverse.theyogmehta.online";

let isScraping = false;

function parseSchedulePageHtml(html) {
  const $ = cheerio.load(html);
  const items = [];

  // Current LiveChart timetable layout (.lc-timetable-timeslot -> .lc-timetable-anime-block)
  $(".lc-timetable-timeslot").each((_i, slot) => {
    const ts = parseInt(
      $(slot).attr("data-timestamp") ||
        $(slot).find("time[data-timestamp]").attr("data-timestamp"),
      10,
    );
    if (!ts || isNaN(ts)) return;

    $(slot)
      .find(".lc-timetable-anime-block")
      .each((_j, block) => {
        const livechart_id = $(block).attr("data-anime-item-id");
        if (!livechart_id) return;

        const title =
          $(block).find(".lc-timetable-anime-block__title").text().trim() ||
          $(block).attr("data-anime-item-romanized-native-title") ||
          "";
        let image =
          $(block).find("img.lc-timetable-anime-block__poster").attr("src") ||
          "";
        if (image.startsWith("//")) image = "https:" + image;

        const epText = (
          $(block).find(".lc-timetable-anime-block__label strong").text() ||
          $(block).find(".lc-timetable-anime-block__label").text() ||
          ""
        ).toLowerCase();

        let ep = null;
        const m = epText.match(/ep\s*(\d+)/i);
        if (m) {
          ep = parseInt(m[1], 10);
        } else {
          const d = epText.match(/(\d+)/);
          ep = d ? parseInt(d[1], 10) : 1;
        }
        if (!ep || isNaN(ep)) ep = 1;

        items.push({
          Episode: ep,
          date: ts,
          MalId: null,
          livechart_id: String(livechart_id),
          title,
          image,
        });
      });
  });

  if (items.length > 0) return items;

  // Legacy fallback (article[data-anime-id])
  return $("article[data-anime-id]")
    .map((_i, ele) => {
      const livechart_id = $(ele).attr("data-anime-id");
      if (!livechart_id) return null;

      const timeEl = $(ele).find("a > time");
      const date = parseInt(timeEl?.attr("data-timestamp"), 10);
      if (!date || isNaN(date)) return null;

      const epText = timeEl?.closest("a")?.find("span")?.text()?.toLowerCase();
      let ep = null;
      if (epText?.length === 0) {
        ep = 1;
      } else if (epText?.includes("-")) {
        const range = epText.split("-").map((x) => parseInt(x.trim(), 10));
        ep = range.length > 1 ? Math.min(...range) : range[0];
      } else if (epText) {
        ep = parseInt(epText.replace(/[^\d]/g, ""), 10);
      }
      if (!ep || isNaN(ep)) return null;

      const malHref = $(ele)
        .find(`a[href*="https://myanimelist.net/anime/"]`)
        .first()
        ?.attr("href");
      const malId = malHref ? parseInt(malHref.split("/anime/")[1], 10) : null;

      let title =
        $(ele)
          .find(".anime-title, .anime-card-title, h3, h4")
          .first()
          ?.text()
          ?.trim() || "";
      if (!title) {
        $(ele)
          .find("a")
          .each((_idx, a) => {
            const text = $(a).text()?.trim();
            if (
              text &&
              !text.includes("MyAnimeList") &&
              !text.includes("Official Site")
            ) {
              title = text;
              return false;
            }
          });
      }

      const imgEle = $(ele).find("img").first();
      let image = imgEle?.attr("src") || imgEle?.attr("data-src") || "";
      if (image.startsWith("//")) image = "https:" + image;

      return {
        Episode: ep,
        date,
        MalId: malId && !isNaN(malId) ? malId : null,
        livechart_id: String(livechart_id),
        title,
        image,
      };
    })
    .get()
    .filter((item) => item?.Episode && item?.date && item?.livechart_id);
}

async function scrapeLiveChartScheduleUrl(url) {
  const { data: html } = await axios.get(url, {
    timeout: 20000,
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      Cookie: `preferences.schedule=${encodeURIComponent(
        JSON.stringify({
          layout: "full",
          start: "today",
          sort: "release_date",
          sort_dir: "asc",
          included_marks: { unmarked: true },
        }),
      )}`,
    },
  });

  const schedules = parseSchedulePageHtml(html);
  if (schedules.length === 0) return [];

  // Update local mapping.db immediately
  const nowSec = Math.floor(Date.now() / 1000);
  await mappingRun("DELETE FROM next_episodes WHERE date < ?", [
    nowSec - 36 * 3600,
  ]).catch(() => {});
  for (const s of schedules) {
    if (s.MalId) {
      await mappingRun(
        "UPDATE anime SET livechart_id = ? WHERE malid = ? AND (livechart_id IS NULL OR livechart_id != ?)",
        [s.livechart_id, s.MalId, s.livechart_id],
      ).catch(() => {});
    }
    await mappingRun(
      `INSERT INTO next_episodes (livechart_id, episode, date, title, image)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(livechart_id, episode) DO UPDATE SET
         date = excluded.date,
         title = COALESCE(NULLIF(excluded.title, ''), next_episodes.title),
         image = COALESCE(NULLIF(excluded.image, ''), next_episodes.image)`,
      [s.livechart_id, s.Episode, s.date, s.title || "", s.image || ""],
    ).catch(() => {});
  }

  return schedules;
}

async function checkAndContributeLiveChartSchedule() {
  // Handled directly via WebSocket scrape_task events in wsClient.js
  return;
}

module.exports = {
  checkAndContributeLiveChartSchedule,
  scrapeLiveChartScheduleUrl,
};
