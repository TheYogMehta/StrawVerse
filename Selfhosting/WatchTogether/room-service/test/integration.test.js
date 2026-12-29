// Runs only with LIVEKIT_BIN=<path to livekit-server>: starts a real LiveKit
// server and the room service, then checks they work together.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { spawn, spawnSync } = require("node:child_process");
const { RoomServiceClient, WebhookReceiver } = require("livekit-server-sdk");
const { createApp } = require("../app");

const BIN = process.env.LIVEKIT_BIN;
const KEY = "devkey";
const SECRET = "integration-secret-integration-secret-0123";
const LK_PORT = 17880;
const HOOK_PORT = 17890;
const SERVICE_PORT = 17891;
const lkHttp = `http://127.0.0.1:${LK_PORT}`;
const service = `http://127.0.0.1:${SERVICE_PORT}`;
const serverJs = path.join(__dirname, "..", "server.js");

async function waitFor(check, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await check()) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("timed out");
}

test("real LiveKit + room service", { skip: !BIN && "set LIVEKIT_BIN to run" }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "svwt-"));
  const config = path.join(dir, "livekit.yaml");
  fs.writeFileSync(config, [
    `port: ${LK_PORT}`,
    "bind_addresses: [127.0.0.1]",
    "rtc:",
    "  tcp_port: 17881",
    "  port_range_start: 17882",
    "  port_range_end: 17889",
    "  use_external_ip: false",
    "keys:",
    `  ${KEY}: ${SECRET}`,
    "webhook:",
    `  api_key: ${KEY}`,
    "  urls:",
    `    - http://127.0.0.1:${HOOK_PORT}/livekit-webhook`,
    "room:",
    "  empty_timeout: 300",
    "  departure_timeout: 20",
    "logging:",
    "  level: warn",
    "",
  ].join("\n"));

  const children = [];
  t.after(() => {
    for (const c of children) c.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const lk = spawn(BIN, ["--config", config], { stdio: "ignore" });
  children.push(lk);
  await waitFor(async () => (await fetch(lkHttp)).ok);
  const rooms = new RoomServiceClient(lkHttp, KEY, SECRET);

  // Webhook target: a real WebhookReceiver, recording the events whose signature checked out.
  const verified = [];
  const realReceiver = new WebhookReceiver(KEY, SECRET);
  const hookApp = createApp({
    livekit: rooms,
    apiKey: KEY,
    apiSecret: SECRET,
    publicLivekitUrl: "ws://127.0.0.1:17880",
    webhookReceiver: {
      async receive(body, auth) {
        const event = await realReceiver.receive(body, auth);
        verified.push(event);
        return event;
      },
    },
  });
  const hookServer = http.createServer(hookApp);
  await new Promise((r) => hookServer.listen(HOOK_PORT, "127.0.0.1", r));
  t.after(() => hookServer.close());

  const svc = spawn(process.execPath, [serverJs], {
    env: {
      ...process.env,
      LIVEKIT_API_KEY: KEY,
      LIVEKIT_API_SECRET: SECRET,
      LIVEKIT_HOST: lkHttp,
      PUBLIC_LIVEKIT_URL: "ws://127.0.0.1:17880",
      PORT: String(SERVICE_PORT),
      BIND: "127.0.0.1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(svc);
  let svcOut = "";
  svc.stdout.on("data", (d) => (svcOut += d));
  svc.stderr.on("data", (d) => (svcOut += d));
  await waitFor(async () => (await fetch(service + "/health")).ok);
  assert.match(svcOut, new RegExp(`Watch Together room service on :${SERVICE_PORT}`));

  await t.test("create → room exists in LiveKit; end → gone", async () => {
    const created = await (await fetch(service + "/rooms", { method: "POST", body: "{}" })).json();
    const names = (await rooms.listRooms()).map((r) => r.name);
    assert.ok(names.includes(created.roomId));
    await waitFor(() => verified.some((e) => e.event === "room_started" && e.room?.name === created.roomId));
    const ended = await fetch(`${service}/rooms/${created.roomId}/end`, {
      method: "POST",
      body: JSON.stringify({ secret: created.secret }),
    });
    assert.equal(ended.status, 200);
    const after = (await rooms.listRooms()).map((r) => r.name);
    assert.ok(!after.includes(created.roomId));
  });

  await t.test("join unknown room → 404 against the real stack", async () => {
    const r = await fetch(`${service}/rooms/${"Z".repeat(22)}/join`, { method: "POST", body: "{}" });
    assert.equal(r.status, 404);
  });

  await t.test("nothing identifying is logged", () => {
    assert.doesNotMatch(svcOut, /[A-Za-z0-9_-]{22}/);
    assert.doesNotMatch(svcOut, /127\.0\.0\.1|::1/);
  });
});

test("server.js refuses to start without keys", () => {
  const env = { ...process.env };
  for (const k of ["LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "PUBLIC_LIVEKIT_URL"]) delete env[k];
  const r = spawnSync(process.execPath, [serverJs], { env, encoding: "utf8", timeout: 10000 });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /LIVEKIT_API_KEY/);
});
