// Picks the audio track of an HLS master playlist (its #EXT-X-MEDIA:TYPE=AUDIO lines).
// Some sources (e.g. anikoto) serve sub and dub as the same stream with both audio
// tracks, so the user's sub/dub choice has to decide the track.
const attr = (line, name) =>
  (line.match(new RegExp(`${name}="([^"]+)"`, "i")) || [])[1] || "";
const ORIGINAL_AUDIO = /^(ja|jp|jpn)(-|$)|japanese/i;

function pickAudioLine(lines, subdub, preferredDub = "English") {
  const usable = (lines || []).filter((l) => /URI=/i.test(l));
  const wanted = String(preferredDub || "English").toLowerCase();
  const isDubLanguage = (l) =>
    attr(l, "NAME").toLowerCase().includes(wanted) ||
    attr(l, "LANGUAGE").toLowerCase().includes(wanted);
  const isDefault = (l) => /DEFAULT=YES/i.test(l);

  if (subdub === "sub" || subdub === "hsub") {
    return (
      usable.find(
        (l) =>
          ORIGINAL_AUDIO.test(attr(l, "LANGUAGE")) ||
          ORIGINAL_AUDIO.test(attr(l, "NAME")),
      ) ||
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

module.exports = { pickAudioLine };
