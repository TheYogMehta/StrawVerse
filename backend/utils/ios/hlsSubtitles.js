"use strict";
// iOS only. AVPlayer takes side-loaded subtitles only as WebVTT renditions of an HLS master playlist,
// so the m3u8 proxy (routes/media.js) adds them; the JS remuxer (capacitor/www/nodejs-ios/js-remux.js)
// uses the same WebVTT conversion for downloads. No requires: both bundles include this file.

const vttTime = (ms) =>
  [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":") + "." + String(ms % 1000).padStart(3, "0");

function assTime(value) {
  const m = /^\s*(\d+):(\d{2}):(\d{2})[.:](\d{1,3})\s*$/.exec(value || "");
  return m ? ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * 1000 + +(m[4] + "00").slice(0, 3) : null;
}

// ASS dialogue lines to WebVTT cues; styling and positioning are dropped.
function assToVtt(text) {
  let fields = null;
  let inEvents = false;
  const cues = [];
  for (const line of text.split("\n")) {
    if (/^\[.*\]\s*$/.test(line)) {
      inEvents = /^\[events\]/i.test(line);
      continue;
    }
    const m = inEvents && /^(format|dialogue):\s*(.*)$/i.exec(line);
    if (!m) continue;
    if (m[1].toLowerCase() === "format") {
      fields = m[2].split(",").map((f) => f.trim().toLowerCase());
      continue;
    }
    if (!fields) continue;
    const parts = m[2].split(",");
    const raw = parts.slice(fields.length - 1).join(","); // Text is the last field and may hold commas
    if (/\\p[1-9]/.test(raw)) continue; // vector drawing, not dialogue
    const cue = raw
      .replace(/\{[^}]*\}/g, "")
      .replace(/\\h/g, " ")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .split(/\\[Nn]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .join("\n");
    const start = assTime(parts[fields.indexOf("start")]);
    const end = assTime(parts[fields.indexOf("end")]);
    if (cue && start !== null && end > start) cues.push({ start, end, cue });
  }
  if (!fields) return null;
  cues.sort((a, b) => a.start - b.start);
  return "WEBVTT\n\n" + cues.map((c) => `${vttTime(c.start)} --> ${vttTime(c.end)}\n${c.cue}`).join("\n\n") + "\n";
}

// WebVTT, SRT or ASS text to WebVTT; null if none of them.
function toWebVtt(text) {
  const s = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (/^WEBVTT/.test(s)) return s;
  if (/^\[events\]/im.test(s)) return assToVtt(s);
  if (/\d+:\d{2}:\d{2}[,.]\d{3}\s*-->/.test(s)) return "WEBVTT\n\n" + s.replace(/(\d+:\d{2}:\d{2})[,.](\d{3})/g, "$1.$2").trim() + "\n";
  return null;
}

// Settings name languages ("English"); providers label subtitles with names or codes (PlayerActivity.isLanguagePreferred).
const LANGUAGE_CODES = {
  english: ["en", "eng"], spanish: ["es", "spa"], french: ["fr", "fre", "fra"], german: ["de", "ger", "deu"],
  italian: ["it", "ita"], portuguese: ["pt", "por"], russian: ["ru", "rus"], japanese: ["ja", "jpn"],
  chinese: ["zh", "chi", "zho"], arabic: ["ar", "ara"], hindi: ["hi", "hin"], indonesian: ["id", "ind"],
  thai: ["th", "tha"], vietnamese: ["vi", "vie"],
};

function isLanguage(label, language) {
  const s = String(label || "").toLowerCase().trim();
  const p = String(language || "").toLowerCase().trim();
  if (!s || !p) return false;
  if (s.includes(p)) return true;
  const codes = LANGUAGE_CODES[p] || [p.slice(0, 2), p.slice(0, 3)];
  return s.split(/[\s\-_,()[\]]+/).some((token) => codes.includes(token));
}

// The two-letter code of a known language the label names, for LANGUAGE: AVFoundation names a rendition
// without one "Unknown"
function languageCode(label) {
  const name = Object.keys(LANGUAGE_CODES).find((language) => isLanguage(label, language));
  return name ? LANGUAGE_CODES[name][0] : null;
}

const usable = (sub) =>
  typeof sub?.url === "string" && /^https?:\/\//i.test(sub.url) && !/thumbnail/i.test(`${sub.kind || ""} ${sub.lang || ""} ${sub.label || ""}`);

/**
 * Adds one SUBTITLES rendition per subtitle, each a subs.m3u8 playlist on the proxy, and puts every variant in
 * that group. The first subtitle in the first preferred language that has one is the default. A media playlist
 * (no variants) is wrapped in a one-variant master whose variant is `variantUri`.
 */
function addSubtitleRenditions(masterText, subs, proxyBase, { variantUri, referer, preferredLanguages } = {}) {
  const list = (Array.isArray(subs) ? subs : []).filter(usable);
  const isMaster = /^\s*#EXT-X-STREAM-INF:/m.test(masterText);
  if (list.length === 0 || (!isMaster && !variantUri)) return masterText;

  let preferred = -1;
  for (const language of preferredLanguages || []) {
    preferred = list.findIndex((sub) => isLanguage(sub.label || sub.lang, language));
    if (preferred !== -1) break;
  }
  const refParam = referer ? `&referer=${encodeURIComponent(referer)}` : "";
  const names = new Set();
  const media = list.map((sub, i) => {
    const base = String(sub.label || sub.lang || "").replace(/["\r\n]/g, "").trim() || `Subtitle ${i + 1}`;
    let name = base;
    for (let n = 2; names.has(name); n++) name = `${base} ${n}`; // NAME must be unique in the group
    names.add(name);
    const on = i === preferred ? "YES" : "NO";
    const code = languageCode(sub.label || sub.lang);
    const language = code ? `,LANGUAGE="${code}"` : "";
    const uri = `${proxyBase}/api/stream/subs.m3u8?src=${encodeURIComponent(sub.url)}${refParam}`;
    return `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="${name}"${language},DEFAULT=${on},AUTOSELECT=${on},URI="${uri}"`;
  });

  if (!isMaster) {
    return ["#EXTM3U", ...media, '#EXT-X-STREAM-INF:BANDWIDTH=1000000,SUBTITLES="subs"', variantUri, ""].join("\n");
  }
  const out = [];
  for (const line of masterText.split("\n")) {
    const t = line.trim();
    if (!t.startsWith("#EXT-X-STREAM-INF:")) {
      out.push(line);
      continue;
    }
    if (media.length) out.push(...media.splice(0));
    out.push(/SUBTITLES="[^"]*"/.test(t) ? t.replace(/SUBTITLES="[^"]*"/, 'SUBTITLES="subs"') : `${t},SUBTITLES="subs"`);
  }
  return out.join("\n");
}

/** The media playlist of one WebVTT file: a single VOD segment that lasts until its last cue ends. */
function subtitlePlaylist(vttUri, vtt) {
  let end = 0;
  for (const m of String(vtt).matchAll(/-->\s*(?:(\d+):)?(\d{2}):(\d{2})\.(\d{3})/g)) {
    end = Math.max(end, (+(m[1] || 0) * 60 + +m[2]) * 60 + +m[3] + +m[4] / 1000);
  }
  const seconds = Math.max(1, Math.ceil(end));
  return [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    `#EXT-X-TARGETDURATION:${seconds}`,
    "#EXT-X-MEDIA-SEQUENCE:0",
    "#EXT-X-PLAYLIST-TYPE:VOD",
    `#EXTINF:${seconds}.000,`,
    vttUri,
    "#EXT-X-ENDLIST",
    "",
  ].join("\n");
}

module.exports = { addSubtitleRenditions, subtitlePlaylist, toWebVtt };
