// node --test electron/appIcon.test.js
const test = require("node:test");
const assert = require("node:assert");
const { buildIco } = require("./appIcon");

test("buildIco writes a header, one entry per image and the images after them", () => {
  const big = Buffer.from("PNG-256");
  const small = Buffer.from("PNG-16!!");
  const ico = buildIco([
    { size: 256, data: big },
    { size: 16, data: small },
  ]);
  assert.strictEqual(ico.readUInt16LE(0), 0);
  assert.strictEqual(ico.readUInt16LE(2), 1); // icon
  assert.strictEqual(ico.readUInt16LE(4), 2); // two images
  // entry 1: 256 is written as 0
  assert.strictEqual(ico.readUInt8(6), 0);
  assert.strictEqual(ico.readUInt8(7), 0);
  assert.strictEqual(ico.readUInt16LE(6 + 6), 32);
  assert.strictEqual(ico.readUInt32LE(6 + 8), big.length);
  const firstOffset = ico.readUInt32LE(6 + 12);
  assert.strictEqual(firstOffset, 6 + 32);
  // entry 2
  assert.strictEqual(ico.readUInt8(22), 16);
  const secondOffset = ico.readUInt32LE(22 + 12);
  assert.strictEqual(secondOffset, firstOffset + big.length);
  assert.deepStrictEqual(ico.subarray(firstOffset, firstOffset + big.length), big);
  assert.deepStrictEqual(ico.subarray(secondOffset), small);
});
