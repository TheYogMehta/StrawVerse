const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const { installTextDecoder } = require(path.join(__dirname, "no-icu-text-decoder.js"));

// Node built without ICU, as nodejs-mobile on iOS: no `fatal` option, only UTF-8 and UTF-16LE.
class NoIcuTextDecoder extends TextDecoder {
  constructor(label = "utf-8", options = {}) {
    if (options.fatal) throw Object.assign(new TypeError('"fatal" option is not supported'), { code: "ERR_NO_ICU" });
    if (!/^(utf-?8|utf-16le)$/i.test(String(label).trim())) {
      throw Object.assign(new RangeError(`The "${label}" encoding is not supported`), { code: "ERR_ENCODING_NOT_SUPPORTED" });
    }
    super(label, options);
  }
}

function noIcu() {
  const g = { TextDecoder: NoIcuTextDecoder };
  installTextDecoder(g, { icu: undefined });
  return g.TextDecoder;
}

const bytes = (...b) => new Uint8Array(b);

test("without ICU a fatal UTF-8 decoder can be made and still rejects bad data", () => {
  const TD = noIcu();
  const strict = new TD("utf-8", { fatal: true });
  assert.equal(strict.decode(Buffer.from("héllo €")), "héllo €");
  assert.equal(strict.decode(bytes(0xef, 0xbb, 0xbf, 0x61)), "a", "a BOM is skipped");
  assert.equal(strict.decode(bytes(0xef, 0xbf, 0xbd)), "\ufffd", "a real U+FFFD is valid");
  assert.equal(strict.decode(new Uint8Array(Buffer.from("xabcx")).subarray(1, 4)), "abc");
  assert.equal(strict.decode(bytes(0x61, 0x62).buffer), "ab", "an ArrayBuffer works too");
  for (const bad of [bytes(0xff), bytes(0x61, 0xc3), bytes(0xed, 0xa0, 0x80)]) {
    assert.throws(() => strict.decode(bad), (err) => err.code === "ERR_ENCODING_INVALID_ENCODED_DATA");
  }
  assert.equal(new TD().decode(bytes(0x61, 0xff)), "a\ufffd", "non-fatal decoders keep replacing");
});

test("without ICU UTF-16BE decodes", () => {
  const TD = noIcu();
  assert.equal(new TD("utf-16be").decode(bytes(0x00, 0x68, 0x00, 0xe9, 0x20, 0xac)), "hé€");
  assert.equal(new TD("UTF-16BE").decode(bytes(0xfe, 0xff, 0x00, 0x61)), "a", "a BOM is skipped");
  assert.equal(new TD("utf-16le").decode(bytes(0x68, 0x00)), "h");
});

test("with ICU nothing is replaced", () => {
  const g = { TextDecoder: NoIcuTextDecoder };
  installTextDecoder(g, { icu: "74.1" });
  assert.equal(g.TextDecoder, NoIcuTextDecoder);
  installTextDecoder(g);
  assert.equal(g.TextDecoder, NoIcuTextDecoder, "desktop Node has ICU");
});

test("Mediabunny loads and remuxes with a no-ICU TextDecoder", async (t) => {
  const fs = require("node:fs");
  const os = require("node:os");
  const real = globalThis.TextDecoder;
  const versions = Object.getOwnPropertyDescriptor(process, "versions");
  t.after(() => {
    globalThis.TextDecoder = real;
    Object.defineProperty(process, "versions", versions);
  });
  // As nodejs-mobile: js-remux.js must install the wrapper itself before Mediabunny loads.
  const { icu, ...noIcuVersions } = process.versions;
  Object.defineProperty(process, "versions", { ...versions, value: noIcuVersions });
  globalThis.TextDecoder = NoIcuTextDecoder;
  assert.throws(() => new TextDecoder("utf-8", { fatal: true }), (err) => err.code === "ERR_NO_ICU");
  const { jsRemux } = require(path.join(__dirname, "js-remux.js"));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "no-icu-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const fx = path.join(__dirname, "..", "..", "test-fixtures", "js-remux", "bbb-a.ts");
  const res = await jsRemux({ videoInput: fx, outputPath: path.join(dir, "out.mp4") });
  assert.ok(res.videoPackets > 0 && res.audioPackets > 0);
});
