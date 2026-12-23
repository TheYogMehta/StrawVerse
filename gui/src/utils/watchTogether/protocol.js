// Messages sent between players in a room (as LiveKit data, encrypted end to end).
// Everything that arrives is checked here: a guest can't be trusted to send well-formed data.

export const MAX_CHAT = 500;
const MAX_BYTES = 8192;
const MAX_T = 1e6;
const HOST_ONLY = new Set(["load", "tick", "stop"]);

const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
const cleanText = (v, max) =>
  str(v, max * 4)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
const validTime = (t) =>
  typeof t === "number" && Number.isFinite(t) && t >= 0 && t <= MAX_T;

// The guest's app looks for a downloaded copy with these names, so they must not be
// able to point outside the library ("..", backslashes) or at the "local source".
const pathSafe = (v) => !v.includes("\\") && !v.split("/").includes("..");

function cleanMedia(m) {
  if (!m || typeof m !== "object") return null;
  const id = str(m.id, 300);
  const ep = typeof m.ep === "number" ? String(m.ep) : str(m.ep, 300);
  const provider = str(m.provider, 100);
  if (!id || !ep || !provider) return null;
  if (!pathSafe(id) || !pathSafe(ep)) return null;
  if (provider.trim().toLowerCase() === "local source") return null;
  const title = cleanText(m.title, 200);
  const epNum = Number(m.epNum);
  const season =
    m.season === null || m.season === undefined ? null : Number(m.season);
  const image = str(m.image, 2000);
  return {
    id,
    ep,
    epNum: Number.isFinite(epNum) && epNum >= 0 ? epNum : 1,
    season: Number.isInteger(season) && season >= 0 ? season : null,
    type: m.type === "Movies" ? "Movies" : "Anime",
    provider,
    subdub: m.subdub === "dub" ? "dub" : "sub",
    title: pathSafe(title) ? title : "",
    image: /^https?:\/\//i.test(image) ? image : "",
    malid: str(typeof m.malid === "number" ? String(m.malid) : m.malid, 20),
    isSingleMovie: m.isSingleMovie === true,
  };
}

export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4;
const validSpeed = (v) =>
  typeof v === "number" && v >= MIN_SPEED && v <= MAX_SPEED;

function clean(msg) {
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) return null;
  if (msg.type === "tick") {
    if (!validTime(msg.t) || typeof msg.playing !== "boolean") return null;
    const tick = { type: "tick", t: msg.t, playing: msg.playing };
    if (validSpeed(msg.speed)) tick.speed = msg.speed;
    return tick;
  }
  if (msg.type === "stop") return { type: "stop" };
  if (msg.type === "chat") {
    const text = cleanText(msg.text, MAX_CHAT);
    return text ? { type: "chat", text } : null;
  }
  if (msg.type === "load") {
    const media = cleanMedia(msg.media);
    return media ? { type: "load", media } : null;
  }
  return null;
}

export function encodeMessage(msg) {
  const cleaned = clean(msg);
  if (!cleaned) throw new Error("Not a Watch Together message");
  return new TextEncoder().encode(JSON.stringify(cleaned));
}

export function decodeMessage(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length > MAX_BYTES) return null;
  try {
    return clean(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
    );
  } catch {
    return null;
  }
}

// Sync comes only from the server-marked host; nothing unencrypted is trusted,
// so the server can't inject messages either.
export function acceptMessage(msg, { senderIsHost, encrypted }) {
  if (!msg || !encrypted) return false;
  return HOST_ONLY.has(msg.type) ? senderIsHost === true : true;
}
