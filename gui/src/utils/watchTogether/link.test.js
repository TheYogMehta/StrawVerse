import test from "node:test";
import assert from "node:assert/strict";
import {
  makeRoomKey,
  buildInviteLink,
  parseInviteLink,
  normalizeServer,
} from "./link.js";

const ROOM = "AbCdEfGhIjKlMnOpQrStUv"; // 22 chars, like the room service makes

test("makeRoomKey gives 32 random bytes as base64url", () => {
  const a = makeRoomKey();
  const b = makeRoomKey();
  assert.match(a, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a, b);
});

test("buildInviteLink leaves the server out when it is the default", () => {
  const key = makeRoomKey();
  const link = buildInviteLink({
    roomId: ROOM,
    key,
    server: "https://wt.example.com/",
    defaultServer: "https://wt.example.com",
  });
  assert.equal(link, `strawverse://watch-together/${ROOM}?k=${key}`);
});

test("buildInviteLink adds a custom server", () => {
  const key = makeRoomKey();
  const link = buildInviteLink({
    roomId: ROOM,
    key,
    server: "http://192.168.2.15:7890",
  });
  const parsed = parseInviteLink(link);
  assert.deepEqual(parsed, {
    roomId: ROOM,
    key,
    server: "http://192.168.2.15:7890",
  });
});

test("parseInviteLink reads a link without a server", () => {
  const key = makeRoomKey();
  assert.deepEqual(
    parseInviteLink(`strawverse://watch-together/${ROOM}?k=${key}`),
    { roomId: ROOM, key, server: "" },
  );
});

test("parseInviteLink accepts quotes and spaces around a pasted link", () => {
  const key = makeRoomKey();
  assert.equal(
    parseInviteLink(`  "strawverse://watch-together/${ROOM}?k=${key}"\n`)
      .roomId,
    ROOM,
  );
});

test("parseInviteLink rejects bad links with a readable message", () => {
  const key = makeRoomKey();
  const bad = [
    "",
    "https://example.com",
    `strawverse://sync/${ROOM}?k=${key}`,
    `strawverse://watch-together/short?k=${key}`,
    `strawverse://watch-together/${ROOM}`,
    `strawverse://watch-together/${ROOM}?k=tooShort`,
    `strawverse://watch-together/${ROOM}?k=${key}&s=javascript:alert(1)`,
    `strawverse://watch-together/${ROOM}?k=${key}&s=ftp://x`,
  ];
  for (const link of bad) {
    assert.throws(() => parseInviteLink(link), /link/i, link);
  }
});

test("normalizeServer trims, drops the trailing slash and refuses other schemes", () => {
  assert.equal(normalizeServer(" https://a.b/ "), "https://a.b");
  assert.equal(normalizeServer("http://1.2.3.4:7890"), "http://1.2.3.4:7890");
  assert.equal(normalizeServer("a.b"), "");
  assert.equal(normalizeServer("file:///etc"), "");
  assert.equal(normalizeServer(""), "");
  assert.equal(normalizeServer(undefined), "");
});

test("parseInviteLink works where URL has no host for custom schemes (older Android WebView)", () => {
  // Chrome before ~130 parses strawverse://watch-together/x with an empty hostname
  // and "//watch-together/x" as the path.
  const RealURL = globalThis.URL;
  globalThis.URL = class extends RealURL {
    get hostname() {
      return this.protocol === "strawverse:" ? "" : super.hostname;
    }
    get pathname() {
      return this.protocol === "strawverse:"
        ? this.href.replace(/^strawverse:/, "").replace(/[?#].*$/, "")
        : super.pathname;
    }
  };
  try {
    const key = makeRoomKey();
    const link = buildInviteLink({
      roomId: ROOM,
      key,
      server: "http://10.0.0.5:7890",
    });
    assert.deepEqual(parseInviteLink(link), {
      roomId: ROOM,
      key,
      server: "http://10.0.0.5:7890",
    });
    assert.throws(
      () => parseInviteLink(`strawverse://sync/${ROOM}?k=${key}`),
      /valid Watch Together link/,
    );
  } finally {
    globalThis.URL = RealURL;
  }
});
