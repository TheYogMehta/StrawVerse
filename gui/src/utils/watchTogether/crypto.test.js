import test from "node:test";
import assert from "node:assert/strict";
import { deriveDataKey, seal, open } from "./crypto.js";
import { makeRoomKey } from "./link.js";

const bytes = (s) => new TextEncoder().encode(s);
const text = (b) => new TextDecoder().decode(b);

test("seal and open round trip for the same sender", async () => {
  const key = await deriveDataKey(makeRoomKey());
  const sealed = await seal(key, bytes('{"type":"chat","text":"hi"}'), "p1", 1);
  assert.equal(
    text((await open(key, sealed, "p1")).bytes),
    '{"type":"chat","text":"hi"}',
  );
});

test("the message isn't readable in the sealed bytes", async () => {
  const key = await deriveDataKey(makeRoomKey());
  const sealed = await seal(key, bytes("secret plan"), "p1", 1);
  assert.ok(!text(sealed).includes("secret plan"));
  const again = await seal(key, bytes("secret plan"), "p1", 1);
  assert.notDeepEqual(sealed, again, "a fresh IV every time");
});

test("a wrong key, another sender, tampering or plain data all fail", async () => {
  const roomKey = makeRoomKey();
  const key = await deriveDataKey(roomKey);
  const sealed = await seal(key, bytes("hi"), "p1", 1);
  assert.equal(
    await open(await deriveDataKey(makeRoomKey()), sealed, "p1"),
    null,
  );
  assert.equal(await open(key, sealed, "p2"), null);
  const tampered = sealed.slice();
  tampered[tampered.length - 1] ^= 1;
  assert.equal(await open(key, tampered, "p1"), null);
  assert.equal(
    await open(key, bytes('{"type":"chat","text":"hi"}'), "p1"),
    null,
  );
  assert.equal(await open(key, new Uint8Array(0), "p1"), null);
  // the same link key always gives the same data key
  assert.equal(
    text((await open(await deriveDataKey(roomKey), sealed, "p1")).bytes),
    "hi",
  );
});

test("the counter and room travel with the message", async () => {
  const key = await deriveDataKey(makeRoomKey());
  const sealed = await seal(key, bytes("hi"), "room1|p1", 42);
  const opened = await open(key, sealed, "room1|p1");
  assert.equal(opened.seq, 42);
  assert.equal(text(opened.bytes), "hi");
  assert.equal(await open(key, sealed, "room2|p1"), null);
});
