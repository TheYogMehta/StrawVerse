const test = require("node:test");
const assert = require("node:assert/strict");
const { redactProtocolUrl, mpvCommandsFor } = require("./watchTogether");

const KEY = "a".repeat(43);

test("redactProtocolUrl hides the whole watch-together link: room, key and server", () => {
  const url = `strawverse://watch-together/AbCdEfGhIjKlMnOpQrStUv?k=${KEY}&s=http%3A%2F%2F192.168.2.15%3A7890`;
  for (const text of [url, `"${url}"`, `args: ["app.exe","${url}"]`]) {
    const out = redactProtocolUrl(text);
    for (const secret of [KEY, "AbCdEfGhIjKlMnOpQrStUv", "192.168"]) {
      assert.ok(!out.includes(secret), out);
    }
    assert.match(out, /strawverse:\/\/watch-together\/<hidden>/);
  }
  assert.equal(
    redactProtocolUrl(`["a.exe","${url}","--flag"]`),
    '["a.exe","strawverse://watch-together/<hidden>","--flag"]',
  );
});

test("redactProtocolUrl leaves other links alone", () => {
  assert.equal(
    redactProtocolUrl("strawverse://sync?key=abc"),
    "strawverse://sync?key=abc",
  );
  assert.equal(redactProtocolUrl(undefined), "undefined");
});

test("mpvCommandsFor turns room actions into mpv commands", () => {
  assert.deepEqual(mpvCommandsFor({ op: "pause" }), [
    ["set_property", "pause", true],
  ]);
  assert.deepEqual(mpvCommandsFor({ op: "play" }), [
    ["set_property", "pause", false],
  ]);
  assert.deepEqual(mpvCommandsFor({ op: "seek", t: 61.5 }), [
    ["seek", 61.5, "absolute"],
  ]);
  assert.deepEqual(mpvCommandsFor({ op: "osd", text: "Ann: hi" }), [
    ["show-text", "Ann: hi", 4000],
  ]);
});

test("mpvCommandsFor refuses anything else", () => {
  for (const op of [
    null,
    {},
    { op: "run" },
    { op: "seek", t: -1 },
    { op: "seek", t: "5" },
    { op: "osd", text: 5 },
    { op: "loadfile" },
  ]) {
    assert.deepEqual(mpvCommandsFor(op), [], JSON.stringify(op));
  }
});

test("osd text is capped and has no mpv property expansion", () => {
  const [[, text]] = mpvCommandsFor({
    op: "osd",
    text: "${path} " + "x".repeat(600),
  });
  assert.ok(text.length <= 300);
  assert.ok(!text.includes("${"));
});

test("hasProvider matches installed extensions the way providerFetch does", () => {
  const { hasProvider } = require("./watchTogether");
  const pMap = { HiAnime: {}, "@owner/Other": {} };
  assert.equal(hasProvider(pMap, "HiAnime"), true);
  assert.equal(hasProvider(pMap, "@HiAnime"), true);
  assert.equal(hasProvider(pMap, "owner/Other"), true);
  assert.equal(hasProvider(pMap, "Missing"), false);
  assert.equal(hasProvider(undefined, "HiAnime"), false);
  assert.equal(hasProvider(pMap, ""), false);
  assert.equal(hasProvider(pMap, "__proto__"), false);
});

test("only the app itself may use the microphone, and never the camera", () => {
  const { mediaAllowed } = require("./watchTogether");
  const app = "http://localhost:9545/";
  assert.equal(mediaAllowed(app, ["audio"], 9545), true);
  assert.equal(mediaAllowed("http://127.0.0.1:9545/x", ["audio"], 9545), true);
  assert.equal(mediaAllowed(app, ["unknown"], 9545), true, "device checks");
  assert.equal(mediaAllowed(app, ["audio", "video"], 9545), false);
  assert.equal(mediaAllowed(app, ["video"], 9545), false);
  assert.equal(mediaAllowed(app, [], 9545), false);
  assert.equal(
    mediaAllowed("https://anime-site.example/", ["audio"], 9545),
    false,
  );
  assert.equal(mediaAllowed("http://localhost:9546/", ["audio"], 9545), false);
  assert.equal(
    mediaAllowed("http://localhost:9545.evil.example/", ["audio"], 9545),
    false,
  );
  assert.equal(mediaAllowed("not a url", ["audio"], 9545), false);
  assert.equal(mediaAllowed(undefined, ["audio"], 9545), false);
});

test("mpvCommandsFor sets a sane playback speed only", () => {
  assert.deepEqual(mpvCommandsFor({ op: "speed", value: 2 }), [
    ["set_property", "speed", 2],
  ]);
  for (const value of [0, 0.1, 5, NaN, Infinity, "2", undefined])
    assert.deepEqual(mpvCommandsFor({ op: "speed", value }), [], String(value));
});

test("mpvCommandsFor can close the player", () => {
  assert.deepEqual(mpvCommandsFor({ op: "quit" }), [["quit"]]);
});

test("mpvCommandsFor drives the player's chat, mic and room display", () => {
  const to = (...a) => [["script-message-to", "watchtogether", ...a]];
  assert.deepEqual(
    mpvCommandsFor({ op: "chat", kind: "chat", name: "Ann", text: "hi" }),
    to("strawverse-chat", "chat", "Ann", "hi", "now"),
  );
  assert.deepEqual(
    mpvCommandsFor({
      op: "chat",
      kind: "system",
      name: "",
      text: "x",
      history: true,
    }),
    to("strawverse-chat", "system", "", "x", "history"),
  );
  assert.deepEqual(
    mpvCommandsFor({
      op: "chat",
      kind: "weird",
      name: "A\u0007nn",
      text: "y".repeat(600),
    }),
    to("strawverse-chat", "chat", "Ann", "y".repeat(500), "now"),
    "unknown kinds become chat; control characters and overlong text are cut",
  );
  assert.deepEqual(mpvCommandsFor({ op: "chat", text: "" }), []);
  assert.deepEqual(mpvCommandsFor({ op: "chat", text: 5 }), []);
  assert.deepEqual(
    mpvCommandsFor({ op: "mic", on: true, ptt: false }),
    to("strawverse-mic", "on", "toggle", "show"),
  );
  assert.deepEqual(
    mpvCommandsFor({ op: "mic", on: false, ptt: true, quiet: true }),
    to("strawverse-mic", "off", "ptt", "quiet"),
  );
  const theme = {
    accent: "#7c3aed",
    text: "#fff",
    muted: "#9ca3af",
    bg: "#16181f",
    live: "red",
  };
  assert.deepEqual(
    mpvCommandsFor({ op: "room", on: true, theme }),
    to("strawverse-room", "on", "#7c3aed", "#ffffff", "#9ca3af", "#16181f", ""),
    "colors are #rrggbb or left out",
  );
  assert.deepEqual(
    mpvCommandsFor({ op: "room", on: false }),
    to("strawverse-room", "off"),
  );
  assert.deepEqual(mpvCommandsFor({ op: "raise" }), to("strawverse-raise"));
});
