// Dub language selection: extensions tag each source with the language it carries (ISO 639-1, e.g. "hi");
// the app keeps the first language of the user's order that the episode has.

const LANGUAGE_NAMES = {
  hi: "Hindi",
  ta: "Tamil",
  te: "Telugu",
  en: "English",
  ja: "Japanese",
  bn: "Bengali",
  ml: "Malayalam",
  kn: "Kannada",
  mr: "Marathi",
};

const CODE_BY_NAME = Object.fromEntries(
  Object.entries(LANGUAGE_NAMES).map(([code, name]) => [name.toLowerCase(), code]),
);

function normalizeLanguage(value) {
  const v = String(value || "").trim().toLowerCase();
  if (LANGUAGE_NAMES[v]) return v;
  return CODE_BY_NAME[v] || "";
}

// The language a source carries: a known name or code as its code, any other 2-3 letter code as is.
// "multi" (a multi-audio master) and missing tags carry none.
function sourceLanguage(source) {
  const raw = source?.language || source?.lang;
  const code = normalizeLanguage(raw);
  if (code) return code;
  const v = String(raw || "").trim().toLowerCase();
  return /^[a-z]{2,3}$/.test(v) && v !== "mul" && v !== "und" ? v : "";
}

function languageOrder({ choice, preferred, fallback } = {}) {
  const fallbacks = Array.isArray(fallback) ? fallback : [fallback];
  const order = [];
  for (const value of [choice, preferred, ...fallbacks]) {
    const code = normalizeLanguage(value);
    if (code && !order.includes(code)) order.push(code);
  }
  return order;
}

function joinNames(codes) {
  const names = codes.map((c) => LANGUAGE_NAMES[c] || c);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}` : names.join("");
}

function pickDubLanguage(sources, order) {
  const list = Array.isArray(sources) ? sources : [];
  const tagged = list.filter((s) => sourceLanguage(s));
  // No tags, or the user chose no language at all: as before
  if (!tagged.length || !order?.length) return { sources, language: null, available: [] };

  const available = [];
  for (const s of tagged) {
    const code = sourceLanguage(s);
    if (!available.includes(code)) available.push(code);
  }
  const language = (order || []).find((code) => available.includes(code));
  if (!language) {
    return { sources: [], language: null, available, message: `Not available in ${joinNames(order || [])}` };
  }
  return {
    sources: tagged.filter((s) => sourceLanguage(s) === language),
    language,
    available,
  };
}

// An extension's result with the chosen language picked in `sources` and `dub.sources`; a copy, as the result is cached
function applyDubLanguage(result, order) {
  if (!result || typeof result !== "object") return result;
  const top = pickDubLanguage(result.sources, order);
  const dubList = Array.isArray(result.dub) ? result.dub : result.dub?.sources;
  const dub = Array.isArray(dubList) ? pickDubLanguage(dubList, order) : null;
  const tagged = (p) => p && (p.language || p.message);
  if (!tagged(top) && !tagged(dub)) return result;

  const picked = tagged(top) ? top : dub;
  const out = { ...result, dubLanguage: picked.language, dubLanguages: picked.available };
  if (tagged(top)) out.sources = top.sources;
  if (tagged(dub)) out.dub = Array.isArray(result.dub) ? dub.sources : { ...result.dub, sources: dub.sources };
  if (picked.message) out.message = picked.message;
  return out;
}

// The language picked on the episode page, until the app restarts (a Map keeps insertion order: oldest first)
const MAX_CHOICES = 5000;
const choices = new Map();

function setEpisodeChoice(provider, episodeId, language) {
  const key = `${provider}\u0000${episodeId}`;
  choices.delete(key);
  const code = normalizeLanguage(language);
  if (!code) return;
  choices.set(key, code);
  if (choices.size > MAX_CHOICES) choices.delete(choices.keys().next().value);
}

function getEpisodeChoice(provider, episodeId) {
  return choices.get(`${provider}\u0000${episodeId}`) || "";
}

module.exports = {
  LANGUAGE_NAMES,
  normalizeLanguage,
  languageOrder,
  pickDubLanguage,
  setEpisodeChoice,
  getEpisodeChoice,
  applyDubLanguage,
};
