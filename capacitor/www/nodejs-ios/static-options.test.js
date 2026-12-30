const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const express = require("express");

const staticOptions = require(path.join(__dirname, "static-options.js"));

// The GUI folder as iOS installs it: every file with the bundle's one fixed mtime (Thu, 29 Nov 1979)
const BUNDLE_TIME = new Date("1979-11-29T00:00:00Z");

// node:http, not fetch: fetch adds "Cache-Control: no-cache" to a conditional GET, which a WebView doesn't
function get(url, headers = {}) {
  return new Promise((resolve, reject) => {
    http
      .get(url, { headers }, (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
      })
      .on("error", reject);
  });
}

async function serve(t, dir, options) {
  const app = express();
  app.use(express.static(dir, options));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

test("on iOS a new index.html of the same size is served whole, with no validators and no caching", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gui-dist-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const index = path.join(dir, "index.html");
  fs.writeFileSync(index, '<script src="/assets/index-OLD1.js"></script>');
  fs.utimesSync(index, BUNDLE_TIME, BUNDLE_TIME);

  // The old build's answer, as the WebView cached it
  const before = await get(`${await serve(t, dir)}/index.html`);
  const validators = { "If-None-Match": before.headers.etag, "If-Modified-Since": before.headers["last-modified"] };
  assert.ok(validators["If-None-Match"] && validators["If-Modified-Since"]);

  // The update: a new index.html of the same size and the same mtime
  fs.writeFileSync(index, '<script src="/assets/index-NEW2.js"></script>');
  fs.utimesSync(index, BUNDLE_TIME, BUNDLE_TIME);
  // Express's own validators can't tell the two apart: the WebView would keep the old one
  assert.equal((await get(`${await serve(t, dir)}/index.html`, validators)).status, 304);

  const base = await serve(t, dir, staticOptions);
  for (const file of ["/index.html", "/"]) {
    const res = await get(base + file, validators);
    assert.equal(res.status, 200, file);
    assert.equal(res.body, '<script src="/assets/index-NEW2.js"></script>', file);
    assert.equal(res.headers.etag, undefined, file);
    assert.equal(res.headers["last-modified"], undefined, file);
    assert.equal(res.headers["cache-control"], "no-store", file);
  }
});
