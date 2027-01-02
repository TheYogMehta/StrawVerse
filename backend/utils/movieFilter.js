const {
  normalizeMediaKind,
  detectIsSingleMovie,
  extractYearFromDate,
  parseTags,
} = require("./constants");

function parseTagList(raw) {
  return parseTags(raw);
}

function resolveMovieKind(item) {
  if (!item || typeof item !== "object") return null;

  const byType = normalizeMediaKind(item.type);
  if (byType) return byType;

  if (item.id !== null && item.id !== undefined) {
    const idStr = String(item.id).trim();
    if (/^movie:/i.test(idStr)) return "movie";
    if (/^tv:/i.test(idStr)) return "tv";
  }

  if (typeof item.isSingleMovie === "boolean") {
    return item.isSingleMovie ? "movie" : "tv";
  }

  if (item.episodes_json) {
    const isMovie = detectIsSingleMovie({
      mediaType: "Movies",
      type: item.type,
      id: item.id,
      episodesJson: item.episodes_json,
    });
    return isMovie ? "movie" : "tv";
  }

  return null;
}

function extractItemYear(item) {
  if (!item || typeof item !== "object") return null;
  const candidates = [
    item.releaseYear,
    item.year,
    item.released,
    item.releaseDate,
    item.release_date,
    item.first_air_date,
    item.aired,
  ];
  for (const val of candidates) {
    const y = extractYearFromDate(val);
    if (y) {
      const num = parseInt(y, 10);
      if (Number.isFinite(num)) return num;
    }
  }
  if (typeof item.title === "string") {
    const titleMatch = item.title.match(/\(\s*(19\d{2}|20\d{2})\s*\)\s*$/);
    if (titleMatch) {
      const num = parseInt(titleMatch[1], 10);
      if (Number.isFinite(num)) return num;
    }
  }
  return null;
}

function matchesMovieYear(itemYear, filterYear) {
  if (filterYear === null || filterYear === undefined) return true;
  const target = String(filterYear).trim();
  if (!target || target.toLowerCase() === "all") return true;
  if (itemYear === null || itemYear === undefined) return false;

  const yearNum = Number(itemYear);
  if (!Number.isFinite(yearNum)) return false;

  if (target === "Older") return yearNum < 2010;
  if (target === "pre_1980") return yearNum < 1980;

  const decadeMatch = target.match(/^(\d{4})s$/i);
  if (decadeMatch) {
    const decadeStart = parseInt(decadeMatch[1], 10);
    return yearNum >= decadeStart && yearNum <= decadeStart + 9;
  }

  const targetNum = Number(target);
  if (Number.isFinite(targetNum)) {
    return yearNum === targetNum;
  }

  return false;
}

function normalizeGenresList(itemGenres) {
  if (!itemGenres) return [];
  if (Array.isArray(itemGenres)) {
    return itemGenres
      .map((g) => {
        if (typeof g === "string") return g.trim().toLowerCase();
        if (g && typeof g === "object" && g.name) {
          return String(g.name).trim().toLowerCase();
        }
        return "";
      })
      .filter(Boolean);
  }
  if (typeof itemGenres === "string") {
    const trimmed = itemGenres.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return normalizeGenresList(parsed);
      } catch (_) {}
    }
    return trimmed
      .split(",")
      .map((g) => g.trim().toLowerCase())
      .filter(Boolean);
  }
  return [];
}

function matchesMovieGenre(itemGenres, targetGenre) {
  const target = String(targetGenre || "").trim().toLowerCase();
  if (!target || target === "all") return true;

  const list = normalizeGenresList(itemGenres);
  if (list.length === 0) return false;

  const aliases =
    target === "sci-fi" || target === "science fiction"
      ? ["sci-fi", "science fiction"]
      : [target];

  return list.some((g) => aliases.some((alias) => g.includes(alias)));
}

function matchesMovieStatus(itemStatus, targetStatus) {
  const target = String(targetStatus || "").trim().toLowerCase();
  if (!target || target === "all") return true;

  const status = String(itemStatus || "").trim().toLowerCase();
  if (!status) return false;

  if (target === "airing" || target === "ongoing") {
    return (
      status.includes("airing") ||
      status.includes("ongoing") ||
      status.includes("returning") ||
      status.includes("in production") ||
      status.includes("continuing")
    );
  }

  if (target === "completed" || target === "finished" || target === "released") {
    return (
      status.includes("completed") ||
      status.includes("finished") ||
      status.includes("released") ||
      status.includes("ended")
    );
  }

  if (target === "upcoming") {
    return (
      status.includes("upcoming") ||
      status.includes("planned") ||
      status.includes("post production") ||
      status.includes("not yet")
    );
  }

  return status.includes(target);
}

function hasNonEmptyFilter(val) {
  if (val === null || val === undefined) return false;
  const s = String(val).trim();
  return s !== "" && s.toLowerCase() !== "all";
}

function hasDownloadedContent(item) {
  return (
    (Array.isArray(item?.Downloaded) && item.Downloaded.length > 0) ||
    (Array.isArray(item?.DownloadedEpisodes) &&
      item.DownloadedEpisodes.length > 0) ||
    (item?.DownloadedEpisodes?.sub?.length || 0) +
      (item?.DownloadedEpisodes?.dub?.length || 0) >
      0
  );
}

function filterMovieResults(results, filters = {}) {
  if (!Array.isArray(results)) return [];
  if (!filters || typeof filters !== "object" || Object.keys(filters).length === 0) {
    return results.slice();
  }

  const useFormat = hasNonEmptyFilter(filters.format);
  const targetKind = useFormat ? normalizeMediaKind(filters.format) : null;
  const useGenre = hasNonEmptyFilter(filters.genre);
  const useYear = hasNonEmptyFilter(filters.year);
  const anyItemHasYear = useYear
    ? results.some((i) => extractItemYear(i) !== null)
    : false;
  const useStatus = hasNonEmptyFilter(filters.status);
  const useTag = hasNonEmptyFilter(filters.tag);
  const useDownloadStatus = hasNonEmptyFilter(filters.downloadStatus);

  return results.filter((item) => {
    if (!item || typeof item !== "object") return false;

    if (useFormat) {
      if (targetKind) {
        const itemKind = resolveMovieKind(item);
        if (itemKind && itemKind !== targetKind) return false;
      } else if (item.type) {
        if (
          String(item.type).trim().toLowerCase() !==
          String(filters.format).trim().toLowerCase()
        ) {
          return false;
        }
      }
    }

    if (useGenre) {
      const itemGenres = normalizeGenresList(item.genres);
      if (itemGenres.length > 0 && !matchesMovieGenre(item.genres, filters.genre)) {
        return false;
      }
    }

    if (useYear && anyItemHasYear) {
      const itemYear = extractItemYear(item);
      if (!matchesMovieYear(itemYear, filters.year)) {
        return false;
      }
    }

    if (useStatus) {
      if (item.status && String(item.status).trim() !== "") {
        if (!matchesMovieStatus(item.status, filters.status)) {
          return false;
        }
      }
    }

    if (useTag) {
      const targetTag = String(filters.tag).trim().toLowerCase();
      const tags = parseTagList(item.CustomTag).map((t) => t.toLowerCase());
      if (targetTag === "downloads") {
        if (!hasDownloadedContent(item) && !tags.includes("downloads")) {
          return false;
        }
      } else if (!tags.includes(targetTag)) {
        return false;
      }
    }

    if (useDownloadStatus) {
      const dl = String(filters.downloadStatus).trim().toLowerCase();
      const isDl = hasDownloadedContent(item);
      if (dl === "downloaded" && !isDl) return false;
      if (
        (dl === "not_downloaded" ||
          dl === "nondownloaded" ||
          dl === "not downloaded") &&
        isDl
      ) {
        return false;
      }
    }

    return true;
  });
}

function parseNumericRating(item) {
  if (!item || typeof item !== "object") return null;
  const raw = item.rating !== undefined && item.rating !== null ? item.rating : item.score;
  if (raw === null || raw === undefined || raw === "") return null;
  const num = Number(raw);
  return Number.isFinite(num) ? num : null;
}

function sortMovieResults(results, sortKey) {
  if (!Array.isArray(results)) return [];
  const list = results.slice();
  if (!sortKey || typeof sortKey !== "string") return list;

  switch (sortKey.trim()) {
    case "title_asc":
      return list.sort((a, b) =>
        String(a?.title || "").localeCompare(String(b?.title || ""), undefined, {
          sensitivity: "base",
        }),
      );
    case "title_desc":
      return list.sort((a, b) =>
        String(b?.title || "").localeCompare(String(a?.title || ""), undefined, {
          sensitivity: "base",
        }),
      );
    case "year_desc":
      return list.sort((a, b) => {
        const ya = extractItemYear(a);
        const yb = extractItemYear(b);
        if (ya === null && yb === null) return 0;
        if (ya === null) return 1;
        if (yb === null) return -1;
        return yb - ya;
      });
    case "year_asc":
      return list.sort((a, b) => {
        const ya = extractItemYear(a);
        const yb = extractItemYear(b);
        if (ya === null && yb === null) return 0;
        if (ya === null) return 1;
        if (yb === null) return -1;
        return ya - yb;
      });
    case "rating_desc":
      return list.sort((a, b) => {
        const ra = parseNumericRating(a);
        const rb = parseNumericRating(b);
        if (ra === null && rb === null) return 0;
        if (ra === null) return 1;
        if (rb === null) return -1;
        return rb - ra;
      });
    default:
      return list;
  }
}

module.exports = {
  parseTagList,
  resolveMovieKind,
  extractItemYear,
  matchesMovieYear,
  matchesMovieGenre,
  matchesMovieStatus,
  filterMovieResults,
  sortMovieResults,
};
