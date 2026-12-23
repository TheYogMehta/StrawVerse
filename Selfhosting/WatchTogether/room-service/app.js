const crypto = require("node:crypto");
const { AccessToken, TrackSource } = require("livekit-server-sdk");
const { createRateLimiter } = require("./rateLimit");
const { createRoomStore } = require("./rooms");
const { version } = require("./package.json");

const ROOM_ID = /^[A-Za-z0-9_-]{22}$/;
const MAX_BODY = 4096;

class HttpError extends Error {
  constructor(status, error, extra = {}) {
    super(error);
    this.status = status;
    this.body = { error, ...extra };
  }
}

function cleanName(name) {
  if (typeof name !== "string") return "Guest";
  const cleaned = name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 32).trim();
  return cleaned || "Guest";
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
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
  store = createRoomStore(),
  limiters = {
    create: createRateLimiter({ limit: 10, windowMs: 60 * 60 * 1000 }),
    join: createRateLimiter({ limit: 10, windowMs: 60 * 1000 }),
  },
}) {
  function clientIp(req) {
    if (trustProxy) {
      const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
      if (forwarded) return forwarded;
    }
    return req.socket.remoteAddress || "unknown";
  }

  function limit(limiter, key, cost = 1) {
    const r = limiter.hit(key, cost);
    if (!r.ok) throw new HttpError(429, "rate_limited", { retryAfterSec: r.retryAfterSec });
  }

  async function livekitCall(promise) {
    try {
      return await promise;
    } catch {
      throw new HttpError(502, "livekit_unavailable");
    }
  }

  async function tokenFor(roomId, identity, name, isHost) {
    const at = new AccessToken(apiKey, apiSecret, {
      identity,
      name,
      ttl: "6h",
      attributes: isHost ? { host: "true" } : {},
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

  async function enter(roomId, body, isHost) {
    const identity = "u_" + crypto.randomBytes(9).toString("base64url");
    const name = cleanName(body.name);
    const { secret } = store.addParticipant(roomId, { identity, name });
    const token = await tokenFor(roomId, identity, name, isHost);
    return { identity, secret, token, livekitUrl: publicLivekitUrl };
  }

  async function createRoom(req) {
    limit(limiters.create, clientIp(req));
    const body = parseJson(await readBody(req));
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
    return [201, { roomId, ...(await enter(roomId, body, true)) }];
  }

  async function joinRoom(req, roomId) {
    const known = ROOM_ID.test(roomId) && store.has(roomId);
    limit(limiters.join, clientIp(req), known ? 1 : 3);
    if (!known) throw new HttpError(404, "room_not_found");
    const body = parseJson(await readBody(req));
    if (store.size(roomId) >= maxParticipants) throw new HttpError(409, "room_full");
    return [200, await enter(roomId, body, false)];
  }

  const routes = [
    { pattern: /^\/health$/, methods: { GET: async () => [200, { ok: true, service: "strawverse-watch-together", version }] } },
    { pattern: /^\/rooms$/, methods: { POST: createRoom } },
    { pattern: /^\/rooms\/([^/]+)\/join$/, methods: { POST: joinRoom } },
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
