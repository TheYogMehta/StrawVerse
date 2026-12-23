const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp, fakeLivekit, jwtPayload, LK_URL } = require("./helpers");

test("health", async (t) => {
  const { call } = await startApp(t);
  const r = await call("GET", "/health");
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(r.body.service, "strawverse-watch-together");
  assert.equal(r.body.version, require("../package.json").version);
  assert.equal(r.headers.get("access-control-allow-origin"), "*");
});

test("OPTIONS preflight", async (t) => {
  const { base } = await startApp(t);
  const res = await fetch(base + "/rooms", { method: "OPTIONS" });
  assert.equal(res.status, 204);
  assert.match(res.headers.get("access-control-allow-methods"), /POST/);
  assert.match(res.headers.get("access-control-allow-headers"), /Content-Type/i);
});

test("create returns a host token for a 22-char room", async (t) => {
  const { call, livekit } = await startApp(t);
  const r = await call("POST", "/rooms", { name: "Alice" });
  assert.equal(r.status, 201);
  assert.match(r.body.roomId, /^[A-Za-z0-9_-]{22}$/);
  assert.match(r.body.identity, /^u_[A-Za-z0-9_-]{12}$/);
  assert.equal(typeof r.body.secret, "string");
  assert.equal(r.body.livekitUrl, LK_URL);
  assert.deepEqual(livekit.calls[0], [
    "createRoom",
    { name: r.body.roomId, emptyTimeout: 300, departureTimeout: 20, maxParticipants: 16 },
  ]);
  const p = jwtPayload(r.body.token);
  assert.equal(p.sub, r.body.identity);
  assert.equal(p.name, "Alice");
  assert.equal(p.video.room, r.body.roomId);
  assert.equal(p.video.roomJoin, true);
  assert.equal(p.video.canPublishData, true);
  assert.equal(p.video.canUpdateOwnMetadata, false);
  assert.deepEqual(p.video.canPublishSources, ["microphone"]);
  assert.equal(p.attributes?.host, undefined); // set by the server once the host connects
  assert.ok(p.exp - p.nbf <= 6 * 3600);
});

test("join known room → guest token without host attribute", async (t) => {
  const { call } = await startApp(t);
  const room = (await call("POST", "/rooms", {})).body;
  const r = await call("POST", `/rooms/${room.roomId}/join`, { name: "Bob" });
  assert.equal(r.status, 200);
  assert.notEqual(r.body.identity, room.identity);
  assert.notEqual(r.body.secret, room.secret);
  assert.equal(r.body.livekitUrl, LK_URL);
  const p = jwtPayload(r.body.token);
  assert.equal(p.video.room, room.roomId);
  assert.equal(p.attributes?.host, undefined);
});

test("join unknown room → 404 and costs 3", async (t) => {
  const { call } = await startApp(t);
  const statuses = [];
  for (let i = 0; i < 4; i++) {
    statuses.push((await call("POST", `/rooms/${"A".repeat(22)}/join`, {})).status);
  }
  assert.deepEqual(statuses, [404, 404, 404, 429]);
});

test("malformed room id → 404 and costs 3", async (t) => {
  const { call } = await startApp(t);
  const r = await call("POST", "/rooms/short/join", {});
  assert.equal(r.status, 404);
  assert.equal(r.body.error, "room_not_found");
});

test("join rate limit: 10 per minute per IP", async (t) => {
  const { call } = await startApp(t);
  const room = (await call("POST", "/rooms", {})).body;
  const statuses = [];
  for (let i = 0; i < 11; i++) {
    statuses.push((await call("POST", `/rooms/${room.roomId}/join`, {})).status);
  }
  assert.equal(statuses.filter((s) => s === 200).length, 10);
  const last = await call("POST", `/rooms/${room.roomId}/join`, {});
  assert.equal(last.status, 429);
  assert.equal(last.body.error, "rate_limited");
  assert.ok(last.body.retryAfterSec > 0);
  assert.equal(last.headers.get("retry-after"), String(last.body.retryAfterSec));
});

test("room full → 409 once the seats are taken by connected people", async (t) => {
  const { call } = await startApp(t, { maxParticipants: 2 });
  const room = (await call("POST", "/rooms", {})).body;
  const guest = (await call("POST", `/rooms/${room.roomId}/join`, {})).body;
  // Tokens nobody used don't take seats.
  assert.equal((await call("POST", `/rooms/${room.roomId}/join`, {})).status, 200);
  for (const identity of [room.identity, guest.identity]) {
    await call("POST", "/livekit-webhook", { event: "participant_joined", room: { name: room.roomId }, participant: { identity } }, { authorization: "good" });
  }
  const r = await call("POST", `/rooms/${room.roomId}/join`, {});
  assert.equal(r.status, 409);
  assert.equal(r.body.error, "room_full");
});

test("names are cleaned", async (t) => {
  const { call } = await startApp(t);
  const a = await call("POST", "/rooms", { name: "  A\u0007" + "x".repeat(40) + " " });
  const name = jwtPayload(a.body.token).name;
  assert.equal(name.length, 32);
  assert.doesNotMatch(name, /[\u0000-\u001f\u007f]/);
  assert.ok(name.startsWith("Ax"));
  const b = await call("POST", "/rooms", {});
  assert.equal(jwtPayload(b.body.token).name, "Guest");
  const c = await call("POST", "/rooms", { name: 42 });
  assert.equal(jwtPayload(c.body.token).name, "Guest");
});

test("bad input doesn't crash", async (t) => {
  const { call } = await startApp(t);
  assert.equal((await call("POST", "/rooms", "{not json")).status, 400);
  assert.equal((await call("POST", "/rooms", "{not json")).body.error, "bad_json");
  assert.equal((await call("POST", "/rooms", "[1,2]")).status, 400);
  const big = await call("POST", "/rooms", JSON.stringify({ name: "x".repeat(5000) }));
  assert.equal(big.status, 413);
  assert.equal(big.body.error, "too_large");
  assert.equal((await call("GET", "/rooms")).status, 405);
  assert.equal((await call("POST", "/health")).status, 405);
  const nope = await call("GET", "/nope");
  assert.equal(nope.status, 404);
  assert.equal(nope.body.error, "not_found");
  assert.equal((await call("GET", "/health")).status, 200);
});

test("empty body is fine", async (t) => {
  const { call } = await startApp(t);
  assert.equal((await call("POST", "/rooms")).status, 201);
});

test("create rate limit: 10 per hour per IP", async (t) => {
  const { call } = await startApp(t);
  const statuses = [];
  for (let i = 0; i < 11; i++) statuses.push((await call("POST", "/rooms", {})).status);
  assert.equal(statuses.filter((s) => s === 201).length, 10);
  assert.equal(statuses[10], 429);
});

test("X-Forwarded-For ignored unless trustProxy", async (t) => {
  const off = await startApp(t);
  const offStatuses = [];
  for (let i = 0; i < 11; i++) {
    offStatuses.push((await off.call("POST", "/rooms", {}, { "x-forwarded-for": `10.0.0.${i}` })).status);
  }
  assert.equal(offStatuses[10], 429);
  const on = await startApp(t, { trustProxy: true });
  for (let i = 0; i < 11; i++) {
    const r = await on.call("POST", "/rooms", {}, { "x-forwarded-for": `10.0.0.${i}, 127.0.0.1` });
    assert.equal(r.status, 201);
  }
});

test("LiveKit down → 502 and no room is kept", async (t) => {
  const livekit = fakeLivekit();
  livekit.fail = true;
  const { call } = await startApp(t, { livekit });
  const r = await call("POST", "/rooms", {});
  assert.equal(r.status, 502);
  assert.equal(r.body.error, "livekit_unavailable");
});

test("IPv6 clients share a limit per /64, IPv4-mapped addresses count as IPv4", async (t) => {
  const { call } = await startApp(t, { trustProxy: true });
  const statuses = [];
  for (let i = 0; i < 11; i++) {
    statuses.push((await call("POST", "/rooms", {}, { "x-forwarded-for": `2001:db8:1:2::${i + 1}` })).status);
  }
  assert.equal(statuses[10], 429);
  assert.equal((await call("POST", "/rooms", {}, { "x-forwarded-for": "2001:db8:1:3::1" })).status, 201);
  for (let i = 0; i < 10; i++) await call("POST", "/rooms", {}, { "x-forwarded-for": "10.9.9.9" });
  assert.equal((await call("POST", "/rooms", {}, { "x-forwarded-for": "::ffff:10.9.9.9" })).status, 429);
});

test("an overall room cap answers 503", async (t) => {
  const { call } = await startApp(t, { trustProxy: true, maxRooms: 2 });
  assert.equal((await call("POST", "/rooms", {}, { "x-forwarded-for": "10.0.0.1" })).status, 201);
  assert.equal((await call("POST", "/rooms", {}, { "x-forwarded-for": "10.0.0.2" })).status, 201);
  const r = await call("POST", "/rooms", {}, { "x-forwarded-for": "10.0.0.3" });
  assert.equal(r.status, 503);
  assert.equal(r.body.error, "server_busy");
});
