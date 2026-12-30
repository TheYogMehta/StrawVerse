const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");

const { listenHost } = require(path.join(__dirname, "listen-host.js"));

const platform = Object.getOwnPropertyDescriptor(process, "platform");
function on(name, fn) {
  Object.defineProperty(process, "platform", { ...platform, value: name });
  try {
    return fn();
  } finally {
    Object.defineProperty(process, "platform", platform);
  }
}

test("on iOS Express listens on loopback only; Android keeps 0.0.0.0", async (t) => {
  assert.equal(on("ios", listenHost), "127.0.0.1");
  assert.equal(on("android", listenHost), "0.0.0.0");

  const server = await new Promise((resolve) => {
    const s = express().listen(0, on("ios", listenHost), () => resolve(s));
  });
  t.after(() => server.close());
  assert.equal(server.address().address, "127.0.0.1");
});

test("main.js listens, and listens again, on that host", () => {
  const main = fs.readFileSync(path.join(__dirname, "..", "nodejs", "main.js"), "utf8");
  const listens = main.match(/appExpress\.listen\([^)]*\)/g);
  assert.deepEqual(listens, ["appExpress.listen(PORT, LISTEN_HOST, ()", "appExpress.listen(PORT, LISTEN_HOST)"]);
  assert.match(main, /const LISTEN_HOST = require\("\.\.\/nodejs-ios\/listen-host"\)\.listenHost\(\);/);
});
