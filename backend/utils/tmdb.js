const axios = require("axios");
const { logger } = require("./AppLogger");

const TMDB_API_KEY = process.env.TMDB_API_KEY || "abbf502ad7ef5458bf0b91e09d5043c0";
const TMDB_BASE_URL = "https://api.themoviedb.org/3";
const TMDB_IMAGE_BASE_URL = "https://image.tmdb.org/t/p/w342";
const TMDB_BACKDROP_BASE_URL = "https://image.tmdb.org/t/p/w780";

const CACHE_TTL_MS = 5 * 60 * 1000;
const _cache = new Map();
let _genreCache = null;

function isTmdbId(id) {
  return typeof id === "string" && id.startsWith("tmdb:");
}

function parseTmdbId(rawId) {
  if (!rawId || typeof rawId !== "string") return null;
  const match = rawId.match(/^tmdb:(movie|tv):(\d+)$/i);
  if (!match) return null;
  return {
    mediaType: match[1].toLowerCase(),
    tmdbId: match[2],
  };
}

function buildImageUrl(path, base = TMDB_IMAGE_BASE_URL) {
  if (!path) return null;
  if (path.startsWith("http://") || path.startsWith("https://")) return path;
  return `${base}${path}`;
}

function getCache(key) {
  const entry = _cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > CACHE_TTL_MS) {
    _cache.delete(key);
    return null;
  }
  return entry.data;
}

function setCache(key, data) {
  if (_cache.size > 200) {
    const oldestKey = _cache.keys().next().value;
    if (oldestKey) _cache.delete(oldestKey);
  }
  _cache.set(key, { ts: Date.now(), data });
}

async function tmdbGet(endpoint, params = {}) {
  const queryParams = { api_key: TMDB_API_KEY, ...params };
  const cacheKey = `${endpoint}?${JSON.stringify(queryParams)}`;
  const cached = getCache(cacheKey);
  if (cached) return cached;

  const { data } = await axios.get(`${TMDB_BASE_URL}${endpoint}`, {
    params: queryParams,
    timeout: 15000,
  });

  setCache(cacheKey, data);
  return data;
}

async function getGenreMaps() {
  if (_genreCache) return _genreCache;
  try {
    const [movieGenres, tvGenres] = await Promise.all([
      tmdbGet("/genre/movie/list"),
      tmdbGet("/genre/tv/list"),
    ]);
    const idToName = new Map();
    const movieNameToId = new Map();
    const tvNameToId = new Map();

    for (const g of movieGenres?.genres || []) {
      idToName.set(g.id, g.name);
      movieNameToId.set(g.name.toLowerCase(), g.id);
    }
    for (const g of tvGenres?.genres || []) {
      idToName.set(g.id, g.name);
      tvNameToId.set(g.name.toLowerCase(), g.id);
    }

    _genreCache = { idToName, movieNameToId, tvNameToId };
    return _genreCache;
  } catch (err) {
    logger.warn(`[TMDB] Failed to load genre lists: ${err.message}`);
    return {
      idToName: new Map(),
      movieNameToId: new Map(),
      tvNameToId: new Map(),
    };
  }
}

function normalizeTmdbItem(item, mediaTypeHint = null, idToName = new Map()) {
  const mediaType =
    mediaTypeHint ||
    (item.media_type === "tv" || item.media_type === "movie"
      ? item.media_type
      : item.first_air_date
        ? "tv"
        : "movie");

  const title =
    item.title || item.name || item.original_title || item.original_name || "Untitled";
  const dateStr = item.release_date || item.first_air_date || null;
  const year = dateStr ? Number(dateStr.slice(0, 4)) || null : null;

  let genres = [];
  if (Array.isArray(item.genres) && item.genres.length > 0) {
    genres = item.genres.map((g) => (typeof g === "string" ? g : g.name)).filter(Boolean);
  } else if (Array.isArray(item.genre_ids) && item.genre_ids.length > 0) {
    genres = item.genre_ids.map((id) => idToName.get(id)).filter(Boolean);
  }

  return {
    id: `tmdb:${mediaType}:${item.id}`,
    tmdbId: item.id,
    mediaType,
    title,
    image: buildImageUrl(item.poster_path, TMDB_IMAGE_BASE_URL),
    banner: buildImageUrl(item.backdrop_path, TMDB_BACKDROP_BASE_URL),
    type: mediaType === "tv" ? "TV" : "Movie",
    description: item.overview || "",
    aired: dateStr || (year ? String(year) : null),
    year,
    score:
      typeof item.vote_average === "number" && item.vote_average > 0
        ? Number(item.vote_average.toFixed(1))
        : null,
    genres: genres.join(", "),
    provider: "tmdb",
    isMapped: false,
  };
}

function resolveTypeFilter(rawType) {
  const val = String(rawType || "").trim().toLowerCase();
  if (!val) return null;
  if (val === "tv" || val === "series" || val === "show" || val === "tv show") {
    return "tv";
  }
  if (val === "movie" || val === "movies" || val === "film") {
    return "movie";
  }
  return null;
}

function mapSortParam(rawSort, mediaType) {
  const val = String(rawSort || "").trim().toLowerCase();
  if (val === "score" || val === "rating" || val === "top_rated") {
    return "vote_average.desc";
  }
  if (val === "newest" || val === "recent" || val === "year") {
    return mediaType === "tv"
      ? "first_air_date.desc"
      : "primary_release_date.desc";
  }
  if (val === "title" || val === "az") {
    return mediaType === "tv" ? "name.asc" : "title.asc";
  }
  return "popularity.desc";
}

async function tmdbList(filters = {}, keyword = "") {
  const page = Math.max(1, parseInt(filters?.page || 1, 10));
  const cleanKeyword = String(keyword || "").trim();
  const typeFilter = resolveTypeFilter(filters?.type || filters?.format);
  const { idToName, movieNameToId, tvNameToId } = await getGenreMaps();

  let rawData = null;
  let mediaTypeHint = typeFilter;

  if (cleanKeyword) {
    if (typeFilter === "movie") {
      rawData = await tmdbGet("/search/movie", {
        query: cleanKeyword,
        page,
        include_adult: false,
      });
    } else if (typeFilter === "tv") {
      rawData = await tmdbGet("/search/tv", {
        query: cleanKeyword,
        page,
        include_adult: false,
      });
    } else {
      rawData = await tmdbGet("/search/multi", {
        query: cleanKeyword,
        page,
        include_adult: false,
      });
      mediaTypeHint = null;
    }
  } else {
    const genreList = Array.isArray(filters?.genre)
      ? filters.genre
      : typeof filters?.genre === "string" && filters.genre.trim()
        ? filters.genre.split(",").map((g) => g.trim()).filter(Boolean)
        : [];
    const year = filters?.year ? parseInt(filters.year, 10) : null;
    const hasFilters = genreList.length > 0 || Boolean(year) || Boolean(filters?.sort);

    if (hasFilters) {
      const targetType = typeFilter || "movie";
      mediaTypeHint = targetType;
      const genreMap = targetType === "tv" ? tvNameToId : movieNameToId;
      const genreIds = genreList
        .map((g) => genreMap.get(String(g).toLowerCase()))
        .filter(Boolean);

      const params = {
        page,
        include_adult: false,
        sort_by: mapSortParam(filters?.sort, targetType),
      };
      if (genreIds.length > 0) params.with_genres = genreIds.join(",");
      if (year && !Number.isNaN(year)) {
        if (targetType === "tv") params.first_air_date_year = year;
        else params.primary_release_year = year;
      }
      if (params.sort_by === "vote_average.desc") {
        params["vote_count.gte"] = 50;
      }

      rawData = await tmdbGet(`/discover/${targetType}`, params);
    } else if (typeFilter === "movie") {
      rawData = await tmdbGet("/trending/movie/week", { page });
      mediaTypeHint = "movie";
    } else if (typeFilter === "tv") {
      rawData = await tmdbGet("/trending/tv/week", { page });
      mediaTypeHint = "tv";
    } else {
      rawData = await tmdbGet("/trending/all/week", { page });
      mediaTypeHint = null;
    }
  }

  const filtered = (rawData?.results || []).filter(
    (item) =>
      item &&
      (mediaTypeHint ||
        item.media_type === "movie" ||
        item.media_type === "tv"),
  );

  const results = filtered.map((item) =>
    normalizeTmdbItem(item, mediaTypeHint, idToName),
  );

  const totalPages = Math.min(rawData?.total_pages || 1, 500);

  return {
    currentPage: rawData?.page || page,
    totalPages,
    hasNextPage: (rawData?.page || page) < totalPages,
    results,
    site: "tmdb",
    lastFetched: new Date().toISOString(),
  };
}

async function tmdbInfo(rawId) {
  const parsed = parseTmdbId(rawId);
  if (!parsed) {
    throw new Error(`Invalid TMDB ID: ${rawId}`);
  }

  const { mediaType, tmdbId } = parsed;
  const details = await tmdbGet(`/${mediaType}/${tmdbId}`, {
    append_to_response: "credits",
  });

  const title =
    details.title ||
    details.name ||
    details.original_title ||
    details.original_name ||
    "Untitled";
  const dateStr = details.release_date || details.first_air_date || null;
  const year = dateStr ? Number(dateStr.slice(0, 4)) || null : null;
  const genres = Array.isArray(details.genres)
    ? details.genres.map((g) => g.name).filter(Boolean)
    : [];

  let episodes = [];
  if (mediaType === "tv" && Array.isArray(details.seasons)) {
    for (const season of details.seasons) {
      const seasonNum = Number(season.season_number);
      if (seasonNum <= 0) continue; // skip Specials
      const count = Number(season.episode_count) || 0;
      for (let ep = 1; ep <= count; ep++) {
        episodes.push({
          id: `tmdb:tv:${tmdbId}:s${seasonNum}e${ep}`,
          season: seasonNum,
          number: ep,
          episode: ep,
          title: `Season ${seasonNum} Episode ${ep}`,
        });
      }
    }
  } else if (mediaType === "movie") {
    episodes = [
      {
        id: `tmdb:movie:${tmdbId}`,
        season: 1,
        number: 1,
        episode: 1,
        title,
      },
    ];
  }

  return {
    id: `tmdb:${mediaType}:${tmdbId}`,
    tmdbId: Number(tmdbId),
    mediaType,
    title,
    name: title,
    image: buildImageUrl(details.poster_path, TMDB_IMAGE_BASE_URL),
    image_url: buildImageUrl(details.poster_path, TMDB_IMAGE_BASE_URL),
    banner: buildImageUrl(details.backdrop_path, TMDB_BACKDROP_BASE_URL),
    description: details.overview || "",
    status: details.status || "",
    genres,
    type: mediaType === "tv" ? "TV" : "Movie",
    aired: dateStr || (year ? String(year) : ""),
    released: dateStr || (year ? String(year) : ""),
    year,
    score:
      typeof details.vote_average === "number" && details.vote_average > 0
        ? Number(details.vote_average.toFixed(1))
        : null,
    episodes,
    provider: "tmdb",
    isSingleMovie: mediaType === "movie",
  };
}

module.exports = {
  TMDB_API_KEY,
  TMDB_BASE_URL,
  TMDB_IMAGE_BASE_URL,
  isTmdbId,
  parseTmdbId,
  tmdbList,
  tmdbInfo,
};
