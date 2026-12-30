const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");
const { EventEmitter } = require("node:events");

const { keepListening } = require(path.join(__dirname, "keep-listening.js"));

const quiet = () => {};

async function freePort() {
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

// listen() as main.js passes it: a new server on the same port each time. Closed after the test.
function listener(t, port) {
  const servers = [];
  // Without its close listeners, so this teardown doesn't make keepListening listen again.
  t.after(() =>
    servers.forEach((s) => {
      s.removeAllListeners("close");
      s.closeAllConnections();
      s.close();
    }),
  );
  const listen = () => {
    const s = http.createServer((_req, res) => res.end("ok")).listen(port, "127.0.0.1");
    servers.push(s);
    return s;
  };
  return { listen, servers };
}

// A server Node still thinks is listening, but whose socket is gone (as after a reclaim).
function deadServer() {
  return Object.assign(new EventEmitter(), { listening: true, close() { this.listening = false; } });
}

async function get(port) {
  for (let i = 0; i < 50; i++) {
    const body = await new Promise((resolve) => {
      http.get(`http://127.0.0.1:${port}/`, (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve(text));
      }).on("error", () => resolve(null));
    });
    if (body !== null) return body;
    await new Promise((r) => setTimeout(r, 20));
  }
  return null;
}

const once = (emitter, event) => new Promise((resolve) => emitter.once(event, resolve));

test("listens again on the same port when the server closes after listening", async (t) => {
  const port = await freePort();
  const { listen, servers } = listener(t, port);
  const first = listen();
  await once(first, "listening");
  keepListening(first, listen, { port, retryMs: 10, log: quiet });
  first.close();
  assert.equal(await get(port), "ok");
  assert.equal(servers.length, 2);
});

test("an error after listening (a failed accept) closes the server and listens again", async (t) => {
  const port = await freePort();
  const { listen, servers } = listener(t, port);
  const first = listen();
  await once(first, "listening");
  keepListening(first, listen, { port, retryMs: 10, log: quiet });
  first.emit("error", Object.assign(new Error("accept ECONNABORTED"), { code: "ECONNABORTED" }));
  assert.equal(first.listening, false);
  assert.equal(await get(port), "ok");
  assert.equal(servers.length, 2);
});

test("an error before listening is left to the boot error handling", async (t) => {
  const port = await freePort();
  const { listen, servers } = listener(t, port);
  const first = listen();
  keepListening(first, listen, { port, retryMs: 10, log: quiet });
  first.on("error", quiet);
  first.emit("error", Object.assign(new Error("listen EADDRINUSE"), { code: "EADDRINUSE" }));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(servers.length, 1);
});

test("check() listens again when the port does not answer", async (t) => {
  const port = await freePort();
  const { listen, servers } = listener(t, port);
  const dead = deadServer();
  const { check } = keepListening(dead, listen, { port, retryMs: 10, log: quiet });
  check();
  assert.equal(await get(port), "ok");
  assert.equal(dead.listening, false);
  assert.equal(servers.length, 1);
});

test("check() leaves a working server alone", async (t) => {
  const port = await freePort();
  const { listen, servers } = listener(t, port);
  const first = listen();
  await once(first, "listening");
  const { check } = keepListening(first, listen, { port, retryMs: 10, log: quiet });
  check();
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(first.listening, true);
  assert.equal(servers.length, 1);
});

// On CI the reclaimed listener raised no event, and the app was not suspended long enough to
// notice a stall, so the port is checked every few seconds.
test("the periodic check finds a listener that stopped answering", async (t) => {
  const port = await freePort();
  const { listen } = listener(t, port);
  const dead = deadServer();
  keepListening(dead, listen, { port, retryMs: 10, tickMs: 20, log: quiet });
  assert.equal(await get(port), "ok");
  assert.equal(dead.listening, false);
});

test("a probe that times out does not count as a dead listener", async (t) => {
  const port = await freePort();
  const { listen, servers } = listener(t, port);
  const first = listen();
  await once(first, "listening");
  const { check } = keepListening(first, listen, { port, retryMs: 10, probeTimeoutMs: 1, log: quiet });
  const until = Date.now() + 50;
  check();
  while (Date.now() < until); // a busy event loop: the probe's timer fires before its connect
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(first.listening, true);
  assert.equal(servers.length, 1);
});

// Only a refused connect means the listener is gone; running out of descriptors or addresses
// says nothing about Express, and closing it then would take a working server down.
test("a probe that fails for another reason than a refusal does not count as a dead listener", async (t) => {
  const port = await freePort();
  const { listen, servers } = listener(t, port);
  const first = listen();
  await once(first, "listening");
  const { check } = keepListening(first, listen, { port, retryMs: 10, log: quiet });
  let code;
  t.mock.method(net, "connect", () => {
    const probe = Object.assign(new EventEmitter(), { setTimeout() {}, destroy() {} });
    process.nextTick(() => probe.emit("error", Object.assign(new Error(`connect ${code}`), { code })));
    return probe;
  });
  for (code of ["EMFILE", "ENFILE", "EADDRNOTAVAIL"]) {
    check();
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(first.listening, true);
  assert.equal(servers.length, 1);
});
