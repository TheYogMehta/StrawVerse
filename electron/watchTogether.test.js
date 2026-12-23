const test = require("node:test");
const assert = require("node:assert/strict");
const { redactProtocolUrl, mpvCommandsFor } = require("./watchTogether");

const KEY = "a".repeat(43);

test("redactProtocolUrl hides the room key, wherever it is in the text", () => {
  const url = `strawverse://watch-together/AbCdEfGhIjKlMnOpQrStUv?k=${KEY}&s=http%3A%2F%2Fx`;
  for (const text of [
    url,
    `"${url}"`,
    `args: ["app.exe","${url}"]`,
    `strawverse://watch-together/x?s=y&k=${KEY}`,
  ]) {
    const out = redactProtocolUrl(text);
    assert.ok(!out.includes(KEY), out);
    assert.match(out, /k=<hidden>/);
  }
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
    { op: "quit" },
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
