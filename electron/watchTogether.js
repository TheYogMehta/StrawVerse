// Main-process helpers for Watch Together (kept free of Electron so they can be tested).

// A watch-together link holds the room key, room id and server: none of it may reach a log.
function redactProtocolUrl(text) {
  return String(text).replace(
    /strawverse:\/\/watch-together\/[^\s"']*/gi,
    "strawverse://watch-together/<hidden>",
  );
}

const OSD_MAX = 300;
const CHAT_MAX = 500;
const NAME_MAX = 64;
// The player's Watch Together script (mpv/config/scripts/watchtogether.lua).
const SCRIPT = ["script-message-to", "watchtogether"];

// eslint-disable-next-line no-control-regex
const clip = (v, n) =>
  String(v ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .slice(0, n);

// "#rgb" or "#rrggbb" as "#rrggbb"; anything else as "" (the player keeps its default).
function hexColor(v) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(v ?? "").trim());
  if (!m) return "";
  const h = m[1].length === 3 ? m[1].replace(/./g, "$&$&") : m[1];
  return `#${h.toLowerCase()}`;
}

// Only these actions reach mpv from a room; anything else is dropped.
function mpvCommandsFor(action) {
  if (!action || typeof action !== "object") return [];
  switch (action.op) {
    case "pause":
      return [["set_property", "pause", true]];
    case "play":
      return [["set_property", "pause", false]];
    case "seek":
      if (
        typeof action.t !== "number" ||
        !Number.isFinite(action.t) ||
        action.t < 0
      )
        return [];
      return [["seek", action.t, "absolute"]];
    case "quit":
      return [["quit"]];
    case "chat": {
      if (typeof action.text !== "string") return [];
      const text = clip(action.text, CHAT_MAX);
      if (!text.trim()) return [];
      const kind = ["own", "system"].includes(action.kind)
        ? action.kind
        : "chat";
      return [
        [
          ...SCRIPT,
          "strawverse-chat",
          kind,
          clip(action.name, NAME_MAX),
          text,
          action.history === true ? "history" : "now",
        ],
      ];
    }
    case "mic":
      return [
        [
          ...SCRIPT,
          "strawverse-mic",
          action.on === true ? "on" : "off",
          action.ptt === true ? "ptt" : "toggle",
          action.quiet === true ? "quiet" : "show",
        ],
      ];
    case "room": {
      if (action.on !== true) return [[...SCRIPT, "strawverse-room", "off"]];
      const t = action.theme || {};
      return [
        [
          ...SCRIPT,
          "strawverse-room",
          "on",
          ...[t.accent, t.text, t.muted, t.bg, t.live].map(hexColor),
        ],
      ];
    }
    case "raise":
      return [[...SCRIPT, "strawverse-raise"]];
    case "speed":
      if (
        typeof action.value !== "number" ||
        !(action.value >= 0.25 && action.value <= 4)
      )
        return [];
      return [["set_property", "speed", action.value]];
    case "osd": {
      if (typeof action.text !== "string") return [];
      const text = action.text.replace(/\$\{/g, "$ {").slice(0, OSD_MAX);
      return [["show-text", text, 4000]];
    }
    default:
      return [];
  }
}

// Same name matching as providerFetch, which would otherwise fall back to another extension.
function hasProvider(pMap, name) {
  const own = (k) =>
    Boolean(pMap) && Object.prototype.hasOwnProperty.call(pMap, k);
  const n = String(name || "").trim();
  if (!n) return false;
  return own(n) || own(`@${n}`) || (n.startsWith("@") && own(n.slice(1)));
}

// Microphone (Watch Together voice) for the app's own page only; no camera, and
// never for the sites the scraper or login windows load.
function mediaAllowed(url, mediaTypes, port) {
  let origin;
  try {
    origin = new URL(url).origin;
  } catch {
    return false;
  }
  return (
    (origin === `http://localhost:${port}` ||
      origin === `http://127.0.0.1:${port}`) &&
    Array.isArray(mediaTypes) &&
    mediaTypes.length > 0 &&
    mediaTypes.every((t) => t === "audio" || t === "unknown")
  );
}

module.exports = {
  redactProtocolUrl,
  mpvCommandsFor,
  hasProvider,
  mediaAllowed,
};
