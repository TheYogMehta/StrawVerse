// Picks the audio track of an HLS master playlist (its #EXT-X-MEDIA:TYPE=AUDIO lines).
// Some sources (e.g. anikoto) serve sub and dub as the same stream with both audio
// tracks, so the user's sub/dub choice has to decide the track.
const attr = (line, name) =>
  (line.match(new RegExp(`${name}="([^"]+)"`, "i")) || [])[1] || "";
const ORIGINAL_AUDIO = /^(ja|jp|jpn)(-|$)|japanese/i;

function matchesLanguage(line, target) {
  const name = attr(line, "NAME").toLowerCase();
  const lang = attr(line, "LANGUAGE").toLowerCase();
  const q = String(target || "")
    .trim()
    .toLowerCase();
  if (!q) return false;
  return name.includes(q) || lang === q || lang.startsWith(q + "-");
}

function pickAudioLine(lines, subdub, preferredDub = "English") {
  const usable = (lines || []).filter((l) => /URI=/i.test(l));
  const wanted = String(preferredDub || "English").toLowerCase();
  const isDubLanguage = (l) =>
    attr(l, "NAME").toLowerCase().includes(wanted) ||
    attr(l, "LANGUAGE").toLowerCase().includes(wanted);
  const isDefault = (l) => /DEFAULT=YES/i.test(l);
  const findJapanese = () =>
    usable.find(
      (l) =>
        ORIGINAL_AUDIO.test(attr(l, "LANGUAGE")) ||
        ORIGINAL_AUDIO.test(attr(l, "NAME")),
    );

  const normSubdub = String(subdub || "")
    .trim()
    .toLowerCase();
  if (normSubdub && !["sub", "hsub", "dub", "play"].includes(normSubdub)) {
    return (
      usable.find((l) => matchesLanguage(l, subdub)) ||
      findJapanese() ||
      usable.find(isDefault) ||
      usable[0] ||
      null
    );
  }

  if (normSubdub === "sub" || normSubdub === "hsub" || normSubdub === "play") {
    return (
      findJapanese() ||
      usable.find((l) => isDefault(l) && !isDubLanguage(l)) ||
      usable.find((l) => !isDubLanguage(l)) ||
      usable.find(isDefault) ||
      usable[0] ||
      null
    );
  }
  return (
    usable.find(isDubLanguage) || usable.find(isDefault) || usable[0] || null
  );
}

function pickAudioLines(lines, targets, preferredDub = "English") {
  const usable = (lines || []).filter((l) => /URI=/i.test(l));
  if (usable.length === 0) return [];
  const list = Array.isArray(targets) ? targets : [targets];
  const chosen = [];
  const seen = new Set();

  for (const t of list) {
    const line = pickAudioLine(usable, t, preferredDub);
    if (line && !seen.has(line)) {
      seen.add(line);
      chosen.push(line);
    }
  }
  return chosen;
}

module.exports = { pickAudioLine, pickAudioLines };
