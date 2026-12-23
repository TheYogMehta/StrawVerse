// Talks to the Watch Together room service (Selfhosting/WatchTogether/room-service).
import { normalizeServer } from "./link.js";

const ROOM_ID = /^[A-Za-z0-9_-]{22}$/;

const MESSAGES = {
  no_server: "Set a Watch Together server in Settings first.",
  unreachable: "Can't reach the Watch Together server.",
  bad_reply:
    "The Watch Together server sent an answer this app doesn't understand.",
  room_not_found: "This room has ended or doesn't exist.",
  room_full: "This room is full.",
  server_busy: "The Watch Together server is busy. Try again later.",
  not_host: "Only the host can do that.",
  participant_not_found: "That person already left.",
  cannot_kick_self: "You can't remove yourself. Leave the room instead.",
  livekit_unavailable:
    "The Watch Together server can't reach its voice/chat relay.",
};

function fail(code, extra = {}) {
  let message =
    MESSAGES[code] || `The Watch Together server refused (${code}).`;
  if (code === "rate_limited")
    message = `Too many tries. Wait ${extra.retryAfterSec || 60} s and try again.`;
  return Object.assign(new Error(message), { code });
}

export function createRoomServiceClient(server) {
  const base = normalizeServer(server);

  async function post(path, body) {
    if (!base) throw fail("no_server");
    let res;
    try {
      res = await fetch(base + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw fail("unreachable");
    }
    const json = await res.json().catch(() => null);
    if (!res.ok) throw fail(json?.error || `http_${res.status}`, json || {});
    if (!json || typeof json !== "object") throw fail("bad_reply");
    return json;
  }

  const entered = (json) => {
    if (
      typeof json.token !== "string" ||
      typeof json.livekitUrl !== "string" ||
      typeof json.secret !== "string"
    ) {
      throw fail("bad_reply");
    }
    return json;
  };
  const roomPath = (roomId, action) => {
    if (!ROOM_ID.test(roomId))
      throw new Error("This isn't a valid Watch Together link.");
    return `/rooms/${roomId}/${action}`;
  };

  return {
    async create(name) {
      const json = entered(await post("/rooms", { name }));
      if (!ROOM_ID.test(json.roomId)) throw fail("bad_reply");
      return json;
    },
    async join(roomId, name) {
      return entered(await post(roomPath(roomId, "join"), { name }));
    },
    kick: (roomId, secret, identity) =>
      post(roomPath(roomId, "kick"), { secret, identity }),
    end: (roomId, secret) => post(roomPath(roomId, "end"), { secret }),
  };
}
