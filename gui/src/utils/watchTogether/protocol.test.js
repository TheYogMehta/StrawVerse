import test from "node:test";
import assert from "node:assert/strict";
import {
  encodeMessage,
  decodeMessage,
  acceptMessage,
  MAX_CHAT,
} from "./protocol.js";

const media = {
  id: "one-piece-100",
  ep: "one-piece-100|1071",
  epNum: 1071,
  season: 1,
  type: "Anime",
  provider: "HiAnime",
  subdub: "sub",
  title: "One Piece",
  image: "https://img.example/op.jpg",
  malid: "21",
  isSingleMovie: false,
};

const roundTrip = (msg) => decodeMessage(encodeMessage(msg));

test("load, tick and chat survive a round trip", () => {
  assert.deepEqual(roundTrip({ type: "load", media }), { type: "load", media });
  assert.deepEqual(roundTrip({ type: "tick", t: 12.5, playing: true }), {
    type: "tick",
    t: 12.5,
    playing: true,
  });
  assert.deepEqual(roundTrip({ type: "chat", text: "hi" }), {
    type: "chat",
    text: "hi",
  });
});

test("encodeMessage gives bytes for publishData", () => {
  assert.ok(encodeMessage({ type: "chat", text: "x" }) instanceof Uint8Array);
});

test("decodeMessage drops junk instead of throwing", () => {
  const junk = [
    new Uint8Array([0xff, 0xfe]),
    new TextEncoder().encode("null"),
    new TextEncoder().encode("[]"),
    new TextEncoder().encode('{"type":"nope"}'),
    new TextEncoder().encode('{"type":"tick","t":"5","playing":true}'),
    new TextEncoder().encode('{"type":"tick","t":-1,"playing":true}'),
    new TextEncoder().encode('{"type":"tick","t":5}'),
    new TextEncoder().encode('{"type":"chat","text":"   "}'),
    new TextEncoder().encode('{"type":"load","media":{"id":"x"}}'),
    new Uint8Array(20000),
  ];
  for (const bytes of junk) assert.equal(decodeMessage(bytes), null);
});

test("chat is trimmed, control characters removed, and capped", () => {
  const long = "a".repeat(MAX_CHAT + 50);
  assert.equal(roundTrip({ type: "chat", text: long }).text.length, MAX_CHAT);
  assert.equal(
    roundTrip({ type: "chat", text: "  hi\u0007 there \n" }).text,
    "hi there",
  );
});

test("load keeps only known fields and safe values", () => {
  const out = roundTrip({
    type: "load",
    media: {
      ...media,
      subdub: "weird",
      type: "Manga",
      image: "javascript:alert(1)",
      extra: "drop me",
    },
  });
  assert.equal(out.media.subdub, "sub");
  assert.equal(out.media.type, "Anime");
  assert.equal(out.media.image, "");
  assert.ok(!("extra" in out.media));
});

test("acceptMessage: sync only from the host, chat from anyone, never unencrypted", () => {
  const tick = { type: "tick", t: 1, playing: true };
  const load = { type: "load", media };
  const chat = { type: "chat", text: "hi" };
  assert.equal(
    acceptMessage(tick, { senderIsHost: true, encrypted: true }),
    true,
  );
  assert.equal(
    acceptMessage(load, { senderIsHost: true, encrypted: true }),
    true,
  );
  assert.equal(
    acceptMessage(tick, { senderIsHost: false, encrypted: true }),
    false,
  );
  assert.equal(
    acceptMessage(load, { senderIsHost: false, encrypted: true }),
    false,
  );
  assert.equal(
    acceptMessage(chat, { senderIsHost: false, encrypted: true }),
    true,
  );
  assert.equal(
    acceptMessage(chat, { senderIsHost: true, encrypted: false }),
    false,
  );
  assert.equal(
    acceptMessage(null, { senderIsHost: true, encrypted: true }),
    false,
  );
});
