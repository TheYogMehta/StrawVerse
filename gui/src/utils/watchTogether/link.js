// Watch Together invite links: strawverse://watch-together/<roomId>?k=<key>[&s=<server>]
// The key is made here and only travels inside the link; the server never sees it.

const ROOM_ID = /^[A-Za-z0-9_-]{22}$/;
const KEY = /^[A-Za-z0-9_-]{43}$/;

function toBase64Url(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function makeRoomKey() {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

// "" for anything that is not a plain http(s) address.
export function normalizeServer(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!/^https?:\/\//i.test(trimmed)) return "";
  try {
    const url = new URL(trimmed);
    return url.origin + url.pathname.replace(/\/+$/, "");
  } catch {
    return "";
  }
}

export function buildInviteLink({
  roomId,
  key,
  server = "",
  defaultServer = "",
}) {
  const own = normalizeServer(server);
  const s =
    own && own !== normalizeServer(defaultServer)
      ? `&s=${encodeURIComponent(own)}`
      : "";
  return `strawverse://watch-together/${roomId}?k=${key}${s}`;
}

export function parseInviteLink(text) {
  const bad = () => new Error("This isn't a valid Watch Together link.");
  const clean = String(text || "")
    .trim()
    .replace(/^['"]|['"]$/g, "");
  // Checked as text: older Android WebViews give custom-scheme URLs no host.
  const rest = clean.match(/^strawverse:\/\/watch-together\/(.*)$/i)?.[1];
  if (rest === undefined) throw bad();
  let url;
  try {
    url = new URL(rest, "http://link.invalid/");
  } catch {
    throw bad();
  }
  const roomId = url.pathname.replace(/^\/+|\/+$/g, "");
  const key = url.searchParams.get("k") || "";
  if (!ROOM_ID.test(roomId) || !KEY.test(key)) throw bad();
  const rawServer = url.searchParams.get("s");
  const server = rawServer === null ? "" : normalizeServer(rawServer);
  if (rawServer !== null && !server) throw bad();
  return { roomId, key, server };
}
