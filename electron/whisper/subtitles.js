const fs = require("fs");
const path = require("path");

function formatTimestamp(seconds, separator) {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const pad = (value, length = 2) => String(value).padStart(length, "0");
  const hours = Math.floor(totalMs / 3600000);
  const minutes = Math.floor(totalMs / 60000) % 60;
  const secs = Math.floor(totalMs / 1000) % 60;
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)}${separator}${pad(totalMs % 1000, 3)}`;
}

function formatSubtitles(segments, format) {
  const separator = format === "srt" ? "," : ".";
  const cues = segments.map(({ start, end, text }, index) => {
    const time = `${formatTimestamp(start, separator)} --> ${formatTimestamp(end, separator)}`;
    const safeText = text.replace(/-->/g, "->");
    return format === "srt"
      ? `${index + 1}\n${time}\n${safeText}`
      : `${time}\n${safeText}`;
  });
  const body = `${cues.join("\n\n")}\n`;
  return format === "srt" ? body : `WEBVTT\n\n${body}`;
}

async function writeSubtitles({ media, segments, language, format }) {
  const content = formatSubtitles(segments, format);
  const lang = /^[a-z]{2,3}$/.test(language) ? language : "und";
  const subsDir = path.join(media.directory, "subs");
  await fs.promises.mkdir(subsDir, { recursive: true });
  // The library reads the language from the second-to-last part of the name.
  const subsPath = path.join(
    subsDir,
    `${media.epNum}Ep.whisper.${lang}.${format}`,
  );
  await fs.promises.writeFile(subsPath, content, "utf8");

  if (media.fileBase) {
    const plain = path.join(media.directory, `${media.fileBase}.${lang}.${format}`);
    const tagged = path.join(
      media.directory,
      `${media.fileBase}.whisper.${lang}.${format}`,
    );
    await fs.promises
      .writeFile(plain, content, { encoding: "utf8", flag: "wx" })
      .catch((err) => {
        if (err.code !== "EEXIST") throw err;
        return fs.promises.writeFile(tagged, content, "utf8");
      });
  }
  return subsPath;
}

module.exports = { formatSubtitles, writeSubtitles };
