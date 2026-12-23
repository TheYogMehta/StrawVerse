const crypto = require("node:crypto");
const net = require("node:net");
const { AccessToken, TrackSource } = require("livekit-server-sdk");
const { createRateLimiter } = require("./rateLimit");
const { createRoomStore } = require("./rooms");
const { version } = require("./package.json");

const ROOM_ID = /^[A-Za-z0-9_-]{22}$/;
const MAX_BODY = 4096;
const MAX_WEBHOOK_BODY = 64 * 1024;

class HttpError extends Error {
  constructor(status, error, extra = {}) {
    super(error);
    this.status = status;
    this.body = { error, ...extra };
  }
}

// Rate-limit key: IPv4 as is, IPv6 by its /64 (one home or server gets a whole /64).
function ipKey(ip) {
  const a = String(ip).trim().replace(/%.*$/, "");
  if (a.toLowerCase().startsWith("::ffff:") && net.isIPv4(a.slice(7))) return a.slice(7);
  if (!net.isIPv6(a)) return a;
  const [head, tail] = a.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":") + "::/64";
}

function cleanName(name) {
  if (typeof name !== "string") return "Guest";
  const cleaned = name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 32).trim();
  return cleaned || "Guest";
}

function readBody(req, max = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > max) {
        reject(new HttpError(413, "too_large"));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function parseJson(text) {
  if (!text.trim()) return {};
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new HttpError(400, "bad_json");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, "bad_json");
  return value;
}

function createApp({
  livekit,
  webhookReceiver,
  apiKey,
  apiSecret,
  publicLivekitUrl,
  trustProxy = false,
  maxParticipants = 16,
  maxRooms = 500,
  store = createRoomStore(),
  limiters = {
    create: createRateLimiter({ limit: 10, windowMs: 60 * 60 * 1000 }),
    join: createRateLimiter({ limit: 10, windowMs: 60 * 1000 }),
  },
}) {
  function clientIp(req) {
    if (trustProxy) {
      const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
      if (forwarded) return ipKey(forwarded);
    }
    return ipKey(req.socket.remoteAddress || "unknown");
  }

  function limit(limiter, key, cost = 1) {
    const r = limiter.hit(key, cost);
    if (!r.ok) throw new HttpError(429, "rate_limited", { retryAfterSec: r.retryAfterSec });
  }

  // A LiveKit "not found" is fine for removals: the person or room may already be gone.
  async function livekitCall(promise, { notFoundOk = false } = {}) {
    try {
      return await promise;
    } catch (err) {
      if (notFoundOk && (err?.status === 404 || err?.code === "not_found")) return null;
      throw new HttpError(502, "livekit_unavailable");
    }
  }

  async function makeHost(roomId, identity) {
    try {
      await livekit.updateParticipant(roomId, identity, { attributes: { host: "true" } });
    } catch (err) {
      console.error("host update failed:", err?.message || err);
    }
  }

  async function dropFromLivekit(roomId, identity) {
    try {
      await livekit.removeParticipant(roomId, identity);
    } catch (err) {
      if (!(err?.status === 404 || err?.code === "not_found")) console.error("remove failed:", err?.message || err);
    }
  }

  async function hostRequest(req, roomId) {
    const body = parseJson(await readBody(req));
    const who = ROOM_ID.test(roomId) ? store.findBySecret(roomId, body.secret) : null;
    if (!who?.isHost) throw new HttpError(403, "not_host");
    return { body, who };
  }

  async function kick(req, roomId) {
    const { body, who } = await hostRequest(req, roomId);
    if (body.identity === who.identity) throw new HttpError(400, "cannot_kick_self");
    if (typeof body.identity !== "string" || !store.hasParticipant(roomId, body.identity)) {
      throw new HttpError(404, "participant_not_found");
    }
    await livekitCall(livekit.removeParticipant(roomId, body.identity), { notFoundOk: true });
    const { wasHost, nextHost } = store.removeParticipant(roomId, body.identity);
    if (wasHost && nextHost) await makeHost(roomId, nextHost);
    return [200, { ok: true }];
  }

  async function end(req, roomId) {
    await hostRequest(req, roomId);
    await livekitCall(livekit.deleteRoom(roomId), { notFoundOk: true });
    store.delete(roomId);
    console.log("room ended");
    return [200, { ok: true }];
  }

  async function webhook(req) {
    const raw = await readBody(req, MAX_WEBHOOK_BODY);
    let event;
    try {
      event = await webhookReceiver.receive(raw, req.headers.authorization);
    } catch {
      throw new HttpError(401, "bad_signature");
    }
    const roomId = event?.room?.name;
    const identity = event?.participant?.identity;
    if (!roomId || !store.has(roomId)) return [200, { ok: true }];
    if (event.event === "participant_joined" && identity) {
      // Every token we hand out stays in the store until a kick, so an unknown one was kicked.
      if (!store.hasParticipant(roomId, identity)) {
        await dropFromLivekit(roomId, identity);
        return [200, { ok: true }];
      }
      const host = store.markConnected(roomId, identity);
      if (host) await makeHost(roomId, host);
    } else if (event.event === "participant_left" && identity) {
      const { wasHost, nextHost } = store.markDisconnected(roomId, identity);
      if (wasHost && nextHost) await makeHost(roomId, nextHost);
    } else if (event.event === "room_finished") {
      store.delete(roomId);
    }
    return [200, { ok: true }];
  }

  // The host mark is set by the server when the host connects, never baked into a
  // token: tokens outlive the host role.
  async function tokenFor(roomId, identity, name) {
    const at = new AccessToken(apiKey, apiSecret, {
      identity,
      name,
      ttl: "6h",
    });
    at.addGrant({
      roomJoin: true,
      room: roomId,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
      canUpdateOwnMetadata: false,
      canPublishSources: [TrackSource.MICROPHONE],
    });
    return at.toJwt();
  }

  async function enter(roomId, body) {
    const identity = "u_" + crypto.randomBytes(9).toString("base64url");
    const name = cleanName(body.name);
    const { secret } = store.addParticipant(roomId, { identity, name });
    const token = await tokenFor(roomId, identity, name);
    return { identity, secret, token, livekitUrl: publicLivekitUrl };
  }

  async function createRoom(req) {
    limit(limiters.create, clientIp(req));
    const body = parseJson(await readBody(req));
    if (store.count() >= maxRooms) throw new HttpError(503, "server_busy");
    const { roomId } = store.create();
    try {
      await livekitCall(
        livekit.createRoom({ name: roomId, emptyTimeout: 300, departureTimeout: 20, maxParticipants }),
      );
    } catch (err) {
      store.delete(roomId);
      throw err;
    }
    console.log("room created");
    return [201, { roomId, ...(await enter(roomId, body)) }];
  }

  async function joinRoom(req, roomId) {
    const known = ROOM_ID.test(roomId) && store.has(roomId);
    limit(limiters.join, clientIp(req), known ? 1 : 3);
    if (!known) throw new HttpError(404, "room_not_found");
    const body = parseJson(await readBody(req));
    // Seats are connected people; unused tokens are capped separately.
    if (store.connectedCount(roomId) >= maxParticipants || store.size(roomId) >= maxParticipants * 4) {
      throw new HttpError(409, "room_full");
    }
    return [200, await enter(roomId, body)];
  }

  const routes = [
    { pattern: /^\/health$/, methods: { GET: async () => [200, { ok: true, service: "strawverse-watch-together", version }] } },
    { pattern: /^\/rooms$/, methods: { POST: createRoom } },
    { pattern: /^\/rooms\/([^/]+)\/join$/, methods: { POST: joinRoom } },
    { pattern: /^\/rooms\/([^/]+)\/kick$/, methods: { POST: kick } },
    { pattern: /^\/rooms\/([^/]+)\/end$/, methods: { POST: end } },
    { pattern: /^\/livekit-webhook$/, methods: { POST: webhook } },
  ];

  return async function handle(req, res) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    const send = (status, body, headers = {}) => {
      res.writeHead(status, { "Content-Type": "application/json", ...headers });
      res.end(JSON.stringify(body));
    };
    try {
      const path = new URL(req.url, "http://x").pathname;
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "Access-Control-Allow-Methods": "GET, POST",
          "Access-Control-Allow-Headers": "Content-Type",
          "Access-Control-Max-Age": "600",
        });
        return res.end();
      }
      for (const route of routes) {
        const match = path.match(route.pattern);
        if (!match) continue;
        const fn = route.methods[req.method];
        if (!fn) return send(405, { error: "method_not_allowed" }, { Allow: Object.keys(route.methods).join(", ") });
        const [status, body] = await fn(req, ...match.slice(1));
        return send(status, body);
      }
      send(404, { error: "not_found" });
    } catch (err) {
      if (err instanceof HttpError) {
        const headers = err.body.retryAfterSec ? { "Retry-After": String(err.body.retryAfterSec) } : {};
        return send(err.status, err.body, headers);
      }
      console.error("request failed:", err?.message || err);
      send(500, { error: "internal" });
    }
  };
}

module.exports = { createApp };
