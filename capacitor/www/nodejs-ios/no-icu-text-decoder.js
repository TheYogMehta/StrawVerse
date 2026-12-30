"use strict";
// nodejs-mobile on iOS is built without ICU. Its TextDecoder has no `fatal` option and no
// UTF-16BE, and Mediabunny makes a fatal UTF-8 decoder as soon as it loads (ERR_NO_ICU).
// This wraps TextDecoder on such builds only: fatal UTF-8 checks the bytes by re-encoding the
// text, and UTF-16BE is byte-swapped to UTF-16LE.
function installTextDecoder(g = globalThis, versions = process.versions) {
  if (versions.icu) return;
  const Base = g.TextDecoder;
  g.TextDecoder = class TextDecoder extends Base {
    constructor(label = "utf-8", options = {}) {
      const name = String(label).trim().toLowerCase();
      const be = name === "utf-16be";
      super(be ? "utf-16le" : label, { ...options, fatal: false });
      this.be = be;
      this.strict = Boolean(options.fatal) && (name === "utf-8" || name === "utf8");
      this.keepBom = Boolean(options.ignoreBOM);
    }

    decode(input, options) {
      let data = input && Buffer.from(ArrayBuffer.isView(input) ? input.buffer : input, input.byteOffset || 0, input.byteLength);
      if (this.be && data) data = Buffer.from(data.subarray(0, data.length - (data.length % 2))).swap16();
      const text = super.decode(data, options);
      if (this.strict && data && !options?.stream) {
        const body = !this.keepBom && data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf ? data.subarray(3) : data;
        if (!Buffer.from(text, "utf8").equals(body)) {
          throw Object.assign(new TypeError("The encoded data was not valid for encoding utf-8"), {
            code: "ERR_ENCODING_INVALID_ENCODED_DATA",
          });
        }
      }
      return text;
    }
  };
}

module.exports = { installTextDecoder };
