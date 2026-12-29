import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createRoomServiceClient } from "./api.js";

const ROOM = "AbCdEfGhIjKlMnOpQrStUv";

// Answers like the room service does; records what it was sent.
async function fakeService(handler) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    seen.push({
      method: req.method,
      url: req.url,
      body: body ? JSON.parse(body) : null,
    });
    const [status, json, headers = {}] = handler(req, seen.at(-1).body);
    res.writeHead(status, { "Content-Type": "application/json", ...headers });
    res.end(JSON.stringify(json));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, seen, close: () => new Promise((r) => server.close(r)) };
}

const entered = {
  identity: "p1",
  secret: "s1",
  token: "t1",
  livekitUrl: "ws://lk:7880",
};

test("create, join, kick and end call the right routes", async (t) => {
  const svc = await fakeService((req) => {
    if (req.url === "/rooms") return [201, { roomId: ROOM, ...entered }];
    if (req.url.endsWith("/join")) return [200, entered];
    return [200, { ok: true }];
  });
  t.after(svc.close);
  const api = createRoomServiceClient(svc.url + "/");
  assert.deepEqual(await api.create("Ann"), { roomId: ROOM, ...entered });
  assert.deepEqual(await api.join(ROOM, "Bob"), entered);
  await api.kick(ROOM, "s1", "p2");
  await api.end(ROOM, "s1");
  assert.deepEqual(
    svc.seen.map((s) => [s.method, s.url, s.body]),
    [
      ["POST", "/rooms", { name: "Ann" }],
      ["POST", `/rooms/${ROOM}/join`, { name: "Bob" }],
      ["POST", `/rooms/${ROOM}/kick`, { secret: "s1", identity: "p2" }],
      ["POST", `/rooms/${ROOM}/end`, { secret: "s1" }],
    ],
  );
});

test("server errors become readable messages with a code", async (t) => {
  const answers = {
    room_not_found: [404, { error: "room_not_found" }],
    room_full: [409, { error: "room_full" }],
    rate_limited: [
      429,
      { error: "rate_limited", retryAfterSec: 42 },
      { "Retry-After": "42" },
    ],
    server_busy: [503, { error: "server_busy" }],
    not_host: [403, { error: "not_host" }],
  };
  let next;
  const svc = await fakeService(() => answers[next]);
  t.after(svc.close);
  const api = createRoomServiceClient(svc.url);
  const expect = {
    room_not_found: /ended or doesn't exist/,
    room_full: /full/,
    rate_limited: /42 s/,
    server_busy: /busy/,
    not_host: /host/,
  };
  for (const code of Object.keys(answers)) {
    next = code;
    await assert.rejects(
      api.join(ROOM, "Bob"),
      (err) => err.code === code && expect[code].test(err.message),
    );
  }
});

test("a room id that isn't from a link is refused before any request", async () => {
  const api = createRoomServiceClient("http://127.0.0.1:1");
  await assert.rejects(api.join("../../health", "x"), /link/);
});

test("no server set or unreachable server gives a clear message", async () => {
  await assert.rejects(
    createRoomServiceClient("").create("x"),
    (e) => e.code === "no_server",
  );
  await assert.rejects(
    createRoomServiceClient("http://127.0.0.1:1").create("x"),
    (e) => e.code === "unreachable",
  );
});

test("a reply without a token is refused", async (t) => {
  const svc = await fakeService(() => [201, { roomId: ROOM }]);
  t.after(svc.close);
  await assert.rejects(
    createRoomServiceClient(svc.url).create("x"),
    (e) => e.code === "bad_reply",
  );
});
