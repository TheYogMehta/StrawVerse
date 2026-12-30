// iOS stand-in for capacitor-nodejs's built-in `bridge` module (bundled under that name by
// scripts/bundle-backend.mjs --ios). Talks to Swift (ios/App/App/Bridge.swift) over loopback TCP.
//
// Wire format: one JSON object per line, `{"event": string, "payload": any}`.
// Each connection starts with a handshake in which the secret ($STRAWVERSE_BRIDGE_SECRET) only
// keys HMAC-SHA256 (key: the secret's text), so whoever holds the port never learns it:
//   Swift: {"event":"challenge","payload":{"nonce":<32 random bytes, hex>}}
//   Node:  {"event":"hello","payload":{"nonce":<Node's own>,"mac":hex(HMAC("strawverse-node:" + Swift's nonce))}}
//   Swift: {"event":"welcome","payload":{"mac":hex(HMAC("strawverse-swift:" + Node's nonce))}}
// Until the welcome checks out nothing else is written and no line from the socket is dispatched;
// a wrong or missing welcome closes the connection.
// `channel.send(event, payload)` writes `{event, payload}`; a line from Swift calls the
// listeners of `event` with `payload` as their only argument. All call sites (main.js, db.js)
// pass and receive exactly one argument, which is what capacitor-nodejs's args[0] was.
// A lost or failed connection is opened again after 100 ms, doubling up to 2 s.
const net = require("net");
const crypto = require("crypto");
const { EventEmitter } = require("events");

const port = Number(process.env.STRAWVERSE_BRIDGE_PORT);
const secret = process.env.STRAWVERSE_BRIDGE_SECRET;
// Callers wrap require("bridge") in try/catch and run without a channel when it throws.
if (!port || !secret) throw new Error("STRAWVERSE_BRIDGE_PORT/SECRET not set");

// From the TCP connect to a valid welcome; Bridge.swift gives a connection as long to say hello.
const HANDSHAKE_MS = 5000;
// While Swift stays unreachable, at most one log line per this many ms.
const DOWN_LOG_MS = 60000;

const channel = new EventEmitter();
let socket = null; // null between a lost connection and the next attempt
let authenticated = false; // the current socket has passed the handshake
let pending = []; // lines sent on the current socket before its handshake was done
// requestIds of db-* requests sent on the current connection and not answered yet
let inFlight = new Set();
let retryMs = 100;
let wasConnected = false;
let lastDownLog = 0;

// Port in every line: the tests run several shims in one process.
const log = (text) => console.error(`[bridge] ${text} (Swift at 127.0.0.1:${port})`);

const mac = (text) => crypto.createHmac("sha256", secret).update(text).digest("hex");
const isNonce = (value) => typeof value === "string" && /^[0-9a-f]{64}$/i.test(value);
function sameMac(given, expected) {
  return (
    typeof given === "string" &&
    // Hex only: timingSafeEqual throws when non-ASCII makes the byte lengths differ
    /^[0-9a-f]{64}$/.test(given) &&
    crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))
  );
}

// iOS may take the sockets of a suspended app. Callers get an error at once instead of
// db.js's 30 s timeout; a request sent while there is no connection fails the same way.
function fail(requestIds) {
  for (const requestId of requestIds) {
    setImmediate(() =>
      channel.emit("db-response", { requestId, error: "Lost the connection to the database bridge" }),
    );
  }
}

function write(event, payload) {
  const requestId = event.startsWith("db-") ? payload?.requestId : undefined;
  if (!socket) {
    if (requestId !== undefined) fail([requestId]);
    return;
  }
  const line = JSON.stringify({ event, payload }) + "\n";
  if (authenticated) socket.write(line);
  else pending.push(line);
  if (requestId !== undefined) inFlight.add(requestId);
}

channel.send = write;

function connect() {
  const s = net.createConnection({ host: "127.0.0.1", port });
  socket = s;
  let swiftNonce = null;
  let nodeNonce = null;
  let timer = null;
  let why = null; // why this connection failed, for the log

  const refuse = (reason) => {
    why = reason;
    s.destroy();
  };

  // Started on connect, not here: at boot the event loop can be busy for seconds before it.
  s.on("connect", () => {
    timer = setTimeout(() => refuse("no welcome in time"), HANDSHAKE_MS);
    timer.unref();
  });

  // Returns false once the connection is refused.
  function handshake(message) {
    if (!swiftNonce && message?.event === "challenge" && isNonce(message.payload?.nonce)) {
      swiftNonce = message.payload.nonce;
      nodeNonce = crypto.randomBytes(32).toString("hex");
      const hello = { nonce: nodeNonce, mac: mac("strawverse-node:" + swiftNonce) };
      s.write(JSON.stringify({ event: "hello", payload: hello }) + "\n");
      return true;
    }
    if (swiftNonce && message?.event === "welcome" && sameMac(message.payload?.mac, mac("strawverse-swift:" + nodeNonce))) {
      clearTimeout(timer);
      authenticated = true;
      retryMs = 100;
      log(wasConnected ? "connected again" : "connected");
      wasConnected = true;
      for (const line of pending) s.write(line);
      pending = [];
      return true;
    }
    refuse("handshake failed");
    return false;
  }

  let buffered = "";
  s.setEncoding("utf8");
  s.on("data", (chunk) => {
    buffered += chunk;
    let i;
    while ((i = buffered.indexOf("\n")) !== -1) {
      const line = buffered.slice(0, i);
      buffered = buffered.slice(i + 1);
      let message;
      try {
        message = JSON.parse(line);
      } catch (_) {
        if (!authenticated) return refuse("handshake failed");
        console.error("[bridge] dropped a line that is not JSON");
        continue;
      }
      if (!authenticated) {
        if (!handshake(message)) return;
        continue;
      }
      if (!message || typeof message.event !== "string") {
        console.error("[bridge] dropped a line that is not an event");
        continue;
      }
      if (message.event === "db-response") inFlight.delete(message.payload?.requestId);
      // One tick per message, like capacitor-nodejs's emitWrapper: a throwing listener can't hold
      // up later lines. Skipping unheard events keeps an "error" event from throwing ERR_UNHANDLED_ERROR.
      setImmediate(() => {
        if (channel.listenerCount(message.event) > 0) channel.emit(message.event, message.payload);
      });
    }
  });
  s.on("error", (e) => {
    why = why || e.code || e.message;
  });
  s.on("close", () => {
    clearTimeout(timer);
    const wasUp = authenticated;
    socket = null;
    authenticated = false;
    pending = [];
    fail(inFlight);
    inFlight = new Set();
    // Once when the link drops, then at most once a minute while Swift stays unreachable.
    if (wasUp || Date.now() - lastDownLog >= DOWN_LOG_MS) {
      lastDownLog = Date.now();
      log(wasUp ? "connection lost, reconnecting" : `no connection yet (${why || "closed"}), still trying`);
    }
    // Unref'd: a retry alone doesn't keep Node running (Express and db.js timers do in the app).
    setTimeout(connect, retryMs).unref();
    retryMs = Math.min(retryMs * 2, 2000);
  });
}

connect();

module.exports = {
  channel,
  getDataPath: () => process.env.STRAWVERSE_DATA_DIR,
};
