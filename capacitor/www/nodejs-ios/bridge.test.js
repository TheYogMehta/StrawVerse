const nodeTest = require("node:test");
// A default limit, so a handshake that never completes fails its test instead of hanging the run.
const test = (name, options, fn) =>
  typeof options === "function" ? nodeTest(name, { timeout: 5000 }, options) : nodeTest(name, { timeout: 5000, ...options }, fn);
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const net = require("node:net");
const path = require("node:path");

const SHIM = path.join(__dirname, "bridge.js");
const SECRET = "ab".repeat(32);

// The shim logs each socket close; every test closes its fake server, so keep the output clean.
nodeTest.mock.method(console, "error", () => {});

const hmac = (key, text) => crypto.createHmac("sha256", key).update(text).digest("hex");
const HEX64 = /^[0-9a-f]{64}$/;

// Starts a fake Swift side on a random loopback port and loads a fresh copy of the shim against it.
// The fake answers each connection as Bridge.swift does, depending on `fake.mode`:
// - "honest": sends a challenge, checks the hello's mac, answers with the right welcome;
// - "wrong-welcome": the same, but the welcome's mac is keyed with another secret;
// - "non-ascii-welcome": the same, but the welcome's mac is 64 non-ASCII characters;
// - "silent": never sends anything;
// - "drop": closes each connection at once.
// `lines` holds every line the shim wrote, `raw` every byte. `connected` is the first connection
// once its welcome is sent; `connection(n)` waits for the n-th (1-based) one (honest: welcomed).
async function withBridge(t, mode = "honest") {
  const fake = { mode, hellos: [] };
  const lines = [];
  const sockets = [];
  const welcomed = [];
  let raw = "";
  const waiters = [];
  const wake = () => waiters.splice(0).forEach((w) => w());
  const server = net.createServer((socket) => {
    let buffered = "";
    let nonce = null;
    sockets.push(socket);
    socket.on("error", () => {});
    socket.on("close", wake);
    if (fake.mode === "drop") {
      socket.destroy();
      return wake();
    }
    if (fake.mode !== "silent") {
      nonce = crypto.randomBytes(32).toString("hex");
      socket.write(JSON.stringify({ event: "challenge", payload: { nonce } }) + "\n");
    }
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      raw += chunk;
      buffered += chunk;
      let i;
      while ((i = buffered.indexOf("\n")) !== -1) {
        const line = JSON.parse(buffered.slice(0, i));
        buffered = buffered.slice(i + 1);
        lines.push(line);
        if (line.event === "hello" && nonce) {
          fake.hellos.push({ swiftNonce: nonce, ...line.payload });
          const key = fake.mode === "wrong-welcome" ? "cd".repeat(32) : SECRET;
          const mac = fake.mode === "non-ascii-welcome" ? "é".repeat(64) : hmac(key, "strawverse-swift:" + line.payload?.nonce);
          if (fake.mode !== "honest" || line.payload?.mac === hmac(SECRET, "strawverse-node:" + nonce)) {
            socket.write(JSON.stringify({ event: "welcome", payload: { mac } }) + "\n");
            welcomed.push(socket);
          }
        }
      }
      wake();
    });
    wake();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  t.after(() => {
    sockets.forEach((s) => s.destroy());
    server.close();
  });

  process.env.STRAWVERSE_BRIDGE_PORT = String(port);
  process.env.STRAWVERSE_BRIDGE_SECRET = SECRET;
  delete require.cache[SHIM];
  const bridge = require(SHIM);

  const until = async (ready) => {
    while (!ready()) await new Promise((r) => waiters.push(r));
  };
  const receive = async (count) => {
    await until(() => lines.length >= count);
    return lines.slice(0, count);
  };
  const connection = async (n) => {
    await until(() => (mode === "honest" ? welcomed : sockets).length >= n);
    return (mode === "honest" ? welcomed : sockets)[n - 1];
  };
  return {
    bridge, server, port, fake, lines, sockets, raw: () => raw,
    connected: connection(1), connection, receive, until,
  };
}

// The log lines of the shim on `port` (every shim of this file logs through the same mock).
const logsOf = (port) =>
  console.error.mock.calls.map((c) => c.arguments.join(" ")).filter((l) => l.includes(`127.0.0.1:${port}`));

// The next db-response the shim delivers.
const nextResponse = (bridge) =>
  new Promise((resolve) => bridge.channel.once("db-response", resolve));

test("answers the challenge with a hello mac and sends after the welcome", async (t) => {
  const { bridge, fake, receive, raw } = await withBridge(t);
  bridge.channel.send("server-ready", { port: 9545 });
  const [hello, ready] = await receive(2);
  assert.equal(hello.event, "hello");
  assert.deepEqual(Object.keys(hello.payload).sort(), ["mac", "nonce"]);
  assert.match(hello.payload.nonce, HEX64);
  assert.equal(hello.payload.mac, hmac(SECRET, "strawverse-node:" + fake.hellos[0].swiftNonce));
  assert.deepEqual(ready, { event: "server-ready", payload: { port: 9545 } });
  assert.ok(!raw().includes(SECRET), "the secret must never be written to the socket");
});

test("queues messages sent before connect", async (t) => {
  const { bridge, receive } = await withBridge(t);
  bridge.channel.send("db-init", { requestId: 1 });
  bridge.channel.send("db-query", { requestId: 2, sql: "SELECT 1" });
  const lines = await receive(3);
  assert.deepEqual(
    lines.map((l) => l.event),
    ["hello", "db-init", "db-query"],
  );
  assert.deepEqual(lines[2].payload, { requestId: 2, sql: "SELECT 1" });
});

test("delivers events to listeners", async (t) => {
  const { bridge, connected } = await withBridge(t);
  const got = new Promise((resolve) =>
    bridge.channel.addListener("db-response", resolve),
  );
  const removed = () => assert.fail("removed listener was called");
  bridge.channel.addListener("db-response", removed);
  bridge.channel.removeListener("db-response", removed);
  (await connected).write(
    JSON.stringify({ event: "db-response", payload: { requestId: 7, result: [1] } }) + "\n",
  );
  assert.deepEqual(await got, { requestId: 7, result: [1] });
});

test("splits on newlines across chunks", async (t) => {
  const { bridge, connected } = await withBridge(t);
  const got = [];
  const both = new Promise((resolve) =>
    bridge.channel.addListener("native-response", (p) => {
      got.push(p);
      if (got.length === 2) resolve();
    }),
  );
  const socket = await connected;
  const a = JSON.stringify({ event: "native-response", payload: { requestId: 1, text: "é😀" } });
  const b = JSON.stringify({ event: "native-response", payload: { requestId: 2 } });
  const bytes = Buffer.from(a + "\n" + b + "\n");
  const cut = Buffer.byteLength(a) - 3; // inside the multi-byte emoji
  socket.write(bytes.subarray(0, cut));
  await new Promise((r) => setTimeout(r, 20));
  socket.write(bytes.subarray(cut));
  await both;
  assert.deepEqual(got, [{ requestId: 1, text: "é😀" }, { requestId: 2 }]);
});

test("getDataPath returns STRAWVERSE_DATA_DIR", async (t) => {
  const { bridge, connected } = await withBridge(t);
  await connected;
  process.env.STRAWVERSE_DATA_DIR = "/tmp/strawverse-data";
  assert.equal(bridge.getDataPath(), "/tmp/strawverse-data");
});

test("a throwing listener doesn't block the next message", { timeout: 3000 }, async (t) => {
  const { bridge, connected } = await withBridge(t);
  // Like capacitor-nodejs, a listener's throw surfaces as an uncaught exception (main.js logs those).
  const thrown = [];
  const original = process.listeners("uncaughtException");
  process.removeAllListeners("uncaughtException");
  process.on("uncaughtException", (e) => thrown.push(e.message));
  t.after(() => {
    process.removeAllListeners("uncaughtException");
    original.forEach((l) => process.on("uncaughtException", l));
  });
  bridge.channel.addListener("boom", () => {
    throw new Error("listener failed");
  });
  const got = new Promise((resolve) => bridge.channel.addListener("db-response", resolve));
  (await connected).write(
    JSON.stringify({ event: "boom", payload: {} }) +
      "\n" +
      JSON.stringify({ event: "db-response", payload: { requestId: 1 } }) +
      "\n",
  );
  assert.deepEqual(await got, { requestId: 1 });
  assert.deepEqual(thrown, ["listener failed"]);
});

test("ignores malformed lines and an unheard error event", { timeout: 3000 }, async (t) => {
  const { bridge, connected } = await withBridge(t);
  const got = new Promise((resolve) => bridge.channel.addListener("db-response", resolve));
  (await connected).write(
    "null\n" +
      "42\n" +
      JSON.stringify({ payload: {} }) +
      "\n" +
      JSON.stringify({ event: "error", payload: { message: "nobody listens" } }) +
      "\n" +
      JSON.stringify({ event: "db-response", payload: { requestId: 2 } }) +
      "\n",
  );
  assert.deepEqual(await got, { requestId: 2 });
});

test("fails in-flight db requests at once when the connection drops", { timeout: 3000 }, async (t) => {
  const { bridge, connected, receive } = await withBridge(t);
  const socket = await connected;
  bridge.channel.send("db-query", { requestId: 4, sql: "SELECT 1" });
  bridge.channel.send("db-run", { requestId: 5, sql: "UPDATE x" });
  await receive(3);
  // 4 is answered before the drop, so only 5 is still in flight.
  let answered = nextResponse(bridge);
  socket.write(JSON.stringify({ event: "db-response", payload: { requestId: 4, result: [] } }) + "\n");
  assert.deepEqual(await answered, { requestId: 4, result: [] });

  const failed = [];
  bridge.channel.on("db-response", (p) => failed.push(p));
  socket.destroy();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(failed.length, 1);
  assert.equal(failed[0].requestId, 5);
  assert.equal(typeof failed[0].error, "string");
});

test("a db request sent while Swift is unreachable fails at once", { timeout: 3000 }, async (t) => {
  const { bridge, server, connected } = await withBridge(t);
  const socket = await connected;
  server.close(); // no reconnect can succeed
  socket.destroy();
  await new Promise((r) => setTimeout(r, 50));
  const response = nextResponse(bridge);
  bridge.channel.send("db-query", { requestId: 9, sql: "SELECT 1" });
  const { requestId, error } = await response;
  assert.equal(requestId, 9);
  assert.equal(typeof error, "string");
});

test("reconnects, says hello again, then a request goes through", { timeout: 5000 }, async (t) => {
  const { bridge, fake, raw, connected, connection, receive } = await withBridge(t);
  const first = await connected;
  await receive(1);
  first.destroy();
  const second = await connection(2);
  const [hello, again] = await receive(2);
  assert.equal(again.event, "hello");
  assert.equal(again.payload.mac, hmac(SECRET, "strawverse-node:" + fake.hellos[1].swiftNonce));
  assert.notEqual(again.payload.nonce, hello.payload.nonce, "each connection gets a fresh nonce");
  assert.notEqual(fake.hellos[1].swiftNonce, fake.hellos[0].swiftNonce);

  const response = nextResponse(bridge);
  bridge.channel.send("db-query", { requestId: 11, sql: "SELECT 1" });
  const [, , query] = await receive(3);
  assert.deepEqual(query, { event: "db-query", payload: { requestId: 11, sql: "SELECT 1" } });
  second.write(JSON.stringify({ event: "db-response", payload: { requestId: 11, result: [2] } }) + "\n");
  assert.deepEqual(await response, { requestId: 11, result: [2] });

  const logged = console.error.mock.calls.map((c) => c.arguments.join(" ")).join("\n");
  assert.ok(!logged.includes(SECRET), "the secret must never be logged");
  assert.ok(!logged.includes("SELECT"), "payloads must never be logged");
  for (const h of fake.hellos) {
    for (const value of [h.swiftNonce, h.nonce, h.mac]) assert.ok(!logged.includes(value), "nonces and macs must never be logged");
  }
  assert.ok(!raw().includes(SECRET), "the secret must never be written to the socket");
});

test("a wrong welcome mac: no db request is sent and nothing is dispatched", { timeout: 5000 }, async (t) => {
  const { bridge, port, lines, connection, until } = await withBridge(t, "wrong-welcome");
  const dispatched = [];
  bridge.channel.on("db-response", (p) => dispatched.push(p));
  bridge.channel.on("native-response", (p) => dispatched.push(p));
  bridge.channel.send("db-query", { requestId: 21, sql: "SELECT 1" });
  const first = await connection(1);
  await until(() => lines.length >= 1);
  // A forged answer right behind the wrong welcome.
  first.write(JSON.stringify({ event: "db-response", payload: { requestId: 21, result: ["forged"] } }) + "\n");
  first.write(JSON.stringify({ event: "native-response", payload: { requestId: 1 } }) + "\n");
  await until(() => first.destroyed || first.readableEnded);
  // Counted as a failed connect: it tries again.
  await connection(2);
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(lines.map((l) => l.event).filter((e) => e !== "hello"), [], "only hellos may be written");
  assert.deepEqual(dispatched, [{ requestId: 21, error: "Lost the connection to the database bridge" }]);
  assert.ok(logsOf(port).some((l) => l.includes("handshake failed")));
});

test("Swift that never sends a challenge: times out after 5 s and connects again", { timeout: 10000 }, async (t) => {
  const { bridge, lines, connection, sockets, until } = await withBridge(t, "silent");
  const first = await connection(1);
  const connectedAt = Date.now();
  const failed = new Promise((resolve) => bridge.channel.once("db-response", resolve));
  bridge.channel.send("db-query", { requestId: 31, sql: "SELECT 1" });
  await until(() => first.readableEnded || first.destroyed);
  // The same time Bridge.swift gives a connection to say hello
  const waited = Date.now() - connectedAt;
  assert.ok(waited >= 4800 && waited < 6500, `gave up after ${waited} ms`);
  await connection(2);
  assert.equal((await failed).requestId, 31);
  assert.equal(lines.length, 0, "nothing may be written before a challenge");
  assert.ok(sockets.length >= 2);
});

test("a welcome mac with non-ASCII characters is refused, not thrown", async (t) => {
  const { port, connection, until } = await withBridge(t, "non-ascii-welcome");
  const first = await connection(1);
  await until(() => first.readableEnded || first.destroyed);
  await connection(2);
  assert.ok(logsOf(port).some((l) => l.includes("handshake failed")));
});

test("a line before the challenge is never dispatched", { timeout: 5000 }, async (t) => {
  const { bridge, connection, until } = await withBridge(t, "silent");
  const dispatched = [];
  bridge.channel.on("db-response", (p) => dispatched.push(p));
  const first = await connection(1);
  first.write(JSON.stringify({ event: "db-response", payload: { requestId: 41, result: [] } }) + "\n");
  await until(() => first.readableEnded || first.destroyed);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(dispatched, []);
});

test("logs a drop once, then at most once a minute while Swift stays down", { timeout: 20000 }, async (t) => {
  const { fake, port, sockets, connected, connection, until } = await withBridge(t);
  const first = await connected;
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const before = logsOf(port).length;
  const turn = () => new Promise((r) => setImmediate(r));
  fake.mode = "drop";
  first.destroy();
  // Ten minutes of reconnecting: every attempt is closed at once.
  for (let i = 0; i < 600; i++) {
    t.mock.timers.tick(1000);
    for (let k = 0; k < 5; k++) await turn();
  }
  const down = logsOf(port).slice(before);
  assert.ok(sockets.length > 30, `expected many reconnects, got ${sockets.length}`);
  assert.equal(down.filter((l) => l.includes("lost")).length, 1, down.join("\n"));
  assert.ok(down.length <= 1 + 10, `at most one line a minute while down, got:\n${down.join("\n")}`);

  fake.mode = "honest";
  const attempts = sockets.length;
  const backLines = () => logsOf(port).slice(before).filter((l) => l.includes("connected again"));
  while (backLines().length === 0) {
    t.mock.timers.tick(1000);
    for (let k = 0; k < 5; k++) await turn();
  }
  assert.ok(sockets.length > attempts);
  assert.equal(backLines().length, 1, "one line when it comes back");
});
