const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const fs = require("node:fs");
const { iosRoute, iosDecision, routeLine, answerLine, createVerificationGuard, afterNativeFailure } = require(
  path.join(__dirname, "cf-route.js"),
);

const platform = Object.getOwnPropertyDescriptor(process, "platform");
function on(name, fn) {
  Object.defineProperty(process, "platform", { ...platform, value: name });
  try {
    return fn();
  } finally {
    Object.defineProperty(process, "platform", platform);
  }
}
const attached = { bridgeAttached: true, background: false };

test("on iOS only the Cloudflare provider hosts go through the app", () => {
  on("ios", () => {
    for (const url of [
      "https://animepahe.ru/api?m=search&q=x",
      "https://www.animepahe.si/anime/abc",
      "https://i.animepahe.ru/posters/a.jpg",
      "https://kwik.cx/e/abc",
      "https://kwik.si/f/abc",
    ]) {
      assert.equal(iosRoute({ url }, attached), "native", url);
    }
    for (const url of [
      "https://anikoto.tv/search?q=x",
      "https://api.github.com/repos/x/y",
      "https://notanimepahe.com/",
      "https://kwikcdn.example/x.m3u8",
      "http://127.0.0.1:18546/ci.m3u8",
    ]) {
      assert.equal(iosRoute({ url }, attached), "node", url);
    }
  });
});

test("on iOS a host whose check passed (its cf_clearance is in the request) goes through the app", () => {
  on("ios", () => {
    const url = "http://127.0.0.1:18547/protected";
    assert.equal(iosRoute({ url, headers: { Cookie: "a=1; cf_clearance=x" } }, attached), "native");
    assert.equal(iosRoute({ url, headers: { cookie: "cf_clearance=x" } }, attached), "native");
    // AxiosHeaders
    assert.equal(iosRoute({ url, headers: { get: (k) => (k === "cookie" ? "cf_clearance=x" : undefined) } }, attached), "native");
    assert.equal(iosRoute({ url, headers: { Cookie: "not_cf_clearance=x" } }, attached), "node");
  });
});

test("on iOS streams, direct requests, background downloads and a detached page stay on Node", () => {
  on("ios", () => {
    const url = "https://animepahe.ru/api?m=release";
    assert.equal(iosRoute({ url, responseType: "stream" }, attached), "node");
    assert.equal(iosRoute({ url, strawverseDirectHttp: true }, attached), "node");
    assert.equal(iosRoute({ url }, { bridgeAttached: true, background: true }), "node");
    // No page on the SSE bridge (the app is in the background): no wait for an answer that can't come
    assert.equal(iosRoute({ url }, { bridgeAttached: false, background: false }), "node");
    assert.equal(iosRoute({ url: "file:///etc/hosts" }, attached), "node");
    assert.equal(iosRoute({ url: "not a url" }, attached), "node");
  });
});

test("other platforms are left to their own adapter", () => {
  for (const name of ["android", "win32", "linux", "darwin"]) {
    on(name, () => {
      assert.equal(iosRoute({ url: "https://animepahe.ru/api" }, attached), null, name);
      assert.equal(iosRoute({ url: "https://anikoto.tv/" }, attached), null, name);
      assert.equal(iosRoute({ url: "https://kwik.cx/e/a", responseType: "stream" }, attached), null, name);
    });
  }
});

test("within a minute of its check a domain fails with a clear error only for a request sent with that check's clearance", () => {
  let now = 1_000_000;
  const guard = createVerificationGuard({ now: () => now });
  const withIt = { retried: false, cookie: "a=1; cf_clearance=NEW; __cf_bm=x" };
  assert.equal(guard.decide("animepahe.ru", withIt), "sheet", "never checked: the sheet may open");
  guard.passed("animepahe.ru", "NEW");
  now += 59_000;

  // Sent before the check passed (in flight while the sheet was open): one retry with the new clearance, no sheet
  assert.equal(guard.decide("animepahe.ru", { retried: false, cookie: "" }), "retry");
  assert.equal(guard.decide("animepahe.ru", { retried: false, cookie: "cf_clearance=OLD" }), "retry");
  assert.equal(guard.decide("animepahe.ru", { retried: false, cookie: "not_cf_clearance=NEW" }), "retry");

  // Sent with this check's clearance, or already retried once: the clear error
  const error = guard.decide("animepahe.ru", withIt);
  assert.ok(error instanceof Error);
  assert.equal(error.message, "AnimePahe is still blocked after verification. Try again in a minute.");
  assert.equal(error.code, "CF_STILL_BLOCKED");
  assert.equal(error.notify, true, "the first one is shown to the user");
  assert.equal(guard.decide("animepahe.ru", { retried: true, cookie: "" }).notify, false, "once per check, not per request");
  assert.ok(guard.recentlyPassed("animepahe.ru"));

  assert.equal(guard.decide("kwik.cx", withIt), "sheet", "another domain is not affected");
  assert.equal(guard.recentlyPassed("kwik.cx"), false);
  now += 2_000;
  assert.equal(guard.decide("animepahe.ru", withIt), "sheet", "after a minute the sheet may open again");
  assert.equal(guard.recentlyPassed("animepahe.ru"), false);

  // A new pass shows its own message again
  guard.passed("animepahe.ru", "NEWER");
  assert.equal(guard.decide("animepahe.ru", { retried: false, cookie: "cf_clearance=NEWER" }).notify, true);
  guard.passed("kwik.cx", "k");
  assert.equal(guard.decide("kwik.cx", { retried: true }).message, "Kwik is still blocked after verification. Try again in a minute.");
  guard.passed("127.0.0.1", "c");
  assert.equal(guard.decide("127.0.0.1", { retried: true }).message, "127.0.0.1 is still blocked after verification. Try again in a minute.");
});

test("a request the app could not make is sent from Node, and Node's answer or error is the one the caller sees", async () => {
  const nativeTimeout = new Error("Native request timeout");
  // Node answers: that answer
  assert.deepEqual(await afterNativeFailure(nativeTimeout, async () => ({ status: 200 })), { status: 200 });
  // Node fails too: Node's error, with its response for the interceptor (the sheet, the guard)
  const nodeError = Object.assign(new Error("Request failed with status code 403"), { response: { status: 403 } });
  await assert.rejects(
    afterNativeFailure(nativeTimeout, async () => {
      throw nodeError;
    }),
    (e) => e === nodeError,
  );
  // The app got the site's answer: it stands, and Node is not asked
  const answered = Object.assign(new Error("Request failed with status code 403"), { response: { status: 403 } });
  let asked = false;
  await assert.rejects(
    afterNativeFailure(answered, async () => {
      asked = true;
    }),
    (e) => e === answered,
  );
  assert.equal(asked, false);
});

test("on iOS the native-request timeout messages carry no URL", () => {
  const root = path.join(__dirname, "..", "..", "..");
  const main = fs.readFileSync(path.join(root, "capacitor/www/nodejs/main.js"), "utf8");
  const bridge = fs.readFileSync(path.join(root, "gui/src/utils/nativeBridge.js"), "utf8");
  assert.match(main, /isIOS\s*\?\s*"Native request timeout"\s*:\s*`Native request timeout for \$\{config\.url\}`/);
  assert.match(bridge, /getPlatform\?\.\(\) === "ios"\s*\?\s*"Native request timeout"\s*:\s*`Native request timeout for \$\{data\.url\}`/);
});

test("on iOS the route of a protected host's or a clearance-carrying request is logged with its reason, without its URL", () => {
  on("ios", () => {
    const search = "https://animepahe.pw/api?m=search&q=secret";
    const line = (config, ctx = attached) => routeLine(config, iosDecision(config, ctx));
    assert.equal(line({ url: search }), "[ios] cf route: AnimePahe native, clearance sent: false");
    assert.equal(
      line({ url: search, headers: { Cookie: "a=1; cf_clearance=SECRET" } }),
      "[ios] cf route: AnimePahe native, clearance sent: true",
    );
    assert.equal(line({ url: "https://kwik.cx/e/a", responseType: "stream" }), "[ios] cf route: Kwik node (stream), clearance sent: false");
    assert.equal(line({ url: search, strawverseDirectHttp: true }), "[ios] cf route: AnimePahe node (direct), clearance sent: false");
    assert.equal(line({ url: search }, { bridgeAttached: true, background: true }), "[ios] cf route: AnimePahe node (background), clearance sent: false");
    assert.equal(line({ url: search }, { bridgeAttached: false, background: false }), "[ios] cf route: AnimePahe node (no page), clearance sent: false");
    assert.equal(
      line({ url: "http://127.0.0.1:18547/protected?x=1", headers: { cookie: "cf_clearance=SECRET" } }),
      "[ios] cf route: other site native, clearance sent: true",
    );
    // Other hosts' requests are not logged
    assert.equal(line({ url: "https://api.github.com/repos/x/y" }), null);
    assert.equal(line({ url: "https://anikoto.tv/", responseType: "stream" }), null);
    assert.deepEqual(iosDecision({ url: "https://api.github.com/" }, attached), { route: "node", reason: "other host" });
    assert.deepEqual(iosDecision({ url: search }, attached), { route: "native", reason: null });
  });
  on("android", () => assert.equal(iosDecision({ url: "https://animepahe.pw/" }, attached), null));
});

test("on iOS the app's answer is logged as status, challenge, cf-mitigated, protocol and clearance booleans only", () => {
  const config = { url: "https://animepahe.pw/api?m=release&id=secret", headers: { Cookie: "cf_clearance=SECRET; __cf_bm=B" } };
  const answer = { status: 403, headers: { "cf-mitigated": "challenge", "cf-ray": "r" }, protocol: "h2", clearanceFromSheet: true, via: "session", browser: "cross-origin referer" };
  assert.equal(
    answerLine(config, answer, true),
    "[ios] cf answer: AnimePahe 403, challenge: true, cf-mitigated: true, protocol: h2, clearance sent: true, clearance from sheet: true, via: session, browser: cross-origin referer",
  );
  assert.equal(
    answerLine({ url: "https://kwik.cx/f/a" }, { status: 200, headers: {}, protocol: "http/1.1", via: "browser" }, false),
    "[ios] cf answer: Kwik 200, challenge: false, cf-mitigated: false, protocol: http/1.1, clearance sent: false, clearance from sheet: false, via: browser",
  );
  // Sent with URLSession: why not from the hidden browser page, in fixed words
  for (const [browser, shown] of [
    ["no clearance", "no clearance"],
    ["cross-origin referer", "cross-origin referer"],
    ["none", "none"],
    ["failed (WKErrorDomain 4)", "failed (WKErrorDomain 4)"],
    ["failed (https://x/?q=1)", "unknown"],
    [undefined, "unknown"],
  ]) {
    assert.match(answerLine(config, { status: 200, headers: {}, via: "session", browser }, false), new RegExp(`, via: session, browser: ${shown.replace(/[()]/g, "\\$&")}$`));
  }
  assert.match(answerLine(config, { status: 200, headers: {}, via: "browser", browser: "no clearance" }, false), /, via: browser$/);
  // How the app sent it: its own word, or "unknown"
  for (const via of [undefined, "", "Browser", "browser; x=1"]) {
    assert.match(answerLine(config, { status: 200, headers: {}, via }, false), /, via: unknown$/);
  }
  // An app without protocol, or an odd one: no value of the app's goes into the log unchecked
  for (const protocol of [undefined, "", "h2; secret=1", "x".repeat(40)]) {
    assert.match(answerLine(config, { status: 200, headers: {}, protocol }, false), /, protocol: unknown, /);
  }
  assert.match(answerLine(config, { status: "200 OK", headers: {} }, false), /^\[ios\] cf answer: AnimePahe 0, /);
  assert.match(answerLine(config, { status: 200, headers: {}, clearanceFromSheet: "yes" }, false), /clearance from sheet: false, /);
});
