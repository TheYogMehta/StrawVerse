const http = require("node:http");
const { createApp } = require("../app");

const API_KEY = "testkey";
const API_SECRET = "testsecret-testsecret-testsecret-0123";
const LK_URL = "wss://lk.example.test";

// Records every LiveKit call; `fail` makes the next calls reject.
function fakeLivekit() {
  const calls = [];
  const fake = { calls, fail: false, failRemoveWith: null };
  for (const name of ["createRoom", "deleteRoom", "removeParticipant", "updateParticipant"]) {
    fake[name] = async (...args) => {
      calls.push([name, ...args]);
      if (fake.fail) throw new Error("livekit down");
      if (name === "removeParticipant" && fake.failRemoveWith) throw fake.failRemoveWith;
      return {};
    };
  }
  fake.count = (name) => calls.filter((c) => c[0] === name).length;
  return fake;
}

// Accepts a JSON body as the event when the auth header is "good".
function fakeReceiver() {
  return {
    async receive(body, auth) {
      if (auth !== "good") throw new Error("bad signature");
      return JSON.parse(body);
    },
  };
}

async function startApp(t, options = {}) {
  const livekit = options.livekit || fakeLivekit();
  const handler = createApp({
    livekit,
    webhookReceiver: fakeReceiver(),
    apiKey: API_KEY,
    apiSecret: API_SECRET,
    publicLivekitUrl: LK_URL,
    ...options,
  });
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function call(method, path, body, headers = {}) {
    const res = await fetch(base + path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, headers: res.headers, body: json };
  }
  return { livekit, call, base };
}

function jwtPayload(token) {
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
}

module.exports = { startApp, fakeLivekit, jwtPayload, LK_URL };
